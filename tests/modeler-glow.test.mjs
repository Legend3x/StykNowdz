import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyModel, addPart, readModel} from '../src/modeler/model.mjs';
import {baseCharacter} from '../src/modeler/primitives.mjs';
import {baseCharacterSkeleton} from '../src/modeler/armature.mjs';
import {addTexture} from '../src/modeler/uv.mjs';
import {mainColors, glowMask, glowPictures, glowColor, brightened, hasGlow, glowSize, blurred, GLOW_PICKS} from '../src/modeler/glow.mjs';
import {newLayerFace} from '../src/modeler/face-layers.mjs';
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
  // Dark greys are as near a dark purple as its own edge is, but have none of its colour: dark clothes, an eye's or a
  // mouth's dark lines do not glow with dark purple marks, nor a muted mauve (a mouth's inside) or an outline smoothed into
  // brown skin. A grey picked still glows its greys.
  const greys = [[44, 44, 50], [40, 40, 40], [32, 32, 32], [20, 20, 24], [48, 48, 58], [67, 39, 48], [37, 20, 23]];
  const grey = new Uint8ClampedArray(greys.flatMap(c => [...c, 255]));
  assert.deepEqual([...glowMask(grey, greys.length, 1, [MARK])], greys.map(() => 0));
  assert.deepEqual([...glowMask(grey, greys.length, 1, [[40, 40, 44]])].slice(0, 3), [1, 1, 1]);
  assert.equal(glowMask(Uint8ClampedArray.of(60, 12, 44, 255), 1, 1, [MARK])[0], 1, 'a little lighter, the marks still');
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
  const model = {glow: {picks: [MARK]}};
  assert.deepEqual(glowColor(model), brightened(MARK));
  assert.deepEqual(glowColor({glow: {...model.glow, color: [10, 200, 30]}}), [10, 200, 30]);
  assert.ok(hasGlow(model) && !hasGlow({textures: [{}]}) && !hasGlow({glow: {color: [1, 2, 3]}}));
});

test('the colours picked and the glow colour are kept with the model, bad ones dropped', async () => {
  const {model} = await texturedHero();
  model.glow = {color: [1, 2, 3], picks: [MARK, [300, 0, 0], 'purple']};
  const opened = readModel(structuredClone(model));
  assert.deepEqual(opened.glow, {color: [1, 2, 3], picks: [MARK]});
  model.glow = {color: 'red'};
  const plain = readModel(structuredClone(model));
  assert.equal(plain.glow, undefined);
});

test('colours picked on one texture before become the whole model’s, each once', async () => {
  const {model, tex} = await texturedHero();
  const other = addTexture(model, {name: 'Lids', src: tex.src, width: 64, height: 64});
  // Saved before picks were the model's: kept with each texture.
  tex.glow = {picks: [MARK, SKIN]}; other.glow = {picks: [[46, 8, 34], [9, 9, 250]]}; model.glow = {color: [1, 2, 3]};
  const opened = readModel(structuredClone(model));
  assert.deepEqual(opened.glow, {color: [1, 2, 3], picks: [MARK, SKIN, [9, 9, 250]]}, 'a near copy of a colour already picked counts once');
  assert.ok(opened.textures.every(t => t.glow === undefined), 'the textures keep none');
  const many = structuredClone(model); many.textures[0].glow = {picks: Array.from({length: 12}, (_, i) => [(i % 6) * 50, i < 6 ? 0 : 200, 0])};
  assert.equal(readModel(many).glow.picks.length, GLOW_PICKS);
});

test('at Done the marked textures get their pictures, and the stage figure a Glow from Off to Full', async () => {
  const {model, tex} = await texturedHero();
  model.glow = {picks: [MARK]};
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
  repainted.glow = {picks: [MARK]};
  assert.deepEqual(await glowImages(repainted), {});
});

test('a colour picked glows on every texture it’s painted on, a 2D face’s eyelids too', async () => {
  const {model, tex} = await texturedHero();
  // Closed lids painted with the marks, on no faces: the face from layers draws them over the eyes.
  const lidPixels = new Uint8ClampedArray(64 * 64 * 4);
  for (let y = 20; y < 30; y++) for (let x = 10; x < 54; x++) lidPixels.set([...MARK, 255], (y * 64 + x) * 4);
  const lid = addTexture(model, {name: 'Lids closed', src: await encodeDrawingPNG(lidPixels, 64, 64), width: 64, height: 64});
  const blank = addTexture(model, {name: 'Lids open', src: await encodeDrawingPNG(new Uint8ClampedArray(64 * 64 * 4), 64, 64), width: 64, height: 64});
  model.face = {...newLayerFace(tex.id), eyes: {...newLayerFace(tex.id).eyes, lids: [{name: 'Open', texture: blank.id}, {name: 'Closed', texture: lid.id}], boxes: {L: [.7, .6, .2, .1], R: [.3, .6, .2, .1]}}};
  model.glow = {picks: [MARK]};
  const glow = await glowImages(model);
  assert.deepEqual(Object.keys(glow).map(Number).sort(), [tex.id, lid.id].sort(), 'the skin and the closed lids; not the empty open lids');
  const {figure} = modelToFigure(model, {glow});
  const mesh = figure._styk.spatialMesh;
  assert.equal(mesh.face.features[0].states[1].over, lid.src, 'the face draws the lid picture');
  assert.deepEqual(mesh.glow.marks, [{texture: 0, ...glow[tex.id]}, {image: lid.src, ...glow[lid.id]}], 'its glow names the same picture');
  validateSpatialMesh(figure);
  // A face texture also shown on faces glows there and as a drawing.
  const lidFaces = model.parts.find(p => p.name === 'Head');
  for (const f of lidFaces.mesh.faces) { f.t = lid.id; f.uv = f.v.map(() => [.5, .5]); }
  const both = modelToFigure(model, {glow}).figure._styk.spatialMesh.glow.marks;
  assert.deepEqual(both.map(m => m.texture ?? 'drawn'), [0, 1, 'drawn']);
});

test('the mesh check refuses glow it can’t draw', async () => {
  const {model, tex} = await texturedHero();
  model.glow = {picks: [MARK]};
  const {figure} = modelToFigure(model, {glow: await glowImages(model)});
  const broken = change => { const f = structuredClone(figure); change(f._styk.spatialMesh.glow, f); return () => validateSpatialMesh(f); };
  assert.throws(broken(g => { g.control = 9999; }));
  assert.throws(broken(g => { g.marks = []; }));
  assert.throws(broken(g => { g.marks[0].texture = 5; }));
  assert.throws(broken(g => { g.marks[0].src = 'https://example.com/a.png'; }));
  assert.throws(broken(g => { g.shine = 1; }));
  assert.throws(broken(g => { g.marks[0].image = g.marks[0].src; }), 'on a slot or a drawing, not both');
  assert.throws(broken(g => { delete g.marks[0].texture; }), 'on neither');
  assert.throws(broken(g => { delete g.marks[0].texture; g.marks[0].image = 'https://example.com/a.png'; }));
  const drawn = structuredClone(figure), mark = drawn._styk.spatialMesh.glow.marks[0];
  delete mark.texture; mark.image = mark.src;
  validateSpatialMesh(drawn);
});

test('on the stage: Glow › Full keys the control’s length, one undo step', {skip: !engineBuilt}, async () => {
  const {ownedEditorFor} = await import('./support/owned-editor.mjs');
  const {modelDocument} = await import('../src/modeler/export-figure.mjs');
  const {poseChoiceGroups} = await import('../src/rig-pose-choices.mjs');
  const {model, tex} = await texturedHero();
  model.glow = {picks: [MARK]};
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
