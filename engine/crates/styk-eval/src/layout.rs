//! StykNowdz, Layout view (src/layout/): the scene seen from any angle. Each layer is a card at its distance from the
//! camera, holding its artwork as the camera at rest sees it; each 3D figure stands at its place, turned as the Layout
//! view's camera sees it ([`crate::parallax::Swing::turn`], drawn by [`crate::geometry::build_turned`]).
//!
//! The view only reads: what it draws comes from the frame, never changes the document.

use crate::doc::{Camera, Document, Object};
use crate::eval::Frame;

/// Whether `object` is a 3D figure: its figure has a mesh.
pub fn is_3d(doc: &Document, object: &Object) -> bool {
    object.figure_override.as_ref().or_else(|| doc.figure(object.figure)).is_some_and(|figure| figure.mesh.is_some())
}

/// Which objects of `frame` a Layout view picture shows (`true`, by slot): with a `uid`, that object alone (a 3D figure);
/// else the objects on `layer` that are not 3D figures, an object joined to another being on the layer of its chain's
/// root, as it moves with it. Without a `layer`, or without layers, every object is on it.
pub fn shown(doc: &Document, frame: &Frame, layer: Option<&str>, uid: Option<u32>) -> Vec<bool> {
    if let Some(uid) = uid {
        return frame.objects.iter().map(|object| object.uid == uid).collect();
    }
    let roots = crate::parallax::join_roots(frame);
    frame
        .objects
        .iter()
        .map(|object| {
            let on = match (layer, doc.layers.as_deref()) {
                (Some(layer), Some(layers)) => layers.layer_of(roots.get(&object.uid).copied().unwrap_or(object.uid)) == layer,
                _ => true,
            };
            on && !is_3d(doc, object)
        })
        .collect()
}

/// The swing a Layout view's camera turns 3D figures by: `turn` degrees to the right of the scene camera's view and up
/// over it (any angle: the Layout view goes all the way round). `None` for no turn.
pub fn turn(turn: [f64; 2]) -> Option<crate::parallax::Swing> {
    Camera { is_default: false, swing: turn[0], tilt: turn[1], ..Camera::default() }.swung()
}

#[cfg(test)]
mod tests {
    use super::turn;
    use crate::doc::Camera;

    #[test]
    fn a_layout_turn_is_the_swing_of_a_camera_at_that_angle_and_goes_all_the_way_round() {
        assert_eq!(turn([0.0, 0.0]), None);
        let camera = Camera { is_default: false, swing: 30.0, tilt: -10.0, ..Camera::default() };
        assert_eq!(turn([30.0, -10.0]), camera.swung());
        // Seen from behind (180°), a point at the front of a figure is at its back.
        let behind = turn([180.0, 0.0]).unwrap().turn([2.0, 0.0, 10.0]);
        assert!((behind[0] + 2.0).abs() < 1e-9 && (behind[2] + 10.0).abs() < 1e-9, "{behind:?}");
    }
}
