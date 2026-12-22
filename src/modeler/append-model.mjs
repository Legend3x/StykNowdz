import {syncGroups} from './vertex-groups.mjs';
import {remapStoredWeights} from './weight-manager.mjs';
import {nextTextureId, TEXTURE_LIMIT} from './uv.mjs';
import {uniqueName} from './armature.mjs';

/** Append (docs/BLENDER-LITE.md, "Append from model file"): parts of another 3D Nowdz model join this one, as
 * Blender's File › Append brings objects in from another .blend. Nothing of this model is replaced.
 *
 * - Each part comes as it is: its shape, place, modifiers, painted data and every Look setting (outline, Shine,
 *   Casts shadows, Cloth, Billow, Puffs…).
 * - Its colors are found in this model's palette, or added to it; its textures are added (one already here, the same
 *   picture, is shared), with their painted layers and insides.
 * - Bones join by name: a part weighted to "Head" follows this model's Head when there is one. The bones it needs
 *   (painted weights, Follows bone) and any ticked in the list that this model lacks are added, under the nearest
 *   bone they hang from that this model has. Painted weights move to those bones.
 * - Folders come too, by name: a sword from "Attachments" goes into this model's Attachments (made when missing).
 *
 * The other model's face, glowing marks, toon look and reference images stay with it: they belong to a whole model. */

/** The lists the Append window shows for `source` (a model read with readModel), against this model `target`:
 * parts in layer order with their folder depth, and bones parent first, each saying whether it joins one of this
 * model's by name. */
export function appendChoices(source, target) {
  const folders = new Map((source.folders ?? []).map(f => [f.id, f]));
  const pathOf = part => { const path = []; let f = folders.get(part.folder), guard = 0; while (f && guard++ < 256) { path.unshift(f.name); f = folders.get(f.parent); } return path; };
  const parts = source.parts.map(p => ({id: p.id, name: p.name || 'Part', folders: pathOf(p)}));
  const names = new Set(target.bones.map(b => b.name));
  const bones = bonesInOrder(source).map(({bone, depth}) => ({id: bone.id, name: bone.name, depth, joins: names.has(bone.name)}));
  return {parts, bones};
}

/** The other model's bones that parts `partIds` need: those their painted weights name and those they follow
 * (Follows bone, and a swap set's bone). */
export function bonesNeeded(source, partIds) {
  const ids = new Set(source.bones.map(b => b.id)), needed = new Set();
  const folders = new Map((source.folders ?? []).map(f => [f.id, f]));
  for (const part of source.parts) {
    if (!partIds.has(part.id)) continue;
    if (ids.has(part.bone)) needed.add(part.bone);
    for (const pairs of Object.values(part.mesh.vdata?.skin ?? {})) for (const [id] of pairs) if (ids.has(id)) needed.add(id);
    let f = folders.get(part.folder), guard = 0;
    while (f && guard++ < 256) { if (ids.has(f.bone)) needed.add(f.bone); f = folders.get(f.parent); }
  }
  return needed;
}

/** Bring parts `parts` (a Set of the other model's part ids) and bones `bones` (a Set of its bone ids; the bones
 * the parts need are added to it) of model `source` into model `target`. Returns what came: {parts, bonesAdded,
 * bonesJoined, textures, colors}, or null when no part was chosen. Throws an error with code 'textures' (and the
 * limit) when this model hasn't room for the textures, before changing anything. */
export function appendParts(target, source, {parts: partIds, bones: boneIds = new Set()}) {
  const chosen = source.parts.filter(p => partIds.has(p.id));
  if (!chosen.length) return null;
  // Textures first: refused before anything changes.
  const used = new Set(chosen.flatMap(p => p.mesh.faces.map(f => f.t).filter(t => t !== undefined)));
  // A texture's inside (uv.mjs addInside) comes with it.
  for (const t of source.textures ?? []) if (used.has(t.id) && t.inside !== undefined) used.add(t.inside);
  const textures = (source.textures ?? []).filter(t => used.has(t.id));
  const shared = t => (target.textures ?? []).find(x => x.src === t.src);
  const fresh = textures.filter(t => !shared(t));
  if ((target.textures?.length ?? 0) + fresh.length > TEXTURE_LIMIT) throw Object.assign(new RangeError(`A model can hold ${TEXTURE_LIMIT} textures.`), {code: 'textures', limit: TEXTURE_LIMIT});
  const textureMap = new Map();
  for (const t of textures) {
    const same = shared(t);
    if (same) { textureMap.set(t.id, same.id); continue; }
    const copy = {...structuredClone(t), id: nextTextureId(target)};
    delete copy.inside;
    (target.textures ??= []).push(copy); textureMap.set(t.id, copy.id);
  }
  for (const t of textures) {
    const outside = target.textures.find(x => x.id === textureMap.get(t.id)), inside = textureMap.get(t.inside);
    if (t.inside !== undefined && outside && outside.inside === undefined && inside !== undefined && inside !== outside.id && !target.textures.some(x => x.inside === inside)) outside.inside = inside;
  }
  // Colors: the same color in this palette, or a new one.
  const colorMap = new Map(); let colors = 0;
  const colorOf = index => {
    if (colorMap.has(index)) return colorMap.get(index);
    const rgb = source.palette[index] ?? source.palette[0];
    let found = target.palette.findIndex(c => c[0] === rgb[0] && c[1] === rgb[1] && c[2] === rgb[2]);
    if (found < 0) { target.palette.push(rgb.slice()); found = target.palette.length - 1; colors++; }
    colorMap.set(index, found);
    return found;
  };
  // Bones: joined by name, or added under the nearest bone above them that this model has.
  const wanted = new Set([...boneIds, ...bonesNeeded(source, partIds)]);
  const sourceBones = new Map(source.bones.map(b => [b.id, b])), boneMap = new Map();
  let bonesAdded = 0, bonesJoined = 0;
  const byName = name => target.bones.find(b => b.name === name);
  const above = bone => {
    let up = sourceBones.get(bone.parent), guard = 0;
    while (up && guard++ < 1024) { if (boneMap.has(up.id)) return boneMap.get(up.id); const same = byName(up.name); if (same) return same.id; up = sourceBones.get(up.parent); }
    return 0;
  };
  for (const {bone} of bonesInOrder(source)) {
    if (!wanted.has(bone.id)) continue;
    const same = byName(bone.name);
    if (same) { boneMap.set(bone.id, same.id); bonesJoined++; continue; }
    const copy = {...structuredClone(bone), id: target.nextId++, name: uniqueName(target, bone.name), parent: above(bone)};
    target.bones.push(copy); boneMap.set(bone.id, copy.id); bonesAdded++;
  }
  syncGroups(target);
  // Vertex groups without a bone: this model's of the same name, or a new one.
  const sourceGroups = new Map((source.groups ?? []).filter(g => g.bone === undefined).map(g => [g.id, g])), groupMap = new Map();
  const groupOf = id => {
    if (boneMap.has(id)) return boneMap.get(id);
    const group = sourceGroups.get(id); if (!group) return undefined;
    if (!groupMap.has(id)) {
      const same = target.groups.find(g => g.bone === undefined && g.name === group.name);
      if (same) groupMap.set(id, same.id); else { const made = {id: target.nextId++, name: group.name}; target.groups.push(made); groupMap.set(id, made.id); }
    }
    return groupMap.get(id);
  };
  // Folders, by name: one of this model's with the same name in the same place, or a new one.
  const sourceFolders = new Map((source.folders ?? []).map(f => [f.id, f])), folderMap = new Map(), madeFolders = [];
  const folderOf = id => {
    const folder = sourceFolders.get(id); if (!folder) return 0;
    if (folderMap.has(id)) return folderMap.get(id);
    const parent = folderOf(folder.parent);
    const same = (target.folders ?? []).find(f => f.name === folder.name && (f.parent ?? 0) === parent);
    let made = same;
    if (!made) {
      made = {id: target.nextId++, name: folder.name, ...(parent ? {parent} : {})};
      if (folder.swap) { made.swap = true; if (boneMap.has(folder.bone)) made.bone = boneMap.get(folder.bone); madeFolders.push([made, folder]); }
      (target.folders ??= []).push(made);
    }
    folderMap.set(id, made.id);
    return made.id;
  };
  // The parts.
  const partMap = new Map();
  for (const part of chosen) {
    const copy = structuredClone(part);
    copy.id = target.nextId++; partMap.set(part.id, copy.id);
    const folder = folderOf(part.folder); if (folder) copy.folder = folder; else delete copy.folder;
    if (part.bone !== undefined) { if (boneMap.has(part.bone)) copy.bone = boneMap.get(part.bone); else delete copy.bone; }
    for (const f of copy.mesh.faces) {
      f.c = colorOf(Number.isInteger(f.c) ? f.c : 0);
      if (f.t !== undefined) { if (textureMap.has(f.t)) f.t = textureMap.get(f.t); else { delete f.t; delete f.uv; } }
    }
    if (copy.outline && Number.isInteger(copy.outline.color)) copy.outline.color = colorOf(copy.outline.color);
    remapStoredWeights(copy.mesh, groupOf);
    target.parts.push(copy);
  }
  // A new swap set shows the choice it showed there, when that came along.
  for (const [made, folder] of madeFolders) {
    const [kind, id] = [folder.shown?.[0], Number(folder.shown?.slice(1))];
    const shown = kind === 'p' ? partMap.get(id) : kind === 'f' ? folderMap.get(id) : undefined;
    if (shown !== undefined) made.shown = `${kind}${shown}`;
  }
  return {parts: chosen.length, bonesAdded, bonesJoined, textures: fresh.length, colors};
}

/** A model's bones, each after the bone it hangs from, with how deep it hangs. */
function bonesInOrder(model) {
  const children = new Map(), ids = new Set(model.bones.map(b => b.id)), out = [];
  for (const b of model.bones) { const up = ids.has(b.parent) ? b.parent : 0; (children.get(up) ?? children.set(up, []).get(up)).push(b); }
  const visit = (id, depth) => { for (const b of children.get(id) ?? []) { if (out.length > model.bones.length) return; out.push({bone: b, depth}); visit(b.id, depth + 1); } };
  visit(0, 0);
  return out;
}
