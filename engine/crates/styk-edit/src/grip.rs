//! Holding a prop (StykNowdz, docs/BLENDER-LITE.md "Holding a prop"; src/prop-grip.mjs): several 3D joints posed and
//! several slides moved as one edit, as a hand closes on a handle. Poses are each joint's own bend, turn and pitch
//! (`getSpatialPose`), read from and written to the angle channels every pose uses: there is no other state.

use styk_doc::{Obj, Value};
use styk_math::{atan2, cos, sin};

use crate::{EditError, Editor};

/// A joint (its segment id) and its own bend, turn and pitch, from its parent.
#[derive(Clone, Copy)]
pub(crate) struct JointPose {
    id: f64,
    pose: [f64; 3],
}

fn number(value: &Value, key: &str) -> f64 {
    value.get(key).and_then(Value::as_f64).unwrap_or(f64::NAN)
}
fn wrap(a: f64) -> f64 {
    atan2(sin(a), cos(a))
}
fn bad_pose() -> EditError {
    EditError::Invalid("errors.editorSpatial.chooseAFiniteJointRotation".into())
}

/// `[[id, bend, turn, pitch], …]`, a joint after the one it hangs from.
pub(crate) fn joint_poses(value: Option<&Value>) -> Result<Vec<JointPose>, EditError> {
    let Some(items) = value.filter(|v| v.truthy()) else { return Ok(Vec::new()) };
    let items = items.elements().ok_or_else(bad_pose)?;
    items
        .iter()
        .map(|item| {
            let at = |i: usize| item.item(i).and_then(|v| v.as_f64()).filter(|n| n.is_finite() && n.abs() <= 1e6).ok_or_else(bad_pose);
            Ok(JointPose { id: at(0)?, pose: [at(1)?, at(2)?, at(3)?] })
        })
        .collect()
}

/// The channels of joint `id`: its index, its 3D parent's, and its turn and tilt controls'.
struct Channels {
    joint: usize,
    parent: Option<usize>,
    turn: usize,
    pitch: usize,
}

fn channels(segments: &[Value], id: f64) -> Option<Channels> {
    let find = |id: f64| segments.iter().position(|s| number(s, "segment_id") == id);
    let joint = find(id)?;
    let spatial = segments[joint].path(&["_stykRig", "spatial"]).filter(|s| s.get("origin").is_some_and(Value::truthy))?;
    Some(Channels { joint, parent: find(number(spatial, "parent")), turn: find(number(spatial, "turn"))?, pitch: find(number(spatial, "pitch"))? })
}

/// An object's angles seen from its figure's own turn: `rotation` (`Editor::choice_rotation`) and which way it faces.
struct Seen<'a> {
    segments: &'a [Value],
    rotation: f64,
    sign: f64,
}

impl Seen<'_> {
    fn rest(&self, i: usize) -> f64 {
        number(&self.segments[i], "angle_rad")
    }
    fn relative(&self, angles: &[f64], i: usize) -> f64 {
        (angles.get(i).copied().unwrap_or(f64::NAN) - self.rotation) * self.sign - self.rest(i)
    }
    fn pose(&self, angles: &[f64], at: &Channels) -> [f64; 3] {
        let parent = at.parent.map_or(0.0, |p| self.relative(angles, p));
        [self.relative(angles, at.joint) - parent, self.relative(angles, at.turn), self.relative(angles, at.pitch)]
    }
}

fn angles_of(record: &Obj) -> Vec<f64> {
    record.get("angles").and_then(Value::numbers).unwrap_or_default()
}
fn sign_of(record: &Obj) -> f64 {
    if record.get("image_text_flags").is_some_and(Value::truthy) { -1.0 } else { 1.0 }
}

/// Whether every joint of `poses` stands as it says.
pub(crate) fn stands(record: &Obj, segments: &[Value], rotation: f64, poses: &[JointPose]) -> bool {
    let (seen, angles) = (Seen { segments, rotation, sign: sign_of(record) }, angles_of(record));
    poses.iter().all(|p| channels(segments, p.id).is_some_and(|at| seen.pose(&angles, &at).iter().zip(p.pose).all(|(a, b)| wrap(a - b).abs() < 1e-4)))
}

/// Poses the joints: each turned the short way to its pose, with everything that hangs from it.
pub(crate) fn pose_joints(record: &mut Obj, segments: &[Value], rotation: f64, poses: &[JointPose]) -> Result<(), EditError> {
    let seen = Seen { segments, rotation, sign: sign_of(record) };
    let mut angles = angles_of(record);
    if angles.len() != segments.len() {
        return Err(bad_pose());
    }
    for joint in poses {
        let at = channels(segments, joint.id).ok_or_else(bad_pose)?;
        let now = seen.pose(&angles, &at);
        let by = |k: usize| wrap(joint.pose[k] - now[k]) * seen.sign;
        let (bend, turn, pitch) = (by(0), by(1), by(2));
        let mut branch = vec![at.joint];
        let mut next = 0;
        while next < branch.len() {
            let id = number(&segments[branch[next]], "segment_id");
            for (i, s) in segments.iter().enumerate() {
                if number(s, "parent_id") == id && !branch.contains(&i) {
                    branch.push(i);
                }
            }
            next += 1;
        }
        for i in branch {
            angles[i] += bend;
        }
        angles[at.turn] += turn;
        angles[at.pitch] += pitch;
    }
    if !angles.iter().all(|a| a.is_finite()) {
        return Err(bad_pose());
    }
    record.set("angles", Value::nums(&angles));
    Ok(())
}

/// Hands that open or close as a prop changes place (`setPropPlace`'s `fingers`: `[{from, to}, …]`): each poses `to`
/// only where its joints still stand as `from` says, so fingers posed by hand stay.
pub(crate) fn hands(value: Option<&Value>) -> Result<Vec<(Vec<JointPose>, Vec<JointPose>)>, EditError> {
    let Some(items) = value.filter(|v| v.truthy()) else { return Ok(Vec::new()) };
    let items = items.elements().ok_or_else(bad_pose)?;
    items.iter().map(|hand| Ok((joint_poses(hand.get("from"))?, joint_poses(hand.get("to"))?))).collect()
}

impl Editor {
    /// `setGrip({joints, slides})`: the selected figure's 3D joints `[[id, bend, turn, pitch], …]` posed and its slides
    /// `[[id, travel], …]` moved (held to their range), at the playhead, in one posed edit.
    pub(crate) fn set_grip(&mut self, grip: &Value) -> Result<bool, EditError> {
        let Some((slot, object)) = self.object()? else { return Ok(false) };
        let figure = self.figure_value(&object);
        if figure.is_null() {
            return Ok(false);
        }
        let joints = joint_poses(grip.get("joints"))?;
        let segments: Vec<Value> = figure.get("segments").and_then(Value::elements).map(|e| e.iter().collect()).unwrap_or_default();
        let mut slides: Vec<(usize, f64)> = Vec::new();
        if let Some(items) = grip.get("slides").filter(|v| v.truthy()) {
            for item in items.elements().ok_or_else(bad_pose)?.iter() {
                let at = |i: usize| item.item(i).and_then(|v| v.as_f64()).filter(|n| n.is_finite()).ok_or_else(bad_pose);
                let (id, travel) = (at(0)?, at(1)?);
                let index = segments.iter().position(|s| number(s, "segment_id") == id).ok_or_else(bad_pose)?;
                let motion = segments[index].path(&["_stykRig", "spatial", "motion"]).filter(|m| m.get("type").and_then(Value::as_str) == Some("slide")).ok_or_else(bad_pose)?;
                slides.push((index, number(&segments[index], "length") + travel.max(number(motion, "min")).min(number(motion, "max"))));
            }
        }
        if joints.iter().any(|j| channels(&segments, j.id).is_none()) {
            return Err(bad_pose());
        }
        let rest: Vec<f64> = segments.iter().map(|s| number(s, "length")).collect();
        let lengths = |record: &Obj| {
            if record.get("len_flag").is_some_and(Value::truthy) { record.get("lengths").and_then(Value::numbers).unwrap_or_default() } else { rest.clone() }
        };
        let rotation = self.choice_rotation(&figure, &object)?;
        let unchanged = object.as_obj().is_some_and(|record| {
            let now = lengths(record);
            stands(record, &segments, rotation, &joints) && slides.iter().all(|&(i, length)| now.get(i).is_some_and(|n| (n - length).abs() < 1e-9))
        });
        if unchanged {
            return Ok(false);
        }
        self.object_edit_with("Change grip", true, |editor| {
            let pose = Value::object(editor.frame_object_mut(slot).unwrap().clone());
            let rotation = editor.choice_rotation(&figure, &pose)?;
            let record = editor.frame_object_mut(slot).unwrap();
            if !joints.is_empty() {
                pose_joints(record, &segments, rotation, &joints)?;
            }
            if !slides.is_empty() {
                let mut now = lengths(record);
                for &(i, length) in &slides {
                    if let Some(n) = now.get_mut(i) {
                        *n = length;
                    }
                }
                record.set("lengths", Value::nums(&now));
                record.set("len_flag", Value::Num(1.0));
            }
            record.remove("runtime_segments");
            Ok(())
        })
    }
}
