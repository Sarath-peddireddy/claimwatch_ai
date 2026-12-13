// Routes to a view. One place to add a screen.

import { state } from '../store.js';
import { errorCard, skeletonFindings } from '../ui.js';
import { renderCompare } from './compare.js';
import { renderWelcome } from './welcome.js';
import { renderDocuments } from './documents.js';

export function renderWorkspace() {
  const host = document.getElementById('view');
  if (!host) return;

  if (state.bootError) {
    host.innerHTML = errorCard(state.bootError, { retryAction: 'boot-retry', retryLabel: 'Reload' });
    return;
  }

  if (!state.booted) {
    host.innerHTML = `<div class="skeleton sk-line" style="width:120px"></div>
      <div class="skeleton" style="width:280px;height:26px;margin:12px 0 18px"></div>
      ${skeletonFindings(2)}`;
    return;
  }

  if (state.route.name === 'documents' && state.ticker) {
    renderDocuments();
    return;
  }

  if (state.route.name === 'compare' && state.ticker) {
    renderCompare();
    return;
  }

  renderWelcome();
}
