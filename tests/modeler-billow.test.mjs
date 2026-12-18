import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyModel, addPart, readModel, BILLOWS} from '../src/modeler/model.mjs';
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
