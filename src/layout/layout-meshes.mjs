/**
 * Layout view's 3D figures in 3D (StykNowdz; docs/LAYOUT-VIEW.md, "3D figures"): each one's mesh posed as the stage
 * poses it (the engine's `layout-figure`, styk-eval layout.rs `PosedMesh`), placed in Layout space and drawn with a
 * depth buffer (src/modeler/depth-pass.mjs), so it can be seen from any angle as it is, without a picture for each one.
 * Pure functions, but for the pictures of its textures (createTextureCache).
 *
 * The engine gives each vertex where the stage poses it, its lightness past the toon cut-off, and the colours as the pose
 * draws them; the triangles, their colours, texture coordinates and pictures are its figure's mesh
 * (`_styk.spatialMesh`, docs/SPATIAL-MESHES.md), which the interface already holds. A toon face is lit or in shadow on
 * either side of the exact line where its lightness crosses the cut-off, as on the stage; deep shadow, rim light, shine,
 * cast shadows and glowing marks are left to the stage.
 */
import {readFaceDrawings, faceDefinition} from './layout-face.mjs';

/** The numbers before a posed mesh's points: the vertex count, whether there is lightness, the colour count,
 * `shadowAt`, the shadow tint (three) and the parity. */
const HEAD = 8;

/**
 * Reads the engine's posed mesh (styk-eval layout.rs `PosedMesh::packed`): `{count, points, lightness, colors, shadowAt,
 * shadowTint, parity, face}`, `points` three numbers a vertex (stage x, y with y down, and depth toward the viewer, in stage
 * units), `lightness` one a vertex or null, `colors` three bytes a colour, `parity` which way round a face turned toward
 * the viewer goes on screen (1 or -1; 0 shows none), `face` its 2D face's drawings (layout-face.mjs readFaceDrawings).
 * Null when the numbers do not make one.
 */
export function readPosedMesh(data) {
  if (!(data instanceof Float32Array) || data.length < HEAD) return null;
  const [count, lit, colors, shadowAt] = data, parity = data[7];
  const whole = [count, colors, shadowAt].every(v => Number.isInteger(v) && v >= 0) && (lit === 0 || lit === 1) && [1, -1, 0].includes(parity);
  if (!whole) return null;
  const points = data.subarray(HEAD, HEAD + count * 3), end = HEAD + count * 3 + lit * count, last = end + colors * 3;
  const face = data.length < last ? null : readFaceDrawings(data, last);
  if (!face) return null;
  return {
    count, points, lightness: lit ? data.subarray(HEAD + count * 3, end) : null,
    colors: Uint8Array.from(data.subarray(end, last), v => Math.max(0, Math.min(255, Math.round(v)))),
    shadowAt, shadowTint: [...data.subarray(4, 7)].map(v => Math.max(0, Math.min(1, v))), parity, face,
  };
}

const definitions = new WeakMap();
/** What Layout view draws a figure's mesh with, from its definition (`_styk.spatialMesh`): `{count, indices, materials,
 * uvs, textureIndex, textures, flat}` (`uvs` and `textureIndex` null without textures; `textures` each `{src, overlay}`;
 * `face` its 2D face (layout-face.mjs faceDefinition) or null; `flat` marks the triangles of toon groups that are never shaded, or is null), or null without a mesh. Read once for
 * each mesh object. */
export function meshDefinition(figure) {
  const mesh = figure?._styk?.spatialMesh;
  if (!mesh || typeof mesh !== 'object' || !Array.isArray(mesh.positions) || !Array.isArray(mesh.indices)) return null;
  if (definitions.has(mesh)) return definitions.get(mesh);
  const triangles = mesh.indices.length / 3, textured = Array.isArray(mesh.textures) && mesh.uvs?.length === triangles * 6 && mesh.textureIndex?.length === triangles;
  const out = {
    count: mesh.positions.length / 3,
    indices: Uint32Array.from(mesh.indices), materials: Uint16Array.from(mesh.materials ?? []),
    uvs: textured ? Float32Array.from(mesh.uvs) : null, textureIndex: textured ? Int32Array.from(mesh.textureIndex) : null,
    textures: textured ? mesh.textures.map(t => ({src: t.src, overlay: t.overlay === true})) : [],
    flat: null, face: textured ? faceDefinition(mesh) : null,
  };
  // Toon groups that are never shaded (`toon.flat`, group indices; each group a run of triangles, styk-eval ToonPlan).
  if (Array.isArray(mesh.toon?.flat) && Array.isArray(mesh.groups)) {
    out.flat = new Uint8Array(triangles);
    for (const g of mesh.toon.flat) {
      const {start, count} = mesh.groups[g] ?? {};
      if (Number.isInteger(start) && Number.isInteger(count)) out.flat.fill(1, Math.max(0, start), Math.min(triangles, start + count));
    }
  }
  definitions.set(mesh, out);
  return out;
}

/** The matrix (column by column, as every matrix here) that applies `b`, then `a`. */
export function multiply(a, b) {
  const out = new Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return out;
}

/** An affine map of points (`at([x, y, z])`) as a matrix. */
export function affine(at) {
  const o = at([0, 0, 0]), columns = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map(axis => at(axis).map((v, i) => v - o[i]));
  return [...columns.flatMap(c => [...c, 0]), ...o, 1];
}

/**
 * What takes the vertices of a posed mesh (readPosedMesh) into Layout space, as layout-scene.mjs places its figure's layer:
 * at Distance `distance`, its artwork's view at rest centred on `anchor`, for the scene camera `cam` (sceneCamera). A
 * point's depth stands it in front of its layer's plane, scaled as the layer's card is.
 */
export function placeMatrix({distance: d, anchor, cam}) {
  const [cx, cy] = cam.centre, u = cam.unit;
  return [d / u, 0, 0, 0, 0, -d / u, 0, 0, 0, 0, d / u, 0, (cx - d * anchor[0]) / u, -(cy - d * anchor[1]) / u, 1 - d, 1];
}

/** The pieces of triangle `[a, b, c]` lit (`true`) and in shadow (`false`) by its corners' lightness `l` (lit at 0 or
 * more): itself whole when all three agree, else cut where the lightness crosses 0, each piece's corners as weights on
 * the three (`[wa, wb, wc]`), turning the same way as the triangle. */
export function toonPieces([la, lb, lc]) {
  const lit = [la >= 0, lb >= 0, lc >= 0];
  if (lit[0] === lit[1] && lit[1] === lit[2]) return [{lit: lit[0], corners: [[1, 0, 0], [0, 1, 0], [0, 0, 1]]}];
  // Turned so corner `p` is the one alone on its side (keeping the winding): p, q, r.
  const order = lit[0] !== lit[1] && lit[0] !== lit[2] ? [0, 1, 2] : lit[1] !== lit[0] && lit[1] !== lit[2] ? [1, 2, 0] : [2, 0, 1];
  const l = [la, lb, lc], [p, q, r] = order;
  const corner = i => { const w = [0, 0, 0]; w[i] = 1; return w; };
  const cut = (from, to) => { const t = l[from] / (l[from] - l[to]), w = [0, 0, 0]; w[from] = 1 - t; w[to] = t; return w; };
  const pq = cut(p, q), pr = cut(p, r);
  return [
    {lit: lit[p], corners: [corner(p), pq, pr]},
    {lit: lit[q], corners: [pq, corner(q), corner(r)]},
    {lit: lit[q], corners: [pq, corner(r), pr]},
  ];
}

const batches = new WeakMap();
/**
 * The triangles of a 3D figure for the depth pass, in the space its pose is in (placeMatrix takes them into Layout view):
 * `{plain, textured}`, `plain` the faces in their colours as one vertex batch and `textured` `{texture, batch}` with a
 * batch for each texture its faces show (texture: an index of `definition.textures`), from its definition
 * (meshDefinition) and its pose (readPosedMesh). They are the same from every angle, so they are made once a pose, and the
 * graphics card, which keeps them, shows the ones turned toward the eye (the inside of an open part is a face of its own,
 * and an ink outline's shell shows only where it is seen from inside). `makeBatch` is depth-pass.mjs vertexBatch. An overlay
 * texture's faces are drawn in their colour, and its picture on them where it is opaque.
 */
export function meshTriangles({definition, posed, makeBatch}) {
  const made = batches.get(posed);
  if (made?.definition === definition) return made.triangles;
  const {indices, materials, uvs, textureIndex, textures} = definition, {points, lightness} = posed;
  const plain = makeBatch(), pictures = new Map(), white = [255, 255, 255], shadowTint = posed.shadowTint.map(c => Math.round(c * 255));
  const colors = Array.from({length: posed.colors.length / 3}, (_, m) => [...posed.colors.subarray(m * 3, m * 3 + 3)]), black = [0, 0, 0];
  const whole = [{lit: true, corners: [[1, 0, 0], [0, 1, 0], [0, 0, 1]]}];
  // A pose with no way round (a flattened figure) shows none.
  for (let t = 0; t < (posed.parity ? indices.length / 3 : 0); t++) {
    const a = indices[t * 3], b = indices[t * 3 + 1], c = indices[t * 3 + 2];
    const m = materials[t] ?? 0, slot = textureIndex ? textureIndex[t] : -1, texture = slot >= 0 ? textures[slot] : null;
    const pieces = lightness && !definition.flat?.[t] ? toonPieces([lightness[a], lightness[b], lightness[c]]) : whole;
    for (const {lit, corners} of pieces) {
      const color = colors[lit ? m : m + posed.shadowAt] ?? black;
      // A picture shows as it is lit: as it is where lit, times the shadow's tint in shadow.
      let batch = null;
      if (texture && !(batch = pictures.get(slot))) pictures.set(slot, batch = makeBatch({textured: true}));
      for (const w of corners) {
        // A corner of the face, or a point of a shadow cut (the cut is a straight line on the face in 3D).
        const at = k => w[0] * points[a * 3 + k] + w[1] * points[b * 3 + k] + w[2] * points[c * 3 + k];
        const x = at(0), y = at(1), z = at(2);
        if (!texture || texture.overlay) plain.push(x, y, z, color);
        if (batch) {
          const uv = k => w[0] * uvs[t * 6 + k] + w[1] * uvs[t * 6 + 2 + k] + w[2] * uvs[t * 6 + 4 + k];
          batch.push(x, y, z, lit ? white : shadowTint, 255, uv(0), uv(1));
        }
      }
    }
  }
  const triangles = {plain: plain.done(), textured: [...pictures].sort((p, q) => p[0] - q[0]).map(([texture, batch]) => ({texture, batch: batch.done()}))};
  batches.set(posed, {definition, triangles});
  return triangles;
}

/** Whether two poses (readPosedMesh) of a figure show the same: one that keeps still from frame to frame keeps the
 * triangles made for it. */
export function samePose(a, b) {
  const same = (p, q) => p === q || (p !== null && q !== null && p.length === q.length && p.every((v, i) => v === q[i]));
  return a.count === b.count && a.parity === b.parity && a.shadowAt === b.shadowAt && same(a.shadowTint, b.shadowTint) && same(a.colors, b.colors)
    && same(a.points, b.points) && same(a.lightness, b.lightness) && JSON.stringify(a.face) === JSON.stringify(b.face);
}

/** How near Layout view's eye a picture's quad is cut off (its camera draws nothing nearer than .02, viewport.mjs). */
const QUAD_NEAR = .03;

/** A picture as a quad for the depth pass: its corners `tl`, `tr`, `bl` in Layout space (the fourth is found), seen
 * through `frame`, at `opacity`. What is behind Layout view's eye is cut off (Layout view inside a card's reach still
 * shows the rest of it); null when none of it is in front. Its texture coordinates keep within the picture (the depth
 * pass repeats them). */
export function pictureQuad({tl, tr, bl}, frame, width, height, opacity, makeBatch) {
  const br = [0, 1, 2].map(i => tr[i] + bl[i] - tl[i]), edge = 1 - 1e-5;
  let polygon = [[tl, 0, edge], [tr, edge, edge], [br, edge, 0], [bl, 0, 0]];
  // How far in front of the eye a point is, along its line of sight (affine, so the cut is exact); always in front in a
  // flat view.
  const ahead = frame.ortho || !frame.eye ? () => Infinity : p => (frame.eye[0] - p[0]) * frame.back[0] + (frame.eye[1] - p[1]) * frame.back[1] + (frame.eye[2] - p[2]) * frame.back[2];
  if (polygon.some(([p]) => ahead(p) < QUAD_NEAR)) {
    const kept = [];
    polygon.forEach((a, i) => {
      const b = polygon[(i + 1) % polygon.length], [da, db] = [ahead(a[0]) - QUAD_NEAR, ahead(b[0]) - QUAD_NEAR];
      if (da >= 0) kept.push(a);
      if ((da >= 0) !== (db >= 0)) {
        const t = da / (da - db), at = (x, y) => x + (y - x) * t;
        kept.push([a[0].map((v, k) => at(v, b[0][k])), at(a[1], b[1]), at(a[2], b[2])]);
      }
    });
    polygon = kept;
  }
  if (polygon.length < 3) return null;
  const corners = polygon.map(([p, u, v]) => ({p: frame.project(p), u, v}));
  if (corners.some(c => !c.p.ok)) return null;
  const a = Math.round(Math.max(0, Math.min(1, opacity)) * 255), out = makeBatch({textured: true});
  for (let i = 1; i + 1 < corners.length; i++) {
    for (const {p, u, v} of [corners[0], corners[i], corners[i + 1]]) out.push(p.x / width * 2 - 1, 1 - p.y / height * 2, p.d, [255, 255, 255], a, u, v, p.w);
  }
  return out.done();
}

/** Where on screen a figure's mesh shows, for picking: the bounding box of its vertices (`points`, three numbers each)
 * placed by `matrix` (into clip space) in a view `width` × `height` pixels wide, as four corners, or null when none is in
 * front of Layout view's eye. */
export function meshBox(points, matrix, width, height) {
  const m = matrix;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < points.length; i += 3) {
    const x = points[i], y = points[i + 1], z = points[i + 2], w = m[3] * x + m[7] * y + m[11] * z + m[15];
    // In front of the eye: not cut off by the near plane.
    if (m[2] * x + m[6] * y + m[10] * z + m[14] < -w || !(w > 0)) continue;
    const u = (m[0] * x + m[4] * y + m[8] * z + m[12]) / w, v = (m[1] * x + m[5] * y + m[9] * z + m[13]) / w;
    if (u < x0) x0 = u;
    if (u > x1) x1 = u;
    if (v < y0) y0 = v;
    if (v > y1) y1 = v;
  }
  if (!(x0 <= x1)) return null;
  const [left, right] = [x0, x1].map(u => (u + 1) / 2 * width), [top, bottom] = [y1, y0].map(v => (1 - v) / 2 * height);
  return [{x: left, y: top}, {x: right, y: top}, {x: right, y: bottom}, {x: left, y: bottom}];
}

/** A texture's picture from its data URL, decoded as an image: the app's content policy lets images load data URLs, not
 * fetch() (tests/shell-contract.test.mjs). */
function decodePicture(src) {
  const img = new Image();
  img.src = src;
  return img.decode().then(() => img);
}

/**
 * The pictures of 3D figures' textures, made from their `src` (a data URL) once each and kept while they are drawn:
 * `get(src)` answers the picture, or null while it is made (`onReady` then says to draw again). `keep(srcs)` lets go of
 * the others; `clear()` of all.
 */
export function createTextureCache({onReady = () => {}, make = decodePicture} = {}) {
  const pictures = new Map();
  let generation = 0;
  return {
    get(src) {
      let entry = pictures.get(src);
      if (!entry) {
        entry = {picture: null, failed: false};
        pictures.set(src, entry);
        const made = generation;
        Promise.resolve().then(() => make(src)).then(picture => {
          if (made !== generation || pictures.get(src) !== entry) { picture?.close?.(); return; }
          entry.picture = picture; onReady();
        }, error => { entry.failed = true; console.warn('Layout view: a texture could not be read', error); });
      }
      return entry.picture;
    },
    keep(srcs) {
      for (const [src, entry] of pictures) if (!srcs.has(src)) { entry.picture?.close?.(); pictures.delete(src); }
    },
    clear() {
      generation++;
      for (const entry of pictures.values()) entry.picture?.close?.();
      pictures.clear();
    },
    get size() { return pictures.size; },
  };
}
