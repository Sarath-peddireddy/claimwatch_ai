// Documents: exactly what the corpus holds for this company.

import { state } from '../store.js';
import { esc, fmtDate, shortName, icon } from '../util.js';
import { emptyState } from '../ui.js';

export function renderDocuments() {
  const host = document.getElementById('view');
  if (!host) return;

  const ticker = state.ticker;
  const company = state.companies.find((c) => c.ticker === ticker);
  const docs = company?.documents || [];

  const rows = docs.map((doc) => `<a class="doc-row" href="${esc(doc.sourceUrl)}" target="_blank" rel="noopener">
      <span class="doc-row__role">${esc(doc.roleLabel || doc.role)}</span>
      <span>
        <span class="doc-row__title">${esc(doc.title)}</span>
        <span class="doc-row__meta">${esc(doc.form)} · filed ${esc(fmtDate(doc.filingDate))} · ${doc.hasPageNumbers ? 'page numbers in citations' : 'section and paragraph citations'}</span>
      </span>
      <span class="doc-row__go">${icon('chevron', 'icon--sm')}</span>
    </a>`).join('');

  host.innerHTML = `<article>
    <div class="kicker">
      <div class="kicker__meta"><span>Documents</span><span class="sep">·</span><span>${esc(shortName(company?.name || ticker))}</span></div>
      <div class="kicker__actions"><a class="btn btn--secondary" href="#/c/${esc(ticker)}/compare">Guidance audit</a></div>
    </div>
    <h1 class="view-title">${esc(shortName(company?.name || ticker))}</h1>
    <p class="lede">The ${docs.length} source documents this corpus holds. Every citation on the audit page resolves to a sentence inside one of them.</p>
    ${docs.length ? `<div class="doclist">${rows}</div>` : emptyState({ title: 'No documents for this company', text: 'Coverage is loaded from the corpus at request time.' })}
    <div class="docline">
      <div>PDF transcripts carry a page number, so a citation links to <span class="mono">#page=N</span>. HTML filings have no page numbers, so a citation carries the section and paragraph, and the link highlights the sentence.</div>
      <div>The corpus is fetched at build time and committed, so this page never calls EDGAR at request time.</div>
    </div>
  </article>`;
}
