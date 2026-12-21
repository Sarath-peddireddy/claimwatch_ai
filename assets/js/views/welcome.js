// Landing, before a company is chosen: what the three panels do.

import { state } from '../store.js';
import { esc, shortName } from '../util.js';

export function renderWelcome() {
  const host = document.getElementById('view');
  if (!host) return;
  const first = state.companies[0];

  host.innerHTML = `<article class="welcome">
    <h1>What a company filed, next to what it said on the call.</h1>
    <p>Claimwatch pairs the forward guidance in a 10-Q and the earnings press release with the same guidance on the earnings call, and marks where it moved.</p>
    <ol>
      <li><b>Coverage, on the left.</b> Five companies, one quarter each, three documents per company. The dot says whether the saved comparison is fresh, stale, or from a live run.</li>
      <li><b>Movements, in the centre.</b> One row per guidance item: what was filed, what was said, and the direction.</li>
      <li><b>Evidence, on the right.</b> Open a row to read the exact sentences it cites, with the document, location and sentence id.</li>
    </ol>
    ${first ? `<a class="btn" href="#/c/${esc(first.ticker)}/compare">Start with ${esc(shortName(first.name))}</a>` : ''}
  </article>`;
}
