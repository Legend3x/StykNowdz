// Vertex groups beyond the bones' (src/modeler/vertex-groups.mjs): unique names, rename, remove, and painting
// a group without a bone, which moves nothing and stays out of Auto Normalize.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readModel} from '../src/modeler/model.mjs';
import {partWeights, completeSkin} from '../src/modeler/armature.mjs';
import {evaluatePart} from '../src/modeler/model.mjs';
import {addGroup, renameGroup, removeGroup, uniqueGroupName, vertexGroups, groupName, setGroupLock} from '../src/modeler/vertex-groups.mjs';
import {startStroke, paintPoint, mirrorBone} from '../src/modeler/weight-paint.mjs';
import {setStoredWeights} from '../src/modeler/weight-manager.mjs';
import {cleanPairs} from '../src/modeler/weight-tools.mjs';

const juniper = async () => readModel((await import('../src/modeler/examples/juniper.mjs')).default);
const named = (model, kind, name) => model[kind].find(x => x.name === name);
const weight = (pairs, id) => pairs?.find(([b]) => b === id)?.[1] ?? 0;
const near = (a, b, why, eps = 1e-4) => assert.ok(Math.abs(a - b) < eps, `${why}: ${a} is not ${b}`);

test('Group names are unique among every group, bones\' included, Blender\'s way (.001, .002…)', async () => {
  const model = await juniper();
  assert.equal(uniqueGroupName(model, 'Mask'), 'Mask');
  assert.equal(uniqueGroupName(model, 'Chest'), 'Chest.001', 'a bone\'s name is taken');
  const a = addGroup(model, 'Mask'), b = addGroup(model, 'Mask'), c = addGroup(model, 'Mask.001');
  assert.deepEqual([a.name, b.name, c.name], ['Mask', 'Mask.001', 'Mask.002']);
  assert.equal(addGroup(model, '   ').name, 'Group', 'a blank name is Group');
  assert.equal(renameGroup(model, b.id, 'Mask.001'), 'Mask.001', 'renaming to its own name keeps it');
  assert.equal(renameGroup(model, b.id, 'Mask'), 'Mask.001', 'renaming onto another\'s name gets a number (its own is free)');
  assert.equal(renameGroup(model, a.id, 'Mask.002'), 'Mask.003', 'the next free number');
  assert.equal(renameGroup(model, b.id, 'Belly'), 'Belly');
  assert.equal(groupName(model, vertexGroups(model).find(g => g.id === b.id)), 'Belly', 'the model keeps the new name');
  assert.equal(groupName(model, vertexGroups(model).find(g => g.id === a.id)), 'Mask.003', 'and the other one\'s');
  const chest = named(model, 'bones', 'Chest').id;
  assert.equal(renameGroup(model, chest, 'Torso group'), null, 'a bone\'s group is named by its bone');
  assert.equal(groupName(model, vertexGroups(model).find(g => g.id === chest)), 'Chest');
});

test('Removing a group takes its weights off every part and leaves the rest; a bone\'s group can\'t be removed', async () => {
  const model = await juniper(), mask = addGroup(model, 'Mask'), keep = addGroup(model, 'Keep');
  const torso = named(model, 'parts', 'Torso'), head = named(model, 'parts', 'Head'), chest = named(model, 'bones', 'Chest').id;
  setStoredWeights(torso.mesh, 0, [[chest, 1], [mask.id, .5]]);
  setStoredWeights(torso.mesh, 1, [[mask.id, .7]]);
  setStoredWeights(head.mesh, 2, [[mask.id, .2], [keep.id, .3]]);
  assert.equal(removeGroup(model, chest), null);
  assert.equal(removeGroup(model, mask.id), 3, 'three points lose a weight');
  assert.ok(!vertexGroups(model).some(g => g.id === mask.id), 'the group is gone');
  assert.deepEqual(torso.mesh.vdata.skin[0], [[chest, 1]], 'the bone\'s weight stays');
  assert.equal(torso.mesh.vdata.skin[1], undefined, 'a point that had only the group goes back to automatic');
  assert.deepEqual(head.mesh.vdata.skin[2], [[keep.id, .3]], 'another group stays');
  assert.equal(removeGroup(model, mask.id), null, 'already gone');
});

test('Painting a group without a bone changes only it: the bones keep their weights, Auto Normalize leaves it out', async () => {
  for (const autoNormalize of [true, false]) {
    const model = await juniper(); if (!autoNormalize) model.weightPaint = {autoNormalize: false};
    const mask = addGroup(model, 'Mask'), torso = named(model, 'parts', 'Torso');
    const stroke = startStroke(model, torso, mask.id), before = structuredClone(stroke.skin);
    let changed = 0;
    for (let v = 0; v < torso.mesh.verts.length; v++) changed += paintPoint(stroke, v, 'draw', .6, {value: 1});
    assert.equal(changed, torso.mesh.verts.length, 'every point took some of the mask');
    for (let v = 0; v < torso.mesh.verts.length; v++) {
      near(weight(stroke.skin[v], mask.id), .6, `point ${v} mask`);
      for (const [b, w] of before[v] ?? []) near(weight(stroke.skin[v], b), w, `point ${v} bone ${b} untouched (Auto Normalize ${autoNormalize})`, 1e-5);
    }
    // Deformation ignores it: the same bones and weights as before painting.
    const mesh = evaluatePart(torso), skin = partWeights(model, mesh, torso);
    assert.ok(![...skin.bones].includes(mask.id), 'the mask never reaches deformation');
    // Painting a bone afterwards leaves the mask as it is.
    const chest = named(model, 'bones', 'Chest').id, bones = startStroke(model, torso, chest);
    for (let v = 0; v < torso.mesh.verts.length; v++) paintPoint(bones, v, 'draw', 1, {value: .3});
    for (let v = 0; v < torso.mesh.verts.length; v++) near(weight(bones.skin[v], mask.id), .6, `point ${v} mask kept while painting Chest`);
  }
});

test('A locked group without a bone can\'t be painted; groups named for a side mirror by name', async () => {
  const model = await juniper(), left = addGroup(model, 'Mask.L'), right = addGroup(model, 'Mask.R'), middle = addGroup(model, 'Belly');
  assert.equal(mirrorBone(model, left.id), right.id);
  assert.equal(mirrorBone(model, right.id), left.id);
  assert.equal(mirrorBone(model, middle.id), middle.id, 'no side: itself');
  const arm = named(model, 'bones', 'UpperArm.L').id;
  assert.equal(mirrorBone(model, arm), named(model, 'bones', 'UpperArm.R').id, 'bones as before');
  setGroupLock(model, left.id, true);
  const stroke = startStroke(model, named(model, 'parts', 'Torso'), left.id);
  assert.equal(paintPoint(stroke, 0, 'draw', 1, {value: 1}), false, 'locked');
});

test('Clean closes up only the bones; a group without a bone keeps its own weight', () => {
  const bones = new Set([1, 2, 3]);
  const cleaned = cleanPairs([[1, .7], [2, .29], [3, .01], [9, .4]], {limit: .02, normalize: true, deform: bones});
  near(weight(cleaned, 9), .4, 'the mask keeps its weight');
  near(weight(cleaned, 1) + weight(cleaned, 2), 1, 'the bones fill the point again');
  assert.equal(weight(cleaned, 3), 0);
});

test('Groups without a bone, their names, locks and weights, are saved with the model and read back', async () => {
  const model = await juniper(), mask = addGroup(model, 'Mask'), torso = named(model, 'parts', 'Torso');
  setGroupLock(model, mask.id, true);
  const stroke = startStroke(model, torso, mask.id);
  setGroupLock(model, mask.id, false);
  const unlocked = startStroke(model, torso, mask.id);
  assert.equal(paintPoint(stroke, 3, 'draw', 1, {value: .8}), false, 'the stroke began locked');
  assert.ok(paintPoint(unlocked, 3, 'draw', 1, {value: .8}));
  setGroupLock(model, mask.id, true);
  const back = readModel(JSON.parse(JSON.stringify(model)));
  const group = vertexGroups(back).find(g => g.id === mask.id);
  assert.deepEqual(group, {id: mask.id, name: 'Mask', lock: true});
  near(weight(completeSkin(back, back.parts.find(q => q.name === 'Torso'))[3], mask.id), .8, 'its weight');
});
