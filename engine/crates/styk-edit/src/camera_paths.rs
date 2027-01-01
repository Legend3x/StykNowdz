//! StykNowdz, a camera that rides a path (docs/camera-motion.md, "Path"): what a `path` clip stores, and how a file keeps
//! it and slow motion. Older versions refuse a move whose type they do not know, and the whole file with it, so a file holds
//! these clips apart in `_styk.cameraPaths` (`{version, clips}`), which older versions keep and ignore: they open it with the
//! camera its keys give. Opening puts them back among the camera's other moves ([`opened`]); saving takes them out again
//! ([`for_older_versions`]).

use styk_doc::{Obj, Value};

use crate::EditError;

/// The type of a path clip.
pub(crate) const PATH: &str = "path";
const APART: &str = "cameraPaths";
/// The fewest and most points a path has, and the farthest one stands from the stage's corner, in world units
/// (`PATH_POINTS` and `PATH_REACH` in src/camera-motion.mjs).
const POINTS: (usize, usize) = (2, 256);
const REACH: f64 = 1e7;

/// The points of a path clip: `[x, y, z]` each.
pub(crate) fn validate_points(points: Option<&Value>) -> Result<(), EditError> {
    let list: Vec<Value> = points.and_then(Value::elements).map(|e| e.iter().collect()).unwrap_or_default();
    let place = |p: &Value| p.numbers().is_some_and(|p| p.len() == 3 && p.iter().all(|v| v.is_finite() && v.abs() <= REACH));
    if list.len() < POINTS.0 || list.len() > POINTS.1 || !list.iter().all(place) {
        return Err(EditError::Invalid("errors.cameraMotion.aPathNeedsPoints".into()));
    }
    Ok(())
}

/// Whether `clip` is of a type older versions do not know.
fn is_new(clip: &Value) -> bool {
    matches!(clip.get("type").and_then(Value::as_str), Some(PATH | styk_eval::slow::KIND))
}

fn clips(report: &Value, table: &str) -> Vec<Value> {
    report.path(&["_styk", table, "clips"]).and_then(Value::elements).map(|e| e.iter().collect()).unwrap_or_default()
}

fn table(clips: Vec<Value>) -> Value {
    let mut table = Obj::new();
    table.set("version", Value::Num(1.0));
    table.set("clips", Value::array(clips));
    Value::object(table)
}

/// What opening does first: the clips kept apart are among the camera's moves again.
pub(crate) fn opened(report: &mut Value) {
    if report.path(&["_styk", APART]).is_none() {
        return;
    }
    let mut moves = clips(report, "cameraMotion");
    for clip in clips(report, APART) {
        if is_new(&clip) && !moves.iter().any(|other| other.get("id") == clip.get("id")) {
            moves.push(clip);
        }
    }
    let Some(styk) = report.make_obj().and_then(|r| r.get_mut("_styk")).and_then(Value::make_obj) else { return };
    styk.remove(APART);
    if !moves.is_empty() {
        styk.set("cameraMotion", table(moves));
    }
}

/// What saving does last: the clips older versions do not know kept apart, the camera's other moves as they are.
pub(crate) fn for_older_versions(report: &mut Value) {
    let (paths, moves): (Vec<Value>, Vec<Value>) = clips(report, "cameraMotion").into_iter().partition(is_new);
    if paths.is_empty() {
        return;
    }
    let Some(styk) = report.make_obj().and_then(|r| r.get_mut("_styk")).and_then(Value::make_obj) else { return };
    styk.set(APART, table(paths));
    if moves.is_empty() {
        styk.remove("cameraMotion");
    } else {
        styk.set("cameraMotion", table(moves));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RIDE: &str = r#"{"id":"motion-1","type":"path","start":0,"duration":24,"enabled":true,"points":[[0,0,0],[100,0,50]],"params":{"ease":1,"lag":8,"fadeIn":0,"fadeOut":0}}"#;

    fn document(styk: &str) -> Value {
        styk_doc::json::parse(format!("{{\"_styk\":{styk}}}").as_bytes()).unwrap()
    }

    #[test]
    fn a_file_keeps_paths_where_older_versions_ignore_them_and_opens_with_them_again() {
        let shake = r#"{"id":"motion-2","type":"shake"}"#;
        let whole = document(&format!(r#"{{"cameraMotion":{{"version":1,"clips":[{shake},{RIDE}]}}}}"#));
        let mut saved = whole.clone();
        for_older_versions(&mut saved);
        assert_eq!(clips(&saved, "cameraMotion").len(), 1);
        assert_eq!(clips(&saved, "cameraMotion")[0].get("type").and_then(Value::as_str), Some("shake"), "older versions read only the moves they know");
        assert!(clips(&saved, APART)[0].same_data(&styk_doc::json::parse(RIDE.as_bytes()).unwrap()));
        let mut again = saved.clone();
        opened(&mut again);
        assert!(again.same_data(&whole));
        // Alone, it leaves no moves behind for them; one without paths is as it was.
        let mut alone = document(&format!(r#"{{"cameraMotion":{{"version":1,"clips":[{RIDE}]}}}}"#));
        for_older_versions(&mut alone);
        assert!(alone.path(&["_styk", "cameraMotion"]).is_none());
        let mut none = document(&format!(r#"{{"cameraMotion":{{"version":1,"clips":[{shake}]}}}}"#));
        let before = none.clone();
        for_older_versions(&mut none);
        opened(&mut none);
        assert!(none.same_node(&before), "nothing to keep apart, nothing copied");
        // Slow motion is kept apart as a path is.
        let slow = document(&format!(r#"{{"cameraMotion":{{"version":1,"clips":[{shake},{{"id":"motion-3","type":"slowmo"}}]}}}}"#));
        let mut saved = slow.clone();
        for_older_versions(&mut saved);
        assert_eq!(clips(&saved, "cameraMotion").len(), 1);
        opened(&mut saved);
        assert!(saved.same_data(&slow));
    }

    #[test]
    fn a_path_has_two_points_or_more_of_three_numbers() {
        let points = |json: &str| validate_points(Some(&styk_doc::json::parse(json.as_bytes()).unwrap())).is_ok();
        assert!(points("[[0,0,0],[1,2,3]]"));
        assert!(!points("[[0,0,0]]") && !points("[[0,0],[1,2]]") && !points("[[0,0,0],[1,2,1e9]]") && !points("7"));
        assert!(validate_points(None).is_err());
    }
}
