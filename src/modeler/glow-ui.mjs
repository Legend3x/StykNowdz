/** 3D Nowdz's Glowing marks panel (Texture ▾ › Glowing marks…; glow.mjs): the shown texture's main colours as swatches,
 * a press marking or unmarking one as glowing for the whole model (every texture it shows in glows), the model's one glow
 * colour, a small picture of the texture with its marks lit, and the textures the colours picked show in, to see what
 * will glow. Each change is one undo step. */
import {mainColors, glowMask, glowColor, glowPicks, glowSize, sameColor, GLOW_PICKS} from './glow.mjs';
import {texturePixels} from './glow-images.mjs';

const PREVIEW = 160;
const hex = c => `#${c.map(v => v.toString(16).padStart(2, '0')).join('')}`;
const rgbOf = value => [1, 3, 5].map(i => parseInt(value.slice(i, i + 2), 16));
const same = sameColor;

/** `deps`: t, el, getModel, currentTexture, popover (anchor, children), isOpen (whether a node is still the open panel),
 * commit (an undo step; true when made), toast. */
export function createGlowMarks(deps) {
  const {t, el} = deps;
  /** Per texture: its pixels at preview size and main colours, by its picture (a texture repainted is read again). */
  const read = new Map();
  async function look(tex) {
    const known = read.get(tex.id);
    if (known?.src === tex.src) return known;
    // Read as the glow is made (glowSize), its colours unblended so each swatch is one the texture really has.
    const [w, h] = glowSize(tex.width, tex.height);
    const pixels = await texturePixels(tex.src, w, h, {smooth: false});
    const entry = {src: tex.src, w, h, pixels, colors: mainColors(pixels, w, h)};
    read.set(tex.id, entry);
    return entry;
  }

  function open(anchor) {
    const shown = deps.currentTexture();
    if (!shown) { deps.toast(t("modeler.uv.noTextureShown")); return; }
    // Found again by id each time: undo puts back copies of the model's textures.
    const id = shown.id, texture = () => deps.getModel().textures?.find(x => x.id === id);
    const swatches = el('div', {class: 'modeler-swatch-row', role: 'group', 'aria-label': t("modeler.glow.colors")}, [el('span', {class: 'modeler-hint', text: t("modeler.glow.reading")})]);
    const preview = el('canvas', {class: 'modeler-glow-preview', width: PREVIEW, height: PREVIEW, 'aria-hidden': 'true'});
    const colorInput = el('input', {type: 'color', class: 'modeler-color-input modeler-glow-color', 'aria-label': t("modeler.glow.color"), title: t("modeler.glow.colorHint"),
      onchange: e => { const color = rgbOf(e.target.value); deps.commit(() => { const model = deps.getModel(); model.glow = {...model.glow, color}; return true; }); draw(); }});
    const where = el('p', {class: 'modeler-hint', 'aria-live': 'polite'});
    const stop = el('button', {type: 'button', class: 'modeler-button modeler-quiet', title: t("modeler.glow.stopHint"), onclick: () => { setPicks([]); showWhere(); }}, t("modeler.glow.stop"));
    const body = el('div', {class: 'modeler-layer-panel modeler-glow-panel'}, [
      el('div', {class: 'modeler-subhead', text: t("modeler.glow.title", {name: shown.name})}),
      el('p', {class: 'modeler-hint', text: t("modeler.glow.hint")}),
      swatches,
      el('div', {class: 'modeler-glow-row'}, [preview, el('label', {class: 'modeler-glow-colour'}, [el('span', {class: 'modeler-label', text: t("modeler.glow.color")}), colorInput])]),
      where,
      stop,
    ]);
    deps.popover(anchor, [body]);
    const picksOf = () => glowPicks(deps.getModel());
    function setPicks(picks) {
      deps.commit(() => {
        const model = deps.getModel(), {color} = model.glow ?? {};
        const glow = {...(color ? {color} : {}), ...(picks.length ? {picks: picks.slice(0, GLOW_PICKS)} : {})};
        if (Object.keys(glow).length) model.glow = glow; else delete model.glow;
        return true;
      });
      draw();
    }
    // The textures the colours picked show in, looked through after each change (the latest one wins).
    let asked = 0;
    async function showWhere() {
      const picks = picksOf(), turn = ++asked;
      where.hidden = !picks.length;
      if (!picks.length) return;
      where.textContent = t("modeler.glow.looking");
      const names = [];
      for (const tex of deps.getModel().textures ?? []) {
        try {
          const {w, h, pixels} = await look(tex);
          if (glowMask(pixels, w, h, picks).some(v => v > 0)) names.push(tex.name);
        } catch { /* a picture that can't be read glows nowhere */ }
        if (turn !== asked || !deps.isOpen(body)) return;
      }
      where.textContent = names.length ? t("modeler.glow.where", {names: names.join(', ')}) : t("modeler.glow.nowhere");
    }
    let seen = null;
    function draw() {
      if (!deps.isOpen(body)) return;
      const picks = picksOf();
      colorInput.value = hex(glowColor(deps.getModel()));
      stop.hidden = !picks.length;
      if (!seen) return;
      swatches.replaceChildren(...seen.colors.map(({color, share}) => {
        const on = picks.some(c => same(c, color));
        const b = el('button', {type: 'button', class: 'modeler-swatch', 'aria-pressed': String(on), title: t(on ? "modeler.glow.unpick" : "modeler.glow.pick", {percent: Math.max(1, Math.round(share * 100))}),
          onclick: () => { setPicks(on ? picks.filter(c => !same(c, color)) : [...picks, color]); showWhere(); }}, [el('span', {class: 'modeler-swatch-fill'})]);
        b.firstChild.style.background = hex(color);
        return b;
      }));
      // The texture, dimmed, with what glows lit in the glow colour.
      const {w, h, pixels} = seen, mask = glowMask(pixels, w, h, picks), glow = glowColor(deps.getModel());
      const image = new ImageData(w, h);
      for (let i = 0; i < w * h; i++) {
        const o = i * 4, m = mask[i];
        for (let k = 0; k < 3; k++) image.data[o + k] = Math.round(pixels[o + k] * .45 * (1 - m) + glow[k] * m);
        image.data[o + 3] = Math.max(pixels[o + 3], Math.round(m * 255));
      }
      const scratch = new OffscreenCanvas(w, h);
      scratch.getContext('2d').putImageData(image, 0, 0);
      const g = preview.getContext('2d'), k = Math.min(PREVIEW / w, PREVIEW / h);
      g.clearRect(0, 0, PREVIEW, PREVIEW);
      g.drawImage(scratch, (PREVIEW - w * k) / 2, (PREVIEW - h * k) / 2, w * k, h * k);
    }
    draw();
    showWhere();
    look(shown).then(entry => { seen = entry; draw(); }, () => {
      if (deps.isOpen(body)) swatches.replaceChildren(el('span', {class: 'modeler-hint', text: t("modeler.uv.badImage")}));
    });
  }
  return {open};
}
