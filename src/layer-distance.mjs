/**
 * A layer's Distance from the camera (StykNowdz; docs/camera-motion.md, "Distance from camera"), read from and written
 * as its parallax response (`_styk.layers.byId[id].parallax.x`, `styk_eval::parallax`), so files and what the engine
 * draws stay exactly as they were.
 *
 * Through a real camera panning sideways, something twice as far away as the stage seems to move half as much: a layer
 * at distance `d` (the stage at 1) moves by `1 / d` of the camera's travel. So a response `r` is a distance `1 / r`. A
 * response of 0 never moves on screen, as the sky does: infinitely far. Responses run from 0 to 4, so the nearest
 * layer stands a quarter of the way from the camera to the stage.
 */

/** The nearest a layer can be (response 4), and the farthest the Distance slider reaches before the sky. */
export const NEAREST = .25, FARTHEST = 16;
/** Slider steps per doubling of the distance: the slider runs from NEAREST (0) to FARTHEST (SLIDER_MAX). */
const STEPS = 100;
export const SLIDER_MAX = Math.round(Math.log2(FARTHEST / NEAREST) * STEPS);

/** The distance a response stands for: 1 on the stage, Infinity for 0 (the sky). */
export const distanceOf = response => response > 0 ? 1 / response : Infinity;

/** The response that puts a layer at `distance`: 0 for Infinity, otherwise 1 / distance (no nearer than NEAREST),
 * rounded to six decimals so a typed distance stores a tidy number. */
export function responseOf(distance) {
  if (!(distance > 0)) throw new RangeError('A distance is a positive number');
  if (distance === Infinity) return 0;
  return Math.round(1e6 / Math.max(NEAREST, distance)) / 1e6;
}

/** The Distance slider's position for a distance: doublings above NEAREST, so near layers get as much room as far ones;
 * the sky and anything past FARTHEST sit at the end. */
export const sliderOf = distance => Math.round(Math.log2(Math.min(FARTHEST, Math.max(NEAREST, distance)) / NEAREST) * STEPS);
/** The distance at slider position `step`, two decimals. */
export const distanceAtSlider = step => Math.round(NEAREST * 2 ** (Math.min(SLIDER_MAX, Math.max(0, step)) / STEPS) * 100) / 100;

/** A distance as people read it: "∞" for the sky, otherwise up to two decimals, as in 2.22 or 1. */
export const distanceText = distance => distance === Infinity ? '∞' : String(Math.round(distance * 100) / 100);

/** The most a push-in may enlarge a layer: one the camera has come this close to is past it, and is hidden. */
export const PUSH_LIMIT = 20;
// Blender's camera (dolly, lens, the stage's distance) lives with the other camera math, which loads at launch.
export {SENSOR, DEFAULT_LENS, LENS_RANGE, PUSH_MAX, stageDistance, pushOf} from './pivot/background.mjs';
/** How much bigger a layer with parallax `response` looks when the camera pushes in by `push` (`pushOf`: how much bigger
 * the stage looks), or 0 when the camera has reached it. The engine's `styk_eval::parallax::push_magnification`:
 * pushing in moves the camera `1 - 1 / push` of the way to the stage, so a layer grows by `1 / (1 - response × (1 - 1 /
 * push))`: the stage by `push`, the sky not at all, nearer layers more. */
export function pushMagnification(response, push) {
  if (push === 1 || response === 0) return 1;
  const left = 1 - response * (1 - 1 / push);
  return left > 1 / PUSH_LIMIT ? 1 / left : 0;
}
