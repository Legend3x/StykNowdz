//! Smears (docs/engine/vfx.md, "Smears"): what is fast enough for one, how it follows the figure, a teleport's going and
//! coming, and what the draw list makes of them.

use styk_eval::drawlist::{encode_with, layer_effects, DrawList, Overrides};
use styk_eval::eval::Prepared;
use styk_eval::vfx::generated::smear::{self, Sheet};
use styk_eval::vfx::generated::stage::{Clip, Figure, Motion, Stage, HAND, HIP};
use styk_eval::vfx::generated::{self, Batch, Evaluate};
use styk_eval::vfx::Kind;

use super::generators::batch_at;

fn smear(style: &str) -> Clip {
    Clip::new(Some(1), "smear").set("style", style)
}

fn moving(motion: Motion, ticks: f64, clip: Clip) -> Prepared {
    let mut stage = Stage::new(ticks).clip(clip);
    stage.figures = vec![Figure { uid: 1, hip: HIP, motion }];
    stage.prepare()
}

fn sheet(batch: &Batch) -> &Sheet {
    batch.smears[0].effect.params.motion().expect("a smear says how its figure moves")
}

fn list(prepared: &Prepared, tick: f64) -> DrawList {
    let frame = prepared.evaluate(tick);
    let scene = styk_eval::geometry::build(&prepared.doc, &frame);
    let assets = styk_eval::assets::Assets::build(&prepared.doc);
    let batch = generated::build(prepared, &frame, &scene, Some(tick), Some(&Evaluate), 1.0);
    encode_with(&prepared.doc, &assets, &scene, &Overrides { generators: batch.as_ref(), ..Default::default() })
}

fn smeared(list: &DrawList) -> usize {
    list.layers.iter().flat_map(layer_effects).filter(|e| e.kind() == Kind::Smear).count()
}

/// A figure that stands or walks is drawn as ever, one that runs is torn along its way, the same however the frame is reached.
#[test]
fn only_what_is_fast_smears() {
    for (motion, ticks) in [(Motion::Still, 24.0), (Motion::Walk, 96.0)] {
        let prepared = moving(motion, ticks, smear("0"));
        assert!(batch_at(&prepared, 10.0).is_none(), "{motion:?}: nothing to draw");
        assert_eq!(smeared(&list(&prepared, 10.0)), 0);
    }
    let prepared = moving(Motion::Run, 12.0, smear("0"));
    let batch = batch_at(&prepared, 6.0).unwrap();
    let body = sheet(&batch).movers[0];
    assert!(body.gate > 0.5 && body.slide[0] > 25.0 && body.slide[1].abs() < 15.0, "it runs to the right: {body:?}");
    assert!(sheet(&batch).bare, "too fast for an outline");
    let _ = batch_at(&prepared, 3.0);
    assert_eq!(batch_at(&prepared, 6.0).unwrap(), batch);
    assert_eq!(smeared(&list(&prepared, 6.0)), 1);
    // Asked of slower moves too, a walk smears; asked of faster ones only, a run does not.
    assert!(batch_at(&moving(Motion::Walk, 96.0, smear("0").set("threshold", "0.1")), 10.0).is_some());
    assert!(batch_at(&moving(Motion::Run, 24.0, smear("0")), 7.0).is_some());
    assert!(batch_at(&moving(Motion::Run, 24.0, smear("0").set("threshold", "3")), 7.0).is_none());
}

/// More of it reaches farther; on one arm only that arm is dragged.
#[test]
fn its_settings_do_what_they_say() {
    let reach = |amount: &str| sheet(&batch_at(&moving(Motion::Run, 12.0, smear("0").set("lines", "0").set("amount", amount)), 6.0).unwrap()).reach();
    assert!(reach("2") > 1.5 * reach("1") && reach("1") > 1.3 * reach("0.5"), "{} {} {}", reach("0.5"), reach("1"), reach("2"));
    assert!(batch_at(&moving(Motion::Run, 12.0, smear("0").set("amount", "0")), 6.0).is_none());
    let arms = batch_at(&moving(Motion::Arms, 12.0, smear("0").on_node(Some(HAND))), 2.0).unwrap();
    let movers = &sheet(&arms).movers;
    assert!(movers[0].gate == 0.0 && movers.len() == 2, "the forearm alone: {movers:?}");
    let all = batch_at(&moving(Motion::Arms, 12.0, smear("0")), 2.0).unwrap();
    assert!(sheet(&all).movers.len() == 3, "both arms: {:?}", sheet(&all).movers);
}

/// A bone that swings is dragged round what it swings about.
#[test]
fn a_swing_is_a_turn_about_its_joint() {
    let bone = [100.0f32, 100.0, 100.0, 180.0];
    let then = [100.0f32, 100.0, 180.0, 100.0];
    let still = [100.0f32, 0.0, 100.0, 90.0];
    let (now, one): (Vec<f32>, Vec<f32>) = ([still, bone].concat(), [still, then].concat());
    let past = smear::Past { seen: &now, now: &now, one: &one, two: &one };
    let movers = smear::motion(&past, 200.0, 1.0, |_| true);
    let limb = movers.iter().find(|m| m.radius > 0.0).expect("the bone that swung");
    assert!((limb.turn - std::f64::consts::FRAC_PI_2).abs() < 0.01, "a quarter turn: {limb:?}");
    assert!((limb.about[0] - 100.0).abs() < 1.0 && (limb.about[1] - 100.0).abs() < 1.0, "about the joint: {limb:?}");
}

/// A teleport is gone while its figure jumps, whole before and after; an afterimage stands where it was and then melts.
#[test]
fn a_teleport_goes_before_the_jump_and_comes_after_it() {
    let places: Vec<[f64; 2]> = (0..30).map(|t| if t < 12 { [0.0, 0.0] } else { [500.0, 0.0] }).collect();
    let jump = smear::jump(&places, 4.0, 200.0).expect("it jumps");
    assert_eq!(jump, (16.0, 16.0), "it is there from tick 16 on");
    assert_eq!(smear::jump(&places[..10], 4.0, 200.0), None);
    let clip = (5.0, 30.0);
    let step = |t: f64| smear::teleport(t, clip, jump, 1.0);
    assert!(step(5.0).0 < 0.1 && !step(5.0).1);
    assert_eq!((step(15.0), step(16.0)), ((7.0, false), (7.0, true)), "nothing of it as it jumps");
    assert!((6..16).all(|t| step(t as f64).0 >= step(t as f64 - 1.0).0), "it only goes");
    assert!((17..30).all(|t| step(t as f64).0 <= step(t as f64 - 1.0).0) && step(29.0).0 < 0.1, "and only comes");
    let image = |t: f64| smear::afterimage(t, clip, jump, 1.0).1;
    assert_eq!((image(15.0), image(16.0)), (None, Some(0.0)));
    assert!(image(20.0) == Some(0.0) && image(27.0).is_some_and(|gone| gone > 1.0) && image(30.0).is_none());
    // Keyed over a few ticks, none of the way between is seen.
    let slow: Vec<[f64; 2]> = (0..30).map(|t| [(f64::from(t) - 12.0).clamp(0.0, 4.0) * 125.0, 0.0]).collect();
    assert_eq!(smear::jump(&slow, 0.0, 200.0), Some((13.0, 16.0)));
}

/// The draw list draws an afterimage's figure twice, once where it was; the smear's places are measured from its drawing.
#[test]
fn the_draw_list_tears_the_figure_and_draws_its_image() {
    let prepared = moving(Motion::Run, 12.0, smear("0"));
    let list_ = list(&prepared, 6.0);
    let batch = batch_at(&prepared, 6.0).unwrap();
    let placed = list_.layers.iter().flat_map(layer_effects).find(|e| e.kind() == Kind::Smear).unwrap().params.motion().unwrap().clone();
    let (own, there) = (&sheet(&batch).movers[1], &placed.movers[1]);
    assert!((own.line[2] - own.line[0] - there.line[2] + there.line[0]).abs() < 1e-6 && there.line.iter().all(|v| (-1.0..400.0).contains(v)), "{there:?}");
    let image = moving(Motion::Run, 12.0, smear("6"));
    let last = (1..12).map(|t| batch_at(&image, f64::from(t))).rfind(|b| b.as_ref().is_some_and(|b| !b.echoes.is_empty())).flatten().expect("its image");
    assert_eq!(last.echoes[0].uid, 1);
    let tick = last.tick;
    assert!(list(&image, tick).prims.len() > list(&moving(Motion::Run, 12.0, smear("0").set("amount", "0")), tick).prims.len() * 3 / 2, "drawn twice");
}

/// A camera whipped across the scene drags the picture; one that drifts does not.
#[test]
fn only_a_fast_camera_whips() {
    let whip = |x: f64| smear::whip([x, 0.0], 720.0, 1.0, 1.0, 1);
    assert!(whip(10.0).is_none() && whip(-200.0).is_some());
    assert!(whip(200.0).unwrap().whip() > 1.5 * whip(60.0).unwrap().whip());
}
