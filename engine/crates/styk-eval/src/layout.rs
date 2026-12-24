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

/// A 3D figure as Layout view draws it in 3D (src/layout/layout-meshes.mjs): its mesh posed as on the stage, not swung by
/// the scene camera, and how it is lit there. Its triangles, their colours, texture coordinates and pictures are its
/// figure's mesh (`_styk.spatialMesh`), which the interface already holds.
#[derive(Clone, Debug, PartialEq)]
pub struct PosedMesh {
    /// Each vertex in stage space: x, y on the stage (y down) and its depth toward the viewer, in stage units.
    pub points: Vec<f32>,
    /// A toon mesh's lightness at each vertex past its lit/shadow cut-off (lit at 0 or more); empty without toon shading.
    pub lightness: Vec<f32>,
    /// The palette as the pose draws it (the object's colour applied), then each toon tone's colours.
    pub colors: Vec<[u8; 3]>,
    /// Where the shadow colours start: a face of colour `m` in shadow takes colour `m + shadow_at`.
    pub shadow_at: u32,
    /// What a textured face in shadow multiplies its picture by (styk-draw `toon_shade`); white without toon shading.
    pub shadow_tint: [f32; 3],
    /// Which way round a face turned toward the viewer goes ([`crate::spatial::MeshGeometry::parity`]): the stage shows
    /// only those, and so does Layout view (an ink outline's shell shows only from inside, as on the stage).
    pub parity: f32,
}

impl PosedMesh {
    /// The mesh as one list of numbers for the interface: the vertex count, whether there is lightness, the colour count,
    /// `shadow_at`, the shadow tint (three), the parity, then the points (three a vertex), the lightness (one a vertex, if any) and the
    /// colours (three a colour, 0 to 255).
    pub fn packed(&self) -> Vec<f32> {
        let n = self.points.len() / 3;
        let mut out = Vec::with_capacity(8 + self.points.len() + self.lightness.len() + self.colors.len() * 3);
        out.extend([n as f32, if self.lightness.is_empty() { 0.0 } else { 1.0 }, self.colors.len() as f32, self.shadow_at as f32]);
        out.extend(self.shadow_tint);
        out.push(self.parity);
        out.extend_from_slice(&self.points);
        out.extend_from_slice(&self.lightness);
        out.extend(self.colors.iter().flat_map(|c| c.map(f32::from)));
        out
    }
}

/// The 3D figure `uid` of `frame` posed for Layout view ([`PosedMesh`]). `None` when there is no such object, or it is
/// not a 3D figure, or its mesh could not be posed (a bone not evaluated).
pub fn posed_mesh(doc: &Document, frame: &Frame, uid: u32) -> Option<PosedMesh> {
    let slot = frame.objects.iter().position(|object| object.uid == uid)?;
    let mesh = crate::geometry::posed_mesh(doc, frame, slot)?;
    if mesh.points.is_empty() {
        return None;
    }
    Some(PosedMesh {
        points: mesh.points.clone(),
        lightness: mesh.lightness.clone(),
        colors: mesh.colors.clone(),
        shadow_at: mesh.shadow.map_or(mesh.colors.len() as u32, |(at, _)| u32::from(at)),
        shadow_tint: mesh.shadow.map_or([1.0; 3], |(_, shade)| styk_draw::toon_shade(shade)),
        parity: mesh.parity,
    })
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
