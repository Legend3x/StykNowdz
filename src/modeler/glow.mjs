/** Glowing marks (docs/BLENDER-LITE.md, "Glowing marks"): a model's marks, picked by their colours, light up together on
 * the stage when its Glow is turned up, the anime power-up cue. The model keeps the colours picked (`model.glow.picks`,
 * for every texture: a mark painted on an eyelid or a mouth shape glows with the face's) and the glow colour
 * (`model.glow.color`, left out for a bright version of the first colour picked). At Done each texture where a colour
 * picked shows gets two pictures its shape (glow-images.mjs): the marks in the glow colour with a soft fringe, and their
 * white-hot core, which the engine lays over the texture, or over a 2D face's drawing, unshaded (styk-eval glow.rs). Made
 * then, not when picking, so the marks always match the textures as last painted.
 *
 * Pure: pixels in, pixels out. */

/** At most this many colours picked for a model. */
export const GLOW_PICKS = 8;
/** The largest side the glow pictures are made at: the glow is soft, so a 4K texture's marks glow from a 1K picture. */
export const GLOW_SIDE = 1024;

const rgb = v => Array.isArray(v) && v.length === 3 && v.every(n => Number.isInteger(n) && n >= 0 && n <= 255);
const NEAR = 36;
/** Whether two colours count as one swatch (mainColors' `near`). */
export const sameColor = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) <= NEAR;
/** The model's `glow` as saved: {color: [r, g, b], picks: [[r, g, b], …]}, each left out when unset. Colours a model
 * saved before picked on one texture (`texture.glow.picks`) become the model's, read before its textures are. */
export function readModelGlow(model) {
  const picks = [];
  const add = c => { if (rgb(c) && picks.length < GLOW_PICKS && !picks.some(p => sameColor(p, c))) picks.push([...c]); };
  for (const c of Array.isArray(model.glow?.picks) ? model.glow.picks : []) add(c);
  for (const tex of Array.isArray(model.textures) ? model.textures : []) for (const c of Array.isArray(tex?.glow?.picks) ? tex.glow.picks : []) add(c);
  const glow = {...(rgb(model.glow?.color) ? {color: [...model.glow.color]} : {}), ...(picks.length ? {picks} : {})};
  if (Object.keys(glow).length) model.glow = glow; else delete model.glow;
}
/** The colours the model glows in. */
export const glowPicks = model => model.glow?.picks ?? [];
/** Whether the model has colours picked to glow. */
export const hasGlow = model => glowPicks(model).length > 0;

/** The glow colour: the model's, or the first colour picked made bright and vivid (dark purple marks glow violet). */
export function glowColor(model) {
  if (rgb(model.glow?.color)) return model.glow.color;
  const first = glowPicks(model)[0];
  return first ? brightened(first) : [190, 110, 255];
}
/** A colour at much the same hue, saturated and light. A grey glows a cool white. */
export function brightened([r, g, b]) {
  const max = Math.max(r, g, b) / 255, min = Math.min(r, g, b) / 255, d = max - min;
  if (d < 1e-3) return [235, 240, 255];
  let h;
  if (max === r / 255) h = ((g - b) / 255 / d + 6) % 6; else if (max === g / 255) h = (b - r) / 255 / d + 2; else h = (r - g) / 255 / d + 4;
  // Dark purples look purple for their darkness; lit at the same hue they'd turn pink, so they lean toward violet.
  let hue = h * 60;
  if (hue >= 290 && hue <= 345) hue -= (hue - 280) * .5;
  return hsl(hue, .95, .66);
}
function hsl(h, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [r, g, b].map(v => Math.round((v + m) * 255));
}

/** A texture's main colours, most used first: [{color: [r, g, b], share}], near ones counted as one, at most `max`,
 * none under `least` of the picture. Clear pixels don't count. */
export function mainColors(pixels, width, height, {max = 10, near = 36, least = .0015} = {}) {
  const counts = new Map(), total = width * height;
  for (let i = 0; i < total; i++) {
    const o = i * 4;
    if (pixels[o + 3] < 128) continue;
    const key = (pixels[o] << 16) | (pixels[o + 1] << 8) | pixels[o + 2];
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const ranked = [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0]), out = [];
  for (const [key, count] of ranked) {
    const color = [key >> 16 & 255, key >> 8 & 255, key & 255];
    const same = out.find(c => distance(c.color, color) <= near);
    if (same) { same.count += count; continue; }
    out.push({color, count});
  }
  return out.filter(c => c.count >= total * least).sort((a, b) => b.count - a.count).slice(0, max).map(c => ({color: c.color, share: c.count / total}));
}
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** A colour picked with less colour in it than this (its channels' spread from their mean) is a grey: greys match it. */
const GREY_PICK = 10;
/** How much of a coloured pick's hue a pixel needs (its colour, less its mean, along the pick's, over the pick's): none
 * under HUE_FROM, all of it from HUE_FULL. A mark's smoothed edge has 0.7 or more; a muted mauve near dark purple marks,
 * or an outline smoothed into brown skin, under 0.45. */
const HUE_FROM = .45, HUE_FULL = .75;
/** And how saturated it is beside the pick (max less min, over max): none under SAT_FROM of the pick's, all of it from
 * SAT_FULL. A mark smoothed into black keeps its saturation; a lighter, greyer colour of the same hue (a mouth's
 * mauve inside beside dark purple marks) has half of it. */
const SAT_FROM = .5, SAT_FULL = .7;
/** A colour's saturation: its channels' spread over its brightest (0 for black). */
const saturation = (r, g, b) => { const hi = Math.max(r, g, b); return hi > 0 ? (hi - Math.min(r, g, b)) / hi : 0; };
/**
 * How much each pixel is one of the colours picked (0 to 1): all of it within `tolerance`, fading out over `soft` more
 * (the marks' smoothed edges), by the pixel's opacity. Black outlines stay out of dark purple marks. Every dark colour is
 * near every other one, so a coloured pick also wants the pixel to have its colour: three quarters of its hue or
 * more (none under nearly half), and as saturated, near enough. Dark grey clothes, an eye's or a mouth's dark lines stay out of dark purple
 * marks however near they are; the marks' smoothed edges onto skin keep it.
 */
export function glowMask(pixels, width, height, picks, {tolerance = 28, soft = 18} = {}) {
  const mask = new Float32Array(width * height);
  if (!picks.length) return mask;
  // Each pick's colour: its channels less their mean, and how much of it there is.
  const hues = picks.map(c => { const mean = (c[0] + c[1] + c[2]) / 3, q = c.map(v => v - mean), n = q[0] * q[0] + q[1] * q[1] + q[2] * q[2]; return {q, n, sat: saturation(...c), grey: Math.sqrt(n) < GREY_PICK}; });
  for (let i = 0; i < mask.length; i++) {
    const o = i * 4, a = pixels[o + 3] / 255;
    if (a <= 0) continue;
    const [r, g, b] = [pixels[o], pixels[o + 1], pixels[o + 2]], mean = (r + g + b) / 3;
    let best = 0;
    picks.forEach((c, k) => {
      const d = Math.hypot(r - c[0], g - c[1], b - c[2]);
      let m = d <= tolerance ? 1 : d >= tolerance + soft ? 0 : 1 - (d - tolerance) / soft;
      const hue = hues[k];
      if (m > 0 && !hue.grey) {
        m *= smooth(HUE_FROM, HUE_FULL, ((r - mean) * hue.q[0] + (g - mean) * hue.q[1] + (b - mean) * hue.q[2]) / hue.n)
          * smooth(SAT_FROM, SAT_FULL, saturation(r, g, b) / hue.sat);
      }
      if (m > best) best = m;
    });
    mask[i] = best * a;
  }
  return mask;
}

/** A soft blur of a mask: a box blur `radius` pixels wide, twice each way (close to a Gaussian). */
export function blurred(mask, width, height, radius) {
  const r = Math.max(0, Math.round(radius));
  if (!r) return Float32Array.from(mask);
  let a = Float32Array.from(mask), b = new Float32Array(mask.length);
  const pass = (src, dst, w, h, step, line) => {
    const span = 2 * r + 1;
    for (let l = 0; l < h; l++) {
      const base = l * line;
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += src[base + Math.min(w - 1, Math.max(0, k)) * step];
      for (let x = 0; x < w; x++) {
        dst[base + x * step] = sum / span;
        sum += src[base + Math.min(w - 1, x + r + 1) * step] - src[base + Math.max(0, x - r) * step];
      }
    }
  };
  for (let n = 0; n < 2; n++) {
    pass(a, b, width, height, 1, width); [a, b] = [b, a];
    pass(a, b, height, width, width, 1); [a, b] = [b, a];
  }
  return a;
}

const smooth = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
/** The two glow pictures of a mask, RGBA: the marks in `color` with a soft fringe a little past their edges, and their
 * white-hot core (the middle of the marks, a touch of the colour in it). */
export function glowPictures(mask, width, height, color) {
  const side = Math.max(width, height);
  const fringe = blurred(mask, width, height, side * .008), inner = blurred(mask, width, height, Math.max(1, side * .002));
  const glow = new Uint8ClampedArray(mask.length * 4), core = new Uint8ClampedArray(mask.length * 4);
  const white = color.map(c => Math.round(255 * .85 + c * .15));
  for (let i = 0; i < mask.length; i++) {
    const o = i * 4, edge = Math.min(1, fringe[i] * 2.2) * .5, a = Math.max(mask[i], edge), c = mask[i] * smooth(.45, .9, inner[i]);
    if (a > 0) { glow[o] = color[0]; glow[o + 1] = color[1]; glow[o + 2] = color[2]; glow[o + 3] = Math.round(a * 255); }
    if (c > 0) { core[o] = white[0]; core[o + 1] = white[1]; core[o + 2] = white[2]; core[o + 3] = Math.round(c * 255); }
  }
  return {glow, core};
}

/** The size the glow pictures of a `width` × `height` texture are made at. */
export function glowSize(width, height) {
  const k = Math.min(1, GLOW_SIDE / Math.max(width, height));
  return [Math.max(1, Math.round(width * k)), Math.max(1, Math.round(height * k))];
}
