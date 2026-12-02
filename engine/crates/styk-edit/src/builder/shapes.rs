//! Stick Nodes shapes made in Build (StykNowdz, docs/sticknodes-import.md): Triangle, Trapezoid, Ellipse and Polygon
//! are a circle-fill segment plus the same `_sticknodes` shape the importer writes, and a round or square line can
//! carry a curve. These commands write that shape into the figure definition as one `native-properties` entry, so it
//! draws, saves and undoes like any other builder style. The JavaScript twins of the rules are in
//! src/sticknodes/geometry.mjs.
use super::{Entry, field, segment_path, segments_of};
use crate::record::num;
use crate::{EditError, Editor, invalid_with};
use styk_doc::{Obj, Value};

/// The shapes Build can make (`AUTHORED_SHAPES`).
pub(crate) const AUTHORED: [&str; 4] = ["triangle", "trapezoid", "ellipse", "polygon"];
/// Polygon sides (`POLYGON_SIDES`).
const SIDES: (f64, f64, f64) = (3.0, 256.0, 5.0);
/// Widths and curves Build accepts, as for a joint's width.
const LIMIT: f64 = 1e6;

fn invalid(key: &str) -> EditError {
    EditError::Invalid(key.into())
}

fn shape_kind(segment: &Value) -> Option<&str> {
    segment.get("_sticknodes").and_then(|s| s.get("kind")).and_then(Value::as_str)
}

/// `authoredShapeOf(segment)`: the shape Build made of a circle-fill segment, if any.
pub(crate) fn authored_shape_of(segment: &Value) -> Option<&'static str> {
    if segment.get("primitive_code").and_then(Value::as_f64) != Some(3.0) {
        return None;
    }
    let kind = shape_kind(segment)?;
    AUTHORED.iter().copied().find(|k| *k == kind)
}

/// `curvableKind(segment)`: the shape kind that carries a curve for this segment (round lines, square lines and
/// trapezoids), if it can have one.
fn curvable_kind(segment: &Value) -> Option<&'static str> {
    if authored_shape_of(segment) == Some("trapezoid") {
        return Some("trapezoid");
    }
    match segment.get("primitive_code").and_then(Value::as_f64) {
        Some(0.0) => Some("rounded-segment"),
        Some(6.0) => Some("segment"),
        _ => None,
    }
}

/// `bendableSegment(segment)`: a right-drag can bend round lines, square lines and Stick Nodes trapezoids; `code` is
/// the segment's primitive code as the caller reads it.
pub(crate) fn bendable(segment: &Value, code: f64) -> bool {
    code == 0.0 || code == 6.0 || authored_shape_of(segment) == Some("trapezoid")
}

/// `authoredShape(kind, thickness)`: the shape written when Build makes `kind`. A Trapezoid starts at the part's width
/// and halves toward its end; a Polygon starts with five sides.
pub(crate) fn authored_shape(kind: &str, thickness: f64) -> Value {
    let mut shape = Obj::new();
    shape.set("kind", Value::str(kind));
    match kind {
        "trapezoid" => {
            shape.set("trapezoid_top_thickness_ratio", Value::Num(-1.0));
            shape.set("trapezoid_thickness_start", Value::Num(thickness));
            shape.set("trapezoid_thickness_end", Value::Num(thickness / 2.0));
        }
        "polygon" => shape.set("num_polygon_vertices", Value::Num(SIDES.2)),
        _ => {}
    }
    Value::object(shape)
}

/// `trapezoidWidths(shape, thickness)`: start and end widths of a trapezoid. A negative top ratio selects the explicit
/// start and end fields; otherwise the end is a ratio of the width.
fn trapezoid_widths(shape: &Obj, thickness: f64) -> (f64, f64) {
    let f = |key: &str| shape.get(key).and_then(Value::as_f64);
    let ratio = f("trapezoid_top_thickness_ratio").unwrap_or(0.5);
    if ratio < 0.0 {
        (f("trapezoid_thickness_start").unwrap_or(thickness).abs(), f("trapezoid_thickness_end").unwrap_or(thickness / 2.0).abs())
    } else {
        (thickness, (thickness * ratio).abs())
    }
}

/// The options each shape has, by the names `setShapeOptions` takes, and the `_sticknodes` field each one writes.
fn options_of(kind: &str) -> &'static [(&'static str, &'static str)] {
    match kind {
        "triangle" => &[("flip", "triangle_upside_down"), ("lean", "right_triangle_direction")],
        "ellipse" => &[("half", "half_arc"), ("flip", "triangle_upside_down")],
        "polygon" => &[("sides", "num_polygon_vertices")],
        "trapezoid" => &[("circular", "curve_circulization"), ("curve", "sagitta"), ("start", "trapezoid_thickness_start"), ("end", "trapezoid_thickness_end")],
        _ => &[("circular", "curve_circulization"), ("curve", "sagitta")],
    }
}

/// A number within `min..=max`, named in the error as the interface's own field error does.
fn number_in(value: &Value, min: f64, max: f64, whole: bool) -> Result<f64, EditError> {
    let value = value.as_f64().filter(|v| v.is_finite() && (*v as f32).is_finite()).ok_or_else(|| invalid("errors.nativePropertyEdit.enterAFiniteNumberWithinTheNativeRange"))?;
    if whole && value.fract() != 0.0 {
        return Err(invalid("errors.nativePropertyEdit.enterAWholeNumber"));
    }
    if !(min..=max).contains(&value) {
        return Err(invalid_with("errors.nativePropertyEdit.enterAValueFromTo", vec![("min", Value::Num(min)), ("max", Value::Num(max))]));
    }
    Ok(value)
}

impl Editor {
    /// The selected part and the shape kind it is made as, for the shape commands.
    fn shape_selection(&self) -> Result<Option<(usize, usize, Value)>, EditError> {
        let Some(selected) = self.builder_selection()? else { return Ok(None) };
        let segment = segments_of(&selected.figure).get(selected.joint).cloned();
        Ok(segment.map(|segment| (selected.index, selected.joint, segment)))
    }

    /// `setShapeOptions(patch)`: options of the selected part's shape. Triangle: `flip`, `lean` (-1, 0 or 1: the tip on
    /// the left edge, centred or on the right edge). Ellipse: `half`, `flip`. Polygon: `sides` (3 to 256). Round lines,
    /// square lines and trapezoids: `curve` (px; negative bends the other way) and `circular`. Trapezoid: `start` and
    /// `end` widths, which make both ends explicit and keep its other imported fields. A line left with nothing but its
    /// kind is a plain line again. False when the part has no such shape or nothing changes.
    pub(crate) fn set_shape_options(&mut self, patch: Option<&Value>) -> Result<Value, EditError> {
        let Some((index, joint, segment)) = self.shape_selection()? else { return Ok(Value::Bool(false)) };
        let Some(kind) = authored_shape_of(&segment).or_else(|| curvable_kind(&segment)) else { return Ok(Value::Bool(false)) };
        let Some(fields) = patch.and_then(Value::as_obj).filter(|p| !p.is_empty()) else {
            return Err(invalid("errors.editorBuilderBranch.shapeOptionNeedsTrueFalseOrATip"));
        };
        let options = options_of(kind);
        let thickness = num(&segment, "thickness").unwrap_or(0.0);
        let mut shape = match segment.get("_sticknodes").and_then(Value::as_obj) {
            Some(current) if shape_kind(&segment) == Some(kind) => current.clone(),
            _ => {
                let mut fresh = Obj::new();
                fresh.set("kind", Value::str(kind));
                fresh
            }
        };
        let mut numeric = None;
        for (name, value) in fields.iter() {
            let Some((option, key)) = options.iter().find(|(option, _)| **option == **name) else {
                return Err(invalid("errors.editorBuilderBranch.thisShapeDoesNotHaveThatOption"));
            };
            match *option {
                "lean" => {
                    let lean = value.as_f64().filter(|v| [-1.0, 0.0, 1.0].contains(v)).ok_or_else(|| invalid("errors.editorBuilderBranch.shapeOptionNeedsTrueFalseOrATip"))?;
                    if lean == 0.0 {
                        shape.remove(key);
                    } else {
                        shape.set(key, Value::Num(lean));
                    }
                }
                "sides" => {
                    shape.set(key, Value::Num(number_in(value, SIDES.0, SIDES.1, true)?));
                    numeric = Some("Polygon sides");
                }
                "curve" => {
                    let curve = number_in(value, -LIMIT, LIMIT, false)?;
                    if curve == 0.0 {
                        shape.remove(key);
                    } else {
                        shape.set(key, Value::Num(curve));
                    }
                    numeric = Some("Segment curve");
                }
                "start" | "end" => {
                    let width = number_in(value, 0.0, LIMIT, false)?;
                    let (start, end) = trapezoid_widths(&shape, thickness);
                    let ratio = shape.get("trapezoid_top_thickness_ratio").and_then(Value::as_f64).unwrap_or(0.5);
                    shape.set("trapezoid_top_thickness_ratio", Value::Num(if ratio < 0.0 { ratio } else { -1.0 }));
                    shape.set("trapezoid_thickness_start", Value::Num(if *option == "start" { width } else { start }));
                    shape.set("trapezoid_thickness_end", Value::Num(if *option == "end" { width } else { end }));
                    numeric = Some(if *option == "start" { "Trapezoid start thickness" } else { "Trapezoid end thickness" });
                }
                _ => {
                    let on = value.as_bool().ok_or_else(|| invalid("errors.editorBuilderBranch.shapeOptionNeedsTrueFalseOrATip"))?;
                    if on {
                        shape.set(key, Value::Bool(true));
                    } else {
                        shape.remove(key);
                    }
                }
            }
        }
        let path = segment_path(joint, "_sticknodes");
        // A round or square line left with nothing but its kind is an ordinary line again.
        let plain = !AUTHORED.contains(&kind) && shape.len() == 1;
        let entry = if plain { Entry { path, value: None } } else { field(path, Value::object(shape)) };
        let label = if fields.len() == 1 { numeric.unwrap_or("Change shape options") } else { "Change shape options" };
        self.native_properties(label, index, vec![entry]).map(Value::Bool)
    }

    /// `setTrapezoidRounding({start, end})`: rounds (true) or squares (false) the start and/or end of the selected
    /// Trapezoid; its other fields are kept. False when the part is not a Trapezoid or nothing changes.
    pub(crate) fn set_trapezoid_rounding(&mut self, patch: Option<&Value>) -> Result<Value, EditError> {
        let Some((index, joint, segment)) = self.shape_selection()? else { return Ok(Value::Bool(false)) };
        if authored_shape_of(&segment) != Some("trapezoid") {
            return Ok(Value::Bool(false));
        }
        let fields = patch.and_then(Value::as_obj).filter(|p| !p.is_empty() && p.iter().all(|(key, value)| matches!(&**key, "start" | "end") && value.as_bool().is_some()));
        let Some(fields) = fields else { return Err(invalid("errors.editorBuilderBranch.roundedEndsMustBeTrueOrFalse")) };
        let mut shape = segment.get("_sticknodes").and_then(Value::as_obj).cloned().unwrap_or_default();
        for (end, value) in fields.iter() {
            let key = format!("trapezoid_is_rounded_{end}");
            if value.as_bool() == Some(true) {
                shape.set(&key, Value::Bool(true));
            } else {
                shape.remove(&key);
            }
        }
        self.native_properties("Round trapezoid ends", index, vec![field(segment_path(joint, "_sticknodes"), Value::object(shape))]).map(Value::Bool)
    }
}

/// `convertSegment(shape)` to or from a shape Build makes: the `_sticknodes` entry to merge into the style entries.
/// Choosing one of `AUTHORED` writes its starting shape unless the part already is it; choosing anything else drops
/// such a shape so the part draws normally again. `None` when the shape field is left as it is.
pub(crate) fn authored_entry(segment: &Value, joint: usize, chosen: Option<&str>) -> Option<Entry> {
    let path = segment_path(joint, "_sticknodes");
    match chosen {
        Some(kind) => (shape_kind(segment) != Some(kind)).then(|| field(path, authored_shape(kind, num(segment, "thickness").unwrap_or(0.0)))),
        None => shape_kind(segment).is_some_and(|kind| AUTHORED.contains(&kind)).then(|| Entry { path, value: None }),
    }
}

/// `shapePatch`'s curve rule: a curved round or square line stores its curve in a shape whose kind follows the cap
/// style, and turning it into any other primitive drops the curve. `None` when the segment has no curve shape.
pub(crate) fn curve_entry(segment: &Value, index: usize, target: i32) -> Option<Entry> {
    let curve = segment.get("_sticknodes")?;
    let current = shape_kind(segment).filter(|k| matches!(*k, "segment" | "rounded-segment"))?;
    let path = segment_path(index, "_sticknodes");
    if target == 0 || target == 6 {
        let kind = if target == 6 { "segment" } else { "rounded-segment" };
        (current != kind).then(|| {
            let mut shape = curve.as_obj().cloned().unwrap_or_default();
            shape.set("kind", Value::str(kind));
            field(path, Value::object(shape))
        })
    } else {
        Some(Entry { path, value: None })
    }
}
