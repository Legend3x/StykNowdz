//! What an aura or lightning clip does with its figure's hair and cape on a tick ([`crate::surge`]): the clip's own clock, start-up
//! and end, read as [`super::batch`] reads them for the flame and the bolts.
use super::batch::{sample_effect, stepped, time_scale};
use super::styles::{self, Context};
use crate::surge::{Now, AFTER, BEFORE};
use crate::vfx::clips::{Clip, Field, Target};
use crate::vfx::registry::{Params, Prefill};

/// The strongest effect of a clip on hair and cape now, and which parts of the model it was told they are.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Moving {
    pub now: Now,
    pub hair: u32,
    pub cape: u32,
}

/// The parts named by an effect that moves hair and cape.
fn asked(params: &Params) -> Option<(u32, u32)> {
    match params {
        Params::Aura(p) if p.hair => Some((p.hair_part, p.cape_part)),
        Params::Lightning(p) if p.hair => Some((p.hair_part, p.cape_part)),
        _ => None,
    }
}

/// Whether a clip may ever move hair or a cape: an effect of it does, or a key of it can turn that on.
pub fn moves_hair(clip: &Clip) -> bool {
    clip.target != Target::Scene
        && clip.effects.iter().enumerate().any(|(index, effect)| {
            asked(&effect.params).is_some()
                || matches!(effect.params, Params::Aura(_) | Params::Lightning(_)) && clip.channels.iter().any(|c| c.effect == index && matches!(c.field, Field::Param(i) if effect.kind().specs()[i].name == "hair"))
        })
}

/// What `clip` does with the hair and cape of its figure on `tick`, an effect at a time: a little before a lightning strikes, and
/// until all of it hangs again after the clip's end.
pub fn moving_hair(clip: &Clip, tick: f64) -> Vec<Moving> {
    let end = clip.duration.map(|d| clip.start + d);
    if tick < clip.start - BEFORE || end.is_some_and(|end| tick >= end + AFTER) || !moves_hair(clip) {
        return Vec::new();
    }
    let at = end.map_or(tick, |end| tick.min(end - 1e-6)).max(clip.start);
    let strength = clip.strength * if end.is_some() { clip.fade(at - clip.start) } else { 1.0 };
    (0..clip.effects.len()).filter_map(|index| {
        let effect = sample_effect(clip, index, at);
        let (hair, cape) = asked(&effect.params).filter(|_| effect.enabled)?;
        let p = &effect.params;
        let start = clip.start + p.delay();
        let step = styles::step(p);
        let (ts, tick) = (time_scale(p), stepped(tick, clip.start, step));
        let (age, left) = ((tick - start) * ts, end.map_or(f64::MAX, |end| end - tick));
        let now = match p {
            Params::Aura(a) => {
                if age < 0.0 { return None; }
                let prefill = match p.prefill() { Prefill::On => true, Prefill::Off => false, Prefill::Auto => clip.duration.is_none() || start <= 0.0 };
                let ctx = Context { start, end: end.unwrap_or(f64::MAX), window: f64::MAX, timed: end.is_some(), fade_out: 0.0, scene: false, start_point: [0.0; 2], prefill, node: false };
                // One that is there from the first frame has its hair up from the first frame.
                let running = if prefill && ctx.start <= 0.0 && matches!(styles::startup(a, &ctx), super::flame::Startup::None) { 6.0 } else { 0.0 };
                Now::aura(a.mood, styles::startup(a, &ctx), age + running, left)
            }
            Params::Lightning(l) => Now::lightning(l.style, age, left),
            _ => return None,
        };
        Some(Moving { now: now.faded((strength * p.effect_strength()).clamp(0.0, 1.0)), hair, cape })
    }).collect()
}
