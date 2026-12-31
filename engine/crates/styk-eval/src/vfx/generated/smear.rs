//! Smears (docs/engine/vfx.md, "Smears"): the finished drawing of a figure torn and dragged along the way it just moved,
//! as an animator draws the one frame between two poses.
//!
//! What is worked out here is only the motion: where each of its bones was a frame ago ([`motion`]), or how far a teleport
//! is ([`Vanish`]). The drawing itself is torn by the filter passes that read it (`SMEAR` and `MELT` in styk-render's
//! `effects/recipe.rs`), the same in the editor, the shot and an export. A figure that moves slower than its smear
//! asks for has no [`Sheet`] at all and is drawn as ever.

use super::fastmath::{atan2, cos, hypot, sin};
use crate::vfx::registry::{Smear, SmearStyle};

/// Bones that smear on their own at most, besides the figure as a whole.
pub const MOVERS: usize = 9;
/// Frames a speedster's streak remembers.
pub const STREAK: usize = 5;
/// Frames ahead a speedster starts to tremble before it is off.
pub const TREMBLE: usize = 7;
/// Frames a teleport takes to go, and to come, at most.
const GONE_IN: f64 = 10.0;
/// The share of each half of a teleport in which nothing is left.
const EMPTY: f64 = 0.24;

/// How a bone (or the whole figure) moved over the last frame: a slide, or a turn about a point.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Mover {
    /// The bone now, and how far around it its drawing reaches. The whole figure's own has a radius of 0.
    pub line: [f64; 4],
    pub radius: f64,
    /// Radians turned about `about` (0: it slid by `slide`).
    pub turn: f64,
    pub about: [f64; 2],
    pub slide: [f64; 2],
    /// How much of a smear it is fast enough for, 0 to 1.
    pub gate: f64,
    /// 0 while it moves on, 1 when it has just stopped and what it dragged breaks up.
    pub broken: f64,
}

impl Mover {
    /// How far `p` came over the frame.
    pub fn travel(&self, p: [f64; 2]) -> f64 {
        if self.turn == 0.0 { hypot(self.slide[0], self.slide[1]) } else { hypot(p[0] - self.about[0], p[1] - self.about[1]) * self.turn.abs() }
    }
}

/// A teleport at one moment: how much of it has happened.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Vanish {
    /// 0 whole to 6 a few drops, then 7: nothing.
    pub step: f64,
    /// It comes back rather than goes.
    pub back: bool,
    /// The middle of the figure at eight heights, from its top to its foot.
    pub spine: [f64; 8],
    pub top: f64,
    pub foot: f64,
}

/// A smear as it is drawn on one frame. Places are the stage's until [`Sheet::placed`].
#[derive(Clone, Debug, PartialEq)]
pub struct Sheet {
    pub style: SmearStyle,
    /// The figure's height: what the size of a tongue goes by.
    pub height: f64,
    pub amount: f64,
    /// The whole figure first, then its fastest bones.
    pub movers: Vec<Mover>,
    pub lines: bool,
    /// The ink outline is left out: it is too fast for one.
    pub bare: bool,
    /// How far to either side a speedster trembles.
    pub tremble: f64,
    pub vanish: Option<Vanish>,
    pub seed: u32,
}

impl Sheet {
    /// How far beyond the drawing it reaches.
    pub fn reach(&self) -> f64 {
        let h = self.height;
        if self.vanish.is_some() {
            return h * 0.45 * self.amount.max(0.4);
        }
        let far = self.movers.iter().map(|m| {
            let way = if m.turn == 0.0 { m.travel([0.0; 2]) } else { m.travel([m.line[0], m.line[1]]).max(m.travel([m.line[2], m.line[3]])) + m.radius * m.turn.abs() };
            way * span(self.style) * self.amount.max(0.3) * 1.25 * m.gate.min(1.0)
        });
        let line = if self.lines { h * 0.5 } else { 0.0 };
        far.fold(0.0, f64::max) + line * self.movers.iter().map(|m| m.gate).fold(0.0, f64::max) + h * 0.16 * self.amount + self.tremble
    }

    /// How far a whip pan drags the picture either way.
    pub fn whip(&self) -> f64 {
        let far = self.movers.first().map_or(0.0, |m| m.travel([0.0; 2]) * m.gate);
        (far * 2.6 * self.amount).min(self.height * 0.6)
    }

    /// The sheet with places from the corner `from` in units of `scale`, as the filter that draws it reads them.
    pub fn placed(&self, from: [f64; 2], scale: f64) -> Sheet {
        let k = 1.0 / if scale > 1e-9 { scale } else { 1.0 };
        let (x, y) = (|v: f64| (v - from[0]) * k, |v: f64| (v - from[1]) * k);
        Sheet {
            height: self.height * k,
            tremble: self.tremble * k,
            movers: self.movers.iter().map(|m| Mover { line: [x(m.line[0]), y(m.line[1]), x(m.line[2]), y(m.line[3])], radius: m.radius * k, about: [x(m.about[0]), y(m.about[1])], slide: m.slide.map(|v| v * k), ..*m }).collect(),
            vanish: self.vanish.map(|v| Vanish { spine: v.spine.map(x), top: y(v.top), foot: y(v.foot), ..v }),
            ..*self
        }
    }
}

/// How many times over a style drags what moved along the way it came in a frame.
pub fn span(style: SmearStyle) -> f64 {
    match style {
        SmearStyle::Watery | SmearStyle::Zigzag => 1.35,
        SmearStyle::Stretch => 1.1,
        SmearStyle::Multiples => 1.5,
        SmearStyle::Speedster | SmearStyle::Teleport | SmearStyle::Afterimage => 1.05,
    }
}

/// The bones of a figure at one moment, `x0, y0, x1, y1` each; a bone that is not there has no length.
pub type Bones<'a> = &'a [f32];

fn bone(bones: Bones<'_>, i: usize) -> Option<[f64; 4]> {
    let b = bones.get(i * 4..i * 4 + 4)?;
    let b = [b[0], b[1], b[2], b[3]].map(f64::from);
    (b.iter().all(|v| v.is_finite()) && (b[0] != b[2] || b[1] != b[3])).then_some(b)
}

/// How the figure as a whole moved from `then` to `now`: its bones' middles, a long bone counting for more.
pub fn drift(then: Bones<'_>, now: Bones<'_>) -> [f64; 2] {
    let mut sum = [0.0f64; 3];
    for i in 0..now.len() / 4 {
        let (Some(a), Some(b)) = (bone(then, i), bone(now, i)) else { continue };
        let w = hypot(b[2] - b[0], b[3] - b[1]);
        sum = [sum[0] + (b[0] + b[2] - a[0] - a[2]) / 2.0 * w, sum[1] + (b[1] + b[3] - a[1] - a[3]) / 2.0 * w, sum[2] + w];
    }
    if sum[2] > 0.0 { [sum[0] / sum[2], sum[1] / sum[2]] } else { [0.0; 2] }
}

/// The straight-line map (`a·x + c·y`, `b·x + d·y`) that takes the bones `raw` nearest to where they are `seen`: how a turned
/// camera shows a move. Nothing is turned when they are where they were.
pub fn seen_as(raw: Bones<'_>, seen: Bones<'_>) -> [f64; 4] {
    const SAME: [f64; 4] = [1.0, 0.0, 0.0, 1.0];
    if raw == seen {
        return SAME;
    }
    let mut pairs: Vec<([f64; 2], [f64; 2])> = Vec::new();
    for i in 0..raw.len().min(seen.len()) / 4 {
        if let (Some(a), Some(b)) = (bone(raw, i), bone(seen, i)) {
            pairs.extend([([a[0], a[1]], [b[0], b[1]]), ([a[2], a[3]], [b[2], b[3]])]);
        }
    }
    let n = pairs.len() as f64;
    if n < 3.0 {
        return SAME;
    }
    let mean = |k: usize, of: fn(&([f64; 2], [f64; 2])) -> [f64; 2]| pairs.iter().map(|p| of(p)[k]).sum::<f64>() / n;
    let (ma, mb) = ([mean(0, |p| p.0), mean(1, |p| p.0)], [mean(0, |p| p.1), mean(1, |p| p.1)]);
    let (mut xx, mut xy, mut yy) = (0.0, 0.0, 0.0);
    let mut t = [0.0f64; 4];
    for (a, b) in &pairs {
        let (x, y, u, v) = (a[0] - ma[0], a[1] - ma[1], b[0] - mb[0], b[1] - mb[1]);
        (xx, xy, yy) = (xx + x * x, xy + x * y, yy + y * y);
        t = [t[0] + u * x, t[1] + u * y, t[2] + v * x, t[3] + v * y];
    }
    // A little pull toward no turn at all keeps a figure seen edge-on steady.
    let hold = (xx + yy) * 0.002;
    let (xx, yy) = (xx + hold, yy + hold);
    let t = [t[0] + hold, t[1], t[2], t[3] + hold];
    let det = xx * yy - xy * xy;
    if det.abs() < 1e-9 {
        return SAME;
    }
    [(t[0] * yy - t[1] * xy) / det, (t[2] * yy - t[3] * xy) / det, (t[1] * xx - t[0] * xy) / det, (t[3] * xx - t[2] * xy) / det]
}

/// `then` moved to where a camera that shows `raw` as `seen` would show it.
fn shown(then: Bones<'_>, raw: Bones<'_>, seen: Bones<'_>) -> Vec<f32> {
    let m = seen_as(raw, seen);
    let mut out = Vec::with_capacity(seen.len());
    for i in 0..seen.len() / 4 {
        let (Some(a), Some(b), Some(s)) = (bone(then, i), bone(raw, i), bone(seen, i)) else {
            out.extend_from_slice(&[0.0; 4]);
            continue;
        };
        for k in [0, 2] {
            let (x, y) = (a[k] - b[k], a[k + 1] - b[k + 1]);
            out.extend([(s[k] + m[0] * x + m[2] * y) as f32, (s[k + 1] + m[1] * x + m[3] * y) as f32]);
        }
    }
    out
}

fn smoothstep(a: f64, b: f64, x: f64) -> f64 {
    let t = ((x - a) / (b - a)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// The move that takes bone `a` to bone `b`: a turn about a point when it swung, a slide otherwise.
fn between(a: [f64; 4], b: [f64; 4], height: f64) -> (f64, [f64; 2], [f64; 2]) {
    let middle = |l: [f64; 4]| [(l[0] + l[2]) / 2.0, (l[1] + l[3]) / 2.0];
    let (m0, m1) = (middle(a), middle(b));
    let slide = [m1[0] - m0[0], m1[1] - m0[1]];
    let long = |l: [f64; 4]| hypot(l[2] - l[0], l[3] - l[1]);
    if long(a).min(long(b)) < height * 0.02 {
        return (0.0, [0.0; 2], slide);
    }
    let (u, v) = ([a[2] - a[0], a[3] - a[1]], [b[2] - b[0], b[3] - b[1]]);
    let turn = atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1]);
    if turn.abs() < 0.08 || turn.abs() > 2.7 {
        return (0.0, [0.0; 2], slide);
    }
    let k = 0.5 * cos(turn / 2.0) / sin(turn / 2.0);
    (turn, [(m0[0] + m1[0]) / 2.0 - slide[1] * k, (m0[1] + m1[1]) / 2.0 + slide[0] * k], slide)
}

/// Where a figure's bones were: now as the frame shows them, and from the timeline now, one frame ago and two.
pub struct Past<'a> {
    pub seen: Bones<'a>,
    pub now: Bones<'a>,
    pub one: Bones<'a>,
    pub two: Bones<'a>,
}

/// What moved fast enough to smear: the figure as a whole, then its bones that went their own way, the fastest first.
/// `only` keeps the bones it says yes to.
pub fn motion(past: &Past<'_>, height: f64, threshold: f64, only: impl Fn(usize) -> bool) -> Vec<Mover> {
    let (one, two) = (shown(past.one, past.now, past.seen), shown(past.two, past.now, past.seen));
    let (low, high) = (height * 0.07 * threshold, height * 0.17 * threshold + height * 0.01);
    // A move that goes on is drawn from where it was a frame ago; one that stopped, from the frame before that, breaking up.
    let pick = |a: f64, b: f64| -> (bool, f64, f64) {
        if a >= b * 0.5 { (true, a, 0.0) } else { (false, b * 0.5, 1.0 - 2.0 * a / b) }
    };
    let (d1, d2) = (drift(&one, past.seen), drift(&two, past.seen));
    let (fresh, speed, broken) = pick(hypot(d1[0], d1[1]), hypot(d2[0], d2[1]));
    let slide = if fresh { d1 } else { d2.map(|v| v * 0.5) };
    let mut body = Mover { line: [0.0; 4], radius: 0.0, turn: 0.0, about: [0.0; 2], slide, gate: smoothstep(low, high, speed) * (1.0 - 0.45 * broken), broken };
    let mut limbs: Vec<(f64, Mover)> = Vec::new();
    for i in (0..past.seen.len() / 4).filter(|&i| only(i)) {
        let (Some(b), Some(a1), Some(a2)) = (bone(past.seen, i), bone(&one, i), bone(&two, i)) else { continue };
        let far = |a: [f64; 4]| hypot(b[0] - a[0], b[1] - a[1]).max(hypot(b[2] - a[2], b[3] - a[3]));
        let (fresh, speed, broken) = pick(far(a1), far(a2));
        let from = if fresh { a1 } else { std::array::from_fn(|k| a2[k] + (b[k] - a2[k]) * 0.5) };
        // How far its ends left the figure's own way behind.
        let own = hypot(b[0] - from[0] - slide[0], b[1] - from[1] - slide[1]).max(hypot(b[2] - from[2] - slide[0], b[3] - from[3] - slide[1]));
        let gate = smoothstep(low, high, speed) * smoothstep(low * 0.8, high * 0.8, own) * (1.0 - 0.45 * broken);
        if gate <= 0.02 {
            continue;
        }
        let (turn, about, slide) = between(from, b, height);
        let long = hypot(b[2] - b[0], b[3] - b[1]);
        let radius = (long * 0.42).clamp(height * 0.035, height * 0.085);
        limbs.push((own, Mover { line: b, radius, turn, about, slide, gate, broken }));
    }
    limbs.sort_by(|a, b| b.0.total_cmp(&a.0));
    limbs.truncate(MOVERS);
    if body.gate <= 0.02 {
        body.gate = 0.0;
        if limbs.is_empty() {
            return Vec::new();
        }
    }
    std::iter::once(body).chain(limbs.into_iter().map(|l| l.1)).collect()
}

/// A speedster's way back: `steps` is how far it went each frame, the last one first. The whole of it since it set off, how
/// much of it has broken up, and how far it goes a frame at its fastest.
pub fn streak(steps: &[[f64; 2]], height: f64, threshold: f64) -> Option<Mover> {
    let fast = |s: &[f64; 2]| hypot(s[0], s[1]) > height * 0.11 * threshold;
    // Stopped for a frame or two, its streak still stands, thinner each time.
    let still = steps.iter().take(3).take_while(|s| !fast(s)).count();
    let going = steps.iter().skip(still).take_while(|s| fast(s)).count();
    if going == 0 {
        return None;
    }
    let slide = steps[..still + going].iter().fold([0.0; 2], |sum, s| [sum[0] + s[0], sum[1] + s[1]]);
    let top = steps[still..still + going].iter().map(|s| hypot(s[0], s[1])).fold(0.0, f64::max);
    Some(Mover { line: [0.0; 4], radius: 0.0, turn: 0.0, about: [0.0; 2], slide, gate: smoothstep(height * 0.11 * threshold, height * 0.24 * threshold + 1e-6, top), broken: still as f64 / 3.0 })
}

/// How far a speedster trembles `ahead` frames before it is off, to one side or the other by the frame.
pub fn tremble(ahead: usize, height: f64, frame: i64) -> f64 {
    let i = TREMBLE.saturating_sub(ahead) as f64;
    height * (0.012 + 0.009 * i) * if frame & 1 == 0 { 1.0 } else { -1.0 }
}

/// The ticks between which a teleport's figure is nowhere: the first it is no longer where it was, and the first it is where
/// it goes. `places` are where it was on each tick from `first`; `None` when it never jumps.
pub fn jump(places: &[[f64; 2]], first: f64, height: f64) -> Option<(f64, f64)> {
    let steps: Vec<f64> = places.windows(2).map(|p| hypot(p[1][0] - p[0][0], p[1][1] - p[0][1])).collect();
    let (at, most) = steps.iter().enumerate().fold((0usize, 0.0f64), |m, (i, &d)| if d > m.1 { (i, d) } else { m });
    if most <= height * 0.1 {
        return None;
    }
    // A move keyed over a few ticks is one jump: none of its way is seen.
    let on = |d: f64| d > most * 0.3;
    let before = steps[..at].iter().rev().take_while(|&&d| on(d)).count();
    let after = steps[at + 1..].iter().take_while(|&&d| on(d)).count();
    Some((first + (at - before) as f64 + 1.0, first + (at + after) as f64 + 1.0))
}

/// How much of a teleport has happened after the share `x` of it (0 to 1), as [`Vanish::step`] counts.
fn part(x: f64) -> f64 {
    if x >= 1.0 - EMPTY { 7.0 } else { 6.99 * (x / (1.0 - EMPTY)).max(0.0) }
}

/// Where a teleport is on tick `at` of its clip (`start` to `end`), its figure nowhere from `gone` to `there`; `frame` is the
/// ticks of a frame. How much of it is over, and whether it comes back.
pub fn teleport(at: f64, (start, end): (f64, f64), (gone, there): (f64, f64), frame: f64) -> (f64, bool) {
    let (gone, there) = (gone.clamp(start, end), there.clamp(start, end));
    if at < gone {
        let long = (gone - start).min(GONE_IN * frame).max(1.0);
        (part((at - (gone - long) + 1.0) / long), false)
    } else if at < there {
        (7.0, true)
    } else {
        let long = (end - there).min(GONE_IN * frame).max(1.0);
        (part(1.0 - (at - there) / long), true)
    }
}

/// A teleport that leaves its figure's image standing: how much of the figure is still to come on tick `at`, and how much of
/// the image has gone (`None` before the jump and once nothing of it is left).
pub fn afterimage(at: f64, (start, end): (f64, f64), (gone, there): (f64, f64), frame: f64) -> (f64, Option<f64>) {
    if at < gone {
        // It flickers once.
        let ahead = (gone - at) / frame;
        return (if ahead > 2.5 && ahead <= 4.5 && at >= start { 0.9 } else { 0.0 }, None);
    }
    let come = if at < there { 7.0 } else { part(1.0 - EMPTY - (at - there) / (8.0 * frame)) };
    let long = (end - gone).max(1.0);
    let stands = (long * 0.45).max(8.0 * frame).min(long * 0.8);
    let left = 7.0 * ((at - gone - stands) / (long - stands)).max(0.0);
    (come, (left < 6.95).then_some(left))
}

/// The numbers of a teleport at step `s` (0 to 6): how far it sways, how far its edges run, how much its inside is spared,
/// its width and height, how much of it is left, and its drops.
pub fn stage(s: f64) -> [f64; 7] {
    const TABLE: [[f64; 7]; 8] = [
        [0.0, 0.0, 0.6, 1.0, 1.0, 1.0, 0.0],
        [0.021, 0.039, 0.5, 1.0, 1.0, 1.0, 0.0],
        [0.048, 0.139, 0.35, 0.97, 1.02, 1.0, 0.0],
        [0.07, 0.21, 0.2, 0.76, 1.07, 0.93, 0.6],
        [0.06, 0.18, 0.1, 0.48, 1.13, 0.82, 1.0],
        [0.036, 0.09, 0.0, 0.24, 1.18, 0.66, 1.0],
        [0.018, 0.03, 0.0, 0.1, 1.2, 0.3, 0.8],
        [0.0, 0.0, 0.0, 0.02, 1.2, 0.0, 0.0],
    ];
    let s = s.clamp(0.0, 7.0);
    let i = (s.floor() as usize).min(6);
    let f = s - i as f64;
    std::array::from_fn(|k| TABLE[i][k] + (TABLE[i + 1][k] - TABLE[i][k]) * f)
}

/// The middle of a figure at eight heights, from its bones.
pub fn spine(bones: Bones<'_>) -> Option<([f64; 8], f64, f64)> {
    let all: Vec<[f64; 4]> = (0..bones.len() / 4).filter_map(|i| bone(bones, i)).collect();
    let top = all.iter().map(|b| b[1].min(b[3])).fold(f64::INFINITY, f64::min);
    let foot = all.iter().map(|b| b[1].max(b[3])).fold(f64::NEG_INFINITY, f64::max);
    if foot - top < 1.0 {
        return None;
    }
    let half = (foot - top) / 7.0;
    let mut out = [f64::NAN; 8];
    for (k, x) in out.iter_mut().enumerate() {
        let y = top + (foot - top) * k as f64 / 7.0;
        let mut sum = [0.0f64; 2];
        for b in &all {
            // As much of a bone as is near this height.
            for f in [0.1, 0.5, 0.9] {
                let near = 1.0 - (b[1] + (b[3] - b[1]) * f - y).abs() / half;
                if near > 0.0 {
                    let w = near * hypot(b[2] - b[0], b[3] - b[1]);
                    sum = [sum[0] + (b[0] + (b[2] - b[0]) * f) * w, sum[1] + w];
                }
            }
        }
        if sum[1] > 0.0 {
            *x = sum[0] / sum[1];
        }
    }
    let known: Vec<f64> = out.iter().copied().filter(|x| x.is_finite()).collect();
    let mean = known.iter().sum::<f64>() / known.len().max(1) as f64;
    // Smooth, so that a raised arm does not bend it.
    let filled = out.map(|x| if x.is_finite() { x } else { mean });
    let smooth = std::array::from_fn(|k| (filled[k.saturating_sub(1)] + 2.0 * filled[k] + filled[(k + 1).min(7)]) / 4.0);
    Some((smooth, top, foot))
}

/// The sheet of a smear whose bones moved as `movers`, or `None` when it draws nothing.
pub fn sheet(p: &Smear, strength: f64, movers: Vec<Mover>, tremble: f64, vanish: Option<Vanish>, height: f64, seed: u32) -> Option<Sheet> {
    let amount = p.amount * strength;
    if amount <= 0.0 || (movers.is_empty() && tremble == 0.0 && vanish.is_none()) {
        return None;
    }
    let bare = p.bare && (movers.iter().any(|m| m.gate > 0.45 && m.broken < 0.5) || vanish.is_some_and(|v| v.step >= 1.5));
    Some(Sheet { style: p.style, height, amount, movers, lines: p.lines, bare, tremble: tremble * amount.min(1.5), vanish, seed })
}

/// The sheet of a camera that went `way` (on its picture, in the canvas' units) over the last frame, or `None` when it is too
/// slow for one: `wide` is the canvas' width.
pub fn whip(way: [f64; 2], wide: f64, amount: f64, threshold: f64, seed: u32) -> Option<Sheet> {
    let gate = smoothstep(wide * 0.035 * threshold, wide * 0.12 * threshold + wide * 0.01, hypot(way[0], way[1]));
    if gate <= 0.02 || amount <= 0.0 {
        return None;
    }
    let mover = Mover { line: [0.0; 4], radius: 0.0, turn: 0.0, about: [0.0; 2], slide: way, gate, broken: 0.0 };
    Some(Sheet { style: SmearStyle::Watery, height: wide * 0.5, amount, movers: vec![mover], lines: false, bare: false, tremble: 0.0, vanish: None, seed })
}
