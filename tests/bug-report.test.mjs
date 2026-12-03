import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {ISSUES_URL, MAX_URL, reportDetails, bugReportUrl, ideaUrl, myReportsUrl, BugReportUI} from '../src/bug-report.mjs';
import {noteProblem, recentProblems, RECENT_PROBLEMS} from '../src/ui/ui-toast.mjs';

const form = readFileSync(new URL('../.github/ISSUE_TEMPLATE/bug_report.yml', import.meta.url), 'utf8');
const fields = new URL(bugReportUrl(reportDetails({version: '1.7.0', platform: 'win32'}))).searchParams;

test('a bug report opens the StykNowdz bug form with the version, computer, drawing and recent messages filled in', () => {
  const details = reportDetails({version: '1.7.0', platform: 'linux', graphics: {backend: 'WebGL2', adapter: 'Mesa Intel'},
    problems: [{tone: 'error', text: 'Failed to fetch'}, {tone: 'warning', text: 'Some frames were skipped'}]});
  assert.deepEqual(details, {
    version: '1.7.0',
    system: 'Computer: Linux\nDrawing: WebGL2 (the steadier way of drawing) · Mesa Intel',
    errors: '- Error: Failed to fetch\n- Warning: Some frames were skipped',
  });
  const url = new URL(bugReportUrl(details));
  assert.equal(url.origin + url.pathname, `${ISSUES_URL}/new`);
  assert.equal(url.searchParams.get('template'), 'bug_report.yml');
  for (const key of ['version', 'system', 'errors']) assert.equal(url.searchParams.get(key), details[key]);
  assert.deepEqual(reportDetails({platform: 'win32', graphics: {backend: 'WebGPU', adapter: 'nvidia · ampere'}}),
    {version: 'unknown', system: 'Computer: Windows\nDrawing: WebGPU · nvidia · ampere', errors: 'No error messages showed.'});
});

test('the form GitHub opens has a text field for every value the app fills in (GitHub fills only text fields)', () => {
  assert.match(form, /^name: Bug report$/m);
  for (const key of new Set([...fields.keys()].filter(key => key !== 'template')))
    assert.match(form, new RegExp(`- type: (?:input|textarea)\\n    id: ${key}\\n`), `${key} is a text field of the form`);
  assert.match(form, /20–40 seconds/, 'the form reminds people to keep clips short');
});

test('a report with long error messages stays under the address length GitHub accepts, keeping the newest', () => {
  const problems = Array.from({length: RECENT_PROBLEMS}, (_, i) => ({tone: 'error', text: `${i} ${'x'.repeat(2000)}`}));
  const url = bugReportUrl(reportDetails({version: '1.7.0', platform: 'win32', problems}));
  assert.ok(url.length <= MAX_URL, `${url.length} characters`);
  const kept = new URL(url).searchParams.get('errors').split('\n').map(line => line.slice(9, 10));
  assert.ok(kept.length < RECENT_PROBLEMS && kept.at(-1) === '4', `kept ${kept}`);
  assert.deepEqual(kept, ['4', '3', '2', '1', '0'].slice(0, kept.length).reverse());
});

test('ideas open the feature form and My reports lists your own issues', () => {
  assert.equal(ideaUrl(), `${ISSUES_URL}/new?template=feature_request.yml`);
  assert.equal(new URL(myReportsUrl()).searchParams.get('q'), 'is:issue author:@me');
});

test('ideas and My reports go straight to GitHub without the window', async () => {
  const opened = [];
  const ui = new BugReportUI(null, {openUrl: url => opened.push(url)});
  await ui.open({category: 'idea'});
  await ui.open({view: 'inbox'});
  assert.deepEqual(opened, [ideaUrl(), myReportsUrl()]);
  assert.equal(ui.dialog, undefined);
});

test('the last few error and warning messages are kept for a report, a repeat only once', () => {
  for (let i = 0; i < RECENT_PROBLEMS + 2; i++) noteProblem('error', `problem ${i}`);
  noteProblem('warning', `problem ${RECENT_PROBLEMS + 1}`);
  noteProblem('error', '  spaced\n  out  ');
  noteProblem('error', '');
  assert.deepEqual(recentProblems().map(problem => problem.text), ['problem 3', 'problem 4', 'problem 5', 'problem 6', 'spaced out']);
});
