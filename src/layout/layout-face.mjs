/**
 * A 3D figure's 2D face in Layout view (StykNowdz; docs/LAYOUT-VIEW.md, "3D figures in 3D"): its eyes, brows and mouth as the
 * pose has them, laid on the texture its head shows, as the stage lays them over its faces (styk_eval::face::decals).
 * The engine says what is drawn and where; the pictures are the figure's own (`_styk.spatialMesh.face`, docs/FACE-RIG.md).
 */
import {readFace} from '../face-rig.mjs';

/** The numbers the engine sends for each drawing (styk_eval::layout PosedMesh::packed). */
export const FACE_NUMBERS = 21;
/** The most pixels a face's texture is made with, on its longer side. */
const MOST = 2048;

/** The drawings at the end of a packed pose (`data` from `at`): `[{picture, mask, opacity, box, part, maskPart}]`, `picture`
 * and `mask` (or null) as `[feature, part, state]`. None when nothing follows, null when it is not whole. */
export function readFaceDrawings(data, at) {
  if (data.length === at) return [];
  const count = data[at];
  if (!Number.isInteger(count) || count < 0 || data.length !== at + 1 + count * FACE_NUMBERS) return null;
  return Array.from({length: count}, (_, i) => {
    const d = [...data.subarray(at + 1 + i * FACE_NUMBERS, at + 1 + (i + 1) * FACE_NUMBERS)];
    return {picture: d.slice(0, 3), mask: d[3] < 0 ? null : d.slice(3, 6), opacity: d[6], box: d.slice(7, 13), part: d.slice(13, 17), maskPart: d.slice(17, 21)};
  });
}

/** A mesh's face as Layout view draws it: `{texture, source}`, the texture it is drawn on (an index of the mesh's textures)
 * and the picture `[feature, part, state]` names (`part` 0 a state's `under`, 1 its `over`, 2 the pupil), or null. */
export function faceDefinition(mesh) {
  const face = readFace(mesh?.face);
  return face && {texture: face.texture, source: ([feature, part, state]) => {
    const f = face.features[feature];
    return (part === 2 ? f?.pupil?.src : f?.states[state]?.[part ? 'over' : 'under']) ?? null;
  }};
}

/** Draws picture `img` in the box a drawing lies in, the part of it `[A, B, C, D]` says (across `s·A + B`, down `t·C + D`). */
function place(ctx, img, [a, b, c, d]) { if (a && c) ctx.drawImage(img, -b / a, -d / c, 1 / a, 1 / c); }

/** What takes a drawing's box (0 to 1 across and down) onto a texture `w` × `h` pixels, for a canvas's setTransform; null
 * for a box with no size. `box` takes a texture coordinate (v up) to the box. */
export function boxTransform([su, sv, s0, tu, tv, t0], w, h) {
  const [a, c, e, b, d, f] = [su / w, -sv / h, s0 + sv, tu / w, -tv / h, t0 + tv], det = a * d - b * c;
  return Math.abs(det) > 1e-18 ? [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det] : null;
}

/** Lays `drawings` over the texture `base` on `ctx` (a canvas `w` × `h`), in order; `picture(name)` is a picture or null while
 * it is made. `scratch` is a second canvas's context, the same size, where a pupil is cut to its white. */
export function drawFace(ctx, base, drawings, picture, w, h, scratch) {
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.clearRect(0, 0, w, h); ctx.drawImage(base, 0, 0, w, h);
  const inBox = (target, to, draw) => {
    target.save(); target.setTransform(...to); target.beginPath(); target.rect(0, 0, 1, 1); target.clip(); draw(); target.restore();
  };
  for (const {picture: name, mask, opacity, box, part, maskPart} of drawings) {
    const img = picture(name), cut = mask && picture(mask), to = boxTransform(box, w, h);
    if (!img || !to || (mask && !cut) || !(opacity > 0)) continue;
    if (cut) {
      scratch.setTransform(1, 0, 0, 1, 0, 0); scratch.clearRect(0, 0, w, h);
      inBox(scratch, to, () => { place(scratch, img, part); scratch.globalCompositeOperation = 'destination-in'; place(scratch, cut, maskPart); });
    }
    ctx.globalAlpha = Math.min(1, opacity);
    if (cut) ctx.drawImage(scratch.canvas, 0, 0); else inBox(ctx, to, () => place(ctx, img, part));
    ctx.globalAlpha = 1;
  }
}

/** The faces' textures, one a figure, drawn again only when what the face shows changes: `get(uid, base, drawings, picture)`
 * answers the canvas (its `textureVersion` goes up when it is drawn again, depth-pass.mjs), `keep(uids)` lets the others go. */
export function createFaceTextures(makeCanvas = () => document.createElement('canvas')) {
  const faces = new Map();
  let scratch = null;
  return {
    get(uid, base, drawings, picture) {
      const [bw, bh] = [base.naturalWidth || base.width, base.naturalHeight || base.height], k = Math.min(1, MOST / Math.max(bw, bh));
      const [w, h] = [Math.max(1, Math.round(bw * k)), Math.max(1, Math.round(bh * k))];
      let face = faces.get(uid);
      if (!face) faces.set(uid, face = {canvas: makeCanvas(), base: null, key: ''});
      const missing = drawings.flatMap(d => [d.picture, d.mask]).filter(name => name && !picture(name)).length;
      const key = JSON.stringify([drawings, missing]);
      if (face.base === base && face.key === key) return face.canvas;
      if (face.canvas.width !== w || face.canvas.height !== h) Object.assign(face.canvas, {width: w, height: h});
      scratch ??= makeCanvas();
      if (scratch.width !== w || scratch.height !== h) Object.assign(scratch, {width: w, height: h});
      drawFace(face.canvas.getContext('2d'), base, drawings, picture, w, h, scratch.getContext('2d'));
      Object.assign(face, {base, key});
      face.canvas.textureVersion = (face.canvas.textureVersion ?? 0) + 1;
      return face.canvas;
    },
    keep(uids) { for (const uid of faces.keys()) if (!uids.has(uid)) faces.delete(uid); },
    clear() { faces.clear(); scratch = null; },
    get size() { return faces.size; },
  };
}
