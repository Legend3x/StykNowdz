import {messageError} from '../localized-error.mjs';
// What the interface reads about a document's backgrounds and camera; the engine paints them (docs/engine/rendering.md).

/** UI angle in normalized background coordinates, matching the fill editor. */
export function gradientAngleFromBackground(background, fallback = 90) {
  if (background?.kind !== 3) return fallback;
  const {x1, y1, x2, y2} = background;
  if (![x1, y1, x2, y2].every(value => typeof value === 'number' && Number.isFinite(value))) return fallback;
  const dx = x2 - x1, dy = y2 - y1;
  if (dx === 0 && dy === 0) return fallback;
  return (Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360;
}

/** A hidden Camera track uses the untransformed animation viewport everywhere. The frame's camera is the shot: with the
 * camera motion the engine works out for its tick (`engine-shown.mjs`, `shot`), which the app puts on the frames it plays. */
export function effectiveCamera(report, frame, cameraEnabled = true) {
  return cameraEnabled && report?._styk?.layers?.fixed?.camera?.visible !== false ? frame?.camera : null;
}

// Native rendering decides identity from the camera values after loading.
// Its scale/angle tolerances differ from its relative comparison to zero.
export function cameraIsIdentity(camera) {
  if (!camera || camera.is_default) return true;
  const zero = (value) => {
    const magnitude = Math.abs(Number(value ?? 0));
    const epsilon = Math.fround(magnitude * Math.fround(1.25e-6));
    return magnitude <= (epsilon || Math.fround(6.25e-37));
  };
  return (
    zero(camera.x) &&
    zero(camera.y) &&
    Math.abs(Number(camera.angle_rad ?? 0)) <= 1e-12 &&
    Math.abs(Number(camera.scale ?? 1) - 1) <= Math.fround(1e-4) &&
    // A camera moved toward the stage or swung around it (StykNowdz, Blender's camera) is a camera too.
    Number(camera._stykDolly ?? 0) === 0 &&
    Number(camera._stykSwing ?? 0) === 0 &&
    Number(camera._stykTilt ?? 0) === 0 &&
    // Nor is one looking at a point off the stage (the camera moved freely).
    Number(camera._stykFocus ?? 0) === 0
  );
}

/** Blender's camera (StykNowdz camera keys `_stykDolly` and `_stykLens`): a 36 mm sensor, a 50 mm lens, lenses from 1 to
 * 5,000 mm, and a dolly that makes the stage at most ten times bigger or smaller. styk_eval::parallax's constants. */
export const SENSOR = 36, DEFAULT_LENS = 50, LENS_RANGE = Object.freeze([1, 5000]), PUSH_MAX = 10;
/** The most the camera swings around the stage (`_stykSwing`), either way, in degrees: a whole turn, so a turn all the way
 * round can be keyed; and over it (`_stykTilt`): straight down at 90, straight up at -90 (styk_eval::parallax's
 * `SWING_LIMIT` and `TILT_LIMIT`). A file keeps ±45° of them where older versions read them (styk-edit camera_orbit). */
export const SWING_LIMIT = 360, TILT_LIMIT = 90;
/** The limit of the camera channel or field `property` (`swing`, `tilt`, `_stykSwing`, `_stykTilt`, `camera_swing`,
 * `camera_tilt`), either way. */
export const swingLimit = property => /tilt$/i.test(property) ? TILT_LIMIT : SWING_LIMIT;
/** How far from the stage (`[width, height]`) a camera with a `lens` of that many millimetres stands for the stage to fill
 * its view, as Blender's camera with Sensor Fit Auto: the longer side over the sensor's width, times the lens. */
export const stageDistance = (lens, [width, height]) => Math.max(width, height) * lens / SENSOR;
/** How much bigger the stage looks once the camera has moved `dolly` toward it with a `lens` of that many millimetres:
 * the stage's distance over what is left of it, held to PUSH_MAX either way (styk_eval::parallax::push_of). A wide lens
 * stands close, so the same dolly pushes in harder. */
export function pushOf(dolly, lens, canvas) {
  const distance = stageDistance(lens, canvas);
  if (dolly === 0 || !(distance > 0)) return 1;
  return distance / Math.min(distance * PUSH_MAX, Math.max(distance / PUSH_MAX, distance - dolly));
}
export function inverseCameraScale(camera, report = null) {
  const inverse = Math.fround(1 / Math.fround(Number(camera?.scale ?? 1)));
  if (!Number.isFinite(inverse) || inverse <= 0)
    throw messageError(new Error(''), "errors.background.cameraScaleExceedsTheNativeRenderingRange", {});
  // A dolly toward the stage (StykNowdz, Blender's camera) narrows the view as a zoom in does
  // (styk_eval::view::camera_transform); measuring it needs the stage's size (`report`).
  return report ? inverse * cameraPush(camera, report) : inverse;
}
/** How much bigger the stage of `report` looks through `camera`, from its dolly and lens (`_stykDolly`, `_stykLens`;
 * src/layer-distance.mjs pushOf): 1 without a dolly. */
export const cameraPush = (camera, report) => pushOf(Number(camera?._stykDolly ?? 0), Number(camera?._stykLens ?? DEFAULT_LENS),
  [Number(report?.canvas_width ?? 640), Number(report?.canvas_height ?? 480)]);
/** How much of the world the camera's view spans, a dolly narrowing it (styk_eval Camera::view_scale). */
export const cameraViewScale = (camera, report) => Number(camera?.scale ?? 1) / cameraPush(camera, report);

