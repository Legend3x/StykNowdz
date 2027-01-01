//! Scene → GPU draw list.
//!
//! Every primitive becomes one fixed-size [`Prim`] record that the GPU expands
//! into a quad and shades analytically (signed distance for strokes, arcs and
//! circles; MSAA for triangles). Records are in world units, so a draw list is
//! view independent: panning and zooming never re-encode or re-upload it.
//!
//! Pivot composites a translucent figure (and a translucent outline) as one
//! layer. Those become isolation [`Group`]s: the renderer draws every group of
//! one nesting depth into an atlas in a single pass, then composites each with
//! a `COMPOSITE` record at its place in the parent's painter order.

mod aura;
mod generators;
mod retained;
mod cull;
pub use cull::{cull_outside, prim_bounds};
pub use retained::{RetainedBytesError, retained_bytes_checked};
pub(crate) use retained::AllocationObservation;

use std::collections::HashSet;
use std::f64::consts::PI;
use std::sync::Arc;

use crate::assets::Assets;
use crate::doc::*;
use crate::geometry::{object_rgb, Item, ItemKind, Scene};
use crate::live::LiveView;
use crate::vfx::layers::{item_extent, rounded, Extent, EMPTY};
use crate::vfx::{Effect, FrameVfx, ObjectVfx};

pub use styk_draw::{
    argb8, CameraPose, EffectLayer, Effects, GlyphInstance, GlyphMask, LayerKind, F_GLYPH_VECTOR, K_GLYPH, NO_LAYER, rgba8, sample_paint, window_depth, DrawList, Group, Pass, Prim, SharedDrawList, F_CLOSED, F_DEPTH, F_DRAWING, F_RING_FILL, F_SMOOTH, F_TINT, K_ARC, K_BG_IMAGE, K_BOX, K_CAPSULE,
    K_COMPOSITE, K_DEPTH_RESET, F_TEXTURE, K_DISC, K_FILL_VIEW, K_IMAGE, K_POLYLINE, K_RING, K_TRI, NO_PAINT, P_ANGULAR, P_DIAMOND, P_LINEAR, P_RADIAL, P_RADIAL_RING, K_PARTICLE, K_BEAM, K_FLAME,
};

/// The quads a live drawing cel's block holds for `quads` of its own ([`Out::reserve_live_room`]): at least 64, doubling.
pub fn live_room(quads: usize) -> usize {
    quads.max(64).next_power_of_two()
}

/// A quad of a live cel's block beyond its tiles ([`Out::reserve_live_room`]), made of the cel's first quad `first`: a drawing tile
/// at its corner with no size, at level 0, which no view shows (`prim.wgsl` `image_vertex` and `styk-raster` place it off the target),
/// with no parent tile, sampling `first`'s place.
pub fn room_quad(first: &Prim) -> Prim {
    Prim { paint: NO_PAINT, a: [first.a[0], first.a[1], 0.0, 0.0], b: [0.0, 0.0, first.b[2], 0.0], ..*first }
}

/// Whether `prim` is a quad of a live cel's block that draws nothing ([`room_quad`]).
pub fn is_room_quad(prim: &Prim) -> bool {
    prim.kind & 255 == K_IMAGE && prim.kind & F_DRAWING != 0 && prim.a[2] == 0.0 && prim.a[3] == 0.0 && prim.b[0] == 0.0 && prim.b[1] == 0.0
}

/// A local primitive list with world bounds, before groups are assigned.
#[derive(Default)]
struct Out {
    prims: Vec<Prim>,
    paints: Vec<[f32; 4]>,
    points: Vec<[f32; 2]>,
    /// Lone glyphs drawn from masks; `K_GLYPH` and `F_GLYPH_VECTOR` records hold local
    /// indices, fixed up when merged.
    glyphs: Vec<GlyphInstance>,
    bounds: [f32; 4],
}

impl Out {
    fn new() -> Out {
        Out { prims: Vec::new(), paints: Vec::new(), points: Vec::new(), glyphs: Vec::new(), bounds: [f32::INFINITY, f32::INFINITY, f32::NEG_INFINITY, f32::NEG_INFINITY] }
    }
    /// [`Out::new`] with room for `prims` primitives.
    fn with_room(prims: usize) -> Out {
        Out { prims: Vec::with_capacity(prims), ..Out::new() }
    }
    fn grow(&mut self, x0: f64, y0: f64, x1: f64, y1: f64) {
        self.bounds[0] = self.bounds[0].min(x0 as f32);
        self.bounds[1] = self.bounds[1].min(y0 as f32);
        self.bounds[2] = self.bounds[2].max(x1 as f32);
        self.bounds[3] = self.bounds[3].max(y1 as f32);
    }
    fn push(&mut self, p: Prim, bounds: [f64; 4]) {
        self.grow(bounds[0], bounds[1], bounds[2], bounds[3]);
        self.prims.push(p);
    }
    /// Pads the quads of a live drawing cel, `prims[first_prim..]` with their parent tiles' paint rows from `first_paint` on, to a
    /// block of [`live_room`] quads and as many paint rows ([`Ctx::item`]). A stroke adds tiles to its cel in nearly every frame;
    /// in a block whose length changes only when it doubles, the object keeps its length and its tables' sizes, so a list encoded
    /// over the frame before it ([`encode_composed_shared`]) writes the cel's block alone, and a renderer holding that list uploads
    /// that block, instead of the whole frame's primitives laid out anew behind it. A quad of the padding draws nothing
    /// ([`room_quad`]); it samples the atlas place of the cel's first quad, so a frame waiting for pictures waits for nothing more.
    fn reserve_live_room(&mut self, first_prim: usize, first_paint: usize) {
        let quads = self.prims.len() - first_prim;
        let Some(&first) = self.prims.get(first_prim) else { return };
        let room = live_room(quads);
        self.prims.resize(first_prim + room, room_quad(&first));
        self.paints.resize(first_paint + room, [0.0; 4]);
    }

    /// One polyline record (vertex offsets are local and fixed up when merged).
    fn polyline(&mut self, pts: &[[f64; 2]], hw: f64, closed: bool, color: u32, paint: u32) {
        if pts.len() < 2 {
            return;
        }
        // Very long polylines split into overlapping-free runs of 512 vertices.
        let mut start = 0;
        while start + 1 < pts.len() {
            let end = (start + 512).min(pts.len());
            let run = &pts[start..end];
            let at = self.points.len() as u32;
            let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
            for p in run {
                self.points.push([p[0] as f32, p[1] as f32]);
                x0 = x0.min(p[0]);
                y0 = y0.min(p[1]);
                x1 = x1.max(p[0]);
                y1 = y1.max(p[1]);
            }
            let whole = closed && start == 0 && end == pts.len();
            let flags = if whole { F_CLOSED } else { 0 };
            let b = [x0 - hw, y0 - hw, x1 + hw, y1 + hw];
            self.push(
                Prim {
                    kind: K_POLYLINE | flags,
                    group: 0,
                    color,
                    paint,
                    a: [x0 as f32, y0 as f32, x1 as f32, y1 as f32],
                    b: [hw as f32, f32::from_bits(at), f32::from_bits(run.len() as u32), 0.0],
                    c: [0.0; 4],
                },
                b,
            );
            if end == pts.len() {
                break;
            }
            start = end - 1;
        }
    }

    /// Stores a paint record; offsets are local and fixed up when merged.
    fn paint(&mut self, kind: f32, geom: [f32; 4], extra: [f32; 4], stops: &[(f32, [f32; 4])]) -> u32 {
        let at = self.paints.len() as u32;
        self.paints.push([kind, stops.len() as f32, 0.0, 0.0]);
        self.paints.push(geom);
        self.paints.push(extra);
        for &(offset, color) in stops {
            self.paints.push([offset, 0.0, 0.0, 0.0]);
            self.paints.push(color);
        }
        at
    }
}

fn prim(kind: u32, color: u32, paint: u32, a: [f64; 4], b: [f64; 4], c: [f64; 4]) -> Prim {
    let f = |v: [f64; 4]| [v[0] as f32, v[1] as f32, v[2] as f32, v[3] as f32];
    Prim { kind, group: 0, color, paint, a: f(a), b: f(b), c: f(c) }
}

fn stop_color(rgb: [u8; 3], opacity: f64) -> [f32; 4] {
    [rgb[0] as f32 / 255.0, rgb[1] as f32 / 255.0, rgb[2] as f32 / 255.0, opacity.clamp(0.0, 1.0) as f32]
}



/// `paintGeometry` + record for a paint between two world points.
fn paint_record(out: &mut Out, p: &Paint, stops: &[(f32, [f32; 4])], start: [f64; 2], end: [f64; 2]) -> u32 {
    let length = (end[0] - start[0]).hypot(end[1] - start[1]).max(0.001);
    let angle = (end[1] - start[1]).atan2(end[0] - start[0]) + p.angle * PI / 180.0;
    let (cx, cy) = ((start[0] + end[0]) / 2.0, (start[1] + end[1]) / 2.0);
    let (dx, dy) = (angle.cos() * length / 2.0, angle.sin() * length / 2.0);
    match p.kind {
        PaintKind::Radial => out.paint(P_RADIAL, [cx as f32, cy as f32, (length / 2.0) as f32, 0.0], [0.0; 4], stops),
        PaintKind::Angular => out.paint(P_ANGULAR, [cx as f32, cy as f32, angle as f32, 0.0], [0.0; 4], stops),
        PaintKind::Diamond => out.paint(P_DIAMOND, [cx as f32, cy as f32, angle as f32, (length / 2.0) as f32], [0.0; 4], stops),
        PaintKind::Linear | PaintKind::Solid => {
            out.paint(P_LINEAR, [(cx - dx) as f32, (cy - dy) as f32, (cx + dx) as f32, (cy + dy) as f32], [0.0; 4], stops)
        }
    }
}

struct Ctx<'a> {
    scene: &'a Scene,
    assets: &'a Assets,
    /// Drawing cels held live, which replace their published tiles.
    live: Option<LiveView<'a>>,
    /// An onion skin's colour: every primitive is drawn in it, flat.
    tint: Option<[u8; 3]>,
    /// The 3D model in this slot is drawn without its hair, whose faces (those marked) only hide what is
    /// behind them: what is drawn again over the fire of the hair ([`aura::Lit::veil`]).
    veil: Option<(u32, Vec<bool>)>,
    /// What the frame's effects ask of the objects.
    lit: &'a [aura::Lit],
}

impl<'a> Ctx<'a> {
    /// A colour of the item's figure as its object draws it (`objectColor`): its override
    /// or its colour transition.
    fn object_color(&self, c: [u8; 3], it: &Item) -> [u8; 3] {
        object_rgb(c, it.color, self.scene.transitions.get(it.transition as usize))
    }

    fn figure(&self, it: &Item) -> &Figure {
        &self.scene.figures[it.figure as usize]
    }

    /// Brush of a segment: paint, two-colour gradient, or solid colour.
    ///
    /// An onion skin's tint replaces the item's colour and drops its secondary
    /// colour, but a custom gradient keeps its own colours, as the editor's styled
    /// onion drawables do (`onion-skin.mjs` sets `rgb` and clears `secondary` only;
    /// a solid paint is drawn in `rgb`, `paintFor` in renderer-geometry.mjs).
    fn brush(&self, out: &mut Out, it: &Item, outline: bool) -> (u32, u32) {
        let seg = &self.figure(it).segments[it.index as usize];
        let solid = rgba8(self.tint.unwrap_or(it.rgb), it.alpha);
        if outline || it.color >> 24 == 255 || it.flags & crate::geometry::ITEM_SOLID != 0 {
            return (solid, NO_PAINT);
        }
        if self.tint.is_some() && seg.paint.as_ref().is_some_and(|paint| paint.kind == PaintKind::Solid || paint.stops.len() == 1) {
            return (solid, NO_PAINT);
        }
        let secondary = if self.tint.is_some() { None } else { seg.secondary };
        if let Some(paint) = &seg.paint {
            let mut stops: Vec<(f32, [f32; 4])> =
                paint.stops.iter().map(|s| (s.offset as f32, stop_color(self.object_color(s.rgb, it), s.opacity))).collect();
            stops.sort_by(|a, b| a.0.total_cmp(&b.0));
            stops[0].1 = stop_color(self.object_color(seg.rgb, it), seg.alpha);
            if let Some((rgb, a)) = secondary
                && stops.len() > 1
            {
                let last = stops.len() - 1;
                stops[last].1 = stop_color(self.object_color(rgb, it), 1.0 - a as f64 / 255.0);
            }
            if stops.len() == 1 || paint.kind == PaintKind::Solid {
                let c = stops[0].1;
                return (rgba8([(c[0] * 255.0).round() as u8, (c[1] * 255.0).round() as u8, (c[2] * 255.0).round() as u8], c[3] as f64), NO_PAINT);
            }
            return (solid, paint_record(out, paint, &stops, it.start, it.end));
        }
        if let Some((rgb, a)) = secondary {
            let mut end = it.end;
            let (dx, dy) = (it.end[0] - it.start[0], it.end[1] - it.start[1]);
            if it.bend.abs() > 1e-7 && matches!(it.kind, ItemKind::Line | ItemKind::SquareLine) {
                let pts = self.scene.points_of(it);
                let (mut minx, mut miny, mut maxx, mut maxy) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
                for p in pts {
                    minx = minx.min(p[0]);
                    maxx = maxx.max(p[0]);
                    miny = miny.min(p[1]);
                    maxy = maxy.max(p[1]);
                }
                let (w, h) = (maxx - minx, maxy - miny);
                if w > 1e-6 && h > 1e-6 {
                    let d = dx * dx / (w * w) + dy * dy / (h * h);
                    let (gx, gy) = (dx / (w * w * d), dy / (h * h * d));
                    let norm = gx * gx + gy * gy;
                    if norm > 0.0 {
                        end = [it.start[0] + gx / norm, it.start[1] + gy / norm];
                    }
                }
            }
            let stops = [(0.0, stop_color(it.rgb, it.alpha)), (1.0, stop_color(self.object_color(rgb, it), 1.0 - a as f64 / 255.0))];
            let rec = out.paint(P_LINEAR, [it.start[0] as f32, it.start[1] as f32, end[0] as f32, end[1] as f32], [0.0; 4], &stops);
            return (solid, rec);
        }
        (solid, NO_PAINT)
    }

    /// Emits one drawable. `outline` is the outline half-extension (0 = normal pass).
    fn item(&self, out: &mut Out, it: &Item, outline: f64, outline_rgb: [u8; 3]) {
        let fig = self.figure(it);
        match it.kind {
            // Depth-tested faces are encoded as runs (`Ctx::depth_run`), never one by one.
            ItemKind::Mesh => {}
            ItemKind::Poly => self.poly(out, it, outline, outline_rgb),
            ItemKind::Line | ItemKind::SquareLine => {
                let width = it.thickness + 2.0 * outline;
                if width <= 0.0 {
                    return;
                }
                let (color, paint) = if outline > 0.0 { (rgba8(outline_rgb, 1.0), NO_PAINT) } else { self.brush(out, it, false) };
                let hw = width / 2.0;
                let square = it.kind == ItemKind::SquareLine;
                if it.flags & crate::geometry::ITEM_POLYLINE != 0 {
                    // Curved Stick Nodes strokes: one polyline, round caps and joins.
                    let pts = self.scene.points_of(it);
                    out.polyline(pts, hw, false, color, paint);
                } else if it.bend.abs() > 1e-7 {
                    self.arc(out, it, hw, color, paint);
                } else {
                    let (s, e) = (it.start, it.end);
                    let pad = if square { box_reach(hw) } else { hw };
                    let b = [s[0].min(e[0]) - pad, s[1].min(e[1]) - pad, s[0].max(e[0]) + pad, s[1].max(e[1]) + pad];
                    let kind = if square { K_BOX } else { K_CAPSULE };
                    out.push(prim(kind, color, paint, [s[0], s[1], e[0], e[1]], [hw, 0.0, 0.0, 0.0], [0.0; 4]), b);
                }
            }
            ItemKind::Circle | ItemKind::CircleFill | ItemKind::CircleClear => {
                let width = it.thickness + 2.0 * outline;
                let filled = it.kind == ItemKind::CircleFill || width >= it.length.abs();
                let radius = (it.length.abs() + if filled { width } else { 0.0 }) / 2.0;
                if radius == 0.0 {
                    return;
                }
                let c = [(it.start[0] + it.end[0]) / 2.0, (it.start[1] + it.end[1]) / 2.0];
                let (color, paint) = if outline > 0.0 { (rgba8(outline_rgb, 1.0), NO_PAINT) } else { self.brush(out, it, false) };
                if filled {
                    out.push(prim(K_DISC, color, paint, [c[0], c[1], radius, 0.0], [0.0; 4], [0.0; 4]), [c[0] - radius, c[1] - radius, c[0] + radius, c[1] + radius]);
                    return;
                }
                let hw = width / 2.0;
                let outer = radius + hw.max(0.0);
                let bounds = [c[0] - outer, c[1] - outer, c[0] + outer, c[1] + outer];
                if it.kind == ItemKind::Circle {
                    // White interior (or the brush itself when outlining), then the ring.
                    let fill = if outline > 0.0 { color } else { rgba8([255, 255, 255], it.alpha) };
                    let flags = F_RING_FILL;
                    let kind = if width > 0.0 { K_RING } else { K_DISC };
                    if kind == K_DISC {
                        out.push(prim(K_DISC, fill, NO_PAINT, [c[0], c[1], radius, 0.0], [0.0; 4], [0.0; 4]), bounds);
                    } else {
                        out.push(
                            prim(K_RING | flags, color, paint, [c[0], c[1], radius, hw], [f32::from_bits(fill) as f64, 0.0, 0.0, 0.0], [0.0; 4]),
                            bounds,
                        );
                    }
                } else if width > 0.0 {
                    out.push(prim(K_RING, color, paint, [c[0], c[1], radius, hw], [0.0; 4], [0.0; 4]), bounds);
                }
            }
            ItemKind::Image => {
                if outline > 0.0 {
                    return;
                }
                let seg = &fig.segments[it.index as usize];
                let Some(asset) = fig.image(seg.asset) else { return };
                self.image(out, it, seg, asset);
            }
            ItemKind::Text => {
                let seg = &fig.segments[it.index as usize];
                let Some(text) = fig.text(seg.asset) else { return };
                if outline > 0.0 {
                    if let Some(figure_outline) = &fig.outline {
                        self.text_outline(out, it, seg, text, crate::assets::text_outline_width(figure_outline), outline_rgb);
                    }
                    return;
                }
                self.text(out, it, seg, text);
            }
        }
    }

    fn arc(&self, out: &mut Out, it: &Item, hw: f64, color: u32, paint: u32) {
        let r = it.length / it.bend;
        let (s, c) = it.angle.sin_cos();
        let center = [it.start[0] - r * s, it.start[1] + r * c];
        let radius = r.abs();
        let theta0 = if r > 0.0 { it.angle - PI / 2.0 } else { it.angle + PI / 2.0 };
        let sweep = it.bend.clamp(-2.0 * PI, 2.0 * PI);
        // Bounds: the points of the sampled arc, padded by the half width.
        let pts = self.scene.points_of(it);
        let mut b = [f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY];
        for p in pts {
            b = [b[0].min(p[0]), b[1].min(p[1]), b[2].max(p[0]), b[3].max(p[1])];
        }
        // Chords stay inside the arc's own bulge; add the sagitta of one step.
        let pad = hw + radius * (1.0 - (sweep.abs() / 16.0).cos()).abs() + 0.5;
        b = [b[0] - pad, b[1] - pad, b[2] + pad, b[3] + pad];
        out.push(prim(K_ARC, color, paint, [center[0], center[1], radius, hw], [theta0, sweep, 0.0, 0.0], [0.0; 4]), b);
    }

    fn poly(&self, out: &mut Out, it: &Item, outline: f64, outline_rgb: [u8; 3]) {
        let pts = self.scene.points_of(it);
        if pts.len() < 3 {
            return;
        }
        if outline > 0.0 {
            // Stroke of the closed outline path, width 2*outline, round joins.
            out.polyline(pts, outline, true, rgba8(outline_rgb, 1.0), NO_PAINT);
            return;
        }
        let (color, paint) = if it.flags & crate::geometry::ITEM_SEG_BRUSH != 0 { self.brush(out, it, false) } else { (rgba8(self.tint.unwrap_or(it.rgb), it.alpha), NO_PAINT) };
        if convex(pts) {
            for k in 1..pts.len() - 1 {
                tri(out, color, paint, pts[0], pts[k], pts[k + 1]);
            }
            return;
        }
        let mut builder = lyon_path::Path::builder();
        builder.begin(lyon_path::math::point(pts[0][0] as f32, pts[0][1] as f32));
        for p in &pts[1..] {
            builder.line_to(lyon_path::math::point(p[0] as f32, p[1] as f32));
        }
        builder.end(true);
        let tris = crate::assets::triangulate(&builder.build(), lyon_tessellation::FillRule::EvenOdd, 0.05);
        for t in tris.chunks_exact(3) {
            let f = |v: [f32; 2]| [v[0] as f64, v[1] as f64];
            tri(out, color, paint, f(t[0]), f(t[1]), f(t[2]));
        }
    }

    /// Sprite placement (`drawPrimitives` image branch).
    fn image(&self, out: &mut Out, it: &Item, seg: &Segment, a: &ImageAsset) {
        if a.anchor_length == 0.0 {
            return;
        }
        let mirror = seg.mirror != it.image_text_flags;
        let start = if seg.reverse { it.end } else { it.start };
        let theta = (if mirror { it.angle + a.anchor_angle - PI } else { it.angle - a.anchor_angle }) + if seg.reverse { PI } else { 0.0 };
        let k = (it.end[0] - it.start[0]).hypot(it.end[1] - it.start[1]) / a.anchor_length;
        let sx = if mirror { -k } else { k };
        let (sin, cos) = theta.sin_cos();
        let place = |anchor: [f64; 2], px: f64, py: f64| -> [f64; 2] {
            let (lx, ly) = (sx * (px - anchor[0]), k * (py - anchor[1]));
            [start[0] + cos * lx - sin * ly, start[1] + sin * lx + cos * ly]
        };
        // A tinted sprite keeps its coverage and takes the tint as its colour.
        let color = rgba8(self.tint.unwrap_or([255, 255, 255]), it.alpha);
        let tint = if self.tint.is_some() { F_TINT } else { 0 };
        let flags = if a.smooth { F_SMOOTH } else { 0 } | tint;
        // One atlas rectangle drawn over the cel-space rectangle (x, y, w, h); `extra` is the record's last parameter.
        let quad_at = |out: &mut Out, kind: u32, paint: u32, e: &crate::assets::AtlasEntry, o: [f64; 2], u: [f64; 2], v: [f64; 2], extra: f64| {
            let (ux, uy, vx, vy) = (u[0] - o[0], u[1] - o[1], v[0] - o[0], v[1] - o[1]);
            let far = [o[0] + ux + vx, o[1] + uy + vy];
            let xs = [o[0], u[0], v[0], far[0]];
            let ys = [o[1], u[1], v[1], far[1]];
            let b = [
                xs.iter().copied().fold(f64::INFINITY, f64::min),
                ys.iter().copied().fold(f64::INFINITY, f64::min),
                xs.iter().copied().fold(f64::NEG_INFINITY, f64::max),
                ys.iter().copied().fold(f64::NEG_INFINITY, f64::max),
            ];
            let uv = e.uv();
            out.push(prim(kind, color, paint, [o[0], o[1], ux, uy], [vx, vy, e.layer as f64, extra], [uv[0] as f64, uv[1] as f64, uv[2] as f64, uv[3] as f64]), b);
        };
        let quad = |out: &mut Out, kind: u32, paint: u32, e: &crate::assets::AtlasEntry, anchor: [f64; 2], x: f64, y: f64, w: f64, h: f64, extra: f64| {
            quad_at(out, kind, paint, e, place(anchor, x, y), place(anchor, x + w, y), place(anchor, x, y + h), extra);
        };
        // A cel the interface holds live is drawn from its own slots, in place of its published
        // tiles ([`crate::live`]): the same quads, levels and parents, and a floating selection
        // after it through its transform.
        if let Some((view, cel, live)) = self.live.zip(a.cel.as_ref()).and_then(|(view, cel)| view.cel(&cel.id).map(|live| (view, cel, live))) {
            let (first_prim, first_paint) = (out.prims.len(), out.paints.len());
            for (layer, matrix) in [(&live.base, None), (&live.float, live.show_float.then_some(live.matrix))] {
                for level in 0..=crate::drawing::MAX_LEVEL as usize {
                    let span = (crate::drawing::TILE << level) as f64;
                    for &(tx, ty) in layer.drawn(level) {
                        let Some(slot) = layer.slot(level, (tx, ty)) else { continue };
                        let (px, py) = (tx.div_euclid(2), ty.div_euclid(2));
                        let paint = match layer.slot(level + 1, (px, py)) {
                            Some(parent) => {
                                let p = view.entry(parent);
                                let row = out.paints.len() as u32;
                                out.paints.push([p.layer as f32, p.x as f32, p.y as f32, ((tx - 2 * px) + 2 * (ty - 2 * py)) as f32]);
                                row
                            }
                            None => NO_PAINT,
                        };
                        let corner = |cx: f64, cy: f64| match matrix {
                            Some(m) => place(cel.anchor, m[0] * cx + m[2] * cy + m[4], m[1] * cx + m[3] * cy + m[5]),
                            None => place(cel.anchor, cx, cy),
                        };
                        let (x, y) = (tx as f64 * span, ty as f64 * span);
                        quad_at(out, K_IMAGE | F_DRAWING | tint, paint, &view.entry(slot), corner(x, y), corner(x + span, y), corner(x, y + span), level as f64);
                    }
                }
            }
            out.reserve_live_room(first_prim, first_paint);
            return;
        }
        if let Some(tiles) = &a.tiles {
            // Every level's tiles; the shader keeps the level the view calls for (`crate::drawing`).
            let Some(slots) = self.assets.cel_slots(tiles) else { return };
            for (level, drawn) in tiles.levels.iter().enumerate() {
                let span = (crate::drawing::TILE << level) as f64;
                let parents = tiles.levels.get(level + 1).zip(slots.get(level + 1));
                for (i, &(tx, ty)) in drawn.iter().enumerate() {
                    let Some(e) = self.assets.drawing.get(slots[level][i] as usize).filter(|e| e.valid) else { continue };
                    // The tile one level up that covers this one (`F_DRAWING`): what Canvas 2D's
                    // smoothing blends in where the editor paints the cel into a raster.
                    let (px, py) = (tx.div_euclid(2), ty.div_euclid(2));
                    let parent = parents.and_then(|(above, above_slots)| {
                        // Levels are sorted by row, then column (`crate::drawing::level_tiles`).
                        let j = above.binary_search_by_key(&(py, px), |&(x, y)| (y, x)).ok()?;
                        self.assets.drawing.get(above_slots[j] as usize).filter(|e| e.valid)
                    });
                    let paint = match parent {
                        Some(p) => {
                            let row = out.paints.len() as u32;
                            out.paints.push([p.layer as f32, p.x as f32, p.y as f32, ((tx - 2 * px) + 2 * (ty - 2 * py)) as f32]);
                            row
                        }
                        None => NO_PAINT,
                    };
                    quad(out, K_IMAGE | F_DRAWING | tint, paint, e, tiles.anchor, tx as f64 * span, ty as f64 * span, span, span, level as f64);
                }
            }
            return;
        }
        let Some(image) = a.image else { return };
        let Some(e) = self.assets.image(image) else { return };
        let [w, h] = a.display_size.unwrap_or([e.source_w as f64, e.source_h as f64]);
        quad(out, K_IMAGE | flags, NO_PAINT, e, a.anchor_start, 0.0, 0.0, w, h, 0.0);
    }

    /// Where a text's glyph-space point lands (the transform of `drawPrimitives`' text branch).
    fn text_place(it: &Item, seg: &Segment, t: &TextAsset) -> impl Fn(f64, f64) -> [f64; 2] {
        let mirror = seg.mirror != it.image_text_flags;
        let start = if seg.reverse { it.end } else { it.start };
        let theta = it.angle + if seg.reverse { PI } else { 0.0 } - if mirror { PI } else { 0.0 };
        let xs = (it.end[0] - it.start[0]).hypot(it.end[1] - it.start[1]) / t.width;
        let sx = if mirror { -xs } else { xs };
        let sy = it.scale;
        let (sin, cos) = theta.sin_cos();
        move |x: f64, y: f64| -> [f64; 2] {
            let (lx, ly) = (sx * x, sy * y);
            [start[0] + cos * lx - sin * ly, start[1] + sin * lx + cos * ly]
        }
    }

    /// A figure outline around text: every visible glyph stroked `width` wide in
    /// glyph space with round joins, in the outline colour (the editor strokes the
    /// glyph paths under the text's transform, so the outline scales with the text).
    fn text_outline(&self, out: &mut Out, it: &Item, seg: &Segment, t: &TextAsset, width: f32, rgb: [u8; 3]) {
        if t.width == 0.0 || t.placements.is_empty() || width <= 0.0 {
            return;
        }
        let place = Self::text_place(it, seg, t);
        let color = rgba8(rgb, 1.0);
        let level = crate::assets::glyph_level((it.end[0] - it.start[0]).hypot(it.end[1] - it.start[1]) / t.width, it.scale);
        for &(g, dx, dy) in &t.placements {
            let Some(glyph) = t.glyphs.get(g as usize) else { continue };
            let tris = self.assets.glyph_stroke(glyph, width, level);
            for tr in tris.chunks_exact(3) {
                let p = |v: [f32; 2]| place(v[0] as f64 + dx as f64, v[1] as f64 + dy as f64);
                let (a, b, c) = (p(tr[0]), p(tr[1]), p(tr[2]));
                let bounds = [a[0].min(b[0]).min(c[0]), a[1].min(b[1]).min(c[1]), a[0].max(b[0]).max(c[0]), a[1].max(b[1]).max(c[1])];
                out.push(prim(K_TRI, color, NO_PAINT, [a[0], a[1], b[0], b[1]], [c[0], c[1], 0.0, 0.0], [0.0; 4]), bounds);
            }
        }
    }

    /// A lone solid glyph (`glyph_mask`): its [`K_GLYPH`] record, drawn from a mask where the
    /// view allows one, then its triangles flagged [`F_GLYPH_VECTOR`] for other views. The
    /// object's `opacity` is applied to its colour, as the editor's glyph shader applies it:
    /// a glyph does not overlap itself (its triangles share no sample).
    fn glyph(&self, out: &mut Out, it: &Item, mask: GlyphMask, opacity: f64) {
        let fig = self.figure(it);
        let Some(text) = fig.segments.get(it.index as usize).and_then(|seg| fig.text(seg.asset)) else { return };
        let Some(&(g, dx, dy)) = text.placements.first() else { return };
        let level = crate::assets::glyph_level(mask.scale[0], mask.scale[1]);
        let Some(triangles) = text.glyphs.get(g as usize).and_then(|glyph| self.assets.glyph_at(glyph, level)) else { return };
        let index = out.glyphs.len() as u32;
        let color = rgba8(self.tint.unwrap_or(it.rgb), it.alpha.clamp(0.0, 1.0) * opacity.clamp(0.0, 1.0));
        let (sin, cos) = mask.angle.sin_cos();
        let place = |x: f64, y: f64| -> [f64; 2] {
            let (lx, ly) = (mask.scale[0] * (x + dx as f64), mask.scale[1] * (y + dy as f64));
            [mask.origin[0] + cos * lx - sin * ly, mask.origin[1] + sin * lx + cos * ly]
        };
        // The record covers the glyph's bounds and the mask's two texels of padding, which
        // stay within four world units at the lowest raster density.
        let [l, t, r, b] = mask.bounds;
        let corners = [place(l, t), place(r, t), place(l, b), place(r, b)];
        let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
        for p in corners {
            (x0, y0, x1, y1) = (x0.min(p[0]), y0.min(p[1]), x1.max(p[0]), y1.max(p[1]));
        }
        out.push(Prim { kind: K_GLYPH, group: 0, color, paint: NO_PAINT, a: [0.0; 4], b: [f32::from_bits(index), 0.0, 0.0, 0.0], c: [0.0; 4] }, [x0 - 4.0, y0 - 4.0, x1 + 4.0, y1 + 4.0]);
        for tr in triangles.as_chunks::<3>().0 {
            let p = |v: [f32; 2]| place(v[0] as f64, v[1] as f64);
            let (a, b, c) = (p(tr[0]), p(tr[1]), p(tr[2]));
            let bounds = [a[0].min(b[0]).min(c[0]), a[1].min(b[1]).min(c[1]), a[0].max(b[0]).max(c[0]), a[1].max(b[1]).max(c[1])];
            let mut record = prim(K_TRI | F_GLYPH_VECTOR, color, NO_PAINT, [a[0], a[1], b[0], b[1]], [c[0], c[1], 0.0, 0.0], [0.0; 4]);
            record.b[2] = f32::from_bits(index);
            out.push(record, bounds);
        }
        out.glyphs.push(GlyphInstance { mask, triangles });
    }

    /// Vector text (`drawPrimitives` text branch), even-odd filled glyphs.
    fn text(&self, out: &mut Out, it: &Item, seg: &Segment, t: &TextAsset) {
        if t.width == 0.0 || t.placements.is_empty() {
            return;
        }
        let mirror = seg.mirror != it.image_text_flags;
        let start = if seg.reverse { it.end } else { it.start };
        let theta = it.angle + if seg.reverse { PI } else { 0.0 } - if mirror { PI } else { 0.0 };
        let xs = (it.end[0] - it.start[0]).hypot(it.end[1] - it.start[1]) / t.width;
        let sx = if mirror { -xs } else { xs };
        let sy = it.scale;
        let (sin, cos) = theta.sin_cos();
        let place = |x: f64, y: f64| -> [f64; 2] {
            let (lx, ly) = (sx * x, sy * y);
            [start[0] + cos * lx - sin * ly, start[1] + sin * lx + cos * ly]
        };
        let (color, paint) = if let Some(tint) = self.tint {
            (rgba8(tint, it.alpha), NO_PAINT)
        } else if it.color >> 24 != 255 && seg.secondary.is_some() {
            // Vertical gradient from the baseline to the top of the text.
            let (rgb, a) = seg.secondary.unwrap();
            let stops = [(0.0, stop_color(it.rgb, it.alpha)), (1.0, stop_color(self.object_color(rgb, it), 1.0 - a as f64 / 255.0))];
            let p0 = place(0.0, 0.0);
            let p1 = place(0.0, -t.height);
            (rgba8(it.rgb, it.alpha), out.paint(P_LINEAR, [p0[0] as f32, p0[1] as f32, p1[0] as f32, p1[1] as f32], [0.0; 4], &stops))
        } else {
            (rgba8(it.rgb, it.alpha), NO_PAINT)
        };
        // Large text flattens its curves finer, so they stay as close to the outline in the world.
        let level = crate::assets::glyph_level(sx, sy);
        for &(g, dx, dy) in &t.placements {
            let Some(tris) = t.glyphs.get(g as usize).and_then(|glyph| self.assets.glyph_at(glyph, level)) else { continue };
            for tr in tris.chunks_exact(3) {
                let p = |v: [f32; 2]| place(v[0] as f64 + dx as f64, v[1] as f64 + dy as f64);
                let (a, b, c) = (p(tr[0]), p(tr[1]), p(tr[2]));
                let bounds = [a[0].min(b[0]).min(c[0]), a[1].min(b[1]).min(c[1]), a[0].max(b[0]).max(c[0]), a[1].max(b[1]).max(c[1])];
                out.push(prim(K_TRI, color, paint, [a[0], a[1], b[0], b[1]], [c[0], c[1], 0.0, 0.0], [0.0; 4]), bounds);
            }
        }
    }
}

/// StykNowdz, one 3D scene on the stage ([`crate::scene`]): where the faces of a 3D Nowdz model in a scene's depth run go.
/// Its object is moved by `delta` and scaled by `k` about `centre`, as the stage moves a whole object after encoding it
/// (its layer's parallax), and its depths are taken into the measure the models of its layer share (`depth`).
#[derive(Clone, Copy, Debug)]
struct ScenePlace {
    delta: [f32; 2],
    k: f32,
    centre: [f32; 2],
    depth: crate::scene::SceneDepth,
}

impl ScenePlace {
    fn point(&self, p: [f32; 2]) -> [f32; 2] {
        let [cx, cy] = self.centre;
        [cx + (p[0] + self.delta[0] - cx) * self.k, cy + (p[1] + self.delta[1] - cy) * self.k]
    }
}

impl Ctx<'_> {
    /// A depth run: consecutive depth-tested faces of one figure (`paintDepthSurfaces`).
    /// Their depths are normalized over the run's depth range: each mesh's whole range
    /// and each surface's corner depths, as the editor's raster does.
    fn depth_run(&self, out: &mut Out, items: &[Item]) {
        self.depth_run_placed(out, items, &|_| None, None);
    }

    /// [`Ctx::depth_run`] with the faces of each item where `placed` puts them (StykNowdz, one 3D scene on the stage: the
    /// 3D Nowdz models of one layer in one depth run, [`crate::scene`]). A run of placed items has its depths over its
    /// range in the shared measure, 0 the farthest and 1 the nearest; one placed nowhere is as [`Ctx::depth_run`] has it.
    ///
    /// `marks` is told the slot of each item and where its faces begin among `out`'s primitives.
    fn depth_run_placed(&self, out: &mut Out, items: &[Item], placed: &dyn Fn(&Item) -> Option<ScenePlace>, mut marks: Option<&mut Vec<(u32, usize)>>) {
        let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
        let (mut z0, mut z1) = (f64::INFINITY, f64::NEG_INFINITY);
        let mut shared = false;
        for it in items {
            if it.kind == ItemKind::Mesh {
                let Some(mesh) = self.scene.mesh_of(it) else { continue };
                if let Some(b) = mesh.bounds {
                    match placed(it) {
                        Some(place) => {
                            let ([a0, a1], [b0, b1]) = (place.point([b[0], b[1]]), place.point([b[2], b[3]]));
                            (x0, y0, x1, y1) = (x0.min(a0 as f64), y0.min(a1 as f64), x1.max(b0 as f64), y1.max(b1 as f64));
                            (z0, z1) = (z0.min(place.depth.of(mesh.z_min)), z1.max(place.depth.of(mesh.z_max)));
                            shared = true;
                        }
                        None => {
                            (x0, y0, x1, y1) = (x0.min(b[0] as f64), y0.min(b[1] as f64), x1.max(b[2] as f64), y1.max(b[3] as f64));
                            (z0, z1) = (z0.min(mesh.z_min as f64), z1.max(mesh.z_max as f64));
                        }
                    }
                }
                continue;
            }
            for (p, &z) in self.scene.points_of(it).iter().zip(self.scene.depths_of(it)) {
                (x0, y0, x1, y1) = (x0.min(p[0]), y0.min(p[1]), x1.max(p[0]), y1.max(p[1]));
                (z0, z1) = (z0.min(z), z1.max(z));
            }
        }
        // `if(!(maxX>minX&&maxY>minY))return`: a run without area draws nothing.
        if !(x1 > x0 && y1 > y0) {
            return;
        }
        let (z_min, range) = if shared { (0.0f32, 1.0f32) } else { (z0 as f32, (z1 - z0).max(1e-8) as f32) };
        let (shared_low, shared_range) = (z0, (z1 - z0).max(1e-300));
        out.push(prim(K_DEPTH_RESET, 0, NO_PAINT, [x0, y0, x1, y1], [0.0; 4], [0.0; 4]), [x0, y0, x1, y1]);
        // `texture`: a textured face's corner texture coordinates and perspective divisors, its picture's atlas place, its
        // toon shadow and its mode (StykNowdz, styk-draw `F_TEXTURE`: 0 cuts out under half opacity, 2 shows over the face's
        // colour by opacity). An onion skin's tint draws faces in their colour.
        let face = |out: &mut Out, color: [u8; 3], p: [[f32; 2]; 3], d: [f32; 3], texture: Option<([f32; 6], [f32; 3], &crate::assets::AtlasEntry, f32, f32)>| {
            let bounds = [p[0][0].min(p[1][0]).min(p[2][0]) as f64, p[0][1].min(p[1][1]).min(p[2][1]) as f64, p[0][0].max(p[1][0]).max(p[2][0]) as f64, p[0][1].max(p[1][1]).max(p[2][1]) as f64];
            out.grow(bounds[0], bounds[1], bounds[2], bounds[3]);
            let (mut kind, mut rows) = (K_TRI | F_DEPTH, 0.0f32);
            if let Some((uv, w, entry, shadow, mode)) = texture.filter(|_| self.tint.is_none()) {
                let row = out.paints.len() as u32;
                out.paints.push([uv[0], uv[1], uv[2], uv[3]]);
                out.paints.push([uv[4], uv[5], w[0], w[1]]);
                out.paints.push([w[2], entry.layer as f32, shadow, mode]);
                out.paints.push(entry.uv());
                kind |= F_TEXTURE;
                rows = f32::from_bits(row);
            }
            out.prims.push(Prim {
                kind,
                group: 0,
                color: rgba8(self.tint.unwrap_or(color), 1.0),
                paint: NO_PAINT,
                a: [p[0][0], p[0][1], p[1][0], p[1][1]],
                b: [p[2][0], p[2][1], d[0], d[1]],
                c: [d[2], z_min, range, rows],
            });
        };
        for it in items {
            if let Some(marks) = marks.as_deref_mut() {
                marks.push((it.slot, out.prims.len()));
            }
            if it.kind == ItemKind::Mesh {
                let Some(mesh) = self.scene.mesh_of(it) else { continue };
                // Each corner where it is drawn and its depth there: as evaluated, or placed in the scene (ScenePlace).
                let place = placed(it);
                let corner = |v: usize| -> [f32; 2] {
                    let p = [mesh.positions[v * 2], mesh.positions[v * 2 + 1]];
                    place.map_or(p, |place| place.point(p))
                };
                let depth_at = |v: usize| -> f32 {
                    let d = mesh.depth[v];
                    place.map_or(d, |place| ((place.depth.of(d) - shared_low) / shared_range) as f32)
                };
                // A fire turns colours of its face: the rows for each picture of that, made once.
                let dyed = self.lit.iter().find(|l| l.slot == it.slot && l.dye.is_some() && self.tint.is_none() && it.chain == crate::geometry::NO_CHAIN).zip(self.figure(it).mesh.as_deref());
                // Its burning hair is the fire's own dark colour, so that none of its own shows where the fire is torn.
                let burnt = dyed.and_then(|(lit, plan)| {
                    let dye = lit.dye.filter(|d| d.hair.1 > 0.5)?;
                    Some((crate::vfx::generated::fire::hair_faces(plan, mesh, dye.hair_part)?, dye.under.map(|v| (v * 255.0).round() as u8)))
                });
                // Its ink outline shell is left out of a drawing too fast for one.
                let shells = self.lit.iter().any(|l| l.slot == it.slot && l.bare()).then(|| crate::vfx::generated::fire::shell_faces(self.figure(it).mesh.as_deref()?, mesh)).flatten();
                let mut dyes: Vec<(Option<u32>, u32)> = Vec::new();
                let mut turn = |out: &mut Out, image: Option<u32>| {
                    let Some((lit, plan)) = dyed else { return };
                    let row = match dyes.iter().find(|d| d.0 == image) {
                        Some(d) => d.1,
                        None => {
                            let at = lit.dye_rows(self.assets, plan, image).map_or(NO_PAINT, |rows| { let at = out.paints.len() as u32; out.paints.extend(rows); at });
                            dyes.push((image, at));
                            at
                        }
                    };
                    if let Some(p) = out.prims.last_mut().filter(|_| row != NO_PAINT) {
                        p.kind |= F_TINT;
                        p.paint = row;
                    }
                };
                for t in it.faces.0 as usize..it.faces.1 as usize {
                    if shells.as_ref().is_some_and(|shells| shells.get(t) == Some(&true)) {
                        continue;
                    }
                    let v = [mesh.triangles[t * 3] as usize, mesh.triangles[t * 3 + 1] as usize, mesh.triangles[t * 3 + 2] as usize];
                    if self.veil.as_ref().is_some_and(|(slot, hair)| *slot == it.slot && hair.get(t) == Some(&true)) {
                        face(out, [0, 0, 0], v.map(corner), v.map(depth_at), None);
                        if let Some(p) = out.prims.last_mut() {
                            p.color = 0;
                        }
                        continue;
                    }
                    if let Some((_, under)) = burnt.as_ref().filter(|(hair, _)| hair.get(t) == Some(&true)) {
                        face(out, *under, v.map(corner), v.map(depth_at), None);
                        continue;
                    }
                    let color = mesh.colors.get(mesh.materials[t] as usize).copied().unwrap_or([0, 0, 0]);
                    let texture = mesh
                        .images
                        .get(t)
                        .filter(|&&image| image != crate::spatial::NO_IMAGE)
                        .and_then(|&image| self.assets.image(image).filter(|entry| entry.valid).map(|entry| (image, entry)))
                        .map(|(image, entry)| {
                            // A toon face in shadow darkens its picture as the shadow of white (its shadow number: the
                            // strength, or the shadow colour picked; 0 when lit; styk-draw `toon_shade`).
                            // Each tone's colours are as many as the palette's (the shadow's first colour), from its start.
                            let material = mesh.materials[t];
                            let palette = mesh.shadow.map_or(0, |(at, _)| at);
                            let in_tone = |at: u16| material >= at && material < at.saturating_add(palette);
                            let shadow = mesh.tones.iter().find(|&&(_, at, _)| in_tone(at)).map(|&(_, _, number)| number)
                                .or(mesh.shadow.filter(|&(at, _)| in_tone(at)).map(|(_, number)| number))
                                .unwrap_or(0.0);
                            let mode = if mesh.overlays.contains(&image) { 2.0 } else { 0.0 };
                            (<[f32; 6]>::try_from(&mesh.uvs[t * 6..t * 6 + 6]).unwrap(), v.map(|v| mesh.w.get(v).copied().unwrap_or(1.0)), entry, shadow, mode)
                        });
                    let drawn = texture.is_some() && self.tint.is_none();
                    let shadow = texture.map_or(0.0, |(_, _, _, shadow, _)| shadow);
                    face(out, color, v.map(corner), v.map(depth_at), texture);
                    if drawn && mesh.face.as_ref().is_some_and(|f| mesh.images.get(t) == Some(&f.image)) {
                        turn(out, None);
                    }
                    // Glowing marks (StykNowdz, crate::glow): over the faces that show their texture, at their depth and
                    // never shaded, as a decal the texture's shape: the marks in the glow colour, then their white-hot core.
                    // Before a 2D face's drawings, so an eye drawn over a glowing mark covers its glow as it covers the mark.
                    if let Some(glow) = mesh.glow.as_ref().filter(|_| drawn) {
                        for layer in glow.marks.iter().filter(|l| mesh.images.get(t) == Some(&l.image)) {
                            let uv = &mesh.uvs[t * 6..t * 6 + 6];
                            let m = crate::glow::WHOLE_TEXTURE;
                            let st = [0, 1, 2].map(|k| {
                                let (u, v) = (uv[k * 2] as f64, uv[k * 2 + 1] as f64);
                                [(m[0] * u + m[1] * v + m[2]) as f32, (m[3] * u + m[4] * v + m[5]) as f32]
                            });
                            let p = v.map(corner);
                            let (d, w) = (v.map(depth_at), v.map(|v| mesh.w.get(v).copied().unwrap_or(1.0)));
                            for (image, opacity) in [(layer.color, layer.color_opacity), (layer.core, layer.core_opacity)] {
                                if opacity <= 0.0 || image == crate::spatial::NO_IMAGE {
                                    continue;
                                }
                                let Some(picture) = self.assets.image(image).filter(|e| e.valid) else { continue };
                                let row = out.paints.len() as u32;
                                out.paints.push([st[0][0], st[0][1], st[1][0], st[1][1]]);
                                out.paints.push([st[2][0], st[2][1], w[0], w[1]]);
                                out.paints.push([w[2], picture.layer as f32, 0.0, 1.0]);
                                out.paints.push(picture.uv());
                                out.paints.push(crate::face::WHOLE.map(|x| x as f32));
                                out.paints.push([-1.0, opacity, 0.0, 0.0]);
                                out.paints.push([0.0; 4]);
                                out.paints.push(crate::face::WHOLE.map(|x| x as f32));
                                out.prims.push(Prim {
                                    kind: K_TRI | F_DEPTH | F_TEXTURE,
                                    group: 0,
                                    color: rgba8([0, 0, 0], 0.0),
                                    paint: NO_PAINT,
                                    a: [p[0][0], p[0][1], p[1][0], p[1][1]],
                                    b: [p[2][0], p[2][1], d[0], d[1]],
                                    c: [d[2], z_min, range, f32::from_bits(row)],
                                });
                            }
                        }
                    }
                    // A 2D face (StykNowdz): its drawings over the faces that show its texture, at their depth, blended.
                    if let Some(drawing) = mesh.face.as_ref().filter(|f| drawn && mesh.images.get(t) == Some(&f.image)) {
                        let uv = &mesh.uvs[t * 6..t * 6 + 6];
                        let corners = [0, 1, 2].map(|k| [uv[k * 2] as f64, uv[k * 2 + 1] as f64]);
                        let p = v.map(corner);
                        let (d, w) = (v.map(depth_at), v.map(|v| mesh.w.get(v).copied().unwrap_or(1.0)));
                        for decal in &drawing.decals {
                            let st = corners.map(|c| decal.at(c));
                            // A face wholly outside the drawing's box shows none of it.
                            if (0..2).any(|k| st.iter().all(|c| c[k] < 0.0) || st.iter().all(|c| c[k] > 1.0)) {
                                continue;
                            }
                            let Some(picture) = self.assets.image(decal.image).filter(|e| e.valid) else { continue };
                            let mask = (decal.mask != crate::face::NO_IMAGE).then(|| self.assets.image(decal.mask).filter(|e| e.valid));
                            if mask.is_some_and(|m| m.is_none()) {
                                continue;
                            }
                            let row = out.paints.len() as u32;
                            let st = st.map(|c| c.map(|x| x as f32));
                            out.paints.push([st[0][0], st[0][1], st[1][0], st[1][1]]);
                            out.paints.push([st[2][0], st[2][1], w[0], w[1]]);
                            out.paints.push([w[2], picture.layer as f32, shadow, 1.0]);
                            out.paints.push(picture.uv());
                            out.paints.push(decal.picture.map(|x| x as f32));
                            let mask = mask.flatten();
                            out.paints.push([mask.map_or(-1.0, |m| m.layer as f32), decal.opacity, 0.0, 0.0]);
                            out.paints.push(mask.map_or([0.0; 4], |m| m.uv()));
                            out.paints.push(decal.mask_picture.map(|x| x as f32));
                            out.prims.push(Prim {
                                kind: K_TRI | F_DEPTH | F_TEXTURE,
                                group: 0,
                                color: rgba8([0, 0, 0], 0.0),
                                paint: NO_PAINT,
                                a: [p[0][0], p[0][1], p[1][0], p[1][1]],
                                b: [p[2][0], p[2][1], d[0], d[1]],
                                c: [d[2], z_min, range, f32::from_bits(row)],
                            });
                            turn(out, Some(decal.image));
                            // Glowing marks on this drawing (an eyelid, a mouth shape): right over it, placed and cut as
                            // it is and never shaded, so the drawings laid after it cover its glow too.
                            for layer in mesh.glow.iter().flat_map(|g| g.marks.iter()).filter(|l| l.image == decal.image) {
                                for (image, opacity) in [(layer.color, layer.color_opacity), (layer.core, layer.core_opacity)] {
                                    let opacity = opacity * decal.opacity;
                                    if opacity <= 0.0 || image == crate::spatial::NO_IMAGE {
                                        continue;
                                    }
                                    let Some(glow) = self.assets.image(image).filter(|e| e.valid) else { continue };
                                    let row = out.paints.len() as u32;
                                    out.paints.push([st[0][0], st[0][1], st[1][0], st[1][1]]);
                                    out.paints.push([st[2][0], st[2][1], w[0], w[1]]);
                                    out.paints.push([w[2], glow.layer as f32, 0.0, 1.0]);
                                    out.paints.push(glow.uv());
                                    out.paints.push(decal.picture.map(|x| x as f32));
                                    out.paints.push([mask.map_or(-1.0, |m| m.layer as f32), opacity, 0.0, 0.0]);
                                    out.paints.push(mask.map_or([0.0; 4], |m| m.uv()));
                                    out.paints.push(decal.mask_picture.map(|x| x as f32));
                                    out.prims.push(Prim {
                                        kind: K_TRI | F_DEPTH | F_TEXTURE,
                                        group: 0,
                                        color: rgba8([0, 0, 0], 0.0),
                                        paint: NO_PAINT,
                                        a: [p[0][0], p[0][1], p[1][0], p[1][1]],
                                        b: [p[2][0], p[2][1], d[0], d[1]],
                                        c: [d[2], z_min, range, f32::from_bits(row)],
                                    });
                                }
                            }
                        }
                    }
                }
                continue;
            }
            // A face is a triangle, or a quad a near clip made: a fan from its first corner.
            let (points, depths) = (self.scene.points_of(it), self.scene.depths_of(it));
            for k in 1..points.len() - 1 {
                let v = [0, k, k + 1];
                face(out, it.rgb, v.map(|v| [points[v][0] as f32, points[v][1] as f32]), v.map(|v| depths[v] as f32), None);
            }
        }
    }
}

fn tri(out: &mut Out, color: u32, paint: u32, a: [f64; 2], b: [f64; 2], c: [f64; 2]) {
    let bounds = [a[0].min(b[0]).min(c[0]), a[1].min(b[1]).min(c[1]), a[0].max(b[0]).max(c[0]), a[1].max(b[1]).max(c[1])];
    out.push(prim(K_TRI, color, paint, [a[0], a[1], b[0], b[1]], [c[0], c[1], 0.0, 0.0], [0.0; 4]), bounds);
}

/// Strictly convex simple polygon (same turn direction everywhere, one winding).
fn convex(p: &[[f64; 2]]) -> bool {
    let n = p.len();
    if n < 3 {
        return false;
    }
    let mut sign = 0.0;
    let mut turn = 0.0;
    for i in 0..n {
        let (a, b, c) = (p[i], p[(i + 1) % n], p[(i + 2) % n]);
        let (ux, uy, vx, vy) = (b[0] - a[0], b[1] - a[1], c[0] - b[0], c[1] - b[1]);
        let cross = ux * vy - uy * vx;
        if cross.abs() < 1e-12 {
            continue;
        }
        if sign == 0.0 {
            sign = cross.signum();
        } else if cross.signum() != sign {
            return false;
        }
        turn += (ux * vy - uy * vx).atan2(ux * vx + uy * vy);
    }
    sign != 0.0 && (turn.abs() - 2.0 * PI).abs() < 1e-3
}

/// One object's primitives with its isolation structure.
struct ObjectOut {
    opacity: f64,
    outline_alpha: f64,
    outline: Out,
    items: Out,
    /// Nodes with a stack of their own, filtered on their own layer, each
    /// inserted before item primitive `at` of `items`, in order.
    nodes: Vec<Node>,
    /// The object's own effects (`figure` stack), over its outline and items.
    figure: Option<Box<Fx>>,
    /// Per item: what `objectBounds` reads, and the padding of the object's
    /// own stacks on it (figure and node), for the layers that enclose the
    /// object. Empty when the frame has no effects.
    extents: Vec<(Extent, f64)>,
    /// The object carries effects of its own (figure or node stacks).
    has_fx: bool,
    /// The object holds depth-tested faces or text that is not a lone glyph, which the
    /// editor draws from a raster of the object's own (`requiresCompatibilityTexture`).
    raster: bool,
    /// One current drawing image, before expansion into tiles. This describes
    /// the editor entry, not the number or kinds of emitted primitives.
    single_drawing: bool,
    /// `objectBounds` of the object (x, y, width, height), with effect padding;
    /// measured when the frame has effects, depth-tested faces, text or planes.
    bounds: [f64; 4],
    /// StykNowdz: the plane a swung camera sees the object on ([`Push::plane`]), its artwork as built (not moved).
    plane: Option<[f64; 9]>,
}

/// A node with its own stack.
struct Node {
    at: usize,
    out: Out,
    fx: Fx,
}

/// A stack and the rectangles the editor filters it on.
#[derive(Clone, Debug)]
struct Fx {
    stack: Vec<Arc<Effect>>,
    /// `objectBounds` with effect padding, and without: `[x, y, width, height]`.
    bounds: [f64; 4],
    domain: [f64; 4],
    /// The scale effect sizes are multiplied by.
    scale: f64,
    /// The largest padding of one item.
    padding: f64,
}

impl Fx {
    fn translate(&mut self, d: [f64; 2]) {
        self.bounds[0] += d[0];
        self.bounds[1] += d[1];
        self.domain[0] += d[0];
        self.domain[1] += d[1];
    }
    /// Scales the effects' boxes by `k` about `c`, and the sizes the effects are drawn at with them.
    fn scale_about(&mut self, k: f64, c: [f64; 2]) {
        for rect in [&mut self.bounds, &mut self.domain] {
            *rect = scaled_rect(*rect, k, c);
        }
        self.scale *= k;
        self.padding *= k;
    }
}

/// A box `[x, y, width, height]` scaled by `k` (positive) about `c`.
fn scaled_rect(r: [f64; 4], k: f64, c: [f64; 2]) -> [f64; 4] {
    [c[0] + (r[0] - c[0]) * k, c[1] + (r[1] - c[1]) * k, r[2] * k, r[3] * k]
}

/// Whether the resolved background owner is exactly one solid paint. A
/// degenerate gradient, missing-image fallback or transition is not admitted.
pub fn plain_solid_background(doc: &Document, scene: &Scene) -> bool {
    if doc.layers.as_ref().is_some_and(|l| !l.scene_visible) || scene.background_color.is_some() { return true; }
    let (a, _, mix) = scene.background;
    mix <= 0.0 && doc.backgrounds.iter().find(|b|b.id==a).is_some_and(|b|matches!(b.kind,BackgroundKind::Solid { .. }))
}

/// The background layers (`drawBackground`), as view-filling primitives.
fn background(doc: &Document, assets: &Assets, scene: &Scene, editor_color: Option<u32>, out: &mut Out) {
    // `sceneBackgroundColor`: a hidden Scene layer is transparent; a colour key replaces the fill.
    // The editor's own canvas colour comes before both.
    let scene_hidden = doc.layers.as_ref().is_some_and(|l| !l.scene_visible);
    let key = editor_color.or(if scene_hidden { Some(0) } else { scene.background_color });
    if let Some(argb) = key {
        let everywhere = [f64::NEG_INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::INFINITY];
        out.push(prim(K_FILL_VIEW, argb8(argb), NO_PAINT, [0.0; 4], [0.0; 4], [0.0; 4]), everywhere);
        return;
    }
    let (a, b, mix) = scene.background;
    let (w, h) = (doc.canvas[0] as f64, doc.canvas[1] as f64);
    let mut layer = |id: u32, alpha: f64| {
        let bg = doc.backgrounds.iter().find(|x| x.id == id);
        let fill = |color: u32, paint: u32| prim(K_FILL_VIEW, color, paint, [0.0; 4], [0.0; 4], [0.0; 4]);
        let everywhere = [f64::NEG_INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::INFINITY];
        let with_alpha = |c: u32| -> u32 {
            let a = ((c >> 24) as f64 * alpha).round() as u32;
            (c & 0x00ff_ffff) | a.min(255) << 24
        };
        let argb_stop = |raw: u32| -> [f32; 4] {
            [(raw >> 16 & 255) as f32 / 255.0, (raw >> 8 & 255) as f32 / 255.0, (raw & 255) as f32 / 255.0, ((raw >> 24) as f64 / 255.0 * alpha) as f32]
        };
        match bg.map(|b| &b.kind) {
            None => out.push(fill(with_alpha(0xffff_ffff), NO_PAINT), everywhere),
            Some(BackgroundKind::Solid { argb }) => out.push(fill(with_alpha(argb8(*argb)), NO_PAINT), everywhere),
            Some(BackgroundKind::Linear { a, b, x1, y1, x2, y2 }) => {
                let rec = out.paint(P_LINEAR, [(x1 * w) as f32, (y1 * h) as f32, (x2 * w) as f32, (y2 * h) as f32], [0.0; 4], &[(0.0, argb_stop(*a)), (1.0, argb_stop(*b))]);
                out.push(fill(0, rec), everywhere);
            }
            Some(BackgroundKind::Radial { a, b, x1, y1, x2, y2 }) => {
                let outer = y2 * h;
                if outer <= 0.0 {
                    out.push(fill(with_alpha(argb8(*a)), NO_PAINT), everywhere);
                } else {
                    let inner = (x2 * h).max(0.0).min(0.99 * outer);
                    let rec = out.paint(
                        P_RADIAL_RING,
                        [(x1 * w) as f32, (y1 * h) as f32, inner as f32, outer as f32],
                        [0.0; 4],
                        &[(0.0, argb_stop(*b)), (1.0, argb_stop(*a))],
                    );
                    out.push(fill(0, rec), everywhere);
                }
            }
            Some(BackgroundKind::Paint(p)) => {
                let stops: Vec<(f32, [f32; 4])> = p.stops.iter().map(|s| (s.offset as f32, stop_color(s.rgb, s.opacity * alpha))).collect();
                if stops.len() == 1 || p.kind == PaintKind::Solid {
                    let c = stops[0].1;
                    out.push(fill(rgba8([(c[0] * 255.0) as u8, (c[1] * 255.0) as u8, (c[2] * 255.0) as u8], c[3] as f64), NO_PAINT), everywhere);
                } else {
                    let rec = paint_record(out, p, &stops, [0.0, h / 2.0], [w, h / 2.0]);
                    out.push(fill(0, rec), everywhere);
                }
            }
            Some(BackgroundKind::Image { image }) => {
                let Some(e) = image.and_then(|i| assets.image(i)) else { return };
                let (iw, ih) = (e.source_w as f64, e.source_h as f64);
                let s = (w / iw).max(h / ih);
                let uv = e.uv();
                out.push(
                    prim(K_BG_IMAGE, rgba8([255, 255, 255], alpha), NO_PAINT, [iw * s, ih * s, e.layer as f64, 0.0], [0.0; 4], [uv[0] as f64, uv[1] as f64, uv[2] as f64, uv[3] as f64]),
                    everywhere,
                );
            }
        }
    };
    layer(a, 1.0);
    if mix > 0.0 {
        layer(b, mix / 255.0);
    }
}

/// What the editor changes about a frame without changing the document: figures
/// hidden for this session, figures being dragged, and its own canvas colour.
#[derive(Clone, Copy, Debug, Default)]
pub struct Overrides<'a> {
    /// Object slots that are not drawn (`true` = hidden). Shorter than the frame = the rest are shown.
    pub hidden: &'a [bool],
    /// World-space offsets of objects being dragged, by slot.
    pub translations: &'a [(u32, [f64; 2])],
    /// An ARGB colour replacing the scene background (Build mode's canvas colour).
    pub background: Option<u32>,
    /// Draw without effects (the editor's effects preview is off).
    pub bypass_effects: bool,
    /// The frame's generated effects ([`crate::vfx::generated::build`]), drawn beside
    /// their targets (not in onion skins), unless effects are bypassed.
    pub generators: Option<&'a crate::vfx::generated::Batch>,
    /// Drawing cels the interface holds live: drawn in place of their published tiles.
    pub live: Option<LiveView<'a>>,
    /// The camera's push-in through the layers at a distance (StykNowdz; [`crate::parallax::Parallax::push`]).
    pub push: Push<'a>,
}

/// The camera's push-in through the layers at a distance (StykNowdz, src/layer-distance.mjs): each object slot's scale about
/// `centre` (the camera's centre in the world) beyond the camera's own push, which its view takes, applied after the slot's
/// translation. 1 (and a slot past the end) leaves an object as it is; 0 is a layer the camera has passed: not drawn.
#[derive(Clone, Copy, Debug, Default)]
pub struct Push<'a> {
    pub scales: &'a [f64],
    pub centre: [f64; 2],
    /// StykNowdz, the camera all the way round: by slot, the plane a swung camera sees a flat object on
    /// ([`crate::parallax::Parallax::planes`]): it is drawn on that plane instead of moved and scaled. Empty unswung.
    pub planes: &'a [Option<[f64; 9]>],
}

impl Push<'_> {
    /// The scale of the object in `slot`.
    pub fn of(&self, slot: u32) -> f64 {
        self.scales.get(slot as usize).copied().unwrap_or(1.0)
    }

    /// The plane the object in `slot` is drawn on, when the camera is swung and it is flat.
    pub fn plane(&self, slot: u32) -> Option<[f64; 9]> {
        self.planes.get(slot as usize).copied().flatten()
    }
}

impl Out {
    /// Moves every primitive, paint and polyline vertex by `d`.
    fn translate(&mut self, d: [f64; 2]) {
        let (dx, dy) = (d[0] as f32, d[1] as f32);
        for p in &mut self.prims {
            match p.kind & 255 {
                K_CAPSULE | K_BOX | K_POLYLINE | K_DEPTH_RESET => {
                    p.a = [p.a[0] + dx, p.a[1] + dy, p.a[2] + dx, p.a[3] + dy];
                }
                K_TRI => {
                    p.a = [p.a[0] + dx, p.a[1] + dy, p.a[2] + dx, p.a[3] + dy];
                    p.b[0] += dx;
                    p.b[1] += dy;
                }
                K_ARC | K_DISC | K_RING | K_IMAGE => {
                    p.a[0] += dx;
                    p.a[1] += dy;
                }
                _ => {}
            }
        }
        for point in &mut self.points {
            point[0] += dx;
            point[1] += dy;
        }
        for glyph in &mut self.glyphs {
            glyph.mask.origin = [glyph.mask.origin[0] + d[0], glyph.mask.origin[1] + d[1]];
        }
        // The table also holds drawing-parent and generator rows, which are
        // atlas/parameter data rather than world geometry. Follow actual paint
        // references and translate each shared gradient only once.
        let mut translated = HashSet::new();
        for p in &self.prims {
            if p.paint == NO_PAINT || p.kind & F_DRAWING != 0 || matches!(p.kind & 255, K_PARTICLE | K_BEAM | K_FLAME) || !translated.insert(p.paint) {
                continue;
            }
            let at = p.paint as usize;
            let kind = self.paints[at][0];
            let g = &mut self.paints[at + 1];
            g[0] += dx;
            g[1] += dy;
            if kind == P_LINEAR {
                g[2] += dx;
                g[3] += dy;
            }
        }
        if self.bounds[0] <= self.bounds[2] {
            self.bounds = [self.bounds[0] + dx, self.bounds[1] + dy, self.bounds[2] + dx, self.bounds[3] + dy];
        }
    }

    /// Scales every primitive, paint and polyline vertex by `k` (positive) about `c`, as a camera pushing in through a
    /// layer at a distance sees it (StykNowdz, [`Push`]): points move, widths, radii, image axes and glyph sizes grow,
    /// depths and texture coordinates stay. Generated-effect draws keep their own transform ([`K_PARTICLE`], [`K_BEAM`], [`K_FLAME`]).
    fn scale_about(&mut self, k: f64, c: [f64; 2]) {
        let (k, cx, cy) = (k as f32, c[0] as f32, c[1] as f32);
        let x = |v: f32| cx + (v - cx) * k;
        let y = |v: f32| cy + (v - cy) * k;
        for p in &mut self.prims {
            match p.kind & 255 {
                K_CAPSULE | K_BOX => {
                    p.a = [x(p.a[0]), y(p.a[1]), x(p.a[2]), y(p.a[3])];
                    p.b[0] *= k;
                }
                K_POLYLINE => {
                    p.a = [x(p.a[0]), y(p.a[1]), x(p.a[2]), y(p.a[3])];
                    p.b[0] *= k;
                }
                K_DEPTH_RESET => p.a = [x(p.a[0]), y(p.a[1]), x(p.a[2]), y(p.a[3])],
                K_TRI => {
                    p.a = [x(p.a[0]), y(p.a[1]), x(p.a[2]), y(p.a[3])];
                    p.b[0] = x(p.b[0]);
                    p.b[1] = y(p.b[1]);
                }
                K_ARC | K_RING => p.a = [x(p.a[0]), y(p.a[1]), p.a[2] * k, p.a[3] * k],
                K_DISC => p.a = [x(p.a[0]), y(p.a[1]), p.a[2] * k, p.a[3]],
                K_IMAGE => {
                    p.a = [x(p.a[0]), y(p.a[1]), p.a[2] * k, p.a[3] * k];
                    p.b[0] *= k;
                    p.b[1] *= k;
                }
                _ => {}
            }
        }
        for point in &mut self.points {
            *point = [x(point[0]), y(point[1])];
        }
        for glyph in &mut self.glyphs {
            let (o, kk) = (glyph.mask.origin, k as f64);
            glyph.mask.origin = [c[0] + (o[0] - c[0]) * kk, c[1] + (o[1] - c[1]) * kk];
            glyph.mask.scale = [glyph.mask.scale[0] * kk, glyph.mask.scale[1] * kk];
        }
        // As in `translate`: the paints the primitives use, each once; a gradient's points move and its sizes grow.
        let mut scaled = HashSet::new();
        for p in &self.prims {
            if p.paint == NO_PAINT || p.kind & F_DRAWING != 0 || matches!(p.kind & 255, K_PARTICLE | K_BEAM | K_FLAME) || !scaled.insert(p.paint) {
                continue;
            }
            let at = p.paint as usize;
            let kind = self.paints[at][0];
            let g = &mut self.paints[at + 1];
            g[0] = x(g[0]);
            g[1] = y(g[1]);
            if kind == P_LINEAR {
                g[2] = x(g[2]);
                g[3] = y(g[3]);
            } else if kind == P_RADIAL {
                g[2] *= k;
            } else if kind == P_DIAMOND {
                g[3] *= k;
            } else if kind == P_RADIAL_RING {
                g[2] *= k;
                g[3] *= k;
            }
        }
        if self.bounds[0] <= self.bounds[2] {
            self.bounds = [x(self.bounds[0]), y(self.bounds[1]), x(self.bounds[2]), y(self.bounds[3])];
        }
    }
}

/// How far a `K_BOX` stroke of half width `hw` reaches beyond the rectangle of its endpoints: the body extends `hw` past each endpoint along
/// the stroke, so a corner reaches `hw·√2` on a diagonal. The encoder pads the primitive's bounds by it, and so does [`cull_outside`].
pub(crate) fn box_reach(hw: f64) -> f64 {
    hw * std::f64::consts::SQRT_2
}

/// Encodes a scene. Objects encode in parallel; groups are merged in order.
pub fn encode(doc: &Document, assets: &Assets, scene: &Scene) -> DrawList {
    encode_with(doc, assets, scene, &Overrides::default())
}

/// [`encode`] with the editor's session overrides applied.
pub fn encode_with(doc: &Document, assets: &Assets, scene: &Scene, overrides: &Overrides<'_>) -> DrawList {
    encode_composed(doc, assets, scene, overrides, &[], None)
}

/// An onion skin: another tick's scene, drawn faded and optionally in one colour.
#[derive(Clone, Copy)]
pub struct Ghost<'a> {
    pub scene: &'a Scene,
    /// Opacity of the whole ghost frame, applied once after its figures composite.
    pub opacity: f64,
    pub tint: Option<[u8; 3]>,
    /// Object slots of the ghost scene that are not drawn.
    pub hidden: &'a [bool],
    /// StykNowdz: where the camera the frame is shown through puts the ghost's objects ([`crate::parallax::resolve`]).
    pub seen: Option<&'a crate::parallax::Parallax>,
}

/// One step of the painter order of a composed frame.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Layer {
    /// The object in this slot of the frame being edited.
    Current(u32),
    /// The object in this slot of a ghost.
    Ghost(u32, u32),
}

/// What encoding keeps of each object for the next frame of the same document: an object whose build the scene's memory kept
/// ([`Scene::built_in`]) is encoded as it was. Only a plain frame is kept: nothing in it draws effects, 3D faces or text and the object is not
/// being dragged, so what an object is encoded as depends on its items alone. While drawing cels are held live, an object that draws
/// a cel is encoded every frame (its tiles are the live slots, which change between frames) and the others are kept.
#[derive(Default)]
pub struct EncodeMemory {
    /// What the kept objects were encoded under: the atlas their pictures are placed in, whether effects are bypassed.
    context: Option<(u64, bool, bool)>,
    /// By slot: the build that made the object, how many items it has, and what they were encoded as.
    objects: std::collections::HashMap<u32, (u64, usize, Arc<ObjectOut>)>,
    /// The onion skins the last frame was drawn with, encoded: a ghost is the same scene every step of a gesture.
    ghosts: Vec<(GhostKey, Arc<Encoded>)>,
    /// The lists [`encode_composed_shared`] returned last, oldest first, with what each was put together from.
    lists: Vec<(Arc<DrawList>, Layout)>,
    /// How many lists were written over an earlier one.
    written_over: u64,
}

impl EncodeMemory {
    /// Lets go of the lists kept to write over ([`encode_composed_shared`]) but the last one returned: the frame stays on show.
    pub fn rest(&mut self) {
        let keep = self.lists.len().saturating_sub(1);
        self.lists.drain(..keep);
    }

    /// How many of the lists [`encode_composed_shared`] returned were written over an earlier one in place.
    pub fn written_over(&self) -> u64 {
        self.written_over
    }

    /// How many objects are kept for the next frame.
    pub fn kept(&self) -> usize {
        self.objects.len()
    }
}

/// What a ghost is encoded from: the scene (by its stamp), the assets its pictures are placed in, and the settings that change how it is encoded.
#[derive(PartialEq)]
struct GhostKey {
    stamp: u64,
    assets: u64,
    bypass: bool,
    tint: Option<[u8; 3]>,
    hidden: Vec<bool>,
    seen: Option<crate::parallax::Parallax>,
}

/// One scene's objects, encoded and ready to be placed in any order.
struct Encoded {
    /// Item ranges of consecutive items of one figure instance (same slot and clip chain).
    runs: Vec<(usize, usize)>,
    objects: Vec<Option<Arc<ObjectOut>>>,
    /// Run range per object slot.
    of_slot: std::collections::HashMap<u32, (usize, usize)>,
    /// The scene's effects are drawn.
    fx: bool,
    /// By run, the turn of a 3D scene it is, when effects are drawn between its models ([`aura::turns`]); empty when none is.
    turns: Vec<Option<aura::Turn>>,
    /// By slot, a model without its hair, drawn over the fire of that ([`aura::Lit::veil`]).
    veils: Vec<(u32, Arc<ObjectOut>)>,
    /// By run, figures as they stood earlier, drawn right behind what is there now ([`crate::vfx::generated::batch::Echo`]).
    echoes: Vec<(usize, Arc<ObjectOut>)>,
}

/// The effects of the object an item belongs to: the frame's own object, or
/// the innermost object of a movieclip chain (from that clip's frame).
fn object_fx<'s>(scene: &'s Scene, it: &Item) -> Option<&'s ObjectVfx> {
    if it.chain == crate::geometry::NO_CHAIN {
        return scene.vfx.as_deref()?.object(it.slot);
    }
    let &(owner, part) = scene.chains[it.chain as usize].last()?;
    scene.clip_vfx.get(owner as usize)?.as_deref()?.object(part)
}

/// `objectBounds` of a frame's whole artwork, as the editor measures it to fit a library
/// preview (the library's preview): every item's box grown by half its stroke,
/// its outline, three units and the reach of the effects on it (`drawableVfxPadding`: its
/// object's figure stack, its node's stack, and the figure stacks of the movieclip
/// instances it is drawn in). `[x, y, width, height]` in whole units; `None` when the
/// frame draws no item.
pub fn artwork_bounds(assets: &Assets, scene: &Scene) -> Option<[f64; 4]> {
    if scene.items.is_empty() {
        return None;
    }
    let mut acc = EMPTY;
    let fx = has_effects(scene);
    for it in &scene.items {
        let Some(extent) = item_extent(scene, assets, it) else { continue };
        extent.include(&mut acc, if fx { item_padding(scene, it) } else { 0.0 });
    }
    Some(rounded(acc))
}

/// `objectBounds(items, {vfxBounds: false})` of what the objects at `slots` paint, the content of a movieclip instance
/// among them (the effects gizmo measures a figure by it): every item's box grown by half its stroke, its outline and three
/// units, without the reach of the effects. `[x, y, width, height]` in whole units; `None` when they paint nothing.
pub fn objects_artwork_bounds(scene: &Scene, images: &impl crate::vfx::layers::ImageSizes, slots: &[u32]) -> Option<[f64; 4]> {
    let mut acc = EMPTY;
    let mut any = false;
    for it in scene.items.iter().filter(|it| slots.contains(&it.slot)) {
        let Some(extent) = item_extent(scene, images, it) else { continue };
        extent.include(&mut acc, 0.0);
        any = true;
    }
    any.then(|| rounded(acc))
}

/// Whether any effect applies to the scene's figures or its movieclip instances.
fn has_effects(scene: &Scene) -> bool {
    scene.vfx.is_some() || scene.clip_vfx.iter().any(Option::is_some)
}

/// `drawableVfxPadding`: how far the effects on an item reach beyond it. Its object's figure stack
/// and its node's stack, and the figure stacks of the movieclip instances it is drawn in.
fn item_padding(scene: &Scene, it: &Item) -> f64 {
    let mut pad = 0.0;
    let scale = it.scale.abs();
    if let Some(own) = object_fx(scene, it) {
        if !own.figure.is_empty() {
            pad += crate::vfx::padding(&own.figure, scale, 0.0);
        }
        if let Some(stack) = node_stack(own, &scene.figures[it.figure as usize], it) {
            pad += crate::vfx::padding(stack, scale, 0.0);
        }
    }
    if it.chain != crate::geometry::NO_CHAIN {
        // Each instance the item is drawn in, outermost first, with its own scale.
        let (mut above, mut above_slot) = (scene.vfx.as_deref(), it.slot);
        for &(owner, part) in &scene.chains[it.chain as usize] {
            let stack = above.and_then(|f| f.object(above_slot)).map_or(&[][..], |o| &o.figure[..]);
            if !stack.is_empty() {
                pad += crate::vfx::padding(stack, scene.owner_scales.get(owner as usize).copied().unwrap_or(1.0), 0.0);
            }
            above = scene.clip_vfx.get(owner as usize).and_then(|v| v.as_deref());
            above_slot = part;
        }
    }
    pad
}

/// The editor app's `boundsOf(geometry)` (src/app.mjs) of every object of a scene built by
/// [`crate::geometry::build_only_measured`], by slot: `[minX, minY, maxX, maxY]` of
/// `objectBounds` over what the editor holds of the object (`Scene::measured`) with the reach
/// of its effects. A movieclip instance measures only its handle, which paints nothing, so
/// the rectangle of an empty object; `None` for an object the scene did not build.
pub fn app_bounds(scene: &Scene, images: &impl crate::vfx::layers::ImageSizes) -> Vec<Option<[f64; 4]>> {
    bounds_of(scene, images, None)
}

/// [`app_bounds`] of the objects in `slots` only (the others are `None`): what a read of some of a scene's objects needs, measured
/// without the others.
pub fn app_bounds_of(scene: &Scene, images: &impl crate::vfx::layers::ImageSizes, slots: &[usize]) -> Vec<Option<[f64; 4]>> {
    app_bounds_of_cancellable(scene, images, slots, &|| false).expect("uncancelled bounds")
}

pub fn app_bounds_of_cancellable(scene: &Scene, images: &impl crate::vfx::layers::ImageSizes, slots: &[usize], cancelled: &(dyn Fn() -> bool + Sync)) -> Option<Vec<Option<[f64; 4]>>> {
    let mut wanted = vec![false; scene.objects.len()];
    for &slot in slots {
        if cancelled() { return None; }
        if let Some(flag) = wanted.get_mut(slot) {
            *flag = true;
        }
    }
    // A built scene says where each object's measured primitives lie: only the wanted objects' are read.
    if scene.spanned() {
        let fx = has_effects(scene);
        let mut bounds = vec![None; scene.objects.len()];
        for slot in (0..wanted.len()).filter(|&slot| wanted[slot]) {
            if cancelled() { return None; }
            if !scene.objects[slot].resolved {
                continue;
            }
            let mut acc = EMPTY;
            for it in scene.measured_of(slot).unwrap_or(&[]) {
                let Some(extent) = item_extent(scene, images, it) else { continue };
                extent.include(&mut acc, if fx { item_padding(scene, it) } else { 0.0 });
            }
            let [x, y, width, height] = rounded(acc);
            bounds[slot] = Some([x, y, x + width, y + height]);
        }
        return (!cancelled()).then_some(bounds);
    }
    bounds_of_checked(scene, images, Some(&wanted), cancelled)
}

fn bounds_of(scene: &Scene, images: &impl crate::vfx::layers::ImageSizes, wanted: Option<&[bool]>) -> Vec<Option<[f64; 4]>> {
    bounds_of_checked(scene, images, wanted, &|| false).expect("uncancelled bounds")
}

fn bounds_of_checked(scene: &Scene, images: &impl crate::vfx::layers::ImageSizes, wanted: Option<&[bool]>, cancelled: &(dyn Fn() -> bool + Sync)) -> Option<Vec<Option<[f64; 4]>>> {
    if cancelled() { return None; }
    let mut acc = vec![EMPTY; scene.objects.len()];
    let fx = has_effects(scene);
    for it in scene.measured_items() {
        if cancelled() { return None; }
        if wanted.is_some_and(|wanted| !wanted.get(it.slot as usize).copied().unwrap_or(false)) {
            continue;
        }
        let Some(extent) = item_extent(scene, images, it) else { continue };
        if let Some(acc) = acc.get_mut(it.slot as usize) {
            extent.include(acc, if fx { item_padding(scene, it) } else { 0.0 });
        }
    }
    let bounds = scene.objects.iter().enumerate().zip(acc).map(|((slot, object), acc)| {
        (object.resolved && wanted.is_none_or(|wanted| wanted[slot])).then(|| {
            let [x, y, width, height] = rounded(acc);
            [x, y, x + width, y + height]
        })
    }).collect();
    (!cancelled()).then_some(bounds)
}

/// A node's own stack (`segmentVfx`): segments have node stacks, polygons do not.
fn node_stack<'s>(fx: &'s ObjectVfx, fig: &Figure, it: &Item) -> Option<&'s [Arc<Effect>]> {
    if fx.segments.is_empty() || matches!(it.kind, ItemKind::Poly | ItemKind::Mesh) || it.flags & crate::geometry::ITEM_SEG_BRUSH != 0 {
        return None;
    }
    let handle = fig.segments.get(it.index as usize)?.id;
    fx.segments.iter().find(|(h, _)| *h == handle).map(|(_, stack)| &stack[..]).filter(|s| !s.is_empty())
}

#[allow(clippy::too_many_arguments)]
fn encode_scene(assets: &Assets, live: Option<LiveView<'_>>, scene: &Scene, hidden: &[bool], translations: &[(u32, [f64; 2])], push: Push<'_>, tint: Option<[u8; 3]>, bypass: bool, current_drawing: bool, memory: Option<&mut EncodeMemory>) -> Encoded {
    encode_scene_span(assets, live, scene, hidden, translations, push, tint, bypass, current_drawing, memory, (0, scene.items.len()), has_text(scene), &[])
}

/// Whether any item of `scene` is text (its objects are then measured as they are encoded): what [`encode_composed_span`] is told.
pub fn has_text(scene: &Scene) -> bool {
    if scene.spanned() {
        return scene.spans.iter().any(|span| span.flags & crate::geometry::SPAN_TEXT != 0);
    }
    scene.items.iter().any(|it| it.kind == ItemKind::Text)
}

/// The runs of a whole scene that holds no movieclip content, from where its objects lie ([`Scene::spans`]): each object's items, in their
/// order. `None` for a scene that does not say where they lie, or holds movieclip content (runs of one object then follow its clips' chains).
fn runs_of_spans(scene: &Scene, span: (usize, usize)) -> Option<Vec<(usize, usize)>> {
    if !scene.spanned() || !scene.chains.is_empty() || span != (0, scene.items.len()) {
        return None;
    }
    let mut runs: Vec<(usize, usize)> = scene.spans.iter().filter(|span| span.items.1 > span.items.0).map(|span| (span.items.0 as usize, span.items.1 as usize)).collect();
    runs.sort_unstable();
    Some(runs)
}

/// [`encode_scene`] of the items in `span` alone: every item outside it must be of a hidden object, so the objects encoded are the ones
/// the whole scene's encoding gives.
#[allow(clippy::too_many_arguments)]
fn encode_scene_span(assets: &Assets, live: Option<LiveView<'_>>, scene: &Scene, hidden: &[bool], translations: &[(u32, [f64; 2])], push: Push<'_>, tint: Option<[u8; 3]>, bypass: bool, current_drawing: bool, memory: Option<&mut EncodeMemory>, span: (usize, usize), text: bool, lit: &[aura::Lit]) -> Encoded {
    let ctx = Ctx { scene, assets, live, tint, veil: None, lit };
    let mut runs: Vec<(usize, usize)> = Vec::new();
    let mut of_slot: std::collections::HashMap<u32, (usize, usize)> = std::collections::HashMap::new();
    // A scene that says where its objects lie is not read item by item to find them (a dense frame's items are tens of megabytes).
    if let Some(spanned) = runs_of_spans(scene, span) {
        of_slot.reserve(spanned.len());
        for (k, &(a, b)) in spanned.iter().enumerate() {
            of_slot.insert(scene.items[a].slot, (k, k + 1));
            debug_assert!(scene.items[a..b].iter().all(|it| it.slot == scene.items[a].slot && it.chain == crate::geometry::NO_CHAIN));
        }
        runs = spanned;
    }
    let mut i = if runs.is_empty() { span.0 } else { span.1 };
    while i < span.1 {
        let (slot, chain) = (scene.items[i].slot, scene.items[i].chain);
        let mut j = i + 1;
        while j < span.1 && scene.items[j].slot == slot && scene.items[j].chain == chain {
            j += 1;
        }
        let entry = of_slot.entry(slot).or_insert((runs.len(), runs.len()));
        entry.1 = runs.len() + 1;
        runs.push((i, j));
        i = j;
    }
    let fx = !bypass && (scene.vfx.is_some() || scene.clip_vfx.iter().any(Option::is_some)) || lit.iter().any(|l| !l.smears.is_empty());
    // StykNowdz, one 3D scene on the stage (crate::scene): neighbouring 3D Nowdz models on one layer are one run.
    if scene.meshes.iter().any(|mesh| mesh.scene.is_some()) {
        merge_scene_runs(scene, &mut runs, &mut of_slot, fx, lit);
    }
    // Effects around a model of a 3D scene are drawn between its models: the scene takes turns ([`aura::turns`]).
    let mut turns: Vec<Option<aura::Turn>> = Vec::new();
    if lit.iter().any(|l| l.around) && runs.iter().any(|&(a, b)| scene.items[b - 1].slot != scene.items[a].slot) {
        let (whole, old) = (std::mem::take(&mut runs), std::mem::take(&mut of_slot));
        let mut at = Vec::with_capacity(whole.len() + 1);
        for (a, b) in whole {
            at.push(runs.len());
            let own = if scene.items[b - 1].slot != scene.items[a].slot { aura::turns(scene, &scene.items[a..b], lit) } else { Vec::new() };
            if own.is_empty() {
                runs.push((a, b));
                turns.push(None);
            }
            for turn in own {
                runs.push((a, b));
                turns.push(Some(turn));
            }
        }
        at.push(runs.len());
        of_slot = old.into_iter().map(|(slot, (from, to))| (slot, (at[from], at[to]))).collect();
    }
    // Translations by slot (drags and parallax layers can move every object of a frame).
    let mut moved: Vec<Option<[f64; 2]>> = Vec::new();
    for &(slot, delta) in translations {
        if moved.len() <= slot as usize {
            moved.resize(slot as usize + 1, None);
        }
        moved[slot as usize] = Some(delta);
    }
    // Objects with depth-tested faces or text are drawn on rasters of their own, sized by their bounds, and so are planes.
    let measured = fx || !scene.meshes.is_empty() || !scene.depths.is_empty() || text || push.planes.iter().any(Option::is_some);
    let encode_run = |ctx: &Ctx<'_>, k: usize| -> Option<ObjectOut> {
        let (a, b) = runs[k];
        let first = &scene.items[a];
        // The 3D Nowdz models of one layer, drawn as one (merge_scene_runs), or in turns with effects between them.
        if scene.items[b - 1].slot != first.slot {
            return encode_scene_group(ctx, assets, scene, (a, b), hidden, &moved, push, turns.get(k).copied().flatten(), lit);
        }
        let opacity = first.opacity;
        // A layer the camera has pushed past is not drawn; one seen on a plane is clipped where the camera passes it.
        let plane = push.plane(first.slot);
        if opacity <= 0.0 || hidden.get(first.slot as usize).copied().unwrap_or(false) || (push.of(first.slot) <= 0.0 && plane.is_none()) {
            return None;
        }
        let fig = &scene.figures[first.figure as usize];
        let single_drawing = current_drawing && b == a + 1
            && first.kind == ItemKind::Image
            && fig.image(fig.segments[first.index as usize].asset).is_some_and(|asset| asset.tiles.is_some());
        // How it moves tears it: a filter over all of it, after its own.
        let torn = lit.iter().find(|l| l.slot == first.slot && first.chain == crate::geometry::NO_CHAIN && !l.smears.is_empty());
        let mut outline = Out::new();
        let mut outline_alpha = 1.0;
        if let Some(o) = fig.outline.as_ref().filter(|_| torn.is_none_or(|l| !l.bare())) {
            outline_alpha = o.alpha;
            if outline_alpha > 0.0 {
                for it in &scene.items[a..b] {
                    if it.kind != ItemKind::Image {
                        ctx.item(&mut outline, it, o.width * it.scale.abs(), o.rgb);
                    }
                }
            }
        }
        let own = if fx { object_fx(scene, first) } else { None };
        let figure_stack = own.map_or(&[][..], |o| &o.figure[..]);
        let scale = first.scale.abs();
        // Where its places are measured from is known once its box is.
        let smears = torn.map_or_else(Vec::new, |l| l.smears_at([0.0; 2], scale));
        let figure_pad = if figure_stack.is_empty() { 0.0 } else { crate::vfx::padding(figure_stack, scale, 0.0) } + if smears.is_empty() { 0.0 } else { crate::vfx::padding(&smears, scale, 0.0) };
        // Room for a primitive an item, what most items make (a figure of a hundred segments grew its list six times).
        let mut items = Out::with_room(b - a);
        let mut nodes: Vec<Node> = Vec::new();
        let mut extents: Vec<(Extent, f64)> = Vec::new();
        let (mut with, mut without, mut largest) = (EMPTY, EMPTY, 0.0f64);
        let mut run_end = a;
        // A lone solid glyph is drawn from a mask of its own (`glyphTextureDescriptor`).
        let glyph = glyph_mask(scene, &scene.items[a..b]);
        for (k, it) in scene.items[a..b].iter().enumerate().map(|(k, it)| (a + k, it)) {
            // Consecutive depth-tested faces are drawn as one depth run.
            if k >= run_end && it.depth_surface() {
                run_end = k + scene.items[k..b].iter().take_while(|it| it.depth_surface()).count();
                ctx.depth_run(&mut items, &scene.items[k..run_end]);
            }
            let node = if k < run_end { None } else { own.and_then(|o| node_stack(o, &scene.figures[it.figure as usize], it)) };
            let pad = figure_pad + node.map_or(0.0, |stack| crate::vfx::padding(stack, scale, 0.0));
            let extent = if measured { item_extent(scene, assets, it) } else { None };
            if let Some(stack) = node {
                let mut out = Out::new();
                ctx.item(&mut out, it, 0.0, [0, 0, 0]);
                let (mut bounds, mut domain) = (EMPTY, EMPTY);
                if let Some(e) = &extent {
                    e.include(&mut bounds, pad);
                    e.include(&mut domain, 0.0);
                }
                let fx = Fx { stack: stack.to_vec(), bounds: rounded(bounds), domain: rounded(domain), scale, padding: pad };
                nodes.push(Node { at: items.prims.len(), out, fx });
            } else if let Some(mask) = glyph {
                ctx.glyph(&mut items, it, mask, opacity);
            } else if k >= run_end {
                ctx.item(&mut items, it, 0.0, [0, 0, 0]);
            }
            if let Some(e) = extent {
                e.include(&mut with, pad);
                e.include(&mut without, 0.0);
                largest = largest.max(pad);
                extents.push((e, pad));
            }
        }
        let has_fx = !figure_stack.is_empty() || !nodes.is_empty() || torn.is_some();
        // `requiresCompatibilityTexture`: depth-tested faces, and text (the editor's
        // `rasterObject` paints glyphs with Canvas 2D at its raster density).
        let raster = run_end > a || (glyph.is_none() && scene.items[a..b].iter().any(|it| it.kind == ItemKind::Text));
        let mut bounds = rounded(with);
        let mut figure = has_fx.then(|| {
            let domain = rounded(without);
            let mut stack = figure_stack.to_vec();
            stack.extend(torn.iter().flat_map(|l| l.smears_at([domain[0], domain[1]], scale)));
            Box::new(Fx { stack, bounds, domain, scale, padding: largest })
        });
        // On a plane the artwork stays as built: the plane lays it where the camera sees it.
        if let Some(delta) = moved.get(first.slot as usize).copied().flatten().filter(|_| plane.is_none()) {
            outline.translate(delta);
            items.translate(delta);
            for node in &mut nodes {
                node.out.translate(delta);
                node.fx.translate(delta);
            }
            if let Some(f) = &mut figure {
                f.translate(delta);
            }
            for (e, _) in &mut extents {
                e.translate(delta);
            }
            bounds[0] += delta[0];
            bounds[1] += delta[1];
        }
        // The camera pushing in through the object's layer (StykNowdz): after its translation, as the parallax moves it.
        let k = if plane.is_some() { 1.0 } else { push.of(first.slot) };
        if k != 1.0 {
            outline.scale_about(k, push.centre);
            items.scale_about(k, push.centre);
            for node in &mut nodes {
                node.out.scale_about(k, push.centre);
                node.fx.scale_about(k, push.centre);
            }
            if let Some(f) = &mut figure {
                f.scale_about(k, push.centre);
            }
            for (e, _) in &mut extents {
                e.scale_about(k, push.centre);
            }
            bounds = scaled_rect(bounds, k, push.centre);
        }
        // The colour an aura throws on it.
        if let Some((color, amount)) = lit.iter().find(|l| l.slot == first.slot && first.chain == crate::geometry::NO_CHAIN).and_then(|l| l.tint) {
            aura::tint(&mut items.prims, &mut items.paints, color, amount);
        }
        // A lone glyph is one primitive: its opacity is in its colour (`glyphTextureDescriptor`),
        // with no isolation layer.
        let opacity = if glyph.is_some() { 1.0 } else { opacity };
        Some(ObjectOut { opacity, outline_alpha, outline, items, nodes, figure, extents, has_fx, raster, single_drawing, bounds, plane })
    };
    // Objects kept from the last frame are not encoded again; the others are, and are kept.
    let plain = !measured && lit.iter().all(|l| l.tint.is_none()) && tint.is_none() && scene.vfx.is_none() && scene.clip_vfx.iter().all(Option::is_none) && scene.built_in.len() == scene.objects.len();
    let Some(memory) = memory.filter(|_| plain) else {
        let all: Vec<usize> = (0..runs.len()).collect();
        let objects = crate::par::map(&all, 16, |&k| encode_run(&ctx, k)).into_iter().map(|out| out.map(Arc::new)).collect();
        // A model whose hair burns is drawn again over the fire without its hair, so its face stays clear of it.
        let veils = lit.iter().filter_map(|l| {
            let mesh = scene.mesh_of(scene.items.iter().find(|it| it.slot == l.slot && it.kind == ItemKind::Mesh)?)?;
            let hair = crate::vfx::generated::fire::hair_faces(scene.figures.get(*scene.figure_of.get(l.slot as usize)? as usize)?.mesh.as_deref()?, mesh, l.veil?)?;
            let turn = turns.iter().position(|turn| *turn == Some(aura::Turn::Model(l.slot)));
            let k = turn.or(of_slot.get(&l.slot).filter(|run| run.1 == run.0 + 1).map(|run| run.0))?;
            let over = encode_run(&Ctx { scene, assets, live, tint, veil: Some((l.slot, hair)), lit }, k).filter(|o| o.opacity >= 1.0 && o.nodes.is_empty())?;
            Some((l.slot, Arc::new(over)))
        }).collect();
        return Encoded { runs, objects, of_slot, fx, turns, veils, echoes: Vec::new() };
    };
    let context = (assets.id(), bypass, current_drawing);
    if memory.context != Some(context) {
        memory.objects.clear();
        memory.context = Some(context);
    }
    // The build that made a run's object, when the run is one that is kept: the whole of an object's items, not moved, not nested in a movieclip.
    let stamp = |&(a, b): &(usize, usize)| -> Option<(u32, u64, usize)> {
        let first = &scene.items[a];
        let moved = moved.get(first.slot as usize).copied().flatten().is_some() || push.of(first.slot) != 1.0;
        let build = scene.built_in[first.slot as usize];
        if first.chain != crate::geometry::NO_CHAIN || moved || build == 0 || hidden.get(first.slot as usize).copied().unwrap_or(false) {
            return None;
        }
        // A cel the interface holds live is drawn from slots that change between frames: its object is never kept. The items of an
        // object outside a movieclip are of its figure, so a figure without a drawing cel (a dense frame's figures) is not read item by item.
        let live_cel = live.is_some_and(|view| {
            let fig = &scene.figures[first.figure as usize];
            fig.images.iter().any(|asset| asset.cel.as_ref().is_some_and(|cel| view.cel(&cel.id).is_some()))
                && scene.items[a..b].iter().any(|it| {
                    let fig = &scene.figures[it.figure as usize];
                    it.kind == ItemKind::Image && fig.image(fig.segments[it.index as usize].asset).and_then(|asset| asset.cel.as_ref()).is_some_and(|cel| view.cel(&cel.id).is_some())
                })
        });
        (!live_cel).then_some((first.slot, build, b - a))
    };
    let mut objects: Vec<Option<Arc<ObjectOut>>> = vec![None; runs.len()];
    let mut missing: Vec<usize> = Vec::new();
    for (k, run) in runs.iter().enumerate() {
        match stamp(run).and_then(|(slot, build, items)| memory.objects.get(&slot).filter(|(kept, count, _)| *kept == build && *count == items)) {
            Some((_, _, out)) => objects[k] = Some(out.clone()),
            None => missing.push(k),
        }
    }
    let encoded = crate::par::map(&missing, 16, |&k| encode_run(&ctx, k));
    let mut kept: std::collections::HashMap<u32, (u64, usize, Arc<ObjectOut>)> = std::collections::HashMap::with_capacity(runs.len());
    for (&k, out) in missing.iter().zip(encoded) {
        objects[k] = out.map(Arc::new);
    }
    for (k, run) in runs.iter().enumerate() {
        if let (Some((slot, build, items)), Some(out)) = (stamp(run), &objects[k]) {
            kept.insert(slot, (build, items, out.clone()));
        }
    }
    memory.objects = kept;
    Encoded { runs, objects, of_slot, fx, turns, veils: Vec::new(), echoes: Vec::new() }
}

/// StykNowdz, one 3D scene on the stage ([`crate::scene`]): the layer of the 3D Nowdz model run `k` (of `runs`) holds,
/// when it can share a depth run with the models beside it: all of one object outside movieclips (its slot's only run),
/// all 3D Nowdz mesh faces, opaque, without an outline or effects of its own. Anything else keeps a run of its own.
fn scene_run_layer(scene: &Scene, runs: &[(usize, usize)], k: usize, of_slot: &std::collections::HashMap<u32, (usize, usize)>, fx: bool, lit: &[aura::Lit]) -> Option<u32> {
    let (a, b) = runs[k];
    let first = &scene.items[a];
    if first.chain != crate::geometry::NO_CHAIN || first.opacity < 1.0 || of_slot.get(&first.slot) != Some(&(k, k + 1)) {
        return None;
    }
    if scene.figures[first.figure as usize].outline.is_some() || (fx && object_fx(scene, first).is_some()) || lit.iter().any(|l| l.slot == first.slot && (l.echoed || !l.smears.is_empty())) {
        return None;
    }
    let mut layer = None;
    for it in &scene.items[a..b] {
        if it.kind != ItemKind::Mesh || it.slot != first.slot {
            return None;
        }
        let depth = scene.mesh_of(it)?.scene?;
        if layer.is_some_and(|l| l != depth.layer) {
            return None;
        }
        layer = Some(depth.layer);
    }
    layer
}

/// Makes the runs of neighbouring 3D Nowdz models on one layer one run each ([`scene_run_layer`]), so their faces are one
/// depth run in which the nearer hides the farther wherever they overlap. The first model's slot is the run's; the
/// others' are the empty range right after it, so the run is placed once, where the first was.
fn merge_scene_runs(scene: &Scene, runs: &mut Vec<(usize, usize)>, of_slot: &mut std::collections::HashMap<u32, (usize, usize)>, fx: bool, lit: &[aura::Lit]) {
    let layers: Vec<Option<u32>> = (0..runs.len()).map(|k| scene_run_layer(scene, runs, k, of_slot, fx, lit)).collect();
    let joins = |k: usize| layers[k].is_some() && layers[k] == layers[k - 1] && runs[k].0 == runs[k - 1].1;
    if !(1..runs.len()).any(joins) {
        return;
    }
    let mut merged = Vec::with_capacity(runs.len());
    let mut slots: std::collections::HashMap<u32, (usize, usize)> = std::collections::HashMap::with_capacity(of_slot.len());
    let mut k = 0;
    while k < runs.len() {
        let mut end = k + 1;
        while end < runs.len() && joins(end) {
            end += 1;
        }
        let at = merged.len();
        merged.push((runs[k].0, runs[end - 1].1));
        for (n, &(a, _)) in runs[k..end].iter().enumerate() {
            let range = if n == 0 { (at, at + 1) } else { (at + 1, at + 1) };
            slots.entry(scene.items[a].slot).and_modify(|r| *r = (r.0.min(range.0), r.1.max(range.1))).or_insert(range);
        }
        k = end;
    }
    *runs = merged;
    *of_slot = slots;
}

/// A run of several 3D Nowdz models on one layer ([`merge_scene_runs`]) as one object drawn from one raster: the faces of
/// those shown, each where its layer's parallax puts it ([`ScenePlace`]), in one depth run with their depths in the measure
/// the layer's models share. With a `turn`, only what that turn of the scene draws.
#[allow(clippy::too_many_arguments)]
fn encode_scene_group(ctx: &Ctx<'_>, assets: &Assets, scene: &Scene, (a, b): (usize, usize), hidden: &[bool], moved: &[Option<[f64; 2]>], push: Push<'_>, turn: Option<aura::Turn>, lit: &[aura::Lit]) -> Option<ObjectOut> {
    let shown = |slot: u32| !hidden.get(slot as usize).copied().unwrap_or(false) && push.of(slot) > 0.0;
    let items: Vec<Item> = scene.items[a..b].iter().filter(|it| shown(it.slot)).copied().collect();
    if items.is_empty() || matches!(turn, Some(aura::Turn::Model(slot)) if !shown(slot)) {
        return None;
    }
    let delta_of = |slot: u32| moved.get(slot as usize).copied().flatten().unwrap_or([0.0, 0.0]);
    let centre = [push.centre[0] as f32, push.centre[1] as f32];
    let placed = |it: &Item| -> Option<ScenePlace> {
        let depth = scene.mesh_of(it)?.scene?;
        let delta = delta_of(it.slot);
        Some(ScenePlace { delta: [delta[0] as f32, delta[1] as f32], k: push.of(it.slot) as f32, centre, depth })
    };
    let mut out = Out::with_room(items.len());
    let mut marks = Vec::new();
    ctx.depth_run_placed(&mut out, &items, &placed, turn.is_some().then_some(&mut marks));
    if let Some(turn) = turn {
        aura::take_turn(&mut out, &marks, turn, lit);
        if out.prims.len() <= 1 {
            return None;
        }
        // Its raster holds only what it draws.
        let b = out.bounds.map(f64::from);
        let bounds = [b[0].floor() - 1.0, b[1].floor() - 1.0, (b[2] - b[0]).ceil() + 3.0, (b[3] - b[1]).ceil() + 3.0];
        return Some(ObjectOut { opacity: 1.0, outline_alpha: 1.0, outline: Out::new(), items: out, nodes: Vec::new(), figure: None, extents: Vec::new(), has_fx: false, raster: true, single_drawing: false, bounds, plane: None });
    }
    let (mut with, mut extents) = (EMPTY, Vec::with_capacity(items.len()));
    for it in &items {
        if let Some(mut extent) = item_extent(scene, assets, it) {
            extent.translate(delta_of(it.slot));
            let k = push.of(it.slot);
            if k != 1.0 {
                extent.scale_about(k, push.centre);
            }
            extent.include(&mut with, 0.0);
            extents.push((extent, 0.0));
        }
    }
    Some(ObjectOut { opacity: 1.0, outline_alpha: 1.0, outline: Out::new(), items: out, nodes: Vec::new(), figure: None, extents, has_fx: false, raster: true, single_drawing: false, bounds: rounded(with), plane: None })
}

/// The mask an object is drawn from when it is one solid glyph (`glyphTextureDescriptor`): one text item, outside movieclips, with one visible
/// character whose glyph has stored bounds, no effects of its own (`hasDrawableVfx`),
/// no figure outline and no gradient. The view decides whether the mask is used
/// ([`GlyphMask::layout`]).
fn glyph_mask(scene: &Scene, items: &[Item]) -> Option<GlyphMask> {
    let [it] = items else { return None };
    if it.kind != ItemKind::Text || it.chain != crate::geometry::NO_CHAIN {
        return None;
    }
    let fig = &scene.figures[it.figure as usize];
    let seg = fig.segments.get(it.index as usize)?;
    let text = fig.text(seg.asset)?;
    if fig.outline.is_some() || ((seg.paint.is_some() || seg.secondary.is_some()) && it.color >> 24 != 255) || text.width == 0.0 {
        return None;
    }
    let &[(g, dx, dy)] = &text.placements[..] else { return None };
    let bounds = text.glyphs.get(g as usize)?.bounds?;
    // Effects of the object's own, whether or not they are drawn (the preview switch).
    let fx = scene.vfx.as_deref().and_then(|v| v.object(it.slot));
    if fx.is_some_and(|o| !o.figure.is_empty() || o.attached.is_some() || o.segments.iter().any(|(_, s)| !s.is_empty())) {
        return None;
    }
    let mirror = seg.mirror != it.image_text_flags;
    let xs = (it.end[0] - it.start[0]).hypot(it.end[1] - it.start[1]) / text.width;
    Some(GlyphMask {
        bounds,
        origin: if seg.reverse { it.end } else { it.start },
        angle: it.angle + if seg.reverse { PI } else { 0.0 } - if mirror { PI } else { 0.0 },
        scale: [if mirror { -xs } else { xs }, it.scale],
        offset: [dx as f64, dy as f64],
    })
}

/// A frame (the scene's own, `TOP`) or a movieclip owner's frame.
const TOP: u32 = u32::MAX;

/// One step of the nesting a run of primitives is drawn in, outermost first.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
enum Level {
    /// A movieclip instance: the slot it occupies at its level and its owner.
    Owner { key: u32, owner: u32 },
    /// A connected group (`vfxScope`): the frame that holds it (`TOP` or an
    /// owner) and its root's slot in that frame.
    Connected { clip: u32, root: u32 },
}

/// A level with what it applies.
struct Step<'s> {
    level: Level,
    opacity: f64,
    stack: &'s [Arc<Effect>],
    scale: f64,
    /// `vfxPadding` of the stack in world units.
    pad: f64,
}

/// Which connected groups each slot of a frame belongs to, outermost first,
/// built once per frame that has any.
#[derive(Default)]
struct Memberships {
    tables: Vec<(*const FrameVfx, Vec<Vec<u32>>)>,
    /// Absolute world scale of a clip's root object, by (owner, slot).
    scales: std::collections::HashMap<(u32, u32), f64>,
}

impl Memberships {
    fn of(&mut self, fx: &FrameVfx, slot: u32) -> &[u32] {
        if fx.roots.is_empty() {
            return &[];
        }
        let key = fx as *const FrameVfx;
        let at = match self.tables.iter().position(|(k, _)| *k == key) {
            Some(at) => at,
            None => {
                let mut table: Vec<Vec<u32>> = Vec::new();
                // Roots composite smaller groups first: the reverse is outermost first.
                for &root in fx.roots.iter().rev() {
                    let Some(attached) = fx.object(root).and_then(|o| o.attached.as_ref()) else { continue };
                    for &member in &attached.members {
                        if table.len() <= member as usize {
                            table.resize(member as usize + 1, Vec::new());
                        }
                        table[member as usize].push(root);
                    }
                }
                self.tables.push((key, table));
                self.tables.len() - 1
            }
        };
        self.tables[at].1.get(slot as usize).map_or(&[], Vec::as_slice)
    }

    /// The world scale of the object in `slot` of owner `owner`'s clip frame.
    fn clip_scale(&mut self, scene: &Scene, owner: u32, slot: u32) -> f64 {
        *self.scales.entry((owner, slot)).or_insert_with(|| {
            scene
                .items
                .iter()
                .find(|it| it.chain != crate::geometry::NO_CHAIN && scene.chains[it.chain as usize].last() == Some(&(owner, slot)))
                .map_or(1.0, |it| it.scale.abs())
        })
    }
}

/// The levels a run is drawn in: the connected groups of its frame holding it,
/// then each movieclip instance of its chain with the connected groups of
/// that clip's frame holding the next instance (`connectedVfxGeometry` and
/// `buildMovieclipGeometrySteps`).
fn path<'s>(scene: &'s Scene, members: &mut Memberships, it: &Item, hidden: &[bool], fx: bool) -> Vec<Step<'s>> {
    let mut steps: Vec<Step<'s>> = Vec::new();
    let top = if fx { scene.vfx.as_deref() } else { None };
    let connected = |steps: &mut Vec<Step<'s>>, members: &mut Memberships, frame: &'s FrameVfx, clip: u32, slot: u32| {
        let roots: Vec<u32> = members.of(frame, slot).to_vec();
        for root in roots {
            // A group whose owner is hidden is not drawn as a group (only the frame's own figures can be hidden here).
            if clip == TOP && hidden.get(root as usize).copied().unwrap_or(false) {
                continue;
            }
            let Some(attached) = frame.object(root).and_then(|o| o.attached.as_ref()) else { continue };
            let scale = if clip == TOP { scene.objects.get(root as usize).map_or(1.0, |o| o.scale.abs()) } else { members.clip_scale(scene, clip, root) };
            let pad = crate::vfx::padding(&attached.stack, scale, 0.0);
            steps.push(Step { level: Level::Connected { clip, root }, opacity: 1.0, stack: &attached.stack, scale, pad });
        }
    };
    if let Some(frame) = top {
        connected(&mut steps, members, frame, TOP, it.slot);
    }
    if it.chain != crate::geometry::NO_CHAIN {
        let chain = &scene.chains[it.chain as usize];
        let (mut above, mut above_slot) = (top, it.slot);
        for (level, &(owner, part)) in chain.iter().enumerate() {
            let key = if level == 0 { it.slot } else { chain[level - 1].1 };
            let stack = above.and_then(|f| f.object(above_slot)).map_or(&[][..], |o| &o.figure[..]);
            let scale = scene.owner_scales.get(owner as usize).copied().unwrap_or(1.0);
            let pad = if stack.is_empty() { 0.0 } else { crate::vfx::padding(stack, scale, 0.0) };
            steps.push(Step { level: Level::Owner { key, owner }, opacity: scene.owners[owner as usize], stack, scale, pad });
            let inner = if fx { scene.clip_vfx.get(owner as usize).and_then(|v| v.as_deref()) } else { None };
            if let Some(frame) = inner {
                connected(&mut steps, members, frame, owner, part);
            }
            above = inner;
            above_slot = part;
        }
    }
    steps
}

/// An open level while placing.
struct Open {
    level: Level,
    /// Group receiving this level's content (its own group, or the parent's).
    target: usize,
    isolated: bool,
    skipped: bool,
    opacity: f64,
    /// The first run inside it, and its position in that run's path.
    first: usize,
    index: usize,
    /// It has a layer whose rectangle is measured when it closes.
    measured: bool,
}

/// Places the runs `range` of an encoded scene under `base` (the root, a ghost's
/// group or the camera image), opening and closing the groups of movieclip
/// owners and connected effect groups along the way.
fn place(b: &mut Builder, scene: &Scene, encoded: &Encoded, range: (usize, usize), base: usize, hidden: &[bool], walker: Option<&mut generators::Walker<'_>>) {
    // A frame with no effects drawn and no movieclip around the runs has no level to open or close: each object is placed under `base`
    // as it is (the common frame of a drag, and every onion skin of it), without working out the levels of every run to find that out.
    if walker.is_none() && !encoded.fx && encoded.echoes.is_empty() && (range.0..range.1).all(|k| scene.items[encoded.runs[k].0].chain == crate::geometry::NO_CHAIN) {
        for k in range.0..range.1 {
            if let Some(o) = encoded.objects[k].as_ref() {
                b.object(base, o, false, o.raster);
            }
        }
        return;
    }
    place_general(b, scene, encoded, range, base, hidden, walker);
}

/// [`place`] for any runs: the levels each run is nested in (movieclip owners, connected effect groups) are worked out and opened.
fn place_general(b: &mut Builder, scene: &Scene, encoded: &Encoded, range: (usize, usize), base: usize, hidden: &[bool], mut walker: Option<&mut generators::Walker<'_>>) {
    let mut members = Memberships::default();
    let steps: Vec<Vec<Step<'_>>> = (range.0..range.1).map(|k| path(scene, &mut members, &scene.items[encoded.runs[k].0], hidden, encoded.fx)).collect();
    let steps_of = |k: usize| &steps[k - range.0];
    // Top-level entries: runs sharing their outermost level, or one object. An
    // entry holding effects anywhere is drawn on its own raster, like the editor's.
    let mut entry_fx = vec![false; range.1 - range.0];
    let mut entry_drawing = vec![false; range.1 - range.0];
    let mut connected_domains: std::collections::HashMap<Level, [f64; 4]> = std::collections::HashMap::new();
    if encoded.fx {
        let mut start = range.0;
        while start < range.1 {
            let mut end = start + 1;
            if let Some(first) = steps_of(start).first() {
                while end < range.1 && steps_of(end).first().is_some_and(|s| s.level == first.level) {
                    end += 1;
                }
            }
            let any = (start..end).any(|k| encoded.objects[k].as_ref().is_some_and(|o| o.has_fx || steps_of(k).iter().any(|s| !s.stack.is_empty())));
            entry_fx[start - range.0..end - range.0].fill(any);
            let single = end == start + 1 && encoded.objects[start].as_ref().is_some_and(|object| object.single_drawing);
            entry_drawing[start - range.0..end - range.0].fill(single);
            start = end;
        }
        // Connected runs share one domain: every drawn member's artwork.
        for k in range.0..range.1 {
            let Some(o) = encoded.objects[k].as_ref() else { continue };
            for s in steps_of(k).iter().filter(|s| matches!(s.level, Level::Connected { .. })) {
                let acc = connected_domains.entry(s.level).or_insert(EMPTY);
                for (e, _) in &o.extents {
                    e.include(acc, 0.0);
                }
            }
        }
    }
    // An entry without effects that holds depth-tested faces or text is drawn on a raster
    // of its own too (`requiresCompatibilityTexture`): docs/engine/spatial.md, rendering.md.
    let mut entry_raster = vec![false; range.1 - range.0];
    let mut start = range.0;
    while start < range.1 {
        let mut end = start + 1;
        if let Some(first) = steps_of(start).first() {
            while end < range.1 && steps_of(end).first().is_some_and(|s| s.level == first.level) {
                end += 1;
            }
        }
        let any = !entry_fx[start - range.0] && (start..end).any(|k| encoded.objects[k].as_ref().is_some_and(|o| o.raster));
        entry_raster[start - range.0..end - range.0].fill(any);
        start = end;
    }
    let measure = |b: &mut Builder, open: &Open, end: usize| {
        let (mut with, mut without, mut largest) = (EMPTY, EMPTY, 0.0f64);
        for k in open.first..end {
            let Some(o) = encoded.objects[k].as_ref() else { continue };
            let outer: f64 = steps_of(k).get(open.index..).map_or(0.0, |s| s.iter().map(|s| s.pad).sum());
            for (e, own) in &o.extents {
                e.include(&mut with, outer + own);
                e.include(&mut without, 0.0);
                largest = largest.max(outer + own);
            }
        }
        let domain = match open.level {
            Level::Connected { .. } => connected_domains.get(&open.level).copied().unwrap_or(without),
            Level::Owner { .. } => without,
        };
        b.measure(open.target, rounded(with), rounded(domain), largest);
    };
    // The identity of each of the editor's layout entries that a run begins: generated
    // effects are placed between entries (`scheduleWalker`). An entry is one object, a
    // movieclip container's runs, or a connected run, which the editor draws as its root's
    // when the root is in it and as its first part's otherwise (`connectedVfxGeometry`).
    let slot_uid = |k: usize| scene.objects.get(scene.items[encoded.runs[k].0].slot as usize).map_or(u32::MAX, |o| o.uid);
    let entry_uid = |k: usize| -> Option<u32> {
        // A 3D scene in turns: a model's effects are around its turn, and the rest is no one's.
        match encoded.turns.get(k).copied().flatten() {
            Some(aura::Turn::Rest) => return Some(u32::MAX),
            Some(aura::Turn::Model(slot)) => return Some(scene.objects.get(slot as usize).map_or(u32::MAX, |o| o.uid)),
            None => {}
        }
        let first = steps_of(k).first().map(|s| s.level);
        if k > range.0 && first.is_some() && steps_of(k - 1).first().map(|s| s.level) == first {
            return None;
        }
        match first {
            Some(Level::Connected { clip: TOP, root }) => {
                let mut end = k + 1;
                while end < range.1 && steps_of(end).first().map(|s| s.level) == first {
                    end += 1;
                }
                let has_root = (k..end).any(|j| scene.items[encoded.runs[j].0].slot == root);
                Some(if has_root { scene.objects.get(root as usize).map_or(u32::MAX, |o| o.uid) } else { slot_uid(k) })
            }
            _ => Some(slot_uid(k)),
        }
    };
    let mut stack: Vec<Open> = Vec::new();
    for k in range.0..range.1 {
        let path = steps_of(k);
        let common = stack.iter().zip(path.iter()).take_while(|(o, s)| o.level == s.level).count();
        while stack.len() > common {
            let open = stack.pop().unwrap();
            if open.measured {
                measure(b, &open, k);
            }
            b.close(open.target, open.opacity, open.isolated);
        }
        if let Some(walker) = walker.as_deref_mut()
            && let Some(uid) = entry_uid(k)
        {
            walker.object(b, base, uid);
        }
        for (_, echo) in encoded.echoes.iter().filter(|(run, _)| *run == k) {
            b.object(base, echo, echo.has_fx, echo.raster);
        }
        for (index, s) in path.iter().enumerate().skip(common) {
            let parent = stack.last().map(|o| o.target).unwrap_or(base);
            let skipped = stack.last().is_some_and(|o| o.skipped) || s.opacity <= 0.0;
            let entry = index == 0 && entry_fx[k - range.0];
            let raster = index == 0 && entry_raster[k - range.0];
            let filtered = !s.stack.is_empty();
            let (target, measured) = if skipped || !(s.opacity < 1.0 || filtered || entry || raster) {
                (parent, false)
            } else if raster && !filtered {
                (b.open_layer(parent, s.opacity, Vec::new(), LayerKind::Raster { bounds: [0.0; 4] }), true)
            } else if entry {
                (b.open_layer(parent, s.opacity, s.stack.to_vec(), LayerKind::Entry { bounds: [0.0; 4], domain: [0.0; 4], scale: s.scale, padding: 0.0, single_drawing: entry_drawing[k - range.0] }), true)
            } else if filtered {
                (b.open_layer(parent, s.opacity, s.stack.to_vec(), LayerKind::Nested { bounds: [0.0; 4], domain: [0.0; 4], scale: s.scale }), true)
            } else {
                (b.open(parent, s.opacity), false)
            };
            stack.push(Open { level: s.level, target, isolated: target != parent, skipped, opacity: s.opacity, first: k, index, measured });
        }
        if stack.last().is_some_and(|o| o.skipped) {
            continue;
        }
        let Some(o) = encoded.objects[k].as_ref() else { continue };
        let parent = stack.last().map(|o| o.target).unwrap_or(base);
        b.object(parent, o, path.is_empty() && entry_fx[k - range.0], path.is_empty() && entry_raster[k - range.0]);
    }
    while let Some(open) = stack.pop() {
        if open.measured {
            measure(b, &open, range.1);
        }
        b.close(open.target, open.opacity, open.isolated);
    }
}

/// The scene's camera as the camera image applies it (`effectiveCamera`).
fn scene_camera(doc: &Document, scene: &Scene) -> Option<CameraPose> {
    if doc.layers.as_ref().is_some_and(|l| !l.camera_visible) {
        return None;
    }
    // The view the scene's effects see, a dolly narrowing it ([`crate::doc::Camera::view_scale`]).
    scene.camera.map(|c| CameraPose { x: c.x, y: c.y, scale: c.view_scale(doc.canvas), angle: c.angle, is_default: c.is_default })
}

/// The effects of a layer as the encoder resolved them ([`Layer::effects`]).
pub fn layer_effects(layer: &EffectLayer) -> &[Arc<Effect>] {
    layer.effects.as_ref().and_then(|e| e.downcast_ref::<Vec<Arc<Effect>>>()).map_or(&[], Vec::as_slice)
}

/// Encodes the frame being edited together with its onion skins.
///
/// `order` is the painter order (see [`crate::onion::compose`]); `None` draws the
/// scene alone, in its own order. Consecutive steps of one ghost form one isolation
/// group, faded once at the ghost's opacity, so a ghost never shows through itself.
/// With a scene effect stack the camera image is drawn over the frame and the
/// onion skins over the camera image, as the editor's overlays.
pub fn encode_composed(doc: &Document, assets: &Assets, scene: &Scene, overrides: &Overrides<'_>, ghosts: &[Ghost<'_>], order: Option<&[Layer]>) -> DrawList {
    encode_composed_over(doc, assets, scene, overrides, ghosts, order, None)
}

/// [`encode_composed`] over the frame `memory` last encoded: the objects the scene's own memory kept are not encoded again, and the
/// list is the list encoded whole.
pub fn encode_composed_remembering(doc: &Document, assets: &Assets, scene: &Scene, overrides: &Overrides<'_>, ghosts: &[Ghost<'_>], order: Option<&[Layer]>, memory: &mut EncodeMemory) -> DrawList {
    encode_composed_over(doc, assets, scene, overrides, ghosts, order, Some(memory))
}

fn encode_composed_over(doc: &Document, assets: &Assets, scene: &Scene, overrides: &Overrides<'_>, ghosts: &[Ghost<'_>], order: Option<&[Layer]>, memory: Option<&mut EncodeMemory>) -> DrawList {
    assemble_composed(doc, assets, scene, overrides, ghosts, order, memory, (0, scene.items.len()), has_text(scene)).into_list()
}

/// [`encode_composed_remembering`], shared: the memory keeps the list it returns and the one before it, and puts the next list together over
/// the older one in place when nothing else holds it any more and the new list is laid out as it was (the same pieces of the same lengths in the
/// same groups): only the primitives of the objects encoded since it are written. Also says how the list differs from the one `memory` returned
/// last, for a renderer that holds that one ([`ListChanges`]). The list is the list encoded whole. The older list is kept only between frames
/// that follow each other: let it go with [`EncodeMemory::rest`] once the frame stays on show.
pub fn encode_composed_shared(doc: &Document, assets: &Assets, scene: &Scene, overrides: &Overrides<'_>, ghosts: &[Ghost<'_>], order: Option<&[Layer]>, memory: &mut EncodeMemory) -> (Arc<DrawList>, Option<ListChanges>) {
    let assembled = assemble_composed(doc, assets, scene, overrides, ghosts, order, Some(memory), (0, scene.items.len()), has_text(scene));
    let layout = assembled.layout();
    let spare = if memory.lists.len() >= 2 {
        let (list, held) = memory.lists.remove(0);
        Arc::try_unwrap(list).ok().map(|list| (list, held))
    } else {
        None
    };
    let list = match spare {
        Some((list, held)) if held.same_shape(&layout) && list.prims.len() == assembled.total => {
            memory.written_over += 1;
            assembled.over(list, &held)
        }
        _ => assembled.into_list(),
    };
    let list = Arc::new(list);
    let changes = memory.lists.last().filter(|(_, held)| held.same_shape(&layout)).map(|(last, held)| ListChanges { since: last.clone(), prims: layout.changed_since(held, &list.prims, &last.prims) });
    memory.lists.push((list.clone(), layout));
    (list, changes)
}

/// How a list differs from the one encoded before it ([`encode_composed_shared`]): it holds the primitives `since` holds but in the ranges
/// `prims` (each `start..end`, in order), and as many of them. Its other tables (paints, points, groups, layers, glyphs) are its own.
pub struct ListChanges {
    pub since: Arc<DrawList>,
    pub prims: Vec<(u32, u32)>,
}

/// What a list was put together from, piece by piece in its order: a part of an encoded object (held, so that it is never another object's)
/// or primitives made for the list, each with its group and length.
struct Layout {
    pieces: Vec<Placed>,
}

struct Placed {
    group: u32,
    len: u32,
    part: Option<(Arc<ObjectOut>, u32, (u32, u32), (u32, u32, u32))>,
}

impl Placed {
    /// The same part of the same encoded object, in the same group at the same bases: the same primitives.
    fn same(&self, other: &Placed) -> bool {
        self.group == other.group && self.len == other.len && match (&self.part, &other.part) {
            (Some((a, out_a, range_a, bases_a)), Some((b, out_b, range_b, bases_b))) => Arc::ptr_eq(a, b) && out_a == out_b && range_a == range_b && bases_a == bases_b,
            _ => false,
        }
    }
}

impl Layout {
    /// The same pieces, of the same lengths in the same groups: every piece lies where it lay.
    fn same_shape(&self, other: &Layout) -> bool {
        self.pieces.len() == other.pieces.len() && self.pieces.iter().zip(&other.pieces).all(|(a, b)| a.group == b.group && a.len == b.len)
    }

    /// The ranges of primitives of a list laid out as this one (`prims`) that differ from those of a list laid out as `held` (`before`), which
    /// has [`Layout::same_shape`]: the pieces that are not the same part, unless their primitives are equal.
    fn changed_since(&self, held: &Layout, prims: &[Prim], before: &[Prim]) -> Vec<(u32, u32)> {
        let mut ranges: Vec<(u32, u32)> = Vec::new();
        let mut at = 0u32;
        for (piece, old) in self.pieces.iter().zip(&held.pieces) {
            let end = at + piece.len;
            if !piece.same(old) && prims[at as usize..end as usize] != before[at as usize..end as usize] {
                match ranges.last_mut() {
                    Some(last) if last.1 == at => last.1 = end,
                    _ => ranges.push((at, end)),
                }
            }
            at = end;
        }
        ranges
    }
}

/// A list's pieces in its order and the rest of it, before its primitives are written ([`Builder::finish`]).
struct Assembled {
    pieces: Vec<(u32, Piece)>,
    total: usize,
    paints: Vec<[f32; 4]>,
    points: Vec<[f32; 2]>,
    groups: Vec<Group>,
    passes: Vec<Pass>,
    layers: Vec<EffectLayer>,
    glyphs: Vec<GlyphInstance>,
    composited_export: bool,
    background_prims: u32,
    materials: u32,
    reduced_effects: Vec<Arc<str>>,
}

impl Assembled {
    fn layout(&self) -> Layout {
        let pieces = self.pieces.iter().map(|(group, piece)| Placed {
            group: *group,
            len: piece.len() as u32,
            part: match piece {
                Piece::Part { object, out, range, bases } => Some((object.clone(), *out, *range, *bases)),
                Piece::Own(_) => None,
            },
        }).collect();
        Layout { pieces }
    }

    /// The list, its primitives written once.
    fn into_list(self) -> DrawList {
        let mut prims = Vec::with_capacity(self.total);
        for (group, piece) in &self.pieces {
            piece.extend(*group, &mut prims);
        }
        self.list(prims)
    }

    /// The list written over `list`, which was laid out as `held` ([`Layout::same_shape`]): only the pieces that are not the parts it holds.
    fn over(self, mut list: DrawList, held: &Layout) -> DrawList {
        let mut prims = std::mem::take(&mut list.prims);
        let mut at = 0;
        for ((group, piece), old) in self.pieces.iter().zip(&held.pieces) {
            let end = at + piece.len();
            let kept = matches!((piece, &old.part), (Piece::Part { object, out, range, bases }, Some((held, held_out, held_range, held_bases)))
                if old.group == *group && Arc::ptr_eq(object, held) && out == held_out && range == held_range && bases == held_bases);
            if !kept {
                piece.write(*group, &mut prims[at..end]);
            }
            at = end;
        }
        self.list(prims)
    }

    fn list(self, prims: Vec<Prim>) -> DrawList {
        DrawList { composited_export: self.composited_export, prims, paints: self.paints, points: self.points, groups: self.groups, passes: self.passes, background_prims: self.background_prims, layers: self.layers, materials: self.materials, reduced_effects: self.reduced_effects, glyphs: self.glyphs }
    }
}

/// [`encode_composed`] of a frame whose objects outside the items in `span` are all hidden (`overrides.hidden`): only those items are
/// looked at, so encoding one figure of a dense frame costs that figure, not the frame. The list is the one [`encode_composed`]
/// gives but for the empty runs of the hidden objects outside `span`, which draw nothing (a click on artwork draws each candidate
/// so: `styk_export::pick`). `span` is a range of [`Scene::items`]; `text` is [`has_text`] of the scene, which a caller encoding many
/// spans of one scene works out once.
pub fn encode_composed_span(doc: &Document, assets: &Assets, scene: &Scene, overrides: &Overrides<'_>, span: (usize, usize), text: bool) -> DrawList {
    let span = (span.0.min(scene.items.len()), span.1.min(scene.items.len()));
    debug_assert!(scene.items[..span.0].iter().chain(&scene.items[span.1..]).all(|it| overrides.hidden.get(it.slot as usize).copied().unwrap_or(false)), "an object outside the span is drawn");
    debug_assert_eq!(text, has_text(scene));
    assemble_composed(doc, assets, scene, overrides, &[], None, None, (span.0, span.1.max(span.0)), text).into_list()
}

#[allow(clippy::too_many_arguments)]
fn assemble_composed(doc: &Document, assets: &Assets, scene: &Scene, overrides: &Overrides<'_>, ghosts: &[Ghost<'_>], order: Option<&[Layer]>, mut memory: Option<&mut EncodeMemory>, span: (usize, usize), text: bool) -> Assembled {
    let bypass = overrides.bypass_effects;
    let lit = aura::lit(scene, overrides.generators.filter(|_| !bypass));
    let mut current = encode_scene_span(assets, overrides.live, scene, overrides.hidden, overrides.translations, overrides.push, None, bypass, true, memory.as_deref_mut(), span, text, &lit);
    for echo in overrides.generators.filter(|_| !bypass).iter().flat_map(|batch| &batch.echoes) {
        if overrides.hidden.get(echo.slot as usize).copied().unwrap_or(false) {
            continue;
        }
        let Some(run) = current.runs.iter().position(|&(a, b)| scene.items[a..b].iter().any(|it| it.slot == echo.slot)) else { continue };
        // Through the camera when the frame is.
        let through = echo.parallax.as_ref().filter(|_| !overrides.translations.is_empty() || !overrides.push.scales.is_empty() || !overrides.push.planes.is_empty());
        let translations = through.map(|p| p.translations(&[])).unwrap_or_default();
        let lit = [aura::Lit::echo(echo.slot, echo.effect.clone())];
        let encoded = encode_scene_span(assets, None, &echo.scene, &[], &translations, through.map(|p| p.push()).unwrap_or_default(), None, true, true, None, (0, echo.scene.items.len()), has_text(&echo.scene), &lit);
        if let Some(object) = encoded.of_slot.get(&echo.slot).and_then(|run| encoded.objects.get(run.0)?.clone()) {
            current.echoes.push((run, object));
        }
    }
    let camera_stack = if bypass { None } else {
        let mut stack = scene.vfx.as_ref().map(|v| v.scene.clone()).unwrap_or_default();
        stack.extend(overrides.generators.iter().flat_map(|batch| batch.whips.iter().cloned()));
        (!stack.is_empty()).then_some(stack)
    };
    let ghost_scenes = encode_ghosts(assets, overrides.live, ghosts, bypass, memory);
    // Generated effects: each draw encoded once, placed in the frame and in the camera image.
    let batch = overrides.generators.filter(|_| !bypass);
    // The exportSVG predicate runs on visible source drawables, not on emitted
    // GPU primitives: active unused effect scopes and a truthy zero-output
    // generator batch still require the whole-frame Canvas export branch.
    let shown = |slot: usize| !overrides.hidden.get(slot).copied().unwrap_or(false);
    let composited_export = camera_stack.is_some() || batch.is_some() || if scene.spanned() && span == (0, scene.items.len()) {
        // Where each object's items lie says what they hold, without reading them.
        let wanted = crate::geometry::SPAN_MESH | crate::geometry::SPAN_DEPTH_SURFACE | if bypass { 0 } else { crate::geometry::SPAN_EXPORT_VFX };
        scene.spans.iter().enumerate().any(|(slot, span)| span.flags & wanted != 0 && shown(slot))
    } else {
        scene.items[span.0..span.1].iter().any(|it| {
            shown(it.slot as usize) && (
                (!bypass && it.export_vfx) || it.kind == ItemKind::Mesh ||
                (it.kind == ItemKind::Poly && scene.figures[it.figure as usize].polyfills.get(it.index as usize).and_then(|poly| poly.surface.as_ref()).is_some_and(|surface| surface.depth_test))
            )
        })
    };
    let (generator_outs, materials, reduced_effects) = batch.map(generators::encode).unwrap_or_default();
    let hidden_uids: std::collections::HashSet<u32> = match batch {
        Some(_) => overrides.hidden.iter().enumerate().filter(|&(_, &h)| h).filter_map(|(slot, _)| scene.objects.get(slot).map(|o| o.uid)).collect(),
        None => Default::default(),
    };
    let walker = |outs| batch.map(|batch| generators::Walker::new(batch, outs, &hidden_uids, over_fire(scene, batch, &current.veils))).filter(|w| !w.is_empty());
    let mut frame_walker = walker(&generator_outs);
    let mut b = Builder::new();
    // Most frames place every object at the top level: room for all their pieces (an outline and items each) at once.
    b.prims[0].reserve(2 * current.objects.len() + 1);
    // What is behind everything, in ink on an impact frame as the objects are.
    let behind = |editor_color: Option<u32>| {
        let mut out = Out::new();
        background(doc, assets, scene, editor_color, &mut out);
        if let Some((color, amount)) = aura::ink(overrides.generators.filter(|_| !bypass)) {
            aura::tint(&mut out.prims, &mut out.paints, color, amount);
        }
        out
    };
    let root = behind(overrides.background);
    let background_prims = root.prims.len() as u32;
    b.add(0, root);
    let whole = (0, current.runs.len());
    let mut deferred: Vec<(u32, u32)> = Vec::new();
    match order {
        None => place(&mut b, scene, &current, whole, 0, overrides.hidden, frame_walker.as_mut()),
        Some(order) => {
            // The ghost whose group is open, and that group.
            let mut open: Option<(u32, usize)> = None;
            // Consecutive steps of the current frame are placed together (a connected run spans them).
            let mut pending: Option<(usize, usize)> = None;
            let flush = |b: &mut Builder, pending: &mut Option<(usize, usize)>, walker: Option<&mut generators::Walker<'_>>| {
                if let Some(range) = pending.take() {
                    place(b, scene, &current, range, 0, overrides.hidden, walker);
                }
            };
            for layer in order {
                match *layer {
                    Layer::Current(slot) => {
                        close_ghost(&mut b, &mut open, ghosts);
                        if let Some(&range) = current.of_slot.get(&slot) {
                            match &mut pending {
                                Some((_, end)) if *end == range.0 => *end = range.1,
                                _ => {
                                    flush(&mut b, &mut pending, frame_walker.as_mut());
                                    pending = Some(range);
                                }
                            }
                        }
                    }
                    Layer::Ghost(ghost, slot) => {
                        if camera_stack.is_some() {
                            deferred.push((ghost, slot));
                            continue;
                        }
                        flush(&mut b, &mut pending, frame_walker.as_mut());
                        place_ghost(&mut b, &mut open, ghosts, &ghost_scenes, ghost, slot);
                    }
                }
            }
            flush(&mut b, &mut pending, frame_walker.as_mut());
            close_ghost(&mut b, &mut open, ghosts);
        }
    }
    if let Some(walker) = &mut frame_walker {
        walker.end(&mut b, 0);
    }
    if let Some(stack) = camera_stack {
        let camera = b.open_layer(0, 1.0, stack.clone(), LayerKind::Camera { canvas: doc.canvas, camera: scene_camera(doc, scene) });
        b.add(camera, behind(None));
        // The camera image draws the generated effects again, from the start (`CameraVfx`).
        let mut camera_walker = walker(&generator_outs);
        if let Some(walker) = &mut camera_walker {
            walker.begin(&mut b, camera);
        }
        place(&mut b, scene, &current, whole, camera, overrides.hidden, camera_walker.as_mut());
        if let Some(walker) = &mut camera_walker {
            walker.end(&mut b, camera);
        }
        b.close(camera, 1.0, true);
        let mut open: Option<(u32, usize)> = None;
        for &(ghost, slot) in &deferred {
            place_ghost(&mut b, &mut open, ghosts, &ghost_scenes, ghost, slot);
        }
        close_ghost(&mut b, &mut open, ghosts);
    }
    Assembled { composited_export, background_prims, materials, reduced_effects, ..b.finish() }
}

/// By draw of `batch` that burns a model's hair, the model without it (`veils`, by slot) to draw right over it.
fn over_fire(scene: &Scene, batch: &crate::vfx::generated::Batch, veils: &[(u32, Arc<ObjectOut>)]) -> Vec<(usize, Arc<ObjectOut>)> {
    let slot_of = |uid: u32| scene.objects.iter().position(|o| o.uid == uid && o.resolved);
    batch.draws.iter().enumerate().filter(|(_, d)| aura::veil(batch, d).is_some()).filter_map(|(i, d)| {
        let slot = slot_of(d.uid?)? as u32;
        Some((i, veils.iter().find(|v| v.0 == slot)?.1.clone()))
    }).collect()
}

/// The ghosts encoded, each as the last frame encoded it when it is the same scene under the same settings. A live cel is drawn in
/// the ghosts too, so nothing is kept while there is one.
fn encode_ghosts(assets: &Assets, live: Option<LiveView<'_>>, ghosts: &[Ghost<'_>], bypass: bool, mut memory: Option<&mut EncodeMemory>) -> Vec<Arc<Encoded>> {
    let cacheable = live.is_none();
    let before = memory.as_deref_mut().filter(|_| cacheable).map(|memory| std::mem::take(&mut memory.ghosts)).unwrap_or_default();
    let mut now = Vec::with_capacity(ghosts.len());
    let encoded = ghosts.iter().map(|ghost| {
        let key = GhostKey { stamp: ghost.scene.stamp.get(), assets: assets.id(), bypass, tint: ghost.tint, hidden: ghost.hidden.to_vec(), seen: ghost.seen.cloned() };
        let kept = (cacheable && key.stamp != 0).then(|| before.iter().position(|(held, _)| *held == key)).flatten();
        let out = match kept {
            Some(at) => before[at].1.clone(),
            None => {
                let moved = ghost.seen.map(|seen| seen.translations(&[])).unwrap_or_default();
                let push = ghost.seen.map(|seen| seen.push()).unwrap_or_default();
                Arc::new(encode_scene(assets, live, ghost.scene, ghost.hidden, &moved, push, ghost.tint, bypass, false, None))
            }
        };
        if cacheable && key.stamp != 0 {
            now.push((key, out.clone()));
        }
        out
    }).collect();
    if let Some(memory) = memory {
        memory.ghosts = now;
    }
    encoded
}

fn close_ghost(b: &mut Builder, open: &mut Option<(u32, usize)>, ghosts: &[Ghost<'_>]) {
    if let Some((ghost, target)) = open.take() {
        b.close(target, ghosts[ghost as usize].opacity, true);
    }
}

/// One ghost object, in the ghost's group (opened when another ghost's was).
fn place_ghost(b: &mut Builder, open: &mut Option<(u32, usize)>, ghosts: &[Ghost<'_>], scenes: &[Arc<Encoded>], ghost: u32, slot: u32) {
    let Some(source) = ghosts.get(ghost as usize) else { return };
    if source.opacity <= 0.0 {
        return;
    }
    let Some(&range) = scenes[ghost as usize].of_slot.get(&slot) else { return };
    if open.map(|(index, _)| index) != Some(ghost) {
        close_ghost(b, open, ghosts);
        *open = Some((ghost, b.open(0, source.opacity)));
    }
    place(b, source.scene, &scenes[ghost as usize], range, open.expect("opened above").1, source.hidden, None);
}

/// What a group's primitives are made of until the list is put together ([`Builder::finish`]): primitives made for this list
/// (backgrounds, composites, generated effects), or a part of an encoded object, as it was encoded, its tables at `bases`.
enum Piece {
    Own(Vec<Prim>),
    Part { object: Arc<ObjectOut>, out: u32, range: (u32, u32), bases: (u32, u32, u32) },
}

impl Piece {
    fn len(&self) -> usize {
        match self {
            Piece::Own(prims) => prims.len(),
            Piece::Part { range, .. } => (range.1 - range.0) as usize,
        }
    }

    /// Appends the piece's primitives, in group `group`, to `to`.
    fn extend(&self, group: u32, to: &mut Vec<Prim>) {
        match self {
            Piece::Own(prims) => to.extend(prims.iter().map(|p| Prim { group, ..*p })),
            Piece::Part { object, out, range, bases } => to.extend(object_part(object, *out).prims[range.0 as usize..range.1 as usize].iter().map(|p| Prim { group, ..placed(p, *bases) })),
        }
    }

    /// Writes the piece's primitives, in group `group`, to `to` (as long as the piece).
    fn write(&self, group: u32, to: &mut [Prim]) {
        match self {
            Piece::Own(prims) => {
                for (to, p) in to.iter_mut().zip(prims) {
                    *to = Prim { group, ..*p };
                }
            }
            Piece::Part { object, out, range, bases } => {
                for (to, p) in to.iter_mut().zip(&object_part(object, *out).prims[range.0 as usize..range.1 as usize]) {
                    *to = Prim { group, ..placed(p, *bases) };
                }
            }
        }
    }
}

/// Part `out` of an encoded object: its outline (0), its items (1) or the items of node `out - 2`.
fn object_part(object: &ObjectOut, out: u32) -> &Out {
    match out {
        0 => &object.outline,
        1 => &object.items,
        n => &object.nodes[n as usize - 2].out,
    }
}

/// A primitive of an `Out` whose tables were appended at `bases` (paints, polyline points, glyphs), pointing at them.
fn placed(p: &Prim, (paint_base, point_base, glyph_base): (u32, u32, u32)) -> Prim {
    let mut p = *p;
    if p.paint != NO_PAINT {
        p.paint += paint_base;
    }
    if p.kind & 255 == K_POLYLINE {
        p.b[1] = f32::from_bits(p.b[1].to_bits() + point_base);
    }
    if styk_draw::texture_row(&p).is_some() {
        p.c[3] = f32::from_bits(p.c[3].to_bits() + paint_base);
    }
    if p.kind & 255 == K_GLYPH {
        p.b[0] = f32::from_bits(p.b[0].to_bits() + glyph_base);
    } else if p.kind & F_GLYPH_VECTOR != 0 {
        p.b[2] = f32::from_bits(p.b[2].to_bits() + glyph_base);
    }
    p
}

/// Collects prims per isolation group, then orders them deepest first.
struct Builder {
    groups: Vec<Group>,
    prims: Vec<Vec<Piece>>,
    paints: Vec<[f32; 4]>,
    points: Vec<[f32; 2]>,
    glyphs: Vec<GlyphInstance>,
    layers: Vec<EffectLayer>,
}

impl Builder {
    fn new() -> Builder {
        let empty = [f32::INFINITY, f32::INFINITY, f32::NEG_INFINITY, f32::NEG_INFINITY];
        Builder {
            groups: vec![Group { parent: 0, depth: 0, opacity: 1.0, bounds: empty, layer: NO_LAYER }],
            prims: vec![Vec::new()],
            paints: Vec::new(),
            points: Vec::new(),
            glyphs: Vec::new(),
            layers: Vec::new(),
        }
    }

    fn open(&mut self, parent: usize, opacity: f64) -> usize {
        let id = self.groups.len();
        let empty = [f32::INFINITY, f32::INFINITY, f32::NEG_INFINITY, f32::NEG_INFINITY];
        self.groups.push(Group { parent: parent as u32, depth: self.groups[parent].depth + 1, opacity: opacity as f32, bounds: empty, layer: NO_LAYER });
        self.prims.push(Vec::new());
        id
    }

    /// A group drawn on its own raster and filtered by `stack` (when it holds any effect).
    fn open_layer(&mut self, parent: usize, opacity: f64, stack: Vec<Arc<Effect>>, kind: LayerKind) -> usize {
        let id = self.open(parent, opacity);
        self.groups[id].layer = self.layers.len() as u32;
        let effects = (!stack.is_empty()).then(|| Arc::new(stack) as Effects);
        self.layers.push(EffectLayer { effects, kind });
        id
    }

    /// Sets the rectangles of a layer whose content is known only once it closes.
    fn measure(&mut self, group: usize, bounds: [f64; 4], domain: [f64; 4], largest: f64) {
        let Some(layer) = self.layers.get_mut(self.groups[group].layer as usize) else { return };
        match &mut layer.kind {
            LayerKind::Entry { bounds: b, domain: d, padding, .. } => {
                *b = bounds;
                *d = domain;
                *padding = largest;
            }
            LayerKind::Nested { bounds: b, domain: d, .. } => {
                *b = bounds;
                *d = domain;
            }
            LayerKind::Raster { bounds: b } | LayerKind::Plane { bounds: b, .. } => *b = bounds,
            LayerKind::Camera { .. } => {}
        }
    }

    /// Finishes a group: its composite lands at this point of the parent's order.
    /// A filtered group covers its layer's rectangle, effects reaching beyond its artwork.
    fn close(&mut self, target: usize, opacity: f64, isolated: bool) {
        if !isolated {
            return;
        }
        let g = self.groups[target];
        if g.bounds[0] > g.bounds[2] {
            return;
        }
        let bounds = match self.layers.get(g.layer as usize).map(|l| l.kind) {
            Some(LayerKind::Entry { bounds: r, .. } | LayerKind::Nested { bounds: r, .. } | LayerKind::Raster { bounds: r }) => [r[0] as f32, r[1] as f32, (r[0] + r[2]) as f32, (r[1] + r[3]) as f32],
            // A plane covers its corners where the camera sees them (StykNowdz); one passing behind the camera, its own box.
            Some(LayerKind::Plane { bounds: r, to_world }) => {
                let corners = [[r[0], r[1]], [r[0] + r[2], r[1]], [r[0], r[1] + r[3]], [r[0] + r[2], r[1] + r[3]]].map(|c| styk_draw::project(&to_world, c));
                match corners {
                    [Some(a), Some(b), Some(c), Some(d)] => {
                        let xs = [a[0], b[0], c[0], d[0]];
                        let ys = [a[1], b[1], c[1], d[1]];
                        let (lo, hi) = (|v: [f64; 4]| v.iter().copied().fold(f64::INFINITY, f64::min), |v: [f64; 4]| v.iter().copied().fold(f64::NEG_INFINITY, f64::max));
                        [lo(xs) as f32, lo(ys) as f32, hi(xs) as f32, hi(ys) as f32]
                    }
                    _ => g.bounds,
                }
            }
            _ => g.bounds,
        };
        self.groups[target].bounds = bounds;
        let parent = g.parent as usize;
        self.own(parent, composite(target as u32, opacity, bounds));
        self.grow(parent, bounds);
    }

    fn grow(&mut self, group: usize, b: [f32; 4]) {
        let g = &mut self.groups[group].bounds;
        *g = union(*g, b);
    }

    fn add(&mut self, target: usize, out: Out) {
        self.add_ref(target, &out);
    }

    fn add_ref(&mut self, target: usize, out: &Out) {
        let bases = self.tables(out);
        self.add_part(target, out, 0..out.prims.len(), bases);
    }

    /// Appends the paint, polyline and glyph tables of `out`; returns where they start.
    fn tables(&mut self, out: &Out) -> (u32, u32, u32) {
        let base = (self.paints.len() as u32, self.points.len() as u32, self.glyphs.len() as u32);
        self.paints.extend_from_slice(&out.paints);
        self.points.extend_from_slice(&out.points);
        self.glyphs.extend_from_slice(&out.glyphs);
        base
    }

    /// A primitive made for this list, at the end of `target`'s.
    fn own(&mut self, target: usize, p: Prim) {
        match self.prims[target].last_mut() {
            Some(Piece::Own(prims)) => prims.push(p),
            _ => self.prims[target].push(Piece::Own(vec![p])),
        }
    }

    /// Adds primitives `range` of `out`, whose tables start at the given bases.
    fn add_part(&mut self, target: usize, out: &Out, range: std::ops::Range<usize>, bases: (u32, u32, u32)) {
        // A part of an object grows its group by the whole object's bounds, which cover it.
        if (!range.is_empty() || out.prims.is_empty()) && out.bounds[0] <= out.bounds[2] {
            self.grow(target, out.bounds);
        }
        for p in &out.prims[range] {
            self.own(target, placed(p, bases));
        }
    }

    /// [`Builder::add_ref`] of part `out` of an encoded object ([`object_part`]): its primitives are not copied until the list is put together.
    fn add_object_ref(&mut self, target: usize, object: &Arc<ObjectOut>, out: u32) {
        let bases = self.tables(object_part(object, out));
        self.add_object_part(target, object, out, 0..object_part(object, out).prims.len(), bases);
    }

    /// [`Builder::add_part`] of part `out` of an encoded object.
    fn add_object_part(&mut self, target: usize, object: &Arc<ObjectOut>, out: u32, range: std::ops::Range<usize>, bases: (u32, u32, u32)) {
        let part = object_part(object, out);
        if (!range.is_empty() || part.prims.is_empty()) && part.bounds[0] <= part.bounds[2] {
            self.grow(target, part.bounds);
        }
        if !range.is_empty() {
            self.prims[target].push(Piece::Part { object: object.clone(), out, range: (range.start as u32, range.end as u32), bases });
        }
    }

    /// One figure instance: object opacity layer (with its own effects), outline
    /// layer, then its items with filtered nodes in their place. An `entry`
    /// holding effects is drawn on a raster of its own even when opaque, and so is
    /// a `raster` entry, which holds depth-tested faces or text.
    fn object(&mut self, parent: usize, o: &Arc<ObjectOut>, entry: bool, raster: bool) {
        // StykNowdz, the camera all the way round: a flat object the swung camera sees at an angle is drawn on its plane.
        if let Some(to_world) = o.plane {
            let plane = self.open_layer(parent, 1.0, Vec::new(), LayerKind::Plane { bounds: o.bounds, to_world });
            self.object_on(plane, o, entry, raster);
            self.close(plane, 1.0, true);
            return;
        }
        self.object_on(parent, o, entry, raster);
    }

    /// [`Builder::object`] under `parent`, as the object is.
    fn object_on(&mut self, parent: usize, o: &Arc<ObjectOut>, entry: bool, raster: bool) {
        let fx = o.figure.as_deref();
        let filtered = fx.is_some_and(|f| !f.stack.is_empty());
        let layered = filtered || (entry && fx.is_some());
        let raster = raster && !layered;
        let isolate = o.opacity < 1.0 || layered || raster;
        let target = match fx {
            Some(f) if layered => {
                let kind = if entry {
                    LayerKind::Entry { bounds: f.bounds, domain: f.domain, scale: f.scale, padding: f.padding, single_drawing: o.single_drawing }
                } else {
                    LayerKind::Nested { bounds: f.bounds, domain: f.domain, scale: f.scale }
                };
                self.open_layer(parent, o.opacity, f.stack.clone(), kind)
            }
            _ if raster => self.open_layer(parent, o.opacity, Vec::new(), LayerKind::Raster { bounds: o.bounds }),
            _ if isolate => self.open(parent, o.opacity),
            _ => parent,
        };
        if !o.outline.prims.is_empty() {
            if o.outline_alpha < 1.0 {
                let id = self.open(target, o.outline_alpha);
                self.add_object_ref(id, o, 0);
                self.close(id, o.outline_alpha, true);
            } else {
                self.add_object_ref(target, o, 0);
            }
        }
        if o.nodes.is_empty() {
            self.add_object_ref(target, o, 1);
        } else {
            let bases = self.tables(&o.items);
            let mut from = 0;
            for (n, node) in o.nodes.iter().enumerate() {
                self.add_object_part(target, o, 1, from..node.at, bases);
                let f = &node.fx;
                let id = self.open_layer(target, 1.0, f.stack.clone(), LayerKind::Nested { bounds: f.bounds, domain: f.domain, scale: f.scale });
                self.add_object_ref(id, o, n as u32 + 2);
                self.close(id, 1.0, true);
                from = node.at;
            }
            self.add_object_part(target, o, 1, from..o.items.prims.len(), bases);
        }
        if isolate {
            self.close(target, o.opacity, true);
        }
    }

    /// The groups' pieces in the list's order (deepest groups first, each group's in the order placed) and the passes over them; the
    /// primitives are written when the list is put together ([`Assembled`]).
    fn finish(mut self) -> Assembled {
        let max_depth = self.groups.iter().map(|g| g.depth).max().unwrap_or(0);
        let mut pieces = Vec::with_capacity(self.prims.iter().map(Vec::len).sum());
        let mut passes = Vec::new();
        let mut total = 0usize;
        for depth in (0..=max_depth).rev() {
            let start = total as u32;
            for (gi, list) in self.prims.iter_mut().enumerate() {
                if self.groups[gi].depth != depth {
                    continue;
                }
                for piece in list.drain(..) {
                    total += piece.len();
                    pieces.push((gi as u32, piece));
                }
            }
            passes.push(Pass { depth, start, end: total as u32 });
        }
        Assembled { pieces, total, paints: self.paints, points: self.points, groups: self.groups, passes, layers: self.layers, glyphs: self.glyphs, composited_export: false, background_prims: 0, materials: 0, reduced_effects: Vec::new() }
    }
}

fn union(a: [f32; 4], b: [f32; 4]) -> [f32; 4] {
    [a[0].min(b[0]), a[1].min(b[1]), a[2].max(b[2]), a[3].max(b[3])]
}

fn composite(group: u32, opacity: f64, bounds: [f32; 4]) -> Prim {
    Prim {
        kind: K_COMPOSITE,
        group: 0,
        color: rgba8([255, 255, 255], opacity),
        paint: NO_PAINT,
        a: bounds,
        b: [f32::from_bits(group), 0.0, 0.0, 0.0],
        c: [0.0; 4],
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn translating_mixed_rows_moves_shared_gradients_once() {
        let mut out = Out::new();
        let parents = [[2.0, 138.0, 70.0, 3.0], [1.0, 206.0, 138.0, 0.0], [0.0, 274.0, 206.0, 2.0]];
        out.paints.extend(parents);
        let stops = [(0.0, [1.0, 0.0, 0.0, 1.0]), (1.0, [0.0, 0.0, 1.0, 0.5])];
        let linear = out.paint(P_LINEAR, [10.0, 20.0, 30.0, 40.0], [0.0; 4], &stops);
        let radial = out.paint(P_RADIAL, [50.0, 60.0, 70.0, 80.0], [1.0, 2.0, 3.0, 4.0], &stops);
        for paint in 0..parents.len() as u32 {
            out.prims.push(prim(K_IMAGE | F_DRAWING, 0, paint, [0.0; 4], [0.0; 4], [0.0; 4]));
        }
        for paint in [linear, radial, linear, radial] {
            out.prims.push(prim(K_TRI, 0, paint, [0.0; 4], [0.0; 4], [0.0; 4]));
        }
        let mut expected = out.paints.clone();
        expected[linear as usize + 1] = [27.25, 11.5, 47.25, 31.5];
        expected[radial as usize + 1] = [67.25, 51.5, 70.0, 80.0];
        out.translate([17.25, -8.5]);
        assert_eq!(out.paints, expected, "only gradient geometry moves; atlas references, stops and parameters stay unchanged");
    }

    /// On a face that both glows and shows a 2D face's drawings (StykNowdz), the glow is laid first and the drawings over
    /// it, so an eye drawn over a glowing mark covers the mark's glow as it covers the mark.
    #[test]
    fn a_2d_faces_drawings_cover_the_glow_of_the_face_beneath_them() {
        use std::path::Path;
        let mut doc = crate::open(&Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/spatial/mesh-skinned.json")).unwrap();
        let png = |shade: u8| {
            let mut bytes = Vec::new();
            image::RgbaImage::from_pixel(4, 4, image::Rgba([shade, shade, shade, 255])).write_to(&mut std::io::Cursor::new(&mut bytes), image::ImageFormat::Png).unwrap();
            crate::doc::ImageData { bytes: bytes.into(), color_key: None }
        };
        let first = doc.images.len() as u32;
        doc.images.extend([png(90), png(200), png(255)]);
        let (skin, eye, glow) = (first, first + 1, first + 2);
        let assets = Assets::build(&doc);
        let prepared = crate::prepare(doc);
        let mut scene = crate::geometry::build(&prepared.doc, &prepared.evaluate(0.0));
        let mesh = Arc::make_mut(scene.meshes.first_mut().expect("the fixture's mesh"));
        let faces = mesh.triangles.len() / 3;
        mesh.images = vec![skin; faces];
        mesh.uvs = vec![0.5; faces * 6];
        mesh.face = Some(Arc::new(crate::face::FaceDraw {
            image: skin,
            decals: vec![crate::face::Decal { image: eye, mask: crate::face::NO_IMAGE, opacity: 1.0, box_of: [1.0, 0.0, 0.0, 0.0, 1.0, 0.0], picture: crate::face::WHOLE, mask_picture: crate::face::WHOLE }],
        }));
        mesh.glow = Some(Arc::new(crate::glow::GlowDraw { marks: vec![crate::glow::GlowLayer { image: skin, color: glow, core: crate::spatial::NO_IMAGE, color_opacity: 1.0, core_opacity: 0.0 }] }));
        let list = encode(&prepared.doc, &assets, &scene);
        // Which picture each textured triangle shows, in drawing order.
        let place = |image: u32| assets.image(image).map(|entry| entry.uv()).unwrap();
        let shown: Vec<char> = list
            .prims
            .iter()
            .filter(|p| p.kind & 255 == K_TRI && p.kind & F_TEXTURE != 0)
            .map(|p| {
                let uv = list.paints[p.c[3].to_bits() as usize + 3];
                [(skin, 's'), (eye, 'e'), (glow, 'g')].iter().find(|(image, _)| place(*image) == uv).map_or('?', |&(_, c)| c)
            })
            .collect();
        assert!(!shown.is_empty() && shown.len() % 3 == 0 && shown.len() <= faces * 3, "each face drawn, its glow and its eye: {shown:?}");
        assert!(shown.chunks(3).all(|face| face == ['s', 'g', 'e']), "the glow under the eye: {shown:?}");
    }

    /// A textured toon face's shadow number (StykNowdz): none lit, the shadow's in shadow, the deep shadow's in deep
    /// shadow, whatever order the faces draw in.
    #[test]
    fn a_textured_face_in_deep_shadow_carries_the_deep_shadow_number() {
        use std::path::Path;
        let mut doc = crate::open(&Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/spatial/mesh-skinned.json")).unwrap();
        let mut bytes = Vec::new();
        image::RgbaImage::from_pixel(4, 4, image::Rgba([200, 200, 200, 255])).write_to(&mut std::io::Cursor::new(&mut bytes), image::ImageFormat::Png).unwrap();
        let skin = doc.images.len() as u32;
        doc.images.push(crate::doc::ImageData { bytes: bytes.into(), color_key: None });
        let assets = Assets::build(&doc);
        let prepared = crate::prepare(doc);
        let mut scene = crate::geometry::build(&prepared.doc, &prepared.evaluate(0.0));
        let mesh = Arc::make_mut(scene.meshes.first_mut().expect("the fixture's mesh"));
        let faces = mesh.triangles.len() / 3;
        assert!(faces >= 3);
        let base = mesh.colors.len() as u16;
        let first = mesh.colors.clone();
        mesh.colors.extend(first.iter().copied().chain(first.iter().copied()));
        mesh.images = vec![skin; faces];
        mesh.uvs = vec![0.5; faces * 6];
        let deep = styk_draw::toon_shade_code([60, 60, 70]);
        mesh.shadow = Some((base, 0.35));
        mesh.tones = vec![(crate::toon::Tone::Deep, base * 2, deep)];
        // Every face lit, then in shadow, then in deep shadow.
        for (band, number) in [(0u16, 0.0f32), (1, 0.35), (2, deep)] {
            let mut scene = scene.clone();
            let mesh = Arc::make_mut(scene.meshes.first_mut().unwrap());
            mesh.materials = vec![band * base; faces];
            let list = encode(&prepared.doc, &assets, &scene);
            let numbers: Vec<f32> = list.prims.iter().filter_map(styk_draw::texture_row).map(|row| list.paints[row + 2][2]).collect();
            assert!(!numbers.is_empty(), "textured faces draw");
            assert!(numbers.iter().all(|&n| n == number), "band {band}: {numbers:?}");
        }
    }

    /// A glowing mark on a 2D face drawing (StykNowdz: an eyelid picture) glows right over that drawing, at the
    /// drawing's opacity, and the drawings laid after it cover its glow.
    #[test]
    fn a_2d_face_drawing_with_marks_glows_under_the_drawings_after_it() {
        use std::path::Path;
        let mut doc = crate::open(&Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/spatial/mesh-skinned.json")).unwrap();
        let png = |shade: u8| {
            let mut bytes = Vec::new();
            image::RgbaImage::from_pixel(4, 4, image::Rgba([shade, shade, shade, 255])).write_to(&mut std::io::Cursor::new(&mut bytes), image::ImageFormat::Png).unwrap();
            crate::doc::ImageData { bytes: bytes.into(), color_key: None }
        };
        let first = doc.images.len() as u32;
        doc.images.extend([png(90), png(150), png(200), png(255)]);
        let (skin, lid, brow, glow) = (first, first + 1, first + 2, first + 3);
        let assets = Assets::build(&doc);
        let prepared = crate::prepare(doc);
        let mut scene = crate::geometry::build(&prepared.doc, &prepared.evaluate(0.0));
        let mesh = Arc::make_mut(scene.meshes.first_mut().expect("the fixture's mesh"));
        let faces = mesh.triangles.len() / 3;
        mesh.images = vec![skin; faces];
        mesh.uvs = vec![0.5; faces * 6];
        let decal = |image: u32, opacity: f32| crate::face::Decal { image, mask: crate::face::NO_IMAGE, opacity, box_of: [1.0, 0.0, 0.0, 0.0, 1.0, 0.0], picture: crate::face::WHOLE, mask_picture: crate::face::WHOLE };
        mesh.face = Some(Arc::new(crate::face::FaceDraw { image: skin, decals: vec![decal(lid, 0.5), decal(brow, 1.0)] }));
        mesh.glow = Some(Arc::new(crate::glow::GlowDraw { marks: vec![crate::glow::GlowLayer { image: lid, color: glow, core: crate::spatial::NO_IMAGE, color_opacity: 0.8, core_opacity: 0.0 }] }));
        let list = encode(&prepared.doc, &assets, &scene);
        let place = |image: u32| assets.image(image).map(|entry| entry.uv()).unwrap();
        let textured: Vec<&Prim> = list.prims.iter().filter(|p| p.kind & 255 == K_TRI && p.kind & F_TEXTURE != 0).collect();
        let shown: Vec<char> = textured
            .iter()
            .map(|p| {
                let uv = list.paints[p.c[3].to_bits() as usize + 3];
                [(skin, 's'), (lid, 'l'), (brow, 'b'), (glow, 'g')].iter().find(|(image, _)| place(*image) == uv).map_or('?', |&(_, c)| c)
            })
            .collect();
        assert!(!shown.is_empty() && shown.len() % 4 == 0, "each face drawn, its lid, the lid's glow and the brow: {shown:?}");
        assert!(shown.chunks(4).all(|face| face == ['s', 'l', 'g', 'b']), "the lid's glow over the lid, under the brow: {shown:?}");
        let glowing = textured.iter().find(|p| list.paints[p.c[3].to_bits() as usize + 3] == place(glow)).unwrap();
        let rows = glowing.c[3].to_bits() as usize;
        assert_eq!(list.paints[rows + 5][1], 0.4, "the glow at the lid's opacity");
        assert_eq!(list.paints[rows + 2][2], 0.0, "never shaded");
    }

    /// A frame placed by the short way (no levels to open) is placed as the general walk places it, whatever the frame holds.
    #[test]
    fn the_short_way_of_placing_a_plain_frame_places_what_the_general_walk_does() {
        use std::path::Path;
        let mut short = 0;
        for name in ["eval/follow-figures.json", "eval/color-transitions.json", "eval/sticknodes-sprites.json", "eval/movieclip-joined.json", "drawlist/painted-limbs.json", "spatial/rotated-drawings.json"] {
            let doc = crate::open(&Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures").join(name)).unwrap();
            let assets = Assets::build(&doc);
            let prepared = crate::prepare(doc);
            for tick in [0.0, 3.0, 9.0] {
                let frame = prepared.evaluate(tick);
                let scene = crate::geometry::build(&prepared.doc, &frame);
                let mut hidden = vec![false; scene.objects.len()];
                for ghosts_hidden in [false, true] {
                    if let Some(first) = hidden.first_mut() {
                        *first = ghosts_hidden;
                    }
                    let encoded = encode_scene(&assets, None, &scene, &hidden, &[], Push::default(), None, false, true, None);
                    let whole = (0, encoded.runs.len());
                    let plain = !encoded.fx && (0..encoded.runs.len()).all(|k| scene.items[encoded.runs[k].0].chain == crate::geometry::NO_CHAIN);
                    short += usize::from(plain);
                    let (mut a, mut b) = (Builder::new(), Builder::new());
                    place(&mut a, &scene, &encoded, whole, 0, &hidden, None);
                    place_general(&mut b, &scene, &encoded, whole, 0, &hidden, None);
                    let (a, b) = (a.finish().into_list(), b.finish().into_list());
                    assert_eq!(format!("{:?}", (&a.prims, &a.paints, &a.points, &a.groups, &a.passes)), format!("{:?}", (&b.prims, &b.paints, &b.points, &b.groups, &b.passes)), "{name} tick {tick}");
                }
            }
        }
        assert!(short > 0, "some frame takes the short way");
    }
}
