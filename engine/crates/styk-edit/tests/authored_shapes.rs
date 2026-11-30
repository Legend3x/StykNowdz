//! Stick Nodes shapes made in Build (StykNowdz, docs/sticknodes-import.md): the Shape menu makes Triangle, Trapezoid,
//! Ellipse and Polygon; `setShapeOptions` and `setTrapezoidRounding` change them; each is one undo step; a curved line
//! keeps its curve between round and square caps; and a right-drag bends a trapezoid as it does a line.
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
fn start_and_end_widths_are_independent_steps_and_keep_the_part_width() {
    let mut e = editor(4);
    call(&mut e, "convertSegment", r#""trapezoid""#).unwrap();
    let before = e.report_json();
    assert_eq!(call(&mut e, "setShapeOptions", r#"{"start":30}"#).unwrap(), Value::Bool(true));
    assert_eq!(call(&mut e, "setShapeOptions", r#"{"end":2}"#).unwrap(), Value::Bool(true));
    assert_eq!(shape(&e, 4), r#"{"kind":"trapezoid","trapezoid_top_thickness_ratio":-1,"trapezoid_thickness_start":30,"trapezoid_thickness_end":2}"#);
    assert_eq!(segment(&e, 4).get("thickness").unwrap().as_f64(), Some(6.0), "the part's own width is untouched");
    assert_eq!(call(&mut e, "setShapeOptions", r#"{"end":2}"#).unwrap(), Value::Bool(false), "no change records nothing");
    refused(call(&mut e, "setShapeOptions", r#"{"end":-1}"#), "errors.nativePropertyEdit.enterAValueFromTo");
    undo(&mut e);
    undo(&mut e);
    assert_eq!(e.report_json(), before);
}

#[test]
fn an_imported_ratio_trapezoid_turns_explicit_when_one_end_is_set_and_keeps_its_fields() {
    let mut e = editor_with(4, |report| {
        let figure = &mut report.make_obj().unwrap().get_mut("figure_types").unwrap().make_arr().unwrap()[0];
        let part = &mut figure.make_obj().unwrap().get_mut("segments").unwrap().make_arr().unwrap()[4];
        part.make_obj().unwrap().set("_sticknodes", styk_doc::json::parse(br#"{"kind":"trapezoid","trapezoid_top_thickness_ratio":0.25,"trapezoid_is_rounded_end":true}"#).unwrap());
    });
    call(&mut e, "setShapeOptions", r#"{"start":8}"#).unwrap();
    assert_eq!(shape(&e, 4), r#"{"kind":"trapezoid","trapezoid_top_thickness_ratio":-1,"trapezoid_is_rounded_end":true,"trapezoid_thickness_start":8,"trapezoid_thickness_end":1.5}"#);
}

#[test]
fn round_start_and_end_are_one_step_each_and_only_for_a_trapezoid() {
    let mut e = editor(4);
    assert_eq!(call(&mut e, "setTrapezoidRounding", r#"{"start":true}"#).unwrap(), Value::Bool(false), "a circle fill has no ends to round");
    call(&mut e, "convertSegment", r#""trapezoid""#).unwrap();
    assert_eq!(call(&mut e, "setTrapezoidRounding", r#"{"start":true}"#).unwrap(), Value::Bool(true));
    assert_eq!(call(&mut e, "setTrapezoidRounding", r#"{"end":true}"#).unwrap(), Value::Bool(true));
    assert!(shape(&e, 4).contains(r#""trapezoid_is_rounded_start":true,"trapezoid_is_rounded_end":true"#), "{}", shape(&e, 4));
    assert_eq!(call(&mut e, "setTrapezoidRounding", r#"{"end":true}"#).unwrap(), Value::Bool(false));
    for bad in [r#"{"start":1}"#, r#"{}"#, r#"{"middle":true}"#] {
        refused(call(&mut e, "setTrapezoidRounding", bad), "errors.editorBuilderBranch.roundedEndsMustBeTrueOrFalse");
    }
    call(&mut e, "setTrapezoidRounding", r#"{"start":false}"#).unwrap();
    assert!(!shape(&e, 4).contains("rounded_start"));
    undo(&mut e);
    assert!(shape(&e, 4).contains("rounded_start"));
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
