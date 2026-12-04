/** 3D Nowdz's face from layers (docs/FACE-RIG.md, "Face from layers"): the
 * tutorial way of rigging 2D eyes. The face part's texture is the face without
 * its eyes; every other piece is a texture of its own, painted on the same UV
 * layout (Save UV layout) in any art program and opened as a texture:
 *
 *   eyes:   the eye whites (both eyes in one picture), the iris (pupil and
 *           highlight painted on it), and eyelid states (Open, Half, Closed,
 *           and Wink.L / Wink.R for winks), each one picture of both eyes;
 *   mouth:  one picture per mouth shape (Rest, A, E, O…);
 *   extras: blush and sweat.
 *
 * The model keeps texture ids (`model.face` with `layers: true`), so a texture
 * is stored once and painting it again updates the face. `layerFeatures` turns
 * it into the face rig's features (face-rig.mjs) with `layer: true`: each eye
 * gets a box around its own side, so the two irises look on their own, and the
 * stage shows each box's part of the full-size pictures (styk-eval face.rs).
 *
 * Boxes come from what is painted (`paintedBox`, on the pictures' alpha), and
 * are measured again whenever a layer or its picture changes. */

export const EYE_BONE = /iris|pupil|sclera|eye ?ball|eye ?whites?/i;
/** A bone's side from its name (Blender's .L / .R, also _L, -L, " L"). */
export const sideOf = name => { const m = /[._\- ](L|R)$/i.exec(String(name ?? '').trim()); return m ? m[1].toUpperCase() : null; };
/** Whether a bone's name makes it an eye bone: Iris.L, Pupil.R, Sclera.L, Eyeball.R, EyeWhites.L… */
export const isEyeBoneName = name => EYE_BONE.test(String(name ?? '')) && sideOf(name) !== null;

export const LID_STATES = Object.freeze(['Open', 'Half', 'Closed', 'Wink.L', 'Wink.R']);
export const MOUTH_STATES = Object.freeze(['Rest', 'A', 'E', 'O', 'U', 'M', 'Smile', 'Frown']);
export const EXTRAS = Object.freeze(['blush', 'sweat']);
export const DEFAULT_REACH = Object.freeze([0.3, 0.3]);
export const STATE_LIMIT = 24;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const finite = (v, d) => Number.isFinite(v) ? v : d;
const name = (v, d) => String(v ?? '').trim().slice(0, 40) || d;

/** A box ([x, y, w, h], centre and size in UV units, v up) cleaned, or undefined. */
function readBox(box) {
  if (!Array.isArray(box) || box.length !== 4 || !box.every(Number.isFinite)) return undefined;
  const [x, y, w, h] = box;
  return w > 0 && h > 0 ? [clamp(x, -1, 2), clamp(y, -1, 2), clamp(w, .001, 2), clamp(h, .001, 2)] : undefined;
}

/** A stored layered face cleaned against the model's texture ids: a texture that is gone leaves its slot empty. Returns
 * null when it is not a layered face, or its face texture is gone. */
export function readLayerFace(face, ids) {
  if (!face || face.layers !== true || !Number.isInteger(face.texture) || !ids.has(face.texture)) return null;
  const tex = v => Number.isInteger(v) && ids.has(v) ? v : undefined;
  const states = (list, fallback) => (Array.isArray(list) ? list : []).slice(0, STATE_LIMIT).map((s, i) => {
    const out = {name: name(s?.name, fallback[i] ?? `State ${i + 1}`)}; const t = tex(s?.texture); if (t !== undefined) out.texture = t; return out;
  });
  const e = face.eyes ?? {}, eyes = {lids: states(e.lids, LID_STATES), reach: [0, 1].map(k => clamp(finite(e.reach?.[k], DEFAULT_REACH[k]), 0, 1)), boxes: {}};
  for (const k of ['whites', 'iris']) { const t = tex(e[k]); if (t !== undefined) eyes[k] = t; }
  for (const side of ['L', 'R']) { const b = readBox(e.boxes?.[side]); if (b) eyes.boxes[side] = b; }
  const bones = {}; for (const side of ['L', 'R']) if (Number.isInteger(e.bones?.[side]) && e.bones[side] > 0) bones[side] = e.bones[side];
  if (Object.keys(bones).length) eyes.bones = bones;
  if (e.pair === true) eyes.pair = true;
  const m = face.mouth ?? {}, mouth = {states: states(m.states, MOUTH_STATES)};
  const mb = readBox(m.box); if (mb) mouth.box = mb;
  const extras = [];
  for (const x of Array.isArray(face.extras) ? face.extras : []) {
    if (!EXTRAS.includes(x?.id) || extras.some(y => y.id === x.id)) continue;
    const out = {id: x.id}, t = tex(x.texture), b = readBox(x.box);
    if (t !== undefined) out.texture = t; if (b) out.box = b;
    extras.push(out);
  }
  const names = {};
  for (const k of ['eyeL', 'eyeR', 'mouth', ...EXTRAS]) if (typeof face.names?.[k] === 'string' && face.names[k].trim()) names[k] = face.names[k].trim().slice(0, 60);
  return {texture: face.texture, layers: true, eyes, mouth, extras, ...(Object.keys(names).length ? {names} : {})};
}

/** A new, empty layered face on texture `texture` (the face without its eyes). */
export const newLayerFace = (texture, names = {}) => ({texture, layers: true, eyes: {lids: [], reach: [...DEFAULT_REACH], boxes: {}}, mouth: {states: []}, extras: [], names});

/** Every texture a layered face uses, with how many times. */
export function layerTextureUses(face) {
  const out = [];
  if (!face?.layers) return out;
  out.push(face.eyes.whites, face.eyes.iris, ...face.eyes.lids.map(s => s.texture), ...face.mouth.states.map(s => s.texture), ...face.extras.map(x => x.texture));
  return out.filter(Number.isInteger);
}
/** Forget texture `id` wherever the face uses it (the states stay, empty). */
export function forgetLayerTexture(face, id) {
  if (!face?.layers) return;
  for (const k of ['whites', 'iris']) if (face.eyes[k] === id) delete face.eyes[k];
  for (const s of [...face.eyes.lids, ...face.mouth.states, ...face.extras]) if (s.texture === id) delete s.texture;
}

/** The texture of `textures` whose name best fits `wanted` (a state's name), or undefined: the same name first
 * (case, spaces, _ and - aside), then a name holding it as a word (with `hint` in it, when given, before any other). */
export function textureNamed(textures, wanted, hint = null, taken = new Set()) {
  const norm = s => String(s).toLowerCase().replace(/[\s_\-]+/g, '.').replace(/^\.+|\.+$/g, '');
  const want = norm(wanted), free = textures.filter(t => !taken.has(t.id));
  const exact = free.find(t => norm(t.name) === want); if (exact) return exact;
  const word = new RegExp(`(^|\\.)${want.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|\\.)`);
  const holding = free.filter(t => word.test(norm(t.name)));
  return (hint && holding.find(t => hint.test(t.name))) ?? holding[0];
}

/** Fill a layered face's empty slots from texture names: EyeWhites or Sclera, Iris or Pupil, each eyelid state (names
 * with "lid" or "eye" in them first), each mouth shape ("mouth" first), Blush and Sweat. Adds the standard eyelid and
 * mouth states when there are none yet; keeps every choice already made. Returns how many slots it filled. */
export function fillFromNames(face, textures) {
  let filled = 0;
  const taken = new Set(layerTextureUses(face));
  const pick = (names, hint) => { for (const n of names) { const t = textureNamed(textures, n, hint, taken); if (t) { taken.add(t.id); filled++; return t.id; } } return undefined; };
  const e = face.eyes;
  if (e.whites === undefined) { const t = pick(['EyeWhites', 'Eye whites', 'EyeWhite', 'Eye white', 'Whites', 'White', 'Sclera', 'Scleras', 'Eyeball', 'Eyeballs']); if (t !== undefined) e.whites = t; }
  if (e.iris === undefined) { const t = pick(['Iris', 'Irises', 'Irides', 'Pupil', 'Pupils', 'Eye iris', 'Eye pupil']); if (t !== undefined) e.iris = t; }
  if (!e.lids.length) e.lids = LID_STATES.map(n => ({name: n}));
  for (const s of e.lids) if (s.texture === undefined) { const t = pick([s.name], /lid|eye/i); if (t !== undefined) s.texture = t; }
  // Winks no picture was found for are left out of a new list.
  e.lids = e.lids.filter(s => s.texture !== undefined || !/^wink/i.test(s.name));
  if (!face.mouth.states.length) face.mouth.states = MOUTH_STATES.map(n => ({name: n}));
  for (const s of face.mouth.states) if (s.texture === undefined) { const t = pick([s.name], /mouth|lip/i); if (t !== undefined) s.texture = t; }
  for (const id of EXTRAS) {
    let x = face.extras.find(y => y.id === id);
    if (x?.texture !== undefined) continue;
    const t = pick([id]); if (t === undefined) continue;
    if (!x) face.extras.push(x = {id});
    x.texture = t;
  }
  return filled;
}

/** The box ([x, y, w, h], v up) around what is painted (alpha over `threshold` of 255) in `alpha`, a picture's alpha
 * channel `width` × `height` (top row first), within the texture's u range `[u0, u1]`; undefined when nothing is. A
 * pixel of margin on each side keeps soft edges. */
export function paintedBox(alpha, width, height, [u0, u1] = [0, 1], threshold = 8) {
  const x0 = Math.max(0, Math.floor(u0 * width)), x1 = Math.min(width, Math.ceil(u1 * width));
  let left = Infinity, right = -1, top = Infinity, bottom = -1;
  for (let y = 0; y < height; y++) for (let x = x0; x < x1; x++) if (alpha[y * width + x] > threshold) {
    if (x < left) left = x; if (x > right) right = x; if (y < top) top = y; if (y > bottom) bottom = y;
  }
  if (right < 0) return undefined;
  left = Math.max(x0, left - 1); right = Math.min(x1 - 1, right + 1); top = Math.max(0, top - 1); bottom = Math.min(height - 1, bottom + 1);
  const ua = left / width, ub = (right + 1) / width, va = 1 - (bottom + 1) / height, vb = 1 - top / height;
  return [(ua + ub) / 2, (va + vb) / 2, ub - ua, vb - va];
}
/** The box around two boxes (either may be missing). */
export function unionBox(a, b) {
  if (!a) return b; if (!b) return a;
  const lo = [Math.min(a[0] - a[2] / 2, b[0] - b[2] / 2), Math.min(a[1] - a[3] / 2, b[1] - b[3] / 2)];
  const hi = [Math.max(a[0] + a[2] / 2, b[0] + b[2] / 2), Math.max(a[1] + a[3] / 2, b[1] + b[3] / 2)];
  return [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, hi[0] - lo[0], hi[1] - lo[1]];
}

/** Measure a layered face's boxes again. `alphaOf(id)` gives a texture's alpha ({alpha, width, height}, possibly
 * smaller than the texture) or null; `middle` is where the model's middle is across the face texture and `leftHigh`
 * whether the character's left (.L) is on its high side. Each eye's box is around the whites and every eyelid state on
 * its side; the mouth's around every mouth shape; each extra's around its picture. */
export function measureLayerFace(face, alphaOf, {middle = .5, leftHigh = true} = {}) {
  const box = (id, range) => { const a = Number.isInteger(id) ? alphaOf(id) : null; return a ? paintedBox(a.alpha, a.width, a.height, range) : undefined; };
  const sides = {L: leftHigh ? [middle, 1] : [0, middle], R: leftHigh ? [0, middle] : [middle, 1]};
  face.eyes.boxes = {};
  for (const side of ['L', 'R']) {
    const b = [face.eyes.whites, ...face.eyes.lids.map(s => s.texture)].reduce((acc, id) => unionBox(acc, box(id, sides[side])), undefined);
    if (b) face.eyes.boxes[side] = b;
  }
  const mouth = face.mouth.states.reduce((acc, s) => unionBox(acc, box(s.texture)), undefined);
  if (mouth) face.mouth.box = mouth; else delete face.mouth.box;
  for (const x of face.extras) { const b = box(x.texture); if (b) x.box = b; else delete x.box; }
  return face;
}

/** The bone that moves an eye's iris (its side's eye bone, or the paired one), or undefined. Paired eyes follow the left
 * eye's bone, or the right's when only it is rigged. */
export function eyeDriver(face, side) {
  const bones = face.eyes.bones ?? {};
  return face.eyes.pair ? bones.L ?? bones.R : bones[side];
}

/** The face rig's features for a layered face (face-rig.mjs `readFace` reads them), with each texture id turned into
 * its picture by `srcOf(id)`. `names` names the features ({eyeL, eyeR, mouth, blush, sweat}). An eye needs its box
 * (something painted on its side); the iris slides inside the whites by `reach` (fractions of the box). `controlOf(bone
 * id)` gives the joints of an eye's control bone ({bone, parent}, joint ids) for the figure, or null. */
export function layerFeatures(face, srcOf, names = face.names ?? {}, controlOf = null) {
  const src = id => Number.isInteger(id) ? srcOf(id) : undefined;
  const features = [], at = ([x, y, w, h]) => ({x, y, w, h, angle: 0, layer: true});
  const whites = src(face.eyes.whites), iris = src(face.eyes.iris);
  const lids = face.eyes.lids.length ? face.eyes.lids : [{name: LID_STATES[0]}];
  for (const side of ['L', 'R']) {
    const b = face.eyes.boxes[side]; if (!b) continue;
    const id = `eye${side}`;
    features.push({id, kind: 'eye', name: names[id] ?? id, ...at(b),
      states: lids.map(s => ({name: s.name, ...(whites ? {under: whites} : {}), ...(src(s.texture) ? {over: src(s.texture)} : {})})),
      pupil: {...(iris ? {src: iris} : {}), size: 1, range: [...face.eyes.reach]}});
    const driver = eyeDriver(face, side), control = driver !== undefined && controlOf ? controlOf(driver) : null;
    if (control) features[features.length - 1].control = control;
  }
  if (face.mouth.box && face.mouth.states.length) features.push({id: 'mouth', kind: 'mouth', name: names.mouth ?? 'mouth', ...at(face.mouth.box),
    states: face.mouth.states.map(s => ({name: s.name, ...(src(s.texture) ? {over: src(s.texture)} : {})}))});
  for (const x of face.extras) if (x.box && src(x.texture)) features.push({id: x.id, kind: 'extra', name: names[x.id] ?? x.id, ...at(x.box), states: [{name: names[x.id] ?? x.id, over: src(x.texture)}]});
  return {texture: face.texture, features};
}
