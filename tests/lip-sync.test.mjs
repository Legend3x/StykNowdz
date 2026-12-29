import test from 'node:test';
import assert from 'node:assert/strict';
import {SOUND_MOUTHS, canSpeak, cueAt, heardCues, mouthState, spokenAt, spokenMouth, withMouth, wordsOfName} from '../src/lip-sync.mjs';
import {cube} from '../src/modeler/primitives.mjs';
import {emptyModel, addPart, readModel} from '../src/modeler/model.mjs';
import {addTexture} from '../src/modeler/uv.mjs';
import {modelDocument} from '../src/modeler/export-figure.mjs';
import * as Mesh from '../src/modeler/mesh.mjs';
import {thumbnailVisualChange} from '../src/thumbnail-validity.mjs';
import {ownedEditorFor} from './support/owned-editor.mjs';
import {engineBuilt} from './support/engine-node.mjs';

const states = (...names) => names.map(name => name.startsWith('-') ? {name: name.slice(1)} : {name, over: 'data:,'});
const FULL = states('Rest', 'A', 'E', 'O', 'U', 'M', 'Smile', 'Frown');
const shown = (list, sound) => { const index = mouthState(list, {sound}); return index === null ? null : list[index].name; };

test('each sound shows its mouth, or the nearest one painted', () => {
  assert.deepEqual([...'ABCDEFGHX'].map(sound => shown(FULL, sound)), ['M', 'E', 'A', 'A', 'O', 'U', 'E', 'E', null]);
  // Two mouths still open and close: closed lips and hisses rest, vowels open.
  const two = states('-Rest', '-A', '-E', 'Open');
  assert.deepEqual([...'ABCDEFGHX'].map(sound => shown(two, sound)), ['Rest', 'Rest', 'Open', 'Open', 'Open', 'Rest', 'Rest', 'Open', null]);
  // Only Rest painted: nothing opens.
  const rest = states('Rest', '-A', '-E', '-O', '-U', '-M');
  assert.deepEqual([...'CDEH'].map(sound => shown(rest, sound)), [null, null, null, null]);
  assert.equal(shown(states('Rest', 'E', 'F', 'L'), 'G'), 'F', 'a mouth painted for f and v is used');
  assert.equal(mouthState(FULL, {mouth: 'smile'}), 6); assert.equal(mouthState(FULL, {mouth: 'Gone'}), null); assert.equal(mouthState(FULL, null), null);
  const face = list => ({features: [{id: 'mouth', kind: 'mouth', states: list}]});
  assert.equal(canSpeak(face(rest)), false); assert.equal(canSpeak(face(two)), true); assert.equal(canSpeak({features: []}), false);
  assert.equal(canSpeak(face(states('Rest', 'Smile'))), false, 'a smile says nothing');
});

const clip = (cues, more = {}) => ({id: 'c', start: 1, duration: 2, offset: .5, lipSync: {uid: 7, language: 'en', cues}, ...more});
const report = (...clips) => ({fps: 10, _styk: {audio: {assets: {}, tracks: [{mute: true, clips}]}}});

test('a frame shows the cue at its middle, in the recording’s own time', () => {
  const spoken = clip([{at: 0, sound: 'X'}, {at: .75, sound: 'D'}, {at: 1.5, mouth: 'Smile'}]);
  assert.deepEqual([9, 10, 13, 20, 29, 30].map(tick => cueAt(spoken, tick, 10)), [-1, 0, 1, 2, 2, -1]);
  // Moved half a second later, the mouths come half a second later; trimmed, the same sounds stay under the same frames.
  assert.equal(cueAt({...spoken, start: 1.5}, 18, 10), 1); assert.equal(cueAt({...spoken, start: 1.5}, 14, 10), -1);
  assert.equal(cueAt({...spoken, start: 1.2, offset: .7, duration: 1.8}, 13, 10), 1);
  assert.equal(cueAt({id: 'c', start: 0, duration: 1, offset: 0}, 1, 10), -1, 'a clip nobody speaks');
});

test('closed lips shorter than a frame are not lost', () => {
  const spoken = clip([{at: 0, sound: 'C'}, {at: .51, sound: 'A'}, {at: .54, sound: 'D'}, {at: .9, sound: 'C'}]);
  assert.deepEqual([10, 11].map(tick => cueAt(spoken, tick, 10)), [1, 2]);
  // At twelve frames a second every closed mouth of real speech lands on a frame.
  const cues = heardCues([[0, 'X'], [.1, 'C'], [.17, 'B'], [.23, 'C'], [.51, 'G'], [.58, 'A'], [.67, 'C'], [.74, 'B'], [.87, 'C'], [.94, 'B'], [1.01, 'A'], [1.09, 'B'], [1.35, 'C'], [1.56, 'B'], [1.77, 'X'], [2.19, 'X']].map(([start, value]) => ({start, value})).reduce((all, cue) => ({mouthCues: [...all.mouthCues, cue]}), {mouthCues: []}));
  const line = clip(cues, {start: 0, offset: 0, duration: 2.35}), said = Array.from({length: 28}, (_, tick) => cues[cueAt(line, tick, 12)].sound).join('');
  assert.equal(said.match(/A+/g).length, 2, said); assert.equal(said.match(/G+/g).length, 1, said);
});

test('who says what: a muted track moves lips too, and a pick changes one sound', () => {
  const spoken = clip([{at: 0, sound: 'X'}, {at: .75, sound: 'D'}, {at: 1.5, sound: 'A'}]), project = report({id: 'other', start: 0, duration: 9, offset: 0}, spoken);
  assert.equal(spokenAt(project, 7, 13).cue.sound, 'D'); assert.equal(spokenAt(project, 8, 13), null); assert.equal(spokenAt(project, 7, 2), null);
  const face = {features: [{id: 'eyeL', kind: 'eye', states: []}, {id: 'lips', kind: 'mouth', states: FULL}]};
  assert.deepEqual(spokenMouth(project, face, 7, 13), {feature: 'lips', state: 1}); assert.equal(spokenMouth(project, face, 7, 10), null, 'silence leaves the pose’s mouth');
  assert.deepEqual(withMouth(spoken.lipSync, 1, 'Smile').cues, [{at: 0, sound: 'X'}, {at: .75, mouth: 'Smile'}, {at: 1.5, sound: 'A'}]);
  assert.equal(spoken.lipSync.cues[1].sound, 'D', 'the original is untouched');
});

test('heard cues are kept in order, one per change', () => {
  assert.deepEqual(heardCues({mouthCues: [{start: 0, value: 'X'}, {start: .2, value: 'B'}, {start: .3, value: 'B'}, {start: .1, value: 'C'}, {start: .4, value: 'Q'}, {start: .5, value: 'toString'}, {start: .6, value: 'X'}, {start: .9, value: 'X'}]}),
    [{at: 0, sound: 'X'}, {at: .2, sound: 'B'}, {at: .6, sound: 'X'}]);
  assert.equal(Object.keys(SOUND_MOUTHS).join(''), 'ABCDEFGHX');
});

const heard = (text, more) => heardCues({mouthCues: text.split(' ').map(cue => ({start: Number(cue.slice(0, -1)), value: cue.at(-1)})), ...more}).map(cue => `${cue.at}${cue.sound}`).join(' ');

test('mouths are smoothed as an animator would: rounded early, breaths trailing off, gaps closed', () => {
  // "What is lumina?", as it was heard: a held E through the gap after "what", the l of "lu" and the last breath.
  assert.equal(heard('0X 0.13F 0.28C 0.35B 0.83H 1.11F 1.18A 1.31B 1.38C 1.51B 1.72X', {breaths: [[1.49, 1.72]], quiet: [[0, .13], [.48, .61], [1.69, 2.35]]}),
    '0X 0.13F 0.28C 0.35B 0.48X 0.61B 0.83F 1.18A 1.31B 1.38C 1.69X');
  assert.equal(heard('0X 0.1H 0.3C 0.5X'), '0X 0.1H 0.3C 0.5X', 'an l before an open vowel keeps its tongue');
  assert.equal(heard('0X 0.1B 0.7C 1X', {breaths: [[.1, .7]]}), '0X 0.1B 0.7C 1X', 'a sigh before the first word is still seen');
  assert.equal(heard('0X 0.1C 0.4G 0.7C 1X 1.5C 1.8X', {quiet: [[.45, .6], [1, 1.5]]}), '0X 0.1C 0.4G 0.7C 1X 1.5C 1.8X', 'an f is quiet, not silent');
});

test('a recording’s name says its words', () => {
  assert.equal(wordsOfName('Yusuke-Urameshi-2-2026-12-29-11-50-[soft]-[confuse]-what-is-lumina.mp3'), 'Yusuke Urameshi what is lumina');
  assert.equal(wordsOfName('03 (take 2) I’m_Kara.wav'), 'I’m Kara'); assert.equal(wordsOfName('123.wav'), ''); assert.equal(wordsOfName(undefined), '');
});

test('thumbnails are drawn again when the lips change, not when the volume does', () => {
  assert.equal(thumbnailVisualChange({kind: 'edit', audio: true}), false);
  assert.equal(thumbnailVisualChange({kind: 'edit', audio: true, lipSync: true}), true);
});

// On the stage, with the engine: the mouths show over the pose, and no key is made.
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=';
function speaking() {
  const model = emptyModel(), tex = addTexture(model, {name: 'Head', src: PNG, width: 1, height: 1}), mesh = Mesh.cloneMesh(cube(1));
  for (const f of mesh.faces) { f.uv = [[0, 0], [1, 0], [1, 1], [0, 1]]; f.t = tex.id; }
  addPart(model, {name: 'Head', mesh});
  model.face = {texture: tex.id, features: [{id: 'mouth', kind: 'mouth', name: 'Mouth', x: .5, y: .3, w: .3, h: .2, angle: 0, states: FULL.map(s => ({name: s.name, over: PNG}))}]};
  const editor = ownedEditorFor({demo: false, layerTimeline: true, propertyChannels: true});
  editor.importFigure(modelDocument(readModel(JSON.parse(JSON.stringify(model)))).document, {position: {x: 200, y: 200}});
  const uid = editor.selectedUid; editor.setFrameDuration(48); editor.select(uid);
  const bytes = Buffer.alloc(64, 1), asset = {id: 'sound-voice', name: 'Voice.wav', size: bytes.length, duration: 2, peaks: [.5], chunks: [{data_base64: bytes.toString('base64')}]};
  const id = editor.importAudio(asset, {start: 0});
  return {editor, uid, id};
}
const said = {language: 'en', cues: [{at: 0, sound: 'X'}, {at: .5, sound: 'D'}, {at: 1, sound: 'A'}, {at: 1.5, sound: 'F'}]};

test('a figure speaks a clip on the stage without a key, in one undo step', {skip: !engineBuilt}, () => {
  const {editor, uid, id} = speaking(), fps = 1000 / editor.report.frame_delay_ms || editor.report.fps;
  const mouth = seconds => { editor.seek(Math.floor(seconds * fps)); editor.select(uid); return FULL[editor.faceValues().mouth.s].name; };
  const keys = () => JSON.stringify(editor.report._styk.layerSheet.tracks);
  assert.deepEqual(editor.speakers, [{uid, name: editor.figure.name, ready: true}]);
  const before = keys(), changes = []; editor.addEventListener('change', event => changes.push(event.detail));
  assert.equal(editor.setLipSync(id, {uid, ...said}), true);
  assert.ok(changes.some(change => change.audio && change.lipSync), 'the frames are drawn again');
  assert.deepEqual([.2, .7, 1.2, 1.7].map(mouth), ['Rest', 'A', 'M', 'U']);
  assert.equal(keys(), before, 'no key is made'); assert.equal(editor.frame.objects[0]?._stykFace, undefined);
  // A pick at the playhead changes that sound alone.
  mouth(.7); assert.equal(editor.speaking, true);
  assert.equal(editor.setSpokenMouth(editor.face.features[0], 6), true);
  assert.deepEqual([.2, .6, .9, 1.2].map(mouth), ['Rest', 'Smile', 'Smile', 'M']);
  editor.undo(); assert.equal(mouth(.7), 'A');
  editor.setAudioClip(id, {start: .5}); assert.deepEqual([.7, 1.2].map(mouth), ['Rest', 'A'], 'the mouths move with the sound');
  editor.undo(); editor.undo(); assert.equal(mouth(.7), 'Rest', 'undone');
});
