//! `bakeSway({every})` (StykNowdz, docs/BLENDER-LITE.md "Sway"): the swing the engine adds to the selected figure's
//! swaying bones ([`styk_eval::sway`]) is written into keys of its layer over the whole animation, so it can be seen
//! while posing and changed like any pose. The baked poses carry `_stykSwayBaked`, which stops the live swing for them
//! (in-between poses keep it from the key before), so the swing is not added twice. One history entry.

use styk_doc::Value;

use crate::record::uid;
use crate::sheet::{constant, items, key_at, num, Write};
use crate::{EditError, Editor};

/// The most frames a bake may write.
const MOST: usize = 100_000;

impl Editor {
    /// `bakeSway({every})`: `every` 1, 2 or 3 writes a key on every first, second or third frame (and keeps the layer's
    /// own keys baked too), 0 on the layer's own keys alone. False when the selected figure has no swaying bones or its
    /// swing is baked already.
    pub(crate) fn bake_sway(&mut self, options: &Value) -> Result<bool, EditError> {
        if !self.sheet() {
            return Err(EditError::Unported("bakeSway on a native timeline".into()));
        }
        let every = match options.get("every").map(|v| v.as_f64()) {
            None => 0usize,
            Some(Some(n)) if [0.0, 1.0, 2.0, 3.0].contains(&n) => n as usize,
            _ => return Err(EditError::Invalid("errors.editorSway.chooseHowOftenToKey".into())),
        };
        let Some((_, object)) = self.object()? else { return Ok(false) };
        let Some(selected) = uid(&object) else { return Ok(false) };
        if object.get("_stykSwayBaked").is_some_and(Value::truthy) {
            return Ok(false);
        }
        let Some(figure) = object.get("figure_type_id").and_then(Value::as_f64).filter(|n| n.fract() == 0.0 && *n >= 0.0) else { return Ok(false) };
        if self.drag.is_some() {
            self.commit_drag()?;
        }
        let prepared = self.prepared()?;
        if !prepared.sways(figure as u32) {
            return Ok(false);
        }
        let layer = self.layer_of(selected);
        if self.track_locked(&layer) {
            return Err(EditError::Invalid("errors.editorSway.unlockTheLayerBeforeBakingSway".into()));
        }
        let total = crate::timeline::total_ticks(&crate::timeline::rows(&self.report));
        let total = if total.is_finite() && total >= 1.0 { total as usize } else { 1 };
        let own: Vec<usize> = items(self.report.path(&["_styk", "layerSheet", "tracks", &layer, "keys"]))
            .iter()
            .filter(|key| !key.get("empty").is_some_and(Value::truthy))
            .filter_map(|key| num(key, "tick"))
            .filter(|tick| tick.fract() == 0.0 && *tick >= 0.0 && (*tick as usize) < total)
            .map(|tick| tick as usize)
            .collect();
        let mut ticks: Vec<usize> = own.clone();
        if every > 0 {
            ticks.extend((0..total).step_by(every));
        }
        ticks.sort_unstable();
        ticks.dedup();
        if ticks.is_empty() || ticks.len() > MOST {
            return Ok(false);
        }
        // The swing of every tick, worked out from the animation as it is before any of it is written.
        let swung: Vec<(usize, Vec<f64>)> = ticks
            .iter()
            .filter_map(|&tick| prepared.evaluate(tick as f64).objects.iter().find(|o| o.uid == selected).map(|o| (tick, o.angles.to_vec())))
            .collect();
        let mut plan = self.planner(std::slice::from_ref(&layer))?;
        for (tick, angles) in swung {
            let mut frame = self.evaluated(tick as f64, false)?;
            let Some(objects) = frame.make_obj().and_then(|f| f.get_mut("objects")).and_then(Value::make_arr) else { continue };
            let Some(pose) = objects.iter_mut().find(|o| uid(o) == Some(selected)).and_then(Value::make_obj) else { continue };
            pose.set("angles", Value::nums(&angles));
            pose.set("_stykSwayBaked", Value::Bool(true));
            pose.remove("runtime_segments");
            let keys = plan.keys(&layer);
            let previous = key_at(&keys, tick as f64).map(|index| keys[index].clone());
            let held = constant();
            plan.write(&layer, tick as f64, &frame, Write { easing: Some(previous.as_ref().unwrap_or(&held)), ..Write::default() })?;
        }
        let selection = self.selection_state();
        self.publish(plan, "Bake sway", selection, None)
    }
}
