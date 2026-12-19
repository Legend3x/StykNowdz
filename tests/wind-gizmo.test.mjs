import test from 'node:test';
import assert from 'node:assert/strict';
import {WindGizmo, windAt, windCentre, windLabel, windTip} from '../src/wind-gizmo.mjs';

/** A canvas stand-in: its listeners, a size, and the drawing calls it receives. */
function fakeCanvas(width = 800, height = 600) {
  const listeners = {}, calls = [];
  const context = new Proxy({calls}, {
    get(target, key) {
      if (key in target) return target[key];
      if (key === 'measureText') return text => ({width: text.length * 6});
      return (...args) => calls.push([key, ...args]);
    },
    set(target, key, value) { target[key] = value; return true; },
  });
  return {
    clientWidth: width, clientHeight: height, style: {}, context,
    addEventListener(type, fn) { (listeners[type] ??= []).push(fn); },
    getBoundingClientRect: () => ({left: 0, top: 0}),
    setPointerCapture() {},
    fire(type, event) {
      const full = {button: 0, pointerId: 1, stopped: false, preventDefault() {}, stopImmediatePropagation() { this.stopped = true; }, ...event};
      for (const fn of listeners[type] ?? []) fn(full);
      return full;
    },
  };
}

function setup({wind = null, selected = null, playing = false} = {}) {
  const canvas = fakeCanvas(), edits = [];
  const editor = {report: {_stykWind: wind}, selectedUid: selected, updateProject(patch, options) { edits.push([patch, options]); this.report._stykWind = patch._stykWind; }};
  const gizmo = new WindGizmo({canvas, editor, getOptions: () => ({playing}), onChange() {}, onError(error) { throw error; }});
  return {canvas, editor, edits, gizmo};
}

test('the arrow points the way the wind blows and grows with its strength', () => {
  const centre = {x: 100, y: 100};
  const calm = windTip(centre, {strength: 0, angle: 0}), right = windTip(centre, {strength: 10, angle: 0}), down = windTip(centre, {strength: 10, angle: 90});
  assert.equal(calm.y, 100); assert.ok(calm.x > 100);
  assert.ok(right.x > calm.x, 'stronger wind, longer arrow');
  assert.ok(Math.abs(down.x - 100) < 1e-9 && down.y > 100, '90° blows down the stage');
});

test('a dragged tip gives back the wind it shows, within the allowed range', () => {
  const centre = {x: 0, y: 0};
  for (const wind of [{strength: 12, angle: 0}, {strength: 30, angle: -90}, {strength: 5, angle: 135}]) {
    const back = windAt(centre, windTip(centre, wind), 0);
    assert.deepEqual(back, {...wind, gust: 0});
  }
  assert.equal(windAt(centre, {x: 5000, y: 0}).strength, 60, 'no stronger than the inspector allows');
  assert.equal(windAt(centre, {x: 2, y: 0}).strength, 0, 'drawn back into the fan, the wind stops');
  const full = windTip({x: 0, y: 0}, {strength: 60, angle: 45});
  assert.ok(Math.hypot(full.x, full.y) <= 60, 'even a full wind keeps its arrow in the corner');
  assert.equal(windAt(centre, {x: 100, y: 0}, 40).gust, 40, 'dragging keeps the gusts');
});

test('the fan sits in the stage corner and says what it does', () => {
  assert.deepEqual(windCentre({clientWidth: 800, clientHeight: 600}), {x: 716, y: 504});
  assert.equal(windLabel({strength: 12, angle: -90, gust: 0}), 'Wind · 12 · -90°');
  assert.equal(windLabel({strength: 12, angle: 45, gust: 30}), 'Wind · 12 · 45° · gusts 30%');
  assert.equal(windLabel({strength: 1, angle: 200}), 'Wind · 1 · -160°', 'directions read from −180 to 180');
});

test('dragging the tip sets the scene wind in one undo step', () => {
  const {canvas, edits, gizmo} = setup({wind: {strength: 0, angle: 0, gust: 25}});
  const centre = windCentre(canvas), tip = windTip(centre, {strength: 0, angle: 0});
  const down = canvas.fire('pointerdown', {clientX: tip.x, clientY: tip.y});
  assert.ok(down.stopped, 'the stage does not also start a selection');
  assert.ok(gizmo.active);
  const to = windTip(centre, {strength: 20, angle: -90});
  canvas.fire('pointermove', {clientX: to.x + 40, clientY: to.y});
  canvas.fire('pointermove', {clientX: to.x, clientY: to.y});
  assert.equal(edits.length, 0, 'nothing is written while dragging');
  canvas.fire('pointerup', {clientX: to.x, clientY: to.y});
  assert.equal(edits.length, 1);
  assert.deepEqual(edits[0], [{_stykWind: {strength: 20, angle: -90, gust: 25}}, {label: 'Wind'}]);
  assert.equal(gizmo.active, false);
});

test('away from the fan, with a figure selected, or while playing, the stage keeps its pointer', () => {
  const far = setup();
  assert.equal(far.canvas.fire('pointerdown', {clientX: 10, clientY: 10}).stopped, false);
  const chosen = setup({wind: {strength: 10, angle: 0}, selected: 4});
  const centre = windCentre(chosen.canvas);
  assert.equal(chosen.canvas.fire('pointerdown', {clientX: centre.x, clientY: centre.y}).stopped, false);
  const playing = setup({wind: {strength: 10, angle: 0}, playing: true});
  assert.equal(playing.canvas.fire('pointerdown', {clientX: centre.x, clientY: centre.y}).stopped, false);
});

test('Escape-like cancel drops the drag without writing', () => {
  const {canvas, edits, gizmo} = setup();
  const centre = windCentre(canvas);
  canvas.fire('pointerdown', {clientX: centre.x, clientY: centre.y});
  canvas.fire('pointermove', {clientX: centre.x + 80, clientY: centre.y});
  gizmo.cancel();
  canvas.fire('pointerup', {clientX: centre.x + 80, clientY: centre.y});
  assert.equal(edits.length, 0);
});

test('a wind from a spot has its fan there: dragging the fan moves the spot, dragging its dot aims the wind', () => {
  const canvas = fakeCanvas(), edits = [];
  const editor = {report: {_stykWind: {strength: 10, angle: 0, gust: 0, x: 200, y: 150, reach: 300}}, selectedUid: null,
    updateProject(patch, options) { edits.push([patch, options]); this.report._stykWind = patch._stykWind; }};
  // An editor view at twice the size, moved 10 px right: a stage point is drawn at (2x + 10, 2y).
  const view = {x: 10, y: 0, scale: 2}, gizmo = new WindGizmo({canvas, editor, getOptions: () => ({report: {canvas_width: 640, canvas_height: 480}, frame: {}, view, cameraEnabled: false}), onChange() {}, onError(error) { throw error; }});
  const centre = gizmo.centre();
  assert.deepEqual([Math.round(centre.x), Math.round(centre.y)], [410, 300], 'at its spot, where the view draws it');
  // Grab the fan a little off its middle and move it 40 screen pixels right: the spot goes 20 stage pixels.
  canvas.fire('pointerdown', {clientX: centre.x + 3, clientY: centre.y});
  canvas.fire('pointermove', {clientX: centre.x + 43, clientY: centre.y});
  canvas.fire('pointerup', {clientX: centre.x + 43, clientY: centre.y});
  assert.deepEqual(edits.at(-1)[0]._stykWind, {strength: 10, angle: 0, gust: 0, x: 220, y: 150, reach: 300});
  // Its dot aims it from where the fan now is.
  const moved = gizmo.centre(), tip = windTip(moved, editor.report._stykWind), to = windTip(moved, {strength: 30, angle: 90});
  canvas.fire('pointerdown', {clientX: tip.x, clientY: tip.y});
  canvas.fire('pointermove', {clientX: to.x, clientY: to.y});
  canvas.fire('pointerup', {clientX: to.x, clientY: to.y});
  assert.deepEqual(edits.at(-1)[0]._stykWind, {strength: 30, angle: 90, gust: 0, x: 220, y: 150, reach: 300});
  assert.equal(edits.length, 2, 'one undo step each');
});

test('the fan draws while editing, stays hidden while playing, and only shows faintly over a selection when there is wind', () => {
  const count = ({canvas, gizmo}) => { canvas.context.calls.length = 0; gizmo.draw(canvas.context); return canvas.context.calls.length; };
  assert.ok(count(setup()) > 0, 'nothing selected: the fan is there to drag');
  assert.equal(count(setup({playing: true, wind: {strength: 10, angle: 0}})), 0);
  assert.equal(count(setup({selected: 3})), 0, 'a selection with no wind: no fan');
  const blowing = setup({selected: 3, wind: {strength: 10, angle: 0}});
  assert.ok(count(blowing) > 0);
  assert.ok(!blowing.canvas.context.calls.some(([name, ...args]) => name === 'arc' && args[2] === 6), 'no drag dot over a selection');
});
