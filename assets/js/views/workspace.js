// Routes the centre panel to a view. One place to add a screen.

import { state } from '../store.js';
import { errorCard } from '../ui.js';
import { renderCompare } from './compare.js';
import { renderWelcome } from './welcome.js';
import { renderDocuments } from './documents.js';
import { renderEvals } from './evals.js';

const LABELS = { compare: 'Guidance movements', documents: 'Documents', evals: 'Evals', welcome: 'Guidance movements' };

export function renderWorkspace() {
  const host = document.getElementById('view');
  if (!host) return;

  const label = document.getElementById('centre-label');
  if (label) label.textContent = LABELS[state.route.name] || LABELS.welcome;

  if (state.bootError) {
    host.innerHTML = errorCard(state.bootError, { retryAction: 'boot-retry', retryLabel: 'Reload' });
    return;
  }

  if (state.route.name === 'evals') {
    renderEvals();
    return;
  }

  if (!state.booted) {
    host.innerHTML = `<div class="skeleton sk-line" style="width:120px"></div>
      <div class="skeleton" style="width:280px;height:22px;margin:12px 0 18px"></div>
      <div class="skeleton" style="height:160px"></div>`;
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
