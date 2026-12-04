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
}

impl Parallax {
    /// The offset of the object `uid` (`parallax(uid)`): the layer of its join chain's root
    /// in this frame, or its own layer when it is not in the frame (generated effects look
    /// their targets up by identity).
    pub fn of_uid(&self, layers: &crate::doc::Layers, uid: u32) -> [f64; 2] {
        let layer = layers.layer_of(self.roots.get(&uid).copied().unwrap_or(uid));
        self.layers.iter().find(|(id, _)| id == layer).map_or([0.0, 0.0], |&(_, d)| d)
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
        crate::drawlist::Push { scales: &self.push_scales, centre: self.push_centre }
    }
}

/// `parallaxResolver(report, frame)` with the camera shown: `travel` is where the
/// camera is (`cameraTravelAt`). `None` when no object moves, or scales with a push-in.
pub fn resolve(doc: &Document, frame: &Frame, travel: Option<&Camera>) -> Option<Arc<Parallax>> {
    let layers = doc.layers.as_deref()?;
    if !layers.camera_visible || layers.parallax.is_empty() {
        return None;
    }
    // A default camera counts as none: at the origin, without a baked impulse or a push-in.
    let (x, y, impulse, push) = match travel {
        Some(c) if !c.is_default => (c.x, c.y, c.motion_offset.unwrap_or([0.0, 0.0]), c.push),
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
    let pushed = scales.iter().any(|&(_, k)| k != 1.0);
    if !pushed && offsets.iter().all(|(_, d)| d[0] == 0.0 && d[1] == 0.0) {
        return None;
    }
    let roots = join_roots(frame);
    let layer_of = |object: &Arc<crate::doc::Object>| layers.layer_of(roots.get(&object.uid).copied().unwrap_or(object.uid));
    let slots = frame.objects.iter().map(|object| offsets.iter().find(|(id, _)| *id == layer_of(object)).map_or([0.0, 0.0], |&(_, d)| d)).collect();
    // A joined object scales with the layer of its chain's root, as it moves with it.
    let push_scales = if pushed { frame.objects.iter().map(|object| scales.iter().find(|(id, _)| *id == layer_of(object)).map_or(1.0, |&(_, k)| k)).collect() } else { Vec::new() };
    let push_centre = [doc.canvas[0] as f64 / 2.0 + x - impulse[0], doc.canvas[1] as f64 / 2.0 + y - impulse[1]];
    let layers = offsets.into_iter().map(|(id, d)| (id.to_string(), d)).collect();
    Some(Arc::new(Parallax { slots, layers, roots, push_scales, push_centre }))
}

/// The uid at the root of each joined object's chain, by the joined object's uid.
/// Chains are followed as the editor does: a dangling join ends a chain at the first
/// object, and a cycle stops once it is longer than the frame.
fn join_roots(frame: &Frame) -> HashMap<u32, u32> {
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

#[cfg(test)]
mod push_tests {
    use super::{push_magnification, PUSH_LIMIT};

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
}
