/**
 * The pictures Layout view draws the scene with (StykNowdz; docs/LAYOUT-VIEW.md): each layer's card and each 3D figure,
 * drawn by the engine on its preview worker (`layout-picture`, styk-wasm Previews::layout_picture) with the CPU
 * rasterizer, the way the fill's composite is (engine-composite.mjs), so they come on every graphics setup.
 *
 * A 3D figure can also come posed in 3D (`layout-figure`, styk-wasm Previews::layout_figure; layout-meshes.mjs), for
 * Layout view to draw itself from any angle: one pose a frame, whatever the angle.
 *
 * One picture is drawn at a time, newest wish first; a wish for a slot (a layer's card, a figure) replaces the one before
 * it. Until a slot's picture for the frame on show comes, the last one drawn for that slot stands in. Pictures are kept
 * only for the slots on show, and all go when Layout view closes.
 */
import {enginePreviews} from '../engine/engine-previews.mjs';
import {pictureSize} from './layout-scene.mjs';
import {readPosedMesh, samePose} from './layout-meshes.mjs';

/** Layout view turns a figure in steps of this many degrees: a picture per step, not per pixel of an orbit. */
export const TURN_STEP = 5;
const turnStep = angle => Math.round(angle / TURN_STEP) * TURN_STEP;
/** A number for each document the editor has held (its token is an object), for picture keys. */
const documents = new WeakMap();
let lastDocument = 0;
const documentNumber = token => token !== null && typeof token === 'object' ? (documents.get(token) ?? (documents.set(token, ++lastDocument), lastDocument)) : token;
/** What a pose wish is answered with when the engine has no such 3D figure. */
const NOT_3D = Symbol('not a 3D figure');
const abortError = () => new DOMException('The Layout view picture was superseded.', 'AbortError');

/** The key of a wish: everything its picture depends on. */
export function pictureKey({document = '', revision, tick, layer = '', uid = -1, turn = [0, 0], region, width, height}) {
  return [document, revision, tick, layer, uid, turn[0], turn[1], region.x, region.y, region.width, region.height, width, height].map(v => typeof v === 'number' ? Math.round(v * 1000) / 1000 : v).join('|');
}

/** The world-to-pixel matrix of a picture of `region` at `scale` pixels a world unit. */
export const pictureMatrix = (region, scale) => [scale, 0, 0, scale, -region.x * scale, -region.y * scale];

/**
 * @param {object} options
 * @param {(report: object, revision: number, check: () => void) => Promise<string|null>} options.document brings the
 *   engine's document to the editor's (engine-document.mjs); resolves why it cannot, null once it holds it
 * @param {() => object|undefined} options.engine the stage's engine, once it has one
 * @param {() => {report: object, revision: number, tick: number, document?: unknown}} options.current the editor now (`document`: which
 *   document it holds, so another project's pictures are never shown for this one)
 * @param {() => void} options.onReady a picture came: draw again
 */
export function createLayoutPictures({document, engine, current, onReady = () => {}, previews = enginePreviews,
  makeBitmap = ({pixels, width, height}) => createImageBitmap(new ImageData(new Uint8ClampedArray(pixels), width, height))}) {
  /** By slot: the picture drawn last (`key`, `bitmap`) and the wish waiting (`spec`). */
  const slots = new Map();
  let running = null, closed = false;

  function slotOf(name) {
    let slot = slots.get(name);
    if (!slot) slots.set(name, slot = {key: null, bitmap: null, wish: null});
    return slot;
  }

  async function draw(name, wish) {
    const worker = await previews(), live = engine();
    if (!worker?.usable || !live) return null;
    const {report, revision, tick, document: token} = current();
    if (revision !== wish.revision || tick !== wish.tick || documentNumber(token) !== wish.document) return null;
    const reason = await document(report, revision, () => { if (closed) throw abortError(); });
    if (reason || closed) return null;
    if (wish.kind === 'mesh') {
      const answer = await worker.request(() => ({operation: 'layout-figure', address: live.handle.address(), revision, tick, uid: wish.uid}),
        {discard: message => live.handle.forget_address(message.address)});
      if (answer?.refused === 'none') return NOT_3D;
      const mesh = answer?.mesh && !closed ? readPosedMesh(new Float32Array(answer.mesh)) : null;
      // Which revision it is the pose of (Layout view keeps showing a placed figure where it went until its new pose comes).
      if (mesh) mesh.revision = revision;
      return mesh;
    }
    const answer = await worker.request(() => ({operation: 'layout-picture', address: live.handle.address(), revision, tick, layer: wish.layer ?? '', uid: wish.uid ?? -1,
      turn: wish.turn ?? [0, 0], x: 0, y: 0, width: wish.width, height: wish.height, matrix: pictureMatrix(wish.region, wish.scale)}),
    {discard: message => live.handle.forget_address(message.address)});
    if (!answer?.pixels || closed) return null;
    return makeBitmap(answer);
  }

  /** Draws the waiting wishes one after another. */
  async function pump() {
    if (running || closed) return;
    running = (async () => {
      for (;;) {
        const entry = [...slots.entries()].find(([, slot]) => slot.wish);
        if (!entry || closed) break;
        const [name, slot] = entry, wish = slot.wish;
        slot.wish = null;
        let bitmap = null;
        try { bitmap = await draw(name, wish); } catch (error) { if (error?.name !== 'AbortError') console.warn('Layout view: a picture was not drawn', error); }
        if (closed) { bitmap?.close?.(); break; }
        // A figure the engine does not pose in 3D is not asked for again at this frame.
        if (bitmap === NOT_3D) { slot.key = wish.key; continue; }
        if (bitmap) {
          // A figure that kept still keeps the pose it had, and with it the triangles made of it.
          if (wish.kind === 'mesh' && slot.bitmap?.points && samePose(slot.bitmap, bitmap)) slot.bitmap.revision = bitmap.revision;
          else {
            slot.bitmap?.close?.();
            slot.bitmap = bitmap;
          }
          slot.key = wish.key;
          onReady();
        }
      }
    })().finally(() => { running = null; if (!closed && [...slots.values()].some(slot => slot.wish)) pump(); });
  }

  return {
    /** The picture of slot `name` for `spec` ({layer} or {uid, turn}, its `region`), or the last one drawn for the slot
     * while it comes (null before any). Asks for it when it is not the one shown. */
    picture(name, spec) {
      if (closed) return null;
      const {revision, tick, document: token} = current();
      const size = pictureSize(spec.region);
      const turn = spec.uid === undefined ? [0, 0] : spec.turn.map(turnStep);
      const wish = {...spec, turn, document: documentNumber(token), revision, tick, scale: size.scale, width: size.width, height: size.height};
      wish.key = pictureKey(wish);
      const slot = slotOf(name);
      if (slot.key !== wish.key && slot.wish?.key !== wish.key) { slot.wish = wish; pump(); }
      return slot.bitmap;
    },
    /** The 3D figure `uid` posed in 3D at the frame on show (readPosedMesh), in slot `name`, or the last pose that came for
     * the slot while it comes (null before any). Asks for it when it is not the one shown. */
    mesh(name, uid) {
      if (closed) return null;
      const {revision, tick, document: token} = current();
      const wish = {kind: 'mesh', uid, document: documentNumber(token), revision, tick};
      wish.key = ['mesh', wish.document, revision, tick, uid].join('|');
      const slot = slotOf(name);
      if (slot.key !== wish.key && slot.wish?.key !== wish.key) { slot.wish = wish; pump(); }
      return slot.bitmap;
    },
    /** Lets go of the slots not in `names` (the layers and figures no longer on show). */
    keep(names) {
      for (const [name, slot] of slots) if (!names.has(name)) { slot.bitmap?.close?.(); slots.delete(name); }
    },
    /** Lets go of every picture; later wishes start again. */
    clear() {
      for (const slot of slots.values()) slot.bitmap?.close?.();
      slots.clear();
    },
    /** Layout view closed: drops every picture and stops drawing. */
    close() {
      closed = true;
      this.clear();
    },
    reopen() { closed = false; },
    get size() { return slots.size; },
  };
}
