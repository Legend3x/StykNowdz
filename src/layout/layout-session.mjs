/**
 * Layout view's session (StykNowdz; docs/LAYOUT-VIEW.md): switching to and from Layout view, its own orbiting camera,
 * and the three things it edits. No DOM: layout-view.mjs draws it and turns pointer moves into these calls.
 *
 * Switching only shows and hides: it never edits the document, its history, the selection, the playhead or the stage's
 * own view. Layout view edits only when a drag ends, with one command each (one undo step):
 * - a layer's card dragged nearer or farther: its Distance from camera (`setLayerParallax`, as the Distance panel sets it);
 * - the camera swung round the stage, or dollied toward it: its Swing and Tilt, or Dolly (`setCameraValues`, as the
 *   camera panel sets them).
 * - a 3D figure's joint turned with its rotation rings: its pose (`setSpatialPose` in the editor's drag, as the stage's
 *   rings do, `commitDrag` at the end).
 * - a 3D figure's joint dragged where it is seen: its bone or limb posed (`poseJoint` in the editor's drag, seen from Layout
 *   view's camera), as the stage's handles are.
 * - the camera put where Layout view's camera is (Camera to view), moved with it while Lock camera to view is on (one
 *   edit when the move ends), or slid over the stage by its frame: `setCameraValues`, keyed at the playhead (`keyCamera`).
 * - a 3D figure moved (G), turned (R) or sized (S) as in Blender (layout-transform.mjs): its root, size and depth from its
 *   layer (`moveSelection`, `scaleSelection`, `setPoseProperty('figure_depth')`), or its whole-figure turn
 *   (`setSpatialPose` with `wholeFigure`), keyed at the playhead on its layer (`keyedEdit`), one undo step.
 * - the camera, clicked, moved anywhere (G) or aimed (R) as Blender's camera is (layout-scene.mjs cameraMovedBy and
 *   cameraAimedBy): its centre, Swing, Tilt, Dolly and rotation, `setCameraValues` keyed at the playhead.
 * - the path the camera rides, drawn and its points moved, added and removed (layout-path.mjs).
 * While the camera rides a path its keys do nothing, so it is shown on the path and not moved by hand.
 * Looking through the camera (as Blender's camera view) keeps Layout view's camera on the scene camera's, the frame on
 * show's, until Layout view's camera is moved on its own.
 * While a drag goes on, only Layout view shows the new value (a pose shows live, as on the stage, inside the editor's
 * drag); leaving Layout view, Escape or a lost pointer drops it (`cancelDrag` puts a pose back). A click on a card or a
 * 3D figure makes its layer the active layer, as the Layers panel does; a click on a joint selects it, as on the stage.
 */
import {gripHandleShown, rigControlIsDetail, rigControlIsFace, rigDetailsShown, rigFaceShown} from '../rig-control-details.mjs';
import {boneTree} from '../canvas-interactions.mjs';
import {layoutScene, sceneCamera, placeCamera, layerDistance, cameraDrag, viewThrough, cameraFromView, cameraSlide, cameraMovedBy, cameraAimedBy, jointPoints, turnVector} from './layout-scene.mjs';
import {beginTransform, updateTransform, toggleAxis, unchanged, placement, turnedPose, turnAngle, AXES} from './layout-transform.mjs';
import {createLayoutPath} from './layout-path.mjs';
import {responseOf} from '../layer-distance.mjs';
import {figureScreen} from '../spatial-gizmo.mjs';
import {spatialPoint, spatialBone, spatialQuaternion, quatMultiply, quatRotate, betweenVectors, quaternionPose} from '../rig-spatial.mjs';
import {t as interfaceText} from '../localization.mjs';

const DEGREE = Math.PI / 180;
/** The views a key or a button jumps to: Front (as the camera sees it), Side (from the right), Top. */
export const LAYOUT_VIEWS = Object.freeze({front: [0, 0], side: [90, 0], top: [0, 89.9], angle: [35, 20]});
/** The easing a camera key made in Layout view takes: Blender's default, Auto (auto-clamped Bézier). */
export const CAMERA_EASING = Object.freeze({interpolation: 'auto'});
/** Layout view's own camera's field of view (vertical, radians) when it is not looking through the scene camera. */
export const VIEW_FOV = .7;
/** A zoom straight ahead (Lock camera to view) comes no nearer the point it circles than this, and then pushes the point
 * on in steps as if it were this far off. */
const CLOSEST = .05, PUSH = .1;

/** The 3D figures of the frame at the playhead, as layoutScene takes them: each object whose figure has a 3D model, with
 * its layer, root and how far its model reaches from its root (scaled by the object's scale). */
const reaches = new WeakMap();
export function spatialFigures(editor) {
  const frame = editor.evaluatedFrame, types = new Map((editor.report?.figure_types ?? []).map(f => [f.figure_type_id, f]));
  return (frame?.objects ?? []).flatMap(object => {
    const mesh = types.get(object.figure_type_id)?._styk?.spatialMesh;
    if (!mesh?.positions) return [];
    let reach = reaches.get(mesh);
    if (reach === undefined) {
      reach = 0;
      for (let i = 0; i + 2 < mesh.positions.length; i += 3) reach = Math.max(reach, Math.hypot(mesh.positions[i], mesh.positions[i + 1], mesh.positions[i + 2]));
      reaches.set(mesh, reach);
    }
    return [{uid: object.unique_id, layer: editor.layerForUid(object.unique_id), root: [object.root_x, object.root_y], reach: reach * Math.abs(object.scale ?? 1),
      depth: Number.isFinite(object._stykDepth) ? object._stykDepth : 0, scale: object.scale ?? 1}];
  });
}

/** The 3D joints of the figure `uid` on show (the stage's geometry, editor.geometry), posed, in figure space as the stage
 * shows it: `{joint, origin, parent}`, with its object; null when it is not a posable 3D figure. A joint is its bone's
 * origin (`_stykRig.spatial.origin`, at rest) where the bone's frame puts it (`spatialPoint`: the pose, the figure's turn). */
const geometryOf = (editor, uid) => [...(editor.geometry?.objects?.values() ?? [])].find(o => o?.obj?.unique_id === uid);

/** The figure the object `uid` is drawn with, as the interface reads it: the stage's (its own when it has one), else its
 * figure type, as spatialFigures finds it. Null when there is none. */
export function figureOf(editor, uid) {
  const fig = geometryOf(editor, uid)?.fig;
  if (fig) return fig;
  const object = editor.evaluatedFrame?.objects?.find(o => o.unique_id === uid);
  return object ? (editor.report?.figure_types ?? []).find(f => f.figure_type_id === object.figure_type_id) ?? null : null;
}

/** Where 3D bone `index` of figure `uid` starts, in figure space as the stage shows it (as figureJoints has its joints,
 * whether or not the bone is one you pose), or null. */
function boneOrigin(editor, uid, index) {
  const g = geometryOf(editor, uid), s = g?.segments?.[index], rest = s?.seg?._stykRig?.spatial?.origin;
  if (!g?.fig || !s?.spatialFrame || !Array.isArray(rest)) return null;
  return figureScreen(g.fig, g.obj).screen(spatialPoint(s.spatialFrame, rest));
}

/** A bone's end is a place of its own when no bone starts within this part of its length from it: a hand's, a head's. */
const FREE_END = .05;

/** The bones of `figureJoints` that end in the open, where a joint can be dragged by the end (as the stage's handles are). */
export function freeEnds(joints) {
  const far = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
  return joints.filter(j => { const long = far(j.origin, j.tip); return long > 1e-6 && !joints.some(k => k.parent === j.joint && far(k.origin, j.tip) <= long * FREE_END); });
}

export function figureJoints(editor, uid) {
  const g = geometryOf(editor, uid);
  if (!g?.obj || !g.fig) return null;
  const shown = figureScreen(g.fig, g.obj), byId = new Map(g.fig.segments.map((s, i) => [s.segment_id, i]));
  const joints = [], bones = boneTree(g.fig.segments);
  g.segments.forEach((s, joint) => {
    const {origin: rest, tip} = s?.seg?._stykRig?.spatial ?? {};
    if (!s?.spatialFrame || !Array.isArray(rest) || s.static || !gripHandleShown(g.fig, g.obj, joint)) return;
    // As on the stage: a glow's and a light's bones are set in the inspector, and detailed and face controls wait to be shown.
    if (s.seg._stykGlow || s.seg._stykLight || (rigControlIsDetail(s.seg) && !rigDetailsShown(editor)) || (rigControlIsFace(s.seg) && !rigFaceShown(editor, uid))) return;
    const parent = byId.get(s.seg._stykRig.spatial.parent);
    joints.push({joint, name: s.seg.name, origin: shown.screen(spatialPoint(s.spatialFrame, rest)), tip: shown.screen(spatialPoint(s.spatialFrame, Array.isArray(tip) ? tip : rest)), parent: parent ?? -1, ...bones[joint]});
  });
  return joints.length ? {object: g.obj, joints} : null;
}

/**
 * @param {object} options
 * @param {object} options.editor the editor (its read view and its commands)
 * @param {() => void} [options.onChange] Layout view needs drawing again (its own state changed)
 */
export function createLayoutSession({editor, onChange = () => {}}) {
  let active = false, drag = null, locked = false, aspect = 16 / 9, cameraSelected = false;
  // `through`: looking through the scene camera (Blender's camera view), its frame on show's.
  const view = {yaw: LAYOUT_VIEWS.angle[0] * DEGREE, pitch: LAYOUT_VIEWS.angle[1] * DEGREE, dist: 2.6, target: [0, 0, 0], roll: 0, fov: VIEW_FOV, ortho: false, through: false};
  const changed = () => onChange();
  const canvas = () => [editor.report.canvas_width, editor.report.canvas_height];
  const layers = () => editor.getLayers().filter(layer => layer.kind === 'layer');
  const cameraRecord = () => editor.evaluatedFrame?.camera ?? null;
  const path = createLayoutPath({editor, unit: () => sceneCamera(cameraRecord(), canvas()).unit, changed});
  /** The camera as the frame on show is shot: with its moves at the playhead (Camera → Motion), or else as its keys have it. */
  let shot = {};
  function seenCamera() {
    const frame = editor.evaluatedFrame, {tick, revision} = editor;
    // A move plays from its start to its end (a Follow, a Shake, a path).
    const moves = (editor.getCameraMotions?.() ?? []).some(clip => clip.enabled && tick >= clip.start && tick < clip.start + clip.duration);
    if (!moves || !editor._shown?.shot) return cameraRecord();
    if (shot.frame !== frame || shot.tick !== tick || shot.revision !== revision) shot = {frame, tick, revision, camera: editor._shown.shot()};
    return shot.camera ?? cameraRecord();
  }
  /** Why the camera is not moved by hand: 'locked' (its layer is) or 'riding' (it is on a path); null when it is. */
  const refused = () => editor.getLayer('camera')?.locked ? 'locked' : path.ride ? 'riding' : null;

  /** The scene now, with what a drag in progress shows instead of the document's values. */
  function scene() {
    const figures = spatialFigures(editor), solid = new Set(figures.map(f => f.uid)), holds = {solid: new Set(), flat: new Set()};
    for (const {unique_id: uid} of editor.evaluatedFrame?.objects ?? []) holds[solid.has(uid) ? 'solid' : 'flat'].add(editor.layerForUid(uid));
    const shown = layers().map(layer => holds.solid.has(layer.id) && !holds.flat.has(layer.id) ? {...layer, bare: true} : layer).map(layer => drag?.kind === 'card' && drag.id === layer.id && drag.distance !== undefined
      ? {...layer, parallax: {...(layer.parallax ?? {}), enabled: true, x: responseOf(drag.distance), y: responseOf(drag.distance), reference: layer.parallax?.reference ?? {x: 0, y: 0}}}
      : layer);
    return layoutScene({canvas: canvas(), camera: shownCamera(), layers: shown, figures});
  }

  /** The scene camera's record as Layout view shows it: the frame's, or what a drag of it shows. */
  function shownCamera() {
    return (drag?.kind === 'camera' || drag?.camera) && drag.values ? {...(cameraRecord() ?? {}), ...drag.values} : seenCamera();
  }

  /** After Layout view's camera moved: on its own it leaves the camera's view; in a locked move it takes the scene camera
   * with it, held to the camera's limits, and stays on it (a view the camera cannot take puts it back where it was). */
  function moved() {
    if (drag?.navigate) {
      const placed = cameraFromView(view, drag.start, canvas());
      if (placed) { drag.values = placed.values; drag.held = placed.held; }
      seeThrough();
    } else {
      // On its own, Layout view's camera stands level.
      view.through = false; view.roll = 0;
    }
    changed();
  }

  /** Sets the scene camera's `values` keyed at the playhead, one undo step: Layout view's camera tools are for animating
   * it, so a move at another frame keys that frame (as with Auto key on) rather than changing the key that holds it. On a
   * layer timeline without Auto key, the playhead gets a camera key first (holding the camera as it is there), in the
   * same step. A new key eases as Blender's do (Auto, its auto-clamped Bézier), and so does the span into it when that
   * one held still (a Constant key, as a new project's camera starts with), so the camera glides between its keys. */
  function keyCamera(values) {
    const sheet = editor.report?._styk?.layerSheet;
    if (!sheet || typeof editor.movieclipBatch !== 'function') { editor.setCameraValues(values); return; }
    const tick = editor.tick, keys = sheet.tracks?.camera?.keys ?? [], fresh = !keys.some(key => key.tick === tick);
    const before = [...keys].reverse().find(key => key.tick < tick);
    const held = key => key && ['constant', 'hold'].includes(key.interpolation);
    keyedEdit('camera', interfaceText('layoutView.keyCamera'), () => {
      editor.setCameraValues(values);
      if (fresh && typeof editor.sheetSetEasing === 'function') {
        editor.sheetSetEasing(['camera'], tick, tick, CAMERA_EASING);
        if (held(before)) editor.sheetSetEasing(['camera'], before.tick, before.tick, CAMERA_EASING);
      }
    });
  }

  /** Runs `edit` as one undo step keyed at the playhead on track `id` (a layer, or the camera's): on a layer timeline
   * without Auto key, the playhead gets a key there first (holding things as they are at it), so the edit keys that
   * frame rather than changing the key that holds it. A layer's keys keep their easing: they are its other figures' too. */
  function keyedEdit(id, label, edit) {
    const sheet = editor.report?._styk?.layerSheet;
    if (!sheet || typeof editor.movieclipBatch !== 'function') { edit(); return; }
    const tick = editor.tick, fresh = !(sheet.tracks?.[id]?.keys ?? []).some(key => key.tick === tick);
    editor.movieclipBatch(label, () => {
      if (fresh && !editor.autoKey && typeof editor.sheetInsertKey === 'function') editor.sheetInsertKey([id], tick);
      edit();
    });
  }

  /** The frames a figure edit in Layout view writes: the frame on show, at the playhead itself on a layer timeline. */
  function playheadFrames() {
    if (!editor.report?._styk?.layerSheet) return undefined;
    const at = [editor.frameIndex];
    at.sheetTicks = [editor.tick];
    return at;
  }

  /** The index of figure `uid`'s root 3D bone (what a whole-figure turn turns, as the 3D rig panel's Rotate figure), or
   * -1 without one. */
  function rootBone(uid) {
    return figureOf(editor, uid)?.segments?.findIndex(s => spatialBone(s) && !s._stykRig.spatial.parent) ?? -1;
  }

  /** Makes a figure transform's edit (layout-transform.mjs placement and turnedPose): what it edited, or null. */
  function placeFigure(done) {
    const {transform, figure} = done, uid = figure.uid, cam = scene().cam;
    if (transform.kind === 'rotate') {
      const index = rootBone(uid);
      editor.select(uid, index);
      const pose = editor.getSpatialPose?.(), g = [...(editor.geometry?.objects?.values() ?? [])].find(o => o?.obj?.unique_id === uid);
      const q = g?.segments?.[index]?.spatialFrame?.q;
      if (!pose || !q) return null;
      const next = turnedPose({axis: AXES[transform.axis ?? 'z'], angle: turnAngle(transform), pose, q, local: spatialQuaternion(pose.bend, pose.turn, pose.pitch),
        toFigure: figureScreen(g.fig, g.obj).back, math: {quatMultiply, quatRotate, betweenVectors, quaternionPose}});
      keyedEdit(figure.layer, interfaceText('layoutView.turnFigure'), () => editor.setSpatialPose(next, {wholeFigure: true}));
      return 'figure';
    }
    const p = placement(transform, figure, cam), object = editor.evaluatedFrame?.objects?.find(o => o.unique_id === uid);
    if (!object) return null;
    editor.select(uid, -1);
    const label = interfaceText(transform.kind === 'scale' ? 'layoutView.scaleFigure' : 'layoutView.moveFigure');
    keyedEdit(figure.layer, label, () => {
      // Sized about its root, then moved, then stood at its new depth: what the scene showed while it moved.
      if (Math.abs(p.factor - 1) > 1e-9) editor.scaleSelection(p.factor, {center: {x: object.root_x, y: object.root_y}, label});
      if (Math.abs(p.dx) > 1e-9 || Math.abs(p.dy) > 1e-9) editor.moveSelection(p.dx, p.dy, {});
      if (Math.abs(p.depth - figure.depth) > 1e-9) editor.setPoseProperty('figure_depth', Math.round(p.depth * 1e6) / 1e6, playheadFrames(), {label});
    });
    return 'figure';
  }

  /** Puts Layout view's camera on the scene camera (as it is shown), whole frame in sight. */
  function seeThrough() {
    Object.assign(view, viewThrough(sceneCamera(shownCamera(), canvas()), canvas(), aspect), {through: true});
  }

  /** Points Layout view's camera at the stage's centre, from `name`'s angle (LAYOUT_VIEWS): Front is the scene camera's
   * own angle, its Swing and Tilt. */
  function setView(name) {
    const [yaw, pitch] = LAYOUT_VIEWS[name] ?? LAYOUT_VIEWS.angle;
    // Another view leaves the camera's, and with it Lock camera to view (it moves the camera only through it).
    view.through = false; locked = false; view.fov = VIEW_FOV; view.roll = 0;
    const cam = sceneCamera(seenCamera(), canvas()), placed = placeCamera(cam, canvas());
    view.target = [cam.centre[0] / cam.unit, -cam.centre[1] / cam.unit, 0];
    view.yaw = name === 'front' ? placed.yaw : yaw * DEGREE;
    view.pitch = name === 'front' ? placed.pitch : pitch * DEGREE;
    view.dist = name === 'front' ? 1 / cam.push : 2.6;
    changed();
  }

  /** Drops a drag in progress without editing anything (a pose goes back as it was). */
  function cancel() {
    if (path.cancel()) return true;
    if (!drag) return false;
    // A transform shows only in Layout view until it ends: dropping it edits nothing.
    const done = drag;
    drag = null;
    if (done.kind === 'pose') { editor.cancelDrag(); if (done.flat) editor.select(done.uid, done.joint); }
    // Looking through the camera, the view goes back onto it as it was.
    if (view.through) seeThrough();
    changed();
    return true;
  }

  return {
    get active() { return active; },
    /** The camera's path: drawing one, its points (layout-path.mjs). */
    path,
    /** Why the camera is not moved by hand now: 'locked', 'riding', or null. */
    get refused() { return refused(); },
    get dragging() { return drag?.kind ?? path.dragging; },
    /** Lock camera to view: moving Layout view's camera moves the scene camera with it. */
    get locked() { return locked; },
    get through() { return view.through; },
    /** Layout view's width over its height (for looking through the camera with its whole frame in sight). */
    setAspect(value) { if (value > 0 && Number.isFinite(value) && Math.abs(value - aspect) > 1e-6) { aspect = value; if (view.through) seeThrough(); changed(); } },
    /** Looks through the scene camera (Blender's camera view, 0): Layout view's camera on it, its whole frame in sight. */
    lookThrough() {
      if (!active) return false;
      seeThrough();
      changed();
      return true;
    },
    /** While looking through the camera, keeps Layout view's camera on it as it changes (the playhead moved, an undo):
     * called before each drawing. Answers whether it moved. */
    follow() {
      if (!active || !view.through || (drag && drag.kind !== 'camera')) return false;
      const before = JSON.stringify([view.yaw, view.pitch, view.roll, view.dist, view.target, view.fov]);
      seeThrough();
      return JSON.stringify([view.yaw, view.pitch, view.roll, view.dist, view.target, view.fov]) !== before;
    },
    /** Lock camera to view on or off. On, Layout view looks through the camera. Refused (false) while the camera is not
     * moved by hand (`refused`). */
    setLocked(on) {
      if (!active) return false;
      if (on && refused()) return false;
      locked = Boolean(on);
      if (locked) seeThrough();
      changed();
      return true;
    },
    /**
     * Camera to view (Blender's, Ctrl+Alt+0): the scene camera put where Layout view's camera is, keyed at the playhead
     * (`setCameraValues`), then looked through. Answers `{edited, held}`, `{locked: true}` or `{riding: true}`
     * while the camera is not moved by hand, or null when Layout view does not look at the stage.
     */
    cameraToView() {
      if (!active || drag) return null;
      if (refused()) return {[refused()]: true};
      const cam = sceneCamera(cameraRecord(), canvas()), placed = cameraFromView(view, cam, canvas());
      if (!placed) return null;
      const now = cameraRecord() ?? {};
      const values = Object.fromEntries(Object.entries(placed.values).filter(([key, value]) => (now[key] ?? 0) !== value));
      if (Object.keys(values).length) keyCamera(values);
      seeThrough();
      changed();
      return {edited: Object.keys(values).length > 0, held: placed.held};
    },
    view,
    scene,
    setView,
    /** Shows Layout view. Nothing in the document changes. */
    enter() {
      if (active) return false;
      active = true;
      cameraSelected = false;
      setView('angle');
      return true;
    },
    /** Back to the stage: a drag in progress is dropped. Nothing in the document changes. */
    leave() {
      if (!active) return false;
      cancel();
      path.leave();
      active = false;
      cameraSelected = false;
      changed();
      return true;
    },
    cancel,
    /** Starts moving Layout view's camera (an orbit, a pan or a zoom). With Lock camera to view on it moves the scene
     * camera too, as one drag of it: answers 'camera' then, 'locked' or 'riding' when the camera is not moved by hand, else 'view'. */
    beginNavigate() {
      if (!active || drag) return 'view';
      if (!locked) return 'view';
      if (refused()) return refused();
      drag = {kind: 'camera', start: sceneCamera(cameraRecord(), canvas()), values: null, navigate: true, held: false, document: editor._documentToken};
      return 'camera';
    },
    /** Turns Layout view's own camera (radians); the scene camera too while a locked move goes on. */
    orbit(dYaw, dPitch) {
      view.yaw += dYaw;
      view.pitch = Math.max(-89.9 * DEGREE, Math.min(89.9 * DEGREE, view.pitch + dPitch));
      moved();
    },
    /** Moves Layout view's camera along its own axes (`right`, `up`: its frame's) by Layout units. */
    pan(dx, dy, right, up) {
      view.target = view.target.map((v, i) => v - right[i] * dx + up[i] * dy);
      moved();
    },
    /** Zooms Layout view's camera: to `to` (`{target, dist}`, layout-navigate.mjs zoomed) when the pointer says where, else
     * straight ahead by `factor`; there, close to the point it circles, it takes that point along rather than stop. */
    zoom(factor, to = null) {
      if (to && !locked) Object.assign(view, {target: to.target, dist: to.dist});
      else {
        const next = view.dist * factor;
        if (next < CLOSEST && factor < 1) {
          const cp = Math.cos(view.pitch), back = [Math.sin(view.yaw) * cp, Math.sin(view.pitch), Math.cos(view.yaw) * cp];
          view.target = view.target.map((v, i) => v - back[i] * PUSH * (1 - factor));
        }
        view.dist = Math.max(CLOSEST, Math.min(200, next));
      }
      moved();
    },
    /** Looks at the box `{centre, size}` (layout-navigate.mjs boxAround) from the angle the view has, all of it in sight
     * (Blender's View Selected). Like the other views, it leaves the camera's view and its lock. */
    look({centre, size}) {
      if (!active || drag) return false;
      Object.assign(view, {through: false, roll: 0, fov: VIEW_FOV, target: centre.slice(), dist: Math.max(CLOSEST, Math.min(200, size * 2.2))});
      locked = false;
      changed();
      return true;
    },
    /** The scene camera's record while a drag moves it, before the document has it; null otherwise. */
    get movingCamera() { return (drag?.kind === 'camera' || drag?.camera) && drag.values ? shownCamera() : null; },
    /** Whether the locked move in progress was held to the camera's limits. */
    get held() { return Boolean(drag?.navigate && drag.held); },

    /** Starts dragging layer `id`'s card nearer or farther. Refused (false) for a locked or missing layer. */
    beginCard(id) {
      const layer = layers().find(l => l.id === id);
      if (!active || !layer || layer.locked) return false;
      drag = {kind: 'card', id, start: layerDistance(layer.parallax), distance: undefined, document: editor._documentToken};
      return true;
    },
    /** The dragged card's Distance now (shown in Layout view only). */
    moveCard(distance) {
      if (drag?.kind !== 'card' || !(distance > 0)) return;
      drag.distance = distance;
      changed();
    },
    /** Starts sliding the scene camera over the stage by its frame. Refused (false) while it is not moved by hand. */
    beginSlide() {
      if (!active || drag || refused()) return false;
      drag = {kind: 'camera', start: sceneCamera(cameraRecord(), canvas()), values: null, document: editor._documentToken};
      return true;
    },
    /** The slid camera, by the stage points `from` (under the pointer when the drag began) and `to` (under it now). */
    moveSlide(from, to) {
      if (drag?.kind !== 'camera' || !from || !to) return;
      drag.values = cameraSlide(drag.start, canvas(), from, to);
      changed();
    },
    /** Starts dragging the scene camera. Refused (false) while it is not moved by hand. */
    beginCamera() {
      if (!active || refused()) return false;
      drag = {kind: 'camera', start: sceneCamera(cameraRecord(), canvas()), values: null, document: editor._documentToken};
      return true;
    },
    /** The dragged camera, moved `dx`, `dy` pixels since the drag began (`dolly`: toward the stage instead of round it). */
    moveCamera(dx, dy, dolly) {
      if (drag?.kind !== 'camera') return;
      drag.values = cameraDrag(drag.start, dx, dy, dolly, canvas());
      changed();
    },
    /** Ends the drag: one edit when it changed something, none otherwise. Answers what it edited. */
    commit() {
      // A drag never lands in another document (a project switched to while it went on) or on a layer that went away.
      const done = drag?.document === editor._documentToken && (drag.kind !== 'card' || layers().some(l => l.id === drag.id && !l.locked)) ? drag : null;
      if (drag?.kind === 'pose' && !(done && done.moved)) { cancel(); return null; }
      drag = null;
      let edited = null;
      if (done?.kind === 'pose') {
        editor.commitDrag();
        // The joint that was dragged is the one selected, not the bone that turned for it.
        if (done.flat) editor.select(done.uid, done.joint);
        edited = 'pose';
      } else if (done?.kind === 'card' && done.distance !== undefined && Math.abs(done.distance - done.start) > 1e-9) {
        const response = responseOf(done.distance);
        editor.setLayerParallax(done.id, {enabled: true, x: response, y: response});
        edited = 'distance';
      } else if (done?.kind === 'camera' && done.values) {
        const now = cameraRecord() ?? {};
        const values = Object.fromEntries(Object.entries(done.values).filter(([key, value]) => (now[key] ?? 0) !== value));
        if (Object.keys(values).length) {
          keyCamera(values);
          edited = 'camera';
        }
      }
      changed();
      return edited;
    },
    /**
     * Starts moving (`kind` 'move', G), turning ('rotate', R) or sizing ('scale', S) 3D figure `uid` with the pointer at
     * `start`, as Blender's transform modes do: only Layout view shows it until `commit` (or `cancel`). Refused with why:
     * 'locked' (its layer is locked), 'no-turn' (a turn needs its 3D bones), or false (no such figure, or a drag is on).
     */
    beginTransform(kind, uid, start) {
      if (!active || drag) return false;
      const figure = scene().figures.find(f => f.uid === uid);
      if (!figure) return false;
      if (editor.getLayer?.(figure.layer)?.locked) return 'locked';
      let pivot = figure.at;
      if (kind === 'rotate') {
        const index = rootBone(uid), origin = index >= 0 ? boneOrigin(editor, uid, index) : null;
        if (!origin) return 'no-turn';
        const object = geometryOf(editor, uid).obj;
        pivot = jointPoints({figure, unit: scene().cam.unit, joints: [{joint: index, origin, parent: -1}], scale: object.scale ?? 1})[0].at;
      }
      drag = {kind: 'transform', document: editor._documentToken, figure, transform: beginTransform({kind, figure, pivot, start})};
      changed();
      return true;
    },
    /** The transform in progress (layout-transform.mjs), or null. */
    get transform() { return drag?.kind === 'transform' ? drag.transform : path.transform; },
    /** The pointer moved to `point` during a transform, seen through `frame`; `options` as updateTransform takes them. */
    moveTransform(point, frame, options) {
      if (path.transform) { path.move(point, frame, options); return; }
      if (drag?.kind !== 'transform') return;
      if (drag.camera) {
        // A place or aim that looks away from the stage keeps the last one that did not (`away` says so).
        const gain = options?.precise ? .1 : 1, t = drag.transform;
        let placed;
        if (t.kind === 'move') {
          drag.transform = updateTransform(t, point, frame, options);
          placed = cameraMovedBy(drag.start, canvas(), drag.transform.value);
        } else {
          drag.transform = {...t, last: point};
          placed = cameraAimedBy(drag.start, canvas(), (point[0] - t.start[0]) * gain, (point[1] - t.start[1]) * gain, t.axis);
        }
        drag.away = !placed;
        if (placed) { drag.values = placed.values; drag.held = placed.held; }
        changed();
        return;
      }
      drag.transform = updateTransform(drag.transform, point, frame, options);
      changed();
    },
    /** X, Y or Z during a transform: keep to that axis (again: free). */
    transformAxis(name) {
      if (path.transform) { path.axis(name); return; }
      if (drag?.kind !== 'transform') return;
      if (drag.transform.kind === 'aim') drag.transform = {...drag.transform, axis: drag.transform.axis === name ? null : name};
      else drag.transform = toggleAxis(drag.transform, name);
      changed();
    },
    /** The camera as a camera transform in progress shows it: its values, whether they were held to the camera's limits,
     * and whether the pointer asks for a place or aim that looks away from the stage. Null otherwise. */
    get cameraTransform() {
      return drag?.camera ? {kind: drag.transform.kind, axis: drag.transform.axis, values: drag.values, held: drag.held, away: drag.away, camera: sceneCamera(shownCamera(), canvas())} : null;
    },
    /** Ends a transform: one edit when it changed something (answers 'figure', 'camera' or 'path'), none otherwise (null). */
    commitTransform() {
      if (path.transform) return path.commit();
      if (drag?.kind !== 'transform') return null;
      const done = drag;
      drag = null;
      let edited = null;
      if (done.camera) {
        const now = cameraRecord() ?? {};
        const values = done.document === editor._documentToken && done.values ? Object.fromEntries(Object.entries(done.values).filter(([key, value]) => (now[key] ?? 0) !== value)) : {};
        if (Object.keys(values).length) { keyCamera(values); edited = 'camera'; }
      } else if (done.document === editor._documentToken && !unchanged(done.transform)) edited = placeFigure(done);
      changed();
      return edited;
    },
    /** Whether the camera is selected (clicked in Layout view): G and R then move and aim it. */
    get cameraSelected() { return cameraSelected; },
    /** A click on the camera: it is selected, for G and R. */
    selectCamera() {
      if (!active || drag) return false;
      path.select(null);
      cameraSelected = true;
      changed();
      return true;
    },
    /**
     * G (`kind` 'move') or R ('rotate') on the selected camera with the pointer at `start`, as Blender's on a camera: it
     * moves anywhere, or turns where it stands to look elsewhere, shown in Layout view only until `commitTransform` keys
     * it (or `cancel`). Refused with 'locked' or 'riding' while the camera is not moved by hand, false otherwise.
     */
    beginCameraTransform(kind, start) {
      if (!active || drag || !cameraSelected) return false;
      if (refused()) return refused();
      const cam = sceneCamera(cameraRecord(), canvas()), eye = placeCamera(cam, canvas()).eye;
      const transform = kind === 'move' ? beginTransform({kind: 'move', figure: {uid: null, at: eye}, pivot: eye, start})
        : {kind: 'aim', uid: null, start, last: start, axis: null};
      drag = {kind: 'transform', camera: true, document: editor._documentToken, start: cam, transform, values: null, held: false, away: false};
      changed();
      return true;
    },
    /** A click on a path or one of its points: Delete and G then act on it. */
    selectPath(id, index = -1) {
      if (!active || drag) return false;
      cameraSelected = false;
      path.select(id, index);
      return true;
    },
    /** A click on a 3D figure: it becomes the stage's selection, its layer the active one. */
    selectFigure(uid) {
      if (!active || drag) return false;
      cameraSelected = false;
      path.select(null);
      editor.select(uid, -1);
      changed();
      return editor.selectedUid === uid;
    },
    /** A click on a 3D figure's joint: it becomes the stage's selection, as a click on it there makes it. */
    selectJoint(uid, joint) {
      if (!active || drag) return false;
      cameraSelected = false;
      path.select(null);
      editor.select(uid, joint);
      changed();
      return editor.selectedUid === uid && editor.selectedJoint === joint;
    },
    /** Starts turning the selected 3D joint, in the editor's drag. Refused (false) on a locked layer, without a 3D
     * joint selected, or when the editor will not start the drag. */
    beginPose() {
      if (!active || drag || !editor.getSpatialPose?.()) return false;
      if (editor.getLayer(editor.layerForUid(editor.selectedUid))?.locked) return false;
      if (!editor.beginDrag('Rotate articulated joint')) return false;
      drag = {kind: 'pose', document: editor._documentToken, moved: false};
      return true;
    },
    /** The turning joint's pose now (`{bend, turn, pitch}`, the rings' answer), the whole figure's when `wholeFigure`. */
    movePose(pose, wholeFigure = false) {
      if (drag?.kind !== 'pose' || !pose) return;
      editor.setSpatialPose(pose, {wholeFigure});
      drag.moved = true;
      changed();
    },
    /**
     * Starts dragging a joint of 3D figure `uid` where it is seen, as the stage's handles are dragged: `joint` is dragged by
     * its place `at` (Layout space), which the bone it hangs from carries, or with `end` by its own free end. That bone turns
     * so the place follows the pointer (a planted hand or foot takes its whole limb along). Answers true; 'figure' when it is
     * the figure itself that such a drag moves (its root, or what hangs straight from it); 'locked' on a locked layer; or
     * false.
     */
    beginJoint({uid, joint, end = false, at}) {
      if (!active || drag) return false;
      const figure = scene().figures.find(f => f.uid === uid), segments = geometryOf(editor, uid)?.fig?.segments;
      if (!figure || !segments) return false;
      if (editor.getLayer?.(figure.layer)?.locked) return 'locked';
      const above = index => segments.findIndex(s => s.segment_id === segments[index]?._stykRig?.spatial?.parent);
      const bone = end ? joint : above(joint);
      if (bone < 0 || (!end && above(bone) < 0)) return 'figure';
      cameraSelected = false;
      path.select(null);
      editor.select(uid, bone);
      if (!editor.beginDrag('Pose joint')) { editor.select(uid, joint); return false; }
      // Seen from where Layout view's camera is now, whatever the scene camera does.
      const turn = [view.yaw / DEGREE, view.pitch / DEGREE], k = sceneCamera(shownCamera(), canvas()).unit / figure.distance;
      const flat = p => { const [x, y] = turnVector(turn, [(p[0] - figure.at[0]) * k, -(p[1] - figure.at[1]) * k, (p[2] - figure.at[2]) * k]); return {x: figure.root[0] + x, y: figure.root[1] + y}; };
      drag = {kind: 'pose', document: editor._documentToken, moved: false, uid, joint, flat, turn, anchor: flat(at)};
      return true;
    },
    /** The dragged joint goes to `to` (Layout space); `stretch` lengthens its bone to reach. */
    moveJoint(to, {stretch = false} = {}) {
      if (drag?.kind !== 'pose' || !drag.flat) return;
      const p = drag.flat(to);
      if (editor.poseJoint(p.x, p.y, {anchor: drag.anchor, view: drag.turn, stretch, snap: false})) drag.moved = true;
      changed();
    },
    /** A click on a card or a 3D figure: its layer becomes the active layer. */
    pick(layerId) {
      if (!active || !layerId || editor.activeLayerId === layerId) return false;
      return editor.setActiveLayer(layerId) !== false;
    },
  };
}
