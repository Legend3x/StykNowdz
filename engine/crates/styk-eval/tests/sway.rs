//! Swaying bones (StykNowdz, src/sway.rs): a bone marked `_stykSway` lags behind what carries it and swings back, on
//! top of its keyed pose, the same whichever order its frames are asked for.

use styk_doc::json;

/// An arm of two joints, the lower one swaying when `sway` is given, keyed still, then swung a radian over `swing`
/// ticks and held.
fn document(sway: Option<&str>, swing: u32) -> styk_eval::eval::Prepared {
    let marked = sway.map_or(String::new(), |s| format!(r#","_stykSway":"{s}""#));
    let figure = format!(r#"{{"figure_type_id":1,"name":"arm","segments":[{{"segment_id":1,"parent_id":0,"length":40,"angle_rad":0,"thickness":8,"primitive_code":0,"color_rgb":[0,0,0]}},{{"segment_id":2,"parent_id":1,"length":30,"angle_rad":0,"thickness":6,"primitive_code":0,"color_rgb":[0,0,0]{marked}}}]}}"#);
    let key = |angle: f64, duration: u32| format!(r#"{{"duration_raw":{duration},"objects":[{{"unique_id":7,"figure_type_id":1,"root_x":100,"root_y":100,"scale":1,"angles":[{angle},{angle}]}}]}}"#);
    let text = format!(r#"{{"version":5,"canvas_width":320,"canvas_height":200,"fps":24,"figure_types":[{figure}],"keyframes":[{},{},{}],"backgrounds":[]}}"#, key(0.0, 6), key(0.0, swing), key(1.0, 90));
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
    let swaying = document(Some("soft"), 6);
    let mut text = String::new();
    // The same arm with every key marked as baked: it is drawn exactly as keyed.
    let figure = r#"{"figure_type_id":1,"name":"arm","segments":[{"segment_id":1,"parent_id":0,"length":40,"angle_rad":0,"thickness":8,"primitive_code":0,"color_rgb":[0,0,0]},{"segment_id":2,"parent_id":1,"length":30,"angle_rad":0,"thickness":6,"primitive_code":0,"color_rgb":[0,0,0],"_stykSway":"soft"}]}"#;
    let key = |angle: f64, duration: u32| format!(r#"{{"duration_raw":{duration},"objects":[{{"unique_id":7,"figure_type_id":1,"root_x":100,"root_y":100,"scale":1,"angles":[{angle},{angle}],"_stykSwayBaked":true}}]}}"#);
    text.push_str(&format!(r#"{{"version":5,"canvas_width":320,"canvas_height":200,"fps":24,"figure_types":[{figure}],"keyframes":[{},{},{}],"backgrounds":[]}}"#, key(0.0, 6), key(0.0, 6), key(1.0, 90)));
    let baked = styk_eval::prepare(styk_eval::from_value(&json::parse(text.as_bytes()).unwrap(), "baked").unwrap());
    let still = document(None, 6);
    let mut swung = false;
    for tick in 0..40 {
        assert_eq!(angles(&baked, tick), angles(&still, tick), "tick {tick} is as keyed");
        swung |= angles(&swaying, tick) != angles(&still, tick);
    }
    assert!(swung, "the same arm unbaked swings");
}
