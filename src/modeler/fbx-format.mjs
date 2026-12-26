/** Autodesk FBX (binary, version 7) in and out for 3D Nowdz, so models from
 * Mixamo, Unity and Unreal stores, Prisma3D, Maya and Blender come in with their
 * bones, and go out to them.
 *
 * Import: every mesh's polygons in their rest pose (a skinned mesh as its bones
 * bind it), one part per mesh; material colours become palette colours and a
 * material's diffuse picture (embedded in the file, or chosen with it) becomes a
 * texture with the file's first UV set; the skeleton's bones that move points
 * become bones (heads at the bones' bind places, tails worked out as for glTF)
 * with the file's skin weights on the points. The file's up axis and unit are
 * read, so a Z-up or centimetre file stands up at its size. Animations are not
 * read; ASCII FBX is refused with a message (export it as binary).
 *
 * Export: binary FBX 7.4, Y up, one unit a metre: the evaluated parts (mirror
 * and smooth applied) as polygons with smooth (or custom) normals, one material
 * per palette colour (per texture for textured faces, the picture embedded), and
 * with a skeleton, LimbNode bones (+Y along the bone, as Blender's exporter does)
 * and a skin with the weights the animation uses (partWeights). Each bone's tail
 * rides along as a `StykTail` property, so it comes back exactly.
 */
import {evaluatePart} from './model.mjs';
import {sub, normalize, cross, vertexNormals, readyImportedParts} from './mesh.mjs';
import {partWeights, boneOrder} from './armature.mjs';
import * as X from './matrix.mjs';
import {textureFromBytes, dataUrlBytes, textured} from './uv.mjs';
import {inflateZlib, deflateZlib} from '../zlib-sync.mjs';
import {fromColumns, toColumns, toSrgb, toLinear, skeletonOf, markHalves} from './gltf-format.mjs';

const MAGIC = 'Kaydara FBX Binary  \0';
const fail = why => { throw new Error(`This FBX file can't be imported: ${why}.`); };
/** Most an array in a file may hold once inflated, so a damaged length can't ask for gigabytes. */
const ARRAY_LIMIT = 256 * 1024 * 1024;

// ---------- reading ----------

/** The node tree of a binary FBX: [{name, props, children}], ids (int64) as text. */
export function readFbx(buffer) {
  const bytes = new Uint8Array(buffer), view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 21));
  if (head !== MAGIC) {
    if (/FBXHeaderExtension|; FBX \d/.test(new TextDecoder('latin1').decode(bytes.subarray(0, 512)))) fail('it is a text (ASCII) FBX; export it again as binary FBX');
    fail('it is not an FBX file');
  }
  const version = view.getUint32(23, true), wide = version >= 7500, text = new TextDecoder();
  if (version < 7000) fail(`it is FBX version ${version / 1000}; only version 7 and later can be read`);
  let pos = 27;
  const need = n => { if (pos + n > bytes.length) fail('the file is cut short or damaged'); };
  const word = () => { need(wide ? 8 : 4); const v = wide ? Number(view.getBigUint64(pos, true)) : view.getUint32(pos, true); pos += wide ? 8 : 4; return v; };
  const SIZES = {f: 4, d: 8, l: 8, i: 4, b: 1};
  const array = type => {
    need(12);
    const count = view.getUint32(pos, true), encoding = view.getUint32(pos + 4, true), stored = view.getUint32(pos + 8, true); pos += 12;
    const size = count * SIZES[type];
    if (size > ARRAY_LIMIT) fail('an array in it is too large');
    need(stored);
    const raw = bytes.subarray(pos, pos + stored); pos += stored;
    let data;
    if (encoding === 1) data = inflateZlib(raw, {expected: size, limit: ARRAY_LIMIT});
    else if (encoding === 0 && stored === size) data = raw.slice();
    else fail('an array in it is damaged');
    const at = data.buffer.slice(data.byteOffset, data.byteOffset + size);
    return type === 'f' ? new Float32Array(at) : type === 'd' ? new Float64Array(at) : type === 'l' ? new BigInt64Array(at) : type === 'i' ? new Int32Array(at) : new Uint8Array(at);
  };
  const property = () => {
    need(1);
    const type = String.fromCharCode(bytes[pos++]);
    switch (type) {
      case 'Y': need(2); pos += 2; return view.getInt16(pos - 2, true);
      case 'C': need(1); pos += 1; return bytes[pos - 1] !== 0;
      case 'I': need(4); pos += 4; return view.getInt32(pos - 4, true);
      case 'F': need(4); pos += 4; return view.getFloat32(pos - 4, true);
      case 'D': need(8); pos += 8; return view.getFloat64(pos - 8, true);
      case 'L': need(8); pos += 8; return String(view.getBigInt64(pos - 8, true));
      case 'S': case 'R': {
        need(4); const n = view.getUint32(pos, true); pos += 4; need(n);
        const slice = bytes.subarray(pos, pos + n); pos += n;
        return type === 'S' ? text.decode(slice) : slice.slice();
      }
      default:
        if (SIZES[type]) return array(type);
        return fail('it has a value of a kind this importer does not know');
    }
  };
  const node = () => {
    const end = word(), count = word(); word();
    need(1); const nameLength = bytes[pos++];
    if (end === 0) { pos += nameLength; return null; }
    if (end > bytes.length || end < pos) fail('the file is cut short or damaged');
    need(nameLength);
    const name = text.decode(bytes.subarray(pos, pos + nameLength)); pos += nameLength;
    const props = [];
    for (let k = 0; k < count; k++) props.push(property());
    const children = [];
    while (pos < end) { const child = node(); if (!child) break; children.push(child); }
    pos = end;
    return {name, props, children};
  };
  const nodes = [];
  while (pos + (wide ? 25 : 13) <= bytes.length) { const n = node(); if (!n) break; nodes.push(n); }
  return {version, nodes};
}

const childOf = (n, name) => n?.children.find(c => c.name === name);
const childrenOf = (n, name) => n?.children.filter(c => c.name === name) ?? [];
const valueOf = (n, name, fallback) => childOf(n, name)?.props[0] ?? fallback;
/** A node's `Properties70` as name → values. */
const properties = n => new Map(childrenOf(childOf(n, 'Properties70'), 'P').map(p => [p.props[0], p.props.slice(4)]));
/** An object's own name ("Hips" of "Hips\0\1Model"). */
const nameOf = n => String(n.props[1] ?? '').split('\u0000\u0001')[0].replace(/^\w+::/, '');

const DEG = Math.PI / 180;
const axisRotation = (axis, degrees) => X.rotationAxis([axis === 0 ? 1 : 0, axis === 1 ? 1 : 0, axis === 2 ? 1 : 0], degrees * DEG);
/** A rotation in FBX's Euler orders (0 XYZ, 1 XZY, 2 YZX, 3 YXZ, 4 ZXY, 5 ZYX: the first axis turns first). */
function euler(degrees = [0, 0, 0], order = 0) {
  const axes = [[0, 1, 2], [0, 2, 1], [1, 2, 0], [1, 0, 2], [2, 0, 1], [2, 1, 0]][order] ?? [0, 1, 2];
  return axes.reduce((m, axis) => X.multiply(axisRotation(axis, degrees[axis] ?? 0), m), X.IDENTITY);
}
const vec = (p, name, fallback) => { const v = p.get(name); return v && v.length >= 3 && v.slice(0, 3).every(Number.isFinite) ? v.slice(0, 3) : fallback; };
/** A model's transform from its parent, as FBX composes it: T·Roff·Rp·Rpre·R·Rpost⁻¹·Rp⁻¹·Soff·Sp·S·Sp⁻¹. */
function localMatrix(p) {
  const zero = [0, 0, 0], T = X.translation, order = Number(p.get('RotationOrder')?.[0] ?? 0);
  const rp = vec(p, 'RotationPivot', zero), sp = vec(p, 'ScalingPivot', zero);
  return X.compose(T(vec(p, 'Lcl Translation', zero)), T(vec(p, 'RotationOffset', zero)), T(rp), euler(vec(p, 'PreRotation', zero)), euler(vec(p, 'Lcl Rotation', zero), order),
    X.invert(euler(vec(p, 'PostRotation', zero))), T(rp.map(v => -v)), T(vec(p, 'ScalingOffset', zero)), T(sp), X.scaling(vec(p, 'Lcl Scaling', [1, 1, 1]).map(v => v || 1)), T(sp.map(v => -v)));
}
/** The file's axes and unit into 3D Nowdz's (Y up, the front toward +Z, one unit a metre), as Blender's importer reads them. */
function sceneMatrix(globals) {
  const p = properties(globals), int = (name, fallback) => Number(p.get(name)?.[0] ?? fallback);
  const unit = Number(p.get('UnitScaleFactor')?.[0] ?? 1) / 100 || .01;
  const row = (axis, sign) => [0, 1, 2].map(k => k === axis ? (sign < 0 ? -1 : 1) * unit : 0);
  const [x, y, z] = [row(int('CoordAxis', 0), int('CoordAxisSign', 1)), row(int('UpAxis', 1), int('UpAxisSign', 1)), row(int('FrontAxis', 2), int('FrontAxisSign', 1))];
  return [...x, 0, ...y, 0, ...z, 0, 0, 0, 0, 1];
}

/** Parse a binary FBX into what 3D Nowdz imports: {parts, bones, textures} (as importGltf gives).
 * `files` maps file names to bytes for pictures the FBX names but does not hold. */
export function importFbx(buffer, {palette = [], files = new Map()} = {}) {
  const root = readFbx(buffer).nodes, top = name => root.find(n => n.name === name);
  const objects = new Map((top('Objects')?.children ?? []).map(n => [String(n.props[0]), n]));
  // Connections: what hangs from what (an object, or a property of it for OP).
  const parentsOf = new Map(), childrenAt = new Map();
  for (const c of childrenOf(top('Connections'), 'C')) {
    const [kind, child, parent, prop] = c.props.map(String);
    if (!parentsOf.has(child)) parentsOf.set(child, []);
    parentsOf.get(child).push(parent);
    if (!childrenAt.has(parent)) childrenAt.set(parent, []);
    childrenAt.get(parent).push({id: child, prop: kind === 'OP' ? prop : null});
  }
  const kids = (id, type, cls) => (childrenAt.get(id) ?? []).map(c => ({...c, node: objects.get(c.id)})).filter(c => c.node && (!type || c.node.name === type) && (!cls || c.node.props[2] === cls));
  const toScene = sceneMatrix(top('GlobalSettings'));

  // Models and where each stands (parents first), into the scene's axes.
  const models = [...objects.values()].filter(n => n.name === 'Model'), modelIndex = new Map(models.map((m, i) => [String(m.props[0]), i]));
  const parentModel = new Map();
  models.forEach((m, i) => { const up = (parentsOf.get(String(m.props[0])) ?? []).find(id => modelIndex.has(id)); if (up !== undefined) parentModel.set(i, modelIndex.get(up)); });
  const worlds = new Map(), worldOf = i => {
    if (!worlds.has(i)) { worlds.set(i, X.IDENTITY); worlds.set(i, X.multiply(parentModel.has(i) ? worldOf(parentModel.get(i)) : toScene, localMatrix(properties(models[i])))); }
    return worlds.get(i);
  };

  // Colours and pictures of materials.
  const colorOf = material => {
    const p = properties(material), factor = p.get('DiffuseColor') ?? p.get('Diffuse') ?? [.8, .8, .8];
    const rgb = factor.slice(0, 3).map(v => toSrgb(Number(v) || 0));
    let i = palette.findIndex(c => c.every((v, k) => Math.abs(v - rgb[k]) <= 1));
    if (i < 0) { palette.push(rgb); i = palette.length - 1; }
    return i;
  };
  const textures = [], textureKeys = new Map();
  const textureOf = material => {
    const linked = kids(String(material.props[0]), 'Texture');
    const texture = (linked.find(t => /^Diffuse/.test(t.prop ?? '')) ?? linked.find(t => t.prop === null) ?? linked[0])?.node;
    if (!texture) return undefined;
    const id = String(texture.props[0]);
    if (!textureKeys.has(id)) {
      const video = kids(id, 'Video')[0]?.node, content = childOf(video, 'Content')?.props[0];
      const named = [valueOf(texture, 'RelativeFilename'), valueOf(texture, 'FileName'), valueOf(video, 'RelativeFilename'), valueOf(video, 'Filename')].filter(Boolean).map(f => String(f).split(/[\\/]/).pop());
      let bytes = content instanceof Uint8Array && content.length ? content : null;
      if (!bytes) for (const name of named) { const file = files.get(name); if (file) { bytes = new Uint8Array(file); break; } }
      const entry = bytes ? textureFromBytes(bytes, named[0]?.replace(/\.\w+$/, '') || nameOf(texture) || `Texture ${textures.length + 1}`) : null;
      if (entry) textures.push({key: textures.length + 1, ...entry});
      textureKeys.set(id, entry ? textures.length : undefined);
    }
    return textureKeys.get(id);
  };

  // Bones: the skeleton's nodes, each at its bind place where a skin gives one.
  const binds = new Map();
  const bones = [], boneOf = new Map();
  const addBone = i => {
    if (!boneOf.has(i)) { boneOf.set(i, bones.length); bones.push({node: i, key: bones.length, name: nameOf(models[i]) || `Bone ${bones.length + 1}`}); }
    return boneOf.get(i);
  };
  models.forEach((m, i) => { if (m.props[2] === 'LimbNode') addBone(i); });

  const parts = [];
  for (const [i, model] of models.entries()) {
    const geometry = kids(String(model.props[0]), 'Geometry', 'Mesh')[0]?.node;
    if (!geometry) continue;
    const vertices = valueOf(geometry, 'Vertices'), polygons = valueOf(geometry, 'PolygonVertexIndex');
    if (!vertices?.length || !polygons?.length) continue;
    const p = properties(model), zero = [0, 0, 0];
    const geometric = X.compose(X.translation(vec(p, 'GeometricTranslation', zero)), euler(vec(p, 'GeometricRotation', zero)), X.scaling(vec(p, 'GeometricScaling', [1, 1, 1]).map(v => v || 1)));
    // Skin: each cluster's points and weights, its bone, and where that bone binds the mesh.
    const kept = {}, skins = kids(String(geometry.props[0]), 'Deformer', 'Skin');
    let bindWorld = null;
    for (const skin of skins) for (const {node: cluster} of kids(skin.id, 'Deformer', 'Cluster')) {
      const linkId = kids(String(cluster.props[0]), 'Model')[0]?.id, link = modelIndex.get(linkId);
      const indexes = valueOf(cluster, 'Indexes'), weights = valueOf(cluster, 'Weights');
      if (link === undefined || !indexes?.length) continue;
      const transform = valueOf(cluster, 'Transform'), transformLink = valueOf(cluster, 'TransformLink');
      if (transformLink?.length === 16) {
        const boneBind = fromColumns(Array.from(transformLink));
        binds.set(link, X.multiply(toScene, boneBind));
        if (!bindWorld && transform?.length === 16) bindWorld = X.multiply(toScene, X.multiply(boneBind, fromColumns(Array.from(transform))));
      }
      const key = addBone(link);
      for (let k = 0; k < indexes.length; k++) {
        const w = Number(weights?.[k] ?? 0), v = indexes[k];
        if (!(w > 0) || v < 0 || v * 3 >= vertices.length) continue;
        (kept[v] ??= []).push([key, w]);
      }
    }
    const place = X.multiply(bindWorld ?? worldOf(i), geometric);
    const verts = [];
    for (let v = 0; v + 2 < vertices.length; v += 3) verts.push([...X.transformPoint(place, [vertices[v], vertices[v + 1], vertices[v + 2]])]);
    if (verts.some(v => !v.every(Number.isFinite))) fail(`mesh “${nameOf(model)}” has a point that is not a number`);
    // Materials of the mesh, in the order its material indices count them.
    const materials = kids(String(model.props[0]), 'Material').map(c => c.node);
    const colors = materials.map(colorOf), pictures = materials.map(textureOf);
    const layer = name => childOf(geometry, name);
    const materialLayer = layer('LayerElementMaterial'), materialIndex = valueOf(materialLayer, 'Materials'), allSame = valueOf(materialLayer, 'MappingInformationType') !== 'ByPolygon';
    const uvLayer = layer('LayerElementUV'), uvData = valueOf(uvLayer, 'UV'), uvIndex = valueOf(uvLayer, 'UVIndex');
    const uvMapping = valueOf(uvLayer, 'MappingInformationType'), uvDirect = valueOf(uvLayer, 'ReferenceInformationType') === 'Direct';
    const uvAt = (corner, point) => {
      if (!uvData) return null;
      const at = /^ByPolygonVertex/.test(uvMapping ?? '') ? corner : point, k = uvDirect || !uvIndex ? at : uvIndex[at];
      return k >= 0 && k * 2 + 1 < uvData.length ? [uvData[k * 2], uvData[k * 2 + 1]] : null;
    };
    const faces = [];
    let face = [], corners = [], polygon = 0;
    for (let k = 0; k < polygons.length; k++) {
      const raw = polygons[k], v = raw < 0 ? ~raw : raw;
      if (v < 0 || v >= verts.length) fail(`mesh “${nameOf(model)}” has a polygon that points at a missing point`);
      face.push(v); corners.push(k);
      if (raw >= 0) continue;
      const m = materialIndex ? materialIndex[allSame ? 0 : polygon] ?? 0 : 0, color = colors[m] ?? colors[0] ?? 0, picture = pictures[m];
      if (face.length >= 3 && new Set(face).size === face.length) {
        const out = {v: face, c: color};
        const uv = picture !== undefined ? corners.map((c, n) => uvAt(c, face[n])) : null;
        if (uv && uv.every(Boolean)) { out.uv = uv; out.t = picture; }
        faces.push(out);
      }
      face = []; corners = []; polygon++;
    }
    if (!faces.length) continue;
    parts.push({name: nameOf(model) || `Part ${parts.length + 1}`, mesh: {verts, faces, ...(Object.keys(kept).length ? {vdata: {skin: kept}} : {})}});
  }
  if (!parts.length) fail('it has no meshes');
  readyImportedParts(parts);
  const boneWorld = i => binds.get(i) ?? worldOf(i);
  for (const b of bones) b.head = [...X.transformPoint(boneWorld(b.node), [0, 0, 0])];
  // skeletonOf reads names, parents and each bone's Y axis as glTF nodes give them.
  const nodes = models.map((m, i) => {
    const tail = properties(m).get('StykTail');
    return {name: nameOf(m), ...(tail?.length >= 3 && tail.slice(0, 3).every(Number.isFinite) ? {extras: {tail: [...X.transformPoint(toScene, tail.slice(0, 3))]}} : {})};
  });
  const skeleton = skeletonOf(bones, nodes, parentModel, boneWorld, parts);
  markHalves(parts, skeleton);
  return {parts, bones: skeleton, textures: textures.filter(t => parts.some(p => p.mesh.faces.some(f => f.t === t.key)))};
}

// ---------- writing ----------

/** A value of a written node: its FBX type letter and value. */
const I = v => ['I', v], D = v => ['D', v], L = v => ['L', BigInt(v)], S = v => ['S', String(v)], C = v => ['C', Boolean(v)], R = v => ['R', v];
const Ds = v => ['d', Float64Array.from(v)], Is = v => ['i', Int32Array.from(v)];
const node = (name, props = [], children = []) => ({name, props, children});
const P = (name, type, label, flags, ...values) => node('P', [S(name), S(type), S(label), S(flags), ...values]);
const props70 = (...list) => node('Properties70', [], list);
/** Blender's fixed file id, creation time and footer, which FBX readers check against each other. */
const FILE_ID = [0x28, 0xb3, 0x2a, 0xeb, 0xb6, 0x24, 0xcc, 0xc2, 0xbf, 0xc8, 0xb0, 0x2a, 0xa9, 0x2b, 0xfc, 0xf1];
const FOOT_ID = [0xfa, 0xbc, 0xab, 0x09, 0xd0, 0xc8, 0xd4, 0x66, 0xb1, 0x76, 0xfb, 0x83, 0x1c, 0xf7, 0x26, 0x7e];
const END_MAGIC = [0xf8, 0x5a, 0x8c, 0x6a, 0xde, 0xf5, 0xd9, 0x7e, 0xec, 0xe9, 0x0c, 0xe3, 0x75, 0x8f, 0x29, 0x0b];
const CREATION_TIME = '1970-01-01 10:00:00:000';

/** The written bytes of a node tree, arrays over a few hundred bytes compressed: FBX 7.4 (32-bit offsets) unless a
 * later `version` is asked for (7.5 and later have 64-bit offsets). */
export function writeFbx(nodes, version = 7400) {
  const wide = version >= 7500;
  let out = new Uint8Array(1 << 16), length = 0;
  const room = n => { if (length + n > out.length) { let size = out.length; while (length + n > size) size *= 2; const grown = new Uint8Array(size); grown.set(out.subarray(0, length)); out = grown; } };
  const bytes = b => { room(b.length); out.set(b, length); length += b.length; };
  const scratch = new DataView(new ArrayBuffer(8));
  const put = (setter, size, v) => { scratch[setter](0, v, true); bytes(new Uint8Array(scratch.buffer, 0, size)); };
  const u32 = v => put('setUint32', 4, v), utf8 = new TextEncoder();
  const word = v => wide ? put('setBigUint64', 8, BigInt(v)) : u32(v);
  const patch = (at, v) => { const view = new DataView(out.buffer); if (wide) view.setBigUint64(at, BigInt(v), true); else view.setUint32(at, v, true); };
  const value = ([type, v]) => {
    bytes([type.charCodeAt(0)]);
    if (type === 'I') put('setInt32', 4, v);
    else if (type === 'D') put('setFloat64', 8, v);
    else if (type === 'L') put('setBigInt64', 8, v);
    else if (type === 'C') bytes([v ? 1 : 0]);
    else if (type === 'S' || type === 'R') { const b = type === 'S' ? utf8.encode(v) : v; u32(b.length); bytes(b); }
    else {
      const raw = new Uint8Array(v.buffer, v.byteOffset, v.byteLength), packed = raw.length > 256 ? deflateZlib(raw) : null;
      u32(v.length); u32(packed ? 1 : 0); u32((packed ?? raw).length); bytes(packed ?? raw);
    }
  };
  const SENTINEL = new Uint8Array(wide ? 25 : 13), step = wide ? 8 : 4;
  const write = n => {
    const start = length; word(0); word(n.props.length); word(0);
    const name = utf8.encode(n.name); bytes([name.length]); bytes(name);
    const propsStart = length; n.props.forEach(value); patch(start + 2 * step, length - propsStart);
    if (n.children.length) { n.children.forEach(write); bytes(SENTINEL); }
    else if (!n.props.length) bytes(SENTINEL);
    patch(start, length);
  };
  bytes(utf8.encode(MAGIC)); bytes([0x1a, 0]); u32(version);
  nodes.forEach(write);
  bytes(SENTINEL);
  bytes(FOOT_ID); bytes(new Uint8Array(4));
  const pad = ((length + 15) & ~15) - length; bytes(new Uint8Array(pad || 16));
  u32(version); bytes(new Uint8Array(120)); bytes(END_MAGIC);
  return out.slice(0, length).buffer;
}

/** Each bone's place: +Y along the bone, at its head (as Blender's exporter and exportGlb make it). */
function boneWorlds(bones) {
  return new Map(bones.map(b => {
    const y = normalize(sub(b.tail, b.head)), helper = Math.abs(y[1]) < .9 ? [0, 1, 0] : [1, 0, 0], x = normalize(cross(y, helper)), z = cross(x, y);
    return [b.id, [x[0], y[0], z[0], b.head[0], x[1], y[1], z[1], b.head[1], x[2], y[2], z[2], b.head[2], 0, 0, 0, 1]];
  }));
}

/** The model as a binary FBX (ArrayBuffer): visible evaluated parts, palette colours and pictures as materials,
 * and the skeleton as LimbNode bones with a skin of the animation's weights. */
export function exportFbx(model, {name = model.name || '3D Nowdz model'} = {}) {
  let nextId = 1000000;
  const id = () => nextId++;
  const objects = [], links = [], counts = {};
  const add = (n, type = n.name) => { objects.push(n); counts[type] = (counts[type] ?? 0) + 1; return n; };
  const link = (child, parent, prop) => links.push(node('C', prop ? [S('OP'), L(child), L(parent), S(prop)] : [S('OO'), L(child), L(parent)]));
  const full = (n, cls) => `${String(n).replace(/\0/g, '')}\u0000\u0001${cls}`;
  const transformProps = (t = [0, 0, 0], r = [0, 0, 0], extra = []) => props70(
    P('Lcl Translation', 'Lcl Translation', '', 'A', ...t.map(D)), P('Lcl Rotation', 'Lcl Rotation', '', 'A', ...r.map(D)), P('Lcl Scaling', 'Lcl Scaling', '', 'A', D(1), D(1), D(1)),
    P('DefaultAttributeIndex', 'int', 'Integer', '', I(0)), P('InheritType', 'enum', '', '', I(1)), ...extra);

  // Materials: one per palette colour, one per picture (white, the picture as its diffuse colour).
  const materialIds = new Map();
  const colorMaterial = c => {
    const key = `c${c}`;
    if (!materialIds.has(key)) {
      const rgb = (model.palette[c] ?? [200, 200, 200]).map(toLinear), m = id(); materialIds.set(key, m);
      add(node('Material', [L(m), S(full(`Color ${c}`, 'Material')), S('')], [node('Version', [I(102)]), node('ShadingModel', [S('lambert')]), node('MultiLayer', [I(0)]),
        props70(P('DiffuseColor', 'Color', '', 'A', ...rgb.map(D)), P('DiffuseFactor', 'Number', '', 'A', D(1)), P('AmbientColor', 'Color', '', 'A', D(0), D(0), D(0)))]));
    }
    return materialIds.get(key);
  };
  const pictureMaterial = t => {
    const key = `t${t}`;
    if (materialIds.has(key)) return materialIds.get(key);
    const tex = model.textures?.find(x => x.id === t), data = tex && dataUrlBytes(tex.src);
    if (!data) { materialIds.set(key, null); return null; }
    const file = `${String(tex.name || 'texture').replace(/[^\w-]+/g, '_')}.${data.mime.split('/')[1].replace('jpeg', 'jpg')}`;
    const m = id(), texture = id(), video = id(); materialIds.set(key, m);
    add(node('Material', [L(m), S(full(tex.name || 'Texture', 'Material')), S('')], [node('Version', [I(102)]), node('ShadingModel', [S('lambert')]), node('MultiLayer', [I(0)]),
      props70(P('DiffuseColor', 'Color', '', 'A', D(1), D(1), D(1)), P('DiffuseFactor', 'Number', '', 'A', D(1)))]));
    add(node('Texture', [L(texture), S(full(tex.name || 'Texture', 'Texture')), S('')], [node('Type', [S('TextureVideoClip')]), node('Version', [I(202)]),
      node('TextureName', [S(full(tex.name || 'Texture', 'Texture'))]), props70(P('UseMaterial', 'bool', '', '', I(1))), node('Media', [S(full(tex.name || 'Texture', 'Video'))]),
      node('FileName', [S(file)]), node('RelativeFilename', [S(file)]), node('ModelUVTranslation', [D(0), D(0)]), node('ModelUVScaling', [D(1), D(1)]),
      node('Texture_Alpha_Source', [S('None')]), node('Cropping', [I(0), I(0), I(0), I(0)])]));
    add(node('Video', [L(video), S(full(tex.name || 'Texture', 'Video')), S('Clip')], [node('Type', [S('Clip')]), props70(P('Path', 'KString', 'XRefUrl', '', S(file))),
      node('UseMipMap', [I(0)]), node('Filename', [S(file)]), node('RelativeFilename', [S(file)]), node('Content', [R(data.bytes)])]));
    link(texture, m, 'DiffuseColor'); link(video, texture);
    return m;
  };

  // Bones first (parents first, so each hangs from one already written), so the meshes' clusters can name them.
  const bones = boneOrder(model), worlds = boneWorlds(bones), boneIds = new Map(), poses = [];
  for (const b of bones) {
    const world = worlds.get(b.id), parent = b.parent && worlds.has(b.parent) ? b.parent : null;
    const local = parent ? X.multiply(X.invert(worlds.get(parent)), world) : world;
    const rotation = X.toEulerXYZ([local[0], local[1], local[2], 0, local[4], local[5], local[6], 0, local[8], local[9], local[10], 0, 0, 0, 0, 1]).map(v => v / DEG);
    const m = id(), attribute = id(); boneIds.set(b.id, m);
    add(node('NodeAttribute', [L(attribute), S(full(b.name, 'NodeAttribute')), S('LimbNode')], [props70(P('Size', 'double', 'Number', '', D(1))), node('TypeFlags', [S('Skeleton')])]));
    add(node('Model', [L(m), S(full(b.name, 'Model')), S('LimbNode')], [node('Version', [I(232)]),
      transformProps([local[3], local[7], local[11]], rotation, [P('StykTail', 'Vector', '', 'A+U', ...b.tail.map(D))]), node('Shading', [C(true)]), node('Culling', [S('CullingOff')])]));
    link(attribute, m); link(m, parent ? boneIds.get(parent) : 0);
    poses.push([m, world]);
  }

  const boneIndex = new Map(bones.map((b, i) => [b.id, i]));
  let exported = 0;
  for (const part of model.parts.filter(p => p.visible !== false && p.mesh.faces.length)) {
    const mesh = evaluatePart(part);
    const normals = vertexNormals(mesh).map((v, i) => mesh.vdata?.normal?.[i] ?? v);
    const order = [], polygonIndex = [], normalValues = [], uvs = [], uvIndex = [], uvOf = new Map(), materialList = [], materialOrder = new Map();
    const anyPicture = mesh.faces.some(f => textured(f) && pictureMaterial(f.t) !== null);
    for (const f of mesh.faces) {
      const picture = textured(f) ? pictureMaterial(f.t) : null, m = picture ?? colorMaterial(f.c ?? 0);
      if (!materialOrder.has(m)) { materialOrder.set(m, order.length); order.push(m); }
      materialList.push(materialOrder.get(m));
      f.v.forEach((v, k) => {
        polygonIndex.push(k === f.v.length - 1 ? ~v : v);
        normalValues.push(...normals[v].map(n => Number.isFinite(n) ? n : 0));
        if (anyPicture) {
          const uv = picture !== null ? f.uv[k] : [0, 0], key = `${uv[0]},${uv[1]}`;
          if (!uvOf.has(key)) { uvOf.set(key, uvs.length / 2); uvs.push(uv[0], uv[1]); }
          uvIndex.push(uvOf.get(key));
        }
      });
    }
    const label = part.name || 'Part', g = id(), m = id();
    const layerElements = [node('LayerElement', [], [node('Type', [S('LayerElementNormal')]), node('TypedIndex', [I(0)])]), node('LayerElement', [], [node('Type', [S('LayerElementMaterial')]), node('TypedIndex', [I(0)])])];
    if (anyPicture) layerElements.push(node('LayerElement', [], [node('Type', [S('LayerElementUV')]), node('TypedIndex', [I(0)])]));
    add(node('Geometry', [L(g), S(full(label, 'Geometry')), S('Mesh')], [props70(), node('GeometryVersion', [I(124)]),
      node('Vertices', [Ds(mesh.verts.flat())]), node('PolygonVertexIndex', [Is(polygonIndex)]),
      node('LayerElementNormal', [I(0)], [node('Version', [I(101)]), node('Name', [S('')]), node('MappingInformationType', [S('ByPolygonVertex')]), node('ReferenceInformationType', [S('Direct')]), node('Normals', [Ds(normalValues)])]),
      ...(anyPicture ? [node('LayerElementUV', [I(0)], [node('Version', [I(101)]), node('Name', [S('UVMap')]), node('MappingInformationType', [S('ByPolygonVertex')]), node('ReferenceInformationType', [S('IndexToDirect')]), node('UV', [Ds(uvs)]), node('UVIndex', [Is(uvIndex)])])] : []),
      node('LayerElementMaterial', [I(0)], [node('Version', [I(101)]), node('Name', [S('')]), node('MappingInformationType', [S('ByPolygon')]), node('ReferenceInformationType', [S('IndexToDirect')]), node('Materials', [Is(materialList)])]),
      node('Layer', [I(0)], [node('Version', [I(100)]), ...layerElements])]));
    add(node('Model', [L(m), S(full(label, 'Model')), S('Mesh')], [node('Version', [I(232)]), transformProps(), node('MultiLayer', [I(0)]), node('MultiTake', [I(0)]), node('Shading', [C(true)]), node('Culling', [S('CullingOff')])]));
    link(m, 0); link(g, m); order.forEach(material => link(material, m));
    poses.push([m, X.IDENTITY]);
    if (bones.length) {
      // The skin: one cluster per bone that moves this part's points, with the animation's weights (four per point, normalised).
      const skin = partWeights(model, mesh, part), byBone = new Map();
      for (let v = 0; v < mesh.verts.length; v++) {
        const pairs = [];
        for (let k = 0; k < 4; k++) { const bone = skin.bones[v * 4 + k], w = skin.weights[v * 4 + k]; if (bone && boneIndex.has(bone) && w > 0) pairs.push([bone, w]); }
        const total = pairs.reduce((s, [, w]) => s + w, 0);
        for (const [bone, w] of pairs) { if (!byBone.has(bone)) byBone.set(bone, [[], []]); byBone.get(bone)[0].push(v); byBone.get(bone)[1].push(w / total); }
      }
      if (byBone.size) {
        const skinId = id();
        add(node('Deformer', [L(skinId), S(full(label, 'Deformer')), S('Skin')], [node('Version', [I(101)]), node('Link_DeformAcuracy', [D(50)])]));
        link(skinId, g);
        for (const [bone, [indexes, weights]] of byBone) {
          const cluster = id(), world = worlds.get(bone);
          add(node('Deformer', [L(cluster), S(full(bones[boneIndex.get(bone)].name, 'SubDeformer')), S('Cluster')], [node('Version', [I(100)]), node('UserData', [S(''), S('')]),
            node('Indexes', [Is(indexes)]), node('Weights', [Ds(weights)]), node('Transform', [Ds(toColumns(X.invert(world)))]), node('TransformLink', [Ds(toColumns(world))])]));
          link(cluster, skinId); link(boneIds.get(bone), cluster);
        }
      }
    }
    exported++;
  }
  if (!exported) throw new Error('There is nothing to export: show at least one part with faces.');
  if (bones.length) {
    add(node('Pose', [L(id()), S(full('BindPose', 'Pose')), S('BindPose')], [node('Type', [S('BindPose')]), node('Version', [I(100)]), node('NbPoseNodes', [I(poses.length)]),
      ...poses.map(([m, world]) => node('PoseNode', [], [node('Node', [L(m)]), node('Matrix', [Ds(toColumns(world))])]))]));
  }
  const definitions = Object.entries(counts).map(([type, count]) => node('ObjectType', [S(type)], [node('Count', [I(count)])]));
  const globals = props70(P('UpAxis', 'int', 'Integer', '', I(1)), P('UpAxisSign', 'int', 'Integer', '', I(1)), P('FrontAxis', 'int', 'Integer', '', I(2)), P('FrontAxisSign', 'int', 'Integer', '', I(1)),
    P('CoordAxis', 'int', 'Integer', '', I(0)), P('CoordAxisSign', 'int', 'Integer', '', I(1)), P('OriginalUpAxis', 'int', 'Integer', '', I(-1)), P('OriginalUpAxisSign', 'int', 'Integer', '', I(1)),
    P('UnitScaleFactor', 'double', 'Number', '', D(100)), P('OriginalUnitScaleFactor', 'double', 'Number', '', D(100)));
  const timestamp = node('CreationTimeStamp', [], [node('Version', [I(1000)]), ...[['Year', 1970], ['Month', 1], ['Day', 1], ['Hour', 10], ['Minute', 0], ['Second', 0], ['Millisecond', 0]].map(([k, v]) => node(k, [I(v)]))]);
  return writeFbx([
    node('FBXHeaderExtension', [], [node('FBXHeaderVersion', [I(1003)]), node('FBXVersion', [I(7400)]), node('EncryptionType', [I(0)]), timestamp, node('Creator', [S('StykNowdz 3D Nowdz')])]),
    node('FileId', [R(Uint8Array.from(FILE_ID))]), node('CreationTime', [S(CREATION_TIME)]), node('Creator', [S('StykNowdz 3D Nowdz')]),
    node('GlobalSettings', [], [node('Version', [I(1000)]), globals]),
    node('Documents', [], [node('Count', [I(1)]), node('Document', [L(id()), S(name), S('Scene')], [props70(P('SourceObject', 'object', '', ''), P('ActiveAnimStackName', 'KString', '', '', S(''))), node('RootNode', [L(0)])])]),
    node('References'),
    node('Definitions', [], [node('Version', [I(100)]), node('Count', [I(objects.length + 1)]), node('ObjectType', [S('GlobalSettings')], [node('Count', [I(1)])]), ...definitions]),
    node('Objects', [], objects),
    node('Connections', [], links),
  ]);
}
