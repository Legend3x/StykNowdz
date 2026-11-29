// One skinning for the stage and 3D Nowdz's Pose preview (src/skinning.mjs): the preview bends a
// model exactly as the animation will, with Preserve Volume (dual quaternion) or without (linear).
import test from 'node:test';
import assert from 'node:assert/strict';
import {skinPoint, rigidDual, moveRigid, SKINNING_METHODS, DEFAULT_SKINNING} from '../src/skinning.mjs';
import {quatMultiply} from '../src/rig-spatial.mjs';
import {readModel} from '../src/modeler/model.mjs';
import {skinningMethod} from '../src/modeler/armature.mjs';
import {modelToFigure} from '../src/modeler/export-figure.mjs';
import {poseFrames, posedPoint, axisAngle} from '../src/modeler/pose.mjs';
const sub = (a, b) => a.map((v, i) => v - b[i]);

const example = async name => (await import(`../src/modeler/examples/${name}.mjs`)).default;
const close = (a, b, e = 1e-9) => a.every((v, i) => Math.abs(v - b[i]) <= e);
const motion = (q, t) => ({q, t, dual: rigidDual(q, t)});

test('the two methods, and the default', () => {
  assert.deepEqual(SKINNING_METHODS, ['dual-quaternion', 'linear']);
  assert.equal(DEFAULT_SKINNING, 'dual-quaternion');
});

test('one bone moves a point rigidly; no bones leave it where it is', () => {
  const f = motion(axisAngle([0, 0, 1], Math.PI / 2), [1, 2, 3]);
  for (const method of SKINNING_METHODS) {
    assert.ok(close(skinPoint([f], [1], [1, 0, 0], method), [1, 3, 3]));
    assert.ok(close(skinPoint([f], [.3], [1, 0, 0], method), [1, 3, 3]), 'a single weight below 1 still moves the point all the way');
    assert.deepEqual(skinPoint([], [], [4, 5, 6], method), [4, 5, 6]);
  }
});

test('weights are divided by their total, as Blender does', () => {
  const a = motion([0, 0, 0, 1], [0, 0, 0]), b = motion(axisAngle([1, 0, 0], 1.2), [0, .5, 0]), p = [.3, 1, .2];
  for (const method of SKINNING_METHODS) {
    assert.ok(close(skinPoint([a, b], [.3, .3], p, method), skinPoint([a, b], [.5, .5], p, method)), method);
    assert.ok(close(skinPoint([a, b], [.6, .2], p, method), skinPoint([a, b], [.75, .25], p, method)), method);
  }
});

test('Preserve Volume keeps a twisted joint\'s thickness; linear pinches it', () => {
  // A point 1 from the X axis, halfway between a bone at rest and one twisted half a turn about X.
  const rest = motion([0, 0, 0, 1], [0, 0, 0]), twisted = motion(axisAngle([1, 0, 0], Math.PI * .9), [0, 0, 0]), p = [0, 1, 0];
  const dq = skinPoint([rest, twisted], [.5, .5], p, 'dual-quaternion'), lin = skinPoint([rest, twisted], [.5, .5], p, 'linear');
  assert.ok(Math.abs(Math.hypot(dq[1], dq[2]) - 1) < 1e-9, 'dual quaternion: still 1 from the axis');
  assert.ok(Math.hypot(lin[1], lin[2]) < .2, `linear: pinched to ${Math.hypot(lin[1], lin[2]).toFixed(3)} (the candy wrapper)`);
});

test('dual parts match the stage\'s own formula bit for bit', () => {
  let seed = 31; const r = () => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 2 ** 32 - .5) * 20;
  for (let i = 0; i < 2000; i++) {
    const q = [r(), r(), r(), r()], l = Math.hypot(...q), u = q.map(v => v / l), t = [r(), r(), r()];
    assert.deepEqual(rigidDual(u, t), quatMultiply([...t, 0], u).map(n => n * .5));
  }
  assert.ok(close(moveRigid(motion([0, 0, 0, 1], [1, 2, 3]), [1, 1, 1]), [2, 3, 4]));
});

test('Preserve Volume is stored with the model only when off, and reaches the stage mesh', async () => {
  const model = readModel(await example('juniper'));
  assert.equal(model.preserveVolume, undefined);
  assert.equal(skinningMethod(model), 'dual-quaternion');
  assert.equal(modelToFigure(model).figure._styk.spatialMesh.skinning, undefined, 'figures made before keep the same mesh');
  const off = readModel({...model, preserveVolume: false});
  assert.equal(off.preserveVolume, false);
  assert.equal(skinningMethod(off), 'linear');
  assert.equal(modelToFigure(off).figure._styk.spatialMesh.skinning, 'linear');
  assert.equal(readModel({...model, preserveVolume: true}).preserveVolume, undefined, 'the default is not stored');
  assert.equal(readModel({...model, preserveVolume: 'no'}).preserveVolume, undefined);
});

test('the preview\'s dual quaternion with one bone is exactly that bone\'s motion', async () => {
  const model = readModel(await example('juniper')), upper = model.bones.find(b => b.name === 'UpperArm.L');
  const frames = poseFrames(model, new Map([[upper.id, axisAngle([0, 0, 1], .7)]])), skin = {bones: [upper.id, 0, 0, 0], weights: [1, 0, 0, 0]};
  const f = frames.get(upper.id), p = upper.tail, r = sub(p, f.head), turned = skinPoint([motion(f.turn, [0, 0, 0])], [1], r);
  assert.ok(close(posedPoint(frames, skin, 0, p), turned.map((v, i) => v + f.at[i]), 1e-12));
});
