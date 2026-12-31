//! The 2D face rig (StykNowdz, docs/FACE-RIG.md): a figure's face definition (drawn features on its head's texture) and a
//! posed object's face values (`_stykFace`), which key and tween with the pose: states hold until the next key, the
//! numbers move with the tween. Mirrors src/face-rig.mjs (`readFace`, `featureValue`, `readFaceValues`, `interpolateFace`).

use std::sync::Arc;

use styk_doc::{Obj, Value};

/// The kinds of feature a face has.
pub const FACE_KINDS: [&str; 4] = ["eye", "brow", "mouth", "extra"];
/// At most this many features, and states per feature.
pub const FACE_FEATURES: usize = 24;
pub const FACE_STATES: usize = 24;

/// One feature's values as a pose stores them; a value left out is rest.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct FaceValue {
    /// State index (held between keys).
    pub s: Option<f64>,
    /// Look (-1..1).
    pub x: Option<f64>,
    pub y: Option<f64>,
    /// A brow's raise and tilt (-1..1).
    pub r: Option<f64>,
    pub a: Option<f64>,
    /// An extra's opacity (0..1).
    pub o: Option<f64>,
}

/// The tweened numbers, in the order a record writes them.
const NUMBERS: [&str; 5] = ["x", "y", "r", "a", "o"];

impl FaceValue {
    fn get(&self, key: &str) -> Option<f64> {
        match key {
            "s" => self.s,
            "x" => self.x,
            "y" => self.y,
            "r" => self.r,
            "a" => self.a,
            _ => self.o,
        }
    }

    fn set(&mut self, key: &str, value: Option<f64>) {
        match key {
            "s" => self.s = value,
            "x" => self.x = value,
            "y" => self.y = value,
            "r" => self.r = value,
            "a" => self.a = value,
            _ => self.o = value,
        }
    }

    fn is_empty(&self) -> bool {
        ["s", "x", "y", "r", "a", "o"].iter().all(|k| self.get(k).is_none())
    }
}

/// A posed object's `_stykFace`: per feature id, its values, in the order the record has them.
pub type FaceValues = Vec<(String, FaceValue)>;

/// `_stykFace` of an object record, as stored (numbers only; other entries are left out).
pub fn parse_values(value: Option<&Value>) -> Option<Arc<FaceValues>> {
    let map = value?.as_obj()?;
    let mut out = FaceValues::new();
    for (id, v) in map.iter() {
        let mut face = FaceValue::default();
        for key in ["s", "x", "y", "r", "a", "o"] {
            face.set(key, v.get(key).and_then(Value::as_f64).filter(|n| n.is_finite()));
        }
        out.push((id.to_string(), face));
    }
    Some(Arc::new(out))
}

/// `interpolateFace(a, b, t)`: between two keys states hold until the next key and the numbers move with `t` (already
/// eased). A missing value is rest (0); a value that comes out 0 is left out.
pub fn interpolate(a: Option<&FaceValues>, b: Option<&FaceValues>, t: f64) -> Option<FaceValues> {
    let Some(b) = b.filter(|_| t > 0.0) else { return a.cloned() };
    let empty = FaceValues::new();
    let a = a.unwrap_or(&empty);
    let find = |values: &FaceValues, id: &str| values.iter().find(|(k, _)| k == id).map(|(_, v)| *v);
    let mut ids: Vec<&str> = a.iter().map(|(id, _)| id.as_str()).collect();
    for (id, _) in b {
        if !ids.contains(&id.as_str()) {
            ids.push(id);
        }
    }
    let mut out = FaceValues::new();
    for id in ids {
        let (p, q) = (find(a, id).unwrap_or_default(), find(b, id).unwrap_or_default());
        let mut v = FaceValue::default();
        for key in NUMBERS {
            if p.get(key).is_none() && q.get(key).is_none() {
                continue;
            }
            let (f0, f1) = (p.get(key).unwrap_or(0.0), q.get(key).unwrap_or(0.0));
            let n = f0 + (f1 - f0) * t;
            if n != 0.0 {
                v.set(key, Some(n));
            }
        }
        let s = if t >= 1.0 { q.s } else { p.s };
        if s.is_some_and(|s| s != 0.0) {
            v.s = s;
        }
        if !v.is_empty() {
            out.push((id.to_string(), v));
        }
    }
    Some(out)
}

/// The `_stykFace` record of values: `{id: {x, y, r, a, o, s}}` in the order `interpolateFace` writes them.
pub fn record(values: &FaceValues) -> Value {
    let mut out = Obj::new();
    for (id, v) in values {
        let mut entry = Obj::new();
        for key in NUMBERS.into_iter().chain(["s"]) {
            if let Some(n) = v.get(key) {
                entry.set(key, Value::Num(n));
            }
        }
        out.set(id, Value::object(entry));
    }
    Value::object(out)
}

/// One feature of a face definition, as the editing commands and the drawing read it.
#[derive(Clone, Debug, Default)]
pub struct Feature {
    pub id: String,
    pub kind: String,
    /// The feature whose drawings it shows (`mirrorOf`), when it mirrors one.
    pub mirror_of: Option<String>,
    /// How many states its drawings have.
    pub states: usize,
    /// Those states' names.
    pub names: Vec<String>,
    /// StykNowdz: the feature it is linked with (`link`, a face from layers' paired right eye or brow: its left), which a
    /// linked change sets too ([`linked_with`]).
    pub link: Option<String>,
}

/// `readFace` for what the commands need: the features with their kinds, mirrors and state counts. `None` without a
/// usable feature.
pub fn read_features(face: &Value) -> Option<Vec<Feature>> {
    face.get("texture").and_then(Value::as_f64).filter(|t| t.fract() == 0.0)?;
    let mut features: Vec<Feature> = Vec::new();
    for f in face.get("features").and_then(Value::as_arr).unwrap_or(&[]) {
        let (Some(id), Some(kind)) = (f.get("id").and_then(Value::as_str), f.get("kind").and_then(Value::as_str)) else { continue };
        let good_id = (1..=40).contains(&id.len()) && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
        if features.len() >= FACE_FEATURES || !FACE_KINDS.contains(&kind) || !good_id || features.iter().any(|g| g.id == id) {
            continue;
        }
        let names: Vec<String> = f.get("states").and_then(Value::as_arr).unwrap_or(&[]).iter().take(FACE_STATES).map(|s| s.get("name").and_then(Value::as_str).unwrap_or("").to_string()).collect();
        let states = names.len();
        let link = matches!(kind, "eye" | "brow").then(|| f.get("link").and_then(Value::as_str).map(str::to_string)).flatten();
        features.push(Feature { id: id.into(), kind: kind.into(), mirror_of: f.get("mirrorOf").and_then(Value::as_str).map(str::to_string), states, names, link });
    }
    // A mirror shows another feature of the same kind that is not itself a mirror.
    let snapshot = features.clone();
    for f in &mut features {
        if let Some(of) = f.mirror_of.clone() {
            let ok = snapshot.iter().find(|g| g.id == of).is_some_and(|g| g.id != f.id && g.kind == f.kind && g.mirror_of.is_none());
            if !ok {
                f.mirror_of = None;
            }
        }
        // A link is with another feature of the same kind that is not itself linked.
        if let Some(with) = f.link.clone() {
            let ok = snapshot.iter().find(|g| g.id == with).is_some_and(|g| g.id != f.id && g.kind == f.kind && g.link.is_none());
            if !ok {
                f.link = None;
            }
        }
    }
    (!features.is_empty()).then_some(features)
}

/// Whether `a` and `b` are linked sides (one's `link` names the other): a linked change sets both.
pub fn linked_with(a: &Feature, b: &Feature) -> bool {
    a.link.as_deref() == Some(b.id.as_str()) || b.link.as_deref() == Some(a.id.as_str())
}

/// `drawingsOf`: the feature whose drawings `f` shows.
pub fn drawings_of<'a>(features: &'a [Feature], f: &'a Feature) -> &'a Feature {
    f.mirror_of.as_ref().and_then(|of| features.iter().find(|g| &g.id == of)).unwrap_or(f)
}

/// `featureValue`: one feature's values with its rest filled in: `[s, x, y, r, a, o]`.
pub fn feature_value(features: &[Feature], f: &Feature, v: Option<&FaceValue>) -> [f64; 6] {
    let v = v.copied().unwrap_or_default();
    let n = drawings_of(features, f).states.max(1) as f64;
    let num = |x: Option<f64>, d: f64| x.filter(|x| x.is_finite()).unwrap_or(d);
    [
        // `Math.round`
        (num(v.s, 0.0) + 0.5).floor().clamp(0.0, n - 1.0),
        num(v.x, 0.0).clamp(-1.0, 1.0),
        num(v.y, 0.0).clamp(-1.0, 1.0),
        num(v.r, 0.0).clamp(-1.0, 1.0),
        num(v.a, 0.0).clamp(-1.0, 1.0),
        num(v.o, if f.kind == "extra" { 0.0 } else { 1.0 }).clamp(0.0, 1.0),
    ]
}

/// `readFaceValues`: an object's values cleaned against its face: unknown features and fields go, rest values (0) are
/// left out, and nothing at all is `None`.
pub fn clean_values(features: &[Feature], values: &FaceValues) -> Option<FaceValues> {
    let mut out = FaceValues::new();
    for f in features {
        let Some((_, v)) = values.iter().find(|(id, _)| id == &f.id) else { continue };
        let mut keep = FaceValue::default();
        for key in ["s", "x", "y", "r", "a", "o"] {
            let Some(n) = v.get(key).filter(|n| n.is_finite()) else { continue };
            let n = match key {
                "s" => (n + 0.5).floor().max(0.0),
                "o" => n.clamp(0.0, 1.0),
                _ => n.clamp(-1.0, 1.0),
            };
            if n != 0.0 {
                keep.set(key, Some(n));
            }
        }
        if !keep.is_empty() {
            out.push((f.id.clone(), keep));
        }
    }
    (!out.is_empty()).then_some(out)
}

/// The record of cleaned values in `readFaceValues`'s order (`s, x, y, r, a, o`), as the editing commands store them.
pub fn stored_record(values: &FaceValues) -> Value {
    let mut out = Obj::new();
    for (id, v) in values {
        let mut entry = Obj::new();
        for key in ["s", "x", "y", "r", "a", "o"] {
            if let Some(n) = v.get(key) {
                entry.set(key, Value::Num(n));
            }
        }
        out.set(id, Value::object(entry));
    }
    Value::object(out)
}

// ------------------------------------------------------------ drawing the face on the stage

/// No picture (a drawing a state does not have).
pub const NO_IMAGE: u32 = u32::MAX;

/// One feature's drawings as the stage draws them (`readFace`'s numbers, clamped as it clamps them).
#[derive(Clone, Debug, Default)]
pub struct FeatureDrawing {
    /// Centre and size in UV units (v up), angle in degrees.
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub angle: f64,
    /// Each state's `under` (an eye's white) and `over` drawing: document images or [`NO_IMAGE`].
    pub states: Vec<[u32; 2]>,
    /// An eye's pupil: its picture, size (a fraction of the width) and how far it moves (fractions of width and height).
    pub pupil: Option<(u32, f64, [f64; 2])>,
    /// StykNowdz: the drawings are *layers*, pictures the texture's size painted on its UV layout (`layer: true`); the
    /// box shows its part of them, unturned and unflipped, and a pupil layer slides as a whole.
    pub layer: bool,
    /// StykNowdz: an eye's control bone (`control: {bone, parent}`, joint ids): the figure's indices of the bone and of
    /// the bone it hangs from (the head). Where the bone's tip has gone is where the eye looks ([`control_look`]).
    pub control: Option<[usize; 2]>,
    /// StykNowdz: a layer eye's single pupil (the tutorial's one iris on its own picture), drawn at a texture point.
    pub stamp: Option<Stamp>,
    /// StykNowdz: a layer brow's bend points (inner, middle, outer), each with its control bone ([`BendPoint`]).
    pub bend: [Option<BendPoint>; 3],
    /// StykNowdz: a right brow following the left brow's bones (`pairMirror`): its turn and its bends across mirror,
    /// so both brows pinch toward the nose together.
    pub mirror_aim: bool,
}

/// StykNowdz: one of a brow's bend points: where it is across the brow's box (0..1) and its control bone's joints (the
/// bone and the bone it hangs from). Where the bone's tip has gone bends the brow there ([`aims`]).
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct BendPoint {
    pub at: f64,
    pub joints: [usize; 2],
}

/// StykNowdz: what a feature's control bones add to its pose on the stage ([`aims`]).
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Aim {
    /// An eye's look (-1..1, across and up).
    pub look: [f64; 2],
    /// A brow's raise (-1..1, as a stored raise) and turn (radians, clockwise on screen).
    pub raise: f64,
    pub turn: f64,
    /// A brow's bend at its three points (inner, middle, outer): across and up, -1..1 ([`BROW_REACH`] of its length).
    pub bend: [[f64; 2]; 3],
}

/// How far a full raise or bend moves a layer brow, in its lengths (its box's width).
pub const BROW_REACH: f64 = 0.25;
/// How many slices a bent brow is drawn in: each follows the bend's curve, so they meet without gaps.
pub const BROW_SLICES: usize = 16;

/// StykNowdz: how far an eye or brow control bone has turned against the bone it hangs from (radians, clockwise on
/// screen, as figure space has y down) and how much it has stretched.
pub fn control_turn(bone: &crate::rig::SpatialFrame, parent: &crate::rig::SpatialFrame) -> (f64, f64) {
    let conj = |q: [f64; 4]| [-q[0], -q[1], -q[2], q[3]];
    let turned = crate::rig::quat_rotate(crate::rig::quat_multiply(conj(parent.q), bone.q), bone.axis);
    let (a, d) = ([bone.axis[0], bone.axis[1]], [turned[0], turned[1]]);
    let flat = |v: [f64; 2]| v[0].abs() + v[1].abs() < 1e-9;
    let angle = if flat(a) || flat(d) { 0.0 } else { styk_math::atan2(a[0] * d[1] - a[1] * d[0], a[0] * d[0] + a[1] * d[1]) };
    let stretch = if bone.stretch.is_finite() && bone.stretch > 0.0 { bone.stretch } else { 1.0 };
    (if angle.is_finite() { angle } else { 0.0 }, stretch)
}

/// StykNowdz: what each feature's control bones add on the stage, from the figure's joints (`frame`): an eye looks where
/// its bone's tip has gone; a brow turns as its bone turns and rises as it stretches, and bends at each bend point where
/// that point's bone's tip has gone.
pub fn aims(plan: &FacePlan, frame: &dyn Fn(usize) -> Option<crate::rig::SpatialFrame>) -> Vec<Aim> {
    let pair = |[bone, parent]: [usize; 2]| Some((frame(bone)?, frame(parent)?));
    plan.features.iter().zip(&plan.drawn).map(|(f, d)| {
        let mut aim = Aim::default();
        if let Some((bone, parent)) = d.control.and_then(pair) {
            if f.kind == "brow" {
                let (turn, stretch) = control_turn(&bone, &parent);
                aim.turn = turn;
                aim.raise = ((stretch - 1.0) / CONTROL_REACH).clamp(-1.0, 1.0);
            } else {
                aim.look = control_look(&bone, &parent);
            }
        }
        for (k, point) in d.bend.iter().enumerate() {
            if let Some((bone, parent)) = point.and_then(|p| pair(p.joints)) {
                aim.bend[k] = control_look(&bone, &parent);
            }
        }
        if d.mirror_aim {
            aim.turn = -aim.turn;
            for bend in &mut aim.bend {
                bend[0] = -bend[0];
            }
        }
        aim
    }).collect()
}

/// Where a single pupil goes on a layer eye: centred on `at` (a texture point, v up), its picture's painted part `crop`
/// (`[x0, y0, x1, y1]`, fractions of the picture, top down) of width over height `aspect`, `size` of the box wide.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Stamp {
    pub at: [f64; 2],
    pub crop: [f64; 4],
    pub aspect: f64,
}

/// How far an eye control bone's tip moves, in its own lengths, for a full look.
pub const CONTROL_REACH: f64 = 0.5;

/// StykNowdz: where an eye control bone's tip has gone since rest, as a look (-1..1, across and up): its turn against
/// the bone it hangs from (so turning the head turns no eye), and its stretch, applied to its rest direction. Figure
/// space has y down; half the bone's length is a full look ([`CONTROL_REACH`]).
pub fn control_look(bone: &crate::rig::SpatialFrame, parent: &crate::rig::SpatialFrame) -> [f64; 2] {
    let conj = |q: [f64; 4]| [-q[0], -q[1], -q[2], q[3]];
    let turn = crate::rig::quat_rotate(crate::rig::quat_multiply(conj(parent.q), bone.q), bone.axis);
    let stretch = if bone.stretch.is_finite() && bone.stretch > 0.0 { bone.stretch } else { 1.0 };
    let (dx, dy) = (turn[0] * stretch - bone.axis[0], turn[1] * stretch - bone.axis[1]);
    let look = |v: f64| if v.is_finite() { (v / CONTROL_REACH).clamp(-1.0, 1.0) } else { 0.0 };
    [look(dx), look(-dy)]
}

/// A face as a figure mesh draws it (`spatialMesh.face`): the texture slot it is painted on and that texture's size in
/// pixels, and its features.
#[derive(Clone, Debug, Default)]
pub struct FacePlan {
    pub slot: usize,
    pub size: [f64; 2],
    pub features: Vec<Feature>,
    pub drawn: Vec<FeatureDrawing>,
}

impl FacePlan {
    /// The face of a mesh, its drawings turned into document images by `image` (a record and the key path of its data URL).
    /// `index_of` finds a joint's index in the figure by its id (an eye's control bone).
    pub fn compile(face: &Value, textures: &[Value], image: &mut dyn FnMut(&Value, &[&str]) -> Option<u32>, index_of: &dyn Fn(u32) -> Option<u32>) -> Option<FacePlan> {
        let features = read_features(face)?;
        let slot = face.get("texture").and_then(Value::as_f64)? as usize;
        let texture = textures.get(slot)?;
        let size = [texture.get("width").and_then(Value::as_f64)?, texture.get("height").and_then(Value::as_f64)?];
        let records: Vec<&Value> = face.get("features").and_then(Value::as_arr).unwrap_or(&[]).iter().collect();
        let num = |v: Option<&Value>, d: f64| v.and_then(Value::as_f64).filter(|n| n.is_finite()).unwrap_or(d);
        let mut drawn = Vec::new();
        for f in &features {
            let record = records.iter().find(|r| r.get("id").and_then(Value::as_str) == Some(f.id.as_str()))?;
            let states = record.get("states").and_then(Value::as_arr).unwrap_or(&[]).iter().take(FACE_STATES)
                .map(|state| [if f.kind == "eye" { image(state, &["under"]) } else { None }.unwrap_or(NO_IMAGE), image(state, &["over"]).unwrap_or(NO_IMAGE)])
                .collect();
            let pupil = (f.kind == "eye").then(|| record.get("pupil")).flatten().and_then(|pupil| {
                // `image` takes field names to try on one record, not a path: the pupil's own `src`.
                let picture = image(pupil, &["src"])?;
                let range = pupil.get("range");
                Some((picture, num(pupil.get("size"), 0.45).clamp(0.05, 1.5), [num(range.and_then(|r| r.item(0)).as_ref(), 0.28).clamp(0.0, 1.0), num(range.and_then(|r| r.item(1)).as_ref(), 0.2).clamp(0.0, 1.0)]))
            });
            let layer = record.get("layer").and_then(Value::as_bool) == Some(true);
            let stamp = (layer && f.kind == "eye").then(|| record.get("pupil")).flatten().and_then(|pupil| {
                let list = |key: &str, n: usize| -> Option<Vec<f64>> {
                    let items = pupil.get(key)?.as_arr()?;
                    let out: Vec<f64> = items.iter().filter_map(Value::as_f64).filter(|v| v.is_finite()).collect();
                    (items.len() == n && out.len() == n).then_some(out)
                };
                let (at, crop) = (list("at", 2)?, list("crop", 4)?);
                let aspect = pupil.get("aspect").and_then(Value::as_f64).filter(|a| a.is_finite() && *a > 0.0)?.clamp(0.01, 100.0);
                let crop = [crop[0].clamp(0.0, 1.0), crop[1].clamp(0.0, 1.0), crop[2].clamp(0.0, 1.0), crop[3].clamp(0.0, 1.0)];
                (crop[2] > crop[0] && crop[3] > crop[1]).then_some(Stamp { at: [at[0].clamp(-1.0, 2.0), at[1].clamp(-1.0, 2.0)], crop, aspect })
            });
            let joints = |c: &Value| -> Option<[usize; 2]> {
                let joint = |key: &str| c.get(key).and_then(Value::as_f64).filter(|n| n.fract() == 0.0 && *n >= 0.0 && *n <= f64::from(u32::MAX)).and_then(|n| index_of(n as u32));
                Some([joint("bone")? as usize, joint("parent")? as usize])
            };
            let control = matches!(f.kind.as_str(), "eye" | "brow").then(|| record.get("control")).flatten().and_then(joints);
            let mut bend = [None; 3];
            if layer && f.kind == "brow" {
                for (k, point) in record.get("bend").and_then(Value::as_arr).unwrap_or(&[]).iter().take(3).enumerate() {
                    let at = point.get("at").and_then(Value::as_f64).filter(|a| a.is_finite());
                    bend[k] = at.zip(joints(point)).map(|(at, joints)| BendPoint { at: at.clamp(0.0, 1.0), joints });
                }
            }
            drawn.push(FeatureDrawing {
                x: num(record.get("x"), 0.5).clamp(-1.0, 2.0),
                y: num(record.get("y"), 0.5).clamp(-1.0, 2.0),
                w: num(record.get("w"), 0.1).clamp(0.001, 2.0),
                h: num(record.get("h"), 0.1).clamp(0.001, 2.0),
                angle: if layer { 0.0 } else { num(record.get("angle"), 0.0).clamp(-360.0, 360.0) },
                states,
                pupil,
                layer,
                control,
                stamp,
                bend,
                mirror_aim: f.kind == "brow" && record.get("pairMirror").and_then(Value::as_bool) == Some(true),
            });
        }
        Some(FacePlan { slot, size, features, drawn })
    }

    /// Which of the face's pictures document image `image` is, `[feature, part, state]`: `part` 0 a state's `under`
    /// drawing, 1 its `over`, 2 the pupil (Layout view, [`crate::layout::FacePicture`]). Drawings that share a picture are
    /// one image, so the first that has it says as much as the rest.
    pub fn picture_of(&self, image: u32) -> Option<[u32; 3]> {
        self.drawn.iter().enumerate().find_map(|(feature, drawing)| {
            let feature = feature as u32;
            let state = drawing.states.iter().enumerate().find_map(|(state, parts)| parts.iter().position(|&part| part == image).map(|part| [feature, part as u32, state as u32]));
            state.or_else(|| drawing.pupil.filter(|(pupil, ..)| *pupil == image).map(|_| [feature, 2, 0]))
        })
    }
}

/// A face's drawings for one pose: the document image it is painted on, and its decals in drawing order.
#[derive(Clone, Debug, Default)]
pub struct FaceDraw {
    pub image: u32,
    pub decals: Vec<Decal>,
}

/// One drawing laid over the faces that show the face's texture: `box_of` takes a texture coordinate (u, v) to the
/// feature's box (s, t: 0..1 across, top to bottom), and `picture` takes the box to the drawing's own (`[A, B, C, D]`:
/// `(s·A + B, t·C + D)`, the identity but for a pupil, which slides, and a layer, which shows its part of the picture).
/// An eye's pupil is cut to the white (`mask`, sampled where `mask_picture` takes the box); an extra fades (`opacity`).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Decal {
    pub image: u32,
    pub mask: u32,
    pub opacity: f32,
    pub box_of: [f64; 6],
    pub picture: [f64; 4],
    pub mask_picture: [f64; 4],
}

/// A picture's mapping that leaves the box as it is.
pub const WHOLE: [f64; 4] = [1.0, 0.0, 1.0, 0.0];

impl Decal {
    /// The box coordinates of a texture coordinate.
    pub fn at(&self, [u, v]: [f64; 2]) -> [f64; 2] {
        let m = self.box_of;
        [m[0] * u + m[1] * v + m[2], m[3] * u + m[4] * v + m[5]]
    }
}

/// `composeFace`'s drawings for a pose, in drawing order, as decals: for each feature its state's drawings (an eye's
/// white, its pupil cut to the white, then its lids), placed, turned and flipped as the composer places them; a brow
/// raised and tilted; an extra at its opacity, and not at all when hidden. `aims` adds to each feature's pose (by
/// feature, StykNowdz: what its control bones do, [`aims`]); empty for none. A layer brow raises by [`BROW_REACH`] of its
/// length, and a bent one is drawn in [`BROW_SLICES`] slices along its bend.
pub fn decals(plan: &FacePlan, values: Option<&FaceValues>, aims: &[Aim]) -> Vec<Decal> {
    let [width, height] = plan.size;
    let mut out = Vec::new();
    for (index, f) in plan.features.iter().enumerate() {
        let v = feature_value(&plan.features, f, values.and_then(|values| values.iter().find(|(id, _)| id == &f.id)).map(|(_, v)| v));
        let [s, look_x, look_y, raise, tilt, opacity] = v;
        let aim = aims.get(index).copied().unwrap_or_default();
        let (look_x, look_y) = ((look_x + aim.look[0]).clamp(-1.0, 1.0), (look_y + aim.look[1]).clamp(-1.0, 1.0));
        let raise = (raise + aim.raise).clamp(-1.0, 1.0);
        if f.kind == "extra" && opacity <= 0.0 {
            continue;
        }
        let source = drawings_of(&plan.features, f);
        let flip = source.id != f.id;
        let Some(drawing) = plan.features.iter().position(|g| g.id == source.id).map(|i| &plan.drawn[i]) else { continue };
        let at = &plan.drawn[index];
        let state = drawing.states.get(s as usize).copied().unwrap_or([NO_IMAGE; 2]);
        let (fw, fh) = (at.w * width, at.h * height);
        let (cos_a, sin_a) = (styk_math::cos(at.angle.to_radians()), styk_math::sin(at.angle.to_radians()));
        let brow = (f.kind == "brow").then(|| (raise * if at.layer { BROW_REACH * fw } else { 0.3 * fh }, (tilt * 18.0).to_radians() + aim.turn));
        // The composer's transform, undone: texture pixels to the box (`translate`, `rotate(-angle)`, a flip, a brow's
        // raise and tilt, then the drawing over -fw/2..fw/2, -fh/2..fh/2).
        let to_box = |u: f64, v: f64| -> [f64; 2] {
            let (qx, qy) = (u * width - at.x * width, height - v * height - (1.0 - at.y) * height);
            let (mut lx, mut ly) = (cos_a * qx - sin_a * qy, sin_a * qx + cos_a * qy);
            if flip {
                lx = -lx;
            }
            if let Some((lift, turn)) = brow {
                let (x, y) = (lx, ly + lift);
                let (c, s) = (styk_math::cos(turn), styk_math::sin(turn));
                (lx, ly) = (c * x + s * y, -s * x + c * y);
            }
            [(lx + fw / 2.0) / fw, (ly + fh / 2.0) / fh]
        };
        let (o, ux, vy) = (to_box(0.0, 0.0), to_box(1.0, 0.0), to_box(0.0, 1.0));
        let box_of = [ux[0] - o[0], vy[0] - o[0], o[0], ux[1] - o[1], vy[1] - o[1], o[1]];
        // A layer shows the box's part of a picture the texture's size (top to bottom, as the box).
        let layer = at.layer && !flip;
        let part = if layer { [at.w, at.x - at.w / 2.0, at.h, 1.0 - at.y - at.h / 2.0] } else { WHOLE };
        let plain = |image: u32, opacity: f64| Decal { image, mask: NO_IMAGE, opacity: opacity as f32, box_of, picture: part, mask_picture: WHOLE };
        let [under, over] = state;
        if f.kind == "eye" {
            if under != NO_IMAGE {
                out.push(plain(under, 1.0));
                if let (true, Some((pupil, size, range)), Some(stamp)) = (layer, drawing.pupil, drawing.stamp) {
                    // A single pupil: its painted part, `size` of the box wide, centred where the whites are, sliding by
                    // its look, cut to the whites' part.
                    let (cx, cy) = ((stamp.at[0] - (at.x - at.w / 2.0)) / at.w * fw, ((1.0 - stamp.at[1]) - (1.0 - at.y - at.h / 2.0)) / at.h * fh);
                    let (pw, ph) = (size * fw, size * fw / stamp.aspect);
                    let (left, top) = (cx + look_x * range[0] * fw - pw / 2.0, cy - look_y * range[1] * fh - ph / 2.0);
                    let [x0, y0, x1, y1] = stamp.crop;
                    let (cw, ch) = (x1 - x0, y1 - y0);
                    out.push(Decal { image: pupil, mask: under, opacity: 1.0, box_of, picture: [fw / pw * cw, x0 - left / pw * cw, fh / ph * ch, y0 - top / ph * ch], mask_picture: part });
                } else if let (true, Some((pupil, _, range))) = (layer, drawing.pupil) {
                    // A pupil layer slides as a whole, by its look across the box, cut to the white's part.
                    let (dx, dy) = (look_x * range[0] * at.w, -look_y * range[1] * at.h);
                    out.push(Decal { image: pupil, mask: under, opacity: 1.0, box_of, picture: [part[0], part[1] - dx, part[2], part[3] - dy], mask_picture: part });
                } else if let Some((pupil, size, range)) = drawing.pupil {
                    // The pupil slides inside the white; a flipped eye looks the same way on screen.
                    let lx = if flip { -look_x } else { look_x } * range[0] * fw;
                    let ly = -look_y * range[1] * fh;
                    let ps = size * fw;
                    let (left, top) = (fw / 2.0 + lx - ps / 2.0, fh / 2.0 + ly - ps / 2.0);
                    out.push(Decal { image: pupil, mask: under, opacity: 1.0, box_of, picture: [fw / ps, -left / ps, fh / ps, -top / ps], mask_picture: WHOLE });
                }
            }
            if over != NO_IMAGE {
                out.push(plain(over, 1.0));
            }
        } else if over != NO_IMAGE && layer && f.kind == "brow" && aim.bend.iter().any(|b| b[0] != 0.0 || b[1] != 0.0) {
            bent_brow(&mut out, over, box_of, part, &drawing.bend, &aim.bend, fw / fh);
        } else if over != NO_IMAGE {
            out.push(plain(over, if f.kind == "extra" { opacity } else { 1.0 }));
        }
    }
    out
}

/// A layer brow bent at its points, in [`BROW_SLICES`] slices across its box: each slice is the part of the brow
/// between two cuts, moved by the bend there (straight between the bend points, held past the first and last), so
/// neighbouring slices meet. `bend` is each point's bend (across and up, -1..1); `aspect` the box's width over height.
fn bent_brow(out: &mut Vec<Decal>, image: u32, box_of: [f64; 6], part: [f64; 4], points: &[Option<BendPoint>; 3], bend: &[[f64; 2]; 3], aspect: f64) {
    // Each point's offset in the box: across in its widths, down in its heights.
    let mut at: Vec<(f64, f64, f64)> = points.iter().zip(bend).filter_map(|(p, b)| p.map(|p| (p.at, b[0] * BROW_REACH, -b[1] * BROW_REACH * aspect))).collect();
    if at.is_empty() {
        return;
    }
    at.sort_by(|a, b| a.0.total_cmp(&b.0));
    let offset = |s: f64| -> (f64, f64) {
        let (first, last) = (at[0], at[at.len() - 1]);
        if s <= first.0 {
            return (first.1, first.2);
        }
        if s >= last.0 {
            return (last.1, last.2);
        }
        let k = at.windows(2).position(|w| s >= w[0].0 && s <= w[1].0).unwrap_or(0);
        let (a, b) = (at[k], at[k + 1]);
        let r = if b.0 > a.0 { (s - a.0) / (b.0 - a.0) } else { 0.0 };
        (a.1 + (b.1 - a.1) * r, a.2 + (b.2 - a.2) * r)
    };
    let [a, b, c, d, e, f] = box_of;
    for k in 0..BROW_SLICES {
        let (s0, s1) = (k as f64 / BROW_SLICES as f64, (k + 1) as f64 / BROW_SLICES as f64);
        let ((dx0, dy0), (dx1, dy1)) = (offset(s0), offset(s1));
        // Where the slice is now across the box, and how it slants: its own 0..1 across, the brow's 0..1 down.
        let (left, width, slant) = (s0 + dx0, (s1 + dx1) - (s0 + dx0), dy1 - dy0);
        if width < 1e-6 {
            continue;
        }
        let across = [a / width, b / width, (c - left) / width];
        let slice = [across[0], across[1], across[2], d - slant * across[0], e - slant * across[1], f - dy0 - slant * across[2]];
        out.push(Decal { image, mask: NO_IMAGE, opacity: 1.0, box_of: slice, picture: [part[0] * (s1 - s0), part[0] * s0 + part[1], part[2], part[3]], mask_picture: WHOLE });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn values(entries: &[(&str, FaceValue)]) -> FaceValues {
        entries.iter().map(|(id, v)| (id.to_string(), *v)).collect()
    }

    #[test]
    fn a_paired_side_is_linked_with_its_other_side_and_a_broken_link_is_dropped() {
        let face = styk_doc::json::parse(br#"{"texture":0,"features":[
            {"id":"eyeL","kind":"eye","states":[{},{}]},{"id":"eyeR","kind":"eye","states":[{},{}],"link":"eyeL"},
            {"id":"browL","kind":"brow","states":[{}]},{"id":"browR","kind":"brow","states":[{}],"link":"eyeL"},
            {"id":"mouth","kind":"mouth","states":[{}],"link":"eyeL"},{"id":"eyeX","kind":"eye","states":[{}],"link":"eyeR"}]}"#).unwrap();
        let features = read_features(&face).unwrap();
        let get = |id: &str| features.iter().find(|f| f.id == id).unwrap();
        assert_eq!(get("eyeR").link.as_deref(), Some("eyeL"));
        assert!(linked_with(get("eyeL"), get("eyeR")) && linked_with(get("eyeR"), get("eyeL")));
        assert_eq!(get("browR").link, None, "a brow is not linked with an eye");
        assert_eq!(get("mouth").link, None, "a mouth has no side");
        assert_eq!(get("eyeX").link, None, "not with a side that is itself linked");
        assert!(!linked_with(get("eyeL"), get("browL")));
    }

    #[test]
    fn between_keys_states_hold_and_numbers_tween() {
        let a = values(&[("eyeL", FaceValue { x: Some(-1.0), ..Default::default() })]);
        let b = values(&[("eyeL", FaceValue { x: Some(1.0), ..Default::default() }), ("mouth", FaceValue { s: Some(1.0), ..Default::default() })]);
        let mid = interpolate(Some(&a), Some(&b), 0.25).unwrap();
        assert_eq!(mid, values(&[("eyeL", FaceValue { x: Some(-0.5), ..Default::default() })]), "the mouth holds its rest state, at rest nothing is kept");
        let end = interpolate(Some(&a), Some(&b), 1.0).unwrap();
        assert_eq!(end[1], ("mouth".to_string(), FaceValue { s: Some(1.0), ..Default::default() }), "at the next key its state");
        assert_eq!(interpolate(Some(&a), Some(&b), 0.0), Some(a.clone()), "at the key itself, the key");
        assert_eq!(interpolate(None, None, 0.5), None);
    }

    #[test]
    fn values_are_cleaned_against_the_face() {
        let features = vec![
            Feature { id: "eyeL".into(), kind: "eye".into(), mirror_of: None, states: 3, link: None, names: Vec::new() },
            Feature { id: "eyeR".into(), kind: "eye".into(), mirror_of: Some("eyeL".into()), states: 0, link: None, names: Vec::new() },
        ];
        let stored = values(&[("eyeR", FaceValue { s: Some(1.6), x: Some(4.0), y: Some(0.0), ..Default::default() }), ("ghost", FaceValue { s: Some(1.0), ..Default::default() })]);
        let clean = clean_values(&features, &stored).unwrap();
        assert_eq!(clean, values(&[("eyeR", FaceValue { s: Some(2.0), x: Some(1.0), ..Default::default() })]));
        // A mirror counts the states of the feature it shows.
        assert_eq!(feature_value(&features, &features[1], Some(&FaceValue { s: Some(9.0), ..Default::default() }))[0], 2.0);
        assert_eq!(feature_value(&features, &features[0], None), [0.0, 0.0, 0.0, 0.0, 0.0, 1.0]);
        assert!(clean_values(&features, &values(&[("eyeL", FaceValue { x: Some(0.0), ..Default::default() })])).is_none(), "rest stores nothing");
    }

    fn face_plan() -> FacePlan {
        let features = vec![
            Feature { id: "eyeL".into(), kind: "eye".into(), mirror_of: None, states: 2, link: None, names: Vec::new() },
            Feature { id: "eyeR".into(), kind: "eye".into(), mirror_of: Some("eyeL".into()), states: 0, link: None, names: Vec::new() },
            Feature { id: "blush".into(), kind: "extra".into(), mirror_of: None, states: 1, link: None, names: Vec::new() },
        ];
        let eye = FeatureDrawing { x: 0.25, y: 0.75, w: 0.2, h: 0.1, angle: 0.0, states: vec![[1, 2], [3, 4]], pupil: Some((5, 0.5, [0.25, 0.2])), layer: false, control: None, stamp: None, bend: [None; 3], mirror_aim: false };
        let right = FeatureDrawing { x: 0.75, y: 0.75, w: 0.2, h: 0.1, angle: 0.0, states: Vec::new(), pupil: None, layer: false, control: None, stamp: None, bend: [None; 3], mirror_aim: false };
        let blush = FeatureDrawing { x: 0.5, y: 0.5, w: 0.5, h: 0.1, angle: 0.0, states: vec![[NO_IMAGE, 6]], pupil: None, layer: false, control: None, stamp: None, bend: [None; 3], mirror_aim: false };
        FacePlan { slot: 0, size: [100.0, 200.0], features, drawn: vec![eye, right, blush] }
    }

    #[test]
    fn a_picture_is_found_by_what_it_is_of_the_face() {
        let plan = face_plan();
        assert_eq!([1, 2, 3, 4, 5, 6].map(|image| plan.picture_of(image)), [Some([0, 0, 0]), Some([0, 1, 0]), Some([0, 0, 1]), Some([0, 1, 1]), Some([0, 2, 0]), Some([2, 1, 0])]);
        assert_eq!(plan.picture_of(7), None);
    }

    #[test]
    fn a_face_draws_its_state_as_decals_in_the_composers_order() {
        let plan = face_plan();
        let rest = decals(&plan, None, &[]);
        // The left eye: white, pupil cut to the white, lids; the right eye the same drawings, flipped; the blush hidden.
        assert_eq!(rest.iter().map(|d| (d.image, d.mask)).collect::<Vec<_>>(), vec![(1, NO_IMAGE), (5, 1), (2, NO_IMAGE), (1, NO_IMAGE), (5, 1), (2, NO_IMAGE)]);
        // The left eye's box is centred on its place on the texture (v up), across 0..1.
        let eye = rest[0];
        let centre = eye.at([0.25, 0.75]);
        assert!((centre[0] - 0.5).abs() < 1e-12 && (centre[1] - 0.5).abs() < 1e-12);
        let corner = eye.at([0.15, 0.8]);
        assert!(corner[0].abs() < 1e-12 && corner[1].abs() < 1e-12, "top left: {corner:?}");
        // The right eye is the left one flipped: its left edge shows the drawing's right.
        let right = rest[3].at([0.65, 0.75]);
        assert!((right[0] - 1.0).abs() < 1e-12, "{right:?}");
        // A look to the side slides the pupil the same way on screen in both eyes.
        let looking = values(&[("eyeL", FaceValue { x: Some(1.0), ..Default::default() }), ("eyeR", FaceValue { x: Some(1.0), ..Default::default() })]);
        let moved = decals(&plan, Some(&looking), &[]);
        let pupil_x = |d: &Decal, u: f64| { let [s, _] = d.at([u, 0.75]); s * d.picture[0] + d.picture[1] };
        assert!(pupil_x(&moved[1], 0.25) < pupil_x(&rest[1], 0.25), "the left pupil's drawing moves right on the texture");
        // The second state, and the blush shown at half.
        let shown = values(&[("eyeL", FaceValue { s: Some(1.0), ..Default::default() }), ("blush", FaceValue { o: Some(0.5), ..Default::default() })]);
        let later = decals(&plan, Some(&shown), &[]);
        assert_eq!((later[0].image, later.last().unwrap().image, later.last().unwrap().opacity), (3, 6, 0.5));
    }

    /// StykNowdz: a face of layers, pictures the texture's size painted on its UV layout. Each eye's box shows its part
    /// of the whites and the lids, and the iris layer slides as a whole, cut to the whites' part.
    #[test]
    fn a_layer_shows_its_part_of_a_picture_the_textures_size_and_its_iris_slides() {
        let features = vec![
            Feature { id: "eyeL".into(), kind: "eye".into(), mirror_of: None, states: 1, link: None, names: Vec::new() },
            Feature { id: "eyeR".into(), kind: "eye".into(), mirror_of: None, states: 1, link: None, names: Vec::new() },
        ];
        // The eyes' boxes: the left one over u 0.6..0.8 and v 0.6..0.7 (v up), the right one across the middle.
        let left = FeatureDrawing { x: 0.7, y: 0.65, w: 0.2, h: 0.1, angle: 0.0, states: vec![[1, 2]], pupil: Some((5, 1.0, [0.25, 0.5])), layer: true, control: None, stamp: None, bend: [None; 3], mirror_aim: false };
        let right = FeatureDrawing { x: 0.3, ..left.clone() };
        let plan = FacePlan { slot: 0, size: [100.0, 200.0], features, drawn: vec![left, right] };
        let rest = decals(&plan, None, &[]);
        assert_eq!(rest.iter().map(|d| (d.image, d.mask)).collect::<Vec<_>>(), vec![(1, NO_IMAGE), (5, 1), (2, NO_IMAGE), (1, NO_IMAGE), (5, 1), (2, NO_IMAGE)]);
        // A texture point shows the same point of every layer: the picture is where the texture is (top to bottom).
        let picture = |d: &Decal, m: [f64; 4], uv: [f64; 2]| { let [s, t] = d.at(uv); [s * m[0] + m[1], t * m[2] + m[3]] };
        for d in &rest[..3] {
            let [a, b] = picture(d, d.picture, [0.65, 0.62]);
            assert!((a - 0.65).abs() < 1e-12 && (b - 0.38).abs() < 1e-12, "{a} {b}");
            assert!(d.at([0.5, 0.62])[0] < 0.0, "the left eye's box leaves out the right eye's half");
        }
        // The whites under the iris are sampled where the texture is, too.
        let [a, b] = picture(&rest[1], rest[1].mask_picture, [0.65, 0.62]);
        assert!((a - 0.65).abs() < 1e-12 && (b - 0.38).abs() < 1e-12);
        // A look all the way right slides the left iris a quarter of the box's width (0.05 of the texture) right: the
        // texture shows what the layer has 0.05 to the left.
        let looking = values(&[("eyeL", FaceValue { x: Some(1.0), y: Some(1.0), ..Default::default() })]);
        let moved = decals(&plan, Some(&looking), &[]);
        let [a, b] = picture(&moved[1], moved[1].picture, [0.65, 0.62]);
        assert!((a - 0.60).abs() < 1e-12 && (b - 0.43).abs() < 1e-12, "up by half the box's height: {a} {b}");
        assert_eq!(moved[1].mask_picture, rest[1].mask_picture, "the whites stay put");
        assert_eq!(moved[4].picture, rest[4].picture, "the right eye looks ahead");
    }

    /// StykNowdz: an eye control bone looks where its tip has gone: turned against its head, or stretched.
    #[test]
    fn an_eye_control_bone_looks_where_its_tip_has_gone() {
        use crate::rig::SpatialFrame;
        let up = [0.0, -1.0, 0.0]; // figure space has y down
        let still = SpatialFrame { q: [0.0, 0.0, 0.0, 1.0], axis: up, stretch: 1.0, ..Default::default() };
        let near = |a: [f64; 2], b: [f64; 2]| assert!((a[0] - b[0]).abs() < 1e-12 && (a[1] - b[1]).abs() < 1e-12, "{a:?} != {b:?}");
        near(control_look(&still, &still), [0.0, 0.0]);
        // Turned 30° about the view: the tip goes half its length across (a full look) and dips a little.
        let half = (15f64).to_radians();
        let turned = SpatialFrame { q: [0.0, 0.0, half.sin(), half.cos()], ..still };
        let look = control_look(&turned, &still);
        assert!((look[0] - 1.0).abs() < 1e-12 && look[1] < 0.0 && look[1] > -0.3, "{look:?}");
        // The head turned with it: no look.
        near(control_look(&turned, &turned), [0.0, 0.0]);
        // Stretched to 1.25 of its length: a quarter of its length up, half a look.
        near(control_look(&SpatialFrame { stretch: 1.25, ..still }, &still), [0.0, 0.5]);
        // Added to the stored look on the stage, held to -1..1.
        let features = vec![Feature { id: "eyeL".into(), kind: "eye".into(), mirror_of: None, states: 1, link: None, names: Vec::new() }];
        let eye = FeatureDrawing { x: 0.5, y: 0.5, w: 0.2, h: 0.1, angle: 0.0, states: vec![[1, NO_IMAGE]], pupil: Some((5, 1.0, [0.25, 0.5])), layer: true, control: Some([3, 2]), stamp: None, bend: [None; 3], mirror_aim: false };
        let plan = FacePlan { slot: 0, size: [100.0, 100.0], features, drawn: vec![eye] };
        let aimed = decals(&plan, None, &[Aim { look: [0.5, 0.0], ..Default::default() }]);
        let looked = decals(&plan, Some(&values(&[("eyeL", FaceValue { x: Some(0.5), ..Default::default() })])), &[]);
        assert_eq!(aimed[1].picture, looked[1].picture, "a control's look is the same as a stored one");
        let both = decals(&plan, Some(&values(&[("eyeL", FaceValue { x: Some(0.8), ..Default::default() })])), &[Aim { look: [0.8, 0.0], ..Default::default() }]);
        let full = decals(&plan, Some(&values(&[("eyeL", FaceValue { x: Some(1.0), ..Default::default() })])), &[]);
        assert_eq!(both[1].picture, full[1].picture, "held to a full look");
    }

    /// StykNowdz: a single pupil on a layer eye (the tutorial's) is drawn trimmed to its painted part, centred where
    /// the eye's whites are, sliding by its look and cut to the whites.
    #[test]
    fn a_single_pupil_sits_in_the_middle_of_the_whites_and_slides() {
        let features = vec![Feature { id: "eyeL".into(), kind: "eye".into(), mirror_of: None, states: 1, link: None, names: Vec::new() }];
        // The box: u 0.6..0.8, v 0.6..0.7 on a 100 × 200 texture (20 × 20 px). The whites' middle: u 0.7, v 0.64. The
        // pupil's painted part: the middle half of its picture, square; half the box wide (10 px).
        let stamp = Stamp { at: [0.7, 0.64], crop: [0.25, 0.25, 0.75, 0.75], aspect: 1.0 };
        let eye = FeatureDrawing { x: 0.7, y: 0.65, w: 0.2, h: 0.1, angle: 0.0, states: vec![[1, NO_IMAGE]], pupil: Some((5, 0.5, [0.25, 0.5])), layer: true, control: None, stamp: Some(stamp), bend: [None; 3], mirror_aim: false };
        let plan = FacePlan { slot: 0, size: [100.0, 200.0], features, drawn: vec![eye] };
        let picture = |d: &Decal, m: [f64; 4], uv: [f64; 2]| { let [s, t] = d.at(uv); [s * m[0] + m[1], t * m[2] + m[3]] };
        let near = |a: [f64; 2], b: [f64; 2]| assert!((a[0] - b[0]).abs() < 1e-9 && (a[1] - b[1]).abs() < 1e-9, "{a:?} != {b:?}");
        let rest = decals(&plan, None, &[]);
        // The whites' middle shows the middle of the pupil's painted part; 5 px to the right, its right edge.
        near(picture(&rest[1], rest[1].picture, [0.7, 0.64]), [0.5, 0.5]);
        near(picture(&rest[1], rest[1].picture, [0.75, 0.64]), [0.75, 0.5]);
        assert_eq!(rest[1].mask_picture, rest[0].picture, "cut to the whites where they are");
        // Looking right moves it a quarter of the box (5 px) right: the whites' middle now shows its left edge.
        let looking = values(&[("eyeL", FaceValue { x: Some(1.0), ..Default::default() })]);
        near(picture(&decals(&plan, Some(&looking), &[])[1], decals(&plan, Some(&looking), &[])[1].picture, [0.7, 0.64]), [0.25, 0.5]);
    }

    /// An eye read from its record (as the stage reads it) has its pupil: the pupil's picture is the `src` of `pupil`.
    /// (`image` tries field names on one record; it is not a path.)
    #[test]
    fn an_eye_read_from_its_record_keeps_its_pupil() {
        let face = styk_doc::json::parse(br#"{"texture":0,"features":[{"id":"eyeL","kind":"eye","x":0.5,"y":0.5,"w":0.2,"h":0.1,"layer":true,
            "states":[{"name":"Open","under":"whites"}],"pupil":{"src":"iris","size":1,"range":[0.3,0.3]}}]}"#).unwrap();
        let textures = vec![styk_doc::json::parse(br#"{"width":100,"height":100}"#).unwrap()];
        let names = ["whites", "iris"];
        let mut image = |v: &Value, keys: &[&str]| keys.iter().find_map(|k| v.get(*k).and_then(Value::as_str)).and_then(|s| names.iter().position(|n| *n == s)).map(|i| i as u32 + 1);
        let plan = FacePlan::compile(&face, &textures, &mut image, &|_| None).expect("a face");
        assert_eq!(plan.drawn[0].pupil.map(|p| p.0), Some(2), "the iris picture");
        let drawn = decals(&plan, None, &[]);
        assert_eq!(drawn.iter().map(|d| (d.image, d.mask)).collect::<Vec<_>>(), vec![(1, NO_IMAGE), (2, 1)], "the whites, then the iris cut to them");
    }

    /// StykNowdz: a brow's control bone turns it as it turns and raises it as it stretches.
    #[test]
    fn a_brow_control_turns_as_it_turns_and_rises_as_it_stretches() {
        use crate::rig::SpatialFrame;
        let still = SpatialFrame { q: [0.0, 0.0, 0.0, 1.0], axis: [0.0, -1.0, 0.0], stretch: 1.0, ..Default::default() };
        let half = (15f64).to_radians();
        let turned = SpatialFrame { q: [0.0, 0.0, half.sin(), half.cos()], ..still };
        let (turn, stretch) = control_turn(&turned, &still);
        assert!((turn - (30f64).to_radians()).abs() < 1e-12 && stretch == 1.0, "{turn} {stretch}");
        assert_eq!(control_turn(&turned, &turned).0, 0.0, "the head turned with it");
        // A brow with its bone (joints 1, 0): stretched to 1.25 is half a raise.
        let features = vec![Feature { id: "browL".into(), kind: "brow".into(), mirror_of: None, states: 1, link: None, names: Vec::new() }];
        let brow = FeatureDrawing { x: 0.5, y: 0.5, w: 0.4, h: 0.1, states: vec![[NO_IMAGE, 7]], layer: true, control: Some([1, 0]), ..Default::default() };
        let plan = FacePlan { slot: 0, size: [100.0, 100.0], features, drawn: vec![brow] };
        let frames = [still, SpatialFrame { stretch: 1.25, ..still }];
        let aim = aims(&plan, &|i| frames.get(i).copied())[0];
        assert!((aim.raise - 0.5).abs() < 1e-12 && aim.turn == 0.0, "{aim:?}");
        // A right brow following the left's bone turns the other way.
        let tilted = [still, SpatialFrame { q: [0.0, 0.0, half.sin(), half.cos()], ..still }];
        assert!((aims(&plan, &|i| tilted.get(i).copied())[0].turn - (30f64).to_radians()).abs() < 1e-12);
        let mirrored = FacePlan { drawn: vec![FeatureDrawing { mirror_aim: true, ..plan.drawn[0].clone() }], ..plan.clone() };
        assert!((aims(&mirrored, &|i| tilted.get(i).copied())[0].turn + (30f64).to_radians()).abs() < 1e-12);
    }

    /// StykNowdz: a layer brow bent at its middle point arches there; its ends stay, and the slices meet.
    #[test]
    fn a_bent_brow_arches_where_its_middle_point_is_pulled_up() {
        let features = vec![Feature { id: "browL".into(), kind: "brow".into(), mirror_of: None, states: 1, link: None, names: Vec::new() }];
        let point = |at: f64| Some(BendPoint { at, joints: [0, 0] });
        // The box: u 0.3..0.7, v 0.45..0.55 on a 100 × 100 texture (40 × 10 px).
        let brow = FeatureDrawing { x: 0.5, y: 0.5, w: 0.4, h: 0.1, states: vec![[NO_IMAGE, 7]], layer: true, bend: [point(0.0), point(0.5), point(1.0)], ..Default::default() };
        let plan = FacePlan { slot: 0, size: [100.0, 100.0], features, drawn: vec![brow] };
        let picture = |decals: &[Decal], uv: [f64; 2]| decals.iter().find_map(|d| {
            let [s, t] = d.at(uv);
            ((0.0..=1.0).contains(&s) && (0.0..=1.0).contains(&t)).then(|| [s * d.picture[0] + d.picture[1], t * d.picture[2] + d.picture[3]])
        });
        let near = |a: Option<[f64; 2]>, b: [f64; 2]| { let a = a.expect("shown"); assert!((a[0] - b[0]).abs() < 1e-9 && (a[1] - b[1]).abs() < 1e-9, "{a:?} != {b:?}"); };
        let rest = decals(&plan, None, &[]);
        assert_eq!(rest.len(), 1, "unbent, one picture");
        // The middle point pulled all the way up: a quarter of the brow's length (10 px, a box's height) up there.
        let arched = decals(&plan, None, &[Aim { bend: [[0.0; 2], [0.0, 1.0], [0.0; 2]], ..Default::default() }]);
        assert_eq!(arched.len(), BROW_SLICES);
        near(picture(&arched, [0.5, 0.6]), [0.5, 0.5]);
        assert!(picture(&arched, [0.5, 0.5]).is_none_or(|p| p[1] > 0.55), "the brow's middle has left its place");
        near(picture(&arched, [0.3, 0.5]), [0.3, 0.5]);
        near(picture(&arched, [0.7, 0.5]), [0.7, 0.5]);
        // Halfway between the inner end and the middle, halfway up.
        near(picture(&arched, [0.4, 0.55]), [0.4, 0.5]);
    }
}
