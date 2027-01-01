// The motion paths of 3D figures (StykNowdz, docs/MOTION-PATHS.md) in the app: with the camera turned, a 3D model's path goes through its joint
// and is dragged on the stage; in Layout view the same paths show in the scene and are dragged, reshaped and gone to there.
import {chromium} from './support/playwright.mjs';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';

const out = 'artifacts/motion-path-3d';
await mkdir(out, {recursive: true});
const browser = await chromium.launch({channel: 'chrome', headless: true});
const page = await browser.newPage({viewport: {width: 1440, height: 900}});
const errors = [], check = (name, value) => { assert.ok(value, name); console.log('PASS', name); };
page.on('pageerror', error => errors.push(error.stack || error.message));
page.on('console', message => { if (/could not/.test(message.text())) errors.push(message.text()); });
const settle = (ms = 250) => page.evaluate(ms => new Promise(resolve => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(resolve)), ms)), ms);
const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/** Where the path's points are on the page, by tick, on the stage or in Layout view: read as the app reads them. With `bone`, in Layout view, the
 * path of that bone's start. */
const places = (layout, bone = null) => page.evaluate(async ([layout, bone]) => {
  const [{MotionTrails, motionPathTargets, projectMotionPath}, {stagePath, spatialPath, parallaxOf}, {layoutEye, pathScene}, {cameraFrame}, {layoutTarget}] = await Promise.all(
    ['motion-path', 'motion-path-view', 'motion-path-space', 'modeler/viewport', 'layout/layout-trails'].map(name => import(`/src/${name}.mjs`)));
  const e = styk.editor, trails = new MotionTrails(e, {budgetMs: Infinity}), [aim] = motionPathTargets(e), target = layout ? layoutTarget(bone === null ? aim : {...aim, joint: bone, handleId: e.figure.segments[bone].segment_id}, e.figure.segments) : aim, [entry] = trails.read([target]);
  let project, box;
  if (layout) {
    const canvas = document.querySelector('.layout-canvas'), {view} = styk.layout.session, {cam} = styk.layout.session.scene(), w = canvas.clientWidth, h = canvas.clientHeight;
    box = canvas.getBoundingClientRect();
    project = spatialPath(e, target.uid, {scene: pathScene(cam, [e.report.canvas_width, e.report.canvas_height]), eye: layoutEye(view, cameraFrame(view, w, h), w, h), stamp: []});
  } else {
    const {x, y, scale} = styk.state.view;
    box = document.querySelector('#viewport').getBoundingClientRect();
    project = stagePath(e, trails, {target, entry}, p => ({x: x + p.x * scale, y: y + p.y * scale}));
  }
  const {samples, xs, ys} = projectMotionPath(entry, project, {tick: e.tick});
  return samples.map((sample, i) => ({tick: sample.tick, key: sample.key, x: box.left + xs[i], y: box.top + ys[i]}));
}, [layout, bone]);
const at = (path, tick) => path.find(point => point.tick === tick);
const state = () => page.evaluate(() => ({tick: styk.editor.tick, undo: styk.editor._undo.length, keys: styk.editor.report._styk.layerSheet.tracks[styk.editor.layerForUid(1)].keys.map(key => key.tick)}));
const drag = async (from, to, button = 'left') => { await page.mouse.move(from.x, from.y); await settle(60); await page.mouse.down({button}); await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, {steps: 4}); await page.mouse.move(to.x, to.y, {steps: 4}); await settle(); };

try {
  await page.goto(process.env.STYK_URL || 'http://127.0.0.1:47831');
  await page.waitForFunction(() => window.styk?.ready, null, {timeout: 120000});
  const arm = await page.evaluate(async () => {
    const [{emptyModel, addPart}, {baseCharacter}, {baseCharacterSkeleton}, {modelDocument}] = await Promise.all(['model', 'primitives', 'armature', 'export-figure'].map(name => import(`/src/modeler/${name}.mjs`)));
    const {emptyDocument, createFrame} = await import('/src/demo.mjs');
    const model = emptyModel(); for (const part of baseCharacter()) addPart(model, part); baseCharacterSkeleton(model);
    const {figure_types: [figure], keyframes: [first]} = modelDocument(model).document, arm = figure.segments.findIndex(s => s.name === 'LowerArm.L'), report = emptyDocument();
    const at = (x, turn) => { const object = structuredClone(first.objects[0]); Object.assign(object, {root_x: x, root_y: 430, scale: 1.8}); object.angles[arm] += turn; return createFrame([object], 12); };
    report.figure_types = [figure]; report.keyframes = [at(300, 0), at(560, 1), at(620, .3)];
    const e = styk.editor; e.load(report, 'Paths in 3D'); e.markSaved();
    styk.settingsUI.commit({timelineMode: 'advanced', onionCount: 0, motionPaths: true, motionPathRange: 0, motionPathLabels: true, showHandles: true}); styk.state.onion = false; styk.fit();
    e.seek(0); e.setCameraValues({_stykSwing: 32, _stykTilt: 10}); e.select(1, arm);
    return arm;
  });
  await page.keyboard.press('v'); await settle(600);

  // On the stage.
  const stage = await places(false), joint = await page.evaluate(arm => {
    const g = [...styk.editor.geometry.objects.values()].find(g => g?.obj.unique_id === 1), p = g.segments[arm].end, {x, y, scale} = styk.state.view, r = document.querySelector('#viewport').getBoundingClientRect();
    return {x: r.left + x + p.x * scale, y: r.top + y + p.y * scale};
  }, arm);
  check(`on the stage the path goes through the joint a turned camera shows (${apart(at(stage, 0), joint).toFixed(2)} px off)`, apart(at(stage, 0), joint) < .5);
  check('a point a frame', stage.length === 25 && at(stage, 12).key && !at(stage, 5).key);
  await page.screenshot({path: `${out}/stage.png`});
  const before = await state(), from = at(stage, 7), to = {x: from.x + 28, y: from.y + 5}; // across the arm
  await drag(from, to);
  check('a point of it is taken', await page.evaluate(() => styk.state.drag?.kind === 'motion-path' && styk.state.drag.tick === 7));
  await page.screenshot({path: `${out}/stage-drag.png`});
  await page.mouse.up(); await settle();
  const after = await state(), moved = at(await places(false), 7);
  check(`dragged, it goes toward the pointer (${apart(moved, to).toFixed(1)} px off, from ${apart(from, to).toFixed(1)})`, apart(moved, to) < apart(from, to) * .6);
  check('at its own frame, one undo step, the playhead where it was', after.tick === 0 && after.undo === before.undo + 1 && after.keys.includes(7));
  await page.evaluate(() => styk.editor.undo()); await settle();

  // In Layout view.
  await page.locator('#layout-button').click(); await settle(900);
  check('Layout view is open', await page.evaluate(() => styk.layout.active));
  const shown = await places(true);
  check('the path is in the scene', shown.length === 25 && shown.every(point => Number.isFinite(point.x)) && apart(at(shown, 0), at(shown, 24)) > 40);
  await page.screenshot({path: `${out}/layout.png`});
  const painted = point => page.evaluate(({x, y}) => {
    const canvas = document.querySelector('.layout-canvas'), r = canvas.getBoundingClientRect(), k = canvas.width / r.width, {data} = canvas.getContext('2d').getImageData(Math.round((x - r.left) * k) - 4, Math.round((y - r.top) * k) - 4, 9, 9);
    for (let i = 0; i < data.length; i += 4) if (data[i] > 230 && data[i + 1] > 230 && data[i + 2] > 230) return true;
    return false;
  }, point);
  check('its key is drawn there', await painted(at(shown, 12)));
  const upper = await page.evaluate(() => styk.editor.figure.segments.findIndex(s => s.name === 'UpperArm.L')), shoulder = at(await places(true, upper), 7);
  const grab = at(shown, 7), goal = {x: grab.x + 10, y: grab.y + 1}; // a third of the arm, as big as it shows there
  await drag(grab, goal);
  await page.screenshot({path: `${out}/layout-drag.png`});
  await page.mouse.up(); await settle();
  const there = at(await places(true), 7), now = await state();
  const toward = p => Math.atan2(p.y - shoulder.y, p.x - shoulder.x), turned = Math.abs(toward(grab) - toward(goal)), left = Math.abs(toward(there) - toward(goal));
  check(`dragged there, the arm points at the pointer (${(left * 180 / Math.PI).toFixed(1)}° off, from ${(turned * 180 / Math.PI).toFixed(1)}°)`, turned > .2 && left < .03);
  check('at its own frame, one undo step', now.tick === 0 && now.undo === before.undo + 1 && now.keys.includes(7));
  await page.evaluate(() => styk.editor.undo()); await settle();

  // The figure's own path, from the side: nearer. And with the right button, the frames beside it come too.
  await page.evaluate(() => styk.editor.select(1, -1)); await page.keyboard.press('3'); await settle(600);
  const side = await places(true), root = at(side, 7), depths = () => page.evaluate(() => [7, 12].map(tick => styk.editor._shown.trails({targets: [{kind: 'node', uid: 1, handleId: 0}], range: 0, maxPoints: 100, held: {}}).entries[0].points.slice(tick * 12 + 6, tick * 12 + 12)[5]));
  const nearer = {x: root.x - 50, y: root.y};
  await page.evaluate(() => styk.settingsUI.commit({motionPathFalloffRadius: 8, motionPathFalloffShape: 'flat'}));
  await drag(root, nearer, 'right');
  await page.screenshot({path: `${out}/layout-reshape.png`});
  await page.mouse.up({button: 'right'}); await settle();
  const landed = at(await places(true), 7), [own, beside] = await depths();
  check(`from the side it goes nearer (${apart(landed, nearer).toFixed(1)} px off)`, apart(landed, nearer) < 2 && own < -.01);
  check('and the key beside it as far', Math.abs(beside - own) < .01);
  await page.evaluate(() => styk.editor.undo()); await settle();

  const second = at(await places(true), 12);
  await page.mouse.dblclick(second.x, second.y); await settle();
  check('a double-click goes to its frame', (await state()).tick === 12 && (await state()).undo === before.undo);
  await page.keyboard.press('m'); await settle();
  check('M hides them there too', await page.evaluate(() => !styk.state.motionPaths && styk.layout.active));
  assert.deepEqual(errors, []);
  console.log('ALL PASS');
} finally { await browser.close(); }
