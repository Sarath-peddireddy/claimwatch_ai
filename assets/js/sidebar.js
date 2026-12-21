// Left panel, "coverage": companies grouped by industry, each with a status
// dot; the selected company's three documents; the evals link at the bottom.

import { state, go, toggleTheme, setSidebar, recordedRow } from './store.js';
import { esc, icon, fmtDate, shortName, docKind, recordingFreshness, INDUSTRY, INDUSTRY_ORDER } from './util.js';

const STATUS_TEXT = {
  recorded: 'recorded, inside the three-day window',
  stale: 'recorded, older than three days',
  live: 'live run in this session',
  none: 'no recording',
};

// recorded / stale / live, from the state the page already holds. Never a fetch.
export function statusOf(ticker) {
  const entry = state.compare[ticker];
  if (entry?.source === 'live' && entry.status === 'ready') return 'live';
  const capturedAt = (entry?.source === 'recorded' && entry.capturedAt) || recordedRow(ticker)?.capturedAt || null;
  if (!capturedAt) return 'none';
  return recordingFreshness(capturedAt).stale ? 'stale' : 'recorded';
}

const dot = (status) => `<span class="dot dot--${status}" aria-hidden="true"></span>`;

function documentsFor(company) {
  const order = { filing: 0, press_release: 1, call: 2 };
  const docs = [...(company.documents || [])].sort((a, b) => (order[a.role] ?? 9) - (order[b.role] ?? 9));
  if (!docs.length) return '';
  return `<ul class="docs" aria-label="${esc(company.ticker)} source documents">${docs.map((doc) => `<li>
      <a href="${esc(doc.sourceUrl)}" target="_blank" rel="noopener" title="${esc(doc.title)}">
        <span class="docs__kind">${esc(docKind(doc))}</span>
        <span class="docs__date">${esc(fmtDate(doc.filingDate))}</span>
        ${icon('external', 'icon--sm')}<span class="sr-only">(opens the source in a new tab)</span>
      </a>
    </li>`).join('')}</ul>`;
}

export function renderSidebar() {
  const host = document.getElementById('sidebar-body');
  if (!host) return;

  const { companies, route, ticker, theme } = state;
  const active = route.name === 'compare' || route.name === 'documents' ? ticker : null;

  const groups = new Map(INDUSTRY_ORDER.map((name) => [name, []]));
  for (const company of companies) {
    const name = INDUSTRY[company.ticker] || 'Other';
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(company);
  }

  const cos = companies.length
    ? [...groups.entries()].filter(([, list]) => list.length).map(([name, list]) => `
      <div class="cov__group" id="ind-${esc(name.replace(/\W+/g, '-').toLowerCase())}">${esc(name)}</div>
      ${list.map((c) => {
        const status = statusOf(c.ticker);
        const on = active === c.ticker;
        return `<a class="co${on ? ' is-active' : ''}" href="#/c/${esc(c.ticker)}/${route.name === 'documents' && on ? 'documents' : 'compare'}"${on ? ' aria-current="page"' : ''} title="${esc(`${c.name}: ${STATUS_TEXT[status]}`)}">
          ${dot(status)}<span class="co__tk">${esc(c.ticker)}</span><span class="co__nm">${esc(shortName(c.name))}</span><span class="sr-only">, ${esc(STATUS_TEXT[status])}</span>
        </a>${on ? documentsFor(c) : ''}`;
      }).join('')}`).join('')
    : `<div class="cov__group">${state.booted ? 'Coverage did not load.' : 'Loading coverage…'}</div>`;

  host.innerHTML = `
    <div class="pane__head">
      <span class="brand"><span class="brand__mark" aria-hidden="true"></span>Claimwatch</span>
      <button class="searchbtn" type="button" data-action="palette-open" aria-label="Search or jump (Ctrl K)" title="Search or jump (Ctrl K)">${icon('search', 'icon--sm')}</button>
    </div>
    <div class="pane__body">
      <div class="cov">
        <nav class="sidebar__cos" aria-label="Companies">${cos}</nav>
      </div>
    </div>
    <div class="pane__foot">
      <div class="legend" aria-label="Status key">
        <span>${dot('recorded')}recorded</span>
        <span>${dot('stale')}stale</span>
        <span>${dot('live')}live</span>
      </div>
      <div class="footnav">
        <a class="evals-link${route.name === 'evals' ? ' is-active' : ''}" href="#/evals"${route.name === 'evals' ? ' aria-current="page"' : ''}>${icon('chart', 'icon--sm')}Evals</a>
        <span class="grow"></span>
        <button class="iconbtn" type="button" data-action="theme-toggle" aria-label="Switch to ${theme === 'dark' ? 'light' : 'dark'} theme" title="Switch to ${theme === 'dark' ? 'light' : 'dark'} theme">${icon(theme === 'dark' ? 'sun' : 'moon', 'icon--sm')}</button>
      </div>
    </div>`;
}

export { go, toggleTheme, setSidebar };
