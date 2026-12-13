// The audit: what was filed, what was said, and the movement between them.
// Colour marks the movement; the word always sits next to it.

import { state, runCompare, setFilter } from '../store.js';
import { esc, icon, fmtInt, fmtMs, fmtDate, fmtDateTime, DIRECTION_ORDER, directionLabel, mvClass, movement, shortName, firstSentence, timeAgo } from '../util.js';
import { quoteBlock, documentsLine, emptyState, errorCard, skeletonFindings } from '../ui.js';

let timer = null;

function stopTimer() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

function startTimer(startedAt) {
  stopTimer();
  const tick = () => {
    const node = document.getElementById('compare-timer');
    if (!node) {
      stopTimer();
      return;
    }
    node.textContent = `${Math.max(0, (Date.now() - startedAt) / 1000).toFixed(0)}s`;
  };
  tick();
  timer = setInterval(tick, 500);
}

function filedDates(sources = []) {
  const dates = [...new Set(sources.filter((s) => s.role !== 'call').map((s) => fmtDate(s.filingDate)))];
  if (!dates.length) return '';
  return dates.length === 1 ? `filed ${dates[0]}` : `filed ${dates.join(' and ')}`;
}

function header(company, ticker, entry) {
  const data = entry?.data;
  const live = entry?.source === 'live';
  const loading = entry?.status === 'loading' || entry?.status === 'idle';

  const meta = [];
  if (data?.period) meta.push(esc(data.period));
  const dates = data?.sources ? filedDates(data.sources) : '';
  if (dates) meta.push(esc(dates));

  let lede;
  if (loading && live) {
    lede = `Reading the filing, the press release and the call for ${esc(shortName(company?.name || ticker))}, live.`;
  } else if (loading) {
    lede = `Opening the recorded comparison for ${esc(shortName(company?.name || ticker))}.`;
  } else if (entry?.status === 'error') {
    lede = 'The live comparison did not complete. The reason the server gave is below.';
  } else if (entry?.status === 'blocked') {
    lede = 'The server has no API key, so the model cannot run. The corpus and the documents still work.';
  } else if (data?.ok) {
    lede = esc(firstSentence(data.summary));
  } else {
    lede = esc(data?.message || 'No finding could be tied to a sentence in the corpus.');
  }

  const stats = [];
  if (loading && live) {
    stats.push(`<span>elapsed <span id="compare-timer">0s</span></span>`, '<span class="sep">·</span>', '<span>one live model call, capped at 26 seconds</span>');
  } else if (loading) {
    stats.push('<span>reading the stored comparison</span>');
  } else if (data?.ok) {
    const items = data.items || [];
    const tone = data.toneShifts || [];
    stats.push(`<span><b>${items.length}</b> movements</span>`);
    if (tone.length) stats.push('<span class="sep">·</span>', `<span><b>${tone.length}</b> tone shift${tone.length === 1 ? '' : 's'}</span>`);
    if (entry.source === 'recorded') {
      // The capture time, never a relative phrase: this is a stored result.
      if (entry.capturedAt) stats.push('<span class="sep">·</span>', `<span>recorded ${esc(fmtDateTime(entry.capturedAt))}</span>`);
      if (entry.model) stats.push('<span class="sep">·</span>', `<span class="mono">${esc(entry.model)}</span>`);
    } else {
      if (data.reviewed) stats.push('<span class="sep">·</span>', `<span><b>${data.reviewed.filingCandidates}</b> filed and <b>${data.reviewed.callCandidates}</b> call sentences read</span>`);
      if (entry.ms) stats.push('<span class="sep">·</span>', `<span>${esc(fmtMs(entry.ms))}</span>`);
    }
  }

  const running = loading && live;
  const label = running ? '<span class="btn__spin"></span>Running…' : data?.ok ? 'Re-run live' : 'Run live';

  return `<div class="kicker">
      <div class="kicker__meta">
        <span>Guidance audit</span>
        ${meta.map((m) => `<span class="sep">·</span><span>${m}</span>`).join('')}
      </div>
      <div class="kicker__actions">
        <a class="btn btn--secondary" href="#/c/${esc(ticker)}/documents">Documents</a>
        <button class="btn" type="button" data-action="compare-run" ${running ? 'disabled' : ''} title="Calls the model now; the stored comparison stays if it fails">${label}</button>
      </div>
    </div>
    <h1 class="view-title">${esc(shortName(company?.name || ticker))}</h1>
    <p class="lede">${lede}</p>
    ${stats.length ? `<div class="statline">${stats.join('')}</div>` : ''}`;
}

// A failed live re-run keeps the stored comparison on screen and says plainly
// what happened, so the reader is never left with an empty panel or the idea
// that the findings in front of them came from the call that just failed.
function liveFailure(entry) {
  const err = entry?.liveError;
  if (!err) return '';
  const message = err?.message || 'The live model did not answer.';
  return `<div class="notice">${icon('alert', 'icon--sm')}<div><b>The live re-run did not finish.</b> ${esc(message)} The comparison below is the one recorded${entry.capturedAt ? ` on ${esc(fmtDateTime(entry.capturedAt))}` : ''}; it is unchanged.</div></div>`;
}

function quietLine(data) {
  if (!data?.ok) return '';
  if (data.notFound?.length) {
    return `<p class="quiet">Not in this corpus: ${esc(data.notFound.join('; ').toLowerCase())}.</p>`;
  }
  if (!data.filedGuidanceFound) {
    return '<p class="quiet">No quantitative forward guidance in the filed documents, so every movement below cites the call only.</p>';
  }
  return '';
}

function filters(items) {
  const counts = new Map();
  for (const item of items) counts.set(item.direction, (counts.get(item.direction) || 0) + 1);
  const present = DIRECTION_ORDER.filter((d) => counts.has(d));

  const segment = (value, label, count) => `<button class="seg__item${state.filters.direction === value ? ' is-on' : ''}" type="button" data-action="filter-direction" data-direction="${esc(value)}" aria-pressed="${state.filters.direction === value}">${esc(label)}<span class="seg__n">${count}</span></button>`;

  return `<div class="filters">
    <div class="seg" role="group" aria-label="Filter by movement">
      ${segment('all', 'All', items.length)}
      ${present.map((d) => segment(d, directionLabel(d), counts.get(d))).join('')}
    </div>
    <span class="filterbar__spacer"></span>
    <input class="filter-text" id="filter-text" type="search" placeholder="Filter findings" value="${esc(state.filters.text)}" aria-label="Filter findings by text" />
  </div>`;
}

function findingRow(item) {
  const tone = mvClass(item.direction);
  return `<section class="finding">
    <div class="fh"><h2>${esc(item.metric)}</h2>${movement(item.direction)}</div>
    <div class="gd ${tone}"><span class="gd__k">guided</span><span class="gd__v">${esc(item.guidanceStated)}</span></div>
    <div class="pair">
      <div>${quoteBlock(item.filing, 'filed')}</div>
      <div>${quoteBlock(item.call, 'call')}</div>
    </div>
  </section>`;
}

function toneRow(shift) {
  return `<section class="finding">
    <div class="fh"><h2>${esc(shift.topic)}</h2><span class="mv mv--reaffirmed">tone shift</span></div>
    <div class="pair">
      <div>${quoteBlock(shift.filing, 'filed')}</div>
      <div>${quoteBlock(shift.call, 'call')}</div>
    </div>
  </section>`;
}

function findingsHtml(items) {
  const { direction, text } = state.filters;
  const needle = text.trim().toLowerCase();
  const visible = items.filter((item) => {
    if (direction !== 'all' && item.direction !== direction) return false;
    if (!needle) return true;
    return [item.metric, item.guidanceStated].some((v) => String(v || '').toLowerCase().includes(needle));
  });

  if (!visible.length) {
    return emptyState({
      title: 'No movements match',
      text: 'Clear the filter to see every movement in this comparison.',
      action: '<button class="btn btn--secondary" type="button" data-action="filter-reset">Clear the filter</button>',
    });
  }
  return `<div class="findings">${visible.map(findingRow).join('')}</div>`;
}

function renderFindings() {
  const host = document.getElementById('findings');
  if (!host) return;
  const items = state.compare[state.ticker]?.data?.items || [];
  host.innerHTML = findingsHtml(items);
}

export function renderCompare() {
  stopTimer();
  const host = document.getElementById('view');
  if (!host) return;

  const ticker = state.ticker;
  const company = state.companies.find((c) => c.ticker === ticker);
  const entry = state.compare[ticker] || { status: 'idle' };

  let body = '';

  if (entry.status === 'loading' || entry.status === 'idle') {
    body = skeletonFindings(3);
  } else if (entry.status === 'blocked') {
    body = `<div class="notice">${icon('alert', 'icon--sm')}<div><b>No API key on the server.</b> Add <span class="mono">GEMINI_API_KEY</span> to the project's environment variables and redeploy. The corpus, the documents and every citation work without it.</div></div>
      ${emptyState({ title: 'This step needs the model', text: 'The comparison asks the model to pair the filed guidance with the call.', action: `<a class="btn btn--secondary" href="#/c/${esc(ticker)}/documents">See the documents</a>` })}`;
  } else if (entry.status === 'error') {
    body = errorCard(entry.error, { retryAction: 'compare-run', retryLabel: 'Try again' });
  } else if (entry.data && entry.data.ok === false) {
    body = `${emptyState({
      title: 'Nothing to report for this company',
      text: entry.data.message || 'The comparison produced nothing that could be tied to a sentence in the corpus. That is the designed behaviour.',
      action: '<button class="btn btn--secondary" type="button" data-action="compare-run">Try again</button>',
    })}`;
  } else if (entry.data && entry.data.ok) {
    const data = entry.data;
    const items = data.items || [];
    const toneShifts = data.toneShifts || [];
    const tokens = data.usage?.total_tokens ? `${fmtInt(data.usage.total_tokens)} tokens` : '';

    body = `${liveFailure(entry)}${quietLine(data)}
      ${filters(items)}
      <div id="findings">${findingsHtml(items)}</div>
      ${toneShifts.length ? `<div class="tone"><div class="tone__label">Tone shifts</div>${toneShifts.map(toneRow).join('')}</div>` : ''}
      <div class="docline">
        ${documentsLine(data.sources)}
        <div class="run">${
          entry.source === 'recorded'
            ? `recorded ${esc(fmtDateTime(entry.capturedAt))}${entry.model ? ` · ${esc(entry.model)}` : ''}${tokens ? ` · ${esc(tokens)}` : ''} · not a live call`
            : `${esc(data.model || 'model')}${entry.ms ? ` · ${esc(fmtMs(entry.ms))}` : ''}${tokens ? ` · ${esc(tokens)}` : ''}${entry.at ? ` · run ${esc(timeAgo(entry.at))}` : ''}`
        }</div>
        <div>Public filings only. Every quotation is resolved from the stored sentence; nothing is paraphrased.</div>
      </div>`;
  }

  host.innerHTML = `<article>${header(company, ticker, entry)}${body}</article>`;

  if (entry.status === 'loading' && entry.source === 'live') startTimer(entry.startedAt || Date.now());

  const input = document.getElementById('filter-text');
  if (input) {
    input.addEventListener('input', (event) => setFilter({ text: event.target.value }));
  }
}

export function rerenderFindings() {
  renderFindings();
}

export { runCompare };
