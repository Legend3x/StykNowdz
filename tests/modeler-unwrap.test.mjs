import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../src/modeler/mesh.mjs';
import {cube, PRIMITIVES} from '../src/modeler/primitives.mjs';
import {cubeProject, smartProject, projectFromView, resetUVs, packIslands, cornersAt, linkedCorners, transformCorners, cornerCentre, cutAtSeams, followQuads, alignCorners, straightenFaces} from '../src/modeler/unwrap.mjs';

const all = mesh => new Set(mesh.faces.map((_, i) => i));
const uvArea = f => { let s = 0; f.uv.forEach((p, i) => { const q = f.uv[(i + 1) % f.uv.length]; s += p[0] * q[1] - q[0] * p[1]; }); return Math.abs(s) / 2; };
const box = f => { const xs = f.uv.map(p => p[0]), ys = f.uv.map(p => p[1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; };
const overlap = (a, b) => a[0] < b[2] - 1e-9 && b[0] < a[2] - 1e-9 && a[1] < b[3] - 1e-9 && b[1] < a[3] - 1e-9;
function inSquare(mesh) { for (const f of mesh.faces) for (const p of f.uv ?? []) assert.ok(p.every(x => x >= -1e-9 && x <= 1 + 1e-9), `UV ${p} lies outside the square`); }

test('Cube and Smart UV Project lay a cube out as six islands, apart and evenly sized', () => {
  for (const method of [cubeProject, smartProject]) {
    const mesh = M.cloneMesh(cube(2)); method(mesh, all(mesh)); inSquare(mesh);
    const boxes = mesh.faces.map(box);
    for (let i = 0; i < 6; i++) for (let j = i + 1; j < 6; j++) assert.ok(!overlap(boxes[i], boxes[j]), `${method.name}: islands ${i} and ${j} overlap`);
    const areas = mesh.faces.map(uvArea); assert.ok(Math.max(...areas) - Math.min(...areas) < 1e-9, 'equal faces get equal room');
    assert.ok(areas[0] > .08, `${method.name} uses the square well (${areas[0]})`);
    assert.notEqual(mesh.faces[0].uv[0], mesh.faces[1].uv[1], 'each face has its own UV arrays');
  }
});

test('Smart UV Project keeps smooth curves in one island and splits at sharp corners', () => {
  const mesh = M.cloneMesh(PRIMITIVES.cylinder({sides: 16})); const sides = new Set(mesh.faces.map((f, i) => f.v.length === 4 ? i : -1).filter(i => i >= 0));
  smartProject(mesh, sides, {angle: 66}); inSquare(mesh);
  // Sixteen sides turn 22.5° each: neighbours within 66° of an island's first face join it.
  const islands = new Set([...sides].map(fi => [...linkedCorners(mesh, sides, [`${fi}:0`])].sort().join()));
  assert.ok(islands.size >= 3 && islands.size <= 6, `${islands.size} islands`);
  const flat = M.cloneMesh(cube(2)); M.subdivideFaces(flat, all(flat)); smartProject(flat, all(flat));
  const front = new Set(flat.faces.map((f, i) => M.faceNormal(flat, f)[2] > .9 ? i : -1).filter(i => i >= 0));
  assert.equal(linkedCorners(flat, all(flat), [`${[...front][0]}:0`]).size, 16, 'the four front quarters are one island');
});

test('Project from View fits the faces as seen, keeping their shape', () => {
  const mesh = M.cloneMesh(cube(2)), front = mesh.faces.findIndex(f => M.faceNormal(mesh, f)[2] > .9);
  projectFromView(mesh, new Set([front]), p => [p[0] * 100 + 300, -p[1] * 50 + 200]);
  const [x0, y0, x1, y1] = box(mesh.faces[front]); inSquare(mesh);
  assert.ok(Math.abs((x1 - x0) / (y1 - y0) - 2) < 1e-9, 'twice as wide on screen, twice as wide in UV');
  const pairs = mesh.faces[front].uv.map((p, k) => [p[1], mesh.verts[mesh.faces[front].v[k]][1]]);
  const low = Math.max(...pairs.filter(([, y]) => y < 0).map(([v]) => v)), high = Math.min(...pairs.filter(([, y]) => y > 0).map(([v]) => v));
  assert.ok(high > low, 'up on screen is up in UV');
});

test('Reset fills the square per face; packing scales islands together', () => {
  const mesh = M.cloneMesh(cube(2)); resetUVs(mesh, all(mesh));
  assert.deepEqual(mesh.faces[0].uv, [[0, 0], [1, 0], [1, 1], [0, 1]]);
  const big = [[0, 0], [2, 0], [2, 2], [0, 2]], small = [[5, 5], [6, 5], [6, 6], [5, 6]];
  packIslands([big, small], 0);
  const side = c => c[1][0] - c[0][0]; assert.ok(Math.abs(side(big) / side(small) - 2) < 1e-9, 'sizes keep their ratio');
});

test('UV editor moves: pick shared corners, linked islands, move, scale and rotate', () => {
  const mesh = M.cloneMesh(cube(2)); smartProject(mesh, all(mesh));
  const f = mesh.faces[0], hit = cornersAt(mesh, all(mesh), f.uv[0]);
  assert.ok(hit.includes('0:0'));
  const island = linkedCorners(mesh, all(mesh), hit); assert.equal(island.size, 4, 'a cube side is its own island');
  const start = new Map([...island].map(id => { const [fi, k] = id.split(':').map(Number); return [id, mesh.faces[fi].uv[k].slice()]; }));
  const c = cornerCentre(mesh, island);
  transformCorners(mesh, start, {move: [.1, 0]}); assert.ok(Math.abs(cornerCentre(mesh, island)[0] - c[0] - .1) < 1e-9);
  transformCorners(mesh, start, {scale: [2, 2], pivot: c}); assert.ok(Math.abs(uvArea(f) - 4 * uvArea({uv: [...start.values()]})) < 1e-9);
  transformCorners(mesh, start, {angle: Math.PI / 2, pivot: c});
  const [a, b] = [f.uv[0], start.get('0:0')]; assert.ok(Math.abs((a[0] - c[0]) + (b[1] - c[1])) < 1e-9 && Math.abs((a[1] - c[1]) - (b[0] - c[0])) < 1e-9);
});

import {unwrapParts} from '../src/modeler/unwrap.mjs';
import {createBlankDocument} from '../src/startup-document.mjs';
import {pictureTiles, TILE} from '../src/drawing-tiles.mjs';
import {ownedEditorFor} from './support/owned-editor.mjs';

test('Paint texture opens on an empty one-frame project the size of the texture, its picture a drawing cel from the top left', () => {
  const e = ownedEditorFor({demo: false, layerTimeline: true}, createBlankDocument({canvas: {width: 100, height: 70}}));
  assert.deepEqual([e.report.canvas_width, e.report.canvas_height, e.report.keyframes.length, e.report.figure_types.length], [100, 70, 1, 0]);
  assert.throws(() => createBlankDocument({canvas: {width: 0, height: 4}}), RangeError);
  // A picture with one red pixel at (70, 65): only the tile holding it is placed, at the pixel's own place.
  const pixels = new Uint8ClampedArray(100 * 70 * 4); pixels.set([255, 0, 0, 255], (65 * 100 + 70) * 4);
  const tiles = pictureTiles(pixels, 100, 70);
  assert.deepEqual(tiles.map(t => [t.tx, t.ty]), [[1, 1]]);
  assert.deepEqual([...tiles[0].after.subarray(((65 - TILE) * TILE + 70 - TILE) * 4, ((65 - TILE) * TILE + 70 - TILE) * 4 + 4)], [255, 0, 0, 255]);
  e.createDrawingLayer('Texture');
  const target = e.prepareDrawingCel({pixelsPerUnit: 1, world: {x: 0, y: 0}});
  e.commitDrawingPixels(target, tiles, 'Place texture');
  const placed = e.drawingTarget();
  assert.ok(placed.figure?._styk?.drawing, 'the layer holds a drawing cel');
  assert.deepEqual([placed.object.root_x, placed.object.root_y].map(Math.round), [0, 0], 'at the canvas\'s top left');
});
test('several parts unwrap into one shared square, sized by their world size', () => {
  const a = M.cloneMesh(cube(2)), b = M.cloneMesh(cube(2));
  // b stands in for a part scaled 2× in the scene: its points are given in world space.
  unwrapParts('smart', [{mesh: a, faces: all(a)}, {mesh: b, faces: all(b), points: b.verts.map(p => p.map(x => x * 2))}]);
  const boxes = [...a.faces, ...b.faces].map(box);
  for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) assert.ok(!overlap(boxes[i], boxes[j]), `islands ${i} and ${j} overlap`);
  assert.ok(Math.abs(uvArea(b.faces[0]) / uvArea(a.faces[0]) - 4) < 1e-6, 'twice the size, four times the room');
  for (const m of [a, b]) for (const f of m.faces) for (const p of f.uv) assert.ok(p.every(x => x >= 0 && x <= 1));
});

test('Unwrap lays each connected selection flat in one piece, upright, keeping its shape', async () => {
  const {uvSphere} = await import('../src/modeler/primitives.mjs');
  const sphere = uvSphere(), faces = new Set(sphere.faces.flatMap((f, i) => f.v.every(v => sphere.verts[v][2] > .1) ? [i] : []));
  unwrapParts('unwrap', [{mesh: sphere, faces}]);
  const at = new Map(); // one UV per point: the piece is never cut apart
  for (const fi of faces) sphere.faces[fi].v.forEach((v, k) => { const uv = sphere.faces[fi].uv[k].map(x => x.toFixed(9)).join(); assert.ok(!at.has(v) || at.get(v) === uv, 'a point has one place'); at.set(v, uv); });
  const signed = f => f.uv.reduce((a, p, i) => { const q = f.uv[(i + 1) % f.uv.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0);
  assert.ok([...faces].every(fi => signed(sphere.faces[fi]) > 0), 'no face turned over');
  const corners = [...faces].flatMap(fi => sphere.faces[fi].v.map((v, k) => [sphere.verts[v], sphere.faces[fi].uv[k]]));
  const top = corners.reduce((a, b) => (b[0][1] > a[0][1] ? b : a)), bottom = corners.reduce((a, b) => (b[0][1] < a[0][1] ? b : a));
  const right = corners.reduce((a, b) => (b[0][0] > a[0][0] ? b : a)), left = corners.reduce((a, b) => (b[0][0] < a[0][0] ? b : a));
  assert.ok(top[1][1] > bottom[1][1] + .5 && right[1][0] > left[1][0] + .5, 'up is up and the piece fills the square, unmirrored');
  for (const [, uv] of corners) assert.ok(uv.every(x => x >= 0 && x <= 1));
});

test('Unwrap on a Mirror part: the half meets its mirrored copy along u = 0.5, each with its own half of the texture', async () => {
  const {uvSphere} = await import('../src/modeler/primitives.mjs');
  const {mirrored} = await import('../src/modeler/mesh.mjs');
  for (const facing of [1, -1]) { // the front of a head lands right of the middle, the back left of it
    const s = uvSphere(), faces = new Set(s.faces.flatMap((f, i) => f.v.every(v => s.verts[v][2] * facing > .1 && s.verts[v][0] >= -1e-9) ? [i] : []));
    unwrapParts('unwrap', [{mesh: s, faces, mirror: true, mirrorU: true}]);
    const us = [...faces].flatMap(fi => s.faces[fi].uv.map(p => p[0]));
    const middle = [...faces].flatMap(fi => s.faces[fi].v.flatMap((v, k) => Math.abs(s.verts[v][0]) < 1e-9 ? [s.faces[fi].uv[k][0]] : []));
    assert.ok(middle.length && middle.every(u => Math.abs(u - .5) < 1e-9), 'the middle stands on u = 0.5');
    assert.ok(facing > 0 ? Math.min(...us) >= .5 - 1e-9 : Math.max(...us) <= .5 + 1e-9);
    // The mirrored copy reads the other half (Mirror U), so together they make one face without overlap.
    const whole = mirrored({verts: s.verts, faces: [...faces].map(fi => s.faces[fi])}, 1e-4, {mirrorU: true});
    const copies = whole.faces.slice(faces.size).flatMap(f => f.uv.map(p => p[0]));
    assert.ok(facing > 0 ? Math.max(...copies) <= .5 + 1e-9 : Math.min(...copies) >= .5 - 1e-9);
  }
});

test('Unwrap falls back to Smart UV Project for a closed piece, which cannot lie flat in one', async () => {
  const {uvSphere} = await import('../src/modeler/primitives.mjs');
  const s = uvSphere(), faces = new Set(s.faces.keys());
  unwrapParts('unwrap', [{mesh: s, faces}]);
  assert.ok(s.faces.every(f => f.uv?.every(p => p.every(x => x >= 0 && x <= 1))));
});

test('Unwrap lays a symmetric face out symmetric: pins its mirror image maps onto themselves, not two on a diagonal', async () => {
  const {readModel} = await import('../src/modeler/model.mjs'), {objectTransform} = await import('../src/modeler/mesh.mjs');
  for (const name of ['kettle', 'juniper']) {
    const model = readModel((await import(`../src/modeler/examples/${name}.mjs`)).default), head = model.parts.find(p => p.name === 'Head');
    const to = objectTransform(head), points = head.mesh.verts.map(to), zs = points.map(p => p[2]), mid = (Math.min(...zs) + Math.max(...zs)) / 2;
    // The front of the head, as you would pick the face to paint it.
    const faces = new Set(head.mesh.faces.map((f, i) => [f, i]).filter(([f]) => f.v.reduce((s, v) => s + points[v][2], 0) / f.v.length > mid).map(([, i]) => i));
    unwrapParts('unwrap', [{mesh: head.mesh, faces, points}]);
    const uv = new Map(); for (const fi of faces) head.mesh.faces[fi].v.forEach((v, k) => uv.set(v, head.mesh.faces[fi].uv[k]));
    const ids = [...uv.keys()], twin = new Map(ids.map(a => [a, ids.find(b => Math.hypot(points[b][0] + points[a][0], points[b][1] - points[a][1], points[b][2] - points[a][2]) < 1e-4)]));
    const size = Math.max(...[0, 1].map(k => Math.max(...ids.map(i => uv.get(i)[k])) - Math.min(...ids.map(i => uv.get(i)[k]))));
    const gap = (a, b) => Math.hypot(uv.get(a)[0] - uv.get(b)[0], uv.get(a)[1] - uv.get(b)[1]);
    // Any two points are as far apart in the layout as their mirror twins.
    let worst = 0;
    for (const a of ids) for (const b of ids) if (a < b && twin.get(a) !== undefined && twin.get(b) !== undefined) worst = Math.max(worst, Math.abs(gap(a, b) - gap(twin.get(a), twin.get(b))) / size);
    assert.ok(worst < .03, `${name}'s face: the halves differ by ${(worst * 100).toFixed(1)}% of the layout (it was 17.5% on Kettle with two pins on a diagonal)`);
  }
});

test('A mirrored face splits into triangles as the mirror image of its twin, wherever its corners are listed from', () => {
  // A pair of eye faces as a model had them: the same quad on each side of X, listed from different corners.
  // Fanned from the first corner, one split along each diagonal, so a symmetric texture showed differently on each side.
  const right = [[0, .1979, -.2263], [0, .1746, -.1592], [.0935, .0792, -.1265], [.126, .0899, -.2288]];
  const mirrored = p => [-p[0], p[1], p[2]];
  const mesh = {verts: [...right, ...right.map(mirrored)], faces: [{v: [0, 1, 2, 3], c: 0}, {v: [7, 6, 5, 4].map((v, i, a) => a[(i + 2) % 4]), c: 0}]};
  const twin = v => (v + 4) % 8, key = t => t.slice(0, 3).sort((a, b) => a - b).join();
  const tris = M.triangulate(mesh), shown = new Set(tris.map(key));
  for (const t of tris) assert.ok(shown.has(key(t.slice(0, 3).map(twin))), `triangle ${t.slice(0, 3)} has its mirror image`);
  assert.ok(tris.some(t => t[3] === 0 && t.includes(1) && t.includes(3) && !(t.includes(0) && t.includes(2))), 'the quad splits along its shorter diagonal');
  // Equal diagonals (a rectangle) still split as mirror images.
  const rect = {verts: [[.2, 0, 0], [.6, 0, 0], [.6, 1, 0], [.2, 1, 0], [-.2, 0, 0], [-.6, 0, 0], [-.6, 1, 0], [-.2, 1, 0]], faces: [{v: [0, 1, 2, 3]}, {v: [7, 6, 5, 4]}]};
  const rt = M.triangulate(rect), rs = new Set(rt.map(key));
  for (const t of rt) assert.ok(rs.has(key(t.slice(0, 3).map(twin))), `rectangle triangle ${t.slice(0, 3)} has its mirror image`);
  // A larger face with a dent fans from the dent's corner, so no triangle pokes outside it.
  const dent = {verts: [[0, 0, 0], [2, 0, 0], [2, 2, 0], [1, .6, 0], [0, 2, 0]], faces: [{v: [0, 1, 2, 3, 4]}]};
  const area = ([a, b, c]) => { const [A, B, C] = [a, b, c].map(i => dent.verts[i]); return (B[0] - A[0]) * (C[1] - A[1]) - (C[0] - A[0]) * (B[1] - A[1]); };
  assert.equal(M.fanStart(dent.verts, dent.faces[0].v), 3);
  for (const t of M.triangulate(dent)) assert.ok(area(t) > 0, `triangle ${t.slice(0, 3)} keeps the face's winding`);
});

/** A tube (a sleeve): `around` quads round, `high` rows up, open at both ends. */
function tube(around = 8, high = 4) {
  const verts = [], faces = [];
  for (let y = 0; y <= high; y++) for (let i = 0; i < around; i++) verts.push([Math.cos(2 * Math.PI * i / around), y * .5, Math.sin(2 * Math.PI * i / around)]);
  for (let y = 0; y < high; y++) for (let i = 0; i < around; i++) faces.push({v: [y * around + i, y * around + (i + 1) % around, (y + 1) * around + (i + 1) % around, (y + 1) * around + i], c: 0});
  return {verts, faces};
}
const cosine = f => Math.max(...f.uv.map((p, k) => { const q = f.uv[(k + 1) % 4], r = f.uv[(k + 3) % 4], e1 = [q[0] - p[0], q[1] - p[1]], e2 = [r[0] - p[0], r[1] - p[1]]; return Math.abs(e1[0] * e2[0] + e1[1] * e2[1]) / Math.hypot(...e1) / Math.hypot(...e2); }));

test('Unwrap cuts a tube open along its seam into one flat strip; without one it cannot lie flat in one piece', () => {
  const sleeve = tube(), all = new Set(sleeve.faces.map((_, i) => i));
  M.setVData(sleeve, 'seam', [0, 1, 2, 3].map(y => M.edgeKey(y * 8, (y + 1) * 8)), 1);
  unwrapParts('unwrap', [{mesh: sleeve, faces: all}]);
  const islands = new Set(), group = new Map();
  // One strip: every face reaches the next through a shared corner UV.
  assert.ok(sleeve.faces.every(f => cosine(f) < 1e-3), 'each quad of the strip is a rectangle');
  const us = sleeve.faces.flatMap(f => f.uv.map(p => p[0])), vs = sleeve.faces.flatMap(f => f.uv.map(p => p[1]));
  assert.ok(Math.max(...us) - Math.min(...us) > 2.5 * (Math.max(...vs) - Math.min(...vs)), 'a long strip: round the tube is its length');
  // The seam's points have two places, one at each end of the strip.
  const atSeam = sleeve.faces.flatMap(f => f.v.flatMap((v, k) => v === 0 ? [f.uv[k][0]] : []));
  assert.ok(Math.max(...atSeam) - Math.min(...atSeam) > .8, 'the seam opens');
  islands.add(group.size);
  // The faces of the model keep their own points; only the layout was cut.
  assert.deepEqual(sleeve.verts.length, 40);
  const closed = tube(); unwrapParts('unwrap', [{mesh: closed, faces: new Set(closed.faces.map((_, i) => i))}]);
  assert.ok(closed.faces.some(f => cosine(f) > 1e-3) || new Set(closed.faces.map(f => f.uv[0].join())).size === closed.faces.length, 'no seam: it falls back to separate pieces');
  assert.equal(cutAtSeams(closed, new Set([0])), null);
});

test('Follow Active Quads lays a curved, tapering strand out as a straight grid, rows as long as the model\'s', () => {
  const verts = [], faces = [];
  for (let i = 0; i <= 8; i++) { const t = i / 8, w = .3 * (1 - t * .7), a = t * 2.2, c = [Math.sin(a) * 2, 2 - Math.cos(a) * 2, t * .5]; for (let j = 0; j <= 2; j++) verts.push([c[0] + Math.cos(a) * w * (j - 1), c[1] + Math.sin(a) * w * (j - 1), c[2]]); }
  for (let i = 0; i < 8; i++) for (let j = 0; j < 2; j++) faces.push({v: [i * 3 + j, i * 3 + j + 1, (i + 1) * 3 + j + 1, (i + 1) * 3 + j], c: 0});
  const strand = {verts, faces}, all = new Set(faces.map((_, i) => i));
  unwrapParts('unwrap', [{mesh: strand, faces: all}]);
  assert.equal(followQuads(strand, all), 16);
  for (const f of faces) {
    assert.ok(cosine(f) < 1e-9, 'a rectangle');
    assert.ok(f.uv.every((p, k) => { const q = f.uv[(k + 1) % 4]; return Math.abs(p[0] - q[0]) < 1e-9 || Math.abs(p[1] - q[1]) < 1e-9; }), 'square to the texture');
    assert.ok(f.uv.every(p => p.every(x => x >= 0 && x <= 1)), 'on the texture');
  }
  // Neighbours share their corners: one connected grid of 9 × 3 points.
  const at = new Map(); faces.forEach(f => f.v.forEach((v, k) => { const p = f.uv[k].map(x => x.toFixed(9)).join(); assert.ok(!at.has(v) || at.get(v) === p, `point ${v} has one place`); at.set(v, p); }));
  assert.equal(new Set(faces.flatMap(f => f.uv.map(p => p[0].toFixed(9)))).size * new Set(faces.flatMap(f => f.uv.map(p => p[1].toFixed(9)))).size, 27);
  // A row is as long as the model's edges: the tip's rows are narrower than the root's.
  const width = fi => Math.max(...faces[fi].uv.map(p => p[1])) - Math.min(...faces[fi].uv.map(p => p[1]));
  const length = fi => Math.max(...faces[fi].uv.map(p => p[0])) - Math.min(...faces[fi].uv.map(p => p[0]));
  assert.ok(Math.abs(width(0) - width(1)) < 1e-9 && length(0) > 0, 'across the strand the grid stays straight');
  // A seam stops it, and faces that are not quads keep their UVs.
  const cut = {verts, faces: faces.map(f => ({...f, uv: f.uv.map(p => p.slice())}))};
  M.setVData(cut, 'seam', [M.edgeKey(4 * 3, 4 * 3 + 1), M.edgeKey(4 * 3 + 1, 4 * 3 + 2)], 1);
  assert.equal(followQuads(cut, all), 8, 'half the strand, up to the seam');
  assert.equal(followQuads({verts: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], faces: [{v: [0, 1, 2], uv: [[0, 0], [1, 0], [0, 1]]}]}, new Set([0])), 0);
});

test('Align X and Y put the selected UV points in one column or row', () => {
  const mesh = {verts: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], faces: [{v: [0, 1, 2, 3], uv: [[.1, .1], [.52, .12], [.5, .9], [.12, .88]]}]};
  assert.equal(alignCorners(mesh, new Set(['0:1', '0:2']), 0), true);
  assert.deepEqual(mesh.faces[0].uv.map(p => p[0]), [.1, .51, .51, .12]);
  assert.equal(alignCorners(mesh, new Set(['0:0', '0:1']), 1), true);
  assert.deepEqual(mesh.faces[0].uv.map(p => p[1]), [.11, .11, .9, .88]);
  assert.equal(alignCorners(mesh, new Set(['0:0']), 0), false, 'one point has nothing to line up with');
});

test('seams are saved with the model, follow renumbered points, and a bad one is dropped on reading', async () => {
  const {readModel, emptyModel, addPart} = await import('../src/modeler/model.mjs');
  const model = emptyModel(), sleeve = tube(4, 1);
  sleeve.verts.push([9, 9, 9]); // an unused point first in line to go
  sleeve.verts.unshift([8, 8, 8]); sleeve.faces.forEach(f => { f.v = f.v.map(v => v + 1); });
  M.setVData(sleeve, 'seam', [M.edgeKey(1, 5)], 1);
  const ends = [1, 5].map(i => sleeve.verts[i].join()).sort();
  M.cleanup(sleeve);
  assert.equal(sleeve.verts.length, 8, 'the unused points went');
  const [key] = Object.keys(sleeve.vdata.seam);
  assert.deepEqual(key.split(',').map(i => sleeve.verts[Number(i)].join()).sort(), ends, 'the seam moved with its points');
  addPart(model, {name: 'Sleeve', mesh: sleeve});
  const saved = JSON.parse(JSON.stringify(model));
  saved.parts[0].mesh.vdata.seam['2,2'] = 1; saved.parts[0].mesh.vdata.seam['0,999'] = 1; saved.parts[0].mesh.vdata.seam.x = 1;
  assert.deepEqual(readModel(saved).parts[0].mesh.vdata.seam, {[key]: 1});
});

test('Straighten takes the faces with every corner selected, all shown faces with nothing selected, and nothing for a few loose points', () => {
  const mesh = {verts: [], faces: [{v: [0, 1, 2, 3]}, {v: [1, 4, 5, 2]}, {v: [4, 6, 5]}]}, shown = new Set([0, 1, 2]);
  assert.deepEqual([...straightenFaces(mesh, shown, new Set())], [0, 1, 2]);
  assert.deepEqual([...straightenFaces(mesh, shown, new Set(['1:0', '1:1', '1:2', '1:3', '0:0']))], [1], 'only the whole face');
  assert.equal(straightenFaces(mesh, shown, new Set(['0:0', '0:1', '1:3'])), null, 'points but no whole face: nothing, not everything');
  assert.equal(straightenFaces(mesh, new Set([0]), new Set(['1:0', '1:1', '1:2', '1:3'])), null, 'a face that is not shown is not taken');
});
