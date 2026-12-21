// Append from model file (src/modeler/append-model.mjs): parts of one 3D Nowdz model join another, with their
// textures, colors, settings, folders and the bones they need, joined by name. Nothing of the model is replaced.
import test from 'node:test';
import assert from 'node:assert/strict';
import {cube, uvSphere} from '../src/modeler/primitives.mjs';
import {emptyModel, addPart, readModel} from '../src/modeler/model.mjs';
import {addBone} from '../src/modeler/armature.mjs';
import {addFolder} from '../src/modeler/layers.mjs';
import {addTexture, TEXTURE_LIMIT} from '../src/modeler/uv.mjs';
import {setStoredWeights} from '../src/modeler/weight-manager.mjs';
import {syncGroups} from '../src/modeler/vertex-groups.mjs';
import {appendChoices, appendParts, bonesNeeded} from '../src/modeler/append-model.mjs';

const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const OTHER = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const bone = (model, name, parent = 0, y = 0) => addBone(model, {name, head: [0, y, 0], tail: [0, y + .2, 0], parent});
const textured = (mesh, id) => { for (const f of mesh.faces) { f.t = id; f.uv = f.v.map(() => [.5, .5]); } return mesh; };

/** Kara-like: a body to keep, hair on a chain of bones with a texture and a color of its own, a sword in
 * Attachments that follows its Handle bone, a swap set, and a part to leave behind. */
function karaLike() {
  const source = emptyModel(); source.name = 'Kara';
  const root = bone(source, 'Root'), head = bone(source, 'Head', root.id, 1.5);
  const hair1 = bone(source, 'Hair 1', head.id, 1.7), hair2 = bone(source, 'Hair 2', hair1.id, 1.9), handle = bone(source, 'Handle', root.id, .8);
  syncGroups(source);
  source.groups.push({id: source.nextId++, name: 'Mask'});
  const mask = source.groups.at(-1).id;
  source.palette.push([12, 200, 99]);
  const texture = addTexture(source, {name: 'Hair', src: PIXEL, width: 1, height: 1});
  texture.layers = [{name: 'Strands', src: PIXEL}]; texture.layersMark = 'mark';
  const hair = addPart(source, {name: 'Hair', mesh: textured(uvSphere(.3, 8, 6), texture.id), position: [0, 1.8, 0]});
  hair.mesh.faces[0].c = source.palette.length - 1;
  hair.shine = true; hair.cloth = 'silk'; hair.outline = {on: true, thickness: .02, color: source.palette.length - 1};
  setStoredWeights(hair.mesh, 0, [[hair1.id, .6], [hair2.id, .4]]);
  setStoredWeights(hair.mesh, 1, [[mask, 1]]);
  const attachments = addFolder(source, {name: 'Attachments'});
  const sword = addPart(source, {name: 'Sword', mesh: cube(.1), position: [.4, .8, 0]});
  sword.folder = attachments.id; sword.bone = handle.id;
  const looks = addFolder(source, {name: 'Looks'}); looks.swap = true;
  const smile = addPart(source, {name: 'Smile', mesh: cube(.05)}), frown = addPart(source, {name: 'Frown', mesh: cube(.05)});
  smile.folder = looks.id; frown.folder = looks.id; looks.shown = `p${frown.id}`;
  addPart(source, {name: 'Boots', mesh: cube(.2)});
  return {source: readModel(JSON.parse(JSON.stringify(source))), ids: {root, head, hair1, hair2, handle, mask, hair, sword, smile, frown}};
}

function myModel() {
  const target = emptyModel(); target.name = 'Emerald';
  const root = bone(target, 'Root'), head = bone(target, 'Head', root.id, 1.6);
  addPart(target, {name: 'Body', mesh: cube(.5)});
  syncGroups(target);
  return {target, root, head};
}

test('appended parts join this model with their settings, colors, textures, folders and the bones they need', () => {
  const {source, ids} = karaLike(), {target, root, head} = myModel();
  const untouched = structuredClone(source), before = target.parts.length, paletteBefore = target.palette.length;
  const result = appendParts(target, source, {parts: new Set([ids.hair.id, ids.sword.id]), bones: new Set()});
  assert.deepEqual(result, {parts: 2, bonesAdded: 3, bonesJoined: 0, textures: 1, colors: 1});
  assert.deepEqual(source, untouched, 'the other model is only read');
  assert.equal(target.parts.length, before + 2);
  assert.equal(target.parts[0].name, 'Body', 'nothing of this model is replaced');
  const hair = target.parts.find(p => p.name === 'Hair'), sword = target.parts.find(p => p.name === 'Sword');
  // Settings come as they are.
  assert.equal(hair.shine, true); assert.equal(hair.cloth, 'silk'); assert.deepEqual(hair.position, [0, 1.8, 0]);
  // Its own color is added once; the outline uses the same new color.
  assert.equal(target.palette.length, paletteBefore + 1);
  assert.deepEqual(target.palette[hair.mesh.faces[0].c], [12, 200, 99]);
  assert.equal(hair.outline.color, hair.mesh.faces[0].c);
  assert.deepEqual(target.palette[hair.mesh.faces[1].c], source.palette[source.parts[0].mesh.faces[1].c], 'a color this model has is shared');
  // The texture comes with its painted layers, under a texture id of this model.
  assert.equal(target.textures.length, 1);
  assert.equal(hair.mesh.faces[0].t, target.textures[0].id);
  assert.deepEqual(target.textures[0].layers, [{name: 'Strands', src: PIXEL}]);
  // Bones: the hair chain hangs from this model's Head (same name), the Handle from its Root.
  const named = name => target.bones.find(b => b.name === name);
  assert.equal(named('Hair 1').parent, head.id);
  assert.equal(named('Hair 2').parent, named('Hair 1').id);
  assert.equal(named('Handle').parent, root.id);
  assert.equal(target.bones.filter(b => b.name === 'Head').length, 1, 'no second Head');
  // Painted weights move to those bones; the Mask group comes by name.
  const mask = target.groups.find(g => g.name === 'Mask');
  assert.ok(mask && mask.bone === undefined);
  assert.deepEqual(hair.mesh.vdata.skin[0].map(([id]) => id).sort(), [named('Hair 1').id, named('Hair 2').id].sort());
  assert.deepEqual(hair.mesh.vdata.skin[1], [[mask.id, 1]]);
  // The sword goes into an Attachments folder of this model and follows the Handle.
  assert.equal(target.folders.find(f => f.id === sword.folder).name, 'Attachments');
  assert.equal(sword.bone, named('Handle').id);
  // Every id is new, and the model saves and opens as it is.
  const all = [...target.parts, ...target.bones, ...target.folders, ...target.groups.filter(g => g.bone === undefined)].map(x => x.id);
  assert.equal(new Set(all).size, all.length);
  const reopened = readModel(JSON.parse(JSON.stringify(target)));
  assert.equal(reopened.parts.length, target.parts.length);
  assert.deepEqual(reopened.parts.find(p => p.name === 'Hair').mesh.vdata.skin, hair.mesh.vdata.skin);
});

test('bones join yours by name, and a texture this model already has is shared', () => {
  const {source, ids} = karaLike(), {target, head} = myModel();
  const mine = bone(target, 'Hair 1', head.id, 1.7); syncGroups(target);
  addTexture(target, {name: 'Same picture', src: PIXEL, width: 1, height: 1});
  const result = appendParts(target, source, {parts: new Set([ids.hair.id]), bones: new Set()});
  assert.equal(result.bonesJoined, 1); assert.equal(result.bonesAdded, 1); assert.equal(result.textures, 0);
  assert.equal(target.textures.length, 1);
  const hair = target.parts.at(-1);
  assert.ok(hair.mesh.vdata.skin[0].some(([id]) => id === mine.id), 'weighted to my Hair 1');
  assert.equal(target.bones.find(b => b.name === 'Hair 2').parent, mine.id);
});

test('ticked bones come too; a swap set keeps the choice it showed', () => {
  const {source, ids} = karaLike(), {target} = myModel();
  appendParts(target, source, {parts: new Set([ids.smile.id, ids.frown.id]), bones: new Set([ids.hair2.id])});
  const looks = target.folders.find(f => f.name === 'Looks'), frown = target.parts.find(p => p.name === 'Frown');
  assert.equal(looks.swap, true); assert.equal(looks.shown, `p${frown.id}`);
  assert.equal(target.bones.find(b => b.name === 'Hair 2').parent, target.bones.find(b => b.name === 'Head').id, 'under the nearest bone this model has');
  assert.ok(!target.bones.some(b => b.name === 'Hair 1'), 'only what was ticked or needed');
});

test('when the textures don’t fit nothing changes; with no part ticked nothing happens', () => {
  const {source, ids} = karaLike(), {target} = myModel();
  for (let i = 0; i < TEXTURE_LIMIT; i++) addTexture(target, {name: `T${i}`, src: OTHER.replace('AAAA', `AA${String(i).padStart(2, '0')}`), width: 1, height: 1});
  const before = structuredClone(target);
  assert.throws(() => appendParts(target, source, {parts: new Set([ids.hair.id])}), error => error.code === 'textures' && error.limit === TEXTURE_LIMIT);
  assert.deepEqual(target, before);
  assert.equal(appendParts(target, source, {parts: new Set()}), null);
  assert.deepEqual(target, before);
});

test('the Append window lists parts with their folders, and bones parent first with the ones that join yours', () => {
  const {source, ids} = karaLike(), {target} = myModel();
  const {parts, bones} = appendChoices(source, target);
  assert.deepEqual(parts.find(p => p.id === ids.sword.id), {id: ids.sword.id, name: 'Sword', folders: ['Attachments']});
  assert.deepEqual(bones.map(b => [b.name, b.depth, b.joins]), [['Root', 0, true], ['Head', 1, true], ['Hair 1', 2, false], ['Hair 2', 3, false], ['Handle', 1, false]]);
  assert.deepEqual([...bonesNeeded(source, new Set([ids.hair.id, ids.sword.id]))].sort(), [ids.hair1.id, ids.hair2.id, ids.handle.id].sort());
  assert.equal(bonesNeeded(source, new Set([ids.smile.id])).size, 0);
});

test('in the Append window, ticking a part ticks the bones it needs, which can’t be left out until it is unticked', async () => {
  const {appendPicker} = await import('../src/modeler/append-picker.mjs');
  const {source, ids} = karaLike(), {target} = myModel();
  // A stand-in for 3D Nowdz's el(): enough of an element to tick and read.
  const made = [];
  const el = (tag, props = {}, children = []) => { const node = {tag, props, children: [].concat(children).filter(c => c !== null && c !== undefined), checked: false, disabled: false, style: {}}; made.push(node); return node; };
  const t = (key, values) => values ? `${key} ${JSON.stringify(values)}` : key;
  const picker = appendPicker({source, target, el, t});
  const boxes = made.filter(node => node.tag === 'input'), labelOf = box => made.find(node => node.tag === 'label' && node.children[0] === box).children[1];
  const textOf = label => typeof label === 'string' ? label : label.children.map(c => typeof c === 'string' ? c : c.props.text).join('');
  const box = text => boxes.find(b => textOf(labelOf(b)) === text);
  const tick = (b, on = true) => { b.checked = on; b.props.onchange(); };
  assert.deepEqual(picker.wanted(), {parts: new Set(), bones: new Set()});
  assert.equal(textOf(labelOf(box('Attachments › Sword'))), 'Attachments › Sword', 'a part shows its folders');
  const head = boxes.find(b => textOf(labelOf(b)).startsWith('modeler.appendBoneJoins') && textOf(labelOf(b)).includes('Head'));
  assert.ok(head.checked && head.disabled, 'Head joins yours');
  tick(box('Hair'));
  assert.ok(box('Hair 1').checked && box('Hair 1').disabled && box('Hair 2').checked, 'the hair’s bones');
  assert.ok(!box('Handle').checked);
  assert.deepEqual(picker.wanted(), {parts: new Set([ids.hair.id]), bones: new Set([ids.hair1.id, ids.hair2.id])});
  tick(box('Hair'), false);
  assert.ok(!box('Hair 1').checked && !box('Hair 1').disabled, 'untick the part: its bones go back as they were');
  tick(box('Handle'));
  tick(box('modeler.appendAllParts'));
  assert.equal(picker.wanted().parts.size, source.parts.length, 'All parts');
  assert.ok(box('Handle').checked);
  tick(box('modeler.appendAllParts'), false);
  assert.ok(box('Handle').checked && !box('Handle').disabled, 'a bone ticked by hand stays ticked');
  assert.deepEqual(picker.wanted(), {parts: new Set(), bones: new Set([ids.handle.id])});
});
