// The stage matches the shot (StykNowdz, docs/LAYOUT-VIEW.md): with the camera turned, a flat figure and a 3D model are drawn, picked and
// dragged where the camera shows them, with the pointer, in the app.
import {chromium} from './support/playwright.mjs';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';

const out = 'artifacts/stage-as-shot';
await mkdir(out, {recursive: true});
const browser = await chromium.launch({channel: 'chrome', headless: true});
const page = await browser.newPage({viewport: {width: 1440, height: 900}});
const errors = [], check = (name, value) => { assert.ok(value, name); console.log('PASS', name); };
page.on('pageerror', error => errors.push(error.stack || error.message));
const settle = () => page.evaluate(() => new Promise(resolve => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(resolve)), 60)));
/** Where a joint of figure `uid` is on the page: its root, or the end of the segment of that index. */
const at = (uid, segment = -1) => page.evaluate(([uid, segment]) => {
  const g = [...styk.editor.geometry.objects.values()].find(g => g?.obj.unique_id === uid), p = segment < 0 ? g.root : g.segments[segment].end;
  const {x, y, scale} = styk.state.view, r = document.querySelector('#viewport').getBoundingClientRect();
  return {x: r.left + x + p.x * scale, y: r.top + y + p.y * scale, placed: Boolean(g.placed)};
}, [uid, segment]);
const drag = async (from, to) => { await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(to.x, to.y, {steps: 8}); await settle(); await page.mouse.up(); await settle(); };
const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

try {
  await page.goto(process.env.STYK_URL || 'http://127.0.0.1:47831');
  await page.waitForFunction(() => window.styk?.ready, null, {timeout: 120000});
  const figures = await page.evaluate(async () => {
    const e = styk.editor; e.newDocument(); e.addFigure();
    const flat = e.selectedUid;
    const [{emptyModel, addPart}, {baseCharacter}, {baseCharacterSkeleton}, {modelDocument}] = await Promise.all(['model', 'primitives', 'armature', 'export-figure'].map(name => import(`/src/modeler/${name}.mjs`)));
    const model = emptyModel(); for (const part of baseCharacter()) addPart(model, part); baseCharacterSkeleton(model);
    e.importFigure(modelDocument(model).document, {position: {x: e.report.canvas_width * .7, y: e.report.canvas_height * .6}});
    const solid = e.selectedUid;
    styk.settingsUI.commit({timelineMode: 'advanced', showHandles: true, showUnselectedHandles: true}); styk.state.onion = false; styk.state.handles = true;
    e.setCameraValues({_stykSwing: 32, _stykTilt: 10, _stykDolly: 150, x: 20});
    styk.fit();
    return {flat, solid};
  });
  await page.keyboard.press('v'); await settle();
  check('figures show where a turned camera sees them', (await at(figures.flat)).placed && (await at(figures.solid)).placed);
  await page.screenshot({path: `${out}/turned.png`});

  for (const [name, uid] of [['flat figure', figures.flat], ['3D model', figures.solid]]) {
    await page.evaluate(uid => styk.editor.select(uid), uid); await settle();
    const from = await at(uid), to = {x: from.x + 70, y: from.y - 25}, undo = await page.evaluate(() => styk.editor._undo.length);
    await drag(from, to);
    const now = await at(uid);
    check(`a ${name} moved by its root stays under the pointer (${apart(now, to).toFixed(1)} px off)`, apart(now, to) < 4);
    check(`moving a ${name} is one undo step`, await page.evaluate(undo => styk.editor._undo.length === undo + 1, undo));
  }

  // A limb of each, taken by a handle the stage shows for it, turns toward the pointer.
  const handlesOf = uid => page.evaluate(async uid => {
    const {getPivotHandles} = await import('/src/canvas-interactions.mjs'), {spatialControlMode} = await import('/src/spatial-controls.mjs');
    const e = styk.editor, {x, y, scale} = styk.state.view, r = document.querySelector('#viewport').getBoundingClientRect(), on = p => ({x: r.left + x + p.x * scale, y: r.top + y + p.y * scale});
    return {mode: spatialControlMode(e), handles: getPivotHandles(e.geometry, {selectedUid: uid, selectedUids: new Set([uid]), viewScale: scale, showUnselected: true}).filter(h => h.uid === uid && h.joint >= 0)
      .map(h => ({joint: h.joint, name: h.g.segments[h.joint].seg.name, action: h.action, static: h.static, ik: h.ik, at: on(h.point), start: on(h.g.segments[h.joint].start)}))};
  }, uid);
  for (const [name, uid] of [['flat figure', figures.flat], ['3D model', figures.solid]]) {
    await page.evaluate(uid => styk.editor.select(uid, -1), uid); await settle();
    const {mode, handles} = await handlesOf(uid), free = handles.filter(h => h.action === 'pose' && !h.static && apart(h.at, h.start) > 12);
    // Of a free limb: no other joint by it, which the press might take instead.
    const limb = free.filter(h => handles.every(o => o === h || apart(o.at, h.at) > 14)).sort((a, b) => a.at.x - b.at.x)[0];
    if (!limb) console.log(name, mode, JSON.stringify(handles));
    const {at: from, start} = limb, to = {x: from.x - 14, y: from.y - 26};
    await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(to.x, to.y, {steps: 8}); await settle();
    const taken = await page.evaluate(() => ({kind: styk.state.drag?.kind, joint: styk.state.drag?.joint}));
    await page.mouse.up(); await settle();
    const now = (await handlesOf(uid)).handles.find(h => h.joint === limb.joint).at, angle = p => Math.atan2(p.y - start.y, p.x - start.x);
    const off = Math.abs(Math.atan2(Math.sin(angle(now) - angle(to)), Math.cos(angle(now) - angle(to))));
    console.log(name, mode, JSON.stringify({taken, limb, to, now}));
    check(`a limb of a ${name} points at the pointer (${(off * 180 / Math.PI).toFixed(1)}° off)`, taken.kind === 'pose' && taken.joint === limb.joint && off < .12);
  }
  await page.screenshot({path: `${out}/posed.png`});

  await page.evaluate(() => styk.settingsUI.commit({stageAsShot: false})); await settle();
  check('with Match the camera off, figures show where they stand', !(await at(figures.flat)).placed && !(await at(figures.solid)).placed);
  await page.screenshot({path: `${out}/flat.png`});
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
