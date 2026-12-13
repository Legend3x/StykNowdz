// The pictures 3D Nowdz's undo history refers to (src/modeler/history-images.mjs): a key names one picture for good,
// so undo and saved progress always give a texture back its own picture.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createImagePool} from '../src/modeler/history-images.mjs';

test('forgetting pictures never gives a new picture the key of one still kept', () => {
  const pool = createImagePool(), pictures = Array.from({length: 12}, (_, i) => `data:image/png;base64,TEXTURE${i}`);
  const keys = pictures.map(pool.key);
  // Undo still holds textures 3, 6, 9 and 10; the rest are forgotten.
  pool.prune(new Set([keys[3], keys[6], keys[9], keys[10]]));
  // Painting goes on: new pictures come in.
  const more = Array.from({length: 8}, (_, i) => pool.key(`data:image/png;base64,NEW${i}`));
  for (const k of more) assert.ok(![keys[3], keys[6], keys[9], keys[10]].includes(k), `${k} is a new key`);
  for (const i of [3, 6, 9, 10]) assert.equal(pool.get(keys[i]), pictures[i], `texture ${i} keeps its own picture`);
  assert.equal(new Set(more).size, more.length);
});

test('a key keeps naming its picture through many rounds of painting, autosaving and forgetting', () => {
  const pool = createImagePool(), held = new Map();
  for (let stroke = 0; stroke < 400; stroke++) {
    const src = `data:image/png;base64,STROKE${stroke}`, key = pool.key(src);
    held.set(key, src);
    // Autosave notes the last step too: text that is no picture.
    pool.key(`{"textures":[[1,{"src":"${key}"}]],"step":${stroke}}`);
    // Undo keeps the last 120 strokes.
    if (held.size > 120) held.delete(held.keys().next().value);
    if (stroke % 32 === 31) pool.prune(new Set(held.keys()));
  }
  for (const [key, src] of held) assert.equal(pool.get(key), src, `${key} still names its picture`);
});

test('a saved history comes back under its own keys, and new keys go past them', () => {
  const first = createImagePool(), a = first.key('data:image/png;base64,A'), b = first.key('data:image/png;base64,B');
  first.prune(new Set([b]));
  const again = createImagePool();
  again.load(first.entries());
  const c = again.key('data:image/png;base64,C');
  assert.notEqual(c, b); assert.notEqual(c, a);
  assert.equal(again.get(b), 'data:image/png;base64,B');
  assert.equal(again.key('data:image/png;base64,B'), b, 'a picture already kept keeps its key');
});
