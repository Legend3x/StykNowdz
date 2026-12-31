//! Bendy bones (StykNowdz; docs/BLENDER-LITE.md "Bendy bones"), as Blender's B-Bones: a 3D bone cut into segments
//! (`_stykBendy`) curves between its two ends instead of staying straight, so a tail, a hose arm, hair or a spine bends
//! smoothly. Its ends stay where the joints put them: only the skin along it follows the curve.
//!
//! Two bendy bones in a row, the second starting where the first ends, share the curve: at their joint both are turned
//! halfway between them. A bone that is not bendy keeps its sharp joint, so a chain curves only where it is set to.
//!
//! One of two copies of the formulas: the stage uses this one, 3D Nowdz's Pose preview src/bendy-bones.mjs, step for step
//! the same (tests/bendy-bones.test.mjs compares them).

use styk_doc::Value;

use crate::rig::{quat_multiply, quat_rotate, SpatialFrame};

/// The most segments a bone may have.
pub const MOST: u32 = 32;
/// The most a curve's ease may be.
pub const EASE_MOST: f64 = 2.0;
/// How long a curve's handles are, as a part of the bone, so that a bend of equal bones is about round (Blender's).
const HANDLE: f64 = 0.390464;
/// How far apart two joints may lie and still be one, as a part of the first bone's length.
const TOUCHING: f64 = 0.01;

/// One bendy bone of a figure, by segment index.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct BendyBone {
    pub bone: u32,
    pub segments: u32,
    /// How far the curve reaches into the bone from its start and its end: 1 is a round bend, 0 keeps that end straight.
    pub ease: [f64; 2],
    /// The bendy bones before and after it that it shares its bend with.
    pub previous: Option<u32>,
    pub next: Option<u32>,
}

fn add(a: [f64; 3], b: [f64; 3], s: f64) -> [f64; 3] {
    [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s]
}

fn sub(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

fn dot(a: [f64; 3], b: [f64; 3]) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn size(a: [f64; 3]) -> f64 {
    dot(a, a).sqrt()
}

fn same(a: [f64; 4], b: [f64; 4]) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]
}

/// Part `s` of the way from turn `a` to turn `b`, the short way round.
fn between(a: [f64; 4], b: [f64; 4], s: f64) -> [f64; 4] {
    let t = if same(a, b) < 0.0 { -s } else { s };
    let q: [f64; 4] = std::array::from_fn(|i| a[i] * (1.0 - s) + b[i] * t);
    let n = same(q, q).sqrt();
    if n > 1e-9 { q.map(|v| v / n) } else { a }
}

/// The least turn that carries direction `a` onto `b` (none for opposite ones).
fn turn_to(a: [f64; 3], b: [f64; 3]) -> [f64; 4] {
    let d = dot(a, b);
    if d < -0.999999 {
        return [0.0, 0.0, 0.0, 1.0];
    }
    let q = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0], 1.0 + d];
    let n = same(q, q).sqrt();
    q.map(|v| v / n)
}

/// `rigidDual` (src/skinning.mjs): the dual part of "turn by `q`, then move by `t`".
fn rigid_dual([x, y, z, w]: [f64; 4], [tx, ty, tz]: [f64; 3]) -> [f64; 4] {
    [(tx * w + ty * z - tz * y) * 0.5, (-tx * z + ty * w + tz * x) * 0.5, (tx * y - ty * x + tz * w) * 0.5, (-tx * x - ty * y - tz * z) * 0.5]
}

/// `_stykBendy` as stored, `{segments, easeIn?, easeOut?}`: none for a bone of one segment, or one that says nonsense.
fn setting(segment: &Value) -> Option<(u32, [f64; 2])> {
    let bendy = segment.get("_stykBendy")?;
    let segments = bendy.get("segments").and_then(Value::as_f64).filter(|s| s.is_finite() && *s >= 2.0)?;
    let ease = |key: &str| bendy.get(key).and_then(Value::as_f64).filter(|e| e.is_finite()).unwrap_or(1.0).clamp(0.0, EASE_MOST);
    Some((segments.min(MOST as f64) as u32, [ease("easeIn"), ease("easeOut")]))
}

/// A figure's bendy bones, from its segments as stored: each with those it shares its bend with. Of several that start
/// where a bone ends, the one that goes on most nearly straight is its next; the others keep a sharp joint.
pub fn compile(segments: &[Value]) -> Vec<BendyBone> {
    struct Rest {
        id: f64,
        parent: f64,
        head: [f64; 3],
        tail: [f64; 3],
    }
    let mut rests: Vec<Rest> = Vec::new();
    let mut out: Vec<BendyBone> = Vec::new();
    for (index, segment) in segments.iter().enumerate() {
        let Some((count, ease)) = setting(segment) else { continue };
        let Some(spatial) = segment.get("_stykRig").and_then(|rig| rig.get("spatial")) else { continue };
        let place = |key: &str| spatial.get(key).and_then(Value::numbers).filter(|p| p.len() == 3 && p.iter().all(|v| v.is_finite())).map(|p| [p[0], p[1], p[2]]);
        let (Some(head), Some(tail)) = (place("origin"), place("tip")) else { continue };
        let Some(id) = segment.get("segment_id").and_then(Value::as_f64) else { continue };
        if size(sub(tail, head)) < 1e-9 {
            continue;
        }
        rests.push(Rest { id, parent: spatial.get("parent").and_then(Value::as_f64).unwrap_or(0.0), head, tail });
        out.push(BendyBone { bone: index as u32, segments: count, ease, previous: None, next: None });
    }
    for i in 0..rests.len() {
        let bone = &rests[i];
        let along = sub(bone.tail, bone.head);
        let length = size(along);
        let mut best: Option<(f64, usize)> = None;
        for (k, child) in rests.iter().enumerate() {
            if k == i || child.parent != bone.id || size(sub(child.head, bone.tail)) > length * TOUCHING {
                continue;
            }
            let on = sub(child.tail, child.head);
            let straight = dot(along, on) / (length * size(on));
            if best.is_none_or(|(most, _)| straight > most) {
                best = Some((straight, k));
            }
        }
        if let Some((_, next)) = best {
            out[i].next = Some(out[next].bone);
            out[next].previous = Some(out[i].bone);
        }
    }
    out
}

/// The curve of one bendy bone in a pose: how a point is moved at each of its segments' ends.
#[derive(Clone, Debug)]
pub(crate) struct Bend {
    origin: [f64; 3],
    axis: [f64; 3],
    length: f64,
    /// How far along the bone at rest each end lies, 0 to 1.
    knots: Vec<f64>,
    /// The turn there and its dual part.
    steps: Vec<([f64; 4], [f64; 4])>,
}

/// The curve of `plan`'s bone, whose frame is `frame`, or none when it is straight. `turn` gives another bone's turn, and
/// `bind` places a point as the bone's proportions and stretch have it, before its turn and move. `amount` is how much of
/// the curve the pose has (`styk_eval::doc::Object::bend_amount`): none at 0, all of it at 1.
pub(crate) fn bend(plan: &BendyBone, amount: f64, frame: &SpatialFrame, turn: impl Fn(u32) -> Option<[f64; 4]>, bind: impl Fn([f64; 3]) -> [f64; 3]) -> Option<Bend> {
    let SpatialFrame { q: own, t, origin, axis, length, .. } = *frame;
    if length.is_nan() || length <= 1e-9 || amount <= 0.0 {
        return None;
    }
    let ease = plan.ease.map(|ease| ease * amount);
    let joint = |other: Option<u32>, ease: f64| other.and_then(&turn).map_or(own, |q| between(own, between(own, q, 0.5), ease.min(1.0)));
    let (start, end) = (joint(plan.previous, ease[0]), joint(plan.next, ease[1]));
    if 1.0 - same(own, start).abs() < 1e-12 && 1.0 - same(own, end).abs() < 1e-12 {
        return None;
    }
    let posed = |p: [f64; 3]| add(quat_rotate(own, bind(p)), t, 1.0);
    let (head, tail) = (posed(origin), posed(add(origin, axis, length)));
    let chord = size(sub(tail, head));
    let (kin, kout) = (HANDLE * ease[0], HANDLE * ease[1]);
    if chord.is_nan() || chord <= 1e-9 {
        return None;
    }
    let p1 = add(head, quat_rotate(start, axis), chord * kin);
    let p2 = add(tail, quat_rotate(end, axis), -chord * kout);
    let mut knots = Vec::with_capacity(plan.segments as usize + 1);
    let mut steps: Vec<([f64; 4], [f64; 4])> = Vec::with_capacity(plan.segments as usize + 1);
    for i in 0..=plan.segments {
        let s = i as f64 / plan.segments as f64;
        let r = 1.0 - s;
        let (a, b, c, d) = (r * r * r, 3.0 * r * r * s, 3.0 * r * s * s, s * s * s);
        let point: [f64; 3] = std::array::from_fn(|k| head[k] * a + p1[k] * b + p2[k] * c + tail[k] * d);
        let knot = b * kin + c * (1.0 - kout) + d;
        // Which way the curve runs here; at an end with no handle, just inside it.
        let way = |at: f64| -> [f64; 3] {
            let u = 1.0 - at;
            std::array::from_fn(|k| u * u * (p1[k] - head[k]) + 2.0 * u * at * (p2[k] - p1[k]) + at * at * (tail[k] - p2[k]))
        };
        let mut along = way(s);
        if size(along) < chord * 1e-6 {
            along = way(s.clamp(0.001, 0.999));
        }
        let span = size(along);
        let lean = between(start, end, s);
        let mut q = quat_multiply(turn_to(quat_rotate(lean, axis), along.map(|v| v / span)), lean);
        if steps.last().is_some_and(|(last, _)| same(q, *last) < 0.0) {
            q = q.map(|v| -v);
        }
        let shift = sub(point, quat_rotate(q, bind(add(origin, axis, length * knot))));
        knots.push(knot);
        steps.push((q, rigid_dual(q, shift)));
    }
    Some(Bend { origin, axis, length, knots, steps })
}

impl Bend {
    /// How the bone moves a point at `p` at rest: a turn and its dual part, between the two segment ends it lies between.
    pub(crate) fn motion(&self, p: [f64; 3]) -> ([f64; 4], [f64; 4]) {
        let u = (dot(sub(p, self.origin), self.axis) / self.length).clamp(0.0, 1.0);
        let mut i = 0;
        while i + 2 < self.knots.len() && u > self.knots[i + 1] {
            i += 1;
        }
        let s = (u - self.knots[i]) / (self.knots[i + 1] - self.knots[i]);
        let ((qa, da), (qb, db)) = (self.steps[i], self.steps[i + 1]);
        let q: [f64; 4] = std::array::from_fn(|k| qa[k] + (qb[k] - qa[k]) * s);
        let d: [f64; 4] = std::array::from_fn(|k| da[k] + (db[k] - da[k]) * s);
        let n = same(q, q).sqrt();
        let q @ [x, y, z, w] = q.map(|v| v / n);
        let [dx, dy, dz, dw] = d.map(|v| v / n);
        let t = [2.0 * (-dw * x + dx * w - dy * z + dz * y), 2.0 * (-dw * y + dx * z + dy * w - dz * x), 2.0 * (-dw * z - dx * y + dy * x + dz * w)];
        (q, rigid_dual(q, t))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::spatial::move_by_dual;

    fn about_z(degrees: f64) -> [f64; 4] {
        let half = degrees.to_radians() / 2.0;
        [0.0, 0.0, half.sin(), half.cos()]
    }

    fn close(a: [f64; 3], b: [f64; 3], within: f64) -> bool {
        size(sub(a, b)) < within
    }

    /// Two bones of 100 in a row along X, the first still, the second turned about the joint, and their curves.
    fn elbow(degrees: f64, ease: [f64; 2]) -> [(SpatialFrame, Bend); 2] {
        let frame = |x: f64, q: [f64; 4]| {
            let origin = [x, 0.0, 0.0];
            let t = sub(origin, quat_rotate(q, origin));
            SpatialFrame { q, t, dual: rigid_dual(q, t), origin, axis: [1.0, 0.0, 0.0], length: 100.0, stretch: 1.0, ..SpatialFrame::default() }
        };
        let frames = [frame(0.0, about_z(0.0)), frame(100.0, about_z(degrees))];
        let turn = |i: u32| Some(frames[i as usize].q);
        let bone = |bone: u32| BendyBone { bone, segments: 8, ease, previous: (bone == 1).then_some(0), next: (bone == 0).then_some(1) };
        [0, 1].map(|i| (frames[i], bend(&bone(i as u32), 1.0, &frames[i], turn, |p| p).expect("it curves")))
    }

    fn moved(curve: &Bend, p: [f64; 3]) -> [f64; 3] {
        let (q, d) = curve.motion(p);
        move_by_dual(q, d, p)
    }

    #[test]
    fn a_bent_pair_curves_through_its_joint_with_its_ends_where_they_were() {
        let [(first, a), (second, b)] = elbow(90.0, [1.0, 1.0]);
        let rigid = |f: &SpatialFrame, p: [f64; 3]| add(quat_rotate(f.q, p), f.t, 1.0);
        for (f, curve, x) in [(&first, &a, 0.0), (&first, &a, 100.0), (&second, &b, 100.0), (&second, &b, 200.0)] {
            assert!(close(moved(curve, [x, 0.0, 0.0]), rigid(f, [x, 0.0, 0.0]), 1e-9), "the end at {x} stays on its joint");
        }
        // Skin beside the joint is moved alike by both, so nothing tears or pinches there.
        for y in [-15.0, 0.0, 15.0] {
            assert!(close(moved(&a, [100.0, y, 4.0]), moved(&b, [100.0, y, 4.0]), 1e-9), "both bones meet at {y}");
        }
        // Halfway along, the first bone has left its straight line, away from the bend, and the second mirrors it.
        assert!(moved(&a, [60.0, 0.0, 0.0])[1] < -2.0, "{:?}", moved(&a, [60.0, 0.0, 0.0]));
        // Far from the joint the first bone still runs straight.
        let (q, _) = a.motion([0.0, 0.0, 0.0]);
        assert!(same(q, first.q).abs() > 1.0 - 1e-9);
        // A round tube keeps its thickness all along.
        for i in 0..=20 {
            let x = i as f64 * 5.0;
            let across = size(sub(moved(&a, [x, 10.0, 0.0]), moved(&a, [x, -10.0, 0.0])));
            assert!((across - 20.0).abs() < 1e-6, "{across} at {x}");
        }
    }

    #[test]
    fn ease_0_keeps_the_joint_sharp_and_a_straight_pair_has_no_curve() {
        let frame = SpatialFrame { q: about_z(0.0), axis: [1.0, 0.0, 0.0], length: 100.0, stretch: 1.0, ..SpatialFrame::default() };
        let bone = |ease: f64| BendyBone { bone: 0, segments: 8, ease: [ease; 2], previous: None, next: Some(1) };
        assert!(bend(&bone(1.0), 1.0, &frame, |_| Some(about_z(0.0)), |p| p).is_none());
        assert!(bend(&bone(0.0), 1.0, &frame, |_| Some(about_z(90.0)), |p| p).is_none());
        assert!(bend(&bone(1.0), 1.0, &frame, |_| Some(about_z(90.0)), |p| p).is_some());
    }

    #[test]
    fn a_pose_with_less_of_the_curve_bends_less_and_with_none_of_it_not_at_all() {
        let frame = SpatialFrame { q: about_z(0.0), axis: [1.0, 0.0, 0.0], length: 100.0, stretch: 1.0, ..SpatialFrame::default() };
        let bone = BendyBone { bone: 0, segments: 8, ease: [1.0; 2], previous: None, next: Some(1) };
        // How far the middle of the bone leaves the straight line.
        let off = |amount: f64| bend(&bone, amount, &frame, |_| Some(about_z(90.0)), |p| p).map_or(0.0, |curve| moved(&curve, [60.0, 0.0, 0.0])[1].abs());
        assert_eq!(off(0.0), 0.0);
        let all: Vec<f64> = [0.02, 0.25, 0.5, 0.75, 1.0].map(off).to_vec();
        assert!(all[0] < 0.1 && all.windows(2).all(|pair| pair[0] < pair[1]), "{all:?}");
    }

    #[test]
    fn bones_that_touch_share_a_bend_and_the_straightest_goes_on() {
        let segment = |id: u32, parent: u32, from: [i32; 2], to: [i32; 2], bendy: &str| {
            format!(r#"{{"segment_id":{id},"_stykRig":{{"spatial":{{"parent":{parent},"origin":[{},{},0],"tip":[{},{},0]}}}}{bendy}}}"#, from[0], from[1], to[0], to[1])
        };
        let on = r#","_stykBendy":{"segments":6}"#;
        // A chest with a neck and a shoulder, both bendy; a head that is not; a bone that starts elsewhere.
        let list = [segment(1, 0, [0, 0], [0, 100], on), segment(2, 1, [0, 100], [90, 110], on), segment(3, 1, [0, 100], [5, 150], r#","_stykBendy":{"segments":99,"easeIn":0.5,"easeOut":7}"#), segment(4, 3, [5, 150], [5, 200], ""), segment(5, 3, [40, 150], [40, 200], on), segment(6, 4, [5, 200], [5, 240], r#","_stykBendy":{"segments":1}"#)];
        let value = styk_doc::json::parse(format!("[{}]", list.join(",")).as_bytes()).unwrap();
        let bones = compile(&value.elements().unwrap().into_iter().collect::<Vec<_>>());
        assert_eq!(bones.iter().map(|b| (b.bone, b.previous, b.next)).collect::<Vec<_>>(), vec![(0, None, Some(2)), (1, None, None), (2, Some(0), None), (4, None, None)]);
        assert_eq!((bones[2].segments, bones[2].ease), (32, [0.5, 2.0]));
    }
}
