/**
 * The scene's wind as the interface reads and writes it (docs/BLENDER-LITE.md "Wind", styk-eval wind.rs): its strength,
 * direction and gusts are keyed on the Scene track of a layer timeline (`setSceneWind`, each key holds until the next),
 * and are the project's on a timeline without one; where it blows from (a spot and how far it reaches) is always the
 * project's (`_stykWind` `x`, `y`, `reach`).
 */

const KEYED = ['strength', 'angle', 'gust'];
const SPOT = ['x', 'y', 'reach'];

/** The wind on show at the playhead: `{strength, angle, gust, x, y, reach}`, each a number (0 where none is set). */
export function sceneWind(editor) {
  const project = editor.report?._stykWind ?? {}, keyed = (editor.evaluatedFrame ?? editor.frame)?._stykWind;
  const own = keyed && typeof keyed === 'object' ? keyed : project, out = {};
  for (const key of KEYED) out[key] = Number(own[key]) || 0;
  for (const key of SPOT) out[key] = Number(project[key]) || 0;
  return out;
}

/** Whether the wind blows from a spot (it has a reach) rather than everywhere. */
export const windFromSpot = wind => Number(wind?.reach) > 0;

/**
 * Changes the wind by `patch` (any of its fields), one undo step for each place it is kept: the strength, direction and
 * gusts as a Scene key at the playhead (a layer timeline) or the project's; the spot as the project's. A reach given to
 * a wind with no spot yet starts it at the middle of the stage.
 */
export function setWind(editor, patch, {label = 'Wind'} = {}) {
  const now = sceneWind(editor), project = editor.report?._stykWind ?? {};
  const keyed = Object.fromEntries(KEYED.filter(key => key in patch).map(key => [key, patch[key]]));
  const spot = Object.fromEntries(SPOT.filter(key => key in patch).map(key => [key, patch[key]]));
  if (spot.reach > 0 && !windFromSpot(now) && !('x' in spot) && !('y' in spot)) {
    spot.x = Math.round((editor.report?.canvas_width ?? 0) / 2);
    spot.y = Math.round((editor.report?.canvas_height ?? 0) / 2);
  }
  const sheet = Boolean(editor.report?._styk?.layerSheet);
  let changed = false;
  if (Object.keys(keyed).length) {
    const wind = Object.fromEntries(KEYED.map(key => [key, key in keyed ? keyed[key] : now[key]]));
    if (sheet) changed = editor.setSceneWind(wind) !== false || changed;
    else { editor.updateProject({_stykWind: {...project, ...wind}}, {label}); changed = true; }
  }
  if (Object.keys(spot).length) {
    // The project keeps its own strength, direction and gusts, which a timeline without Scene keys blows.
    editor.updateProject({_stykWind: {...project, ...spot}}, {label}); changed = true;
  }
  return changed;
}
