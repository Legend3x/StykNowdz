// A figure's finished drawing (input 0) torn along the way it just moved, over nothing of its own (docs/engine/vfx.md, "Smears").
// Places are global pixels, from the corner of the drawing's own box. The CPU's twin is styk-raster `effects/smear.rs`.
//   SMEAR (100): p.x the figure's height, p.y how much, p.z the style (0 watery, 1 zigzag, 2 stretched, 3 multiples, 4 a
//     speedster), p.w stray lines; q.x how many times over the move is dragged, q.y how much its inside is spared, q.z how much
//     its edges tear, q.w how much it is stretched; r.x how far it trembles; seed.x the drawing's number, seed.y its movers,
//     seed.z steps along the way, seed.w strides to a bone. Three rows of `stops` a mover: its bone; its radius (0: the whole figure), its turn, and the
//     point it turned about or, for a turn of 0, its slide; how fast it is (0 to 1) and how much of its drag has broken up.
//   MELT (101): p.x the height, p.y how far it sways, p.z how far its edges run, p.w how much its inside is spared; q.xy its
//     width and height, q.z how much of it is left, q.w its drops; r.x its top, r.y its foot; `stops[0..2]` its middle at eight
//     heights.
//   BANDS (102): the camera image of a whip pan. p.x half the canvas' width, p.y how far it is dragged, p.zw the way; seed.x.

struct Mover { line: vec4f, radius: f32, turn: f32, v: vec2f, gate: f32, broken: f32 };

fn atGlobal(g: vec2f) -> vec4f {
  let t = g - params.origin;
  let size = params.inputs[0].zw;
  if (t.x < 0. || t.y < 0. || t.x > size.x || t.y > size.y) { return vec4f(0.); }
  return sample0(t);
}
fn over(top: vec4f, under: vec4f) -> vec4f { return top + under * (1. - top.a); }

fn chance(i: i32, seed: u32) -> f32 {
  var x = u32(i) * 747796405u + seed * 2891336453u;
  x = ((x >> ((x >> 28u) + 4u)) ^ x) * 277803737u;
  x = (x >> 22u) ^ x;
  return f32(x >> 8u) / 16777216.;
}
// Where uneven cell i begins.
fn cellAt(i: i32, seed: u32) -> f32 { return f32(i) + .66 * (chance(i, seed) - .5); }
fn cellOf(c: f32, seed: u32) -> i32 {
  let i = i32(floor(c));
  if (c < cellAt(i, seed)) { return i - 1; }
  if (c >= cellAt(i + 1, seed)) { return i + 1; }
  return i;
}
// Tongues of many sizes side by side, 0 to 1: round at their ends, or sharp.
fn comb(s: f32, wide: f32, seed: u32, sharp: bool) -> f32 {
  let c = s / wide;
  let i = cellOf(c, seed);
  let start = cellAt(i, seed);
  let u = (c - start) / (cellAt(i + 1, seed) - start);
  let tall = .12 + .88 * pow(chance(i, seed + 17u), 1.6);
  let k = .5 + .28 * (chance(i, seed + 31u) - .5);
  let v = select(.5 + (u - k) / (1. - k) * .5, u / k * .5, u < k);
  let t = min(abs(2. * v - 1.), 1.);
  return tall * select(pow(max(0., 1. - pow(t, 2.2)), .7), 1. - t, sharp);
}
fn rows(s: f32, seed: u32, big: f32, little: f32, sharp: bool) -> f32 {
  return .68 * comb(s, big, seed, sharp) + .32 * comb(s + big * .37, little, seed + 9u, sharp);
}
// A smooth uneven wave, 0 to 1: round lobes of many sizes.
fn flow(s: f32, wide: f32, seed: u32) -> f32 {
  let c = s / wide;
  let i = cellOf(c, seed);
  let start = cellAt(i, seed);
  let u = clamp((c - start) / (cellAt(i + 1, seed) - start), 0., 1.);
  let a = select(.38 * chance(i, seed + 5u), .62 + .38 * chance(i, seed + 5u), (i & 1) == 0);
  let b = select(.38 * chance(i + 1, seed + 5u), .62 + .38 * chance(i + 1, seed + 5u), (i & 1) != 0);
  return mix(a, b, u * u * (3. - 2. * u));
}

fn moverAt(k: u32) -> Mover {
  let a = params.stops[k * 3u];
  let b = params.stops[k * 3u + 1u];
  let c = params.stops[k * 3u + 2u];
  return Mover(a, b.x, b.y, b.zw, c.x, c.y);
}
// Where what is seen at x now was dragged from: t of the move further on.
fn onward(m: Mover, x: vec2f, t: f32) -> vec2f {
  if (m.turn == 0.) { return x + m.v * t; }
  let d = (x - m.v) * (1. + .1 * t);
  let c = cos(m.turn * t);
  let s = sin(m.turn * t);
  return m.v + vec2f(c * d.x - s * d.y, s * d.x + c * d.y);
}
// The way at x (a unit vector), how far it went there, and which row of the drag x is on.
struct Way { way: vec2f, far: f32, row: f32 };
fn wayAt(m: Mover, x: vec2f) -> Way {
  if (m.turn == 0.) {
    let far = max(length(m.v), .0001);
    let way = m.v / far;
    return Way(way, far, x.y * way.x - x.x * way.y);
  }
  let d = x - m.v;
  let r = max(length(d), .0001);
  return Way(vec2f(-d.y, d.x) / r * sign(m.turn), r * abs(m.turn), r);
}
fn fromBone(m: Mover, x: vec2f) -> f32 {
  let d = m.line.zw - m.line.xy;
  let t = clamp(dot(x - m.line.xy, d) / max(dot(d, d), .0001), 0., 1.);
  return length(x - m.line.xy - d * t);
}

// How far along the way the drawing at x is read from: its edges in tongues, and drawn out behind its middle.
fn torn(m: Mover, x: vec2f, seed: u32) -> vec2f {
  let height = params.p.x;
  let w = wayAt(m, x);
  let sharp = params.p.z == 1.;
  let along = dot(x, w.way);
  let most = min(w.far * .36, height * .2) * params.q.z * m.gate * params.p.y;
  let row = w.row + height * .018 * sin(along / height * 3.7 + f32(seed & 255u));
  var d = most * (rows(row, seed, height * .13, height * .055, sharp) - .35 * rows(row + along * .04, seed + 31u, height * .13, height * .055, sharp));
  if (m.radius == 0.) {
    let k = params.q.w * m.gate * min(params.p.y, 1.5);
    d += max(0., dot(params.outputSize * .5, w.way) - along) * k / (1. + k);
  }
  return w.way * d;
}

// What mover m dragged over x: the first of the drawing ahead of it along the way, as far as this row's tongue reaches.
fn dragged(m: Mover, x0: vec2f, seed: u32) -> vec4f {
  if (m.gate <= 0.) { return vec4f(0.); }
  let height = params.p.x;
  let style = params.p.z;
  let whole = m.radius == 0.;
  var x = x0;
  var w = wayAt(m, x);
  let gone = params.q.x * params.p.y * (.45 + .55 * m.gate);
  let lines = params.p.w * height * .45 * m.gate / w.far;
  let far = max(gone, lines);
  var near = 0.;
  if (!whole) {
    // On to where the way comes to the bone, in strides as long as it is away; most of the picture never does.
    for (var j = 0; j < i32(params.seed.w); j++) {
      let away = fromBone(m, onward(m, x, near)) - m.radius;
      if (away <= .5 || near > far) { break; }
      near += away / (w.far * 1.1);
    }
    if (near > far) { return vec4f(0.); }
  }
  let middle = params.outputSize * .5;
  if (style == 4.) {
    // A speedster's rows gather toward its middle as they go back: the streak is a spindle, not a slab.
    let across = vec2f(-w.way.y, w.way.x);
    let back = clamp(dot(middle - x, w.way) / w.far, 0., 1.2);
    let own = dot(x - middle, across);
    let to = own / (1. - .58 * smoothstep(.03, 1.05, back)) + height * .02 * sin(back * 9. + f32(seed & 255u)) * back;
    x += across * (to - own);
    w = wayAt(m, x);
  }
  if (style == 3.) {
    // Multiples: the drawing itself again, at a few places on the way.
    var all = vec4f(0.);
    for (var j = 1; j <= 3; j++) {
      let t = far * f32(j) / 3.;
      let y = onward(m, x, t);
      if (whole || fromBone(m, y) < m.radius) { all = over(all, atGlobal(y)); }
    }
    // Whole or not at all: a drawing, not a ghost.
    return all * select(0., 1., m.gate > .2 && m.broken < .7);
  }
  let sharp = style == 1.;
  let big = height * select(select(.12, .1, whole), .085, sharp);
  let little = height * select(.045, .035, sharp);
  let r = rows(w.row, seed, big, little, sharp);
  let fine = rows(w.row, seed + 53u, height * .07, height * .03, false);
  // How far this row's tongue reaches, as a part of the move.
  var rest = vec2f(.32, .8);
  if (style == 1.) { rest = vec2f(.12, 1.05); }
  if (style == 2.) { rest = vec2f(.72, .36); }
  if (style == 4.) { rest = vec2f(.5, .7); }
  var reach = gone * (rest.x + rest.y * r) * (1. - .3 * m.broken);
  if (m.turn != 0.) {
    let tip = max(length(m.line.xy - m.v), length(m.line.zw - m.v)) + m.radius * .5;
    reach *= smoothstep(.1, .6, w.row / tip);
  }
  // One stray line in some rows, thin and pointed.
  let cell = height * .05;
  let i = i32(floor(w.row / cell));
  let off = abs(w.row - (f32(i) + .25 + .5 * chance(i, seed + 71u)) * cell);
  let has = select(0., 1., chance(i, seed + 73u) < .34);
  let line = lines * has * (.25 + .75 * pow(chance(i, seed + 79u), 1.7));
  let most = max(reach, line);
  if (most * w.far < .5 || near > most) { return vec4f(0.); }
  var a = near;
  var b = most;
  if (!whole) {
    // Across the bone's drawing, once.
    b = min(b, near + m.radius * 3.4 / w.far);
  } else {
    // Only where the way crosses the drawing.
    let safe = select(vec2f(.0001), m.v, abs(m.v) > vec2f(.0001));
    let t0 = (vec2f(-2.) - x) / safe;
    let t1 = (params.outputSize + vec2f(2.) - x) / safe;
    a = max(a, max(min(t0.x, t1.x), min(t0.y, t1.y)));
    b = min(b, min(max(t0.x, t1.x), max(t0.y, t1.y)));
    if (b <= a) { return vec4f(0.); }
  }
  let count = i32(select(params.seed.z * 5u / 8u, params.seed.z, whole));
  let hop = (b - a) / f32(count);
  var full = 0.;
  var hit = -1.;
  var best = a;
  for (var j = 0; j < count; j++) {
    let t = a + (f32(j) + .5) * hop;
    let y = onward(m, x, t);
    var c = atGlobal(y).a;
    if (!whole) { c *= 1. - smoothstep(m.radius * .9, m.radius * 1.05, fromBone(m, y)); }
    if (hit < 0. && c > full) { best = t; }
    if (hit < 0. && c >= .5) { hit = t; }
    full = max(full, c);
  }
  if (full <= .02) { return vec4f(0.); }
  if (hit >= 0.) {
    // The very edge, between the last step off the drawing and the first one on it.
    var out = max(a, hit - hop);
    for (var j = 0; j < 4; j++) {
      let t = (out + hit) * .5;
      if (atGlobal(onward(m, x, t)).a >= .5) { hit = t; } else { out = t; }
    }
  } else {
    hit = best;
  }
  // Where a tongue ends, a pixel wide however steep its side is.
  let slope = abs(rows(w.row + .5, seed, big, little, sharp) - rows(w.row - .5, seed, big, little, sharp)) * gone * rest.y * w.far;
  var on = clamp((reach - hit) * w.far / sqrt(1. + slope * slope) + .5, 0., 1.);
  if (m.broken > 0.) {
    // Stopped: it comes away from the figure and thins out.
    on *= clamp((hit - m.broken * reach * (.25 + fine)) * w.far * .5 + .5, 0., 1.);
    on *= smoothstep(m.broken * .3, m.broken * .3 + .05, fine);
  }
  // Its colour is the drawing's a little way in, past its ink.
  var deep = height * .022;
  if (style == 4.) { deep = height * (.03 + .055 * clamp(hit * 3.2 + 1.6 * (fine - .5), 0., 3.)); }
  var c = atGlobal(onward(m, x, hit + deep / w.far));
  if (c.a < .6) { c = atGlobal(onward(m, x, hit + height * .008 / w.far)); }
  if (c.a < .3) { return vec4f(0.); }
  var rgb = c.rgb / c.a;
  if (!whole || style == 4.) {
    // Lighter streaks along it: without them a dark limb is a dark blob.
    let part = hit / max(reach, .0001);
    let light = smoothstep(.5, .56, fine) * smoothstep(.06, .1, part) * (1. - smoothstep(.6, .8, part));
    rgb = mix(rgb, rgb * .55 + vec3f(.40, .42, .46), vec3f(light * .7));
  }
  var out = vec4f(rgb, 1.) * on * full;
  if (line > 0. && hit * w.far > height * .02) {
    let part = clamp(hit / line, 0., 1.);
    let half = height * (.0028 + .005 * chance(i, seed + 83u)) * min(1., (1. - part) * 1.6);
    let stroke = clamp(half - off + .5, 0., 1.) * min(1., half * 2.) * select(0., 1., hit < line);
    let ink = select(rgb, vec3f(.1, .1, .12), chance(i, seed + 89u) < .35);
    out = over(out, vec4f(ink, 1.) * stroke * full);
  }
  return out;
}

fn smear(x: vec2f) -> vec4f {
  let height = params.p.x;
  let seed = params.seed.x;
  let count = i32(params.seed.y);
  var d = vec2f(0.);
  var under = vec4f(0.);
  if (count > 0) {
    d = torn(moverAt(0u), x, seed);
    under = dragged(moverAt(0u), x, seed + 7u);
  }
  // The slowest first, so that the fastest is on top.
  for (var i = count - 1; i > 0; i--) {
    let m = moverAt(u32(i));
    let near = 1. - smoothstep(m.radius * .8, m.radius * 1.5, fromBone(m, x));
    if (near > 0. && m.gate > 0.) { d = mix(d, torn(m, x, seed + u32(i) * 13u), vec2f(near)); }
    under = over(dragged(m, x, seed + u32(i) * 101u), under);
  }
  if (params.q.y > 0. && dot(d, d) > .01) {
    // Deep inside less is torn, so a face can still be read.
    var sum = 0.;
    for (var i = 0; i < 8; i++) {
      let a = f32(i) * PI / 4.;
      sum += atGlobal(x + vec2f(cos(a), sin(a)) * height * .075).a;
    }
    d *= 1. - params.q.y * smoothstep(.72, 1., sum / 8.);
  }
  let own = atGlobal(x + d);
  if (params.r.x != 0.) {
    // Trembling where it stands: it is on both sides at once.
    let far = params.r.x;
    let run = abs(far) * 1.6;
    let a = atGlobal(x + d + vec2f(far + run * rows(x.y, seed + 3u, height * .08, height * .035, false), 0.));
    let b = atGlobal(x + d - vec2f(far + run * rows(x.y, seed + 5u, height * .08, height * .035, false), 0.));
    under = over(over(a, b), under);
  }
  return over(own, under);
}

fn spine(y: f32) -> f32 {
  let t = clamp((y - params.r.x) / max(params.r.y - params.r.x, 1.), 0., 1.) * 6.9999;
  let i = u32(floor(t));
  let a = dot(params.stops[i >> 2u], lane(i));
  let b = dot(params.stops[(i + 1u) >> 2u], lane(i + 1u));
  return mix(a, b, fract(t));
}

fn melt(x: vec2f) -> vec4f {
  let height = params.p.x;
  let seed = params.seed.x;
  let wide = params.p.y;
  let left = params.q.z;
  // Its edges run out to both sides, inside and out.
  var run = params.p.z * (rows(x.y, seed, height * .1, height * .045, false) - rows(x.y + x.x * .04, seed + 31u, height * .1, height * .045, false));
  if (params.p.w > 0. && run != 0.) {
    var sum = 0.;
    for (var i = 0; i < 8; i++) {
      let a = f32(i) * PI / 4.;
      sum += atGlobal(x + vec2f(cos(a), sin(a)) * height * .075).a;
    }
    run *= 1. - params.p.w * smoothstep(.72, 1., sum / 8.);
  }
  // It sways as if it were on water, a height at a time, and is drawn in at the waists until it parts.
  let foot = params.r.y;
  let c = spine(foot - (foot - x.y) / params.q.y);
  let sway = wide * ((flow(x.y, height * .15, seed + 2u) - .5) * 1.8 + (flow(x.y, height * .07, seed + 9u) - .5) * .4);
  let lost = (1. - left) * 1.02;
  let lobes = .8 * flow(x.y, height * .12, seed + 21u) + .2 * flow(x.y, height * .055, seed + 33u);
  let whole = smoothstep(.93, 1., left);
  let kept = clamp((lobes - lost) / max(.05, 1. - lost) * mix(1.35, 9., whole), 0., 1.);
  let f = sqrt(kept) * mix(.35 + .65 * left, 1., whole);
  var out = vec4f(0.);
  if (f > .05) {
    let across = c + (x.x + run - c - sway) / (f * params.q.x);
    let lift = (height * .015 + wide * .06) * sin((x.x - c) / height * 14.8 + f32(seed & 255u) + x.y / height * 6.6);
    // A pixel of what is drawn in this thin covers many of the drawing's: four of them.
    let wide = max(0., 1. / (f * params.q.x) - 1.);
    let y = foot - (foot - x.y - lift) / params.q.y;
    out = (atGlobal(vec2f(across - wide * .375, y)) + atGlobal(vec2f(across - wide * .125, y)) + atGlobal(vec2f(across + wide * .125, y)) + atGlobal(vec2f(across + wide * .375, y))) * .25 * smoothstep(.05, .14, f);
  }
  // A few round drops of it, flung a little way off.
  let count = select(0, 9, params.q.w > 0.);
  for (var i = 0; i < count; i++) {
    let y = mix(params.r.x, foot, chance(i, seed + 41u));
    let middle = spine(y);
    let at = vec2f(middle + (chance(i, seed + 43u) * 2. - 1.) * height * .34, y);
    let q = x - at;
    let size = height * (.008 + .021 * chance(i, seed + 47u) * chance(i, seed + 47u)) * params.q.w;
    let behind = q.x * sign(middle - at.x);
    let long = max(behind, 0.);
    let e = vec2f(select(behind, behind / 2.4, behind > 0.), q.y * (1. + long / max(size, .001) * .4));
    let on = clamp(size - length(e) + .5, 0., 1.);
    if (on > 0.) {
      let c = atGlobal(vec2f(middle, y));
      if (c.a > .3) { out = over(vec4f(c.rgb / c.a, 1.) * on, out); }
    }
  }
  return out;
}

fn bands(x: vec2f) -> vec4f {
  let wide = params.p.x;
  let far = params.p.y;
  let way = params.p.zw;
  let along = dot(x, way);
  let row = x.y * way.x - x.x * way.y + wide * .01 * sin(along / wide * 5. + f32(params.seed.x & 255u));
  let d = far * 1.2 * (rows(row, params.seed.x, wide * .16, wide * .05, false) - .8 * rows(row + along * .02, params.seed.x + 31u, wide * .16, wide * .05, false));
  var sum = vec4f(0.);
  // A little of it along the way: flat bands with soft ends, as they are painted.
  for (var i = 0; i < 14; i++) { sum += atGlobal(x + way * (d + far * .13 * ((f32(i) + .5) / 7. - 1.))); }
  return sum / 14.;
}

@fragment
fn fragment(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let at = pos.xy;
  let x = globalAt(at);
  var out: vec4f;
  if (OP == 100) { out = smear(x); } else if (OP == 101) { out = melt(x); } else { out = bands(x); }
  return finish(strengthen(out, sample1(mapped(1u, at))), at);
}
