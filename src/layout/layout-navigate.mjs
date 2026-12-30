/**
 * Flying about Layout view (StykNowdz; docs/LAYOUT-VIEW.md, "Moving the view"): what is under the pointer, and a zoom that
 * goes there, as Blender's Zoom to mouse position with Auto depth. A zoom toward a fixed point ahead slows to nothing
 * as it comes near it, wherever the things to look at are; this one slows only before what it goes to, and passes on
 * through it. Pure functions; places are in Layout space (layout-scene.mjs).
 */
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const along = (p, d, t) => [p[0] + d[0] * t, p[1] + d[1] * t, p[2] + d[2] * t];

/** What is nearer than this is not drawn (viewport.mjs), so it is not what the pointer is over. */
const DRAWN = .02;
/** A zoom's steps are never smaller than they are this far from what it goes to: closing in, and backing off. */
const CLOSE = .1, OFF = .15;
/** How much faster than the last a zoom's step may be, by how far it zooms (a notch closer: half as fast again; out: a fifth):
 * when the pointer slips off a character close by onto the sky, the view gathers speed rather than leap there. */
const GATHER = {in: 2.7, out: 1.2};
/** A pan's grip is at most this many times as far off as the point the view circles. */
const GRIP = 2;
/** With nothing under the pointer, a zoom flies on as if something were at least this far ahead. */
const AHEAD = .3;
/** The point Layout view circles stays between these far from its eye. */
const NEAREST = .02, FARTHEST = 200;

/** The way from the eye through the screen point `x`, `y` of `frame` (viewport.mjs cameraFrame) in a view `fov` tall. */
export function pointerRay(frame, fov, x, y) {
  const focal = frame.h / (2 * Math.tan(fov / 2)), a = (x - frame.w / 2) / focal, b = (frame.h / 2 - y) / focal, n = Math.hypot(a, b, 1);
  return {from: frame.eye, way: [0, 1, 2].map(i => (frame.right[i] * a + frame.up[i] * b - frame.back[i]) / n)};
}

/** The inverse of an affine matrix (column by column) on a place and on a direction, or null when it is flat. */
function undo(m) {
  const [a, b, c] = [[m[0], m[1], m[2]], [m[4], m[5], m[6]], [m[8], m[9], m[10]]], rows = [cross(b, c), cross(c, a), cross(a, b)], det = dot(a, rows[0]);
  if (!(Math.abs(det) > 1e-30)) return null;
  const turn = v => rows.map(r => dot(r, v) / det);
  return {place: p => turn(sub(p, [m[12], m[13], m[14]])), way: turn, flips: det < 0};
}

/** How far along `ray` the posed mesh `{points, indices, place, parity}` is met on a face turned toward the eye (the others
 * are not drawn: depth-pass.mjs), or Infinity. `place` is the matrix that takes its points into Layout space. */
export function meshDistance(ray, {points, indices, place, parity}) {
  const back = undo(place);
  if (!back || !parity) return Infinity;
  const [ox, oy, oz] = back.place(ray.from), [dx, dy, dz] = back.way(ray.way), facing = back.flips ? -parity : parity;
  let nearest = Infinity;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3, ax = points[a], ay = points[a + 1], az = points[a + 2];
    const ux = points[b] - ax, uy = points[b + 1] - ay, uz = points[b + 2] - az, vx = points[c] - ax, vy = points[c + 1] - ay, vz = points[c + 2] - az;
    const px = dy * vz - dz * vy, py = dz * vx - dx * vz, pz = dx * vy - dy * vx, det = ux * px + uy * py + uz * pz;
    // `det` is against the face's own normal: below 0 the ray leaves by the side it goes round the clock on.
    if (!(det * facing < 0)) continue;
    const sx = ox - ax, sy = oy - ay, sz = oz - az, u = (sx * px + sy * py + sz * pz) / det;
    if (u < 0 || u > 1) continue;
    const qx = sy * uz - sz * uy, qy = sz * ux - sx * uz, qz = sx * uy - sy * ux, v = (dx * qx + dy * qy + dz * qz) / det;
    if (v < 0 || u + v > 1) continue;
    const t = (vx * qx + vy * qy + vz * qz) / det;
    if (t > DRAWN && t < nearest) nearest = t;
  }
  return nearest;
}

/** Where `ray` meets a picture's quad (corners `tl`, `tr`, `bl`): `{distance, u, v}`, `u` and `v` across and down it, or null. */
export function quadPlace(ray, {tl, tr, bl}) {
  const across = sub(tr, tl), down = sub(bl, tl), normal = cross(across, down), slope = dot(normal, ray.way);
  if (Math.abs(slope) < 1e-12) return null;
  const distance = dot(normal, sub(tl, ray.from)) / slope;
  if (!(distance > DRAWN)) return null;
  const at = sub(along(ray.from, ray.way, distance), tl), u = dot(at, across) / dot(across, across), v = dot(at, down) / dot(down, down);
  return u >= 0 && u <= 1 && v >= 0 && v <= 1 ? {distance, u, v} : null;
}

/** The nearest place along `ray` among `meshes` (meshDistance) and `quads` (`{corners, solid(u, v)}`: `solid` tells whether
 * the picture shows anything there), or null when the pointer is over nothing. */
export function surfaceUnder(ray, {meshes = [], quads = []}) {
  let nearest = Infinity;
  for (const mesh of meshes) nearest = Math.min(nearest, meshDistance(ray, mesh));
  for (const {corners, solid} of quads) {
    const met = quadPlace(ray, corners);
    if (met && met.distance < nearest && (!solid || solid(met.u, met.v))) nearest = met.distance;
  }
  return Number.isFinite(nearest) ? along(ray.from, ray.way, nearest) : null;
}

/** How far ahead of the eye of `frame` a pan's grip is: what is under the pointer (`surface`), else the point the view
 * circles, never so near that the pan stands still, nor so far that what the view is at flies off. */
export const gripDepth = (frame, view, surface) => surface ? Math.max(CLOSE, Math.min(view.dist - frame.toCamera(surface)[2], GRIP * Math.max(AHEAD, view.dist))) : Math.max(AHEAD, view.dist);

/**
 * `view` (Layout view's camera) zoomed by `factor` (below 1: closer) along `ray` (pointerRay) toward `surface`, the place
 * under the pointer (surfaceUnder), which stays under it; or on past the point the view circles when there is none. The
 * view then circles a point straight ahead as deep as what it zoomed to, or on the way there while it gathers speed
 * (`GATHER`). Answers `{target, dist}`.
 */
export function zoomed(view, frame, factor, ray, surface) {
  const {back, eye} = frame, least = surface ? (factor < 1 ? CLOSE : OFF) : AHEAD;
  const reach = surface ? Math.hypot(...sub(surface, eye)) : view.dist / Math.max(1e-6, -dot(ray.way, back));
  const most = Math.max(least, view.dist) * Math.exp(Math.abs(Math.log(factor)) * (factor < 1 ? GATHER.in : GATHER.out));
  const next = along(eye, ray.way, Math.min(Math.max(least, reach), surface ? most : Infinity) * (1 - factor));
  let dist = surface ? Math.min(dot(sub(next, surface), back), factor < 1 ? most : most * factor) : view.dist > AHEAD || factor > 1 ? Math.max(Math.min(AHEAD, view.dist), view.dist * factor) : view.dist;
  // Through what it went to: what is ahead now is found again at the next step.
  dist = Math.max(NEAREST, dist);
  if (dist > FARTHEST) return {target: view.target.slice(), dist: view.dist};
  return {target: along(next, back, -dist), dist};
}

/** The box round places as `{centre, size}` (its longest side), or null for none. `points` are three numbers each, taken
 * into Layout space by `place` (a matrix). */
export function boxAround(points, m) {
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 2 < points.length; i += 3) for (let k = 0; k < 3; k++) {
    const v = m[k] * points[i] + m[4 + k] * points[i + 1] + m[8 + k] * points[i + 2] + m[12 + k];
    if (v < low[k]) low[k] = v;
    if (v > high[k]) high[k] = v;
  }
  return low[0] <= high[0] ? {centre: low.map((v, k) => (v + high[k]) / 2), size: Math.max(...high.map((v, k) => v - low[k]))} : null;
}
