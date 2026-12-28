/**
 * The camera's path in Layout view (StykNowdz; docs/LAYOUT-VIEW.md, "A path for the camera"): drawing one, and moving, adding
 * and removing its points. No DOM: layout-view.mjs draws it and turns pointer moves into these calls. A path is a camera
 * move of type `path` (docs/camera-motion.md, "Path"), as Follow and Shake are: it shows on the timeline's Motion row and in
 * Camera → Motion, and every change here is one undo step of `addCameraMotion`, `setCameraMotion` or `deleteCameraMotion`.
 */
import {drawnPath, pathCurve, pathFromLayout, pathToLayout} from '../camera-path.mjs';
import {beginTransform, updateTransform, toggleAxis, unchanged} from './layout-transform.mjs';

/** A stroke shorter than this (Layout units: the camera's distances from the stage at rest) is a click, not a path. */
const LEAST = .02;

/**
 * @param {object} options
 * @param {object} options.editor
 * @param {() => number} options.unit the scene camera's `unit` (sceneCamera): world units in one of Layout space
 * @param {() => void} options.changed Layout view needs drawing again
 */
export function createLayoutPath({editor, unit, changed}) {
  let drawing = false, stroke = null, drag = null, selected = null;
  const clips = () => (editor.getCameraMotions?.() ?? []).filter(clip => clip.type === 'path');
  const find = id => clips().find(clip => clip.id === id);
  const locked = () => Boolean(editor.getLayer('camera')?.locked);
  const plays = clip => clip.enabled && editor.tick >= clip.start && editor.tick < clip.start + clip.duration
    && !clip.mutedRanges?.some(range => editor.tick >= range.start && editor.tick < range.end);
  /** The path the camera is on at the playhead (the last of several, as the engine has it), or null. */
  const ride = () => clips().filter(plays).at(-1) ?? null;
  const moved = () => {
    const by = drag.transform ? drag.transform.value : null, at = pathToLayout(drag.points[drag.index], unit());
    return pathFromLayout(by ? at.map((v, i) => v + by[i]) : drag.at ?? at, unit());
  };

  return {
    get ride() { return ride(); },
    /** Whether the camera is on a path at `tick` (its keys do nothing there). */
    covers: tick => clips().some(clip => clip.enabled && tick >= clip.start && tick < clip.start + clip.duration),
    /** The path or point clicked last: `{id, index}`, index -1 for the whole path; null for none. */
    get selected() { return selected && find(selected.id)?.points[Math.max(0, selected.index)] ? selected : null; },
    select(id, index = -1) { selected = id ? {id, index} : null; changed(); },
    /** The paths as they show, in Layout space: `{id, points, curve, rides, selected}`; the one the camera is on last. */
    shown() {
      const on = ride()?.id, u = unit();
      return clips().filter(clip => clip.enabled).sort((a, b) => Number(a.id === on) - Number(b.id === on)).map(clip => {
        const points = drag?.id === clip.id ? drag.points.map((p, i) => i === drag.index ? moved() : p) : clip.points;
        return {id: clip.id, rides: clip.id === on, points: points.map(p => pathToLayout(p, u)), curve: pathCurve(points).map(p => pathToLayout(p, u)),
          selected: selected?.id === clip.id ? selected.index : null};
      });
    },

    /** Drawing a path: on, the next drag of the pointer draws one. Refused (false) while the Camera layer is locked. */
    get drawing() { return drawing; },
    setDrawing(on) {
      if (on && locked()) return false;
      drawing = Boolean(on); stroke = null; drag = null;
      changed();
      return true;
    },
    /** The places drawn so far (Layout space), while a stroke goes on. */
    get stroke() { return stroke; },
    draw(point) {
      if (!drawing || !point) return;
      (stroke ??= []).push(point);
      changed();
    },
    /** The stroke ends: the camera rides it from the playhead to the end of the animation, or, when it is on a path at the
     * playhead, that path goes this way now, its timing and what it looks at kept. Answers the path's id, or null for a
     * stroke too short. */
    finishStroke() {
      const drawn = stroke && drawnPath(stroke, LEAST);
      stroke = null;
      changed();
      if (!drawn) return null;
      drawing = false;
      const points = drawn.map(p => pathFromLayout(p, unit())), on = ride();
      if (on) editor.setCameraMotion(on.id, {points});
      const id = on?.id ?? editor.addCameraMotion('path', {points});
      selected = {id, index: -1};
      return id;
    },

    get dragging() { return drag ? drag.transform ? 'transform' : 'path' : stroke ? 'path' : null; },
    get transform() { return drag?.transform ?? null; },
    /** Starts dragging point `index` of path `id`. Refused (false) while the Camera layer is locked. */
    beginPoint(id, index) {
      const clip = find(id);
      if (drag || !clip?.points[index] || locked()) return false;
      selected = {id, index};
      drag = {id, index, points: clip.points, at: null, document: editor._documentToken};
      return true;
    },
    /** Where the dragged point is now (Layout space). */
    movePoint(at) { if (drag && at) { drag.at = at; changed(); } },
    /** G on the selected point: it moves with the pointer until `commit` or `cancel`. */
    beginMove(start) {
      const at = this.selected;
      if (drag || !at || at.index < 0 || locked()) return false;
      const clip = find(at.id), place = pathToLayout(clip.points[at.index], unit());
      drag = {id: at.id, index: at.index, points: clip.points, at: null, document: editor._documentToken,
        transform: beginTransform({kind: 'move', figure: {uid: null, at: place}, start})};
      changed();
      return true;
    },
    move(point, frame, options) { if (drag?.transform) { drag.transform = updateTransform(drag.transform, point, frame, options); changed(); } },
    axis(name) { if (drag?.transform) { drag.transform = toggleAxis(drag.transform, name); changed(); } },
    /** Ends a drag or a move of a point: one edit when it went anywhere. */
    commit() {
      if (!drag) return null;
      const done = drag, still = done.transform ? unchanged(done.transform) : !done.at, to = still ? null : moved();
      drag = null;
      changed();
      if (!to || done.document !== editor._documentToken || !find(done.id)) return null;
      editor.setCameraMotion(done.id, {points: done.points.map((p, i) => i === done.index ? to : p)});
      return 'path';
    },
    cancel() {
      if (!drag && !stroke && !drawing) return false;
      drag = null; stroke = null; drawing = false;
      changed();
      return true;
    },
    /** A new point on path `id` after its point `after`, at `at` (Layout space). */
    addPoint(id, after, at) {
      const clip = find(id);
      if (!clip || locked()) return false;
      const points = clip.points.slice();
      points.splice(after + 1, 0, pathFromLayout(at, unit()));
      editor.setCameraMotion(id, {points});
      selected = {id, index: after + 1};
      changed();
      return true;
    },
    /** Delete: the selected point goes (a path keeps two), or the whole path when it is what is selected. */
    remove() {
      const at = this.selected;
      if (!at || drag || locked()) return false;
      const clip = find(at.id);
      if (at.index < 0) { editor.deleteCameraMotion(at.id); selected = null; }
      else if (clip.points.length > 2) { editor.setCameraMotion(at.id, {points: clip.points.filter((_, i) => i !== at.index)}); selected = {id: at.id, index: -1}; }
      else return false;
      changed();
      return true;
    },
    leave() { drawing = false; stroke = null; drag = null; selected = null; },
  };
}
