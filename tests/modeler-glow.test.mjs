import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyModel, addPart, readModel} from '../src/modeler/model.mjs';
import {baseCharacter} from '../src/modeler/primitives.mjs';
import {baseCharacterSkeleton} from '../src/modeler/armature.mjs';
import {addTexture} from '../src/modeler/uv.mjs';
import {mainColors, glowMask, glowPictures, glowColor, brightened, hasGlow, glowSize, blurred} from '../src/modeler/glow.mjs';
import {glowImages} from '../src/modeler/glow-images.mjs';
import {modelToFigure, GLOW_LEVELS} from '../src/modeler/export-figure.mjs';
import {encodeDrawingPNG} from '../src/drawing-png.mjs';
import {validateSpatialMesh} from '../src/spatial-mesh.mjs';
import {validateFigurePoseChoices} from '../src/rig-pose-choices.mjs';
import {engineBuilt} from './support/engine-node.mjs';

const SKIN = [184, 114, 78], MARK = [45, 7, 33], INK = [0, 0, 0];
/** A 64 × 64 picture of skin with a dark purple band 8 pixels wide across the middle, a black line and smoothed edges. */
function markedPixels(size = 64) {
  const px = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const o = (y * size + x) * 4, c = y >= 28 && y < 36 ? MARK : (y === 27 || y === 36) ? [70, 26, 41] : x === 5 ? INK : SKIN;
    px.set([...c, 255], o);
  }
  return px;
}
/** The Base character with the torso textured by `src`, `size` pixels square. */
async function texturedHero(pixels = markedPixels(), size = 64) {
  const model = emptyModel(); model.name = 'Emerald';
  for (const p of baseCharacter()) addPart(model, p);
  baseCharacterSkeleton(model);
  const tex = addTexture(model, {name: 'Skin', src: await encodeDrawingPNG(pixels, size, size), width: size, height: size});
  const torso = model.parts.find(p => p.name === 'Torso');
  for (const f of torso.mesh.faces) { f.t = tex.id; f.uv = f.v.map((_, k) => [k % 2 ? .9 : .1, k > 1 ? .9 : .1]); }
  return {model, tex};
}

test('a texture’s main colours, the marks’ mask and its two pictures', () => {
  const px = markedPixels();
  assert.deepEqual(mainColors(px, 64, 64).map(c => c.color), [SKIN, MARK, INK], 'the smoothed edge counts with the marks');
  const mask = glowMask(px, 64, 64, [MARK]), at = (x, y) => mask[y * 64 + x];
  assert.equal(at(20, 31), 1, 'the marks');
  assert.ok(at(20, 27) > .5 && at(20, 27) < 1, 'their smoothed edge, partly');
  assert.equal(at(5, 10), 0, 'black outlines stay out of dark purple marks');
  assert.equal(at(20, 10), 0, 'skin');
  const {glow, core} = glowPictures(mask, 64, 64, [200, 90, 255]), alpha = (img, x, y) => img[(y * 64 + x) * 4 + 3];
  assert.equal(alpha(glow, 20, 31), 255);
  assert.deepEqual([...glow.slice((31 * 64 + 20) * 4, (31 * 64 + 20) * 4 + 3)], [200, 90, 255], 'the marks in the glow colour');
  assert.ok(alpha(glow, 20, 25) > 0 && alpha(glow, 20, 25) < 128, 'a soft fringe just past them');
  assert.equal(alpha(glow, 20, 5), 0, 'none far away');
  assert.ok(alpha(core, 20, 31) > 200, 'white-hot in the middle of the marks');
  assert.ok(alpha(core, 20, 27) < alpha(core, 20, 31) * .4, 'fading out toward their edge');
  assert.equal(alpha(core, 20, 24), 0, 'none past it');
  assert.ok(core[(31 * 64 + 20) * 4] > 230, 'near white');
  assert.deepEqual([...blurred(Float32Array.of(0, 0, 1, 0, 0), 5, 1, 1)].map(v => Math.round(v * 9)), [1, 2, 3, 2, 1]);
  assert.deepEqual(glowSize(4096, 2048), [1024, 512]);
});

test('the glow colour: the model’s, or the first marks’ colour made bright, dark purple turning violet', () => {
  const [r, g, b] = brightened(MARK);
  assert.ok(r > 200 && b > 200 && g < 120, `${[r, g, b]}`);
  assert.deepEqual(brightened([80, 80, 80]), [235, 240, 255], 'grey glows a cool white');
  const model = {textures: [{glow: {picks: [MARK]}}]};
  assert.deepEqual(glowColor(model), brightened(MARK));
  assert.deepEqual(glowColor({...model, glow: {color: [10, 200, 30]}}), [10, 200, 30]);
  assert.ok(hasGlow(model) && !hasGlow({textures: [{}]}));
});

test('the colours picked and the glow colour are kept with the model, bad ones dropped', async () => {
  const {model, tex} = await texturedHero();
  tex.glow = {picks: [MARK, [300, 0, 0], 'purple']}; model.glow = {color: [1, 2, 3]};
  const opened = readModel(structuredClone(model));
  assert.deepEqual(opened.textures[0].glow, {picks: [MARK]});
  assert.deepEqual(opened.glow, {color: [1, 2, 3]});
  model.glow = {color: 'red'}; delete tex.glow;
  const plain = readModel(structuredClone(model));
  assert.equal(plain.glow, undefined); assert.equal(plain.textures[0].glow, undefined);
});

test('at Done the marked textures get their pictures, and the stage figure a Glow from Off to Full', async () => {
  const {model, tex} = await texturedHero();
  tex.glow = {picks: [MARK]};
  const glow = await glowImages(model);
  assert.deepEqual(Object.keys(glow), [String(tex.id)]);
  assert.match(glow[tex.id].src, /^data:image\/png;base64,/); assert.match(glow[tex.id].core, /^data:image\/png;base64,/);
  const {figure} = modelToFigure(model, {glow});
  const mesh = figure._styk.spatialMesh, control = figure.segments.find(s => s._stykGlow);
  assert.deepEqual(mesh.glow, {control: control.segment_id, marks: [{texture: 0, src: glow[tex.id].src, core: glow[tex.id].core}]});
  assert.ok(control._stykRig.spatial.origin && control.length === 30, 'a hidden 3D bone, its rest length off');
  assert.deepEqual(figure._styk.poseChoices.map(g => [g.name, g.choices.map(c => [c.label, c.lengths[0][1]])]),
    [['Glow', GLOW_LEVELS.map(([label, amount]) => [label, 30 * (1 + amount)])]]);
  validateSpatialMesh(figure); validateFigurePoseChoices(figure);
  // Editing again keeps the control's joint, so every frame keeps its glow.
  const again = modelToFigure(model, {glow, previous: figure}).figure;
  assert.equal(again.segments.find(s => s._stykGlow).segment_id, control.segment_id);
  // Without pictures (or with none for a texture it shows), no glow at all.
  for (const none of [null, {}, {999: glow[tex.id]}]) {
    const plain = modelToFigure(model, {glow: none}).figure;
    assert.equal(plain._styk.spatialMesh.glow, undefined); assert.equal(plain._styk.poseChoices, undefined);
    assert.ok(!plain.segments.some(s => s._stykGlow));
  }
  // Painted over since: the colour isn't in the texture any more, so it has no pictures.
  const {model: repainted, tex: plainTex} = await texturedHero(new Uint8ClampedArray(64 * 64 * 4).fill(200));
  plainTex.glow = {picks: [MARK]};
  assert.deepEqual(await glowImages(repainted), {});
});

test('the mesh check refuses glow it can’t draw', async () => {
  const {model, tex} = await texturedHero();
  tex.glow = {picks: [MARK]};
  const {figure} = modelToFigure(model, {glow: await glowImages(model)});
  const broken = change => { const f = structuredClone(figure); change(f._styk.spatialMesh.glow, f); return () => validateSpatialMesh(f); };
  assert.throws(broken(g => { g.control = 9999; }));
  assert.throws(broken(g => { g.marks = []; }));
  assert.throws(broken(g => { g.marks[0].texture = 5; }));
  assert.throws(broken(g => { g.marks[0].src = 'https://example.com/a.png'; }));
  assert.throws(broken(g => { g.shine = 1; }));
});

test('on the stage: Glow › Full keys the control’s length, one undo step', {skip: !engineBuilt}, async () => {
  const {ownedEditorFor} = await import('./support/owned-editor.mjs');
  const {modelDocument} = await import('../src/modeler/export-figure.mjs');
  const {poseChoiceGroups} = await import('../src/rig-pose-choices.mjs');
  const {model, tex} = await texturedHero();
  tex.glow = {picks: [MARK]};
  const e = ownedEditorFor({demo: false, layerTimeline: true, propertyChannels: true});
  e.importFigure(modelDocument(model, {glow: await glowImages(model)}).document, {position: {x: 200, y: 200}});
  const glow = () => poseChoiceGroups(e.figure, e.object).find(g => g.name === 'Glow');
  const shown = () => glow().choices.find(c => c.id === glow().value)?.label;
  assert.equal(shown(), 'Off');
  assert.equal(e.setPoseChoice('Glow', glow().choices.find(c => c.label === 'Full').id), true);
  assert.equal(shown(), 'Full');
  const control = e.figure.segments.findIndex(s => s._stykGlow);
  assert.equal(e.object.lengths[control], 60);
  e.undo(); assert.equal(shown(), 'Off');
});
