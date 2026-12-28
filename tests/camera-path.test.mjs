// A camera that rides a path (StykNowdz; docs/camera-motion.md, "Path"): the curve the interface draws, a path drawn by
// hand, and its points in Layout view (layout-path.mjs) with an editor that records what it is told.
import test from 'node:test';
import assert from 'node:assert/strict';
import {pathCurve, drawnPath, pathToLayout, pathFromLayout, pathPlane, pointOnPlane, PATH_STEPS} from '../src/camera-path.mjs';
import {createLayoutPath} from '../src/layout/layout-path.mjs';
import {validateCameraMotion} from '../src/camera-motion.mjs';
import {cameraFrame} from '../src/modeler/viewport.mjs';

const away = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
const near = (a, b, within = 1e-6) => assert.ok(away(a, b) <= within, `${a} is not ${b}`);

test('the curve goes smoothly through every point', () => {
  const points = [[0, 0, 0], [300, 0, 50], [300, -100, 900], [-200, 40, 900]], curve = pathCurve(points);
  assert.equal(curve.length, 3 * PATH_STEPS + 1);
  points.forEach((p, i) => near(curve[i * PATH_STEPS], p));
  // No corner: from one short step to the next it turns only a little.
  for (let i = 2; i < curve.length; i++) {
    const a = curve[i - 1].map((v, k) => v - curve[i - 2][k]), b = curve[i].map((v, k) => v - curve[i - 1][k]);
    const turn = Math.acos(Math.min(1, a.reduce((s, v, k) => s + v * b[k], 0) / Math.hypot(...a) / Math.hypot(...b))) * 180 / Math.PI;
    assert.ok(turn < 15, `${turn} degrees at step ${i}`);
  }
  // Points on top of each other are one.
  assert.equal(pathCurve([[0, 0, 0], [0, 0, 0], [1, 0, 0]]).length, PATH_STEPS + 1);
});

test('a path drawn by hand becomes a few points whose curve follows it, the hand\'s shake left out', () => {
  // An S, drawn in 400 pointer moves with a shaking hand.
  const way = t => [Math.sin(t * 2 * Math.PI) * .5, 0, 2 - 3 * t];
  const stroke = Array.from({length: 401}, (_, i) => way(i / 400).map((v, k) => k === 1 ? 0 : v + Math.sin(i * 2.4 + k) * .004));
  const points = drawnPath(stroke);
  assert.ok(points.length >= 5 && points.length <= 14, `${points.length} points`);
  near(points[0], stroke[0]); near(points.at(-1), stroke.at(-1));
  const curve = pathCurve(points);
  for (let i = 0; i <= 40; i++) assert.ok(Math.min(...curve.map(p => away(p, way(i / 40)))) < .06, `it passes ${way(i / 40)}`);
  assert.equal(drawnPath([[0, 0, 0]]), null);
  assert.equal(drawnPath([[0, 0, 0], [.001, 0, 0]], .02), null, 'a click is not a path');
  assert.ok(drawnPath(Array.from({length: 5000}, (_, i) => [Math.sin(i), Math.cos(i * 1.7), i / 900])).length <= 24, 'a scribble keeps to few points');
});

test('a path is drawn level with the camera, and from the side on a plane facing the view', () => {
  const at = [.2, .4, 1], view = {yaw: .6, pitch: .35, dist: 2.6, target: [0, 0, 0], fov: .7}, frame = cameraFrame(view, 800, 600);
  for (const place of [[.2, .4, 1], [-.5, .4, .3], [.8, .4, -.6]]) {
    const p = frame.project(place);
    near(pointOnPlane(view, 800, 600, p.x, p.y, pathPlane(view, at)), place, 1e-9);
  }
  assert.equal(pointOnPlane(view, 800, 600, 400, -4000, pathPlane(view, at)), null, 'nothing above the horizon');
  const side = {...view, yaw: Math.PI / 2, pitch: 0}, seen = cameraFrame(side, 800, 600).project([.2, 1, -.4]);
  near(pointOnPlane(side, 800, 600, seen.x, seen.y, pathPlane(side, at)), [.2, 1, -.4], 1e-9);
  near(pathFromLayout(pathToLayout([12, -34, 56], 1333.33), 1333.33), [12, -34, 56]);
});

/** An editor that keeps camera moves as the engine's does, for what Layout view asks of it. */
function editorWith(clips = [], {tick = 5, locked = false} = {}) {
  const editor = {tick, _documentToken: {}, edits: [], getCameraMotions: () => clips, getLayer: () => ({locked}),
    addCameraMotion(type, {points}) { clips = [...clips, {id: `m${clips.length}`, type, start: this.tick, duration: 24, enabled: true, points, params: {ease: 1, lag: 8, fadeIn: 0, fadeOut: 0}}]; this.edits.push('add'); validateCameraMotion({version: 1, clips}); return clips.at(-1).id; },
    setCameraMotion(id, patch) { clips = clips.map(c => c.id === id ? {...c, ...patch} : c); this.edits.push('set'); validateCameraMotion({version: 1, clips}); },
    deleteCameraMotion(id) { clips = clips.filter(c => c.id !== id); this.edits.push('delete'); }};
  return editor;
}
const UNIT = 1000, layoutPath = editor => createLayoutPath({editor, unit: () => UNIT, changed: () => {}});
const line = (from, to) => Array.from({length: 21}, (_, i) => from.map((v, k) => v + (to[k] - v) * i / 20));

test('a drawn path is one move from the playhead; drawn again there it goes the new way, and a click draws nothing', () => {
  const editor = editorWith(), path = layoutPath(editor);
  path.draw([0, 0, 0]); assert.equal(path.stroke, null, 'nothing is drawn before Draw path');
  path.setDrawing(true);
  path.draw([0, 0, 0]);
  assert.equal(path.finishStroke(), null); assert.equal(path.drawing, true, 'after a click it still waits for a path');
  line([0, .1, 1], [.5, .1, 0]).forEach(p => path.draw(p));
  const id = path.finishStroke();
  assert.equal(path.drawing, false);
  assert.deepEqual(editor.getCameraMotions().map(c => [c.id, c.type, c.start, c.points]), [[id, 'path', 5, [[0, -100, 1000], [500, -100, 0]]]]);
  assert.equal(path.ride.id, id);
  assert.deepEqual(path.selected, {id, index: -1});
  editor.setCameraMotion(id, {targets: [{uid: 3, weight: 1}]}); editor.edits.length = 0;
  path.setDrawing(true); line([0, 0, 0], [0, 0, -1]).forEach(p => path.draw(p));
  assert.equal(path.finishStroke(), id);
  assert.deepEqual(editor.edits, ['set']);
  assert.deepEqual(editor.getCameraMotions()[0].targets, [{uid: 3, weight: 1}], 'it still looks at who it looked at');
});

test('a path\'s points are dragged, moved with G, added and removed, each one edit; it keeps two', () => {
  const clip = {id: 'a', type: 'path', start: 0, duration: 10, enabled: true, points: [[0, 0, 0], [100, 0, 0], [200, 0, 0]], params: {ease: 1, lag: 8, fadeIn: 0, fadeOut: 0}};
  const editor = editorWith([clip]), path = layoutPath(editor), points = () => editor.getCameraMotions()[0].points;
  assert.equal(path.beginPoint('a', 1), true);
  path.movePoint([.1, .05, .2]);
  assert.deepEqual(points(), clip.points, 'only Layout view shows it meanwhile');
  near(path.shown()[0].points[1], [.1, .05, .2]);
  assert.equal(path.commit(), 'path');
  assert.deepEqual(points()[1], [100, -50, 200]);
  assert.equal(path.beginPoint('a', 1), true);
  assert.equal(path.commit(), null, 'a press that goes nowhere edits nothing');
  // G, then Z: only up and down.
  const frame = cameraFrame({yaw: 0, pitch: 0, dist: 2, target: [0, 0, 0], fov: .7}, 800, 600);
  path.beginMove([400, 300]); path.axis('z'); path.move([450, 200], frame);
  assert.equal(path.dragging, 'transform');
  path.commit();
  assert.equal(points()[1][0], 100); assert.ok(points()[1][1] < -100, 'higher'); assert.equal(points()[1][2], 200);
  path.beginMove([400, 300]); path.move([600, 100], frame); assert.equal(path.cancel(), true);
  assert.equal(editor.edits.length, 2);
  path.addPoint('a', 1, [.15, 0, 0]);
  assert.equal(points().length, 4); assert.deepEqual(points()[2], [150, 0, 0]); assert.deepEqual(path.selected, {id: 'a', index: 2});
  assert.equal(path.remove(), true); assert.equal(points().length, 3);
  path.select('a', 0); path.remove(); path.select('a', 0);
  assert.equal(path.remove(), false, 'two points stay'); assert.equal(points().length, 2);
  path.select('a'); path.remove();
  assert.equal(editor.getCameraMotions().length, 0, 'the whole path');
  assert.equal(path.selected, null);
});

test('with the camera locked its path stays as it is; a muted or switched-off path is not ridden', () => {
  const clip = {id: 'a', type: 'path', start: 0, duration: 10, enabled: true, points: [[0, 0, 0], [100, 0, 0], [200, 0, 0]], params: {}};
  const editor = editorWith([clip], {locked: true}), path = layoutPath(editor);
  path.select('a', 1);
  assert.deepEqual([path.setDrawing(true), path.beginPoint('a', 1), path.beginMove([0, 0]), path.addPoint('a', 0, [0, 0, 0]), path.remove()], [false, false, false, false, false]);
  assert.equal(editor.edits.length, 0);
  assert.equal(path.ride.id, 'a'); editor.tick = 10; assert.equal(path.ride, null, 'it ended'); editor.tick = 5;
  clip.mutedRanges = [{start: 4, end: 6}]; assert.equal(path.ride, null); clip.mutedRanges = undefined; clip.enabled = false; assert.equal(path.ride, null);
});

test('a path clip needs points, and only the settings a path has', () => {
  const clip = {id: 'a', type: 'path', start: 0, duration: 10, enabled: true, points: [[0, 0, 0], [1, 2, 3]], params: {ease: 1, lag: 8, fadeIn: 0, fadeOut: 0}};
  const valid = extra => { try { validateCameraMotion({version: 1, clips: [{...clip, ...extra}]}); return true; } catch { return false; } };
  assert.ok(valid({}) && valid({targets: [{uid: 1, weight: 1}]}));
  for (const extra of [{points: undefined}, {points: [[0, 0, 0]]}, {points: [[0, 0], [1, 1]]}, {points: [[0, 0, NaN], [1, 1, 1]]}, {targets: []}, {params: {...clip.params, moveX: 1}}, {params: {...clip.params, ease: 2}}])
    assert.equal(valid(extra), false, JSON.stringify(extra));
});
