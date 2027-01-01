//! Layer parallax (`parallaxResolver` in src/layer-parallax.mjs).
//!
//! While the scene camera is shown, a layer whose parallax is on moves against the
//! camera's travel: by `(1 - response) × (camera - reference)` on each axis, so a
//! response of 1 keeps the layer where it was drawn and 0 pins it to the screen.
//! Travel is where the camera is (`cameraTravelAt`: the authored camera and follow
//! clips), less the screen impulse a camera-motion bake folded into it
//! (`_parallaxMotionOffset`). A figure joined to another moves with the layer of
//! the figure at the root of its join chain.
//!
//! StykNowdz: an object may stand farther from (or nearer to) the camera than its layer (`_stykDepth`, set in Layout
//! view, docs/LAYOUT-VIEW.md): it then moves, and scales with a push-in, as a layer at its own Distance would, from its
//! layer's reference. A figure joined to it goes with it.
//!
//! The offset is a translation of the whole object, artwork, effects and movieclip
//! contents alike, which the editor's painters apply after a drag's: the draw list
//! takes it as one more per-object translation. Geometry, records and editing never
//! see it. The editor shows onion skins only with the camera off, where every
//! offset is zero, so ghosts take none.

use std::collections::HashMap;
use std::sync::Arc;

use crate::doc::{Camera, Document};
use crate::eval::Frame;

/// The parallax offsets of one evaluated frame.
#[derive(Clone, Debug, PartialEq)]
pub struct Parallax {
    /// World-space offset of each object, by slot.
    pub slots: Vec<[f64; 2]>,
    /// The offset of each layer whose parallax is on.
    layers: Vec<(String, [f64; 2])>,
    /// The uid at the root of each joined object's chain, by the object's uid.
    roots: HashMap<u32, u32>,
    /// StykNowdz: each object's scale, by slot, as the camera pushes in through its layer (its [`push_magnification`]
    /// over the camera's own push, which the view takes; 0 once the camera is past it). Empty without a push-in.
    pub push_scales: Vec<f64>,
    /// Where the camera's centre is in the world, which the objects scale about.
    pub push_centre: [f64; 2],
    /// The push-in's scale of each layer at a distance whose scale is not 1, for what is looked up by identity.
    layer_scales: Vec<(String, f64)>,
    /// StykNowdz: the offset and push-in scale of each object standing at a depth of its own, by the uid at the root of
    /// its join chain, for what is looked up by identity.
    own: Vec<(u32, [f64; 2], f64)>,
    /// StykNowdz, the camera all the way round: by slot, the plane a swung camera sees each flat object on (its artwork's
    /// projective map into the world the view draws, [`Swing::plane`]); `None` for a 3D figure, which turns and stands
    /// where its root is seen instead. Empty unless swung.
    pub planes: Vec<Option<[f64; 9]>>,
    /// StykNowdz: by slot, how much nearer than its root's own place a 3D Nowdz model is taken to stand (in its own space,
    /// [`crate::spatial::Camera::lift`]): not 0 for one whose root the camera has gone past, whose other parts may still be
    /// ahead (a world the camera flies through). Its root then shows as from the camera's distance. Empty when none is.
    pub lifts: Vec<f64>,
    /// StykNowdz: by slot, the plane of each object's layer (and its own depth) as a swung camera sees it, 3D figures too:
    /// what an object is moved over ([`Parallax::ground`]). Empty unless swung.
    grounds: Vec<[f64; 9]>,
}

/// Where what is not drawn is put: far off the stage, so that nothing of it is under the pointer.
const AWAY: f64 = -1e7;

/// Where a projective map (row by row) puts the point `p`; far off the stage for one at or behind the eye.
pub fn through_map(map: &[f64; 9], [x, y]: [f64; 2]) -> [f64; 2] {
    let w = map[6] * x + map[7] * y + map[8];
    if !(w > 1e-9) {
        return [AWAY, AWAY];
    }
    [(map[0] * x + map[1] * y + map[2]) / w, (map[3] * x + map[4] * y + map[5]) / w]
}

/// The most an object's depth from its layer may be, either way (in Distance, as the Distance slider's farthest).
pub const DEPTH_LIMIT: f64 = 16.0;
/// The nearest an object standing at a depth of its own can be (as the nearest layer: response 4).
pub const NEAREST: f64 = 0.25;

/// The response of a layer whose response is `layer` (1 for one without parallax) with something on it standing `depth`
/// farther away: the response of a layer at its Distance plus `depth`, no nearer than [`NEAREST`]. The sky (0) stays the
/// sky.
pub fn deepened(layer: f64, depth: f64) -> f64 {
    if depth == 0.0 || !(layer > 0.0) {
        return layer;
    }
    1.0 / (1.0 / layer + depth).max(NEAREST)
}

/// [`through_map`] undone: the point a projective map puts at `p`, and how much bigger it shows things there; `None` where it puts none
/// (past the horizon of a plane, or a plane seen edge-on).
pub fn back_through_map(m: &[f64; 9], [x, y]: [f64; 2]) -> Option<([f64; 2], f64)> {
    let adjugate = [
        m[4] * m[8] - m[5] * m[7], m[2] * m[7] - m[1] * m[8], m[1] * m[5] - m[2] * m[4],
        m[5] * m[6] - m[3] * m[8], m[0] * m[8] - m[2] * m[6], m[2] * m[3] - m[0] * m[5],
        m[3] * m[7] - m[4] * m[6], m[1] * m[6] - m[0] * m[7], m[0] * m[4] - m[1] * m[3],
    ];
    let det = m[0] * adjugate[0] + m[1] * adjugate[3] + m[2] * adjugate[6];
    let row = |k: usize| adjugate[k] * x + adjugate[k + 1] * y + adjugate[k + 2];
    let w = row(6);
    let p = [row(0) / w, row(3) / w];
    let shown = m[6] * p[0] + m[7] * p[1] + m[8];
    // The area a unit of the plane shows as there is det / shown³.
    let scale = (det / (shown * shown * shown)).abs().sqrt();
    (p[0].is_finite() && p[1].is_finite() && shown > 1e-9 && scale > 1e-6).then_some((p, scale))
}

impl Parallax {
    /// StykNowdz: where the camera shows the stage points of the object in `slot` (joints, outlines), as the draw list draws it
    /// with its [`crate::drawlist::Push`]: a projective map, `None` when it leaves them where they are. One the camera has gone
    /// past is far off the stage.
    pub fn placement(&self, slot: usize) -> Option<[f64; 9]> {
        if let Some(plane) = self.planes.get(slot).copied().flatten() {
            return Some(plane);
        }
        let offset = self.slots.get(slot).copied().unwrap_or([0.0, 0.0]);
        let k = self.push_scales.get(slot).copied().unwrap_or(1.0);
        if !(k > 0.0) {
            return Some([1e-9, 0.0, AWAY, 0.0, 1e-9, AWAY, 0.0, 0.0, 1.0]);
        }
        let at = |axis: usize| self.push_centre[axis] * (1.0 - k) + k * offset[axis];
        (k != 1.0 || offset != [0.0, 0.0]).then(|| [k, 0.0, at(0), 0.0, k, at(1), 0.0, 0.0, 1.0])
    }

    /// StykNowdz: where the camera shows the points of the plane the object in `slot` stands on, which it is moved over: its
    /// layer's, at its own depth. `None` when they are where they are on the stage.
    pub fn ground(&self, slot: usize) -> Option<[f64; 9]> {
        self.grounds.get(slot).copied().or_else(|| self.placement(slot))
    }

    /// The offset of the object `uid` (`parallax(uid)`): the layer of its join chain's root
    /// in this frame, or its own layer when it is not in the frame (generated effects look
    /// their targets up by identity).
    pub fn of_uid(&self, layers: &crate::doc::Layers, uid: u32) -> [f64; 2] {
        let root = self.roots.get(&uid).copied().unwrap_or(uid);
        if let Some(&(_, offset, _)) = self.own.iter().find(|(id, _, _)| *id == root) {
            return offset;
        }
        let layer = layers.layer_of(root);
        self.layers.iter().find(|(id, _)| id == layer).map_or([0.0, 0.0], |&(_, d)| d)
    }

    /// StykNowdz: the push-in's scale of the object `uid`, by its layer as [`Self::of_uid`] finds it (1 without one).
    pub fn scale_of_uid(&self, layers: &crate::doc::Layers, uid: u32) -> f64 {
        let root = self.roots.get(&uid).copied().unwrap_or(uid);
        if let Some(&(_, _, scale)) = self.own.iter().find(|(id, _, _)| *id == root) {
            return scale;
        }
        if self.layer_scales.is_empty() {
            return 1.0;
        }
        let layer = layers.layer_of(root);
        self.layer_scales.iter().find(|(id, _)| id == layer).map_or(1.0, |&(_, k)| k)
    }

    /// `drag` (the session's per-slot translations) with every object's parallax
    /// offset added, as one translation per moved slot.
    pub fn translations(&self, drag: &[(u32, [f64; 2])]) -> Vec<(u32, [f64; 2])> {
        let mut out: Vec<(u32, [f64; 2])> = self.slots.iter().enumerate().filter(|(_, d)| d[0] != 0.0 || d[1] != 0.0).map(|(slot, &d)| (slot as u32, d)).collect();
        for &(slot, delta) in drag {
            match out.iter_mut().find(|(s, _)| *s == slot) {
                Some((_, d)) => *d = [delta[0] + d[0], delta[1] + d[1]],
                None => out.push((slot, delta)),
            }
        }
        out
    }

    /// What the draw list takes of the push-in ([`crate::drawlist::Push`]).
    pub fn push(&self) -> crate::drawlist::Push<'_> {
        crate::drawlist::Push { scales: &self.push_scales, centre: self.push_centre, planes: &self.planes }
    }
}

/// `parallaxResolver(report, frame)` with the camera shown: `travel` is where the
/// camera is (`cameraTravelAt`). `None` when no object moves, or scales with a push-in.
pub fn resolve(doc: &Document, frame: &Frame, travel: Option<&Camera>) -> Option<Arc<Parallax>> {
    let layers = doc.layers.as_deref()?;
    // StykNowdz, the camera all the way round: a swung camera sees everything through its orbit, layers or none, and so
    // does one circling a point off the stage (a follow in 3D), swung or not.
    let orbit = |c: &Camera| c.swung().or_else(|| (c.focus != 0.0).then(|| Swing::still(c)));
    // And one that has gone past the root of a 3D Nowdz model, whose other parts may still be ahead of it.
    let past = |c: &Camera| {
        let push = c.push(doc.canvas);
        push > 1.0 && frame.objects.iter().any(|object| {
            let response = layers.parallax.iter().find(|(id, _)| id == layers.layer_of(object.uid)).map_or(1.0, |(_, p)| p.x);
            let response = if object.depth != 0.0 { deepened(response, object.depth) } else { response };
            push_magnification(response, push).is_none() && member(doc, object)
        })
    };
    let orbit = |c: &Camera| orbit(c).or_else(|| past(c).then(|| Swing::still(c)));
    if let Some((camera, swing)) = travel.filter(|c| layers.camera_visible && !c.is_default).and_then(|c| Some((c, orbit(c)?))) {
        return Some(Arc::new(orbited(doc, frame, layers, camera, swing)));
    }
    let deep = frame.objects.iter().any(|object| object.depth != 0.0);
    if !layers.camera_visible || (layers.parallax.is_empty() && !deep) {
        return None;
    }
    // A default camera counts as none: at the origin, without a baked impulse or a push-in.
    // Unswung (a swung camera is `orbited`'s): the camera's travel and push-in.
    let (x, y, impulse, push) = match travel {
        Some(c) if !c.is_default => (c.x, c.y, c.motion_offset.unwrap_or([0.0, 0.0]), c.push(doc.canvas)),
        _ => (0.0, 0.0, [0.0, 0.0], 1.0),
    };
    let offsets: Vec<(&str, [f64; 2])> = layers
        .parallax
        .iter()
        .map(|(id, p)| (id.as_str(), [(1.0 - p.x) * (x - impulse[0] - p.reference[0]), (1.0 - p.y) * (y - impulse[1] - p.reference[1])]))
        .collect();
    // StykNowdz: the push-in's scale of each layer at a distance (its distance is read from its X response, as the
    // Distance from camera panel shows it), beyond the stage's, which the camera's view takes.
    let scales: Vec<(&str, f64)> = layers
        .parallax
        .iter()
        .map(|(id, p)| (id.as_str(), push_magnification(p.x, push).map_or(0.0, |m| m / push)))
        .collect();
    let roots = join_roots(frame);
    let root_of = |uid: u32| roots.get(&uid).copied().unwrap_or(uid);
    // StykNowdz: the chain roots standing at a depth of their own, each with its offset and push-in scale, as a layer at
    // its Distance from its layer's reference.
    let own: Vec<(u32, [f64; 2], f64)> = if deep {
        frame
            .objects
            .iter()
            .filter(|object| object.depth != 0.0 && root_of(object.uid) == object.uid)
            .map(|object| {
                let layer = layers.parallax.iter().find(|(id, _)| id == layers.layer_of(object.uid)).map(|(_, p)| p);
                let (rx, ry, reference) = layer.map_or((1.0, 1.0, [0.0, 0.0]), |p| (p.x, p.y, p.reference));
                let (rx, ry) = (deepened(rx, object.depth), deepened(ry, object.depth));
                let offset = [(1.0 - rx) * (x - impulse[0] - reference[0]), (1.0 - ry) * (y - impulse[1] - reference[1])];
                (object.uid, offset, push_magnification(rx, push).map_or(0.0, |m| m / push))
            })
            .collect()
    } else {
        Vec::new()
    };
    let pushed = scales.iter().any(|&(_, k)| k != 1.0) || own.iter().any(|&(_, _, k)| k != 1.0);
    if !pushed && offsets.iter().all(|(_, d)| d[0] == 0.0 && d[1] == 0.0) && own.iter().all(|(_, d, _)| d[0] == 0.0 && d[1] == 0.0) {
        return None;
    }
    let mine = |object: &Arc<crate::doc::Object>| own.iter().find(|(id, _, _)| *id == root_of(object.uid));
    let layer_of = |object: &Arc<crate::doc::Object>| layers.layer_of(root_of(object.uid));
    let slots = frame
        .objects
        .iter()
        .map(|object| match mine(object) {
            Some(&(_, d, _)) => d,
            None => offsets.iter().find(|(id, _)| *id == layer_of(object)).map_or([0.0, 0.0], |&(_, d)| d),
        })
        .collect();
    // A joined object scales with the layer of its chain's root (or the root's own depth), as it moves with it.
    let push_scales = if pushed {
        frame
            .objects
            .iter()
            .map(|object| match mine(object) {
                Some(&(_, _, k)) => k,
                None => scales.iter().find(|(id, _)| *id == layer_of(object)).map_or(1.0, |&(_, k)| k),
            })
            .collect()
    } else {
        Vec::new()
    };
    let push_centre = [doc.canvas[0] as f64 / 2.0 + x - impulse[0], doc.canvas[1] as f64 / 2.0 + y - impulse[1]];
    let layers = offsets.into_iter().map(|(id, d)| (id.to_string(), d)).collect();
    let layer_scales = scales.into_iter().filter(|&(_, k)| k != 1.0).map(|(id, k)| (id.to_string(), k)).collect();
    Some(Arc::new(Parallax { slots, layers, roots, push_scales, push_centre, layer_scales, own, planes: Vec::new(), lifts: Vec::new(), grounds: Vec::new() }))
}

/// Whether `object` shows a 3D Nowdz model, seen through the scene camera ([`crate::scene`]).
fn member(doc: &Document, object: &crate::doc::Object) -> bool {
    match &object.figure_override {
        Some(figure) => crate::scene::is_member(figure),
        None => doc.figure(object.figure).is_some_and(|figure| crate::scene::is_member(figure)),
    }
}

/// StykNowdz: whether 3D figures of `frame`, built as the frame stands alone, are drawn wrong through `camera` with
/// `parallax` and have to be built for them. A 3D Nowdz model's shape holds the scene camera's perspective, about where its
/// layer's parallax puts the camera ([`crate::scene::SceneView::camera`]); any other 3D figure's only the camera's swing.
pub fn reshapes(doc: &Document, frame: &Frame, parallax: Option<&Parallax>, camera: Option<&Camera>) -> bool {
    let moved = frame.camera.as_ref() != camera;
    if (parallax.is_some() || moved) && frame.objects.iter().any(|object| member(doc, object)) {
        return true;
    }
    moved && frame.camera.as_ref().and_then(Swing::of) != camera.and_then(Swing::of)
}

/// StykNowdz, the camera all the way round ([`resolve`] of a swung `camera`): each object moved and scaled where the camera,
/// swung round the centre of its view, sees its root in the world ([`Swing::seen`]). A layer at a Distance `d` (its X
/// response's reciprocal, an object's own depth added) stands `(d - 1)` times the camera's distance behind the stage, its
/// artwork `d` times as big about the point the camera's centre is at rest (the layer's reference), so that seen from
/// there it is as drawn: the same offsets and push-in scales an unswung camera gives, and the true ones swung. An object
/// the camera has gone past is not drawn (scale 0), but for a 3D Nowdz model, whose other parts may still be ahead: it is
/// taken to stand at the camera's distance, its points as much farther back ([`Parallax::lifts`]).
fn orbited(doc: &Document, frame: &Frame, layers: &crate::doc::Layers, camera: &Camera, swing: Swing) -> Parallax {
    let middle = [f64::from(doc.canvas[0]) / 2.0, f64::from(doc.canvas[1]) / 2.0];
    let impulse = camera.motion_offset.unwrap_or([0.0, 0.0]);
    let centre = [middle[0] + camera.x - impulse[0], middle[1] + camera.y - impulse[1]];
    let reach = stage_distance(camera.lens, doc.canvas) * camera.scale.abs();
    let distance = reach / camera.push(doc.canvas);
    // The point it circles: on the stage, or (a follow in 3D) as far toward the viewer as its focus says.
    let pivot = [centre[0], centre[1], camera.focus];
    let stands = camera.stands(doc.canvas);
    let roots = join_roots(frame);
    let root_of = |uid: u32| roots.get(&uid).copied().unwrap_or(uid);
    let layer = |id: &str| layers.parallax.iter().find(|(layer, _)| layer == id).map(|(_, p)| p);
    // How a point `p` of the artwork of a layer at response `response` with reference `reference` is moved and scaled to
    // show where the camera sees it: the draw list moves an object by its offset, then scales it about the centre.
    let place = |p: [f64; 2], response: f64, reference: [f64; 2]| -> (f64, [f64; 3]) {
        let d = 1.0 / response.max(1.0 / FAR);
        let rest = [middle[0] + reference[0], middle[1] + reference[1]];
        (d, [rest[0] + (p[0] - rest[0]) * d, rest[1] + (p[1] - rest[1]) * d, -(d - 1.0) * reach])
    };
    let shown = |p: [f64; 2], d: f64, at: [f64; 2], shows: f64| -> ([f64; 2], f64) {
        let k = d * shows;
        ([centre[0] + (at[0] - centre[0]) / k - p[0], centre[1] + (at[1] - centre[1]) / k - p[1]], k)
    };
    let seen = |p: [f64; 2], response: f64, reference: [f64; 2]| -> ([f64; 2], f64) {
        let (d, world) = place(p, response, reference);
        match swing.seen_from(pivot, distance, stands, world) {
            Some((at, shows)) => shown(p, d, at, shows),
            None => ([0.0, 0.0], 0.0),
        }
    };
    // A 3D Nowdz model whose root the camera has gone past: as if its root stood `distance` ahead, straight along the
    // view, its points lifted back to where they are.
    let lifted = |p: [f64; 2], response: f64, reference: [f64; 2]| -> ([f64; 2], f64, f64) {
        let (d, world) = place(p, response, reference);
        let [u, v, z] = swing.turn([world[0] - pivot[0], world[1] - pivot[1], world[2] - pivot[2]]);
        let (offset, k) = shown(p, d, [pivot[0] + u, pivot[1] + v], 1.0);
        (offset, k, (distance - (stands - z)) / d)
    };
    let of_layer = |id: &str| layer(id).map_or((1.0, [0.0, 0.0]), |p| (p.x, p.reference));
    // Each object by its chain's root: where it stands, its layer and its own depth.
    let standing = |object: &Arc<crate::doc::Object>| {
        let root = root_of(object.uid);
        let owner = frame.objects.iter().find(|o| o.uid == root).unwrap_or(object);
        let (response, reference) = of_layer(layers.layer_of(root));
        let response = if owner.depth != 0.0 { deepened(response, owner.depth) } else { response };
        (owner.root, response, reference)
    };
    let mut lifts = Vec::new();
    let placed: Vec<([f64; 2], f64)> = frame
        .objects
        .iter()
        .enumerate()
        .map(|(slot, object)| {
            let (root, response, reference) = standing(object);
            let at = seen(root, response, reference);
            if at.1 != 0.0 || !member(doc, object) {
                return at;
            }
            let (offset, scale, lift) = lifted(root, response, reference);
            lifts.resize(frame.objects.len(), 0.0);
            lifts[slot] = lift;
            (offset, scale)
        })
        .collect();
    // A flat object (a figure without a 3D mesh) stands on its layer's plane, which the camera sees at an angle.
    let grounds: Vec<[f64; 9]> = frame
        .objects
        .iter()
        .map(|object| {
            let (_, response, reference) = standing(object);
            let d = 1.0 / response.max(1.0 / FAR);
            swing.plane_from(pivot, distance, stands, [middle[0] + reference[0], middle[1] + reference[1]], d, -(d - 1.0) * reach)
        })
        .collect();
    let planes = frame
        .objects
        .iter()
        .zip(&grounds)
        .map(|(object, ground)| {
            let figure = object.figure_override.clone().or_else(|| doc.figure(object.figure).cloned());
            figure.filter(|figure| figure.mesh.is_none()).map(|_| *ground)
        })
        .collect();
    let slots = placed.iter().map(|&(offset, _)| offset).collect();
    let push_scales = placed.iter().map(|&(_, scale)| scale).collect();
    // A layer by its rest point, for what is looked up by identity (generated effects of objects not in the frame).
    let at_rest = |id: &str| {
        let (response, reference) = of_layer(id);
        seen([middle[0] + reference[0], middle[1] + reference[1]], response, reference)
    };
    let layer_offsets: Vec<(String, [f64; 2])> = layers.parallax.iter().map(|(id, _)| (id.clone(), at_rest(id).0)).collect();
    let layer_scales = layers.parallax.iter().map(|(id, _)| (id.clone(), at_rest(id).1)).filter(|&(_, k)| k != 1.0).collect();
    let own = frame
        .objects
        .iter()
        .zip(&placed)
        .filter(|(object, _)| object.depth != 0.0 && root_of(object.uid) == object.uid)
        .map(|(object, &(offset, scale))| (object.uid, offset, scale))
        .collect();
    Parallax { slots, layers: layer_offsets, roots, push_scales, push_centre: centre, layer_scales, own, planes, lifts, grounds }
}

/// The Distance a layer as far as the sky stands at, seen through a swung camera: far enough that it shows at the edge of
/// what is seen, as the sky does.
const FAR: f64 = 10_000.0;

/// The uid at the root of each joined object's chain, by the joined object's uid.
/// Chains are followed as the editor does: a dangling join ends a chain at the first
/// object, and a cycle stops once it is longer than the frame.
pub(crate) fn join_roots(frame: &Frame) -> HashMap<u32, u32> {
    let objects = &frame.objects;
    let mut out = HashMap::new();
    if !objects.iter().any(|o| o.join.is_some()) {
        return out;
    }
    let n = objects.len();
    let mut root_of: Vec<Option<u32>> = vec![None; n];
    let mut chain: Vec<usize> = Vec::new();
    for i in 0..n {
        if objects[i].join.is_none() || root_of[i].is_some() {
            continue;
        }
        chain.clear();
        let mut slot = i;
        while let Some(join) = objects.get(slot).and_then(|o| o.join) {
            if root_of[slot].is_some() || chain.len() > n {
                break;
            }
            chain.push(slot);
            slot = join.slot as usize;
        }
        let uid = root_of.get(slot).copied().flatten().or_else(|| objects.get(slot).map(|o| o.uid)).unwrap_or(objects[i].uid);
        for &part in &chain {
            root_of[part] = Some(uid);
            out.insert(objects[part].uid, uid);
        }
    }
    out
}

/// The most a push-in may enlarge a layer: one the camera has come this close to is past it, and is hidden.
pub const PUSH_LIMIT: f64 = 20.0;
/// The most a dolly may enlarge the stage, toward it (`PUSH_MAX`) or away from it (`1 / PUSH_MAX`): the camera stops a
/// tenth of the way from the stage, so layers on it stay drawn.
pub const PUSH_MAX: f64 = 10.0;
/// Blender's camera: a 36 mm sensor and a 50 mm lens. Lenses run from 1 mm, as Blender's do, to 5,000 mm.
pub const SENSOR: f64 = 36.0;
pub const DEFAULT_LENS: f64 = 50.0;
pub const LENS_RANGE: (f64, f64) = (1.0, 5000.0);

/// How far from the stage (`canvas`) a camera with a `lens` of that many millimetres stands for the stage to fill its
/// view, as Blender's camera with Sensor Fit Auto: the stage's longer side over the sensor's width, times the lens.
pub fn stage_distance(lens: f64, canvas: [u32; 2]) -> f64 {
    f64::from(canvas[0].max(canvas[1])) * lens / SENSOR
}

/// How much bigger the stage looks once the camera has moved `dolly` toward it ([`crate::doc::Camera::dolly`]) with a
/// `lens` of that many millimetres: the stage's distance over what is left of it, held to [`PUSH_MAX`] either way.
pub fn push_of(dolly: f64, lens: f64, canvas: [u32; 2]) -> f64 {
    let distance = stage_distance(lens, canvas);
    if dolly == 0.0 || !(distance > 0.0) {
        return 1.0;
    }
    distance / (distance - dolly).clamp(distance / PUSH_MAX, distance * PUSH_MAX)
}

/// How much bigger a layer with parallax response `response` (its distance from the camera is `1 / response`, the stage
/// at 1: src/layer-distance.mjs) looks when the camera pushes in by `push` (`Camera::push`, how much bigger the stage
/// looks), or `None` when the camera has reached it ([`PUSH_LIMIT`]). Pushing in by `push` moves the camera
/// `1 - 1 / push` of the way to the stage, so a layer at distance `d` grows by `d / (d - (1 - 1 / push))`, which is
/// `1 / (1 - response × (1 - 1 / push))`: the stage by `push`, the sky (response 0) not at all, nearer layers more.
/// Pulling back (`push` below 1) shrinks nearer layers more. A layer without parallax is on the stage.
pub fn push_magnification(response: f64, push: f64) -> Option<f64> {
    if push == 1.0 || response == 0.0 {
        return Some(1.0);
    }
    let left = 1.0 - response * (1.0 - 1.0 / push);
    (left > 1.0 / PUSH_LIMIT).then(|| 1.0 / left)
}

/// The most the camera swings around the stage, either way, in degrees (`SWING_LIMIT` in src/pivot/background.mjs): a
/// whole turn, so a turn all the way round can be keyed. A file keeps ±45° of it where older versions read it
/// (styk-edit `camera_orbit`).
pub const SWING_LIMIT: f64 = 360.0;
/// The most the camera tilts over the stage, either way, in degrees (`TILT_LIMIT` in src/pivot/background.mjs): straight
/// down on it at 90, straight up from below at -90.
pub const TILT_LIMIT: f64 = 90.0;

/// The limit of the camera channel or key `property` (`swing` or `_stykSwing`, `tilt` or `_stykTilt`), either way.
pub fn swing_limit(property: &str) -> f64 {
    if property.eq_ignore_ascii_case("tilt") || property == "_stykTilt" { TILT_LIMIT } else { SWING_LIMIT }
}

/// A camera key's `_stykSwing`: 0 when missing or not a number, held to [`SWING_LIMIT`].
pub fn swing_angle(degrees: Option<f64>) -> f64 {
    degrees.filter(|d| d.is_finite()).map_or(0.0, |d| d.clamp(-SWING_LIMIT, SWING_LIMIT))
}

/// A camera key's `_stykTilt`: 0 when missing or not a number, held to [`TILT_LIMIT`].
pub fn tilt_angle(degrees: Option<f64>) -> f64 {
    degrees.filter(|d| d.is_finite()).map_or(0.0, |d| d.clamp(-TILT_LIMIT, TILT_LIMIT))
}

/// StykNowdz, the camera swung around the stage ([`crate::doc::Camera::swing`] and [`crate::doc::Camera::tilt`]): it
/// circles the point at the centre of its view on the stage, keeping it framed, first to the right by `yaw`, then up by
/// `pitch` (radians). Layers are flat cards that keep facing the camera: each slides past the stage by its distance
/// ([`Swing::travel`]) and grows as less of its depth lies along the view ([`card_magnification`]). 3D figures turn
/// ([`Swing::turn`]).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Swing {
    /// `sin` and `cos` of the swing to the right, of the swing up, and of the camera's own rotation.
    yaw: [f64; 2],
    pitch: [f64; 2],
    roll: [f64; 2],
}

impl Swing {
    /// The swing of `camera`, `None` when it is not swung.
    pub fn of(camera: &Camera) -> Option<Swing> {
        if camera.swing == 0.0 && camera.tilt == 0.0 {
            return None;
        }
        let both = |degrees: f64| {
            let r = degrees.to_radians();
            [styk_math::sin(r), styk_math::cos(r)]
        };
        Some(Swing { yaw: both(camera.swing), pitch: both(camera.tilt), roll: [styk_math::sin(camera.angle), styk_math::cos(camera.angle)] })
    }

    /// The camera's view unswung, turned only by its own rotation: what a camera circling a point off the stage (a follow
    /// in 3D, [`crate::doc::Camera::focus`]) sees through before it is swung.
    pub fn still(camera: &Camera) -> Swing {
        Swing { yaw: [0.0, 1.0], pitch: [0.0, 1.0], roll: [styk_math::sin(camera.angle), styk_math::cos(camera.angle)] }
    }

    /// How much of a layer's depth from the stage still lies along the view: `cos(yaw) × cos(pitch)`.
    pub fn depth_share(&self) -> f64 {
        self.yaw[1] * self.pitch[1]
    }

    /// How far the swing moves the layers, in world units, as a camera travelling that far would (a layer moves by
    /// `1 - response` of it, as by the camera's own travel; [`resolve`]): the distance the camera stands from the stage
    /// ([`stage_distance`], in the camera's own `scale`) times `sin(yaw)` to the right and `cos(yaw) × sin(pitch)` up,
    /// along the camera's own turned axes. Far layers slide the way the camera swings, nearer ones the other way.
    pub fn travel(&self, camera: &Camera, canvas: [u32; 2]) -> [f64; 2] {
        let reach = stage_distance(camera.lens, canvas) * camera.scale;
        let (right, down) = (reach * self.yaw[0], -reach * self.yaw[1] * self.pitch[0]);
        let [sin, cos] = self.roll;
        [right * cos - down * sin, right * sin + down * cos]
    }

    /// A point of a 3D figure (`[x, y, z]` about the figure's root: x right and y down in the world, z toward the
    /// viewer) turned as the swung camera sees it: into the camera's turned axes, around the vertical by the yaw, over
    /// the horizontal by the pitch, and back.
    pub fn turn(&self, [x, y, z]: [f64; 3]) -> [f64; 3] {
        let [rs, rc] = self.roll;
        let (u, v) = (x * rc + y * rs, -x * rs + y * rc);
        let [ys, yc] = self.yaw;
        let (u, z) = (u * yc - z * ys, u * ys + z * yc);
        let [ps, pc] = self.pitch;
        let (v, z) = (v * pc + z * ps, -v * ps + z * pc);
        [u * rc - v * rs, u * rs + v * rc, z]
    }

    /// [`Swing::turn`] undone: a direction as the swung camera sees it, in the world.
    pub fn back(&self, [x, y, z]: [f64; 3]) -> [f64; 3] {
        let [rs, rc] = self.roll;
        let (u, v) = (x * rc + y * rs, -x * rs + y * rc);
        let [ps, pc] = self.pitch;
        let (v, z) = (v * pc - z * ps, v * ps + z * pc);
        let [ys, yc] = self.yaw;
        let (u, z) = (u * yc + z * ys, -u * ys + z * yc);
        [u * rc - v * rs, u * rs + v * rc, z]
    }

    /// [`Swing::turn`] as a rotation (x, y, z, w).
    pub fn quaternion(&self) -> [f64; 4] {
        let half = |[sin, cos]: [f64; 2]| {
            let angle = styk_math::atan2(sin, cos) / 2.0;
            [styk_math::sin(angle), styk_math::cos(angle)]
        };
        let (roll, yaw, pitch) = (half(self.roll), half(self.yaw), half(self.pitch));
        let then = crate::rig::quat_multiply;
        then([0.0, 0.0, roll[0], roll[1]], then([-pitch[0], 0.0, 0.0, pitch[1]], then([0.0, -yaw[0], 0.0, yaw[1]], [0.0, 0.0, -roll[0], roll[1]])))
    }

    /// Where `point` (x and y in the world, z toward the viewer) shows through the camera swung round `centre`, standing
    /// `distance` from it (the camera's distance from the stage over its push-in), in the world as the camera's view draws
    /// it (the view takes the camera's place, size and turn), and how much bigger things there show than on the stage at
    /// `centre`. `None` once the camera has gone past it ([`PUSH_LIMIT`] times bigger, or behind it).
    pub fn seen(&self, centre: [f64; 2], distance: f64, point: [f64; 3]) -> Option<([f64; 2], f64)> {
        self.seen_about([centre[0], centre[1], 0.0], distance, point)
    }

    /// [`Swing::seen`] by a camera circling `pivot`, a point `pivot[2]` toward the viewer from the stage (a follow in 3D,
    /// [`crate::doc::Camera::focus`]): it stands `distance - pivot[2]` from it, as far from the stage as a camera circling
    /// the stage below it, so what is on the stage at the centre shows as big as it does there.
    pub fn seen_about(&self, pivot: [f64; 3], distance: f64, point: [f64; 3]) -> Option<([f64; 2], f64)> {
        self.seen_from(pivot, distance, distance - pivot[2], point)
    }

    /// [`Swing::seen_about`] by a camera standing `stands` from `pivot` ([`crate::doc::Camera::stands`]), with what is
    /// `distance` ahead showing as big as the stage does.
    pub fn seen_from(&self, pivot: [f64; 3], distance: f64, stands: f64, point: [f64; 3]) -> Option<([f64; 2], f64)> {
        let [u, v, z] = self.turn([point[0] - pivot[0], point[1] - pivot[1], point[2] - pivot[2]]);
        let ahead = stands - z;
        if !(distance > 0.0 && ahead > distance / PUSH_LIMIT) {
            return None;
        }
        let shows = distance / ahead;
        Some(([pivot[0] + u * shows, pivot[1] + v * shows], shows))
    }

    /// The projective map ([`styk_draw::LayerKind::Plane`]'s `to_world`) of flat artwork standing on a plane the camera
    /// sees as [`Swing::seen`] sees each of its points: a point `p` of it stands at `rest + d (p - rest)` on the stage,
    /// `depth` toward the viewer (a layer at Distance `d`: `-(d - 1)` times the camera's distance from the stage).
    pub fn plane(&self, centre: [f64; 2], distance: f64, rest: [f64; 2], d: f64, depth: f64) -> [f64; 9] {
        self.plane_about([centre[0], centre[1], 0.0], distance, rest, d, depth)
    }

    /// [`Swing::plane`] by a camera circling `pivot` ([`Swing::seen_about`]).
    pub fn plane_about(&self, pivot: [f64; 3], distance: f64, rest: [f64; 2], d: f64, depth: f64) -> [f64; 9] {
        self.plane_from(pivot, distance, distance - pivot[2], rest, d, depth)
    }

    /// [`Swing::plane_about`] by a camera standing `stands` from `pivot` ([`Swing::seen_from`]).
    pub fn plane_from(&self, pivot: [f64; 3], distance: f64, stands: f64, rest: [f64; 2], d: f64, depth: f64) -> [f64; 9] {
        let along = [self.turn([d, 0.0, 0.0]), self.turn([0.0, d, 0.0])];
        let at = self.turn([rest[0] * (1.0 - d) - pivot[0], rest[1] * (1.0 - d) - pivot[1], depth - pivot[2]]);
        // x' = (c (r - z) + distance u) / (r - z), r how far the camera stands from the pivot, with u (or v) and z each
        // linear in p.
        let r = stands;
        let row = |axis: usize, c: f64| {
            [
                distance * along[0][axis] - c * along[0][2],
                distance * along[1][axis] - c * along[1][2],
                distance * at[axis] + c * (r - at[2]),
            ]
        };
        let (x, y) = (row(0, pivot[0]), row(1, pivot[1]));
        [x[0], x[1], x[2], y[0], y[1], y[2], -along[0][2], -along[1][2], r - at[2]]
    }

    /// The swing as bits, for what remembers a build made with it.
    pub fn bits(&self) -> [u64; 6] {
        [self.yaw[0], self.yaw[1], self.pitch[0], self.pitch[1], self.roll[0], self.roll[1]].map(f64::to_bits)
    }
}

/// [`push_magnification`] with only `share` of each layer's depth from the stage along the view ([`Swing::depth_share`]):
/// a layer at distance `d` (response `1 / d`) is `(d - 1) × share` behind the stage the camera is `1 / push` from, so it
/// grows by `1 / ((1 - response) × share + response / push)`; the stage by the push, the sky by `1 / share`.
pub fn card_magnification(response: f64, push: f64, share: f64) -> Option<f64> {
    if share == 1.0 {
        return push_magnification(response, push);
    }
    let left = (1.0 - response) * share + response / push;
    (left > 1.0 / PUSH_LIMIT).then(|| 1.0 / left)
}

/// The swing of the camera a `frame` is seen through, when the scene camera is shown and swung: what 3D figures turn by.
pub fn swing_at(doc: &Document, frame: &Frame) -> Option<Swing> {
    let layers = doc.layers.as_deref()?;
    if !layers.camera_visible {
        return None;
    }
    frame.camera.filter(|c| !c.is_default).and_then(|c| c.swung())
}

#[cfg(test)]
mod swing_tests {
    use super::{card_magnification, push_magnification, stage_distance, swing_angle, tilt_angle, Swing, SWING_LIMIT, TILT_LIMIT};
    use crate::doc::Camera;

    fn near(a: f64, b: f64) {
        assert!((a - b).abs() < 1e-9, "{a} != {b}");
    }

    fn camera(swing: f64, tilt: f64) -> Camera {
        Camera { is_default: false, swing, tilt, ..Camera::default() }
    }

    #[test]
    fn a_point_the_camera_shows_is_found_again_on_its_plane() {
        let swung = Swing::of(&camera(50.0, 20.0)).unwrap();
        let plane = swung.plane([480.0, 270.0], 1333.0, [480.0, 270.0], 1.4, -533.0);
        for p in [[480.0, 270.0], [100.0, 500.0], [900.0, 20.0]] {
            let shown = super::through_map(&plane, p);
            let (back, scale) = super::back_through_map(&plane, shown).unwrap();
            near(back[0], p[0]);
            near(back[1], p[1]);
            // As big as a small square there shows.
            let side = |q: [f64; 2]| { let at = super::through_map(&plane, q); [(at[0] - shown[0]) * 1e4, (at[1] - shown[1]) * 1e4] };
            let (u, v) = (side([p[0] + 1e-4, p[1]]), side([p[0], p[1] + 1e-4]));
            assert!((scale * scale - (u[0] * v[1] - u[1] * v[0]).abs()).abs() < 1e-3);
        }
        assert!(super::back_through_map(&Swing::of(&camera(90.0, 0.0)).unwrap().plane([480.0, 270.0], 1333.0, [480.0, 270.0], 1.0, 0.0), [500.0, 270.0]).is_none(), "a plane seen edge-on");
    }

    #[test]
    fn an_unswung_camera_has_no_swing_and_keys_are_held_to_the_limit() {
        assert_eq!(camera(0.0, 0.0).swung(), None);
        assert_eq!(swing_angle(None), 0.0);
        assert_eq!(swing_angle(Some(f64::NAN)), 0.0);
        // All the way round and back, and no more; a tilt to straight down or up.
        assert_eq!(swing_angle(Some(200.0)), 200.0);
        assert_eq!(swing_angle(Some(400.0)), SWING_LIMIT);
        assert_eq!(swing_angle(Some(-400.0)), -SWING_LIMIT);
        assert_eq!(swing_angle(Some(12.5)), 12.5);
        assert_eq!(tilt_angle(Some(60.0)), 60.0);
        assert_eq!(tilt_angle(Some(120.0)), TILT_LIMIT);
        assert_eq!(tilt_angle(Some(-120.0)), -TILT_LIMIT);
    }

    /// The camera all the way round (`Swing::seen`): what is at the centre of its view stays there; a quarter turn sees a
    /// far layer's middle off to the side, as far as it is behind the stage; half a turn has it behind the camera.
    #[test]
    fn a_swung_camera_sees_the_world_round_the_centre_of_its_view() {
        let (centre, reach) = ([960.0, 540.0], stage_distance(50.0, [1920, 1080]));
        for (swing, tilt) in [(30.0, 0.0), (120.0, -40.0), (-200.0, 85.0)] {
            let (at, shows) = Swing::of(&camera(swing, tilt)).unwrap().seen(centre, reach, [centre[0], centre[1], 0.0]).unwrap();
            near(at[0], centre[0]);
            near(at[1], centre[1]);
            near(shows, 1.0);
        }
        // A layer twice as far as the stage: its middle stands one camera's distance behind it.
        let far = [centre[0], centre[1], -reach];
        let (at, shows) = Swing::of(&camera(90.0, 0.0)).unwrap().seen(centre, reach, far).unwrap();
        near((at[0] - centre[0]).abs(), reach);
        near(at[1], centre[1]);
        near(shows, 1.0);
        assert_eq!(Swing::of(&camera(180.0, 0.0)).unwrap().seen(centre, reach, [centre[0], centre[1], -2.0 * reach]), None, "behind the camera");
        // Unswung, a point nearer the camera shows bigger, as far from the centre as it shows.
        let (at, shows) = Swing::of(&camera(0.0, 1e-9)).unwrap().seen(centre, reach, [centre[0] + 100.0, centre[1], reach / 2.0]).unwrap();
        near(shows, 2.0);
        near(at[0], centre[0] + 200.0);
    }

    /// A camera circling a point off the stage (`Swing::seen_about`, a follow in 3D).
    #[test]
    fn a_camera_circling_a_point_off_the_stage_keeps_it_at_the_centre_and_unswung_sees_as_before() {
        let (centre, reach) = ([1010.0, 500.0], stage_distance(50.0, [1920, 1080]));
        let pivot = [centre[0], centre[1], 0.4 * reach];
        // The point it circles shows at the centre of the view, as big at any swing.
        let (_, at_rest) = Swing::still(&camera(0.0, 0.0)).seen_about(pivot, reach, pivot).unwrap();
        for (swing, tilt) in [(0.0, 0.0), (30.0, 10.0), (90.0, 0.0), (180.0, -45.0), (300.0, 80.0)] {
            let s = Swing::of(&camera(swing, tilt)).unwrap_or_else(|| Swing::still(&camera(0.0, 0.0)));
            let (at, shows) = s.seen_about(pivot, reach, pivot).unwrap();
            near(at[0], centre[0]);
            near(at[1], centre[1]);
            near(shows, at_rest);
        }
        // Unswung, where it circles changes nothing: the camera stands where it stood.
        for point in [[300.0, 200.0, 0.0], [1500.0, 900.0, -2.0 * reach], [800.0, 300.0, 0.3 * reach]] {
            let (a, ka) = Swing::still(&camera(0.0, 0.0)).seen_about(pivot, reach, point).unwrap();
            let (b, kb) = Swing::still(&camera(0.0, 0.0)).seen(centre, reach, point).unwrap();
            near(a[0], b[0]);
            near(a[1], b[1]);
            near(ka, kb);
        }
    }

    /// A plane's projective map (`Swing::plane`) lays each point of its artwork where `Swing::seen` sees it.
    #[test]
    fn a_plane_is_seen_point_by_point_as_its_points_are() {
        let (centre, reach) = ([1010.0, 500.0], stage_distance(50.0, [1920, 1080]));
        for (swing, tilt, angle) in [(30.0, 10.0, 0.0), (75.0, -50.0, 0.4), (150.0, 30.0, 0.0), (-300.0, 89.0, -1.2)] {
            let s = Swing::of(&Camera { angle, ..camera(swing, tilt) }).unwrap();
            for (d, rest) in [(1.0, [960.0, 540.0]), (2.5, [900.0, 600.0]), (0.5, [1000.0, 520.0])] {
                let (distance, depth) = (reach / 1.3, -(d - 1.0) * reach);
                let h = s.plane(centre, distance, rest, d, depth);
                for p in [[960.0, 540.0], [200.0, 100.0], [1700.0, 900.0]] {
                    let world = [rest[0] + d * (p[0] - rest[0]), rest[1] + d * (p[1] - rest[1]), depth];
                    match (s.seen(centre, distance, world), styk_draw::project(&h, p)) {
                        (Some((seen, _)), Some(laid)) => {
                            assert!((seen[0] - laid[0]).abs() < 1e-6 * reach && (seen[1] - laid[1]).abs() < 1e-6 * reach, "{swing} {tilt} d {d} {p:?}: {seen:?} != {laid:?}");
                        }
                        // Past the camera both refuse it (seen also refuses what is nearer than its push limit).
                        (None, _) => {}
                        (Some(seen), None) => panic!("{swing} {tilt} d {d} {p:?}: seen at {seen:?}, laid nowhere"),
                    }
                }
            }
        }
        // A quarter turn round, the stage's plane passes through the eye: seen edge-on, a line (its map is flat), while a
        // layer behind it is seen as a floor is.
        // Flat: its determinant is nothing beside the product of its columns' lengths (the most it could be).
        let flat = |m: &[f64; 9]| {
            let det = m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
            let column = |c: usize| (m[c] * m[c] + m[3 + c] * m[3 + c] + m[6 + c] * m[6 + c]).sqrt();
            det.abs() <= 1e-9 * column(0) * column(1) * column(2)
        };
        // A camera circling a point off the stage (a follow in 3D) lays a plane as it sees each of its points too.
        for (swing, tilt) in [(35.0, 12.0), (160.0, -40.0)] {
            let s = Swing::of(&camera(swing, tilt)).unwrap();
            let pivot = [900.0, 560.0, 0.3 * reach];
            for (d, rest) in [(1.0, [960.0, 540.0]), (2.5, [900.0, 600.0])] {
                let depth = -(d - 1.0) * reach;
                let h = s.plane_about(pivot, reach, rest, d, depth);
                for p in [[960.0, 540.0], [200.0, 100.0], [1700.0, 900.0]] {
                    let world = [rest[0] + d * (p[0] - rest[0]), rest[1] + d * (p[1] - rest[1]), depth];
                    if let (Some((seen, _)), Some(laid)) = (s.seen_about(pivot, reach, world), styk_draw::project(&h, p)) {
                        assert!((seen[0] - laid[0]).abs() < 1e-6 * reach && (seen[1] - laid[1]).abs() < 1e-6 * reach, "about {pivot:?}: {seen:?} != {laid:?}");
                    }
                }
            }
        }
        let quarter = Swing::of(&camera(90.0, 0.0)).unwrap();
        let rest = [960.0, 540.0];
        assert!(flat(&quarter.plane(centre, reach, rest, 1.0, 0.0)), "the stage edge-on");
        assert!(!flat(&quarter.plane(centre, reach, rest, 2.5, -1.5 * reach)), "a layer behind it, as a floor");
        assert!(!flat(&Swing::of(&camera(30.0, 0.0)).unwrap().plane(centre, reach, rest, 1.0, 0.0)), "the stage a twelfth of the way round");
    }

    #[test]
    fn a_swing_slides_layers_as_a_sideways_camera_would_keeping_the_stage_framed() {
        let canvas = [1920, 1080];
        let reach = stage_distance(50.0, canvas);
        let right = Swing::of(&camera(30.0, 0.0)).unwrap();
        let travel = right.travel(&camera(30.0, 0.0), canvas);
        near(travel[0], reach * 0.5);
        near(travel[1], 0.0);
        // Up over the stage: the layers go up (y is down), far ones with the camera.
        let up = camera(0.0, 30.0);
        let travel = up.swung().unwrap().travel(&up, canvas);
        near(travel[0], 0.0);
        near(travel[1], -reach * 0.5);
        // A camera turned a quarter turn swings along its own axes: its right is the world's down.
        let turned = Camera { angle: std::f64::consts::FRAC_PI_2, ..camera(30.0, 0.0) };
        let travel = turned.swung().unwrap().travel(&turned, canvas);
        near(travel[0], 0.0);
        near(travel[1], reach * 0.5);
        // Zoomed out twice, the camera stands twice as far in the world.
        let wide = Camera { scale: 2.0, ..camera(30.0, 0.0) };
        near(wide.swung().unwrap().travel(&wide, canvas)[0], reach);
    }

    #[test]
    fn a_swing_leaves_the_stage_as_it_was_and_grows_the_sky_by_what_it_turns_from_the_view() {
        let share = Swing::of(&camera(30.0, 20.0)).unwrap().depth_share();
        near(share, 30f64.to_radians().cos() * 20f64.to_radians().cos());
        for push in [0.5, 1.0, 2.0] {
            near(card_magnification(1.0, push, share).unwrap(), push);
            near(card_magnification(0.0, push, share).unwrap(), 1.0 / share);
            // Unswung, it is the push-in alone.
            assert_eq!(card_magnification(0.5, push, 1.0), push_magnification(0.5, push));
        }
        // A layer halfway to the stage: (1 - 2) × share + 2 left of it, so it looks smaller than unswung (1).
        let half = card_magnification(2.0, 1.0, share).unwrap();
        near(half, 1.0 / (2.0 - share));
        assert!(half < 1.0);
    }

    #[test]
    fn a_swing_to_the_right_turns_a_figure_to_show_its_left_side() {
        let swing = Swing::of(&camera(30.0, 0.0)).unwrap();
        // The front of the figure (toward the viewer) moves left; its right side comes toward the viewer.
        let front = swing.turn([0.0, 0.0, 10.0]);
        assert!(front[0] < 0.0 && front[2] > 0.0);
        let right = swing.turn([10.0, 0.0, 0.0]);
        assert!(right[0] > 0.0 && right[2] > 0.0);
        near(front[1], 0.0);
        // Up over the stage, looking down: the front moves down, the top comes toward the viewer.
        let over = Swing::of(&camera(0.0, 30.0)).unwrap();
        let front = over.turn([0.0, 0.0, 10.0]);
        assert!(front[1] > 0.0 && front[2] > 0.0);
        let top = over.turn([0.0, -10.0, 0.0]);
        assert!(top[2] > 0.0);
        near(top[1], -10.0 * 30f64.to_radians().cos());
        // A turn keeps lengths.
        let p = Swing::of(&Camera { angle: 0.7, ..camera(20.0, -15.0) }).unwrap().turn([3.0, -4.0, 12.0]);
        near(p[0] * p[0] + p[1] * p[1] + p[2] * p[2], 169.0);
    }
}

#[cfg(test)]
mod push_tests {
    use super::{push_magnification, push_of, stage_distance, PUSH_LIMIT, PUSH_MAX};

    fn near(a: f64, b: f64) {
        assert!((a - b).abs() < 1e-12, "{a} != {b}");
    }

    #[test]
    fn the_stage_grows_by_the_push_the_sky_not_at_all_and_nearer_layers_more() {
        for push in [0.5, 1.0, 1.5, 2.0, 4.0] {
            near(push_magnification(1.0, push).unwrap(), push);
            near(push_magnification(0.0, push).unwrap(), 1.0);
        }
        // Pushing in twice: the camera is halfway to the stage; a layer twice as far grows by 2 / 1.5, one at
        // three quarters of the stage's distance by 0.75 / 0.25.
        near(push_magnification(0.5, 2.0).unwrap(), 4.0 / 3.0);
        near(push_magnification(1.0 / 0.75, 2.0).unwrap(), 3.0);
        // Pulling back to half: the nearer, the more it shrinks.
        assert!(push_magnification(2.0, 0.5).unwrap() < push_magnification(1.0, 0.5).unwrap());
        // A layer halfway to the stage is where the camera stops when pushing in twice: past it, hidden.
        assert_eq!(push_magnification(2.0, 2.0), None);
        assert!(push_magnification(2.0, 1.9).unwrap() <= PUSH_LIMIT);
    }

    #[test]
    fn a_dolly_pushes_in_harder_through_a_wide_lens_as_blenders_camera_does() {
        let canvas = [1920, 1080];
        // A 50 mm lens on a 36 mm sensor stands 1920 × 50 / 36 from the stage.
        near(stage_distance(50.0, canvas), 1920.0 * 50.0 / 36.0);
        let half = stage_distance(50.0, canvas) / 2.0;
        near(push_of(0.0, 50.0, canvas), 1.0);
        near(push_of(half, 50.0, canvas), 2.0);
        // The same dolly through a 25 mm lens, which stands half as far: the camera reaches the stage, held at the limit.
        near(push_of(half, 25.0, canvas), PUSH_MAX);
        near(push_of(half / 2.0, 25.0, canvas), 2.0);
        // Through a 100 mm lens it pushes in gently; backing away shrinks the stage.
        near(push_of(half, 100.0, canvas), 4.0 / 3.0);
        assert!(push_of(-half, 50.0, canvas) < 1.0);
        near(push_of(-1e12, 50.0, canvas), 1.0 / PUSH_MAX);
    }
}
