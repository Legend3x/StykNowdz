//! Smears on the CPU: the arithmetic of styk-render's `shaders/smear.wgsl`, function by function (its header says what the
//! pass's numbers are).

use styk_render::effects::recipe::{op, Uniform};

use super::{fract, mix, scale, smoothstep, Img, C, PI};

type V = [f32; 2];

#[derive(Clone, Copy)]
struct Mover {
    line: C,
    radius: f32,
    turn: f32,
    v: V,
    gate: f32,
    broken: f32,
}

/// The way at a place (a unit vector), how far it went there, and which row of the drag the place is on.
struct Way {
    way: V,
    far: f32,
    row: f32,
}

fn plus(a: V, b: V, k: f32) -> V {
    [a[0] + b[0] * k, a[1] + b[1] * k]
}
fn dot(a: V, b: V) -> f32 {
    a[0] * b[0] + a[1] * b[1]
}
fn long(a: V) -> f32 {
    dot(a, a).sqrt()
}
fn over(top: C, under: C) -> C {
    let k = 1.0 - top[3];
    [top[0] + under[0] * k, top[1] + under[1] * k, top[2] + under[2] * k, top[3] + under[3] * k]
}

fn chance(i: i32, seed: u32) -> f32 {
    let mut x = (i as u32).wrapping_mul(747_796_405).wrapping_add(seed.wrapping_mul(2_891_336_453));
    x = ((x >> ((x >> 28) + 4)) ^ x).wrapping_mul(277_803_737);
    x = (x >> 22) ^ x;
    (x >> 8) as f32 / 16_777_216.0
}
fn cell_at(i: i32, seed: u32) -> f32 {
    i as f32 + 0.66 * (chance(i, seed) - 0.5)
}
fn cell_of(c: f32, seed: u32) -> i32 {
    let i = c.floor() as i32;
    if c < cell_at(i, seed) {
        i - 1
    } else if c >= cell_at(i + 1, seed) {
        i + 1
    } else {
        i
    }
}
fn comb(s: f32, wide: f32, seed: u32, sharp: bool) -> f32 {
    let c = s / wide;
    let i = cell_of(c, seed);
    let start = cell_at(i, seed);
    let u = (c - start) / (cell_at(i + 1, seed) - start);
    let tall = 0.12 + 0.88 * chance(i, seed.wrapping_add(17)).powf(1.6);
    let k = 0.5 + 0.28 * (chance(i, seed.wrapping_add(31)) - 0.5);
    let v = if u < k { u / k * 0.5 } else { 0.5 + (u - k) / (1.0 - k) * 0.5 };
    let t = (2.0 * v - 1.0).abs().min(1.0);
    tall * if sharp { 1.0 - t } else { (1.0 - t.powf(2.2)).max(0.0).powf(0.7) }
}
fn rows(s: f32, seed: u32, big: f32, little: f32, sharp: bool) -> f32 {
    0.68 * comb(s, big, seed, sharp) + 0.32 * comb(s + big * 0.37, little, seed.wrapping_add(9), sharp)
}
fn flow(s: f32, wide: f32, seed: u32) -> f32 {
    let c = s / wide;
    let i = cell_of(c, seed);
    let start = cell_at(i, seed);
    let u = ((c - start) / (cell_at(i + 1, seed) - start)).clamp(0.0, 1.0);
    let of = |i: i32| { let r = 0.38 * chance(i, seed.wrapping_add(5)); if i & 1 == 0 { 0.62 + r } else { r } };
    mix(of(i), of(i + 1), u * u * (3.0 - 2.0 * u))
}

impl Mover {
    fn at(u: &Uniform, k: usize) -> Mover {
        let [a, b, c] = [u.stops[k * 3], u.stops[k * 3 + 1], u.stops[k * 3 + 2]];
        Mover { line: a, radius: b[0], turn: b[1], v: [b[2], b[3]], gate: c[0], broken: c[1] }
    }
    fn onward(&self, x: V, t: f32) -> V {
        if self.turn == 0.0 {
            return plus(x, self.v, t);
        }
        let k = 1.0 + 0.1 * t;
        let d = [(x[0] - self.v[0]) * k, (x[1] - self.v[1]) * k];
        let (s, c) = (self.turn * t).sin_cos();
        [self.v[0] + c * d[0] - s * d[1], self.v[1] + s * d[0] + c * d[1]]
    }
    fn way(&self, x: V) -> Way {
        if self.turn == 0.0 {
            let far = long(self.v).max(0.0001);
            let way = [self.v[0] / far, self.v[1] / far];
            return Way { way, far, row: x[1] * way[0] - x[0] * way[1] };
        }
        let d = [x[0] - self.v[0], x[1] - self.v[1]];
        let r = long(d).max(0.0001);
        let s = self.turn.signum() / r;
        Way { way: [-d[1] * s, d[0] * s], far: r * self.turn.abs(), row: r }
    }
    fn from_bone(&self, x: V) -> f32 {
        let a = [self.line[0], self.line[1]];
        let d = [self.line[2] - a[0], self.line[3] - a[1]];
        let q = [x[0] - a[0], x[1] - a[1]];
        let t = (dot(q, d) / dot(d, d).max(0.0001)).clamp(0.0, 1.0);
        long(plus(q, d, -t))
    }
}

struct Smear<'a> {
    u: &'a Uniform,
    src: &'a Img,
}

impl Smear<'_> {
    fn read(&self, g: V) -> C {
        let t = [g[0] - self.u.origin[0], g[1] - self.u.origin[1]];
        if t[0] < 0.0 || t[1] < 0.0 || t[0] > self.src.size[0] as f32 || t[1] > self.src.size[1] as f32 {
            return [0.0; 4];
        }
        self.src.sample(t)
    }

    fn torn(&self, m: &Mover, x: V, seed: u32) -> V {
        let Uniform { p, q, output_size, .. } = self.u;
        let height = p[0];
        let w = m.way(x);
        let sharp = p[2] == 1.0;
        let along = dot(x, w.way);
        let most = (w.far * 0.36).min(height * 0.2) * q[2] * m.gate * p[1];
        let row = w.row + height * 0.018 * (along / height * 3.7 + (seed & 255) as f32).sin();
        let mut d = most * (rows(row, seed, height * 0.13, height * 0.055, sharp) - 0.35 * rows(row + along * 0.04, seed.wrapping_add(31), height * 0.13, height * 0.055, sharp));
        if m.radius == 0.0 {
            let k = q[3] * m.gate * p[1].min(1.5);
            d += (dot([output_size[0] * 0.5, output_size[1] * 0.5], w.way) - along).max(0.0) * k / (1.0 + k);
        }
        [w.way[0] * d, w.way[1] * d]
    }

    fn dragged(&self, m: &Mover, x: V, seed: u32) -> C {
        const NONE: C = [0.0; 4];
        if m.gate <= 0.0 {
            return NONE;
        }
        let Uniform { p, q, output_size, .. } = self.u;
        let (height, style) = (p[0], p[2]);
        let whole = m.radius == 0.0;
        let mut x = x;
        let mut w = m.way(x);
        let gone = q[0] * p[1] * (0.45 + 0.55 * m.gate);
        let lines = p[3] * height * 0.45 * m.gate / w.far;
        let far = gone.max(lines);
        let mut near = 0.0;
        if !whole {
            for _ in 0..self.u.seed[3] {
                let away = m.from_bone(m.onward(x, near)) - m.radius;
                if away <= 0.5 || near > far {
                    break;
                }
                near += away / (w.far * 1.1);
            }
            if near > far {
                return NONE;
            }
        }
        let middle = [output_size[0] * 0.5, output_size[1] * 0.5];
        if style == 4.0 {
            let across = [-w.way[1], w.way[0]];
            let back = (dot([middle[0] - x[0], middle[1] - x[1]], w.way) / w.far).clamp(0.0, 1.2);
            let own = dot([x[0] - middle[0], x[1] - middle[1]], across);
            let to = own / (1.0 - 0.58 * smoothstep(0.03, 1.05, back)) + height * 0.02 * (back * 9.0 + (seed & 255) as f32).sin() * back;
            x = plus(x, across, to - own);
            w = m.way(x);
        }
        if style == 3.0 {
            let mut all = NONE;
            for j in 1..=3 {
                let y = m.onward(x, far * j as f32 / 3.0);
                if whole || m.from_bone(y) < m.radius {
                    all = over(all, self.read(y));
                }
            }
            return if m.gate > 0.2 && m.broken < 0.7 { all } else { NONE };
        }
        let sharp = style == 1.0;
        let big = height * if sharp { 0.085 } else if whole { 0.1 } else { 0.12 };
        let little = height * if sharp { 0.035 } else { 0.045 };
        let r = rows(w.row, seed, big, little, sharp);
        let fine = rows(w.row, seed.wrapping_add(53), height * 0.07, height * 0.03, false);
        let rest = match style {
            1.0 => [0.12, 1.05],
            2.0 => [0.72, 0.36],
            4.0 => [0.5, 0.7],
            _ => [0.32, 0.8],
        };
        let mut reach = gone * (rest[0] + rest[1] * r) * (1.0 - 0.3 * m.broken);
        if m.turn != 0.0 {
            let tip = long([m.line[0] - m.v[0], m.line[1] - m.v[1]]).max(long([m.line[2] - m.v[0], m.line[3] - m.v[1]])) + m.radius * 0.5;
            reach *= smoothstep(0.1, 0.6, w.row / tip);
        }
        let cell = height * 0.05;
        let i = (w.row / cell).floor() as i32;
        let of = |k: u32| chance(i, seed.wrapping_add(k));
        let off = (w.row - (i as f32 + 0.25 + 0.5 * of(71)) * cell).abs();
        let line = if of(73) < 0.34 { lines * (0.25 + 0.75 * of(79).powf(1.7)) } else { 0.0 };
        let most = reach.max(line);
        if most * w.far < 0.5 || near > most {
            return NONE;
        }
        let (mut a, mut b) = (near, most);
        if !whole {
            b = b.min(near + m.radius * 3.4 / w.far);
        } else {
            for k in 0..2 {
                let safe = if m.v[k].abs() > 0.0001 { m.v[k] } else { 0.0001 };
                let (t0, t1) = ((-2.0 - x[k]) / safe, (output_size[k] + 2.0 - x[k]) / safe);
                a = a.max(t0.min(t1));
                b = b.min(t0.max(t1));
            }
            if b <= a {
                return NONE;
            }
        }
        let count = if whole { self.u.seed[2] } else { self.u.seed[2] * 5 / 8 };
        let hop = (b - a) / count as f32;
        let (mut full, mut hit, mut best) = (0.0f32, -1.0f32, a);
        for j in 0..count {
            let t = a + (j as f32 + 0.5) * hop;
            let y = m.onward(x, t);
            let mut c = self.read(y)[3];
            if !whole {
                c *= 1.0 - smoothstep(m.radius * 0.9, m.radius * 1.05, m.from_bone(y));
            }
            if hit < 0.0 && c > full {
                best = t;
            }
            if hit < 0.0 && c >= 0.5 {
                hit = t;
            }
            full = full.max(c);
        }
        if full <= 0.02 {
            return NONE;
        }
        if hit >= 0.0 {
            let mut out = a.max(hit - hop);
            for _ in 0..4 {
                let t = (out + hit) * 0.5;
                if self.read(m.onward(x, t))[3] >= 0.5 { hit = t } else { out = t }
            }
        } else {
            hit = best;
        }
        let slope = (rows(w.row + 0.5, seed, big, little, sharp) - rows(w.row - 0.5, seed, big, little, sharp)).abs() * gone * rest[1] * w.far;
        let mut on = ((reach - hit) * w.far / (1.0 + slope * slope).sqrt() + 0.5).clamp(0.0, 1.0);
        if m.broken > 0.0 {
            on *= ((hit - m.broken * reach * (0.25 + fine)) * w.far * 0.5 + 0.5).clamp(0.0, 1.0);
            on *= smoothstep(m.broken * 0.3, m.broken * 0.3 + 0.05, fine);
        }
        let deep = height * if style == 4.0 { 0.03 + 0.055 * (hit * 3.2 + 1.6 * (fine - 0.5)).clamp(0.0, 3.0) } else { 0.022 };
        let mut c = self.read(m.onward(x, hit + deep / w.far));
        if c[3] < 0.6 {
            c = self.read(m.onward(x, hit + height * 0.008 / w.far));
        }
        if c[3] < 0.3 {
            return NONE;
        }
        let mut rgb = [c[0] / c[3], c[1] / c[3], c[2] / c[3]];
        if !whole || style == 4.0 {
            let part = hit / reach.max(0.0001);
            let light = smoothstep(0.5, 0.56, fine) * smoothstep(0.06, 0.1, part) * (1.0 - smoothstep(0.6, 0.8, part)) * 0.7;
            let pale = [0.40, 0.42, 0.46];
            rgb = std::array::from_fn(|k| mix(rgb[k], rgb[k] * 0.55 + pale[k], light));
        }
        let mut out = scale([rgb[0], rgb[1], rgb[2], 1.0], on * full);
        if line > 0.0 && hit * w.far > height * 0.02 {
            let part = (hit / line).clamp(0.0, 1.0);
            let half = height * (0.0028 + 0.005 * of(83)) * ((1.0 - part) * 1.6).min(1.0);
            let stroke = if hit < line { (half - off + 0.5).clamp(0.0, 1.0) * (half * 2.0).min(1.0) } else { 0.0 };
            let ink = if of(89) < 0.35 { [0.1, 0.1, 0.12] } else { rgb };
            out = over(out, scale([ink[0], ink[1], ink[2], 1.0], stroke * full));
        }
        out
    }

    /// How much of what is around `x` is the drawing: 1 deep inside it.
    fn inside(&self, x: V) -> f32 {
        let height = self.u.p[0];
        let mut sum = 0.0;
        for i in 0..8 {
            let (s, c) = (i as f32 * PI / 4.0).sin_cos();
            sum += self.read([x[0] + c * height * 0.075, x[1] + s * height * 0.075])[3];
        }
        smoothstep(0.72, 1.0, sum / 8.0)
    }

    fn smear(&self, x: V) -> C {
        let Uniform { p, q, r, .. } = self.u;
        let (height, seed, count) = (p[0], self.u.seed[0], self.u.seed[1] as usize);
        let (mut d, mut under) = ([0.0f32; 2], [0.0f32; 4]);
        if count > 0 {
            let m = Mover::at(self.u, 0);
            d = self.torn(&m, x, seed);
            under = self.dragged(&m, x, seed.wrapping_add(7));
        }
        for i in (1..count).rev() {
            let m = Mover::at(self.u, i);
            let near = 1.0 - smoothstep(m.radius * 0.8, m.radius * 1.5, m.from_bone(x));
            if near > 0.0 && m.gate > 0.0 {
                let e = self.torn(&m, x, seed.wrapping_add(i as u32 * 13));
                d = [mix(d[0], e[0], near), mix(d[1], e[1], near)];
            }
            under = over(self.dragged(&m, x, seed.wrapping_add(i as u32 * 101)), under);
        }
        if q[1] > 0.0 && dot(d, d) > 0.01 {
            let k = 1.0 - q[1] * self.inside(x);
            d = [d[0] * k, d[1] * k];
        }
        let at = [x[0] + d[0], x[1] + d[1]];
        let own = self.read(at);
        if r[0] != 0.0 {
            let run = r[0].abs() * 1.6;
            let far = |k: u32| r[0] + run * rows(x[1], seed.wrapping_add(k), height * 0.08, height * 0.035, false);
            let (a, b) = (self.read([at[0] + far(3), at[1]]), self.read([at[0] - far(5), at[1]]));
            under = over(over(a, b), under);
        }
        over(own, under)
    }

    fn spine(&self, y: f32) -> f32 {
        let r = self.u.r;
        let t = ((y - r[0]) / (r[1] - r[0]).max(1.0)).clamp(0.0, 1.0) * 6.9999;
        let i = t.floor() as usize;
        mix(self.u.stops[i / 4][i % 4], self.u.stops[(i + 1) / 4][(i + 1) % 4], fract(t))
    }

    fn melt(&self, x: V) -> C {
        let Uniform { p, q, r, .. } = self.u;
        let (height, seed, wide, left) = (p[0], self.u.seed[0], p[1], q[2]);
        let of = |k: u32| seed.wrapping_add(k);
        let mut run = p[2] * (rows(x[1], seed, height * 0.1, height * 0.045, false) - rows(x[1] + x[0] * 0.04, of(31), height * 0.1, height * 0.045, false));
        if p[3] > 0.0 && run != 0.0 {
            run *= 1.0 - p[3] * self.inside(x);
        }
        let foot = r[1];
        let c = self.spine(foot - (foot - x[1]) / q[1]);
        let sway = wide * ((flow(x[1], height * 0.15, of(2)) - 0.5) * 1.8 + (flow(x[1], height * 0.07, of(9)) - 0.5) * 0.4);
        let lost = (1.0 - left) * 1.02;
        let lobes = 0.8 * flow(x[1], height * 0.12, of(21)) + 0.2 * flow(x[1], height * 0.055, of(33));
        let whole = smoothstep(0.93, 1.0, left);
        let kept = ((lobes - lost) / (1.0 - lost).max(0.05) * mix(1.35, 9.0, whole)).clamp(0.0, 1.0);
        let f = kept.sqrt() * mix(0.35 + 0.65 * left, 1.0, whole);
        let mut out = [0.0; 4];
        if f > 0.05 {
            let across = c + (x[0] + run - c - sway) / (f * q[0]);
            let lift = (height * 0.015 + wide * 0.06) * ((x[0] - c) / height * 14.8 + (seed & 255) as f32 + x[1] / height * 6.6).sin();
            let wide = (1.0 / (f * q[0]) - 1.0).max(0.0);
            let y = foot - (foot - x[1] - lift) / q[1];
            for k in [-0.375, -0.125, 0.125, 0.375] {
                out = super::add(out, self.read([across + wide * k, y]), 0.25);
            }
            out = scale(out, smoothstep(0.05, 0.14, f));
        }
        for i in 0..if q[3] > 0.0 { 9 } else { 0 } {
            let y = mix(r[0], foot, chance(i, of(41)));
            let middle = self.spine(y);
            let at = [middle + (chance(i, of(43)) * 2.0 - 1.0) * height * 0.34, y];
            let d = [x[0] - at[0], x[1] - at[1]];
            let small = chance(i, of(47));
            let size = height * (0.008 + 0.021 * small * small) * q[3];
            let behind = d[0] * if middle > at[0] { 1.0 } else if middle < at[0] { -1.0 } else { 0.0 };
            let tail = behind.max(0.0);
            let e = [if behind > 0.0 { behind / 2.4 } else { behind }, d[1] * (1.0 + tail / size.max(0.001) * 0.4)];
            let on = (size - long(e) + 0.5).clamp(0.0, 1.0);
            if on > 0.0 {
                let c = self.read([middle, y]);
                if c[3] > 0.3 {
                    out = over(scale([c[0] / c[3], c[1] / c[3], c[2] / c[3], 1.0], on), out);
                }
            }
        }
        out
    }
}

/// `BANDS`: the camera image of a whip pan.
fn bands(s: &Smear<'_>, x: V) -> C {
    let [wide, far, wx, wy] = s.u.p;
    let seed = s.u.seed[0];
    let along = x[0] * wx + x[1] * wy;
    let row = x[1] * wx - x[0] * wy + wide * 0.01 * (along / wide * 5.0 + (seed & 255) as f32).sin();
    let d = far * 1.2 * (rows(row, seed, wide * 0.16, wide * 0.05, false) - 0.8 * rows(row + along * 0.02, seed.wrapping_add(31), wide * 0.16, wide * 0.05, false));
    let mut sum = [0.0; 4];
    for i in 0..14 {
        sum = super::add(sum, s.read(plus(x, [wx, wy], d + far * 0.13 * ((i as f32 + 0.5) / 7.0 - 1.0))), 1.0 / 14.0);
    }
    sum
}

/// `SMEAR`, `MELT` or `BANDS` at a target's texel position, before the strength.
pub(super) fn filter(u: &Uniform, src: &Img, at: V) -> C {
    let s = Smear { u, src };
    let x = [u.origin[0] + at[0], u.origin[1] + at[1]];
    match u.operation {
        op::SMEAR => s.smear(x),
        op::MELT => s.melt(x),
        _ => bands(&s, x),
    }
}
