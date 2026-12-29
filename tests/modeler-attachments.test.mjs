import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyModel, addPart, evaluateModel, readModel} from '../src/modeler/model.mjs';
import {baseCharacter, cube} from '../src/modeler/primitives.mjs';
import {baseCharacterSkeleton, addBone} from '../src/modeler/armature.mjs';
import {addFolder, moveToFolder} from '../src/modeler/layers.mjs';
import {attachmentsOf, attachmentPlaces, isAttachmentsName, isHandleName, gripOf, handBones, handSide} from '../src/modeler/attachments.mjs';
import {modelToFigure, toFigure} from '../src/modeler/export-figure.mjs';
import {engineBuilt} from './support/engine-node.mjs';

const box = (model, name, position, scale) => addPart(model, {name, mesh: cube(1), position, scale});
/** The Base character with a sword sheathed in a sheath at her left hip, in an Attachments folder. */
function swordAndSheath({folderName = 'Attachments'} = {}) {
  const model = emptyModel(); model.name = 'Hero';
  for (const p of baseCharacter()) addPart(model, p);
  baseCharacterSkeleton(model);
  const props = addFolder(model, {name: folderName}), sword = addFolder(model, {name: 'Sword', parent: props.id}), sheath = addFolder(model, {name: 'Sheath', parent: props.id});
  const blade = box(model, 'Blade', [.2, .675, 0], [.03, .75, .008]), grip = box(model, 'Grip', [.2, 1.125, 0], [.025, .15, .025]);
  const scabbard = box(model, 'Scabbard', [.2, .6, 0], [.06, .7, .03]);
  moveToFolder(model, [blade.id, grip.id], sword.id);
  moveToFolder(model, [scabbard.id], sheath.id);
  // A Handle's head is the grip and it points the way the prop points out of the hand.
  const swordHandle = addBone(model, {name: 'Handle', head: [.2, 1.12, 0], tail: [.2, 1.02, 0]});
  const sheathHandle = addBone(model, {name: 'Handle.001', head: [.2, .9, 0], tail: [.2, .8, 0]});
  const mouth = addBone(model, {name: 'Mouth', head: [.2, .95, 0], tail: [.2, .85, 0]});
  return {model, swordHandle, sheathHandle, mouth};
}

test('the Attachments folder, Handle and Mouth names', () => {
  for (const name of ['Attachments', 'attachment', 'Accessories', ' Accessory ']) assert.ok(isAttachmentsName(name), name);
  for (const name of ['Attachments 2', 'Props', 'Accessorize']) assert.ok(!isAttachmentsName(name), name);
  for (const name of ['Handle', 'Handle.001', 'Handle 2', 'handle_l']) assert.ok(isHandleName(name), name);
  assert.ok(!isHandleName('Handlebar'));
  assert.deepEqual(handBones(swordAndSheath().model.bones).map(b => b.name), ['Hand.L', 'Hand.R']);
  assert.deepEqual(['Hand.L', 'mixamorig:RightHand', 'hand_l', 'Hand'].map(handSide), ['L', 'R', 'L', '']);
});

test('each prop finds its own Handle and Mouth, even with the sword sheathed through the mouth', () => {
  const {model, swordHandle, sheathHandle, mouth} = swordAndSheath();
  const props = attachmentsOf(model, evaluateModel(model));
  assert.deepEqual(props.map(p => [p.name, p.handle?.id, p.mouth?.id ?? null]), [['Sword', swordHandle.id, null], ['Sheath', sheathHandle.id, mouth.id]]);
  // Dragged onto the sword's Handle in Bones, the Mouth is the sword's, whatever lies nearest.
  mouth.parent = swordHandle.id;
  assert.equal(attachmentsOf(model, evaluateModel(model))[0].mouth?.id, mouth.id);
});

test('the sheathed sword starts in the sheath, the sheath on the hips, and both can go to either hand', () => {
  const {model, swordHandle} = swordAndSheath(), props = attachmentsOf(model, evaluateModel(model));
  const body = model.bones.filter(b => !b.name.startsWith('Handle') && b.name !== 'Mouth');
  const places = attachmentPlaces(props, body), bone = id => model.bones.find(b => b.id === id).name;
  assert.deepEqual(places.map(({prop, places}) => [prop.name, places.map(p => [p.label, bone(p.bone), p.shown])]), [
    ['Sword', [['In Sheath', 'Hips', true], ['Left hand', 'Hand.L', false], ['Right hand', 'Hand.R', false]]],
    ['Sheath', [['On Hips', 'Hips', true], ['Left hand', 'Hand.L', false], ['Right hand', 'Hand.R', false]]]]);
  // In a hand, the Handle's head is the grip, pointing out the front of the fist.
  for (const place of places[0].places.slice(1)) {
    const hand = model.bones.find(b => b.id === place.bone), grip = gripOf(hand);
    assert.ok(place.pivot.every((v, k) => Math.abs(v - grip.point[k]) < 1e-9));
    assert.ok(place.direction[2] > .99, 'the base hand hangs down, so the sword points forward');
    const tail = [...applyMatrix(place.matrix, swordHandle.tail)], d = tail.map((v, k) => v - place.pivot[k]);
    assert.ok(Math.abs(Math.hypot(...d) - .1) < 1e-9 && d[2] > .099, 'the sword turns with its Handle, keeping its size');
  }
});
const applyMatrix = (m, p) => [0, 1, 2].map(r => m[r * 4] * p[0] + m[r * 4 + 1] * p[1] + m[r * 4 + 2] * p[2] + m[r * 4 + 3]);

test('on the stage the props are choices of the character, riding their own bones, and the Handle bones stay out', () => {
  const {model} = swordAndSheath(), {figure, hiddenChoices, stats} = modelToFigure(model);
  const names = figure.segments.map(s => s.name);
  assert.ok(!names.includes('Handle') && !names.includes('Handle.001') && !names.includes('Mouth'));
  assert.deepEqual(stats.props, ['Sword', 'Sheath']);
  const choices = figure.segments.filter(s => s._stykPoseChoice), groups = {};
  for (const s of choices) (groups[s._stykPoseChoice.group] ??= []).push(s._stykPoseChoice.label);
  assert.deepEqual(groups, {Sword: ['In Sheath', 'Left hand', 'Right hand'], Sheath: ['On Hips', 'Left hand', 'Right hand']});
  assert.deepEqual(choices[1]._stykAttachment, {prop: choices[1]._stykAttachment.prop, place: choices[1]._stykAttachment.place});
  assert.ok(choices.every(s => s._stykAttachment?.prop), 'the stage knows a prop’s places from a face’s choices');
  // Where it was modelled shows first; the hands are hidden until picked.
  assert.deepEqual(choices.filter(s => hiddenChoices.has(s.segment_id)).map(s => s._stykPoseChoice.label), ['Left hand', 'Right hand', 'Left hand', 'Right hand']);
  const hips = figure.segments.find(s => s.name === 'Hips'), handL = figure.segments.find(s => s.name === 'Hand.L');
  assert.equal(choices[0].parent_id, hips.segment_id); // In a hand it hangs from its grip (tests/modeler-grip.test.mjs): off the palm, turned, along the handle.
  const up = s => figure.segments.find(x => x.segment_id === s.parent_id), chain = [choices[1]];
  while (chain.at(-1) !== handL) chain.push(up(chain.at(-1)));
  assert.deepEqual(chain.slice(1, -1).map(s => s._stykGrip?.part), ['slide', 'hold', 'palm']);
  // The sword in the left hand turns about the grip.
  const grip = gripOf(model.bones.find(b => b.name === 'Hand.L')).point;
  assert.deepEqual(choices[1]._stykRig.spatial.origin, toFigure(grip));
  // Each prop's parts ride its places whole, three copies each; the character's skin uses only body bones.
  const mesh = figure._styk.spatialMesh, groupNames = mesh.groups.map(g => g.name);
  for (const part of ['Blade', 'Grip', 'Scabbard']) assert.equal(groupNames.filter(n => n === part).length, 3, part);
  const choiceIds = new Set(choices.map(s => s.segment_id)), bodyIds = new Set(figure.segments.filter(s => !s._stykPoseChoice && !s._stykGrip && !s.is_static).map(s => s.segment_id));
  for (let i = 0; i < mesh.bones.length; i++) if (mesh.weights[i] > 0) assert.ok(choiceIds.has(mesh.bones[i]) || bodyIds.has(mesh.bones[i]));
  // The model (props and their bones included) rides along for editing.
  assert.equal(readModel(figure._styk.modelSource).bones.filter(b => b.name.startsWith('Handle')).length, 2);
});

test('editing again keeps the props’ choice joints; Accessories works too; a model of props alone goes whole', () => {
  const {model} = swordAndSheath({folderName: 'Accessories'}), first = modelToFigure(model).figure;
  model.parts.find(p => p.name === 'Scabbard').scale[1] = .65;
  const again = modelToFigure(model, {previous: first}).figure, id = (f, name) => f.segments.find(s => s.name === name)?.segment_id;
  for (const s of first.segments.filter(x => x._stykPoseChoice)) assert.equal(id(again, s.name), s.segment_id, s.name);
  const lone = emptyModel(), folder = addFolder(lone, {name: 'Attachments'}), part = box(lone, 'Blade', [0, 1, 0], [.03, .8, .01]);
  moveToFolder(lone, [part.id], folder.id);
  const {figure} = modelToFigure(lone);
  assert.equal(figure.segments.filter(s => s._stykPoseChoice).length, 0);
  assert.equal(figure._styk.spatialMesh.groups.filter(g => g.name === 'Blade').length, 1);
});

test('on the stage: Sword › Right hand shows the sword in the hand, in one undo step; no face badge for props', {skip: !engineBuilt}, async () => {
  const {ownedEditorFor} = await import('./support/owned-editor.mjs');
  const {modelDocument} = await import('../src/modeler/export-figure.mjs');
  const {poseChoiceGroups} = await import('../src/rig-pose-choices.mjs');
  const {faceBadges, faceMenuItems} = await import('../src/face-badges.mjs');
  const e = ownedEditorFor({demo: false, layerTimeline: true, propertyChannels: true});
  e.importFigure(modelDocument(swordAndSheath().model).document, {position: {x: 200, y: 200}});
  const sword = () => poseChoiceGroups(e.figure, e.object).find(g => g.name === 'Sword');
  const label = () => sword().choices.find(c => c.id === sword().value)?.label;
  assert.equal(label(), 'In Sheath');
  const right = sword().choices.find(c => c.label === 'Right hand');
  assert.equal(e.setPoseChoice('Sword', right.id), true);
  assert.equal(label(), 'Right hand');
  assert.equal(poseChoiceGroups(e.figure, e.object).find(g => g.name === 'Sheath').choices.find(c => c.id === poseChoiceGroups(e.figure, e.object).find(g => g.name === 'Sheath').value)?.label, 'On Hips', 'the sheath stays where it was');
  e.undo(); assert.equal(label(), 'In Sheath');
  assert.deepEqual(faceBadges(e, p => ({x: p.x, y: p.y})), [], 'a figure whose only choices are props has no face badge');
  assert.deepEqual(faceMenuItems(e, e.selectedUid), []);
});

test('a prop let go is a figure of its own: the prop alone, in its place, standing on its grip', () => {
  const {model} = swordAndSheath();
  const props = attachmentsOf(model, evaluateModel(model)), sword = props.find(p => p.name === 'Sword');
  const whole = modelToFigure(model).figure;
  const place = whole.segments.find(s => s._stykAttachment?.prop === sword.key && s._stykPoseChoice?.label === 'Right hand')._stykAttachment.place;
  const {figure} = modelToFigure(model, {loose: {prop: sword.key, place}});
  assert.equal(figure.name, 'Sword');
  const bones = figure.segments.filter(s => s._stykRig?.spatial?.origin && s.name !== 'Figure rotation');
  assert.deepEqual(bones.map(s => s._stykAttachment), [{prop: sword.key, place}], 'one bone: the prop');
  assert.ok(bones.every(s => !s._stykPoseChoice), 'always shown, no choice');
  assert.deepEqual(bones[0]._stykRig.spatial.origin.map(v => Math.abs(v)), [0, 0, 0], 'it turns about its grip, the figure’s root');
  assert.equal(figure._styk.modelSource, undefined, 'a loose copy is not reopened in 3D Nowdz');
  assert.equal(figure._styk.looseProp, true, 'but is a 3D Nowdz model on the stage, seen through the scene camera as the hand it left');
  const mesh = figure._styk.spatialMesh;
  assert.equal(mesh.groups.map(g => g.name).join(','), 'Blade,Grip', 'the sword’s parts alone');
  assert.ok(mesh.bones.every((b, i) => i % 4 || b === bones[0].segment_id), 'riding its one bone');
  // In the hand the sword is where the hand's grip is: the same shape as in the character's Right hand place.
  const inHand = whole._styk.spatialMesh, choice = whole.segments.find(s => s._stykAttachment?.place === place);
  const theirs = [];
  for (let v = 0; v < inHand.positions.length / 3; v++) if (inHand.bones[v * 4] === choice.segment_id) theirs.push(inHand.positions.slice(v * 3, v * 3 + 3));
  const ours = Array.from({length: mesh.positions.length / 3}, (_, v) => mesh.positions.slice(v * 3, v * 3 + 3));
  const offset = choice._stykRig.spatial.origin;
  assert.equal(ours.length, theirs.length);
  ours.forEach((p, v) => p.forEach((n, k) => assert.ok(Math.abs(n + offset[k] - theirs[v][k]) < 1e-3, `vertex ${v}`)));
});

test('Let go puts the sword down as its own figure where the hand held it, from here on; picking a hand catches it', {skip: !engineBuilt}, async () => {
  const {ownedEditorFor} = await import('./support/owned-editor.mjs');
  const {modelDocument} = await import('../src/modeler/export-figure.mjs');
  const {poseChoiceGroups} = await import('../src/rig-pose-choices.mjs');
  const {choosePropPlace, looseCopy, propSet} = await import('../src/prop-let-go.mjs');
  const e = ownedEditorFor({demo: false, layerTimeline: true, propertyChannels: true});
  e.importFigure(modelDocument(swordAndSheath().model).document, {position: {x: 200, y: 200}});
  const holder = e.selectedUid, sword = () => poseChoiceGroups(e.figure, e.object).find(g => g.name === 'Sword');
  const right = sword().choices.find(c => c.label === 'Right hand');
  e.setPoseChoice('Sword', right.id);
  // The hand turned every way, so the sword is too.
  const hand = e.figure.segments.findIndex(s => s.name === 'Hand.R');
  e.select(holder, hand); e.setSpatialPose({bend: .6, turn: .4, pitch: -.3});
  for (const tick of [4, 8, 12]) e.sheetInsertKey(['layer-1'], tick);
  e.seek(4); e.select(holder, -1);
  const shapeOf = (uid, index) => { const slot = e.evaluatedFrame.objects.findIndex(o => o.unique_id === uid); return e.geometry.objects.get(slot).segments[index]; };
  const place = propSet(e.figure, 'Sword').places.find(p => p.id === right.id);
  const held = shapeOf(holder, place.index);
  const uid = await choosePropPlace(e, 'Sword', 'loose');
  assert.ok(Number.isInteger(uid) && uid !== holder, 'the sword is a figure of its own');
  e.seek(4); e.select(holder, -1);
  assert.equal(sword().value, 0, 'the hand holds nothing');
  assert.equal(looseCopy(e, holder, 'Sword')?.unique_id, uid);
  const loose = e.evaluatedFrame.objects.find(o => o.unique_id === uid), bone = e.report.figure_types.find(f => f.figure_type_id === loose.figure_type_id).segments.findIndex(s => s._stykAttachment);
  const free = shapeOf(uid, bone);
  for (const end of ['start', 'end']) {
    assert.ok(Math.hypot(free[end].x - held[end].x, free[end].y - held[end].y) < 1e-3, `its ${end} is where the hand held it: ${JSON.stringify([free[end], held[end]])}`);
  }
  const q = (a, b) => Math.min(Math.hypot(...a.map((v, i) => v - b[i])), Math.hypot(...a.map((v, i) => v + b[i])));
  assert.ok(q(free.spatialFrame.q, held.spatialFrame.q) < 1e-6, 'and turned as it was');
  e.seek(2); assert.equal(e.evaluatedFrame.objects.some(o => o.unique_id === uid), false, 'not before it was let go');
  for (const tick of [8, 12]) { e.seek(tick); assert.ok(e.evaluatedFrame.objects.some(o => o.unique_id === uid), `still loose at ${tick}`); }
  // Caught at frame 8: back in the hand from there on, the loose sword gone; before it, still loose.
  e.seek(8); e.select(holder, -1);
  assert.equal(await choosePropPlace(e, 'Sword', String(right.id)), true);
  for (const tick of [8, 12]) { e.seek(tick); e.select(holder, -1); assert.equal(sword().value, right.id, `in the hand at ${tick}`); assert.ok(!e.evaluatedFrame.objects.some(o => o.unique_id === uid)); }
  e.seek(4); assert.ok(e.evaluatedFrame.objects.some(o => o.unique_id === uid));
  e.undo(); e.seek(12); assert.ok(e.evaluatedFrame.objects.some(o => o.unique_id === uid), 'undo: loose again');
  e.undo(); e.seek(12); e.select(holder, -1); assert.equal(sword().value, right.id, 'undo: never let go');
  assert.ok(!e.evaluatedFrame.objects.some(o => o.unique_id === uid));
});
