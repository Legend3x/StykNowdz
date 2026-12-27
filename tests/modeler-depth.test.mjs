// The 3D Nowdz viewport draws faces through a depth buffer (depth-pass.mjs);
// these check the data it relies on, which run without a browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import {cameraFrame, defaultCamera, splitByShadow, pickPolygon, paint} from '../src/modeler/viewport.mjs';
import {createDepthPass, vertexBatch} from '../src/modeler/depth-pass.mjs';

test('projected depth runs 0 near to 1 far and interpolates exactly across a face', () => {
  const frame = cameraFrame({...defaultCamera(), yaw: 0, pitch: 0}, 800, 600);
  const near = frame.project([0, 1, 1]), far = frame.project([0, 1, -1]);
  assert.ok(near.d >= 0 && far.d <= 1 && near.d < far.d);
  // A slanted plane: depth at the screen midpoint of an edge equals the depth of the
  // point that projects there (affine in screen space), not the mean of the ends.
  const a = [-1, 1, 1.5], b = [1, 1, -1.5], pa = frame.project(a), pb = frame.project(b);
  const mid = {x: (pa.x + pb.x) / 2};
  let lo = 0, hi = 1; for (let k = 0; k < 60; k++) { const m = (lo + hi) / 2, q = frame.project(a.map((v, i) => v + (b[i] - v) * m)); if (q.x < mid.x) lo = m; else hi = m; }
  const hit = frame.project(a.map((v, i) => v + (b[i] - v) * lo));
  assert.ok(Math.abs(hit.d - (pa.d + pb.d) / 2) < 1e-6, `${hit.d} vs ${(pa.d + pb.d) / 2}`);
  const flat = cameraFrame({...defaultCamera(), ortho: true}, 800, 600);
  assert.ok(flat.project([0, 1, 1]).d < flat.project([0, 1, -1]).d);
  // Toon shadow splits carry depth along.
  const [[lit], [dark]] = splitByShadow([{x: 0, y: 0, d: .2}, {x: 10, y: 0, d: .4}, {x: 10, y: 10, d: .4}, {x: 0, y: 10, d: .2}], [1, -1, -1, 1]);
  assert.ok([...lit, ...dark].every(p => p.d >= .2 && p.d <= .4));
});

test('picking takes the nearest face at the pixel, not the last one sorted', () => {
  // Two crossing faces: sorted by their middles, B is drawn last, but at x = 2 A is nearer.
  const A = {pts: [{x: 0, y: 0, d: .1}, {x: 10, y: 0, d: .9}, {x: 10, y: 10, d: .9}, {x: 0, y: 10, d: .1}], name: 'A'};
  const B = {pts: [{x: 0, y: 0, d: .45}, {x: 10, y: 0, d: .45}, {x: 10, y: 10, d: .45}, {x: 0, y: 10, d: .45}], name: 'B'};
  assert.equal(pickPolygon([A, B], 2, 5).name, 'A');
  assert.equal(pickPolygon([A, B], 8, 5).name, 'B');
});

test('without WebGL the depth pass says so, and the viewport falls back to sorting', () => {
  const pass = createDepthPass(() => null);
  assert.equal(pass.draw(10, 10, vertexBatch().done()), null);
  assert.equal(pass.unavailable, true);
  const batch = vertexBatch(); for (let i = 0; i < 10000; i++) batch.push(0, 0, .5, [10, 20, 30]);
  assert.equal(batch.count, 10000); assert.equal(batch.done().positions.length, 30000);
});

test('Front, Back, Left and Right views get a grid in their own plane, finer as you zoom in', async () => {
  const {cameraFrame, defaultCamera, VIEWS, sideOnAxis, gridStep} = await import('../src/modeler/viewport.mjs');
  const view = (name, ortho = true) => { const c = {...defaultCamera(), ortho}; [c.yaw, c.pitch] = VIEWS[name]; return cameraFrame(c, 800, 600); };
  assert.equal(sideOnAxis(view('front')), 'x');
  assert.equal(sideOnAxis(view('back')), 'x');
  assert.equal(sideOnAxis(view('right')), 'z');
  assert.equal(sideOnAxis(view('left')), 'z');
  // Top view keeps the floor grid; perspective and orbited views do too.
  assert.equal(sideOnAxis(view('top')), null);
  assert.equal(sideOnAxis(view('front', false)), null);
  const tilted = {...defaultCamera(), ortho: true, yaw: .3, pitch: 0};
  assert.equal(sideOnAxis(cameraFrame(tilted, 800, 600)), null);
  // Lines at least 14 pixels apart: zooming in picks a finer step.
  assert.equal(gridStep(.25 / 14), .25);
  assert.ok(gridStep(.001) < gridStep(.01) && gridStep(.01) < gridStep(.1));
  assert.equal(gridStep(100), 10);
});

test('the depth pass uploads a picture once, again when it is redrawn in place, and frees what it no longer draws', () => {
  // A stand-in WebGL context that counts textures; every other call does nothing.
  const count = {made: 0, uploads: 0, freed: 0, lost: 0, canvases: 0}, live = new Set();
  const gl = new Proxy({
    createTexture: () => { count.made++; const t = {id: count.made}; live.add(t); return t; },
    texImage2D: () => { count.uploads++; },
    deleteTexture: t => { count.freed++; live.delete(t); },
    getExtension: name => (name === 'WEBGL_lose_context' ? {loseContext: () => { count.lost++; }} : null),
    getShaderParameter: () => true, getProgramParameter: () => true,
  }, {get: (target, key) => (key in target ? target[key] : typeof key === 'string' && /^[A-Z_0-9]+$/.test(key) ? 1 : () => ({}))});
  const pass = createDepthPass(() => { count.canvases++; return {width: 0, height: 0, getContext: () => gl, addEventListener() {}}; });
  const tri = () => { const b = vertexBatch({textured: true}); for (let k = 0; k < 3; k++) b.push(k, 0, .5, [255, 255, 255], 255, 0, 0, 1); return b.done(); };
  const a = {width: 4, height: 4}, b = {width: 4, height: 4}, draw = (...images) => pass.draw(10, 10, vertexBatch().done(), null, images.map(image => ({image, batch: tri()})));
  draw(a);
  assert.deepEqual([count.made, count.uploads], [2, 2], 'the white texture and a');
  draw(a);
  assert.deepEqual([count.made, count.uploads], [2, 2], 'drawn again: nothing uploaded');
  a.textureVersion = 1; draw(a);
  assert.deepEqual([count.made, count.uploads], [2, 3], 'redrawn in place: uploaded again into the same texture');
  draw(b);
  assert.deepEqual([count.made, count.freed], [3, 1], 'a picture no longer drawn is freed (a replaced overlay, say)');
  assert.equal(live.size, 2, 'the white texture and b');
  pass.release();
  assert.deepEqual([count.freed, count.lost], [2, 1], 'release frees the pictures and the context');
  draw(a);
  assert.equal(count.canvases, 2, 'a draw after release starts afresh');
});

test('X-ray goes through the GPU too: see-through faces blended back to front, not each picture drawn on the canvas', () => {
  // A stand-in canvas that only notes what is drawn on it, and a depth pass that notes what it is given.
  const drawnOnCanvas = [];
  const ctx = new Proxy({canvas: {width: 400, height: 300}, getTransform: () => ({multiply: () => ({})})}, {get: (target, key) => key in target ? target[key] : (...args) => { if (key === 'drawImage') drawnOnCanvas.push(args[0]); }, set: () => true});
  const calls = [], depth = {unavailable: false, draw: (...args) => { calls.push(args); return {gpu: true}; }};
  const frame = cameraFrame({...defaultCamera(), yaw: 0, pitch: 0}, 400, 300);
  const quad = (z, t) => ({verts: [[-1, 0, z], [1, 0, z], [1, 2, z], [-1, 2, z]], faces: [{v: [0, 1, 2, 3], c: 0, ...(t === undefined ? {} : {t, uv: [[0, 0], [1, 0], [1, 1], [0, 1]]})}]});
  const picture = {width: 4, height: 4, naturalWidth: 4, naturalHeight: 4};
  // Far to near: textured, plain, textured.
  const items = [{mesh: quad(-1, 1), palette: [[200, 50, 50]]}, {mesh: quad(0), palette: [[50, 200, 50]]}, {mesh: quad(1, 1), palette: [[50, 50, 200]]}];
  const textures = new Map([[1, picture]]);
  paint(ctx, frame, items, {xray: true, depth, textures, showGrid: false});
  assert.equal(calls.length, 1, 'one GPU draw');
  const [, , triangles, , runs, options] = calls[0];
  assert.deepEqual(options, {xray: true});
  assert.equal(triangles.positions.length, 0, 'every face in the ordered runs');
  assert.deepEqual(runs.map(r => r.image), [picture, null, picture], 'in depth order, a new run where the picture changes');
  assert.ok(runs.every(r => r.batch === runs[0].batch), 'one batch, uploaded once');
  assert.deepEqual(runs.map(r => [r.first, r.count]), [[0, 6], [6, 6], [12, 6]]);
  for (let k = 3; k < runs[0].batch.colors.length; k += 4) assert.equal(runs[0].batch.colors[k], 140, 'see-through');
  assert.deepEqual(drawnOnCanvas, [{gpu: true}], 'the canvas only lays the GPU picture over the view');
  // Opaque: per-picture batches through the depth buffer, as before.
  calls.length = 0;
  paint(ctx, frame, items, {xray: false, depth, textures, showGrid: false});
  const [, , solid, , batches, opaque] = calls[0];
  assert.deepEqual(opaque, {xray: false});
  assert.equal(solid.positions.length, 6 * 3, 'the plain face');
  assert.deepEqual(batches.map(r => r.image), [picture]);
  assert.equal(batches[0].batch.colors[3], 255);
});

test('a batch placed by a matrix is sent to the GPU once, however the view moves, and freed once it is no longer drawn', () => {
  const sent = [], made = new Set(), places = [];
  const gl = new Proxy({
    createBuffer: () => { const b = {id: made.size}; made.add(b); return b; }, deleteBuffer: b => made.delete(b),
    bufferData: (_, data) => { sent.push(data); }, uniformMatrix4fv: (_at, _turned, m) => { places.push([...m]); },
    getShaderParameter: () => true, getProgramParameter: () => true, getExtension: () => null,
  }, {get: (target, key) => (key in target ? target[key] : typeof key === 'string' && /^[A-Z_0-9]+$/.test(key) ? 1 : () => ({}))});
  const pass = createDepthPass(() => ({width: 0, height: 0, getContext: () => gl, addEventListener() {}}));
  const model = () => { const b = vertexBatch(); for (let k = 0; k < 3; k++) b.push(k, 0, 0, [255, 0, 0]); return b.done(); };
  const world = model(), other = model(), draw = (batch, matrix) => pass.draw(10, 10, vertexBatch().done(), null, [{image: null, batch, matrix, parity: 1}]);
  draw(world, new Array(16).fill(1));
  const [first, buffers] = [sent.length, made.size];
  assert.equal(first, 2, 'its places and its colours');
  draw(world, new Array(16).fill(2)); draw(world, new Array(16).fill(3));
  assert.equal(sent.length, first, 'only where it stands changes');
  assert.deepEqual(places.map(m => m[0]), [1, 2, 3]);
  draw(other, new Array(16).fill(4));
  assert.equal(sent.length, first * 2, 'a new pose is sent');
  assert.equal(made.size, buffers, 'and the one before it freed');
});
