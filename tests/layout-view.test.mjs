// Layout view (StykNowdz, docs/LAYOUT-VIEW.md): the scene in 3D, and switching to it and back without touching anyone's
// work. The 3D placement is checked against what the stage's camera sees; the session against a real engine editor.
import test from 'node:test';
import assert from 'node:assert/strict';
import {layoutScene, sceneCamera, placeCamera, layerDistance, distanceAtDepth, cameraDrag, pictureSize, turnVector, unturnVector, jointPlaces, jointPoints, SKY_DISTANCE, PICTURE_PIXELS,
  viewThrough, cameraFromView, stagePointAt, cameraSlide, cameraPlaced, cameraMovedBy, cameraAimedBy, THROUGH_MARGIN} from '../src/layout/layout-scene.mjs';
import {cameraFrame} from '../src/modeler/viewport.mjs';
import {createLayoutSession, spatialFigures, figureJoints, freeEnds, LAYOUT_VIEWS} from '../src/layout/layout-session.mjs';
import {createLayoutPictures, pictureKey, pictureMatrix, TURN_STEP} from '../src/layout/layout-pictures.mjs';
import {readPosedMesh, meshDefinition, placeMatrix, multiply, affine, samePose, toonPieces, meshTriangles, pictureQuad, meshBox, createTextureCache} from '../src/layout/layout-meshes.mjs';
import {readFaceDrawings, faceDefinition, boxTransform, drawFace, createFaceTextures, FACE_NUMBERS} from '../src/layout/layout-face.mjs';
import {vertexBatch} from '../src/modeler/depth-pass.mjs';
import {beginTransform, updateTransform, toggleAxis, unchanged, placement, previewPoint, turnAngle, turnAbout, turnedPose, AXES, DEPTH_LIMIT} from '../src/layout/layout-transform.mjs';
import {quatMultiply, quatRotate, betweenVectors, quaternionPose, spatialQuaternion} from '../src/rig-spatial.mjs';
import {figureScreen} from '../src/spatial-gizmo.mjs';
import {NEAREST as NEAREST_DISTANCE} from '../src/layer-distance.mjs';
import {stageDistance, pushOf} from '../src/pivot/background.mjs';
import {responseOf} from '../src/layer-distance.mjs';
import {cameraViewport} from '../src/camera-overlay.mjs';
import {groupOf, ownMove, ownPoint} from '../src/stage-as-shot.mjs';
import {ownedEditorFor} from './support/owned-editor.mjs';
import {engineBuilt} from './support/engine-node.mjs';
import {emptyModel, addPart} from '../src/modeler/model.mjs';
import {baseCharacter} from '../src/modeler/primitives.mjs';
import {baseCharacterSkeleton} from '../src/modeler/armature.mjs';
import {modelDocument} from '../src/modeler/export-figure.mjs';

const near = (a, b, tolerance = 1e-9) => assert.ok(Math.abs(a - b) <= tolerance, `${a} != ${b}`);
const CANVAS = [960, 540];
const layer = (id, parallax = null, extra = {}) => ({id, name: id, visible: true, locked: false, parallax, ...extra});
const distant = (x, reference = {x: 0, y: 0}) => ({enabled: true, x, y: x, reference});

/** Where a Layout-space point is seen on the stage from the camera at rest at `cam`: the ray from the camera's eye
 * through it, met with the stage (z = 0), in world units. */
function seenOnStage(point, scene) {
  const eye = scene.camera.eye, t = eye[2] / (eye[2] - point[2]);
  return [(eye[0] + (point[0] - eye[0]) * t) * scene.cam.unit, -(eye[1] + (point[1] - eye[1]) * t) * scene.cam.unit];
}

test('a layer on the stage is its own artwork, the size it is drawn, on the plane the camera looks at', () => {
  const scene = layoutScene({canvas: CANVAS, camera: null, layers: [layer('a')]});
  const [card] = scene.cards, u = scene.cam.unit;
  near(u, stageDistance(50, CANVAS));
  assert.equal(card.distance, 1);
  near(card.tl[0], card.region.x / u); near(card.tl[1], -card.region.y / u); near(card.tl[2], 0);
  near(card.br[0], (card.region.x + card.region.width) / u);
  // It shows more than the camera sees, centred on what it sees.
  near(card.region.x + card.region.width / 2, CANVAS[0] / 2); near(card.region.width, CANVAS[0] * 1.5);
});

test('the camera at rest sees every card exactly where the stage draws its artwork, with its parallax', () => {
  for (const camera of [null, {x: 120, y: -40, scale: 1}, {x: -300, y: 80, scale: 2}]) {
    for (const [response, reference] of [[.5, {x: 0, y: 0}], [2, {x: 30, y: -10}], [.25, {x: -50, y: 20}]]) {
      const scene = layoutScene({canvas: CANVAS, camera, layers: [layer('far', distant(response, reference))]});
      const [card] = scene.cards;
      near(card.distance, 1 / response, 1e-12); near(card.tl[2], 1 - 1 / response, 1e-12);
      // A world point P of the layer's artwork is drawn on the stage at P + (1 - response) × (camera - reference).
      const x = camera?.x ?? 0, y = camera?.y ?? 0;
      for (const [u, v] of [[0, 0], [1, 0], [0, 1], [.3, .8]]) {
        const P = [card.region.x + u * card.region.width, card.region.y + v * card.region.height];
        const tl = card.tl, across = card.tr.map((c, i) => c - tl[i]), down = card.bl.map((c, i) => c - tl[i]);
        const Q = tl.map((c, i) => c + across[i] * u + down[i] * v);
        const seen = seenOnStage(Q, scene);
        near(seen[0], P[0] + (1 - response) * (x - reference.x), 1e-6);
        near(seen[1], P[1] + (1 - response) * (y - reference.y), 1e-6);
      }
    }
  }
});

test('the sky stands far behind, centred on the camera; a hidden layer is left out', () => {
  const scene = layoutScene({canvas: CANVAS, camera: {x: 200, y: 0}, layers: [layer('sky', distant(0)), layer('gone', null, {visible: false})]});
  assert.equal(scene.cards.length, 1);
  const [sky] = scene.cards;
  assert.equal(sky.distance, SKY_DISTANCE); assert.equal(sky.sky, true);
  const centre = sky.tl.map((v, i) => (v + sky.br[i]) / 2);
  near(centre[0], scene.camera.target[0], 1e-9); near(centre[2], 1 - SKY_DISTANCE);
  assert.equal(layerDistance(null), 1); assert.equal(layerDistance({enabled: false, x: .5}), 1); assert.equal(layerDistance(distant(.5)), 2);
});

test('the camera stands where its Dolly, Swing and Tilt put it, looking at the centre of its view', () => {
  const rest = placeCamera(sceneCamera(null, CANVAS), CANVAS);
  near(rest.dist, 1); near(rest.eye[2], 1); near(rest.eye[0], rest.target[0]);
  // What it sees on the stage is the canvas.
  near(rest.corners[1][0] - rest.corners[0][0], CANVAS[0] / stageDistance(50, CANVAS));
  const lens = 50, dolly = stageDistance(lens, CANVAS) / 2;
  const pushed = placeCamera(sceneCamera({_stykDolly: dolly}, CANVAS), CANVAS);
  near(pushed.dist, 1 / pushOf(dolly, lens, CANVAS)); near(pushed.dist, .5);
  near(pushed.corners[1][0] - pushed.corners[0][0], CANVAS[0] / stageDistance(50, CANVAS) / 2);
  const swung = placeCamera(sceneCamera({_stykSwing: 30, _stykTilt: 20}, CANVAS), CANVAS);
  near(swung.eye[0] - swung.target[0], Math.sin(Math.PI / 6) * Math.cos(Math.PI / 9));
  near(swung.eye[1] - swung.target[1], Math.sin(Math.PI / 9));
  assert.ok(swung.eye[0] > swung.target[0] && swung.eye[1] > swung.target[1], 'swung right and up');
});

test('a dragged card stores a Distance the panel would; a dragged camera stays within the panel’s limits', () => {
  assert.equal(distanceAtDepth(-1), 2); assert.equal(distanceAtDepth(0), 1); assert.equal(distanceAtDepth(.99), .25);
  assert.equal(distanceAtDepth(-1000), SKY_DISTANCE);
  const start = sceneCamera(null, CANVAS);
  assert.deepEqual(cameraDrag(start, 40, -20, false, CANVAS), {_stykSwing: 10, _stykTilt: 5});
  assert.deepEqual(cameraDrag(start, 4000, 4000, false, CANVAS), {_stykSwing: 360, _stykTilt: -90}, 'all the way round, and straight up');
  const pushedIn = cameraDrag(start, 0, -240, true, CANVAS);
  assert.ok(pushedIn._stykDolly > 0, 'up dollies in');
  near(pushOf(pushedIn._stykDolly, 50, CANVAS), Math.E, 1e-3);
  assert.ok(cameraDrag(start, 0, 240, true, CANVAS)._stykDolly < 0, 'down dollies out');
});

test('pictures stay within their pixel limit and are asked for again only when something they show changed', () => {
  assert.deepEqual(pictureSize({x: 0, y: 0, width: 4000, height: 1000}), {scale: PICTURE_PIXELS / 4000, width: PICTURE_PIXELS, height: 256});
  assert.deepEqual(pictureSize({x: 0, y: 0, width: 100, height: 50}), {scale: 1, width: 100, height: 50});
  assert.deepEqual(pictureMatrix({x: 10, y: 20}, 2), [2, 0, 0, 2, -20, -40]);
  const region = {x: 0, y: 0, width: 10, height: 10}, base = {revision: 1, tick: 0, layer: 'a', region, width: 10, height: 10};
  assert.equal(pictureKey(base), pictureKey({...base}));
  for (const change of [{revision: 2}, {tick: 1}, {layer: 'b'}, {region: {...region, x: 1}}, {turn: [5, 0]}]) assert.notEqual(pictureKey({...base, ...change}), pictureKey(base));
});

test('pictures come one at a time, the newest wish for a slot first, and all go when Layout view closes', async () => {
  const asked = [], closed = [];
  let now = {report: {}, revision: 3, tick: 4};
  const worker = {usable: true, request: async make => { const message = make(); asked.push(message); return {pixels: new ArrayBuffer(message.width * message.height * 4), width: message.width, height: message.height}; }};
  let ready = 0;
  const pictures = createLayoutPictures({document: async () => null, engine: () => ({handle: {address: () => 7, forget_address: () => {}}}), current: () => now, onReady: () => ready++,
    previews: async () => worker, makeBitmap: answer => ({...answer, close() { closed.push(this); }})});
  const region = {x: 0, y: 0, width: 20, height: 10};
  assert.equal(pictures.picture('card:a', {layer: 'a', region}), null, 'none until it is drawn');
  pictures.picture('figure:1', {uid: 1, turn: [12, -3], region});
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(asked.length, 2); assert.equal(ready, 2);
  assert.deepEqual(asked[0], {operation: 'layout-picture', address: 7, revision: 3, tick: 4, layer: 'a', uid: -1, turn: [0, 0], x: 0, y: 0, width: 20, height: 10, matrix: [1, 0, 0, 1, -0, -0]});
  assert.deepEqual(asked[1].turn, [10, -5], `a figure turns in ${TURN_STEP}° steps`);
  assert.ok(pictures.picture('card:a', {layer: 'a', region}), 'drawn');
  pictures.picture('card:a', {layer: 'a', region});
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(asked.length, 2, 'the same picture is not asked for twice');
  now = {...now, tick: 5};
  const stale = pictures.picture('card:a', {layer: 'a', region});
  assert.ok(stale, 'the last picture stands in while the new frame\'s comes');
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(asked.length, 3); assert.equal(closed.length, 1, 'the picture it replaced is let go');
  // Another project with the same revision and playhead: its pictures are its own.
  now = {...now, document: {}};
  pictures.picture('card:a', {layer: 'a', region});
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(asked.length, 4, 'another document is drawn again'); assert.equal(closed.length, 2);
  pictures.keep(new Set(['card:a']));
  assert.equal(pictures.size, 1); assert.equal(closed.length, 3, 'a figure no longer on show is let go');
  pictures.close();
  assert.equal(pictures.size, 0); assert.equal(closed.length, 4);
  assert.equal(pictures.picture('card:a', {layer: 'a', region}), null, 'closed: nothing is asked for');
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(asked.length, 4);
});

test('a figure turned to Layout view’s angle turns as the engine turns it, and its joints sit on its picture', () => {
  // The same turns styk_eval::parallax tests: 30° to the right, the front (toward the viewer) goes left, the right side comes forward.
  const front = turnVector([30, 0], [0, 0, 10]);
  near(front[0], -5, 1e-12); near(front[2], 10 * Math.cos(Math.PI / 6), 1e-12);
  const over = turnVector([0, 30], [0, 0, 10]);
  near(over[1], 5, 1e-12);
  const top = turnVector([0, 30], [0, -10, 0]);
  assert.ok(top[2] > 0, 'from above, the top comes toward the viewer');
  for (const turn of [[0, 0], [35, 20], [180, -60], [-90, 89.9]]) {
    const v = [3, -4, 12], back = unturnVector(turn, turnVector(turn, v));
    v.forEach((x, i) => near(back[i], x, 1e-9));
    const t = turnVector(turn, v);
    near(Math.hypot(...t), 13, 1e-9);
  }
  // A joint at the root sits at the figure's place; one 10 to the right, at Distance 2, 2 × 10 × scale / unit along right.
  const figure = {at: [1, 2, -1], distance: 2}, right = [1, 0, 0], up = [0, 1, 0];
  const places = jointPlaces({figure, unit: 100, joints: [{joint: 0, origin: [0, 0, 0], parent: -1}, {joint: 1, origin: [10, -5, 0], parent: 0}], scale: -1.5, turn: [0, 0], right, up});
  assert.deepEqual(places[0], {joint: 0, parent: -1, at: [1, 2, -1]});
  near(places[1].at[0], 1 + 10 * 1.5 * 2 / 100); near(places[1].at[1], 2 + 5 * 1.5 * 2 / 100); near(places[1].at[2], -1);
});

// The session against a real editor whose engine owns the document.
function fixture() {
  const e = ownedEditorFor({demo: false, layerTimeline: true});
  e.addFigure();
  const far = e.createLayer('Far');
  e.setLayerParallax(far.id, {enabled: true, x: .5, y: .5, reference: {x: 0, y: 0}});
  e.addFigure();
  return {e, far: far.id};
}
/** Everything switching could disturb: the document, its history, the selection, the playhead and the active layer. */
const snapshot = e => ({document: e.serialize(), revision: e.revision, undo: e._undo.length, redo: e._redo?.length ?? 0, selected: e.selectedUid,
  selection: JSON.stringify([...(e.selectedUids ?? [])]), tick: e.tick, layer: e.activeLayerId});

test('switching to Layout view and back, again and again, changes nothing in anyone’s work', () => {
  const {e} = fixture();
  e.seek(Math.min(3, e.totalTicks - 1));
  const before = snapshot(e);
  let changes = 0;
  const session = createLayoutSession({editor: e, onChange: () => changes++});
  for (let round = 0; round < 25; round++) {
    assert.equal(session.enter(), true);
    assert.equal(session.enter(), false, 'already in Layout view');
    session.orbit(.3, -.2); session.zoom(1.7); session.pan(.1, .2, [1, 0, 0], [0, 1, 0]);
    for (const name of Object.keys(LAYOUT_VIEWS)) session.setView(name);
    const scene = session.scene();
    assert.equal(scene.cards.length, e.getLayers().filter(l => l.kind === 'layer').length);
    assert.equal(session.leave(), true);
    assert.equal(session.leave(), false, 'already on the stage');
  }
  assert.deepEqual(snapshot(e), before);
  assert.ok(changes > 0, 'Layout view drew again as its own camera moved');
});

test('a card dragged nearer shows only in Layout view until the drag ends, then is one undoable step', () => {
  const {e, far} = fixture();
  const session = createLayoutSession({editor: e});
  session.enter();
  const before = snapshot(e);
  assert.equal(session.beginCard(far), true);
  for (const distance of [1.8, 1.5, 1.25]) {
    session.moveCard(distance);
    // Exactly what the drag will store: the Distance rounded as the panel stores it.
    near(session.scene().cards.find(c => c.id === far).distance, 1 / responseOf(distance), 1e-12);
    assert.deepEqual(snapshot(e), before, 'the document has not changed yet');
  }
  assert.equal(session.commit(), 'distance');
  assert.equal(e.getLayer(far).parallax.x, .8); assert.equal(e.getLayer(far).parallax.y, .8);
  assert.equal(e._undo.length, before.undo + 1, 'one step');
  e.undo();
  assert.deepEqual(e.serialize(), before.document, 'undo puts it back exactly');
});

test('leaving Layout view, Escape or a lost pointer in the middle of a drag edits nothing', () => {
  const {e, far} = fixture();
  const session = createLayoutSession({editor: e});
  const before = snapshot(e);
  session.enter();
  session.beginCard(far); session.moveCard(3);
  session.leave();
  assert.equal(session.dragging, null);
  session.enter();
  session.beginCamera(); session.moveCamera(80, -40, false);
  assert.equal(session.cancel(), true);
  assert.equal(session.commit(), null, 'nothing left to commit');
  session.beginCard(far);
  assert.equal(session.commit(), null, 'a press that did not move edits nothing');
  session.beginCamera();
  assert.equal(session.commit(), null);
  // A drag that began in another document (a project switched to meanwhile) lands nowhere.
  session.beginCard(far); session.moveCard(3);
  const token = e._documentToken;
  e._documentToken = {};
  assert.equal(session.commit(), null);
  e._documentToken = token;
  session.leave();
  assert.deepEqual(snapshot(e), before);
});

test('the camera dragged round the stage, or toward it, is one undoable step; locked layers and a locked camera stay as they are', () => {
  const {e, far} = fixture();
  const session = createLayoutSession({editor: e});
  session.enter();
  const before = snapshot(e);
  assert.equal(session.beginCamera(), true);
  session.moveCamera(60, -40, false);
  assert.deepEqual(snapshot(e), before);
  assert.equal(session.commit(), 'camera');
  assert.equal(e.evaluatedFrame.camera._stykSwing, 15); assert.equal(e.evaluatedFrame.camera._stykTilt, 10);
  assert.equal(e._undo.length, before.undo + 1);
  session.beginCamera(); session.moveCamera(0, -120, true);
  assert.equal(session.commit(), 'camera');
  assert.ok(e.evaluatedFrame.camera._stykDolly > 0);
  assert.equal(e.evaluatedFrame.camera._stykSwing, 15, 'a dolly keeps the swing');
  e.undo(); e.undo();
  assert.deepEqual(e.serialize(), before.document);
  e.setLayerLocked(far, true); e.setLayerLocked('camera', true);
  const locked = snapshot(e);
  assert.equal(session.beginCard(far), false);
  assert.equal(session.beginCamera(), false);
  session.moveCard(4); session.moveCamera(100, 100, false);
  assert.equal(session.commit(), null);
  assert.deepEqual(snapshot(e), locked);
});

test('a click on a card makes its layer the active layer without an edit; 2D figures are not 3D figures', () => {
  const {e, far} = fixture();
  const session = createLayoutSession({editor: e});
  session.enter();
  const other = e.getLayers().find(l => l.kind === 'layer' && l.id !== far).id;
  e.setActiveLayer(other);
  const before = snapshot(e);
  assert.equal(session.pick(far), true);
  assert.equal(e.activeLayerId, far);
  assert.equal(e.revision, before.revision); assert.equal(e._undo.length, before.undo);
  assert.equal(session.pick(far), false, 'already active');
  assert.deepEqual(spatialFigures(e), []);
  session.leave();
  assert.equal(session.pick(other), false, 'not in Layout view');
});

/** A 3D Nowdz character on the stage, on its own layer. */
function hero() {
  const model = emptyModel(); model.name = 'Hero';
  for (const part of baseCharacter()) addPart(model, part);
  baseCharacterSkeleton(model);
  const e = ownedEditorFor({demo: false, layerTimeline: true, propertyChannels: true});
  e.importFigure(modelDocument(model).document, {position: {x: 400, y: 400}});
  const uid = e.selectedUid, head = e.figure.segments.findIndex(s => s.name === 'Head');
  return {e, uid, head, layer: e.layerForUid(uid)};
}

test('a 3D figure is a Layout view figure, standing on its layer', {skip: !engineBuilt}, () => {
  const {e, uid, layer} = hero();
  const [figure] = spatialFigures(e);
  assert.equal(figure.uid, uid); assert.equal(figure.layer, layer);
  assert.ok(figure.reach > 0);
  const session = createLayoutSession({editor: e});
  session.enter();
  assert.equal(session.scene().figures[0].uid, uid);
  session.leave();
});

test('a joint turned with its rings in Layout view poses live, is one undo step, and goes back when dropped', {skip: !engineBuilt}, () => {
  const {e, uid, head, layer} = hero();
  const session = createLayoutSession({editor: e});
  session.enter();
  e.select(null);
  const before = snapshot(e);
  assert.equal(session.beginPose(), false, 'no 3D joint selected');
  assert.equal(session.selectJoint(uid, head), true);
  const selected = snapshot(e), pose = e.getSpatialPose();
  assert.deepEqual(selected.document, before.document, 'selecting edits nothing');
  assert.equal(selected.undo, before.undo);
  // Dropped (Escape): back exactly as it was.
  assert.equal(session.beginPose(), true);
  session.movePose({...pose, turn: pose.turn + .5});
  assert.notEqual(e.getSpatialPose().turn, pose.turn, 'the pose shows live');
  assert.equal(session.cancel(), true);
  assert.deepEqual(e.serialize(), selected.document); assert.equal(e._undo.length, selected.undo);
  // Leaving Layout view in the middle of it: the same.
  session.beginPose(); session.movePose({...pose, pitch: pose.pitch + .3});
  session.leave();
  assert.deepEqual(e.serialize(), selected.document); assert.equal(e._undo.length, selected.undo);
  session.enter();
  // A press on the rings without a move edits nothing.
  session.beginPose();
  assert.equal(session.commit(), null);
  assert.deepEqual(e.serialize(), selected.document); assert.equal(e._undo.length, selected.undo);
  // Turned and let go: one step, which undo takes back exactly.
  session.beginPose();
  session.movePose({...pose, turn: pose.turn + .2}); session.movePose({...pose, turn: pose.turn + .4});
  assert.equal(session.commit(), 'pose');
  assert.ok(Math.abs(e.getSpatialPose().turn - (pose.turn + .4)) < 1e-9);
  assert.equal(e._undo.length, selected.undo + 1);
  e.undo();
  assert.deepEqual(e.serialize(), selected.document);
  // A locked layer's figure is not posed.
  e.setLayerLocked(layer, true);
  e.select(uid, head);
  const locked = snapshot(e);
  assert.equal(session.beginPose(), false);
  session.movePose({...pose, turn: 1});
  assert.equal(session.commit(), null);
  assert.deepEqual(snapshot(e), locked);
});

// One camera (docs/LAYOUT-VIEW.md, "One 3D scene on the stage"): a 3D Nowdz model's joints, each at its depth in Layout
// view as its mesh is drawn there, are seen through the camera exactly where the stage draws them in perspective.
test('a posed 3D figure’s joints in Layout view are where the stage shows them, seen from the camera', {skip: !engineBuilt}, () => {
  const {e, uid} = hero();
  // Posed: a bone with bones hanging from it (not the root) turned, so the joints below it are away from where they rest.
  const segments = e.figure.segments, parentOf = s => s._stykRig?.spatial?.parent;
  const limb = segments.findIndex((s, i) => i > 0 && s._stykRig?.spatial && parentOf(s) !== undefined && segments.some(c => parentOf(c) === s.segment_id));
  assert.ok(limb > 0);
  e.select(uid, limb);
  const pose = e.getSpatialPose();
  e.setSpatialPose({...pose, turn: pose.turn + .6, bend: pose.bend + .4});
  const session = createLayoutSession({editor: e});
  session.enter();
  const scene = session.scene(), [figure] = scene.figures, found = figureJoints(e, uid);
  assert.ok(found.joints.length > 3);
  const places = jointPoints({figure, unit: scene.cam.unit, joints: found.joints, scale: found.object.scale ?? 1});
  const g = [...e.geometry.objects.values()].find(o => o?.obj?.unique_id === uid);
  assert.ok(g.camera && g.camera.k > 0, 'the stage sees the model through the scene camera');
  for (const p of places) {
    const shape = g.segments[p.joint], seen = seenOnStage(p.at, scene);
    near(seen[0], shape.start.x, 1e-6); near(seen[1], shape.start.y, 1e-6);
  }
  // Where the joints were drawn before: the bones' origins at rest, which a posed figure's joints are not.
  const atRest = found.joints.filter(j => Math.hypot(...j.origin.map((v, i) => v - g.segments[j.joint].seg._stykRig.spatial.origin[i])) > 1e-6);
  assert.ok(atRest.length > 0, 'posed joints are away from where they rest');
  session.leave();
});

// The stage matches the shot (docs/LAYOUT-VIEW.md): with a camera that stands off to the side, a figure off its layer and another one, each
// joint is at the same place in the camera's frame on the stage as it is in Layout view, and a drag there takes it along.
test('a figure edited on the stage is where Layout view sees it through the camera, and goes with the pointer', {skip: !engineBuilt}, () => {
  for (const camera of [{x: 60, y: -30, scale: .8}, {_stykSwing: 35, _stykTilt: 12, _stykDolly: 200}, {x: -120, y: 40, scale: 1.3, angle_rad: .2, _stykSwing: -70, _stykTilt: -20}]) {
    const {e, uid} = hero();
    let asShot = false;
    e.showsAsShot = () => asShot;
    e.select(uid);
    e.moveSelection(130, -40);
    e.setCameraValues(camera);
    const session = createLayoutSession({editor: e});
    session.enter(); session.setView('front');
    session.beginTransform('move', uid, [400, 300]); session.transformAxis('y'); session.moveTransform([400, 380], cameraFrame(session.view, 800, 600));
    assert.equal(session.commitTransform(), 'figure');
    assert.ok(Math.abs(e.evaluatedFrame.objects.find(o => o.unique_id === uid)._stykDepth) > .02, 'off its layer');
    const scene = session.scene(), [figure] = scene.figures, found = figureJoints(e, uid);
    const places = jointPoints({figure, unit: scene.cam.unit, joints: found.joints, scale: found.object.scale ?? 1});
    session.leave();
    // Where a place of Layout view is in the camera's frame: across it and down it, from 0 to 1.
    const {eye, corners} = placeCamera(scene.cam, CANVAS), [o, right, , down] = corners, minus = (a, b) => a.map((v, i) => v - b[i]);
    const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0), cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const across = minus(right, o), along = minus(down, o), normal = cross(across, along);
    const inFrame = p => { const ray = minus(p, eye), t = dot(minus(o, eye), normal) / dot(ray, normal), at = minus(eye.map((v, i) => v + ray[i] * t), o);
      return [dot(at, across) / dot(across, across), dot(at, along) / dot(along, along)]; };
    const group = () => groupOf(e.geometry, uid), frame = cameraViewport(e.report, e.evaluatedFrame).corners;
    const onStage = p => { const at = {x: p.x - frame[0].x, y: p.y - frame[0].y}, u = {x: frame[1].x - frame[0].x, y: frame[1].y - frame[0].y}, v = {x: frame[3].x - frame[0].x, y: frame[3].y - frame[0].y};
      return [(at.x * u.x + at.y * u.y) / (u.x ** 2 + u.y ** 2), (at.x * v.x + at.y * v.y) / (v.x ** 2 + v.y ** 2)]; };
    const flat = places.map(p => onStage(group().segments[p.joint].start));
    asShot = true;
    places.forEach(p => { const seen = inFrame(p.at), shown = onStage(group().segments[p.joint].start); near(shown[0], seen[0], 1e-4); near(shown[1], seen[1], 1e-4); });
    assert.ok(places.some((p, i) => Math.hypot(...inFrame(p.at).map((v, k) => v - flat[i][k])) > .002), 'which it was not');

    // Taken by its root to a place on the stage, it is there.
    const from = group().root, to = {x: from.x + 45, y: from.y + 20};
    const by = ownMove(group(), from, to);
    e.select(uid); e.beginTranslationDrag('Move'); e.moveSelection(by.x, by.y, {fromStart: true}); e.commitDrag();
    near(group().root.x, to.x, 1e-3); near(group().root.y, to.y, 1e-3);
    // And a joint taken by its end turns toward the pointer.
    const arm = e.figure.segments.findIndex(s => /upper ?arm/i.test(s.name ?? '') && s._stykRig?.spatial);
    assert.ok(arm > 0, 'it has an arm');
    e.select(uid, arm); e.beginDrag('Pose joint');
    const {start, end} = group().segments[arm], grabbed = {x: end.x, y: end.y}, away = {x: grabbed.x + 30, y: grabbed.y - 30};
    e.poseJoint(...Object.values(ownPoint(group(), away)), {anchor: ownPoint(group(), grabbed)}); e.commitDrag();
    const now = group().segments[arm].end, toward = p => Math.atan2(p.y - start.y, p.x - start.x), turn = Math.abs(Math.atan2(Math.sin(toward(now) - toward(away)), Math.cos(toward(now) - toward(away))));
    assert.ok(turn < .06, `it points at the pointer: ${turn}`);
  }
});

test('Layout view can be hidden: no Layout button in the stage header, and nothing opens', async () => {
  const {createLayoutView, LAYOUT_VIEW_READY} = await import('../src/layout/layout-view.mjs');
  assert.equal(LAYOUT_VIEW_READY, true, 'offered to everyone (docs/LAYOUT-VIEW.md)');
  let removed = 0;
  const button = {remove: () => removed++, addEventListener: () => assert.fail('the hidden view listens to nothing')};
  const view = createLayoutView({stage: null, button, editor: null, ready: false});
  assert.equal(removed, 1, 'the Layout button leaves the header');
  assert.equal(view.open(), false); assert.equal(view.toggle(), false); assert.equal(view.close(), false);
  assert.equal(view.active, false);
  view.invalidate(); view.dispose();
});

test('looking through the camera and Camera to view are each other\'s undoing, as in Blender', () => {
  for (const record of [null, {x: 30, y: -20, scale: 1.2, _stykSwing: 20, _stykTilt: 10, _stykDolly: 100, _stykLens: 35},
    {x: -400, y: 260, scale: .5, _stykSwing: -45, _stykTilt: -30, _stykDolly: -900, angle_rad: .3}]) {
    const cam = sceneCamera(record, CANVAS);
    for (const aspect of [16 / 9, 4 / 3, .6]) {
      const view = viewThrough(cam, CANVAS, aspect), back = cameraFromView(view, cam, CANVAS);
      assert.equal(back.held, false);
      near(back.values.x, cam.centre[0] - CANVAS[0] / 2, .006); near(back.values.y, cam.centre[1] - CANVAS[1] / 2, .006);
      near(back.values._stykSwing, cam.swing, .006); near(back.values._stykTilt, cam.tilt, .006); near(back.values._stykDolly, cam.dolly, .006);
      // The whole frame is in sight, with a little room round it, and the line of sight is the frame's centre.
      const h = 600, w = h * aspect, frame = cameraFrame(view, w, h), placed = placeCamera(cam, CANVAS);
      const corners = placed.corners.map(p => frame.project(p));
      assert.ok(corners.every(p => p.ok && p.x >= 0 && p.x <= w && p.y >= 0 && p.y <= h), 'the frame fits');
      const reach = Math.max(...corners.map(p => Math.max(Math.abs(p.x - w / 2) / (w / 2), Math.abs(p.y - h / 2) / (h / 2))));
      near(reach, 1 / THROUGH_MARGIN, 1e-6);
      const middle = stagePointAt(view, w, h, w / 2, h / 2);
      placed.target.forEach((v, i) => near(middle[i], v, 1e-9));
    }
  }
});

test('Camera to view swings the camera all the way round, and puts it wherever Layout view looks from, the stage in sight or not', () => {
  const cam = sceneCamera(null, CANVAS), view = viewThrough(cam, CANVAS, 16 / 9);
  const swung = cameraFromView({...view, yaw: 80 * Math.PI / 180}, cam, CANVAS);
  assert.equal(swung.held, false); near(swung.values._stykSwing, 80, .006);
  const round = cameraFromView({...view, yaw: -200 * Math.PI / 180}, cam, CANVAS);
  assert.ok(round && !round.held, 'from behind, it looks at the stage from the back');
  near(round.values._stykSwing, 160, .006);
  near(cameraFromView({...view, pitch: 89.9 * Math.PI / 180}, cam, CANVAS).values._stykTilt, 89.9, .006);
  // A view along the stage looks at the point Layout view circles, off the stage (its depth, `_stykFocus`).
  const along = cameraFromView({...view, yaw: Math.PI / 2, target: [0, 0, .5], dist: 1}, cam, CANVAS);
  assert.equal(along.held, false); near(along.values._stykSwing, 90, .006);
  near(along.values._stykFocus, .5 * cam.unit, .006);
  const there = placeCamera(sceneCamera(along.values, CANVAS), CANVAS);
  near(there.eye[0], 1, 1e-4); near(there.eye[2], .5, 1e-4);
  assert.equal(cameraFromView({...view, target: [0, 0, 3], dist: 1}, cam, CANVAS)?.held, false, 'a view beyond the stage still looks at it');
  // Past the stage looking the way the stage is seen from, right up to it, and far off: it stands where the view does.
  for (const [target, dist] of [[[0, 0, -3], 1], [[...view.target.slice(0, 2), 0], .01], [[2, 1, -8], .3], [[0, 0, 0], 40]]) {
    const {values, held} = cameraFromView({...view, target, dist}, cam, CANVAS), {eye} = placeCamera(sceneCamera(values, CANVAS), CANVAS);
    assert.equal(held, false);
    [target[0], target[1], target[2] + dist].forEach((v, i) => near(eye[i], v, 1e-4));
  }
  // A plain move keeps the Zoom, Lens and rotation: only what Camera to view sets is in its answer.
  assert.deepEqual(Object.keys(cameraFromView(view, cam, CANVAS).values).sort(), ['_stykDolly', '_stykFocus', '_stykSwing', '_stykTilt', 'x', 'y']);
  assert.equal(cameraFromView(view, cam, CANVAS).values._stykFocus, 0, 'looking at the stage, at a point on it');
});

test('dragging the camera\'s frame slides it over the stage by what the pointer crossed', () => {
  const cam = sceneCamera({x: 10, y: 5, _stykSwing: 15, _stykTilt: -10, scale: 2}, CANVAS);
  const view = viewThrough(cam, CANVAS, 1.5), [w, h] = [900, 600];
  const from = stagePointAt(view, w, h, 300, 200), to = stagePointAt(view, w, h, 420, 260);
  const values = cameraSlide(cam, CANVAS, from, to);
  near(values.x, 10 + (to[0] - from[0]) * cam.unit, .006); near(values.y, 5 - (to[1] - from[1]) * cam.unit, .006);
  // The camera then looks at the stage point the pointer brought there.
  const moved = placeCamera(sceneCamera({x: values.x, y: values.y, _stykSwing: 15, _stykTilt: -10, scale: 2}, CANVAS), CANVAS);
  near(moved.target[0] - placeCamera(cam, CANVAS).target[0], to[0] - from[0], 1e-4);
  assert.equal(stagePointAt({...view, yaw: Math.PI, pitch: 0, target: [0, 0, 1], dist: 1}, w, h, 450, 300), null, 'a view facing away from the stage');
});

/** A stand-in editor for Layout view's camera tools: a camera record, a Camera layer that can be locked, and
 * setCameraValues as the engine applies it at the playhead (the record changes, and each call is kept). */
function cameraEditor(camera = null) {
  const calls = [], layers = [{id: 'camera', locked: false}];
  return {
    calls, tick: 11, _documentToken: {}, report: {canvas_width: CANVAS[0], canvas_height: CANVAS[1], figure_types: []},
    evaluatedFrame: {camera, objects: []}, geometry: null,
    getLayers: () => [], getLayer: id => layers.find(l => l.id === id), layerForUid: () => null,
    setCameraValues(values) { calls.push(values); this.evaluatedFrame = {...this.evaluatedFrame, camera: {...(this.evaluatedFrame.camera ?? {}), ...values}}; return 1; },
    lockCamera(on) { layers[0].locked = on; },
  };
}

test('looking through the camera follows it, and moving Layout view\'s camera on its own leaves it', () => {
  const editor = cameraEditor({x: 40, _stykSwing: 10}), session = createLayoutSession({editor});
  session.enter(); session.setAspect(16 / 9);
  assert.equal(session.through, false);
  session.lookThrough();
  assert.equal(session.through, true);
  const cam = sceneCamera(editor.evaluatedFrame.camera, CANVAS);
  near(session.view.yaw, 10 * Math.PI / 180); near(session.view.target[0], cam.centre[0] / cam.unit);
  // The camera changes (the playhead moved to another key): the view goes with it.
  editor.evaluatedFrame = {...editor.evaluatedFrame, camera: {x: -60, _stykSwing: -20}};
  assert.equal(session.follow(), true);
  near(session.view.yaw, -20 * Math.PI / 180);
  assert.equal(session.follow(), false, 'nothing more to follow');
  session.orbit(.1, 0);
  assert.equal(session.through, false, 'an orbit of its own leaves the camera');
  assert.equal(session.follow(), false);
  assert.equal(editor.calls.length, 0, 'none of it edits anything');
  session.lookThrough(); session.setView('top');
  assert.equal(session.through, false);
});

test('Camera to view keys the camera where Layout view looks, then looks through it', () => {
  const editor = cameraEditor(null), session = createLayoutSession({editor});
  session.enter(); session.setAspect(1.5);
  session.setView('angle');
  const done = session.cameraToView();
  assert.deepEqual(done, {edited: true, held: false});
  assert.equal(editor.calls.length, 1);
  const values = editor.calls[0];
  near(values._stykSwing, LAYOUT_VIEWS.angle[0], .006); near(values._stykTilt, LAYOUT_VIEWS.angle[1], .006);
  assert.equal(session.through, true);
  assert.deepEqual(session.cameraToView(), {edited: false, held: false}, 'already there: nothing more');
  assert.equal(editor.calls.length, 1);
  editor.lockCamera(true);
  session.orbit(.2, 0);
  assert.deepEqual(session.cameraToView(), {locked: true});
  editor.lockCamera(false);
  session.setView('angle'); session.orbit(40 * Math.PI / 180, 0);
  assert.equal(session.cameraToView().held, false, 'swung 75°, within the swing');
  near(editor.calls.at(-1)._stykSwing, 75, .006);
  // From the side it looks along the stage at the point Layout view circles; from behind, at the stage's back.
  session.setView('side');
  assert.equal(session.cameraToView().held, false);
  near(editor.calls.at(-1)._stykSwing, 90, .006);
  session.orbit(Math.PI / 2, 0);
  assert.equal(session.cameraToView().held, false);
  near(Math.abs(editor.calls.at(-1)._stykSwing), 180, .006);
});

test('with Lock camera to view, orbiting, panning and zooming move the camera, one edit a move', () => {
  const editor = cameraEditor({x: 0, y: 0}), session = createLayoutSession({editor});
  session.enter(); session.setAspect(16 / 9);
  assert.equal(session.beginNavigate(), 'view', 'unlocked, a move is Layout view\'s own');
  assert.equal(session.setLocked(true), true);
  assert.equal(session.through, true);
  // An orbit: the camera swings with it, shown live, and is keyed once when the move ends.
  assert.equal(session.beginNavigate(), 'camera');
  session.orbit(15 * Math.PI / 180, 0); session.orbit(5 * Math.PI / 180, 0);
  assert.equal(editor.calls.length, 0, 'nothing is edited while the move goes on');
  near(session.scene().cam.swing, 20, .006);
  assert.equal(session.through, true, 'the view stays on the camera');
  assert.equal(session.commit(), 'camera');
  assert.equal(editor.calls.length, 1);
  near(editor.calls[0]._stykSwing, 20, .006);
  // Past where it used to stop (45°), it goes on round.
  session.beginNavigate(); session.orbit(60 * Math.PI / 180, 0);
  assert.equal(session.held, false); near(session.scene().cam.swing, 80, .006);
  session.commit();
  // A zoom dollies it; Escape drops a move.
  session.beginNavigate(); session.zoom(.5);
  assert.ok(pushOf(session.scene().cam.dolly, 50, CANVAS) > 1.9);
  session.cancel();
  assert.equal(editor.calls.length, 2);
  near(session.view.dist, 1, 1e-9, 'back on the camera as it was');
  // A pan slides it over the stage.
  session.beginNavigate();
  const frame = cameraFrame(session.view, 800, 450);
  session.pan(.2, 0, frame.right, frame.up);
  session.commit();
  assert.ok(editor.calls.at(-1).x !== undefined && Math.abs(editor.calls.at(-1).x) > 1);
  // A locked Camera layer turns the lock off, and refuses it.
  editor.lockCamera(true);
  assert.equal(session.beginNavigate(), 'locked');
  assert.equal(session.setLocked(true), false);
  session.setView('top');
  assert.equal(session.locked, false, 'another view leaves the lock');
});

test('sliding the camera\'s frame moves it over the stage, one edit at the end', () => {
  const editor = cameraEditor({x: 0, y: 0}), session = createLayoutSession({editor});
  session.enter(); session.setAspect(1.5); session.lookThrough();
  const view = {...session.view, target: session.view.target.slice()}, [w, h] = [900, 600];
  assert.equal(session.beginSlide(), true);
  session.moveSlide(stagePointAt(view, w, h, 450, 300), stagePointAt(view, w, h, 550, 300));
  assert.equal(editor.calls.length, 0);
  assert.ok(session.scene().cam.centre[0] > CANVAS[0] / 2, 'it slides the way the pointer went');
  // The view follows the camera while it slides, so the frame stays where it was on screen.
  session.follow();
  near(session.view.target[0], session.scene().camera.target[0]);
  assert.equal(session.commit(), 'camera');
  assert.deepEqual(Object.keys(editor.calls[0]).sort(), ['x']);
});

test('Camera to view at two frames animates the camera between them, each one undoable step', {skip: !engineBuilt}, () => {
  // A new project's camera: one key at the start. The clip only makes the animation long enough (as in
  // tests/camera-motion.test.mjs): the authored camera, the evaluated frame's, leaves it out.
  const {e} = fixture();
  e.addCameraMotion('handheld', {duration: 40});
  const last = 20, session = createLayoutSession({editor: e});
  assert.ok(e.totalTicks > last, 'the document has frames to animate over');
  session.enter(); session.setAspect(16 / 9);
  e.seek(0); session.setView('angle'); session.orbit(-50 * Math.PI / 180, 0);
  const first = session.cameraToView();
  assert.equal(first.edited, true);
  const swingAt0 = e.evaluatedFrame.camera._stykSwing;
  near(swingAt0, -15, .006);
  const undo = e._undo.length;
  e.seek(last); session.setView('angle');
  assert.equal(session.cameraToView().edited, true);
  assert.equal(e._undo.length, undo + 1, 'one step');
  near(e.evaluatedFrame.camera._stykSwing, 35, .006);
  e.seek(0); near(e.evaluatedFrame.camera._stykSwing, -15, .006, 'the first key stays');
  // Eased as Blender's keys are (Auto, from a new project's Constant first key too), the camera glides between them.
  const track = e.report._styk.layerSheet.tracks.camera.keys;
  assert.deepEqual(track.filter(key => key.tick === 0 || key.tick === last).map(key => key.interpolation), ['auto', 'auto']);
  e.seek(last / 2); near(e.evaluatedFrame.camera._stykSwing, 10, .1, 'halfway, as an even S-curve is');
  e.seek(last / 4);
  const early = e.evaluatedFrame.camera._stykSwing;
  assert.ok(early > -15 && early < -2.5, `easing out of the first key, slower than straight: ${early}`);
  e.undo();
  e.seek(last); near(e.evaluatedFrame.camera._stykSwing, -15, .006, 'undone, the second key is gone');
});

test('on a layer timeline without Auto key, a camera edit in Layout view keys the playhead first, eased as Blender\'s, in one step', () => {
  const editor = cameraEditor(null), steps = [];
  editor.report._styk = {layerSheet: {tracks: {camera: {keys: [{tick: 0, interpolation: 'constant'}]}}}};
  editor.sheetInsertKey = (ids, tick) => { steps.push(['insert', ids, tick]); editor.report._styk.layerSheet.tracks.camera.keys.push({tick, interpolation: 'constant'}); return true; };
  editor.sheetSetEasing = (ids, start, end, easing) => {
    steps.push(['ease', start, end, easing.interpolation]);
    for (const key of editor.report._styk.layerSheet.tracks.camera.keys) if (key.tick === start) key.interpolation = easing.interpolation;
    return true;
  };
  editor.movieclipBatch = (label, run) => { steps.push(['batch', label]); const out = run(); steps.push(['end']); return out; };
  const session = createLayoutSession({editor});
  session.enter(); session.setAspect(1.5); session.setView('angle');
  session.cameraToView();
  assert.deepEqual(steps.map(s => s[0]), ['batch', 'insert', 'ease', 'ease', 'end']);
  assert.deepEqual(steps[1].slice(1), [['camera'], 11], 'at the playhead');
  assert.deepEqual(steps[2].slice(1), [11, 11, 'auto'], 'the new key eases as Blender\'s');
  assert.deepEqual(steps[3].slice(1), [0, 0, 'auto'], 'and so does the held key before it');
  assert.equal(editor.calls.length, 1, 'the values inside the same step');
  // On a key already there: the values only, its easing as it is.
  steps.length = 0; session.orbit(.1, 0); session.cameraToView();
  assert.deepEqual(steps.map(s => s[0]), ['batch', 'end']);
  // With Auto key on, the camera command keys the playhead by itself; a new key still eases.
  editor.autoKey = true; editor.tick = 25; steps.length = 0;
  session.orbit(.1, 0); session.cameraToView();
  assert.deepEqual(steps.map(s => s[0]), ['batch', 'ease', 'end'], 'the key before (at 11) is the camera\'s own, left as it is');
  assert.equal(editor.calls.length, 3);
});

// ---------------------------------------------------------------------------------------------------------------------
// 3D figures in 3D (layout-meshes.mjs): the engine's posed mesh placed in Layout space and drawn with a depth buffer.

/** A posed mesh as the engine packs it (styk-eval layout.rs PosedMesh::packed). */
const packed = ({points, lightness = null, colors, shadowAt = colors.length / 3, tint = [1, 1, 1], parity = 1}) =>
  Float32Array.from([points.length / 3, lightness ? 1 : 0, colors.length / 3, shadowAt, ...tint, parity, ...points, ...(lightness ?? []), ...colors]);

test('the engine\'s posed 3D figure is read whole, or not at all', () => {
  const data = packed({points: [1, 2, 3, 4, 5, 6, 7, 8, 9], lightness: [.5, -.5, 0], colors: [10, 20, 30, 1, 2, 3], shadowAt: 1, tint: [.5, .6, .7]});
  const mesh = readPosedMesh(data);
  assert.equal(mesh.count, 3);
  assert.deepEqual([...mesh.points], [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual([...mesh.lightness], [.5, -.5, 0]);
  assert.deepEqual([...mesh.colors], [10, 20, 30, 1, 2, 3]);
  assert.equal(mesh.shadowAt, 1);
  mesh.shadowTint.forEach((v, i) => near(v, [.5, .6, .7][i], 1e-6));
  assert.equal(mesh.parity, 1);
  assert.equal(readPosedMesh(packed({points: [0, 0, 0], colors: [0, 0, 0], parity: .5})), null, 'not a way round');
  assert.equal(readPosedMesh(packed({points: [0, 0, 0], colors: [0, 0, 0]})).lightness, null, 'no toon shading');
  assert.equal(readPosedMesh(data.subarray(0, data.length - 1)), null, 'cut short');
  assert.equal(readPosedMesh(Float32Array.from([1.5, 0, 0, 0, 1, 1, 1, 1])), null, 'not a count');
  assert.equal(readPosedMesh([3, 0, 0, 0, 1, 1, 1, 1]), null, 'not numbers from the engine');
});

/** Points (three numbers each) placed by a matrix (column by column). */
const through = (m, points) => { const out = []; for (let i = 0; i < points.length; i += 3) for (let k = 0; k < 3; k++) out.push(m[k] * points[i] + m[4 + k] * points[i + 1] + m[8 + k] * points[i + 2] + m[12 + k]); return out; };
const placePoints = (points, at) => through(placeMatrix(at), points);

test('a posed mesh stands where its figure stands in Layout view, its depth scaled as its layer\'s card is', () => {
  const layers = [layer('far', distant(responseOf(2))), layer('stage')];
  const figures = [{uid: 1, layer: 'far', root: [300, 200], reach: 50}, {uid: 2, layer: 'stage', root: [500, 260], reach: 50}];
  const scene = layoutScene({canvas: CANVAS, camera: {x: 40, y: -20, scale: 1}, layers, figures});
  for (const figure of scene.figures) {
    // The root, on its layer's plane, is where the figure is placed; a point 30 in front of it stands 30 × Distance / unit nearer.
    const [root, ahead] = [0, 30].map(z => placePoints(Float32Array.from([...figure.root, z]), {distance: figure.distance, anchor: figure.anchor, cam: scene.cam}));
    [0, 1, 2].forEach(i => near(root[i], figure.at[i], 1e-5));
    near(ahead[2] - root[2], 30 * figure.distance / scene.cam.unit, 1e-5);
    // Seen from the scene camera at rest, every point of its layer's plane is where the stage draws it.
    const right = placePoints(Float32Array.from([figure.root[0] + 40, figure.root[1] - 10, 0]), {distance: figure.distance, anchor: figure.anchor, cam: scene.cam});
    const [a, b] = [seenOnStage(root, scene), seenOnStage(right, scene)];
    // (Within what the engine's single-precision numbers hold.)
    near(b[0] - a[0], 40, 1e-4); near(b[1] - a[1], -10, 1e-4);
    // A joint stands where the mesh point it is on stands: 10 right, 5 down and 8 in front of the root, at scale 2.
    const [joint] = jointPoints({figure, unit: scene.cam.unit, joints: [{joint: 3, origin: [10, 5, 8], parent: -1}], scale: 2});
    const point = placePoints(Float32Array.from([figure.root[0] + 20, figure.root[1] + 10, 16]), {distance: figure.distance, anchor: figure.anchor, cam: scene.cam});
    [0, 1, 2].forEach(i => near(joint.at[i], point[i], 1e-5));
    // Flipped (a negative scale), its points come turned over in x and y already, and its depth turns over too.
    const [flipped] = jointPoints({figure, unit: scene.cam.unit, joints: [{joint: 3, origin: [10, 5, 8], parent: -1}], scale: -2});
    near(flipped.at[2] - figure.at[2], -(joint.at[2] - figure.at[2]), 1e-9);
  }
});

test('a toon face is cut where its lightness crosses the cut-off, into lit and shadow pieces that cover it', () => {
  assert.deepEqual(toonPieces([1, .2, 0]), [{lit: true, corners: [[1, 0, 0], [0, 1, 0], [0, 0, 1]]}], 'all lit (0 is lit)');
  assert.equal(toonPieces([-1, -.2, -3])[0].lit, false);
  const area = corners => { const p = corners.map(w => [w[1], w[2]]); return ((p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1])) / 2; };
  for (const light of [[1, -1, -1], [-1, 2, -1], [-2, -1, 3], [1, 1, -3], [-.5, .5, .5]]) {
    const pieces = toonPieces(light);
    assert.equal(pieces.length, 3);
    // The pieces turn as the face does, and together they are the whole face.
    const whole = area([[1, 0, 0], [0, 1, 0], [0, 0, 1]]);
    pieces.forEach(piece => assert.ok(area(piece.corners) * whole > 0, `${light}: the same way round`));
    near(pieces.reduce((sum, piece) => sum + area(piece.corners), 0), whole, 1e-12);
    // Each cut point lies where the lightness is 0, and each piece is on its own side.
    for (const piece of pieces) for (const w of piece.corners) {
      const l = w[0] * light[0] + w[1] * light[1] + w[2] * light[2];
      assert.ok(piece.lit ? l >= -1e-12 : l <= 1e-12, `${light}: ${w} is on its piece's side`);
    }
    assert.equal(pieces.filter(p => p.lit).length === 1 || pieces.filter(p => !p.lit).length === 1, true);
  }
});

test('a 3D figure\'s triangles go to the depth pass in their colours, lit or in shadow, and its pictures by texture', () => {
  const figure = {_styk: {spatialMesh: {positions: Array(12).fill(0), indices: [0, 1, 2, 0, 2, 3, 1, 2, 3], materials: [0, 1, 1],
    uvs: [0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1], textureIndex: [-1, 0, 1], textures: [{src: 'data:a'}, {src: 'data:b', overlay: true}]}}};
  const definition = meshDefinition(figure);
  assert.equal(meshDefinition(figure), definition, 'read once');
  assert.equal(meshDefinition({}), null);
  assert.deepEqual(definition.textures, [{src: 'data:a', overlay: false}, {src: 'data:b', overlay: true}]);
  const points = [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0];
  const pose = given => readPosedMesh(packed({points, lightness: [1, 1, 1, 1], colors: [255, 0, 0, 0, 255, 0, 100, 0, 0, 0, 100, 0], shadowAt: 2, tint: [.5, .5, .5], parity: -1, ...given}));
  const posed = pose(), lit = meshTriangles({definition, posed, makeBatch: vertexBatch});
  assert.equal(meshTriangles({definition, posed, makeBatch: vertexBatch}), lit, 'made once a pose, the same from every angle');
  assert.equal(lit.plain.positions.length / 3, 6, 'the plain face and the overlay\'s faces in their colours');
  assert.deepEqual([...lit.plain.colors.subarray(0, 4)], [255, 0, 0, 255]);
  assert.deepEqual([...lit.plain.colors.subarray(12, 16)], [0, 255, 0, 255], 'the overlay face\'s own colour under its picture');
  assert.deepEqual(lit.textured.map(run => [run.texture, run.batch.positions.length / 3]), [[0, 3], [1, 3]]);
  assert.deepEqual([...lit.textured[0].batch.colors.subarray(0, 4)], [255, 255, 255, 255], 'a picture lit as it is');
  assert.deepEqual([...lit.textured[0].batch.surface.subarray(0, 4)], [0, 0, 1, 0], 'with its texture coordinates');
  assert.deepEqual([...lit.plain.positions.subarray(0, 9)], [0, 0, 0, 1, 0, 0, 1, 1, 0], 'where the pose has them');
  // In shadow: the shadow colours, and the shadow's tint on pictures.
  const dark = meshTriangles({definition, posed: pose({lightness: [-1, -1, -1, -1]}), makeBatch: vertexBatch});
  assert.deepEqual([...dark.plain.colors.subarray(0, 4)], [100, 0, 0, 255]);
  assert.deepEqual([...dark.textured[0].batch.colors.subarray(0, 3)], [128, 128, 128]);
  // Half lit: the first face is cut in three.
  const half = meshTriangles({definition: {...definition, indices: definition.indices.subarray(0, 3), materials: definition.materials.subarray(0, 1)}, posed: pose({lightness: [1, -1, -1, 1]}), makeBatch: vertexBatch});
  assert.equal(half.plain.positions.length / 3, 9);
  const none = meshTriangles({definition, posed: pose({parity: 0}), makeBatch: vertexBatch});
  assert.deepEqual([none.plain.positions.length, none.textured.length], [0, 0], 'a pose with no way round shows nothing');
  // A toon group that is never shaded keeps its colour in shadow.
  const flat = meshTriangles({definition: {...definition, flat: Uint8Array.of(1, 0, 0)}, posed: pose({lightness: [-1, -1, -1, -1]}), makeBatch: vertexBatch});
  assert.deepEqual([...flat.plain.colors.subarray(0, 4)], [255, 0, 0, 255]);
  assert.deepEqual(meshDefinition({_styk: {spatialMesh: {positions: [], indices: [0, 1, 2, 0, 1, 2, 0, 1, 2], groups: [{name: 'a', start: 0, count: 1}, {name: 'b', start: 1, count: 2}], toon: {flat: [1]}}}}).flat, Uint8Array.of(0, 1, 1));
  assert.ok(samePose(posed, pose()), 'a figure that kept still');
  for (const given of [{points: [...points.slice(0, 11), .5]}, {lightness: [1, 1, 1, .5]}, {lightness: null}, {parity: 1}]) assert.ok(!samePose(posed, pose(given)), JSON.stringify(given));
});

test('the graphics card places a figure where Layout view\'s own projection does, and cuts off only what is behind the eye', () => {
  const view = {yaw: .6, pitch: -.3, dist: 1.4, target: [.2, -.1, .3], fov: .7}, w = 800, h = 500;
  const at = {distance: 1.3, anchor: [400, 250], cam: sceneCamera({x: 30, y: 12}, CANVAS)};
  const turn = affine(([x, y, z]) => [2 - y, x + 1, z * .5]);
  const points = Array.from({length: 600}, (_, i) => ((i * 7919) % 6001) - 3000);
  for (const frame of [cameraFrame(view, w, h), cameraFrame({...view, ortho: true}, w, h)]) {
    const matrix = multiply(frame.clip(), multiply(turn, placeMatrix(at))), world = through(multiply(turn, placeMatrix(at)), points);
    let [seen, behind] = [0, 0], box = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < points.length; i += 3) {
      const [x, y, z] = points.slice(i, i + 3), clip = [0, 1, 2, 3].map(r => matrix[r] * x + matrix[4 + r] * y + matrix[8 + r] * z + matrix[12 + r]);
      const p = frame.project(world.slice(i, i + 3)), cut = clip[2] < -clip[3];
      assert.equal(p.ok, frame.ortho || !cut);
      if (!p.ok) { behind++; continue; }
      seen++;
      near((clip[0] / clip[3] + 1) / 2 * w, p.x, 1e-6 * (1 + Math.abs(p.x))); near((1 - clip[1] / clip[3]) / 2 * h, p.y, 1e-6 * (1 + Math.abs(p.y)));
      if (p.d > 0 && p.d < 1) near((clip[2] / clip[3] + 1) / 2, p.d, 1e-9);
      if (!cut) box = [Math.min(box[0], p.x), Math.min(box[1], p.y), Math.max(box[2], p.x), Math.max(box[3], p.y)];
    }
    assert.ok(seen > 40 && (frame.ortho || behind > 20), `${seen} seen, ${behind} behind`);
    const [a, , c] = meshBox(points, matrix, w, h);
    [a.x, a.y, c.x, c.y].forEach((v, i) => near(v, box[i], 1e-6 * (1 + Math.abs(box[i]))));
  }
  assert.equal(meshBox([0, 0, 0], multiply(cameraFrame(view, w, h).clip(), affine(() => [0, 0, 900])), w, h) === null, true, 'nothing in front of the eye');
});

test('a card goes to the depth pass as a picture on its quad, see-through, with its whole picture on it', () => {
  const frame = {project: ([x, y, z]) => ({x: x * 100, y: 100 - y * 100, d: .5 - z, w: 2, ok: true})};
  const quad = pictureQuad({tl: [0, 1, 0], tr: [1, 1, 0], bl: [0, 0, 0]}, frame, 100, 100, .5, vertexBatch);
  assert.equal(quad.positions.length / 3, 6);
  assert.deepEqual([...quad.positions.subarray(0, 3)], [-1, 1, .5], 'the top left corner');
  const uv = [...quad.surface].filter((_, i) => i % 4 < 2).map(v => Math.round(v));
  assert.deepEqual(uv, [0, 1, 1, 1, 1, 0, 0, 1, 1, 0, 0, 0], 'top of the picture at the top (v up)');
  assert.ok([...quad.surface].filter((_, i) => i % 4 < 2).every(v => v >= 0 && v < 1), 'kept within the picture');
  assert.equal(quad.surface[2], 2, 'with its distance, for perspective');
  assert.equal(quad.colors[3], 128, 'at its opacity');
  // Seen from close by, what is behind the eye is cut off and the rest still shows, its picture where it was.
  const view = {yaw: 0, pitch: 0, dist: 1, target: [0, 0, 0], fov: .7}, close = cameraFrame(view, 100, 100);
  const card = {tl: [-5, 5, .5], tr: [5, 5, .5], bl: [-5, -5, -1.5]};
  const cut = pictureQuad(card, close, 100, 100, 1, vertexBatch);
  assert.ok(cut && cut.positions.length / 3 >= 6, 'a part of it shows');
  for (let v = 0; v < cut.positions.length / 3; v++) assert.ok(cut.surface[v * 4 + 2] >= .03 - 1e-9, 'none of it behind the cut');
  assert.equal(pictureQuad({tl: [-1, 1, 3], tr: [1, 1, 3], bl: [-1, -1, 3]}, close, 100, 100, 1, vertexBatch), null, 'all of it behind the eye');
});

test('a 3D figure\'s texture pictures are made once each and let go when no longer drawn', async () => {
  const made = [], closed = [];
  let ready = 0;
  const cache = createTextureCache({onReady: () => ready++, make: async src => { made.push(src); return {src, close() { closed.push(src); }}; }});
  assert.equal(cache.get('data:a'), null, 'none while it is made');
  cache.get('data:a'); cache.get('data:b');
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.deepEqual(made, ['data:a', 'data:b']); assert.equal(ready, 2);
  assert.equal(cache.get('data:a').src, 'data:a');
  cache.keep(new Set(['data:b']));
  assert.deepEqual(closed, ['data:a']); assert.equal(cache.size, 1);
  // One that comes after it was let go is let go at once.
  cache.get('data:c'); cache.clear();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.deepEqual(closed, ['data:a', 'data:b', 'data:c']); assert.equal(cache.size, 0);
});

test('a 3D figure\'s pose comes from the engine once a frame, and one it cannot pose is not asked for again', async () => {
  const asked = [];
  let now = {report: {}, revision: 3, tick: 4}, answer = packed({points: [1, 2, 3], colors: [9, 9, 9]});
  const worker = {usable: true, request: async make => { const message = make(); asked.push(message); return answer instanceof Float32Array ? {mesh: answer.slice().buffer} : answer; }};
  let ready = 0;
  const pictures = createLayoutPictures({document: async () => null, engine: () => ({handle: {address: () => 7, forget_address: () => {}}}), current: () => now, onReady: () => ready++,
    previews: async () => worker});
  assert.equal(pictures.mesh('mesh:1', 1), null);
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(asked, [{operation: 'layout-figure', address: 7, revision: 3, tick: 4, uid: 1}]);
  assert.equal(ready, 1);
  assert.deepEqual([...pictures.mesh('mesh:1', 1).points], [1, 2, 3]);
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(asked.length, 1, 'whatever the angle, one pose a frame');
  now = {...now, tick: 5}; answer = {refused: 'none'};
  assert.ok(pictures.mesh('mesh:1', 1), 'the last pose stands in');
  await new Promise(resolve => setTimeout(resolve, 20));
  pictures.mesh('mesh:1', 1);
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(asked.length, 2, 'not a 3D figure: not asked again at this frame');
  pictures.close();
});

// ---------------------------------------------------------------------------------------------------------------------
// Placing 3D figures (layout-transform.mjs): Blender's G, R and S in Layout view.

test('a figure moved nearer or farther keeps its place and size in the scene, and one moved along its layer keeps its depth', () => {
  const layers = [layer('back', distant(responseOf(2), {x: 30, y: -10})), layer('stage')];
  const figures = [{uid: 1, layer: 'back', root: [300, 220], reach: 50, depth: 0}, {uid: 2, layer: 'stage', root: [500, 260], reach: 50, depth: .5}];
  const camera = {x: 40, y: -20, scale: 1};
  const scene = layoutScene({canvas: CANVAS, camera, layers, figures});
  // A figure at a depth of its own stands as a card at its own Distance would: Layout view places it there.
  const deep = scene.figures.find(f => f.uid === 2);
  near(deep.distance, 1.5); near(deep.layerDistance, 1); near(deep.at[2], 1 - 1.5, 1e-12);
  for (const figure of scene.figures) {
    for (const value of [[0, 0, -.4], [.1, -.05, .3], [.2, .1, 0]]) {
      const t = {...beginTransform({kind: 'move', figure, start: [0, 0]}), value};
      const p = placement(t, figure, scene.cam);
      // The figure as the document then has it, placed again: where it was moved to, as big in the scene as it was.
      const again = layoutScene({canvas: CANVAS, camera, layers, figures: [{uid: figure.uid, layer: figure.layer, root: [figure.root[0] + p.dx, figure.root[1] + p.dy], reach: 50 * p.factor, depth: p.depth}]}).figures[0];
      [0, 1, 2].forEach(i => near(again.at[i], figure.at[i] + value[i], 1e-9));
      near(again.half, figure.half, 1e-9);
      if (value[2] === 0) { near(p.depth, figure.depth, 1e-12); near(p.factor, 1, 1e-12); }
    }
  }
  // Never nearer than the nearest layer, nor farther than the farthest from its layer.
  const near_ = placement({...beginTransform({kind: 'move', figure: deep, start: [0, 0]}), value: [0, 0, 5]}, deep, scene.cam);
  near(near_.distance, NEAREST_DISTANCE);
  const far = placement({...beginTransform({kind: 'move', figure: deep, start: [0, 0]}), value: [0, 0, -40]}, deep, scene.cam);
  near(far.depth, DEPTH_LIMIT);
  // A resize sizes it about its root and nothing else.
  const sized = placement({...beginTransform({kind: 'scale', figure: deep, start: [0, 0]}), value: 1.5}, deep, scene.cam);
  assert.deepEqual([sized.dx, sized.dy, sized.factor, sized.depth], [0, 0, 1.5, .5]);
});

test('G, R and S follow the pointer as in Blender: across the view, along one axis, round the pivot, out from it', () => {
  const view = {yaw: 0, pitch: 0, dist: 2, target: [0, 0, 0], fov: .7}, frame = cameraFrame(view, 800, 600);
  const figure = {uid: 1, at: [0, 0, 0]}, centre = frame.project([0, 0, 0]);
  // G: a free move stays across the view; X keeps it to X; Y from the front goes nearer and farther with the pointer
  // going down and up.
  let t = beginTransform({kind: 'move', figure, start: [centre.x, centre.y]});
  t = updateTransform(t, [centre.x + 100, centre.y - 50], frame);
  near(t.value[2], 0); assert.ok(t.value[0] > 0 && t.value[1] > 0, 'right and up');
  t = updateTransform(toggleAxis(t, 'x'), [centre.x + 100, centre.y - 50], frame);
  assert.ok(t.value[0] > 0); near(t.value[1], 0); near(t.value[2], 0);
  t = updateTransform(toggleAxis(t, 'y'), [centre.x, centre.y - 50], frame);
  assert.ok(t.value[2] < 0, 'up the screen is farther'); near(t.value[0], 0);
  assert.equal(toggleAxis(toggleAxis(t, 'z'), 'z').axis, null, 'the same axis again frees it');
  assert.equal(unchanged(beginTransform({kind: 'move', figure, start: [0, 0]})), true);
  // R about Z (up), seen from above: a quarter turn of the pointer counterclockwise is a quarter turn counterclockwise.
  const top = cameraFrame({...view, pitch: Math.PI / 2 - 1e-4}, 800, 600), c = top.project([0, 0, 0]);
  let r = beginTransform({kind: 'rotate', figure, start: [c.x + 100, c.y]});
  for (const a of [.3, .6, .9, 1.2, Math.PI / 2]) r = updateTransform(r, [c.x + 100 * Math.cos(a), c.y - 100 * Math.sin(a)], top);
  near(turnAngle(r), Math.PI / 2, 1e-9);
  const p = top.project(previewPoint(r, [1, 0, 0]));
  assert.ok(p.y < c.y - 10 && Math.abs(p.x - c.x) < 1, 'the right side turned to the top of the screen, with the pointer');
  r = updateTransform(r, [c.x + 100 * Math.cos(1.62), c.y - 100 * Math.sin(1.62)], top, {snap: true});
  near(turnAngle(r) * 180 / Math.PI, 95, 1e-9);
  // R about Z seen from the front (the axis across the view): the pointer going right turns it.
  let across = beginTransform({kind: 'rotate', figure, start: [400, 300]});
  across = updateTransform(across, [450, 300], frame);
  near(turnAngle(across), .5, 1e-9);
  // S: twice as far from the pivot, twice the size; Shift goes a tenth as far.
  let s = beginTransform({kind: 'scale', figure, start: [centre.x + 50, centre.y]});
  near(updateTransform(s, [centre.x + 100, centre.y], frame).value, 2);
  near(updateTransform(s, [centre.x + 100, centre.y], frame, {precise: true}).value, 1.1);
  near(previewPoint({...s, value: 2}, [1, 2, 3])[1], 4);
  near(turnAbout([1, 0, 0], [0, 0, 0], [0, 1, 0], Math.PI / 2)[2], -1, 1e-12);
});

test('a whole-figure turn about a Layout axis is the pose that turns every point of the figure that way, flipped or not', () => {
  const math = {quatMultiply, quatRotate, betweenVectors, quaternionPose};
  const fsOf = v => [v[0], -v[1], v[2]];
  for (const object of [{image_text_flags: false, scale: 1, angles: []}, {image_text_flags: true, scale: 1, angles: []}]) {
    const shown = figureScreen({segments: [{angle_rad: 0}]}, object);
    for (const [pose, axisName, angle] of [[{bend: 0, turn: 0, pitch: 0}, 'z', .7], [{bend: .3, turn: -.4, pitch: .2}, 'x', -1.1], [{bend: 0, turn: .5, pitch: 0}, 'y', 2.6]]) {
      const local = spatialQuaternion(pose.bend, pose.turn, pose.pitch), q = quatMultiply([0, .2, 0, Math.sqrt(1 - .04)], local);
      const parent = quatMultiply(q, [-local[0], -local[1], -local[2], local[3]]);
      const next = turnedPose({axis: AXES[axisName], angle, pose, q, local, toFigure: shown.back, math});
      const after = quatMultiply(parent, spatialQuaternion(next.bend, next.turn, next.pitch));
      // A point of the figure as the stage shows it, before and after: turned about the axis in Layout space.
      for (const point of [[1, 0, 0], [0, 1, 0], [.3, -.5, .8]]) {
        const before = shown.screen(quatRotate(q, point)), now = shown.screen(quatRotate(after, point));
        const expected = fsOf(turnAbout(fsOf(before), [0, 0, 0], AXES[axisName], angle));
        [0, 1, 2].forEach(i => near(now[i], expected[i], 1e-9));
      }
    }
  }
});

test('G, R and S on a 3D figure in Layout view are each one undo step keyed at the playhead, placed as Layout view showed them', {skip: !engineBuilt}, () => {
  const {e, uid, layer} = hero();
  e.sheetSetDuration(40, layer, 0);
  const session = createLayoutSession({editor: e});
  session.enter(); session.setView('front');
  const frame = cameraFrame(session.view, 800, 600);
  const figureNow = () => session.scene().figures.find(f => f.uid === uid);
  const keysAt = tick => (e.report._styk.layerSheet.tracks[layer].keys ?? []).filter(key => key.tick === tick).length;
  e.seek(20);
  const start = snapshot(e), before = figureNow();
  assert.equal(keysAt(20), 0);
  // G, Y: nearer. Only Layout view shows it until it is placed; Escape would put it back.
  assert.equal(session.beginTransform('move', uid, [400, 300]), true);
  session.transformAxis('y');
  session.moveTransform([400, 360], frame);
  const shown = session.transform.value;
  assert.ok(shown[2] > 0, 'down the screen from the front is nearer');
  assert.deepEqual(e.serialize(), start.document, 'nothing edited meanwhile');
  assert.equal(session.commitTransform(), 'figure');
  assert.equal(e._undo.length, start.undo + 1, 'one undo step');
  assert.equal(keysAt(20), 1, 'keyed at the playhead');
  const after = figureNow(), object = e.evaluatedFrame.objects.find(o => o.unique_id === uid);
  assert.ok(object._stykDepth < 0, `nearer than its layer: ${object._stykDepth}`);
  // Where Layout view showed it, as big in the scene as it was.
  [0, 1, 2].forEach(i => near(after.at[i], before.at[i] + shown[i], 1e-5));
  near(after.half, before.half, 1e-5);
  // Another frame keeps its own place: the key at 0 is as it was.
  e.seek(0);
  assert.equal(e.evaluatedFrame.objects.find(o => o.unique_id === uid)._stykDepth, undefined);
  e.seek(20);
  // S: twice the size, about its root.
  const sized = figureNow();
  session.beginTransform('scale', uid, [frame.project(sized.at).x + 50, frame.project(sized.at).y]);
  session.moveTransform([frame.project(sized.at).x + 100, frame.project(sized.at).y], frame);
  assert.equal(session.commitTransform(), 'figure');
  near(figureNow().half, sized.half * 2, 1e-5);
  [0, 1, 2].forEach(i => near(figureNow().at[i], sized.at[i], 1e-5));
  // R about Z (up), seen from the front: the pointer going right turns it (a radian for 100 pixels); its root bone turns so.
  const turnedFrom = [...e.geometry.objects.values()].find(o => o?.obj?.unique_id === uid);
  const root = turnedFrom.fig.segments.findIndex(s => s._stykRig?.spatial?.origin && !s._stykRig.spatial.parent);
  const q0 = turnedFrom.segments[root].spatialFrame.q;
  assert.equal(session.beginTransform('rotate', uid, [400, 300]), true);
  session.moveTransform([500, 300], frame);
  near(turnAngle(session.transform), 1, 1e-9);
  assert.equal(session.commitTransform(), 'figure');
  const q1 = [...e.geometry.objects.values()].find(o => o?.obj?.unique_id === uid).segments[root].spatialFrame.q;
  // The figure's front (toward the viewer, +z on the stage) now faces where a quarter turn about up takes it.
  const facing = q => quatRotate(q, [0, 0, 1]), want = turnAbout(facing(q0).map((v, i) => i === 1 ? -v : v), [0, 0, 0], [0, 1, 0], 1);
  facing(q1).forEach((v, i) => near(i === 1 ? -v : v, want[i], 1e-6));
  assert.equal(e._undo.length, start.undo + 3);
  // Each undo takes one back; all three, the document is as it was.
  e.undo(); e.undo(); e.undo();
  assert.deepEqual(e.serialize(), start.document);
  // Dropped with Escape: nothing at all.
  session.beginTransform('move', uid, [400, 300]); session.moveTransform([500, 200], frame);
  assert.equal(session.cancel(), true);
  assert.deepEqual(e.serialize(), start.document); assert.equal(e._undo.length, start.undo);
  // A locked layer's figure stays where it is.
  e.setLayerLocked(layer, true);
  assert.equal(session.beginTransform('move', uid, [400, 300]), 'locked');
  session.leave();
});

test('the camera placed where it stands, looking where it looks, keeps its values; moved or aimed anywhere, it stands and looks there', () => {
  const record = {x: 40, y: -30, scale: 1.2, angle_rad: .1, _stykSwing: 25, _stykTilt: 10, _stykDolly: 200};
  const cam = sceneCamera(record, CANVAS), placed = placeCamera(cam, CANVAS);
  const same = cameraPlaced(cam, CANVAS, {eye: placed.eye, yaw: placed.yaw, pitch: placed.pitch});
  near(same.values.x, 40, .01); near(same.values.y, -30, .01); near(same.values._stykSwing, 25, .01); near(same.values._stykTilt, 10, .01); near(same.values._stykDolly, 200, .02);
  assert.equal(same.values.angle_rad, undefined, 'its own rotation untouched');
  const stands = values => placeCamera(sceneCamera({...record, ...values}, CANVAS), CANVAS).eye;
  // Moved sideways along its own right: the same aim, from a new place, so the centre of its view moves with it.
  const right = cameraMovedBy(cam, CANVAS, placed.right.map(v => v * .2));
  near(right.values._stykSwing, 25, .01); near(right.values._stykTilt, 10, .01);
  assert.ok(Math.hypot(right.values.x - 40, right.values.y + 30) > 50, 'its view centred elsewhere');
  // Moved along its view, as far as past the stage: the same aim, from there.
  for (const by of [.2, 3]) {
    const nearer = cameraMovedBy(cam, CANVAS, placed.back.map(v => -v * by));
    near(nearer.values._stykSwing, 25, .01); near(nearer.values._stykTilt, 10, .01);
    stands(nearer.values).forEach((v, i) => near(v, placed.eye[i] - placed.back[i] * by, 1e-4));
  }
  // Moved up (Blender's Z) and so looking down on more of the stage below: a new place, the same Swing and Tilt.
  const up = cameraMovedBy(cam, CANVAS, [0, .3, 0]);
  near(up.values._stykTilt, 10, .01);
  assert.ok(up.values.y < -30, 'its view centred higher up (y down)');
  // Aimed right where it stands: its Swing goes down (it looks to the right), its eye stays.
  const aimed = cameraAimedBy(cam, CANVAS, 40, 0);
  assert.ok(aimed.values._stykSwing < 25);
  const eye = placeCamera(sceneCamera({...record, ...aimed.values}, CANVAS), CANVAS).eye;
  eye.forEach((v, i) => near(v, placed.eye[i], 2e-3));
  // Aimed up only (X): on screen, so a camera turned by its rotation swings a little too.
  const looked = cameraAimedBy(cam, CANVAS, 40, -20, 'x');
  assert.ok(looked.values._stykTilt < 10, 'it looks up');
  const lookedAt = placeCamera(sceneCamera({...record, ...looked.values}, CANVAS), CANVAS);
  near(lookedAt.yaw, placed.yaw, 1e-3); near(lookedAt.roll, placed.roll, 1e-3); near(lookedAt.pitch, placed.pitch - 5 * Math.PI / 180, 1e-3);
  // Rolled only (Y): the picture turns, the line of sight stays.
  const rolled = cameraAimedBy(cam, CANVAS, 30, 0, 'y');
  const rolledAt = placeCamera(sceneCamera({...record, ...rolled.values}, CANVAS), CANVAS);
  near(rolledAt.yaw, placed.yaw, 1e-3); near(rolledAt.pitch, placed.pitch, 1e-3); near(rolledAt.roll, placed.roll + .3, 1e-3);
  // Looking away from the stage, it looks at a point off it (`_stykFocus`), from where it stood.
  const away = cameraPlaced(cam, CANVAS, {eye: placed.eye, yaw: placed.yaw + Math.PI, pitch: -placed.pitch});
  assert.equal(away.held, false);
  assert.notEqual(away.values._stykFocus, 0);
  const turned = placeCamera(sceneCamera({...record, ...away.values}, CANVAS), CANVAS);
  turned.eye.forEach((v, i) => near(v, placed.eye[i], 2e-3));
  near(turned.yaw, placed.yaw + Math.PI - 2 * Math.PI, 1e-3);
  // A camera swung past a half turn stays near its Swing, so the key next to it does not spin back round.
  const round = sceneCamera({_stykSwing: 200}, CANVAS), roundPlaced = placeCamera(round, CANVAS);
  near(cameraPlaced(round, CANVAS, {eye: roundPlaced.eye, yaw: roundPlaced.yaw, pitch: roundPlaced.pitch}).values._stykSwing, 200, .01);
});

test('a camera keyed at two places glides straight from one to the other, and round what it circles when it stays the same', () => {
  const cam = sceneCamera(null, CANVAS), at = (eye, yaw, ahead) => cameraPlaced(cam, CANVAS, {eye, yaw, pitch: 0, ahead}).values;
  const between = (a, b, t) => placeCamera(sceneCamera(Object.fromEntries(Object.keys(a).map(k => [k, a[k] + (b[k] - a[k]) * t])), CANVAS), CANVAS);
  // From before the stage to past it, looking the same way.
  const from = [-1, 0, 1], to = [1, .5, -2], [a, b] = [at(from, .2, 1), at(to, .2, 1)];
  for (const t of [0, .25, .5, .75, 1]) between(a, b, t).eye.forEach((v, i) => near(v, from[i] + (to[i] - from[i]) * t, 1e-4));
  // A quarter of the way round a character standing past the stage: as far from it all the way.
  const middle = [.5, 0, -1.5], round = yaw => at([middle[0] + Math.sin(yaw) * .8, 0, middle[2] + Math.cos(yaw) * .8], yaw, .8);
  for (const t of [0, .3, .5, 1]) {
    const {eye} = between(round(0), round(Math.PI / 2), t);
    near(Math.hypot(eye[0] - middle[0], eye[2] - middle[2]), .8, 1e-3);
  }
  // Moved nearer by its Dolly, it keeps looking at that point.
  const start = sceneCamera(round(.4), CANVAS), closer = placeCamera(sceneCamera({...round(.4), ...cameraDrag(start, 0, -240, true, CANVAS)}, CANVAS), CANVAS);
  near(closer.dist, .8 / Math.E, 1e-3);
  closer.target.forEach((v, i) => near(v, middle[i], 1e-3));
});

test('the camera clicked in Layout view moves with G and aims with R, keyed in one step at the end; S leaves it be', () => {
  const editor = cameraEditor({x: 0, y: 0, _stykSwing: 20}), session = createLayoutSession({editor});
  session.enter(); session.setAspect(1.5);
  assert.equal(session.beginCameraTransform('move', [450, 300]), false, 'only once it is selected');
  assert.equal(session.selectCamera(), true);
  assert.equal(session.cameraSelected, true);
  const frame = cameraFrame(session.view, 900, 600);
  assert.equal(session.beginCameraTransform('move', [450, 300]), true);
  session.moveTransform([520, 300], frame, {});
  assert.equal(editor.calls.length, 0, 'only Layout view shows it meanwhile');
  assert.ok(session.scene().cam.centre[0] !== CANVAS[0] / 2, 'Layout view shows the camera where it goes');
  // Along X only.
  session.transformAxis('x');
  session.moveTransform([600, 260], frame, {});
  assert.equal(session.cameraTransform.axis, 'x');
  assert.equal(session.commitTransform(), 'camera');
  assert.equal(editor.calls.length, 1);
  assert.ok(editor.calls[0].x > 0, 'moved to the right');
  // R: aims it where it stands.
  assert.equal(session.beginCameraTransform('rotate', [450, 300]), true);
  session.moveTransform([490, 300], frame, {});
  assert.ok(session.cameraTransform.values._stykSwing < 20);
  assert.equal(session.commitTransform(), 'camera');
  assert.equal(editor.calls.length, 2);
  // Escape drops it; a locked camera is not moved; a figure clicked takes the selection.
  assert.equal(session.beginCameraTransform('move', [450, 300]), true);
  session.moveTransform([500, 300], frame, {});
  session.cancel();
  assert.equal(editor.calls.length, 2);
  editor.lockCamera(true);
  assert.equal(session.beginCameraTransform('move', [450, 300]), 'locked');
  editor.lockCamera(false);
  editor.select = () => {}; editor.selectedUid = 7;
  session.selectFigure(7);
  assert.equal(session.cameraSelected, false);
});

test('a layer with only 3D figures shows no empty card; one with artwork, or nothing yet, keeps its card', () => {
  const spatial = {figure_type_id: 1, _styk: {spatialMesh: {positions: [0, 0, 0, 100, 0, 0]}}}, editor = cameraEditor();
  editor.report.figure_types = [spatial, {figure_type_id: 2}];
  editor.getLayers = () => ['world', 'both', 'flat', 'empty'].map(id => ({...layer(id), kind: 'layer'}));
  const on = {1: 'world', 2: 'both', 3: 'both', 4: 'flat'};
  editor.layerForUid = uid => on[uid];
  const object = (uid, type) => ({unique_id: uid, figure_type_id: type, root_x: 0, root_y: 0, scale: 1});
  editor.evaluatedFrame.objects = [object(1, 1), object(2, 1), object(3, 2), object(4, 2)];
  const session = createLayoutSession({editor});
  session.enter();
  const scene = session.scene();
  assert.deepEqual(scene.cards.map(card => [card.id, card.bare]), [['world', true], ['both', false], ['flat', false], ['empty', false]]);
  assert.deepEqual(scene.figures.map(f => f.uid), [1, 2], 'the 3D figures are all there');
});

test('while the camera rides a path, Layout view shows it there and it is not moved by hand', () => {
  const editor = cameraEditor({x: 0, y: 0}), clip = {id: 'a', type: 'path', start: 5, duration: 10, enabled: true, points: [[0, 0, 0], [100, 0, 0]], params: {}};
  editor.getCameraMotions = () => [clip];
  let reads = 0;
  editor._shown = {shot: () => { reads++; return {x: 300, y: 0, _stykFocus: 200}; }};
  const session = createLayoutSession({editor});
  session.enter();
  assert.equal(session.scene().cam.centre[0], CANVAS[0] / 2 + 300, 'on the path');
  session.scene(); session.scene();
  assert.equal(reads, 1, 'asked of the engine once a frame');
  editor.tick = 12; session.scene();
  assert.equal(reads, 2, 'and again at another');
  session.selectCamera();
  assert.equal(session.refused, 'riding');
  assert.deepEqual([session.beginCamera(), session.beginSlide(), session.beginCameraTransform('move', [0, 0]), session.setLocked(true), session.cameraToView()], [false, false, 'riding', false, {riding: true}]);
  editor.tick = 20;
  assert.equal(session.scene().cam.centre[0], CANVAS[0] / 2, 'past the path\'s end its keys have it');
  assert.equal(session.refused, null); assert.equal(session.beginCamera(), true);
  assert.equal(editor.calls.length, 0);
});

test('a path drawn in Layout view is what the engine rides the camera along, looking ahead or at a figure, and a file keeps it', {skip: !engineBuilt}, () => {
  const {e, uid} = hero(), session = createLayoutSession({editor: e});
  session.enter(); e.seek(0);
  session.path.setDrawing(true);
  const from = [-.4, .3, 1.2], to = [.6, .3, .4];
  for (let i = 0; i <= 30; i++) session.path.draw(from.map((v, k) => v + (to[k] - v) * i / 30));
  const undo = e._undo.length, id = session.path.finishStroke(), clip = () => e.getCameraMotions().find(c => c.id === id);
  assert.equal(e._undo.length, undo + 1, 'one step');
  const last = clip().start + clip().duration - 1;
  assert.ok(e.totalTicks > last);
  const eye = () => session.scene().camera.eye, at = (tick, place, within = 2e-3) => { e.seek(tick); near(Math.hypot(...eye().map((v, k) => v - place[k])), 0, within); };
  at(0, from); at(last, to);
  // Ahead: along the way it goes.
  const way = to.map((v, k) => v - from[k]), length = Math.hypot(...way);
  e.seek(8);
  session.scene().camera.back.forEach((v, k) => near(v, -way[k] / length, 2e-3));
  // At the figure: its middle, from wherever on the path; the camera is in the same places.
  e.setCameraMotion(id, {targets: [{uid, weight: 1}], params: {lag: 0}});
  const [figure] = session.scene().figures;
  for (const tick of [0, 8, last]) {
    e.seek(tick);
    const {back, eye: stands} = session.scene().camera, toFigure = figure.at.map((v, k) => v - stands[k]), far = Math.hypot(...toFigure);
    const facing = -back.reduce((s, v, k) => s + v * toFigure[k] / far, 0);
    assert.ok(facing > .9, `frame ${tick} faces it: ${facing}`);
  }
  at(0, from); at(last, to);
  // The camera's path in Layout view goes along it.
  // Ahead again: the key goes, not left as null.
  e.setCameraMotion(id, {targets: null});
  assert.equal('targets' in clip(), false);
  // Baked, the keys hold it all.
  e.seek(8);
  const before = session.scene().camera;
  e.bakeCameraMotion({});
  assert.equal(session.path.ride, null, 'the path is silent there now');
  const {camera} = session.scene();
  camera.eye.forEach((v, k) => near(v, before.eye[k], 1e-4)); camera.back.forEach((v, k) => near(v, before.back[k], 1e-4));
});

test('a camera turned by its rotation swings along its own axes, and Layout view through it is turned with it', () => {
  // As the engine sees through it (styk_eval::parallax::Swing): its own right and up, turned, are what it goes round.
  const cam = sceneCamera({angle_rad: Math.PI / 2, _stykSwing: 30}, CANVAS), placed = placeCamera(cam, CANVAS);
  // A quarter turn clockwise on screen: its right points down the stage, so it swings down.
  near(placed.eye[0], placed.target[0], 1e-9); near(placed.eye[1] - placed.target[1], -.5, 1e-9);
  for (const record of [{angle_rad: .4}, {angle_rad: -.7, _stykSwing: 35, _stykTilt: 20, x: 30}, {angle_rad: 2.5, _stykSwing: -160, _stykTilt: -40}, {angle_rad: .3, _stykTilt: 88}, {angle_rad: .3, _stykSwing: 90, _stykTilt: 25}]) {
    const cam = sceneCamera(record, CANVAS), placed = placeCamera(cam, CANVAS), view = viewThrough(cam, CANVAS, 16 / 9), frame = cameraFrame(view, 1600, 900);
    const [tl, tr, , bl] = placed.corners.map(p => frame.project(p));
    near(tl.y, tr.y, 1e-6); near(tl.x, bl.x, 1e-6);
    assert.ok(tr.x > tl.x && bl.y > tl.y, 'its picture stands upright');
    // And back: Camera to view from there keeps it.
    const {values} = cameraFromView(view, cam, CANVAS), again = placeCamera(sceneCamera({...record, ...values}, CANVAS), CANVAS);
    for (const key of ['eye', 'right', 'up']) again[key].forEach((v, i) => near(v, placed[key][i], 2e-3));
    // Where the pointer is on the stage is found in the turned picture too.
    const at = stagePointAt(view, 1600, 900, 700, 500), seen = at && frame.project(at);
    if (at) { near(seen.x, 700, 1e-6); near(seen.y, 500, 1e-6); }
  }
});

test('Layout view shows the camera with its moves, and stands level again when it leaves it', () => {
  const e = cameraEditor({x: 0, y: 0}), session = createLayoutSession({editor: e});
  let asked = 0;
  e.getCameraMotions = () => [{type: 'follow', enabled: true, start: 10, duration: 5}];
  e._shown = {shot: () => { asked++; return {x: 120, y: 40, angle_rad: .2}; }};
  e.revision = 1;
  session.enter();
  near(session.scene().cam.centre[0], CANVAS[0] / 2 + 120); near(session.scene().cam.centre[1], CANVAS[1] / 2 + 40);
  assert.equal(asked, 1, 'read once for a frame');
  session.lookThrough();
  near(session.view.roll, .2);
  session.orbit(.1, 0);
  assert.equal(session.view.roll, 0);
  e.tick = 15;
  near(session.scene().cam.centre[0], CANVAS[0] / 2, 1e-9);
  session.leave();
});

test('a face\'s drawings are read whole or not at all, and named pictures are the figure\'s own', () => {
  const drawing = [0, 2, 0, 0, 0, 1, .5, 1, 0, 0, 0, 1, 0, 1, 0, 1, 0, 2, 0, 2, 0], data = Float32Array.from([9, 1, ...drawing]);
  assert.equal(drawing.length, FACE_NUMBERS);
  assert.deepEqual(readFaceDrawings(data, 1), [{picture: [0, 2, 0], mask: [0, 0, 1], opacity: .5, box: [1, 0, 0, 0, 1, 0], part: [1, 0, 1, 0], maskPart: [2, 0, 2, 0]}]);
  assert.deepEqual(readFaceDrawings(data, data.length), []);
  assert.equal(readFaceDrawings(data.subarray(0, 20), 1), null);
  // At the end of a posed mesh.
  const mesh = [1, 0, 1, 1, 1, 1, 1, 1, 5, 6, 7, 10, 20, 30];
  assert.deepEqual(readPosedMesh(Float32Array.from(mesh)).face, []);
  const faced = readPosedMesh(Float32Array.from([...mesh, 1, ...drawing]));
  assert.equal(faced.face.length, 1); assert.deepEqual([...faced.colors], [10, 20, 30]);
  assert.equal(readPosedMesh(Float32Array.from([...mesh, 2, ...drawing])), null);
  assert.equal(samePose(readPosedMesh(Float32Array.from(mesh)), faced), false, 'a blink is another pose');
  const png = name => `data:image/png;base64,${name}`;
  const face = faceDefinition({face: {texture: 1, features: [{id: 'eye', kind: 'eye', states: [{name: 'a', over: png('AAAA')}, {name: 'b', under: png('BBBB')}], pupil: {src: png('CCCC')}}]}});
  assert.equal(face.texture, 1);
  assert.deepEqual([[0, 1, 0], [0, 0, 1], [0, 2, 0], [0, 0, 0], [3, 0, 0]].map(face.source), [png('AAAA'), png('BBBB'), png('CCCC'), null, null]);
  assert.equal(faceDefinition({}), null);
});

test('a face\'s drawing lies where the engine puts its box on the texture', () => {
  // A box a fifth of the texture wide and a tenth high, its middle at (.25, .75) with v up, on a texture 100 x 200.
  const to = boxTransform([5, 0, -.75, 0, -10, 8], 100, 200), at = (s, t) => [to[0] * s + to[2] * t + to[4], to[1] * s + to[3] * t + to[5]];
  at(0, 0).forEach((v, i) => near(v, [15, 40][i], 1e-9)); at(1, 1).forEach((v, i) => near(v, [35, 60][i], 1e-9));
  assert.equal(boxTransform([0, 0, 0, 0, 0, 0], 100, 200), null);
  // What is drawn, and how: the white, then the pupil cut to it on the second canvas.
  const context = log => ({canvas: {name: log}, globalAlpha: 1, globalCompositeOperation: 'source-over', calls: [], save() {}, restore() { this.globalCompositeOperation = 'source-over'; }, beginPath() {}, rect() {}, clip() {}, setTransform() {}, clearRect() {},
    drawImage(img, ...rest) { this.calls.push([img.name ?? img, this.globalCompositeOperation, this.globalAlpha, ...rest]); }});
  const ctx = context('face'), scratch = context('scratch'), box = [5, 0, -.75, 0, -10, 8], whole = [1, 0, 1, 0];
  const drawings = [{picture: [0, 0, 0], mask: null, opacity: 1, box, part: whole}, {picture: [0, 2, 0], mask: [0, 0, 0], opacity: .5, box, part: [2, -.5, 4, 0], maskPart: whole}, {picture: [9, 0, 0], mask: null, opacity: 1, box, part: whole}];
  drawFace(ctx, 'base', drawings, ([f, part]) => f ? null : ['white', 'lids', 'pupil'][part], 100, 200, scratch);
  assert.deepEqual(ctx.calls, [['base', 'source-over', 1, 0, 0, 100, 200], ['white', 'source-over', 1, -0, -0, 1, 1], ['scratch', 'source-over', .5, 0, 0]]);
  assert.deepEqual(scratch.calls, [['pupil', 'source-over', 1, .25, -0, .5, .25], ['white', 'destination-in', 1, -0, -0, 1, 1]]);
});

test('a face\'s texture is made again only when the face changes, and let go with its figure', () => {
  let drawn = 0;
  const canvas = () => ({width: 0, height: 0, getContext: () => ({canvas: {}, save() {}, restore() {}, beginPath() {}, rect() {}, clip() {}, setTransform() {}, clearRect() { drawn++; }, drawImage() {}})});
  const faces = createFaceTextures(canvas), base = {width: 4096, height: 2048}, look = opacity => [{picture: [0, 0, 0], mask: null, opacity, box: [1, 0, 0, 0, 1, 0], part: [1, 0, 1, 0]}];
  let ready = false;
  const picture = () => ready && {name: 'eye'}, first = faces.get(7, base, look(1), picture);
  assert.deepEqual([first.width, first.height, first.textureVersion, drawn], [2048, 1024, 1, 1]);
  assert.equal(faces.get(7, base, look(1), picture), first); assert.equal(drawn, 1);
  ready = true;
  assert.equal(faces.get(7, base, look(1), picture).textureVersion, 2, 'its picture came');
  assert.equal(faces.get(7, base, look(.5), picture).textureVersion, 3, 'the face changed');
  faces.keep(new Map([[7, true]])); assert.equal(faces.size, 1);
  faces.keep(new Map()); assert.equal(faces.size, 0);
});

test('a bone no other goes on from has an end of its own to drag', () => {
  const joint = (joint, parent, origin, tip) => ({joint, parent, origin, tip});
  const arm = [joint(0, -1, [0, 0, 0], [0, 10, 0]), joint(1, 0, [0, 10, 0], [10, 10, 0]), joint(2, 0, [4, 10, 0], [4, 30, 0]), joint(3, 2, [4, 30, 0], [4, 30, 0])];
  assert.deepEqual(freeEnds(arm).map(j => j.joint), [1]);
});

test('a joint dragged in Layout view follows the pointer from any angle, as one undo step, and is the one selected', {skip: !engineBuilt}, () => {
  const {e, uid, layer} = hero(), session = createLayoutSession({editor: e});
  session.enter();
  const place = name => {
    const scene = session.scene(), found = figureJoints(e, uid), [figure] = scene.figures;
    return jointPoints({figure, unit: scene.cam.unit, joints: found.joints, scale: found.object.scale ?? 1}).find(p => p.joint === name).at;
  };
  const joints = figureJoints(e, uid).joints, hand = joints.find(j => /hand/i.test(j.name)), elbow = joints.find(j => j.joint === hand.parent);
  assert.ok(hand && elbow);
  for (const view of [[35, 20], [90, 0], [200, -30]]) {
    Object.assign(session.view, {yaw: view[0] * Math.PI / 180, pitch: view[1] * Math.PI / 180});
    const before = snapshot(e), at = place(hand.joint), pivot = place(elbow.joint), frame = cameraFrame(session.view, 800, 600);
    assert.equal(session.beginJoint({uid, joint: hand.joint, at}), true);
    // A little way round the elbow, across the view.
    const arm = at.map((v, i) => v - pivot[i]), [x, y, z] = [frame.right, frame.up, frame.back].map(axis => arm.reduce((sum, v, i) => sum + v * axis[i], 0));
    const [s, c] = [Math.sin(.4), Math.cos(.4)], to = pivot.map((v, i) => v + frame.right[i] * (x * c - y * s) + frame.up[i] * (x * s + y * c) + frame.back[i] * z);
    session.moveJoint(at.map((v, i) => (v + to[i]) / 2)); session.moveJoint(to);
    place(hand.joint).forEach((v, i) => near(v, to[i], 1e-3));
    assert.equal(session.commit(), 'pose');
    assert.equal(e.selectedJoint, hand.joint);
    assert.equal(e._undo.length, before.undo + 1);
    e.undo();
    assert.deepEqual(e.serialize(), before.document);
    // Dropped: as it was.
    session.beginJoint({uid, joint: hand.joint, at}); session.moveJoint(to);
    assert.equal(session.cancel(), true);
    assert.deepEqual(e.serialize(), before.document); assert.equal(e._undo.length, before.undo);
  }
  const hips = joints.find(j => j.name === 'Hips');
  assert.equal(session.beginJoint({uid, joint: hips.joint, at: place(hips.joint)}), 'figure', 'the hips move the figure');
  e.setLayerLocked(layer, true);
  assert.equal(session.beginJoint({uid, joint: hand.joint, at: place(hand.joint)}), 'locked');
  session.leave();
});
