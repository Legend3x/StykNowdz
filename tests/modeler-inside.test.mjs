// The inside of open parts (docs/BLENDER-LITE.md, "Inside of open parts"): a texture's inside, painted on the back of
// open parts (a hood, a cape), shown there in 3D Nowdz and on the stage.
import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyModel, addPart, readModel} from '../src/modeler/model.mjs';
import {plane, cube} from '../src/modeler/primitives.mjs';
import {addInside, insidesOf, removeTexture, addTexture} from '../src/modeler/uv.mjs';
import {meshTriangles} from '../src/modeler/texture-paint.mjs';
import {modelToFigure} from '../src/modeler/export-figure.mjs';
import {validateSpatialMesh} from '../src/spatial-mesh.mjs';
import {paint, cameraFrame, defaultCamera} from '../src/modeler/viewport.mjs';
import {appendParts} from '../src/modeler/append-model.mjs';
import * as M from '../src/modeler/mesh.mjs';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const OTHER = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
/** A model with a hood (an open plane) and a head (a closed cube), both on texture 1. */
function hooded() {
  const model = emptyModel();
  model.toon = {shadows: true};
  const tex = addTexture(model, {name: 'Skin', src: PNG, width: 64, height: 64});
  const uv = [[0, 0], [1, 0], [1, 1], [0, 1]];
  const hood = addPart(model, {name: 'Hood', mesh: plane(1, 0), position: [0, 1, 0]});
  hood.mesh.faces[0].t = tex.id; hood.mesh.faces[0].uv = uv.map(p => p.slice());
  const head = addPart(model, {name: 'Head', mesh: M.cloneMesh(cube(1)), position: [0, 0, 0]});
  head.mesh.faces.forEach(f => { f.t = tex.id; f.uv = f.v.map((_, k) => uv[k].slice()); });
  return {model, tex, hood, head};
}

test('a texture gets an inside: a new texture, the same picture to start with, linked from it', () => {
  const {model, tex} = hooded();
  const inside = addInside(model, tex.id);
  assert.equal(inside.name, 'Skin inside');
  assert.equal(inside.src, tex.src, 'nothing changes until it is painted');
  assert.deepEqual([inside.width, inside.height], [64, 64]);
  assert.equal(tex.inside, inside.id);
  assert.deepEqual([...insidesOf(model)], [[tex.id, inside.id]]);
  assert.equal(addInside(model, tex.id), inside, 'asked again, the same one');
  assert.equal(addInside(model, 999), null, 'no such texture');
  // Kept when the model is read again; broken links are dropped.
  const read = readModel(JSON.parse(JSON.stringify(model)));
  assert.equal(read.textures.find(t => t.id === tex.id).inside, inside.id);
  const broken = JSON.parse(JSON.stringify(model));
  broken.textures[0].inside = broken.textures[0].id;
  assert.equal(readModel(broken).textures[0].inside, undefined, 'not its own inside');
  const missing = JSON.parse(JSON.stringify(model));
  missing.textures[0].inside = 77;
  assert.equal(readModel(missing).textures[0].inside, undefined, 'not a texture that is not there');
  const chain = JSON.parse(JSON.stringify(model));
  chain.textures[1].inside = chain.textures[0].id;
  const chained = readModel(chain).textures;
  assert.ok(chained.filter(t => t.inside !== undefined).length <= 1 && !chained.some(t => t.inside !== undefined && chained.find(x => x.id === t.inside)?.inside !== undefined), 'an inside has no inside');
});

test('deleting a texture deletes its inside; deleting an inside leaves the texture one picture both sides', () => {
  const {model, tex} = hooded();
  const inside = addInside(model, tex.id);
  removeTexture(model, inside.id);
  assert.equal(tex.inside, undefined);
  assert.equal(model.textures.length, 1);
  addInside(model, tex.id);
  removeTexture(model, tex.id);
  assert.equal(model.textures, undefined, 'both gone');
});

test('Paint mode: an open part\'s back paints the inside, its front the outside; a closed part has no back', () => {
  const {model, tex, hood, head} = hooded();
  const inside = addInside(model, tex.id);
  const items = [{mesh: hood.mesh, partId: hood.id}, {mesh: head.mesh, partId: head.id}];
  assert.ok(meshTriangles(items).every(t => t.tex === tex.id && !t.poly.back), 'without insides, as before');
  const tris = meshTriangles(items, {insides: insidesOf(model)});
  const hoodTris = tris.filter(t => t.poly.item === items[0]), backs = hoodTris.filter(t => t.poly.back);
  assert.equal(backs.length, 2, 'the quad\'s two triangles, turned round');
  assert.ok(backs.every(t => t.tex === inside.id));
  const fronts = hoodTris.filter(t => !t.poly.back);
  assert.ok(fronts.every(t => t.tex === tex.id));
  assert.ok(M.dot(fronts[0].normal, backs[0].normal) < 0, 'facing the other way');
  assert.ok(tris.filter(t => t.poly.item === items[1]).every(t => !t.poly.back), 'the head is closed');
});

test('3D Nowdz shows the inside on the back of an open part, shaded from the side you see', () => {
  const {model, tex, hood} = hooded();
  const inside = addInside(model, tex.id);
  const ctx = new Proxy({canvas: {width: 400, height: 300}, getTransform: () => ({multiply: () => ({})})}, {get: (target, key) => key in target ? target[key] : () => {}, set: () => true});
  const outsidePicture = {width: 4, height: 4, naturalWidth: 4, naturalHeight: 4}, insidePicture = {...outsidePicture};
  const textures = new Map([[tex.id, outsidePicture], [inside.id, insidePicture]]);
  const item = {mesh: hood.mesh, palette: model.palette}, depth = {unavailable: false, draw: () => ({gpu: true})};
  const look = pitch => paint(ctx, cameraFrame({...defaultCamera(), yaw: 0, pitch, target: [0, 0, 0]}, 400, 300), [item],
    {textures, insides: insidesOf(model), showGrid: false, toon: {shadows: true}, depth})[0];
  // The plane faces up (+y): seen from above its front, from below its back.
  const fromAbove = look(1), fromBelow = look(-1);
  assert.equal(fromAbove.back, false);
  assert.equal(fromAbove.image, outsidePicture);
  assert.equal(fromBelow.back, true);
  assert.equal(fromBelow.image, insidePicture);
  assert.equal(fromBelow.tex, inside.id, 'Paint mode paints the inside there');
  // Its back is lit as a face turned the other way would be (as on the stage).
  const turned = {mesh: {...hood.mesh, faces: hood.mesh.faces.map(f => ({...f, v: [...f.v].reverse(), uv: [...f.uv].reverse()}))}, palette: model.palette};
  const asTurned = paint(ctx, cameraFrame({...defaultCamera(), yaw: 0, pitch: -1, target: [0, 0, 0]}, 400, 300), [turned], {textures, showGrid: false, toon: {shadows: true}, depth})[0];
  assert.equal(asTurned.back, false);
  const light = poly => poly.vals.map(v => v[0].toFixed(9)).sort();
  assert.deepEqual(light(fromBelow), light(asTurned), 'lit from the side you see');
  // Without an inside the back shows the outside, lit as before.
  const plain = paint(ctx, cameraFrame({...defaultCamera(), yaw: 0, pitch: -1, target: [0, 0, 0]}, 400, 300), [item], {textures, showGrid: false, toon: {shadows: true}, depth})[0];
  assert.equal(plain.image, outsidePicture);
  assert.notDeepEqual(light(plain), light(fromBelow));
});

test('the stage shows an open part\'s back, with the inside, casting nothing on its own front', () => {
  const {model, tex} = hooded();
  const count = figure => figure._styk.spatialMesh.groups.map(g => [g.name, g.count]);
  const before = modelToFigure(model).figure;
  // Without a painted inside, open parts show from the front alone, as models are made to look.
  assert.ok(!count(before).some(([n]) => n.endsWith(' inside')));
  assert.equal(before._styk.spatialMesh.toon?.twins, undefined);
  const inside = addInside(model, tex.id);
  inside.src = OTHER;
  model.parts[0].castShadows = true;
  const {figure} = modelToFigure(model), mesh = figure._styk.spatialMesh;
  validateSpatialMesh(figure);
  const group = name => mesh.groups.find(g => g.name === name), at = name => mesh.groups.indexOf(group(name));
  assert.ok(!group('Head inside'), 'a closed part needs no back');
  const front = group('Hood'), back = group('Hood inside');
  const slots = g => new Set(Array.from({length: g.count}, (_, k) => mesh.textureIndex[g.start + k]));
  assert.deepEqual([...slots(front)].map(s => mesh.textures[s].src), [PNG]);
  assert.deepEqual([...slots(back)].map(s => mesh.textures[s].src), [OTHER], 'the back shows the inside');
  // The same triangles turned round, on points of their own at the same places.
  const tri = (g, k) => [0, 1, 2].map(c => mesh.indices[(g.start + k) * 3 + c]);
  const place = v => mesh.positions.slice(v * 3, v * 3 + 3);
  for (let k = 0; k < 2; k++) {
    const [a, b, c] = tri(front, k), [d, e, f] = tri(back, k);
    assert.ok([d, e, f].every(v => !tri(front, 0).includes(v) && !tri(front, 1).includes(v)));
    assert.deepEqual([place(a), place(c), place(b)], [place(d), place(e), place(f)]);
  }
  const [from, to, n] = mesh.toon.twins;
  assert.equal(n, 4);
  assert.ok(tri(back, 0).every(v => v >= from && v < from + n) && tri(front, 0).every(v => v >= to && v < to + n), 'the back\'s points stand for the front\'s');
  assert.ok(mesh.toon.casts.includes(at('Hood')) && !mesh.toon.casts.includes(at('Hood inside')), 'the front casts, the back does not');
  // Without outlines there are no shells; with one, its shell is listed so the stage spends no cast-shadow search on it.
  assert.equal(mesh.toon.shells, undefined);
  model.parts[0].outline = {on: true, thickness: 0.01, color: 0};
  const lined = modelToFigure(model).figure; validateSpatialMesh(lined);
  const shellGroups = lined._styk.spatialMesh.toon.shells.map(i => lined._styk.spatialMesh.groups[i].name);
  assert.deepEqual(shellGroups, ['Hood outline']);
  // Bad twins are refused.
  const bad = structuredClone(figure); bad._styk.spatialMesh.toon.twins = [from, to, mesh.positions.length];
  assert.throws(() => validateSpatialMesh(bad));
  const odd = structuredClone(figure); odd._styk.spatialMesh.toon.twins = [from, to];
  assert.throws(() => validateSpatialMesh(odd));
});

test('an open cloth\'s back moves with it on the stage', () => {
  const {model, tex} = hooded();
  addInside(model, tex.id);
  const cape = model.parts[0];
  cape.cloth = 'silk';
  const {figure} = modelToFigure(model), mesh = figure._styk.spatialMesh, cloth = mesh.cloth;
  const [from] = mesh.toon.twins;
  for (let i = 0; i < 4; i++) assert.ok(cloth.follow.some((v, k) => k % 2 === 0 && v === from + i && cloth.follow[k + 1] === i), `back point ${i} follows cloth point ${i}`);
  validateSpatialMesh(figure);
});

test('appending a part brings its texture\'s inside', () => {
  const {model: source, tex, hood} = hooded();
  const inside = addInside(source, tex.id);
  inside.src = OTHER;
  const target = emptyModel();
  appendParts(target, source, {parts: new Set([hood.id])});
  const outside = target.textures.find(t => t.src === PNG), copied = target.textures.find(t => t.src === OTHER);
  assert.ok(outside && copied);
  assert.equal(outside.inside, copied.id);
});
