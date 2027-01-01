//! 3D evaluation against the JavaScript editor (docs/engine/spatial.md).
//!
//! Every fixture in `tests/fixtures/spatial/` is a small project and the
//! editor's own evaluation of it (frozen recordings): spatial poses and their tweens, one-sided surfaces,
//! figure meshes and attached movieclip meshes. The engine must produce the
//! same joints, the same visible faces in the same order, and the same
//! vertices and depths. Each fixture must also stop matching without the
//! feature it is about, or it would prove nothing.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use styk_doc::Value;
use styk_eval::doc::{Document, Figure, Keyframe, Movieclip, Object};
use styk_eval::geometry::{build, ItemKind};
use styk_eval::parity::{self, Report};
use styk_eval::rig::Spatial;

fn folder() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/spatial")
}

fn json(path: &Path) -> Value {
    styk_doc::json::parse(&std::fs::read(path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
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

pub(crate) fn open(name: &str) -> Document {
    styk_eval::open(&folder().join(format!("{name}.json"))).unwrap_or_else(|e| panic!("{name}: {e}"))
}

fn compare(name: &str, document: Document) -> Report {
    parity::compare(&styk_eval::prepare(document), &json(&folder().join(format!("{name}.reference.json"))))
}

fn describe(report: &Report) -> String {
    report.bad_frames.iter().map(|frame| format!("tick {}:\n  {}", frame.tick, frame.problems.join("\n  "))).collect::<Vec<_>>().join("\n")
}

/// Fixtures recorded before a deliberate change in what the editor draws, with the reason. Each must still differ only
/// in the way the change explains, and must still differ (or the change is gone).
const CHANGED_ON_PURPOSE: &[(&str, &str)] = &[(
    "mesh-proportions",
    "StykNowdz skins points shared by several bones with dual quaternions even while a bone stretches (stretch blended \
     in bind space, docs/engine/spatial.md); the recording used the old linear blend there",
)];

/// The mesh points bound to more than one bone, in any figure of a fixture.
fn shared_points(name: &str) -> std::collections::HashSet<usize> {
    let document = json(&folder().join(format!("{name}.json")));
    let mut shared = std::collections::HashSet::new();
    for figure in document.get("figure_types").and_then(Value::as_arr).into_iter().flatten() {
        let Some(weights) = figure.get("_styk").and_then(|s| s.get("spatialMesh")).and_then(|m| m.get("weights")).and_then(Value::numbers) else { continue };
        shared.extend((0..weights.len() / 4).filter(|&v| weights[v * 4 + 1] > 0.0));
    }
    shared
}

/// A fixture changed on purpose: its joints match, and every difference is a mesh point (or its depth) shared by
/// several bones, and there is one.
fn differs_only_at_shared_points(name: &str, report: &Report) {
    assert_eq!(report.mismatched_joints, 0, "{name}: joints differ\n{}", describe(report));
    let shared = shared_points(name);
    let mut seen = 0;
    for problem in report.bad_frames.iter().flat_map(|frame| &frame.problems) {
        let detail = problem.split_once(": ").map_or(problem.as_str(), |(_, d)| d);
        for piece in detail.split("; ") {
            let index = piece.strip_prefix("mesh vertex ").or_else(|| piece.strip_prefix("mesh depth ")).and_then(|rest| rest.split(' ').next()?.parse::<usize>().ok());
            assert!(index.is_some_and(|v| shared.contains(&v)), "{name}: a difference the change does not explain: {piece}");
            seen += 1;
        }
    }
    assert!(seen > 0, "{name}: matches its recording again: is the change gone? Then remove it from CHANGED_ON_PURPOSE");
}

#[test]
fn every_fixture_evaluates_like_the_editor() {
    let names = fixtures();
    assert!(names.len() >= 13, "fixtures are missing: the spatial fixtures are frozen recordings (restore them from version control)");
    let (mut faces, mut surfaces) = (0, 0);
    for name in &names {
        let document = open(name);
        assert!(document.notes.is_empty(), "{name}: read leniently: {:?}", document.notes);
        let prepared = styk_eval::prepare(document);
        let reference = json(&folder().join(format!("{name}.reference.json")));
        let report = parity::compare(&prepared, &reference);
        assert!(report.frames > 0 && report.joints > 0 && report.primitives > 0, "{name}: an empty reference");
        assert!(report.total_ticks.is_none(), "{name}: timeline length {:?}", report.total_ticks);
        if CHANGED_ON_PURPOSE.iter().any(|(changed, _)| changed == name) {
            differs_only_at_shared_points(name, &report);
        } else {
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
        // What the comparison covered: depth-tested faces of meshes and of native surfaces.
        for frame in reference.get("frames").and_then(Value::as_arr).expect("frames") {
            let scene = build(&prepared.doc, &prepared.evaluate(frame.get("tick").and_then(Value::as_f64).expect("tick")));
            for item in &scene.items {
                match item.kind {
                    ItemKind::Mesh => faces += item.faces.1 - item.faces.0,
                    ItemKind::Poly if item.depth_surface() => surfaces += 1,
                    _ => {}
                }
            }
        }
    }
    assert!(faces >= 400 && surfaces >= 80, "only {faces} mesh faces and {surfaces} depth-tested surfaces were compared");
}

// ------------------------------------------------ documents without a feature

/// The document with every figure (also those of nested movieclips) changed by `change`.
pub(crate) fn with_figures(mut document: Document, change: &dyn Fn(&mut Figure)) -> Document {
    for figure in document.figures.iter_mut() {
        let figure = Arc::make_mut(figure);
        if let Some(clip) = &figure.movieclip {
            let nested = Arc::new(with_figures((*clip.document).clone(), change));
            figure.movieclip = Some(Arc::new(Movieclip {
                duration: clip.duration,
                source_start: clip.source_start,
                pivot: clip.pivot,
                meshes: clip.meshes.clone(),
                drawing_sets: clip.drawing_sets.clone(),
                drawing_rotation: clip.drawing_rotation,
                prepared: Arc::new(styk_eval::eval::Prepared::new(nested.clone())),
                document: nested,
                cache: Default::default(),
            }));
        }
        change(figure);
    }
    // Poses resolved against a figure (style overlays) take the changed figure.
    let figures: std::collections::HashMap<u32, Arc<Figure>> = document.figures.iter().map(|f| (f.id, f.clone())).collect();
    let restyle = |frame: &mut Arc<Keyframe>| {
        for object in Arc::make_mut(frame).objects.iter_mut() {
            if object.figure_override.is_some() {
                let object = Arc::make_mut(object);
                let mut resolved = (**object.figure_override.as_ref().unwrap()).clone();
                change(&mut resolved);
                resolved.base = figures.get(&object.figure).cloned();
                object.figure_override = Some(Arc::new(resolved));
            }
        }
    };
    document.keyframes.iter_mut().for_each(restyle);
    document.frame_sources.values_mut().for_each(restyle);
    document
}

/// The document with every pose of its own timeline changed by `change`.
fn with_objects(mut document: Document, change: &dyn Fn(&mut Object)) -> Document {
    let apply = |frame: &mut Arc<Keyframe>| {
        for object in Arc::make_mut(frame).objects.iter_mut() {
            change(Arc::make_mut(object));
        }
    };
    document.keyframes.iter_mut().for_each(apply);
    document.frame_sources.values_mut().for_each(apply);
    document
}

fn without_meshes(document: Document) -> Document {
    with_figures(document, &|figure| {
        figure.mesh = None;
        if let Some(clip) = &figure.movieclip
            && clip.meshes.is_some()
        {
            figure.movieclip = Some(Arc::new(Movieclip {
                duration: clip.duration,
                source_start: clip.source_start,
                pivot: clip.pivot,
                meshes: None,
                drawing_sets: clip.drawing_sets.clone(),
                drawing_rotation: clip.drawing_rotation,
                prepared: clip.prepared.clone(),
                document: clip.document.clone(),
                cache: Default::default(),
            }));
        }
    })
}

fn without_surfaces(document: Document) -> Document {
    with_figures(document, &|figure| figure.polyfills.iter_mut().for_each(|polygon| polygon.surface = None))
}

fn without_poses(document: Document) -> Document {
    with_objects(document, &|object| object.spatial = None)
}

fn has_meshes(document: &Document) -> bool {
    document.figures.iter().any(|f| f.mesh.is_some() || f.movieclip.as_ref().is_some_and(|clip| clip.meshes.is_some() || has_meshes(&clip.document)))
}

fn has_surfaces(document: &Document) -> bool {
    document.figures.iter().any(|f| f.polyfills.iter().any(|p| p.surface.is_some()))
}

fn has_drawings(document: &Document) -> bool {
    document.figures.iter().any(|f| f.movieclip.as_ref().is_some_and(|clip| clip.drawing_rotation.is_some()))
}

/// The document with no movieclip turning its drawings with a bone.
fn without_drawings(document: Document) -> Document {
    with_figures(document, &|figure| {
        if let Some(clip) = &figure.movieclip
            && clip.drawing_rotation.is_some()
        {
            figure.movieclip = Some(Arc::new(Movieclip {
                duration: clip.duration,
                source_start: clip.source_start,
                pivot: clip.pivot,
                meshes: clip.meshes.clone(),
                drawing_sets: clip.drawing_sets.clone(),
                drawing_rotation: None,
                prepared: clip.prepared.clone(),
                document: clip.document.clone(),
                cache: Default::default(),
            }));
        }
    })
}

fn has_poses(document: &Document) -> bool {
    document.keyframes.iter().chain(document.frame_sources.values()).any(|frame| frame.objects.iter().any(|o| o.spatial.is_some()))
}

/// A fixture that passed without its meshes, its surfaces, its rotated drawings or its 3D
/// poses would prove nothing.
#[test]
fn fixtures_depend_on_their_features() {
    let (mut meshes, mut surfaces, mut poses, mut drawings) = (0, 0, 0, 0);
    for name in fixtures() {
        let document = open(&name);
        assert!(has_meshes(&document) || has_surfaces(&document) || has_drawings(&document), "{name}: neither a mesh, a surface nor rotated drawings");
        if has_drawings(&document) {
            drawings += 1;
            let report = compare(&name, without_drawings(open(&name)));
            assert!(!report.matches(), "{name}: matches without its rotated drawings");
        }
        if has_meshes(&document) {
            meshes += 1;
            let report = compare(&name, without_meshes(open(&name)));
            assert!(!report.matches(), "{name}: matches without its meshes");
        }
        if has_surfaces(&document) {
            surfaces += 1;
            let report = compare(&name, without_surfaces(open(&name)));
            assert!(!report.matches(), "{name}: matches without its surfaces");
        }
        if has_poses(&document) {
            poses += 1;
            let report = compare(&name, without_poses(open(&name)));
            assert!(!report.matches(), "{name}: matches without its perspective and proportions");
        }
    }
    assert!(meshes >= 10 && surfaces >= 3 && poses >= 5 && drawings >= 1, "{meshes} fixtures with meshes, {surfaces} with surfaces, {poses} with 3D poses, {drawings} with rotated drawings");
}

/// The fixtures about one part of a mesh or a rig stop matching without that part.
#[test]
fn fixtures_depend_on_what_they_are_about() {
    let differs = |name: &str, what: &str, document: Document| assert!(!compare(name, document).matches(), "{name}: matches without {what}");
    // View-corrected vertices.
    let views = open("mesh-views");
    assert!(views.figures[0].mesh.as_ref().is_some_and(|mesh| mesh.views == 8 && mesh.view_slot.iter().any(|&slot| slot != u32::MAX)));
    differs("mesh-views", "its view targets", with_figures(views, &|figure| {
        if let Some(mesh) = &mut figure.mesh {
            let mesh = Arc::make_mut(mesh);
            mesh.views = 0;
            mesh.view_slot.fill(u32::MAX);
        }
    }));
    // Vertices bound to two bones.
    let skinned = open("mesh-skinned");
    assert!(skinned.figures[0].mesh.as_ref().is_some_and(|mesh| mesh.counts.contains(&2)));
    differs("mesh-skinned", "its blended vertices", with_figures(skinned, &|figure| {
        if let Some(mesh) = &mut figure.mesh {
            Arc::make_mut(mesh).counts.fill(1);
        }
    }));
    // The depth-order offset of a mesh, and the primitives that split it.
    let split = open("mesh-split");
    assert!(split.figures[0].mesh.as_ref().is_some_and(|mesh| mesh.base != 0.0));
    differs("mesh-split", "its depth-order offset", with_figures(open("mesh-split"), &|figure| {
        if let Some(mesh) = &mut figure.mesh {
            Arc::make_mut(mesh).base = 0.0;
        }
    }));
    differs("mesh-split", "the limbs that split it", with_figures(split, &|figure| figure.segments.iter_mut().for_each(|segment| segment.visible = false)));
    // An instance's own palette entry and its colour override.
    let instances = open("mesh-instances");
    assert!(instances.keyframes[0].objects.iter().any(|o| o.style.as_ref().is_some_and(|style| !style.mesh_colors.is_empty())));
    differs("mesh-instances", "the instance's palette", with_objects(instances, &|object| {
        object.style = None;
        object.figure_override = None;
    }));
    differs("mesh-instances", "the reflection", with_objects(open("mesh-instances"), &|object| object.image_text_flags = false));
    // Mechanical joints and the hidden expression.
    let mechanism = open("mesh-mechanism");
    let motions = mechanism.figures[0].segments.iter().filter(|s| matches!(s.rig.as_ref().and_then(|r| r.spatial.as_ref()), Some(Spatial::Bone { motion: Some(_), .. }))).count();
    assert_eq!(motions, 3, "mesh-mechanism: a hinge, a slide and a driven hinge");
    assert!(mechanism.figures[0].segments.iter().any(|s| s.choice_scale));
    differs("mesh-mechanism", "its mechanical joints", with_figures(mechanism, &|figure| {
        for segment in figure.segments.iter_mut() {
            if let Some(rig) = &mut segment.rig
                && let Some(Spatial::Bone { motion, .. }) = &mut Arc::make_mut(rig).spatial
            {
                *motion = None;
            }
        }
    }));
    differs("mesh-mechanism", "the hidden expression", with_figures(open("mesh-mechanism"), &|figure| figure.segments.iter_mut().for_each(|segment| segment.choice_scale = false)));
    // Depth guides of native surfaces.
    differs("surfaces-skin", "its depth guides", with_figures(open("surfaces-skin"), &|figure| {
        for polygon in figure.polyfills.iter_mut() {
            if let Some(surface) = &mut polygon.surface {
                surface.depth.clear();
                surface.depth_test = false;
            }
        }
    }));
}

/// Faces that cross the near plane are clipped before projection: the fixtures
/// reach that path, in a mesh, an attached mesh and native surfaces.
#[test]
fn perspective_fixtures_clip_at_the_near_plane() {
    for (name, mesh) in [("mesh-perspective", true), ("clip-mesh", true), ("surfaces-perspective", false)] {
        let prepared = styk_eval::prepare(open(name));
        let mut clipped = false;
        for tick in 0..prepared.total_ticks {
            let scene = build(&prepared.doc, &prepared.evaluate(tick as f64));
            if mesh {
                // A clip adds vertices beyond those of the definition.
                let definition = |figure: &Figure| figure.mesh.as_ref().map(|m| m.vertices).or_else(|| figure.movieclip.as_ref()?.meshes.as_ref().map(|meshes| meshes[0].positions.len() / 3));
                let vertices = prepared.doc.figures.iter().filter_map(|f| definition(f)).max().expect("a mesh");
                clipped |= scene.meshes.iter().any(|m| m.depth.len() > vertices);
            } else {
                clipped |= scene.items.iter().any(|item| item.kind == ItemKind::Poly && item.depth_surface() && item.points.1 - item.points.0 == 4);
            }
        }
        assert!(clipped, "{name}: no face crosses the near plane");
    }
}

/// Meshes inside a movieclip stay where the clip's own frame evaluates them,
/// as in the editor: its instance places points, starts and ends, and a mesh
/// drawable has none (docs/engine/spatial.md, "Reproduced from the editor").
#[test]
fn a_mesh_inside_a_movieclip_does_not_follow_its_instance() {
    let prepared = styk_eval::prepare(open("mesh-in-movieclip"));
    let at = |tick: f64| {
        let scene = build(&prepared.doc, &prepared.evaluate(tick));
        (scene.objects.iter().find(|o| o.resolved).expect("the instance").root, scene.meshes[0].bounds.expect("visible faces"))
    };
    let ((first_root, first), (last_root, last)) = (at(0.0), at(6.0));
    assert!((first_root[0] - last_root[0]).abs() > 50.0, "the instance moves: {first_root:?} to {last_root:?}");
    assert_eq!((first[1], first[3]), (last[1], last[3]), "the mesh keeps its vertical extent");
}

// ------------------------------------------------------------ pose vectors

fn object(loader: &mut styk_eval::load::Loader, value: &Value) -> Arc<Object> {
    let mut frame = styk_doc::Obj::new();
    frame.set("objects", Value::array(vec![value.clone()]));
    loader.keyframe(&Value::object(frame)).expect("a pose").objects[0].clone()
}

/// `interpolateSpatialPose` for recorded inputs, bit for bit: what a tween
/// between two 3D poses stores when it is committed.
#[test]
fn spatial_poses_interpolate_as_the_editor_does() {
    let vectors = json(&folder().join("vectors.json"));
    let cases = vectors.get("interpolate").and_then(Value::as_arr).expect("interpolate");
    assert!(cases.len() >= 100, "vectors are missing: the spatial fixtures are frozen recordings (restore them from version control)");
    let mut loader = styk_eval::load::Loader::new();
    for (index, case) in cases.iter().enumerate() {
        let (a, b) = (object(&mut loader, case.get("a").expect("a")), object(&mut loader, case.get("b").expect("b")));
        let t = case.get("t").and_then(Value::as_f64).expect("t");
        let pose = styk_eval::spatial::interpolate_pose(&a, &b, t);
        let expected = case.get("result").expect("result");
        let camera = pose.camera.expect("a tweened pose always has a camera");
        let number = |path: &[&str]| expected.path(path).and_then(Value::as_f64).unwrap_or_else(|| panic!("case {index}: {path:?}"));
        for (key, ours) in [("strength", camera.strength), ("distance", camera.distance), ("centerX", camera.center[0].unwrap()), ("centerY", camera.center[1].unwrap())] {
            assert_eq!(number(&["camera", key]).to_bits(), ours.to_bits(), "case {index}: camera {key} {} vs {ours}", number(&["camera", key]));
        }
        let shapes = expected.get("shape").and_then(Value::as_obj);
        assert_eq!(shapes.map_or(0, |s| s.len()), pose.shape.as_ref().map_or(0, |s| s.len()), "case {index}: bones with proportions");
        for (id, shape) in pose.shape.iter().flatten() {
            let id = id.to_string();
            assert_eq!(number(&["shape", &id, "width"]).to_bits(), shape.width.to_bits(), "case {index}: width of {id}");
            assert_eq!(number(&["shape", &id, "taper"]).to_bits(), shape.taper.to_bits(), "case {index}: taper of {id}");
        }
    }
}

// ------------------------------------------------------------ draw lists

/// Every depth-tested face of a fixture is encoded once, in a depth run that starts
/// with a reset covering it, with window depths inside the run's range; an onion
/// skin draws every face in its tint (docs/engine/spatial.md, Drawing).
#[test]
fn depth_surfaces_encode_as_depth_runs() {
    use styk_eval::drawlist::{encode, encode_composed, rgba8, Ghost, Layer, Overrides, Prim, F_DEPTH, K_DEPTH_RESET, K_TRI};
    let face = |p: &Prim| p.kind & 255 == K_TRI && p.kind & F_DEPTH != 0;
    let mut runs = 0;
    for name in fixtures() {
        let prepared = styk_eval::prepare(open(&name));
        let assets = styk_eval::assets::Assets::build(&prepared.doc);
        for tick in 0..prepared.total_ticks {
            let scene = build(&prepared.doc, &prepared.evaluate(tick as f64));
            let expected: u32 = scene
                .items
                .iter()
                .filter(|item| item.depth_surface())
                .map(|item| if item.kind == ItemKind::Mesh { item.faces.1 - item.faces.0 } else { item.points.1 - item.points.0 - 2 })
                .sum();
            let list = encode(&prepared.doc, &assets, &scene);
            assert_eq!(list.prims.iter().filter(|p| face(p)).count() as u32, expected, "{name} tick {tick}: depth-tested faces");
            let mut reset: Option<[f32; 4]> = None;
            for (i, p) in list.prims.iter().enumerate() {
                if p.kind & 255 == K_DEPTH_RESET {
                    reset = Some(p.a);
                    runs += 1;
                    assert!(list.prims.get(i + 1).is_some_and(face), "{name} tick {tick}: a reset without faces");
                } else if face(p) {
                    // The editor draws an object with depth-tested faces from a raster of its own.
                    let mut group = p.group as usize;
                    while group != 0 && list.groups[group].layer == styk_draw::NO_LAYER {
                        group = list.groups[group].parent as usize;
                    }
                    let layer = list.layers.get(list.groups[group].layer as usize).map(|l| l.kind);
                    assert!(matches!(layer, Some(styk_draw::LayerKind::Raster { bounds }) if bounds[2] > 0.0 && bounds[3] > 0.0), "{name} tick {tick}: a face outside a raster entry ({layer:?})");
                    let r = reset.unwrap_or_else(|| panic!("{name} tick {tick}: a face outside a run"));
                    assert!(list.prims[i - 1].kind & 255 == K_DEPTH_RESET || face(&list.prims[i - 1]), "{name} tick {tick}: a run interrupted");
                    for (x, y) in [(p.a[0], p.a[1]), (p.a[2], p.a[3]), (p.b[0], p.b[1])] {
                        assert!(x >= r[0] && x <= r[2] && y >= r[1] && y <= r[3], "{name} tick {tick}: a face outside its reset");
                    }
                    for d in [p.b[2], p.b[3], p.c[0]].map(|d| styk_eval::drawlist::window_depth(d, p.c[1], p.c[2])) {
                        assert!((0.0004..=0.9996).contains(&d), "{name} tick {tick}: window depth {d}");
                    }
                }
            }
            // The same frame as an onion skin, in one colour.
            let tint = [12, 200, 90];
            let ghost = Ghost { scene: &scene, opacity: 0.5, tint: Some(tint), hidden: &[], seen: None };
            let order: Vec<Layer> = (0..scene.objects.len() as u32).map(|slot| Layer::Ghost(0, slot)).collect();
            let hidden = vec![true; scene.objects.len()];
            let onion = encode_composed(&prepared.doc, &assets, &scene, &Overrides { hidden: &hidden, ..Default::default() }, &[ghost], Some(&order));
            assert!(onion.prims.iter().filter(|p| face(p)).all(|p| p.color == rgba8(tint, 1.0)), "{name} tick {tick}: an onion skin's face keeps its colour");
            assert_eq!(onion.prims.iter().filter(|p| face(p)).count() as u32, expected, "{name} tick {tick}: onion faces");
        }
    }
    assert!(runs >= 100, "only {runs} depth runs");
}

/// StykNowdz, one 3D scene on the stage (`styk_eval::scene`, docs/LAYOUT-VIEW.md): models 3D Nowdz made on one layer are
/// seen through the scene camera and drawn as one depth run, so the nearer hides the farther wherever they overlap; a
/// hidden one is left out of it. The same figures not made in 3D Nowdz keep a depth run each, as before.
#[test]
fn models_on_one_layer_share_one_depth_run_and_the_nearer_hides_the_farther() {
    use styk_eval::drawlist::{encode, encode_with, DrawList, Overrides, Prim, F_DEPTH, K_DEPTH_RESET, K_TRI};
    let face = |p: &Prim| p.kind & 255 == K_TRI && p.kind & F_DEPTH != 0;
    let resets = |list: &DrawList| list.prims.iter().filter(|p| p.kind & 255 == K_DEPTH_RESET).count();
    let faces = |list: &DrawList| list.prims.iter().filter(|p| face(p)).copied().collect::<Vec<Prim>>();
    // Two instances of one mesh figure on the only layer; the second stands where the first does, two Distances farther.
    let frame_of = |prepared: &styk_eval::eval::Prepared| {
        let mut frame = prepared.evaluate(0.0);
        let root = frame.objects[0].root;
        let second = Arc::make_mut(&mut frame.objects[1]);
        (second.root, second.depth, second.scale) = (root, 2.0, 1.0);
        frame
    };
    let plain = styk_eval::prepare(open("mesh-instances"));
    // As if 3D Nowdz made the figure (each pose's own copy of it too: the fixture's poses are styled).
    let made = styk_eval::prepare(with_figures(open("mesh-instances"), &|figure| {
        if let Some(mesh) = figure.mesh.as_mut() {
            Arc::make_mut(mesh).scene = true;
        }
    }));
    let (plain_frame, made_frame) = (frame_of(&plain), frame_of(&made));
    let (plain_scene, made_scene) = (build(&plain.doc, &plain_frame), build(&made.doc, &made_frame));
    let assets = styk_eval::assets::Assets::build(&made.doc);
    // Without 3D Nowdz: a run each, no shared measure, no scene camera.
    let before = encode(&plain.doc, &assets, &plain_scene);
    assert_eq!(resets(&before), 2, "a depth run for each figure");
    assert!(plain_scene.meshes.iter().all(|mesh| mesh.scene.is_none()));
    // Made in 3D Nowdz: one run of every face, the near model's all in front of the far one's.
    assert!(made_scene.meshes.iter().all(|mesh| mesh.scene.is_some_and(|depth| depth.layer == 0)), "both share the layer's depth");
    assert_ne!(made_scene.meshes[0].positions, plain_scene.meshes[0].positions, "seen through the scene camera, in perspective");
    let list = encode(&made.doc, &assets, &made_scene);
    assert_eq!(resets(&list), 1, "one depth run for both");
    let shared = faces(&list);
    assert_eq!(shared.len(), faces(&before).len(), "every face of both, once");
    assert!(shared.iter().all(|p| p.c[1] == 0.0 && p.c[2] == 1.0), "depths over the run's range");
    // The run holds the faces of the model drawn first, then the other's; the first slot's is the nearer.
    let count = |slot: u32| made_scene.items.iter().filter(|it| it.slot == slot && it.kind == ItemKind::Mesh).map(|it| (it.faces.1 - it.faces.0) as usize).sum::<usize>();
    let lead = made_scene.items.iter().find(|it| it.kind == ItemKind::Mesh).map(|it| it.slot).unwrap();
    let first = count(lead);
    assert!(first > 0 && first < shared.len() && count(0) + count(1) == shared.len());
    let depths = |faces: &[Prim]| faces.iter().flat_map(|p| [p.b[2], p.b[3], p.c[0]]).collect::<Vec<f32>>();
    let (lead_depths, other_depths) = (depths(&shared[..first]), depths(&shared[first..]));
    let (near, far) = if lead == 0 { (lead_depths, other_depths) } else { (other_depths, lead_depths) };
    let nearest_far = far.iter().copied().fold(f32::NEG_INFINITY, f32::max);
    assert!(near.iter().all(|&d| d > nearest_far), "the nearer model is wholly in front: {near:?} over {far:?}");
    assert!(near.iter().chain(&far).all(|d| (0.0..=1.0).contains(d)));
    // The far one hidden: the near one alone, still in the shared run.
    let hidden = [false, true];
    let alone = encode_with(&made.doc, &assets, &made_scene, &Overrides { hidden: &hidden, ..Default::default() });
    assert_eq!((resets(&alone), faces(&alone).len()), (1, count(0)));
}

/// StykNowdz, shadows across models (`styk_eval::scene::falling_on`, docs/LAYOUT-VIEW.md): a 3D Nowdz model whose parts
/// cast shadows casts them on the models of its layer that its shadow reaches, along the light of the model it falls on:
/// lit from the front, the nearer model shades the one behind it, and moved aside it no longer does; lit from behind, the
/// farther one shades the nearer one. Neither the near model's own shading nor a model out of reach changes.
#[test]
fn a_model_casts_its_shadow_on_the_models_of_its_layer_along_the_light_of_the_one_it_falls_on() {
    let lit = |light: [f64; 3]| {
        styk_eval::prepare(with_figures(open("mesh-instances"), &|figure| {
            if let Some(mesh) = figure.mesh.as_mut() {
                let mesh = Arc::make_mut(mesh);
                mesh.scene = true;
                // Every face lit by its own light (the cut-off below any lightness), every part casting.
                let triangles = mesh.triangles;
                mesh.toon = Some(styk_eval::toon::ToonPlan { light, threshold: -2.0, strength: 0.35, flat: vec![false; triangles], casts: vec![true; triangles], ..Default::default() });
            }
        }))
    };
    // Both instances stand at the camera's centre (moved across by `a` and `b`), the second two Distances farther.
    let frame_of = |prepared: &styk_eval::eval::Prepared, a: f64, b: f64| {
        let mut frame = prepared.evaluate(0.0);
        let middle = [f64::from(prepared.doc.canvas[0]) / 2.0, f64::from(prepared.doc.canvas[1]) / 2.0];
        Arc::make_mut(&mut frame.objects[0]).root = [middle[0] + a, middle[1]];
        let second = Arc::make_mut(&mut frame.objects[1]);
        (second.root, second.depth, second.scale) = ([middle[0] + b, middle[1]], 2.0, 1.0);
        frame
    };
    // How many of a model's faces are in shadow (a model that stays put keeps its own shading, so only shadows from the
    // other change it).
    let shaded = |scene: &styk_eval::geometry::Scene, slot: u32| -> usize {
        let item = scene.items.iter().find(|it| it.slot == slot && it.kind == ItemKind::Mesh).expect("the model draws");
        let mesh = scene.mesh_of(item).expect("its mesh");
        let (from, _) = mesh.shadow.expect("toon shaded");
        assert!(mesh.shares.is_some(), "it shares its layer's shadows");
        mesh.materials.iter().filter(|&&m| m >= from).count()
    };
    const FAR: f64 = 100_000.0;
    // Lit from the front: the near model's shadow falls on the one behind it, which keeps still while the near one moves.
    let front = lit([0.0, 0.0, 1.0]);
    let (together, apart) = (build(&front.doc, &frame_of(&front, 0.0, 0.0)), build(&front.doc, &frame_of(&front, FAR, 0.0)));
    assert!(shaded(&together, 1) > shaded(&apart, 1), "the near model's shadow falls on the one behind it: {} over {}", shaded(&together, 1), shaded(&apart, 1));
    let alone = build(&front.doc, &frame_of(&front, 0.0, FAR));
    assert_eq!(shaded(&together, 0), shaded(&alone, 0), "nothing behind it shades the near one");
    // Lit from behind: the far model shades the near one, which keeps still.
    let back = lit([0.0, 0.0, -1.0]);
    let (together, apart) = (build(&back.doc, &frame_of(&back, 0.0, 0.0)), build(&back.doc, &frame_of(&back, 0.0, FAR)));
    assert!(shaded(&together, 0) > shaded(&apart, 0), "lit from behind, the far model shades the near one: {} over {}", shaded(&together, 0), shaded(&apart, 0));
    // The same frame built again, kept from before, gives the same shadows; moved apart, the kept shadow goes.
    let mut memory = styk_eval::geometry::BuildMemory::default();
    let first = styk_eval::geometry::build_remembering(&back.doc, &frame_of(&back, 0.0, 0.0), &mut memory);
    let again = styk_eval::geometry::build_remembering(&back.doc, &frame_of(&back, 0.0, 0.0), &mut memory);
    assert_eq!(shaded(&first, 0), shaded(&together, 0));
    assert_eq!(shaded(&again, 0), shaded(&together, 0));
    let moved = styk_eval::geometry::build_remembering(&back.doc, &frame_of(&back, 0.0, FAR), &mut memory);
    assert_eq!(shaded(&moved, 0), shaded(&apart, 0));
    // Dragged past it step by step, and turned as it goes, each step draws what a build of that frame alone does, though only the faces
    // that moved or that a moving shadow touches are cut again: the one that keeps still is copied from the step before but for those.
    let mut seen = std::collections::HashSet::new();
    let still = frame_of(&back, 0.0, 0.0).objects[0].clone();
    let mut copied = 0;
    for step in 0..40 {
        let mut frame = frame_of(&back, 0.0, f64::from(step % 23) * 3.5 - 40.0);
        if step % 3 == 0 {
            let second = Arc::make_mut(&mut frame.objects[1]);
            second.angles = second.angles.iter().map(|a| a + f64::from(step) * 0.05).collect();
        }
        // What keeps still is the same object from step to step, as in a drag.
        frame.objects[0] = still.clone();
        let kept = styk_eval::geometry::build_remembering(&back.doc, &frame, &mut memory);
        let alone = build(&back.doc, &frame);
        assert_eq!(kept.meshes.len(), alone.meshes.len());
        for (m, n) in kept.meshes.iter().zip(&alone.meshes) {
            draws_the_same(m, n, step);
        }
        copied += usize::from(kept.meshes[0].positions != alone.meshes[0].positions);
        seen.insert(kept.meshes[0].triangles.len());
    }
    assert!(seen.len() > 1, "the shadow on it moves");
    assert!(copied > 0, "faces were copied from the step before, their points numbered as they were there");
}

/// The same faces in the same order, colour and place, however their points are numbered (a build that copies faces of the one before
/// keeps points those no longer use).
fn draws_the_same(a: &styk_eval::spatial::MeshGeometry, b: &styk_eval::spatial::MeshGeometry, step: i32) {
    assert_eq!((&a.materials, &a.colors, a.images.len()), (&b.materials, &b.colors, b.images.len()), "step {step}");
    let corner = |m: &styk_eval::spatial::MeshGeometry, v: u32| { let v = v as usize; [m.positions[v * 2], m.positions[v * 2 + 1], m.depth[v]] };
    for (i, (&p, &q)) in a.triangles.iter().zip(&b.triangles).enumerate() {
        let (p, q) = (corner(a, p), corner(b, q));
        assert!((0..3).all(|k| (p[k] - q[k]).abs() <= 1e-3), "step {step}: corner {i} at {p:?}, not {q:?}");
    }
    assert!(a.z.iter().zip(&b.z).chain(a.uvs.iter().zip(&b.uvs)).all(|(p, q)| (p - q).abs() <= 1e-3), "step {step}");
}

/// Sway (StykNowdz, `sway.rs`) on a 3D bone: the lower arm of the skinned mesh swings behind the upper arm as it lifts and
/// turns (its bend, turn and tilt), its skin goes with it, and every other joint is posed as keyed.
#[test]
fn a_swaying_bone_swings_its_skin_and_leaves_the_other_joints_as_keyed() {
    let keyed = styk_eval::prepare(open("mesh-skinned"));
    let named = |name: &str| keyed.doc.figures[0].segments.iter().position(|s| s.name.as_deref() == Some(name)).unwrap_or_else(|| panic!("no {name}"));
    let lower = named("Lower");
    let own = [lower, named("Lower turn"), named("Lower tilt")];
    let swaying = styk_eval::prepare(with_figures(open("mesh-skinned"), &|figure| figure.segments[lower].sway = Some(styk_eval::sway::Sway::Soft)));
    let (mut swung, mut moved) = (0.0f64, false);
    for tick in 0..14 {
        let (a, b) = (keyed.evaluate(tick as f64), swaying.evaluate(tick as f64));
        let (a, b) = (&a.objects[0].angles, &b.objects[0].angles);
        for i in 0..a.len() {
            if own.contains(&i) {
                assert!((a[i] - b[i]).abs() <= styk_eval::sway::MOST_SWAY, "joint {i} at tick {tick} sways at most so far");
            } else {
                assert_eq!(a[i], b[i], "joint {i} at tick {tick} is posed as keyed");
            }
        }
        swung = swung.max((a[lower] - b[lower]).abs());
        let (skin, swayed) = (build(&keyed.doc, &keyed.evaluate(tick as f64)), build(&swaying.doc, &swaying.evaluate(tick as f64)));
        assert_eq!((skin.items.len(), skin.meshes.len()), (swayed.items.len(), swayed.meshes.len()));
        assert!(!swayed.meshes.is_empty(), "the fixture draws its skin");
        assert!(swayed.meshes.iter().all(|m| m.positions.iter().all(|p| p.is_finite())), "tick {tick}");
        moved |= skin.meshes.iter().zip(&swayed.meshes).any(|(a, b)| a.positions != b.positions);
    }
    assert_eq!(keyed.evaluate(0.0).objects[0].angles, swaying.evaluate(0.0).objects[0].angles, "nothing sways on the first frame");
    assert!(swung > 0.01, "the lower arm lags behind the upper arm: {swung}");
    assert!(moved, "and its skin goes with it");
}

/// Hair that stays out of the body (StykNowdz, `hair.rs`): the swaying lower arm kept out of the upper arm by more than
/// its keyed pose is (a thickness past where it is keyed) moves its skin back where the swing carried it in, and a body
/// too thin to reach it changes nothing.
#[test]
fn a_swaying_bone_that_keeps_out_of_the_body_is_held_back_only_where_it_swings_in() {
    let base = open("mesh-skinned");
    let named = |name: &str| base.figures[0].segments.iter().position(|s| s.name.as_deref() == Some(name)).unwrap_or_else(|| panic!("no {name}"));
    let (lower, upper) = (named("Lower"), named("Upper"));
    // The lower arm folded far back along the upper arm, so its swing carries its hand toward it and away.
    let folded = || with_objects(open("mesh-skinned"), &|object| {
        let mut angles = object.angles.to_vec();
        angles[lower] = angles[upper] + 2.6;
        object.angles = angles.into();
    });
    let with_hair = |thickness: Option<f64>| {
        styk_eval::prepare(with_figures(folded(), &|figure| {
            figure.segments[lower].sway = Some(styk_eval::sway::Sway::Soft);
            if let (Some(mesh), Some(thickness)) = (figure.mesh.as_mut(), thickness) {
                Arc::make_mut(mesh).hair = Some(Arc::new(styk_eval::hair::HairPlan { chain: vec![(lower as u32, u32::MAX, true)], colliders: vec![(upper as u32, thickness)] }));
            }
        }))
    };
    let (free, kept, thin) = (with_hair(None), with_hair(Some(1e4)), with_hair(Some(1e-6)));
    let skin = |prepared: &styk_eval::eval::Prepared, tick: u32| {
        let frame = prepared.evaluate(tick as f64);
        build(&prepared.doc, &frame).meshes.iter().flat_map(|m| m.positions.iter().copied()).collect::<Vec<f32>>()
    };
    let mut held = false;
    for tick in 0..14 {
        assert_eq!(free.evaluate(tick as f64).objects[0].angles, kept.evaluate(tick as f64).objects[0].angles, "the pose's angles are its swing either way");
        let (a, b) = (skin(&free, tick), skin(&kept, tick));
        assert!(b.iter().all(|p| p.is_finite()), "tick {tick}");
        assert_eq!(skin(&thin, tick), a, "a body too thin to reach changes nothing at tick {tick}");
        held |= a != b;
    }
    assert!(held, "the swing toward the upper arm is held back somewhere");
    assert_eq!(skin(&kept, 0), skin(&styk_eval::prepare(folded()), 0), "the first frame, as keyed, is as keyed");
}

/// Billow (StykNowdz, `billow.rs`): a billowing mesh churns with time, the same at the same tick however it is reached,
/// by at most its amount, while its bones keep their pose.
#[test]
fn a_billowing_mesh_churns_with_time_and_keeps_its_pose() {
    let keyed = styk_eval::prepare(open("mesh-skinned"));
    let billowing = styk_eval::prepare(with_figures(open("mesh-skinned"), &|figure| {
        if let Some(mesh) = figure.mesh.as_mut() {
            let mesh = std::sync::Arc::make_mut(mesh);
            mesh.billow = Some((0..mesh.vertices).flat_map(|_| [3.0f32, 40.0, 2.0]).collect());
        }
    }));
    let skin = |prepared: &styk_eval::eval::Prepared, tick: u32| {
        let frame = prepared.evaluate(tick as f64);
        build(&prepared.doc, &frame).meshes.iter().flat_map(|m| m.positions.iter().copied()).collect::<Vec<f32>>()
    };
    for tick in [0, 5, 10] {
        let (still, churned) = (skin(&keyed, tick), skin(&billowing, tick));
        assert_eq!(still.len(), churned.len());
        assert_ne!(still, churned, "tick {tick} churns");
        let scale = keyed.evaluate(tick as f64).objects[0].scale.abs() as f32;
        assert!(still.iter().zip(&churned).all(|(a, b)| (a - b).abs() <= 3.0 * 3f32.sqrt() * scale + 1e-3), "by at most its amount at tick {tick}");
        assert_eq!(keyed.evaluate(tick as f64).objects[0].angles, billowing.evaluate(tick as f64).objects[0].angles, "the pose is as keyed");
    }
    assert_ne!(skin(&billowing, 5), skin(&billowing, 6), "it moves from one frame to the next");
    let again = styk_eval::prepare(with_figures(open("mesh-skinned"), &|figure| {
        if let Some(mesh) = figure.mesh.as_mut() {
            let mesh = std::sync::Arc::make_mut(mesh);
            mesh.billow = Some((0..mesh.vertices).flat_map(|_| [3.0f32, 40.0, 2.0]).collect());
        }
    }));
    assert_eq!(skin(&again, 10), skin(&billowing, 10), "the same at the same tick");
}

/// The skinned fixture made cloth, its first half pinned, billowing too when `billow`.
fn cloth_mesh(billow: bool) -> styk_eval::eval::Prepared {
    styk_eval::prepare(with_figures(open("mesh-skinned"), &|figure| {
        if let Some(mesh) = figure.mesh.as_mut() {
            let mesh = Arc::make_mut(mesh);
            let n = mesh.vertices;
            let text = format!(r#"{{"kind":1,"vertices":[{}],"pinned":[{}]}}"#, (0..n).map(|v| v.to_string()).collect::<Vec<_>>().join(","), (0..n).map(|v| if v < n / 2 { "1" } else { "0" }).collect::<Vec<_>>().join(","));
            let value = styk_doc::json::parse(text.as_bytes()).unwrap();
            mesh.cloth = styk_eval::cloth::ClothPlan::compile(&value, &mesh.positions, &mesh.indices, &mesh.bones, &|_| None).map(Arc::new);
            assert!(mesh.cloth.is_some());
            if billow {
                mesh.billow = Some((0..n).flat_map(|_| [3.0f32, 40.0, 2.0]).collect());
            }
        }
    }))
}

/// Cloth (StykNowdz, `cloth.rs`): the free part of a cloth mesh hangs and moves on its own while its pinned part follows
/// the skin, the same at the same tick however it is reached.
#[test]
fn a_cloth_mesh_hangs_from_its_pins_and_is_the_same_at_the_same_tick() {
    let clothed = || cloth_mesh(false);
    let (keyed, cloth) = (styk_eval::prepare(open("mesh-skinned")), clothed());
    let skin = |prepared: &styk_eval::eval::Prepared, tick: u32| {
        let frame = prepared.evaluate(tick as f64);
        build(&prepared.doc, &frame).meshes.iter().flat_map(|m| m.positions.iter().copied()).collect::<Vec<f32>>()
    };
    let first = skin(&cloth, 0);
    assert_eq!(first, skin(&keyed, 0), "the first frame: as its skin puts it");
    let (now, skinned) = (skin(&cloth, 12), skin(&keyed, 12));
    assert!(now.iter().all(|v| v.is_finite()));
    assert_ne!(now, skinned, "later the free part hangs on its own");
    let n = now.len() / 4;
    assert_eq!(now[..n], skinned[..n], "the pinned part follows its skin");
    assert_eq!(skin(&clothed(), 12), now, "the same at the same tick");
}

/// An aura that moves hair and cape (`surge.rs`): off, the document is drawn as without it; on, a cape set as cloth is the
/// effect's while it lasts and hangs on its own again after it.
#[test]
fn an_aura_takes_hold_of_a_cape_and_lets_go_of_it() {
    use styk_eval::vfx::generated::stage::{Clip, Stage};
    // The fixture's figure in cloth, its triangles named a cape, with an aura from tick 4 to 16.
    let caped = |on: &str| {
        let cloth = cloth_mesh(false);
        let mut document = with_figures((*cloth.doc).clone(), &|figure| {
            if let Some(mesh) = figure.mesh.as_mut() {
                let mesh = Arc::make_mut(mesh);
                mesh.parts = vec![styk_eval::surge::Part { name: "Cape".into(), start: 0, count: mesh.triangles as u32, outline: false }];
            }
        });
        let uid = cloth.evaluate(0.0).objects[0].uid;
        let clip = Clip::new(Some(uid), "aura").set("style", "8").set("startup", "1").set("hair", on).timed(4.0, Some(12.0));
        document.vfx_clips = Stage::new(60.0).clip(clip).prepare().doc.vfx_clips.clone();
        styk_eval::prepare(document)
    };
    let skin = |prepared: &styk_eval::eval::Prepared, tick: u32| build(&prepared.doc, &prepared.evaluate(f64::from(tick))).meshes.iter().flat_map(|m| m.positions.iter().copied()).collect::<Vec<f32>>();
    let (on, off, plain) = (caped("1"), caped("0"), cloth_mesh(false));
    for tick in [2, 10, 20] {
        assert_eq!(skin(&off, tick), skin(&plain, tick), "off, tick {tick}");
    }
    assert_eq!(skin(&on, 2), skin(&plain, 2), "before it");
    assert_ne!(skin(&on, 12), skin(&plain, 12), "while it lasts");
    assert_eq!(skin(&on, 12), skin(&caped("1"), 12), "the same however it is reached");
    assert_eq!(skin(&on, 38), skin(&plain, 38), "after it");
}

/// A cloth that billows too (a cloud of hair set as cloth): its free part hangs as the cloth puts it and churns about
/// there by at most the billow's amount, so neither setting turns the other off.
#[test]
fn a_billowing_cloth_hangs_and_churns() {
    let (cloth, both) = (cloth_mesh(false), cloth_mesh(true));
    let skin = |prepared: &styk_eval::eval::Prepared, tick: u32| {
        let frame = prepared.evaluate(tick as f64);
        build(&prepared.doc, &frame).meshes.iter().flat_map(|m| m.positions.iter().copied()).collect::<Vec<f32>>()
    };
    for tick in [8, 12] {
        let (hung, churned) = (skin(&cloth, tick), skin(&both, tick));
        assert_eq!(hung.len(), churned.len());
        let n = hung.len() / 4;
        assert_ne!(hung[n..], churned[n..], "tick {tick}: the hanging part churns");
        let scale = cloth.evaluate(tick as f64).objects[0].scale.abs() as f32;
        assert!(hung.iter().zip(&churned).all(|(a, b)| (a - b).abs() <= 3.0 * 3f32.sqrt() * scale + 1e-3), "about where it hangs at tick {tick}");
    }
}

/// StykNowdz, a follow in 3D (`styk_eval::follow`, docs/camera-motion.md): a follow clip on a 3D Nowdz model that stands
/// nearer than its layer (`_stykDepth`) moves the camera to where the model stands in 3D (the centre of the model seen
/// from the front, at its depth) and circles it there (`Camera::focus`), so that point stays at the centre of the view
/// however the camera swings and tilts.
#[test]
fn a_follow_keeps_a_3d_model_standing_off_the_stage_at_the_centre_however_the_camera_swings() {
    use styk_doc::{json, Obj};
    let source = json(&folder().join("mesh-instances.json"));
    for (swing, tilt) in [(0.0, 0.0), (40.0, 10.0), (120.0, -20.0), (200.0, 30.0)] {
        let mut tree = source.clone();
        let doc = tree.make_obj().unwrap();
        for figure in doc.get_mut("figure_types").unwrap().make_arr().unwrap() {
            let mut model = Obj::new();
            model.set("name", Value::Str("test".into()));
            figure.make_obj().unwrap().get_mut("_styk").unwrap().make_obj().unwrap().set("modelSource", Value::object(model));
        }
        let camera = json::parse(format!(r#"{{"is_default":false,"x":-60,"y":20,"scale":1,"angle_rad":0,"_stykSwing":{swing},"_stykTilt":{tilt}}}"#).as_bytes()).unwrap();
        for keyframe in doc.get_mut("keyframes").unwrap().make_arr().unwrap() {
            let keyframe = keyframe.make_obj().unwrap();
            keyframe.set("camera", camera.clone());
            keyframe.get_mut("objects").unwrap().make_arr().unwrap()[0].make_obj().unwrap().set("_stykDepth", Value::Num(-0.4));
        }
        let motion = r#"{"version":1,"clips":[{"id":"motion-00000000-0000-4000-8000-000000000009","type":"follow","start":0,"duration":8,"enabled":true,"targets":[{"uid":1,"weight":1}],"params":{"strength":1,"followX":1,"followY":1,"offsetX":0,"offsetY":0,"lag":0,"deadZone":0,"lookAhead":0,"zoomFit":0,"padding":0.2,"maxZoom":3,"fadeIn":0,"fadeOut":0}}]}"#;
        doc.get_mut("_styk").unwrap().make_obj().unwrap().set("cameraMotion", json::parse(motion.as_bytes()).unwrap());
        let prepared = styk_eval::prepare(styk_eval::from_value(&tree, "follow in 3D").unwrap());
        let frame = prepared.evaluate(2.0);
        let camera = frame.camera.expect("the followed camera");
        assert!(camera.focus > 0.0, "{swing} {tilt}: it circles a point nearer than the stage: {}", camera.focus);
        let parallax = frame.parallax.as_deref().expect("seen through the camera's orbit");
        // The model's centre seen from the front through the authored camera (as the follow measures it), stood at its
        // Distance (0.6: its layer is the stage) and depth.
        let mut front = frame.clone();
        front.camera = Some(styk_eval::doc::Camera { is_default: false, x: -60.0, y: 20.0, ..Default::default() });
        front.parallax = None;
        let scene = styk_eval::geometry::build_measured(&prepared.doc, &front);
        let slot = frame.objects.iter().position(|o| o.uid == 1).unwrap();
        let e = scene.objects[slot].extent.expect("its skin is measured");
        let (middle, d) = ([480.0, 270.0], 0.6);
        let at = [middle[0] + d * ((e[0] + e[2]) / 2.0 - middle[0]), middle[1] + d * ((e[1] + e[3]) / 2.0 - middle[1])];
        let reach = styk_eval::parallax::stage_distance(camera.lens, prepared.doc.canvas) * camera.scale;
        let c = parallax.push_centre;
        assert!((c[0] - at[0]).abs() < 1.0 && (c[1] - at[1]).abs() < 1.0, "{swing} {tilt}: the camera circles {c:?}, the model stands at {at:?}");
        assert!((camera.focus - (1.0 - d) * reach).abs() < 1e-6 * reach, "{swing} {tilt}: at its depth: {} for {}", camera.focus, (1.0 - d) * reach);
        // That point is at the centre of the view from wherever the camera swings to.
        let swung = styk_eval::parallax::Swing::of(&camera).unwrap_or_else(|| styk_eval::parallax::Swing::still(&camera));
        let (seen, _) = swung.seen_about([c[0], c[1], camera.focus], reach / camera.push(prepared.doc.canvas), [at[0], at[1], camera.focus]).unwrap();
        assert!((seen[0] - c[0]).abs() < 1.0 && (seen[1] - c[1]).abs() < 1.0, "{swing} {tilt}: it shows at {seen:?}");
    }
}

/// StykNowdz, the camera moved freely (docs/LAYOUT-VIEW.md, "Moving the camera freely"): a camera key's `_stykFocus`, the
/// depth of the point it looks at, is read and eases between keys as its other values do, and the camera then circles
/// that point.
#[test]
fn a_camera_keys_the_depth_of_the_point_it_looks_at_and_eases_it() {
    use styk_doc::json;
    let mut tree = json(&folder().join("mesh-instances.json"));
    let doc = tree.make_obj().unwrap();
    for (keyframe, focus) in doc.get_mut("keyframes").unwrap().make_arr().unwrap().iter_mut().zip([0.0, 400.0]) {
        let camera = json::parse(format!(r#"{{"is_default":false,"x":0,"y":0,"scale":1,"angle_rad":0,"_stykSwing":30,"_stykFocus":{focus}}}"#).as_bytes()).unwrap();
        keyframe.make_obj().unwrap().set("camera", camera);
    }
    let prepared = styk_eval::prepare(styk_eval::from_value(&tree, "focus keys").unwrap());
    let last = prepared.total_ticks as f64 - 1.0;
    let at = |tick: f64| prepared.evaluate(tick).camera.expect("a camera").focus;
    assert_eq!(at(0.0), 0.0);
    let (middle, end) = (at(2.0), at(last));
    assert!(middle > 0.0 && middle < 400.0, "eases between its keys: {middle}");
    assert!((end - 400.0).abs() < 1e-9 || end > middle, "toward the next key's: {end}");
    assert!(prepared.evaluate(2.0).parallax.is_some(), "seen through the camera circling it");
}

/// StykNowdz, the camera moved freely (docs/LAYOUT-VIEW.md, "Moving the camera freely"): from anywhere, past the stage and
/// past a 3D Nowdz model's own root too, each point of the model ahead of the camera shows where a pinhole camera standing
/// there shows it. A model whose root the camera has gone past was not drawn at all, so a world the camera flew through
/// disappeared; and the camera could not go past the stage looking the way the stage is seen from.
#[test]
fn the_camera_stands_anywhere_and_shows_what_is_ahead_of_it_of_a_model_whose_root_it_has_passed() {
    use styk_doc::{json, Obj};
    use styk_eval::parallax::{stage_distance, Swing};
    let source = json(&folder().join("mesh-instances.json"));
    let reach = stage_distance(50.0, [960, 540]);
    // Where the camera stands (y down, z toward the viewer from the stage), its Swing and Tilt, how far ahead the point it
    // circles is, the model's depth from its layer, and whether the camera has passed the model's root.
    let on_stage = |dolly: f64| ([480.0, 270.0, reach - dolly], 0.0, 0.0, reach - dolly);
    let shots = [
        (([700.0, 200.0, 1200.0], 20.0, -5.0, 900.0), 0.0, false),
        (([480.0, 270.0, -1000.0], 0.0, 0.0, 300.0), 0.0, true),
        (([900.0, 100.0, -600.0], 40.0, -10.0, 5.0), -0.4, true),
        (([-3000.0, 500.0, 200.0], -75.0, 12.0, 2500.0), 0.3, false),
        (([480.0, 270.0, -9000.0], 180.0, 0.0, 400.0), 0.0, false),
        (on_stage(reach * 0.9), -0.3, true),
    ];
    for ((eye, swing, tilt, away), depth, passed) in shots {
        let (yaw, pitch) = (f64::to_radians(swing), f64::to_radians(tilt));
        let back = [yaw.sin() * pitch.cos(), -pitch.sin(), yaw.cos() * pitch.cos()];
        let pivot: [f64; 3] = std::array::from_fn(|k| eye[k] - back[k] * away);
        let mut tree = source.clone();
        let doc = tree.make_obj().unwrap();
        for figure in doc.get_mut("figure_types").unwrap().make_arr().unwrap() {
            let mut model = Obj::new();
            model.set("name", Value::Str("test".into()));
            figure.make_obj().unwrap().get_mut("_styk").unwrap().make_obj().unwrap().set("modelSource", Value::object(model));
        }
        let camera = format!(
            r#"{{"is_default":false,"x":{},"y":{},"scale":1,"angle_rad":0,"_stykSwing":{swing},"_stykTilt":{tilt},"_stykDolly":{},"_stykFocus":{}}}"#,
            pivot[0] - 480.0, pivot[1] - 270.0, reach - pivot[2] - away, pivot[2]
        );
        for keyframe in doc.get_mut("keyframes").unwrap().make_arr().unwrap() {
            let keyframe = keyframe.make_obj().unwrap();
            keyframe.set("camera", json::parse(camera.as_bytes()).unwrap());
            keyframe.get_mut("objects").unwrap().make_arr().unwrap()[0].make_obj().unwrap().set("_stykDepth", Value::Num(depth));
        }
        let prepared = styk_eval::prepare(styk_eval::from_value(&tree, "free camera").unwrap());
        let frame = prepared.evaluate(0.0);
        let camera = frame.camera.expect("a camera");
        assert!((camera.stands(prepared.doc.canvas) - away).abs() < 1e-6, "{eye:?}: it stands where it was put");
        let parallax = frame.parallax.as_deref().expect("seen through the camera's orbit");
        let slot = 0;
        assert_eq!(parallax.lifts.get(slot).is_some_and(|&lift| lift != 0.0), passed, "{eye:?}: past the model's root");
        let seen = styk_eval::scene::SceneView::of(&prepared.doc, &frame).camera(&prepared.doc, &frame, slot).expect("the model is seen");
        let turn = camera.swung().unwrap_or_else(|| Swing::still(&camera));
        let (root, d) = (frame.objects[slot].root, 1.0 + depth);
        let place = [480.0 + (root[0] - 480.0) * d, 270.0 + (root[1] - 270.0) * d, -(d - 1.0) * reach];
        let mut ahead_of_it = 0;
        for i in 0..400u32 {
            // Points all round the root, thousands of units off, as a world's are.
            let q: [f64; 3] = std::array::from_fn(|k| f64::from((i * [7919, 6151, 4483][k]) % 9001) - 4500.0);
            let [u, v, z] = turn.turn(std::array::from_fn(|k| place[k] + d * q[k] - eye[k]));
            if -z < 0.02 * reach {
                continue;
            }
            ahead_of_it += 1;
            let want = [u * reach / -z, v * reach / -z];
            let turned = turn.turn(q);
            assert!(seen.divisor(turned[2]) > seen.nearest, "{eye:?}: a point {} ahead is not cut off", -z);
            let at = seen.project([root[0] + turned[0], root[1] + turned[1], turned[2]]);
            let k = parallax.push_scales[slot] / camera.view_scale(prepared.doc.canvas);
            let shown = [0, 1].map(|c| (at[c] + parallax.slots[slot][c] - parallax.push_centre[c]) * k);
            let off = (shown[0] - want[0]).hypot(shown[1] - want[1]);
            assert!(off < 1e-6 * (1.0 + want[0].hypot(want[1])), "{eye:?} {swing} {tilt}: a point shows at {shown:?}, not {want:?}");
        }
        assert!(ahead_of_it > 50, "{eye:?}: {ahead_of_it} points are ahead of the camera");
    }
}

/// StykNowdz, a camera that rides a path (docs/camera-motion.md, "Path"): its eye is at the path's first point as the clip
/// starts and at its last as it ends, it looks where the path goes or at the model it is told to look at (where that
/// stands, off its layer), and models show from there. What it looks at is cold until a worker has worked it out.
#[test]
fn a_camera_rides_its_path_looking_ahead_or_at_a_model() {
    use styk_doc::{json, Obj};
    use styk_eval::doc::Camera;
    use styk_eval::parallax::{stage_distance, Swing};
    let source = json(&folder().join("mesh-instances.json"));
    let points = [[100.0, 200.0, 1500.0], [500.0, 150.0, 1200.0], [1200.0, 260.0, 900.0]];
    let document = |targets: &str, fades: &str| {
        let mut tree = source.clone();
        let doc = tree.make_obj().unwrap();
        for figure in doc.get_mut("figure_types").unwrap().make_arr().unwrap() {
            let mut model = Obj::new();
            model.set("name", Value::Str("test".into()));
            figure.make_obj().unwrap().get_mut("_styk").unwrap().make_obj().unwrap().set("modelSource", Value::object(model));
        }
        for keyframe in doc.get_mut("keyframes").unwrap().make_arr().unwrap() {
            let keyframe = keyframe.make_obj().unwrap();
            keyframe.set("camera", json::parse(br#"{"is_default":false,"x":-60,"y":20,"scale":1,"angle_rad":0,"_stykSwing":30}"#).unwrap());
            keyframe.get_mut("objects").unwrap().make_arr().unwrap()[0].make_obj().unwrap().set("_stykDepth", Value::Num(-0.4));
        }
        let motion = format!(r#"{{"version":1,"clips":[{{"id":"motion-1","type":"path","start":0,"duration":8,"enabled":true,{targets}"points":[[100,200,1500],[500,150,1200],[1200,260,900]],"params":{{"ease":1,"lag":0,{fades}}}}}]}}"#);
        doc.get_mut("_styk").unwrap().make_obj().unwrap().set("cameraMotion", json::parse(motion.as_bytes()).unwrap());
        styk_eval::prepare(styk_eval::from_value(&tree, "a path").unwrap())
    };
    let canvas = document("", r#""fadeIn":0,"fadeOut":0"#).doc.canvas;
    let middle = [f64::from(canvas[0]) / 2.0, f64::from(canvas[1]) / 2.0];
    // Where a camera's eye is (world units, y down) and which way it looks, from what it circles.
    let stance = |c: &Camera| {
        let (yaw, pitch) = (c.swing.to_radians(), c.tilt.to_radians());
        let back = [yaw.sin() * pitch.cos(), -pitch.sin(), yaw.cos() * pitch.cos()];
        let pivot = [middle[0] + c.x, middle[1] + c.y, c.focus];
        let stands = c.stands(canvas);
        ([0, 1, 2].map(|i| pivot[i] + back[i] * stands), back.map(|v| -v))
    };
    let apart = |a: [f64; 3], b: [f64; 3]| (0..3).map(|i| (a[i] - b[i]).powi(2)).sum::<f64>().sqrt();

    let ahead = document("", r#""fadeIn":0,"fadeOut":0"#);
    for (tick, place) in [(0.0, points[0]), (7.0, points[2])] {
        let (eye, _) = stance(&ahead.evaluate(tick).camera.unwrap());
        assert!(apart(eye, place) < 0.01, "at frame {tick} it stands at {eye:?}");
    }
    let mut last = points[0];
    for tick in 1..8 {
        let frame = ahead.evaluate(f64::from(tick));
        let (eye, look) = stance(&frame.camera.unwrap());
        let went = [0, 1, 2].map(|i| eye[i] - last[i]);
        let along = (0..3).map(|i| look[i] * went[i]).sum::<f64>() / apart(eye, last);
        assert!(along > 0.97, "frame {tick}: it looks the way it goes: {along}");
        assert!(frame.parallax.is_some(), "and the scene is seen from there");
        last = eye;
    }

    let looking = document(r#""targets":[{"uid":1,"weight":1}],"#, r#""fadeIn":0,"fadeOut":0"#);
    // The outer None: a worker has yet to work out where the model is.
    let authored = looking.evaluate(0.0).camera.map(|_| Camera { is_default: false, x: -60.0, y: 20.0, swing: 30.0, ..Default::default() });
    let cold = document(r#""targets":[{"uid":1,"weight":1}],"#, r#""fadeIn":0,"fadeOut":0"#);
    assert!(cold.travel_ready(authored, 3.0).is_none(), "cold");
    let worked = cold.travel(authored, 3.0);
    assert_eq!(cold.travel_ready(authored, 3.0), Some(worked));
    for tick in 0..8 {
        let mut frame = looking.evaluate(f64::from(tick));
        let camera = frame.camera.unwrap();
        let (eye, look) = stance(&camera);
        // The model's middle, at its Distance (0.6) and in its own depth.
        frame.camera = None;
        frame.parallax = None;
        let mesh = styk_eval::layout::posed_mesh(&looking.doc, &frame, 1).expect("a model");
        let side = |i: usize| {
            let values = mesh.points.iter().skip(i).step_by(3).map(|&v| f64::from(v));
            (values.clone().fold(f64::INFINITY, f64::min) + values.fold(f64::NEG_INFINITY, f64::max)) / 2.0
        };
        let (d, reach) = (0.6, stage_distance(camera.lens, canvas) * camera.scale);
        let at = [middle[0] + d * (side(0) - middle[0]), middle[1] + d * (side(1) - middle[1]), (1.0 - d) * reach + d * side(2)];
        let far = apart(at, eye);
        let off = apart([0, 1, 2].map(|i| (at[i] - eye[i]) / far), look);
        assert!(off < 1e-6, "frame {tick}: it looks at the model: {off}");
        // It shows at the centre of the view.
        let pivot = [middle[0] + camera.x, middle[1] + camera.y, camera.focus];
        let (seen, _) = Swing::of(&camera).unwrap().seen_from(pivot, reach / camera.push(canvas), camera.stands(canvas), at).expect("it is ahead");
        assert!((seen[0] - pivot[0]).abs() < 0.01 && (seen[1] - pivot[1]).abs() < 0.01, "frame {tick}: {seen:?} for {pivot:?}");
    }

    // Gliding on, it starts from the camera its keys give and gets to the path.
    let gliding = document("", r#""fadeIn":4,"fadeOut":0"#);
    let camera = |tick: f64| gliding.evaluate(tick).camera.unwrap();
    assert_eq!((camera(0.0).x, camera(0.0).swing), (-60.0, 30.0));
    let (half, on) = (stance(&camera(2.0)).0, stance(&camera(5.0)).0);
    let there = stance(&ahead.evaluate(2.0).camera.unwrap()).0;
    assert!(apart(half, there) > 1.0 && apart(half, there) < apart(stance(&camera(0.0)).0, there), "on its way at frame 2");
    assert!(apart(on, stance(&ahead.evaluate(5.0).camera.unwrap()).0) < 1e-6, "on the path once it has");
}

/// StykNowdz: through a swung camera, a 3D figure's joints are shown where its skin is (`ObjectSpatial::seen`, what the interface
/// is sent): the skin's own points, taken there as a joint is, land on it, and the swing is undone by `back`.
#[test]
fn joints_seen_through_a_swung_camera_turn_with_the_skin() {
    use styk_eval::parallax::Swing;
    let swing = Swing::of(&styk_eval::doc::Camera { swing: 50.0, tilt: -25.0, angle: 0.3, ..Default::default() }).expect("swung");
    let v = [0.3, -1.2, 0.7];
    let near = |a: &[f64], b: &[f64], e: f64| a.iter().zip(b).all(|(a, b)| (a - b).abs() <= e);
    assert!(near(&swing.back(swing.turn(v)), &v, 1e-12));
    assert!(near(&styk_eval::rig::quat_rotate(swing.quaternion(), v), &swing.turn(v), 1e-12));
    let mut checked = 0;
    for name in ["mesh-skinned", "mesh-instances"] {
        let prepared = styk_eval::prepare(open(name));
        for tick in [0.0, 7.0] {
            let frame = prepared.evaluate(tick);
            let scene = styk_eval::geometry::build_turned(&prepared.doc, &frame, Some(swing));
            for item in scene.items.iter().filter(|item| item.kind == ItemKind::Mesh) {
                let object = &scene.objects[item.slot as usize];
                let (Some(mesh), Some(posed), Some(spatial)) = (scene.mesh_of(item), styk_eval::geometry::posed_mesh(&prepared.doc, &frame, item.slot as usize), object.spatial.as_ref()) else { continue };
                for (at, p) in posed.points.chunks_exact(3).enumerate() {
                    let seen = spatial.seen(object.root, [f64::from(p[0]), f64::from(p[1]), f64::from(p[2])]).expect("seen through a swung camera");
                    assert!(near(&seen, &[f64::from(mesh.positions[at * 2]), f64::from(mesh.positions[at * 2 + 1])], 2e-3), "{name} tick {tick} point {at}: {seen:?}");
                    checked += 1;
                }
                assert!(spatial.depths.iter().zip(&object.ends).filter(|(depth, _)| depth.raw.is_some()).any(|(depth, end)| !near(&spatial.seen(object.root, depth.raw.unwrap()).unwrap(), end, 1.0)), "{name}: the swing moves its joints");
            }
        }
    }
    assert!(checked > 20, "{checked} points");
}

/// StykNowdz, the motion paths of 3D figures (docs/MOTION-PATHS.md, "3D figures"): where the stage shows the joints of a 3D Nowdz model
/// through the scene camera, for the interface to draw a whole path there from where the joints are in the scene (src/motion-path-space.mjs).
/// `tests/fixtures/motion-path-space.json` holds both to it; `WRITE_FIXTURES=1` writes it again.
#[test]
fn a_models_joints_show_where_the_interface_draws_their_paths() {
    use styk_eval::doc::{Camera, LayerParallax, Layers};
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../tests/fixtures/motion-path-space.json");
    let rest = Camera { is_default: false, scale: 1.0, lens: 50.0, ..Default::default() };
    let layer = |x: f64, reference: [f64; 2]| Some(LayerParallax { x, y: x, reference });
    // `shot`: the stage shows the shot, each layer at its Distance; else the camera only turns the model and gives it perspective.
    let cases: Vec<(&str, Option<Camera>, Option<LayerParallax>, f64)> = vec![
        ("without the shot", Some(rest), None, 0.0),
        ("without the shot, off its layer", Some(Camera { x: 70.0, scale: 1.1, dolly: 120.0, ..rest }), layer(0.5, [30.0, 0.0]), 0.7),
        ("without the shot, swung", Some(Camera { x: 70.0, y: -30.0, swing: 50.0, tilt: 15.0, ..rest }), layer(0.5, [30.0, 0.0]), 0.7),
        ("moved and zoomed", Some(Camera { x: 60.0, y: -25.0, scale: 0.8, ..rest }), None, 0.0),
        ("on a far layer", Some(Camera { x: 60.0, y: -25.0, ..rest }), layer(0.5, [20.0, 10.0]), 0.0),
        ("nearer than its layer", Some(Camera { x: 40.0, ..rest }), layer(0.5, [0.0, 0.0]), -0.7),
        ("pushed in", Some(Camera { x: 30.0, y: 12.0, dolly: 250.0, lens: 35.0, ..rest }), layer(0.6, [0.0, 0.0]), 0.0),
        ("swung", Some(Camera { x: 20.0, swing: 50.0, tilt: 15.0, ..rest }), layer(0.8, [0.0, 0.0]), 0.3),
        ("swung behind, and turned", Some(Camera { y: 30.0, scale: 1.2, angle: 0.3, swing: 160.0, tilt: -20.0, dolly: 100.0, ..rest }), None, 0.0),
        ("about a point off the stage", Some(Camera { x: -20.0, swing: -35.0, tilt: 8.0, focus: 180.0, dolly: 60.0, ..rest }), None, 0.2),
    ];
    let mut out = String::from("{\"cases\":[");
    for (at, (name, camera, parallax, depth)) in cases.into_iter().enumerate() {
        let mut document = with_figures(open("mesh-skinned"), &|figure| if let Some(mesh) = figure.mesh.as_mut() { Arc::make_mut(mesh).scene = true; });
        document.layers = Some(Arc::new(Layers {
            order: vec!["far".into()], assignments: Default::default(), default_layer: "far".into(), hidden: Vec::new(), camera_visible: true, scene_visible: true,
            parallax: parallax.iter().map(|p| ("far".to_string(), *p)).collect(),
        }));
        let prepared = styk_eval::prepare(document);
        let mut frame = prepared.evaluate(3.0);
        Arc::make_mut(&mut frame.objects[0]).depth = depth;
        let shot = !name.starts_with("without");
        (frame.camera, frame.parallax) = (camera, camera.as_ref().filter(|_| shot).and_then(|camera| styk_eval::parallax::resolve(&prepared.doc, &frame, Some(camera))));
        let scene = build(&prepared.doc, &frame);
        let (object, figure) = (&scene.objects[0], scene.figure_for(0).unwrap());
        let spatial = object.spatial.as_ref().expect("3D bones");
        let placed = frame.parallax.as_deref().and_then(|parallax| parallax.placement(0));
        let mut points = Vec::new();
        for (i, segment) in figure.segments.iter().enumerate() {
            let (Some(Spatial::Bone { tip, .. }), Some(bone)) = (segment.rig.as_ref().and_then(|rig| rig.spatial.as_ref()), spatial.frames[i]) else { continue };
            let from = styk_eval::ik::spatial::spatial_world_vector(styk_eval::rig::spatial_point(&bone, *tip), spatial.figure_angle, spatial.mirror, false).map(|v| v * object.scale);
            let raw = spatial.depths[i].raw.expect("before perspective");
            assert!((0..2).all(|k| (raw[k] - object.root[k] - from[k]).abs() < 1e-6) && (raw[2] - from[2]).abs() < 1e-6, "{name}: {raw:?} from {from:?}");
            let shown = spatial.seen(object.root, raw).unwrap_or(object.ends[i]);
            let shown = placed.map_or(shown, |m| {
                let w = m[6] * shown[0] + m[7] * shown[1] + m[8];
                [(m[0] * shown[0] + m[1] * shown[1] + m[2]) / w, (m[3] * shown[0] + m[4] * shown[1] + m[5]) / w]
            });
            points.push(format!("{{\"from\":{from:?},\"root\":{:?},\"at\":{shown:?}}}", object.root));
        }
        assert!(points.len() > 1, "{name}: joints");
        let camera = camera.map_or("null".into(), |c| format!("[{:?},{:?},{:?},{:?},{:?},{:?},{:?},{:?},{:?},{}]", c.x, c.y, c.scale, c.angle, c.dolly, c.lens, c.swing, c.tilt, c.focus, u8::from(shot)));
        let parallax = parallax.map_or("null".into(), |p| format!("{{\"enabled\":true,\"x\":{:?},\"reference\":{{\"x\":{:?},\"y\":{:?}}}}}", p.x, p.reference[0], p.reference[1]));
        out += &format!("{}{{\"name\":{name:?},\"canvas\":{:?},\"camera\":{camera},\"parallax\":{parallax},\"depth\":{depth:?},\"points\":[{}]}}", if at > 0 { ",\n" } else { "\n" }, prepared.doc.canvas, points.join(","));
    }
    out += "\n]}\n";
    if std::env::var_os("WRITE_FIXTURES").is_some() {
        std::fs::write(&path, &out).unwrap();
    }
    let (made, held) = (styk_doc::json::parse(out.as_bytes()).unwrap(), json(&path));
    let numbers = |value: &Value, key: &str| value.get(key).and_then(Value::numbers).unwrap();
    for (a, b) in made.get("cases").unwrap().elements().unwrap().iter().zip(held.get("cases").unwrap().elements().unwrap().iter()) {
        for (p, q) in a.get("points").unwrap().elements().unwrap().iter().zip(b.get("points").unwrap().elements().unwrap().iter()) {
            for key in ["from", "root", "at"] {
                assert!(numbers(&p, key).iter().zip(&numbers(&q, key)).all(|(x, y)| (x - y).abs() < 1e-3), "{:?}: {key}", a.get("name"));
            }
        }
    }
}
