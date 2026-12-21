import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
const { UpdateService, updateAvailability, updateAvailabilityDetails } = createRequire(import.meta.url)('../desktop/updates.cjs');
import english from '../src/locales/en.mjs';
function fixture() {
  const updater = new EventEmitter();
  const states = [];
  updater.checkForUpdates = async () => { updater.emit('update-available', { version: '0.5.0' }); return {}; };
  updater.downloadUpdate = async () => { updater.emit('download-progress', { percent: 48, transferred: 48, total: 100 }); updater.emit('update-downloaded', { version: '0.5.0' }); };
  updater.quitAndInstall = (...args) => { updater.installed = args; };
  const service = new UpdateService({ updater, currentVersion: '0.4.0', onState: state => states.push(state) });
  return { updater, states, service };
}
test('downloads automatically, exposes real progress, waits for explicit restart', async () => {
  const { updater, states, service } = fixture();
  assert.equal(updater.autoInstallOnAppQuit, false);
  assert.equal(updater.allowPrerelease, false);
  assert.equal(updater.allowDowngrade, false);
  assert.equal(await service.restart(async () => true), false);
  await service.check();
  assert.ok(states.some(s => s.status === 'downloading' && s.percent === 48));
  assert.equal(service.snapshot().status, 'ready');
  assert.equal(updater.installed, undefined);
  assert.equal(await service.restart(async () => false), false);
  assert.equal(service.snapshot().status, 'ready');
  assert.equal(await service.restart(async () => true), true);
  assert.deepEqual(updater.installed, [true, true]);
});
test('a failed or cancelled download never offers installation and can retry', async () => {
  const { updater, service } = fixture();
  updater.downloadUpdate = async () => { throw new Error('Checksum mismatch'); };
  await service.check();
  assert.equal(service.snapshot().status, 'error');
  assert.equal(service.snapshot().messageKey, 'desktop.updates.retryConnection');
  assert.equal(service.snapshot().message, english['desktop.updates.retryConnection']);
  assert.equal(await service.restart(async () => true), false);
  updater.downloadUpdate = async () => updater.emit('update-downloaded', { version: '0.5.0' });
  await service.check();
  assert.equal(service.snapshot().status, 'ready');
  assert.equal(service.snapshot().messageKey, undefined);
});
test('update availability transports display identity while preserving original strings and installer guards', async () => {
  const installed = {packaged:true,platform:'win32',portable:false,installed:true};
  for (const [options,key] of [
    [{...installed,packaged:false},'desktop.updates.developmentUnavailable'],
    [{...installed,platform:'linux'},'desktop.updates.linuxAppImageRequired'],
    [{...installed,platform:'linux',appImage:'/missing-styk-localization-appimage'},'desktop.updates.writableAppImageRequired'],
    [{...installed,platform:'darwin'},'desktop.updates.supportedInstallerRequired'],
    [{...installed,portable:true},'desktop.updates.windowsSetupRequired'],
    [{...installed,installed:false},'desktop.updates.windowsSetupRequired'],
  ]) {
    const detail=updateAvailabilityDetails(options);
    assert.equal(detail.messageKey,key);assert.equal(detail.message,english[key]);assert.equal(updateAvailability(options),detail.message);
    const service=new UpdateService({currentVersion:'1.2.0',unavailable:detail.message,unavailableMessageKey:detail.messageKey});
    assert.equal((await service.check()).status,'unavailable');assert.equal(service.snapshot().messageKey,key);
  }
  assert.deepEqual(updateAvailabilityDetails(installed),{message:''});
});
test('repeated requests do not duplicate downloads or installers', async () => {
  const { updater, service } = fixture();
  let complete, calls = 0;
  updater.downloadUpdate = () => { calls++; return new Promise(resolve => { complete = () => { updater.emit('update-downloaded', { version: '0.5.0' }); resolve(); }; }); };
  const check = service.check();
  await new Promise(resolve => setImmediate(resolve));
  await service.check();
  assert.equal(calls, 1);
  complete(); await check;
  let prepare;
  const first = service.restart(() => new Promise(resolve => { prepare = resolve; }));
  assert.equal(await service.restart(async () => true), false);
  prepare(true); await first;
});
test('install failure restores application close protection', async () => {
  const { updater, service } = fixture();
  await service.check();
  updater.quitAndInstall = () => updater.emit('error', new Error('Installer missing'));
  let restored = false;
  assert.equal(await service.restart(async () => true, () => { restored = true; }), false);
  assert.equal(restored, true);
  assert.equal(service.snapshot().status, 'error');
});
test('current, development, portable and unsupported copies report the correct state', async () => {
  const { updater, service } = fixture();
  updater.checkForUpdates = async () => { updater.emit('update-not-available'); return {}; };
  await service.check(); assert.equal(service.snapshot().status, 'current');
  const installed = { packaged: true, platform: 'win32', portable: false, installed: true };
  assert.equal(updateAvailability(installed), '');
  for (const overrides of [{ packaged: false }, { portable: true }, { installed: false }, { platform: 'darwin' }]) {
    const unavailable = updateAvailability({ ...installed, ...overrides });
    assert.ok(unavailable);
    const disabled = new UpdateService({ currentVersion: '0.5.0', unavailable });
    assert.equal((await disabled.check()).status, 'unavailable');
    disabled.start(); assert.equal(disabled.timer, undefined);
  }
});
test('checks after startup and every hour, without duplicate timers', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const { service } = fixture();
  let checks = 0;
  service.check = async () => { checks++; };
  service.start(); service.start();
  t.mock.timers.tick(9999); assert.equal(checks, 0);
  t.mock.timers.tick(1); assert.equal(checks, 1);
  t.mock.timers.tick(3590000); assert.equal(checks, 2);
  t.mock.timers.tick(3600000); assert.equal(checks, 3);
  service.dispose();
  t.mock.timers.tick(3600000); assert.equal(checks, 3);
});

test('StykNowdz updates itself from its own GitHub releases, and a beta build also takes the beta pre-releases', async () => {
  const {readFile} = await import('node:fs/promises');
  const config = JSON.parse(await readFile(new URL('../desktop/service-config.json', import.meta.url), 'utf8'));
  assert.equal(config.updates, true, 'automatic updates are on');
  // electron-builder writes this feed into the installed app (resources/app-update.yml): the fork's releases, never StykAnimate's.
  const {build} = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.deepEqual(build.publish, [{provider: 'github', owner: 'Legend3x', repo: 'StykNowdz'}]);
  assert.equal(updateAvailabilityDetails({packaged: true, platform: 'win32', portable: false, installed: true, disabled: !config.updates}).message, '', 'an installed Windows app can update');
  // The switch still turns them off, in every install type.
  for (const platform of ['win32', 'linux', 'darwin']) {
    const details = updateAvailabilityDetails({packaged: true, platform, portable: false, installed: true, appImage: '/x.AppImage', disabled: true});
    assert.equal(details.messageKey, 'desktop.updates.turnedOff'); assert.ok(details.message);
  }
  const off = new UpdateService({updater: null, currentVersion: '1.0.0', unavailable: 'off', unavailableMessageKey: 'desktop.updates.turnedOff'});
  assert.equal(off.snapshot().status, 'unavailable');
  // Releases only, unless this build is itself a beta.
  for (const [version, beta] of [['1.8.0', false], ['1.8.0-beta.2', true]]) {
    const updater = new EventEmitter();
    new UpdateService({updater, currentVersion: version});
    assert.equal(updater.allowPrerelease, beta, version);
    assert.equal(updater.allowDowngrade, false);
  }
});

test('a newest release without an update feed yet means up to date, not a failed update', async () => {
  for (const code of ['ERR_UPDATER_CHANNEL_FILE_NOT_FOUND', 'ERR_UPDATER_LATEST_VERSION_NOT_FOUND', 'ERR_UPDATER_NO_PUBLISHED_VERSIONS']) {
    const { updater, service } = fixture();
    updater.checkForUpdates = async () => { const error = new Error('Cannot find latest.yml in the latest release artifacts (404)'); error.code = code; updater.emit('error', error); throw error; };
    await service.check();
    assert.equal(service.snapshot().status, 'current', code);
    assert.equal(service.snapshot().messageKey, undefined);
  }
  // Anything else still fails, and can be retried.
  const { updater, service } = fixture();
  updater.checkForUpdates = async () => { const error = new Error('net::ERR_INTERNET_DISCONNECTED'); error.code = 'ERR_INTERNET_DISCONNECTED'; throw error; };
  await service.check();
  assert.equal(service.snapshot().status, 'error');
});
