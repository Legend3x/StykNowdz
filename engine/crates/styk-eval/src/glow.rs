//! Glowing marks (StykNowdz, docs/BLENDER-LITE.md "Glowing marks"): a 3D Nowdz figure's marks, picked by colour across
//! all its textures, light up as one per figure: the anime power-up cue. The mesh's `glow` names a control bone and, for
//! each texture or 2D face drawing with marks, two pictures its shape: the marks in the glow colour with a soft fringe,
//! and their white-hot core. The control bone's stretch is the glow (its rest length is off, twice it full), so it keys
//! and tweens with the pose like any length. Drawn at their depth and never shaded (drawlist): over the faces that show
//! the texture, or right over the 2D face drawing (an eyelid, a mouth shape), under the drawings laid after it; the
//! colour by the glow, the core from past half of it.

use styk_doc::Value;

use crate::spatial::NO_IMAGE;

/// At most this many marks: each of a mesh's textures (`MESH_TEXTURES`) on its faces and as a 2D face drawing.
pub const GLOW_MARKS: usize = 2 * crate::spatial::MESH_TEXTURES;

/// A mesh's glow, compiled: the control bone's index among the figure's joints, and per texture slot its two pictures as
/// document images.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct GlowPlan {
    pub control: usize,
    pub marks: Vec<GlowMarks>,
}

/// One picture's marks: what shows it, the marks in their glow colour and their white-hot core.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct GlowMarks {
    pub on: GlowOn,
    pub color: u32,
    pub core: u32,
}

/// What a mark glows on: the faces showing a texture slot, or a 2D face drawing (its document image).
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum GlowOn {
    Slot(usize),
    Drawing(u32),
}

impl GlowPlan {
    /// `glow: {control, marks: [{texture | image, src, core}]}`, its pictures turned into document images by `image` (a
    /// record and the key path of its data URL); `index_of` finds the control bone by its id. A mark's `image` is the 2D
    /// face drawing it glows on, the same picture as the face's, so it is the same document image. `None` when nothing in
    /// it can draw.
    pub fn compile(glow: &Value, image: &mut dyn FnMut(&Value, &[&str]) -> Option<u32>, index_of: &dyn Fn(u32) -> Option<u32>) -> Option<GlowPlan> {
        let control = index_of(glow.get("control")?.as_f64()? as u32)? as usize;
        let marks: Vec<GlowMarks> = glow.get("marks")?.as_arr()?.iter().take(GLOW_MARKS).filter_map(|m| {
            let on = match m.get("texture").and_then(Value::as_f64) {
                Some(slot) => {
                    (slot >= 0.0 && slot < crate::spatial::MESH_TEXTURES as f64).then_some(())?;
                    GlowOn::Slot(slot as usize)
                }
                None => GlowOn::Drawing(image(m, &["image"])?),
            };
            Some(GlowMarks { on, color: image(m, &["src"]).unwrap_or(NO_IMAGE), core: image(m, &["core"]).unwrap_or(NO_IMAGE) })
        }).filter(|m| m.color != NO_IMAGE || m.core != NO_IMAGE).collect();
        (!marks.is_empty()).then_some(GlowPlan { control, marks })
    }
}

/// How much a figure glows (0 to 1) from its control bone's stretch: rest length is off, twice it full.
pub fn strength(stretch: f64) -> f64 {
    if stretch.is_finite() { (stretch - 1.0).clamp(0.0, 1.0) } else { 0.0 }
}

/// How much the white-hot core shows at a glow: nothing up to half, all of it at full (smoothly).
pub fn core(strength: f64) -> f64 {
    let t = ((strength - 0.5) / 0.5).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// A posed mesh's glow: per texture picture (document image), the colour and core pictures and the opacity each draws at.
#[derive(Clone, Debug, PartialEq)]
pub struct GlowDraw {
    pub marks: Vec<GlowLayer>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct GlowLayer {
    /// The picture's document image: the faces that show it, and the 2D face drawings of it, glow.
    pub image: u32,
    pub color: u32,
    pub core: u32,
    pub color_opacity: f32,
    pub core_opacity: f32,
}

/// The glow of a pose at `strength`, its textures' document images by slot; `None` when nothing glows. One layer per
/// picture: a texture both on faces and drawn on the 2D face glows once wherever it shows.
pub fn draw(plan: &GlowPlan, texture_images: &[u32], strength: f64) -> Option<GlowDraw> {
    if strength <= 0.0 {
        return None;
    }
    let core_opacity = core(strength) as f32;
    let mut marks: Vec<GlowLayer> = Vec::new();
    for m in &plan.marks {
        let image = match m.on {
            GlowOn::Slot(slot) => texture_images.get(slot).copied(),
            GlowOn::Drawing(image) => Some(image),
        };
        let Some(image) = image.filter(|&i| i != NO_IMAGE) else { continue };
        if !marks.iter().any(|l| l.image == image) {
            marks.push(GlowLayer { image, color: m.color, core: m.core, color_opacity: strength as f32, core_opacity });
        }
    }
    (!marks.is_empty()).then_some(GlowDraw { marks })
}

/// A whole texture's box as a 2D face decal maps it (`face::Decal::box_of`): texture coordinates (v up) to the
/// picture's (top to bottom).
pub const WHOLE_TEXTURE: [f64; 6] = [1.0, 0.0, 0.0, 0.0, -1.0, 1.0];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_glow_is_the_control_bones_stretch_past_its_rest_length() {
        assert_eq!(strength(1.0), 0.0, "rest length: off");
        assert_eq!(strength(0.4), 0.0);
        assert_eq!(strength(1.5), 0.5);
        assert_eq!(strength(2.0), 1.0, "twice: full");
        assert_eq!(strength(3.0), 1.0);
        assert_eq!(strength(f64::NAN), 0.0);
        assert_eq!((core(0.5), core(1.0)), (0.0, 1.0), "the core shows past half");
        assert!(core(0.75) > 0.4 && core(0.75) < 0.6);
    }

    #[test]
    fn a_plan_keeps_marks_with_a_picture_and_draws_those_whose_texture_is_shown() {
        let glow = styk_doc::json::parse(br#"{"control":7,"marks":[{"texture":0,"src":"a","core":"b"},{"texture":1,"src":"x"},{"texture":40,"src":"c"},{"texture":2}]}"#).unwrap();
        let mut next: u32 = 10;
        let mut image = |v: &Value, keys: &[&str]| v.get(keys[0]).and_then(Value::as_str).map(|_| { next += 1; next });
        let plan = GlowPlan::compile(&glow, &mut image, &|id| (id == 7).then_some(3)).unwrap();
        assert_eq!(plan, GlowPlan { control: 3, marks: vec![GlowMarks { on: GlowOn::Slot(0), color: 11, core: 12 }, GlowMarks { on: GlowOn::Slot(1), color: 13, core: NO_IMAGE }] });
        assert!(GlowPlan::compile(&glow, &mut |_, _| None, &|_| Some(0)).is_none(), "no pictures: nothing to draw");
        assert!(GlowPlan::compile(&glow, &mut image, &|_| None).is_none(), "no control bone");
        assert_eq!(draw(&plan, &[100, 101], 0.0), None, "off");
        let full = draw(&plan, &[100, NO_IMAGE], 1.0).unwrap();
        assert_eq!(full.marks, vec![GlowLayer { image: 100, color: 11, core: 12, color_opacity: 1.0, core_opacity: 1.0 }], "a slot with no picture doesn't glow");
    }

    #[test]
    fn a_mark_on_a_2d_face_drawing_glows_on_that_picture_once() {
        // The lid picture is document image 50 wherever it is named: the face's state and the mark carry the same data URL.
        let glow = styk_doc::json::parse(br#"{"control":7,"marks":[{"texture":0,"src":"a"},{"image":"lid","src":"b","core":"c"},{"image":"skin","src":"d"},{"src":"e"}]}"#).unwrap();
        let mut image = |v: &Value, keys: &[&str]| v.get(keys[0]).and_then(Value::as_str).map(|s| match s { "lid" => 50, "skin" => 100, "a" => 1, "b" => 2, "c" => 3, _ => 4 });
        let plan = GlowPlan::compile(&glow, &mut image, &|_| Some(0)).unwrap();
        assert_eq!(plan.marks.iter().map(|m| m.on).collect::<Vec<_>>(), vec![GlowOn::Slot(0), GlowOn::Drawing(50), GlowOn::Drawing(100)], "a mark with neither is dropped");
        let half = draw(&plan, &[100], 0.5).unwrap();
        assert_eq!(half.marks.iter().map(|l| (l.image, l.color)).collect::<Vec<_>>(), vec![(100, 1), (50, 2)], "the skin, shown on slot 0 and drawn too, glows once");
        assert_eq!(half.marks[1], GlowLayer { image: 50, color: 2, core: 3, color_opacity: 0.5, core_opacity: 0.0 });
    }
}
