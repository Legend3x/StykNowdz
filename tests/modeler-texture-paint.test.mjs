// Texture Paint in 3D Nowdz (src/modeler/texture-paint.mjs): painting the model in the view puts the paint on its
// textures where the model shows it, across UV seams, never on what is hidden, and evenly over a stroke.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../src/modeler/mesh.mjs';
import {cube, plane} from '../src/modeler/primitives.mjs';
import {smartProject} from '../src/modeler/unwrap.mjs';
import {cameraFrame} from '../src/modeler/viewport.mjs';
import {FALLOFF, paintSurface, meshTriangles, pieceOf, depthWindow, seenAt, surfaceUnder, texelAt, circleTexels, sphereTexels, allTexels,
  facesMirroredViewer, coverageOf, createStroke, strokeDraw, strokeSoften, strokeSmear, strokeBoxes, cancelStroke, bleed, composite, pictureMark} from '../src/modeler/texture-paint.mjs';

const SIZE = 64, BIG = 512, RED = [255, 0, 0, 255], all = mesh => new Set(mesh.faces.map((_, i) => i));
/** A cube 2 wide at the middle, laid out by Smart UV Project, every face on texture 1. */
function texturedCube(at = [0, 0, 0]) {
  const mesh = M.cloneMesh(cube(2));
  mesh.verts = mesh.verts.map(p => p.map((x, k) => x + at[k]));
  smartProject(mesh, all(mesh));
  for (const f of mesh.faces) f.t = 1;
  return mesh;
}
const white = (size = SIZE) => ({width: size, height: size, data: new Uint8ClampedArray(size * size * 4).fill(255)});
const sizeOf = images => tex => images.get(tex) ?? null;
/** The view's polygons for these meshes, as viewport.mjs draws them: corners in fan order, faces turned away left out
 * (all kept in X-ray). */
function viewPolys(frame, meshes, {xray = false} = {}) {
  const polys = [];
  for (const mesh of meshes) {
    const item = {mesh, partId: polys.length}, projected = mesh.verts.map(frame.project);
    mesh.faces.forEach((face, fi) => {
      const order = M.fanCorners(mesh.verts, face.v), v = order.map(k => face.v[k]), pts = v.map(i => projected[i]);
      let n = [0, 0, 0];
      for (let i = 0; i < face.v.length; i++) n = M.add(n, M.cross(mesh.verts[face.v[i]], mesh.verts[face.v[(i + 1) % face.v.length]]));
      if (!xray && M.dot(M.normalize(n), frame.toEye(mesh.verts[face.v[0]])) <= 0) return;
      polys.push({pts, v, face, fi, item});
    });
  }
  return polys;
}
const camera = {yaw: .6, pitch: .45, dist: 7, target: [0, 0, 0], ortho: false, fov: .7};
const frameOf = (cam = camera) => cameraFrame(cam, 400, 300);
const projector = frame => P => { const s = frame.project(P); return s.ok ? {x: s.x, y: s.y, k: frame.ortho ? s.z : 1 / s.w} : null; };
/** The screen box of a circle. */
const around = (x, y, r) => ({x0: x - r - 2, y0: y - r - 2, x1: x + r + 2, y1: y + r + 2});
/** Where a face's middle shows. */
const middleOf = (frame, mesh, fi) => { const f = mesh.faces[fi]; return frame.project(f.v.map(v => mesh.verts[v]).reduce((a, p) => M.add(a, M.scale(p, 1 / f.v.length)), [0, 0, 0])); };
const isRed = (image, index) => image.data[index * 4] === 255 && image.data[index * 4 + 1] === 0;

/** Paint one dab of red at (x, y) on the cube's texture, seen only (no X-ray): the texture after it. */
function dab(frame, meshes, x, y, radius, {xray = false, strength = 1, falloff = FALLOFF.constant} = {}) {
  const images = new Map([[1, white(BIG)]]), polys = viewPolys(frame, meshes, {xray}), tris = paintSurface(polys);
  const win = xray ? null : depthWindow(tris, around(x, y, radius));
  const map = circleTexels(tris, {x, y, radius, project: projector(frame), win, sizeOf: sizeOf(images), falloff});
  const stroke = createStroke();
  strokeDraw(stroke, images, map, {colour: RED, strength});
  return {image: images.get(1), map, tris, win, stroke, polys};
}

test('a dab paints every texel showing inside the circle and nothing outside it', () => {
  const mesh = texturedCube(), frame = frameOf(), polys = viewPolys(frame, [mesh]);
  // The middle of a face the camera sees square-ish.
  const front = polys.find(p => p.face.v.every(v => mesh.verts[v][2] > .99));
  const c = middleOf(frame, mesh, front.fi), radius = 12;
  const {image, tris, win} = dab(frame, [mesh], c.x, c.y, radius);
  // Every screen point well inside the circle shows a red texel (no holes); every one well outside shows white.
  let inside = 0, outside = 0;
  for (let y = c.y - 30; y <= c.y + 30; y += 1.7) for (let x = c.x - 30; x <= c.x + 30; x += 1.7) {
    const d = Math.hypot(x - c.x, y - c.y), hit = surfaceUnder(depthWindow(tris, around(x, y, 1)), tris, x, y);
    if (!hit?.uv || hit.tri.poly.face !== front.face) continue;
    const red = isRed(image, texelAt(hit.uv, BIG, BIG));
    if (d < radius - 1.5) { assert.ok(red, `a texel showing at (${x.toFixed(1)}, ${y.toFixed(1)}), inside the circle, is painted`); inside++; }
    if (d > radius + 1.5) { assert.ok(!red, `a texel showing at (${x.toFixed(1)}, ${y.toFixed(1)}), outside the circle, isn't`); outside++; }
  }
  assert.ok(inside > 50 && outside > 50, `checked enough points (${inside} in, ${outside} out)`);
  assert.ok(win.front.some(i => i >= 0));
});

test('a stroke over the edge between two faces paints both sides: the paint crosses the UV seam', () => {
  const mesh = texturedCube(), frame = frameOf(), polys = viewPolys(frame, [mesh]);
  const front = polys.find(p => p.face.v.every(v => mesh.verts[v][2] > .99)), side = polys.find(p => p.face.v.every(v => mesh.verts[v][0] > .99));
  // The middle of the edge they share.
  const shared = front.face.v.filter(v => side.face.v.includes(v)), edge = frame.project(M.scale(M.add(mesh.verts[shared[0]], mesh.verts[shared[1]]), .5));
  const radius = 10, {image, map} = dab(frame, [mesh], edge.x, edge.y, radius);
  const islands = new Set();
  for (const index of map.get(1).keys()) for (const f of [front.face, side.face]) {
    const xs = f.uv.map(p => p[0] * BIG), ys = f.uv.map(p => (1 - p[1]) * BIG), x = index % BIG, y = Math.floor(index / BIG);
    if (x + .5 >= Math.min(...xs) && x + .5 <= Math.max(...xs) && y + .5 >= Math.min(...ys) && y + .5 <= Math.max(...ys)) islands.add(f);
  }
  assert.equal(islands.size, 2, 'texels of both faces, whose UVs lie apart on the texture');
  // No gap along the edge: points just either side of it, inside the circle, show paint.
  const tris = paintSurface(polys);
  const pa = frame.project(mesh.verts[shared[0]]), pb = frame.project(mesh.verts[shared[1]]), len = Math.hypot(pb.x - pa.x, pb.y - pa.y);
  const along = [(pb.x - pa.x) / len, (pb.y - pa.y) / len], across = [-along[1], along[0]];
  let checked = 0;
  for (const t of [-.6, -.3, 0, .3, .6]) for (const nudge of [-1.2, 1.2]) {
    const x = edge.x + along[0] * t * radius + across[0] * nudge, y = edge.y + along[1] * t * radius + across[1] * nudge;
    const hit = surfaceUnder(depthWindow(tris, around(x, y, 1)), tris, x, y);
    if (hit?.uv) { assert.ok(isRed(image, texelAt(hit.uv, BIG, BIG)), `painted right beside the edge at (${x.toFixed(1)}, ${y.toFixed(1)})`); checked++; }
  }
  assert.equal(checked, 10);
});

test('the brush paints only what shows; in X-ray it reaches every surface under it', () => {
  // A plane (no texture: it still hides) in front of the cube, between it and the camera.
  const mesh = texturedCube(), frame = frameOf({...camera, yaw: 0, pitch: 0}), wall = M.cloneMesh(plane(1.2));
  // plane() lies flat (y up): stand it up facing the camera, in front of the cube.
  wall.verts = wall.verts.map(([x, , z]) => [x, z, 2.5]);
  for (const f of wall.faces) f.v.reverse();
  const c = frame.project([0, 0, 1]), radius = 8;
  const hidden = dab(frame, [mesh, wall], c.x, c.y, radius);
  assert.equal(hidden.map.get(1)?.size ?? 0, 0, 'the cube behind the wall takes no paint');
  const shown = dab(frame, [mesh], c.x, c.y, radius);
  assert.ok(shown.map.get(1).size > 20, 'without the wall it does');
  // X-ray: the front face and the back face of the cube (the camera looks straight through it), and through the wall.
  const xray = dab(frame, [mesh, wall], c.x, c.y, radius, {xray: true});
  const faces = new Set(); for (const t of xray.tris) if (t.uv) { const near = [...xray.map.get(1).keys()].some(i => coverageOf(BIG, BIG, [t], 1)[i]); if (near) faces.add(t.poly.face); }
  assert.ok([...faces].some(f => f.v.every(v => mesh.verts[v][2] > .99)) && [...faces].some(f => f.v.every(v => mesh.verts[v][2] < -.99)), 'X-ray paints the front and the back');
});

test('seenAt keeps texels on the edge between two faces, even where the neighbour is nearer at the pixel', () => {
  const mesh = texturedCube(), frame = frameOf(), tris = paintSurface(viewPolys(frame, [mesh]));
  // Points a hair inside each face, beside its edges and corners: each is seen.
  const win = depthWindow(tris, {x0: 0, y0: 0, x1: 400, y1: 300});
  let checked = 0;
  for (const t of tris) {
    const mid = M.scale(M.add(M.add(t.P[0], t.P[1]), t.P[2]), 1 / 3);
    for (const [i, j] of [[0, 1], [1, 2], [2, 0], [0, 0], [1, 1], [2, 2]]) {
      const P = M.add(M.scale(M.scale(M.add(t.P[i], t.P[j]), .5), .995), M.scale(mid, .005)), s = frame.project(P);
      if (win.front[Math.floor(s.y) * win.w + Math.floor(s.x)] < 0) continue;
      assert.ok(seenAt(win, tris, s.x, s.y, 1 / s.w), `a point of a face that shows, beside ${i === j ? 'a corner' : 'an edge'}, is seen`);
      checked++;
    }
  }
  assert.ok(checked > 20, `${checked} points`);
});

test('Draw paints at most Strength over a stroke, however often the brush passes; Erase and Esc', () => {
  const mesh = texturedCube(), frame = frameOf(), polys = viewPolys(frame, [mesh]), tris = paintSurface(polys);
  const front = polys.find(p => p.face.v.every(v => mesh.verts[v][2] > .99)), c = middleOf(frame, mesh, front.fi);
  const images = new Map([[1, white()]]), stroke = createStroke(), black = [0, 0, 0, 255];
  const once = () => circleTexels(tris, {x: c.x, y: c.y, radius: 10, project: projector(frame), win: depthWindow(tris, around(c.x, c.y, 10)), sizeOf: sizeOf(images), falloff: FALLOFF.constant});
  for (let i = 0; i < 5; i++) strokeDraw(stroke, images, once(), {colour: black, strength: .5});
  const index = [...once().get(1).keys()][0], v = images.get(1).data[index * 4];
  assert.ok(Math.abs(v - 127.5) <= 1, `half way to black after five passes (${v})`);
  const box = strokeBoxes(stroke).get(1);
  assert.ok(box.x1 > box.x0 && box.y1 > box.y0, 'the stroke knows the texels it changed');
  // Erase takes opacity away, keeping the colour.
  const erase = createStroke(); strokeDraw(erase, images, once(), {colour: black, erase: true});
  assert.equal(images.get(1).data[index * 4 + 3], 0);
  assert.ok(Math.abs(images.get(1).data[index * 4] - v) <= 1, 'the colour under stays');
  // Esc: the picture as the stroke found it.
  cancelStroke(erase); assert.equal(images.get(1).data[index * 4 + 3], 255);
  cancelStroke(stroke); assert.equal(images.get(1).data[index * 4], 255, 'back to white');
});

test('painting a colour on a clear layer gives the colour, not a mix with the clear black', () => {
  const image = {width: 1, height: 1, data: new Uint8ClampedArray([0, 0, 0, 0])}, stroke = createStroke();
  strokeDraw(stroke, new Map([[1, image]]), new Map([[1, new Map([[0, {amount: 1}]])]]), {colour: [200, 100, 50, 255], strength: .5});
  assert.deepEqual([...image.data], [200, 100, 50, 128]);
});

test('Mirror painting reaches the other side of the model, around the mirrored spot', () => {
  const mesh = texturedCube(), frame = frameOf({...camera, yaw: 1.1, pitch: .2});
  const images = new Map([[1, white()]]), tris = meshTriangles([{mesh}]);
  // A spot on the +x face; its mirror image lies on the −x face, which faces away from this camera.
  const spot = [1, .3, .2], map = sphereTexels(tris, {centre: [-spot[0], spot[1], spot[2]], radius: .4, sizeOf: sizeOf(images), facing: facesMirroredViewer({eye: frame.eye}), falloff: FALLOFF.constant});
  const faces = new Set(tris.filter(t => [...map.get(1).keys()].some(i => coverageOf(SIZE, SIZE, [t], 1)[i])).map(t => t.poly.face));
  assert.equal(faces.size, 1);
  assert.ok([...faces][0].v.every(v => mesh.verts[v][0] < -.99), 'only the −x face');
  // Turned away from the mirrored viewer, the +x face itself isn't painted by the mirrored dab.
  const near = sphereTexels(tris, {centre: spot, radius: .4, sizeOf: sizeOf(images), facing: facesMirroredViewer({eye: frame.eye})});
  assert.equal(near.get(1)?.size ?? 0, 0);
});

test('Fill paints a whole piece; Bleed carries paint just past the faces, and no farther', () => {
  const mesh = texturedCube(), images = new Map([[1, white()]]), tris = meshTriangles([{mesh}]);
  assert.equal(pieceOf(mesh, 0).size, 6, 'a cube is one piece');
  const stroke = createStroke(), map = allTexels(tris, {sizeOf: sizeOf(images)});
  strokeDraw(stroke, images, map, {colour: RED});
  const cover = coverageOf(SIZE, SIZE, tris, 1), image = images.get(1);
  for (let i = 0; i < SIZE * SIZE; i++) assert.equal(isRed(image, i), Boolean(cover[i]), `texel ${i}: painted exactly where a face covers it`);
  bleed(image, cover, {x0: 0, y0: 0, x1: SIZE, y1: SIZE}, 2);
  for (let i = 0; i < SIZE * SIZE; i++) {
    const x = i % SIZE, y = Math.floor(i / SIZE);
    let d = Infinity; for (let j = 0; j < SIZE * SIZE; j++) if (cover[j]) d = Math.min(d, Math.max(Math.abs(j % SIZE - x), Math.abs(Math.floor(j / SIZE) - y)));
    assert.equal(isRed(image, i), d <= 2, `texel ${i}, ${d} from a face: ${d <= 2 ? 'bled into' : 'left'}`);
  }
});

test('Soften evens texels out; Smear drags the colour from where the brush was', () => {
  // A 4×4 picture, left half black, right half white.
  const image = {width: 4, height: 4, data: new Uint8ClampedArray(64)};
  for (let i = 0; i < 16; i++) { const v = i % 4 < 2 ? 0 : 255; image.data.set([v, v, v, 255], i * 4); }
  const images = new Map([[1, image]]), edge = 1 * 4 + 1, other = 1 * 4 + 2;
  strokeSoften(createStroke(), images, new Map([[1, new Map([[edge, {amount: 1}], [other, {amount: 1}]])]]), {});
  assert.equal(image.data[edge * 4], 85, 'a black texel beside white: a third of its neighbours were white');
  assert.equal(image.data[other * 4], 170);
  // Smear: the texel takes the colour of the one the brush moved from.
  const from = () => ({tex: 1, index: 0});
  strokeSmear(createStroke(), images, new Map([[1, new Map([[15, {amount: 1, at: {x: 0, y: 0}}]])]]), {from});
  assert.equal(image.data[15 * 4], 0, 'white became black');
});

test('the texel under a point of the view is the one its face UVs give (Sample)', () => {
  const mesh = texturedCube(), frame = frameOf(), polys = viewPolys(frame, [mesh]), tris = paintSurface(polys);
  const front = polys.find(p => p.face.v.every(v => mesh.verts[v][2] > .99));
  // A point a quarter of the way along the face's corners, in 3D and on the screen.
  const [a, b, c] = [0, 1, 2].map(k => front.face.v[k]), P = M.add(M.add(M.scale(mesh.verts[a], .5), M.scale(mesh.verts[b], .25)), M.scale(mesh.verts[c], .25));
  const uv = [0, 1].map(k => front.face.uv[0][k] * .5 + front.face.uv[1][k] * .25 + front.face.uv[2][k] * .25), s = frame.project(P);
  const hit = surfaceUnder(depthWindow(tris, around(s.x, s.y, 1)), tris, s.x, s.y);
  assert.ok(Math.hypot(...M.sub(hit.point, P)) < 1e-6, 'the 3D point, perspective and all');
  assert.ok(Math.abs(hit.uv[0] - uv[0]) < 1e-6 && Math.abs(hit.uv[1] - uv[1]) < 1e-6, 'and its UV');
});

test('layers make the texture: bottom first, hidden ones left out, clear parts showing what is under', () => {
  const px = (...rgba) => ({width: 1, height: 1, data: new Uint8ClampedArray(rgba)});
  const out = px(0, 0, 0, 0);
  composite(out, [px(0, 0, 255, 255), px(255, 0, 0, 128), px(0, 255, 0, 255)].map((l, i) => i === 2 ? {...l, hidden: true} : l));
  assert.deepEqual([...out.data], [128, 0, 127, 255], 'half red over blue; the hidden green leaves no mark');
  composite(out, [px(10, 20, 30, 0)]); assert.equal(out.data[3], 0, 'nothing over nothing stays clear');
});

test('a picture\'s mark changes with the picture', () => {
  assert.equal(pictureMark('data:image/png;base64,AAAA'), pictureMark('data:image/png;base64,AAAA'));
  assert.notEqual(pictureMark('data:image/png;base64,AAAA'), pictureMark('data:image/png;base64,AAAB'));
});

test('a model keeps its textures\' layers with their mark, and drops broken ones', async () => {
  const {readTextures} = await import('../src/modeler/uv.mjs');
  const {layersOf} = await import('../src/modeler/texture-paint-ui.mjs');
  const png = 'data:image/png;base64,AAAA', other = 'data:image/png;base64,BBBB';
  const model = {parts: [], textures: [{id: 1, name: 'Skin', src: png, width: 4, height: 4, layersMark: pictureMark(png),
    layers: [{name: 'Base', src: other}, {name: 'Empty'}, {name: 'Bad', src: 'https://example.com/x.png'}, {name: 'Shading', src: other, hidden: true, extra: 1}, null, {name: '3D paint', src: other, paint3d: true}]}]};
  readTextures(model);
  assert.deepEqual(model.textures[0].layers, [{name: 'Base', src: other}, {name: 'Empty'}, {name: 'Shading', src: other, hidden: true}, {name: '3D paint', src: other, paint3d: true}]);
  assert.equal(layersOf(model.textures[0]), model.textures[0].layers, 'they still make the picture');
  // The picture changed some other way: the layers are set aside.
  assert.equal(layersOf({...model.textures[0], src: other}), null);
  // No mark, no layers.
  const bare = {parts: [], textures: [{id: 1, name: 'Skin', src: png, width: 4, height: 4, layers: [{name: 'Base', src: other}]}]};
  readTextures(bare); assert.equal(bare.textures[0].layers, undefined);
});
