//! Editing a figure's 2D face (StykNowdz, src/editor-face.mjs, docs/FACE-RIG.md): the values live on the posed object as
//! `_stykFace` and key and tween like the rest of the pose.

use styk_doc::Value;
use styk_eval::face::{self, FaceValue, FaceValues, Feature};

use crate::{EditError, Editor};

impl Editor {
    /// The face of the selected figure's definition (`spatialMesh.face`), read as the commands need it.
    fn selected_face(&self) -> Result<Option<(usize, Value, Vec<Feature>)>, EditError> {
        let Some((slot, object)) = self.object()? else { return Ok(None) };
        let features = self.figure_of(&object).and_then(|figure| figure.get("_styk")?.get("spatialMesh")?.get("face").and_then(face::read_features));
        Ok(features.map(|features| (slot, object, features)))
    }

    /// `setFaceValues(patch, {label, linked})`: changes some face values on the selected figure (`{eyeL: {s: 2}}`), one
    /// undo step or part of the gesture in progress. `linked` copies each change onto the features that show the same
    /// drawings (a mirrored eye or brow), whose look the drawing turns so equal values look the same way, and onto a
    /// side linked with it (StykNowdz: a face from layers' paired eyes or brows, `face::linked_with`), a brow's tilt
    /// turned the other way so the two tilt alike. False when the cleaned values are what the pose already has.
    pub(crate) fn set_face_values(&mut self, patch: &Value, options: &Value) -> Result<bool, EditError> {
        let Some((slot, object, features)) = self.selected_face()? else { return Ok(false) };
        let Some(patch) = face::parse_values(Some(patch)) else { return Ok(false) };
        let label = options.get("label").and_then(Value::as_str).unwrap_or("Face").to_string();
        let linked = options.get("linked").is_some_and(Value::truthy);
        let mut changes: FaceValues = (*patch).clone();
        if linked {
            for (id, v) in patch.iter() {
                let Some(feature) = features.iter().find(|f| &f.id == id) else { continue };
                let source = face::drawings_of(&features, feature).id.clone();
                for other in &features {
                    let linked = face::linked_with(feature, other);
                    if other.id == feature.id || patch.iter().any(|(p, _)| p == &other.id) || (face::drawings_of(&features, other).id != source && !linked) || other.kind != feature.kind {
                        continue;
                    }
                    if !changes.iter().any(|(c, _)| c == &other.id) {
                        let mut copy = *v;
                        if linked && feature.kind == "brow" {
                            copy.a = copy.a.map(|a| -a);
                        }
                        changes.push((other.id.clone(), copy));
                    }
                }
            }
        }
        let current = face::parse_values(object.get("_stykFace")).map(|v| (*v).clone()).unwrap_or_default();
        let mut next = current.clone();
        for (id, v) in changes {
            let at = match next.iter().position(|(n, _)| n == &id) {
                Some(at) => at,
                None => {
                    next.push((id, FaceValue::default()));
                    next.len() - 1
                }
            };
            let merged = &mut next[at].1;
            for (key, value) in [("s", v.s), ("x", v.x), ("y", v.y), ("r", v.r), ("a", v.a), ("o", v.o)] {
                if value.is_some() {
                    match key {
                        "s" => merged.s = value,
                        "x" => merged.x = value,
                        "y" => merged.y = value,
                        "r" => merged.r = value,
                        "a" => merged.a = value,
                        _ => merged.o = value,
                    }
                }
            }
        }
        // As `same(clean, current)`: the cleaned values against what the pose stores, nothing being rest.
        let clean = face::clean_values(&features, &next);
        if clean.as_ref().map_or(current.is_empty(), |clean| clean == &current) {
            return Ok(false);
        }
        let stored = clean.as_ref().map(face::stored_record);
        self.object_edit(&label, move |editor| {
            if let Some(record) = editor.frame_object_mut(slot) {
                match stored {
                    Some(stored) => record.set("_stykFace", stored),
                    None => {
                        record.remove("_stykFace");
                    }
                }
            }
            Ok(())
        })
    }

    /// `blinkFace(closed, frames = 2)`: each eye in `closed` (`[[feature id, closed state]]`) closed at the playhead and
    /// back to the state it shows two frames on, keyed at both as auto key would. The playhead and selection stay.
    pub(crate) fn blink_face(&mut self, closed: &Value, frames: Option<f64>) -> Result<bool, EditError> {
        let Some((_, _, features)) = self.selected_face()? else { return Ok(false) };
        let list: Vec<(String, f64)> = closed.as_arr().unwrap_or(&[]).iter().filter_map(|pair| Some((pair.item(0)?.as_str()?.to_string(), pair.item(1)?.as_f64()?))).collect();
        if list.is_empty() {
            return Ok(false);
        }
        let Some(uid) = self.selection.uid else { return Ok(false) };
        let frames = frames.filter(|f| f.is_finite()).unwrap_or(2.0);
        // What each eye shows now, to go back to.
        let shown = self.shown_face_values(&features)?;
        let state_of = |id: &str| shown.iter().find(|(f, _)| f == id).map_or(0.0, |(_, v)| v[0]);
        let entries = |pick: &dyn Fn(&str, f64) -> f64| {
            let mut out = styk_doc::Obj::new();
            for (id, s) in &list {
                let mut v = styk_doc::Obj::new();
                v.set("s", Value::Num(pick(id, *s)));
                out.set(id, Value::object(v));
            }
            Value::object(out)
        };
        let (shut, back) = (entries(&|_, s| s), entries(&|id, _| state_of(id)));
        let mut options = styk_doc::Obj::new();
        options.set("label", Value::str("Blink"));
        let options = Value::object(options);
        let (tick, auto) = (self.tick, self.auto_key);
        self.auto_key = true;
        let result = (|| -> Result<bool, EditError> {
            let mut changed = self.set_face_values(&shut, &options)?;
            self.seek_options_checked(tick + frames, true, &mut || Ok(()))?;
            self.select(Some(uid), -1, false, false)?;
            changed = self.set_face_values(&back, &options)? || changed;
            Ok(changed)
        })();
        self.auto_key = auto;
        self.seek_options_checked(tick, true, &mut || Ok(()))?;
        self.select(Some(uid), -1, false, false)?;
        result
    }

    /// `resetFace()`: the selected figure's face back to rest.
    pub(crate) fn reset_face(&mut self) -> Result<bool, EditError> {
        let Some((slot, object, _)) = self.selected_face()? else { return Ok(false) };
        if !object.get("_stykFace").is_some_and(Value::truthy) {
            return Ok(false);
        }
        self.object_edit("Reset face", move |editor| {
            if let Some(record) = editor.frame_object_mut(slot) {
                record.remove("_stykFace");
            }
            Ok(())
        })
    }

    /// `faceValues()` of the selected figure as the frame on show has them (tweened): `[s, x, y, r, a, o]` per feature.
    fn shown_face_values(&self, features: &[Feature]) -> Result<Vec<(String, [f64; 6])>, EditError> {
        let (_, frame, _) = self.evaluate()?;
        let values = self.selection.uid.and_then(|uid| frame.objects.iter().find(|o| o.uid == uid)).and_then(|o| o.face.clone());
        Ok(features
            .iter()
            .map(|f| (f.id.clone(), face::feature_value(features, f, values.as_ref().and_then(|v| v.iter().find(|(id, _)| id == &f.id)).map(|(_, v)| v))))
            .collect())
    }
}
