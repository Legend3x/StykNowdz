import test from 'node:test';
import assert from 'node:assert/strict';
import {PART_AUTO, PART_NONE, findsNoHairToBurn, findsNothingToMove, modelParts, movedParts, partKey} from '../src/vfx-surge.mjs';

const figure = {figure_type_id: 7, _styk: {spatialMesh: {groups: ['Face', 'Hair', 'Hair outline', 'Cape', 'Cape inside', 'Cape outline', 'Coat tail', 'Mantle'].map(name => ({name, start: 0, count: 1}))}}};

test('a model\'s parts are listed once each, and a part keeps its key', () => {
  assert.deepEqual(modelParts(figure), ['Face', 'Hair', 'Cape', 'Coat tail', 'Mantle']);
  assert.deepEqual(modelParts({_styk: {}}), [], 'a figure drawn in 2D has none');
  // The engine's keys for the same names (styk-eval surge.rs): a saved part is the one it moves.
  assert.deepEqual(['Hair', 'coat tail', 'Плащ'].map(partKey), [1424250329, 1046181816, 1934421075]);
});

test('Auto finds hair and capes by name; a picked part is that part alone', () => {
  const names = modelParts(figure);
  assert.deepEqual(movedParts(names, 'hairPart', PART_AUTO), ['Hair']);
  assert.deepEqual(movedParts(names, 'capePart', PART_AUTO), ['Cape', 'Coat tail']);
  assert.deepEqual(movedParts(names, 'capePart', PART_NONE), []);
  assert.deepEqual(movedParts(names, 'capePart', partKey('Mantle')), ['Mantle']);
});

test('the panel says when there is nothing to move', () => {
  const editor = {evaluatedFrame: {objects: [{unique_id: 1, figure_type_id: 7}, {unique_id: 2, figure_type_id: 8}]}, report: {figure_types: [figure, {figure_type_id: 8, _styk: {}}]}};
  const params = {hair: 1, hairPart: PART_AUTO, capePart: PART_AUTO}, finds = (uid, set = {}) => findsNothingToMove(editor, {kind: 'figure', uid}, {...params, ...set});
  assert.equal(finds(1), false);
  assert.equal(finds(1, {hairPart: PART_NONE, capePart: PART_NONE}), true);
  assert.equal(finds(2), true, 'a 2D figure has no such parts');
  assert.equal(finds(2, {hair: 0}), false, 'off, there is nothing to say');
});

test('the panel says when there is no hair to burn on a 3D model; a stick figure burns the top of its head', () => {
  const editor = {evaluatedFrame: {objects: [{unique_id: 1, figure_type_id: 7}, {unique_id: 2, figure_type_id: 8}]}, report: {figure_types: [figure, {figure_type_id: 8, _styk: {}}]}};
  const finds = (uid, set = {}, type = 'fire') => findsNoHairToBurn(editor, {kind: 'figure', uid}, {type, params: {style: 1, hairPart: PART_AUTO, ...set}});
  assert.equal(finds(1), false);
  assert.equal(finds(1, {hairPart: PART_NONE}), true);
  assert.equal(finds(1, {hairPart: PART_NONE, style: 0}), false, 'flames need no hair');
  assert.equal(finds(1, {hairPart: PART_NONE}, 'aura'), false);
  assert.equal(finds(2), false);
});
