/**
 * StykNowdz: how the motion paths of 3D figures show and are dragged, on the stage (docs/MOTION-PATHS.md, "3D figures") and in Layout view
 * (src/layout/layout-trails.mjs). motion-path-space.mjs has the geometry; this finds a figure's layer and camera in the document.
 */
import {cameraOf, pathScene, stageEye, pullPath} from './motion-path-space.mjs';
import {sceneCamera, standingPoint} from './layout/layout-scene.mjs';
import {affineProjection} from './motion-path.mjs';
import {groupOf, ownPoint, trailProjection} from './stage-as-shot.mjs';
import {rigControlIsDetail, rigControlIsFace} from './rig-control-details.mjs';
import {findFigureType} from './figure-types.mjs';

const canvasOf = editor => [editor.report.canvas_width, editor.report.canvas_height];

/** The parallax of the layer the figure `uid` is on. */
export const parallaxOf = (editor, uid) => editor.report._styk?.layers?.byId?.[editor.layerForUid(uid)]?.parallax ?? null;

/** A point of a trail moved with the body, as a trail shown relative to it is (`anchor`: the point at the playhead). */
export function beside(sample, anchor) {
  if (!anchor?.space || sample.rx === undefined) return sample;
  const {space} = sample;
  return {...sample, space: {...space, depth: anchor.space.depth, root: [space.root[0] + anchor.rx - sample.rx, space.root[1] + anchor.ry - sample.ry]}};
}

/** The bones of a pose to draw as its ghost: those of the body, not its face's controls, its lights' or a prop's grip. */
function bonesShown(editor, uid, rows) {
  const object = editor.evaluatedFrame?.objects?.find(o => o.unique_id === uid), segments = object && findFigureType(editor.report.figure_types, object.figure_type_id)?.segments;
  return rows.filter(([index]) => { const s = segments?.[index]; return s && !s._stykGlow && !s._stykLight && !s._stykGrip && !rigControlIsDetail(s) && !rigControlIsFace(s); });
}

/** How the trail of a 3D figure shows through `eye` in `scene` (motion-path-space.mjs), as projectMotionPath takes it: `screen` takes what the eye
 * shows to the canvas. */
export function spatialPath(editor, uid, {scene, eye, stamp, screen = p => p}) {
  const parallax = parallaxOf(editor, uid), show = p => { const at = eye.project(p); return at && screen(at); };
  return {
    stamp: [...stamp, parallax?.enabled ? parallax.x : 1, parallax?.reference?.x ?? 0, parallax?.reference?.y ?? 0],
    locate: (sample, anchor) => show(scene.place(beside(sample, anchor), parallax)),
    ghost({space, rx, ry} = {}, anchor) {
      if (!space) return [];
      const rows = [];
      for (let i = 3; i + 6 < space.length; i += 7) rows.push(space.slice(i, i + 7));
      const {space: {root, depth}} = beside({rx, ry, space: {root: [space[0], space[1]], depth: space[2], from: [0, 0, 0]}}, anchor), stand = scene.standOf(parallax, depth);
      const at = from => show(standingPoint(stand, root, scene.turned(from), scene.cam));
      return bonesShown(editor, uid, rows).flatMap(([, x0, y0, z0, x1, y1, z1]) => {
        const a = at([x0, y0, z0]), b = at([x1, y1, z1]);
        return a && b ? [[a.x, a.y, b.x, b.y]] : [];
      });
    },
  };
}

/** The stage's own scene, seen through the camera `row` (MotionTrails `camera`). */
let held = null;
function stageScene(editor, row) {
  const canvas = canvasOf(editor), stamp = [...row ?? [], ...canvas];
  if (held?.stamp.length === stamp.length && held.stamp.every((v, i) => v === stamp[i])) return held;
  const scene = pathScene(sceneCamera(cameraOf(row), canvas), canvas, {flat: !row?.[9]});
  return held = {stamp, scene, eye: stageEye(scene)};
}

const inScene = entry => { for (const point of entry?.points.values() ?? []) if (point.space) return point.space.seen; return false; };

/** How the trail `entry` of `target` shows on the stage: a 3D Nowdz model's as the scene camera sees it in the scene, any other as the figure shows
 * now (stage-as-shot.mjs). `screenPoint` takes stage points to the screen. */
export function stagePath(editor, trails, {target, entry}, screenPoint) {
  if (!entry?.spatial || !(entry.seen ??= inScene(entry))) return trailProjection(editor, target, screenPoint);
  const {stamp, scene, eye} = stageScene(editor, trails.camera);
  return spatialPath(editor, target.uid, {scene, eye, stamp: [...stamp, ...affineProjection(screenPoint)], screen: screenPoint});
}

/**
 * A drag of the point `hit` of `target`'s trail on the stage, from the stage point `start`: `move(to, {lock})` is what `updateMotionPathEdit` takes,
 * `[point, options]` (null where it points at nothing). `lock` keeps it to the way it goes most.
 */
export function pullOnStage(editor, trails, target, hit, start) {
  const origin = target.handleId === 0;
  if (hit.space?.seen) {
    const {scene, eye} = stageScene(editor, trails.camera);
    return pullPath({sample: hit, origin, parallax: parallaxOf(editor, target.uid), scene, eye, start, slides: true});
  }
  const group = groupOf(editor.geometry, target.uid), from = ownPoint(group, start), row = trails.camera;
  return {move(to, {lock = false} = {}) {
    const own = ownPoint(group, to), dx = own.x - from.x, dy = own.y - from.y, across = Math.abs(dx) >= Math.abs(dy);
    // A 3D bone is turned the way it is seen from there.
    return [{x: hit.x + (lock && !across ? 0 : dx), y: hit.y + (lock && across ? 0 : dy)},
      hit.space && !origin ? {view: [row?.[6] ?? 0, row?.[7] ?? 0], anchor: {x: hit.x, y: hit.y}} : {}];
  }};
}
