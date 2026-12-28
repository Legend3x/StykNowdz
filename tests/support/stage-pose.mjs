// A 3D Nowdz model on the stage, posed as the modeler's Pose preview poses it: the figure
// export-figure.mjs makes, each bone's stage frame worked out from the preview's frame, and the
// stage mesh skinned by the engine (styk-eval spatial.rs, through styk-wasm `verify_skinned_mesh`)
// with no camera, turn or scale, so a vertex's stage X and Y are its figure-space X and Y. Lets a
// test check that preview and stage put points in the same place. Needs the built engine.
import {modelToFigure, toFigure} from '../../src/modeler/export-figure.mjs';
import {readModel} from '../../src/modeler/model.mjs';
import {originOf} from '../../src/modeler/layers.mjs';
import {poseFrames, rotate} from '../../src/modeler/pose.mjs';
import {quatMultiply} from '../../src/rig-spatial.mjs';
import {existsSync} from 'node:fs';

/** Whether the engine is built (`npm run engine:build`): the stage is skinned by it alone. */
export const engineBuilt = existsSync(new URL('../../src/engine/pkg/styk_engine_bg.wasm', import.meta.url));

const sub = (a, b) => a.map((v, i) => v - b[i]);
const add = (a, b) => a.map((v, i) => v + b[i]);

/** The stage figure for a model, and its mesh. */
export function stageOf(source) {
  const model = readModel(source), {figure} = modelToFigure(model), mesh = figure._styk.spatialMesh;
  const ids = new Map(figure.segments.map((s, i) => [s.segment_id, i]));
  return {model, figure, mesh, ids, origin: originOf(model)};
}

/** Stage frames (indexed like figure.segments) for a preview pose. Figure space is model space
 * scaled by (100, −100, 100) about the model's origin, so a rotation q becomes (−x, y, −z, w) and
 * a bone's move follows: rest start head, posed start at → t = place(at) − R·place(head). */
export function stageFrames({model, figure, origin}, pose, turn = 0) {
  // The whole figure turned about its vertical axis (the stage's Turn), after the pose.
  const r = [0, Math.sin(turn / 2), 0, Math.cos(turn / 2)];
  const frames = poseFrames(model, pose), byName = new Map(model.bones.map(b => [b.name, b]));
  const place = p => toFigure(sub(p, origin));
  return figure.segments.map(s => {
    const spatial = s._stykRig?.spatial, bone = byName.get(s.name), f = bone && frames.get(bone.id);
    const q = f ? [-f.turn[0], f.turn[1], -f.turn[2], f.turn[3]] : [0, 0, 0, 1];
    const head = f ? place(f.head) : spatial?.origin ?? [0, 0, 0], at = f ? place(f.at) : head;
    const t0 = sub(at, rotate(q, head)), tip = spatial?.tip ?? head, d = sub(tip, head), length = Math.hypot(...d);
    const turned = turn ? quatMultiply(r, q) : q, t = turn ? rotate(r, t0) : t0;
    return {q: turned, t, dual: quatMultiply([...t, 0], turned).map(v => v / 2), origin: head, tip, axis: length > 1e-9 ? d.map(v => v / length) : [0, 1, 0], stretch: 1, restLength: length || 1, nativeBend: 0};
  });
}

/** Where the mesh's reference joints stand on the stage (figure space): the root at 0, and the flat Surface X and
 * Surface Y joints 3D Nowdz hangs off it, which don't turn with the pose. */
export function referenceJoints({figure, mesh}) {
  const out = {0: [0, 0]};
  for (const id of mesh.basis) {
    const s = figure.segments.find(s => s.segment_id === id);
    if (s && s.parent_id === 0) out[id] = [s.length * Math.cos(s.angle_rad), s.length * Math.sin(s.angle_rad)];
  }
  return JSON.stringify(out);
}

/** The stage's posed mesh: [x, y] per vertex in figure space, as the engine skins it. */
export async function evaluateOnStage(stage, pose) {
  const {verify_skinned_mesh} = await (await import('./engine-node.mjs')).engineBindings();
  const ids = Float64Array.from(stage.figure.segments.map(s => s.segment_id));
  return {positions: verify_skinned_mesh(JSON.stringify(stage.mesh), ids, JSON.stringify(stageFrames(stage, pose)), referenceJoints(stage), JSON.stringify(stage.figure.segments))};
}

/** The faces the stage draws for a pose (`turn`: the whole figure turned about its vertical axis): `{materials, colors,
 * shadowAt}`, each visible face's colour index, the palette, and where a toon mesh's shadow colours start. */
export async function facesOnStage(stage, pose = new Map(), {turn = 0} = {}) {
  const {verify_mesh_faces} = await (await import('./engine-node.mjs')).engineBindings();
  const ids = Float64Array.from(stage.figure.segments.map(s => s.segment_id));
  return JSON.parse(verify_mesh_faces(JSON.stringify(stage.mesh), ids, JSON.stringify(stageFrames(stage, pose, turn)), referenceJoints(stage)));
}

/** Each stage vertex back in model space with its weights (bone ids), for the preview to move. */
export function stageVertices({model, figure, mesh, origin}) {
  const boneOf = new Map(figure.segments.map(s => [s.segment_id, model.bones.find(b => b.name === s.name)?.id ?? 0]));
  const n = mesh.positions.length / 3, bones = new Int32Array(n * 4), weights = new Float64Array(n * 4), points = [];
  for (let v = 0; v < n; v++) {
    const P = mesh.positions.slice(v * 3, v * 3 + 3);
    points.push(add([P[0] / 100, -P[1] / 100, P[2] / 100], origin));
    for (let k = 0; k < 4; k++) { bones[v * 4 + k] = boneOf.get(mesh.bones[v * 4 + k]) ?? 0; weights[v * 4 + k] = mesh.weights[v * 4 + k]; }
  }
  return {points, skin: {bones, weights}};
}

export {toFigure, sub};

/** A figure's mesh as the stage shows it in the editor's project at the playhead (`[x, y]` per vertex; empty when it draws
 * none): the engine opens and evaluates the whole project. */
export async function stageMeshOf(editor, uid = editor.selectedUid) {
  const {verify_document_mesh} = await (await import('./engine-node.mjs')).engineBindings();
  return verify_document_mesh(JSON.stringify(editor.serialize()), editor.tick, uid);
}
