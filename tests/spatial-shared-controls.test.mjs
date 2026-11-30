// Make 3D (docs/PSEUDO-3D-PLAN.md, 1.1): child bones may share one turn/tilt control pair. Whole-figure turns and 2D posing
// work the same as with a pair per bone; 3D posing of one bone would write the shared pair and move its sharers, so the
// engine refuses it until the joint is made free (styk-edit/src/spatial.rs `keeps_shared_controls`).
import test from 'node:test';
import assert from 'node:assert/strict';
import {construction} from '../src/rig-examples-3d.mjs';
import {createObject, createFrame, emptyDocument} from '../src/demo.mjs';
import {ownedEditorFor} from './support/owned-editor.mjs';

// Chain: root bone (own turn/tilt) -> A -> B -> C. shared=true: A, B and C use one rest pair.
function chain(shared, {turn = 0, tilt = 0} = {}) {
  const q = construction(); q.add(0, 0, 0, 'Figure rotation');
  const rootTurn = q.add(0, 0, 0, 'Root turn'), rootTilt = q.add(0, 0, 0, 'Root tilt');
  const restTurn = shared ? q.add(0, 0, 0, 'Rest turn') : 0, restTilt = shared ? q.add(0, 0, 0, 'Rest tilt') : 0;
  const bone = (parent, origin, tip, name, own) => {
    let t = restTurn, p = restTilt;
    if (own) [t, p] = own; else if (!shared) { t = q.add(0, 0, 0, name + ' turn'); p = q.add(0, 0, 0, name + ' tilt'); }
    const v = tip.map((n, i) => n - origin[i]);
    return q.add(parent, Math.hypot(...v), Math.atan2(v[1], v[0]), name, {width: 4, rig: {spatial: {parent, origin, tip, turn: t, pitch: p}}});
  };
  const root = bone(0, [0, 0, 0], [0, -60, 0], 'Spine', [rootTurn, rootTilt]);
  const a = bone(root, [0, -60, 0], [40, -40, 30], 'A');
  const b = bone(a, [40, -40, 30], [80, -10, -20], 'B');
  const c = bone(b, [80, -10, -20], [100, 30, 10], 'C');
  const figure = {figure_type_id: 1, segments: q.segments, polyfills: [], image_assets: [], text_assets: []};
  const object = createObject(figure, 1, 300, 300);
  object.angles[rootTurn - 1] += turn; object.angles[rootTilt - 1] += tilt;
  const e = ownedEditorFor({demo: false}, {...emptyDocument(), figure_types: [figure], keyframes: [createFrame([object])]});
  return {e, ids: {root, a, b, c}};
}
const byName = ({e, ids}, names = ['root', 'a', 'b', 'c']) => {
  const g = e.geometry.objects.get(0);
  return Object.fromEntries(names.map(k => { const p = g.joints.get(ids[k]); return [k, [+p.x.toFixed(3), +p.y.toFixed(3)]]; }));
};

test('rest pose: shared and per-bone controls agree', () => {
  assert.deepEqual(byName(chain(true)), byName(chain(false)));
});

test('whole-figure turn/tilt via root controls: shared and per-bone agree', () => {
  for (const [turn, tilt] of [[Math.PI / 2, 0], [Math.PI, 0], [0.7, 0.4], [-1.2, 0.9]])
    assert.deepEqual(byName(chain(true, {turn, tilt})), byName(chain(false, {turn, tilt})), `turn ${turn} tilt ${tilt}`);
});

test('ordinary 2D drag (bend) of a child: shared and per-bone agree', () => {
  const res = [chain(true), chain(false)].map(r => { r.e.select(1, r.ids.b - 1); r.e.rotateJoint(0.6); return byName(r, ['a', 'b', 'c']); });
  assert.deepEqual(res[0], res[1]);
});

test('3D posing one child that shares controls is refused; per-bone controls pose it alone', () => {
  const [shared, own] = [chain(true), chain(false)];
  for (const r of [shared, own]) r.e.select(1, r.ids.b - 1);
  assert.throws(() => shared.e.setSpatialPose({turn: shared.e.getSpatialPose().turn + 0.8}), /makeThisAFree3DJointFirst|Make free 3D joint/);
  const before = byName(own, ['a']).a;
  own.e.setSpatialPose({turn: own.e.getSpatialPose().turn + 0.8});
  assert.deepEqual(byName(own, ['a']).a, before);
});
