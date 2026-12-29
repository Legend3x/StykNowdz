import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyModel, addPart, evaluateModel} from '../src/modeler/model.mjs';
import {baseCharacter, cube, cylinder} from '../src/modeler/primitives.mjs';
import {baseCharacterSkeleton, addBone} from '../src/modeler/armature.mjs';
import {addFolder, moveToFolder} from '../src/modeler/layers.mjs';
import {attachmentsOf, attachmentPlaces} from '../src/modeler/attachments.mjs';
import {handFit, gripFit, handleRadius} from '../src/modeler/grip.mjs';
import {modelToFigure} from '../src/modeler/export-figure.mjs';
import {heldProps, setHeldProp, handsFor} from '../src/prop-grip.mjs';
import {gripHandleShown} from '../src/rig-control-details.mjs';
import {engineBuilt} from './support/engine-node.mjs';

const near = (a, b, e = 1e-6, m) => assert.ok(Math.abs(a - b) <= e, `${m ?? ''} ${a} is not ${b}`);
const apart = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
const RADIUS = .015;
/** The Base character with five fingers on each hand (hanging down, thumbs in front, palms to the body), a sword with a
 * round hilt on its hip and a thick club beside it. */
function hero({fingers = true} = {}) {
  const model = emptyModel(); model.name = 'Hero';
  for (const p of baseCharacter()) addPart(model, p);
  baseCharacterSkeleton(model);
  if (fingers) for (const side of ['L', 'R']) {
    const hand = model.bones.find(b => b.name === `Hand.${side}`), [x, y, z] = hand.tail, inward = -Math.sign(x);
    [['Pinky', -.03], ['Ring', -.01], ['Middle', .01], ['Index', .03]].forEach(([name, dz]) => {
      let parent = hand.id;
      for (let k = 0; k < 3; k++) parent = addBone(model, {name: `${name}${k + 1}.${side}`, head: [x, y - k * .03, z + dz], tail: [x, y - (k + 1) * .03, z + dz], parent}).id;
    });
    let parent = hand.id;
    for (let k = 0; k < 3; k++) {
      const at = j => [x + inward * .012 * j, y + .05 - j * .02, z + .035 + .004 * j];
      parent = addBone(model, {name: `Thumb${k + 1}.${side}`, head: at(k), tail: at(k + 1), parent}).id;
    }
  }
  const props = addFolder(model, {name: 'Attachments'});
  for (const [name, dx, radius] of [['Sword', 0, RADIUS], ['Club', .2, .03]]) {
    const folder = addFolder(model, {name, parent: props.id}), hilt = addPart(model, {name: `${name} hilt`, mesh: cylinder(radius, .3, 24), position: [.2 + dx, 1.05, 0]});
    const blade = addPart(model, {name: `${name} end`, mesh: cube(1), position: [.2 + dx, .6, 0], scale: [.04, .6, .01]});
    moveToFolder(model, [hilt.id, blade.id], folder.id);
    addBone(model, {name: name === 'Sword' ? 'Handle' : 'Handle.001', head: [.2 + dx, 1.05, 0], tail: [.2 + dx, .95, 0]});
  }
  return model;
}
const bodyOf = model => model.bones.filter(b => !b.name.startsWith('Handle'));

test('the palm is found from the finger bones: across the knuckles toward the thumb, facing the body', () => {
  const model = hero(), bones = bodyOf(model);
  for (const side of ['L', 'R']) {
    const hand = bones.find(b => b.name === `Hand.${side}`), fit = handFit(hand, bones);
    near(fit.across[2], 1, 1e-9); near(fit.forward[1], -1, 1e-9); near(fit.palm[0], side === 'L' ? -1 : 1, 1e-9);
    near(fit.width, .08, 1e-9); assert.equal(fit.fingers.length, 5); assert.equal(fit.fingers.filter(f => f.thumb).length, 1);
    fit.knuckle.forEach((v, k) => near(v, hand.tail[k], 1e-9));
  }
  assert.equal(handFit(hero({fingers: false}).bones.find(b => b.name === 'Hand.L'), bodyOf(hero({fingers: false}))), null, 'no fingers, no fit');
});

test('each finger closes until it touches the handle and none goes through it, thick or thin', () => {
  const model = hero(), bones = bodyOf(model), hand = bones.find(b => b.name === 'Hand.R'), fit = handFit(hand, bones), turn = (p, o, k, a) => {
    const v = p.map((n, i) => n - o[i]), c = Math.cos(a), s = Math.sin(a), x = [k[1] * v[2] - k[2] * v[1], k[2] * v[0] - k[0] * v[2], k[0] * v[1] - k[1] * v[0]], d = v.reduce((t, n, i) => t + n * k[i], 0);
    return v.map((n, i) => o[i] + n * c + x[i] * s + k[i] * d * (1 - c));
  };
  let tight = [];
  for (const radius of [.012, .03]) {
    const grip = gripFit(fit, radius);
    const fromHandle = p => { const d = p.map((n, i) => n - grip.point[i]), t = d.reduce((s, n, i) => s + n * grip.out[i], 0); return Math.hypot(...d.map((n, i) => n - grip.out[i] * t)); };
    for (const finger of fit.fingers.filter(f => !f.thumb)) {
      let nearest = Infinity, bent = 0;
      const ends = finger.bones.flatMap(b => [0, .25, .5, .75, 1].map(t => [b, b.head.map((v, i) => v + (b.tail[i] - v) * t)]));
      for (const [bone, at] of ends) {
        let p = at;
        for (const b of finger.bones.slice(0, finger.bones.indexOf(bone) + 1).reverse()) p = turn(p, b.head, grip.out, grip.turns.find(t => t.bone === b).angle);
        nearest = Math.min(nearest, fromHandle(p));
      }
      bent = finger.bones.reduce((s, b) => s + Math.abs(grip.turns.find(t => t.bone === b).angle), 0);
      assert.ok(nearest >= radius * .98, `${finger.bones[0].name} stays out of the handle: ${nearest}`);
      assert.ok(nearest <= radius + finger.radius * 1.5, `${finger.bones[0].name} touches it: ${nearest}`);
      if (finger.bones[0].name.startsWith('Middle')) tight.push(bent);
    }
  }
  assert.ok(tight[0] > 1.5 && tight[0] > tight[1], `a thin handle takes a tighter fist: ${tight}`);
  // Read from a plain cylinder, whose points are only at its ends.
  near(handleRadius([evaluateModel(model).find(e => e.part.name === 'Sword hilt').mesh], [.2, 1.05, 0], [0, -1, 0], .08), RADIUS, RADIUS * .02);
});

test('in a hand a prop sits in the palm and slides within its own ends; hands without fingers hold it as before', () => {
  const model = hero(), evaluated = evaluateModel(model), places = m => { const e = evaluateModel(m); return attachmentPlaces(attachmentsOf(m, e), bodyOf(m), e)[0].places; };
  const right = places(model).find(p => p.label === 'Right hand'), hand = model.bones.find(b => b.name === 'Hand.R');
  assert.ok(right.pivot[0] - hand.tail[0] > RADIUS, 'inside the fist, on the palm’s side');
  assert.equal(right.grip.turns.length, 15);
  near(right.grip.slide[1], .15, 1e-6, 'to the end of the hilt behind the hand'); near(right.grip.slide[0], -.08 * 3, 1e-9);
  assert.equal(places(model)[0].grip, undefined, 'on the hip there is no grip');
  const plain = hero({fingers: false}), held = places(plain).find(p => p.label === 'Right hand'), bare = plain.bones.find(b => b.name === 'Hand.R');
  held.pivot.forEach((v, k) => near(v, (bare.head[k] + bare.tail[k]) / 2, 1e-9));
  assert.deepEqual(held.grip.turns, []);
  assert.ok(evaluated.length);
});

test('the grip’s joints: the stage shows one handle for a held prop and none for the rest', () => {
  const {figure, hiddenChoices} = modelToFigure(hero()), object = {len_flag: 1, lengths: figure.segments.map(s => hiddenChoices.has(s.segment_id) ? 0 : s.length), angles: figure.segments.map(s => s.angle_rad)};
  const grips = () => figure.segments.flatMap((s, i) => s._stykGrip && gripHandleShown(figure, object, i) ? [s._stykGrip] : []);
  assert.deepEqual(grips(), []);
  assert.deepEqual(heldProps({figure, object}), []);
  const right = figure.segments.findIndex(s => s._stykPoseChoice?.group === 'Sword' && s._stykPoseChoice.label === 'Right hand');
  object.lengths[right] = figure.segments[right].length;
  assert.deepEqual(grips().map(g => g.part), ['hold']);
  assert.equal(gripHandleShown(figure, object, right), false, 'the prop’s own bone gives way to it');
  const [held] = heldProps({figure, object});
  assert.deepEqual([held.group, held.label, held.close, held.slide.value, held.palm.value], ['Sword', 'Right hand', 0, 0, 0]);
  near(held.palm.min, -.5, 1e-9); near(held.palm.max, 1, 1e-9);
});

test('on the stage: a hand closes on the sword it takes, the grip slides and turns, and the hand opens when it gives it', {skip: !engineBuilt}, async () => {
  const {ownedEditorFor} = await import('./support/owned-editor.mjs');
  const {modelDocument} = await import('../src/modeler/export-figure.mjs');
  const {choosePropPlace} = await import('../src/prop-let-go.mjs');
  const e = ownedEditorFor({demo: false, layerTimeline: true, propertyChannels: true});
  e.importFigure(modelDocument(hero()).document, {position: {x: 200, y: 200}});
  const uid = e.selectedUid, index = name => e.figure.segments.findIndex(s => s.name === name);
  const place = (group, label) => e.figure.segments.findIndex(s => s._stykPoseChoice?.group === group && s._stykPoseChoice.label === label), id = i => String(e.figure.segments[i].segment_id);
  const pose = name => { const p = e.getSpatialPose(index(name)); return [p.bend, p.turn, p.pitch]; }, bent = name => Math.hypot(...pose(name));
  const shape = i => e.geometry.objects.get(e.selectedSlot).segments[i], at = i => [shape(i).start.x, shape(i).start.y];
  // The arm posed any way: the fingers' own poses do not depend on it.
  e.select(uid, index('UpperArm.R')); e.setSpatialPose({bend: .7, turn: .3, pitch: -.4}); e.select(uid, index('Hand.R')); e.setSpatialPose({bend: -.3, turn: .5, pitch: .2});
  for (const tick of [4, 8, 12]) e.sheetInsertKey(['layer-1'], tick);
  e.seek(4); e.select(uid, -1);
  const right = place('Sword', 'Right hand'), left = place('Sword', 'Left hand'), club = place('Club', 'Right hand');
  assert.equal(await choosePropPlace(e, 'Sword', id(right)), true);
  e.seek(4); e.select(uid, -1);
  near(heldProps(e)[0].close, 1, 1e-6); assert.ok(bent('Middle1.R') > .2); near(bent('Middle1.L'), 0, 1e-9, 'the other hand is as it was');
  const closed = pose('Index2.R');
  for (const tick of [8, 12]) { e.seek(tick); e.select(uid, -1); near(heldProps(e)[0].close, 1, 1e-6, `at ${tick}`); }
  e.seek(0); e.select(uid, -1); near(bent('Middle1.R'), 0, 1e-9, 'open before it');
  e.seek(4); e.select(uid, -1);
  // Along the handle: the sword moves the way it points, whichever way it has been turned.
  const hold = heldProps(e)[0].hold, width = e.figure.segments[hold]._stykGrip.width;
  const slid = () => { const from = at(right), way = [shape(right).end.x - shape(right).start.x, shape(right).end.y - shape(right).start.y]; assert.equal(setHeldProp(e, Number(id(right)), 'slide', .5), true);
    const to = at(right), d = to.map((v, i) => v - from[i]), l = Math.hypot(...way) * Math.hypot(...d); return l < 1e-6 ? 1 : (d[0] * way[0] + d[1] * way[1]) / l; };
  near(slid(), 1, 1e-6); near(heldProps(e)[0].slide.value, .5, 1e-9); e.undo(); near(heldProps(e)[0].slide.value, 0, 1e-9, 'one undo step');
  e.select(uid, hold); e.setSpatialPose({bend: .8, turn: .2, pitch: .1}); near(slid(), 1, 1e-6);
  assert.equal(setHeldProp(e, Number(id(right)), 'slide', 99), true); near(heldProps(e)[0].slide.value * width, e.figure.segments.find(s => s._stykGrip?.part === 'slide' && s._stykGrip.place === e.figure.segments[right]._stykAttachment.place && s._stykGrip.prop === e.figure.segments[right]._stykAttachment.prop)._stykRig.spatial.motion.max, 1e-6, 'held to its end');
  assert.equal(setHeldProp(e, Number(id(right)), 'slide', 99), false, 'nothing to change');
  // The fingers, part closed: read back as set, along the same way.
  assert.equal(setHeldProp(e, Number(id(right)), 'close', .4), true); near(heldProps(e)[0].close, .4, 1e-6);
  assert.equal(setHeldProp(e, Number(id(right)), 'close', 1), true); pose('Index2.R').forEach((v, k) => near(v, closed[k], 1e-6));
  // To the other hand: this one opens and that one closes.
  assert.equal(await choosePropPlace(e, 'Sword', id(left)), true); e.seek(4); e.select(uid, -1);
  near(bent('Middle1.R'), 0, 1e-6, 'opened'); assert.ok(bent('Middle1.L') > .2);
  // A finger posed by hand stays: the hand closes on nothing.
  e.select(uid, index('Index1.R')); e.setSpatialPose({bend: .33}); e.select(uid, -1);
  assert.equal(await choosePropPlace(e, 'Club', id(club)), true); e.seek(4); e.select(uid, -1);
  near(bent('Middle1.R'), 0, 1e-6); near(pose('Index1.R')[0], .33, 1e-6);
  // Still, Close fingers closes it, thicker than on the sword; a hand that holds another prop does not open.
  assert.equal(setHeldProp(e, Number(id(club)), 'close', 1), true);
  assert.equal(handsFor(e, 'Club', 0).length, 1); assert.ok(heldProps(e).length === 2);
  assert.throws(() => e.setGrip({joints: [[999999, 0, 0, 0]]}));
  // Reflected, it is held the same.
  const before = heldProps(e).map(h => h.close); e.mirrorFigure('horizontal'); e.select(uid, -1); heldProps(e).forEach((h, i) => near(h.close, before[i], 1e-6));
});
