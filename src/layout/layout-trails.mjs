/**
 * Motion paths in Layout view (StykNowdz; docs/LAYOUT-VIEW.md, "Motion paths"): the paths the stage shows (src/motion-path.mjs, its settings
 * and its engine trails), drawn in the scene and dragged there. No DOM but the canvas it is given; layout-view.mjs turns pointer moves into
 * these calls.
 *
 * A joint is dotted here where its bone starts, so its path goes through that dot, and dragging it turns the bone above it, as dragging the joint
 * does (layout-session.mjs beginJoint); the path of a joint right on the figure's root moves the figure. A flat figure's path lies on its
 * layer's card.
 */
import {MotionTrails, MOTION_PATH_COLORS, motionPathTargets, motionPathTargetKey, pickMotionPathPoint, drawMotionPath, drawMotionPathGhost} from '../motion-path.mjs';
import {layoutEye, pathScene, pullPath} from '../motion-path-space.mjs';
import {parallaxOf, spatialPath} from '../motion-path-view.mjs';
import {findFigureType} from '../figure-types.mjs';

/** A point of a path is picked within this many pixels. */
const PICK = 9;
/** A second click on a point within this many milliseconds goes to its frame. */
const DOUBLE = 450;
/** The most points sampled for all the paths together, as on the stage. */
const MOST = 6400, EACH = 1600;

/** The bone the bone `index` of `segments` goes on from, or -1. */
const above = (segments, index) => segments.findIndex(s => s.segment_id === segments[index]?._stykRig?.spatial?.parent);

/** The target Layout view shows a path of for the stage's `target`: a joint of a 3D figure at the start of its bone, where its dot is. */
export function layoutTarget(target, segments) {
  return target.joint >= 0 && segments?.[target.joint]?._stykRig?.spatial?.origin ? {...target, start: true} : target;
}

/** What a drag of the path of `target` changes, as `beginMotionPathEdit` takes it: the bone above a joint, or the whole figure when that is its
 * root, and the end of a limb or a flat figure's joint as they are. */
export function editedTarget(target, segments) {
  if (!target.start) return target;
  const bone = above(segments, target.joint);
  if (bone < 0 || above(segments, bone) < 0) return {kind: 'node', uid: target.uid, handleId: 0, joint: -1};
  return {kind: 'node', uid: target.uid, handleId: Number(segments[bone].segment_id), joint: bone};
}

/**
 * @param {object} options
 * @param {object} options.editor
 * @param {{on: () => boolean, settings: () => object, falloff: () => object}} options.paths the stage's motion paths: whether they show, their
 *   settings and the reach of a right-drag
 */
export function createLayoutTrails({editor, paths}) {
  const trails = new MotionTrails(editor);
  let shown = [], eye = null, scene = null, hover = null, drag = null, last = null, missing = '', read = '';
  const segmentsOf = uid => {
    const object = editor.evaluatedFrame?.objects?.find(o => o.unique_id === uid);
    return object ? findFigureType(editor.report.figure_types, object.figure_type_id)?.segments : null;
  };
  /** A flat figure's point, on its layer's card. */
  const onCard = (sample, uid) => sample.space ? sample : {...sample, space: {from: [0, 0, 0], root: [sample.x, sample.y], depth: editor.evaluatedFrame?.objects?.find(o => o.unique_id === uid)?._stykDepth ?? 0}};

  /** What to show, and the rest of its points while the engine has more. Answers whether there is anything new to draw. */
  function sample() {
    if (!paths?.on()) { const had = shown.length > 0; if (had) { shown = []; hover = null; trails.clear(); } return had; }
    const settings = paths.settings(), falloff = editor.motionPathFalloff?.();
    const key = [editor.revision, editor.layerRevision, editor.tick, editor.selectedUid, editor.selectedJoint, [...editor.selectedUids ?? []], settings.motionPathRange, settings.motionPathAllTargets,
      settings.motionPathJoints, settings.motionPathRelative, settings.motionPathLabels, settings.motionPathDots, settings.motionPathSpeed, falloff?.radius].join('|');
    if (missing === key || (read === key && !drag && shown.every(path => path.entry.complete))) return false;
    const visible = target => { const layer = editor.getLayer(editor.layerForUid(target.uid)); return layer && layer.visible !== false && !layer.locked; };
    const targets = motionPathTargets(editor, {all: Boolean(settings.motionPathAllTargets), joints: settings.motionPathJoints}).filter(visible)
      .map(target => settings.motionPathJoints === 'tips' && !(target.uid === editor.selectedUid && target.joint === editor.selectedJoint) ? target : layoutTarget(target, segmentsOf(target.uid)));
    const before = shown.map(path => `${motionPathTargetKey(path.target)}|${path.entry.version}`).join();
    if (targets.length) {
      const entries = trails.read(targets, {range: Math.round(settings.motionPathRange) || 0, maxPoints: Math.min(EACH, Math.floor(MOST / targets.length))}), colors = new Map();
      // Without an engine session there is no path, and nothing is asked again until something changes.
      if (!entries.some(Boolean)) missing = key;
      shown = targets.flatMap((target, i) => {
        if (!entries[i]) return [];
        const lead = !colors.has(target.uid);
        if (lead) colors.set(target.uid, MOTION_PATH_COLORS[colors.size % MOTION_PATH_COLORS.length]);
        return [{target, entry: entries[i], color: colors.get(target.uid), lead, strong: target.uid === editor.selectedUid && target.joint === editor.selectedJoint}];
      });
    } else shown = [];
    const changed = read !== key || before !== shown.map(path => `${motionPathTargetKey(path.target)}|${path.entry.version}`).join();
    read = key;
    return changed;
  }

  function projection({target}) {
    const path = spatialPath(editor, target.uid, {scene, eye, stamp: eye.stamp});
    return {...path, locate: (point, anchor) => path.locate(onCard(point, target.uid), anchor && onCard(anchor, target.uid))};
  }

  return {
    sample,
    get dragging() { return Boolean(drag); },
    /** Draws them on `ctx` for Layout view's `view` of `layout` (layoutScene), a canvas `w` × `h` (`frame` its cameraFrame). */
    paint(ctx, {view, frame, layout, w, h}) {
      scene = null;
      if (!shown.length) return;
      const settings = paths.settings(), {cam} = layout, canvas = [editor.report.canvas_width, editor.report.canvas_height];
      scene = pathScene(cam, canvas);
      eye = {...layoutEye(view, frame, w, h), stamp: [view.yaw, view.pitch, view.roll ?? 0, view.dist, ...view.target, view.fov, w, h, ...cam.centre, cam.unit, cam.push]};
      const focus = drag ?? hover, relative = Boolean(settings.motionPathRelative), falloff = drag?.falloff ? editor.motionPathFalloff() : null;
      const influence = falloff && {tick: drag.tick, radius: falloff.radius, shape: falloff.shape, changed: falloff.changed, edges: new Set(falloff.writes.filter(write => write.kind === 'edge').map(write => write.tick))};
      for (const path of shown) {
        const own = focus?.key === motionPathTargetKey(path.target);
        drawMotionPath(ctx, path.entry, projection(path), {tick: editor.tick, relative, bounds: {width: w, height: h}, strong: path.strong, currentBadge: path.lead, color: path.color,
          influence: own ? influence : null, badgeSuffix: own && influence ? `· ±${influence.radius}` : '', hover: own && !drag ? {tick: hover.tick} : null, dragging: own && drag ? {tick: drag.tick} : null,
          labels: Boolean(settings.motionPathLabels) && path.lead, dots: settings.motionPathDots !== false, speed: Boolean(settings.motionPathSpeed), faint: shown.length > 1 && Boolean(focus) && !own});
      }
      const ghost = focus && focus.tick !== editor.tick && shown.find(path => motionPathTargetKey(path.target) === focus.key);
      if (ghost) drawMotionPathGhost(ctx, trails.ghost(ghost.target, focus.tick), projection(ghost), {color: ghost.color, entry: ghost.entry, relative, tick: editor.tick});
    },
    /** The point of a path at `x`, `y`, `{path, point}`, or null. The one of the frame on show is the joint itself, and is left to it. */
    hit(x, y) {
      if (!scene || !shown.length) return null;
      let best = null;
      for (const path of shown) {
        const point = pickMotionPathPoint(path.entry, {x, y}, {project: projection(path), radius: PICK, excludeTick: editor.tick, tick: editor.tick, relative: Boolean(paths.settings().motionPathRelative)});
        if (point && (!best || point.distance < best.point.distance)) best = {path, point};
      }
      return best;
    },
    /** The pointer is over what `hit` found (null: over none). Answers whether that changed. */
    hover(found) {
      const next = found && {key: motionPathTargetKey(found.path.target), tick: found.point.tick}, same = next?.key === hover?.key && next?.tick === hover?.tick;
      hover = next;
      return !same;
    },
    get hovered() { return hover; },
    /** Whether a click on `hit` at `time` is the second in a row on it: its frame is to be shown. */
    again({path, point}, time) {
      const key = motionPathTargetKey(path.target), again = last?.key === key && last.tick === point.tick && time - last.time < DOUBLE;
      last = again ? null : {key, tick: point.tick, time};
      return again;
    },
    /** Starts dragging what `hit` found from `x`, `y`; with `reshape` the frames beside it follow. False when the engine refuses it. */
    begin({path, point}, x, y, reshape = false) {
      const {target} = path, segments = segmentsOf(target.uid), edited = editedTarget(target, segments), origin = edited.handleId === 0;
      if (!editor.beginMotionPathEdit(edited, point.tick, {falloff: reshape ? paths.falloff() : null})) return false;
      const pull = pullPath({sample: onCard(point, target.uid), origin: origin || !point.space, parallax: parallaxOf(editor, target.uid), scene, eye, start: {x, y}, slides: !point.space});
      drag = {key: motionPathTargetKey(target), tick: point.tick, falloff: reshape, pull, moved: false, of: target.start && !origin ? target.handleId : undefined};
      return true;
    },
    move(x, y, {lock = false, stretch = false} = {}) {
      const pulled = drag?.pull.move({x, y}, {lock});
      if (!pulled) return;
      drag.moved = true;
      editor.updateMotionPathEdit(pulled[0], {...pulled[1], stretch, ...(drag.of === undefined ? {} : {of: drag.of})});
    },
    /** Ends the drag: kept (`commit`), one edit when it went anywhere, or put back. Answers whether it edited. */
    end(commit = true) {
      if (!drag) return false;
      const {moved} = drag;
      drag = null; read = '';
      if (commit && moved) return editor.commitMotionPathEdit() !== false;
      editor.cancelMotionPathEdit();
      return false;
    },
    clear() { if (drag) { drag = null; editor.cancelMotionPathEdit(); } shown = []; scene = null; hover = null; last = null; missing = read = ''; trails.clear(); },
  };
}
