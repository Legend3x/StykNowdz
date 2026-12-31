//! What an effect around a figure asks of the figure itself (StykNowdz, docs/engine/vfx.md, "Around a 3D model"): a place of
//! its own among the 3D models that share its layer's depth, so an aura burns behind it and in front of what is behind it;
//! and the aura's colour on it ([`tint`]).

use styk_draw::{wash, F_TEXTURE};

use super::*;
use crate::spatial::MeshPlan;
use crate::vfx::generated::batch::Dye;
use crate::vfx::generated::fire::{self, HairColor};
use crate::vfx::generated::flame::{self, Part};
use crate::vfx::generated::{particle, Batch, Draw};
use crate::vfx::generated::layers::Placement;
use crate::vfx::registry::FireStyle;

/// What the generated effects of a frame ask of the object in `slot`.
#[derive(Clone, Debug, PartialEq)]
pub(super) struct Lit {
    pub slot: u32,
    /// Effects are drawn right behind it or right in front of it.
    pub around: bool,
    /// The colour an aura throws on it, and how much.
    pub tint: Option<([f32; 3], f32)>,
    /// The shade its aura dims the scene with, and how much: on what is in front of the figure as well.
    pub shade: Option<([f32; 3], f32)>,
    /// Its hair burns (the part an effect names, `Fire::hair_part`): the rest of it is drawn again over that fire.
    pub veil: Option<u32>,
    /// What of its own colours a fire turns.
    pub dye: Option<Dye>,
    /// The smears that tear its finished drawing, their places the stage's.
    pub smears: Vec<Arc<Effect>>,
    /// An image of it is drawn right behind it.
    pub echoed: bool,
}

impl Lit {
    /// A figure's image, with the smear it melts by.
    pub(super) fn echo(slot: u32, smear: Option<Arc<Effect>>) -> Lit {
        Lit { slot, around: false, tint: None, shade: None, veil: None, dye: None, smears: smear.into_iter().collect(), echoed: false }
    }

    /// Its ink outline is left out: it moves too fast for one.
    pub(super) fn bare(&self) -> bool {
        self.smears.iter().any(|s| s.params.motion().is_some_and(|sheet| sheet.bare))
    }

    /// Its smears for a drawing whose own box is at `from` and drawn at `scale`.
    pub(super) fn smears_at(&self, from: [f64; 2], scale: f64) -> Vec<Arc<Effect>> {
        self.smears.iter().map(|effect| {
            let mut effect = Effect::clone(effect);
            if let crate::vfx::Params::Smear(p) = &mut effect.params {
                p.motion = p.motion.as_ref().map(|sheet| Arc::new(sheet.placed(from, scale)));
            }
            Arc::new(effect)
        }).collect()
    }

    /// The four rows that turn the colours of a face showing the texture its 2D face is painted on (`None`) or of the
    /// drawing `image` of that face, as [`styk_draw::dye`] reads them.
    pub(super) fn dye_rows(&self, assets: &Assets, plan: &MeshPlan, image: Option<u32>) -> Option<[[f32; 4]; 4]> {
        let (dye, face) = (self.dye?, plan.face.as_deref()?);
        let eye = |test: &dyn Fn(&crate::face::FeatureDrawing) -> bool| face.features.iter().zip(&face.drawn).any(|(f, d)| f.kind == "eye" && test(d));
        let what = match image {
            Some(image) if eye(&|d| d.pupil.is_some_and(|p| p.0 == image)) => 1.0,
            Some(image) if eye(&|d| d.states.iter().any(|s| s.contains(&image))) => 2.0,
            _ => 0.0,
        };
        let (color, amount) = if what > 0.0 { dye.eyes } else { dye.hair };
        if amount <= 0.0 {
            return None;
        }
        let (key, rect) = match (what > 0.0).then_some(HairColor::Flat([0; 3])).or_else(|| fire::hair_color(plan, dye.hair_part))? {
            HairColor::Flat(c) => { let [r, g, b] = c.map(|v| f32::from(v) / 255.0); ([r, g, b, what], [0.0; 4]) }
            HairColor::Picture(image, [u, v]) => { let entry = assets.image(image).filter(|e| e.valid)?; ([u, v, entry.layer as f32, 3.0], entry.uv()) }
        };
        let [r, g, b] = color.map(|v| v as f32);
        Some([[r, g, b, 4.0 + amount.min(1.0) as f32], key, [0.0; 4], rect])
    }
}

/// The hair that draw `d` burns, when it is the fire before its figure.
pub(super) fn veil(batch: &Batch, d: &Draw) -> Option<u32> {
    batch.spec(d).fire.as_ref().filter(|f| f.front && f.form == FireStyle::Hair && d.fire.is_some() && d.placement == Placement::Front).map(|f| f.hair_part)
}

/// What `batch` asks of the objects of `scene`.
pub(super) fn lit(scene: &Scene, batch: Option<&Batch>) -> Vec<Lit> {
    let Some(batch) = batch else { return Vec::new() };
    let mut out: Vec<Lit> = Vec::new();
    let mut entry = |uid: u32| -> Option<usize> {
        let slot = scene.objects.iter().position(|o| o.uid == uid && o.resolved)? as u32;
        Some(out.iter().position(|l| l.slot == slot).unwrap_or_else(|| {
            out.push(Lit { slot, around: false, tint: None, shade: None, veil: None, dye: None, smears: Vec::new(), echoed: false });
            out.len() - 1
        }))
    };
    let around: Vec<usize> = batch.draws.iter().filter(|d| !d.scene).filter_map(|d| entry(d.uid?)).collect();
    let veils: Vec<(usize, u32)> = batch.draws.iter().filter_map(|d| Some((entry(d.uid?)?, veil(batch, d)?))).collect();
    let dyes: Vec<(usize, Dye)> = batch.dyes.iter().filter_map(|d| Some((entry(d.uid)?, *d))).collect();
    let smears: Vec<(usize, Arc<Effect>)> = batch.smears.iter().filter_map(|s| Some((entry(s.uid)?, s.effect.clone()))).collect();
    let echoed: Vec<usize> = batch.echoes.iter().filter_map(|e| entry(e.uid)).collect();
    let tints: Vec<(usize, [f32; 3], f32)> = batch.tints.iter().filter_map(|t| Some((entry(t.uid)?, t.color.map(|v| v as f32), t.amount as f32))).collect();
    let shades: Vec<(usize, [f32; 3], f32)> = batch
        .draws
        .iter()
        .filter(|d| batch.spec(d).flame.is_some_and(|f| matches!(f.part, Part::Dark | Part::Flash)))
        .filter_map(|d| Some((entry(d.uid?)?, particle::color_at(batch.spec(d), 0.0).0.map(|v| v as f32), flame::sheet(batch, d)?.opacity as f32)))
        .collect();
    // Every object, for an impact frame.
    let inked = ink(Some(batch));
    let all: Vec<usize> = if inked.is_some() { scene.objects.iter().filter(|o| o.resolved).filter_map(|o| entry(o.uid)).collect() } else { Vec::new() };
    for i in around {
        out[i].around = true;
    }
    for (i, dye) in dyes {
        out[i].dye = Some(dye);
    }
    for i in echoed {
        out[i].echoed = true;
    }
    for (i, smear) in smears {
        out[i].smears.push(smear);
    }
    for (i, part) in veils {
        out[i].veil = Some(part);
    }
    for (i, color, amount) in shades {
        out[i].shade = Some((color, amount));
    }
    for (i, color, amount) in tints {
        out[i].tint = Some((color, amount));
    }
    // An impact frame is all of the scene in ink.
    if let Some((color, amount)) = inked {
        for i in all {
            out[i].tint = Some((color, amount));
        }
    }
    out
}

/// The ink a frame of `batch` is drawn in when it is an impact frame: its edge's colour and the amount [`tint`] takes for it.
pub(super) fn ink(batch: Option<&Batch>) -> Option<([f32; 3], f32)> {
    let ink = batch?.ink?;
    Some((ink.color.map(|v| v as f32), if ink.negative { 3.0 } else { 2.0 }))
}

/// A turn of a 3D scene drawn in several, so that effects can be drawn between its models ([`turns`]).
#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) enum Turn {
    /// Every model without effects around it.
    Rest,
    /// The model in this slot, and what of the others is nearer than its middle: its effects stand there, so the ground it
    /// stands on is behind them up to its feet.
    Model(u32),
}

/// The turns a run of 3D models on one layer (`items`) is drawn in when effects are around some of them, farthest first:
/// the others whole, then each of those with what of the rest is nearer than its middle. Empty when there are none: one run.
pub(super) fn turns(scene: &Scene, items: &[Item], lit: &[Lit]) -> Vec<Turn> {
    let mut models: Vec<(f64, u32)> = Vec::new();
    for it in items {
        if models.iter().any(|&(_, slot)| slot == it.slot) || !lit.iter().any(|l| l.around && l.slot == it.slot) {
            continue;
        }
        if let Some((mesh, depth)) = scene.mesh_of(it).and_then(|m| Some((m, m.scene?))) {
            models.push((depth.of(mesh.z_min) + depth.of(mesh.z_max), it.slot));
        }
    }
    if models.is_empty() {
        return Vec::new();
    }
    models.sort_by(|a, b| a.0.total_cmp(&b.0));
    std::iter::once(Turn::Rest).chain(models.into_iter().map(|(_, slot)| Turn::Model(slot))).collect()
}

/// A corner of a depth-tested face: where it is, its depth, its texture coordinates over its divisor, and one over that.
type Corner = [f32; 6];

/// The tint every object of the scene has alike: an impact frame's ink.
pub(super) fn whole(lit: &[Lit]) -> Option<([f32; 3], f32)> {
    lit.iter().find_map(|l| l.tint.filter(|t| t.1 >= 2.0))
}

/// Keeps of a depth run (`out`, its faces from `marks`: each model's slot and where its faces begin) what `turn` draws.
pub(super) fn take_turn(out: &mut Out, marks: &[(u32, usize)], turn: Turn, lit: &[Lit]) {
    let first = marks.first().map_or(out.prims.len(), |m| m.1);
    let mut kept: Vec<Prim> = out.prims[..first].to_vec();
    let spans = marks.iter().enumerate().map(|(i, &(slot, from))| (slot, from..marks.get(i + 1).map_or(out.prims.len(), |m| m.1)));
    match turn {
        Turn::Rest => {
            for (_, span) in spans.filter(|(slot, _)| !lit.iter().any(|l| l.around && l.slot == *slot)) {
                kept.extend_from_slice(&out.prims[span]);
            }
            if let Some((color, amount)) = whole(lit) {
                tint(&mut kept[first..], &mut out.paints, color, amount);
            }
        }
        Turn::Model(own) => {
            let (sum, count) = spans.clone().filter(|(slot, _)| *slot == own).flat_map(|(_, span)| &out.prims[span]).fold((0.0f64, 0.0f64), |(sum, n), p| (sum + f64::from(p.b[2] + p.b[3] + p.c[0]), n + 3.0));
            let middle = (sum / count.max(1.0)) as f32;
            let mut rows: Vec<[f32; 4]> = Vec::new();
            let base = out.paints.len();
            for (_, span) in spans.clone().filter(|(slot, _)| *slot != own) {
                for p in &out.prims[span] {
                    nearer(p, middle, &out.paints, base, &mut rows, &mut kept);
                }
            }
            // What is in front of it is dimmed with the scene, not lit up.
            if let Some((color, amount)) = whole(lit).or(lit.iter().find(|l| l.slot == own).and_then(|l| l.shade).map(|(color, amount)| (color, -amount))) {
                out.paints.append(&mut rows);
                tint(&mut kept[first..], &mut out.paints, color, amount);
            }
            let own_faces = kept.len();
            for (_, span) in spans.filter(|(slot, _)| *slot == own) {
                kept.extend_from_slice(&out.prims[span]);
            }
            out.paints.extend(rows);
            // The colour an aura throws on it, on its own faces alone.
            if let Some((color, amount)) = lit.iter().find(|l| l.slot == own).and_then(|l| l.tint) {
                tint(&mut kept[own_faces..], &mut out.paints, color, amount);
            }
        }
    }
    out.prims = kept;
    out.bounds = [f32::INFINITY, f32::INFINITY, f32::NEG_INFINITY, f32::NEG_INFINITY];
    for p in &out.prims[first..] {
        let b = &mut out.bounds;
        for [x, y] in [[p.a[0], p.a[1]], [p.a[2], p.a[3]], [p.b[0], p.b[1]]] {
            *b = [b[0].min(x), b[1].min(y), b[2].max(x), b[3].max(y)];
        }
    }
}

/// The part of face `p` at depth `z` or nearer, as faces added to `kept`. Its new texture rows go to `rows`, which follow
/// the `base` rows of `paints`.
fn nearer(p: &Prim, z: f32, paints: &[[f32; 4]], base: usize, rows: &mut Vec<[f32; 4]>, kept: &mut Vec<Prim>) {
    let depths = [p.b[2], p.b[3], p.c[0]];
    if depths.iter().all(|&d| d >= z) {
        kept.push(*p);
        return;
    }
    if depths.iter().all(|&d| d < z) {
        return;
    }
    let row = (p.kind & F_TEXTURE != 0).then(|| p.c[3].to_bits() as usize);
    let texture = row.and_then(|at| paints.get(at..at + 3));
    let points = [[p.a[0], p.a[1]], [p.a[2], p.a[3]], [p.b[0], p.b[1]]];
    let corner = |i: usize| -> Corner {
        let (u, v, w) = texture.map_or((0.0, 0.0, 1.0), |t| [(t[0][0], t[0][1], t[1][2]), (t[0][2], t[0][3], t[1][3]), (t[1][0], t[1][1], t[2][0])][i]);
        [points[i][0], points[i][1], depths[i], u / w, v / w, 1.0 / w]
    };
    // Cut along the depth: corners nearer stay, and each edge that crosses it gains one there.
    let mut cut: Vec<Corner> = Vec::with_capacity(4);
    for i in 0..3 {
        let (a, b) = (corner(i), corner((i + 1) % 3));
        if a[2] >= z {
            cut.push(a);
        }
        if (a[2] >= z) != (b[2] >= z) {
            let f = (z - a[2]) / (b[2] - a[2]);
            cut.push(std::array::from_fn(|k| a[k] + (b[k] - a[k]) * f));
        }
    }
    for k in 1..cut.len().saturating_sub(1) {
        let [a, b, c] = [cut[0], cut[k], cut[k + 1]];
        let mut face = Prim { a: [a[0], a[1], b[0], b[1]], b: [c[0], c[1], a[2], b[2]], c: [c[2], p.c[1], p.c[2], p.c[3]], ..*p };
        if let Some(at) = row {
            let w = [a, b, c].map(|v| 1.0 / v[5]);
            let uv = [a, b, c].map(|v| [v[3] / v[5], v[4] / v[5]]);
            // The rows after the corners' are the picture's, as many as this face's mode has (styk-draw `F_TEXTURE`).
            let decal = paints[at + 2][3] == 1.0;
            face.c[3] = f32::from_bits((base + rows.len()) as u32);
            rows.push([uv[0][0], uv[0][1], uv[1][0], uv[1][1]]);
            rows.push([uv[2][0], uv[2][1], w[0], w[1]]);
            rows.push([w[2], paints[at + 2][1], paints[at + 2][2], paints[at + 2][3]]);
            rows.extend_from_slice(&paints[at + 3..at + if decal { 8 } else { 4 }]);
        }
        kept.push(face);
    }
}

/// Throws an aura's colour on `prims`, whose rows are `paints`: their colours move toward the aura's, light for light, by
/// `amount` (styk-draw `wash`; below 0 it is shaded instead, and 2 or more is an impact frame's ink). Pictures other than a 3D model's are left as they are.
pub(super) fn tint(prims: &mut [Prim], paints: &mut Vec<[f32; 4]>, color: [f32; 3], amount: f32) {
    let light = [color[0], color[1], color[2], if amount >= 2.0 { amount } else { amount.clamp(-1.0, 1.0) }];
    if light[3] == 0.0 {
        return;
    }
    let row = paints.len() as u32;
    let mut painted = HashSet::new();
    for p in prims {
        if p.kind & 255 == K_TRI && p.kind & F_TEXTURE != 0 {
            // A pictured face takes it as it is drawn, after its own colours have turned (styk-draw `dye`); in ink it has none.
            if p.kind & F_TINT != 0 && amount < 2.0 && let Some(own) = paints.get_mut(p.paint as usize + 2) {
                *own = light;
                continue;
            }
            p.kind |= F_TINT;
            p.paint = row;
            continue;
        }
        // A picture has no edges to find: in an impact frame one behind everything is blank paper, and any other a silhouette.
        if amount >= 2.0 && matches!(p.kind & 255, K_BG_IMAGE | K_IMAGE) {
            let (paper, ink) = if amount >= 3.0 { ([4, 4, 4], [255, 255, 255]) } else { ([255, 255, 255], [4, 4, 4]) };
            if p.kind & 255 == K_BG_IMAGE {
                *p = prim(K_FILL_VIEW, rgba8(paper, 1.0), NO_PAINT, [0.0; 4], [0.0; 4], [0.0; 4]);
            } else {
                p.kind |= F_TINT;
                p.color = p.color & 0xff00_0000 | rgba8(ink, 1.0) & 0x00ff_ffff;
            }
            continue;
        }
        if !matches!(p.kind & 255, K_CAPSULE | K_BOX | K_ARC | K_DISC | K_RING | K_TRI | K_POLYLINE | K_FILL_VIEW) {
            continue;
        }
        if p.paint == NO_PAINT {
            let [r, g, b] = wash([p.color & 255, p.color >> 8 & 255, p.color >> 16 & 255].map(|v| v as f32 / 255.0), light).map(|v| (v.clamp(0.0, 1.0) * 255.0).round() as u32);
            p.color = p.color & 0xff00_0000 | b << 16 | g << 8 | r;
        } else if painted.insert(p.paint) {
            let at = p.paint as usize;
            for i in 0..paints[at][1] as usize {
                if let Some(stop) = paints.get_mut(at + 4 + i * 2) {
                    let [r, g, b] = wash([stop[0], stop[1], stop[2]], light);
                    *stop = [r, g, b, stop[3]];
                }
            }
        }
    }
    paints.push(light);
}
