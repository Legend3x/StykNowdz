//! Sharing what did not change. A new version of a record arrives as new data even where it holds what the previous
//! version held (a 3D Nowdz model updated by Done brings its textures and its mesh's numbers again): kept as it is, the
//! history holds both copies. [`share_unchanged`] gives the new version back with each large piece (a text, an embedded
//! picture, a packed array of numbers) that holds the same data as a piece of the previous version, or as an earlier
//! piece of itself, replaced by that piece. The result is equal to the new version, value for value; only what it
//! shares changes, and a record whose pieces are all shared shares its containers too where they did not change.
use super::{Nums, Obj, Value};
use std::collections::HashMap;
use std::hash::{Hash, Hasher};
use std::sync::Arc;

/// Pieces smaller than these are cheaper to keep twice than to look up.
const TEXT: usize = 64;
const NUMBERS: usize = 16;

/// `value` with every large piece that holds the same data as one of `previous` (or an earlier one of its own) shared
/// with it. Equal to `value` (`same_data`).
pub fn share_unchanged(value: &Value, previous: &Value) -> Value {
    let mut pool = Pool::default();
    pool.collect(previous);
    pool.rebuild(value, Some(previous))
}

#[derive(Default)]
struct Pool {
    pieces: HashMap<u64, Vec<Value>>,
}

/// A hash of a large piece's data, or `None` for a piece not worth sharing.
fn digest(value: &Value) -> Option<u64> {
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    match value {
        Value::Str(text) if text.len() >= TEXT => {
            0u8.hash(&mut hasher);
            text.hash(&mut hasher);
        }
        Value::Blob(blob) => {
            1u8.hash(&mut hasher);
            blob.prefix.hash(&mut hasher);
            blob.bytes.hash(&mut hasher);
        }
        Value::Nums(numbers) if numbers.len() >= NUMBERS => {
            2u8.hash(&mut hasher);
            match &**numbers {
                Nums::F32(values) => values.iter().for_each(|v| v.to_bits().hash(&mut hasher)),
                Nums::F64(values) => values.iter().for_each(|v| v.to_bits().hash(&mut hasher)),
            }
        }
        _ => return None,
    }
    Some(hasher.finish())
}

impl Pool {
    fn collect(&mut self, value: &Value) {
        match value {
            Value::Arr(items) => items.iter().for_each(|item| self.collect(item)),
            Value::Obj(object) => object.values().iter().for_each(|item| self.collect(item)),
            _ => {
                if let Some(key) = digest(value) {
                    let found = self.pieces.entry(key).or_default();
                    if !found.iter().any(|held| held.same_node(value)) {
                        found.push(value.clone());
                    }
                }
            }
        }
    }

    /// `value` rebuilt sharing: the previous version's piece where it stands in the same place with the same data (a
    /// whole record at once), else a large piece with the same data wherever it is.
    fn rebuild(&mut self, value: &Value, same_place: Option<&Value>) -> Value {
        if let Some(old) = same_place.filter(|old| old.same_data(value)) {
            return old.clone();
        }
        match value {
            Value::Arr(items) => {
                let old = same_place.and_then(|old| if let Value::Arr(old) = old { Some(old) } else { None });
                let rebuilt: Vec<Value> = items.iter().enumerate().map(|(i, item)| self.rebuild(item, old.and_then(|o| o.get(i)))).collect();
                if rebuilt.iter().zip(items.iter()).all(|(a, b)| a.same_node(b)) { value.clone() } else { Value::Arr(Arc::new(rebuilt)) }
            }
            Value::Obj(object) => {
                let old = same_place.filter(|old| matches!(old, Value::Obj(_)));
                let rebuilt: Vec<Value> = object.iter().map(|(key, item)| self.rebuild(item, old.and_then(|o| o.get(key)))).collect();
                if rebuilt.iter().zip(object.values()).all(|(a, b)| a.same_node(b)) {
                    value.clone()
                } else {
                    Value::Obj(Arc::new(Obj::from_shape(object.shape().clone(), rebuilt)))
                }
            }
            _ => {
                let Some(key) = digest(value) else { return value.clone() };
                let found = self.pieces.entry(key).or_default();
                if let Some(held) = found.iter().find(|held| held.same_data(value)) {
                    return held.clone();
                }
                found.push(value.clone());
                value.clone()
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::json;

    fn picture(text: &str) -> String {
        format!("data:image/png;base64,{}", "iVBORw0KGgo".repeat(8) + text)
    }

    #[test]
    fn a_new_version_shares_what_the_previous_one_held_and_its_own_repeats() {
        let texture = picture("AAAA");
        let positions: Vec<String> = (0..40).map(|i| format!("{}.5", i)).collect();
        let before = json::parse(format!(r#"{{"name":"Hero","mesh":{{"positions":[{}],"textures":["{texture}"]}},"source":{{"textures":[{{"src":"{texture}"}}]}}}}"#, positions.join(",")).as_bytes()).unwrap();
        let mut moved = positions.clone();
        moved[0] = "99".into();
        let after = json::parse(format!(r#"{{"name":"Hero 2","mesh":{{"positions":[{}],"textures":["{texture}"]}},"source":{{"textures":[{{"src":"{texture}"}}]}}}}"#, moved.join(",")).as_bytes()).unwrap();
        let shared = share_unchanged(&after, &before);
        assert!(shared.same_data(&after), "the same values");
        let at = |v: &Value, path: &[&str]| path.iter().fold(v.clone(), |v, key| v.get(key).cloned().unwrap_or(Value::Null));
        let mesh_texture = |v: &Value| at(v, &["mesh", "textures"]).item(0).unwrap();
        let source_texture = |v: &Value| at(v, &["source", "textures"]).item(0).and_then(|t| t.get("src").cloned()).unwrap();
        assert!(mesh_texture(&shared).same_node(&mesh_texture(&before)), "the picture is the previous version's");
        assert!(source_texture(&shared).same_node(&source_texture(&before)), "each where it was");
        // A picture new to this version, held twice in it (the stage mesh and the model), is kept once.
        let fresh = picture("BBBB");
        let twice = json::parse(format!(r#"{{"mesh":{{"textures":["{fresh}"]}},"source":{{"textures":[{{"src":"{fresh}"}}]}}}}"#).as_bytes()).unwrap();
        let once = share_unchanged(&twice, &before);
        assert!(source_texture(&once).same_node(&mesh_texture(&once)));
        assert!(!at(&shared, &["mesh", "positions"]).same_node(&at(&before, &["mesh", "positions"])), "numbers that changed are the new ones");
        assert_eq!(at(&shared, &["mesh", "positions"]).item(0).and_then(|v| v.as_f64()), Some(99.0));
        assert!(at(&shared, &["source"]).same_node(&at(&before, &["source"])), "a record holding only shared pieces is shared whole");
        // Unchanged numbers are shared too, and nothing small is looked up.
        let again = share_unchanged(&before, &before);
        assert!(at(&again, &["mesh", "positions"]).same_node(&at(&before, &["mesh", "positions"])));
        assert!(again.same_node(&before), "an unchanged version is the previous one");
    }

    #[test]
    fn pieces_that_only_look_alike_are_kept_apart() {
        let before = json::parse(format!(r#"{{"a":"{}","n":[{}]}}"#, picture("AAAA"), vec!["1"; 20].join(",")).as_bytes()).unwrap();
        let after = json::parse(format!(r#"{{"a":"{}","n":[{}]}}"#, picture("AAAB"), vec!["-0"; 20].join(",")).as_bytes()).unwrap();
        let shared = share_unchanged(&after, &before);
        assert!(shared.same_data(&after) && !shared.same_data(&before));
        assert!(!shared.get("a").unwrap().same_node(before.get("a").unwrap()));
    }
}
