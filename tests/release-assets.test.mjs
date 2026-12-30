import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { verifyReleaseAssets, fileHash } from '../scripts/release-assets.mjs';
test('release verification rejects wrong versions, corrupt installers and incomplete uploads', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'styk-release-'));
  try {
    const name = 'StykAnimate-0.5.0-Setup-x64.exe';
    for (const file of [name, `${name}.blockmap`, 'StykAnimate-0.5.0-Portable-x64.exe']) await writeFile(path.join(directory, file), 'fixture');
    const sha512 = await fileHash(path.join(directory, name));
    await writeFile(path.join(directory, 'latest.yml'), JSON.stringify({ version: '0.5.0', path: name, sha512, files: [{ url: name, size: 7, sha512 }] }));
    assert.equal((await verifyReleaseAssets(directory, '0.5.0', 'win32')).length, 4);
    await assert.rejects(verifyReleaseAssets(directory, '0.6.0', 'win32'));
    await writeFile(path.join(directory, name), 'corrupt');
    await assert.rejects(verifyReleaseAssets(directory, '0.5.0', 'win32'), /checksum/);
    await writeFile(path.join(directory, name), 'fixture');
    // A test build is Setup alone; a release needs Portable too.
    await rm(path.join(directory, 'StykAnimate-0.5.0-Portable-x64.exe'));
    await assert.rejects(verifyReleaseAssets(directory, '0.5.0', 'win32'));
    assert.equal((await verifyReleaseAssets(directory, '0.5.0', 'win32', {portable: false})).length, 3);
    await rm(path.join(directory, `${name}.blockmap`));
    await assert.rejects(verifyReleaseAssets(directory, '0.5.0', 'win32', {portable: false}));
  } finally { await rm(directory, { recursive: true, force: true }); }
});
test('StykNowdz builds update from StykNowdz’s own releases, and nothing private is published', async () => {
  const config = JSON.parse(await readFile('package.json', 'utf8'));
  // The installed app's feed (resources/app-update.yml) is the fork's GitHub releases, never StykAnimate's. The Build
  // Windows and Linux apps workflow publishes the files it reads (latest.yml, latest-linux.yml), not electron-builder.
  assert.deepEqual(config.build.publish, [{provider: 'github', owner: 'Legend3x', repo: 'StykNowdz'}]);
  const notes = JSON.parse(await readFile('desktop/release-info.json', 'utf8'));
  assert.equal(notes.version, config.version);
  const { DONATE_URL } = await import('../src/support-ui.mjs');
  const links = await import('../desktop/release-links.cjs');
  assert.equal(DONATE_URL, links.default.DONATE_URL);
  // "See releases" opens StykNowdz's own releases, where the Build Windows and Linux apps workflow publishes them.
  assert.equal(links.default.RELEASES_URL, 'https://github.com/Legend3x/StykNowdz/releases/latest');
  assert.ok(!config.build.extraResources.some(item => item.from.startsWith('..')));
});

test('a coordinated release requires verified Windows and Linux assets and excludes unrelated files', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'styk-platform-release-'));
  const version = '1.2.0', setup = `StykAnimate-${version}-Setup-x64.exe`, appimage = `StykAnimate-${version}-linux-x86_64.AppImage`;
  try {
    for (const [feed, name] of [['latest.yml', setup], ['latest-linux.yml', appimage]]) {
      await writeFile(path.join(directory, name), 'fixture');
      const sha512 = await fileHash(path.join(directory, name));
      await writeFile(path.join(directory, feed), JSON.stringify({version, path: name, sha512, files: [{url: name, size: 7, sha512}]}));
    }
    for (const name of [`${setup}.blockmap`, `StykAnimate-${version}-Portable-x64.exe`, 'private.log']) await writeFile(path.join(directory, name), 'fixture');
    const assets = await verifyReleaseAssets(directory, version);
    assert.equal(assets.length, 6);
    assert.ok(assets.includes(path.join(directory, appimage)));
    assert.ok(!assets.includes(path.join(directory, 'private.log')));
    assert.equal((await verifyReleaseAssets(directory, version, 'linux')).length, 2);
    await writeFile(path.join(directory, appimage), 'corrupt');
    await assert.rejects(verifyReleaseAssets(directory, version), /checksum/);
    await writeFile(path.join(directory, appimage), 'fixture');
    await rm(path.join(directory, 'latest-linux.yml'));
    await assert.rejects(verifyReleaseAssets(directory, version));
    await assert.rejects(verifyReleaseAssets(directory, version, 'darwin'), /Choose/);
  } finally { await rm(directory, {recursive: true, force: true}); }
});

test('a StykNowdz beta is checked against its own channel’s feed, beta.yml and beta-linux.yml', async () => {
  const {feedName} = await import('../scripts/release-assets.mjs');
  assert.equal(feedName('1.8.0', 'win32'), 'latest.yml'); assert.equal(feedName('1.8.0', 'linux'), 'latest-linux.yml');
  assert.equal(feedName('1.8.0-beta.2', 'win32'), 'beta.yml'); assert.equal(feedName('1.8.0-beta.2', 'linux'), 'beta-linux.yml');
  const directory = await mkdtemp(path.join(os.tmpdir(), 'styk-beta-release-'));
  const version = '1.8.0-beta.2', setup = `StykNowdz-${version}-Setup-x64.exe`, appimage = `StykNowdz-${version}-linux-x86_64.AppImage`;
  try {
    for (const [feed, name] of [['beta.yml', setup], ['beta-linux.yml', appimage]]) {
      await writeFile(path.join(directory, name), 'fixture');
      const sha512 = await fileHash(path.join(directory, name));
      await writeFile(path.join(directory, feed), JSON.stringify({version, path: name, sha512, files: [{url: name, size: 7, sha512}]}));
    }
    for (const name of [`${setup}.blockmap`, `StykNowdz-${version}-Portable-x64.exe`]) await writeFile(path.join(directory, name), 'fixture');
    const assets = (await verifyReleaseAssets(directory, version, 'all', {product: 'StykNowdz'})).map(file => path.basename(file));
    assert.deepEqual(assets.sort(), [setup, `${setup}.blockmap`, `StykNowdz-${version}-Portable-x64.exe`, 'beta.yml', appimage, 'beta-linux.yml'].sort());
    await assert.rejects(verifyReleaseAssets(directory, version, 'win32'), undefined, 'StykAnimate’s names are not there');
  } finally { await rm(directory, {recursive: true, force: true}); }
});

test('a build packages package.json’s version, or a beta of the next one, and an older Setup to update from', async () => {
  const {buildVersion} = await import('../scripts/build-version.mjs');
  assert.deepEqual(buildVersion('1.7.0'), {APP_VERSION: '1.7.0', BASELINE_VERSION: '0.0.1', FEED: 'latest.yml', FEED_LINUX: 'latest-linux.yml', BETA: ''});
  assert.deepEqual(buildVersion('1.7.0', ' 2 '), {APP_VERSION: '1.8.0-beta.2', BASELINE_VERSION: '0.0.1-beta.1', FEED: 'beta.yml', FEED_LINUX: 'beta-linux.yml', BETA: '2'});
  const semver = (await import('node:module')).createRequire(import.meta.url)('semver');
  for (const beta of ['', '1', '9999']) { const v = buildVersion('1.7.0', beta); assert.ok(semver.lt(v.BASELINE_VERSION, v.APP_VERSION), beta); assert.ok(semver.gte(v.APP_VERSION, '1.7.0')); }
  assert.ok(semver.lt('1.8.0-beta.2', '1.8.0'), 'the release replaces its betas');
  for (const bad of ['0', '-1', 'x', '1.5', '10000']) assert.throws(() => buildVersion('1.7.0', bad), undefined, bad);
  assert.throws(() => buildVersion('1.7.0-beta.1'));
  // The notes the packaged app shows carry the version it's packaged as, and nothing else changes.
  const {stampNotes} = await import('../scripts/build-version.mjs');
  const notes = JSON.parse(await readFile('desktop/release-info.json', 'utf8'));
  assert.deepEqual(stampNotes(notes, '1.8.0-beta.2'), {...notes, version: '1.8.0-beta.2'});
  assert.throws(() => stampNotes(notes, 'x; rm'));
});
