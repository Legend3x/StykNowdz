// Slow motion (StykNowdz, docs/SLOW-MOTION.md) in the app: a clip added from the camera's moves plays the ticks under it in parts, the
// movie exported has the same frames, and what is under it moves at each of them.
import {chromium} from './support/playwright.mjs';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';

const out = 'artifacts/slow-motion';
await mkdir(out, {recursive: true});
const browser = await chromium.launch({channel: 'chrome', headless: true});
const page = await browser.newPage({viewport: {width: 1440, height: 900}});
const errors = [], check = (name, value) => { assert.ok(value, name); console.log('PASS', name); };
page.on('pageerror', error => errors.push(error.stack || error.message));
const settle = () => page.evaluate(() => new Promise(resolve => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(resolve)), 60)));

try {
  await page.goto(process.env.STYK_URL || 'http://127.0.0.1:47831');
  await page.waitForFunction(() => window.styk?.ready, null, {timeout: 120000});
  await page.evaluate(async () => {
    const {createDemo} = await import('/src/demo.mjs'), report = createDemo();
    for (const frame of report.keyframes) frame.duration_raw = 6;
    const e = styk.editor; e.load(report, 'Slow motion'); e.setFPS(8); e.markSaved();
    styk.settingsUI.commit({timelineMode: 'advanced', onionCount: 0}); styk.state.onion = false; styk.fit(); e.seek(3);
  });
  await settle();
  await page.getByRole('button', {name: 'Select layer Camera', exact: true}).click();
  await page.locator('[data-camera-tab="motion"]').click();
  await page.locator('[data-motion-add="slowmo"]').click();
  await page.waitForSelector('[data-motion-id]');
  const clip = () => page.evaluate(() => styk.editor.getCameraMotions()[0]);
  check('A slow motion clip starts at the playhead', (await clip()).type === 'slowmo' && (await clip()).start === 3);
  const field = name => page.locator(`[data-motion-id] input[type="number"][data-motion-field="${name}"]`);
  for (const [name, value] of [['duration', '4'], ['speed', '50'], ['ease', '0']]) { await field(name).fill(value); await field(name).press('Enter'); await settle(); }
  const made = await clip();
  check('Its length, speed and soft ends are typed in the card', made.duration === 4 && made.params.speed === .5 && made.params.ease === 0);
  check('The card says how long it takes', /0\.5 s.* 1 s/.test(await page.locator('[data-motion-id]').innerText()));
  await page.screenshot({path: `${out}/card.png`});

  // Played once over ticks 2 to 9, each frame shown is the next moment: whole ticks, then halves, then whole ones again.
  const expected = [2, 3, 3.5, 4, 4.5, 5, 5.5, 6, 6.5, 7, 8, 9];
  const played = await page.evaluate(async () => {
    const shown = [];
    styk.state.loop = false; styk.state.loopRange = {startTick: 2, endTick: 10}; styk.editor.seek(2);
    await styk.actions.play();
    while (styk.state.playing) {
      const tick = styk.state.playbackPacket?.tick;
      if (tick !== undefined && tick !== shown.at(-1)) shown.push(tick);
      await new Promise(requestAnimationFrame);
    }
    styk.state.loopRange = null;
    return shown;
  });
  assert.deepEqual(played.filter(tick => !expected.includes(tick)), [], `played ${played}`);
  assert.ok(played.every((tick, i) => !i || tick > played[i - 1]) && played.length >= expected.length - 2, `played ${played}`);
  check('Playback shows the ticks under it in halves', true);

  const film = await page.evaluate(async () => {
    const [{createExportFrameRenderer}, {buildExportRequest, exportJob}, {slowMotion}] = await Promise.all(['engine/engine-export', 'export-request', 'slow-motion'].map(name => import(`/src/${name}.mjs`)));
    const {editor, state} = styk, context = {totalFrames: editor.totalTicks, fps: 8, canvasWidth: 320, canvasHeight: 180, movie: slowMotion(editor.report), name: 'slow'};
    const job = exportJob({...buildExportRequest({format: 'svg-sequence'}, context), from: 3, to: 10}, context);
    const frames = async samples => {
      const count = samples ? job.ticks : 8, first = samples ? 0 : 2;
      const renderer = createExportFrameRenderer({width: 320, height: 180}, {stage: state.renderer, revision: editor.revision, range: [first, first + count - 1], samples, vector: true});
      try { await renderer.load(editor.report); const all = []; for (let i = 0; i < count; i++) all.push(await (await renderer.renderSVGTick(first + i)).text()); return all; } finally { renderer.dispose(); }
    };
    const plain = text => text.replace(/<title>.*?<\/title>/, '');
    const slow = (await frames(job.samples)).map(plain), usual = (await frames()).map(plain);
    return {samples: [...job.samples], ticks: job.ticks, distinct: new Set(slow).size, usualDistinct: new Set(usual).size, whole: job.samples.every((tick, i) => !Number.isInteger(tick) || slow[i] === usual[tick - 2])};
  });
  assert.deepEqual(film.samples, expected);
  check('An export has the same frames', film.ticks === expected.length);
  check('Every one of them is another picture', film.usualDistinct === 8 && film.distinct === expected.length);
  check('The whole ticks among them are as without slow motion', film.whole);

  await page.evaluate(() => styk.editor.undo());
  check('The clip is undone as any edit is', (await clip()).params.ease === .5);
  assert.deepEqual(errors, []);
  console.log('ALL PASS');
} finally { await browser.close(); }
