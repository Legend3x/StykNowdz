/**
 * Layout view (StykNowdz; docs/LAYOUT-VIEW.md): the scene in 3D, in place of the stage, until Back to stage.
 *
 * It lies over the stage (the stage itself is not hidden, resized or refitted, so its zoom, pan and selection are as
 * they were when you come back), takes the pointer and the keys it uses, and draws with the 3D Nowdz viewport's camera
 * and quads (src/modeler/viewport.mjs). With WebGL its pictures and its 3D figures, posed in 3D (layout-meshes.mjs),
 * are drawn with a depth buffer (src/modeler/depth-pass.mjs), so a figure and a card in front of each other overlap as
 * they stand; without it, cards and figures' pictures are laid on back to front. Every change to the document goes
 * through layout-session.mjs, at the end of a
 * drag. It draws again only when what it shows changes: the document's revision, the playhead, the active layer, its
 * own camera or a picture that came.
 */
import {cameraFrame, drawImagePlane, insidePolygon} from '../modeler/viewport.mjs';
import {createLayoutSession, figureJoints, freeEnds, figureOf} from './layout-session.mjs';
import {distanceAtDepth, jointPlaces, jointPoints, turnVector, unturnVector, stagePointAt, sceneCamera, placeCamera} from './layout-scene.mjs';
import {pathPlane, pointOnPlane, viewAxes, PATH_STEPS} from '../camera-path.mjs';
import {MotionTrails} from '../motion-path.mjs';
import {createLayoutPictures, TURN_STEP} from './layout-pictures.mjs';
import {createDepthPass, vertexBatch} from '../modeler/depth-pass.mjs';
import {meshDefinition, placeMatrix, multiply, affine, meshTriangles, pictureQuad, meshBox, createTextureCache} from './layout-meshes.mjs';
import {createFaceTextures} from './layout-face.mjs';
import {createLayoutTrails} from './layout-trails.mjs';
import {previewPoint, turnAngle} from './layout-transform.mjs';
import {pointerRay, surfaceUnder, gripDepth, zoomed, boxAround} from './layout-navigate.mjs';
import {createSpatialGizmo, drawNameTag, drawRotationGizmo, startRotationGizmo, rotateGizmo} from '../spatial-gizmo.mjs';
import {spatialControlMode} from '../spatial-controls.mjs';
import {jointChoices} from '../canvas-interactions.mjs';
import {distanceText} from '../layer-distance.mjs';
import {t as interfaceText} from '../localization.mjs';

const COLORS = Object.freeze({background: '#1d2027', grid: 'rgba(255,255,255,.06)', stage: 'rgba(255,255,255,.35)', card: 'rgba(255,255,255,.18)',
  cardActive: '#ff8a1f', camera: '#5fb3ff', cameraBody: 'rgba(95,179,255,.25)', label: 'rgba(255,255,255,.8)', figure: 'rgba(255,255,255,.12)',
  joint: '#ffffff', jointSelected: '#ff8a1f', bone: 'rgba(255,255,255,.55)', selected: '#ff8a1f',
  path: '#7ee08a', pathIdle: 'rgba(126,224,138,.45)'});
/** G, R and S: Blender's move, turn and size of the selected 3D figure; X, Y and Z keep it to one axis. */
const TRANSFORM_KEYS = Object.freeze({KeyG: 'move', KeyR: 'rotate', KeyS: 'scale'}), AXIS_KEYS = Object.freeze({KeyX: 'x', KeyY: 'y', KeyZ: 'z'});
/** A joint is picked within this many pixels. */
const JOINT_PICK = 8;
/** Another joint wins over the rings of the selected one within this many pixels. */
const JOINT_OVER_RINGS = 7;
/** A click on a joint within this many pixels and after this many milliseconds of the last takes the next one that shares its place. */
const SAME_CLICK = 5, NEXT_CLICK = 350;
/** A press moves this many pixels before it is a drag (less is a click). */
const CLICK = 4;
/** Orbit speed: radians a pixel. */
const ORBIT = .008;
/** The camera's frame is picked (to slide it) within this many pixels of its edge. */
const FRAME_PICK = 7;
/** A point of the camera's path is picked within this many pixels, the path itself within these. */
const PATH_POINT_PICK = 9, PATH_PICK = 6;
/** A locked zoom with the wheel is one edit once the wheel has been still this long (ms). */
const WHEEL_SETTLE = 350;
/** How long a note under the toolbar stays (ms). */
const NOTE_TIME = 2200;
/** The camera path: at most this many ticks of it, sampled a few milliseconds a frame until it is whole. */
const PATH_POINTS = 600, PATH_BUDGET = 4;
const SHOT = Object.freeze({kind: 'shot'});

const add = (a, b) => a.map((v, i) => v + b[i]);
/** The turn a 3D figure's picture is drawn at for Layout view's camera, in the pictures' steps, so joints and rings sit on it. */
const pictureTurn = view => [view.yaw, view.pitch].map(a => Math.round(a * 180 / Math.PI / TURN_STEP) * TURN_STEP);

const scaled = (a, k) => a.map(v => v * k);
/** How far the point `x`, `y` is from the screen segment `a`–`b`. */
function edgeDistance(a, b, x, y) {
  const [dx, dy] = [b.x - a.x, b.y - a.y], len = dx * dx + dy * dy;
  const t = len > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / len)) : 0;
  return Math.hypot(a.x + dx * t - x, a.y + dy * t - y);
}

/** Whether Layout view is offered (docs/LAYOUT-VIEW.md, "Shown or hidden"): false takes the Layout button out of the
 * stage header and the view never opens, as for 1.7.3. */
export const LAYOUT_VIEW_READY = true;

/** Layout view while it's hidden: the Layout button leaves the stage header, and nothing opens. */
export function hiddenLayoutView(button = null) {
  button?.remove();
  return {open: () => false, close: () => false, toggle: () => false, drawPath: () => false, session: null, get active() { return false; }, invalidate() {}, dispose() {}};
}

/**
 * @param {object} options
 * @param {HTMLElement} options.stage the stage (#viewport) Layout view lies over
 * @param {HTMLButtonElement} [options.button] the stage header's Layout toggle
 * @param {object} options.editor
 * @param {object} options.pictureSource `{document, engine, current}` for layout-pictures.mjs
 * @param {() => boolean} [options.isPlaying] @param {() => void} [options.pause]
 * @param {() => boolean} [options.allowed] whether Layout view may show (the Animate workspace, no dialog in the way)
 * @param {(kind: string) => void} [options.onEdit] Layout view edited the document (draw the app again)
 * @param {(id: string) => void} [options.onPath] a camera path was drawn or clicked (show it in Camera → Motion)
 * @param {object} [options.paths] the stage's motion paths (layout-trails.mjs), with `nudge(steps)`, which widens or narrows a right-drag's reach, and
 *   `seek(tick)`, which goes to a frame
 * @param {object} [options.preview] the camera preview: `shown()` whether it is on, `show(on)`, and `picture(camera, {width, height, zoom, signal})`,
 *   the frame on show as a camera of its own sees it (an ImageBitmap or null)
 * @param {(message: string) => void} [options.toast]
 * @param {boolean} [options.ready] whether Layout view is offered (LAYOUT_VIEW_READY)
 */
export function createLayoutView({stage, button = null, editor, pictureSource, isPlaying = () => false, pause = () => {}, allowed = () => true, onEdit = () => {}, onLayer = () => {}, onPath = () => {}, paths = null, preview = null, toast = () => {}, ready = LAYOUT_VIEW_READY}) {
  if (!ready) return hiddenLayoutView(button);
  const doc = stage.ownerDocument;
  const root = doc.createElement('section');
  root.className = 'layout-view';
  root.hidden = true;
  root.tabIndex = 0;
  root.setAttribute('role', 'application');
  root.setAttribute('aria-label', interfaceText('layoutView.title'));
  root.innerHTML = `<canvas class="layout-canvas"></canvas>
    <div class="layout-bar" role="toolbar" aria-label="${interfaceText('layoutView.views')}">
      <button type="button" class="ui-button" data-variant="ghost" data-size="sm" data-layout-through aria-pressed="false" title="0">${interfaceText('layoutView.through')}</button>
      ${['angle', 'side', 'top'].map(name => `<button type="button" class="ui-button" data-variant="ghost" data-size="sm" data-layout-view="${name}" title="${({angle: 5, side: 3, top: 7})[name]}">${interfaceText(`layoutView.${name}`)}</button>`).join('')}
      <span class="layout-bar-gap" aria-hidden="true"></span>
      <button type="button" class="ui-button" data-variant="ghost" data-size="sm" data-layout-to-view title="Ctrl+Alt+0">${interfaceText('layoutView.toView')}</button>
      <button type="button" class="ui-button" data-variant="ghost" data-size="sm" data-layout-lock aria-pressed="false">${interfaceText('layoutView.lock')}</button>
      <button type="button" class="ui-button" data-variant="ghost" data-size="sm" data-layout-path aria-pressed="false">${interfaceText('layoutView.drawPath')}</button>
      ${preview ? `<button type="button" class="ui-button" data-variant="ghost" data-size="sm" data-layout-preview aria-pressed="false" title="${interfaceText('layoutView.previewHint')}">${interfaceText('layoutView.preview')}</button>` : ''}
      <button type="button" class="ui-button" data-variant="outline" data-size="sm" data-layout-back>${interfaceText('layoutView.back')}</button>
    </div>
    <div class="layout-preview" hidden aria-hidden="true"><canvas></canvas><span>${interfaceText('layoutView.camera')}</span></div>
    <p class="layout-hint">${interfaceText('layoutView.hint')}</p>
    <output class="layout-readout" aria-live="polite"></output>`;
  stage.after(root);
  const canvas = root.querySelector('canvas'), readout = root.querySelector('.layout-readout'), hint = root.querySelector('.layout-hint');
  const ctx = canvas.getContext('2d');

  let shownKey = '', dirty = true, frameRequest = 0, hits = [], press = null, gizmo = null, wheelTimer = 0, noteTimer = 0, pathMissing = '', turned = null;
  // Where the pointer is over the canvas (a transform starts from there), and a figure just placed: it shows where it went
  // until the engine's pose of it there comes (`settling`: its transform, its place before, the revision it made).
  let hover = null, settling = null;
  // The joint under the pointer (its hit, for its name), and the last click that took one.
  let hoverJoint = null, jointClick = null;
  // What was drawn, as places: what a zoom and a pan find under the pointer (layout-navigate.mjs).
  let drawn = {meshes: [], quads: []}, probe = null;
  const session = createLayoutSession({editor, onChange: () => { dirty = true; }});
  // The camera's path over the animation: the engine samples its shot at each tick (trails.rs, `shot`).
  const path = new MotionTrails(editor, {budgetMs: PATH_BUDGET});
  // The figures' motion paths.
  const trails = createLayoutTrails({editor, paths});
  const pictures = createLayoutPictures({...pictureSource, onReady: () => { dirty = true; }});
  // Drawing with a depth buffer, and the pictures of 3D figures' textures.
  const depth = createDepthPass(), textures = createTextureCache({onReady: () => { dirty = true; }}), faces = createFaceTextures(() => doc.createElement('canvas'));

  /** Lies over the stage, the size it is. */
  function place() {
    Object.assign(root.style, {left: `${stage.offsetLeft}px`, top: `${stage.offsetTop}px`, width: `${stage.offsetWidth}px`, height: `${stage.offsetHeight}px`});
    const k = globalThis.devicePixelRatio || 1, w = Math.max(1, Math.round(stage.offsetWidth * k)), h = Math.max(1, Math.round(stage.offsetHeight * k));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; dirty = true; }
  }

  function readoutText(text) { if (readout.textContent !== text) readout.textContent = text; }
  /** A short note under the toolbar that goes by itself (a key was made, the camera was held). */
  function note(text) {
    readoutText(text);
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => { if (readout.textContent === text) readoutText(''); }, NOTE_TIME);
  }
  /** The note after the scene camera was keyed: at the frame on show (counted from 1, as the timeline shows it). */
  const keyedNote = held => note(interfaceText(held ? 'layoutView.keyedHeld' : 'layoutView.keyed', {frame: (editor.tick ?? 0) + 1}));
  function syncToolbar() {
    root.querySelector('[data-layout-through]').setAttribute('aria-pressed', String(session.through));
    root.querySelector('[data-layout-lock]').setAttribute('aria-pressed', String(session.locked));
    root.querySelector('[data-layout-path]').setAttribute('aria-pressed', String(session.path.drawing));
    root.toggleAttribute('data-drawing', session.path.drawing);
    // The hint is about what is being done: drawing the camera's path, changing one, or everything else.
    const text = interfaceText(session.path.drawing ? 'layoutView.pathHint' : session.path.selected ? 'layoutView.pathEditHint' : 'layoutView.hint');
    if (hint.textContent !== text) hint.textContent = text;
  }
  /** Why the camera did not move: its layer is locked, or it is on a path. */
  const refusal = () => toast(interfaceText(session.refused === 'riding' ? 'layoutView.cameraRiding' : 'layoutView.cameraLocked'));

  /** How figure `figure`'s mesh `mesh` shows moved: by the transform going on, or by the one just made until the pose it
   * made comes (with the place the figure had before it, which the old pose is placed by). Null when it shows as it is. */
  function shownTransform(figure, mesh) {
    const live = session.transform;
    if (live?.uid === figure.uid) return {transform: live};
    if (settling?.uid !== figure.uid) return null;
    if ((mesh.revision ?? Infinity) >= settling.revision || editor._documentToken !== settling.document) { settling = null; return null; }
    return {transform: settling.transform, figure: settling.figure};
  }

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
    const shown = new Set(), picked = [], srcs = new Set();
    // With WebGL, pictures and meshes go to the depth pass (`runs`), and what is drawn over them waits until they are
    // laid on (`over`); without it, each is drawn in its turn, back to front.
    const clip = frame.clip(), gl = !depth.unavailable, runs = [], over = [], posed = new Map(), places = {meshes: [], quads: []};
    const then = draw => gl ? over.push(draw) : draw();
    const lay = (bitmap, corners, opacity) => {
      places.quads.push({corners, solid: (u, v) => showsAt(bitmap, u, v)});
      if (!gl) { drawImagePlane(ctx, frame, bitmap, corners, opacity); return; }
      const batch = pictureQuad(corners, frame, w, h, opacity, vertexBatch);
      if (batch) runs.push({image: bitmap, batch, blend: true});
    };
    for (const item of items) {
      if (item.kind === 'card') {
        // A layer with only 3D figures has no artwork for a card to show: an empty frame off by itself says nothing.
        if (item.card.bare) continue;
        const {card} = item, name = `card:${card.id}`;
        shown.add(name);
        const bitmap = pictures.picture(name, {layer: card.id, region: card.region});
        if (bitmap) lay(bitmap, {tl: card.tl, tr: card.tr, bl: card.bl}, card.id === active ? 1 : .9);
        const outline = polygon([card.tl, card.tr, card.br, card.bl]);
        then(() => {
          strokePolygon(outline, card.id === active ? COLORS.cardActive : COLORS.card, card.id === active ? 2 : 1);
          if (outline) { ctx.fillStyle = COLORS.label; ctx.font = '12px system-ui, sans-serif'; ctx.fillText(card.name, outline[0].x + 6, outline[0].y + 16); }
        });
        if (outline) picked.push({kind: 'card', id: card.id, layer: card.id, points: outline, depth: item.depth, card});
      } else {
        const {figure} = item;
        // In 3D: its mesh as the stage poses it, seen from Layout view's angle.
        const meshName = `mesh:${figure.uid}`, definition = gl ? meshDefinition(figureOf(editor, figure.uid)) : null;
        if (definition) shown.add(meshName);
        const mesh = definition ? pictures.mesh(meshName, figure.uid) : null;
        if (mesh && mesh.count === definition.count) {
          const shift = shownTransform(figure, mesh), placed = shift?.figure ?? figure;
          // The triangles are the same however the view, the camera and the layers move: only where they are placed changes.
          let place = placeMatrix({distance: placed.distance, anchor: placed.anchor, cam: scene.cam});
          if (shift) place = multiply(affine(p => previewPoint(shift.transform, p)), place);
          const matrix = multiply(clip, place), {parity} = mesh;
          const {plain, textured} = meshTriangles({definition, posed: mesh, makeBatch: vertexBatch});
          runs.push({image: null, batch: plain, matrix, parity});
          for (const run of textured) {
            const {src} = definition.textures[run.texture];
            srcs.add(src);
            let image = textures.get(src);
            // Its 2D face, as the pose has it, on the texture it is drawn on.
            if (image && mesh.face.length && definition.face?.texture === run.texture) {
              const {source} = definition.face, drawing = name => { const from = source(name); if (from) srcs.add(from); return from && textures.get(from); };
              image = faces.get(figure.uid, image, mesh.face, drawing);
            }
            runs.push({image, batch: run.batch, matrix, parity});
          }
          posed.set(figure.uid, true);
          places.meshes.push({uid: figure.uid, points: mesh.points, indices: definition.indices, place, parity});
          const box = meshBox(mesh.points, matrix, w, h);
          if (box) picked.push({kind: 'figure', uid: figure.uid, layer: figure.layer, points: box, depth: item.depth});
          if (box && editor.selectedUid === figure.uid) then(() => strokePolygon(box.map(p => ({x: p.x, y: p.y})), COLORS.selected, 1.5, [5, 4]));
          continue;
        }
        // Until then (or without WebGL), a picture facing Layout view's camera, turned to Layout view's angle. The
        // figure faces the way the scene camera at rest looks (a Swing moves the camera, not the figure), so the turn is
        // Layout view's own angle.
        const name = `figure:${figure.uid}`;
        shown.add(name);
        const r = scaled(frame.right, figure.half), u = scaled(frame.up, figure.half);
        const live = session.transform?.uid === figure.uid ? session.transform : null, at = live ? previewPoint(live, figure.at) : figure.at;
        const corners = {tl: add(add(at, scaled(r, -1)), u), tr: add(add(at, r), u), bl: add(add(at, scaled(r, -1)), scaled(u, -1))};
        const turn = [session.view.yaw * 180 / Math.PI, session.view.pitch * 180 / Math.PI];
        const bitmap = pictures.picture(name, {uid: figure.uid, turn, region: figure.region});
        if (bitmap) lay(bitmap, corners, 1);
        const box = polygon([corners.tl, corners.tr, add(corners.tr, scaled(u, -2)), corners.bl]);
        if (!bitmap) then(() => strokePolygon(box, COLORS.figure, 1, [4, 4]));
        if (box) picked.push({kind: 'figure', uid: figure.uid, layer: figure.layer, points: box, depth: item.depth});
        if (box && editor.selectedUid === figure.uid) then(() => strokePolygon(box, COLORS.selected, 1.5, [5, 4]));
      }
    }
    drawn = places;
    pictures.keep(shown);
    textures.keep(srcs);
    faces.keep(posed);
    if (gl) {
      const laid = runs.length ? depth.draw(canvas.width, canvas.height, vertexBatch().done(), null, runs) : null;
      if (laid) ctx.drawImage(laid, 0, 0, w, h);
      // WebGL turned out not to work: next time, everything is drawn without it.
      else if (runs.length) dirty = true;
      for (const draw of over) draw();
    }
    // 3D figures' joints, on their meshes (or their pictures), in front of everything so they can be picked, and the
    // selected joint's rings.
    gizmo = null;
    for (const figure of scene.figures) {
      const found = figureJoints(editor, figure.uid);
      if (!found) continue;
      // Turned exactly as Layout view looks at a figure drawn in 3D; in the pictures' steps on a picture.
      const inThreeD = posed.has(figure.uid), turn = inThreeD ? [session.view.yaw, session.view.pitch].map(a => a * 180 / Math.PI) : pictureTurn(session.view);
      const scale = found.object.scale ?? 1;
      // Looking through a turned camera, the rings turn with the picture (y goes down on screen).
      const [rs, rc] = [Math.sin(session.view.roll ?? 0), Math.cos(session.view.roll ?? 0)], rolled = ([x, y, z]) => [x * rc + y * rs, y * rc - x * rs, z], unrolled = ([x, y, z]) => [x * rc - y * rs, y * rc + x * rs, z];
      const placed = joints => inThreeD ? jointPoints({figure, unit: scene.cam.unit, joints, scale})
        : jointPlaces({figure, unit: scene.cam.unit, joints, scale, turn, right: frame.right, up: frame.up});
      let places = placed(found.joints);
      // Where each bone ends, so a click beside a joint takes the bone that runs that way.
      const tips = placed(found.joints.map(j => ({...j, origin: j.tip}))).map(p => project(p.at));
      // A figure being placed shows its joints where it goes; no rings meanwhile.
      const live = session.transform?.uid === figure.uid ? session.transform : null;
      if (live) places = places.map(p => ({...p, at: previewPoint(live, p.at)}));
      const at = new Map(places.map(p => [p.joint, project(p.at)]));
      ctx.save(); ctx.strokeStyle = COLORS.bone; ctx.lineWidth = 1.5;
      for (const p of places) {
        const a = at.get(p.joint), b = at.get(p.parent);
        if (a?.ok && b?.ok) { ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(a.x, a.y); ctx.stroke(); }
      }
      for (const [i, p] of places.entries()) {
        const a = at.get(p.joint), {parent, chain, count, name} = found.joints[i];
        if (!a?.ok) continue;
        const selected = editor.selectedUid === figure.uid && editor.selectedJoint === p.joint;
        ctx.fillStyle = selected ? COLORS.jointSelected : COLORS.joint;
        ctx.beginPath(); ctx.arc(a.x, a.y, selected ? 5.5 : 3.5, 0, Math.PI * 2); ctx.fill();
        picked.push({kind: 'joint', uid: figure.uid, joint: p.joint, layer: figure.layer, point: a, at: p.at, depth: Infinity, name, bone: {joint: p.joint, parent, chain, count, handle: a, from: a, to: tips[i].ok ? tips[i] : a}});
        if (selected && !live && editor.getSpatialPose?.())
          gizmo = createSpatialGizmo(editor, null, {turn: v => rolled(turnVector(turn, v)), unturn: v => unturnVector(turn, unrolled(v)), center: {x: a.x, y: a.y}});
      }
      // The ends of bones no other goes on from (a hand's, a head's), to drag them by.
      const ends = freeEnds(found.joints), endPlaces = live ? [] : placed(ends.map(j => ({...j, origin: j.tip})));
      ctx.globalAlpha = .8; ctx.lineWidth = 1.25;
      for (const [i, p] of endPlaces.entries()) {
        const a = project(p.at), b = at.get(p.joint);
        if (!a.ok) continue;
        if (b?.ok) { ctx.strokeStyle = COLORS.bone; ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(a.x, a.y); ctx.stroke(); }
        ctx.strokeStyle = COLORS.joint; ctx.beginPath(); ctx.arc(a.x, a.y, 3, 0, Math.PI * 2); ctx.stroke();
        picked.push({kind: 'end', uid: figure.uid, joint: p.joint, layer: figure.layer, point: a, at: p.at, depth: Infinity, name: ends[i].name});
      }
      ctx.restore();
    }
    if (gizmo) drawRotationGizmo(ctx, gizmo);
    const named = !press && hover && hoverJoint && picked.find(hit => hit.kind === 'joint' && hit.uid === hoverJoint.uid && hit.joint === hoverJoint.joint);
    if (named?.name && !(gizmo && editor.selectedUid === named.uid && editor.selectedJoint === named.joint)) drawNameTag(ctx, named.name, hover[0] + 12, hover[1] - 12);
    trails.paint(ctx, {view: session.view, frame, layout: scene, w, h});
    // The camera's path: where its eye is at each tick, a dot on each of its keys.
    const trail = path.peek(SHOT);
    if (trail?.points.size > 1) {
      ctx.save(); ctx.strokeStyle = COLORS.camera; ctx.globalAlpha = .55; ctx.lineWidth = 1.25; ctx.setLineDash([3, 4]);
      ctx.beginPath();
      let drawing = false;
      const keys = [];
      const stage = [editor.report.canvas_width, editor.report.canvas_height];
      for (const point of trail.points.values()) {
        const p = project(placeCamera(sceneCamera(point.camera, stage), stage).eye);
        if (!p.ok) { drawing = false; continue; }
        if (drawing) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y);
        drawing = true;
        // Its keys do nothing where it rides a path.
        if (point.key && !session.path.covers(point.tick)) keys.push(p);
      }
      ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = .9; ctx.fillStyle = COLORS.camera;
      for (const p of keys) { ctx.beginPath(); ctx.moveTo(p.x, p.y - 4.5); ctx.lineTo(p.x + 4.5, p.y); ctx.lineTo(p.x, p.y + 4.5); ctx.lineTo(p.x - 4.5, p.y); ctx.closePath(); ctx.fill(); }
      ctx.restore();
    }
    // The paths it is told to ride, their points, and the one being drawn.
    const polyline = points => {
      let on = false;
      ctx.beginPath();
      for (const p of points.map(project)) { if (p.ok) { if (on) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); } on = p.ok; }
      ctx.stroke();
    };
    ctx.save(); ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    for (const way of session.path.shown()) {
      const chosen = way.selected !== null, color = way.rides || chosen ? COLORS.path : COLORS.pathIdle;
      ctx.strokeStyle = color; ctx.lineWidth = chosen ? 3 : 2;
      polyline(way.curve);
      picked.push({kind: 'path', id: way.id, line: way.curve.map(project), places: way.curve, depth: Infinity});
      way.points.forEach((place, index) => {
        const p = project(place);
        if (!p.ok) return;
        ctx.fillStyle = way.selected === index ? COLORS.selected : color;
        ctx.beginPath(); ctx.arc(p.x, p.y, way.selected === index ? 6.5 : 5, 0, Math.PI * 2); ctx.fill();
        // The camera sets off from the ringed one.
        if (!index) { ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(p.x, p.y, 9.5, 0, Math.PI * 2); ctx.stroke(); }
        picked.push({kind: 'pathpoint', id: way.id, index, place, point: p, depth: Infinity});
      });
    }
    if (session.path.stroke) { ctx.strokeStyle = COLORS.path; ctx.lineWidth = 3; polyline(session.path.stroke); }
    ctx.restore();
    // The scene camera: its pyramid onto what it sees on the stage.
    const camera = scene.camera, eye = project(camera.eye), corners = camera.corners.map(project);
    if (eye.ok && corners.every(p => p.ok)) {
      ctx.save(); ctx.strokeStyle = COLORS.camera; ctx.lineWidth = session.dragging === 'camera' || session.cameraSelected ? 2 : 1.25;
      ctx.beginPath(); for (const c of corners) { ctx.moveTo(eye.x, eye.y); ctx.lineTo(c.x, c.y); } ctx.stroke();
      strokePolygon(corners, COLORS.camera, 2);
      ctx.fillStyle = COLORS.cameraBody; ctx.beginPath(); ctx.arc(eye.x, eye.y, 9, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = COLORS.camera; ctx.stroke();
      ctx.fillStyle = COLORS.camera; ctx.font = '12px system-ui, sans-serif'; ctx.fillText(interfaceText('layoutView.camera'), eye.x + 12, eye.y - 10);
      ctx.restore();
      picked.push({kind: 'camera', point: eye, depth: Infinity});
    }
    if (corners.every(p => p.ok)) {
      // Looking through the camera, what lies outside its frame is dimmed, as in Blender's camera view.
      if (session.through) {
        ctx.save(); ctx.fillStyle = 'rgba(0,0,0,.45)'; ctx.beginPath(); ctx.rect(0, 0, w, h);
        corners.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); ctx.closePath(); ctx.fill('evenodd');
        strokePolygon(corners, COLORS.camera, 2); ctx.restore();
      }
      picked.push({kind: 'frame', points: corners, depth: Infinity});
    }
    return picked.reverse();
  }

  /** Whether a picture shows anything at `u`, `v` across and down it (a layer's picture is clear where nothing is drawn). */
  function showsAt(bitmap, u, v) {
    probe ??= Object.assign(doc.createElement('canvas'), {width: 1, height: 1}).getContext('2d', {willReadFrequently: true});
    if (!probe) return true;
    try {
      probe.clearRect(0, 0, 1, 1);
      probe.drawImage(bitmap, Math.min(bitmap.width - 1, Math.floor(u * bitmap.width)), Math.min(bitmap.height - 1, Math.floor(v * bitmap.height)), 1, 1, 0, 0, 1, 1);
      return probe.getImageData(0, 0, 1, 1).data[3] > 8;
    } catch { return false; } // a picture let go of since it was drawn
  }

  /** What is under the pointer at `x`, `y`: `{frame, ray, surface}`, `surface` its place, or null over nothing. */
  function under(x, y) {
    const frame = cameraFrame(session.view, canvas.clientWidth, canvas.clientHeight), ray = pointerRay(frame, session.view.fov, x, y);
    return {frame, ray, surface: surfaceUnder(ray, drawn)};
  }

  /** Looks at the selected 3D figure (., Blender's View Selected), close enough to fill the view. */
  function lookAtSelected() {
    const uid = editor.selectedUid, mesh = drawn.meshes.find(m => m.uid === uid), figure = session.scene().figures.find(f => f.uid === uid);
    const box = mesh ? boxAround(mesh.points, mesh.place) : figure ? {centre: figure.at, size: 2 * figure.half} : null;
    if (box) session.look(box); else note(interfaceText('layoutView.selectFigure'));
  }

  /** The joint a click at `x`, `y` means (canvas-interactions.mjs jointChoices), or null. Clicked there again, the one the last click took;
   * `next` takes the one after it that shares the place. */
  function jointAt(x, y, {next = false} = {}) {
    const joints = hits.filter(hit => hit.kind === 'joint').map(hit => ({hit, d: Math.hypot(hit.point.x - x, hit.point.y - y)})).filter(({d}) => d <= JOINT_PICK).sort((a, b) => a.d - b.d);
    if (!joints.length) return null;
    const {uid} = joints[0].hit, own = hits.filter(hit => hit.kind === 'joint' && hit.uid === uid), choices = jointChoices({x, y}, own.map(hit => hit.bone), {radius: JOINT_PICK + .5});
    const again = jointClick?.uid === uid && editor.selectedUid === uid && editor.selectedJoint === jointClick.joint && Math.hypot(jointClick.x - x, jointClick.y - y) <= SAME_CLICK ? choices.indexOf(jointClick.joint) : -1;
    const joint = again < 0 ? choices[0] : choices[next ? (again + 1) % choices.length : again];
    return own.find(hit => hit.joint === joint) ?? joints[0].hit;
  }

  /** A click took the joint at `x`, `y`: at once after another there, the same one (a double-click), and later, the next that shares its place. */
  function clickJoint(x, y, time) {
    const hit = jointAt(x, y, {next: Boolean(jointClick) && time - jointClick.time > NEXT_CLICK});
    if (!hit) return;
    if (session.selectJoint(hit.uid, hit.joint)) { session.pick(hit.layer); onLayer(hit.layer); }
    jointClick = {uid: hit.uid, joint: hit.joint, x, y, time};
    dirty = true;
  }

  /** What the pointer at `x`, `y` is over: a point of the camera's path first, then the camera, then a joint, the camera's frame by its edge, the nearest 3D
   * figure, and the nearest card. */
  function hitAt(x, y) {
    const near = (hit, reach) => { const d = Math.hypot(hit.point.x - x, hit.point.y - y); return d <= reach ? d : Infinity; };
    const point = hits.filter(hit => hit.kind === 'pathpoint' && near(hit, PATH_POINT_PICK) < Infinity).sort((a, b) => near(a, PATH_POINT_PICK) - near(b, PATH_POINT_PICK))[0];
    if (point) return point;
    const camera = hits.find(hit => hit.kind === 'camera' && Math.hypot(hit.point.x - x, hit.point.y - y) <= 14);
    if (camera) return camera;
    const joint = jointAt(x, y);
    if (joint) return joint;
    const end = hits.filter(hit => hit.kind === 'end').map(hit => ({hit, d: Math.hypot(hit.point.x - x, hit.point.y - y)})).filter(({d}) => d <= JOINT_PICK).sort((a, b) => a.d - b.d)[0];
    if (end) return end.hit;
    const frame = hits.find(hit => hit.kind === 'frame' && hit.points.some((p, i) => edgeDistance(p, hit.points[(i + 1) % hit.points.length], x, y) <= FRAME_PICK));
    if (frame) return frame;
    // The camera's path, and the step of it the pointer is over (`step`).
    for (const hit of hits.filter(hit => hit.kind === 'path')) {
      const step = hit.line.findIndex((p, i) => i && p.ok && hit.line[i - 1].ok && edgeDistance(hit.line[i - 1], p, x, y) <= PATH_PICK);
      if (step > 0) return {...hit, step};
    }
    // A 3D figure before the cards it stands among (it is what the pointer is over, not the plane behind it).
    const under = hits.filter(hit => hit.kind !== 'frame' && hit.points && insidePolygon(hit.points, x, y));
    return under.filter(hit => hit.kind === 'figure').sort((a, b) => b.depth - a.depth)[0] ?? under.sort((a, b) => b.depth - a.depth)[0] ?? null;
  }

  function loop() {
    frameRequest = 0;
    if (!session.active) return;
    if (!allowed()) { close(); return; }
    place();
    zoomTurned();
    // Looking through the camera follows it (the playhead moved, an undo): before the key, so a move draws.
    session.setAspect(canvas.width / Math.max(1, canvas.height));
    if (session.follow()) dirty = true;
    syncToolbar();
    syncPreview();
    // The camera path is sampled a little each frame until it is whole (and again once the document changes).
    // Without an engine session (none holds the document) there is no path, and nothing is asked again until it changes.
    const pathStamp = `${editor.revision}|${editor.layerRevision}`;
    if (!path.peek(SHOT)?.complete && pathMissing !== pathStamp) {
      try { if (path.read([SHOT], {maxPoints: PATH_POINTS})[0]) dirty = true; else pathMissing = pathStamp; }
      catch (error) { pathMissing = pathStamp; console.warn('Layout view could not read the camera path', error); }
    }
    try { if (trails.sample()) dirty = true; } catch (error) { console.warn('Layout view could not read the motion paths', error); }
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
    onEdit('view');
    return true;
  }

  function close() {
    if (!session.active) return false;
    press = null;
    clearTimeout(wheelTimer); wheelTimer = 0; turned = null;
    session.leave();
    root.hidden = true;
    pictures.close();
    textures.clear(); faces.clear(); depth.release();
    livePicture?.abort(); liveKey = '';
    path.clear(); pathMissing = '';
    trails.clear(); canvas.style.cursor = '';
    if (frameRequest) globalThis.cancelAnimationFrame(frameRequest);
    frameRequest = 0;
    hits = []; drawn = {meshes: [], quads: []};
    syncButton();
    if (doc.activeElement === root || root.contains(doc.activeElement)) stage.focus({preventScroll: true});
    onEdit('view');
    return true;
  }

  // The camera preview: what the scene camera sees, in a corner. The app draws it with the engine's camera monitor (`paintPreview`);
  // while a drag moves the camera, which the document does not have yet, it is drawn through that camera instead.
  const previewBox = root.querySelector('.layout-preview'), previewCanvas = previewBox.querySelector('canvas');
  let previewDraft = null, livePicture = null, liveKey = '';
  /** Whether the preview shows: on, and not looking through the camera, which shows the same. */
  const previewShown = () => Boolean(preview && session.active && preview.shown() && !session.through);
  /** The preview's size in device pixels, and the engine's pixels per stage unit there. */
  function previewSize() {
    const {canvas_width: w, canvas_height: h} = editor.report, k = Math.min(globalThis.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(previewCanvas.clientWidth * k)), height = Math.max(1, Math.round(width * h / w));
    if (previewCanvas.width !== width || previewCanvas.height !== height) { previewCanvas.width = width; previewCanvas.height = height; }
    return {width, height, zoom: width / w, dpr: k};
  }
  function syncPreview() {
    root.querySelector('[data-layout-preview]')?.setAttribute('aria-pressed', String(Boolean(preview?.shown())));
    const shown = previewShown();
    if (previewBox.hidden === shown) { previewBox.hidden = !shown; if (shown) onEdit('preview'); }
    if (shown) previewBox.style.aspectRatio = `${editor.report.canvas_width} / ${editor.report.canvas_height}`;
    const camera = shown ? session.movingCamera : null;
    if (camera) void drawLive(camera);
    // Let go of, or put back: the camera monitor draws it again.
    else if (liveKey) { liveKey = ''; livePicture?.abort(); onEdit('preview'); }
  }
  /** Draws the preview through a camera being dragged: one picture at a time, the next through where the camera is by then. */
  async function drawLive(camera) {
    const key = JSON.stringify(camera);
    if (livePicture || key === liveKey) return;
    liveKey = key;
    const request = livePicture = new AbortController();
    try {
      const size = previewSize(), bitmap = await preview.picture(camera, {...size, signal: request.signal});
      if (bitmap && !request.signal.aborted) { const target = previewCanvas.getContext('2d'); target.clearRect(0, 0, size.width, size.height); target.drawImage(bitmap, 0, 0); }
      bitmap?.close();
    } catch (error) { if (error?.name !== 'AbortError') console.warn('The camera preview could not be drawn', error); }
    finally { if (livePicture === request) livePicture = null; }
  }
  /** Draws the preview with the engine's camera monitor: `draw(target, view, painted)` (engine-stage.mjs drawCameraMonitor), which paints only
   * once it has the picture, so the last one stays until then. Answers whether the preview shows. */
  function paintPreview(draw) {
    if (!previewShown() || previewBox.hidden || !previewCanvas.clientWidth) return false;
    if (session.movingCamera) return true;
    const size = previewSize();
    previewDraft ??= doc.createElement('canvas');
    if (previewDraft.width !== size.width || previewDraft.height !== size.height) { previewDraft.width = size.width; previewDraft.height = size.height; }
    const target = previewDraft.getContext('2d');
    let painted = false;
    target.setTransform(1, 0, 0, 1, 0, 0); target.clearRect(0, 0, size.width, size.height);
    draw(target, {...size, panX: 0, panY: 0, behind: true}, () => { painted = true; });
    if (painted) { const shown = previewCanvas.getContext('2d'); shown.clearRect(0, 0, size.width, size.height); shown.drawImage(previewDraft, 0, 0); }
    return true;
  }
  root.querySelector('[data-layout-preview]')?.addEventListener('click', () => { preview.show(!preview.shown()); syncPreview(); });

  const toggle = () => session.active ? close() : open();
  button?.addEventListener('click', () => toggle());
  root.querySelector('[data-layout-back]').addEventListener('click', () => close());
  root.querySelector('.layout-bar').addEventListener('click', event => {
    const name = event.target.closest('[data-layout-view]')?.dataset.layoutView;
    if (name) session.setView(name);
  });
  root.querySelector('[data-layout-through]').addEventListener('click', () => session.lookThrough());
  root.querySelector('[data-layout-to-view]').addEventListener('click', () => cameraToView());
  root.querySelector('[data-layout-lock]').addEventListener('click', () => {
    if (!session.setLocked(!session.locked)) refusal();
    syncToolbar();
  });
  root.querySelector('[data-layout-path]').addEventListener('click', () => { drawPath(!session.path.drawing); });

  /** Draw path: the next drag over the scene is the way the camera goes. */
  function drawPath(on = true) {
    if (press || session.dragging) return false;
    if (on && isPlaying()) pause();
    // From its own eye, the plane level with the camera is a line: look at it from the outside.
    if (on && session.through) session.setView('angle');
    if (!session.path.setDrawing(on)) toast(interfaceText('layoutView.cameraLocked'));
    readoutText('');
    syncToolbar();
    root.focus({preventScroll: true});
    return session.path.drawing;
  }
  /** Where the pointer is on the plane a path is drawn on: level with the camera (from the side, facing the view). */
  const drawnAt = (x, y, plane) => pointOnPlane(session.view, canvas.clientWidth, canvas.clientHeight, x, y, plane);

  /** Camera to view (Ctrl+Alt+0): the scene camera put where Layout view's camera is, keyed at the playhead. */
  function cameraToView() {
    if (press) return;
    if (isPlaying()) pause();
    const done = session.cameraToView();
    if (!done) toast(interfaceText('layoutView.noStage'));
    else if (done.locked || done.riding) refusal();
    else if (!done.edited) note(interfaceText('layoutView.unchanged'));
    else { keyedNote(done.held); onEdit('camera'); }
    syncToolbar();
  }

  // The pointer: orbit and pan Layout view's own camera; drag a card or the scene camera; click a card or figure.
  const pointer = event => { const r = canvas.getBoundingClientRect(); return [event.clientX - r.left, event.clientY - r.top]; };
  canvas.addEventListener('pointerdown', event => {
    // The keys come here after a click on it (G, R, S, the view keys): the presses below are kept from the browser, which
    // would otherwise give it them, and they stayed wherever they were (the button that opened Layout view, the timeline).
    if (!root.contains(doc.activeElement)) root.focus({preventScroll: true});
    if (press) return;
    const [x, y] = pointer(event);
    // During G, R or S, as in Blender: a click places the figure, the right button puts it back.
    if (session.dragging === 'transform') {
      event.preventDefault();
      if (event.button === 0) endTransform(true);
      else if (event.button === 2) endTransform(false);
      return;
    }
    canvas.setPointerCapture?.(event.pointerId);
    // A point of a motion path: dragged, its frame changes; with the right button, the frames beside it too. Twice, it is gone to.
    const along = (event.button === 0 && !event.altKey || event.button === 2) && !session.path.drawing ? trails.hit(x, y) : null;
    if (along) {
      event.preventDefault();
      if (isPlaying()) pause();
      if (event.button === 0 && trails.again(along, event.timeStamp)) { paths.seek(along.point.tick); return; }
      if (trails.begin(along, x, y, event.button === 2)) { press = {id: event.pointerId, x, y, last: [x, y], mode: 'trail', wheel: 0, moved: false}; dirty = true; return; }
    }
    // The selected joint's rings come first, as on the stage: a press on them turns the joint at once.
    // Another joint there is taken instead.
    const other = event.button === 0 && gizmo && Math.hypot(gizmo.center.x - x, gizmo.center.y - y) > JOINT_PICK
      && hits.some(hit => hit.kind === 'joint' && !(hit.uid === editor.selectedUid && hit.joint === editor.selectedJoint) && Math.hypot(hit.point.x - x, hit.point.y - y) < JOINT_OVER_RINGS);
    // The joint itself, in the middle of its rings, is dragged as any other.
    const middle = gizmo && Math.hypot(gizmo.center.x - x, gizmo.center.y - y) <= JOINT_PICK;
    const rings = event.button === 0 && gizmo && !other && !middle ? startRotationGizmo(gizmo, {x, y}) : null;
    if (rings) {
      if (isPlaying()) pause();
      if (session.beginPose()) {
        press = {id: event.pointerId, x, y, last: [x, y], mode: 'pose', rings, moved: true};
        event.preventDefault();
        return;
      }
      toast(interfaceText('layoutView.figureLocked'));
    }
    // As in 3D Nowdz: the right or middle button, or Alt with the left, orbits Layout view's camera (Shift: pans). The left
    // button alone picks and drags what it is over, and does nothing over empty space.
    const navigating = event.button === 1 || event.button === 2 || (event.button === 0 && event.altKey);
    const hit = navigating || event.button !== 0 ? null : hitAt(x, y);
    let mode = navigating ? (event.shiftKey ? 'pan' : 'orbit') : 'none', plane = null;
    if (session.path.drawing && !navigating) {
      // Drawing the camera's path: from wherever the press is.
      if (event.button !== 0) return;
      mode = 'draw'; plane = pathPlane(session.view, session.scene().camera.eye);
      session.path.draw(drawnAt(x, y, plane));
    } else if (hit?.kind === 'pathpoint') { mode = 'pathpoint'; plane = pathPlane(session.view, hit.place); }
    else if (hit?.kind === 'path') mode = 'path';
    else if (hit?.kind === 'camera') mode = event.shiftKey ? 'dolly' : 'swing';
    else if (hit?.kind === 'joint' || hit?.kind === 'end') mode = 'joint';
    else if (hit?.kind === 'frame') mode = 'slide';
    else if (hit?.kind === 'card') mode = 'card';
    else if (hit?.kind === 'figure') mode = 'figure';
    press = {id: event.pointerId, x, y, last: [x, y], mode, hit, plane, extend: event.ctrlKey || event.metaKey, moved: false, view: {...session.view, target: session.view.target.slice()}};
    event.preventDefault();
  });
  canvas.addEventListener('pointermove', event => {
    if (!press) {
      hover = pointer(event);
      if (session.dragging === 'transform') {
        session.moveTransform(hover, cameraFrame(session.view, canvas.clientWidth, canvas.clientHeight), {precise: event.shiftKey, snap: event.ctrlKey || event.metaKey});
        transformReadout();
      } else {
        const found = trails.hit(...hover);
        if (trails.hover(found)) { dirty = true; canvas.style.cursor = found ? 'grab' : ''; }
        const joint = found ? null : jointAt(...hover);
        if (joint?.uid !== hoverJoint?.uid || joint?.joint !== hoverJoint?.joint) { hoverJoint = joint; dirty = true; }
      }
      return;
    }
    if (event.pointerId !== press.id) return;
    const [x, y] = pointer(event), dx = x - press.last[0], dy = y - press.last[1];
    press.last = [x, y];
    if (press.mode === 'trail') {
      if (!press.moved && Math.hypot(x - press.x, y - press.y) < CLICK) return;
      press.moved = true;
      trails.move(x, y, {lock: event.shiftKey, stretch: event.ctrlKey || event.metaKey});
      dirty = true;
      return;
    }
    if (press.mode === 'pose') {
      press.turned ||= Math.hypot(x - press.x, y - press.y) > SAME_CLICK / 2;
      if (!press.turned) return;
      session.movePose(rotateGizmo(press.rings, {x, y}, event.shiftKey), spatialControlMode(editor) === 'figure');
      return;
    }
    if (press.mode === 'draw') { press.moved = true; session.path.draw(drawnAt(x, y, press.plane)); return; }
    if (!press.moved && Math.hypot(x - press.x, y - press.y) < CLICK) return;
    if (!press.moved) {
      press.moved = true;
      // An edit begins: playback stops so it edits the frame on show; a locked layer or camera says so.
      if (press.mode === 'card' || press.mode === 'swing' || press.mode === 'dolly' || press.mode === 'slide') {
        if (isPlaying()) pause();
        const began = press.mode === 'card' ? session.beginCard(press.hit.id) : press.mode === 'slide' ? session.beginSlide() : session.beginCamera();
        if (!began) {
          if (press.mode === 'card') toast(interfaceText('layoutView.locked', {name: press.hit.card.name})); else refusal();
          press.mode = 'none';
        }
      } else if (press.mode === 'pathpoint') {
        if (isPlaying()) pause();
        if (!session.path.beginPoint(press.hit.id, press.hit.index)) { refusal(); press.mode = 'none'; }
      } else if (press.mode === 'joint') {
        // Where it is seen: it goes with the pointer in the plane facing the view, as far off as it is.
        if (isPlaying()) pause();
        const {hit} = press;
        if (session.pick(hit.layer)) onLayer(hit.layer);
        const began = session.beginJoint({uid: hit.uid, joint: hit.joint, end: hit.kind === 'end', at: hit.at});
        press.facing = {at: hit.at, normal: viewAxes(session.view).back};
        press.grab = drawnAt(press.x, press.y, press.facing);
        if (began === 'figure' && press.grab && session.beginTransform('move', hit.uid, [press.x, press.y]) === true) press.mode = 'move';
        else if (began !== true || !press.grab) { if (began === 'locked') toast(interfaceText('layoutView.figureLocked')); else if (began === true) session.cancel(); press.mode = 'none'; }
      } else if (press.mode === 'orbit' || press.mode === 'pan') {
        // With Lock camera to view on, the move takes the scene camera along: one edit when it ends.
        if (press.mode === 'pan') { const grip = under(press.x, press.y); press.depth = gripDepth(grip.frame, session.view, grip.surface); }
        const how = session.beginNavigate();
        if (how === 'camera' && isPlaying()) pause();
        if (how === 'locked' || how === 'riding') refusal();
      }
    }
    const frame = cameraFrame(session.view, canvas.clientWidth, canvas.clientHeight);
    if (['none', 'figure', 'path'].includes(press.mode)) return;
    if (press.mode === 'joint') {
      const to = drawnAt(x, y, press.facing);
      if (to) session.moveJoint(to.map((v, i) => press.hit.at[i] + v - press.grab[i]), {stretch: event.ctrlKey || event.metaKey});
      return;
    }
    if (press.mode === 'move') { session.moveTransform([x, y], frame, {precise: event.shiftKey}); transformReadout(); return; }
    if (press.mode === 'pathpoint') { session.path.movePoint(drawnAt(x, y, press.plane)); return; }
    if (press.mode === 'orbit') session.orbit(-dx * ORBIT, dy * ORBIT);
    else if (press.mode === 'pan') { const k = press.depth * 2 * Math.tan(session.view.fov / 2) / frame.h; session.pan(dx * k, dy * k, frame.right, frame.up); }
    else if (press.mode === 'swing' || press.mode === 'dolly') {
      session.moveCamera(x - press.x, y - press.y, press.mode === 'dolly');
      const c = session.scene().cam;
      readoutText(press.mode === 'dolly' ? `Dolly ${Math.round(c.dolly)}` : `Swing ${c.swing}°  Tilt ${c.tilt}°`);
    } else if (press.mode === 'slide') {
      // Over the stage as the pointer crosses it, seen from where Layout view's camera was when the drag began (looking
      // through the camera, the view follows it, so the frame stays put and the stage slides under it).
      const w = canvas.clientWidth, h = canvas.clientHeight;
      session.moveSlide(stagePointAt(press.view, w, h, press.x, press.y), stagePointAt(press.view, w, h, x, y));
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
  /** Ends a press on the camera's path: one drawn, a point dragged, or a click on it (with Ctrl, a point added there). */
  function endPath(done, commit) {
    dirty = true;
    if (!commit) { session.cancel(); return; }
    if (done.mode === 'draw') {
      const id = session.path.finishStroke();
      if (!id) { note(interfaceText('layoutView.pathShort')); return; }
      note(interfaceText('layoutView.pathDrawn'));
      onPath(id); onEdit('path');
    } else if (done.moved && done.mode === 'pathpoint') {
      if (session.path.commit()) onEdit('path');
    } else if (!done.moved) {
      if (done.mode === 'path' && done.extend) {
        const {id, step, places} = done.hit;
        if (session.path.addPoint(id, Math.floor((step - 1) / PATH_STEPS), places[step])) onEdit('path'); else refusal();
      } else session.selectPath(done.hit.id, done.mode === 'pathpoint' ? done.hit.index : -1);
      onPath(done.hit.id);
    }
  }
  const release = commit => event => {
    if (!press || (event && event.pointerId !== press.id)) return;
    const done = press;
    press = null;
    if (done.mode === 'trail') { if (trails.end(commit)) onEdit('path'); dirty = true; return; }
    if (done.mode === 'draw' || done.mode === 'path' || done.mode === 'pathpoint') { endPath(done, commit); return; }
    // A click on the camera selects it (for G and R), as a click on a figure selects that.
    if (!done.moved && commit && (done.mode === 'swing' || done.mode === 'dolly')) {
      if (session.selectCamera()) note(interfaceText('layoutView.cameraSelected'));
      dirty = true;
      return;
    }
    if (!done.moved && commit && done.mode === 'joint') {
      if (done.hit.kind === 'end') { if (session.selectJoint(done.hit.uid, done.hit.joint)) { session.pick(done.hit.layer); onLayer(done.hit.layer); } dirty = true; }
      else clickJoint(done.x, done.y, event.timeStamp);
      return;
    }
    if (done.mode === 'move') { endTransform(commit); return; }
    // A press on the rings that turned nothing is a click: in their middle, on the joint.
    if (done.mode === 'pose' && !done.turned && commit) { session.cancel(); clickJoint(done.x, done.y, event.timeStamp); return; }
    if (!done.moved && commit && (done.mode === 'card' || done.mode === 'figure')) {
      // A click on a 3D figure selects it (for G, R and S), as a click on it on the stage does.
      if (done.mode === 'figure' && done.hit.uid !== undefined) session.selectFigure(done.hit.uid);
      if (session.pick(done.hit.layer)) onLayer(done.hit.layer);
      dirty = true;
      return;
    }
    if (!session.dragging) return;
    if (!commit) { session.cancel(); readoutText(''); return; }
    const held = session.held, edited = session.commit();
    readoutText('');
    if (edited === 'camera') keyedNote(held);
    if (edited) onEdit(edited);
  };
  canvas.addEventListener('pointerup', release(true));
  canvas.addEventListener('pointercancel', release(false));
  canvas.addEventListener('lostpointercapture', release(false));
  canvas.addEventListener('contextmenu', event => event.preventDefault());
  canvas.addEventListener('wheel', event => {
    event.preventDefault();
    // While the frames beside a point are dragged along, it widens or narrows how many.
    if (press?.mode === 'trail') {
      press.wheel += event.deltaMode ? event.deltaY * 40 : event.deltaY;
      const steps = Math.trunc(press.wheel / 40);
      if (steps && editor.motionPathFalloff()) { press.wheel -= steps * 40; paths.nudge(-steps); dirty = true; }
      return;
    }
    if (press) return;
    // Once a frame, however many turns of the wheel came: each looks for what is under the pointer.
    turned = {by: (turned?.by ?? 0) + event.deltaY, at: pointer(event)};
  }, {passive: false});
  /** Zooms by what the wheel turned since the last frame. */
  function zoomTurned() {
    if (!turned) return;
    const {by, at} = turned;
    turned = null;
    if (press) return;
    // With Lock camera to view on, the zoom dollies the scene camera: one edit once the wheel is still.
    if (session.locked && session.dragging !== 'camera') {
      const how = session.beginNavigate();
      if (how === 'locked' || how === 'riding') { refusal(); return; }
      if (how === 'camera' && isPlaying()) pause();
    }
    // To what is under the pointer; the locked camera goes straight ahead.
    const factor = Math.exp(Math.max(-1, Math.min(1, by * .0015)));
    if (session.locked) session.zoom(factor);
    else { const {frame, ray, surface} = under(...at); session.zoom(factor, zoomed(session.view, frame, factor, ray, surface)); }
    if (session.dragging === 'camera') {
      clearTimeout(wheelTimer);
      wheelTimer = setTimeout(() => {
        wheelTimer = 0;
        if (press || session.dragging !== 'camera') return;
        const held = session.held, edited = session.commit();
        if (edited === 'camera') { keyedNote(held); onEdit(edited); }
      }, WHEEL_SETTLE);
    }
  }

  /** G, R or S: starts placing the selected 3D figure from where the pointer is, as Blender's transform modes do. */
  function startTransform(kind) {
    if (press || session.dragging || session.path.drawing) return;
    const pointer = hover ?? [canvas.clientWidth / 2, canvas.clientHeight / 2];
    // A point of the camera's path clicked last: G moves it anywhere.
    if (session.path.selected) {
      if (kind !== 'move' || session.path.selected.index < 0) { note(interfaceText('layoutView.pathPointFirst')); return; }
      if (isPlaying()) pause();
      if (session.path.beginMove(pointer)) transformReadout(); else refusal();
      return;
    }
    // The camera clicked last: G moves it anywhere, R aims it (it has no size).
    if (session.cameraSelected) {
      if (kind === 'scale') { note(interfaceText('layoutView.cameraNoSize')); return; }
      if (isPlaying()) pause();
      const began = session.beginCameraTransform(kind, pointer);
      if (began === 'locked' || began === 'riding') refusal();
      else if (began) transformReadout();
      return;
    }
    const uid = editor.selectedUid;
    if (!session.scene().figures.some(f => f.uid === uid)) { note(interfaceText('layoutView.selectFigure')); return; }
    if (isPlaying()) pause();
    const began = session.beginTransform(kind, uid, pointer);
    if (began === 'locked') toast(interfaceText('layoutView.figureLocked'));
    else if (began === 'no-turn') toast(interfaceText('layoutView.noTurn'));
    else if (began) transformReadout();
  }
  /** The readout while a figure is placed: what is done, along which axis, and how far. */
  function transformReadout() {
    const t = session.transform;
    if (!t) return;
    const moving = session.cameraTransform;
    if (moving) {
      const axisKey = moving.kind === 'aim' ? 'about' : 'axis';
      const axis = moving.axis ? interfaceText(`layoutView.${axisKey}${moving.axis.toUpperCase()}`) : '';
      if (moving.away) readoutText(interfaceText('layoutView.noStage'));
      else if (moving.kind === 'move') readoutText(interfaceText('layoutView.cameraMoving', {axis, dolly: Math.round(moving.camera.dolly)}));
      else readoutText(interfaceText('layoutView.cameraAiming', {axis, swing: moving.camera.swing, tilt: moving.camera.tilt}));
      return;
    }
    if (session.path.transform) { readoutText(interfaceText('layoutView.pathMoving', {axis: t.axis ? interfaceText(`layoutView.axis${t.axis.toUpperCase()}`) : ''})); return; }
    const axis = t.axis ? interfaceText(`layoutView.${t.kind === 'rotate' ? 'about' : 'axis'}${t.axis.toUpperCase()}`) : '';
    if (t.kind === 'move') readoutText(interfaceText('layoutView.moving', {axis, distance: distanceText(Math.max(.25, t.figure.distance - t.value[2]))}));
    else if (t.kind === 'rotate') readoutText(interfaceText('layoutView.turning', {axis, angle: Math.round(turnAngle(t) * 1800 / Math.PI) / 10}));
    else readoutText(interfaceText('layoutView.sizing', {value: Math.round(t.value * 100) / 100}));
  }
  /** Ends placing a figure: placed (one edit, keyed at the playhead) or put back. */
  function endTransform(place) {
    const t = session.transform;
    if (!t) return;
    if (!place) { session.cancel(); readoutText(''); return; }
    if (session.path.transform) { if (session.commitTransform()) onEdit('path'); readoutText(''); return; }
    if (session.cameraTransform) {
      const held = session.cameraTransform.held, edited = session.commitTransform();
      readoutText('');
      if (edited) { keyedNote(held); onEdit(edited); }
      else note(interfaceText('layoutView.unchanged'));
      return;
    }
    const figure = t.figure, revision = editor.revision, edited = session.commitTransform();
    readoutText('');
    if (!edited) return;
    // Until the engine's pose of it at its new place comes, it shows where it went.
    if (editor.revision !== revision) settling = {uid: t.uid, transform: t, figure, revision: editor.revision, document: editor._documentToken};
    note(interfaceText('layoutView.placed', {frame: (editor.tick ?? 0) + 1}));
    onEdit(edited);
  }

  // Keys: Layout view's own, and none of the stage's (which acts on what you cannot see here). Ctrl/Cmd shortcuts (undo,
  // save), Space (play) and the function keys still reach the app.
  root.addEventListener('keydown', event => {
    const plain = !event.ctrlKey && !event.metaKey && !event.altKey && event.target.closest?.('input,select,textarea') == null;
    // During G, R or S: X, Y and Z keep to an axis, Enter places, Escape puts it back.
    if (session.dragging === 'transform' && plain) {
      const axis = AXIS_KEYS[event.code];
      if (axis || event.code === 'Enter' || event.code === 'NumpadEnter' || event.code === 'Escape') {
        event.preventDefault(); event.stopPropagation();
        if (axis) {
          session.transformAxis(axis);
          if (hover) session.moveTransform(hover, cameraFrame(session.view, canvas.clientWidth, canvas.clientHeight), {precise: event.shiftKey});
          transformReadout();
        } else endTransform(event.code !== 'Escape');
        return;
      }
    }
    // Nothing else acts while a figure is being placed (an undo would pull the frame from under it), as in Blender.
    if (session.dragging === 'transform') { event.preventDefault(); event.stopPropagation(); return; }
    if (TRANSFORM_KEYS[event.code] && plain && !event.shiftKey) {
      event.preventDefault(); event.stopPropagation(); startTransform(TRANSFORM_KEYS[event.code]); return;
    }
    // Ctrl+Alt+0: Camera to view, as in Blender (before the Ctrl shortcuts pass to the app).
    if ((event.code === 'Digit0' || event.code === 'Numpad0') && (event.ctrlKey || event.metaKey) && event.altKey && !event.shiftKey) {
      event.preventDefault(); event.stopPropagation(); cameraToView(); return;
    }
    // Delete: the clicked point of the camera's path, or the whole path.
    if ((event.code === 'Delete' || event.code === 'Backspace') && plain && session.path.selected) {
      event.preventDefault(); event.stopPropagation();
      if (session.path.remove()) onEdit('path'); else if (session.refused === 'locked') refusal(); else note(interfaceText('layoutView.pathTwoPoints'));
      return;
    }
    const own = {Escape: () => { if (press?.mode === 'trail') trails.end(false); else if (!session.cancel()) { if (session.path.selected) session.path.select(null); else close(); } press = null; }, Digit0: () => session.lookThrough(), Numpad0: () => session.lookThrough(),
      Period: lookAtSelected, NumpadDecimal: lookAtSelected,
      Digit1: () => session.setView('front'), Digit3: () => session.setView('side'),
      Digit7: () => session.setView('top'), Digit5: () => session.setView('angle'), Numpad1: () => session.setView('front'), Numpad3: () => session.setView('side'),
      Numpad7: () => session.setView('top'), Numpad5: () => session.setView('angle')}[event.code];
    if (own && !event.ctrlKey && !event.metaKey && !event.altKey && event.target.closest?.('input,select,textarea') == null) {
      event.preventDefault(); event.stopPropagation(); own(); return;
    }
    // M shows and hides motion paths here too.
    if (event.ctrlKey || event.metaKey || event.code === 'Space' || (event.code === 'KeyM' && plain && !event.shiftKey) || /^F\d+$/.test(event.key)) return;
    event.stopPropagation();
  });

  return {
    open, close, toggle, session, paintPreview,
    /** Shows the preview's picture on `target`, the camera inspector's own monitor. */
    copyPreview(target) {
      if (!target?.clientWidth || !target.clientHeight) return;
      const k = Math.min(globalThis.devicePixelRatio || 1, 2), w = Math.round(target.clientWidth * k), h = Math.round(target.clientHeight * k);
      if (target.width !== w || target.height !== h) { target.width = w; target.height = h; }
      const at = target.getContext('2d'), fit = Math.min(w / previewCanvas.width, h / previewCanvas.height), [pw, ph] = [previewCanvas.width * fit, previewCanvas.height * fit];
      at.setTransform(1, 0, 0, 1, 0, 0); at.clearRect(0, 0, w, h); at.drawImage(previewCanvas, (w - pw) / 2, (h - ph) / 2, pw, ph);
    },
    get active() { return session.active; },
    /** Opens Layout view for the camera's path (Camera → Motion): ready to draw one, or with path `id` there to change. */
    drawPath(id) { open(); if (session.active) { if (id) session.selectPath(id); else drawPath(true); } },
    /** Draw again (the app changed something Layout view shows that its key does not see). */
    invalidate() { dirty = true; },
    dispose() { close(); root.remove(); },
  };
}
