//! Squash and stretch for a whole 3D figure (StykNowdz; `src/squash.mjs` on `main`, docs/SQUASH-STRETCH.md).
//!
//! A posed object may hold `_stykSquash = {amount, angle, from}`: `amount` stretches the figure along a direction on
//! screen (above 1 stretches, below 1 squashes) and thins or widens it across by 1/√amount, so it keeps its volume;
//! `angle` turns that direction from straight up and down (degrees, clockwise); `from` is where it squashes from, 0 the
//! figure's bottom to 1 its top. They key and tween with the pose; a missing value is rest (amount 1). It is applied
//! where the figure meets the screen, after its bones and before perspective, so the pose itself is unchanged.

use styk_doc::{Obj, Value};
use styk_math::{cos, exp, log, sin};

pub const SQUASH_MIN: f64 = 0.2;
pub const SQUASH_MAX: f64 = 5.0;
const ANGLE_LIMIT: f64 = 180.0;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Squash {
    pub amount: f64,
    pub angle: f64,
    pub from: f64,
}

fn finite(value: Option<&Value>) -> Option<f64> {
    value.and_then(Value::as_f64).filter(|v| v.is_finite())
}

/// `readSquash(value)`: a stored value cleaned, or `None` for rest or nothing valid.
pub fn read(value: Option<&Value>) -> Option<Squash> {
    let value = value.filter(|v| v.is_object())?;
    let amount = finite(value.get("amount")).map_or(1.0, |v| v.clamp(SQUASH_MIN, SQUASH_MAX));
    let angle = finite(value.get("angle")).map_or(0.0, |v| v.clamp(-ANGLE_LIMIT, ANGLE_LIMIT));
    let from = finite(value.get("from")).map_or(0.0, |v| v.clamp(0.0, 1.0));
    clean(amount, angle, from)
}

fn clean(amount: f64, angle: f64, from: f64) -> Option<Squash> {
    ((amount - 1.0).abs() >= 1e-6).then_some(Squash { amount, angle, from })
}

/// The stored form: `{amount, angle?, from?}` (a zero angle or start is left out).
pub fn record(squash: &Squash) -> Value {
    let mut out = Obj::new();
    out.set("amount", Value::Num(squash.amount));
    if squash.angle != 0.0 {
        out.set("angle", Value::Num(squash.angle));
    }
    if squash.from != 0.0 {
        out.set("from", Value::Num(squash.from));
    }
    Value::object(out)
}

/// `interpolateSquash(a, b, t)`: the amount and direction tween; a missing side is rest (amount 1, keeping the other
/// side's direction so it doesn't swing). Amounts tween evenly in stretch and squash: halfway from 0.5 to 2 is 1.
pub fn interpolate(a: Option<&Squash>, b: Option<&Squash>, t: f64) -> Option<Squash> {
    if a.is_none() && b.is_none() {
        return None;
    }
    let (ax, bx) = (a.map_or(1.0, |s| s.amount), b.map_or(1.0, |s| s.amount));
    let pick = |f: fn(&Squash) -> f64| (a.or(b).map_or(0.0, f), b.or(a).map_or(0.0, f));
    let (angle_a, angle_b) = pick(|s| s.angle);
    let (from_a, from_b) = pick(|s| s.from);
    let amount = exp(log(ax) + (log(bx) - log(ax)) * t);
    clean(amount.clamp(SQUASH_MIN, SQUASH_MAX), angle_a + (angle_b - angle_a) * t, from_a + (from_b - from_a) * t)
}

/// A figure's rest box in its own space (y down): `[centre x, top, bottom]`.
pub type FigureBox = [f64; 3];

/// The rest box of a 3D figure: its mesh's points, else its bones' rest origins and tips.
pub fn figure_box(figure: &crate::doc::Figure) -> Option<FigureBox> {
    let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    let mut add = |x: f64, y: f64| {
        if x.is_finite() && y.is_finite() {
            x0 = x0.min(x);
            x1 = x1.max(x);
            y0 = y0.min(y);
            y1 = y1.max(y);
        }
    };
    match figure.mesh.as_ref().filter(|m| m.positions.len() >= 3) {
        Some(mesh) => mesh.positions.chunks_exact(3).for_each(|p| add(p[0], p[1])),
        None => {
            for segment in &figure.segments {
                if let Some(crate::rig::Spatial::Bone { origin, tip, .. }) = segment.rig.as_ref().and_then(|r| r.spatial.as_ref()) {
                    add(origin[0], origin[1]);
                    add(tip[0], tip[1]);
                }
            }
        }
    }
    (x0 <= x1).then_some([(x0 + x1) / 2.0, y0, y1])
}

/// `squashTransform`: the screen mapping of a squash about the point `from` of the way up the figure (its root when the
/// figure's shape isn't known), placed as the figure is drawn.
#[derive(Clone, Copy, Debug)]
pub struct SquashMap {
    center: [f64; 2],
    axis: [f64; 2],
    along: f64,
    across: f64,
}

impl SquashMap {
    pub fn new(squash: &Squash, root: [f64; 2], figure: Option<FigureBox>, figure_angle: f64, scale: f64, mirror: bool) -> SquashMap {
        let center = match figure {
            Some([px, top, bottom]) => {
                let py = bottom + (top - bottom) * squash.from;
                let (cs, sn, sign) = (cos(figure_angle), sin(figure_angle), if mirror { -1.0 } else { 1.0 });
                [root[0] + (px * cs - py * sign * sn) * scale, root[1] + (px * sn + py * sign * cs) * scale]
            }
            None => root,
        };
        let a = squash.angle * std::f64::consts::PI / 180.0;
        SquashMap { center, axis: [sin(a), -cos(a)], along: squash.amount, across: 1.0 / squash.amount.sqrt() }
    }

    fn apply(&self, [x, y]: [f64; 2], along: f64, across: f64) -> [f64; 2] {
        let [cx, cy] = self.center;
        let [ux, uy] = self.axis;
        let (dx, dy) = (x - cx, y - cy);
        let d = dx * ux + dy * uy;
        let (px, py) = (dx - d * ux, dy - d * uy);
        [cx + d * along * ux + px * across, cy + d * along * uy + py * across]
    }

    /// A point on screen squashed.
    pub fn map(&self, p: [f64; 2]) -> [f64; 2] {
        self.apply(p, self.along, self.across)
    }

    /// A squashed point back where the pose has it.
    pub fn invert(&self, p: [f64; 2]) -> [f64; 2] {
        self.apply(p, 1.0 / self.along, 1.0 / self.across)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rest_is_nothing_and_values_are_kept_in_range() {
        let parse = |text: &str| styk_doc::json::parse(text.as_bytes()).unwrap();
        assert_eq!(read(Some(&parse(r#"{"amount":1}"#))), None);
        assert_eq!(read(Some(&parse(r#"{"amount":9,"angle":400,"from":-1}"#))), Some(Squash { amount: 5.0, angle: 180.0, from: 0.0 }));
        let s = Squash { amount: 2.0, angle: 0.0, from: 0.5 };
        assert_eq!(styk_doc::json::to_string(&record(&s)), r#"{"amount":2,"from":0.5}"#);
    }

    #[test]
    fn amounts_tween_evenly_and_rest_keeps_the_other_sides_direction() {
        let (a, b) = (Squash { amount: 0.5, angle: 30.0, from: 0.0 }, Squash { amount: 2.0, angle: 30.0, from: 0.0 });
        assert_eq!(interpolate(Some(&a), Some(&b), 0.5), None, "halfway from 0.5 to 2 is rest");
        let half = interpolate(Some(&b), None, 0.5).unwrap();
        assert!((half.amount - 2f64.sqrt()).abs() < 1e-9 && half.angle == 30.0);
    }

    #[test]
    fn a_squash_keeps_the_area_and_inverts() {
        let map = SquashMap::new(&Squash { amount: 2.0, angle: 0.0, from: 0.0 }, [100.0, 100.0], None, 0.0, 1.0, false);
        // Straight up and down: y doubles about the root, x shrinks by 1/√2.
        let p = map.map([110.0, 80.0]);
        assert!((p[1] - 60.0).abs() < 1e-9 && (p[0] - (100.0 + 10.0 / 2f64.sqrt())).abs() < 1e-9);
        let back = map.invert(p);
        assert!((back[0] - 110.0).abs() < 1e-9 && (back[1] - 80.0).abs() < 1e-9);
    }
}
