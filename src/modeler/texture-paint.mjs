/** 3D Nowdz texture painting (docs/BLENDER-LITE.md, "Texture Paint"): painting the model in the view, the paint
 * landing on its textures, as Blender's Texture Paint mode with its projection painting.
 *
 * A dab is a circle on the screen. It paints a texel of a texture when the point of the model that texel covers
 * (through the face's UVs) shows inside the circle: every texel is carried through the model to the screen, so a
 * stroke runs straight across UV seams and from one part onto the next, and paints the model as it looks, not the
 * picture as it lies flat.
 *
 * - The surface (`paintSurface`) is the faces the view drew, split into the triangles it drew, each with its screen
 *   corners and how near each is (`k`: 1/distance in perspective, the depth towards the viewer in orthographic
 *   views; larger is nearer, and affine across the screen so it interpolates exactly).
 * - What shows (`depthWindow`, `seenAt`): the nearest triangle at each pixel under the brush. A texel is seen when
 *   it is no farther than that triangle's surface at the texel's own place, give or take a pixel and a half of that
 *   surface's slope (so texels on the edge between two faces aren't lost to the neighbour). X-ray paints without it:
 *   the brush reaches every surface under the circle, as you see them all.
 * - A dab's texels (`circleTexels`) are found per triangle, only in the part of its UVs the circle's square maps
 *   back to (a projective map takes a square to a quadrilateral, found from its corners).
 * - Mirror painting's second dab (`sphereTexels`) is a ball around the mirrored spot, on every face (also those the
 *   view doesn't show), as the other side usually faces away.
 * - Bleed (`bleed`): after painting, texels just outside the faces' UVs take the colour of the nearest texel inside,
 *   so no thin line of the old colour shows along seams when the texture is filtered.
 * - A stroke (`createStroke`) remembers each texel as the stroke found it and the most each texel has been painted
 *   so far: Draw paints at most Strength over the stroke however often the brush passes (Blender without
 *   Accumulate), so a stroke is even.
 *
 * Pictures here are {width, height, data}: data RGBA bytes, not premultiplied, row by row from the top (as
 * ImageData). Nothing here touches the page, so it runs in tests. */
import {fanCorners, isOpenMesh} from './mesh.mjs';

/** How much of a dab reaches a point at `t` (0 at the middle, 1 at the edge): Blender's falloffs, as the weight brush. */
export const FALLOFF = Object.freeze({smooth: t => (1 - t * t) ** 2, sharp: t => (1 - t) ** 2, constant: () => 1});

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const lerp3 = (P, g) => [0, 1, 2].map(k => P[0][k] * g[0] + P[1][k] * g[1] + P[2][k] * g[2]);
const wrap = (i, n) => ((i % n) + n) % n;
/** Whether a face has a texture and a UV for every corner. */
export const paintable = face => face?.t !== undefined && Array.isArray(face.uv) && face.uv.length === face.v.length;

/** Barycentric weights of (x, y) in the 2D triangle (a, b, c) ({x, y} each), or null when it is flat. */
function bary(a, b, c, x, y) {
  const d = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y);
  if (Math.abs(d) < 1e-12) return null;
  const u = ((b.y - c.y) * (x - c.x) + (c.x - b.x) * (y - c.y)) / d, v = ((c.y - a.y) * (x - c.x) + (a.x - c.x) * (y - c.y)) / d;
  return [u, v, 1 - u - v];
}
const inside = g => g && g[0] >= -1e-7 && g[1] >= -1e-7 && g[2] >= -1e-7;

/** A triangle of the surface. `s`: screen corners ({x, y, z, w} as the view projects them, or null for a triangle
 * the view didn't draw), `P`: its 3D corners, `uv`: its corners' UVs (or null: no texture), `tex`: the texture id. */
function triangle(s, P, uv, tex, poly, ortho) {
  const n = cross(sub(P[1], P[0]), sub(P[2], P[0])), t = {P, uv, tex, poly, normal: n, s: null, k: null, q: null, plane: null, box: null};
  if (s) {
    t.s = s.map(p => ({x: p.x, y: p.y}));
    // k: how near (larger nearer), affine on the screen. q: each corner's weight for perspective-correct interpolation.
    t.k = s.map(p => (ortho ? p.z : 1 / p.w)); t.q = s.map(p => (ortho ? 1 : 1 / p.w));
    const [a, b, c] = t.s, d = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
    if (Math.abs(d) > 1e-12) {
      const A = ((t.k[1] - t.k[0]) * (c.y - a.y) - (b.y - a.y) * (t.k[2] - t.k[0])) / d, B = ((b.x - a.x) * (t.k[2] - t.k[0]) - (t.k[1] - t.k[0]) * (c.x - a.x)) / d;
      t.plane = [A, B, t.k[0] - A * a.x - B * a.y];
    }
    t.box = {x0: Math.min(a.x, b.x, c.x), y0: Math.min(a.y, b.y, c.y), x1: Math.max(a.x, b.x, c.x), y1: Math.max(a.y, b.y, c.y)};
  }
  return t;
}

/** The surface as the view drew it: every drawn face's triangles (the viewport's polygons, `viewport.mjs` paint), in
 * the order their corners fan out there. Faces without a texture are kept too: they hide what is behind them. */
export function paintSurface(polys, {ortho = false} = {}) {
  const tris = [];
  for (const poly of polys) {
    const {pts, face, item} = poly, v = poly.v ?? face.v, verts = item.mesh.verts;
    const uv = paintable(face) ? v.map(i => face.uv[face.v.indexOf(i)]) : null;
    for (let i = 1; i + 1 < pts.length; i++) {
      const c = [0, i, i + 1];
      // The back of an open part's face paints its texture's inside, when it has one (`poly.tex`, viewport.mjs).
      tris.push(triangle(c.map(k => pts[k]), c.map(k => verts[v[k]]), uv && c.map(k => uv[k]), uv ? poly.tex ?? face.t : undefined, poly, ortho));
    }
  }
  return tris;
}

/** Every textured face of the meshes, drawn or not, as triangles without screen corners: for Mirror painting's other
 * side, Fill and which texels the faces cover. `items`: [{mesh, restMesh?, partId}]; `faces`, if given, limits a
 * mesh to those face indices (a Set per item, by index in `items`). With `insides` (uv.mjs insidesOf), an open part's
 * face whose texture has an inside gets its back too: the same triangles turned round, painting the inside
 * (`poly.back`). */
export function meshTriangles(items, {faces = null, insides = null} = {}) {
  const tris = [];
  items.forEach((item, n) => {
    const {mesh} = item, only = faces?.[n] ?? null, open = insides?.size > 0 && isOpenMesh(mesh);
    mesh.faces.forEach((face, fi) => {
      if (!paintable(face) || (only && !only.has(fi))) return;
      const order = fanCorners((item.restMesh ?? mesh).verts, face.v), inside = open ? insides.get(face.t) : undefined;
      for (let i = 1; i + 1 < order.length; i++) {
        const c = [order[0], order[i], order[i + 1]];
        tris.push(triangle(null, c.map(k => mesh.verts[face.v[k]]), c.map(k => face.uv[k]), face.t, {item, face, fi}, false));
        if (inside !== undefined) { const r = [c[0], c[2], c[1]]; tris.push(triangle(null, r.map(k => mesh.verts[face.v[k]]), r.map(k => face.uv[k]), inside, {item, face, fi, back: true}, false)); }
      }
    });
  });
  return tris;
}

/** The faces joined to face `fi` through shared points: the piece it belongs to (Fill paints a piece). */
export function pieceOf(mesh, fi) {
  const byPoint = new Map();
  mesh.faces.forEach((f, i) => { for (const v of f.v) { if (!byPoint.has(v)) byPoint.set(v, []); byPoint.get(v).push(i); } });
  const seen = new Set([fi]), todo = [fi];
  while (todo.length) for (const v of mesh.faces[todo.pop()].v) for (const j of byPoint.get(v)) if (!seen.has(j)) { seen.add(j); todo.push(j); }
  return seen;
}

// ---------- what shows ----------

/** The nearest triangle at each pixel of `box` ({x0, y0, x1, y1}, screen pixels): {x0, y0, w, h, near, front}, `front`
 * the index into `tris` (−1 where nothing is drawn) and `near` its k there. Pixel centres decide, as a rasterizer. */
export function depthWindow(tris, box) {
  const x0 = Math.floor(box.x0), y0 = Math.floor(box.y0), w = Math.max(1, Math.ceil(box.x1) - x0), h = Math.max(1, Math.ceil(box.y1) - y0);
  const near = new Float64Array(w * h).fill(-Infinity), front = new Int32Array(w * h).fill(-1);
  tris.forEach((t, ti) => {
    if (!t.plane || t.box.x1 < x0 || t.box.y1 < y0 || t.box.x0 > x0 + w || t.box.y0 > y0 + h) return;
    const [a, b, c] = t.s, [A, B, C] = t.plane;
    const px0 = Math.max(x0, Math.floor(t.box.x0)), px1 = Math.min(x0 + w - 1, Math.ceil(t.box.x1)), py0 = Math.max(y0, Math.floor(t.box.y0)), py1 = Math.min(y0 + h - 1, Math.ceil(t.box.y1));
    for (let py = py0; py <= py1; py++) for (let px = px0; px <= px1; px++) {
      const x = px + .5, y = py + .5;
      if (!inside(bary(a, b, c, x, y))) continue;
      const k = A * x + B * y + C, i = (py - y0) * w + (px - x0);
      if (k > near[i]) { near[i] = k; front[i] = ti; }
    }
  });
  return {x0, y0, w, h, near, front};
}

/** Whether a surface point drawn at (x, y), `k` near, shows: nothing in the window is in front of it. */
export function seenAt(win, tris, x, y, k) {
  const px = Math.floor(x) - win.x0, py = Math.floor(y) - win.y0;
  if (px < 0 || py < 0 || px >= win.w || py >= win.h) return true;
  const ti = win.front[py * win.w + px]; if (ti < 0) return true;
  const [A, B, C] = tris[ti].plane, front = A * x + B * y + C;
  return k >= front - ((Math.abs(A) + Math.abs(B)) * 1.5 + 1e-6 * Math.abs(front));
}

/** Perspective-correct barycentric weights of the screen point (x, y) on triangle `t`'s surface, or null. */
function surfaceWeights(t, x, y) {
  const l = bary(t.s[0], t.s[1], t.s[2], x, y); if (!l) return null;
  const w = l.map((v, i) => v * t.q[i]), s = w[0] + w[1] + w[2];
  return s > 1e-12 ? w.map(v => v / s) : null;
}

/** What is drawn at the screen point (x, y): {tri, point (3D), uv} of the nearest triangle there, or null. */
export function surfaceUnder(win, tris, x, y) {
  const px = Math.floor(x) - win.x0, py = Math.floor(y) - win.y0;
  if (px < 0 || py < 0 || px >= win.w || py >= win.h) return null;
  const ti = win.front[py * win.w + px]; if (ti < 0) return null;
  const tri = tris[ti], g = surfaceWeights(tri, x, y); if (!g) return null;
  return {tri, point: lerp3(tri.P, g), uv: tri.uv ? [0, 1].map(k => tri.uv[0][k] * g[0] + tri.uv[1][k] * g[1] + tri.uv[2][k] * g[2]) : null};
}

/** The texel of a `width` × `height` picture at `uv` (wrapping, as textures repeat): its index. */
export const texelAt = (uv, width, height) => wrap(Math.floor((1 - uv[1]) * height), height) * width + wrap(Math.floor(uv[0] * width), width);

// ---------- which texels a dab paints ----------

/** A triangle's corners on a `width` × `height` picture, in texels from its top left. */
const texelCorners = (t, width, height) => t.uv.map(([u, v]) => ({x: u * width, y: (1 - v) * height}));

/** The box of texels the screen square (x0, y0)–(x1, y1) covers on triangle `t`, or null when it can't be told (part
 * of the square lies behind the eye). */
function squareOnTexture(t, T, x0, y0, x1, y1) {
  const out = [];
  for (const [x, y] of [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]) {
    const g = surfaceWeights(t, x, y); if (!g) return null;
    out.push([T[0].x * g[0] + T[1].x * g[1] + T[2].x * g[2], T[0].y * g[0] + T[1].y * g[1] + T[2].y * g[2]]);
  }
  return {x0: Math.min(...out.map(p => p[0])), y0: Math.min(...out.map(p => p[1])), x1: Math.max(...out.map(p => p[0])), y1: Math.max(...out.map(p => p[1]))};
}

/** Visit every texel inside triangle `t` on its picture, within `limit` (a box in texels, or null): visit(index, P),
 * `P` the 3D point the texel centre covers (one array, reused: read it before the next visit). Barycentric weights are
 * affine across the picture, so they and the point step from texel to texel without any new arrays. */
function eachTexel(t, width, height, limit, visit) {
  const T = texelCorners(t, width, height), [a, b, c] = T;
  const d = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y);
  if (Math.abs(d) < 1e-12) return;
  let x0 = Math.floor(Math.min(a.x, b.x, c.x)), x1 = Math.ceil(Math.max(a.x, b.x, c.x)), y0 = Math.floor(Math.min(a.y, b.y, c.y)), y1 = Math.ceil(Math.max(a.y, b.y, c.y));
  if (limit) { x0 = Math.max(x0, Math.floor(limit.x0) - 1); y0 = Math.max(y0, Math.floor(limit.y0) - 1); x1 = Math.min(x1, Math.ceil(limit.x1) + 1); y1 = Math.min(y1, Math.ceil(limit.y1) + 1); }
  // A sliver far wider than the picture repeats itself: at most two pictures' width of it.
  x1 = Math.min(x1, x0 + width * 2); y1 = Math.min(y1, y0 + height * 2);
  // u, v (weights of corners a and b) as affine functions of the texel centre: u = u0 + ux·x + uy·y.
  const ux = (b.y - c.y) / d, uy = (c.x - b.x) / d, u0 = -(ux * c.x + uy * c.y), vx = (c.y - a.y) / d, vy = (a.x - c.x) / d, v0 = -(vx * c.x + vy * c.y);
  const [A, B, C] = t.P, P = [0, 0, 0];
  for (let iy = y0; iy < y1; iy++) {
    const cy = iy + .5, row = wrap(iy, height) * width;
    for (let ix = x0; ix < x1; ix++) {
      const cx = ix + .5, u = u0 + ux * cx + uy * cy, v = v0 + vx * cx + vy * cy, w = 1 - u - v;
      if (u < -1e-7 || v < -1e-7 || w < -1e-7) continue;
      P[0] = A[0] * u + B[0] * v + C[0] * w; P[1] = A[1] * u + B[1] * v + C[1] * w; P[2] = A[2] * u + B[2] * v + C[2] * w;
      visit(row + wrap(ix, width), P);
    }
  }
}

/** A dab's texels: a Map from texture id to a Map from texel index to how much paint it takes (0–1, the most when
 * several triangles share a texel), with `at` (where it shows on the screen) kept for Smear. */
function dabMap() { return new Map(); }
function take(map, tex, index, amount, at = null) {
  let m = map.get(tex); if (!m) { m = new Map(); map.set(tex, m); }
  const was = m.get(index);
  if (!was || amount > was.amount) m.set(index, {amount, at});
}

/** The texels a screen circle paints: every texel of `tris` whose surface point shows inside it.
 * `project(P)` → {x, y, k} (k as in paintSurface); `win`: what shows (depthWindow), or null to reach through
 * everything (X-ray); `sizeOf(tex)` → {width, height} of a texture, or null. Returns dabMap. */
export function circleTexels(tris, {x, y, radius, project, win = null, sizeOf, falloff = FALLOFF.smooth, map = dabMap()}) {
  const r2 = radius * radius;
  for (const t of tris) {
    if (!t.uv || !t.box || t.box.x1 < x - radius || t.box.x0 > x + radius || t.box.y1 < y - radius || t.box.y0 > y + radius) continue;
    const size = sizeOf(t.tex); if (!size) continue;
    const limit = squareOnTexture(t, texelCorners(t, size.width, size.height), x - radius, y - radius, x + radius, y + radius);
    eachTexel(t, size.width, size.height, limit, (index, P) => {
      const s = project(P); if (!s) return;
      const dx = s.x - x, dy = s.y - y, d2 = dx * dx + dy * dy;
      if (d2 >= r2 || (win && !seenAt(win, tris, s.x, s.y, s.k))) return;
      take(map, t.tex, index, falloff(Math.sqrt(d2) / radius), s);
    });
  }
  return map;
}

/** The texels a ball paints (Mirror painting's other side): every texel of `tris` whose surface point lies within
 * `radius` of `centre`, on triangles `facing(t)` accepts (all when not given). Returns dabMap. */
export function sphereTexels(tris, {centre, radius, sizeOf, falloff = FALLOFF.smooth, facing = null, map = dabMap()}) {
  for (const t of tris) {
    if (!t.uv) continue;
    const lo = [0, 1, 2].map(k => Math.min(t.P[0][k], t.P[1][k], t.P[2][k])), hi = [0, 1, 2].map(k => Math.max(t.P[0][k], t.P[1][k], t.P[2][k]));
    if ([0, 1, 2].some(k => centre[k] < lo[k] - radius || centre[k] > hi[k] + radius) || (facing && !facing(t))) continue;
    const size = sizeOf(t.tex); if (!size) continue;
    eachTexel(t, size.width, size.height, null, (index, P) => {
      const d = Math.hypot(P[0] - centre[0], P[1] - centre[1], P[2] - centre[2]);
      if (d < radius) take(map, t.tex, index, falloff(d / radius));
    });
  }
  return map;
}

/** Every texel of `tris` (Fill): amount 1 each. Returns dabMap. */
export function allTexels(tris, {sizeOf, map = dabMap()}) {
  for (const t of tris) { const size = t.uv && sizeOf(t.tex); if (size) eachTexel(t, size.width, size.height, null, index => take(map, t.tex, index, 1)); }
  return map;
}

/** Facing test for Mirror painting's other side: the triangle faces the viewer mirrored across x = 0 (the eye
 * `eye`, or with `back` the direction towards the viewer in an orthographic view). */
export function facesMirroredViewer({eye = null, back = null}) {
  const m = p => [-p[0], p[1], p[2]], e = eye && m(eye), b = back && m(back);
  return t => dot(t.normal, b ?? sub(e, t.P[0])) > 0;
}

/** Which texels of a `width` × `height` picture the triangles of texture `tex` cover (1), the rest 0. */
export function coverageOf(width, height, tris, tex) {
  const cover = new Uint8Array(width * height);
  for (const t of tris) if (t.uv && t.tex === tex) eachTexel(t, width, height, null, index => { cover[index] = 1; });
  return cover;
}

// ---------- strokes ----------

/** A stroke: per texture, the picture as the stroke found it (taken when first painted), the most paint each texel
 * has had, and the box of texels changed. */
export function createStroke() { return {images: new Map()}; }
function stateOf(stroke, tex, image) {
  let st = stroke.images.get(tex);
  if (!st) { st = {image, base: image.data.slice(), mask: new Float32Array(image.width * image.height), box: null}; stroke.images.set(tex, st); }
  return st;
}
function grow(st, index, width) {
  const x = index % width, y = (index - x) / width, b = st.box;
  if (!b) st.box = {x0: x, y0: y, x1: x + 1, y1: y + 1};
  else { b.x0 = Math.min(b.x0, x); b.y0 = Math.min(b.y0, y); b.x1 = Math.max(b.x1, x + 1); b.y1 = Math.max(b.y1, y + 1); }
}
/** Straight-alpha `colour` ([r, g, b, a], 0–255) over the texel of `under` at `j`, at opacity `m`, into `out` at `i`. */
function over(out, i, under, j, colour, m) {
  const ca = colour[3] / 255 * m, ba = under[j + 3] / 255, a = ca + ba * (1 - ca);
  if (a <= 0) { out[i] = under[j]; out[i + 1] = under[j + 1]; out[i + 2] = under[j + 2]; out[i + 3] = 0; return; }
  for (let c = 0; c < 3; c++) out[i + c] = (colour[c] * ca + under[j + c] * ba * (1 - ca)) / a;
  out[i + 3] = a * 255;
}

/** Draw (and Erase): each texel of the dab becomes the colour over the texel as the stroke found it, at the most paint
 * the stroke has given it; Erase takes away the texel's opacity instead (on a layer, or a texture whose clear parts
 * show the faces' colours). `images`: Map texture id → picture. `strength` scales the dab. */
export function strokeDraw(stroke, images, dab, {colour, strength = 1, erase = false}) {
  for (const [tex, texels] of dab) {
    const image = images.get(tex); if (!image) continue;
    const st = stateOf(stroke, tex, image), {data} = image, {base, mask} = st;
    for (const [index, {amount}] of texels) {
      const m = Math.max(mask[index], amount * strength); if (m <= mask[index]) continue;
      mask[index] = m; const i = index * 4;
      if (erase) { data[i] = base[i]; data[i + 1] = base[i + 1]; data[i + 2] = base[i + 2]; data[i + 3] = base[i + 3] * (1 - m); }
      else over(data, i, base, i, colour, m);
      grow(st, index, image.width);
    }
  }
}

/** Soften (Blender's Soften brush): each texel of the dab moves towards the average of its neighbours (the texels
 * around it that faces cover, when `covers` gives a texture's coverage), by the dab's amount. Builds up. */
export function strokeSoften(stroke, images, dab, {strength = 1, covers = null}) {
  for (const [tex, texels] of dab) {
    const image = images.get(tex); if (!image) continue;
    const st = stateOf(stroke, tex, image), {data, width, height} = image, cover = covers?.get(tex) ?? null, next = [];
    // Every average is read before any texel changes, so the result doesn't depend on the order texels are visited.
    for (const [index, {amount}] of texels) {
      const x = index % width, y = (index - x) / width, sum = [0, 0, 0, 0];
      let count = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const j = wrap(y + dy, height) * width + wrap(x + dx, width);
        if (cover && !cover[j] && j !== index) continue;
        const a = data[j * 4 + 3]; sum[3] += a; count++;
        for (let c = 0; c < 3; c++) sum[c] += data[j * 4 + c] * a;
      }
      next.push([index, sum, count, amount * strength]);
    }
    for (const [index, sum, count, m] of next) {
      // The premultiplied average, back to straight alpha.
      const i = index * 4, a = sum[3], rgb = a > 0 ? [sum[0] / a, sum[1] / a, sum[2] / a] : [data[i], data[i + 1], data[i + 2]];
      for (let c = 0; c < 3; c++) data[i + c] += (rgb[c] - data[i + c]) * m;
      data[i + 3] += (a / count - data[i + 3]) * m;
      grow(st, index, width);
    }
  }
}

/** Smear (Blender's Smear brush): each texel of the dab takes the colour the surface showed where the brush was a
 * moment ago (`from(at)` → {tex, index} of the texel drawn at the screen point the brush has moved from, or null), by
 * the dab's amount. The colours are all read before any is written, so the dab drags what was there. */
export function strokeSmear(stroke, images, dab, {from, strength = 1}) {
  const writes = [];
  for (const [tex, texels] of dab) {
    const image = images.get(tex); if (!image) continue;
    for (const [index, {amount, at}] of texels) {
      const src = at && from(at); if (!src) continue;
      const pic = images.get(src.tex); if (!pic) continue;
      writes.push([tex, image, index, pic.data.slice(src.index * 4, src.index * 4 + 4), amount * strength]);
    }
  }
  for (const [tex, image, index, colour, m] of writes) {
    const st = stateOf(stroke, tex, image), i = index * 4;
    over(image.data, i, image.data.slice(i, i + 4), 0, colour, m);
    grow(st, index, image.width);
  }
}

/** The box of texels a dab paints in each texture (Map id → {x0, y0, x1, y1}), for bleeding and showing just them. */
export function dabBoxes(dab, sizeOf) {
  const out = new Map();
  for (const [tex, texels] of dab) {
    const size = sizeOf(tex); if (!size || !texels.size) continue;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const index of texels.keys()) { const x = index % size.width, y = (index - x) / size.width; x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x + 1); y1 = Math.max(y1, y + 1); }
    out.set(tex, {x0, y0, x1, y1});
  }
  return out;
}
/** The texels the stroke changed in each texture: {tex: {x0, y0, x1, y1}} boxes (texels). */
export const strokeBoxes = stroke => new Map([...stroke.images].filter(([, st]) => st.box).map(([tex, st]) => [tex, {...st.box}]));
/** Put every picture the stroke changed back as the stroke found it (Esc). */
export function cancelStroke(stroke) { for (const st of stroke.images.values()) st.image.data.set(st.base); stroke.images.clear(); }

// ---------- around the faces ----------

/** Bleed (Blender's): texels within `distance` of `box` that no face covers take the colour of the nearest covered
 * texel (by rings), so filtering never mixes in the old colour along a seam. Returns the box it may have changed. */
export function bleed(image, cover, box, distance) {
  const {width, height, data} = image;
  const x0 = Math.max(0, box.x0 - distance), y0 = Math.max(0, box.y0 - distance), x1 = Math.min(width, box.x1 + distance), y1 = Math.min(height, box.y1 + distance);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const i = y * width + x; if (cover[i]) continue;
    let found = -1;
    for (let r = 1; r <= distance && found < 0; r++) {
      for (let dy = -r; dy <= r && found < 0; dy++) for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const j = ny * width + nx; if (cover[j]) { found = j; break; }
      }
    }
    if (found >= 0) data.copyWithin(i * 4, found * 4, found * 4 + 4);
  }
  return {x0, y0, x1, y1};
}

/** Layers over one another (straight alpha, normal blending), bottom first: the texels of `box` in `out`. Hidden
 * layers (`hidden: true`) and missing ones are left out. Every picture the same size as `out`. */
export function composite(out, layers, box = {x0: 0, y0: 0, x1: out.width, y1: out.height}) {
  const {width, data} = out, shown = layers.filter(l => l && !l.hidden);
  for (let y = box.y0; y < box.y1; y++) for (let x = box.x0; x < box.x1; x++) {
    const i = (y * width + x) * 4;
    let r = 0, g = 0, b = 0, a = 0;
    for (const l of shown) {
      const d = l.data, la = d[i + 3] / 255 * (l.opacity ?? 1); if (la <= 0) continue;
      const na = la + a * (1 - la);
      r = (d[i] * la + r * a * (1 - la)) / na; g = (d[i + 1] * la + g * a * (1 - la)) / na; b = (d[i + 2] * la + b * a * (1 - la)) / na; a = na;
    }
    data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = a * 255;
  }
}

/** A short fingerprint of a picture's data URL, kept with a texture's layers: when the picture is changed some other
 * way (Blender, Replace image), the layers no longer make it and are set aside. FNV-1a over the text. */
export function pictureMark(src) {
  let h = 0x811c9dc5;
  for (let i = 0; i < src.length; i++) { h ^= src.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return `${src.length.toString(36)}-${(h >>> 0).toString(36)}`;
}
