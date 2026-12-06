/**
 * Layout view's session (StykNowdz; docs/LAYOUT-VIEW.md): switching to and from Layout view, its own orbiting camera,
 * and the three things it edits. No DOM: layout-view.mjs draws it and turns pointer moves into these calls.
 *
 * Switching only shows and hides: it never edits the document, its history, the selection, the playhead or the stage's
 * own view. Layout view edits only when a drag ends, with one command each (one undo step):
 * - a layer's card dragged nearer or farther: its Distance from camera (`setLayerParallax`, as the Distance panel sets it);
 * - the camera swung round the stage, or dollied toward it: its Swing and Tilt, or Dolly (`setCameraValues`, as the
 *   camera panel sets them).
 * While a drag goes on, only Layout view shows the new value; leaving Layout view, Escape or a lost pointer drops it.
 * A click on a card or a 3D figure makes its layer the active layer, as the Layers panel does.
 */
import {layoutScene, sceneCamera, layerDistance, cameraDrag} from './layout-scene.mjs';
import {responseOf} from '../layer-distance.mjs';

const DEGREE = Math.PI / 180;
/** The views a key or a button jumps to: Front (as the camera sees it), Side (from the right), Top. */
export const LAYOUT_VIEWS = Object.freeze({front: [0, 0], side: [90, 0], top: [0, 89.9], angle: [35, 20]});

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
    return [{uid: object.unique_id, layer: editor.layerForUid(object.unique_id), root: [object.root_x, object.root_y], reach: reach * Math.abs(object.scale ?? 1)}];
  });
}

/**
 * @param {object} options
 * @param {object} options.editor the editor (its read view and its commands)
 * @param {() => void} [options.onChange] Layout view needs drawing again (its own state changed)
 */
export function createLayoutSession({editor, onChange = () => {}}) {
  let active = false, drag = null;
  const view = {yaw: LAYOUT_VIEWS.angle[0] * DEGREE, pitch: LAYOUT_VIEWS.angle[1] * DEGREE, dist: 2.6, target: [0, 0, 0], fov: .7, ortho: false};
  const changed = () => onChange();
  const canvas = () => [editor.report.canvas_width, editor.report.canvas_height];
  const layers = () => editor.getLayers().filter(layer => layer.kind === 'layer');
  const cameraRecord = () => editor.evaluatedFrame?.camera ?? null;

  /** The scene now, with what a drag in progress shows instead of the document's values. */
  function scene() {
    const shown = layers().map(layer => drag?.kind === 'card' && drag.id === layer.id && drag.distance !== undefined
      ? {...layer, parallax: {...(layer.parallax ?? {}), enabled: true, x: responseOf(drag.distance), y: responseOf(drag.distance), reference: layer.parallax?.reference ?? {x: 0, y: 0}}}
      : layer);
    const camera = drag?.kind === 'camera' && drag.values ? {...(cameraRecord() ?? {}), ...drag.values} : cameraRecord();
    return layoutScene({canvas: canvas(), camera, layers: shown, figures: spatialFigures(editor)});
  }

  /** Points Layout view's camera at the stage's centre, from `name`'s angle (LAYOUT_VIEWS): Front is the scene camera's
   * own angle, its Swing and Tilt. */
  function setView(name) {
    const [yaw, pitch] = LAYOUT_VIEWS[name] ?? LAYOUT_VIEWS.angle;
    const cam = sceneCamera(cameraRecord(), canvas());
    view.target = [cam.centre[0] / cam.unit, -cam.centre[1] / cam.unit, 0];
    view.yaw = (yaw + (name === 'front' ? cam.swing : 0)) * DEGREE;
    view.pitch = (pitch + (name === 'front' ? cam.tilt : 0)) * DEGREE;
    view.dist = name === 'front' ? 1 / cam.push : 2.6;
    changed();
  }

  /** Drops a drag in progress without editing anything. */
  function cancel() {
    if (!drag) return false;
    drag = null;
    changed();
    return true;
  }

  return {
    get active() { return active; },
    get dragging() { return drag?.kind ?? null; },
    view,
    scene,
    setView,
    /** Shows Layout view. Nothing in the document changes. */
    enter() {
      if (active) return false;
      active = true;
      setView('angle');
      return true;
    },
    /** Back to the stage: a drag in progress is dropped. Nothing in the document changes. */
    leave() {
      if (!active) return false;
      cancel();
      active = false;
      changed();
      return true;
    },
    cancel,
    /** Turns Layout view's own camera (radians); never the scene camera. */
    orbit(dYaw, dPitch) {
      view.yaw += dYaw;
      view.pitch = Math.max(-89.9 * DEGREE, Math.min(89.9 * DEGREE, view.pitch + dPitch));
      changed();
    },
    /** Moves Layout view's camera along its own axes (`right`, `up`: its frame's) by Layout units. */
    pan(dx, dy, right, up) {
      view.target = view.target.map((v, i) => v - right[i] * dx + up[i] * dy);
      changed();
    },
    zoom(factor) {
      view.dist = Math.max(.05, Math.min(200, view.dist * factor));
      changed();
    },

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
    /** Starts dragging the scene camera. Refused (false) while the Camera layer is locked. */
    beginCamera() {
      if (!active || editor.getLayer('camera')?.locked) return false;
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
      drag = null;
      let edited = null;
      if (done?.kind === 'card' && done.distance !== undefined && Math.abs(done.distance - done.start) > 1e-9) {
        const response = responseOf(done.distance);
        editor.setLayerParallax(done.id, {enabled: true, x: response, y: response});
        edited = 'distance';
      } else if (done?.kind === 'camera' && done.values) {
        const now = cameraRecord() ?? {};
        const values = Object.fromEntries(Object.entries(done.values).filter(([key, value]) => (now[key] ?? 0) !== value));
        if (Object.keys(values).length) {
          editor.setCameraValues(values);
          edited = 'camera';
        }
      }
      changed();
      return edited;
    },
    /** A click on a card or a 3D figure: its layer becomes the active layer. */
    pick(layerId) {
      if (!active || !layerId || editor.activeLayerId === layerId) return false;
      return editor.setActiveLayer(layerId) !== false;
    },
  };
}
