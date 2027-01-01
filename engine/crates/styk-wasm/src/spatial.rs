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
        length: value.get("restLength").and_then(Value::as_f64).unwrap_or(0.0),
        choice_scale: value.get("choiceScale").and_then(Value::as_f64),
        ..Default::default()
    })
}

/// A mesh skinned and drawn for given frames: its plan and what the stage draws. `joints_json` places the mesh's three
/// reference joints on the stage (`{"<joint id>": [x, y]}`), which tell its front faces; without them none shows.
/// `segments_json`: the figure's segments, for its bendy bones.
fn skinned(mesh_json: &str, segment_ids: &[f64], frames_json: &str, joints_json: &str, segments_json: Option<&str>) -> Result<(MeshPlan, styk_eval::spatial::MeshGeometry), JsError> {
    let mesh = styk_doc::json::parse(mesh_json.as_bytes()).map_err(|_| JsError::new("the mesh is not JSON"))?;
    let frames = styk_doc::json::parse(frames_json.as_bytes()).map_err(|_| JsError::new("the frames are not JSON"))?;
    let frames: Vec<Value> = frames.elements().ok_or_else(|| JsError::new("the frames are not a list"))?.into_iter().collect();
    let joints = styk_doc::json::parse(joints_json.as_bytes()).map_err(|_| JsError::new("the joints are not JSON"))?;
    let frames: Vec<SpatialFrame> = frames.iter().map(frame).collect::<Option<_>>().ok_or_else(|| JsError::new("a frame is incomplete"))?;
    let mut plan = MeshPlan::compile(&mesh, &|id| segment_ids.iter().position(|&s| s == id as f64).map(|i| i as u32)).map_err(|reason| JsError::new(&reason))?;
    if let Some(segments) = segments_json {
        let segments = styk_doc::json::parse(segments.as_bytes()).map_err(|_| JsError::new("the segments are not JSON"))?;
        plan.bendy = styk_eval::bendy::compile(&segments.elements().ok_or_else(|| JsError::new("the segments are not a list"))?.into_iter().collect::<Vec<_>>());
    }
    let joint = |id: u32| -> Option<[f64; 2]> {
        let p = joints.get(&id.to_string())?.numbers()?;
        (p.len() == 2).then(|| [p[0], p[1]])
    };
    let colors = plan.palette.clone();
    let geometry = evaluate_mesh(&plan, &|i| frames.get(i).copied(), MeshContext { root: [0.0, 0.0], scale: 1.0, figure_angle: 0.0, mirror: false, camera: None, joint: &joint, colors, face: None, bend: 1.0, squash: None, swing: None, time: 0.0, puffs: None, cloth: None, surge: None, keep_points: false, shadows: None, casts: true, before: None, remember: false })
        .ok_or_else(|| JsError::new("a bone has no frame"))?;
    Ok((plan, geometry))
}

/// The stage's posed mesh: `[x, y]` per vertex in figure space (no camera, turn or scale), as the engine skins it.
/// `mesh_json` is a figure's `_styk.spatialMesh`, `segment_ids[i]` the segment id of segment `i`, and `frames_json` one
/// frame per segment. `segments_json`, when given, is the figure's segments, for its bendy bones.
#[wasm_bindgen]
pub fn verify_skinned_mesh(mesh_json: &str, segment_ids: &[f64], frames_json: &str, joints_json: &str, segments_json: Option<String>) -> Result<Box<[f32]>, JsError> {
    let (plan, geometry) = skinned(mesh_json, segment_ids, frames_json, joints_json, segments_json.as_deref())?;
    Ok(geometry.positions[..plan.vertices * 2].into())
}

/// The faces the stage draws for those frames, as JSON: `{materials, colors, shadowAt, deepAt}`, each visible face's
/// colour index into `colors` (the palette, then a toon mesh's shadow colours from `shadowAt` on, and with a deep shadow
/// its deep shadow colours from `deepAt` on, its rim light's from `rimAt`, its shine's from `shineAt` and its soft
/// edge's three steps' from `softAt` on, as many as the palette's each; null without).
#[wasm_bindgen]
pub fn verify_mesh_faces(mesh_json: &str, segment_ids: &[f64], frames_json: &str, joints_json: &str) -> Result<String, JsError> {
    let (_, geometry) = skinned(mesh_json, segment_ids, frames_json, joints_json, None)?;
    let list = |items: Vec<String>| format!("[{}]", items.join(","));
    let materials = list(geometry.materials.iter().map(|m| m.to_string()).collect());
    let colors = list(geometry.colors.iter().map(|c| format!("[{},{},{}]", c[0], c[1], c[2])).collect());
    let shadow_at = geometry.shadow.map_or("null".to_string(), |(at, _)| at.to_string());
    use styk_eval::toon::Tone;
    let at = |tone: Tone| geometry.tone(tone).map_or("null".to_string(), |(at, _)| at.to_string());
    let (deep_at, rim_at, shine_at, soft_at) = (at(Tone::Deep), at(Tone::Rim), at(Tone::Shine), at(Tone::Soft(0)));
    Ok(format!("{{\"materials\":{materials},\"colors\":{colors},\"shadowAt\":{shadow_at},\"deepAt\":{deep_at},\"rimAt\":{rim_at},\"shineAt\":{shine_at},\"softAt\":{soft_at}}}"))
}

/// A figure's mesh as the stage draws it in a whole project at `tick` (its camera, pose, swap choices and turn): `[x, y]`
/// per vertex on the stage, or an empty list when the object `uid` draws no mesh then. For tests that check the stage
/// the editor shows (tests/support/stage-pose.mjs `stageMeshOf`).
#[wasm_bindgen]
pub fn verify_document_mesh(document_json: &str, tick: f64, uid: f64) -> Result<Box<[f32]>, JsError> {
    let document = styk_eval::open_bytes(document_json.as_bytes(), "json", "verify").map_err(|e| JsError::new(&e.to_string()))?;
    let prepared = styk_eval::prepare(document);
    let frame = prepared.evaluate(tick);
    let scene = styk_eval::geometry::build(&prepared.doc, &frame);
    let slot = frame.objects.iter().position(|o| o.uid as f64 == uid);
    let mesh = scene
        .items
        .iter()
        .filter(|item| item.kind == styk_eval::geometry::ItemKind::Mesh && Some(item.slot as usize) == slot)
        .find_map(|item| scene.mesh_of(item));
    Ok(mesh.map_or_else(|| Box::from([]), |mesh| mesh.positions.clone().into_boxed_slice()))
}
