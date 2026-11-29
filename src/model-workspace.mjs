/** The Model tab's place in the app (StykNowdz): 3D Nowdz opened on a new or placed model, the models in progress
 * kept with their project, Paint texture's session in the Draw tab with its Model preview, the face panel a face badge
 * opens, and the figure menu's 3D items. app.mjs makes one with what it needs of the app (`app`) and calls it.
 * docs/BLENDER-LITE.md, docs/FACE-RIG.md; what of it still waits for the Rust engine: docs/RUST-PORT.md. */
import {t as interfaceText} from './localization.mjs';
import {messageTuple} from './localization-bindings.mjs';
import {spatialQuaternion, quatRotate} from './rig-spatial.mjs';
import {animationRotation} from './animation-origin.mjs';
import {encodeDrawingPNG} from './drawing-png.mjs';

/** `app`: the editor and state, the project tabs, the live builder mode and drawing controller (getters), and the
 * app's own actions (status, notify, toast, fail, pause, finishCurrentEdit, syncShell, requestRender, queueUI,
 * scheduleRecovery, saveNative, bandSession, selection, isLocked, invalidateHandles). */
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
  /** A placed model as 3D Nowdz opens it: with the reference images the project kept for it (older figures carry their own). */
  function withKeptReferences(source, typeId) {
    const kept = app.editor.report?._styk?.modelReferences?.[String(typeId)];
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
  function keepModelDraft(key, draft, {doc = app.editor.report, owner = app.editor} = {}) {
    if (!doc) return;
    const styk = doc._styk ??= {}, histories = modelHistories.get(doc) ?? new Map(), had = Boolean(styk.modelDrafts?.[key]);
    modelHistories.set(doc, histories);
    if (draft) {
      styk.modelDrafts = {...styk.modelDrafts, [key]: {model: draft.model, camera: draft.camera, where: draft.where}};
      if (draft.history) histories.set(key, draft.history);
    } else {
      histories.delete(key);
      if (styk.modelDrafts) { delete styk.modelDrafts[key]; if (!Object.keys(styk.modelDrafts).length) delete styk.modelDrafts; }
    }
    // Drafts for models no longer in the project go with them.
    for (const id of Object.keys(styk.modelDrafts ?? {})) if (id !== "new" && !doc.figure_types?.some((f) => String(f.figure_type_id) === id)) delete styk.modelDrafts[id];
    if (draft || had) owner.dirty = true;
    // A new model kept by an older version (outside any project) now belongs to this one.
    if (key === "new") try { localStorage.removeItem(MODEL_DRAFT_KEY); } catch { /* storage unavailable */ }
  }
  /** The Model tab: 3D Nowdz on the selected 3D model, or a new model. Pressing it again keeps it open. */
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
    const {openModeler, modelToFigure, modelDocument, originShift} = modules;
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
      onDone: (finished) => {
        // Reference images are background for modeling: they never go into the scene. The
        // project keeps them beside the model (`_styk.modelReferences`) for editing it again.
        const references = finished.references ?? [], model = {...finished, references: []};
        const keepReferences = (id) => {
          const styk = app.editor.report._styk ??= {}, kept = {...styk.modelReferences};
          if (references.length) kept[id] = references; else delete kept[id];
          for (const key of Object.keys(kept)) if (!app.editor.report.figure_types.some((f) => String(f.figure_type_id) === key)) delete kept[key];
          if (Object.keys(kept).length) styk.modelReferences = kept; else delete styk.modelReferences;
          app.editor.dirty = true;
        };
        if (editing) {
          const previous = app.editor.report.figure_types.find((f) => f.figure_type_id === typeId);
          const {figure, hiddenChoices} = modelToFigure(model, {figureTypeId: typeId, previous});
          // A moved origin moves the root handle, never the model: each placed figure is shifted back.
          const from = previous?._styk?.modelSource?.origin ?? [0, 0, 0], to = model.origin ?? [0, 0, 0];
          const moveRoot = from.some((v, i) => Math.abs(v - to[i]) > 1e-9) ? (obj, oldFigure) => originShift(oldFigure, obj, from, to, {spatialQuaternion, quatRotate, animationRotation}) : null;
          // Swap choices new to a placed figure start hidden, as in a newly added one.
          app.editor.replaceFigureDefinition(typeId, figure, {label: "Edit 3D model", moveRoot, newLengths: new Map([...hiddenChoices].map(id => [id, 0]))});
          keepReferences(String(typeId));
          notify(interfaceText("modeler.modelUpdated", {name: figure.name}), "modeler.modelUpdated", {name: figure.name});
        } else {
          const {document: incoming, stats} = modelDocument(model);
          const before = new Set(app.editor.report.figure_types.map((f) => f.figure_type_id));
          app.editor.importFigure(incoming);
          const added = app.editor.report.figure_types.find((f) => !before.has(f.figure_type_id));
          if (added) keepReferences(String(added.figure_type_id));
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
  async function showFacePanel(uid, at) {
    // The face's commands lived in the JavaScript editor; they return with their Rust port (docs/RUST-PORT.md).
    if (typeof app.editor.faceValues !== "function") { status({messageKey: "app.notOnEngineYet", messageParams: {}}); return; }
    if (!facePanel) { const {FacePanel} = await import("./modeler/workspace-parts.mjs"); facePanel ??= new FacePanel({editor: app.editor, changed: () => { invalidateHandles(); requestRender(); queueUI(); }}); }
    facePanel.editor = app.editor; facePanel.show(uid, at);
  }
  let paintRequest = null, paintSession = null;
  /** Paint texture (`onPaintTexture`): the texture or 2D face drawing opens as a project of its own, as drawing cels
   * in the Draw tab. StykNowdz placed those cels through StykAnimate's JavaScript drawing sheets, which the engine
   * replaced, so on this engine it says so and goes back to 3D Nowdz. It returns with Rust port milestone 9
   * (docs/RUST-PORT.md; the full version is startTexturePainting in src/app.mjs on main). */
  async function startTexturePainting({draftKey, editing, typeId}) {
    const origin = app.projects.tabs.activeId;
    status({messageKey: "app.notOnEngineYet", messageParams: {}});
    await reopenModel({draftKey, editing, typeId, origin});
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
    let seen = -1, busy = false;
    const look = async () => {
      if (paintSession !== session) { stopPaintPreview(); return; }
      const here = app.projects.tabs.activeId === session.tab && Boolean(app.drawingController?.active);
      preview.show(here);
      if (!here || busy) return;
      busy = true;
      try {
        const target = app.editor.drawingTarget(session.layers[0].id, 0);
        if (!target?.figure) return;
        const store = (await app.editor.drawingResources.surface(target.figure)).store;
        if (paintSession !== session || store.revision === seen) return;
        seen = store.revision;
        preview.update(store.readRect(0, 0, session.width, session.height));
      } catch { /* the layer is changing hands: next time */ } finally { busy = false; }
    };
    paintPreview = {preview, timer: setInterval(look, 250)};
    look();
  }
  function stopPaintPreview() {
    if (!paintPreview) return;
    clearInterval(paintPreview.timer); paintPreview.preview.destroy(); paintPreview = null;
  }
  /** Write painted images into the kept 3D Nowdz draft: a texture, or a 2D face drawing (an empty layer removes it). */
  function applyPainted(model, target, images) {
    if (target.kind === "texture") { const texture = model?.textures?.find((t) => t.id === target.id); if (texture && images.src) texture.src = images.src; return Boolean(texture); }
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
        const images = {};
        for (const layer of session.layers) {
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

  /** The figure menu's 3D items: Edit model for a figure made in 3D Nowdz. (Make 3D, Make free 3D joint and Make whole
   * group 3D return with their Rust port, docs/RUST-PORT.md.) */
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
  function syncFacePanel() { if (facePanel) { facePanel.editor = app.editor; facePanel.sync(); } }

  return {openModelFileInModeler, openModelWorkspace, openBlenderLite, modelSourceOf, showFacePanel, syncFacePanel,
    finishTexturePainting, activePaintSession, canvasDepthItems};
}
