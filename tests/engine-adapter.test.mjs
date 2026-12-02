import assert from 'node:assert/strict';
import test from 'node:test';
import {askAdapterEarly, withoutWebGpu} from '../src/engine/engine-adapter.mjs';
import {graphicsFallback} from '../src/graphics-fallback.mjs';

/** A stand-in for `navigator.gpu`: its method lives on the prototype, as the browser's does; `answer` is what a request resolves to. */
function standInGpu(answer) {
  const asked = [];
  class GPU { requestAdapter(options) { asked.push(options); return Promise.resolve(typeof answer === 'function' ? answer() : answer); } }
  return {gpu: new GPU(), asked};
}

test('the adapter asked for at the page\'s start answers the stage\'s first request, and only that one', async () => {
  const adapter = {info: {vendor: 'nvidia', architecture: 'lovelace', device: '', description: 'card'}};
  const {gpu, asked} = standInGpu(() => ({...adapter}));
  const described = askAdapterEarly(gpu);
  assert.equal(asked.length, 1, 'asked at once');
  assert.deepEqual(await described, {vendor: 'nvidia', architecture: 'lovelace', device: '', description: 'card'});
  // The engine's request (wgpu): the early answer, without asking the browser again.
  const first = await gpu.requestAdapter({powerPreference: 'high-performance'});
  assert.equal(first.info.description, 'card');
  assert.equal(asked.length, 1);
  // The browser's own method answers from then on (a stage after a lost device gets a new adapter).
  assert.equal(Object.hasOwn(gpu, 'requestAdapter'), false);
  const second = await gpu.requestAdapter({powerPreference: 'high-performance'});
  assert.notEqual(second, first);
  assert.equal(asked.length, 2);
});

test('a first request with other options is the browser\'s own', async () => {
  const {gpu, asked} = standInGpu(() => ({info: {}}));
  askAdapterEarly(gpu);
  await gpu.requestAdapter({powerPreference: 'low-power'});
  assert.equal(asked.length, 2);
  assert.deepEqual(asked[1], {powerPreference: 'low-power'});
});

test('no adapter, a refused request and no WebGPU at all are told apart from an adapter', async () => {
  assert.equal(askAdapterEarly(undefined), null);
  assert.equal(askAdapterEarly({}), null);
  const none = standInGpu(null);
  assert.equal(await askAdapterEarly(none.gpu), null);
  assert.equal(await none.gpu.requestAdapter({powerPreference: 'high-performance'}), null);
  // A browser that throws or rejects gives no adapter: the engine draws with WebGL2.
  const throwing = {requestAdapter() { throw new Error('blocked'); }};
  assert.equal(await askAdapterEarly(throwing), null);
  const rejecting = {requestAdapter: () => Promise.reject(new Error('lost'))};
  assert.equal(await askAdapterEarly(rejecting), null);
  assert.equal(await rejecting.requestAdapter({powerPreference: 'high-performance'}), null);
  // The method the object had of its own is put back.
  assert.equal(typeof rejecting.requestAdapter, 'function');
  await assert.rejects(rejecting.requestAdapter({powerPreference: 'high-performance'}), /lost/);
});

test('a stage started without WebGPU is told there is no adapter, and the browser answers again afterwards', async () => {
  const {gpu, asked} = standInGpu({info: {description: 'card'}});
  const seen = await withoutWebGpu(async () => [await gpu.requestAdapter({powerPreference: 'high-performance'}), await gpu.requestAdapter()], gpu);
  assert.deepEqual(seen, [null, null], 'the engine falls back to WebGL2 on no adapter');
  assert.equal(asked.length, 0, 'the browser was never asked');
  assert.equal(Object.hasOwn(gpu, 'requestAdapter'), false);
  assert.equal((await gpu.requestAdapter()).info.description, 'card');
  // A start that fails still gives the browser its method back.
  await assert.rejects(withoutWebGpu(async () => { throw new Error('no canvas'); }, gpu), /no canvas/);
  assert.equal(Object.hasOwn(gpu, 'requestAdapter'), false);
  assert.equal(await withoutWebGpu(async () => 'started', undefined), 'started', 'a page without WebGPU just starts');
});

test('the canvas switches to WebGL2 when the WebGPU device is lost again soon after reconnecting, or a reconnect fails', () => {
  let clock = 0;
  const fallback = graphicsFallback({within: 60_000, now: () => clock});
  // One loss: reconnect on WebGPU (a driver reset now and then is not a reason to give it up).
  assert.equal(fallback.lost(), false); assert.equal(fallback.webgl2, false);
  clock += 120_000;
  assert.equal(fallback.lost(), false, 'a loss long after the last one is another one-off');
  clock += 5_000;
  assert.equal(fallback.lost(), true, 'lost again within a minute: switch'); assert.equal(fallback.webgl2, true);
  assert.equal(fallback.takeNotice(), true); assert.equal(fallback.takeNotice(), false, 'told once');
  assert.equal(fallback.lost(), false, 'already switched');
  const failing = graphicsFallback({now: () => 0});
  assert.equal(failing.failed(), true); assert.equal(failing.webgl2, true); assert.equal(failing.failed(), false);
});
