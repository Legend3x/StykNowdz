// Movieclip capture keeps its joins, and a project whose stored joins loop opens instead of being refused (StykNowdz's
// fix, now the engine's: the capture in styk-edit, the mending in styk-edit/src/load/joins.rs).
import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyDocument, createFrame, createObject} from '../src/demo.mjs';
import {movieclipAsset} from '../src/movieclips.mjs';
import {ownedEditorFor} from './support/owned-editor.mjs';

const join = (slot, uid, handle = 0) => ({join: {target_object_slot: slot, target_unique_id: uid, target_handle_id: handle}});
const joins = frame => frame.objects.map(o => o.join ? [o.unique_id, frame.objects[o.join.target_object_slot].unique_id] : [o.unique_id, null]);
const loops = frame => frame.objects.some((o, slot) => { const seen = new Set([slot]); for (let at = o.join?.target_object_slot; at !== undefined; at = frame.objects[at]?.join?.target_object_slot) { if (seen.has(at)) return true; seen.add(at); } return false; });

/** A movieclip captured while another figure came first, then damaged the way earlier versions stored it: every join one
 * figure too far (3 joined to itself, 2's child to 3). */
function brokenClipProject() {
  const document = emptyDocument(), figure = document.figure_types[0];
  document.keyframes = [createFrame([createObject(figure, 1, 60, 200), createObject(figure, 2, 200, 200), createObject(figure, 3, 0, 0, join(1, 2)), createObject(figure, 4, 0, 0, join(2, 3))], 1)];
  const e = ownedEditorFor({demo: false, layerTimeline: true}, document);
  e.seek(0); e.select(2); e.createMovieclip({start: 0, end: 1});
  const report = structuredClone(e.serialize()), clip = report.figure_types.find(f => movieclipAsset(f)), frame = movieclipAsset(clip).document.keyframes[0];
  assert.deepEqual(joins(frame), [[2, null], [3, 2], [4, 3]], 'captured correctly when a figure left out came first');
  for (const o of frame.objects) if (o.join) { o.join.target_object_slot += 1; o.join.target_unique_id = frame.objects[o.join.target_object_slot]?.unique_id; }
  frame.objects[2].join.target_object_slot = 2; frame.objects[2].join.target_unique_id = 4;
  assert.ok(loops(frame), 'damaged');
  return {report, clip};
}

test('a project with looping joins in a movieclip opens, mended, instead of being refused', () => {
  const {report, clip} = brokenClipProject();
  const e = ownedEditorFor({demo: false, layerTimeline: true}, report);
  const mended = e.report.figure_types.find(f => f.figure_type_id === clip.figure_type_id);
  assert.equal(loops(movieclipAsset(mended).document.keyframes[0]), false);
});

test('a keyframe whose joins loop opens with the loop unjoined', () => {
  const document = emptyDocument(), figure = document.figure_types[0];
  document.keyframes = [createFrame([createObject(figure, 1, 0, 0, join(0, 1)), createObject(figure, 2, 0, 0, join(0, 1)), createObject(figure, 3, 50, 50)], 1)];
  const e = ownedEditorFor({demo: false}, document);
  assert.equal(loops(e.report.keyframes[0]), false);
  assert.equal(e.report.keyframes[0].objects.length, 3, 'every figure kept');
});
