//! Make 3D (StykNowdz; `src/editor-make-3d.mjs`, `src/spatial-convert.mjs` and
//! `src/spatial-convert-group.mjs` on `main`, docs/PSEUDO-3D-PLAN.md).
//!
//! A flat stick definition becomes 3D bones of the rig (`_stykRig.spatial`), so Rotate figure,
//! Turn / tilt, perspective and the depth key work on it. Every bone keeps its segment ID, shape,
//! colours and rest pose; at turn 0 the figure looks and poses exactly as before. Depth comes from
//! paint order ("layered": later parts face the viewer) or, for a joined group, from a side view in
//! another keyframe.
//!
//! A hidden zero-length "Figure rotation" joint is inserted first: the root bone, driven by the
//! Figure turn / tilt pair, from which every original root part hangs. Controls are hidden static
//! joints on the figure origin. Bones share one Rest pair unless they are free 3D joints, which get
//! their own pair, because posing a bone in 3D writes its controls.

use std::collections::{HashMap, HashSet};

use styk_doc::{Obj, Value};
use styk_math::{hypot, norm, sin};

use crate::record::{num, uid};
use crate::topology::{frame_at, objects_mut, places, TopologyOptions};
use crate::{EditError, Editor};

fn invalid(key: &str) -> EditError {
    EditError::Invalid(key.into())
}

fn segments_of(figure: &Value) -> Vec<Value> {
    figure.get("segments").and_then(Value::elements).map(|e| e.iter().collect()).unwrap_or_default()
}

/// `Number(value ?? 0)`.
fn number(value: &Value, key: &str) -> f64 {
    match value.get(key) {
        None | Some(Value::Null) => 0.0,
        Some(v) => v.as_f64().unwrap_or(f64::NAN),
    }
}

fn id_of(segment: &Value) -> i64 {
    number(segment, "segment_id") as i64
}

fn parent_of(segment: &Value) -> i64 {
    number(segment, "parent_id") as i64
}

/// `Number.isFinite(s.z_order) ? s.z_order : i + 1`.
fn paint_rank(segment: &Value, i: usize) -> f64 {
    match segment.get("z_order") {
        Some(Value::Num(z)) if z.is_finite() => *z,
        _ => (i + 1) as f64,
    }
}

/// `chordScale(b)`.
fn chord_scale(b: f64) -> f64 {
    if b.abs() < 1e-7 { 1.0 } else { sin(b / 2.0) / (b / 2.0) }
}

/// `FREE_JOINT_NAME`: names of parts that pose in depth on their own (whole words, any case).
fn free_joint_name(name: &str) -> bool {
    const WORDS: [&str; 22] = [
        "neck", "head", "shoulder", "upperarm", "arm", "elbow", "forearm", "hand", "wrist", "hip", "thigh", "upperleg", "leg", "knee", "shin", "lowerleg", "foot", "ankle", "chest", "torso", "spine", "waist",
    ];
    let lower = name.to_ascii_lowercase();
    let words: Vec<&str> = lower.split(|c: char| !(c.is_ascii_alphanumeric() || c == '_')).filter(|w| !w.is_empty()).collect();
    // `upper ?arm` and the like also match across one space.
    let single = |w: &str| WORDS.contains(&w);
    let spaced = lower.split(|c: char| !(c.is_ascii_alphanumeric() || c == '_' || c == ' ')).any(|run| {
        let parts: Vec<&str> = run.split(' ').collect();
        parts.windows(2).any(|pair| matches!((pair[0], pair[1]), ("upper", "arm") | ("fore", "arm") | ("upper", "leg") | ("lower", "leg")))
    });
    words.iter().any(|w| single(w)) || spaced
}

/// `make3DRefusal(figure)`: why a definition can't be made 3D, as a message key.
pub(crate) fn refusal(figure: &Value) -> Option<&'static str> {
    let segments = segments_of(figure);
    if segments.is_empty() {
        return Some("errors.spatialConvert.selectAFigureToMake3D");
    }
    if figure.path(&["_styk", "movieclip"]).is_some_and(Value::truthy) || figure.path(&["_styk", "drawing"]).is_some_and(Value::truthy) {
        return Some("errors.spatialConvert.movieclipsAndDrawingsCannotBeMade3D");
    }
    if segments.iter().any(|s| s.path(&["_stykRig", "spatial"]).is_some_and(Value::truthy)) {
        return Some("errors.spatialConvert.thisFigureIsAlready3D");
    }
    if segments.iter().any(|s| s.get("_stykRig").is_some_and(Value::truthy)) {
        return Some("errors.spatialConvert.removeRigRelationshipsBeforeMaking3D");
    }
    if figure.path(&["_styk", "spatialMesh"]).is_some_and(Value::truthy) {
        return Some("errors.spatialConvert.thisFigureIsAlready3D");
    }
    if figure.path(&["_styk", "animationOrigin"]).is_some_and(Value::truthy) {
        return Some("errors.spatialConvert.resetTheAnimationOriginBeforeMaking3D");
    }
    if segments.len() * 3 + 5 > 30000 {
        return Some("errors.spatialConvert.thisFigureHasTooManyPartsToMake3D");
    }
    None
}

/// `restPositions(figure)`: each segment's rest start and end in figure space. A bent segment
/// ends where its native arc ends: on the chord turned bend/2 from its angle, shortened by sinc(bend/2).
pub(crate) fn rest_positions(segments: &[Value]) -> Vec<([f64; 2], [f64; 2])> {
    let by_id: HashMap<i64, usize> = segments.iter().enumerate().map(|(i, s)| (id_of(s), i)).collect();
    let mut ends: HashMap<i64, [f64; 2]> = HashMap::from([(0, [0.0, 0.0])]);
    let mut out = vec![([0.0; 2], [0.0; 2]); segments.len()];
    for segment in segments {
        let mut chain = Vec::new();
        let mut seen = HashSet::new();
        let mut at = id_of(segment);
        let mut start = loop {
            if let Some(p) = ends.get(&at) {
                break *p;
            }
            match by_id.get(&at) {
                Some(&k) if seen.insert(at) => {
                    chain.push(k);
                    at = parent_of(&segments[k]);
                }
                _ => break [0.0, 0.0],
            }
        };
        for &k in chain.iter().rev() {
            let s = &segments[k];
            let bend = number(s, "bend_rad");
            let angle = number(s, "angle_rad") + bend / 2.0;
            let length = number(s, "length") * chord_scale(bend);
            let tip = [start[0] + length * styk_math::cos(angle), start[1] + length * sin(angle)];
            ends.insert(id_of(s), tip);
            out[k] = (start, tip);
            start = tip;
        }
    }
    out
}

/// `layeredDepth(figure, positions, depth)`: joint depth from paint order, centred on 0, spread
/// over `depth` × the figure's largest rest extent (+Z toward the camera).
pub(crate) fn layered_depth(segments: &[Value], positions: &[([f64; 2], [f64; 2])], depth: f64) -> HashMap<i64, f64> {
    let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for (a, b) in positions {
        for p in [a, b] {
            x0 = x0.min(p[0]);
            x1 = x1.max(p[0]);
            y0 = y0.min(p[1]);
            y1 = y1.max(p[1]);
        }
    }
    let extent = 1f64.max(x1 - x0).max(y1 - y0);
    let mut order: Vec<(f64, usize)> = segments.iter().enumerate().map(|(i, s)| (paint_rank(s, i), i)).collect();
    order.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal).then(a.1.cmp(&b.1)));
    let n = order.len();
    let step = if n > 1 { extent * depth / (n - 1) as f64 } else { 0.0 };
    let mut z = HashMap::from([(0, 0.0)]);
    for (rank, (_, i)) in order.iter().enumerate() {
        z.insert(id_of(&segments[*i]), (rank as f64 - (n as f64 - 1.0) / 2.0) * step);
    }
    z
}

/// `suggestedFreeJoints(figure)`: parts beside a sibling, and parts named like limbs.
pub(crate) fn suggested_free_joints(segments: &[Value]) -> HashSet<i64> {
    let mut children: HashMap<i64, usize> = HashMap::new();
    for s in segments {
        *children.entry(parent_of(s)).or_default() += 1;
    }
    segments
        .iter()
        .filter(|s| children.get(&parent_of(s)).copied().unwrap_or(0) >= 2 || free_joint_name(s.get("name").and_then(Value::as_str).unwrap_or("")))
        .map(id_of)
        .collect()
}

/// The ids of the controls Make 3D adds.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Controls {
    pub figure_turn: i64,
    pub figure_tilt: i64,
    pub rest_turn: i64,
}

/// `make3DDefinition`'s result: the 3D definition, the controls appended (in order) and each
/// original segment's length ratio.
pub(crate) struct Made {
    pub figure: Value,
    pub added: usize,
    pub controls: Controls,
    pub ratios: Vec<f64>,
}

fn hidden_joint(id: i64, z_order: f64, name: &str) -> Value {
    let mut s = Obj::new();
    s.set("segment_id", Value::Num(id as f64));
    s.set("parent_id", Value::Num(0.0));
    s.set("length", Value::Num(0.0));
    s.set("angle_rad", Value::Num(0.0));
    s.set("bend_rad", Value::Num(0.0));
    s.set("thickness", Value::Num(0.0));
    s.set("primitive_code", Value::Num(0.0));
    s.set("aux_code", Value::Num(1.0));
    s.set("flags", Value::Num(256.0));
    s.set("is_static", Value::Bool(true));
    s.set("segment_type", Value::str("line"));
    s.set("segment_kind", Value::str("line"));
    s.set("color_rgb", Value::nums(&[13.0, 153.0, 255.0]));
    s.set("transparency", Value::Num(0.0));
    s.set("visible", Value::Bool(false));
    s.set("z_order", Value::Num(z_order));
    s.set("name", Value::str(name));
    Value::object(s)
}

fn spatial(parent: i64, origin: [f64; 3], tip: [f64; 3], turn: i64, pitch: i64, curve: bool) -> Value {
    let mut s = Obj::new();
    s.set("parent", Value::Num(parent as f64));
    s.set("origin", Value::nums(&origin));
    s.set("tip", Value::nums(&tip));
    s.set("turn", Value::Num(turn as f64));
    s.set("pitch", Value::Num(pitch as f64));
    if curve {
        s.set("curve", Value::Bool(true));
    }
    let mut rig = Obj::new();
    rig.set("spatial", Value::object(s));
    Value::object(rig)
}

/// A joint's label for its own controls (`String(s.name || 'Joint id').slice(0, 200)`).
fn label_of(segment: &Value) -> String {
    let name = segment.get("name").and_then(Value::as_str).filter(|n| !n.is_empty()).map(str::to_string);
    name.unwrap_or_else(|| format!("Joint {}", id_of(segment))).chars().take(200).collect()
}

/// `make3DDefinition(source, {depth, freeJoints, depths})`.
pub(crate) fn make_definition(source: &Value, depth: f64, free: Option<&HashSet<i64>>, depths: Option<&HashMap<i64, f64>>) -> Result<Made, EditError> {
    if let Some(key) = refusal(source) {
        return Err(invalid(key));
    }
    if !depth.is_finite() || !(0.0..=5.0).contains(&depth) {
        return Err(invalid("errors.spatialConvert.chooseADepthBetween0And5"));
    }
    let mut segments = segments_of(source);
    let positions = rest_positions(&segments);
    let z = match depths {
        Some(given) => {
            let mut z: HashMap<i64, f64> = HashMap::from([(0, 0.0)]);
            z.extend(given.iter().filter(|(_, v)| v.is_finite()).map(|(k, v)| (*k, *v)));
            for s in &segments {
                let id = id_of(s);
                if !z.contains_key(&id) {
                    let up = z.get(&parent_of(s)).copied().unwrap_or(0.0);
                    z.insert(id, up);
                }
            }
            z
        }
        None => layered_depth(&segments, &positions, depth),
    };
    let suggested;
    let free = match free {
        Some(free) => free,
        None => {
            suggested = suggested_free_joints(&segments);
            &suggested
        }
    };
    let mut next = segments.iter().map(id_of).max().unwrap_or(0).max(0) + 1;
    let mut order = segments.iter().enumerate().map(|(i, s)| paint_rank(s, i)).fold(0f64, f64::max);
    if next + segments.len() as i64 * 2 + 5 > 65535 {
        return Err(invalid("errors.spatialConvert.thisFigureHasTooManyPartsToMake3D"));
    }
    let rotation_id = next;
    next += 1;
    let mut rotation = hidden_joint(rotation_id, 0.0, "Figure rotation");
    let mut added = Vec::new();
    let mut control = |name: &str, added: &mut Vec<Value>| {
        order += 1.0;
        added.push(hidden_joint(next, order, name));
        next += 1;
        next - 1
    };
    let figure_turn = control("Figure turn", &mut added);
    let figure_tilt = control("Figure tilt", &mut added);
    let rest_turn = control("Rest turn", &mut added);
    let rest_tilt = control("Rest tilt", &mut added);
    if let Some(record) = rotation.make_obj() {
        record.set("_stykRig", spatial(0, [0.0; 3], [0.0; 3], figure_turn, figure_tilt, false));
    }
    let mut ratios = vec![1.0; segments.len()];
    for (i, s) in segments.iter_mut().enumerate() {
        let parent = parent_of(s);
        let (start, end) = positions[i];
        let (mut turn, mut pitch) = (rest_turn, rest_tilt);
        if free.contains(&id_of(s)) {
            let label = label_of(s);
            turn = control(&format!("{label} turn"), &mut added);
            pitch = control(&format!("{label} tilt"), &mut added);
        }
        let origin = [start[0], start[1], z.get(&parent).copied().unwrap_or(0.0)];
        let tip = [end[0], end[1], z.get(&id_of(s)).copied().unwrap_or(0.0)];
        let flat = hypot(end[0] - start[0], end[1] - start[1]);
        let full = norm(&[tip[0] - origin[0], tip[1] - origin[1], tip[2] - origin[2]]);
        // Stretch is chord length / rest chord, and a bone leaning in depth has a longer 3D chord:
        // scale the length channel so it keeps its exact projected length at turn 0.
        ratios[i] = if flat > 1e-9 { full / flat } else { 1.0 };
        let length = number(s, "length");
        let Some(record) = s.make_obj() else { continue };
        record.set("_stykRig", spatial(if parent != 0 { parent } else { rotation_id }, origin, tip, turn, pitch, true));
        if length.abs() > 1e-9 {
            record.set("length", Value::Num(length * ratios[i]));
        }
    }
    let count = added.len();
    let mut all = Vec::with_capacity(segments.len() + count + 1);
    all.push(rotation);
    all.extend(segments);
    all.extend(added);
    let mut figure = source.as_obj().cloned().unwrap_or_default();
    figure.set("segment_count", Value::Num(all.len() as f64));
    figure.set("segments", Value::array(all));
    Ok(Made { figure: Value::object(figure), added: count, controls: Controls { figure_turn, figure_tilt, rest_turn }, ratios })
}

/// `make3DPose(object, source, result)`: an instance's pose for the 3D definition. The rotation
/// joint comes first and the controls last, all at zero turn.
pub(crate) fn make_pose(object: &mut Value, source_first_angle: f64, made: &Made) {
    let Some(record) = object.make_obj() else { return };
    let list = |record: &Obj, key: &str| record.get(key).and_then(Value::numbers).unwrap_or_default();
    let angles = list(record, "angles");
    let rotation = angles.first().copied().unwrap_or(f64::NAN) - source_first_angle;
    let mut next = vec![rotation];
    next.extend(&angles);
    next.extend(std::iter::repeat_n(rotation, made.added));
    record.set("angles", Value::nums(&next));
    if record.get("len_flag").is_some_and(Value::truthy) {
        let mut lengths = vec![0.0];
        lengths.extend(list(record, "lengths").iter().enumerate().map(|(i, v)| v * made.ratios.get(i).copied().unwrap_or(1.0)));
        lengths.extend(std::iter::repeat_n(0.0, made.added));
        record.set("lengths", Value::nums(&lengths));
    }
    if record.get("bend_flag").is_some_and(Value::truthy) {
        let mut bends = vec![0.0];
        bends.extend(list(record, "bends"));
        bends.extend(std::iter::repeat_n(0.0, made.added));
        record.set("bends", Value::nums(&bends));
    }
    record.remove("runtime_segments");
}

/// `sharedControlBones(figure)`: bones whose turn / tilt controls another bone also uses.
pub(crate) fn shared_control_bones(segments: &[Value]) -> HashSet<i64> {
    fn bone(s: &Value) -> Option<&Value> {
        s.path(&["_stykRig", "spatial"]).filter(|r| r.get("origin").is_some_and(Value::truthy) && !r.get("motion").is_some_and(Value::truthy))
    }
    let mut uses: HashMap<i64, usize> = HashMap::new();
    for s in segments {
        if let Some(r) = bone(s) {
            for key in ["turn", "pitch"] {
                *uses.entry(number(r, key) as i64).or_default() += 1;
            }
        }
    }
    segments
        .iter()
        .filter(|s| bone(s).is_some_and(|r| number(r, "parent") != 0.0 && (uses.get(&(number(r, "turn") as i64)) > Some(&1) || uses.get(&(number(r, "pitch") as i64)) > Some(&1))))
        .map(id_of)
        .collect()
}

/// `keepsSharedControls(figure, index)`: a bone sharing its controls only bends in its own plane.
pub(crate) fn keeps_shared_controls(figure: &Value, index: usize) -> bool {
    let segments = segments_of(figure);
    segments.get(index).is_some_and(|s| shared_control_bones(&segments).contains(&id_of(s)))
}

/// `figureRotation3D(figure)`: the indices of the turn and tilt of the Figure rotation bone Make 3D
/// (and 3D Nowdz) puts first, when segment 0 is one.
pub(crate) fn figure_rotation(figure: &Value) -> Option<(usize, usize)> {
    let segments = segments_of(figure);
    let first = segments.first()?;
    let r = first.path(&["_stykRig", "spatial"])?;
    if !r.get("origin").is_some_and(Value::truthy) || number(r, "parent") != 0.0 || r.get("bindings").is_some_and(Value::truthy) || number(first, "length").abs() > 1e-9 {
        return None;
    }
    let find = |key: &str| {
        let id = number(r, key) as i64;
        segments.iter().position(|s| id_of(s) == id)
    };
    Some((find("turn")?, find("pitch")?))
}

/// `freeJointDefinition(figure, id)`: one bone's own turn / tilt pair, copied from the pair it shared.
fn free_joint_definition(figure: &Value, index: usize) -> Result<(Value, Vec<Value>, usize, usize), EditError> {
    let mut segments = segments_of(figure);
    let id = segments.get(index).map(id_of).ok_or_else(|| invalid("errors.spatialConvert.thisJointAlreadyTurnsFreelyIn3D"))?;
    if !shared_control_bones(&segments).contains(&id) {
        return Err(invalid("errors.spatialConvert.thisJointAlreadyTurnsFreelyIn3D"));
    }
    let r = segments[index].path(&["_stykRig", "spatial"]).cloned().unwrap_or(Value::Null);
    let at = |key: &str| {
        let id = number(&r, key) as i64;
        segments.iter().position(|s| id_of(s) == id)
    };
    let (Some(rest_turn), Some(rest_tilt)) = (at("turn"), at("pitch")) else { return Err(invalid("errors.spatialConvert.thisJointAlreadyTurnsFreelyIn3D")) };
    let mut next = segments.iter().map(id_of).max().unwrap_or(0).max(0) + 1;
    let mut order = segments.iter().enumerate().map(|(i, s)| paint_rank(s, i)).fold(0f64, f64::max);
    let label = label_of(&segments[index]);
    let added: Vec<Value> = ["turn", "tilt"]
        .iter()
        .map(|kind| {
            let mut copy = segments[rest_turn].as_obj().cloned().unwrap_or_default();
            order += 1.0;
            copy.set("segment_id", Value::Num(next as f64));
            copy.set("angle_rad", Value::Num(0.0));
            copy.set("z_order", Value::Num(order));
            copy.set("name", Value::str(&format!("{label} {kind}")));
            next += 1;
            Value::object(copy)
        })
        .collect();
    let mut spatial = r.as_obj().cloned().unwrap_or_default();
    spatial.set("turn", Value::Num(id_of(&added[0]) as f64));
    spatial.set("pitch", Value::Num(id_of(&added[1]) as f64));
    if let Some(record) = segments[index].make_obj() {
        let mut rig = record.get("_stykRig").and_then(Value::as_obj).cloned().unwrap_or_default();
        rig.set("spatial", Value::object(spatial));
        record.set("_stykRig", Value::object(rig));
    }
    Ok((segments[index].clone(), added, rest_turn, rest_tilt))
}

impl Editor {
    fn make_3d_definition(&self) -> Result<Option<(usize, Value, Value)>, EditError> {
        let Some((_, object)) = self.object()? else { return Ok(None) };
        let Some((index, figure)) = self.topology_figure()? else { return Ok(None) };
        Ok(Some((index, figure, object)))
    }

    /// `make3DRefusal()`: why the selected figure can't be made 3D, or `null`.
    pub(crate) fn make_3d_refusal(&self) -> Result<Option<&'static str>, EditError> {
        let Some((_, figure, object)) = self.make_3d_definition()? else { return Ok(Some("errors.spatialConvert.selectAFigureToMake3D")) };
        if self.report.path(&["_styk", "movieclipSource"]).is_some_and(Value::truthy) {
            return Ok(Some("errors.spatialConvert.movieclipsAndDrawingsCannotBeMade3D"));
        }
        if self.authored.is_some() || self.report.path(&["_styk", "simpleFrameDraft"]).is_some_and(Value::truthy) {
            return Ok(Some("errors.spatialConvert.updateOrDiscardTheWorkingFrameFirst"));
        }
        if uid(&object).is_some_and(|u| self.layer_locked(u)) {
            return Ok(Some("errors.spatialConvert.unlockTheFigureBeforeMakingIt3D"));
        }
        Ok(refusal(&figure))
    }

    /// `makeFigure3D({depth, freeJoints})`: the selected figure's definition (every instance) as a
    /// 3D rig that looks and poses exactly as before at turn 0, in one undo step. IK is switched off
    /// (3D joints pose by turn and tilt instead). Returns `{ikRemoved, free}`.
    pub(crate) fn make_figure_3d(&mut self, options: Option<&Value>) -> Result<Value, EditError> {
        if self.drag.is_some() {
            self.commit_drag()?;
        }
        if let Some(key) = self.make_3d_refusal()? {
            return Err(invalid(key));
        }
        let depth = match options.and_then(|o| o.get("depth")) {
            None | Some(Value::Null) => 0.2,
            Some(v) => v.as_f64().unwrap_or(f64::NAN),
        };
        let free: Option<HashSet<i64>> = options.and_then(|o| o.get("freeJoints")).and_then(Value::numbers).map(|ids| ids.into_iter().map(|id| id as i64).collect());
        let (_, source, _) = self.make_3d_definition()?.ok_or_else(|| invalid("errors.spatialConvert.selectAFigureToMake3D"))?;
        let type_id = source.get("figure_type_id").cloned().unwrap_or(Value::Null);
        let joint = self.selection.joint;
        let selected = (joint >= 0).then(|| segments_of(&source).get(joint as usize).map(id_of)).flatten();
        let made = make_definition(&source, depth, free.as_ref(), None)?;
        let first_angle = segments_of(&source).first().map_or(0.0, |s| number(s, "angle_rad"));
        let mut ik_removed = false;
        let figure = made.figure.clone();
        self.topology_edit("Make 3D", TopologyOptions::default(), |editor, at| {
            if let Some(slot) = editor.report.make_obj().and_then(|r| r.get_mut("figure_types")).and_then(Value::make_arr).and_then(|f| f.get_mut(at)) {
                *slot = figure.clone();
            }
            for place in places(&editor.report) {
                let Some(list) = objects_mut(&mut editor.report, &place) else { continue };
                for object in list.iter_mut().filter(|o| o.get("figure_type_id") == Some(&type_id)) {
                    let ik = object.get("_stykIK").and_then(Value::as_obj).is_some_and(|t| t.iter().any(|(_, c)| c.get("enabled").is_some_and(Value::truthy)));
                    ik_removed |= ik;
                    make_pose(object, first_angle, &made);
                    if let Some(record) = object.make_obj() {
                        record.remove("_stykIK");
                    }
                }
            }
            // The same joint stays selected; indices moved by the inserted rotation joint.
            let index = selected.and_then(|id| segments_of(&figure).iter().position(|s| id_of(s) == id));
            editor.selection.joint = index.map_or(1, |i| i as i64);
            Ok(())
        })?;
        let free: Vec<Value> = segments_of(&made.figure)
            .iter()
            .filter(|s| s.path(&["_stykRig", "spatial"]).is_some_and(|r| number(r, "parent") != 0.0 && number(r, "turn") as i64 != made.controls.rest_turn))
            .map(|s| Value::Num(id_of(s) as f64))
            .collect();
        let mut out = Obj::new();
        out.set("ikRemoved", Value::Bool(ik_removed));
        out.set("free", Value::array(free));
        Ok(Value::object(out))
    }

    /// `canMakeFree3DJoint()`: the selected 3D joint shares its turn / tilt controls.
    pub(crate) fn can_make_free_3d_joint(&self) -> Result<bool, EditError> {
        let Some((_, figure, object)) = self.make_3d_definition()? else { return Ok(false) };
        if uid(&object).is_some_and(|u| self.layer_locked(u)) || self.selection.joint < 0 {
            return Ok(false);
        }
        let segments = segments_of(&figure);
        Ok(segments.get(self.selection.joint as usize).is_some_and(|s| shared_control_bones(&segments).contains(&id_of(s))))
    }

    /// `makeFree3DJoint()`: the selected 3D joint gets its own turn / tilt so it can pose in depth.
    /// The new pair starts where the shared pair is, so nothing moves.
    pub(crate) fn make_free_3d_joint(&mut self) -> Result<bool, EditError> {
        if self.drag.is_some() {
            self.commit_drag()?;
        }
        if !self.can_make_free_3d_joint()? {
            return Err(invalid("errors.spatialConvert.thisJointAlreadyTurnsFreelyIn3D"));
        }
        let (_, figure, _) = self.make_3d_definition()?.unwrap();
        let type_id = figure.get("figure_type_id").cloned().unwrap_or(Value::Null);
        let index = self.selection.joint as usize;
        let (bone, added, rest_turn, rest_tilt) = free_joint_definition(&figure, index)?;
        self.topology_edit("Make free 3D joint", TopologyOptions::default(), |editor, at| {
            if let Some(list) = editor.report.make_obj().and_then(|r| r.get_mut("figure_types")).and_then(Value::make_arr).and_then(|f| f.get_mut(at)).and_then(Value::make_obj).and_then(|f| f.get_mut("segments")).and_then(Value::make_arr) {
                list[index] = bone.clone();
                list.extend(added.iter().cloned());
            }
            for place in places(&editor.report) {
                let Some(list) = objects_mut(&mut editor.report, &place) else { continue };
                for object in list.iter_mut().filter(|o| o.get("figure_type_id") == Some(&type_id)) {
                    let Some(record) = object.make_obj() else { continue };
                    let mut angles = record.get("angles").and_then(Value::numbers).unwrap_or_default();
                    let (turn, tilt) = (angles.get(rest_turn).copied().unwrap_or(0.0), angles.get(rest_tilt).copied().unwrap_or(0.0));
                    angles.extend([turn, tilt]);
                    record.set("angles", Value::nums(&angles));
                    for (flag, key) in [("len_flag", "lengths"), ("bend_flag", "bends")] {
                        if record.get(flag).is_some_and(Value::truthy) {
                            let mut values = record.get(key).and_then(Value::numbers).unwrap_or_default();
                            values.extend([0.0, 0.0]);
                            record.set(key, Value::nums(&values));
                        }
                    }
                    record.remove("runtime_segments");
                }
            }
            Ok(())
        })
    }

    /// The Make 3D commands by their JavaScript names; `None` for other calls. Their reads
    /// (`canMakeFigure3D`, `assembly3D`, …) are the interface's, `src/editor-make-3d.mjs`.
    pub(crate) fn make_3d_call(&mut self, method: &str, args: &[Value]) -> Option<Result<Value, EditError>> {
        Some(match method {
            "makeFigure3D" => self.make_figure_3d(args.first()),
            "makeFree3DJoint" => self.make_free_3d_joint().map(Value::Bool),
            "makeGroup3D" => self.make_group_3d(args.first()),
            _ => return None,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(text: &str) -> Value {
        styk_doc::json::parse(text.as_bytes()).unwrap()
    }

    fn stick() -> Value {
        // A torso up from the origin, a head above it, and two arms from the torso's top.
        parse(r#"{"figure_type_id":1,"segments":[
            {"segment_id":1,"parent_id":0,"length":40,"angle_rad":-1.5707963267948966,"z_order":2,"name":"Torso"},
            {"segment_id":2,"parent_id":1,"length":20,"angle_rad":-1.5707963267948966,"z_order":4,"name":"Head"},
            {"segment_id":3,"parent_id":1,"length":25,"angle_rad":0.5,"bend_rad":0.6,"z_order":1,"name":"Left"},
            {"segment_id":4,"parent_id":1,"length":25,"angle_rad":2.6,"z_order":3,"name":"Right"}]}"#)
    }

    #[test]
    fn rest_positions_follow_parents_and_end_on_a_bent_segments_chord() {
        let segments = segments_of(&stick());
        let p = rest_positions(&segments);
        assert!((p[0].1[1] + 40.0).abs() < 1e-9 && p[0].1[0].abs() < 1e-9);
        assert!((p[1].0[1] + 40.0).abs() < 1e-9 && (p[1].1[1] + 60.0).abs() < 1e-9);
        // The bent arm's chord: turned half its bend, sinc(bend/2) of its length.
        let (s, e) = p[2];
        let chord = hypot(e[0] - s[0], e[1] - s[1]);
        assert!((chord - 25.0 * chord_scale(0.6)).abs() < 1e-9);
        assert!((styk_math::atan2(e[1] - s[1], e[0] - s[0]) - 0.8).abs() < 1e-9);
    }

    #[test]
    fn make_3d_adds_a_figure_rotation_joint_and_controls_and_keeps_every_part() {
        let source = stick();
        let made = make_definition(&source, 0.2, None, None).unwrap();
        let segments = segments_of(&made.figure);
        assert_eq!(segments[0].get("name").and_then(Value::as_str), Some("Figure rotation"));
        assert_eq!(segments.len(), 1 + 4 + made.added);
        // Siblings (Head, Left, Right share the torso) and named limbs (Torso, Head) get their own pair.
        assert_eq!(made.added, 4 + 4 * 2);
        for (i, s) in segments_of(&source).iter().enumerate() {
            let copy = &segments[i + 1];
            assert_eq!(id_of(copy), id_of(s));
            let r = copy.path(&["_stykRig", "spatial"]).unwrap();
            assert_eq!(r.get("curve"), Some(&Value::Bool(true)));
            let parent = number(r, "parent") as i64;
            assert_eq!(parent, if parent_of(s) == 0 { id_of(&segments[0]) } else { parent_of(s) });
        }
        // Later-painted parts sit toward the camera, and lengths keep their projected size.
        let tip_z = |i: usize| segments[i].path(&["_stykRig", "spatial", "tip"]).and_then(|t| t.numbers()).unwrap()[2];
        assert!(tip_z(2) > tip_z(4), "the head (z 4) is in front of the left arm (z 1)");
        let shared = shared_control_bones(&segments);
        assert!(shared.is_empty(), "every part has its own pair: {shared:?}");
        assert!(refusal(&made.figure).is_some(), "already 3D");
        assert!(figure_rotation(&made.figure).is_some());
    }

    #[test]
    fn a_pose_gets_the_rotation_first_and_the_controls_last() {
        let source = stick();
        let made = make_definition(&source, 0.2, Some(&HashSet::new()), None).unwrap();
        assert_eq!(made.added, 4);
        let mut object = parse(r#"{"angles":[-1.0,-1.2,0.5,2.6],"len_flag":1,"lengths":[40,20,25,25]}"#);
        make_pose(&mut object, -1.5707963267948966, &made);
        let angles = object.get("angles").and_then(Value::numbers).unwrap();
        assert_eq!(angles.len(), 9);
        assert!((angles[0] - (-1.0 + 1.5707963267948966)).abs() < 1e-12);
        assert!(angles[5..].iter().all(|a| (a - angles[0]).abs() < 1e-12));
        let lengths = object.get("lengths").and_then(Value::numbers).unwrap();
        assert_eq!(lengths[0], 0.0);
        assert!((lengths[1] - 40.0 * made.ratios[0]).abs() < 1e-9);
        // Every part shares the rest pair (the torso hangs from Figure rotation); a free joint gets its own.
        let segments = segments_of(&made.figure);
        assert_eq!(shared_control_bones(&segments).len(), 4);
        let (bone, added, _, _) = free_joint_definition(&made.figure, 2).unwrap();
        assert_eq!(added.len(), 2);
        assert_eq!(number(bone.path(&["_stykRig", "spatial"]).unwrap(), "turn") as i64, id_of(&added[0]));
    }

    #[test]
    fn limb_names_are_whole_words() {
        assert!(free_joint_name("Left Arm") && free_joint_name("upper arm") && free_joint_name("UpperLeg") && free_joint_name("arm.L"));
        assert!(!free_joint_name("Armor") && !free_joint_name("arm_L") && !free_joint_name("Hat"));
    }
}
