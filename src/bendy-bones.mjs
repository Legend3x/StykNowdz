/** Bendy bones (docs/BLENDER-LITE.md, "Bendy bones"), as Blender's B-Bones: a bone cut into segments curves between its
 * two ends instead of staying straight, so a tail, a hose arm, hair or a spine bends smoothly. Its ends stay where the
 * joints put them: only the skin along it follows the curve.
 *
 * Two bendy bones in a row, the second starting where the first ends, share the curve: at their joint both are turned
 * halfway between them. A bone that is not bendy keeps its sharp joint, so a chain curves only where it is set to.
 *
 * One of two copies of the formulas: 3D Nowdz's Pose preview uses this one, the stage styk-eval's bendy.rs, step for step
 * the same (tests/bendy-bones.test.mjs compares them). */
import {rigidDual} from './skinning.mjs';

export const BENDY_MAX = 32;
export const BENDY_EASE_MAX = 2;
/** How long a curve's handles are, as a part of the bone, so that a bend of equal bones is about round (Blender's). */
const HANDLE = .390464;
/** How far apart two joints may lie and still be one, as a part of the first bone's length. */
const TOUCHING = .01;

const add = (a, b, s = 1) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const size = a => Math.sqrt(dot(a, a));
const same = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
const rotate = (q, v) => {
  const [x, y, z, w] = q, [a, b, c] = v, tx = 2 * (y * c - z * b), ty = 2 * (z * a - x * c), tz = 2 * (x * b - y * a);
  return [a + w * tx + y * tz - z * ty, b + w * ty + z * tx - x * tz, c + w * tz + x * ty - y * tx];
};
const multiply = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
/** Part `s` of the way from turn `a` to turn `b`, the short way round. */
function between(a, b, s) {
  const t = same(a, b) < 0 ? -s : s, q = a.map((v, i) => v * (1 - s) + b[i] * t), n = Math.sqrt(same(q, q));
  return n > 1e-9 ? q.map(v => v / n) : a.slice();
}
/** The least turn that carries direction `a` onto `b` (none for opposite ones). */
function turnTo(a, b) {
  const d = dot(a, b);
  if (d < -.999999) return [0, 0, 0, 1];
  const q = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0], 1 + d], n = Math.sqrt(same(q, q));
  return q.map(v => v / n);
}

/** A bone's bendy setting read: {segments, easeIn, easeOut}, or null when it is straight (under two segments) or broken. */
export function readBendy(value) {
  if (!value || !Number.isFinite(value.segments) || value.segments < 2) return null;
  const ease = v => Number.isFinite(v) ? Math.max(0, Math.min(BENDY_EASE_MAX, v)) : 1;
  return {segments: Math.min(BENDY_MAX, Math.floor(value.segments)), easeIn: ease(value.easeIn), easeOut: ease(value.easeOut)};
}
/** The same as it is stored: an ease of 1 is left out; undefined for a straight bone. */
export function storedBendy(value) {
  const b = readBendy(value);
  return b ? {segments: b.segments, ...(b.easeIn !== 1 ? {easeIn: b.easeIn} : {}), ...(b.easeOut !== 1 ? {easeOut: b.easeOut} : {})} : undefined;
}

/** Which bones share a bend: Map from a bendy bone to {previous, next}, the bendy bones before and after it, or null.
 * `bones` are [{key, parent, head, tail}…], parents first, of the bendy bones alone. Of several that start where a bone
 * ends, the one that goes on most nearly straight is its next; the others keep a sharp joint. */
export function bendyNeighbours(bones) {
  const links = new Map(bones.map(b => [b.key, {previous: null, next: null}]));
  for (const bone of bones) {
    const along = sub(bone.tail, bone.head), length = size(along);
    let best = -Infinity, next = null;
    for (const child of bones) {
      if (child.parent !== bone.key || child === bone || size(sub(child.head, bone.tail)) > length * TOUCHING) continue;
      const on = sub(child.tail, child.head), straight = dot(along, on) / (length * size(on));
      if (straight > best) { best = straight; next = child.key; }
    }
    if (next === null) continue;
    links.get(bone.key).next = next;
    links.get(next).previous = bone.key;
  }
  return links;
}

/**
 * The curve of one bendy bone in a pose, or null when it is straight. `turn`: the bone's own turn from rest; `previous`
 * and `next`: those of the bones it shares its bend with, or null; `head` and `tail`: where its ends are now; `origin`,
 * `axis` (unit) and `length`: where it lies at rest. {origin, axis, length, knots, steps: [{q, dual}…], points}: how a
 * point is moved at each segment's ends (`knots`: how far along the bone at rest, 0 to 1), and where those ends are now.
 */
export function bendyCurve({turn, previous, next, head, tail, origin, axis, length, segments, easeIn = 1, easeOut = 1}) {
  const start = previous ? between(turn, between(turn, previous, .5), Math.min(1, easeIn)) : turn;
  const end = next ? between(turn, between(turn, next, .5), Math.min(1, easeOut)) : turn;
  if (1 - Math.abs(same(turn, start)) < 1e-12 && 1 - Math.abs(same(turn, end)) < 1e-12) return null;
  const chord = size(sub(tail, head)), kin = HANDLE * easeIn, kout = HANDLE * easeOut;
  if (!(chord > 1e-9)) return null;
  const p1 = add(head, rotate(start, axis), chord * kin), p2 = add(tail, rotate(end, axis), -chord * kout);
  const knots = [], steps = [], points = [];
  for (let i = 0; i <= segments; i++) {
    const s = i / segments, r = 1 - s, [a, b, c, d] = [r * r * r, 3 * r * r * s, 3 * r * s * s, s * s * s];
    const point = [0, 1, 2].map(k => head[k] * a + p1[k] * b + p2[k] * c + tail[k] * d), knot = b * kin + c * (1 - kout) + d;
    // Which way the curve runs here; at an end with no handle, just inside it.
    const way = at => { const u = 1 - at; return [0, 1, 2].map(k => u * u * (p1[k] - head[k]) + 2 * u * at * (p2[k] - p1[k]) + at * at * (tail[k] - p2[k])); };
    let along = way(s);
    if (size(along) < chord * 1e-6) along = way(Math.min(.999, Math.max(.001, s)));
    const span = size(along), lean = between(start, end, s);
    let q = multiply(turnTo(rotate(lean, axis), along.map(v => v / span)), lean);
    if (steps.length && same(q, steps.at(-1).q) < 0) q = q.map(v => -v);
    const t = sub(point, rotate(q, add(origin, axis, length * knot)));
    knots.push(knot); steps.push({q, dual: rigidDual(q, t)}); points.push(point);
  }
  return {origin, axis, length, knots, steps, points};
}

/** How a bendy bone moves point `p` (at rest): {q, t, dual}, between the two segment ends it lies between. */
export function bendyMotion({origin, axis, length, knots, steps}, p) {
  const u = Math.max(0, Math.min(1, dot(sub(p, origin), axis) / length));
  let i = 0;
  while (i < knots.length - 2 && u > knots[i + 1]) i++;
  const s = (u - knots[i]) / (knots[i + 1] - knots[i]), a = steps[i], b = steps[i + 1];
  let q = a.q.map((v, k) => v + (b.q[k] - v) * s), d = a.dual.map((v, k) => v + (b.dual[k] - v) * s);
  const n = Math.sqrt(same(q, q));
  q = q.map(v => v / n); d = d.map(v => v / n);
  const [x, y, z, w] = q, [dx, dy, dz, dw] = d;
  const t = [2 * (-dw * x + dx * w - dy * z + dz * y), 2 * (-dw * y + dx * z + dy * w - dz * x), 2 * (-dw * z - dx * y + dy * x + dz * w)];
  return {q, t, dual: rigidDual(q, t)};
}
