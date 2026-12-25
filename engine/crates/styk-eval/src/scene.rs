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
}

impl SceneDepth {
    /// A depth of the model in the common measure of its layer.
    pub fn of(&self, depth: f32) -> f64 {
        self.a + self.b * f64::from(depth)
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
    pub fn camera(&self, frame: &Frame, slot: usize) -> Option<Camera> {
        let object = frame.objects.get(slot)?;
        let scale = object.scale.abs();
        let parallax = frame.parallax.as_deref();
        let offset = parallax.and_then(|p| p.slots.get(slot)).copied().unwrap_or([0.0, 0.0]);
        let own = parallax.and_then(|p| p.push_scales.get(slot)).copied().unwrap_or(1.0);
        let shows = self.push * own;
        if !(scale > 0.0 && shows > 0.0 && self.distance > 0.0 && shows.is_finite()) {
            return None;
        }
        Some(Camera { root: [self.centre[0] - offset[0], self.centre[1] - offset[1]], k: shows / self.distance, scale })
    }

    /// How the depths of the model in `slot`, seen through `camera` with its mesh's base depth `base`, compare with the
    /// other models on its layer: `None` for a model on a layer as far as the sky, which nothing is behind.
    pub fn depth(&self, doc: &Document, frame: &Frame, slot: usize, camera: &Camera, base: f64) -> Option<SceneDepth> {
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
        let response = if root_depth != 0.0 { deepened(response, root_depth) } else { response };
        if !(response > 0.0 && response.is_finite() && camera.k > 0.0) {
            return None;
        }
        // One over the world distance of a depth `u = (d - base) · scale` on the stage: (1 + k u) · k · response.
        let (k, scale) = (camera.k, camera.scale);
        Some(SceneDepth { layer, a: k * response * (1.0 - k * base * scale), b: k * k * scale * response })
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
        let depth = SceneDepth { layer: 0, a: k * response, b: k * k * response };
        let at = |z: f64| depth.of(stage_depth(z, k));
        assert!((at(100.0) - 1.0 / 1800.0).abs() < 1e-9, "{}", at(100.0));
        assert!((at(-500.0) - 1.0 / 3000.0).abs() < 1e-9, "{}", at(-500.0));
        assert!(at(100.0) > at(0.0) && at(0.0) > at(-500.0), "nearer is larger");
        // The stage's layer: the root plane is the camera's distance away.
        let stage = SceneDepth { layer: 0, a: k, b: k * k };
        assert!((stage.of(stage_depth(0.0, k)) - 1.0 / 1000.0).abs() < 1e-12);
        // A point on the far layer's root plane (2,000 away) is behind one 1,500 away on the stage's layer.
        assert!(depth.of(stage_depth(0.0, k)) < stage.of(stage_depth(-500.0, k)));
    }
}
