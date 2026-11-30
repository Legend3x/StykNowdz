// Golden results for weight painting (docs/BLENDER-LITE.md, "Weight painting"): what the
// examples' weights, posed points, painting, saving, glTF export, merging and skeleton files
// give, recorded before the weight data layer changed, so a change that should keep results
// the same can be checked number for number.
//
// The fixture holds sums of each result (summaryOf), not the numbers themselves: small enough to
// keep in the repository, and compared with a tolerance (sameSummary), since Node versions differ
// in the last digits of Math.sin, Math.exp and the like.
//
// node tests/support/weight-golden.mjs write   → records tests/fixtures/weight-golden.json
// node tests/support/weight-golden.mjs dump F  → writes the full results to F (for a side-by-side diff)
// node tests/support/weight-golden.mjs         → lists which results changed
import {readFileSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {readModel, evaluatePart, emptyModel, addPart} from '../../src/modeler/model.mjs';
import {partWeights, addBone, skinningMethod} from '../../src/modeler/armature.mjs';
import {poseFrames, posedMesh, axisAngle} from '../../src/modeler/pose.mjs';
import {startStroke, paintPoint} from '../../src/modeler/weight-paint.mjs';
import {mergeBone} from '../../src/modeler/layers.mjs';
import {skeletonFile, readSkeletonFile, applySkeleton} from '../../src/modeler/skeleton-file.mjs';
import {exportGlb, importGltf} from '../../src/modeler/gltf-format.mjs';
import {stageOf, evaluateOnStage, engineBuilt} from './stage-pose.mjs';

export const FIXTURE = new URL('../fixtures/weight-golden.json', import.meta.url);
/** Whether the engine is built (`npm run engine:build`): only it computes the `.stage` results. */
export {engineBuilt};
const bone = (model, name) => model.bones.find(b => b.name === name)?.id;
const part = (model, name) => model.parts.find(p => p.name === name);

/** A point's [bone, weight] pairs by bone id: two bones with all but equal weights may come out in
 * either order on another Node version, which changes nothing. */
const byBone = pairs => pairs.filter(([, w]) => w > 0).map(pair => pair.slice()).sort((a, b) => a[0] - b[0] || a[1] - b[1]);

/** Every shown part's weights (at most four per point) as the stage, export and colours get them. */
export function weightsOf(model) {
  return Object.fromEntries(model.parts.filter(p => p.mesh.faces.length).map(p => {
    const skin = partWeights(model, evaluatePart(p), p);
    return [`${p.id}:${p.name}`, Array.from({length: skin.bones.length / 4}, (_, v) => byBone([0, 1, 2, 3].map(k => [skin.bones[v * 4 + k], skin.weights[v * 4 + k]])))];
  }));
}

/** A fixed pose: an arm, a leg, the spine and the head turned. */
export function fixedPose(model) {
  const turns = [['UpperArm.L', [0, 0, 1], .6], ['LowerArm.L', [1, 0, 0], .8], ['Thigh.R', [1, 0, 0], -.5], ['Spine', [0, 1, 0], .3], ['Head', [1, 0, 0], .25]];
  const pose = new Map(turns.filter(([n]) => bone(model, n)).map(([n, axis, angle]) => [bone(model, n), axisAngle(axis, angle)]));
  if (!pose.size && model.bones.length) pose.set(model.bones.at(-1).id, axisAngle([1, 0, 0], .5));
  return pose;
}

/** The stage figure's points in that pose ([x, y] per vertex, figure space), as the engine skins them. */
export const stagedOf = async model => { const stage = stageOf(model); return [...(await evaluateOnStage(stage, fixedPose(stage.model))).positions]; };

/** Every part's points moved by a fixed pose (the modeler's Pose preview). */
export function posedOf(model) {
  const frames = poseFrames(model, fixedPose(model));
  return Object.fromEntries(model.parts.filter(p => p.mesh.faces.length).map(p => {
    const mesh = evaluatePart(p);
    return [`${p.id}:${p.name}`, posedMesh(mesh, partWeights(model, mesh, p), frames, skinningMethod(model)).verts.map(q => q.slice())];
  }));
}

/** Every part's stored (painted or imported) weights, as saved. */
export const storedOf = model => Object.fromEntries(model.parts.map(p => [`${p.id}:${p.name}`, Object.fromEntries(Object.entries(p.mesh.vdata?.skin ?? {}).map(([v, pairs]) => [v, byBone(pairs)]))]));

/** A fixed series of brush changes: each mode, on a smoothed part, a Mirror part and beside a merged bone. */
export function paintSeries(model) {
  const jobs = [['Torso', 'Shoulder.L'], ['Thigh', 'Thigh.L'], ['Arm', 'UpperArm.L'], ['Hips', 'Hips']];
  const modes = [['add', .35], ['remove', .5], ['smooth', .6], ['set', .7, .4], ['add', .9], ['remove', .25]];
  for (const [p, b] of jobs) {
    const q = part(model, p), id = bone(model, b); if (!q || !id) continue;
    const stroke = startStroke(model, q, id);
    for (let v = 0, k = 0; v < q.mesh.verts.length; v += 3, k++) { const [mode, amount, value] = modes[k % modes.length]; paintPoint(stroke, v, mode, amount, {value}); }
  }
}

/** A model made from a glTF file the way the modeler's File → Import does it. */
export function modelFromGltf(source) {
  const result = importGltf(source), model = emptyModel(), ids = new Map();
  for (const b of result.bones) { const made = addBone(model, {name: b.name, head: b.head, tail: b.tail, parent: b.parent === null ? 0 : ids.get(b.parent) ?? 0}); ids.set(b.key, made.id); }
  for (const p of result.parts) {
    const skin = p.mesh.vdata?.skin;
    if (skin) for (const [i, pairs] of Object.entries(skin)) skin[i] = pairs.map(([key, w]) => [ids.get(key), w]).filter(([id]) => id !== undefined);
    addPart(model, {name: p.name, mesh: p.mesh, mirror: Boolean(p.mirror)});
  }
  return readModel(model);
}

const example = async name => readModel((await import(`../../src/modeler/examples/${name}.mjs`)).default);
const roundTrip = model => readModel(JSON.parse(JSON.stringify(model)));

/** Every golden result, in full. */
export async function goldenResults() {
  const out = {};
  for (const name of ['juniper', 'kettle']) {
    const model = await example(name);
    out[`${name}.weights`] = weightsOf(model);
    out[`${name}.posed`] = posedOf(model);
    // Where the stage draws each point: only with the engine built (`npm run engine:build`).
    if (engineBuilt) out[`${name}.stage`] = await stagedOf(model);
    out[`${name}.gltf`] = storedOf(modelFromGltf(exportGlb(model)));
  }
  const painted = await example('juniper');
  paintSeries(painted);
  out['painted.stored'] = storedOf(painted);
  out['painted.weights'] = weightsOf(painted);
  out['painted.posed'] = posedOf(painted);
  out['painted.saved'] = weightsOf(roundTrip(painted));
  out['painted.gltf'] = storedOf(modelFromGltf(exportGlb(painted)));
  const merged = await example('juniper');
  mergeBone(merged, bone(merged, 'Chest'));
  paintSeries(merged);
  out['merged.stored'] = storedOf(merged);
  out['merged.weights'] = weightsOf(merged);
  const skeleton = await example('juniper');
  paintSeries(skeleton);
  const file = skeletonFile(skeleton);
  file.bones = file.bones.filter(b => b.name !== 'Shoulder.L').map(b => (b.name === 'Thigh.L' ? {...b, name: 'Leg.L'} : b));
  applySkeleton(skeleton, readSkeletonFile(file));
  out['skeleton.stored'] = storedOf(skeleton);
  out['skeleton.weights'] = weightsOf(skeleton);
  return out;
}

/** Every number in a result, in a fixed order (keys as stored, arrays in order). */
const numbers = (value, out = []) => {
  if (typeof value === 'number') out.push(value);
  else if (Array.isArray(value)) for (const x of value) numbers(x, out);
  else if (value && typeof value === 'object') for (const k of Object.keys(value)) numbers(value[k], out);
  return out;
};

/** A result's sums: how many numbers, their total, their total weighted by position (so a value
 * moving to another point or bone shows), and their sizes (for the tolerance). */
export function summaryOf(value) {
  const xs = numbers(value);
  let sum = 0, placed = 0, size = 0;
  xs.forEach((x, i) => { sum += x; placed += x * ((i % 997) + 1); size += Math.abs(x); });
  return {n: xs.length, sum, placed, size};
}

/** Whether two summaries match: the same count, and the sums within `tolerance` (the
 * position-weighted one within 1000 times that). Node versions differ by far less (about 0.0000002
 * over every posed point of an example); one weight or coordinate off by more than `tolerance`
 * shows. Stage positions are single precision, so they get toleranceOf's larger one. */
export function sameSummary(a, b, tolerance = 1e-6) {
  if (!a || !b || a.n !== b.n) return false;
  return Math.abs(a.sum - b.sum) <= tolerance && Math.abs(a.size - b.size) <= tolerance && Math.abs(a.placed - b.placed) <= tolerance * 1e3;
}

/** The tolerance for one result: 0.01 stage pixel (0.0001 model units) for stage positions, which
 * are single precision and may differ in their last digit between Node versions; else 0.000001. */
export const toleranceOf = key => (key.endsWith('.stage') ? 1e-2 : 1e-6);

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const results = await goldenResults();
  // Without the engine built, writing keeps the recorded `.stage` results, which it alone computes.
  const recorded = JSON.parse(readFileSync(FIXTURE, 'utf8')), summaries = Object.fromEntries(Object.entries(results).map(([k, v]) => [k, summaryOf(v)]));
  const written = Object.fromEntries(Object.keys(recorded).filter(k => k.endsWith('.stage') || k in summaries).map(k => [k, summaries[k] ?? recorded[k]]));
  if (process.argv[2] === 'write') writeFileSync(FIXTURE, JSON.stringify({...written, ...summaries}, null, 2) + '\n');
  else if (process.argv[2] === 'dump') writeFileSync(process.argv[3], JSON.stringify(results));
  else {
    const expected = JSON.parse(readFileSync(FIXTURE, 'utf8'));
    for (const [k, v] of Object.entries(results)) console.log(sameSummary(expected[k], summaryOf(v), toleranceOf(k)) ? 'same   ' : 'CHANGED', k);
  }
}
