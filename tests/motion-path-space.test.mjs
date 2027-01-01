// The motion paths of 3D figures (docs/MOTION-PATHS.md, "3D figures"): where a joint is in the scene shows where the engine shows the
// joint itself (tests/fixtures/motion-path-space.json, which engine/crates/styk-eval/tests/spatial.rs holds too), and a drag goes back
// the same way.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {cameraOf, pathScene, stageEye, layoutEye, pullPath, meet} from '../src/motion-path-space.mjs';
import {sceneCamera, turnVector, layoutScene} from '../src/layout/layout-scene.mjs';
import {cameraFrame} from '../src/modeler/viewport.mjs';
import {layoutTarget, editedTarget} from '../src/layout/layout-trails.mjs';
import {beside} from '../src/motion-path-view.mjs';
import {projectMotionPath, figureTipJoints, motionPathTargetKey} from '../src/motion-path.mjs';

const {cases} = JSON.parse(readFileSync(new URL('./fixtures/motion-path-space.json', import.meta.url)));
const sceneOf = ({camera, canvas}) => pathScene(sceneCamera(cameraOf(camera), canvas), canvas, {flat: !camera[9]});
const near = (a, b, tolerance, message) => assert.ok(Math.abs(a - b) <= tolerance, `${message}: ${a} for ${b}`);
const sampleOf = ({from, root}, {depth}) => ({space: {from, root, depth, seen: true}});

for (const shown of cases) test(`a joint's path goes through the joint as the stage shows it: ${shown.name}`, () => {
  const scene = sceneOf(shown), eye = stageEye(scene);
  for (const point of shown.points) {
    const at = eye.project(scene.place(sampleOf(point, shown), shown.parallax));
    near(at.x, point.at[0], .05, 'across'); near(at.y, point.at[1], .05, 'down');
  }
});

for (const shown of cases) test(`a joint is pulled along the plane that faces the camera: ${shown.name}`, () => {
  const scene = sceneOf(shown), eye = stageEye(scene), {parallax} = shown;
  for (const point of shown.points) {
    const sample = sampleOf(point, shown), start = {x: point.at[0], y: point.at[1]}, to = {x: start.x + 14, y: start.y - 9};
    const pull = pullPath({sample, parallax, scene, eye, start});
    const [still, {view, anchor}] = pull.move(start);
    near(still.x, anchor.x, 1e-6, 'where it was'); near(still.y, anchor.y, 1e-6, 'where it was');
    const [{x, y}] = pull.move(to);
    // What the engine is told, put back in the scene: under the pointer, as far off as it was.
    const [dx, dy] = [x - anchor.x, y - anchor.y], [u, v] = [turnVector(view, [1, 0, 0]), turnVector(view, [0, 1, 0])], w = turnVector(view, [0, 0, 1]);
    const back = [u, v, w].map(axis => axis[0] * dx + axis[1] * dy);
    const at = eye.project(scene.place({space: {...sample.space, from: point.from.map((value, i) => value + back[i])}}, parallax));
    near(at.x, to.x, .01, 'across'); near(at.y, to.y, .01, 'down');
  }
});

test('on the stage a figure slides over its layer, and in Layout view it goes nearer too', () => {
  const shown = cases.find(({name}) => name === 'swung'), scene = sceneOf(shown), eye = stageEye(scene), {parallax, depth} = shown;
  const {root} = shown.points[0], sample = {space: {from: [0, 0, 0], root, depth}}, start = eye.project(scene.place(sample, parallax)), to = {x: start.x + 30, y: start.y + 6};
  const [moved, options] = pullPath({sample, origin: true, parallax, scene, eye, start, slides: true}).move(to);
  assert.deepEqual(options, {}, 'as far off as its layer');
  const slid = eye.project(scene.place({space: {...sample.space, root: [moved.x, moved.y]}}, parallax));
  near(slid.x, to.x, .01, 'across'); near(slid.y, to.y, .01, 'down');
  // Seen from the side, the same drag is mostly nearer.
  const view = {yaw: Math.PI / 2, pitch: 0, roll: 0, dist: 2.6, target: [0, 0, 0], fov: .7}, side = layoutEye(view, cameraFrame(view, 800, 600), 800, 600);
  const from = side.project(scene.place(sample, parallax)), [place, away] = pullPath({sample, origin: true, parallax, scene, eye: side, start: from}).move({x: from.x - 40, y: from.y});
  assert.ok(away.depth < 0 && away.factor > 1, JSON.stringify(away));
  const there = side.project(scene.place({space: {from: [0, 0, 0], root: [place.x, place.y], depth: depth + away.depth}}, parallax));
  near(there.x, from.x - 40, .01, 'across'); near(there.y, from.y, .01, 'down');
  // Kept to one way.
  const [straight] = pullPath({sample, origin: true, parallax, scene, eye, start, slides: true}).move(to, {lock: true});
  near(straight.y, root[1], 1e-6, 'only across');
});

test('what is behind the camera is not on a path, and no ray is taken past its plane', () => {
  const scene = pathScene(sceneCamera({x: 0, y: 0, scale: 1, _stykLens: 50}, [960, 540]), [960, 540]), eye = stageEye(scene), {unit} = scene.cam;
  const sample = (tick, z) => ({tick, x: 0, y: 0, key: false, missing: false, space: {from: [0, 0, z], root: [480, 270], depth: 0, seen: true}});
  assert.equal(eye.project(scene.place(sample(0, unit * 1.1), null)), null);
  const points = new Map([sample(0, 0), sample(1, unit * 1.1), sample(2, 10)].map(point => [point.tick, point]));
  const path = projectMotionPath({version: 1, ticks: [0, 1, 2], points}, {stamp: [1], locate: point => eye.project(scene.place(point, null))});
  assert.deepEqual([path.samples.map(point => point.tick), path.breaks], [[0, 2], [false, true]], 'the path breaks there');
  assert.equal(meet(eye, {x: 480, y: 270}, [0, 0, 2], [0, 0, 1]), null);
});

test('a path shown relative to the body keeps the figure where it is at the playhead', () => {
  const at = (rx, depth) => ({rx, ry: 50, space: {from: [1, 2, 3], root: [rx, 50], depth}});
  assert.deepEqual(beside(at(100, 2), at(300, 1)).space, {from: [1, 2, 3], root: [300, 50], depth: 1});
  const origin = {x: 5, y: 5, space: {from: [0, 0, 0], root: [5, 5], depth: 0}};
  assert.equal(beside(origin, at(300, 1)), origin, 'the origin’s own path stays');
});

test('Layout view places a figure where its path has it', () => {
  const shown = cases.find(({name}) => name === 'swung'), {canvas, parallax, depth} = shown, {root} = shown.points[0];
  const scene = layoutScene({canvas, camera: cameraOf(shown.camera), layers: [{id: 'a', parallax}], figures: [{uid: 1, layer: 'a', root, reach: 10, depth}]});
  const at = pathScene(scene.cam, canvas).place({space: {from: [0, 0, 0], root, depth}}, parallax);
  at.forEach((v, i) => near(v, scene.figures[0].at[i], 1e-9, 'the same place'));
});

test('Layout view has the path of the joint it dots, and a drag of it turns the bone above', () => {
  const bone = (segment_id, parent) => ({segment_id, _stykRig: {spatial: {parent, origin: [0, 0, 0], tip: [0, 1, 0]}}});
  const segments = [bone(1, 0), bone(2, 1), bone(3, 2)], target = joint => ({kind: 'node', uid: 7, handleId: segments[joint]?.segment_id ?? 0, joint});
  const hand = layoutTarget(target(2), segments);
  assert.equal(motionPathTargetKey(hand), '7:3:s');
  assert.deepEqual(editedTarget(hand, segments), {kind: 'node', uid: 7, handleId: 2, joint: 1});
  assert.equal(editedTarget(layoutTarget(target(1), segments), segments).handleId, 0, 'the one on the figure’s root moves the figure');
  assert.deepEqual(layoutTarget(target(-1), segments), target(-1));
  assert.deepEqual(figureTipJoints({segments}), [2], 'the bone no other goes on from');
  assert.deepEqual(figureTipJoints({segments: [...segments, {...bone(4, 2), _stykSway: 'soft'}]}), [2], 'hair that swings by itself is no tip');
});
