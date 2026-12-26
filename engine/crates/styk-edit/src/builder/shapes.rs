//! Stick Nodes shapes made in Build (StykNowdz, docs/sticknodes-import.md): Triangle, Trapezoid, Ellipse and Polygon
//! are a circle-fill segment plus the same `_sticknodes` shape the importer writes, and a round or square line can
//! carry a curve. These commands write that shape into the figure definition as one `native-properties` entry, so it
//! draws, saves and undoes like any other builder style. A trapezoid's widths and rounded ends are each frame's own
//! instead (StykNowdz): they go into the frames chosen, as one figure-range step, as `_sticknodesShapes` entries marked
//! `styk_frame` that hold only those fields. The JavaScript twins of the rules are in src/sticknodes/geometry.mjs.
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

    /// `setShapeOptions(patch, indices, options)`: options of the selected part's shape. Triangle: `flip`, `lean` (-1, 0
    /// or 1: the tip on the left edge, centred or on the right edge). Ellipse: `half`, `flip`. Polygon: `sides` (3 to
    /// 256). Round lines, square lines and trapezoids: `curve` (px; negative bends the other way) and `circular`.
    /// Trapezoid: `start` and `end` widths, which make both ends explicit and keep its other imported fields. A line left
    /// with nothing but its kind is a plain line again. StykNowdz: a trapezoid's widths are the frame's own
    /// (`_sticknodesShapes`, as Joint width is), set in the chosen frames (`indices`; the frame on show when none) and
    /// tweened between keys; the other options are the part's, in every frame. False when the part has no such shape or
    /// nothing changes.
    pub(crate) fn set_shape_options(&mut self, patch: Option<&Value>, indices: Option<&Value>, options: Option<&Value>) -> Result<Value, EditError> {
        let Some((index, joint, segment)) = self.shape_selection()? else { return Ok(Value::Bool(false)) };
        let Some(fields) = patch.and_then(Value::as_obj).filter(|p| !p.is_empty()) else {
            return Err(invalid("errors.editorBuilderBranch.shapeOptionNeedsTrueFalseOrATip"));
        };
        let Some((shape, label)) = patched_shape(&segment, segment.get("_sticknodes").and_then(Value::as_obj), fields)? else { return Ok(Value::Bool(false)) };
        if fields.iter().all(|(name, _)| FRAME_OPTIONS.contains(&&**name)) {
            return self.shape_in_frames(ShapeEdit { joint, patch: fields.clone(), rounding: false }, label, indices, options);
        }
        let path = segment_path(joint, "_sticknodes");
        let entry = match shape { None => Entry { path, value: None }, Some(shape) => field(path, shape) };
        self.native_properties(label, index, vec![entry]).map(Value::Bool)
    }

    /// `setTrapezoidRounding({start, end}, indices, options)`: rounds (true) or squares (false) the start and/or end of
    /// the selected Trapezoid, in the chosen frames (StykNowdz: the frame's own, as its widths are; the frame on show when
    /// none are chosen); its other fields are kept. False when the part is not a Trapezoid or nothing changes.
    pub(crate) fn set_trapezoid_rounding(&mut self, patch: Option<&Value>, indices: Option<&Value>, options: Option<&Value>) -> Result<Value, EditError> {
        let Some((_, joint, segment)) = self.shape_selection()? else { return Ok(Value::Bool(false)) };
        if authored_shape_of(&segment) != Some("trapezoid") {
            return Ok(Value::Bool(false));
        }
        let fields = patch.and_then(Value::as_obj).filter(|p| !p.is_empty() && p.iter().all(|(key, value)| matches!(&**key, "start" | "end") && value.as_bool().is_some()));
        let Some(fields) = fields else { return Err(invalid("errors.editorBuilderBranch.roundedEndsMustBeTrueOrFalse")) };
        self.shape_in_frames(ShapeEdit { joint, patch: fields.clone(), rounding: true }, "Round trapezoid ends", indices, options)
    }

    /// A shape edit of the selected figure in the chosen frames as one figure-range step (`crate::range`): true when a
    /// frame changed.
    fn shape_in_frames(&mut self, edit: ShapeEdit, label: &str, indices: Option<&Value>, options: Option<&Value>) -> Result<Value, EditError> {
        let mut given = options.and_then(Value::as_obj).cloned().unwrap_or_default();
        if given.get("label").is_none() {
            given.set("label", Value::str(label));
        }
        if let Some(uid) = self.selection.uid {
            given.set("uids", Value::array(vec![Value::Num(uid as f64)]));
        }
        let chosen = indices.filter(|i| !i.is_null());
        if chosen.is_none() {
            given.set("atPlayhead", Value::Bool(true));
        }
        let outcome = self.apply_figure_range(crate::range::Request::Shape(Box::new(edit)), crate::range::Options::of(&Value::object(given), chosen))?;
        Ok(Value::Bool(outcome.get("changedFrames").and_then(Value::as_f64).is_some_and(|n| n > 0.0)))
    }
}

/// The shape options a frame keeps of its own (StykNowdz): a trapezoid's widths, as Joint width is.
const FRAME_OPTIONS: [&str; 2] = ["start", "end"];

/// A shape edit planned in each chosen frame: the selected part (`joint` of the edited figure), and `setShapeOptions`'
/// `patch` or `setTrapezoidRounding`'s (`rounding`).
#[derive(Clone, Debug)]
pub(crate) struct ShapeEdit {
    pub joint: usize,
    pub patch: Obj,
    pub rounding: bool,
}

/// `segment`'s shape `current` (its own in a frame, or its definition's) with `fields` set (`setShapeOptions`): the new
/// shape, `None` inside when a round or square line is left plain, and the edit's label. `None` when the part has no such
/// shape. Refused as the command is.
pub(crate) fn patched_shape(segment: &Value, current: Option<&Obj>, fields: &Obj) -> Result<Option<(Option<Value>, &'static str)>, EditError> {
    let Some(kind) = authored_shape_of(segment).or_else(|| curvable_kind(segment)) else { return Ok(None) };
    let options = options_of(kind);
    let thickness = num(segment, "thickness").unwrap_or(0.0);
    let mut shape = match current {
        Some(current) if current.get("kind").and_then(Value::as_str) == Some(kind) => current.clone(),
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
    // A round or square line left with nothing but its kind is an ordinary line again.
    let plain = !AUTHORED.contains(&kind) && shape.len() == 1;
    let label = if fields.len() == 1 { numeric.unwrap_or("Change shape options") } else { "Change shape options" };
    Ok(Some(((!plain).then(|| Value::object(shape)), label)))
}

/// `setTrapezoidRounding`'s fields on the trapezoid shape `current`.
fn rounded_shape(current: &Obj, fields: &Obj) -> Obj {
    let mut shape = current.clone();
    for (end, value) in fields.iter() {
        let key = format!("trapezoid_is_rounded_{end}");
        if value.as_bool() == Some(true) {
            shape.set(&key, Value::Bool(true));
        } else {
            shape.remove(&key);
        }
    }
    shape
}

/// The fields of a trapezoid a frame keeps of its own (StykNowdz, `styk_frame`): its widths and rounded ends.
const FRAME_FIELDS: [&str; 5] = ["trapezoid_top_thickness_ratio", "trapezoid_thickness_start", "trapezoid_thickness_end", "trapezoid_is_rounded_start", "trapezoid_is_rounded_end"];

/// The shape a part draws in a frame (`sticknodesShape`): the part's own `part` with the frame's `own` widths and rounded
/// ends when Build set them there (`styk_frame`), or an imported frame's shape instead of the part's.
fn merged(part: &Obj, own: Option<&Obj>) -> Obj {
    match own {
        Some(own) if own.get("styk_frame").is_some_and(Value::truthy) => {
            let mut shape = part.clone();
            for key in FRAME_FIELDS {
                match own.get(key) {
                    Some(value) => shape.set(key, value.clone()),
                    None => {
                        shape.remove(key);
                    }
                }
            }
            shape
        }
        Some(own) => own.clone(),
        None => part.clone(),
    }
}

/// Whether two trapezoids have the same widths and rounded ends (an end left out is square).
fn same_frame_fields(a: &Obj, b: &Obj) -> bool {
    let read = |shape: &Obj, key: &str| match shape.get(key) {
        Some(Value::Bool(false)) | None => None,
        Some(value) => Some(styk_doc::json::to_string(value)),
    };
    FRAME_FIELDS.iter().all(|key| read(a, key) == read(b, key))
}

/// StykNowdz: a shape edit in one frame (`crate::range_plan::plan`): the edited Trapezoid of the selected figure takes its
/// widths or rounded ends in the frame's own `_sticknodesShapes`, which drops them again when they are the part's own (an
/// imported frame's shape is edited where it is). `None` when the figure is not in the frame, its part is not a Trapezoid,
/// or nothing changes.
pub(crate) fn plan_frame(figures: &[Value], frame: &Value, slots: &[usize], edit: &ShapeEdit) -> Result<Option<crate::range_plan::Planned>, EditError> {
    let objects: Vec<Value> = frame.get("objects").and_then(Value::elements).map(|e| e.iter().collect()).unwrap_or_default();
    let mut next = objects.clone();
    let mut changed = Vec::new();
    let json = styk_doc::json::to_string;
    for &slot in slots {
        let object = &objects[slot];
        let Some(figure) = figures.iter().find(|f| f.get("figure_type_id").is_some() && f.get("figure_type_id") == object.get("figure_type_id")) else { continue };
        let Some(segment) = segments_of(figure).get(edit.joint).cloned() else { continue };
        let (Some(id), Some(part)) = (segment.get("segment_id").and_then(Value::as_f64), segment.get("_sticknodes").and_then(Value::as_obj)) else { continue };
        if authored_shape_of(&segment) != Some("trapezoid") {
            continue;
        }
        let key = format!("{}", id as i64);
        let mut shapes = object.get("_sticknodesShapes").and_then(Value::as_obj).cloned().unwrap_or_default();
        let own = shapes.get(&key).and_then(Value::as_obj).cloned();
        let imported = own.as_ref().is_some_and(|own| !own.get("styk_frame").is_some_and(Value::truthy));
        let current = merged(part, own.as_ref());
        if imported && current.get("kind").and_then(Value::as_str) != Some("trapezoid") {
            continue;
        }
        let shape = if edit.rounding {
            rounded_shape(&current, &edit.patch)
        } else {
            match patched_shape(&segment, Some(&current), &edit.patch)?.and_then(|(shape, _)| shape).and_then(|shape| shape.as_obj().cloned()) {
                Some(shape) => shape,
                None => continue,
            }
        };
        if imported {
            shapes.set(&key, Value::object(shape));
        } else if same_frame_fields(&shape, part) {
            shapes.remove(&key);
        } else {
            let mut own = Obj::new();
            own.set("kind", Value::str("trapezoid"));
            own.set("styk_frame", Value::Bool(true));
            for field in FRAME_FIELDS {
                if let Some(value) = shape.get(field).filter(|v| !matches!(v, Value::Bool(false))) {
                    own.set(field, value.clone());
                }
            }
            shapes.set(&key, Value::object(own));
        }
        let mut record = object.as_obj().cloned().unwrap_or_default();
        if shapes.is_empty() {
            record.remove("_sticknodesShapes");
        } else {
            record.set("_sticknodesShapes", Value::object(shapes));
        }
        let record = Value::object(record);
        if json(&record) != json(object) {
            next[slot] = record;
            if let Some(uid) = object.get("unique_id").and_then(Value::as_f64) {
                changed.push(uid as u32);
            }
        }
    }
    if changed.is_empty() {
        return Ok(None);
    }
    let mut out = frame.as_obj().cloned().unwrap_or_default();
    out.set("objects", Value::array(next));
    Ok(Some(crate::range_plan::Planned { frame: Value::object(out), changed, structural: false }))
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
