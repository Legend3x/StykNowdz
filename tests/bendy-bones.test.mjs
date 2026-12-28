// Bendy bones (src/bendy-bones.mjs, styk-eval bendy.rs; docs/BLENDER-LITE.md "Bendy bones"): bones that curve between
// their joints, alike in 3D Nowdz's Pose preview and on the stage.
import test from 'node:test';
import assert from 'node:assert/strict';
import {bendyNeighbours, readBendy, storedBendy} from '../src/bendy-bones.mjs';
import {emptyModel, addPart, readModel} from '../src/modeler/model.mjs';
import {cylinder} from '../src/modeler/primitives.mjs';
import {addBone, setBendy, bendyOf, bendyLinks, symmetrizeBones, setFace} from '../src/modeler/armature.mjs';
import {poseFrames, posedBy, posedPoint, axisAngle} from '../src/modeler/pose.mjs';
import {modelToFigure} from '../src/modeler/export-figure.mjs';
import {skeletonFile, readSkeletonFile} from '../src/modeler/skeleton-file.mjs';
import {stageOf, evaluateOnStage, stageVertices, toFigure, sub, engineBuilt} from './support/stage-pose.mjs';

const far = (a, b) => Math.hypot(...a.map((v, k) => v - b[k]));

/** An upright tube of `count` bones, one unit each, all bendy but those in `straight`. */
function tail(count = 3, {segments = 8, straight = []} = {}) {
  const model = emptyModel();
  addPart(model, {name: 'Tail', mesh: cylinder(.15, count, 16, 1, {rings: count * 8}), position: [0, count / 2, 0]});
  let parent = 0;
  for (let k = 0; k < count; k++) {
    const bone = addBone(model, {name: `Tail ${k + 1}`, head: [0, k, 0], tail: [0, k + 1, 0], parent});
    if (!straight.includes(k)) setBendy(bone, {segments});
    parent = bone.id;
  }
  return model;
}
const turned = (model, degrees) => new Map(model.bones.slice(1).map(b => [b.id, axisAngle([0, 0, 1], degrees * Math.PI / 180)]));
/** Where a point that follows one bone goes. */
const by = (frames, bone, p) => posedPoint(frames, {bones: [bone.id, 0, 0, 0], weights: [1, 0, 0, 0]}, 0, p);

test('the setting: one segment is a straight bone, an ease of 1 is not stored, and nonsense is off', () => {
  assert.equal(readBendy({segments: 1}), null);
  assert.equal(readBendy({segments: 'many'}), null);
  assert.deepEqual(readBendy({segments: 99, easeIn: -1, easeOut: 9}), {segments: 32, easeIn: 0, easeOut: 2});
  assert.deepEqual(storedBendy({segments: 6, easeIn: 1, easeOut: .5}), {segments: 6, easeOut: .5});
  const bone = {};
  setBendy(bone, {segments: 8}); setBendy(bone, {easeIn: .5});
  assert.deepEqual(bone.bendy, {segments: 8, easeIn: .5});
  setBendy(bone, {segments: 1}); assert.equal(bone.bendy, undefined);
  setBendy(bone, {segments: 4}); setFace(bone, {reach: .1}); assert.equal(bendyOf(bone), null, 'a face bone is never bendy');
});

test('the setting is kept by saving, a skeleton file and Symmetrize', () => {
  const model = tail(2);
  model.bones[1].bendy = {segments: 5.7, easeOut: .25};
  const saved = readModel(JSON.parse(JSON.stringify(model)));
  assert.deepEqual(saved.bones.map(b => b.bendy), [{segments: 8}, {segments: 5, easeOut: .25}]);
  assert.deepEqual(readSkeletonFile(skeletonFile(saved)).bones.map(b => b.bendy), saved.bones.map(b => b.bendy));
  const pair = emptyModel(), left = addBone(pair, {name: 'Arm.L', head: [1, 0, 0], tail: [2, 0, 0]});
  setBendy(left, {segments: 6, easeIn: .5}); symmetrizeBones(pair);
  assert.deepEqual(pair.bones.find(b => b.name === 'Arm.R').bendy, {segments: 6, easeIn: .5});
});

test('bones that touch share a bend; where several start, the straightest goes on', () => {
  const at = (key, parent, head, tail) => ({key, parent, head, tail});
  const links = bendyNeighbours([at(1, 0, [0, 0, 0], [0, 1, 0]), at(2, 1, [0, 1, 0], [1, 1.1, 0]), at(3, 1, [0, 1, 0], [.1, 1.5, 0]), at(4, 3, [.4, 1.5, 0], [.4, 2, 0])]);
  assert.deepEqual([...links.values()], [{previous: null, next: 3}, {previous: null, next: null}, {previous: 1, next: null}, {previous: null, next: null}]);
  const parted = tail(3, {straight: [1]});
  assert.equal(bendyLinks(parted).get(parted.bones[0].id).next, null, 'a straight bone between two parts them');
});

test('at rest, and with no bendy bone beside it, a bendy bone moves its skin as a straight one does', () => {
  const model = tail(3), plain = tail(3, {straight: [0, 1, 2]}), p = [.15, 1.6, .05];
  assert.ok([...poseFrames(model, new Map()).values()].every(f => !f.bend));
  const alone = tail(3, {straight: [0, 2]}), pose = turned(alone, 40);
  assert.deepEqual(by(poseFrames(alone, pose), alone.bones[1], p), by(poseFrames(plain, pose), plain.bones[1], p));
});

test('a bent chain curves smoothly: joints stay, bones meet at them, and the tube keeps its thickness', () => {
  const model = tail(3), pose = turned(model, 60), frames = poseFrames(model, pose), [a, b, c] = model.bones;
  for (const bone of model.bones) for (const end of ['head', 'tail']) assert.ok(far(by(frames, bone, bone[end]), posedBy(frames, bone.id, bone[end])) < 1e-9, `${bone.name}'s ${end} stays on its joint`);
  for (const [one, other, y] of [[a, b, 1], [b, c, 2]]) for (const p of [[.15, y, 0], [-.15, y, 0], [0, y, .15]]) assert.ok(far(by(frames, one, p), by(frames, other, p)) < 1e-9, `${one.name} and ${other.name} meet`);
  // The steepest turn between two places a twentieth of a bone apart: spread out, where a straight chain turns 60° at once.
  const boneAt = y => model.bones[Math.min(2, Math.floor(y))], line = [];
  for (let y = 0; y <= 3 + 1e-9; y += .05) line.push(by(frames, boneAt(y - 1e-9 < 0 ? 0 : y - 1e-9), [0, y, 0]));
  const way = line.slice(1).map((q, i) => Math.atan2(q[1] - line[i][1], q[0] - line[i][0]) * 180 / Math.PI);
  assert.ok(Math.max(...way.slice(1).map((v, i) => Math.abs((v - way[i] + 540) % 360 - 180))) < 12, 'no sharp corner');
  for (let y = .1; y < 3; y += .1) assert.ok(Math.abs(far(by(frames, boneAt(y), [.15, y, 0]), by(frames, boneAt(y), [-.15, y, 0])) - .3) < 1e-6, `as thick at ${y.toFixed(1)}`);
});

test('ease 0 at a joint keeps that end straight; more ease bends further along', () => {
  const lean = ease => { const model = tail(2); setBendy(model.bones[0], {easeOut: ease}); const frames = poseFrames(model, turned(model, 90)); return Math.abs(by(frames, model.bones[0], [0, .5, 0])[0]); };
  assert.ok(lean(0) < 1e-9);
  assert.ok(lean(.5) > .01 && lean(1) > lean(.5) && lean(2) > lean(1));
});

test('the figure carries the setting on its bone, for the stage', () => {
  const model = tail(2, {straight: [1]}), {figure} = modelToFigure(model);
  assert.deepEqual(figure.segments.find(s => s.name === 'Tail 1')._stykBendy, {segments: 8});
  assert.equal(figure.segments.find(s => s.name === 'Tail 2')._stykBendy, undefined);
  assert.deepEqual(readModel(figure._styk.modelSource).bones[0].bendy, {segments: 8});
});

test('the stage curves a model exactly as the Pose preview does', {skip: !engineBuilt && 'the engine is not built'}, async () => {
  for (const linear of [false, true]) {
    const source = tail(4, {segments: 6});
    setBendy(source.bones[1], {easeIn: .4, easeOut: 1.6});
    if (linear) source.preserveVolume = false;
    const stage = stageOf(source), {points, skin} = stageVertices(stage), model = stage.model;
    const pose = new Map(model.bones.map((b, i) => [b.id, axisAngle([.3 * i, .5, 1 - .2 * i], .35 + .2 * i)]));
    const frames = poseFrames(model, pose), {positions} = await evaluateOnStage(stage, pose);
    assert.ok(model.bones.every(b => frames.get(b.id).bend), 'every bone curves');
    let most = 0;
    points.forEach((p, v) => { const q = toFigure(sub(posedPoint(frames, skin, v, p, linear ? 'linear' : undefined), stage.origin)); most = Math.max(most, Math.hypot(q[0] - positions[v * 2], q[1] - positions[v * 2 + 1])); });
    assert.ok(most < .001, `${most} pixels apart at most`);
  }
});
