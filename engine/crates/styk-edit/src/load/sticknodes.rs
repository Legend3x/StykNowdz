//! Stick Nodes filters made effects when an older StykNowdz project opens (`upgradeStickNodesFilters` in
//! `src/sticknodes/filters.mjs`). A Stick Nodes import keeps each pose's filter settings in
//! `object._styk.sticknodes.style` and its frames' camera in `keyframe._sticknodesFrame.camera`; imports made before
//! filters became effects (`_styk.sticknodes.filters` below [`FILTERS_VERSION`]) gain them once: the figure effects of
//! every timeline, movieclips included, and Handheld camera moves for the main timeline's camera wobble. The importer
//! writes the same (`applyStickNodesFilters`, `wobbleClips`), so both must change together.

use std::collections::BTreeMap;

use styk_doc::{Obj, Value};
use styk_math::{cos, sin};

/// The version of the conversion (`FILTERS_VERSION`).
pub(crate) const FILTERS_VERSION: f64 = 1.0;
const ORDER: [&str; 7] = ["grade", "tint", "pixelate", "blur", "outline", "glow", "shadow"];
const BLUR_PX: f64 = 16.0;
const GLOW_PX: f64 = 24.0;
const SHADOW_BLUR_PX: f64 = 8.0;
/// `CAMERA_MOTION_LIMIT`.
const CAMERA_MOTION_LIMIT: usize = 256;
const STACK_LIMIT: usize = 16;
/// Handheld's parameters, in the order a clip stores them (`HANDHELD`).
const HANDHELD: [(&str, f64); 13] = [
    ("strength", 1.0), ("moveX", 3.0), ("moveY", 2.0), ("roll", 0.3), ("zoom", 0.0), ("frequency", 0.7), ("roughness", 0.5), ("direction", 0.0), ("recovery", 5.0), ("phase", 0.0), ("fadeIn", 2.0), ("fadeOut", 4.0), ("seed", 1.0),
];

type Params = Vec<(&'static str, f64)>;

/// JavaScript's `Math.round`.
fn js_round(v: f64) -> f64 {
    (v + 0.5).floor()
}

fn round4(v: f64) -> f64 {
    js_round(v * 1e4) / 1e4
}

fn num(value: Option<&Value>, default: f64) -> f64 {
    match value {
        Some(Value::Num(v)) if v.is_finite() => *v,
        _ => default,
    }
}

fn truthy(value: Option<&Value>) -> bool {
    value.is_some_and(Value::truthy)
}

/// `colour(c)`: `0xRRGGBB` of a `{r, g, b}` colour, 0 for none.
fn colour(c: Option<&Value>) -> f64 {
    let Some(c) = c.filter(|c| c.is_object()) else { return 0.0 };
    let byte = |key: &str| (num(c.get(key), 0.0) as i64) & 255;
    ((byte("r") << 16) | (byte("g") << 8) | byte("b")) as f64
}

/// `alphaOf(c)`: a colour's alpha from 0 to 1 (1 when it has none).
fn alpha_of(c: Option<&Value>) -> f64 {
    match c.filter(|c| c.is_object()).and_then(|c| c.get("a")) {
        Some(Value::Num(a)) if a.is_finite() => (a / 255.0).clamp(0.0, 1.0),
        _ => 1.0,
    }
}

/// `filterEffects(style)`: the effect settings one pose's filters ask for, by effect type; neutral filters are left out.
fn filter_effects(style: Option<&Value>) -> BTreeMap<&'static str, Params> {
    let mut out = BTreeMap::new();
    let Some(s) = style.filter(|s| s.is_object()) else { return out };
    let saturation = num(s.get("saturation"), 1.0).clamp(0.0, 3.0);
    let turns = num(s.get("hueShift"), 0.0);
    let mut hue = round4(((turns * 360.0 % 360.0) + 540.0) % 360.0 - 180.0);
    if hue == 0.0 {
        hue = 0.0;
    }
    let invert = if truthy(s.get("invert")) { 1.0 } else { 0.0 };
    if saturation != 1.0 || hue != 0.0 || invert != 0.0 {
        out.insert("grade", vec![("saturation", saturation), ("hue", hue), ("invert", invert)]);
    }
    let tint = num(s.get("tintAmount"), 0.0).clamp(0.0, 1.0);
    if tint > 0.0 {
        out.insert("tint", vec![("color", colour(s.get("tintColor"))), ("mix", tint)]);
    }
    let cells = js_round(num(s.get("pixelation"), 0.0));
    if cells > 1.0 {
        out.insert("pixelate", vec![("size", cells.clamp(1.0, 128.0)), ("linked", 1.0)]);
    }
    let blur = num(s.get("blur"), 0.0).max(0.0);
    if blur > 0.0 {
        let radius = js_round(blur * BLUR_PX).clamp(1.0, 128.0);
        out.insert(
            "blur",
            if truthy(s.get("motionBlur")) && !truthy(s.get("omnidirectionalBlur")) {
                let angle = round4(((-num(s.get("motionBlurAngle"), 0.0) % 360.0) + 540.0) % 360.0 - 180.0).clamp(-180.0, 180.0);
                vec![("mode", 1.0), ("radius", radius), ("angle", angle)]
            } else {
                vec![("mode", 0.0), ("radius", radius)]
            },
        );
    }
    let thickness = num(s.get("outlineThickness"), 0.0).max(0.0);
    let outline_opacity = (num(s.get("outlineAlpha"), 1.0) * alpha_of(s.get("outlineColor"))).clamp(0.0, 1.0);
    if thickness > 0.0 && outline_opacity > 0.0 {
        out.insert("outline", vec![("color", colour(s.get("outlineColor"))), ("width", round4(thickness).clamp(0.0, 64.0)), ("opacity", outline_opacity), ("mode", 0.0)]);
    }
    let glow = num(s.get("glow"), 0.0).max(0.0);
    if glow > 0.0 {
        out.insert(
            "glow",
            vec![("color", colour(s.get("glowColor"))), ("radius", js_round(glow * GLOW_PX).clamp(1.0, 128.0)), ("intensity", round4(num(s.get("glowIntensity"), 1.0)).clamp(0.0, 3.0)), ("mode", 0.0)],
        );
    }
    let shadow = (num(s.get("dropShadowAlpha"), 0.0) * alpha_of(s.get("dropShadowColor"))).clamp(0.0, 1.0);
    if shadow > 0.0 {
        let distance = num(s.get("dropShadowDistance"), 0.0);
        let angle = num(s.get("dropShadowAngle"), 0.0) * std::f64::consts::PI / 180.0;
        // The angle points at the light, as in Stick Nodes' default of 135° casting down and right.
        out.insert(
            "shadow",
            vec![
                ("color", colour(s.get("dropShadowColor"))),
                ("opacity", shadow),
                ("radius", js_round(num(s.get("dropShadowBlur"), 0.0).max(0.0) * SHADOW_BLUR_PX).clamp(0.0, 128.0)),
                ("offsetX", round4(-cos(angle) * distance).clamp(-256.0, 256.0)),
                ("offsetY", round4(sin(angle) * distance).clamp(-256.0, 256.0)),
                ("mode", 0.0),
            ],
        );
    }
    out
}

/// `silenced(type, params)`: the same effect at zero strength, keeping its colours, angles and sizes.
fn silenced(kind: &str, params: &Params) -> Params {
    let quiet: &[(&str, f64)] = match kind {
        "grade" => &[("saturation", 1.0), ("hue", 0.0), ("invert", 0.0)],
        "tint" => &[("mix", 0.0)],
        "pixelate" => &[("size", 1.0)],
        "blur" => &[("radius", 0.0)],
        "outline" | "shadow" => &[("opacity", 0.0)],
        "glow" => &[("intensity", 0.0)],
        _ => &[],
    };
    let mut out = params.clone();
    for (key, value) in quiet {
        match out.iter_mut().find(|(k, _)| k == key) {
            Some(entry) => entry.1 = *value,
            None => out.push((key, *value)),
        }
    }
    out
}

/// `effect(type, params)`: the effect with its defaults and the filter's settings it has (`sn-<type>`).
fn effect(kind: &str, params: &Params) -> Option<Value> {
    let mut base = Obj::new();
    base.set("version", Value::Num(2.0));
    base.set("type", Value::str(kind));
    base.set("id", Value::str(&format!("sn-{kind}")));
    base.set("enabled", Value::Bool(true));
    base.set("params", Value::object(Obj::new()));
    let made = crate::property_edit::validate_vfx_value("vfxStack", Some(&Value::array(vec![Value::object(base)]))).ok()?.item(0)?;
    let mut effect = made.as_obj()?.clone();
    let mut own = effect.get("params").and_then(Value::as_obj).cloned().unwrap_or_default();
    for (key, value) in params {
        if own.get(key).is_some() {
            own.set(key, Value::Num(*value));
        }
    }
    effect.set("params", Value::object(own));
    Some(Value::object(effect))
}

/// `applyStickNodesFilters(keyframes)`: every imported object's figure effects, by pose, for one timeline. Effects that
/// are not Stick Nodes filters are kept. The number of poses given effects.
fn apply_filters(keyframes: &mut Value) -> usize {
    let Some(frames) = keyframes.make_arr() else { return 0 };
    // Each instance's poses: (keyframe, slot, the effects its filters ask for).
    let mut poses: Vec<(Value, Vec<(usize, usize, BTreeMap<&'static str, Params>)>)> = Vec::new();
    for (k, frame) in frames.iter().enumerate() {
        for (slot, object) in frame.get("objects").and_then(Value::elements).map(|e| e.iter().collect::<Vec<_>>()).unwrap_or_default().iter().enumerate() {
            let Some(source) = object.path(&["_styk", "sticknodes"]).filter(|s| s.truthy()) else { continue };
            let wanted = filter_effects(source.get("filterStyle").filter(|s| !s.is_null()).or(source.get("style")));
            let id = object.get("unique_id").cloned().unwrap_or(Value::Null);
            match poses.iter_mut().find(|(uid, _)| *uid == id) {
                Some((_, list)) => list.push((k, slot, wanted)),
                None => poses.push((id, vec![(k, slot, wanted)])),
            }
        }
    }
    let ours = |id: &str| ORDER.iter().any(|kind| id == format!("sn-{kind}"));
    let mut changed = 0;
    for (_, list) in &poses {
        let kinds: Vec<&str> = ORDER.iter().copied().filter(|kind| list.iter().any(|(_, _, wanted)| wanted.contains_key(kind))).collect();
        for (i, (k, slot, wanted)) in list.iter().enumerate() {
            let Some(object) = frames.get_mut(*k).and_then(Value::make_obj).and_then(|f| f.get_mut("objects")).and_then(Value::make_arr).and_then(|o| o.get_mut(*slot)).and_then(Value::make_obj) else { continue };
            let current: Vec<Value> = object.get("_stykVfx").and_then(|v| v.get("figure")).and_then(Value::elements).map(|e| e.iter().collect()).unwrap_or_default();
            let own: Vec<Value> = current.iter().filter(|e| !e.get("id").and_then(Value::as_str).is_some_and(ours)).cloned().collect();
            let made: Vec<Value> = kinds
                .iter()
                .filter_map(|kind| match wanted.get(kind) {
                    Some(params) => effect(kind, params),
                    None => {
                        // The nearest pose that uses it, before then after, at each distance.
                        let near = (1..list.len()).find_map(|d| i.checked_sub(d).and_then(|j| list[j].2.get(kind)).or_else(|| list.get(i + d).and_then(|p| p.2.get(kind))));
                        effect(kind, &silenced(kind, near.unwrap_or(&Vec::new())))
                    }
                })
                .collect();
            if made.is_empty() && own.len() == current.len() {
                continue;
            }
            let stack: Vec<Value> = made.iter().chain(own.iter()).take(STACK_LIMIT).cloned().collect();
            let mut next = object.get("_stykVfx").and_then(Value::as_obj).cloned().unwrap_or_default();
            if stack.is_empty() {
                next.remove("figure");
            } else {
                next.set("figure", Value::array(stack));
            }
            if next.iter().next().is_some() {
                object.set("_stykVfx", Value::object(next));
            } else {
                object.remove("_stykVfx");
            }
            if !made.is_empty() {
                changed += 1;
            }
        }
    }
    changed
}

/// `cameraWobble(c)`: a Stick Nodes frame camera's wobble as Handheld settings, or `None` when it is off.
fn camera_wobble(c: Option<&Value>) -> Option<Params> {
    let c = c.filter(|c| c.is_object())?;
    let legacy = truthy(c.get("legacyWobble"));
    let (xy, roll, scale) = (legacy || truthy(c.get("wobbleXY")), truthy(c.get("wobbleRotation")), truthy(c.get("wobbleScale")));
    if !xy && !roll && !scale {
        return None;
    }
    let intensity = num(c.get(if legacy { "legacyWobbleIntensity" } else { "wobbleXYIntensity" }), 0.0).max(0.0);
    let speed = num(c.get("wobbleSpeed"), 0.0).max(0.0);
    let frequency = js_round(speed * 50.0) / 100.0;
    let params = vec![
        ("moveX", if xy { intensity.clamp(0.0, 2000.0) } else { 0.0 }),
        ("moveY", if xy { intensity.clamp(0.0, 2000.0) } else { 0.0 }),
        ("roll", if roll { num(c.get("wobbleRotationIntensity"), 0.0).abs().clamp(0.0, 90.0) } else { 0.0 }),
        ("zoom", if scale { round4((if intensity != 0.0 { intensity } else { 8.0 }) / 250.0).clamp(0.0, 4.0) } else { 0.0 }),
        ("frequency", (if frequency != 0.0 { frequency } else { 1.5 }).clamp(0.05, 60.0)),
    ];
    (params[0].1 != 0.0 || params[2].1 != 0.0 || params[3].1 != 0.0).then_some(params)
}

/// `wobbleClips(keyframes)`: a Handheld camera move for each run of main-timeline frames with the same wobble.
fn wobble_clips(keyframes: Option<&Value>) -> Vec<Value> {
    let mut runs: Vec<(f64, f64, Params)> = Vec::new();
    let mut tick = 0.0;
    for frame in keyframes.and_then(Value::elements).map(|e| e.iter().collect::<Vec<_>>()).unwrap_or_default() {
        let wobble = camera_wobble(frame.path(&["_sticknodesFrame", "camera"]));
        let n = match frame.get("duration_raw").and_then(Value::as_f64) {
            Some(v) if v != 0.0 && !v.is_nan() => v.max(1.0),
            _ => 1.0,
        };
        if let Some(w) = wobble {
            match runs.last_mut() {
                Some(last) if last.0 + last.1 == tick && last.2 == w => last.1 += n,
                _ => runs.push((tick, n, w)),
            }
        }
        tick += n;
    }
    runs.into_iter()
        .take(CAMERA_MOTION_LIMIT)
        .enumerate()
        .map(|(i, (start, duration, params))| {
            let fade = 6f64.min((duration / 4.0).floor());
            let mut values = Obj::new();
            for (key, default) in HANDHELD {
                let value = match key {
                    "roughness" => 0.2,
                    "fadeIn" | "fadeOut" => fade,
                    _ => params.iter().find(|(k, _)| *k == key).map_or(default, |(_, v)| *v),
                };
                values.set(key, Value::Num(value));
            }
            let mut clip = Obj::new();
            clip.set("id", Value::str(&format!("sticknodes-wobble-{}", i + 1)));
            clip.set("type", Value::str("handheld"));
            clip.set("start", Value::Num(start));
            clip.set("duration", Value::Num(duration));
            clip.set("enabled", Value::Bool(true));
            clip.set("params", Value::object(values));
            Value::object(clip)
        })
        .collect()
}

/// `upgradeStickNodesFilters(document)`: a Stick Nodes import saved before filters became effects gains them, once.
/// The number of poses given effects (0 for every other document).
pub(crate) fn upgrade(report: &mut Value) -> usize {
    let marker = report.path(&["_styk", "sticknodes"]).filter(|m| m.is_object());
    if marker.is_none() || marker.and_then(|m| m.get("filters")).and_then(Value::as_f64).is_some_and(|v| v >= FILTERS_VERSION) {
        return 0;
    }
    fn walk(document: &mut Value, depth: usize) -> usize {
        if depth > 64 {
            return 0;
        }
        let mut changed = document.make_obj().and_then(|d| d.get_mut("keyframes")).map_or(0, apply_filters);
        if let Some(figures) = document.make_obj().and_then(|d| d.get_mut("figure_types")).and_then(Value::make_arr) {
            for figure in figures.iter_mut() {
                if let Some(clip) = figure.make_obj().and_then(|f| f.get_mut("_styk")).and_then(Value::make_obj).and_then(|s| s.get_mut("movieclip")).and_then(Value::make_obj).and_then(|m| m.get_mut("document")) {
                    changed += walk(clip, depth + 1);
                }
            }
        }
        changed
    }
    let changed = walk(report, 0);
    let existing: Vec<Value> = report.path(&["_styk", "cameraMotion", "clips"]).and_then(Value::elements).map(|e| e.iter().collect()).unwrap_or_default();
    let room = CAMERA_MOTION_LIMIT.saturating_sub(existing.len());
    if room > 0 && !existing.iter().any(|c| c.get("id").and_then(Value::as_str).is_some_and(|id| id.starts_with("sticknodes-wobble-"))) {
        let clips: Vec<Value> = wobble_clips(report.get("keyframes")).into_iter().take(room).collect();
        if !clips.is_empty() {
            let mut motion = Obj::new();
            motion.set("version", Value::Num(1.0));
            motion.set("clips", Value::array(existing.into_iter().chain(clips).collect()));
            if let Some(styk) = report.make_obj().and_then(|r| r.get_mut("_styk")).and_then(Value::make_obj) {
                styk.set("cameraMotion", Value::object(motion));
            }
        }
    }
    if let Some(marker) = report.make_obj().and_then(|r| r.get_mut("_styk")).and_then(Value::make_obj).and_then(|s| s.get_mut("sticknodes")).and_then(Value::make_obj) {
        marker.set("filters", Value::Num(FILTERS_VERSION));
    }
    changed
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(text: &str) -> Value {
        styk_doc::json::parse(text.as_bytes()).unwrap()
    }

    #[test]
    fn an_older_import_gains_its_filters_as_effects_and_its_wobble_as_a_handheld_move_once() {
        let mut report = parse(
            r#"{"_styk":{"sticknodes":{}},"figure_types":[],"keyframes":[
            {"duration_raw":4,"_sticknodesFrame":{"camera":{"wobbleXY":true,"wobbleXYIntensity":5,"wobbleSpeed":3}},"objects":[{"unique_id":1,"_styk":{"sticknodes":{"style":{"invert":true,"tintAmount":0.5,"tintColor":{"r":255,"g":0,"b":0}}}}}]},
            {"duration_raw":4,"objects":[{"unique_id":1,"_styk":{"sticknodes":{"style":{}}},"_stykVfx":{"figure":[{"version":2,"type":"blur","id":"mine","enabled":true,"params":{}}]}}]}]}"#,
        );
        assert_eq!(upgrade(&mut report), 2);
        let stack = |k: usize| {
            let frame = report.get("keyframes").and_then(|f| f.item(k)).unwrap();
            let object = frame.get("objects").and_then(|o| o.item(0)).unwrap();
            object.path(&["_stykVfx", "figure"]).cloned().unwrap()
        };
        let ids = |k: usize| stack(k).elements().unwrap().iter().map(|e| e.get("id").and_then(Value::as_str).unwrap().to_string()).collect::<Vec<_>>();
        assert_eq!(ids(0), ["sn-grade", "sn-tint"]);
        // The pose without filters has them at rest, its own effect after them.
        assert_eq!(ids(1), ["sn-grade", "sn-tint", "mine"]);
        let tint = |k: usize| stack(k).item(1).and_then(|e| e.path(&["params", "mix"]).and_then(Value::as_f64)).unwrap();
        assert_eq!((tint(0), tint(1)), (0.5, 0.0));
        assert_eq!(stack(0).item(0).and_then(|e| e.path(&["params", "invert"]).and_then(Value::as_f64)), Some(1.0));
        let clips = report.path(&["_styk", "cameraMotion", "clips"]).unwrap();
        assert_eq!(clips.array_len(), Some(1));
        assert_eq!(clips.item(0).and_then(|c| c.path(&["params", "moveX"]).and_then(Value::as_f64)), Some(5.0));
        assert_eq!(report.path(&["_styk", "sticknodes", "filters"]).and_then(Value::as_f64), Some(1.0));
        // Once: a second opening changes nothing.
        let before = styk_doc::json::to_string(&report);
        assert_eq!(upgrade(&mut report), 0);
        assert_eq!(styk_doc::json::to_string(&report), before);
    }

    #[test]
    fn a_document_that_is_not_an_older_import_is_left_alone() {
        let mut plain = parse(r#"{"_styk":{},"keyframes":[{"objects":[{"unique_id":1,"_styk":{"sticknodes":{"style":{"invert":true}}}}]}]}"#);
        let before = styk_doc::json::to_string(&plain);
        assert_eq!(upgrade(&mut plain), 0);
        assert_eq!(styk_doc::json::to_string(&plain), before);
    }
}
