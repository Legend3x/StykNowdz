import test from 'node:test';
import assert from 'node:assert/strict';
import {groupOf, ownMove, ownPoint, shownPoint, shownScale, trailProjection} from '../src/stage-as-shot.mjs';

const near = (a, b, message) => assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 1e-6, `${message}: ${JSON.stringify(a)} is ${JSON.stringify(b)}`);
/** A figure shown moved and half as big again, and one on a plane seen at an angle. */
const moved = {obj: {unique_id: 1}, root: {x: 170, y: 120}, placed: {at: [1.5, 0, 20, 0, 1.5, -30, 0, 0, 1], ground: [1.5, 0, 20, 0, 1.5, -30, 0, 0, 1]}};
const plane = [.7, 0, 90, .1, 1, 0, -.0005, 0, 1.1], turned = {obj: {unique_id: 2}, placed: {at: plane, ground: plane}};
turned.root = shownPoint(turned, {x: 300, y: 200});
/** A plane seen exactly along itself: every point of it shows on one line. */
const edge = {obj: {unique_id: 3}, root: {x: 0, y: 0}, placed: {at: [2, 0, 0, 0, 2, 0, 0, 0, 1], ground: [1e-6, 0, 0, 0, 1, 0, 0, 0, 1]}};

test('a point of a figure and where the camera shows it are each found from the other', () => {
  for (const group of [moved, turned, edge]) for (const p of [{x: 0, y: 0}, {x: 340, y: -80}]) near(ownPoint(group, shownPoint(group, p)), p, 'its own point');
  const p = {x: 12, y: 8};
  for (const still of [null, undefined, {root: p}]) { assert.equal(ownPoint(still, p), p); assert.equal(shownPoint(still, p), p); assert.equal(shownScale(still), 1); }
  // Past the horizon of a plane there is no point of it.
  assert.equal(ownPoint({placed: {at: plane}}, {x: -1e6, y: 0}, null), null);
});

test('a figure moved with the pointer stays under it as the camera sees it', () => {
  for (const group of [moved, turned]) {
    const from = group.root, to = {x: from.x + 60, y: from.y - 25}, own = ownPoint(group, from), by = ownMove(group, from, to);
    near(shownPoint(group, {x: own.x + by.x, y: own.y + by.y}), to, 'where it was taken');
  }
  // Over a plane seen edge-on a step to the side would be endless: it goes as far as it shows to.
  near(ownMove(edge, {x: 0, y: 0}, {x: 10, y: 4}), {x: 5, y: 2}, 'a step over a plane seen edge-on');
  near(ownMove(null, {x: 1, y: 1}, {x: 4, y: 5}), {x: 3, y: 4}, 'a figure shown where it stands');
});

test('a trail shows where its figure does, the camera’s where the camera goes', () => {
  const geometry = {objects: new Map([[0, moved], [1, turned], [2, null]])}, project = p => ({x: p.x * 2 + 5, y: p.y * 2 - 7});
  assert.equal(groupOf(geometry, 2), turned);
  assert.equal(groupOf(geometry, 9), null);
  const at = (m, p) => ({x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5]});
  const p = {x: 40, y: 60};
  near(at(trailProjection({geometry}, {kind: 'node', uid: 1}, project), p), project(shownPoint(moved, p)), 'a trail point');
  near(at(trailProjection({geometry}, {kind: 'node', uid: 2}, project), {x: 300, y: 200}), project(turned.root), 'the trail of a turned plane, at its figure');
  near(at(trailProjection({geometry}, {kind: 'camera'}, project), p), project(p), 'the camera’s trail');
});
