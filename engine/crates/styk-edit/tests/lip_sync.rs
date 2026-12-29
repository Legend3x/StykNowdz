//! Lip sync (StykNowdz, styk_eval::lip_sync): a figure speaking a voice clip shows its mouths over its pose, in the frames that play and
//! export and in the frame on show alike, and gets its own mouth back when the clip ends or nobody speaks it.
use styk_doc::Value;
use styk_edit::{Editor, Flavor, Options, Selection};

fn parse(json: &str) -> Value {
    styk_doc::json::parse(json.as_bytes()).unwrap()
}
fn recording(name: &str) -> Value {
    let folder = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/edit");
    styk_doc::json::parse(&std::fs::read(folder.join(name)).unwrap()).unwrap()
}
const PNG: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=";

/// The spatial-reset recording with a face on its figure (mouths Rest, A, E, O, U, M, Smile; it smiles, as keyed) and the audio
/// recording's sound: its clip-1 plays the first second.
fn project() -> Editor {
    let zeros = |count: usize| format!("[{}]", vec!["0"; count].join(","));
    let states: Vec<String> = ["Rest", "A", "E", "O", "U", "M", "Smile"].iter().map(|name| format!(r#"{{"name":"{name}","over":"{PNG}"}}"#)).collect();
    let face = format!(r#"{{"texture":0,"features":[{{"id":"mouth","kind":"mouth","name":"Mouth","x":0.5,"y":0.3,"w":0.3,"h":0.2,"angle":0,"states":[{}]}}]}}"#, states.join(","));
    let textures = format!(r#"[{{"src":"{PNG}","width":1,"height":1}}]"#);
    let mut report = recording("spatial-reset.document.json");
    let tree = report.make_obj().unwrap();
    let figure = &mut tree.get_mut("figure_types").unwrap().make_arr().unwrap()[0];
    let mesh = figure.make_obj().unwrap().get_mut("_styk").unwrap().make_obj().unwrap().get_mut("spatialMesh").unwrap().make_obj().unwrap();
    for (key, json) in [("textures", &textures), ("uvs", &zeros(120)), ("textureIndex", &zeros(20)), ("face", &face)] {
        mesh.set(key, parse(json));
    }
    for keyframe in tree.get_mut("keyframes").unwrap().make_arr().unwrap() {
        for object in keyframe.make_obj().unwrap().get_mut("objects").unwrap().make_arr().unwrap() {
            object.make_obj().unwrap().set("_stykFace", parse(r#"{"mouth":{"s":6}}"#));
        }
    }
    let audio = recording("audio.document.json").path(&["_styk", "audio"]).cloned().unwrap();
    tree.get_mut("_styk").unwrap().make_obj().unwrap().set("audio", audio);
    Editor::new(report, Options { property_channels: false, layer_timeline: false, auto_key: false })
}

/// The mouth state of figure 1's object in the frame on show at `tick`, and in the frame that plays there.
fn mouths(editor: &mut Editor, tick: f64) -> (f64, f64) {
    editor.set_view(tick, 0, Selection::default());
    let shown = editor.shown_scene(false, Flavor::Sampled).unwrap().unwrap();
    let state = |frame: &styk_eval::eval::Frame| {
        let object = frame.objects.iter().find(|object| object.figure == 1).unwrap();
        object.face.as_ref().and_then(|face| face.iter().find(|(id, _)| id == "mouth").and_then(|(_, value)| value.s)).unwrap_or(0.0)
    };
    (state(&shown.frame), state(&shown.prepared.evaluate(tick)))
}

#[test]
fn a_figure_speaks_over_its_pose_and_gets_its_own_mouth_back() {
    let mut editor = project();
    let uid = editor.report().get("keyframes").and_then(Value::as_arr).unwrap()[0].get("objects").and_then(Value::as_arr).unwrap().iter()
        .find(|object| object.get("figure_type_id").and_then(Value::as_f64) == Some(1.0)).and_then(|object| object.get("unique_id")).and_then(Value::as_f64).unwrap();
    assert_eq!(mouths(&mut editor, 0.0), (6.0, 6.0), "it smiles, as keyed");
    // Frame 0 opens wide, frame 1 closes the lips, frame 2 on is silent.
    let fps = editor.shown_scene(false, Flavor::Sampled).unwrap().unwrap().prepared.doc.fps;
    let cues = format!(r#"{{"uid":{uid},"language":"en","cues":[{{"at":0,"sound":"D"}},{{"at":{},"sound":"A"}},{{"at":{},"sound":"X"}}]}}"#, 1.0 / fps, 2.0 / fps);
    editor.call("setLipSync", &[Value::str("clip-1"), parse(&cues)]).unwrap();
    assert_eq!(mouths(&mut editor, 0.0), (1.0, 1.0), "A, wide open");
    assert_eq!(mouths(&mut editor, 1.0), (5.0, 5.0), "M, closed");
    // The pose is the same at each of these frames: what was said on the frame before does not stay on the face.
    assert_eq!(mouths(&mut editor, 2.0), (6.0, 6.0), "silence leaves the smile");
    assert_eq!(mouths(&mut editor, 0.0), (1.0, 1.0));
    editor.call("setLipSync", &[Value::str("clip-1"), Value::Null]).unwrap();
    assert_eq!(mouths(&mut editor, 0.0), (6.0, 6.0), "nobody speaks");
    editor.call("undo", &[]).unwrap();
    assert_eq!(mouths(&mut editor, 0.0), (1.0, 1.0), "undone");
}
