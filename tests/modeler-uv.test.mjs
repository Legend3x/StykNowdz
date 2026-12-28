import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../src/modeler/mesh.mjs';
import {cube} from '../src/modeler/primitives.mjs';
import {readModel, emptyModel, addPart, evaluatePart, catmullClark, solidify} from '../src/modeler/model.mjs';
import {textured, keepUVs, addTexture, removeTexture, facesUsingTexture, TEXTURE_LIMIT, flipFace, dataUrlBytes, withStageTextures, textureMiddle} from '../src/modeler/uv.mjs';
import {validateMesh} from '../src/modeler/topology.mjs';
import {MESH_TEXTURES} from '../src/spatial-mesh.mjs';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=';
// Each face's UVs are its points projected onto the face's own plane: a linear
// map, which every split or in-face rebuild must reproduce exactly.
const normalOf = (mesh, f) => M.faceNormal(mesh, f);
const project = (n, p) => { const a = n.map(Math.abs); return a[2] >= a[0] && a[2] >= a[1] ? [p[0], p[1]] : a[0] >= a[1] ? [p[2], p[1]] : [p[0], p[2]]; };
function texturedCube() { const mesh = M.cloneMesh(cube(2)); for (const f of mesh.faces) { const n = normalOf(mesh, f); f.uv = f.v.map(i => project(n, mesh.verts[i])); f.t = 1; } return mesh; }
const valid = mesh => { const r = validateMesh(mesh); assert.ok(r.ok, JSON.stringify(r.problems ?? r).slice(0, 400)); };
function exact(mesh, label) {
  valid(mesh);
  for (const f of mesh.faces.filter(textured)) {
    assert.equal(f.uv.length, f.v.length, `${label}: one UV per corner`);
    const n = normalOf(mesh, f);
    f.v.forEach((i, k) => { const want = project(n, mesh.verts[i]); assert.ok(Math.hypot(f.uv[k][0] - want[0], f.uv[k][1] - want[1]) < 1e-6, `${label}: corner ${i} has UV ${f.uv[k]} but lies at ${want}`); });
  }
}
const front = mesh => mesh.faces.findIndex(f => normalOf(mesh, f)[2] > .9);

test('copies, clones and reversals keep each corner’s UV with its corner', () => {
  const mesh = texturedCube(), copy = M.cloneMesh(mesh);
  assert.deepEqual(copy.faces, mesh.faces); assert.notEqual(copy.faces[0].uv, mesh.faces[0].uv);
  const f = {v: [0, 1, 2], uv: [[0, 0], [1, 0], [1, 1]], c: 0, t: 1}; flipFace(f);
  assert.deepEqual(f, {v: [2, 1, 0], uv: [[1, 1], [1, 0], [0, 0]], c: 0, t: 1});
});

test('Paint texture finds the model\'s middle across a texture: where the points on X = 0 lie in it', () => {
  // A face strip whose middle points sit a little left of the texture's centre, and a second part on another texture.
  const face = {verts: [[-1, 0, 0], [0, 0, 0], [1, 0, 0], [-1, 1, 0], [0, 1, 0], [1, 1, 0]],
    faces: [{v: [0, 1, 4, 3], t: 5, uv: [[.1, 0], [.49, 0], [.49, 1], [.1, 1]]}, {v: [1, 2, 5, 4], t: 5, uv: [[.49, 0], [.9, 0], [.9, 1], [.48, 1]]}]};
  const other = {verts: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], faces: [{v: [0, 1, 2], t: 6, uv: [[.8, 0], [1, 0], [.8, 1]]}]};
  const parts = [{mesh: face, points: face.verts}, {mesh: other, points: other.verts}];
  assert.equal(textureMiddle(parts, 5), .49, 'the median of the middle corners\' u');
  assert.equal(textureMiddle(parts, 6), .8);
  assert.equal(textureMiddle(parts, 7), null, 'a texture no face uses has no middle');
  // A part placed off the middle has no points on it.
  assert.equal(textureMiddle([{mesh: other, points: other.verts.map(([x, y, z]) => [x + 2, y, z])}], 6), null);
});

test('splitting and rebuilding faces in place keeps the texture exactly where it was', () => {
  let mesh = texturedCube(); M.subdivideFaces(mesh, new Set(mesh.faces.map((_, i) => i))); exact(mesh, 'Subdivide');
  assert.equal(mesh.faces.filter(textured).length, 24);
  mesh = texturedCube(); M.insetFaces(mesh, new Set([front(mesh)]), .3); exact(mesh, 'Inset'); assert.ok(mesh.faces.every(textured), 'the inset ring lies inside the old face');
  mesh = texturedCube(); M.loopCut(mesh, mesh.faces[front(mesh)].v.slice(0, 2), .3, 2); exact(mesh, 'Loop cut'); assert.ok(mesh.faces.every(textured));
  mesh = texturedCube(); M.triangulateFaces(mesh, new Set(mesh.faces.map((_, i) => i))); exact(mesh, 'Triangulate'); assert.equal(mesh.faces.filter(textured).length, 12);
  mesh = texturedCube(); M.pokeFaces(mesh, new Set([front(mesh)])); exact(mesh, 'Poke'); assert.ok(mesh.faces.every(textured));
  mesh = texturedCube(); M.triangulateFaces(mesh, new Set(mesh.faces.map((_, i) => i))); M.trisToQuads(mesh, new Set(mesh.faces.map((_, i) => i))); exact(mesh, 'Tris to quads');
  mesh = texturedCube(); M.subdivideFaces(mesh, new Set([front(mesh)]));
  const inner = mesh.faces.filter(f => normalOf(mesh, f)[2] > .9).flatMap(f => f.v.map((a, k) => [a, f.v[(k + 1) % f.v.length]])).filter(([a, b]) => mesh.verts[a][2] > .99 && mesh.verts[b][2] > .99 && (Math.abs(mesh.verts[a][0]) < 1e-9 && Math.abs(mesh.verts[b][0]) < 1e-9));
  M.dissolveEdges(mesh, inner); exact(mesh, 'Dissolve edges');
});

test('faces that lie on no old face start untextured; others keep theirs', () => {
  let mesh = texturedCube(); const top = front(mesh); M.extrudeFaces(mesh, new Set([top])); exact(mesh, 'Extrude');
  // As in Blender, the sides of an extrusion start as strips along the old edge's UVs.
  assert.ok(mesh.faces.every(textured));
  const moved = new Set(mesh.faces[top].v); mesh.verts = mesh.verts.map((p, i) => moved.has(i) ? [p[0], p[1], p[2] + 1] : p);
  const sides = mesh.faces.filter(f => Math.abs(normalOf(mesh, f)[2]) < .1 && f.v.some(i => moved.has(i)));
  assert.equal(sides.length, 4); for (const f of sides) assert.ok(new Set(f.uv.map(String)).size <= 2, 'a side strip spans only its edge’s UVs');
  mesh = texturedCube(); M.deleteFaces(mesh, new Set([front(mesh)])); exact(mesh, 'Delete'); M.fillHoles(mesh, new Set(mesh.verts.map((_, i) => i))); valid(mesh);
  assert.equal(mesh.faces.filter(textured).length, 5, 'the filled hole is a new face without UVs');
  mesh = texturedCube(); M.flipFaces(mesh, new Set([0])); exact(mesh, 'Flip');
  mesh = texturedCube(); M.recalculateNormals(mesh); exact(mesh, 'Recalculate normals');
});

test('a mesh without textures never gains texture data from an edit', () => {
  const mesh = M.cloneMesh(cube(2)); M.subdivideFaces(mesh, new Set([0])); M.extrudeFaces(mesh, new Set([0]));
  assert.ok(mesh.faces.every(f => f.uv === undefined && f.t === undefined));
});

test('Smooth, Solidify and Mirror carry UVs into the evaluated mesh', () => {
  const smooth = catmullClark(texturedCube()); valid(smooth);
  assert.ok(smooth.faces.every(textured) && smooth.faces.length === 24);
  const quarter = smooth.faces[0]; assert.deepEqual(quarter.uv[0], texturedCube().faces[0].uv[0], 'original corners keep their UV');
  const half = texturedCube(); M.deleteFaces(half, new Set([front(half)]));
  const shell = solidify(half, .1); valid(shell);
  assert.ok(shell.faces.every(textured), 'outer, inner and rim faces are all textured');
  const model = emptyModel(); model.textures = [{id: 1, name: 'Skin', src: PNG, width: 1, height: 1}];
  const part = addPart(model, {mesh: texturedCube(), mirror: true, smooth: 1});
  const out = evaluatePart(part); valid(out); assert.ok(out.faces.every(textured));
});

test('saved models keep valid textures and UVs and drop broken ones', () => {
  const model = emptyModel(); addTexture(model, {name: 'Skin', src: PNG, width: 1, height: 1});
  const part = addPart(model, {mesh: texturedCube()});
  part.mesh.faces[1].uv = [[0, 0]]; part.mesh.faces[2].t = 99; part.mesh.faces[3].uv[0] = [NaN, 1];
  model.textures.push({id: 5, name: 'bad', src: 'https://example.com/x.png', width: 4, height: 4}, {id: 6, src: PNG, width: 0, height: 4});
  const read = readModel(JSON.parse(JSON.stringify(model)));
  assert.deepEqual(read.textures.map(t => t.id), [1]);
  const faces = read.parts[0].mesh.faces;
  assert.ok(textured(faces[0]));
  assert.equal(faces[1].uv, undefined); assert.equal(faces[2].t, undefined); assert.equal(faces[3].uv, undefined);
  const plain = readModel(JSON.parse(JSON.stringify(emptyModel()))); assert.equal(plain.textures, undefined);
  // Overlay (clear parts show the faces' colours) is kept as true, and only true.
  const marks = emptyModel(); addTexture(marks, {name: 'Marks', src: PNG, width: 1, height: 1, overlay: true}); addTexture(marks, {name: 'Plain', src: PNG, width: 1, height: 1});
  marks.textures[1].overlay = 'yes';
  assert.deepEqual(readModel(JSON.parse(JSON.stringify(marks))).textures.map(t => t.overlay), [true, undefined]);
  const full = emptyModel(); for (let i = 0; i < TEXTURE_LIMIT; i++) addTexture(full, {src: PNG, width: 1, height: 1});
  assert.deepEqual(full.textures.map(t => t.id), Array.from({length: TEXTURE_LIMIT}, (_, i) => i + 1));
  assert.throws(() => addTexture(full, {src: PNG, width: 1, height: 1}), /64 textures/);
  // Delete texture: a slot comes free, and the faces that showed it go back to their colours, their UVs kept.
  const owner = emptyModel(), keep = addTexture(owner, {src: PNG, width: 1, height: 1}), gone = addTexture(owner, {src: PNG, width: 1, height: 1});
  const mesh = M.cloneMesh(cube(1)); mesh.faces.forEach((f, i) => { f.uv = [[0, 0], [1, 0], [1, 1], [0, 1]]; f.t = i < 2 ? gone.id : keep.id; });
  addPart(owner, {name: 'Box', mesh});
  assert.equal(facesUsingTexture(owner, gone.id), 2);
  assert.equal(removeTexture(owner, gone.id), 2);
  assert.deepEqual(owner.textures.map(t => t.id), [keep.id]);
  assert.equal(owner.parts[0].mesh.faces[0].t, undefined); assert.ok(owner.parts[0].mesh.faces[0].uv, 'its UVs stay for the next texture');
  assert.equal(owner.parts[0].mesh.faces[2].t, keep.id);
  assert.equal(removeTexture(owner, gone.id), -1, 'no such texture');
  removeTexture(full, 3); assert.doesNotThrow(() => addTexture(full, {src: PNG, width: 1, height: 1}), 'a full model has room again');
});

test('a model using every texture it can hold reaches the stage with all of them', () => {
  assert.equal(TEXTURE_LIMIT, MESH_TEXTURES, 'the modeler and the stage hold as many');
  const model = emptyModel(), mesh = {verts: [], faces: []};
  for (let i = 0; i < TEXTURE_LIMIT; i++) {
    const {id} = addTexture(model, {name: `T${i}`, src: PNG.replace('AAAA', `AA${String(i).padStart(2, '0')}`), width: 1, height: 1}), n = mesh.verts.length;
    mesh.verts.push([i, 0, 0], [i + .9, 0, 0], [i + .9, 1, 0], [i, 1, 0]);
    mesh.faces.push({v: [n, n + 1, n + 2, n + 3], c: 0, uv: [[0, 0], [1, 0], [1, 1], [0, 1]], t: id});
  }
  addPart(model, {name: 'Tiles', mesh});
  assert.equal(readModel(JSON.parse(JSON.stringify(model))).textures.length, TEXTURE_LIMIT, 'saving keeps them');
  const {figure} = modelToFigure(model), stage = figure._styk.spatialMesh;
  assert.equal(stage.textures.length, TEXTURE_LIMIT);
  assert.equal(new Set(stage.textureIndex.filter(i => i >= 0)).size, TEXTURE_LIMIT);
  assert.doesNotThrow(() => validateSpatialMesh(figure));
});

test('keepUVs on its own: a face moved off its old place loses its texture', () => {
  const before = texturedCube(), after = M.cloneMesh(before);
  after.verts = after.verts.map(p => [p[0] + 5, p[1], p[2]]); for (const f of after.faces) { delete f.uv; }
  keepUVs(before, after); assert.ok(after.faces.every(f => f.uv === undefined && f.t === undefined));
});

import {splitByShadow} from '../src/modeler/viewport.mjs';
import {vertexBatch} from '../src/modeler/depth-pass.mjs';
test('toon shadow cuts give textured corners perspective-correct UVs', () => {
  // A near corner (w 1) and a far one (w 3): the screen midpoint is a quarter of the way in UV.
  const pts = [{x: 0, y: 0, d: 0, w: 1, uv: [0, 0]}, {x: 10, y: 0, d: 0, w: 3, uv: [1, 0]}, {x: 10, y: 10, d: 0, w: 3, uv: [1, 1]}, {x: 0, y: 10, d: 0, w: 1, uv: [0, 1]}];
  const [[lit], [dark]] = splitByShadow(pts, [1, -1, -1, 1]);
  const cut = lit.find(p => p.x === 5 && p.y === 0);
  assert.ok(Math.abs(cut.uv[0] - .25) < 1e-9 && Math.abs(cut.w - 1.5) < 1e-9, JSON.stringify(cut));
  assert.ok(dark.includes(cut));
  const batch = vertexBatch({textured: true}); batch.push(0, 0, .5, [255, 255, 255], 255, .25, .75, 2);
  // u, v, w and the toon rim light's lift (none here).
  assert.deepEqual([...batch.done().surface], [.25, .75, 2, 0]);
  batch.push(0, 0, .5, [255, 255, 255], 255, .5, .5, 1, .45);
  assert.deepEqual([...batch.done().surface].slice(4).map(v => Math.round(v * 1e6) / 1e6), [.5, .5, 1, .45]);
  assert.equal(vertexBatch().done().surface, undefined);
});

import {deflateSync} from 'node:zlib';
import {exportGlb, importGltf, readGlb} from '../src/modeler/gltf-format.mjs';
import {imageInfo, textureFromBytes, adoptTextures, remapFaceTextures} from '../src/modeler/uv.mjs';
/** A real w×h RGBA PNG. */
export function png(w, h, rgba = (x, y) => [x * 40, y * 60, 200, 255]) {
  const crcTable = Array.from({length: 256}, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = b => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const out = Buffer.alloc(12 + data.length); out.writeUInt32BE(data.length, 0); out.write(type, 4, 'latin1'); data.copy(out, 8); out.writeUInt32BE(crc(Buffer.concat([Buffer.from(type, 'latin1'), data])), 8 + data.length); return out; };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) Buffer.from(rgba(x, y)).copy(raw, y * (w * 4 + 1) + 1 + x * 4);
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}

test('image headers give type and size; non-images are refused', () => {
  assert.deepEqual(imageInfo(png(5, 3)), {mime: 'image/png', width: 5, height: 3});
  const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0, 7, 0, 9, 3, 1, 1, 1]);
  assert.deepEqual(imageInfo(jpeg), {mime: 'image/jpeg', width: 9, height: 7});
  assert.equal(imageInfo(new Uint8Array([1, 2, 3])), null);
  const t = textureFromBytes(png(5, 3), 'Skin'); assert.equal(t.width, 5); assert.deepEqual([...dataUrlBytes(t.src).bytes], [...png(5, 3)]);
});

test('a textured model goes through .glb and comes back with its image and every UV', () => {
  const model = emptyModel(); const tex = addTexture(model, textureFromBytes(png(4, 2), 'Skin'));
  const mesh = texturedCube(); for (const f of mesh.faces) f.t = tex.id;
  // One face keeps its plain colour.
  delete mesh.faces[5].uv; delete mesh.faces[5].t; mesh.faces[5].c = 3;
  addPart(model, {name: 'Box', mesh});
  const glb = exportGlb(model), {json} = readGlb(glb);
  assert.equal(json.images.length, 1); assert.equal(json.materials.filter(m => m.pbrMetallicRoughness.baseColorTexture).length, 1);
  const back = importGltf(glb, {palette: model.palette.map(c => c.slice())});
  assert.equal(back.textures.length, 1); assert.equal(back.textures[0].src, tex.src); assert.equal(back.textures[0].name, 'Skin');
  const into = emptyModel(), ids = adoptTextures(into, back.textures), part = back.parts[0];
  remapFaceTextures(part.mesh, ids); valid(part.mesh);
  assert.equal(into.textures[0].src, tex.src);
  // Faces come back as triangles (welded); each corner's UV is still its point's projection on its plane.
  const texturedFaces = part.mesh.faces.filter(textured);
  assert.equal(texturedFaces.length, 10); assert.equal(part.mesh.faces.length - texturedFaces.length, 2);
  for (const f of texturedFaces) { const n = normalOf(part.mesh, f); f.v.forEach((i, k) => { const want = project(n, part.mesh.verts[i]); assert.ok(Math.hypot(f.uv[k][0] - want[0], f.uv[k][1] - want[1]) < 1e-5, `${f.uv[k]} vs ${want}`); }); }
  assert.equal(part.mesh.verts.length, 8, 'seam points are welded back into one surface');
  // A second import of the same image reuses the texture.
  assert.equal(adoptTextures(into, back.textures).get(1), into.textures[0].id); assert.equal(into.textures.length, 1);
});

import {startBlenderLink, applyBlenderLink} from '../src/modeler/blender-link.mjs';
import {bytesToDataUrl} from '../src/modeler/uv.mjs';
/** What desktop/blender/styk_link.py sends back for a scene nobody touched, textures included. */
function echo(doc) {
  const materials = [], index = new Map();
  const colorOf = c => { const rgb = doc.palette[c], k = rgb.join(); if (!index.has(k)) { index.set(k, materials.length); materials.push(rgb.slice()); } return index.get(k); };
  return JSON.parse(JSON.stringify({format: doc.format, version: doc.version, name: doc.name, materials, textures: doc.textures ?? [],
    parts: doc.parts.map(p => ({...p, colors: p.colors.map(colorOf), baked: false})), bones: doc.bones}));
}
function texturedModel() {
  const model = emptyModel(), tex = addTexture(model, textureFromBytes(png(4, 4), 'Skin'));
  const mesh = texturedCube(); for (const f of mesh.faces) f.t = tex.id; delete mesh.faces[0].uv; delete mesh.faces[0].t;
  addPart(model, {name: 'Box', mesh}); return model;
}
test('Open in Blender sends textures and UVs, and an untouched save changes nothing', () => {
  const model = texturedModel(), before = JSON.stringify(model), {doc, session} = startBlenderLink(model);
  assert.deepEqual(doc.textures.map(t => t.key), ['tex-1']); assert.equal(doc.textures[0].src, model.textures[0].src);
  assert.equal(doc.parts[0].uvs[0], null); assert.equal(doc.parts[0].textures[1], 'tex-1'); assert.deepEqual(doc.parts[0].uvs[1], model.parts[0].mesh.faces[1].uv);
  const report = applyBlenderLink(model, echo(doc), session);
  assert.equal(report.kept, 1); assert.equal(report.textures, 0); assert.equal(JSON.stringify(model), before);
});
test('a texture painted in Blender comes back; so do UVs moved there and a new image', () => {
  const model = texturedModel(), {doc, session} = startBlenderLink(model), reply = echo(doc);
  const painted = bytesToDataUrl(png(8, 4, () => [255, 0, 0, 255]), 'image/png');
  reply.textures[0].src = painted;
  let report = applyBlenderLink(model, reply, session);
  assert.equal(report.textures, 1); assert.equal(report.kept, 1, 'repainting the image leaves the mesh alone');
  assert.deepEqual([model.textures[0].src, model.textures[0].width, model.textures[0].height], [painted, 8, 4]);
  // Next save: UVs of one face moved, and another face given a new image Blender made.
  const next = startBlenderLink(model), again = echo(next.doc);
  again.parts[0].uvs[2] = again.parts[0].uvs[2].map(([u, v]) => [u / 2, v / 2]);
  again.textures.push({key: 'blender-abc', name: 'Eyes', src: bytesToDataUrl(png(2, 2), 'image/png')});
  again.parts[0].textures[3] = 'blender-abc';
  report = applyBlenderLink(model, again, next.session);
  assert.equal(report.changed, 1); assert.equal(report.textures, 1);
  const faces = model.parts[0].mesh.faces;
  assert.deepEqual(faces[2].uv, again.parts[0].uvs[2]); assert.equal(model.textures.find(t => t.id === faces[3].t).name, 'Eyes');
  assert.equal(faces[0].t, undefined, 'a plain colour face stays plain');
  // An image Blender couldn't read stays out; its faces show their colours.
  const third = startBlenderLink(model), bad = echo(third.doc); bad.textures.push({key: 'blender-x', name: 'x', src: 'data:image/png;base64,AAAA'}); bad.parts[0].textures[4] = 'blender-x';
  applyBlenderLink(model, bad, third.session); assert.equal(model.parts[0].mesh.faces[4].t, undefined);
});


// ---------- A textured model in an animation ----------
import {engineBuilt} from './support/engine-node.mjs';
import {ownedEditorFor} from './support/owned-editor.mjs';
import {modelDocument, modelToFigure} from '../src/modeler/export-figure.mjs';
import {validateSpatialMesh} from '../src/spatial-mesh.mjs';
/** A textured cube model added to an animation the engine holds. */
/** The header of a lossless WebP picture w×h (enough for its size to be read). */
function webpHeader(w, h) {
  const b = new Uint8Array(30), view = new DataView(b.buffer);
  b.set([...'RIFF'].map(c => c.charCodeAt(0)), 0); b.set([...'WEBPVP8L'].map(c => c.charCodeAt(0)), 8);
  view.setUint32(21, (w - 1) | (h - 1) << 14, true);
  return b;
}

test('WebP textures go to the stage as PNG, and one that can\'t be converted stays as it was', async () => {
  const model = emptyModel(), plain = addTexture(model, {name: 'Skin', src: bytesToDataUrl(png(4, 4), 'image/png'), width: 4, height: 4});
  addTexture(model, {name: 'Eyes', src: bytesToDataUrl(webpHeader(4, 2), 'image/webp'), width: 4, height: 2});
  assert.equal(await withStageTextures(emptyModel()).then(m => m.textures), undefined, 'a model without textures is untouched');
  const converted = await withStageTextures(model, bytes => { assert.equal(bytes[8], 'W'.charCodeAt(0), 'it gets the WebP bytes'); return png(4, 2); });
  assert.equal(converted.textures[0], plain, 'a PNG stays as it is');
  assert.ok(converted.textures[1].src.startsWith('data:image/png;base64,')); assert.deepEqual(dataUrlBytes(converted.textures[1].src).bytes, png(4, 2));
  assert.ok(model.textures[1].src.startsWith('data:image/webp;'), 'the model in 3D Nowdz keeps its own picture');
  for (const convert of [() => null, () => { throw new Error('no decoder'); }, () => png(3, 3)]) {
    const kept = await withStageTextures(model, convert);
    assert.equal(kept.textures[1].src, model.textures[1].src, 'a failed or wrong-sized conversion keeps the WebP');
  }
});

function placedCube() {
  const model = emptyModel(), tex = addTexture(model, textureFromBytes(png(4, 4), 'Skin'));
  const mesh = texturedCube();
  for (const f of mesh.faces) f.t = tex.id;
  addPart(model, {name: 'Box', mesh});
  const e = ownedEditorFor({demo: false, layerTimeline: true, propertyChannels: true});
  e.importFigure(modelDocument(model).document, {position: {x: 400, y: 400}});
  return {model, e};
}

test('added to an animation, a textured model keeps its images and UVs in the figure', {skip: !engineBuilt}, () => {
  const {e, model} = placedCube(), figure = e.figure, sm = figure._styk.spatialMesh;
  assert.doesNotThrow(() => validateSpatialMesh(figure));
  assert.deepEqual(sm.textures, [{src: model.textures[0].src, width: 4, height: 4}]);
  assert.equal(sm.uvs.length, sm.indices.length * 2); assert.ok(sm.textureIndex.every(i => i === 0));
  const broken = structuredClone(figure); broken._styk.spatialMesh.textureIndex[0] = 3;
  assert.throws(() => validateSpatialMesh(broken), error => error.messageKey === 'errors.spatialMesh.invalid3dMeshTextures');
  const fresh = modelDocument(model).document, wrong = structuredClone(fresh.figure_types[0]); wrong._styk.spatialMesh.textureIndex[0] = 3;
  const other = ownedEditorFor({demo: false, layerTimeline: true, propertyChannels: true});
  assert.throws(() => other.importFigure({...fresh, figure_types: [wrong]}), error => error.messageKey === 'errors.spatialMesh.invalid3dMeshTextures', 'the engine refuses it too');
  const bare = emptyModel(); addPart(bare, {name: 'Plain', mesh: M.cloneMesh(cube(1))}); assert.equal(modelToFigure(bare).figure._styk.spatialMesh.textures, undefined);
});

test('an overlay texture reaches the stage marked as one, and both checks take only overlay: true', {skip: !engineBuilt}, () => {
  const model = emptyModel(), tex = addTexture(model, {...textureFromBytes(png(4, 4), 'Marks'), overlay: true});
  const mesh = texturedCube(); for (const f of mesh.faces) f.t = tex.id;
  addPart(model, {name: 'Box', mesh});
  const document = modelDocument(model).document, figure = document.figure_types[0];
  assert.deepEqual(figure._styk.spatialMesh.textures, [{src: tex.src, width: 4, height: 4, overlay: true}]);
  assert.doesNotThrow(() => validateSpatialMesh(figure));
  const e = ownedEditorFor({demo: false, layerTimeline: true, propertyChannels: true});
  e.importFigure(document, {position: {x: 400, y: 400}});
  assert.equal(e.figure._styk.spatialMesh.textures[0].overlay, true, 'the engine keeps it');
  for (const overlay of [false, 1, 'true']) {
    const wrong = structuredClone(figure); wrong._styk.spatialMesh.textures[0].overlay = overlay;
    assert.throws(() => validateSpatialMesh(wrong), error => error.messageKey === 'errors.spatialMesh.invalid3dMeshTextures', `overlay: ${JSON.stringify(overlay)}`);
    const other = ownedEditorFor({demo: false, layerTimeline: true, propertyChannels: true});
    assert.throws(() => other.importFigure({...document, figure_types: [wrong]}), error => error.messageKey === 'errors.spatialMesh.invalid3dMeshTextures', 'the engine refuses it too');
  }
});

test('a saved animation keeps the model\'s textures and UVs, and opens again', {skip: !engineBuilt}, async () => {
  const {buildContainerV2, decodeDocument} = await import('./support/native-files.mjs');
  const {e} = placedCube(), before = e.figure._styk.spatialMesh;
  const back = (await decodeDocument(await buildContainerV2(e.serialize(), 'styk'), 'styk')).document;
  const figure = back.figure_types.find(f => f.figure_type_id === e.figure.figure_type_id), sm = figure._styk.spatialMesh;
  assert.equal(sm.textures[0].src, before.textures[0].src); assert.deepEqual(sm.uvs, before.uvs); assert.deepEqual(sm.textureIndex, before.textureIndex);
  assert.equal(figure._styk.modelSource.textures[0].src, before.textures[0].src);
  const again = ownedEditorFor({demo: false, layerTimeline: true, propertyChannels: true}, back);
  assert.ok(again.report.figure_types.some(f => f._styk?.spatialMesh?.textures?.length), 'the engine opens it');
});

test('texture Resolution: 1K, 2K or 4K along the longer side, shape kept, and new textures as big as the one shown', async () => {
  const {TEXTURE_SIZES, newTextureSide, resizedSize} = await import('../src/modeler/texture-picture.mjs');
  const {TEXTURE_MAX_SIDE} = await import('../src/modeler/uv.mjs');
  assert.deepEqual(TEXTURE_SIZES, [1024, 2048, 4096]);
  assert.ok(TEXTURE_SIZES.every(side => side <= TEXTURE_MAX_SIDE), 'every size is one a model may hold');
  assert.deepEqual(resizedSize({width: 1024, height: 1024}, 2048), {width: 2048, height: 2048});
  assert.deepEqual(resizedSize({width: 1200, height: 600}, 4096), {width: 4096, height: 2048}, 'a wide picture stays wide');
  assert.deepEqual(resizedSize({width: 4096, height: 4096}, 1024), {width: 1024, height: 1024});
  assert.equal(newTextureSide(null), 1024, 'nothing shown: 1K');
  assert.equal(newTextureSide({width: 2048, height: 2048}), 2048);
  assert.equal(newTextureSide({width: 4096, height: 2048}), 4096);
  assert.equal(newTextureSide({width: 1500, height: 900}), 1024, 'an imported picture of another size: 1K');
});
