import test from 'node:test';
import assert from 'node:assert/strict';
import {readFace, featureValue, readFaceValues, interpolateFace, faceRecipe, faceUrl, composeFace, recipeImages, drawingsOf} from '../src/face-rig.mjs';

const PNG = n => `data:image/png;base64,AAAAAAAAQ${String(n).padStart(3, '0')}AA=`;
const face = () => ({texture: 1, features: [
  {id: 'eyeL', kind: 'eye', name: 'Left eye', x: .4, y: .55, w: .12, h: .08, angle: 0, states: [{name: 'Open', under: PNG(1), over: PNG(2)}, {name: 'Closed', over: PNG(3)}], pupil: {src: PNG(4), size: .5, range: [.3, .2]}},
  {id: 'eyeR', kind: 'eye', name: 'Right eye', x: .6, y: .55, w: .12, h: .08, angle: 0, mirrorOf: 'eyeL', states: []},
  {id: 'brow', kind: 'brow', name: 'Brow', x: .4, y: .65, w: .12, h: .04, angle: 0, states: [{name: 'Normal', over: PNG(5)}]},
  {id: 'mouth', kind: 'mouth', name: 'Mouth', x: .5, y: .35, w: .15, h: .08, angle: 0, states: [{name: 'Rest', over: PNG(6)}, {name: 'A', over: PNG(7)}]},
  {id: 'blush', kind: 'extra', name: 'Blush', x: .5, y: .45, w: .4, h: .1, angle: 0, states: [{name: 'Blush', over: PNG(8)}]}]});

test('stored faces are cleaned: bad images, kinds, ids and mirrors go; numbers stay in range', () => {
  const f = face();
  f.features.push({id: 'bad id!', kind: 'eye', states: []}, {id: 'nose', kind: 'nose', states: []}, {id: 'brow', kind: 'brow', states: []});
  f.features[0].states[0].over = 'https://example.com/x.png'; f.features[2].x = 99; f.features[3].mirrorOf = 'eyeL';
  const read = readFace(f, new Set([1]));
  assert.deepEqual(read.features.map(x => x.id), ['eyeL', 'eyeR', 'brow', 'mouth', 'blush']);
  assert.equal(read.features[0].states[0].over, undefined); assert.equal(read.features[2].x, 2);
  assert.equal(read.features[3].mirrorOf, undefined, 'a mouth cannot mirror an eye');
  assert.equal(drawingsOf(read, read.features[1]), read.features[0], 'the right eye shows the left one');
  assert.equal(readFace(face(), new Set([2])), null, 'a face on a missing texture is dropped');
  assert.deepEqual(readFace(read, new Set([1])), read, 'reading again changes nothing');
});

test('values: rest by default, stored values cleaned, states hold and numbers tween', () => {
  const f = readFace(face());
  assert.deepEqual(featureValue(f, f.features[4]), {s: 0, x: 0, y: 0, r: 0, a: 0, o: 0}, 'extras start hidden');
  assert.deepEqual(featureValue(f, f.features[1], {s: 5}).s, 1, 'a mirror has its source’s states');
  assert.deepEqual(readFaceValues(f, {eyeL: {x: .5, y: 0, s: 0, o: 7, junk: 1}, mouth: {x: 0}, ghost: {s: 1}}), {eyeL: {x: .5, o: 1}}, 'rest values are left out; numbers clamp');
  const a = {eyeL: {s: 0, x: -1}, mouth: {s: 0}}, b = {eyeL: {s: 1, x: 1}, mouth: {s: 1}, blush: {o: 1}};
  const half = interpolateFace(a, b, .5);
  assert.deepEqual(half, {blush: {o: .5}}, 'states hold until the next key; a missing value is rest');
  assert.deepEqual(interpolateFace(a, b, 1).eyeL, {x: 1, s: 1});
  assert.deepEqual(interpolateFace({mouth: {s: 2, x: .4}}, {}, .5), {mouth: {s: 2, x: .2}}, 'easing back to rest');
  assert.equal(interpolateFace(a, null, .5), a);
});

test('a recipe names its picture: same values, same key; any visible change, a new one', () => {
  const f = readFace(face()), base = {src: PNG(20), width: 512, height: 512};
  const k = v => faceRecipe(f, base, v).key;
  assert.equal(k({}), k({eyeL: {x: 0}}), 'rest equals spelled-out rest');
  assert.notEqual(k({}), k({eyeL: {x: .2}}));
  assert.notEqual(k({}), k({mouth: {s: 1}}));
  assert.notEqual(k({}), faceRecipe(f, {...base, src: PNG(21)}, {}).key, 'another base image is another picture');
  const g = readFace(face()); g.features[0].x = .41;
  assert.notEqual(faceRecipe(g, base, {}).key, k({}), 'moving a feature is another picture');
  const r = faceRecipe(f, base, {eyeL: {s: 1}, eyeR: {s: 1}});
  assert.ok(faceUrl(r).startsWith('stykface:'));
  assert.equal(r.features[1].flip, true); assert.equal(r.features[1].over, r.features[0].over, 'the mirror draws the source’s state, flipped');
  assert.notEqual(faceRecipe(f, base, {eyeL: {s: 1}}).features[1].over, PNG(3), 'each eye keeps its own state (a wink)');
  assert.deepEqual(new Set(recipeImages(r)), new Set([base.src, PNG(3), PNG(4), PNG(5), PNG(6), PNG(8)]));
});

test('composing: base, then each feature; pupils masked by the white, lids on top; hidden extras skipped', () => {
  const f = readFace(face()), base = {src: PNG(20), width: 512, height: 512}, log = [];
  const fake = name => new Proxy({canvas: {name}}, {get: (o, p) => p in o ? o[p] : (...args) => { if (p === 'drawImage') log.push(['draw', name, args[0]]); }, set: (o, p, v) => { if (p === 'globalCompositeOperation') log.push(['op', name, v]); o[p] = v; return true; }});
  const images = new Map(recipeImages(faceRecipe(f, base, {})).map(src => [src, src]));
  const scratch = fake('scratch');
  composeFace(fake('face'), faceRecipe(f, base, {}), images, () => scratch);
  const draws = log.filter(([kind]) => kind === 'draw').map(([, c, x]) => `${c}:${typeof x === 'string' ? x.slice(-6) : x.name}`);
  const index = s => draws.findIndex(d => d.endsWith(s));
  assert.ok(draws[0].startsWith('face:') && draws[0].endsWith(PNG(20).slice(-6)), 'the base comes first');
  assert.ok(index(PNG(1).slice(-6)) < index('scratch') && index('scratch') < index(PNG(2).slice(-6)), 'white, masked pupil, then lids');
  assert.ok(log.some(([kind, c, v]) => kind === 'op' && c === 'scratch' && v === 'destination-in'), 'the pupil is cut to the white');
  assert.ok(!draws.some(d => d.endsWith(PNG(8).slice(-6))), 'a hidden blush is not drawn');
});

// A face from layers (src/modeler/face-layers.mjs): full-size pictures painted on the face's UV layout.
import {readLayerFace, newLayerFace, fillFromNames, textureNamed, paintedBox, measureLayerFace, layerFeatures, layerTextureUses, forgetLayerTexture, isEyeBoneName, sideOf, isBrowBoneName, browRole, browPoints} from '../src/modeler/face-layers.mjs';

test('a layer feature shows its box’s part of a full-size picture: never turned or mirrored, its iris sliding whole', () => {
  const f = readFace({texture: 1, features: [
    {id: 'eyeL', kind: 'eye', x: .7, y: .65, w: .2, h: .1, angle: 30, layer: true, states: [{name: 'Open', under: PNG(1), over: PNG(2)}], pupil: {src: PNG(4), size: 1, range: [.25, .5]}},
    {id: 'eyeR', kind: 'eye', x: .3, y: .65, w: .2, h: .1, angle: 0, mirrorOf: 'eyeL', states: [{name: 'Open', under: PNG(1)}]}]});
  assert.equal(f.features[0].layer, true); assert.equal(f.features[0].angle, 0, 'a layer is never turned');
  assert.equal(f.features[1].mirrorOf, undefined, 'nothing mirrors a layer');
  const log = [];
  const fake = name => new Proxy({canvas: {name}}, {get: (o, p) => p in o ? o[p] : (...args) => { if (p === 'drawImage' || p === 'rect') log.push([p, name, ...args]); }, set: (o, p, v) => { o[p] = v; return true; }});
  const recipe = faceRecipe(f, {src: PNG(20), width: 100, height: 200}, {eyeL: {x: 1, y: 1}});
  composeFace(fake('face'), recipe, new Map(recipeImages(recipe).map(src => [src, {src}])), () => fake('scratch'));
  // The left eye's box on the canvas: u .6..8, v .6..7 (v up), so x 60..80 and y 60..80 of 100 × 200.
  const rect = log.find(([p, c]) => p === 'rect' && c === 'face');
  assert.deepEqual(rect.slice(2).map(v => Math.round(v * 1e9) / 1e9), [60, 60, 20, 20]);
  const draws = log.filter(([p]) => p === 'drawImage');
  const white = draws.find(([, c, img]) => c === 'face' && img.src === PNG(1));
  assert.deepEqual(white.slice(3), [0, 0, 100, 200], 'the whites are drawn where the texture is');
  // Looking right and up slides the iris a quarter of the box right and half of it up, in the box's own canvas.
  const iris = draws.find(([, c, img]) => c === 'scratch' && img.src === PNG(4));
  assert.deepEqual(iris.slice(3).map(v => Math.round(v * 1e9) / 1e9), [5 - 60, -10 - 60, 100, 200]);
  const mask = draws.find(([, c, img]) => c === 'scratch' && img.src === PNG(1));
  assert.deepEqual(mask.slice(3), [-60, -60, 100, 200], 'the whites cut the iris where they are');
});

test('a face from layers: eye bones by name, textures matched by name, boxes from what is painted on each side', () => {
  assert.ok(isEyeBoneName('Iris.L') && isEyeBoneName('Pupil.R') && isEyeBoneName('EyeWhites.L') && isEyeBoneName('Eyeball_R') && isEyeBoneName('Sclera.L'));
  assert.ok(!isEyeBoneName('Iris') && !isEyeBoneName('Hand.L'), 'an eye bone needs a side');
  assert.equal(sideOf('Pupil.R'), 'R');
  const textures = [{id: 1, name: 'Face'}, {id: 2, name: 'EyeWhites'}, {id: 3, name: 'Iris'}, {id: 4, name: 'Eyelids Open'}, {id: 5, name: 'Eyelids Half'},
    {id: 6, name: 'eyelids_closed'}, {id: 7, name: 'Wink.L'}, {id: 8, name: 'Mouth A'}, {id: 9, name: 'Rest'}, {id: 10, name: 'Blush'}];
  assert.equal(textureNamed(textures, 'Closed', /lid/i)?.id, 6, 'spaces, _ and case aside');
  for (const name of ['eye white', 'Eyeball', 'sclera']) {
    const f = newLayerFace(1); fillFromNames(f, [{id: 2, name}, {id: 3, name: 'pupils'}]);
    assert.deepEqual([f.eyes.whites, f.eyes.iris], [2, 3], `the whites named ${name}`);
  }
  const face = newLayerFace(1);
  const filled = fillFromNames(face, textures.slice(1));
  assert.equal(face.eyes.whites, 2); assert.equal(face.eyes.iris, 3);
  assert.deepEqual(face.eyes.lids.map(s => [s.name, s.texture]), [['Open', 4], ['Half', 5], ['Closed', 6], ['Wink.L', 7]], 'a wink with no picture is left out');
  assert.equal(face.mouth.states.find(s => s.name === 'A').texture, 8); assert.equal(face.mouth.states.find(s => s.name === 'Rest').texture, 9);
  assert.deepEqual(face.extras, [{id: 'blush', texture: 10}]);
  assert.equal(filled, 9);
  assert.deepEqual(layerTextureUses(face).sort((a, b) => a - b), [2, 3, 4, 5, 6, 7, 8, 9, 10]);
  // Painted pixels: a 10 × 10 picture with a dot in each half (columns 2 and 7, row 3).
  const alpha = new Uint8Array(100); alpha[3 * 10 + 2] = 255; alpha[3 * 10 + 7] = 255;
  const box = paintedBox(alpha, 10, 10, [.5, 1]);
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
  [.75, .65, .3, .3].forEach((v, k) => near(box[k], v)); // columns 6..8 and rows 2..4 with a pixel of margin, v up
  assert.equal(paintedBox(new Uint8Array(100), 10, 10), undefined, 'nothing painted, no box');
  // Each eye's box is on its own side: the character's left on the high side here.
  measureLayerFace(face, id => id === 2 || id === 4 ? {alpha, width: 10, height: 10} : null, {middle: .5, leftHigh: true});
  near(face.eyes.boxes.L[0], .75); near(face.eyes.boxes.R[0], .25);
  assert.equal(face.mouth.box, undefined, 'the mouth has nothing painted');
  // The stage's features: an eye per side, each state the whites under its eyelids, the iris sliding by the reach.
  const src = id => `pic${id}`, out = layerFeatures(face, src, {eyeL: 'Left eye'});
  assert.deepEqual(out.features.map(f => [f.id, f.kind, f.layer]), [['eyeL', 'eye', true], ['eyeR', 'eye', true]]);
  assert.deepEqual(out.features[0].states[2], {name: 'Closed', under: 'pic2', over: 'pic6'});
  assert.deepEqual(out.features[0].pupil, {src: 'pic3', size: 1, range: [.3, .3]});
  assert.equal(out.features[0].name, 'Left eye');
  // A deleted texture leaves its slot empty; a stored face is cleaned against the textures there are.
  forgetLayerTexture(face, 6); assert.equal(face.eyes.lids[2].texture, undefined);
  const read = readLayerFace({...structuredClone(face), extras: [{id: 'blush', texture: 99}, {id: 'ghost', texture: 2}]}, new Set([1, 2, 3, 4]));
  assert.deepEqual(read.extras, [{id: 'blush'}], 'unknown extras go, a missing texture empties its slot');
  assert.equal(read.eyes.lids[1].texture, undefined, 'texture 5 is gone');
  assert.equal(readLayerFace(face, new Set([2])), null, 'without its face texture there is no face');
});

test('a single pupil (the tutorial’s) is told from irises painted in place, and sits in the middle of each eye’s whites', () => {
  // 20 × 10 pictures, the left eye's whites at columns 12..15, rows 3..5; the right's at 4..7.
  const pic = cells => { const a = new Uint8Array(200); for (const [x, y] of cells) a[y * 20 + x] = 255; return {alpha: a, width: 20, height: 10}; };
  const area = (x0, x1, y0, y1) => { const out = []; for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) out.push([x, y]); return out; };
  const whites = pic([...area(12, 15, 3, 5), ...area(4, 7, 3, 5)]);
  const inPlace = pic([[13, 4], [14, 4], [5, 4], [6, 4]]), single = pic(area(8, 11, 6, 9));
  const face = {...newLayerFace(1), eyes: {...newLayerFace(1).eyes, whites: 2, iris: 3}};
  const measure = iris => measureLayerFace(structuredClone(face), id => id === 2 ? whites : id === 3 ? iris : null, {middle: .5, leftHigh: true});
  assert.equal(measure(inPlace).eyes.irisStamp, undefined, 'irises painted inside the whites slide as a layer');
  const m = measure(single);
  assert.equal(m.eyes.irisStamp, true, 'a pupil painted away from the whites is a single pupil');
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
  // Its painted part, a pixel of margin around columns 8..11 and rows 6..9: x 7..12 of 20, y 5..10 of 10.
  [7 / 20, .5, 13 / 20, 1].forEach((v, k) => near(m.eyes.irisCrop[k], v));
  near(m.eyes.irisAspect, (6 / 20 * 20) / (5 / 10 * 10));
  const out = layerFeatures(m, id => `pic${id}`);
  const left = out.features.find(f => f.id === 'eyeL'), wl = m.eyes.whiteBoxes.L, box = m.eyes.boxes.L;
  assert.deepEqual(left.pupil.at, [wl[0], wl[1]], 'at the middle of its whites');
  near(left.pupil.size, m.eyes.irisSize * wl[2] / box[2]);
  // readFace keeps it on a layer eye; the preview draws the painted part there.
  const f = readFace({texture: 1, features: [left]});
  assert.deepEqual(f.features[0].pupil.crop, m.eyes.irisCrop);
  const log = [];
  const fake = name => new Proxy({canvas: {name}}, {get: (o, p) => p in o ? o[p] : (...args) => { if (p === 'drawImage') log.push([name, ...args]); }, set: (o, p, v) => { o[p] = v; return true; }});
  const recipe = faceRecipe({...f, features: f.features.map(x => ({...x, states: [{name: 'Open', under: PNG(1)}], pupil: {...x.pupil, src: PNG(3)}}))}, {src: PNG(20), width: 200, height: 100});
  composeFace(fake('face'), recipe, new Map([[PNG(1), {src: PNG(1)}], [PNG(3), {src: PNG(3), naturalWidth: 40, naturalHeight: 20}], [PNG(20), {src: PNG(20)}]]), () => fake('scratch'));
  const drawn = log.find(([c, img]) => c === 'scratch' && img.src === PNG(3));
  near(drawn[2], 7 / 20 * 40); near(drawn[3], .5 * 20); near(drawn[4], 6 / 20 * 40); near(drawn[5], .5 * 20);
});

test('brows: bones by name, the inner end, middle and outer end found on the painted brow, and the stage’s brows', () => {
  assert.ok(isBrowBoneName('Brow.L') && isBrowBoneName('Eyebrow.R') && isBrowBoneName('BrowIn.L') && !isBrowBoneName('Brow'));
  assert.deepEqual(['Brow.L', 'Eyebrow.R', 'BrowIn.L', 'Brow_Inner.R', 'BrowMid.L', 'BrowMiddle.R', 'BrowOut.L', 'Brow Outer.R'].map(browRole),
    ['main', 'main', 'in', 'in', 'mid', 'mid', 'out', 'out']);
  // A 20 × 10 picture, the left brow (the high side) an arch over columns 11..18, four rows thick: rows 3..6 at the
  // ends, 1..4 in the middle.
  const alpha = new Uint8Array(200), paint = (x, y) => { for (let k = -1; k <= 2; k++) alpha[(y + k) * 20 + x] = 255; };
  [[11, 4], [12, 3], [13, 3], [14, 2], [15, 2], [16, 3], [17, 3], [18, 4]].forEach(([x, y]) => paint(x, y));
  alpha[9 * 20 + 19] = 255; // a speck
  const [inner, mid, outer] = browPoints(alpha, 20, 10, [.5, 1], .5);
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
  near(inner[0], 11.5 / 20); near(outer[0], 18.5 / 20); near(inner[1], 1 - 5 / 10, 'down the middle of its thickness');
  near(mid[0], 15 / 20); assert.ok(mid[1] > inner[1], 'the middle is on the arch, above the ends');
  // The right brow (the low side): its inner end is the one near the middle, its high end.
  const right = new Uint8Array(200); [[2, 4], [3, 4], [4, 4], [5, 4], [6, 4], [7, 4]].forEach(([x, y]) => { right[y * 20 + x] = 255; });
  const [rIn, , rOut] = browPoints(right, 20, 10, [0, .5], .5);
  near(rIn[0], 7.5 / 20); near(rOut[0], 2.5 / 20);
  // Measured: each side's box and points; on the stage, each brow's bones by role, bend points across its box.
  const face = {...newLayerFace(1), brows: {states: [{name: 'Normal', texture: 2}, {name: 'Angry', texture: 3}], boxes: {}, points: {}}};
  measureLayerFace(face, id => id === 2 ? {alpha, width: 20, height: 10} : null, {middle: .5, leftHigh: true});
  assert.ok(face.brows.boxes.L && !face.brows.boxes.R, 'only the left brow is painted');
  face.brows.bones = {L: {main: 5, in: 6, mid: 7, out: 8}};
  const controlOf = id => ({bone: id * 10, parent: 1});
  const left = layerFeatures(face, id => `pic${id}`, {}, controlOf).features.find(f => f.id === 'browL');
  assert.equal(left.kind, 'brow'); assert.equal(left.layer, true);
  assert.deepEqual(left.states.map(s => s.over), ['pic2', 'pic3']);
  assert.deepEqual(left.control, {bone: 50, parent: 1});
  const b = face.brows.boxes.L;
  assert.deepEqual(left.bend.map(p => p.bone), [60, 70, 80]);
  near(left.bend[0].at, (inner[0] - (b[0] - b[2] / 2)) / b[2]);
  // Paired, a right brow follows the left's bones, mirrored.
  face.brows.boxes.R = [.25, .6, .4, .2]; face.brows.points.R = [rIn, [.25, .62], rOut]; face.brows.pair = true;
  const right2 = layerFeatures(face, id => `pic${id}`, {}, controlOf).features.find(f => f.id === 'browR');
  assert.deepEqual(right2.control, {bone: 50, parent: 1}); assert.equal(right2.pairMirror, true);
  // readFace keeps them; the preview raises a brow a quarter of its length.
  const read = readFace({texture: 1, features: [left, right2]});
  assert.deepEqual(read.features[0].bend.map(p => p.bone), [60, 70, 80]); assert.equal(read.features[1].pairMirror, true);
  const log = [];
  const fake = name => new Proxy({canvas: {name}}, {get: (o, p) => p in o ? o[p] : (...args) => { if (p === 'translate') log.push(args); }, set: (o, p, v) => { o[p] = v; return true; }});
  composeFace(fake('face'), faceRecipe({...read, features: [read.features[0]]}, {src: PNG(20), width: 100, height: 100}, {browL: {r: 1}}), new Map(), () => fake('s'));
  near(log[0][1], ((1 - b[1] - b[3] / 2) + b[3] / 2) * 100 - .25 * b[2] * 100);
});

test('eye rig bones: each eye follows its own bone, paired eyes one bone, and the figure names the joints', async () => {
  const {emptyModel, addPart} = await import('../src/modeler/model.mjs');
  const {addTexture} = await import('../src/modeler/uv.mjs');
  const {addBone} = await import('../src/modeler/armature.mjs');
  const {modelDocument} = await import('../src/modeler/export-figure.mjs');
  const {cube} = await import('../src/modeler/primitives.mjs');
  const Mesh = await import('../src/modeler/mesh.mjs');
  const PIC = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=';
  const model = emptyModel(), face = addTexture(model, {name: 'Face', src: PIC, width: 1, height: 1}), whites = addTexture(model, {name: 'EyeWhites', src: PIC, width: 1, height: 1});
  const mesh = Mesh.cloneMesh(cube(1)); for (const f of mesh.faces) { f.uv = [[0, 0], [1, 0], [1, 1], [0, 1]]; f.t = face.id; }
  addPart(model, {name: 'Face', mesh});
  const head = addBone(model, {name: 'Head', head: [0, -.5, 0], tail: [0, .5, 0]});
  const left = addBone(model, {name: 'Iris.L', head: [.2, .1, .5], tail: [.2, .3, .5], parent: head.id}), right = addBone(model, {name: 'Iris.R', head: [-.2, .1, .5], tail: [-.2, .3, .5], parent: head.id});
  left.face = right.face = true; left.reach = right.reach = 0;
  model.face = {...newLayerFace(face.id), eyes: {whites: whites.id, lids: [], reach: [.3, .3], boxes: {L: [.75, .6, .2, .1], R: [.25, .6, .2, .1]}, bones: {L: left.id, R: right.id}}};
  const controls = f => layerFeatures(f, () => PIC, {}, id => ({bone: id * 10, parent: 1})).features.map(x => x.control?.bone);
  assert.deepEqual(controls(model.face), [left.id * 10, right.id * 10], 'each eye its own bone');
  assert.deepEqual(controls({...model.face, eyes: {...model.face.eyes, pair: true}}), [left.id * 10, left.id * 10], 'paired, the left bone moves both');
  assert.deepEqual(controls({...model.face, eyes: {...model.face.eyes, pair: true, bones: {R: right.id}}}), [right.id * 10, right.id * 10], 'or the right when only it is rigged');
  // On the figure: the joints of the bone and of the head it hangs from.
  const figure = modelDocument(model).document.figure_types[0], byName = name => figure.segments.find(s => s.name === name).segment_id;
  const eyes = figure._styk.spatialMesh.face.features;
  assert.deepEqual(eyes.map(f => f.control), [{bone: byName('Iris.L'), parent: byName('Head')}, {bone: byName('Iris.R'), parent: byName('Head')}]);
  assert.equal(figure.segments.find(s => s.name === 'Iris.L')._stykControl?.level, 'face', 'the eye bone is a face control on the stage');
});

// On the stage, with the engine (StykNowdz on the Rust engine): the face's values key, tween and save with the pose.
import {cube} from '../src/modeler/primitives.mjs';
import {emptyModel, addPart, readModel} from '../src/modeler/model.mjs';
import {addTexture} from '../src/modeler/uv.mjs';
import {modelDocument} from '../src/modeler/export-figure.mjs';
import * as Mesh from '../src/modeler/mesh.mjs';
import {ownedEditorFor} from './support/owned-editor.mjs';
import {engineBuilt} from './support/engine-node.mjs';

const REAL_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=';
function facedModel() {
  const model = emptyModel(), tex = addTexture(model, {name: 'Head', src: REAL_PNG, width: 1, height: 1});
  const mesh = Mesh.cloneMesh(cube(1)); for (const f of mesh.faces) { f.uv = [[0, 0], [1, 0], [1, 1], [0, 1]]; f.t = tex.id; }
  addPart(model, {name: 'Head', mesh});
  const f = face(); f.texture = tex.id;
  for (const feature of f.features) for (const s of feature.states) { if (s.over) s.over = REAL_PNG; if (s.under) s.under = REAL_PNG; }
  f.features[0].pupil.src = REAL_PNG;
  model.face = f;
  return readModel(JSON.parse(JSON.stringify(model)));
}
/** A scene holding the model, placed as Add to animation does, and selected. */
function sceneWith(model) {
  const e = ownedEditorFor({demo: false, layerTimeline: true, propertyChannels: true});
  e.importFigure(modelDocument(model).document, {position: {x: 200, y: 200}});
  return e;
}

test('a model with a face reaches the stage: the engine keeps each object’s values, in one undo step each', {skip: !engineBuilt}, async () => {
  const model = facedModel();
  assert.ok(model.face && model.face.features.length === 5, 'the face survives reading the model');
  const e = sceneWith(model);
  assert.equal(e.face.texture, 0, 'the face draws on texture slot 0');
  assert.equal(e.faceValues().eyeL.s, 0, 'at rest');
  assert.equal(e.setFaceValues({eyeL: {s: 1}}), true);
  assert.equal(e.faceValues().eyeL.s, 1);
  assert.equal(e.setFaceValues({eyeL: {x: 0}}), false, 'rest values change nothing');
  e.undo(); assert.equal(e.faceValues().eyeL.s, 0, 'one undo step');
  e.setFaceValues({eyeL: {x: .5, s: 1}}, {linked: true});
  assert.deepEqual(e.faceValues().eyeR, e.faceValues().eyeL, 'linked eyes move together'); assert.equal(e.faceValues().eyeR.x, .5);
  assert.equal(e.setFaceValues({ghost: {s: 1}}), false, 'unknown features are ignored');
  const {buildContainerV2, decodeDocument} = await import('./support/native-files.mjs');
  const saved = (await decodeDocument(await buildContainerV2(e.serialize(), 'styk'), 'styk')).document;
  const again = ownedEditorFor({demo: false, layerTimeline: true, propertyChannels: true}, saved); again.select(e.selectedUid);
  assert.deepEqual(again.faceValues(), e.faceValues(), 'a saved project keeps the face and its values');
  assert.equal(e.resetFace(), true); assert.equal(e.faceValues().eyeL.s, 0); assert.equal(e.resetFace(), false);
});

test('between keys the look tweens and states hold', {skip: !engineBuilt}, () => {
  const e = sceneWith(facedModel()), uid = e.selectedUid; e.setFrameDuration(20); e.select(uid); e.autoKey = true;
  const key = (tick, values) => { e.seek(tick, {allowBeyondEnd: true}); e.select(uid); e.setFaceValues(values); };
  key(0, {eyeL: {x: -1}, mouth: {s: 0}}); key(10, {eyeL: {x: 1}, mouth: {s: 1}});
  e.sheetSetEasing([e.layerForUid(uid)], 0, 20, {interpolation: 'linear'});
  const at = tick => { e.seek(tick, {allowBeyondEnd: true}); e.select(uid); return e.faceValues(); };
  assert.equal(at(10).mouth.s, 1, 'the second key took'); assert.equal(at(0).eyeL.x, -1, 'the first key kept its look');
  const mid = at(5);
  assert.ok(Math.abs(mid.eyeL.x) < .5, `look halfway (${mid.eyeL.x})`); assert.equal(mid.mouth.s, 0, 'the mouth holds until the next key');
});

test('blink: closed at the playhead, back as it was two frames on, the playhead kept', {skip: !engineBuilt}, () => {
  const e = sceneWith(facedModel()), uid = e.selectedUid; e.setFrameDuration(20); e.select(uid);
  e.seek(6); e.select(uid);
  assert.equal(e.blinkFace([['eyeL', 1]]), true);
  assert.equal(e.tick, 6); assert.equal(e.selectedUid, uid);
  const s = tick => { e.seek(tick); e.select(uid); return e.faceValues().eyeL.s; };
  assert.deepEqual([s(5), s(6), s(7), s(8), s(12)], [0, 1, 1, 0, 0]);
  assert.equal(Boolean(e.autoKey), false, 'auto key as it was');
});

test('a face from layers reaches the stage: its pictures go with the figure and its eyes look on their own', {skip: !engineBuilt}, () => {
  const model = emptyModel(), face = addTexture(model, {name: 'Face', src: REAL_PNG, width: 1, height: 1});
  const whites = addTexture(model, {name: 'EyeWhites', src: REAL_PNG, width: 1, height: 1}), iris = addTexture(model, {name: 'Iris', src: REAL_PNG, width: 1, height: 1});
  const mesh = Mesh.cloneMesh(cube(1)); for (const f of mesh.faces) { f.uv = [[0, 0], [1, 0], [1, 1], [0, 1]]; f.t = face.id; }
  addPart(model, {name: 'Face', mesh});
  model.face = {...newLayerFace(face.id), eyes: {whites: whites.id, iris: iris.id, lids: [{name: 'Open'}, {name: 'Closed'}], reach: [.3, .3], boxes: {L: [.75, .6, .2, .1], R: [.25, .6, .2, .1]}}};
  const read = readModel(JSON.parse(JSON.stringify(model)));
  assert.equal(read.face.layers, true, 'the face survives reading the model');
  const e = sceneWith(read);
  assert.deepEqual(e.face.features.map(f => [f.id, f.layer]), [['eyeL', true], ['eyeR', true]]);
  assert.equal(e.face.features[0].states[0].under, REAL_PNG, 'the figure carries the pictures');
  assert.equal(e.face.features[0].pupil?.src, REAL_PNG, 'and the iris');
  e.setFaceValues({eyeL: {x: 1}});
  assert.equal(e.faceValues().eyeL.x, 1); assert.equal(e.faceValues().eyeR?.x ?? 0, 0, 'each eye looks on its own');
});

test('an eye-rigged face opens the face panel from its badge, its eye states listed there', {skip: !engineBuilt}, async () => {
  // The eye rig makes the iris bones face controls; the badge still opens the face panel (where the states are picked),
  // and the Face controls switch shows the joints.
  const {addBone} = await import('../src/modeler/armature.mjs');
  const {faceBadges} = await import('../src/face-badges.mjs');
  const {rigControlIsFace} = await import('../src/rig-control-details.mjs');
  const model = emptyModel(), face = addTexture(model, {name: 'Face', src: REAL_PNG, width: 1, height: 1});
  const whites = addTexture(model, {name: 'EyeWhites', src: REAL_PNG, width: 1, height: 1});
  const mesh = Mesh.cloneMesh(cube(1)); for (const f of mesh.faces) { f.uv = [[0, 0], [1, 0], [1, 1], [0, 1]]; f.t = face.id; }
  addPart(model, {name: 'Face', mesh});
  const head = addBone(model, {name: 'Head', head: [0, -.5, 0], tail: [0, .5, 0]});
  const left = addBone(model, {name: 'Iris.L', head: [.2, .1, .5], tail: [.2, .3, .5], parent: head.id}), right = addBone(model, {name: 'Iris.R', head: [-.2, .1, .5], tail: [-.2, .3, .5], parent: head.id});
  left.face = right.face = true; left.reach = right.reach = 0;
  model.face = {...newLayerFace(face.id), eyes: {whites: whites.id, lids: [{name: 'Open'}, {name: 'Half'}, {name: 'Closed'}], reach: [.3, .3], boxes: {L: [.75, .6, .2, .1], R: [.25, .6, .2, .1]}, bones: {L: left.id, R: right.id}}};
  const e = sceneWith(readModel(JSON.parse(JSON.stringify(model))));
  const g = [...e.geometry.objects.values()].find(o => o?.obj);
  assert.ok(g.segments.some(s => rigControlIsFace(s.seg)), 'the eye bones are face controls');
  const [badge] = faceBadges(e, p => ({x: p.x, y: p.y}));
  assert.equal(badge?.painted, true, 'the badge opens the face panel');
  assert.equal(badge.joints, true);
  assert.deepEqual(e.face.features.find(f => f.kind === 'eye').states.map(s => s.name), ['Open', 'Half', 'Closed'], 'the panel lists the eye states');
});

test('Both sides together sets a face from layers’ two eyes (and brows) as one only when the eye rig pairs them', {skip: !engineBuilt}, async () => {
  const {addBone} = await import('../src/modeler/armature.mjs');
  const scene = pair => {
    const model = emptyModel(), face = addTexture(model, {name: 'Face', src: REAL_PNG, width: 1, height: 1});
    const mesh = Mesh.cloneMesh(cube(1)); for (const f of mesh.faces) { f.uv = [[0, 0], [1, 0], [1, 1], [0, 1]]; f.t = face.id; }
    addPart(model, {name: 'Face', mesh});
    const head = addBone(model, {name: 'Head', head: [0, -.5, 0], tail: [0, .5, 0]});
    const left = addBone(model, {name: 'Iris.L', head: [.2, .1, .5], tail: [.2, .3, .5], parent: head.id}), right = addBone(model, {name: 'Iris.R', head: [-.2, .1, .5], tail: [-.2, .3, .5], parent: head.id});
    left.face = right.face = true; left.reach = right.reach = 0;
    model.face = {...newLayerFace(face.id), eyes: {lids: [{name: 'Open'}, {name: 'Half'}, {name: 'Closed'}], reach: [.3, .3], boxes: {L: [.75, .6, .2, .1], R: [.25, .6, .2, .1]}, bones: {L: left.id, R: right.id}, ...(pair ? {pair: true} : {})},
      brows: {states: [{name: 'Normal'}], boxes: {L: [.75, .4, .2, .05], R: [.25, .4, .2, .05]}, points: {}, ...(pair ? {pair: true} : {})}};
    return sceneWith(readModel(JSON.parse(JSON.stringify(model))));
  };
  const paired = scene(true);
  assert.equal(paired.face.features.find(f => f.id === 'eyeR').link, 'eyeL', 'the paired right eye is linked with the left');
  assert.equal(paired.face.features.find(f => f.id === 'browR').link, 'browL');
  const undo = paired._undo.length;
  paired.setFaceValues({eyeL: {s: 1}}, {linked: true});
  assert.equal(paired.faceValues().eyeR.s, 1, 'one click sets both eyes');
  assert.equal(paired._undo.length, undo + 1, 'as one step');
  paired.setFaceValues({browL: {a: .5, r: .25}}, {linked: true});
  assert.equal(paired.faceValues().browR.r, .25, 'both brows raise');
  assert.equal(paired.faceValues().browR.a, -.5, 'and tilt alike (the other side turns the other way)');
  paired.setFaceValues({eyeL: {s: 2}}, {linked: false});
  assert.equal(paired.faceValues().eyeR.s, 1, 'with Both sides together off, one side');
  const apart = scene(false);
  assert.equal(apart.face.features.find(f => f.id === 'eyeR').link, undefined, 'unpaired eyes are not linked');
  apart.setFaceValues({eyeL: {s: 1}}, {linked: true});
  assert.equal(apart.faceValues().eyeR.s ?? 0, 0, 'unpaired, one click sets one eye');
});
