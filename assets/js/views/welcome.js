// Landing: what this is, and the coverage you can open. Hairline rows, no cards.

import { state } from '../store.js';
import { esc, fmtInt, shortName } from '../util.js';

const DOC_MIX = { filing: '10-Q', press_release: '8-K', call: 'call' };

export function renderWelcome() {
  const host = document.getElementById('view');
  if (!host) return;
  const { companies, corpus } = state;

  const rows = companies.map((company) => {
    const mix = (company.documents || []).map((d) => DOC_MIX[d.role] || d.role).join(' · ');
    return `<a class="cov-row" href="#/c/${esc(company.ticker)}/compare">
      <span class="tk">${esc(company.ticker)}</span>
      <span>${esc(shortName(company.name))}</span>
      <span class="mix">${esc(mix)}</span>
      <span class="go">open</span>
    </a>`;
  }).join('');

  host.innerHTML = `<article class="welcome">
    <h1>What a company filed, next to what it said on the call.</h1>
    <p class="lede">Claimwatch pairs the forward guidance in a 10-Q and earnings press release with the same guidance on the earnings call, marks where the story moved, and shows both sentences verbatim.</p>
    <div class="statline">
      <span><b>${companies.length || 5}</b> companies</span><span class="sep">·</span>
      <span><b>${fmtInt(corpus?.documents || 15)}</b> documents</span><span class="sep">·</span>
      <span><b>${fmtInt(corpus?.sentences || 6541)}</b> citable sentences</span><span class="sep">·</span>
      <span>public filings only</span>
    </div>

    <div class="coverage">${rows}</div>

    <div class="steps">
      <div class="step"><b>1</b><span>Pick a company. One quarter, three documents: the filing, the press release and the call.</span></div>
      <div class="step"><b>2</b><span>Read the movements. Filed and call sentences sit side by side, the movement labelled between them.</span></div>
      <div class="step"><b>3</b><span>Ask a follow-up. Answers cite the sentence they used, and refuse when the corpus does not cover the question.</span></div>
    </div>
  </article>`;
}
