/** Paint texture's Model preview (docs/BLENDER-LITE.md, "Paint texture"): while a 3D Nowdz texture is painted
 * in the Draw tab, a small window shows the model wearing it as painted so far, so a face can be checked
 * against the model without going back. It draws with 3D Nowdz's own viewport (viewport.mjs `paint`, the
 * canvas path of Material preview), on a copy of the model taken when painting began.
 *
 * - previewItems: the parts as 3D Nowdz shows them (Mirror and Smooth applied; parts hidden by a swap set out).
 * - previewCamera: the front of the parts wearing the texture (a face), fitted to the window.
 * - ModelPreview: the window. update(pixels) swaps in the painted texture; drag turns it, the wheel zooms,
 *   a double-click faces it front on again; Hide folds it to its title bar, which drags it about. */
import {cameraFrame, paint} from './viewport.mjs';
import {overlayPicture} from './texture-picture.mjs';
import {createDepthPass} from './depth-pass.mjs';
import {evaluatePart} from './model.mjs';
import {hiddenBySwap} from './layers.mjs';

/** The parts the preview draws, finished as 3D Nowdz shows them. */
export function previewItems(model) {
  return model.parts.filter(p => p.visible !== false && p.mesh.faces.length && !hiddenBySwap(model, p))
    .map(p => ({mesh: evaluatePart(p), palette: model.palette, partId: p.id}));
}

/** A camera looking at the front of the parts that wear `textureId` (the whole model when none do), from far
 * enough that they fill most of the window. */
export function previewCamera(model, items, textureId, fov = .7) {
  const wearing = new Set(model.parts.filter(p => p.mesh.faces.some(f => f.t === textureId)).map(p => p.id));
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const item of items) {
    if (wearing.size && !wearing.has(item.partId)) continue;
    for (const p of item.mesh.verts) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); }
  }
  if (!(hi[0] >= lo[0])) return {yaw: 0, pitch: 0, dist: 4, target: [0, 1, 0], ortho: false, fov};
  const target = lo.map((v, k) => (v + hi[k]) / 2), size = Math.max(hi[0] - lo[0], hi[1] - lo[1], 1e-3);
  return {yaw: 0, pitch: 0, dist: size * .62 / Math.tan(fov / 2) + (hi[2] - lo[2]) / 2, target, ortho: false, fov};
}

export class ModelPreview {
  /** `model`: a copy of the model; `textureId`: the texture being painted, `width` × `height` pixels; `text(key)`: the
   * interface's words. The model's other textures are loaded from their pictures. */
  constructor({model, textureId, width, height, text, parent = document.body}) {
    this.model = model; this.textureId = textureId; this.items = previewItems(model);
    this.home = previewCamera(model, this.items, textureId); this.camera = {...this.home};
    // Drawn through a depth buffer with perspective-correct textures, as 3D Nowdz draws (the canvas fallback bends
    // textures across big faces); without WebGL, the fallback.
    this.depth = createDepthPass();
    this.textures = new Map(); this.frameRequest = 0;
    // The model's other textures as they are; the painted one is the live picture.
    for (const tex of model.textures ?? []) {
      if (tex.id === textureId || !tex.src) continue;
      const img = new Image(); img.onload = () => { this.textures.set(tex.id, img); this.draw(); }; img.src = tex.src;
    }
    this.live = document.createElement('canvas'); this.live.width = width; this.live.height = height;
    this.canvas = Object.assign(document.createElement('canvas'), {className: 'model-preview-canvas'});
    this.canvas.setAttribute('role', 'img'); this.canvas.setAttribute('aria-label', text('modeler.paint.preview'));
    const title = Object.assign(document.createElement('span'), {className: 'model-preview-title', textContent: text('modeler.paint.preview')});
    this.toggle = Object.assign(document.createElement('button'), {type: 'button', className: 'model-preview-toggle'});
    this.hint = Object.assign(document.createElement('p'), {className: 'model-preview-hint', textContent: text('modeler.paint.previewHint')});
    this.head = Object.assign(document.createElement('div'), {className: 'model-preview-head'});
    this.head.append(title, this.toggle);
    this.root = Object.assign(document.createElement('section'), {className: 'model-preview'});
    this.root.setAttribute('aria-label', text('modeler.paint.preview'));
    this.root.append(this.head, this.canvas, this.hint);
    this.text = text; this.folded = false; this.setFolded(false);
    this.toggle.addEventListener('click', () => this.setFolded(!this.folded));
    this.listen(); parent.append(this.root); this.draw();
  }
  setFolded(folded) {
    this.folded = folded; this.root.classList.toggle('is-folded', folded);
    this.toggle.textContent = this.text(folded ? 'modeler.paint.previewShow' : 'modeler.paint.previewHide');
    this.toggle.setAttribute('aria-expanded', String(!folded));
    if (!folded) this.draw();
  }
  /** Turning (drag on the picture), zooming (wheel), front on again (double-click), and moving the window (drag its title bar). */
  listen() {
    let drag = null;
    this.canvas.addEventListener('pointerdown', e => { drag = {x: e.clientX, y: e.clientY, yaw: this.camera.yaw, pitch: this.camera.pitch}; this.canvas.setPointerCapture(e.pointerId); });
    this.canvas.addEventListener('pointermove', e => {
      if (!drag) return;
      this.camera.yaw = drag.yaw - (e.clientX - drag.x) * .01;
      this.camera.pitch = Math.max(-1.5, Math.min(1.5, drag.pitch + (e.clientY - drag.y) * .01));
      this.draw();
    });
    const stop = () => { drag = null; };
    this.canvas.addEventListener('pointerup', stop); this.canvas.addEventListener('pointercancel', stop);
    this.canvas.addEventListener('wheel', e => { e.preventDefault(); this.camera.dist = Math.max(.05, Math.min(50, this.camera.dist * Math.exp(e.deltaY * .0015))); this.draw(); }, {passive: false});
    this.canvas.addEventListener('dblclick', () => { this.camera = {...this.home}; this.draw(); });
    let move = null;
    this.head.addEventListener('pointerdown', e => {
      if (e.target === this.toggle) return;
      const box = this.root.getBoundingClientRect(); move = {dx: e.clientX - box.left, dy: e.clientY - box.top}; this.head.setPointerCapture(e.pointerId);
    });
    this.head.addEventListener('pointermove', e => {
      if (!move) return;
      const w = this.root.offsetWidth, h = this.root.offsetHeight;
      Object.assign(this.root.style, {left: `${Math.max(0, Math.min(innerWidth - w, e.clientX - move.dx))}px`, top: `${Math.max(0, Math.min(innerHeight - h, e.clientY - move.dy))}px`, right: 'auto', bottom: 'auto'});
    });
    const drop = () => { move = null; };
    this.head.addEventListener('pointerup', drop); this.head.addEventListener('pointercancel', drop);
  }
  /** The painted texture as it is now: RGBA pixels the texture's size. */
  update(pixels) {
    const {width, height} = this.live;
    this.live.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(pixels.buffer, pixels.byteOffset, width * height * 4), width, height), 0, 0);
    this.textures.set(this.textureId, this.live);
    this.version = (this.version ?? 0) + 1;
    // Redrawn in place: the depth pass uploads it again.
    this.live.textureVersion = this.version;
    this.draw();
  }
  /** The textures as drawn: an overlay one over its faces' colours (texture-picture.mjs), as 3D Nowdz and the stage show
   * it; the painted one is remade with each update, the others once. */
  shownTextures() {
    const shown = new Map(this.textures);
    this.overlays ??= new Map();
    for (const tex of this.model.textures ?? []) {
      const image = this.textures.get(tex.id);
      if (!tex.overlay || !image) continue;
      const made = this.overlays.get(tex.id);
      const picture = made?.image === image && made.version === this.version ? made.picture : overlayPicture(this.model, tex, image);
      this.overlays.set(tex.id, {image, version: this.version, picture});
      shown.set(tex.id, picture);
    }
    return shown;
  }
  show(on) { this.root.hidden = !on; if (on) this.draw(); }
  draw() {
    if (this.frameRequest || this.folded) return;
    this.frameRequest = requestAnimationFrame(() => { this.frameRequest = 0; this.drawNow(); });
  }
  drawNow() {
    if (this.folded || this.root.hidden) return;
    const box = this.canvas.getBoundingClientRect(), dpr = devicePixelRatio || 1, w = Math.max(10, box.width), h = Math.max(10, box.height);
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) { this.canvas.width = Math.round(w * dpr); this.canvas.height = Math.round(h * dpr); }
    const ctx = this.canvas.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
    paint(ctx, cameraFrame(this.camera, w, h), this.items, {showGrid: false, references: [], refImages: new Map(), depth: this.depth, textures: this.shownTextures()});
    this.drawn = (this.drawn ?? 0) + 1;
  }
  destroy() { cancelAnimationFrame(this.frameRequest); this.depth.release(); this.root.remove(); }
}
