// The editor's reads for Make 3D, Make free 3D joint and Make whole group 3D (StykNowdz, docs/PSEUDO-3D-PLAN.md). The
// commands themselves, makeFigure3D, makeFree3DJoint and makeGroup3D, are the engine session's
// (styk-edit/src/make_3d.rs, make_3d_group.rs); these say whether the menu offers them.
import {isMovieclip} from './movieclips.mjs';
import {drawingMetadata} from './drawing-model.mjs';
import {spatialBone} from './rig-spatial.mjs';
import {layerLocked} from './layers.mjs';
import {resolveJoinSelection} from './pivot/structure.mjs';

/** Why a definition can't be made 3D, as a message key, or null (the engine's `make_3d::refusal`). */
export function make3DRefusal(figure) {
  if (!figure?.segments?.length) return 'errors.spatialConvert.selectAFigureToMake3D';
  if (isMovieclip(figure) || drawingMetadata(figure)) return 'errors.spatialConvert.movieclipsAndDrawingsCannotBeMade3D';
  if (figure.segments.some(s => spatialBone(s) || s._stykRig?.spatial)) return 'errors.spatialConvert.thisFigureIsAlready3D';
  if (figure.segments.some(s => s._stykRig)) return 'errors.spatialConvert.removeRigRelationshipsBeforeMaking3D';
  if (figure._styk?.spatialMesh) return 'errors.spatialConvert.thisFigureIsAlready3D';
  if (figure._styk?.animationOrigin) return 'errors.spatialConvert.resetTheAnimationOriginBeforeMaking3D';
  if (figure.segments.length * 3 + 5 > 30000) return 'errors.spatialConvert.thisFigureHasTooManyPartsToMake3D';
  return null;
}

/** Bones whose turn/tilt controls another bone also uses (they bend only in their own plane). */
export function sharedControlBones(figure) {
  const uses = new Map();
  for (const s of figure?.segments ?? []) {
    const r = s._stykRig?.spatial;
    if (!r?.origin || r.motion) continue;
    for (const id of [r.turn, r.pitch]) uses.set(id, (uses.get(id) ?? 0) + 1);
  }
  return new Set((figure?.segments ?? []).filter(s => {
    const r = s._stykRig?.spatial;
    return r?.origin && !r.motion && r.parent && (uses.get(r.turn) > 1 || uses.get(r.pitch) > 1);
  }).map(s => s.segment_id));
}

/** Slots of the whole joined assembly containing `uid`, its root first and parents before children. */
export function assemblySlots(frame, uid) {
  const slots = resolveJoinSelection(frame, [uid], true).affectedSlots;
  const root = slots.find(slot => !frame.objects[slot].join || !slots.includes(frame.objects[slot].join.target_object_slot));
  const children = new Map();
  for (const slot of slots) { const join = frame.objects[slot].join; if (join && slot !== root) children.set(join.target_object_slot, [...(children.get(join.target_object_slot) ?? []), slot]); }
  const ordered = [root];
  for (let i = 0; i < ordered.length; i++) ordered.push(...(children.get(ordered[i]) ?? []));
  return ordered;
}

const working = report => Boolean(report._styk?.simpleFrameDraft);

export const editorMake3DMethods = {
  /** Message key explaining why the selected figure can't be made 3D, or null. */
  make3DRefusal() {
    if (!this.object || !this.figure) return 'errors.spatialConvert.selectAFigureToMake3D';
    if (this.report._styk?.movieclipSource) return 'errors.spatialConvert.movieclipsAndDrawingsCannotBeMade3D';
    if (working(this.report)) return 'errors.spatialConvert.updateOrDiscardTheWorkingFrameFirst';
    if (layerLocked(this.report, this.object.unique_id)) return 'errors.spatialConvert.unlockTheFigureBeforeMakingIt3D';
    return make3DRefusal(this.figure);
  },
  canMakeFigure3D() { return !this.make3DRefusal(); },
  /** True when the selected 3D joint shares its turn/tilt controls. */
  canMakeFree3DJoint() {
    const s = this.figure?.segments[this.selectedJoint];
    return Boolean(s && !layerLocked(this.report, this.object?.unique_id) && sharedControlBones(this.figure).has(s.segment_id));
  },
  /** The whole joined assembly around the selected figure, in this frame: {slots, refusal}. */
  assembly3D() {
    if (!this.object) return {slots: [], refusal: 'errors.spatialConvert.selectAFigureToMake3D'};
    const frame = this.frame, slots = assemblySlots(frame, this.object.unique_id), report = this.report;
    const types = new Map(report.figure_types.map(f => [f.figure_type_id, f]));
    if (report._styk?.movieclipSource || report._styk?.layerSheet || report._styk?.frameSources && Object.keys(report._styk.frameSources).length)
      return {slots, refusal: 'errors.spatialConvert.groupMake3DNeedsAPlainKeyframeAnimation'};
    if (working(report)) return {slots, refusal: 'errors.spatialConvert.updateOrDiscardTheWorkingFrameFirst'};
    for (const slot of slots) {
      const object = frame.objects[slot], refusal = make3DRefusal(types.get(object.figure_type_id));
      if (refusal) return {slots, refusal};
      if (layerLocked(report, object.unique_id)) return {slots, refusal: 'errors.spatialConvert.unlockTheFigureBeforeMakingIt3D'};
    }
    return {slots, refusal: null};
  },
  canMakeGroup3D() { const a = this.assembly3D(); return !a.refusal && a.slots.length > 1; },
};
