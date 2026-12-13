// The sidebar: wordmark, two views, five companies. No section labels, no counts.

import { state, go, toggleTheme, setSidebar } from './store.js';
import { esc, icon, fmtInt, shortName } from './util.js';

export function renderSidebar() {
  const host = document.getElementById('sidebar-body');
  if (!host) return;

  const { companies, corpus, health, route, ticker, theme } = state;
  const active = route.name === 'welcome' ? null : ticker;
  const tickerFor = active || companies[0]?.ticker || '';

  const nav = `<div class="sidebar__nav">
    <a class="${route.name === 'compare' ? 'is-active' : ''}" href="${tickerFor ? `#/c/${tickerFor}/compare` : '#/'}">Guidance audit</a>
    <a class="${route.name === 'documents' ? 'is-active' : ''}" href="${tickerFor ? `#/c/${tickerFor}/documents` : '#/'}">Documents</a>
  </div>`;

  const cos = companies.length
    ? companies.map((c) => `<a class="co${active === c.ticker ? ' is-active' : ''}" href="#/c/${c.ticker}/${route.name === 'documents' ? 'documents' : 'compare'}">
        <span class="tk">${esc(c.ticker)}</span>${esc(shortName(c.name))}
      </a>`).join('')
    : `<div class="sidebar__stat">${state.booted ? 'Coverage did not load.' : 'Loading coverage…'}</div>`;

  const modelLine = !state.booted
    ? 'checking the model'
    : health?.geminiConfigured
      ? `${esc(health.model || 'model')} ready`
      : 'no API key';

  host.innerHTML = `
    <div class="sidebar__brand">Claimwatch</div>
    <button class="sidebar__search" type="button" data-action="palette-open">
      ${icon('search', 'icon--sm')}<span>Search or jump</span><kbd class="kbd">⌘K</kbd>
    </button>
    ${nav}
    <div class="sidebar__cos">${cos}</div>
    <div class="sidebar__foot">
      <div class="sidebar__stat">${corpus ? `${fmtInt(corpus.documents)} documents · ${fmtInt(corpus.sentences)} sentences` : ''}</div>
      <div class="sidebar__stat">${modelLine}</div>
      <div class="sidebar__tools">
        <button type="button" data-action="theme-toggle">${icon(theme === 'dark' ? 'sun' : 'moon', 'icon--sm')}${theme === 'dark' ? 'Light' : 'Dark'}</button>
        <button type="button" class="only-mobile" data-action="sidebar-close">Close</button>
      </div>
    </div>`;
}

export { go, toggleTheme, setSidebar };
