// Right panel, "evidence": the exact cited sentence(s) for the selected row or
// citation chip. Filed sentence on top, call sentence below. Every sentence
// shown here is the stored corpus sentence the server resolved from an id.

import { state } from '../store.js';
import { esc, icon, fmtDate, citationText, highlightNumbers, locatorText, movement, sideOfCitation, reportLink, figureSpan } from '../util.js';

function card(citation, side) {
  if (!citation) {
    return `<section class="ev ev--missing" aria-label="${side === 'filed' ? 'Filed' : 'Call'} evidence">
      <div class="ev__side">${side === 'filed' ? 'Filed' : 'Call'}</div>
      ${side === 'filed' ? 'Nothing in the filed documents.' : 'Nothing on the call.'}
    </section>`;
  }
  // Opening the report lands on the cited figure: a text-fragment highlight in
  // HTML filings; in a PDF, the page, with the figure copied for Ctrl+F.
  const link = reportLink(citation);
  const figure = figureSpan(citation.quote)?.text || '';
  const isPdf = Boolean(citation.page);
  const openAttrs = `data-action="open-report"${isPdf && figure ? ` data-copy="${esc(figure)}"` : ''}`;
  const openLabel = isPdf
    ? `Open page ${citation.page} of the transcript`
    : figure ? `Open in the ${side === 'filed' ? 'report' : 'transcript'}, highlighting ${figure}` : 'Open in the report';
  const openTitle = isPdf ? `Opens page ${citation.page}; the figure is copied so you can find it with Ctrl+F` : 'Opens the original report with this figure highlighted';
  const pdfNote = isPdf && figure
    ? `<p class="ev__pdfnote">PDF viewers can't highlight from a link, so opening it copies “${esc(figure)}”. Press Ctrl+F and paste.</p>`
    : '';
  return `<section class="ev" aria-label="${side === 'filed' ? 'Filed' : 'Call'} evidence">
    <div class="ev__side"><b>${side === 'filed' ? 'Filed' : 'Call'}</b></div>
    <a class="ev__quotelink" href="${esc(link)}" target="_blank" rel="noopener" ${openAttrs} title="${esc(openTitle)}"><blockquote class="ev__quote">${highlightNumbers(citation.quote)}</blockquote></a>
    <a class="ev__open" href="${esc(link)}" target="_blank" rel="noopener" ${openAttrs}>${icon('external', 'icon--sm')}<span>${esc(openLabel)}</span><span class="sr-only"> (new tab)</span></a>
    ${pdfNote}
    <div class="ev__meta">
      <span>${esc(citation.form || '')} · ${esc(fmtDate(citation.filingDate))} · ${esc(locatorText(citation))}</span>
      <span class="ev__id"><span class="mono">${esc(citation.sentenceId || '')}</span>
        <button type="button" data-action="copy-cite" data-copy="${esc(citationText(citation))}" aria-label="Copy the citation" title="Copy the citation">${icon('copy', 'icon--sm')}</button>
      </span>
    </div>
  </section>`;
}

function howTo() {
  return `<div class="howto">
    <p class="howto__lead">Select a row to see the sentences it cites.</p>
    <p>Every row cites stored sentences from the filing or the call. Ids are resolved server-side, so the model can't write quote text.</p>
    <p class="howto__keys"><kbd class="kbd">↑</kbd><kbd class="kbd">↓</kbd> move <kbd class="kbd">↵</kbd> open <kbd class="kbd">Esc</kbd> close <kbd class="kbd">/</kbd> ask</p>
  </div>`;
}

function evalsHowTo() {
  return `<div class="howto">
    <p class="howto__lead">How to read the evals</p>
    <p>Each tile is k/n from the results file with its 95% interval. The bar marks the interval; read it, not the percentage.</p>
    <p>Strict means the direction and the evidence sides were also right.</p>
  </div>`;
}

function itemEvidence(item, kind) {
  const title = kind === 'tone' ? item.topic : item.metric;
  const chip = kind === 'tone' ? '<span class="mv mv--unclear">tone shift</span>' : movement(item.direction);
  const note = kind === 'tone' ? item.note || item.detail || '' : item.detail || '';
  return `<div class="ev-head">
      <h2 class="ev-head__title">${esc(title)}</h2>
      <div class="ev-head__meta">${chip}${item.guidanceStated ? `<span class="ev-head__g">${esc(item.guidanceStated)}</span>` : ''}</div>
    </div>
    ${card(item.filing, 'filed')}
    ${card(item.call, 'call')}
    ${note ? `<p class="ev-note" title="Model prose, not checked against the sentences">${esc(note)}</p>` : ''}`;
}

function citeEvidence(citation) {
  const side = sideOfCitation(citation);
  return `<div class="ev-head">
      <h2 class="ev-head__title">${esc(state.ask.question || 'Answer citation')}</h2>
    </div>
    ${card(citation, side)}`;
}

function selected() {
  const sel = state.selection;
  if (!sel) return null;
  if (sel.kind === 'cite') {
    const citation = state.ask.data?.citations?.[sel.index];
    return citation ? { kind: 'cite', citation } : null;
  }
  const data = state.compare[state.ticker]?.data;
  if (!data?.ok || state.route.name !== 'compare') return null;
  const list = sel.kind === 'tone' ? data.toneShifts : data.items;
  const item = list?.[sel.index];
  return item ? { kind: sel.kind, item } : null;
}

// Keep the selected row and chip marked without re-rendering the table.
function syncMarks() {
  const sel = state.selection;
  document.querySelectorAll('.mt tbody tr[data-kind]').forEach((row) => {
    const on = Boolean(sel && row.dataset.kind === sel.kind && Number(row.dataset.index) === sel.index);
    row.classList.toggle('is-selected', on);
    row.querySelector('.rowbtn')?.setAttribute('aria-pressed', String(on));
  });
  document.querySelectorAll('.cite-chip').forEach((chip) => {
    const on = Boolean(sel && sel.kind === 'cite' && Number(chip.dataset.index) === sel.index);
    chip.classList.toggle('is-selected', on);
    chip.setAttribute('aria-pressed', String(on));
  });
}

export function renderEvidence() {
  const host = document.getElementById('evidence');
  if (!host) return;
  const current = selected();
  const close = document.getElementById('evidence-close');
  if (close) close.hidden = !current;

  if (!current) host.innerHTML = state.route.name === 'evals' ? evalsHowTo() : howTo();
  else if (current.kind === 'cite') host.innerHTML = citeEvidence(current.citation);
  else host.innerHTML = itemEvidence(current.item, current.kind);

  host.parentElement?.scrollTo?.({ top: 0 });
  syncMarks();
}

export const hasEvidence = () => Boolean(selected());
