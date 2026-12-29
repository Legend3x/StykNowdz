/** 3D Nowdz → StykNowdz figure. The result is an ordinary 3D figure of
 * the existing engine (docs/SPATIAL-MESHES.md): a hidden Figure rotation
 * joint, two hidden reference joints for the mesh's facing, one 3D bone per
 * skeleton bone (each with its own turn/tilt controls, so every joint poses
 * in depth), and the evaluated mesh skinned to those bones. The model itself
 * rides along in `_styk.modelSource` so the figure can be reopened. */
import {triangulate, isOpenMesh} from './mesh.mjs';
import {textured, insidesOf} from './uv.mjs';
import {scaling, transformPoint} from './matrix.mjs';
import {assertValidMesh} from './topology.mjs';
import {outlineHull, partOutline, partInk, toonSettings} from './toon.mjs';
import {toonLight, toonThreshold, toonDeepThreshold, toonRimCut, toonShineCut, toonSoftWidth, inkColor} from '../toon-shading.mjs';
import {evaluateModel, readModel} from './model.mjs';
import {uvSphere} from './primitives.mjs';
import {boneOrder, partWeights, addBone, headBone, skinningMethod, swayOf, swayCollides, bendyOf} from './armature.mjs';
import {originOf, swapSets, swapChoiceOf} from './layers.mjs';
import {MESH_LIMITS} from '../spatial-mesh.mjs';
import {readFace} from '../face-rig.mjs';
import {storedBendy} from '../bendy-bones.mjs';
import {layerFeatures} from './face-layers.mjs';
import {createObject, createFrame} from '../demo.mjs';
import {attachmentsOf, attachmentPlaces, propBoneIds} from './attachments.mjs';
import {transformMesh} from './mesh.mjs';

export const PIXELS_PER_UNIT = 100;
/** Model space (Y up, +Z toward the front view) → figure space (Y down, +Z
 * toward the camera: the mesh depth test keeps the larger depth). */
export const FIGURE_MATRIX = scaling([PIXELS_PER_UNIT, -PIXELS_PER_UNIT, PIXELS_PER_UNIT]);
export const toFigure = p => [...transformPoint(FIGURE_MATRIX, p)];

const segment = (id, parent, length, angle, name, extra = {}) => ({segment_id: id, parent_id: parent, length, angle_rad: angle, thickness: 0, bend_rad: 0,
  primitive_code: 0, aux_code: 1, flags: 256, is_static: true, segment_type: 'line', segment_kind: 'line', color_rgb: [13, 153, 255],
  transparency: 0, visible: false, z_order: 0, name, ...extra});

/** Error with a message the modeler shows as is. */
const problem = message => Object.assign(new Error(message), {modelerMessage: true});

/**
 * Build the figure definition. Returns {figure, stats}. `figureTypeId` is
 * the definition's ID inside the returned document. `loose` ({prop, place}): instead,
 * the figure of that prop alone, as it sits in that place, turning about its grip
 * (docs/BLENDER-LITE.md "Letting go"; prop-let-go.mjs).
 */
export function modelToFigure(source, {figureTypeId = 1, previous = null, glow = null, loose = null} = {}) {
  const model = readModel(source), evaluated = evaluateModel(model);
  if (!evaluated.length) throw problem('Add at least one visible part before adding the model to your animation.');
  // Attachments (attachments.mjs): props in the Attachments folder stay out of the skin and become choices
  // of their own. A model that is nothing but props goes to the stage whole, as any model.
  let props = attachmentsOf(model, evaluated);
  const propParts = new Set(props.flatMap(p => p.parts));
  if (evaluated.every(x => propParts.has(x.part)) && !loose) { props = []; propParts.clear(); }
  if (loose) props = props.filter(p => p.key === loose.prop);
  if (loose && !props.length) throw problem('That prop is no longer in the Attachments folder.');
  const parts = loose ? [] : evaluated.filter(x => !propParts.has(x.part));
  // The character's skeleton and skin leave the props' Handle and Mouth bones out (bones below one move up past it).
  const propBones = propBoneIds(props), skin = propBones.size ? withoutBones(model, propBones) : model;
  const segments = [];
  // Re-editing a figure keeps each joint's ID (matched by name), so its poses in
  // every frame survive Editor.replaceFigureDefinition; new joints get fresh IDs.
  const reuse = new Map((previous?.segments ?? []).map(s => [s.name, s.segment_id])), taken = new Set();
  let fresh = Math.max(0, ...(previous?.segments ?? []).map(s => s.segment_id)) + 1;
  // Fresh IDs start above every previous ID, so they never collide with reused ones.
  const idFor = name => {
    const id = reuse.get(name);
    if (id !== undefined && !taken.has(id)) { taken.add(id); return id; }
    while (taken.has(fresh)) fresh++;
    taken.add(fresh); return fresh++;
  };
  const push = (parent, length, angle, name, extra) => { const s = segment(idFor(name), parent, length, angle, name, extra); segments.push(s); return s; };
  // The Figure rotation joint first: figure rotation is measured from segment 0.
  const rotation = push(0, 0, 0, 'Figure rotation');
  const figureTurn = push(0, 0, 0, 'Figure turn'), figureTilt = push(0, 0, 0, 'Figure tilt');
  rotation._stykRig = {spatial: {parent: 0, origin: [0, 0, 0], tip: [0, 0, 0], turn: figureTurn.segment_id, pitch: figureTilt.segment_id}};
  const surfaceX = push(0, 30, 0, 'Surface X'), surfaceY = push(0, 30, Math.PI / 2, 'Surface Y');
  // Without a skeleton the whole model follows one Body bone.
  let bones = boneOrder(skin);
  if (!bones.length && !loose) {
    const ys = parts.flatMap(p => p.mesh.verts.map(v => v[1]));
    const temp = {...model, bones: [], nextId: model.nextId};
    addBone(temp, {name: 'Body', head: [0, Math.min(...ys), 0], tail: [0, Math.max(...ys), 0]});
    bones = temp.bones; skin.bones = temp.bones;
  }
  // Everything is placed relative to the model's origin: the point the figure
  // stands on and turns about (the Figure rotation joint at [0, 0, 0]).
  // A loose prop stands on its grip, where it was held.
  const chosen = loose ? attachmentPlaces(props, bones, evaluated)[0]?.places.find(p => p.key === loose.place) : null;
  if (loose && !chosen) throw problem('That prop has no such place any more.');
  const o = chosen ? chosen.pivot : originOf(model), place = p => toFigure([p[0] - o[0], p[1] - o[1], p[2] - o[2]]);
  const boneSegment = new Map();
  for (const bone of loose ? [] : bones) {
    const origin = place(bone.head), tip = place(bone.tail), d = [tip[0] - origin[0], tip[1] - origin[1], tip[2] - origin[2]];
    const full = Math.hypot(...d);
    if (full < 1e-6) throw problem(`The bone “${bone.name}” has no length. Move its tail away from its head.`);
    const turn = push(0, 0, 0, `${bone.name} turn`), tilt = push(0, 0, 0, `${bone.name} tilt`);
    const parentBone = boneSegment.get(bone.parent)?.segment_id ?? 0, parent = parentBone || rotation.segment_id;
    // Movable joint; its 2D angle is the bone's front-view direction (straight down when it points at the camera).
    // Its structural parent is its parent bone, so dragging a joint on the stage carries everything below it
    // (the whole arm with the upper arm, the upper body with the hips), as with any Pivot figure.
    const flat = Math.hypot(d[0], d[1]), s = segment(idFor(bone.name), parentBone, full, flat > 1e-6 ? Math.atan2(d[1], d[0]) : Math.PI / 2, bone.name,
      {aux_code: 0, flags: 0, is_static: false, _stykRig: {spatial: {parent, origin, tip, turn: turn.segment_id, pitch: tilt.segment_id}},
        // Face bones are face controls on the stage: hidden until the head's face badge opens them.
        ...(bone.face ? {_stykControl: {level: 'face'}} : {}),
        // Sway: the engine swings the joint behind what carries it (engine/crates/styk-eval/src/sway.rs).
        ...(swayOf(bone) && !bone.face ? {_stykSway: swayOf(bone)} : {}),
        // Bendy bones: the engine curves the skin along the bone between its joints (styk-eval bendy.rs).
        ...(bendyOf(bone) ? {_stykBendy: storedBendy(bone.bendy)} : {})});
    segments.push(s); boneSegment.set(bone.id, s);
  }
  // Swap sets: each choice hangs from the set's bone (the head unless another was
  // chosen) on a hidden choice bone; the stage shows one choice of each set at a
  // time by giving the others no length (rig-pose-choices.mjs, `_stykPoseChoice`).
  const choiceSegment = new Map(), hiddenChoices = new Set(), groupNames = new Set();
  const unique = (name, taken) => { let out = name, n = 2; while (taken.has(out)) out = `${name} ${n++}`; taken.add(out); return out; };
  const evaluatedOf = new Map(evaluated.map(x => [x.part, x.mesh]));
  // A hidden choice bone hanging from `attached`, from `from` to `to` (model space): what one swap choice or prop place rides.
  const choiceBone = (attached, name, from, to, group, label, extra = {}) => {
    const origin = place(from), tip = place(to), length = Math.hypot(...[0, 1, 2].map(k => tip[k] - origin[k]));
    const turn = push(0, 0, 0, `${name} turn`), tilt = push(0, 0, 0, `${name} tilt`);
    const d = [0, 1].map(k => tip[k] - origin[k]), flat = Math.hypot(d[0], d[1]);
    const seg = segment(idFor(name), attached.segment_id, length, flat > 1e-6 ? Math.atan2(d[1], d[0]) : -Math.PI / 2, name, {aux_code: 0, flags: 0, is_static: false,
      _stykRig: {spatial: {parent: attached.segment_id, origin, tip, turn: turn.segment_id, pitch: tilt.segment_id}},
      _stykPoseChoice: {group, label, shown: length, hidden: 0}, ...extra});
    segments.push(seg);
    return seg;
  };
  for (const {set, choices, shown} of loose ? [] : swapSets(model)) {
    // A swap set inside the Attachments folder belongs to a prop, which shows whole.
    if (choices.some(c => c.parts.some(q => propParts.has(q)))) continue;
    const attached = boneSegment.get(set.bone) ?? boneSegment.get(headBone(skin)?.id) ?? boneSegment.get(bones[0].id);
    const group = unique(String(set.name).slice(0, 72) || 'Face', groupNames), labels = new Set();
    for (const choice of choices) {
      const meshes = choice.parts.map(q => evaluatedOf.get(q)).filter(Boolean), points = meshes.flatMap(m => m.verts);
      if (!points.length) continue;
      const lo = [0, 1, 2].map(k => Math.min(...points.map(q => q[k]))), hi = [0, 1, 2].map(k => Math.max(...points.map(q => q[k])));
      const centre = lo.map((v, k) => (v + hi[k]) / 2), size = Math.max(.02, ...hi.map((v, k) => v - lo[k]));
      // Named by the set and the choice's part or folder, not their names, so renaming keeps every frame's choice.
      const label = unique(String(choice.label).slice(0, 72) || 'Choice', labels);
      const seg = choiceBone(attached, `Swap ${set.id} › ${choice.key}`, centre, [centre[0], centre[1] + size / 2, centre[2]], group, label);
      choiceSegment.set(choice.key, seg);
      if (choice.key !== shown) hiddenChoices.add(seg.segment_id);
    }
  }
  // Props: one choice per place a prop can be (where it was modelled, then each hand), each riding its own hidden bone
  // from the bone it hangs on. The bone turns about the grip and points the way the prop does, so posing it turns the
  // prop in the hand. Named by the prop's part or folder and the place, so renaming keeps every frame's choice.
  // Held in a hand, it hangs from three more: one it slides on off the palm, one that turns it, and one it slides on
  // along its handle, so it always turns about the palm and slides the way it points (src/prop-grip.mjs sets them).
  const propSurfaces = [];
  const slideBone = (attached, name, at, axis, [min, max], mark) => {
    const reach = Math.max(-min, max, .01) + .01, turn = push(0, 0, 0, `${name} turn`), tilt = push(0, 0, 0, `${name} tilt`);
    const origin = place(at), tip = place(at.map((v, k) => v + axis[k] * reach)), d = tip.map((v, k) => v - origin[k]);
    const flat = Math.hypot(d[0], d[1]);
    return push(attached.segment_id, Math.hypot(...d), flat > 1e-6 ? Math.atan2(d[1], d[0]) : Math.PI / 2, name, {_stykGrip: mark, _stykRig: {spatial: {parent: attached.segment_id, origin, tip,
      turn: turn.segment_id, pitch: tilt.segment_id, motion: {type: 'slide', min: min * PIXELS_PER_UNIT, max: max * PIXELS_PER_UNIT}}}});
  };
  const gripBone = (hand, name, at, reach, mark) => {
    const {grip, pivot, direction} = at, off = slideBone(hand, `${name} palm`, pivot, grip.palm, grip.off, {...mark, part: 'palm'});
    const origin = place(pivot), tip = place(pivot.map((v, k) => v + direction[k] * reach)), d = tip.map((v, k) => v - origin[k]), flat = Math.hypot(d[0], d[1]);
    const turn = push(0, 0, 0, `${name} hold turn`), tilt = push(0, 0, 0, `${name} hold tilt`), axis = [direction[0], -direction[1], direction[2]];
    const hold = segment(idFor(`${name} hold`), off.segment_id, Math.hypot(...d), flat > 1e-6 ? Math.atan2(d[1], d[0]) : Math.PI / 2, `${name} hold`, {aux_code: 0, flags: 0, is_static: false,
      // Each finger's joint, by name, and how far it turns about `axis` to close on the handle (figure space, y down).
      _stykGrip: {...mark, part: 'hold', width: grip.width * PIXELS_PER_UNIT, axis, fingers: grip.turns.map(({bone, angle}) => ({joint: boneSegment.get(bone.id).name, angle: -angle}))},
      _stykRig: {spatial: {parent: off.segment_id, origin, tip, turn: turn.segment_id, pitch: tilt.segment_id}}});
    segments.push(hold);
    return slideBone(hold, `${name} slide`, pivot, direction, grip.slide, {...mark, part: 'slide'});
  };
  for (const {prop, places} of attachmentPlaces(props, bones, evaluated)) {
    const group = unique(prop.name.slice(0, 72) || 'Prop', groupNames), labels = new Set();
    const reach = prop.handle ? Math.max(.02, Math.hypot(...[0, 1, 2].map(k => prop.handle.tail[k] - prop.handle.head[k]))) : Math.max(.02, Math.min(.5, prop.box.size / 2));
    for (const at of chosen ? [chosen] : places) {
      const hand = chosen ? rotation : boneSegment.get(at.bone);
      if (!hand) continue;
      const label = unique(at.label.slice(0, 72), labels);
      const attached = at.grip && !chosen ? gripBone(hand, `Prop ${prop.key} › ${at.key}`, at, reach, {prop: prop.key, place: at.key}) : hand;
      const seg = choiceBone(attached, `Prop ${prop.key} › ${at.key}`, at.pivot, at.pivot.map((v, k) => v + at.direction[k] * reach), group, label,
        {_stykAttachment: {prop: prop.key, place: at.key}});
      // Loose, the prop is always shown: its one bone is no choice.
      if (chosen) delete seg._stykPoseChoice;
      else if (!at.shown) hiddenChoices.add(seg.segment_id);
      for (const part of prop.parts) {
        const mesh = evaluatedOf.get(part);
        if (mesh) propSurfaces.push({part, mesh: at.matrix ? transformMesh(mesh, at.matrix) : mesh, direct: seg.segment_id});
      }
    }
  }
  // The mesh: every part's triangles, in part order, skinned to the bones.
  const positions = [], meshBones = [], weights = [], indices = [], materials = [], groups = [], normals = [], billows = [], puffs = [];
  // Textures (docs/BLENDER-LITE.md, "Textures and UVs"): the images used, each triangle's corner
  // UVs and which image it shows (-1: its colour). Stored only when some face is textured.
  const uvs = [], textureIndex = [], meshTextures = [], textureSlot = new Map();
  const slotOf = id => {
    if (!textureSlot.has(id)) { const tex = model.textures?.find(t => t.id === id); textureSlot.set(id, tex ? meshTextures.push({src: tex.src, width: tex.width, height: tex.height, ...(tex.overlay ? {overlay: true} : {})}) - 1 : -1); }
    return textureSlot.get(id);
  };
  let customNormals = false;
  const used = new Map(), colors = [];
  // One stage colour per palette colour used, and per (colour, darkening) for coloured outlines.
  const color = (c, ink) => {
    const index = Math.min(Math.max(0, c ?? 0), model.palette.length - 1), key = ink === undefined ? index : `${index}:${ink}`;
    if (!used.has(key)) { const rgb = model.palette[index].map(v => Math.max(0, Math.min(255, Math.round(v)))); used.set(key, colors.length); colors.push(ink === undefined ? rgb : inkColor(rgb, ink)); }
    return used.get(key);
  };
  // Toon groups: drawn without shadows (`flat`), glinting (`shiny`), casting shadows (`casts`); each point's painted shadow.
  const toon = toonSettings(model), flat = [], shiny = [], casts = [], paint = [];
  // Open parts' backs (a hood's inside): [from, to, count] runs of their points standing for the front's (`twins`), and
  // each texture's inside, shown there (uv.mjs insidesOf).
  const twins = [], insides = insidesOf(model);
  // Ink outline shells, never shaded: the stage spends no cast-shadow search on them (`shells`).
  const shells = [];
  // Ink lines (Mark Ink Line): [a, b, colour, half width] per marked edge.
  const ink = [];
  // One surface (the part, or its outline shell) skinned like the part. Model faces
  // wind counter-clockwise seen from outside; the engine shows triangles that
  // look clockwise on screen (positive area with Y down), so each is reversed.
  const addSurface = (surface, skin, name, noShadow, direct = null, billow = null, look = {}) => {
    const base = positions.length / 3, start = indices.length / 3;
    for (const p of surface.verts) positions.push(...place(p).map(v => Math.fround(v)));
    for (let v = 0; v < surface.verts.length; v++) paint.push(look.painted ? Math.max(-1, Math.min(1, Number(surface.vdata?.shade?.[v]) || 0)) : 0);
    if (look.ink) for (const key of Object.keys(surface.vdata?.ink ?? {})) {
      const [a, b] = key.split(',').map(Number);
      if (Number.isInteger(a) && Number.isInteger(b) && a !== b && a < surface.verts.length && b < surface.verts.length) ink.push(base + a, base + b, color(look.ink.color), look.ink.half);
    }
    for (let v = 0; v < surface.verts.length; v++) billows.push(...(billow ?? [0, 0, 0]));
    // Custom shading normals, in figure space (Y flips as positions do); zero = smooth.
    surface.verts.forEach((_, i) => { const n = surface.vdata?.normal?.[i]; if (n) customNormals = true; normals.push(...(n ? [n[0], -n[1], n[2]].map(v => Math.fround(v)) : [0, 0, 0])); });
    // A swap choice's part rides its choice bone whole.
    if (direct) for (let v = 0; v < surface.verts.length; v++) { meshBones.push(direct, 0, 0, 0); weights.push(1, 0, 0, 0); }
    else for (let k = 0; k < skin.bones.length; k++) { const id = skin.bones[k]; meshBones.push(id ? boneSegment.get(id).segment_id : 0); weights.push(skin.weights[k]); }
    for (const [a, b, c, fi] of triangulate(surface)) {
      const face = surface.faces[fi], slot = textured(face) ? slotOf(face.t) : -1;
      // A back (`look.flip`) keeps the front's triangles, turned round.
      const corners = look.flip ? [a, b, c] : [a, c, b];
      indices.push(...corners.map(v => base + v)); materials.push(color(face.c, face.ink));
      textureIndex.push(slot);
      // Corners in the order the triangle is stored in.
      for (const v of corners) { const uv = slot >= 0 ? face.uv[face.v.indexOf(v)] : [0, 0]; uvs.push(Math.fround(uv[0]), Math.fround(uv[1])); }
    }
    const count = indices.length / 3 - start;
    if (count) {
      if (noShadow) flat.push(groups.length);
      if (look.shiny) shiny.push(groups.length);
      if (look.casts) casts.push(groups.length);
      if (look.shell) shells.push(groups.length);
      groups.push({name: String(name).slice(0, 256), start, count});
    }
  };
  // An open part's painted inside (docs/BLENDER-LITE.md, "Inside of open parts"): the engine shows only the faces
  // turned toward the viewer, so the faces of a part with open edges (a hood, a cape) whose texture has an inside get
  // a back: the same faces on points of their own, turned round, shaded from their own side and showing the inside.
  // Only those: a part's other faces keep showing from the front alone, as models are made to look. The back casts
  // nothing (its front does) and takes no shadow from its own front (`twins`).
  const addBack = (mesh, front, weights, name, part, direct, billow) => {
    const faces = mesh.faces.filter(f => f.t !== undefined && insides.has(f.t) && textured(f)).map(f => ({...f, t: insides.get(f.t)}));
    if (!faces.length) return -1;
    const back = {...mesh, faces,
      vdata: {...mesh.vdata, ...(mesh.vdata?.normal ? {normal: mesh.vdata.normal.map(n => n && n.map(v => -v))} : {})}};
    const from = positions.length / 3;
    addSurface(back, weights, `${name} inside`, part.shadows === false, direct, billow, {painted: true, shiny: part.shine === true, flip: true});
    twins.push(from, front, mesh.verts.length);
    return from;
  };
  // A part and its ink outline (an inverted hull sharing the part's skin, never shaded).
  function addPart(part, mesh, weights, direct) {
    const name = part.name || 'Part', billow = billowOf(part, mesh), from = positions.length / 3;
    // Ink lines take the part's outline colour (else the darkest), a little thinner than its outline.
    const {color: inkOf, half} = partInk(part, model.palette), inkLook = {color: inkOf, half: Math.fround(half * PIXELS_PER_UNIT)};
    addSurface(mesh, weights, name, part.shadows === false, direct, billow, {painted: true, shiny: part.shine === true, casts: part.castShadows === true, ink: inkLook});
    let back = -1;
    if (insides.size && isOpenMesh(mesh)) back = addBack(mesh, from, weights, name, part, direct, billow);
    const outline = partOutline(part, model.palette.length), lined = positions.length / 3;
    if (outline) addSurface(outlineHull(mesh, outline.thickness, outline.color, outline), weights, `${name} outline`, true, direct, billow, {shell: true});
    // Puffs (styk-eval puffs.rs): little clouds of the part's own look, each one puff at a time, placed by the engine.
    const shed = puffsOf(part, mesh);
    if (shed) {
      const start = positions.length / 3, centre = [0, 1, 2].map(k => mesh.verts.reduce((sum, v) => sum + v[k], 0) / mesh.verts.length);
      for (let k = 0; k < shed.blobs; k++) addSurface(puffCloud(mesh, k, centre), null, `${name} puff`, false, rotation.segment_id);
      puffs.push(from, mesh.verts.length, start, shed.blobs, (positions.length / 3 - start) / shed.blobs, shed.size, shed.many ? 1 : 0);
    }
    return {from, outline: outline ? lined : -1, back};
  }
  const cloths = [], body = [];
  for (const {part, mesh} of parts) {
    // The final, modified surface must be valid too (mirror and smooth included).
    assertValidMesh(mesh, `Adding part “${part.name}”`, {paletteSize: model.palette.length});
    const choice = swapChoiceOf(model, part), direct = choice ? choiceSegment.get(choice.key)?.segment_id ?? null : null;
    const weights = direct ? null : partWeights(skin, mesh, part);
    const at = addPart(part, mesh, weights, direct);
    if (CLOTH_KINDS[part.cloth] !== undefined && !direct) cloths.push({part, mesh, weights, ...at});
    else if (weights) body.push({mesh, weights});
  }
  const cloth = clothOf(cloths, body, bones, boneSegment, place);
  const hair = loose ? null : hairOf(boneOrder({bones}), body, boneSegment, place);
  for (const {part, mesh, direct} of propSurfaces) {
    assertValidMesh(mesh, `Adding part “${part.name}”`, {paletteSize: model.palette.length});
    addPart(part, mesh, null, direct);
  }
  if (positions.length / 3 > MESH_LIMITS.vertices) throw problem(`The model has ${positions.length / 3} vertices after smoothing; the limit is ${MESH_LIMITS.vertices}. Lower Smooth on some parts, or use a Decimate modifier in Blender on detailed ones.`);
  if (indices.length / 3 > MESH_LIMITS.triangles) throw problem(`The model has ${indices.length / 3} triangles after smoothing; the limit is ${MESH_LIMITS.triangles}. Lower Smooth on some parts, or use a Decimate modifier in Blender on detailed ones.`);
  segments.forEach((s, i) => { s.z_order = i + 1; });
  const faceMesh = loose ? {} : faceOf(model, textureSlot, meshTextures, boneSegment);
  const {glowMesh, poseChoices: glowChoices} = glowOf(glow, textureSlot, faceDrawings(faceMesh.face, model.textures), bones, boneSegment, groupNames, unique, idFor, push, place, segments);
  const {lightControl, poseChoices: lightChoices} = lightOf(toon, bones, boneSegment, groupNames, unique, idFor, push, place);
  const poseChoices = [...(glowChoices ?? []), ...(lightChoices ?? [])];
  const figure = {figure_type_id: figureTypeId, name: String((loose ? props[0].name : model.name) || '3D model').slice(0, 250), segments, segment_count: segments.length, polyfills: [], image_assets: [], text_assets: [],
    _styk: {colorMode: 'segments', spatialMesh: {positions, bones: meshBones, weights, indices, colors, materials, basis: [0, surfaceX.segment_id, surfaceY.segment_id], groups,
      ...(toon.shadows ? {toon: {light: [...toonLight(toon.turn, toon.height)], threshold: toonThreshold(toon.size), strength: toon.strength, flat, ...(toon.shade ? {shade: toon.shade} : {}), ...(toon.deep ? {deep: toonDeepThreshold(toon.size, toon.deepSize)} : {}), ...(toon.rim ? {rim: toonRimCut(toon.rimWidth)} : {}),
        ...(shiny.length ? {shine: toonShineCut(toon.shineSize), shiny} : {}), ...(toon.softness > 0 ? {soft: toonSoftWidth(toon.softness)} : {}),
        ...(paint.some(v => v !== 0) ? {paint} : {}), ...(casts.length ? {casts} : {}), ...(lightControl ? {lightControl} : {}), ...(twins.length ? {twins} : {}),
        ...(casts.length && shells.length ? {shells} : {})}} : {}),
      ...(toon.shadows && customNormals ? {normals} : {}),
      ...(meshTextures.length ? {textures: meshTextures, uvs, textureIndex} : {}),
      // Preserve Volume off: the stage blends bones linearly, as the Pose preview does (skinning.mjs).
      ...(skinningMethod(model) === 'linear' ? {skinning: 'linear'} : {}),
      // The 2D face (docs/FACE-RIG.md) draws on its texture's slot, when that texture is shown.
      ...faceMesh,
      ...(glowMesh ? {glow: glowMesh} : {}),
      // Billowing parts (styk-eval billow.rs): each vertex's churn, lump size and speed; none when no part billows.
      ...(billows.some(v => v > 0) ? {billow: billows} : {}),
      ...(puffs.length ? {puffs} : {}),
      ...(cloth ? {cloth} : {}),
      ...(hair ? {hair} : {}),
      ...(ink.length ? {ink} : {})},
    ...(poseChoices.length ? {poseChoices} : {}), ...(loose ? {looseProp: true} : {modelSource: source})}};
  return {figure, hiddenChoices, stats: {vertices: positions.length / 3, triangles: indices.length / 3, bones: bones.length, parts: parts.length, props: props.map(p => p.name)}};
}

/** Billow levels (docs/BLENDER-LITE.md "Billow"): how far a part's surface churns and how big its lumps are, as parts of
 * the part's size, and how fast (radians a second). */
const BILLOW_LEVELS = {gentle: {amount: .03, lump: .5, speed: 1.6}, strong: {amount: .06, lump: .4, speed: 2.6}};
/** A billowing part's `[amount, lump, speed]` for each of its vertices on the stage (figure units), or null. */
export function billowOf(part, mesh) {
  const level = BILLOW_LEVELS[part.billow];
  if (!level || !mesh.verts.length) return null;
  const size = PIXELS_PER_UNIT * Math.max(...[0, 1, 2].map(k => Math.max(...mesh.verts.map(v => v[k])) - Math.min(...mesh.verts.map(v => v[k]))));
  if (!(size > 0)) return null;
  return [level.amount * size, level.lump * size, level.speed].map(v => Math.fround(v));
}

const CLOTH_KINDS = {silk: 0, cotton: 1, heavy: 2};
/**
 * The stage's cloth (styk-eval cloth.rs) of the parts set to it: their vertices, which are pinned (those that touch the
 * rest of the body, or the top tenth when none does), their outlines' points that follow them, and the bones it stays
 * out of as capsules: each body bone as thick as the body about it, and each bone the cloth itself is worn on (a
 * sleeve's arm) a little thinner than the cloth about it. One kind for the figure: the first cloth part's. Null without cloth.
 */
export function clothOf(cloths, body, bones, boneSegment, place) {
  if (!cloths.length) return null;
  const all = [...cloths.flatMap(c => c.mesh.verts), ...body.flatMap(b => b.mesh.verts)];
  const height = Math.max(...all.map(v => v[1])) - Math.min(...all.map(v => v[1])) || 1, near = height * .025;
  // Body points by grid cell, to find what touches the cloth.
  const cell = p => p.map(v => Math.floor(v / near)).join(','), grid = new Map();
  for (const {mesh} of body) for (const p of mesh.verts) { const k = cell(p); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(p); }
  const touches = p => {
    const c = p.map(v => Math.floor(v / near));
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++)
      for (const q of grid.get([c[0] + dx, c[1] + dy, c[2] + dz].join(',')) ?? []) if (Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) <= near) return true;
    return false;
  };
  const vertices = [], pinned = [], follow = [];
  for (const c of cloths) {
    const base = vertices.length, top = Math.max(...c.mesh.verts.map(v => v[1])), low = Math.min(...c.mesh.verts.map(v => v[1]));
    let pins = c.mesh.verts.map(touches);
    if (!pins.some(Boolean)) pins = c.mesh.verts.map(v => v[1] >= top - (top - low) * .1);
    c.mesh.verts.forEach((_, i) => {
      vertices.push(c.from + i); pinned.push(pins[i] ? 1 : 0);
      if (c.outline >= 0) follow.push(c.outline + i, base + i);
      // An open cloth's back moves with it.
      if (c.back >= 0) follow.push(c.back + i, base + i);
    });
  }
  // Each body bone's thickness: how far the points it mostly moves lie from it (figure units). The body's outside is
  // where three in four of its points lie within, and a little gap is kept beyond it, half of a typical cloth edge,
  // so the cloth's faces between its points do not cut into the body either (the engine never pushes a cloth point
  // further out than it was made, so a close-fitting cloth keeps its shape).
  const edges = cloths.flatMap(c => c.mesh.faces.flatMap(f => f.v.map((v, k) => {
    const [a, b] = [place(c.mesh.verts[v]), place(c.mesh.verts[f.v[(k + 1) % f.v.length]])];
    return Math.hypot(...a.map((x, j) => x - b[j]));
  }))).sort((a, b) => a - b);
  const gap = (edges[edges.length >> 1] ?? 0) / 2;
  const reach = new Map();
  // The body first: a bone inside both keeps the body's thickness.
  for (const b of body) measureReach(reach, b, 1, bones, place);
  for (const c of cloths) if (c.weights) measureReach(reach, c, .7, bones, place);
  // The body's outside and its gap; a cloth's own bones hold it from folding into itself, at part of its average reach.
  const radius = r => r.share !== 1 ? r.sum / r.n * r.share : outsideOf(r) + gap;
  const colliders = collidersOf(reach, boneSegment, radius);
  return {kind: CLOTH_KINDS[cloths[0].part.cloth], vertices, pinned, ...(follow.length ? {follow} : {}), ...(colliders.length ? {colliders} : {})};
}

/** Adds to `reach` (bone id → {sum, n, share, all}) how far each point of a skinned part lies from the bone that moves
 * it most (figure units), for bones not measured at another `share` already. */
function measureReach(reach, {mesh, weights}, share, bones, place) {
  mesh.verts.forEach((p, i) => {
    let best = 0;
    for (let k = 1; k < 4; k++) if (weights.weights[i * 4 + k] > weights.weights[i * 4 + best]) best = k;
    const id = weights.bones[i * 4 + best], bone = bones.find(b => b.id === id);
    if (!id || !bone || bone.face) return;
    const [a, b, q] = [place(bone.head), place(bone.tail), place(p)], ab = a.map((v, k) => b[k] - v), len = ab.reduce((s, v) => s + v * v, 0);
    const t = len > 1e-12 ? Math.max(0, Math.min(1, q.reduce((s, v, k) => s + (v - a[k]) * ab[k], 0) / len)) : 0;
    const d = Math.hypot(...q.map((v, k) => v - (a[k] + ab[k] * t)));
    const r = reach.get(id) ?? {sum: 0, n: 0, share, all: []}; if (r.share !== share) return; r.sum += d; r.n++; r.all.push(d); reach.set(id, r);
  });
}

/** A body bone's outside: the distance three in four of its points lie within. */
const outsideOf = r => { const sorted = r.all.sort((a, b) => a - b); return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * .75))]; };

/** The bones measured in `reach` that something stays out of, as [segment id, thickness] pairs (at most 32). */
function collidersOf(reach, boneSegment, radius, skip = new Set()) {
  return [...reach].filter(([id, r]) => r.n >= 4 && boneSegment.get(id) && !skip.has(id)).slice(0, 32)
    .flatMap(([id, r]) => [boneSegment.get(id).segment_id, Math.fround(radius(r))]).filter((v, i, list) => i % 2 === 0 || list[i] > 0);
}

/** Hair that stays out of the body (styk-eval hair.rs, docs/BLENDER-LITE.md "Sway"): every swaying bone that keeps out
 * and the bones below them, parents first, as [segment id, its parent's segment id when that is in the list (else 0),
 * whether it keeps out], and the body bones they stay out of (the body's outside, none of those bones), or null. */
export function hairOf(bones, body, boneSegment, place) {
  const byId = new Map(bones.map(b => [b.id, b])), carried = new Set();
  const below = bone => { for (let b = bone, seen = new Set(); b && !seen.has(b.id); seen.add(b.id), b = byId.get(b.parent)) if (swayCollides(b) && !b.face) return true; return false; };
  const chain = [];
  for (const bone of bones) {
    if (bone.face || !boneSegment.get(bone.id) || !below(bone)) continue;
    carried.add(bone.id);
    const parent = carried.has(bone.parent) ? boneSegment.get(bone.parent).segment_id : 0;
    chain.push(boneSegment.get(bone.id).segment_id, parent, swayCollides(bone) ? 1 : 0);
  }
  if (!chain.some((v, i) => i % 3 === 2 && v)) return null;
  const reach = new Map();
  for (const b of body) measureReach(reach, b, 1, bones, place);
  const colliders = collidersOf(reach, boneSegment, outsideOf, carried);
  return colliders.length ? {bones: chain, colliders} : null;
}

/** A little cloud of four overlapping lumps about `centre` (model units, the first lump at its middle), coloured as
 * one of the part's faces is: its colour, or its texture at that face's corner, so a puff shows the part's own look. */
export function puffCloud(mesh, k, centre) {
  const face = mesh.faces[(k * 7919 + 3) % mesh.faces.length] ?? {c: 0};
  const lumps = [[0, 0, 0, 1], [.8, .15, 0, .75], [-.75, .2, .1, .7], [.1, .65, -.1, .65]], r = .05, cloud = {verts: [], faces: []};
  for (const [x, y, z, size] of lumps) {
    const ball = uvSphere(r * size, 8, 5, face.c ?? 0), base = cloud.verts.length;
    cloud.verts.push(...ball.verts.map(v => [v[0] + centre[0] + x * r, v[1] + centre[1] + y * r, v[2] + centre[2] + z * r]));
    for (const f of ball.faces) cloud.faces.push({...f, v: f.v.map(i => i + base), ...(face.t !== undefined && face.uv ? {t: face.t, uv: f.v.map(() => face.uv[0])} : {})});
  }
  return cloud;
}

/** How many puff blobs a part sheds, whether many, and its size on the stage (figure units), or null. */
export function puffsOf(part, mesh) {
  if (!['few', 'many'].includes(part.puffs) || !mesh.verts.length) return null;
  const size = PIXELS_PER_UNIT * Math.max(...[0, 1, 2].map(k => Math.max(...mesh.verts.map(v => v[k])) - Math.min(...mesh.verts.map(v => v[k]))));
  return size > 0 ? {blobs: part.puffs === 'many' ? 12 : 6, many: part.puffs === 'many', size: Math.fround(size)} : null;
}

/** The model with `ids` left out of its bones: a bone below one hangs from the nearest bone left above it. */
function withoutBones(model, ids) {
  const byId = new Map(model.bones.map(b => [b.id, b]));
  const up = id => { let p = id, guard = 0; while (ids.has(p) && guard++ < 256) p = byId.get(p)?.parent ?? 0; return p; };
  return {...model, bones: model.bones.filter(b => !ids.has(b.id)).map(b => (ids.has(b.parent) ? {...b, parent: up(b.parent)} : b))};
}

/** A placed figure's lengths with the swap choices that aren't shown first given no length. */
export function withChoicesHidden(figure, object, hidden) {
  if (!hidden.size) return object;
  object.lengths = object.len_flag ? object.lengths.slice() : figure.segments.map(s => s.length);
  figure.segments.forEach((s, i) => { if (hidden.has(s.segment_id)) object.lengths[i] = 0; });
  object.len_flag = 1;
  return object;
}

/** A one-figure document for Editor.importFigure. */
export function modelDocument(model, {glow = null} = {}) {
  const {figure, stats, hiddenChoices} = modelToFigure(model, {glow});
  const object = withChoicesHidden(figure, createObject(figure, 1, 0, 0), hiddenChoices);
  return {document: {figure_types: [figure], keyframes: [createFrame([object])]}, stats};
}

/* How far a placed figure's root moves when its model's origin moves is the engine's (`replaceFigureDefinition`'s
 * `moveOrigin`, styk-edit topology.rs `origin_shift`): 3D Nowdz gives it the move in figure space (`toFigure`). */

/** Glowing marks for the stage (docs/BLENDER-LITE.md, "Glowing marks"; drawn by the engine's styk-eval glow.rs): `glow`
 * holds each texture's marks pictures by texture id ({src, core}, made at Done by glow-images.mjs), kept for the textures the
 * mesh shows (`texture`: the slot) and the 2D face draws (`image`: the drawing's picture). They get one Glow control for the figure: a hidden bone whose length is the glow (its rest length off, twice
 * it full), so it keys and tweens like any length, picked in the inspector's Choices from Off to Full. */
export const GLOW_LEVELS = Object.freeze([['Off', 0], ['Low', .25], ['Medium', .5], ['High', .75], ['Full', 1]]);
const GLOW_REACH = 30;
function glowOf(glow, textureSlot, drawings, bones, boneSegment, groupNames, unique, idFor, push, place, segments) {
  const onFaces = [], onDrawings = [];
  for (const [id, pictures] of Object.entries(glow ?? {})) {
    if (!(pictures?.src || pictures?.core)) continue;
    const both = {...(pictures.src ? {src: pictures.src} : {}), ...(pictures.core ? {core: pictures.core} : {})};
    // On the faces that show the texture, and on the 2D face where it is drawn (an eyelid, a mouth shape): either or both.
    const slot = textureSlot.get(Number(id)), drawn = drawings.get(Number(id));
    if (slot >= 0) onFaces.push({texture: slot, ...both});
    if (drawn) onDrawings.push({image: drawn, ...both});
  }
  const marks = [...onFaces.sort((a, b) => a.texture - b.texture), ...onDrawings];
  const attached = bones.length ? boneSegment.get(bones[0].id) : null;
  if (!marks.length || !attached) return {glowMesh: null, poseChoices: null};
  const name = 'Glow control', origin = place(bones[0].head), tip = [origin[0], origin[1] - GLOW_REACH, origin[2]];
  const turn = push(0, 0, 0, `${name} turn`), tilt = push(0, 0, 0, `${name} tilt`);
  const control = segment(idFor(name), attached.segment_id, GLOW_REACH, -Math.PI / 2, name, {aux_code: 0, flags: 0, is_static: false,
    _stykRig: {spatial: {parent: attached.segment_id, origin, tip, turn: turn.segment_id, pitch: tilt.segment_id}}, _stykGlow: true});
  segments.push(control);
  const group = unique('Glow', groupNames);
  const choices = GLOW_LEVELS.map(([label, amount], i) => ({id: i + 1, label, angles: [], lengths: [[control.segment_id, GLOW_REACH * (1 + amount)]]}));
  return {glowMesh: {control: control.segment_id, marks}, poseChoices: [{name: group, choices}]};
}

/** Where a keyed light comes from (docs/BLENDER-LITE.md "Toon look"): a Light choice's turn in degrees (as toonLight
 * takes it), or null for the model's own light. */
export const LIGHT_SIDES = Object.freeze([['As modelled', null], ['From the left', -90], ['Front left', -45], ['From the front', 0], ['Front right', 45], ['From the right', 90], ['From behind', 180]]);
const LIGHT_REACH = 30;

/** A toon model's keyed light on the stage (styk-eval toon.rs `LightControl`): a hidden Light control bone hung from the
 * root and a Light choice per side, each the bone's length (its rest length is the model's light; a tenth longer turns
 * it a further 36° to the right), so a light keyed at two frames swings between them. None without toon shadows. */
function lightOf(toon, bones, boneSegment, groupNames, unique, idFor, push, place) {
  const attached = bones.length ? boneSegment.get(bones[0].id) : null;
  if (!toon.shadows || !attached) return {lightControl: null, poseChoices: null};
  const name = 'Light control', origin = place(bones[0].head), tip = [origin[0], origin[1] - LIGHT_REACH, origin[2]];
  const turn = push(0, 0, 0, `${name} turn`), tilt = push(0, 0, 0, `${name} tilt`);
  const control = push(attached.segment_id, LIGHT_REACH, -Math.PI / 2, name, {aux_code: 0, flags: 0, is_static: false,
    _stykRig: {spatial: {parent: attached.segment_id, origin, tip, turn: turn.segment_id, pitch: tilt.segment_id}}, _stykLight: true});
  // The shortest way round from the model's light (a full turn either way at most half).
  const across = to => ((to - toon.turn + 180) % 360 + 360) % 360 - 180;
  const choices = LIGHT_SIDES.map(([label, to], i) => ({id: i + 1, label, angles: [], lengths: [[control.segment_id, LIGHT_REACH * (to === null ? 1 : 1 + across(to) / 360)]]}));
  return {lightControl: {bone: control.segment_id, turn: toon.turn, height: toon.height}, poseChoices: [{name: unique('Light', groupNames), choices}]};
}

/** The textures a stage 2D face draws as its pictures (a face from layers: eyelids, mouth shapes, whites, irises), by
 * texture id: each one's data URL, as the face carries it, so a glow mark on it names the same picture. */
function faceDrawings(face, textures = []) {
  const drawn = new Set();
  for (const f of face?.features ?? []) {
    for (const s of f.states ?? []) for (const src of [s.under, s.over]) if (typeof src === 'string') drawn.add(src);
    if (typeof f.pupil?.src === 'string') drawn.add(f.pupil.src);
  }
  return new Map(textures.filter(t => drawn.has(t.src)).map(t => [t.id, t.src]));
}

/** The model's 2D face for the stage mesh: drawing on its texture's slot (only when that texture is shown). */
function faceOf(model, slots, textures, boneSegment = new Map()) {
  const slot = model.face ? slots.get(model.face.texture) : undefined;
  if (!textures.length || !(slot >= 0)) return {};
  // A face from layers names its pictures by texture id: the figure carries the pictures (face-layers.mjs).
  const src = id => model.textures?.find(t => t.id === id)?.src;
  // An eye's control bone moves its iris on the stage: its joint and the joint of the bone it hangs from.
  const controlOf = id => {
    const bone = model.bones.find(b => b.id === id), own = boneSegment.get(id), parent = bone && boneSegment.get(bone.parent);
    return own && parent ? {bone: own.segment_id, parent: parent.segment_id} : null;
  };
  const stored = model.face.layers ? layerFeatures(model.face, src, model.face.names, controlOf) : model.face;
  const face = readFace({...stored, texture: slot}, new Set(textures.map((_, i) => i)));
  return face ? {face} : {};
}
