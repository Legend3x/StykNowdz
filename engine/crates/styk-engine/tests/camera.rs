//! What the scene camera does to drawn frames: prepared frames are always shown
//! through it, edit frames only in the camera preview (docs/engine/evaluation.md).

use std::sync::OnceLock;
use std::time::Instant;

use styk_engine::edit::{EditOptions, EditScene};
use styk_engine::{Budgets, Engine};
use styk_eval::drawlist::{encode_with, Overrides};

fn clock() -> f64 {
    static START: OnceLock<Instant> = OnceLock::new();
    START.get_or_init(Instant::now).elapsed().as_secs_f64() * 1000.0
}

/// The editor-built parallax fixture: a back layer (response 0.25, reference at
/// (60, -30)) and a front layer (1.5 across, 0.6 down, reference at (-40, 20)).
fn parallax_engine() -> Engine {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../styk-eval/tests/fixtures/eval/parallax-layers.json");
    let engine = Engine::new(clock, Budgets::for_device(None));
    engine.open(&std::fs::read(path).expect("fixture"), "json", "parallax-layers").expect("opens");
    engine
}

#[test]
fn prepared_frames_move_parallax_layers() {
    let engine = parallax_engine();
    let generation = engine.generation().unwrap();
    let prepared = &generation.prepared;
    for tick in [3u32, 11, 20] {
        let frame = prepared.evaluate(tick as f64);
        let parallax = frame.parallax.clone().expect("the camera has travelled: layers move");
        let scene = styk_eval::geometry::build(&prepared.doc, &frame);
        let translations = parallax.translations(&[]);
        let moved = encode_with(&prepared.doc, &generation.assets, &scene, &Overrides { translations: &translations, ..Default::default() });
        let still = encode_with(&prepared.doc, &generation.assets, &scene, &Overrides::default());
        let drawn = engine.frame_now(tick).expect("prepared");
        assert_eq!(drawn.list.prims, moved.prims, "tick {tick}: the prepared frame is drawn with its parallax");
        assert_ne!(drawn.list.prims, still.prims, "tick {tick}: parallax moves something");
    }
}

#[test]
fn edit_frames_move_parallax_layers_only_through_the_camera() {
    let engine = parallax_engine();
    let generation = engine.generation().unwrap();
    let mut scene = EditScene::default();
    // The front figure (uid 2) alone, with the camera at (100, 0).
    let pose = r#"{"camera":{"is_default":false,"x":100,"y":0,"scale":1,"angle_rad":0},"objects":[{"unique_id":2,"figure_type_id":2,"root_x":300,"root_y":150,"scale":1,"angles":[0.8,2,0]}]}"#;
    scene.update(&generation, pose.as_bytes()).unwrap();
    let workspace = scene.draw_list(&generation, &EditOptions::default()).unwrap().unwrap();
    let preview = scene.draw_list(&generation, &EditOptions { camera: true, ..Default::default() }).unwrap().unwrap();
    let dragged = scene.draw_list(&generation, &EditOptions { camera: true, translations: &[(0, [5.0, 1.0])], ..Default::default() }).unwrap().unwrap();
    // (1 - 1.5) × (100 - -40) across and (1 - 0.6) × (0 - 20) down; a drag adds to it.
    let shift = |list: &styk_eval::drawlist::DrawList, d: [f32; 2]| list.prims.iter().zip(&workspace.prims).filter(|(_, w)| w.kind & 255 == styk_eval::drawlist::K_CAPSULE).all(|(p, w)| p.a == [w.a[0] + d[0], w.a[1] + d[1], w.a[2] + d[0], w.a[3] + d[1]]);
    assert!(workspace.prims.iter().filter(|p| p.kind & 255 == styk_eval::drawlist::K_CAPSULE).count() == 3, "three segments");
    assert!(shift(&preview, [-70.0, -8.0]), "the front layer moves against the camera in the preview");
    assert!(shift(&dragged, [-65.0, -7.0]), "a drag adds to the parallax");
}

/// In the camera preview an edit frame is seen through the camera at its time on the
/// camera-motion clips (`cameraAtTime`: follow travel, then impulses), the same camera
/// a prepared frame of that tick has; without that time it is the authored camera.
#[test]
fn edit_frames_in_the_preview_follow_and_shake() {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../styk-eval/tests/fixtures/eval/follow-figures.json");
    let engine = Engine::new(clock, Budgets::for_device(None));
    engine.open(&std::fs::read(path).expect("fixture"), "json", "follow-figures").expect("opens");
    let generation = engine.generation().unwrap();
    let shot = generation.prepared.evaluate(14.0).camera.expect("a camera");
    let mut scene = EditScene::default();
    let pose = |time: &str| format!(r#"{{{time}"camera":{{"is_default":true,"x":0,"y":0,"scale":1,"angle_rad":0}},"objects":[{{"unique_id":1,"figure_type_id":1,"root_x":300,"root_y":150,"scale":1,"angles":[0.8,2,0]}}]}}"#);
    scene.update(&generation, pose(r#""_cameraMotionTick":14,"#).as_bytes()).unwrap();
    scene.draw_list(&generation, &EditOptions { camera: true, ..Default::default() }).unwrap().unwrap();
    let camera = scene.camera().expect("a camera");
    assert!(!camera.is_default && camera.x != 0.0, "the follow clip and the shake move the camera");
    assert_eq!([camera.x, camera.y, camera.scale, camera.angle], [shot.x, shot.y, shot.scale, shot.angle], "the camera of the prepared frame");
    scene.update(&generation, pose("").as_bytes()).unwrap();
    scene.draw_list(&generation, &EditOptions { camera: true, ..Default::default() }).unwrap().unwrap();
    assert!(scene.camera().unwrap().is_default, "without a camera-motion time, the authored camera");
}

fn follow_engine(duration: Option<f64>) -> Engine {
    use styk_doc::{json, Value};
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../styk-eval/tests/fixtures/eval/follow-figures.json");
    let mut value = json::parse(&std::fs::read(path).unwrap()).unwrap();
    if let Some(duration) = duration {
        let clips = value.make_obj().unwrap().get_mut("_styk").unwrap().make_obj().unwrap().get_mut("cameraMotion").unwrap().make_obj().unwrap().get_mut("clips").unwrap().make_arr().unwrap();
        for clip in clips { if clip.get("type").and_then(Value::as_str) == Some("follow") { clip.make_obj().unwrap().set("duration", Value::Num(duration)); } }
    }
    let engine = Engine::new(clock, Budgets::for_device(None));
    engine.open(json::to_string(&value).as_bytes(), "json", "cold follow").unwrap();
    engine
}

fn follow_pose(tick: f64) -> Vec<u8> {
    format!(r#"{{"_cameraMotionTick":{tick},"camera":{{"is_default":true,"x":0,"y":0,"scale":1,"angle_rad":0}},"objects":[{{"unique_id":1,"figure_type_id":1,"root_x":300,"root_y":150,"scale":1,"angles":[0.8,2,0]}}]}}"#).into_bytes()
}

#[test]
fn cold_edit_follow_reads_do_not_prepare_a_late_path_or_use_the_authored_camera() {
    let engine = follow_engine(Some(100_000.0));
    let generation = engine.generation().unwrap();
    let mut scene = EditScene::default();
    scene.update(&generation, &follow_pose(90_000.0)).unwrap();
    let authored = scene.camera();
    assert!(generation.prepared.travel_ready(authored, 90_000.0).is_none());
    for _ in 0..100 {
        assert!(scene.draw_list(&generation, &EditOptions { camera: true, ..Default::default() }).unwrap().is_none());
        assert_eq!(scene.camera_pending(), Some(90_000.0));
    }
    assert!(generation.prepared.travel_ready(authored, 90_000.0).is_none(), "only workers may extend the same path");
    assert_eq!(scene.camera(), authored, "the undrawn pose is never presented as an authored-camera approximation");
    assert_eq!(engine.frame_stats().prepared, 0);
}

#[test]
fn existing_worker_frame_tickets_warm_the_exact_edit_and_monitor_prepared_owner() {
    use styk_engine::thumbnails::monitor::MonitorFrame;
    let engine = follow_engine(None);
    let generation = engine.generation().unwrap();
    let mut scene = EditScene::default();
    scene.update(&generation, &follow_pose(14.0)).unwrap();
    assert!(scene.draw_list(&generation, &EditOptions { camera: true, ..Default::default() }).unwrap().is_none());
    // A ready tick in another engine/generation projection cannot make this path ready.
    let other = follow_engine(None);
    other.frame_now(14).unwrap();
    assert!(generation.prepared.travel_ready(scene.camera(), 14.0).is_none());
    engine.request(14, &[14]);
    while engine.step() {}
    let drawn = scene.draw_list(&generation, &EditOptions { camera: true, ..Default::default() }).unwrap().unwrap();
    assert_eq!(scene.camera_pending(), None);
    assert_eq!(scene.camera(), engine.frame(14).unwrap().camera);
    let mut monitor = MonitorFrame::edit(engine.clone(), generation, &scene, vec![], vec![], true);
    let (snapshot, camera) = monitor.prepare().unwrap().unwrap();
    assert_eq!(camera, scene.camera());
    assert_eq!(snapshot.prims, drawn.prims);
}

#[test]
fn floor_ticket_warms_a_fractional_pose_when_the_ceil_ticket_is_past_a_follow_clip() {
    let engine = follow_engine(Some(15.0));
    let generation = engine.generation().unwrap();
    let mut scene = EditScene::default();
    scene.update(&generation, &follow_pose(16.75)).unwrap();
    assert!(scene.draw_list(&generation, &EditOptions { camera: true, ..Default::default() }).unwrap().is_none());
    engine.request(16, &[17, 16]);
    while engine.step() {}
    let ready = generation.prepared.travel_ready(scene.camera(), 16.75);
    assert!(ready.is_some(), "the floor ticket warms the exact shared path at its fractional end");
    assert!(scene.draw_list(&generation, &EditOptions { camera: true, ..Default::default() }).unwrap().is_some());
    assert_eq!(scene.camera_pending(), None);
}

#[test]
fn definitions_only_follow_waits_for_its_complete_target_owner() {
    use std::sync::Arc;
    use styk_engine::Generation;
    use styk_eval::eval::Prepared;
    let engine = follow_engine(None);
    let complete = engine.generation().unwrap();
    let mut definitions = (*complete.prepared.doc).clone();
    definitions.keyframes.clear();
    let generation = Generation { id: complete.id + 1, lineage: complete.lineage, revision: 2,
        prepared: Arc::new(Prepared::new(Arc::new(definitions))), assets: complete.assets.clone(), open_ms: 0.0, anchors: None };
    assert_eq!(generation.playable_ticks(), 0);
    assert_eq!(generation.prepared.total_ticks, 1, "the empty definitions projection has no playable target timeline");
    let mut scene = EditScene::default();
    scene.update(&generation, &follow_pose(14.0)).unwrap();
    for _ in 0..100 {
        assert!(scene.draw_list(&generation, &EditOptions { camera: true, ..Default::default() }).unwrap().is_none());
    }
    assert!(generation.prepared.travel_ready(scene.camera(), 14.0).is_none());
    engine.request(14, &[14]);
    while engine.step() {}
    assert!(generation.prepared.travel_ready(scene.camera(), 14.0).is_none(), "a different complete owner's warm path cannot certify this empty projection");
    assert!(scene.draw_list(&complete, &EditOptions { camera: true, ..Default::default() }).unwrap().is_some());
    assert_eq!(scene.camera(), engine.frame(14).unwrap().camera);
}

/// StykNowdz, the camera all the way round (docs/LAYOUT-VIEW.md): swung, each flat figure is drawn on its layer's plane,
/// laid where the camera sees it (`LayerKind::Plane` with the parallax's projective map); unswung there is none. Drawn on
/// the processor, the swung frame still shows its figures, elsewhere than unswung. A quarter turn round, a layer behind or
/// before the stage is seen as a floor is, running off toward the horizon (the stage's own plane, through the eye, is a
/// line: `parallax.rs`'s `a_plane_is_seen_point_by_point_as_its_points_are`).
#[test]
fn a_swung_camera_draws_flat_figures_on_their_layers_planes() {
    use styk_eval::drawlist::{DrawList, LayerKind};
    let engine = parallax_engine();
    let generation = engine.generation().unwrap();
    let prepared = &generation.prepared;
    let doc = &prepared.doc;
    let encode = |swing: f64| -> (DrawList, Vec<Option<[f64; 9]>>) {
        let mut frame = prepared.evaluate(0.0);
        let camera = styk_eval::doc::Camera { is_default: false, swing, x: 30.0, ..frame.camera.unwrap_or_default() };
        frame.camera = Some(camera);
        frame.parallax = styk_eval::parallax::resolve(doc, &frame, Some(&camera));
        let scene = styk_eval::geometry::build(doc, &frame);
        let parallax = frame.parallax.clone();
        let translations = parallax.as_ref().map(|p| p.translations(&[])).unwrap_or_default();
        let push = parallax.as_ref().map(|p| p.push()).unwrap_or_default();
        let list = encode_with(doc, &generation.assets, &scene, &Overrides { translations: &translations, push, ..Default::default() });
        (list, parallax.map(|p| p.planes.clone()).unwrap_or_default())
    };
    let planes_of = |list: &DrawList| list.layers.iter().filter_map(|l| match l.kind { LayerKind::Plane { to_world, .. } => Some(to_world), _ => None }).collect::<Vec<_>>();
    let (still, none) = encode(0.0);
    assert!(planes_of(&still).is_empty() && none.is_empty(), "unswung, nothing is on a plane");
    let (swung, planes) = encode(30.0);
    let figures = prepared.evaluate(0.0).objects.len();
    assert!(figures >= 2 && planes.len() == figures && planes.iter().all(Option::is_some), "every figure is flat: {planes:?}");
    let drawn = planes_of(&swung);
    assert_eq!(drawn.len(), figures, "a plane each");
    for plane in planes.iter().flatten() {
        assert!(drawn.contains(plane), "drawn on the plane the camera sees its layer on");
    }
    // On the processor: something drawn, and not where it was unswung.
    let [cw, ch] = doc.canvas.map(f64::from);
    let (w, h) = (192u32, (192.0 * ch / cw).round() as u32);
    let zoom = w as f64 / cw;
    let view = styk_raster::ViewParams {
        matrix: [zoom, 0.0, 0.0, zoom, 0.0, 0.0],
        artboard: [0.0, 0.0, w as f64, h as f64],
        clip_to_artboard: true,
        clear: [0.0, 0.0, 0.0, 0.0],
        zoom,
        pan: [0.0, 0.0],
        stretch: 1.0,
        camera_view: false,
        camera_limit: f64::INFINITY,
    };
    let pixels = |list: &DrawList| styk_raster::render(list, &styk_raster::Images::default(), &view, [w, h], styk_raster::Edges::Smooth).pixels;
    let (a, b) = (pixels(&still), pixels(&swung));
    let inked = |p: &[u8]| p.chunks(4).filter(|px| px[3] > 0).count();
    assert!(inked(&a) > 0 && inked(&b) > 0, "both draw the figures");
    assert_ne!(a, b, "seen from the side, they are elsewhere");
    // A map is flat when it takes the plane onto a line: its determinant is nothing beside the product of its columns'
    // lengths (the most it could be).
    let flat = |m: &[f64; 9]| {
        let det = m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
        let column = |c: usize| (m[c] * m[c] + m[3 + c] * m[3 + c] + m[6 + c] * m[6 + c]).sqrt();
        det.abs() <= 1e-9 * column(0) * column(1) * column(2)
    };
    assert!(planes.iter().flatten().all(|m| !flat(m)), "a twelfth of the way round, no plane is edge-on");
    let (edge_on, quarter) = encode(90.0);
    assert!(quarter.iter().flatten().any(|m| !flat(m)), "a layer off the stage is still seen, as a floor is");
    pixels(&edge_on);
}

/// StykNowdz, one 3D scene on the stage (a report from the camera all the way round): of two 3D Nowdz models on one layer,
/// overlapping, the one drawn first stands nearer the camera (`_stykDepth`, as Layout view's G and Y set it) and must hide
/// the other where they overlap, however the camera stands: in the workspace, through the camera, and in prepared frames,
/// with scene effects too. Drawn on the processor, each case counts the overlap's pixels each model wins.
#[test]
fn a_nearer_model_drawn_first_hides_the_farther_one_however_the_camera_stands() {
    use styk_doc::{json, Obj, Value};
    use styk_eval::drawlist::{DrawList, K_DEPTH_RESET};
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../styk-eval/tests/fixtures/spatial/mesh-instances.json");
    let source = json::parse(&std::fs::read(path).unwrap()).unwrap();
    // The document with the camera, scene effects or none, and the models shown (`shown[slot]`; the others see-through).
    let document = |camera: &str, effects: bool, own: bool, shown: [bool; 2]| -> Value {
        let mut value = source.clone();
        let doc = value.make_obj().unwrap();
        for figure in doc.get_mut("figure_types").unwrap().make_arr().unwrap() {
            let mut model = Obj::new();
            model.set("name", Value::Str("test".into()));
            figure.make_obj().unwrap().get_mut("_styk").unwrap().make_obj().unwrap().set("modelSource", Value::object(model));
        }
        let camera = json::parse(camera.as_bytes()).unwrap();
        for keyframe in doc.get_mut("keyframes").unwrap().make_arr().unwrap() {
            let keyframe = keyframe.make_obj().unwrap();
            keyframe.set("camera", camera.clone());
            let objects = keyframe.get_mut("objects").unwrap().make_arr().unwrap();
            // The first drawn stands nearer; the second where it does, overlapping it.
            objects[0].make_obj().unwrap().set("_stykDepth", Value::Num(-0.28));
            let second = objects[1].make_obj().unwrap();
            second.set("root_x", Value::Num(220.0));
            second.set("root_y", Value::Num(300.0));
            // Each with a perspective of its own, as figures posed in 3D before the scene camera have (`_stykSpatial.camera`).
            if own {
                for (object, x) in objects.iter_mut().zip([342.0, 486.0]) {
                    let spatial = format!(r#"{{"camera":{{"strength":1,"distance":560,"centerX":{x},"centerY":288}}}}"#);
                    object.make_obj().unwrap().set("_stykSpatial", json::parse(spatial.as_bytes()).unwrap());
                }
            }
            let uids: Vec<f64> = objects.iter().filter_map(|o| o.get("unique_id").and_then(Value::as_f64)).collect();
            let mut kept: Vec<Value> = objects.iter().zip(&shown).filter(|(_, shown)| **shown).map(|(o, _)| o.clone()).collect();
            for (slot, object) in kept.iter_mut().enumerate() {
                object.make_obj().unwrap().set("object_slot", Value::Num(slot as f64));
            }
            let order: Vec<f64> = uids.iter().zip(&shown).filter(|(_, shown)| **shown).map(|(uid, _)| *uid).collect();
            *objects = kept;
            keyframe.set("object_draw_order", Value::array((0..order.len()).map(|i| Value::Num(i as f64)).collect()));
            keyframe.set("object_draw_order_unique_ids", Value::array(order.into_iter().map(Value::Num).collect()));
        }
        if effects {
            let clip = r#"{"version":1,"clips":[{"id":"bloom","name":"","target":{"kind":"scene"},"start":0,"duration":null,"offset":0,"enabled":true,"strength":1,"fadeIn":0,"fadeOut":0,"includeAttached":false,"effects":[{"version":2,"id":"b","type":"bloom","enabled":true,"params":{"effectStrength":0.74,"threshold":0.65,"softness":0.2,"radius":16,"intensity":0.19,"color":16777215}}],"keys":{}}]}"#;
            doc.get_mut("_styk").unwrap().make_obj().unwrap().set("vfxClips", json::parse(clip.as_bytes()).unwrap());
        }
        value
    };
    let resets = |list: &DrawList| list.prims.iter().filter(|p| p.kind & 255 == K_DEPTH_RESET).count();
    let (w, h) = (960u32, 540u32);
    let zoom = w as f64 / 960.0;
    let view = styk_raster::ViewParams {
        matrix: [zoom, 0.0, 0.0, zoom, 0.0, 0.0],
        artboard: [0.0, 0.0, w as f64, h as f64],
        clip_to_artboard: true,
        clear: [0.0, 0.0, 0.0, 0.0],
        zoom,
        pan: [0.0, 0.0],
        stretch: 1.0,
        camera_view: false,
        camera_limit: f64::INFINITY,
    };
    let pixels = |list: &DrawList| styk_raster::render(list, &styk_raster::Images::default(), &view, [w, h], styk_raster::Edges::Smooth).pixels;
    let apart = |a: &[u8], b: &[u8]| a.iter().zip(b).map(|(x, y)| u32::from(x.abs_diff(*y))).sum::<u32>();
    // Where both models ink solidly and unlike each other (each alone far from neither and from the other: not their
    // softened edges), how many pixels of both drawn are nearer the near one's colour and how many the far one's.
    let wins = |[both, near, far, none]: [&[u8]; 4]| {
        let (mut near_wins, mut far_wins) = (0usize, 0usize);
        for i in (0..both.len()).step_by(4) {
            let px = |p: &[u8]| -> [u8; 4] { [p[i], p[i + 1], p[i + 2], p[i + 3]] };
            let (b, n, f, e) = (px(both), px(near), px(far), px(none));
            if apart(&n, &e) < 120 || apart(&f, &e) < 120 || apart(&n, &f) < 60 {
                continue;
            }
            if apart(&b, &n) < apart(&b, &f) {
                near_wins += 1;
            } else {
                far_wins += 1;
            }
        }
        (near_wins, far_wins)
    };
    let cameras = [
        ("default camera", r#"{"is_default":true,"x":0,"y":0,"scale":1,"angle_rad":0}"#),
        ("moved camera", r#"{"is_default":false,"x":16.5,"y":53.7,"scale":0.773,"angle_rad":0}"#),
        ("pulled back", r#"{"is_default":false,"x":16.5,"y":53.7,"scale":0.773,"angle_rad":0,"_stykDolly":-1305.84}"#),
        ("barely swung", r#"{"is_default":false,"x":16.5,"y":53.7,"scale":0.773,"angle_rad":0,"_stykDolly":-1305.84,"_stykSwing":-0.34,"_stykTilt":8}"#),
        ("swung 30", r#"{"is_default":false,"x":16.5,"y":53.7,"scale":0.773,"angle_rad":0,"_stykSwing":30,"_stykTilt":10}"#),
    ];
    let mut report = Vec::new();
    let mut wrong = false;
    let mut overlapped = 0;
    for (effects, own) in [(false, false), (true, false), (false, true)] {
        for (name, camera) in cameras {
            let mut line = format!("{name}{}{}:", if effects { " with effects" } else { "" }, if own { " with own perspective" } else { "" });
            // Prepared frames, of the document with both models, each alone and neither.
            let mut prepared = Vec::new();
            for shown in [[true, true], [true, false], [false, true], [false, false]] {
                let engine = Engine::new(clock, Budgets::for_device(None));
                engine.open(json::to_string(&document(camera, effects, own, shown)).as_bytes(), "json", name).unwrap();
                engine.request(0, &[0]);
                while engine.step() {}
                prepared.push(engine.frame(0).expect("prepared").list.clone());
            }
            let drawn: Vec<Vec<u8>> = prepared.iter().map(|list| pixels(list)).collect();
            {
                let engine = Engine::new(clock, Budgets::for_device(None));
                engine.open(json::to_string(&document(camera, effects, own, [true, true])).as_bytes(), "json", name).unwrap();
                let generation = engine.generation().unwrap();
                let frame = generation.prepared.evaluate(0.0);
                let scene = styk_eval::geometry::build(&generation.prepared.doc, &frame);
                let depths: Vec<String> = scene.meshes.iter().map(|m| format!("{:?} z {}..{}", m.scene.map(|d| (d.layer, d.a, d.b)), m.z_min, m.z_max)).collect();
                line += &format!(" depths {depths:?} parallax {};", frame.parallax.is_some());
            }
            let (near_wins, far_wins) = wins([&drawn[0][..], &drawn[1][..], &drawn[2][..], &drawn[3][..]]);
            line += &format!(" prepared runs {}, near wins {near_wins}, far wins {far_wins};", resets(&prepared[0]));
            // Where they overlap (a camera swung far enough sees them apart), the near one's colour wins nearly everywhere;
            // what is left is softened edges drawn on another raster grid.
            overlapped += usize::from(near_wins + far_wins >= 20);
            wrong |= near_wins + far_wins >= 20 && far_wins * 5 > near_wins;
            // The workspace and the camera preview of the same pose, each model hidden in turn.
            let value = document(camera, effects, own, [true, true]);
            let engine = Engine::new(clock, Budgets::for_device(None));
            engine.open(json::to_string(&value).as_bytes(), "json", name).unwrap();
            let generation = engine.generation().unwrap();
            let keyframe = value.get("keyframes").and_then(|k| k.elements()).and_then(|k| k.into_iter().next()).unwrap();
            let mut pose = Obj::new();
            pose.set("camera", keyframe.get("camera").unwrap().clone());
            pose.set("objects", keyframe.get("objects").unwrap().clone());
            let mut scene = EditScene::default();
            scene.update(&generation, json::to_string(&Value::object(pose)).as_bytes()).unwrap();
            for through in [false, true] {
                let mut drawn = Vec::new();
                let mut runs = 0;
                for hidden in [&[][..], &[1][..], &[0][..], &[0, 1][..]] {
                    let list = scene.draw_list(&generation, &EditOptions { camera: through, hidden, bypass_effects: !effects, ..Default::default() }).unwrap().expect("drawn");
                    if hidden.is_empty() {
                        runs = resets(&list);
                    }
                    drawn.push(pixels(&list));
                }
                let (near_wins, far_wins) = wins([&drawn[0][..], &drawn[1][..], &drawn[2][..], &drawn[3][..]]);
                line += &format!(" {} runs {runs}, near wins {near_wins}, far wins {far_wins};", if through { "camera" } else { "workspace" });
                // As in prepared frames.
                overlapped += usize::from(near_wins + far_wins >= 20);
            wrong |= near_wins + far_wins >= 20 && far_wins * 5 > near_wins;
            }
            report.push(line);
        }
    }
    assert!(!wrong && overlapped >= 36, "{overlapped} overlapping\n{}", report.join("\n"));
}
