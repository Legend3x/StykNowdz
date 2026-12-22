/** 3D Nowdz's Paint mode (docs/BLENDER-LITE.md, "Texture Paint"): painting on the model in the view, the paint
 * landing on its textures (texture-paint.mjs does the painting; this is the mode around it).
 *
 * - Entering the mode reads the pictures of every texture the shown parts wear into pixels. While painting, each
 *   texture is drawn from a canvas updated dab by dab (raising its `textureVersion`, so the view uploads it again),
 *   and the view shows textures whatever View > Textures says.
 * - A texture with layers from the Draw tab (`tex.layers`, kept while `tex.layersMark` still matches its picture)
 *   gets the paint on a layer of its own, "3D paint" (`paint3d: true`), made on top the first time; the picture is the
 *   layers over one another. A texture without layers is painted on directly.
 * - Lifting the brush is one undo step (the modeler's texture step: only the pictures it changed). Esc during a stroke
 *   puts it back.
 * - The back of an open part (the inside of a hood or cape) paints its texture's inside (uv.mjs addInside), made the
 *   first time a stroke reaches a back face: a texture of its own that starts as the same picture. Making it is part of
 *   that stroke's undo step.
 * - Tools: Draw, Soften, Smear and Erase are brushes; Fill paints the piece under the pointer; Sample takes the colour
 *   shown under it (a face without a texture gives its own colour). F sizes the brush, Shift+F its strength, S samples.
 *
 * `deps`: {t, el, iconButton, button, getModel, S, rail, bar, stage, frame(), polys(), items(), draw, refresh, renderProps,
 * setStatus, toast, textureCommit(ids, fn, before), snapshot(), prepare(), drawTab(id)}. `items()`: the shown parts as the view draws them
 * ([{mesh, restMesh, partId}]); `polys()`: the polygons the view drew last (viewport.mjs paint); `textureCommit(ids, fn)` runs `fn` as one undo step that changes only those textures'
 * pictures, or with `before` (a `snapshot()` of the whole model) as that step; `prepare()` unwraps the parts without a texture and gives them one (one undo step); `drawTab(id)` opens a
 * texture in the Draw tab (or is null). */
import {FALLOFF, paintSurface, meshTriangles, pieceOf, depthWindow, surfaceUnder, texelAt, circleTexels, sphereTexels, allTexels, facesMirroredViewer,
  coverageOf, createStroke, strokeDraw, strokeSoften, strokeSmear, cancelStroke, dabBoxes, bleed, composite, pictureMark, paintable} from './texture-paint.mjs';
import {insidesOf, addInside, removeTexture} from './uv.mjs';
import {isOpenMesh} from './mesh.mjs';
import {pointerSample, spacedDabs} from './paint-stroke.mjs';

const TOOLS = [['draw', 'brush'], ['soften', 'droplet'], ['smear', 'hand'], ['erase', 'eraser'], ['fill', 'paint-bucket'], ['sample', 'eyedropper']];
const BRUSHES = ['draw', 'soften', 'smear', 'erase'];
/** How far past the faces paint bleeds, in texels: more on bigger pictures, as filtering reaches further there. */
const bleedFor = size => Math.max(2, Math.round(Math.max(size.width, size.height) / 512));
const hex = rgb => '#' + rgb.slice(0, 3).map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
const rgbOf = text => { const m = /^#?([0-9a-f]{6})$/i.exec(text ?? ''); const n = m ? parseInt(m[1], 16) : 0xe0403a; return [n >> 16 & 255, n >> 8 & 255, n & 255]; };

/** The layers a texture keeps from the Draw tab, if they still make its picture (else null). */
export function layersOf(tex) {
  return Array.isArray(tex?.layers) && tex.layers.length && tex.layersMark === pictureMark(tex.src) ? tex.layers : null;
}

export function createTexturePainting(deps) {
  const {t, el, S} = deps;
  /** The brush, kept for the session (not saved with the model). */
  const brush = () => S.texBrush ??= {mode: 'draw', back: 'draw', colour: '#e0403a', radius: 30, strength: 1, falloff: 'smooth', seen: true, mirror: false, penStrength: true, penSize: false};
  /** Per texture id: the pictures being painted (see `load`). */
  const live = new Map();
  let stroke = null, covers = new Map(), coverMeshes = null, generation = 0;

  // ---------- pictures ----------
  /** A picture's pixels ({width, height, data}) at `width` × `height`, or a clear one for no picture. */
  async function pixels(src, width, height) {
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
    const g = canvas.getContext('2d', {willReadFrequently: true});
    if (src) {
      const img = new Image(); img.src = src;
      await img.decode();
      g.drawImage(img, 0, 0, width, height);
    }
    return {width, height, data: g.getImageData(0, 0, width, height).data};
  }
  /** Read a texture's picture (and its layers) into pixels: {src, width, height, layered, layers, at, target, under,
   * over, out, canvas, ctx, image}. `at`: the index of the 3D paint layer (layers.length when it is still to be made). */
  async function load(tex) {
    const {width, height} = tex, layers = layersOf(tex);
    const entry = {src: tex.src, width, height, layered: Boolean(layers), layers: null, at: -1, target: null, under: null, over: null, out: null};
    if (layers) {
      entry.layers = await Promise.all(layers.map(async l => ({name: l.name, hidden: Boolean(l.hidden), paint3d: Boolean(l.paint3d), picture: await pixels(l.src, width, height)})));
      entry.at = entry.layers.findIndex(l => l.paint3d);
      if (entry.at < 0) entry.at = entry.layers.length;
      entry.target = entry.layers[entry.at]?.picture ?? {width, height, data: new Uint8ClampedArray(width * height * 4)};
      const flat = list => { const out = {width, height, data: new Uint8ClampedArray(width * height * 4)}; composite(out, list.map(l => ({...l.picture, hidden: l.hidden}))); return out; };
      entry.under = flat(entry.layers.slice(0, entry.at)); entry.over = flat(entry.layers.slice(entry.at + 1));
      entry.out = {width, height, data: new Uint8ClampedArray(width * height * 4)};
      composite(entry.out, [entry.under, entry.target, entry.over]);
    } else entry.target = entry.out = await pixels(tex.src, width, height);
    entry.canvas = document.createElement('canvas'); entry.canvas.width = width; entry.canvas.height = height;
    entry.ctx = entry.canvas.getContext('2d');
    entry.image = new ImageData(entry.out.data, width, height);
    entry.ctx.putImageData(entry.image, 0, 0);
    entry.canvas.textureVersion = 0;
    return entry;
  }
  /** A new inside's pixels: a copy of the picture `entry` shows (its layers stay with the outside). */
  function copyOf(entry, src) {
    const {width, height} = entry, picture = {width, height, data: new Uint8ClampedArray(entry.out.data)};
    const copy = {src, width, height, layered: false, layers: null, at: -1, target: picture, under: null, over: null, out: picture};
    copy.canvas = document.createElement('canvas'); copy.canvas.width = width; copy.canvas.height = height;
    copy.ctx = copy.canvas.getContext('2d'); copy.image = new ImageData(picture.data, width, height);
    copy.ctx.putImageData(copy.image, 0, 0); copy.canvas.textureVersion = 0;
    return copy;
  }
  /** Back faces in `tris` whose texture has no inside yet get one (made now, so the stroke paints it at once), and
   * paint it. Returns {before, made}: the model as it was (for the undo step) and the insides made, or null. */
  function insidesFor(tris) {
    const model = deps.getModel(), need = new Set();
    for (const tri of tris) if (tri.poly?.back && tri.tex !== undefined && tri.tex === tri.poly.face.t && ready(tri.tex)) need.add(tri.tex);
    const have = insidesOf(model), missing = [...need].filter(id => !have.has(id));
    let made = null;
    if (missing.length) {
      made = {before: deps.snapshot(), ids: []};
      for (const id of missing) {
        const inside = addInside(model, id);
        if (!inside) { deps.toast(t("modeler.texPaint.noRoomInside")); break; }
        live.set(inside.id, copyOf(ready(id), inside.src)); made.ids.push(inside.id); have.set(id, inside.id);
      }
      if (!made.ids.length) made = null;
    }
    for (const tri of tris) if (tri.poly?.back && tri.tex === tri.poly.face.t && have.has(tri.tex)) tri.tex = have.get(tri.tex);
    return made;
  }
  /** Take back the insides a stroke made (Esc, or it painted nothing). */
  function unmake(made) {
    if (!made) return;
    const model = deps.getModel();
    for (const id of made.ids) { removeTexture(model, id); live.delete(id); covers.delete(id); }
  }
  /** The textures the shown parts wear, read again when their pictures changed (undo, Unwrap and add a texture). */
  function sync() {
    if (S.mode !== 'paint') return;
    const model = deps.getModel(), wanted = new Set();
    const insides = insidesOf(model);
    for (const {mesh} of deps.items()) {
      const open = insides.size && isOpenMesh(mesh);
      for (const f of mesh.faces) if (paintable(f)) { wanted.add(f.t); if (open && insides.has(f.t)) wanted.add(insides.get(f.t)); }
    }
    for (const [id, entry] of live) { const tex = model.textures?.find(x => x.id === id); if (!tex || !wanted.has(id) || (entry.src !== undefined && entry.src !== tex.src)) live.delete(id); }
    const run = generation;
    for (const id of wanted) {
      if (live.has(id)) continue;
      const tex = model.textures?.find(x => x.id === id); if (!tex) continue;
      live.set(id, {loading: true, src: tex.src});
      load(tex).then(entry => {
        if (run !== generation || live.get(id)?.src !== tex.src) return;
        live.set(id, entry); deps.draw(); deps.renderProps();
      }, () => { if (live.get(id)?.src === tex.src) live.delete(id); });
    }
  }
  const ready = id => { const e = live.get(id); return e && !e.loading ? e : null; };
  const sizeOf = id => ready(id)?.target ?? null;
  /** The pictures the view draws while painting: each painted texture's canvas. */
  const canvases = () => new Map([...live].filter(([, e]) => !e.loading).map(([id, e]) => [id, e.canvas]));
  /** Show the texels of `box` again: the layers over one another, onto the canvas. */
  function show(entry, box) {
    if (!box) return;
    const b = {x0: Math.max(0, box.x0), y0: Math.max(0, box.y0), x1: Math.min(entry.width, box.x1), y1: Math.min(entry.height, box.y1)};
    if (b.x1 <= b.x0 || b.y1 <= b.y0) return;
    if (entry.layered) composite(entry.out, [entry.under, entry.target, entry.over], b);
    entry.ctx.putImageData(entry.image, 0, 0, b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
    entry.canvas.textureVersion++;
  }

  // ---------- the surface ----------
  /** Which texels the shown faces cover, per texture: made again when the parts change. */
  function coverOf(id) {
    const items = deps.items(), meshes = items.map(i => i.mesh);
    if (!coverMeshes || coverMeshes.length !== meshes.length || coverMeshes.some((m, i) => m !== meshes[i])) { covers = new Map(); coverMeshes = meshes; }
    if (!covers.has(id)) { const e = ready(id); if (!e) return null; covers.set(id, coverageOf(e.width, e.height, meshTriangles(items, {insides: insidesOf(deps.getModel())}), id)); }
    return covers.get(id);
  }
  /** The view as it is now: what a stroke paints through. */
  function view() {
    const frame = deps.frame(), ortho = frame.ortho;
    const project = P => { const s = frame.project(P); return s.ok ? {x: s.x, y: s.y, k: ortho ? s.z : 1 / s.w} : null; };
    return {frame, project, tris: paintSurface(deps.polys(), {ortho})};
  }
  const windowAt = (tris, x, y, r) => depthWindow(tris, {x0: x - r - 2, y0: y - r - 2, x1: x + r + 2, y1: y + r + 2});
  /** The textures a dab paints into: each one's paint target. */
  const targets = () => new Map([...live].filter(([, e]) => !e.loading).map(([id, e]) => [id, e.target]));

  // ---------- strokes ----------
  function begin(p, event) {
    const B = brush();
    const textures = deps.getModel().textures ?? [];
    if (B.mode === 'erase' && ![...live].some(([id, e]) => e.layered || textures.find(x => x.id === id)?.overlay)) { deps.toast(t("modeler.texPaint.eraseNeedsLayer")); return false; }
    if (![...live.values()].some(e => !e.loading)) { deps.toast(t(live.size ? "modeler.texPaint.loading" : "modeler.texPaint.nothingHere")); return false; }
    stroke = {...view(), paint: createStroke(), dabs: {}, all: null, touched: new Set(), last: null};
    stroke.made = insidesFor(stroke.tris);
    dabTo(pointerSample(p, event));
    return true;
  }
  function move(p, event) { if (stroke) dabTo(pointerSample(p, event)); }
  function dabTo(sample) {
    const B = brush();
    for (const d of spacedDabs(stroke.dabs, sample, Math.max(1.5, B.radius / 5))) dab(d.x, d.y, d.pressure);
    deps.draw();
  }
  function dab(x, y, pressure) {
    const B = brush(), {tris, project, frame} = stroke;
    const radius = B.radius * (B.penSize ? Math.max(.05, pressure) : 1), strength = B.strength * (B.penStrength === false ? 1 : pressure);
    // Smear reads where the brush was: the window reaches back there too.
    const delta = stroke.last ? [x - stroke.last.x, y - stroke.last.y] : [0, 0], reach = radius + Math.hypot(...delta);
    const win = windowAt(tris, x, y, reach), seen = B.seen !== false && !S.xray;
    const map = circleTexels(tris, {x, y, radius, project, win: seen ? win : null, sizeOf, falloff: FALLOFF[B.falloff] ?? FALLOFF.smooth});
    if (B.mirror) {
      const hit = surfaceUnder(win, tris, x, y);
      if (hit) {
        if (!stroke.all) { stroke.all = meshTriangles(deps.items(), {insides: insidesOf(deps.getModel())}); const made = insidesFor(stroke.all.filter(tri => tri.poly.back)); if (made) stroke.made = merge(stroke.made, made); }
        const facing = S.xray ? null : facesMirroredViewer(frame.ortho ? {back: frame.back} : {eye: frame.eye});
        sphereTexels(stroke.all, {centre: [-hit.point[0], hit.point[1], hit.point[2]], radius: radius * frame.unitsPerPixel(hit.point), sizeOf, falloff: FALLOFF[B.falloff] ?? FALLOFF.smooth, facing, map});
      }
    }
    const was = stroke.last; stroke.last = {x, y};
    if (B.mode === 'smear' && !was) return;
    apply(map, strength, {win, tris, delta});
  }
  const merge = (a, b) => (a && b ? {before: a.before, ids: [...a.ids, ...b.ids]} : a ?? b);
  /** Paint a dab's texels with the tool in hand, bleed past the faces and show them. */
  function apply(map, strength, {win = null, tris = null, delta = [0, 0]} = {}) {
    const B = brush(), images = targets();
    if (B.mode === 'soften') strokeSoften(stroke.paint, images, map, {strength, covers: new Map([...map.keys()].map(id => [id, coverOf(id)]))});
    else if (B.mode === 'smear') strokeSmear(stroke.paint, images, map, {strength, from: at => {
      const hit = surfaceUnder(win, tris, at.x - delta[0], at.y - delta[1]), size = hit?.uv && sizeOf(hit.tri.tex);
      return size ? {tex: hit.tri.tex, index: texelAt(hit.uv, size.width, size.height)} : null;
    }});
    else strokeDraw(stroke.paint, images, map, {colour: [...rgbOf(B.colour), 255], strength, erase: B.mode === 'erase'});
    for (const [id, box] of dabBoxes(map, sizeOf)) {
      const entry = ready(id), cover = coverOf(id); if (!entry) continue;
      stroke.touched.add(id);
      show(entry, cover ? bleed(entry.target, cover, box, bleedFor(entry)) : box);
    }
  }
  /** Lift the brush: the changed pictures go into the model as one undo step. */
  function finish() {
    const done = stroke; stroke = null;
    if (!done?.touched.size) { unmake(done?.made); return; }
    save([...done.touched], done.made?.before);
  }
  function save(ids, before) {
    const model = deps.getModel();
    deps.textureCommit(ids, () => {
      for (const id of ids) {
        const entry = ready(id), tex = model.textures?.find(x => x.id === id); if (!entry || !tex) continue;
        if (entry.layered) {
          const src = encode(entry.target);
          const layers = (tex.layers ?? []).map(l => ({...l}));
          if (entry.at < layers.length) layers[entry.at].src = src;
          else { layers.push({name: t("modeler.texPaint.layerName"), src, paint3d: true}); entry.layers.push({name: t("modeler.texPaint.layerName"), hidden: false, paint3d: true, picture: entry.target}); }
          tex.src = encode(entry.out); tex.layers = layers; tex.layersMark = pictureMark(tex.src);
        } else {
          tex.src = encode(entry.target);
          // Layers that no longer made the picture are set aside.
          delete tex.layers; delete tex.layersMark;
        }
        entry.src = tex.src;
      }
    }, before);
  }
  /** A picture as a PNG data URL. */
  function encode(picture) {
    const canvas = document.createElement('canvas'); canvas.width = picture.width; canvas.height = picture.height;
    canvas.getContext('2d').putImageData(new ImageData(picture.data, picture.width, picture.height), 0, 0);
    return canvas.toDataURL('image/png');
  }
  /** Esc during a stroke: the pictures as the stroke found them. */
  function cancel() {
    if (!stroke) return false;
    const touched = [...stroke.touched], made = stroke.made; cancelStroke(stroke.paint); stroke = null;
    for (const id of touched) { const e = ready(id); if (e) show(e, {x0: 0, y0: 0, x1: e.width, y1: e.height}); }
    unmake(made);
    deps.draw(); return true;
  }

  // ---------- Fill and Sample ----------
  /** What the view shows at a screen point: {tri, point, uv} or null. */
  function under(p) { const {tris} = view(); return surfaceUnder(windowAt(tris, p.x, p.y, 1), tris, p.x, p.y); }
  function fill(p) {
    const hit = under(p);
    if (!hit?.uv) { deps.toast(t("modeler.texPaint.nothingHere")); return; }
    const {item, fi} = hit.tri.poly, piece = pieceOf(item.mesh, fi);
    stroke = {...view(), paint: createStroke(), dabs: {}, touched: new Set(), last: null};
    // The side you clicked: an open part's back fills its inside.
    const back = Boolean(hit.tri.poly.back), side = meshTriangles([item], {faces: [piece], insides: back ? new Map(item.mesh.faces.filter(paintable).map(f => [f.t, f.t])) : null}).filter(tri => Boolean(tri.poly.back) === back);
    stroke.made = insidesFor(side);
    apply(allTexels(side, {sizeOf}), brush().strength);
    finish(); deps.draw();
  }
  function sample(p) {
    const hit = under(p), B = brush();
    if (!hit) return;
    const entry = hit.uv && ready(hit.tri.tex);
    if (entry) { const i = texelAt(hit.uv, entry.width, entry.height) * 4; B.colour = hex([...entry.out.data.slice(i, i + 3)]); }
    else { const model = deps.getModel(), c = model.palette[hit.tri.poly.face.c] ?? model.palette[0]; if (c) B.colour = hex(c); }
    deps.toast(t("modeler.texPaint.sampled", {colour: B.colour}));
    render();
  }

  // ---------- the tools ----------
  function setTool(mode) {
    const B = brush();
    if (mode !== 'sample') B.back = mode;
    B.mode = mode; render(); deps.setStatus(); deps.draw();
  }
  /** The tool rail and the options bar, while in Paint mode. */
  function render() {
    const on = S.mode === 'paint', B = brush(), {rail, bar} = deps;
    if (!on) return;
    rail.hidden = bar.hidden = false;
    deps.stage.classList.add('modeler-painting');
    rail.replaceChildren(...TOOLS.flatMap(([mode, icon], i) => {
      const label = t(`modeler.texPaint.tool.${mode}`), b = deps.iconButton(icon, `${label}: ${t(`modeler.texPaint.tool.${mode}Hint`)}`, () => setTool(mode), 'modeler-paint-tool');
      b.setAttribute('aria-label', label); b.setAttribute('aria-pressed', String(B.mode === mode)); b.dataset.texTool = mode;
      return i === BRUSHES.length ? [el('span', {class: 'modeler-paint-rail-gap', 'aria-hidden': 'true'}), b] : [b];
    }));
    const value = (label, v, min, max, step, set, title, format = x => x.toFixed(2)) => {
      const shown = el('output', {class: 'modeler-paint-value', text: format(v)});
      return el('label', {class: 'modeler-paint-field', title}, [el('span', {text: label}),
        el('input', {type: 'range', min: String(min), max: String(max), step: String(step), value: String(v), oninput: e => { set(Number(e.target.value)); shown.textContent = format(Number(e.target.value)); deps.draw(); }}), shown]);
    };
    const toggle = (icon, label, pressed, onclick, title) => { const b = deps.iconButton(icon, title ?? label, onclick, 'modeler-paint-toggle'); b.setAttribute('aria-label', label); b.setAttribute('aria-pressed', String(Boolean(pressed))); b.append(el('span', {text: label})); return b; };
    const brushTool = BRUSHES.includes(B.mode), colours = ['draw', 'fill'].includes(B.mode);
    const gap = () => el('span', {class: 'modeler-paint-divider', 'aria-hidden': 'true'});
    const palette = (deps.getModel().palette ?? []).slice(0, 12);
    bar.replaceChildren(...[
      el('span', {class: 'modeler-paint-tool-name', text: t(`modeler.texPaint.tool.${B.mode}`)}),
      colours ? el('label', {class: 'modeler-paint-field', title: t("modeler.texPaint.colourHint")}, [el('span', {text: t("modeler.texPaint.colour")}),
        el('input', {type: 'color', class: 'modeler-paint-colour', value: B.colour, 'data-tex-colour': '', oninput: e => { B.colour = e.target.value; }})]) : null,
      colours && palette.length ? el('span', {class: 'modeler-paint-swatches', role: 'group', 'aria-label': t("modeler.texPaint.palette")}, palette.map(rgb => {
        const c = hex(rgb), b = el('button', {type: 'button', class: 'modeler-paint-swatch', title: t("modeler.texPaint.useColour", {colour: c}), 'aria-label': t("modeler.texPaint.useColour", {colour: c}), 'aria-pressed': String(c === B.colour), onclick: () => { B.colour = c; render(); }});
        b.style.setProperty('--swatch', c); return b;
      })) : null,
      brushTool ? value(t("modeler.brushRadius"), B.radius, 2, 300, 1, v => { B.radius = v; }, t("modeler.brushRadiusHint"), x => `${Math.round(x)}`) : null,
      brushTool || B.mode === 'fill' ? value(t("modeler.brushStrength"), B.strength, .02, 1, .02, v => { B.strength = v; }, t("modeler.texPaint.strengthHint")) : null,
      brushTool ? el('label', {class: 'modeler-paint-field', title: t("modeler.brushFalloffHint")}, [el('span', {text: t("modeler.brushFalloff")}),
        el('select', {class: 'modeler-paint-select', onchange: e => { B.falloff = e.target.value; deps.draw(); }}, ['smooth', 'sharp', 'constant'].map(f => el('option', {value: f, selected: B.falloff === f}, t(`modeler.falloff.${f}`))))]) : null,
      brushTool ? toggle('eye', t("modeler.brushSeen"), B.seen !== false, () => { B.seen = B.seen === false; render(); }, t("modeler.texPaint.seenHint")) : null,
      brushTool ? toggle('brush', t("modeler.penStrength"), B.penStrength !== false, () => { B.penStrength = B.penStrength === false; render(); }, t("modeler.penStrengthHint")) : null,
      brushTool ? toggle('circle', t("modeler.penSize"), Boolean(B.penSize), () => { B.penSize = !B.penSize; render(); }, t("modeler.penSizeHint")) : null,
      gap(),
      brushTool ? toggle('flip', t("modeler.mirrorPaint"), B.mirror, () => { B.mirror = !B.mirror; render(); }, t("modeler.texPaint.mirrorHint")) : null,
      S.xray && brushTool ? el('span', {class: 'modeler-paint-note', text: t("modeler.texPaint.xray")}) : null,
    ].filter(Boolean));
  }
  /** The right panel's blocks in Paint mode. */
  function panel() {
    const model = deps.getModel(), items = deps.items(), bare = items.filter(i => !i.mesh.faces.some(paintable)).length;
    const loose = items.reduce((n, i) => n + (i.mesh.faces.some(paintable) ? i.mesh.faces.filter(f => !paintable(f)).length : 0), 0);
    const worn = [...new Set(items.flatMap(i => i.mesh.faces.filter(paintable).map(f => f.t)))].map(id => model.textures?.find(x => x.id === id)).filter(Boolean);
    return [
      el('p', {class: 'modeler-hint', text: t("modeler.texPaint.hint")}),
      [...live.values()].some(e => e.loading) ? el('p', {class: 'modeler-hint', text: t("modeler.texPaint.loading")}) : null,
      bare ? el('p', {class: 'modeler-hint', text: t("modeler.texPaint.noTexture", {count: bare})}) : null,
      bare ? deps.button(t("modeler.texPaint.prepare"), () => deps.prepare(), {title: t("modeler.texPaint.prepareHint")}) : null,
      loose ? el('p', {class: 'modeler-hint', text: t("modeler.texPaint.untextured", {count: loose})}) : null,
      ...worn.filter(layersOf).map(tex => el('p', {class: 'modeler-hint', text: t("modeler.texPaint.layered", {texture: tex.name, layer: t("modeler.texPaint.layerName")})})),
      ...(deps.drawTab ? worn.map(tex => deps.button(t("modeler.texPaint.drawTab", {texture: tex.name}), () => deps.drawTab(tex.id), {title: t("modeler.texPaint.drawTabHint")})) : []),
    ].filter(Boolean);
  }
  /** The brush circle at the pointer (and F's sizing ring). */
  function overlay(ctx) {
    const B = brush(), R = S.brushResize, p = R?.at ?? S.pointer;
    if (!p || (!R && !BRUSHES.includes(B.mode))) return;
    const r = R?.kind === 'strength' ? B.strength * 200 : B.radius;
    ctx.save(); ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(0,0,0,.5)'; ctx.beginPath(); ctx.arc(p.x, p.y, r + 1.5, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.stroke();
    if (R?.kind === 'strength') { ctx.fillStyle = 'rgba(255,255,255,.18)'; ctx.fill(); }
    else if (['draw', 'fill'].includes(B.mode)) { ctx.fillStyle = B.colour; ctx.beginPath(); ctx.arc(p.x, p.y, 4, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
    ctx.restore();
  }

  return {
    brush,
    active: () => S.mode === 'paint',
    painting: () => Boolean(stroke),
    enter() { generation++; live.clear(); covers = new Map(); coverMeshes = null; sync(); render(); },
    leave() { cancel(); generation++; live.clear(); covers = new Map(); coverMeshes = null; deps.stage.classList.remove('modeler-painting'); },
    sync, canvases, render, panel, overlay,
    /** A press in the view: a stroke starts ('stroke'), or Fill or Sample ran ('click'), or nothing. */
    down(p, event) {
      const B = brush();
      if (B.mode === 'sample') { sample(p); setTool(B.back ?? 'draw'); return 'click'; }
      if (B.mode === 'fill') { fill(p); return 'click'; }
      return begin(p, event) ? 'stroke' : null;
    },
    move, up: finish, cancel,
    /** Keys in Paint mode; true when used. */
    key(e, key, ctrl) {
      if (key === 'Escape' && cancel()) return true;
      if (ctrl || e.altKey) return false;
      if (key === 's' || (key === 'x' && e.shiftKey)) { if (S.pointer) sample(S.pointer); return true; }
      return false;
    },
  };
}
