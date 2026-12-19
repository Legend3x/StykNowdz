//! `setSceneWind(wind, {indices})` (StykNowdz, docs/BLENDER-LITE.md "Wind"): the wind keyed on the Scene track of a layer
//! sheet, at the playhead (or the keys picked), as the scene colour is: the pose's `_stykWind` (`{strength, angle,
//! gust}`, [`crate::project::valid_wind`]; strength 0 is a still key). The wind holds as a value does until it is keyed
//! again: the Scene keys after it that blew the wind it replaces (other Scene keys, a background's) take the new one
//! too, up to the first that blows another (or the next key picked). Where the wind blows from stays the project's
//! (`updateProject`). One history entry.

use styk_doc::Value;

use crate::sheet::{constant, key_at, num, Write};
use crate::{EditError, Editor};

impl Editor {
    pub(crate) fn set_scene_wind(&mut self, wind: &Value, options: Option<&Value>) -> Result<bool, EditError> {
        if !self.sheet() {
            return Err(EditError::Unported("setSceneWind on a native timeline".into()));
        }
        if !crate::project::valid_wind(wind, false) {
            return Err(EditError::Invalid("errors.editor.windSettingsAreOutOfRange".into()));
        }
        let scene = String::from("scene");
        if self.track_locked(&scene) {
            return Err(EditError::Invalid("errors.editorScene.unlockTheSceneToKeyTheWind".into()));
        }
        self.finish_gesture()?;
        let ticks = self.sheet_edit_times_of(options)?;
        let mut plan = self.planner(std::slice::from_ref(&scene))?;
        let text = |value: Option<&Value>| value.map(styk_doc::json::to_string).unwrap_or_default();
        for (n, &tick) in ticks.iter().enumerate() {
            let mut frame = self.evaluated(tick, false)?;
            let Some(record) = frame.make_obj() else { continue };
            let replaced = text(record.get("_stykWind"));
            record.set("_stykWind", wind.clone());
            // As for the scene colour: the key at the playhead changes, and so does a held key before it unless keys are
            // added as you go; otherwise a key is added here, eased as the one before it.
            let keys = plan.keys(&scene);
            let previous = key_at(&keys, tick).map(|index| keys[index].clone());
            let held = |key: &Value| matches!(key.get("interpolation").and_then(Value::as_str), Some("constant" | "hold"));
            let target = previous.clone().filter(|key| num(key, "tick") == Some(tick) || (!self.auto_key && held(key)));
            let at = target.as_ref().and_then(|key| num(key, "tick")).unwrap_or(tick);
            let easing = target.or(previous).unwrap_or_else(constant);
            plan.write(&scene, at, &frame, Write { easing: Some(&easing), ..Write::default() })?;
            // The keys after it that blew the wind it replaces blow the new one, up to the next key picked.
            let until = ticks.get(n + 1).copied().unwrap_or(f64::INFINITY);
            let later: Vec<Value> = plan.keys(&scene).into_iter().filter(|key| num(key, "tick").is_some_and(|t| t > at && t < until)).collect();
            for key in later {
                let Some(t) = num(&key, "tick") else { continue };
                if key.get("empty").is_some_and(Value::truthy) || key.get("patchOnly").is_some_and(Value::truthy) {
                    continue;
                }
                let mut after = self.evaluated(t, false)?;
                let Some(record) = after.make_obj() else { continue };
                if text(record.get("_stykWind")) != replaced {
                    break;
                }
                record.set("_stykWind", wind.clone());
                plan.write(&scene, t, &after, Write { easing: Some(&key), ..Write::default() })?;
            }
        }
        let selection = self.selection_state();
        self.publish(plan, "Wind", selection, None)
    }
}
