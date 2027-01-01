/**
 * StykNowdz: the motion paths of 3D figures (docs/MOTION-PATHS.md, "3D figures"). The engine says where a joint is in the scene at each
 * tick (`space` of a trail's points, trails.rs); here that is put where Layout view has the figure (layout-scene.mjs) and seen through a
 * camera: the scene camera on the stage, its own in Layout view. A point that is dragged goes along the plane that faces that camera.
 * Pure functions.
 */
import {viewAxes} from './camera-path.mjs';
import {placeCamera, layerStand, figureStand, standingPoint, turnVector} from './layout/layout-scene.mjs';
import {placement} from './layout/layout-transform.mjs';

const DEGREE = Math.PI / 180;
/** Nearer the camera than this (Layout units) a point is not shown. */
const BEFORE_EYE = 1e-3;
/** A layer seen this nearly edge-on is not slid over. */
const EDGE_ON = .08;
/** A layer's plane as it is without a camera: the stage's. */
const ON_STAGE = Object.freeze({distance: 1, reference: [0, 0], sky: false});

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const along = (p, v, k) => [p[0] + v[0] * k, p[1] + v[1] * k, p[2] + v[2] * k];

/** The frame camera record of the numbers the engine sends for the camera 3D figures are seen through on the stage (trails.rs). */
export function cameraOf(row) {
  if (!row) return null;
  const [x, y, scale, angle_rad, _stykDolly, _stykLens, _stykSwing, _stykTilt, _stykFocus] = row;
  return {x, y, scale, angle_rad, _stykDolly, _stykLens, _stykSwing, _stykTilt, ...(_stykFocus ? {_stykFocus} : {})};
}

/**
 * A scene to put points in: `cam` the camera it is placed by (sceneCamera), `canvas` `[width, height]`. `place(point, parallax)` is where a
 * trail's point is in Layout space, its figure's layer with `parallax`. `flat`: the stage while it does not show the shot. Layers stand on it
 * whatever their Distance, and a camera that is swung turns each figure where it stands (`turn`) instead of going round them all.
 */
export function pathScene(camera, canvas, {flat = false} = {}) {
  const turn = flat && (camera.swing || camera.tilt) ? [camera.swing, camera.tilt] : null, cam = flat ? {...camera, swing: 0, tilt: 0, focus: 0} : camera;
  const turned = from => turn ? turnVector(turn, from) : from;
  const stands = new Map();
  const standOf = (parallax, depth) => {
    const key = flat ? 0 : depth;
    let byDepth = stands.get(flat ? null : parallax ?? null);
    if (!byDepth) stands.set(flat ? null : parallax ?? null, byDepth = new Map());
    let stand = byDepth.get(key);
    if (!stand) byDepth.set(key, stand = figureStand(flat ? {...ON_STAGE, anchor: cam.centre} : layerStand(parallax, cam, canvas), key, cam, canvas));
    return stand;
  };
  return {cam, canvas, turn, turned, standOf,
    place: ({space}, parallax) => standingPoint(standOf(parallax, space.depth), space.root, turned(space.from), cam)};
}

/** The scene camera as the editing stage shows its shot (styk-edit as_shot.rs): what its frame holds is where the frame stands on the stage.
 * `project(p)` is the stage point of a Layout-space one, null behind it; `ray(point)` the way from its eye through a stage point; `view` the
 * angle a 3D figure is seen from, in degrees, as `poseJoint` takes it. */
export function stageEye({cam, canvas}) {
  const {eye, right, up, back, yaw, pitch} = placeCamera(cam, canvas), [s, c] = [Math.sin(cam.angle), Math.cos(cam.angle)];
  // Its frame narrows with its Dolly, so what stands on the stage stays where it is.
  const reach = cam.unit / cam.push;
  return {eye, right, up, back, view: [yaw / DEGREE, pitch / DEGREE],
    project(p) {
      const d = sub(p, eye), ahead = -dot(d, back);
      if (!(ahead > BEFORE_EYE)) return null;
      const a = reach * dot(d, right) / ahead, b = -reach * dot(d, up) / ahead;
      return {x: cam.centre[0] + a * c - b * s, y: cam.centre[1] + a * s + b * c};
    },
    ray({x, y}) {
      const [dx, dy] = [x - cam.centre[0], y - cam.centre[1]], a = (dx * c + dy * s) / reach, b = (dy * c - dx * s) / reach;
      return [0, 1, 2].map(i => right[i] * a - up[i] * b - back[i]);
    }};
}

/** Layout view's own camera as `stageEye` gives the scene's: its points are pixels of a `w` × `h` view (`frame` its cameraFrame). */
export function layoutEye(view, frame, w, h) {
  const {right, up, back} = viewAxes(view), eye = view.target.map((v, i) => v + back[i] * view.dist), focal = h / (2 * Math.tan(view.fov / 2));
  return {eye, right, up, back, view: [view.yaw / DEGREE, view.pitch / DEGREE],
    project(p) { const at = frame.project(p); return at.ok ? {x: at.x, y: at.y} : null; },
    ray: ({x, y}) => [0, 1, 2].map(i => right[i] * (x - w / 2) / focal - up[i] * (y - h / 2) / focal - back[i])};
}

/** Where the ray from `eye` through its point `at` meets the plane through `through` facing `normal`; null when it does not. */
export function meet({eye, ray}, at, through, normal) {
  const way = ray(at), slope = dot(way, normal), k = dot(sub(through, eye), normal) / slope;
  return Math.abs(slope) > 1e-9 && k > 0 ? along(eye, way, k) : null;
}

/**
 * A drag of a trail's point of a 3D figure begun at `start` (a point of `eye`). `sample` is the point (`space`), `parallax` its figure's
 * layer's, `scene` and `eye` as above. `move(to, {lock})` is what `updateMotionPathEdit` takes for the pointer at `to`, `[point, options]`, or
 * null where it points at nothing; `lock` keeps it to the way it goes most, across or up. A joint goes along the plane that faces the eye.
 * The figure's origin (`origin`) slides over its layer (`slides`, the stage), or goes where the pointer does, nearer and farther too, as G moves
 * a figure in Layout view.
 */
export function pullPath({sample: {space}, origin = false, parallax, scene, eye, start, slides = false}) {
  const {cam} = scene, stand = scene.standOf(parallax, space.depth), k = cam.unit / stand.distance;
  const from = scene.turned(space.from), at = standingPoint(stand, space.root, from, cam), onLayer = origin && slides && Math.abs(eye.back[2]) > EDGE_ON;
  const normal = onLayer ? [0, 0, 1] : eye.back, [across, upward] = onLayer ? [[1, 0, 0], [0, 1, 0]] : [eye.right, eye.up];
  const grab = meet(eye, start, at, normal);
  return {move(to, {lock = false} = {}) {
    const hit = grab && meet(eye, to, at, normal);
    if (!hit) return null;
    let by = sub(hit, grab);
    if (lock) {
      const [a, b] = [dot(by, across), dot(by, upward)];
      by = Math.abs(a) >= Math.abs(b) ? along([0, 0, 0], across, a) : along([0, 0, 0], upward, b);
    }
    if (!origin) {
      // As the figure is seen: turned already when the camera turns it where it stands.
      const view = scene.turn ?? eye.view, seen = p => { const [x, y] = scene.turn ? p : turnVector(view, p); return {x: space.root[0] + x, y: space.root[1] + y}; };
      return [seen([from[0] + by[0] * k, from[1] - by[1] * k, from[2] + by[2] * k]), {view, anchor: seen(from)}];
    }
    const {dx, dy, factor, depth, distance} = placement({kind: 'move', value: slides ? [by[0], by[1], 0] : by}, {...stand, root: space.root, at: standingPoint(stand, space.root, [0, 0, 0], cam)}, cam);
    return [{x: space.root[0] + dx, y: space.root[1] + dy}, distance === stand.distance ? {} : {depth: depth - space.depth, factor}];
  }};
}
