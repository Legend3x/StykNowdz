/** Toon tones in 3D Nowdz's preview, cut as the stage cuts them (styk-eval toon.rs; docs/BLENDER-LITE.md "Toon look").
 *
 * Each corner of a screen polygon carries `vals`: its lightness (how much it faces the light, its painted shadow
 * added), its distances past the rim light's and the shine's cut-offs, and its position (x, y, z) for the shadows cast
 * onto it. A polygon is split along every line where its tone changes: first the shadows cast on it, then its
 * lightness steps (one cut-off, or four for a soft edge), then in its lit part the shine and the rim, and in its
 * shadow the deep shadow. Everything here is pure. */
import {toonLevels, shadowColor, rimColor, shineColor, softColor, SOFT_STEPS, RIM_LIFT, SHINE_LIFT} from '../toon-shading.mjs';

/** The order of `vals`. */
export const VAL = Object.freeze({light: 0, rim: 1, shine: 2, x: 3, y: 4, z: 5});

/** Split a screen polygon by per-corner values (≥ 0 lit, < 0 shadow) along the
 * line where the value is 0. Returns [[points, lit], ...]. */
export function splitByShadow(pts, side) {
  if (side.every(v => v >= 0)) return [[pts, true]];
  if (side.every(v => v < 0)) return [[pts, false]];
  const lit = [], dark = [];
  for (let i = 0; i < pts.length; i++) {
    const j = (i + 1) % pts.length, a = side[i], b = side[j];
    (a >= 0 ? lit : dark).push(pts[i]);
    if ((a >= 0) !== (b >= 0)) {
      const t = a / (a - b), p = {x: pts[i].x + (pts[j].x - pts[i].x) * t, y: pts[i].y + (pts[j].y - pts[i].y) * t, d: pts[i].d + (pts[j].d - pts[i].d) * t};
      // Textured corners: UVs and eye distance follow the cut with perspective (1/w is affine on screen).
      if (pts[i].uv && pts[j].uv) {
        const ia = 1 / (pts[i].w ?? 1), ib = 1 / (pts[j].w ?? 1), iw = ia + (ib - ia) * t;
        p.uv = [0, 1].map(k => (pts[i].uv[k] * ia + (pts[j].uv[k] * ib - pts[i].uv[k] * ia) * t) / iw); p.w = 1 / iw;
      }
      // Toon values follow the cut too.
      if (pts[i].vals && pts[j].vals) p.vals = pts[i].vals.map((v, k) => v + (pts[j].vals[k] - v) * t);
      lit.push(p); dark.push(p);
    }
  }
  return [[lit, true], [dark, false]];
}

/** The tone of a point (toon.rs `Lightness::tone`): 'lit', 'shine', 'rim', 'soft0'..'soft2', 'shadow' or 'deep'.
 * `look`: {threshold, soft, deep, rim, shine} as the stage gets them (null for what is off). */
export function toneOf(look, light, rim, shine, shiny) {
  const levels = toonLevels(look.threshold, look.soft ?? 0), below = levels.filter(level => light < level).length;
  if (!below) return shiny && look.shine !== null && shine >= 0 ? 'shine' : look.rim !== null && rim >= 0 ? 'rim' : 'lit';
  if (below < levels.length) return `soft${below - 1}`;
  return look.deep !== null && light < Math.min(look.deep, levels[levels.length - 1]) ? 'deep' : 'shadow';
}

/** Split along the points' value `at` offset by `offset`: [[at or past], [short of it]]. */
function split(pts, at, offset = 0, plane = null) {
  const values = pts.map(p => plane ? plane[0] * p.vals[VAL.x] + plane[1] * p.vals[VAL.y] + plane[2] * p.vals[VAL.z] - plane[3] : p.vals[at] - offset);
  const parts = splitByShadow(pts, values);
  return [parts.find(([, past]) => past)?.[0] ?? [], parts.find(([, past]) => !past)?.[0] ?? []];
}

/** A screen polygon (corners carrying `vals`) cut into its tones: [[points, tone], ...]. `casts` are the planes of the
 * shadows that may fall on it ([[side, side, side, face], ...], each [nx, ny, nz, offset], ≥ 0 inside). `flat`: a part
 * with Shadows off, evenly lit but for the shadows cast on it. */
export function toonParts(pts, look, shiny, casts = [], flat = false) {
  const out = [], levels = toonLevels(look.threshold, look.soft ?? 0);
  let free = [pts];
  const cast = [];
  for (const planes of casts) {
    const next = [];
    for (const piece of free) {
      let rest = piece;
      for (const plane of planes) {
        const [inside, outside] = split(rest, 0, 0, plane);
        if (outside.length >= 3) next.push(outside);
        rest = inside;
        if (rest.length < 3) break;
      }
      if (rest.length >= 3) cast.push(rest);
    }
    free = next;
  }
  // A part with Shadows off: evenly lit, with only the shadows cast on it.
  if (flat) return [...free.map(piece => [piece, 'lit']), ...cast.map(piece => [piece, 'shadow'])];
  const shadowed = cast;
  for (const piece of free) {
    let rest = piece;
    for (let i = 0; i < levels.length && rest.length >= 3; i++) {
      const [above, below] = split(rest, VAL.light, levels[i]);
      if (i === 0) lit(above);
      else if (above.length >= 3) out.push([above, `soft${i - 1}`]);
      rest = below;
    }
    if (rest.length >= 3) shadowed.push(rest);
  }
  const deep = look.deep !== null ? Math.min(look.deep, levels[levels.length - 1]) : null;
  for (const piece of shadowed) {
    if (deep === null) { out.push([piece, 'shadow']); continue; }
    const [shallow, deepest] = split(piece, VAL.light, deep);
    out.push([shallow, 'shadow'], [deepest, 'deep']);
  }
  return out.filter(([poly]) => poly.length >= 3);
  function lit(part) {
    if (shiny && look.shine !== null) { const [glint, rest] = split(part, VAL.shine); out.push([glint, 'shine']); part = rest; }
    if (look.rim !== null) { const [rimmed, plain] = split(part, VAL.rim); out.push([rimmed, 'rim']); part = plain; }
    out.push([part, 'lit']);
  }
}

/** A palette colour in a tone (toon.rs `ToonPlan::tone_color`). */
export function toneColor(look, tone, rgb) {
  const shadow = () => shadowColor(rgb, look.strength, look.shade);
  if (tone === 'lit') return rgb;
  if (tone === 'shadow') return shadow();
  if (tone === 'deep') return shadowColor(shadow(), look.strength, look.shade);
  if (tone === 'rim') return rimColor(rgb);
  if (tone === 'shine') return shineColor(rgb);
  return softColor(rgb, shadow(), SOFT_STEPS[Number(tone.slice(4))]);
}

/** A textured face in a tone: what its picture is multiplied by, and lifted toward white after (toon.rs `tone_number`). */
export function toneTint(look, tone) {
  if (tone === 'rim') return {fill: [255, 255, 255], lift: RIM_LIFT};
  if (tone === 'shine') return {fill: [255, 255, 255], lift: SHINE_LIFT};
  return {fill: toneColor(look, tone, [255, 255, 255]), lift: 0};
}

/** The shadows the casting items throw this frame (toon.rs `Casters`), in world space along the light `dir` (toward the
 * light): each casting triangle's planes, and where it falls looking along the light. */
export function castersOf(items, dir) {
  const helper = Math.abs(dir[1]) < .9 ? [0, 1, 0] : [1, 0, 0];
  const cross = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
  const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2], sub = (p, q) => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
  const unit = v => { const l = Math.hypot(...v); return v.map(x => x / l); };
  const u = unit(cross(dir, helper)), w = cross(dir, u), across = p => [dot(p, u), dot(p, w)];
  const casters = [];
  for (const item of items) {
    if (!item.casts || item.hull) continue;
    for (const face of item.mesh.faces) {
      for (let k = 1; k + 1 < face.v.length; k++) {
        const ids = [face.v[0], face.v[k], face.v[k + 1]], p = ids.map(i => item.mesh.verts[i]);
        let n = cross(sub(p[1], p[0]), sub(p[2], p[0]));
        const len = Math.hypot(...n);
        if (!(len > 0) || Math.abs(dot(n, dir)) <= len * 1e-6) continue;
        if (dot(n, dir) < 0) n = n.map(x => -x);
        const side = i => {
          const from = p[i], to = p[(i + 1) % 3], other = p[(i + 2) % 3];
          let m = cross(sub(to, from), dir);
          if (dot(sub(other, from), m) < 0) m = m.map(x => -x);
          return [m[0], m[1], m[2], dot(m, from)];
        };
        const flat = p.map(across);
        casters.push({item, ids, planes: [side(0), side(1), side(2), [-n[0], -n[1], -n[2], -dot(n, p[0])]],
          box: [Math.min(...flat.map(q => q[0])), Math.min(...flat.map(q => q[1])), Math.max(...flat.map(q => q[0])), Math.max(...flat.map(q => q[1]))]});
      }
    }
  }
  return casters.length ? {casters, across} : null;
}

/** The planes of the shadows that may fall on a face of `item` with points `ids` (world positions `points`): casters
 * over it looking along the light that share no point with it. */
export function castsOn(shadows, item, ids, points) {
  if (!shadows) return [];
  const flat = points.map(shadows.across), box = [Math.min(...flat.map(q => q[0])), Math.min(...flat.map(q => q[1])), Math.max(...flat.map(q => q[0])), Math.max(...flat.map(q => q[1]))];
  const out = [];
  for (const c of shadows.casters) {
    if (c.box[0] > box[2] || c.box[2] < box[0] || c.box[1] > box[3] || c.box[3] < box[1]) continue;
    if (c.item === item && c.ids.some(i => ids.includes(i))) continue;
    // Wholly outside one plane: no shadow from it here.
    if (c.planes.some(pl => points.every(p => pl[0] * p[0] + pl[1] * p[1] + pl[2] * p[2] - pl[3] < 0))) continue;
    out.push(c.planes);
  }
  return out;
}

/** The ink lines (Mark Ink Line) as the stage draws them: a band along each marked edge beside a face that shows
 * (`polys`, the faces `paint` draws), as wide on screen as the part's ink at that depth and a hair nearer than the
 * surface, so the faces beside it never cover it. Each is four screen points (`x`, `y`, depth `d`, divisor `w`) and its
 * colour. */
export function inkLines(polys, frame) {
  const shown = new Map();
  for (const poly of polys) (shown.get(poly.item) ?? shown.set(poly.item, new Set()).get(poly.item)).add(poly.fi);
  const out = [];
  for (const [item, faces] of shown) {
    const marked = item.mesh.vdata?.ink, look = item.ink;
    if (!marked || !look || item.weights) continue;
    const want = new Set(Object.keys(marked)), drawn = new Set();
    item.mesh.faces.forEach((face, fi) => {
      if (!faces.has(fi)) return;
      for (let i = 0; i < face.v.length; i++) {
        const a = face.v[i], b = face.v[(i + 1) % face.v.length], key = a < b ? `${a},${b}` : `${b},${a}`;
        if (!want.has(key) || drawn.has(key)) continue;
        drawn.add(key);
        const band = inkBand(frame, item.mesh.verts[a], item.mesh.verts[b], look.half);
        if (band) out.push({pts: band, rgb: item.palette[look.color] ?? [0, 0, 0]});
      }
    });
  }
  return out;
}

function inkBand(frame, A, B, half) {
  const toward = (p, units) => { const e = frame.toEye(p); return [p[0] + e[0] * units, p[1] + e[1] * units, p[2] + e[2] * units]; };
  const end = p => {
    const at = frame.project(p), near = frame.project(toward(p, half * 3)), side = frame.project([p[0] + frame.right[0] * half, p[1] + frame.right[1] * half, p[2] + frame.right[2] * half]);
    return at.ok && near.ok && side.ok ? {...at, d: Math.min(at.d, near.d), width: Math.hypot(side.x - at.x, side.y - at.y)} : null;
  };
  const a = end(A), b = end(B);
  if (!a || !b) return null;
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  if (!(length > 1e-9)) return null;
  const ox = -(b.y - a.y) / length, oy = (b.x - a.x) / length;
  const corner = (p, sign) => ({x: p.x + ox * p.width * sign, y: p.y + oy * p.width * sign, d: p.d, w: p.w, z: p.z, ok: true});
  return [corner(a, 1), corner(b, 1), corner(b, -1), corner(a, -1)];
}
