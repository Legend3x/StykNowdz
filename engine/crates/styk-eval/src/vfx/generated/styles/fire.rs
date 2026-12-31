//! Fire (StykNowdz, docs/engine/vfx.md, "Fire"): the colours and the layers of [`super::super::fire`], one behind the figure
//! and one before it.

use super::super::fire::{envelope, FireLook};
use super::super::flame::Part;
use super::*;
use crate::vfx::registry::{EffectPlacement, Fire, FireStyle};

/// How long after its clip a fire has died down.
const AFTER: f64 = 24.0;

pub(super) fn fire(p: &Fire, ctx: &Context) -> Vec<Spec> {
    let base = Spec { start: ctx.start, emit_dur: ctx.window, clip_fade_in: 0.0, clip_fade_out: 0.0, body_scaled: true, body: !ctx.node, ..Spec::default() };
    let hair = p.style == FireStyle::Hair;
    let look = FireLook {
        form: p.style, size: p.size, length: p.length, pieces: p.pieces, cover: p.cover, hair_part: p.hair_part, front: true,
        torn: if hair { 1.0 } else { 0.75 }, fine: if p.style == FireStyle::Breath { 0.8 } else { 1.0 }, ink: p.ink * if p.style == FireStyle::Breath { 1.25 } else { 0.85 },
        light: 0.12, glow: p.glow, colors: colors(&p.color),
    };
    let sheet = |front: bool| Spec {
        placement: if front && p.layer != EffectPlacement::Behind || p.layer == EffectPlacement::InFront { Placement::Front } else { Placement::Behind },
        shape: SHEET, rate: 0.1, life_min: AFTER, life_max: AFTER, emit_shape: BODY,
        // Behind the figure its drawing is bolder.
        fire: Some(FireLook { front, ink: look.ink * if front { 1.0 } else { 1.2 }, ..look }),
        ..base.clone()
    };
    let mut out = Vec::new();
    if p.darken > 0.0 {
        out.push(dusk(&base, paint_color(&p.color), p.darken, ctx.window, Part::Dark, ctx.node));
    }
    if hair || p.style == FireStyle::Flames && !ctx.node {
        out.push(sheet(false));
    }
    out.push(sheet(true));
    out
}

/// When a fire began: with its effect, or long before when that starts already running (a breath always begins with it).
pub(in crate::vfx::generated) fn begins(p: &Fire, ctx: &Context) -> f64 {
    if ctx.prefill && p.style != FireStyle::Breath { ctx.start - 100.0 } else { ctx.start }
}

/// How much of its colour the fire throws on its figure at the time `t`, burning until `t1`.
pub(in crate::vfx::generated) fn thrown(p: &Fire, ctx: &Context, t: f64, t1: f64) -> f64 {
    p.tint * envelope(t, begins(p, ctx), t1) * (0.88 + 0.12 * super::super::fastmath::sin(t * 1.7))
}

/// From a fire's deepest colour to its hottest, its ink and its light: a gradient's own, or worked out from one colour.
fn colors(color: &crate::vfx::Color) -> [[f64; 3]; 7] {
    let [deep, dark, own, light, hot] = if paint::is_gradient(color) {
        std::array::from_fn(|i| paint::sample_color(color, i as f64 / 4.0).0.map(|v| v / 255.0))
    } else {
        let own = paint_color(color);
        // It cools through the deeper of its neighbours and heats through the lighter: orange to red, and to yellow.
        let dark = deeper(own, 0.93);
        [tone(dark, 0.45, deeper(deeper(own, 1.0), 0.93)).map(|v| v * 0.70), dark, own, tone(lighter(own), 0.18, WHITE), tone(lighter(own), 0.82, WHITE)]
    };
    [deep, dark, own, light, hot, deep.map(|v| v * 0.22 + 0.008), tone(dark, 0.25, own)]
}

/// The lighter neighbour of `c`, as [`deeper`] is the deeper one, and bright.
fn lighter(c: [f64; 3]) -> [f64; 3] {
    let down = deeper(c, 1.0);
    // As far past the colour as the deeper one is short of it.
    let past: [f64; 3] = std::array::from_fn(|k| c[k] + (c[k] - down[k]) * 1.6);
    let high = past[0].max(past[1]).max(past[2]).max(1e-3);
    past.map(|v| clamp(v / high.max(1.0), 0.0, 1.0))
}
