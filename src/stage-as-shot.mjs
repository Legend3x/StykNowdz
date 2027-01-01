/**
 * StykNowdz: the stage shows the frame being edited as the scene camera sees it (docs/LAYOUT-VIEW.md, "The stage matches the shot").
 *
 * Every figure is drawn, and the interface is sent its joints, outlines and bounds (`editor.geometry`), where the camera shows them: what
 * the canvas draws and picks needs nothing more. What an edit gives the engine is a place of the figure's own, before the camera moved it.
 * A group of the geometry says how it was placed (`placed`, none when it is where it stands): `at` maps the figure's own points to where
 * they show, `ground` those of the plane it stands on, which it is moved over. Both are projective maps, nine numbers row by row
 * (`styk_eval::parallax::Parallax::placement` and `ground`).
 */

function through(m, p) {
  const w = m[6] * p.x + m[7] * p.y + m[8];
  return {x: (m[0] * p.x + m[1] * p.y + m[2]) / w, y: (m[3] * p.x + m[4] * p.y + m[5]) / w, w};
}

/** The point `m` shows at `p`; null past the horizon of a plane. */
function back(m, p) {
  const [a, b, c, d, e, f, g, h, i] = m;
  const x = (e * i - f * h) * p.x + (c * h - b * i) * p.y + (b * f - c * e), y = (f * g - d * i) * p.x + (a * i - c * g) * p.y + (c * d - a * f),
    w = (d * h - e * g) * p.x + (b * g - a * h) * p.y + (a * e - b * d), own = {x: x / w, y: y / w};
  return Number.isFinite(own.x) && Number.isFinite(own.y) && through(m, own).w > 1e-9 ? own : null;
}

/** How a unit step right and down from the own point `p` shows: `[ux, uy, vx, vy]`. */
function steps(m, p) {
  const {x, y, w} = through(m, p);
  return [(m[0] - x * m[6]) / w, (m[3] - y * m[6]) / w, (m[1] - x * m[7]) / w, (m[4] - y * m[7]) / w];
}

/** Where the own point `p` of the figure of `group` shows on the stage. */
export function shownPoint(group, p) {
  if (!group?.placed) return p;
  const {x, y} = through(group.placed.at, p);
  return {x, y};
}

/** The figure's own point that shows at `p` on the stage (`fallback` for one past the horizon of its plane). */
export function ownPoint(group, p, fallback = p) {
  return group?.placed ? back(group.placed.at, p) ?? fallback : p;
}

/** How much bigger the figure shows than it is (on a plane seen at an angle, about its root). */
export function shownScale(group) {
  if (!group?.placed) return 1;
  const {at} = group.placed;
  if (!at[6] && !at[7]) return at[0];
  const [ux, uy, vx, vy] = steps(at, back(at, group.root) ?? {x: 0, y: 0});
  return Math.sqrt(Math.abs(ux * vy - uy * vx)) || 1;
}

/** A plane seen this nearly edge-on (the area of a square on it over the square of its longer side) is not moved over: the figure goes along the view. */
const EDGE_ON = .08;

/**
 * How far the figure of `group` moves on its layer for the pointer to take it from `from` to `to` on the stage. It slides over the plane it
 * stands on, so it stays under the pointer as the camera sees it; where that plane is seen edge-on it moves as far as it shows to.
 */
export function ownMove(group, from, to) {
  const plain = {x: to.x - from.x, y: to.y - from.y};
  if (!group?.placed) return plain;
  const {ground} = group.placed, start = back(ground, from), end = back(ground, to);
  if (start && end) {
    const [ux, uy, vx, vy] = steps(ground, start);
    if (Math.abs(ux * vy - uy * vx) > EDGE_ON * Math.max(ux * ux + uy * uy, vx * vx + vy * vy)) return {x: end.x - start.x, y: end.y - start.y};
  }
  const scale = shownScale(group);
  return {x: plain.x / scale, y: plain.y / scale};
}

/** The group of the figure `uid` in `geometry` (`editor.geometry`). */
export const groupOf = (geometry, uid) => [...geometry.objects?.values() ?? []].find(group => group?.obj.unique_id === uid) ?? null;

/** How the points of the trail of `target` show on screen, as an affine map `[a, b, c, d, e, f]`: where its figure's do now (on a plane
 * seen at an angle, as they do about the figure). The camera's own trail is where the camera goes. */
export function trailProjection(editor, target, project) {
  const o = project({x: 0, y: 0}), ex = project({x: 1, y: 0}), ey = project({x: 0, y: 1});
  const view = [ex.x - o.x, ex.y - o.y, ey.x - o.x, ey.y - o.y, o.x, o.y], group = target.uid === undefined ? null : groupOf(editor.geometry, target.uid);
  if (!group?.placed) return view;
  const own = ownPoint(group, group.root), shown = group.root, [ux, uy, vx, vy] = steps(group.placed.at, own), [a, b, c, d, e, f] = view;
  const x = shown.x - ux * own.x - vx * own.y, y = shown.y - uy * own.x - vy * own.y;
  return [a * ux + c * uy, b * ux + d * uy, a * vx + c * vy, b * vx + d * vy, a * x + c * y + e, b * x + d * y + f];
}
