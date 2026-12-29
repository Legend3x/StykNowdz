/** How a hand with fingers holds a prop (docs/BLENDER-LITE.md, "Holding a prop"): where its palm is, and how far each
 * finger bends to close on a handle. Read from the finger bones (each finger a chain of bones hanging from the hand,
 * named as Finger bones and Mixamo name them) and the skin about them. A hand without fingers is `null` here, and holds
 * a prop as it always has (attachments.mjs gripOf). Pure: model space, nothing changed. */

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = a => Math.hypot(a[0], a[1], a[2]);
const unit = a => { const l = len(a); return l > 1e-9 ? [a[0] / l, a[1] / l, a[2] / l] : null; };
const mean = points => points.reduce((sum, p) => add(sum, p, 1 / points.length), [0, 0, 0]);
const middle = values => { const s = [...values].sort((a, b) => a - b); return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : null; };
const RAD = Math.PI / 180;

const FINGER = /thumb|index|middle|ring|pinky|little|finger/i, THUMB = /thumb/i;
/** How far each bone of a finger bends at most, from the knuckle on, and of the thumb; and back, when it is in the way. */
const CURL = [85 * RAD, 105 * RAD, 80 * RAD], THUMB_CURL = [60 * RAD, 70 * RAD, 80 * RAD], BACK = 35 * RAD;

/** Triangles near `at` (within `reach`) of the meshes' faces, each `[a, b, c]`. */
function trianglesNear(meshes, at, reach) {
  const out = [];
  for (const mesh of meshes) for (const {v} of mesh.faces) {
    if (v.every(i => len(sub(mesh.verts[i], at)) > reach)) continue;
    for (let k = 1; k + 1 < v.length; k++) out.push([mesh.verts[v[0]], mesh.verts[v[k]], mesh.verts[v[k + 1]]]);
  }
  return out;
}

/** How far the skin is from `from` along the unit way `way`, going out through it, or null within `reach`. */
function skinDistance(triangles, from, way, reach) {
  let nearest = reach, found = false;
  for (const [a, b, c] of triangles) {
    const u = sub(b, a), v = sub(c, a), p = cross(way, v), det = dot(u, p);
    if (Math.abs(det) < 1e-14 || dot(cross(u, v), way) <= 0) continue;
    const s = sub(from, a), x = dot(s, p) / det, q = cross(s, u), y = dot(way, q) / det, t = dot(v, q) / det;
    if (x >= 0 && y >= 0 && x + y <= 1 && t > 1e-6 && t < nearest) { nearest = t; found = true; }
  }
  return found ? nearest : null;
}

/**
 * The palm and fingers of bone `hand` among `bones`, with the body's `meshes` for how thick they are:
 * `{across, forward, palm, knuckle, width, depth, fingers: [{thumb, radius, bones}]}`, or null without fingers.
 * `across` runs along the knuckles toward the thumb (the way a held sword points), `forward` along the straight fingers
 * and `palm` out of the palm; `knuckle` is the middle of the knuckles, `depth` how far the palm's skin is from there.
 */
export function handFit(hand, bones, meshes = []) {
  const children = id => bones.filter(b => b.parent === id && !b.face);
  const chains = children(hand.id).filter(b => FINGER.test(b.name)).map(first => {
    const chain = [first];
    for (let next = children(first.id); next.length && chain.length < 4; next = children(next[0].id)) chain.push(next[0]);
    return {thumb: THUMB.test(first.name), bones: chain};
  });
  const thumb = chains.find(c => c.thumb) ?? null, long = chains.filter(c => !c.thumb);
  if (long.length < 2) return null;
  const root = c => c.bones[0].head, tip = c => c.bones.at(-1).tail;
  const forward = unit(mean(long.map(c => sub(tip(c), root(c)))));
  if (!forward) return null;
  // The two knuckles farthest apart, the thumb's side last.
  let ends = [long[0], long[1]];
  for (const a of long) for (const b of long) if (len(sub(root(a), root(b))) > len(sub(root(ends[0]), root(ends[1])))) ends = [a, b];
  if (thumb ? len(sub(root(ends[0]), root(thumb))) < len(sub(root(ends[1]), root(thumb))) : root(ends[0])[2] > root(ends[1])[2]) ends.reverse();
  const span = sub(root(ends[1]), root(ends[0])), across = unit(add(span, forward, -dot(span, forward)));
  if (!across) return null;
  const knuckle = mean(long.map(root)), width = len(span) * long.length / (long.length - 1);
  // The palm is the side the thumb lies toward; beside a flat hand, the one facing down and toward the body.
  let palm = unit(cross(forward, across));
  const lean = thumb ? dot(sub(tip(thumb), knuckle), palm) : 0;
  if (Math.abs(lean) > width * .1 ? lean < 0 : dot(palm, [-Math.sign(hand.head[0]), -1, 0]) < 0) palm = palm.map(v => -v);
  const reach = width * 1.2, skin = trianglesNear(meshes, knuckle, reach * 3), thick = p => skinDistance(skin, p, palm, reach);
  const depth = middle(long.map(c => thick(root(c))).filter(d => d !== null)) ?? width * .2;
  const fingers = chains.map(c => ({...c, radius: middle(c.bones.map(b => thick(mean([b.head, b.tail]))).filter(d => d !== null && d < width * .4)) ?? width * .12}));
  return {across, forward, palm, knuckle, width, depth, fingers};
}

/** How thick a prop is where a hand closes on it: the middle distance of its surface from the line through `at` along
 * the unit way `axis`, over a hand's `width`; null when nothing of it is there. Read where its edges cross planes
 * square to the line, so a long plain cylinder counts as well as a detailed hilt. */
export function handleRadius(meshes, at, axis, width) {
  const found = [];
  for (const t of [-.4, -.2, 0, .2, .4]) {
    const o = add(at, axis, t * width);
    for (const mesh of meshes) for (const {v} of mesh.faces) for (let k = 0; k < v.length; k++) {
      const a = mesh.verts[v[k]], b = mesh.verts[v[(k + 1) % v.length]], da = dot(sub(a, o), axis), db = dot(sub(b, o), axis);
      if (da * db > 0 || da === db) continue;
      const p = sub(add(a, sub(b, a), da / (da - db)), o), r = len(add(p, axis, -dot(p, axis)));
      if (r < width * 1.5) found.push(r);
    }
  }
  return middle(found);
}

/** How near the flat segment from `[x, y]` along angle `turn` for `length` comes to `[0, 0]`. */
function clearance(x, y, turn, length) {
  const c = Math.cos(turn), s = Math.sin(turn), t = Math.max(0, Math.min(length, -(x * c + y * s)));
  return Math.hypot(x + c * t, y + s * t);
}

/**
 * How `fit` (handFit) holds a handle of `radius`: `{point, out, turns}`: `point` the place of the handle's middle, `out`
 * the way it points, and `turns` `[{bone, angle}]` how far each finger bone turns about `out` (radians, after the bones
 * before it) to close on it. Seen along the handle, each bone turns toward it until it touches.
 */
export function gripFit(fit, radius) {
  const {across, forward, palm, knuckle, depth} = fit, point = add(knuckle, palm, depth + radius);
  // Which way round `across` takes `forward` to `palm`.
  const sense = dot(cross(across, forward), palm) > 0 ? 1 : -1, turns = [];
  const flat = p => { const d = sub(p, point); return [dot(d, forward), dot(d, palm)]; };
  for (const finger of fit.fingers) {
    const clear = radius + finger.radius, limits = finger.thumb ? THUMB_CURL : CURL, way = finger.thumb ? -1 : 1;
    let at = flat(finger.bones[0].head), turned = 0;
    finger.bones.forEach((bone, i) => {
      const [hx, hy] = flat(bone.head), [tx, ty] = flat(bone.tail), length = Math.hypot(tx - hx, ty - hy), rest = Math.atan2(ty - hy, tx - hx);
      const free = a => clearance(at[0], at[1], rest + turned + a, length) >= Math.min(clear, Math.hypot(...at)) - 1e-6;
      const most = limits[Math.min(i, 2)], step = RAD;
      let angle = 0;
      if (free(0)) while (angle + step <= most && free(way * (angle + step))) angle += step;
      else while (angle - step >= -BACK && !free(way * angle)) angle -= step;
      turned += way * angle;
      at = [at[0] + Math.cos(rest + turned) * length, at[1] + Math.sin(rest + turned) * length];
      turns.push({bone, angle: way * angle * sense});
    });
  }
  return {point, out: across, turns};
}
