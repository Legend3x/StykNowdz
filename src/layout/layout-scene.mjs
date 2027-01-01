/**
 * Layout view's scene (StykNowdz; docs/LAYOUT-VIEW.md): the camera, the layers and the 3D figures placed in 3D, as the
 * stage's camera sees them. Pure functions: what to draw and where, never an edit.
 *
 * Space: x right and y up (the stage's y turned over), z toward the camera at rest, in units of the camera's distance
 * from the stage at rest (the stage's distance for its lens, `stageDistance`, in its Zoom), so the stage is the plane
 * z = 0 and the camera at rest is 1 in front of it. A layer at Distance `d` (its parallax response `1 / d`,
 * layer-distance.mjs) is the plane z = 1 - d. Its card is its artwork, scaled by `d` about the point that keeps it where
 * the camera sees it: the stage's camera then sees every card exactly as the stage draws it (styk_eval::parallax). The
 * sky (response 0) is infinitely far: its card stands at SKY_DISTANCE, centred on the camera.
 *
 * The camera circles the centre of its view on the stage by its Swing and Tilt, as the 3D Nowdz viewport's camera
 * circles its target by yaw and pitch (src/modeler/viewport.mjs cameraFrame), and stands `1 / push` from it (Dolly).
 */
import {stageDistance, pushOf, DEFAULT_LENS, SWING_LIMIT, TILT_LIMIT, PUSH_MAX} from '../pivot/background.mjs';
import {viewAxes} from '../camera-path.mjs';
import {distanceOf, responseOf, NEAREST, FARTHEST} from '../layer-distance.mjs';

/** Where the sky's card stands (Distance), beyond the farthest a layer's slider reaches. */
export const SKY_DISTANCE = FARTHEST * 1.25;
/** A card shows this much more than the camera sees of its layer at rest, so a camera move stays on it. */
export const CARD_MARGIN = 1.5;
/** The most pixels a card's or a figure's picture has on its longer side. */
export const PICTURE_PIXELS = 1024;
/** A 3D figure's picture reaches this much beyond the farthest point of its model from its root, for poses that stretch. */
export const FIGURE_MARGIN = 1.3;

const DEGREE = Math.PI / 180;
const num = (value, fallback) => Number.isFinite(Number(value)) && value !== null && value !== undefined ? Number(value) : fallback;

/** The scene camera of a frame (its record, or null for none) on a `canvas` (`[width, height]`): what Layout view
 * places it by. A missing camera is the default one: centred, Zoom 1, no Dolly, Swing or Tilt. */
export function sceneCamera(camera, canvas) {
  const c = camera ?? {};
  const lens = num(c._stykLens, DEFAULT_LENS), scale = num(c.scale, 1), dolly = num(c._stykDolly, 0);
  const push = pushOf(dolly, lens, canvas);
  return {
    // The world point at the centre of its view, and the world units it stands from the stage at rest.
    centre: [canvas[0] / 2 + num(c.x, 0), canvas[1] / 2 + num(c.y, 0)],
    unit: stageDistance(lens, canvas) * scale,
    scale, lens, push, dolly,
    angle: num(c.angle_rad, 0),
    swing: num(c._stykSwing, 0), tilt: num(c._stykTilt, 0),
    // A follow in 3D: how far toward the viewer the point it circles stands, in world units (styk_eval Camera::focus).
    focus: num(c._stykFocus, 0),
  };
}

/** The world point `[x, y]` of artwork on a layer at distance `d` whose camera-at-rest view is centred on `anchor`, in
 * Layout space (see the module comment), for a camera `cam` (sceneCamera). */
function place([x, y], d, anchor, cam) {
  const [cx, cy] = cam.centre, u = cam.unit;
  return [(cx + d * (x - anchor[0])) / u, -(cy + d * (y - anchor[1])) / u, 1 - d];
}

/** Where a layer's artwork is in the camera's view at rest (the world point it shows at the centre of the view), for a
 * layer with parallax `response` and `reference` (the camera position at which it sits where it was drawn): the stage
 * (1) under the camera, the sky (0) where it was drawn, others between (styk_eval::parallax::resolve). */
function anchorOf(response, reference, cam, canvas) {
  const base = [canvas[0] / 2 + reference[0], canvas[1] / 2 + reference[1]];
  return [base[0] + response * (cam.centre[0] - base[0]), base[1] + response * (cam.centre[1] - base[1])];
}

/** Where a figure with a depth of its own (`_stykDepth`) stands: as a card at its own Distance would, from its layer's reference
 * (styk_eval::parallax::deepened); the sky's stay on the sky. `card` is its layer's, as layoutScene has it, or `layerStand`'s. */
export function figureStand(card, depth, cam, canvas) {
  const distance = card.sky || !depth ? card.distance : Math.max(NEAREST, card.distance + depth);
  return {distance, layerDistance: card.distance, depth, sky: card.sky, base: [canvas[0] / 2 + card.reference[0], canvas[1] / 2 + card.reference[1]],
    anchor: distance === card.distance ? card.anchor : anchorOf(1 / distance, card.reference, cam, canvas)};
}

/** How a layer with this `parallax` stands (`_styk.layers.byId[id].parallax`): its Distance, the camera position it was drawn at and what
 * the camera at rest sees at its centre. */
export function layerStand(parallax, cam, canvas) {
  const response = parallax?.enabled ? num(parallax.x, 1) : 1;
  const reference = parallax?.enabled ? [num(parallax.reference?.x, 0), num(parallax.reference?.y, 0)] : [0, 0];
  const distance = layerDistance(parallax);
  return {distance, reference, anchor: anchorOf(response, reference, cam, canvas), sky: distance === SKY_DISTANCE && response === 0};
}

/** A point of a 3D figure in Layout space: `from` its root at `root` (right, down and toward the viewer, in the stage's units), the figure
 * standing as `stand` says (figureStand). */
export function standingPoint(stand, root, from, cam) {
  const at = place(root, stand.distance, stand.anchor, cam), k = stand.distance / cam.unit;
  return [at[0] + from[0] * k, at[1] - from[1] * k, at[2] + from[2] * k];
}

/** The Distance a layer stands at in Layout view (`parallax` its `_styk.layers.byId[id].parallax`): 1 without parallax
 * (it moves with the stage), SKY_DISTANCE for the sky. */
export function layerDistance(parallax) {
  if (!parallax?.enabled) return 1;
  const d = distanceOf(num(parallax.x, 1));
  return d === Infinity ? SKY_DISTANCE : d;
}

/** Which way a camera with these axes looks, as a view has it (viewAxes): `{yaw, pitch, roll}`, the yaw the one nearest `about`. */
function aimOf({right, up, back}, about) {
  const flat = Math.hypot(back[0], back[2]), pitch = Math.atan2(back[1], flat);
  // Looking straight down or up, its yaw is the one it is asked near, and the rest is roll.
  const yaw = flat < 1e-9 ? about : about + Math.atan2(Math.sin(Math.atan2(back[0], back[2]) - about), Math.cos(Math.atan2(back[0], back[2]) - about));
  const level = viewAxes({yaw, pitch}), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  return {yaw, pitch, roll: Math.atan2(-dot(right, level.up), dot(right, level.right))};
}

/** The camera as the Layout view draws it: where it looks (`target`, the centre of its view on the stage), how far it
 * stands (`dist`), which way it looks (`yaw`, `pitch`, `roll`), its own axes, its eye, and the corners of what it sees on
 * the stage (top left, top right, bottom right, bottom left). Its Swing and Tilt go round the stage along its own axes, so
 * turned by its rotation they lean with it (styk_eval::parallax::Swing). */
export function placeCamera(cam, canvas) {
  // A follow in 3D circles a point off the stage, standing as far from the stage as one circling the stage below it.
  const focus = (cam.focus ?? 0) / cam.unit;
  const target = [cam.centre[0] / cam.unit, -cam.centre[1] / cam.unit, focus];
  // Looking at a point on the stage it is held to its Dolly's limits; at one off it, it stands anywhere (styk_eval doc.rs
  // `Camera::stands`).
  const dist = focus ? 1 - cam.dolly * cam.scale / cam.unit - focus : 1 / cam.push;
  let aim = {yaw: cam.swing * DEGREE, pitch: cam.tilt * DEGREE, roll: 0}, axes = viewAxes(aim);
  if (cam.angle) {
    // Its rotation turns it, and the way it swings, about the line straight out of the stage (y goes down in the world).
    const [s, c] = [Math.sin(cam.angle), Math.cos(cam.angle)], turn = ([x, y, z]) => [x * c + y * s, y * c - x * s, z];
    axes = {right: turn(axes.right), up: turn(axes.up), back: turn(axes.back)};
    aim = aimOf(axes, aim.yaw);
  }
  const {right, up, back} = axes, eye = target.map((v, i) => v + back[i] * dist);
  // What it sees on the stage: the canvas in its Zoom, narrowed by its Dolly, along its own axes.
  // (Circling a point off the stage, the frame is drawn where that point is, as much smaller as it is nearer.)
  const near = dist * cam.push;
  const [w, h] = [canvas[0] * cam.scale / cam.push / cam.unit / 2 * near, canvas[1] * cam.scale / cam.push / cam.unit / 2 * near];
  const corner = (x, y) => target.map((v, i) => v + right[i] * x - up[i] * y);
  return {target, dist, ...aim, back, right, up, eye, corners: [corner(-w, -h), corner(w, -h), corner(w, h), corner(-w, h)]};
}

/**
 * The scene Layout view draws, from what the interface reads of the document at the playhead:
 * - `canvas`: `[width, height]`; `camera`: the frame's camera record or null;
 * - `layers`: `{id, name, visible, locked, parallax}` of the layers back to front (editor.getLayers(), kind 'layer'), with
 *   `bare` for one with no flat artwork on it, only 3D figures: its card would be an empty frame, so it is not drawn;
 * - `figures`: the 3D figures `{uid, layer, root: [x, y], reach, depth}` (reach: the farthest its model goes from its root;
 *   depth: how much farther than its layer it stands, `_stykDepth`).
 * Hidden layers, and their figures, are left out. Each card has the world rectangle its picture shows (`region`) and its
 * corners in Layout space (`tl`, `tr`, `bl`); each figure the world square its picture shows, its root's place and its
 * layer's Distance and anchor (what layout-meshes.mjs placePoints places its mesh by).
 */
export function layoutScene({canvas, camera, layers, figures = []}) {
  const cam = sceneCamera(camera, canvas);
  const shown = layers.filter(layer => layer.visible !== false);
  const cards = shown.map((layer, order) => {
    const {distance, reference, anchor, sky} = layerStand(layer.parallax, cam, canvas);
    // The camera's view at rest of the layer: the canvas in the camera's Zoom, turned by its rotation, with a margin.
    const [s, c] = [Math.abs(Math.sin(cam.angle)), Math.abs(Math.cos(cam.angle))];
    const [vw, vh] = [canvas[0] * c + canvas[1] * s, canvas[0] * s + canvas[1] * c].map(v => v * cam.scale * CARD_MARGIN);
    const region = {x: anchor[0] - vw / 2, y: anchor[1] - vh / 2, width: vw, height: vh};
    const at = (x, y) => place([x, y], distance, anchor, cam);
    return {id: layer.id, name: layer.name ?? layer.id, order, locked: Boolean(layer.locked), bare: Boolean(layer.bare), distance, sky,
      anchor, reference, region, tl: at(region.x, region.y), tr: at(region.x + vw, region.y), bl: at(region.x, region.y + vh), br: at(region.x + vw, region.y + vh)};
  });
  const byId = new Map(cards.map(card => [card.id, card]));
  const people = figures.filter(f => byId.has(f.layer) && f.reach > 0).map(f => {
    const card = byId.get(f.layer), reach = f.reach * FIGURE_MARGIN, depth = Number.isFinite(f.depth) ? f.depth : 0;
    const stand = figureStand(card, depth, cam, canvas), {distance, anchor} = stand;
    return {uid: f.uid, layer: f.layer, ...stand, root: f.root, at: place(f.root, distance, anchor, cam),
      // Half its picture's side in Layout space, as a card at its Distance scales it.
      half: reach * distance / cam.unit, region: {x: f.root[0] - reach, y: f.root[1] - reach, width: 2 * reach, height: 2 * reach}};
  });
  return {cam, camera: placeCamera(cam, canvas), cards, figures: people};
}

/** The pixels a picture of `region` gets: no more than PICTURE_PIXELS on its longer side, and no more than its world
 * size; `scale` takes world units to them. */
export function pictureSize(region, limit = PICTURE_PIXELS) {
  const scale = Math.min(1, limit / Math.max(region.width, region.height, 1e-9));
  return {scale, width: Math.max(1, Math.round(region.width * scale)), height: Math.max(1, Math.round(region.height * scale))};
}

/** The Distance a card dragged to Layout depth `z` stands at, as the layer would store it (its response, rounded as a
 * typed Distance is, never nearer than NEAREST). Past SKY_DISTANCE it stays at SKY_DISTANCE: the sky is a choice made
 * in the Distance panel. */
export function distanceAtDepth(z) {
  const distance = Math.min(SKY_DISTANCE, Math.max(NEAREST, 1 - z));
  return distanceOf(responseOf(distance));
}

/** How fast a drag swings the camera in Layout view (degrees a pixel), and dollies it (a pixel up pushes in by e^(1/DOLLY_PIXELS)). */
export const SWING_PER_PIXEL = .25, DOLLY_PIXELS = 240;

/** The camera values a drag of the camera in Layout view gives, from the camera `start` (sceneCamera) when the drag began,
 * moved `dx`, `dy` pixels: swung round the stage (right and up), or with `dolly` moved toward it (up) or away (down).
 * Held to the camera panel's limits; only what the drag changes, rounded as typed values are: what `setCameraValues`
 * stores. */
export function cameraDrag(start, dx, dy, dolly, canvas, {swingLimit = SWING_LIMIT, tiltLimit = TILT_LIMIT, pushLimit = PUSH_MAX} = {}) {
  const round = v => Math.round(v * 100) / 100, clamp = (v, limit) => Math.max(-limit, Math.min(limit, v));
  if (!dolly) return {_stykSwing: round(clamp(start.swing + dx * SWING_PER_PIXEL, swingLimit)), _stykTilt: round(clamp(start.tilt - dy * SWING_PER_PIXEL, tiltLimit))};
  const stage = stageDistance(start.lens, canvas);
  // A camera looking at a point off the stage moves toward that point.
  if (start.focus) return {_stykDolly: round(stage * (1 - start.focus / start.unit - placeCamera(start, canvas).dist * Math.exp(dy / DOLLY_PIXELS)))};
  const push = Math.max(1 / pushLimit, Math.min(pushLimit, start.push * Math.exp(-dy / DOLLY_PIXELS)));
  return {_stykDolly: round(stage - stage / push)};
}

/** A vector of a 3D figure (x right, y down, z toward the viewer) turned as Layout view seen `turn` degrees to the right
 * of the scene camera's view and up over it sees it: styk_eval::parallax::Swing::turn with no camera rotation, so its
 * joints sit on the picture the engine draws (styk_eval::layout::turn). `untilt` undoes it. */
export function turnVector([yaw, pitch], [x, y, z]) {
  const [ys, yc] = [Math.sin(yaw * DEGREE), Math.cos(yaw * DEGREE)], [ps, pc] = [Math.sin(pitch * DEGREE), Math.cos(pitch * DEGREE)];
  const u = x * yc - z * ys, z1 = x * ys + z * yc;
  return [u, y * pc + z1 * ps, -y * ps + z1 * pc];
}
export function unturnVector([yaw, pitch], [u, v, w]) {
  const [ys, yc] = [Math.sin(yaw * DEGREE), Math.cos(yaw * DEGREE)], [ps, pc] = [Math.sin(pitch * DEGREE), Math.cos(pitch * DEGREE)];
  const y = v * pc - w * ps, z1 = v * ps + w * pc;
  return [u * yc + z1 * ys, y, -u * ys + z1 * yc];
}

/**
 * Where a 3D figure's joints are in Layout space, on its picture: `figure` as layoutScene places it (`at`, `distance`),
 * `unit` the scene camera's (sceneCamera), `joints` the joints `{joint, origin, parent}` in figure space as the stage
 * shows the figure (figureScreen), `scale` the object's scale (its size), `turn` the picture's turn, and `right`, `up`
 * Layout view's camera axes (the picture faces it). A joint's place is its point turned, scaled as its layer's card is,
 * and laid on the picture: x along `right`, y down along `up`.
 */
export function jointPlaces({figure, unit, joints, scale, turn, right, up}) {
  const k = Math.abs(scale) * figure.distance / unit;
  return joints.map(({joint, origin, parent}) => {
    const [x, y] = turnVector(turn, origin);
    return {joint, parent, at: figure.at.map((v, i) => v + (right[i] * x - up[i] * y) * k)};
  });
}

/** Where a 3D figure's joints are in Layout space when its mesh is drawn in 3D (layout-meshes.mjs): as jointPlaces has
 * them, each joint's point stood at its depth rather than laid on a picture (figure space has y down and z toward the
 * viewer, Layout space y up). */
export function jointPoints({figure, unit, joints, scale}) {
  // Its x and y come turned over already for a negative scale (figureScreen); its depth is scaled as the engine scales it.
  const k = Math.abs(scale) * figure.distance / unit, kz = scale * figure.distance / unit;
  return joints.map(({joint, origin: [x, y, z = 0], parent}) => ({joint, parent, at: [figure.at[0] + x * k, figure.at[1] - y * k, figure.at[2] + z * kz]}));
}

// ---------------------------------------------------------------------------------------------------------------------
// The scene camera and Layout view's own camera (StykNowdz, docs/LAYOUT-VIEW.md, "Animating the camera"), after Blender's
// 3D viewport: looking through the camera is ED_view3d_from_object, Camera to view is ED_view3d_to_object, and Lock
// camera to view keeps them in step after each move (ED_view3d_camera_lock_sync). Here the camera always looks at a
// point on the stage, the centre of its view (`placeCamera`), with its Swing and Tilt held to the camera panel's limits.

/** How much room the camera's frame leaves round it when Layout view looks through the camera: a little, as Blender's
 * camera view shows a margin round the frame. */
export const THROUGH_MARGIN = 1.12;

const round2 = v => Math.round(v * 100) / 100;
const wrapDegrees = d => ((d + 180) % 360 + 360) % 360 - 180;

/** Layout view's camera (`{yaw, pitch, roll, dist, target, fov}`, as cameraFrame takes it) looking through the scene camera
 * `cam` (sceneCamera) on a canvas `canvas`, for a Layout view `aspect` (its width over its height) wide: from the camera's
 * eye, along its view, with the camera's whole frame in sight and a little room round it. */
export function viewThrough(cam, canvas, aspect) {
  const placed = placeCamera(cam, canvas);
  // Half the frame over its distance: the camera's own field of view, the same at any Dolly (the frame narrows with it).
  const across = canvas[0] * cam.scale / (2 * cam.unit), down = canvas[1] * cam.scale / (2 * cam.unit);
  const tall = Math.max(down, across / Math.max(aspect, 1e-6)) * THROUGH_MARGIN;
  return {yaw: placed.yaw, pitch: placed.pitch, roll: placed.roll, dist: placed.dist, target: placed.target.slice(), fov: 2 * Math.atan(tall)};
}

/** Where the ray from Layout view's eye through the pixel `x`, `y` of a `w` × `h` view meets the stage (z = 0), in
 * Layout space; null when it does not (it runs along the stage or away from it). */
export function stagePointAt(view, w, h, x, y) {
  const {right, up, back} = viewAxes(view);
  const eye = view.target.map((v, i) => v + back[i] * view.dist);
  const focal = h / (2 * Math.tan(view.fov / 2));
  const dir = [0, 1, 2].map(i => -back[i] * focal + right[i] * (x - w / 2) + up[i] * (h / 2 - y));
  if (!(dir[2] < -1e-9)) return null;
  const t = -eye[2] / dir[2];
  if (!(t > 0)) return null;
  return [eye[0] + dir[0] * t, eye[1] + dir[1] * t, 0];
}

/**
 * The camera values that put the scene camera where Layout view's camera (`view`) is, looking the way it looks (Blender's
 * Camera to view): from the view's eye, at the point the view circles (cameraPlaced: its Swing and Tilt from the view's
 * angles, the centre of its view and its depth, its Dolly). `cam` is the scene camera now (sceneCamera): its Zoom, Lens and
 * rotation on screen stay. Rounded as typed values are: what `setCameraValues` stores. From anywhere, looking anywhere.
 */
export function cameraFromView(view, cam, canvas, limits) {
  const {back} = viewAxes(view), eye = view.target.map((v, i) => v + back[i] * view.dist);
  return cameraPlaced(cam, canvas, {eye, yaw: view.yaw, pitch: view.pitch, ahead: view.dist}, limits);
}

/** The camera values that slide the scene camera `cam` (sceneCamera) over the stage by the Layout-space stage points
 * `from` to `to` (a drag of its frame), rounded as typed values are. */
export function cameraSlide(cam, canvas, from, to) {
  return {
    x: round2(cam.centre[0] - canvas[0] / 2 + (to[0] - from[0]) * cam.unit),
    y: round2(cam.centre[1] - canvas[1] / 2 - (to[1] - from[1]) * cam.unit),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// The scene camera moved anywhere and aimed anywhere (StykNowdz, docs/LAYOUT-VIEW.md, "Moving the camera freely"): Blender's
// G and R on a camera. The camera looks at a point in 3D, the centre of its view (`x`, `y` over the stage and `_stykFocus`
// toward the viewer), which it circles by its Swing and Tilt, standing as far from it as its Dolly puts it from the stage
// less the point's depth (styk_eval doc.rs `Camera::stands`). So any place and aim is a centre, a depth, a Swing and Tilt
// and a Dolly, and a glide between two keys moves that point, the turn round it and the distance from it evenly.

/** The Swing and Tilt (degrees) and rotation (`angle`, radians, the one nearest `cam`'s) that turn a camera to `axes`
 * (viewAxes), undoing what placeCamera does with them. */
function turnsOf({right, up, back}, {yaw, pitch, roll}, cam) {
  // A camera that stands level is turned by its Swing and Tilt alone.
  if (Math.abs(roll) < 1e-9 && !cam.angle) return {swing: yaw / DEGREE, tilt: pitch / DEGREE, angle: 0};
  const sine = -right[2], cosine = (back[2] < 0 ? -1 : 1) * Math.sqrt(Math.max(0, 1 - sine * sine));
  const swing = Math.atan2(sine, cosine) / DEGREE;
  // Swung a quarter turn, its Tilt and its rotation turn it alike: the rotation stays as it is.
  if (Math.abs(cosine) < 1e-6) {
    const [s, c] = [Math.sin(cam.angle), Math.cos(cam.angle)];
    return {swing, tilt: Math.atan2(back[1] * c + back[0] * s, (back[0] * c - back[1] * s) * Math.sign(sine)) / DEGREE, angle: cam.angle};
  }
  const angle = -Math.atan2(right[1] / cosine, right[0] / cosine);
  return {swing, tilt: Math.atan2(-up[2] / cosine, back[2] / cosine) / DEGREE, angle: cam.angle + Math.atan2(Math.sin(angle - cam.angle), Math.cos(angle - cam.angle))};
}

/** Where the camera looks from (`eye`, Layout space) and which way (`yaw`, `pitch`, `roll`, radians, as placeCamera has them,
 * `roll` as it is when not given): the camera values that put the scene camera `cam` (sceneCamera) there, its Zoom and Lens kept,
 * rounded as typed values are. The point it looks at is as far ahead as `ahead` (Layout units: the camera's distance from it
 * now when not given), so what Layout view circles is what the camera circles between its keys. A camera looking at a point
 * on the stage is one the camera panel's Swing, Tilt and Dolly give; any other stands anywhere, past the stage too
 * (`_stykFocus`: styk_eval doc.rs `Camera::stands`). Its Swing stays within half a turn of `cam`'s, so a key next to it does
 * not spin round (`held` says when a limit kept it from where it was asked to look). */
export function cameraPlaced(cam, canvas, {eye, yaw, pitch, roll = placeCamera(cam, canvas).roll, ahead}, {swingLimit = SWING_LIMIT, tiltLimit = TILT_LIMIT, pushLimit = PUSH_MAX} = {}) {
  const axes = viewAxes({yaw, pitch, roll}), {back} = axes;
  const r = Math.max(1e-3, ahead ?? placeCamera(cam, canvas).dist), centre = eye.map((v, i) => v - back[i] * r);
  const round = turnsOf(axes, {yaw, pitch, roll}, cam);
  let swing = cam.swing + wrapDegrees(round.swing - cam.swing);
  if (Math.abs(swing) > swingLimit) swing -= 360 * Math.sign(swing);
  const tilt = Math.max(-tiltLimit, Math.min(tiltLimit, round.tilt));
  const stage = stageDistance(cam.lens, canvas), left = centre[2] + r;
  let focus = round2(centre[2] * cam.unit);
  // Looking at the stage from farther or nearer than its Dolly goes: the point it looks at a hair off it frees it.
  if (!focus && !(left >= 1 / pushLimit && left <= pushLimit)) focus = .01;
  const values = {
    x: round2(centre[0] * cam.unit - canvas[0] / 2),
    y: round2(-centre[1] * cam.unit - canvas[1] / 2),
    _stykSwing: round2(swing), _stykTilt: round2(tilt),
    _stykDolly: round2(stage - stage * left),
    _stykFocus: focus,
  };
  if (Math.abs(round.angle - cam.angle) > 5e-5) values.angle_rad = Math.round(round.angle * 1e4) / 1e4;
  return {values, held: Math.abs(tilt - round.tilt) > 1e-9};
}

/** G on the camera: the scene camera `cam` moved by the Layout-space vector `by`, looking the same way. */
export function cameraMovedBy(cam, canvas, by, limits) {
  const placed = placeCamera(cam, canvas);
  return cameraPlaced(cam, canvas, {eye: placed.eye.map((v, i) => v + by[i]), yaw: placed.yaw, pitch: placed.pitch, roll: placed.roll}, limits);
}

/** How fast R aims the camera: degrees a pixel (as a drag swings it), and its own rotation (radians a pixel). */
export const AIM_PER_PIXEL = SWING_PER_PIXEL, ROLL_PER_PIXEL = .01;

/** R on the camera: the scene camera `cam` turned where it stands by the pointer's travel `dx`, `dy` (pixels), looking
 * that much farther right and down, as a head turns; `axis` keeps to one way: 'z' (Blender's Z, up) only right and left,
 * 'x' only up and down, 'y' (along the view) only its own rotation. */
export function cameraAimedBy(cam, canvas, dx, dy, axis = null, limits) {
  const placed = placeCamera(cam, canvas);
  const across = axis === null || axis === 'z' ? dx : 0, upDown = axis === null || axis === 'x' ? dy : 0, roll = axis === 'y' ? dx : 0;
  // Its line of sight turns right as its yaw goes down, and down as its pitch goes up (placeCamera's `back` is toward it).
  const yaw = placed.yaw - across * AIM_PER_PIXEL * DEGREE;
  const pitch = Math.max(-89.9 * DEGREE, Math.min(89.9 * DEGREE, placed.pitch + upDown * AIM_PER_PIXEL * DEGREE));
  return cameraPlaced(cam, canvas, {eye: placed.eye, yaw, pitch, roll: placed.roll + roll * ROLL_PER_PIXEL}, limits);
}
