/** 3D Nowdz workspace (docs/BLENDER-LITE.md): a full-window 3D modeler
 * over the app. Object mode arranges parts, Edit mode shapes their polygons,
 * Bones mode builds the skeleton the figure is posed with. Everything works
 * on a plain model document (model.mjs); `onDone(model)` hands it back. */
import {skeletonFile, readSkeletonFile, applySkeleton} from './skeleton-file.mjs';
import {appendParts} from './append-model.mjs';
import {appendPicker} from './append-picker.mjs';
import {t} from '../localization.mjs';
import {faceCopy, reversedFace, adoptTextures, remapFaceTextures, addTexture, removeTexture, facesUsingTexture, textureFromBytes, dataUrlBytes, TEXTURE_LIMIT, withStageTextures, textureMiddle, insidesOf} from './uv.mjs';
import {bakeColours as bakeFaceColours, blankTexture, canvasOf, overlayPicture, overlayKey, layoutPicture, TEXTURE_SIZES, newTextureSide, resizedTexture} from './texture-picture.mjs';
import {unwrapParts} from './unwrap.mjs';
import {createUVEditor} from './uv-editor.mjs';
import * as M from './mesh.mjs';
import {PRIMITIVES, PRIMITIVE_SETTINGS, primitiveDefaults, primitiveSettings, baseCharacter, DEFAULT_PALETTE} from './primitives.mjs';
import {emptyModel, addPart, evaluatePart, evaluateModel, readModel, SMOOTH_MAX, BILLOWS, PUFFS, CLOTHS} from './model.mjs';
import {sideResolver, addBone, boneOrder, deleteBones, symmetrizeBones, humanoidSkeleton, baseCharacterSkeleton, partWeights, sideOf, otherSide, faceSkeleton, setFace, faceOf, FACE_CUTS, pullOf, setPull, STRENGTH_MAX, SWAYS, swayOf, bendyOf, setBendy, bendyLinks, setSway, swayCollides, setSwayCollide, boneState, isMerged, skinningMethod, groupWeights, completeSkin, headBone} from './armature.mjs';
import {addFolder, folderOf, foldersWithin, partsIn, moveToFolder, nestFolder, ungroupFolder, deleteFolder, dropEmptyFolders, bonesBelow, groupBone, looseBone, mergeBone, unmergeBone,
  originOf, setOrigin, connections, tracedLines, lineOf, otherEnd, swapChoiceOf, hiddenBySwap, showChoice, swapSetProblem, makeSwapSet, plainFolder, choiceKey, choicesOf} from './layers.mjs';
import {starterFace, stickToFace, faceFrame, facePart} from './face-sets.mjs';
import {faceUnwrap, uvAtFront, starterLayout} from './face-2d.mjs';
import {starterArt, artSize} from '../face-starter-art.mjs';
import {readFace, faceRecipe, composeFace, recipeImages, featureValue, FACE_FEATURES, FACE_STATES} from '../face-rig.mjs';
import {newLayerFace, fillFromNames, layerFeatures, layerTextureUses, forgetLayerTexture, isEyeBoneName, isBrowBoneName} from './face-layers.mjs';
import {createFaceLayerUI} from './face-layers-ui.mjs';
import {exportObj, importObj} from './obj-format.mjs';
import {exportGlb, importGltf} from './gltf-format.mjs';
import {exportFbx, importFbx} from './fbx-format.mjs';
import {exportStl, importStl} from './stl-format.mjs';
import {startBlenderLink, applyBlenderLink} from './blender-link.mjs';
import {engineRequest, applyEngineResult, chainOf} from './blender-engine.mjs';
import {GRADIENT_TYPES, MIRROR_WAYS, gradientFactor, gradientWeight, invertWeight, levelsWeight, quantizeWeight, cleanPairs, mirroredPairs, mirrorPartners, mirrorTakes} from './weight-tools.mjs';
import {startStroke, startDab, paintPoint, pointsAround, dabAverage, weightAt, clearPainted, paintedCount, mirrorBone, PAINT_MODES, BLENDS, invertedBrush, handOffOn, groupWeightIn} from './weight-paint.mjs';
import {remapStoredWeights, normalizeStoredWeights, setStoredWeights, clearStoredWeights, storedWeights} from './weight-manager.mjs';
import {pointerSample, spacedDabs, facesViewer, smearSource} from './paint-stroke.mjs';
import {createGlowMarks} from './glow-ui.mjs';
import {glowImages} from './glow-images.mjs';
import {hasGlow} from './glow.mjs';
import {createTexturePainting, layersOf} from './texture-paint-ui.mjs';
import {createImagePool} from './history-images.mjs';
import {autoNormalizeOn, isGroupLocked, setGroupLock, vertexGroups, groupOf, groupName, addGroup, renameGroup, removeGroup} from './vertex-groups.mjs';
import {BENDY_MAX, BENDY_EASE_MAX} from '../bendy-bones.mjs';
import {poseFrames, posedBy, posedMesh, posedPoint, turnBone, axisAngle, isPosed} from './pose.mjs';
import {defaultCamera, cameraFrame, VIEWS, paint, pickPolygon, insidePolygon, segmentPixelDistance, VIEW_COLORS, openOf, referenceCorners} from './viewport.mjs';
import {createDepthPass} from './depth-pass.mjs';
import * as X from './matrix.mjs';
import {TopologyError, assertValidMesh} from './topology.mjs';
import {outlineHull, partOutline, partInk, toonSettings, storedToon, OUTLINE_DEFAULTS, OUTLINE_MAX, LINE_WEIGHT_MAX} from './toon.mjs';
import {TOON_DEFAULTS, shadowColor} from '../toon-shading.mjs';
import {MESH_LIMITS} from '../spatial-mesh.mjs';
import {icon as iconMarkup} from '../icons.mjs';

const el = (tag, props = {}, children = []) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (v !== undefined && v !== null && v !== false) node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of [].concat(children)) if (c !== null && c !== undefined && c !== false) node.append(c);
  return node;
};
const deg = r => Math.round(r * 180 / Math.PI * 100) / 100;
const rad = d => d * Math.PI / 180;
const fmt = v => String(Math.round(v * 1000) / 1000);
// Modal transforms driven by the pointer.
const TRANSFORMS = ['grab', 'rotate', 'scale', 'shear'];
/** Start > Examples: [file in ./examples, label, hint]. */
const EXAMPLES = [['juniper', "modeler.exampleJuniper", "modeler.exampleJuniperHint"], ['kettle', "modeler.exampleKettle", "modeler.exampleKettleHint"]];
const hex = rgb => '#' + rgb.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
const rgbOf = value => [1, 3, 5].map(i => parseInt(value.slice(i, i + 2), 16));

// Open in Blender (desktop only): one link per window. It outlives the Model tab;
// changes saved in Blender while the tab is closed wait for it to open again.
const desktop = () => (typeof window !== 'undefined' ? window.stykDesktop : null);
const blender = {link: null, open: null, subscribed: false};
// Blender tools (desktop only): which engine runs them, asked once per window.
let engineInfo = null;
const engineStatus = () => engineInfo ??= desktop()?.blenderEngineStatus ? desktop().blenderEngineStatus().catch(() => ({available: false})) : Promise.resolve(null);
function listenToBlender() {
  if (blender.subscribed || !desktop()?.onBlenderChanged) return;
  blender.subscribed = true;
  desktop().onBlenderChanged(event => {
    const link = blender.link; if (!link || event?.token !== link.token) return;
    if (event.closed) { link.closed = true; blender.open?.blenderClosed(); return; }
    if (Number.isFinite(event.seq) && event.seq > link.seen) { link.waiting = event.seq; blender.open?.pullBlender(); }
  });
}

/**
 * Open the modeler. Resolves nothing; calls `onDone(model)` when the user
 * adds the model to the animation and `onClose()` when they leave. Returns
 * {close, element, state} (state for tests).
 */
/** `draft`: an unfinished model left open last time ({model, camera}), carried on from.
 * onClose(draft) gets the unfinished model when it was closed without Add / Update
 * (null when nothing was changed or it was added), so leaving never loses work. */
/** A Mirror mode part's mesh with its mirrored half made real (its own points and faces,
 * weights naming the other side's bones resolved to them), in the part's own space. */
export function appliedMirror(model, p) {
  const m = M.objectMatrix(p), mesh = M.transformMesh(M.mirrored(M.transformMesh(p.mesh, m), undefined, {mirrorU: p.mirrorU}), X.invert(m)), resolve = sideResolver(model);
  remapStoredWeights(mesh, resolve);
  // Kept points must follow the topology rules, like any edit (a refusal leaves the part as it was).
  assertValidMesh(mesh, `Applying the mirror on “${p.name}”`);
  return mesh;
}
/** What a .nowdz model file says it is. */
const MODEL_FILE_FORMAT = 'stykNowdz.model';
export function openModeler({host = document.body, top = 0, model: initial = null, editing = false, draft = null, onDone, onClose, onPaintTexture = null, onSave = null} = {}) {
  if (draft?.model) initial = draft.model;
  const repairedAtStart = [];
  let model = initial ? readModel(initial, {repaired: repairedAtStart}) : emptyModel();
  const S = {facePreview: {}, faceImages: new Map(), faceCanvas: null, faceFeature: undefined, mode: 'object', posing: false, pose: new Map(), skeletonOpen: true, openLines: new Set(), connect: null, second: null, selectMode: 'vert', parts: new Set(), active: model.parts[0]?.id ?? null, verts: new Set(), bones: new Set(), boneEnd: null,
    depth: createDepthPass(), camera: defaultCamera(), showTextures: true, texImages: new Map(), xray: false, wire: false, grid: true, toonPreview: Boolean(model.toon?.shadows || model.parts.some(q => q.outline?.on)), soft: false, softRadius: .25, softFalloff: 'smooth', showBones: false, weights: false, modal: null, hover: null, polys: [], undo: [], redo: [], cache: new Map(), refImages: new Map()};
  const listeners = new AbortController(), signal = listeners.signal;
  // Told when the open popover closes (the face panels, which set it once they exist).
  let popoverClosed = null;

  // ---------- history ----------
  // Texture images are large: undo steps hold a short key for each, and each image is kept once (history-images.mjs).
  const imagePool = createImagePool(), imageKey = imagePool.key;
  /** Every image a model holds, as [object, key] pairs: textures and the 2D face's drawings. */
  const imageSlots = m => [...(m.textures ?? []).flatMap(tex => [[tex, 'src'], ...(tex.layers ?? []).filter(l => l.src).map(l => [l, 'src'])]),
    ...(m.face?.features ?? []).flatMap(f => [...(f.states ?? []).flatMap(st => ['under', 'over'].filter(k => st[k]).map(k => [st, k])), ...(f.pupil?.src ? [[f.pupil, 'src']] : [])])];
  const snapshot = () => {
    const slots = imageSlots(model), sources = slots.map(([o, k]) => o[k]);
    for (const [o, k] of slots) o[k] = imageKey(o[k]);
    try { return JSON.stringify({model, parts: [...S.parts], active: S.active, verts: [...S.verts], bones: [...S.bones], mode: S.mode}); }
    finally { slots.forEach(([o, k], i) => { o[k] = sources[i]; }); }
  };
  /** Whether a history value is a picture (a texture without one is dropped when the model is read again). */
  const isPicture = src => typeof src === 'string' && src.startsWith('data:image/');
  const restore = text => {
    const v = JSON.parse(text); for (const [o, k] of imageSlots(v.model)) o[k] = imagePool.get(o[k]) ?? o[k];
    // A texture the history can't give a picture keeps the one it has now rather than lose it.
    for (const tex of v.model.textures ?? []) if (!isPicture(tex.src)) { const now = model.textures?.find(x => x.id === tex.id)?.src; if (isPicture(now)) tex.src = now; }
    // The parts the step put back as they are now keep their evaluated shapes and outlines (an evaluated part depends on
    // the part alone): an undo rebuilds what it changed, not the whole model. Everything else derived is rebuilt.
    const now = new Map(model.parts.map(p => [p.id, JSON.stringify(p)])), same = new Set(v.model.parts.filter(p => now.get(p.id) === JSON.stringify(p)).map(p => p.id));
    model = v.model; S.parts = new Set(v.parts); S.active = v.active; S.verts = new Set(v.verts); S.bones = new Set(v.bones); S.mode = v.mode;
    for (const key of [...S.cache.keys()]) {
      const id = typeof key === 'number' ? key : typeof key === 'string' && key.startsWith('hull:') ? Number(key.slice(5)) : NaN;
      if (!same.has(id)) S.cache.delete(key);
    }
    syncRefs(); refresh();
  };
  /** Run a change as one undo step. A change that would break a mesh is
   * refused: the model goes back to how it was, the full topology report is
   * printed to the console, and the reason shows in the status line. */
  const commit = (fn, {keepRedo = false} = {}) => {
    const before = snapshot();
    let result;
    S.lastOp = null;
    try { result = fn(); }
    catch (error) { restore(before); refuse(error); return undefined; }
    S.undo.push(before); if (S.undo.length > 120) S.undo.shift(); if (!keepRedo) S.redo = []; touch(); return result;
  };
  /** Run an edit that starts an interactive move: on failure nothing changes and no move starts. */
  const attempt = fn => { const before = snapshot(); try { return fn(); } catch (error) { restore(before); refuse(error); return undefined; } };
  function refuse(error) {
    if (error instanceof TopologyError || error instanceof RangeError || error?.modelerMessage) { toast(error.message); return; }
    throw error;
  }
  // A brush stroke's undo step holds only the points it changed ({"weights": …}, with the selection), not
  // the whole model: [part id, [[point, stored weights or null], …]] each. Undoing one stores the same
  // points as they are now for redo. A step for a whole model is a snapshot, as before.
  const where = () => ({parts: [...S.parts], active: S.active, verts: [...S.verts], bones: [...S.bones], mode: S.mode});
  const isWeightStep = entry => entry.startsWith('{"weights":');
  // A texture paint stroke's undo step holds only the pictures it changed ({"textures": …}): each texture's picture and
  // layers as pool keys, as they were.
  const isTextureStep = entry => entry.startsWith('{"textures":');
  const textureState = ids => ids.flatMap(id => { const tex = model.textures?.find(x => x.id === id); return tex ? [[id, {src: imageKey(tex.src),
    ...(tex.layers ? {layers: tex.layers.map(l => ({...l, ...(l.src ? {src: imageKey(l.src)} : {})})), layersMark: tex.layersMark} : {})}]] : []; });
  const textureStep = (ids, at) => JSON.stringify({textures: textureState(ids), ...at});
  const textureStepNow = entry => textureStep(JSON.parse(entry).textures.map(([id]) => id), where());
  function restoreTextures(entry) {
    const v = JSON.parse(entry);
    for (const [id, state] of v.textures) {
      const tex = model.textures?.find(x => x.id === id); if (!tex) continue;
      const src = imagePool.get(state.src); if (isPicture(src)) tex.src = src;
      if (state.layers) { tex.layers = state.layers.map(l => ({...l, ...(l.src ? {src: imagePool.get(l.src) ?? l.src} : {})})); tex.layersMark = state.layersMark; }
      else { delete tex.layers; delete tex.layersMark; }
    }
    S.parts = new Set(v.parts); S.active = v.active; S.verts = new Set(v.verts); S.bones = new Set(v.bones); S.mode = v.mode; S.faceCanvas = null; refresh();
  }
  /** Run `fn`, which changes only the pictures of textures `ids`, as one undo step (Texture Paint's strokes). With
   * `whole`, a snapshot taken before the stroke changed more (made a texture's inside), that is the step. */
  function textureCommit(ids, fn, whole = null) {
    const before = whole ?? textureStep(ids, where());
    S.lastOp = null; fn();
    S.undo.push(before); if (S.undo.length > 120) S.undo.shift(); S.redo = []; S.faceCanvas = null; pruneImages(); refresh();
  }
  /** Forget pictures no undo step and nothing in the model names any more (painting makes a new picture a stroke). */
  let prunedAt = 0;
  function pruneImages() {
    if (imagePool.size < prunedAt + 32) return;
    const keep = new Set(imageSlots(model).map(([o, k]) => o[k]));
    for (const entry of [...S.undo, ...S.redo]) for (const m of entry.matchAll(/"(pool:\d+)"/g)) keep.add(m[1]);
    imagePool.prune(keep);
    prunedAt = imagePool.size;
  }
  const weightStep = (points, at) => JSON.stringify({weights: points, ...at});
  function strokeUndo(d) {
    return weightStep([...d.parts].map(([id, state]) => [id, [...state.before]]).filter(([, list]) => list.length), d.where);
  }
  function weightStepNow(entry) {
    const v = JSON.parse(entry);
    return weightStep(v.weights.map(([id, list]) => { const q = model.parts.find(p => p.id === id); return [id, list.map(([i]) => [i, storedWeights(q.mesh, i)?.map(pair => pair.slice()) ?? null])]; }), where());
  }
  function restoreWeights(entry) {
    const v = JSON.parse(entry);
    for (const [id, list] of v.weights) { const q = model.parts.find(p => p.id === id); if (!q) continue; for (const [i, pairs] of list) { if (pairs) setStoredWeights(q.mesh, i, pairs); else clearStoredWeights(q.mesh, [i]); } }
    S.parts = new Set(v.parts); S.active = v.active; S.verts = new Set(v.verts); S.bones = new Set(v.bones); S.mode = v.mode; S.cache.clear(); syncRefs(); refresh();
  }
  const undo = () => { if (!S.undo.length) return; S.lastOp = null; const entry = S.undo.pop(); if (isWeightStep(entry)) { S.redo.push(weightStepNow(entry)); restoreWeights(entry); } else if (isTextureStep(entry)) { S.redo.push(textureStepNow(entry)); restoreTextures(entry); } else { S.redo.push(snapshot()); restore(entry); } };
  const redo = () => { if (!S.redo.length) return; S.lastOp = null; const entry = S.redo.pop(); if (isWeightStep(entry)) { S.undo.push(weightStepNow(entry)); restoreWeights(entry); } else if (isTextureStep(entry)) { S.undo.push(textureStepNow(entry)); restoreTextures(entry); } else { S.undo.push(snapshot()); restore(entry); } };
  const touch = (partId = null) => { if (partId) S.cache.delete(partId); else S.cache.clear(); refresh(); };
  let finished = false;

  const part = id => model.parts.find(p => p.id === id);
  const activePart = () => part(S.active);
  // Faces hidden in Edit mode (H) leave the part being edited; elsewhere it shows whole.
  const hidingIn = p => S.mode === 'edit' && p.id === S.active && Boolean(p.mesh.vdata?.hide);
  const shownFaces = mesh => { const hide = mesh.vdata?.hide; return hide ? mesh.faces.filter(f => !f.v.some(v => hide[v])) : mesh.faces; };
  const evaluated = p => {
    const key = p.id, hit = S.cache.get(key), hiding = hidingIn(p);
    if (hit && hit.hiding === hiding) return hit.mesh;
    const mesh = evaluatePart(hiding ? {...p, mesh: {...p.mesh, faces: shownFaces(p.mesh)}} : p); S.cache.set(key, {mesh, hiding}); return mesh;
  };
  // A part's outline shell, rebuilt when its surface or outline settings change.
  const hullOf = p => {
    const outline = partOutline(p, model.palette.length);
    if (!outline) return null;
    const mesh = evaluated(p), key = `hull:${p.id}`, hit = S.cache.get(key);
    if (hit?.mesh === mesh && ['thickness', 'color', 'fromPart', 'darken'].every(k => hit[k] === outline[k])) return hit.hull;
    const hull = outlineHull(mesh, outline.thickness, outline.color, outline);
    S.cache.set(key, {mesh, ...outline, hull}); return hull;
  };

  // ---------- DOM ----------
  const canvas = el('canvas', {class: 'modeler-canvas', tabindex: '0', 'aria-label': t("modeler.viewport")});
  const status = el('div', {class: 'modeler-status', role: 'status'});
  const outliner = el('div', {class: 'modeler-list'}), palette = el('div', {class: 'modeler-palette'}), props = el('div', {class: 'modeler-props'});
  const button = (label, onclick, {title, pressed, icon} = {}) => el('button', {type: 'button', class: 'modeler-button', title: title ?? label, 'aria-pressed': pressed === undefined ? undefined : String(Boolean(pressed)), onclick}, icon ? [el('span', {class: 'modeler-key', text: icon}), label] : label);
  /** The app's own line icons (src/icons.mjs), as elements. */
  const glyph = name => { const tpl = document.createElement('template'); tpl.innerHTML = iconMarkup(name); return tpl.content.firstElementChild; };
  const iconButton = (name, label, onclick, extra = '') => { const b = el('button', {type: 'button', class: `modeler-button modeler-icon-only ${extra}`.trim(), title: label, 'aria-label': label, onclick}); b.append(glyph(name)); return b; };
  const quiet = (label, onclick, title) => { const b = button(label, onclick, {title}); b.classList.add('modeler-quiet'); return b; };
  const header = el('div', {class: 'modeler-bar'});
  const layersHead = el('div', {class: 'modeler-layers-head'}, [el('h3', {text: t("modeler.layers")}), iconButton('plus', t("modeler.layersAdd"), e => layersMenu(e.currentTarget), 'modeler-layers-add')]);
  const left = el('aside', {class: 'modeler-side'}, [layersHead, outliner, el('div', {class: 'modeler-row'}, [
    button(t("modeler.duplicate"), () => duplicateParts(), {title: t("modeler.duplicateHint")}),
    button(t("modeler.delete"), () => deleteSelection(), {title: t("modeler.deleteHint")})]), el('h3', {text: t("modeler.colors")}), palette,
    el('p', {class: 'modeler-hint', text: t("modeler.colorsHint")})]);
  const right = el('aside', {class: 'modeler-side modeler-side-right'}, [props]);
  // The second view: a small read-only view of the model from another side, kept up to
  // date while you work, so features can be placed on a face without turning the main view.
  const secondCanvas = el('canvas', {class: 'modeler-second-canvas', 'aria-hidden': 'true'});
  const secondBox = el('div', {class: 'modeler-second', hidden: true}, [secondCanvas]);
  // Weight painting's own tools, as in Photoshop: a tool rail down the left of the view and the
  // tool's options in a bar along its top, shown while painting.
  const paintRail = el('div', {class: 'modeler-paint-rail', role: 'toolbar', 'aria-orientation': 'vertical', 'aria-label': t("modeler.paintTools"), hidden: true});
  const paintBar = el('div', {class: 'modeler-paint-bar', role: 'toolbar', 'aria-label': t("modeler.paintOptions"), hidden: true});
  const stage = el('div', {class: 'modeler-stage'}, [canvas, paintRail, paintBar, secondBox]);
  // The rail starts under the options bar, however many lines the bar takes.
  new ResizeObserver(() => { paintRail.style.insetBlockStart = `${paintBar.offsetTop + paintBar.offsetHeight + 8}px`; }).observe(paintBar);
  const root = el('div', {class: 'modeler', role: 'dialog', 'aria-modal': 'true', 'aria-label': t("modeler.title")}, [header, el('div', {class: 'modeler-main'}, [left, stage, right]), status]);
  // Docked under the app's band (the Model tab) when `top` is given.
  if (top) root.style.top = `${top}px`;
  host.append(root);

  const segmented = (options, value, onpick) => el('div', {class: 'modeler-segmented', role: 'group'}, options.map(([id, label, title]) =>
    el('button', {type: 'button', class: 'modeler-button', 'aria-pressed': String(id === value), title: title ?? label, onclick: () => onpick(id)}, label)));

  function renderHeader() {
    const badge = el('span', {class: 'modeler-title-badge'}); badge.append(glyph('ws-model'));
    header.replaceChildren(...[
      el('strong', {class: 'modeler-title'}, [badge, t("modeler.title")]),
      segmented([['object', t("modeler.objectMode"), t("modeler.objectModeHint")], ['edit', t("modeler.editMode"), t("modeler.editModeHint")], ['bones', t("modeler.bonesMode"), t("modeler.bonesModeHint")], ['paint', t("modeler.paintMode"), t("modeler.paintModeHint")]], S.mode, setMode),
      S.mode === 'edit' ? segmented([['vert', t("modeler.vertices"), '1'], ['edge', t("modeler.edges"), '2'], ['face', t("modeler.faces"), '3']], S.selectMode, m => { S.selectMode = m; refresh(); }) : null,
      el('span', {class: 'modeler-gap'}),
      ...[['grab', t("modeler.move"), 'G', t("modeler.moveHint")], ['rotate', t("modeler.rotate"), 'R', t("modeler.rotateHint")], ['scale', t("modeler.scale"), 'S', t("modeler.scaleHint")]].map(([kind, label, key, title]) => {
        const b = button(label, () => startTransform(kind), {icon: key, title}); b.classList.add('modeler-transform'); return b; }),
      el('span', {class: 'modeler-gap'}),
      iconButton('undo', `${t("modeler.undo")} (Ctrl+Z)`, undo), iconButton('redo', `${t("modeler.redo")} (Ctrl+Shift+Z)`, redo),
      el('span', {class: 'modeler-gap'}),
      quiet(t("modeler.front"), () => setView('front'), t("modeler.frontHint")), quiet(t("modeler.side"), () => setView('right'), t("modeler.sideHint")),
      quiet(t("modeler.top"), () => setView('top'), t("modeler.topHint")),
      quiet(S.camera.ortho ? t("modeler.orthographic") : t("modeler.perspective"), () => { S.camera.ortho = !S.camera.ortho; refresh(); }, t("modeler.projectionHint")),
      iconButton('fit', t("modeler.frameSelectedHint"), frameSelected),
      quiet(t("modeler.secondView"), e => secondViewMenu(e.currentTarget), t("modeler.secondViewHint")),
      quiet(t("modeler.uv.editor"), () => toggleUVEditor(), t("modeler.uv.editorHint")),
      el('span', {class: 'modeler-spacer'}),
      quiet(t("modeler.file"), e => popover(e.currentTarget, [
        onSave ? el('button', {type: 'button', class: 'modeler-menu-item', title: t("modeler.saveProgressHint"), onclick: () => { closePopover(); saveProgress(); }}, [t("modeler.saveProgress"), el('kbd', {text: 'Ctrl S'})]) : null,
        el('button', {type: 'button', class: 'modeler-menu-item', title: t("modeler.saveModelFileHint"), onclick: () => { closePopover(); saveModelFile(); }}, t("modeler.saveModelFile")),
        el('button', {type: 'button', class: 'modeler-menu-item', title: t("modeler.openModelFileHint"), onclick: () => { closePopover(); openModelFile(); }}, t("modeler.openModelFile")),
        el('button', {type: 'button', class: 'modeler-menu-item', title: t("modeler.appendHint"), onclick: () => { closePopover(); appendModelFile(); }}, t("modeler.append")),
        el('button', {type: 'button', class: 'modeler-menu-item', title: t("modeler.saveSkeletonHint"), onclick: () => { closePopover(); saveSkeletonFile(); }}, t("modeler.saveSkeleton")),
        el('button', {type: 'button', class: 'modeler-menu-item', title: t("modeler.loadSkeletonHint"), onclick: () => { closePopover(); loadSkeletonFile(); }}, t("modeler.loadSkeleton")),
        el('button', {type: 'button', class: 'modeler-menu-item', onclick: () => { closePopover(); importObjFile(); }}, t("modeler.importObj")),
        editing ? null : el('button', {type: 'button', class: 'modeler-menu-item', onclick: () => { closePopover(); startOver(); }}, t("modeler.startOver")),
        el('button', {type: 'button', class: 'modeler-menu-item', onclick: () => { closePopover(); exportObjFile(); }}, t("modeler.exportObj")),
        el('button', {type: 'button', class: 'modeler-menu-item', onclick: () => { closePopover(); exportGlbFile(); }}, t("modeler.exportGlb")),
        el('button', {type: 'button', class: 'modeler-menu-item', onclick: () => { closePopover(); exportFbxFile(); }}, t("modeler.exportFbx")),
        el('button', {type: 'button', class: 'modeler-menu-item', onclick: () => { closePopover(); exportStlFile(); }}, t("modeler.exportStl")),
        desktop()?.openInBlender ? el('button', {type: 'button', class: 'modeler-menu-item', title: t("modeler.openInBlenderHint"), onclick: () => { closePopover(); openInBlender(); }}, t("modeler.openInBlender")) : null,
        desktop()?.locateBlender ? el('button', {type: 'button', class: 'modeler-menu-item', onclick: () => { closePopover(); desktop().locateBlender().then(found => { if (found) toast(t("modeler.blenderChosen")); }, error => toast(error.message)); }}, t("modeler.chooseBlender")) : null].filter(Boolean))),
      iconButton('keyboard', t("modeler.controls"), () => showControls()),
      button(t("modeler.close"), requestClose),
      el('button', {type: 'button', class: 'modeler-button modeler-primary', onclick: done}, editing ? t("modeler.updateFigure") : t("modeler.addToAnimation"))].filter(Boolean));
  }

  // ---------- Layers (docs/BLENDER-LITE.md, "Layers") ----------
  // Parts in folders (an imported model in one folder of its own), the skeleton's
  // bones nested by what they attach to, each loose, grouped or merged, and the
  // origin. Right-click a row for its menu; drag rows into folders or onto bones.
  const pointAnchor = e => ({getBoundingClientRect: () => ({left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY})});
  const menuItem = (label, run, {danger = false, title} = {}) => el('button', {type: 'button', role: 'menuitem', class: `modeler-menu-item${danger ? ' modeler-menu-danger' : ''}`, title: title ?? label,
    onclick: () => { closePopover(); run(); }}, label);
  const menuLine = () => el('div', {class: 'modeler-menu-line', role: 'separator'});
  const menu = (anchor, items) => popover(anchor, items.filter(Boolean));
  const boneById = id => model.bones.find(b => b.id === id);
  let dragging = null;
  function layerRow({kind, id, depth, name, selected, open, toggle, eye, badge, tags = [], lock, onclick, ondblclick, onmenu, drop, draggable = true}) {
    const row = el('div', {class: `modeler-item modeler-layer modeler-layer-${kind}`, role: 'treeitem', 'aria-selected': String(Boolean(selected)), draggable: draggable ? 'true' : 'false',
      dataset: {[kind]: String(id)}, onclick, ondblclick, oncontextmenu: e => { e.preventDefault(); e.stopPropagation(); onmenu?.(e); }}, [
      toggle ? el('button', {type: 'button', class: 'modeler-chevron', 'aria-expanded': String(Boolean(open)), title: open ? t("modeler.layerCollapse") : t("modeler.layerExpand"),
        onclick: e => { e.stopPropagation(); toggle(); }}, open ? '▾' : '▸') : el('span', {class: 'modeler-chevron'}),
      eye ?? null, el('span', {class: 'modeler-name', text: name}), ...tags.filter(Boolean), badge ?? null, lock ?? null]);
    row.style.paddingInlineStart = `${2 + depth * 11}px`;
    if (draggable) {
      row.addEventListener('dragstart', e => { dragging = {kind, id}; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', `${kind}:${id}`); });
      row.addEventListener('dragend', () => { dragging = null; outliner.querySelectorAll('.modeler-drop').forEach(r => r.classList.remove('modeler-drop')); });
    }
    if (drop) {
      row.addEventListener('dragover', e => { if (dragging && drop(dragging, true)) { e.preventDefault(); e.stopPropagation(); row.classList.add('modeler-drop'); } });
      row.addEventListener('dragleave', () => row.classList.remove('modeler-drop'));
      row.addEventListener('drop', e => { e.preventDefault(); e.stopPropagation(); row.classList.remove('modeler-drop'); const d = dragging; dragging = null; if (d) drop(d, false); });
    }
    return row;
  }
  const eyeOf = (shown, toggle) => el('button', {type: 'button', class: 'modeler-eye', title: shown ? t("modeler.hide") : t("modeler.show"), 'aria-pressed': String(shown),
    onclick: e => { e.stopPropagation(); toggle(); }}, shown ? '●' : '◌');
  const badgeOf = (text, kind, title) => el('span', {class: `modeler-badge modeler-badge-${kind}`, text, title});
  /** A swap set's choice shows a round button instead of an eye: the one filled is the one showing. */
  const choiceRadio = key => {
    const id = Number(key.slice(1)), item = key[0] === 'p' ? part(id) : folderOf(model, id), set = item && folderOf(model, key[0] === 'p' ? item.folder : item.parent);
    if (!set?.swap) return null;
    const on = (set.shown ?? choicesOf(model, set)[0]?.key) === key;
    return el('button', {type: 'button', class: `modeler-choice${on ? ' modeler-choice-on' : ''}`, role: 'radio', 'aria-checked': String(on), title: t("modeler.showChoice"),
      onclick: e => { e.stopPropagation(); showChoice(model, key); refresh(); }}, on ? '◉' : '○');
  };
  const boneName = id => model.bones.find(b => b.id === id)?.name;
  /** The parts a drag or menu acts on: the selection when the row is in it, else the row's part. */
  const partsFor = id => S.parts.has(id) ? [...S.parts] : [id];
  // Drops: parts and folders into folders (or next to a part, into its folder); bones onto bones.
  const dropInto = folderId => (d, test) => {
    if (d.kind === 'part') { if (!test) commit(() => { moveToFolder(model, partsFor(d.id), folderId); }); return true; }
    if (d.kind === 'folder') { if (d.id === folderId || (folderId && foldersWithin(model, d.id).has(folderId))) return false; if (!test) commit(() => { nestFolder(model, d.id, folderId); }); return true; }
    return false;
  };
  const dropOnBone = parentId => (d, test) => {
    if (d.kind !== 'bone' || d.id === parentId || (parentId && bonesBelow(model, d.id).has(parentId))) return false;
    if (!test) commit(() => { const b = boneById(d.id); if (b) b.parent = parentId; S.cache.clear(); });
    return true;
  };
  function renderOutliner() {
    const rows = [], folders = model.folders ?? [];
    const walk = (parent, depth) => {
      for (const f of folders.filter(q => (q.parent ?? 0) === parent)) {
        const inside = partsIn(model, f.id), shown = inside.some(q => q.visible !== false);
        rows.push(layerRow({kind: 'folder', id: f.id, depth, name: f.name, selected: inside.length > 0 && inside.every(q => S.parts.has(q.id)), open: f.open, toggle: () => { if (f.open) delete f.open; else f.open = true; renderOutliner(); },
          eye: choiceRadio(choiceKey(f)) ?? eyeOf(shown, () => commit(() => { for (const q of inside) q.visible = !shown; })),
          tags: [el('span', {class: 'modeler-tag', text: String(inside.length), title: t("modeler.folderCount", {count: inside.length})})],
          badge: f.swap ? badgeOf(t("modeler.swapSet"), 'swap', t("modeler.swapSetHint", {bone: boneName(f.bone) ?? t("modeler.theHead")})) : null,
          onclick: e => selectFolder(f.id, e.shiftKey), ondblclick: () => renameLayer(`[data-folder="${f.id}"]`, f.name, v => { f.name = v; }), onmenu: e => folderMenu(f, e), drop: dropInto(f.id)}));
        if (f.open) walk(f.id, depth + 1);
      }
      for (const q of model.parts.filter(x => (x.folder ?? 0) === parent)) {
        const lines = tracedLines(q.mesh), open = S.openLines.has(q.id);
        rows.push(layerRow({kind: 'part', id: q.id, depth, name: q.name, selected: S.parts.has(q.id), open, toggle: lines.length ? () => { if (open) S.openLines.delete(q.id); else S.openLines.add(q.id); renderOutliner(); } : null,
          eye: choiceRadio(choiceKey(q)) ?? eyeOf(q.visible !== false, () => commit(() => { q.visible = q.visible === false; })),
          tags: [q.mirror ? el('span', {class: 'modeler-tag', text: t("modeler.mirrorTag"), title: t("modeler.mirrorX")}) : null, q.smooth ? el('span', {class: 'modeler-tag', text: `◒${q.smooth}`, title: t("modeler.smooth")}) : null],
          lock: el('button', {type: 'button', class: `modeler-lock${q.locked ? ' modeler-lock-on' : ''}`, title: q.locked ? t("modeler.unlockPart") : t("modeler.lockPart"), 'aria-pressed': String(Boolean(q.locked)),
            onclick: e => { e.stopPropagation(); commit(() => { if (q.locked) delete q.locked; else q.locked = true; }); }}, glyph(q.locked ? 'lock' : 'unlock')),
          onclick: e => { selectPart(q.id, e.shiftKey); }, ondblclick: () => rename(q), onmenu: e => partMenu(q, e), drop: dropInto(q.folder ?? 0)}));
        if (open) lines.forEach((line, k) => rows.push(layerRow({kind: 'line', id: `${q.id}:${k}`, depth: depth + 1, draggable: false,
          name: line.closed ? t("modeler.lineClosed", {count: line.points.length}) : t("modeler.lineOpen", {count: line.points.length}),
          selected: S.mode === 'edit' && S.active === q.id && line.points.every(v => S.verts.has(v)),
          onclick: () => selectLine(q, line), onmenu: e => lineMenu(q, line, e)})));
      }
    };
    walk(0, 0);
    // Reference images: background layers behind the model (never part of it, never added to the animation).
    if (model.references.length) {
      const anyShown = model.references.some(r => !r.hidden);
      rows.push(layerRow({kind: 'refs', id: 0, depth: 0, draggable: false, name: t("modeler.referencesLayer"), open: S.refsOpen !== false, toggle: () => { S.refsOpen = S.refsOpen === false; renderOutliner(); },
        eye: eyeOf(anyShown, () => commit(() => { for (const r of model.references) { if (anyShown) r.hidden = true; else delete r.hidden; } })),
        tags: [el('span', {class: 'modeler-tag', text: String(model.references.length)})], onclick: () => {}, onmenu: e => referencesMenu(e)}));
      if (S.refsOpen !== false) for (const ref of model.references) {
        rows.push(layerRow({kind: 'ref', id: ref.id, depth: 1, draggable: false, name: refName(ref), selected: S.ref === ref.id,
          eye: eyeOf(!ref.hidden, () => commit(() => { if (ref.hidden) delete ref.hidden; else ref.hidden = true; })),
          lock: el('button', {type: 'button', class: `modeler-lock${ref.locked ? ' modeler-lock-on' : ''}`, title: ref.locked ? t("modeler.ref.unlock") : t("modeler.ref.lock"), 'aria-pressed': String(Boolean(ref.locked)),
            onclick: e => { e.stopPropagation(); commit(() => { if (ref.locked) delete ref.locked; else ref.locked = true; }); }}, glyph(ref.locked ? 'lock' : 'unlock')),
          onclick: () => selectRef(ref.id), ondblclick: () => { selectRef(ref.id); setView(ref.view === 'side' ? 'right' : 'front'); }, onmenu: e => { selectRef(ref.id); refMenu(ref, e); }}));
        if (S.ref === ref.id) rows.push(el('label', {class: 'modeler-ref-opacity', title: t("modeler.opacity")}, [el('span', {text: t("modeler.opacity")}),
          el('input', {type: 'range', min: '0', max: '1', step: '0.05', value: String(ref.opacity ?? .5), 'aria-label': t("modeler.opacity"),
            oninput: e => { ref.opacity = Number(e.target.value); draw(); }, onchange: e => { const v = Number(e.target.value); ref.opacity = refStart?.opacity ?? v; commit(() => { ref.opacity = v; }); },
            onpointerdown: () => { refStart = {opacity: ref.opacity ?? .5}; }})]));
      }
    }
    // The skeleton: the origin, then each bone under the bone it is attached to.
    const byId = new Map(model.bones.map(b => [b.id, b])), shownBones = S.mode === 'bones' || S.showBones;
    rows.push(layerRow({kind: 'skeleton', id: 0, depth: 0, draggable: false, name: t("modeler.skeletonLayer"), open: S.skeletonOpen, toggle: () => { S.skeletonOpen = !S.skeletonOpen; renderOutliner(); },
      eye: S.mode === 'bones' ? null : eyeOf(shownBones, () => { S.showBones = !S.showBones; refresh(); }),
      tags: [el('span', {class: 'modeler-tag', text: String(model.bones.length)})], onclick: () => { if (S.mode !== 'bones') setMode('bones'); }, onmenu: e => skeletonMenu(e), drop: dropOnBone(0)}));
    if (S.skeletonOpen) {
      const moved = Boolean(model.origin);
      rows.push(layerRow({kind: 'origin', id: 0, depth: 1, draggable: false, name: t("modeler.origin"), selected: false,
        eye: el('span', {class: 'modeler-origin-dot', 'aria-hidden': 'true'}), tags: [el('span', {class: 'modeler-tag', text: moved ? t("modeler.originMoved") : t("modeler.originFloor")})],
        onclick: () => { if (S.mode !== 'bones') setMode('bones'); toast(t("modeler.originHint")); }, onmenu: e => originMenu(e)}));
      const seen = new Set(), walkBones = (parent, depth) => {
        for (const b of model.bones.filter(x => (byId.has(x.parent) ? x.parent : 0) === parent)) {
          if (seen.has(b.id)) continue; seen.add(b.id);
          const state = boneState(b);
          rows.push(layerRow({kind: 'bone', id: b.id, depth, name: b.name, selected: S.bones.has(b.id),
            badge: badgeOf(t(`modeler.layer.${state}`), state, t(`modeler.layer.${state}Hint`)),
            lock: state === 'merged' ? el('span', {class: 'modeler-lock modeler-lock-on', title: t("modeler.layer.mergedHint")}, glyph('lock')) : null,
            onclick: e => selectBone(b.id, e.shiftKey), ondblclick: () => renameLayer(`[data-bone="${b.id}"]`, b.name, v => { b.name = v; }, 80), onmenu: e => boneMenu(b, e), drop: dropOnBone(b.id)}));
          walkBones(b.id, depth + 1);
        }
      };
      walkBones(0, 1);
    }
    outliner.replaceChildren(...rows);
    if (!model.parts.length) outliner.prepend(el('p', {class: 'modeler-hint', text: t("modeler.noParts")}));
  }
  // Dropping on the empty part of the list takes parts and folders out of any folder.
  outliner.addEventListener('dragover', e => { if (e.target === outliner && dragging && (dragging.kind === 'part' || dragging.kind === 'folder')) e.preventDefault(); });
  outliner.addEventListener('drop', e => { if (e.target !== outliner || !dragging) return; e.preventDefault(); const d = dragging; dragging = null; dropInto(0)(d, false); });
  outliner.addEventListener('contextmenu', e => { if (e.target !== outliner) return; e.preventDefault(); layersMenu(pointAnchor(e)); });

  function selectFolder(id, extend) {
    if (S.mode === 'edit') setMode('object');
    const ids = partsIn(model, id).map(q => q.id);
    S.parts = extend ? new Set([...S.parts, ...ids]) : new Set(ids); S.active = ids[0] ?? S.active;
    refresh();
  }
  function selectBone(id, extend) {
    if (S.mode !== 'bones') setMode('bones');
    if (extend) { if (S.bones.has(id)) S.bones.delete(id); else S.bones.add(id); } else S.bones = new Set([id]);
    S.boneEnd = null; refresh();
  }
  function selectLine(q, line) {
    S.parts = new Set([q.id]); S.active = q.id;
    if (S.mode !== 'edit') setMode('edit');
    S.selectMode = 'vert'; S.verts = new Set(line.points); refresh();
  }
  /** Rename a row in place (Enter keeps, Esc cancels). */
  function renameLayer(selector, value, apply, max = 120) {
    const name = outliner.querySelector(`${selector} .modeler-name`); if (!name) return;
    const input = el('input', {type: 'text', class: 'modeler-rename', value, maxlength: String(max)});
    let done = false;
    const finish = ok => { if (done) return; done = true; const v = input.value.trim(); if (ok && v && v !== value) commit(() => { apply(v); }); else refresh(); };
    input.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); });
    input.addEventListener('blur', () => finish(true));
    input.addEventListener('click', e => e.stopPropagation());
    name.replaceWith(input); input.select();
  }
  /** + in Layers: parts, a folder, bones. */
  function layersMenu(anchor) {
    const shapes = [['baseCharacter', t("modeler.baseCharacter")], ['cube', t("modeler.cube")], ['sphere', t("modeler.sphere")], ['capsule', t("modeler.capsule")], ['cylinder', t("modeler.cylinder")],
      ['cone', t("modeler.cone")], ['torus', t("modeler.torus")], ['plane', t("modeler.plane")], ['circle', t("modeler.circle")], ['point', t("modeler.singlePoint")]];
    menu(anchor, [...shapes.map(([id, label]) => menuItem(label, () => { if (id === 'baseCharacter') addBaseCharacter(); else addPrimitive(id); })), menuLine(),
      menuItem(S.parts.size ? t("modeler.groupIntoFolder") : t("modeler.newFolder"), () => groupIntoFolder(), {title: 'Ctrl+G'}),
      menuItem(t("modeler.starterFace"), addStarterFace, {title: t("modeler.starterFaceHint")}), menuLine(),
      menuItem(t("modeler.humanoidSkeleton"), addHumanoid, {title: t("modeler.humanoidSkeletonHint")}), menuItem(t("modeler.faceBones"), addFaceBones, {title: t("modeler.faceBonesHint")}),
      menuItem(t("modeler.addBone"), () => { if (S.mode !== 'bones') setMode('bones'); addSingleBone(); })]);
  }
  /** + › Starter face: a Mouth and an Eyes swap set shaped to the face, to reshape or replace. */
  function addStarterFace() {
    if (S.mode !== 'object') setMode('object');
    const made = commit(() => { const out = starterFace(model); if (out) { for (const f of Object.values(out)) f.open = true; S.parts = new Set(); S.cache.clear(); } return out; });
    if (!made) { toast(t("modeler.starterFaceNone")); return; }
    lookAtFace();
    toast(t("modeler.starterFaceAdded"));
  }
  /** Stick to face: press parts onto the face as they are seen in the view, just in front of the skin. */
  function stickParts(parts) {
    if (!parts.length) return;
    const f = frame ?? cameraFrame(S.camera, 1, 1), eye = f.eye.slice(), back = f.back.slice(), ortho = f.ortho;
    const ray = p => ortho ? {origin: M.add(p, M.scale(back, 1e3)), direction: M.scale(back, -1)} : {origin: eye, direction: M.sub(p, eye)};
    const lift = (faceFrame(model)?.H ?? .3) * .006;
    try {
      const moved = commit(() => { const n = stickToFace(model, parts, ray, lift); for (const q of parts) S.cache.delete(q.id); return n; });
      toast(moved ? t("modeler.stuckToFace", {count: moved}) : t("modeler.stickMissed"));
    } catch (error) { toast(error.message); }
  }
  /** The selected parts (or none: an empty folder) into a new folder, Ctrl+G. */
  function groupIntoFolder() {
    const ids = S.mode === 'object' ? [...S.parts] : [], first = ids.length ? part(ids[0]) : null;
    commit(() => { const f = addFolder(model, {name: t("modeler.folderName"), parent: first?.folder ?? 0, open: true}); moveToFolder(model, ids, f.id); });
  }
  function partMenu(q, e) {
    const ids = partsFor(q.id), folders = model.folders ?? [], choice = swapChoiceOf(model, q);
    menu(pointAnchor(e), [
      choice ? menuItem(t("modeler.showChoice"), () => { showChoice(model, choice.key); refresh(); }) : null,
      choice ? menuItem(t("modeler.stickToFace"), () => stickParts(ids.map(part).filter(Boolean)), {title: t("modeler.stickToFaceHint")}) : null,
      choice ? menuLine() : null,
      onPaintTexture && q.mesh.faces.some(f => f.t !== undefined && f.uv) ? menuItem(t("modeler.paint.button"), () => { S.active = q.id; paintTexture(q.mesh.faces.find(f => f.t !== undefined && f.uv).t); }, {title: t("modeler.paint.hint")}) : null,
      menuItem(t("modeler.uv.unwrap"), () => { S.parts = new Set(ids); S.active = q.id; unwrapMenu(pointAnchor(e)); }, {title: t("modeler.uv.unwrapHint")}),
      // A painted 2D face from before stays editable; a face is now built from layers (face-layers.mjs).
      model.face && !model.face.layers && facePartOf() === q ? menuItem(t("modeler.face2d.edit"), () => { S.parts = new Set([q.id]); S.active = q.id; setMode('object'); add2DFace(); }) : null,
      ...(!choice && isFacePart(q) ? [menuLine(),
        menuItem(t("modeler.faceLayers.eyelidsItem"), () => { S.parts = new Set([q.id]); S.active = q.id; faceLayers.openPanel('eyelids', pointAnchor(e)); }, {title: t("modeler.faceLayers.eyelidsHint")}),
        menuItem(t("modeler.faceLayers.browsItem"), () => { S.parts = new Set([q.id]); S.active = q.id; faceLayers.openPanel('brows', pointAnchor(e)); }, {title: t("modeler.faceLayers.browsHint")}),
        menuItem(t("modeler.faceLayers.mouthItem"), () => { S.parts = new Set([q.id]); S.active = q.id; faceLayers.openPanel('mouth', pointAnchor(e)); }, {title: t("modeler.faceLayers.mouthHint")}),
        menuItem(t("modeler.faceLayers.extrasItem"), () => { S.parts = new Set([q.id]); S.active = q.id; faceLayers.openPanel('extras', pointAnchor(e)); }, {title: t("modeler.faceLayers.extrasHint")}), menuLine()] : []),
      menuItem(t("modeler.renameLayer"), () => rename(q)), menuItem(t("modeler.duplicate"), () => { S.parts = new Set(ids); S.active = q.id; if (S.mode === 'edit') setMode('object'); duplicateParts(); }),
      menuItem(ids.length > 1 ? t("modeler.groupIntoFolder") : t("modeler.putInNewFolder"), () => { S.parts = new Set(ids); if (S.mode !== 'object') setMode('object'); groupIntoFolder(); }),
      ...folders.filter(f => f.id !== q.folder).slice(0, 8).map(f => menuItem(t("modeler.moveToFolder", {name: f.name}), () => commit(() => { moveToFolder(model, ids, f.id); }))),
      q.folder ? menuItem(t("modeler.takeOutOfFolder"), () => commit(() => { moveToFolder(model, ids, 0); })) : null,
      tracedLines(q.mesh).length ? menuItem(S.openLines.has(q.id) ? t("modeler.hideLines") : t("modeler.showLines"), () => { if (S.openLines.has(q.id)) S.openLines.delete(q.id); else S.openLines.add(q.id); renderOutliner(); }) : null,
      menuItem(q.locked ? t("modeler.unlockPart") : t("modeler.lockPart"), () => commit(() => { for (const id of ids) { const x = part(id); if (!x) continue; if (q.locked) delete x.locked; else x.locked = true; } })),
      menuLine(), menuItem(t("modeler.delete"), () => { S.parts = new Set(ids); if (S.mode !== 'object') setMode('object'); deleteSelection(); }, {danger: true})]);
  }
  function folderMenu(f, e) {
    const problem = f.swap ? null : swapSetProblem(model, f.id), bone = S.bones.size === 1 ? boneById([...S.bones][0]) : null;
    const choice = choiceRadio(choiceKey(f)) ? choiceKey(f) : null;
    menu(pointAnchor(e), [
      f.swap ? null : menuItem(t("modeler.makeSwapSet"), () => { if (problem) { toast(t(`modeler.swapProblem.${problem}`)); return; } commit(() => { makeSwapSet(model, f.id, {bone: f.bone ?? 0}); f.open = true; }); toast(t("modeler.swapSetMade", {name: f.name})); }, {title: t("modeler.makeSwapSetHint")}),
      f.swap ? menuItem(t("modeler.stickToFace"), () => stickParts(partsIn(model, f.id)), {title: t("modeler.stickToFaceHint")}) : null,
      f.swap ? menuItem(t("modeler.lookAtFace"), lookAtFace, {title: t("modeler.lookAtFaceHint")}) : null,
      f.swap && bone && bone.id !== f.bone ? menuItem(t("modeler.attachToBone", {bone: bone.name}), () => commit(() => { f.bone = bone.id; })) : null,
      f.swap ? menuItem(t("modeler.makePlainFolder"), () => commit(() => { plainFolder(model, f.id); })) : null,
      choice ? menuItem(t("modeler.showChoice"), () => { showChoice(model, choice); refresh(); }) : null,
      menuLine(),
      menuItem(t("modeler.renameLayer"), () => renameLayer(`[data-folder="${f.id}"]`, f.name, v => { f.name = v; })),
      menuItem(t("modeler.selectFolder"), () => selectFolder(f.id, false)),
      menuItem(t("modeler.newFolderInside"), () => commit(() => { addFolder(model, {name: t("modeler.folderName"), parent: f.id}); f.open = true; })),
      f.parent ? menuItem(t("modeler.takeOutOfFolder"), () => commit(() => { nestFolder(model, f.id, 0); })) : null,
      menuItem(t("modeler.ungroupFolder"), () => commit(() => { ungroupFolder(model, f.id); }), {title: t("modeler.ungroupFolderHint")}),
      menuLine(), menuItem(t("modeler.deleteFolder"), () => askConfirm(t("modeler.deleteFolderAsk", {name: f.name, count: partsIn(model, f.id).length}), () => commit(() => {
        const gone = new Set(deleteFolder(model, f.id)); S.parts = new Set([...S.parts].filter(id => !gone.has(id))); if (gone.has(S.active)) S.active = model.parts[0]?.id ?? null; S.cache.clear(); }),
        {yesLabel: t("modeler.delete"), noLabel: t("modeler.keep")}), {danger: true})]);
  }
  function skeletonMenu(e) {
    const loose = model.bones.filter(b => boneState(b) === 'loose');
    menu(pointAnchor(e), [menuItem(t("modeler.humanoidSkeleton"), addHumanoid, {title: t("modeler.humanoidSkeletonHint")}), menuItem(t("modeler.faceBones"), addFaceBones, {title: t("modeler.faceBonesHint")}),
      menuItem(t("modeler.addBone"), () => { if (S.mode !== 'bones') setMode('bones'); addSingleBone(); }),
      model.bones.length ? menuItem(t("modeler.mirrorBones"), () => commit(() => { symmetrizeBones(model); S.cache.clear(); }), {title: t("modeler.mirrorBonesHint")}) : null,
      loose.length ? menuLine() : null, loose.length ? menuItem(t("modeler.groupAllBones", {count: loose.length}), () => setBoneStates(loose.map(b => b.id), 'grouped')) : null]);
  }
  function originMenu(e) {
    menu(pointAnchor(e), [menuItem(t("modeler.originReset"), () => commit(() => { setOrigin(model, [0, 0, 0]); }), {title: t("modeler.originResetHint")}),
      S.bones.size === 1 ? menuItem(t("modeler.originToBone"), () => commit(() => { setOrigin(model, boneById([...S.bones][0]).head); })) : null]);
  }
  function boneMenu(b, e) {
    const state = boneState(b), ids = S.bones.has(b.id) ? [...S.bones] : [b.id];
    menu(pointAnchor(e), [
      state !== 'grouped' && state !== 'merged' ? menuItem(t("modeler.groupToModel"), () => setBoneStates(ids, 'grouped'), {title: t("modeler.groupToModelHint")}) : null,
      state !== 'merged' ? menuItem(t("modeler.mergeToModel"), () => setBoneStates(ids, 'merged'), {title: t("modeler.mergeToModelHint")}) : null,
      state === 'grouped' ? menuItem(t("modeler.makeLoose"), () => setBoneStates(ids, 'loose'), {title: t("modeler.makeLooseHint")}) : null,
      state === 'merged' ? menuItem(t("modeler.unmerge"), () => askUnmerge(ids)) : null,
      isEyeBoneName(b.name) ? menuItem(t("modeler.faceLayers.eyeRigItem"), () => faceLayers.openEyeRig(b, pointAnchor(e)), {title: t("modeler.faceLayers.eyeRigHint")}) : null,
      isBrowBoneName(b.name) ? menuItem(t("modeler.faceLayers.browRigItem"), () => faceLayers.openBrowRig(b, pointAnchor(e)), {title: t("modeler.faceLayers.browRigHint")}) : null,
      menuLine(), menuItem(t("modeler.extrudeBone"), () => { S.bones = new Set([b.id]); if (S.mode !== 'bones') setMode('bones'); extrudeBone(); }, {title: 'E'}),
      menuItem(t("modeler.renameLayer"), () => renameLayer(`[data-bone="${b.id}"]`, b.name, v => { b.name = v; }, 80)),
      b.parent ? menuItem(t("modeler.detachBone"), () => commit(() => { b.parent = 0; S.cache.clear(); })) : null,
      menuLine(), menuItem(t("modeler.delete"), () => { S.bones = new Set(ids); if (S.mode !== 'bones') setMode('bones'); deleteSelection(); }, {danger: true})]);
  }
  /** Group, loosen or merge bones (one undo step). */
  function setBoneStates(ids, state) {
    let frozen = 0;
    commit(() => {
      for (const id of ids) {
        const b = boneById(id); if (!b) continue;
        if (state === 'merged') frozen += mergeBone(model, id);
        else if (boneState(b) === 'merged') { unmergeBone(model, id); if (state === 'loose') looseBone(model, id); }
        else if (state === 'loose') looseBone(model, id);
        else groupBone(model, id);
      }
      S.cache.clear();
    });
    const name = ids.length === 1 ? boneById(ids[0])?.name : t("modeler.bonesCount", {count: ids.length});
    toast(t(state === 'merged' ? "modeler.mergedToast" : state === 'loose' ? "modeler.looseToast" : "modeler.groupedToast", {name, count: frozen}));
  }
  /** Unmerge asks first (unless "Don't ask again" was ticked): the bone can move again. */
  const UNMERGE_QUIET = 'stykNowdz.modeler.unmergeQuiet';
  function askUnmerge(ids) {
    let quiet = false; try { quiet = localStorage.getItem(UNMERGE_QUIET) === '1'; } catch {}
    if (quiet) { setBoneStates(ids, 'grouped'); return; }
    const name = ids.length === 1 ? boneById(ids[0])?.name : t("modeler.bonesCount", {count: ids.length});
    const box = el('input', {type: 'checkbox'});
    askConfirm(t("modeler.unmergeAsk", {name}), () => { if (box.checked) { try { localStorage.setItem(UNMERGE_QUIET, '1'); } catch {} } setBoneStates(ids, 'grouped'); },
      {yesLabel: t("modeler.unmerge"), noLabel: t("modeler.keepMerged"), extra: el('label', {class: 'modeler-check modeler-confirm-check'}, [box, t("modeler.dontAskAgain")])});
  }
  /** A merged bone is locked in place: moving it (or the bones it rides on that would carry it) is refused. */
  function refuseMerged(bones) {
    const locked = bones.find(isMerged); if (!locked) return false;
    toast(t("modeler.mergedLocked", {name: locked.name})); S.refused = true; return true;
  }

  // ---------- Traced shapes ----------
  /** The point under the pointer in Edit mode (the active part's, visible), or null. */
  function pointAt(x, y) {
    const c = cage(); if (!c) return null;
    let best = null;
    c.pts.forEach((q, v) => { if (!q.ok || !c.visible[v]) return; const d = Math.hypot(q.x - x, q.y - y); if (d < 9 && (!best || d < best.d)) best = {v, d}; });
    return best ? best.v : null;
  }
  /** Join two points with a line (closing a shape when they are its two ends). */
  function joinPoints(q, a, b) {
    if (a === b) return;
    const closing = otherEnd(q.mesh, a) === b;
    commit(() => { M.fillVerts(q.mesh, new Set([a, b])); S.verts = new Set([b]); S.cache.delete(q.id); });
    toast(closing ? t("modeler.shapeClosed") : t("modeler.pointsJoined"));
  }
  function fillLine(q, line) {
    S.parts = new Set([q.id]); S.active = q.id; if (S.mode !== 'edit') setMode('edit');
    S.verts = new Set(line.points); fill();
    if (!tracedLines(q.mesh).some(l => l.points.length === line.points.length && l.points.every(v => line.points.includes(v)))) toast(t("modeler.shapeFilled"));
  }
  function splitAt(q, v) {
    const line = lineOf(q.mesh, v); if (!line) return;
    const i = line.points.indexOf(v), next = line.points[(i + 1) % line.points.length];
    if (!line.closed && i === line.points.length - 1) return;
    commit(() => { M.splitWire(q.mesh, v, next); S.verts = new Set([v]); S.cache.delete(q.id); });
  }
  function pointMenu(q, v, e) {
    const line = lineOf(q.mesh, v), first = otherEnd(q.mesh, v);
    const inside = line && (line.closed || (line.points.indexOf(v) > 0 && line.points.indexOf(v) < line.points.length - 1));
    menu(pointAnchor(e), [
      first !== null ? menuItem(t("modeler.connectToFirst"), () => joinPoints(q, v, first), {title: t("modeler.connectToFirstHint")}) : null,
      menuItem(t("modeler.connectTo"), () => { S.connect = {part: q.id, from: v}; S.verts = new Set([v]); refresh(); toast(t("modeler.connectToHint")); }),
      line?.closed ? menuItem(t("modeler.fillShape"), () => fillLine(q, line), {title: t("modeler.fillShapeHint")}) : null,
      inside ? menuItem(t("modeler.splitHere"), () => splitAt(q, v), {title: t("modeler.splitHereHint")}) : null,
      line ? menuItem(t("modeler.selectLine"), () => selectLine(q, line)) : null]);
  }
  function lineMenu(q, line, e) {
    const ends = line.closed ? [] : line.ends;
    menu(pointAnchor(e), [menuItem(t("modeler.selectLine"), () => selectLine(q, line)),
      !line.closed && ends.length === 2 && line.points.length >= 3 ? menuItem(t("modeler.closeShape"), () => joinPoints(q, ends[1], ends[0]), {title: t("modeler.connectToFirstHint")}) : null,
      line.closed ? menuItem(t("modeler.fillShape"), () => fillLine(q, line), {title: t("modeler.fillShapeHint")}) : null]);
  }
  /** Open ends of traced lines as hollow circles (Edit mode), and the line being joined. */
  function drawLineEnds(ctx) {
    const c = cage(); if (!c) return;
    ctx.save(); ctx.lineWidth = 2; ctx.strokeStyle = VIEW_COLORS.lineEnd;
    for (const line of tracedLines(c.p.mesh)) if (!line.closed) for (const v of line.ends) {
      const q = c.pts[v]; if (!q?.ok) continue;
      ctx.beginPath(); ctx.arc(q.x, q.y, 6.5, 0, Math.PI * 2); ctx.stroke();
    }
    if (S.connect?.part === c.p.id && S.pointer) {
      const q = c.pts[S.connect.from];
      if (q?.ok) { ctx.setLineDash([5, 4]); ctx.beginPath(); ctx.moveTo(q.x, q.y); ctx.lineTo(S.pointer.x, S.pointer.y); ctx.stroke(); }
    }
    ctx.restore();
  }

  // ---------- Origin ----------
  /** In Bones mode: the origin (the orange dot the figure stands on and turns about on
   * the stage) and dashed lines from it to bones attached to nothing, and between
   * bones attached across a gap. */
  function drawOrigin(ctx) {
    const o = frame.project(originOf(model)), byId = new Map(model.bones.map(b => [b.id, b]));
    ctx.save(); ctx.setLineDash([5, 5]); ctx.lineWidth = 1.5;
    for (const line of connections(model)) {
      const bone = byId.get(line.bone), [head] = boneEnds(bone);
      const from = line.kind === 'origin' ? originOf(model) : boneEnds(byId.get(bone.parent))[1];
      const a = frame.project(from), b = frame.project(head); if (!a.ok || !b.ok) continue;
      ctx.strokeStyle = line.kind === 'origin' ? VIEW_COLORS.origin : VIEW_COLORS.bone; ctx.globalAlpha = .9;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }
    ctx.restore();
    if (!o.ok) return;
    ctx.save(); ctx.fillStyle = VIEW_COLORS.origin; ctx.strokeStyle = VIEW_COLORS.originRing; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(o.x, o.y, 6.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); ctx.restore();
  }
  /** Right-click in the view: the menu for the point, bone, origin or part under the pointer. */
  function viewMenu(pt, e) {
    if (S.mode === 'edit') { const q = activePart(), v = q ? pointAt(pt.x, pt.y) : null; if (v !== null) { S.verts = new Set([v]); refresh(); pointMenu(q, v, e); } return; }
    if (S.mode === 'bones') {
      if (!S.posing && nearOrigin(pt)) { originMenu(e); return; }
      const hit = pick(pt.x, pt.y); if (!hit?.bone) return;
      if (!S.bones.has(hit.bone)) { S.bones = new Set([hit.bone]); S.boneEnd = null; refresh(); }
      boneMenu(boneById(hit.bone), e); return;
    }
    const hit = pick(pt.x, pt.y); if (!hit?.part) return;
    if (!S.parts.has(hit.part)) { S.parts = new Set([hit.part]); S.active = hit.part; refresh(); }
    partMenu(part(hit.part), e);
  }
  const nearOrigin = p => { const o = frame.project(originOf(model)); return o.ok && Math.hypot(o.x - p.x, o.y - p.y) < 10; };

  function renderPalette() {
    palette.replaceChildren(...model.palette.map((c, i) => {
      const input = el('input', {type: 'color', value: hex(c), class: 'modeler-color-input', 'aria-label': t("modeler.editColor"),
        onchange: e => commit(() => { model.palette[i] = rgbOf(e.target.value); })});
      const swatch = el('button', {type: 'button', class: 'modeler-swatch', title: t("modeler.applyColor"), onclick: () => applyColor(i), oncontextmenu: e => { e.preventDefault(); input.click(); }}, [el('span', {class: 'modeler-swatch-fill'})]);
      swatch.firstChild.style.background = hex(c);
      return el('div', {class: 'modeler-swatch-wrap'}, [swatch, input]);
    }), el('button', {type: 'button', class: 'modeler-swatch modeler-swatch-add', title: t("modeler.addColor"), onclick: () => commit(() => { if (model.palette.length < 64) model.palette.push([200, 200, 200]); })}, '+'));
  }

  const field = (label, value, onchange, {step = .01, min, max} = {}) => el('label', {class: 'modeler-field'}, [el('span', {text: label}),
    el('input', {type: 'number', step, min, max, value: fmt(value), onchange: e => { const v = Number(e.target.value); if (Number.isFinite(v)) onchange(v); }})]);
  const vector = (label, values, onchange, options) => el('div', {class: 'modeler-vector'}, [el('span', {class: 'modeler-label', text: label}),
    ...['X', 'Y', 'Z'].map((axis, k) => field(axis, values[k], v => onchange(k, v), options))]);
  const section = (title, children) => el('section', {class: 'modeler-section'}, [el('h3', {text: title}), ...children]);
  const actions = list => el('div', {class: 'modeler-actions'}, list.map(([label, fn, title]) => button(label, fn, {title})));

  /** Bendy bones (bendy-bones.mjs) for the picked bones: how many segments each has, and once it bends how far the curve
   * reaches in from its ends. They show the first bone's. */
  function bendyFields(bones) {
    if (!bones.length || bones.some(b => b.face)) return [];
    const now = bendyOf(bones[0]), set = patch => bones.forEach(b => setBendy(b, patch)), links = now ? bendyLinks(model) : null;
    const joined = links && bones.some(b => links.get(b.id)?.previous || links.get(b.id)?.next);
    const segments = field(t("modeler.bendy"), now?.segments ?? 1, v => commit(() => set({segments: Math.max(1, Math.min(BENDY_MAX, Math.round(v)))})), {step: 1, min: 1, max: BENDY_MAX});
    segments.title = t("modeler.bendyHint"); segments.classList.add('modeler-wide'); segments.dataset.bendy = '';
    const ease = (label, key) => liveSlider(t(label), now[key], 0, BENDY_EASE_MAX, .05, {preview: v => { set({[key]: v}); shownFrames = null; }, title: t("modeler.bendyEaseHint")});
    return [segments, ...(now ? [ease("modeler.bendyEaseIn", 'easeIn'), ease("modeler.bendyEaseOut", 'easeOut')] : []),
      now && !joined ? el('p', {class: 'modeler-hint', 'data-bendy-alone': '', text: t("modeler.bendyAlone")}) : null].filter(Boolean);
  }

  // ---------- toon look ----------
  const slider = (label, value, min, max, step, onchange, title) => el('label', {class: 'modeler-field modeler-wide', title}, [el('span', {text: label}),
    el('input', {type: 'range', min: String(min), max: String(max), step: String(step), value: String(value), onchange: e => onchange(Number(e.target.value))})]);
  /** A slider showing its value, previewed live as it moves and saved as one undo step when let go. */
  const liveSlider = (label, value, min, max, step, {format = v => fmt(v), preview, title} = {}) => {
    let before = null;
    const shown = el('output', {class: 'modeler-slider-value', text: format(value)});
    return el('label', {class: 'modeler-field modeler-wide modeler-live', title}, [el('span', {text: label}),
      el('input', {type: 'range', min: String(min), max: String(max), step: String(step), value: String(value),
        oninput: e => { before ??= snapshot(); const v = Number(e.target.value); shown.textContent = format(v); preview(v); S.cache.clear(); draw(); },
        onchange: () => { if (before === null) return; S.lastOp = null; S.undo.push(before); if (S.undo.length > 120) S.undo.shift(); S.redo = []; before = null; touch(); }}), shown]);
  };
  /** The palette as swatches to pick from. With `add`, a + after them opens a colour picker: the colour chosen joins
   * the palette (one undo step; one already there is picked instead) and is picked. */
  const colorRow = (selected, onpick, {add = false} = {}) => el('div', {class: 'modeler-swatch-row'}, [...model.palette.map((c, i) => {
    const b = el('button', {type: 'button', class: 'modeler-swatch', 'aria-pressed': String(i === selected), title: t("modeler.outlineColorIndex", {index: i + 1}), onclick: () => onpick(i)}, [el('span', {class: 'modeler-swatch-fill'})]);
    b.firstChild.style.background = hex(c); return b;
  }), add && model.palette.length < 64 ? addColorSwatch(onpick) : null].filter(Boolean));
  function addColorSwatch(onpick) {
    const input = el('input', {type: 'color', value: '#c8c8c8', class: 'modeler-color-input', 'aria-label': t("modeler.addColor"), onchange: e => {
      const rgb = rgbOf(e.target.value), found = model.palette.findIndex(c => c.every((v, k) => v === rgb[k]));
      if (found >= 0) { onpick(found); return; }
      if (commit(() => { model.palette.push(rgb); return true; })) onpick(model.palette.length - 1);
    }});
    return el('div', {class: 'modeler-swatch-wrap'}, [el('button', {type: 'button', class: 'modeler-swatch modeler-swatch-add', title: t("modeler.addColor"), 'aria-label': t("modeler.addColor"), onclick: () => input.click()}, '+'), input]);
  }
  /** The darkest palette colour, for new outlines. */
  const inkColor = () => model.palette.reduce((best, c, i) => c[0] + c[1] + c[2] < model.palette[best].reduce((a, v) => a + v, 0) ? i : best, 0);
  const setOutline = (targets, on) => { if (on) S.toonPreview = true; commit(() => { for (const q of targets) q.outline = {...(q.outline ?? {thickness: OUTLINE_DEFAULTS.thickness, color: inkColor()}), on}; }); };
  /** Edit mode: per-point toon settings of the selection. Line weight tapers the
   * outline (0 = no line); shading normals bend toon shadows (anime faces). */
  function toonPointTools(p) {
    const mesh = p.mesh, sel = [...S.verts];
    if (!sel.length) return [el('p', {class: 'modeler-hint', text: t("modeler.toonPointsHint")})];
    const weight = sel.reduce((sum, v) => sum + M.lineWeightOf(mesh, v), 0) / sel.length;
    const custom = sel.filter(v => M.customNormalOf(mesh, v)).length;
    const setNormals = (how, extra = {}) => commit(() => {
      const normals = M.shadingNormals(mesh, S.verts, how, {strength: S.normalStrength ?? 1, ...extra});
      M.setVData(mesh, 'normal', Object.keys(normals).map(Number), v => normals[v]); S.cache.delete(p.id); S.toonPreview = true;
    });
    // A world direction in the part's own space (normals turn with the transpose).
    const local = ([x, y, z]) => { const m = M.objectMatrix(p); return M.normalize([m[0] * x + m[4] * y + m[8] * z, m[1] * x + m[5] * y + m[9] * z, m[2] * x + m[6] * y + m[10] * z]); };
    const box = M.bounds(mesh.verts), centre = M.scale(M.add(box.min, box.max), .5);
    return [
      field(t("modeler.lineWeight"), +weight.toFixed(3), v => commit(() => { const w = Math.max(0, Math.min(LINE_WEIGHT_MAX, v)); M.setVData(mesh, 'line', sel, Math.abs(w - 1) < 1e-9 ? null : w); S.cache.delete(p.id); }), {step: .05, min: 0, max: LINE_WEIGHT_MAX}),
      actions([[t("modeler.taperLine"), () => commit(() => { const w = M.taperWeights(mesh, S.verts); M.setVData(mesh, 'line', Object.keys(w).map(Number), v => w[v]); S.cache.delete(p.id); }), t("modeler.taperLineHint")],
        [t("modeler.resetLine"), () => commit(() => { M.setVData(mesh, 'line', sel, null); S.cache.delete(p.id); })]]),
      el('span', {class: 'modeler-label', text: t("modeler.shadingNormals", {count: custom, total: sel.length})}),
      slider(t("modeler.normalStrength"), S.normalStrength ?? 1, 0, 1, .05, v => { S.normalStrength = v; }),
      actions([[t("modeler.normalsFront"), () => setNormals('direction', {direction: local([0, 0, 1])}), t("modeler.normalsFrontHint")],
        [t("modeler.normalsView"), () => setNormals('direction', {direction: local(frame.back)}), t("modeler.normalsViewHint")],
        [t("modeler.normalsSphere"), () => setNormals('sphere', {center: centre}), t("modeler.normalsSphereHint")],
        [t("modeler.normalsFlatten"), () => setNormals('flatten'), t("modeler.normalsFlattenHint")],
        [t("modeler.normalsReset"), () => commit(() => { M.setVData(mesh, 'normal', sel, null); S.cache.delete(p.id); })]]),
      // Painted shadow (toon.rs `paint`): the selection kept lit, or in shadow, whichever way the light falls.
      el('span', {class: 'modeler-label', text: t("modeler.paintedShadow", {count: sel.filter(v => M.shadeOf(mesh, v) !== 0).length, total: sel.length})}),
      actions([[t("modeler.keepLit"), () => setShade(1), t("modeler.keepLitHint")],
        [t("modeler.keepShadow"), () => setShade(-1), t("modeler.keepShadowHint")],
        [t("modeler.shadeClear"), () => setShade(null), t("modeler.shadeClearHint")]]),
      // Ink lines (export-figure.mjs `ink`): the stage draws a line along the selected edges, as Blender's Line Art
      // draws marked edges.
      actions([[t("modeler.markInk"), () => setInk(true), t("modeler.markInkHint")], [t("modeler.clearInk"), () => setInk(false), t("modeler.clearInkHint")]]),
    ];
    function setShade(value) { commit(() => { M.setVData(mesh, 'shade', sel, value); S.cache.delete(p.id); S.toonPreview = true; }); }
    function setInk(on) {
      const edges = M.edgesFromVerts(mesh, S.verts).filter(([a, b]) => mesh.faces.some(f => f.v.includes(a) && f.v.includes(b)));
      if (!edges.length) { toast(t("modeler.selectEdgesForInk")); return; }
      commit(() => { M.setVData(mesh, 'ink', edges.map(([a, b]) => M.edgeKey(a, b)), on ? 1 : null); S.cache.delete(p.id); });
      toast(t(on ? "modeler.inkMarked" : "modeler.inkCleared", {count: edges.length}));
    }
  }
  function partLook(p) {
    const outline = p.outline ?? {on: false, thickness: OUTLINE_DEFAULTS.thickness, color: inkColor()}, toon = toonSettings(model);
    return [
      el('label', {class: 'modeler-check', title: t("modeler.outlineHint")}, [el('input', {type: 'checkbox', checked: Boolean(outline.on), onchange: e => setOutline([p], e.target.checked)}), t("modeler.outline")]),
      outline.on ? slider(t("modeler.outlineThickness"), outline.thickness, .002, .06, .001, v => commit(() => { p.outline = {...outline, thickness: Math.max(.001, Math.min(OUTLINE_MAX, v))}; })) : null,
      outline.on ? el('span', {class: 'modeler-label', text: t("modeler.outlineColor")}) : null,
      // Coloured line art: a darker shade of each face's own colour instead of one ink.
      outline.on ? el('label', {class: 'modeler-check', title: t("modeler.outlineFromPartHint")}, [el('input', {type: 'checkbox', checked: outline.fromPart === true,
        onchange: e => commit(() => { p.outline = {...outline, fromPart: e.target.checked}; if (!e.target.checked) delete p.outline.fromPart; })}), t("modeler.outlineFromPart")]) : null,
      outline.on && outline.fromPart ? slider(t("modeler.outlineDarken"), outline.darken ?? OUTLINE_DEFAULTS.darken, 0, 1, .05, v => commit(() => { p.outline = {...outline, darken: Math.max(0, Math.min(1, v))}; })) : null,
      outline.on && !outline.fromPart ? colorRow(outline.color, i => commit(() => { p.outline = {...outline, color: i}; })) : null,
      toon.shadows ? el('label', {class: 'modeler-check', title: t("modeler.partShadowsHint")}, [el('input', {type: 'checkbox', checked: p.shadows !== false,
        onchange: e => commit(() => { if (e.target.checked) delete p.shadows; else p.shadows = false; })}), t("modeler.partShadows")]) : null,
      // Shine and cast shadows (toon.rs): the light glints on the part; the part throws its shadow onto the rest.
      ...(toon.shadows ? [['shine', "modeler.partShine", "modeler.partShineHint"], ['castShadows', "modeler.partCasts", "modeler.partCastsHint"]].map(([key, label, hint]) =>
        el('label', {class: 'modeler-check', title: t(hint)}, [el('input', {type: 'checkbox', [`data-part-${key === 'shine' ? 'shine' : 'casts'}`]: '', checked: p[key] === true,
          onchange: e => commit(() => { if (e.target.checked) p[key] = true; else delete p[key]; S.toonPreview = true; })}), t(label)])) : []),
      // Billow (export-figure.mjs, styk-eval billow.rs): on the stage the part's surface churns slowly, like a cloud.
      el('label', {class: 'modeler-field modeler-wide', title: t("modeler.billowHint")}, [el('span', {text: t("modeler.billow")}), el('select', {'data-part-billow': '', onchange: e => commit(() => { if (BILLOWS.includes(e.target.value)) p.billow = e.target.value; else delete p.billow; })},
        ['', ...BILLOWS].map(b => el('option', {value: b, text: t(b ? `modeler.billow.${b}` : "modeler.billow.off"), selected: (p.billow ?? '') === b})))]),
      // Puffs (export-figure.mjs, styk-eval puffs.rs): on the stage little clouds break off it when the character moves fast or lands.
      el('label', {class: 'modeler-field modeler-wide', title: t("modeler.puffsHint")}, [el('span', {text: t("modeler.puffs")}), el('select', {'data-part-puffs': '', onchange: e => commit(() => { if (PUFFS.includes(e.target.value)) p.puffs = e.target.value; else delete p.puffs; })},
        ['', ...PUFFS].map(b => el('option', {value: b, text: t(b ? `modeler.puffs.${b}` : "modeler.puffs.off"), selected: (p.puffs ?? '') === b})))]),
      // Cloth (export-figure.mjs clothOf, styk-eval cloth.rs): on the stage it hangs and flows, pinned where it touches the body.
      el('label', {class: 'modeler-field modeler-wide', title: t("modeler.clothHint")}, [el('span', {text: t("modeler.cloth")}), el('select', {'data-part-cloth': '', onchange: e => commit(() => { if (CLOTHS.includes(e.target.value)) p.cloth = e.target.value; else delete p.cloth; })},
        ['', ...CLOTHS].map(b => el('option', {value: b, text: t(b ? `modeler.cloth.${b}` : "modeler.cloth.off"), selected: (p.cloth ?? '') === b})))]),
    ];
  }
  function toonLook() {
    const toon = toonSettings(model), set = patch => { if (patch.shadows) S.toonPreview = true; commit(() => { model.toon = storedToon(model, patch); }); };
    const outlined = model.parts.filter(q => q.outline?.on).length;
    return [
      el('p', {class: 'modeler-hint', text: t("modeler.toonHint")}),
      el('label', {class: 'modeler-check'}, [el('input', {type: 'checkbox', checked: toon.shadows, onchange: e => set({shadows: e.target.checked})}), t("modeler.toonShadows")]),
      ...(toon.shadows ? [
        slider(t("modeler.lightTurn"), toon.turn, -180, 180, 5, v => set({turn: v}), t("modeler.lightTurnHint")),
        slider(t("modeler.lightHeight"), toon.height, -80, 80, 5, v => set({height: v})),
        slider(t("modeler.shadowSize"), toon.size, 0, 1, .02, v => set({size: v})),
        // Shadow colour: what white looks like in shadow (every colour and texture is multiplied by it); Auto is a cool
        // darker shade set by Darkness, so Darkness shows only then.
        el('div', {class: 'modeler-field modeler-wide', title: t("modeler.shadowColorHint")}, [el('span', {text: t("modeler.shadowColor")}), el('span', {class: 'modeler-shade-row'}, [
          el('input', {type: 'color', class: 'modeler-color-input modeler-shade-color', 'data-toon-shade': '', value: hex(toon.shade ?? shadowColor([255, 255, 255], toon.strength)),
            'aria-label': t("modeler.shadowColor"), onchange: e => set({shade: rgbOf(e.target.value)})}),
          toon.shade ? button(t("modeler.shadowColorAuto"), () => set({shade: null}), {title: t("modeler.shadowColorAutoHint")}) : el('span', {class: 'modeler-hint', text: t("modeler.shadowColorAuto")})])]),
        ...(toon.shade ? [] : [slider(t("modeler.shadowStrength"), toon.strength, .05, .8, .01, v => set({strength: v}))]),
        // Deep shadow: a third, darker step where the surface turns furthest from the light (the shadow of the shadow).
        el('label', {class: 'modeler-check', title: t("modeler.deepShadowHint")}, [el('input', {type: 'checkbox', 'data-toon-deep': '', checked: toon.deep, onchange: e => set({deep: e.target.checked})}), t("modeler.deepShadow")]),
        ...(toon.deep ? [slider(t("modeler.deepShadowSize"), toon.deepSize, .02, 1, .02, v => set({deepSize: v}), t("modeler.deepShadowSizeHint"))] : []),
        // Rim light: a bright edge along the outline on the side facing the light.
        el('label', {class: 'modeler-check', title: t("modeler.rimLightHint")}, [el('input', {type: 'checkbox', 'data-toon-rim': '', checked: toon.rim, onchange: e => set({rim: e.target.checked})}), t("modeler.rimLight")]),
        ...(toon.rim ? [slider(t("modeler.rimWidth"), toon.rimWidth, 0, 1, .02, v => set({rimWidth: v}), t("modeler.rimWidthHint"))] : []),
        // Soft edge: three steps between lit and shadow instead of one hard line (0 keeps it hard).
        slider(t("modeler.shadowSoftness"), toon.softness, 0, 1, .05, v => set({softness: v}), t("modeler.shadowSoftnessHint")),
        // Shine: the glint on parts marked Shine (in each part's Look), shown once one is.
        ...(model.parts.some(q => q.shine === true) ? [slider(t("modeler.shineSize"), toon.shineSize, 0, 1, .02, v => set({shineSize: v}), t("modeler.shineSizeHint"))] : []),
        button(t("modeler.resetLight"), () => set({turn: TOON_DEFAULTS.turn, height: TOON_DEFAULTS.height, size: TOON_DEFAULTS.size, strength: TOON_DEFAULTS.strength}))] : []),
      el('p', {class: 'modeler-hint', text: t("modeler.outlinedCount", {count: outlined, total: model.parts.length})}),
      actions([[t("modeler.outlineEverything"), () => setOutline(model.parts, true), t("modeler.outlineEverythingHint")],
        [t("modeler.removeOutlines"), () => setOutline(model.parts.filter(q => q.outline), false)]]),
    ];
  }

  // ---------- Blender tools ----------
  /** Run one Blender tool in Blender's engine (no window) and merge the result as one undo step. */
  async function runEngine(tool, {parts = [], params = {}, keepCutter = false, select = true} = {}) {
    if (S.engineBusy) return;
    let req;
    try { req = engineRequest(model, tool, {parts, params}); } catch (error) { toast(error.message); return; }
    S.engineBusy = tool; renderProps(); toast(t("modeler.engineWorking"));
    try {
      const answer = await desktop().runBlenderEngine(JSON.stringify(req.request));
      // Parts deleted while Blender was working: the result has nowhere to go.
      if (parts.some(id => !part(id))) { toast(t("modeler.engineGone")); return; }
      const report = commit(() => {
        const merged = applyEngineResult(model, JSON.parse(answer.text), req.session, {tool, parts, keepCutter});
        // A Boolean's cutter may be gone: the selection keeps only parts that are still here.
        S.parts = new Set([...S.parts].filter(id => part(id)));
        if (!part(S.active)) S.active = [...S.parts].at(-1) ?? null;
        if (select && merged.addedIds.length) { S.parts = new Set(merged.addedIds); S.active = merged.addedIds[0]; }
        return merged;
      });
      if (!report) return;
      S.cache.clear();
      const points = stagePoints(), done = t("modeler.engineDone", {tool: t(`modeler.engine.${tool}`), seconds: fmt(answer.seconds ?? 0)});
      toast(points > MESH_LIMITS.vertices ? `${done} ${t("modeler.blenderTooDetailed", {points: points.toLocaleString(), limit: MESH_LIMITS.vertices.toLocaleString()})}` : done);
    } catch (error) { toast(error.message); }
    finally { S.engineBusy = null; refresh(); }
  }
  /** A voxel size that keeps a part's detail without exploding its point count (about 80 across). */
  const autoVoxel = q => { const box = M.bounds(evaluated(q).verts), size = Math.max(...[0, 1, 2].map(k => box.max[k] - box.min[k])); return Number(Math.max(.001, size / 80).toPrecision(2)); };
  const engineSettings = () => S.engine ??= {ratio: .5, how: 'smooth', factor: .5, iterations: 5, bumpSize: .25, bumpHeight: .02, texture: 'clouds', boolHow: 'difference', keepCutter: false, swap: false,
    text: '', textSize: .15, textDepth: .02, radius: .01, taper: 0, color: 0};
  const engineColor = () => model.palette[engineSettings().color] ?? model.palette[0] ?? [200, 200, 200];
  const toolBlock = (title, children) => el('div', {class: 'modeler-tool'}, [el('span', {class: 'modeler-label', text: title}), ...children.filter(Boolean)]);
  const engineButton = (label, run, title) => el('button', {type: 'button', class: 'modeler-button', title: title ?? label, disabled: Boolean(S.engineBusy), onclick: run}, label);
  /** Object mode: Remesh, Decimate and smoothing on the selected part; Boolean on two; 3D text any time. */
  function blenderTools(p) {
    const E = engineSettings(), info = S.engineInfo, out = [el('p', {class: 'modeler-hint', text: t("modeler.blenderToolsHint")})];
    if (info && !info.available) return [el('p', {class: 'modeler-hint', text: t("modeler.engineUnavailable")})];
    if (S.engineBusy) out.push(el('p', {class: 'modeler-hint', text: t("modeler.engineWorking")}));
    if (p && S.parts.size === 1) {
      E.voxelFor !== p.id && Object.assign(E, {voxel: autoVoxel(p), voxelFor: p.id});
      out.push(toolBlock(t("modeler.engine.remesh"), [
        field(t("modeler.voxelSize"), E.voxel, v => { E.voxel = Math.max(.0005, v); }, {step: .001, min: .0005}),
        engineButton(t("modeler.remeshApply"), () => runEngine('remesh', {parts: [p.id], params: {size: E.voxel}}), t("modeler.remeshHint"))]),
        toolBlock(t("modeler.engine.decimate"), [
        slider(t("modeler.decimateKeep"), E.ratio, .02, 1, .02, v => { E.ratio = v; }, t("modeler.decimateHint")),
        actions([[t("modeler.decimateApply"), () => runEngine('decimate', {parts: [p.id], params: {how: 'collapse', ratio: E.ratio, symmetry: Boolean(p.mirror)}}), t("modeler.decimateHint")],
          [t("modeler.decimatePlanar"), () => runEngine('decimate', {parts: [p.id], params: {how: 'planar', angle: 5}}), t("modeler.decimatePlanarHint")]])]),
        toolBlock(t("modeler.engine.smooth"), [
        el('label', {class: 'modeler-field modeler-wide'}, [el('span', {text: t("modeler.smoothHow")}), el('select', {onchange: e => { E.how = e.target.value; renderProps(); }},
          ['smooth', 'laplacian', 'corrective', 'displace'].map(k => el('option', {value: k, text: t(`modeler.smoothHow.${k}`), selected: E.how === k})))]),
        ...(E.how === 'displace' ? [
          el('label', {class: 'modeler-field modeler-wide'}, [el('span', {text: t("modeler.bumpPattern")}), el('select', {onchange: e => { E.texture = e.target.value; }},
            ['clouds', 'voronoi', 'marble', 'noise'].map(k => el('option', {value: k, text: t(`modeler.bumpPattern.${k}`), selected: E.texture === k})))]),
          field(t("modeler.bumpSize"), E.bumpSize, v => { E.bumpSize = Math.max(.001, v); }, {step: .01, min: .001}),
          field(t("modeler.bumpHeight"), E.bumpHeight, v => { E.bumpHeight = v; }, {step: .002})]
          : [slider(t("modeler.smoothStrength"), E.factor, 0, 1, .05, v => { E.factor = v; }), field(t("modeler.smoothRepeat"), E.iterations, v => { E.iterations = Math.max(1, Math.min(200, Math.round(v))); }, {step: 1, min: 1, max: 200})]),
        engineButton(t("modeler.smoothApply"), () => runEngine('smooth', {parts: [p.id], params: E.how === 'displace' ? {how: 'displace', texture: E.texture, size: E.bumpSize, strength: E.bumpHeight} : {how: E.how, factor: E.factor, iterations: E.iterations}}), t(`modeler.smoothHow.${E.how}Hint`))]));
    } else if (S.parts.size === 2) {
      let [target, cutter] = [...S.parts].map(part);
      if (E.swap) [target, cutter] = [cutter, target];
      out.push(toolBlock(t("modeler.engine.boolean"), [
        el('p', {class: 'modeler-hint', text: t("modeler.booleanPair", {target: target.name, cutter: cutter.name})}),
        actions([[t("modeler.booleanCut"), () => runEngine('boolean', {parts: [target.id, cutter.id], params: {how: 'difference'}, keepCutter: E.keepCutter, select: false}), t("modeler.booleanCutHint")],
          [t("modeler.booleanJoin"), () => runEngine('boolean', {parts: [target.id, cutter.id], params: {how: 'union'}, keepCutter: E.keepCutter, select: false}), t("modeler.booleanJoinHint")],
          [t("modeler.booleanOverlap"), () => runEngine('boolean', {parts: [target.id, cutter.id], params: {how: 'intersect'}, keepCutter: E.keepCutter, select: false}), t("modeler.booleanOverlapHint")],
          [t("modeler.booleanSwap"), () => { E.swap = !E.swap; renderProps(); }]]),
        el('label', {class: 'modeler-check'}, [el('input', {type: 'checkbox', checked: E.keepCutter, onchange: e => { E.keepCutter = e.target.checked; }}), t("modeler.keepCutter")])]));
    } else out.push(el('p', {class: 'modeler-hint', text: t("modeler.blenderToolsSelect")}));
    out.push(toolBlock(t("modeler.engine.text"), [
      el('label', {class: 'modeler-field modeler-wide'}, [el('span', {text: t("modeler.textBody")}), el('input', {type: 'text', value: E.text, maxlength: '200', placeholder: t("modeler.textPlaceholder"), oninput: e => { E.text = e.target.value; }})]),
      field(t("modeler.textSize"), E.textSize, v => { E.textSize = Math.max(.005, v); }, {step: .01, min: .005}),
      field(t("modeler.textDepth"), E.textDepth, v => { E.textDepth = Math.max(0, v); }, {step: .005, min: 0}),
      ...newPartColor(),
      engineButton(t("modeler.textApply"), () => runEngine('text', {params: {text: E.text, size: E.textSize, depth: E.textDepth, at: spawnPoint(), color: engineColor()}}), t("modeler.textHint"))]));
    return out;
  }
  /** The colour new parts (text, tubes) are made in. */
  function newPartColor() {
    const E = engineSettings();
    return [el('span', {class: 'modeler-label', text: t("modeler.newPartColor")}), colorRow(E.color, i => { E.color = i; renderProps(); }, {add: true})];
  }
  /** Edit mode: a tube through the selected row of points. */
  function blenderEditTools(p) {
    const E = engineSettings(), info = S.engineInfo;
    if (info && !info.available) return [el('p', {class: 'modeler-hint', text: t("modeler.engineUnavailable")})];
    return [toolBlock(t("modeler.engine.tube"), [el('p', {class: 'modeler-hint', text: t("modeler.tubeHint")}),
      field(t("modeler.tubeRadius"), E.radius, v => { E.radius = Math.max(.0005, v); }, {step: .002, min: .0005}),
      slider(t("modeler.tubeTaper"), E.taper, 0, 1, .05, v => { E.taper = v; }, t("modeler.tubeTaperHint")),
      ...newPartColor(),
      engineButton(t("modeler.tubeApply"), () => {
        const chain = chainOf(p.mesh, [...S.verts]);
        if (chain.error) { toast(chain.error); return; }
        const to = M.objectTransform(p);
        runEngine('tube', {params: {points: chain.order.map(v => to(p.mesh.verts[v])), closed: chain.closed, radius: E.radius, taper: E.taper, color: engineColor(), name: `${p.name} tube`}, select: false});
      })])];
  }

  // ---------- weight painting ----------
  const brush = () => S.brush ??= {on: false, mode: 'draw', blend: 'mix', radius: 60, strength: .5, value: 1, falloff: 'smooth', seen: true};
  /** Paint what the selected bone moves, in the colours of "Show what the selected bone moves". */
  /** The active group without a bone (picked in Vertex groups), while no bone is selected: what painting changes then. */
  const activeGroup = () => { if (S.bones.size || S.group == null) return null; const g = groupOf(model, S.group); return g && g.bone === undefined ? g.id : null; };
  /** The groups being painted: the selected bone, or with Multi-Paint every selected bone, else the active group without a bone (by id). */
  const paintBones = () => { const ids = model.bones.filter(b => S.bones.has(b.id)).map(b => b.id); return brush().multi && ids.length > 1 ? ids : ids[0] ?? activeGroup() ?? undefined; };
  /** A group's name by id (a bone's, or a group's own). */
  const nameOfGroup = id => { const g = groupOf(model, id); return g ? groupName(model, g) : ''; };
  /** The locked groups (vertex-groups.mjs), bones' and others', for painting and Lock relative. */
  const lockedGroups = () => new Set(vertexGroups(model).filter(g => g.lock).map(g => g.id));
  /** A weight paint option stored with the model (weightPaint: only what differs from the default, on). */
  function setPaintOption(key, on) {
    commit(() => {
      const options = {...model.weightPaint};
      if (on) delete options[key]; else options[key] = false;
      if (Object.keys(options).length) model.weightPaint = options; else delete model.weightPaint;
      S.cache.clear();
    });
    renderPaintTools();
  }
  /** Blender's Weights > Normalize All: the highlighted parts', else every part's, stored weights add up to 1,
   * locked bones kept (and the painted bones too, with Keep this bone: Blender's Lock Active). */
  function normalizeAll() {
    const locked = lockedGroups();
    if (S.normalizeKeep) for (const id of [].concat(paintBones() ?? [])) locked.add(id);
    let n = 0;
    commit(() => { for (const q of model.parts) if (!S.parts.size || S.parts.has(q.id)) n += normalizeStoredWeights(q.mesh, {deform: new Set(model.bones.map(b => b.id)), locked}); S.cache.clear(); });
    toast(t("modeler.normalizedAll", {count: n}));
  }
  /** Blender's Vertex Groups list (vertex-groups.mjs): every group, a bone's or one without a bone, with its lock.
   * Picking a bone's group selects the bone (as clicking a group does in Blender's Weight Paint); picking another
   * makes it the group painting changes. Groups without a bone can be added, renamed and removed. */
  function vertexGroupsPanel() {
    const groups = vertexGroups(model), active = S.bones.size === 1 ? [...S.bones][0] : activeGroup(), activePlain = activeGroup();
    const pick = g => { if (g.bone !== undefined) { S.bones = new Set([g.id]); S.group = null; } else { S.bones = new Set(); S.group = g.id; } S.cache.clear(); refresh(); };
    const rows = groups.map(g => {
      const name = groupName(model, g), plain = g.bone === undefined, on = g.id === active;
      const lock = iconButton(g.lock ? 'lock' : 'unlock', t(g.lock ? "modeler.groupUnlock" : "modeler.groupLock", {group: name}), () => { commit(() => { setGroupLock(model, g.id, !g.lock); S.cache.clear(); }); renderPaintTools(); }, 'modeler-group-lock');
      lock.setAttribute('aria-pressed', String(Boolean(g.lock))); lock.dataset.groupLock = String(g.id);
      return el('div', {class: `modeler-group-row${on ? ' is-active' : ''}`, role: 'listitem'}, [
        el('button', {type: 'button', class: 'modeler-group-name', 'aria-current': on ? 'true' : null, 'data-group': String(g.id), title: plain ? t("modeler.groupNoBoneHint") : t("modeler.groupOfBoneHint"), onclick: () => pick(g)},
          [glyph(plain ? 'layers' : 'joints'), el('span', {text: name})]),
        plain ? el('span', {class: 'modeler-group-tag', text: t("modeler.groupNoBone")}) : null,
        lock]);
    });
    return [
      el('p', {class: 'modeler-hint', text: groups.length ? t("modeler.vertexGroupsHint") : t("modeler.vertexGroupsNone")}),
      groups.length ? el('div', {class: 'modeler-group-list', role: 'list', 'aria-label': t("modeler.vertexGroups")}, rows) : null,
      actions([[t("modeler.groupAdd"), () => { commit(() => { const g = addGroup(model, t("modeler.groupDefaultName")); S.bones = new Set(); S.group = g.id; S.cache.clear(); }); }, t("modeler.groupAddHint")],
        ...(activePlain !== null ? [[t("modeler.groupRemove"), () => { let n = 0; commit(() => { n = removeGroup(model, activePlain) ?? 0; S.group = null; S.cache.clear(); }); toast(t("modeler.groupRemoved", {count: n})); }, t("modeler.groupRemoveHint")]] : [])]),
      activePlain !== null ? el('label', {class: 'modeler-field modeler-wide'}, [el('span', {text: t("modeler.name")}), el('input', {type: 'text', value: nameOfGroup(activePlain), maxlength: '120', 'data-group-name': '',
        onchange: e => commit(() => { renameGroup(model, activePlain, e.target.value); })})]) : null,
    ];
  }
  /** Blender's Weights menu (weight-tools.mjs), on the picked points, else the highlighted parts, else the whole model. */
  const weightToolOptions = () => S.weightTools ??= {limit: .01, keepSingle: true, offset: 0, gain: 1, steps: 4, mirror: 'swap'};
  function weightToolsPanel() {
    const W = weightToolOptions(), run = (name, fn) => { const b = button(t(`modeler.weightTool.${name}`), fn, {title: t(`modeler.weightTool.${name}Hint`)}); b.dataset.weightTool = name; return b; };
    return [
      el('h4', {class: 'modeler-subhead', text: t("modeler.weightTools")}),
      el('p', {class: 'modeler-hint', text: t("modeler.weightToolsWhere")}),
      el('div', {class: 'modeler-actions'}, [run('invert', () => changeWeights('invert', invertWeight))]),
      el('div', {class: 'modeler-actions'}, [run('clean', cleanWeights),
        field(t("modeler.weightTool.limit"), W.limit, v => { W.limit = Math.max(0, Math.min(1, v)); }, {step: .01, min: 0, max: 1}),
        el('label', {class: 'modeler-check', title: t("modeler.weightTool.keepSingleHint")}, [el('input', {type: 'checkbox', checked: W.keepSingle, onchange: e => { W.keepSingle = e.target.checked; }}), t("modeler.weightTool.keepSingle")])]),
      el('div', {class: 'modeler-actions'}, [run('levels', () => changeWeights('levels', w => levelsWeight(w, W))),
        field(t("modeler.weightTool.offset"), W.offset, v => { W.offset = Math.max(-1, Math.min(1, v)); }, {step: .05, min: -1, max: 1}),
        field(t("modeler.weightTool.gain"), W.gain, v => { W.gain = Math.max(0, Math.min(10, v)); }, {step: .05, min: 0, max: 10})]),
      el('div', {class: 'modeler-actions'}, [run('quantize', () => changeWeights('quantize', w => quantizeWeight(w, W.steps))),
        field(t("modeler.weightTool.steps"), W.steps, v => { W.steps = Math.max(1, Math.min(1000, Math.round(v))); }, {step: 1, min: 1, max: 1000})]),
      el('div', {class: 'modeler-actions'}, [run('mirror', mirrorWeights),
        el('select', {class: 'modeler-select', 'data-mirror-way': '', title: t("modeler.weightTool.mirrorWayHint"), onchange: e => { W.mirror = e.target.value; }}, MIRROR_WAYS.map(w => el('option', {value: w, selected: W.mirror === w}, t(`modeler.weightTool.mirror.${w}`))))]),
    ];
  }
  /** Invert, Levels, Quantize: the painted bone's weight at each point becomes `fn` of it (as Fill sets it). */
  function changeWeights(name, fn) {
    const n = setWeights(paintSpots(paintBones(), {mirror: false}), (sp, now) => { const next = fn(now); return Math.abs(next - now) < 1e-6 ? null : next; });
    toast(t("modeler.weightToolDone", {tool: t(`modeler.weightTool.${name}`), count: n}));
  }
  /** The parts the Weights tools work on, and a test for a point of one (the picked points, else every point). */
  function weightToolParts() {
    const mask = paintMask(), only = pointMask();
    return {parts: model.parts.filter(q => q.visible !== false && q.mesh.faces.length && (!mask || mask.has(q.id))), has: (q, v) => !only || only.has(`${q.id}:${v}:0`) || only.has(`${q.id}:${v}:1`)};
  }
  /** Clean: every bone's weights at or below Limit leave the points (locked bones stay); with Auto Normalize the rest close up. */
  function cleanWeights() {
    const W = weightToolOptions(), locked = lockedGroups(), normalize = autoNormalizeOn(model), {parts, has} = weightToolParts(), deform = new Set(model.bones.map(b => b.id));
    const changes = [];
    for (const q of parts) {
      const skin = completeSkin(model, q);
      q.mesh.verts.forEach((_, v) => {
        if (!has(q, v) || !skin[v]?.length) return;
        const next = cleanPairs(skin[v], {limit: W.limit, keepSingle: W.keepSingle, locked, normalize, deform});
        if (next !== skin[v]) changes.push([q, v, next]);
      });
    }
    // An undo step only when something changes.
    if (changes.length) commit(() => { for (const [q, v, next] of changes) setStoredWeights(q.mesh, v, next); S.cache.clear(); });
    toast(t("modeler.weightToolDone", {tool: t("modeler.weightTool.clean"), count: changes.length}));
  }
  /** Mirror (Blender's Mirror Vertex Group, with Flip Names): points take their mirror image's weights, each
   * bone swapped for its other side's, both ways at once (Swap sides) or one side over the other. A Mirror
   * part's halves always match, so it is left as it is; points with a locked bone changing are left too. */
  function mirrorWeights() {
    const W = weightToolOptions(), locked = lockedGroups(), {parts, has} = weightToolParts(), points = [], skins = new Map();
    for (const q of parts) {
      if (q.mirror) continue;
      const to = M.objectTransform(q); skins.set(q.id, completeSkin(model, q));
      q.mesh.verts.forEach((v, i) => points.push({key: `${q.id}:${i}`, q, v: i, at: to(v)}));
    }
    const box = points.length ? M.bounds(points.map(p => p.at)) : null, eps = box ? Math.max(1e-4, 1e-3 * Math.hypot(...M.sub(box.max, box.min))) : 1e-4;
    const partners = mirrorPartners(points, eps), byKey = new Map(points.map(p => [p.key, p])), flip = id => mirrorBone(model, id);
    const changes = [];
    let alone = 0, held = 0;
    for (const p of points) {
      if (!has(p.q, p.v) || !mirrorTakes(W.mirror, p.at[0], eps)) continue;
      const o = byKey.get(partners.get(p.key));
      if (!o) { alone++; continue; }
      const now = skins.get(p.q.id)[p.v] ?? [], next = mirroredPairs(skins.get(o.q.id)[o.v] ?? [], flip);
      const of = (pairs, b) => pairs.find(([x]) => x === b)?.[1] ?? 0, bones = new Set([...now, ...next].map(([b]) => b));
      if ([...bones].every(b => Math.abs(of(now, b) - of(next, b)) < 1e-6)) continue;
      if ([...bones].some(b => locked.has(b) && Math.abs(of(now, b) - of(next, b)) >= 1e-6)) { held++; continue; }
      changes.push([p.q, p.v, next]);
    }
    if (changes.length) commit(() => { for (const [q, v, next] of changes) setStoredWeights(q.mesh, v, next); S.cache.clear(); });
    toast([t("modeler.weightToolDone", {tool: t("modeler.weightTool.mirror"), count: changes.length}), alone ? t("modeler.weightMirrorAlone", {count: alone}) : '', held ? t("modeler.weightMirrorLocked", {count: held}) : ''].filter(Boolean).join(' '));
  }
  /** `bone`: the bone (or first of several) being painted, or a group without a bone ({id, name}). */
  function weightPaintTools(bone) {
    const B = brush(), painted = model.parts.reduce((n, q) => n + paintedCount(q), 0), plain = !boneById(bone.id);
    if (!plain && isMerged(bone)) return [el('p', {class: 'modeler-hint', text: t("modeler.mergedNoPaint", {bone: bone.name})})];
    const lockedNow = plain ? (isGroupLocked(model, bone.id) ? [bone] : []) : model.bones.filter(b => S.bones.has(b.id) && isGroupLocked(model, b.id));
    if (lockedNow.length) return [el('p', {class: 'modeler-hint', text: t("modeler.lockedNoPaint", {bone: lockedNow.map(b => b.name).join(', ')})})];
    return [
      el('p', {class: 'modeler-hint', text: plain ? t("modeler.groupPaintHint", {group: bone.name}) : t("modeler.weightPaintHint", {bone: [].concat(paintBones() ?? bone.id).map(nameOfGroup).join(' + ')})}),
      el('button', {type: 'button', class: 'modeler-button modeler-toggle', 'aria-pressed': String(B.on), onclick: () => setPainting(!B.on)}, B.on ? t("modeler.weightPaintStop") : t("modeler.weightPaintStart")),
      B.on ? el('p', {class: 'modeler-hint', text: t("modeler.paintToolsWhere")}) : null,
      el('p', {class: 'modeler-hint', text: S.parts.size ? t("modeler.paintMaskOn", {count: S.parts.size}) : t("modeler.paintMaskOff")}),
      S.parts.size ? actions([[t("modeler.paintMaskClear"), () => { S.parts = new Set(); S.active = null; refresh(); }]]) : null,
      actions([[t("modeler.paintedBackToAuto"), () => commit(() => { const n = model.parts.reduce((c, q) => c + clearPainted(q), 0); S.cache.clear(); toast(t("modeler.paintedCleared", {count: n})); }), t("modeler.paintedBackToAutoHint")]]),
      painted ? el('p', {class: 'modeler-hint', text: t("modeler.paintedCount", {count: painted})}) : null,
      // Normalize All (Blender's Weights menu) and its Lock Active, here Keep this bone.
      actions([[t("modeler.normalizeAll"), normalizeAll, t("modeler.normalizeAllHint")]]),
      el('label', {class: 'modeler-check', title: t("modeler.normalizeKeepHint")}, [el('input', {type: 'checkbox', checked: Boolean(S.normalizeKeep), onchange: e => { S.normalizeKeep = e.target.checked; }}), t("modeler.normalizeKeep")]),
      // Hand off: not in Blender, so it is an option (on, as 3D Nowdz has always painted).
      el('label', {class: 'modeler-check', title: t("modeler.handOffHint")}, [el('input', {type: 'checkbox', 'data-hand-off': '', checked: handOffOn(model), onchange: e => setPaintOption('handOff', e.target.checked)}), t("modeler.handOff")]),
      // Blender's Weights menu, last: its own heading, so Hand off above stays with Normalize all.
      ...weightToolsPanel(),
    ].filter(Boolean);
  }
  /** The painting tools: brushes (Draw, Blur, Average, Smear, as Blender's), then Gradient, Fill, Sample and Select points. */
  const PAINT_TOOLS = [['draw', 'brush'], ['blur', 'droplet'], ['average', 'center'], ['smear', 'hand'], ['gradient', 'gradient'], ['fill', 'paint-bucket'], ['sample', 'eyedropper'], ['select', 'select-points']];
  const BRUSH_TOOLS = ['draw', 'blur', 'average', 'smear'];
  /** Draw's presets, as the Add, Remove and Set tools were: Mix to all (1), to none (0), or to Amount. */
  const DRAW_PRESETS = [['add', 'brush', 1], ['remove', 'eraser', 0], ['set', 'level', null]];
  /** The preset the Draw brush is on now, if any. */
  const drawPreset = B => (B.blend ?? 'mix') !== 'mix' ? null : B.value === 1 ? 'add' : B.value === 0 ? 'remove' : 'set';
  function setDrawPreset(name) {
    const B = brush(), preset = DRAW_PRESETS.find(([n]) => n === name);
    B.blend = 'mix';
    // Set goes back to the last Amount it painted (at first a half), so it isn't Add or Remove again.
    B.value = preset[2] ?? B.setValue ?? .5;
    setPaintTool('draw');
  }
  function setPaintTool(mode) {
    const B = brush();
    if (mode !== 'sample') B.back = mode;
    B.mode = mode;
    // Select points turns on painting only the picked points.
    if (mode === 'select') B.points = true;
    renderPaintTools(); setStatus(); draw();
  }
  /** The rail and the options bar, for the tool in hand (hidden unless painting). */
  function renderPaintTools() {
    if (texPaint.active()) { texPaint.render(); return; }
    const on = paintingNow(), B = brush();
    paintRail.hidden = paintBar.hidden = !on;
    stage.classList.toggle('modeler-painting', on);
    if (!on) return;
    paintRail.replaceChildren(...PAINT_TOOLS.flatMap(([mode, name], i) => {
      const label = t(`modeler.brush.${mode}`), b = iconButton(name, `${label}: ${t(`modeler.brush.${mode}Hint`)}`, () => setPaintTool(mode), 'modeler-paint-tool');
      b.setAttribute('aria-label', label); b.setAttribute('aria-pressed', String(B.mode === mode)); b.dataset.paintTool = mode;
      return i === BRUSH_TOOLS.length ? [el('span', {class: 'modeler-paint-rail-gap', 'aria-hidden': 'true'}), b] : [b];
    }));
    const value = (label, v, min, max, step, set, title, format = x => x.toFixed(2)) => {
      const shown = el('output', {class: 'modeler-paint-value', text: format(v)});
      return el('label', {class: 'modeler-paint-field', title}, [el('span', {text: label}),
        el('input', {type: 'range', min: String(min), max: String(max), step: String(step), value: String(v), oninput: e => { set(Number(e.target.value)); shown.textContent = format(Number(e.target.value)); draw(); }}), shown]);
    };
    const toggle = (name, label, pressed, onclick, title) => { const b = iconButton(name, title ?? label, onclick, 'modeler-paint-toggle'); b.setAttribute('aria-label', label); b.setAttribute('aria-pressed', String(Boolean(pressed))); b.append(el('span', {text: label})); return b; };
    const painting = [].concat(paintBones() ?? []).map(id => ({name: nameOfGroup(id)})).filter(g => g.name), brushTool = BRUSH_TOOLS.includes(B.mode), amount = ['draw', 'gradient', 'fill'].includes(B.mode);
    const preset = B.mode === 'draw' ? drawPreset(B) : null;
    const gap = () => el('span', {class: 'modeler-paint-divider', 'aria-hidden': 'true'});
    paintBar.replaceChildren(...[
      el('span', {class: 'modeler-paint-bone', title: B.multi ? t("modeler.multiPaintBonesHint") : t("modeler.paintBoneHint")}, [glyph('joints'), el('span', {text: painting.map(b => b.name).join(' + ')})]),
      gap(),
      el('span', {class: 'modeler-paint-tool-name', text: t(`modeler.brush.${B.mode}`)}),
      // Draw: Blender's Blend menu, and the old Add, Remove and Set tools as presets of it.
      B.mode === 'draw' ? el('span', {class: 'modeler-paint-presets', role: 'group', 'aria-label': t("modeler.drawPresets")}, DRAW_PRESETS.map(([name, icon]) => {
        // Icons only (their names in the tooltip), to keep the bar short.
        const label = t(`modeler.brush.${name}`), b = iconButton(icon, `${label}: ${t(`modeler.brush.${name}Hint`)}`, () => setDrawPreset(name), 'modeler-paint-preset');
        b.setAttribute('aria-label', label); b.setAttribute('aria-pressed', String(preset === name)); b.dataset.drawPreset = name; return b;
      })) : null,
      B.mode === 'draw' ? el('label', {class: 'modeler-paint-field', title: t("modeler.blendHint")}, [el('span', {text: t("modeler.blend")}),
        el('select', {class: 'modeler-paint-select', 'data-blend': '', onchange: e => { B.blend = e.target.value; renderPaintTools(); }}, BLENDS.map(m => el('option', {value: m, selected: (B.blend ?? 'mix') === m}, t(`modeler.blend.${m}`))))]) : null,
      amount ? value(t("modeler.brushValue"), B.value, 0, 1, .05, v => { B.value = v; if (B.mode === 'draw') syncPresets(); }, t("modeler.brushValueHint")) : null,
      brushTool ? value(t("modeler.brushRadius"), B.radius, 2, 200, 1, v => { B.radius = v; }, t("modeler.brushRadiusHint"), x => `${Math.round(x)}`) : null,
      brushTool ? value(t("modeler.brushStrength"), B.strength, .02, 1, .02, v => { B.strength = v; }, t("modeler.brushStrengthHint")) : null,
      // Gradient (Blender's): Linear or Radial, its fade shaped by the brush's Falloff.
      B.mode === 'gradient' ? el('label', {class: 'modeler-paint-field', title: t("modeler.gradientTypeHint")}, [el('span', {text: t("modeler.gradientType")}),
        el('select', {class: 'modeler-paint-select', 'data-gradient-type': '', onchange: e => { B.gradient = e.target.value; }}, GRADIENT_TYPES.map(g => el('option', {value: g, selected: (B.gradient ?? 'linear') === g}, t(`modeler.gradientType.${g}`))))]) : null,
      brushTool || B.mode === 'gradient' ? el('label', {class: 'modeler-paint-field', title: t("modeler.brushFalloffHint")}, [el('span', {text: t("modeler.brushFalloff")}),
        el('select', {class: 'modeler-paint-select', onchange: e => { B.falloff = e.target.value; draw(); }}, ['smooth', 'sharp', 'constant'].map(f => el('option', {value: f, selected: (B.falloff ?? 'smooth') === f}, t(`modeler.falloff.${f}`))))]) : null,
      brushTool ? toggle('eye', t("modeler.brushSeen"), B.seen !== false, () => { B.seen = B.seen === false; renderPaintTools(); }, t("modeler.brushSeenHint")) : null,
      // Blender's stroke options (paint-stroke.mjs): Front Faces Only, Accumulate, and a pen's pressure for Strength and size.
      brushTool ? toggle('square', t("modeler.frontFaces"), Boolean(B.front), () => { B.front = !B.front; renderPaintTools(); }, t("modeler.frontFacesHint")) : null,
      // Blur and Smear always build up (Smear as Blender's); Draw and Average follow Accumulate.
      ['draw', 'average'].includes(B.mode) ? toggle('plus', t("modeler.accumulate"), Boolean(B.accumulate), () => { B.accumulate = !B.accumulate; renderPaintTools(); }, t("modeler.accumulateHint")) : null,
      brushTool ? toggle('brush', t("modeler.penStrength"), B.penStrength !== false, () => { B.penStrength = B.penStrength === false; renderPaintTools(); }, t("modeler.penStrengthHint")) : null,
      brushTool ? toggle('circle', t("modeler.penSize"), Boolean(B.penSize), () => { B.penSize = !B.penSize; renderPaintTools(); }, t("modeler.penSizeHint")) : null,
      B.mode === 'select' ? el('span', {class: 'modeler-paint-note', text: S.paintPoints?.size ? t("modeler.paintPointsPicked", {count: S.paintPoints.size}) : t("modeler.paintPointsNone")}) : null,
      B.mode === 'select' && S.paintPoints?.size ? button(t("modeler.paintPointsClear"), () => selectAllPaintPoints(false)) : null,
      ['gradient', 'fill'].includes(B.mode) ? toggle('shapes', t("modeler.pieceOnly"), B.pieceOnly !== false, () => { B.pieceOnly = B.pieceOnly === false; renderPaintTools(); }, t("modeler.pieceOnlyHint")) : null,
      // Fill without pointing: says what it fills (the picked points, else with This piece only off the whole model, else the highlighted parts).
      B.mode === 'fill' ? button(t(pointMask() || B.pieceOnly !== false && !paintMask() ? "modeler.weightFillNow" : B.pieceOnly === false ? "modeler.weightFillModel" : "modeler.weightFillParts"), () => fillWeights(null), {title: t("modeler.weightFillHint")}) : null,
      gap(),
      (refreshMirrorNote(), mirrorNoteBox),
      toggle('flip', t("modeler.mirrorPaint"), B.mirror, () => { B.mirror = !B.mirror; renderPaintTools(); }, t("modeler.mirrorPaintHint")),
      // Blender's Weight Paint options: Auto Normalize (saved with the model), Multi-Paint and Lock-Relative.
      toggle('level', t("modeler.autoNormalize"), autoNormalizeOn(model), () => setPaintOption('autoNormalize', !autoNormalizeOn(model)), t("modeler.autoNormalizeHint")),
      toggle('joints', t("modeler.multiPaint"), B.multi, () => { B.multi = !B.multi; if (!B.multi && S.bones.size > 1) S.bones = new Set([[...S.bones][0]]); renderProps(); renderPaintTools(); setStatus(); draw(); }, t("modeler.multiPaintHint")),
      toggle('lock', t("modeler.lockRelative"), S.lockRelative, () => { S.lockRelative = !S.lockRelative; renderPaintTools(); draw(); }, t("modeler.lockRelativeHint")),
      toggle('select-points', t("modeler.paintPointsShort"), B.points, () => { B.points = !B.points; if (!B.points) S.paintPoints = new Set(); renderPaintTools(); setStatus(); draw(); }, t("modeler.paintPointsHint")),
      el('span', {class: 'modeler-spacer'}),
      button(t("modeler.weightPaintStop"), () => setPainting(false)),
    ].filter(Boolean));
  }
  /** A Mirror part's two halves are one set of points: each half takes the other's weights with the other side's bone
   * (Arm.R for Arm.L), so a bone with no other side (Spine, Head) paints both halves at once, whatever Mirror painting
   * says, as an unapplied Mirror modifier does in Blender. Said, with Apply mirror for one such part, while it is so. */
  const mirrorNoteBox = el('span', {class: 'modeler-mirror-note'});
  /** The note shown again for the bone and parts now (the bone list and the highlight change without redrawing the bar). */
  function refreshMirrorNote() { mirrorNoteBox.replaceChildren(...mirrorPartNote().filter(Boolean)); }
  function mirrorPartNote() {
    const bone = paintBones();
    if (bone === undefined || mirrorBone(model, bone) !== bone) return [];
    const mask = paintMask(), mirrored = model.parts.filter(q => q.mirror && q.visible !== false && q.mesh.faces.length && (!mask || mask.has(q.id)));
    if (!mirrored.length) return [];
    return [el('span', {class: 'modeler-paint-note', 'data-mirror-part-note': '', text: t(mirrored.length === 1 ? "modeler.mirrorPartShared" : "modeler.mirrorPartsShared")}),
      mirrored.length === 1 ? button(t("modeler.applyMirror"), () => applyMirror(mirrored[0]), {title: t("modeler.applyMirrorHint")}) : null];
  }
  /** The presets' pressed state, after the Amount slider moved. */
  function syncPresets() {
    const now = drawPreset(brush());
    if (now === 'set') brush().setValue = brush().value;
    for (const b of paintBar.querySelectorAll('[data-draw-preset]')) b.setAttribute('aria-pressed', String(b.dataset.drawPreset === now));
  }
  function setPainting(on) {
    const B = brush(); B.on = on;
    // The colours are what you paint: they show while painting (`paintingNow`), and otherwise only when asked for
    // (Show what the selected bone moves), so Bones mode shows the model as it looks, textures and face included.
    renderProps(); renderPaintTools(); setStatus(); draw();
  }
  const paintingNow = () => S.mode === 'bones' && brush().on && ((S.bones.size === 1 || (brush().multi && S.bones.size > 1))
    && model.bones.every(b => !S.bones.has(b.id) || (!isMerged(b) && !isGroupLocked(model, b.id)))
    // Or a group without a bone, picked in Vertex groups (not while locked).
    || activeGroup() !== null && !isGroupLocked(model, S.group));
  /** The surface point under the pointer (on the shown, smoothed shape), or null; `hitPart`
   * learns which part it is on. */
  function surfaceAt(x, y, hitPart = null, polys = S.polys, {shown = false} = {}) {
    const poly = pickPolygon(polys, x, y); if (!poly) return null;
    if (hitPart) hitPart.id = poly.item.partId;
    // Posed, the brush still paints the rest shape: the same spot of the same face (`shown`: the spot as drawn).
    // poly.v: the face's points in the order its drawn triangles fan out, matching poly.pts.
    const mesh = shown ? poly.item.mesh : poly.item.restMesh ?? poly.item.mesh, f = {v: poly.v ?? poly.face.v}, pts = poly.pts;
    // Screen-space barycentric weights on the face's fan, applied to its 3D corners.
    for (let i = 1; i + 1 < f.v.length; i++) {
      const a = pts[0], b = pts[i], c = pts[i + 1], d = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y);
      if (Math.abs(d) < 1e-9) continue;
      const u = ((b.y - c.y) * (x - c.x) + (c.x - b.x) * (y - c.y)) / d, v = ((c.y - a.y) * (x - c.x) + (a.x - c.x) * (y - c.y)) / d, w = 1 - u - v;
      if (u < -1e-3 || v < -1e-3 || w < -1e-3) continue;
      const [A, Bv, C] = [mesh.verts[f.v[0]], mesh.verts[f.v[i]], mesh.verts[f.v[i + 1]]];
      return [0, 1, 2].map(k => A[k] * u + Bv[k] * v + C[k] * w);
    }
    return mesh.verts[f.v[0]].slice();
  }
  /** The parts the brush may paint: the highlighted ones (click them in the list,
   * or Alt+click them while painting), else every shown part. */
  const paintMask = () => S.parts.size ? S.parts : null;
  /** The shown faces the weight brush can paint, for a stroke. A part the highlight leaves out is never painted, so it
   * neither stops the brush nor hides the points under it: with the arm highlighted, a cuff or an armour plate over it
   * no longer keeps Seen only from painting the arm beneath (as in Blender, where other objects never hide the one
   * being painted). */
  function paintablePolys(stroke) {
    const mask = paintMask();
    return stroke.polys ??= mask ? S.polys.filter(poly => mask.has(poly.item.partId)) : S.polys;
  }
  /** One dab of the brush at a screen point: a sphere around the surface point, as
   * Blender's brush. Mirror painting dabs the same spot on the other side too, with
   * the other side's bone (for models whose two sides are separate points). */
  function paintDab(stroke, x, y, invert, pressure = 1) {
    const B = brush(), hit = surfaceAt(x, y, null, paintablePolys(stroke)); if (!hit) return false;
    // A pen's pressure: Strength (Pen strength, on) and the brush's size (Pen size, off), as Blender's pressure buttons.
    const press = B.penStrength === false ? 1 : pressure, radius = B.radius * (B.penSize ? Math.max(.05, pressure) : 1);
    // Draw paints Amount with its blend; Ctrl paints the opposite (invertedBrush: Add's 1 becomes Remove's 0).
    const reach = radius * frame.unitsPerPixel(hit), bone = paintBones(), draws = {blend: B.blend ?? 'mix', value: B.value};
    // Smear drags along the brush's way since the last dab (none on the first: it waits for the brush to move).
    const dir = stroke.lastHit ? M.sub(hit, stroke.lastHit) : null; stroke.lastHit = hit;
    const mode = {mode: B.mode, ...(B.mode === 'draw' && invert ? invertedBrush(draws) : draws), dir};
    // Blur and Smear read the weights as this dab found them (both dabs of Mirror painting).
    for (const state of stroke.parts.values()) startDab(state);
    let changed = dabAt(stroke, hit, reach, bone, mode, false, {x, y, radius, press});
    const other = mirrorBone(model, bone);
    if (B.mirror && (other !== bone || Math.abs(hit[0]) > reach)) changed = dabAt(stroke, [-hit[0], hit[1], hit[2]], reach, other, {...mode, dir: dir && [-dir[0], dir[1], dir[2]]}, true, null, press) || changed;
    if (changed) for (const id of stroke.touched) for (const key of [...S.cache.keys()]) if (typeof key === "string" && key.startsWith(`w${id}:`)) S.cache.delete(key);
    return changed;
  }
  /** How much of a dab reaches a point at `t` (0 at the middle, 1 at the edge): Blender's falloffs. */
  const FALLOFF = {smooth: t => (1 - t * t) ** 2, sharp: t => (1 - t) ** 2, constant: () => 1};
  /** Where a part's point is drawn: posed by its weights in Pose mode (as the stroke found them), else `at`, its rest
   * place. `k` 1 is a Mirror part's other half, moved by the other side's bones. */
  function shownPoint(stroke, q, v, k, at) {
    const frames = poseNow(); if (!frames) return at;
    stroke.restSkin ??= new Map();
    let skin = stroke.restSkin.get(q.id);
    if (!skin) { skin = partWeights(model, M.transformMesh(q.mesh, M.objectMatrix(q)), q, {cage: true}); stroke.restSkin.set(q.id, skin); }
    const bones = skin.bones.slice(v * 4, v * 4 + 4).map(b => b && k === 1 ? mirrorBone(model, b) : b);
    return posedPoint(frames, {bones, weights: skin.weights.slice(v * 4, v * 4 + 4)}, 0, at, skinningMethod(model));
  }
  /** Whether the view shows a point drawn at `at` (nothing of the model in front of it), kept for the stroke. */
  function seenInView(stroke, key, at, part) {
    stroke.seen ??= new Map();
    if (stroke.seen.has(key)) return stroke.seen.get(key);
    const q = frame.project(at), hit = q.ok ? surfaceAt(q.x, q.y, null, paintablePolys(stroke), {shown: true}) : null;
    let seen = Boolean(q.ok);
    if (hit) {
      // A little slack: a smoothed part's own points lie off its shown surface.
      const depth = r => (S.camera.ortho ? -r.z : r.w), box = M.bounds(part.mesh.verts), size = Math.hypot(...M.sub(box.max, box.min)) || 1;
      seen = depth(q) - depth(frame.project(hit)) <= Math.max(.01, size * .04);
    }
    stroke.seen.set(key, seen); return seen;
  }
  /** One dab. With Seen only (the default), the brush is the circle on screen and paints only the points
   * the view shows there, so it doesn't reach round to the back or into a piece behind; otherwise it is a
   * ball as wide as the circle, around the surface point under it. */
  function dabAt(stroke, hit, reach, bone, mode, mirrorDab, at2d = null, pressed = at2d?.press ?? 1) {
    // mode: {mode, blend, value} (paintPoint's; average and smear are worked out below), and Smear's direction (dir).
    const B = brush(), mask = paintMask(), picked = pointMask(), falloff = FALLOFF[B.falloff] ?? FALLOFF.smooth, flat = B.seen !== false && at2d && !mirrorDab, radius = at2d?.radius ?? B.radius;
    // The mirrored dab of Mirror painting paints the mirror images of the picked points.
    const only = picked && mirrorDab ? (stroke.mirrorPicked ??= mirroredKeys(picked)) : picked;
    // First every point the dab reaches, with its strength there; then they are painted.
    const hits = [];
    for (const q of model.parts) {
      if (q.visible === false || !q.mesh.faces.length || (mask && !mask.has(q.id))) continue;
      if (only && ![...only].some(k => k.startsWith(`${q.id}:`))) continue;
      // A Mirror part already paints both halves from one dab.
      if (mirrorDab && q.mirror) continue;
      const to = M.objectTransform(q);
      let state = stroke.parts.get(q.id);
      for (let v = 0; v < q.mesh.verts.length; v++) {
        const p = to(q.mesh.verts[v]);
        // A Mirror part's other half is painted through its source point, with the other side's bone.
        const spots = q.mirror && Math.abs(p[0]) > 1e-4 ? [[p, bone], [[-p[0], p[1], p[2]], mirrorBone(model, bone)]] : [[p, bone]];
        for (const [k, [at, which]] of spots.entries()) {
          if (only && !only.has(`${q.id}:${v}:${k}`)) continue;
          let t0;
          if (flat) {
            // The circle on screen takes the points where they are drawn: posed, in Pose mode.
            const drawn = shownPoint(stroke, q, v, k, at), s2 = frame.project(drawn); if (!s2.ok) continue;
            t0 = Math.hypot(s2.x - at2d.x, s2.y - at2d.y) / radius; if (t0 > 1) continue;
            if (!seenInView(stroke, `${q.id}:${v}:${k}`, drawn, q)) continue;
          } else { t0 = Math.hypot(at[0] - hit[0], at[1] - hit[1], at[2] - hit[2]) / reach; if (t0 > 1) continue; }
          // Front Faces Only: the point's surface must face the viewer.
          if (B.front && !facesViewer(normalAt(stroke, q, v, k === 1), frame.toEye(at))) continue;
          if (!state) { state = startStroke(model, q, bone, {accumulate: Boolean(B.accumulate)}); startDab(state); stroke.parts.set(q.id, state); }
          // Strength as set (Blender's: no hidden factor), by the falloff and a pen's pressure.
          hits.push({q, state, v, k, at, which, to, alpha: B.strength * falloff(t0) * pressed});
        }
      }
    }
    // Average: Draw (Mix) with the mean weight under the brush, as the dab found it.
    const average = mode.mode === 'average' ? dabAverage(hits.map(s => [s.state, s.v, s.which])) : null;
    if (mode.mode === 'average' && average === null) return false;
    let changed = false;
    for (const {q, state, v, k, at, which, to, alpha} of hits) {
      let done;
      if (mode.mode === 'average') done = paintPoint(state, v, 'draw', alpha, {bone: which, value: average, blend: 'mix'});
      else if (mode.mode === 'smear') {
        // The neighbour behind the point along the stroke (as the view shows them; a Mirror half's mirrored).
        const place = u => { const p = to(q.mesh.verts[u]); return k === 1 ? [-p[0], p[1], p[2]] : p; };
        const from = smearSource(at, pointsAround(state, v).map(u => [u, place(u)]), mode.dir, frame.toEye(at));
        done = from !== null && paintPoint(state, v, 'smear', alpha, {bone: which, from});
      } else done = paintPoint(state, v, mode.mode, alpha, {bone: which, value: mode.value, blend: mode.blend});
      if (done) { changed = true; stroke.touched.add(q.id); }
    }
    return changed;
  }
  /** A point's surface normal in the scene (its mirror image's, for a Mirror part's other half), kept for the stroke. */
  function normalAt(stroke, q, v, mirrored) {
    stroke.normals ??= new Map();
    if (!stroke.normals.has(q.id)) { const to = M.objectTransform(q); stroke.normals.set(q.id, M.vertexNormals({verts: q.mesh.verts.map(to), faces: q.mesh.faces})); }
    const n = stroke.normals.get(q.id)[v];
    return n && mirrored ? [-n[0], n[1], n[2]] : n;
  }
  /** Dabs a quarter of the brush apart along the pointer's path (paint-stroke.mjs: by distance only, so
   * a stroke paints the same however fast it is drawn or how often the pointer reports). */
  function paintTo(stroke, sample, invert) {
    for (const dab of spacedDabs(stroke, sample, Math.max(2, brush().radius / 4))) paintDab(stroke, dab.x, dab.y, invert, dab.pressure);
    draw();
  }
  /** Every point the brush could reach, as [part, point, where, bone] (a Mirror part's
   * other half is its source point with the other side's bone), with the stroke state per part. */
  function paintSpots(bone, {mirror = brush().mirror} = {}) {
    const mask = paintMask(), out = [], other = mirrorBone(model, bone);
    for (const q of model.parts) {
      if (q.visible === false || !q.mesh.faces.length || (mask && !mask.has(q.id))) continue;
      const to = M.objectTransform(q);
      q.mesh.verts.forEach((v, i) => {
        const at = to(v), flip = [-at[0], at[1], at[2]];
        out.push([q, i, at, bone]);
        if (q.mirror && Math.abs(at[0]) > 1e-4) out.push([q, i, flip, other, false, true]);
        // Mirror painting on a model whose sides are separate points: each point also takes, for the
        // other side's bone, what its mirror image gets.
        else if (mirror && !q.mirror && other !== bone) out.push([q, i, flip, other, true]);
      });
    }
    return out;
  }
  /** Set weights exactly (Gradient, Fill, the Weights tools): `amountAt(spot, now)` gives each spot's value from
   * its weight now (for the spot's bone, out of the whole point), or null to leave it. */
  function setWeights(spots, amountAt) {
    const before = snapshot(), states = new Map(), touched = new Set(), bone = paintBones();
    const only = pointMask();
    for (const spot of spots) {
      if (only && !spot[4] && !only.has(spotKey(spot))) continue;
      const [q, v, , which] = spot;
      let state = states.get(q.id);
      if (!state) { state = startStroke(model, q, bone); states.set(q.id, state); }
      const value = amountAt(spot, weightAt(state, v, which)); if (value === null) continue;
      if (paintPoint(state, v, 'set', 1, {bone: which, value})) touched.add(q.id);
    }
    if (!touched.size) return 0;
    for (const id of touched) for (const key of [...S.cache.keys()]) if (typeof key === "string" && key.startsWith(`w${id}:`)) S.cache.delete(key);
    S.lastOp = null; S.undo.push(before); if (S.undo.length > 120) S.undo.shift(); S.redo = []; touch();
    return [...states.values()].reduce((n, st) => n + st.touched.size, 0);
  }
  /** A spot's key: part, point, and 1 for a Mirror part's mirrored half. */
  const spotKey = sp => `${sp[0].id}:${sp[1]}:${sp[5] ? 1 : 0}`;
  /** Paint only selected points (Blender's vertex selection masking): the picked spots, or null
   * when the option is off or nothing is picked yet (then the brush paints everywhere). */
  function pointMask() { return brush().points && S.paintPoints?.size ? S.paintPoints : null; }
  /** A test for the chosen spots and, with Mirror painting, their mirror images (found by position)
   * for the other side's bone. Mirror painting's own extra spots are never chosen themselves. */
  function withMirror(spots, chosen) {
    const bone = paintBones(), other = mirrorBone(model, bone);
    if (!brush().mirror || other === bone) return chosen;
    const picked = spots.filter(chosen), keys = new Set();
    for (const sp of picked) {
      const f = [-sp[2][0], sp[2][1], sp[2][2]], size = M.bounds(sp[0].mesh.verts), eps = Math.max(1e-4, 1e-3 * Math.hypot(...M.sub(size.max, size.min)));
      for (const o of spots) if (!o[4] && o[3] !== sp[3] && Math.hypot(f[0] - o[2][0], f[1] - o[2][1], f[2] - o[2][2]) <= eps) keys.add(`${spotKey(o)}:${o[3]}`);
    }
    return sp => chosen(sp) || (!sp[4] && keys.has(`${spotKey(sp)}:${sp[3]}`));
  }
  /** The keys of the points lying where the given points' mirror images are. */
  function mirroredKeys(keys) {
    const spots = paintSpots(paintBones(), {mirror: false}), out = new Set();
    for (const sp of spots.filter(o => keys.has(spotKey(o)))) {
      const f = [-sp[2][0], sp[2][1], sp[2][2]], size = M.bounds(sp[0].mesh.verts), eps = Math.max(1e-4, 1e-3 * Math.hypot(...M.sub(size.max, size.min)));
      for (const o of spots) if (Math.hypot(f[0] - o[2][0], f[1] - o[2][1], f[2] - o[2][2]) <= eps) out.add(spotKey(o));
    }
    return out;
  }
  /** The point (spot) nearest a click: within 12 pixels on screen, the one nearest the surface under the
   * pointer (so a point behind the model isn't picked), else the nearest on screen. */
  function pointNear(p) {
    const spots = paintSpots(paintBones(), {mirror: false}), hit = surfaceAt(p.x, p.y);
    let best = null, score = Infinity;
    for (const sp of spots) {
      const q = frame.project(sp[2]); if (!q.ok) continue;
      const px = Math.hypot(q.x - p.x, q.y - p.y); if (px > 12) continue;
      const d = hit ? Math.hypot(sp[2][0] - hit[0], sp[2][1] - hit[1], sp[2][2] - hit[2]) : q.d;
      if (d < score) { score = d; best = sp; }
    }
    return best;
  }
  function pickPaintPoint(p, extend) {
    const sp = pointNear(p); S.paintPoints ??= new Set();
    if (!extend) S.paintPoints = new Set();
    if (sp) { const k = spotKey(sp); if (extend && S.paintPoints.has(k)) S.paintPoints.delete(k); else S.paintPoints.add(k); }
    renderProps(); setStatus(); draw();
  }
  /** Box select: the points inside the box that the view shows (not hidden behind the model). */
  function boxPaintPoints(a, b, {add, remove}) {
    const lo = {x: Math.min(a.x, b.x), y: Math.min(a.y, b.y)}, hi = {x: Math.max(a.x, b.x), y: Math.max(a.y, b.y)};
    const depthOf = q => (S.camera.ortho ? -q.z : q.w), inside = [];
    for (const sp of paintSpots(paintBones(), {mirror: false})) {
      const q = frame.project(sp[2]); if (!q.ok || q.x < lo.x || q.x > hi.x || q.y < lo.y || q.y > hi.y) continue;
      // Seen: nothing of the model in front of it there (a little slack for smoothed parts, whose points lie off the surface).
      const hit = surfaceAt(q.x, q.y);
      if (hit) { const h = frame.project(hit), size = Math.hypot(...M.sub(M.bounds(sp[0].mesh.verts).max, M.bounds(sp[0].mesh.verts).min)) || 1; if (depthOf(q) - depthOf(h) > Math.max(.02, size * .08) * (S.camera.ortho ? 1 : 1)) continue; }
      inside.push(spotKey(sp));
    }
    S.paintPoints ??= new Set();
    if (!add && !remove) S.paintPoints = new Set();
    for (const k of inside) if (remove) S.paintPoints.delete(k); else S.paintPoints.add(k);
    renderProps(); setStatus(); draw();
  }
  function selectAllPaintPoints(all) {
    S.paintPoints = all ? new Set(paintSpots(paintBones(), {mirror: false}).map(spotKey)) : new Set();
    renderProps(); setStatus(); draw();
  }
  /** The points of the point mask: picked ones orange, the rest small and dark. */
  function drawPaintPoints(ctx) {
    if (!brush().points) return;
    const picked = S.paintPoints ?? new Set();
    ctx.save();
    for (const sp of paintSpots(paintBones(), {mirror: false})) {
      const q = frame.project(sp[2]); if (!q.ok) continue;
      const on = picked.has(spotKey(sp));
      ctx.fillStyle = on ? '#ff8a00' : 'rgba(20,20,20,.8)'; ctx.beginPath(); ctx.arc(q.x, q.y, on ? 4 : 2.2, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }
  /** The spots of the piece under a screen point (its connected points: an arm, a boot), and with
   * Mirror painting its mirror image on the other side for the other side's bone, as a test; null
   * when nothing is there. Highlighted parts, when there are any, are the piece instead. */
  function pieceAt(spots, pointer) {
    if (paintMask()) return sp => !sp[4];
    // The part whose shown surface is under the pointer: a smoothed sleeve's own points lie off its
    // surface, nearer a forearm inside it than the sleeve itself.
    const on = {}, hit = pointer ? surfaceAt(pointer.x, pointer.y, on) : null; if (!hit) return null;
    const near = spots.filter(sp => !sp[4] && sp[0].id === on.id).reduce((best, sp) => { const d = Math.hypot(sp[2][0] - hit[0], sp[2][1] - hit[1], sp[2][2] - hit[2]); return d < best[1] ? [sp, d] : best; }, [null, Infinity])[0];
    if (!near) return null;
    const [q, v, , which] = near, piece = M.linkedVerts(q.mesh, new Set([v]));
    return withMirror(spots, sp => !sp[4] && sp[0] === q && piece.has(sp[1]) && sp[3] === which);
  }
  /** Where Gradient and Fill work, as a test for spots: the picked points (Paint only selected points) with their
   * mirror images; else with This piece only (on, as they always worked) the piece under `pointer` or the
   * highlighted parts (null: nothing there); else the whole model, or the highlighted parts (Blender's object). */
  function weightScope(spots, pointer) {
    if (pointMask()) return withMirror(spots, sp => !sp[4] && pointMask().has(spotKey(sp)));
    if (brush().pieceOnly !== false) return pieceAt(spots, pointer);
    return () => true;
  }
  /** Gradient (Blender's Weight Gradient, Linear or Radial): each point's own weight mixed towards Amount by the
   * brush's falloff of where it lies, all Amount at the start (and behind a linear one), its own weight at the
   * end and past it. On weightScope's points (the piece the line starts on, or else ends on). */
  function applyGradient(a, b) {
    const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy, B = brush(), type = B.gradient ?? 'linear', falloff = FALLOFF[B.falloff] ?? FALLOFF.smooth;
    if (len2 < 16) return;
    const spots = paintSpots(paintBones()), inside = weightScope(spots, a) ?? weightScope(spots, b);
    if (!inside) { toast(t("modeler.weightGradientWhere")); return; }
    // Mirror painting: the mirror image's points follow the mirrored line.
    // Each point where it is drawn (posed, in Pose mode; Mirror painting's images where the line is mirrored).
    const shown = {}, n = setWeights(spots, (sp, now) => inside(sp) ? gradientWeight(now, gradientFactor(type, frame.project(sp[4] ? sp[2] : shownPoint(shown, sp[0], sp[1], sp[5] ? 1 : 0, sp[2])), a, b), B.value, {falloff}) : null);
    toast(t("modeler.weightGradientDone", {count: n}));
  }
  /** Fill (Blender's Set Weight, Ctrl+X): Amount on weightScope's points (with This piece only, the piece under
   * the pointer and its mirror image on the other side). */
  function fillWeights(pointer) {
    const spots = paintSpots(paintBones()), inside = weightScope(spots, pointer);
    if (!inside) { toast(t("modeler.weightFillWhere")); return; }
    toast(t("modeler.weightFilled", {count: setWeights(spots, sp => (inside(sp) ? brush().value : null))}));
  }
  /** Sample (Blender's Sample Weight, Shift+X): Amount becomes the bone's weight at the point under the pointer. */
  function sampleWeight(pointer) {
    const on = {}, hit = pointer ? surfaceAt(pointer.x, pointer.y, on) : null; if (!hit) return;
    const bone = paintBones(), near = paintSpots(bone, {mirror: false}).filter(sp => sp[0].id === on.id).reduce((best, sp) => { const d = Math.hypot(sp[2][0] - hit[0], sp[2][1] - hit[1], sp[2][2] - hit[2]); return d < best[1] ? [sp, d] : best; }, [null, Infinity])[0];
    if (!near) return;
    const [q, v, , which] = near, state = startStroke(model, q, bone);
    brush().value = Math.round(Math.min(1, groupWeightIn(state.skin[v], which, !autoNormalizeOn(model))) * 100) / 100;
    toast(t("modeler.weightSampled", {value: brush().value.toFixed(2)})); renderProps();
  }
  /** F / Shift+F: size or strength follows the pointer's distance from the circle's middle; a click or
   * Enter keeps it, Esc or a right-click puts it back (as in Blender). */
  /** The brush F and Shift+F size: Paint mode's, else the weight brush. */
  const activeBrush = () => (texPaint.active() ? texPaint.brush() : brush());
  function startBrushResize(kind) {
    const B = activeBrush(), at = S.pointer ?? {x: canvas.clientWidth / 2, y: canvas.clientHeight / 2};
    S.brushResize = {kind, at, was: kind === 'radius' ? B.radius : B.strength};
    setStatus(); draw();
  }
  function moveBrushResize(p) {
    const R = S.brushResize, B = activeBrush(), d = Math.hypot(p.x - R.at.x, p.y - R.at.y);
    if (R.kind === 'radius') B.radius = Math.round(Math.max(2, Math.min(400, d)));
    else B.strength = Math.round(Math.max(.02, Math.min(1, d / 200)) * 50) / 50;
    draw();
  }
  function endBrushResize(keep) {
    const R = S.brushResize; if (!R) return;
    if (!keep) activeBrush()[R.kind === 'radius' ? 'radius' : 'strength'] = R.was;
    S.brushResize = null; renderProps(); setStatus(); draw();
  }
  function drawBrush(ctx) {
    drawPaintPoints(ctx);
    const R = S.brushResize;
    if (R) {
      const r = R.kind === 'radius' ? brush().radius : brush().strength * 200;
      ctx.save(); ctx.strokeStyle = 'rgba(255,255,255,.95)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(R.at.x, R.at.y, r, 0, Math.PI * 2); ctx.stroke();
      if (R.kind === 'strength') { ctx.fillStyle = 'rgba(255,255,255,.18)'; ctx.fill(); }
      ctx.restore(); return;
    }
    if (drag?.kind === 'pointbox' && drag.end) {
      const {start: a, end: b} = drag;
      ctx.save(); ctx.setLineDash([5, 4]); ctx.strokeStyle = 'rgba(255,255,255,.95)'; ctx.lineWidth = 1.5; ctx.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      ctx.fillStyle = 'rgba(255,138,0,.08)'; ctx.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y)); ctx.restore();
    }
    if (drag?.kind === 'gradient' && drag.end) {
      const {start: a, end: b} = drag;
      ctx.save(); ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(255,255,255,.95)'; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      // Radial: the circle where the fade ends.
      if (brush().gradient === 'radial') { ctx.setLineDash([5, 4]); ctx.beginPath(); ctx.arc(a.x, a.y, Math.hypot(b.x - a.x, b.y - a.y), 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]); }
      ctx.fillStyle = '#e53935'; ctx.beginPath(); ctx.arc(a.x, a.y, 5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#1e40ff'; ctx.beginPath(); ctx.arc(b.x, b.y, 5, 0, Math.PI * 2); ctx.fill(); ctx.restore();
      return;
    }
    if (!BRUSH_TOOLS.includes(brush().mode)) return;
    const p = S.pointer; if (!p) return;
    ctx.save(); ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.lineWidth = 1.5; ctx.setLineDash([]);
    ctx.beginPath(); ctx.arc(p.x, p.y, brush().radius, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = 'rgba(0,0,0,.5)'; ctx.beginPath(); ctx.arc(p.x, p.y, brush().radius + 1.5, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
  }

  function renderProps() {
    renderPaintTools();
    const blocks = [];
    const p = activePart();
    if (S.mode === 'object') {
      if (p && S.parts.size === 1) {
        blocks.push(section(t("modeler.part"), [
          // Just added: its shape's settings (vertices, size, cap fill) can still change.
          S.mode === 'object' && S.lastOp?.kind.startsWith('add-') ? lastOpPanel(p) : null,
          el('label', {class: 'modeler-field modeler-wide'}, [el('span', {text: t("modeler.name")}), el('input', {type: 'text', value: p.name, maxlength: '120', onchange: e => commit(() => { p.name = e.target.value.trim() || p.name; })})]),
          vector(t("modeler.position"), p.position, (k, v) => commit(() => { p.position[k] = v; S.cache.delete(p.id); })),
          vector(t("modeler.rotation"), p.rotation.map(deg), (k, v) => commit(() => { p.rotation[k] = rad(v); S.cache.delete(p.id); }), {step: 1}),
          vector(t("modeler.size"), p.scale, (k, v) => commit(() => { p.scale[k] = v || .001; S.cache.delete(p.id); })),
          el('label', {class: 'modeler-check'}, [el('input', {type: 'checkbox', checked: p.mirror, onchange: e => setMirror(p, e.target.checked)}), t("modeler.mirrorX")]),
          p.mirror ? el('label', {class: 'modeler-check', title: t("modeler.clippingHint")}, [el('input', {type: 'checkbox', checked: p.clip !== false, onchange: e => commit(() => { if (e.target.checked) delete p.clip; else p.clip = false; })}), t("modeler.clipping")]) : null,
          el('p', {class: 'modeler-hint', text: t("modeler.mirrorHint")}),
          el('label', {class: 'modeler-field modeler-wide'}, [el('span', {text: t("modeler.smooth")}), el('input', {type: 'range', min: '0', max: String(SMOOTH_MAX), step: '1', value: String(p.smooth),
            onchange: e => commit(() => { p.smooth = Number(e.target.value); S.cache.delete(p.id); })})]),
          field(t("modeler.solidify"), p.solidify ?? 0, v => commit(() => { const t0 = Math.max(-1, Math.min(1, v)); if (t0) p.solidify = t0; else delete p.solidify; S.cache.delete(p.id); }), {step: .005, title: t("modeler.solidifyHint")}),
          el('label', {class: 'modeler-field modeler-wide'}, [el('span', {text: t("modeler.followsBone")}), el('select', {onchange: e => commit(() => { const v = Number(e.target.value); if (v) p.bone = v; else delete p.bone; })},
            [el('option', {value: '0', text: t("modeler.automaticWeights")}), ...boneOrder(model).map(b => el('option', {value: String(b.id), text: b.name, selected: p.bone === b.id}))])]),
          el('p', {class: 'modeler-hint', text: t("modeler.followsBoneHint")}),
        ]));
        blocks.push(section(t("modeler.partLook"), partLook(p)));
        if (model.face && !model.face.layers && facePartOf() === p) blocks.push(section(t("modeler.face2d.title"), faceTools()));
      } else if (S.parts.size > 1) blocks.push(section(t("modeler.parts"), [el('p', {class: 'modeler-hint', text: t("modeler.partsSelected", {count: S.parts.size})}),
        actions([[t("modeler.joinParts"), () => joinParts(), t("modeler.joinPartsHint")]])]));
      else blocks.push(section(t("modeler.start"), [el('p', {class: 'modeler-hint', text: model.parts.length ? t("modeler.clickAPart") : t("modeler.startHint")}),
        actions([[t("modeler.baseCharacter"), addBaseCharacter, t("modeler.baseCharacterHint")], [t("modeler.cube"), () => addPrimitive('cube')], [t("modeler.sphere"), () => addPrimitive('sphere')]]),
        el('p', {class: 'modeler-hint', text: t("modeler.examplesHint")}),
        actions(EXAMPLES.map(([id, label, hint]) => [t(label), () => openExample(id), t(hint)]))]));
    } else if (S.mode === 'edit' && p) {
      const mesh = p.mesh, faces = M.facesFromVerts(mesh, S.verts);
      blocks.push(section(t("modeler.editing", {name: p.name}), [
        el('p', {class: 'modeler-hint', text: t("modeler.selectionCount", {verts: S.verts.size, faces: faces.size})}),
        // Mirror mode (Blender's Mirror modifier) where it's needed: while editing.
        el('label', {class: 'modeler-check modeler-mirror-toggle', title: t("modeler.mirrorHint")}, [el('input', {type: 'checkbox', checked: p.mirror, onchange: e => setMirror(p, e.target.checked)}), t("modeler.mirrorX")]),
        p.mirror ? el('label', {class: 'modeler-check', title: t("modeler.clippingHint")}, [el('input', {type: 'checkbox', checked: p.clip !== false, onchange: e => commit(() => { if (e.target.checked) delete p.clip; else p.clip = false; })}), t("modeler.clipping")]) : null,
        p.mirror ? actions([[t("modeler.joinToMiddle"), joinToMiddle, t("modeler.joinToMiddleHint")], [t("modeler.applyMirror"), () => applyMirror(p), t("modeler.applyMirrorHint")]]) : null,
        actions([[t("modeler.extrude"), extrude, 'E'], [t("modeler.inset"), startInset, 'I'], [t("modeler.bevel"), () => startBevel(S.selectMode === 'vert' && !M.edgesFromVerts(activePart().mesh, S.verts).length), 'Ctrl+B'], [t("modeler.loopCut"), startLoopCut, 'Ctrl+R'], [t("modeler.knife"), startKnife, 'K'],
          [t("modeler.subdivide"), subdivide, t("modeler.subdivideHint")], [t("modeler.merge") + ' ▾', e => merge(e?.currentTarget), 'M'], [t("modeler.fill"), fill, 'F'], [t("modeler.gridFill"), gridFillSelected, t("modeler.gridFillHint")], [t("modeler.fillHoles"), fillHolesSelected, t("modeler.fillHolesHint")],
          [t("modeler.smoothVerts"), smoothSelected, t("modeler.smoothVertsHint")], [t("modeler.triangulate"), triangulateSelected, 'Ctrl+T'], [t("modeler.trisToQuads"), trisToQuadsSelected, 'Alt+J'],
          [t("modeler.poke"), pokeSelected, t("modeler.pokeHint")], [t("modeler.shrinkwrap"), shrinkwrapSelected, t("modeler.shrinkwrapHint")],
          [t("modeler.deleteSelected"), deleteSelection, 'X'], [t("modeler.dissolve"), dissolve, 'Ctrl+X'], [t("modeler.duplicateSelected"), duplicateSelected, 'Shift+D'], [t("modeler.separate"), separate, 'P'], [t("modeler.rip"), ripSelected, 'V'],
          [t("modeler.shear"), startShear, t("modeler.shearHint")], [t("modeler.bridge"), bridgeSelected, t("modeler.bridgeHint")]]),
        lastOpPanel(p),
        p.mesh.vdata?.hide ? el('p', {class: 'modeler-hint', text: t("modeler.hidden", {count: Object.keys(p.mesh.vdata.hide).length})}) : null,
        el('p', {class: 'modeler-hint', text: t("modeler.traceHint")}),
        el('label', {class: 'modeler-check', title: t("modeler.softHint")}, [el('input', {type: 'checkbox', checked: S.soft, onchange: e => { S.soft = e.target.checked; renderProps(); }}), t("modeler.softSelect")]),
        S.soft ? field(t("modeler.softRadius"), S.softRadius, v => { S.softRadius = Math.max(.01, Math.min(10, v)); }, {step: .05, min: .01}) : null,
        S.soft ? el('label', {class: 'modeler-check', title: t("modeler.softConnectedHint")}, [el('input', {type: 'checkbox', checked: Boolean(S.softConnected), onchange: e => { S.softConnected = e.target.checked; }}), t("modeler.softConnected")]) : null,
        S.soft ? el('label', {class: 'modeler-field modeler-wide', title: t("modeler.softFalloffHint")}, [el('span', {text: t("modeler.softFalloff")}), el('select', {onchange: e => { S.softFalloff = e.target.value; }},
          Object.keys(M.SOFT_FALLOFFS).map(k => el('option', {value: k, text: t(`modeler.falloff.${k}`), selected: S.softFalloff === k})))]) : null,
        actions([[t("modeler.selectAll"), selectAll, 'A'], [t("modeler.selectLinked"), () => { S.verts = M.linkedVerts(mesh, S.verts); refresh(); }, 'Ctrl+L'],
          [t("modeler.grow"), () => { S.verts = M.growSelection(mesh, S.verts); refresh(); }, 'Ctrl++'],
          [t("modeler.flipNormals"), () => commit(() => { M.flipFaces(mesh, faces); S.cache.delete(p.id); })],
          [t("modeler.fixNormals"), () => commit(() => { M.recalculateNormals(mesh); S.cache.delete(p.id); }), 'Shift+N'],
          [t("modeler.symmetrize"), () => symmetrizePart(p), t("modeler.symmetrizeHint")],
          [t("modeler.mergeByDistance"), () => mergeAt('distance')]]),
        el('p', {class: 'modeler-hint', text: t("modeler.editHint")})]));
      blocks.push(section(t("modeler.toonPoints"), toonPointTools(p)));
    } else if (S.mode === 'bones') {
      const bone = model.bones.find(b => S.bones.has(b.id) && S.bones.size === 1);
      // Adding bones lives in Layers (+, or right-click Skeleton); with none yet, the two ways to start are here too.
      blocks.push(section(t("modeler.skeleton"), [
        el('p', {class: 'modeler-hint', text: model.bones.length ? t("modeler.boneCount", {count: model.bones.length}) : t("modeler.noBonesHint")}),
        model.bones.length ? null : actions([[t("modeler.humanoidSkeleton"), addHumanoid, t("modeler.humanoidSkeletonHint")], [t("modeler.addBone"), addSingleBone]]),
        model.bones.length ? el('label', {class: 'modeler-check'}, [el('input', {type: 'checkbox', checked: S.weights, onchange: e => { S.weights = e.target.checked; refresh(); }}), t("modeler.showWeights")]) : null,
        // Blender's Overlays > Zero Weights (Active): points with no weight in the bone's group show black.
        model.bones.length ? el('label', {class: 'modeler-check', title: t("modeler.zeroWeightsHint")}, [el('input', {type: 'checkbox', 'data-zero-weights': '', checked: Boolean(S.zeroWeights), onchange: e => { S.zeroWeights = e.target.checked; refresh(); }}), t("modeler.zeroWeights")]) : null,
        // Preserve Volume (Blender's Armature modifier option): how joints bend in the Pose preview, on the stage and in Blender.
        model.bones.length ? el('label', {class: 'modeler-check', title: t("modeler.preserveVolumeHint")}, [el('input', {type: 'checkbox', 'data-preserve-volume': '', checked: model.preserveVolume !== false,
          onchange: e => commit(() => { if (e.target.checked) delete model.preserveVolume; else model.preserveVolume = false; })}), t("modeler.preserveVolume")]) : null,
        // Pose mode: turn bones to see the model bend, without changing the skeleton.
        model.bones.length ? el('p', {class: 'modeler-hint', text: t("modeler.poseHint")}) : null,
        model.bones.length ? actions([[S.posing ? t("modeler.poseStop") : t("modeler.poseStart"), () => setPosing(!S.posing), t("modeler.poseHint")],
          ...(S.posing && isPosed(S.pose) ? [[t("modeler.poseReset"), resetPose]] : [])]) : null,
        el('p', {class: 'modeler-hint', text: S.posing ? t("modeler.poseStatus") : t("modeler.bonesHint")})]));
      blocks.push(section(t("modeler.vertexGroups"), vertexGroupsPanel()));
      const merged = bone && isMerged(bone);
      if (bone) blocks.push(section(t("modeler.bone"), [
        el('p', {class: 'modeler-hint modeler-state-line'}, [badgeOf(t(`modeler.layer.${boneState(bone)}`), boneState(bone)), ' ', t(`modeler.layer.${boneState(bone)}Hint`)]),
        el('label', {class: 'modeler-field modeler-wide'}, [el('span', {text: t("modeler.name")}), el('input', {type: 'text', value: bone.name, maxlength: '80', onchange: e => commit(() => { bone.name = e.target.value.trim() || bone.name; })})]),
        el('label', {class: 'modeler-field modeler-wide'}, [el('span', {text: t("modeler.parent")}), el('select', {onchange: e => commit(() => { bone.parent = Number(e.target.value); })},
          [el('option', {value: '0', text: t("modeler.none")}), ...model.bones.filter(b => b.id !== bone.id).map(b => el('option', {value: String(b.id), text: b.name, selected: bone.parent === b.id}))])]),
        // Sway (spring bones): on the stage the bone swings behind what carries it and settles, like a cape or hair.
        bone.face ? null : el('label', {class: 'modeler-field modeler-wide', title: t("modeler.swayHint")}, [el('span', {text: t("modeler.sway")}), el('select', {'data-bone-sway': '', onchange: e => commit(() => { setSway(bone, e.target.value); })},
          ['', ...SWAYS].map(s => el('option', {value: s, text: t(s ? `modeler.sway.${s}` : "modeler.sway.off"), selected: (swayOf(bone) ?? '') === s})))]),
        // A swaying bone stays out of the body (styk-eval hair.rs) unless this is turned off.
        bone.face || !swayOf(bone) ? null : el('label', {class: 'modeler-check', title: t("modeler.swayCollideHint")}, [el('input', {type: 'checkbox', 'data-bone-sway-collide': '', checked: swayCollides(bone),
          onchange: e => commit(() => { setSwayCollide(bone, e.target.checked); })}), el('span', {text: t("modeler.swayCollide")})]),
        ...bendyFields([bone]),
        merged ? null : vector(t("modeler.head"), bone.head, (k, v) => commit(() => { bone.head[k] = v; })), merged ? null : vector(t("modeler.tail"), bone.tail, (k, v) => commit(() => { bone.tail[k] = v; })),
        merged ? null : actions([[t("modeler.boneToSelection"), boneToSelection, t("modeler.boneToSelectionHint")]]),
        // Its vertex group's lock (Blender's lock icon in Vertex Groups): painting can't change its weights.
        el('label', {class: 'modeler-check', title: t("modeler.lockWeightsHint")}, [el('input', {type: 'checkbox', 'data-lock-weights': '', checked: isGroupLocked(model, bone.id),
          onchange: e => { commit(() => { setGroupLock(model, bone.id, e.target.checked); S.cache.clear(); }); renderPaintTools(); }}), t("modeler.lockWeights")]),
        // How hard the bone pulls the skin: weaker, or only within a distance, so it stops tugging what is merely close to it.
        // Only a grouped bone takes the skin by itself, so only it has these.
        boneState(bone) === 'grouped' ? liveSlider(t("modeler.boneStrength"), pullOf(bone).strength, 0, STRENGTH_MAX, .05, {preview: v => setPull(bone, {strength: v}), title: t("modeler.boneStrengthHint")}) : null,
        boneState(bone) === 'grouped' ? liveSlider(t("modeler.boneRange"), pullOf(bone).range, 0, 1, .01, {format: v => v > 0 ? fmt(v) : t("modeler.noLimit"), preview: v => setPull(bone, {range: v}), title: t("modeler.boneRangeHint")}) : null,
        boneState(bone) === 'grouped' ? el('p', {class: 'modeler-hint', text: t("modeler.bonePullHint")}) : null,
        merged ? null : el('label', {class: 'modeler-check', title: t("modeler.faceBoneHint")}, [el('input', {type: 'checkbox', checked: Boolean(bone.face), onchange: e => commit(() => { setFace(bone, e.target.checked ? faceOf(bone) : null); S.cache.clear(); })}), t("modeler.faceBone")]),
        bone.face && !merged ? field(t("modeler.faceReach"), bone.reach, v => commit(() => { setFace(bone, {...faceOf(bone), reach: v}); S.cache.clear(); }), {step: .01, min: 0}) : null,
        bone.face && !merged ? el('label', {class: 'modeler-field modeler-wide', title: t("modeler.faceCutHint")}, [el('span', {text: t("modeler.faceCut")}), el('select', {onchange: e => commit(() => { setFace(bone, {...faceOf(bone), cut: e.target.value}); S.cache.clear(); })},
          ['', ...FACE_CUTS].map(c => el('option', {value: c, text: t(c ? `modeler.faceCut.${c}` : "modeler.faceCut.none"), selected: (bone.cut ?? '') === c})))]) : null,
        el('p', {class: 'modeler-hint', text: t("modeler.sideNamesHint")})]));
      const several = S.bones.size > 1 ? model.bones.filter(b => S.bones.has(b.id) && !b.face) : [];
      if (several.length > 1) blocks.push(section(t("modeler.bonesPicked", {count: several.length}), bendyFields(several)));
      const multi = !bone && brush().multi && S.bones.size > 1 ? model.bones.find(b => S.bones.has(b.id)) : null;
      const plain = !bone && !multi && activeGroup() !== null ? {id: S.group, name: nameOfGroup(S.group)} : null;
      if (bone || multi || plain) blocks.push(section(t("modeler.weightPaint"), weightPaintTools(bone ?? multi ?? plain)));
    }
    if (S.mode === 'paint') blocks.push(section(t("modeler.texPaint.title"), texPaint.panel()));
    // Blender tools, where the desktop app can run Blender's engine.
    if (desktop()?.runBlenderEngine && S.mode === 'object') blocks.push(section(t("modeler.blenderTools"), blenderTools(p)));
    if (desktop()?.runBlenderEngine && S.mode === 'edit' && p) blocks.push(section(t("modeler.blenderTools"), blenderEditTools(p)));
    if (S.mode === 'object') blocks.push(section(t("modeler.toonLook"), toonLook()));
    blocks.push(section(t("modeler.view"), [
      el('label', {class: 'modeler-check'}, [el('input', {type: 'checkbox', checked: S.toonPreview, onchange: e => { S.toonPreview = e.target.checked; refresh(); }}), t("modeler.toonPreview")]),
      // Blender's Material preview: only offered once the model has a texture.
      ...(model.textures?.length ? [el('label', {class: 'modeler-check', title: t("modeler.showTexturesHint")}, [el('input', {type: 'checkbox', checked: S.showTextures, onchange: e => { S.showTextures = e.target.checked; refresh(); }}), t("modeler.showTextures")])] : []),
      el('label', {class: 'modeler-check'}, [el('input', {type: 'checkbox', checked: S.wire, onchange: e => { S.wire = e.target.checked; refresh(); }}), t("modeler.wireframe")]),
      el('label', {class: 'modeler-check', title: t("modeler.xrayHint")}, [el('input', {type: 'checkbox', checked: S.xray, onchange: e => { S.xray = e.target.checked; refresh(); }}), t("modeler.xray")]),
      el('label', {class: 'modeler-check'}, [el('input', {type: 'checkbox', checked: S.showBones, onchange: e => { S.showBones = e.target.checked; refresh(); }}), t("modeler.showBones")]),
      el('label', {class: 'modeler-check'}, [el('input', {type: 'checkbox', checked: S.grid, onchange: e => { S.grid = e.target.checked; refresh(); }}), t("modeler.grid")])]));
    blocks.push(section(t("modeler.references"), [el('p', {class: 'modeler-hint', text: t("modeler.referencesHint")}),
      el('div', {class: 'modeler-actions'}, ['front', 'side'].map(view => button(model.references.some(r => r.view === view) ? t("modeler.ref.replaceView", {view: view === 'side' ? t("modeler.ref.side") : t("modeler.ref.front")}) : t("modeler.ref.loadView", {view: view === 'side' ? t("modeler.ref.side") : t("modeler.ref.front")}), () => loadReference(view))))]));
    // Rebuilt on every change: the panel stays scrolled where it was.
    const scrolled = right.scrollTop;
    props.replaceChildren(...blocks);
    right.scrollTop = scrolled;
  }

  // Messages show in the status line for a few seconds, then the current hint returns.
  let flash = null, flashTimer = 0;
  function toast(message) {
    flash = message; clearTimeout(flashTimer);
    flashTimer = setTimeout(() => { flash = null; setStatus(); }, 4500);
    setStatus();
  }
  function setStatus() {
    if (paintingNow() && !texPaint.active()) refreshMirrorNote();
    status.classList.toggle('modeler-status-flash', Boolean(flash));
    if (flash) { status.textContent = flash; return; }
    if (S.refModal) { const m = S.refModal; status.textContent = m.edgeOn ? t("modeler.ref.edgeOn") : t(m.kind === 'move' ? "modeler.ref.moveStatus" : "modeler.ref.scaleStatus") + (m.axis ? ` · ${t("modeler.lockedTo", {axis: m.axis})}` : ''); return; }
    const m = S.modal;
    const text = m?.tweak ? t(S.mode !== 'bones' ? "modeler.dragStatus" : m.stretch ? "modeler.stretchStatus" : m.kind === 'rotate' ? "modeler.bendStatus" : "modeler.dragStatus")
      : TRANSFORMS.includes(m?.kind) ? t(m.kind === 'shear' ? "modeler.shearStatus" : "modeler.transformStatus") + (m.axisName ? ` · ${t("modeler.lockedTo", {axis: m.axisName})}` : '') + (m.typed ? ` · ${t("modeler.typedValue", {value: m.typed})}` : '')
      : m?.kind === 'inset' ? t("modeler.insetStatus") : m?.kind === 'bevel' ? t("modeler.bevelStatus", {width: m.width.toFixed(3), segments: m.segments}) : m?.kind === 'knife' ? t("modeler.knifeStatus", {count: m.path.length}) : m?.kind === 'loopcut' ? t("modeler.loopCutStatus", {count: m.cuts}) : m?.kind === 'loopslide' ? t("modeler.loopSlideStatus") : m?.kind === 'slide' ? t("modeler.edgeSlideStatus")
      : S.mode === 'edit' ? t("modeler.editStatus") : S.mode === 'paint' ? t("modeler.texPaint.status") : S.mode === 'bones' && S.posing && !paintingNow() ? t("modeler.poseStatus") : paintingNow() ? t("modeler.paintStatus", {bone: model.bones.find(b => S.bones.has(b.id))?.name ?? ''}) : S.mode === 'bones' ? t("modeler.bonesStatus") : t("modeler.objectStatus");
    // Soft select: its radius, which the scroll wheel changes while moving.
    status.textContent = m?.target?.soft ? `${text} · ${t("modeler.softStatus", {radius: fmt(S.softRadius)})}` : text;
  }

  let frameRequest = 0;
  function refresh() {
    // Hidden points can't stay selected.
    const hide = S.mode === 'edit' ? activePart()?.mesh.vdata?.hide : null;
    if (hide && S.verts.size) for (const v of S.verts) if (hide[v]) S.verts.delete(v);
    texPaint.sync();
    renderHeader(); renderOutliner(); renderPalette(); renderProps(); setStatus(); syncUVBar(); draw();
  }
  /** Edit mode H / Shift+H / Alt+H, as Blender: hide the selection, hide everything
   * else, or show all again (selecting what comes back). Only shape is unaffected. */
  function hideSelected(others = false) {
    const p = editPart(); if (!p) return;
    const pick = others ? p.mesh.verts.map((_, i) => i).filter(i => !S.verts.has(i)) : [...S.verts];
    if (!pick.length) { toast(t("modeler.selectSomethingToHide")); return; }
    commit(() => { M.setVData(p.mesh, 'hide', pick, 1); S.verts = others ? S.verts : new Set(); S.cache.delete(p.id); });
  }
  function revealHidden() {
    const p = editPart(); const hide = p?.mesh.vdata?.hide; if (!hide) return;
    commit(() => { const back = Object.keys(hide).map(Number); M.setVData(p.mesh, 'hide', back, null); S.verts = new Set([...S.verts, ...back]); S.cache.delete(p.id); });
  }
  /** Shift+E (Edge Crease): selected edges keep Smooth from rounding them (1 sharp, 0 off). */
  function setCrease(value) {
    const p = editPart(); if (!p) return;
    const edges = M.edgesFromVerts(p.mesh, S.verts).filter(([a, b]) => p.mesh.faces.some(f => f.v.includes(a) && f.v.includes(b)));
    if (!edges.length) { toast(t("modeler.selectEdgesToCrease")); return; }
    commit(() => { M.setVData(p.mesh, 'crease', edges.map(([a, b]) => M.edgeKey(a, b)), value > 0 ? Math.min(1, value) : null); S.cache.delete(p.id); });
    if (!p.smooth) toast(t("modeler.creaseNeedsSmooth"));
  }
  function draw() {
    shownFrames = null;
    if (frameRequest) return;
    frameRequest = requestAnimationFrame(() => { frameRequest = 0; drawNow(); });
  }

  // ---------- drawing ----------
  let frame = null;
  function drawNow() {
    const box = stage.getBoundingClientRect(), dpr = window.devicePixelRatio || 1, w = Math.max(10, box.width), h = Math.max(10, box.height);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); canvas.style.width = `${w}px`; canvas.style.height = `${h}px`; }
    const ctx = canvas.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    frame = cameraFrame(S.camera, w, h);
    const items = [];
    const showWeights = S.mode === 'bones' && (S.weights || paintingNow()) && (S.bones.size === 1 || (brush().multi && S.bones.size > 1) || activeGroup() !== null) && (model.bones.length || activeGroup() !== null);
    // Multi-Paint shows the bones' sum (their average without Auto Normalize); Lock relative leaves out locked bones.
    const bone = showWeights ? paintBones() : 0, shownAs = {average: Array.isArray(bone) && !autoNormalizeOn(model), relative: S.lockRelative ? lockedGroups() : null};
    for (const p of model.parts) {
      if (p.visible === false || !p.mesh.faces.length || hiddenBySwap(model, p)) continue;
      const mesh = evaluated(p);
      let weights = null;
      if (showWeights) {
        const key = `w${p.id}:${bone}:${shownAs.average ? 'avg' : ''}:${shownAs.relative ? [...shownAs.relative].join(',') : ''}`;
        weights = S.cache.get(key);
        // The bone's group weight at every point, as Blender's Weight Paint shows it (weight-display.mjs).
        if (!weights) { weights = groupWeights(model, mesh, p, bone, shownAs); S.cache.set(key, weights); }
      }
      // Pose mode: the shape bent by its weights (the rest shape kept for the weight brush).
      const frames = poseNow(), shown = frames ? posedMesh(mesh, skinOf(p, mesh), frames, skinningMethod(model)) : mesh;
      items.push({mesh: shown, restMesh: mesh, palette: model.palette, partId: p.id, weights, zeroBlack: Boolean(weights && S.zeroWeights), flat: p.shadows === false, shiny: p.shine === true, casts: p.castShadows === true, ink: partInk(p, model.palette), muted: Boolean(weights && paintingNow() && S.parts.size && !S.parts.has(p.id))});
      // The outline shell (not pickable), in the toon preview.
      const hull = S.toonPreview && !weights ? hullOf(p) : null;
      if (hull) items.push({mesh: hull, palette: model.palette, partId: p.id, hull: true, flat: true, twoSided: false});
    }
    const look = toonSettings(model);
    const toon = S.toonPreview && !showWeights ? look : null;
    S.polys = paint(ctx, frame, items, {xray: S.xray, wire: S.wire, references: model.references.filter(r => !r.hidden), selectedReference: S.ref, refImages: S.refImages, showGrid: S.grid, toon, depth: S.depth, textures: S.showTextures || S.mode === 'paint' ? textureImages() : null, insides: insidesOf(model)}).filter(poly => !poly.item.hull);
    drawAllWires(ctx);
    if (S.mode === 'object') drawObjectOutline(ctx);
    if (S.mode === 'edit') { drawCage(ctx); drawLineEnds(ctx); }
    if (S.mode === 'bones') drawOrigin(ctx);
    if (S.mode === 'bones' || S.showBones) drawBones(ctx);
    if (paintingNow()) drawBrush(ctx);
    if (texPaint.active()) texPaint.overlay(ctx);
    if (S.modal?.kind === 'loopcut' && S.modal.ring) drawRing(ctx, S.modal.ring, S.modal.cuts);
    if (S.modal?.kind === 'knife') drawKnife(ctx);
    if (S.modal?.box) drawBox(ctx, S.modal.box);
    if (S.modal?.pivotScreen && [...TRANSFORMS, 'inset', 'bevel'].includes(S.modal.kind)) drawPivot(ctx, S.modal);
    if (S.modal?.target?.soft) drawSoftRadius(ctx, S.modal);
    drawAxes(ctx, w, h);
    drawSecond(items, toon);
    uvEditor.draw();
  }
  /** The second view: the same picture from another side, small, in the corner. */
  const SECOND = {side: ['right', 'modeler.secondSide'], front: ['front', 'modeler.secondFront'], back: ['back', 'modeler.secondBack'], top: ['top', 'modeler.secondTop'], left: ['left', 'modeler.secondLeft']};
  function drawSecond(items, toon) {
    secondBox.hidden = !S.second;
    if (!S.second) return;
    const box = secondBox.getBoundingClientRect(), dpr = window.devicePixelRatio || 1, w = Math.max(10, box.width), h = Math.max(10, box.height);
    if (secondCanvas.width !== Math.round(w * dpr) || secondCanvas.height !== Math.round(h * dpr)) { secondCanvas.width = Math.round(w * dpr); secondCanvas.height = Math.round(h * dpr); }
    const ctx = secondCanvas.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
    const [yaw, pitch] = VIEWS[SECOND[S.second][0]];
    // Looks at what the main view looks at, from as far, straight on.
    const camera = {...S.camera, yaw, pitch, ortho: true};
    const second = cameraFrame(camera, w, h);
    paint(ctx, second, items.map(item => ({...item, weights: item.weights, muted: false})), {references: [], refImages: new Map(), showGrid: true, toon, xray: false, wire: false, textures: S.showTextures ? textureImages() : null, insides: insidesOf(model)});
    // The active part's points in Edit mode, so you see where the ones you move sit in depth.
    const c = S.mode === 'edit' ? activePart() : null;
    if (c && !hiddenBySwap(model, c)) {
      const to = M.objectTransform(c); ctx.fillStyle = VIEW_COLORS.selected ?? '#ff9f1a';
      for (const v of S.verts) { const q = second.project(to(c.mesh.verts[v] ?? [0, 0, 0])); if (q.ok) { ctx.beginPath(); ctx.arc(q.x, q.y, 2.5, 0, Math.PI * 2); ctx.fill(); } }
    }
    ctx.fillStyle = 'rgba(128,128,128,.95)'; ctx.font = '11px system-ui, sans-serif'; ctx.fillText(t(SECOND[S.second][1]), 8, 15);
  }
  function secondViewMenu(anchor) {
    popover(anchor, [...Object.keys(SECOND).map(key => el('button', {type: 'button', class: 'modeler-menu-item', 'aria-pressed': String(S.second === key),
      onclick: () => { closePopover(); S.second = key; draw(); }}, t(SECOND[key][1]))),
      S.second ? el('button', {type: 'button', class: 'modeler-menu-item', onclick: () => { closePopover(); S.second = null; draw(); }}, t("modeler.secondOff")) : null].filter(Boolean));
  }
  // ---------- UV tools (docs/BLENDER-LITE.md, "UV tools") ----------
  // Unwrap (U) lays the chosen faces flat; the UV editor shows them over their texture.
  const uvPick = el('select', {class: 'modeler-uv-select', 'aria-label': t("modeler.uv.texture"), title: t("modeler.uv.textureHint"), onchange: e => useTexture(Number(e.target.value))});
  const uvFile = el('input', {type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true, onchange: e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) openTextureFile(file); }});
  const uvReplaceFile = el('input', {type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true, onchange: e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) replaceTextureFile(file); }});
  const uvEditor = createUVEditor({t, say: message => toast(message), source: uvSource,
    begin: () => { S.uvBefore = snapshot(); S.lastOp = null; },
    changed: () => { S.cache.delete(S.active); draw(); },
    end: keep => { if (keep && S.uvBefore) { S.undo.push(S.uvBefore); if (S.undo.length > 120) S.undo.shift(); S.redo = []; } S.uvBefore = null; touch(S.active); },
    header: [uvPick,
      el('button', {type: 'button', class: 'modeler-button modeler-quiet', title: t("modeler.uv.newHint"), onclick: () => newTexture()}, t("modeler.uv.new")),
      el('button', {type: 'button', class: 'modeler-button modeler-quiet', title: t("modeler.uv.openHint"), onclick: () => uvFile.click()}, t("modeler.uv.open")),
      el('button', {type: 'button', class: 'modeler-button modeler-quiet', title: t("modeler.uv.moreHint"), 'aria-label': t("modeler.uv.moreHint"), 'aria-haspopup': 'menu', onclick: e => textureMenu(e.currentTarget)}, t("modeler.uv.more")),
      el('button', {type: 'button', class: 'modeler-button modeler-quiet', title: t("modeler.uv.layoutHint"), 'aria-label': t("modeler.uv.layoutHint"), 'aria-haspopup': 'menu', onclick: e => layoutMenu(e.currentTarget)}, t("modeler.uv.layout")),
      el('button', {type: 'button', class: 'modeler-button modeler-quiet', title: t("modeler.uv.unwrapHint"), onclick: e => unwrapMenu(e.currentTarget)}, t("modeler.uv.unwrap")),
      onPaintTexture ? el('button', {type: 'button', class: 'modeler-button modeler-quiet', title: t("modeler.paint.hint"), onclick: () => paintTexture()}, t("modeler.paint.short")) : null,
      el('span', {class: 'modeler-spacer'}),
      el('button', {type: 'button', class: 'modeler-button modeler-quiet', title: t("modeler.close"), 'aria-label': t("modeler.close"), onclick: () => toggleUVEditor(false)}, '×'), uvFile, uvReplaceFile].filter(Boolean)});
  stage.append(uvEditor.root);
  /** Faces of a part the UV tools work on: the selected faces in Edit mode, else all of them. */
  /** The faces UV tools work on: in Edit mode the selected faces, else (points or edges picked)
   * every face they touch; otherwise the whole part. */
  function uvFacesOf(p, {unwrapped = true} = {}) {
    let picked = S.mode === 'edit' && p.id === S.active ? selectedFaces(p) : null;
    if (picked && !picked.size && S.verts.size) picked = new Set(p.mesh.faces.flatMap((f, i) => f.v.some(v => S.verts.has(v)) ? [i] : []));
    const list = picked?.size ? [...picked] : p.mesh.faces.map((_, i) => i);
    return new Set(unwrapped ? list.filter(fi => p.mesh.faces[fi].uv) : list);
  }
  /** The texture picked in the UV editor's list, for the part it was picked on (for faces not yet unwrapped). */
  const pickedTexture = p => (p && S.uvTexturePart === p.id ? S.uvTexture : undefined);
  const pickTexture = (id, p = activePart()) => { S.uvTexture = id || undefined; S.uvTexturePart = p?.id; };
  /** The texture the UV editor shows: the one the part's faces wear (picking one puts it on them), else the pick. */
  const shownTexture = p => { const faces = p ? uvFacesOf(p) : new Set(); return (faces.size ? p.mesh.faces[[...faces][0]].t : undefined) ?? pickedTexture(p) ?? model.textures?.[0]?.id; };
  /** Each texture's name in the list, with the parts that wear it ("Texture 12 · Feet"), so a part's texture is found. */
  function textureLabels() {
    const wearers = new Map();
    for (const p of model.parts) for (const id of new Set(p.mesh.faces.map(f => f.t).filter(id => id !== undefined))) (wearers.get(id) ?? wearers.set(id, []).get(id)).push(p.name);
    return new Map((model.textures ?? []).map(tex => {
      const names = wearers.get(tex.id) ?? [], shown = names.slice(0, 2).join(', ') + (names.length > 2 ? ` +${names.length - 2}` : '');
      return [tex.id, shown ? `${tex.name} · ${shown}` : tex.name];
    }));
  }
  function uvSource() { const p = activePart(); if (!p) return null; return {mesh: p.mesh, faces: uvFacesOf(p), image: textureImages().get(shownTexture(p)) ?? null, mirrorU: Boolean(p.mirror && p.mirrorU)}; }
  function syncUVBar() {
    if (!uvEditor.open) return;
    const p = activePart(), id = shownTexture(p);
    const labels = textureLabels();
    uvPick.replaceChildren(el('option', {value: '0'}, t("modeler.uv.noTexture")), ...(model.textures ?? []).map(tex => el('option', {value: String(tex.id)}, labels.get(tex.id))));
    uvPick.value = String(id ?? 0);
  }
  function toggleUVEditor(on = !uvEditor.open) { uvEditor.show(on); if (on) { S.showTextures = true; syncUVBar(); } refresh(); }
  /** Unwrap targets: the selected parts in Object mode (one shared texture), else the part being edited. */
  function uvTargets() {
    const ids = S.mode === 'object' && S.parts.size ? [...S.parts] : S.active ? [S.active] : [];
    return ids.map(part).filter(p => p && p.mesh.faces.length && p.visible !== false).map(p => { const m = M.objectMatrix(p); return {p, mesh: p.mesh, faces: uvFacesOf(p, {unwrapped: false}), points: p.mesh.verts.map(v => [...X.transformPoint(m, v)]), mirror: Boolean(p.mirror)}; });
  }
  /** Whether a Mirror part gets its own texture half for the mirrored side (Blender's Mirror U).
   * Unwrap turns it on when it lays out the whole part (or nothing else on the part has UVs);
   * the other methods keep the half layout once it is on. Laying out several parts together turns it off. */
  function mirrorUFor(kind, targets) {
    if (targets.length !== 1) return targets.map(() => false);
    const [{p, faces}] = targets;
    if (!p.mirror) return [Boolean(p.mirrorU)];
    if (p.mirrorU) return [true];
    return [kind === 'unwrap' && p.mesh.faces.every((f, i) => faces.has(i) || !f.uv)];
  }
  function unwrapMenu(anchor) {
    menu(anchor, [
      menuItem(t("modeler.uv.unwrap"), () => unwrap('unwrap'), {title: t("modeler.uv.unwrapHint")}),
      menuItem(t("modeler.uv.smart"), () => unwrap('smart'), {title: t("modeler.uv.smartHint")}),
      menuItem(t("modeler.uv.cube"), () => unwrap('cube'), {title: t("modeler.uv.cubeHint")}),
      menuItem(t("modeler.uv.view"), () => unwrap('view'), {title: t("modeler.uv.viewHint")}),
      menuItem(t("modeler.uv.reset"), () => unwrap('reset'), {title: t("modeler.uv.resetHint")}),
      menuItem(t("modeler.uv.quads"), () => unwrap('quads'), {title: t("modeler.uv.quadsHint")}),
      menuItem(t("modeler.uv.markSeam"), () => setSeam(true), {title: t("modeler.uv.markSeamHint")}),
      menuItem(t("modeler.uv.clearSeam"), () => setSeam(false), {title: t("modeler.uv.clearSeamHint")})]);
  }
  /** Mark Seam / Clear Seam (Blender's, in the U menu): the selected edges between faces become, or stop being, where
   * Unwrap cuts the surface open (unwrap.mjs `cutAtSeams`). Drawn red in Edit mode. */
  function setSeam(on) {
    const p = S.mode === 'edit' ? editPart() : null;
    const edges = p ? M.edgesFromVerts(p.mesh, S.verts).filter(([a, b]) => p.mesh.faces.some(f => f.v.includes(a) && f.v.includes(b))) : [];
    if (!edges.length) { toast(t("modeler.uv.selectEdgesForSeam")); return; }
    commit(() => { M.setVData(p.mesh, 'seam', edges.map(([a, b]) => M.edgeKey(a, b)), on ? 1 : null); });
    toast(t(on ? "modeler.uv.seamsMarked" : "modeler.uv.seamsCleared", {count: edges.length}));
  }
  /** Unwrap with a method. Faces without a texture get the one picked in the UV
   * editor, or the one their part already uses, or a new texture that keeps
   * every face's colour, so the model looks the same until painted. */
  function unwrap(kind) {
    const targets = uvTargets();
    if (!targets.length) { toast(t("modeler.selectAPartToEdit")); return; }
    const ok = commit(() => {
      if (kind !== 'reset' && kind !== 'quads') mirrorUFor(kind, targets).forEach((on, i) => { targets[i].mirrorU = on; if (on) targets[i].p.mirrorU = true; else delete targets[i].p.mirrorU; });
      unwrapParts(kind, targets, {project: q => { const s = frame.project(q); return [s.x, s.y]; }});
      const used = targets.flatMap(({mesh, faces}) => [...faces].map(fi => mesh.faces[fi].t)).find(id => id !== undefined && model.textures?.some(tex => tex.id === id));
      let id = pickedTexture(activePart()) ?? used;
      if (id === undefined) {
        if ((model.textures?.length ?? 0) >= TEXTURE_LIMIT) throw Object.assign(new RangeError(t("modeler.uv.tooMany", {limit: TEXTURE_LIMIT})), {modelerMessage: true});
        id = addTexture(model, {name: t("modeler.uv.textureName", {n: (model.textures?.length ?? 0) + 1}), ...bakeColours(targets)}).id;
      }
      for (const {mesh, faces} of targets) for (const fi of faces) mesh.faces[fi].t = id;
      for (const {p} of targets) S.cache.delete(p.id);
      return true;
    });
    if (!ok) return;
    toast(t(kind === 'quads' ? "modeler.uv.straightened" : "modeler.uv.unwrapped", {faces: targets.reduce((s, x) => s + x.faces.size, 0)}));
    toggleUVEditor(true);
  }
  /** A new texture with the faces' colours baked in at their UVs (texture-picture.mjs). */
  const bakeColours = (targets, size = 1024) => bakeFaceColours(model.palette, targets, size);
  /** Picking a texture in the UV editor shows it and puts it on the faces shown. */
  function useTexture(id) {
    const p = activePart(); pickTexture(id, p);
    if (!p || !id) { refresh(); return; }
    commit(() => { for (const fi of uvFacesOf(p)) p.mesh.faces[fi].t = id; S.cache.delete(p.id); });
  }
  /** New: a texture keeping every face's colour; `{blank: true}`: a clear sheet, as an overlay, so the faces keep their
   * colours and only what is painted on it shows over them. As big as the texture shown (newTextureSide), 1K at first. */
  function newTexture({blank = false} = {}) {
    const targets = uvTargets().filter(x => [...x.faces].some(fi => x.mesh.faces[fi].uv)), side = newTextureSide(currentTexture());
    commit(() => {
      if ((model.textures?.length ?? 0) >= TEXTURE_LIMIT) throw Object.assign(new RangeError(t("modeler.uv.tooMany", {limit: TEXTURE_LIMIT})), {modelerMessage: true});
      const tex = addTexture(model, {name: t("modeler.uv.textureName", {n: (model.textures?.length ?? 0) + 1}), ...(blank ? {...blankTexture(side), overlay: true} : bakeColours(targets, side))});
      for (const {mesh, faces, p} of targets) { for (const fi of faces) if (mesh.faces[fi].uv) mesh.faces[fi].t = tex.id; S.cache.delete(p.id); }
      pickTexture(tex.id);
    });
  }
  /** The texture the UV editor shows, or null. */
  const currentTexture = () => model.textures?.find(x => x.id === shownTexture(activePart())) ?? null;
  /** Replace image: a PNG, JPEG or WebP (painted in another program) in place of the shown texture's picture; its faces,
   * name and Overlay setting stay. One undo step. */
  async function replaceTextureFile(file) {
    const tex = currentTexture(); if (!tex) return;
    const entry = textureFromBytes(new Uint8Array(await file.arrayBuffer()), tex.name);
    if (!entry) { toast(t("modeler.uv.badImage")); return; }
    commit(() => { Object.assign(tex, {src: entry.src, width: entry.width, height: entry.height}); });
    toast(t("modeler.uv.replaced", {name: tex.name}));
    faceLayers.remeasure();
  }
  /** Bytes to a file the person picks (desktop) or downloads (browser). */
  async function saveBytes(name, bytes, type, ext) {
    try {
      if (desktop()?.saveFile) { const saved = await desktop().saveFile({data: bytes, defaultPath: name, filters: [{name: t("modeler.uv.imageFileType"), extensions: [ext]}]}); if (saved?.saved) toast(t("modeler.uv.saved")); }
      else download(name, bytes, type);
    } catch (error) { toast(error.message); }
  }
  const fileName = text => (text || 'texture').replace(/[^\w-]+/g, '_');
  /** Save image: the shown texture's picture as it is (PNG, JPEG or WebP), to paint in another program. */
  function saveTextureFile() {
    const tex = currentTexture(), data = tex && dataUrlBytes(tex.src);
    if (!data) { toast(t("modeler.uv.noTextureShown")); return; }
    const ext = {'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp'}[data.mime] ?? 'png';
    saveBytes(`${fileName(tex.name)}.${ext}`, data.bytes, data.mime, ext);
  }
  /** Save UV layout: the faces' outlines on a clear PNG the texture's size, a guide to paint over in another program. */
  function saveLayoutFile() {
    const tex = currentTexture();
    if (!tex) { toast(t("modeler.uv.noTextureShown")); return; }
    saveBytes(`${fileName(tex.name)}-uv-layout.png`, dataUrlBytes(uvGuide(tex)).bytes, 'image/png', 'png');
  }
  /** Resolution: the shown texture redrawn with `side` pixels along its longer side (resizedTexture), one undo step.
   * Lines already painted keep their sharpness; new ones get the finer pixels. */
  async function resizeTexture(side) {
    const tex = currentTexture(); if (!tex || Math.max(tex.width, tex.height) === side) return;
    let made;
    try { made = await resizedTexture(tex, side); } catch { toast(t("modeler.uv.badImage")); return; }
    if (!model.textures?.includes(tex)) return;
    commit(() => { Object.assign(tex, made); });
    toast(t("modeler.uv.resized", {name: tex.name, width: made.width, height: made.height}));
    faceLayers.remeasure();
  }
  /** Overlay: the texture's clear parts show the faces' colours (on), or cut holes in them (off, Blender's alpha clip). */
  function setOverlay(on) {
    const tex = currentTexture(); if (!tex) return;
    commit(() => { if (on) tex.overlay = true; else delete tex.overlay; });
  }
  /** UV ▾: line up the layout (Align X / Y on the selected UV points, Straighten as Follow Active Quads). */
  function layoutMenu(anchor) {
    const item = (label, hint, action) => el('button', {type: 'button', class: 'modeler-menu-item', title: hint, onclick: () => { closePopover(); action(); }}, label);
    // Each says itself why nothing changed (createUVEditor's `say`).
    popover(anchor, [
      item(t("modeler.uv.alignX"), t("modeler.uv.alignXHint"), () => uvEditor.align(0)),
      item(t("modeler.uv.alignY"), t("modeler.uv.alignYHint"), () => uvEditor.align(1)),
      item(t("modeler.uv.straighten"), t("modeler.uv.straightenHint"), () => uvEditor.straighten()),
    ]);
  }
  function textureMenu(anchor) {
    const tex = currentTexture();
    const item = (label, hint, action, extra = {}) => el('button', {type: 'button', class: 'modeler-menu-item', title: hint, ...extra, onclick: () => { closePopover(); action(); }}, label);
    popover(anchor, [
      item(t("modeler.uv.newBlank"), t("modeler.uv.newBlankHint"), () => newTexture({blank: true})),
      item(t("modeler.uv.replace"), t("modeler.uv.replaceHint"), () => uvReplaceFile.click(), {disabled: !tex}),
      item(t("modeler.uv.saveImage"), t("modeler.uv.saveImageHint"), saveTextureFile, {disabled: !tex}),
      item(t("modeler.uv.saveLayout"), t("modeler.uv.saveLayoutHint"), saveLayoutFile, {disabled: !tex}),
      item(t("modeler.uv.overlay"), t("modeler.uv.overlayHint"), () => setOverlay(!tex?.overlay), {disabled: !tex, role: 'menuitemcheckbox', 'aria-checked': String(Boolean(tex?.overlay))}),
      item(t("modeler.glow.item"), t("modeler.glow.itemHint"), () => glowMarks.open(anchor), {disabled: !tex}),
      tex ? menuLine() : null,
      tex ? el('div', {class: 'modeler-menu-sizes', role: 'group', 'aria-label': t("modeler.uv.resolution"), title: t("modeler.uv.resolutionHint")}, [
        el('span', {text: t("modeler.uv.resolution")}),
        ...TEXTURE_SIZES.map(side => el('button', {type: 'button', class: 'modeler-menu-size', 'aria-pressed': String(Math.max(tex.width, tex.height) === side),
          title: t("modeler.uv.resolutionSize", {size: side}), onclick: () => { closePopover(); resizeTexture(side); }}, `${side / 1024}K`)),
      ]) : null,
      tex ? menuLine() : null,
      tex ? item(t("modeler.uv.delete"), t("modeler.uv.deleteHint"), () => askDeleteTexture(tex), {class: 'modeler-menu-item modeler-menu-danger'}) : null,
    ].filter(Boolean));
  }
  /** Delete texture: asks first when faces show it (they go back to their colours) or the face's layers use it. */
  function askDeleteTexture(tex) {
    const faces = facesUsingTexture(model, tex.id), layers = faceTextureUses(tex.id);
    const go = () => {
      // Its inside (the back of open parts) goes with it.
      const inside = tex.inside;
      commit(() => { removeTexture(model, tex.id); forgetFaceTexture(tex.id); if (inside !== undefined) forgetFaceTexture(inside); if (S.uvTexture === tex.id || S.uvTexture === inside) pickTexture(undefined); S.cache.clear(); });
      syncUVBar(); toast(t("modeler.uv.deleted", {name: tex.name})); faceLayers.remeasure();
    };
    if (!faces && !layers) { go(); return; }
    const parts = [faces ? t("modeler.uv.deleteFaces", {count: faces}) : '', layers ? t("modeler.uv.deleteLayers", {count: layers}) : ''].filter(Boolean).join(' ');
    askConfirm(`${t("modeler.uv.deleteAsk", {name: tex.name})} ${parts}`, go, {yesLabel: t("modeler.delete"), noLabel: t("modeler.keep")});
  }
  async function openTextureFile(file) {
    const entry = textureFromBytes(new Uint8Array(await file.arrayBuffer()), file.name.replace(/\.[^.]+$/, '') || t("modeler.uv.textureName", {n: 1}));
    if (!entry) { toast(t("modeler.uv.badImage")); return; }
    const p = activePart();
    commit(() => {
      if ((model.textures?.length ?? 0) >= TEXTURE_LIMIT) throw Object.assign(new RangeError(t("modeler.uv.tooMany", {limit: TEXTURE_LIMIT})), {modelerMessage: true});
      const tex = addTexture(model, entry); pickTexture(tex.id, p);
      if (p) { for (const fi of uvFacesOf(p)) p.mesh.faces[fi].t = tex.id; S.cache.delete(p.id); }
    });
  }

  /** The UV layout of every face using a texture, as lines on a clear picture the texture's size (texture-picture.mjs). */
  const uvGuide = tex => layoutPicture(model, tex);
  /** Paint texture: the texture opens in the Draw tab with its UV layout over it; 3D Nowdz comes back when done. */
  function paintTexture(id = shownTexture(activePart())) {
    const tex = model.textures?.find(x => x.id === id);
    if (!tex) { toast(t("modeler.paint.unwrapFirst")); return; }
    if (S.modal) cancelModal();
    S.keepDraft = true;
    // The model's middle across the texture, for the symmetry line (the parts shown, as the guide draws them).
    const middle = textureMiddle(model.parts.filter(q => q.visible !== false).map(q => { const m = M.objectMatrix(q); return {mesh: q.mesh, points: q.mesh.verts.map(v => X.transformPoint(m, v))}; }), tex.id);
    // Its layers from the Draw tab come back as they were, while they still make its picture.
    const layers = layersOf(tex);
    onPaintTexture({texture: {id: tex.id, name: tex.name, src: tex.src, width: tex.width, height: tex.height, middle, ...(layers ? {layers} : {})}, guide: uvGuide(tex)});
  }

  // ---------- 2D face (docs/FACE-RIG.md) ----------
  // A painted face on the head's texture: eyes with pupils, brows, mouths and
  // extras, each a box on the texture holding drawn states. 3D Nowdz places and
  // previews them; the stage picks states and looks per pose.
  const FACE_NAMES = () => ({eyeL: t("modeler.face2d.eyeL"), eyeR: t("modeler.face2d.eyeR"), browL: t("modeler.face2d.browL"), browR: t("modeler.face2d.browR"),
    mouth: t("modeler.face2d.mouth"), blush: t("modeler.face2d.blush"), sweat: t("modeler.face2d.sweat")});
  const artCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  /** The UV tools' view of a part: every face, points in world space. */
  const wholeTarget = p => { const m = M.objectMatrix(p); return {p, mesh: p.mesh, faces: new Set(p.mesh.faces.map((_, i) => i)), points: p.mesh.verts.map(v => [...X.transformPoint(m, v)])}; };
  /** The part the face is painted on: the one whose faces use the face's texture (the face part first). */
  function facePartOf(face = model.face) {
    if (!face) return null;
    const uses = q => q.visible !== false && q.mesh.faces.some(f => f.t === face.texture);
    const named = facePart(model); return named && uses(named) ? named : model.parts.find(uses) ?? null;
  }
  // ---------- face from layers (face-layers.mjs, face-layers-ui.mjs) ----------
  /** Whether a part gets the face's menu: the face part (named Face or Head), or the one wearing the face's texture. */
  const isFacePart = q => facePart(model) === q || (model.face?.layers === true && facePartOf() === q);
  /** Where the model's middle lies across the face's texture, and whether the character's left is on its high side. */
  function faceLayout() {
    const id = model.face?.texture, parts = model.parts.filter(q => q.visible !== false).map(q => { const m = M.objectMatrix(q); return {mesh: q.mesh, points: q.mesh.verts.map(v => X.transformPoint(m, v))}; });
    const middle = textureMiddle(parts, id) ?? .5;
    let high = 0, low = 0;
    for (const {mesh, points} of parts) for (const f of mesh.faces) if (f.t === id && f.uv) f.v.forEach((v, k) => { const x = points[v]?.[0] ?? 0; if (Math.abs(x) > 1e-4) { if ((f.uv[k][0] > middle) === (x > 0)) high++; else low++; } });
    return {middle, leftHigh: high >= low};
  }
  /** The face from layers, made on the face part when there is none. Its texture is the one most of the part's faces
   * show; a part with none is laid out for a face first and its colours baked (as the 2D face did), and a mirrored part
   * is made whole so each eye has its own place. A painted 2D face from before is replaced, once confirmed. */
  function ensureLayerFace() {
    if (model.face?.layers) return true;
    if (model.face) return new Promise(done => askConfirm(t("modeler.faceLayers.replaceOld"), () => { commit(() => { delete model.face; }); done(ensureLayerFace()); },
      {yesLabel: t("modeler.replace"), noLabel: t("modeler.keep"), no: () => done(false), dismissed: () => done(false)}));
    const p = facePart(model) ?? activePart();
    if (!p || !p.mesh.faces.length) { toast(t("modeler.face2d.noHead")); return false; }
    if (S.mode !== 'object') setMode('object');
    return Boolean(commit(() => {
      if (p.mirror) { p.mesh = appliedMirror(model, p); p.mirror = false; delete p.mirrorU; }
      const counts = new Map(); for (const f of p.mesh.faces) if (f.t !== undefined && f.uv) counts.set(f.t, (counts.get(f.t) ?? 0) + 1);
      let id = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
      if (id === undefined || !model.textures?.some(tex => tex.id === id)) {
        if ((model.textures?.length ?? 0) >= TEXTURE_LIMIT) throw Object.assign(new RangeError(t("modeler.uv.tooMany", {limit: TEXTURE_LIMIT})), {modelerMessage: true});
        const target = wholeTarget(p);
        if (!faceUnwrap(target)) throw Object.assign(new RangeError(t("modeler.face2d.noFront")), {modelerMessage: true});
        id = addTexture(model, {name: t("modeler.face2d.textureName", {name: p.name}), ...bakeColours([target], 2048)}).id;
        for (const f of p.mesh.faces) f.t = id;
      }
      const face = newLayerFace(id, FACE_NAMES());
      fillFromNames(face, (model.textures ?? []).filter(x => x.id !== id));
      model.face = face; S.cache.delete(p.id); S.showTextures = true;
      return true;
    }));
  }
  /** Image files as textures on no faces (one undo step): the face's layers. Their ids, or none. */
  async function addPictures(files) {
    const entries = [];
    for (const file of files) {
      const entry = textureFromBytes(new Uint8Array(await file.arrayBuffer()), file.name.replace(/\.[^.]+$/, '') || t("modeler.uv.textureName", {n: (model.textures?.length ?? 0) + entries.length + 1}));
      if (entry) entries.push(entry); else toast(t("modeler.uv.badImage"));
    }
    let ids = [];
    if (entries.length) commit(() => {
      if ((model.textures?.length ?? 0) + entries.length > TEXTURE_LIMIT) throw Object.assign(new RangeError(t("modeler.uv.tooMany", {limit: TEXTURE_LIMIT})), {modelerMessage: true});
      ids = entries.map(entry => addTexture(model, entry).id);
    });
    return ids;
  }
  /** Where a texture point (u, v) of the face's texture is on the face part, in model space, or null: on the face whose
   * UVs hold it, by its corners' weights. */
  function facePointAt([u, v]) {
    const p = facePartOf(); if (!p) return null;
    const m = M.objectMatrix(p), points = p.mesh.verts.map(q => X.transformPoint(m, q));
    for (const f of p.mesh.faces) {
      if (f.t !== model.face.texture || !f.uv) continue;
      for (let k = 1; k + 1 < f.v.length; k++) {
        const [a, b, c] = [0, k, k + 1].map(i => f.uv[i]), d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
        if (Math.abs(d) < 1e-12) continue;
        const wa = ((b[1] - c[1]) * (u - c[0]) + (c[0] - b[0]) * (v - c[1])) / d, wb = ((c[1] - a[1]) * (u - c[0]) + (a[0] - c[0]) * (v - c[1])) / d, wc = 1 - wa - wb;
        if (wa < -1e-6 || wb < -1e-6 || wc < -1e-6) continue;
        const [pa, pb, pc] = [0, k, k + 1].map(i => points[f.v[i]]);
        return [0, 1, 2].map(j => pa[j] * wa + pb[j] * wb + pc[j] * wc);
      }
    }
    return null;
  }
  /** Place brow bones: on each side with a painted brow, Brow.L at its middle (the whole brow: turn it to tilt, stretch
   * it to raise), and BrowIn.L, BrowMid.L and BrowOut.L at its inner end, middle and outer end (bend points), all face
   * bones that pull no skin, Brow.L hanging from the head and the others from it. Bones already there move. One undo
   * step. */
  function placeBrowBones() {
    const face = model.face, points = face?.brows?.points ?? {};
    const sides = ['L', 'R'].filter(side => points[side]);
    if (!sides.length) { toast(t("modeler.faceLayers.noBrows")); return; }
    const head = headBone(model);
    if (!head) { toast(t("modeler.faceLayers.noHeadBone")); return; }
    const placed = [];
    if (S.mode !== 'bones') setMode('bones');
    commit(() => {
      const brows = face.brows;
      for (const side of sides) {
        const [inner, middle, outer] = points[side].map(facePointAt);
        if (!inner || !middle || !outer) continue;
        const length = Math.hypot(...[0, 1, 2].map(k => outer[k] - inner[k])) || .1, ids = ((brows.bones ??= {})[side] ??= {});
        const place = (role, name, at, size, parent) => {
          let b = model.bones.find(x => x.id === ids[role]) ?? model.bones.find(x => x.name === name);
          if (b) Object.assign(b, {head: at.slice(), tail: [at[0], at[1] + size, at[2]], parent});
          else b = addBone(model, {name, head: at, tail: [at[0], at[1] + size, at[2]], parent});
          setFace(b, {reach: 0}); ids[role] = b.id;
          return b;
        };
        const whole = place('main', `Brow.${side}`, middle, length * .5, head.id);
        place('in', `BrowIn.${side}`, inner, length * .25, whole.id);
        place('mid', `BrowMid.${side}`, middle, length * .25, whole.id);
        place('out', `BrowOut.${side}`, outer, length * .25, whole.id);
        placed.push(side);
      }
      S.faceCanvas = null;
    });
    toast(placed.length ? t("modeler.faceLayers.placedBrows", {sides: placed.join(' + ')}) : t("modeler.faceLayers.noBrowPoints"));
    refresh();
  }
  /** A new clear picture for a face layer, on no faces (one undo step): the face texture's size, or a square for a
   * single pupil. Its id, or undefined. */
  function newLayerTexture(name, square = false) {
    const face = model.textures?.find(x => x.id === model.face?.texture);
    if (!face) return undefined;
    let id;
    commit(() => {
      if ((model.textures?.length ?? 0) >= TEXTURE_LIMIT) throw Object.assign(new RangeError(t("modeler.uv.tooMany", {limit: TEXTURE_LIMIT})), {modelerMessage: true});
      const [width, height] = square ? [512, 512] : [face.width, face.height];
      id = addTexture(model, {name, src: canvasOf(width, height).toDataURL('image/png'), width, height}).id;
    });
    return id;
  }
  /** Paint… on a face layer: its picture opens in the Draw tab over the face (and the layers `under` it, such as the
   * eye whites), locked, with the face's UV layout on top, so it is painted where it goes; a single pupil (`square`)
   * opens on its own. Done paints it into the texture; the face is measured again when 3D Nowdz opens. */
  async function paintLayer(id, {under = [], square = false} = {}) {
    const tex = model.textures?.find(x => x.id === id), face = model.textures?.find(x => x.id === model.face?.texture);
    if (!tex || !face || !onPaintTexture) return;
    if (S.modal) cancelModal();
    S.keepDraft = true;
    let below = null, guide = null, middle;
    if (!square) {
      const c = canvasOf(tex.width, tex.height), g = c.getContext('2d');
      for (const src of [face.src, ...under.map(u => model.textures.find(x => x.id === u)?.src)].filter(Boolean)) {
        const img = new Image(); img.src = src;
        try { await img.decode(); g.drawImage(img, 0, 0, tex.width, tex.height); } catch { /* left out */ }
      }
      below = c.toDataURL('image/png');
      guide = layoutPicture(model, {id: face.id, width: tex.width, height: tex.height});
      middle = textureMiddle(model.parts.filter(q => q.visible !== false).map(q => { const m = M.objectMatrix(q); return {mesh: q.mesh, points: q.mesh.verts.map(v => X.transformPoint(m, v))}; }), face.id) ?? undefined;
    }
    onPaintTexture({texture: {id: tex.id, name: tex.name, src: tex.src, width: tex.width, height: tex.height, middle}, guide, below});
  }
  const faceLayers = createFaceLayerUI({t, el, getModel: () => model, commitFace: fn => commit(() => { fn(); S.faceCanvas = null; }), popover, closePopover, toast, addPictures, placeBrowBones,
    canPaint: Boolean(onPaintTexture), newLayerTexture, paintLayer,
    ensureFace: ensureLayerFace, layout: faceLayout, boneById, preview: values => { S.facePreview = values; S.faceCanvas = null; S.showTextures = true; draw(); }});
  // ---------- Paint mode (texture-paint-ui.mjs, docs/BLENDER-LITE.md "Texture Paint") ----------
  /** The shown parts as the view draws them (Paint mode is never posed). */
  const shownItems = () => model.parts.filter(q => q.visible !== false && q.mesh.faces.length && !hiddenBySwap(model, q)).map(q => { const mesh = evaluated(q); return {mesh, restMesh: mesh, partId: q.id}; });
  /** Unwrap and add a texture: the shown parts without any texture are laid out (Smart UV Project) and share a new
   * texture with their colours baked in, so they look the same until painted. One undo step. */
  function prepareForPaint() {
    const bare = model.parts.filter(q => q.visible !== false && !hiddenBySwap(model, q) && q.mesh.faces.length && !q.mesh.faces.some(f => f.t !== undefined && f.uv?.length === f.v.length));
    if (!bare.length) return;
    const targets = bare.map(wholeTarget);
    const ok = commit(() => {
      if ((model.textures?.length ?? 0) >= TEXTURE_LIMIT) throw Object.assign(new RangeError(t("modeler.uv.tooMany", {limit: TEXTURE_LIMIT})), {modelerMessage: true});
      unwrapParts('smart', targets);
      const tex = addTexture(model, {name: t("modeler.uv.textureName", {n: (model.textures?.length ?? 0) + 1}), ...bakeColours(targets)});
      for (const {mesh, p} of targets) { for (const f of mesh.faces) f.t = tex.id; S.cache.delete(p.id); }
      return true;
    });
    if (ok) toast(t("modeler.texPaint.prepared", {count: bare.length}));
  }
  const glowMarks = createGlowMarks({t, el, getModel: () => model, currentTexture, popover, isOpen: node => Boolean(pop?.contains(node)), commit, toast});
  const texPaint = createTexturePainting({t, el, iconButton, button, getModel: () => model, S, rail: paintRail, bar: paintBar, stage, frame: () => frame, polys: () => S.polys,
    items: shownItems, draw, refresh, renderProps, setStatus, toast, textureCommit, snapshot, prepare: prepareForPaint, drawTab: onPaintTexture ? id => paintTexture(id) : null});
  // Back from painting a face layer (or opening a model whose pictures changed): the face is measured again.
  if (model.face?.layers) queueMicrotask(() => faceLayers.remeasure());
  // A face panel closed (by Esc or a press outside it) stays closed: changing the face later doesn't bring it back.
  popoverClosed = () => faceLayers.closed();
  /** How many of the face's layers (or its own texture) use texture `id`. */
  const faceTextureUses = id => !model.face ? 0 : (model.face.texture === id ? 1 : 0) + (model.face.layers ? layerTextureUses(model.face).filter(x => x === id).length : 0);
  /** A texture is going: a face on it goes with it, and layers showing it are left empty. */
  function forgetFaceTexture(id) {
    if (!model.face) return;
    if (model.face.texture === id) { delete model.face; return; }
    if (model.face.layers) forgetLayerTexture(model.face, id);
  }
  /** + › 2D face: unwrap the head for a face if needed, then place starter eyes, brows, mouths and extras on it. */
  function add2DFace() { return add2DFaceOn(null); }
  function add2DFaceOn(chosen) {
    if (model.face) { const q = facePartOf(); if (q) { S.parts = new Set([q.id]); S.active = q.id; } S.faceFeature ??= model.face.features[0]?.id; S.showTextures = true; lookAtFace(); refresh(); return; }
    const p = chosen ?? facePart(model) ?? activePart();
    if (!p || !p.mesh.faces.length) { toast(t("modeler.face2d.noHead")); return; }
    if (S.mode !== 'object') setMode('object');
    const made = commit(() => {
      // A mirrored head becomes whole first: each side of the face is drawn on its own.
      if (p.mirror) { p.mesh = appliedMirror(model, p); p.mirror = false; delete p.mirrorU; }
      const target = wholeTarget(p), frame = faceFrame(model, [evaluatePart(p)]);
      if (!frame) throw Object.assign(new RangeError(t("modeler.face2d.noHead")), {modelerMessage: true});
      // Keep a texture whose front already shows the face; otherwise lay the head out for one.
      const hit = (() => { for (const fi of target.faces) { const f = p.mesh.faces[fi]; if (f.t !== undefined && f.uv && uvAtFront({...target, faces: new Set([fi])}, frame.xc, frame.y0 + frame.H * .5)) return f.t; } return undefined; })();
      let id = hit;
      if (id === undefined || !model.textures?.some(tex => tex.id === id)) {
        if ((model.textures?.length ?? 0) >= TEXTURE_LIMIT) throw Object.assign(new RangeError(t("modeler.uv.tooMany", {limit: TEXTURE_LIMIT})), {modelerMessage: true});
        if (!faceUnwrap(target)) throw Object.assign(new RangeError(t("modeler.face2d.noFront")), {modelerMessage: true});
        id = addTexture(model, {name: t("modeler.face2d.textureName", {name: p.name}), ...bakeColours([target])}).id;
        for (const f of p.mesh.faces) f.t = id;
      }
      const face = starterLayout(target, frame, id, FACE_NAMES());
      if (!face.features.length) throw Object.assign(new RangeError(t("modeler.face2d.noFront")), {modelerMessage: true});
      const tex = model.textures.find(x => x.id === id);
      for (const f of face.features) if (!f.mirrorOf) Object.assign(f, starterArt(f.kind, f.id, ...artSize(f, tex), artCanvas));
      model.face = face; S.cache.delete(p.id);
      return true;
    });
    if (!made) return;
    S.faceFeature = 'mouth'; S.facePreview = {}; S.showTextures = true; S.parts = new Set([p.id]); S.active = p.id;
    lookAtFace(); toast(t("modeler.face2d.added"));
  }
  const faceFeatureOf = id => model.face?.features.find(f => f.id === id) ?? null;
  /** The face drawn with the preview values, on a canvas standing in for its texture in the viewport. */
  function composedFace(base) {
    const ids = new Set((model.textures ?? []).map(x => x.id));
    const face = readFace(model.face?.layers ? layerFeatures(model.face, id => model.textures.find(x => x.id === id)?.src) : model.face, ids);
    if (!face || !base) return null;
    const tex = model.textures.find(x => x.id === face.texture), recipe = faceRecipe(face, {src: tex.src, width: tex.width, height: tex.height}, S.facePreview);
    if (S.faceCanvas?.key === recipe.key) return S.faceCanvas.canvas;
    const images = new Map(); let waiting = false;
    for (const src of recipeImages(recipe)) {
      if (src === tex.src) { images.set(src, base); continue; }
      let img = S.faceImages.get(src);
      if (!img) { img = new Image(); img.onload = () => draw(); img.src = src; S.faceImages.set(src, img); }
      if (img.complete && img.naturalWidth) images.set(src, img); else waiting = true;
    }
    const canvas = artCanvas(tex.width, tex.height);
    composeFace(canvas.getContext('2d'), recipe, images, (w, h) => { const c = S.faceScratch ??= artCanvas(1, 1); if (c.width < w) c.width = w; if (c.height < h) c.height = h; return c.getContext('2d'); });
    // A drawing still loading: show this one now, compose again when it arrives.
    if (!waiting) S.faceCanvas = {key: recipe.key, canvas};
    if (S.faceImages.size > 200) S.faceImages.clear();
    return canvas;
  }
  /** Change the face as one undo step (`fn` gets the face). */
  const editFace = fn => commit(() => { fn(model.face); S.faceCanvas = null; });
  /** Values previewed in 3D Nowdz only (never saved): a state per feature, the look, brows, extras. */
  function previewFace(id, values) { S.facePreview = {...S.facePreview, [id]: {...S.facePreview?.[id], ...values}}; draw(); }
  /** Paint a face drawing in the Draw tab: an eye's white and lids as two layers over the face around it. */
  function paintFaceState(feature, index) {
    const f = faceFeatureOf(feature.mirrorOf ?? feature.id), state = f?.states[index], tex = model.textures?.find(x => x.id === model.face.texture);
    if (!state || !tex) return;
    const [w, h] = artSize(f, tex, 512), layers = f.kind === 'eye'
      ? [{key: 'under', name: t("modeler.face2d.eyeWhite"), src: state.under}, {key: 'over', name: t("modeler.face2d.lids"), src: state.over}]
      : [{key: 'over', name: state.name, src: state.over}];
    if (S.modal) cancelModal();
    S.keepDraft = true;
    onPaintTexture({paint: {name: `${f.name} · ${state.name}`, width: w, height: h, layers, reference: faceReference(f, w, h)}, target: {kind: 'face', feature: f.id, state: index}});
  }
  function paintPupil(feature) {
    const f = faceFeatureOf(feature.mirrorOf ?? feature.id); if (!f?.pupil) return;
    if (S.modal) cancelModal();
    S.keepDraft = true;
    onPaintTexture({paint: {name: `${f.name} · ${t("modeler.face2d.pupil")}`, width: 256, height: 256, layers: [{key: 'src', name: t("modeler.face2d.pupil"), src: f.pupil.src}]}, target: {kind: 'pupil', feature: f.id}});
  }
  /** The texture under a feature's box, as a picture to paint over. */
  function faceReference(f, w, h) {
    const img = S.texImages.get(model.face.texture)?.img, tex = model.textures.find(x => x.id === model.face.texture);
    if (!img?.naturalWidth) return undefined;
    const c = artCanvas(w, h), g = c.getContext('2d');
    g.translate(w / 2, h / 2); g.rotate(f.angle * Math.PI / 180); g.scale(w / (f.w * tex.width), h / (f.h * tex.height));
    g.drawImage(img, -f.x * tex.width, -(1 - f.y) * tex.height);
    return c.toDataURL('image/png');
  }
  /** Add a feature with starter drawings, beside the face's middle. */
  function addFaceFeature(kind) {
    const tex = model.textures?.find(x => x.id === model.face?.texture); if (!tex) return;
    const count = model.face.features.length;
    if (count >= FACE_FEATURES) { toast(t("modeler.face2d.tooMany", {limit: FACE_FEATURES})); return; }
    let n = 1; while (faceFeatureOf(`${kind}${n}`)) n++;
    const size = {eye: [.12, .09], brow: [.13, .04], mouth: [.18, .11], extra: [.12, .12]}[kind];
    const f = {id: `${kind}${n}`, kind, name: t(`modeler.face2d.kind.${kind}`) + (n > 1 ? ` ${n}` : ''), x: .375, y: .5, w: size[0], h: size[1], angle: 0, states: []};
    Object.assign(f, starterArt(kind, kind === 'extra' ? 'blush' : f.id, ...artSize(f, tex), artCanvas));
    editFace(face => { face.features.push(f); });
    S.faceFeature = f.id;
  }
  function removeFaceFeature(f) {
    editFace(face => {
      // Mirrors of it take its drawings and stand on their own.
      for (const g of face.features) if (g.mirrorOf === f.id) { g.states = structuredClone(f.states); if (f.pupil) g.pupil = structuredClone(f.pupil); delete g.mirrorOf; mirrorArt(g); }
      face.features = face.features.filter(g => g !== f);
      if (!face.features.length) delete model.face;
    });
    S.faceFeature = model.face?.features[0]?.id;
  }
  /** Flip a feature's own drawings left to right (a mirror that now stands on its own keeps its look). */
  function mirrorArt(f) {
    const flip = src => { const img = S.faceImages.get(src); if (!img?.naturalWidth) return src; const c = artCanvas(img.naturalWidth, img.naturalHeight), g = c.getContext('2d'); g.translate(c.width, 0); g.scale(-1, 1); g.drawImage(img, 0, 0); return c.toDataURL('image/png'); };
    for (const st of f.states) for (const k of ['under', 'over']) if (st[k]) st[k] = flip(st[k]);
  }
  /** The 2D face section of Object mode: features, their states and places, previews. */
  function faceTools() {
    const face = model.face, f = faceFeatureOf(S.faceFeature) ?? face.features[0], src = f && (faceFeatureOf(f.mirrorOf) ?? f);
    S.faceFeature = f?.id;
    const v = f ? featureValue(face, f, S.facePreview?.[f.id]) : null;
    const rows = face.features.map(g => el('button', {type: 'button', class: 'modeler-face-row', 'aria-pressed': String(g === f), onclick: () => { S.faceFeature = g.id; renderProps(); }},
      [el('span', {text: g.name}), el('small', {text: g.mirrorOf ? t("modeler.face2d.mirrors", {name: faceFeatureOf(g.mirrorOf)?.name ?? ''}) : t(`modeler.face2d.kind.${g.kind}`)})]));
    const out = [el('p', {class: 'modeler-hint', text: t("modeler.face2d.hint")}), el('div', {class: 'modeler-face-list'}, rows),
      el('div', {class: 'modeler-actions'}, ['eye', 'brow', 'mouth', 'extra'].map(kind => button(`+ ${t(`modeler.face2d.kind.${kind}`)}`, () => addFaceFeature(kind))))];
    if (!f) return out;
    const states = src.states;
    out.push(el('h4', {class: 'modeler-subhead', text: t("modeler.face2d.states")}),
      el('div', {class: 'modeler-face-states'}, states.map((st, i) => el('button', {type: 'button', class: 'modeler-chip', 'aria-pressed': String(i === v.s), title: t("modeler.face2d.stateHint"),
        onclick: () => { previewFace(f.id, {s: i}); renderProps(); }, ondblclick: e => renameState(e.currentTarget, src, i)}, st.name))),
      el('div', {class: 'modeler-actions'}, [
        onPaintTexture ? button(t("modeler.face2d.paintState"), () => paintFaceState(f, v.s), {title: t("modeler.face2d.paintStateHint")}) : null,
        button(t("modeler.face2d.addState"), () => { if (states.length >= FACE_STATES) return; editFace(() => { src.states.splice(v.s + 1, 0, {...structuredClone(states[v.s] ?? {}), name: t("modeler.face2d.newState", {n: states.length + 1})}); }); previewFace(f.id, {s: v.s + 1}); }, {title: t("modeler.face2d.addStateHint")}),
        states.length > 1 ? button(t("modeler.face2d.removeState"), () => { editFace(() => { src.states.splice(v.s, 1); }); previewFace(f.id, {s: Math.max(0, v.s - 1)}); }) : null].filter(Boolean)));
    // Preview: how the stage moves it.
    if (f.kind === 'eye') out.push(liveSlider(t("modeler.face2d.lookX"), v.x, -1, 1, .05, {preview: x => previewFace(f.id, {x})}), liveSlider(t("modeler.face2d.lookY"), v.y, -1, 1, .05, {preview: y => previewFace(f.id, {y})}));
    if (f.kind === 'brow') out.push(liveSlider(t("modeler.face2d.raise"), v.r, -1, 1, .05, {preview: r => previewFace(f.id, {r})}), liveSlider(t("modeler.face2d.tilt"), v.a, -1, 1, .05, {preview: a => previewFace(f.id, {a})}));
    if (f.kind === 'extra') out.push(liveSlider(t("modeler.face2d.show"), v.o, 0, 1, .05, {format: x => `${Math.round(x * 100)}%`, preview: o => previewFace(f.id, {o})}));
    // Placement on the texture: saved as one undo step when let go.
    out.push(el('h4', {class: 'modeler-subhead', text: t("modeler.face2d.place")}),
      liveSlider(t("modeler.face2d.across"), f.x, 0, 1, .002, {preview: x => { f.x = x; S.faceCanvas = null; }}),
      liveSlider(t("modeler.face2d.upDown"), f.y, 0, 1, .002, {preview: y => { f.y = y; S.faceCanvas = null; }}),
      liveSlider(t("modeler.face2d.size"), 1, .25, 2.5, .01, {format: x => `${Math.round(x * 100)}%`, preview: (() => { const w0 = f.w, h0 = f.h; return k => { f.w = w0 * k; f.h = h0 * k; S.faceCanvas = null; }; })()}),
      liveSlider(t("modeler.face2d.angle"), f.angle, -45, 45, 1, {format: x => `${Math.round(x)}°`, preview: a => { f.angle = a; S.faceCanvas = null; }}));
    if (f.kind === 'eye' && src.pupil) out.push(
      liveSlider(t("modeler.face2d.pupilSize"), src.pupil.size, .1, 1, .01, {preview: x => { src.pupil.size = x; S.faceCanvas = null; }}),
      onPaintTexture ? actions([[t("modeler.face2d.paintPupil"), () => paintPupil(f)]]) : null);
    const pair = face.features.filter(g => g !== f && g.kind === f.kind && !g.mirrorOf && !f.mirrorOf && !face.features.some(h => h.mirrorOf === f.id));
    out.push(el('div', {class: 'modeler-actions'}, [
      f.mirrorOf ? button(t("modeler.face2d.ownDrawings"), () => editFace(() => { f.states = structuredClone(src.states); if (src.pupil) f.pupil = structuredClone(src.pupil); delete f.mirrorOf; mirrorArt(f); }), {title: t("modeler.face2d.ownDrawingsHint")}) : null,
      ...pair.slice(0, 2).map(g => button(t("modeler.face2d.mirrorOf", {name: g.name}), () => editFace(() => { f.mirrorOf = g.id; }), {title: t("modeler.face2d.mirrorOfHint")})),
      button(t("modeler.face2d.removeFeature"), () => removeFaceFeature(f))].filter(Boolean)));
    out.push(el('div', {class: 'modeler-actions'}, [button(t("modeler.face2d.resetPreview"), () => { S.facePreview = {}; renderProps(); draw(); }),
      button(t("modeler.face2d.removeFace"), () => { editFace(() => { delete model.face; }); S.faceFeature = undefined; })]));
    return out.filter(Boolean);
  }
  /** Double-click a state to rename it in place. */
  function renameState(chip, f, i) {
    const input = el('input', {type: 'text', class: 'modeler-rename', value: f.states[i].name, maxlength: '40', 'aria-label': t("modeler.face2d.renameState")});
    let done = false;
    const finish = ok => { if (done) return; done = true; const name = input.value.trim(); if (ok && name && name !== f.states[i].name) editFace(() => { f.states[i].name = name; }); else renderProps(); };
    input.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); });
    input.addEventListener('blur', () => finish(true));
    chip.replaceWith(input); input.select();
  }

  /** Front view, close on the face: for placing a face set's mouths and eyes. */
  function lookAtFace() {
    const f = faceFrame(model); if (!f) return;
    setView('front');
    S.camera.target = [f.xc, f.y0 + f.H * .4, f.zFront]; S.camera.dist = Math.max(.3, f.H * 2.2);
    if (!S.second) S.second = 'side';
    refresh();
  }

  function drawObjectOutline(ctx) {
    ctx.strokeStyle = VIEW_COLORS.outline; ctx.lineWidth = 1.2; ctx.globalAlpha = .9;
    for (const id of S.parts) {
      const p = part(id); if (!p || p.visible === false) continue;
      const mesh = evaluated(p), pts = mesh.verts.map(frame.project), uses = M.edgeFaces(mesh);
      // Silhouette-ish: edges between a front and a back face, plus open borders.
      const facing = mesh.faces.map(f => M.dot(M.faceNormal(mesh, f), frame.toEye(mesh.verts[f.v[0]])) > 0);
      ctx.beginPath();
      for (const [key, fs] of uses) {
        if (fs.length === 2 && facing[fs[0]] === facing[fs[1]]) continue;
        const [a, b] = M.keyVerts(key); if (!pts[a].ok || !pts[b].ok) continue;
        ctx.moveTo(pts[a].x, pts[a].y); ctx.lineTo(pts[b].x, pts[b].y);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  /** The active part's editable cage in world space, with which vertices face the camera. */
  function cage() {
    const p = activePart(); if (!p) return null;
    const transform = M.objectTransform(p), world = p.mesh.verts.map(transform), pts = world.map(frame.project);
    const visible = new Array(world.length).fill(S.xray);
    // An open mesh (a traced band, half a face) shows and edits from both sides, as in Blender.
    const twoSided = openOf(p.mesh);
    const front = p.mesh.faces.map(f => {
      if (twoSided) return true;
      let n = [0, 0, 0];
      for (let i = 0; i < f.v.length; i++) n = M.add(n, M.cross(world[f.v[i]], world[f.v[(i + 1) % f.v.length]]));
      const det = M.objectMirrors(p) ? -1 : 1;
      return M.dot(n, frame.toEye(world[f.v[0]])) * det > 0;
    });
    // Hidden points (H) and the faces using them are left out entirely.
    const hide = p.mesh.vdata?.hide;
    if (hide) p.mesh.faces.forEach((f, i) => { if (f.v.some(v => hide[v])) front[i] = false; });
    p.mesh.faces.forEach((f, i) => { if (front[i]) f.v.forEach(v => { visible[v] = true; }); });
    // Traced points (on wires or loose) are always shown: they have no face to hide behind.
    const onFaces = new Set(p.mesh.faces.flatMap(f => f.v));
    p.mesh.verts.forEach((_, v) => { if (!onFaces.has(v)) visible[v] = true; });
    if (hide) for (const v of Object.keys(hide)) visible[Number(v)] = false;
    return {p, world, pts, visible, front};
  }
  function drawCage(ctx) {
    const c = cage(); if (!c) return;
    const {p, pts, visible, front} = c, faces = M.facesFromVerts(p.mesh, S.verts);
    if (S.selectMode === 'face' || faces.size) {
      ctx.fillStyle = VIEW_COLORS.faceSelected;
      for (const fi of faces) { if (!front[fi] && !S.xray) continue; const f = p.mesh.faces[fi]; ctx.beginPath(); f.v.forEach((v, i) => i ? ctx.lineTo(pts[v].x, pts[v].y) : ctx.moveTo(pts[v].x, pts[v].y)); ctx.closePath(); ctx.fill(); }
    }
    for (const [key, fs] of M.edgeFaces(p.mesh)) {
      const [a, b] = M.keyVerts(key); if (!pts[a].ok || !pts[b].ok || (!S.xray && !fs.some(fi => front[fi]))) continue;
      const selected = S.verts.has(a) && S.verts.has(b), seam = p.mesh.vdata?.seam?.[key], ink = p.mesh.vdata?.ink?.[key];
      ctx.strokeStyle = selected ? VIEW_COLORS.selected : seam ? VIEW_COLORS.seam : ink ? VIEW_COLORS.ink : VIEW_COLORS.cage; ctx.lineWidth = selected || seam || ink ? 2 : 1;
      if (S.hover?.edge && M.edgeKey(...S.hover.edge) === key) { ctx.strokeStyle = VIEW_COLORS.hover; ctx.lineWidth = 2.5; }
      ctx.beginPath(); ctx.moveTo(pts[a].x, pts[a].y); ctx.lineTo(pts[b].x, pts[b].y); ctx.stroke();
    }
    drawWires(ctx, p, pts, true);
    if (S.selectMode === 'face') {
      p.mesh.faces.forEach((f, fi) => { if (!front[fi] && !S.xray) return; const c2 = f.v.reduce((s, v) => ({x: s.x + pts[v].x / f.v.length, y: s.y + pts[v].y / f.v.length}), {x: 0, y: 0});
        ctx.fillStyle = faces.has(fi) ? VIEW_COLORS.selected : VIEW_COLORS.vertex; ctx.fillRect(c2.x - 2, c2.y - 2, 4, 4); });
    } else if (S.selectMode === 'vert') {
      pts.forEach((q, v) => { if (!q.ok || !visible[v]) return; const on = S.verts.has(v); ctx.fillStyle = on ? VIEW_COLORS.selected : VIEW_COLORS.vertex; const r = on ? 3 : 2.2; ctx.fillRect(q.x - r, q.y - r, r * 2, r * 2); });
    }
  }
  /** Traced wires (lines with no face yet) and loose points; on mirrored parts the
   * other half shows faintly, as the mirror will build it once filled. */
  function drawWires(ctx, p, pts, editing) {
    const wires = p.mesh.edges ?? [];
    if (!wires.length && !p.mesh.loose?.length) return;
    ctx.save(); ctx.lineCap = 'round';
    if (p.mirror) {
      const transform = M.objectTransform(p), ghost = p.mesh.verts.map(v => { const w = transform(v); return frame.project([-w[0], w[1], w[2]]); });
      ctx.globalAlpha = .55; ctx.strokeStyle = VIEW_COLORS.cage; ctx.lineWidth = 1.2; ctx.setLineDash([4, 3]);
      for (const [a, b] of wires) { if (!ghost[a].ok || !ghost[b].ok) continue; ctx.beginPath(); ctx.moveTo(ghost[a].x, ghost[a].y); ctx.lineTo(ghost[b].x, ghost[b].y); ctx.stroke(); }
      ctx.setLineDash([]); ctx.fillStyle = VIEW_COLORS.cage;
      for (const i of p.mesh.loose ?? []) { const q = ghost[i]; if (q?.ok) ctx.fillRect(q.x - 2, q.y - 2, 4, 4); }
      ctx.globalAlpha = 1;
    }
    for (const [a, b] of wires) {
      if (!pts[a]?.ok || !pts[b]?.ok) continue;
      const selected = editing && S.verts.has(a) && S.verts.has(b), hover = editing && S.hover?.edge && M.edgeKey(...S.hover.edge) === M.edgeKey(a, b);
      ctx.strokeStyle = hover ? VIEW_COLORS.hover : selected ? VIEW_COLORS.selected : editing ? VIEW_COLORS.wireTrace : VIEW_COLORS.wire;
      ctx.lineWidth = selected || hover ? 2.5 : 1.6;
      ctx.beginPath(); ctx.moveTo(pts[a].x, pts[a].y); ctx.lineTo(pts[b].x, pts[b].y); ctx.stroke();
    }
    if (!editing) for (const i of p.mesh.loose ?? []) { const q = pts[i]; if (q?.ok) { ctx.fillStyle = VIEW_COLORS.wire; ctx.fillRect(q.x - 2, q.y - 2, 4, 4); } }
    ctx.restore();
  }
  /** Wires of every part outside Edit mode (the active part's are in its cage). */
  function drawAllWires(ctx) {
    for (const p of model.parts) {
      if (p.visible === false || hiddenBySwap(model, p) || (!p.mesh.edges?.length && !p.mesh.loose?.length) || (S.mode === 'edit' && p.id === S.active)) continue;
      const transform = M.objectTransform(p);
      drawWires(ctx, p, p.mesh.verts.map(v => frame.project(transform(v))), false);
    }
  }
  // ---------- Pose mode ----------
  /** Where each bone has gone in the preview pose (null when nothing is posed). */
  const posingNow = () => S.mode === 'bones' && S.posing && isPosed(S.pose);
  let shownFrames = null;
  const poseNow = () => posingNow() ? (shownFrames ??= poseFrames(model, S.pose)) : null;
  /** A bone's start and end as shown: posed in Pose mode, else at rest. */
  const boneEnds = b => { const f = poseNow(); return f ? [f.get(b.id).at, posedBy(f, b.id, b.tail)] : [b.head, b.tail]; };
  /** The line a bone is drawn and picked along, as places in the view: bent as its curve when it is bendy, with its
   * segments' ends on it; null when one lies behind the view. */
  function boneLine(b) {
    const bendy = bendyOf(b), [head, tail] = boneEnds(b);
    const points = poseNow()?.get(b.id)?.bend?.points ?? (bendy ? Array.from({length: bendy.segments + 1}, (_, i) => M.lerp(head, tail, i / bendy.segments)) : [head, tail]);
    const line = points.map(q => frame.project(q));
    return line.every(q => q.ok) ? line : null;
  }
  /** A part's weights for its shown shape (cached with the weight colours, cleared by painting). */
  function skinOf(p, mesh) {
    const key = `w${p.id}:skin`;
    let got = S.cache.get(key);
    // Kept with the shape it was worked out for, so an edited part gets fresh weights.
    if (got?.mesh !== mesh) { got = {mesh, skin: partWeights(model, mesh, p)}; S.cache.set(key, got); }
    return got.skin;
  }
  function setPosing(on) {
    S.posing = on;
    if (!on) S.pose = new Map();
    shownFrames = null; renderProps(); setStatus(); draw();
  }
  function resetPose() { S.pose = new Map(); shownFrames = null; draw(); renderProps(); }
  /** Turn a bone in the view plane by dragging, about its posed start (its children follow). */
  function poseDrag(d, p) {
    const pivot = frame.project(d.pivot);
    const angle = Math.atan2(p.y - pivot.y, p.x - pivot.x) - Math.atan2(d.start.y - pivot.y, d.start.x - pivot.x);
    // Screen Y points down, so a turn the pointer makes on screen is the opposite way about the view axis.
    S.pose = turnBone(model, d.pose, d.bone, axisAngle(frame.back, -angle));
    shownFrames = null; draw();
  }

  function drawBones(ctx) {
    for (const b of model.bones) {
      const line = boneLine(b); if (!line) continue;
      const a = line[0], c = line.at(-1), on = S.bones.has(b.id);
      ctx.strokeStyle = on ? VIEW_COLORS.boneSelected : VIEW_COLORS.bone; ctx.lineWidth = on ? 5 : 4; ctx.lineCap = 'round'; ctx.globalAlpha = S.mode === 'bones' ? 1 : .7;
      ctx.beginPath(); line.forEach((q, i) => i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)); ctx.lineJoin = 'round'; ctx.stroke();
      // A bendy bone's segments.
      ctx.fillStyle = VIEW_COLORS.boneHead;
      for (const q of line.slice(1, -1)) { ctx.beginPath(); ctx.arc(q.x, q.y, 1.6, 0, Math.PI * 2); ctx.fill(); }
      for (const [q, end] of [[a, 'head'], [c, 'tail']]) {
        ctx.fillStyle = on && (S.boneEnd === end || !S.boneEnd) ? VIEW_COLORS.boneSelected : VIEW_COLORS.boneHead;
        ctx.beginPath(); ctx.arc(q.x, q.y, end === 'head' ? 4.5 : 3.5, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
  }
  /** Preview of a loop cut: one line per cut across the ring. */
  function drawRing(ctx, ring, cuts = 1) {
    const p = activePart(); if (!p) return;
    const transform = M.objectTransform(p), closed = ring.length > 2 && M.edgeKey(...ring[0]) !== M.edgeKey(...ring.at(-1)) && sharesFace(p.mesh, ring[0], ring.at(-1));
    ctx.strokeStyle = VIEW_COLORS.ring; ctx.lineWidth = 2;
    for (let k = 1; k <= cuts; k++) {
      const f = k / (cuts + 1);
      ctx.beginPath();
      const pts = ring.map(([a, b]) => frame.project(transform(M.lerp(p.mesh.verts[a], p.mesh.verts[b], f))));
      pts.forEach((q, i) => i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y));
      if (closed) ctx.closePath();
      ctx.stroke();
    }
  }
  /** Whether two edges belong to one face (the two ends of a closed ring). */
  function sharesFace(mesh, e1, e2) { return mesh.faces.some(f => e1.every(v => f.v.includes(v)) && e2.every(v => f.v.includes(v))); }
  function drawBox(ctx, box) {
    ctx.strokeStyle = VIEW_COLORS.ring; ctx.setLineDash([4, 3]); ctx.lineWidth = 1;
    ctx.strokeRect(Math.min(box.x0, box.x1), Math.min(box.y0, box.y1), Math.abs(box.x1 - box.x0), Math.abs(box.y1 - box.y0)); ctx.setLineDash([]);
  }
  function drawPivot(ctx, m) {
    ctx.strokeStyle = VIEW_COLORS.ring; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(m.pivotScreen.x, m.pivotScreen.y); ctx.lineTo(m.mouse.x, m.mouse.y); ctx.stroke(); ctx.setLineDash([]);
    if (m.axis) {
      const a = frame.project(M.add(m.pivot, M.scale(m.axis, -50))), b = frame.project(M.add(m.pivot, M.scale(m.axis, 50)));
      if (a.ok && b.ok) { ctx.strokeStyle = m.axisColor; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
    }
  }
  function drawAxes(ctx, w, h) {
    const o = {x: 46, y: h - 46}, s = 26;
    for (const [axis, color, label] of [[[1, 0, 0], VIEW_COLORS.axisX, 'X'], [[0, 1, 0], '#3fa34d', 'Y'], [[0, 0, 1], VIEW_COLORS.axisZ, 'Z']]) {
      const x = M.dot(axis, frame.right), y = M.dot(axis, frame.up);
      ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(o.x, o.y); ctx.lineTo(o.x + x * s, o.y - y * s); ctx.stroke();
      ctx.fillStyle = color; ctx.font = '11px system-ui, sans-serif'; ctx.fillText(label, o.x + x * (s + 7) - 3, o.y - y * (s + 7) + 4);
    }
  }

  // ---------- modes and selection ----------
  function setMode(mode) {
    if (S.modal) cancelModal();
    if (mode === 'edit' && !activePart()) { toast(t("modeler.selectAPartToEdit")); return; }
    // Paint mode (texture-paint-ui.mjs) reads the textures' pictures on the way in and lets them go on the way out.
    if (S.mode === 'paint' && mode !== 'paint') {
      // The painted pictures keep showing until the model's own have loaded.
      for (const [id, picture] of texPaint.canvases()) { const entry = S.texImages.get(id); if (entry && !(entry.img.complete && entry.img.naturalWidth)) entry.fallback = picture; }
      texPaint.leave();
    }
    const entering = mode === 'paint' && S.mode !== 'paint';
    S.mode = mode; S.hover = null; S.connect = null;
    if (entering) texPaint.enter();
    if (mode === 'edit') S.verts = new Set();
    // Leaving the Bones tab puts every posed bone back.
    if (mode !== 'bones') { S.posing = false; S.pose = new Map(); }
    refresh();
  }
  function selectPart(id, extend = false) {
    // A choice of a swap set is shown when you pick it, so what you select is what you see.
    const picked = part(id), choice = picked && swapChoiceOf(model, picked); if (choice) showChoice(model, choice.key);
    if (extend) { if (S.parts.has(id)) S.parts.delete(id); else S.parts.add(id); } else S.parts = new Set([id]);
    S.active = S.parts.has(id) ? id : [...S.parts].at(-1) ?? null;
    if (S.mode === 'edit' && !extend) S.verts = new Set();
    refresh();
  }
  function selectAll() {
    if (S.mode === 'object') S.parts = S.parts.size === model.parts.length ? new Set() : new Set(model.parts.map(p => p.id));
    else if (S.mode === 'edit') { const p = activePart(); if (p) S.verts = S.verts.size === p.mesh.verts.length ? new Set() : new Set(p.mesh.verts.keys()); }
    else S.bones = S.bones.size === model.bones.length ? new Set() : new Set(model.bones.map(b => b.id));
    refresh();
  }

  /** Pick under the pointer in the current mode. Returns what was hit. */
  function pick(x, y) {
    if (S.mode === 'object') {
      const poly = pickPolygon(S.polys.filter(q => !part(q.item.partId)?.locked), x, y); if (poly) return {part: poly.item.partId};
      // Parts that are only traced lines so far: pick a line or point near the pointer.
      for (const p of model.parts) {
        if (p.visible === false || p.locked || hiddenBySwap(model, p) || (!p.mesh.edges?.length && !p.mesh.loose?.length)) continue;
        const transform = M.objectTransform(p), q = p.mesh.verts.map(v => frame.project(transform(v)));
        if ((p.mesh.edges ?? []).some(([a, b]) => q[a].ok && q[b].ok && segmentPixelDistance({x, y}, q[a], q[b]) < 6) || (p.mesh.loose ?? []).some(i => q[i].ok && Math.hypot(q[i].x - x, q[i].y - y) < 8)) return {part: p.id};
      }
      return null;
    }
    if (S.mode === 'bones') {
      let best = null;
      for (const b of model.bones) {
        const line = boneLine(b); if (!line) continue;
        const a = line[0], c = line.at(-1);
        for (const [q, end] of [[a, 'head'], [c, 'tail']]) { const d = Math.hypot(q.x - x, q.y - y); if (d < 9 && (!best || d < best.d)) best = {bone: b.id, end, d}; }
        const d = Math.min(...line.slice(1).map((q, i) => segmentPixelDistance({x, y}, line[i], q))); if (d < 7 && (!best || d + 3 < best.d)) best = {bone: b.id, end: null, d: d + 3};
      }
      return best;
    }
    const c = cage(); if (!c) return null;
    const {p, pts, visible, front} = c;
    if (S.selectMode === 'vert') {
      let best = null; pts.forEach((q, v) => { if (!q.ok || !visible[v]) return; const d = Math.hypot(q.x - x, q.y - y); if (d < 12 && (!best || d < best.d)) best = {verts: [v], d}; });
      return best;
    }
    if (S.selectMode === 'edge') {
      let best = null;
      for (const [key, fs] of M.edgeFaces(p.mesh)) { if (!S.xray && !fs.some(fi => front[fi])) continue; const [a, b] = M.keyVerts(key); if (!pts[a].ok || !pts[b].ok) continue;
        const d = segmentPixelDistance({x, y}, pts[a], pts[b]); if (d < 8 && (!best || d < best.d)) best = {verts: [a, b], edge: [a, b], d}; }
      for (const [a, b] of p.mesh.edges ?? []) { if (!pts[a].ok || !pts[b].ok) continue;
        const d = segmentPixelDistance({x, y}, pts[a], pts[b]); if (d < 8 && (!best || d < best.d)) best = {verts: [a, b], edge: [a, b], d}; }
      return best;
    }
    // Faces: the front-most face of the cage under the pointer.
    let best = null;
    p.mesh.faces.forEach((f, fi) => {
      if (!front[fi] && !S.xray) return;
      const poly = f.v.map(v => pts[v]); if (poly.some(q => !q.ok) || !insidePolygon(poly, x, y)) return;
      const z = poly.reduce((s, q) => s + q.z, 0) / poly.length;
      if (!best || z > best.z) best = {verts: f.v.slice(), face: fi, z};
    });
    return best;
  }
  /** The cage edge nearest the pointer, for loop cuts and loop selection
   * (`wires`: traced lines count too). */
  function pickEdge(x, y, {wires = false} = {}) {
    const c = cage(); if (!c) return null;
    let best = null;
    const consider = (a, b) => { if (!c.pts[a]?.ok || !c.pts[b]?.ok) return;
      const d = segmentPixelDistance({x, y}, c.pts[a], c.pts[b]); if (d < 14 && (!best || d < best.d)) best = {edge: [a, b], d}; };
    for (const [key, fs] of M.edgeFaces(c.p.mesh)) { if (!S.xray && !fs.some(fi => c.front[fi])) continue; consider(...M.keyVerts(key)); }
    if (wires) for (const [a, b] of c.p.mesh.edges ?? []) consider(a, b);
    return best?.edge ?? null;
  }

  function clickSelect(x, y, e) {
    const hit = pick(x, y);
    if (S.mode === 'object') {
      if (hit) selectPart(hit.part, e.shiftKey); else if (!e.shiftKey) { S.parts = new Set(); refresh(); }
      return;
    }
    if (S.mode === 'bones') {
      if (!hit) { if (!e.shiftKey) { S.bones = new Set(); S.boneEnd = null; } refresh(); return; }
      if (e.shiftKey) { if (S.bones.has(hit.bone)) S.bones.delete(hit.bone); else S.bones.add(hit.bone); S.boneEnd = null; }
      else { S.bones = new Set([hit.bone]); S.boneEnd = hit.end; }
      refresh(); return;
    }
    if (e.altKey) { const edge = pickEdge(x, y, {wires: true}); if (edge) { const loop = M.edgeLoop(activePart().mesh, edge); S.verts = e.shiftKey ? new Set([...S.verts, ...loop]) : loop; refresh(); } return; }
    if (!hit) { if (!e.shiftKey) S.verts = new Set(); refresh(); return; }
    const all = hit.verts.every(v => S.verts.has(v));
    if (e.shiftKey) { for (const v of hit.verts) all ? S.verts.delete(v) : S.verts.add(v); }
    else S.verts = new Set(hit.verts);
    refresh();
  }
  function boxSelect(box, extend) {
    const x0 = Math.min(box.x0, box.x1), x1 = Math.max(box.x0, box.x1), y0 = Math.min(box.y0, box.y1), y1 = Math.max(box.y0, box.y1);
    const inside = q => q.ok && q.x >= x0 && q.x <= x1 && q.y >= y0 && q.y <= y1;
    if (S.mode === 'edit') {
      const c = cage(); if (!c) return;
      const hits = new Set(); c.pts.forEach((q, v) => { if (inside(q) && c.visible[v]) hits.add(v); });
      if (S.selectMode === 'face') { const keep = M.facesFromVerts(c.p.mesh, hits); const verts = M.vertsFromFaces(c.p.mesh, keep); S.verts = extend ? new Set([...S.verts, ...verts]) : verts; }
      else S.verts = extend ? new Set([...S.verts, ...hits]) : hits;
    } else if (S.mode === 'object') {
      const hits = model.parts.filter(p => p.visible !== false && !p.locked && !hiddenBySwap(model, p) && evaluated(p).verts.some(v => inside(frame.project(v)))).map(p => p.id);
      S.parts = extend ? new Set([...S.parts, ...hits]) : new Set(hits); S.active = hits[0] ?? S.active;
    } else {
      const hits = model.bones.filter(b => inside(frame.project(b.head)) || inside(frame.project(b.tail))).map(b => b.id);
      S.bones = extend ? new Set([...S.bones, ...hits]) : new Set(hits); S.boneEnd = null;
    }
    refresh();
  }

  // ---------- transforms ----------
  /** World positions the transform moves, how to read and write them, and the pivot. */
  function transformTarget() {
    if (S.mode === 'object') {
      // Locked layers stay put.
      const parts = [...S.parts].map(part).filter(q => q && !q.locked); if (!parts.length) { if (S.parts.size) toast(t("modeler.partLocked")); return null; }
      const pivot = M.scale(parts.reduce((s, p) => M.add(s, p.position), [0, 0, 0]), 1 / parts.length);
      return {kind: 'parts', parts, start: parts.map(p => ({position: p.position.slice(), rotation: p.rotation.slice(), scale: p.scale.slice()})), pivot};
    }
    if (S.mode === 'edit') {
      const p = activePart(); if (!p || !S.verts.size) return null;
      const transform = M.objectTransform(p), verts = [...S.verts], world = verts.map(v => transform(p.mesh.verts[v]));
      const target = {kind: 'verts', part: p, verts, startMesh: p.mesh, objectMatrix: M.objectMatrix(p), pivot: M.scale(world.reduce((s, q) => M.add(s, q), [0, 0, 0]), 1 / world.length)};
      // Soft select: nearby points follow part of the way (measured in world space).
      if (S.soft) { target.points = p.mesh.verts.map(transform); target.selected = new Set(verts); target.soft = softOf(target); }
      return target;
    }
    // Bones: a picked end moves alone; whole bones move both ends. Joints shared with
    // connected bones (a child's head on this tail) move together.
    const points = [];
    for (const b of model.bones.filter(b => S.bones.has(b.id))) {
      const ends = S.bones.size === 1 && S.boneEnd ? [S.boneEnd] : ['head', 'tail'];
      for (const end of ends) {
        points.push({bone: b, end});
        for (const other of model.bones) {
          if (other === b) continue;
          if (end === 'tail' && other.parent === b.id && M.length(M.sub(other.head, b.tail)) < 1e-6) points.push({bone: other, end: 'head'});
          if (end === 'head' && b.parent === other.id && M.length(M.sub(other.tail, b.head)) < 1e-6) points.push({bone: other, end: 'tail'});
        }
      }
    }
    if (!points.length || refuseMerged(points.map(q => q.bone))) return null;
    const start = points.map(q => q.bone[q.end].slice());
    return {kind: 'bones', points, start, pivot: M.scale(start.reduce((s, q) => M.add(s, q), [0, 0, 0]), 1 / start.length)};
  }
  function startTransform(kind, {axis = null, axisName = '', mouse = S.pointer} = {}) {
    // Pose mode only turns bones for a look: their rest positions are edited with Pose off.
    if (S.mode === 'bones' && S.posing) { toast(t("modeler.poseLeaveToEdit")); return; }
    if (S.modal) return;
    S.refused = false;
    const target = transformTarget();
    if (!target) { if (S.refused) return; toast(S.mode === 'edit' ? t("modeler.selectSomethingFirst") : S.mode === 'bones' ? t("modeler.selectABoneFirst") : t("modeler.selectAPartFirst")); return; }
    const before = snapshot(), pivotScreen = frame.project(target.pivot);
    const m = mouse ?? {x: pivotScreen.x + 60, y: pivotScreen.y};
    S.modal = {kind, target, before, pivot: target.pivot, pivotScreen, start: {...m}, mouse: {...m}, axis, axisName, axisColor: VIEW_COLORS.ring};
    canvas.focus(); setStatus(); draw();
  }
  function startShear() {
    if (S.mode !== 'edit') { toast(t("modeler.shearEditOnly")); return; }
    startTransform('shear');
  }
  function drawSoftRadius(ctx, m) {
    const px = S.softRadius / frame.unitsPerPixel(m.pivot);
    if (!(px > 1) || !m.pivotScreen) return;
    ctx.save(); ctx.setLineDash([5, 4]); ctx.strokeStyle = VIEW_COLORS.ring; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.arc(m.pivotScreen.x, m.pivotScreen.y, px, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
  }
  function setAxis(name) {
    const m = S.modal; if (!m || !TRANSFORMS.includes(m.kind)) return;
    const axes = {X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1]}, colors = {X: VIEW_COLORS.axisX, Y: '#3fa34d', Z: VIEW_COLORS.axisZ};
    if (m.axisName === name) { m.axis = null; m.axisName = ''; } else { m.axis = axes[name]; m.axisName = name; m.axisColor = colors[name]; }
    applyTransform(); setStatus();
  }
  /** The world-space matrix of the current move, rotate or scale (pure). */
  /** The number typed during a move, rotate or scale (as in Blender: G Z 0.5,
   * R 90, S 1.5), or null while nothing parseable is typed. */
  const typedValue = m => { const v = m.typed ? Number(m.typed === '-' ? NaN : m.typed) : NaN; return Number.isFinite(v) ? v : null; };
  function modalMatrix(m, w = 1) {
    const dx = m.mouse.x - m.start.x, dy = m.mouse.y - m.start.y, typed = typedValue(m);
    // A typed value replaces the mouse: units along the locked axis (X when
    // none), degrees about the locked axis (the view's when none), or a factor.
    if (typed !== null) {
      if (m.kind === 'grab') return X.translation(M.scale(m.axis ?? [1, 0, 0], typed * w));
      if (m.kind === 'rotate') {
        const axis = m.axis ?? frame.back, angle = typed * Math.PI / 180;
        if (w === 1) { m.angle = angle; m.rotationAxis = axis; }
        return X.about(m.pivot, X.rotationAxis(axis, angle * w));
      }
      if (m.kind === 'shear') { if (w === 1) m.factor = typed; const along = m.axis ?? frame.right, by = Math.abs(M.dot(M.normalize(along), frame.up)) > .9 ? frame.right : frame.up; return X.about(m.pivot, X.shearing(along, by, typed * w)); }
      if (w === 1) m.factor = typed;
      const f = 1 + (typed - 1) * w;
      return X.about(m.pivot, m.axis ? X.scalingAlong(m.axis, f) : X.scaling([f, f, f]));
    }
    if (m.kind === 'shear') {
      // Slide along the locked axis (or the view's right) in proportion to height
      // in the view (or along the view's right when the axis is vertical).
      const along = m.axis ?? frame.right, by = Math.abs(M.dot(M.normalize(along), frame.up)) > .9 ? frame.right : frame.up;
      let k = dx / 120; if (m.snap) k = Math.round(k * 10) / 10;
      if (w === 1) m.factor = k;
      return X.about(m.pivot, X.shearing(along, by, k * w));
    }
    if (m.kind === 'grab') {
      let delta;
      if (m.axis) {
        const a = frame.project(m.pivot), b = frame.project(M.add(m.pivot, m.axis)), sx = b.x - a.x, sy = b.y - a.y, len2 = sx * sx + sy * sy;
        const u = frame.unitsPerPixel(m.pivot), full = 1 / u;
        // An axis pointing at the viewer barely moves on screen: drag up to push along it instead.
        if (Math.sqrt(len2) < full * .3) delta = M.scale(m.axis, (-dy + dx) * u * Math.sign(M.dot(m.axis, frame.back) || 1));
        else delta = M.scale(m.axis, (dx * sx + dy * sy) / len2);
      } else { const u = frame.unitsPerPixel(m.pivot); delta = M.add(M.scale(frame.right, dx * u), M.scale(frame.up, -dy * u)); }
      if (m.snap) delta = delta.map(v => Math.round(v / .05) * .05);
      return X.translation(M.scale(delta, w));
    }
    if (m.kind === 'rotate') {
      const a0 = Math.atan2(m.start.y - m.pivotScreen.y, m.start.x - m.pivotScreen.x), a1 = Math.atan2(m.mouse.y - m.pivotScreen.y, m.mouse.x - m.pivotScreen.x);
      let angle = -(a1 - a0);
      if (m.snap) angle = Math.round(angle / (Math.PI / 12)) * (Math.PI / 12);
      const axis = m.axis ? (M.dot(m.axis, frame.back) < 0 ? M.scale(m.axis, -1) : m.axis) : frame.back;
      if (w === 1) { m.angle = angle; m.rotationAxis = axis; }
      return X.about(m.pivot, X.rotationAxis(axis, angle * w));
    }
    const d0 = Math.max(4, Math.hypot(m.start.x - m.pivotScreen.x, m.start.y - m.pivotScreen.y)), d1 = Math.hypot(m.mouse.x - m.pivotScreen.x, m.mouse.y - m.pivotScreen.y);
    let f = d1 / d0; if (m.snap) f = Math.round(f * 10) / 10;
    if (w === 1) m.factor = f;
    f = 1 + (f - 1) * w;
    return X.about(m.pivot, m.axis ? X.scalingAlong(m.axis, f) : X.scaling([f, f, f]));
  }
  /** Apply the current move to what it acts on, always from the values it started with:
   * meshes get a new transformed copy (topology untouched), parts a new position,
   * rotation and size, bones new end points. */
  function applyTransform() {
    const m = S.modal, {target} = m, world = modalMatrix(m);
    if (target.kind === 'verts') {
      // Local edit matrix: into world, move, back into the part.
      const inverse = X.invert(target.objectMatrix), local = w => X.compose(inverse, w === 1 ? world : modalMatrix(m, w), target.objectMatrix);
      let mesh, moved = target.verts;
      if (target.soft?.size) {
        // Soft select: each nearby point gets the move scaled by its weight (weights rounded so matrices are shared).
        const full = local(1), shared = new Map(), matrices = new Map(target.verts.map(v => [v, full]));
        for (const [v, w] of target.soft) { const q = Math.round(w * 64) / 64; if (!q) continue; if (!shared.has(q)) shared.set(q, local(q)); matrices.set(v, shared.get(q)); }
        mesh = M.transformMeshEach(target.startMesh, matrices); moved = [...matrices.keys()];
      } else mesh = M.transformMesh(target.startMesh, local(1), target.verts);
      // Mirror clipping: the middle stays joined to the mirrored half.
      if (target.part.mirror && target.part.clip !== false) mesh = M.clipToMirror(target.startMesh, mesh, target.objectMatrix, moved);
      if (m.grown) M.faceViewerDuringMove(mesh, m.grown, localFacing(target.part));
      target.part.mesh = mesh;
      S.cache.delete(target.part.id);
    } else if (target.kind === 'bones') {
      target.points.forEach((q, i) => { q.bone[q.end] = [...X.transformPoint(world, target.start[i])]; });
    } else {
      target.parts.forEach((p, i) => {
        const s0 = target.start[i], before = X.fromTRS(s0.position, s0.rotation, s0.scale);
        if (m.kind === 'scale') {
          // Size stays in the part's own axes: the locked world axis picks the closest one.
          const local = m.axis ? [0, 1, 2].map(k => Math.abs(M.dot(X.transformDirection(X.eulerXYZ(s0.rotation), [0, 1, 2].map(j => j === k ? 1 : 0)), m.axis))) : null;
          const pick = local ? local.indexOf(Math.max(...local)) : -1;
          p.position = [...X.transformPoint(world, s0.position)];
          p.rotation = s0.rotation.slice();
          p.scale = s0.scale.map((v, k) => pick < 0 || k === pick ? v * m.factor : v);
        } else {
          const after = X.decomposeTRS(X.multiply(world, before));
          p.position = [...after.position]; p.rotation = [...after.rotation]; p.scale = s0.scale.slice();
        }
        S.cache.delete(p.id);
      });
    }
    draw();
  }
  function confirmModal() {
    const m = S.modal; if (!m) return;
    S.modal = null;
    if (m.kind === 'loopcut' || m.kind === 'box') { refresh(); return; }
    if (m.kind === 'knife') { S.modal = m; applyKnife(); return; }
    const edited = m.target?.part ?? m.part;
    if (edited) {
      try { m.after?.(); assertValidMesh(edited.mesh, m.kind === 'inset' ? 'Inset' : m.kind === 'bevel' ? 'Bevel' : 'This move'); }
      catch (error) { restore(m.before); refuse(error); return; }
    }
    S.undo.push(m.before); S.redo = []; S.cache.clear();
    // Inset and Bevel can be changed afterwards in the Adjust Last Operation panel, as in Blender.
    if (m.kind === 'inset') S.lastOp = {kind: 'inset', part: edited.id, sel: [...m.verts], before: m.before, params: {amount: m.amount},
      run: (p, sel, {amount}) => M.insetFaces(p.mesh, m.faces, Math.max(.01, Math.min(.99, amount)))};
    else if (m.kind === 'bevel') S.lastOp = {kind: m.points ? 'bevelPoints' : 'bevel', part: edited.id, sel: [...m.verts], before: m.before, params: {width: m.width, segments: m.segments},
      run: (p, sel, {width, segments}) => m.points ? M.bevelVerts(p.mesh, sel, {width: Math.max(1e-4, width)}) : M.bevelEdges(p.mesh, m.edges, {width: Math.max(1e-4, width), segments})};
    // Any other finished move ends the last operation's panel: changing it would undo the move.
    else S.lastOp = null;
    refresh();
  }
  /** Put what a transform acts on back where the transform found it. */
  function resetTarget(target) {
    if (target.kind === 'verts') { target.part.mesh = target.startMesh; S.cache.delete(target.part.id); }
    else if (target.kind === 'bones') target.points.forEach((q, i) => { q.bone[q.end] = target.start[i].slice(); });
    else target.parts.forEach((p, i) => { const s0 = target.start[i]; p.position = s0.position.slice(); p.rotation = s0.rotation.slice(); p.scale = s0.scale.slice(); S.cache.delete(p.id); });
  }
  /** G, R or S during a move, rotate or scale switches to that one, starting over from
   * where the selection began (as in Blender): E then S scales a fresh extrusion. */
  function switchTransform(kind) {
    const m = S.modal; if (!m || !TRANSFORMS.includes(m.kind) || m.tweak || m.kind === kind) return;
    resetTarget(m.target);
    S.modal = {...m, kind, start: {...m.mouse}, axis: null, axisName: '', snap: false, factor: undefined, angle: undefined, typed: ''};
    applyTransform(); setStatus();
  }
  function cancelModal() {
    const m = S.modal; if (!m) return;
    // Cancelling an extrusion's move keeps the new geometry where it was made (as in Blender).
    if (m.keep && m.target) { resetTarget(m.target); confirmModal(); toast(t("modeler.extrudeKept")); return; }
    // Cancelling the slide after a loop cut keeps the cut, in the middle (as in Blender).
    if (m.kind === 'loopslide') { m.t = .5; applyLoopSlide({follow: false}); confirmModal(); return; }
    S.modal = null;
    if (m.before) { const pointer = S.pointer; restore(m.before); S.pointer = pointer; }
    else refresh();
  }

  // ---------- edit operations ----------
  const editPart = () => { const p = activePart(); if (!p) toast(t("modeler.selectAPartToEdit")); return p; };
  function selectedFaces(p) { return M.facesFromVerts(p.mesh, S.verts); }
  function extrude() {
    if (S.mode === 'bones') return extrudeBone();
    const p = editPart(); if (!p || S.mode !== 'edit') return;
    const faces = selectedFaces(p), before = snapshot();
    let normal = null;
    let grown = null, traced = false, lone = null;
    if (faces.size) {
      normal = M.regionNormal(p.mesh, faces); lone = M.aloneFaces(p.mesh, faces);
      if (attempt(() => { S.verts = M.extrudeFaces(p.mesh, faces); return true; }) !== true) return;
    }
    else {
      // Open border edges and traced wires extrude into quads; an edge between two faces would get a third (rule H5).
      const uses = M.edgeFaces(p.mesh), edges = M.edgesFromVerts(p.mesh, S.verts).filter(([a, b]) => (uses.get(M.edgeKey(a, b))?.length ?? 0) <= 1);
      if (edges.length) {
        const count = p.mesh.faces.length;
        if (attempt(() => { S.verts = M.extrudeEdges(p.mesh, edges, {color: paintColor(p)}); return true; }) !== true) return;
        grown = new Set(p.mesh.faces.map((_, i) => i).filter(i => i >= count));
      } else if (S.verts.size) {
        // Single points (tracing): each pulls out a new point joined by a line.
        if (attempt(() => { S.verts = M.extrudePoints(p.mesh, S.verts); return true; }) !== true) return;
        traced = true;
      } else { toast(t("modeler.selectFacesOrEdgesToExtrude")); return; }
    }
    S.cache.delete(p.id);
    // Then move the new part along its normal (or freely for edges).
    const world = normal ? M.normalize(M.sub(M.objectTransform(p)(normal), M.objectTransform(p)([0, 0, 0]))) : null;
    startTransform('grab', {axis: world, axisName: world ? t("modeler.normal") : ''});
    if (S.modal) {
      // Faces and edges stay extruded if the move is cancelled (so E, right-click, S works as
      // in Blender); a traced point would sit on top of the old one, so that is undone instead.
      S.modal.before = before; S.modal.keep = !traced;
      // Quads grown from traced lines face the viewer once they have their shape.
      if (grown?.size) { S.modal.grown = grown; S.modal.after = () => M.orientWireFaces(p.mesh, grown, localFacing(p)); }
      // A lone plane pulled against its side makes a solid inside out: turned round once it has its shape.
      if (lone?.size) S.modal.after = () => M.turnSolidOutward(p.mesh, lone);
      // Faces pulled straight toward you don't change on screen: say how to grow a ring instead.
      if (world && Math.abs(M.dot(world, frame.back)) > .97) toast(t("modeler.extrudeTowardYou"));
    }
  }
  /** Toward the viewer, in a part's own space (flipped for mirrored parts, whose faces evaluate reversed). */
  function localFacing(p) {
    const transform = M.objectTransform(p), centre = transform(M.centroid(p.mesh, S.verts.size ? S.verts : new Set(p.mesh.verts.map((_, i) => i))));
    const dir = X.transformDirection(X.invert(M.objectMatrix(p)), frame.toEye(centre));
    return M.scale(M.normalize([...dir]), M.objectMirrors(p) ? -1 : 1);
  }
  /** New faces take the part's main colour. */
  const paintColor = p => p.mesh.faces[0]?.c ?? 0;
  /** The point under the screen position `pt`, on the plane facing the viewer through `through` (world). */
  function screenToWorld(pt, through) {
    const at = frame.project(through), u = frame.unitsPerPixel(through);
    return M.add(through, M.add(M.scale(frame.right, (pt.x - at.x) * u), M.scale(frame.up, -(pt.y - at.y) * u)));
  }
  /** Ctrl+click (Blender's extrude to cursor): a new point where you click, joined to the one selected point. */
  function addPointAt(pt) {
    const p = editPart(); if (!p || S.mode !== 'edit') return;
    if (S.verts.size > 1) { toast(t("modeler.ctrlClickFromOnePoint")); return; }
    const from = S.verts.size ? [...S.verts][0] : null, transform = M.objectTransform(p);
    // Ctrl+click on a point instead of empty space joins to it, as the pen tool closes a shape on its first point.
    const onto = from !== null ? pointAt(pt.x, pt.y) : null;
    if (onto !== null && onto !== from) { joinPoints(p, from, onto); return; }
    const through = from !== null ? transform(p.mesh.verts[from]) : transform([0, 0, 0]);
    const local = M.objectInverse(p)(screenToWorld(pt, through));
    commit(() => {
      let at = local;
      // Mirrored parts: a point can't cross the middle line.
      if (p.mirror && p.clip !== false && M.objectTransform(p)(at)[0] < 0) at = M.objectInverse(p)([0, ...M.objectTransform(p)(at).slice(1)]);
      const k = M.addPoint(p.mesh, at, from);
      S.verts = new Set([k]); S.cache.delete(p.id);
    });
  }
  /** Bridge: fill between two selected lines of edges. */
  /** Blender's "Adjust Last Operation": an edit whose settings can still be
   * changed in the Edit panel; each change redoes it from the state before it.
   * `run(part, selection, params)` makes the edit and returns the new selection,
   * or {verts, params} when it settles a setting itself (Grid fill's span). */
  function adjustable(kind, params, run) {
    const p = editPart(); if (!p || S.mode !== 'edit') return;
    const sel = [...S.verts], before = snapshot();
    const done = commit(() => { const r = run(p, new Set(sel), params); S.verts = r.verts ?? r; S.cache.delete(p.id); return r.params ?? params; });
    if (done) S.lastOp = {kind, part: p.id, sel, before, params: {...done}, run};
    renderProps();
  }
  function redoLast(key, value) {
    const g = S.lastOp; if (!g) return;
    const after = snapshot(); restore(g.before);
    const p = part(g.part), params = {...g.params, [key]: value};
    try { const r = g.run(p, new Set(g.sel), params); S.verts = r.verts ?? r; g.params = r.params ?? params; S.cache.delete(p.id); S.redo = []; touch(p.id); if (g.kind.startsWith('add-')) { S.parts = new Set([p.id]); S.active = p.id; } }
    catch (error) { restore(after); refuse(error); }
    S.lastOp = g; renderProps();
  }
  // The settings each adjustable edit shows, as Blender's Adjust Last Operation panel does.
  const LAST_OP_FIELDS = {
    grid: g => [['span', t("modeler.gridSpan"), {step: 1, min: 1, max: Math.max(1, g.sel.length / 2 - 1), whole: true}], ['offset', t("modeler.gridOffset"), {step: 1, whole: true}]],
    smooth: () => [['factor', t("modeler.smoothFactor"), {step: .05, min: -1, max: 1}], ['repeat', t("modeler.smoothRepeat"), {step: 1, min: 1, max: 100, whole: true}]],
    holes: () => [['sides', t("modeler.holeSides"), {step: 1, min: 0, max: 1000, whole: true}]],
    quads: () => [['faceAngle', t("modeler.quadFaceAngle"), {step: 5, min: 0, max: 180}], ['shapeAngle', t("modeler.quadShapeAngle"), {step: 5, min: 0, max: 180}]],
    inset: () => [['amount', t("modeler.insetAmount"), {step: .02, min: .01, max: .99}]],
    bevel: () => [['width', t("modeler.bevelWidth"), {step: .005, min: .0001, max: 100}], ['segments', t("modeler.bevelSegments"), {step: 1, min: 1, max: 12, whole: true}]],
    bevelPoints: () => [['width', t("modeler.bevelWidth"), {step: .005, min: .0001, max: 100}]],
    wrap: () => [['offset', t("modeler.wrapOffset"), {step: .005, min: -1, max: 1}], ['project', t("modeler.wrapMode"), {choices: [['nearest', t("modeler.wrapNearest")], ['view', t("modeler.wrapView")]]}]],
  };
  // Add Mesh: each shape's settings (primitives.mjs PRIMITIVE_SETTINGS).
  const FILL_CHOICES = () => [['ngon', t("modeler.fillNgon")], ['fan', t("modeler.fillFan")], ['none', t("modeler.fillNothing")]];
  for (const [kind, {settings}] of Object.entries(PRIMITIVE_SETTINGS)) {
    LAST_OP_FIELDS[`add-${kind}`] = () => settings.map(([key, type, , min, max]) => [key, t(`modeler.addSetting.${key}${key === 'fill' && kind !== 'circle' ? 'Cap' : ''}`),
      type === 'fill' ? {choices: FILL_CHOICES()} : type === 'whole' ? {step: 1, min, max, whole: true} : {step: .05, min, max}]);
  }
  const LAST_OP_NAMES = {grid: "modeler.gridFill", smooth: "modeler.smoothVerts", holes: "modeler.fillHoles", quads: "modeler.trisToQuads", wrap: "modeler.shrinkwrap", inset: "modeler.inset", bevel: "modeler.bevel", bevelPoints: "modeler.bevel"};
  function lastOpPanel(p) {
    const g = S.lastOp; if (!g || g.part !== p.id || !LAST_OP_FIELDS[g.kind]) return null;
    const name = g.kind.startsWith('add-') ? t("modeler.addShape", {shape: p.name}) : t(LAST_OP_NAMES[g.kind]);
    return el('div', {class: 'modeler-last-op'}, [el('span', {class: 'modeler-hint', text: name}),
      ...LAST_OP_FIELDS[g.kind](g).map(([key, label, spec]) => spec.choices ? el('label', {class: 'modeler-field modeler-wide'}, [el('span', {text: label}),
        el('select', {onchange: e => redoLast(key, e.target.value)}, spec.choices.map(([value, text]) => el('option', {value, text, selected: g.params[key] === value})))]) : field(label, g.params[key], v => {
        let value = Math.max(spec.min ?? -Infinity, Math.min(spec.max ?? Infinity, v)); if (spec.whole) value = Math.round(value);
        redoLast(key, value);
      }, spec))]);
  }
  /** Grid Fill (Blender's Face > Grid Fill): fill the selected closed ring with quads. */
  function gridFillSelected() {
    adjustable('grid', {span: 0, offset: 0}, (p, sel, {span, offset}) => { const r = M.gridFill(p.mesh, sel, {span, offset, color: paintColor(p), facing: localFacing(p)}); return {verts: r.verts, params: {span: r.span, offset}}; });
  }
  /** Vertex > Smooth Vertices: relax the selection (Factor and Repeat adjustable after). */
  const smoothSelected = () => adjustable('smooth', {factor: .5, repeat: 1}, (p, sel, params) => M.smoothVerts(p.mesh, sel, params));
  /** Face > Fill Holes: close holes touching the selection with up to Sides corners. */
  const fillHolesSelected = () => adjustable('holes', {sides: 4}, (p, sel, params) => M.fillHoles(p.mesh, sel, params));
  /** Face > Tris to Quads (Alt+J). */
  const trisToQuadsSelected = () => adjustable('quads', {faceAngle: 40, shapeAngle: 40}, (p, sel, params) => M.trisToQuads(p.mesh, M.facesFromVerts(p.mesh, sel), params));
  /** Face > Triangulate Faces (Ctrl+T). */
  const triangulateSelected = () => { const p = editPart(); if (!p || S.mode !== 'edit') return; commit(() => { S.verts = M.triangulateFaces(p.mesh, M.facesFromVerts(p.mesh, S.verts)); S.cache.delete(p.id); }); };
  /** Face > Poke Faces. */
  const pokeSelected = () => { const p = editPart(); if (!p || S.mode !== 'edit') return; commit(() => { S.verts = M.pokeFaces(p.mesh, M.facesFromVerts(p.mesh, S.verts)); S.cache.delete(p.id); }); };
  /** Shrinkwrap, applied once: press the selected points onto the other visible
   * parts (hair or clothes onto a head or body), Offset out. Nearest takes the
   * closest surface point; Along view casts from the eye through each point as
   * the view stood when the tool ran, so a shape drawn in Front view lands
   * where it is seen (Blender's Project mode). */
  const shrinkwrapSelected = () => {
    const f = frame ?? cameraFrame(S.camera, 1, 1), eye = f.eye.slice(), back = f.back.slice(), ortho = f.ortho;
    const ray = p => ortho ? {origin: M.add(p, M.scale(back, 1e3)), direction: M.scale(back, -1)} : {origin: eye, direction: M.sub(p, eye)};
    adjustable('wrap', {offset: .005, project: 'nearest'}, (p, sel, {offset, project}) => {
      const others = model.parts.filter(q => q.id !== p.id && q.visible !== false && q.mesh.faces.length).map(q => evaluatePart(q));
      const to = M.objectTransform(p), inverse = X.invert(M.objectMatrix(p)), pick = [...sel];
      const moved = M.shrinkwrapPoints(pick.map(v => to(p.mesh.verts[v])), others, offset, {ray: project === 'view' ? ray : null});
      const mesh = M.cloneMesh(p.mesh); pick.forEach((v, i) => { mesh.verts[v] = [...X.transformPoint(inverse, moved[i])]; });
      assertValidMesh(mesh, 'Shrinkwrap'); p.mesh = mesh;
      return new Set(pick);
    });
  };
  function bridgeSelected() {
    const p = editPart(); if (!p || S.mode !== 'edit') return;
    commit(() => { const made = M.bridge(p.mesh, S.verts, {color: paintColor(p), facing: localFacing(p)}); S.cache.delete(p.id); toast(t("modeler.bridged", {count: made.size})); });
  }
  function startInset() {
    const p = editPart(); if (!p || S.mode !== 'edit') return;
    const faces = selectedFaces(p); if (!faces.size) { toast(t("modeler.selectFacesFirst")); return; }
    const before = snapshot(), original = M.cloneMesh(p.mesh), verts = new Set(S.verts);
    const pivot = M.objectTransform(p)(M.centroid(p.mesh, S.verts)), pivotScreen = frame.project(pivot), mouse = S.pointer ?? {x: pivotScreen.x + 80, y: pivotScreen.y};
    S.modal = {kind: 'inset', before, original, faces, verts, pivot, pivotScreen, start: {...mouse}, mouse: {...mouse}, part: p};
    applyInset(); setStatus();
  }
  function applyInset() {
    const m = S.modal, d0 = Math.max(4, Math.hypot(m.start.x - m.pivotScreen.x, m.start.y - m.pivotScreen.y)), d1 = Math.hypot(m.mouse.x - m.pivotScreen.x, m.mouse.y - m.pivotScreen.y);
    const amount = Math.max(.02, Math.min(.95, .25 + (1 - d1 / d0) * .7));
    // Each pointer move insets a fresh copy of the starting mesh.
    const mesh = M.cloneMesh(m.original);
    try { S.verts = M.insetFaces(mesh, m.faces, amount); m.amount = amount; }
    catch (error) { cancelModal(); refuse(error); return; }
    m.part.mesh = mesh; S.cache.delete(m.part.id); draw();
  }
  /** Ctrl+B (edges) or Ctrl+Shift+B (points), as in Blender: move the mouse away from
   * the selection to widen the bevel, scroll for more segments, click or Enter to keep. */
  function startBevel(points = false) {
    const p = editPart(); if (!p || S.mode !== 'edit') return;
    if (!S.verts.size) { toast(t(points ? "modeler.selectPointsToBevel" : "modeler.selectEdgesToBevel")); return; }
    const edges = M.edgesFromVerts(p.mesh, S.verts);
    if (!points && !edges.length) { toast(t("modeler.selectEdgesToBevel")); return; }
    const before = snapshot(), original = M.cloneMesh(p.mesh), verts = new Set(S.verts), tr = M.objectTransform(p);
    const pivot = tr(M.centroid(p.mesh, S.verts)), pivotScreen = frame.project(pivot), mouse = S.pointer ?? {x: pivotScreen.x + 80, y: pivotScreen.y};
    // Pixels per model unit at the selection, so the width follows the mouse at any zoom.
    const right = frame.project(M.add(pivot, M.scale(frame.right, .1)));
    const perUnit = Math.max(1, Math.hypot(right.x - pivotScreen.x, right.y - pivotScreen.y) / .1 / Math.max(1e-6, Math.abs(p.scale?.[0] ?? 1)));
    S.modal = {kind: 'bevel', points, edges, before, original, verts, pivot, pivotScreen, start: {...mouse}, mouse: {...mouse}, part: p, perUnit, segments: 1, width: 0};
    applyBevel(); setStatus();
  }
  function applyBevel() {
    const m = S.modal, d0 = Math.hypot(m.start.x - m.pivotScreen.x, m.start.y - m.pivotScreen.y), d1 = Math.hypot(m.mouse.x - m.pivotScreen.x, m.mouse.y - m.pivotScreen.y);
    m.width = Math.max(.002, (d1 - d0) / m.perUnit + .02);
    const mesh = M.cloneMesh(m.original);
    try { S.verts = m.points ? M.bevelVerts(mesh, m.verts, {width: m.width}) : M.bevelEdges(mesh, m.edges, {width: m.width, segments: m.segments}); }
    catch (error) { cancelModal(); refuse(error); return; }
    m.part.mesh = mesh; S.cache.delete(m.part.id); setStatus(); draw();
  }
  /** K (Blender's Knife): click points on edges, corners or anywhere on a face; the cut
   * follows the line between them across the faces (it starts and ends on an edge or a
   * corner). Ctrl snaps to the middle of an edge. Enter or
   * Space cuts, Esc or right-click cancels, Backspace removes the last point. */
  function startKnife() {
    const p = editPart(); if (!p || S.mode !== 'edit') return;
    if (!p.mesh.faces.length) { toast(t("modeler.knifeNeedsFaces")); return; }
    S.modal = {kind: 'knife', before: snapshot(), part: p, path: [], hover: null};
    setStatus(); draw();
  }
  function knifeSnap(x, y, middle = false) {
    const c = cage(); if (!c) return null;
    let best = null;
    c.pts.forEach((q, v) => { if (!q.ok || !c.visible[v] || !c.p.mesh.faces.some(f => f.v.includes(v))) return; const d = Math.hypot(q.x - x, q.y - y); if (d < 10 && (!best || d < best.d)) best = {v, d}; });
    if (best) return {v: best.v, local: c.p.mesh.verts[best.v].slice()};
    const edge = pickEdge(x, y); if (!edge) return faceSpot(c, x, y);
    const [a, b] = edge, A = c.pts[a], B = c.pts[b], L = (B.x - A.x) ** 2 + (B.y - A.y) ** 2;
    let t = L > 1e-9 ? Math.max(0, Math.min(1, ((x - A.x) * (B.x - A.x) + (y - A.y) * (B.y - A.y)) / L)) : .5;
    if (middle) t = .5;
    return {edge, t, local: M.lerp(c.p.mesh.verts[a], c.p.mesh.verts[b], t)};
  }
  /** The spot on a face under the pointer (the nearest face that shows), for the knife: {face, local}. */
  function faceSpot(c, x, y) {
    let best = null;
    c.p.mesh.faces.forEach((face, fi) => {
      if (!c.front[fi] && !S.xray) return;
      // Corners in the order the drawn triangles fan out, so the cut lands on the surface you see.
      const f = {v: M.fanCorners(c.p.mesh.verts, face.v).map(k => face.v[k])};
      const pts = f.v.map(v => c.pts[v]); if (pts.some(q => !q.ok)) return;
      for (let i = 1; i + 1 < f.v.length; i++) {
        const a = pts[0], b = pts[i], d3 = pts[i + 1], d = (b.y - d3.y) * (a.x - d3.x) + (d3.x - b.x) * (a.y - d3.y);
        if (Math.abs(d) < 1e-9) continue;
        const u = ((b.y - d3.y) * (x - d3.x) + (d3.x - b.x) * (y - d3.y)) / d, v = ((d3.y - a.y) * (x - d3.x) + (a.x - d3.x) * (y - d3.y)) / d, w = 1 - u - v;
        if (u < -1e-4 || v < -1e-4 || w < -1e-4) continue;
        const z = a.z * u + b.z * v + d3.z * w; if (best && z <= best.z) break;
        const [A, B, C] = [c.p.mesh.verts[f.v[0]], c.p.mesh.verts[f.v[i]], c.p.mesh.verts[f.v[i + 1]]];
        best = {face: fi, z, local: [0, 1, 2].map(k => A[k] * u + B[k] * v + C[k] * w)};
        break;
      }
    });
    return best && {face: best.face, local: best.local};
  }
  function applyKnife() {
    const m = S.modal, p = m.part, tr = M.objectTransform(p);
    S.modal = null;
    if (m.path.length < 2) { restore(m.before); toast(t("modeler.knifeNeedsTwo")); return; }
    try { S.verts = M.knife(p.mesh, m.path.map(({v, edge, t: at, face, local}) => v !== undefined ? {v} : face !== undefined ? {face, at: local.slice()} : {edge, t: at}), v => frame.project(tr(v))); }
    catch (error) { restore(m.before); refuse(error); return; }
    S.selectMode = 'vert'; S.lastOp = null; S.undo.push(m.before); S.redo = []; S.cache.delete(p.id); refresh();
  }
  function drawKnife(ctx) {
    const m = S.modal, tr = M.objectTransform(m.part), pts = m.path.map(q => frame.project(tr(q.local)));
    const end = m.hover ? frame.project(tr(m.hover.local)) : S.pointer;
    ctx.save(); ctx.lineWidth = 2; ctx.strokeStyle = '#d6336c'; ctx.fillStyle = '#d6336c';
    ctx.beginPath(); pts.forEach((q, i) => i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)); if (pts.length && end) ctx.lineTo(end.x, end.y); ctx.stroke();
    for (const q of pts) { ctx.beginPath(); ctx.arc(q.x, q.y, 4, 0, Math.PI * 2); ctx.fill(); }
    if (m.hover && end) { ctx.beginPath(); ctx.arc(end.x, end.y, 5, 0, Math.PI * 2); ctx.stroke(); }
    ctx.restore();
  }
  /** Click during Ctrl+R: cut, then (for a single cut) slide it until the next click. */
  function placeLoopCut(edge, cuts) {
    const part = activePart();
    S.modal = null; S.hover = null;
    if (!edge || !part) { refresh(); return; }
    if (cuts > 1) { commit(() => { S.verts = M.loopCut(part.mesh, edge, .5, cuts); S.cache.delete(part.id); }); return; }
    const before = snapshot(), original = M.cloneMesh(part.mesh);
    if (attempt(() => { S.verts = M.loopCut(part.mesh, edge, .5); return true; }) !== true) return;
    S.cache.delete(part.id);
    S.modal = {kind: 'loopslide', part, original, edge, before, t: .5, start: {...S.pointer}, mouse: {...S.pointer}};
    setStatus(); refresh();
  }
  /** Where along the cut edge the pointer is (0 at its first point, 1 at its second). */
  function edgeFraction(part, mesh, [a, b], mouse) {
    const transform = M.objectTransform(part), pa = frame.project(transform(mesh.verts[a])), pb = frame.project(transform(mesh.verts[b]));
    const dx = pb.x - pa.x, dy = pb.y - pa.y, len2 = dx * dx + dy * dy;
    return len2 < 1 ? .5 : ((mouse.x - pa.x) * dx + (mouse.y - pa.y) * dy) / len2;
  }
  /** Slide the new loop: it starts in the middle and follows the pointer along the edges. */
  function applyLoopSlide({follow = true} = {}) {
    const m = S.modal; if (!m) return;
    if (follow) m.t = Math.max(.02, Math.min(.98, .5 + edgeFraction(m.part, m.original, m.edge, m.mouse) - edgeFraction(m.part, m.original, m.edge, m.start)));
    const mesh = M.cloneMesh(m.original);
    try { S.verts = M.loopCut(mesh, m.edge, m.t); } catch (error) { cancelModal(); refuse(error); return; }
    m.part.mesh = mesh; S.cache.delete(m.part.id); setStatus(); draw();
  }
  /** G G: slide the selected points along their edges instead of moving them freely. */
  function startEdgeSlide() {
    const m = S.modal, {target} = m;
    resetTarget(target);
    const neighbours = M.slideNeighbours(target.startMesh, new Set(target.verts));
    if (![...neighbours.values()].some(list => list.length)) { toast(t("modeler.nothingToSlideAlong")); applyTransform(); return; }
    S.modal = {kind: 'slide', target, part: target.part, neighbours, before: m.before, after: m.after, keep: m.keep, start: {...m.mouse}, mouse: {...m.mouse}, f: 0};
    applyEdgeSlide(); setStatus();
  }
  /** Each point slides toward the neighbour lying most in the pointer's direction,
   * all by the same share of their edges. */
  function applyEdgeSlide() {
    const m = S.modal, {target} = m, mesh = target.startMesh, transform = M.objectTransform(target.part);
    const dx = m.mouse.x - m.start.x, dy = m.mouse.y - m.start.y, len = Math.hypot(dx, dy);
    const toward = new Map(); let along = 0, total = 0;
    if (len > 2) {
      const screen = new Map();
      const at = v => { if (!screen.has(v)) screen.set(v, frame.project(transform(mesh.verts[v]))); return screen.get(v); };
      for (const [v, list] of m.neighbours) {
        let best = null;
        for (const n of list) {
          const a = at(v), b = at(n), ex = b.x - a.x, ey = b.y - a.y, el = Math.hypot(ex, ey); if (el < 1) continue;
          const cos = (ex * dx + ey * dy) / (el * len);
          if (cos > 0 && (!best || cos > best.cos)) best = {n, cos, el};
        }
        if (best) { toward.set(v, best.n); along += best.cos * len; total += best.el; }
      }
    }
    m.f = total ? Math.max(0, Math.min(1, along / total)) : 0;
    let out = M.slideMesh(mesh, toward, m.f);
    if (target.part.mirror && target.part.clip !== false) out = M.clipToMirror(mesh, out, target.objectMatrix, [...toward.keys()]);
    target.part.mesh = out; S.cache.delete(target.part.id); setStatus(); draw();
  }
  function startLoopCut() {
    const p = editPart(); if (!p || S.mode !== 'edit') return;
    S.modal = {kind: 'loopcut', ring: null, cuts: 1}; setStatus(); draw();
  }
  function subdivide() { const p = editPart(); if (!p) return; const faces = selectedFaces(p); if (!faces.size) { toast(t("modeler.selectFacesFirst")); return; } commit(() => { S.verts = M.subdivideFaces(p.mesh, faces); S.cache.delete(p.id); }); }
  /** Soft-select weights for a move: by straight distance, or along the mesh (Connected only). */
  const softOf = target => M.softWeights(target.points, target.selected, S.softRadius, S.softFalloff, {connected: S.softConnected ? target.startMesh : null});
  /** Blender's M menu: At Center, At First, At Last, Collapse, By Distance. */
  function merge(anchor = null) {
    const p = editPart(); if (!p) return;
    const item = (label, fn) => el('button', {type: 'button', class: 'modeler-menu-item', onclick: () => { closePopover(); fn(); }}, label);
    popover(anchor ?? pointerAnchor(), [
      item(t("modeler.mergeAtCenter"), () => mergeAt('center')), item(t("modeler.mergeAtFirst"), () => mergeAt('first')), item(t("modeler.mergeAtLast"), () => mergeAt('last')),
      item(t("modeler.mergeCollapse"), () => mergeAt('collapse')), item(t("modeler.mergeByDistance"), () => mergeAt('distance'))]);
  }
  function mergeAt(how) {
    const p = editPart(); if (!p) return;
    if (how === 'distance') { commit(() => { const n = M.mergeByDistance(p.mesh, .001, S.verts.size > 1 ? S.verts : null); S.verts = new Set(); S.cache.delete(p.id); toast(t("modeler.mergedCount", {count: n})); }); return; }
    if (S.verts.size < 2) { toast(t("modeler.selectTwoOrMoreVertices")); return; }
    const order = [...S.verts], at = how === 'first' ? p.mesh.verts[order[0]] : how === 'last' ? p.mesh.verts[order.at(-1)] : undefined;
    commit(() => {
      try { S.verts = how === 'collapse' ? M.collapseVerts(p.mesh, S.verts) : M.mergeVerts(p.mesh, S.verts, at?.slice()); }
      catch (error) {
        // Merging along the edge of a closed piece would give an edge three or four faces: say how to connect them instead.
        if (error instanceof TopologyError && error.result.errors.some(e => e.rule === 'H5')) throw Object.assign(new RangeError(t("modeler.mergeClosedPieces")), {modelerMessage: true});
        throw error;
      }
      S.cache.delete(p.id);
    });
  }
  /** A menu opened by a key shows up under the mouse, as in Blender. */
  function pointerAnchor() {
    const box = canvas.getBoundingClientRect(), x = box.left + (S.pointer?.x ?? box.width / 2), y = box.top + (S.pointer?.y ?? box.height / 2);
    return {getBoundingClientRect: () => ({left: x, right: x, top: y, bottom: y})};
  }
  /** Ctrl+X: dissolve what the select mode picks (points, edges or faces), keeping the surface. */
  function dissolve() {
    const p = editPart(); if (!p) return;
    if (!S.verts.size) { toast(t("modeler.selectSomethingToDissolve")); return; }
    const mesh = p.mesh, faces = selectedFaces(p);
    commit(() => {
      if (S.selectMode === 'face' && faces.size) S.verts = M.dissolveFaces(mesh, faces);
      else if (S.selectMode === 'edge') { M.dissolveEdges(mesh, M.edgesFromVerts(mesh, S.verts)); S.verts = new Set(); }
      else { M.dissolveVerts(mesh, S.verts); S.verts = new Set(); }
      S.cache.delete(p.id);
    });
  }
  function fill() {
    const p = editPart(); if (!p) return;
    if (S.verts.size < 2) { toast(t("modeler.selectTwoOrMorePoints")); return; }
    // Two points: a line between them. Three or more: a face (a traced ring keeps its order).
    commit(() => { M.fillVerts(p.mesh, S.verts, paintColor(p), {facing: localFacing(p)}); S.cache.delete(p.id); });
  }
  function duplicateSelected() {
    const p = editPart(); if (!p) return; const faces = selectedFaces(p);
    if (!faces.size && !S.verts.size) { toast(t("modeler.selectFacesFirst")); return; }
    const before = snapshot(); if (attempt(() => { S.verts = faces.size ? M.duplicateFaces(p.mesh, faces) : M.duplicatePoints(p.mesh, S.verts); return true; }) !== true) return;
    S.cache.delete(p.id); startTransform('grab'); if (S.modal) S.modal.before = before;
  }
  /** V (Blender's Rip): tear the surface open along the selected edges; the side
   * nearer the mouse comes away and follows the mouse. */
  function ripSelected() {
    const p = editPart(); if (!p || S.mode !== 'edit') return;
    const edges = M.edgesFromVerts(p.mesh, S.verts);
    if (!edges.length) { toast(t("modeler.ripHint")); return; }
    const sides = M.ripSides(p.mesh, edges), tr = M.objectTransform(p);
    let side = 'left';
    if (sides && S.pointer) {
      const near = set => { let best = Infinity; for (const fi of set) { const q = frame.project(tr(M.faceCenter(p.mesh, p.mesh.faces[fi]))); if (q.ok) best = Math.min(best, Math.hypot(q.x - S.pointer.x, q.y - S.pointer.y)); } return best; };
      side = near(sides.right) < near(sides.left) ? 'right' : 'left';
    }
    const before = snapshot();
    if (attempt(() => { S.verts = M.rip(p.mesh, edges, side); return true; }) !== true) return;
    S.cache.delete(p.id); startTransform('grab'); if (S.modal) S.modal.before = before;
  }
  function separate() {
    const p = editPart(); if (!p) return; const faces = selectedFaces(p); if (!faces.size) { toast(t("modeler.selectFacesFirst")); return; }
    commit(() => {
      const mesh = {verts: p.mesh.verts.map(v => v.slice()), faces: [...faces].map(fi => ({v: p.mesh.faces[fi].v.slice(), c: p.mesh.faces[fi].c}))};
      M.cleanup(mesh); assertValidMesh(mesh, 'Separate'); M.deleteFaces(p.mesh, faces);
      const created = addPart(model, {name: `${p.name} piece`, mesh, position: p.position, rotation: p.rotation, scale: p.scale, mirror: p.mirror, smooth: p.smooth});
      S.verts = new Set(); S.cache.clear(); toast(t("modeler.separatedInto", {name: created.name}));
    });
  }
  function deleteSelection() {
    if (S.mode === 'object') {
      if (!S.parts.size) return;
      commit(() => { model.parts = model.parts.filter(p => !S.parts.has(p.id)); dropEmptyFolders(model); S.parts = new Set(); S.active = model.parts[0]?.id ?? null; });
    } else if (S.mode === 'edit') {
      const p = activePart(); if (!p || !S.verts.size) return;
      commit(() => { const faces = selectedFaces(p); if (S.selectMode === 'face' && faces.size) M.deleteFaces(p.mesh, faces); else M.deleteVerts(p.mesh, S.verts); S.verts = new Set(); S.cache.delete(p.id); });
    } else if (S.bones.size) commit(() => { deleteBones(model, S.bones); S.bones = new Set(); });
  }
  function applyColor(index) {
    if (S.mode === 'edit') {
      const p = activePart(), faces = p ? selectedFaces(p) : new Set();
      if (!faces.size) { toast(t("modeler.selectFacesToColor")); return; }
      commit(() => { for (const fi of faces) p.mesh.faces[fi].c = index; S.cache.delete(p.id); });
    } else {
      if (!S.parts.size) { toast(t("modeler.selectAPartFirst")); return; }
      commit(() => { for (const id of S.parts) { const p = part(id); p.mesh.faces.forEach(f => { f.c = index; }); S.cache.delete(id); } });
    }
  }

  // ---------- parts ----------
  // New parts go on the middle (X = 0), where the mirror is, at the height and depth being looked at.
  const spawnPoint = () => { const ahead = S.camera.target.slice(); return [0, Math.max(0, Math.round(ahead[1] * 20) / 20), Math.round(ahead[2] * 20) / 20]; };
  function addPrimitive(kind) {
    const added = commit(() => {
      const names = {cube: t("modeler.cube"), plane: t("modeler.plane"), circle: t("modeler.circle"), point: t("modeler.singlePoint"), sphere: t("modeler.sphere"), cylinder: t("modeler.cylinder"), cone: t("modeler.cone"), capsule: t("modeler.capsule"), torus: t("modeler.torus")};
      const p = addPart(model, {name: names[kind], mesh: PRIMITIVES[kind](), position: spawnPoint()});
      S.parts = new Set([p.id]); S.active = p.id; if (S.mode === 'bones') S.mode = 'object';
      // A single point is only useful in Edit mode, selected, ready to extrude.
      if (kind === 'point') { S.mode = 'edit'; S.selectMode = 'vert'; S.verts = new Set([0]); }
      return p;
    });
    if (kind === 'point') toast(t("modeler.singlePointAdded"));
    // Blender's Adjust Last Operation for Add Mesh: its vertices, sizes and cap fill can
    // still be changed in the Part panel, until the next edit. Each change rebuilds the shape.
    if (added && PRIMITIVE_SETTINGS[kind]) {
      S.lastOp = {kind: `add-${kind}`, part: added.id, sel: [], before: snapshot(), params: primitiveDefaults(kind),
        run: (p, sel, params) => { const done = primitiveSettings(kind, params); p.mesh = PRIMITIVE_SETTINGS[kind].build(done); return {verts: new Set(), params: done}; }};
      renderProps();
    }
  }
  /** Start > Examples: a finished character made with these tools, opened in
   * place of the model (asking first when there is one), ready to take apart. */
  function openExample(id) {
    const open = async () => {
      let loaded;
      try { loaded = readModel((await import(`./examples/${id}.mjs`)).default); }
      catch (error) { refuse(error); return; }
      commit(() => {
        model = loaded; S.parts = new Set(); S.active = model.parts[0]?.id ?? null; S.verts = new Set(); S.bones = new Set(); S.mode = 'object';
        S.camera = {...defaultCamera(), target: [0, 1, 0], dist: 4.2}; S.cache.clear(); syncRefs();
      });
      refresh(); toast(t("modeler.exampleOpened", {name: loaded.name}));
    };
    if (model.parts.length) askConfirm(t("modeler.replaceWithExample"), open); else open();
  }
  function addBaseCharacter() {
    commit(() => {
      for (const p of baseCharacter()) addPart(model, p);
      if (!model.bones.length) baseCharacterSkeleton(model);
      S.parts = new Set(); S.active = model.parts[0]?.id ?? null;
      S.camera = {...defaultCamera(), target: [0, 1, 0], dist: 4.2};
    });
    toast(t("modeler.baseCharacterAdded"));
  }
  function addMenu(anchor) {
    const items = [['baseCharacter', t("modeler.baseCharacter")], ['cube', t("modeler.cube")], ['sphere', t("modeler.sphere")], ['capsule', t("modeler.capsule")], ['cylinder', t("modeler.cylinder")],
      ['cone', t("modeler.cone")], ['torus', t("modeler.torus")], ['plane', t("modeler.plane")], ['circle', t("modeler.circle")], ['point', t("modeler.singlePoint")]];
    popover(anchor, items.map(([id, label]) => el('button', {type: 'button', class: 'modeler-menu-item', onclick: () => { closePopover(); id === 'baseCharacter' ? addBaseCharacter() : addPrimitive(id); }}, label)));
  }
  function duplicateParts() {
    if (S.mode === 'edit') return duplicateSelected();
    if (!S.parts.size) { toast(t("modeler.selectAPartFirst")); return; }
    const before = snapshot();
    const copies = [...S.parts].map(id => { const p = part(id); return addPart(model, {...structuredClone(p), name: `${p.name} copy`}); });
    S.parts = new Set(copies.map(p => p.id)); S.active = copies[0].id; S.cache.clear();
    startTransform('grab'); if (S.modal) S.modal.before = before;
  }
  /** Join: the selected parts become one, the active part (the last clicked) taking the rest, as Ctrl+J
   * in Blender. Mirror mode follows it: a joined part that mirrors comes in with both its halves made real
   * when the target doesn't mirror; when the target mirrors and a joined part doesn't, it asks first,
   * since that part would be mirrored too. */
  function joinParts({mirrorChoice = null} = {}) {
    const chosen = [...S.parts].map(part).filter(Boolean); if (chosen.length < 2) return;
    const target = chosen.find(p => p.id === S.active) ?? chosen[0], list = [target, ...chosen.filter(p => p !== target)];
    const unmirrored = list.slice(1).filter(p => !p.mirror);
    if (target.mirror && unmirrored.length && !mirrorChoice) {
      askConfirm(t("modeler.joinMirrorAsk", {name: target.name}), () => joinParts({mirrorChoice: 'keep'}),
        {yesLabel: t("modeler.joinMirrorKeep"), noLabel: t("modeler.joinMirrorApply"), no: () => joinParts({mirrorChoice: 'apply'})});
      return;
    }
    commit(() => {
      // Apply first: the target's mirror (when asked), and the mirror of any joined part the result won't mirror.
      if (target.mirror && mirrorChoice === 'apply') { target.mesh = appliedMirror(model, target); target.mirror = false; delete target.mirrorU; }
      for (const other of list.slice(1)) if (other.mirror && !target.mirror) { other.mesh = appliedMirror(model, other); other.mirror = false; delete other.mirrorU; }
      const inverse = M.objectInverse(target);
      for (const other of list.slice(1)) {
        const transform = M.objectTransform(other), base = target.mesh.verts.length;
        target.mesh.verts.push(...other.mesh.verts.map(v => inverse(transform(v))));
        const flip = M.objectMirrors(other) !== M.objectMirrors(target);
        target.mesh.faces.push(...other.mesh.faces.map(f => flip ? reversedFace(f, f.v.slice().reverse().map(i => i + base)) : faceCopy(f, f.v.map(i => i + base))));
        if (other.mesh.edges?.length) target.mesh.edges = [...(target.mesh.edges ?? []), ...other.mesh.edges.map(e => e.map(i => i + base))];
        if (other.mesh.loose?.length) target.mesh.loose = [...(target.mesh.loose ?? []), ...other.mesh.loose.map(i => i + base)];
      }
      assertValidMesh(target.mesh, 'Join');
      model.parts = model.parts.filter(p => p === target || !S.parts.has(p.id)); dropEmptyFolders(model);
      S.parts = new Set([target.id]); S.active = target.id; S.cache.clear();
    });
    toast(t(target.mirror ? "modeler.joinedMirrored" : "modeler.joinedParts", {name: target.name}));
  }
  function rename(p) {
    const row = outliner.querySelector(`[data-part="${p.id}"] .modeler-name`); if (!row) return;
    const input = el('input', {type: 'text', class: 'modeler-rename', value: p.name, maxlength: '120'});
    // Once only: Esc cancels and redraws the list, and the box going away must not then keep the name.
    let done = false;
    const finish = ok => { if (done) return; done = true; const v = input.value.trim(); if (ok && v && v !== p.name) commit(() => { p.name = v; }); else refresh(); };
    input.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); });
    input.addEventListener('blur', () => finish(true));
    row.replaceWith(input); input.select();
  }

  // ---------- bones ----------
  /** New bones are loose layers: they move nothing until you paint what they move, or
   * Group to model (right-click the bone's layer). Runs `add` and marks what it made. */
  function newBones(add) {
    const had = new Set(model.bones.map(b => b.id)), result = add();
    const made = model.bones.filter(b => !had.has(b.id));
    for (const b of made) b.state = 'loose';
    if (made.length) S.looseNote = true;
    return result;
  }
  // Said once per session, after the step that made the first loose bones.
  const noteLoose = () => { if (S.looseNote && !S.looseNoted) { S.looseNoted = true; toast(t("modeler.newBonesLoose")); } };
  function addHumanoid() {
    const meshes = evaluateModel(model, {smooth: false}).map(x => x.mesh);
    const run = () => { commit(() => { newBones(() => humanoidSkeleton(model, meshes)); S.bones = new Set(); S.cache.clear(); }); if (S.mode !== 'bones') setMode('bones'); noteLoose(); };
    if (model.bones.length) { askConfirm(t("modeler.replaceWithHumanoid"), run); return; }
    run();
  }
  /** Face bones on the head (replacing any already there). */
  function addFaceBones() {
    const run = () => commit(() => { const meshes = evaluateModel(model, {smooth: false}).map(x => x.mesh); const added = newBones(() => faceSkeleton(model, meshes)); S.bones = new Set(); S.cache.clear(); toast(t("modeler.faceBonesAdded", {count: added.length})); });
    if (model.bones.some(b => b.face)) { askConfirm(t("modeler.replaceFaceBones"), run); return; }
    run();
    if (S.mode !== 'bones') setMode('bones');
  }
  /** Move the selected bone (keeping its length and direction) so its head sits at
   * the centre of the points selected in Edit mode, or of the selected parts. */
  function boneToSelection() {
    const bone = model.bones.find(b => S.bones.has(b.id) && S.bones.size === 1);
    if (!bone) { toast(t("modeler.selectABoneFirst")); return; }
    if (refuseMerged([bone, ...[...bonesBelow(model, bone.id)].map(boneById)])) return;
    let points = [];
    const p = activePart();
    if (p && S.verts.size) { const transform = M.objectTransform(p); points = [...S.verts].filter(v => p.mesh.verts[v]).map(v => transform(p.mesh.verts[v])); }
    if (!points.length) points = [...S.parts].map(part).filter(Boolean).flatMap(q => evaluated(q).verts);
    if (!points.length) { toast(t("modeler.boneToSelectionEmpty")); return; }
    // A side bone (Eye.L) goes to its own side of a mirrored selection (both eyeballs).
    const side = sideOf(bone.name), mine = points.filter(q => side === 'L' ? q[0] > 1e-4 : side === 'R' ? q[0] < -1e-4 : true);
    if (mine.length) points = mine;
    const box = M.bounds(points), centre = M.scale(M.add(box.min, box.max), .5), offset = M.sub(centre, bone.head);
    commit(() => { bone.head = centre; bone.tail = M.add(bone.tail, offset); S.cache.clear(); });
  }
  /** Where a part's points lie across the middle (world X = 0): counts on each side. */
  function sidesOf(p, verts = null) {
    const transform = M.objectTransform(p); let plus = 0, minus = 0;
    for (const i of verts ?? p.mesh.verts.keys()) { const x = transform(p.mesh.verts[i])[0]; if (x > 1e-4) plus++; else if (x < -1e-4) minus++; }
    return {plus, minus};
  }
  /** Mirror mode on or off. Turning it on with points on both sides of the middle says
   * so: the mirror cuts the part at the middle and copies its +X half over the other. */
  function setMirror(p, on) {
    // Turning it off with a mirrored half showing asks whether to keep that half (Blender's Apply).
    if (!on && p.mirror && (sidesOf(p).plus || sidesOf(p).minus)) {
      askConfirm(t("modeler.mirrorOffAsk"), () => applyMirror(p), {yesLabel: t("modeler.keepBothHalves"), noLabel: t("modeler.removeMirroredHalf"),
        no: () => { commit(() => { p.mirror = false; S.cache.delete(p.id); }); }, dismissed: renderProps});
      return;
    }
    commit(() => { p.mirror = on; S.cache.delete(p.id); });
    if (!on) return;
    const {plus, minus} = sidesOf(p);
    if (plus && minus) toast(t("modeler.mirrorBothSides"));
    else if (!plus && !minus && p.mesh.verts.length) toast(t("modeler.mirrorAllMiddle"));
    else if (p.mesh.verts.length && sidesOf(p).plus + sidesOf(p).minus === p.mesh.verts.length) toast(t("modeler.mirrorNotJoined"));
  }
  /** Apply mirror (Blender's Apply on the Mirror modifier): the mirrored half becomes real
   * points of the part and Mirror mode goes off, so both halves stay and can differ. */
  function applyMirror(p) {
    if (!p?.mirror) return;
    commit(() => { p.mesh = appliedMirror(model, p); p.mirror = false; delete p.mirrorU; S.verts = new Set(); S.cache.delete(p.id); });
    toast(t("modeler.mirrorApplied"));
    if (paintingNow()) refreshMirrorNote();
  }
  /** Join to middle: the selected points go onto the mirror line (world X = 0), where the
   * two halves share them, so the halves join there. Clipping then keeps them on it. */
  function joinToMiddle() {
    const p = editPart();
    if (!p || !S.verts.size) { toast(t("modeler.joinToMiddleSelect")); return; }
    const to = M.objectTransform(p), back = M.objectInverse(p);
    commit(() => {
      for (const i of S.verts) { const w = to(p.mesh.verts[i]); w[0] = 0; p.mesh.verts[i] = back(w); }
      S.cache.delete(p.id);
    });
    toast(t("modeler.joinedToMiddle", {count: S.verts.size}));
  }
  /** Symmetrize: copy one side over the other about the middle the mirror uses, keeping
   * the side the selection is on (or the side with more of the part). */
  function symmetrizePart(p) {
    const chosen = S.verts.size ? sidesOf(p, S.verts) : sidesOf(p);
    if (!chosen.plus && !chosen.minus) { toast(t("modeler.symmetrizeNothing")); return; }
    const keepPositive = chosen.plus >= chosen.minus;
    commit(() => { M.symmetrize(p.mesh, keepPositive, M.objectMatrix(p)); S.verts.clear(); S.cache.delete(p.id); });
    toast(t(keepPositive ? "modeler.symmetrizedFromPositive" : "modeler.symmetrizedFromNegative"));
  }
  function addSingleBone() {
    commit(() => { const at = spawnPoint(), b = newBones(() => addBone(model, {name: 'Bone', head: at, tail: M.add(at, [0, .3, 0])})); S.bones = new Set([b.id]); S.boneEnd = null; S.cache.clear(); });
    noteLoose();
  }
  /** E: a new bone from the selected joint, then grabbed. From a bone's end (or a whole bone) it continues the bone as its
   * child; from a bone's start (its head joint clicked) it points the other way and hangs where that bone does, as in
   * Blender. */
  function extrudeBone() {
    const from = model.bones.find(b => S.bones.has(b.id));
    if (!from) { toast(t("modeler.selectABoneFirst")); return; }
    const before = snapshot(), fromHead = S.bones.size === 1 && S.boneEnd === 'head';
    const start = fromHead ? from.head : from.tail, away = fromHead ? M.sub(from.head, from.tail) : M.sub(from.tail, from.head);
    const dir = M.normalize(away), len = M.length(away) * .8;
    const b = newBones(() => addBone(model, {name: sideOf(from.name) ? `Bone.${sideOf(from.name)}` : 'Bone', head: start, tail: M.add(start, M.scale(dir, len)), parent: fromHead ? from.parent : from.id}));
    S.bones = new Set([b.id]); S.boneEnd = 'tail'; S.cache.clear();
    startTransform('grab'); if (S.modal) S.modal.before = before;
  }

  // ---------- view ----------
  function setView(name) { if (!VIEWS[name]) return; [S.camera.yaw, S.camera.pitch] = VIEWS[name]; if (name !== 'perspective') S.camera.ortho = true; refresh(); }
  function frameSelected() {
    let points = [];
    if (S.mode === 'edit' && S.verts.size) { const p = activePart(), tr = M.objectTransform(p); points = [...S.verts].map(v => tr(p.mesh.verts[v])); }
    else if (S.mode === 'bones' && S.bones.size) points = model.bones.filter(b => S.bones.has(b.id)).flatMap(b => [b.head, b.tail]);
    else { const parts = S.parts.size ? [...S.parts].map(part) : model.parts; points = parts.filter(Boolean).flatMap(p => evaluated(p).verts); }
    if (!points.length) return;
    const box = M.bounds(points), size = Math.max(.2, ...[0, 1, 2].map(k => box.max[k] - box.min[k]));
    S.camera.target = [0, 1, 2].map(k => (box.min[k] + box.max[k]) / 2); S.camera.dist = size * 2.2; draw();
  }

  // ---------- files ----------
  function download(name, text, type) {
    const url = URL.createObjectURL(new Blob([text], {type})), a = el('a', {href: url, download: name});
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  function exportObjFile() {
    if (!model.parts.length) { toast(t("modeler.nothingToExport")); return; }
    const name = (model.name || 'model').replace(/[^\w-]+/g, '_'), {obj, mtl} = exportObj(model, {name});
    download(`${name}.obj`, obj, 'text/plain'); download(`${name}.mtl`, mtl, 'text/plain');
  }
  /** File > Export GLB: the model with its skeleton and weights, for Blender, game tools and back. */
  function exportGlbFile() {
    if (!model.parts.length) { toast(t("modeler.nothingToExport")); return; }
    const name = (model.name || 'model').replace(/[^\w-]+/g, '_');
    try { download(`${name}.glb`, exportGlb(model, {name: model.name || name}), 'model/gltf-binary'); } catch (error) { toast(error.message); }
  }
  /** File > Export FBX: the model with its skeleton and weights, for Unity, Unreal, Maya, Prisma3D and Blender. */
  function exportFbxFile() {
    if (!model.parts.length) { toast(t("modeler.nothingToExport")); return; }
    const name = (model.name || 'model').replace(/[^\w-]+/g, '_');
    try { download(`${name}.fbx`, exportFbx(model, {name: model.name || name}), 'application/octet-stream'); } catch (error) { toast(error.message); }
  }
  /** File > Export STL: the shown surface as triangles, for 3D printing. */
  function exportStlFile() {
    if (!model.parts.length) { toast(t("modeler.nothingToExport")); return; }
    const name = (model.name || 'model').replace(/[^\w-]+/g, '_');
    try { download(`${name}.stl`, exportStl(model), 'model/stl'); } catch (error) { toast(error.message); }
  }
  /** File › Save model file: the whole model (parts, bones, weights, textures, face) as a
   * .nowdz file to keep, back up or share, and open again with File › Open model file. */
  async function saveModelFile() {
    if (!hasWork()) { toast(t("modeler.nothingToSave")); return; }
    const name = (model.name || 'model').replace(/[^\w-]+/g, '_'), text = JSON.stringify({format: MODEL_FILE_FORMAT, version: 1, model});
    try {
      if (desktop()?.saveFile) { const saved = await desktop().saveFile({data: text, encoding: 'utf8', defaultPath: `${name}.nowdz`, filters: [{name: t("modeler.modelFileType"), extensions: ['nowdz']}]}); if (saved?.saved) toast(t("modeler.modelFileSaved")); }
      else download(`${name}.nowdz`, text, 'application/json');
    } catch (error) { toast(error.message); }
  }
  /** File > Save skeleton: the bones on their own (.nowdzskel), to keep in case or load onto another model. */
  async function saveSkeletonFile() {
    if (!model.bones.length) { toast(t("modeler.noSkeleton")); return; }
    const name = `${(model.name || 'model').replace(/[^\w-]+/g, '_')}-skeleton`, text = JSON.stringify(skeletonFile(model));
    try {
      if (desktop()?.saveFile) { const saved = await desktop().saveFile({data: text, encoding: 'utf8', defaultPath: `${name}.nowdzskel`, filters: [{name: t("modeler.skeletonFileType"), extensions: ['nowdzskel']}]}); if (saved?.saved) toast(t("modeler.skeletonSaved")); }
      else download(`${name}.nowdzskel`, text, 'application/json');
    } catch (error) { toast(error.message); }
  }
  function loadSkeletonFile() {
    const input = el('input', {type: 'file', accept: '.nowdzskel,application/json'});
    input.addEventListener('change', async () => { const file = input.files[0]; if (file) loadSkeletonData(await file.text()); });
    input.click();
  }
  /** Load a skeleton file's bones in place of this model's (asking first when it has bones; one undo step). */
  function loadSkeletonData(text) {
    let loaded;
    try { loaded = readSkeletonFile(JSON.parse(text)); } catch { toast(t("modeler.notASkeletonFile")); return; }
    const load = () => {
      let result;
      commit(() => { result = applySkeleton(model, loaded); S.bones = new Set(); S.cache.clear(); });
      if (S.mode !== 'bones') setMode('bones'); else refresh();
      toast(t("modeler.skeletonLoaded", {count: model.bones.length, kept: result.kept.length}));
    };
    if (model.bones.length) askConfirm(t("modeler.replaceSkeleton"), load, {yesLabel: t("modeler.loadSkeleton"), noLabel: t("modeler.keepModeling")}); else load();
  }
  function openModelFile() {
    const input = el('input', {type: 'file', accept: '.nowdz,application/json'});
    input.addEventListener('change', async () => { const file = input.files[0]; if (file) openModelData(await file.text(), file.name); });
    input.click();
  }
  /** A .nowdz model file's model, read and repaired (the names of repaired parts go in `repaired`), or null after
   * saying why it can't be opened. */
  function readModelFileText(text, repaired = []) {
    try {
      const data = JSON.parse(text);
      if (data?.format !== MODEL_FILE_FORMAT || !data.model) throw new Error(t("modeler.notAModelFile"));
      return readModel(data.model, {repaired});
    } catch (error) { toast(error instanceof SyntaxError ? t("modeler.notAModelFile") : error.message); return null; }
  }
  /** Open a .nowdz model file's text in place of this model (asking first when there is work; one undo step). */
  function openModelData(text, name) {
    const repaired = [], loaded = readModelFileText(text, repaired);
    if (!loaded) return;
    const open = () => {
      commit(() => {
        model = loaded; S.parts = new Set(); S.active = model.parts[0]?.id ?? null; S.verts = new Set(); S.bones = new Set(); S.mode = 'object'; S.ref = null;
        S.faceCanvas = null; S.cache.clear(); syncRefs();
      });
      refresh(); frameSelected(); toast(repaired.length ? t("modeler.partsRepaired", {parts: repaired.join(', ')}) : t("modeler.modelFileOpened", {name}));
    };
    if (hasWork()) askConfirm(t("modeler.replaceWithFile"), open, {yesLabel: t("modeler.openModelFile"), noLabel: t("modeler.keepModeling")}); else open();
  }
  /** File › Append from model file (append-model.mjs): tick parts of another .nowdz model, and they join this one with
   * their textures, colors, settings and the bones they need (joined by name). One undo step. */
  function appendModelFile() {
    const input = el('input', {type: 'file', accept: '.nowdz,application/json'});
    input.addEventListener('change', async () => {
      const file = input.files[0]; if (!file) return;
      const source = readModelFileText(await file.text());
      if (!source) return;
      if (!source.parts.length) { toast(t("modeler.appendNoParts")); return; }
      showAppendChoices(source, file.name.replace(/\.nowdz$/i, ''));
    });
    input.click();
  }
  function showAppendChoices(source, name) {
    const picker = appendPicker({source, target: model, el, t});
    askConfirm(t("modeler.appendWhat", {name}), () => {
      const {parts, bones} = picker.wanted();
      if (!parts.size) { toast(t("modeler.appendPickAPart")); return; }
      const result = commit(() => {
        try { return appendParts(model, source, {parts, bones}); }
        catch (error) { if (error.code === 'textures') throw Object.assign(new Error(t("modeler.appendTooManyTextures", {limit: error.limit})), {modelerMessage: true}); throw error; }
      });
      if (!result) return;
      setMode('object');
      S.parts = new Set(model.parts.slice(-result.parts).map(p => p.id)); S.active = model.parts.at(-1)?.id ?? S.active;
      refresh(); frameSelected();
      toast(t("modeler.appended", {parts: result.parts, bones: result.bonesAdded, joined: result.bonesJoined}));
    }, {yesLabel: t("modeler.appendButton"), noLabel: t("app.cancel"), extra: picker.element});
  }
  /** glTF (.glb, or .gltf with its .bin) or FBX (with the pictures it names): parts, colours, and the skeleton with its
   * weights. Imported bones join the model's; points keep the file's weights. */
  async function importRiggedFiles(files) {
    const main = files.find(f => /\.glb$/i.test(f.name)) ?? files.find(f => /\.gltf$/i.test(f.name)) ?? files.find(f => /\.fbx$/i.test(f.name)), fbx = /\.fbx$/i.test(main.name);
    const others = new Map(await Promise.all(files.filter(f => f !== main).map(async f => [f.name, await f.arrayBuffer()])));
    const source = /\.(glb|fbx)$/i.test(main.name) ? await main.arrayBuffer() : JSON.parse(await main.text());
    commit(() => {
      const result = (fbx ? importFbx : importGltf)(source, {palette: model.palette, files: others}), ids = new Map(), textureIds = adoptTextures(model, result.textures ?? []);
      for (const b of result.bones) { const made = addBone(model, {name: b.name, head: b.head, tail: b.tail, parent: b.parent === null ? 0 : ids.get(b.parent) ?? 0}); ids.set(b.key, made.id); }
      const folder = result.parts.length > 1 ? addFolder(model, {name: main.name.replace(/\.(glb|gltf|fbx)$/i, '') || 'Model'}).id : 0;
      for (const p of result.parts) {
        remapStoredWeights(p.mesh, key => ids.get(key));
        remapFaceTextures(p.mesh, textureIds);
        const made = addPart(model, {name: p.name, mesh: p.mesh, mirror: Boolean(p.mirror)}); if (folder) made.folder = folder;
      }
      S.parts = new Set();
      toast(t(fbx ? "modeler.importedFbx" : "modeler.importedGltf", {parts: result.parts.length, bones: result.bones.length}));
    });
    frameSelected();
  }
  /** File > Open in Blender: the model goes to the person's Blender; each save there comes back. */
  async function openInBlender() {
    if (!model.parts.length) { toast(t("modeler.nothingToExport")); return; }
    let started;
    try {
      const {doc, session} = startBlenderLink(model);
      toast(t("modeler.openingBlender"));
      const result = await desktop().openInBlender({text: JSON.stringify(doc), name: model.name || 'model'});
      if (!result?.opened) return;
      started = {token: result.token, session, seen: 0, waiting: 0, closed: false};
    } catch (error) { toast(error.message); return; }
    const previous = blender.link; blender.link = started; listenToBlender();
    if (previous && !previous.closed) desktop().endBlenderLink?.(previous.token).catch(() => {});
    toast(t("modeler.blenderLinked"));
  }
  /** Bring Blender's latest save into the model, as one undo step. */
  let pulling = false;
  async function pullBlender() {
    const link = blender.link;
    if (!link || pulling || link.waiting <= link.seen) return;
    pulling = true;
    try {
      const seq = link.waiting, text = await desktop().readBlenderChanges(link.token), reply = JSON.parse(text);
      link.seen = seq;
      // A link belongs to the model it was started from: the reply's parts must be ours.
      const ids = new Set(model.parts.map(p => p.id));
      if (model.parts.length && link.session.parts.size && ![...link.session.parts.values()].some(entry => ids.has(entry.id))) { toast(t("modeler.blenderOtherModel")); return; }
      let report = null;
      try { report = commit(() => applyBlenderLink(model, reply, link.session)); }
      catch (error) { toast(error.message); return; }
      if (!report) return;
      const touched = report.changed + report.added + report.removed + report.bones.changed + report.bones.added + report.bones.removed;
      const said = touched ? t("modeler.blenderMerged", {changed: report.changed, added: report.added, removed: report.removed, bones: report.bones.changed + report.bones.added + report.bones.removed})
        : t("modeler.blenderNoChanges");
      // Blender can make far more detail than the stage takes: say so now, not at Add to animation.
      const points = stagePoints();
      toast(points > MESH_LIMITS.vertices ? `${said} ${t("modeler.blenderTooDetailed", {points: points.toLocaleString(), limit: MESH_LIMITS.vertices.toLocaleString()})}` : said);
    } catch (error) { toast(error.message); }
    finally { pulling = false; if (blender.link === link && link.waiting > link.seen) pullBlender(); }
  }
  function blenderClosed() { toast(t("modeler.blenderClosed")); }
  /** Points the model has on the stage: every shown part after Smooth, its ink outline counted again. */
  function stagePoints() {
    return model.parts.filter(p => p.visible !== false && p.mesh.faces.length)
      .reduce((n, p) => n + evaluated(p).verts.length * (partOutline(p, model.palette.length) ? 2 : 1), 0);
  }
  function importObjFile() {
    const input = el('input', {type: 'file', accept: '.obj,.mtl,.glb,.gltf,.bin,.fbx,.stl,.png,.jpg,.jpeg', multiple: true});
    input.addEventListener('change', async () => {
      const files = [...input.files], objFile = files.find(f => /\.obj$/i.test(f.name)), mtlFile = files.find(f => /\.mtl$/i.test(f.name));
      if (files.some(f => /\.(glb|gltf|fbx)$/i.test(f.name))) { try { await importRiggedFiles(files); } catch (error) { toast(error.message); } return; }
      const stlFile = files.find(f => /\.stl$/i.test(f.name));
      if (stlFile) {
        try {
          const buffer = await stlFile.arrayBuffer();
          const added = commit(() => { for (const p of importStl(buffer, {name: stlFile.name.replace(/\.stl$/i, '') || 'STL model'})) addPart(model, {name: p.name, mesh: p.mesh}); S.parts = new Set(); return true; });
          if (added) { frameSelected(); toast(t("modeler.importedStl")); }
        } catch (error) { toast(error.message); }
        return;
      }
      if (!objFile) { toast(t("modeler.chooseAnObjFile")); return; }
      try {
        const [text, mtl] = await Promise.all([objFile.text(), mtlFile ? mtlFile.text() : '']);
        let uncolored = 0;
        // The model's pieces go in one folder named after the file, closed (a "skin" layer).
        const added = commit(() => { const parts = importObj(text, {mtl, palette: model.palette}); uncolored = parts.uncoloredMaterials;
          const folder = parts.length > 1 ? addFolder(model, {name: objFile.name.replace(/\.obj$/i, '') || 'Model'}).id : 0;
          for (const p of parts) { const made = addPart(model, {name: p.name, mesh: p.mesh}); if (folder) made.folder = folder; } S.parts = new Set(); return parts.length; });
        // commit shows the reason when the file is refused; only say "imported" when it was.
        if (added) { frameSelected(); toast(uncolored ? t("modeler.importedObjNoMtl", {count: uncolored}) : t("modeler.importedObj")); }
      } catch (error) { toast(error.message); }
    });
    input.click();
  }
  // ---------- reference images as layers ----------
  // Select one in Layers; then arrow keys nudge it (Shift: ten times as far), G moves it
  // (X, Y or Z keeps it to one axis), S scales it, as in its own view. Right-click for the rest.
  let refStart = null;
  const refName = ref => ref.view === 'side' ? t("modeler.ref.side") : t("modeler.ref.front");
  const selectedRef = () => model.references.find(r => r.id === S.ref) ?? null;
  function selectRef(id) { S.ref = id; if (S.mode === 'object') { S.parts = new Set(); } refresh(); toast(t("modeler.ref.selected")); }
  /** The image's middle in the scene and its own right and up (one unit of left/right and up/down). */
  function refPlane(ref) {
    const img = S.refImages.get(ref.id), aspect = img?.naturalWidth ? img.naturalWidth / img.naturalHeight : 1, c = referenceCorners(ref, aspect);
    const centre = [(c.tr[0] + c.bl[0]) / 2, (c.tr[1] + c.bl[1]) / 2, (c.tr[2] + c.bl[2]) / 2];
    return {centre, right: ref.view === 'side' ? [0, 0, -1] : [1, 0, 0], up: [0, 1, 0]};
  }
  const add3 = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const refPlace = ref => ({offsetX: ref.offsetX ?? 0, offsetY: ref.offsetY ?? 0, height: ref.height ?? 2});
  function canMoveRef(ref) {
    if (!ref) { toast(t("modeler.ref.selectFirst")); return false; }
    if (ref.locked) { toast(t("modeler.ref.lockedHint")); return false; }
    return true;
  }
  function nudgeRef(dx, dy) {
    const ref = selectedRef(); if (!canMoveRef(ref)) return;
    commit(() => { ref.offsetX = +(((ref.offsetX ?? 0) + dx).toFixed(4)); ref.offsetY = +(((ref.offsetY ?? 0) + dy).toFixed(4)); });
  }
  function startRefModal(kind) {
    const ref = selectedRef(); if (!canMoveRef(ref)) return;
    closePopover(); flash = null; clearTimeout(flashTimer);
    S.refModal = {kind, ref, start: refPlace(ref), mouse: {...S.pointer}, from: {...S.pointer}, axis: null};
    setStatus(); draw();
  }
  function applyRefModal(precise = false) {
    const m = S.refModal; if (!m) return;
    const {ref, start} = m, k = precise ? .1 : 1, dx = (m.mouse.x - m.from.x) * k, dy = (m.mouse.y - m.from.y) * k;
    Object.assign(ref, start);
    if (m.kind === 'move') {
      const {centre, right, up} = refPlane(ref), o = frame.project(centre), a = frame.project(add3(centre, right)), b = frame.project(add3(centre, up));
      const j = [a.x - o.x, a.y - o.y, b.x - o.x, b.y - o.y], det = j[0] * j[3] - j[1] * j[2];
      if (!o.ok || Math.abs(det) < 1e-6) { m.edgeOn = true; setStatus(); return; }
      let du = (dx * j[3] - dy * j[1]) / det, dv = (dy * j[0] - dx * j[2]) / det;
      if (m.axis === 'Y') du = 0; else if (m.axis) dv = 0;
      ref.offsetX = +(start.offsetX + du).toFixed(4); ref.offsetY = +(start.offsetY + dv).toFixed(4);
    } else {
      const c = frame.project(refPlane({...ref, ...start}).centre), d0 = Math.hypot(m.from.x - c.x, m.from.y - c.y), d1 = Math.hypot(m.from.x + dx - c.x, m.from.y + dy - c.y);
      const f = d0 > 2 ? Math.max(.02, d1 / d0) : 1, height = Math.max(.01, start.height * f);
      ref.height = +height.toFixed(4); ref.offsetY = +(start.offsetY + (start.height - height) / 2).toFixed(4);
    }
    m.edgeOn = false; draw(); setStatus();
  }
  function setRefAxis(axis) {
    const m = S.refModal; if (!m || m.kind !== 'move') return;
    // Its own view's axes: the front image moves along X and Y, the side image along Z and Y.
    const across = m.ref.view === 'side' ? 'Z' : 'X';
    if (axis !== 'Y' && axis !== across) { toast(t("modeler.ref.axisNot", {axis, axes: `${across}, Y`})); return; }
    m.axis = m.axis === axis ? null : axis; applyRefModal();
  }
  function finishRefModal(keep) {
    const m = S.refModal; if (!m) return; S.refModal = null;
    const end = refPlace(m.ref); Object.assign(m.ref, m.start);
    if (keep && JSON.stringify(end) !== JSON.stringify(m.start)) commit(() => { Object.assign(m.ref, end); });
    else { draw(); setStatus(); }
  }
  function flipRef(ref) { commit(() => { if (ref.flip) delete ref.flip; else ref.flip = true; }); }
  function resetRef(ref) { commit(() => { Object.assign(ref, {offsetX: 0, offsetY: 0, height: 2}); }); }
  function removeRef(ref) { commit(() => { model.references = model.references.filter(r => r !== ref); syncRefs(); }); if (S.ref === ref.id) S.ref = null; refresh(); }
  function refMenu(ref, e) {
    const opacity = el('label', {class: 'modeler-menu-slider'}, [el('span', {text: t("modeler.opacity")}),
      el('input', {type: 'range', min: '0', max: '1', step: '0.05', value: String(ref.opacity ?? .5), 'aria-label': t("modeler.opacity"),
        onpointerdown: () => { refStart = {opacity: ref.opacity ?? .5}; }, oninput: ev => { ref.opacity = Number(ev.target.value); draw(); },
        onchange: ev => { const v = Number(ev.target.value); ref.opacity = refStart?.opacity ?? v; commit(() => { ref.opacity = v; }); }})]);
    menu(pointAnchor(e), [
      menuItem(t("modeler.ref.move"), () => startRefModal('move'), {title: t("modeler.ref.moveHint")}),
      menuItem(t("modeler.ref.scale"), () => startRefModal('scale'), {title: t("modeler.ref.scaleHint")}),
      menuItem(ref.flip ? t("modeler.ref.unflip") : t("modeler.ref.flip"), () => flipRef(ref), {title: t("modeler.flipImageHint")}),
      opacity, menuLine(),
      menuItem(ref.locked ? t("modeler.ref.unlock") : t("modeler.ref.lock"), () => commit(() => { if (ref.locked) delete ref.locked; else ref.locked = true; })),
      menuItem(ref.hidden ? t("modeler.show") : t("modeler.hide"), () => commit(() => { if (ref.hidden) delete ref.hidden; else ref.hidden = true; })),
      menuItem(t("modeler.ref.lookAt"), () => setView(ref.view === 'side' ? 'right' : 'front')),
      menuItem(t("modeler.ref.reset"), () => resetRef(ref), {title: t("modeler.ref.resetHint")}),
      menuItem(t("modeler.replace"), () => loadReference(ref.view)), menuLine(),
      menuItem(t("modeler.remove"), () => removeRef(ref), {danger: true})]);
  }
  function referencesMenu(e) {
    menu(pointAnchor(e), ['front', 'side'].map(view => menuItem(model.references.some(r => r.view === view) ? t("modeler.ref.replaceView", {view: view === 'side' ? t("modeler.ref.side") : t("modeler.ref.front")}) : t("modeler.ref.loadView", {view: view === 'side' ? t("modeler.ref.side") : t("modeler.ref.front")}), () => loadReference(view))));
  }
  function loadReference(view) {
    const input = el('input', {type: 'file', accept: 'image/*'});
    input.addEventListener('change', () => {
      const file = input.files[0]; if (!file) return;
      const img = new Image(), url = URL.createObjectURL(file);
      img.onload = () => {
        // Stored downscaled (at most 1024 px) as JPEG so saved figures stay small.
        const k = Math.min(1, 1024 / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
        const src = c.toDataURL('image/jpeg', .85);
        const id = `${view}-${Date.now()}`;
        commit(() => { model.references = model.references.filter(r => r.view !== view); model.references.push({id, view, src, opacity: .5, height: 2, offsetX: 0, offsetY: 0}); syncRefs(); });
        S.ref = id; S.refsOpen = true; S.parts = new Set();
        setView(view === 'front' ? 'front' : 'right'); refresh(); toast(t("modeler.ref.loaded"));
      };
      img.src = url;
    });
    input.click();
  }
  /** The model's texture images that have loaded, by texture id (a changed texture loads anew). */
  function textureImages() {
    const ready = new Map();
    for (const tex of model.textures ?? []) {
      let entry = S.texImages.get(tex.id);
      // A changed picture (painted, undone) keeps showing the one before until it has loaded, so nothing flashes.
      if (!entry || entry.src !== tex.src) { const img = new Image(); img.onload = draw; img.src = tex.src; entry = {src: tex.src, img, fallback: entry?.img.complete && entry.img.naturalWidth ? entry.img : entry?.fallback ?? null}; S.texImages.set(tex.id, entry); }
      if (entry.img.complete && entry.img.naturalWidth) { ready.set(tex.id, entry.img); entry.fallback = null; }
      else if (entry.fallback) ready.set(tex.id, entry.fallback);
    }
    // Paint mode: the pictures being painted, as painted so far.
    const painting = texPaint.canvases();
    for (const [id, picture] of painting) ready.set(id, picture);
    for (const id of S.texImages.keys()) if (!(model.textures ?? []).some(tex => tex.id === id)) S.texImages.delete(id);
    // An overlay texture shows over its faces' colours, as on the stage (texture-picture.mjs); remade when they change.
    for (const tex of model.textures ?? []) {
      if (!tex.overlay || !ready.has(tex.id)) continue;
      const entry = S.texImages.get(tex.id), key = overlayKey(model, tex) + (painting.has(tex.id) ? `:paint${painting.get(tex.id).textureVersion}` : '');
      if (entry.overlayKey !== key) { entry.overlay = overlayPicture(model, tex, ready.get(tex.id)); entry.overlayKey = key; }
      ready.set(tex.id, entry.overlay);
    }
    // The 2D face's texture shows the face drawn on it.
    const id = model.face?.texture;
    if (painting.has(id) && S.faceCanvasPainted !== painting.get(id).textureVersion) { S.faceCanvas = null; S.faceCanvasPainted = painting.get(id).textureVersion; }
    if (id !== undefined && ready.has(id)) { const face = composedFace(ready.get(id)); if (face) ready.set(id, face); }
    return ready;
  }
  function syncRefs() {
    for (const ref of model.references) if (!S.refImages.has(ref.id)) { const img = new Image(); img.onload = draw; img.src = ref.src; S.refImages.set(ref.id, img); }
  }

  // ---------- small popovers ----------
  let pop = null;
  function popover(anchor, children) {
    closePopover();
    const box = anchor.getBoundingClientRect(), hostBox = root.getBoundingClientRect();
    pop = el('div', {class: 'modeler-popover', role: 'menu'}, children);
    pop.style.left = `${box.left - hostBox.left}px`; pop.style.top = `${box.bottom - hostBox.top + 4}px`;
    root.append(pop);
    // Keep it inside the window: open upward or leftward when it would run off an edge.
    const r = pop.getBoundingClientRect();
    if (r.right > hostBox.right - 8) pop.style.left = `${Math.max(8, hostBox.right - 8 - r.width - hostBox.left)}px`;
    if (r.bottom > hostBox.bottom - 8) pop.style.top = `${Math.max(8, box.top - hostBox.top - 4 - r.height)}px`;
  }
  /** Close the open popover (a menu or a panel such as Eyelids…), telling the panel it is no longer open. */
  function closePopover() { if (!pop) return; pop.remove(); pop = null; popoverClosed?.(); }
  /** A question in the middle of the viewport (Enter answers yes, Esc no), so it can't
   * end up off screen or under a message along the bottom of the window. */
  let confirmBox = null;
  function askConfirm(message, yes, {yesLabel = t("modeler.replace"), noLabel = t("modeler.keep"), extra = null, no: onNo = null, dismissed = null} = {}) {
    closePopover(); closeConfirm();
    const ok = el('button', {type: 'button', class: 'modeler-button modeler-primary', onclick: () => { closeConfirm(); yes(); }}, yesLabel);
    const no = el('button', {type: 'button', class: 'modeler-button', onclick: () => { closeConfirm(); (onNo ?? dismissed)?.(); }}, noLabel);
    confirmBox = el('div', {class: 'modeler-controls modeler-confirm-layer', onpointerdown: e => { if (e.target === confirmBox) { closeConfirm(); dismissed?.(); } }},
      [el('div', {class: 'modeler-controls-card modeler-confirm', role: 'alertdialog', 'aria-label': message}, [el('p', {class: 'modeler-confirm-text', text: message}), extra, el('div', {class: 'modeler-row modeler-confirm-row'}, [no, ok])])]);
    stage.append(confirmBox);
    ok.focus();
  }
  function closeConfirm() { if (!confirmBox) return; confirmBox.remove(); confirmBox = null; canvas.focus(); }
  /** Leaving never asks: an unfinished model is kept (onClose) and the Model tab carries on from it. */
  function requestClose(after) {
    if (S.modal) cancelModal();
    close(); if (typeof after === 'function') after();
  }
  /** Throw the unfinished model away and start again (File › Start over). */
  function startOver() {
    askConfirm(t("modeler.startOverAsk"), () => { setMode('object'); commit(() => { model.parts = []; model.bones = []; model.references = []; S.parts = new Set(); S.verts = new Set(); S.bones = new Set(); S.active = null; syncRefs(); }); },
      {yesLabel: t("modeler.startOver"), noLabel: t("modeler.keepModeling")});
  }
  // ---------- controls card ----------
  // Shown over the viewport when 3D Nowdz opens, until "Don't show this again";
  // the keyboard button in the bar brings it back.
  const CONTROLS_KEY = 'stykNowdz.modeler.hideControls';
  const controlsHidden = () => { try { return localStorage.getItem(CONTROLS_KEY) === '1'; } catch { return false; } };
  const setControlsHidden = hide => { try { if (hide) localStorage.setItem(CONTROLS_KEY, '1'); else localStorage.removeItem(CONTROLS_KEY); } catch { /* private mode: shows each time */ } };
  let controls = null;
  function showControls() {
    closeControls(); closePopover();
    const keys = text => el('dt', {}, String(text).split(' / ').map(k => el('span', {class: 'modeler-key', text: k})));
    const group = (title, rows) => el('section', {class: 'modeler-controls-group'}, [el('h3', {text: title}), el('dl', {}, rows.flatMap(([k, v]) => [keys(k), el('dd', {text: v})]))]);
    const hide = el('input', {type: 'checkbox', checked: controlsHidden(), onchange: e => setControlsHidden(e.target.checked)});
    const ok = el('button', {type: 'button', class: 'modeler-button modeler-primary', onclick: closeControls}, t("modeler.controlsOk"));
    const close = iconButton('close', t("modeler.close"), closeControls);
    const card = el('div', {class: 'modeler-controls-card', role: 'dialog', 'aria-label': t("modeler.controlsTitle")}, [
      el('div', {class: 'modeler-controls-head'}, [el('h2', {text: t("modeler.controlsTitle")}), close]),
      el('p', {class: 'modeler-controls-lede', text: t("modeler.controlsLede")}),
      el('div', {class: 'modeler-controls-grid'}, [
        group(t("modeler.controlsLook"), [[t("modeler.keysOrbitKeys"), t("modeler.keysOrbit")], [t("modeler.keysPanKeys"), t("modeler.keysPan")], [t("modeler.keysWheel"), t("modeler.keysZoom")], ['Numpad 1 / 3 / 7', t("modeler.keysViews")], ['Numpad .', t("modeler.frameSelected")]]),
        group(t("modeler.controlsSelect"), [[t("modeler.keysClickKeys"), t("modeler.keysClick")], ['Alt+click', t("modeler.keysLoopSelect")], ['A', t("modeler.selectAll")], ['L', t("modeler.selectLinked")], ['Tab', t("modeler.keysTab")], ['1 2 3', t("modeler.keysSelectMode")]]),
        group(t("modeler.controlsShape"), [['G / R / S', t("modeler.keysTransform")], ['G G', t("modeler.keysEdgeSlide")], ['X Y Z', t("modeler.keysAxis")], ['E', t("modeler.extrude")], ['Ctrl+click', t("modeler.keysAddPoint")], ['F', t("modeler.fill")], ['M', t("modeler.merge")], ['Ctrl+R', t("modeler.keysLoopCut")], ['O', t("modeler.softSelect")], ['X / Delete', t("modeler.deleteSelected")]]),
        group(t("modeler.controlsBones"), [[t("modeler.keysDragKeys"), t("modeler.keysDrag")], [t("modeler.keysStretchKeys"), t("modeler.keysStretch")], ['E', t("modeler.extrudeBone")], ['Ctrl+Z', t("modeler.undo")]])]),
      el('div', {class: 'modeler-controls-foot'}, [el('label', {class: 'modeler-check'}, [hide, t("modeler.controlsHide")]), ok])]);
    controls = el('div', {class: 'modeler-controls', onpointerdown: e => { if (e.target === controls) closeControls(); }}, [card]);
    stage.append(controls);
    ok.focus();
  }
  function closeControls() { if (!controls) return; controls.remove(); controls = null; canvas.focus(); }

  // ---------- click and drag (tweak) ----------
  // Dragging works like moving a node in the animation: in Bones mode a joint
  // swings its bone (and everything below it) around the bone's start, and
  // Ctrl+drag stretches it instead. Parts (Object mode) and the points under
  // the pointer (Edit mode) simply follow the pointer. G, R and S still work.
  function descendants(id) {
    const out = [], queue = [id];
    for (let i = 0; i < queue.length; i++) for (const b of model.bones) if (b.parent === queue[i]) { out.push(b); queue.push(b.id); }
    return out;
  }
  const connected = (b, parent) => parent && M.length(M.sub(parent.tail, b.head)) < 1e-6;
  /** The modal a drag starting on `hit` begins, or null. `stretch` is Ctrl. */
  function tweakModal(hit, start, stretch) {
    const before = snapshot();
    const modal = (kind, points, pivot) => {
      if (refuseMerged(points.map(q => q.bone))) return 'refused';
      const target = {kind: 'bones', points, start: points.map(q => q.bone[q.end].slice()), pivot};
      return {kind, target, before, pivot, pivotScreen: frame.project(pivot), start: {...start}, mouse: {...start}, axis: null, axisName: '', axisColor: VIEW_COLORS.ring, tweak: true, stretch};
    };
    if (S.mode === 'bones') {
      let bone = model.bones.find(b => b.id === hit.bone), end = hit.end;
      if (!bone) return null;
      const parent = model.bones.find(b => b.id === bone.parent);
      // A joint shared with the parent belongs to the parent, as in a Pivot figure.
      if (end === 'head' && connected(bone, parent)) { bone = parent; end = 'tail'; }
      S.bones = new Set([bone.id]); S.boneEnd = end;
      const below = descendants(bone.id).flatMap(b => [{bone: b, end: 'head'}, {bone: b, end: 'tail'}]);
      if (end === 'tail') {
        const points = [{bone, end: 'tail'}, ...below];
        // Swing around the bone's start (length kept), or stretch: the end follows the pointer and the bones below ride along.
        return stretch ? modal('grab', points, bone.tail.slice()) : modal('rotate', points, bone.head.slice());
      }
      // The middle of a bone joined to its parent swings it like its end does, so the skeleton never comes apart.
      if (end === null && connected(bone, parent)) return modal('rotate', [{bone, end: 'tail'}, ...below], bone.head.slice());
      // A free start or the middle of a free bone moves the bone with everything below it; Ctrl+drag on the start moves the start alone.
      if (end === 'head' && stretch) return modal('grab', [{bone, end: 'head'}], bone.head.slice());
      return modal('grab', [{bone, end: 'head'}, {bone, end: 'tail'}, ...below], (end === 'head' ? bone.head : M.lerp(bone.head, bone.tail, .5)).slice());
    }
    if (S.mode === 'object') { if (!S.parts.has(hit.part)) { S.parts = new Set([hit.part]); S.active = hit.part; } }
    else if (!hit.verts.every(v => S.verts.has(v))) S.verts = new Set(hit.verts);
    const target = transformTarget(); if (!target) return null;
    return {kind: 'grab', target, before, pivot: target.pivot, pivotScreen: frame.project(target.pivot), start: {...start}, mouse: {...start}, axis: null, axisName: '', axisColor: VIEW_COLORS.ring, tweak: true};
  }

  // ---------- pointer ----------
  const local = e => { const box = canvas.getBoundingClientRect(); return {x: e.clientX - box.left, y: e.clientY - box.top}; };
  let drag = null;
  // A press anywhere in 3D Nowdz outside the open popover closes it, as a press in the view always did.
  root.addEventListener('pointerdown', e => { if (pop && !pop.contains(e.target)) closePopover(); }, {signal, capture: true});
  canvas.addEventListener('pointerdown', e => {
    closePopover(); canvas.focus();
    const p = local(e); S.pointer = p;
    if (S.refModal) { e.preventDefault(); finishRefModal(e.button !== 2); return; }
    // Clicking in the view leaves the reference image (it stays where it is).
    if (S.ref && e.button === 0) { S.ref = null; renderOutliner(); draw(); }
    if (S.modal && [...TRANSFORMS, 'inset', 'bevel', 'slide', 'loopslide'].includes(S.modal.kind)) { e.preventDefault(); if (e.button === 2) cancelModal(); else confirmModal(); return; }
    if (S.modal?.kind === 'knife') {
      e.preventDefault();
      if (e.button === 2) { cancelModal(); return; }
      if (e.button === 1) { drag = {kind: 'orbit', last: p}; canvas.setPointerCapture(e.pointerId); return; }
      const hit = knifeSnap(p.x, p.y, e.ctrlKey || e.metaKey);
      if (hit) { S.modal.path.push(hit); setStatus(); draw(); } else toast(t("modeler.knifeClickEdge"));
      return;
    }
    if (S.modal?.kind === 'loopcut') {
      e.preventDefault();
      if (e.button === 2) { cancelModal(); return; }
      placeLoopCut(pickEdge(p.x, p.y), S.modal.cuts);
      return;
    }
    if (S.brushResize) { e.preventDefault(); endBrushResize(e.button === 0); return; }
    const orbit = e.button === 1 || e.button === 2 || (e.button === 0 && e.altKey && S.mode !== 'edit');
    canvas.setPointerCapture(e.pointerId);
    // While painting, an Alt+click that doesn't move (Alt+drag still orbits) highlights a part or
    // un-highlights it: the brush then paints only highlighted parts.
    if (orbit) { drag = {kind: e.shiftKey ? 'pan' : 'orbit', last: p, start: p, button: e.button, maskClick: e.button === 0 && e.altKey && paintingNow()}; e.preventDefault(); return; }
    // Connect to…: the next click on a point joins it to the one the menu was opened on.
    if (e.button === 0 && S.connect) {
      const q = part(S.connect.part), v = S.mode === 'edit' && q && S.active === q.id ? pointAt(p.x, p.y) : null, from = S.connect.from;
      S.connect = null;
      if (v !== null && v !== from) joinPoints(q, from, v); else { toast(t("modeler.connectCancelled")); draw(); }
      return;
    }
    // Bones mode: drag the orange origin dot to move it.
    if (e.button === 0 && S.mode === 'bones' && !S.posing && !paintingNow() && nearOrigin(p)) { drag = {kind: 'origin', before: snapshot(), through: originOf(model).slice(), moved: false}; return; }
    // Paint mode: a stroke is one undo step; Fill and Sample act on the click.
    if (e.button === 0 && texPaint.active()) { if (texPaint.down(p, e) === 'stroke') drag = {kind: 'texpaint'}; return; }
    // Weight painting: a stroke is one undo step; Ctrl paints the other way (Add ↔ Remove).
    // While painting, Shift+click picks another bone to paint.
    // Select points: a click picks a point (Shift adds or drops one), a drag picks the points seen in its box
    // (Shift adds, Ctrl takes away).
    if (e.button === 0 && paintingNow() && brush().mode === 'select') { drag = {kind: 'pointbox', start: p, end: null, add: e.shiftKey, remove: e.ctrlKey || e.metaKey}; return; }
    // With Paint only selected points, a Shift+click on a point adds or drops it instead.
    if (e.button === 0 && paintingNow() && e.shiftKey) { if (brush().points && pointNear(p)) { pickPaintPoint(p, true); return; } const h = pick(p.x, p.y); if (h?.bone) { if (brush().multi) { if (!S.bones.has(h.bone)) S.bones.add(h.bone); else if (S.bones.size > 1) S.bones.delete(h.bone); } else S.bones = new Set([h.bone]); renderProps(); renderPaintTools(); setStatus(); draw(); } return; }
    if (e.button === 0 && paintingNow() && brush().mode === 'fill') { fillWeights(p); return; }
    if (e.button === 0 && paintingNow() && brush().mode === 'sample') { sampleWeight(p); setPaintTool(brush().back ?? 'draw'); return; }
    if (e.button === 0 && paintingNow() && brush().mode === 'gradient') { drag = {kind: 'gradient', start: p, end: null}; return; }
    if (e.button === 0 && paintingNow()) { drag = {kind: 'paint', parts: new Map(), touched: new Set(), last: null, invert: e.ctrlKey || e.metaKey, where: where()}; paintTo(drag, pointerSample(p, e), drag.invert); return; }
    // Pose mode: drag a bone to turn it (a joint shared with its parent turns the parent, as on the stage).
    if (e.button === 0 && S.mode === 'bones' && S.posing) {
      const hit = pick(p.x, p.y);
      if (!hit?.bone) { if (!e.shiftKey) { S.bones = new Set(); renderProps(); draw(); } return; }
      let bone = model.bones.find(b => b.id === hit.bone);
      const parent = model.bones.find(b => b.id === bone.parent);
      if (hit.end === 'head' && parent && connected(bone, parent)) bone = parent;
      S.bones = new Set([bone.id]); renderProps(); setStatus();
      drag = {kind: 'pose', bone: bone.id, pose: S.pose, start: p, pivot: (poseFrames(model, S.pose).get(bone.id)?.at ?? bone.head).slice()};
      return;
    }
    if (e.button === 0) drag = {kind: 'press', start: p, last: p, event: e, hit: e.shiftKey || (e.altKey && S.mode === 'edit') ? null : pick(p.x, p.y)};
  }, {signal});
  canvas.addEventListener('pointermove', e => {
    const p = local(e); S.pointer = p;
    if (S.refModal) { S.refModal.mouse = p; applyRefModal(e.shiftKey); return; }
    if (S.modal && TRANSFORMS.includes(S.modal.kind)) { S.modal.mouse = p; S.modal.snap = S.modal.tweak ? e.shiftKey : e.ctrlKey; applyTransform(); return; }
    if (S.modal?.kind === 'inset') { S.modal.mouse = p; applyInset(); return; }
    if (S.modal?.kind === 'bevel') { S.modal.mouse = p; applyBevel(); return; }
    if (S.modal?.kind === 'loopcut') { const edge = pickEdge(p.x, p.y), part = activePart(); S.modal.ring = edge && part ? M.edgeRing(part.mesh, edge) : null; S.hover = edge ? {edge} : null; draw(); return; }
    if (S.modal?.kind === 'loopslide') { S.modal.mouse = p; applyLoopSlide(); return; }
    if (S.modal?.kind === 'knife' && !drag) { S.modal.hover = knifeSnap(p.x, p.y, e.ctrlKey || e.metaKey); draw(); return; }
    if (S.modal?.kind === 'slide') { S.modal.mouse = p; applyEdgeSlide(); return; }
    if (S.brushResize) { moveBrushResize(p); return; }
    if (!drag) { if (paintingNow() || texPaint.active() || S.connect) draw(); return; }
    if (drag.kind === 'paint') { paintTo(drag, pointerSample(p, e), drag.invert); return; }
    if (drag.kind === 'texpaint') { texPaint.move(p, e); return; }
    if (drag.kind === 'pointbox') { if (drag.end || Math.hypot(p.x - drag.start.x, p.y - drag.start.y) >= 4) { drag.end = p; draw(); } return; }
    if (drag.kind === 'gradient') { drag.end = p; draw(); return; }
    if (drag.kind === 'pose') { poseDrag(drag, p); return; }
    if (drag.kind === 'origin') { setOrigin(model, screenToWorld(p, drag.through)); drag.moved = true; draw(); return; }
    const dx = p.x - drag.last.x, dy = p.y - drag.last.y; drag.last = p;
    if (drag.kind === 'orbit') { S.camera.yaw -= dx * .008; S.camera.pitch = Math.max(-1.55, Math.min(1.55, S.camera.pitch + dy * .008)); S.camera.ortho = false; draw(); }
    else if (drag.kind === 'pan') { const u = frame.unitsPerPixel(S.camera.target); S.camera.target = M.add(S.camera.target, M.add(M.scale(frame.right, -dx * u), M.scale(frame.up, dy * u))); draw(); }
    else if (drag.kind === 'press' && Math.hypot(p.x - drag.start.x, p.y - drag.start.y) > 4) {
      const tweak = drag.hit ? tweakModal(drag.hit, drag.start, e.ctrlKey || e.metaKey) : null;
      if (tweak === 'refused') { drag.kind = 'refused'; renderOutliner(); renderProps(); }
      else if (tweak) { drag.kind = 'tweak'; S.modal = tweak; S.modal.mouse = p; renderHeader(); renderOutliner(); renderProps(); setStatus(); applyTransform(); }
      else { drag.kind = 'box'; S.modal = {kind: 'box', box: {x0: drag.start.x, y0: drag.start.y, x1: p.x, y1: p.y}}; }
    }
    else if (drag.kind === 'box') { S.modal.box.x1 = p.x; S.modal.box.y1 = p.y; draw(); }
  }, {signal});
  canvas.addEventListener('pointerup', e => {
    if (!drag) return;
    const d = drag; drag = null;
    if (d.kind === 'pose') { renderProps(); return; }
    if (d.kind === 'texpaint') { texPaint.up(); return; }
    if (d.kind === 'origin') { if (d.moved) { S.lastOp = null; S.undo.push(d.before); if (S.undo.length > 120) S.undo.shift(); S.redo = []; refresh(); } return; }
    // A right-click that doesn't move (a right-drag orbits) opens the menu for what is under the pointer.
    if (d.kind === 'orbit' && d.button === 2 && (({x, y}) => Math.hypot(x - d.start.x, y - d.start.y))(local(e)) < 4) { viewMenu(d.start, e); return; }
    if (d.kind === 'gradient') { if (d.end) applyGradient(d.start, d.end); draw(); return; }
    if (d.kind === 'pointbox') { if (d.end) boxPaintPoints(d.start, d.end, d); else pickPaintPoint(d.start, d.add); draw(); return; }
    if (d.kind === 'paint') { if (d.touched.size) { S.lastOp = null; S.undo.push(strokeUndo(d)); if (S.undo.length > 120) S.undo.shift(); S.redo = []; touch(); } return; }
    if (d.maskClick && (({x, y}) => Math.hypot(x - d.start.x, y - d.start.y))(local(e)) < 4) { const poly = pickPolygon(S.polys, d.start.x, d.start.y); if (poly) selectPart(poly.item.partId, true); return; }
    if (d.kind === 'press' && S.mode === 'edit' && (e.ctrlKey || e.metaKey)) addPointAt(d.start);
    else if (d.kind === 'press') clickSelect(d.start.x, d.start.y, e);
    else if (d.kind === 'box') { const box = S.modal?.box; S.modal = null; if (box) boxSelect(box, e.shiftKey); }
    else if (d.kind === 'tweak' && S.modal?.tweak) confirmModal();
  }, {signal});
  canvas.addEventListener('contextmenu', e => e.preventDefault(), {signal});
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    // Bevel: the wheel adds or removes segments.
    if (S.modal?.kind === 'bevel') { if (!S.modal.points) { S.modal.segments = Math.max(1, Math.min(12, S.modal.segments + (e.deltaY < 0 ? 1 : -1))); applyBevel(); } return; }
    if (S.modal?.kind === 'loopcut') {
      S.modal.cuts = Math.max(1, Math.min(M.LOOP_CUTS_MAX, S.modal.cuts + (e.deltaY < 0 ? 1 : -1))); setStatus(); draw(); return;
    }
    // While moving with soft select, the wheel grows or shrinks its circle (as in Blender).
    const target = S.modal?.target;
    if (target?.soft && TRANSFORMS.includes(S.modal.kind)) {
      S.softRadius = Math.max(.01, Math.min(10, S.softRadius * Math.exp(-Math.max(-1, Math.min(1, e.deltaY * .002)))));
      target.soft = softOf(target); applyTransform(); setStatus(); return;
    }
    const k = Math.exp(Math.max(-1, Math.min(1, e.deltaY * (e.ctrlKey ? .01 : .0015))));
    S.camera.dist = Math.max(.15, Math.min(60, S.camera.dist * k)); draw();
  }, {signal, passive: false});

  // ---------- keyboard ----------
  const typing = e => /^(INPUT|SELECT|TEXTAREA)$/.test(e.target?.tagName ?? '') && e.target.type !== 'checkbox' && e.target.type !== 'range';
  // Keys typed in a box go to the box first (Enter finishes a rename there), then stop at the modeler, so the app's
  // shortcuts never see them. (Stopping them here, on the way down, kept every box from seeing its own keys.)
  root.addEventListener('keydown', e => { if (!typing(e)) return; if (e.key === 'Escape') e.target.blur(); e.stopPropagation(); }, {signal});
  window.addEventListener('keydown', e => {
    if (!root.isConnected) return;
    if (typing(e)) return;
    // The controls card takes the keyboard while it is open: Esc closes it, Tab and Enter work its buttons.
    if (controls) { if (e.key === 'Escape') { e.preventDefault(); closeControls(); } e.stopPropagation(); return; }
    if (confirmBox) {
      if (e.key === 'Escape') { e.preventDefault(); closeConfirm(); }
      else if (e.key === 'Enter') { e.preventDefault(); (confirmBox.contains(document.activeElement) && document.activeElement.tagName === 'BUTTON' ? document.activeElement : confirmBox.querySelector('.modeler-primary'))?.click(); }
      e.stopPropagation(); return;
    }
    // The UV editor takes the keys while the pointer is over it (or a move there is running).
    if (uvEditor.key(e)) { e.preventDefault(); e.stopPropagation(); return; }
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key, ctrl = e.ctrlKey || e.metaKey;
    let handled = true;
    // A selected reference image takes the arrow keys, G and S (as its own view shows it).
    const ref = !S.modal && S.ref ? selectedRef() : null;
    if (S.brushResize) {
      if (key === 'Enter' || key === ' ') endBrushResize(true);
      else if (key === 'Escape') endBrushResize(false);
    }
    else if (S.refModal) {
      if (['x', 'y', 'z'].includes(key) && !ctrl) setRefAxis(key.toUpperCase());
      else if (key === 'Enter' || key === ' ') finishRefModal(true);
      else if (key === 'Escape') finishRefModal(false);
      else if (!ctrl && (key === 'g' || key === 's')) { const m = S.refModal; finishRefModal(false); startRefModal(key === 'g' ? 'move' : 'scale'); if (S.refModal) S.refModal.mouse = m.mouse; }
    }
    else if (ref && !ctrl && !e.altKey && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(key)) {
      const step = e.shiftKey ? .1 : .01;
      nudgeRef(key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0, key === 'ArrowUp' ? step : key === 'ArrowDown' ? -step : 0);
    }
    else if (ref && !ctrl && !e.altKey && (key === 'g' || key === 's')) startRefModal(key === 'g' ? 'move' : 'scale');
    else if (ref && key === 'Escape') { S.ref = null; refresh(); }
    else if (S.modal && TRANSFORMS.includes(S.modal.kind) && ['x', 'y', 'z'].includes(key) && !ctrl) setAxis(key.toUpperCase());
    else if (S.modal && (key === 'Enter' || key === ' ')) confirmModal();
    else if (S.modal && key === 'Escape') cancelModal();
    else if (S.modal?.kind === 'knife' && key !== 'Backspace') { /* other keys wait until the cut is done */ }
    else if (S.modal?.kind === 'grab' && !S.modal.tweak && S.modal.target?.kind === 'verts' && key === 'g' && !ctrl) startEdgeSlide();
    else if (S.modal && TRANSFORMS.includes(S.modal.kind) && !ctrl && (/^[0-9.]$/.test(key) || key === '-' || key === 'Backspace')) {
      // Typing a value, as in Blender; '-' flips the sign, Backspace takes a character off.
      const m = S.modal, text = m.typed ?? '';
      m.typed = key === 'Backspace' ? text.slice(0, -1) : key === '-' ? (text.startsWith('-') ? text.slice(1) : '-' + text) : key === '.' && text.includes('.') ? text : text + key;
      applyTransform(); setStatus();
    }
    else if (S.modal && !ctrl && ['g', 'r', 's'].includes(key)) switchTransform({g: 'grab', r: 'rotate', s: 'scale'}[key]);
    else if (S.modal?.kind === 'loopcut' && ['+', '=', '-'].includes(key)) { S.modal.cuts = Math.max(1, Math.min(M.LOOP_CUTS_MAX, S.modal.cuts + (key === '-' ? -1 : 1))); setStatus(); draw(); }
    else if (S.modal) handled = false;
    // Weight painting, with Blender's keys: F size, Shift+F strength, Ctrl+X fill, Shift+X sample.
    else if (paintingNow() && !e.altKey && key === 'f' && !ctrl) startBrushResize(e.shiftKey ? 'strength' : 'radius');
    else if (paintingNow() && !e.altKey && key === 'x' && ctrl && !e.shiftKey) fillWeights(S.pointer);
    else if (paintingNow() && !e.altKey && key === 'x' && e.shiftKey && !ctrl) sampleWeight(S.pointer);
    else if (paintingNow() && brush().points && key === 'a' && !ctrl && !e.shiftKey) selectAllPaintPoints(!e.altKey);
    // Paint mode: F size, Shift+F strength, S (or Shift+X) picks the colour under the pointer, Esc drops the stroke.
    else if (texPaint.active() && !e.altKey && key === 'f' && !ctrl) startBrushResize(e.shiftKey ? 'strength' : 'radius');
    else if (texPaint.active() && texPaint.key(e, key, ctrl)) { /* used */ }
    else if (ctrl && key === 's' && !e.shiftKey && !e.altKey) saveProgress();
    else if (ctrl && key === 'z') e.shiftKey ? redo() : undo();
    // Alt+Z: X-ray, as in Blender (select and see points on the far side too).
    else if (e.altKey && !ctrl && (key === 'z' || e.code === 'KeyZ')) { S.xray = !S.xray; toast(t(S.xray ? "modeler.xrayOn" : "modeler.xrayOff")); refresh(); }
    else if (ctrl && key === 'y') redo();
    else if (ctrl && key === 'g' && S.mode === 'object') groupIntoFolder();
    else if (key === 'Escape' && S.connect) { S.connect = null; toast(t("modeler.connectCancelled")); draw(); }
    else if (ctrl && e.altKey && e.shiftKey && key === 's') startShear();
    else if (ctrl && key === 'e' && S.mode === 'edit') bridgeSelected();
    else if (ctrl && key === 'r') startLoopCut();
    else if (ctrl && key === 'b' && S.mode === 'edit') startBevel(e.shiftKey);
    else if (ctrl && key === 't' && S.mode === 'edit') triangulateSelected();
    else if ((key === 'j' || e.code === 'KeyJ') && e.altKey && S.mode === 'edit') trisToQuadsSelected();
    else if (S.modal?.kind === 'knife' && key === 'Backspace') { S.modal.path.pop(); setStatus(); draw(); }
    else if (key === 'k' && !ctrl && S.mode === 'edit' && !S.modal) startKnife();
    else if (key === 'u' && !ctrl && (S.mode === 'edit' || S.mode === 'object') && !S.modal) { const r = canvas.getBoundingClientRect(); unwrapMenu(S.pointer ? pointAnchor({clientX: r.left + S.pointer.x, clientY: r.top + S.pointer.y}) : root); }
    else if (ctrl && key === 'l') { if (S.mode === 'edit' && activePart()) { S.verts = M.linkedVerts(activePart().mesh, S.verts); refresh(); } }
    else if (ctrl && (key === '+' || key === '=')) { if (S.mode === 'edit' && activePart()) { S.verts = M.growSelection(activePart().mesh, S.verts); refresh(); } }
    else if (ctrl && key === 'x' && S.mode === 'edit') dissolve();
    else if (ctrl) handled = false;
    // Paint mode has no tools that change the model's shape: only the view's keys work.
    else if (texPaint.active() && !(e.code ?? '').startsWith('Numpad') && !['.', '?', 'Escape'].includes(key)) handled = false;
    else if (key === 'Tab') setMode(S.mode === 'edit' ? 'object' : 'edit');
    else if (key === 'g') startTransform('grab');
    else if (key === 'r') startTransform('rotate');
    else if (key === 's') startTransform('scale');
    else if (key === 'e' && e.shiftKey && !ctrl && S.mode === 'edit') { const p = editPart(), edges = p ? M.edgesFromVerts(p.mesh, S.verts) : []; setCrease(edges.length && edges.every(([a, b]) => p.mesh.vdata?.crease?.[M.edgeKey(a, b)]) ? 0 : 1); }
    else if (key === 'e') extrude();
    else if (key === 'i' && S.mode === 'edit') startInset();
    else if ((key === 'o' || e.code === 'KeyO') && e.altKey && S.mode === 'edit') { S.soft = true; S.softConnected = !S.softConnected; toast(t(S.softConnected ? "modeler.softConnectedOn" : "modeler.softConnectedOff")); renderProps(); }
    else if (key === 'o' && S.mode === 'edit') { S.soft = !S.soft; toast(t(S.soft ? "modeler.softOn" : "modeler.softOff")); renderProps(); }
    else if (key === 'm' && S.mode === 'edit') merge();
    else if (key === 'f' && S.mode === 'edit') fill();
    else if (key === 'p' && S.mode === 'edit') separate();
    else if (key === 'v' && !ctrl && S.mode === 'edit') ripSelected();
    else if (key === 'x' || key === 'Delete') deleteSelection();
    else if (key === 'd' && e.shiftKey) S.mode === 'edit' ? duplicateSelected() : duplicateParts();
    else if (key === 'a' && e.altKey) { S.verts = new Set(); S.parts = new Set(); S.bones = new Set(); refresh(); }
    else if (key === 'a') selectAll();
    else if (key === 'l' && S.mode === 'edit' && S.pointer) { const hit = pick(S.pointer.x, S.pointer.y); if (hit?.verts) { S.verts = new Set([...S.verts, ...M.linkedVerts(activePart().mesh, new Set(hit.verts))]); refresh(); } }
    else if (key === 'h' && S.mode === 'edit' && e.altKey) revealHidden();
    else if (key === 'h' && S.mode === 'edit') hideSelected(e.shiftKey);
    else if (key === 'h' && S.mode === 'object') { if (S.parts.size) commit(() => { for (const id of S.parts) part(id).visible = false; }); else commit(() => model.parts.forEach(p => { p.visible = true; })); }
    else if (key === 'n' && e.shiftKey && S.mode === 'edit' && activePart()) commit(() => { M.recalculateNormals(activePart().mesh); S.cache.delete(S.active); });
    else if (['1', '2', '3'].includes(key) && S.mode === 'edit' && e.code?.startsWith('Digit')) { S.selectMode = {1: 'vert', 2: 'edge', 3: 'face'}[key]; refresh(); }
    else if (e.code === 'Numpad1') setView(ctrl ? 'back' : 'front');
    else if (e.code === 'Numpad3') setView(ctrl ? 'left' : 'right');
    else if (e.code === 'Numpad7') setView(ctrl ? 'bottom' : 'top');
    else if (e.code === 'Numpad5') { S.camera.ortho = !S.camera.ortho; refresh(); }
    else if (e.code === 'NumpadDecimal' || key === '.') frameSelected();
    else if (key === '?') showControls();
    else if (key === 'Escape') { if (pop) closePopover(); else if (S.mode !== 'object') setMode('object'); }
    else handled = false;
    // While the modeler is open the app underneath gets no shortcuts.
    if (handled) e.preventDefault();
    e.stopImmediatePropagation();
  }, {signal, capture: true});
  window.addEventListener('resize', draw, {signal});

  // ---------- lifecycle ----------
  const hasWork = () => model.parts.length > 0 || model.references.length > 0 || model.bones.length > 0;
  /** The model as it stands, to come back to: where you were (mode, part and selection), so
   * coming back carries straight on, and (in memory only, never stored) the undo history. */
  function draftNow({history = true} = {}) {
    const where = {mode: S.mode, selectMode: S.selectMode, active: S.active, parts: [...S.parts], verts: [...S.verts], uv: uvEditor.open};
    return {model: structuredClone(model), camera: structuredClone(S.camera), where, ...(history ? {history: {undo: S.undo, redo: S.redo, images: imagePool.entries()}} : {})};
  }
  // ---------- saving progress ----------
  // The unfinished model is kept with the project: every few seconds after a change
  // (so a crash or closing the app keeps it), on Close, and with File › Save progress
  // (Ctrl+S), which also saves the project. Model files (.nowdz) hold it on their own.
  const progressMark = () => `${S.undo.length}/${S.redo.length}/${imageKey(S.undo.at(-1) ?? '')}`;
  let savedMark = progressMark();
  const autosave = setInterval(() => {
    if (finished || S.modal || S.drag) return;
    const mark = progressMark(); if (mark === savedMark) return;
    savedMark = mark; if (hasWork()) onSave?.(draftNow({history: false}), {quiet: true});
  }, 5000);
  function saveProgress() {
    if (S.modal) cancelModal();
    if (!hasWork()) { toast(t("modeler.nothingToSave")); return; }
    savedMark = progressMark();
    Promise.resolve(onSave?.(draftNow())).then(saved => { if (saved && !finished) toast(t("modeler.progressSaved")); });
  }
  function close() {
    if (blender.open?.owner === close) blender.open = null;
    clearInterval(autosave);
    listeners.abort(); cancelAnimationFrame(frameRequest); clearTimeout(flashTimer); root.remove();
    // Its viewport's WebGL context and textures go with it (depth-pass.mjs release).
    S.depth.release();
    const changed = !finished && (S.undo.length > 0 || Boolean(draft?.model) || S.keepDraft) && hasWork();
    onClose?.(changed ? draftNow() : null);
  }
  let finishing = false;
  async function done() {
    if (finishing || finished) return;
    if (!model.parts.some(p => p.visible !== false && p.mesh.faces.length)) { toast(t("modeler.addAPartFirst")); return; }
    finishing = true;
    // Only WebP textures wait for converting; otherwise the model is handed over at once.
    const copy = structuredClone(model), converting = copy.textures?.some(texture => texture.src?.startsWith('data:image/webp;'));
    try {
      const stage = converting ? await withStageTextures(copy) : copy;
      // Glowing marks: their pictures are made now, from the textures as last painted (glow-images.mjs).
      let glow = null;
      if (hasGlow(stage)) try { glow = await glowImages(stage); } catch (error) { console.warn('3D Nowdz: the glowing marks could not be made', error); toast(t("modeler.glow.failed")); }
      onDone?.(stage, {glow}); finished = true; close();
    }
    catch (error) { toast(error.modelerMessage ? error.message : (error.message || t("modeler.couldNotAdd"))); }
    finally { finishing = false; }
  }
  // This tab now takes Blender's changes, including any saved while it was closed.
  blender.open = {owner: close, pullBlender, blenderClosed};
  // Whether Blender's tools can run here (the bundled engine, or an installed Blender).
  if (desktop()?.runBlenderEngine) engineStatus().then(info => { S.engineInfo = info; if (!finished) renderProps(); });
  if (blender.link && blender.link.waiting > blender.link.seen) queueMicrotask(pullBlender);
  syncRefs();
  if (!model.parts.length) S.camera = defaultCamera();
  if (draft?.camera) S.camera = {...S.camera, ...draft.camera};
  if (draft?.history) {
    imagePool.load(draft.history.images);
    S.undo = draft.history.undo ?? []; S.redo = draft.history.redo ?? [];
  }
  if (draft?.where?.uv) toggleUVEditor(true);
  if (draft?.where) {
    const w = draft.where, ids = new Set(model.parts.map(p => p.id));
    if (ids.has(w.active)) S.active = w.active;
    S.parts = new Set((w.parts ?? []).filter(id => ids.has(id)));
    if (['vert', 'edge', 'face'].includes(w.selectMode)) S.selectMode = w.selectMode;
    if (w.mode === 'edit' && activePart()) { S.mode = 'edit'; const n = activePart().mesh.verts.length; S.verts = new Set((w.verts ?? []).filter(v => Number.isInteger(v) && v >= 0 && v < n)); }
    else if (w.mode === 'bones') S.mode = 'bones';
  }
  // A draft with one part is ready to edit: select it so Tab works straight away.
  if (S.mode === 'object' && !S.parts.size && model.parts.length === 1) { S.parts = new Set([model.parts[0].id]); S.active = model.parts[0].id; }
  refresh();
  canvas.focus();
  if (!controlsHidden()) showControls();
  if (repairedAtStart.length) toast(t("modeler.partsRepaired", {parts: repairedAtStart.join(', ')}));
  const api = {close, requestClose, element: root, get state() { return S; }, get model() { return model; }, get frame() { return frame; }, setMode, startTransform, extrude, addBaseCharacter, addPrimitive, selectAll, setView, applyColor,
    /** Where a model-space point is on screen, in client coordinates (for tests and tours). */
    screenPoint(p) { const q = frame?.project(p), box = canvas.getBoundingClientRect(); return q?.ok ? {x: box.left + q.x, y: box.top + q.y} : null; },
    showControls, closeControls, unwrap, toggleUVEditor, paintTexture, joinToMiddle, setMirror, openModelData, importRiggedFiles, loadSkeletonData, add2DFace, paintFaceState, previewFace, renderProps, get uvEditor() { return uvEditor; },
    /** Redraw after the model was changed from outside (tests). */
    refresh() { S.cache.clear(); refresh(); }};
  // Tests and tours reach the workspace through its element.
  Object.defineProperty(root, 'modeler', {value: api});
  return api;
}

export {DEFAULT_PALETTE, otherSide};
