/** Lip sync (StykNowdz, docs/FACE-RIG.md "Lip sync"): a voice clip on the audio timeline can say who speaks it and which
 * mouth is heard when, and while it plays that figure's 2D face shows those mouths over its pose:
 *
 *   clip.lipSync = {uid, language, cues: [{at, sound}, {at, mouth}, ...]}
 *
 * `at` is in the recording's own seconds, so a clip moved, trimmed or split keeps its mouths in step. `sound` is a mouth
 * shape heard by Rhubarb Lip Sync (desktop/audio-service.cjs): A closed (m, b, p), B nearly closed, C open, D wide open,
 * E rounded, F puckered, G lip on teeth (f, v), H tongue up (l), X silence. `mouth` is a mouth picked by its name instead.
 * The engine draws it (styk-eval/src/lip_sync.rs, whose table and timing this mirrors) and stores it (`setLipSync`). */
import {audioFps, audioState} from './audio-model.mjs';
import {drawingsOf} from './face-rig.mjs';

/** The mouths each sound is shown with, best first. Rest is always there; a sound with none of its mouths painted leaves
 * the pose's own. */
export const SOUND_MOUTHS = Object.freeze({
  A: ['M', 'Rest'], B: ['E', 'Rest'], C: ['E', 'A', 'Open', 'O'], D: ['A', 'Open', 'E', 'O'], E: ['O', 'A', 'Open', 'U'],
  F: ['U', 'O', 'Rest'], G: ['F', 'E', 'M', 'Rest'], H: ['L', 'E', 'A', 'Open'], X: [],
});
/** The mouths that open: a face with one of these painted can speak. */
const OPEN_MOUTHS = ['A', 'E', 'O', 'U', 'Open'];

const mouthOf = face => face?.features.find(f => f.kind === 'mouth') ?? null;
const named = (states, name) => states.findIndex(state => String(state.name ?? '').toLowerCase() === name.toLowerCase());

/** The mouth state (its index) that shows a cue, or null for the pose's own. */
export function mouthState(states, cue) {
  if (!cue) return null;
  if (cue.mouth !== undefined) { const index = named(states, cue.mouth); return index < 0 ? null : index; }
  for (const name of SOUND_MOUTHS[cue.sound] ?? []) {
    const index = named(states, name);
    if (index >= 0 && (states[index].over || name === 'Rest')) return index;
    if (index < 0 && name === 'Rest') return 0;
  }
  return null;
}

/** Whether a face has an open mouth to speak with. */
export function canSpeak(face) {
  const mouth = mouthOf(face); if (!mouth) return false;
  return drawingsOf(face, mouth).states.some(state => state.over && OPEN_MOUTHS.some(name => name.toLowerCase() === String(state.name ?? '').toLowerCase()));
}

/** The index of the cue the frame from `tick` to the next shows, or -1 outside the clip: the one at its middle, but lips
 * that close or touch the teeth for less than a frame show on the frame they fall on. */
export function cueAt(clip, tick, fps) {
  const cues = clip.lipSync?.cues ?? [], local = (tick + .5) / fps - clip.start;
  if (!(local >= 0 && local < clip.duration)) return -1;
  const middle = local + (clip.offset ?? 0), from = middle - .5 / fps, to = middle + .5 / fps;
  let shown = -1;
  for (let i = 0; i < cues.length && cues[i].at < to; i++) {
    if (cues[i].at <= middle) shown = i;
    if (i + 1 >= cues.length || cues[i].sound !== 'A' && cues[i].sound !== 'G') continue;
    const centre = (cues[i].at + cues[i + 1].at) / 2;
    if (centre >= from && centre < to) return i;
  }
  return shown;
}

/** What a figure says at `tick`: {clip, index, cue}, or null when it says nothing there. */
export function spokenAt(report, uid, tick) {
  const fps = audioFps(report);
  for (const track of audioState(report).tracks) for (const clip of track.clips) {
    if (clip.lipSync?.uid !== uid) continue;
    const index = cueAt(clip, tick, fps); if (index >= 0) return {clip, index, cue: clip.lipSync.cues[index]};
  }
  return null;
}

/** The state a figure's mouth shows at `tick` for what it says there: {feature, state}, or null for the pose's own. */
export function spokenMouth(report, face, uid, tick) {
  const mouth = mouthOf(face), said = mouth && spokenAt(report, uid, tick); if (!said) return null;
  const state = mouthState(drawingsOf(face, mouth).states, said.cue);
  return state === null ? null : {feature: mouth.id, state};
}

/** The same lip sync with another mouth, by its name, in place of cue `index`. */
export const withMouth = (lipSync, index, mouth) => ({...lipSync, cues: lipSync.cues.map((cue, i) => i === index ? {at: cue.at, mouth} : cue)});

/** Rhubarb's cues ({start, value}) as a clip keeps them: in order, one per change. */
export function heardCues(mouthCues) {
  const cues = [];
  for (const {start, value} of mouthCues) {
    if (!Number.isFinite(start) || start < 0 || !Object.hasOwn(SOUND_MOUTHS, value) || start < (cues.at(-1)?.at ?? 0) || cues.at(-1)?.sound === value) continue;
    cues.push({at: start, sound: value});
  }
  return cues;
}
