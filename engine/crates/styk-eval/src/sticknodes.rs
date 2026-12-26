//! Imported Stick Nodes shapes (src/sticknodes/geometry.mjs): curved segments
//! and the drawables a shaped segment expands into.

use std::f64::consts::PI;
use std::borrow::Cow;
use std::collections::HashMap;
use std::sync::Arc;

use styk_doc::Value;

use crate::doc::{Object, Segment};
use crate::geometry::{Item, ItemKind, ITEM_POLYLINE, ITEM_SEG_BRUSH, ITEM_SOLID};

/// `_sticknodesSprite` (src/sticknodes/geometry.mjs): an imported sprite's vertical
/// stretch against its width and the pivot its picture turns about, as fractions of it.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Sprite {
    pub ratio: f64,
    /// `pivotX`, `pivotY` (the Y pivot counts from the bottom).
    pub pivot: [f64; 2],
}

/// `sticknodesSpriteAsset` for every picture of `figure`: shown at the asset's width and
/// its height times the ratio, anchored at the pivot (an asset without a recorded size
/// is placed at NaN, as the editor's is, and not drawn).
pub fn sprite_figure(figure: &mut crate::doc::Figure, sprite: &Sprite) {
    for asset in &mut figure.images {
        let [w, h] = asset.size.unwrap_or([f64::NAN; 2]);
        asset.display_size = Some([w, h * sprite.ratio]);
        asset.anchor_start = [w * sprite.pivot[0], h * sprite.ratio * (1.0 - sprite.pivot[1])];
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    RoundedSegment,
    Segment,
    Trapezoid,
    Circle,
    Ellipse,
    Triangle,
    Polygon,
    /// Stick Nodes' legacy filled circle (type 4): a solid disc as wide as a plain circle.
    /// Old files store no side count, so it is never a polygon (StykNowdz).
    FilledCircle,
}

#[derive(Clone, Debug)]
pub struct Shape {
    pub kind: Kind,
    pub sagitta: f64,
    pub reversed: bool,
    pub circular: bool,
    pub connector: bool,
    pub draw_ratio: Option<f64>,
    pub draw_length: f64,
    pub top_ratio: f64,
    pub thickness_start: Option<f64>,
    pub thickness_end: Option<f64>,
    pub rounded_start: bool,
    pub rounded_end: bool,
    pub half_arc: bool,
    pub upside_down: bool,
    pub circle_outline: bool,
    pub hollow: bool,
    pub outline: Option<[u8; 3]>,
    pub outline_alpha: Option<f64>,
    pub right_direction: f64,
    pub vertices: f64,
    /// StykNowdz (`styk_frame`): a trapezoid's widths and rounded ends set in one frame in Build, drawn over the part's own
    /// trapezoid (its curve and every other option stay the part's) and ignored once the part is no longer one.
    pub frame: bool,
}

pub fn parse(v: &Value) -> Option<Arc<Shape>> {
    let kind = match v.get("kind")?.as_str()? {
        "rounded-segment" => Kind::RoundedSegment,
        "segment" => Kind::Segment,
        "trapezoid" => Kind::Trapezoid,
        "circle" => Kind::Circle,
        "ellipse" => Kind::Ellipse,
        "triangle" => Kind::Triangle,
        "filled-circle" => Kind::FilledCircle,
        _ => Kind::Polygon,
    };
    let f = |k: &str| v.get(k).and_then(Value::as_f64);
    let b = |k: &str| match v.get(k) {
        Some(Value::Bool(x)) => *x,
        Some(Value::Num(n)) => *n != 0.0,
        _ => false,
    };
    let rgb = v.get("outline").and_then(Value::numbers).filter(|a| a.len() >= 3).map(|a| [a[0] as u8, a[1] as u8, a[2] as u8]);
    Some(Arc::new(Shape {
        kind,
        sagitta: f("sagitta").unwrap_or(0.0),
        reversed: b("reversed"),
        circular: b("curve_circulization"),
        connector: b("connector"),
        draw_ratio: f("drawRatio").filter(|&x| x != 0.0),
        draw_length: f("drawLength").unwrap_or(0.0),
        top_ratio: f("trapezoid_top_thickness_ratio").unwrap_or(0.5),
        thickness_start: f("trapezoid_thickness_start"),
        thickness_end: f("trapezoid_thickness_end"),
        rounded_start: b("trapezoid_is_rounded_start"),
        rounded_end: b("trapezoid_is_rounded_end"),
        half_arc: b("half_arc"),
        upside_down: b("triangle_upside_down"),
        circle_outline: b("use_circle_outline"),
        hollow: b("circle_is_hollow"),
        outline: rgb,
        outline_alpha: f("outlineAlpha"),
        right_direction: f("right_triangle_direction").unwrap_or(0.0),
        vertices: f("num_polygon_vertices").unwrap_or(5.0),
        frame: b("styk_frame"),
    }))
}

/// `sticknodesShape`: the effective shape when its primitive matches.
pub fn shape_for<'a>(seg: &'a Segment, obj: &'a Object) -> Option<Cow<'a, Shape>> {
    let shape = effective(seg, obj.sticknodes_shapes.as_ref().and_then(|m| m.get(&seg.id)))?;
    let primitive = match shape.kind {
        Kind::RoundedSegment => 0,
        Kind::Segment => 6,
        _ => 3,
    };
    (seg.prim as u8 == primitive).then_some(shape)
}

/// The shape a part draws with the frame's own shape `own`: an imported one replaces the part's; one set in Build
/// (`frame`) gives the part's trapezoid its widths and rounded ends, and is ignored when the part is no longer a trapezoid.
fn effective<'a>(seg: &'a Segment, own: Option<&'a Arc<Shape>>) -> Option<Cow<'a, Shape>> {
    let part = seg.sticknodes_shape.as_deref();
    match own {
        Some(own) if own.frame => {
            let part = part?;
            if part.kind != Kind::Trapezoid || own.kind != Kind::Trapezoid {
                return Some(Cow::Borrowed(part));
            }
            let mut shape = part.clone();
            shape.top_ratio = own.top_ratio;
            shape.thickness_start = own.thickness_start;
            shape.thickness_end = own.thickness_end;
            shape.rounded_start = own.rounded_start;
            shape.rounded_end = own.rounded_end;
            Some(Cow::Owned(shape))
        }
        Some(own) => Some(Cow::Borrowed(&**own)),
        None => part.map(Cow::Borrowed),
    }
}

/// StykNowdz: the shapes of a pose tweened from key `recs[1]` toward key `recs[2]` (the keys around them where the
/// easing reads them): a trapezoid's widths set in a frame in Build tween toward the next key's, where both keys draw
/// the part as a trapezoid with explicit widths. Every other shape holds until the next key, as it always has. `value`
/// is the sampler's easing of one number. `None` when nothing tweens.
pub fn tween(figure: &crate::doc::Figure, recs: [Option<&Object>; 4], value: &dyn Fn([Option<f64>; 4]) -> f64) -> Option<Arc<HashMap<u32, Arc<Shape>>>> {
    let (from, to) = (recs[1]?, recs[2]?);
    let own = |r: &Object, seg: &Segment| r.sticknodes_shapes.as_ref().and_then(|m| m.get(&seg.id)).cloned();
    let mut out: HashMap<u32, Arc<Shape>> = from.sticknodes_shapes.as_deref().cloned().unwrap_or_default();
    let mut tweened_any = false;
    for seg in &figure.segments {
        let (a, b) = (own(from, seg), own(to, seg));
        if !a.as_ref().is_some_and(|s| s.frame) && !b.as_ref().is_some_and(|s| s.frame) {
            continue;
        }
        let widths = |r: &Object| {
            let own = own(r, seg);
            let shape = effective(seg, own.as_ref())?;
            (shape.kind == Kind::Trapezoid && shape.top_ratio < 0.0).then(|| (shape.thickness_start.unwrap_or(seg.thickness), shape.thickness_end.unwrap_or(seg.thickness / 2.0)))
        };
        let (Some(_), Some(_)) = (widths(from), widths(to)) else { continue };
        let at = |end: usize| value(recs.map(|r| r.and_then(&widths).map(|w| if end == 0 { w.0 } else { w.1 })));
        let Some(mut shape) = effective(seg, a.as_ref()).map(Cow::into_owned) else { continue };
        shape.thickness_start = Some(at(0));
        shape.thickness_end = Some(at(1));
        shape.top_ratio = -1.0;
        shape.frame = false;
        out.insert(seg.id, Arc::new(shape));
        tweened_any = true;
    }
    tweened_any.then(|| Arc::new(out))
}

/// `segmentCurve`: a sagitta curve in segment space.
fn segment_curve(length: f64, sagitta: f64, circular: bool, out: &mut Vec<[f64; 2]>) {
    let l = length.max(0.0);
    let h = sagitta.abs();
    let sign = if sagitta > 0.0 { 1.0 } else if sagitta < 0.0 { -1.0 } else { 1.0 };
    let n = 48usize;
    if h < 1e-7 {
        out.push([0.0, 0.0]);
        out.push([l, 0.0]);
        return;
    }
    if l < 1e-7 {
        let r = h / 2.0;
        for i in 0..=n {
            let a = sign * (PI / 2.0 + 2.0 * PI * i as f64 / n as f64);
            out.push([r * a.cos(), -sign * r + r * a.sin()]);
        }
        return;
    }
    if !circular && h < l / 2.0 {
        for i in 0..=n {
            let a = PI - PI * i as f64 / n as f64;
            out.push([l / 2.0 + l / 2.0 * a.cos(), -sign * h * a.sin()]);
        }
        return;
    }
    let r = (l * l / 4.0 + h * h) / (2.0 * h);
    let cy = sign * (r - h);
    let a0 = (-cy).atan2(-l / 2.0);
    let sweep = sign * 4.0 * h.atan2(l / 2.0);
    for i in 0..=n {
        let a = a0 + sweep * i as f64 / n as f64;
        out.push([l / 2.0 + r * a.cos(), cy + r * a.sin()]);
    }
}

/// `sticknodesCurve`: the curve placed along a segment.
pub fn curve(shape: &Shape, reversed: bool, start: [f64; 2], angle: f64, length: f64, scale: f64, out: &mut Vec<[f64; 2]>) {
    let (s, c) = angle.sin_cos();
    let at = out.len();
    segment_curve(length, shape.sagitta * scale.abs() * if reversed { -1.0 } else { 1.0 }, shape.circular, out);
    for p in &mut out[at..] {
        *p = [start[0] + c * p[0] - s * p[1], start[1] + s * p[0] + c * p[1]];
    }
}

/// `sticknodesDrawables`: replace one shaped segment by its drawables.
pub fn expand(it: &Item, shape: &Shape, item_points: &[[f64; 2]], points: &mut Vec<[f64; 2]>, out: &mut Vec<Item>) {
    let n = shape;
    let scale = it.scale.abs();
    let l = if n.connector { n.draw_ratio.map(|r| it.length * r).unwrap_or(n.draw_length * scale) } else { it.length };
    let t = it.thickness;
    let (sn, c) = it.angle.sin_cos();
    let point = |mut x: f64, mut y: f64| -> [f64; 2] {
        if n.reversed {
            x = it.length - x;
            y = -y;
        }
        [it.start[0] + c * x - sn * y, it.start[1] + sn * x + c * y]
    };
    let start = point(0.0, 0.0);
    let end = point(l, 0.0);
    let mut base = it.clone();
    base.start = if n.reversed { end } else { start };
    base.end = if n.reversed { start } else { end };
    base.length = l;
    let push_points = |points: &mut Vec<[f64; 2]>, list: &[[f64; 2]]| -> (u32, u32) {
        let p0 = points.len() as u32;
        points.extend_from_slice(list);
        (p0, points.len() as u32)
    };
    let poly = |points: &mut Vec<[f64; 2]>, out: &mut Vec<Item>, list: &[[f64; 2]]| {
        let mut p = base.clone();
        p.kind = ItemKind::Poly;
        p.flags |= ITEM_SEG_BRUSH;
        p.points = push_points(points, list);
        out.push(p);
    };
    let circle = |out: &mut Vec<Item>, center: [f64; 2], r: f64, color: Option<[u8; 3]>, inner: f64| {
        let length = if inner != 0.0 { r + inner } else { 2.0 * r };
        let thickness = if inner != 0.0 { r - inner } else { 0.0 };
        let mut p = base.clone();
        p.kind = if inner != 0.0 { ItemKind::CircleClear } else { ItemKind::CircleFill };
        p.start = [center[0] - c * length / 2.0, center[1] - sn * length / 2.0];
        p.end = [center[0] + c * length / 2.0, center[1] + sn * length / 2.0];
        p.length = length;
        p.thickness = thickness;
        p.points = (0, 0);
        if let Some(rgb) = color {
            p.flags |= ITEM_SOLID;
            p.rgb = rgb;
            p.alpha = n.outline_alpha.unwrap_or(1.0);
        }
        out.push(p);
    };
    let oval = |cx: f64, rx: f64, ry: f64, half: bool, flipped: bool| -> Vec<[f64; 2]> {
        let count = if half { 65 } else { 64 };
        (0..count)
            .map(|i| {
                let a = if half { -PI / 2.0 + PI * i as f64 / 64.0 } else { PI * i as f64 / 32.0 };
                point(cx + if flipped { -1.0 } else { 1.0 } * rx * a.cos(), ry * a.sin())
            })
            .collect()
    };
    let curve_points = || -> Vec<[f64; 2]> {
        let is_curve = it.flags & ITEM_POLYLINE != 0;
        if it.bend.abs() > 1e-7 && !is_curve {
            let mut v = item_points.to_vec();
            if n.reversed {
                v.reverse();
            }
            v
        } else if n.sagitta != 0.0 {
            let mut v = Vec::new();
            curve(n, false, start, it.angle + if n.reversed { PI } else { 0.0 }, l, scale, &mut v);
            v
        } else {
            vec![start, end]
        }
    };
    match n.kind {
        Kind::RoundedSegment => {
            let mut line = base.clone();
            let pts = curve_points();
            line.flags |= ITEM_POLYLINE;
            line.points = push_points(points, &pts);
            out.push(line);
        }
        Kind::Segment | Kind::Trapezoid => {
            let pts = curve_points();
            let (mut ws, mut we) = (t, t);
            if n.kind == Kind::Trapezoid {
                let ratio = n.top_ratio;
                we = (t * ratio).abs();
                if ratio < 0.0 {
                    ws = n.thickness_start.unwrap_or(t).abs() * scale;
                    we = n.thickness_end.unwrap_or(t / 2.0).abs() * scale;
                }
            }
            let m = pts.len();
            // A straight trapezoid with a round end runs its sides tangent to the cap (StykNowdz).
            let smooth = if n.kind == Kind::Trapezoid && m == 2 { rounded_trapezoid(pts[0], pts[1], ws / 2.0, we / 2.0, n.rounded_start, n.rounded_end) } else { None };
            if let Some(corners) = smooth {
                poly(points, out, &corners);
            } else {
                let mut a = Vec::with_capacity(m * 2);
                let mut b = Vec::with_capacity(m);
                for i in 0..m {
                    let prev = pts[i.saturating_sub(1)];
                    let next = pts[(i + 1).min(m - 1)];
                    let d = (next[0] - prev[0]).hypot(next[1] - prev[1]);
                    let d = if d == 0.0 { 1.0 } else { d };
                    let r = (ws + (we - ws) * i as f64 / (m - 1).max(1) as f64) / 2.0;
                    let (dx, dy) = (-(next[1] - prev[1]) / d * r, (next[0] - prev[0]) / d * r);
                    a.push([pts[i][0] + dx, pts[i][1] + dy]);
                    b.push([pts[i][0] - dx, pts[i][1] - dy]);
                }
                b.reverse();
                a.extend(b);
                poly(points, out, &a);
            }
            // The caps sit on the ends of the body as drawn, curved or bent (StykNowdz).
            if n.rounded_start {
                circle(out, pts[0], ws / 2.0, None, 0.0);
            }
            if n.rounded_end {
                circle(out, pts[m - 1], we / 2.0, None, 0.0);
            }
        }
        Kind::Circle => {
            let r = (l + t) / 2.0;
            let inner = ((l - t) / 2.0).max(0.0);
            let mid = point(l / 2.0, 0.0);
            if n.half_arc {
                let list = oval(if n.upside_down { l + t / 2.0 } else { -t / 2.0 }, l + t, l + t, true, n.upside_down);
                poly(points, out, &list);
            } else if n.circle_outline && n.hollow {
                circle(out, mid, r, n.outline, inner);
            } else {
                circle(out, mid, r, if n.circle_outline { n.outline } else { None }, 0.0);
                if n.circle_outline && inner > 0.0 {
                    circle(out, mid, inner, None, 0.0);
                }
            }
        }
        Kind::Ellipse => {
            let cx = if n.half_arc { if n.upside_down { l } else { 0.0 } } else { l / 2.0 };
            let list = oval(cx, if n.half_arc { l } else { l / 2.0 }, t / 2.0, n.half_arc, n.upside_down && n.half_arc);
            poly(points, out, &list);
        }
        Kind::Triangle => {
            let dir = if n.right_direction > 0.0 { 1.0 } else if n.right_direction < 0.0 { -1.0 } else { 0.0 };
            let list: Vec<[f64; 2]> = [[0.0, -t / 2.0], [0.0, t / 2.0], [l, dir * t / 2.0]]
                .iter()
                .map(|&[x, y]| point(if n.upside_down { l - x } else { x }, y))
                .collect();
            poly(points, out, &list);
        }
        Kind::FilledCircle => circle(out, point(l / 2.0, 0.0), (l + t) / 2.0, None, 0.0),
        Kind::Polygon => {
            let count = (n.vertices as i64).clamp(3, 256) as usize;
            let r = (l + t) / 2.0;
            let list: Vec<[f64; 2]> = (0..count)
                .map(|i| {
                    let a = i as f64 * 2.0 * PI / count as f64;
                    point(l / 2.0 + r * a.cos(), r * a.sin())
                })
                .collect();
            poly(points, out, &list);
        }
    }
}

/// `roundedTrapezoid` (src/sticknodes/geometry.mjs): the four corners of a straight trapezoid from `a` to `b`, half-widths
/// `r0` and `r1`, whose sides run tangent to its round caps, so a cap blends into the body instead of leaving a notch. A
/// flat end keeps its square corners. `None` when neither end is round or a cap swallows the other end.
fn rounded_trapezoid(a: [f64; 2], b: [f64; 2], r0: f64, r1: f64, round_start: bool, round_end: bool) -> Option<[[f64; 2]; 4]> {
    let l = (b[0] - a[0]).hypot(b[1] - a[1]);
    if !(round_start || round_end) || !(l > 1e-9) {
        return None;
    }
    let (ua, ub) = if round_start && round_end {
        let s = (r1 - r0) / l;
        if !(s.abs() < 1.0) {
            return None;
        }
        let c = (1.0 - s * s).sqrt();
        ([-r0 * s, r0 * c], [l - r1 * s, r1 * c])
    } else if round_start {
        let d = l.hypot(r1);
        if !(d > r0) {
            return None;
        }
        let t = r1.atan2(l) + (r0 / d).acos();
        ([r0 * t.cos(), r0 * t.sin()], [l, r1])
    } else {
        let d = l.hypot(r0);
        if !(d > r1) {
            return None;
        }
        let t = r0.atan2(-l) - (r1 / d).acos();
        ([0.0, r0], [l + r1 * t.cos(), r1 * t.sin()])
    };
    let (ux, uy) = ((b[0] - a[0]) / l, (b[1] - a[1]) / l);
    let at = |[x, y]: [f64; 2]| [a[0] + ux * x - uy * y, a[1] + uy * x + ux * y];
    Some([at(ua), at(ub), at([ub[0], -ub[1]]), at([ua[0], -ua[1]])])
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geometry::{NO_CHAIN, NO_MESH, NO_TRANSITION};

    /// A horizontal segment from (100, 50), `length` long and `thickness` wide, unscaled.
    fn item(length: f64, thickness: f64) -> Item {
        Item {
            slot: 0, kind: ItemKind::CircleFill, index: 0, figure: 0, start: [100.0, 50.0], end: [100.0 + length, 50.0], angle: 0.0, bend: 0.0,
            length, thickness, rgb: [0, 0, 0], alpha: 1.0, opacity: 1.0, export_vfx: false, z: 0.0, points: (0, 0), color: 0,
            transition: NO_TRANSITION, scale: 1.0, image_text_flags: false, chain: NO_CHAIN, flags: 0, mesh: NO_MESH, faces: (0, 0), depth: (0, 0),
        }
    }
    fn shape(json: &str) -> Arc<Shape> {
        parse(&styk_doc::json::parse(json.as_bytes()).unwrap()).unwrap()
    }
    fn draw(it: &Item, shape: &Shape) -> (Vec<Item>, Vec<[f64; 2]>) {
        let (mut points, mut out) = (Vec::new(), Vec::new());
        expand(it, shape, &[it.start, it.end], &mut points, &mut out);
        (out, points)
    }
    fn near(a: f64, b: f64) -> bool {
        (a - b).abs() < 1e-9
    }

    #[test]
    fn a_legacy_filled_circle_is_a_solid_disc_as_wide_as_a_circle_not_a_pentagon() {
        let (out, _) = draw(&item(40.0, 10.0), &shape(r#"{"kind":"filled-circle"}"#));
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].kind, ItemKind::CircleFill);
        // A circle primitive spans its diameter from start to end, centred halfway along the segment.
        assert!(near(out[0].length, 50.0), "diameter {}", out[0].length);
        assert!(near((out[0].start[0] + out[0].end[0]) / 2.0, 120.0) && near(out[0].start[1], 50.0));
    }

    #[test]
    fn a_rounded_trapezoid_runs_its_sides_tangent_to_each_round_cap() {
        let it = item(60.0, 20.0);
        for (start, end, ws, we) in [(true, true, 20.0, 8.0), (true, false, 20.0, 8.0), (false, true, 6.0, 24.0), (true, true, 8.0, 24.0)] {
            let json = format!(r#"{{"kind":"trapezoid","trapezoid_top_thickness_ratio":-1,"trapezoid_thickness_start":{ws},"trapezoid_thickness_end":{we},"trapezoid_is_rounded_start":{start},"trapezoid_is_rounded_end":{end}}}"#);
            let (out, points) = draw(&it, &shape(&json));
            let body = out.iter().find(|i| i.kind == ItemKind::Poly).expect("a body");
            let corners = &points[body.points.0 as usize..body.points.1 as usize];
            assert_eq!(corners.len(), 4);
            let caps: Vec<_> = out.iter().filter(|i| i.kind == ItemKind::CircleFill).collect();
            assert_eq!(caps.len(), start as usize + end as usize);
            // Each upper side from corner 0 to corner 1 touches each round cap: its distance from the cap's centre is the cap's radius.
            let side = |p: [f64; 2], q: [f64; 2], c: [f64; 2]| ((q[0] - p[0]) * (p[1] - c[1]) - (p[0] - c[0]) * (q[1] - p[1])).abs() / (q[0] - p[0]).hypot(q[1] - p[1]);
            for cap in caps {
                let centre = [(cap.start[0] + cap.end[0]) / 2.0, (cap.start[1] + cap.end[1]) / 2.0];
                let r = cap.length / 2.0;
                assert!(near(side(corners[0], corners[1], centre), r), "{json}: upper side {} from a cap of {r}", side(corners[0], corners[1], centre));
                assert!(near(side(corners[3], corners[2], centre), r), "{json}: lower side");
            }
            // A flat end keeps its square corners, as wide as that end.
            if !end {
                assert!(near(corners[1][0], 160.0) && near(corners[1][1] - corners[2][1], we), "{json}: square end {:?}", (corners[1], corners[2]));
            }
        }
    }

    #[test]
    fn a_trapezoid_without_round_ends_keeps_its_square_corners() {
        let (out, points) = draw(&item(60.0, 20.0), &shape(r#"{"kind":"trapezoid","trapezoid_top_thickness_ratio":-1,"trapezoid_thickness_start":20,"trapezoid_thickness_end":8}"#));
        assert_eq!(out.len(), 1);
        let c = &points[out[0].points.0 as usize..out[0].points.1 as usize];
        assert_eq!(c, &[[100.0, 60.0], [160.0, 54.0], [160.0, 46.0], [100.0, 40.0]]);
    }

    #[test]
    fn a_curved_rounded_trapezoid_keeps_its_caps_on_the_ends_of_its_curve() {
        let it = item(60.0, 20.0);
        let s = shape(r#"{"kind":"trapezoid","sagitta":15,"trapezoid_top_thickness_ratio":-1,"trapezoid_thickness_start":20,"trapezoid_thickness_end":8,"trapezoid_is_rounded_start":true,"trapezoid_is_rounded_end":true}"#);
        let (out, _) = draw(&it, &s);
        let mut line = Vec::new();
        curve(&s, false, it.start, it.angle, it.length, 1.0, &mut line);
        let caps: Vec<_> = out.iter().filter(|i| i.kind == ItemKind::CircleFill).map(|c| [(c.start[0] + c.end[0]) / 2.0, (c.start[1] + c.end[1]) / 2.0]).collect();
        let (first, last) = (line[0], line[line.len() - 1]);
        assert_eq!(caps.len(), 2);
        assert!(near(caps[0][0], first[0]) && near(caps[0][1], first[1]), "start cap {:?} on {first:?}", caps[0]);
        assert!(near(caps[1][0], last[0]) && near(caps[1][1], last[1]), "end cap {:?} on {last:?}", caps[1]);
    }
}
