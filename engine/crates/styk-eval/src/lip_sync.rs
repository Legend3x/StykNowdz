//! StykNowdz: lip sync (docs/FACE-RIG.md, "Lip sync"). A voice clip on the audio timeline may say who speaks it and which
//! mouth is heard when (`lipSync: {uid, cues}`): while the clip plays, that figure's 2D face shows the mouth of the sound,
//! over the pose as keyed. No key is made, so the body stays as easy to animate as before and the mouths move, trim and
//! split with the sound. The table of mouths mirrors src/lip-sync.mjs.

use std::sync::Arc;

use styk_doc::Value;

use crate::eval::{Frame, Prepared};
use crate::face::{FacePlan, FaceValue, FaceValues, NO_IMAGE, drawings_of};

/// What the mouth does from a cue to the next.
#[derive(Clone, Debug, PartialEq)]
pub enum Mouth {
    /// A heard mouth shape (`sound`), as Rhubarb Lip Sync names them: `A` closed … `H` tongue up, `X` silence.
    Sound(u8),
    /// A mouth picked by its name (`mouth`), in place of the one heard.
    Named(Arc<str>),
}

/// One spoken clip: its place in the project and its cues at their times in the recording, all in seconds.
#[derive(Clone, Debug)]
pub struct Speech {
    pub uid: u32,
    pub start: f64,
    pub duration: f64,
    pub offset: f64,
    pub cues: Vec<(f64, Mouth)>,
}

/// The mouths each sound is shown with, best first; `Rest` is a mouth that is always there. A sound with none of its
/// mouths painted leaves the pose's own.
fn mouths(sound: u8) -> &'static [&'static str] {
    match sound {
        b'A' => &["M", "Rest"],
        b'B' => &["E", "Rest"],
        b'C' => &["Open", "A", "E", "O"],
        b'D' => &["A", "Open", "E", "O"],
        b'E' => &["O", "A", "Open", "U"],
        b'F' => &["U", "O", "Rest"],
        b'G' => &["F", "E", "M", "Rest"],
        b'H' => &["L", "E", "A", "Open"],
        _ => &[],
    }
}

fn number(value: &Value, key: &str) -> Option<f64> {
    value.get(key).and_then(Value::as_f64).filter(|n| n.is_finite())
}

fn list(value: Option<&Value>) -> Vec<Value> {
    value.and_then(Value::elements).map(|items| items.iter().collect()).unwrap_or_default()
}

/// The spoken clips of the audio state (`_styk.audio`). A muted track speaks too: muting is for the ears.
pub fn read(audio: Option<&Value>) -> Vec<Speech> {
    let Some(audio) = audio else { return Vec::new() };
    list(audio.get("tracks")).iter().flat_map(|track| list(track.get("clips"))).filter_map(|clip| speech(&clip)).collect()
}

fn speech(clip: &Value) -> Option<Speech> {
    let sync = clip.get("lipSync").filter(|sync| sync.is_object())?;
    let uid = number(sync, "uid").filter(|uid| *uid >= 0.0 && *uid <= f64::from(u32::MAX) && uid.fract() == 0.0)? as u32;
    let mut cues: Vec<(f64, Mouth)> = Vec::new();
    for cue in list(sync.get("cues")) {
        let Some(at) = number(&cue, "at") else { continue };
        let mouth = match (cue.get("mouth").and_then(Value::as_str), cue.get("sound").and_then(Value::as_str).map(str::as_bytes)) {
            (Some(name), _) => Mouth::Named(name.into()),
            (None, Some([sound])) => Mouth::Sound(*sound),
            _ => continue,
        };
        if cues.last().is_none_or(|(last, _)| at >= *last) {
            cues.push((at, mouth));
        }
    }
    Some(Speech { uid, start: number(clip, "start")?, duration: number(clip, "duration")?, offset: number(clip, "offset").unwrap_or(0.0), cues })
}

impl Speech {
    /// The mouth of the frame shown from `tick` to the next: the cue at its middle, but lips that close (m, b, p) or a lip
    /// on the teeth (f, v) for less than a frame are shown on the frame they fall on, as an animator would.
    pub fn at(&self, tick: f64, fps: f64) -> Option<&Mouth> {
        let middle = (tick + 0.5) / fps - self.start;
        if !(middle >= 0.0 && middle < self.duration) {
            return None;
        }
        let (middle, half) = (middle + self.offset, 0.5 / fps);
        let (from, to) = (middle - half, middle + half);
        let first = self.cues.partition_point(|(at, _)| *at <= from).saturating_sub(1);
        for (index, (at, mouth)) in self.cues.iter().enumerate().skip(first).take_while(|(_, (at, _))| *at < to) {
            let Some((next, _)) = self.cues.get(index + 1) else { break };
            let centre = (at + next) / 2.0;
            if matches!(mouth, Mouth::Sound(b'A' | b'G')) && centre >= from && centre < to {
                return Some(mouth);
            }
        }
        self.cues[..self.cues.partition_point(|(at, _)| *at <= middle)].last().map(|(_, mouth)| mouth)
    }
}

/// The state of the face's mouth (feature id, state) that shows `mouth`; `None` leaves the pose's own.
fn state(plan: &FacePlan, mouth: &Mouth) -> Option<(usize, usize)> {
    let feature = plan.features.iter().position(|f| f.kind == "mouth")?;
    let shown = drawings_of(&plan.features, &plan.features[feature]);
    let drawn = plan.features.iter().position(|f| f.id == shown.id).and_then(|index| plan.drawn.get(index))?;
    let named = |name: &str| shown.names.iter().position(|n| n.eq_ignore_ascii_case(name));
    let painted = |index: usize| drawn.states.get(index).is_some_and(|state| state[1] != NO_IMAGE);
    let index = match mouth {
        Mouth::Named(name) => named(name),
        Mouth::Sound(sound) => mouths(*sound).iter().find_map(|name| match named(name) {
            Some(index) if painted(index) || *name == "Rest" => Some(index),
            None if *name == "Rest" => Some(0),
            _ => None,
        }),
    }?;
    Some((feature, index))
}

/// `face` with the feature `id` in `state` (state 0 is rest, which is left out).
fn with_state(face: Option<&FaceValues>, id: &str, state: usize) -> Option<Arc<FaceValues>> {
    let mut values = face.cloned().unwrap_or_default();
    let s = (state > 0).then_some(state as f64);
    match values.iter_mut().find(|(key, _)| key == id) {
        Some((_, value)) => value.s = s,
        None if s.is_some() => values.push((id.to_string(), FaceValue { s, ..FaceValue::default() })),
        None => {}
    }
    (!values.is_empty()).then(|| Arc::new(values))
}

/// The faces of the figures that speak somewhere, by slot.
pub type Spoken = Vec<(usize, Option<Arc<FaceValues>>)>;

impl Prepared {
    /// The face each speaking figure of `frame` (posed as keyed) shows at `tick`: its own, with the mouth of what it says
    /// there. A figure that speaks somewhere is listed at every tick, so a frame made over another's gets its own mouth back.
    pub fn spoken_faces(&self, frame: &Frame, tick: f64) -> Spoken {
        let speeches = &self.doc.lip_sync;
        if speeches.is_empty() {
            return Vec::new();
        }
        let fps = if self.doc.fps.is_finite() && self.doc.fps > 0.0 { self.doc.fps } else { 24.0 };
        // The voice plays on at its own speed through slow motion, and the mouth with it: how long it has been heard, not the ticks gone by.
        let slow = crate::slow::SlowMotion::of(&self.doc.camera_motion);
        let heard = |speech: &Speech| slow.as_ref().map_or(tick, |slow| speech.start * fps + slow.frame(tick) - slow.frame(speech.start * fps));
        let mut faces = Vec::new();
        for (slot, object) in frame.objects.iter().enumerate() {
            if !speeches.iter().any(|speech| speech.uid == object.uid) {
                continue;
            }
            let Some(plan) = self.doc.figure(object.figure).and_then(|figure| figure.mesh.as_ref()).and_then(|mesh| mesh.face.as_ref()) else { continue };
            let said = speeches.iter().filter(|speech| speech.uid == object.uid).filter_map(|speech| speech.at(heard(speech), fps)).find_map(|mouth| state(plan, mouth));
            faces.push((slot, match said {
                Some((feature, state)) => with_state(object.face.as_deref(), &plan.features[feature].id, state),
                None => object.face.clone(),
            }));
        }
        faces
    }
}

/// Gives `frame` the faces of [`Prepared::spoken_faces`]; a figure already showing its own is left as it is.
pub fn show(frame: &mut Frame, faces: Spoken) {
    for (slot, face) in faces {
        if let Some(object) = frame.objects.get_mut(slot).filter(|object| object.face != face) {
            Arc::make_mut(object).face = face;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::face::{Feature, FeatureDrawing};

    fn parse(text: &str) -> Value {
        styk_doc::json::parse(text.as_bytes()).unwrap()
    }

    fn spoken(cues: &str) -> Speech {
        let audio = parse(&format!(r#"{{"tracks":[{{"clips":[{{"start":1,"duration":2,"offset":0.5}},{{"start":1,"duration":2,"offset":0.5,"lipSync":{{"uid":7,"cues":{cues}}}}}]}}]}}"#));
        let mut all = read(Some(&audio));
        assert_eq!(all.len(), 1, "a clip nobody speaks is left out");
        all.remove(0)
    }

    #[test]
    fn a_frame_shows_the_cue_at_its_middle_within_the_clip() {
        let speech = spoken(r#"[{"at":0,"sound":"X"},{"at":0.75,"sound":"D"},{"at":1.5,"mouth":"Smile"}]"#);
        assert_eq!(speech.uid, 7);
        // Ten frames a second: frame 9 ends as the clip starts; frame 10's middle is 0.05 s in, 0.55 s into the recording.
        assert_eq!(speech.at(9.0, 10.0), None);
        assert_eq!(speech.at(10.0, 10.0), Some(&Mouth::Sound(b'X')));
        assert_eq!(speech.at(13.0, 10.0), Some(&Mouth::Sound(b'D')));
        assert_eq!(speech.at(20.0, 10.0), Some(&Mouth::Named("Smile".into())));
        assert_eq!(speech.at(29.0, 10.0), Some(&Mouth::Named("Smile".into())));
        assert_eq!(speech.at(30.0, 10.0), None);
    }

    #[test]
    fn lips_that_close_for_less_than_a_frame_are_still_shown() {
        // At ten frames a second frame 10 covers 0.5 to 0.6 s of the recording: its middle falls on the open mouth.
        let speech = spoken(r#"[{"at":0,"sound":"C"},{"at":0.51,"sound":"A"},{"at":0.54,"sound":"D"},{"at":0.9,"sound":"C"}]"#);
        assert_eq!(speech.at(10.0, 10.0), Some(&Mouth::Sound(b'A')));
        assert_eq!(speech.at(11.0, 10.0), Some(&Mouth::Sound(b'D')));
    }

    fn plan(painted: &[(&str, bool)]) -> FacePlan {
        let feature = |id: &str, kind: &str, names: Vec<String>| Feature { id: id.into(), kind: kind.into(), states: names.len(), names, ..Feature::default() };
        let names = painted.iter().map(|(name, _)| name.to_string()).collect();
        let states = painted.iter().enumerate().map(|(index, (_, on))| [NO_IMAGE, if *on { index as u32 } else { NO_IMAGE }]).collect();
        FacePlan {
            slot: 0,
            size: [64.0, 64.0],
            features: vec![feature("eyeL", "eye", Vec::new()), feature("mouth", "mouth", names)],
            drawn: vec![FeatureDrawing::default(), FeatureDrawing { states, ..FeatureDrawing::default() }],
        }
    }

    #[test]
    fn a_sound_falls_back_to_the_mouths_that_are_painted() {
        let shown = |plan: &FacePlan, sound: u8| state(plan, &Mouth::Sound(sound)).map(|(feature, index)| (feature, plan.features[feature].names[index].clone()));
        let full = plan(&[("Rest", true), ("A", true), ("E", true), ("O", true), ("U", true), ("M", true), ("Smile", true)]);
        let expected = [(b'A', "M"), (b'B', "E"), (b'C', "A"), (b'D', "A"), (b'E', "O"), (b'F', "U"), (b'G', "E"), (b'H', "E")];
        for (sound, name) in expected {
            assert_eq!(shown(&full, sound), Some((1, name.to_string())), "sound {}", sound as char);
        }
        assert_eq!(shown(&full, b'X'), None, "silence leaves the pose's own mouth");
        // Rest and one open mouth: it still opens and closes.
        let two = plan(&[("Rest", false), ("A", false), ("Open", true)]);
        assert_eq!(shown(&two, b'D'), Some((1, "Open".into())));
        assert_eq!(shown(&two, b'A'), Some((1, "Rest".into())));
        // Nothing but Rest: the vowels leave the pose alone.
        let rest = plan(&[("Rest", true), ("A", false)]);
        assert_eq!(shown(&rest, b'D'), None);
        assert_eq!(state(&full, &Mouth::Named("smile".into())), Some((1, 6)));
        assert_eq!(state(&full, &Mouth::Named("Gone".into())), None);
    }

    #[test]
    fn a_spoken_mouth_keeps_the_rest_of_the_face() {
        let keyed: FaceValues = vec![("eyeL".into(), FaceValue { s: Some(2.0), ..FaceValue::default() }), ("mouth".into(), FaceValue { s: Some(6.0), ..FaceValue::default() })];
        let spoken = with_state(Some(&keyed), "mouth", 3).unwrap();
        assert_eq!(spoken[0], keyed[0]);
        assert_eq!(spoken[1].1.s, Some(3.0));
        assert_eq!(with_state(Some(&keyed), "mouth", 0).unwrap()[1].1.s, None, "rest is left out");
        assert_eq!(with_state(None, "mouth", 0), None);
        assert_eq!(with_state(None, "mouth", 1).unwrap()[0].1.s, Some(1.0));
    }
}
