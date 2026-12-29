const { messageError } = require('./localization.cjs');
/** Local, bounded audio decoding. Renderer receives tokens, never filesystem paths. */
const fs = require('node:fs/promises');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {spawn} = require('node:child_process');
const MAX_CHUNK = 256 * 1024, MAX_INPUT = 32 * 1024 * 1024, MAX_OUTPUT = 48000 * 2 * 2 * 3600 + 4096;
// Lip sync (StykNowdz): speech is heard at 16 kHz, one channel, at most ten minutes of it.
const SPEECH_RATE = 16000, MAX_SPEECH_SECONDS = 600, MAX_CUE_TEXT = 8 * 1024 * 1024, MAX_WORDS = 20000;
/** The words and the breaths of Rhubarb's log: `##utterance[0.10-1.74]: what is lumina [UM]`, `##phone[1.49-1.72]: Noise`. */
function heardLog(text) {
  const at = line => [Number(line[1]), Number(line[2])], words = [], breaths = [];
  for (const line of text.matchAll(/##utterance\[([\d.]+)-([\d.]+)\]: (.*)/g)) words.push([at(line)[0], line[3].replace(/\[[^\]]*\]|<[^>]*>|\(\d+\)/g, ' ').replace(/\s+/g, ' ').trim()]);
  for (const line of text.matchAll(/##phone\[([\d.]+)-([\d.]+)\]: Noise\b/g)) breaths.push(at(line));
  // Its threads write as they finish.
  return {words: words.sort((a, b) => a[0] - b[0]).map(([, said]) => said).filter(Boolean).join(' '), breaths: breaths.sort((a, b) => a[0] - b[0])};
}
/** The gaps of a tenth of a second or more in a 16-bit mono WAV file: under a twentieth of how loud its speech is. */
function quietGaps(wave) {
  const data = wave.indexOf('data', 12, 'latin1') + 8, step = SPEECH_RATE / 100, count = Math.floor((wave.length - data) / 2 / step), loud = new Float64Array(count), gaps = [];
  for (let i = 0; i < count; i++) { let peak = 0; for (let k = 0; k < step; k++) peak = Math.max(peak, Math.abs(wave.readInt16LE(data + (i * step + k) * 2))); loud[i] = peak; }
  const limit = (Float64Array.from(loud).sort()[Math.floor(count * .95)] ?? 0) / 20;
  for (let i = 0; i < count; i++) {
    if (loud[i] >= limit) continue;
    const from = i; while (i < count && loud[i] < limit) i++;
    if (i - from >= 10) gaps.push([from / 100, i / 100]);
  }
  return gaps;
}
class AudioService {
  constructor({encoderPath, lipSyncPath = null, tempRoot, timeoutMs = 120000}) {
    if (!path.isAbsolute(encoderPath) || !path.isAbsolute(tempRoot)) throw messageError(new Error(''), 'desktop.audioService.errors.nativeApprovedAudioPathsAreRequired', {});
    Object.assign(this, {encoderPath, lipSyncPath, tempRoot, timeoutMs}); this.jobs = new Map(); this.starting = new Set();
  }
  touch(job) { clearTimeout(job.timer); job.timer = setTimeout(() => void this.cancel(job.token), this.timeoutMs); job.timer.unref?.(); }
  async begin({size, speech = false} = {}) {
    if (!Number.isInteger(size) || size < 1 || size > MAX_INPUT) throw messageError(new Error(''), 'desktop.audioService.errors.audioRecordingsMustBeAtMost32MiB', {});
    // One at a time of each: a recording may be heard for its lip sync while the sound is decoded to play.
    const kind = speech ? 'speech' : 'sound';
    if (this.starting.has(kind) || [...this.jobs.values()].some(job => job.kind === kind)) throw messageError(new Error(''), 'desktop.audioService.errors.finishTheCurrentAudioImportFirst', {});
    this.starting.add(kind); let job;
    try {
      await fs.mkdir(this.tempRoot, {recursive: true});
      const directory = await fs.mkdtemp(path.join(this.tempRoot, 'stykanimate-audio-'));
      job = {token: randomUUID(), kind, directory, input: path.join(directory, 'input.media'), output: path.join(directory, 'decoded.wav'), cues: path.join(directory, 'cues.json'), words: path.join(directory, 'words.txt'), log: path.join(directory, 'heard.log'), size, written: 0, phase: 'writing'};
      job.handle = await fs.open(job.input, 'wx'); this.jobs.set(job.token, job); this.touch(job);
      return {token: job.token, maxChunkBytes: MAX_CHUNK};
    } catch (error) { if (job) await this.release(job); throw error; }
    finally { this.starting.delete(kind); }
  }
  async use(token, phase, action) {
    const job = this.jobs.get(token);
    if (!job || job.cancelled || job.phase !== phase) throw messageError(new Error(''), 'desktop.audioService.errors.thisAudioImportIsNoLongerActive', {});
    if (job.busy) throw messageError(new Error(''), 'desktop.audioService.errors.waitForThePreviousAudioChunk', {});
    job.busy = true; clearTimeout(job.timer); job.idle = new Promise(resolve => { job.resolveIdle = resolve; });
    let failure, result;
    try { result = await action(job); if (job.cancelled) throw messageError(new Error(''), 'desktop.audioService.errors.audioImportCancelled', {}); }
    catch (error) { failure = error; }
    finally { job.busy = false; job.resolveIdle(); if (this.jobs.has(token) && !job.cancelled) this.touch(job); }
    if (failure) { await this.cancel(token); throw failure; } return result;
  }
  write(token, value) {
    return this.use(token, 'writing', async job => {
      const bytes = value instanceof ArrayBuffer ? Buffer.from(value) : ArrayBuffer.isView(value) ? Buffer.from(value.buffer, value.byteOffset, value.byteLength) : null;
      if (!bytes?.length || bytes.length > MAX_CHUNK || job.written + bytes.length > job.size) throw messageError(new Error(''), 'desktop.audioService.errors.invalidAudioInputChunk', {});
      let offset = 0; while (offset < bytes.length) { const {bytesWritten} = await job.handle.write(bytes, offset, bytes.length - offset); if (!bytesWritten) throw messageError(new Error(''), 'desktop.audioService.errors.audioFileWriteStopped', {}); offset += bytesWritten; }
      job.written += bytes.length; return {written: job.written};
    });
  }
  /** Runs one bundled program for a job, stopping it when it takes longer than `timeoutMs`. The errors say which program is missing, took too
   * long or failed (`stderr`, its last words). */
  async run(job, program, args, {timeoutMs = this.timeoutMs, missing, late, failed}) {
    let stderr = '', timer;
    const child = job.child = spawn(program, args, {cwd: job.directory, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe']});
    child.stderr.on('data', bytes => { stderr = (stderr + bytes).slice(-2048); });
    job.closed = new Promise(resolve => child.once('close', resolve));
    try {
      await new Promise((resolve, reject) => {
        timer = setTimeout(() => { child.kill(); reject(messageError(new Error(''), late, {})); }, timeoutMs);
        child.once('error', () => reject(messageError(new Error(''), missing, {})));
        child.once('close', code => code === 0 ? resolve() : reject(messageError(new Error(''), failed, {stderr})));
      });
    } finally { clearTimeout(timer); }
    if (job.cancelled) throw messageError(new Error(''), 'desktop.audioService.errors.audioImportCancelled', {});
  }
  /** The job's recording, all of it here, decoded to a WAV file of `rate` and `channels`, `seconds` of it at most. */
  async decode(job, rate, channels, seconds) {
    if (job.written !== job.size) throw messageError(new Error(''), 'desktop.audioService.errors.audioUploadIsIncomplete', {});
    await job.handle.close(); job.handle = null;
    await this.run(job, this.encoderPath, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-protocol_whitelist', 'file,pipe', '-format_whitelist', 'wav,mp3,flac,ogg,mov,matroska,webm,aac,aiff', '-i', job.input,
      '-map', '0:a:0', '-vn', '-sn', '-dn', '-t', String(seconds), '-ar', String(rate), '-ac', String(channels), '-c:a', 'pcm_s16le', '-f', 'wav', job.output], {
      missing: 'desktop.audioService.errors.theLocalAudioDecoderIsUnavailableRebuildTheBundledVideoEncoder',
      late: 'desktop.audioService.errors.audioDecodingTimedOut', failed: 'desktop.audioService.errors.thisRecordingCouldNotBeDecodedStderr',
    });
    return (await fs.stat(job.output)).size;
  }
  finish(token) {
    return this.use(token, 'writing', async job => {
      const size = await this.decode(job, 48000, 2, 3600.001);
      if (size < 44 || size > MAX_OUTPUT) throw messageError(new Error(''), 'desktop.audioService.errors.decodedAudioExceedsTheOneHourLimit', {});
      job.handle = await fs.open(job.output, 'r'); job.outputSize = size; job.position = 0; job.phase = 'reading';
      return {size, maxChunkBytes: MAX_CHUNK};
    });
  }
  /** StykNowdz: what the bundled Rhubarb Lip Sync (scripts/stage-lip-sync.py) hears in the job's recording, offline:
   *   mouthCues  the mouth shapes [{start, value}] (src/lip-sync.mjs)
   *   words      the words it took them from (none with 'any')
   *   breaths    [from, to] of each sound that is no word: a breath, a sigh
   *   quiet      [from, to] of each gap in the sound
   * `language` is 'en', which knows English words, or 'any', which listens to the sounds alone. `words` is what is said, as far as anyone
   * knows: it leans toward them, names it never heard of included, where the sound agrees. */
  lipSync(token, {language = 'en', words = ''} = {}) {
    return this.use(token, 'writing', async job => {
      if (!this.lipSyncPath) throw messageError(new Error(''), 'desktop.audioService.errors.theLipSyncProgramIsMissing', {});
      const size = await this.decode(job, SPEECH_RATE, 1, MAX_SPEECH_SECONDS + 1);
      if (size > (MAX_SPEECH_SECONDS + .5) * SPEECH_RATE * 2) throw messageError(new Error(''), 'desktop.audioService.errors.lipSyncHearsUpToTenMinutes', {});
      const known = language === 'any' ? '' : String(words).slice(0, MAX_WORDS).trim(), file = path.basename;
      if (known) await fs.writeFile(job.words, known);
      // It writes files: on Windows it loses what it prints.
      await this.run(job, this.lipSyncPath, ['--quiet', '--output', file(job.cues), '--logFile', file(job.log), '--logLevel', 'Debug', ...(known ? ['--dialogFile', file(job.words)] : []),
        '--exportFormat', 'json', '--extendedShapes', 'GHX', '--recognizer', language === 'any' ? 'phonetic' : 'pocketSphinx', file(job.output)], {
        timeoutMs: this.timeoutMs * 10, missing: 'desktop.audioService.errors.theLipSyncProgramIsMissing',
        late: 'desktop.audioService.errors.lipSyncTookTooLong', failed: 'desktop.audioService.errors.lipSyncFailedStderr',
      });
      if ((await fs.stat(job.cues)).size > MAX_CUE_TEXT) throw messageError(new Error(''), 'desktop.audioService.errors.lipSyncHearsUpToTenMinutes', {});
      const mouthCues = JSON.parse(await fs.readFile(job.cues, 'utf8')).mouthCues.map(({start, value}) => ({start, value}));
      const result = {mouthCues, ...heardLog(await fs.readFile(job.log, 'utf8').catch(() => '')), quiet: quietGaps(await fs.readFile(job.output))};
      await this.release(job); return result;
    });
  }
  read(token) {
    return this.use(token, 'reading', async job => {
      const bytes = Buffer.alloc(Math.min(MAX_CHUNK, job.outputSize - job.position)); let offset = 0;
      while (offset < bytes.length) { const {bytesRead} = await job.handle.read(bytes, offset, bytes.length - offset, job.position + offset); if (!bytesRead) throw messageError(new Error(''), 'desktop.audioService.errors.decodedAudioIsIncomplete', {}); offset += bytesRead; }
      job.position += bytes.length; const done = job.position === job.outputSize;
      if (done) await this.release(job);
      return {bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), done};
    });
  }
  async release(job) {
    this.jobs.delete(job.token); clearTimeout(job.timer); await job.handle?.close().catch(() => {}); job.handle = null;
    // Every path is a fixed child of a directory created by this service.
    for (const file of [job.input, job.output, job.cues, job.words, job.log]) await fs.unlink(file).catch(() => {}); await fs.rmdir(job.directory).catch(() => {});
  }
  async cancel(token) {
    const job = this.jobs.get(token); if (!job) return {cancelled: false};
    if (job.cancellation) return job.cancellation;
    job.cancelled = true;
    job.cancellation = (async () => { job.child?.kill(); if (job.closed) await job.closed; if (job.busy) await job.idle; await this.release(job); return {cancelled: true}; })();
    return job.cancellation;
  }
  async dispose() { await Promise.all([...this.jobs.keys()].map(token => this.cancel(token))); }
}
module.exports = {AudioService};
