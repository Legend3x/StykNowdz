/**
 * Slow motion (StykNowdz, docs/SLOW-MOTION.md): under a `slowmo` clip of the Motion row the playhead goes slowly. The document keeps its own
 * ticks; the movie shows them for longer. Playback, sound and exports go by this map between the two; the engine has the same one
 * (`styk_eval::slow`), and tests/fixtures/slow-motion.json holds both to it.
 */
const SLOWEST = .05, SPEED = .25, EASE = .5, LAST = 1e6;

/** How long tick `tick` is shown under `clip`, in frames. */
function lengthUnder(clip, tick) {
  const middle = tick + .5, age = middle - clip.start;
  if (age < 0 || age >= clip.duration || clip.mutedRanges?.some(r => middle >= r.start && middle < r.end)) return 1;
  const speed = Math.min(1, Math.max(SLOWEST, clip.params?.speed ?? SPEED)), ramp = Math.min(1, Math.max(0, clip.params?.ease ?? EASE)) * clip.duration / 2;
  const t = ramp > 0 ? Math.min(1, Math.min(age, clip.duration - age) / ramp) : 1;
  return 1 / (1 + (speed - 1) * t * t * (3 - 2 * t));
}

/** One frame of the movie a tick of the document: an animation without slow motion. */
const EVEN = Object.freeze({slows: false, frame: tick => tick, tick: frame => frame, first: start => start, next: tick => tick + 1, count: (start, end) => end - start,
  samples: (start, end) => Float64Array.from({length: Math.max(0, end - start)}, (_, i) => start + i)});

const maps = new WeakMap();
/**
 * The map of the document `report`, made once for each version of its clips:
 * `slows` whether anything is slowed, `frame(tick)` the frame of the movie tick `tick` is shown at, `tick(frame)` the other way, `first(start)` and
 * `count(start, end)` the first frame of the ticks from `start` up to `end` and how many they take, and `samples(start, end)` the tick each of
 * those shows, a fraction between two ticks that are slowed; `next(tick)` is the tick of the frame after the one that shows `tick`.
 */
export function slowMotion(report) {
  const clips = report?._styk?.cameraMotion?.clips;
  if (!clips?.length) return EVEN;
  let map = maps.get(clips);
  if (!map) maps.set(clips, map = mapOf(clips));
  return map;
}

function mapOf(clips) {
  const slows = clips.filter(clip => clip.type === 'slowmo' && clip.enabled), end = Math.min(LAST, Math.max(0, ...slows.map(clip => clip.start + clip.duration)));
  const wall = new Float64Array(end + 1);
  let slowed = false;
  for (let tick = 0; tick < end;) {
    const run = [];
    for (let i = tick; i < end; i++) { const length = slows.reduce((product, clip) => product * lengthUnder(clip, i), 1); if (!(length > 1)) break; run.push(length); }
    if (!run.length) { wall[tick + 1] = wall[tick] + 1; tick++; continue; }
    // Each run of slowed ticks takes a whole number of frames, so what comes after is shown on its own ticks again.
    slowed = true;
    const from = wall[tick], sum = run.reduce((a, b) => a + b, 0), whole = Math.round(sum);
    let passed = 0;
    run.forEach((length, i) => { passed += length; wall[tick + i + 1] = from + passed * whole / sum; });
    tick += run.length; wall[tick] = from + whole;
  }
  if (!slowed) return EVEN;
  const frame = tick => {
    if (!(tick > 0)) return tick;
    if (tick >= end) return wall[end] + tick - end;
    const i = Math.floor(tick);
    return wall[i] + (wall[i + 1] - wall[i]) * (tick - i);
  };
  const tickAt = at => {
    if (!(at > 0)) return at;
    if (at >= wall[end]) return end + at - wall[end];
    let low = 0, high = end;
    while (high - low > 1) { const middle = low + high >> 1; if (wall[middle] <= at) low = middle; else high = middle; }
    return low + (at - wall[low]) / (wall[low + 1] - wall[low]);
  };
  // A range that starts within a slowed tick is on the movie's own frames from its second one on.
  const first = start => Math.floor(frame(start) + 1e-6), count = (start, end) => end > start ? Math.max(1, Math.ceil(frame(end) - 1e-6) - first(start)) : 0;
  const shown = at => { const tick = tickAt(at), near = Math.round(tick); return Math.abs(tick - near) < 1e-9 ? near : tick; };
  return Object.freeze({slows: true, frame, tick: tickAt, first, next: tick => shown(first(tick) + 1), count,
    samples: (start, end) => Float64Array.from({length: count(start, end)}, (_, i) => i ? shown(first(start) + i) : start)});
}
