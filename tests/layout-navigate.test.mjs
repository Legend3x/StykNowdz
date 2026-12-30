import test from 'node:test';
import assert from 'node:assert/strict';
import {pointerRay, meshDistance, quadPlace, surfaceUnder, gripDepth, zoomed, boxAround} from '../src/layout/layout-navigate.mjs';
import {createLayoutSession} from '../src/layout/layout-session.mjs';
import {placeMatrix} from '../src/layout/layout-meshes.mjs';
import {cameraFrame} from '../src/modeler/viewport.mjs';

const W = 900, H = 600, near = (a, b, e = 1e-9, m) => assert.ok(Math.abs(a - b) <= e, m ?? `${a} is not ${b}`);
const start = () => ({yaw: .5, pitch: .3, dist: 2.6, target: [0, 0, 0], fov: .7});
const frameOf = view => cameraFrame(view, W, H);
const away = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
/** A scroll step toward what is under `at`. */
const scroll = (view, factor, at, scene) => {
  const frame = frameOf(view), ray = pointerRay(frame, view.fov, ...at);
  return {...view, ...zoomed(view, frame, factor, ray, surfaceUnder(ray, scene))};
};
/** A wall as a picture, facing +z, `size` wide about `[x, y, z]`. */
const wall = (z, {x = 0, y = 0, size = 40, solid} = {}) => ({corners: {tl: [x - size / 2, y + size / 2, z], tr: [x + size / 2, y + size / 2, z], bl: [x - size / 2, y - size / 2, z]}, solid});

test('the way through a screen point goes to what is drawn there', () => {
  const view = start(), frame = frameOf(view);
  for (const p of [[.3, -.2, .4], [0, 0, 0], [-.6, .3, -2]]) {
    const {x, y} = frame.project(p), {from, way} = pointerRay(frame, view.fov, x, y), t = away(p, from);
    near(Math.hypot(...way), 1);
    way.forEach((v, i) => near(from[i] + v * t, p[i], 1e-9));
  }
});

test('a figure is met on the faces that are drawn, wherever its layer places it, and the nearest first', () => {
  // Two triangles over each other, going round the clock on the stage (y down) as its viewer sees them.
  const points = [-100, -100, 0, 100, -100, 0, 0, 100, 0, -100, -100, 60, 100, -100, 60, 0, 100, 60], indices = [0, 1, 2, 3, 4, 5];
  const cam = {centre: [0, 0], unit: 1000}, place = placeMatrix({distance: 1.5, anchor: [0, 0], cam});
  const front = {from: [0, 0, 3], way: [0, 0, -1]}, behind = {from: [0, 0, -3], way: [0, 0, 1]};
  const at = z => 1 - 1.5 + z * 1.5 / 1000;
  // Clockwise on the screen from the front: `parity` 1 draws it there (depth-pass.mjs), -1 from behind.
  near(meshDistance(front, {points, indices, place, parity: 1}), 3 - at(60), 1e-9);
  assert.equal(meshDistance(behind, {points, indices, place, parity: 1}), Infinity, 'its back is not drawn');
  near(meshDistance(behind, {points, indices, place, parity: -1}), 3 + at(0), 1e-9);
  assert.equal(meshDistance(front, {points, indices, place, parity: 0}), Infinity, 'nothing of it is drawn');
  assert.equal(meshDistance({from: [0, .4, 3], way: [0, 0, -1]}, {points, indices, place, parity: 1}), Infinity, 'beside it');
  // Nearer than the view draws: what is behind it is what shows.
  near(meshDistance({from: [0, 0, at(60) + .01], way: [0, 0, -1]}, {points, indices, place, parity: 1}), .01 + 60 * 1.5 / 1000, 1e-9);
});

test('a layer is under the pointer only where its picture shows something', () => {
  const ray = {from: [1, 1, 2], way: [0, 0, -1]}, corners = {tl: [0, 4, 0], tr: [4, 4, 0], bl: [0, 0, 0]};
  assert.deepEqual(quadPlace(ray, corners), {distance: 2, u: .25, v: .75});
  assert.equal(quadPlace({...ray, from: [5, 1, 2]}, corners), null);
  assert.equal(quadPlace({...ray, way: [0, 0, 1]}, corners), null, 'behind the eye');
  const clear = {corners, solid: () => false}, back = wall(-1);
  assert.deepEqual(surfaceUnder(ray, {quads: [clear, back]}), [1, 1, -1]);
  assert.equal(surfaceUnder(ray, {quads: [clear]}), null);
});

test('scrolling goes to what is under the pointer, which stays under it, and never stops', () => {
  // Far past the point the view circles: where a zoom toward that point stood still.
  const at = [640, 210], scene = {quads: [wall(-6)]};
  let view = start();
  const under = surfaceUnder(pointerRay(frameOf(view), view.fov, ...at), scene), first = away(frameOf(view).eye, under);
  for (let i = 0; i < 25; i++) {
    view = scroll(view, .86, at, scene);
    const p = frameOf(view).project(under);
    near(p.x, at[0], 1e-6); near(p.y, at[1], 1e-6);
  }
  const left = away(frameOf(view).eye, under);
  assert.ok(left < first * .05, `${left} left of ${first}`);
  near(view.dist, frameOf(view).project(under).w, 1e-9, 'it circles as deep as what it went to');
  // On through it, a step never smaller than it is a little way off; then to what is behind.
  const deep = {quads: [wall(-6), wall(-20)]};
  let steps = 0;
  while (frameOf(view).eye[2] > -6 && steps < 60) { view = scroll(view, .86, at, deep); steps++; }
  assert.ok(steps < 60, 'it goes through');
  const before = frameOf(view).eye;
  view = scroll(view, .86, at, deep);
  const step = away(frameOf(view).eye, before);
  assert.ok(step > .01 && step < .1, `on toward what is ahead now, without a leap: ${step}`);
  let last = step, eye = frameOf(view).eye;
  for (let i = 0; i < 30; i++) {
    view = scroll(view, .86, at, deep);
    const next = frameOf(view).eye, gone = away(next, eye);
    assert.ok(gone < last * 1.6, 'gathering speed evenly');
    last = gone; eye = next;
  }
  assert.ok(eye[2] < -19, `and it gets there: ${eye[2]}`);
});

test('scrolling out backs off from what is under the pointer; over nothing the view flies on', () => {
  const at = [300, 400], scene = {quads: [wall(-1)]};
  let view = start();
  const from = frameOf(view).eye;
  view = scroll(scroll(view, .8, at, scene), 1.25, at, scene);
  frameOf(view).eye.forEach((v, i) => near(v, from[i], 1e-9));
  // Right against a wall, one step out is not a crawl.
  const close = {...start(), yaw: 0, pitch: 0, target: [0, 0, -1], dist: .03}, off = scroll(close, 1.16, [450, 300], scene);
  assert.ok(frameOf(off).eye[2] - frameOf(close).eye[2] > .02);
  // Nothing anywhere: it keeps moving, however long.
  let empty = start();
  for (let i = 0; i < 40; i++) empty = scroll(empty, .86, at, {});
  const last = frameOf(empty).eye;
  empty = scroll(empty, .86, at, {});
  near(away(frameOf(empty).eye, last), .3 * .14 / Math.abs(pointerRay(frameOf(empty), .7, ...at).way.reduce((s, v, i) => s + v * frameOf(empty).back[i], 0)), .01);
  // Out has an end.
  for (let i = 0; i < 80; i++) empty = scroll(empty, 1.3, at, {});
  assert.ok(empty.dist <= 200 && empty.target.every(Number.isFinite));
});

test('a pan grips what is under the pointer', () => {
  const view = start(), frame = frameOf(view), p = [.4, .2, -3];
  near(gripDepth(frame, view, p), frame.project(p).w, 1e-9);
  assert.equal(gripDepth(frame, view, [0, 0, -40]), 5.2, 'the sky far behind does not carry off what the view is at');
  assert.equal(gripDepth(frame, view, null), 2.6);
  assert.equal(gripDepth(frame, {...view, dist: .05}, null), .3, 'and never stands still');
});

test('the view looks at a box, and the locked camera’s zoom goes on past the point it circles', () => {
  const cam = {centre: [0, 0], unit: 1000}, box = boxAround([0, 0, 0, 100, 200, 50], placeMatrix({distance: 1, anchor: [0, 0], cam}));
  assert.deepEqual(box.centre.map(v => Math.round(v * 1e6) / 1e6), [.05, -.1, .025]);
  near(box.size, .2);
  assert.equal(boxAround([], placeMatrix({distance: 1, anchor: [0, 0], cam})), null);
  const editor = {tick: 0, revision: 1, layerRevision: 1, frameIndex: 0, report: {canvas_width: 960, canvas_height: 540, figure_types: []}, evaluatedFrame: {camera: {x: 0, y: 0, scale: 1}, objects: []},
    selectionFrame: {objects: []}, getLayers: () => [], getCameraMotions: () => []};
  const session = createLayoutSession({editor});
  assert.equal(session.look(box), false, 'not on the stage');
  session.enter();
  assert.equal(session.look(box), true);
  assert.deepEqual(session.view.target, box.centre); near(session.view.dist, .44);
  const eye = () => frameOf(session.view).eye;
  for (let i = 0; i < 40; i++) session.zoom(.86);
  near(session.view.dist, .05);
  const before = eye(); session.zoom(.86);
  near(away(eye(), before), .014, 1e-9);
});
