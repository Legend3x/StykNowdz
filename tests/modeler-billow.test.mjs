import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyModel, addPart, readModel, evaluatePart, BILLOWS} from '../src/modeler/model.mjs';
const evaluateParts = (model, part) => evaluatePart(part).verts;
import {baseCharacter} from '../src/modeler/primitives.mjs';
import {baseCharacterSkeleton} from '../src/modeler/armature.mjs';
import {modelToFigure} from '../src/modeler/export-figure.mjs';
import {validateSpatialMesh} from '../src/spatial-mesh.mjs';

/** The Base character with her head set to billow. */
function cloudy(billow = 'gentle') {
  const model = emptyModel(); model.name = 'Kara';
  for (const p of baseCharacter()) addPart(model, p);
  baseCharacterSkeleton(model);
  const head = model.parts.find(p => /head/i.test(p.name)) ?? model.parts[0];
  if (billow) head.billow = billow;
  return {model, head};
}

test('Billow is a part setting: Gentle or Strong, off is not stored', () => {
  assert.deepEqual(BILLOWS, ['gentle', 'strong']);
  const {model, head} = cloudy('strong');
  assert.equal(readModel(JSON.parse(JSON.stringify(model))).parts.find(p => p.id === head.id).billow, 'strong', 'a saved model keeps it');
  const broken = JSON.parse(JSON.stringify(model)); broken.parts.find(p => p.id === head.id).billow = 'fluffy';
  assert.equal(readModel(broken).parts.find(p => p.id === head.id).billow, undefined);
});

test('on the stage a billowing part’s vertices carry how far, how big and how fast they churn; the rest none', () => {
  const {model, head} = cloudy('gentle');
  const {figure} = modelToFigure(model), mesh = figure._styk.spatialMesh, count = mesh.positions.length / 3;
  assert.equal(mesh.billow.length, count * 3);
  const group = mesh.groups.find(g => g.name === head.name), corners = new Set();
  for (let t = group.start; t < group.start + group.count; t++) for (let k = 0; k < 3; k++) corners.add(mesh.indices[t * 3 + k]);
  const of = v => mesh.billow.slice(v * 3, v * 3 + 3);
  for (const v of corners) { const [amount, lump, speed] = of(v); assert.ok(amount > 0 && lump > amount && speed > 0, `vertex ${v}: ${of(v)}`); }
  const others = Array.from({length: count}, (_, v) => v).filter(v => !corners.has(v));
  assert.ok(others.some(v => of(v).every(n => n === 0)), 'the other parts stay still');
  validateSpatialMesh(figure);
  const strong = modelToFigure(cloudy('strong').model).figure._styk.spatialMesh;
  const first = [...corners][0];
  assert.ok(strong.billow[first * 3] > mesh.billow[first * 3], 'Strong churns farther than Gentle');
  assert.equal(modelToFigure(cloudy(null).model).figure._styk.spatialMesh.billow, undefined, 'nothing billows: nothing stored');
  const bad = structuredClone(figure); bad._styk.spatialMesh.billow = bad._styk.spatialMesh.billow.slice(1);
  assert.throws(() => validateSpatialMesh(bad));
});

test('Puffs: a part that sheds them gets round blobs of its colour, a few or many, for the engine to place', () => {
  const {model, head} = cloudy(null);
  head.puffs = 'few';
  assert.equal(readModel(JSON.parse(JSON.stringify(model))).parts.find(p => p.id === head.id).puffs, 'few');
  const mesh = modelToFigure(model).figure._styk.spatialMesh, count = mesh.positions.length / 3;
  assert.equal(mesh.puffs.length, 7);
  const [from, n, start, blobs, per, size, many] = mesh.puffs;
  assert.deepEqual([blobs, many], [6, 0]);
  assert.ok(n > 0 && from + n <= start && start + blobs * per <= count && per >= 4 && size > 0);
  const part = mesh.groups.find(g => g.name === head.name), puffGroups = mesh.groups.filter(g => g.name === `${head.name} puff`);
  assert.equal(puffGroups.length, blobs, 'one surface a blob');
  const colour = mesh.materials[part.start];
  assert.ok(puffGroups.every(g => mesh.materials.slice(g.start, g.start + g.count).every(m => m === colour)), 'of the part’s colour');
  validateSpatialMesh(modelToFigure(model).figure);
  head.puffs = 'many';
  assert.equal(modelToFigure(model).figure._styk.spatialMesh.puffs[3], 12);
  const broken = modelToFigure(model).figure; broken._styk.spatialMesh.puffs[2] = count;
  assert.throws(() => validateSpatialMesh(broken));
  head.puffs = 'lots';
  assert.equal(readModel(JSON.parse(JSON.stringify(model))).parts.find(p => p.id === head.id).puffs, undefined);
});

test('Cloth: a cape’s points go to the stage pinned where they touch the body, with its outline following and the bones it stays out of', async () => {
  const {cube} = await import('../src/modeler/primitives.mjs');
  const {model} = cloudy(null);
  // A thin cape hanging down her back from the shoulders.
  const back = Math.min(...model.parts.flatMap(p => evaluateParts(model, p).map(v => v[2])));
  const cape = addPart(model, {name: 'Cape', mesh: cube(1), position: [0, 1.05, back - .02], scale: [.4, .6, .01]});
  cape.cloth = 'silk'; cape.outline = {on: true, thickness: .01, color: 9};
  assert.equal(readModel(JSON.parse(JSON.stringify(model))).parts.find(p => p.id === cape.id).cloth, 'silk');
  const {figure} = modelToFigure(model), mesh = figure._styk.spatialMesh, cloth = mesh.cloth;
  assert.equal(cloth.kind, 0, 'silk');
  const group = mesh.groups.find(g => g.name === 'Cape'), corners = new Set();
  for (let t = group.start; t < group.start + group.count; t++) for (let k = 0; k < 3; k++) corners.add(mesh.indices[t * 3 + k]);
  assert.deepEqual(new Set(cloth.vertices), corners, 'the cape’s points');
  assert.ok(cloth.pinned.some(p => p === 1) && cloth.pinned.some(p => p === 0), 'some pinned, some free');
  const y = v => mesh.positions[v * 3 + 1];
  const pinnedY = cloth.vertices.filter((_, i) => cloth.pinned[i]).map(y), freeY = cloth.vertices.filter((_, i) => !cloth.pinned[i]).map(y);
  assert.ok(Math.min(...pinnedY) <= Math.max(...freeY), 'pinned near the body');
  assert.equal(cloth.follow.length, cloth.vertices.length * 2, 'its outline follows it point for point');
  assert.ok(cloth.colliders.length >= 4 && cloth.colliders.every((v, i) => i % 2 ? v > 0 : figure.segments.some(s => s.segment_id === v)));
  validateSpatialMesh(figure);
  const bad = structuredClone(figure); bad._styk.spatialMesh.cloth.pinned.pop();
  assert.throws(() => validateSpatialMesh(bad));
  cape.cloth = 'wool';
  assert.equal(readModel(JSON.parse(JSON.stringify(model))).parts.find(p => p.id === cape.id).cloth, undefined);
});

test('Cloth: the body it stays out of is as thick as the body’s outside, with a gap of half a cloth edge', async () => {
  const {clothOf} = await import('../src/modeler/export-figure.mjs');
  // An arm: a ring of points 0.1 round a bone up the y axis, all moved by it, and a sleeve whose edges are 0.2 long.
  const ring = [];
  for (let y = 0; y <= 1; y += .25) for (let k = 0; k < 8; k++) ring.push([.1 * Math.cos(k * Math.PI / 4), y, .1 * Math.sin(k * Math.PI / 4)]);
  const weights = {weights: ring.flatMap(() => [1, 0, 0, 0]), bones: ring.flatMap(() => [5, 0, 0, 0])};
  const sleeve = {verts: [[.15, 0, 0], [.15, .2, 0], [.15, .2, .2]], faces: [{v: [0, 1, 2]}]};
  const cloth = clothOf([{mesh: sleeve, from: 0, outline: -1, part: {cloth: 'cotton'}}], [{mesh: {verts: ring}, weights}],
    [{id: 5, head: [0, 0, 0], tail: [0, 1, 0]}], new Map([[5, {segment_id: 9}]]), p => p);
  assert.equal(cloth.colliders[0], 9);
  const edge = [.2, .2, Math.hypot(.2, .2)].sort((a, b) => a - b)[1];
  assert.ok(Math.abs(cloth.colliders[1] - (.1 + edge / 2)) < 1e-6, `the arm's outside and a gap: ${cloth.colliders[1]}`);
});
