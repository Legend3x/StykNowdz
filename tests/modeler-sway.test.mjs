import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyModel, addPart, readModel} from '../src/modeler/model.mjs';
import {baseCharacter} from '../src/modeler/primitives.mjs';
import {baseCharacterSkeleton, addBone, setSway, swayOf, swayCollides, setSwayCollide, symmetrizeBones, SWAYS} from '../src/modeler/armature.mjs';
import {validateSpatialMesh} from '../src/spatial-mesh.mjs';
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

test('a swaying bone stays out of the body unless turned off: the stage gets it, the bones below it and the body', () => {
  const {model, cape} = caped('soft');
  const tip = addBone(model, {name: 'Cape tip', head: cape.tail, tail: [0, cape.tail[1] - .3, -.22], parent: cape.id});
  assert.equal(swayCollides(cape), true, 'on by default');
  assert.equal(swayCollides(tip), false, 'a bone that does not sway does not keep out');
  const {figure} = modelToFigure(model), hair = figure._styk.spatialMesh.hair, id = name => figure.segments.find(s => s.name === name).segment_id;
  assert.deepEqual(hair.bones, [id('Cape'), 0, 1, id('Cape tip'), id('Cape'), 0], 'the cape keeps out and its tip follows it');
  assert.ok(hair.colliders.length >= 4 && hair.colliders.every((v, i) => i % 2 ? v > 0 : v !== id('Cape') && v !== id('Cape tip')), 'the body, not the cape');
  validateSpatialMesh(figure);
  const broken = structuredClone(figure); broken._styk.spatialMesh.hair.bones[4] = 999999;
  assert.throws(() => validateSpatialMesh(broken), 'a parent that is not in the list');
  // Turned off: only "off" is stored, and nothing keeps out.
  setSwayCollide(cape, false);
  assert.equal(readModel(JSON.parse(JSON.stringify(model))).bones.find(b => b.name === 'Cape').swayCollide, false);
  assert.equal(modelToFigure(model).figure._styk.spatialMesh.hair, undefined);
  setSwayCollide(cape, true);
  assert.equal(cape.swayCollide, undefined);
  // Symmetrize copies it with the Sway.
  const sym = emptyModel(); addPart(sym, baseCharacter()[0]);
  const left = addBone(sym, {name: 'Hair.L', head: [.1, 1.6, 0], tail: [.15, 1.3, 0]});
  setSway(left, 'soft'); setSwayCollide(left, false); symmetrizeBones(sym);
  assert.equal(sym.bones.find(b => b.name === 'Hair.R').swayCollide, false);
});

test('while posing, a swaying cape’s joint is where it is keyed: keys never take in the swing', {skip: !engineBuilt}, async () => {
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
  // The engine draws the swing on the stage, in playback and in exports (styk-eval tests/sway.rs and tests/spatial.rs); the
  // pose the handles show and new keys are made from is the pose as keyed.
  const swaying = stage('soft'), still = stage(null);
  assert.ok(swaying.cape > 0);
  for (const t of [0, 8, 14, 30]) assert.equal(angleOf(swaying.editor, t, swaying.cape), angleOf(still.editor, t, still.cape), `tick ${t}`);
  assert.equal(swaying.editor.serialize().figure_types[0].segments[swaying.cape]._stykSway, 'soft', 'the mark survives in the document');
});

test('Bake into keys writes the cape’s swing into its keys, which the pose then shows; undo takes it out', {skip: !engineBuilt}, async () => {
  const {ownedEditorFor} = await import('./support/owned-editor.mjs');
  const stage = sway => {
    const {model} = caped(sway);
    const {document} = modelDocument(model);
    const report = {...emptyDocument(), ...document};
    const base = document.keyframes[0], at = x => ({...structuredClone(base), duration_raw: 6, objects: base.objects.map(o => ({...structuredClone(o), root_x: x, root_y: 300}))});
    // On a layer the last key ends the animation: held keys after the run give the swing time to settle.
    report.keyframes = [at(100), at(100), ...Array.from({length: 6}, () => at(340))];
    const editor = ownedEditorFor({demo: false, layerTimeline: true}, report);
    editor.select(base.objects[0].unique_id);
    return {editor, cape: document.figure_types[0].segments.findIndex(s => s.name === 'Cape')};
  };
  const angleOf = (editor, tick, index) => {
    editor.seek(tick, {allowBeyondEnd: true});
    const pose = editor.evaluatedFrame.objects.find(o => o.figure_type_id === editor.report.figure_types[0].figure_type_id);
    assert.ok(pose, `a pose at tick ${tick} of ${editor.totalTicks}: ${JSON.stringify(editor.layerFrameKeys?.(editor.layerForUid?.(editor.selectedUid))?.map(k => k.tick))}`);
    return pose.angles[index];
  };
  const {editor, cape} = stage('soft'), still = stage(null);
  const keyed = tick => angleOf(still.editor, tick, still.cape);
  assert.equal(angleOf(editor, 14, cape), keyed(14), 'before the bake the pose is as keyed');
  assert.equal(editor.bakeSway({every: 2}), true);
  const swung = [8, 10, 14, 20].map(t => Math.abs(angleOf(editor, t, cape) - keyed(t)));
  assert.ok(Math.max(...swung) > .02, `the pose now holds the swing: ${swung}`);
  angleOf(editor, 14, cape);
  const baked = editor.evaluatedFrame.objects.find(o => o.angles)._stykSwayBaked;
  assert.ok(baked, 'and is marked so the swing is not added again');
  assert.ok(baked.before.length >= 2 && baked.before.every((v, i) => i % 2 || v === cape || Number.isInteger(v)), 'remembering the angles the swing changed');
  assert.equal(editor.bakeSway({every: 2}), false, 'a baked character is not baked twice');
  // The scene's wind is not baked in: it keeps blowing the baked keys live, so a change to it still shows.
  const windy = stage('soft');
  windy.editor.updateProject({_stykWind: {strength: 30, angle: 90, gust: 0}}, {label: 'Wind'});
  assert.equal(windy.editor.bakeSway({every: 2}), true);
  for (const t of [8, 14, 20]) assert.equal(angleOf(windy.editor, t, windy.cape), angleOf(editor, t, cape), `the same keys with or without wind at tick ${t}`);
  // Back to live sway takes the bake out without undoing what came after it: here, a later move of the whole figure.
  editor.seek(20);
  const moved = editor.evaluatedFrame.objects.find(o => o.angles).root_x + 25;
  editor.updateObject({root_x: moved});
  assert.equal(editor.unbakeSway(), true);
  assert.equal(angleOf(editor, 14, cape), keyed(14), 'the cape is as keyed again');
  assert.ok(!editor.evaluatedFrame.objects.find(o => o.angles)._stykSwayBaked, 'and swings live');
  editor.seek(20);
  assert.equal(editor.evaluatedFrame.objects.find(o => o.angles).root_x, moved, 'the later move stays');
  assert.equal(editor.unbakeSway(), false, 'nothing left to take out');
  editor.undo(); editor.undo();
  assert.equal(editor.bakeSway({every: 2}), false, 'undone twice: baked again');
  editor.undo();
  assert.equal(angleOf(editor, 14, cape), keyed(14), 'undo takes the bake out');
  assert.ok(!editor.evaluatedFrame.objects.find(o => o.angles)._stykSwayBaked);
  assert.throws(() => editor.bakeSway({every: 5}));
  assert.equal(stage(null).editor.bakeSway({every: 0}), false, 'a character with no swaying bones has nothing to bake');
});

test('the scene’s wind is a project setting with undo, kept within range', {skip: !engineBuilt}, async () => {
  const {ownedEditorFor} = await import('./support/owned-editor.mjs');
  const editor = ownedEditorFor({demo: false});
  editor.updateProject({_stykWind: {strength: 12, angle: 180, gust: 40}}, {label: 'Wind'});
  assert.deepEqual(editor.report._stykWind, {strength: 12, angle: 180, gust: 40});
  assert.throws(() => editor.updateProject({_stykWind: {strength: 500}}));
  assert.throws(() => editor.updateProject({_stykWind: {strength: 5, howling: true}}));
  editor.updateProject({_stykWind: {...editor.report._stykWind, gust: 0}}, {label: 'Wind'});
  assert.equal(editor.report._stykWind.gust, 0);
  editor.undo(); editor.undo();
  assert.equal(editor.report._stykWind, undefined, 'undo: no wind');
  // Where it blows from: a spot and its reach.
  editor.updateProject({_stykWind: {strength: 10, x: 120, y: 80, reach: 300}}, {label: 'Wind'});
  assert.deepEqual(editor.report._stykWind, {strength: 10, x: 120, y: 80, reach: 300});
  assert.throws(() => editor.updateProject({_stykWind: {reach: -5}}));
});

test('on a layer timeline the wind is keyed on the Scene track and holds until the next key', {skip: !engineBuilt}, async () => {
  const {ownedEditorFor} = await import('./support/owned-editor.mjs');
  const {sceneWind, setWind} = await import('../src/scene-wind.mjs');
  const editor = ownedEditorFor({layerTimeline: true});
  const scene = () => editor.report._styk.layerSheet.tracks.scene;
  const at = tick => { editor.seek(tick); return sceneWind(editor).strength; };
  const why = () => JSON.stringify({total: editor.totalTicks, keys: (scene()?.keys ?? []).map(key => ({tick: key.tick, interpolation: key.interpolation, empty: key.empty})), end: scene()?.end});
  editor.seek(0);
  setWind(editor, {strength: 12, angle: 90});
  assert.deepEqual(sceneWind(editor), {strength: 12, angle: 90, gust: 0, x: 0, y: 0, reach: 0}, 'the wind on show is the key’s');
  assert.equal(editor.report._stykWind, undefined, 'not the project’s');
  assert.equal(at(4), 12, `held after its key: ${why()}`);
  editor.seek(6);
  assert.equal(editor.setSceneWind({strength: 3, angle: 0, gust: 50}), true);
  assert.equal(at(6), 3, `a later key: ${why()}`);
  assert.equal(at(8), 3);
  assert.equal(at(2), 12, 'the first key keeps its own');
  assert.throws(() => editor.setSceneWind({strength: 500}), 'kept within range');
  assert.throws(() => editor.setSceneWind({reach: 10}), 'a spot is the project’s');
  editor.undo();
  assert.equal(at(8), 12, `undo takes the later key out: ${why()}`);
  // The spot is the project's, and starts at the middle of the stage.
  setWind(editor, {reach: 200});
  assert.deepEqual([editor.report._stykWind.x, editor.report._stykWind.y, editor.report._stykWind.reach], [Math.round(editor.report.canvas_width / 2), Math.round(editor.report.canvas_height / 2), 200]);
  assert.equal(sceneWind(editor).reach, 200);
});
