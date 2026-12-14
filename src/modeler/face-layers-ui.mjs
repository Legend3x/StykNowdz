/** 3D Nowdz's small panels for a face from layers (face-layers.mjs, docs/FACE-RIG.md "Face from layers"):
 * Eyelids…, Brows…, Mouth… and Blush & sweat… from the face part's right-click menu, Eye rig… from an eye bone's (a
 * bone named Iris.L, Pupil.R, Sclera.L, Eyeball.R, EyeWhites.L…), Brow rig… from a brow bone's (Brow.L, BrowIn.R…).
 *
 * Each is a popover with one row per state: its name (click to preview it, double-click to rename) and the texture
 * it shows. Every change is one undo step and measures the face's boxes again from what is painted. The pictures are
 * painted elsewhere, on the face's UV layout (Textures › More › Save UV layout), and opened as textures. */
import {fillFromNames, measureLayerFace, sideOf, browRole, EXTRAS, STATE_LIMIT} from './face-layers.mjs';

const ALPHA_SIDE = 512, ALPHAS = 48;

/** `deps`: {t, el, getModel, commitFace(fn), popover(anchor, children), closePopover, toast, ensureFace(), layout(),
 * preview(values), boneById(id), addPictures(files), placeBrowBones(), canPaint, newLayerTexture(name, square),
 * paintLayer(id, {under, square})}. `ensureFace()` makes the face from layers when there is none (true
 * when there is one); `addPictures` adds image files as textures on no faces (one undo step) and gives their ids. */
export function createFaceLayerUI(deps) {
  const {t, el} = deps;
  const alphas = new Map();
  let open = null; // {kind, anchor, bone}
  // Open pictures…: image files become textures on no faces, then fill a slot (`fill(face, ids)`) or the empty ones by
  // their names. The pictures go straight to the face: opening them in the UV editor would put them on its faces.
  let fill = null;
  const files = el('input', {type: 'file', accept: 'image/png,image/jpeg,image/webp', multiple: true, hidden: true, onchange: async e => {
    const chosen = [...(e.target.files ?? [])]; e.target.value = '';
    const into = fill; fill = null;
    if (!chosen.length) return;
    const ids = await deps.addPictures(chosen); if (!ids.length) return;
    await change(face => {
      if (into) { into(face, ids); return; }
      const added = (deps.getModel().textures ?? []).filter(x => ids.includes(x.id));
      deps.toast(t("modeler.faceLayers.matched", {count: fillFromNames(face, added)}));
    });
  }});
  const openPictures = (into = null) => { fill = into; if (!files.isConnected) document.body.append(files); files.multiple = !into; files.click(); };

  /** A picture's alpha, at most ALPHA_SIDE across (enough to find where it is painted). */
  async function alphaOf(src) {
    let entry = alphas.get(src);
    if (!entry) {
      entry = (async () => {
        const img = new Image(); img.src = src; await img.decode();
        const k = Math.min(1, ALPHA_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
        const width = Math.max(1, Math.round(img.naturalWidth * k)), height = Math.max(1, Math.round(img.naturalHeight * k));
        const c = document.createElement('canvas'); c.width = width; c.height = height;
        const g = c.getContext('2d', {willReadFrequently: true}); g.drawImage(img, 0, 0, width, height);
        const rgba = g.getImageData(0, 0, width, height).data, alpha = new Uint8Array(width * height);
        for (let i = 0; i < alpha.length; i++) alpha[i] = rgba[i * 4 + 3];
        return {alpha, width, height};
      })();
      alphas.set(src, entry);
      entry.catch(() => alphas.delete(src));
      while (alphas.size > ALPHAS) alphas.delete(alphas.keys().next().value);
    }
    return entry;
  }
  const textureOf = id => deps.getModel().textures?.find(x => x.id === id);

  /** Measure `face`'s boxes from its pictures (all of them decoded first). */
  async function measured(face) {
    const ready = new Map();
    const ids = [face.eyes.whites, face.eyes.iris, ...face.eyes.lids.map(s => s.texture), ...(face.brows?.states ?? []).map(s => s.texture), ...face.mouth.states.map(s => s.texture), ...face.extras.map(x => x.texture)].filter(Number.isInteger);
    await Promise.all([...new Set(ids)].map(async id => { const tex = textureOf(id); if (tex) { try { ready.set(id, await alphaOf(tex.src)); } catch { /* left out */ } } }));
    return measureLayerFace(face, id => ready.get(id) ?? null, deps.layout());
  }
  /** Change the face (a copy, then measured) as one undo step, and show the open panel again. `also(model)` changes
   * the rest of the model in the same step. */
  async function change(mutate, also = null) {
    const model = deps.getModel(); if (!model.face?.layers) return;
    const next = structuredClone(model.face); mutate(next);
    const face = await measured(next);
    deps.commitFace(() => { model.face = face; also?.(model); });
    if (open) show(open.kind, open.anchor, open.bone);
  }
  /** Measure again after a texture's picture changed (Replace image, Resolution). */
  async function remeasure() {
    const model = deps.getModel(); if (!model.face?.layers) return;
    const measuredOf = f => JSON.stringify([f.eyes.boxes, f.eyes.whiteBoxes, f.eyes.irisCrop, f.brows?.boxes, f.brows?.points, f.mouth.box, f.extras.map(x => x.box)]);
    const before = measuredOf(model.face);
    const face = await measured(structuredClone(model.face));
    if (measuredOf(face) !== before) deps.commitFace(() => { model.face = face; });
  }

  /** A texture picker: none, one of the model's textures (the face's own left out), or a picture to open into it. */
  function picker(value, label, onpick) {
    const model = deps.getModel();
    const s = el('select', {class: 'modeler-layer-pick', 'aria-label': label, title: label, onchange: e => {
      if (e.target.value === 'open') { e.target.value = value === undefined ? '' : String(value); openPictures((face, ids) => onpick(ids[0], face)); return; }
      onpick(e.target.value ? Number(e.target.value) : undefined);
    }}, [el('option', {value: ''}, t("modeler.faceLayers.none")), ...(model.textures ?? []).filter(x => x.id !== model.face?.texture).map(x => el('option', {value: String(x.id)}, x.name)),
      el('option', {value: 'open'}, t("modeler.faceLayers.openOne"))]);
    s.value = value === undefined ? '' : String(value);
    return s;
  }
  /** Paint…: the slot's picture opens in the Draw tab over the face (`under`: the layers under it, such as the whites);
   * an empty slot gets a clear picture first, named `name` (a single pupil: a square of its own). */
  const paintButton = (texture, name, assign, {under = [], square = false} = {}) => deps.canPaint ? el('button', {type: 'button', class: 'modeler-button modeler-quiet modeler-layer-paint',
    title: t("modeler.faceLayers.paintHint"), 'aria-label': t("modeler.faceLayers.paint"), onclick: async () => {
      let id = texture;
      if (id === undefined) {
        id = deps.newLayerTexture(name, square);
        if (id === undefined) return;
        await change(face => assign(face, id));
      }
      deps.closePopover(); open = null;
      deps.paintLayer(id, {under: under.filter(Number.isInteger), square});
    }}, t("modeler.faceLayers.paint")) : null;
  /** One state's row: its name (click previews, double-click renames), its texture, Paint, and × when it may go. */
  function stateRow(key, i, {previewOf, removable = true, under = []}) {
    const s = listOf(deps.getModel().face, key)[i];
    const name = el('button', {type: 'button', class: 'modeler-layer-name', title: t("modeler.faceLayers.stateHint"), onclick: () => deps.preview(previewOf(i)),
      ondblclick: e => rename(e.currentTarget, s.name, value => change(face => { listOf(face, key)[i].name = value; }))}, s.name);
    return el('div', {class: 'modeler-layer-row'}, [name,
      picker(s.texture, s.name, slot(face => listOf(face, key)[i], 'texture')),
      paintButton(s.texture, `${t(`modeler.faceLayers.${key === 'lids' ? 'eyelids' : key}`)} ${s.name}`, (face, id) => { listOf(face, key)[i].texture = id; }, {under}),
      removable ? el('button', {type: 'button', class: 'modeler-button modeler-quiet modeler-layer-x', title: t("modeler.faceLayers.removeState"), 'aria-label': t("modeler.faceLayers.removeState"),
        onclick: () => change(face => { listOf(face, key).splice(i, 1); })}, '×') : null].filter(Boolean));
  }
  /** A face's eyelid states (`lids`), brow shapes (`brows`) or mouth shapes (`mouth`). */
  const listOf = (face, key) => key === 'lids' ? face.eyes.lids : key === 'brows' ? (face.brows ??= {states: [], boxes: {}, points: {}}).states : face.mouth.states;
  function rename(button, current, done) {
    const input = el('input', {type: 'text', class: 'modeler-rename', value: current, maxlength: '40', 'aria-label': t("modeler.face2d.renameState")});
    let finished = false;
    const finish = ok => { if (finished) return; finished = true; const v = input.value.trim(); if (ok && v && v !== current) done(v); else if (open) show(open.kind, open.anchor, open.bone); };
    input.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); });
    input.addEventListener('blur', () => finish(true));
    button.replaceWith(input); input.select();
  }
  const panel = (title, hint, rows, actions) => [el('div', {class: 'modeler-layer-panel', role: 'group', 'aria-label': title}, [
    el('h4', {class: 'modeler-subhead', text: title}), hint ? el('p', {class: 'modeler-hint', text: hint}) : null, ...rows,
    actions.length ? el('div', {class: 'modeler-layer-actions'}, actions) : null].filter(Boolean))];
  const action = (label, run, title) => el('button', {type: 'button', class: 'modeler-button modeler-quiet', title: title ?? label, onclick: run}, label);
  const addState = (key, n) => n <= STATE_LIMIT ? action(t("modeler.faceLayers.addState"), () => change(face => { listOf(face, key).push({name: t("modeler.faceLayers.stateName", {n})}); })) : null;
  /** A picker's choice for `field` of what `at(face)` finds: changes the face (or the face it is given, when a picture was
   * just opened into it). */
  const slot = (at, field) => (id, given) => {
    const set = face => { const target = at(face); if (!target) return; if (id === undefined) delete target[field]; else target[field] = id; };
    if (given) set(given); else change(set);
  };
  const openAction = () => action(t("modeler.faceLayers.open"), () => openPictures(), t("modeler.faceLayers.openHint"));
  const matchNames = () => action(t("modeler.faceLayers.match"), () => change(face => { const n = fillFromNames(face, (deps.getModel().textures ?? []).filter(x => x.id !== face.texture)); deps.toast(t("modeler.faceLayers.matched", {count: n})); }), t("modeler.faceLayers.matchHint"));

  /** The eye whites and iris rows: in Eyelids… (where the eyes are set up, no bone needed) and in Eye rig…. */
  function eyeRows() {
    const eyes = deps.getModel().face.eyes;
    return [
      el('div', {class: 'modeler-layer-row'}, [el('span', {class: 'modeler-layer-name', text: t("modeler.faceLayers.whites")}),
        picker(eyes.whites, t("modeler.faceLayers.whites"), slot(f => f.eyes, 'whites')),
        paintButton(eyes.whites, t("modeler.faceLayers.whites"), (face, id) => { face.eyes.whites = id; })].filter(Boolean)),
      // A single pupil (or none yet) paints on a square of its own; an iris painted in place, over the face and whites.
      el('div', {class: 'modeler-layer-row'}, [el('span', {class: 'modeler-layer-name', text: t("modeler.faceLayers.iris")}),
        picker(eyes.iris, t("modeler.faceLayers.iris"), slot(f => f.eyes, 'iris')),
        paintButton(eyes.iris, t("modeler.faceLayers.iris"), (face, id) => { face.eyes.iris = id; }, {under: [eyes.whites], square: eyes.iris === undefined || eyes.irisStamp === true})].filter(Boolean)),
      // A single pupil (the tutorial's) sits in the middle of each eye's whites, this share of their width.
      eyes.irisStamp ? el('label', {class: 'modeler-layer-row'}, [el('span', {class: 'modeler-layer-name', text: t("modeler.faceLayers.irisSize")}),
        el('input', {type: 'number', class: 'modeler-layer-number', min: '5', max: '150', step: '5', value: String(Math.round(eyes.irisSize * 100)),
          'aria-label': t("modeler.faceLayers.irisSize"), title: t("modeler.faceLayers.irisSizeHint"),
          onchange: e => { const v = Math.max(5, Math.min(150, Number(e.target.value) || 50)) / 100; change(f => { f.eyes.irisSize = v; }); }}), el('span', {text: '%'})]) : null,
    ].filter(Boolean);
  }
  function eyelids() {
    const lids = deps.getModel().face.eyes.lids;
    return panel(t("modeler.faceLayers.eyelids"), t("modeler.faceLayers.eyelidsHint"),
      [...eyeRows(), el('h5', {class: 'modeler-layer-sub', text: t("modeler.faceLayers.lidStates")}),
        ...lids.map((_, i) => stateRow('lids', i, {previewOf: s => ({eyeL: {s}, eyeR: {s}}), removable: lids.length > 1,
          under: [deps.getModel().face.eyes.whites, deps.getModel().face.eyes.irisStamp ? undefined : deps.getModel().face.eyes.iris]}))],
      [addState('lids', lids.length + 1), openAction(), matchNames()].filter(Boolean));
  }
  /** Brows…: the brows picture (Normal, both brows) and shapes, and Place brow bones. */
  function brows() {
    const states = deps.getModel().face.brows?.states ?? [];
    return panel(t("modeler.faceLayers.brows"), t("modeler.faceLayers.browsHint"),
      states.map((_, i) => stateRow('brows', i, {previewOf: s => ({browL: {s}, browR: {s}}), removable: i > 0})),
      [addState('brows', states.length + 1), openAction(), matchNames(),
        action(t("modeler.faceLayers.placeBrows"), () => deps.placeBrowBones(), t("modeler.faceLayers.placeBrowsHint"))].filter(Boolean));
  }
  /** Brow rig… on a brow bone: what it does (the whole brow, or a bend point), pairing the brows, Place brow bones. */
  function browRig(bone) {
    const face = deps.getModel().face, brows = face.brows ?? {}, side = sideOf(bone.name), role = browRole(bone.name), other = side === 'L' ? 'R' : 'L';
    const mate = role === 'main' && brows.bones?.[other]?.main !== undefined ? deps.boneById(brows.bones[other].main) : null;
    const actions = [
      mate ? action(brows.pair ? t("modeler.faceLayers.unpair") : t("modeler.faceLayers.pairWith", {name: mate.name}), () => change(f => { if (f.brows.pair) delete f.brows.pair; else f.brows.pair = true; }), t("modeler.faceLayers.browPairHint")) : null,
      action(t("modeler.faceLayers.placeBrows"), () => deps.placeBrowBones(), t("modeler.faceLayers.placeBrowsHint")),
      action(t("modeler.faceLayers.removeBrowRig"), () => change(f => {
        const roles = f.brows?.bones?.[side]; if (roles) { delete roles[role]; if (!Object.keys(roles).length) delete f.brows.bones[side]; }
        if (f.brows?.bones && !Object.keys(f.brows.bones).length) delete f.brows.bones;
        deps.closePopover(); open = null;
      })),
    ].filter(Boolean);
    return panel(t("modeler.faceLayers.browRig", {name: bone.name}), t(`modeler.faceLayers.browRole.${role}`), [], actions);
  }
  function mouth() {
    const states = deps.getModel().face.mouth.states;
    return panel(t("modeler.faceLayers.mouth"), t("modeler.faceLayers.mouthHint"),
      states.map((_, i) => stateRow('mouth', i, {previewOf: s => ({mouth: {s}}), removable: states.length > 1})),
      [addState('mouth', states.length + 1), openAction(), matchNames()].filter(Boolean));
  }
  function extras() {
    const face = deps.getModel().face;
    return panel(t("modeler.faceLayers.extras"), t("modeler.faceLayers.extrasHint"), EXTRAS.map(id => {
      const x = face.extras.find(y => y.id === id), label = t(`modeler.face2d.${id}`);
      return el('div', {class: 'modeler-layer-row'}, [
        el('button', {type: 'button', class: 'modeler-layer-name', title: t("modeler.faceLayers.stateHint"), onclick: () => deps.preview({[id]: {o: 1}})}, label),
        picker(x?.texture, label, (tex, given) => {
          const set = f => {
            let y = f.extras.find(z => z.id === id);
            if (tex === undefined) { f.extras = f.extras.filter(z => z.id !== id); return; }
            if (!y) f.extras.push(y = {id}); y.texture = tex;
          };
          if (given) set(given); else change(set);
        }),
        paintButton(x?.texture, label, (f, tex) => { let y = f.extras.find(z => z.id === id); if (!y) f.extras.push(y = {id}); y.texture = tex; })].filter(Boolean));
    }), [openAction(), matchNames()]);
  }
  /** Eye rig… on an eye bone: the whites and the iris (both eyes in each picture), how far the iris moves, and pairing
   * with the other side's eye bone so one moves both. */
  function eyeRig(bone) {
    const face = deps.getModel().face, eyes = face.eyes, side = sideOf(bone.name), other = side === 'L' ? 'R' : 'L';
    const mate = eyes.bones?.[other] !== undefined ? deps.boneById(eyes.bones[other]) : null;
    const reach = el('input', {type: 'number', class: 'modeler-layer-number', min: '0', max: '100', step: '5', value: String(Math.round(eyes.reach[0] * 100)),
      'aria-label': t("modeler.faceLayers.reach"), title: t("modeler.faceLayers.reachHint"),
      onchange: e => { const v = Math.max(0, Math.min(100, Number(e.target.value) || 0)) / 100; change(f => { f.eyes.reach = [v, v]; }); }});
    const rows = [
      ...eyeRows(),
      el('label', {class: 'modeler-layer-row'}, [el('span', {class: 'modeler-layer-name', text: t("modeler.faceLayers.reach")}), reach, el('span', {text: '%'})]),
    ];
    const actions = [
      mate ? action(eyes.pair ? t("modeler.faceLayers.unpair") : t("modeler.faceLayers.pairWith", {name: mate.name}), () => change(f => { if (f.eyes.pair) delete f.eyes.pair; else f.eyes.pair = true; }), t("modeler.faceLayers.pairHint")) : null,
      action(t("modeler.faceLayers.removeRig"), () => change(f => { if (f.eyes.bones) { delete f.eyes.bones[side]; if (!Object.keys(f.eyes.bones).length) delete f.eyes.bones; } delete f.eyes.pair; deps.closePopover(); open = null; })),
    ].filter(Boolean);
    return panel(t("modeler.faceLayers.eyeRig", {name: bone.name}), t("modeler.faceLayers.eyeRigHint"), rows, actions);
  }

  function show(kind, anchor, bone = null) {
    const model = deps.getModel(); if (!model.face?.layers) return;
    const body = kind === 'eyelids' ? eyelids() : kind === 'brows' ? brows() : kind === 'mouth' ? mouth() : kind === 'extras' ? extras() : kind === 'brow' ? browRig(bone) : eyeRig(bone);
    // Opening closes whatever popover was open (which says `closed`), so the panel is marked open after.
    deps.popover(anchor, body);
    open = {kind, anchor, bone};
  }
  /** Open a panel (`kind`: eyelids, mouth, extras), making the face from layers first if there is none. */
  async function openPanel(kind, anchor) {
    if (!(await deps.ensureFace())) return;
    // A face made before brows: Brows… starts it with its Normal picture's row.
    if (kind === 'brows' && !deps.getModel().face.brows?.states?.length) await change(f => { (f.brows ??= {states: [], boxes: {}, points: {}}).states = [{name: 'Normal'}]; });
    await remeasure();
    show(kind, anchor);
  }
  /** Eye rig… on `bone`: it becomes the control of its side's eye. */
  async function openEyeRig(bone, anchor) {
    const side = sideOf(bone.name);
    if (!side || !(await deps.ensureFace())) return;
    const model = deps.getModel();
    // The bone becomes a face control (shown from the head's face badge on the stage) that pulls no skin.
    if (model.face.eyes.bones?.[side] !== bone.id || !bone.face) await change(f => { (f.eyes.bones ??= {})[side] = bone.id; }, m => {
      const b = m.bones.find(x => x.id === bone.id); if (b) { b.face = true; b.reach = 0; delete b.cut; }
    });
    show('eye', anchor, bone);
  }
  /** Brow rig… on `bone`: by its name, it moves the whole brow (Brow.L) or bends it (BrowIn.L, BrowMid.L, BrowOut.L). */
  async function openBrowRig(bone, anchor) {
    const side = sideOf(bone.name), role = browRole(bone.name);
    if (!side || !(await deps.ensureFace())) return;
    const model = deps.getModel();
    if (model.face.brows?.bones?.[side]?.[role] !== bone.id || !bone.face) await change(f => {
      f.brows ??= {states: [], boxes: {}, points: {}};
      ((f.brows.bones ??= {})[side] ??= {})[role] = bone.id;
    }, m => { const b = m.bones.find(x => x.id === bone.id); if (b) { b.face = true; b.reach = 0; delete b.cut; } });
    show('brow', anchor, bone);
  }
  return {openPanel, openEyeRig, openBrowRig, remeasure, closed: () => { open = null; }};
}
