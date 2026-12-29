/** 3D Nowdz attachments (docs/BLENDER-LITE.md, "Attachments"): props such as a
 * sword and its sheath, modelled in a top-level folder named Attachments or
 * Accessories. Each part or folder directly inside it is one prop. A bone named
 * Handle marks where a hand holds the prop (its head is the grip, its direction
 * the way the prop points out of the hand); a bone named Mouth marks where
 * another prop slots in (a sheath's opening).
 *
 * On the stage every prop stays part of its character, so it hides behind and in
 * front of the body correctly, with the character's shading and textures. It gets
 * one choice per place it can be (rig-pose-choices.mjs): where it was modelled
 * ("In Sheath", "On Hips"), and snapped into each hand. Each place rides its own
 * hidden bone, posed like any bone to turn the prop in the hand. In a hand it can also be slid along its handle and off
 * the palm, and a hand with fingers closes on it (grip.mjs, docs/BLENDER-LITE.md "Holding a prop").
 *
 * Pure: reads the model and its evaluated parts, changes nothing. */
import {segmentDistance, sideOf} from './armature.mjs';
import {partsIn} from './layers.mjs';
import {compose, rotationAxis, translation, transformPoint} from './matrix.mjs';
import {handFit, gripFit, handleRadius} from './grip.mjs';

const NAME = /^\s*(attachments?|accessor(y|ies))\s*$/i;
/** Whether a folder's name makes it the attachments folder (only at the top of Layers). */
export const isAttachmentsName = name => NAME.test(String(name ?? ''));
/** Handle, Handle.001, Handle 2, handle_l… but not Handlebar. */
export const isHandleName = name => /^handle(?![a-z])/i.test(String(name ?? ''));
export const isMouthName = name => /^mouth(?![a-z])/i.test(String(name ?? ''));

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = a => Math.hypot(a[0], a[1], a[2]);
const unit = a => { const l = len(a); return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : null; };
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** The attachments folder: the first top-level folder named Attachments or Accessories. */
export function attachmentsFolder(model) {
  return (model.folders ?? []).find(f => !f.parent && isAttachmentsName(f.name)) ?? null;
}

/** Whether a bone could belong to a prop (a Handle or Mouth that isn't a face bone). */
const propBoneName = bone => !bone.face && (isHandleName(bone.name) || isMouthName(bone.name));

/**
 * The model's props, in Layers order: [{key, name, parts, box: {lo, hi, centre, size},
 * handle, mouth}] where `handle` and `mouth` are bones or null. `evaluated` is
 * evaluateModel's list ({part, mesh}); a prop with nothing visible is left out.
 * A Handle or Mouth bone belongs to the prop it was dragged onto in Bones (one of
 * whose bones it hangs from), else to the prop it lies in: a Handle to the prop that
 * surrounds it most closely, a Mouth to the outer of the props passing through it
 * (the sheath, not the sword sheathed in it). Each prop has at most one of each.
 */
export function attachmentsOf(model, evaluated) {
  const folder = attachmentsFolder(model);
  if (!folder) return [];
  const meshOf = new Map(evaluated.map(e => [e.part, e.mesh]));
  const items = [...model.parts.filter(p => p.folder === folder.id).map(p => ({key: `p${p.id}`, name: p.name, parts: [p]})),
    ...(model.folders ?? []).filter(f => f.parent === folder.id).map(f => ({key: `f${f.id}`, name: f.name, parts: partsIn(model, f.id)}))];
  const props = [];
  for (const item of items) {
    const points = item.parts.flatMap(p => meshOf.get(p)?.verts ?? []);
    if (!points.length) continue;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const q of points) for (let k = 0; k < 3; k++) { if (q[k] < lo[k]) lo[k] = q[k]; if (q[k] > hi[k]) hi[k] = q[k]; }
    props.push({...item, name: String(item.name || 'Prop'), points, box: {lo, hi, centre: lerp(lo, hi, .5), size: Math.max(1e-3, len(sub(hi, lo)))}, handle: null, mouth: null});
  }
  assignBones(model, props);
  for (const prop of props) delete prop.points;
  return props;
}

/** How closely a prop surrounds a bone: the mean distance from points along it to the prop's nearest point. */
function surrounding(prop, bone) {
  let sum = 0;
  for (const t of [0, .25, .5, .75, 1]) {
    const at = lerp(bone.head, bone.tail, t);
    let best = Infinity;
    for (const q of prop.points) { const d = len(sub(q, at)); if (d < best) best = d; }
    sum += best;
  }
  return sum / 5;
}
/** A Mouth's score (lower wins): the props whose points ring its opening, the outer one first. */
function mouthScore(prop, bone) {
  const axis = unit(sub(bone.tail, bone.head)) ?? [0, 1, 0], slab = Math.max(len(sub(bone.tail, bone.head)) * .5, prop.box.size * .03);
  let nearest = Infinity;
  for (const q of prop.points) nearest = Math.min(nearest, len(sub(q, bone.head)));
  const reach = nearest * 4 + prop.box.size * .02, rings = [];
  for (const q of prop.points) {
    const d = sub(q, bone.head), t = dot(d, axis);
    if (Math.abs(t) > slab) continue;
    const r = len(sub(d, [axis[0] * t, axis[1] * t, axis[2] * t]));
    if (r <= reach) rings.push(r);
  }
  return rings.length ? -rings.reduce((a, b) => a + b, 0) / rings.length : 1e6 + nearest;
}

function assignBones(model, props) {
  if (!props.length) return;
  const candidates = model.bones.filter(propBoneName), byId = new Map(model.bones.map(b => [b.id, b])), owner = new Map();
  const near = (prop, bone) => segmentDistance(prop.box.centre, bone.head, bone.tail) <= prop.box.size * .75 + .05
    || prop.points.some(q => len(sub(q, bone.head)) <= prop.box.size * .25 + .02);
  // The prop a bone hangs from (through a Handle or Mouth already assigned), else none.
  const inherited = bone => {
    let up = byId.get(bone.parent), guard = 0;
    while (up && guard++ < 256) { if (owner.has(up.id)) return owner.get(up.id); up = byId.get(up.parent); }
    return null;
  };
  for (const kind of ['handle', 'mouth']) {
    const bones = candidates.filter(b => (kind === 'handle' ? isHandleName : isMouthName)(b.name));
    const pairs = [];
    for (const bone of bones) for (const prop of props) if (near(prop, bone)) pairs.push({bone, prop, score: kind === 'handle' ? surrounding(prop, bone) : mouthScore(prop, bone)});
    pairs.sort((a, b) => a.score - b.score || a.bone.id - b.bone.id);
    for (const {bone, prop} of pairs) {
      if (owner.has(bone.id) || prop[kind]) continue;
      prop[kind] = bone; owner.set(bone.id, prop);
    }
  }
  // Dragged onto a prop's Handle or Mouth in Bones: it belongs to that prop, whatever lies nearest.
  for (let changed = true, guard = 0; changed && guard++ < 8;) {
    changed = false;
    for (const bone of candidates) {
      const from = inherited(bone), kind = isHandleName(bone.name) ? 'handle' : 'mouth';
      if (!from || owner.get(bone.id) === from || from[kind]) continue;
      const previous = owner.get(bone.id);
      if (previous) previous[kind] = null;
      from[kind] = bone; owner.set(bone.id, from); changed = true;
    }
  }
}

/** The ids of the bones that belong to props: they stay out of the character's skeleton. */
export const propBoneIds = props => new Set(props.flatMap(p => [p.handle?.id, p.mouth?.id].filter(Boolean)));

const LEGS = /thigh|up.?leg|upper.?leg|^leg|leg[._ ]|calf|shin|knee/i, HIPS = /hip|pelvis|root|spine|waist/i;
/** The body bone nearest a point; a prop by the hips rides the hips rather than a thigh. */
function nearestBone(bones, at) {
  const ranked = bones.map(b => ({b, d: segmentDistance(at, b.head, b.tail)})).sort((x, y) => x.d - y.d || x.b.id - y.b.id);
  const best = ranked[0];
  if (!best) return null;
  if (LEGS.test(best.b.name)) { const hips = ranked.find(r => HIPS.test(r.b.name) && !LEGS.test(r.b.name)); if (hips && hips.d <= best.d * 2 + .02) return hips.b; }
  return best.b;
}
const inside = (box, p, margin) => [0, 1, 2].every(k => p[k] >= box.lo[k] - margin && p[k] <= box.hi[k] + margin);

/** Which side a hand bone is on ('L', 'R' or ''). */
export function handSide(name) {
  const side = sideOf(name);
  if (side) return side;
  return /left/i.test(name) ? 'L' : /right/i.test(name) ? 'R' : /(^|[._ -])l$/i.test(name) ? 'L' : /(^|[._ -])r$/i.test(name) ? 'R' : '';
}
/** The body's hand bones: named hand or palm, not a finger. */
export function handBones(bones) {
  return bones.filter(b => !b.face && /hand(?!le)|palm/i.test(b.name) && !isHandleName(b.name) && !/finger|thumb|index|middle|ring|pinky|little|\d/i.test(b.name.replace(/\.\d+$/, '')));
}

/** The rotation taking unit direction `from` to unit direction `to` (the shortest turn). */
function turnBetween(from, to) {
  const c = Math.max(-1, Math.min(1, dot(from, to)));
  if (c > 1 - 1e-9) return null;
  let axis = unit(cross(from, to));
  if (!axis) axis = unit(cross(from, Math.abs(from[0]) < .9 ? [1, 0, 0] : [0, 1, 0]));
  return rotationAxis(axis, Math.acos(c));
}

/** How far a held prop slides: along its handle at most this many hand widths either way, and into and off the palm. */
const SLIDE = 3, PALM = [-.5, 1];
/** The slides of a prop (`points`, modelled about `start`'s pivot and direction) pointing along `out` in `hand` (`fit`:
 * handFit, or null): how far it goes along `out`, never past its own ends, and along the way out of the palm. */
function slidesOf(points, hand, fit, out, start) {
  const width = fit?.width ?? Math.max(.02, len(sub(hand.tail, hand.head))), axis = unit(sub(hand.tail, hand.head)) ?? [0, -1, 0];
  let palm = fit?.palm ?? unit(cross(axis, out)) ?? [1, 0, 0];
  palm = unit(sub(palm, out.map(v => v * dot(palm, out)))) ?? palm;
  const at = points.map(q => dot(sub(q, start.pivot), start.direction)), lo = at.reduce((a, b) => Math.min(a, b), 0), hi = at.reduce((a, b) => Math.max(a, b), 0), most = width * SLIDE;
  return {width, palm, slide: [Math.max(-most, -hi), Math.min(most, -lo)], off: PALM.map(v => v * width)};
}

/** Where a hand without fingers holds a prop: halfway along the hand bone, the prop pointing out the front of the fist. */
export function gripOf(hand) {
  const axis = unit(sub(hand.tail, hand.head)) ?? [0, -1, 0];
  const point = lerp(hand.head, hand.tail, .5);
  // The front (+Z) square to the hand; a hand pointing forward holds it pointing up.
  let out = unit(sub([0, 0, 1], axis.map(v => v * axis[2])));
  if (!out || Math.abs(axis[2]) > .95) out = unit(sub([0, 1, 0], axis.map(v => v * axis[1]))) ?? [0, 1, 0];
  return {point, out};
}

/**
 * Where each prop can be on the stage, for figure export: [{prop, places: [{key, label,
 * bone, matrix, pivot, direction, shown}]}]. `bone` is the body bone the place hangs
 * from, `matrix` moves the prop's model-space points there, `pivot` is the point it
 * turns about (its grip) and `direction` the way it points, both after `matrix`. The
 * first place is where it was modelled (shown at first); a prop with a Handle also
 * gets one place in each hand it wasn't modelled in.
 * `bones` are the character's bones (none of the props'), in skeleton order. A place in a hand has a `grip`: `{width,
 * palm, slide: [min, max], off: [min, max], turns}`, how far the prop slides along `direction` and off the palm (along
 * `palm`), and how far each finger bone turns about `direction` to close on it (`turns`, grip.mjs gripFit; none for a hand
 * without fingers, or a prop modelled in the hand). `evaluated` (evaluateModel's list) is what the hands' and
 * props' thickness is read from.
 */
export function attachmentPlaces(props, bones, evaluated = []) {
  const body = bones.filter(b => !b.face), hands = handBones(body), startOf = new Map();
  const propParts = new Set(props.flatMap(p => p.parts)), meshOf = new Map(evaluated.map(e => [e.part, e.mesh])), fits = new Map();
  const skin = evaluated.filter(e => !propParts.has(e.part)).map(e => e.mesh);
  const fitOf = hand => { if (!fits.has(hand)) fits.set(hand, handFit(hand, body, skin)); return fits.get(hand); };
  const dockedIn = prop => props.find(other => other !== prop && other.mouth && inside(prop.box, other.mouth.head, prop.box.size * .05)) ?? null;
  const start = (prop, seen = new Set()) => {
    if (startOf.has(prop)) return startOf.get(prop);
    seen.add(prop);
    const into = dockedIn(prop), at = prop.handle?.head ?? prop.box.centre;
    const found = into && !seen.has(into) ? {bone: start(into, seen).bone, into} : {bone: nearestBone(body, at), into: null};
    startOf.set(prop, found);
    return found;
  };
  const handLabel = hand => {
    const side = handSide(hand.name);
    return side === 'L' ? 'Left hand' : side === 'R' ? 'Right hand' : hand.name;
  };
  return props.map(prop => {
    const {bone, into} = start(prop), places = [];
    if (!bone) return {prop, places};
    const pivot = prop.handle?.head ?? prop.box.centre, direction = prop.handle ? unit(sub(prop.handle.tail, prop.handle.head)) ?? [0, 1, 0] : [0, 1, 0];
    const startLabel = into ? `In ${into.name}` : hands.includes(bone) ? handLabel(bone) : `On ${bone.name}`;
    const meshes = prop.parts.map(p => meshOf.get(p)).filter(Boolean), points = meshes.flatMap(m => m.verts), modelled = {pivot, direction};
    places.push({key: 'start', label: startLabel, bone: bone.id, matrix: null, pivot, direction, shown: true,
      ...(prop.handle && hands.includes(bone) ? {grip: {...slidesOf(points, bone, fitOf(bone), direction, modelled), turns: []}} : {})});
    if (prop.handle) for (const hand of hands) {
      if (hand === bone) continue;
      const fit = fitOf(hand), grip = fit ? gripFit(fit, handleRadius(meshes, pivot, direction, fit.width) ?? fit.width * .15) : gripOf(hand), turn = turnBetween(direction, grip.out);
      const matrix = compose(translation(grip.point), ...(turn ? [turn] : []), translation(pivot.map(v => -v)));
      const held = [...transformPoint(matrix, pivot)];
      places.push({key: `hand${hand.id}`, label: handLabel(hand), bone: hand.id, matrix, pivot: held, direction: grip.out, shown: false,
        grip: {...slidesOf(points, hand, fit, grip.out, modelled), turns: grip.turns ?? []}});
    }
    // Two hands on one side (a rig with spare hand bones): keep their labels apart.
    const seen = new Map();
    for (const place of places) { const n = (seen.get(place.label) ?? 0) + 1; seen.set(place.label, n); if (n > 1) place.label = `${place.label} ${n}`; }
    return {prop, places};
  });
}
