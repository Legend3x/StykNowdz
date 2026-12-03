/** UV unwrapping for 3D Nowdz (docs/BLENDER-LITE.md, "UV tools").
 *
 * Each method writes `uv` on the chosen faces of a mesh and leaves the others
 * alone; the caller sets `t` (which texture) and wraps the change in an undo
 * step. Faces are split into islands (connected pieces laid flat together),
 * each island is flattened onto a plane, and the islands are packed into the
 * 0..1 square, scaled together so texture detail stays even across the model.
 *
 * - Project from View: the faces as the camera sees them, fitted to the square.
 * - Cube: each face onto the cube side its normal points at most.
 * - Smart UV Project: faces grouped while their normals stay within an angle of
 *   the group's first face, each group flattened along its average normal.
 * - Reset: every face fills the whole square (quads corner to corner).
 * - Unwrap: each connected piece of the faces lies flat in one piece, keeping
 *   its shape (least squares conformal map); see unwrapIslands.
 *
 * `unwrapParts` lays out several parts together (one texture for a whole
 * character): each target is {mesh, faces, points?}, points being the mesh's
 * points in world space so parts of different scale get even texture detail.
 *
 * The UV editor's moves (move, scale, rotate selected corners) are here too. */

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = a => Math.hypot(a[0], a[1], a[2]);
const unit = a => { const l = len(a); return l > 1e-12 ? a.map(v => v / l) : [0, 0, 1]; };

function normalOf(mesh, f) {
  let n = [0, 0, 0];
  for (let i = 0; i < f.v.length; i++) { const a = mesh.verts[f.v[i]], b = mesh.verts[f.v[(i + 1) % f.v.length]]; n = [n[0] + (a[1] - b[1]) * (a[2] + b[2]), n[1] + (a[2] - b[2]) * (a[0] + b[0]), n[2] + (a[0] - b[0]) * (a[1] + b[1])]; }
  return unit(n);
}
const area = (mesh, f) => { let n = [0, 0, 0]; for (let i = 1; i + 1 < f.v.length; i++) { const c = cross(sub(mesh.verts[f.v[i]], mesh.verts[f.v[0]]), sub(mesh.verts[f.v[i + 1]], mesh.verts[f.v[0]])); n = [n[0] + c[0], n[1] + c[1], n[2] + c[2]]; } return len(n) / 2; };
/** Two axes across a plane with normal n (u to the right, v up when n faces you). */
function planeAxes(n) {
  const up = Math.abs(n[1]) > .9 ? [0, 0, -Math.sign(n[1])] : [0, 1, 0];
  const u = unit(cross(up, n)), v = cross(n, u);
  return [u, v];
}

/** Faces connected through shared edges, within `faces` (indices), as arrays. */
function pieces(mesh, faces, joins = () => true) {
  const list = [...faces], inSet = new Set(list), byEdge = new Map(), key = (a, b) => a < b ? `${a},${b}` : `${b},${a}`;
  for (const fi of list) mesh.faces[fi].v.forEach((a, i, v) => { const k = key(a, v[(i + 1) % v.length]); if (!byEdge.has(k)) byEdge.set(k, []); byEdge.get(k).push(fi); });
  const seen = new Set(), out = [];
  for (const start of list) {
    if (seen.has(start)) continue;
    const island = [start]; seen.add(start);
    for (let q = 0; q < island.length; q++) {
      const fi = island[q], v = mesh.faces[fi].v;
      v.forEach((a, i) => { for (const g of byEdge.get(key(a, v[(i + 1) % v.length])) ?? []) if (!seen.has(g) && inSet.has(g) && joins(island[0], g, island)) { seen.add(g); island.push(g); } });
    }
    out.push(island);
  }
  return out;
}

/** Lay islands out in the square: shelves of islands sorted tallest first,
 * every island scaled by the same factor, with a small margin between them.
 * `width` narrows the box (0.5 for the half of a mirrored part); islands in
 * `pinned` start a shelf of their own at the box's left edge, with no margin there. */
export function packIslands(islands, margin = .02, {width = 1, pinned = new Set()} = {}) {
  const boxes = islands.map(corners => {
    let lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
    for (const p of corners) for (let k = 0; k < 2; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); }
    return {corners, lo, w: Math.max(hi[0] - lo[0], 1e-9), h: Math.max(hi[1] - lo[1], 1e-9), pin: pinned.has(corners)};
  });
  if (!boxes.length) return;
  const total = boxes.reduce((s, b) => s + b.w * b.h, 0), maxW = Math.max(...boxes.map(b => b.w));
  const order = [...boxes].sort((p, q) => (q.pin - p.pin) || (q.h - p.h)), left = pinned.size ? 0 : margin;
  // Try shelf widths from tight to loose and keep the layout that fills the box best.
  let best = null;
  for (let k = 0; k <= 12; k++) {
    const shelfW = Math.max(maxW, Math.sqrt(total * width) * (0.8 + k * .1)), gap = margin * Math.sqrt(total);
    let x = 0, y = 0, shelf = 0, usedW = 0; const at = [];
    for (const b of order) {
      if (x > 0 && (b.pin || x + b.w > shelfW)) { x = 0; y += shelf + gap; shelf = 0; }
      at.push([b, x, y]); x += b.w + gap; shelf = Math.max(shelf, b.h); usedW = Math.max(usedW, x - gap);
    }
    const scale = Math.min((width - left - margin) / usedW, (1 - 2 * margin) / (y + shelf));
    if (!best || scale > best.scale) best = {scale, at};
  }
  const s = best.scale;
  for (const [b, x, y] of best.at) for (const p of b.corners) { p[0] = left + (p[0] - b.lo[0] + x) * s; p[1] = margin + (p[1] - b.lo[1] + y) * s; }
}

/** Flatten an island along normal n: one UV per corner, shared points shared. */
function flatten(mesh, island, n, points = mesh.verts) {
  const [u, v] = planeAxes(n), corners = [];
  for (const fi of island) { const f = mesh.faces[fi]; f.uv = f.v.map(i => { const p = points[i], c = [dot(p, u), dot(p, v)]; corners.push(c); return c; }); }
  return corners;
}
/** Turn an island so its widest direction lies along U (fills the square better). */
function upright(corners) {
  let best = null;
  for (let step = 0; step < 18; step++) {
    const a = step * Math.PI / 36, c = Math.cos(a), s = Math.sin(a);
    let lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
    for (const p of corners) { const x = p[0] * c - p[1] * s, y = p[0] * s + p[1] * c; lo = [Math.min(lo[0], x), Math.min(lo[1], y)]; hi = [Math.max(hi[0], x), Math.max(hi[1], y)]; }
    const size = (hi[0] - lo[0]) * (hi[1] - lo[1]);
    if (!best || size < best.size - 1e-12) best = {size, a};
  }
  const c = Math.cos(best.a), s = Math.sin(best.a);
  for (const p of corners) { const x = p[0] * c - p[1] * s, y = p[0] * s + p[1] * c; p[0] = x; p[1] = y; }
}
// ---------- Unwrap: one island per connected piece, laid flat conformally ----------

/** Least squares conformal map (Lévy et al. 2002) of triangles `tris` ([a, b, c] point ids) with
 * `points` in 3D. `pins`: Map id → [u, v]; `onLine`: ids held on u = 0 with v free. Returns
 * Map id → [u, v], or null when the system can't be solved. Solved by Jacobi-preconditioned
 * conjugate gradients on the normal equations, which stay small and sparse for a selection. */
export function conformalMap(points, tris, pins, onLine = new Set()) {
  const ids = [...new Set(tris.flat())], at = new Map(ids.map((id, i) => [id, i])), n = ids.length;
  // Unknown k = 2 * vertex + (0 for u, 1 for v); fixed ones carry their value instead of an index.
  const index = new Int32Array(2 * n).fill(-1), value = new Float64Array(2 * n);
  let free = 0;
  ids.forEach((id, i) => {
    const pin = pins.get(id);
    if (pin) { value[2 * i] = pin[0]; value[2 * i + 1] = pin[1]; return; }
    if (onLine.has(id)) value[2 * i] = 0; else index[2 * i] = free++;
    index[2 * i + 1] = free++;
  });
  if (!free) return new Map(ids.map((id, i) => [id, [value[2 * i], value[2 * i + 1]]]));
  const rows = Array.from({length: free}, () => new Map()), rhs = new Float64Array(free);
  const add = (coef) => {
    let fixed = 0;
    for (const [k, c] of coef) if (index[k] < 0) fixed += c * value[k];
    for (const [k, c] of coef) {
      const i = index[k]; if (i < 0) continue;
      rhs[i] -= c * fixed;
      for (const [k2, c2] of coef) { const j = index[k2]; if (j >= 0) rows[i].set(j, (rows[i].get(j) ?? 0) + c * c2); }
    }
  };
  for (const [a, b, c] of tris) {
    const pa = points[a], e1 = sub(points[b], pa), e2 = sub(points[c], pa), nrm = cross(e1, e2), d = len(nrm), l1 = len(e1);
    if (d < 1e-14 || l1 < 1e-12) continue;
    const x = e1.map(v => v / l1), y = unit(cross(nrm, x));
    const loc = [[0, 0], [l1, 0], [dot(e2, x), dot(e2, y)]], vs = [a, b, c].map(id => at.get(id)), w = 1 / Math.sqrt(d);
    const W = [0, 1, 2].map(j => { const k = loc[(j + 2) % 3], l = loc[(j + 1) % 3]; return [(k[0] - l[0]) * w, (k[1] - l[1]) * w]; });
    add(vs.flatMap((v, j) => [[2 * v, W[j][0]], [2 * v + 1, -W[j][1]]]));
    add(vs.flatMap((v, j) => [[2 * v, W[j][1]], [2 * v + 1, W[j][0]]]));
  }
  const cols = rows.map(r => [Int32Array.from(r.keys()), Float64Array.from(r.values())]);
  const diag = rows.map((r, i) => r.get(i) || 1), mul = (v, out) => { for (let i = 0; i < free; i++) { const [c, x] = cols[i]; let s = 0; for (let k = 0; k < c.length; k++) s += x[k] * v[c[k]]; out[i] = s; } };
  const sol = new Float64Array(free), r = Float64Array.from(rhs), z = r.map((v, i) => v / diag[i]), p = Float64Array.from(z), q = new Float64Array(free);
  let rz = r.reduce((s, v, i) => s + v * z[i], 0);
  const stop = 1e-20 * Math.max(1e-30, rhs.reduce((s, v) => s + v * v, 0));
  for (let it = 0; it < 4 * free + 200 && r.reduce((s, v) => s + v * v, 0) > stop; it++) {
    mul(p, q);
    const pq = p.reduce((s, v, i) => s + v * q[i], 0); if (!(pq > 0)) break;
    const alpha = rz / pq;
    for (let i = 0; i < free; i++) { sol[i] += alpha * p[i]; r[i] -= alpha * q[i]; z[i] = r[i] / diag[i]; }
    const next = r.reduce((s, v, i) => s + v * z[i], 0), beta = next / rz; rz = next;
    for (let i = 0; i < free; i++) p[i] = z[i] + beta * p[i];
  }
  if (!sol.every(Number.isFinite)) return null;
  return new Map(ids.map((id, i) => [id, [0, 1].map(k => (index[2 * i + k] < 0 ? value[2 * i + k] : sol[index[2 * i + k]]))]));
}

const triangles = (mesh, island) => island.flatMap(fi => { const v = mesh.faces[fi].v; return v.slice(1, -1).map((_, i) => [v[0], v[i + 1], v[i + 2]]); });
/** Points on the open border of a piece (edges used by one face of it). */
function borderOf(mesh, island) {
  const uses = new Map(), key = (a, b) => a < b ? `${a},${b}` : `${b},${a}`;
  for (const fi of island) mesh.faces[fi].v.forEach((a, i, v) => { const k = key(a, v[(i + 1) % v.length]); uses.set(k, (uses.get(k) ?? 0) + 1); });
  return new Set([...uses].filter(([, c]) => c === 1).flatMap(([k]) => k.split(',').map(Number)));
}
/** Pins for a piece across the model's middle (x = 0) that its mirror image maps onto themselves, so that on
 * a symmetric piece the one best layout is its own mirror image: its lowest and highest middle points, or where
 * no points lie on the middle (an even number around), the border point and mirror twin farthest apart. Used
 * when they are at least half as far apart as the border's farthest pair; null otherwise. */
function symmetricPins(points, tris, border, tolerance) {
  const [fa, fb] = farPair(points, border), span = len(sub(points[fb], points[fa])), enough = (a, b) => len(sub(points[b], points[a])) >= .5 * span;
  const middle = [...new Set(tris.flat())].filter(id => Math.abs(points[id][0]) <= tolerance).sort((a, b) => points[a][1] - points[b][1]);
  if (middle.length >= 2 && enough(middle[0], middle.at(-1))) return [middle[0], middle.at(-1)];
  const near = Math.max(tolerance, span * 1e-4), list = [...border];
  let best = null, far = 0;
  for (const a of list) {
    if (points[a][0] <= tolerance) continue;
    const twin = list.find(b => Math.hypot(points[b][0] + points[a][0], points[b][1] - points[a][1], points[b][2] - points[a][2]) <= near);
    if (twin !== undefined && points[a][0] * 2 > far) { far = points[a][0] * 2; best = [twin, a]; }
  }
  return best && enough(...best) ? best : null;
}
/** The two points of `ids` farthest apart (two sweeps). */
function farPair(points, ids) {
  const list = [...ids], far = from => list.reduce((b, id) => len(sub(points[id], points[from])) > len(sub(points[b], points[from])) ? id : b, list[0]);
  const a = far(list[0]); return [a, far(a)];
}
/** Turn a laid-out piece so the way up on the model is up in the texture, and size it to its area on the model. */
function settle(uv, points, island, mesh) {
  const ids = [...uv.keys()];
  // Fit world height y ≈ αu + βv + γ; (α, β) is where up points in the texture.
  let su = 0, sv = 0, sy = 0; for (const id of ids) { su += uv.get(id)[0]; sv += uv.get(id)[1]; sy += points[id][1]; }
  su /= ids.length; sv /= ids.length; sy /= ids.length;
  let uu = 0, uvv = 0, vv = 0, uy = 0, vy = 0;
  for (const id of ids) { const [u, v] = uv.get(id), du = u - su, dv = v - sv, dy = points[id][1] - sy; uu += du * du; uvv += du * dv; vv += dv * dv; uy += du * dy; vy += dv * dy; }
  const det = uu * vv - uvv * uvv;
  const turn = det > 1e-18 ? Math.PI / 2 - Math.atan2((uu * vy - uvv * uy) / det, (vv * uy - uvv * vy) / det) : 0;
  let flat = 0; for (const [a, b, c] of triangles(mesh, island)) flat += len(cross(sub(points[b], points[a]), sub(points[c], points[a]))) / 2;
  const turned = new Map(ids.map(id => { const [u, v] = uv.get(id); return [id, [u * Math.cos(turn) - v * Math.sin(turn), u * Math.sin(turn) + v * Math.cos(turn)]]; }));
  let laid = 0; for (const [a, b, c] of triangles(mesh, island)) { const p = turned.get(a), q = turned.get(b), r = turned.get(c); laid += Math.abs((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])) / 2; }
  const k = laid > 1e-18 ? Math.sqrt(flat / laid) : 1;
  for (const p of turned.values()) { p[0] *= k; p[1] *= k; }
  return turned;
}
/** Unwrap islands: each connected piece of the faces lies flat in one piece, keeping its shape
 * (conformal). On a mirrored part (`mirror`, points in world space with the middle at x = 0) a
 * piece reaching the middle keeps its middle points on one straight line, so the piece and its
 * mirrored copy meet there as one face. A closed piece can't lie flat in one piece and falls back
 * to Smart UV Project. Returns [corners, {middle, side}] per island. */
function unwrapIslands(mesh, faces, points, mirror, tolerance = 1e-4) {
  const out = [];
  for (const island of pieces(mesh, faces)) {
    const border = borderOf(mesh, island), tris = triangles(mesh, island);
    const middle = mirror ? new Set([...new Set(tris.flat())].filter(id => Math.abs(points[id][0]) <= tolerance)) : new Set();
    const onMiddle = middle.size >= 2 && [...border].some(id => !middle.has(id));
    let uv = null;
    if (onMiddle) {
      const ends = [...middle].sort((a, b) => points[a][1] - points[b][1]), lo = ends[0], hi = ends.at(-1);
      uv = conformalMap(points, tris, new Map([[lo, [0, 0]], [hi, [0, Math.max(len(sub(points[hi], points[lo])), 1e-6)]]]), middle);
    } else if (border.size >= 2) {
      // The two pins decide how the piece is spread (a least squares conformal map depends on them): on a piece
      // across the model's middle (a face), pins the mirror maps onto themselves, so a symmetric piece lies flat
      // symmetric (symmetricPins); else the two border points farthest apart. Two pins on a diagonal spread a face unevenly.
      const [a, b] = symmetricPins(points, tris, border, tolerance) ?? farPair(points, border);
      uv = conformalMap(points, tris, new Map([[a, [0, 0]], [b, [Math.max(len(sub(points[b], points[a])), 1e-6), 0]]]));
    }
    if (!uv) { for (const corners of islandsOf('smart', {mesh, faces: new Set(island), points})) out.push([corners, {middle: false}]); continue; }
    if (onMiddle) {
      // The pins already stand it upright with the middle on u = 0; only its size changes.
      let flat = 0, laid = 0;
      for (const [a, b, c] of tris) { flat += len(cross(sub(points[b], points[a]), sub(points[c], points[a]))) / 2; const p = uv.get(a), q = uv.get(b), r = uv.get(c); laid += Math.abs((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])) / 2; }
      const k = laid > 1e-18 ? Math.sqrt(flat / laid) : 1; for (const p of uv.values()) { p[0] *= k; p[1] *= k; }
    } else uv = settle(uv, points, island, mesh);
    for (const fi of island) { const f = mesh.faces[fi]; f.uv = f.v.map(i => uv.get(i)); }
    let side = 0; if (onMiddle) for (const p of uv.values()) side += p[0];
    out.push([[...uv.values()], {middle: onMiddle, side: Math.sign(side) || 1}]);
  }
  return out;
}

/** Mark Seam (Blender's): Unwrap cuts the surface open along seam edges (`mesh.vdata.seam`), so a tube such as a
 * sleeve, a leg or a hair strand cut along its length lies flat in one strip. Each point on a seam gets one copy per
 * side: the corners around it are joined across the edges that are not seams, and every group past the first takes a
 * new point at the same place. Returns a stand-in {mesh, points} (the same face indices, `faces` renumbered onto the
 * copies) for unwrapIslands, or null when no seam touches `faces`. */
export function cutAtSeams(mesh, faces, points = mesh.verts) {
  const seam = mesh.vdata?.seam;
  if (!seam || !Object.keys(seam).length) return null;
  const key = (a, b) => a < b ? `${a},${b}` : `${b},${a}`, up = new Map();
  const find = x => { while (up.get(x) !== x) { up.set(x, up.get(up.get(x))); x = up.get(x); } return x; };
  const join = (x, y) => { const a = find(x), b = find(y); if (a !== b) up.set(b, a); };
  const byEdge = new Map();
  let cut = false;
  for (const fi of faces) mesh.faces[fi].v.forEach((a, k, v) => {
    up.set(`${fi}:${k}`, `${fi}:${k}`);
    const b = v[(k + 1) % v.length], e = key(a, b);
    if (seam[e]) { cut = true; return; }
    if (!byEdge.has(e)) byEdge.set(e, []);
    byEdge.get(e).push({fi, at: {[a]: k, [b]: (k + 1) % v.length}});
  });
  if (!cut) return null;
  for (const [e, list] of byEdge) for (const point of e.split(',')) for (const other of list.slice(1)) join(`${list[0].fi}:${list[0].at[point]}`, `${other.fi}:${other.at[point]}`);
  const verts = points.slice(), idOf = new Map(), first = new Map(), out = mesh.faces.slice();
  for (const fi of faces) {
    const f = mesh.faces[fi];
    out[fi] = {...f, v: f.v.map((a, k) => {
      const group = find(`${fi}:${k}`);
      if (!idOf.has(group)) { if (!first.has(a)) { first.set(a, group); idOf.set(group, a); } else { idOf.set(group, verts.length); verts.push(points[a]); } }
      return idOf.get(group);
    })};
  }
  return {mesh: {...mesh, verts, faces: out}, points: verts};
}

/** The faces Straighten lays out from a UV selection (`selected`: "face:corner" ids): the faces of `faces` with every
 * corner selected, or all of `faces` when nothing is selected. Null when points are selected but no whole face is, so
 * a few picked points never straighten the whole layout. */
export function straightenFaces(mesh, faces, selected) {
  const shown = new Set(faces);
  if (!selected.size) return shown;
  const picked = new Set([...selected].map(id => Number(id.split(':')[0])).filter(fi => shown.has(fi) && mesh.faces[fi].v.every((_, k) => selected.has(`${fi}:${k}`))));
  return picked.size ? picked : null;
}

/** Follow Active Quads (Blender's, Length Average): the quads of `faces` laid out as a straight grid, so a strip of
 * quads (a sleeve or a hair strand cut open with a seam) becomes neat rows and columns. It starts from the quad whose
 * UVs are closest to a rectangle (the largest when none has UVs yet) and squares it, keeping its place, size and which
 * way it faces; each quad across an edge from a laid one continues that grid, its rows as long as the model's edges
 * are. Seams stop it, and faces that are not quads keep their UVs. A grid reaching past the texture's square is
 * shrunk into it. `points`: world positions, for the edges' lengths. Returns the number of quads laid. */
export function followQuads(mesh, faces, points = mesh.verts) {
  const quads = [...faces].filter(fi => mesh.faces[fi].v.length === 4);
  if (!quads.length) return 0;
  const seam = mesh.vdata?.seam ?? {}, key = (a, b) => a < b ? `${a},${b}` : `${b},${a}`, dist = (a, b) => len(sub(points[a], points[b]));
  const square = fi => {
    const u = mesh.faces[fi].uv; if (!u) return -2;
    let worst = 0;
    for (let k = 0; k < 4; k++) { const p = u[k], q = u[(k + 1) % 4], r = u[(k + 3) % 4], e1 = [q[0] - p[0], q[1] - p[1]], e2 = [r[0] - p[0], r[1] - p[1]], l = Math.hypot(...e1) * Math.hypot(...e2); worst = Math.max(worst, l > 1e-12 ? Math.abs(e1[0] * e2[0] + e1[1] * e2[1]) / l : 1); }
    return -worst;
  };
  const size = fi => { const v = mesh.faces[fi].v; return len(cross(sub(points[v[2]], points[v[0]]), sub(points[v[3]], points[v[1]]))); };
  const start = quads.reduce((best, fi) => { const a = square(fi), b = square(best); return a > b + 1e-9 || (Math.abs(a - b) <= 1e-9 && size(fi) > size(best)) ? fi : best; });
  // The start square: sides as long as the model's (averaged), as large in the texture as it was, facing as it did.
  const v = mesh.faces[start].v, width = (dist(v[0], v[1]) + dist(v[2], v[3])) / 2 || 1e-6, height = (dist(v[1], v[2]) + dist(v[3], v[0])) / 2 || 1e-6;
  const old = mesh.faces[start].uv;
  let centre = [.5, .5], k = .25 / Math.max(width, height), e1 = [1, 0], e2 = [0, 1];
  if (old) {
    centre = old.reduce((c, p) => [c[0] + p[0] / 4, c[1] + p[1] / 4], [0, 0]);
    const laid = Math.abs((old[2][0] - old[0][0]) * (old[3][1] - old[1][1]) - (old[2][1] - old[0][1]) * (old[3][0] - old[1][0])) / 2;
    if (laid > 1e-12) k = Math.sqrt(laid / (width * height));
    const d = [old[1][0] - old[0][0], old[1][1] - old[0][1]];
    e1 = Math.abs(d[0]) >= Math.abs(d[1]) ? [Math.sign(d[0]) || 1, 0] : [0, Math.sign(d[1]) || 1];
    const across = [old[3][0] - old[0][0], old[3][1] - old[0][1]], turn = [-e1[1], e1[0]];
    e2 = across[0] * turn[0] + across[1] * turn[1] >= 0 ? turn : [-turn[0], -turn[1]];
  }
  const W = width * k, H = height * k, p0 = [centre[0] - e1[0] * W / 2 - e2[0] * H / 2, centre[1] - e1[1] * W / 2 - e2[1] * H / 2];
  const at = (p, a, b) => [p[0] + e1[0] * a + e2[0] * b, p[1] + e1[1] * a + e2[1] * b];
  const uv = new Map([[start, [p0, at(p0, W, 0), at(p0, W, H), at(p0, 0, H)]]]);
  const byEdge = new Map();
  for (const fi of quads) mesh.faces[fi].v.forEach((a, i, w) => { const e = key(a, w[(i + 1) % 4]); if (!byEdge.has(e)) byEdge.set(e, []); byEdge.get(e).push(fi); });
  for (const queue = [start], seen = new Set([start]); queue.length;) {
    const fi = queue.shift(), w = mesh.faces[fi].v, laid = uv.get(fi);
    for (let i = 0; i < 4; i++) {
      const a = w[i], b = w[(i + 1) % 4], e = key(a, b); if (seam[e]) continue;
      for (const next of byEdge.get(e) ?? []) {
        if (seen.has(next)) continue;
        const n = mesh.faces[next].v, ia = n.indexOf(a), ib = n.indexOf(b);
        // a and b's other neighbours: back in the laid quad, ahead in the next one.
        const backA = w[(i + 3) % 4], backB = w[(i + 2) % 4], aheadA = n[(ia + 4 - (ib === (ia + 1) % 4 ? 1 : -1)) % 4], aheadB = n[(ib + 4 + (ib === (ia + 1) % 4 ? 1 : -1)) % 4];
        const ua = laid[i], ub = laid[(i + 1) % 4], sa = sub2(ua, laid[(i + 3) % 4]), sb = sub2(ub, laid[(i + 2) % 4]);
        const back = dist(a, backA) + dist(b, backB), ahead = dist(a, aheadA) + dist(b, aheadB), ratio = back > 1e-12 ? ahead / back : 1;
        const place = new Map([[a, ua.slice()], [b, ub.slice()], [aheadA, [ua[0] + sa[0] * ratio, ua[1] + sa[1] * ratio]], [aheadB, [ub[0] + sb[0] * ratio, ub[1] + sb[1] * ratio]]]);
        if (place.size !== 4) continue;
        uv.set(next, n.map(x => place.get(x))); seen.add(next); queue.push(next);
      }
    }
  }
  // Keep it on the texture: shrink a grid reaching past the square into it.
  let lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
  for (const list of uv.values()) for (const p of list) { lo = [Math.min(lo[0], p[0]), Math.min(lo[1], p[1])]; hi = [Math.max(hi[0], p[0]), Math.max(hi[1], p[1])]; }
  if (lo[0] < 0 || lo[1] < 0 || hi[0] > 1 || hi[1] > 1) {
    const s = Math.min(1, .98 / Math.max(hi[0] - lo[0], hi[1] - lo[1], 1e-9)), o = [.01 + Math.max(0, (.98 - (hi[0] - lo[0]) * s) / 2), .01 + Math.max(0, (.98 - (hi[1] - lo[1]) * s) / 2)];
    for (const list of uv.values()) for (const p of list) { p[0] = o[0] + (p[0] - lo[0]) * s; p[1] = o[1] + (p[1] - lo[1]) * s; }
  }
  for (const [fi, list] of uv) mesh.faces[fi].uv = list.map(p => [p[0], p[1]]);
  return uv.size;
}
const sub2 = (p, q) => [p[0] - q[0], p[1] - q[1]];

/** Align (Blender's UV Align X / Align Y): the corners (`ids`, "face:corner") take one u (`axis` 0, a column) or
 * one v (`axis` 1, a row), their middle. */
export function alignCorners(mesh, ids, axis) {
  const list = cornerList(mesh, ids); if (list.length < 2) return false;
  let lo = Infinity, hi = -Infinity;
  for (const [, , p] of list) { lo = Math.min(lo, p[axis]); hi = Math.max(hi, p[axis]); }
  const middle = (lo + hi) / 2;
  for (const [fi, k, p] of list) { const q = p.slice(); q[axis] = middle; mesh.faces[fi].uv[k] = q; }
  return true;
}

/** Shared corner arrays are fine while packing; each face then gets its own copies. */
function detach(mesh, faces) { for (const fi of faces) { const f = mesh.faces[fi]; if (f.uv) f.uv = f.uv.map(p => [p[0], p[1]]); } }

/** Islands of one target for a method (unpacked corner arrays, shared within each island). */
function islandsOf(kind, {mesh, faces, points = mesh.verts}, {angle = 66, project} = {}) {
  const view = {verts: points, faces: mesh.faces};
  if (kind === 'cube') {
    const side = fi => { const n = normalOf(view, mesh.faces[fi]), a = n.map(Math.abs), k = a[0] >= a[1] && a[0] >= a[2] ? 0 : a[1] >= a[2] ? 1 : 2; return [k, Math.sign(n[k]) || 1]; };
    return pieces(mesh, faces, (seed, g) => String(side(seed)) === String(side(g))).map(island => { const [k, s] = side(island[0]), n = [0, 0, 0]; n[k] = s; return flatten(mesh, island, n, points); });
  }
  if (kind === 'smart') {
    const limit = Math.cos(angle * Math.PI / 180), normals = new Map([...faces].map(fi => [fi, normalOf(view, mesh.faces[fi])]));
    return pieces(mesh, faces, (seed, g) => dot(normals.get(seed), normals.get(g)) >= limit).map(island => {
      let n = [0, 0, 0]; for (const fi of island) { const w = area(view, mesh.faces[fi]), m = normals.get(fi); n = [n[0] + m[0] * w, n[1] + m[1] * w, n[2] + m[2] * w]; }
      const corners = flatten(mesh, island, unit(len(n) > 1e-12 ? n : normals.get(island[0])), points);
      upright(corners); return corners;
    });
  }
  if (kind === 'view') {
    const corners = [];
    for (const fi of faces) { const f = mesh.faces[fi]; f.uv = f.v.map(i => { const [x, y] = project(points[i]); const c = [x, -y]; corners.push(c); return c; }); }
    return [corners];
  }
  throw new Error(`Unknown unwrap method ${kind}`);
}
/** Unwrap several targets ({mesh, faces, points?, mirror?, mirrorU?}) into one square. Project
 * from View keeps all of them as one picture; the others pack every island. `unwrap` is Blender's
 * Unwrap: one island per connected piece (see unwrapIslands).
 *
 * A single target with `mirrorU` (Blender's Mirror U: the mirrored copy reads its UVs at 1 - u)
 * is laid out in the right half of the square, so the copy fills the left half: pieces reaching
 * the middle stand on u = 0.5, and one whose half lies on the left of its middle line is placed
 * by its reflection and reflected back, so it and its copy make one face across the middle. */
export function unwrapParts(kind, targets, {angle = 66, margin = .02, project} = {}) {
  if (kind === 'reset') { for (const t of targets) resetUVs(t.mesh, t.faces); return; }
  const half = targets.length === 1 && targets[0].mirrorU;
  let islands, pinned = new Set(), flipped = [];
  if (kind === 'quads') { for (const t of targets) followQuads(t.mesh, t.faces, t.points ?? t.mesh.verts); return; }
  if (kind === 'unwrap') {
    // Seams cut the surface open first (cutAtSeams); the laid UVs go back on the model's own faces.
    const laid = targets.flatMap(t => {
      const cut = cutAtSeams(t.mesh, t.faces, t.points ?? t.mesh.verts);
      const out = unwrapIslands(cut?.mesh ?? t.mesh, t.faces, cut?.points ?? t.points ?? t.mesh.verts, Boolean(t.mirror));
      if (cut) for (const fi of t.faces) t.mesh.faces[fi].uv = cut.mesh.faces[fi].uv;
      return out;
    });
    islands = laid.map(([corners]) => corners);
    if (half) for (const [corners, {middle, side}] of laid) {
      if (!middle) continue;
      pinned.add(corners);
      if (side < 0) { for (const p of corners) p[0] = -p[0]; flipped.push(corners); }
    }
  } else islands = targets.flatMap(t => islandsOf(kind, t, {angle, project}));
  if (kind === 'view') islands = [islands.flat()];
  packIslands(islands, margin, half ? {width: .5, pinned} : {});
  if (half) {
    for (const corners of islands) for (const p of corners) p[0] += .5;
    for (const corners of flipped) for (const p of corners) p[0] = 1 - p[0];
  }
  for (const t of targets) detach(t.mesh, t.faces);
}
/** Cube projection: faces onto the cube side their normal points at most, islands packed. */
export const cubeProject = (mesh, faces) => unwrapParts('cube', [{mesh, faces}]);
/** Smart UV Project: faces join an island while their normal stays within
 * `angle` degrees of the island's first face; each island lies flat along its
 * average normal, turned to fill its box, then all are packed. */
export const smartProject = (mesh, faces, options = {}) => unwrapParts('smart', [{mesh, faces}], options);
/** Project from View: `project` maps a point to the screen ([x, y], y down), and
 * the faces are fitted to the square as the camera sees them (keeping shape). */
export const projectFromView = (mesh, faces, project, options = {}) => unwrapParts('view', [{mesh, faces}], {...options, project});
/** Reset: each face fills the square on its own (quads corner to corner, others as a regular shape). */
export function resetUVs(mesh, faces) {
  for (const fi of faces) {
    const f = mesh.faces[fi], n = f.v.length;
    f.uv = n === 4 ? [[0, 0], [1, 0], [1, 1], [0, 1]] : f.v.map((_, i) => { const a = -Math.PI / 2 - Math.PI / n + i * 2 * Math.PI / n; return [.5 + .5 * Math.cos(a), .5 + .5 * Math.sin(a)]; });
  }
}

// ---------- the UV editor's selection and moves ----------

/** Corner ids ("face:corner") of `faces` whose UV is within `eps` of `uv` and,
 * with `point`, that belong to the same mesh point (Blender's shared location). */
export function cornersAt(mesh, faces, uv, eps = 1e-6) {
  const out = [];
  for (const fi of faces) { const f = mesh.faces[fi]; f.uv?.forEach((p, k) => { if (Math.abs(p[0] - uv[0]) <= eps && Math.abs(p[1] - uv[1]) <= eps) out.push(`${fi}:${k}`); }); }
  return out;
}
/** Every corner joined to `corners` through UV edges (Select linked, L). */
export function linkedCorners(mesh, faces, corners) {
  const at = (fi, k) => mesh.faces[fi].uv[k], key = (fi, k) => `${mesh.faces[fi].v[k]}@${at(fi, k).map(x => x.toFixed(6))}`;
  // Corners sharing a point and a UV are one UV point; a face joins its points together.
  const groups = new Map(), byPoint = new Map();
  for (const fi of faces) { const f = mesh.faces[fi]; if (!f.uv) continue; f.uv.forEach((_, k) => { const g = key(fi, k); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(`${fi}:${k}`); byPoint.set(`${fi}:${k}`, g); }); }
  const seen = new Set(), queue = [...corners].map(c => byPoint.get(c)).filter(Boolean);
  queue.forEach(g => seen.add(g));
  for (let q = 0; q < queue.length; q++) for (const c of groups.get(queue[q])) {
    const fi = Number(c.split(':')[0]);
    mesh.faces[fi].uv.forEach((_, k) => { const g = key(fi, k); if (!seen.has(g)) { seen.add(g); queue.push(g); } });
  }
  return new Set([...seen].flatMap(g => groups.get(g)));
}
/** The UVs of corner ids, as [face, corner, uv] for moving. */
export function cornerList(mesh, ids) {
  return [...ids].map(id => { const [fi, k] = id.split(':').map(Number); return [fi, k, mesh.faces[fi]?.uv?.[k]]; }).filter(([, , uv]) => uv);
}
/** Middle of the selected corners' UVs. */
export function cornerCentre(mesh, ids) {
  const list = cornerList(mesh, ids); if (!list.length) return [0, 0];
  let lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
  for (const [, , p] of list) { lo = [Math.min(lo[0], p[0]), Math.min(lo[1], p[1])]; hi = [Math.max(hi[0], p[0]), Math.max(hi[1], p[1])]; }
  return [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2];
}
/** Move, scale or rotate corners from their starting UVs (`start`: Map id → [u, v]). */
export function transformCorners(mesh, start, {move = [0, 0], scale = [1, 1], angle = 0, pivot = [0, 0]} = {}) {
  const c = Math.cos(angle), s = Math.sin(angle);
  for (const [id, p] of start) {
    const [fi, k] = id.split(':').map(Number), f = mesh.faces[fi]; if (!f?.uv?.[k]) continue;
    let x = (p[0] - pivot[0]) * scale[0], y = (p[1] - pivot[1]) * scale[1];
    [x, y] = [x * c - y * s, x * s + y * c];
    f.uv[k] = [x + pivot[0] + move[0], y + pivot[1] + move[1]];
  }
}
