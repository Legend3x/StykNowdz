/**
 * Browser test of the 3D Nowdz workspace (src/modeler/modeler-ui.mjs): the
 * Start > Examples models, numbers typed during a move, rotate or scale (as in
 * Blender: G Z 0.5, R 90, S 1.5), Inset and Bevel staying adjustable in the
 * Adjust Last Operation panel, and painting on the model in Paint mode.
 * Serve the repository (node scripts/serve.mjs --port 47832) and run
 * `node tests/modeler.browser.mjs`; STYK_URL overrides the address.
 */
import {chromium} from './support/playwright.mjs';
import assert from 'node:assert/strict';

const base = process.env.STYK_URL || 'http://127.0.0.1:47832';
const browser = await chromium.launch({channel: 'chrome', headless: true});
const page = await browser.newPage({viewport: {width: 1500, height: 900}});
const errors = [];
page.on('pageerror', error => errors.push(error.message));
page.setDefaultTimeout(15000);
const step = async (name, run) => {
  try { await run(); console.log(`ok ${name}`); } catch (error) { console.log(`not ok ${name}`); throw error; }
};

try {
  await page.goto(base);
  await page.waitForFunction(() => window.styk?.ready, null, {timeout: 60000});
  // Leave Home for the editor, then open the Model workspace (its controls card closed, no old draft).
  await page.evaluate(() => { [...document.querySelectorAll('#home button')].find(x => /Back to/.test(x.textContent))?.click(); });
  await page.evaluate(() => { localStorage.setItem('stykNowdz.modeler.hideControls', '1'); localStorage.removeItem('stykNowdz.modelDraft'); document.querySelector('[data-action="model-workspace"]').click(); });
  await page.waitForFunction(() => document.querySelector('.modeler')?.modeler);
  // Shared page helpers: keys go to the window, as the workspace listens there.
  await page.evaluate(async () => {
    window.wait = ms => new Promise(r => setTimeout(r, ms));
    window.press = (key, init = {}) => window.dispatchEvent(new KeyboardEvent('keydown', {key, bubbles: true, ...init}));
    window.keys = text => { for (const k of text) press(k); };
    window.T = await import('/src/modeler/topology.mjs');
    window.m = document.querySelector('.modeler').modeler;
    window.button = text => [...document.querySelectorAll('.modeler button')].find(x => x.textContent.trim() === text);
    window.tool = name => document.querySelector(`.modeler-paint-tool[data-paint-tool="${name}"]`);
    // Draw's presets (Add, Remove, Set): the Draw tool, then the preset in its bar.
    // With painting off the bar is hidden (not built): the preset is set as the button would.
    window.preset = name => { tool('draw').click(); const b = document.querySelector(`.modeler-paint-bar:not([hidden]) [data-draw-preset="${name}"]`);
      if (b) b.click(); else Object.assign(m.state.brush, {mode: 'draw', blend: 'mix'}, name === 'set' ? {} : {value: name === 'add' ? 1 : 0}); };
    window.allValid = () => m.model.parts.every(p => T.validateMesh(p.mesh, {print: false}).ok);
  });

  await step('Start > Examples open a whole model, ask before replacing one, and undo', async () => {
    const result = await page.evaluate(async () => {
      button('Juniper').click(); await wait(500);
      const juniper = [m.model.name, m.model.parts.length > 10, m.model.bones.length >= 19, allValid(), Boolean(m.model.toon?.shadows)];
      // Toon look's Shadow colour: a swatch you can see and click (it was hidden as palette swatches hide theirs), and a
      // colour picked there replaces Auto, which becomes a button back to it.
      const shade = document.querySelector('[data-toon-shade]'), box = shade.getBoundingClientRect(), style = getComputedStyle(shade);
      const at = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      juniper.push(box.width > 20 && box.height > 10 && style.opacity === '1' && style.pointerEvents !== 'none' && at === shade);
      shade.value = '#6a4c9c'; shade.dispatchEvent(new Event('change', {bubbles: true})); await wait(100);
      juniper.push(m.model.toon.shade?.join(',') === '106,76,156' && Boolean(button('Auto')));
      button('Auto').click(); await wait(100);
      juniper.push(m.model.toon.shade === undefined);
      m.setMode('object'); m.state.parts = new Set(); m.refresh(); await wait(50);
      button('Kettle').click(); await wait(100);
      const ask = button('Replace'); ask?.click(); await wait(500);
      const kettle = [m.model.name, m.model.parts.length > 10, m.model.bones.length === 19, allValid()];
      press('z', {ctrlKey: true}); await wait(150);
      return {juniper, asked: Boolean(ask), kettle, undone: m.model.name};
    });
    assert.deepEqual(result, {juniper: ['Juniper', true, true, true, true, true, true, true], asked: true, kettle: ['Kettle', true, true, true], undone: 'Juniper'});
  });

  await step('shortcuts: Ctrl+X dissolves in Edit, ? opens the controls, Humanoid skeleton asks its own question', async () => {
    const result = await page.evaluate(async () => {
      // Ctrl+X with nothing picked: Dissolve runs and says what to pick (before, any other Ctrl key swallowed it).
      m.setMode('object'); m.state.parts = new Set([m.model.parts[0].id]); m.setMode('edit'); m.state.verts = new Set(); m.refresh(); await wait(50);
      press('x', {ctrlKey: true}); await wait(50);
      const dissolve = document.querySelector('.modeler-status').textContent;
      m.setMode('object'); await wait(50);
      press('?'); await wait(100);
      const controls = Boolean(document.querySelector('.modeler-controls-card:not(.modeler-confirm)'));
      button('Got it')?.click(); await wait(50);
      document.querySelector('.modeler-layers-head button').click(); await wait(50);
      [...document.querySelectorAll('.modeler button, .modeler [role="menuitem"], body > * button')].find(x => x.textContent.trim() === 'Humanoid skeleton')?.click(); await wait(100);
      const asked = document.querySelector('.modeler-confirm')?.textContent ?? '';
      button('Keep')?.click(); await wait(50);
      return {dissolve: /dissolve/i.test(dissolve), controls, humanoid: /new humanoid skeleton/.test(asked), notFile: !/file/i.test(asked)};
    });
    assert.deepEqual(result, {dissolve: true, controls: true, humanoid: true, notFile: true});
  });

  await step('typed values: G Z 0.5, G X 1 then minus, R Z 90, S 2 Backspace 3', async () => {
    const result = await page.evaluate(async () => {
      m.setMode('object'); m.addPrimitive('cube'); await wait(50);
      const p = m.model.parts.at(-1), start = p.position.slice();
      press('g'); press('z'); keys('0.5'); press('Enter');
      press('g'); press('x'); keys('1'); press('-'); press('Enter');
      press('r'); press('z'); keys('90'); press('Enter');
      press('s'); keys('2'); press('Backspace'); keys('3'); press('Enter'); await wait(50);
      return {moved: p.position.map((v, k) => +(v - start[k]).toFixed(6)), rotation: p.rotation.map(v => +v.toFixed(6)), scale: p.scale};
    });
    assert.deepEqual(result, {moved: [-1, 0, .5], rotation: [0, 0, +(Math.PI / 2).toFixed(6)], scale: [3, 3, 3]});
  });

  await step('Inset and Bevel can be changed afterwards in the panel', async () => {
    const result = await page.evaluate(async () => {
      press('Tab'); await wait(50);
      const part = () => m.model.parts.find(q => q.id === m.state.active), field = () => [...document.querySelectorAll('.modeler-last-op input')];
      m.state.verts = new Set(part().mesh.verts.map((v, i) => v[2] > .499 ? i : -1).filter(i => i >= 0)); m.refresh();
      press('i'); press('Enter'); await wait(50);
      const width = () => Math.max(...[...m.state.verts].map(i => Math.abs(part().mesh.verts[i][0])));
      const inset = m.state.lastOp?.kind, wide = width();
      field()[0].value = '0.5'; field()[0].dispatchEvent(new Event('change')); await wait(50);
      const narrow = width();
      press('a'); press('b', {ctrlKey: true}); press('Enter'); await wait(50);
      const bevel = m.state.lastOp?.kind, faces = part().mesh.faces.length;
      field()[1].value = '3'; field()[1].dispatchEvent(new Event('change')); await wait(50);
      return {inset, thinner: narrow < wide - .05, bevel, more: part().mesh.faces.length > faces, valid: allValid()};
    });
    assert.deepEqual(result, {inset: 'inset', thinner: true, bevel: 'bevel', more: true, valid: true});
  });
  await step('Bones: Strength and Reach slide; painting takes a bone off the chest in one undo step', async () => {
    const setup = await page.evaluate(async () => {
      m.setMode('object'); m.state.parts = new Set(); m.refresh();
      button('Juniper').click(); await wait(200); button('Replace')?.click(); await wait(500);
      m.setMode('bones'); m.setView('front'); m.state.camera.target = [0, 1.2, 0]; m.state.camera.dist = 1.6;
      const shoulder = m.model.bones.find(b => b.name === 'Shoulder.L'); m.state.bones = new Set([shoulder.id]); m.refresh(); await wait(200);
      const sliders = [...document.querySelectorAll('.modeler-live input[type=range]')].length;
      const box = document.querySelector('.modeler canvas').getBoundingClientRect(), {cameraFrame} = await import('/src/modeler/viewport.mjs');
      const f = cameraFrame(m.state.camera, box.width, box.height), at = p => { const q = f.project(p); return [box.left + q.x, box.top + q.y]; };
      button('Paint weights').click(); await wait(50); preset('remove'); await wait(50);
      return {sliders, from: at([.05, 1.24, .13]), to: at([.15, 1.24, .13]), undo: m.state.undo.length};
    });
    await page.mouse.move(...setup.from); await page.mouse.down(); await page.mouse.move(...setup.to); await page.mouse.up();
    const result = await page.evaluate(async () => {
      await wait(100);
      const painted = () => m.model.parts.reduce((n, p) => n + Object.keys(p.mesh.vdata?.skin ?? {}).length, 0), torso = m.model.parts.find(p => p.name === 'Torso');
      const after = {painted: painted() > 0, onTorso: Object.keys(torso.mesh.vdata?.skin ?? {}).length > 0, steps: m.state.undo.length};
      press('z', {ctrlKey: true}); await wait(100);
      return {...after, undone: painted() === 0};
    });
    assert.deepEqual({...result, steps: result.steps - setup.undo}, {painted: true, onTorso: true, steps: 1, undone: true});
    assert.equal(setup.sliders, 2);
  });
  await step('Brush strokes: the same stroke paints the same at 4 or 60 pointer moves; its undo step holds only the points it changed', async () => {
    const setup = await page.evaluate(async () => {
      m.setMode('bones'); m.setView('front'); m.state.camera.target = [0, 1.2, 0]; m.state.camera.dist = 1.6; m.state.parts = new Set();
      const chest = m.model.bones.find(b => b.name === 'Chest'); m.state.bones = new Set([chest.id]); m.refresh(); await wait(100);
      if (!m.state.brush?.on) button('Paint weights').click();
      await wait(50); preset('add'); await wait(50);
      const box = document.querySelector('.modeler canvas').getBoundingClientRect(), {cameraFrame} = await import('/src/modeler/viewport.mjs');
      const f = cameraFrame(m.state.camera, box.width, box.height), at = p => { const q = f.project(p); return [box.left + q.x, box.top + q.y]; };
      window.strokeWeights = () => JSON.stringify(m.model.parts.map(p => [p.id, p.mesh.vdata?.skin ?? {}]));
      window.strokeStart = {weights: strokeWeights(), undo: m.state.undo.length};
      return {from: at([-.12, 1.18, .13]), to: at([.12, 1.24, .13])};
    });
    const stroke = async steps => { await page.mouse.move(...setup.from); await page.mouse.down(); await page.mouse.move(...setup.to, {steps}); await page.mouse.up(); };
    await stroke(4);
    const first = await page.evaluate(async () => {
      await wait(50);
      const entry = m.state.undo.at(-1), whole = JSON.stringify({model: m.model}).length, weights = strokeWeights();
      press('z', {ctrlKey: true}); await wait(50);
      const undone = strokeWeights() === strokeStart.weights;
      press('z', {ctrlKey: true, shiftKey: true}); await wait(50);
      const redone = strokeWeights() === weights;
      press('z', {ctrlKey: true}); await wait(50);
      return {weights, painted: weights !== strokeStart.weights, steps: m.state.undo.length - strokeStart.undo, small: entry.startsWith('{"weights":') && entry.length * 20 < whole, undone, redone};
    });
    await stroke(60);
    const second = await page.evaluate(async () => { await wait(50); const w = strokeWeights(); press('z', {ctrlKey: true}); await wait(50); return w; });
    assert.deepEqual({...first, weights: undefined}, {weights: undefined, painted: true, steps: 0, small: true, undone: true, redone: true});
    assert.equal(second, first.weights, 'the same stroke drawn with 60 pointer moves instead of 4 paints the same weights');
  });
  await step('Draw: one brush with Blender\'s Blend menu; Add, Remove and Set are its presets; Darken never raises, Ctrl (Lighten) never lowers', async () => {
    const setup = await page.evaluate(async () => {
      const rail = [...document.querySelectorAll('.modeler-paint-tool')].map(b => b.dataset.paintTool);
      const pressed = () => [...document.querySelectorAll('.modeler-paint-bar [data-draw-preset]')].filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.dataset.drawPreset);
      preset('add'); await wait(20); const add = pressed();
      preset('set'); await wait(20); const set = {pressed: pressed(), value: m.state.brush.value};
      const blend = document.querySelector('.modeler-paint-bar [data-blend]'), options = [...blend.options].map(o => o.value);
      blend.value = 'darken'; blend.dispatchEvent(new Event('change', {bubbles: true})); await wait(20);
      const amount = [...document.querySelectorAll('.modeler-paint-bar .modeler-paint-field')].find(l => l.textContent.startsWith('Amount')).querySelector('input');
      amount.value = '0.3'; amount.dispatchEvent(new Event('input', {bubbles: true}));
      m.state.brush.strength = 1;
      const box = document.querySelector('.modeler canvas').getBoundingClientRect(), {cameraFrame} = await import('/src/modeler/viewport.mjs');
      const f = cameraFrame(m.state.camera, box.width, box.height), at = p => { const q = f.project(p); return [box.left + q.x, box.top + q.y]; };
      const {completeSkin} = await import('/src/modeler/armature.mjs'), chest = m.model.bones.find(b => b.name === 'Chest').id;
      window.chestWeights = () => m.model.parts.flatMap(p => { const skin = completeSkin(m.model, p); return p.mesh.verts.map((_, v) => skin[v]?.find(([b]) => b === chest)?.[1] ?? 0); });
      window.blendStart = chestWeights();
      return {rail, add, set, options, darken: {blend: m.state.brush.blend, value: m.state.brush.value, pressed: pressed()}, from: at([-.12, 1.18, .13]), to: at([.12, 1.24, .13])};
    });
    assert.deepEqual(setup.rail, ['draw', 'blur', 'average', 'smear', 'gradient', 'fill', 'sample', 'select']);
    assert.deepEqual(setup.add, ['add']);
    assert.deepEqual(setup.set, {pressed: ['set'], value: .5});
    assert.deepEqual(setup.options, ['mix', 'add', 'subtract', 'lighten', 'darken', 'multiply']);
    assert.deepEqual(setup.darken, {blend: 'darken', value: .3, pressed: []});
    const stroke = async ctrl => { if (ctrl) await page.keyboard.down('Control'); await page.mouse.move(...setup.from); await page.mouse.down(); await page.mouse.move(...setup.to, {steps: 12}); await page.mouse.up(); if (ctrl) await page.keyboard.up('Control'); };
    const compare = () => page.evaluate(async () => {
      await wait(50); const now = chestWeights(), was = blendStart;
      window.blendStart = now;
      return {up: now.filter((w, i) => w > was[i] + 1e-4).length, down: now.filter((w, i) => w < was[i] - 1e-4).length, over: now.filter((w, i) => w < was[i] - 1e-4 && w < .3 - 1e-4).length};
    });
    await stroke(false);
    const darken = await compare();
    assert.ok(darken.down > 0 && darken.up === 0, `Darken at 0.3 only lowers (${JSON.stringify(darken)})`);
    assert.equal(darken.over, 0, 'and never below 0.3');
    await stroke(true);
    const lighten = await compare();
    assert.ok(lighten.up > 0 && lighten.down === 0, `Ctrl: Lighten at 0.7 only raises (${JSON.stringify(lighten)})`);
    await page.evaluate(async () => { press('z', {ctrlKey: true}); await wait(30); press('z', {ctrlKey: true}); await wait(30); preset('add'); });
  });
  await step('Blur, Average and Smear (Blender\'s): Blur and Average even out what they touch, Smear drags weight along the stroke', async () => {
    const setup = await page.evaluate(async () => {
      m.setView('front'); m.state.camera.target = [0, 1.2, 0]; m.state.camera.dist = 1.6; m.refresh(); await wait(50);
      const box = document.querySelector('.modeler canvas').getBoundingClientRect(), {cameraFrame} = await import('/src/modeler/viewport.mjs');
      const f = cameraFrame(m.state.camera, box.width, box.height), at = p => { const q = f.project(p); return [box.left + q.x, box.top + q.y]; };
      const {completeSkin} = await import('/src/modeler/armature.mjs'), chest = m.model.bones.find(b => b.name === 'Chest').id;
      // Each Torso point's place on screen and its neighbours (the corners of the faces around it).
      const torso = m.model.parts.find(q => q.name === 'Torso'), to = (await import('/src/modeler/mesh.mjs')).objectTransform(torso);
      window.torsoScreen = torso.mesh.verts.map(p => f.project(to(p)));
      window.torsoAround = torso.mesh.verts.map((_, v) => [...new Set(torso.mesh.faces.filter(g => g.v.includes(v)).flatMap(g => g.v))].filter(u => u !== v));
      window.torsoChest = () => { const p = m.model.parts.find(q => q.name === 'Torso'), skin = completeSkin(m.model, p); return p.mesh.verts.map((_, v) => skin[v]?.find(([b]) => b === chest)?.[1] ?? 0); };
      const accumulate = {};
      for (const name of ['draw', 'blur', 'average', 'smear']) { tool(name).click(); await wait(20); accumulate[name] = [...document.querySelectorAll('.modeler-paint-bar button')].some(b => b.textContent.trim() === 'Accumulate'); }
      return {accumulate, low: at([0, 1.02, .14]), high: at([0, 1.32, .14])};
    });
    assert.deepEqual(setup.accumulate, {draw: true, blur: false, average: true, smear: false}, 'Accumulate shows for Draw and Average; Blur and Smear always build up');
    const run = async (name, from, to, behind = 0) => {
      await page.evaluate(n => { tool(n).click(); m.state.brush.strength = 1; window.toolStart = {w: torsoChest(), undo: m.state.undo.length}; }, name);
      await page.mouse.move(...from); await page.mouse.down(); await page.mouse.move(...to, {steps: 15}); await page.mouse.up();
      return page.evaluate(async behind => {
        await wait(50);
        const now = torsoChest(), was = toolStart.w, changed = now.map((_, i) => i).filter(i => Math.abs(now[i] - was[i]) > 1e-4);
        const spread = w => Math.max(...changed.map(i => w[i])) - Math.min(...changed.map(i => w[i]));
        const out = {changed: changed.length, up: changed.filter(i => now[i] > was[i]).length, down: changed.filter(i => now[i] < was[i]).length, spreadWas: spread(was), spreadNow: spread(now), steps: m.state.undo.length - toolStart.undo};
        press('z', {ctrlKey: true}); await wait(50);
        out.undone = torsoChest().every((x, i) => Math.abs(x - was[i]) < 1e-9);
        // Smear: each changed point moved towards what a neighbour behind it along the stroke had (behind: -1 above it on screen, 1 below).
        if (behind) out.fromBehind = changed.every(i => torsoAround[i].some(u => Math.sign(torsoScreen[u].y - torsoScreen[i].y) === behind && (now[i] - was[i]) * (was[u] - was[i]) > 0 && Math.abs(now[i] - was[i]) <= Math.abs(was[u] - was[i]) + 1e-4));
        return out;
      }, behind);
    };
    const blur = await run('blur', setup.low, setup.high), average = await run('average', setup.low, setup.high);
    // One Smear dab (the first has no direction yet; dabs are 15 px apart), so each point moves straight towards
    // its source's weight: a nudge of 20 px up, then one down, from the middle of the chest.
    // Aimed at a front Torso point with neighbours of other weights above and below it on screen.
    const mid = await page.evaluate(() => {
      const w = torsoChest(), box = document.querySelector('.modeler canvas').getBoundingClientRect();
      const differs = (v, side) => torsoAround[v].some(u => Math.sign(torsoScreen[u].y - torsoScreen[v].y) === side && Math.abs(w[u] - w[v]) > .02);
      const front = (p, v) => m.model.parts.find(q => q.name === 'Torso').mesh.verts[v][2] > 0;
      const v = torsoScreen.map((q, i) => i).filter(i => front(null, i) && differs(i, 1) && differs(i, -1)).sort((a, b) => Math.abs(torsoScreen[a].x - box.width / 2) - Math.abs(torsoScreen[b].x - box.width / 2))[0];
      return [box.left + torsoScreen[v].x, box.top + torsoScreen[v].y];
    });
    const up = await run('smear', [mid[0], mid[1] + 8], [mid[0], mid[1] - 12], 1), down = await run('smear', [mid[0], mid[1] - 8], [mid[0], mid[1] + 12], -1);
    for (const [name, r] of [['Blur', blur], ['Average', average], ['Smear up', up], ['Smear down', down]]) {
      assert.ok(r.changed > 0, `${name} changed the chest (${JSON.stringify(r)})`);
      assert.equal(r.steps, 1, `${name}: one undo step`);
      assert.ok(r.undone, `${name}: undo puts it back`);
    }
    assert.ok(blur.spreadNow < blur.spreadWas, `Blur narrows the weights it touched (${JSON.stringify(blur)})`);
    assert.ok(average.spreadNow < average.spreadWas, `Average narrows them too (${JSON.stringify(average)})`);
    // Smear moves each point towards a neighbour behind it: below it when dragged up, above it when dragged down.
    assert.ok(up.fromBehind, `Smear upwards takes weight from below (${JSON.stringify(up)})`);
    assert.ok(down.fromBehind, `Smear downwards takes weight from above (${JSON.stringify(down)})`);
    await page.evaluate(() => preset('add'));
  });
  await step('Seen only paints the highlighted piece under another piece in front of it (a cuff over an arm); unhighlighted, the piece in front is painted', async () => {
    const setup = await page.evaluate(async () => {
      m.setView('front'); m.state.camera.target = [0, 1.2, 0]; m.state.camera.dist = 1.6;
      const {addPart} = await import('/src/modeler/model.mjs'), {cube} = await import('/src/modeler/primitives.mjs');
      // A box in front of the chest, as a cuff is over an arm.
      window.coverUndo = m.state.undo.length;
      window.sleeve = addPart(m.model, {name: 'Sleeve', mesh: cube(.3), position: [0, 1.2, .3]});
      m.state.cache.clear(); m.refresh(); await wait(50); preset('add'); m.state.brush.strength = 1;
      // A brush wide enough to reach the box's corners, its only points.
      window.radiusWas = m.state.brush.radius; m.state.brush.radius = 160;
      const box = document.querySelector('.modeler canvas').getBoundingClientRect(), {cameraFrame} = await import('/src/modeler/viewport.mjs');
      const f = cameraFrame(m.state.camera, box.width, box.height), at = p => { const q = f.project(p); return [box.left + q.x, box.top + q.y]; };
      const {completeSkin} = await import('/src/modeler/armature.mjs'), chest = m.model.bones.find(b => b.name === 'Chest').id;
      const torso = m.model.parts.find(q => q.name === 'Torso');
      window.chestOn = part => { const skin = completeSkin(m.model, part); return part.mesh.verts.map((_, v) => skin[v]?.find(([b]) => b === chest)?.[1] ?? 0); };
      window.coverStart = {torso: chestOn(torso), sleeve: chestOn(sleeve)};
      window.coverChanged = () => { const now = {torso: chestOn(torso), sleeve: chestOn(sleeve)}, was = coverStart; window.coverStart = now;
        return Object.fromEntries(['torso', 'sleeve'].map(k => [k, now[k].filter((w, i) => Math.abs(w - was[k][i]) > 1e-4).length])); };
      // The stroke stays inside the box's outline on screen.
      return {from: at([-.1, 1.2, .45]), to: at([.1, 1.2, .45]), torso: torso.id};
    });
    const stroke = async ctrl => { if (ctrl) await page.keyboard.down('Control'); await page.mouse.move(...setup.from); await page.mouse.down(); await page.mouse.move(...setup.to, {steps: 10}); await page.mouse.up(); if (ctrl) await page.keyboard.up('Control'); await page.evaluate(() => wait(50)); };
    await page.evaluate(id => { m.state.parts.clear(); m.state.parts.add(id); m.refresh(); }, setup.torso);
    await stroke();
    const highlighted = await page.evaluate(() => coverChanged());
    assert.ok(highlighted.torso > 0 && highlighted.sleeve === 0, `with the chest highlighted, the box in front neither hides it nor is painted (${JSON.stringify(highlighted)})`);
    // (Ctrl paints the other way: the box starts all on the chest, so taking weight off shows it was painted.)
    await page.evaluate(() => { m.state.parts.clear(); m.refresh(); });
    await stroke(true);
    const all = await page.evaluate(() => coverChanged());
    assert.ok(all.sleeve > 0, `with nothing highlighted, the box in front takes the paint (${JSON.stringify(all)})`);
    const steps = await page.evaluate(() => m.state.undo.length - coverUndo);
    assert.equal(steps, 2, 'one undo step a stroke');
    await page.evaluate(async () => { while (m.state.undo.length > coverUndo) { press('z', {ctrlKey: true}); await wait(30); }
      // Undoing the first stroke brings back the highlight it was made with.
      m.model.parts.splice(m.model.parts.indexOf(sleeve), 1); m.state.parts.clear(); m.state.brush.radius = radiusWas; m.state.cache.clear(); m.refresh(); await wait(30); });
  });
  await step('Gradient Linear and Radial fade back to the weights already there; This piece only; the Weights tools (Invert, Clean, Quantize, Mirror)', async () => {
    const setup = await page.evaluate(async () => {
      m.setView('front'); m.state.camera.target = [0, 1.2, 0]; m.state.camera.dist = 1.6; m.refresh(); await wait(50);
      const box = document.querySelector('.modeler canvas').getBoundingClientRect(), {cameraFrame} = await import('/src/modeler/viewport.mjs');
      const f = cameraFrame(m.state.camera, box.width, box.height), {objectTransform} = await import('/src/modeler/mesh.mjs');
      const {completeSkin} = await import('/src/modeler/armature.mjs'), chest = m.model.bones.find(b => b.name === 'Chest').id;
      window.gradientScreen = p => { const q = f.project(p); return {x: q.x, y: q.y}; };
      window.torsoPoints = () => { const p = m.model.parts.find(q => q.name === 'Torso'), to = objectTransform(p); return p.mesh.verts.map(v => gradientScreen(to(v))); };
      window.skinOf = name => { const p = m.model.parts.find(q => q.name === name), skin = completeSkin(m.model, p); return p.mesh.verts.map((_, v) => skin[v] ?? []); };
      window.chestOf = name => skinOf(name).map(pairs => pairs.find(([b]) => b === chest)?.[1] ?? 0);
      tool('gradient').click(); await wait(20);
      const bar = document.querySelector('.modeler-paint-bar'), pieceOnly = [...bar.querySelectorAll('button')].find(b => b.textContent.trim() === 'This piece only');
      const types = [...bar.querySelector('[data-gradient-type]').options].map(o => o.value), falloff = [...bar.querySelectorAll('.modeler-paint-field')].some(l => l.textContent.startsWith('Falloff'));
      const at = p => { const q = gradientScreen(p); return [box.left + q.x, box.top + q.y]; };
      return {types, falloff, pieceOnly: pieceOnly?.getAttribute('aria-pressed'), left: at([-.16, 1.12, .14]), right: at([.14, 1.12, .14]), mid: at([0, 1.12, .14]), box: [box.left, box.top]};
    });
    assert.deepEqual(setup.types, ['linear', 'radial']);
    assert.ok(setup.falloff, 'Gradient shows Falloff');
    assert.equal(setup.pieceOnly, 'true', 'This piece only is on by default (as Gradient and Fill always worked)');
    const gradient = async (type, from, to) => {
      await page.evaluate(t => { const s = document.querySelector('.modeler-paint-bar [data-gradient-type]'); s.value = t; s.dispatchEvent(new Event('change', {bubbles: true})); m.state.brush.value = 1; window.gradientStart = chestOf('Torso'); }, type);
      await page.mouse.move(...from); await page.mouse.down(); await page.mouse.move(...to, {steps: 6}); await page.mouse.up();
      return page.evaluate(async ([type, a, b]) => {
        await wait(50);
        const {gradientFactor} = await import('/src/modeler/weight-tools.mjs'), now = chestOf('Torso'), was = gradientStart, pts = torsoPoints();
        const out = {changed: 0, keptPast: true, full: true, between: true, past: 0, start: 0};
        pts.forEach((s, i) => {
          const t = gradientFactor(type, s, a, b);
          if (Math.abs(now[i] - was[i]) > 1e-4) out.changed++;
          if (t >= 1) { out.past++; if (Math.abs(now[i] - was[i]) > 1e-4) out.keptPast = false; }
          else if (t <= 0) { out.start++; if (Math.abs(now[i] - 1) > 2e-3) out.full = false; }
          else if (now[i] < was[i] - 1e-4 || now[i] > 1 + 1e-6) out.between = false;
        });
        press('z', {ctrlKey: true}); await wait(40);
        out.undone = chestOf('Torso').every((x, i) => Math.abs(x - was[i]) < 1e-9);
        return out;
      }, [type, {x: from[0] - setup.box[0], y: from[1] - setup.box[1]}, {x: to[0] - setup.box[0], y: to[1] - setup.box[1]}]);
    };
    const linear = await gradient('linear', setup.left, setup.right), radial = await gradient('radial', setup.mid, setup.right);
    for (const [name, r] of [['Linear', linear], ['Radial', radial]]) {
      assert.ok(r.changed > 0 && r.past > 0, `${name} changed points and left some past its end (${JSON.stringify(r)})`);
      assert.ok(r.keptPast, `${name}: points at or past the end keep their weights (no seam)`);
      assert.ok(r.full, `${name}: points at the start get all of Amount`);
      assert.ok(r.between, `${name}: points between go part of the way, from their own weight towards Amount`);
      assert.ok(r.undone, `${name}: one undo step`);
    }
    // This piece only off: Fill sets the whole model, every part alike (Amount 1: all Chest).
    const fill = await page.evaluate(async () => {
      tool('fill').click(); await wait(20);
      [...document.querySelectorAll('.modeler-paint-bar button')].find(b => b.textContent.trim() === 'This piece only').click(); await wait(20);
      m.state.brush.value = 1;
      const names = [...new Set(m.model.parts.filter(q => q.visible !== false && q.mesh.faces.length).map(q => q.name))], was = Object.fromEntries(names.map(n => [n, chestOf(n)]));
      [...document.querySelectorAll('.modeler-paint-bar button')].find(b => b.textContent.trim() === 'Fill the whole model').click(); await wait(50);
      const changed = names.filter(n => chestOf(n).some((x, i) => Math.abs(x - was[n][i]) > 1e-4));
      const out = {changed, all: changed.every(n => chestOf(n).every(x => x > .999)), parts: names.length};
      press('z', {ctrlKey: true}); await wait(40);
      out.undone = names.every(n => chestOf(n).every((x, i) => Math.abs(x - was[n][i]) < 1e-9));
      [...document.querySelectorAll('.modeler-paint-bar button')].find(b => b.textContent.trim() === 'This piece only').click(); await wait(20);
      m.state.brush.value = 1;
      return out;
    });
    assert.ok(fill.changed.length >= 5, `with This piece only off, Fill reaches the whole model, not one piece (${JSON.stringify(fill)})`);
    assert.ok(fill.all, 'every part it reached is all Chest now');
    assert.ok(fill.undone, 'one undo step puts it all back');
    // The Weights tools in the Weight painting panel, each one undo step. Juniper's torso is symmetric, so first a
    // linear gradient (kept, then undone at the end) makes its left side lean on Chest for Mirror to have work.
    const start = await page.evaluate(async () => { tool('gradient').click(); await wait(20); const s = document.querySelector('.modeler-paint-bar [data-gradient-type]'); s.value = 'linear'; s.dispatchEvent(new Event('change', {bubbles: true})); m.state.brush.value = 1; return {skin: skinOf('Torso'), undo: m.state.undo.length}; });
    await page.mouse.move(...setup.right); await page.mouse.down(); await page.mouse.move(...setup.mid, {steps: 6}); await page.mouse.up();
    const tools = await page.evaluate(async () => {
      const steps = {}, run = async name => { const before = m.state.undo.length; document.querySelector(`[data-weight-tool="${name}"]`).click(); await wait(60); steps[name] = (steps[name] ?? 0) + m.state.undo.length - before; };
      const undo = async () => { press('z', {ctrlKey: true}); await wait(40); };
      const names = [...document.querySelectorAll('[data-weight-tool]')].map(b => b.dataset.weightTool);
      const was = chestOf('Torso'), all = skinOf('Torso'), out = {names, steps};
      await run('quantize');
      out.quantized = chestOf('Torso').every(x => Math.abs(x * 4 - Math.round(x * 4)) < 2e-3);
      out.quantizeChanged = chestOf('Torso').some((x, i) => Math.abs(x - was[i]) > 1e-4);
      await undo(); out.quantizeUndone = chestOf('Torso').every((x, i) => Math.abs(x - was[i]) < 1e-9);
      await run('invert');
      out.inverted = chestOf('Torso').every((x, i) => Math.abs(x - (1 - was[i])) < 2e-3);
      await undo();
      await run('clean');
      out.cleaned = skinOf('Torso').every(pairs => pairs.every(([, w]) => w > .01));
      await undo();
      const sel = document.querySelector('[data-mirror-way]'); out.ways = [...sel.options].map(o => o.value);
      await run('mirror'); const once = skinOf('Torso'); await run('mirror');
      const key = list => list.map(pairs => [...pairs].sort((a, b) => a[0] - b[0]).map(([b, w]) => `${b}:${w.toFixed(4)}`).join(',')).join('|');
      out.mirrorBack = key(skinOf('Torso')) === key(all);
      out.mirrorChanged = key(once) !== key(all);
      await undo(); await undo();
      out.allUndone = key(skinOf('Torso')) === key(all);
      return out;
    });
    const end = await page.evaluate(async start => { press('z', {ctrlKey: true}); await wait(40); const key = list => JSON.stringify(list); return {back: key(skinOf('Torso')) === key(start.skin), undo: m.state.undo.length - start.undo, mode: m.state.mode}; }, start);
    assert.deepEqual(end, {back: true, undo: 0, mode: 'bones'}, 'undoing the lopsided gradient puts the torso back, nothing more');
    assert.deepEqual(tools.names, ['invert', 'clean', 'levels', 'quantize', 'mirror']);
    assert.deepEqual(tools.ways, ['swap', 'leftToRight', 'rightToLeft']);
    assert.ok(tools.quantized && tools.quantizeChanged && tools.quantizeUndone, `Quantize rounds Chest to quarters, and undoes (${JSON.stringify(tools)})`);
    assert.ok(tools.inverted, 'Invert turns Chest around');
    assert.ok(tools.cleaned, 'Clean leaves no weight at or below 0.01');
    assert.ok(tools.mirrorChanged, 'Mirror (Swap sides) moves the lopsided weights to the other side');
    assert.ok(tools.mirrorBack, 'Mirror (Swap sides) twice is where it began');
    assert.deepEqual(tools.steps, {quantize: 1, invert: 1, clean: 1, mirror: 2}, 'each tool that changes something is one undo step');
    assert.ok(tools.allUndone, 'and undoes step by step');
    await page.evaluate(() => preset('add'));
  });
  await step('Vertex groups: the list with locks; a group without a bone is added, painted as a mask (bones untouched), renamed, locked and removed', async () => {
    const setup = await page.evaluate(async () => {
      m.setView('front'); m.state.camera.target = [0, 1.2, 0]; m.state.camera.dist = 1.6; m.refresh(); await wait(50);
      const {completeSkin} = await import('/src/modeler/armature.mjs');
      window.torsoSkin = () => { const p = m.model.parts.find(q => q.name === 'Torso'), skin = completeSkin(m.model, p); return p.mesh.verts.map((_, v) => skin[v] ?? []); };
      window.groupRows = () => [...document.querySelectorAll('.modeler-group-list [data-group]')].map(b => ({id: Number(b.dataset.group), name: b.textContent.trim(), active: b.getAttribute('aria-current') === 'true'}));
      window.groupButton = text => [...document.querySelectorAll('.modeler button')].find(b => b.textContent.trim() === text);
      const rows = groupRows(), undo = m.state.undo.length, before = torsoSkin();
      groupButton('Add group').click(); await wait(50);
      const added = groupRows().at(-1), steps = m.state.undo.length - undo;
      window.maskId = added.id;
      if (!m.state.brush.on) groupButton('Paint weights').click();
      await wait(50); preset('add'); m.state.brush.strength = 1; await wait(20);
      const box = document.querySelector('.modeler canvas').getBoundingClientRect(), {cameraFrame} = await import('/src/modeler/viewport.mjs');
      const f = cameraFrame(m.state.camera, box.width, box.height), at = p => { const q = f.project(p); return [box.left + q.x, box.top + q.y]; };
      window.maskBefore = before;
      return {rows: rows.length, bones: m.model.bones.length, added, steps, hint: [...document.querySelectorAll('.modeler-hint')].some(p => p.textContent.startsWith('Paint Group:')), bar: document.querySelector('.modeler-paint-bone')?.textContent.trim(),
        from: at([-.12, 1.15, .14]), to: at([.12, 1.15, .14])};
    });
    assert.equal(setup.rows, setup.bones, 'a group for every bone');
    assert.deepEqual({name: setup.added.name, active: setup.added.active, steps: setup.steps}, {name: 'Group', active: true, steps: 1}, 'Add group: a new active group, one undo step');
    assert.ok(setup.hint, 'the Weight painting section paints the group');
    assert.equal(setup.bar, 'Group', 'the paint bar names it');
    await page.mouse.move(...setup.from); await page.mouse.down(); await page.mouse.move(...setup.to, {steps: 10}); await page.mouse.up();
    const painted = await page.evaluate(async () => {
      await wait(50);
      const now = torsoSkin(), mask = now.filter(pairs => pairs.some(([g, w]) => g === maskId && w > .01)).length;
      const of = (pairs, id) => pairs.find(([g]) => g === id)?.[1] ?? 0, bones = new Set(m.model.bones.map(b => b.id));
      const bonesKept = now.every((pairs, v) => [...new Set([...pairs, ...maskBefore[v]].map(([g]) => g))].filter(g => bones.has(g)).every(g => Math.abs(of(pairs, g) - of(maskBefore[v], g)) < 1e-4));
      // Rename, then lock: painting stops; then remove: its weights go.
      const name = document.querySelector('[data-group-name]'); name.value = 'Belly mask'; name.dispatchEvent(new Event('change', {bubbles: true})); await wait(40);
      const renamed = groupRows().find(r => r.id === maskId)?.name;
      document.querySelector(`[data-group-lock="${maskId}"]`).click(); await wait(40);
      const locked = {pressed: document.querySelector(`[data-group-lock="${maskId}"]`).getAttribute('aria-pressed'), hint: [...document.querySelectorAll('.modeler-hint')].some(p => p.textContent.includes('Belly mask') && /locked/i.test(p.textContent))};
      document.querySelector(`[data-group-lock="${maskId}"]`).click(); await wait(40);
      const undo = m.state.undo.length;
      groupButton('Remove group').click(); await wait(50);
      const removed = {gone: !groupRows().some(r => r.id === maskId), weights: torsoSkin().every(pairs => !pairs.some(([g]) => g === maskId)), steps: m.state.undo.length - undo};
      press('z', {ctrlKey: true}); await wait(40);
      const back = torsoSkin().filter(pairs => pairs.some(([g, w]) => g === maskId && w > .01)).length;
      // Picking a bone's group selects the bone.
      const chest = m.model.bones.find(b => b.name === 'Chest').id;
      document.querySelector(`.modeler-group-list [data-group="${chest}"]`).click(); await wait(40);
      return {mask, bonesKept, renamed, locked, removed, back, chestSelected: m.state.bones.size === 1 && m.state.bones.has(chest)};
    });
    assert.ok(painted.mask > 0, 'the stroke painted the mask');
    assert.ok(painted.bonesKept, 'and left every bone weight as it was');
    assert.equal(painted.renamed, 'Belly mask');
    assert.equal(painted.locked.pressed, 'true', 'the lock icon shows it locked');
    assert.ok(painted.locked.hint, 'a locked group can\'t be painted');
    assert.deepEqual(painted.removed, {gone: true, weights: true, steps: 1}, 'Remove group takes it and its weights, one undo step');
    assert.equal(painted.back, painted.mask, 'undo brings the group and its weights back');
    assert.ok(painted.chestSelected, 'clicking a bone\'s group selects the bone');
    await page.evaluate(async () => { press('z', {ctrlKey: true}); await wait(30); });
  });
  await step('Weights: Gradient fades a bone along one piece, Ctrl+X fills the piece under the pointer, Shift+X samples, F sizes the brush', async () => {
    const setup = await page.evaluate(async () => {
      const fore = m.model.bones.find(b => b.name === 'LowerArm.L'); m.state.bones = new Set([fore.id]); m.state.parts = new Set(); m.refresh(); await wait(100);
      if (!m.state.brush?.on) button('Paint weights').click();
      // The forearm is all LowerArm.L: a gradient of Amount 0 takes it off from the line's start, fading back to it.
      await wait(50); tool('gradient').click(); m.state.brush.value = 0; await wait(50);
      const box = document.querySelector('.modeler canvas').getBoundingClientRect(), {cameraFrame} = await import('/src/modeler/viewport.mjs');
      const f = cameraFrame(m.state.camera, box.width, box.height), at = p => { const q = f.project(p); return [box.left + q.x, box.top + q.y]; };
      const lerp = k => fore.head.map((v, i) => v + (fore.tail[i] - v) * k);
      window.paintedOn = name => Object.keys(m.model.parts.find(p => p.name === name)?.mesh.vdata?.skin ?? {}).length;
      return {from: at(lerp(.2)), to: at(lerp(1.6)), undo: m.state.undo.length, parts: m.model.parts.map(p => [p.name, paintedOn(p.name)])};
    });
    await page.mouse.move(...setup.from); await page.mouse.down(); await page.mouse.move(...setup.to, {steps: 4}); await page.mouse.up();
    const gradient = await page.evaluate(async () => { await wait(100); return {steps: m.state.undo.length, parts: m.model.parts.map(p => [p.name, paintedOn(p.name)])}; });
    const changed = gradient.parts.filter(([name, n]) => n !== setup.parts.find(([x]) => x === name)[1]).map(([name]) => name);
    assert.equal(gradient.steps - setup.undo, 1, 'one undo step');
    assert.equal(changed.length, 1, `only the piece the line starts on changes (${changed})`);
    // F, then a click 70 pixels out: the brush is 70 pixels.
    await page.mouse.move(...setup.from); await page.evaluate(() => press('f')); await page.mouse.move(setup.from[0] + 70, setup.from[1]); await page.mouse.down(); await page.mouse.up();
    const resized = await page.evaluate(() => m.state.brush.radius);
    assert.ok(Math.abs(resized - 70) <= 2, `brush ${resized}`);
    // Shift+X at the line's start samples what the gradient put there (its Amount, 0); Ctrl+X with Amount 0 empties
    // the piece (the sleeve the line started on), in one step.
    await page.mouse.move(...setup.from);
    const fill = await page.evaluate(async name => {
      m.state.brush.value = .5; press('X', {shiftKey: true}); const sampled = m.state.brush.value;
      m.state.brush.value = 0; const before = m.state.undo.length; press('x', {ctrlKey: true}); await wait(100);
      const {partWeights} = await import('/src/modeler/armature.mjs'), {evaluatePart} = await import('/src/modeler/model.mjs');
      const fore = m.model.bones.find(b => b.name === 'LowerArm.L'), piece = m.model.parts.find(p => p.name === 'Forearm');
      const mesh = evaluatePart(piece), w = partWeights(m.model, mesh, piece);
      let most = 0; for (let v = 0; v < mesh.verts.length; v++) if (mesh.verts[v][0] > 0) for (let k = 0; k < 4; k++) if (w.bones[v * 4 + k] === fore.id) most = Math.max(most, w.weights[v * 4 + k]);
      return {sampled, steps: m.state.undo.length - before, most};
    }, changed[0]);
    assert.deepEqual({...fill, most: fill.most < .01}, {sampled: 0, steps: 1, most: true});
  });
  await step('Weights: Paint only selected points: clicks pick points, Ctrl+X sets just those, a skeleton file loads back', async () => {
    const setup = await page.evaluate(async () => {
      const fore = m.model.bones.find(b => b.name === 'LowerArm.L'); m.state.bones = new Set([fore.id]); m.refresh(); await wait(50);
      if (!m.state.brush?.on) button('Paint weights').click();
      await wait(50); tool('select').click(); await wait(50);
      // Two points of the Forearm, on screen.
      const canvas = document.querySelector('.modeler canvas').getBoundingClientRect(), {cameraFrame} = await import('/src/modeler/viewport.mjs');
      const f = cameraFrame(m.state.camera, canvas.width, canvas.height), {objectTransform} = await import('/src/modeler/mesh.mjs');
      const q = m.model.parts.find(p => p.name === 'Forearm'), to = objectTransform(q);
      const onScreen = w => { const s = f.project(w); return s.ok && s.x > 40 && s.y > 40 && s.x < canvas.width - 40 && s.y < canvas.height - 40; };
      const front = q.mesh.verts.map((v, i) => [i, to(v)]).filter(([, w]) => w[2] > 0 && Math.abs(w[0]) > .01 && onScreen(w)).sort((a, b) => b[1][2] - a[1][2]).slice(0, 2);
      return {points: front.map(([, w]) => { const s = f.project(w); return [canvas.left + s.x, canvas.top + s.y]; }), undo: m.state.undo.length};
    });
    await page.mouse.click(...setup.points[0]);
    await page.keyboard.down('Shift'); await page.mouse.click(...setup.points[1]); await page.keyboard.up('Shift');
    const picked = await page.evaluate(() => m.state.paintPoints.size);
    assert.equal(picked, 2, 'a click picks a point, Shift+click adds one');
    const filled = await page.evaluate(async () => {
      m.state.brush.value = .5; m.state.brush.mirror = false; press('x', {ctrlKey: true}); await wait(100);
      const q = m.model.parts.find(p => p.name === 'Forearm'), fore = m.model.bones.find(b => b.name === 'LowerArm.L');
      const skin = q.mesh.vdata?.skin ?? {}, set = Object.entries(skin).filter(([, pairs]) => pairs.some(([b, w]) => b === fore.id && Math.abs(w - .5) < 1e-6) || pairs.some(([b, w]) => Math.abs(w - .5) < 1e-6));
      return {steps: m.state.undo.length, halves: set.length};
    });
    assert.equal(filled.steps - setup.undo, 1);
    assert.equal(filled.halves, 2, 'exactly the two picked points (or their source points) take the Amount');
    // Save the skeleton's file, change a bone, load the file back: the bone returns, painted points keep their weights.
    const loaded = await page.evaluate(async () => {
      const {skeletonFile} = await import('/src/modeler/skeleton-file.mjs'), text = JSON.stringify(skeletonFile(m.model));
      const fore = m.model.bones.find(b => b.name === 'LowerArm.L'), was = fore.head.slice(); fore.head[1] += .2; m.refresh();
      m.loadSkeletonData(text); await wait(100); button('Load skeleton…')?.click(); await wait(100);
      const back = m.model.bones.find(b => b.name === 'LowerArm.L'), q = m.model.parts.find(p => p.name === 'Forearm');
      return {same: back.id === fore.id && back.head.every((v, i) => Math.abs(v - was[i]) < 1e-9), painted: Object.keys(q.mesh.vdata?.skin ?? {}).length};
    });
    assert.ok(loaded.same, 'the bone comes back where the file has it, with the same id');
    assert.ok(loaded.painted >= 2, 'and the painted points keep their weights');
    await page.evaluate(() => { preset('add'); const only = document.querySelector('.modeler-paint-bar [aria-label="Picked only"]'); if (only?.getAttribute('aria-pressed') === 'true') only.click(); });
  });
  await step('Pose: dragging a bone bends the model, changes nothing, and Stop posing puts it back', async () => {
    const setup = await page.evaluate(async () => {
      if (m.state.brush?.on) { m.state.brush.on = false; m.refresh(); }
      m.state.camera.target = [0, 1, 0]; m.state.camera.dist = 2.6; m.refresh();
      const fore = m.model.bones.find(b => b.name === 'LowerArm.L'); window.restBones = JSON.stringify(m.model.bones);
      button('Pose').click(); await wait(100);
      const box = document.querySelector('.modeler canvas').getBoundingClientRect(), {cameraFrame} = await import('/src/modeler/viewport.mjs');
      const f = cameraFrame(m.state.camera, box.width, box.height), at = p => { const q = f.project(p); return [box.left + q.x, box.top + q.y]; };
      const head = at(fore.head), mid = at(fore.head.map((v, k) => (v + fore.tail[k]) / 2)), r = Math.hypot(mid[0] - head[0], mid[1] - head[1]);
      return {from: mid, to: [head[0] + r, head[1] - r * .2], undo: m.state.undo.length};
    });
    await page.mouse.move(...setup.from); await page.mouse.down(); await page.mouse.move(...setup.to, {steps: 8}); await page.mouse.up();
    const result = await page.evaluate(async () => {
      await wait(100);
      const {poseFrames, posedBy} = await import('/src/modeler/pose.mjs');
      const fore = m.model.bones.find(b => b.name === 'LowerArm.L'), end = posedBy(poseFrames(m.model, m.state.pose), fore.id, fore.tail);
      const swung = Math.hypot(end[0] - fore.tail[0], end[1] - fore.tail[1]) > .1;
      press('g'); await wait(50); const blocked = !m.state.modal;
      const unchanged = JSON.stringify(m.model.bones) === restBones, steps = m.state.undo.length;
      button('Stop posing').click(); await wait(100);
      return {swung, blocked, unchanged, steps, back: !m.state.posing && m.state.pose.size === 0};
    });
    assert.deepEqual({...result, steps: result.steps - setup.undo}, {swung: true, blocked: true, unchanged: true, steps: 0, back: true});
  });
  await step('Pose: the weight brush paints the bent model where it is drawn, not where it rests', async () => {
    const setup = await page.evaluate(async () => {
      m.setMode('bones'); m.state.parts = new Set(); m.state.camera.target = [0, 1, 0]; m.state.camera.dist = 2.6; m.setView('front'); m.refresh(); await wait(50);
      const {turnBone, axisAngle, poseFrames, posedBy, posedPoint} = await import('/src/modeler/pose.mjs'), {partWeights} = await import('/src/modeler/armature.mjs');
      const M = await import('/src/modeler/mesh.mjs'), fore = m.model.bones.find(b => b.name === 'LowerArm.L');
      button('Pose').click(); await wait(100);
      // The forearm swung a quarter turn up, so where it is drawn is far from where it rests.
      m.state.pose = turnBone(m.model, m.state.pose, fore.id, axisAngle([0, 0, 1], Math.PI / 2)); m.state.bones = new Set([fore.id]); m.state.cache.clear(); m.refresh(); await wait(100);
      button('Paint weights').click(); await wait(50); preset('set'); m.state.brush.value = .5; m.state.brush.strength = 1; window.radiusWas = m.state.brush.radius; m.state.brush.radius = 30;
      const box = document.querySelector('.modeler canvas').getBoundingClientRect(), {cameraFrame} = await import('/src/modeler/viewport.mjs');
      const f = cameraFrame(m.state.camera, box.width, box.height), screen = p => { const q = f.project(p); return [box.left + q.x, box.top + q.y]; };
      // The hand rides on the forearm: it is drawn up where the forearm points now.
      const hand = m.model.bones.find(b => b.name === 'Hand.L'), frames = poseFrames(m.model, m.state.pose), along = t => hand.head.map((v, k) => v + (hand.tail[k] - v) * t), mid = along(.5);
      // Every point of every part: where it is drawn now, on screen, and its forearm weight.
      window.poseWeights = () => m.model.parts.flatMap(p => { const cage = M.transformMesh(p.mesh, M.objectMatrix(p)), skin = partWeights(m.model, cage, p, {cage: true});
        return cage.verts.map((at, v) => { let w = 0; for (let k = 0; k < 4; k++) if (skin.bones[v * 4 + k] === fore.id) w += skin.weights[v * 4 + k];
          return {w, drawn: screen(posedPoint(frames, skin, v, at)), rest: screen(at)}; }); });
      window.poseStart = poseWeights();
      return {at: screen(posedBy(frames, hand.id, mid)), rest: screen(mid), from: screen(posedBy(frames, hand.id, along(.2))), to: screen(posedBy(frames, hand.id, along(.8))), undo: m.state.undo.length};
    });
    assert.ok(Math.hypot(setup.at[0] - setup.rest[0], setup.at[1] - setup.rest[1]) > 60, 'the hand is drawn well away from its rest place');
    // A stroke along the drawn hand.
    await page.mouse.move(...setup.from); await page.mouse.down(); await page.mouse.move(...setup.to, {steps: 12}); await page.mouse.up();
    const result = await page.evaluate(async ({from, to}) => {
      await wait(100);
      // (Set to a half: whatever earlier steps left on the forearm, a painted point changes.)
      const now = poseWeights(), changed = now.filter((p, i) => Math.abs(p.w - poseStart[i].w) > 1e-4);
      // How far a point is drawn from the stroke's line: within the brush's 30 px, give or take a pixel.
      const off = ([x, y]) => { const dx = to[0] - from[0], dy = to[1] - from[1], t = Math.max(0, Math.min(1, ((x - from[0]) * dx + (y - from[1]) * dy) / (dx * dx + dy * dy))); return Math.hypot(x - from[0] - dx * t, y - from[1] - dy * t); };
      const far = changed.filter(p => off(p.drawn) > 32).length;
      const steps = m.state.undo.length; press('z', {ctrlKey: true}); await wait(100);
      m.state.brush.radius = radiusWas; button('Stop painting')?.click(); await wait(50); button('Stop posing')?.click(); await wait(100);
      return {changed: changed.length, far, steps};
    }, setup);
    assert.ok(result.changed > 0, `points under the brush were painted (${JSON.stringify(result)})`);
    assert.equal(result.far, 0, `and only points drawn under it (${JSON.stringify(result)})`);
    assert.equal(result.steps - setup.undo, 1);
  });
  await step('Preserve volume: unticking it is one undo step, changes the Pose preview, and reaches the stage mesh', async () => {
    const result = await page.evaluate(async () => {
      m.setMode('bones'); m.refresh(); await wait(50);
      const box = () => document.querySelector('[data-preserve-volume]'), undo = m.state.undo.length;
      const {modelToFigure} = await import('/src/modeler/export-figure.mjs'), {poseFrames, posedMesh, axisAngle} = await import('/src/modeler/pose.mjs');
      const {partWeights, skinningMethod} = await import('/src/modeler/armature.mjs'), {evaluatePart} = await import('/src/modeler/model.mjs');
      const spine = m.model.bones.find(b => b.name === 'Spine'), torso = m.model.parts.find(p => p.name === 'Torso'), mesh = evaluatePart(torso);
      const frames = poseFrames(m.model, new Map([[spine.id, axisAngle([1, 0, 0], 1.2)]])), skin = partWeights(m.model, mesh, torso);
      const bent = () => posedMesh(mesh, skin, frames, skinningMethod(m.model)).verts;
      const on = {checked: box().checked, mesh: modelToFigure(m.model).figure._styk.spatialMesh.skinning, shape: bent()};
      box().click(); await wait(50);
      const off = {checked: box().checked, stored: m.model.preserveVolume, steps: m.state.undo.length - undo, mesh: modelToFigure(m.model).figure._styk.spatialMesh.skinning, shape: bent()};
      const moved = Math.max(...on.shape.map((p, i) => Math.hypot(...p.map((v, k) => v - off.shape[i][k]))));
      box().click(); await wait(50);
      return {on: [on.checked, on.mesh ?? 'dual-quaternion'], off: [off.checked, off.stored, off.steps, off.mesh], moved: moved > .001, back: [box().checked, m.model.preserveVolume]};
    });
    assert.deepEqual(result, {on: [true, 'dual-quaternion'], off: [false, false, 1, 'linear'], moved: true, back: [true, undefined]});
  });
  await step('Weight options: Lock weights, Auto Normalize, Multi-Paint with Shift+click, Lock relative, Normalize all', async () => {
    const spot = await page.evaluate(async () => {
      if (m.state.posing) { button('Stop posing').click(); await wait(50); }
      m.setMode('bones'); m.state.parts = new Set();
      const bone = n => m.model.bones.find(b => b.name === n), chest = bone('Chest'), spine = bone('Spine');
      m.state.bones = new Set([chest.id]); m.refresh(); await wait(50);
      // Lock weights (Bone panel): one undo step, and painting the locked bone is off.
      const undo = m.state.undo.length;
      document.querySelector('[data-lock-weights]').click(); await wait(50);
      const locked = [m.model.groups.find(g => g.id === chest.id)?.lock === true, m.state.undo.length - undo];
      // Locked: the panel says so instead of offering Paint weights.
      const refused = !button('Paint weights') && /weights locked/.test(document.querySelector('.modeler-props, .modeler').textContent);
      document.querySelector('[data-lock-weights]').click(); await wait(50);
      if (!m.state.brush?.on) { button('Paint weights').click(); await wait(50); }
      const bar = () => [...document.querySelectorAll('.modeler-paint-bar .modeler-paint-toggle')];
      const toggle = label => bar().find(b => b.getAttribute('aria-label') === label);
      // Auto Normalize: saved with the model when off, one undo step.
      toggle('Auto Normalize').click(); await wait(50);
      const normalizeOff = [m.model.weightPaint?.autoNormalize, toggle('Auto Normalize').getAttribute('aria-pressed')];
      toggle('Auto Normalize').click(); await wait(50);
      // Multi-Paint: Shift+click on a bone adds it; the bar names both.
      toggle('Multi-Paint').click(); await wait(50);
      // Where the Spine bone shows, for a real Shift+click.
      m.setView('front'); m.state.camera.target = [0, 1.1, 0]; m.state.camera.dist = 1.6; m.refresh(); await wait(100);
      const box = document.querySelector('.modeler canvas').getBoundingClientRect(), {cameraFrame} = await import('/src/modeler/viewport.mjs');
      const f = cameraFrame(m.state.camera, box.width, box.height), q = f.project(spine.head.map((v, k) => (v + spine.tail[k]) / 2));
      window.weightOptions = {locked, refused, normalizeOff};
      return [box.left + q.x, box.top + q.y];
    });
    await page.keyboard.down('Shift'); await page.mouse.click(...spot); await page.keyboard.up('Shift');
    const result = await page.evaluate(async () => {
      await wait(50);
      const bone = n => m.model.bones.find(b => b.name === n), chest = bone('Chest'), spine = bone('Spine');
      const bar = () => [...document.querySelectorAll('.modeler-paint-bar .modeler-paint-toggle')];
      const toggle = label => bar().find(b => b.getAttribute('aria-label') === label);
      const both = [m.state.brush.on && document.querySelector('.modeler-paint-bone').textContent];
      // Lock relative changes only the colours.
      const before = JSON.stringify(m.model);
      toggle('Lock relative').click(); await wait(50);
      const sameModel = JSON.stringify(m.model) === before;
      toggle('Lock relative').click(); toggle('Multi-Paint').click(); await wait(50);
      // Normalize all: one undo step, every painted point adds up to 1.
      const torso = m.model.parts.find(p => p.name === 'Torso');
      const {setStoredWeights} = await import('/src/modeler/weight-manager.mjs');
      setStoredWeights(torso.mesh, 0, [[chest.id, .3], [spine.id, .3]]);
      const steps = m.state.undo.length;
      button('Normalize all').click(); await wait(50);
      const sum = torso.mesh.vdata.skin[0].reduce((t, [, w]) => t + w, 0);
      return {...weightOptions, both, sameModel, normalized: [Math.abs(sum - 1) < 1e-9, m.state.undo.length - steps]};
    });
    assert.deepEqual(result, {locked: [true, 1], refused: true, normalizeOff: [false, 'false'], both: ['Spine + Chest'], sameModel: true, normalized: [true, 1]});
  });
  await step('Weight colours: blended per pixel with Blender\'s ramp, the same in WebGL and on the canvas, zero weights black', async () => {
    const result = await page.evaluate(async () => {
      const {paint, cameraFrame} = await import('/src/modeler/viewport.mjs'), {createDepthPass} = await import('/src/modeler/depth-pass.mjs');
      // A square facing a flat front camera: weight 0 down its left side, 1 down its right.
      const mesh = {verts: [[-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0]], faces: [{v: [0, 1, 2, 3], c: 0}]};
      const frame = cameraFrame({yaw: 0, pitch: 0, dist: 4, target: [0, 0, 0], ortho: true, fov: .7}, 200, 200);
      const draw = (depth, zeroBlack = false) => {
        const canvas = document.createElement('canvas'); canvas.width = canvas.height = 200;
        const ctx = canvas.getContext('2d', {willReadFrequently: true});
        paint(ctx, frame, [{mesh, palette: [[200, 200, 200]], partId: 1, weights: Float64Array.from([0, 1, 1, 0]), zeroBlack}], {showGrid: false, depth});
        const at = (x, y) => [...ctx.getImageData(x, y, 1, 1).data.slice(0, 3)];
        const q = frame.project([-1, 0, 0]), r = frame.project([1, 0, 0]), x = t => Math.round(q.x + (r.x - q.x) * t);
        return {left: at(x(.04), 100), quarter: at(x(.25), 100), middle: at(x(.5), 100), right: at(x(.96), 100)};
      };
      const depth = createDepthPass(), gl = draw(depth), flat = draw(null), black = draw(depth, true);
      const hue = ([r, g, b]) => (g > r + 60 && b > r + 60 && Math.abs(g - b) < 50 ? 'cyan' : b > g && b > r ? 'blue' : g > r && g > b ? 'green' : r > g && r > b ? 'red' : 'other');
      const close = (a, b) => a.every((v, k) => Math.abs(v - b[k]) <= 12);
      return {webgl: !depth.unavailable, gl: ['left', 'quarter', 'middle', 'right'].map(k => hue(gl[k])), flat: ['left', 'quarter', 'middle', 'right'].map(k => hue(flat[k])),
        same: ['left', 'quarter', 'middle', 'right'].every(k => close(gl[k], flat[k])), cyanQuarter: gl.quarter[1] > 100 && gl.quarter[2] > 100 && gl.quarter[0] < 40,
        blackLeft: black.left.every(v => v < 30), blackMiddle: hue(black.middle)};
    });
    assert.deepEqual(result, {webgl: true, gl: ['blue', 'cyan', 'green', 'red'], flat: ['blue', 'cyan', 'green', 'red'], same: true, cyanQuarter: true, blackLeft: true, blackMiddle: 'green'});
  });
  await step('Add Cylinder: Vertices, Radius, Depth and Cap fill type change it afterwards; one undo removes it; the next edit ends it', async () => {
    const result = await page.evaluate(async () => {
      if (m.state.posing) button('Stop posing')?.click();
      m.setMode('object'); m.addPrimitive('cylinder'); await wait(100);
      const p = m.model.parts.at(-1), panel = () => document.querySelector('.modeler-last-op');
      const labels = [...panel().querySelectorAll('label > span')].map(x => x.textContent);
      const set = (label, value) => { const field = [...panel().querySelectorAll('label')].find(l => l.querySelector('span')?.textContent === label).querySelector('input, select');
        field.value = String(value); field.dispatchEvent(new Event('change', {bubbles: true})); };
      set('Vertices', 8); await wait(50); set('Cap fill type', 'fan'); await wait(50); set('Depth', 2); await wait(50);
      const q = m.model.parts.find(x => x.id === p.id), shape = [q.mesh.verts.length, q.mesh.faces.length, Math.max(...q.mesh.verts.map(v => v[1]))];
      set('Cap fill type', 'none'); await wait(50);
      const open = m.model.parts.find(x => x.id === p.id).mesh.faces.length;
      const parts = m.model.parts.length; press('z', {ctrlKey: true}); await wait(100);
      const removed = parts - m.model.parts.length;
      m.addPrimitive('circle'); await wait(50); const had = Boolean(panel());
      press('g'); press('x'); keys('1'); press('Enter'); await wait(50);
      return {labels, shape, open, removed, valid: allValid(), had, closed: !panel()};
    });
    assert.deepEqual(result, {labels: ['Vertices', 'Radius', 'Depth', 'Cap fill type'], shape: [18, 24, 1], open: 8, removed: 1, valid: true, had: true, closed: true});
  });
  await step('Layers: new bones are loose, right-click groups and merges, a merged bone stays put, the origin drags', async () => {
    const result = await page.evaluate(async () => {
      if (m.state.posing) button('Stop posing')?.click();
      m.setMode('object'); m.state.parts = new Set(); m.refresh();
      button('Base character').click(); await wait(300);
      const layer = (kind, id) => document.querySelector(`.modeler-layer-${kind}[data-${kind}="${id}"]`);
      const menuItem = text => [...document.querySelectorAll('.modeler-popover button')].find(x => x.textContent.trim() === text);
      const rightClick = row => row.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, clientX: 120, clientY: 300}));
      // A folder from the + menu takes the selected parts (Ctrl+G does the same).
      m.state.parts = new Set(m.model.parts.slice(0, 2).map(q => q.id)); m.refresh();
      press('g', {ctrlKey: true}); await wait(100);
      const folder = m.model.folders?.at(-1), inFolder = m.model.parts.filter(q => q.folder === folder?.id).length;
      // Humanoid skeleton from the Skeleton layer's menu: every new bone is loose.
      rightClick(document.querySelector('.modeler-layer-skeleton')); await wait(50); menuItem('Humanoid skeleton').click(); await wait(500);
      button('Replace')?.click(); await wait(500);
      const loose = m.model.bones.every(b => b.state === 'loose');
      const shoulder = m.model.bones.find(b => b.name === 'Shoulder.L');
      rightClick(layer('bone', shoulder.id)); await wait(50); menuItem('Group to model').click(); await wait(200);
      const grouped = !('state' in shoulder);
      rightClick(layer('bone', shoulder.id)); await wait(50); menuItem('Merge to model').click(); await wait(200);
      const merged = shoulder.state === 'merged', head = shoulder.head.slice();
      m.state.bones = new Set([shoulder.id]); m.refresh(); press('g'); await wait(50);
      const locked = !m.state.modal && JSON.stringify(head) === JSON.stringify(shoulder.head);
      return {inFolder, loose, grouped, merged, locked, steps: m.state.undo.length};
    });
    assert.deepEqual({...result, steps: undefined}, {inFolder: 2, loose: true, grouped: true, merged: true, locked: true, steps: undefined});
    // Drag the orange origin dot in Front view.
    const dot = await page.evaluate(async () => {
      m.setView('front'); m.state.bones = new Set(); m.refresh(); await wait(100);
      const box = document.querySelector('.modeler canvas').getBoundingClientRect(), {cameraFrame} = await import('/src/modeler/viewport.mjs');
      const f = cameraFrame(m.state.camera, box.width, box.height), q = f.project([0, 0, 0]);
      return [box.left + q.x, box.top + q.y];
    });
    await page.mouse.move(...dot); await page.mouse.down(); await page.mouse.move(dot[0], dot[1] - 60, {steps: 6}); await page.mouse.up();
    const origin = await page.evaluate(async () => { await wait(100); const o = m.model.origin; press('z', {ctrlKey: true}); await wait(100); return {moved: o?.[1] > .1, undone: !m.model.origin}; });
    assert.deepEqual(origin, {moved: true, undone: true});
  });

  await step('E grows a bone from the clicked joint: from a bone\'s end as its child, from its start where it hangs', async () => {
    // A joint on screen (Front view) that only one bone has: its start (head) or its end (tail).
    const joint = end => page.evaluate(async end => {
      if (m.state.posing) button('Stop posing')?.click();
      m.setMode('bones'); m.setView('front'); m.state.bones = new Set(); m.refresh(); await wait(100);
      const key = p => p.map(v => v.toFixed(4)).join(), count = new Map();
      for (const b of m.model.bones) for (const q of [b.head, b.tail]) count.set(key(q), (count.get(key(q)) ?? 0) + 1);
      const bone = m.model.bones.find(b => count.get(key(b[end])) === 1 && b.parent);
      const box = document.querySelector('.modeler canvas').getBoundingClientRect(), {cameraFrame} = await import('/src/modeler/viewport.mjs');
      const q = cameraFrame(m.state.camera, box.width, box.height).project(bone[end]);
      return {id: bone.id, at: [box.left + q.x, box.top + q.y]};
    }, end);
    const grow = ({id}) => page.evaluate(async id => {
      const picked = {bone: [...m.state.bones].join(), end: m.state.boneEnd}, count = m.model.bones.length, steps = m.state.undo.length;
      press('e'); await wait(50); press('Enter'); await wait(100);
      const from = m.model.bones.find(b => b.id === id), made = m.model.bones.at(-1), along = [0, 1, 2].reduce((s, i) => s + (made.tail[i] - made.head[i]) * (from.tail[i] - from.head[i]), 0);
      const result = {picked, added: m.model.bones.length - count, steps: m.state.undo.length - steps, head: made.head, parent: made.parent, along: Math.sign(along), from: {head: from.head, tail: from.tail, id: from.id, parent: from.parent}};
      press('z', {ctrlKey: true}); await wait(100);
      return {...result, undone: m.model.bones.length === count};
    }, id);
    const start = await joint('head');
    await page.mouse.click(...start.at);
    const fromStart = await grow(start);
    assert.deepEqual(fromStart.picked, {bone: String(start.id), end: 'head'}, 'clicking the start joint picks it');
    assert.deepEqual({added: fromStart.added, steps: fromStart.steps, undone: fromStart.undone}, {added: 1, steps: 1, undone: true});
    assert.deepEqual(fromStart.head, fromStart.from.head, 'the new bone starts at the clicked joint');
    assert.equal(fromStart.parent, fromStart.from.parent, 'and hangs where the bone does');
    assert.equal(fromStart.along, -1, 'pointing away from the bone');
    const end = await joint('tail');
    await page.mouse.click(...end.at);
    const fromEnd = await grow(end);
    assert.deepEqual(fromEnd.picked, {bone: String(end.id), end: 'tail'});
    assert.deepEqual({head: fromEnd.head, parent: fromEnd.parent, along: fromEnd.along}, {head: fromEnd.from.tail, parent: fromEnd.from.id, along: 1}, 'from the end it continues the bone');
  });
  await step('Renaming in Layers: Enter keeps the name, Esc puts it back; a press outside a menu closes it', async () => {
    await page.evaluate(() => { m.setMode('object'); m.addPrimitive('cube'); });
    const row = page.locator('[data-part] .modeler-name').last();
    await row.dblclick(); await page.keyboard.press('Control+a'); await page.keyboard.type('Jacket'); await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(() => m.model.parts.at(-1).name), 'Jacket');
    assert.equal(await page.locator('.modeler-rename').count(), 0, 'the box is gone');
    await page.locator('[data-part] .modeler-name').last().dblclick(); await page.keyboard.type('Nope'); await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => m.model.parts.at(-1).name), 'Jacket', 'Esc keeps the old name');
    await page.evaluate(() => document.querySelector('.modeler-outliner .modeler-icon-button')?.click());
    assert.equal(await page.locator('.modeler-popover').count(), 1, 'the + menu opened');
    await page.locator('[data-part] .modeler-name').last().click();
    assert.equal(await page.locator('.modeler-popover').count(), 0, 'a press in Layers closed it');
  });

  await step('Paint mode: Unwrap and add a texture, a stroke paints what shows (X-ray the back too), one undo each', async () => {
    const at = await page.evaluate(async () => {
      if (m.state.posing) button('Stop posing')?.click();
      m.setMode('object'); m.state.parts = new Set();
      for (const q of m.model.parts) q.visible = false;
      m.refresh(); m.addPrimitive('sphere'); await wait(100);
      m.setMode('paint'); await wait(50);
      button('Unwrap and add a texture').click(); await wait(800);
      const q = m.model.parts.at(-1), v = q.mesh.verts, middle = [0, 1, 2].map(k => v.reduce((s, p) => s + p[k], 0) / v.length + (q.position?.[k] ?? 0));
      window.texelsOf = async (rgb, src) => {
        const img = new Image(); img.src = src; await img.decode();
        const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const g = c.getContext('2d'); g.drawImage(img, 0, 0);
        const d = g.getImageData(0, 0, c.width, c.height).data; let n = 0;
        for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - rgb[0]) < 8 && Math.abs(d[i + 1] - rgb[1]) < 8 && Math.abs(d[i + 2] - rgb[2]) < 8) n++;
        return n;
      };
      m.state.texBrush.colour = '#ff0000';
      return {centre: m.screenPoint(middle), textures: m.model.textures?.length ?? 0, src: m.model.textures.at(-1).src};
    });
    assert.equal(at.textures > 0, true, 'the sphere got a texture');
    const stroke = async (y) => {
      await page.mouse.move(at.centre.x - 50, y); await page.mouse.down();
      for (let i = 0; i <= 10; i++) await page.mouse.move(at.centre.x - 50 + i * 10, y);
      await page.mouse.up(); await page.waitForTimeout(300);
    };
    await stroke(at.centre.y);
    const painted = await page.evaluate(async () => {
      const red = await texelsOf([255, 0, 0], m.model.textures.at(-1).src);
      return {red, step: m.state.undo.at(-1).slice(0, 12)};
    });
    assert.ok(painted.red > 500, `the stroke painted the texture (${painted.red} texels)`);
    assert.equal(painted.step, '{"textures":', 'one undo step holding only the picture');
    // X-ray: the same stroke lower down reaches the back as well, so it paints about twice as much.
    await page.evaluate(async () => { m.state.xray = true; m.state.texBrush.colour = '#0000ff'; m.refresh(); await wait(100); });
    await stroke(at.centre.y + 40);
    const back = await page.evaluate(async () => {
      m.state.xray = false; m.refresh();
      const blue = await texelsOf([0, 0, 255], m.model.textures.at(-1).src);
      window.dispatchEvent(new KeyboardEvent('keydown', {key: 'z', ctrlKey: true, bubbles: true})); await wait(200);
      window.dispatchEvent(new KeyboardEvent('keydown', {key: 'z', ctrlKey: true, bubbles: true})); await wait(200);
      return {blue, undone: await texelsOf([255, 0, 0], m.model.textures.at(-1).src)};
    });
    assert.ok(back.blue > painted.red * 1.4, `X-ray painted front and back (${back.blue} texels against ${painted.red})`);
    assert.equal(back.undone, 0, 'two undos take both strokes off');
    await page.evaluate(() => { m.setMode('object'); });
  });

  await step('Face sets: Juniper\'s swap sets in Layers, Look at the face, Starter face, then picked from the face badge on the stage', async () => {
    const result = await page.evaluate(async () => {
      if (m.state.posing) button('Stop posing')?.click();
      m.setMode('object'); m.state.parts = new Set(); m.refresh(); await wait(50);
      button('Juniper').click(); await wait(300); button('Replace')?.click(); await wait(500);
      const sets = (m.model.folders ?? []).filter(f => f.swap).map(f => f.name);
      const rightClick = row => row.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, clientX: 160, clientY: 260}));
      const item = text => [...document.querySelectorAll('.modeler-popover button')].find(x => x.textContent.trim() === text);
      const mouth = m.model.folders.find(f => f.name === 'Mouth'), row = n => [...document.querySelectorAll('.modeler-layer-part')].find(r => r.querySelector('.modeler-name')?.textContent === n);
      // Open the Mouth folder and pick Smile with its round button: only it shows in the view.
      document.querySelector(`.modeler-layer-folder[data-folder="${mouth.id}"] .modeler-chevron`).click(); await wait(50);
      row('Smile').querySelector('.modeler-choice').click(); await wait(100);
      const smile = m.model.parts.find(p => p.folder === mouth.id && p.name === 'Smile'), shown = mouth.shown === 'p' + smile.id;
      const drawn = new Set(m.state.polys.map(q => q.item.partId)), onlySmile = drawn.has(smile.id) && !m.model.parts.some(p => p.folder === mouth.id && p !== smile && drawn.has(p.id));
      rightClick(document.querySelector(`.modeler-layer-folder[data-folder="${mouth.id}"]`)); await wait(50); item('Look at the face').click(); await wait(200);
      const second = !document.querySelector('.modeler-second').hidden && m.state.second === 'side';
      // Starter face is one undo step.
      const before = m.model.parts.length;
      document.querySelector('.modeler-layers-add').click(); await wait(50); item('Starter face').click(); await wait(300);
      const added = m.model.parts.length - before; press('z', {ctrlKey: true}); await wait(150);
      const undone = m.model.parts.length === before;
      return {sets, shown, onlySmile, second, added, undone};
    });
    assert.deepEqual(result, {sets: ['Mouth', 'Eyes', 'Brows'], shown: true, onlySmile: true, second: true, added: 8, undone: true});
    // To the stage: the face badge opens the sets; picking Happy changes the pose in one undo step.
    await page.evaluate(async () => { button('Add to animation').click(); });
    await page.waitForFunction(() => window.styk.editor.figure?.segments.some(s => s._stykPoseChoice));
    const badge = await page.evaluate(async () => {
      await wait(500);
      const v = document.getElementById('viewport'), r = v.getBoundingClientRect(), b = window.styk.faceBadges()[0];
      return b ? {x: r.left + b.x * r.width / v.clientWidth, y: r.top + b.y * r.height / v.clientHeight, choices: b.choices} : null;
    });
    assert.ok(badge?.choices, 'the face badge is there');
    await page.mouse.click(badge.x, badge.y);
    await page.waitForFunction(() => document.querySelector('[role=menu][aria-label="Face"] [role=menuitemradio]'));
    const picked = await page.evaluate(async () => {
      const {poseChoiceGroups} = await import('/src/rig-pose-choices.mjs'), e = window.styk.editor;
      const value = name => { const g = poseChoiceGroups(e.figure, e.object).find(x => x.name === name); return g.choices.find(c => c.id === g.value)?.label; };
      const radios = [...document.querySelectorAll('[role=menu][aria-label="Face"] [role=menuitemradio]')], items = radios.map(x => x.textContent.trim());
      radios.find(x => x.textContent.trim() === 'Happy').click(); await wait(200);
      const happy = value('Eyes'), mouth = value('Mouth');
      e.undo(); await wait(100);
      return {items: items.length, happy, mouth, undone: value('Eyes')};
    });
    assert.deepEqual(picked, {items: 11, happy: 'Happy', mouth: 'Smile', undone: 'Open'});
  });
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
