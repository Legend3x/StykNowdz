//! Unfinished 3D Nowdz models kept with their project (StykNowdz, src/model-workspace.mjs): saving the project saves
//! the modeling in progress, and opening it carries on. A draft is not an edit of the animation: keeping one is no
//! undo step, but the project is changed (as `@touch` marks it) so it is saved.
use styk_doc::{Obj, Value};

use crate::{EditError, Editor};

/// A draft's key: "new" for a model not yet in the project, else its figure type id as text.
const KEY_LENGTH: usize = 40;

fn invalid(key: &str) -> EditError {
    EditError::Invalid(key.into())
}

/// A figure type id as `String(id)` writes it.
fn id_text(id: &Value) -> String {
    match id {
        Value::Str(text) => text.to_string(),
        other => styk_doc::json::to_string(other),
    }
}

impl Editor {
    /// `keepModelDraft(key, draft)`: keeps `draft` (`{model, camera, where}`) as the project's model in progress under
    /// `key` (`_styk.modelDrafts`), or drops it when `draft` is null. Drafts of models no longer in the project go with
    /// them. True when the project changed.
    pub(crate) fn keep_model_draft(&mut self, key: Option<&Value>, draft: Option<&Value>) -> Result<Value, EditError> {
        let key = key.and_then(Value::as_str).filter(|k| !k.is_empty() && k.chars().count() <= KEY_LENGTH).ok_or_else(|| invalid("errors.modeler.draftNeedsAKey"))?;
        let kept = match draft {
            None | Some(Value::Null) => None,
            Some(draft) => {
                let model = draft.get("model").filter(|m| m.is_object()).ok_or_else(|| invalid("errors.modeler.draftNeedsAModel"))?;
                let mut record = Obj::new();
                record.set("model", model.clone());
                for field in ["camera", "where"] {
                    if let Some(value) = draft.get(field).filter(|v| !v.is_null()) {
                        record.set(field, value.clone());
                    }
                }
                Some(Value::object(record))
            }
        };
        let figures: Vec<String> = self.report.get("figure_types").and_then(Value::elements).map(|e| e.iter().filter_map(|f| f.get("figure_type_id").map(id_text)).collect()).unwrap_or_default();
        let before = self.report.path(&["_styk", "modelDrafts"]).cloned();
        let mut drafts = before.as_ref().and_then(Value::as_obj).cloned().unwrap_or_default();
        match kept {
            Some(record) => drafts.set(key, record),
            None => {
                drafts.remove(key);
            }
        }
        let gone: Vec<String> = drafts.keys().filter(|id| &***id != "new" && !figures.iter().any(|f| f.as_str() == &***id)).map(|id| id.to_string()).collect();
        for id in &gone {
            drafts.remove(id);
        }
        let after = (!drafts.is_empty()).then(|| Value::object(drafts));
        let unchanged = match (&before, &after) {
            (None, None) => true,
            (Some(a), Some(b)) => styk_doc::json::to_string(a) == styk_doc::json::to_string(b),
            _ => false,
        };
        if unchanged {
            return Ok(Value::Bool(false));
        }
        let Some(report) = self.report.make_obj() else { return Ok(Value::Bool(false)) };
        match after {
            Some(drafts) => {
                if !report.get("_styk").is_some_and(Value::is_object) {
                    report.set("_styk", Value::object(Obj::new()));
                }
                if let Some(styk) = report.get_mut("_styk").and_then(Value::make_obj) {
                    styk.set("modelDrafts", drafts);
                }
            }
            None => {
                if let Some(styk) = report.get_mut("_styk").and_then(Value::make_obj) {
                    styk.remove("modelDrafts");
                }
            }
        }
        self.mark_changed()
    }
}
