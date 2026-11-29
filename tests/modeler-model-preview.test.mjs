// Paint texture's Model preview (src/modeler/model-preview.mjs): what it draws and where it looks.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readModel} from '../src/modeler/model.mjs';
import {previewItems, previewCamera} from '../src/modeler/model-preview.mjs';

const juniper = async () => readModel((await import('../src/modeler/examples/juniper.mjs')).default);

test('The preview draws the parts as 3D Nowdz shows them, Mirror parts whole and hidden parts left out', async () => {
  const model = await juniper(), items = previewItems(model);
  const arm = model.parts.find(p => p.name === 'Arm'), item = items.find(i => i.partId === arm.id);
  assert.ok(item, 'a Mirror part is drawn');
  // Both halves, finished (Smooth too): points on both sides of the middle, more faces than the part's own.
  assert.ok(item.mesh.verts.some(p => p[0] > .05) && item.mesh.verts.some(p => p[0] < -.05), 'with both of its halves');
  assert.ok(item.mesh.faces.length > arm.mesh.faces.length * 2);
  const hidden = model.parts.find(p => p.name === 'Torso'); hidden.visible = false;
  assert.ok(!previewItems(model).some(i => i.partId === hidden.id), 'a hidden part is not');
});

test('The preview looks at the front of the parts wearing the texture, fitting them', async () => {
  const model = await juniper(), head = model.parts.find(p => p.name === 'Head');
  for (const f of head.mesh.faces) f.t = 7;
  const items = previewItems(model), camera = previewCamera(model, items, 7), headItem = items.find(i => i.partId === head.id);
  const ys = headItem.mesh.verts.map(p => p[1]), xs = headItem.mesh.verts.map(p => p[0]);
  assert.equal(camera.yaw, 0, 'from the front'); assert.equal(camera.pitch, 0);
  assert.ok(Math.abs(camera.target[1] - (Math.min(...ys) + Math.max(...ys)) / 2) < 1e-9, 'level with the head');
  assert.ok(Math.abs(camera.target[0] - (Math.min(...xs) + Math.max(...xs)) / 2) < 1e-9);
  const size = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)), seen = 2 * (camera.dist - .5 * size) * Math.tan(camera.fov / 2);
  assert.ok(seen > size && seen < size * 2.5, `the head fills most of the view (${(size / seen * 100).toFixed(0)}%)`);
  // No part wears it: the whole model.
  const whole = previewCamera(model, items, 99);
  assert.ok(whole.dist > camera.dist * 2, 'the whole model is further away');
});
