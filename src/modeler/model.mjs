/** 3D Nowdz model document: parts (mesh objects), a skeleton, a color
 * palette and reference images. Plain JSON, stored on exported figures as
 * `_styk.modelSource` so a 3D figure can be reopened and edited. */
import {cleanup, repairImportedMesh, mirrored, transformMesh, surfaceOf, objectMatrix, objectMirrors, edgeKey, add, scale, normalize, vertexNormals, VDATA_KEYS} from './mesh.mjs';
import {validateMesh, TopologyError} from './topology.mjs';
import {DEFAULT_PALETTE} from './primitives.mjs';
import {faceCopy, reversedFace, flipFace, textured, readTextures} from './uv.mjs';
import {readFace} from '../face-rig.mjs';
import {readLayerFace} from './face-layers.mjs';
import {readStoredWeights} from './weight-manager.mjs';
import {readModelGlow} from './glow.mjs';
import {storedBendy} from '../bendy-bones.mjs';
import {readGroups, syncGroups} from './vertex-groups.mjs';

export const MODEL_VERSION = 1;
export const SMOOTH_MAX = 3;
/** Billow (docs/BLENDER-LITE.md "Billow"): how much a part's surface churns on the stage, like a cloud. Off is not stored. */
export const BILLOWS = ['gentle', 'strong'];
/** Puffs (docs/BLENDER-LITE.md "Puffs"): how many little clouds a part sheds on the stage when the character moves fast
 * or lands. Off is not stored. */
export const PUFFS = ['few', 'many'];
/** Cloth (docs/BLENDER-LITE.md "Cloth"): a part that hangs and flows on the stage, pinned where it touches the body.
 * Off is not stored. */
export const CLOTHS = ['silk', 'cotton', 'heavy'];

export function emptyModel() {
  return {version: MODEL_VERSION, name: '3D model', parts: [], bones: [], palette: DEFAULT_PALETTE.map(c => c.slice()), references: [], nextId: 1};
}

export function addPart(model, {name = 'Part', mesh, position = [0, 0, 0], rotation = [0, 0, 0], scale: size = [1, 1, 1], mirror = false, mirrorU = false, smooth = 0, visible = true}) {
  const part = {id: model.nextId++, name, mesh, position: position.slice(), rotation: rotation.slice(), scale: size.slice(), mirror, smooth, visible};
  if (mirrorU) part.mirrorU = true;
  model.parts.push(part);
  return part;
}

/** Validate and normalize a stored model (from a figure or a file). Throws on bad data.
 * A part whose mesh breaks the topology rules (saved by an older version, or by an edit that
 * slipped past the checks) is repaired as an imported mesh would be; its name goes in `repaired`. */
export function readModel(value, {repaired = []} = {}) {
  const fail = why => { throw new Error(`This 3D model can't be opened: ${why}.`); };
  if (!value || typeof value !== 'object' || value.version !== MODEL_VERSION || !Array.isArray(value.parts)) fail('unknown format');
  const model = structuredClone(value);
  const finite = (v, n) => Array.isArray(v) && v.length === n && v.every(Number.isFinite);
  // The vertex groups weights may name (vertex-groups.mjs): the bones' and any without a bone.
  const groupIdsSaved = new Set(readGroups(value.groups, new Set((value.bones ?? []).map(b => b?.id))).map(g => g.id));
  for (const part of model.parts) {
    if (!part?.mesh || !Array.isArray(part.mesh.verts) || !Array.isArray(part.mesh.faces)) fail('a part has no mesh');
    for (const key of ['position', 'rotation', 'scale']) if (!finite(part[key], 3)) fail(`a part has no ${key}`);
    // Stored meshes must follow the same topology rules as edits.
    const paletteSize = Array.isArray(model.palette) && model.palette.length ? model.palette.length : Infinity;
    let check = validateMesh(part.mesh, {label: `part “${part.name}”`, paletteSize, print: false});
    if (!check.ok) {
      const mesh = structuredClone(part.mesh);
      for (const f of mesh.faces) if (f && !(Number.isInteger(f.c) && f.c >= 0 && f.c < paletteSize)) f.c = 0;
      try { repairImportedMesh(mesh); } catch { /* the check below reports it */ }
      const fixed = validateMesh(mesh, {label: `part “${part.name}” (repaired)`, paletteSize, print: false});
      if (fixed.ok) { part.mesh = mesh; repaired.push(part.name); check = fixed; }
    }
    if (!check.ok) throw new TopologyError(`Opening part “${part.name}”`, validateMesh(part.mesh, {label: `part “${part.name}”`, paletteSize}));
    part.smooth = Math.max(0, Math.min(SMOOTH_MAX, Math.round(part.smooth ?? 0)));
    part.mirror = Boolean(part.mirror); part.visible = part.visible !== false;
    if (part.mirrorU) part.mirrorU = true; else delete part.mirrorU;
    // Toon look: outline settings and whether the part takes shadows.
    if (part.outline !== undefined) {
      const o = part.outline;
      if (!o || typeof o !== 'object') delete part.outline;
      else part.outline = {on: Boolean(o.on), thickness: Number.isFinite(o.thickness) ? Math.max(.001, Math.min(.2, o.thickness)) : .012, color: Number.isInteger(o.color) && o.color >= 0 ? o.color : 9,
        ...(o.fromPart === true ? {fromPart: true} : {}), ...(Number.isFinite(o.darken) ? {darken: Math.max(0, Math.min(1, o.darken))} : {})};
    }
    if (part.shadows !== undefined) part.shadows = part.shadows !== false;
    // Toon: a shine where the light glints (shiny parts), and shadows cast onto the rest; kept only when on.
    for (const key of ['shine', 'castShadows']) if (part[key] !== undefined && part[key] !== true) delete part[key];
    if (part.billow !== undefined && !BILLOWS.includes(part.billow)) delete part.billow;
    if (part.puffs !== undefined && !PUFFS.includes(part.puffs)) delete part.puffs;
    if (part.cloth !== undefined && !CLOTHS.includes(part.cloth)) delete part.cloth;
    if (part.solidify !== undefined) { const t = Number(part.solidify); if (Number.isFinite(t) && t !== 0) part.solidify = Math.max(-1, Math.min(1, t)); else delete part.solidify; }
    // Per-point data: line weights 0..4 and unit custom normals, on existing points only.
    if (part.mesh.vdata !== undefined) {
      const raw = part.mesh.vdata, n = part.mesh.verts.length, clean = {};
      if (raw && typeof raw === 'object') {
        // Stored weights (weight-manager.mjs) for groups the model has, kept as saved: any number per
        // point, not rescaled.
        const line = {}, normal = {}, skin = readStoredWeights(raw.skin, n, id => groupIdsSaved.has(id));
        if (Object.keys(skin).length) clean.skin = skin;
        for (const [i, w] of Object.entries(raw.line ?? {})) if (Number.isInteger(Number(i)) && Number(i) >= 0 && Number(i) < n && Number.isFinite(w)) line[i] = Math.max(0, Math.min(4, w));
        for (const [i, v] of Object.entries(raw.normal ?? {})) if (Number.isInteger(Number(i)) && Number(i) >= 0 && Number(i) < n && Array.isArray(v) && v.length === 3 && v.every(Number.isFinite) && Math.hypot(...v) > 1e-9) normal[i] = normalize(v);
        const hide = {}, crease = {};
        for (const i of Object.keys(raw.hide ?? {})) if (Number.isInteger(Number(i)) && Number(i) >= 0 && Number(i) < n) hide[i] = 1;
        for (const [k, c] of Object.entries(raw.crease ?? {})) { const [a, b] = k.split(',').map(Number); if (Number.isInteger(a) && Number.isInteger(b) && a !== b && a >= 0 && b >= 0 && a < n && b < n && Number.isFinite(c) && c > 0) crease[a < b ? `${a},${b}` : `${b},${a}`] = Math.min(1, c); }
        if (Object.keys(hide).length) clean.hide = hide;
        if (Object.keys(crease).length) clean.crease = crease;
        // Seams (Mark Seam): edges Unwrap cuts along, kept as 1.
        const seam = {};
        for (const k of Object.keys(raw.seam ?? {})) { const [a, b] = k.split(',').map(Number); if (Number.isInteger(a) && Number.isInteger(b) && a !== b && a >= 0 && b >= 0 && a < n && b < n) seam[a < b ? `${a},${b}` : `${b},${a}`] = 1; }
        if (Object.keys(seam).length) clean.seam = seam;
        // Painted toon shadow (-1 .. 1, none for 0) and ink line edges (Mark Ink Line, kept as 1).
        const shade = {}, ink = {};
        for (const [i, v] of Object.entries(raw.shade ?? {})) if (Number.isInteger(Number(i)) && Number(i) >= 0 && Number(i) < n && Number.isFinite(v) && v !== 0) shade[i] = Math.max(-1, Math.min(1, v));
        for (const k of Object.keys(raw.ink ?? {})) { const [a, b] = k.split(',').map(Number); if (Number.isInteger(a) && Number.isInteger(b) && a !== b && a >= 0 && b >= 0 && a < n && b < n) ink[a < b ? `${a},${b}` : `${b},${a}`] = 1; }
        if (Object.keys(shade).length) clean.shade = shade;
        if (Object.keys(ink).length) clean.ink = ink;
        if (Object.keys(line).length) clean.line = line;
        if (Object.keys(normal).length) clean.normal = normal;
      }
      if (Object.keys(clean).length) part.mesh.vdata = clean; else delete part.mesh.vdata;
    }
    if (part.clip !== undefined) part.clip = part.clip !== false;
  }
  if (model.toon !== undefined && (!model.toon || typeof model.toon !== 'object')) delete model.toon;
  // Glowing marks (glow.mjs): the colours picked, for every texture, and the glow colour.
  readModelGlow(model);
  model.bones = Array.isArray(model.bones) ? model.bones : [];
  // Models saved with Automatic weights off (before bone layers) open with their bones loose:
  // the same thing, only painted points move.
  const allLoose = model.autoWeights === false;
  delete model.autoWeights;
  for (const b of model.bones) {
    if (!finite(b.head, 3) || !finite(b.tail, 3)) fail('a bone is broken');
    // Bone layer state (armature.mjs boneState): loose or merged; grouped is stored as none.
    if (allLoose && b.state !== 'merged') b.state = 'loose';
    if (b.state !== 'loose' && b.state !== 'merged') delete b.state;
    // Face bones: a flag, how far each pulls the skin, and an optional cut.
    if (b.face === true) { b.reach = Number.isFinite(b.reach) ? Math.max(0, Math.min(10, b.reach)) : .05; if (!['below', 'above'].includes(b.cut)) delete b.cut; }
    else { delete b.face; delete b.reach; delete b.cut; }
    // How hard the bone pulls in automatic weights (armature.mjs pullOf); defaults are not stored.
    if (b.strength !== undefined) { if (Number.isFinite(b.strength) && b.strength !== 1) b.strength = Math.max(0, Math.min(2, b.strength)); else delete b.strength; }
    if (b.range !== undefined) { if (Number.isFinite(b.range) && b.range > 0) b.range = Math.min(100, b.range); else delete b.range; }
    // Sway on the stage (armature.mjs swayOf): soft, medium or stiff; off is not stored.
    if (!['soft', 'medium', 'stiff'].includes(b.sway)) delete b.sway;
    // Whether it stays out of the body (armature.mjs swayCollides): only "off" is stored.
    if (b.swayCollide !== false || !b.sway) delete b.swayCollide;
    // Bendy bones (armature.mjs bendyOf): segments and ease; a straight bone stores nothing.
    if (b.bendy !== undefined) { const bendy = storedBendy(b.bendy); if (bendy) b.bendy = bendy; else delete b.bendy; }
  }
  // Vertex groups: one per bone (same id), any without a bone, locks; and the weight paint options.
  syncGroups(model);
  // Weight paint options (weight-paint.mjs), stored only when off: Auto Normalize and Hand off.
  if (model.weightPaint !== undefined) {
    const options = Object.fromEntries(['autoNormalize', 'handOff'].filter(k => model.weightPaint?.[k] === false).map(k => [k, false]));
    if (Object.keys(options).length) model.weightPaint = options; else delete model.weightPaint;
  }
  // Preserve Volume (Blender's Armature modifier option, src/skinning.mjs): on by default, stored only when off.
  if (model.preserveVolume !== false) delete model.preserveVolume;
  // Layers (docs/BLENDER-LITE.md, "Layers"): folders of parts, each part in at most one
  // folder, folders inside folders; a locked part can't be picked in the view.
  const folders = Array.isArray(model.folders) ? model.folders.filter(f => f && Number.isInteger(f.id) && f.id > 0) : [];
  const folderIds = new Set(folders.map(f => f.id));
  // A swap set (layers.mjs) is a folder whose direct parts and folders are choices, one shown at a time.
  model.folders = folders.map(f => ({id: f.id, name: String(f.name ?? 'Folder').slice(0, 120) || 'Folder', ...(folderIds.has(f.parent) && f.parent !== f.id ? {parent: f.parent} : {}), ...(f.open === true ? {open: true} : {}),
    ...(f.swap === true ? {swap: true, ...(typeof f.shown === 'string' && /^[pf]\d+$/.test(f.shown) ? {shown: f.shown} : {}), ...(Number.isInteger(f.bone) && f.bone > 0 ? {bone: f.bone} : {})} : {})}));
  // No folder inside itself, however deep.
  const byFolder = new Map(model.folders.map(f => [f.id, f]));
  for (const f of model.folders) { const seen = new Set([f.id]); let up = byFolder.get(f.parent); while (up) { if (seen.has(up.id)) { delete f.parent; break; } seen.add(up.id); up = byFolder.get(up.parent); } }
  if (!model.folders.length) delete model.folders;
  // A swap set inside another swap set has no meaning on the stage: the inner one becomes a plain folder.
  for (const f of model.folders ?? []) if (f.swap) { let up = byFolder.get(f.parent), guard = 0; while (up && guard++ < 256) { if (up.swap) { delete f.swap; delete f.shown; delete f.bone; break; } up = byFolder.get(up.parent); } }
  for (const f of model.folders ?? []) if (f.bone && !model.bones.some(b => b.id === f.bone)) delete f.bone;
  for (const part of model.parts) {
    if (!folderIds.has(part.folder)) delete part.folder;
    if (part.locked !== true) delete part.locked;
  }
  // The origin: the point the figure stands on and turns about on the stage (export-figure.mjs).
  if (model.origin !== undefined) { if (finite(model.origin, 3) && model.origin.some(v => v !== 0)) model.origin = model.origin.slice(); else delete model.origin; }
  model.palette = Array.isArray(model.palette) && model.palette.length ? model.palette : DEFAULT_PALETTE.map(c => c.slice());
  model.references = Array.isArray(model.references) ? model.references : [];
  // Textures and each face's UVs (uv.mjs), then the 2D face drawn on one of them (face-rig.mjs).
  readTextures(model);
  // A face from layers (face-layers.mjs) keeps texture ids; its eye bones must still be there.
  const ids = new Set((model.textures ?? []).map(t => t.id)), face = model.face?.layers === true ? readLayerFace(model.face, ids) : readFace(model.face, ids);
  if (face?.eyes?.bones) {
    for (const side of ['L', 'R']) if (face.eyes.bones[side] !== undefined && !model.bones.some(b => b.id === face.eyes.bones[side])) delete face.eyes.bones[side];
    if (!Object.keys(face.eyes.bones).length) delete face.eyes.bones;
  }
  if (face?.brows?.bones) {
    for (const side of ['L', 'R']) {
      const roles = face.brows.bones[side]; if (!roles) continue;
      for (const role of Object.keys(roles)) if (!model.bones.some(b => b.id === roles[role])) delete roles[role];
      if (!Object.keys(roles).length) delete face.brows.bones[side];
    }
    if (!Object.keys(face.brows.bones).length) delete face.brows.bones;
  }
  if (face) model.face = face; else delete model.face;
  for (const ref of model.references) if (ref && typeof ref === 'object') for (const k of ['flip', 'hidden', 'locked']) if (ref[k] !== true) delete ref[k];
  model.nextId = Math.max(model.nextId ?? 1, ...model.parts.map(p => p.id + 1), ...model.bones.map(b => b.id + 1), ...model.groups.map(g => g.id + 1), ...(model.folders ?? []).map(f => f.id + 1));
  return model;
}

/** Catmull-Clark subdivision, keeping face colors; open borders stay sharp-ish (boundary rules). */
export function catmullClark(mesh) {
  const verts = mesh.verts, faces = mesh.faces, edges = new Map(), out = {verts: [], faces: []};
  const facePoints = faces.map(f => scale(f.v.reduce((s, i) => add(s, verts[i]), [0, 0, 0]), 1 / f.v.length));
  faces.forEach((f, fi) => f.v.forEach((a, i) => {
    const b = f.v[(i + 1) % f.v.length], key = edgeKey(a, b);
    if (!edges.has(key)) edges.set(key, {a, b, faces: []});
    edges.get(key).faces.push(fi);
  }));
  const vertexFaces = verts.map(() => []), vertexEdges = verts.map(() => []);
  faces.forEach((f, fi) => f.v.forEach(i => vertexFaces[i].push(fi)));
  for (const e of edges.values()) { vertexEdges[e.a].push(e); vertexEdges[e.b].push(e); }
  // Edge creases (Blender's Edge Crease): 1 = sharp, between = blended toward sharp.
  const creases = mesh.vdata?.crease, creaseOf = e => e.faces.length === 2 ? Math.max(0, Math.min(1, creases?.[edgeKey(e.a, e.b)] ?? 0)) : 0;
  // New vertex points.
  verts.forEach((p, i) => {
    const border = vertexEdges[i].filter(e => e.faces.length === 1);
    if (border.length >= 2) {
      const [e1, e2] = border, n1 = verts[e1.a === i ? e1.b : e1.a], n2 = verts[e2.a === i ? e2.b : e2.a];
      out.verts.push(scale(add(add(scale(p, 6), n1), n2), 1 / 8));
    } else if (!vertexFaces[i].length) out.verts.push(p.slice());
    else {
      const n = vertexFaces[i].length, F = scale(vertexFaces[i].reduce((s, fi) => add(s, facePoints[fi]), [0, 0, 0]), 1 / n);
      const R = scale(vertexEdges[i].reduce((s, e) => add(s, scale(add(verts[e.a], verts[e.b]), .5)), [0, 0, 0]), 1 / vertexEdges[i].length);
      const smoothPoint = scale(add(add(F, scale(R, 2)), scale(p, n - 3)), 1 / n);
      // Creased edges at this point: two make a sharp line through it, three or more a corner.
      const sharp = vertexEdges[i].filter(e => creaseOf(e) > 0);
      if (sharp.length < 2) { out.verts.push(smoothPoint); return; }
      const strongest = sharp.sort((x, y) => creaseOf(y) - creaseOf(x)), weight = strongest.slice(0, sharp.length >= 3 ? sharp.length : 2).reduce((t, e) => t + creaseOf(e), 0) / (sharp.length >= 3 ? sharp.length : 2);
      const other = e => verts[e.a === i ? e.b : e.a];
      const target = sharp.length >= 3 ? p : scale(add(add(scale(p, 6), other(strongest[0])), other(strongest[1])), 1 / 8);
      out.verts.push(add(scale(smoothPoint, 1 - weight), scale(target, weight)));
    }
  });
  const faceBase = out.verts.length;
  facePoints.forEach(p => out.verts.push(p));
  const edgeIndex = new Map();
  for (const [key, e] of edges) {
    edgeIndex.set(key, out.verts.length);
    const mid = scale(add(verts[e.a], verts[e.b]), .5);
    const smoothPoint = e.faces.length === 2 ? scale(add(add(verts[e.a], verts[e.b]), add(facePoints[e.faces[0]], facePoints[e.faces[1]])), .25) : mid, c = creaseOf(e);
    out.verts.push(c > 0 ? add(scale(smoothPoint, 1 - c), scale(mid, c)) : smoothPoint);
  }
  faces.forEach((f, fi) => {
    const n = f.v.length;
    for (let i = 0; i < n; i++) {
      const a = f.v[i], next = edgeIndex.get(edgeKey(a, f.v[(i + 1) % n])), prev = edgeIndex.get(edgeKey(f.v[(i + n - 1) % n], a));
      const face = {v: [a, next, faceBase + fi, prev], c: f.c};
      // UVs subdivide linearly: edge points halfway along their edge, the face point at the middle.
      if (textured(f)) {
        const at = k => f.uv[(k + n) % n], half = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
        face.uv = [at(i).slice(), half(at(i), at(i + 1)), [f.uv.reduce((s, p) => s + p[0], 0) / n, f.uv.reduce((s, p) => s + p[1], 0) / n], half(at(i - 1), at(i))];
        face.t = f.t;
      }
      out.faces.push(face);
    }
  });
  // Per-point data follows: original points keep theirs; new points take the mean
  // of the points they come from (a custom normal only where all of them have one).
  if (mesh.vdata) {
    out.vdata = {};
    const blend = (key, sources) => {
      const src = mesh.vdata[key]; if (!src) return undefined;
      if (key === 'line') return sources.some(i => src[i] !== undefined) ? sources.reduce((sum, i) => sum + (src[i] ?? 1), 0) / sources.length : undefined;
      if (key === 'shade') { const mean = sources.reduce((sum, i) => sum + (src[i] ?? 0), 0) / sources.length; return mean !== 0 ? mean : undefined; }
      if (!sources.every(i => src[i])) return undefined;
      if (key === 'skin') {
        // Mean of the sources' weights per group, every group kept (deformation picks the strongest
        // four), as shares of the point: deformation divides by the total anyway.
        const sum = new Map(); for (const i of sources) for (const [b, w] of src[i]) sum.set(b, (sum.get(b) ?? 0) + w / sources.length);
        const pairs = [...sum].sort((x, y) => y[1] - x[1]), total = pairs.reduce((t, [, w]) => t + w, 0);
        return total > 0 ? pairs.map(([b, w]) => [b, w / total]) : undefined;
      }
      if (key === 'hide') return 1;
      return normalize(sources.reduce((sum, i) => add(sum, src[i]), [0, 0, 0]));
    };
    for (const key of VDATA_KEYS) {
      if (!mesh.vdata[key]) continue;
      if (key === 'seam') continue; // only the editable mesh is unwrapped
      if (key === 'crease') {
        // Each creased edge's two halves keep its crease.
        const data = {};
        for (const [k, e] of edges) { const c = creaseOf(e); if (c > 0) { const m = edgeIndex.get(k); data[edgeKey(e.a, m)] = c; data[edgeKey(m, e.b)] = c; } }
        if (Object.keys(data).length) out.vdata.crease = data;
        continue;
      }
      if (key === 'ink') {
        // Each ink line's two halves keep it.
        const data = {}, src = mesh.vdata.ink;
        for (const [k, e] of edges) if (src[edgeKey(e.a, e.b)]) { const m = edgeIndex.get(k); data[edgeKey(e.a, m)] = 1; data[edgeKey(m, e.b)] = 1; }
        if (Object.keys(data).length) out.vdata.ink = data;
        continue;
      }
      const data = {...mesh.vdata[key]};
      faces.forEach((f, fi) => { const value = blend(key, f.v); if (value !== undefined) data[faceBase + fi] = value; });
      for (const [k, e] of edges) { const value = blend(key, [e.a, e.b]); if (value !== undefined) data[edgeIndex.get(k)] = value; }
      if (Object.keys(data).length) out.vdata[key] = data;
    }
    if (!Object.keys(out.vdata).length) delete out.vdata;
  }
  return out;
}

/** Solidify (Blender's modifier, default Offset −1): the surface gets a second
 * layer `thickness` inside it along the point normals, faces reversed, joined
 * to the first along every open edge by a rim, so clothes and hair cards get
 * real thickness. A closed surface gets an inner shell and no rim. */
export function solidify(mesh, thickness) {
  const t = Number(thickness);
  if (!t || !mesh.faces.length) return mesh;
  const n = mesh.verts.length, normals = vertexNormals(mesh), out = {verts: mesh.verts.map(p => p.slice()), faces: mesh.faces.map(f => faceCopy(f, f.v.slice()))};
  mesh.verts.forEach((p, i) => out.verts.push(add(p, scale(normals[i], -t))));
  for (const f of mesh.faces) out.faces.push(reversedFace(f, f.v.map(i => i + n).reverse()));
  const half = new Set(); mesh.faces.forEach(f => f.v.forEach((a, i) => half.add(`${a}>${f.v[(i + 1) % f.v.length]}`)));
  // The rim takes the texture along its edge: both layers' points keep the edge's UVs.
  for (const f of mesh.faces) f.v.forEach((a, i) => { const j = (i + 1) % f.v.length, b = f.v[j]; if (!half.has(`${b}>${a}`)) { const rim = {v: [b, a, a + n, b + n], c: f.c}; if (textured(f)) { rim.uv = [f.uv[j], f.uv[i], f.uv[i], f.uv[j]].map(p => p.slice()); rim.t = f.t; } out.faces.push(rim); } });
  // Point data: the inner layer copies its outer point's (its custom normal turned inward).
  if (mesh.vdata) {
    out.vdata = {};
    for (const key of VDATA_KEYS) {
      const src = mesh.vdata[key]; if (!src) continue;
      if (key === 'crease' || key === 'seam' || key === 'ink') { out.vdata[key] = {...src}; continue; }
      const data = {...src};
      for (const [i, value] of Object.entries(src)) data[Number(i) + n] = key === 'normal' ? value.map(v => -v) : value;
      out.vdata[key] = data;
    }
  }
  return out;
}

/** A part's final world-space mesh: transform, then mirror, then solidify, then smooth. */
export function evaluatePart(part, {smooth = true} = {}) {
  // Pure matrix transform into world space (a new mesh; the part is not touched).
  // Only the surface: traced wires and loose points are editing aids, never shown or exported.
  let mesh = surfaceOf(transformMesh(part.mesh, objectMatrix(part)));
  // A negative scale turns faces inside out; flip them back.
  if (objectMirrors(part)) mesh.faces.forEach(flipFace);
  if (part.mirror) mesh = mirrored(mesh, undefined, {mirrorU: part.mirrorU});
  if (part.solidify) mesh = solidify(mesh, part.solidify * (Math.abs(part.scale?.[0] ?? 1) + Math.abs(part.scale?.[1] ?? 1) + Math.abs(part.scale?.[2] ?? 1)) / 3);
  if (smooth) for (let k = 0; k < (part.smooth ?? 0); k++) mesh = catmullClark(mesh);
  cleanup(mesh);
  return mesh;
}

/** Every visible part, evaluated, with its part id. */
export const evaluateModel = (model, options) => model.parts.filter(p => p.visible !== false && p.mesh.faces.length).map(part => ({part, mesh: evaluatePart(part, options)}));
