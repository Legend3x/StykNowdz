/**
 * Browser test of Paint texture's Model preview (src/modeler/model-preview.mjs): 3D Nowdz unwraps Juniper's
 * head and paints its texture in the Draw tab; a small window shows the model wearing the texture, which a
 * brush stroke changes, which turns when dragged and folds with Hide, and which goes with Done.
 * Serve the repository (node scripts/serve.mjs --port 47832) and run `node tests/texture-preview.browser.mjs`;
 * STYK_URL overrides the address.
 */
import {chromium} from './support/playwright.mjs';
import assert from 'node:assert/strict';

const base = process.env.STYK_URL || 'http://127.0.0.1:47832';
const browser = await chromium.launch({channel: 'chrome', headless: true});
const page = await browser.newPage({viewport: {width: 1440, height: 900}});
const errors = [];
page.on('pageerror', error => errors.push(error.message));
page.setDefaultTimeout(20000);
const step = async (name, run) => {
  try { await run(); console.log(`ok ${name}`); } catch (error) { console.log(`not ok ${name}`); throw error; }
};
/** A fingerprint of the preview's picture: its pixels summed in a few bands. */
const picture = () => page.evaluate(async () => {
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  const c = document.querySelector('.model-preview-canvas'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let ink = 0, sum = 0; for (let i = 0; i < d.length; i += 4) { if (d[i + 3]) ink++; sum += d[i] + 2 * d[i + 1] + 3 * d[i + 2]; }
  return {ink, sum, size: c.width * c.height};
});

try {
  await page.goto(base);
  await page.waitForFunction(() => window.styk?.ready, null, {timeout: 60000});
  await page.evaluate(() => { [...document.querySelectorAll('#home button')].find(x => /Back to/.test(x.textContent))?.click(); });
  await page.evaluate(() => { localStorage.setItem('stykNowdz.modeler.hideControls', '1'); localStorage.removeItem('stykNowdz.modelDraft'); document.querySelector('[data-action="model-workspace"]').click(); });
  await page.waitForFunction(() => document.querySelector('.modeler')?.modeler);

  await step('Paint texture opens the Draw tab with a Model preview of the model wearing it', async () => {
    await page.evaluate(async () => {
      const m = document.querySelector('.modeler').modeler, wait = ms => new Promise(r => setTimeout(r, ms));
      [...document.querySelectorAll('.modeler button')].find(x => x.textContent.trim() === 'Juniper').click(); await wait(600);
      const head = m.model.parts.find(p => p.name === 'Head');
      m.setMode('object'); m.state.parts = new Set([head.id]); m.state.active = head.id; m.refresh(); await wait(50);
      m.unwrap('unwrap'); await wait(100);
      // Its face a little left of the texture's centre, so the symmetry line has a place of its own to start at.
      for (const f of head.mesh.faces) if (f.uv) f.uv = f.uv.map(([u, v]) => [u - .03, v]);
      const [{textureMiddle}, M, X] = await Promise.all([import('/src/modeler/uv.mjs'), import('/src/modeler/mesh.mjs'), import('/src/modeler/matrix.mjs')]);
      const tex = m.model.textures.find(t => t.id === head.mesh.faces[0].t), matrix = M.objectMatrix(head);
      window.expectedMiddle = textureMiddle([{mesh: head.mesh, points: head.mesh.verts.map(v => X.transformPoint(matrix, v))}], tex.id) * tex.width;
      m.paintTexture();
    });
    await page.waitForFunction(() => document.querySelector('.model-preview:not([hidden])') && !document.querySelector('.modeler'), null, {timeout: 30000});
    const shown = await page.evaluate(() => ({title: document.querySelector('.model-preview-title')?.textContent, draw: document.querySelector('[data-workspace-mode="draw"]')?.getAttribute('aria-pressed') ?? document.querySelector('[data-workspace-mode="draw"]')?.getAttribute('aria-checked')}));
    assert.equal(shown.title, 'Model preview');
    await page.waitForFunction(() => { const c = document.querySelector('.model-preview-canvas'); if (!c?.width) return false; const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; for (let i = 3; i < d.length; i += 4) if (d[i]) return true; return false; });
    const first = await picture();
    assert.ok(first.ink > first.size * .1, `the model fills a good part of the window (${first.ink} of ${first.size} pixels)`);
     const axis = await page.evaluate(() => ({x: window.styk.drawing.mirrorAxis().x, expected: window.expectedMiddle, centre: window.styk.editor.report.canvas_width / 2}));
    assert.ok(Number.isFinite(axis.expected) && Math.abs(axis.expected - axis.centre) > 5, `the face is off the centre (${axis.expected})`);
    assert.ok(Math.abs(axis.x - axis.expected) < 1e-6, `the symmetry line starts on the model's middle (${axis.x}, expected ${axis.expected})`);
  });

  await step('A brush stroke on the texture shows on the model in the preview', async () => {
    const before = await picture(), rect = await page.locator('#viewport').boundingBox();
    // Strokes across the middle of the texture, where the head's face is laid out.
    await page.evaluate(() => { const s = window.styk; if (s?.drawing?.setColor) s.drawing.setColor([20, 30, 200]); });
    for (let k = 0; k < 7; k++) {
      const y = rect.y + rect.height * (.3 + k * .06);
      await page.mouse.move(rect.x + rect.width * .25, y); await page.mouse.down();
      await page.mouse.move(rect.x + rect.width * .75, y, {steps: 12}); await page.mouse.up();
      await page.waitForTimeout(60);
    }
    await page.waitForFunction(() => !window.styk?.drawing?.gesture);
    await page.waitForTimeout(700);
    const after = await picture();
    assert.notEqual(after.sum, before.sum, 'the preview changed after painting');
  });

  await step('Dragging turns the model, double-click faces it front on, Hide folds the window', async () => {
    const front = await picture(), box = await page.locator('.model-preview-canvas').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 80, box.y + box.height / 2, {steps: 6}); await page.mouse.up();
    const turned = await picture();
    assert.notEqual(turned.sum, front.sum, 'turned');
    await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
    const back = await picture();
    assert.equal(back.sum, front.sum, 'front on again');
    await page.locator('.model-preview-toggle').click();
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.model-preview-canvas')).display), 'none', 'Hide folds it');
    assert.equal(await page.locator('.model-preview-toggle').textContent(), 'Show');
    await page.locator('.model-preview-toggle').click();
    assert.notEqual(await page.evaluate(() => getComputedStyle(document.querySelector('.model-preview-canvas')).display), 'none', 'Show opens it');
  });

  await step('Done puts the texture on the model and the preview goes', async () => {
    await page.locator('[data-action="paint-texture-done"]').first().click();
    await page.waitForFunction(() => document.querySelector('.modeler')?.modeler, null, {timeout: 30000});
    assert.equal(await page.locator('.model-preview').count(), 0, 'no preview left behind');
  });

  assert.deepEqual(errors, [], 'no page errors');
} finally {
  await browser.close();
}
