import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyModel, addPart, readModel} from '../src/modeler/model.mjs';
import {baseCharacter} from '../src/modeler/primitives.mjs';
import {baseCharacterSkeleton, addBone, setSway, swayOf, symmetrizeBones, SWAYS} from '../src/modeler/armature.mjs';
import {modelToFigure, modelDocument} from '../src/modeler/export-figure.mjs';
import {emptyDocument} from '../src/demo.mjs';
import {engineBuilt} from './support/engine-node.mjs';

/** The Base character with a cape bone hanging down her back from the chest. */
function caped(sway = 'soft') {
  const model = emptyModel(); model.name = 'Hero';
  for (const p of baseCharacter()) addPart(model, p);
  baseCharacterSkeleton(model);
  const chest = model.bones.find(b => /chest|spine/i.test(b.name)) ?? model.bones[0];
  const cape = addBone(model, {name: 'Cape', head: [0, chest.tail[1], -.12], tail: [0, chest.tail[1] - .6, -.2], parent: chest.id});
  setSway(cape, sway);
  return {model, cape};
}

test('Sway is a bone setting: off is not stored, only the three feels are kept', () => {
  const {model, cape} = caped('medium');
  assert.equal(swayOf(cape), 'medium');
  setSway(cape, 'wobbly'); assert.equal(cape.sway, undefined, 'an unknown feel is off');
  setSway(cape, ''); assert.equal(swayOf(cape), null);
  assert.deepEqual(SWAYS, ['soft', 'medium', 'stiff']);
  setSway(cape, 'stiff');
  const read = readModel(JSON.parse(JSON.stringify(model)));
  assert.equal(read.bones.find(b => b.name === 'Cape').sway, 'stiff', 'a saved model keeps it');
  const broken = JSON.parse(JSON.stringify(model)); broken.bones.find(b => b.name === 'Cape').sway = 'floppy';
  assert.equal(readModel(broken).bones.find(b => b.name === 'Cape').sway, undefined);
});

test('Symmetrize copies a side bone’s Sway to the other side', () => {
  const model = emptyModel();
  addPart(model, baseCharacter()[0]);
  const left = addBone(model, {name: 'Hair.L', head: [.1, 1.6, 0], tail: [.15, 1.3, 0]});
  setSway(left, 'soft');
  symmetrizeBones(model);
  assert.equal(swayOf(model.bones.find(b => b.name === 'Hair.R')), 'soft');
});

test('on the stage a swaying bone’s joint is marked for the engine; the rest are not', () => {
  const {model} = caped('soft');
  const {figure} = modelToFigure(model);
  const marked = figure.segments.filter(s => s._stykSway);
  assert.deepEqual(marked.map(s => [s.name, s._stykSway]), [['Cape', 'soft']]);
  // Its turn and tilt controls are not marked: the engine sways them through the bone.
  assert.ok(!figure.segments.some(s => /^Cape (turn|tilt)$/.test(s.name) && s._stykSway));
});

test('the engine swings a swaying cape behind a character who runs, and leaves her pose as keyed', {skip: !engineBuilt}, async () => {
  const {ownedEditorFor} = await import('./support/owned-editor.mjs');
  const angleOf = (editor, tick, index) => { editor.seek(tick, {allowBeyondEnd: true}); return editor.evaluatedFrame.objects[0].angles[index]; };
  const stage = sway => {
    const {model} = caped(sway);
    const {document} = modelDocument(model);
    const report = {...emptyDocument(), ...document};
    const base = document.keyframes[0], at = x => ({...structuredClone(base), duration_raw: 6, objects: base.objects.map(o => ({...structuredClone(o), root_x: x, root_y: 300}))});
    // Still, then running right 40 pixels a tick for 6 ticks, then still.
    report.keyframes = [at(100), at(100), {...at(340), duration_raw: 40}];
    return {editor: ownedEditorFor({demo: false}, report), cape: document.figure_types[0].segments.findIndex(s => s.name === 'Cape')};
  };
  const swaying = stage('soft'), still = stage(null);
  assert.ok(swaying.cape > 0);
  const keyed = [], swung = [];
  for (let t = 0; t < 40; t++) { keyed.push(angleOf(still.editor, t, still.cape)); swung.push(angleOf(swaying.editor, t, swaying.cape)); }
  for (let t = 0; t < 7; t++) assert.ok(Math.abs(swung[t] - keyed[t]) < 1e-9, `standing still nothing sways (tick ${t})`);
  const most = Math.max(...swung.map((a, t) => Math.abs(a - keyed[t])));
  assert.ok(most > .02, `running makes the cape trail: ${most}`);
  const chest = swaying.editor.evaluatedFrame.objects[0].angles.findIndex((_, i) => i !== swaying.cape);
  assert.equal(angleOf(swaying.editor, 10, chest), angleOf(still.editor, 10, chest), 'the bones that do not sway are posed as keyed');
});
