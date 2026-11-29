import {setStoredWeights} from './weight-manager.mjs';

/** 3D Nowdz vertex groups (docs/BLENDER-LITE.md, "Vertex groups and stored weights"): the named
 * sets of point weights Blender keeps on a mesh, kept on the model as `model.groups`.
 *
 * - Every bone has a group with the bone's own id: {id, bone: id}. Its name is the bone's name.
 *   Because the ids match, a stored weight [id, w] names the group and the bone at once, and models
 *   saved before groups existed open with nothing to convert.
 * - A group with no bone ({id, name}) holds weights that move nothing (Blender's non-deforming
 *   groups, kept for masks and tools). Its id comes from model.nextId, so it never matches a bone.
 *   Painting it changes only its own weight (Auto Normalize keeps bones adding up to 1, not it),
 *   and painting a bone leaves it as it is. Names are unique among all groups, bones' included
 *   (uniqueGroupName: Blender's .001, .002…), so a name still says which group it is in Blender.
 * - `lock: true` marks a locked group (Blender's lock icon): painting can't change its weights,
 *   and painting another bone shares only what a locked bone leaves.
 * - The Vertex groups panel (modeler-ui) lists them, locks them, and adds, renames and removes
 *   groups without a bone. A bone's group takes the bone's name and goes with the bone.
 *
 * A bone's group is made when it is first asked for (syncGroups); a deleted bone's group goes with
 * it, as its weights already stop counting. */

/** A clean group list for bones with these ids: each bone's group (with any lock it had), then the
 * groups without a bone, in the order given. */
export function readGroups(list, boneIds) {
  const given = Array.isArray(list) ? list : [], byBone = new Map(), plain = [], seen = new Set();
  for (const g of given) {
    if (!g || typeof g !== 'object' || !Number.isInteger(g.id) || g.id <= 0 || seen.has(g.id)) continue;
    if (g.bone !== undefined) {
      // A bone's group has the bone's id; one for a bone that is gone is dropped.
      if (g.bone !== g.id || !boneIds.has(g.id)) continue;
      byBone.set(g.id, g.lock === true);
    } else {
      if (boneIds.has(g.id) || typeof g.name !== 'string') continue;
      plain.push({id: g.id, name: g.name.slice(0, 120) || 'Group', ...(g.lock === true ? {lock: true} : {})});
    }
    seen.add(g.id);
  }
  return [...[...boneIds].map(id => ({id, bone: id, ...(byBone.get(id) ? {lock: true} : {})})), ...plain];
}

/** Bring model.groups up to date with the bones (a group for each, none for bones that are gone). */
export function syncGroups(model) {
  model.groups = readGroups(model.groups, new Set(model.bones.map(b => b.id)));
  return model.groups;
}

/** The model's groups, up to date. */
export const vertexGroups = model => syncGroups(model);

/** One group, or null. */
export const groupOf = (model, id) => vertexGroups(model).find(g => g.id === id) ?? null;

/** A group's name: its bone's name, or its own. */
export const groupName = (model, group) => (group.bone !== undefined ? model.bones.find(b => b.id === group.bone)?.name : group.name) ?? '';

/** Whether weights in this group move the model (it belongs to a bone). */
export const deformsGroup = (model, id) => model.bones.some(b => b.id === id);

/** Whether a group is locked. */
export const isGroupLocked = (model, id) => groupOf(model, id)?.lock === true;

/** Lock or unlock a group. */
export function setGroupLock(model, id, lock) {
  const group = groupOf(model, id); if (!group) return false;
  if (lock) group.lock = true; else delete group.lock;
  return true;
}

/** `name` if no other group (bones' included) has it, else with Blender's .001, .002… added. `except`: a
 * group whose own name doesn't count (renaming it to what it is). */
export function uniqueGroupName(model, name, except = null) {
  const base = String(name ?? '').trim().slice(0, 120) || 'Group';
  const taken = new Set(vertexGroups(model).filter(g => g.id !== except).map(g => groupName(model, g)));
  if (!taken.has(base)) return base;
  const stem = base.replace(/\.\d{3}$/, '').slice(0, 116);
  for (let i = 1; ; i++) { const next = `${stem}.${String(i).padStart(3, '0')}`; if (!taken.has(next)) return next; }
}

/** A new group with no bone (its weights move nothing), at the end of the list, with a name of its own. */
export function addGroup(model, name = 'Group') {
  vertexGroups(model);
  const group = {id: model.nextId++, name: uniqueGroupName(model, name)};
  model.groups.push(group);
  return group;
}

/** Rename a group with no bone (a bone's group is named by its bone). Returns the name it got, or null. */
export function renameGroup(model, id, name) {
  if (!groupOf(model, id) || groupOf(model, id).bone !== undefined) return null;
  // The name first: working it out brings the list up to date, which makes new group objects.
  const next = uniqueGroupName(model, name, id);
  groupOf(model, id).name = next;
  return next;
}

/** Remove a group with no bone, and its weights from every part (Blender's Remove Vertex Group). A bone's
 * group can't be removed: it goes with its bone. Returns how many points lost a weight, or null. */
export function removeGroup(model, id) {
  const group = groupOf(model, id);
  if (!group || group.bone !== undefined) return null;
  model.groups = model.groups.filter(g => g.id !== id);
  let points = 0;
  for (const part of model.parts) {
    const skin = part.mesh?.vdata?.skin; if (!skin) continue;
    for (const [v, pairs] of Object.entries(skin)) {
      if (!pairs.some(([g]) => g === id)) continue;
      setStoredWeights(part.mesh, Number(v), pairs.filter(([g]) => g !== id));
      points++;
    }
    if (part.mesh.vdata.skin && !Object.keys(part.mesh.vdata.skin).length) delete part.mesh.vdata.skin;
  }
  return points;
}

/** The ids of every group (bones' and others'). */
export const groupIds = model => new Set(vertexGroups(model).map(g => g.id));

/** Auto Normalize (Blender's weight paint option): painting keeps a point's bone weights adding up
 * to 1 (groups without a bone aren't counted). Stored with the model as weightPaint.autoNormalize =
 * false when off; on by default. The paint bar's Auto Normalize switch sets it. */
export const autoNormalizeOn = model => model.weightPaint?.autoNormalize !== false;
