// 3D Nowdz toon art: tapered and coloured outlines (line weights per point),
// custom shading normals for anime faces, and the per-point data behind them
// surviving edits, modifiers, saving and the trip to the stage.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../src/modeler/mesh.mjs';
import {cube, uvSphere} from '../src/modeler/primitives.mjs';
import {emptyModel, addPart, evaluatePart, readModel, catmullClark} from '../src/modeler/model.mjs';
import {outlineHull, partOutline, toonSettings, storedToon} from '../src/modeler/toon.mjs';
import {inkColor, shadowColor, readShade, toonThreshold, toonDeepThreshold, toonRimCut, rimColor, RIM_LIFT} from '../src/toon-shading.mjs';
import {splitBands, splitByShadow} from '../src/modeler/viewport.mjs';
import {validateMesh} from '../src/modeler/topology.mjs';
import {modelToFigure} from '../src/modeler/export-figure.mjs';
import {validateSpatialMesh} from '../src/spatial-mesh.mjs';
import {stageOf, facesOnStage, engineBuilt} from './support/stage-pose.mjs';

const near = (a, b, t = 1e-9) => assert.ok(Math.abs(a - b) <= t, `${a} ≉ ${b}`);

test('outlines taper with per-point line weights and can take each face\'s own colour', () => {
  const box = cube(1), normals = M.vertexNormals(box);
  M.setVData(box, 'line', [0], 0); M.setVData(box, 'line', [1], 2);
  const hull = outlineHull(box, .05, 9);
  assert.ok(validateMesh(hull).ok);
  near(M.length(M.sub(hull.verts[0], box.verts[0])), 0, 1e-12);
  near(M.length(M.sub(hull.verts[1], box.verts[1])), .1);
  near(M.length(M.sub(hull.verts[2], box.verts[2])), .05);
  assert.ok(M.dot(M.sub(hull.verts[1], box.verts[1]), normals[1]) > 0);
  // Coloured line art: each shell face keeps its face's colour and a darkening.
  box.faces[0].c = 3;
  const tinted = outlineHull(box, .05, 9, {fromPart: true, darken: .5});
  assert.deepEqual([tinted.faces[0].c, tinted.faces[0].ink], [3, .5]);
  assert.deepEqual(inkColor([200, 100, 50], 0), [200, 100, 50]);
  assert.deepEqual(inkColor([200, 100, 50], 1), [0, 0, 0]);
  const half = inkColor([200, 100, 50], .5);
  assert.ok(half.every((v, k) => v < [200, 100, 50][k]) && half[0] > half[1] && half[1] > half[2], 'darker, same hue order');
  // A mesh with traced lines and loose points (not yet evaluated) still gets a valid shell, point for point.
  const traced = cube(1); traced.verts.push([3, 0, 0], [4, 0, 0], [5, 5, 5]); traced.edges = [[8, 9]]; traced.loose = [10];
  const shell = outlineHull(traced, .05, 9, {fromPart: true});
  assert.ok(validateMesh(shell).ok); assert.equal(shell.verts.length, traced.verts.length);
  assert.deepEqual(shell.verts.slice(8), traced.verts.slice(8), 'points on no face get no line');
  assert.deepEqual(partOutline({outline: {on: true, thickness: .02, color: 2, fromPart: true, darken: 2}}, 10), {thickness: .02, color: 2, fromPart: true, darken: 1});
  // A strand tapers from its root (where it joins the rest) to a sharp tip.
  const g = {verts: [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 2, 0], [1, 2, 0], [0, 3, 0], [1, 3, 0]], faces: [{v: [0, 1, 3, 2], c: 0}, {v: [2, 3, 5, 4], c: 0}, {v: [4, 5, 7, 6], c: 0}]};
  const w = M.taperWeights(g, new Set([4, 5, 6, 7]));
  assert.ok(w[4] === 1 || w[5] === 1, 'full at the root'); assert.ok(Math.min(w[6], w[7]) < .5, 'thin at the tip');
});

test('per-point data follows edits, modifiers and saving', () => {
  const box = cube(1);
  M.setVData(box, 'line', [0, 1], .25); M.setVData(box, 'normal', [0], [0, 0, 1]);
  M.extrudeFaces(box, new Set([0])); assert.equal(M.lineWeightOf(box, 0), .25);
  M.deleteFaces(box, new Set([1]));
  assert.ok(validateMesh(box).ok);
  const lines = Object.values(box.vdata.line); assert.deepEqual(lines, [.25, .25], 'renumbered with the points');
  // A refused edit leaves the data exactly as it was.
  const before = JSON.stringify(box.vdata);
  assert.throws(() => M.bevelEdges(box, []));
  assert.equal(JSON.stringify(box.vdata), before);
  // Smooth (Catmull-Clark) keeps it; new points in between take the mean.
  const smooth = catmullClark(box); assert.ok(Object.keys(smooth.vdata.line).length > 2);
  // Mirror and the part's transform turn custom normals with the points.
  const model = emptyModel(), part = addPart(model, {name: 'Face', mesh: cube(1), position: [1, 0, 0], rotation: [0, Math.PI / 2, 0], mirror: true});
  M.setVData(part.mesh, 'normal', [0], [0, 0, 1]);
  const world = evaluatePart(part), custom = Object.values(world.vdata.normal);
  assert.equal(custom.length, 2, 'the mirrored copy has one too');
  near(custom[0][0], -custom[1][0], 1e-9); near(custom[0][2], custom[1][2], 1e-9);
  assert.ok(Math.abs(custom[0][0]) > .99, 'turned a quarter round Y: front becomes ±X');
  // Saving keeps valid data and drops broken entries.
  part.mesh.vdata.line = {0: 9, 1: 'x', 999: .5};
  const read = readModel(model);
  assert.deepEqual(read.parts[0].mesh.vdata.line, {0: 4});
});

test('shading normals: face the front, like a sphere, flatten, with strength', () => {
  const s = uvSphere(.5, 8, 6), all = new Set(s.verts.keys()), own = M.vertexNormals(s);
  const front = M.shadingNormals(s, all, 'direction', {direction: [0, 0, 1]});
  for (const n of Object.values(front)) assert.deepEqual(n.map(v => Math.round(v * 1e9) / 1e9), [0, 0, 1]);
  const ball = M.shadingNormals(s, all, 'sphere', {center: [0, 0, 0]});
  for (const [v, n] of Object.entries(ball)) near(M.dot(n, own[v]), 1, 1e-2);
  const flat = Object.values(M.shadingNormals(s, new Set([10, 11, 12]), 'flatten'));
  assert.deepEqual(flat[0], flat[1]); assert.deepEqual(flat[1], flat[2]);
  const half = M.shadingNormals(s, new Set([20]), 'direction', {direction: [0, 0, 1], strength: .5})[20];
  assert.ok(M.dot(half, [0, 0, 1]) > M.dot(own[20], [0, 0, 1]) && M.dot(half, [0, 0, 1]) < 1);
});

test('custom normals shade the stage: a face pointed front stays lit from the front and darkens from behind', {skip: !engineBuilt}, async () => {
  const build = normals => {
    const model = emptyModel(), part = addPart(model, {name: 'Head', mesh: uvSphere(.5, 16, 12), position: [0, 1, 0]});
    if (normals) M.setVData(part.mesh, 'normal', [...part.mesh.verts.keys()], normals(part.mesh));
    model.toon = {shadows: true, turn: -40, height: 20, size: .5, strength: .35};
    return model;
  };
  // The engine's faces for the model, from the front or turned round.
  const shadowed = async (model, turn = 0) => {
    const m = await facesOnStage(stageOf(model), new Map(), {turn});
    return {shadow: m.materials.filter(c => c >= m.shadowAt).length, count: m.materials.length};
  };
  const plain = await shadowed(build(null));
  assert.ok(plain.shadow > 0 && plain.shadow < plain.count, 'a plain sphere is partly in shadow');
  // Custom normals equal to the shape's own shade (nearly) the same.
  const same = await shadowed(build(mesh => { const own = M.vertexNormals(mesh); return v => own[v]; }));
  assert.ok(Math.abs(same.shadow - plain.shadow) <= plain.count * .1, `${same.shadow} vs ${plain.shadow}`);
  // All pointing front: no shadow from the front; seen from behind, all of it.
  const flat = build(() => [0, 0, 1]), exported = modelToFigure(flat).figure;
  assert.doesNotThrow(() => validateSpatialMesh(exported));
  assert.equal(exported._styk.spatialMesh.normals.length, exported._styk.spatialMesh.positions.length);
  assert.equal((await shadowed(flat)).shadow, 0);
  const back = await shadowed(flat, Math.PI); assert.equal(back.shadow, back.count);
  // Without toon shadows nothing about normals is exported.
  const noToon = build(() => [0, 0, 1]); delete noToon.toon;
  assert.equal(modelToFigure(noToon).figure._styk.spatialMesh.normals, undefined);
});

test('a shadow colour picked tints every shadow: kept with the model, Auto left out, bad ones ignored', () => {
  // Auto: darker, blue kept a little more (as before); picked: each colour multiplied by what white looks like in shadow.
  assert.deepEqual(shadowColor([200, 100, 50], .35), [130, 68, 40]);
  assert.deepEqual(shadowColor([200, 100, 50], .35, null), [130, 68, 40]);
  assert.deepEqual(shadowColor([200, 100, 50], .35, [170, 150, 210]), [133, 59, 41]);
  assert.deepEqual(shadowColor([255, 255, 255], .9, [12, 34, 56]), [12, 34, 56], 'white in shadow is the colour picked, whatever the darkness');
  assert.deepEqual(shadowColor([0, 0, 0], .35, [255, 255, 255]), [0, 0, 0]);
  for (const bad of [[1, 2], [1, 2, 256], [1, 2, -1], [1, 2.5, 3], 'purple', null, undefined, [1, 2, NaN]]) {
    assert.equal(readShade(bad), null, String(bad));
    assert.deepEqual(shadowColor([200, 100, 50], .35, bad), [130, 68, 40], 'a bad colour is Auto');
  }
  const model = {toon: {shadows: true, turn: -40, height: 20, size: .5, strength: .35}};
  assert.equal(toonSettings(model).shade, null, 'Auto by default');
  assert.equal(toonSettings({toon: {...model.toon, shade: [1, 2, 300]}}).shade, null);
  // Stored as picked, and Auto leaves no trace, so a model saved with Auto is as it was.
  assert.deepEqual(storedToon(model, {shade: [170, 150, 210]}), {...toonSettings(model), shade: [170, 150, 210]});
  model.toon = storedToon(model, {shade: [170, 150, 210]});
  assert.deepEqual(storedToon(model, {turn: 10}).shade, [170, 150, 210], 'changing the light keeps the colour');
  assert.ok(!('shade' in storedToon(model, {shade: null})), 'Auto: left out');
  assert.deepEqual(readModel(JSON.parse(JSON.stringify({...emptyModel(), toon: model.toon}))).toon.shade, [170, 150, 210], 'saved and reopened');
});

test('the stage gets the shadow colour picked, and the mesh check refuses a bad one', () => {
  const model = emptyModel();
  addPart(model, {name: 'Head', mesh: uvSphere(.5, 8, 6), position: [0, 1, 0]});
  model.toon = {shadows: true, turn: -40, height: 20, size: .5, strength: .35};
  assert.equal(modelToFigure(model).figure._styk.spatialMesh.toon.shade, undefined, 'Auto sends none');
  model.toon.shade = [170, 150, 210];
  const {figure} = modelToFigure(model);
  assert.deepEqual(figure._styk.spatialMesh.toon.shade, [170, 150, 210]);
  assert.doesNotThrow(() => validateSpatialMesh(figure));
  for (const bad of [[170, 150], [170, 150, 256], [170, 150.5, 0], '#aa96d2', [170, 150, -1]]) {
    const f = structuredClone(figure); f._styk.spatialMesh.toon.shade = bad;
    assert.throws(() => validateSpatialMesh(f), undefined, JSON.stringify(bad));
  }
  model.toon.shade = [1, 2, 999];
  assert.equal(modelToFigure(model).figure._styk.spatialMesh.toon.shade, undefined, 'a bad stored colour is Auto');
});

test('on the stage a shadow colour picked tints the shadow faces exactly as 3D Nowdz shows them', {skip: !engineBuilt}, async () => {
  const build = shade => {
    const model = emptyModel(); addPart(model, {name: 'Head', mesh: uvSphere(.5, 16, 12), position: [0, 1, 0]});
    model.toon = {shadows: true, turn: -40, height: 20, size: .5, strength: .35, ...(shade ? {shade} : {})};
    return model;
  };
  const auto = await facesOnStage(stageOf(build(null))), tinted = await facesOnStage(stageOf(build([170, 150, 210])));
  assert.deepEqual(tinted.materials, auto.materials, 'the shadow falls in the same place');
  assert.equal(tinted.shadowAt, auto.shadowAt);
  tinted.colors.slice(tinted.shadowAt).forEach((c, i) => assert.deepEqual(c, shadowColor(tinted.colors[i], .35, [170, 150, 210])));
  auto.colors.slice(auto.shadowAt).forEach((c, i) => assert.deepEqual(c, shadowColor(auto.colors[i], .35)));
});

test('a deep shadow: its cut-off sits inside the shadow, and the preview cuts faces into three bands', () => {
  for (let i = 0; i <= 50; i++) {
    const size = i / 50;
    assert.equal(toonDeepThreshold(size, 0), -1, 'none of the shadow');
    assert.ok(toonDeepThreshold(size, 1) <= toonThreshold(size), `never past the shadow's cut-off (size ${size})`);
    near(toonDeepThreshold(size, 1), toonThreshold(size), 1e-12);
    const half = toonDeepThreshold(size, .5);
    assert.ok(half > -1 && half < toonThreshold(size));
  }
  // A square whose left corners turn furthest from the light: lit on the right, then shadow, then deep on the left.
  const pts = [{x: 0, y: 0, d: 0}, {x: 10, y: 0, d: 0}, {x: 10, y: 10, d: 0}, {x: 0, y: 10, d: 0}];
  const side = [-1, 1, 1, -1], area = poly => Math.abs(poly.reduce((s, p, i) => { const q = poly[(i + 1) % poly.length]; return s + p.x * q.y - q.x * p.y; }, 0)) / 2;
  const bands = splitBands(pts, side, .5);
  assert.deepEqual(bands.map(([, band]) => band), [0, 1, 2]);
  near(bands.reduce((s, [poly]) => s + area(poly), 0), 100, 1e-9);
  near(area(bands[0][0]), 50); near(area(bands[1][0]), 25); near(area(bands[2][0]), 25);
  // Without a deep shadow it is the two-band split as before; whole faces stay whole.
  assert.deepEqual(splitBands(pts, side).map(([poly, band]) => [poly.length, band]), splitByShadow(pts, side).map(([poly, lit]) => [poly.length, lit ? 0 : 1]));
  assert.deepEqual(splitBands(pts, [1, 1, 1, 1], .5).map(([, band]) => band), [0]);
  assert.deepEqual(splitBands(pts, [-1, -1, -1, -1], .5).map(([, band]) => band), [2]);
  assert.deepEqual(splitBands(pts, [-.2, -.2, -.2, -.2], .5).map(([, band]) => band), [1]);
});

test('a deep shadow is kept with the model and sent to the stage, and the mesh check refuses a bad one', () => {
  const model = emptyModel();
  addPart(model, {name: 'Head', mesh: uvSphere(.5, 8, 6), position: [0, 1, 0]});
  model.toon = {shadows: true, turn: -40, height: 20, size: .5, strength: .35};
  assert.deepEqual([toonSettings(model).deep, toonSettings(model).deepSize], [false, .35], 'off by default');
  assert.equal(modelToFigure(model).figure._styk.spatialMesh.toon.deep, undefined, 'off sends none');
  model.toon = storedToon(model, {deep: true, deepSize: .6});
  assert.deepEqual(readModel(JSON.parse(JSON.stringify({...emptyModel(), toon: model.toon}))).toon.deep, true, 'saved and reopened');
  const {figure} = modelToFigure(model), toon = figure._styk.spatialMesh.toon;
  assert.equal(toon.deep, toonDeepThreshold(.5, .6));
  assert.ok(toon.deep < toon.threshold);
  assert.doesNotThrow(() => validateSpatialMesh(figure));
  for (const bad of [toon.threshold + .01, 'deep', 2, NaN]) {
    const f = structuredClone(figure); f._styk.spatialMesh.toon.deep = bad;
    assert.throws(() => validateSpatialMesh(f), undefined, String(bad));
  }
  model.toon.deepSize = 1;
  const all = modelToFigure(model).figure;
  assert.ok(all._styk.spatialMesh.toon.deep <= all._styk.spatialMesh.toon.threshold);
  assert.doesNotThrow(() => validateSpatialMesh(all), 'the whole shadow deep');
});

test('on the stage a deep shadow darkens the faces turned furthest from the light, as 3D Nowdz shows them', {skip: !engineBuilt}, async () => {
  const build = deep => {
    const model = emptyModel(); addPart(model, {name: 'Head', mesh: uvSphere(.5, 16, 12), position: [0, 1, 0]});
    model.toon = {shadows: true, turn: -40, height: 20, size: .5, strength: .35, deep, deepSize: .5, shade: [170, 150, 210]};
    return model;
  };
  const two = await facesOnStage(stageOf(build(false))), three = await facesOnStage(stageOf(build(true)));
  assert.equal(two.deepAt, null);
  assert.equal(three.deepAt, three.shadowAt * 2);
  three.colors.slice(three.deepAt).forEach((c, i) => assert.deepEqual(c, shadowColor(shadowColor(three.colors[i], .35, [170, 150, 210]), .35, [170, 150, 210])));
  const deep = three.materials.filter(m => m >= three.deepAt).length, shadow = three.materials.filter(m => m >= three.shadowAt && m < three.deepAt).length;
  assert.ok(deep > 0 && shadow > 0, `${deep} deep and ${shadow} shadow faces`);
  assert.ok(three.materials.filter(m => m < three.shadowAt).length > 0, 'and lit ones');
});

test('a rim light brightens lit edges, and the preview cuts it along its line (the shadow and deep shadow too)', () => {
  assert.equal(RIM_LIFT, .45);
  assert.deepEqual(rimColor([200, 100, 50]), [225, 170, 142], 'as the stage rounds it');
  assert.deepEqual(rimColor([255, 255, 255]), [255, 255, 255]);
  assert.deepEqual(rimColor([0, 0, 0]), [115, 115, 115]);
  assert.equal(toonRimCut(0), 0); assert.equal(toonRimCut(1), .8); near(toonRimCut(.35), .28);
  const pts = [{x: 0, y: 0, d: 0}, {x: 10, y: 0, d: 0}, {x: 10, y: 10, d: 0}, {x: 0, y: 10, d: 0}];
  const area = poly => Math.abs(poly.reduce((s, p, i) => { const q = poly[(i + 1) % poly.length]; return s + p.x * q.y - q.x * p.y; }, 0)) / 2;
  // All lit, the left half past the rim's line: rim on the left, plain lit on the right.
  const rimmed = splitBands(pts, [1, 1, 1, 1], null, [1, -1, -1, 1]);
  assert.deepEqual(rimmed.map(([, band]) => band), [3, 0]);
  near(area(rimmed[0][0]), 50); near(area(rimmed[1][0]), 50);
  // The rim only lights the lit part: shadow on the left, so the rim line runs across the cut.
  const mixed = splitBands(pts, [-1, 1, 1, -1], .5, [1, -1, 1, 1]);
  assert.deepEqual(mixed.map(([, band]) => band).sort(), [0, 1, 2, 3]);
  near(mixed.reduce((s, [poly]) => s + area(poly), 0), 100, 1e-9);
  for (const [poly, band] of mixed) assert.ok(poly.length >= 3 && area(poly) > 0, `band ${band}`);
  // Off, the bands are as before.
  assert.deepEqual(splitBands(pts, [-1, 1, 1, -1], .5).map(([, band]) => band), [0, 1, 2]);
});

test('a rim light is kept with the model and sent to the stage, and the mesh check refuses a bad one', () => {
  const model = emptyModel();
  addPart(model, {name: 'Head', mesh: uvSphere(.5, 8, 6), position: [0, 1, 0]});
  model.toon = {shadows: true, turn: -40, height: 20, size: .5, strength: .35};
  assert.deepEqual([toonSettings(model).rim, toonSettings(model).rimWidth], [false, .35], 'off by default');
  assert.equal(modelToFigure(model).figure._styk.spatialMesh.toon.rim, undefined, 'off sends none');
  model.toon = storedToon(model, {rim: true, rimWidth: .5});
  assert.equal(readModel(JSON.parse(JSON.stringify({...emptyModel(), toon: model.toon}))).toon.rim, true, 'saved and reopened');
  const {figure} = modelToFigure(model);
  assert.equal(figure._styk.spatialMesh.toon.rim, toonRimCut(.5));
  assert.doesNotThrow(() => validateSpatialMesh(figure));
  for (const bad of [-.1, 1.1, 'rim', NaN]) {
    const f = structuredClone(figure); f._styk.spatialMesh.toon.rim = bad;
    assert.throws(() => validateSpatialMesh(f), undefined, String(bad));
  }
  for (const width of [0, 1]) { model.toon.rimWidth = width; assert.doesNotThrow(() => validateSpatialMesh(modelToFigure(model).figure)); }
});

test('on the stage a rim light brightens the lit faces near the outline, as 3D Nowdz shows them', {skip: !engineBuilt}, async () => {
  const build = (rim, deep = false) => {
    const model = emptyModel(); addPart(model, {name: 'Head', mesh: uvSphere(.5, 16, 12), position: [0, 1, 0]});
    model.toon = {shadows: true, turn: -40, height: 20, size: .5, strength: .35, rim, rimWidth: .5, deep, deepSize: .5};
    return model;
  };
  const off = await facesOnStage(stageOf(build(false))), on = await facesOnStage(stageOf(build(true)));
  assert.equal(off.rimAt, null);
  assert.equal(on.rimAt, on.shadowAt * 2, 'after the shadows');
  on.colors.slice(on.rimAt).forEach((c, i) => assert.deepEqual(c, rimColor(on.colors[i])));
  const rimmed = on.materials.filter(m => m >= on.rimAt).length, lit = on.materials.filter(m => m < on.shadowAt).length;
  assert.ok(rimmed > 0 && lit > 0, `${rimmed} rim and ${lit} lit faces`);
  const both = await facesOnStage(stageOf(build(true, true)));
  assert.deepEqual([both.deepAt, both.rimAt], [both.shadowAt * 2, both.shadowAt * 3], 'the rim after the deep shadow');
  for (const [from, to] of [[0, both.shadowAt], [both.shadowAt, both.deepAt], [both.deepAt, both.rimAt], [both.rimAt, Infinity]]) {
    assert.ok(both.materials.some(m => m >= from && m < to), `faces in ${from}..${to}`);
  }
});
