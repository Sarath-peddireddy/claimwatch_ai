// Centre panel, "guidance movements": one row per movement. A row opens its
// cited sentences in the evidence panel; nothing here is model prose that
// pretends to be a quote.

import { state, runCompare } from '../store.js';
import {
  esc, icon, fmtMs, fmtDateTime, directionLabel, movement,
  shortName, firstSentence, timeAgo, recordingFreshness, highlightNumbers, excerptAround,
} from '../util.js';
import { emptyState, errorCard } from '../ui.js';

let timer = null;
let freshnessTimer = null;

function stopTimer() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

function stopFreshnessTimer() {
  if (freshnessTimer) {
    clearTimeout(freshnessTimer);
    freshnessTimer = null;
  }
}

function scheduleFreshnessRefresh(entry, ticker) {
  stopFreshnessTimer();
  if (!entry?.data?.ok || !entry.capturedAt) return;
  const freshness = recordingFreshness(entry.capturedAt);
  if (freshness.stale || !freshness.msUntilStale) return;
  const capturedAt = entry.capturedAt;
  freshnessTimer = setTimeout(() => {
    const current = state.compare[ticker];
    if (state.route.name === 'compare' && state.ticker === ticker && current?.capturedAt === capturedAt) renderCompare();
  }, freshness.msUntilStale + 25);
  if (typeof freshnessTimer.unref === 'function') freshnessTimer.unref();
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

// Stale is a tag in the stamp line, not a banner. The full sentence is on hover
// and read by screen readers.
function staleTag(entry) {
  const freshness = recordingFreshness(entry.capturedAt);
  if (!freshness.stale) return '';
  const recordedAt = freshness.timestamp ? fmtDateTime(entry.capturedAt) : 'an unknown time';
  const text = `This comparison is outside its three-day freshness window. Recorded ${recordedAt}. Re-run live refreshes it.`;
  return `<span class="tag tag--stale notice--stale" title="${esc(text)}">stale<span class="sr-only">: ${esc(text)}</span></span>`;
}

// A failed live re-run keeps the stored comparison on screen and says plainly
// what happened, so nothing on screen reads as if it came from the failed call.
function liveFailure(entry) {
  const err = entry?.liveError;
  if (!err) return '';
  const message = err?.message || 'The live model did not answer.';
  return `<div class="notice notice--live" role="alert">${icon('alert', 'icon--sm')}<div><b>Live re-run failed.</b> ${esc(message)} Showing the recorded result.</div></div>`;
}

function stamp(entry, data) {
  const parts = [];
  const running = entry?.status === 'loading' && entry?.source === 'live';
  const recorded = entry?.source === 'recorded' || (running && entry?.capturedAt && data);
  // For a recorded comparison the model and capture time are kept off the
  // screen and left in the line's tooltip.
  const when = recorded && entry.capturedAt ? ` title="Recorded ${esc(fmtDateTime(entry.capturedAt))}${(entry.model || data?.model) ? ` with ${esc(entry.model || data.model)}` : ''}"` : '';
  if (data?.period) parts.push(`<b>${esc(data.period)}</b>`);
  if (recorded) {
    const stale = staleTag(entry);
    if (stale) parts.push(stale);
  } else if (entry?.source === 'live' && data) {
    if (data.model) parts.push(`<span>${esc(data.model)}</span>`);
    parts.push(`<span>live call${entry.ms ? `, ${esc(fmtMs(entry.ms))}` : ''}${entry.at ? `, ${esc(timeAgo(entry.at))}` : ''}</span>`);
    parts.push('<span class="tag tag--live">live</span>');
  }
  if (running) parts.push(`<span class="tag tag--live">live re-run in progress <span id="compare-timer">0s</span></span>`);
  return parts.length || when ? `<div class="statline"${when}>${parts.join('<span class="sep" aria-hidden="true">·</span>')}</div>` : '';
}

function header(company, ticker, entry) {
  const data = entry?.data && entry.data.ok ? entry.data : null;
  const running = entry?.status === 'loading' && entry?.source === 'live';

  let summary = '';
  if (data) summary = firstSentence(data.summary);
  else if (entry?.status === 'loading') summary = running ? 'Reading the filing, the press release and the call, live.' : 'Opening the recorded comparison.';
  else if (entry?.status === 'missing_recording') summary = 'No saved comparison yet. Opening a company never calls the model.';
  else if (entry?.status === 'error') summary = 'The live comparison did not complete. The reason the server gave is below.';
  else if (entry?.data && entry.data.ok === false) summary = entry.data.message || 'No finding could be tied to a sentence in the corpus.';

  const label = running ? '<span class="btn__spin" aria-hidden="true"></span>Running…' : data ? 'Re-run live' : 'Run live';
  const title = data
    ? 'One live model call now. The recorded result stays on screen if it fails.'
    : 'Run a live comparison. Opening a company only reads its saved result.';

  return `<header class="ch">
    <div class="ch__row">
      <h1 class="ch__title">${esc(shortName(company?.name || ticker))}<span class="tk">${esc(ticker)}</span></h1>
      <div class="ch__actions">
        <button class="btn btn--secondary" type="button" data-action="compare-run" ${running ? 'disabled' : ''} title="${esc(title)}">${label}</button>
      </div>
    </div>
    ${stamp(entry, data)}
    ${summary ? `<p class="summary">${esc(summary)}</p>` : ''}
  </header>`;
}

const quoteCell = (citation, side) => citation
  ? `<div class="clamp" title="${esc(citation.quote)}">${highlightNumbers(excerptAround(citation.quote))}</div>`
  : `<span class="none" title="${side === 'filed' ? 'Not in the filed documents' : 'Not on the call'}">—</span><span class="sr-only">${side === 'filed' ? 'not in the filed documents' : 'not on the call'}</span>`;

const SIDES = { both: 'both', filed: 'filed', call: 'call', none: '—' };
const sidesCell = (item) => {
  const side = item?.filing && item?.call ? 'both' : item?.filing ? 'filed' : item?.call ? 'call' : 'none';
  return `<span class="sidecell">${SIDES[side]}</span>`;
};

function isSelected(kind, index) {
  return state.selection?.kind === kind && state.selection.index === index;
}

function movementRow(item, index) {
  const selected = isSelected('item', index);
  return `<tr class="finding${selected ? ' is-selected' : ''}" data-kind="item" data-index="${index}">
    <th scope="row">
      <button class="rowbtn" type="button" data-action="evidence-open" data-kind="item" data-index="${index}" aria-pressed="${selected}" aria-label="${esc(`${item.metric}, ${directionLabel(item.direction)}. Show the evidence`)}">${esc(item.metric)}</button>
    </th>
    <td class="q">${quoteCell(item.filing, 'filed')}</td>
    <td class="q">${quoteCell(item.call, 'call')}</td>
    <td>${movement(item.direction)}</td>
    <td>${sidesCell(item)}</td>
  </tr>`;
}

function toneRow(shift, index) {
  const selected = isSelected('tone', index);
  return `<tr class="${selected ? 'is-selected' : ''}" data-kind="tone" data-index="${index}">
    <th scope="row"><button class="rowbtn" type="button" data-action="evidence-open" data-kind="tone" data-index="${index}" aria-pressed="${selected}" aria-label="${esc(`Tone shift: ${shift.topic}. Show the evidence`)}">${esc(shift.topic)}</button></th>
    <td class="q">${quoteCell(shift.filing, 'filed')}</td>
    <td class="q">${quoteCell(shift.call, 'call')}</td>
    <td><span class="mv mv--unclear">tone</span></td>
    <td>${sidesCell(shift)}</td>
  </tr>`;
}

const colgroup = `<colgroup><col class="c-metric" /><col class="c-filed" /><col class="c-call" /><col class="c-dir" /><col class="c-sides" /></colgroup>`;
const thead = (first) => `<thead><tr><th scope="col">${first}</th><th scope="col">Filed says</th><th scope="col">Call says</th><th scope="col">Direction</th><th scope="col">Sides</th></tr></thead>`;

function findingsRows(items) {
  return items.map((item, index) => movementRow(item, index)).join('');
}

function renderFindings() {
  const host = document.getElementById('findings');
  if (!host) return;
  const items = state.compare[state.ticker]?.data?.items || [];
  host.innerHTML = findingsRows(items);
}

function skeletonTable(rows = 3) {
  const line = (w) => `<div class="skeleton sk-line" style="width:${w}%"></div>`;
  return `<div class="tablewrap" aria-hidden="true"><table class="mt">${colgroup}${thead('Metric')}<tbody>${Array.from({ length: rows }, () => `<tr><td>${line(80)}${line(50)}</td><td>${line(95)}${line(70)}</td><td>${line(90)}${line(60)}</td><td>${line(70)}</td><td>${line(60)}</td></tr>`).join('')}</tbody></table></div>`;
}

const noFiledGuidance = () => `<div class="empty empty--filed" role="note">
    <p class="empty__title">No quantitative guidance in the filed documents, nothing to cite.</p>
  </div>`;

function tableHtml(data) {
  const items = data.items || [];
  const toneShifts = data.toneShifts || [];

  const movements = items.length
    ? `<div class="tablewrap"><table class="mt" aria-label="Guidance movements">${colgroup}${thead('Metric')}<tbody id="findings">${findingsRows(items)}</tbody></table></div>`
    : data.filedGuidanceFound
      ? emptyState({ title: 'No movements', text: 'Nothing could be tied to a cited sentence.' })
      : '';

  const tone = toneShifts.length
    ? `<h2 class="subhead">Tone shifts</h2>
      <div class="tablewrap"><table class="mt" aria-label="Tone shifts">${colgroup}${thead('Topic')}<tbody id="tone-rows">${toneShifts.map(toneRow).join('')}</tbody></table></div>`
    : '';

  return `${data.filedGuidanceFound === false ? noFiledGuidance() : ''}${movements}${tone}`;
}

export function renderCompare() {
  stopTimer();
  stopFreshnessTimer();
  const host = document.getElementById('view');
  if (!host) return;

  const ticker = state.ticker;
  const company = state.companies.find((c) => c.ticker === ticker);
  const entry = state.compare[ticker] || { status: 'idle' };
  const running = entry.status === 'loading' && entry.source === 'live';

  let body = '';
  if (entry.data && entry.data.ok && (entry.status === 'recorded' || entry.status === 'ready' || running)) {
    body = `${liveFailure(entry)}${tableHtml(entry.data)}`;
  } else if (entry.status === 'loading' || entry.status === 'idle') {
    body = skeletonTable(3);
  } else if (entry.status === 'missing_recording') {
    body = emptyState({
      title: 'No saved comparison yet',
      text: 'This company is not cached yet. Opening it will not make a model call. Use Run live only when you want to create a comparison now.',
    });
  } else if (entry.status === 'error') {
    body = errorCard(entry.error, { retryAction: 'compare-run', retryLabel: 'Try again' });
  } else if (entry.data && entry.data.ok === false) {
    body = emptyState({
      title: 'Nothing to report for this company',
      text: entry.data.message || 'The comparison produced nothing that could be tied to a sentence in the corpus. That is the designed behaviour.',
      action: '<button class="btn btn--secondary" type="button" data-action="compare-run">Try again</button>',
    });
  }

  host.innerHTML = `<article>${header(company, ticker, entry)}${body}</article>`;
  scheduleFreshnessRefresh(entry, ticker);

  if (running) startTimer(entry.startedAt || Date.now());

}

export function rerenderFindings() {
  renderFindings();
}

export { runCompare };
