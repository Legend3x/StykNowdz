//! Stick Nodes shapes made in Build (StykNowdz, docs/sticknodes-import.md): the Shape menu makes Triangle, Trapezoid,
//! Ellipse and Polygon; `setShapeOptions` and `setTrapezoidRounding` change them; each is one undo step; a curved line
//! keeps its curve between round and square caps; and a right-drag bends a trapezoid as it does a line. A trapezoid's
//! widths and rounded ends are each frame's own, and its widths tween between keys.
use styk_doc::Value;
use styk_edit::{EditError, Editor, Options, Selection};

/// The builder-styles recording's first project (layers and animated properties on, as the app has them), with its
/// figure's parts 0 and 1 round lines, 3 a square line and 4 a circle fill, all 6 wide. `prepare` edits it first.
fn editor_with(joint: i64, prepare: impl FnOnce(&mut Value)) -> Editor {
    let folder = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/edit");
    let reference = styk_doc::json::parse(&std::fs::read(folder.join("builder-styles-sheet.reference.json")).unwrap()).unwrap();
    let first = reference.get("steps").unwrap().item(0).unwrap();
    let mut report = styk_doc::json::parse(first.get("document").unwrap().as_str().unwrap().as_bytes()).unwrap();
    prepare(&mut report);
    let mut editor = Editor::new(report, Options { property_channels: true, layer_timeline: true, auto_key: false });
    let state = first.get("state").unwrap();
    let counter = |key| state.get(key).unwrap().as_f64().unwrap() as u64;
    editor.set_counters(counter("layerRevision"), counter("nextFrameIdentity"), counter("nextUid"));
    editor.set_view(0.0, 0, Selection { uid: Some(1), uids: vec![1], joint });
    editor
}
fn editor(joint: i64) -> Editor {
    editor_with(joint, |_| {})
}
fn segment(editor: &Editor, joint: usize) -> Value {
    editor.report().get("figure_types").unwrap().item(0).unwrap().get("segments").unwrap().item(joint).unwrap()
}
/// The part's `_sticknodes` shape as JSON, or "none".
fn shape(editor: &Editor, joint: usize) -> String {
    segment(editor, joint).get("_sticknodes").map_or("none".into(), styk_doc::json::to_string)
}
fn primitive(editor: &Editor, joint: usize) -> f64 {
    segment(editor, joint).get("primitive_code").unwrap().as_f64().unwrap()
}
fn call(editor: &mut Editor, method: &str, json: &str) -> Result<Value, EditError> {
    editor.call(method, &[styk_doc::json::parse(json.as_bytes()).unwrap()])
}
fn refused(result: Result<Value, EditError>, key: &str) {
    match result {
        Err(EditError::Invalid(message)) => assert!(message.starts_with(key), "{message} is not {key}"),
        other => panic!("expected {key}, got {other:?}"),
    }
}
fn undo(editor: &mut Editor) {
    assert_eq!(editor.call("undo", &[]).unwrap(), Value::Bool(true));
}

#[test]
fn triangle_is_a_circle_fill_with_its_shape_in_one_undo_step() {
    let mut e = editor(1);
    let before = e.report_json();
    assert_eq!(call(&mut e, "convertSegment", r#""triangle""#).unwrap(), Value::Bool(true));
    assert_eq!(primitive(&e, 1), 3.0);
    assert_eq!(shape(&e, 1), r#"{"kind":"triangle"}"#);
    assert_eq!(call(&mut e, "convertSegment", r#""triangle""#).unwrap(), Value::Bool(false), "choosing it again changes nothing");
    undo(&mut e);
    assert_eq!(e.report_json(), before);
    assert_eq!(e.call("redo", &[]).unwrap(), Value::Bool(true));
    assert_eq!(shape(&e, 1), r#"{"kind":"triangle"}"#);
}

#[test]
fn trapezoid_starts_at_the_width_and_polygon_with_five_sides() {
    let mut e = editor(4);
    call(&mut e, "convertSegment", r#""trapezoid""#).unwrap();
    assert_eq!(shape(&e, 4), r#"{"kind":"trapezoid","trapezoid_top_thickness_ratio":-1,"trapezoid_thickness_start":6,"trapezoid_thickness_end":3}"#);
    call(&mut e, "convertSegment", r#""polygon""#).unwrap();
    assert_eq!(shape(&e, 4), r#"{"kind":"polygon","num_polygon_vertices":5}"#);
    call(&mut e, "convertSegment", r#""ellipse""#).unwrap();
    assert_eq!(shape(&e, 4), r#"{"kind":"ellipse"}"#);
}

#[test]
fn leaving_a_made_shape_draws_the_part_normally_again() {
    for kind in ["triangle", "trapezoid", "ellipse", "polygon"] {
        let mut e = editor(1);
        call(&mut e, "convertSegment", &format!(r#""{kind}""#)).unwrap();
        assert_eq!(call(&mut e, "convertSegment", r#""circleFill""#).unwrap(), Value::Bool(true), "{kind}");
        assert_eq!((primitive(&e, 1), shape(&e, 1)), (3.0, "none".into()), "{kind}");
        undo(&mut e);
        assert!(shape(&e, 1).contains(kind));
        call(&mut e, "convertSegment", r#""line""#).unwrap();
        assert_eq!((primitive(&e, 1), shape(&e, 1)), (0.0, "none".into()), "{kind}");
    }
    refused(call(&mut editor(1), "convertSegment", r#""bogus""#), "errors.editorBuilderBranch.chooseARoundLineSquareLineOrCircle");
}

#[test]
fn each_shape_has_only_its_own_options() {
    let mut e = editor(4);
    call(&mut e, "convertSegment", r#""triangle""#).unwrap();
    call(&mut e, "setShapeOptions", r#"{"flip":true,"lean":-1}"#).unwrap();
    assert_eq!(shape(&e, 4), r#"{"kind":"triangle","triangle_upside_down":true,"right_triangle_direction":-1}"#);
    call(&mut e, "setShapeOptions", r#"{"lean":0}"#).unwrap();
    assert_eq!(shape(&e, 4), r#"{"kind":"triangle","triangle_upside_down":true}"#);
    let before = e.report_json();
    refused(call(&mut e, "setShapeOptions", r#"{"half":true}"#), "errors.editorBuilderBranch.thisShapeDoesNotHaveThatOption");
    refused(call(&mut e, "setShapeOptions", r#"{"lean":2}"#), "errors.editorBuilderBranch.shapeOptionNeedsTrueFalseOrATip");
    refused(call(&mut e, "setShapeOptions", r#"{"flip":"yes"}"#), "errors.editorBuilderBranch.shapeOptionNeedsTrueFalseOrATip");
    assert_eq!(e.report_json(), before, "a refused option changes nothing");
    call(&mut e, "convertSegment", r#""ellipse""#).unwrap();
    call(&mut e, "setShapeOptions", r#"{"half":true,"flip":true}"#).unwrap();
    assert_eq!(shape(&e, 4), r#"{"kind":"ellipse","half_arc":true,"triangle_upside_down":true}"#);
    call(&mut e, "convertSegment", r#""polygon""#).unwrap();
    call(&mut e, "setShapeOptions", r#"{"sides":7}"#).unwrap();
    assert_eq!(shape(&e, 4), r#"{"kind":"polygon","num_polygon_vertices":7}"#);
    refused(call(&mut e, "setShapeOptions", r#"{"sides":2}"#), "errors.nativePropertyEdit.enterAValueFromTo");
    refused(call(&mut e, "setShapeOptions", r#"{"sides":3.5}"#), "errors.nativePropertyEdit.enterAWholeNumber");
    assert_eq!(call(&mut e, "setShapeOptions", r#"{"sides":7}"#).unwrap(), Value::Bool(false));
}

#[test]
fn a_curve_bends_a_line_survives_its_caps_and_a_straight_line_is_plain_again() {
    let mut e = editor(1);
    call(&mut e, "setShapeOptions", r#"{"curve":12}"#).unwrap();
    assert_eq!(shape(&e, 1), r#"{"kind":"rounded-segment","sagitta":12}"#);
    call(&mut e, "convertSegment", r#""squareLine""#).unwrap();
    assert_eq!((primitive(&e, 1), shape(&e, 1)), (6.0, r#"{"kind":"segment","sagitta":12}"#.into()), "square caps keep the curve");
    call(&mut e, "setShapeOptions", r#"{"circular":true}"#).unwrap();
    assert_eq!(shape(&e, 1), r#"{"kind":"segment","sagitta":12,"curve_circulization":true}"#);
    call(&mut e, "setShapeOptions", r#"{"curve":0,"circular":false}"#).unwrap();
    assert_eq!(shape(&e, 1), "none", "a line with nothing but its kind is an ordinary line");
    call(&mut e, "setShapeOptions", r#"{"curve":-5}"#).unwrap();
    call(&mut e, "convertSegment", r#""circle""#).unwrap();
    assert_eq!(shape(&e, 1), "none", "any other shape drops the curve");
    refused(call(&mut editor(1), "setShapeOptions", r#"{"flip":true}"#), "errors.editorBuilderBranch.thisShapeDoesNotHaveThatOption");
    assert_eq!(call(&mut editor(4), "setShapeOptions", r#"{"curve":3}"#).unwrap(), Value::Bool(false), "a circle fill does not curve");
}

#[test]
fn a_right_drag_bends_a_trapezoid_but_not_another_filled_shape() {
    let bend = |kind: Option<&str>| {
        let mut e = editor(4);
        if let Some(kind) = kind {
            call(&mut e, "convertSegment", &format!(r#""{kind}""#)).unwrap();
        }
        e.call("select", &[Value::Num(1.0), Value::Num(4.0)]).unwrap();
        e.call("beginDrag", &[]).unwrap();
        let bent = e.call("bendJoint", &[Value::Num(0.0), Value::Num(0.0), Value::Null]).unwrap();
        e.call("cancelDrag", &[]).unwrap();
        bent
    };
    assert_eq!(bend(Some("trapezoid")), Value::Bool(true));
    for kind in [None, Some("triangle"), Some("ellipse"), Some("polygon")] {
        assert_eq!(bend(kind), Value::Bool(false), "{kind:?}");
    }
}

// A trapezoid's widths and rounded ends are each frame's own, as a joint's width is: on the recorded layer sheet of three
// figures keyed at ticks 0 and 6, figure 1's second part (handle 22) made a Trapezoid 6 wide.
use styk_edit::session::Session;

fn json(text: &str) -> Value {
    styk_doc::json::parse(text.as_bytes()).unwrap()
}
/// The keyed sheet with figure 1's second part a trapezoid, its shape set to `part` when one is given.
fn keyed(part: Option<&str>) -> Session {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/edit/figures-sheet.reference.json");
    let reference = styk_doc::json::parse(&std::fs::read(path).unwrap()).unwrap();
    let first = reference.get("steps").unwrap().item(0).unwrap();
    let mut state = first.get("state").unwrap().as_obj().unwrap().clone();
    for (key, value) in reference.get("editor").unwrap().as_obj().unwrap().iter() {
        state.set(key, value.clone());
    }
    let mut document = json(first.get("document").unwrap().as_str().unwrap());
    if let Some(part) = part {
        let figure = &mut document.make_obj().unwrap().get_mut("figure_types").unwrap().make_arr().unwrap()[0];
        let segment = figure.make_obj().unwrap().get_mut("segments").unwrap().make_arr().unwrap()[1].make_obj().unwrap();
        segment.set("primitive_code", Value::Num(3.0));
        segment.set("_sticknodes", json(part));
    }
    let mut session = Session::start(document, &styk_doc::json::to_string(&Value::object(state))).unwrap();
    ok(&mut session, "select", "[1,1]");
    if part.is_none() {
        ok(&mut session, "convertSegment", r#"["trapezoid"]"#);
    }
    session
}
fn ask(session: &mut Session, method: &str, args: &str) -> Value {
    json(&session.call(method, args, "null"))
}
fn ok(session: &mut Session, method: &str, args: &str) -> Value {
    let answer = ask(session, method, args);
    assert_eq!(answer.get("status").and_then(Value::as_str), Some("ok"), "{method} {args}: {answer:?}");
    answer.get("result").cloned().unwrap_or(Value::Null)
}
fn refusal(session: &mut Session, method: &str, args: &str) -> String {
    let answer = ask(session, method, args);
    assert_eq!(answer.get("status").and_then(Value::as_str), Some("error"), "{method} {args}: {answer:?}");
    answer.get("error").and_then(Value::as_str).unwrap().to_string()
}
fn undo_label(session: &mut Session) -> String {
    ask(session, "seek", "[0]").path(&["state", "undoLabel"]).and_then(Value::as_str).unwrap_or("").to_string()
}
/// Figure 1's own shape for the trapezoid in the frame on show at `tick`, as JSON, or "none".
fn own(session: &mut Session, tick: u32) -> String {
    let frame = json(&session.query("frame", "[]", &format!(r#"{{"tick":{tick},"frameIndex":{}}}"#, usize::from(tick >= 6))).unwrap());
    let object = frame.get("objects").and_then(Value::elements).unwrap().iter().find(|o| o.get("unique_id").and_then(Value::as_f64) == Some(1.0)).unwrap();
    object.path(&["_sticknodesShapes", "22"]).map_or("none".into(), styk_doc::json::to_string)
}
/// The part's own shape, in every frame.
fn part(session: &Session) -> String {
    styk_doc::json::to_string(session.report().path(&["figure_types"]).unwrap().item(0).unwrap().get("segments").unwrap().item(1).unwrap().get("_sticknodes").unwrap())
}
/// The trapezoid figure 1 draws at `tick` (start and end widths and rounded ends), as the engine evaluates the document.
fn drawn(session: &Session, tick: f64) -> (styk_eval::sticknodes::Kind, f64, f64, bool, bool) {
    let prepared = styk_eval::prepare(styk_eval::from_value(session.report(), "").unwrap());
    let frame = prepared.evaluate(tick);
    let object = frame.objects.iter().find(|o| o.uid == 1).unwrap();
    let figure = prepared.doc.figure(object.figure).unwrap();
    let shape = styk_eval::sticknodes::shape_for(&figure.segments[1], object).expect("the part draws a shape");
    (shape.kind, shape.thickness_start.unwrap_or(f64::NAN), shape.thickness_end.unwrap_or(f64::NAN), shape.rounded_start, shape.rounded_end)
}
const BOTH: &str = r#"{"@array":[0],"sheetTicks":[0,6]}"#;
const MADE: &str = r#"{"kind":"trapezoid","trapezoid_top_thickness_ratio":-1,"trapezoid_thickness_start":6,"trapezoid_thickness_end":3}"#;

#[test]
fn a_trapezoid_width_changes_the_frame_on_show_or_the_chosen_frames_and_never_the_others() {
    let mut s = keyed(None);
    let original = styk_doc::json::to_string(s.report());
    assert_eq!(part(&s), MADE);
    assert_eq!(ok(&mut s, "setShapeOptions", r#"[{"start":30}]"#), Value::Bool(true));
    assert_eq!(own(&mut s, 0), r#"{"kind":"trapezoid","styk_frame":true,"trapezoid_top_thickness_ratio":-1,"trapezoid_thickness_start":30,"trapezoid_thickness_end":3}"#);
    assert_eq!(own(&mut s, 6), "none", "the other key keeps the part's widths");
    assert_eq!(part(&s), MADE, "the part itself is untouched");
    assert_eq!(undo_label(&mut s), "Trapezoid start thickness");
    assert_eq!(ok(&mut s, "setShapeOptions", r#"[{"start":30}]"#), Value::Bool(false), "no change records nothing");
    assert_eq!((drawn(&s, 0.0).1, drawn(&s, 6.0).1), (30.0, 6.0));

    // Chosen frames: both keys take the end width, each keeping its own start.
    assert_eq!(ok(&mut s, "setShapeOptions", &format!(r#"[{{"end":2}},{BOTH}]"#)), Value::Bool(true));
    assert_eq!((drawn(&s, 0.0).1, drawn(&s, 0.0).2, drawn(&s, 6.0).1, drawn(&s, 6.0).2), (30.0, 2.0, 6.0, 2.0));
    // Set back to the part's own widths, a frame keeps nothing of its own.
    ok(&mut s, "seek", "[6]");
    ok(&mut s, "setShapeOptions", r#"[{"end":3}]"#);
    assert_eq!(own(&mut s, 6), "none");
    refusal(&mut s, "setShapeOptions", r#"[{"end":-1}]"#);

    for _ in 0..3 {
        ok(&mut s, "undo", "[]");
    }
    assert_eq!(own(&mut s, 0), "none");
    assert_eq!(styk_doc::json::to_string(s.report()), original, "each width was one undo step");
}

#[test]
fn rounded_ends_are_the_frame_s_own_and_only_for_a_trapezoid() {
    let mut s = keyed(None);
    assert_eq!(ok(&mut s, "setTrapezoidRounding", r#"[{"start":true}]"#), Value::Bool(true));
    assert_eq!(ok(&mut s, "setTrapezoidRounding", r#"[{"end":true}]"#), Value::Bool(true));
    assert_eq!(ok(&mut s, "setTrapezoidRounding", r#"[{"end":true}]"#), Value::Bool(false));
    let (_, _, _, start, end) = drawn(&s, 0.0);
    assert!(start && end, "the frame on show has round ends");
    let (_, _, _, start, end) = drawn(&s, 6.0);
    assert!(!start && !end, "the other key keeps square ends");
    assert_eq!(part(&s), MADE);
    for bad in [r#"[{"start":1}]"#, r#"[{}]"#, r#"[{"middle":true}]"#] {
        assert!(refusal(&mut s, "setTrapezoidRounding", bad).contains("roundedEndsMustBeTrueOrFalse"), "{bad}");
    }
    ok(&mut s, "setTrapezoidRounding", &format!(r#"[{{"start":false}},{BOTH}]"#));
    assert!(!drawn(&s, 0.0).3 && drawn(&s, 0.0).4, "the chosen frames square the start and keep their own ends");
    ok(&mut s, "undo", "[]");
    assert!(drawn(&s, 0.0).3);
    // A part made a circle again has no ends to round, and draws without the trapezoid a frame kept.
    ok(&mut s, "convertSegment", r#"["triangle"]"#);
    assert_eq!(drawn(&s, 0.0).0, styk_eval::sticknodes::Kind::Triangle);
    assert_eq!(ok(&mut s, "setTrapezoidRounding", r#"[{"start":true}]"#), Value::Bool(false));
}

#[test]
fn an_imported_ratio_trapezoid_turns_explicit_in_the_frame_and_keeps_its_other_fields() {
    let mut s = keyed(Some(r#"{"kind":"trapezoid","trapezoid_top_thickness_ratio":0.25,"trapezoid_is_rounded_end":true,"sagitta":4}"#));
    ok(&mut s, "setShapeOptions", r#"[{"start":8}]"#);
    assert_eq!(own(&mut s, 0), r#"{"kind":"trapezoid","styk_frame":true,"trapezoid_top_thickness_ratio":-1,"trapezoid_thickness_start":8,"trapezoid_thickness_end":1.5,"trapezoid_is_rounded_end":true}"#);
    let prepared = styk_eval::prepare(styk_eval::from_value(s.report(), "").unwrap());
    let frame = prepared.evaluate(0.0);
    let object = frame.objects.iter().find(|o| o.uid == 1).unwrap();
    let shape = styk_eval::sticknodes::shape_for(&prepared.doc.figure(object.figure).unwrap().segments[1], object).unwrap();
    assert_eq!((shape.sagitta, shape.rounded_end), (4.0, true), "the curve and the other options stay the part's");
}

#[test]
fn a_trapezoid_s_widths_tween_between_keys_and_its_curve_stays_the_part_s() {
    let mut s = keyed(None);
    ok(&mut s, "setShapeOptions", r#"[{"start":30}]"#);
    ok(&mut s, "seek", "[6]");
    ok(&mut s, "setShapeOptions", r#"[{"start":10}]"#);
    let (at0, at3, at6) = (drawn(&s, 0.0).1, drawn(&s, 3.0).1, drawn(&s, 6.0).1);
    assert_eq!((at0, at6), (30.0, 10.0));
    assert!(at3 < 30.0 && at3 > 10.0, "halfway it is between the keys' widths: {at3}");
    // A curve set later reaches every frame, the frames with widths of their own too.
    ok(&mut s, "setShapeOptions", r#"[{"curve":12}]"#);
    assert!(part(&s).contains(r#""sagitta":12"#), "{}", part(&s));
    let prepared = styk_eval::prepare(styk_eval::from_value(s.report(), "").unwrap());
    for tick in [0.0, 3.0, 6.0] {
        let frame = prepared.evaluate(tick);
        let object = frame.objects.iter().find(|o| o.uid == 1).unwrap();
        let shape = styk_eval::sticknodes::shape_for(&prepared.doc.figure(object.figure).unwrap().segments[1], object).unwrap();
        assert_eq!(shape.sagitta, 12.0, "tick {tick}");
    }
}
