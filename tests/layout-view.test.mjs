// Layout view (StykNowdz, docs/LAYOUT-VIEW.md): the scene in 3D, and switching to it and back without touching anyone's
// work. The 3D placement is checked against what the stage's camera sees; the session against a real engine editor.
import test from 'node:test';
import assert from 'node:assert/strict';
import {layoutScene, sceneCamera, placeCamera, layerDistance, distanceAtDepth, cameraDrag, pictureSize, turnVector, unturnVector, jointPlaces, SKY_DISTANCE, PICTURE_PIXELS} from '../src/layout/layout-scene.mjs';
import {createLayoutSession, spatialFigures, figureJoints, LAYOUT_VIEWS} from '../src/layout/layout-session.mjs';
import {createLayoutPictures, pictureKey, pictureMatrix, TURN_STEP} from '../src/layout/layout-pictures.mjs';
import {stageDistance, pushOf} from '../src/pivot/background.mjs';
import {responseOf} from '../src/layer-distance.mjs';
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
  assert.deepEqual(cameraDrag(start, 4000, 4000, false, CANVAS), {_stykSwing: 45, _stykTilt: -45});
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
  const places = jointPlaces({figure, unit: scene.cam.unit, joints: found.joints, scale: found.object.scale ?? 1, turn: [0, 0], right: [1, 0, 0], up: [0, 1, 0]});
  const g = [...e.geometry.objects.values()].find(o => o?.obj?.unique_id === uid);
  for (const p of places) {
    const shape = g.segments[p.joint], seen = seenOnStage(p.at, scene);
    near(seen[0], shape.start.x, 1e-6); near(seen[1], shape.start.y, 1e-6);
  }
  // Where the joints were drawn before: the bones' origins at rest, which a posed figure's joints are not.
  const atRest = found.joints.filter(j => Math.hypot(...j.origin.map((v, i) => v - g.segments[j.joint].seg._stykRig.spatial.origin[i])) > 1e-6);
  assert.ok(atRest.length > 0, 'posed joints are away from where they rest');
  session.leave();
});

test('Layout view is hidden until it’s ready: no Layout button in the stage header, and nothing opens', async () => {
  const {createLayoutView, LAYOUT_VIEW_READY} = await import('../src/layout/layout-view.mjs');
  assert.equal(LAYOUT_VIEW_READY, false, 'hidden in this version (docs/LAYOUT-VIEW.md)');
  let removed = 0;
  const button = {remove: () => removed++, addEventListener: () => assert.fail('the hidden view listens to nothing')};
  const view = createLayoutView({stage: null, button, editor: null});
  assert.equal(removed, 1, 'the Layout button leaves the header');
  assert.equal(view.open(), false); assert.equal(view.toggle(), false); assert.equal(view.close(), false);
  assert.equal(view.active, false);
  view.invalidate(); view.dispose();
});
