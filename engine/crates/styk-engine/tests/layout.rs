//! StykNowdz, Layout view (src/layout/): the pictures it draws the scene with. A layer's card is the artwork of the
//! layer as the fill's composite draws it, without 3D figures; a 3D figure is drawn alone, turned to the Layout view's
//! angle, or posed in 3D for Layout view to draw itself. Drawing them reads the document and changes nothing.

use std::path::Path;
use std::sync::OnceLock;
use std::time::Instant;

use styk_engine::{Budgets, Engine};

fn clock() -> f64 {
    static START: OnceLock<Instant> = OnceLock::new();
    START.get_or_init(Instant::now).elapsed().as_secs_f64() * 1000.0
}

/// Five 2D figures and generated effects, on one layer.
const FLAT: &str = "engine/crates/styk-eval/tests/fixtures/generators/explosions.json";
/// One 3D figure (uid 1) on the only layer, `layer-1`.
const SPATIAL: &str = "engine/crates/styk-eval/tests/fixtures/picking-bounds/spatial-perspective.json";

fn open(path: &str) -> Engine {
    let file = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..").join(path);
    let engine = Engine::new(clock, Budgets::for_device(None));
    engine.open(&std::fs::read(&file).unwrap(), "json", "test").unwrap();
    engine
}

fn list(list: &styk_eval::drawlist::DrawList) -> String {
    format!("{list:?}")
}

/// A picture with no object in it (it still has the list's background and frame entries): a layer nobody is on.
fn nothing(frames: &styk_engine::export::ExportFrames, tick: u32) -> String {
    list(&frames.layout_composite(tick, Some("no-such-layer"), None, [0.0, 0.0]))
}

#[test]
fn a_card_of_every_layer_without_3d_figures_is_the_fills_composite() {
    let engine = open(FLAT);
    let frames = engine.export_frames(0).unwrap();
    for tick in [0, 7, 20] {
        let composite = frames.composite(tick);
        assert!(!composite.prims.is_empty(), "tick {tick} draws something");
        assert_eq!(list(&frames.layout_composite(tick, None, None, [0.0, 0.0])), list(&composite), "tick {tick}");
    }
}

#[test]
fn a_card_shows_only_its_own_layer() {
    let engine = open(FLAT);
    let frames = engine.export_frames(0).unwrap();
    let layer = engine.generation().unwrap().prepared.doc.layers.as_ref().map(|layers| layers.default_layer.clone());
    if let Some(layer) = layer {
        assert_eq!(list(&frames.layout_composite(3, Some(&layer), None, [0.0, 0.0])), list(&frames.composite(3)), "everything is on the default layer");
    }
    assert_ne!(nothing(&frames, 3), list(&frames.composite(3)), "a layer with nothing on it draws none of the figures");
    assert_eq!(nothing(&frames, 3), list(&frames.layout_composite(3, None, Some(99), [0.0, 0.0])), "nor does a figure that is not there");
}

#[test]
fn a_3d_figure_stays_off_its_layers_card_and_is_drawn_alone_turned_to_the_layout_view() {
    let engine = open(SPATIAL);
    let frames = engine.export_frames(0).unwrap();
    assert_eq!(list(&frames.layout_composite(0, Some("layer-1"), None, [0.0, 0.0])), nothing(&frames, 0), "the only object is a 3D figure");
    let front = frames.layout_composite(0, None, Some(1), [0.0, 0.0]);
    assert_ne!(list(&front), nothing(&frames, 0));
    assert_eq!(list(&front), list(&frames.composite(0)), "unturned, it is drawn as the stage draws it");
    let side = frames.layout_composite(0, None, Some(1), [90.0, 0.0]);
    let above = frames.layout_composite(0, None, Some(1), [0.0, 60.0]);
    assert_ne!(list(&side), list(&front), "seen from the side it is turned");
    assert_ne!(list(&above), list(&front), "seen from above it is turned");
    assert_eq!(list(&frames.layout_composite(0, None, Some(99), [0.0, 0.0])), nothing(&frames, 0), "no such figure");
}

#[test]
fn drawing_layout_pictures_changes_nothing() {
    let engine = open(SPATIAL);
    let generation = engine.generation().unwrap();
    let frames = engine.export_frames(0).unwrap();
    let before = list(&frames.composite(1));
    for turn in [[45.0, 0.0], [180.0, 30.0], [-90.0, -80.0]] {
        frames.layout_composite(1, None, Some(1), turn);
        frames.layout_composite(1, Some("layer-1"), None, turn);
    }
    frames.layout_mesh(1, 1);
    assert_eq!(list(&frames.composite(1)), before, "the stage's drawing is as it was");
    assert_eq!(engine.generation().unwrap().revision, generation.revision, "the document is the same revision");
}

#[test]
fn a_3d_figure_is_posed_in_3d_for_layout_view_every_vertex_at_its_depth() {
    let engine = open(SPATIAL);
    let frames = engine.export_frames(0).unwrap();
    let mesh = frames.layout_mesh(0, 1).expect("the 3D figure is posed");
    // Its figure's mesh has 12 vertices and five colours, and no toon shading.
    assert_eq!(mesh.points.len(), 36, "every vertex of the mesh, front and back");
    assert!(mesh.points.iter().all(|v| v.is_finite()));
    assert!(mesh.lightness.is_empty(), "no toon shading, no lightness");
    assert_eq!(mesh.colors.len(), 5);
    assert_eq!((mesh.shadow_at, mesh.shadow_tint), (5, [1.0; 3]), "and no shadow colours");
    let depths: Vec<f32> = mesh.points.chunks(3).map(|p| p[2]).collect();
    assert!(depths.iter().any(|z| (z - depths[0]).abs() > 1e-3), "the points stand at their depths: {depths:?}");
    let packed = mesh.packed();
    assert!(mesh.parity == 1.0 || mesh.parity == -1.0, "its faces look one way round at the viewer: {}", mesh.parity);
    assert_eq!(packed.len(), 8 + 36 + 15);
    assert_eq!(&packed[..8], &[12.0, 0.0, 5.0, 5.0, 1.0, 1.0, 1.0, mesh.parity]);
    assert_eq!(&packed[8..44], &mesh.points[..]);
    assert_eq!(packed[44..47].iter().map(|&c| c as u8).collect::<Vec<_>>(), mesh.colors[0].to_vec());
    assert!(frames.layout_mesh(0, 99).is_none(), "no such figure");
    // Each tick's pose (the fixture moves between its keys).
    let last = frames.ticks() - 1;
    assert_ne!(frames.layout_mesh(last, 1).unwrap().points, mesh.points, "posed as the frame on show has it");
}
