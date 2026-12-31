/**
 * Where a generated effect comes from: all of its figure, or one part of it (an aura on a fist). The choice is the
 * clip's own target, so an effect put on a selected node and one sent there from here are the same thing.
 */
import {t as interfaceText} from './localization.mjs';
import {VFX_REGISTRY} from './vfx-registry.mjs';
import {findFigureType} from './figure-types.mjs';

/** Parts a person reaches for, those first in the list first; the controls of a 3D joint (its turn, its tilt) are no part. */
const PARTS = [/hand|fist|palm/i, /foot|feet/i, /head|face|eye/i, /sword|blade|weapon|staff|gun|hammer|shield/i, /arm|elbow|wrist/i, /leg|knee/i, /chest|torso|spine|hips|body/i, /wing|tail|horn/i];
const CONTROL = / (turn|tilt|twist)$/i;
const LIMIT = 40;

/** Whether `clip` can come from a part: generated effects only (a filter on a node changes how that node looks). */
export const hasSource = clip => clip.target.kind !== 'scene' && clip.effects.every(effect => VFX_REGISTRY[effect.type]?.generator);

/** The figure type a clip's figure shows. */
function figureOf(editor, uid) {
  const object = editor.evaluatedFrame?.objects.find(item => item.unique_id === uid);
  return object ? {type: object.figure_type_id, figure: findFigureType(editor.report.figure_types, object.figure_type_id)} : null;
}

/** What `clip` can come from: `{value, label, labelKey, target}` each, all of the figure first. */
export function sourceChoices(editor, clip) {
  const {uid} = clip.target, own = clip.target.kind === 'segment' ? clip.target.handleId : null, found = figureOf(editor, uid);
  const choices = [{value: 'all', label: interfaceText('vfxClipInspector.fromAll'), labelKey: 'vfxClipInspector.fromAll', target: {kind: 'figure', uid}}];
  const segments = found?.figure?.segments ?? [], added = new Set();
  const add = (segment, label, labelKey, labelParams) => {
    if (!segment || added.has(segment.segment_id)) return;
    added.add(segment.segment_id);
    choices.push({value: String(segment.segment_id), label, labelKey, labelParams, target: {kind: 'segment', uid, handleId: segment.segment_id, figureTypeId: found.type}});
  };
  const nodeName = segment => segment.name ? [segment.name] : [interfaceText('vfxClipInspector.fromNode', {number: segment.segment_id}), 'vfxClipInspector.fromNode', {number: segment.segment_id}];
  // The part it comes from now, and the node selected on the stage, whatever they are named.
  if (own !== null) {
    const segment = segments.find(item => item.segment_id === own);
    if (segment) add(segment, ...nodeName(segment));
    else choices.push({value: String(own), label: interfaceText('vfxClipInspector.fromNode', {number: own}), labelKey: 'vfxClipInspector.fromNode', labelParams: {number: own}, target: clip.target});
  }
  if (editor.object?.unique_id === uid && editor.selectedJoint >= 0) {
    const segment = editor.figure?.segments?.[editor.selectedJoint];
    if (segment) add(segment, ...nodeName(segment));
  }
  for (const part of PARTS) for (const segment of segments) {
    if (added.size >= LIMIT) break;
    if (segment.name && part.test(segment.name) && !CONTROL.test(segment.name)) add(segment, segment.name);
  }
  return choices;
}
/** The value of {@link sourceChoices} that `clip` has now. */
export const sourceOf = clip => clip.target.kind === 'segment' ? String(clip.target.handleId) : 'all';

/** The clips listed for `target`: its own, and for a figure the generated effects that come from its parts. */
export function clipsOf(editor, target) {
  const own = editor.getVfxClips(target);
  if (target.kind !== 'figure') return own;
  return [...own, ...editor.getVfxClips().filter(clip => clip.target.kind === 'segment' && clip.target.uid === target.uid && hasSource(clip))];
}
