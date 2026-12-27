/**
 * The feature workloads (docs/PERFORMANCE.md "Workloads"): the busy scene of `medium` with one of the app's heavier
 * features added, so every scenario can be run on it and its cost compared with plain `medium`. perf/workloads.mjs
 * builds the plain document and hands it here with the workload's spec; each feature changes it in place.
 *
 * Every feature is written as the app's JSON, not authored through the app: a `.json` file opens through the native
 * project path, which keeps every `_styk` field (docs/engine/document.md "No silent loss"), so effects, movieclips,
 * layers and cameras survive as written, and a recipe of app commands would only be a slower way to the same bytes.
 * Like the plain workloads, a feature is deterministic: the same spec gives the same bytes on every machine (what is
 * random comes from the seeded generator perf/workloads.mjs hands in as `next`).
 */
import {deflateSync, crc32} from 'node:zlib';
import {movieclipFigure} from '../src/movieclips.mjs';
import {emptyModel, addPart} from '../src/modeler/model.mjs';
import {baseCharacter, cylinder, plane, uvSphere} from '../src/modeler/primitives.mjs';
import {baseCharacterSkeleton} from '../src/modeler/armature.mjs';
import {addTexture} from '../src/modeler/uv.mjs';
import {modelToFigure} from '../src/modeler/export-figure.mjs';
import {createObject} from '../src/demo.mjs';

const fixed = value => Math.round(value * 1000) / 1000;
/** A stable id of the form the app writes for effects and clips (a version 4 UUID), numbered. */
const uuid = number => `00000000-0000-4000-8000-${number.toString(16).padStart(12, '0')}`;
const rgbInt = ([r, g, b]) => (r << 16) | (g << 8) | b;

// --- Pictures -------------------------------------------------------------------------------------------------------

/** An RGBA picture as PNG bytes: filter 0 on every row, one IDAT, no ancillary chunks. */
export function png(width, height, rgba) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]), length = Buffer.alloc(4), check = Buffer.alloc(4);
    length.writeUInt32BE(data.length); check.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, check]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6;
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4).copy(rows, y * (width * 4 + 1) + 1);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows, {level: 6})), chunk('IEND', Buffer.alloc(0))]);
}

/**
 * Picture `index` of `size`² pixels: a round shape in the colour `rgb`, shaded from its middle, with bands and a little
 * grain so that it neither compresses to nothing nor to noise (a drawn sprite), transparent outside the shape.
 */
function picture(size, rgb, index, next) {
  const pixels = new Uint8Array(size * size * 4), centre = size / 2, radius = size * .46, bands = 3 + index % 5;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x - centre, dy = y - centre, distance = Math.hypot(dx, dy) / radius;
      if (distance > 1) continue;
      const shade = 1.15 - distance * .55, band = Math.sin((Math.atan2(dy, dx) + distance * 2) * bands) > .6 ? .75 : 1, grain = (next() - .5) * 10;
      const at = (y * size + x) * 4;
      for (let channel = 0; channel < 3; channel++) pixels[at + channel] = Math.max(0, Math.min(255, Math.round(rgb[channel] * shade * band + 40 * (1 - distance) + grain)));
      // The edge fades over the last few pixels, so the shape is drawn smooth at any scale.
      pixels[at + 3] = Math.round(255 * Math.min(1, (1 - distance) * radius / 3));
    }
  }
  return png(size, size, pixels);
}

/**
 * `sprites`: the last two segments of every limb are pictures (the head included), each figure type with its own set
 * of `pictures / types` pictures of `pictureSize`² pixels. A picture is drawn 3.3 times its segment's length, centred
 * on it, as a sprite drawn over a rig is.
 */
function sprites(document, spec, next) {
  const types = document.figure_types, perType = Math.ceil(spec.pictures / types.length), size = spec.pictureSize;
  types.forEach((type, typeIndex) => {
    const colour = type.segments[0].color_rgb;
    type.image_assets = Array.from({length: perType}, (_, index) => ({
      kind: 'image', asset_index: index, table_index: index, mime_type: 'image/png', width: size, height: size,
      data_url: `data:image/png;base64,${picture(size, colour.map((value, channel) => (value + (index * 47 + channel * 31) % 120) % 256), typeIndex * perType + index, next).toString('base64')}`,
      anchor_start: {x: size * .35, y: size / 2}, anchor_end: {x: size * .65, y: size / 2}, anchor_length: size * .3, anchor_angle_rad: 0,
    }));
    let slot = 0;
    for (const segment of type.segments) {
      const inChain = (segment.segment_id - 1) % spec.chain;
      if (inChain < spec.chain - 2) continue;
      const asset = slot++ % perType;
      Object.assign(segment, {primitive_code: 2, aux_code: 0, flags: 2, segment_type: 'image', segment_kind: 'image', extra_u16: asset, extra_u8_a: 0, extra_u8_b: 0, extra: [asset, 0, 0]});
    }
  });
}

// --- Effects --------------------------------------------------------------------------------------------------------

/** The effects the `effects` workload puts on figures, by figure: [type, its parameters]. Glow and blur are the heavy ones. */
const EFFECTS = [
  ['glow', colour => ({color: rgbInt(colour), radius: 14, intensity: 1.1, mode: 0, spread: 0, falloff: 1, coreColor: 0xffffff, coreMix: .2, blend: 0})],
  ['shadow', () => ({color: 0, radius: 8, offsetX: 8, offsetY: 8, opacity: .5, spread: 0, mode: 0})],
  ['outline', () => ({color: 0x111111, width: 3, opacity: 1, mode: 0, rounded: 1, only: 0})],
  ['tint', colour => ({color: rgbInt(colour.map(value => 255 - value)), mix: .4})],
  ['blur', () => ({mode: 0, radius: 4, angle: 0, centerX: .5, centerY: .5})],
];

/**
 * `effects`: every figure has one effect for the whole animation, as an effect clip (`_styk.vfxClips`, the form the
 * Effects panel writes): glow, shadow, outline, tint and blur in turn, so each is on a fifth of the figures.
 */
function effects(document) {
  const colours = new Map(document.figure_types.map(type => [type.figure_type_id, type.segments[0].color_rgb]));
  const clips = document.keyframes[0].objects.map((object, index) => {
    const [type, params] = EFFECTS[index % EFFECTS.length];
    return {id: uuid(2 * index + 1), name: '', target: {kind: 'figure', uid: object.unique_id}, start: 0, duration: null, offset: 0, enabled: true, strength: 1, fadeIn: 0, fadeOut: 0, includeAttached: false,
      effects: [{version: 2, id: uuid(2 * index + 2), type, enabled: true, params: {effectStrength: 1, ...params(colours.get(object.figure_type_id))}}], keys: {}};
  });
  document._styk.vfxClips = {version: 1, clips};
}

/**
 * The stacks the `effects-heavy` workload puts on figures, by figure: each a list of [type, its parameters], the
 * strength in the parameters. Large radii, a centred outline, glow on both sides, a bloom, three-effect stacks and
 * effects at half strength: what a project that leans on effects draws, where `effects` is mild.
 */
const HEAVY = [
  [['glow', colour => ({color: rgbInt(colour), radius: 48, intensity: 1.2, mode: 0, spread: 6, falloff: 1, coreColor: 0xffffff, coreMix: .2, blend: 0})]],
  [['blur', () => ({mode: 0, radius: 30, angle: 0, centerX: .5, centerY: .5})]],
  [['shadow', () => ({color: 0, radius: 40, offsetX: 14, offsetY: 14, opacity: .6, spread: 0, mode: 0})]],
  [['outline', () => ({color: 0x111111, width: 12, opacity: 1, mode: 2, rounded: 1, only: 0})]],
  [['glow', colour => ({color: rgbInt(colour), radius: 20, intensity: 1, mode: 2, spread: 0, falloff: 1, coreColor: 0xffffff, coreMix: 0, blend: 1})]],
  [['bloom', () => ({threshold: .35, softness: .2, radius: 32, intensity: 1, color: 0xffffff})]],
  [['shadow', () => ({color: 0x202040, radius: 16, offsetX: 6, offsetY: 10, opacity: .5, spread: 2, mode: 0})],
    ['outline', () => ({color: 0xffffff, width: 4, opacity: 1, mode: 0, rounded: 1, only: 0})],
    ['glow', colour => ({effectStrength: .5, color: rgbInt(colour), radius: 24, intensity: 1, mode: 0, spread: 0, falloff: 1.5, coreColor: 0xffffff, coreMix: 0, blend: 0})]],
  [['tint', colour => ({effectStrength: .5, color: rgbInt(colour.map(value => 255 - value)), mix: .6})],
    ['blur', () => ({effectStrength: .5, mode: 0, radius: 8, angle: 0, centerX: .5, centerY: .5})],
    ['glow', colour => ({color: rgbInt(colour), radius: 32, intensity: .9, mode: 0, spread: 4, falloff: 1, coreColor: 0xffffff, coreMix: 0, blend: 2})]],
];

/**
 * `effects-heavy`: every figure has a stack from HEAVY for the whole animation, as an effect clip, and the scene has a
 * clip of its own: a colour grade, a vignette and noise whose evolution is keyed from the first frame to the last, so
 * the grain changes on every frame. Built with the effect versions every release reads (no parameter added since).
 */
function effectsHeavy(document) {
  const colours = new Map(document.figure_types.map(type => [type.figure_type_id, type.segments[0].color_rgb]));
  let id = 1;
  const effect = ([type, params], colour) => {
    const values = params(colour);
    return {version: 2, id: uuid(id++), type, enabled: true, params: {effectStrength: 1, ...values}};
  };
  const clip = (target, effects, keys = {}) => ({id: uuid(id++), name: '', target, start: 0, duration: null, offset: 0, enabled: true, strength: 1, fadeIn: 0, fadeOut: 0, includeAttached: false, effects, keys});
  const clips = document.keyframes[0].objects.map((object, index) => {
    const colour = colours.get(object.figure_type_id);
    return clip({kind: 'figure', uid: object.unique_id}, HEAVY[index % HEAVY.length].map(entry => effect(entry, colour)));
  });
  const scene = [
    effect(['grade', () => ({exposure: .1, contrast: 1.1, saturation: 1.2, temperature: .1, tint: 0, shadows: 0, highlights: 0, gamma: 1})]),
    effect(['vignette', () => ({amount: .5, softness: .6, color: 0, centerX: .5, centerY: .5, roundness: 1, aspect: 1, radius: 1})]),
    effect(['noise', () => ({amount: .08, size: 1, colored: 0, pattern: 0, contrast: 1, softness: 0, seed: 7, phase: 0})]),
  ];
  const last = document.keyframes.reduce((ticks, frame) => ticks + frame.duration_raw, 0);
  const noise = scene[2];
  clips.push(clip({kind: 'scene'}, scene, {[`vfx1:noise:${noise.id}:phase`]: [{tick: 0, value: 0}, {tick: last, value: last}]}));
  document._styk.vfxClips = {version: 1, clips};
}

// --- Generated effects ----------------------------------------------------------------------------------------------

/**
 * `particles`: generated effects of every type running over the busy scene, as effect clips: an aura on six figures for
 * the whole animation, two energy beams, two smoke columns, an explosion on another figure every second (24 ticks), and a
 * scene particle emitter of about 2,000 live particles (50 a frame for 40 frames). Parameters not written take their
 * defaults when the document opens; those written exist under the same names in every version of the app.
 */
function particles(document, spec) {
  const objects = document.keyframes[0].objects, ticks = (spec.keyframes - 1) * spec.hold + 1;
  const clip = (number, target, start, duration, type, params) => ({id: uuid(2 * number + 1), name: '', target, start, duration, offset: 0, enabled: true, strength: 1, fadeIn: 0, fadeOut: 0, includeAttached: false,
    effects: [{version: 2, id: uuid(2 * number + 2), type, enabled: true, params: {effectStrength: 1, seed: 1 + number * 7919 % 65535, ...params}}], keys: {}});
  const figure = slot => ({kind: 'figure', uid: objects[slot % objects.length].unique_id});
  const clips = [];
  // Auras on six figures spread over the grid, styles in turn.
  for (let index = 0; index < 6; index++) clips.push(clip(clips.length, figure(index * 13 + 2), 0, null, 'aura', {style: index % 4, color: [0xffc93c, 0x6fd8ff, 0x8a4dff, 0xffe7a0][index % 4]}));
  // Two beams firing across the stage, from two figures, for most of the animation.
  clips.push(clip(clips.length, figure(20), 4, ticks - 8, 'beam', {style: 0, color: 0x4fd2ff, aimX: .85, aimY: .3}));
  clips.push(clip(clips.length, figure(45), 10, ticks - 16, 'beam', {style: 0, color: 0xff3148, aimX: .15, aimY: .7}));
  // Two smoke columns.
  clips.push(clip(clips.length, figure(33), 0, null, 'smoke', {style: 0, amount: 3}));
  clips.push(clip(clips.length, figure(58), 0, null, 'smoke', {style: 0, amount: 2, wind: 1}));
  // An explosion every second, on figures across the scene.
  for (let start = 0, index = 0; start < ticks; start += 24, index++) clips.push(clip(clips.length, figure(index * 11 + 7), start, 20, 'explosion', {style: 0}));
  // A scene emitter of about 2,000 live particles.
  clips.push(clip(clips.length, {kind: 'scene'}, 0, null, 'particles', {emission: 0, rate: 50, life: 40, variation: 0, look: 1, color: 0xffe08a, size: 3, speed: 4, direction: 90, spread: 30, x: .5, y: .1, shape: 3, radius: 1600}));
  document._styk.vfxClips = {version: 1, clips};
}

// --- Movieclips -----------------------------------------------------------------------------------------------------

/** A figure type that is a movieclip of `clip`, turning about the clip's middle. */
const clipType = (id, name, clip, duration) => movieclipFigure(id, name, clip, {duration, pivot: {x: clip.canvas_width / 2, y: clip.canvas_height / 2}});
/** An instance of a movieclip type on a keyframe: it plays the clip on a loop from `offset` ticks in. */
const instance = (slot, uid, type, x, y, offset) => ({object_slot: slot, unique_id: uid, figure_type_id: type, root_x: fixed(x), root_y: fixed(y), scale: 1, color_override_raw: 0, field28: 0,
  angles: [0], len_flag: 0, lengths: [], bend_flag: 0, bends: [], join: null, _stykMovieclip: {start: 0, end: null, offset, speed: 1, mode: 'loop'}});

/**
 * `movieclips`: the same 80 figures, but inside movieclips two deep. The inner clip animates `figures / 16` figures;
 * the outer clip animates as many again beside one instance of the inner clip; the stage holds 8 instances of the
 * outer clip, each started at its own tick and drifting a little. `build` is perf/workloads.mjs `document`.
 */
function movieclips(document, spec, next, build) {
  const [width, height] = spec.canvas, columns = 4, rows = 2, cellWidth = width / columns, cellHeight = height / rows, each = spec.figures / (columns * rows) / 2;
  const clipSpec = (seed, canvas) => ({...spec, feature: undefined, figures: each, keyframes: 5, hold: 8, canvas, seed});
  const inner = build(clipSpec(11, [cellWidth / 2, cellHeight]));
  const outer = build(clipSpec(12, [cellWidth / 2, cellHeight]));
  const ticks = clip => clip.keyframes.reduce((total, frame) => total + frame.duration_raw, 0);
  // The outer clip shows its own figures on its left half and the inner clip on its right half.
  const innerType = Math.max(...outer.figure_types.map(type => type.figure_type_id)) + 1;
  outer.figure_types.push(clipType(innerType, 'Inner clip', inner, ticks(inner)));
  outer.canvas_width = cellWidth;
  for (const frame of outer.keyframes) {
    const uid = Math.max(...frame.objects.map(object => object.unique_id)) + 1;
    frame.objects.push(instance(frame.objects.length, uid, innerType, cellWidth * .75, cellHeight / 2, 0));
    frame.object_draw_order = frame.objects.map((_, slot) => slot);
    frame.object_draw_order_unique_ids = frame.objects.map(object => object.unique_id);
  }
  const outerTicks = ticks(outer), places = Array.from({length: columns * rows}, () => ({offset: Math.floor(next() * outerTicks), driftX: (next() - .5) * cellWidth * .1, driftY: (next() - .5) * cellHeight * .1, phase: next() * 2 * Math.PI}));
  document.figure_types = [clipType(1, 'Outer clip', outer, outerTicks)];
  document.keyframes.forEach((frame, index) => {
    const time = index / Math.max(1, document.keyframes.length - 1) * 2 * Math.PI;
    frame.objects = places.map((place, slot) => instance(slot, slot + 1, 1, (slot % columns + .5) * cellWidth + Math.sin(time + place.phase) * place.driftX, (Math.floor(slot / columns) + .5) * cellHeight + Math.cos(time + place.phase) * place.driftY, place.offset));
    frame.object_draw_order = frame.objects.map((_, slot) => slot);
    frame.object_draw_order_unique_ids = frame.objects.map(object => object.unique_id);
  });
}

// --- Camera ---------------------------------------------------------------------------------------------------------

/**
 * `camera`: the scene is generated on the workload's `canvas` and the document's canvas is the smaller `shot`, centred in
 * it, so most of the scene is outside the canvas; the camera travels round the scene on every keyframe, showing 0.7 to
 * 1.4 times the canvas and turning a little. Between two keyframes with a camera the app tweens it, so the shot moves
 * on every frame.
 */
function camera(document, spec) {
  const [width, height] = spec.shot, shiftX = (spec.canvas[0] - width) / 2, shiftY = (spec.canvas[1] - height) / 2;
  document.keyframes.forEach((frame, index) => {
    for (const object of frame.objects) { object.root_x = fixed(object.root_x - shiftX); object.root_y = fixed(object.root_y - shiftY); }
    const time = index / Math.max(1, document.keyframes.length - 1) * 2 * Math.PI;
    frame.camera = {is_default: false, x: fixed(Math.cos(time) * shiftX * .8), y: fixed(Math.sin(time) * shiftY * .8), scale: fixed(1.05 + Math.sin(time * 2) * .35), angle_rad: fixed(Math.sin(time) * .08)};
  });
  document.canvas_width = width;
  document.canvas_height = height;
}

// --- Text and shapes ------------------------------------------------------------------------------------------------

/**
 * Glyphs of a seven-segment display, enough for figure labels: the segments of each character (a top, b top right,
 * c bottom right, d bottom, e bottom left, f top left, g middle), drawn as bars in a 6 × 10 cell above the baseline.
 */
const SEVEN = {A: 'abcefg', E: 'adefg', L: 'def', P: 'abefg', R: 'eg', Y: 'bcdfg', 0: 'abcdef', 1: 'bc', 2: 'abdeg', 3: 'abcdg', 4: 'bcfg', 5: 'acdfg', 6: 'acdefg', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg'};
const BARS = {a: [1, -10, 4, 1.2], b: [4, -10, 1.2, 5], c: [4, -5, 1.2, 5], d: [1, -1.2, 4, 1.2], e: [0, -5, 1.2, 5], f: [0, -10, 1.2, 5], g: [1, -5.6, 4, 1.2]};
const GLYPH_ADVANCE = 7;
function glyph(character) {
  const path = [...SEVEN[character]].map(bar => { const [x, y, w, h] = BARS[bar]; return `M${x} ${y} L${fixed(x + w)} ${y} L${fixed(x + w)} ${fixed(y + h)} L${x} ${fixed(y + h)} Z`; }).join(' ');
  return {svg_path: path, bounds: {left: 0, top: -10, right: 5.2, bottom: 0}};
}
/** A text asset of `text` (characters of SEVEN and spaces), one glyph per distinct character, placed left to right. */
function textAsset(text) {
  const characters = [...new Set(text.replace(/ /g, ''))], placements = [];
  [...text].forEach((character, index) => { if (character !== ' ') placements.push({character_index: index, glyph_index: characters.indexOf(character), visible: true, x: index * GLYPH_ADVANCE, y: 0}); });
  return {kind: 'text', asset_index: 0, table_index: 0, font_name: 'Seven segments', text, alignment: 0, bounds: {left: 0, bottom: 0, width: text.length * GLYPH_ADVANCE, height: 10},
    glyphs: characters.map(glyph), placements};
}

/**
 * `text`: every figure carries a label ("PLAYER 1" to "PLAYER 6", by figure type) in place of its head, as a text
 * segment as long as the label is wide, held level on every keyframe so it reads.
 */
function text(document, spec) {
  const head = spec.chain;
  for (const type of document.figure_types) {
    const asset = textAsset(`PLAYER ${type.figure_type_id}`);
    type.text_assets = [asset];
    Object.assign(type.segments[head - 1], {primitive_code: 5, aux_code: 0, flags: 5, segment_type: 'text', segment_kind: 'text', length: asset.bounds.width, thickness: 10, extra_u16: 0, extra_u8_a: 0, extra_u8_b: 0, extra: [0, 0, 0]});
  }
  for (const frame of document.keyframes) for (const object of frame.objects) object.angles[head - 1] = 0;
}

/**
 * `shapes`: every figure has filled polygons over its joints (a figure's `polyfills`): one per limb from the origin
 * along the limb and back, which curls and is concave, and one through the tips of the limbs; half transparent.
 */
function shapes(document, spec) {
  const limbs = Math.ceil(spec.segments / spec.chain);
  for (const type of document.figure_types) {
    const colour = type.segments[0].color_rgb.map(value => Math.round(value + (255 - value) * .45)), fills = [];
    for (let limb = 0; limb < limbs; limb++) {
      const ids = Array.from({length: Math.min(spec.chain, spec.segments - limb * spec.chain)}, (_, index) => limb * spec.chain + index + 1);
      fills.push({polyfill_id: limb + 1, segment_ids: [0, ...ids], color_rgb: colour, alpha_raw: 90, z_order: 0});
    }
    fills.push({polyfill_id: limbs + 1, segment_ids: Array.from({length: limbs}, (_, limb) => Math.min(spec.segments, (limb + 1) * spec.chain)), color_rgb: colour, alpha_raw: 140, z_order: 0});
    type.polyfills = fills;
  }
}

/**
 * The features by name: `apply(document, spec, next, build)` changes the plain document in place; `measure(spec)` is
 * what reports say the workload holds beyond figures and frames. `version` is part of a generated file's name: change
 * it when a feature's output changes, so no old file is taken for the new one.
 */
// --- 3D models -------------------------------------------------------------------------------------------------------

const MODEL_COLOURS = [[200, 140, 110], [60, 160, 90], [70, 90, 190], [210, 190, 80], [150, 70, 160], [40, 40, 50]];
/** A painted texture as PNG bytes: flat bands of three colours with dark marks across them and smoothed edges, as a
 * character's textures are painted (they compress to tens of kilobytes, not to megabytes like a photo). */
function paintedTexture(size, index) {
  const pixels = new Uint8Array(size * size * 4), [a, b, c] = [0, 2, 4].map(k => MODEL_COLOURS[(index + k) % MODEL_COLOURS.length]);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const band = Math.floor(((x + y * (.3 + index % 3 * .2)) / size) * 6) % 3, mark = Math.abs(Math.sin(x / size * (6 + index % 4)) * size * .4 + size * .5 - y) < size * .006;
    const rgb = mark ? [45, 7, 33] : band === 0 ? a : band === 1 ? b : c, at = (y * size + x) * 4;
    pixels[at] = rgb[0]; pixels[at + 1] = rgb[1]; pixels[at + 2] = rgb[2]; pixels[at + 3] = 255;
  }
  return png(size, size, pixels);
}
/**
 * `models`: `spec.models` characters made in 3D Nowdz and added to the animation as the app adds them (export-figure.mjs
 * `modelToFigure`, its source model kept in the figure for editing again): the Base character, each part showing one of
 * `spec.textures` textures of `spec.textureSize`² pixels (painted: flat colours and marks, as large as a painted texture's PNG),
 * standing in a row and swinging their arms from keyframe to keyframe. A user's character, such as one with a painted
 * face and two dozen 1K textures, is this; nobody's own model is in the repository.
 */
function models(document, spec) {
  const [width, height] = spec.canvas, first = Math.max(...document.figure_types.map(type => type.figure_type_id)) + 1;
  const figures = Array.from({length: spec.models}, (_, index) => {
    const model = emptyModel();
    model.name = `Model ${index + 1}`;
    for (const part of baseCharacter()) addPart(model, part);
    baseCharacterSkeleton(model);
    const textures = Array.from({length: spec.textures}, (_, t) => addTexture(model, {name: `Texture ${t + 1}`, width: spec.textureSize, height: spec.textureSize,
      src: `data:image/png;base64,${paintedTexture(spec.textureSize, t + index).toString('base64')}`}));
    model.parts.forEach((part, p) => {
      const texture = textures[p % textures.length];
      for (const face of part.mesh.faces) { face.t = texture.id; face.uv = face.v.map((_, k) => [fixed(.1 + .8 * (k % 2)), fixed(.1 + .8 * (k > 1 ? 1 : 0))]); }
    });
    return modelToFigure(model, {figureTypeId: first + index}).figure;
  });
  document.figure_types.push(...figures);
  const arms = figures.map(figure => figure.segments.map((segment, index) => (/^UpperArm\./.test(segment.name) ? index : -1)).filter(index => index >= 0));
  document.keyframes.forEach((frame, index) => {
    const time = index / Math.max(1, document.keyframes.length - 1) * 2 * Math.PI;
    figures.forEach((figure, m) => {
      const uid = Math.max(...frame.objects.map(object => object.unique_id)) + 1;
      const object = createObject(figure, uid, fixed((m + .5) * width / spec.models), fixed(height * .7));
      for (const at of arms[m]) object.angles[at] = fixed(object.angles[at] + Math.sin(time + m) * .6);
      object.object_slot = frame.objects.length;
      frame.objects.push(object);
    });
    frame.object_draw_order = frame.objects.map((_, slot) => slot);
    frame.object_draw_order_unique_ids = frame.objects.map(object => object.unique_id);
  });
}

// --- A 3D world ------------------------------------------------------------------------------------------------------

/** A flat grid `size` wide of `cells` × `cells` faces with low rises, z up as models are, as a floor's mesh. */
function terrain(size, cells, color) {
  const verts = [], faces = [], step = size / cells;
  for (let j = 0; j <= cells; j++) for (let i = 0; i <= cells; i++) {
    const x = i * step - size / 2, y = j * step - size / 2;
    verts.push([fixed(x), fixed(Math.sin(x * .31) * Math.cos(y * .23) * .8), fixed(y)]);
  }
  for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) {
    const a = j * (cells + 1) + i;
    faces.push({v: [a, a + cells + 1, a + cells + 2, a + 1], c: color});
  }
  return {...plane(1, color), verts, faces};
}

/**
 * `world`: a set the size of a landscape made in 3D Nowdz (a floor, rocks and trees, each with its ink outline, toon shaded:
 * `spec.rocks` and `spec.trees` of them, about 83,000 triangles), placed large and near on one layer with `spec.models`
 * characters whose heads cast shadows, and a camera that flies through it (Swing, Tilt, Dolly and a look point off the
 * stage keyed on every keyframe). What a 3D scene costs: every face of the world is placed, shaded and sorted anew on every
 * frame the camera moves. A user's canyon with a character is this.
 */
function world(document, spec, next) {
  const [width, height] = spec.canvas, first = Math.max(...document.figure_types.map(type => type.figure_type_id)) + 1;
  const outline = {on: true, thickness: .02, color: 9}, toon = {shadows: true};
  const set = emptyModel();
  set.name = 'World'; set.toon = toon;
  addPart(set, {name: 'Ground', mesh: terrain(60, spec.ground, 1)});
  const place = () => [fixed((next() - .5) * 56), 0, fixed((next() - .5) * 56)];
  for (let k = 0; k < spec.rocks; k++) addPart(set, {name: `Rock ${k + 1}`, mesh: uvSphere(.5, 24, 12, 2 + k % 3), position: place(), scale: [1 + next() * 3, .6 + next() * 3, 1 + next() * 3].map(fixed)});
  for (let k = 0; k < spec.trees; k++) {
    const [x, , z] = place();
    addPart(set, {name: `Trunk ${k + 1}`, mesh: cylinder(.15, 3, 12, 5, {rings: 4}), position: [x, 1.5, z]});
    addPart(set, {name: `Crown ${k + 1}`, mesh: uvSphere(1, 20, 10, 4), position: [x, 3.4, z]});
  }
  for (const part of set.parts) if (part.name !== 'Ground') part.outline = {...outline};
  const characters = Array.from({length: spec.models}, (_, index) => {
    const model = emptyModel();
    model.name = `Character ${index + 1}`; model.toon = toon;
    for (const part of baseCharacter()) addPart(model, part);
    baseCharacterSkeleton(model);
    for (const part of model.parts) { part.outline = {...outline}; if (/head|hair/i.test(part.name)) part.castShadows = true; }
    return model;
  });
  const figures = [set, ...characters].map((model, index) => modelToFigure(model, {figureTypeId: first + index}).figure);
  document.figure_types.push(...figures);
  const arms = figures.map(figure => figure.segments.map((segment, index) => (/^UpperArm\./.test(segment.name) ? index : -1)).filter(index => index >= 0));
  document.keyframes.forEach((frame, index) => {
    const turn = index / Math.max(1, document.keyframes.length - 1) * 2 * Math.PI;
    figures.forEach((figure, m) => {
      const uid = Math.max(...frame.objects.map(object => object.unique_id)) + 1;
      const object = createObject(figure, uid, fixed(m ? (m + .5) * width / (spec.models + 1) : width / 2), fixed(height * .8));
      if (!m) { object.scale = 8; object._stykDepth = -.5; }
      for (const at of arms[m]) object.angles[at] = fixed(object.angles[at] + Math.sin(turn + m) * .6);
      object.object_slot = frame.objects.length;
      frame.objects.push(object);
    });
    frame.object_draw_order = frame.objects.map((_, slot) => slot);
    frame.object_draw_order_unique_ids = frame.objects.map(object => object.unique_id);
    frame.camera = {is_default: false, x: fixed(Math.cos(turn) * 200), y: 0, scale: 1, angle_rad: 0, _stykSwing: fixed(Math.sin(turn) * 40), _stykTilt: 8, _stykDolly: fixed(200 + Math.cos(turn) * 300), _stykFocus: 150};
  });
  const uids = document.keyframes[0].objects.map(object => object.unique_id);
  document._styk.layers = {version: 1, nextId: 2, order: ['layer-1'], byId: {'layer-1': {name: 'Layer 1', visible: true, locked: false}},
    assignments: Object.fromEntries(uids.map(uid => [uid, 'layer-1'])), defaultLayerId: 'layer-1', activeId: 'layer-1', fixed: {scene: {visible: true, locked: false}, camera: {visible: true, locked: false}}};
}

export const FEATURES = Object.freeze({
  sprites: {version: 1, apply: sprites,
    measure: spec => ({pictures: spec.pictures, picturePixels: spec.pictures * spec.pictureSize ** 2, picturesPerFrame: spec.figures * 2 * Math.ceil(spec.segments / spec.chain)})},
  effects: {version: 1, apply: effects, measure: spec => ({effects: spec.figures, effectTypes: EFFECTS.map(([type]) => type)})},
  'effects-heavy': {version: 1, apply: effectsHeavy, measure: spec => ({
    effects: Array.from({length: spec.figures}, (_, index) => HEAVY[index % HEAVY.length].length).reduce((a, b) => a + b, 0), sceneEffects: 3,
    effectTypes: [...new Set(HEAVY.flat().map(([type]) => type))].sort()})},
  particles: {version: 1, apply: particles, measure: spec => ({auras: 6, beams: 2, smoke: 2, explosions: Math.ceil(((spec.keyframes - 1) * spec.hold + 1) / 24), sceneParticles: 2000})},
  movieclips: {version: 1, apply: movieclips, measure: () => ({clips: 2, clipInstances: 8, clipDepth: 2})},
  camera: {version: 1, apply: camera, measure: spec => ({scene: spec.canvas, canvas: spec.shot, cameraKeys: spec.keyframes})},
  text: {version: 1, apply: text, measure: spec => ({labels: spec.figures, glyphsPerFrame: spec.figures * 7})},
  shapes: {version: 1, apply: shapes, measure: spec => ({fillsPerFrame: spec.figures * (Math.ceil(spec.segments / spec.chain) + 1)})},
  models: {version: 1, apply: models, measure: spec => ({models: spec.models, textures: spec.models * spec.textures, texturePixels: spec.models * spec.textures * spec.textureSize ** 2})},
  world: {version: 1, apply: world, measure: spec => ({models: spec.models + 1, rocks: spec.rocks, trees: spec.trees, triangles: 147280})},
});

