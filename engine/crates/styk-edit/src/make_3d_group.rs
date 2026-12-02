//! Make whole group 3D (StykNowdz; `makeGroup3D` in `src/editor-make-3d.mjs` and
//! `src/spatial-convert-group.mjs` on `main`): every piece of a joined assembly made 3D in this
//! frame, each with its own definition baked from its current pose so all pieces turn about the
//! same axes. Joins, ids and the look at turn 0 are kept. Depth comes from paint order across the
//! assembly, or from a side view of the same assembly in another keyframe (a turnaround).

use std::collections::{HashMap, HashSet};

use styk_doc::{Obj, Value};

use crate::make_3d::{make_definition, make_pose, refusal};
use crate::range_plan::Joints;
use crate::record::{join_target, num, uid};
use crate::topology::{frame_at, Place};
use crate::{EditError, Editor};

type Depths = HashMap<i64, f64>;

fn invalid(key: &str) -> EditError {
    EditError::Invalid(key.into())
}

fn objects_of(frame: &Value) -> Vec<Value> {
    frame.get("objects").and_then(Value::elements).map(|e| e.iter().collect()).unwrap_or_default()
}

fn segments_of(figure: &Value) -> Vec<Value> {
    figure.get("segments").and_then(Value::elements).map(|e| e.iter().collect()).unwrap_or_default()
}

fn target_handle(object: &Value) -> i64 {
    object.get("join").and_then(|j| num(j, "target_handle_id")).unwrap_or(0.0) as i64
}

/// `assemblySlots(frame, uid)`: the whole joined assembly containing `uid`, its root first and
/// parents before children.
pub(crate) fn assembly_slots(objects: &[Value], id: u32) -> Result<Vec<usize>, EditError> {
    let slots = crate::select::resolve_join_selection(objects, &[id], true)?;
    let Some(root) = slots.iter().copied().find(|&slot| join_target(&objects[slot]).is_none_or(|parent| !slots.contains(&parent))) else { return Ok(slots) };
    let mut children: HashMap<usize, Vec<usize>> = HashMap::new();
    for &slot in &slots {
        if slot != root && let Some(parent) = join_target(&objects[slot]) {
            children.entry(parent).or_default().push(slot);
        }
    }
    let mut ordered = vec![root];
    let mut i = 0;
    while i < ordered.len() {
        ordered.extend(children.get(&ordered[i]).cloned().unwrap_or_default());
        i += 1;
    }
    Ok(ordered)
}

/// The joints of the assembly's pieces: `[x0, y0, width, height]`, at least 1 across.
fn bounds(joints: &HashMap<usize, Joints>, slots: &[usize]) -> [f64; 4] {
    let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for slot in slots {
        for (_, p) in joints.get(slot).map(|j| j.points.as_slice()).unwrap_or(&[]) {
            x0 = x0.min(p[0]);
            y0 = y0.min(p[1]);
            x1 = x1.max(p[0]);
            y1 = y1.max(p[1]);
        }
    }
    [x0, y0, 1f64.max(x1 - x0), 1f64.max(y1 - y0)]
}

/// Draw-order rank of each unique id.
fn ranks(frame: &Value) -> HashMap<u32, usize> {
    let order = frame.as_obj().map(crate::figures::frame_order).unwrap_or_default();
    order.iter().enumerate().map(|(i, id)| (*id as u32, i)).collect()
}

fn rank_of(ranks: &HashMap<u32, usize>, objects: &[Value], slot: usize) -> usize {
    uid(&objects[slot]).and_then(|u| ranks.get(&u).copied()).unwrap_or(slot)
}

fn paint_rank(segment: &Value, i: usize) -> f64 {
    match segment.get("z_order") {
        Some(Value::Num(z)) if z.is_finite() => *z,
        _ => (i + 1) as f64,
    }
}

/// The depth at which a piece is attached: its parent's depth at the join handle.
fn attachment(objects: &[Value], slot: usize, depths: &HashMap<usize, Depths>) -> f64 {
    join_target(&objects[slot]).and_then(|parent| depths.get(&parent)).and_then(|z| z.get(&target_handle(&objects[slot])).copied()).unwrap_or(0.0)
}

/// `layeredAssemblyDepths`: later-drawn parts are closer, spread over `depth` × the assembly's
/// size. Absolute depth per slot, per joint.
fn layered(objects: &[Value], figure: &dyn Fn(usize) -> Value, slots: &[usize], frame: &Value, joints: &HashMap<usize, Joints>, depth: f64) -> HashMap<usize, Depths> {
    let ranks = ranks(frame);
    let mut pieces = slots.to_vec();
    pieces.sort_by_key(|&slot| rank_of(&ranks, objects, slot));
    let mut parts = Vec::new();
    for &slot in &pieces {
        let segments = segments_of(&figure(slot));
        let mut ordered: Vec<(f64, i64)> = segments.iter().enumerate().map(|(i, s)| (paint_rank(s, i), num(s, "segment_id").unwrap_or(0.0) as i64)).collect();
        ordered.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
        parts.extend(ordered.into_iter().map(|(_, id)| (slot, id)));
    }
    let [_, _, width, height] = bounds(joints, slots);
    let n = parts.len();
    let step = if n > 1 { width.max(height) * depth / (n - 1) as f64 } else { 0.0 };
    let mut z: HashMap<usize, Depths> = HashMap::new();
    for (i, (slot, id)) in parts.into_iter().enumerate() {
        z.entry(slot).or_default().insert(id, (i as f64 - (n as f64 - 1.0) / 2.0) * step);
    }
    let mut depths = HashMap::new();
    for &slot in slots {
        let mut map = HashMap::from([(0, attachment(objects, slot, &depths))]);
        map.extend(z.remove(&slot).unwrap_or_default());
        depths.insert(slot, map);
    }
    depths
}

/// What a side view gave: the depths, how many pieces matched, and the facing chosen.
struct Side {
    depths: HashMap<usize, Depths>,
    matched: usize,
    facing: f64,
}

impl Editor {
    /// `sideViewAssemblyDepths`: pieces of the same figure type are matched by their height on the
    /// body (a turnaround keeps heights in every view); a matched joint's depth is its horizontal
    /// offset from the side view's root, scaled to the front view's height. The facing makes
    /// later-drawn pieces come toward the camera. Unmatched pieces sit flat at their attachment.
    fn side_view_depths(&self, objects: &[Value], figure: &dyn Fn(usize) -> Value, slots: &[usize], joints: &HashMap<usize, Joints>, frame: &Value, side_index: usize) -> Result<Option<Side>, EditError> {
        let side_frame = frame_at(&self.report, &Place::Keyframe(side_index)).cloned().unwrap_or(Value::Null);
        let side_objects = objects_of(&side_frame);
        let root_type = num(&objects[slots[0]], "figure_type_id");
        let mut side: Option<Vec<usize>> = None;
        for object in side_objects.iter().filter(|o| !o.get("join").is_some_and(Value::truthy) && num(o, "figure_type_id") == root_type) {
            let Some(id) = uid(object) else { continue };
            let candidate = assembly_slots(&side_objects, id)?;
            if side.as_ref().is_none_or(|s| candidate.len() > s.len()) {
                side = Some(candidate);
            }
        }
        let Some(side) = side else { return Ok(None) };
        let side_joints = self.joints_of(&side_frame, &side)?;
        let side_root = side_joints.get(&side[0]).map_or([0.0; 2], Joints::root);
        let (front_box, side_box) = (bounds(joints, slots), bounds(&side_joints, &side));
        let height = |g: &HashMap<usize, Joints>, slot: usize, b: [f64; 4]| {
            let ys: Vec<f64> = g.get(&slot).map(|j| j.points.iter().map(|(_, p)| p[1]).collect()).unwrap_or_default();
            if ys.is_empty() { 0.0 } else { (ys.iter().sum::<f64>() / ys.len() as f64 - b[1]) / b[3] }
        };
        let mut by_type: HashMap<i64, Vec<(usize, f64)>> = HashMap::new();
        for &slot in &side {
            by_type.entry(num(&side_objects[slot], "figure_type_id").unwrap_or(-1.0) as i64).or_default().push((slot, height(&side_joints, slot, side_box)));
        }
        let mut candidates = Vec::new();
        for &slot in slots {
            let h = height(joints, slot, front_box);
            for &(other, oh) in by_type.get(&(num(&objects[slot], "figure_type_id").unwrap_or(-1.0) as i64)).map(Vec::as_slice).unwrap_or(&[]) {
                candidates.push(((h - oh).abs(), slot, other));
            }
        }
        candidates.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
        let (mut matched, mut taken) = (HashMap::new(), HashSet::new());
        for (gap, slot, other) in candidates {
            if gap < 0.08 && !matched.contains_key(&slot) && !taken.contains(&other) {
                matched.insert(slot, other);
                taken.insert(other);
            }
        }
        let scale = front_box[3] / side_box[3];
        let mut raw: HashMap<usize, Depths> = HashMap::new();
        for &slot in slots {
            let Some(g) = matched.get(&slot).and_then(|other| side_joints.get(other)) else { continue };
            let mut z = HashMap::from([(0, (g.root()[0] - side_root[0]) * scale)]);
            for (id, p) in g.points.iter().skip(1) {
                if *id != 0.0 {
                    z.insert(*id as i64, (p[0] - side_root[0]) * scale);
                }
            }
            raw.insert(slot, z);
        }
        // Facing: correlate the matched pieces' mean depth with the front view's draw order.
        let ranks = ranks(frame);
        let pairs: Vec<(f64, f64)> = slots.iter().filter_map(|&slot| raw.get(&slot).map(|z| (rank_of(&ranks, objects, slot) as f64, z.values().sum::<f64>() / z.len() as f64))).collect();
        let count = pairs.len().max(1) as f64;
        let (ma, mb) = (pairs.iter().map(|p| p.0).sum::<f64>() / count, pairs.iter().map(|p| p.1).sum::<f64>() / count);
        let facing = if pairs.iter().map(|(a, b)| (a - ma) * (b - mb)).sum::<f64>() < 0.0 { -1.0 } else { 1.0 };
        let mut depths = HashMap::new();
        for &slot in slots {
            let map = match raw.get(&slot) {
                Some(z) => z.iter().map(|(id, v)| (*id, v * facing)).collect(),
                None => {
                    let at = attachment(objects, slot, &depths);
                    let mut flat = HashMap::from([(0, at)]);
                    flat.extend(segments_of(&figure(slot)).iter().map(|s| (num(s, "segment_id").unwrap_or(0.0) as i64, at)));
                    flat
                }
            };
            depths.insert(slot, map);
        }
        Ok(Some(Side { depths, matched: matched.len(), facing }))
    }

    /// `assembly3D()`: the joined assembly around the selected figure in this frame, and why it
    /// can't be made 3D.
    pub(crate) fn assembly_3d(&self) -> Result<(Vec<usize>, Option<&'static str>), EditError> {
        let Some((_, object)) = self.object()? else { return Ok((Vec::new(), Some("errors.spatialConvert.selectAFigureToMake3D"))) };
        let frame = frame_at(&self.report, &Place::Keyframe(self.frame_index)).cloned().unwrap_or(Value::Null);
        let objects = objects_of(&frame);
        let slots = match uid(&object) {
            Some(id) => assembly_slots(&objects, id)?,
            None => Vec::new(),
        };
        let styk = |key: &str| self.report.path(&["_styk", key]).filter(|v| v.truthy());
        let sources = styk("frameSources").is_some_and(|s| s.as_obj().is_some_and(|o| o.iter().next().is_some()));
        if styk("movieclipSource").is_some() || styk("layerSheet").is_some() || sources {
            return Ok((slots, Some("errors.spatialConvert.groupMake3DNeedsAPlainKeyframeAnimation")));
        }
        if self.authored.is_some() || styk("simpleFrameDraft").is_some() {
            return Ok((slots, Some("errors.spatialConvert.updateOrDiscardTheWorkingFrameFirst")));
        }
        for &slot in &slots {
            if let Some(key) = refusal(&self.definition_of(&objects[slot])) {
                return Ok((slots, Some(key)));
            }
            if uid(&objects[slot]).is_some_and(|u| self.layer_locked(u)) {
                return Ok((slots, Some("errors.spatialConvert.unlockTheFigureBeforeMakingIt3D")));
            }
        }
        Ok((slots, None))
    }

    fn definition_of(&self, object: &Value) -> Value {
        let figures: Vec<Value> = self.report.get("figure_types").and_then(Value::elements).map(|e| e.iter().collect()).unwrap_or_default();
        figures.into_iter().find(|f| f.get("figure_type_id") == object.get("figure_type_id")).unwrap_or(Value::Null)
    }

    /// `makeGroup3D({sideFrame, depth})`: the whole joined assembly made 3D in this frame, as one
    /// undo step. Returns `{pieces, ikRemoved, matched, total, facing, source}`.
    pub(crate) fn make_group_3d(&mut self, options: Option<&Value>) -> Result<Value, EditError> {
        if self.drag.is_some() {
            self.commit_drag()?;
        }
        let (slots, refusal_key) = self.assembly_3d()?;
        if let Some(key) = refusal_key {
            return Err(invalid(key));
        }
        let depth = options.and_then(|o| o.get("depth")).and_then(Value::as_f64).unwrap_or(0.2);
        let side_frame = options.and_then(|o| o.get("sideFrame")).filter(|v| !v.is_null()).map(|v| v.as_f64().unwrap_or(f64::NAN));
        let index = self.frame_index;
        let frame = frame_at(&self.report, &Place::Keyframe(index)).cloned().unwrap_or(Value::Null);
        let objects = objects_of(&frame);
        let joints = self.joints_of(&frame, &slots)?;
        let definitions: HashMap<usize, Value> = slots.iter().map(|&slot| (slot, self.definition_of(&objects[slot]))).collect();
        let figure = |slot: usize| definitions.get(&slot).cloned().unwrap_or(Value::Null);
        let keyframes = self.report.get("keyframes").and_then(Value::array_len).unwrap_or(0);
        let (absolute, matched, facing, source) = match side_frame {
            Some(side) => {
                if !(side.fract() == 0.0 && side >= 0.0 && (side as usize) < keyframes) || side as usize == index {
                    return Err(invalid("errors.spatialConvert.chooseAnotherFrameShowingTheSideView"));
                }
                match self.side_view_depths(&objects, &figure, &slots, &joints, &frame, side as usize)? {
                    Some(view) if view.matched > 0 => (view.depths, view.matched, view.facing, "side"),
                    _ => return Err(invalid("errors.spatialConvert.theSideViewFrameHasNoMatchingParts")),
                }
            }
            None => (layered(&objects, &figure, &slots, &frame, &joints, depth), 0, 1.0, "layers"),
        };
        // Each piece's depths relative to its own root (its attachment).
        let relative: HashMap<usize, Depths> = absolute.iter().map(|(slot, z)| {
            let base = z.get(&0).copied().unwrap_or(0.0);
            (*slot, z.iter().map(|(id, v)| (*id, v - base)).collect())
        }).collect();
        let uids: HashSet<u32> = slots.iter().filter_map(|&slot| uid(&objects[slot])).collect();
        let frames: Vec<Value> = self.report.get("keyframes").and_then(Value::elements).map(|e| e.iter().collect()).unwrap_or_default();
        let touched: Vec<usize> = (0..frames.len()).filter(|&i| i == index || objects_of(&frames[i]).iter().any(|o| uid(o).is_some_and(|u| uids.contains(&u)))).collect();
        let mut next_type = self.report.get("figure_types").and_then(Value::elements).map(|e| e.iter().filter_map(|f| num(&f, "figure_type_id")).fold(0f64, f64::max)).unwrap_or(0.0) + 1.0;
        let mut after: HashMap<usize, Value> = touched.iter().map(|&i| (i, frames[i].clone())).collect();
        let mut made_figures = Vec::new();
        let mut ik_removed = false;
        for &slot in &slots {
            let object = &objects[slot];
            let source_figure = figure(slot);
            let baked = baked_definition(&source_figure, object, next_type);
            next_type += 1.0;
            let made = make_definition(&baked, 0.2, None, relative.get(&slot))?;
            let mut definition = made.figure.as_obj().cloned().unwrap_or_default();
            let name = source_figure.get("name").and_then(Value::as_str).filter(|n| !n.is_empty()).unwrap_or("Figure");
            definition.set("name", Value::str(&format!("{} 3D", name.chars().take(250).collect::<String>())));
            let definition = Value::object(definition);
            crate::topology::validate_definition(&definition)?;
            made_figures.push(definition);
            let first_angle = segments_of(&baked).first().and_then(|s| num(s, "angle_rad")).unwrap_or(0.0);
            let old = segments_of(&source_figure);
            let id = uid(object);
            for &i in &touched {
                let Some(list) = after.get_mut(&i).and_then(Value::make_obj).and_then(|f| f.get_mut("objects")).and_then(Value::make_arr) else { continue };
                for o in list.iter_mut().filter(|o| uid(o) == id) {
                    let Some(record) = o.make_obj() else { continue };
                    // Keep every frame's own lengths and bends, which used to come from the old definition.
                    if !record.get("len_flag").is_some_and(Value::truthy) {
                        record.set("lengths", Value::array(old.iter().map(|s| s.get("length").cloned().unwrap_or(Value::Null)).collect()));
                        record.set("len_flag", Value::Num(1.0));
                    }
                    if !record.get("bend_flag").is_some_and(Value::truthy) {
                        record.set("bends", Value::array(old.iter().map(|s| s.get("bend_rad").cloned().unwrap_or(Value::Num(0.0))).collect()));
                        record.set("bend_flag", Value::Num(1.0));
                    }
                    // In this frame the pose is the rest pose, drawn unmirrored, so the piece turns with the others.
                    if i == index {
                        record.set("image_text_flags", Value::Num(0.0));
                    }
                    record.set("figure_type_id", baked.get("figure_type_id").cloned().unwrap_or(Value::Null));
                    ik_removed |= record.get("_stykIK").and_then(Value::as_obj).is_some_and(|t| t.iter().any(|(_, c)| c.get("enabled").is_some_and(Value::truthy)));
                    record.remove("_stykIK");
                    make_pose(o, first_angle, &made);
                }
            }
        }
        let root_uid = uid(&objects[slots[0]]);
        self.ensure_counts();
        let before_selection = self.selection_state();
        let figure_index = self.report.get("figure_types").and_then(Value::array_len).unwrap_or(0);
        if let Some(list) = self.report.make_obj().and_then(|r| r.get_mut("figure_types")).and_then(Value::make_arr) {
            list.extend(made_figures.iter().cloned());
        }
        for (&i, value) in &after {
            if let Some(slot) = self.report.make_obj().and_then(|r| r.get_mut("keyframes")).and_then(Value::make_arr).and_then(|f| f.get_mut(i)) {
                *slot = value.clone();
            }
        }
        self.retained = None;
        // Select the assembly's root at its Figure rotation joint: Rotate figure turns everything.
        if let Some(root) = root_uid {
            self.select_ids(vec![root]);
            self.selection.joint = 0;
        }
        let label = "Make 3D group";
        let outcome = (|| -> Result<(), EditError> {
            self.begin_batch(label)?;
            for (n, &i) in touched.iter().enumerate() {
                let (before, next) = (frames[i].clone(), after[&i].clone());
                let layers = self.track_frames(std::slice::from_ref(&before), std::slice::from_ref(&next), true)?;
                let kind = if n == 0 {
                    let side = |figures: Vec<Value>, frame: Value| {
                        let mut side = Obj::new();
                        side.set("figures", Value::array(figures));
                        side.set("frame", frame);
                        Value::object(side)
                    };
                    crate::history::CommandKind::FigureSplice { index: i, figure_index, before: side(Vec::new(), before), after: side(made_figures.clone(), next) }
                } else {
                    crate::history::CommandKind::Frame { index: i, before, after: next, structural: true }
                };
                self.record(crate::history::Command { kind, label: label.into(), before_selection: before_selection.clone(), after_selection: self.selection_state(), before_revision: 0, after_revision: 0, layer_changes: Vec::new(), captured_source_bytes: 0, layers })?;
            }
            self.end_batch()
        })();
        if let Err(error) = outcome {
            if let Some(list) = self.report.make_obj().and_then(|r| r.get_mut("figure_types")).and_then(Value::make_arr) {
                list.truncate(figure_index);
            }
            for &i in &touched {
                if let Some(slot) = self.report.make_obj().and_then(|r| r.get_mut("keyframes")).and_then(Value::make_arr).and_then(|f| f.get_mut(i)) {
                    *slot = frames[i].clone();
                }
            }
            self.restore_selection(&before_selection)?;
            self.retained = None;
            return Err(error);
        }
        self.emit("edit", vec![("label", Value::str(label)), ("structural", Value::Bool(true)), ("definition", Value::Bool(true))]);
        let mut out = Obj::new();
        out.set("pieces", Value::Num(slots.len() as f64));
        out.set("ikRemoved", Value::Bool(ik_removed));
        out.set("matched", Value::Num(matched as f64));
        out.set("total", Value::Num(slots.len() as f64));
        out.set("facing", Value::Num(facing));
        out.set("source", Value::str(source));
        Ok(Value::object(out))
    }
}

/// `bakedDefinition(figure, object, typeId)`: the piece's current on-screen pose as its rest, so its
/// figure rotation is 0 and it turns about the same screen axes as every other piece.
fn baked_definition(figure: &Value, object: &Value, type_id: f64) -> Value {
    let list = |key: &str| object.get(key).and_then(Value::numbers).unwrap_or_default();
    let (angles, lengths, bends) = (list("angles"), list("lengths"), list("bends"));
    let flag = |key: &str| object.get(key).is_some_and(Value::truthy);
    let number = |s: &Value, key: &str| s.get(key).and_then(Value::as_f64);
    let segments: Vec<Value> = segments_of(figure)
        .into_iter()
        .enumerate()
        .map(|(i, s)| {
            let mut copy = s.as_obj().cloned().unwrap_or_default();
            copy.set("angle_rad", Value::Num(angles.get(i).copied().or(number(&s, "angle_rad")).unwrap_or(0.0)));
            let length = number(&s, "length").unwrap_or(f64::NAN);
            copy.set("length", Value::Num(if flag("len_flag") { lengths.get(i).copied().unwrap_or(length) } else { length }));
            let bend = number(&s, "bend_rad").unwrap_or(0.0);
            copy.set("bend_rad", Value::Num(if flag("bend_flag") { bends.get(i).copied().unwrap_or(bend) } else { bend }));
            Value::object(copy)
        })
        .collect();
    let mut baked = figure.as_obj().cloned().unwrap_or_default();
    baked.set("figure_type_id", Value::Num(type_id));
    baked.set("segments", Value::array(segments));
    Value::object(baked)
}
