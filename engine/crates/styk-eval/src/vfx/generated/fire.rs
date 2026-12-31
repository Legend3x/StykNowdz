//! Fire that moves like a liquid (StykNowdz; docs/engine/vfx.md, "Fire"): streams that leave what burns, keep part of its
//! speed, coil, thin and tear, drawn as one body (styk-draw `K_FLAME`, [`FLAME_FIRE`](styk_draw::FLAME_FIRE) and
//! [`FLAME_GLOW`](styk_draw::FLAME_GLOW)). It burns on a part (a hand, a foot, a blade) or on the whole of a figure, in the shape of a 3D model's hair, or
//! comes out of its mouth.
//!
//! Unlike a flame sheet ([`super::flame`]) its strokes are worked out where the scene is known, when the batch is packed
//! ([`super::batch`]): the hair's shape is read from the posed model. Like one, they are a function of the tick alone: where
//! a stream was is where its source was on earlier ticks, and nothing is kept between frames. Lengths are in units of a
//! body 200 tall until the strokes are finished.
use std::f64::consts::PI;

use super::fastmath::{atan2, cos, exp, hypot, powf, sin};
use super::layers::clamp;
use super::particle::{hash, smoothstep};
use crate::doc::Figure;
use crate::geometry::{ItemKind, Scene};
use crate::spatial::{MeshGeometry, MeshPlan};
use crate::surge;
use crate::vfx::registry::FireStyle;

type V2 = [f64; 2];

/// How many ticks back a fire looks for where its source was.
pub const MEMORY: f64 = 26.0;

/// What a fire sheet draws ([`super::layers::Spec::fire`]).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct FireLook {
    pub form: FireStyle,
    /// Multiples of the size of its flames, how far they trail or reach, and how much is torn off them.
    pub size: f64,
    pub length: f64,
    pub pieces: f64,
    /// How much of a part burns, from its end back.
    pub cover: f64,
    pub hair_part: u32,
    /// The part of it before its figure, rather than behind it.
    pub front: bool,
    /// How it is drawn: how torn, how fine and how thick its ink is, how much of it is light, and the light around it.
    pub torn: f64,
    pub fine: f64,
    pub ink: f64,
    pub light: f64,
    pub glow: f64,
    /// From its deepest colour to its hottest, its ink and the light around it.
    pub colors: [[f64; 3]; 7],
}

/// A tapered stroke of fire: `[x0, y0, x1, y1]`, and at each end its radius, how far along its stream it is and how hot;
/// then where across the fire it lies, and how much wider than the stroke the fire is there.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct FireStroke {
    pub line: [f64; 4],
    pub radius: [f64; 2],
    pub along: [f64; 2],
    pub heat: [f64; 2],
    pub across: f64,
    pub spread: f64,
}

/// A fire ready to draw: its strokes in the draw's local units, and how many of those are in one of its own.
#[derive(Clone, Debug, PartialEq)]
pub struct FireSheet {
    pub strokes: Vec<FireStroke>,
    pub unit: f64,
    pub time: f64,
    pub drawing: f64,
}

/// Where a source was: its start and its end on the tick shown (`points[0]`) and each tick before it, in units.
#[derive(Clone, Debug, Default)]
pub struct Track {
    pub points: Vec<[f64; 4]>,
    /// Ticks in a frame of the effect's time.
    pub pace: f64,
}

impl Track {
    /// Rounds the corners it turned: fire that has left something moves on in a curve, however its poses change.
    pub fn rounded(mut self) -> Track {
        for _ in 0..2 {
            let from = self.points.clone();
            for k in 1..from.len().saturating_sub(1) {
                self.points[k] = std::array::from_fn(|n| (from[k - 1][n] + from[k][n] * 2.0 + from[k + 1][n]) / 4.0);
            }
        }
        self
    }

    /// Where it was `ago` frames before, on a smooth curve through its ticks.
    fn at(&self, ago: f64) -> [f64; 4] {
        let last = self.points.len() as i64 - 1;
        if last < 0 {
            return [0.0; 4];
        }
        let k = clamp(ago * self.pace, 0.0, last as f64);
        let (i, f) = (k.floor() as i64, k - k.floor());
        let p = |j: i64| self.points[j.clamp(0, last) as usize];
        if f == 0.0 {
            return p(i);
        }
        let (a, b, c, d) = (p(i - 1), p(i), p(i + 1), p(i + 2));
        std::array::from_fn(|n| 0.5 * (2.0 * b[n] + (c[n] - a[n]) * f + (2.0 * a[n] - 5.0 * b[n] + 4.0 * c[n] - d[n]) * f * f + (3.0 * b[n] - a[n] - 3.0 * c[n] + d[n]) * f * f * f))
    }

    /// The point `u` of the way from its start to its end, and how it moved.
    fn on(&self, ago: f64, u: f64) -> (V2, V2) {
        let of = |ago: f64| { let q = self.at(ago); [q[0] + (q[2] - q[0]) * u, q[1] + (q[3] - q[1]) * u] };
        let (now, then) = (of(ago), of(ago + 1.0));
        (now, [now[0] - then[0], now[1] - then[1]])
    }
}

fn unit(v: V2) -> V2 {
    let l = hypot(v[0], v[1]);
    if l > 1e-9 { [v[0] / l, v[1] / l] } else { [0.0, -1.0] }
}
fn mix(a: f64, b: f64, t: f64) -> f64 {
    a + (b - a) * t
}
/// Smooth noise along a line, 0 to 1.
fn wander(x: f64, salt: u32) -> f64 {
    let i = x.floor();
    let f = x - i;
    mix(hash(i, salt, 77), hash(i + 1.0, salt, 77), f * f * (3.0 - 2.0 * f))
}

/// A stream: what its source gives off and how that moves on.
#[derive(Clone, Copy)]
struct Stream {
    life: f64,
    radius: f64,
    salt: u32,
    /// How fast it rises, how wide it coils, how much of its source's speed it keeps and how soon it loses it.
    rise: f64,
    coil: f64,
    keep: f64,
    drag: f64,
    hot: f64,
    torn: f64,
    across: f64,
    step: f64,
}

const STREAM: Stream = Stream { life: 11.0, radius: 5.0, salt: 0, rise: 4.5, coil: 0.62, keep: 0.45, drag: 0.20, hot: 1.0, torn: 1.0, across: 0.0, step: 0.5 };

struct Fire {
    strokes: Vec<FireStroke>,
    /// The fire's own time, in frames, and the seed of its chances.
    t: f64,
    seed: u32,
}

impl Fire {
    fn chance(&self, n: f64, salt: u32) -> f64 {
        hash(n, salt, self.seed)
    }

    fn curve(&mut self, points: &[(V2, f64, f64, f64)], across: f64, spread: f64) {
        for w in points.windows(2) {
            let ((p, r0, h0, a0), (q, r1, h1, a1)) = (w[0], w[1]);
            if r0.max(r1) > 0.15 {
                self.strokes.push(FireStroke { line: [p[0], p[1], q[0], q[1]], radius: [r0, r1], along: [a0, a1], heat: [h0, h1], across, spread });
            }
        }
    }

    /// The stream `s` from `source(ago)` (where it is and how it moves) while `on(born)` lets it: what left it at each moment
    /// keeps part of its speed, rises, coils, thins with age and tears apart.
    fn stream(&mut self, s: Stream, source: &dyn Fn(f64) -> (V2, V2), on: &dyn Fn(f64) -> f64) {
        let t = self.t;
        let (a, b) = (hash(1.0, s.salt, 5) * 2.0 * PI, hash(2.0, s.salt, 5) * 2.0 * PI);
        let mut run: Vec<(V2, f64, f64, f64)> = Vec::new();
        // How long ago what is here left, and how far the source has gone since.
        let (mut g, mut gone) = (0.0, 0.0);
        while g <= s.life {
            let (p, v) = source(g);
            let (born, fast) = (t - g, hypot(v[0], v[1]));
            // It burns out over a long way as over a long time.
            let q = (g / s.life + gone / 520.0).min(1.0);
            // A fast one in shorter steps, so its curves stay round.
            let step = clamp(9.0 / fast.max(1e-3), 0.12, s.step);
            let (at, went) = (g, gone);
            g += step;
            gone += fast * step;
            let g = at;
            let share = on(born);
            if share <= 0.02 {
                self.curve(&run, s.across, 1.0);
                run.clear();
                continue;
            }
            let on_way = (1.0 - exp(-g * s.drag)) / s.drag;
            let wide = (1.6 * g + 0.22 * g * g) * s.coil;
            let sway = [sin(born * 0.50 + g * 0.24 + a) * 0.8 + sin(born * 1.05 - g * 0.13 + b) * 0.45, cos(born * 0.62 + g * 0.20 + b) * 0.55];
            let x = [p[0] + v[0] * s.keep * on_way + sway[0] * wide, p[1] + v[1] * s.keep * on_way - s.rise * g * (0.55 + 0.45 * q) + sway[1] * wide];
            let body = (0.65 + 0.35 * smoothstep(0.0, 1.4, g)) * powf(1.0 - q, 0.62) * (0.62 + 0.55 * wander(born * 0.95 + went * 0.045, s.salt + 9));
            let whole = clamp((wander(born * 0.42 + went * 0.020, s.salt + 7) * 1.5 + 0.30 - s.torn * 1.15 * (q - 0.18).max(0.0)) * 2.2, 0.0, 1.0);
            let r = s.radius * share * body * whole;
            let (heat, along) = ((s.hot * (1.02 - q)).max(0.0), born * -7.0 + went * 0.5);
            if r < 0.35 {
                if !run.is_empty() {
                    run.push((x, 0.05, heat, along));
                    self.curve(&run, s.across, 1.0);
                    run.clear();
                }
                continue;
            }
            run.push((x, r, heat, along));
        }
        self.curve(&run, s.across, 1.0);
    }

    /// Slivers torn loose from `source(ago, chance)`, `rate` a frame: bent, turning, thrown and burnt out.
    #[allow(clippy::too_many_arguments)]
    fn pieces(&mut self, rate: f64, life: f64, size: f64, speed: f64, rise: f64, salt: u32, source: &dyn Fn(f64, f64) -> (V2, V2), on: &dyn Fn(f64) -> f64) {
        if rate <= 0.0 {
            return;
        }
        let t = self.t;
        for j in ((t - life) * rate).floor() as i64..=(t * rate).floor() as i64 {
            let (n, born) = (j as f64, j as f64 / rate);
            let a: [f64; 9] = std::array::from_fn(|k| self.chance(n, salt + k as u32));
            let (g, lives, share) = (t - born, life * (0.5 + 0.6 * a[0]), on(born));
            if g < 0.0 || g > lives || share <= 0.05 || a[8] > share {
                continue;
            }
            let (p, v) = source(g, a[1]);
            let (q, turn, thrown) = (g / lives, a[2] * 2.0 * PI, speed * (0.35 + 0.9 * a[3]));
            let d = [cos(turn) * thrown + v[0] * 0.45, sin(turn) * thrown + v[1] * 0.45];
            let at = |x: f64| { let k = (1.0 - exp(-x * 0.14)) / 0.14; [p[0] + d[0] * k + sin(x * 0.45 + a[5] * 6.0) * x * 0.35, p[1] + d[1] * k - rise * x * x * (0.4 + a[4])] };
            let (x, before, after) = (at(g), at((g - 0.5).max(0.0)), at(g + 0.5));
            let way = unit([after[0] - before[0], after[1] - before[1]]);
            let spin = (a[6] - 0.5) * 0.5 * g;
            let way = [way[0] * cos(spin) - way[1] * sin(spin), way[0] * sin(spin) + way[1] * cos(spin)];
            let r = size * (0.35 + 1.1 * a[7] * a[7]) * powf(1.0 - q, 0.55) * (g / 1.2).min(1.0);
            if r <= 0.3 {
                continue;
            }
            let (long, bend, heat) = (r * (2.0 + 2.6 * a[5]), r * (a[4] - 0.5) * 2.2, 0.9 * (1.0 - q * 0.8));
            let put = |k: f64, m: f64| [x[0] + way[0] * long * k - way[1] * bend * m, x[1] + way[1] * long * k + way[0] * bend * m];
            self.curve(&[(put(-1.0, 0.0), 0.1, heat, 0.0), (put(-0.3, 1.0), r * 0.8, heat, 4.0), (put(0.35, 0.6), r, heat, 8.0), (put(1.0, 0.0), 0.1, heat, 12.0)], n * 5.0, 1.0);
        }
    }

    /// Fire on a part: it wraps it and streams off it the way it moves. A long part, a blade or a limb, gives off a sheet.
    fn part(&mut self, look: &FireLook, track: &Track, on: &dyn Fn(f64) -> f64, now: f64) {
        let q = track.at(0.0);
        let long = hypot(q[2] - q[0], q[3] - q[1]);
        let r = 5.8 * look.size * (1.0 - 0.45 * smoothstep(24.0, 70.0, long));
        let w = now * (1.0 + 0.12 * sin(self.t * 1.3));
        let along = |u: f64| track.on(0.0, u).0;
        if w > 0.02 {
            let n = (long / 9.0).ceil().clamp(2.0, 12.0) as usize;
            let body: Vec<_> = (0..=n).map(|i| { let u = i as f64 / n as f64; (along(0.12 + 0.88 * u), r * w * (0.62 + 0.36 * u), 0.85 + 0.2 * u, long * u) }).collect();
            self.curve(&body, 0.0, 1.0);
        }
        // Stronger as it moves faster.
        let t = self.t;
        let ([_, _], v) = track.on(0.0, 1.0);
        let life = 11.0 * look.length.min(2.2) * (0.72 + 0.28 * (hypot(v[0], v[1]) / 14.0).min(1.0));
        let many = (long / 11.0).round().clamp(0.0, 9.0) as usize;
        for k in 0..4 + many {
            let blade = k >= 4;
            let (u, off, share) = if blade { ((k - 3) as f64 / (many + 1) as f64, [0.0; 2], 0.62) } else { (1.0, [[0.0, 0.0], [-0.55, 0.1], [0.55, 0.0], [0.0, -0.4]][k], [0.80, 0.55, 0.58, 0.42][k]) };
            let source = |ago: f64| { let (p, v) = track.on(ago, u); ([p[0] + off[0] * r, p[1] + off[1] * r], v) };
            let burning = |born: f64| { let (_, v) = track.on(t - born, u); on(born) * (0.5 + hypot(v[0], v[1]) / 16.0).min(1.35) };
            let shorter = if blade { 0.75 } else { [1.25, 1.0, 1.0, 1.0][k] };
            self.stream(Stream { life: (life * shorter).min(MEMORY - 2.0), radius: r * share, salt: 20 + k as u32 * 11, rise: 4.6 * if blade { 0.9 } else { [1.0, 0.85, 1.15, 1.3][k] }, coil: if blade { 0.30 } else { 0.55 }, across: if blade { long * u } else { long + k as f64 * 13.0 }, ..STREAM }, &source, &burning);
        }
        self.pieces(1.3 * look.pieces, 13.0, r * 0.38, 3.5, 0.10, 300, &|ago, u| track.on(ago, if long > 24.0 { u } else { 1.0 }), &|born| { let (_, v) = track.on(t - born, 1.0); on(born) * (0.35 + hypot(v[0], v[1]) / 20.0).min(1.0) });
    }

    /// A tongue from `from` along `way`, `long` long and `wide` wide, in waves that run along it, its tip behind the rest as
    /// what it is on moves (`lag(ago)`: how far it was from where it is). A `loose` one is thin at its root too.
    #[allow(clippy::too_many_arguments)]
    fn tongue(&mut self, from: V2, way: V2, long: f64, wide: f64, heat: [f64; 2], along: f64, across: f64, spread: f64, phase: [f64; 2], (pinch, loose): (u32, bool), lag: &dyn Fn(f64) -> V2) {
        const N: usize = 13;
        let t = self.t;
        let aside = [-way[1], way[0]];
        let mut points = Vec::with_capacity(N + 1);
        for i in 0..=N {
            let k = i as f64 / N as f64;
            let late = lag(k * long * 0.075);
            let wave = (sin(k * 4.6 - t * 0.78 + phase[0]) * 0.75 + sin(k * 8.5 - t * 1.25 + phase[1]) * 0.28) * powf(k, 1.15) * long * 0.22;
            let (on, tail) = (long * k * (1.0 - 0.10 * k), powf(k, 1.1) * 1.25);
            let p = [from[0] + way[0] * on + aside[0] * wave + late[0] * tail, from[1] + way[1] * on + aside[1] * wave + late[1] * tail - long * 0.16 * k * k];
            let thin = 1.0 - 0.42 * smoothstep(0.35, 0.8, k) * wander(k * 5.0 - t * 0.35 + f64::from(pinch), pinch + 5);
            let r = wide * powf(1.0 - k, 0.72) * (1.0 + 0.25 * sin(PI * (k * 1.7).min(1.0))) * thin * if loose { smoothstep(-0.05, 0.38, k) } else { 1.0 } - 0.15 * k;
            points.push((p, r.max(0.0), mix(heat[0], heat[1], powf(k, 0.8)), along + long * k));
        }
        self.curve(&points, across, spread);
    }

    /// Fire over the whole of a figure: a 3D model's from its silhouette (`shape`), any other's from its limbs. Behind it, all
    /// of it burns; before it only loose licks run up over it.
    fn body(&mut self, look: &FireLook, segments: &[[f64; 4]], shape: Option<&Shape>, track: &Track, now: f64) {
        let bottom = segments.iter().fold(f64::MIN, |b, s| b.max(s[1]).max(s[3]));
        let middle = segments.iter().map(|s| (s[0] + s[2]) / 2.0).sum::<f64>() / segments.len() as f64;
        let tall = bottom - segments.iter().fold(f64::MAX, |t, s| t.min(s[1]).min(s[3]));
        let big = look.size;
        // Places to burn from, `[x, y, how far the figure reaches about it]`, and how much there is at each.
        let places: Vec<[f64; 3]> = match shape {
            Some(shape) => shape.balls.clone(),
            None => segments.iter().flat_map(|s| (0..4).map(|k| { let u = (f64::from(k) + 0.5) / 4.0; [mix(s[0], s[2], u), mix(s[1], s[3], u), 3.0] })).collect(),
        };
        if places.is_empty() {
            return;
        }
        if !look.front {
            for (i, &[x, y, r]) in places.iter().enumerate() {
                let r1 = (r + 3.4 * big.min(2.5)) * now;
                let up = r * 0.4;
                self.curve(&[([x, y + up], r1, 0.86, bottom - y - up), ([x, y - up], r1, 0.80, bottom - y + up)], x + (i & 3) as f64, 1.0);
            }
        }
        // Many small places are one large one.
        let sums: Vec<f64> = places.iter().scan(0.0, |sum, p| { *sum += p[2].max(1.5); Some(*sum) }).collect();
        let all = sums.last().copied().unwrap_or(1.0);
        let (count, salt) = if look.front { (12, 500) } else { (84, 400) };
        for j in 0..count {
            let i = j as f64;
            let u = self.t * (0.070 + 0.045 * self.chance(i, salt)) + self.chance(i, salt + 1);
            let (k, q) = (u.floor(), u - u.floor());
            let a: [f64; 8] = std::array::from_fn(|n| self.chance(i * 131.0 + k, salt + 2 + n as u32));
            let [x, y, r] = places[sums.partition_point(|&l| l < a[0] * all).min(places.len() - 1)];
            // Its face stays clear.
            if look.front && y < bottom - 0.70 * tall {
                continue;
            }
            let e = powf(sin(PI * (q * 0.88 + 0.10).min(1.0)), 0.6) * now;
            let aside = clamp((x - middle) / 45.0, -1.0, 1.0);
            let (long, wide, from) = if look.front {
                ((18.0 + 22.0 * a[2]) * big, (1.8 + 1.7 * a[4]) * big, [x + (a[1] - 0.5) * r, y + r * 0.5])
            } else {
                (r * 1.1 + (16.0 + 52.0 * a[2] * a[2]) * big, r * 0.55 + (2.6 + 3.2 * a[4]) * big, [x + aside * r * 0.4, y])
            };
            let way = unit([(a[3] - 0.5) * 0.5 + aside * 0.45, -1.0]);
            // It has moved on up the figure as it burns out.
            let from = [from[0], from[1] - q * 14.0 * big];
            self.tongue(from, way, long * look.length.min(2.5) * e, wide * e, [0.92, 0.02], bottom - from[1], from[0], 1.0, [a[5] * 6.0, a[6] * 6.0], (j as u32, look.front), &|ago| { let (p, n) = (track.on(ago, 1.0).0, track.on(0.0, 1.0).0); [p[0] - n[0], p[1] - n[1]] });
        }
        if look.front {
            self.pieces(1.4 * look.pieces, 16.0, 2.0 * big, 3.0, 0.16, 600, &|ago, u| {
                let [x, y, _] = places[((u * places.len() as f64) as usize).min(places.len() - 1)];
                let (p, n) = (track.on(ago, 1.0).0, track.on(0.0, 1.0).0);
                ([x + p[0] - n[0], y + p[1] - n[1]], [0.0, -5.0])
            }, &|_| now);
        }
    }

    /// Hair as fire: its own shape filled ([`Shape`]), and tongues that leave it, hottest at the scalp, before the figure where
    /// there is open air beyond it and behind it elsewhere.
    fn hair(&mut self, look: &FireLook, shape: &Shape, track: &Track, now: f64) {
        const N: usize = 40;
        const ACROSS: f64 = 58.0;
        let c = track.on(0.0, 0.4).0;
        // Round the head from its lower left over the top to its lower right.
        let turn = |j: f64| PI * (0.80 + 1.40 * j / N as f64);
        let far = (0..N).map(|j| shape.ray(c, turn(j as f64 + 0.5))).fold(1.0, f64::max);
        let big = look.size;
        let tip = far * 1.05 * (0.72 + 0.28 * big) * (1.0 + 0.25 * (look.length - 1.0).clamp(-0.8, 3.0));
        let warm = |far: f64| 1.02 - powf(clamp((far - 9.0) / tip, 0.0, 1.0), 0.85);
        let below = |q: V2| q[1] > 19.0 && q[0].abs() < 25.0;
        let round = |th: f64| if th > 1.6 { th - 2.0 * PI } else { th };
        if look.front {
            for &[x, y, r] in &shape.balls {
                let q = [x - c[0], y - c[1]];
                let (away, r1) = (hypot(q[0], q[1]), (r - 0.5) * now);
                // Wisps behind the neck are not worth a fire of their own.
                if below(q) || r1 <= 0.4 {
                    continue;
                }
                let d = unit([q[0], q[1] - 14.0]);
                let (a, b) = (away - r * 0.3, away + r * 0.3);
                self.curve(&[([x - d[0] * r * 0.3, y - d[1] * r * 0.3], r1, warm(a).max(0.55), a), ([x + d[0] * r * 0.3, y + d[1] * r * 0.3], r1, warm(b).max(0.52), b)], round(atan2(q[1], q[0])) * ACROSS, ACROSS / away.max(12.0));
            }
        }
        let t = self.t;
        for j in 0..N * 2 {
            let i = j as f64;
            let u = t * (0.085 + 0.05 * self.chance(i, 3)) + self.chance(i, 4);
            let (k, q) = (u.floor(), u - u.floor());
            let a: [f64; 9] = std::array::from_fn(|n| self.chance(i * 131.0 + k, 5 + n as u32));
            let th = turn((j / 2) as f64 + 0.5) + (a[0] - 0.5) * 0.14;
            let (n, r) = ([cos(th), sin(th)], shape.ray(c, th));
            if r < 12.0 || below([n[0] * r, n[1] * r]) {
                continue;
            }
            let covers = shape.solid([c[0] + n[0] * (r + 4.0), c[1] + n[1] * (r + 4.0)]);
            if covers == look.front {
                continue;
            }
            let root = (r * 0.4).min(15.0);
            let gust = 0.5 + 0.30 * sin(t * 0.37 + th * 2.3) + 0.20 * sin(t * 0.83 - th * 3.1);
            let (low, large) = (smoothstep(-0.35, 0.25, n[1]), a[8] > 0.60);
            let e = powf(sin(PI * (q * 0.88 + 0.10).min(1.0)), 0.6) * now;
            let long = root * 0.9 + ((9.0 + 17.0 * a[1]) * if large { 1.7 } else { 0.75 } * (1.0 - 0.40 * low) + 7.0 * (-n[1]).max(0.0)) * (0.62 + 0.75 * gust) * e * if covers { 0.45 } else { 1.0 } * big * look.length;
            let wide = (3.6 + 2.9 * a[2]) * if large { 1.25 } else { 0.85 } * e * powf(big, 0.45);
            let way = unit([n[0] * 0.824, n[1] * 0.824 - 0.8 * (0.35 + 0.6 * q + 0.25 * gust)]);
            self.tongue([c[0] + n[0] * (r - root), c[1] + n[1] * (r - root)], way, long, wide, [warm(r - root), (warm(r - root + long) - 0.05).max(-0.05)], r - root, round(th) * ACROSS, ACROSS / r.max(12.0), [th * 3.2 + a[3] * 1.2, a[4] * 6.0], (j as u32, false), &|ago| { let p = track.on(ago, 0.4).0; [p[0] - c[0], p[1] - c[1]] });
        }
        if look.front {
            self.pieces(1.4 * look.pieces * big.min(2.0), 15.0, 2.2 * powf(big, 0.5), 3.4 * powf(big, 0.5), 0.16, 700, &|ago, u| {
                let th = turn(N as f64 * (0.10 + 0.80 * u));
                let (n, r, p) = ([cos(th), sin(th)], shape.ray(c, th) + 5.0 * big, track.on(ago, 0.4).0);
                ([p[0] + n[0] * r, p[1] + n[1] * r], [n[0] * 2.5, n[1] * 2.5 - 5.0])
            }, &|_| now);
        }
    }

    /// Fire breathed out along `track` (from the mouth, its start, toward its end), from `t0` to `t1`: each moment's fire flies on
    /// the way the mouth pointed when it left.
    fn breath(&mut self, look: &FireLook, track: &Track, t0: f64, t1: f64) {
        let t = self.t;
        let (speed, all, big) = (24.0, 330.0 * look.length, look.size);
        let (front, behind) = (((t - t0) * speed).min(all), ((t - t1) * speed).max(0.0));
        if front <= 4.0 || behind >= all * 0.84 {
            return;
        }
        let sway = |born: f64| sin(born * 0.55) * 0.6 + sin(born * 1.27 + 1.0) * 0.4;
        // The middle of the fire `s` along it, and its way there.
        let middle = |s: f64| -> (V2, V2) {
            let (born, f) = (t - s / speed, s / all);
            let q = track.at((s / speed).min(MEMORY - 1.0));
            let d = [q[2] - q[0], q[3] - q[1]];
            let (n, off) = (unit(d), sway(born) * 13.0 * f * f * big);
            ([q[0] + d[0] * s * (1.0 - 0.08 * f) - n[1] * off, q[1] + d[1] * s * (1.0 - 0.08 * f) + n[0] * off - s * f * 0.10], n)
        };
        let cool = (1.0 - 0.45 * smoothstep(0.0, all, behind)) * (1.0 - smoothstep(all * 0.66, all * 0.84, behind));
        let radius = |s: f64| {
            let (born, f) = (t - s / speed, s / all);
            let open = if behind > 0.0 { smoothstep(behind - 6.0, behind + 70.0, s) } else { 1.0 };
            (3.4 + 50.0 * powf(f, 0.80)) * big * (1.0 + 0.16 * sin(born * 1.15) + 0.10 * sin(born * 2.2 + 2.0)) * (1.0 - 0.86 * powf(smoothstep(front * 0.66, front, s), 1.4)) * open * cool
        };
        let heat = |s: f64| 0.95 - 0.60 * s / all;
        if front - behind < 6.0 {
            return;
        }
        let trunk: Vec<_> = (0..=24).map(|i| { let s = mix(behind, front, i as f64 / 24.0); (middle(s).0, radius(s) * 0.74, heat(s), s) }).collect();
        self.curve(&trunk, 0.0, 1.0);
        // Licks that travel with the fire they grew on.
        let rate = 1.6;
        for j in ((t - front / speed) * rate).floor() as i64..=((t - behind / speed) * rate).floor() as i64 {
            let n = j as f64;
            let born = (n + 0.8 * self.chance(n, 801)) / rate;
            let s = (t - born) * speed;
            if s < 10.0 || s > front || s < behind {
                continue;
            }
            let a: [f64; 7] = std::array::from_fn(|k| self.chance(n, 802 + k as u32));
            let (side, (p, d), r) = (if j % 2 == 0 { 1.0 } else { -1.0 }, middle(s), radius(s));
            let (grown, ahead) = (smoothstep(6.0, 110.0, s), smoothstep(front - 110.0, front, s));
            let lean = (0.18 + 0.35 * a[5]) * (1.0 - 0.6 * ahead) * side;
            let way = unit([d[0] * cos(lean) - d[1] * sin(lean), d[0] * sin(lean) + d[1] * cos(lean)]);
            let off = side * r * (0.42 + 0.30 * a[4]) * (1.0 - 0.5 * ahead);
            self.tongue([p[0] - d[1] * off, p[1] + d[0] * off], way, r * (1.5 + 1.5 * a[0]) * grown + 6.0, r * (0.42 + 0.20 * a[1]) * grown + 1.2, [heat(s), 0.05], s, off, 1.0, [a[2] * 6.0, a[3] * 6.0], ((j & 63) as u32, false), &|_| [0.0; 2]);
        }
        // Its head reaches on ahead.
        if t < t1 + 3.0 {
            let ((p, d), r) = (middle(front * 0.84), radius(front * 0.62));
            for j in 0..6 {
                let w = j as f64 / 5.0 * 2.0 - 1.0;
                let k = (t / 2.5 + j as f64 * 0.4).floor();
                let (a, b) = (self.chance(k * 8.0 + j as f64, 830), self.chance(k * 8.0 + j as f64, 831));
                let lean = w * 0.42;
                self.tongue([p[0] - d[1] * w * r * 0.62, p[1] + d[0] * w * r * 0.62], unit([d[0] * cos(lean) - d[1] * sin(lean), d[0] * sin(lean) + d[1] * cos(lean)]), r * (1.5 + 1.3 * a) * (1.0 - 0.30 * w.abs()), r * (0.40 + 0.14 * b), [heat(front), 0.05], front, w * r, 1.0, [j as f64, 2.0 * j as f64], (j as u32, false), &|_| [0.0; 2]);
            }
        }
        self.pieces(3.6 * look.pieces, 16.0, 3.4 * big, 7.0, 0.05, 850, &|_, u| { let (p, d) = middle(mix(behind, front, 0.12 + 0.88 * u)); (p, [d[0] * 14.0, d[1] * 14.0]) }, &|born| if born > t0 && born < t1 + 4.0 { 1.0 } else { 0.0 });
    }
}

/// The hair a figure shows on its picture: balls that fill it, and which places it or the rest of the figure covers. In units.
#[derive(Clone, Debug, Default)]
pub struct Shape {
    pub balls: Vec<[f64; 3]>,
    /// 0 nothing, 1 the hair, 2 the rest of the figure.
    cells: Vec<u8>,
    from: V2,
    cell: f64,
    wide: usize,
}

/// Cells along the longer side of the hair, and the most balls that fill it.
const CELLS: f64 = 176.0;
const BALLS: usize = 260;

impl Shape {
    /// Below the middle of the hair: about where the head's is.
    pub fn middle(&self) -> V2 {
        let (lo, hi) = self.balls.iter().fold(([f64::MAX; 2], [f64::MIN; 2]), |(lo, hi), b| ([lo[0].min(b[0] - b[2]), lo[1].min(b[1] - b[2])], [hi[0].max(b[0] + b[2]), hi[1].max(b[1] + b[2])]));
        if self.balls.is_empty() { [0.0; 2] } else { [(lo[0] + hi[0]) / 2.0, mix(lo[1], hi[1], 0.75)] }
    }

    fn covered(&self, p: V2) -> u8 {
        let (x, y) = (((p[0] - self.from[0]) / self.cell).floor(), ((p[1] - self.from[1]) / self.cell).floor());
        if x < 0.0 || y < 0.0 || x >= self.wide as f64 { return 0; }
        self.cells.get(y as usize * self.wide + x as usize).copied().unwrap_or(0)
    }

    /// Whether the figure, its hair aside, is what shows at `p`.
    fn solid(&self, p: V2) -> bool {
        self.covered(p) == 2
    }

    /// How far from `c` the hair reaches at the angle `th`.
    fn ray(&self, c: V2, th: f64) -> f64 {
        let (d, step) = ([cos(th), sin(th)], self.cell.max(1e-6));
        let reach = self.wide.max(self.cells.len() / self.wide.max(1)) as f64 * step * 1.5;
        let mut r = reach;
        while r > 0.0 {
            if self.covered([c[0] + d[0] * r, c[1] + d[1] * r]) == 1 { return r; }
            r -= step;
        }
        0.0
    }

    /// Hair for a stick figure: the top of its round head.
    fn round(c: V2, r: f64) -> Shape {
        const N: usize = 72;
        let (cell, from) = (r * 2.6 / N as f64, [c[0] - r * 1.3, c[1] - r * 1.3]);
        let cells: Vec<u8> = (0..N * N).map(|i| {
            let q = [(i % N) as f64 * cell - r * 1.3, (i / N) as f64 * cell - r * 1.3];
            // Over the brow, and down to the ears.
            if hypot(q[0], q[1]) > r * 1.06 { 0 } else if q[1] < r * (0.55 * (q[0] / r).abs() - 0.35) { 1 } else { 2 }
        }).collect();
        let balls = fill(&cells, N, N).into_iter().map(|[x, y, k]| [from[0] + x * cell, from[1] + y * cell, k * cell]).collect();
        Shape { balls, cells, from, cell, wide: N }
    }

    /// The hair of the figure at `slot` of `scene` (`part` names it), or with no `part` all of a 3D model; `scale` units to a
    /// unit of the scene.
    pub fn of(scene: &Scene, slot: usize, part: Option<u32>, scale: f64) -> Option<Shape> {
        let figure = scene.figures.get(*scene.figure_of.get(slot)? as usize)?;
        let Some(plan) = figure.mesh.as_deref() else {
            part?;
            return head_circle(scene, slot).map(|(c, r)| Shape::round(c.map(|v| v * scale), r * scale));
        };
        let item = scene.items.iter().find(|it| it.slot as usize == slot && it.kind == ItemKind::Mesh)?;
        let mesh = scene.meshes.get(item.mesh as usize)?;
        let hair = match part {
            Some(part) => hair_faces(plan, mesh, part)?,
            None => vec![true; mesh.triangles.len() / 3],
        };
        let at = |v: u32| [f64::from(mesh.positions[v as usize * 2]) * scale, f64::from(mesh.positions[v as usize * 2 + 1]) * scale];
        let (mut lo, mut hi) = ([f64::MAX; 2], [f64::MIN; 2]);
        for (t, _) in mesh.triangles.as_chunks::<3>().0.iter().zip(&hair).filter(|(_, hair)| **hair) {
            for p in t.map(at) {
                for k in 0..2 { (lo[k], hi[k]) = (lo[k].min(p[k]), hi[k].max(p[k])); }
            }
        }
        let size = (hi[0] - lo[0]).max(hi[1] - lo[1]);
        if !(size > 1e-6 && size.is_finite()) { return None; }
        let cell = size / CELLS;
        let from = [lo[0] - 8.0, lo[1] - 8.0];
        let (wide, high) = (((hi[0] - from[0] + 8.0) / cell).ceil() as usize + 1, ((hi[1] - from[1] + 8.0) / cell).ceil() as usize + 1);
        if wide.saturating_mul(high) > 1 << 20 { return None; }
        let (mut cells, mut depth) = (vec![0u8; wide * high], vec![f32::MIN; wide * high]);
        for (t, &hair) in mesh.triangles.as_chunks::<3>().0.iter().zip(&hair) {
            let kind = if hair { 1 } else { 2 };
            let p = t.map(|v| { let q = at(v); [(q[0] - from[0]) / cell - 0.5, (q[1] - from[1]) / cell - 0.5] });
            let z = t.map(|v| f64::from(mesh.depth[v as usize]));
            let area = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[1][1] - p[0][1]) * (p[2][0] - p[0][0]);
            if area.abs() < 1e-12 || !area.is_finite() { continue; }
            let span = |k: usize, n: usize| (p.iter().fold(f64::MAX, |m, q| m.min(q[k])).ceil().max(0.0) as usize, (p.iter().fold(f64::MIN, |m, q| m.max(q[k])).floor() + 1.0).clamp(0.0, n as f64) as usize);
            let ((x0, x1), (y0, y1)) = (span(0, wide), span(1, high));
            for y in y0..y1 {
                for x in x0..x1 {
                    let (fx, fy) = (x as f64, y as f64);
                    let edge = |a: V2, b: V2| ((b[0] - a[0]) * (fy - a[1]) - (b[1] - a[1]) * (fx - a[0])) / area;
                    let (w0, w1, w2) = (edge(p[1], p[2]), edge(p[2], p[0]), edge(p[0], p[1]));
                    if w0 < 0.0 || w1 < 0.0 || w2 < 0.0 { continue; }
                    let (i, d) = (y * wide + x, (w0 * z[0] + w1 * z[1] + w2 * z[2]) as f32);
                    if d >= depth[i] { (depth[i], cells[i]) = (d, kind); }
                }
            }
        }
        let balls = fill(&cells, wide, high).into_iter().map(|[x, y, r]| [from[0] + (x + 0.5) * cell, from[1] + (y + 0.5) * cell, r * cell]).collect();
        Some(Shape { balls, cells, from, cell, wide })
    }
}

/// Balls that fill the cells that are hair, the largest first, each where the ones before it do not reach: in cells.
fn fill(cells: &[u8], wide: usize, high: usize) -> Vec<[f64; 3]> {
    // How far each cell is from the hair's edge, from two sweeps over them.
    let mut away: Vec<f32> = cells.iter().map(|&c| if c == 1 { f32::MAX } else { 0.0 }).collect();
    let diagonal = std::f32::consts::SQRT_2;
    let near = |away: &[f32], x: i64, y: i64, more: f32| if x < 0 || y < 0 || x >= wide as i64 || y >= high as i64 { more } else { away[y as usize * wide + x as usize] + more };
    for (back, dirs) in [(false, [(-1, 0, 1.0), (0, -1, 1.0), (-1, -1, diagonal), (1, -1, diagonal)]), (true, [(1, 0, 1.0), (0, 1, 1.0), (1, 1, diagonal), (-1, 1, diagonal)])] {
        for n in 0..wide * high {
            let i = if back { wide * high - 1 - n } else { n };
            if away[i] > 0.0 {
                let (x, y) = ((i % wide) as i64, (i / wide) as i64);
                away[i] = dirs.iter().fold(away[i], |d, &(dx, dy, more)| d.min(near(&away, x + dx, y + dy, more)));
            }
        }
    }
    let mut order: Vec<u32> = (0..away.len() as u32).filter(|&i| away[i as usize] > 1.6).collect();
    order.sort_unstable_by(|&a, &b| away[b as usize].total_cmp(&away[a as usize]).then(a.cmp(&b)));
    let mut taken = vec![false; away.len()];
    let mut out = Vec::new();
    for i in order {
        let i = i as usize;
        if taken[i] { continue; }
        if out.len() >= BALLS { break; }
        let (x, y, r) = ((i % wide) as i64, (i / wide) as i64, f64::from(away[i]));
        out.push([x as f64, y as f64, r]);
        let clear = (r * 0.8).max(1.0);
        let n = clear as i64;
        for dy in -n..=n {
            for dx in -n..=n {
                let (u, v) = (x + dx, y + dy);
                if ((dx * dx + dy * dy) as f64) <= clear * clear && u >= 0 && v >= 0 && u < wide as i64 && v < high as i64 { taken[v as usize * wide + u as usize] = true; }
            }
        }
    }
    out
}

/// Which vertices of a model are its hair (the part chosen, or those named so), or `None` when it has none.
fn hair_vertices(plan: &MeshPlan, part: u32) -> Option<Vec<bool>> {
    let mut is = vec![false; plan.vertices];
    let mut any = false;
    for p in plan.parts.iter().filter(|p| surge::is_hair(p, part)) {
        let (from, to) = (p.start as usize * 3, (p.start as usize + p.count as usize) * 3);
        for &v in plan.indices.get(from..to).unwrap_or(&[]) {
            is[v as usize] = true;
            any = true;
        }
    }
    any.then_some(is)
}

/// Which of the visible faces of `mesh` are hair. A face cut where the shading turns has corners of its own past the model's:
/// they go with the face they were cut from.
pub(crate) fn hair_faces(plan: &MeshPlan, mesh: &MeshGeometry, part: u32) -> Option<Vec<bool>> {
    Some(visible_faces(hair_vertices(plan, part)?, mesh))
}

/// Which of the visible faces of `mesh` are of its ink outline (its shells), if it has one.
pub(crate) fn shell_faces(plan: &MeshPlan, mesh: &MeshGeometry) -> Option<Vec<bool>> {
    let shells = &plan.toon.as_ref()?.shells;
    let mut of = vec![false; plan.positions.len() / 3];
    let mut any = false;
    for (t, _) in shells.iter().enumerate().filter(|(_, shell)| **shell) {
        for &v in plan.indices.get(t * 3..t * 3 + 3)? {
            of[v as usize] = true;
            any = true;
        }
    }
    any.then(|| visible_faces(of, mesh))
}

/// Which of the visible faces of `mesh` have all their corners among those marked in `of`.
fn visible_faces(of: Vec<bool>, mesh: &MeshGeometry) -> Vec<bool> {
    let mut of: Vec<Option<bool>> = of.into_iter().map(Some).collect();
    of.resize(mesh.positions.len() / 2, None);
    let faces = mesh.triangles.as_chunks::<3>().0;
    let mut out = vec![None; faces.len()];
    for _ in 0..3 {
        let mut left = false;
        for (face, out) in faces.iter().zip(&mut out) {
            // All of its own corners are the hair's: one on the edge of another part is that part's.
            let known = face.iter().filter_map(|&v| of[v as usize]).reduce(|a, b| a && b);
            *out = known;
            for &v in face.iter().filter(|_| known.is_some()) {
                if of[v as usize].is_none() { of[v as usize] = known; }
            }
            left |= known.is_none();
        }
        if !left { break; }
    }
    out.into_iter().map(|face| face == Some(true)).collect()
}

/// What gives a model's hair its colour: a colour, or a place (u, v up) in one of the document's pictures.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum HairColor {
    Flat([u8; 3]),
    Picture(u32, [f32; 2]),
}

/// The colour of a model's hair as its largest face has it, outlines aside.
pub(crate) fn hair_color(plan: &MeshPlan, part: u32) -> Option<HairColor> {
    let size = |t: usize| {
        let p: [[f64; 3]; 3] = std::array::from_fn(|k| { let v = plan.indices[t * 3 + k] as usize * 3; [plan.positions[v], plan.positions[v + 1], plan.positions[v + 2]] });
        let (a, b): ([f64; 3], [f64; 3]) = (std::array::from_fn(|k| p[1][k] - p[0][k]), std::array::from_fn(|k| p[2][k] - p[0][k]));
        (a[1] * b[2] - a[2] * b[1]).powi(2) + (a[2] * b[0] - a[0] * b[2]).powi(2) + (a[0] * b[1] - a[1] * b[0]).powi(2)
    };
    let hair = plan.parts.iter().filter(|p| !p.outline && surge::is_hair(p, part)).flat_map(|p| p.start as usize..(p.start + p.count) as usize).filter(|&t| t < plan.triangles);
    let t = hair.max_by(|&a, &b| size(a).total_cmp(&size(b)).then(b.cmp(&a)))?;
    let picture = plan.texture_slots.get(t).filter(|&&slot| slot >= 0).and_then(|&slot| plan.texture_images.get(slot as usize)).filter(|&&image| image != crate::spatial::NO_IMAGE);
    match (picture, plan.uvs.get(t * 6..t * 6 + 6)) {
        (Some(&image), Some(uv)) => Some(HairColor::Picture(image, [(uv[0] + uv[2] + uv[4]) / 3.0, (uv[1] + uv[3] + uv[5]) / 3.0])),
        _ => plan.palette.get(*plan.materials.get(t)? as usize).copied().map(HairColor::Flat),
    }
}

/// The bone a model's hair is on: the nearest above the hair's own bones, by its handle.
pub fn head_bone(figure: &Figure, part: u32) -> Option<u32> {
    let plan = figure.mesh.as_deref()?;
    let hair = hair_vertices(plan, part)?;
    let mut votes = std::collections::BTreeMap::<u32, usize>::new();
    for v in (0..plan.vertices).filter(|&v| hair[v]) {
        *votes.entry(surge::main_bone(plan, v)).or_default() += 1;
    }
    let mut at = *plan.bones.get(votes.into_iter().max_by_key(|&(slot, n)| (n, std::cmp::Reverse(slot)))?.0 as usize)?;
    // Hair with bones of its own: up from them to the first that carries something else, the head.
    let carries = |segment: u32| (0..plan.vertices).filter(|&v| !hair[v] && plan.bones.get(surge::main_bone(plan, v) as usize) == Some(&segment)).take(8).count() == 8;
    let own = at;
    for _ in 0..24 {
        if carries(at) {
            return Some(figure.segments.get(at as usize)?.id);
        }
        let Some(&up) = figure.segments.get(at as usize).and_then(|s| figure.plan.index_of.get(&s.parent)) else { break };
        at = up;
    }
    Some(figure.segments.get(own as usize)?.id)
}

/// Whether a figure is a thing rather than a body, a blade or a stick: it has one or two ends.
pub fn is_prop(figure: &Figure) -> bool {
    // A 3D model's bones are those that carry it, not those that turn the whole of it.
    let carries = |i: usize| figure.segments[i].length > 0.0 && figure.mesh.as_deref().map_or(figure.segments[i].visible, |m| m.bones.contains(&(i as u32)));
    let own: Vec<usize> = (0..figure.segments.len()).filter(|&i| carries(i)).collect();
    let ends = own.iter().filter(|&&i| !own.iter().any(|&c| figure.segments[c].parent == figure.segments[i].id)).take(3).count();
    ends == 1 || ends == 2
}

/// The circle a stick figure has for a head, the highest: its middle and radius.
fn head_circle(scene: &Scene, slot: usize) -> Option<(V2, f64)> {
    let circles = scene.items.iter().filter(|it| it.slot as usize == slot && matches!(it.kind, ItemKind::Circle | ItemKind::CircleFill));
    circles.map(|it| ([(it.start[0] + it.end[0]) / 2.0, (it.start[1] + it.end[1]) / 2.0], it.length.abs() / 2.0)).filter(|c| c.1 > 0.0 && c.1.is_finite()).min_by(|a, b| a.0[1].total_cmp(&b.0[1]))
}

/// Where the mouth of the figure at `slot` shows and whether it looks right or left, its head being about `middle`: a 3D
/// model's by its face, a stick figure's low on its head.
pub fn mouth(scene: &Scene, slot: usize, middle: V2) -> Option<[V2; 2]> {
    let of_face = || -> Option<[V2; 2]> {
        let face = scene.figures.get(*scene.figure_of.get(slot)? as usize)?.mesh.as_deref()?.face.as_deref()?;
        let item = scene.items.iter().find(|it| it.slot as usize == slot && it.kind == ItemKind::Mesh)?;
        let mesh = scene.meshes.get(item.mesh as usize)?;
        let image = mesh.face.as_ref()?.image;
        let at = face.features.iter().position(|f| f.kind == "mouth")?;
        let (u, v) = (face.drawn.get(at)?.x, face.drawn.get(at)?.y);
        // The face of the mesh that shows that place of the texture, or the nearest that shows the texture at all.
        let mut best: Option<(f64, V2)> = None;
        for (t, tri) in mesh.triangles.as_chunks::<3>().0.iter().enumerate() {
            if mesh.images.get(t) != Some(&image) { continue; }
            let Some(uv) = mesh.uvs.get(t * 6..t * 6 + 6) else { continue };
            let q: [V2; 3] = std::array::from_fn(|k| [f64::from(uv[k * 2]), f64::from(uv[k * 2 + 1])]);
            let area = (q[1][0] - q[0][0]) * (q[2][1] - q[0][1]) - (q[1][1] - q[0][1]) * (q[2][0] - q[0][0]);
            if area.abs() < 1e-14 { continue; }
            let part = |a: V2, b: V2| ((b[0] - a[0]) * (v - a[1]) - (b[1] - a[1]) * (u - a[0])) / area;
            let mut w = [part(q[1], q[2]), part(q[2], q[0]), part(q[0], q[1])];
            let out = w.iter().map(|w| (-w).max(0.0)).sum::<f64>();
            w = w.map(|w| w.clamp(0.0, 1.0));
            let all: f64 = w.iter().sum();
            let far = if out > 0.0 { hypot(u - (0..3).map(|k| w[k] * q[k][0]).sum::<f64>() / all, v - (0..3).map(|k| w[k] * q[k][1]).sum::<f64>() / all) } else { 0.0 };
            if best.is_none_or(|b| far < b.0) {
                let p = |k: usize, n: usize| f64::from(mesh.positions[tri[k] as usize * 2 + n]);
                best = Some((far, [0, 1].map(|n| (0..3).map(|k| w[k] * p(k, n)).sum::<f64>() / all)));
            }
        }
        // Its mouth is out of sight, behind the head: from the middle of it.
        let (far, p) = best?;
        let p = if far < 0.05 { p } else { middle };
        Some([p, [if p[0] < middle[0] { -1.0 } else { 1.0 }, 0.0]])
    };
    of_face().or_else(|| head_circle(scene, slot).map(|(c, r)| [[c[0] + r * 0.6, c[1] + r * 0.35], [1.0, 0.0]]))
}

/// Where a fire comes from on the tick shown, worked out by the batch, in units.
#[derive(Clone, Debug)]
pub enum Source {
    Nothing,
    Part(Track),
    Body { segments: Vec<[f64; 4]>, shape: Option<Shape>, track: Track },
    Hair { shape: Shape, track: Track },
    Mouth(Track),
}

/// How much of a fire that burns from `t0` to `t1` is there at `t`: it catches, and dies down once its clip has ended.
pub fn envelope(t: f64, t0: f64, t1: f64) -> f64 {
    smoothstep(t0 - 0.5, t0 + 7.0, t) * (1.0 - smoothstep(t1, t1 + 9.0, t))
}

/// The strokes of `look` at the time `t` of an effect that burns from `t0` to `t1` (frames of its time), `unit` local units to one
/// of its own.
pub fn sheet(look: &FireLook, source: &Source, t: f64, (t0, t1): (f64, f64), seed: u32, unit: f64) -> FireSheet {
    let mut fire = Fire { strokes: Vec::new(), t, seed: seed & 0xffff };
    let on = |born: f64| smoothstep(t0 - 0.5, t0 + 5.0, born) * (1.0 - smoothstep(t1 - 2.0, t1 + 2.0, born));
    let now = envelope(t, t0, t1);
    match source {
        Source::Nothing => {}
        Source::Part(track) => if look.front { fire.part(look, track, &on, now) },
        Source::Body { segments, shape, track } => if now > 0.02 && !segments.is_empty() { fire.body(look, segments, shape.as_ref(), track, now) },
        Source::Hair { shape, track } => if now > 0.02 { fire.hair(look, shape, track, now) },
        Source::Mouth(track) => if look.front { fire.breath(look, track, t0, t1) },
    }
    for s in &mut fire.strokes {
        s.line = s.line.map(|v| v * unit);
        s.radius = s.radius.map(|v| v * unit);
    }
    fire.strokes.retain(|s| s.line.iter().chain(&s.radius).all(|v| v.is_finite()));
    FireSheet { strokes: fire.strokes, unit, time: t * 0.09, drawing: (t / 2.0).floor().rem_euclid(509.0) }
}
