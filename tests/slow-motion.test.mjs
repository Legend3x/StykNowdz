/** Slow motion: the map between the animation's ticks and the movie's frames, and what goes by it (the engine's copy: styk-eval slow.rs). */
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {slowMotion} from '../src/slow-motion.mjs';
import {playbackWindow} from '../src/playback-window.mjs';
import {heardClips} from '../src/audio-engine.mjs';
import {buildExportRequest, exportJob, exportSummary, validateExportRequest} from '../src/export-request.mjs';
import {validateCameraMotion} from '../src/camera-motion.mjs';

const clip = (start, duration, speed, ease = 0, more = {}) => ({id: `motion-${start}`, type: 'slowmo', start, duration, enabled: true, params: {speed, ease}, ...more});
const report = (...clips) => ({fps: 10, _styk: {cameraMotion: {version: 1, clips}}});

test('the map is the one the engine has', () => {
  for (const {clips, frames} of JSON.parse(readFileSync(new URL('./fixtures/slow-motion.json', import.meta.url), 'utf8'))) {
    const movie = slowMotion(report(...clips));
    for (const [tick, frame] of frames) {
      assert.ok(Math.abs(movie.frame(tick) - frame) < 1e-9);
      assert.ok(Math.abs(movie.tick(frame) - tick) < 1e-9, 'and back');
    }
  }
});

test('a slowed tick is shown in parts, each frame of the movie once, and the ticks after are whole again', () => {
  const movie = slowMotion(report(clip(2, 2, .25)));
  assert.deepEqual([...movie.samples(0, 6)], [0, 1, 2, 2.25, 2.5, 2.75, 3, 3.25, 3.5, 3.75, 4, 5]);
  assert.equal(movie.count(0, 6), 12);
  const walked = [0];
  while (movie.next(walked.at(-1)) < 6) walked.push(movie.next(walked.at(-1)));
  assert.deepEqual(walked, [...movie.samples(0, 6)], 'playback steps through what an export draws');
  // Eased, with a length that does not divide: every frame is a step on, and what follows lands on whole ticks.
  const eased = slowMotion(report(clip(3, 9, .3, .7))), samples = [...eased.samples(0, 20)];
  assert.ok(samples.every((tick, i) => !i || tick > samples[i - 1]));
  assert.deepEqual(samples.slice(-8), [12, 13, 14, 15, 16, 17, 18, 19]);
  assert.equal(samples.length, eased.count(0, 20));
});

test('without slow motion, or with it off, a frame is a tick', () => {
  for (const animation of [{}, report(), report(clip(2, 2, 1)), report(clip(2, 2, .25, 0, {enabled: false})), report({...clip(2, 2, .25), type: 'shake'})]) {
    const movie = slowMotion(animation);
    assert.equal(movie.slows, false);
    assert.equal(movie.count(3, 9), 6);
    assert.equal(movie.next(4), 5);
  }
});

test('playback prepares the parts of a slowed tick ahead, and round the loop', () => {
  const movie = slowMotion(report(clip(1, 1, .5))), range = {start: 0, end: 3};
  assert.deepEqual(playbackWindow(0, 10, range, {next: movie.next}), [0, 1, 1.5, 2]);
  assert.deepEqual(playbackWindow(1.5, 10, range, {next: movie.next, loop: true}), [1.5, 2, 0, 1]);
  assert.deepEqual(playbackWindow(1, 3, range, {next: movie.next}), [1, 1.5, 2]);
});

test('a sound starts when the playhead reaches it and keeps its own length', () => {
  const sound = (id, start) => ({id, assetId: 'a', start, duration: 1, offset: 0, gain: 1, fadeIn: 0, fadeOut: 0});
  const animation = report(clip(10, 10, .5));
  animation._styk.audio = {version: 1, assets: {a: {id: 'a', name: 'a', duration: 2}}, tracks: [{id: 't', name: 't', gain: 1, mute: false, solo: false, clips: [sound('before', .5), sound('inside', 1.5), sound('after', 2.5)]}]};
  assert.deepEqual(heardClips(animation).map(c => [c.start, c.duration]), [[.5, 1], [2, 1], [3.5, 1]]);
});

test('an export has the frames of the movie and the tick each shows', () => {
  const movie = slowMotion(report(clip(2, 2, .25))), context = {totalFrames: 6, fps: 10, canvasWidth: 64, canvasHeight: 64, movie, name: 'a', loop: true};
  const request = buildExportRequest({format: 'gif'}, context), job = exportJob(request, context);
  assert.equal(job.ticks, 12);
  assert.equal(job.animation.totalFrames, 12);
  assert.deepEqual([...job.samples], [...movie.samples(0, 6)]);
  const part = exportJob({...request, from: 5, to: 6}, context);
  assert.deepEqual([part.ticks, part.from, part.to, [...part.samples]], [2, 10, 12, [4, 5]]);
  assert.match(exportSummary(request, {fps: 10, movie}).time, /12/);
  assert.equal(validateExportRequest(request, {...context}).error, '');
  const plain = exportJob(request, {...context, movie: undefined});
  assert.deepEqual([plain.ticks, plain.samples], [6, undefined]);
});

test('a slow motion clip is validated', () => {
  const valid = c => validateCameraMotion({version: 1, clips: [c]});
  valid(clip(0, 10, .25, .5));
  for (const params of [{speed: 0, ease: 0}, {speed: 1.5, ease: 0}, {speed: .5}, {speed: .5, ease: 0, strength: 1}]) assert.throws(() => valid({...clip(0, 10, 1), params}));
});
