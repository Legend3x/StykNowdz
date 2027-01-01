//! StykNowdz, one 3D scene on the stage (docs/LAYOUT-VIEW.md, "One 3D scene on the stage"): every 3D Nowdz model is
//! seen through the scene camera with true perspective, as Layout view shows it, and the models on one layer share one
//! depth, so the nearer hides the farther wherever they overlap: a character behind a counter, through a doorway, inside
//! a room.
//!
//! The stage places an object at a distance by its layer's parallax after it is built: moved by its offset and scaled
//! about the camera's centre by its push-in scale (drawlist `translations` and [`crate::drawlist::Push`]). So a model's
//! camera is set up in the object's own space before that: its centre is where the camera's centre comes from (the
//! centre less the offset), and its strength is how much bigger the object shows (the camera's own push times the
//! object's) over how far the camera stands from the stage. Seen so, a model's point at depth `z` toward the viewer is
//! `L - z` from the camera in the object's own units (`L`, the camera's distance there) and `d` times that in the
//! world, `d` the distance of the object's layer (and its own depth) over the stage's. A point's depth on the stage is
//! `z / (1 - z / L)` (the perspective depth of [`crate::spatial::Camera`]), which is `L² / (L - z) - L`: one over its
//! distance, made larger and moved. Its depth shared with the other models of its layer is then one over its distance in
//! the world, `(1 + u / L) / (d L)` for its depth `u` on the stage: nearer is larger, in the same measure for every model
//! of the layer ([`SceneDepth`]), and a depth run of all their faces orders them as one.
//!
//! Only models 3D Nowdz made take part ([`crate::spatial::MeshPlan::scene`]): the 3D figures StykAnimate documents
//! hold keep their own perspective (or none) and their own depth runs, as the recorded fixtures have them. Nothing new
//! is stored: an older version draws the same file as it did.

use std::collections::HashMap;

use crate::doc::{Document, Figure};
use crate::eval::Frame;
use crate::parallax::{deepened, stage_distance, DEFAULT_LENS};
use crate::spatial::Camera;

/// How a 3D Nowdz model's depths on the stage compare with those of the other models on its layer: its depth `d`
/// (a vertex's [`crate::spatial::MeshGeometry::depth`]) is `a + b·d` in their common measure, larger nearer.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SceneDepth {
    /// The layer the model is on (its place in the layer order; 0 without layers): models share depth on one layer.
    pub layer: u32,
    pub a: f64,
    pub b: f64,
    /// How much the model's layer (and its own depth) follows the camera: one over its distance from the camera over
    /// the stage's ([`SceneSpace`]).
    pub response: f64,
}

impl SceneDepth {
    /// A depth of the model in the common measure of its layer.
    pub fn of(&self, depth: f32) -> f64 {
        self.a + self.b * f64::from(depth)
    }
}

/// StykNowdz, shadows across models (docs/LAYOUT-VIEW.md, "Shadows across models"): a 3D Nowdz model's view space, where
/// its toon shading and its own cast shadows are worked out (x and y as on the stage, z toward the viewer, in its units
/// before its scale, turned with the figure and the camera's swing), placed in the world the models of its layer share.
/// That world looks along the camera from it, one unit a unit of the stage at the stage's distance: a point `p` of the
/// object's own space (`root + scale · v` across, `scale · v_z` toward the viewer) seen through its camera stands
/// `(p - c) / r` from the camera, `c` the camera in the object's space (its centre, `1 / k` before the stage) and `r` its
/// layer's response, so every model's view space is that world moved and scaled, its axes the same.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SceneSpace {
    /// The layer the model is on (models share a world on one layer, as they share depth).
    pub layer: u32,
    /// Where the model's view-space origin stands in the world, and how big one of its units is there.
    pub origin: [f64; 3],
    pub scale: f64,
}

impl SceneSpace {
    /// The space of a model seen through `camera`, its depths compared as `depth` says, standing at `root` at `scale`.
    pub fn of(camera: &Camera, depth: &SceneDepth, root: [f64; 2], scale: f64) -> Option<SceneSpace> {
        let r = depth.response;
        let space = SceneSpace { layer: depth.layer, origin: [(root[0] - camera.root[0]) / r, (root[1] - camera.root[1]) / r, (camera.lift - 1.0 / camera.k) / r], scale: scale / r };
        (space.origin.iter().all(|v| v.is_finite()) && space.scale.is_finite() && space.scale != 0.0).then_some(space)
    }

    /// A view-space point of the model in the world.
    pub fn world(&self, v: [f64; 3]) -> [f64; 3] {
        std::array::from_fn(|k| self.origin[k] + self.scale * v[k])
    }

    /// A point of the world in the model's view space.
    pub fn view(&self, w: [f64; 3]) -> [f64; 3] {
        std::array::from_fn(|k| (w[k] - self.origin[k]) / self.scale)
    }

    /// A view-space direction (a light) in the world: the same, turned round when the model is mirrored by its scale.
    pub fn direction(&self, d: [f64; 3]) -> [f64; 3] {
        let sign = self.scale.signum();
        d.map(|x| x * sign)
    }
}

/// Whether a figure (its `_styk`) is a model 3D Nowdz made: one that keeps its source (`modelSource`), or a prop let go of
/// one (`looseProp`, src/prop-let-go.mjs), which is seen through the same camera as the hand it left.
pub fn made_in_3d_nowdz(styk: &styk_doc::Value) -> bool {
    crate::spatial::swaps_snap(styk) || styk.get("looseProp").is_some_and(styk_doc::Value::truthy)
}

/// Whether the figure is a model 3D Nowdz made, which the scene camera sees and which shares depth on its layer.
pub fn is_member(figure: &Figure) -> bool {
    figure.mesh.as_ref().is_some_and(|mesh| mesh.scene)
}

/// What a 3D Nowdz model is given of the shadows its layer's models cast on each other ([`crate::spatial::MeshContext`]):
/// where it stands in their world, and the triangles of the others that may cast a shadow on it there ([`falling_on`]).
#[derive(Clone, Copy, Debug)]
pub struct Shadows<'a> {
    pub space: SceneSpace,
    pub falling: &'a [crate::recast::Foreign],
    /// The model as posed already for this build or the one before it, where only its faces are left to make.
    pub posed: Option<&'a std::sync::Arc<crate::spatial::Posed>>,
    /// Only what the model brings to the shadows is wanted ([`ShadowShare`]), none of its faces.
    pub only: bool,
}

/// What a 3D Nowdz model brings to its layer's shadows, in the world they share: its triangles whose parts cast shadows
/// (3D Nowdz's Cast shadows), its light now, as its toon shading has it, and the box it fills.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct ShadowShare {
    pub layer: u32,
    pub casting: Vec<[[f64; 3]; 3]>,
    pub light: [f64; 3],
    pub bounds: [[f64; 3]; 2],
}

impl ShadowShare {
    /// From the mesh's view-space points (`view`, three per point), its triangles and its light now.
    pub(crate) fn of(space: SceneSpace, toon: &crate::toon::ToonPlan, indices: &[u32], view: &[f64], light: [f64; 3]) -> ShadowShare {
        let at = |v: u32| space.world([view[v as usize * 3], view[v as usize * 3 + 1], view[v as usize * 3 + 2]]);
        let casting = (0..toon.casts.len()).filter(|&t| toon.casts[t]).map(|t| [at(indices[t * 3]), at(indices[t * 3 + 1]), at(indices[t * 3 + 2])]).collect();
        let mut bounds = [[f64::INFINITY; 3], [f64::NEG_INFINITY; 3]];
        for v in 0..view.len() / 3 {
            let p = at(v as u32);
            for k in 0..3 {
                bounds[0][k] = bounds[0][k].min(p[k]);
                bounds[1][k] = bounds[1][k].max(p[k]);
            }
        }
        ShadowShare { layer: space.layer, casting, light: space.direction(light), bounds }
    }
}

/// The triangles of the other models on `receiver`'s layer (`others`) whose shadow, cast along the receiver's light,
/// may fall on it: those over its box seen along that light, and nearer the light than some of it. The rest cannot
/// shade it, so a model far from a character is not cut by its every triangle. Each comes with its place among all
/// that `others` cast on the layer, the same from one frame to the next, whichever of them fall on it.
pub fn falling_on(receiver: &ShadowShare, others: &[&ShadowShare]) -> Vec<crate::recast::Foreign> {
    let light = receiver.light;
    let length = styk_math::norm(&light);
    if length.is_nan() || length <= 0.0 || receiver.bounds[0][0] > receiver.bounds[1][0] {
        return Vec::new();
    }
    let light = light.map(|x| x / length);
    let cross = |p: [f64; 3], q: [f64; 3]| [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
    let dot = |p: [f64; 3], q: [f64; 3]| p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
    let helper = if light[1].abs() < 0.9 { [0.0, 1.0, 0.0] } else { [1.0, 0.0, 0.0] };
    let u = {
        let u = cross(light, helper);
        let l = styk_math::norm(&u);
        u.map(|x| x / l)
    };
    let w = cross(light, u);
    // The receiver's box seen along the light, and how far toward the light its farthest corner reaches.
    let [lo, hi] = receiver.bounds;
    let (mut box_u, mut box_w, mut back) = ([f64::INFINITY, f64::NEG_INFINITY], [f64::INFINITY, f64::NEG_INFINITY], f64::INFINITY);
    for corner in 0..8 {
        let p = [if corner & 1 == 0 { lo[0] } else { hi[0] }, if corner & 2 == 0 { lo[1] } else { hi[1] }, if corner & 4 == 0 { lo[2] } else { hi[2] }];
        let (a, b) = (dot(p, u), dot(p, w));
        box_u = [box_u[0].min(a), box_u[1].max(a)];
        box_w = [box_w[0].min(b), box_w[1].max(b)];
        back = back.min(dot(p, light));
    }
    let (mut out, mut first) = (Vec::new(), 0);
    for other in others.iter().filter(|o| o.layer == receiver.layer && !std::ptr::eq(**o, receiver)) {
        for (i, t) in (first..).zip(&other.casting) {
            // Most fall beside it: each way is weighed only when the one before leaves it over the box.
            let span = |way: [f64; 3]| {
                let v = [dot(t[0], way), dot(t[1], way), dot(t[2], way)];
                [v[0].min(v[1]).min(v[2]), v[0].max(v[1]).max(v[2])]
            };
            let beside = |way: [f64; 3], over: [f64; 2]| { let s = span(way); s[1] < over[0] || s[0] > over[1] };
            if beside(u, box_u) || beside(w, box_w) || span(light)[1] <= back {
                continue;
            }
            out.push((i, *t));
        }
        first += other.casting.len() as u32;
    }
    out
}

/// A number that changes whenever the triangles do (a hash of their bits), for a kept build to tell whether the
/// shadows that fell on it are the ones falling now; 0 for none.
pub fn shadows_key(falling: &[crate::recast::Foreign]) -> u64 {
    if falling.is_empty() {
        return 0;
    }
    let mut hash = 0xcbf2_9ce4_8422_2325u64;
    for v in falling.iter().flat_map(|(_, t)| t.iter().flatten()) {
        hash = (hash.rotate_left(23) ^ v.to_bits()).wrapping_mul(0x9e37_79b9_7f4a_7c15);
    }
    hash.max(1)
}

/// How near the scene camera a 3D Nowdz model still shows, over the camera's distance from the stage.
const NEAREST_SHOWN: f64 = 0.01;

/// What the stage's camera is to a frame's 3D Nowdz models: where its centre is in the world, how far it stands from
/// the stage there and how much it has pushed in, with the frame's parallax.
#[derive(Clone, Debug)]
pub struct SceneView {
    centre: [f64; 2],
    distance: f64,
    push: f64,
    roots: HashMap<u32, u32>,
}

impl SceneView {
    /// The view of `frame`: its scene camera while the camera is shown and has moved, else a camera at the stage's
    /// centre with the default lens (as the camera stands before it is moved).
    pub fn of(doc: &Document, frame: &Frame) -> SceneView {
        let canvas = doc.canvas;
        let middle = [f64::from(canvas[0]) / 2.0, f64::from(canvas[1]) / 2.0];
        let shown = doc.layers.as_deref().is_some_and(|layers| layers.camera_visible);
        let camera = frame.camera.filter(|c| shown && !c.is_default);
        let (distance, push) = match camera {
            Some(c) => (stage_distance(c.lens, canvas) * c.scale.abs(), c.push(canvas)),
            None => (stage_distance(DEFAULT_LENS, canvas), 1.0),
        };
        let centre = match (&frame.parallax, camera) {
            (Some(parallax), _) => parallax.push_centre,
            (None, Some(c)) => {
                let shake = c.motion_offset.unwrap_or([0.0, 0.0]);
                [middle[0] + c.x - shake[0], middle[1] + c.y - shake[1]]
            }
            (None, None) => middle,
        };
        let roots = if frame.objects.iter().any(|o| o.join.is_some()) { crate::parallax::join_roots(frame) } else { HashMap::new() };
        SceneView { centre, distance, push, roots }
    }

    /// The camera the model in `slot` is seen through, in its own space before its layer's parallax moves it: `None`
    /// when the camera has passed its layer (it is not drawn) or it has no size.
    pub fn camera(&self, doc: &Document, frame: &Frame, slot: usize) -> Option<Camera> {
        let object = frame.objects.get(slot)?;
        let scale = object.scale.abs();
        let parallax = frame.parallax.as_deref();
        let offset = parallax.and_then(|p| p.slots.get(slot)).copied().unwrap_or([0.0, 0.0]);
        let own = parallax.and_then(|p| p.push_scales.get(slot)).copied().unwrap_or(1.0);
        let shows = self.push * own;
        if !(scale > 0.0 && shows > 0.0 && self.distance > 0.0 && shows.is_finite()) {
            return None;
        }
        let k = shows / self.distance;
        // The nearest it shows is a hundredth of the stage's distance from the camera (in the world, as its divisor there),
        // so what is by the camera shows however far off the model's root is.
        let (_, response) = self.layer(doc, frame, slot)?;
        let nearest = if response > 0.0 { (self.distance * NEAREST_SHOWN * k * response).clamp(1e-5, crate::spatial::NEAR) } else { crate::spatial::NEAR };
        let lift = parallax.and_then(|p| p.lifts.get(slot)).copied().unwrap_or(0.0);
        Some(Camera { root: [self.centre[0] - offset[0], self.centre[1] - offset[1]], k, scale, lift, nearest })
    }

    /// The layer the model in `slot` is on (its place in the layer order) and its response there, with its own depth.
    fn layer(&self, doc: &Document, frame: &Frame, slot: usize) -> Option<(u32, f64)> {
        let object = frame.objects.get(slot)?;
        let root = self.roots.get(&object.uid).copied().unwrap_or(object.uid);
        let root_depth = frame.objects.iter().find(|o| o.uid == root).map_or(object.depth, |o| o.depth);
        let (layer, response) = match doc.layers.as_deref() {
            Some(layers) => {
                let id = layers.layer_of(root);
                let response = layers.parallax.iter().find(|(layer, _)| layer == id).map_or(1.0, |(_, p)| p.x);
                (layers.order.iter().position(|layer| layer == id).map_or(u32::MAX, |at| at as u32), response)
            }
            None => (0, 1.0),
        };
        Some((layer, if root_depth != 0.0 { deepened(response, root_depth) } else { response }))
    }

    /// How the depths of the model in `slot`, seen through `camera` with its mesh's base depth `base`, compare with the
    /// other models on its layer: `None` for a model on a layer as far as the sky, which nothing is behind.
    pub fn depth(&self, doc: &Document, frame: &Frame, slot: usize, camera: &Camera, base: f64) -> Option<SceneDepth> {
        let (layer, response) = self.layer(doc, frame, slot)?;
        if !(response > 0.0 && response.is_finite() && camera.k > 0.0) {
            return None;
        }
        // One over the world distance of a depth `u = (d - base) · scale` on the stage: (1 + k u) · k · response.
        let (k, scale) = (camera.k, camera.scale);
        Some(SceneDepth { layer, a: k * response * (1.0 - k * base * scale), b: k * k * scale * response, response })
    }
}

#[cfg(test)]
mod tests {
    use super::SceneDepth;

    /// A depth `d` on the stage of a point at `z` toward the viewer, seen through a camera of strength `k` (the
    /// perspective depth of `crate::spatial::Camera`, base 0, scale 1).
    fn stage_depth(z: f64, k: f64) -> f32 {
        (z / (1.0 - k * z)) as f32
    }

    #[test]
    fn the_common_depth_is_one_over_the_distance_in_the_world() {
        // A layer at twice the stage's distance (response 0.5), the camera 1,000 from the stage: a point 100 toward
        // the viewer is 900 from the camera in the object's own space, 1,800 in the world.
        let (k, response) = (1.0 / 1000.0, 0.5);
        let depth = SceneDepth { layer: 0, a: k * response, b: k * k * response, response };
        let at = |z: f64| depth.of(stage_depth(z, k));
        assert!((at(100.0) - 1.0 / 1800.0).abs() < 1e-9, "{}", at(100.0));
        assert!((at(-500.0) - 1.0 / 3000.0).abs() < 1e-9, "{}", at(-500.0));
        assert!(at(100.0) > at(0.0) && at(0.0) > at(-500.0), "nearer is larger");
        // The stage's layer: the root plane is the camera's distance away.
        let stage = SceneDepth { layer: 0, a: k, b: k * k, response: 1.0 };
        assert!((stage.of(stage_depth(0.0, k)) - 1.0 / 1000.0).abs() < 1e-12);
        // A point on the far layer's root plane (2,000 away) is behind one 1,500 away on the stage's layer.
        assert!(depth.of(stage_depth(0.0, k)) < stage.of(stage_depth(-500.0, k)));
    }
}
