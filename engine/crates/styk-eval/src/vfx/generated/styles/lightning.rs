//! Lightning with a body of its own (StykNowdz, docs/engine/vfx.md, "Lightning"): bolts of one colour in the light of another,
//! struck again on a rhythm. A black flash where a blow lands, a presence that cracks the air around a figure, a body
//! charged with it. Sizes are in units of a body 200 pixels tall.

use super::*;
use super::super::flame::{FlameLook, Mood, Part, Startup};
use crate::vfx::registry::{EffectPlacement, Lightning, LightningStyle};

struct Strike {
    /// The bolts' colour, and the colour of the light around them.
    core: [f64; 3],
    col: [f64; 3],
    /// Size, amount, thickness and light, multiples of the style's own.
    s: f64,
    d: f64,
    w: f64,
    glow: f64,
    start: f64,
    window: f64,
    node: bool,
    /// How much of the scene behind it goes dark.
    darken: f64,
    base: Spec,
}

impl Strike {
    /// `n` bolts up to `reach` long and `thick` across, struck again every `rhythm` frames, for `frames` from `from` on.
    fn bolts(&self, placement: Placement, n: f64, reach: f64, thick: f64, rhythm: f64, (from, frames): (f64, f64)) -> Spec {
        let thick = thick * self.w;
        layer(Spec {
            placement, shape: ARC, count: (n * self.d).round().max(1.0) * 8.0, arc_segs: 8.0, emit_shape: BODY, rate_param: None,
            start: self.start + from, emit_dur: frames,
            arc_reach: reach * self.s, arc_amp: reach * self.s * 0.24, arc_branches: 1.8, arc_rhythm: rhythm, arc_taper: 1.0, spread: 2.0,
            size0: thick, softness: 1.5 * self.glow, arc_light: Some(self.col), outline: Some(Outline { width: (thick * 0.42).max(0.7), color: self.col }),
            emissive: Some(Curve::three(0.0, 0.5, 0.0, 0.0)),
            ..self.base.clone()
        }, stops(&[(self.core, 1.0)]))
    }

    /// The scene behind goes dark for `frames`, at once for a flash.
    fn dusk(&self, amount: f64, frames: f64, at_once: bool) -> Spec {
        let look = FlameLook {
            ink: false, veil: false, part: if at_once { Part::Flash } else { Part::Dark }, mood: Mood::Angry, startup: Startup::None, height: 1.0, width: 1.0,
            density: 1.0, wild: 1.0, sky: false, node: self.node, inside: 0.0, foot: 0.0, white: 0.0, light: 0.0,
        };
        layer(Spec {
            placement: Placement::Behind, shape: SHEET, rate: 0.1, life_min: 4.0, life_max: 4.0, emit_shape: BODY, alpha: amount, flame: Some(look),
            clip_fade_in: 0.0, clip_fade_out: 0.0, emit_dur: frames, ..self.base.clone()
        }, stops(&[(tone(self.col, 0.94, BLACK), 1.0)]))
    }
}

/// Dark impact: the blow lands and for an instant everything is the colour's shadow. Heavy bolts burst out of the point and
/// taper to nothing, struck again smaller and smaller, with needles, a ring and sparks thrown out.
fn impact(p: &Lightning, k: &Strike) -> Vec<Spec> {
    let Strike { core, col, s, d, w, glow, .. } = *k;
    let flat = Spec { softness: 0.0, emissive: Some(Curve::three(0.0, 0.5, 0.0, 0.0)), ..k.base.clone() };
    let line = |width: f64| Some(Outline { width: width * w, color: col });
    let mut out = Vec::new();
    if k.darken > 0.0 {
        out.push(k.dusk(k.darken, 4.0, true));
    }
    if p.flash {
        out.push(layer(Spec {
            count: 1.0, life_min: 7.0, life_max: 7.0, softness: 1.8, size_jitter: 0.0, size0: 210.0 * s,
            size_over_life: Some(Curve::three(0.7, 0.25, 1.0, 1.1)), alpha_over_life: Some(Curve::three(0.7 * glow.min(1.0), 0.3, 0.3 * glow.min(1.0), 0.0)), blend: ADD, ..k.base.clone()
        }, stops(&[(col, 1.0), (tone(col, 0.5, BLACK), 1.0)])));
    }
    // Thin strands of the colour alone, reaching farthest.
    let strands = k.bolts(Placement::Front, 7.0, 300.0, 1.5, 2.0, (0.0, 9.0));
    let strands = Spec { outline: None, ..strands };
    out.push(layer(strands, stops(&[(tone(col, 0.25, WHITE), 1.0)])));
    // Needles shot out of the point.
    out.push(layer(Spec {
        count: (16.0 * d).round(), burst_jitter: 1.0, life_min: 5.0, life_max: 9.0, emit_radius: 14.0 * s, spread: TAU, radial: 1.0, speed_min: 13.0 * s, speed_max: 30.0 * s, drag: 0.16,
        shape: SPARK, rotate: ROTATE_MOTION, aspect: 5.5, size0: 5.0 * w, size_jitter: 0.5, size_over_life: Some(Curve::three(1.0, 0.4, 0.9, 0.0)), outline: line(1.3),
        alpha_over_life: Some(Curve::three(1.0, 0.7, 1.0, 0.0)), ..flat.clone()
    }, stops(&[(core, 1.0)])));
    // The strikes: the first heaviest.
    out.push(k.bolts(Placement::Behind, 6.0, 190.0, 7.5, 2.0, (0.0, 6.0)));
    out.push(k.bolts(Placement::Front, 6.0, 165.0, 6.0, 2.0, (0.0, 7.0)));
    out.push(k.bolts(Placement::Front, 5.0, 120.0, 3.8, 2.0, (6.0, 7.0)));
    out.push(k.bolts(Placement::Front, 4.0, 70.0, 2.2, 2.0, (12.0, 8.0)));
    // Long thorns at the heart of it, and the ring it throws.
    out.push(layer(Spec {
        count: (11.0 * d.min(2.0)).round(), life_min: 5.0, life_max: 9.0, emit_radius: 20.0 * s, spread: TAU, radial: 1.0, speed_min: 3.0 * s, speed_max: 6.0 * s, drag: 0.2, shape: SPARK, rotate: ROTATE_MOTION, aspect: 7.0,
        size0: 8.5 * w * s.sqrt(), size_jitter: 0.45, size_over_life: Some(Curve::four(0.6, 0.12, 1.0, 0.5, 0.7, 0.0)), outline: line(1.8), ..flat.clone()
    }, stops(&[(core, 1.0)])));
    out.push(layer(Spec {
        start: k.start + 1.0, count: 2.0, burst_jitter: 3.0, life_min: 8.0, life_max: 10.0, shape: RING, softness: 0.02, size_jitter: 0.1, size0: 190.0 * s,
        size_over_life: Some(Curve::four(0.12, 0.3, 0.72, 0.7, 0.94, 1.0)), alpha_over_life: Some(Curve::three(1.0, 0.4, 0.6, 0.0)), emissive: Some(Curve::three(0.5, 0.5, 0.5, 0.5)), ..k.base.clone()
    }, stops(&[(tone(col, 0.35, WHITE), 1.0), (col, 1.0)])));
    if p.sparks {
        out.push(sparks(k, Spec { count: 26.0 * d, burst_jitter: 3.0, emit_dur: 0.0, rate: 0.0, emit_radius: 10.0 * s, spread: TAU, speed_min: 7.0 * s, speed_max: 17.0 * s, drag: 0.09, gravity: 0.25, ..k.base.clone() }));
    }
    out
}

/// Sparks of the colour with a hot head, falling, as `motion` throws them.
fn sparks(k: &Strike, motion: Spec) -> Spec {
    layer(Spec {
        life_min: 8.0, life_max: 17.0, shape: SPARK, rotate: ROTATE_MOTION, aspect: 2.6, stretch: 0.8, softness: 0.0, size0: 1.9, size_jitter: 0.4, size_over_life: Some(Curve::three(1.0, 0.6, 0.8, 0.2)),
        trail: Some(Trail { length: 3.0, segments: 3, width: 0.5, alpha: 0.6, glow: 0.6, emissive: None }),
        emissive: Some(Curve::three(0.55, 0.5, 0.45, 0.35)), alpha_over_life: Some(Curve::three(1.0, 0.7, 1.0, 0.0)), ..motion
    }, stops(&[(tone(k.col, 0.8, WHITE), 1.0), (tone(k.col, 0.3, WHITE), 1.0), (k.col, 1.0)]))
}

/// Dread: a presence the air cracks under. Long, slow, heavy bolts leap off the figure in every direction, far past it, a
/// ring of pressure rolls out along the ground and stones hang in the air.
fn dread(p: &Lightning, k: &Strike) -> Vec<Spec> {
    let Strike { col, s, d, window, .. } = *k;
    let all = (0.0, window);
    let mut out = Vec::new();
    if k.darken > 0.0 {
        out.push(k.dusk(k.darken, window, false));
    }
    out.push(k.bolts(Placement::Behind, 4.0, 330.0, 5.2, 4.0, all));
    out.push(k.bolts(Placement::Behind, 5.0, 190.0, 3.4, 3.0, all));
    out.push(k.bolts(Placement::Front, 2.0, 240.0, 4.0, 4.0, all));
    out.push(k.bolts(Placement::Front, 3.0, 80.0, 1.8, 3.0, all));
    if p.flash && !k.node {
        out.push(layer(Spec {
            placement: Placement::Behind, rate: 0.075, life_min: 20.0, life_max: 20.0, emit_shape: GROUND, emit_radius: 0.0, speed_min: 0.0, speed_max: 0.0, rotate: ROTATE_FIXED, aspect: 0.2,
            shape: RING, softness: 0.02, size_jitter: 0.0, size0: 330.0 * s, size_over_life: Some(Curve::four(0.08, 0.3, 0.66, 0.7, 0.92, 1.0)),
            alpha_over_life: Some(Curve::three(0.9, 0.4, 0.5, 0.0)), emissive: Some(Curve::three(0.4, 0.5, 0.4, 0.4)), emit_dur: window, ..k.base.clone()
        }, stops(&[(tone(col, 0.3, WHITE), 1.0), (col, 1.0)])));
    }
    if p.sparks && !k.node {
        // Stones shaken loose, hanging.
        let stone = tone(ROCK_COLOR, 0.25, col);
        out.push(layer(Spec {
            rate: 0.7 * d, life_min: 28.0, life_max: 48.0, emit_shape: GROUND_LAUNCH, emit_radius: 130.0 * s, angle: UP, spread: 0.3, speed_min: 1.2, speed_max: 3.6, gravity: -0.03, drag: 0.02,
            shape: ROCK, softness: 0.0, spin: 0.06, spin_jitter: 1.0, size0: 4.2, size_jitter: 0.6, size_over_life: Some(Curve::four(0.4, 0.2, 1.0, 0.75, 1.0, 0.0)), emit_dur: window,
            outline: Some(Outline { width: 0.9, color: tone(ink(col), 0.4, BLACK) }), cel: Some(Cel { color: tone(stone, 0.5, BLACK), depth: 0.4, strength: 1.0 }),
            emissive: Some(Curve::three(0.0, 0.5, 0.0, 0.0)), alpha_over_life: Some(Curve::three(1.0, 0.8, 1.0, 1.0)), ..k.base.clone()
        }, stops(&[(tone(stone, 0.35, WHITE), 1.0), (stone, 1.0)])));
    }
    out
}

/// Volt: a body charged with it. Fine bright bolts crawl over the figure, a few snap off it, it glows, and what it moves
/// past keeps the light a moment.
fn volt(p: &Lightning, k: &Strike) -> Vec<Spec> {
    let Strike { col, s, d, glow, window, .. } = *k;
    let all = (0.0, window);
    let pale = tone(col, 0.45, WHITE);
    let mut out = Vec::new();
    if k.darken > 0.0 {
        out.push(k.dusk(k.darken, window, false));
    }
    if glow > 0.0 {
        out.push(layer(Spec {
            placement: Placement::Behind, rate: 2.0, life_min: 6.0, life_max: 10.0, emit_shape: BODY, emit_radius: 5.0, speed_min: 0.1, speed_max: 0.4, spread: TAU, softness: 1.9, rotate: ROTATE_FIXED,
            aspect: 1.35, size0: 38.0 * s.min(1.6), size_over_life: Some(Curve::three(0.85, 0.4, 1.0, 1.1)), size_jitter: 0.15, flicker: 0.4, emit_dur: window,
            alpha_over_life: Some(Curve::three(0.0, 0.3, 0.34 * glow, 0.0)), emissive: Some(Curve::three(0.8, 0.5, 0.8, 0.8)), ..k.base.clone()
        }, stops(&[(pale, 1.0), (col, 1.0)])));
        // The light it leaves behind as it moves: motes that stay where they were born.
        out.push(layer(Spec {
            placement: Placement::Behind, rate: 5.0 * d, life_min: 5.0, life_max: 9.0, emit_shape: BODY, emit_radius: 6.0, speed_min: 0.0, speed_max: 0.3, spread: TAU, world: true, softness: 0.8,
            size0: 4.6 * s.min(1.6), size_jitter: 0.5, size_over_life: Some(Curve::three(1.0, 0.5, 0.7, 0.0)), emissive: Some(Curve::three(0.8, 0.5, 0.8, 0.8)), emit_dur: window,
            alpha_over_life: Some(Curve::three(0.7 * glow.min(1.0), 0.5, 0.4 * glow.min(1.0), 0.0)), ..k.base.clone()
        }, stops(&[(pale, 1.0), (col, 1.0)])));
    }
    let close = |placement: Placement, n: f64, reach: f64, thick: f64, rhythm: f64| Spec { emit_radius: 3.0, spread: 3.6, arc_branches: 1.2, ..k.bolts(placement, n, reach, thick, rhythm, all) };
    out.push(close(Placement::Behind, 7.0, 62.0, 1.7, 2.0));
    out.push(close(Placement::Front, 9.0, 34.0, 1.15, 2.0));
    out.push(close(Placement::Behind, 2.0, 135.0, 1.9, 3.0));
    if p.sparks {
        out.push(sparks(k, Spec { rate: 1.6 * d, emit_dur: window, emit_shape: BODY, emit_radius: 8.0, spread: TAU, speed_min: 3.0, speed_max: 8.0, drag: 0.08, gravity: 0.3, ..k.base.clone() }));
    }
    out
}

pub(super) fn lightning(p: &Lightning, ctx: &Context) -> Vec<Spec> {
    let style: fn(&Lightning, &Strike) -> Vec<Spec> = match p.style {
        LightningStyle::DarkImpact => impact,
        LightningStyle::Dread => dread,
        LightningStyle::Volt => volt,
    };
    let burst = p.style == LightningStyle::DarkImpact;
    let k = Strike {
        core: paint_color(&p.core_color), col: paint_color(&p.color), s: p.size, d: p.density, w: p.width, glow: p.glow, start: ctx.start, window: ctx.window, node: ctx.node, darken: p.darken,
        base: Spec {
            body_scaled: true, start: ctx.start, blend: AUTO,
            // On a hand it comes from there; so does a blow, from where it landed.
            part: if ctx.node && !burst { 0.5 } else { 1.0 }, body: !ctx.node && !burst && !ctx.scene, fixed: burst.then_some(ctx.start_point),
            clip_fade_in: if ctx.timed && !burst { 3.0 } else { 0.0 }, clip_fade_out: if ctx.timed && !burst { 6.0 } else { 0.0 },
            ..Spec::default()
        },
    };
    let mut out = style(p, &k);
    for l in &mut out {
        match p.layer {
            EffectPlacement::Behind => l.placement = Placement::Behind,
            EffectPlacement::InFront if !l.is_sheet() => l.placement = Placement::Front,
            _ => {}
        }
    }
    out
}

/// How much of its colour the lightning throws on its figure `age` frames after it began: a blow's flash is gone soon, a
/// charge flickers with its strikes.
pub(in crate::vfx::generated) fn thrown(p: &Lightning, age: f64) -> f64 {
    let flicker = if (age / 2.0).floor() as i64 % 3 == 0 { 0.72 } else { 1.0 };
    match p.style {
        LightningStyle::DarkImpact => p.tint * super::super::particle::smoothstep(16.0, 4.0, age),
        LightningStyle::Dread => p.tint,
        LightningStyle::Volt => p.tint * flicker,
    }
}
