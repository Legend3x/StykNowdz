//! Flame sheets (docs/engine/vfx.md, "Flame sheets"): an aura drawn as one flame rather than as particles. A sheet is a
//! list of tapered strokes that the renderers join into one shape and shade by how deep inside it a pixel is
//! (styk-draw `K_FLAME`), so tongues of flame melt together and share one outline.
//!
//! The strokes are laid out along the flame's spine ([`Spine`]): from the middle of the target back along where it was on
//! earlier ticks, always drifting up. Standing still that is straight up; a dash, a jump or a flip bends the flame along
//! the path, and it catches up when the target stops.
//!
//! Like a particle, a sheet is a function of its draw, the batch's table and the tick: nothing is kept between frames.

use super::batch::{row, Batch, Draw, SEGMENT};
use super::fastmath::{cos, exp, hypot, powf, sin};
use super::layers::clamp;
use super::particle::{hash, smoothstep, Evaluator};
use std::f64::consts::PI;

/// How an aura feels (`Aura::mood`): how fast, how tall and how wild its flame is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mood {
    Calm,
    Angry,
    Berserk,
}

/// How a flame starts (`Aura::startup`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Startup {
    /// Already burning: only a short fade.
    None,
    /// Rises slowly from the feet.
    Rise,
    /// Builds low, then bursts to its full height.
    Burst,
    /// Sputters on and off, flares up, then bursts.
    Sputter,
}

/// Which part of an aura a sheet draws.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Part {
    /// The flame itself.
    Main,
    /// A larger, faint flame around it.
    Outer,
    /// Quick licks of light inside it, and the hottest ones along the body.
    Inner,
    Core,
    /// A few licks in front of the target.
    Front,
    /// Little flames circling the target: those behind it now, and those in front.
    MiniBehind,
    MiniFront,
    /// No flame: the scene behind the target, dimmed so the aura stands out.
    Dark,
    /// [`Part::Dark`] at once, from its first frame.
    Flash,
}

/// What a flame sheet draws ([`super::layers::Spec::flame`]). Sizes are in units of a body 200 tall.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct FlameLook {
    /// Brushed ink (`FLAME_INK`) or bands of light (`FLAME_BLAZE`); licks of light are always `FLAME_LIGHT`.
    pub ink: bool,
    /// A thin layer over the body that licks up off it, instead of a flame the target stands in.
    pub veil: bool,
    pub part: Part,
    pub mood: Mood,
    pub startup: Startup,
    /// Multiples of the style's own height, width, number of tongues and wildness.
    pub height: f64,
    pub width: f64,
    pub density: f64,
    pub wild: f64,
    /// A column that reaches the sky.
    pub sky: bool,
    /// Burns on a node (a fist, a blade), not on the whole body.
    pub node: bool,
    /// The share of its opacity deep inside, and what the foot of the flame adds to it.
    pub inside: f64,
    pub foot: f64,
    /// How white its licks of light are.
    pub white: f64,
    /// How much of it is light.
    pub light: f64,
}

/// A tapered stroke: `[x0, y0, x1, y1]` in the draw's local units, its radius at each end (local units) and its height up
/// the flame at each end (the flame's units).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Stroke {
    pub line: [f64; 4],
    pub radius: [f64; 2],
    pub height: [f64; 2],
}

/// A flame ready to draw.
#[derive(Clone, Debug, PartialEq)]
pub struct Sheet {
    pub strokes: Vec<Stroke>,
    /// Local units in one of the flame's units.
    pub unit: f64,
    /// How tall it stands (its colours run from its foot to here), in its units.
    pub height: f64,
    pub opacity: f64,
    /// The width its strokes melt together over, in its units.
    pub blend: f64,
    /// Which drawing this is: an ink line is brushed anew on each.
    pub drawing: f64,
}

/// Frames in a second of the flame's motion.
const RATE: f64 = 24.0;

struct Manner {
    speed: f64,
    height: f64,
    width: f64,
    tongues: f64,
    long: f64,
    fat: f64,
    flick: f64,
    jag: f64,
    pulse: f64,
}

fn manner(mood: Mood) -> Manner {
    match mood {
        Mood::Calm => Manner { speed: 0.62, height: 0.88, width: 0.86, tongues: 22.0, long: 1.25, fat: 1.25, flick: 0.45, jag: 0.0, pulse: 0.018 },
        Mood::Angry => Manner { speed: 2.3, height: 1.0, width: 1.0, tongues: 42.0, long: 1.1, fat: 0.98, flick: 1.0, jag: 0.0, pulse: 0.05 },
        Mood::Berserk => Manner { speed: 3.1, height: 1.15, width: 1.2, tongues: 50.0, long: 1.2, fat: 0.94, flick: 2.9, jag: 0.35, pulse: 0.10 },
    }
}

/// How big the flame is (1 full) and how much of it shows, `age` frames after it started.
pub fn growth(startup: Startup, age: f64) -> (f64, f64) {
    let ease = |a: f64, b: f64| smoothstep(a, b, age);
    let burst = |at: f64, from: f64, top: f64| from + (top - from) * clamp((age - at) / 4.0, 0.0, 1.0) - (top - 1.0) * smoothstep(at + 10.0, at + 30.0, age);
    match startup {
        Startup::None => (1.0, ease(0.0, 4.0)),
        Startup::Rise => (0.14 + 0.86 * ease(0.0, 46.0), ease(0.0, 10.0)),
        Startup::Burst => (if age < 48.0 { 0.16 + 0.42 * ease(0.0, 48.0) } else { burst(48.0, 0.6, 1.12) }, ease(0.0, 8.0)),
        Startup::Sputter => {
            if age < 50.0 {
                for (from, frames, size) in [(11.0, 4.0, 0.42), (22.0, 4.0, 0.55), (32.0, 6.0, 0.66), (42.0, 8.0, 0.80)] {
                    if age >= from && age < from + frames {
                        return (size * (1.0 - 0.35 * (age - from) / frames), 1.0);
                    }
                }
                return (0.3, 0.0);
            }
            (if age < 74.0 { 0.72 + 0.20 * ease(50.0, 74.0) } else { burst(74.0, 0.72, 1.14) }, 1.0)
        }
    }
}

/// The start-up a mood has of its own.
pub fn own_startup(mood: Mood) -> Startup {
    match mood {
        Mood::Calm => Startup::Rise,
        Mood::Angry => Startup::Burst,
        Mood::Berserk => Startup::Sputter,
    }
}

/// The frames after its start in which a flame is still starting.
pub fn starting(startup: Startup) -> f64 {
    match startup {
        Startup::None => 4.0,
        Startup::Rise => 46.0,
        Startup::Burst => 52.0,
        Startup::Sputter => 78.0,
    }
}

/// Where the middle of the target was, and how far below it its lowest point is.
struct Path<'a> {
    batch: &'a Batch,
    draw: &'a Draw,
    node: bool,
    now: [f64; 2],
}

impl Path<'_> {
    /// The outline on row `r` of the draw's block: its segments.
    fn outline(&self, r: usize) -> Option<&[f32]> {
        let b = self.draw.block?;
        let n = b.segments as usize;
        let at = b.start as usize + r.min(b.rows.saturating_sub(1) as usize) * n * SEGMENT;
        self.batch.table.get(at..at + n * 4)
    }

    /// The middle of an outline: the mean of its segments by length.
    fn middle(segments: &[f32]) -> Option<[f64; 2]> {
        let (mut x, mut y, mut sum) = (0.0, 0.0, 0.0);
        for s in segments.as_chunks::<4>().0 {
            let [x0, y0, x1, y1] = s.map(f64::from);
            let l = hypot(x1 - x0, y1 - y0) + 1e-6;
            x += (x0 + x1) * 0.5 * l;
            y += (y0 + y1) * 0.5 * l;
            sum += l;
        }
        (sum > 0.0).then(|| [x / sum, y / sum])
    }

    /// Where it was on tick `tick` (a whole one).
    fn whole(&self, tick: f64) -> [f64; 2] {
        if tick >= self.draw.tick - if self.draw.between { 1e-6 } else { 0.5 } {
            return self.now;
        }
        if self.node || self.draw.block.is_none() {
            let r = self.batch.row(self.draw, (tick - self.draw.tick0).max(0.0) as usize);
            return if self.draw.world { [r[row::X] as f64, r[row::Y] as f64] } else { self.now };
        }
        let b = self.draw.block.expect("checked above");
        if b.rows <= 1 {
            return self.now;
        }
        self.outline((tick - b.first).max(0.0) as usize).and_then(Self::middle).unwrap_or(self.now)
    }

    /// Where it was `ago` ticks before the frame shown.
    fn at(&self, ago: f64) -> [f64; 2] {
        let first = self.draw.tick0.max(0.0);
        let t = (self.draw.tick - ago).max(first);
        let (a, f) = (t.floor(), t - t.floor());
        let (p, q) = (self.whole(a), if f > 0.0 { self.whole((a + 1.0).min(self.draw.tick.ceil())) } else { [0.0; 2] });
        // The last stretch runs to where it is now.
        if f > 0.0 && a + 1.0 >= self.draw.tick {
            let span = self.draw.tick - a;
            let k = if span > 1e-6 { (f / span).min(1.0) } else { 1.0 };
            return [p[0] + (self.now[0] - p[0]) * k, p[1] + (self.now[1] - p[1]) * k];
        }
        if f > 0.0 { [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f] } else { p }
    }
}

/// The line a flame is laid out along: `y` units up it (0 at the feet), `x` units to its side.
struct Spine {
    /// Points every [`STEP`] units from `-low` on, their normals, and how sharply the line turns there (per unit).
    points: Vec<[f64; 2]>,
    normals: Vec<[f64; 2]>,
    turns: Vec<f64>,
    low: f64,
    unit: f64,
}

const STEP: f64 = 6.0;

/// `v` smoothed by a bell `half` samples to each side.
fn smoothed(v: &[f64], half: i64, spread: f64) -> Vec<f64> {
    let bell: Vec<f64> = (-half..=half).map(|i| exp(-(i * i) as f64 / spread)).collect();
    let sum: f64 = bell.iter().sum();
    let last = v.len() as i64 - 1;
    (0..=last).map(|i| (-half..=half).map(|j| v[(i + j).clamp(0, last) as usize] * bell[(j + half) as usize]).sum::<f64>() / sum).collect()
}

impl Spine {
    /// A spine `reach` units long from the middle of the target on, `feet` units above its foot, drifting up at `rise`
    /// units a tick.
    fn new(path: &Path<'_>, unit: f64, feet: f64, reach: f64, rise: f64) -> Spine {
        let dt = 0.25;
        let (mut line, mut lengths) = (vec![path.now], vec![0.0]);
        let (mut at, mut before) = (path.now, path.now);
        let mut ago = 0.0;
        while *lengths.last().unwrap() < reach && line.len() < 2400 {
            ago += dt;
            let then = path.at(ago);
            let next = [at[0] + then[0] - before[0], at[1] + then[1] - before[1] - rise * unit * dt];
            before = then;
            lengths.push(lengths.last().unwrap() + hypot(next[0] - at[0], next[1] - at[1]) / unit);
            line.push(next);
            at = next;
        }
        // Points at even steps along it, and below the middle on along its first direction.
        let mut points = Vec::new();
        let mut k = 0;
        let mut y = 0.0;
        while y <= reach {
            while k + 2 < lengths.len() && lengths[k + 1] < y {
                k += 1;
            }
            let span = (lengths[k + 1] - lengths[k]).max(1e-9);
            let f = clamp((y - lengths[k]) / span, 0.0, 1.0);
            points.push([line[k][0] + (line[k + 1][0] - line[k][0]) * f, line[k][1] + (line[k + 1][1] - line[k][1]) * f]);
            y += STEP;
        }
        let ahead = points[8.min(points.len() - 1)];
        let (dx, dy) = (ahead[0] - points[0][0], ahead[1] - points[0][1]);
        let l = hypot(dx, dy).max(1e-9);
        let below = ((feet + 60.0) / STEP).ceil() as usize;
        let mut all: Vec<[f64; 2]> = (1..=below).rev().map(|i| [path.now[0] - dx / l * i as f64 * STEP * unit, path.now[1] - dy / l * i as f64 * STEP * unit]).collect();
        all.extend(points);
        let xs = smoothed(&all.iter().map(|p| p[0]).collect::<Vec<_>>(), 5, 12.0);
        let ys = smoothed(&all.iter().map(|p| p[1]).collect::<Vec<_>>(), 5, 12.0);
        let points: Vec<[f64; 2]> = xs.into_iter().zip(ys).map(|(x, y)| [x, y]).collect();
        let n = points.len();
        let along = |i: usize| -> [f64; 2] {
            let (a, b) = (points[i.saturating_sub(1)], points[(i + 1).min(n - 1)]);
            let l = hypot(b[0] - a[0], b[1] - a[1]).max(1e-9);
            [(b[0] - a[0]) / l, (b[1] - a[1]) / l]
        };
        let normals: Vec<[f64; 2]> = (0..n).map(|i| along(i)).map(|[x, y]| [-y, x]).collect();
        // How sharply it turns, held a little to each side, so a flame narrows into a bend and out of it.
        let raw: Vec<f64> = (0..n)
            .map(|i| {
                let (a, b, t) = (normals[i.saturating_sub(1)], normals[(i + 1).min(n - 1)], along(i));
                ((b[0] - a[0]) * t[0] + (b[1] - a[1]) * t[1]) / (2.0 * STEP)
            })
            .collect();
        let signs = smoothed(&raw, 8, 24.0);
        let held: Vec<f64> = (0..n)
            .map(|i| {
                let sharpest = raw[i.saturating_sub(3)..(i + 4).min(n)].iter().fold(0.0f64, |m, v| m.max(v.abs()));
                if signs[i] < 0.0 { -sharpest } else { sharpest }
            })
            .collect();
        Spine { points, normals, turns: smoothed(&held, 8, 24.0), low: below as f64 * STEP - feet, unit }
    }

    /// The local point `x` units to the side of the spine `y` units up it. Inside a sharp bend `x` is held within the
    /// bend's own radius, so the flame does not fold over itself.
    fn at(&self, x: f64, y: f64) -> [f64; 2] {
        let k = clamp((y + self.low) / STEP, 0.0, (self.points.len() - 1) as f64);
        let i = (k.floor() as usize).min(self.points.len() - 2);
        let f = k - i as f64;
        let mix = |a: f64, b: f64| a + (b - a) * f;
        let turn = mix(self.turns[i], self.turns[i + 1]);
        let mut x = x;
        if x * turn < 0.0 {
            let radius = 0.8 / turn.abs().max(1e-6);
            let r = x.abs() / radius;
            // tanh
            x = x.signum() * radius * (1.0 - 2.0 / (exp((2.0 * r).min(40.0)) + 1.0));
        }
        let (p, q, a, b) = (self.points[i], self.points[i + 1], self.normals[i], self.normals[i + 1]);
        [mix(p[0], q[0]) + mix(a[0], b[0]) * x * self.unit, mix(p[1], q[1]) + mix(a[1], b[1]) * x * self.unit]
    }
}

/// Half the flame's width `y` units up it: narrow at the ground, full at the hips, gathering above the head; a column
/// that flares at its foot when it reaches the sky.
fn envelope(y: f64, height: f64, width: f64, sky: bool) -> f64 {
    let y = y.max(0.0);
    if sky {
        return width * (0.92 + 0.9 * exp(-y / 90.0)) * clamp((height - y) / 160.0, 0.0, 1.0).sqrt();
    }
    let v = clamp(y / height, 0.0, 1.0);
    width * (0.60 + 0.40 * smoothstep(0.0, 0.22, v)) * (1.0 - 0.84 * smoothstep(0.22, 1.0, v))
}

/// What a set of tongues has of its own.
struct Tongues {
    count: f64,
    salt: u32,
    long: f64,
    fat: f64,
    flick: f64,
    jag: f64,
    height: f64,
    width: f64,
    speed: f64,
}

struct Builder<'a> {
    spine: &'a Spine,
    strokes: Vec<Stroke>,
    seed: u32,
    /// The flame's time in seconds.
    t: f64,
    sky: bool,
}

impl Builder<'_> {
    fn chance(&self, i: usize, k: f64, salt: u32) -> f64 {
        hash(k * 128.0 + i as f64, salt, self.seed)
    }

    /// Strokes through `at(q)` (x, y, radius) for `q` from 0 to 1 at `stops`.
    fn curve(&mut self, stops: &[f64], at: impl Fn(f64) -> [f64; 3]) {
        let mut before: Option<([f64; 2], f64, f64)> = None;
        for &q in stops {
            let [x, y, r] = at(q);
            let here = (self.spine.at(x, y), r * self.spine.unit, y.max(0.0));
            if let Some((p, r0, h0)) = before {
                self.strokes.push(Stroke { line: [p[0], p[1], here.0[0], here.0[1]], radius: [r0, here.1], height: [h0, here.2] });
            }
            before = Some(here);
        }
    }

    /// Tongues born around the feet and running up the flame; each is born again and again, new every time.
    fn tongues(&mut self, s: &Tongues) {
        const STOPS: [f64; 6] = [0.0, 0.14, 0.34, 0.58, 0.80, 1.0];
        let n = s.count.round().max(1.0) as usize;
        let (t, sky) = (self.t, self.sky);
        for i in 0..n {
            let r0 = |c: &Self, j: u32| c.chance(i, 7919.0, s.salt + j);
            let life = 0.75 + 0.5 * r0(self, 1);
            let u = t * s.speed / life + (i as f64 + r0(self, 2)) / n as f64 + r0(self, 9);
            let k = u.floor();
            let a = u - k;
            let r = |j: u32| self.chance(i, k, s.salt + j);
            // Evenly about the body: `side` is how far to its side, `mid` how much it is in the middle.
            let turn = i as f64 * 0.381966 + k * 0.23 + 0.06 * r(3);
            let c = cos(2.0 * PI * (turn - turn.floor()));
            let mid = 1.0 - c.abs();
            let long = (96.0 + 70.0 * r(4)) * if sky { 1.35 } else { s.height / 265.0 } * s.long * (0.45 + 0.55 * sin(PI * (a * 1.1 + 0.1).min(1.0)));
            let foot = -22.0 + (s.height * (1.0 + 0.16 * mid) - long * 0.72) * powf(a, 1.1);
            let wide = (15.0 + 11.0 * r(5)) * s.fat * s.width / 90.0 * powf(sin(PI * clamp(a * 0.90 + 0.09, 0.0, 1.0)).max(0.0), 0.6);
            let (f6, f7, f8, f10) = (r(6), r(7), r(8), r(10));
            let side = if c < 0.0 { -powf(-c, 0.8) } else { powf(c, 0.8) };
            let (height, width, flick, jag) = (s.height, s.width, s.flick, s.jag);
            self.curve(&STOPS, |q| {
                let y = foot + q * long;
                let reach = envelope(y, height, width, sky) + flick * (16.0 + 34.0 * f6) * powf(q, 2.9) * (1.0 - 0.45 * a);
                let zig = q * 5.0 + f10 + t * 6.0;
                let wave = sin(q * 3.6 - t * 15.0 + f7 * 6.3) * (5.0 + 4.0 * f8) * q + jag * 9.0 * q * (((zig - zig.floor()) * 2.0 - 1.0).abs() * 2.0 - 1.0);
                let w = wide * powf(sin(PI * powf(q, 0.55)).max(0.0), 0.8) * powf(1.0 - q, 0.55) * 1.18;
                // A tip ends in a point rather than a ball.
                [reach * side + wave, y, w - 2.4 * smoothstep(0.7, 1.0, q)]
            });
        }
    }

    /// The body of the flame the tongues grow out of.
    fn trunk(&mut self, height: f64, width: f64) {
        let sky = self.sky;
        let t = self.t;
        let n = if sky { 26 } else { 11 };
        let stops: Vec<f64> = (0..=n).map(|i| i as f64 / n as f64).collect();
        let top = if sky { height * 0.98 } else { height * 0.80 };
        self.curve(&stops, |q| {
            let y = 6.0 + q * (top - 6.0);
            let v = (y - height * 0.36) / (height * 0.46);
            let full = if sky { 0.86 } else { 0.72 * clamp(1.0 - v * v * 0.92, 0.0, 1.0).sqrt() };
            let r = envelope(y, height, width, sky) * full * (1.0 + if sky { 0.10 * sin(y * 0.021 - t * 34.0) } else { 0.0 });
            [5.0 * sin(y * 0.04 - t * 21.0), y, r.min(y + 14.0)]
        });
    }

    /// Bursts to the side, never the same: only a mind out of control has them.
    fn flares(&mut self, height: f64) {
        const STOPS: [f64; 6] = [0.0, 0.15, 0.35, 0.6, 0.82, 1.0];
        let frame = (self.t * 30.0).floor();
        for i in 0..8usize {
            let every = 8.0 + (6.0 * self.chance(i, 7919.0, 500)).floor();
            let at = frame + 3.0 * i as f64;
            let n = (at / every).floor();
            let a = at / every - n;
            let r = |j: u32| self.chance(i, n, 500 + j);
            if r(1) < 0.35 {
                continue;
            }
            let side = if r(2) > 0.5 { 1.0 } else { -1.0 };
            let share = clamp(height / 330.0, 0.0, 1.0);
            let y0 = (20.0 + 190.0 * r(3)) * share;
            let reach = (0.30 + 0.70 * share) * (125.0 + 130.0 * r(4)) * sin(PI * (a * 1.1 + 0.12).min(1.0));
            let (up, w) = (0.35 + 0.8 * r(5), 21.0 + 12.0 * r(6));
            self.curve(&STOPS, |q| {
                let width = w * powf(sin(PI * q.sqrt()).max(0.0), 0.8) * powf(1.0 - q, 0.6) * (1.0 - a * 0.5);
                [side * (30.0 + reach * powf(q, 0.9) + 8.0 * q * sin(q * 11.0 + n)), y0 + reach * up * powf(q, 1.7) + a * 30.0, width - 2.4 * smoothstep(0.7, 1.0, q)]
            });
        }
    }

    /// The drawn flame of an ink aura: a full belly, a neck that sways, one tall tip and a smaller one beside it.
    fn drawn(&mut self, height: f64, width: f64, wild: f64) {
        let t = self.t;
        let sky = self.sky;
        for (off, tall, share) in [(0.0, 1.0, 1.0), (1.0, 0.74, 0.62)] {
            let h = height * tall;
            let n = if sky { 26 } else { 15 };
            let stops: Vec<f64> = (0..=n).map(|i| i as f64 / n as f64).collect();
            let beside = if off > 0.0 { width * 0.55 * if (t * 12.0 / 7.0).floor() as i64 % 2 == 0 { -1.0 } else { 1.0 } } else { 0.0 };
            self.curve(&stops, |q| {
                let y = -14.0 + q * (h + 14.0);
                let v = clamp(y / h, 0.0, 1.0);
                let shape = if sky {
                    (0.95 + 0.9 * exp(-y.max(0.0) / 90.0)) * clamp((1.0 - v) * 9.0, 0.0, 1.0).sqrt()
                } else {
                    powf(sin(PI * clamp(v * 0.80 + 0.085, 0.0, 1.0)).max(0.0), 0.80) * (1.0 - 0.56 * smoothstep(0.30, 0.76, v)) * powf(clamp((1.0 - v) * 4.2, 0.0, 1.0), 0.8)
                };
                let lobe = |s: f64| 1.0 + wild * (0.15 * sin(y * 0.047 - t * 9.5 + s) + 0.085 * sin(y * 0.102 - t * 15.0 + s * 2.3));
                let (l, r) = (lobe(0.4 + off), lobe(3.1 + off));
                let a = width * share * shape;
                let sway = (15.0 * sin(y * 0.0165 - t * 5.2 + off * 2.2) + 7.0 * sin(y * 0.037 - t * 8.6)) * (0.15 + v.min(1.0)) * 1.25 * wild.max(0.4);
                [sway + beside + a * (r - l) * 0.5, y, (a * (l + r) * 0.5).min(y + 22.0)]
            });
        }
    }

    /// Three little flames circling the target, as many as are in front of it (`front`) or behind it now. Their colours run
    /// from foot to tip as the big flame's do (`height` tall).
    fn minis(&mut self, front: bool, height: f64, size: f64) {
        let t = self.t;
        for i in 0..3usize {
            let turn = 2.0 * PI * i as f64 / 3.0 + t * 1.15;
            if (sin(turn) >= 0.0) != front {
                continue;
            }
            let (x0, y0) = (112.0 * cos(turn), [14.0, 46.0, 80.0][i] + 5.0 * sin(t * 2.4 + i as f64 * 2.0));
            let tall = 64.0 * size;
            let first = self.strokes.len();
            let stops: Vec<f64> = (0..=8).map(|k| k as f64 / 8.0).collect();
            self.curve(&stops, |q| {
                let r = 11.5 * size * powf(sin(PI * clamp(q * 0.86 + 0.14, 0.0, 1.0)).max(0.0), 0.8) * (1.0 - 0.66 * smoothstep(0.26, 0.62, q)) * (1.0 + 0.18 * sin(q * 11.0 - t * 14.0 + i as f64));
                [x0 + (13.0 * sin(q * 4.6 - t * 7.0 + i as f64 * 2.1)) * q * size, y0 + q * tall, r - 1.5 * smoothstep(0.8, 1.0, q)]
            });
            for (k, s) in self.strokes[first..].iter_mut().enumerate() {
                s.height = [k as f64 / 8.0 * height, (k + 1) as f64 / 8.0 * height];
            }
        }
    }

    /// A lick with a round belly and a tip that curls over, from the local point `from` (`None`: from the spine, `x` to its
    /// side and `y` up it), `long` units long.
    #[allow(clippy::too_many_arguments)]
    fn hook(&mut self, from: Option<([f64; 2], f64)>, x: f64, y: f64, long: f64, wide: f64, side: f64, bend: f64) {
        const STOPS: [f64; 7] = [0.0, 0.16, 0.34, 0.54, 0.72, 0.87, 1.0];
        let phase = self.t * 4.0;
        let shape = |q: f64| {
            let sx = long * (side * bend * sin(q * PI * 1.15 + phase) * q * 1.5 + side * 0.44 * powf((q - 0.62).max(0.0), 1.3));
            let sy = long * (q - 0.26 * (q - 0.80).max(0.0));
            let r = wide * (powf(sin(PI * clamp(q * 0.92 + 0.10, 0.0, 1.0)).max(0.0), 0.75) * powf(1.0 - q, 0.42) * 1.35 + 0.10 * (1.0 - q));
            [sx, sy, r - 1.6 * smoothstep(0.75, 1.0, q)]
        };
        match from {
            None => self.curve(&STOPS, |q| {
                let [sx, sy, r] = shape(q);
                [x + sx, y + sy, r]
            }),
            Some((p, h)) => {
                let unit = self.spine.unit;
                let mut before: Option<([f64; 2], f64, f64)> = None;
                for &q in &STOPS {
                    let [sx, sy, r] = shape(q);
                    let here = ([p[0] + (x + sx) * unit, p[1] - (y + sy) * unit], r * unit, (h + y + sy).max(0.0));
                    if let Some((a, r0, h0)) = before {
                        self.strokes.push(Stroke { line: [a[0], a[1], here.0[0], here.0[1]], radius: [r0, here.1], height: [h0, here.2] });
                    }
                    before = Some(here);
                }
            }
        }
    }
}

/// The flame a draw shows now, or `None` when there is none (it has not started, or has gone out).
pub fn sheet(batch: &Batch, draw: &Draw) -> Option<Sheet> {
    let spec = batch.spec(draw);
    let look = spec.flame?;
    let ev = Evaluator::new(batch, draw);
    let local = ev.local();
    let (mut size, mut shows) = growth(look.startup, local - spec.start);
    if local < spec.start && look.startup != Startup::None {
        return None;
    }
    // Its clip has ended: it burns down.
    let end = spec.start + spec.emit_dur;
    if spec.emit_dur < super::layers::FAR && local > end {
        let left = 1.0 - smoothstep(end, end + 12.0, local);
        size *= 0.35 + 0.65 * left;
        shows *= left;
    }
    if look.part == Part::Flash && local < end {
        shows = 1.0;
    }
    let opacity = shows * draw.alpha;
    if !(opacity > 0.0) {
        return None;
    }
    let newest = batch.row(draw, (draw.tick.floor() - draw.tick0).max(0.0) as usize);
    let unit = newest[row::SCALE] as f64;
    if !(unit > 1e-6 && unit.is_finite()) {
        return None;
    }
    let mut path = Path { batch, draw, node: look.node, now: draw.point };
    let outline: Vec<[f64; 4]> = match draw.block {
        Some(b) if !look.node => {
            let now = if draw.between { draw.tick.ceil() } else { draw.tick.round() };
            let r = if b.rows > 1 { (now - b.first).max(0.0) as usize } else { 0 };
            path.outline(r).map(|s| s.as_chunks::<4>().0.iter().map(|s| s.map(f64::from)).collect()).unwrap_or_default()
        }
        _ => Vec::new(),
    };
    let mut feet = if look.node { 26.0 } else { 100.0 };
    if !outline.is_empty() {
        let flat: Vec<f32> = outline.iter().flatten().map(|&v| v as f32).collect();
        if let Some(m) = Path::middle(&flat) {
            path.now = m;
        }
        let bottom = outline.iter().fold(f64::NEG_INFINITY, |b, s| b.max(s[1]).max(s[3]));
        feet = clamp((bottom - path.now[1]) / unit + 4.0, 30.0, 130.0);
    }
    let m = manner(look.mood);
    let t = local / RATE;
    let drawing = local.floor();
    let mut pulse = 1.0 + m.pulse * look.wild * (1.2 * sin(t * if m.pulse > 0.03 { 43.0 } else { 3.1 }) + 0.8 * sin(t * if m.pulse > 0.03 { 27.7 } else { 1.9 } + 1.0));
    if look.mood == Mood::Berserk {
        pulse *= 0.90 + 0.26 * hash((t * 10.0).floor(), 910, draw.seed & 0xff);
    }
    if look.ink {
        // A drawn flame changes its shape, not its size, from one drawing to the next.
        pulse = 1.0 + (pulse - 1.0) * 0.35;
    }
    // The flame reaches farther while the target moves fast.
    let then = path.at(5.0);
    let moving = hypot(path.now[0] - then[0], path.now[1] - then[1]) / 5.0 / unit;
    let stretch = if look.sky { 0.0 } else { (moving * 9.0).min(210.0) };
    let base = if look.sky { 1500.0 } else if look.ink { 318.0 } else { 296.0 };
    let base = if look.veil && !look.node { base * 0.80 } else { base };
    let height = (base * if look.sky { 1.0 } else { m.height } * look.height + stretch) * size * pulse;
    let width = if look.ink { 66.0 } else { 82.0 } * m.width * look.width * (0.70 + 0.30 * size);
    let rise = if look.sky { 60.0 } else { 12.5 * look.height.max(0.5) } * draw.time_scale;
    let reach = height * 1.32 + 40.0;
    let spine = Spine::new(&path, unit, feet, reach, rise);
    let seed = draw.seed & 0xffff;
    if matches!(look.part, Part::Dark | Part::Flash) {
        return Some(Sheet { strokes: Vec::new(), unit, height: height.max(1.0), opacity: opacity * size.min(1.0), blend: 1.0, drawing });
    }
    let mut b = Builder { spine: &spine, strokes: Vec::new(), seed, t, sky: look.sky };
    let many = if look.sky { 1.5 } else { 1.0 } * look.density;
    let set = |count: f64, salt: u32, long: f64, fat: f64, height: f64, width: f64, speed: f64| Tongues { count: (count * many).clamp(3.0, 120.0), salt, long, fat, flick: m.flick * look.wild, jag: m.jag * look.wild, height, width, speed };
    let mut blend = 2.0;
    match look.part {
        Part::Main if look.veil && !look.sky && !outline.is_empty() => {
            blend = 5.0;
            b.t = t * (0.45 + 0.25 * m.speed).min(1.35);
            let bottom = path.now[1] + feet * unit;
            let up = |y: f64| ((bottom - y) / unit).max(0.0);
            let thick = (17.0 + 8.0 * look.width) * (0.35 + 0.65 * size.min(1.2)) * pulse;
            for s in &outline {
                b.strokes.push(Stroke { line: *s, radius: [thick * unit; 2], height: [up(s[1]), up(s[3])] });
            }
            let licks = (34.0 * look.density * m.tongues / 42.0).clamp(4.0, 80.0) as usize;
            for i in 0..licks {
                let u = b.t * (1.3 + 0.6 * b.chance(i, 7919.0, 50)) + b.chance(i, 7919.0, 51);
                let n = u.floor();
                let a = u - n;
                let r = |j: u32| b.chance(i, n, 50 + j);
                let s = outline[((r(3) * outline.len() as f64) as usize).min(outline.len() - 1)];
                let side = 2.0 * r(4) - 1.0;
                let long = (34.0 + 40.0 * r(5)) * look.height * m.height * powf(sin(PI * (a * 0.95 + 0.10).min(1.0)), 0.7) * (0.3 + 0.7 * size);
                b.hook(Some(([s[2], s[3]], up(s[3]))), side * thick * 0.7, a * 34.0 + thick * 0.4, long, 6.0 + 5.0 * r(6), side.signum(), 0.07 + 0.10 * m.flick * r(7));
            }
        }
        Part::Main if look.ink => {
            blend = 4.0;
            // Its drawings move at the pace of the mood.
            b.t = t * (0.45 + 0.25 * m.speed).min(1.35);
            let wild = look.wild * match look.mood { Mood::Calm => 0.75, Mood::Angry => 1.0, Mood::Berserk => 1.7 };
            b.drawn(height, width, wild);
            // It clings to the body, and licks off it.
            let bottom = path.now[1] + feet * unit;
            let up = |y: f64| ((bottom - y) / unit).max(0.0);
            let every = (outline.len() / 56).max(1);
            for s in outline.iter().step_by(every) {
                let (h0, h1) = (up(s[1]), up(s[3]));
                if hypot(s[2] - s[0], s[3] - s[1]) > 2.0 * unit && h0.max(h1) < height * 0.95 {
                    b.strokes.push(Stroke { line: *s, radius: [15.0 * unit; 2], height: [h0, h1] });
                }
            }
            let licks = (18.0 * look.density * if look.mood == Mood::Berserk { 1.5 } else { 1.0 }).clamp(4.0, 48.0) as usize;
            for i in 0..licks {
                let u = b.t * (1.15 + 0.5 * b.chance(i, 7919.0, 20)) + b.chance(i, 7919.0, 21);
                let n = u.floor();
                let a = u - n;
                let r = |j: u32| b.chance(i, n, 20 + j);
                if r(2) < 0.2 || outline.is_empty() {
                    continue;
                }
                let s = outline[((r(3) * outline.len() as f64) as usize).min(outline.len() - 1)];
                let h = up(s[3]);
                if h > height * 0.9 {
                    continue;
                }
                let side = if r(4) > 0.5 { 1.0 } else { -1.0 };
                let long = (74.0 + 72.0 * r(5)) * powf(sin(PI * (a * 0.95 + 0.10).min(1.0)), 0.7) * (0.45 + 0.55 * size) * wild.sqrt();
                let (wide, bend) = (10.0 + 7.0 * r(6), 0.10 + 0.16 * r(7));
                b.hook(Some(([s[2], s[3]], h)), 0.0, a * 26.0 - 6.0, long, wide, side, bend);
            }
            // Drops of it that come loose on top.
            for i in 0..6usize {
                let u = b.t * (0.9 + 0.5 * b.chance(i, 7919.0, 30)) + b.chance(i, 7919.0, 31);
                let n = u.floor();
                let a = u - n;
                let r = |j: u32| b.chance(i, n, 30 + j);
                let drop = (4.5 + 6.0 * r(2)) * powf(1.0 - a, 0.6) * (a * 6.0).min(1.0) * size.min(1.0);
                if drop < 2.2 {
                    continue;
                }
                let (x, y, tilt) = ((2.0 * r(3) - 1.0) * width * 0.95, height * (0.55 + 0.62 * a), 6.0 * sin(n));
                b.curve(&[0.0, 1.0], |q| [x + tilt * q, y + drop * 2.6 * q, drop * (1.0 - q) - 1.2 * q]);
            }
        }
        Part::Main => {
            b.trunk(height, width);
            b.tongues(&set(m.tongues, 100, m.long, m.fat, height, width, m.speed));
            if look.mood == Mood::Berserk && !look.sky && !look.node {
                b.flares(height);
            }
        }
        Part::Outer => {
            blend = 5.0;
            b.trunk(height * 1.06, width * 1.12);
            b.tongues(&set(18.0, 200, m.long * 1.25, 0.95, height * 1.16, width * 1.30, m.speed * 0.85));
        }
        Part::Inner => b.tongues(&set(22.0, 300, 1.05, 0.80, height * 0.90, width * 0.72, m.speed * 1.3)),
        Part::Core => b.tongues(&set(14.0, 400, 0.95, 0.66, height * 0.74, width * 0.46, m.speed * 1.55)),
        Part::Dark | Part::Flash => {}
        Part::MiniBehind | Part::MiniFront => {
            blend = 2.4;
            b.minis(look.part == Part::MiniFront, height, size.min(1.0));
        }
        Part::Front => {
            blend = 1.6;
            b.t = t * (0.45 + 0.25 * m.speed).min(1.35);
            for i in 0..5usize {
                let u = b.t * (1.0 + 0.4 * b.chance(i, 7919.0, 40)) + b.chance(i, 7919.0, 41);
                let n = u.floor();
                let a = u - n;
                let r = |j: u32| b.chance(i, n, 40 + j);
                let side = if r(2) > 0.5 { 1.0 } else { -1.0 };
                let long = (44.0 + 34.0 * r(3)) * if look.ink { 1.0 } else { 0.85 } * powf(sin(PI * (a * 0.95 + 0.08).min(1.0)), 0.7) * size;
                if long < 14.0 {
                    continue;
                }
                // Side by side at the feet, so they stay apart.
                let (x, wide, bend) = (((i as f64 + 0.7 * r(4)) / 2.35 - 1.0) * width * 0.92, (5.0 + 3.0 * r(5)) * if look.ink { 1.0 } else { 1.25 }, 0.10 + 0.16 * r(6));
                b.hook(None, x, a * 22.0 - 8.0, long, wide, side, bend);
            }
        }
    }
    b.strokes.retain(|s| s.line.iter().chain(&s.radius).all(|v| v.is_finite()) && s.radius[0].max(s.radius[1]) > 0.15 * unit);
    if b.strokes.is_empty() {
        return None;
    }
    Some(Sheet { strokes: b.strokes, unit, height: height.clamp(1.0, 620.0), opacity, blend, drawing: drawing - (drawing / 509.0).floor() * 509.0 })
}
