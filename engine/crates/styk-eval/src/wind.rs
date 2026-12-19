//! Wind (StykNowdz, docs/BLENDER-LITE.md "Wind"): a scene-wide wind, like Blender's Wind force field, that blows on
//! what moves by itself on the stage: cloth ([`crate::cloth`]), swaying bones ([`crate::sway`]) and puffs
//! ([`crate::puffs`]). It is the air's own speed, which they answer as they answer the figure moving through still air;
//! gusts make it rise and fall over time. Stored as the document's `_stykWind`: `{strength, angle, gust}`, and keyed on
//! the Scene track as a pose's `_stykWind` (each key holds its wind until the next; what it blows eases into a change
//! by itself). A wind can blow from a spot (`_stykWind` `x`, `y`, `reach`, the document's only), like a fan: strongest
//! there, fading out by `reach` and blowing only ahead of it.
use styk_doc::Value;
use styk_math::{cos, sin};

/// The scene's wind.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Wind {
    /// How fast the air moves, in stage pixels a tick.
    pub strength: f64,
    /// Which way it blows, radians on screen (0: to the right, a quarter turn: down).
    pub angle: f64,
    /// How much it gusts, 0 (steady) to 1.
    pub gust: f64,
}

/// The most a wind may be: stage pixels a tick.
pub const MOST: f64 = 60.0;

/// Where a wind blows from, like a fan ([`Spot::share`]).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Spot {
    /// The fan, in stage pixels.
    pub at: [f64; 2],
    /// How far ahead of it the wind reaches, in stage pixels.
    pub reach: f64,
}

/// How far behind the fan its wind fades out, as a part of its reach.
const BEHIND: f64 = 0.15;

impl Spot {
    /// `_stykWind`'s `x`, `y` and `reach`; `None` without a reach (the wind blows everywhere).
    pub fn parse(value: &Value) -> Option<Spot> {
        let number = |key: &str| value.get(key).and_then(Value::as_f64).filter(|v| v.is_finite());
        let reach = number("reach").filter(|&r| r > 0.0)?;
        Some(Spot { at: [number("x").unwrap_or(0.0), number("y").unwrap_or(0.0)], reach })
    }

    /// How much of a wind blowing `angle` (radians) reaches `point`: all of it at the fan and ahead of it close by,
    /// fading smoothly to none at its reach, and none behind it.
    pub fn share(&self, point: [f64; 2], angle: f64) -> f64 {
        let (dx, dy) = (point[0] - self.at[0], point[1] - self.at[1]);
        let u = (1.0 - (dx * dx + dy * dy).sqrt() / self.reach).clamp(0.0, 1.0);
        let along = dx * cos(angle) + dy * sin(angle);
        let ahead = (along / (BEHIND * self.reach) + 1.0).clamp(0.0, 1.0);
        u * u * (3.0 - 2.0 * u) * ahead
    }
}

impl Wind {
    /// `_stykWind` as stored, `{strength, angle (degrees), gust (0–100)}`; `None` for no wind.
    pub fn parse(value: &Value) -> Option<Wind> {
        Wind::key(value).flatten()
    }

    /// A pose's `_stykWind`: `None` when it sets none (the document's wind blows), `Some(None)` for a still key.
    pub fn key(value: &Value) -> Option<Option<Wind>> {
        let number = |key: &str| value.get(key).and_then(Value::as_f64).filter(|v| v.is_finite());
        let strength = number("strength")?.clamp(0.0, MOST);
        Some((strength > 0.0).then(|| Wind { strength, angle: number("angle").unwrap_or(0.0).to_radians(), gust: (number("gust").unwrap_or(0.0) / 100.0).clamp(0.0, 1.0) }))
    }

    /// The air's speed on `tick`, stage pixels a tick.
    pub fn at(&self, tick: f64) -> [f64; 2] {
        let t = if tick.is_finite() { tick } else { 0.0 };
        // Slow swells and quicker flurries, never blowing backwards.
        let gusts = 1.0 + self.gust * (0.55 * sin(0.21 * t) + 0.3 * sin(0.57 * t + 1.3) + 0.15 * sin(1.37 * t + 2.1));
        let speed = self.strength * gusts.max(0.0);
        [speed * cos(self.angle), speed * sin(self.angle)]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_wind_blows_its_way_and_gusts_round_its_strength() {
        let value = |text: &str| styk_doc::json::parse(text.as_bytes()).unwrap();
        assert_eq!(Wind::parse(&value(r#"{"strength":0,"angle":0}"#)), None, "no strength, no wind");
        assert_eq!(Wind::parse(&value(r#"{}"#)), None);
        let steady = Wind::parse(&value(r#"{"strength":10,"angle":90}"#)).unwrap();
        let [x, y] = steady.at(7.0);
        assert!(x.abs() < 1e-9 && (y - 10.0).abs() < 1e-9, "down at 10: {x} {y}");
        assert_eq!(steady.at(3.0), steady.at(50.0), "no gusts: steady");
        let gusty = Wind::parse(&value(r#"{"strength":10,"angle":0,"gust":100}"#)).unwrap();
        let speeds: Vec<f64> = (0..200).map(|t| gusty.at(t as f64)[0]).collect();
        assert!(speeds.iter().all(|&s| (0.0..=20.0).contains(&s)), "never backwards, at most twice as strong");
        assert!(speeds.iter().cloned().fold(0.0, f64::max) > 15.0 && speeds.iter().cloned().fold(f64::MAX, f64::min) < 5.0, "it rises and falls");
        assert_eq!(Wind::parse(&value(r#"{"strength":1000}"#)).unwrap().strength, MOST);
        assert_eq!(Wind::key(&value(r#"{"strength":0}"#)), Some(None), "a still key");
        assert_eq!(Wind::key(&value(r#"{}"#)), None, "a key that sets no wind");
    }

    #[test]
    fn a_fan_blows_ahead_of_itself_and_fades_out_by_its_reach() {
        let value = |text: &str| styk_doc::json::parse(text.as_bytes()).unwrap();
        assert_eq!(Spot::parse(&value(r#"{"strength":10}"#)), None, "no reach: everywhere");
        let fan = Spot::parse(&value(r#"{"x":100,"y":50,"reach":200}"#)).unwrap();
        assert_eq!(fan, Spot { at: [100.0, 50.0], reach: 200.0 });
        // Blowing right.
        assert_eq!(fan.share([100.0, 50.0], 0.0), 1.0, "all of it at the fan");
        let near = fan.share([150.0, 50.0], 0.0);
        let far = fan.share([280.0, 50.0], 0.0);
        assert!(near > far && far > 0.0, "it fades: {near} {far}");
        assert_eq!(fan.share([301.0, 50.0], 0.0), 0.0, "none past its reach");
        assert_eq!(fan.share([20.0, 50.0], 0.0), 0.0, "none behind it");
        assert!((fan.share([100.0, 130.0], 0.0) - fan.share([180.0, 50.0], 0.0)).abs() < 1e-9, "beside it, as far as ahead");
        assert!(fan.share([20.0, 50.0], std::f64::consts::PI) > 0.0, "turned round, it blows the other way");
    }
}
