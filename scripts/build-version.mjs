// The version the Build Windows and Linux apps workflow packages, as lines for $GITHUB_ENV:
// - APP_VERSION: package.json's, or with BETA set (1, 2, …) the next minor version's beta, such as 1.8.0-beta.1.
// - BASELINE_VERSION: an older version to package a Setup as, which the build installs and updates to APP_VERSION
//   (a beta for a beta, so it takes the beta feed as an installed beta would).
// - FEED, FEED_LINUX: the update feeds electron-builder writes for APP_VERSION (scripts/release-assets.mjs).
// - BETA: the beta number, empty for a normal build.
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
import {feedName} from './release-assets.mjs';

export function buildVersion(version, beta = '') {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!match) throw new Error(`package.json's version must be x.y.z, not ${version}.`);
  const number = String(beta ?? '').trim();
  if (number && !/^[1-9]\d{0,3}$/.test(number)) throw new Error(`The beta number must be a whole number from 1 to 9999, not "${number}".`);
  const app = number ? `${match[1]}.${Number(match[2]) + 1}.0-beta.${number}` : version;
  const baseline = number ? '0.0.1-beta.1' : '0.0.1';
  return {APP_VERSION: app, BASELINE_VERSION: baseline, FEED: feedName(app, 'win32'), FEED_LINUX: feedName(app, 'linux'), BETA: number};
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const {version} = JSON.parse(await readFile('package.json', 'utf8'));
  for (const [key, value] of Object.entries(buildVersion(version, process.env.BETA))) console.log(`${key}=${value}`);
}
