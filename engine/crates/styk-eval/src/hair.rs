//! Hair that stays out of the body (StykNowdz; docs/BLENDER-LITE.md "Sway"): a swaying 3D bone ([`crate::sway`]) whose
//! swing would carry its tip into the body stops at the body's outside instead, and the bones below it follow.
//!
//! The body is a few capsules, one per body bone, as thick as the body's outside about it (3D Nowdz measures them,
//! `spatialMesh.hair.colliders`). A tip is never held further from a bone than it is in the pose as keyed, before
//! the swing (`rest`): hair posed close to the head or resting on a shoulder stays as it was posed, and only its swing
//! is stopped. Each bone turns about its own start, so it keeps its length; the bones below it turn with it.

use std::sync::Arc;

use styk_doc::Value;

use crate::rig::{quat_multiply, quat_rotate, spatial_point, SpatialFrame};

/// What a figure's hair needs, by segment index.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct HairPlan {
    /// Parents first: a bone, the place of its parent in this list (`u32::MAX` when its parent is not in it), and
    /// whether it keeps out of the body (a bone below a swaying bone only follows it).
    pub chain: Vec<(u32, u32, bool)>,
    /// The body bones it stays out of, and how thick the body is about each (figure units).
    pub colliders: Vec<(u32, f64)>,
}

impl HairPlan {
    /// `spatialMesh.hair` (`{bones: [segment id, parent segment id or 0, keeps out]..., colliders: [segment id,
    /// thickness]...}`, checked by the loader) for a figure whose segment ids are found with `index_of`.
    pub fn compile(hair: &Value, index_of: &dyn Fn(u32) -> Option<u32>) -> Option<Arc<HairPlan>> {
        let numbers = |key: &str| hair.get(key).and_then(Value::numbers).unwrap_or_default();
        let whole = |v: f64| (v.is_finite() && v > 0.0 && v.fract() == 0.0 && v <= u32::MAX as f64).then_some(v as u32);
        let mut chain: Vec<(u32, u32, bool)> = Vec::new();
        for bone in numbers("bones").chunks_exact(3) {
            let Some(index) = whole(bone[0]).and_then(index_of) else { continue };
            let parent = whole(bone[1]).and_then(index_of).and_then(|p| chain.iter().position(|&(i, _, _)| i == p)).map_or(u32::MAX, |p| p as u32);
            chain.push((index, parent, bone[2] == 1.0));
        }
        let colliders: Vec<(u32, f64)> = numbers("colliders")
            .chunks_exact(2)
            .filter_map(|c| Some((whole(c[0]).and_then(index_of)?, c[1])))
            .filter(|&(i, r)| r.is_finite() && r > 0.0 && !chain.iter().any(|&(c, _, _)| c == i))
            .collect();
        (chain.iter().any(|&(_, _, keep)| keep) && !colliders.is_empty()).then(|| Arc::new(HairPlan { chain, colliders }))
    }
}

/// A move of figure space: turn by a quaternion, then shift.
type Move = ([f64; 4], [f64; 3]);

fn sub(a: [f64; 3], b: [f64; 3]) -> [f64; 3] { [a[0] - b[0], a[1] - b[1], a[2] - b[2]] }
fn add(a: [f64; 3], b: [f64; 3]) -> [f64; 3] { [a[0] + b[0], a[1] + b[1], a[2] + b[2]] }
fn scaled(a: [f64; 3], s: f64) -> [f64; 3] { [a[0] * s, a[1] * s, a[2] * s] }
fn dot(a: [f64; 3], b: [f64; 3]) -> f64 { a[0] * b[0] + a[1] * b[1] + a[2] * b[2] }
fn length(a: [f64; 3]) -> f64 { dot(a, a).sqrt() }

/// A bone's two ends in figure space.
pub fn ends(f: &SpatialFrame) -> ([f64; 3], [f64; 3]) {
    (spatial_point(f, f.origin), spatial_point(f, add(f.origin, scaled(f.axis, f.length))))
}

/// The point of segment `a`–`b` nearest `p`.
fn nearest(p: [f64; 3], a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    let ab = sub(b, a);
    let span = dot(ab, ab);
    let t = if span > 1e-12 { (dot(sub(p, a), ab) / span).clamp(0.0, 1.0) } else { 0.0 };
    add(a, scaled(ab, t))
}

/// The turn that carries direction `from` onto direction `to`.
fn turn_between(from: [f64; 3], to: [f64; 3]) -> [f64; 4] {
    let (u, v) = (scaled(from, 1.0 / length(from)), scaled(to, 1.0 / length(to)));
    let c = dot(u, v);
    if c < -0.999_999 {
        // Half a turn: about any line across the bone.
        let side = if u[0].abs() < 0.9 { [1.0, 0.0, 0.0] } else { [0.0, 1.0, 0.0] };
        let axis = [u[1] * side[2] - u[2] * side[1], u[2] * side[0] - u[0] * side[2], u[0] * side[1] - u[1] * side[0]];
        let n = length(axis);
        return [axis[0] / n, axis[1] / n, axis[2] / n, 0.0];
    }
    let axis = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    let q = [axis[0], axis[1], axis[2], 1.0 + c];
    let n = (q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]).sqrt();
    [q[0] / n, q[1] / n, q[2] / n, q[3] / n]
}

/// `f` carried by `m` (its turn and move; its dual quaternion with them).
fn moved(f: SpatialFrame, (q, t): Move) -> SpatialFrame {
    let q2 = quat_multiply(q, f.q);
    let t2 = add(quat_rotate(q, f.t), t);
    SpatialFrame { q: q2, t: t2, dual: quat_multiply([t2[0], t2[1], t2[2], 0.0], q2).map(|n| n * 0.5), ..f }
}

/// `outer` after `inner`.
fn then(outer: Move, inner: Move) -> Move {
    (quat_multiply(outer.0, inner.0), add(quat_rotate(outer.0, inner.1), outer.1))
}

/// Keeps the hair of `plan` out of the body: `frames` is the pose as swung, `rest` the same pose as keyed (both by
/// segment index). Only bones of the chain change.
pub fn collide(plan: &HairPlan, frames: &mut [Option<SpatialFrame>], rest: &[Option<SpatialFrame>]) {
    let frame = |list: &[Option<SpatialFrame>], i: u32| list.get(i as usize).copied().flatten();
    // The body as swung and as keyed: the same, since its bones do not sway.
    let capsules: Vec<(([f64; 3], [f64; 3]), ([f64; 3], [f64; 3]), f64)> = plan
        .colliders
        .iter()
        .filter_map(|&(i, r)| Some((ends(&frame(frames, i)?), ends(&frame(rest, i).or(frame(frames, i))?), r)))
        .collect();
    let mut moves: Vec<Option<Move>> = vec![None; plan.chain.len()];
    for (k, &(i, parent, keeps_out)) in plan.chain.iter().enumerate() {
        let Some(mut f) = frame(frames, i) else { continue };
        let mut carried = moves.get(parent as usize).copied().flatten();
        if let Some(m) = carried {
            f = moved(f, m);
        }
        if keeps_out {
            if let Some(posed) = frame(rest, i) {
                let (start, tip) = ends(&f);
                let (_, posed_tip) = ends(&posed);
                let reach = length(sub(tip, start));
                let mut p = tip;
                // Out of every capsule, then back to the bone's length, a few times over: it settles on the outside
                // (and where two capsules meet, a neck between the head and the chest).
                for _ in 0..8 {
                    for &((a, b), (ra, rb), r) in &capsules {
                        let allowed = r.min(length(sub(posed_tip, nearest(posed_tip, ra, rb))));
                        let c = nearest(p, a, b);
                        let d = sub(p, c);
                        let distance = length(d);
                        if distance < allowed && distance > 1e-9 {
                            p = add(c, scaled(d, allowed / distance));
                        }
                    }
                    // The bone keeps its length: the tip goes round its start.
                    let from = sub(p, start);
                    if length(from) > 1e-9 {
                        p = add(start, scaled(from, reach / length(from)));
                    }
                }
                if reach > 1e-9 && length(sub(p, tip)) > 1e-9 {
                    let q = turn_between(sub(tip, start), sub(p, start));
                    let about: Move = (q, sub(start, quat_rotate(q, start)));
                    f = moved(f, about);
                    carried = Some(match carried {
                        Some(m) => then(about, m),
                        None => about,
                    });
                }
            }
        }
        frames[i as usize] = Some(f);
        moves[k] = carried;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A bone from `start` along `axis` (bind space is figure space: no turn yet), `len` long.
    fn bone(start: [f64; 3], axis: [f64; 3], len: f64) -> SpatialFrame {
        SpatialFrame { q: [0.0, 0.0, 0.0, 1.0], t: [0.0; 3], origin: start, axis, length: len, stretch: 1.0, ..Default::default() }
    }

    fn turned(f: SpatialFrame, angle: f64) -> SpatialFrame {
        // About the z axis through the bone's start.
        let q = [0.0, 0.0, (angle / 2.0).sin(), (angle / 2.0).cos()];
        moved(f, (q, sub(f.origin, quat_rotate(q, f.origin))))
    }

    /// A body bone (index 0) standing up from the origin, 10 thick, and a hair bone (1) hanging beside it from its top,
    /// with a lock (2) below it.
    fn scene(swing: f64) -> (HairPlan, Vec<Option<SpatialFrame>>, Vec<Option<SpatialFrame>>) {
        let body = bone([0.0, 0.0, 0.0], [0.0, -1.0, 0.0], 40.0);
        let hair = bone([12.0, -40.0, 0.0], [0.0, 1.0, 0.0], 20.0);
        let lock = bone([12.0, -20.0, 0.0], [0.0, 1.0, 0.0], 10.0);
        let plan = HairPlan { chain: vec![(1, u32::MAX, true), (2, 0, false)], colliders: vec![(0, 10.0)] };
        let rest = vec![Some(body), Some(hair), Some(lock)];
        // The swing turns the hair, and the lock with it, about the hair's start (toward the body when positive).
        let q = [0.0, 0.0, (swing / 2.0).sin(), (swing / 2.0).cos()];
        let swing_move: Move = (q, sub(hair.origin, quat_rotate(q, hair.origin)));
        let swung = vec![Some(body), Some(moved(hair, swing_move)), Some(moved(lock, swing_move))];
        (plan, swung, rest)
    }

    fn distance_to_body(f: &SpatialFrame) -> f64 {
        let (_, tip) = ends(f);
        length(sub(tip, nearest(tip, [0.0, 0.0, 0.0], [0.0, -40.0, 0.0])))
    }

    #[test]
    fn a_swing_into_the_body_stops_at_its_outside_and_the_bone_keeps_its_length() {
        let (plan, mut frames, rest) = scene(0.6);
        assert!(distance_to_body(&frames[1].unwrap()) < 10.0, "the swing carries the tip into the body");
        collide(&plan, &mut frames, &rest);
        let hair = frames[1].unwrap();
        assert!((distance_to_body(&hair) - 10.0).abs() < 1e-6, "it stops at the outside: {}", distance_to_body(&hair));
        let (start, tip) = ends(&hair);
        assert!((length(sub(tip, start)) - 20.0).abs() < 1e-9 && length(sub(start, [12.0, -40.0, 0.0])) < 1e-9, "turned about its start");
        // The lock below it goes with it: it starts where the hair now ends.
        let (lock_start, _) = ends(&frames[2].unwrap());
        assert!(length(sub(lock_start, tip)) < 1e-9, "the lock follows: {lock_start:?} {tip:?}");
    }

    #[test]
    fn a_swing_away_from_the_body_and_the_pose_as_keyed_stay_as_they_are() {
        let (plan, mut frames, rest) = scene(-0.4);
        let before = frames.clone();
        collide(&plan, &mut frames, &rest);
        assert_eq!(ends(&frames[1].unwrap()), ends(&before[1].unwrap()));
        // Keyed close to the body (2 from it, inside its outside): the hair is not pushed out, only kept from going
        // deeper.
        let close = bone([2.0, -40.0, 0.0], [0.0, 1.0, 0.0], 20.0);
        let plan = HairPlan { chain: vec![(1, u32::MAX, true)], colliders: vec![(0, 10.0)] };
        let body = bone([0.0, 0.0, 0.0], [0.0, -1.0, 0.0], 40.0);
        let mut still = vec![Some(body), Some(close)];
        collide(&plan, &mut still, &[Some(body), Some(close)]);
        assert_eq!(ends(&still[1].unwrap()), ends(&close));
        let mut deeper = vec![Some(body), Some(turned(close, 0.05))];
        assert!(distance_to_body(&deeper[1].unwrap()) < distance_to_body(&close), "the swing goes deeper");
        collide(&plan, &mut deeper, &[Some(body), Some(close)]);
        assert!((distance_to_body(&deeper[1].unwrap()) - distance_to_body(&close)).abs() < 1e-6, "no deeper than keyed");
    }

    #[test]
    fn a_plan_reads_its_bones_and_needs_something_to_stay_out_of() {
        let index_of = |id: u32| (1..=3).contains(&id).then(|| id - 1);
        let read = |text: &str| HairPlan::compile(&styk_doc::json::parse(text.as_bytes()).unwrap(), &index_of);
        let plan = read(r#"{"bones":[2,0,1,3,2,0],"colliders":[1,10]}"#).unwrap();
        assert_eq!(*plan, HairPlan { chain: vec![(1, u32::MAX, true), (2, 0, false)], colliders: vec![(0, 10.0)] });
        assert!(read(r#"{"bones":[2,0,0],"colliders":[1,10]}"#).is_none(), "nothing keeps out");
        assert!(read(r#"{"bones":[2,0,1],"colliders":[2,10]}"#).is_none(), "a hair bone is not its own body");
    }
}
