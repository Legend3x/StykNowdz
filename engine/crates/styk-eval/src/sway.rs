//! Sway (StykNowdz spring bones, docs/BLENDER-LITE.md "Sway"): a bone marked to sway (`_stykSway`: `soft`, `medium` or
//! `stiff`) lags behind the motion that carries it and swings back, settling like a cape, a coat's tails or hair. It is
//! added to the pose as it is keyed, never stored: an animator poses the bone and the sway rides on top.
//!
//! A frame is evaluated by itself (scrubbing, playback on several workers and exports all ask for frames in any order), so
//! the sway of a tick is worked out again each time from the ticks just before it, the window a spring takes to settle
//! (about four of its time constants), starting at rest: the same answer whichever order frames are asked in. Only the
//! ticks before go into it, so the tick shown is posed exactly as keyed plus the sway its past gives: dragging a swaying
//! bone moves it as far as the pointer goes.
//!
//! The spring works on the bone's angles: its bend (whose stored angle holds its parents' bends, so it answers them), its
//! turn and its tilt (each answering the bone's own and its ancestors', as they turn it). The figure's move across the
//! stage pushes a bend back as the air would. A sway swings what hangs below the bone with it (their stored angles hold
//! the bone's), and a swaying bone below another rides that one's sway. Plain arithmetic: nothing of it is stored.
use std::collections::HashMap;
use std::sync::Arc;

use styk_doc::Value;

use crate::doc::Figure;
use crate::rig::Spatial;

/// How a bone sways: how loose its spring is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Sway {
    Soft,
    Medium,
    Stiff,
}

impl Sway {
    /// `_stykSway` as stored: `"soft"`, `"medium"` or `"stiff"`.
    pub fn parse(value: &Value) -> Option<Sway> {
        match value.as_str()? {
            "soft" => Some(Sway::Soft),
            "medium" => Some(Sway::Medium),
            "stiff" => Some(Sway::Stiff),
            _ => None,
        }
    }

    /// How often it swings (Hz) and how quickly it settles (the damping ratio).
    fn feel(self) -> (f64, f64) {
        match self {
            Sway::Soft => (1.2, 0.22),
            Sway::Medium => (2.0, 0.32),
            Sway::Stiff => (3.4, 0.45),
        }
    }
}

/// The most ticks a sway is worked out from (four seconds at 24 frames a second).
pub const MOST_WINDOW: usize = 96;
/// The most a bone sways from its pose, in radians, however hard it is thrown.
pub const MOST_SWAY: f64 = 1.2;
/// How far the figure's move pushes a bend back: radians a pixel a tick, and the most it can.
const DRAG: f64 = 0.03;
const MOST_DRAG: f64 = 0.6;
/// How much of a fall's lift a rise presses a hanging bone the other way.
const RISE: f64 = 0.35;

/// A spring for one tick: how hard it pulls back, how much of its swing it loses, and how many ticks it takes to settle.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Spring {
    pub stiffness: f64,
    pub damping: f64,
    pub window: usize,
}

/// `sway`'s spring at `fps` frames a second.
pub fn spring(sway: Sway, fps: f64) -> Spring {
    let fps = if fps.is_finite() && fps > 0.0 { fps } else { 24.0 };
    let (frequency, ratio) = sway.feel();
    let w = 2.0 * std::f64::consts::PI * frequency / fps;
    let window = ((4.0 / (ratio * w)).ceil() as usize).clamp(8, MOST_WINDOW);
    Spring { stiffness: w * w, damping: 2.0 * ratio * w, window }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Bend,
    Turn,
    Pitch,
}

/// One angle that sways.
#[derive(Clone, Debug, PartialEq)]
pub struct Channel {
    pub kind: Kind,
    /// The angle the sway is added to: the bone's own for its bend, its turn or tilt control's.
    pub target: usize,
    /// The angles whose motion it answers, summed: a bend its own angle (which holds its parents'), a turn or tilt the
    /// bone's own control and its ancestors'.
    pub inputs: Vec<usize>,
    /// The channels earlier in the plan whose sway it rides: its swaying ancestors' of the same kind.
    pub rides: Vec<usize>,
    /// For a bend, the angles that swing with it: every joint below the bone.
    pub carries: Vec<usize>,
    pub spring: Spring,
    /// The swaying bone's own angle (its bend's target), which says how it hangs on screen.
    pub bone: usize,
    /// For a tilt, which way a fall lifts the bone: toward the side it leans to in depth (-1 behind, +1 in front), and
    /// behind when it hangs straight. Zero for a bend or a turn.
    pub lean: f64,
}

/// A figure's swaying bones, parents before children, and the most ticks any of them looks back.
#[derive(Clone, Debug, PartialEq)]
pub struct Plan {
    pub channels: Vec<Channel>,
    pub window: usize,
}

/// The figure's sway, or `None` when no bone of it sways.
pub fn plan(figure: &Figure, fps: f64) -> Option<Plan> {
    let segments = &figure.segments;
    if !segments.iter().any(|s| s.sway.is_some()) {
        return None;
    }
    let index: HashMap<u32, usize> = segments.iter().enumerate().map(|(i, s)| (s.id, i)).collect();
    let parent = |i: usize| index.get(&segments[i].parent).copied().filter(|&p| p != i);
    let ancestors = |i: usize| {
        let mut out = Vec::new();
        let mut at = parent(i);
        while let Some(p) = at {
            if out.contains(&p) || out.len() > segments.len() {
                break;
            }
            out.push(p);
            at = parent(p);
        }
        out
    };
    let controls = |i: usize| match segments[i].rig.as_ref().and_then(|r| r.spatial.as_ref()) {
        Some(Spatial::Bone { turn, pitch, .. }) => (index.get(turn).copied(), index.get(pitch).copied()),
        _ => (None, None),
    };
    let mut swaying: Vec<usize> = (0..segments.len()).filter(|&i| segments[i].sway.is_some()).collect();
    swaying.sort_by_key(|&i| (ancestors(i).len(), i));
    let mut channels: Vec<Channel> = Vec::new();
    for &bone in &swaying {
        let spring = spring(segments[bone].sway.unwrap_or(Sway::Medium), fps);
        let above = ancestors(bone);
        let carries: Vec<usize> = (0..segments.len()).filter(|&j| j != bone && ancestors(j).contains(&bone)).collect();
        let rides = |kind: Kind, channels: &[Channel]| -> Vec<usize> {
            channels.iter().enumerate().filter(|(_, c)| c.kind == kind && above.iter().any(|&a| owner(c, segments, &index) == Some(a))).map(|(k, _)| k).collect()
        };
        let bend = Channel { kind: Kind::Bend, target: bone, inputs: vec![bone], rides: rides(Kind::Bend, &channels), carries, spring, bone, lean: 0.0 };
        channels.push(bend);
        let (turn, pitch) = controls(bone);
        for (kind, control) in [(Kind::Turn, turn), (Kind::Pitch, pitch)] {
            let Some(control) = control else { continue };
            let pick = |c: (Option<usize>, Option<usize>)| if kind == Kind::Turn { c.0 } else { c.1 };
            let inputs: Vec<usize> = std::iter::once(control).chain(above.iter().filter_map(|&a| pick(controls(a)))).collect();
            let lean = if kind == Kind::Pitch { lean(&segments[bone]) } else { 0.0 };
            let channel = Channel { kind, target: control, inputs, rides: rides(kind, &channels), carries: Vec::new(), spring, bone, lean };
            channels.push(channel);
        }
    }
    let window = channels.iter().map(|c| c.spring.window).max().unwrap_or(0);
    Some(Plan { channels, window })
}

/// Which way a fall lifts a 3D bone in depth: the way it leans from its head to its tip, behind when it hangs straight.
fn lean(segment: &crate::doc::Segment) -> f64 {
    match segment.rig.as_ref().and_then(|r| r.spatial.as_ref()) {
        Some(Spatial::Bone { origin, tip, .. }) => {
            let (depth, length) = (tip[2] - origin[2], ((tip[0] - origin[0]).powi(2) + (tip[1] - origin[1]).powi(2) + (tip[2] - origin[2]).powi(2)).sqrt());
            if depth > 0.05 * length { 1.0 } else { -1.0 }
        }
        _ => 0.0,
    }
}

/// The bone a channel belongs to.
fn owner(channel: &Channel, segments: &[crate::doc::Segment], index: &HashMap<u32, usize>) -> Option<usize> {
    match channel.kind {
        Kind::Bend => Some(channel.target),
        Kind::Turn | Kind::Pitch => segments.iter().enumerate().find(|(_, s)| match s.rig.as_ref().and_then(|r| r.spatial.as_ref()) {
            Some(Spatial::Bone { turn, pitch, .. }) => index.get(if channel.kind == Kind::Turn { turn } else { pitch }) == Some(&channel.target),
            _ => false,
        }).map(|(i, _)| i),
    }
}

/// The figure as it was keyed on one tick: where it stood and its angles.
#[derive(Clone, Debug)]
pub struct Sample {
    pub root: [f64; 2],
    pub angles: Arc<[f64]>,
}

/// The sway of each channel at the tick after `history` (the ticks just before it, oldest first), for a figure at `scale`.
/// `from_start`: the history begins at the animation's first tick, before which everything was at rest. `mirror`: the
/// figure is flipped, which turns its tilts the other way on screen.
/// `wind`: the air's speed on each tick of `history` (stage pixels a tick), which the figure moves through.
pub fn offsets(plan: &Plan, history: &[Sample], scale: f64, mirror: bool, from_start: bool, wind: &dyn Fn(usize) -> [f64; 2]) -> Vec<f64> {
    let n = history.len();
    let mut series: Vec<Vec<f64>> = Vec::with_capacity(plan.channels.len());
    let mut now = Vec::with_capacity(plan.channels.len());
    let scale = if scale.is_finite() && scale.abs() > 1e-9 { scale.abs() } else { 1.0 };
    let angle = |j: usize, i: usize| history[j].angles.get(i).copied().unwrap_or(0.0);
    for channel in &plan.channels {
        if n == 0 {
            now.push(0.0);
            series.push(Vec::new());
            continue;
        }
        let Spring { stiffness, damping, window } = channel.spring;
        let start = n.saturating_sub(window);
        // What carries the bone on each tick: its keyed angles and the sway of what it hangs from.
        let carrier = |j: usize, series: &[Vec<f64>]| -> f64 {
            channel.inputs.iter().map(|&i| angle(j, i)).sum::<f64>() + channel.rides.iter().map(|&r| series[r][j]).sum::<f64>()
        };
        // Where the air the figure moves through holds the bone, by how fast the figure moves (over two ticks, so a pose
        // held on twos moves it evenly): a bend trails behind on screen, and a 3D bone hanging down lifts in depth as the
        // figure falls (anime hair floats up on a jump's way down) and settles back when it lands.
        let drag = |j: usize| -> f64 {
            if j == 0 || channel.kind == Kind::Turn {
                return 0.0;
            }
            let back = j.saturating_sub(2);
            let span = (j - back) as f64;
            let air = wind(j);
            let (vx, vy) = (((history[j].root[0] - history[back].root[0]) / span - air[0]) / scale, ((history[j].root[1] - history[back].root[1]) / span - air[1]) / scale);
            let a = angle(j, channel.bone);
            let held = match channel.kind {
                Kind::Bend => a.sin() * vx - a.cos() * vy,
                _ => {
                    let lift = if vy > 0.0 { vy } else { RISE * vy };
                    channel.lean * a.sin().max(0.0) * lift * if mirror { -1.0 } else { 1.0 }
                }
            };
            (DRAG * held).clamp(-MOST_DRAG, MOST_DRAG)
        };
        let mut own = vec![0.0; n];
        let (mut sway, mut speed) = (0.0f64, 0.0f64);
        let mut previous: Option<f64> = None;
        // How far the carrier moved the tick before: at the start of the animation it had not moved.
        let mut step: Option<f64> = (from_start && start == 0).then_some(0.0);
        for j in start..n {
            let here = carrier(j, &series);
            if let Some(before) = previous {
                let moved = crate::eval::shortest(here - before);
                // The spring holds the bone where it was while what carries it speeds up or slows down.
                let pushed = step.map_or(0.0, |last| moved - last);
                step = Some(moved);
                speed += -stiffness * (sway - drag(j)) - damping * speed - pushed;
                sway = (sway + speed).clamp(-MOST_SWAY, MOST_SWAY);
            }
            previous = Some(here);
            own[j] = sway;
        }
        // On to the tick shown, with nothing new pushing it.
        speed += -stiffness * (sway - drag(n - 1)) - damping * speed;
        now.push((sway + speed).clamp(-MOST_SWAY, MOST_SWAY));
        series.push(own);
    }
    now
}

/// Adds the sway `offsets` gives each channel to `angles`: a bend to the bone and everything below it, a turn or tilt to
/// its control.
pub fn apply(plan: &Plan, offsets: &[f64], angles: &mut [f64]) {
    for (channel, &sway) in plan.channels.iter().zip(offsets) {
        if sway == 0.0 || !sway.is_finite() {
            continue;
        }
        for &i in std::iter::once(&channel.target).chain(channel.carries.iter()) {
            if let Some(angle) = angles.get_mut(i) {
                *angle += sway;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A plan of one bend that hangs straight down, and its history with `angles` on each tick.
    fn hanging(sway: Sway) -> Plan {
        let spring = spring(sway, 24.0);
        Plan { channels: vec![Channel { kind: Kind::Bend, target: 1, inputs: vec![1], rides: vec![], carries: vec![2], spring, bone: 1, lean: 0.0 }], window: spring.window }
    }
    fn history(ticks: &[(f64, f64)]) -> Vec<Sample> {
        ticks.iter().map(|&(x, a)| Sample { root: [x, 0.0], angles: Arc::from(vec![0.0, a, a]) }).collect()
    }

    #[test]
    fn the_springs_settle_in_their_window_and_looser_ones_swing_slower() {
        let (soft, stiff) = (spring(Sway::Soft, 24.0), spring(Sway::Stiff, 24.0));
        assert!(soft.stiffness < stiff.stiffness && soft.window > stiff.window);
        assert!(soft.window <= MOST_WINDOW && stiff.window >= 8);
        assert_eq!(spring(Sway::Medium, 0.0), spring(Sway::Medium, 24.0), "no frame rate: 24");
        assert_eq!(["soft", "medium", "stiff", "wobbly"].map(|s| Sway::parse(&Value::Str(s.into()))), [Some(Sway::Soft), Some(Sway::Medium), Some(Sway::Stiff), None]);
    }

    #[test]
    fn a_bone_at_rest_does_not_sway() {
        let plan = hanging(Sway::Medium);
        assert_eq!(offsets(&plan, &history(&[(0.0, 1.5); 40]), 1.0, false, true, &|_| [0.0, 0.0]), vec![0.0]);
        assert_eq!(offsets(&plan, &[], 1.0, false, true, &|_| [0.0, 0.0]), vec![0.0], "nothing before the first tick");
    }

    #[test]
    fn a_bone_swung_and_stopped_overshoots_and_settles() {
        let plan = hanging(Sway::Soft);
        // Still for five ticks, then what carries the bone turns it 0.05 a tick for ten ticks, then stops.
        let moving: Vec<(f64, f64)> = (0..80).map(|t: usize| (0.0, 1.5 + 0.05 * (t.clamp(5, 15) - 5) as f64)).collect();
        let at = |t: usize| offsets(&plan, &history(&moving[..t]), 1.0, false, true, &|_| [0.0, 0.0])[0];
        assert!(at(12) < 0.0, "while turning it lags behind: {}", at(12));
        let after: Vec<f64> = (17..45).map(at).collect();
        assert!(after.iter().any(|&s| s > 0.0), "once stopped it swings on past the pose");
        let peak = after.iter().fold(0.0f64, |m, s| m.max(s.abs()));
        assert!(at(79).abs() < peak * 0.25, "and settles: {} of {}", at(79), peak);
        // Steady turning from long before the window: the same lag, not a jolt where the window starts.
        let turning: Vec<(f64, f64)> = (0..200).map(|t| (0.0, 0.01 * t as f64)).collect();
        assert!(offsets(&plan, &history(&turning), 1.0, false, false, &|_| [0.0, 0.0])[0].abs() < 1e-9);
    }

    #[test]
    fn moving_the_figure_pushes_a_hanging_bone_back_and_the_bones_below_go_with_it() {
        let plan = hanging(Sway::Medium);
        // Hanging straight down (a quarter turn on screen) while the figure walks right 6 pixels a tick.
        let walking: Vec<(f64, f64)> = (0..20).map(|t| (6.0 * t as f64, std::f64::consts::FRAC_PI_2)).collect();
        let sway = offsets(&plan, &history(&walking), 1.0, false, true, &|_| [0.0, 0.0]);
        assert!(sway[0] > 0.0, "the tip trails to the left (its angle grows past straight down): {}", sway[0]);
        let mut angles = vec![0.0, 1.0, 2.0];
        apply(&plan, &sway, &mut angles);
        assert_eq!(angles, vec![0.0, 1.0 + sway[0], 2.0 + sway[0]]);
        // A bigger figure moves through the same air: the same push for the same move at its size.
        let doubled: Vec<(f64, f64)> = walking.iter().map(|&(x, a)| (x * 2.0, a)).collect();
        assert!((offsets(&plan, &history(&doubled), 2.0, false, true, &|_| [0.0, 0.0])[0] - sway[0]).abs() < 1e-12);
    }

    #[test]
    fn a_fall_lifts_a_hanging_3d_bone_toward_where_it_leans_and_it_settles_after_landing() {
        // A bone hanging straight down (its angle 1), leaning behind in depth; its tilt control is angle 3.
        let spring = spring(Sway::Soft, 24.0);
        let tilt = |lean: f64| Plan { channels: vec![Channel { kind: Kind::Pitch, target: 3, inputs: vec![3], rides: vec![], carries: vec![], spring, bone: 1, lean }], window: spring.window };
        let pose = |y: f64| Sample { root: [100.0, y], angles: Arc::from(vec![0.0, std::f64::consts::FRAC_PI_2, 0.0, 0.0]) };
        // Still for four ticks, falling 40 pixels a tick for eight, then landed.
        let falling: Vec<Sample> = (0..70).map(|t: usize| pose(40.0 * (t.clamp(4, 12) - 4) as f64)).collect();
        let at = |plan: &Plan, t: usize, mirror: bool| offsets(plan, &falling[..t], 1.0, mirror, true, &|_| [0.0, 0.0])[0];
        let behind = tilt(-1.0);
        assert_eq!(at(&behind, 4, false), 0.0, "standing still nothing lifts");
        assert!(at(&behind, 11, false) < -0.1, "falling lifts it behind: {}", at(&behind, 11, false));
        assert!(at(&tilt(1.0), 11, false) > 0.1, "a bone leaning in front lifts in front");
        assert_eq!(at(&behind, 11, true), -at(&behind, 11, false), "a flipped figure tilts the other way");
        let peak = (5..20).map(|t| at(&behind, t, false).abs()).fold(0.0, f64::max);
        assert!(at(&behind, 69, false).abs() < peak * 0.1, "and once landed it settles");
        // Held on twos: the same fall keyed every other tick lifts it as smoothly.
        let twos: Vec<Sample> = (0..20).map(|t: usize| pose(40.0 * ((t / 2 * 2).clamp(4, 12) - 4) as f64)).collect();
        let lifts: Vec<f64> = (6..13).map(|t| offsets(&behind, &twos[..t], 1.0, false, true, &|_| [0.0, 0.0])[0]).collect();
        assert!(lifts.windows(2).all(|w| w[1] <= w[0] + 1e-9), "it keeps lifting through the held ticks: {lifts:?}");
    }

    #[test]
    fn a_wind_blows_a_hanging_bone_downwind_as_running_against_it_would() {
        let plan = hanging(Sway::Medium);
        let still: Vec<(f64, f64)> = vec![(0.0, std::f64::consts::FRAC_PI_2); 30];
        let blown = offsets(&plan, &history(&still), 1.0, false, true, &|_| [6.0, 0.0])[0];
        let walking: Vec<(f64, f64)> = (0..30).map(|t| (-6.0 * t as f64, std::f64::consts::FRAC_PI_2)).collect();
        let walked = offsets(&plan, &history(&walking), 1.0, false, true, &|_| [0.0, 0.0])[0];
        assert!(blown < 0.0, "a wind to the right swings the tip right (its angle falls below straight down): {blown}");
        assert!((blown - walked).abs() < 1e-9, "the same as walking left through still air");
    }

    #[test]
    fn the_tick_shown_is_posed_as_keyed_plus_its_past() {
        let plan = hanging(Sway::Medium);
        let moving: Vec<(f64, f64)> = (0..30).map(|t| (0.0, 1.0 + 0.04 * t as f64)).collect();
        let sway = offsets(&plan, &history(&moving), 1.0, false, true, &|_| [0.0, 0.0])[0];
        // Whatever the tick shown is keyed at, its sway is the same: an edit there moves the bone all the way.
        let mut a = vec![0.0, 0.3, 0.3];
        let mut b = vec![0.0, 2.0, 2.0];
        apply(&plan, &[sway], &mut a);
        apply(&plan, &[sway], &mut b);
        assert!(((b[1] - a[1]) - 1.7).abs() < 1e-12);
        assert!(sway.abs() <= MOST_SWAY);
    }
}
