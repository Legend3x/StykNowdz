// Stick Nodes shapes made in Build (StykNowdz, docs/sticknodes-import.md), as the interface reads them from the engine:
// the Shape menu, each shape's own inspector options, the shape fields' values, and one undo step per change. What the
// engine stores and draws is stated in engine/crates/styk-edit/tests/authored_shapes.rs and in styk-eval's sticknodes.rs.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {ownedEditorFor} from './support/owned-editor.mjs';
import {engineBuilt} from './support/engine-node.mjs';
import {inspectorDescriptor} from '../src/inspector-view.mjs';
import {SHAPE_FIELDS, authoredShapeOf, frameShape, shapeFieldValue, sticknodesShape} from '../src/sticknodes/geometry.mjs';

const folder = new URL('../engine/tests/edit/', import.meta.url);
/** The builder-styles recording's project: part 1 a round line, part 4 a circle fill, both 6 wide. */
function blank(joint = 1) {
  const scenario = JSON.parse(readFileSync(new URL('builder-styles-sheet.scenario.json', folder), 'utf8'));
  const document = JSON.parse(readFileSync(new URL(scenario.document, folder), 'utf8'));
  const editor = ownedEditorFor({demo: false, ...scenario.editor}, document);
  editor.select(1, joint);
  return editor;
}
const part = (editor, joint = editor.selectedJoint) => editor.figure.segments[joint];
const view = editor => JSON.stringify(inspectorDescriptor({editor, builder: true, context: 'figure', tab: 'design'}));
const has = (text, ...ids) => ids.map(id => text.includes(`"${id}"`));

test('the Shape menu makes each Stick Nodes shape as one undo step, and leaving it draws the part normally', {skip: !engineBuilt}, () => {
  for (const kind of ['triangle', 'trapezoid', 'ellipse', 'polygon']) {
    const editor = blank(), before = JSON.stringify(editor.report);
    assert.equal(editor.convertSegment(kind), true, kind);
    assert.equal(authoredShapeOf(part(editor)), kind);
    assert.equal(part(editor).primitive_code, 3);
    assert.equal(editor.convertSegment(kind), false, `${kind} again changes nothing`);
    editor.undo();
    assert.equal(JSON.stringify(editor.report), before, `${kind} undoes in one step`);
    editor.redo(); editor.convertSegment('line');
    assert.equal(part(editor)._sticknodes, undefined); assert.equal(part(editor).primitive_code, 0);
  }
});

test('the inspector shows each shape\'s own options, and a trapezoid swaps Width for Start and End', {skip: !engineBuilt}, () => {
  const editor = blank();
  let text = view(editor);
  assert.ok(['triangle', 'trapezoid', 'ellipse', 'polygon'].every(kind => text.includes(`"${kind}"`)), 'the Shape menu lists them');
  assert.deepEqual(has(text, 'shape_curve', 'shape-circular', 'shape-lean', 'shape-half', 'polygon_sides'), [true, true, false, false, false], 'a round line can curve');
  editor.convertSegment('triangle'); text = view(editor);
  assert.deepEqual(has(text, 'shape-lean', 'shape-flip', 'shape_curve', 'shape-half'), [true, true, false, false]);
  editor.convertSegment('ellipse'); text = view(editor);
  assert.deepEqual(has(text, 'shape-half', 'shape-flip'), [true, false], 'Flip appears only for a half ellipse');
  editor.setShapeOptions({half: true}); assert.ok(has(view(editor), 'shape-flip')[0]);
  editor.convertSegment('polygon'); text = view(editor);
  assert.deepEqual(has(text, 'polygon_sides', 'shape-half', 'shape_curve'), [true, false, false]);
  editor.convertSegment('trapezoid'); text = view(editor);
  assert.deepEqual(has(text, 'trapezoid_start', 'trapezoid_end', 'trapezoid-round-start', 'trapezoid-round-end', 'shape_curve'), [true, true, true, true, true]);
  assert.ok(!text.includes('"key":"thickness"'), 'the single Width field is hidden');
  editor.convertSegment('circleFill'); text = view(editor);
  assert.deepEqual(has(text, 'shape_curve', 'shape-lean', 'polygon_sides', 'trapezoid_start'), [false, false, false, false]);
});

test('the shape fields read the part and the frame and set them through setShapeOptions in one step each', {skip: !engineBuilt}, () => {
  const editor = blank(4);
  const field = key => shapeFieldValue(part(editor), key, editor.object);
  assert.deepEqual(Object.keys(SHAPE_FIELDS).map(key => shapeFieldValue(part(editor), key)), [undefined, undefined, undefined, undefined], 'a circle fill has none');
  editor.convertSegment('trapezoid');
  assert.deepEqual(['trapezoid_start', 'trapezoid_end', 'shape_curve'].map(field), [6, 3, 0]);
  assert.equal(editor.setShapeOptions({[SHAPE_FIELDS.trapezoid_end]: 1}), true);
  assert.equal(editor.undoLabel, 'Trapezoid end thickness');
  assert.equal(editor.setShapeOptions({[SHAPE_FIELDS.shape_curve]: 9}), true);
  assert.deepEqual(['trapezoid_start', 'trapezoid_end', 'shape_curve'].map(field), [6, 1, 9]);
  assert.equal(part(editor)._sticknodes.trapezoid_thickness_end, 3, 'the end width is the frame\'s own, not the part\'s');
  assert.equal(editor.setTrapezoidRounding({end: true}), true);
  assert.equal(editor.undoLabel, 'Round trapezoid ends');
  assert.equal(frameShape(part(editor), editor.object).trapezoid_is_rounded_end, true);
  editor.convertSegment('polygon');
  assert.equal(shapeFieldValue(part(editor), 'polygon_sides'), 5);
  editor.setShapeOptions({sides: 12});
  assert.equal(shapeFieldValue(part(editor), 'polygon_sides'), 12);
  assert.throws(() => editor.setShapeOptions({sides: 300}), error => error.messageKey === 'errors.nativePropertyEdit.enterAValueFromTo');
  assert.equal(shapeFieldValue(part(editor), 'polygon_sides'), 12, 'a refused value leaves the part alone');
});

test('a curved round line stays curved as a square line', {skip: !engineBuilt}, () => {
  const editor = blank(1);
  editor.setShapeOptions({curve: 12});
  assert.equal(shapeFieldValue(part(editor), 'shape_curve'), 12);
  editor.convertSegment('squareLine');
  assert.deepEqual(part(editor)._sticknodes, {kind: 'segment', sagitta: 12});
  assert.equal(shapeFieldValue(part(editor), 'shape_curve'), 12);
});

test('a frame\'s own trapezoid widths and rounded ends draw over the part\'s trapezoid, and an imported frame shape replaces it', () => {
  const trapezoid = {kind: 'trapezoid', trapezoid_top_thickness_ratio: -1, trapezoid_thickness_start: 6, trapezoid_thickness_end: 3, sagitta: 5, trapezoid_is_rounded_start: true};
  const seg = {segment_id: 7, primitive_code: 3, thickness: 6, _sticknodes: trapezoid};
  const own = {kind: 'trapezoid', styk_frame: true, trapezoid_top_thickness_ratio: -1, trapezoid_thickness_start: 20, trapezoid_thickness_end: 3, trapezoid_is_rounded_end: true};
  assert.deepEqual(frameShape(seg, {_sticknodesShapes: {7: own}}),
    {kind: 'trapezoid', trapezoid_top_thickness_ratio: -1, trapezoid_thickness_start: 20, trapezoid_thickness_end: 3, sagitta: 5, trapezoid_is_rounded_end: true});
  assert.equal(frameShape(seg, {}), trapezoid, 'a frame with nothing of its own draws the part');
  const imported = {kind: 'triangle'};
  assert.equal(frameShape(seg, {_sticknodesShapes: {7: imported}}), imported, 'an imported frame shape replaces the part\'s');
  const triangle = {...seg, _sticknodes: {kind: 'triangle'}};
  assert.deepEqual(sticknodesShape(triangle, {_sticknodesShapes: {7: own}}), {kind: 'triangle'}, 'widths kept by a frame are ignored once the part is no longer a trapezoid');
});
