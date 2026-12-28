//! 3D Nowdz models in a project (StykNowdz): the fields 3D Nowdz adds to a mesh open and are checked, unfinished models
//! are kept with the project without an undo step, and updating a placed model gives its new swap choices their length.
use styk_doc::{Obj, Value};
use styk_edit::load::prepare_editor_load;
use styk_edit::{EditError, Editor, Options, Selection};

fn parse(json: &str) -> Value {
    styk_doc::json::parse(json.as_bytes()).unwrap()
}
fn recording(name: &str) -> Value {
    let folder = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/edit");
    styk_doc::json::parse(&std::fs::read(folder.join(name)).unwrap()).unwrap()
}
/// The spatial-reset recording: a native project whose figure 1 has a 24-point, 20-triangle mesh and two poses.
fn mesh_project(fields: &[(&str, &str)]) -> Value {
    let mut report = recording("spatial-reset.document.json");
    let figure = &mut report.make_obj().unwrap().get_mut("figure_types").unwrap().make_arr().unwrap()[0];
    let mesh = figure.make_obj().unwrap().get_mut("_styk").unwrap().make_obj().unwrap().get_mut("spatialMesh").unwrap().make_obj().unwrap();
    for (key, json) in fields {
        mesh.set(key, parse(json));
    }
    report
}
fn zeros(count: usize) -> String {
    format!("[{}]", vec!["0"; count].join(","))
}
const PNG: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=";

fn opens(fields: &[(&str, &str)]) -> Result<(), String> {
    match prepare_editor_load(mesh_project(fields)) {
        Ok(_) => Ok(()),
        Err(EditError::Invalid(key)) | Err(EditError::Unported(key)) => Err(key),
    }
}

#[test]
fn a_mesh_with_the_fields_3d_nowdz_adds_opens() {
    let textures = format!(r#"[{{"src":"{PNG}","width":1,"height":1}}]"#);
    let (uvs, index) = (zeros(120), zeros(20));
    assert_eq!(opens(&[("skinning", r#""linear""#)]), Ok(()));
    assert_eq!(opens(&[("normals", &zeros(72))]), Ok(()));
    assert_eq!(opens(&[("toon", r#"{"light":[0.3,0.5,1],"threshold":0.2,"strength":0.5}"#)]), Ok(()));
    assert_eq!(opens(&[("textures", &textures), ("uvs", &uvs), ("textureIndex", &index)]), Ok(()));
    assert_eq!(opens(&[("textures", &textures), ("uvs", &uvs), ("textureIndex", &index), ("face", r#"{"texture":0,"features":[]}"#)]), Ok(()));
    let glow = format!(r#"{{"control":3,"marks":[{{"texture":0,"src":"{PNG}","core":"{PNG}"}}]}}"#);
    assert_eq!(opens(&[("textures", &textures), ("uvs", &uvs), ("textureIndex", &index), ("glow", &glow)]), Ok(()));
}

#[test]
fn a_mesh_opens_with_as_many_textures_as_it_can_hold_and_no_more() {
    let with = |count: usize| {
        let textures = format!("[{}]", vec![format!(r#"{{"src":"{PNG}","width":1,"height":1}}"#); count].join(","));
        // The first triangle shows the last picture.
        let index = format!("[{},{}]", count - 1, &zeros(19)[1..zeros(19).len() - 1]);
        opens(&[("textures", &textures), ("uvs", &zeros(20 * 6)), ("textureIndex", &index)])
    };
    assert_eq!(with(64), Ok(()));
    assert_eq!(with(65), Err("errors.spatialMesh.invalid3dMeshTextures".into()));
}

#[test]
fn each_field_3d_nowdz_adds_is_checked_as_the_interface_checks_it() {
    let textures = format!(r#"[{{"src":"{PNG}","width":1,"height":1}}]"#);
    let (uvs, index) = (zeros(120), zeros(20));
    let refused = |fields: &[(&str, &str)], key: &str| {
        let result = opens(fields);
        assert!(result.as_ref().is_err_and(|why| why.starts_with(key)), "{fields:?}: {result:?} is not {key}");
    };
    refused(&[("skinning", r#""fast""#)], "errors.spatialMesh.invalid3dMesh");
    refused(&[("normals", &zeros(71))], "errors.spatialMesh.invalid3dMeshNormals");
    refused(&[("normals", &format!("[2,{}]", &zeros(71)[1..zeros(71).len() - 1]))], "errors.spatialMesh.invalid3dMeshNormals");
    refused(&[("toon", r#"{"light":[0,0,0],"threshold":0.2,"strength":0.5}"#)], "errors.spatialMesh.invalid3dMeshToon");
    refused(&[("toon", r#"{"light":[0,0,1],"threshold":0.2,"strength":2}"#)], "errors.spatialMesh.invalid3dMeshToon");
    refused(&[("toon", r#"{"light":[0,0,1],"threshold":0.2,"strength":0.5,"flat":[0]}"#)], "errors.spatialMesh.invalid3dMeshToon");
    refused(&[("textures", &textures), ("uvs", &uvs)], "errors.spatialMesh.invalid3dMeshTextures");
    refused(&[("textures", &textures), ("uvs", &uvs), ("textureIndex", &format!("[1,{}]", &zeros(19)[1..zeros(19).len() - 1]))], "errors.spatialMesh.invalid3dMeshTextures");
    refused(&[("textures", r#"[{"src":"https://example.com/a.png","width":1,"height":1}]"#), ("uvs", &uvs), ("textureIndex", &index)], "errors.spatialMesh.invalid3dMeshTextures");
    refused(&[("textures", &textures), ("uvs", &uvs), ("textureIndex", &index), ("face", r#"{"texture":1}"#)], "errors.spatialMesh.invalid3dMeshTextures");
    refused(&[("face", r#"{"texture":0}"#)], "errors.spatialMesh.invalid3dMeshTextures");
    // Glowing marks: a joint of the figure, and pictures of a texture it has.
    let glow = |control: &str, marks: &str| format!(r#"{{"control":{control},"marks":{marks}}}"#);
    let marks = format!(r#"[{{"texture":0,"src":"{PNG}"}}]"#);
    let with = |glow: String| vec![("textures".to_string(), textures.clone()), ("uvs".into(), uvs.clone()), ("textureIndex".into(), index.clone()), ("glow".into(), glow)];
    for bad in [glow("99", &marks), glow("3", "[]"), glow("3", &format!(r#"[{{"texture":1,"src":"{PNG}"}}]"#)), glow("3", r#"[{"texture":0,"src":"https://example.com/a.png"}]"#), glow("3", &format!(r#"[{{"texture":0,"src":"{PNG}","shine":1}}]"#))] {
        let fields = with(bad);
        refused(&fields.iter().map(|(k, v)| (k.as_str(), v.as_str())).collect::<Vec<_>>(), "errors.spatialMesh.invalid3dMeshTextures");
    }
    refused(&[("glow", &glow("3", &marks))], "errors.spatialMesh.invalid3dMeshTextures");
    refused(&[("shine", "1")], "errors.spatialMesh.invalid3dMesh");
}

fn editor(report: Value, options: Options) -> Editor {
    let mut editor = Editor::new(report, options);
    editor.set_view(0.0, 0, Selection { uid: Some(1), uids: vec![1], joint: -1 });
    editor
}
fn drafts(editor: &Editor) -> Option<String> {
    editor.report().path(&["_styk", "modelDrafts"]).map(styk_doc::json::to_string)
}

#[test]
fn an_unfinished_model_is_kept_with_the_project_without_an_undo_step() {
    let mut e = editor(recording("spatial-reset.document.json"), Options::default());
    let draft = parse(r#"{"model":{"name":"Hero","parts":[]},"camera":{"turn":1},"where":null}"#);
    assert!(!e.state().dirty);
    assert_eq!(e.call("keepModelDraft", &[Value::str("new"), draft.clone()]).unwrap(), Value::Bool(true));
    assert_eq!(drafts(&e).as_deref(), Some(r#"{"new":{"model":{"name":"Hero","parts":[]},"camera":{"turn":1}}}"#));
    assert!(e.state().dirty, "the project is changed, so it is saved");
    assert!(!e.state().can_undo, "keeping a model in progress is no undo step");
    assert_eq!(e.call("keepModelDraft", &[Value::str("new"), draft.clone()]).unwrap(), Value::Bool(false), "the same draft changes nothing");
    assert_eq!(e.call("keepModelDraft", &[Value::str("1"), draft.clone()]).unwrap(), Value::Bool(true), "a placed model's draft, by its figure");
    // A draft for a model that is not in the project goes; dropping the others leaves no drafts at all.
    assert_eq!(e.call("keepModelDraft", &[Value::str("77"), draft.clone()]).unwrap(), Value::Bool(false));
    e.call("keepModelDraft", &[Value::str("new"), Value::Null]).unwrap();
    e.call("keepModelDraft", &[Value::str("1"), Value::Null]).unwrap();
    assert_eq!(drafts(&e), None);
    assert!(matches!(e.call("keepModelDraft", &[Value::str(""), draft]), Err(EditError::Invalid(_))));
    assert!(matches!(e.call("keepModelDraft", &[Value::str("new"), parse(r#"{"camera":{}}"#)]), Err(EditError::Invalid(_))));
}

#[test]
fn new_joints_of_a_replaced_definition_take_the_lengths_given_in_every_pose() {
    let report = recording("spatial-reset.document.json");
    let mut e = editor(report, Options::default());
    let figure = e.report().get("figure_types").unwrap().item(0).unwrap();
    let mut definition = figure.as_obj().unwrap().clone();
    let mut segments: Vec<Value> = figure.get("segments").unwrap().elements().unwrap().iter().collect();
    let mut added: Obj = segments[1].as_obj().unwrap().clone();
    added.set("segment_id", Value::Num(99.0));
    added.set("length", Value::Num(30.0));
    added.set("name", Value::str("Smile"));
    added.remove("_stykRig");
    segments.push(Value::object(added));
    let count = segments.len();
    definition.set("segments", Value::array(segments));
    let options = parse(r#"{"label":"Edit 3D model","newLengths":[[99,0]]}"#);
    e.call("replaceFigureDefinition", &[Value::Num(1.0), Value::object(definition), options]).unwrap();
    for key in e.report().get("keyframes").unwrap().elements().unwrap().iter() {
        let object = key.get("objects").unwrap().item(0).unwrap();
        assert_eq!(object.get("len_flag").and_then(Value::as_f64), Some(1.0), "the pose holds its lengths now");
        let lengths = object.get("lengths").unwrap().numbers().unwrap();
        assert_eq!(lengths.len(), count);
        assert_eq!(lengths[count - 1], 0.0, "the new joint starts hidden");
        assert_eq!(lengths[1], 30.0, "the others keep the definition's");
    }
    assert!(matches!(
        e.call("replaceFigureDefinition", &[Value::Num(1.0), figure.clone(), parse(r#"{"newLengths":[[99]]}"#)]),
        Err(EditError::Unported(_))
    ));
    assert!(matches!(
        e.call("replaceFigureDefinition", &[Value::Num(1.0), figure, parse(r#"{"moveOrigin":[1,2]}"#)]),
        Err(EditError::Unported(_))
    ));
}
