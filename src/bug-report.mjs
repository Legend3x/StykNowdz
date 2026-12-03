import {messageHTML, localizedMarkup, localizedAttribute, appendLocalized} from './localization-bindings.mjs';
import {icon} from './icons.mjs';
import {recentProblems} from './ui/ui-toast.mjs';

/**
 * Report a bug (Help menu, Settings → Feedback, the home screen): a small window showing the details a bug report
 * needs (version, computer, how the canvas draws, the last problems the app showed) that opens a new issue on the
 * StykNowdz GitHub page with them filled in. The issue form is .github/ISSUE_TEMPLATE/bug_report.yml: GitHub fills
 * a form's text fields from query parameters named by their ids. These reports used to go to StykAnimate's private
 * support service (support-desktop-ui.mjs), which is the original developer's, not this app's.
 */
export const ISSUES_URL = 'https://github.com/Legend3x/StykNowdz/issues';
/** GitHub refuses longer addresses (414); the recent problems are shortened first to stay under it. */
export const MAX_URL = 6000;

const SYSTEMS = Object.freeze({win32: 'Windows', linux: 'Linux', darwin: 'macOS'});

/** The details filled into the form, as the text the developer reads: {version, system, errors}. */
export function reportDetails({version = '', platform = '', graphics = null, problems = []} = {}) {
  const drawing = graphics?.backend
    ? `${graphics.backend}${graphics.backend === 'WebGL2' ? ' (the steadier way of drawing)' : ''}${graphics.adapter ? ` · ${graphics.adapter}` : ''}`
    : 'unknown';
  return {
    version: String(version || 'unknown'),
    system: [`Computer: ${SYSTEMS[platform] ?? (platform || 'unknown')}`, `Drawing: ${drawing}`].join('\n'),
    errors: problems.length ? problems.map(({tone, text}) => `- ${tone === 'warning' ? 'Warning' : 'Error'}: ${text}`).join('\n') : 'No error messages showed.',
  };
}

const issueUrl = (template, fields) => `${ISSUES_URL}/new?${new URLSearchParams({template, ...fields})}`;

/** The new-issue address for a bug: the form, with `details` (reportDetails) filled in and under MAX_URL. */
export function bugReportUrl(details) {
  const lines = details.errors.split('\n');
  let url = issueUrl('bug_report.yml', details);
  while (url.length > MAX_URL && lines.length > 1) { lines.shift(); url = issueUrl('bug_report.yml', {...details, errors: lines.join('\n')}); }
  if (url.length > MAX_URL) url = issueUrl('bug_report.yml', {...details, errors: lines[0].slice(0, 300)});
  return url;
}
export const ideaUrl = () => issueUrl('feature_request.yml', {});
export const myReportsUrl = () => `${ISSUES_URL}?${new URLSearchParams({q: 'is:issue author:@me'})}`;

export class BugReportUI {
  /**
   * `bridge`: the desktop bridge (getSupportContext gives the version and platform); `graphics()`: the renderer's
   * {backend, adapter}; `openUrl(url)`: opens a page in the browser (the desktop opens github.com links outside the app).
   */
  constructor(bridge, {graphics = () => null, problems = recentProblems, openUrl = url => globalThis.open?.(url, '_blank', 'noopener')} = {}) {
    Object.assign(this, {bridge, graphics, problems, openUrl});
  }
  /** A bug (any category but `idea`) shows the window; an idea opens the feature form; `view: 'inbox'` lists your issues. */
  async open({category = 'bug', view} = {}) {
    if (view === 'inbox') return void this.openUrl(myReportsUrl());
    if (category === 'idea') return void this.openUrl(ideaUrl());
    const context = await this.bridge?.getSupportContext?.().catch(() => null);
    this.details = reportDetails({version: context?.version, platform: context?.platform ?? this.bridge?.platform, graphics: this.graphics?.(), problems: this.problems()});
    if (!this.dialog) this.create();
    this.dialog.querySelector('.bug-report-details').textContent =
      [`Version: ${this.details.version}`, this.details.system, 'Recent messages:', this.details.errors].join('\n');
    if (!this.dialog.open) this.dialog.showModal();
  }
  create() {
    const dialog = this.dialog = document.createElement('dialog');
    dialog.className = 'styk-feedback bug-report';
    localizedAttribute(dialog, 'aria-label', "bugReport.title", {});
    localizedMarkup(dialog, `<header class="styk-feedback-head"><span class="styk-feedback-badge">${icon('bug')}</span><div><h2 data-i18n="bugReport.title">${messageHTML("bugReport.title", {})}</h2><p data-i18n="bugReport.lede">${messageHTML("bugReport.lede", {})}</p></div><button type="button" class="styk-feedback-close" data-close aria-label="Close" data-i18n-aria-label="bugReport.close">${icon('x')}</button></header>`
      + `<div class="styk-feedback-body"><h3 data-i18n="bugReport.details">${messageHTML("bugReport.details", {})}</h3><pre class="bug-report-details"></pre>`
      + `<aside class="bug-report-clips"><strong data-i18n="bugReport.clipsTitle">${messageHTML("bugReport.clipsTitle", {})}</strong><p data-i18n="bugReport.clips">${messageHTML("bugReport.clips", {})}</p><p data-i18n="bugReport.public">${messageHTML("bugReport.public", {})}</p></aside>`
      + `<footer class="bug-report-actions"><button type="button" class="ui-button" data-close data-i18n="bugReport.cancel">${messageHTML("bugReport.cancel", {})}</button><button type="button" class="ui-button" data-variant="primary" data-open data-i18n="bugReport.open">${messageHTML("bugReport.open", {})}</button></footer></div>`);
    appendLocalized(document.body, dialog);
    for (const button of dialog.querySelectorAll('[data-close]')) button.onclick = () => dialog.close();
    dialog.querySelector('[data-open]').onclick = () => { this.openUrl(bugReportUrl(this.details)); dialog.close(); };
    // The editor's shortcuts stay out of the window.
    for (const type of ['keydown', 'keyup', 'click', 'pointerdown']) dialog.addEventListener(type, event => event.stopPropagation());
  }
}
