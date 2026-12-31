/**
 * Which parts of a 3D model an aura or lightning moves as its hair and cape (docs/engine/vfx.md, "Hair and capes"): the
 * parts a figure's mesh names, how the engine finds them on its own, and how a picked one is saved. The engine has the
 * same words and the same key (styk-eval surge.rs), so the panel shows what it will move.
 */
import {findFigureType} from './figure-types.mjs';

export const PART_AUTO = 0, PART_NONE = 1;
const HAIR = ['hair', 'strand', 'bangs', 'fringe', 'ponytail', 'pigtail', 'braid', 'side puff'];
const CAPE = ['cape', 'cloak', 'coat tail', 'coattail', 'scarf'];
const WORDS = {hairPart: HAIR, capePart: CAPE};

/** How a part is saved in an effect: a hash of its name (FNV-1a), so it holds when the model is made again. */
export function partKey(name) {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(name)) hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
  return hash <= PART_NONE ? hash + 2 : hash;
}

/** The parts of a figure's 3D model by name, in the model's order; a part's outline and inside are part of it. */
export function modelParts(figure) {
  const groups = figure?._styk?.spatialMesh?.groups;
  if (!Array.isArray(groups)) return [];
  return [...new Set(groups.map(group => String(group?.name ?? '').replace(/ (outline|inside)$/, '')).filter(Boolean))];
}

/** The parts that `choice` of `param` (hairPart or capePart) moves. */
export function movedParts(names, param, choice) {
  if (choice === PART_NONE) return [];
  if (choice === PART_AUTO) return names.filter(name => WORDS[param].some(word => name.toLowerCase().includes(word)));
  return names.filter(name => partKey(name) === choice);
}

/** The model parts of the figure an effect is on. */
export function targetParts(editor, target) {
  const object = editor.evaluatedFrame?.objects.find(item => item.unique_id === target?.uid);
  return object ? modelParts(findFigureType(editor.report.figure_types, object.figure_type_id)) : [];
}

/** Whether an effect is set to move hair and cape and finds neither. */
export function findsNothingToMove(editor, target, params) {
  if (!params.hair) return false;
  const names = targetParts(editor, target);
  return ['hairPart', 'capePart'].every(param => !movedParts(names, param, params[param] ?? PART_AUTO).length);
}

/** Whether a fire is set to burn the hair of a 3D model and finds none on it. */
export function findsNoHairToBurn(editor, target, effect) {
  if (effect.type !== 'fire' || effect.params.style !== 1) return false;
  const names = targetParts(editor, target);
  return names.length > 0 && !movedParts(names, 'hairPart', effect.params.hairPart ?? PART_AUTO).length;
}
