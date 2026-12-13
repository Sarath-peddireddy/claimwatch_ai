// Landing: one primary action, then every company as a row you can click
// anywhere. Each row says what is inside it and when it was last run.

import { state } from '../store.js';
import { esc, shortName, timeAgo, icon } from '../util.js';

const DOC_MIX = { filing: '10-Q', press_release: '8-K', call: 'call' };

function quarterFor(company) {
  const compared = state.compare[company.ticker]?.data?.period;
  if (compared) return compared;
  const call = (company.documents || []).find((doc) => doc.role === 'call');
  // "Q3 2026", or a fiscal label like "FY26 Q1"; nothing when the transcript
  // does not name its quarter, rather than inventing one.
  const match = String(call?.title || '').match(/(?:FY\d{2}\s+)?Q[1-4](?:\s*(?:FY\s*)?20\d{2})?/i);
  return match ? match[0] : '';
}

function lastRunFor(ticker) {
  const at = state.lastRun?.[ticker] || state.compare[ticker]?.at || 0;
  return at ? `run ${timeAgo(at)}` : '';
}

export function renderWelcome() {
  const host = document.getElementById('view');
  if (!host) return;
  const { companies, corpus } = state;

  const rows = companies.map((company) => {
    const docs = company.documents || [];
    const mix = docs.map((doc) => DOC_MIX[doc.role] || doc.role).join(' · ');
    const meta = [mix, quarterFor(company)].filter(Boolean).join(' · ');
    const run = lastRunFor(company.ticker);
    return `<a class="cov-row" href="#/c/${esc(company.ticker)}/compare">
      <span class="cov-row__tk">${esc(company.ticker)}</span>
      <span>
        <span class="cov-row__name">${esc(shortName(company.name))}</span>
        <span class="cov-row__meta">${esc(meta)}</span>
      </span>
      <span class="cov-row__run">${esc(run)}</span>
      <span class="cov-row__chev">${icon('chevron', 'icon--sm')}</span>
    </a>`;
  }).join('');

  // Start where he last worked, otherwise at the first company in the corpus.
  const recent = Object.entries(state.lastRun || {}).sort((a, b) => b[1] - a[1])[0]?.[0];
  const startTicker = recent || companies[0]?.ticker || '';
  const startName = shortName(companies.find((c) => c.ticker === startTicker)?.name || startTicker);

  host.innerHTML = `<article class="welcome">
    <h1>What a company filed, next to what it said on the call.</h1>
    <p class="lede">Claimwatch pairs the forward guidance in a 10-Q and earnings press release with the same guidance on the earnings call, marks where the story moved, and shows both sentences verbatim.</p>

    ${startTicker ? `<div class="welcome__cta">
      <a class="btn" href="#/c/${esc(startTicker)}/compare">Start with ${esc(startName)}</a>
      <span class="welcome__cta-hint">One quarter, three documents, every finding cited.</span>
    </div>` : ''}

    <div class="coverage">${rows}</div>

  </article>`;
}
