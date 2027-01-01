//! StykNowdz: the path of a 3D figure's joint is dragged where it is seen (docs/MOTION-PATHS.md, "3D figures").
//!
//! A flat figure's joint goes to the point it is dragged to on the stage. A 3D bone's goes there along the view: `updateMotionPathEdit`
//! takes the angle it is looked at from (`view`, `[yaw, pitch]` in degrees, as `poseJoint` does) and the place it was grabbed at
//! (`anchor`) with the point, both turned about the figure as they are seen from there. The bone is then turned at the grabbed tick
//! just as dragging the joint itself turns it at the playhead ([`Editor::pose_joint`]), on a draft of that tick's frame. Every pointer
//! move starts again from the frame as it was, and a falloff's other frames go as far as their weight, each from where its own joint is.

use styk_doc::Value;

use super::{object_mut, objects_of, slot_of, Posed, Target};
use crate::{Authored, Drag, EditError, Editor, Selection};

/// The angle a 3D figure's path is dragged from, and how far.
#[derive(Clone, Copy, Debug)]
pub(super) struct Pull {
    view: [f64; 2],
    by: [f64; 2],
    stretch: bool,
    /// The bone whose start is the joint pulled (`of`, its handle; Layout view dots joints there), when that is not the end of the bone
    /// that is turned.
    of: Option<u32>,
}

/// What a drag of a 3D figure's origin does besides moving it over its layer: how much farther than its layer it stands and how much
/// bigger it is, so that it goes nearer or farther in the scene and stays as big there.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) struct Away {
    depth: f64,
    factor: f64,
}

fn number(value: &Value, key: &str) -> Option<f64> {
    value.get(key).and_then(Value::as_f64).filter(|v| v.is_finite())
}

impl Pull {
    /// From the options of a pointer move to `point`; `None` for a flat figure's.
    pub(super) fn of(point: [f64; 2], options: &Value) -> Option<Pull> {
        let view = options.get("view").and_then(Value::numbers).filter(|v| v.len() == 2 && v.iter().all(|a| a.is_finite()))?;
        let anchor = options.get("anchor")?;
        let by = [point[0] - number(anchor, "x")?, point[1] - number(anchor, "y")?];
        Some(Pull { view: [view[0], view[1]], by, stretch: options.get("stretch").is_some_and(Value::truthy), of: number(options, "of").map(|id| id as u32) })
    }

    pub(super) fn weighted(self, weight: f64) -> Pull {
        Pull { by: self.by.map(|v| v * weight), ..self }
    }
}

impl Away {
    pub(super) fn of(options: &Value) -> Option<Away> {
        let away = Away { depth: number(options, "depth").unwrap_or(0.0), factor: number(options, "factor").filter(|f| *f > 0.0).unwrap_or(1.0) };
        (away != Away { depth: 0.0, factor: 1.0 }).then_some(away)
    }

    pub(super) fn weighted(self, weight: f64) -> Away {
        Away { depth: self.depth * weight, factor: styk_math::pow(self.factor, weight) }
    }

    /// Puts the figure of `target` that far away from where it was.
    pub(super) fn apply(self, target: &Target, posed: &mut Posed) {
        let Some(slot) = slot_of(&objects_of(&posed.working), target.uid) else { return };
        let from = objects_of(&posed.source).get(slot).cloned().unwrap_or(Value::Null);
        let Some(record) = object_mut(&mut posed.working, slot) else { return };
        let limit = styk_eval::parallax::DEPTH_LIMIT;
        // Six decimals, as a typed Distance is stored.
        let depth = ((number(&from, "_stykDepth").unwrap_or(0.0) + self.depth).clamp(-limit, limit) * 1e6).round() / 1e6;
        if depth == 0.0 { record.remove("_stykDepth"); } else { record.set("_stykDepth", Value::Num(depth)); }
        if let Some(scale) = number(&from, "scale") {
            record.set("scale", Value::Num(scale * self.factor));
        }
    }
}

impl Editor {
    /// Whether the path of `target` is a 3D bone's, to be pulled in the scene.
    pub(super) fn pulls_bone(&self, target: &Target, posed: &Posed) -> bool {
        let objects = objects_of(&posed.source);
        let Some(joint) = target.joint.filter(|j| j.fract() == 0.0 && *j >= 0.0) else { return false };
        slot_of(&objects, target.uid).is_some_and(|slot| {
            self.figure_value(&objects[slot]).get("segments").and_then(|s| s.item(joint as usize)).is_some_and(|s| s.path(&["_stykRig", "spatial", "origin"]).is_some_and(Value::truthy))
        })
    }

    /// Turns the bone of `target` in `posed`, from its pose as it was, so that its joint goes `pull` from where it is. Whether anything
    /// changed.
    pub(super) fn pull_bone(&mut self, target: &Target, posed: &mut Posed, pull: Pull) -> Result<bool, EditError> {
        let (Some(id), Some(joint)) = (target.uid, target.joint) else { return Ok(false) };
        let working = styk_eval::records::snapshot_pose_frame_of(&posed.source, None);
        // The editor at that tick, with this joint selected and a drag of it open, is what poses it: all of it is put back after.
        let index = self.frame_index;
        let before = posed.baseline.clone();
        let authored = self.authored.replace(Authored { frame: working, source: posed.source.clone(), tick: posed.tick, transaction: false, definitions_start: None, key_at_playhead: false, key_at_playhead_layers: Vec::new() });
        let serial = self.drag.as_ref().map_or(0, |drag| drag.serial);
        let drag = self.drag.replace(Drag::posing(index, before, self.selection_state(), serial));
        let (retained, tick) = (self.retained.take(), std::mem::replace(&mut self.tick, posed.tick));
        let selection = std::mem::replace(&mut self.selection, Selection { uid: Some(id as u32), uids: vec![id as u32], joint: joint as i64 });
        let metadata = std::mem::take(&mut self.selection_metadata);
        let events = self.events.len();
        let result = self.pull_selected(pull);
        let frame = std::mem::replace(&mut self.authored, authored).map(|edit| edit.frame);
        self.events.truncate(events);
        (self.drag, self.retained, self.tick, self.selection, self.selection_metadata) = (drag, retained, tick, selection, metadata);
        let moved = result?;
        if let Some(objects) = frame.as_ref().and_then(|frame| frame.get("objects")).filter(|_| moved).cloned()
            && let Some(record) = posed.working.make_obj()
        {
            record.set("objects", objects);
        }
        Ok(moved)
    }

    /// Pulls the joint selected, from where it is seen to be.
    fn pull_selected(&mut self, Pull { view, by, stretch, of }: Pull) -> Result<bool, EditError> {
        let index = self.selection.joint as usize;
        self.posing_view = Some(view);
        let context = self.spatial_context();
        self.posing_view = None;
        let Some(at) = context?.and_then(|context| {
            let at = of.and_then(|id| context.figure.plan.index_of.get(&id).copied()).map_or(index, |at| at as usize);
            let (bone, frame) = (crate::spatial::bone(&context.figure, at)?, context.frames.get(at).copied().flatten()?);
            Some(context.seen(context.world(styk_eval::rig::spatial_point(&frame, if of.is_some() { bone.origin } else { bone.tip }))))
        }) else { return Ok(false) };
        let place = |x: f64, y: f64| {
            let mut place = styk_doc::Obj::new();
            place.set("x", Value::Num(x));
            place.set("y", Value::Num(y));
            Value::object(place)
        };
        let mut options = styk_doc::Obj::new();
        options.set("view", Value::nums(&view));
        options.set("anchor", place(at[0], at[1]));
        options.set("snap", Value::Bool(false));
        if stretch {
            options.set("stretch", Value::Bool(true));
        }
        self.pose_joint(at[0] + by[0], at[1] + by[1], &Value::object(options))
    }
}

#[cfg(test)]
mod tests {
    use styk_doc::Value;

    use crate::{Editor, Options};

    fn parse(text: &str) -> Value {
        styk_doc::json::parse(text.as_bytes()).unwrap()
    }

    /// The first state of a recorded session of a 3D figure on a layer sheet, as a fresh editor.
    fn editor(name: &str) -> Editor {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(format!("../../tests/edit/{name}.reference.json"));
        let reference = styk_doc::json::parse(&std::fs::read(path).unwrap()).unwrap();
        let first = reference.get("steps").unwrap().item(0).unwrap();
        let mut editor = Editor::new(parse(first.get("document").unwrap().as_str().unwrap()), Options { property_channels: true, layer_timeline: true, auto_key: false });
        let counter = |key: &str| first.get("state").unwrap().get(key).and_then(Value::as_f64).unwrap_or(0.0) as u64;
        editor.set_counters(counter("layerRevision"), counter("nextFrameIdentity"), counter("nextUid"));
        let uid = first.path(&["state", "selectedUid"]).and_then(Value::as_f64).unwrap();
        editor.call("select", &[Value::Num(uid), Value::Num(-1.0)]).unwrap();
        editor
    }

    /// A trail's points by tick, as the interface reads them: `[flags, from x, y, z, root x, y, depth]`.
    fn trail(editor: &Editor, target: &str) -> Vec<(f64, [f64; 7])> {
        let answer = parse(&editor.interface_trails(&parse(&format!(r#"{{"targets":[{target}]}}"#))).unwrap());
        let entry = answer.get("entries").unwrap().item(0).unwrap();
        assert_eq!(entry.get("stride").and_then(Value::as_f64), Some(12.0), "a 3D figure's rows say where it is in the scene");
        entry.get("points").and_then(Value::numbers).unwrap().chunks_exact(12).map(|r| (r[0], [r[3], r[6], r[7], r[8], r[9], r[10], r[11]])).collect()
    }

    fn at(trail: &[(f64, [f64; 7])], tick: f64) -> [f64; 7] {
        trail.iter().find(|(t, _)| *t == tick).unwrap_or_else(|| panic!("a point at {tick}")).1
    }

    const VIEW: [f64; 2] = [70.0, 20.0];

    /// Where a point of the trail is seen from `VIEW`, about its figure.
    fn seen(row: [f64; 7]) -> [f64; 3] {
        let swing = styk_eval::layout::turn(VIEW).unwrap();
        let [x, y, z] = swing.turn([row[1], row[2], row[3]]);
        [row[4] + x, row[5] + y, z]
    }

    fn pulled(editor: &mut Editor, from: [f64; 3], to: [f64; 2], rest: &str) {
        let options = parse(&format!(r#"{{"view":[{},{}],"anchor":{{"x":{},"y":{}}}{rest}}}"#, VIEW[0], VIEW[1], from[0], from[1]));
        editor.call("updateMotionPathEdit", &[parse(&format!(r#"{{"x":{},"y":{}}}"#, to[0], to[1])), options]).unwrap();
    }

    /// Bones long enough across the view to turn, `(joint, handle, parent)`.
    fn bones(editor: &Editor, uid: u32, tick: f64) -> Vec<(usize, u32)> {
        let context = editor.spatial_context().unwrap().unwrap();
        (0..context.figure.segments.len())
            .filter(|&joint| {
                let Some(bone) = crate::spatial::bone(&context.figure, joint) else { return false };
                let handle = context.figure.segments[joint].id;
                let limb = context.object.path(&["_stykIK", &handle.to_string()]).is_some_and(Value::truthy);
                // A mechanism keeps to its track, a shared control to its plane, and a planted knee steers its limb.
                if bone.motion.is_some() || limb || crate::spatial::keeps_shared_controls(&context.figure, joint) || crate::spatial::planted_limb_end(&context, joint).is_some() {
                    return false;
                }
                let target = |start: bool| format!(r#"{{"kind":"node","uid":{uid},"handleId":{handle},"joint":{joint},"start":{start}}}"#);
                let (a, b) = (seen(at(&trail(editor, &target(true)), tick)), seen(at(&trail(editor, &target(false)), tick)));
                styk_math::hypot(b[0] - a[0], b[1] - a[1]) > 12.0
            })
            .map(|joint| (joint, context.figure.segments[joint].id))
            .collect()
    }

    /// The path of a 3D joint is dragged to where it is seen, at the tick it was grabbed at, and the editor stays at the playhead with
    /// what it had selected.
    #[test]
    fn a_3d_joints_path_goes_where_it_is_dragged_as_it_is_seen() {
        let mut dragged = 0;
        for name in ["ik-spatial-free-sheet", "ik-spatial-mirrored-sheet", "ik-spatial-sheet", "ik-spatial-perspective-target-sheet"] {
            let first = editor(name);
            let uid = first.selection.uid.unwrap();
            let tick = if first.tick == 0.0 { 1.0 } else { 0.0 };
            for (joint, handle) in bones(&first, uid, tick) {
                let mut editor = editor(name);
                let target = |start: bool| format!(r#"{{"kind":"node","uid":{uid},"handleId":{handle},"joint":{joint},"start":{start}}}"#);
                let (start, p) = (seen(at(&trail(&editor, &target(true)), tick)), seen(at(&trail(&editor, &target(false)), tick)));
                let (selection, playhead, events) = (editor.selection.clone(), editor.tick, editor.events.len());
                if editor.call("beginMotionPathEdit", &[parse(&target(false)), Value::Num(tick)]).ok() != Some(Value::Bool(true)) {
                    continue;
                }
                let turned = |angle: f64| {
                    let (sin, cos) = (styk_math::sin(angle), styk_math::cos(angle));
                    [start[0] + (p[0] - start[0]) * cos - (p[1] - start[1]) * sin, start[1] + (p[0] - start[0]) * sin + (p[1] - start[1]) * cos]
                };
                // By way of somewhere else: each move starts from the pose as it was.
                pulled(&mut editor, p, turned(-0.6), "");
                pulled(&mut editor, p, turned(0.35), "");
                let label = format!("{name}, joint {joint}");
                assert_eq!((&editor.selection, editor.tick), (&selection, playhead), "{label}: the editor is where it was");
                assert!(editor.authored.is_none() && editor.posing_view.is_none() && editor.motion_path_open(), "{label}");
                assert!(editor.events.len() <= events + 2, "{label}: one event a move");
                for when in ["while it is dragged", "once it is let go of"] {
                    let now = seen(at(&trail(&editor, &target(false)), tick));
                    let to = turned(0.35);
                    assert!(styk_math::hypot(now[0] - to[0], now[1] - to[1]) < 0.05, "{label}, {when}: at {now:?}, not {to:?}");
                    assert!((now[2] - p[2]).abs() < 0.05, "{label}, {when}: as far from the eye as it was");
                    if when == "while it is dragged" {
                        assert_eq!(editor.call("commitMotionPathEdit", &[]).unwrap(), Value::Bool(true), "{label}");
                    }
                }
                editor.call("undo", &[]).unwrap();
                let back = seen(at(&trail(&editor, &target(false)), tick));
                assert!(styk_math::hypot(back[0] - p[0], back[1] - p[1]) < 1e-6, "{label}: undone");
                dragged += 1;
            }
        }
        assert!(dragged > 4, "{dragged} bones");
    }

    /// Dragged by the start of the bone after it, as Layout view dots joints, a bone turns as by its own end.
    #[test]
    fn a_bone_is_pulled_by_the_joint_that_hangs_from_it() {
        let name = "ik-spatial-free-sheet";
        let first = editor(name);
        let uid = first.selection.uid.unwrap();
        let context = first.spatial_context().unwrap().unwrap();
        let mut pulls = 0;
        for (joint, handle) in bones(&first, uid, 1.0) {
            let Some(child) = context.figure.segments.iter().enumerate().find_map(|(i, s)| crate::spatial::bone(&context.figure, i).filter(|bone| bone.parent == handle).map(|_| s.id)) else { continue };
            let mut editor = editor(name);
            let hung = format!(r#"{{"kind":"node","uid":{uid},"handleId":{child},"start":true}}"#);
            let p = seen(at(&trail(&editor, &hung), 1.0));
            editor.call("beginMotionPathEdit", &[parse(&format!(r#"{{"kind":"node","uid":{uid},"handleId":{handle},"joint":{joint}}}"#)), Value::Num(1.0)]).unwrap();
            let start = seen(at(&trail(&editor, &format!(r#"{{"kind":"node","uid":{uid},"handleId":{handle},"start":true}}"#)), 1.0));
            let across = [(start[1] - p[1]) * 0.4, (p[0] - start[0]) * 0.4];
            pulled(&mut editor, p, [p[0] + across[0], p[1] + across[1]], &format!(r#","of":{child}"#));
            let now = seen(at(&trail(&editor, &hung), 1.0));
            let angle = |p: [f64; 2]| styk_math::atan2(p[1] - start[1], p[0] - start[0]);
            assert!((angle([now[0], now[1]]) - angle([p[0] + across[0], p[1] + across[1]])).abs() < 1e-3, "joint {joint} by {child}: from {p:?} to {now:?}");
            pulls += 1;
        }
        assert!(pulls > 0);
    }

    /// The origin of a 3D figure goes nearer or farther by its path too, and the frames beside it by their share.
    #[test]
    fn a_3d_figures_path_takes_it_nearer_and_farther() {
        let mut editor = editor("ik-spatial-free-sheet");
        let uid = editor.selection.uid.unwrap();
        let target = format!(r#"{{"kind":"node","uid":{uid},"handleId":0,"joint":-1}}"#);
        let before = trail(&editor, &target);
        let p = at(&before, 0.0);
        assert_eq!(&p[1..4], &[0.0; 3]);
        assert_eq!(editor.call("beginMotionPathEdit", &[parse(&target), Value::Num(0.0)]).unwrap(), Value::Bool(true));
        for (x, depth, factor) in [(5.0, 2.0, 0.5), (12.0, 0.5, 0.8)] {
            editor.call("updateMotionPathEdit", &[parse(&format!(r#"{{"x":{},"y":{}}}"#, p[4] + x, p[5])), parse(&format!(r#"{{"depth":{depth},"factor":{factor}}}"#))]).unwrap();
        }
        let now = at(&trail(&editor, &target), 0.0);
        assert!((now[4] - p[4] - 12.0).abs() < 1e-3 && (now[5] - p[5]).abs() < 1e-3, "{now:?}");
        assert!((now[6] - p[6] - 0.5).abs() < 1e-6, "its depth is set from where it was, not added to: {now:?}");
        editor.call("commitMotionPathEdit", &[]).unwrap();
        assert!((at(&trail(&editor, &target), 0.0)[6] - p[6] - 0.5).abs() < 1e-6);
    }

    /// A ghost of a 3D figure is its bones in the scene: its drawn segments are hidden.
    #[test]
    fn a_3d_figures_ghost_is_its_bones() {
        let editor = editor("ik-spatial-free-sheet");
        let uid = editor.selection.uid.unwrap();
        let ghost = parse(&editor.interface_trail_ghost(&parse(&format!(r#"{{"target":{{"kind":"node","uid":{uid},"handleId":0}},"tick":1}}"#))).unwrap());
        let space = ghost.get("space").and_then(Value::numbers).expect("its bones");
        assert!(space.len() > 3 && (space.len() - 3) % 7 == 0, "{}", space.len());
        let context = editor.spatial_context().unwrap().unwrap();
        let joint = space[3] as usize;
        let row = at(&trail(&editor, &format!(r#"{{"kind":"node","uid":{uid},"handleId":{},"joint":{joint}}}"#, context.figure.segments[joint].id)), 1.0);
        assert!((0..3).all(|k| (row[1 + k] - space[7 + k]).abs() < 1e-9), "{row:?} and {:?}", &space[3..10]);
    }
}
