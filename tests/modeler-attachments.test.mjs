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
  assert.equal(choices[0].parent_id, hips.segment_id); assert.equal(choices[1].parent_id, handL.segment_id);
  // The sword in the left hand turns about the grip.
  const grip = gripOf(model.bones.find(b => b.name === 'Hand.L')).point;
  assert.deepEqual(choices[1]._stykRig.spatial.origin, toFigure(grip));
  // Each prop's parts ride its places whole, three copies each; the character's skin uses only body bones.
  const mesh = figure._styk.spatialMesh, groupNames = mesh.groups.map(g => g.name);
  for (const part of ['Blade', 'Grip', 'Scabbard']) assert.equal(groupNames.filter(n => n === part).length, 3, part);
  const choiceIds = new Set(choices.map(s => s.segment_id)), bodyIds = new Set(figure.segments.filter(s => !s._stykPoseChoice && !s.is_static).map(s => s.segment_id));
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
