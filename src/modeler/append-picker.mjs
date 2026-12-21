import {appendChoices, bonesNeeded} from './append-model.mjs';

/** The Append window's lists (docs/BLENDER-LITE.md, "Append from model file"): the other model's parts to tick (All
 * parts ticks every one) and its bones, parent first. The bones the ticked parts need are ticked and can't be left
 * out; a bone this model has is shown joining it. `el(tag, props, children)` makes the elements (3D Nowdz's helper).
 * Returns {element, wanted()}: wanted() is {parts, bones}, the ticked ids (bones this model lacks only). */
export function appendPicker({source, target, el, t}) {
  const {parts, bones} = appendChoices(source, target);
  const partBoxes = new Map(), boneBoxes = new Map(), joins = new Set(), auto = new Set();
  const check = (label, onchange) => { const box = el('input', {type: 'checkbox', onchange}); return [box, el('label', {class: 'modeler-check'}, [box, label])]; };
  const ticked = boxes => new Set([...boxes].filter(([, box]) => box.checked).map(([id]) => id));
  const update = () => {
    const needed = bonesNeeded(source, ticked(partBoxes));
    for (const [id, box] of boneBoxes) {
      if (joins.has(id)) continue;
      if (needed.has(id)) { if (!box.checked) auto.add(id); box.checked = true; box.disabled = true; }
      else { box.disabled = false; if (auto.delete(id)) box.checked = false; }
    }
    all.checked = partBoxes.size > 0 && [...partBoxes.values()].every(box => box.checked);
  };
  const [all, allRow] = check(t("modeler.appendAllParts"), () => { for (const box of partBoxes.values()) box.checked = all.checked; update(); });
  const partRows = parts.map(part => {
    const label = el('span', {}, [part.folders.length ? el('span', {class: 'modeler-append-path', text: `${part.folders.join(' › ')} › `}) : null, part.name]);
    const [box, row] = check(label, update);
    partBoxes.set(part.id, box);
    return row;
  });
  const boneRows = bones.map(bone => {
    const [box, row] = check(bone.joins ? t("modeler.appendBoneJoins", {name: bone.name}) : bone.name, () => auto.delete(bone.id));
    if (bone.joins) { joins.add(bone.id); box.checked = true; box.disabled = true; }
    if (row.style) row.style.paddingInlineStart = `${bone.depth * 12}px`;
    boneBoxes.set(bone.id, box);
    return row;
  });
  const element = el('div', {class: 'modeler-append'}, [
    el('p', {class: 'modeler-append-head', text: t("modeler.appendParts")}), el('div', {class: 'modeler-append-list'}, [allRow, ...partRows]),
    bones.length ? el('p', {class: 'modeler-append-head', text: t("modeler.appendBones")}) : null,
    bones.length ? el('div', {class: 'modeler-append-list'}, boneRows) : null,
  ]);
  return {element, wanted: () => ({parts: ticked(partBoxes), bones: new Set([...ticked(boneBoxes)].filter(id => !joins.has(id)))})};
}
