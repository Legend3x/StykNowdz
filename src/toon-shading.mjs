/** Toon (cel) shading shared by the stage and 3D Nowdz's preview.
 *
 * A toon-shaded mesh has one light that stays fixed relative to the viewer, so
 * as a figure turns its shadows move across it. Each visible triangle is
 * either lit (its own colour) or in shadow (a darker, cooler version of the
 * same colour): a hard edge, no gradients, like anime cel shading. Shadow
 * colours are derived from the colours actually shown, so recolouring a figure
 * recolours its shadows too: by default darker with blue kept a little more,
 * or, with a shadow colour picked (`shade`, what white looks like in shadow),
 * each colour multiplied by it, as Blender's Multiply mix tints a toon shadow.
 *
 * Directions are in view space: x right, y DOWN (screen), z toward the viewer.
 * Everything here is pure. */

export const TOON_DEFAULTS = Object.freeze({turn: -60, height: 30, size: .5, strength: .35, deepSize: .35, rimWidth: .35, softness: 0, shineSize: .35});

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** Unit light direction (toward the light) from a turn around the figure
 * (degrees; 0 = from the front, negative = from the viewer's left) and a
 * height (degrees; positive = from above). */
export function toonLight(turn = TOON_DEFAULTS.turn, height = TOON_DEFAULTS.height) {
  const a = clamp(Number(turn) || 0, -180, 180) * Math.PI / 180, h = clamp(Number(height) || 0, -89, 89) * Math.PI / 180;
  return Object.freeze([Math.sin(a) * Math.cos(h), -Math.sin(h), Math.cos(a) * Math.cos(h)]);
}

/** Shadow size 0..1 (none .. most of the figure) to the lit/shadow cut-off on
 * cos(angle between surface and light). */
export const toonThreshold = (size = TOON_DEFAULTS.size) => clamp(Number(size), 0, 1) * 1.3 - .65;

/** A deep shadow's cut-off: `deepSize` 0..1 of the shadow (none .. all of it) taken from its darkest side, where the
 * surface turns furthest from the light (-1), up to the shadow's own cut-off. Past it a colour takes the shadow of its
 * shadow, the third step of a Blender toon colour ramp. */
/** How far a rim light brightens a colour toward white (styk-eval `RIM_LIFT`). */
export const RIM_LIFT = .45;

/** A colour under the rim light: brightened toward white by RIM_LIFT. */
export const rimColor = rgb => rgb.map(c => clamp(Math.round(c + (255 - c) * RIM_LIFT), 0, 255));

/** A rim light's cut-off from its width 0..1: a lit surface whose normal points toward the viewer by at most this much
 * (0 at the outline, 1 facing the viewer) is brightened. A width of 0 is a hairline at the outline. */
export const toonRimCut = (width = TOON_DEFAULTS.rimWidth) => clamp(Number(width) || 0, 0, 1) * .8;

/** How far a shine brightens a colour toward white (styk-eval `SHINE_LIFT`). */
export const SHINE_LIFT = .75;

/** A colour where the light glints: brightened toward white by SHINE_LIFT. */
export const shineColor = rgb => rgb.map(c => clamp(Math.round(c + (255 - c) * SHINE_LIFT), 0, 255));

/** A shine's cut-off from its size 0..1: a lit point of a shiny part glints where its normal turns toward halfway
 * between the light and the viewer by more than this (1 = square on). */
export const toonShineCut = (size = TOON_DEFAULTS.shineSize) => .98 - .4 * clamp(Number(size) || 0, 0, 1);

/** A soft shadow edge's three steps: how far each is from the lit colour toward the shadow (styk-eval `SOFT_STEPS`). */
export const SOFT_STEPS = Object.freeze([.25, .5, .75]);

/** A step `k` of the way from a colour to its shadow `shadow`. */
export const softColor = (rgb, shadow, k) => rgb.map((c, i) => clamp(Math.round(c + (shadow[i] - c) * k), 0, 255));

/** A soft edge's width in lightness from softness 0..1 (0: a hard edge, none). */
export const toonSoftWidth = (softness = TOON_DEFAULTS.softness) => clamp(Number(softness) || 0, 0, 1) * .5;

/** The lightness cut-offs from lit down to shadow (styk-eval `ToonPlan::levels`): the cut-off, or with a soft edge of
 * width `soft` its four steps. */
export const toonLevels = (threshold, soft = 0) => soft > 0 ? [threshold + soft / 2, threshold + soft / 6, threshold - soft / 6, threshold - soft / 2] : [threshold];

/** How far a point's painted shadow (-1 always in shadow .. 1 always lit) moves its lightness (styk-eval `PAINT_REACH`). */
export const PAINT_REACH = 2;

export function toonDeepThreshold(size = TOON_DEFAULTS.size, deepSize = TOON_DEFAULTS.deepSize) {
  // Never past the shadow's cut-off, rounding included (the stage refuses a deep cut-off above it).
  const cut = toonThreshold(size);
  return Math.min(cut, -1 + (cut + 1) * clamp(Number(deepSize) || 0, 0, 1));
}

/** A picked shadow colour as stored ([r, g, b], whole numbers 0..255), or null for none (Auto). */
export const readShade = v => Array.isArray(v) && v.length === 3 && v.every(c => Number.isInteger(c) && c >= 0 && c <= 255) ? [...v] : null;

/** The shadow colour of `rgb` (0-255 each). With a shadow colour `shade` picked ([r, g, b], what white looks like in
 * shadow): `rgb` multiplied by it. Otherwise for a strength 0..1: darker, with blue kept a little more than red and
 * green, as painted anime shadows are. */
export function shadowColor(rgb, strength = TOON_DEFAULTS.strength, shade = null) {
  const picked = readShade(shade);
  if (picked) return [0, 1, 2].map(k => clamp(Math.round(rgb[k] * picked[k] / 255), 0, 255));
  const s = clamp(Number(strength) || 0, 0, 1), keep = [1 - s, 1 - s * .92, 1 - s * .6];
  return [0, 1, 2].map(k => clamp(Math.round(rgb[k] * keep[k]), 0, 255));
}

/** Coloured line art: the ink colour for a part coloured `rgb`, `darken` 0..1
 * (0 = the part's own colour, 1 = black). Darker and a little richer, as anime
 * line art drawn in a deeper shade of each area's colour. */
export function inkColor(rgb, darken = .6) {
  const d = clamp(Number(darken) || 0, 0, 1), mean = (rgb[0] + rgb[1] + rgb[2]) / 3;
  return [0, 1, 2].map(k => clamp(Math.round((rgb[k] + (rgb[k] - mean) * .25 * d) * (1 - d)), 0, 255));
}

/** True when a surface with outward unit-ish normal `n` (view space) is lit. */
export const toonLit = (n, light, threshold) => {
  const len = Math.hypot(n[0], n[1], n[2]);
  return !(len > 0) || (n[0] * light[0] + n[1] * light[1] + n[2] * light[2]) / len >= threshold;
};
