/**
 * Placing 3D figures in Layout view (StykNowdz; docs/LAYOUT-VIEW.md, "Placing 3D figures"): Blender's G, R and S on a
 * figure, followed by X, Y or Z to keep to one axis, as the transform modes of Blender's 3D viewport are
 * (transform_mode_translate.cc, _rotate.cc, _resize.cc). Pure functions: the move, turn or resize a pointer gives, the
 * figure as it shows meanwhile, and the values the document then takes. layout-session.mjs makes the edit.
 *
 * Axes are Blender's: X to the right, Y away from the camera at rest (into the scene: nearer and farther), Z up. Layout
 * space (layout-scene.mjs) is x right, y up and z toward the camera, so Blender's Y is Layout's -z.
 *
 * A figure stands on its layer's card, or as far in front of or behind it as its depth says (`_stykDepth`, in Distance).
 * Moving it nearer or farther keeps where it is and how big it is in the scene, as Blender's would: its place on the stage
 * and its size are worked out again for its new Distance, so the scene camera sees it come nearer and grow.
 */
import {NEAREST} from '../layer-distance.mjs';

/** The axes a transform keeps to, in Layout space. */
export const AXES = Object.freeze({x: [1, 0, 0], y: [0, 0, -1], z: [0, 1, 0]});
/** The most an object's depth from its layer may be, either way (styk_eval::parallax::DEPTH_LIMIT). */
export const DEPTH_LIMIT = 16;
/** Turning with the pointer moving across (when the axis lies across the view): radians a pixel. Shift: a tenth. */
const TURN_PER_PIXEL = .01;
/** With Ctrl: turns go in 5° steps and sizes in tenths, as Blender's increment snapping. */
const TURN_SNAP = 5 * Math.PI / 180, SCALE_SNAP = .1;

const add = (a, b) => a.map((v, i) => v + b[i]);
const sub = (a, b) => a.map((v, i) => v - b[i]);
const scaled = (a, k) => a.map(v => v * k);
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));

/** `p` turned `angle` radians about the line through `pivot` along the unit `axis` (right-handed, Rodrigues). */
export function turnAbout(p, pivot, axis, angle) {
  const v = sub(p, pivot), c = Math.cos(angle), s = Math.sin(angle), k = dot(axis, v) * (1 - c), w = cross(axis, v);
  return [0, 1, 2].map(i => pivot[i] + v[i] * c + w[i] * s + axis[i] * k);
}

/**
 * A transform begun on a figure: `kind` 'move', 'rotate' or 'scale'; `figure` as layoutScene places it; `pivot` what it
 * turns and sizes about (its root, or the root of its 3D bones); `start` where the pointer was ([x, y] on Layout view's
 * canvas).
 */
export function beginTransform({kind, figure, pivot = figure.at, start}) {
  return {kind, uid: figure.uid, figure, pivot, start, axis: null, last: start, sweep: 0, value: kind === 'scale' ? 1 : kind === 'rotate' ? 0 : [0, 0, 0]};
}

/** Keeps the transform to Blender's axis `name` ('x', 'y' or 'z'), or frees it again when it is pressed a second time. */
export function toggleAxis(transform, name) {
  if (transform.kind === 'scale' || !AXES[name]) return transform;
  return {...transform, axis: transform.axis === name ? null : name};
}

/**
 * The transform for the pointer at `point`, seen through `frame` (cameraFrame): a move is a Layout-space vector, a turn
 * an angle about its axis (Z when none is chosen), a resize a factor. `precise` (Shift) goes a tenth as far; `snap`
 * (Ctrl) goes in steps.
 */
export function updateTransform(transform, point, frame, {precise = false, snap = false} = {}) {
  const {kind, pivot, start} = transform, gain = precise ? .1 : 1;
  const centre = frame.project(pivot);
  if (kind === 'move') {
    const units = frame.unitsPerPixel(pivot), dx = (point[0] - start[0]) * gain, dy = (point[1] - start[1]) * gain;
    if (!transform.axis) return {...transform, last: point, value: add(scaled(frame.right, dx * units), scaled(frame.up, -dy * units))};
    // Along one axis: as far as the pointer goes along the axis as it shows on screen; an axis seen end on (Y from the
    // front: nearer and farther) goes along it with the pointer going up, and back with it going down.
    const axis = AXES[transform.axis], tip = frame.project(add(pivot, axis));
    const along = centre.ok && tip.ok ? [tip.x - centre.x, tip.y - centre.y] : [0, 0], length = Math.hypot(...along);
    const t = length * units > .15 ? (dx * along[0] + dy * along[1]) / (length * length) : -dy * units;
    return {...transform, last: point, value: scaled(axis, t)};
  }
  if (kind === 'scale') {
    const from = Math.hypot(start[0] - centre.x, start[1] - centre.y), to = Math.hypot(point[0] - centre.x, point[1] - centre.y);
    let k = from > 4 ? 1 + (to / from - 1) * gain : 1;
    if (snap) k = Math.round(k / SCALE_SNAP) * SCALE_SNAP;
    return {...transform, last: point, value: Math.max(.01, k)};
  }
  // A turn follows the pointer round the pivot, as the figure is seen turning: counterclockwise on screen is a turn
  // toward the eye about an axis that points at it. An axis lying across the view turns with the pointer going across.
  const axis = AXES[transform.axis ?? 'z'], facing = dot(axis, frame.toEye(pivot));
  let sweep = transform.sweep;
  if (Math.abs(facing) > .25 && centre.ok) {
    const angle = p => Math.atan2(-(p[1] - centre.y), p[0] - centre.x);
    sweep += wrap(angle(point) - angle(transform.last)) * Math.sign(facing);
  } else {
    sweep += (point[0] - transform.last[0]) * TURN_PER_PIXEL;
  }
  let value = transform.value + (sweep - transform.sweep) * gain;
  const shown = snap ? Math.round(value / TURN_SNAP) * TURN_SNAP : value;
  return {...transform, last: point, sweep, value, shown};
}

/** The angle a turn shows (stepped with Ctrl). */
export const turnAngle = transform => transform.shown ?? transform.value;

/** A Layout-space point of the transformed figure as it shows meanwhile: moved, turned about the pivot, or sized about it. */
export function previewPoint(transform, p) {
  if (transform.kind === 'move') return add(p, transform.value);
  if (transform.kind === 'scale') return add(transform.pivot, scaled(sub(p, transform.pivot), transform.value));
  return turnAbout(p, transform.pivot, AXES[transform.axis ?? 'z'], turnAngle(transform));
}

/** Whether the transform changes nothing (it ended where it began). */
export function unchanged(transform) {
  if (transform.kind === 'move') return transform.value.every(v => Math.abs(v) < 1e-9);
  if (transform.kind === 'scale') return Math.abs(transform.value - 1) < 1e-6;
  return Math.abs(turnAngle(transform)) < 1e-6;
}

/**
 * What a move or resize makes of the figure on the stage (`figure` as layoutScene places it, with its `depth`, its
 * layer's `layerDistance` and `base`, the point its layer's view at rest is centred on with no camera travel; `cam` the
 * scene camera, sceneCamera): `{dx, dy}` to move its root by, `factor` to size it by, and `depth`, its new depth from its
 * layer. A move nearer or farther keeps its place and size in the scene (its Distance, root and size change together);
 * a move along its layer moves its root; a resize sizes it about its root. The sky's figures stay on the sky.
 */
export function placement(transform, figure, cam) {
  const move = transform.kind === 'move' ? transform.value : [0, 0, 0], size = transform.kind === 'scale' ? transform.value : 1;
  const d = figure.distance, layer = figure.layerDistance ?? d;
  const nearest = Math.max(NEAREST, layer - DEPTH_LIMIT), farthest = layer + DEPTH_LIMIT;
  const next = figure.sky ? d : Math.min(farthest, Math.max(nearest, d - move[2]));
  const world = add(figure.at, move), base = figure.base ?? figure.anchor;
  // Its layer's view at rest at the new Distance (layout-scene.mjs anchorOf), and the stage point that stands there.
  const anchor = [0, 1].map(i => base[i] + (cam.centre[i] - base[i]) / next);
  const root = [anchor[0] + (world[0] * cam.unit - cam.centre[0]) / next, anchor[1] + (-world[1] * cam.unit - cam.centre[1]) / next];
  return {dx: root[0] - figure.root[0], dy: root[1] - figure.root[1], factor: size * d / next, depth: (figure.depth ?? 0) + next - d, distance: next};
}

/**
 * The pose of a figure's root 3D bone turned `angle` radians about Layout-space `axis`, as a whole-figure turn sets it
 * (`setSpatialPose(pose, {wholeFigure: true})`): from its pose now (`pose`, `{bend, turn, pitch}`), its rotation in the
 * figure (`q`, its spatial frame's, and `local`, spatialQuaternion of `pose`) and `toFigure`, which takes a vector the
 * stage shows (x right, y down, z toward the viewer) into figure space (figureScreen's `back`). The turn is made in the
 * bone's parent's space from where two vectors across the axis go, so it reads the same whichever way the figure is
 * flipped, and in steps no larger than a quarter turn. `math` is rig-spatial.mjs's.
 */
export function turnedPose({axis, angle, pose, q, local, toFigure, math}) {
  const {quatMultiply, quatRotate, betweenVectors, quaternionPose} = math;
  const parent = quatMultiply(q, [-local[0], -local[1], -local[2], local[3]]), unparent = [-parent[0], -parent[1], -parent[2], parent[3]];
  // A Layout-space vector as the stage shows it (y down), then in the bone's parent's space.
  const inParent = v => quatRotate(unparent, toFigure([v[0], -v[1], v[2]]));
  const across = Math.abs(axis[1]) < .9 ? cross(axis, [0, 1, 0]) : cross(axis, [1, 0, 0]);
  const n = Math.hypot(...across), from = scaled(across, 1 / n);
  const steps = Math.max(1, Math.ceil(Math.abs(angle) / (Math.PI / 2)));
  let turned = local, previous = pose;
  for (let i = 1; i <= steps; i++) {
    const a = inParent(turnAbout(from, [0, 0, 0], axis, angle * (i - 1) / steps)), b = inParent(turnAbout(from, [0, 0, 0], axis, angle * i / steps));
    turned = quatMultiply(betweenVectors(a, b), turned);
    previous = quaternionPose(turned, previous);
  }
  return previous;
}
