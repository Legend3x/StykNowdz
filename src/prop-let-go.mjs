/**
 * Letting go of props (StykNowdz, docs/BLENDER-LITE.md "Letting go"): a prop of a 3D Nowdz character (a sword, a
 * sheath; attachments.mjs) is a set of pose choices, one place a choice. "Let go" turns the prop into a figure of its
 * own from the playhead on, standing exactly where it was shown, which can then be moved and spun freely; choosing a
 * place again while it is loose takes it back (catching). Both run as one engine edit (`setPropPlace`), from the
 * playhead through the later keys that showed the same place.
 */
import {quaternionPose} from './rig-spatial.mjs';
import {swungView} from './spatial-gizmo.mjs';
import {ownPoint} from './stage-as-shot.mjs';
import {animationRotation} from './animation-origin.mjs';
import {createObject} from './demo.mjs';
import {handsFor} from './prop-grip.mjs';

/** The pose-choice set `group` of `figure` when it is a prop's: its key and its places (segment index, id, place key). */
export function propSet(figure, group) {
  const places = [];
  (figure?.segments ?? []).forEach((s, index) => {
    if (s._stykPoseChoice?.group === group && s._stykAttachment) places.push({index, id: s.segment_id, key: s._stykAttachment.place, choice: s._stykPoseChoice});
  });
  return places.length ? {prop: figure.segments[places[0].index]._stykAttachment.prop, places} : null;
}

/** The place of `set` that `object` shows, if one. */
function shownPlace(figure, object, set) {
  const length = p => object.len_flag ? Number(object.lengths?.[p.index]) : Number(figure.segments[p.index].length);
  return set.places.find(p => Math.abs(length(p) - p.choice.shown) < 1e-5 && p.choice.shown !== p.choice.hidden) ?? null;
}

/** The loose copy of the prop of set `group` that figure `holder` (a uid) let go, at the playhead. */
export function looseCopy(editor, holder, group) {
  return editor.evaluatedFrame?.objects?.find(o => o._stykLooseOf?.uid === holder && o._stykLooseOf?.group === group) ?? null;
}

/** The nearest a perspective divisor gets (styk_eval::spatial `NEAR`). */
const PERSPECTIVE_NEAR = .05;

/**
 * The free copy of the prop of set `group` that the selected figure shows at the playhead, standing where it is
 * shown: {figure, pose}; null when it shows none or the figure was not made in 3D Nowdz.
 */
export async function looseProp(editor, group) {
  const figure = editor.figure, holder = editor.object, set = propSet(figure, group), source = figure?._styk?.modelSource;
  if (!set?.prop || !source || !holder) return null;
  const place = shownPlace(figure, holder, set);
  const shape = place && editor.geometry?.objects?.get(editor.selectedSlot)?.segments[place.index];
  if (!shape?.spatialFrame) return null;
  // 3D Nowdz's exporter loads only when a prop is let go, with the Model tab's one lazy piece.
  const {modelToFigure} = await import('./modeler/workspace-parts.mjs');
  const {figure: loose} = modelToFigure(source, {loose: {prop: set.prop, place: place.key}});
  // The prop's one bone takes the whole turn of its place (its frame's rotation, the hand's included); the figure
  // turns and faces as the holder does, so the same rotation shows the same on screen.
  const pose = quaternionPose(shape.spatialFrame.q, {bend: 0, turn: 0, pitch: 0});
  const bone = loose.segments.findIndex(s => s._stykAttachment), rig = loose.segments[bone]?._stykRig?.spatial;
  const index = id => loose.segments.findIndex(s => s.segment_id === id);
  const extra = new Map([[bone, pose.bend], [index(rig?.turn), pose.turn], [index(rig?.pitch), pose.pitch]]);
  const turn = animationRotation(figure, holder), sign = holder.image_text_flags ? -1 : 1;
  const at = ownPoint(editor.geometry.objects.get(editor.selectedSlot), shape.start), object = createObject(loose, 1, at.x, at.y);
  object.angles = loose.segments.map((s, i) => i === 0 ? turn : turn + sign * (s.angle_rad + (extra.get(i) ?? 0)));
  // Seen in perspective (a 3D Nowdz model through the scene camera, docs/LAYOUT-VIEW.md), the hand stands nearer or
  // farther than the holder's root by its depth `z`, so all round it shows 1 / (1 - k z) as big: the loose prop's root is
  // the hand as drawn, and it is that much bigger, so it shows as it did in the hand. It stands at the holder's depth.
  // Through a swung camera, that is as the camera sees the hand.
  const group3D = editor.geometry.objects.get(editor.selectedSlot), camera = group3D.camera, raw = shape.start.rawPoint, view = swungView(group3D.swing);
  const z = !raw ? 0 : view ? view.turn([raw[0] - group3D.root.x, raw[1] - group3D.root.y, raw[2]])[2] : raw[2];
  const shown = camera && Number.isFinite(camera.k) ? 1 / Math.max(PERSPECTIVE_NEAR, 1 - camera.k * z) : 1;
  object.scale = holder.scale * shown;
  if (holder._stykDepth) object._stykDepth = holder._stykDepth;
  object.image_text_flags = holder.image_text_flags;
  if (holder._stykZIndex !== undefined) object._stykZIndex = holder._stykZIndex;
  return {figure: loose, pose: object};
}

/**
 * Puts the selected figure's prop of set `group` in choice `value` from the playhead on: a place's segment id, 0 for
 * none, or 'loose' to let it go. A loose copy at the playhead is caught when a place (or none) is chosen. Returns what
 * the engine edit returns.
 */
export async function choosePropPlace(editor, group, value) {
  const holder = editor.selectedUid, caught = looseCopy(editor, holder, group)?.unique_id;
  if (value === 'loose') {
    const loose = await looseProp(editor, group);
    if (editor.selectedUid !== holder) return false;
    if (!loose) return false;
    return editor.setPropPlace(group, 0, {loose, ...(caught ? {caught} : {}), fingers: handsFor(editor, group, 0)});
  }
  // The hand that takes it closes on it, and the one that gave it opens (prop-grip.mjs).
  return editor.setPropPlace(group, Number(value), {...(caught ? {caught} : {}), fingers: handsFor(editor, group, Number(value))});
}
