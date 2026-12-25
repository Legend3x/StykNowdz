//! StykNowdz, the camera all the way round (docs/camera-motion.md, "Swing and Tilt"): Swing goes to ±360° and Tilt to
//! ±90°, but older versions refuse a file whose camera holds more than ±45° in `_stykSwing` or `_stykTilt`. So a file keeps
//! within that there, and the whole swing and tilt in `_stykOrbit` (`[swing, tilt]`), a field older versions keep and
//! ignore: they open it with the camera swung as far as they can. Opening puts the whole back in `_stykSwing` and
//! `_stykTilt` ([`opened`]), so everything that reads or edits a camera works on what it is; saving keeps it for older
//! versions again ([`for_older_versions`]).
//!
//! A camera whose `_stykSwing` and `_stykTilt` no longer say what its `_stykOrbit` held within the older limit was edited
//! by an older version after this one wrote it: what that version set stands, and the stale whole is let go of.

use styk_doc::Value;

use crate::camera_commands::{SWING, TILT};

/// The most older versions accept of `_stykSwing` and `_stykTilt`, either way.
pub(crate) const OLDER_LIMIT: f64 = 45.0;
/// The whole swing and tilt of a camera swung past [`OLDER_LIMIT`], as a file stores it.
pub(crate) const ORBIT: &str = "_stykOrbit";

fn degrees(camera: &Value, key: &str) -> f64 {
    camera.get(key).and_then(Value::as_f64).filter(|v| v.is_finite()).unwrap_or(0.0)
}

fn within(value: f64) -> f64 {
    value.clamp(-OLDER_LIMIT, OLDER_LIMIT)
}

/// A swing or tilt as a file stores it: left out at 0, as cameras keep them.
fn store(camera: &mut styk_doc::Obj, key: &str, value: f64) {
    if value == 0.0 {
        camera.remove(key);
    } else {
        camera.set(key, Value::Num(value));
    }
}

/// Whether saving changes `camera`: it is swung past the older limit, or holds a whole it no longer needs.
fn to_split(camera: &Value) -> bool {
    camera.get(ORBIT).is_some() || [SWING, TILT].iter().any(|key| degrees(camera, key).abs() > OLDER_LIMIT)
}

fn split(camera: &mut Value) {
    let (swing, tilt) = (degrees(camera, SWING), degrees(camera, TILT));
    let Some(record) = camera.make_obj() else { return };
    record.remove(ORBIT);
    if swing.abs() > OLDER_LIMIT || tilt.abs() > OLDER_LIMIT {
        record.set(ORBIT, Value::nums(&[swing, tilt]));
        store(record, SWING, within(swing));
        store(record, TILT, within(tilt));
    }
}

fn to_merge(camera: &Value) -> bool {
    camera.get(ORBIT).is_some()
}

fn merge(camera: &mut Value) {
    let whole = camera.get(ORBIT).and_then(Value::numbers).filter(|n| n.len() == 2 && n.iter().all(|v| v.is_finite()));
    let current = (degrees(camera, SWING), degrees(camera, TILT));
    let Some(record) = camera.make_obj() else { return };
    record.remove(ORBIT);
    if let Some(&[swing, tilt]) = whole.as_deref() {
        // Only while the older fields still hold what this whole leaves within the older limit.
        if (within(swing), within(tilt)) == current {
            store(record, SWING, swing);
            store(record, TILT, tilt);
        }
    }
}

/// Whether any frame camera of `report` (its keyframes, its layer sheet's frame sources, its movieclips' documents) is one
/// `wants` changes.
fn any_camera(report: &Value, wants: &dyn Fn(&Value) -> bool) -> bool {
    let camera_of = |frame: &Value| frame.get("camera").is_some_and(|camera| camera.is_object() && wants(camera));
    report.get("keyframes").and_then(Value::elements).is_some_and(|frames| frames.iter().any(|frame| camera_of(&frame)))
        || report.path(&["_styk", "frameSources"]).and_then(Value::as_obj).is_some_and(|sources| sources.values().iter().any(camera_of))
        || report.get("figure_types").and_then(Value::elements).is_some_and(|figures| {
            figures.iter().any(|figure| figure.path(&["_styk", "movieclip", "document"]).is_some_and(|document| any_camera(document, wants)))
        })
}

/// Changes each frame camera of `report` that `wants` changes, with `change`, copying only what holds one.
fn each_camera(report: &mut Value, wants: &dyn Fn(&Value) -> bool, change: &dyn Fn(&mut Value)) {
    if !any_camera(report, wants) {
        return;
    }
    let Some(root) = report.make_obj() else { return };
    let mut frame = |frame: &mut Value| {
        if frame.get("camera").is_some_and(|camera| camera.is_object() && wants(camera)) {
            if let Some(camera) = frame.make_obj().and_then(|f| f.get_mut("camera")) {
                change(camera);
            }
        }
    };
    if root.get("keyframes").and_then(Value::elements).is_some_and(|frames| frames.iter().any(|f| f.get("camera").is_some_and(|c| c.is_object() && wants(c)))) {
        if let Some(frames) = root.get_mut("keyframes").and_then(Value::make_arr) {
            frames.iter_mut().for_each(&mut frame);
        }
    }
    let sourced = root.get("_styk").and_then(|styk| styk.get("frameSources")).and_then(Value::as_obj).is_some_and(|sources| sources.values().iter().any(|f| f.get("camera").is_some_and(|c| c.is_object() && wants(c))));
    if sourced {
        if let Some(sources) = root.get_mut("_styk").and_then(Value::make_obj).and_then(|styk| styk.get_mut("frameSources")).and_then(Value::make_obj) {
            let keys: Vec<String> = sources.keys().map(|key| key.to_string()).collect();
            for key in keys {
                if let Some(value) = sources.get_mut(&key) {
                    frame(value);
                }
            }
        }
    }
    let nested = root.get("figure_types").and_then(Value::elements).is_some_and(|figures| {
        figures.iter().any(|figure| figure.path(&["_styk", "movieclip", "document"]).is_some_and(|document| any_camera(document, wants)))
    });
    if nested {
        if let Some(figures) = root.get_mut("figure_types").and_then(Value::make_arr) {
            for figure in figures.iter_mut() {
                if !figure.path(&["_styk", "movieclip", "document"]).is_some_and(|document| any_camera(document, wants)) {
                    continue;
                }
                let document = figure.make_obj().and_then(|f| f.get_mut("_styk")).and_then(Value::make_obj).and_then(|s| s.get_mut("movieclip")).and_then(Value::make_obj).and_then(|m| m.get_mut("document"));
                if let Some(document) = document {
                    each_camera(document, wants, change);
                }
            }
        }
    }
}

/// What opening does first: each camera's whole swing and tilt back in `_stykSwing` and `_stykTilt`.
pub(crate) fn opened(report: &mut Value) {
    each_camera(report, &to_merge, &merge);
}

/// What saving does last: each camera swung past the older limit kept within it, its whole in `_stykOrbit`.
pub(crate) fn for_older_versions(report: &mut Value) {
    each_camera(report, &to_split, &split);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn camera(json: &str) -> Value {
        styk_doc::json::parse(json.as_bytes()).unwrap()
    }

    fn document(cameras: &[&str]) -> Value {
        let frames: Vec<String> = cameras.iter().map(|c| format!("{{\"camera\":{c}}}")).collect();
        camera(&format!("{{\"keyframes\":[{}],\"_styk\":{{\"frameSources\":{{\"a\":{{\"camera\":{}}}}}}}}}", frames.join(","), cameras[0]))
    }

    fn at(document: &Value, frame: usize) -> Value {
        document.get("keyframes").unwrap().item(frame).unwrap().get("camera").unwrap().clone()
    }

    #[test]
    fn a_camera_past_45_degrees_is_saved_for_older_versions_and_opened_whole_again() {
        let mut saved = document(&[r#"{"x":0,"_stykSwing":120,"_stykTilt":-60}"#, r#"{"x":0,"_stykSwing":30}"#]);
        for_older_versions(&mut saved);
        let first = at(&saved, 0);
        assert_eq!((first.get(SWING).and_then(Value::as_f64), first.get(TILT).and_then(Value::as_f64)), (Some(45.0), Some(-45.0)), "older versions read it within their limit");
        assert_eq!(first.get(ORBIT).and_then(Value::numbers), Some(vec![120.0, -60.0]));
        let second = at(&saved, 1);
        assert!(second.get(ORBIT).is_none() && second.get(SWING).and_then(Value::as_f64) == Some(30.0), "a camera within the limit is as it was");
        let source = saved.path(&["_styk", "frameSources", "a", "camera"]).unwrap().clone();
        assert_eq!(source.get(ORBIT).and_then(Value::numbers), Some(vec![120.0, -60.0]), "a layer sheet's frame source too");
        let mut opened_again = saved.clone();
        opened(&mut opened_again);
        let first = at(&opened_again, 0);
        assert_eq!((first.get(SWING).and_then(Value::as_f64), first.get(TILT).and_then(Value::as_f64), first.get(ORBIT).is_some()), (Some(120.0), Some(-60.0), false));
        // Saving what opened gives the same file.
        for_older_versions(&mut opened_again);
        assert!(opened_again.same_data(&saved));
    }

    #[test]
    fn what_an_older_version_set_since_stands() {
        // An older version swung it back to 10 degrees, keeping the field it does not know.
        let mut edited = document(&[r#"{"_stykSwing":10,"_stykTilt":-45,"_stykOrbit":[120,-60]}"#]);
        opened(&mut edited);
        let camera = at(&edited, 0);
        assert_eq!((camera.get(SWING).and_then(Value::as_f64), camera.get(TILT).and_then(Value::as_f64), camera.get(ORBIT).is_some()), (Some(10.0), Some(-45.0), false));
    }

    #[test]
    fn a_document_without_cameras_past_the_limit_is_not_copied() {
        let mut plain = document(&[r#"{"_stykSwing":20}"#]);
        let before = plain.clone();
        for_older_versions(&mut plain);
        opened(&mut plain);
        assert!(plain.same_node(&before), "nothing to keep for older versions, nothing copied");
    }
}
