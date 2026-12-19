//! `setSceneWind(wind, {indices})` (StykNowdz, docs/BLENDER-LITE.md "Wind"): the wind keyed on the Scene track of a layer
//! sheet, at the playhead (or the keys picked), as the scene colour is: the pose's `_stykWind` (`{strength, angle,
//! gust}`, [`crate::project::valid_wind`]; strength 0 is a still key). Each key holds its wind until the next. Where the
//! wind blows from stays the project's (`updateProject`). One history entry.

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
        for tick in ticks {
            let mut frame = self.evaluated(tick, false)?;
            let Some(record) = frame.make_obj() else { continue };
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
        }
        let selection = self.selection_state();
        self.publish(plan, "Wind", selection, None)
    }
}
