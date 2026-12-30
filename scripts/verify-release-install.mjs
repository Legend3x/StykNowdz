// Installs the previous public release and updates it to the exact candidate
// through the real updater and NSIS installer. Run only on a disposable Windows
// GitHub runner: the application identity/file associations are real.
// StykNowdz (Build Windows and Linux apps): STYK_BASELINE_SETUP names an older Setup built from the same commit, and
// STYK_BASELINE_VERSION its version, since StykNowdz 1.7.0 shipped with updates off; STYK_CANDIDATE_VERSION is the
// version the candidate was packaged as when that isn't package.json's (a beta).
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createReadStream, createWriteStream, existsSync} from 'node:fs';
import {mkdir, mkdtemp, readFile, writeFile, realpath, stat} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createRequire} from 'node:module';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import os from 'node:os';
import path from 'node:path';
import {_electron as electron, electronEnvironment} from '../tests/support/playwright.mjs';
import {verifyReleaseAssets, fileHash, feedName} from './release-assets.mjs';
import {readNativeDocument} from './read-native-document.mjs';

if (process.platform !== 'win32' || process.env.GITHUB_ACTIONS !== 'true') throw new Error('Use a disposable Windows GitHub Actions runner for the real installer check.');
const root = process.cwd(), metadata = JSON.parse(await readFile('package.json', 'utf8'));
const version = process.env.STYK_CANDIDATE_VERSION || metadata.version, product = metadata.build.productName;
const localBaseline = process.env.STYK_BASELINE_SETUP ? {setup: process.env.STYK_BASELINE_SETUP, version: process.env.STYK_BASELINE_VERSION} : null;
const directory = path.join(root, 'release', version), evidenceDirectory = path.join(root, 'artifacts', 'release-install');
await mkdir(evidenceDirectory, {recursive: true});
// Windows TEMP can contain an 8.3 alias. WMI reports the executable's long
// path, so use the same canonical directory for installation and observation.
const work = await realpath(await mkdtemp(path.join(os.tmpdir(), 'styk-release-install-')));
const install = path.join(work, 'installed'), executable = path.join(install, `${product}.exe`), profile = path.join(work, 'profile');
await mkdir(profile);
// The profile of someone who declined the old consent window: the previous public release reads this file (without
// it, its first-run window covers the update notice), and the candidate must carry that answer over as statistics
// off (docs/STATISTICS.md), so a script's runs are not counted and nothing waits to be sent.
await writeFile(path.join(profile, 'telemetry-state.json'), JSON.stringify({decided: true, consent: {analytics: false, diagnostics: false, policyVersion: '2026-09-10', updatedAt: Date.now()}}));
const env = {...electronEnvironment(), STYK_USER_DATA_DIR: profile, STYK_LIBRARY_DIR: path.join(work, 'library'), STYK_INSTALL_TEST_EXE: executable, STYK_INSTALL_TEST_DIR: install};
const exec = promisify(execFile);
// Setup carries Blender's engine: give a silent install time to copy it.
const run = (file, args) => exec(file, args, {env, windowsHide: true, timeout: 600000, maxBuffer: 5 * 1024 * 1024});
const powershell = command => run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command]);
// A test build is Setup alone (.github/workflows/build-windows.yml): STYK_NO_PORTABLE says so.
const requests = [], allowed = new Set((await verifyReleaseAssets(directory, version, 'win32', {product, portable: !process.env.STYK_NO_PORTABLE})).map(file => path.basename(file)));
// The installed app asks for latest.yml (or its own channel's, beta.yml): either is the candidate's feed.
const feedFile = feedName(version, 'win32');
const server = createServer(async (request, response) => {
  const asked = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname.slice(1));
  const name = /^[a-z]+\.yml$/.test(asked) ? feedFile : asked;
  if (!allowed.has(name)) { response.writeHead(404).end(); return; }
  try {
    const filename = path.join(directory, name), info = await stat(filename);
    requests.push(name);
    response.writeHead(200, {'content-length': info.size, 'content-type': 'application/octet-stream'});
    createReadStream(filename).on('error', () => response.destroy()).pipe(response);
  } catch { response.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const feed = `http://127.0.0.1:${server.address().port}`;
const evidence = {passed: false, candidate: version, commit: process.env.GITHUB_SHA, candidateRun: process.env.STYK_CANDIDATE_RUN || null, loopbackFeed: true, installDirectory: install, checks: []};
const check = name => { evidence.checks.push(name); console.log(`PASS ${name}`); };
const until = async (name, condition) => {
  const deadline = Date.now() + 600000;
  while (Date.now() < deadline) {
    if (await condition()) return;
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error(`Timed out waiting for ${name}.`);
};
// What the installation is doing, printed while it is awaited so a stuck one can be read in the log: the processes
// running from the install folder or named like the installer and its uninstaller (Un_A, Au_), and the text of their
// windows, such as a message box the silent installer waits on.
const observeInstall = async () => {
  const script = [
    "$dir = $env:STYK_INSTALL_TEST_DIR",
    "$procs = @(Get-CimInstance Win32_Process | Where-Object { ($_.ExecutablePath -and $_.ExecutablePath.StartsWith($dir, [StringComparison]::OrdinalIgnoreCase)) -or $_.Name -match '^(Un_|Au_|StykNowdz|StykAnimate)' } | Select-Object ProcessId, ParentProcessId, Name, ExecutablePath, CommandLine)",
    "Add-Type -AssemblyName UIAutomationClient",
    "$ids = $procs | ForEach-Object { $_.ProcessId }",
    "$all = [System.Windows.Automation.Condition]::TrueCondition",
    "$windows = @([System.Windows.Automation.AutomationElement]::RootElement.FindAll('Children', $all) | Where-Object { $ids -contains $_.Current.ProcessId } | ForEach-Object { @{pid = $_.Current.ProcessId; title = $_.Current.Name; text = (@($_.FindAll('Descendants', $all) | ForEach-Object { $_.Current.Name } | Where-Object { $_ }) -join ' / ')} })",
    "ConvertTo-Json -Compress -Depth 4 -InputObject @{processes = $procs; windows = $windows}",
  ].join('; ');
  const brief = value => typeof value === 'string' ? value.slice(0, 300) : value;
  try {
    const {processes = [], windows = []} = JSON.parse((await powershell(script)).stdout) ?? {};
    return {processes: [processes].flat().filter(Boolean).map(item => ({...item, CommandLine: brief(item.CommandLine)})), windows: [windows].flat().filter(Boolean).map(item => ({...item, text: brief(item.text)}))};
  } catch (error) { return {error: error.message}; }
};
const processIds = async () => {
  const {stdout} = await powershell(`ConvertTo-Json -Compress -InputObject @(Get-CimInstance Win32_Process -Filter "Name = '${product}.exe'" | Select-Object ProcessId, ExecutablePath)`);
  evidence.observedProcesses = JSON.parse(stdout);
  return evidence.observedProcesses.filter(item => item.ExecutablePath?.toLowerCase() === executable.toLowerCase()).map(item => item.ProcessId);
};
let app, installed = false;
try {
  let baseline;
  if (localBaseline) {
    assert.ok(localBaseline.version && existsSync(localBaseline.setup), 'The older Setup to update from is there');
    assert.ok(createRequire(import.meta.url)('semver').lt(localBaseline.version, version), 'The candidate must be newer than the installed baseline');
    evidence.baseline = localBaseline.version;
    baseline = localBaseline.setup;
  } else {
  const repository = 'https://github.com/filippocalippo/styk-animate-releases';
  const response = await fetch('https://api.github.com/repos/filippocalippo/styk-animate-releases/releases/latest', {headers: {'User-Agent': 'StykAnimate-release-verification'}, signal: AbortSignal.timeout(30000)});
  assert.ok(response.ok, 'Previous public release metadata is reachable');
  const previous = await response.json(), match = /^v(\d+\.\d+\.\d+)$/.exec(previous.tag_name);
  assert.ok(match && previous.draft === false && previous.prerelease === false);
  const semver = createRequire(import.meta.url)('semver');
  assert.ok(semver.lt(match[1], version), 'The candidate must be newer than the installed baseline');
  evidence.baseline = match[1];
  const name = `StykAnimate-${match[1]}-Setup-x64.exe`, asset = previous.assets.find(item => item.name === name);
  assert.ok(asset?.size > 0 && /^sha256:[a-f0-9]{64}$/.test(asset.digest), 'The public baseline has a verified SHA-256');
  baseline = path.join(work, name);
  const download = await fetch(`${repository}/releases/download/${previous.tag_name}/${name}`, {signal: AbortSignal.timeout(120000)});
  assert.ok(download.ok && download.body);
  await pipeline(Readable.fromWeb(download.body), createWriteStream(baseline));
  assert.equal((await stat(baseline)).size, asset.size);
  assert.equal(`sha256:${await fileHash(baseline, 'sha256', 'hex')}`, asset.digest);
  evidence.baselineSHA256 = asset.digest.slice(7);
  }
  evidence.candidateArchiveSHA256 = await fileHash(path.join(directory, 'win-unpacked', 'resources', 'app.asar'), 'sha256', 'hex');
  evidence.candidateSHA256 = await fileHash(path.join(directory, `${product}-${version}-Setup-x64.exe`), 'sha256', 'hex');
  await run(baseline, ['/S', '/currentuser', `/D=${install}`]);
  installed = true;
  assert.ok(existsSync(executable));
  check(localBaseline ? 'The older Setup installs into the isolated directory' : 'Previous public Setup installs into the isolated directory');
  app = await electron.launch({executablePath: executable, args: [], cwd: root, env, timeout: 60000});
  let page = await app.firstWindow();
  await page.waitForFunction(() => window.styk?.ready, undefined, {timeout: 60000});
  assert.equal(await app.evaluate(({app}) => app.getVersion()), evidence.baseline);
  const splash = page.locator('.release-splash[open]');
  if (await splash.isVisible()) await page.getByRole('button', {name: 'Close welcome screen'}).click();
  // Capture the existing production service through its public operation. Only
  // the feed/cache destination is substituted, inside this test process.
  await app.evaluate(({app}) => {
    const require = process.getBuiltinModule('module').createRequire(`${app.getAppPath()}/package.json`);
    const {UpdateService} = require('./desktop/updates.cjs'), original = UpdateService.prototype.snapshot;
    UpdateService.prototype.snapshot = function () { globalThis.releaseUpdate = this; UpdateService.prototype.snapshot = original; return original.call(this); };
  });
  await page.evaluate(() => window.stykDesktop.getUpdateState());
  const downloaded = await app.evaluate(async ({app}, url) => {
    const service = globalThis.releaseUpdate;
    service.dispose();
    // The installed app's own check (10 s after it starts) may be under way against the real releases: let it finish,
    // and start from a clean slate whatever it found.
    while (service.busy) await new Promise(resolve => setTimeout(resolve, 200));
    service.set({status: 'idle', version: null, message: ''});
    const updater = service.updater;
    updater.setFeedURL({provider: 'generic', url});
    updater.disableDifferentialDownload = true;
    updater.installDirectory = process.getBuiltinModule('path').dirname(process.execPath);
    Object.defineProperty(updater.app, 'baseCachePath', {value: app.getPath('userData')});
    return service.check();
  }, feed);
  assert.equal(downloaded.status, 'ready');
  assert.equal(downloaded.version, version);
  assert.ok(requests.includes(`${product}-${version}-Setup-x64.exe`));
  check('Installed app downloads and verifies the exact candidate through electron-updater');
  await page.evaluate(() => window.styk.editor.setCanvasSize(961, 540));
  await app.evaluate(({dialog}) => { dialog.showMessageBox = async () => ({response: 1}); });
  await page.getByRole('button', {name: 'Restart to update', exact: true}).click();
  await page.waitForFunction(() => !document.querySelector('.update-notice .primary').disabled);
  assert.equal(await page.evaluate(() => window.styk.editor.dirty), true);
  assert.equal((await page.evaluate(() => window.stykDesktop.getUpdateState())).status, 'ready');
  check('Cancelling an update preserves the unsaved project and running version');
  const project = path.join(work, 'retained-project.styk');
  await app.evaluate(({dialog}, file) => {
    dialog.showMessageBox = async () => ({response: 0});
    dialog.showSaveDialog = async () => ({canceled: false, filePath: file});
  }, project);
  await Promise.all([
    app.waitForEvent('close', {timeout: 120000}),
    page.getByRole('button', {name: 'Restart to update', exact: true}).click(),
  ]);
  app = null;
  assert.equal((await readNativeDocument(project)).canvas_width, 961);
  check('The edited project is saved before the old app closes for installation');
  let observed = 0;
  await until('the installed candidate and its automatic relaunch', async () => {
    if (Date.now() - observed > 30000) { observed = Date.now(); evidence.installObservation = await observeInstall(); console.log(`Installing: ${JSON.stringify(evidence.installObservation)}`); }
    try {
      // ASAR readers cache file offsets by path. The installer replaces that
      // archive in place, so compare fresh bytes to the exact packaged payload.
      evidence.installedArchiveSHA256 = await fileHash(path.join(install, 'resources', 'app.asar'), 'sha256', 'hex');
      evidence.relaunchedProcesses = await processIds();
      return evidence.installedArchiveSHA256 === evidence.candidateArchiveSHA256 && evidence.relaunchedProcesses.length > 0;
    } catch (error) { evidence.lastInstallObservation = error.message; return false; }
  });
  check('Real NSIS upgrade replaces the installed version and automatically relaunches it');
  // Reattach to the installed candidate after confirming the real relaunch.
  await powershell('Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -eq $env:STYK_INSTALL_TEST_EXE } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }');
  await until('the automatic relaunch to stop', async () => (await processIds()).length === 0);
  app = await electron.launch({executablePath: executable, args: [], cwd: root, env, timeout: 60000});
  page = await app.firstWindow();
  await page.waitForFunction(() => window.styk?.ready, undefined, {timeout: 60000});
  assert.equal(await app.evaluate(({app}) => app.getVersion()), version);
  await app.evaluate(({dialog}, file) => { dialog.showOpenDialog = async () => ({canceled: false, filePaths: [file]}); }, project);
  await page.evaluate(() => window.styk.actions.open());
  await page.waitForFunction(() => window.styk.editor.report.canvas_width === 961);
  assert.equal((await page.evaluate(() => window.stykDesktop.getUpdateState())).status === 'unavailable', false);
  if (localBaseline) check('Installed candidate reopens the saved project');
  else {
    const statistics = JSON.parse(await readFile(path.join(profile, 'stats-state.json'), 'utf8'));
    assert.equal(statistics.enabled, false, 'the declined consent carries over as statistics off');
    assert.equal(statistics.noticeSeen, true, 'someone who declined is not shown the statistics line again');
    check('Installed candidate reopens the saved project and keeps statistics off as the declined consent chose');
  }
  evidence.passed = true;
} catch (error) {
  evidence.error = error.stack;
  console.error(JSON.stringify({...evidence, requests}, null, 2));
  throw error;
} finally {
  await writeFile(path.join(evidenceDirectory, 'evidence.json'), JSON.stringify({...evidence, requests}, null, 2) + '\n');
  if (app) await app.evaluate(({app}) => app.exit(0)).catch(() => {});
  await powershell('Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -eq $env:STYK_INSTALL_TEST_EXE } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }').catch(() => {});
  if (installed) await run(path.join(install, `Uninstall ${product}.exe`), ['/S']).catch(error => console.warn('Test uninstall:', error.message));
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
console.log(JSON.stringify(evidence, null, 2));
