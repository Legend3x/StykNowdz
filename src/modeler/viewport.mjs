/** 3D Nowdz viewport: orbit camera, projection and drawing on a 2D
 * canvas. Faces are lit from the camera and painted back to front; overlays
 * (grid, cage, bones, gizmos) draw on top. No app state lives here. */
import {sub, dot, cross, normalize, add, scale, length, isOpenMesh, fanCorners} from './mesh.mjs';
import {about, rotationAxis, transformPoint} from './matrix.mjs';
import {toonLight, toonThreshold, toonDeepThreshold, toonRimCut, toonShineCut, toonSoftWidth, inkColor, PAINT_REACH} from '../toon-shading.mjs';
import {splitByShadow, toonParts, toneColor, toneTint, castersOf, castsOn, inkLines} from './toon-bands.mjs';
import {vertexBatch} from './depth-pass.mjs';
import {weightRgb, weightUv, weightRampImage, fillWeightPolygon} from './weight-display.mjs';

export const VIEW_COLORS = Object.freeze({
  background: '#e8eaee', grid: 'rgba(40,48,60,.10)', gridStrong: 'rgba(40,48,60,.22)', axisX: 'rgba(214,72,72,.75)', axisZ: 'rgba(60,110,214,.75)',
  wire: 'rgba(20,24,32,.35)', cage: 'rgba(20,24,32,.75)', seam: '#e0352b', ink: '#2f6fd6', vertex: '#1d2230', selected: '#ff8a1f', active: '#ffd33d', faceSelected: 'rgba(255,138,31,.28)',
  outline: '#ff8a1f', bone: '#8b93a6', boneSelected: '#ff8a1f', boneHead: '#4a5163', hover: 'rgba(13,153,255,.9)', ring: '#0d99ff', wireTrace: '#1d2230',
  origin: '#ff8a1f', originRing: '#ffffff', lineEnd: '#e8590c',
});

export function defaultCamera() { return {yaw: .5, pitch: .25, dist: 4.2, target: [0, 1, 0], ortho: false, fov: .7}; }

/** Camera axes and projection for a canvas of size w×h. */
const NEAR = .02;
export function cameraFrame(camera, w, h) {
  const {yaw, pitch, dist, target} = camera;
  const back = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)];
  // `roll` turns the picture, as a camera's own rotation does (Layout view looking through a turned scene camera).
  const level = [Math.cos(yaw), 0, -Math.sin(yaw)], upright = cross(back, level), [s, c] = [Math.sin(camera.roll ?? 0), Math.cos(camera.roll ?? 0)];
  const [right, up] = camera.roll ? [sub(scale(level, c), scale(upright, s)), add(scale(upright, c), scale(level, s))] : [level, upright];
  const eye = add(target, scale(back, dist));
  const focal = h / (2 * Math.tan(camera.fov / 2)), orthoScale = focal / dist;
  const toCamera = p => { const d = sub(p, target); return [dot(d, right), dot(d, up), dot(d, back)]; };
  // `d` is the depth-buffer value: 0 near … 1 far, affine in screen space (so
  // it interpolates exactly across a face): 1 − near/distance in perspective.
  const project = p => {
    const c = toCamera(p);
    // `w`: distance from the eye (1 in orthographic views), for perspective-correct textures.
    if (camera.ortho) return {x: w / 2 + c[0] * orthoScale, y: h / 2 - c[1] * orthoScale, z: c[2], d: Math.max(0, Math.min(1, .5 - c[2] / (4 * dist + 200))), w: 1, ok: true};
    const depth = dist - c[2];
    if (depth < NEAR) return {x: NaN, y: NaN, z: c[2], ok: false};
    return {x: w / 2 + c[0] * focal / depth, y: h / 2 - c[1] * focal / depth, z: c[2], d: 1 - NEAR / depth, w: depth, ok: true};
  };
  /** The view as a matrix (column by column) from the world to clip space, for what the graphics card places itself
   * (depth-pass.mjs `matrix`): the same places and depths `project` gives. */
  const clip = () => {
    const shift = [right, up, back].map(axis => -dot(axis, target)), m = new Array(16).fill(0);
    const row = (at, axis, by, add = 0) => { axis.forEach((v, i) => { m[i * 4 + at] = v * by; }); m[12 + at] = shift[axis === right ? 0 : axis === up ? 1 : 2] * by + add; };
    const across = camera.ortho ? orthoScale : focal;
    row(0, right, 2 * across / w); row(1, up, 2 * across / h);
    if (camera.ortho) { row(2, back, -1 / (2 * dist + 100)); m[15] = 1; } else { row(2, back, -1, dist - 2 * NEAR); row(3, back, -1, dist); }
    return m;
  };
  /** World units per screen pixel at the depth of point p. */
  const unitsPerPixel = p => camera.ortho ? 1 / orthoScale : Math.max(.02, dist - toCamera(p)[2]) / focal;
  /** The direction from p toward the eye (for facing tests). */
  const toEye = p => camera.ortho ? back : normalize(sub(eye, p));
  return {right, up, back, eye, project, clip, toCamera, unitsPerPixel, toEye, w, h, ortho: Boolean(camera.ortho)};
}

/** Named views: front looks at the model's front (+Z), right from +X, top from above. */
export const VIEWS = {front: [0, 0], back: [Math.PI, 0], right: [Math.PI / 2, 0], left: [-Math.PI / 2, 0], top: [0, Math.PI / 2 - 1e-4], bottom: [0, -Math.PI / 2 + 1e-4]};
/** Where a reference image stands (world corners: top-left, top-right, bottom-left).
 * The front image is a wall 2 units behind the middle, facing the Front view; the
 * side image a wall 2 units to the left (-X), facing the Right view. Left/right
 * and up/down move it as seen from its own view; its bottom edge is at up/down. */
export const REFERENCE_DISTANCE = 2;
export function referenceCorners(ref, aspect) {
  const height = ref.height ?? 2, width = height * aspect, x = ref.offsetX ?? 0, y = ref.offsetY ?? 0, d = REFERENCE_DISTANCE;
  // Left and right edges as seen from the image's own view (Flip swaps them).
  let [left, right] = ref.view === 'side' ? [[-d, 0, -x + width / 2], [-d, 0, -x - width / 2]] : [[x - width / 2, 0, -d], [x + width / 2, 0, -d]];
  if (ref.flip) [left, right] = [right, left];
  const at = (p, h) => [p[0], h, p[2]];
  return {tl: at(left, y + height), tr: at(right, y + height), bl: at(left, y)};
}

/** Draw an image on a flat quad in the scene. A flat view maps it with one affine
 * transform; a perspective view in small pieces (drawn opaque on a scratch canvas,
 * then laid on at the image's opacity, so the pieces' seams don't show). Layout view
 * (src/layout/layout-view.mjs) draws its cards and figures with it too: an image, a
 * canvas or an ImageBitmap. */
let scratch = null;
export function drawImagePlane(ctx, frame, img, {tl, tr, bl}, opacity) {
  const iw = img.naturalWidth ?? img.width, ih = img.naturalHeight ?? img.height, n = frame.ortho ? 1 : 12;
  const across = sub(tr, tl), down = sub(bl, tl), at = (u, v) => frame.project(add(tl, add(scale(across, u), scale(down, v))));
  const grid = [];
  for (let j = 0; j <= n; j++) { const row = []; for (let i = 0; i <= n; i++) row.push(at(i / n, j / n)); grid.push(row); }
  if (grid.flat().every(p => !p.ok)) return;
  // The scratch canvas matches the screen's pixels (k: the canvas's device-pixel scale).
  const {w, h} = frame, k = ctx.getTransform?.().a || 1, W = Math.ceil(w * k), H = Math.ceil(h * k);
  if (!scratch) scratch = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(W, H) : Object.assign(document.createElement('canvas'), {width: W, height: H});
  if (scratch.width !== W || scratch.height !== H) { scratch.width = W; scratch.height = H; }
  const g = scratch.getContext('2d');
  g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, W, H); g.setTransform(k, 0, 0, k, 0, 0);
  // One triangle of the image (source corners s) onto the screen (corners d).
  const piece = (s0, s1, s2, d0, d1, d2) => {
    if (!d0.ok || !d1.ok || !d2.ok) return;
    const den = (s1[0] - s0[0]) * (s2[1] - s0[1]) - (s2[0] - s0[0]) * (s1[1] - s0[1]);
    if (Math.abs(den) < 1e-9) return;
    const a = ((d1.x - d0.x) * (s2[1] - s0[1]) - (d2.x - d0.x) * (s1[1] - s0[1])) / den;
    const b = ((d1.y - d0.y) * (s2[1] - s0[1]) - (d2.y - d0.y) * (s1[1] - s0[1])) / den;
    const c = ((d2.x - d0.x) * (s1[0] - s0[0]) - (d1.x - d0.x) * (s2[0] - s0[0])) / den;
    const d = ((d2.y - d0.y) * (s1[0] - s0[0]) - (d1.y - d0.y) * (s2[0] - s0[0])) / den;
    g.save();
    // Clip a hair outside the triangle so neighbouring pieces overlap instead of leaving gaps.
    const cx = (d0.x + d1.x + d2.x) / 3, cy = (d0.y + d1.y + d2.y) / 3, grow = q => { const dx = q.x - cx, dy = q.y - cy, l = Math.hypot(dx, dy) || 1; return [q.x + dx / l * .75, q.y + dy / l * .75]; };
    g.beginPath(); g.moveTo(...grow(d0)); g.lineTo(...grow(d1)); g.lineTo(...grow(d2)); g.closePath(); g.clip();
    g.setTransform(a * k, b * k, c * k, d * k, (d0.x - a * s0[0] - c * s0[1]) * k, (d0.y - b * s0[0] - d * s0[1]) * k);
    g.drawImage(img, 0, 0);
    g.restore();
  };
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const s = (u, v) => [u / n * iw, v / n * ih];
    const p00 = grid[j][i], p10 = grid[j][i + 1], p01 = grid[j + 1][i], p11 = grid[j + 1][i + 1];
    piece(s(i, j), s(i + 1, j), s(i, j + 1), p00, p10, p01);
    piece(s(i + 1, j), s(i + 1, j + 1), s(i, j + 1), p10, p11, p01);
  }
  ctx.save(); ctx.globalAlpha = opacity; ctx.drawImage(scratch, 0, 0, w, h); ctx.restore();
}

const shadeRgb = (rgb, k) => rgb.map(v => Math.max(0, Math.min(255, Math.round(v * k))));
const css = rgb => `rgb(${rgb.join(',')})`;
const WIRE_RGBA = (([r, g, b, a]) => [[+r, +g, +b], Math.round(+a * 255)])(VIEW_COLORS.wire.match(/[\d.]+/g));

/**
 * Paint the scene. `items` are {mesh, palette, partId, highlight, weights?,
 * zeroBlack?} with world-space meshes; `weights` is one weight per point of the
 * mesh (the selected bone's group, groupWeights), drawn as Blender's Weight
 * Paint draws it (weight-display.mjs), with `zeroBlack` points at 0 in black.
 * Returns the painted polygon list (front last) for picking.
 */
// Area-weighted unit vertex normals (or custom ones), cached per (immutable) evaluated mesh.
const normalCache = new WeakMap();
function vertexNormalsOf(mesh) {
  let n = normalCache.get(mesh);
  if (!n) {
    n = mesh.verts.map(() => [0, 0, 0]);
    for (const f of mesh.faces) {
      let s = [0, 0, 0];
      for (let i = 0; i < f.v.length; i++) s = add(s, cross(mesh.verts[f.v[i]], mesh.verts[f.v[(i + 1) % f.v.length]]));
      for (const i of f.v) n[i] = add(n[i], s);
    }
    // Custom shading normals (Edit mode, Shading) replace the smooth ones.
    const custom = mesh.vdata?.normal;
    n = n.map((v, i) => custom?.[i] ? normalize(custom[i]) : normalize(v)); normalCache.set(mesh, n);
  }
  return n;
}

// The shadow split lives with the other toon cuts (toon-bands.mjs).
export {splitByShadow};

/** Draw the model. With `toon` (the toon preview) faces are flat colours as on
 * the stage: lit or, when `toon.shadows`, in shadow (toon-shading.mjs), and
 * items marked `hull` are outline shells drawn with their far side only. */
export function paint(ctx, frame, items, {xray = false, wire = false, references = [], selectedReference = null, showGrid = true, refImages = new Map(), toon = null, depth = null, textures = null, insides = null} = {}) {
  const {w, h} = frame;
  ctx.fillStyle = VIEW_COLORS.background; ctx.fillRect(0, 0, w, h);
  // Reference images stand in the scene behind everything, as in Blender: both are
  // visible from any angle, and each faces you square-on in its own view.
  for (const ref of references) {
    const img = refImages.get(ref.id);
    if (!img || !img.complete || !img.naturalWidth) continue;
    const corners = referenceCorners(ref, img.naturalWidth / img.naturalHeight);
    drawImagePlane(ctx, frame, img, corners, ref.opacity ?? .5);
    // The selected one (in Layers) is outlined, so you can see what the arrow keys move.
    if (ref.id === selectedReference) {
      const {tl, tr, bl} = corners, br = [tr[0] + bl[0] - tl[0], tr[1] + bl[1] - tl[1], tr[2] + bl[2] - tl[2]], pts = [tl, tr, br, bl].map(frame.project);
      if (pts.every(q => q.ok)) { ctx.save(); ctx.strokeStyle = VIEW_COLORS.selected ?? '#ff9f1a'; ctx.lineWidth = 2; ctx.setLineDash([6, 4]); ctx.beginPath(); pts.forEach((q, i) => i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)); ctx.closePath(); ctx.stroke(); ctx.restore(); }
    }
  }
  if (showGrid) drawGrid(ctx, frame);
  const light3 = normalize(add(add(scale(frame.back, .85), scale(frame.up, .45)), scale(frame.right, .25)));
  // The stage's toon light is fixed to the viewer: x right, y down, z toward the viewer.
  const toonDir = toon?.shadows ? (([x, y, z]) => add(add(scale(frame.right, x), scale(frame.up, -y)), scale(frame.back, z)))(toonLight(toon.turn, toon.height)) : null;
  const cut = toon ? toonThreshold(toon.size) : 0;
  // The toon tones as the stage gets them (export-figure.mjs, toon-bands.mjs): soft edge, deep shadow, rim, shine.
  const look = toonDir ? {threshold: cut, soft: toonSoftWidth(toon.softness ?? 0), deep: toon.deep ? toonDeepThreshold(toon.size, toon.deepSize) : null,
    rim: toon.rim ? toonRimCut(toon.rimWidth) : null, shine: items.some(i => i.shiny) ? toonShineCut(toon.shineSize) : null, strength: toon.strength, shade: toon.shade ?? null} : null;
  // The shine's direction: halfway between the light and the eye; and the shadows cast by parts that cast them.
  const half = toonDir ? normalize(add(toonDir, frame.back)) : null, shadows = toonDir ? castersOf(items, toonDir) : null;
  const polys = [];
  for (const item of items) {
    const {mesh} = item, projected = mesh.verts.map(frame.project);
    // Toon shadows use smooth vertex normals, as the stage does.
    const smooth = toonDir ? vertexNormalsOf(mesh) : null;
    // Both sides of an open mesh show, as in Blender (a closed mesh hides its far side anyway).
    const twoSided = item.twoSided ?? openOf(mesh);
    mesh.faces.forEach((face, fi) => {
      // Textured faces get their own corner copies carrying the UVs (points are shared between faces).
      let image = textures && face.t !== undefined && face.uv?.length === face.v.length && !item.weights && !item.muted && face.ink === undefined ? textures.get(face.t) : null;
      // Corners in the order the face's triangles fan out (as on the stage), decided on the rest shape so a pose never flips them.
      const order = fanCorners((item.restMesh ?? mesh).verts, face.v), v = order.map(k => face.v[k]);
      const pts = image ? order.map(k => ({...projected[face.v[k]], uv: face.uv[k]})) : v.map(i => projected[i]);
      if (pts.some(p => !p.ok)) return;
      const p0 = mesh.verts[face.v[0]];
      let n = [0, 0, 0];
      for (let i = 0; i < face.v.length; i++) { const a = mesh.verts[face.v[i]], b = mesh.verts[face.v[(i + 1) % face.v.length]]; n = add(n, cross(a, b)); }
      n = normalize(n);
      const facing = dot(n, frame.toEye(p0));
      if (!xray && facing <= 0 && !twoSided) return;
      // The back of an open part's face (the inside of a hood) whose texture has an inside (uv.mjs insidesOf): the
      // inside, shaded by the side you see, as on the stage.
      const back = twoSided && facing <= 0, inside = back && face.t !== undefined ? insides?.get(face.t) : undefined;
      if (image && inside !== undefined) image = textures.get(inside) ?? image;
      const side = inside !== undefined ? -1 : 1;
      const z = pts.reduce((s, p) => s + p.z, 0) / pts.length;
      // Each corner's toon values (toon-bands.mjs `VAL`): lightness with its painted shadow, rim, shine, position.
      const vals = smooth ? v.map(i => [side * dot(smooth[i], toonDir) + PAINT_REACH * (mesh.vdata?.shade?.[i] ?? 0), look.rim !== null ? look.rim - Math.abs(dot(smooth[i], frame.back)) : 0,
        look.shine !== null ? side * dot(smooth[i], half) - look.shine : 0, ...mesh.verts[i]]) : null;
      polys.push({pts, v, z, n, facing, face, fi, item, image, vals, back, ...(inside !== undefined ? {tex: inside} : {})});
    });
  }
  polys.sort((a, b) => a.z - b.z);
  // Opaque views go through the depth buffer, so surfaces passing through each
  // other (hair through a head) meet along the right line. X-ray (see-through)
  // goes through WebGL too, without depth: the sorted faces blended back to
  // front, as the canvas would, but without drawing each textured face's whole
  // picture on the CPU. Setups without WebGL fill sorted faces on the canvas.
  const zbuffer = depth && !depth.unavailable, lines = zbuffer && wire ? vertexBatch() : null;
  // One batch per texture image; a textured face's "colour" is its lighting, multiplied over the image. In X-ray one
  // batch holds every face in order, in runs (a new one where the picture changes), so blending stays back to front.
  const imageBatches = new Map(), runs = [], alpha = xray ? 140 : 255, ordered = zbuffer && xray ? vertexBatch({textured: true}) : null;
  const batchOf = image => {
    if (ordered) { if (runs.at(-1)?.image !== image) runs.push({image, first: ordered.count}); return ordered; }
    if (!imageBatches.has(image)) imageBatches.set(image, vertexBatch({textured: true}));
    return imageBatches.get(image);
  };
  const solidBatch = zbuffer && !xray ? vertexBatch() : null, solid = () => solidBatch ?? batchOf(null);
  const sx = x => x / w * 2 - 1, sy = y => 1 - y / h * 2;
  ctx.lineJoin = 'round';
  for (const poly of polys) {
    const {item, face} = poly;
    let rgb = poly.image ? [255, 255, 255] : item.palette[face.c] ?? item.palette[0] ?? [200, 200, 200];
    if (face.ink !== undefined) rgb = inkColor(rgb, face.ink);
    // Weights: blended from point to point and coloured per pixel (below); a muted part
    // (outside what the weight brush may paint) is one greyed colour, its points' average.
    const blended = item.weights && !item.muted, corners = item.weights ? poly.v.map(i => item.weights[i] ?? 0) : null;
    if (item.weights) rgb = weightRgb(corners.reduce((s, w) => s + w, 0) / corners.length);
    if (item.muted) rgb = rgb.map(v => v * .35 + 120 * .65);
    const light = .42 + .62 * Math.abs(dot(poly.n, light3));
    if (blended) {
      // Not brighter than the ramp itself, so the WebGL pass (a texture times its tint) and the canvas agree.
      const lit = Math.min(1, light), black = item.zeroBlack ? corners.map(w => (w <= 0 ? 1 : 0)) : null, ramp = zbuffer && weightRampImage();
      if (ramp) {
        const batch = batchOf(ramp), tint = shadeRgb([255, 255, 255], lit), pts = poly.pts, uv = corners.map((w, k) => weightUv(w, black?.[k] === 1));
        for (let i = 1; i + 1 < pts.length; i++) for (const k of [0, i, i + 1]) { const p = pts[k]; batch.push(sx(p.x), sy(p.y), p.d, tint, alpha, uv[k][0], uv[k][1], p.w ?? 1); }
        if (lines) poly.pts.forEach((p, i) => { const q = poly.pts[(i + 1) % poly.pts.length]; lines.push(sx(p.x), sy(p.y), p.d, WIRE_RGBA[0], WIRE_RGBA[1]); lines.push(sx(q.x), sy(q.y), q.d, WIRE_RGBA[0], WIRE_RGBA[1]); });
        continue;
      }
      if (!zbuffer) {
        ctx.globalAlpha = xray ? .55 : 1;
        fillWeightPolygon(ctx, poly.pts, corners, lit, black);
        if (wire) { ctx.beginPath(); poly.pts.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); ctx.closePath(); ctx.strokeStyle = VIEW_COLORS.wire; ctx.lineWidth = 1; ctx.stroke(); }
        ctx.globalAlpha = 1;
        continue;
      }
    }
    // Toon: flat lit colour, cut along the exact shadow line (as the stage does). A part with Shadows off stays evenly
    // lit but still takes the shadows other parts cast on it.
    const falling = toon && !item.weights && toonDir && poly.vals ? castsOn(shadows, item, poly.v, poly.v.map(i => item.mesh.verts[i])) : [];
    const pieces = toon && !item.weights
      ? (toonDir && poly.vals && (!item.flat || falling.length)
        ? toonParts(poly.pts.map((p, k) => ({...p, vals: poly.vals[k]})), look, item.shiny, falling, item.flat)
        : [[poly.pts, 'lit']]).map(([pts, tone]) => {
        // A textured face's tone multiplies its picture and, under a rim light or a shine, brightens it (`lift`).
        if (poly.image) { const {fill, lift} = toneTint(look ?? {}, tone); return [pts, shadeRgb(fill, 1), lift]; }
        return [pts, shadeRgb(look ? toneColor(look, tone, rgb) : rgb, 1)];
      })
      : [[poly.pts, shadeRgb(rgb, light)]];
    if (zbuffer) {
      const batch = poly.image ? batchOf(poly.image) : solid();
      for (const [pts, fill, lift = 0] of pieces) for (let i = 1; i + 1 < pts.length; i++) for (const p of [pts[0], pts[i], pts[i + 1]]) batch.push(sx(p.x), sy(p.y), p.d, fill, alpha, p.uv?.[0] ?? 0, p.uv?.[1] ?? 0, p.w ?? 1, lift);
      if (lines) poly.pts.forEach((p, i) => { const q = poly.pts[(i + 1) % poly.pts.length]; lines.push(sx(p.x), sy(p.y), p.d, WIRE_RGBA[0], WIRE_RGBA[1]); lines.push(sx(q.x), sy(q.y), q.d, WIRE_RGBA[0], WIRE_RGBA[1]); });
      continue;
    }
    ctx.globalAlpha = xray ? .55 : 1;
    for (const [pts, rgbFill, lift = 0] of pieces) {
      if (pts.length < 3) continue;
      const fill = css(rgbFill);
      if (poly.image) { drawTexturedPolygon(ctx, poly.image, pts, fill, lift); continue; }
      ctx.beginPath(); pts.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); ctx.closePath();
      ctx.fillStyle = fill; ctx.fill();
      // Hairline seams in the face colour hide gaps between neighbouring faces.
      ctx.strokeStyle = fill; ctx.lineWidth = .6; ctx.stroke();
    }
    if (wire) { ctx.beginPath(); poly.pts.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); ctx.closePath(); ctx.strokeStyle = VIEW_COLORS.wire; ctx.lineWidth = 1; ctx.stroke(); }
    ctx.globalAlpha = 1;
  }
  // Ink lines (Mark Ink Line) in the toon preview, as the stage draws them; on the canvas over the faces.
  if (toon) for (const {pts, rgb} of inkLines(polys, frame)) {
    if (zbuffer) { const batch = solid(); for (const p of [pts[0], pts[1], pts[2], pts[0], pts[2], pts[3]]) batch.push(sx(p.x), sy(p.y), p.d, rgb, 255, 0, 0, p.w ?? 1, 0); continue; }
    ctx.beginPath(); pts.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); ctx.closePath();
    ctx.fillStyle = css(rgb); ctx.fill();
  }
  if (zbuffer) {
    const all = ordered?.done();
    const textured = ordered ? runs.map((run, i) => ({image: run.image, batch: all, first: run.first, count: (runs[i + 1]?.first ?? ordered.count) - run.first}))
      : [...imageBatches].map(([image, batch]) => ({image, batch: batch.done()}));
    const image = depth.draw(ctx.canvas.width, ctx.canvas.height, (solidBatch ?? vertexBatch()).done(), lines?.done(), textured, {xray});
    if (image) ctx.drawImage(image, 0, 0, w, h);
    else return paint(ctx, frame, items, {xray, wire, references, selectedReference, showGrid, refImages, toon, depth: null, textures});
  }
  return polys;
}

/** Without the depth pass (X-ray, no WebGL): a textured polygon as a fan of
 * triangles, each the image mapped by the affine transform taking its UVs to
 * its screen corners, then multiplied by the lighting colour `multiply` and,
 * under a toon rim light, brightened toward white by `lift` (0..1).
 * Affine per triangle, so perspective bends textures slightly here. */
export function drawTexturedPolygon(ctx, image, pts, multiply, lift = 0) {
  const W = image.naturalWidth ?? image.width, H = image.naturalHeight ?? image.height;
  if (!(W > 0 && H > 0)) return;
  for (let i = 1; i + 1 < pts.length; i++) {
    const tri = [pts[0], pts[i], pts[i + 1]];
    if (tri.some(p => !p.uv)) continue;
    const [a, b, c] = tri, [ua, va] = [a.uv[0] * W, (1 - a.uv[1]) * H], [ub, vb] = [b.uv[0] * W, (1 - b.uv[1]) * H], [uc, vc] = [c.uv[0] * W, (1 - c.uv[1]) * H];
    const det = (ub - ua) * (vc - va) - (uc - ua) * (vb - va);
    if (Math.abs(det) < 1e-9) continue;
    // Screen = M · texel: solve the 2×3 matrix from the three corner pairs.
    const m11 = ((b.x - a.x) * (vc - va) - (c.x - a.x) * (vb - va)) / det, m12 = ((c.x - a.x) * (ub - ua) - (b.x - a.x) * (uc - ua)) / det;
    const m21 = ((b.y - a.y) * (vc - va) - (c.y - a.y) * (vb - va)) / det, m22 = ((c.y - a.y) * (ub - ua) - (b.y - a.y) * (uc - ua)) / det;
    const dx = a.x - m11 * ua - m12 * va, dy = a.y - m21 * ua - m22 * va;
    // Grow the clip by half a pixel so neighbouring triangles leave no seam.
    const cx = (a.x + b.x + c.x) / 3, cy = (a.y + b.y + c.y) / 3, out = p => { const l = Math.hypot(p.x - cx, p.y - cy) || 1; return [p.x + (p.x - cx) / l * .5, p.y + (p.y - cy) / l * .5]; };
    ctx.save();
    ctx.beginPath(); tri.map(out).forEach(([x, y], k) => k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); ctx.closePath(); ctx.clip();
    ctx.setTransform(ctx.getTransform().multiply(new DOMMatrix([m11, m21, m12, m22, dx, dy])));
    ctx.drawImage(image, 0, 0);
    ctx.restore();
    if (multiply !== 'rgb(255,255,255)') {
      ctx.save(); ctx.globalCompositeOperation = 'multiply'; ctx.fillStyle = multiply;
      ctx.beginPath(); tri.map(out).forEach(([x, y], k) => k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); ctx.closePath(); ctx.fill(); ctx.restore();
    }
    if (lift > 0) {
      // White over it at `lift`: picture × (1 − lift) + lift, as the stage's rim light.
      ctx.save(); ctx.globalAlpha = Math.min(1, lift); ctx.fillStyle = '#ffffff';
      ctx.beginPath(); tri.map(out).forEach(([x, y], k) => k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); ctx.closePath(); ctx.fill(); ctx.restore();
    }
  }
}

// Open or closed is worked out again only when the mesh's faces change (edits
// mostly swap in a new face list or change its size; moving points keeps both).
const openMeshes = new WeakMap();
export function openOf(mesh) {
  let corners = 0; for (const f of mesh.faces) corners += f.v.length;
  const hit = openMeshes.get(mesh.faces);
  if (hit && hit.corners === corners && hit.verts === mesh.verts.length && hit.count === mesh.faces.length) return hit.open;
  const open = isOpenMesh(mesh);
  openMeshes.set(mesh.faces, {corners, verts: mesh.verts.length, count: mesh.faces.length, open});
  return open;
}

/** Grid spacing in world units for a flat view: the finest step at least
 * `minPixels` apart on screen (Blender's grid subdivides the same way as you zoom). */
export const GRID_STEPS = [.005, .01, .025, .05, .1, .25, .5, 1, 2.5, 5, 10];
export function gridStep(unitsPerPixel, minPixels = 14) {
  return GRID_STEPS.find(s => s / unitsPerPixel >= minPixels) ?? GRID_STEPS.at(-1);
}

/** The flat side-on views (Front, Back, Left, Right, looking level): the axis
 * across the screen ('x' or 'z'), or null for any other view. */
export function sideOnAxis(frame) {
  if (!frame.ortho || Math.abs(frame.back[1]) > 1e-3) return null;
  const [rx, , rz] = frame.right;
  if (Math.abs(rx) > .9999) return 'x';
  if (Math.abs(rz) > .9999) return 'z';
  return null;
}

function drawGrid(ctx, frame) {
  if (sideOnAxis(frame)) { drawViewGrid(ctx, frame, sideOnAxis(frame)); return; }
  const span = 6, step = .25;
  for (let i = -span; i <= span + 1e-9; i += step) {
    const strong = Math.abs(i % 1) < 1e-6;
    for (const [a, b] of [[[i, 0, -span], [i, 0, span]], [[-span, 0, i], [span, 0, i]]]) {
      const p = frame.project(a), q = frame.project(b);
      if (!p.ok || !q.ok) continue;
      ctx.strokeStyle = Math.abs(i) < 1e-9 ? (a[0] === i ? VIEW_COLORS.axisZ : VIEW_COLORS.axisX) : strong ? VIEW_COLORS.gridStrong : VIEW_COLORS.grid;
      ctx.lineWidth = Math.abs(i) < 1e-9 ? 1.5 : 1;
      ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
    }
  }
}

/** A flat side-on view's grid, as in Blender: it fills the view in the view's own
 * plane, with a blue line up the middle (X = 0 in Front and Back is where Mirror
 * reflects; Z = 0 in the side views) and a red ground line, and grows finer as
 * you zoom in. */
function drawViewGrid(ctx, frame, across) {
  const {w, h} = frame, k = across === 'x' ? 0 : 2, unit = [0, 0, 0];
  unit[k] = 1;
  // Where the screen's edges are, along the axis across and up (the view plane through the middle).
  const origin = frame.project([0, 0, 0]), upp = frame.unitsPerPixel([0, 0, 0]), sign = Math.sign(frame.right[k]) || 1;
  const along = x => (x - origin.x) * upp * sign, height = y => (origin.y - y) * upp;
  const [a0, a1] = [along(0), along(w)].sort((p, q) => p - q), [y0, y1] = [height(h), height(0)];
  const step = gridStep(upp), strong = step * (step === .25 || step === 2.5 ? 4 : 5);
  const line = (p, q, color, width) => { ctx.strokeStyle = color; ctx.lineWidth = width; ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke(); };
  const at = (a, y) => { const p = [0, y, 0]; p[k] = a; return frame.project(p); };
  const isMultiple = (v, of) => Math.abs(v / of - Math.round(v / of)) < 1e-6;
  // At most a few hundred lines however far you zoom out.
  for (let i = Math.ceil(a0 / step), n = 0; i * step <= a1 && n < 400; i++, n++) {
    const a = i * step; if (i === 0) continue;
    line(at(a, y0), at(a, y1), isMultiple(a, strong) ? VIEW_COLORS.gridStrong : VIEW_COLORS.grid, 1);
  }
  for (let j = Math.ceil(y0 / step), n = 0; j * step <= y1 && n < 400; j++, n++) {
    const y = j * step; if (j === 0) continue;
    line(at(a0, y), at(a1, y), isMultiple(y, strong) ? VIEW_COLORS.gridStrong : VIEW_COLORS.grid, 1);
  }
  if (a0 <= 0 && a1 >= 0) line(at(0, y0), at(0, y1), VIEW_COLORS.axisZ, 1.5);
  if (y0 <= 0 && y1 >= 0) line(at(a0, 0), at(a1, 0), VIEW_COLORS.axisX, 1.5);
}

/** Topmost painted polygon under (x, y). */
/** The face under (x, y): the nearest at that pixel (so a strand of hair in
 * front of a cheek wins even where their whole faces overlap the other way). */
export function pickPolygon(polys, x, y) {
  let best = null, nearest = Infinity;
  for (let i = polys.length - 1; i >= 0; i--) {
    const pts = polys[i].pts;
    if (!insidePolygon(pts, x, y)) continue;
    const d = depthAt(pts, x, y);
    if (d === null) return best ?? polys[i];
    if (d < nearest - 1e-9) { nearest = d; best = polys[i]; }
  }
  return best;
}
/** Depth (0 near … 1 far) of a projected polygon at (x, y), or null if unknown. */
function depthAt(pts, x, y) {
  if (pts.some(p => p.d === undefined)) return null;
  for (let i = 1; i + 1 < pts.length; i++) {
    const a = pts[0], b = pts[i], c = pts[i + 1], den = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y);
    if (Math.abs(den) < 1e-12) continue;
    const u = ((b.y - c.y) * (x - c.x) + (c.x - b.x) * (y - c.y)) / den, v = ((c.y - a.y) * (x - c.x) + (a.x - c.x) * (y - c.y)) / den;
    if (u >= -1e-6 && v >= -1e-6 && u + v <= 1 + 1e-6) return u * a.d + v * b.d + (1 - u - v) * c.d;
  }
  return pts.reduce((s, p) => s + p.d, 0) / pts.length;
}
export function insidePolygon(pts, x, y) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
export function segmentPixelDistance(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / Math.max(1e-9, dx * dx + dy * dy)));
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}

/** Rotate p about an axis through `pivot` (pure, through the matrix module). */
export const rotateAbout = (p, pivot, axis, angle) => [...transformPoint(about(pivot, rotationAxis(axis, angle)), p)];
export const distance = (a, b) => length(sub(a, b));
