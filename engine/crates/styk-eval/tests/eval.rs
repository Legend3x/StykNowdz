//! Evaluation against the JavaScript editor.
//!
//! Every fixture in `tests/fixtures/eval/` is a small project and the editor's
//! own evaluation of it (frozen recordings). The engine must draw the same joints and primitives, within the
//! tolerance `styk compare` uses.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use styk_eval::doc::{Document, SheetTrack};
use styk_eval::parity::{self, Report};

fn folder() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/eval")
}

/// Fixture names, from the reference dumps present in the folder.
fn fixtures() -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(folder())
        .expect("fixture folder")
        .filter_map(|entry| entry.ok()?.file_name().to_str()?.strip_suffix(".reference.json").map(str::to_string))
        .collect();
    names.sort();
    names
}

fn open(name: &str) -> Document {
    styk_eval::open(&folder().join(format!("{name}.json"))).unwrap_or_else(|e| panic!("{name}: {e}"))
}

fn compare(name: &str, document: Document) -> Report {
    let path = folder().join(format!("{name}.reference.json"));
    let reference = styk_doc::json::parse(&std::fs::read(&path).expect("reference")).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    parity::compare(&styk_eval::prepare(document), &reference)
}

fn describe(report: &Report) -> String {
    report.bad_frames.iter().map(|frame| format!("tick {}:\n  {}", frame.tick, frame.problems.join("\n  "))).collect::<Vec<_>>().join("\n")
}

#[test]
fn every_fixture_evaluates_like_the_editor() {
    let names = fixtures();
    assert!(names.len() >= 3, "fixtures are missing: the evaluation fixtures are frozen recordings (restore them from version control)");
    for name in &names {
        let document = open(name);
        let report = compare(name, document);
        assert!(report.frames > 0 && report.joints > 0, "{name}: an empty reference");
        assert!(report.total_ticks.is_none(), "{name}: timeline length {:?}", report.total_ticks);
        assert!(
            report.matches(),
            "{name}: {} of {} primitives and {} of {} joints differ\n{}",
            report.mismatched_primitives,
            report.primitives,
            report.mismatched_joints,
            report.joints,
            describe(&report)
        );
    }
}

/// The movieclip fixtures would prove nothing if they passed without the
/// replacements their layer keys carry.
#[test]
fn movieclip_fixtures_depend_on_their_replacements() {
    for name in fixtures().into_iter().filter(|name| name.starts_with("movieclip-")) {
        let mut document = open(&name);
        let sheet = Arc::make_mut(document.sheet.as_mut().unwrap_or_else(|| panic!("{name}: no layer sheet")));
        let mut replacements = 0;
        for track in sheet.tracks.values_mut() {
            let mut bare: SheetTrack = (**track).clone();
            for key in &mut bare.keys {
                replacements += key.movieclip_patches.len();
                key.movieclip_patches.clear();
            }
            *track = Arc::new(bare);
        }
        assert!(replacements > 0, "{name}: no replacement in the fixture");
        assert!(!compare(&name, document).matches(), "{name}: matches without its replacements");
    }
}

/// The parallax fixtures would prove nothing if they matched without their layers'
/// parallax, and the baked one without the offsets its camera keys keep apart.
#[test]
fn parallax_fixtures_depend_on_parallax() {
    let names: Vec<String> = fixtures().into_iter().filter(|name| name.starts_with("parallax-")).collect();
    assert!(names.len() >= 2, "parallax fixtures are missing");
    for name in &names {
        let mut document = open(name);
        let layers = Arc::make_mut(document.layers.as_mut().unwrap_or_else(|| panic!("{name}: no layers")));
        assert!(!layers.parallax.is_empty(), "{name}: no layer with parallax");
        layers.parallax.clear();
        let report = compare(name, document);
        assert!(report.shots > 0, "{name}: the reference has no shots");
        assert!(!report.matches(), "{name}: matches without parallax");
    }
    let mut document = open("parallax-baked-motion");
    let mut offsets = 0;
    for frame in document.frame_sources.values_mut().chain(document.keyframes.iter_mut()) {
        if let Some(camera) = Arc::make_mut(frame).camera.as_mut() {
            offsets += camera.motion_offset.take().is_some_and(|o| o != [0.0, 0.0]) as usize;
        }
    }
    assert!(offsets > 0, "no baked offset in the fixture");
    assert!(!compare("parallax-baked-motion", document).matches(), "matches without its baked offsets");
}

/// StykNowdz, the camera all the way round (`parallax::resolve` of a swung camera): each object is seen through the
/// camera's true orbit, which, swung by a hair, gives the offsets and push-in scales an unswung camera gives. A layer whose
/// X and Y follow the camera by different amounts stands at no one distance: the orbit stands it at its X one (as the
/// Distance panel reads it), so only the others are compared.
#[test]
fn a_camera_swung_by_a_hair_places_every_object_as_an_unswung_one() {
    use styk_eval::parallax::resolve;
    let prepared = styk_eval::prepare(open("parallax-layers"));
    let (doc, frame) = (&prepared.doc, prepared.evaluate(0.0));
    let base = styk_eval::doc::Camera { is_default: false, x: 100.0, y: -40.0, dolly: 300.0, ..Default::default() };
    let unswung = resolve(doc, &frame, Some(&base)).expect("the layers move");
    let barely = resolve(doc, &frame, Some(&styk_eval::doc::Camera { swing: 1e-7, tilt: -1e-7, ..base })).expect("swung");
    let layers = doc.layers.as_deref().unwrap();
    // An object goes with the root of its join chain, on that root's layer.
    let root_of = |mut slot: usize| {
        for _ in 0..frame.objects.len() {
            match frame.objects[slot].join.as_ref().map(|j| j.slot as usize).filter(|&s| s < frame.objects.len()) {
                Some(parent) => slot = parent,
                None => break,
            }
        }
        slot
    };
    let even = |uid: u32| layers.parallax.iter().find(|(id, _)| id == layers.layer_of(uid)).is_none_or(|(_, p)| p.x == p.y);
    let compared: Vec<usize> = (0..frame.objects.len()).filter(|&slot| even(frame.objects[root_of(slot)].uid)).collect();
    assert!(compared.len() >= 2, "a figure on the stage and one on a layer at a distance");
    for slot in compared {
        let (a, b) = (barely.slots[slot], unswung.slots[slot]);
        assert!((a[0] - b[0]).abs() < 1e-3 && (a[1] - b[1]).abs() < 1e-3, "slot {slot}: {a:?} != {b:?}");
        let (a, b) = (barely.push_scales[slot], unswung.push_scales.get(slot).copied().unwrap_or(1.0));
        assert!((a - b).abs() < 1e-6, "slot {slot}: scale {a} != {b}");
    }
}

/// StykNowdz, Layout view: an object standing at a depth of its own (`_stykDepth`) moves with the camera as a layer at
/// its own Distance would, from its layer's reference.
#[test]
fn an_object_at_a_depth_of_its_own_moves_as_a_layer_at_its_distance() {
    use styk_eval::parallax::{deepened, resolve};
    let near = |a: [f64; 2], b: [f64; 2]| assert!((a[0] - b[0]).abs() < 1e-9 && (a[1] - b[1]).abs() < 1e-9, "{a:?} != {b:?}");
    let prepared = styk_eval::prepare(open("parallax-layers"));
    let doc = &prepared.doc;
    let layers = doc.layers.as_deref().unwrap();
    let camera = styk_eval::doc::Camera { is_default: false, x: 100.0, y: -40.0, ..Default::default() };
    let mut frame = prepared.evaluate(0.0);
    // Each figure's layer response (1 without parallax) and reference, and where a layer at a response goes.
    let parallax_of = |uid: u32| layers.parallax.iter().find(|(id, _)| id == layers.layer_of(uid)).map_or((1.0, 1.0, [0.0, 0.0]), |(_, p)| (p.x, p.y, p.reference));
    let offset = |(rx, ry): (f64, f64), reference: [f64; 2]| [(1.0 - rx) * (camera.x - reference[0]), (1.0 - ry) * (camera.y - reference[1])];
    // Each figure moves with the root of its join chain (the fixture's layer keys join some of them).
    let root_of = |frame: &styk_eval::eval::Frame, mut slot: usize| {
        for _ in 0..frame.objects.len() {
            match frame.objects[slot].join.as_ref().map(|j| j.slot as usize).filter(|&s| s < frame.objects.len()) {
                Some(parent) => slot = parent,
                None => break,
            }
        }
        slot
    };
    let before = resolve(doc, &frame, Some(&camera)).unwrap();
    let count = frame.objects.len();
    assert!(count >= 2);
    for slot in 0..count {
        let (rx, ry, reference) = parallax_of(frame.objects[root_of(&frame, slot)].uid);
        near(before.slots[slot], offset((rx, ry), reference));
    }
    // The chain roots: the first one farther than its layer, the others nearer, as layers at those Distances.
    let mut roots: Vec<usize> = (0..count).map(|slot| root_of(&frame, slot)).collect();
    roots.sort_unstable();
    roots.dedup();
    let depth_of = |root: usize| if root == roots[0] { 1.0 } else { -2.0 };
    for &root in &roots {
        Arc::make_mut(&mut frame.objects[root]).depth = depth_of(root);
    }
    let after = resolve(doc, &frame, Some(&camera)).unwrap();
    for slot in 0..count {
        let root = root_of(&frame, slot);
        let (rx, ry, reference) = parallax_of(frame.objects[root].uid);
        let want = offset((deepened(rx, depth_of(root)), deepened(ry, depth_of(root))), reference);
        near(after.slots[slot], want);
        near(after.of_uid(layers, frame.objects[slot].uid), want);
    }
    assert_ne!(after.slots[roots[0]], before.slots[roots[0]], "a depth moves it otherwise");
    // Never nearer than the nearest layer; the sky stays the sky; no depth, its layer's.
    assert_eq!(deepened(1.0, -5.0), 4.0);
    assert_eq!(deepened(0.0, 3.0), 0.0);
    assert_eq!(deepened(0.5, 0.0), 0.5);
    near([deepened(1.0, 1.0), deepened(0.25, -2.0)], [0.5, 0.5]);
    // With no layer's parallax on, a figure at a depth still moves; with no depth either, nothing does.
    let mut flat = (**doc).clone();
    Arc::make_mut(flat.layers.as_mut().unwrap()).parallax.clear();
    let moved = resolve(&flat, &frame, Some(&camera)).unwrap();
    near(moved.slots[roots[0]], [50.0, -20.0]);
    for slot in 0..frame.objects.len() {
        Arc::make_mut(&mut frame.objects[slot]).depth = 0.0;
    }
    assert!(resolve(&flat, &frame, Some(&camera)).is_none(), "nothing moves");
}

/// The colour-transition fixture would prove nothing if it matched without its transitions.
#[test]
fn color_fixture_depends_on_its_transitions() {
    let mut document = open("color-transitions");
    let mut transitions = 0;
    for frame in document.frame_sources.values_mut().chain(document.keyframes.iter_mut()) {
        for object in Arc::make_mut(frame).objects.iter_mut() {
            transitions += Arc::make_mut(object).color_transition.take().is_some() as usize;
        }
    }
    assert!(transitions > 0, "no colour transition in the fixture");
    assert!(!compare("color-transitions", document).matches(), "matches without its colour transitions");
}

/// The sprite fixture would prove nothing if its pictures sat where they do without the
/// sprites' stretch and pivot.
#[test]
fn sprite_fixture_depends_on_its_sprites() {
    let text = std::fs::read_to_string(folder().join("sticknodes-sprites.json")).expect("fixture");
    let count = text.matches("\"_sticknodesSprite\"").count();
    assert!(count > 0, "no Stick Nodes sprite in the fixture");
    let bare = text.replace("\"_sticknodesSprite\"", "\"_withoutSprite\"");
    let tree = styk_doc::json::parse(bare.as_bytes()).expect("json");
    let document = styk_eval::from_value(&tree, "sticknodes-sprites").expect("document");
    assert!(!compare("sticknodes-sprites", document).matches(), "matches without its sprites");
}

/// The follow fixtures would prove nothing if their shots matched without the follow
/// clips (their figures dropped, the clips' spans kept).
#[test]
fn follow_fixtures_depend_on_their_clips() {
    let names: Vec<String> = fixtures().into_iter().filter(|name| name.starts_with("follow-")).collect();
    assert!(names.len() >= 2, "follow fixtures are missing");
    for name in &names {
        let mut document = open(name);
        let mut follows = 0;
        for clip in document.camera_motion.iter_mut().filter(|clip| clip.kind == "follow") {
            follows += !clip.targets.is_empty() as usize;
            clip.targets.clear();
        }
        assert!(follows > 0, "{name}: no follow clip");
        let report = compare(name, document);
        assert!(report.shots > 0, "{name}: the reference has no shots");
        assert!(!report.matches(), "{name}: matches without its follow clips");
    }
}
