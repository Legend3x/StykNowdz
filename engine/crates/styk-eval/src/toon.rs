//! Toon tones (StykNowdz; docs/BLENDER-LITE.md "Toon look", docs/engine/spatial.md): the tones a toon mesh's faces
//! take and their colours. Lit faces keep their colour and shadowed ones take its shadow; on top of that a model can
//! have a deep shadow (the shadow of the shadow), a soft shadow edge (three steps between lit and shadow), a rim light
//! and a shine (lit colours brightened toward white near the outline and where the light glints), shadows painted on
//! (a lean toward lit or shadow per point), shadows cast by some parts onto the rest, and a light the pose keys.
//!
//! A face is cut along every line where its tone changes, each part a convex polygon drawn as a fan ([`BandCuts`]);
//! cuts on the mesh's edges are shared with the face beyond, so nothing cracks. What cast shadows leave in the light is
//! cast.rs's.

use crate::cast::{Ground, Mark, Print, CORNER};
use crate::recast::{Cut, EdgeCuts};
use crate::spatial::Faces;
use styk_doc::fast::FastMap;
use styk_doc::Value;

/// How far a rim light brightens a colour toward white (StykNowdz `RIM_LIFT`, src/toon-shading.mjs).
pub const RIM_LIFT: f64 = 0.45;
/// How far a shine brightens a colour toward white (StykNowdz `SHINE_LIFT`).
pub const SHINE_LIFT: f64 = 0.75;
/// A soft shadow edge's three steps: how far each is from the lit colour toward the shadow (StykNowdz `SOFT_STEPS`).
pub const SOFT_STEPS: [f64; 3] = [0.25, 0.5, 0.75];
/// How far a point's painted shadow (-1 always in shadow .. 1 always lit) moves its lightness.
pub const PAINT_REACH: f64 = 2.0;

/// `shadowColor` (src/toon-shading.mjs): a colour's toon shadow. With a shadow colour picked (`shade`, what white looks
/// like in shadow), the colour multiplied by it; otherwise for a strength 0..1, darker with blue kept a little more than
/// red and green, as painted anime shadows are.
pub fn shadow_color(rgb: [u8; 3], strength: f64, shade: Option<[u8; 3]>) -> [u8; 3] {
    if let Some(shade) = shade {
        // `Math.round(rgb * shade / 255)`, in that order.
        return std::array::from_fn(|k| (rgb[k] as f64 * shade[k] as f64 / 255.0 + 0.5).floor().clamp(0.0, 255.0) as u8);
    }
    let s = strength.clamp(0.0, 1.0);
    let keep = [1.0 - s, 1.0 - s * 0.92, 1.0 - s * 0.6];
    // `Math.round` of a non-negative value.
    std::array::from_fn(|k| (rgb[k] as f64 * keep[k] + 0.5).floor().clamp(0.0, 255.0) as u8)
}

/// A colour brightened toward white by `lift` (`Math.round(c + (255 - c) * lift)`).
fn lifted(rgb: [u8; 3], lift: f64) -> [u8; 3] {
    rgb.map(|c| (c as f64 + (255.0 - c as f64) * lift + 0.5).floor().clamp(0.0, 255.0) as u8)
}

/// `rimColor` (src/toon-shading.mjs): a colour under the rim light, brightened toward white by [`RIM_LIFT`].
pub fn rim_color(rgb: [u8; 3]) -> [u8; 3] {
    lifted(rgb, RIM_LIFT)
}

/// `shineColor` (src/toon-shading.mjs): a colour where the light glints, brightened toward white by [`SHINE_LIFT`].
pub fn shine_color(rgb: [u8; 3]) -> [u8; 3] {
    lifted(rgb, SHINE_LIFT)
}

/// `softColor` (src/toon-shading.mjs): a step `k` of the way from a colour to its shadow
/// (`Math.round(c + (s - c) * k)`).
pub fn soft_color(rgb: [u8; 3], shadow: [u8; 3], k: f64) -> [u8; 3] {
    std::array::from_fn(|i| (rgb[i] as f64 + (shadow[i] as f64 - rgb[i] as f64) * k + 0.5).floor().clamp(0.0, 255.0) as u8)
}

/// `toonLight` (src/toon-shading.mjs): the view-space light from a turn and a height in degrees (x right, y down,
/// z toward the viewer). A turn past half a circle comes round the other side.
pub fn light_of(turn: f64, height: f64) -> [f64; 3] {
    let turn = if turn.is_finite() { (turn + 180.0).rem_euclid(360.0) - 180.0 } else { 0.0 };
    let (a, h) = (turn.to_radians(), height.clamp(-89.0, 89.0).to_radians());
    [a.sin() * h.cos(), -h.sin(), a.cos() * h.cos()]
}

/// A light the pose keys (StykNowdz `lightControl`): a hidden bone whose stretch turns the light from the model's
/// (`turn` and `height`, degrees): at its rest length the model's light, each tenth of its length longer or shorter a
/// further 36° round to the right or left (a full turn at half or one and a half lengths).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct LightControl {
    pub index: usize,
    pub turn: f64,
    pub height: f64,
}

/// `toonPlan` (StykNowdz src/spatial-mesh.mjs): the light as a unit vector, the lit/shadow cut-off, the shadow
/// strength, the triangles drawn without shadows (`flat` groups, such as ink outlines), the shadow colour picked
/// (`shade`: what white looks like in shadow; none for the colour made from the strength), the deep shadow's cut-off
/// (`deep`, at or below `threshold`: past it a face takes the shadow of its shadow), the rim light's (`rim`, 0..1: a lit
/// face whose normal points toward the viewer by at most `rim` is brightened, [`RIM_LIFT`]), the shine's (`shine`: a
/// lit point of a `shiny` triangle whose normal turns toward halfway between the light and the viewer past it glints,
/// [`SHINE_LIFT`]), the soft edge's width (`soft`: lightness either side of the cut-off it spreads over), each point's
/// painted shadow (`paint`, -1..1), the triangles that cast shadows onto the rest (`casts`), a keyed light
/// (`control`), and each point's twin (`twin`: the point a back point of an open part stands for, its front's; empty
/// when there are none), so a face casts no shadow on its own back or its neighbours' backs.
#[derive(Clone, Debug, Default)]
pub struct ToonPlan {
    pub light: [f64; 3],
    pub threshold: f64,
    pub strength: f64,
    pub flat: Vec<bool>,
    pub shade: Option<[u8; 3]>,
    pub deep: Option<f64>,
    pub rim: Option<f64>,
    pub shine: Option<f64>,
    pub shiny: Vec<bool>,
    pub soft: Option<f64>,
    pub paint: Option<Vec<f64>>,
    pub casts: Vec<bool>,
    /// Triangles of ink outline shells (`shells`): never shaded, so they take no cast shadow either.
    pub shells: Vec<bool>,
    pub control: Option<LightControl>,
    pub twin: Vec<u32>,
}

/// The triangles of the mesh's groups named by number in `key` (`flat`, `shiny`, `casts`).
fn grouped(mesh: &Value, toon: &Value, key: &str, triangles: usize) -> Vec<bool> {
    let mut on = vec![false; triangles];
    let groups: Vec<Value> = mesh.get("groups").and_then(Value::elements).map(|g| g.into_iter().collect()).unwrap_or_default();
    for g in toon.get(key).and_then(Value::numbers).unwrap_or_default() {
        let Some(group) = groups.get(g as usize) else { continue };
        let start = group.get("start").and_then(Value::as_f64).unwrap_or(0.0) as usize;
        let count = group.get("count").and_then(Value::as_f64).unwrap_or(0.0) as usize;
        on[start.min(triangles)..(start + count).min(triangles)].fill(true);
    }
    on
}

/// The lightness cut-offs of a plan ([`ToonPlan::levels`]), read as a list: asked for at every point, so kept off the heap.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Levels {
    cuts: [f64; 4],
    count: usize,
}

impl std::ops::Deref for Levels {
    type Target = [f64];

    fn deref(&self) -> &[f64] {
        &self.cuts[..self.count]
    }
}

impl ToonPlan {
    /// Reads a mesh's `toon` (checked where the figure is loaded): `index_of` finds the light's control bone.
    pub(crate) fn compile(mesh: &Value, triangles: usize, vertices: usize, index_of: &dyn Fn(u32) -> Option<u32>) -> Option<ToonPlan> {
        let toon = mesh.get("toon")?;
        let light = toon.get("light")?.numbers()?;
        if light.len() != 3 {
            return None;
        }
        let len = styk_math::norm(&light);
        let shade = toon.get("shade").and_then(Value::numbers).filter(|c| c.len() == 3 && c.iter().all(|v| v.fract() == 0.0 && (0.0..=255.0).contains(v)));
        let threshold = toon.get("threshold").and_then(Value::as_f64)?;
        let deep = toon.get("deep").and_then(Value::as_f64).filter(|d| d.is_finite() && *d <= threshold);
        let rim = toon.get("rim").and_then(Value::as_f64).filter(|r| (0.0..=1.0).contains(r));
        let shine = toon.get("shine").and_then(Value::as_f64).filter(|s| (-1.0..=1.0).contains(s));
        let soft = toon.get("soft").and_then(Value::as_f64).filter(|w| *w > 0.0 && *w <= 1.0);
        let paint = toon.get("paint").and_then(Value::numbers).filter(|p| p.len() == vertices && p.iter().all(|v| (-1.0..=1.0).contains(v)) && p.iter().any(|&v| v != 0.0));
        let control = toon.get("lightControl").and_then(|c| {
            let index = index_of(c.get("bone")?.as_f64()? as u32)? as usize;
            let (turn, height) = (c.get("turn")?.as_f64()?, c.get("height")?.as_f64()?);
            (turn.is_finite() && height.is_finite()).then_some(LightControl { index, turn, height })
        });
        let casts = grouped(mesh, toon, "casts", triangles);
        let shells = grouped(mesh, toon, "shells", triangles);
        // Twin points: `[from, to, count]` runs (checked where the figure is loaded).
        let runs = toon.get("twins").and_then(Value::numbers).unwrap_or_default();
        let mut twin = Vec::new();
        if !runs.is_empty() && runs.len() % 3 == 0 {
            twin = (0..vertices as u32).collect();
            for r in runs.chunks(3) {
                let (from, to, count) = (r[0] as usize, r[1] as usize, r[2] as usize);
                if from + count <= vertices && to + count <= vertices {
                    for k in 0..count {
                        twin[from + k] = (to + k) as u32;
                    }
                }
            }
        }
        Some(ToonPlan {
            light: [light[0] / len, light[1] / len, light[2] / len],
            threshold,
            strength: toon.get("strength").and_then(Value::as_f64)?,
            flat: grouped(mesh, toon, "flat", triangles),
            shade: shade.map(|c| [c[0] as u8, c[1] as u8, c[2] as u8]),
            deep,
            rim,
            shiny: if shine.is_some() { grouped(mesh, toon, "shiny", triangles) } else { Vec::new() },
            shine,
            soft,
            paint,
            casts: if casts.iter().any(|&c| c) { casts } else { Vec::new() },
            shells: if shells.iter().any(|&c| c) { shells } else { Vec::new() },
            control,
            twin,
        })
    }

    /// The light now: the model's, or turned by its control bone's stretch (its posed length over its rest length).
    pub fn light_now(&self, stretch: impl Fn(usize) -> Option<f64>) -> [f64; 3] {
        match self.control {
            Some(control) => {
                let stretch = stretch(control.index).filter(|s| s.is_finite()).unwrap_or(1.0);
                light_of(control.turn + (stretch - 1.0) * 360.0, control.height)
            }
            None => self.light,
        }
    }

    /// The lightness cut-offs from lit down to shadow: the cut-off, or with a soft edge its four steps.
    pub fn levels(&self) -> Levels {
        match self.soft {
            Some(w) => Levels { cuts: [self.threshold + w / 2.0, self.threshold + w / 6.0, self.threshold - w / 6.0, self.threshold - w / 2.0], count: 4 },
            None => Levels { cuts: [self.threshold; 4], count: 1 },
        }
    }

    /// The deep shadow's cut-off, never inside a soft edge.
    pub fn deep_cut(&self) -> Option<f64> {
        self.deep.map(|d| d.min(*self.levels().last().unwrap()))
    }

    /// A colour's deep shadow: the shadow of its shadow.
    pub fn deep_color(&self, rgb: [u8; 3]) -> [u8; 3] {
        shadow_color(shadow_color(rgb, self.strength, self.shade), self.strength, self.shade)
    }

    /// The shadow number a textured face in shadow carries to the renderer (styk-draw `toon_shade`).
    pub fn shade_number(&self) -> f32 {
        self.shade.map_or(self.strength as f32, styk_draw::toon_shade_code)
    }

    /// The colour of tone `tone` for palette colour `rgb`.
    pub fn tone_color(&self, tone: Tone, rgb: [u8; 3]) -> [u8; 3] {
        match tone {
            Tone::Lit => rgb,
            Tone::Shadow => shadow_color(rgb, self.strength, self.shade),
            Tone::Deep => self.deep_color(rgb),
            Tone::Rim => rim_color(rgb),
            Tone::Shine => shine_color(rgb),
            Tone::Soft(k) => soft_color(rgb, shadow_color(rgb, self.strength, self.shade), SOFT_STEPS[k as usize]),
        }
    }

    /// The shadow number of a textured face in tone `tone` (styk-draw `toon_shade` / `toon_lift`): none lit, the
    /// shadow's, the rim and shine as lifts, the others as what white looks like in them.
    pub fn tone_number(&self, tone: Tone) -> f32 {
        match tone {
            Tone::Lit => 0.0,
            Tone::Shadow => self.shade_number(),
            Tone::Rim => styk_draw::toon_rim_code(RIM_LIFT as f32),
            Tone::Shine => styk_draw::toon_rim_code(SHINE_LIFT as f32),
            Tone::Deep | Tone::Soft(_) => styk_draw::toon_shade_code(self.tone_color(tone, [255, 255, 255])),
        }
    }

    /// The tones beyond lit and shadow this plan draws, in the order their colours follow the shadows'.
    pub fn extra_tones(&self) -> Vec<Tone> {
        let mut tones = Vec::new();
        if self.deep.is_some() {
            tones.push(Tone::Deep);
        }
        if self.rim.is_some() {
            tones.push(Tone::Rim);
        }
        if self.shine.is_some() {
            tones.push(Tone::Shine);
        }
        if self.soft.is_some() {
            tones.extend((0..3).map(Tone::Soft));
        }
        tones
    }
}

/// A tone of a toon face: its own colour, its shadow, or one of the plan's further tones.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Tone {
    Lit,
    Shadow,
    Deep,
    Rim,
    Shine,
    /// A soft shadow edge's step (0..3, toward the shadow).
    Soft(u8),
}

/// Where each tone's colours start in a toon mesh's colours: the palette's, then the shadows', then each further
/// tone's, as many as the palette's each.
#[derive(Clone, Debug, PartialEq)]
pub struct Tones {
    pub palette: u16,
    pub starts: Vec<(Tone, u16)>,
}

impl Tones {
    /// Adds every tone's colours after the palette's in `colors`.
    pub fn build(toon: &ToonPlan, colors: &mut Vec<[u8; 3]>) -> Tones {
        let palette = colors.len() as u16;
        let mut starts = Vec::new();
        for tone in std::iter::once(Tone::Shadow).chain(toon.extra_tones()) {
            starts.push((tone, colors.len() as u16));
            for i in 0..palette as usize {
                let color = toon.tone_color(tone, colors[i]);
                colors.push(color);
            }
        }
        Tones { palette, starts }
    }

    /// The colour index of palette colour `m` in tone `tone`.
    pub fn of(&self, tone: Tone, m: u16) -> u16 {
        if tone == Tone::Lit {
            return m;
        }
        self.starts.iter().find(|(t, _)| *t == tone).map_or(m, |&(_, at)| at + m)
    }

    /// Where a tone's colours start, if it has them.
    pub fn start(&self, tone: Tone) -> Option<u16> {
        self.starts.iter().find(|(t, _)| *t == tone).map(|&(_, at)| at)
    }
}

/// Each mesh point's distances past the toon lines this frame: its lightness (how much it faces the light, its painted
/// shadow added), and for a rim light and a shine how far past their cut-offs it is.
#[derive(Debug)]
pub(crate) struct Lightness {
    pub(crate) light: Vec<f64>,
    pub(crate) rim: Option<Vec<f64>>,
    pub(crate) shine: Option<Vec<f64>>,
}

impl Lightness {
    /// From each point's view-space normal (`normals`, three per point, any length) and the light now.
    pub(crate) fn of(toon: &ToonPlan, normals: &[f64], light: [f64; 3]) -> Lightness {
        let n = normals.len() / 3;
        let unit = |v: usize| {
            let (x, y, z) = (normals[v * 3], normals[v * 3 + 1], normals[v * 3 + 2]);
            let l = styk_math::norm(&[x, y, z]);
            (l > 0.0).then(|| [x / l, y / l, z / l])
        };
        let painted = |v: usize| toon.paint.as_ref().map_or(0.0, |p| p[v] * PAINT_REACH);
        let lightness = (0..n).map(|v| unit(v).map_or(1.0, |u| u[0] * light[0] + u[1] * light[1] + u[2] * light[2]) + painted(v)).collect();
        let rim = toon.rim.map(|rim| (0..n).map(|v| unit(v).map_or(-1.0, |u| rim - u[2].abs())).collect());
        // Halfway between the light and the viewer (+z).
        let half = {
            let h = [light[0], light[1], light[2] + 1.0];
            let l = styk_math::norm(&h);
            if l > 0.0 { [h[0] / l, h[1] / l, h[2] / l] } else { [0.0, 0.0, 1.0] }
        };
        let shine = toon.shine.map(|cut| (0..n).map(|v| unit(v).map_or(-1.0, |u| u[0] * half[0] + u[1] * half[1] + u[2] * half[2] - cut)).collect());
        Lightness { light: lightness, rim, shine }
    }

    /// The tone of a point with these values on a triangle that is `shiny` or not.
    pub(crate) fn tone(toon: &ToonPlan, light: f64, rim: Option<f64>, shine: Option<f64>, shiny: bool) -> Tone {
        let levels = toon.levels();
        let below = levels.iter().filter(|&&level| light < level).count();
        if below == 0 {
            if shiny && shine.is_some_and(|s| s >= 0.0) {
                return Tone::Shine;
            }
            if rim.is_some_and(|r| r >= 0.0) {
                return Tone::Rim;
            }
            return Tone::Lit;
        }
        if below < levels.len() {
            return Tone::Soft(below as u8 - 1);
        }
        if toon.deep_cut().is_some_and(|d| light < d) { Tone::Deep } else { Tone::Shadow }
    }
}

/// A point of a toon tone's part of a face: its vertex and its weights on the face's corners.
pub(crate) type BandPoint = (u32, [f64; 3]);

/// The lines a face is cut along, by key: lightness steps 0..4, then the deep shadow, the rim, the shine, the near plane
/// of a perspective view, then the edges of the shadow of each casting triangle, four each (cast.rs `Print`).
const KEY_DEEP: u32 = 4;
const KEY_RIM: u32 = 5;
const KEY_SHINE: u32 = 6;
pub(crate) const KEY_NEAR: u32 = 7;
pub(crate) const KEY_CAST: u32 = 16;
/// The most grid cells a face's cast-shadow lookup walks before it checks every caster instead.
const MAX_CELLS: u64 = 4096;
/// The most grid cells a casting triangle is listed in before every face weighs it instead.
const CASTER_CELLS: u64 = 1024;

/// Cutting one face into toon tones: the face's corners, and where cuts go.
pub(crate) struct BandCuts<'a> {
    pub(crate) faces: &'a mut Faces,
    pub(crate) cut_from: &'a mut FastMap<u32, (usize, usize, f64)>,
    pub(crate) inside: &'a mut FastMap<u32, [f64; 3]>,
    /// Cuts on the mesh's edges by edge and line: made once, so both faces of an edge share it.
    pub(crate) shared: &'a mut EdgeCuts,
    pub(crate) corners: [usize; 3],
    /// Where a point of the face with these weights on its corners shows through a perspective camera: x, y, its depth and
    /// its divisor (halfway along an edge is not halfway on screen). None without one, where the weights hold on screen too.
    pub(crate) place: Option<&'a dyn Fn([f64; 3]) -> [f64; 4]>,
}

impl BandCuts<'_> {
    /// A convex part of the face split along a line (`values`: its distance past the line at each corner of the face)
    /// into the part at or past it and the part short of it, each convex, in the face's winding.
    pub(crate) fn split(&mut self, polygon: &[BandPoint], values: [f64; 3], line: u32) -> (Vec<BandPoint>, Vec<BandPoint>) {
        let value = |p: &BandPoint| p.1[0] * values[0] + p.1[1] * values[1] + p.1[2] * values[2];
        let (mut past, mut short) = (Vec::with_capacity(polygon.len() + 1), Vec::with_capacity(polygon.len() + 1));
        for i in 0..polygon.len() {
            let (p, q) = (polygon[i], polygon[(i + 1) % polygon.len()]);
            let (vp, vq) = (value(&p), value(&q));
            if vp >= 0.0 {
                past.push(p);
            } else {
                short.push(p);
            }
            if (vp >= 0.0) != (vq >= 0.0) {
                let cut = self.cut(p, q, vp, vq, values, line);
                past.push(cut);
                short.push(cut);
            }
        }
        (past, short)
    }

    /// Where segment `p`–`q` crosses the line (its ends `vp`, `vq` from it). On one of the face's edges (both ends off
    /// the same corner) the cut is the edge's, shared with the face beyond; otherwise it is inside the face, its own.
    fn cut(&mut self, p: BandPoint, q: BandPoint, vp: f64, vq: f64, values: [f64; 3], line: u32) -> BandPoint {
        let corners = self.corners;
        if let Some(off) = (0..3).find(|&k| p.1[k] == 0.0 && q.1[k] == 0.0) {
            let (i, j) = ((off + 1) % 3, (off + 2) % 3);
            // The edge's ends in the mesh's order, so the face beyond finds the same cut.
            let (lo_k, hi_k) = if corners[i] < corners[j] { (i, j) } else { (j, i) };
            let (lo, hi) = (corners[lo_k], corners[hi_k]);
            let (at, s) = self.on_edge((lo, hi, line), || {
                let s = values[lo_k] / (values[lo_k] - values[hi_k]);
                let mut w = [0.0; 3];
                w[lo_k] = 1.0 - s;
                w[hi_k] = s;
                (w, s)
            });
            let mut w = [0.0; 3];
            w[lo_k] = 1.0 - s;
            w[hi_k] = s;
            return (at, w);
        }
        let t = vp / (vp - vq);
        let w: [f64; 3] = std::array::from_fn(|k| p.1[k] + (q.1[k] - p.1[k]) * t);
        let at = self.vertex(w);
        self.inside.insert(at, w);
        (at, w)
    }

    /// The cut on an edge of the mesh (its ends in the mesh's order, then the line): the one the face beyond made, or one here
    /// (`make`: its weights on this face's corners, and how far along the edge it is), with how far along it is.
    fn on_edge(&mut self, key: (usize, usize, u32), make: impl FnOnce() -> ([f64; 3], f64)) -> (u32, f64) {
        let (at, s) = self.shared.get(key).unwrap_or_else(|| {
            let (w, s) = make();
            let at = self.vertex(w);
            self.shared.insert(key, at, s);
            (at, s)
        });
        self.cut_from.insert(at, (key.0, key.1, s));
        (at, s)
    }

    /// A new vertex where these weights on the face's corners say, with its depth and perspective divisor.
    fn vertex(&mut self, w: [f64; 3]) -> u32 {
        let [x, y, d, q] = match self.place {
            Some(place) => place(w),
            None => {
                let faces = &*self.faces;
                let mix = |at: &dyn Fn(usize) -> f64| (0..3).map(|k| if w[k] == 0.0 { 0.0 } else { w[k] * at(self.corners[k]) }).sum::<f64>();
                [mix(&|v| faces.positions[v * 2] as f64), mix(&|v| faces.positions[v * 2 + 1] as f64), mix(&|v| faces.depth[v] as f64), mix(&|v| faces.divisor(v))]
            }
        };
        self.faces.vertex(x, y, d, q)
    }

    /// The vertices of a part cast.rs cut: the face's corners, the cuts on its edges (shared with the face beyond) and those
    /// inside it (`made`: this face's so far, by their weights, as the parts beside one another meet there).
    fn points(&mut self, part: &[Mark], made: &mut FastMap<[u64; 3], u32>) -> Vec<BandPoint> {
        part.iter()
            .map(|mark| {
                let w = mark.weights;
                if mark.line == CORNER {
                    let k = (0..3).find(|&k| w[k] == 1.0).unwrap_or(0);
                    return (self.corners[k] as u32, w);
                }
                if let Some(off) = (0..3).find(|&k| w[k] == 0.0) {
                    let (i, j) = ((off + 1) % 3, (off + 2) % 3);
                    let (lo, hi) = if self.corners[i] < self.corners[j] { (i, j) } else { (j, i) };
                    let key = (self.corners[lo], self.corners[hi], mark.line);
                    let (at, s) = self.on_edge(key, || (w, w[hi]));
                    let mut own = [0.0; 3];
                    own[lo] = 1.0 - s;
                    own[hi] = s;
                    return (at, own);
                }
                let at = *made.entry(w.map(f64::to_bits)).or_insert(u32::MAX);
                if at != u32::MAX {
                    return (at, w);
                }
                let at = self.vertex(w);
                made.insert(w.map(f64::to_bits), at);
                self.inside.insert(at, w);
                (at, w)
            })
            .collect()
    }

    /// `part` of the face (the whole of it, or what the near plane leaves) cut into its toon tones: first as the shadows cast on
    /// it cut it (`cut`, of the same part), then its lightness steps (and in its lit part the shine and the rim, in its shadow the
    /// deep shadow). `values` are the points' distances.
    /// `flat`: a part with Shadows off, evenly lit but for the shadows cast on it.
    pub(crate) fn tones(&mut self, part: &[Mark], toon: &ToonPlan, values: &Lightness, shiny: bool, flat: bool, cut: &Cut) -> Vec<(Vec<BandPoint>, Tone)> {
        let [a, b, c] = self.corners;
        let at = |v: &Vec<f64>, offset: f64| [v[a] - offset, v[b] - offset, v[c] - offset];
        let mut out = Vec::new();
        let mut made = FastMap::default();
        let (mut free, mut cast) = (Vec::new(), Vec::new());
        match cut {
            Cut::Free | Cut::Clipped => free.push(self.points(part, &mut made)),
            Cut::Covered => cast.push(self.points(part, &mut made)),
            Cut::Parts(parts) => parts.iter().for_each(|(part, lit)| {
                let points = self.points(part, &mut made);
                if lit { free.push(points) } else { cast.push(points) }
            }),
        }
        if flat {
            out.extend(free.into_iter().map(|piece| (piece, Tone::Lit)));
            out.extend(cast.into_iter().map(|piece| (piece, Tone::Shadow)));
            out.retain(|(polygon, _)| polygon.len() >= 3);
            return out;
        }
        let levels = toon.levels();
        let deep = toon.deep_cut();
        let mut shadowed = cast;
        for piece in free {
            let mut rest = piece;
            for (i, &level) in levels.iter().enumerate() {
                let (above, below) = self.split(&rest, at(&values.light, level), i as u32);
                if i == 0 {
                    self.lit(above, toon, values, shiny, &mut out);
                } else if above.len() >= 3 {
                    out.push((above, Tone::Soft(i as u8 - 1)));
                }
                rest = below;
                if rest.len() < 3 {
                    break;
                }
            }
            if rest.len() >= 3 {
                shadowed.push(rest);
            }
        }
        for piece in shadowed {
            match deep {
                Some(deep) => {
                    let (shallow, deepest) = self.split(&piece, at(&values.light, deep), KEY_DEEP);
                    out.push((shallow, Tone::Shadow));
                    out.push((deepest, Tone::Deep));
                }
                None => out.push((piece, Tone::Shadow)),
            }
        }
        out.retain(|(polygon, _)| polygon.len() >= 3);
        out
    }

    /// A lit part: where the light glints on a shiny face, then the rim, then plainly lit.
    fn lit(&mut self, part: Vec<BandPoint>, toon: &ToonPlan, values: &Lightness, shiny: bool, out: &mut Vec<(Vec<BandPoint>, Tone)>) {
        let [a, b, c] = self.corners;
        let mut part = part;
        if let Some(shine) = values.shine.as_ref().filter(|_| shiny && toon.shine.is_some()) {
            let (glint, rest) = self.split(&part, [shine[a], shine[b], shine[c]], KEY_SHINE);
            out.push((glint, Tone::Shine));
            part = rest;
        }
        if let Some(rim) = values.rim.as_ref() {
            let (rimmed, plain) = self.split(&part, [rim[a], rim[b], rim[c]], KEY_RIM);
            out.push((rimmed, Tone::Rim));
            part = plain;
        }
        out.push((part, Tone::Lit));
    }
}

/// The corners of a casting triangle of another model, which shares none with the mesh's faces.
pub(crate) const NO_CORNERS: [usize; 3] = [usize::MAX; 3];

/// A casting triangle: its key (the mesh's own triangle, or past those one of another model), its corners in the mesh ([`NO_CORNERS`]
/// for another model's), and where they are in the mesh's view space.
pub(crate) type Caster = (usize, [usize; 3], [[f64; 3]; 3]);

/// The casting triangles whose shadows may fall on a mesh this frame, and a grid of where they fall, looking along the
/// light.
#[derive(Debug)]
pub(crate) struct Casters {
    /// The casting triangle (its key: the mesh's own triangle, or past them another model's, [`Casters::among`]), its
    /// corners ([`NO_CORNERS`] for another model's), and where they are.
    tris: Vec<Caster>,
    /// The least and greatest of each across the light (two directions), and how far toward the light it reaches: the nearest to it
    /// first, as in `tris` and in each cell.
    boxes: Vec<[f64; 5]>,
    /// Across the light: two unit directions, and the grid's cells (`size` wide): those of cell `i` are `held[first[i]..first[i + 1]]`,
    /// row after row from the first cell of `filled`. A caster over more than [`CASTER_CELLS`] of them is in `wide` instead.
    across: [[f64; 3]; 2],
    size: f64,
    first: Vec<u32>,
    held: Vec<u32>,
    wide: Vec<u32>,
    /// The first and last cells that hold a caster, and how far toward the light the nearest of them reaches: a face
    /// beyond either is in no shadow, and one far bigger than the casters is looked up only where they are.
    filled: ((i64, i64), (i64, i64)),
    light: [f64; 3],
    reach: f64,
    /// Each point's twin (`ToonPlan::twin`), or empty.
    twin: Vec<u32>,
}

impl Casters {
    pub(crate) fn bytes(&self) -> usize {
        self.tris.len() * (size_of::<Caster>() + size_of::<[f64; 5]>()) + (self.first.len() + self.held.len() + self.wide.len() + self.twin.len()) * 4
    }

    /// The casters a mesh's own triangles are, from each point's view-space position (`points`, three per point) and the light now;
    /// none when nothing casts.
    #[cfg(test)]
    pub(crate) fn of(toon: &ToonPlan, indices: &[u32], points: &[f64], light: [f64; 3]) -> Option<Casters> {
        let at = |v: usize| [points[v * 3], points[v * 3 + 1], points[v * 3 + 2]];
        let own = (0..toon.casts.len()).filter(|&t| toon.casts[t]).map(|t| {
            let corners = [indices[t * 3] as usize, indices[t * 3 + 1] as usize, indices[t * 3 + 2] as usize];
            (t, corners, corners.map(at))
        });
        Self::among(own, &toon.twin, points, light)
    }

    /// Two directions across the light.
    fn across(light: [f64; 3]) -> [[f64; 3]; 2] {
        let cross = |p: [f64; 3], q: [f64; 3]| [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
        let helper = if light[1].abs() < 0.9 { [0.0, 1.0, 0.0] } else { [1.0, 0.0, 0.0] };
        let u = cross(light, helper);
        let l = styk_math::norm(&u);
        let u = [u[0] / l, u[1] / l, u[2] / l];
        [u, cross(light, u)]
    }

    /// The least and greatest of a mesh's points along both.
    fn span(points: &[f64], [u, w]: [[f64; 3]; 2]) -> [f64; 4] {
        let dot = |p: &[f64], q: [f64; 3]| p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
        let mut over = [f64::INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::NEG_INFINITY];
        for p in points.chunks_exact(3) {
            let (x, y) = (dot(p, u), dot(p, w));
            over = [over[0].min(x), over[1].max(x), over[2].min(y), over[3].max(y)];
        }
        over
    }

    /// The box of a casting triangle ([`Casters::boxes`]), when it casts some area and that may fall on a mesh that spans `over`.
    fn falls(p: [[f64; 3]; 3], light: [f64; 3], across: [[f64; 3]; 2], over: [f64; 4]) -> Option<[f64; 5]> {
        let sub = |p: [f64; 3], q: [f64; 3]| [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
        let dot = |p: [f64; 3], q: [f64; 3]| p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
        let (a, b) = (sub(p[1], p[0]), sub(p[2], p[0]));
        let normal = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
        let len = styk_math::norm(&normal);
        // Edge-on to the light it casts no area.
        if len.is_nan() || len <= 0.0 || dot(normal, light).abs() <= len * 1e-6 {
            return None;
        }
        // Only over the mesh itself: another model's casters may reach far past it, and a grid of all they cover would put
        // the whole mesh in a few cells.
        let b = Self::reach_of(p, across, light).0;
        (!(b[1] < over[0] || b[0] > over[1] || b[3] < over[2] || b[2] > over[3])).then_some(b)
    }

    /// Whether any of these triangles (as [`Casters::among`] takes them) may shade the mesh.
    pub(crate) fn any(mut casting: impl Iterator<Item = Caster>, points: &[f64], light: [f64; 3]) -> bool {
        let Some(first) = casting.next() else { return false };
        let across = Self::across(light);
        let over = Self::span(points, across);
        std::iter::once(first).chain(casting).any(|(_, _, p)| Self::falls(p, light, across, over).is_some())
    }

    /// Those of these casting triangles that may shade a mesh (its points in view space, three numbers each): each with its key
    /// (the mesh's own triangle, or past those one of another model, which falls on every face), its corners in the mesh
    /// ([`NO_CORNERS`] for another model's) and where they are in the mesh's view space. `twin` is the mesh's ([`ToonPlan::twin`]).
    pub(crate) fn among(casting: impl Iterator<Item = Caster>, twin: &[u32], points: &[f64], light: [f64; 3]) -> Option<Casters> {
        let mut casting = casting.peekable();
        casting.peek()?;
        let [u, w] = Self::across(light);
        let over = Self::span(points, [u, w]);
        let (mut tris, mut boxes): (Vec<Caster>, Vec<[f64; 5]>) = (Vec::new(), Vec::new());
        for caster in casting {
            if let Some(b) = Self::falls(caster.2, light, [u, w], over) {
                tris.push(caster);
                boxes.push(b);
            }
        }
        if tris.is_empty() {
            return None;
        }
        // Those nearest the light first, in every cell too, so a face stops at the first behind it (`on`).
        let mut order: Vec<u32> = (0..boxes.len() as u32).collect();
        order.sort_unstable_by(|&a, &b| boxes[b as usize][4].total_cmp(&boxes[a as usize][4]).then(a.cmp(&b)));
        let tris: Vec<_> = order.iter().map(|&i| tris[i as usize]).collect();
        let boxes: Vec<[f64; 5]> = order.iter().map(|&i| boxes[i as usize]).collect();
        // Cells as wide as most casters are: beside a few big ones (a plate, a coat) a model's thousands of small ones would
        // otherwise all share a handful of cells, and every face be weighed against all of them.
        let mut widths: Vec<f64> = boxes.iter().map(|b| (b[1] - b[0]).max(b[3] - b[2])).collect();
        let most = widths.len() * 3 / 4;
        let usual = *widths.select_nth_unstable_by(most, f64::total_cmp).1;
        let mut size = if usual > 0.0 && usual.is_finite() { usual } else { 1.0 };
        let all = boxes.iter().fold([f64::INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::NEG_INFINITY], |a, b| [a[0].min(b[0]), a[1].max(b[1]), a[2].min(b[2]), a[3].max(b[3])]);
        let all = [all[0].max(over[0]), all[1].min(over[1]), all[2].max(over[2]), all[3].min(over[3])];
        // And no more of them than a few a caster, so the grid costs what the casters do.
        let area = (all[1] - all[0]) * (all[3] - all[2]);
        if area.is_finite() {
            size = size.max((area / (boxes.len() * 4 + 64) as f64).sqrt());
        }
        let cell = |v: f64| (v / size).floor() as i64;
        let filled = ((cell(all[0]), cell(all[2])), (cell(all[1]), cell(all[3])));
        let extent = |b: &[f64; 5]| ((cell(b[0]).max(filled.0.0), cell(b[2]).max(filled.0.1)), (cell(b[1]).min(filled.1.0), cell(b[3]).min(filled.1.1)));
        let reach = boxes[0][4];
        let count = Self::cells_across(filled.0, filled.1);
        let (mut first, mut held, mut wide) = (Vec::new(), Vec::new(), Vec::new());
        if count > (boxes.len() as u64 * 16 + 4096) {
            // Casters too far apart for a grid (or without a place): each is weighed.
            wide.extend(0..boxes.len() as u32);
        } else {
            let across = (filled.1.0 - filled.0.0 + 1) as usize;
            let cells_of = |b: &[f64; 5]| {
                let (lo, hi) = extent(b);
                (lo.1..=hi.1).flat_map(move |y| (lo.0..=hi.0).map(move |x| (y - filled.0.1) as usize * across + (x - filled.0.0) as usize))
            };
            let is_wide = |b: &[f64; 5]| { let (lo, hi) = extent(b); Self::cells_across(lo, hi) > CASTER_CELLS };
            first = vec![0u32; count as usize + 1];
            for (i, b) in boxes.iter().enumerate() {
                if is_wide(b) {
                    wide.push(i as u32);
                } else {
                    cells_of(b).for_each(|c| first[c + 1] += 1);
                }
            }
            for c in 1..first.len() {
                first[c] += first[c - 1];
            }
            held = vec![0u32; first[count as usize] as usize];
            let mut next = first.clone();
            for (i, b) in boxes.iter().enumerate().filter(|(_, b)| !is_wide(b)) {
                cells_of(b).for_each(|c| {
                    held[next[c] as usize] = i as u32;
                    next[c] += 1;
                });
            }
        }
        Some(Casters { tris, boxes, across: [u, w], size, first, held, wide, filled, light, reach, twin: twin.to_vec() })
    }

    /// A triangle's box across the light with how far toward it it reaches, and how far it reaches at least.
    fn reach_of(p: [[f64; 3]; 3], [u, w]: [[f64; 3]; 2], light: [f64; 3]) -> ([f64; 5], f64) {
        let along = |d: [f64; 3]| {
            let v = p.map(|q| q[0] * d[0] + q[1] * d[1] + q[2] * d[2]);
            [v[0].min(v[1]).min(v[2]), v[0].max(v[1]).max(v[2])]
        };
        let (x, y, z) = (along(u), along(w), along(light));
        ([x[0], x[1], y[0], y[1], z[1]], z[0])
    }

    /// How many grid cells lie from `lo` to `hi` (saturating).
    fn cells_across(lo: (i64, i64), hi: (i64, i64)) -> u64 {
        let side = |a: i64, b: i64| (b as i128 - a as i128 + 1).clamp(0, u32::MAX as i128) as u64;
        side(lo.0, hi.0).saturating_mul(side(lo.1, hi.1))
    }

    /// The shadows that fall on triangle `t` (corners `corners`), or on its plane beside it: of each casting triangle over it
    /// across the light that shares no corner with it (a back point counting as its twin). `seen` is any list, taken over.
    pub(crate) fn on(&self, t: usize, corners: [usize; 3], points: &[f64], seen: &mut Vec<u32>) -> Vec<Print> {
        let at = |v: usize| [points[v * 3], points[v * 3 + 1], points[v * 3 + 2]];
        let p = corners.map(at);
        let ([left, right, low, high, _], least) = Self::reach_of(p, self.across, self.light);
        // Nearer the light than every caster, or beside them all: none falls here.
        if least > self.reach {
            return Vec::new();
        }
        let cell = |v: f64| (v / self.size).floor() as i64;
        let (first, last) = self.filled;
        let (lo, hi) = ((cell(left).max(first.0), cell(low).max(first.1)), (cell(right).min(last.0), cell(high).min(last.1)));
        if lo.0 > hi.0 || lo.1 > hi.1 {
            return Vec::new();
        }
        // Beside the face, or farther from the light than all of it, a caster shades none of it.
        let reaches = |&i: &u32| {
            let near = &self.boxes[i as usize];
            !(near[1] < left || near[0] > right || near[3] < low || near[2] > high || near[4] < least)
        };
        seen.clear();
        if Self::cells_across(lo, hi) > MAX_CELLS {
            // A face over far more cells than that: every caster, rather than walk the cells.
            seen.extend((0..self.tris.len() as u32).filter(reaches));
        } else {
            seen.extend(self.wide.iter().copied().filter(reaches));
            // One in several of the cells is taken in the first of them the face is in too.
            let cell_of = |i: &u32| { let b = &self.boxes[*i as usize]; (cell(b[0]).max(lo.0), cell(b[2]).max(lo.1)) };
            if !self.first.is_empty() {
                let across = (last.0 - first.0 + 1) as usize;
                for y in lo.1..=hi.1 {
                    for x in lo.0..=hi.0 {
                        let at = (y - first.1) as usize * across + (x - first.0) as usize;
                        seen.extend(self.held[self.first[at] as usize..self.first[at + 1] as usize].iter().copied().take_while(|&i| self.boxes[i as usize][4] >= least).filter(|i| reaches(i) && (lo == hi || cell_of(i) == (x, y))));
                    }
                }
            }
        }
        if seen.is_empty() {
            return Vec::new();
        }
        let Some(ground) = Ground::of(p, self.light) else { return Vec::new() };
        let mut out = Vec::new();
        let same = |v: usize| self.twin.get(v).map_or(v, |&w| w as usize);
        let own = corners.map(same);
        for &mut i in seen {
            let (caster, cast_corners, triangle) = &self.tris[i as usize];
            if *caster == t || (*cast_corners != NO_CORNERS && cast_corners.iter().any(|&c| own.contains(&same(c)))) {
                continue;
            }
            if let Some(print) = ground.print(*caster, *triangle) {
                // One that covers the face puts all of it in shadow, whatever the others do.
                if print.covers_face() {
                    return vec![print];
                }
                out.push(print);
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_shadow_that_reaches_a_face_is_found_however_big_the_face_and_none_is_looked_for_beyond_them() {
        let mut seed = 0x9e37_79b9_7f4a_7c15u64;
        let mut random = move |size: f64| {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            (seed % 1_000_003) as f64 / 1_000_003.0 * 2.0 * size - size
        };
        // Sixty small casters about the origin, and faces from their size to a thousand times it, near and far.
        let mut small = |size: f64| -> [[f64; 3]; 3] {
            let at = [random(40.0), random(40.0), random(40.0)];
            std::array::from_fn(|_| std::array::from_fn(|k| at[k] + random(size)))
        };
        let foreign: Vec<[[f64; 3]; 3]> = (0..60).map(|_| small(6.0)).collect();
        let light = [0.36, 0.48, 0.8];
        let mut shaded = 0;
        for k in 0..400 {
            let points = small([6.0, 60.0, 600.0, 6000.0][k % 4]).concat();
            // Those whose shadow falls beside the whole mesh are left out; with all of them there, there are none to look for.
            let casters = Casters::among(foreign.iter().enumerate().map(|(i, p)| (1 + i, NO_CORNERS, *p)), &[], &points, light);
            let found = casters.map(|casters| casters.on(0, [0, 1, 2], &points, &mut Vec::new())).unwrap_or_default();
            // One that covers the face stands for them all.
            let covered = found.len() == 1 && found[0].covers_face();
            for i in 0..=12 {
                for j in 0..=12 - i {
                    let (u, v) = (f64::from(i) / 12.0, f64::from(j) / 12.0);
                    let p: [f64; 3] = std::array::from_fn(|k| points[k] * (1.0 - u - v) + points[3 + k] * u + points[6 + k] * v);
                    for (i, triangle) in foreign.iter().enumerate() {
                        // Clearly on the point's way to the light.
                        if crate::cast::covers(*triangle, p, light) > 1e-6 {
                            shaded += 1;
                            assert!(covered || found.iter().any(|print| print.caster == 1 + i), "face {k}: the shadow of caster {i} falls on it");
                        }
                    }
                }
            }
        }
        assert!(shaded > 100, "the faces take shadows: {shaded}");
        // A face beside them all, and one nearer the light than all of them.
        for away in [[4000.0, -3000.0, 0.0], [360.0, 480.0, 800.0]] {
            let points: Vec<f64> = [[0.0, 0.0, 0.0], [900.0, 0.0, 0.0], [0.0, 900.0, 0.0]].iter().flat_map(|p| [p[0] + away[0], p[1] + away[1], p[2] + away[2]]).collect();
            let casters = Casters::among(foreign.iter().enumerate().map(|(i, p)| (1 + i, NO_CORNERS, *p)), &[], &points, light);
            assert!(casters.is_none_or(|casters| casters.on(0, [0, 1, 2], &points, &mut Vec::new()).is_empty()));
        }
    }

    #[test]
    fn a_keyed_light_turns_with_its_control_bones_stretch() {
        let toon = ToonPlan { light: light_of(-60.0, 30.0), control: Some(LightControl { index: 4, turn: -60.0, height: 30.0 }), ..Default::default() };
        let near = |p: [f64; 3], q: [f64; 3]| (0..3).all(|k| (p[k] - q[k]).abs() < 1e-12);
        assert!(near(toon.light_now(|_| Some(1.0)), light_of(-60.0, 30.0)), "at rest, the model's light");
        assert!(near(toon.light_now(|_| Some(1.25)), light_of(30.0, 30.0)), "a quarter longer: a quarter turn right");
        assert!(near(toon.light_now(|_| Some(0.75)), light_of(-150.0, 30.0)));
        assert!(near(toon.light_now(|i| (i == 4).then_some(1.5)), light_of(120.0, 30.0)), "past half a circle it comes round");
        assert!(near(toon.light_now(|_| None), light_of(-60.0, 30.0)));
        assert!(near(light_of(200.0, 0.0), light_of(-160.0, 0.0)));
        let plain = ToonPlan { light: [0.0, 0.0, 1.0], ..Default::default() };
        assert_eq!(plain.light_now(|_| Some(2.0)), [0.0, 0.0, 1.0], "no control: the model's light");
    }

    #[test]
    fn each_tone_has_its_colours_after_the_shadows_and_its_number_for_textures() {
        let toon = ToonPlan { strength: 0.35, deep: Some(-0.5), rim: Some(0.3), shine: Some(0.9), soft: Some(0.3), ..Default::default() };
        let mut colors = vec![[200, 100, 50], [10, 20, 30]];
        let tones = Tones::build(&toon, &mut colors);
        assert_eq!(tones.palette, 2);
        let order = [Tone::Shadow, Tone::Deep, Tone::Rim, Tone::Shine, Tone::Soft(0), Tone::Soft(1), Tone::Soft(2)];
        assert_eq!(tones.starts, order.iter().enumerate().map(|(i, &t)| (t, 2 + i as u16 * 2)).collect::<Vec<_>>());
        assert_eq!(colors.len(), 16);
        let base = [200, 100, 50];
        let shadow = shadow_color(base, 0.35, None);
        assert_eq!(colors[tones.of(Tone::Shine, 0) as usize], shine_color(base));
        assert_eq!(shine_color(base), [241, 216, 204], "75% of the way to white");
        assert_eq!(colors[tones.of(Tone::Soft(1), 0) as usize], soft_color(base, shadow, 0.5));
        assert_eq!(soft_color(base, shadow, 0.5), [165, 84, 45]);
        assert_eq!(tones.of(Tone::Lit, 1), 1);
        assert_eq!(toon.tone_number(Tone::Lit), 0.0);
        assert_eq!(toon.tone_number(Tone::Shine), styk_draw::toon_rim_code(0.75));
        assert_eq!(styk_draw::toon_shade(toon.tone_number(Tone::Soft(2))), toon.tone_color(Tone::Soft(2), [255; 3]).map(|c| c as f32 / 255.0));
        // The soft edge's steps around the cut-off, the deep shadow kept below them.
        let levels = toon.levels();
        assert_eq!(levels.len(), 4);
        assert!(levels.iter().zip([0.15, 0.05, -0.05, -0.15]).all(|(a, b)| (a - b).abs() < 1e-12), "{levels:?}");
        let shallow = ToonPlan { deep: Some(-0.1), ..toon.clone() };
        assert_eq!(shallow.deep_cut(), Some(-0.15));
        let tone = |light: f64| Lightness::tone(&toon, light, Some(-1.0), Some(-1.0), false);
        assert_eq!([0.2, 0.1, 0.0, -0.1, -0.3, -0.6].map(tone), [Tone::Lit, Tone::Soft(0), Tone::Soft(1), Tone::Soft(2), Tone::Shadow, Tone::Deep]);
        assert_eq!(Lightness::tone(&toon, 0.5, Some(0.1), Some(0.1), true), Tone::Shine, "a glint before the rim");
        assert_eq!(Lightness::tone(&toon, 0.5, Some(0.1), Some(0.1), false), Tone::Rim, "only shiny faces glint");
        assert_eq!(Lightness::tone(&toon, -0.3, Some(0.1), Some(0.1), true), Tone::Shadow, "neither in shadow");
    }

    #[test]
    fn painted_shadow_leans_a_point_lit_or_into_shadow() {
        let toon = ToonPlan { threshold: 0.0, paint: Some(vec![1.0, -1.0, 0.0]), ..Default::default() };
        // All three face the light square on (lightness 1) or side on (0).
        let values = Lightness::of(&toon, &[0.0, 0.0, 1.0, 0.0, 0.0, 1.0, 1.0, 0.0, 0.0], [0.0, 0.0, 1.0]);
        assert_eq!(values.light, vec![3.0, -1.0, 0.0]);
        assert_eq!(Lightness::tone(&toon, values.light[1], None, None, false), Tone::Shadow, "painted into shadow facing the light");
        let turned = Lightness::of(&toon, &[0.0, 0.0, -1.0, 0.0, 0.0, -1.0, 0.0, 0.0, -1.0], [0.0, 0.0, 1.0]);
        assert_eq!(Lightness::tone(&toon, turned.light[0], None, None, false), Tone::Lit, "painted lit facing away");
    }
}
