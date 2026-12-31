//! Fire (docs/engine/vfx.md, "Fire"): on a part, over a figure, as its hair and out of its mouth; how it follows what
//! burns, and what of the figure it turns.

use std::sync::Arc;

use styk_eval::doc::{Document, Figure as Rig};
use styk_eval::drawlist::{encode_with, DrawList, Overrides, F_DEPTH, F_TEXTURE, K_COMPOSITE, K_FLAME, K_TRI};
use styk_eval::eval::Prepared;
use styk_eval::surge::Part;
use styk_eval::vfx::generated::fire::FireSheet;
use styk_eval::vfx::generated::layers::Placement;
use styk_eval::vfx::generated::stage::{joint, pose, Clip, Figure, Motion, Stage, HAND, HIP};
use styk_eval::vfx::generated::{self, Batch, Evaluate};

use super::generators::batch_at;

fn fire(style: &str) -> Clip {
    Clip::new(Some(1), "fire").set("style", style)
}

fn stage(clip: Clip) -> Prepared {
    Stage::new(120.0).clip(clip).prepare()
}

/// The fires of a batch, each with where it is placed.
fn fires(batch: &Batch) -> Vec<(Placement, Arc<FireSheet>)> {
    batch.draws.iter().filter_map(|d| Some((d.placement, d.fire.clone()?))).collect()
}

fn points(sheet: &FireSheet) -> Vec<[f64; 2]> {
    sheet.strokes.iter().flat_map(|s| [[s.line[0], s.line[1]], [s.line[2], s.line[3]]]).collect()
}

fn list(prepared: &Prepared, tick: f64) -> DrawList {
    let frame = prepared.evaluate(tick);
    let scene = styk_eval::geometry::build(&prepared.doc, &frame);
    let assets = styk_eval::assets::Assets::build(&prepared.doc);
    let batch = generated::build(prepared, &frame, &scene, Some(tick), Some(&Evaluate), 1.0);
    encode_with(&prepared.doc, &assets, &scene, &Overrides { generators: batch.as_ref(), ..Default::default() })
}

/// On a hand it burns at the hand; over a figure behind it, with licks before it; and it is the same however the frame is
/// reached.
#[test]
fn it_burns_on_a_part_or_all_over() {
    let hand = joint(HIP, &pose(HIP, 0.0, 0.0).1, HAND);
    let prepared = stage(fire("0").on_node(Some(HAND)));
    let one = fires(&batch_at(&prepared, 60.0).unwrap());
    assert_eq!(one.iter().map(|f| f.0).collect::<Vec<_>>(), [Placement::Front]);
    let all = points(&one[0].1);
    assert!(all.len() > 40 && all.iter().all(|p| (p[0] - hand[0]).abs() < 60.0 && p[1] < hand[1] + 25.0 && p[1] > hand[1] - 110.0), "about the hand, and up from it");
    let _ = batch_at(&prepared, 20.0);
    assert_eq!(fires(&batch_at(&prepared, 60.0).unwrap()), one);
    let body = fires(&batch_at(&stage(fire("0")), 60.0).unwrap());
    assert_eq!(body.iter().map(|f| f.0).collect::<Vec<_>>(), [Placement::Behind, Placement::Front]);
    let top = |sheet: &FireSheet| HIP[1] - points(sheet).iter().map(|p| p[1]).fold(f64::MAX, f64::min);
    assert!(top(&body[0].1) > 110.0, "over the head: {}", top(&body[0].1));
}

/// The fire of a hand streams back along the way it came.
#[test]
fn it_streams_behind_what_moves() {
    // How far it reaches to the left and to the right of what burns.
    let sides = |motion: Motion| {
        let mut stage = Stage::new(60.0).clip(fire("0").on_node(Some(9)).set("pieces", "0"));
        stage.figures = vec![Figure { uid: 1, hip: HIP, motion }];
        let batch = batch_at(&stage.prepare(), 40.0).unwrap();
        let all: Vec<f64> = points(&fires(&batch)[0].1).iter().map(|p| p[0] - batch.draws[0].point[0]).collect();
        [-all.iter().copied().fold(f64::MAX, f64::min), all.iter().copied().fold(f64::MIN, f64::max)]
    };
    let (still, run) = (sides(Motion::Still), sides(Motion::Run));
    assert!(run[0] > 1.5 * still[0] && run[0] > 2.0 * run[1], "standing it reaches {still:?} to its sides, running {run:?}");
}

/// Its size is the size of its flames, on every style; its reach how far it trails; no ink and no torn pieces when so set.
#[test]
fn its_settings_do_what_they_say() {
    let extent = |clip: Clip| {
        let sheets = fires(&batch_at(&stage(clip), 60.0).unwrap());
        let all: Vec<[f64; 2]> = sheets.iter().flat_map(|s| points(&s.1)).collect();
        let range = |k: usize| all.iter().map(|p| p[k]).fold(f64::MIN, f64::max) - all.iter().map(|p| p[k]).fold(f64::MAX, f64::min);
        range(0) + range(1)
    };
    for style in ["0", "1", "2"] {
        assert!(extent(fire(style).set("size", "2").set("pieces", "0")) > 1.1 * extent(fire(style).set("size", "0.5").set("pieces", "0")), "style {style}");
    }
    assert!(extent(fire("2").set("length", "2").set("pieces", "0")) > 1.5 * extent(fire("2").set("pieces", "0")));
    let strokes = |pieces: &str| fires(&batch_at(&stage(fire("0").on_node(Some(HAND)).set("pieces", pieces)), 60.0).unwrap())[0].1.strokes.len();
    assert!(strokes("3") > strokes("0"));
}

/// A breath leaves the head the way it is told, reaches out as it goes on, and is over once its clip is.
#[test]
fn a_breath_flies_out_of_the_mouth() {
    let breath = |direction: &str| fire("2").set("direction", direction).set("pieces", "0").timed(10.0, Some(40.0));
    let reach = |clip: Clip, tick: f64| batch_at(&stage(clip), tick).map_or(Vec::new(), |b| fires(&b).iter().flat_map(|s| points(&s.1)).map(|p| [p[0] - HIP[0], p[1] - HIP[1]]).collect());
    let far = |all: &[[f64; 2]]| all.iter().map(|p| p[0]).fold(0.0, f64::max);
    let (early, full) = (reach(breath("0"), 14.0), reach(breath("0"), 36.0));
    assert!(far(&early) > 40.0 && far(&full) > 2.0 * far(&early), "{} then {}", far(&early), far(&full));
    assert!(full.iter().all(|p| p[0] > -20.0), "out ahead of it");
    assert!(reach(breath("90"), 36.0).iter().map(|p| p[1]).fold(0.0, f64::min) < -300.0, "straight up");
    assert!(reach(breath("0"), 90.0).is_empty(), "over");
}

/// It catches when its clip starts and dies down after it; one that runs from the start of the animation is there at once.
#[test]
fn it_catches_and_dies_down() {
    let count = |clip: Clip, tick: f64| batch_at(&stage(clip.on_node(Some(HAND))), tick).map_or(0, |b| fires(&b).iter().map(|f| f.1.strokes.len()).sum::<usize>());
    let timed = || fire("0").set("pieces", "0").timed(20.0, Some(40.0));
    assert!(count(timed(), 21.0) < count(timed(), 50.0) / 2);
    assert_eq!(count(timed(), 100.0), 0);
    assert!(count(fire("0").set("pieces", "0"), 0.0) > count(timed(), 50.0) / 2, "already burning");
}

/// The fixture's figure with its first quarter of triangles named hair, burning.
fn haired(sets: &[(&str, &str)]) -> Prepared {
    let base = super::spatial::open("mesh-skinned");
    let uid = styk_eval::prepare(super::spatial::open("mesh-skinned")).evaluate(0.0).objects[0].uid;
    let mut document: Document = super::spatial::with_figures(base, &|figure: &mut Rig| {
        if let Some(mesh) = figure.mesh.as_mut() {
            let mesh = Arc::make_mut(mesh);
            let cut = mesh.triangles as u32 / 4;
            mesh.parts = vec![Part { name: "Hair".into(), start: 0, count: cut, outline: false }, Part { name: "Body".into(), start: cut, count: mesh.triangles as u32 - cut, outline: false }];
        }
    });
    let clip = sets.iter().fold(Clip::new(Some(uid), "fire").set("style", "1"), |clip, (name, value)| clip.set(name, value));
    document.vfx_clips = Stage::new(60.0).clip(clip).prepare().doc.vfx_clips.clone();
    styk_eval::prepare(document)
}

/// The hair of a 3D model burns in its own shape, and what is not hair is drawn once more over the fire, the hair's faces
/// there only hiding what is behind them.
#[test]
fn hair_burns_and_the_face_stays_clear() {
    let prepared = haired(&[]);
    let batch = batch_at(&prepared, 10.0).unwrap();
    let front = fires(&batch).into_iter().find(|f| f.0 == Placement::Front).expect("fire before the figure").1;
    assert!(front.strokes.len() > 20);
    let drawn = list(&prepared, 10.0);
    let faces = |group: u32| drawn.prims.iter().filter(|p| p.group == group && p.kind & 255 == K_TRI && p.kind & F_DEPTH != 0).collect::<Vec<_>>();
    // In the order of the frame: the model, its fire, and the model again.
    let mut order = Vec::new();
    for p in drawn.prims.iter().filter(|p| p.group == 0) {
        if p.kind & 255 == K_COMPOSITE {
            order.push(Some(faces(p.b[0].to_bits())));
        } else if p.kind & 255 == K_FLAME && !matches!(order.last(), Some(None)) {
            order.push(None);
        }
    }
    let models: Vec<_> = order.iter().flatten().collect();
    assert_eq!(models.len(), 2, "the model, and again over the fire");
    assert!(order.last().unwrap().is_some() && order[order.len() - 2].is_none(), "right after it");
    assert_eq!(models[0].len(), models[1].len());
    let hidden = models[1].iter().filter(|p| p.color >> 24 == 0 && p.kind & F_TEXTURE == 0).count();
    assert!(hidden > 0 && hidden < models[1].len(), "{hidden} of {} faces are hair", models[1].len());
    assert!(models[0].iter().all(|p| p.color >> 24 == 255));
    // The hair itself is the fire's dark colour under it, not its own.
    let plain = list(&haired(&[("hairPart", "1")]), 10.0);
    let first = plain.prims.iter().filter(|p| p.kind & 255 == K_TRI && p.kind & F_DEPTH != 0).collect::<Vec<_>>();
    let turned = models[0].iter().zip(&first).filter(|(a, b)| a.color & 255 > 180 && a.color != b.color).count();
    assert!(turned >= hidden, "{turned} of {hidden} faces of hair burn");
    // No hair chosen, nothing burns.
    assert!(batch_at(&haired(&[("hairPart", "1")]), 10.0).is_none_or(|b| fires(&b).iter().all(|f| f.1.strokes.is_empty())));
}

/// Its colour on the figure, its eyes and the hair colour of its face come and go with it.
#[test]
fn it_turns_the_eyes_while_it_burns() {
    let clip = |sets: &[(&str, &str)]| sets.iter().fold(fire("1").timed(20.0, Some(40.0)), |clip, (name, value)| clip.set(name, value));
    let batch = |sets: &[(&str, &str)], tick: f64| batch_at(&stage(clip(sets)), tick);
    let on = batch(&[("eyes", "0.8"), ("eyeColor", "0x0000ff"), ("tint", "0.5")], 45.0).unwrap();
    let dye = on.dyes[0];
    assert!((dye.eyes.1 - 0.8).abs() < 1e-6 && dye.eyes.0 == [0.0, 0.0, 1.0] && (dye.hair.1 - 1.0).abs() < 1e-6);
    assert!(on.tints[0].amount > 0.35);
    let early = batch(&[("eyes", "0.8")], 22.0).unwrap().dyes[0];
    assert!(early.eyes.1 < 0.5 && early.hair.1 < 0.6, "it catches: {early:?}");
    assert!(batch(&[], 45.0).unwrap().dyes[0].eyes.1 == 0.0);
}

/// The turn of a colour (styk-draw `dye`): green hair painted on a face takes the fire's colour, skin and marks keep theirs;
/// a pupil turns whatever its colour, black lines and whites do not.
#[test]
fn a_dye_turns_only_what_it_is_meant_to() {
    use styk_draw::dye;
    let near = |a: [f32; 3], b: [f32; 3]| a.iter().zip(b).all(|(a, b)| (a - b).abs() < 0.03);
    let (orange, red) = ([1.0, 0.54, 0.06, 5.0], [1.0, 0.11, 0.13, 5.0]);
    let key = [0.42, 0.83, 0.61, 0.0];
    assert!(near(dye([0.42, 0.83, 0.61], orange, key), [1.0, 0.54, 0.06]));
    assert!(near(dye([0.21, 0.415, 0.305], orange, key), [0.5, 0.27, 0.03]), "in the shade it stays in the shade");
    for kept in [[0.72, 0.52, 0.41], [0.5, 0.1, 0.45], [0.02, 0.02, 0.02], [1.0, 1.0, 1.0]] {
        assert_eq!(dye(kept, orange, key), kept, "{kept:?}");
    }
    let (pupil, eye) = ([0.0, 0.0, 0.0, 1.0], [0.0, 0.0, 0.0, 2.0]);
    assert!(near(dye([0.1, 0.7, 0.2], red, pupil), [0.7, 0.077, 0.091]));
    assert!(near(dye([0.6, 0.4, 0.1], red, pupil), [0.6, 0.066, 0.078]), "a brown one too");
    assert_eq!(dye([0.72, 0.52, 0.41], red, eye), [0.72, 0.52, 0.41], "an eyelid is no iris");
    assert_eq!(dye([0.1, 0.7, 0.2], [1.0, 0.1, 0.1, 4.0], pupil), [0.1, 0.7, 0.2], "none of it at 0");
}
