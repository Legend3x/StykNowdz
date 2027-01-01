//! Slow motion (StykNowdz, docs/SLOW-MOTION.md): a clip on the Motion row under which the playhead itself goes slowly. The document keeps
//! its own ticks; the movie shows them for longer, so everything drawn from the playhead slows together, and sounds, which start when it
//! reaches them, play on at their own speed. This is the map between the ticks of the document and the frames of the movie.
//! `src/slow-motion.mjs` holds the same map for the clock of the interface; `tests/fixtures/slow-motion.json` holds both to it.

use crate::doc::CameraMotionClip;

/// The clip's type in `_styk.cameraMotion`.
pub const KIND: &str = "slowmo";
/// The slowest a clip goes, and what a new one goes at.
pub const SLOWEST: f64 = 0.05;
pub const SPEED: f64 = 0.25;
pub const EASE: f64 = 0.5;
/// The last tick the map looks at (a clip may be saved far past the animation's end).
const LAST: f64 = 1_000_000.0;

/// The frames of the movie at each tick of the document: `wall[i]` is the one at tick `i`; past the last, one frame a tick.
#[derive(Clone, Debug, PartialEq)]
pub struct SlowMotion {
    wall: Vec<f64>,
}

/// How long tick `tick` is shown under `clip`, in frames: 1 where it does not slow it.
fn length(clip: &CameraMotionClip, tick: f64) -> f64 {
    let middle = tick + 0.5;
    let age = middle - clip.start;
    if clip.kind != KIND || !clip.enabled || age < 0.0 || age >= clip.duration || clip.muted.iter().any(|r| middle >= r.0 && middle < r.1) {
        return 1.0;
    }
    let p = |key: &str, default: f64| clip.params.get(key).copied().filter(|v| v.is_finite()).unwrap_or(default);
    let (speed, ramp) = (p("speed", SPEED).clamp(SLOWEST, 1.0), p("ease", EASE).clamp(0.0, 1.0) * clip.duration / 2.0);
    let t = if ramp > 0.0 { (age.min(clip.duration - age) / ramp).min(1.0) } else { 1.0 };
    1.0 / (1.0 + (speed - 1.0) * (t * t * (3.0 - 2.0 * t)))
}

/// Whether what moves on `tick` is seen slowly: the tick is shown for a frame and a half or longer.
pub fn slowed(clips: &[CameraMotionClip], tick: f64) -> bool {
    clips.iter().map(|clip| length(clip, tick.floor())).product::<f64>() >= 1.5
}

impl SlowMotion {
    /// The map of `clips`; `None` when none of them slows anything.
    pub fn of(clips: &[CameraMotionClip]) -> Option<SlowMotion> {
        let slows: Vec<&CameraMotionClip> = clips.iter().filter(|clip| clip.kind == KIND && clip.enabled).collect();
        let end = slows.iter().map(|clip| clip.start + clip.duration).fold(0.0, f64::max).clamp(0.0, LAST) as usize;
        let mut wall = vec![0.0; end + 1];
        let (mut tick, mut slowed) = (0, false);
        while tick < end {
            // Each run of slowed ticks takes a whole number of frames, so what comes after is shown on its own ticks again.
            let run = (tick..end).map(|i| slows.iter().map(|clip| length(clip, i as f64)).product::<f64>()).take_while(|&l| l > 1.0).collect::<Vec<f64>>();
            if run.is_empty() {
                wall[tick + 1] = wall[tick] + 1.0;
                tick += 1;
                continue;
            }
            slowed = true;
            let (from, sum) = (wall[tick], run.iter().sum::<f64>());
            let (whole, mut passed) = (sum.round(), 0.0);
            for (i, l) in run.iter().enumerate() {
                passed += l;
                wall[tick + i + 1] = from + passed * whole / sum;
            }
            tick += run.len();
            wall[tick] = from + whole;
        }
        slowed.then_some(SlowMotion { wall })
    }

    /// The frame of the movie at which tick `tick` of the document is shown.
    pub fn frame(&self, tick: f64) -> f64 {
        let last = self.wall.len() - 1;
        if !(tick > 0.0) {
            return tick;
        }
        if tick >= last as f64 {
            return self.wall[last] + tick - last as f64;
        }
        let i = tick.floor() as usize;
        self.wall[i] + (self.wall[i + 1] - self.wall[i]) * (tick - i as f64)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn clip(start: f64, duration: f64, speed: f64, ease: f64) -> CameraMotionClip {
        CameraMotionClip { kind: KIND.into(), start, duration, enabled: true, muted: Vec::new(), params: [("speed".to_string(), speed), ("ease".to_string(), ease)].into(), targets: Vec::new(), points: Vec::new() }
    }

    #[test]
    fn ticks_under_slow_motion_take_longer_and_the_ones_after_are_whole_again() {
        let map = SlowMotion::of(&[clip(10.0, 8.0, 0.25, 0.0)]).unwrap();
        assert_eq!([0.0, 10.0, 11.0, 11.5, 18.0, 20.0, 20.5].map(|t| map.frame(t)), [0.0, 10.0, 14.0, 16.0, 42.0, 44.0, 44.5]);
        // Eased, it still takes a whole number of frames, and no tick is shorter than the one frame it was.
        let map = SlowMotion::of(&[clip(3.0, 9.0, 0.3, 0.7)]).unwrap();
        assert_eq!(map.frame(12.0).fract(), 0.0);
        assert!((3..12).all(|t| map.frame(t as f64 + 1.0) - map.frame(t as f64) > 0.95));
        assert!(map.frame(8.0) - map.frame(7.0) > 2.0 * (map.frame(4.0) - map.frame(3.0)), "slowest in the middle");
        assert_eq!(SlowMotion::of(&[clip(3.0, 9.0, 1.0, 0.0)]), None);
        assert_eq!(SlowMotion::of(&[CameraMotionClip { enabled: false, ..clip(3.0, 9.0, 0.2, 0.0) }]), None);
        assert_eq!(SlowMotion::of(&[]), None);
        let clips = [clip(10.0, 8.0, 0.25, 0.0)];
        assert_eq!([9.5, 10.0, 17.9, 18.0].map(|t| slowed(&clips, t)), [false, true, true, false]);
    }

    #[test]
    fn the_interface_has_the_same_map() {
        let fixture = styk_doc::json::parse(include_bytes!("../../../../tests/fixtures/slow-motion.json")).unwrap();
        for case in fixture.elements().unwrap().iter() {
            let clips: Vec<CameraMotionClip> = case.get("clips").unwrap().elements().unwrap().iter().filter_map(|c| crate::load::camera_motion_clip(&c)).collect();
            let map = SlowMotion::of(&clips).unwrap();
            for pair in case.get("frames").unwrap().elements().unwrap().iter() {
                let pair = pair.numbers().unwrap();
                assert!((map.frame(pair[0]) - pair[1]).abs() < 1e-9, "tick {} is at frame {}, not {}", pair[0], map.frame(pair[0]), pair[1]);
            }
        }
    }
}
