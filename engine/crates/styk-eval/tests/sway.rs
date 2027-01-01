//! Swaying bones (StykNowdz, src/sway.rs): a bone marked `_stykSway` lags behind what carries it and swings back, on
//! top of its keyed pose, the same whichever order its frames are asked for.

use styk_doc::json;

/// An arm of two joints, the lower one swaying when `sway` is given, keyed still, then swung a radian over `swing`
/// ticks and held.
fn document(sway: Option<&str>, swing: u32) -> styk_eval::eval::Prepared { arm(sway, &[(0.0, 6), (0.0, swing), (1.0, 90)], false, "") }

/// The keys of [`document`]'s arm swung over 6 ticks.
const SWING: &[(f64, u32)] = &[(0.0, 6), (0.0, 6), (1.0, 90)];

/// The arm of [`document`] keyed at `keys` (angle, duration), its keys marked baked when `baked`, with `extra` added to
/// the document (its wind).
fn arm(sway: Option<&str>, keys: &[(f64, u32)], baked: bool, extra: &str) -> styk_eval::eval::Prepared {
    arm_keyed(sway, &keys.iter().map(|&(a, d)| (a, d, "")).collect::<Vec<_>>(), baked, extra)
}

/// [`arm`] with more fields on each key (a Scene key's wind).
fn arm_keyed(sway: Option<&str>, keys: &[(f64, u32, &str)], baked: bool, extra: &str) -> styk_eval::eval::Prepared {
    let marked = sway.map_or(String::new(), |s| format!(r#","_stykSway":"{s}""#));
    let figure = format!(r#"{{"figure_type_id":1,"name":"arm","segments":[{{"segment_id":1,"parent_id":0,"length":40,"angle_rad":0,"thickness":8,"primitive_code":0,"color_rgb":[0,0,0]}},{{"segment_id":2,"parent_id":1,"length":30,"angle_rad":0,"thickness":6,"primitive_code":0,"color_rgb":[0,0,0]{marked}}}]}}"#);
    let key = |angle: f64, duration: u32, more: &str| format!(r#"{{"duration_raw":{duration},"objects":[{{"unique_id":7,"figure_type_id":1,"root_x":100,"root_y":100,"scale":1,"angles":[{angle},{angle}]{}}}]{more}}}"#, if baked { r#","_stykSwayBaked":true"# } else { "" });
    let text = format!(r#"{{"version":5,"canvas_width":320,"canvas_height":200,"fps":24,"figure_types":[{figure}],"keyframes":[{}],"backgrounds":[]{extra}}}"#, keys.iter().map(|&(a, d, more)| key(a, d, more)).collect::<Vec<_>>().join(","));
    let doc = styk_eval::from_value(&json::parse(text.as_bytes()).unwrap(), "sway").unwrap();
    styk_eval::prepare(doc)
}

fn angles(prepared: &styk_eval::eval::Prepared, tick: u32) -> (f64, f64) {
    let frame = prepared.evaluate(tick as f64);
    let angles = &frame.objects[0].angles;
    (angles[0], angles[1])
}

#[test]
fn a_swaying_bone_lags_swings_past_and_settles_while_its_parent_is_posed_as_keyed() {
    let (still, swaying) = (document(None, 6), document(Some("soft"), 6));
    let ticks = 6 + 6 + 80;
    let plain: Vec<(f64, f64)> = (0..ticks).map(|t| angles(&still, t)).collect();
    let swayed: Vec<(f64, f64)> = (0..ticks).map(|t| angles(&swaying, t)).collect();
    for t in 0..ticks as usize {
        assert_eq!(plain[t].0, swayed[t].0, "the parent is as keyed on tick {t}");
        assert_eq!(plain[t].0, plain[t].1, "without sway the lower joint holds the parent's angle");
    }
    // Before anything moves, nothing sways.
    assert!((0..6).all(|t| swayed[t].1 == plain[t].1));
    let sway: Vec<f64> = (0..ticks as usize).map(|t| swayed[t].1 - plain[t].1).collect();
    assert!(sway[9] < 0.0, "while the arm swings up the lower joint lags behind: {}", sway[9]);
    assert!(sway[13..40].iter().any(|&s| s > 0.0), "once it stops it swings on past the pose");
    let peak = sway.iter().fold(0.0f64, |m, s| m.max(s.abs()));
    assert!(sway[ticks as usize - 1].abs() < peak * 0.1, "and settles");
}

#[test]
fn a_frame_sways_the_same_whatever_order_the_frames_are_asked_for() {
    let forward = document(Some("medium"), 8);
    let order: Vec<u32> = (0..60).collect();
    let in_order: Vec<(f64, f64)> = order.iter().map(|&t| angles(&forward, t)).collect();
    let fresh = document(Some("medium"), 8);
    for &t in order.iter().rev() {
        assert_eq!(angles(&fresh, t), in_order[t as usize], "tick {t} asked last to first");
    }
}

#[test]
fn a_pose_with_its_sway_baked_gets_no_live_swing() {
    let (swaying, baked, still) = (document(Some("soft"), 6), arm(Some("soft"), SWING, true, ""), document(None, 6));
    let mut swung = false;
    for tick in 0..40 {
        assert_eq!(angles(&baked, tick), angles(&still, tick), "tick {tick} is as keyed");
        swung |= angles(&swaying, tick) != angles(&still, tick);
    }
    assert!(swung, "the same arm unbaked swings");
}

/// The scene's wind (src/wind.rs) still blows a pose whose sway was baked: its swaying bone bends with the wind as a still
/// figure's would, its moves are not swung again, and the rest of it stays as keyed.
#[test]
fn the_wind_still_blows_a_baked_pose() {
    let wind = r#","_stykWind":{"strength":20,"angle":90}"#;
    let (baked, blown, live) = (arm(Some("soft"), SWING, true, ""), arm(Some("soft"), SWING, true, wind), arm(Some("soft"), SWING, false, wind));
    for tick in 1..6 {
        assert_eq!(angles(&blown, tick), angles(&live, tick), "standing still, tick {tick} blows as if live");
    }
    for tick in 0..40 {
        let (keyed, now) = (angles(&baked, tick), angles(&blown, tick));
        assert_eq!(keyed.0, now.0, "the parent is as keyed on tick {tick}");
        if tick >= 3 {
            assert!(now.1 - keyed.1 > 0.01, "the wind down the stage bends the lower joint on tick {tick}: {}", now.1 - keyed.1);
        }
    }
    // The arm swings up over ticks 6–12: baked, that swing is in its keys, so once it holds its pose the wind bends it
    // just as it bends an arm that always stood there.
    let stood = arm(Some("soft"), &[(1.0, 102)], true, wind);
    for tick in 12..40 {
        assert_eq!(angles(&blown, tick), angles(&stood, tick), "the move is not swung twice on tick {tick}");
    }
}

/// A key's wind (StykNowdz `_stykWind` on a pose, keyed on the Scene track) blows from that key until the next; a still
/// key stills it, and a key that sets none leaves the document's.
#[test]
fn a_key_sets_the_wind_until_the_next() {
    let keys: &[(f64, u32, &str)] = &[(0.0, 10, ""), (0.0, 10, r#","_stykWind":{"strength":20,"angle":90}"#), (0.0, 10, r#","_stykWind":{"strength":0}"#), (0.0, 40, "")];
    let strength = |prepared: &styk_eval::eval::Prepared, tick: f64| prepared.wind_on(tick).map(|w| w.strength);
    let keyed = arm_keyed(Some("soft"), keys, false, "");
    assert_eq!([5.0, 15.0, 25.0, 35.0].map(|t| strength(&keyed, t)), [None, Some(20.0), None, None]);
    let breezy = arm_keyed(Some("soft"), keys, false, r#","_stykWind":{"strength":5,"angle":0}"#);
    assert_eq!([5.0, 15.0, 25.0, 35.0].map(|t| strength(&breezy, t)), [Some(5.0), Some(20.0), None, Some(5.0)]);
    // The arm stands still: only the wind bends its lower joint, while its key blows.
    let still = arm_keyed(None, keys, false, "");
    let bend = |tick: u32| angles(&keyed, tick).1 - angles(&still, tick).1;
    assert!(bend(9).abs() < 1e-9, "no wind before its key: {}", bend(9));
    assert!(bend(19) > 0.01, "blown down the stage on its key: {}", bend(19));
}

/// A wind from a spot (`_stykWind` `x`, `y`, `reach`) blows the arm only when it stands ahead of it and within reach.
#[test]
fn a_wind_from_a_spot_reaches_only_so_far() {
    let blowing = |spot: &str| arm(Some("soft"), SWING, false, &format!(r#","_stykWind":{{"strength":20,"angle":90{spot}}}"#));
    let still = document(Some("soft"), 6);
    let bend = |prepared: &styk_eval::eval::Prepared| angles(prepared, 4).1 - angles(&still, 4).1;
    // The arm's root is at (100, 100); the wind blows down the stage.
    let (everywhere, near, far, behind) = (blowing(""), blowing(r#","x":100,"y":60,"reach":200"#), blowing(r#","x":100,"y":60,"reach":30"#), blowing(r#","x":100,"y":200,"reach":200"#));
    assert!(bend(&everywhere) > 0.01);
    assert!(bend(&near) > 0.01 && bend(&near) < bend(&everywhere), "near the fan, a little less: {} {}", bend(&near), bend(&everywhere));
    assert_eq!(bend(&far), 0.0, "out of its reach");
    assert_eq!(bend(&behind), 0.0, "behind it");
    assert_eq!(near.air(4.0, [100.0, 100.0]), near.air(4.0, [100.0, 100.0]));
    assert_eq!(far.air(4.0, [100.0, 100.0]), [0.0, 0.0]);
}

/// Slow motion (`styk_eval::slow`) shows moments between two ticks: what sways is on its way there, as its keys are.
#[test]
fn between_two_ticks_a_swaying_bone_is_on_its_way_from_one_to_the_next() {
    let arm = document(Some("medium"), 6);
    for tick in [7u32, 12, 15, 20] {
        let (from, to) = (arm.evaluate(tick as f64).objects[0].angles[1], arm.evaluate(tick as f64 + 1.0).objects[0].angles[1]);
        assert!((from - to).abs() > 1e-4, "it swings on tick {tick}");
        let mut last = from;
        for part in 1..8 {
            let shown = arm.evaluate(tick as f64 + part as f64 / 8.0).objects[0].angles[1];
            assert!((shown - last).signum() == (to - from).signum() && (shown - last).abs() < 0.3 * (to - from).abs(), "tick {tick} and {part} eighths: {last} to {shown} of {from} to {to}");
            last = shown;
        }
    }
}

#[test]
fn under_slow_motion_the_pose_between_two_keys_a_tick_apart_is_on_its_way_too() {
    let keys = [(0.0, 1), (1.0, 1), (0.5, 1), (0.5, 1)];
    let slow = r#","_styk":{"cameraMotion":{"version":1,"clips":[{"id":"a","type":"slowmo","start":0,"duration":4,"enabled":true,"params":{"speed":0.25,"ease":0}}]}}"#;
    let (slowed, held) = (arm(None, &keys, false, slow), arm(None, &keys, false, ""));
    let angle = |arm: &styk_eval::eval::Prepared, tick: f64| arm.evaluate(tick).objects[0].angles[0];
    for tick in [0.0, 1.0, 2.0, 3.0] {
        assert_eq!(angle(&slowed, tick), angle(&held, tick));
    }
    assert!((angle(&slowed, 0.5) - 0.5).abs() < 1e-9 && (angle(&slowed, 1.25) - 0.875).abs() < 1e-9, "{} {}", angle(&slowed, 0.5), angle(&slowed, 1.25));
    assert_eq!(angle(&held, 0.5), 0.0, "without it a one-tick key holds");
}
