/**
 * Layout view (StykNowdz; docs/LAYOUT-VIEW.md): the scene in 3D, in place of the stage, until Back to stage.
 *
 * It lies over the stage (the stage itself is not hidden, resized or refitted, so its zoom, pan and selection are as
 * they were when you come back), takes the pointer and the keys it uses, and draws with the 3D Nowdz viewport's camera
 * and quads (src/modeler/viewport.mjs). Every change to the document goes through layout-session.mjs, at the end of a
 * drag. It draws again only when what it shows changes: the document's revision, the playhead, the active layer, its
 * own camera or a picture that came.
 */
import {cameraFrame, drawImagePlane, insidePolygon} from '../modeler/viewport.mjs';
import {createLayoutSession} from './layout-session.mjs';
import {distanceAtDepth, jointPlaces, turnVector, unturnVector} from './layout-scene.mjs';
import {createLayoutPictures, TURN_STEP} from './layout-pictures.mjs';
import {createSpatialGizmo, drawRotationGizmo, startRotationGizmo, rotateGizmo, figureScreen} from '../spatial-gizmo.mjs';
import {spatialControlMode} from '../spatial-controls.mjs';
import {distanceText} from '../layer-distance.mjs';
import {t as interfaceText} from '../localization.mjs';

const COLORS = Object.freeze({background: '#1d2027', grid: 'rgba(255,255,255,.06)', stage: 'rgba(255,255,255,.35)', card: 'rgba(255,255,255,.18)',
  cardActive: '#ff8a1f', camera: '#5fb3ff', cameraBody: 'rgba(95,179,255,.25)', label: 'rgba(255,255,255,.8)', figure: 'rgba(255,255,255,.12)',
  joint: '#ffffff', jointSelected: '#ff8a1f', bone: 'rgba(255,255,255,.55)'});
/** A joint is picked within this many pixels. */
const JOINT_PICK = 8;
/** A press moves this many pixels before it is a drag (less is a click). */
const CLICK = 4;
/** Orbit speed: radians a pixel. */
const ORBIT = .008;

const add = (a, b) => a.map((v, i) => v + b[i]);
/** The turn a 3D figure's picture is drawn at for Layout view's camera, in the pictures' steps, so joints and rings sit on it. */
const pictureTurn = view => [view.yaw, view.pitch].map(a => Math.round(a * 180 / Math.PI / TURN_STEP) * TURN_STEP);

/** The 3D joints of the figure `uid` on show (the stage's geometry, editor.geometry), in figure space as the stage shows it:
 * `{joint, origin, parent}`, with its object; null when it is not a posable 3D figure. */
function figureJoints(editor, uid) {
  const g = [...(editor.geometry?.objects?.values() ?? [])].find(o => o?.obj?.unique_id === uid);
  if (!g?.obj || !g.fig) return null;
  const shown = figureScreen(g.fig, g.obj), byId = new Map(g.fig.segments.map((s, i) => [s.segment_id, i]));
  const joints = [];
  g.segments.forEach((s, joint) => {
    if (!s?.spatialFrame?.origin || s.static) return;
    const parent = byId.get(s.seg?._stykRig?.spatial?.parent);
    joints.push({joint, origin: shown.screen(s.spatialFrame.origin), parent: parent ?? -1});
  });
  return joints.length ? {object: g.obj, joints} : null;
}
const scaled = (a, k) => a.map(v => v * k);

/**
 * @param {object} options
 * @param {HTMLElement} options.stage the stage (#viewport) Layout view lies over
 * @param {HTMLButtonElement} [options.button] the stage header's Layout toggle
 * @param {object} options.editor
 * @param {object} options.pictureSource `{document, engine, current}` for layout-pictures.mjs
 * @param {() => boolean} [options.isPlaying] @param {() => void} [options.pause]
 * @param {() => boolean} [options.allowed] whether Layout view may show (the Animate workspace, no dialog in the way)
 * @param {(kind: string) => void} [options.onEdit] Layout view edited the document (draw the app again)
 * @param {(message: string) => void} [options.toast]
 */
export function createLayoutView({stage, button = null, editor, pictureSource, isPlaying = () => false, pause = () => {}, allowed = () => true, onEdit = () => {}, onLayer = () => {}, toast = () => {}}) {
  const doc = stage.ownerDocument;
  const root = doc.createElement('section');
  root.className = 'layout-view';
  root.hidden = true;
  root.tabIndex = 0;
  root.setAttribute('role', 'application');
  root.setAttribute('aria-label', interfaceText('layoutView.title'));
  root.innerHTML = `<canvas class="layout-canvas"></canvas>
    <div class="layout-bar" role="toolbar" aria-label="${interfaceText('layoutView.views')}">
      ${['angle', 'front', 'side', 'top'].map(name => `<button type="button" class="ui-button" data-variant="ghost" data-size="sm" data-layout-view="${name}">${interfaceText(`layoutView.${name}`)}</button>`).join('')}
      <button type="button" class="ui-button" data-variant="outline" data-size="sm" data-layout-back>${interfaceText('layoutView.back')}</button>
    </div>
    <p class="layout-hint">${interfaceText('layoutView.hint')}</p>
    <output class="layout-readout" aria-live="polite"></output>`;
  stage.after(root);
  const canvas = root.querySelector('canvas'), readout = root.querySelector('.layout-readout');
  const ctx = canvas.getContext('2d');

  let shownKey = '', dirty = true, frameRequest = 0, hits = [], press = null, gizmo = null;
  const session = createLayoutSession({editor, onChange: () => { dirty = true; }});
  const pictures = createLayoutPictures({...pictureSource, onReady: () => { dirty = true; }});

  /** Lies over the stage, the size it is. */
  function place() {
    Object.assign(root.style, {left: `${stage.offsetLeft}px`, top: `${stage.offsetTop}px`, width: `${stage.offsetWidth}px`, height: `${stage.offsetHeight}px`});
    const k = globalThis.devicePixelRatio || 1, w = Math.max(1, Math.round(stage.offsetWidth * k)), h = Math.max(1, Math.round(stage.offsetHeight * k));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; dirty = true; }
  }

  function readoutText(text) { if (readout.textContent !== text) readout.textContent = text; }

  /** Draws Layout view; answers what is under the pointer, front first, for picking. */
  function paint() {
    const k = globalThis.devicePixelRatio || 1, w = canvas.width / k, h = canvas.height / k;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.fillStyle = COLORS.background;
    ctx.fillRect(0, 0, w, h);
    const frame = cameraFrame(session.view, w, h), scene = session.scene();
    const active = editor.activeLayerId;
    const project = p => frame.project(p);
    const polygon = points => { const s = points.map(project); if (s.some(p => !p.ok)) return null; return s; };
    const strokePolygon = (points, style, width = 1, dash = []) => {
      if (!points) return;
      ctx.save(); ctx.strokeStyle = style; ctx.lineWidth = width; ctx.setLineDash(dash);
      ctx.beginPath(); points.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); ctx.closePath(); ctx.stroke(); ctx.restore();
    };
    const items = [];
    for (const card of scene.cards) {
      const centre = scaled(add(card.tl, card.br), .5);
      items.push({kind: 'card', card, depth: frame.toCamera(centre)[2], centre});
    }
    for (const figure of scene.figures) items.push({kind: 'figure', figure, depth: frame.toCamera(figure.at)[2] + 1e-6, centre: figure.at});
    // Back to front: farther from Layout view's eye first.
    items.sort((a, b) => a.depth - b.depth);
    const shown = new Set(), picked = [];
    for (const item of items) {
      if (item.kind === 'card') {
        const {card} = item, name = `card:${card.id}`;
        shown.add(name);
        const bitmap = pictures.picture(name, {layer: card.id, region: card.region});
        if (bitmap) drawImagePlane(ctx, frame, bitmap, {tl: card.tl, tr: card.tr, bl: card.bl}, card.id === active ? 1 : .9);
        const outline = polygon([card.tl, card.tr, card.br, card.bl]);
        strokePolygon(outline, card.id === active ? COLORS.cardActive : COLORS.card, card.id === active ? 2 : 1);
        if (outline) {
          ctx.fillStyle = COLORS.label; ctx.font = '12px system-ui, sans-serif';
          ctx.fillText(card.name, outline[0].x + 6, outline[0].y + 16);
          picked.push({kind: 'card', id: card.id, layer: card.id, points: outline, depth: item.depth, card});
        }
      } else {
        const {figure} = item, name = `figure:${figure.uid}`;
        shown.add(name);
        // A billboard facing Layout view's camera, its picture turned to Layout view's angle. The figure faces the way the
        // scene camera at rest looks (a Swing moves the camera, not the figure), so the turn is Layout view's own angle.
        const r = scaled(frame.right, figure.half), u = scaled(frame.up, figure.half);
        const corners = {tl: add(add(figure.at, scaled(r, -1)), u), tr: add(add(figure.at, r), u), bl: add(add(figure.at, scaled(r, -1)), scaled(u, -1))};
        const turn = [session.view.yaw * 180 / Math.PI, session.view.pitch * 180 / Math.PI];
        const bitmap = pictures.picture(name, {uid: figure.uid, turn, region: figure.region});
        if (bitmap) drawImagePlane(ctx, frame, bitmap, corners, 1);
        const box = polygon([corners.tl, corners.tr, add(corners.tr, scaled(u, -2)), corners.bl]);
        if (!bitmap) strokePolygon(box, COLORS.figure, 1, [4, 4]);
        if (box) picked.push({kind: 'figure', layer: figure.layer, points: box, depth: item.depth});
      }
    }
    pictures.keep(shown);
    // 3D figures' joints, on their pictures (front of everything, so they can be picked), and the selected joint's rings.
    const turn = pictureTurn(session.view);
    gizmo = null;
    for (const figure of scene.figures) {
      const found = figureJoints(editor, figure.uid);
      if (!found) continue;
      const places = jointPlaces({figure, unit: scene.cam.unit, joints: found.joints, scale: found.object.scale ?? 1, turn, right: frame.right, up: frame.up});
      const at = new Map(places.map(p => [p.joint, project(p.at)]));
      ctx.save(); ctx.strokeStyle = COLORS.bone; ctx.lineWidth = 1.5;
      for (const p of places) {
        const a = at.get(p.joint), b = at.get(p.parent);
        if (a?.ok && b?.ok) { ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(a.x, a.y); ctx.stroke(); }
      }
      for (const p of places) {
        const a = at.get(p.joint);
        if (!a?.ok) continue;
        const selected = editor.selectedUid === figure.uid && editor.selectedJoint === p.joint;
        ctx.fillStyle = selected ? COLORS.jointSelected : COLORS.joint;
        ctx.beginPath(); ctx.arc(a.x, a.y, selected ? 5.5 : 3.5, 0, Math.PI * 2); ctx.fill();
        picked.push({kind: 'joint', uid: figure.uid, joint: p.joint, layer: figure.layer, point: a, depth: Infinity});
        if (selected && editor.getSpatialPose?.())
          gizmo = createSpatialGizmo(editor, null, {turn: v => turnVector(turn, v), unturn: v => unturnVector(turn, v), center: {x: a.x, y: a.y}});
      }
      ctx.restore();
    }
    if (gizmo) drawRotationGizmo(ctx, gizmo);
    // The scene camera: its pyramid onto what it sees on the stage.
    const camera = scene.camera, eye = project(camera.eye), corners = camera.corners.map(project);
    if (eye.ok && corners.every(p => p.ok)) {
      ctx.save(); ctx.strokeStyle = COLORS.camera; ctx.lineWidth = session.dragging === 'camera' ? 2 : 1.25;
      ctx.beginPath(); for (const c of corners) { ctx.moveTo(eye.x, eye.y); ctx.lineTo(c.x, c.y); } ctx.stroke();
      strokePolygon(corners, COLORS.camera, 2);
      ctx.fillStyle = COLORS.cameraBody; ctx.beginPath(); ctx.arc(eye.x, eye.y, 9, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = COLORS.camera; ctx.stroke();
      ctx.fillStyle = COLORS.camera; ctx.font = '12px system-ui, sans-serif'; ctx.fillText(interfaceText('layoutView.camera'), eye.x + 12, eye.y - 10);
      ctx.restore();
      picked.push({kind: 'camera', point: eye, depth: Infinity});
    }
    return picked.reverse();
  }

  /** What the pointer at `x`, `y` is over: the camera first, then the nearest card or figure. */
  function hitAt(x, y) {
    const camera = hits.find(hit => hit.kind === 'camera' && Math.hypot(hit.point.x - x, hit.point.y - y) <= 14);
    if (camera) return camera;
    const joint = hits.filter(hit => hit.kind === 'joint').map(hit => ({hit, d: Math.hypot(hit.point.x - x, hit.point.y - y)})).filter(({d}) => d <= JOINT_PICK).sort((a, b) => a.d - b.d)[0];
    if (joint) return joint.hit;
    return hits.filter(hit => hit.points && insidePolygon(hit.points.map(p => [p.x, p.y]), x, y)).sort((a, b) => b.depth - a.depth)[0] ?? null;
  }

  function loop() {
    frameRequest = 0;
    if (!session.active) return;
    if (!allowed()) { close(); return; }
    place();
    const key = [editor.revision, editor.tick, editor.activeLayerId, editor.layerRevision, editor.selectedUid, editor.selectedJoint, canvas.width, canvas.height].join('|');
    if (dirty || key !== shownKey) {
      dirty = false; shownKey = key;
      try { hits = paint(); } catch (error) { console.warn('Layout view could not draw', error); }
    }
    frameRequest = globalThis.requestAnimationFrame(loop);
  }

  function syncButton() {
    if (!button) return;
    button.setAttribute('aria-pressed', String(session.active));
  }

  function open() {
    if (session.active || !allowed()) return false;
    pictures.reopen();
    session.enter();
    root.hidden = false;
    dirty = true;
    syncButton();
    place();
    root.focus({preventScroll: true});
    if (!frameRequest) frameRequest = globalThis.requestAnimationFrame(loop);
    return true;
  }

  function close() {
    if (!session.active) return false;
    press = null;
    session.leave();
    root.hidden = true;
    pictures.close();
    if (frameRequest) globalThis.cancelAnimationFrame(frameRequest);
    frameRequest = 0;
    hits = [];
    syncButton();
    if (doc.activeElement === root || root.contains(doc.activeElement)) stage.focus({preventScroll: true});
    return true;
  }

  const toggle = () => session.active ? close() : open();
  button?.addEventListener('click', () => toggle());
  root.querySelector('[data-layout-back]').addEventListener('click', () => close());
  root.querySelector('.layout-bar').addEventListener('click', event => {
    const name = event.target.closest('[data-layout-view]')?.dataset.layoutView;
    if (name) session.setView(name);
  });

  // The pointer: orbit and pan Layout view's own camera; drag a card or the scene camera; click a card or figure.
  const pointer = event => { const r = canvas.getBoundingClientRect(); return [event.clientX - r.left, event.clientY - r.top]; };
  canvas.addEventListener('pointerdown', event => {
    if (press) return;
    const [x, y] = pointer(event);
    canvas.setPointerCapture?.(event.pointerId);
    // The selected joint's rings come first, as on the stage: a press on them turns the joint at once.
    const rings = event.button === 0 && gizmo ? startRotationGizmo(gizmo, {x, y}) : null;
    if (rings) {
      if (isPlaying()) pause();
      if (session.beginPose()) {
        press = {id: event.pointerId, x, y, last: [x, y], mode: 'pose', rings, moved: true};
        event.preventDefault();
        return;
      }
      toast(interfaceText('layoutView.figureLocked'));
    }
    const hit = event.button === 0 ? hitAt(x, y) : null;
    let mode = event.button === 2 || (event.button !== 2 && event.shiftKey && !hit) ? 'pan' : 'orbit';
    if (hit?.kind === 'camera') mode = event.shiftKey ? 'dolly' : 'swing';
    else if (hit?.kind === 'joint') mode = 'joint';
    else if (hit?.kind === 'card') mode = 'card';
    else if (hit?.kind === 'figure') mode = 'figure';
    press = {id: event.pointerId, x, y, last: [x, y], mode, hit, moved: false};
    event.preventDefault();
  });
  canvas.addEventListener('pointermove', event => {
    if (!press || event.pointerId !== press.id) return;
    const [x, y] = pointer(event), dx = x - press.last[0], dy = y - press.last[1];
    press.last = [x, y];
    if (press.mode === 'pose') {
      session.movePose(rotateGizmo(press.rings, {x, y}, event.shiftKey), spatialControlMode(editor) === 'figure');
      return;
    }
    if (!press.moved && Math.hypot(x - press.x, y - press.y) < CLICK) return;
    if (!press.moved) {
      press.moved = true;
      // An edit begins: playback stops so it edits the frame on show; a locked layer or camera says so.
      if (press.mode === 'card' || press.mode === 'swing' || press.mode === 'dolly') {
        if (isPlaying()) pause();
        const began = press.mode === 'card' ? session.beginCard(press.hit.id) : session.beginCamera();
        if (!began) {
          toast(press.mode === 'card' ? interfaceText('layoutView.locked', {name: press.hit.card.name}) : interfaceText('layoutView.cameraLocked'));
          press.mode = 'orbit';
        }
      }
    }
    const frame = cameraFrame(session.view, canvas.clientWidth, canvas.clientHeight);
    if (press.mode === 'orbit' || press.mode === 'figure' || press.mode === 'joint') session.orbit(-dx * ORBIT, dy * ORBIT);
    else if (press.mode === 'pan') { const k = frame.unitsPerPixel(session.view.target); session.pan(dx * k, dy * k, frame.right, frame.up); }
    else if (press.mode === 'swing' || press.mode === 'dolly') {
      session.moveCamera(x - press.x, y - press.y, press.mode === 'dolly');
      const c = session.scene().cam;
      readoutText(press.mode === 'dolly' ? `Dolly ${Math.round(c.dolly)}` : `Swing ${c.swing}°  Tilt ${c.tilt}°`);
    } else if (press.mode === 'card') {
      // Along the card's own depth on screen; looking straight down it, up is farther.
      const card = press.hit.card, centre = scaled(add(card.tl, card.br), .5);
      const a = frame.project(centre), b = frame.project(add(centre, [0, 0, -.1]));
      const along = a.ok && b.ok ? [(b.x - a.x) / .1, (b.y - a.y) / .1] : [0, 0], len = Math.hypot(...along);
      const travel = [x - press.x, y - press.y];
      const deeper = len > 8 ? (travel[0] * along[0] + travel[1] * along[1]) / (len * len) : -travel[1] / 120;
      const distance = distanceAtDepth(1 - card.distance - deeper);
      session.moveCard(distance);
      readoutText(interfaceText('layoutView.distance', {name: card.name, value: distanceText(distance)}));
    }
  });
  const release = commit => event => {
    if (!press || (event && event.pointerId !== press.id)) return;
    const done = press;
    press = null;
    if (!done.moved && commit && done.mode === 'joint') {
      if (session.selectJoint(done.hit.uid, done.hit.joint)) { session.pick(done.hit.layer); onLayer(done.hit.layer); }
      dirty = true;
      return;
    }
    if (!done.moved && commit && (done.mode === 'card' || done.mode === 'figure')) {
      if (session.pick(done.hit.layer)) onLayer(done.hit.layer);
      dirty = true;
      return;
    }
    if (!session.dragging) return;
    if (!commit) { session.cancel(); readoutText(''); return; }
    const edited = session.commit();
    readoutText('');
    if (edited) onEdit(edited);
  };
  canvas.addEventListener('pointerup', release(true));
  canvas.addEventListener('pointercancel', release(false));
  canvas.addEventListener('lostpointercapture', release(false));
  canvas.addEventListener('contextmenu', event => event.preventDefault());
  canvas.addEventListener('wheel', event => { event.preventDefault(); session.zoom(Math.exp(event.deltaY * .0015)); }, {passive: false});

  // Keys: Layout view's own, and none of the stage's (which acts on what you cannot see here). Ctrl/Cmd shortcuts (undo,
  // save), Space (play) and the function keys still reach the app.
  root.addEventListener('keydown', event => {
    const own = {Escape: () => { if (!session.cancel()) close(); press = null; }, Digit1: () => session.setView('front'), Digit3: () => session.setView('side'),
      Digit7: () => session.setView('top'), Digit5: () => session.setView('angle'), Numpad1: () => session.setView('front'), Numpad3: () => session.setView('side'),
      Numpad7: () => session.setView('top'), Numpad5: () => session.setView('angle')}[event.code];
    if (own && !event.ctrlKey && !event.metaKey && !event.altKey && event.target.closest?.('input,select,textarea') == null) {
      event.preventDefault(); event.stopPropagation(); own(); return;
    }
    if (event.ctrlKey || event.metaKey || event.code === 'Space' || /^F\d+$/.test(event.key)) return;
    event.stopPropagation();
  });

  return {
    open, close, toggle, session,
    get active() { return session.active; },
    /** Draw again (the app changed something Layout view shows that its key does not see). */
    invalidate() { dirty = true; },
    dispose() { close(); root.remove(); },
  };
}
