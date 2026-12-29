/**
 * Holding a prop (StykNowdz, docs/BLENDER-LITE.md "Holding a prop"): how a hand of a 3D Nowdz character holds a sword, a
 * sheath or any other prop. A prop in a hand (src/modeler/attachments.mjs) hangs from three joints `_stykGrip` marks:
 * `palm` slides it off the palm, `hold` turns it in the hand and says how each finger closes on it (`fingers`), and
 * `slide` slides it along its handle. All of it is read back from the pose's own channels, so it keys and eases as any
 * pose does, and there is no other state. The engine's `setGrip` and `setPropPlace` write it.
 */
import {animationRotation} from './animation-origin.mjs';
import {quaternionPose, spatialAxisQuaternion, spatialQuaternion} from './rig-spatial.mjs';

const REST = {bend: 0, turn: 0, pitch: 0};
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
/** A joint of a figure is one of the grip's own. */
export const isGripJoint = segment => Boolean(segment?._stykGrip);

const lengthOf = (figure, object, i) => object.len_flag ? Number(object.lengths?.[i]) : Number(figure.segments[i].length);
const shows = (figure, object, i) => { const c = figure.segments[i]._stykPoseChoice; return !c || Math.abs(lengthOf(figure, object, i) - c.shown) < 1e-5; };

/** What a joint's own handle on the stage is for: false for a place's bone that has a `hold` to turn instead, and for
 * the joints of a prop's grip while the hand does not hold it. */
export function gripHandleShown(figure, object, index) {
  const s = figure?.segments[index], own = s?._stykGrip ?? s?._stykAttachment;
  if (!own) return true;
  if (own.part && own.part !== 'hold') return false;
  const same = x => x && x.prop === own.prop && x.place === own.place;
  if (!s._stykGrip) return !figure.segments.some(x => x._stykGrip?.part === 'hold' && same(x._stykGrip));
  const place = figure.segments.findIndex(x => same(x._stykAttachment));
  return place >= 0 && shows(figure, object, place);
}

/** The grip of the place whose segment is `index`: `{index, group, label, hold, slide, palm, joints}`, or null when it
 * has none. `joints` are the finger joints that close: `{index, id, parent, turn, pitch, angle}`, `parent` its 3D
 * parent's index, `turn` and `pitch` its controls'. */
function gripOf(figure, index) {
  const place = figure.segments[index], own = place?._stykAttachment;
  if (!own) return null;
  const part = name => figure.segments.findIndex(s => s._stykGrip?.part === name && s._stykGrip.prop === own.prop && s._stykGrip.place === own.place);
  const hold = part('hold'), slide = part('slide'), palm = part('palm');
  if (hold < 0 || slide < 0 || palm < 0) return null;
  const at = new Map(figure.segments.map((s, i) => [s.segment_id, i])), hand = figure.segments[palm]._stykRig.spatial.parent;
  // A finger is the hand's own, whatever else has its name.
  const below = i => { for (let s = figure.segments[i], n = 0; s && n < 64; s = figure.segments[at.get(s._stykRig?.spatial?.parent)], n++) if (s._stykRig?.spatial?.parent === hand) return true; return false; };
  const joints = (figure.segments[hold]._stykGrip.fingers ?? []).flatMap(({joint, angle}) => {
    const i = figure.segments.findIndex((s, k) => s.name === joint && s._stykRig?.spatial?.origin && below(k)), rig = figure.segments[i]?._stykRig.spatial;
    return i < 0 ? [] : [{index: i, id: figure.segments[i].segment_id, parent: at.get(rig.parent), turn: at.get(rig.turn), pitch: at.get(rig.pitch), angle}];
  });
  return {index, id: place.segment_id, group: place._stykPoseChoice?.group, label: place._stykPoseChoice?.label, hand, hold, slide, palm, axis: figure.segments[hold]._stykGrip.axis, joints};
}

/** Each joint's pose when the hand is closed by `share` (0 open, 1 on the handle): `[[id, bend, turn, pitch], …]`. */
const closedBy = (grip, share) => grip.joints.map(j => {
  const p = quaternionPose(spatialAxisQuaternion(grip.axis, j.angle * share), REST);
  return [j.id, p.bend, p.turn, p.pitch];
});

/** A joint's own pose, as `getSpatialPose` reads it. */
function poseOf(figure, object, rotation, j) {
  const sign = object.image_text_flags ? -1 : 1, seen = i => i === undefined ? 0 : (Number(object.angles[i]) - rotation) * sign - figure.segments[i].angle_rad;
  return {bend: seen(j.index) - seen(j.parent), turn: seen(j.turn), pitch: seen(j.pitch)};
}

/** How far the hand is closed on the prop (0 to 1), from the joints that turn most, or null when it has no fingers; and
 * whether every joint stands just so (`exact`), not posed by hand. */
function closure(figure, object, grip) {
  const main = [...grip.joints].filter(j => Math.abs(j.angle) > .1).sort((a, b) => Math.abs(b.angle) - Math.abs(a.angle)).slice(0, 5);
  if (!main.length) return null;
  const rotation = animationRotation(figure, object), shares = main.map(j => {
    const p = poseOf(figure, object, rotation, j), q = spatialQuaternion(p.bend, p.turn, p.pitch);
    return wrap(2 * Math.atan2(q[0] * grip.axis[0] + q[1] * grip.axis[1] + q[2] * grip.axis[2], q[3])) / j.angle;
  }).sort((a, b) => a - b), share = Math.max(0, Math.min(1, shares[shares.length >> 1]));
  const exact = closedBy(grip, share).every(([, bend, turn, pitch], i) => { const p = poseOf(figure, object, rotation, grip.joints[i]); return [p.bend - bend, p.turn - turn, p.pitch - pitch].every(d => Math.abs(wrap(d)) < 1e-4); });
  return {share, exact};
}

const travel = (figure, object, i) => { const {min, max} = figure.segments[i]._stykRig.spatial.motion; return {value: Math.max(min, Math.min(max, lengthOf(figure, object, i) - figure.segments[i].length)), min, max}; };

/** The props the selected figure's hands hold in this frame: `[{id, group, label, hold, slide, palm, close}]`. `slide` and
 * `palm` are `{value, min, max}` in shares of the hand's width, `close` 0 to 1, or null for a hand without fingers. */
export function heldProps(editor) {
  const {figure, object} = editor;
  if (!figure || !object) return [];
  return figure.segments.flatMap((s, index) => {
    if (!s._stykAttachment || !s._stykPoseChoice || !shows(figure, object, index)) return [];
    const grip = gripOf(figure, index);
    if (!grip) return [];
    const width = figure.segments[grip.hold]._stykGrip.width, hands = ({value, min, max}) => ({value: value / width, min: min / width, max: max / width});
    return [{id: grip.id, group: grip.group, label: grip.label, hold: grip.hold, slide: hands(travel(figure, object, grip.slide)), palm: hands(travel(figure, object, grip.palm)), close: closure(figure, object, grip)?.share ?? null}];
  });
}

/** Sets `what` ('slide', 'palm' or 'close') of the held prop whose place is segment `id`, as heldProps gives it. */
export function setHeldProp(editor, id, what, value) {
  const {figure} = editor, index = figure?.segments.findIndex(s => s.segment_id === id) ?? -1, grip = index < 0 ? null : gripOf(figure, index);
  if (!grip || !Number.isFinite(value)) return false;
  if (what === 'close') return editor.setGrip({joints: closedBy(grip, Math.max(0, Math.min(1, value)))});
  const slide = figure.segments[what === 'palm' ? grip.palm : grip.slide], width = figure.segments[grip.hold]._stykGrip.width;
  return editor.setGrip({slides: [[slide.segment_id, value * width]]});
}

/** The hands to open and to close as the prop of set `group` goes to the place whose segment is `id` (0: none), for
 * `setPropPlace`'s `fingers`: the hand that held it opens, unless it holds another, or its fingers were posed since; the
 * hand that takes it closes, unless its fingers are posed. */
export function handsFor(editor, group, id) {
  const {figure, object} = editor;
  if (!figure || !object) return [];
  const grips = figure.segments.flatMap((s, i) => s._stykAttachment && s._stykPoseChoice ? [gripOf(figure, i)] : []).filter(g => g?.joints.length);
  const held = grips.filter(g => shows(figure, object, g.index)), taking = grips.find(g => g.group === group && g.id === id), out = [];
  for (const grip of held.filter(g => g.group === group && g.id !== id)) {
    const now = closure(figure, object, grip);
    if (now?.exact && now.share > 0 && !held.some(g => g !== grip && g.hand === grip.hand)) out.push({from: closedBy(grip, now.share), to: closedBy(grip, 0)});
  }
  if (taking && !held.includes(taking)) out.push({from: closedBy(taking, 0), to: closedBy(taking, 1)});
  return out;
}
