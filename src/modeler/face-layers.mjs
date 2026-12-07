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
 * are measured again whenever a layer or its picture changes.
 *
 * Brows: one picture of both, and optional shapes (Angry, Sad…). Each side's
 * brow raises, tilts and bends on the stage: a bone named Brow.L moves the whole
 * brow (turn it to tilt, stretch it to raise), and BrowIn.L, BrowMid.L and
 * BrowOut.L bend it at its inner end, middle and outer end, found on the
 * painted brow (`browPoints`); Place brow bones puts them there.
 *
 * The iris can also be the tutorial's single pupil: one iris on its own
 * picture. Measuring tells the two apart (`irisStamp`: most of its paint lies
 * outside the whites), and a single pupil is drawn, trimmed to what is painted,
 * at the middle of each eye's whites, `irisSize` of their width. */

export const EYE_BONE = /iris|pupil|sclera|eye ?ball|eye ?whites?/i;
/** A bone's side from its name (Blender's .L / .R, also _L, -L, " L"). */
export const sideOf = name => { const m = /[._\- ](L|R)$/i.exec(String(name ?? '').trim()); return m ? m[1].toUpperCase() : null; };
/** Whether a bone's name makes it an eye bone: Iris.L, Pupil.R, Sclera.L, Eyeball.R, EyeWhites.L… */
export const isEyeBoneName = name => EYE_BONE.test(String(name ?? '')) && sideOf(name) !== null;
/** Whether a bone's name makes it a brow bone (Brow.L, Eyebrow.R, BrowIn.L…). */
export const isBrowBoneName = name => /brow/i.test(String(name ?? '')) && sideOf(name) !== null;
/** A brow bone's part from its name: the whole brow (`main`), or its inner end, middle or outer end (BrowIn.L,
 * Brow_Middle.R, BrowOuter.L…). */
export function browRole(name) {
  const stem = String(name ?? '').trim().replace(/[._\- ](L|R)$/i, '').toLowerCase();
  if (/(in|inner)$/.test(stem) && !/brow$/.test(stem)) return 'in';
  if (/(mid|middle)$/.test(stem)) return 'mid';
  if (/(out|outer)$/.test(stem)) return 'out';
  return 'main';
}

export const LID_STATES = Object.freeze(['Open', 'Half', 'Closed', 'Wink.L', 'Wink.R']);
export const MOUTH_STATES = Object.freeze(['Rest', 'A', 'E', 'O', 'U', 'M', 'Smile', 'Frown']);
export const EXTRAS = Object.freeze(['blush', 'sweat']);
export const BROW_SHAPES = Object.freeze(['Angry', 'Sad', 'Surprised', 'Worried']);
export const BROW_ROLES = Object.freeze(['main', 'in', 'mid', 'out']);
export const DEFAULT_REACH = Object.freeze([0.3, 0.3]);
export const DEFAULT_IRIS_SIZE = 0.5;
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
  eyes.irisSize = clamp(finite(e.irisSize, DEFAULT_IRIS_SIZE), .05, 1.5);
  // Measured: each eye's whites, and a single pupil's painted part ([x0, y0, x1, y1] of its picture, top down) and shape.
  const whites = {}; for (const side of ['L', 'R']) { const b = readBox(e.whiteBoxes?.[side]); if (b) whites[side] = b; }
  if (Object.keys(whites).length) eyes.whiteBoxes = whites;
  const crop = e.irisCrop;
  if (e.irisStamp === true && Array.isArray(crop) && crop.length === 4 && crop.every(Number.isFinite) && crop[2] > crop[0] && crop[3] > crop[1] && Number.isFinite(e.irisAspect) && e.irisAspect > 0) {
    eyes.irisStamp = true; eyes.irisCrop = crop.map(v => clamp(v, 0, 1)); eyes.irisAspect = clamp(e.irisAspect, .01, 100);
  }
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
  const b = face.brows ?? {}, brows = {states: states(b.states, ['Normal', ...BROW_SHAPES]), boxes: {}, points: {}};
  for (const side of ['L', 'R']) {
    const box = readBox(b.boxes?.[side]); if (box) brows.boxes[side] = box;
    const pts = b.points?.[side];
    if (Array.isArray(pts) && pts.length === 3 && pts.every(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite))) brows.points[side] = pts.map(p => p.map(v => clamp(v, -1, 2)));
    const roles = b.bones?.[side], kept = {};
    for (const role of BROW_ROLES) if (Number.isInteger(roles?.[role]) && roles[role] > 0) kept[role] = roles[role];
    if (Object.keys(kept).length) (brows.bones ??= {})[side] = kept;
  }
  if (b.pair === true) brows.pair = true;
  const names = {};
  for (const k of ['eyeL', 'eyeR', 'browL', 'browR', 'mouth', ...EXTRAS]) if (typeof face.names?.[k] === 'string' && face.names[k].trim()) names[k] = face.names[k].trim().slice(0, 60);
  return {texture: face.texture, layers: true, eyes, brows, mouth, extras, ...(Object.keys(names).length ? {names} : {})};
}

/** A new, empty layered face on texture `texture` (the face without its eyes). */
export const newLayerFace = (texture, names = {}) => ({texture, layers: true, eyes: {lids: [], reach: [...DEFAULT_REACH], irisSize: DEFAULT_IRIS_SIZE, boxes: {}}, brows: {states: [], boxes: {}, points: {}}, mouth: {states: []}, extras: [], names});

/** Every texture a layered face uses, with how many times. */
export function layerTextureUses(face) {
  const out = [];
  if (!face?.layers) return out;
  out.push(face.eyes.whites, face.eyes.iris, ...face.eyes.lids.map(s => s.texture), ...(face.brows?.states ?? []).map(s => s.texture), ...face.mouth.states.map(s => s.texture), ...face.extras.map(x => x.texture));
  return out.filter(Number.isInteger);
}
/** Forget texture `id` wherever the face uses it (the states stay, empty). */
export function forgetLayerTexture(face, id) {
  if (!face?.layers) return;
  for (const k of ['whites', 'iris']) if (face.eyes[k] === id) delete face.eyes[k];
  for (const s of [...face.eyes.lids, ...(face.brows?.states ?? []), ...face.mouth.states, ...face.extras]) if (s.texture === id) delete s.texture;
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
  // Brows: Normal from a picture named Brows (or Eyebrows); a shape (Angry, Sad…) only from a brow picture named so.
  face.brows ??= {states: [], boxes: {}, points: {}};
  if (!face.brows.states.length) face.brows.states = [{name: 'Normal'}];
  const normal = face.brows.states[0];
  if (normal.texture === undefined) { const t = pick(['Brows', 'Brow', 'Eyebrows', 'Eyebrow', 'Brows Normal', 'Normal brows']); if (t !== undefined) normal.texture = t; }
  for (const shape of BROW_SHAPES) {
    if (face.brows.states.some(s => s.name.toLowerCase() === shape.toLowerCase() && s.texture !== undefined)) continue;
    const t = textureNamed(textures.filter(x => /brow/i.test(x.name)), shape, null, taken);
    if (!t) continue;
    taken.add(t.id); filled++;
    const s = face.brows.states.find(x => x.name.toLowerCase() === shape.toLowerCase());
    if (s) s.texture = t.id; else if (face.brows.states.length < STATE_LIMIT) face.brows.states.push({name: shape, texture: t.id});
  }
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
/** How much of what is painted in `alpha` lies inside any of `boxes` (0..1; 0 when nothing is painted). */
export function paintedShare(alpha, width, height, boxes, threshold = 8) {
  const rects = boxes.filter(Boolean).map(([x, y, w, h]) => [(x - w / 2) * width, (1 - y - h / 2) * height, (x + w / 2) * width, (1 - y + h / 2) * height]);
  let all = 0, inside = 0;
  for (let py = 0; py < height; py++) for (let px = 0; px < width; px++) if (alpha[py * width + px] > threshold) {
    all++;
    const cx = px + .5, cy = py + .5;
    if (rects.some(([x0, y0, x1, y1]) => cx >= x0 && cx <= x1 && cy >= y0 && cy <= y1)) inside++;
  }
  return all ? inside / all : 0;
}
/** A painted brow's inner end, middle and outer end (texture points, v up) within the u range `[u0, u1]`: down the brow's
 * centre line (in each column, halfway between its painted top and bottom), the end nearest `middle` (the model's
 * middle, so the nose side), the end farthest from it, and the point halfway along the line. Columns with much less
 * paint than the brow's thickest are specks and left out. Null when nothing is painted there. */
export function browPoints(alpha, width, height, [u0, u1], middle = .5, threshold = 8) {
  const x0 = Math.max(0, Math.floor(u0 * width)), x1 = Math.min(width, Math.ceil(u1 * width)), columns = [];
  for (let x = x0; x < x1; x++) {
    let top = -1, bottom = -1, count = 0;
    for (let y = 0; y < height; y++) if (alpha[y * width + x] > threshold) { if (top < 0) top = y; bottom = y; count++; }
    if (count) columns.push({x, centre: (top + bottom) / 2, count});
  }
  if (!columns.length) return null;
  // A speck: a column with much less paint than the brow's thickest (a brow's tapered tips stay, as thin as a fifth of it).
  const thickest = Math.max(...columns.map(c => c.count)), line = columns.filter(c => c.count >= (thickest >= 4 ? Math.max(2, thickest * .2) : 1));
  const at = c => [(c.x + .5) / width, 1 - (c.centre + .5) / height];
  const points = line.map(at);
  const nearFirst = Math.abs(points[0][0] - middle) <= Math.abs(points[points.length - 1][0] - middle);
  if (!nearFirst) points.reverse();
  // Halfway along the line, measured along it (in pixels, so an arch's middle is on the arch).
  const length = [0];
  for (let i = 1; i < points.length; i++) length.push(length[i - 1] + Math.hypot((points[i][0] - points[i - 1][0]) * width, (points[i][1] - points[i - 1][1]) * height));
  const half = length[length.length - 1] / 2;
  let k = length.findIndex(l => l >= half); if (k < 0) k = points.length - 1;
  const mid = k === 0 ? points[0] : (() => { const r = (half - length[k - 1]) / ((length[k] - length[k - 1]) || 1); return [0, 1].map(j => points[k - 1][j] + (points[k][j] - points[k - 1][j]) * r); })();
  return [points[0], mid, points[points.length - 1]];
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
  const whites = {};
  for (const side of ['L', 'R']) {
    const w = box(face.eyes.whites, sides[side]); if (w) whites[side] = w;
    const b = [face.eyes.whites, ...face.eyes.lids.map(s => s.texture)].reduce((acc, id) => unionBox(acc, box(id, sides[side])), undefined);
    if (b) face.eyes.boxes[side] = b;
  }
  if (Object.keys(whites).length) face.eyes.whiteBoxes = whites; else delete face.eyes.whiteBoxes;
  // A single pupil (the tutorial's) rather than irises painted in place: most of its paint is outside the whites.
  delete face.eyes.irisStamp; delete face.eyes.irisCrop; delete face.eyes.irisAspect;
  const iris = Number.isInteger(face.eyes.iris) ? alphaOf(face.eyes.iris) : null, painted = iris && paintedBox(iris.alpha, iris.width, iris.height);
  if (painted && paintedShare(iris.alpha, iris.width, iris.height, [whites.L, whites.R]) < .5) {
    const [x, y, w, h] = painted;
    face.eyes.irisStamp = true;
    face.eyes.irisCrop = [x - w / 2, 1 - y - h / 2, x + w / 2, 1 - y + h / 2];
    face.eyes.irisAspect = (w * iris.width) / (h * iris.height);
  }
  // Brows: each side's box around every shape there, and its three points on the first (Normal) picture.
  face.brows ??= {states: [], boxes: {}, points: {}};
  face.brows.boxes = {}; face.brows.points = {};
  const normal = Number.isInteger(face.brows.states[0]?.texture) ? alphaOf(face.brows.states[0].texture) : null;
  for (const side of ['L', 'R']) {
    const b = face.brows.states.reduce((acc, s) => unionBox(acc, box(s.texture, sides[side])), undefined);
    if (b) face.brows.boxes[side] = b;
    const points = normal && browPoints(normal.alpha, normal.width, normal.height, sides[side], middle);
    if (points) face.brows.points[side] = points;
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
  // A single pupil: at the middle of the eye's whites (or its box), `irisSize` of the whites' width as a share of the box's.
  const stampOf = (side, b) => {
    if (!face.eyes.irisStamp) return {size: 1};
    const w = face.eyes.whiteBoxes?.[side] ?? b;
    return {size: clamp(face.eyes.irisSize * w[2] / b[2], .05, 1.5), at: [w[0], w[1]], crop: [...face.eyes.irisCrop], aspect: face.eyes.irisAspect};
  };
  const lids = face.eyes.lids.length ? face.eyes.lids : [{name: LID_STATES[0]}];
  for (const side of ['L', 'R']) {
    const b = face.eyes.boxes[side]; if (!b) continue;
    const id = `eye${side}`;
    features.push({id, kind: 'eye', name: names[id] ?? id, ...at(b),
      states: lids.map(s => ({name: s.name, ...(whites ? {under: whites} : {}), ...(src(s.texture) ? {over: src(s.texture)} : {})})),
      pupil: {...(iris ? {src: iris} : {}), ...stampOf(side, b), range: [...face.eyes.reach]}});
    const driver = eyeDriver(face, side), control = driver !== undefined && controlOf ? controlOf(driver) : null;
    if (control) features[features.length - 1].control = control;
    // Paired eyes (the eye rig's pair): the right is linked with the left, so Both sides together sets them as one.
    if (face.eyes.pair && side === 'R' && face.eyes.boxes.L) features[features.length - 1].link = 'eyeL';
  }
  // Brows: each side's brow, raised, tilted and bent by its bones (paired: the right follows the left's, mirrored).
  const brows = face.brows ?? {states: [], boxes: {}, points: {}};
  for (const side of ['L', 'R']) {
    const b = brows.boxes?.[side]; if (!b || !brows.states.length) continue;
    const id = `brow${side}`, driver = brows.pair && side === 'R' && brows.bones?.L ? 'L' : side, roles = brows.bones?.[driver] ?? {};
    const feature = {id, kind: 'brow', name: names[id] ?? id, ...at(b), states: brows.states.map(s => ({name: s.name, ...(src(s.texture) ? {over: src(s.texture)} : {})}))};
    const control = roles.main !== undefined && controlOf ? controlOf(roles.main) : null;
    if (control) feature.control = control;
    const points = brows.points?.[side];
    const bend = points ? ['in', 'mid', 'out'].map((role, k) => {
      const joints = roles[role] !== undefined && controlOf ? controlOf(roles[role]) : null;
      return joints ? {at: clamp((points[k][0] - (b[0] - b[2] / 2)) / b[2], 0, 1), ...joints} : null;
    }).filter(Boolean) : [];
    if (bend.length) feature.bend = bend;
    if (driver !== side && (control || bend.length)) feature.pairMirror = true;
    // Paired brows (the brow rig's pair): the right is linked with the left, so Both sides together sets them as one.
    if (brows.pair && side === 'R' && brows.boxes?.L) feature.link = 'browL';
    features.push(feature);
  }
  if (face.mouth.box && face.mouth.states.length) features.push({id: 'mouth', kind: 'mouth', name: names.mouth ?? 'mouth', ...at(face.mouth.box),
    states: face.mouth.states.map(s => ({name: s.name, ...(src(s.texture) ? {over: src(s.texture)} : {})}))});
  for (const x of face.extras) if (x.box && src(x.texture)) features.push({id: x.id, kind: 'extra', name: names[x.id] ?? x.id, ...at(x.box), states: [{name: names[x.id] ?? x.id, over: src(x.texture)}]});
  return {texture: face.texture, features};
}
