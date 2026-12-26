// FBX and STL import and export for 3D Nowdz: a rigged model goes out as FBX and comes back with its bones, weights,
// colours and pictures; FBX files from other tools come in standing up at their size; STL travels as triangles.
import test from 'node:test';
import assert from 'node:assert/strict';
import {exportFbx, importFbx, readFbx, writeFbx} from '../src/modeler/fbx-format.mjs';
import {exportStl, importStl} from '../src/modeler/stl-format.mjs';
import {emptyModel, addPart, evaluatePart} from '../src/modeler/model.mjs';
import {baseCharacter, cube} from '../src/modeler/primitives.mjs';
import {baseCharacterSkeleton, addBone, partWeights} from '../src/modeler/armature.mjs';
import {validateMesh} from '../src/modeler/topology.mjs';

const near = (a, b, t = 1e-5) => assert.ok(Math.abs(a - b) <= t, `${a} ≉ ${b}`);
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
/** Bring an import into a model the way the File menu does. */
function adopt(result, palette) {
  const model = emptyModel(); model.palette = palette;
  const ids = new Map();
  for (const b of result.bones) ids.set(b.key, addBone(model, {name: b.name, head: b.head, tail: b.tail, parent: b.parent === null ? 0 : ids.get(b.parent) ?? 0}).id);
  for (const p of result.parts) {
    const skin = p.mesh.vdata?.skin;
    if (skin) for (const [i, pairs] of Object.entries(skin)) skin[i] = pairs.map(([key, w]) => [ids.get(key), w]);
    addPart(model, {name: p.name, mesh: p.mesh});
  }
  return model;
}
/** A node of a hand-made file, its values written as [FBX type, value]. */
const n = (name, props = [], children = []) => ({name, props, children});
const P = (name, ...values) => n('P', [['S', name], ['S', ''], ['S', ''], ['S', 'A'], ...values.map(v => ['D', v])]);
const Pi = (name, value) => n('P', [['S', name], ['S', 'int'], ['S', 'Integer'], ['S', ''], ['I', value]]);

test('a rigged 3D Nowdz model goes out as FBX and comes back with its bones, weights and colours', () => {
  const model = emptyModel(); for (const p of baseCharacter()) addPart(model, p); baseCharacterSkeleton(model);
  const fbx = exportFbx(model), {version, nodes} = readFbx(fbx);
  assert.equal(version, 7400);
  const objects = nodes.find(x => x.name === 'Objects').children;
  assert.equal(objects.filter(o => o.name === 'Model' && o.props[2] === 'LimbNode').length, model.bones.length);
  assert.equal(objects.filter(o => o.name === 'Geometry').length, model.parts.filter(p => p.visible !== false).length);
  const settings = new Map(nodes.find(x => x.name === 'GlobalSettings').children[1].children.map(p => [p.props[0], p.props[4]]));
  assert.deepEqual([settings.get('UpAxis'), settings.get('UnitScaleFactor')], [1, 100], 'Y up, one unit a metre');

  const palette = model.palette.map(c => c.slice()), back = importFbx(fbx, {palette});
  assert.equal(back.bones.length, model.bones.length);
  for (const b of model.bones) {
    const i = back.bones.find(x => x.name === b.name);
    b.head.forEach((v, k) => near(i.head[k], v)); b.tail.forEach((v, k) => near(i.tail[k], v));
    assert.equal(back.bones.find(x => x.key === i.parent)?.name, model.bones.find(x => x.id === b.parent)?.name, `${b.name} hangs where it did`);
  }
  const again = adopt(back, palette);
  model.parts.forEach((p, k) => {
    const out = evaluatePart(p), inn = again.parts[k].mesh;
    assert.equal(again.parts[k].name, p.name);
    assert.equal(inn.verts.length, out.verts.length, `${p.name}: the same points`);
    assert.equal(inn.faces.length, out.faces.length, `${p.name}: the same faces, not split into triangles`);
    assert.deepEqual(inn.faces.map(f => model.palette[f.c]), out.faces.map(f => model.palette[f.c]), `${p.name}: the same colours`);
    assert.ok(validateMesh(inn, {print: false}).ok);
  });
  // The weights the animation used come back on the points.
  const part = again.parts[0], skin = partWeights(again, part.mesh, part), out = partWeights(model, evaluatePart(model.parts[0]), model.parts[0]);
  const name = (m, id) => m.bones.find(b => b.id === id)?.name;
  for (let v = 0; v < 4; v++) {
    near(skin.weights[v * 4], out.weights[v * 4] / [0, 1, 2, 3].reduce((s, k) => s + out.weights[v * 4 + k], 0), 1e-4);
    assert.equal(name(again, skin.bones[v * 4]), name(model, out.bones[v * 4]));
  }
});

test('a textured part keeps its picture and UVs through FBX, the picture inside the file', () => {
  const model = emptyModel(), mesh = cube(1, 2);
  mesh.faces.forEach(f => { f.t = 7; f.uv = f.v.map((_, k) => [[0, 0], [1, 0], [1, 1], [0, 1]][k]); });
  addPart(model, {name: 'Box', mesh});
  model.textures = [{id: 7, name: 'Skin', src: `data:image/png;base64,${PNG}`, width: 1, height: 1}];
  const back = importFbx(exportFbx(model), {palette: model.palette.map(c => c.slice())});
  assert.equal(back.textures.length, 1);
  assert.equal(back.textures[0].name, 'Skin');
  const faces = back.parts[0].mesh.faces;
  assert.ok(faces.every(f => f.t === back.textures[0].key), 'every face shows the picture');
  assert.deepEqual(faces.map(f => f.uv), mesh.faces.map(f => f.uv), 'UVs as they were, counted from the bottom');
});

test('an FBX from another tool stands up at its size: Z up, centimetres, node moves and a skin bound away from rest', () => {
  // A 100 cm square lying in the file's XY plane (its ground, Z up), moved 50 cm up and turned 90° about the file's Z.
  const verts = [0, 0, 0, 100, 0, 0, 100, 100, 0, 0, 100, 0], weights = Array.from({length: 80}, () => 1);
  const bind = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 200, 1]; // the bone binds 2 m up the file's Z
  const file = [
    n('GlobalSettings', [], [n('Version', [['I', 1000]]), n('Properties70', [], [Pi('UpAxis', 2), Pi('UpAxisSign', 1), Pi('FrontAxis', 1), Pi('FrontAxisSign', -1), Pi('CoordAxis', 0), Pi('CoordAxisSign', 1), P('UnitScaleFactor', 1)])]),
    n('Objects', [], [
      n('Model', [['L', 10n], ['S', 'Floor\u0000\u0001Model'], ['S', 'Mesh']], [n('Properties70', [], [P('Lcl Translation', 0, 0, 50), P('Lcl Rotation', 0, 0, 90)])]),
      n('Geometry', [['L', 11n], ['S', 'Floor\u0000\u0001Geometry'], ['S', 'Mesh']], [n('Vertices', [['d', Float64Array.from(verts)]]), n('PolygonVertexIndex', [['i', Int32Array.from([0, 1, 2, -4])]]),
        n('LayerElementMaterial', [['I', 0]], [n('MappingInformationType', [['S', 'AllSame']]), n('Materials', [['i', Int32Array.from([0])]])])]),
      n('Material', [['L', 12n], ['S', 'Red\u0000\u0001Material'], ['S', '']], [n('Properties70', [], [P('DiffuseColor', 1, 0, 0)])]),
      n('Model', [['L', 20n], ['S', 'Body\u0000\u0001Model'], ['S', 'Mesh']], [n('Properties70', [], [P('Lcl Translation', 999, 999, 999)])]),
      n('Geometry', [['L', 21n], ['S', 'Body\u0000\u0001Geometry'], ['S', 'Mesh']], [n('Vertices', [['d', Float64Array.from(verts)]]), n('PolygonVertexIndex', [['i', Int32Array.from([0, 1, 2, -4])]])]),
      n('Deformer', [['L', 22n], ['S', 'Skin\u0000\u0001Deformer'], ['S', 'Skin']]),
      n('Deformer', [['L', 23n], ['S', 'Spine\u0000\u0001SubDeformer'], ['S', 'Cluster']], [n('Indexes', [['i', Int32Array.from([0, 1, 2, 3])]]), n('Weights', [['d', Float64Array.from(weights.slice(0, 4))]]),
        n('Transform', [['d', Float64Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -200, 1])]]), n('TransformLink', [['d', Float64Array.from(bind)]])]),
      n('Model', [['L', 30n], ['S', 'mixamorig:Spine\u0000\u0001Model'], ['S', 'LimbNode']], [n('Properties70', [], [P('Lcl Translation', 5, 5, 5)])]),
    ]),
    n('Connections', [], [[10n, 0n], [11n, 10n], [12n, 10n], [20n, 0n], [21n, 20n], [22n, 21n], [23n, 22n], [30n, 23n]].map(([a, b]) => n('C', [['S', 'OO'], ['L', a], ['L', b]]))),
  ];
  for (const version of [7400, 7500]) {
    const palette = [], {parts, bones} = importFbx(writeFbx(file, version), {palette});
    const floor = parts.find(p => p.name === 'Floor').mesh;
    // Up the file's Z is up (Y); its -Y front is +Z; centimetres become metres. Turned 90° about up: its X runs along +Y of the file.
    const want = [[0, .5, 0], [0, .5, -1], [-1, .5, -1], [-1, .5, 0]];
    floor.verts.forEach((v, k) => v.forEach((x, c) => near(x, want[k][c])));
    assert.deepEqual(palette[floor.faces[0].c], [255, 0, 0], `${version}: its material's colour`);
    // The skinned mesh stands where its bone binds it (at rest), not where its node was left.
    const body = parts.find(p => p.name === 'Body').mesh;
    assert.ok(body.verts.every(v => Math.abs(v[1]) < 1e-9), `${version}: bound at the file's rest: ${JSON.stringify(body.verts)}`);
    assert.equal(bones.length, 1);
    assert.equal(bones[0].name, 'Spine', 'a prefix every bone shares is dropped');
    bones[0].head.forEach((v, c) => near(v, [0, 2, 0][c]));
    assert.ok(Object.values(body.vdata.skin).every(pairs => pairs.length === 1 && pairs[0][0] === bones[0].key && pairs[0][1] === 1));
  }
});

test('files the FBX importer can\'t read say why', () => {
  const says = (bytes, words) => assert.throws(() => importFbx(bytes.buffer ?? bytes), error => error.message.includes(words), words);
  says(new TextEncoder().encode('; FBX 7.4.0 project file\nFBXHeaderExtension:  {\n}'), 'text (ASCII) FBX');
  says(new TextEncoder().encode('not a model at all'), 'not an FBX file');
  const whole = new Uint8Array(exportFbx((() => { const m = emptyModel(); addPart(m, {name: 'Box', mesh: cube()}); return m; })()));
  says(whole.slice(0, 300), 'cut short or damaged');
  says(new Uint8Array(writeFbx([n('Objects')])), 'no meshes');
});

test('STL goes out as binary triangles and comes back as one part, the points joined', () => {
  const model = emptyModel(); addPart(model, {name: 'Box', mesh: cube(2), position: [0, 1, 0]});
  const stl = exportStl(model), view = new DataView(stl);
  assert.equal(view.getUint32(80, true), 12, 'six square faces, two triangles each');
  assert.equal(stl.byteLength, 84 + 12 * 50);
  const [part] = importStl(stl, {name: 'Box'});
  assert.equal(part.name, 'Box');
  assert.equal(part.mesh.verts.length, 8, 'the corners STL repeats are one point each');
  assert.equal(part.mesh.faces.length, 12);
  assert.ok(validateMesh(part.mesh, {print: false}).ok);
  assert.deepEqual([Math.min(...part.mesh.verts.map(v => v[1])), Math.max(...part.mesh.verts.map(v => v[1]))], [0, 2], 'where the part stood');
});

test('an ASCII STL comes in, and a damaged one says why', () => {
  const text = `solid tetra\n${[[[0, 0, 0], [1, 0, 0], [0, 1, 0]], [[0, 0, 0], [0, 0, 1], [1, 0, 0]], [[0, 0, 0], [0, 1, 0], [0, 0, 1]], [[1, 0, 0], [0, 0, 1], [0, 1, 0]]]
    .map(t => ` facet normal 0 0 0\n  outer loop\n${t.map(p => `   vertex ${p.join(' ')}`).join('\n')}\n  endloop\n endfacet`).join('\n')}\nendsolid tetra\n`;
  const [part] = importStl(new TextEncoder().encode(text).buffer);
  assert.equal(part.mesh.verts.length, 4);
  assert.equal(part.mesh.faces.length, 4);
  assert.throws(() => importStl(new Uint8Array(100).buffer), error => error.message.includes('cut short or damaged'));
  assert.throws(() => importStl(new TextEncoder().encode('solid empty\nendsolid empty\n').buffer), error => error.message.includes('no triangles'));
});
