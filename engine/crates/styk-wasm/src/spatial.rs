//! A 3D figure's mesh skinned for given bone frames, for verification harnesses (StykNowdz): the JavaScript tests pose a
//! 3D Nowdz model in its Pose preview and here, and check that both put every point in the same place
//! (tests/support/stage-pose.mjs). The app never calls it.

use styk_doc::Value;
use styk_eval::rig::SpatialFrame;
use styk_eval::spatial::{evaluate_mesh, MeshContext, MeshPlan};
use wasm_bindgen::prelude::*;

fn triple(value: Option<&Value>) -> Option<[f64; 3]> {
    let n = value?.numbers()?;
    (n.len() == 3).then(|| [n[0], n[1], n[2]])
}

fn quad(value: Option<&Value>) -> Option<[f64; 4]> {
    let n = value?.numbers()?;
    (n.len() == 4).then(|| [n[0], n[1], n[2], n[3]])
}

/// One bone frame as `stageFrames` gives it: `{q, t, dual, origin, axis, stretch, restLength?, choiceScale?}`.
fn frame(value: &Value) -> Option<SpatialFrame> {
    Some(SpatialFrame {
        q: quad(value.get("q"))?,
        t: triple(value.get("t"))?,
        dual: quad(value.get("dual"))?,
        origin: triple(value.get("origin"))?,
        axis: triple(value.get("axis"))?,
        stretch: value.get("stretch").and_then(Value::as_f64).unwrap_or(1.0),
        rest_length: value.get("restLength").and_then(Value::as_f64).unwrap_or(1.0),
        choice_scale: value.get("choiceScale").and_then(Value::as_f64),
        ..Default::default()
    })
}

/// The stage's posed mesh: `[x, y]` per vertex in figure space (no camera, turn or scale), as the engine skins it.
/// `mesh_json` is a figure's `_styk.spatialMesh`, `segment_ids[i]` the segment id of segment `i`, and `frames_json` one
/// frame per segment.
#[wasm_bindgen]
pub fn verify_skinned_mesh(mesh_json: &str, segment_ids: &[f64], frames_json: &str) -> Result<Box<[f32]>, JsError> {
    let mesh = styk_doc::json::parse(mesh_json.as_bytes()).map_err(|_| JsError::new("the mesh is not JSON"))?;
    let frames = styk_doc::json::parse(frames_json.as_bytes()).map_err(|_| JsError::new("the frames are not JSON"))?;
    let frames: Vec<SpatialFrame> = frames.elements().ok_or_else(|| JsError::new("the frames are not a list"))?.into_iter().map(|f| frame(&f)).collect::<Option<_>>().ok_or_else(|| JsError::new("a frame is incomplete"))?;
    let plan = MeshPlan::compile(&mesh, &|id| segment_ids.iter().position(|&s| s == id as f64).map(|i| i as u32)).map_err(|reason| JsError::new(&reason))?;
    let colors = plan.palette.clone();
    let geometry = evaluate_mesh(
        &plan,
        &|i| frames.get(i).copied(),
        MeshContext { root: [0.0, 0.0], scale: 1.0, figure_angle: 0.0, mirror: false, camera: None, joint: &|_| None, colors },
    )
    .ok_or_else(|| JsError::new("a bone has no frame"))?;
    Ok(geometry.positions[..plan.vertices * 2].into())
}
