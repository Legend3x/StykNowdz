/**
 * The path a camera rides (StykNowdz; docs/camera-motion.md, "Path"), as the interface draws it: the smooth curve through a
 * path clip's points, and a path drawn with the pointer made into a few of them. The engine rides the camera along the
 * same curve (styk_eval::camera_path). Points are `[x, y, z]`: x and y over the stage (y down), z toward the viewer.
 */

/** Steps the curve between two points is drawn in (styk_eval camera_path `STEPS`). */
export const PATH_STEPS = 32;
/** A drawn path keeps the points it strays from by more than this share of its length without them, at most this many. */
const STRAY = .012, DRAWN_POINTS = 24;

const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const away = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** The smooth curve through `points` (a centripetal Catmull-Rom spline) as places one short step apart: PATH_STEPS for each
 * stretch between two of them, and the first. */
export function pathCurve(points) {
  const kept = points.filter((p, i) => !i || away(p, points[i - 1]) > 1e-6), places = kept.slice(0, 1);
  for (let i = 1; i < kept.length; i++) {
    const b = kept[i - 1], c = kept[i], a = kept[i - 2] ?? mix(b, c, -1), d = kept[i + 1] ?? mix(b, c, 2);
    const t1 = Math.sqrt(away(a, b)), t2 = t1 + Math.sqrt(away(b, c)), t3 = t2 + Math.sqrt(away(c, d));
    for (let step = 1; step <= PATH_STEPS; step++) {
      const t = t1 + (t2 - t1) * step / PATH_STEPS;
      const a1 = mix(a, b, t / t1), a2 = mix(b, c, (t - t1) / (t2 - t1)), a3 = mix(c, d, (t - t2) / (t3 - t2));
      places.push(mix(mix(a1, a2, t / t2), mix(a2, a3, (t - t1) / (t3 - t1)), (t - t1) / (t2 - t1)));
    }
  }
  return places;
}

/** How far `p` is from the straight line between `a` and `b`. */
function strays(p, a, b) {
  const d = b.map((v, i) => v - a[i]), length = d.reduce((s, v) => s + v * v, 0);
  const t = length > 0 ? Math.max(0, Math.min(1, d.reduce((s, v, i) => s + v * (p[i] - a[i]), 0) / length)) : 0;
  return away(p, mix(a, b, t));
}

/** A path drawn by hand (`stroke`, the places the pointer went through) as the few points a smooth curve through them
 * follows it by, its ends kept; null when it is no longer than a click's jitter (`least`). */
export function drawnPath(stroke, least = 0) {
  const length = stroke.reduce((sum, p, i) => i ? sum + away(p, stroke[i - 1]) : 0, 0);
  if (stroke.length < 2 || !(length > least)) return null;
  // The hand's shake first: each place the middle of those round it, but near the ends no farther than they are.
  const even = stroke.map((p, i) => {
    const reach = Math.min(3, i, stroke.length - 1 - i), near = stroke.slice(i - reach, i + reach + 1);
    return p.map((_, axis) => near.reduce((s, q) => s + q[axis], 0) / near.length);
  });
  // Then the points it bends at (Ramer-Douglas-Peucker), looser until they are few.
  for (let stray = length * STRAY; ; stray *= 1.5) {
    const keep = new Set([0, even.length - 1]), spans = [[0, even.length - 1]];
    while (spans.length) {
      const [from, to] = spans.pop();
      let most = stray, at = -1;
      for (let i = from + 1; i < to; i++) { const s = strays(even[i], even[from], even[to]); if (s > most) { most = s; at = i; } }
      if (at > 0) { keep.add(at); spans.push([from, at], [at, to]); }
    }
    if (keep.size <= DRAWN_POINTS) return [...keep].sort((a, b) => a - b).map(i => even[i]);
  }
}

/** Where a point of a path is in Layout space (layout-scene.mjs), for a scene camera whose `unit` is that, and back. */
export const pathToLayout = ([x, y, z], unit) => [x / unit, -y / unit, z / unit];
export const pathFromLayout = ([x, y, z], unit) => [x * unit, -y * unit, z * unit].map(v => Math.round(v * 100) / 100 || 0);

/** The axes of a camera looking from `yaw` and `pitch` (radians), `back` toward it, its picture turned by `roll` (none when
 * missing) as a camera's own rotation turns it (viewport.mjs cameraFrame has the same). */
export function viewAxes({yaw, pitch, roll = 0}) {
  const back = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)], right = [Math.cos(yaw), 0, -Math.sin(yaw)];
  const up = [back[1] * right[2] - back[2] * right[1], back[2] * right[0] - back[0] * right[2], back[0] * right[1] - back[1] * right[0]];
  if (!roll) return {right, up, back};
  const [s, c] = [Math.sin(roll), Math.cos(roll)];
  return {right: right.map((v, i) => v * c - up[i] * s), up: up.map((v, i) => v * c + right[i] * s), back};
}

/** The plane a path is drawn and its points dragged on, through the Layout point `at`: level, as a dolly's track lies; seen
 * nearly edge on (from the side), the one facing the view, so a rise and a drop can be drawn there. */
export function pathPlane(view, at) {
  const level = Math.abs(Math.sin(view.pitch)) > .17;
  return {at, normal: level ? [0, 1, 0] : [Math.sin(view.yaw), 0, Math.cos(view.yaw)]};
}

/** Where the ray from Layout view's eye through the pixel `x`, `y` of a `w` × `h` view meets `plane` (pathPlane), in Layout
 * space; null when it does not, or only far off by the horizon. */
export function pointOnPlane(view, w, h, x, y, plane) {
  const {right, up, back} = viewAxes(view);
  const eye = view.target.map((v, i) => v + back[i] * view.dist), focal = h / (2 * Math.tan(view.fov / 2));
  const dir = [0, 1, 2].map(i => right[i] * (x - w / 2) + up[i] * (h / 2 - y) - back[i] * focal);
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const facing = dot(dir, plane.normal);
  if (Math.abs(facing) < 1e-9) return null;
  const t = dot(plane.at.map((v, i) => v - eye[i]), plane.normal) / facing;
  if (!(t > 0) || t * Math.hypot(...dir) > 12 * Math.max(1, view.dist)) return null;
  return eye.map((v, i) => v + dir[i] * t);
}
