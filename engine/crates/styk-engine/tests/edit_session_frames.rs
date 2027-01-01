//! The frame the stage draws from the open document's session (`EditScene::update_shown`): the same picture
//! as the prepared frame of that tick, effect clips and the scene camera included, and a frame built over the
//! one before it (the objects it shares with it are not built again) is the frame built whole.

use std::path::Path;
use std::sync::OnceLock;
use std::time::Instant;

use styk_doc::Value;
use styk_edit::session::Session;
use styk_engine::document::{OpenOptions, OpenSource, OpenedDocument};
use styk_engine::edit::{EditOptions, EditScene};
use styk_engine::{Budgets, Engine};

fn clock() -> f64 {
    static START: OnceLock<Instant> = OnceLock::new();
    START.get_or_init(Instant::now).elapsed().as_secs_f64() * 1000.0
}

fn parse(text: &[u8]) -> Value {
    styk_doc::json::parse(text).unwrap()
}

const STATE: &str = r#"{"tick":0,"frameIndex":0,"selectedUid":null,"selectedUids":[],"selectedJoint":-1,"layerTimeline":true,"propertyChannels":true}"#;

/// A fixture opened on the engine, and the session that edits the same document (on a layer sheet, as the app does): they share the
/// document's views, so the frame the session shows is drawn against the engine's document.
fn open(name: &str) -> (Engine, OpenedDocument, Session) {
    open_bytes(name, &fixture(name))
}

fn fixture(name: &str) -> Vec<u8> {
    std::fs::read(Path::new(env!("CARGO_MANIFEST_DIR")).join("../styk-eval/tests/fixtures").join(name)).unwrap()
}

fn open_bytes(name: &str, bytes: &[u8]) -> (Engine, OpenedDocument, Session) {
    let engine = Engine::new(clock, Budgets::for_device(None));
    let opened = engine.open_document(OpenSource::Json { bytes, name }, OpenOptions { layer_timeline: true }, &|| false).expect("opens");
    engine.activate(&opened.typed, &opened.tree, 1).unwrap();
    let session = opened.start_session(STATE).expect("a session");
    (engine, opened, session)
}

fn view(session: &mut Session, tick: u32) -> String {
    let rows = parse(session.query("timeline", "{}", "null").unwrap().as_bytes());
    let index = rows.elements().unwrap().iter().filter(|row| row.item(0).and_then(|start| start.as_f64()).is_some_and(|start| start <= tick as f64)).count().saturating_sub(1);
    format!("{{\"tick\":{tick},\"frameIndex\":{index}}}")
}

#[test]
fn the_session_frame_is_the_prepared_frame_of_its_tick() {
    for name in ["vfx/clips.json", "eval/follow-figures.json", "eval/parallax-layers.json"] {
        let (engine, _opened, mut session) = open(name);
        let generation = engine.generation().unwrap();
        let mut scene = EditScene::default();
        let ticks = generation.prepared.total_ticks;
        for tick in (0..ticks).step_by(((ticks / 6).max(1)) as usize) {
            let at = view(&mut session, tick);
            let shown = session.show(&at, false).unwrap();
            assert!(scene.update_shown(&generation, &shown), "{name} tick {tick}: the session shows the engine's document");
            // Seen through the scene camera, as the preview and playback are.
            let drawn = scene.draw_list(&generation, &EditOptions { camera: true, prepare_camera: true, ..Default::default() }).unwrap().expect("a frame");
            let prepared = engine.frame_now(tick).expect("prepared");
            assert!(!drawn.prims.is_empty(), "{name} tick {tick}: something is drawn");
            assert_eq!(drawn.prims, prepared.list.prims, "{name} tick {tick}: the primitives");
        }
    }
}

#[test]
fn a_frame_built_over_the_last_is_the_frame_built_whole() {
    let (engine, opened, mut session) = open("eval/follow-figures.json");
    let generation = engine.generation().unwrap();
    let mut scene = EditScene::default();
    let at = view(&mut session, 3);
    let first = session.show(&at, false).unwrap();
    assert!(scene.update_shown(&generation, &first));
    let before = scene.draw_list(&generation, &EditOptions::default()).unwrap().unwrap();
    // The same frame again is the same picture.
    let again = session.show(&at, false).unwrap();
    assert!(std::sync::Arc::ptr_eq(&first, &again), "a frame that did not change is the one held");
    assert!(scene.update_shown(&generation, &again));
    assert_eq!(scene.draw_list(&generation, &EditOptions::default()).unwrap().unwrap().prims, before.prims);
    // Another tick of the same pose: built over the last, it is the picture a session that never showed another builds.
    let at = view(&mut session, 9);
    let later = session.show(&at, false).unwrap();
    assert!(scene.update_shown(&generation, &later));
    let delta = scene.draw_list(&generation, &EditOptions::default()).unwrap().unwrap();
    let mut fresh_session = opened.start_session(STATE).unwrap();
    let whole = fresh_session.show(&at, false).unwrap();
    let mut fresh = EditScene::default();
    assert!(fresh.update_shown(&generation, &whole));
    assert_eq!(delta.prims, fresh.draw_list(&generation, &EditOptions::default()).unwrap().unwrap().prims, "building a frame over the last is building it whole");
}

/// What a list is made of, to compare two lists.
fn parts(list: &styk_eval::drawlist::DrawList) -> String {
    format!("{:?}", (&list.prims, &list.paints, &list.points, &list.groups, &list.passes, list.background_prims))
}

#[test]
fn a_frame_drawn_again_unchanged_is_the_list_drawn_last_and_any_change_is_encoded_afresh() {
    let (engine, opened, mut session) = open("eval/follow-figures.json");
    let generation = engine.generation().unwrap();
    let mut scene = EditScene::default();
    let at = view(&mut session, 3);
    let shown = session.show(&at, false).unwrap();
    assert!(scene.update_shown(&generation, &shown));
    let first = scene.draw_list(&generation, &EditOptions::default()).unwrap().unwrap();
    // A pan or a zoom draws the same frame: the list is the one drawn last, so nothing is encoded or uploaded again.
    let again = scene.draw_list(&generation, &EditOptions::default()).unwrap().unwrap();
    assert!(std::sync::Arc::ptr_eq(&first, &again), "an unchanged frame is the list drawn last");
    // Each change to what the list is made of is encoded afresh, and is the list a stage that never drew the frame before encodes.
    let hidden = [0u32];
    let translations = [(1u32, [12.5, -3.0])];
    let changes: [EditOptions<'_>; 4] = [
        EditOptions { hidden: &hidden, ..Default::default() },
        EditOptions { translations: &translations, ..Default::default() },
        EditOptions { background: Some(0xff20_4060), ..Default::default() },
        EditOptions { bypass_effects: true, ..Default::default() },
    ];
    let mut last = first.clone();
    for (n, options) in changes.iter().enumerate() {
        let drawn = scene.draw_list(&generation, options).unwrap().unwrap();
        assert!(!std::sync::Arc::ptr_eq(&drawn, &last), "change {n} is encoded afresh");
        let mut fresh = EditScene::default();
        let mut fresh_session = opened.start_session(STATE).unwrap();
        assert!(fresh.update_shown(&generation, &fresh_session.show(&at, false).unwrap()));
        assert_eq!(parts(&drawn), parts(&fresh.draw_list(&generation, options).unwrap().unwrap()), "change {n}");
        last = drawn;
    }
    // Back to the first options: encoded again (the last list was another's), and the same picture as the first.
    let back = scene.draw_list(&generation, &EditOptions::default()).unwrap().unwrap();
    assert!(!std::sync::Arc::ptr_eq(&back, &first));
    assert_eq!(parts(&back), parts(&first));
    // Another frame (another tick) is another list.
    let later = view(&mut session, 9);
    assert!(scene.update_shown(&generation, &session.show(&later, false).unwrap()));
    let moved = scene.draw_list(&generation, &EditOptions::default()).unwrap().unwrap();
    assert!(!std::sync::Arc::ptr_eq(&moved, &back));
    assert_ne!(parts(&moved), parts(&back), "the figures moved between the ticks");
}

/// StykNowdz, a user's report ("the camera is not really pointing at where it should"): the camera panel's picture of a
/// frame being edited showed 3D Nowdz models in perspective about the wrong place, as they were built without the camera's
/// parallax. Seen through the camera, the session's frame is the prepared one, wherever the camera stands: moved, pulled
/// back, swung, circling a point off the stage, and past a model's root.
#[test]
fn the_camera_picture_of_3d_models_is_the_prepared_frame_wherever_the_camera_stands() {
    use styk_engine::thumbnails::monitor::MonitorFrame;
    let cameras = [
        ("moved", r#"{"is_default":false,"x":16.5,"y":53.7,"scale":0.773,"angle_rad":0}"#),
        ("pulled back", r#"{"is_default":false,"x":16.5,"y":53.7,"scale":0.773,"angle_rad":0,"_stykDolly":-1305.84}"#),
        ("swung", r#"{"is_default":false,"x":16.5,"y":53.7,"scale":0.773,"angle_rad":0,"_stykSwing":30,"_stykTilt":10}"#),
        ("standing anywhere", r#"{"is_default":false,"x":43.5,"y":-21.9,"scale":1,"angle_rad":0,"_stykDolly":-600,"_stykSwing":105.3,"_stykTilt":-21.5,"_stykFocus":300}"#),
        ("past a root", r#"{"is_default":false,"x":-60,"y":0,"scale":1,"angle_rad":0,"_stykDolly":1100,"_stykFocus":40}"#),
    ];
    for (name, camera) in cameras {
        let mut value = parse(&fixture("spatial/mesh-instances.json"));
        let doc = value.make_obj().unwrap();
        for figure in doc.get_mut("figure_types").unwrap().make_arr().unwrap() {
            figure.make_obj().unwrap().get_mut("_styk").unwrap().make_obj().unwrap().set("modelSource", parse(br#"{"name":"test"}"#));
        }
        for keyframe in doc.get_mut("keyframes").unwrap().make_arr().unwrap() {
            let keyframe = keyframe.make_obj().unwrap();
            keyframe.set("camera", parse(camera.as_bytes()));
            // Off its layer, as a model placed in Layout view is.
            keyframe.get_mut("objects").unwrap().make_arr().unwrap()[0].make_obj().unwrap().set("_stykDepth", Value::Num(-0.75));
        }
        let (engine, _opened, mut session) = open_bytes(name, styk_doc::json::to_string(&value).as_bytes());
        let generation = engine.generation().unwrap();
        let at = view(&mut session, 0);
        let shown = session.show(&at, false).unwrap();
        let mut scene = EditScene::default();
        assert!(scene.update_shown(&generation, &shown), "{name}: the session shows the engine's document");
        // The stage draws it for editing first, as it does in the app.
        scene.draw_list(&generation, &EditOptions::default()).unwrap().expect("a frame");
        let prepared = engine.frame_now(0).expect("prepared");
        let drawn = scene.draw_list(&generation, &EditOptions { camera: true, prepare_camera: true, ..Default::default() }).unwrap().expect("a frame");
        assert_eq!(drawn.prims.len(), prepared.list.prims.len(), "{name}: as many primitives");
        assert_eq!(drawn.prims, prepared.list.prims, "{name}: the primitives");
        let (picture, seen) = MonitorFrame::edit(engine.clone(), generation.clone(), &scene, vec![], vec![], true).prepare().unwrap().unwrap();
        assert_eq!(picture.prims, prepared.list.prims, "{name}: the camera panel's picture");
        assert_eq!(seen, prepared.camera, "{name}: its camera");
    }
}

/// StykNowdz, a user's report ("the stage view does not match the layout view"): a frame shown as the scene camera sees it
/// (`asShot`) has every model and flat figure where the prepared frame has them, drawn on the whole stage as well as
/// through the camera, and an onion skin of that frame is drawn over it.
#[test]
fn a_frame_edited_as_shot_is_the_prepared_frame_wherever_the_camera_stands() {
    let cameras = [
        ("moved", r#"{"is_default":false,"x":16.5,"y":53.7,"scale":0.773,"angle_rad":0}"#),
        ("pulled back", r#"{"is_default":false,"x":16.5,"y":53.7,"scale":0.773,"angle_rad":0,"_stykDolly":-1305.84}"#),
        ("swung", r#"{"is_default":false,"x":16.5,"y":53.7,"scale":0.773,"angle_rad":0.1,"_stykSwing":30,"_stykTilt":10}"#),
        ("standing anywhere", r#"{"is_default":false,"x":43.5,"y":-21.9,"scale":1,"angle_rad":0,"_stykDolly":-600,"_stykSwing":105.3,"_stykTilt":-21.5,"_stykFocus":300}"#),
        ("past a root", r#"{"is_default":false,"x":-60,"y":0,"scale":1,"angle_rad":0,"_stykDolly":1100,"_stykFocus":40}"#),
    ];
    for (fixture_name, models) in [("spatial/mesh-instances.json", true), ("eval/follow-figures.json", false)] {
        for (name, camera) in cameras {
            let name = format!("{fixture_name}, {name}");
            let mut value = parse(&fixture(fixture_name));
            let doc = value.make_obj().unwrap();
            if models {
                for figure in doc.get_mut("figure_types").unwrap().make_arr().unwrap() {
                    figure.make_obj().unwrap().get_mut("_styk").unwrap().make_obj().unwrap().set("modelSource", parse(br#"{"name":"test"}"#));
                }
            }
            for keyframe in doc.get_mut("keyframes").unwrap().make_arr().unwrap() {
                let keyframe = keyframe.make_obj().unwrap();
                keyframe.set("camera", parse(camera.as_bytes()));
                keyframe.get_mut("objects").unwrap().make_arr().unwrap()[0].make_obj().unwrap().set("_stykDepth", Value::Num(-0.5));
            }
            let (engine, _opened, mut session) = open_bytes(&name, styk_doc::json::to_string(&value).as_bytes());
            let generation = engine.generation().unwrap();
            let at = view(&mut session, 0);
            let as_shot = format!("{{\"asShot\":true,{}", &at[1..]);
            let plain = session.show(&at, false).unwrap();
            assert!(plain.frame.parallax.is_none(), "{name}: shown as it stands until it is asked for");
            let shown = session.show(&as_shot, false).unwrap();
            assert!(shown.frame.parallax.is_some(), "{name}: shown as shot");
            let mut scene = EditScene::default();
            assert!(scene.update_shown(&generation, &shown), "{name}: the session shows the engine's document");
            let prepared = engine.frame_now(0).expect("prepared");
            let drawn = scene.draw_list(&generation, &EditOptions::default()).unwrap().expect("a frame");
            assert_eq!(drawn.prims, prepared.list.prims, "{name}: the picture");
            let through = scene.draw_list(&generation, &EditOptions { camera: true, prepare_camera: true, ..Default::default() }).unwrap().expect("a frame");
            assert_eq!(through.prims, prepared.list.prims, "{name}: through the camera");
            assert_eq!(scene.camera(), prepared.camera, "{name}: its camera");

            // The frame's own skin lies on it: what it adds is the frame's figures again.
            scene.update_ghost(&generation, 7, &shown.record).unwrap();
            let skin = [styk_engine::edit::Onion { id: 7, opacity: 0.5, tint: None, show_on_top: false, hidden: &[] }];
            let skinned = scene.draw_list(&generation, &EditOptions { onions: &skin, ..Default::default() }).unwrap().expect("a frame");
            // The bones (capsules) and the faces (triangles) of the figures.
            let places = |list: &styk_eval::drawlist::DrawList| -> Vec<String> {
                list.prims.iter().filter(|p| matches!(p.kind & 255, 1 | 5)).map(|p| format!("{:?}", (p.kind & 255, p.a, p.b, p.c))).collect()
            };
            let (own, both) = (places(&prepared.list), places(&skinned));
            assert!(!own.is_empty() && own.iter().all(|place| both.iter().filter(|other| *other == place).count() >= 2), "{name}: the onion skin of the same frame lies on it");

            // And as it stands again.
            assert!(scene.update_shown(&generation, &session.show(&format!("{{\"asShot\":false,{}", &at[1..]), false).unwrap()));
            assert!(scene.draw_list(&generation, &EditOptions::default()).unwrap().unwrap().prims != prepared.list.prims, "{name}: as it stands");
        }
    }
}
