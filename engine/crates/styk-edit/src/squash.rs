//! Squash and stretch for 3D figures (StykNowdz; `src/editor-squash.mjs` on `main`, docs/SQUASH-STRETCH.md): the whole
//! figure (`_stykSquash`, evaluated in `styk_eval::squash`) or one part, with or without the parts below it (the rig's own
//! length and width, so the pose stays editable). Both keep the volume: stretching by k thins across by 1/√k. The reads
//! (`getSquash`, `getPartSquash`) are the interface's, `src/editor-squash.mjs`.

use std::collections::HashSet;

use styk_doc::{Obj, Value};
use styk_eval::squash::{read, record, SQUASH_MAX, SQUASH_MIN};

use crate::{EditError, Editor};

const WIDTH_MIN: f64 = 0.1;
const WIDTH_MAX: f64 = 5.0;

fn segments_of(figure: &Value) -> Vec<Value> {
    figure.get("segments").and_then(Value::elements).map(|e| e.iter().collect()).unwrap_or_default()
}

fn is_bone(segment: &Value) -> bool {
    segment.path(&["_stykRig", "spatial", "origin"]).is_some_and(Value::truthy)
}

fn id_of(segment: &Value) -> u32 {
    segment.get("segment_id").and_then(Value::as_f64).unwrap_or(f64::NAN) as u32
}

fn length_of(segment: &Value) -> f64 {
    segment.get("length").and_then(Value::as_f64).unwrap_or(f64::NAN)
}

impl Editor {
    /// `setSquash(patch, {label})`: the whole-figure squash changed (`{amount}`, 1 is none; `{angle}` in degrees from up
    /// and down; `{from}` 0 bottom … 1 top). `false` for a figure without 3D bones, or no change.
    pub(crate) fn set_squash(&mut self, patch: Option<&Value>, label: &str) -> Result<bool, EditError> {
        let Some((slot, object)) = self.object()? else { return Ok(false) };
        if !segments_of(&self.figure_value(&object)).iter().any(is_bone) {
            return Ok(false);
        }
        let current = read(object.get("_stykSquash"));
        let mut merged = Obj::new();
        merged.set("amount", Value::Num(current.map_or(1.0, |s| s.amount)));
        merged.set("angle", Value::Num(current.map_or(0.0, |s| s.angle)));
        merged.set("from", Value::Num(current.map_or(0.0, |s| s.from)));
        if let Some(patch) = patch.and_then(Value::as_obj) {
            for (key, value) in patch.iter() {
                merged.set(key, value.clone());
            }
        }
        let next = read(Some(&Value::object(merged)));
        if next == current {
            return Ok(false);
        }
        self.object_edit(label, move |editor| {
            let Some(record_of) = editor.frame_object_mut(slot) else { return Ok(()) };
            match next {
                Some(squash) => record_of.set("_stykSquash", record(&squash)),
                None => {
                    record_of.remove("_stykSquash");
                }
            }
            record_of.remove("runtime_segments");
            Ok(())
        })
    }

    /// `setPartSquash(amount, {below, label})`: the selected part stretched (above 1) or squashed (below 1) to `amount`
    /// of its figure's length, keeping its volume; `below` takes the parts under it along, each by the same factor.
    pub(crate) fn set_part_squash(&mut self, amount: f64, options: Option<&Value>) -> Result<bool, EditError> {
        let Some((slot, object)) = self.object()? else { return Ok(false) };
        if self.selection.joint < 0 {
            return Ok(false);
        }
        let index = self.selection.joint as usize;
        let figure = self.figure_value(&object);
        let segments = segments_of(&figure);
        let Some(segment) = segments.get(index).filter(|s| is_bone(s) && length_of(s) > 1e-9) else { return Ok(false) };
        let len_flag = object.get("len_flag").is_some_and(Value::truthy);
        let own_lengths: Vec<f64> = if len_flag { object.get("lengths").and_then(Value::numbers).unwrap_or_default() } else { segments.iter().map(length_of).collect() };
        let before = own_lengths.get(index).copied().unwrap_or(f64::NAN) / length_of(segment);
        if !amount.is_finite() || !(SQUASH_MIN..=SQUASH_MAX).contains(&amount) {
            return Err(crate::invalid_with("errors.editorSquash.outOfRange", vec![("min", Value::Num(SQUASH_MIN)), ("max", Value::Num(SQUASH_MAX))]));
        }
        let factor = amount / before;
        if (factor - 1.0).abs() < 1e-9 {
            return Ok(false);
        }
        let below = options.and_then(|o| o.get("below")).is_some_and(Value::truthy);
        let label = options.and_then(|o| o.get("label")).and_then(Value::as_str).unwrap_or("Squash and stretch part").to_string();
        let mut ids = HashSet::from([id_of(segment)]);
        if below {
            let mut grew = true;
            while grew {
                grew = false;
                for s in &segments {
                    let parent = s.path(&["_stykRig", "spatial", "parent"]).and_then(Value::as_f64).map(|p| p as u32);
                    if is_bone(s) && parent.is_some_and(|p| ids.contains(&p)) && ids.insert(id_of(s)) {
                        grew = true;
                    }
                }
            }
        }
        let mut shape = object.path(&["_stykSpatial", "shape"]).and_then(Value::as_obj).cloned().unwrap_or_default();
        let mut lengths = own_lengths;
        for (i, s) in segments.iter().enumerate() {
            if !ids.contains(&id_of(s)) || !(length_of(s) > 1e-9) {
                continue;
            }
            let mut current = crate::spatial_shape::spatial_shape(&object, id_of(s));
            let width = current.get("width").and_then(Value::as_f64).unwrap_or(f64::NAN) / factor.sqrt();
            current.set("width", Value::Num(width.clamp(WIDTH_MIN, WIDTH_MAX)));
            shape.set(&id_of(s).to_string(), Value::object(current));
            if let Some(length) = lengths.get_mut(i) {
                *length *= factor;
            }
        }
        let mut state = object.get("_stykSpatial").and_then(Value::as_obj).cloned().unwrap_or_default();
        state.set("shape", Value::object(shape));
        let mut candidate = object.as_obj().cloned().unwrap_or_default();
        candidate.set("_stykSpatial", Value::object(state.clone()));
        crate::load::spatial_pose(&Value::object(candidate), &figure)?;
        let typed = self.prepared()?.doc.figure(object.get("figure_type_id").and_then(Value::as_f64).unwrap_or(f64::NAN) as u32).cloned();
        self.object_edit_with(&label, true, move |editor| {
            let Some(record) = editor.frame_object_mut(slot) else { return Ok(()) };
            if let Some(figure) = &typed {
                crate::ik::release_spatial_chain(record, figure, index);
            }
            record.set("_stykSpatial", Value::object(state));
            record.set("lengths", Value::nums(&lengths));
            record.set("len_flag", Value::Num(1.0));
            record.remove("runtime_segments");
            Ok(())
        })
    }

    /// The squash commands by their JavaScript names; `None` for other calls.
    pub(crate) fn squash_call(&mut self, method: &str, args: &[Value]) -> Option<Result<Value, EditError>> {
        let label = |at: usize, fallback: &str| args.get(at).and_then(|o| o.get("label")).and_then(Value::as_str).unwrap_or(fallback).to_string();
        Some(match method {
            "setSquash" => {
                let label = label(1, "Squash and stretch");
                self.set_squash(args.first(), &label).map(Value::Bool)
            }
            "resetSquash" => {
                let mut rest = Obj::new();
                rest.set("amount", Value::Num(1.0));
                self.set_squash(Some(&Value::object(rest)), "Reset squash and stretch").map(Value::Bool)
            }
            "setPartSquash" => self.set_part_squash(args.first().and_then(Value::as_f64).unwrap_or(f64::NAN), args.get(1)).map(Value::Bool),
            _ => return None,
        })
    }
}
