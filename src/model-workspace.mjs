/** The Model tab's place in the app (StykNowdz): 3D Nowdz opened on a new or placed model, the models in progress
 * kept with their project, Paint texture's session in the Draw tab with its Model preview, the face panel a face badge
 * opens, and the figure menu's 3D items. app.mjs makes one with what it needs of the app (`app`) and calls it.
 * docs/BLENDER-LITE.md, docs/FACE-RIG.md; what of it still waits for the Rust engine: docs/RUST-PORT.md. */
import {t as interfaceText} from './localization.mjs';
import {messageTuple} from './localization-bindings.mjs';
import {encodeDrawingPNG, decodeDrawingPNGBytes} from './drawing-png.mjs';
import {pictureTiles} from './drawing-tiles.mjs';
import {createBlankDocument} from './startup-document.mjs';
import {limbHandles} from './spatial-limbs.mjs';

/** `app`: the editor and state, the project tabs, the live builder mode and drawing controller (getters), and the
 * app's own actions (status, notify, toast, fail, pause, finishCurrentEdit, syncShell, requestRender, queueUI,
 * scheduleRecovery, saveNative, bandSession, selection, isLocked, invalidateHandles). */
/** A picture's straight RGBA pixels at `width` × `height`: a PNG of that size exactly as stored, anything else drawn
 * through a canvas. */
async function picturePixels(src, width, height) {
  const png = /^data:image\/png;base64,/i.exec(src);
  if (png) {
    try {
      const decoded = await decodeDrawingPNGBytes(Uint8Array.from(atob(src.slice(png[0].length)), c => c.charCodeAt(0)));
      if (decoded.width === width && decoded.height === height) return decoded.pixels;
    } catch { /* drawn below */ }
  }
  // Decoded through an <img>: fetch() may not read data URLs here (index.html's connect-src), images may (img-src).
  const image = new Image();
  image.src = src;
  await image.decode();
  const canvas = new OffscreenCanvas(width, height), g = canvas.getContext("2d");
  g.drawImage(image, 0, 0, width, height);
  return g.getImageData(0, 0, width, height).data;
}

/** Fills the paint project just opened in tab `tab` with `build()`. When that fails (a picture that won't open, say),
 * the half-made project closes, with nothing in it to keep, and `back()` returns to 3D Nowdz before the failure goes on:
 * otherwise it stayed open without the Done and Cancel band, and the only way back was closing its tab by hand. */
export async function buildPaintProject(projects, editor, tab, build, back) {
  try { await build(); }
  catch (error) {
    try { editor.markSaved(); await projects.close(tab); } catch { /* left open for the person to close */ }
    await back();
    throw error;
  }
}

/** The active drawing layer's first cel, made at the canvas's top left and given `pixels`, as one engine commit. */
async function paintCel(editor, pixels, width, height) {
  const tiles = pictureTiles(pixels, width, height);
  if (!tiles.length) return;
  const target = editor.prepareDrawingCel({pixelsPerUnit: 1, world: {x: 0, y: 0}});
  editor.commitDrawingPixels(target, tiles, "Place texture");
}

/** Whether a pointer press is down now: the face panel, asked for by a press, opens when it ends (FacePanel.show). */
let pressing = false;
for (const [type, down] of [['pointerdown', true], ['pointerup', false], ['pointercancel', false]]) globalThis.addEventListener?.(type, () => { pressing = down; }, true);

export function createModelWorkspace(app) {
  const {toast, notify, status, fail, pause, finishCurrentEdit, syncShell, requestRender, queueUI, scheduleRecovery, saveNative,
    bandSession, selection, isLocked, invalidateHandles} = app;
  /** 3D Nowdz (docs/BLENDER-LITE.md): the 3D modeler. New models are imported as a
   * figure; a figure made in it reopens with its model and updates in place. */
  /** Open a .nowdz model file in 3D Nowdz (opening it first; it asks before replacing a model in progress). */
  async function openModelFileInModeler(file) {
    const data = await file.text();
    if (modelerOpen) { modelerApi?.openModelData(data, file.name); return; }
    if (app.builderMode?.active) { toast(interfaceText("modeler.finishBuildFirst"), "modeler.finishBuildFirst", {}); return; }
    if (bandSession() === "paint") { toast(interfaceText("modeler.paint.finishFirst"), "modeler.paint.finishFirst", {}); return; }
    await openBlenderLite(false, {openFile: {data, name: file.name}});
  }
  function modelSourceOf(figure) { return figure?._styk?.modelSource ?? null; }
  /** A placed model as 3D Nowdz opens it, with its reference images: kept in its figure (`_styk.modelReferences`), or
   * by projects saved before that beside the model (the project's `_styk.modelReferences`, by figure type). */
  function withKeptReferences(source, typeId, figure = app.editor.figure) {
    const own = figure?._styk?.modelReferences;
    const kept = Array.isArray(own) ? own : app.editor.report?._styk?.modelReferences?.[String(typeId)];
    return source && kept?.length && !source.references?.length ? {...source, references: kept} : source;
  }
  function canEditModel() { return !app.builderMode?.active && Boolean(modelSourceOf(app.editor.figure)) && !isLocked(app.editor.selectedUid); }
  let modelerOpen = false, modelerApi = null;
  /** Unfinished 3D Nowdz models are kept with their project (`_styk.modelDrafts`), so
   * saving the project saves the modeling in progress and opening it carries on:
   * 'new' for a new model, a figure type id for edits of an existing one. 3D Nowdz
   * keeps them up to date while open, on Close, and with Save progress (Ctrl+S).
   * Undo history stays in this session only (per document, in memory). Older
   * versions kept a new model in localStorage: it is picked up once, by the next
   * project to open 3D Nowdz. */
  const modelHistories = new WeakMap(), MODEL_DRAFT_KEY = "stykNowdz.modelDraft";
  function modelDraftOf(key, doc = app.editor.report) {
    const stored = doc?._styk?.modelDrafts?.[key];
    if (stored?.model) return {...stored, history: modelHistories.get(doc)?.get(key)};
    if (key !== "new") return null;
    try { const saved = JSON.parse(localStorage.getItem(MODEL_DRAFT_KEY) || "null"); return saved?.model ? saved : null; } catch { return null; }
  }
  /** Keeps (or with no draft, drops) the model in progress under `key` in its project, through the engine
   * (`keepModelDraft`): no undo step, but the project is changed. A project that is not the open one takes it when it
   * is open again (`sync`). Its 3D Nowdz undo history is kept beside it for this session only. */
  const waitingDrafts = new WeakMap();
  function keepModelDraft(key, draft, {doc = app.editor.report, owner = app.editor} = {}) {
    if (!doc) return;
    const histories = modelHistories.get(doc) ?? new Map();
    modelHistories.set(doc, histories);
    if (draft?.history) histories.set(key, draft.history); else if (!draft) histories.delete(key);
    const kept = draft ? {model: draft.model, camera: draft.camera ?? null, where: draft.where ?? null} : null;
    if (owner.report === doc) owner.keepModelDraft(key, kept);
    else { const waiting = waitingDrafts.get(doc) ?? new Map(); waiting.set(key, kept); waitingDrafts.set(doc, waiting); }
    // A new model kept by an older version (outside any project) now belongs to this one.
    if (key === "new") try { localStorage.removeItem(MODEL_DRAFT_KEY); } catch { /* storage unavailable */ }
  }
  /** Drafts kept while their project was not the open one go into it now that it is. */
  function keepWaitingDrafts() {
    const doc = app.editor.report, waiting = doc && waitingDrafts.get(doc);
    if (!waiting) return;
    waitingDrafts.delete(doc);
    for (const [key, kept] of waiting) app.editor.keepModelDraft(key, kept);
  }
  function openModelWorkspace() {
    if (modelerOpen) return;
    if (app.builderMode?.active) { toast(interfaceText("modeler.finishBuildFirst"), "modeler.finishBuildFirst", {}); return; }
    if (bandSession() === "paint") { toast(interfaceText("modeler.paint.finishFirst"), "modeler.paint.finishFirst", {}); return; }
    openBlenderLite(canEditModel());
  }
  // While 3D Nowdz is open, Animate, Draw and Build close it (an unfinished model is kept for next time), then switch.
  document.addEventListener("click", (e) => {
    const button = modelerOpen && e.target.closest?.(".workspace-switch [data-workspace-mode]");
    if (!button || !modelerApi) return;
    e.preventDefault(); e.stopImmediatePropagation();
    modelerApi.requestClose(() => button.click());
  }, true);
  async function openBlenderLite(editing = false, {quiet = false, skipDraft = false, openFile = null} = {}) {
    if (modelerOpen || app.builderMode?.active) return;
    if (editing && !canEditModel()) { toast(interfaceText("modeler.notAModel"), "modeler.notAModel", {}); return; }
    pause(); finishCurrentEdit();
    modelerOpen = true;
    let modules;
    try { modules = await import("./modeler/workspace-parts.mjs"); }
    catch (error) { modelerOpen = false; fail(error); return; }
    const {openModeler, modelToFigure, modelDocument, toFigure} = modules;
    const typeId = editing ? app.editor.figure.figure_type_id : null, draftKey = editing ? String(typeId) : "new", draft = skipDraft ? null : modelDraftOf(draftKey);
    const owner = app.editor, ownerDoc = app.editor.report;
    app.state.modeling = true; document.body.dataset.modeling = "";
    // Docked under the band, so the workspace tabs stay in reach.
    const band = document.querySelector(".shell-top"), top = band && !band.hidden ? Math.round(band.getBoundingClientRect().bottom) : 0;
    // Opening must never leave the Model tab stuck: if 3D Nowdz can't start (a damaged
    // unfinished model, say), everything is put back and it opens without that model,
    // which stays in the project untouched.
    try {
    modelerApi = openModeler({
      model: editing ? withKeptReferences(modelSourceOf(app.editor.figure), typeId) : null, editing, top, draft,
      onClose: (unfinished) => {
        modelerOpen = false; modelerApi = null; app.state.modeling = false; delete document.body.dataset.modeling;
        keepModelDraft(draftKey, unfinished, {doc: ownerDoc, owner});
        const painting = paintRequest; paintRequest = null;
        if (painting && unfinished) void startTexturePainting({...painting, draftKey, editing, typeId});
        else if (unfinished) notify(interfaceText("modeler.draftKept"), "modeler.draftKept", {});
        syncShell(); requestRender();
      },
      // Save progress (Ctrl+S): the model in progress goes into the project, which is then saved.
      // Every few seconds after a change it is kept quietly, so closing or a crash keeps it too.
      onSave: (progress, {quiet = false} = {}) => {
        if (app.editor !== owner || app.editor.report !== ownerDoc) return;
        keepModelDraft(draftKey, progress, {doc: ownerDoc, owner});
        if (quiet) { scheduleRecovery(); return; }
        return Promise.resolve(saveNative()).then((saved) => saved !== false && !app.editor.dirty, (error) => { fail(error); return false; });
      },
      // Paint texture: 3D Nowdz closes keeping its model, and the texture opens in the Draw tab.
      onPaintTexture: (request) => { paintRequest = request; modelerApi?.requestClose(); },
      onDone: (finished, {glow = null} = {}) => {
        // Reference images are background for modeling: they never go into the scene. The figure keeps them
        // (`_styk.modelReferences`, empty for none) for editing the model again.
        const references = finished.references ?? [], model = {...finished, references: []};
        const withReferences = (figure) => ({...figure, _styk: {...figure._styk, modelReferences: references}});
        if (editing) {
          const previous = app.editor.report.figure_types.find((f) => f.figure_type_id === typeId);
          const {figure, hiddenChoices} = modelToFigure(model, {figureTypeId: typeId, previous, glow});
          // A moved origin moves the root handle, never the model: the engine shifts each placed figure back by as much
          // (in figure space; it turns and sizes it as each pose is).
          const from = previous?._styk?.modelSource?.origin ?? [0, 0, 0], to = model.origin ?? [0, 0, 0];
          const moveOrigin = from.some((v, i) => Math.abs(v - to[i]) > 1e-9) ? toFigure([to[0] - from[0], to[1] - from[1], to[2] - from[2]]) : null;
          // Swap choices new to a placed figure start hidden, as in a newly added one.
          app.editor.replaceFigureDefinition(typeId, withReferences(figure), {label: "Edit 3D model", moveOrigin, newLengths: [...hiddenChoices].map(id => [id, 0])});
          notify(interfaceText("modeler.modelUpdated", {name: figure.name}), "modeler.modelUpdated", {name: figure.name});
        } else {
          const {document: incoming, stats} = modelDocument(model, {glow});
          app.editor.importFigure({...incoming, figure_types: incoming.figure_types.map(withReferences)});
          // Its arms and legs start with IK on (unpinned, so nothing moves): drag a hand or foot and the limb follows.
          if (limbHandles(app.editor.figure).length) app.editor.setSpatialLimbsIK(true);
          const params = {name: incoming.figure_types[0].name, bones: stats.bones, triangles: stats.triangles};
          notify(interfaceText("modeler.modelAdded", params), "modeler.modelAdded", params);
        }
        requestRender();
      },
    });
    } catch (error) {
      console.error("3D Nowdz could not open", error);
      document.querySelector(".modeler")?.remove();
      modelerOpen = false; modelerApi = null; app.state.modeling = false; delete document.body.dataset.modeling;
      if (draft) {
        notify(interfaceText("modeler.draftCouldNotOpen"), "modeler.draftCouldNotOpen", {});
        return openBlenderLite(editing, {quiet: true, skipDraft: true, openFile});
      }
      fail(error); syncShell(); return;
    }
    if (draft && !quiet) notify(interfaceText("modeler.draftResumed"), "modeler.draftResumed", {});
    if (openFile) modelerApi?.openModelData(openFile.data, openFile.name);
    syncShell(); requestRender();
  }
  // ---------- Paint texture (docs/BLENDER-LITE.md, "Paint texture") ----------
  // A 3D Nowdz texture opens as a project of its own, the size of the image: a
  // drawing layer holding the texture, under a locked drawing layer with the UV
  // layout. The band's Done writes the painted pixels into the model and goes back
  // to 3D Nowdz; Cancel goes back unchanged. The animation itself is never touched.
  // ---------- Face panel (docs/FACE-RIG.md): a 2D face posed from its badge ----------
  let facePanel = null;
  async function showFacePanel(uid, at, {afterPress = false} = {}) {
    if (!facePanel) { const {FacePanel} = await import("./modeler/workspace-parts.mjs"); facePanel ??= new FacePanel({editor: app.editor, changed: () => { invalidateHandles(); requestRender(); queueUI(); }}); }
    // Opened by a press (the badge): it waits for the press to end, unless it already has (the panel's code came late).
    facePanel.editor = app.editor; facePanel.show(uid, at, {afterPress: afterPress && pressing});
  }
  let paintRequest = null, paintSession = null;
  /** What a paint request opens: the layers to paint (bottom first), a locked picture under and over them, and where
   * Done writes the result. A texture paints over its UV layout; a 2D face drawing paints over the face around it. */
  function paintJob(request) {
    if (request.texture) {
      // A face layer (StykNowdz) also paints over the face it lies on (`below`, locked).
      const {texture, guide, below} = request;
      // Its layers as last painted here (and Texture Paint's "3D paint"), else its picture as one layer.
      const layers = texture.layers?.length ? texture.layers.map((l, i) => ({key: `layer${i}`, name: l.name, src: l.src ?? null, hidden: Boolean(l.hidden), paint3d: Boolean(l.paint3d)}))
        : [{key: "src", name: interfaceText("modeler.paint.textureLayer"), src: texture.src}];
      return {name: interfaceText("modeler.paint.projectName", {name: texture.name}), width: texture.width, height: texture.height,
        layers, above: guide ? {name: interfaceText("modeler.paint.guideLayer"), src: guide} : null,
        below: below ? {name: interfaceText("modeler.paint.faceUnder"), src: below} : null,
        target: {kind: "texture", id: texture.id}, started: "modeler.paint.started"};
    }
    const {paint, target} = request;
    return {name: interfaceText("modeler.paint.projectName", {name: paint.name}), width: paint.width, height: paint.height, layers: paint.layers,
      below: paint.reference ? {name: interfaceText("modeler.face2d.aroundLayer"), src: paint.reference} : null, target, started: "modeler.face2d.paintStarted"};
  }
  /** Paint texture (`onPaintTexture`): the texture or 2D face drawing opens as a project of its own, the size of the
   * picture, each picture a drawing layer in the Draw tab whose pixel (0, 0) is the canvas's top left. The pixels go
   * into the engine's drawing cels as tiles (`paintCel`). Done or Cancel goes back to 3D Nowdz. */
  async function startTexturePainting({draftKey, editing, typeId, ...request}) {
    const origin = app.projects.tabs.activeId, job = paintJob(request);
    // The model as 3D Nowdz kept it, for the Model preview (taken now, while its project is the open one).
    const previewModel = job.target.kind === "texture" && draftKey !== undefined ? modelDraftOf(draftKey)?.model : null;
    pause();
    try {
      const {name, width, height} = job, editor = app.editor;
      if (!await app.openProject((session) => editor.load(createBlankDocument({canvas: {width, height}}), name, session))) { await reopenModel({draftKey, editing, typeId, origin}); return; }
      const tab = app.projects.tabs.activeId;
      await buildPaintProject(app.projects, editor, tab, async () => {
        const blankLayers = [...(editor.report._styk.layers?.order ?? [])], made = new Set();
        const layer = async (picture) => {
          const created = editor.createDrawingLayer(picture.name); made.add(created.id);
          editor.setActiveLayer(created.id);
          if (picture.src) await paintCel(editor, await picturePixels(picture.src, width, height), width, height);
          return created.id;
        };
        // The locked pictures around the layers (`fixed`) are never read back; layers from Texture Paint stay marked as its.
        const fixed = new Set(), paint3d = new Set();
        if (job.below) { const id = await layer(job.below); editor.setLayerLocked(id, true); fixed.add(id); }
        const layers = [];
        for (const entry of job.layers) {
          const id = await layer(entry); layers.push({key: entry.key, id});
          if (entry.hidden) editor.setLayerVisible(id, false);
          if (entry.paint3d) paint3d.add(id);
        }
        if (job.above) { const id = await layer(job.above); editor.setLayerLocked(id, true); fixed.add(id); }
        // The empty layer every new project starts with has no place here.
        for (const id of blankLayers) if (!made.has(id)) try { editor.deleteLayer(id); } catch { /* keep it */ }
        editor.setActiveLayer(layers.at(-1).id);
        paintSession = {tab, origin, name, layers, fixed, paint3d, target: job.target, width, height, draftKey, editing, typeId};
        if (previewModel) startPaintPreview(paintSession, structuredClone(previewModel));
        editor.markSaved();
        app.fit();
        // A texture's symmetry line starts on the model's middle as its UVs place it.
        if (Number.isFinite(request.texture?.middle)) app.drawingController?.setMirrorAxis({x: request.texture.middle * width});
        document.querySelector('.workspace-switch [data-workspace-mode="draw"]')?.click();
        notify(interfaceText(job.started), job.started, {});
      }, () => {
        if (paintSession?.tab === tab) { paintSession = null; stopPaintPreview(); }
        return reopenModel({draftKey, editing, typeId, origin});
      });
    } catch (error) { fail(error); }
    syncShell(); queueUI();
  }
  /** Paint texture's Model preview (src/modeler/model-preview.mjs): the model wearing the texture as painted so far,
   * shown while the paint session's tab is open in the Draw tab. Every quarter second it looks at the texture
   * layer's revision, and only when it changed reads its pixels again. It closes with Done, Cancel, or the tab. */
  let paintPreview = null;
  async function startPaintPreview(session, model) {
    stopPaintPreview();
    const {ModelPreview} = await import("./modeler/workspace-parts.mjs");
    if (paintSession !== session) return;
    const preview = new ModelPreview({model, textureId: session.target.id, width: session.width, height: session.height, text: (key) => interfaceText(key)});
    let seen = null, busy = false;
    const look = async () => {
      if (paintSession !== session) { stopPaintPreview(); return; }
      const here = app.projects.tabs.activeId === session.tab && Boolean(app.drawingController?.active);
      preview.show(here);
      if (!here || busy) return;
      busy = true;
      try {
        // A texture is every layer painted (layers added here included), over one another.
        const layers = paintLayers(session), stores = [];
        for (const l of layers) stores.push(l.figure ? (await app.editor.drawingResources.surface(l.figure)).store : null);
        const key = layers.map((l, i) => `${l.id}:${l.visible}:${stores[i]?.revision ?? '-'}`).join('|');
        if (paintSession !== session || key === seen) return;
        seen = key;
        preview.update(session.target.kind === "texture" ? (await mergedLayers(session, layers, stores)).data : stores[0]?.readRect(0, 0, session.width, session.height) ?? new Uint8ClampedArray(session.width * session.height * 4));
      } catch { /* the layer is changing hands: next time */ } finally { busy = false; }
    };
    paintPreview = {preview, timer: setInterval(look, 250)};
    look();
  }
  function stopPaintPreview() {
    if (!paintPreview) return;
    clearInterval(paintPreview.timer); paintPreview.preview.destroy(); paintPreview = null;
  }
  /** A paint session's layers, bottom first: every drawing layer of its project but the locked pictures around them
   * (layers added while painting included). Each {id, name, visible, figure (null while empty), paint3d}. */
  function paintLayers(session) {
    const editor = app.editor;
    return (editor.report._styk.layers?.order ?? []).filter((id) => !session.fixed?.has(id)).flatMap((id) => {
      let target;
      try { target = editor.drawingTarget(id, 0); } catch { return []; }
      const layer = editor.getLayer(id);
      return [{id, name: layer?.name ?? "", visible: layer?.visible !== false, figure: target.figure ?? null, paint3d: Boolean(session.paint3d?.has(id))}];
    });
  }
  /** The layers' pixels over one another (texture-paint.mjs composite), hidden ones left out: {width, height, data}. */
  async function mergedLayers(session, layers, stores) {
    const {composite} = await import("./modeler/workspace-parts.mjs"), {width, height} = session;
    const out = {width, height, data: new Uint8ClampedArray(width * height * 4)};
    composite(out, layers.map((l, i) => (stores[i] ? {width, height, data: stores[i].readRect(0, 0, width, height), hidden: !l.visible} : null)));
    return out;
  }
  /** Done on a texture: its picture is every layer over one another, and the layers are kept with it (named, hidden or
   * not, each a picture or none) when there is more than one, or one from Texture Paint, so they open as they were. */
  async function paintedTexture(session) {
    const layers = paintLayers(session), stores = [];
    for (const l of layers) stores.push(l.figure ? (await app.editor.drawingResources.surface(l.figure)).store : null);
    const merged = await mergedLayers(session, layers, stores), src = await encodeDrawingPNG(merged.data, session.width, session.height);
    const kept = [];
    for (const [i, l] of layers.entries()) {
      const pixels = stores[i]?.readRect(0, 0, session.width, session.height);
      let any = false; if (pixels) for (let k = 3; k < pixels.length; k += 4) if (pixels[k]) { any = true; break; }
      kept.push({name: l.name, ...(any ? {src: await encodeDrawingPNG(pixels, session.width, session.height)} : {}), ...(l.visible ? {} : {hidden: true}), ...(l.paint3d ? {paint3d: true} : {})});
    }
    const {pictureMark} = await import("./modeler/workspace-parts.mjs");
    return kept.length > 1 || kept.some((l) => l.paint3d) ? {src, layers: kept, layersMark: pictureMark(src)} : {src};
  }
  /** Write painted images into the kept 3D Nowdz draft: a texture, or a 2D face drawing (an empty layer removes it). */
  function applyPainted(model, target, images) {
    if (target.kind === "texture") {
      const texture = model?.textures?.find((t) => t.id === target.id);
      if (texture && images.src) {
        texture.src = images.src;
        if (images.layers) Object.assign(texture, {layers: images.layers, layersMark: images.layersMark}); else { delete texture.layers; delete texture.layersMark; }
      }
      return Boolean(texture);
    }
    const feature = model?.face?.features?.find((f) => f.id === target.feature);
    if (!feature) return false;
    if (target.kind === "pupil") { if (feature.pupil) { if (images.src) feature.pupil.src = images.src; else delete feature.pupil.src; } return true; }
    const state = feature.states?.[target.state]; if (!state) return false;
    for (const [key, src] of Object.entries(images)) { if (src) state[key] = src; else delete state[key]; }
    return true;
  }
  /** Done (keep) or Cancel on the paint session: back to 3D Nowdz with the painting kept or as it was. */
  async function finishTexturePainting(keep) {
    const session = paintSession; if (!session) return;
    if (app.projects.tabs.activeId !== session.tab && !await app.projects.activate(session.tab)) return;
    try {
      if (keep) {
        finishCurrentEdit(); await app.drawingController?.barrier();
        const images = session.target.kind === "texture" ? await paintedTexture(session) : {};
        if (session.target.kind !== "texture") for (const layer of session.layers) {
          const target = app.editor.drawingTarget(layer.id, 0);
          if (!target.figure) { images[layer.key] = null; continue; }
          const surface = await app.editor.drawingResources.surface(target.figure), pixels = surface.store.readRect(0, 0, session.width, session.height);
          // A layer left empty holds nothing (a closed eye has no white).
          let any = false; for (let i = 3; i < pixels.length; i += 4) if (pixels[i]) { any = true; break; }
          images[layer.key] = any ? await encodeDrawingPNG(pixels, session.width, session.height) : null;
        }
        session.painted = images;
      }
    } catch (error) { fail(error); return; }
    paintSession = null;
    stopPaintPreview();
    app.editor.markSaved();
    if (app.drawingController?.active) document.querySelector('.workspace-switch [data-workspace-mode="animate"]')?.click();
    await app.projects.close(session.tab);
    await reopenModel(session);
    if (keep) notify(interfaceText(session.target.kind === "texture" ? "modeler.paint.saved" : "modeler.face2d.paintSaved"), session.target.kind === "texture" ? "modeler.paint.saved" : "modeler.face2d.paintSaved", {});
  }
  /** Back to the project the model belongs to, and 3D Nowdz on its kept draft. */
  async function reopenModel({origin, editing, typeId, draftKey, target, painted}) {
    if (origin && app.projects.tabs.get(origin) && app.projects.tabs.activeId !== origin) await app.projects.activate(origin);
    // Painting done: into the model kept with the project it came from.
    if (painted && draftKey !== undefined) { const draft = modelDraftOf(draftKey); if (applyPainted(draft?.model, target, painted)) keepModelDraft(draftKey, draft); }
    if (editing) {
      const placed = app.editor.frame?.objects.find((o) => o.figure_type_id === typeId);
      if (placed && app.editor.figure?.figure_type_id !== typeId) app.editor.select?.(placed.unique_id);
    }
    syncShell();
    await openBlenderLite(editing && app.editor.figure?.figure_type_id === typeId, {quiet: true});
  }

  /** The figure menu's Edit model, for a figure made in 3D Nowdz (Make 3D's items are src/make-3d-ui.mjs). */
  function canvasDepthItems() {
    return selection().size === 1 && modelSourceOf(app.editor.figure)
      ? [messageTuple(["model-edit", "depth", interfaceText("modeler.editModel"), "", !canEditModel()], {2: {key: "modeler.editModel", params: {}}})] : [];
  }
  /** The paint session, when its project is the open tab (a session whose tab was closed by hand ends). */
  function activePaintSession() {
    if (paintSession && !app.projects.tabs.get(paintSession.tab)) paintSession = null;
    return paintSession && app.projects.tabs.activeId === paintSession.tab ? paintSession : null;
  }
  /** The face panel follows the editor's document. */
  function syncFacePanel() { if (facePanel) { facePanel.editor = app.editor; facePanel.sync(); } keepWaitingDrafts(); }

  return {openModelFileInModeler, openModelWorkspace, openBlenderLite, modelSourceOf, showFacePanel, syncFacePanel,
    finishTexturePainting, activePaintSession, canvasDepthItems};
}
