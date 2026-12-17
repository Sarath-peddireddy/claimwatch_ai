// Entry point: wire the shell, the router and the events, then load the corpus.

import {
  state, load, subscribe, applyRoute, runCompare, setFilter, toggleTheme,
  setSidebar, saveCurrentAsk, showAskFromHistory, resetAsk, loadSaved, runAsk,
} from './store.js';
import { renderSidebar } from './sidebar.js';
import { renderWorkspace } from './views/workspace.js';
import { rerenderFindings } from './views/compare.js';
import { renderAsk, openAsk, closeAsk, submitAsk } from './views/ask.js';
import { initPalette, openPalette, close as closePalette, isPaletteOpen } from './palette.js';
import { copyText } from './util.js';
import { toast, syncAskBar } from './ui.js';

function syncChrome() {
  const app = document.getElementById('app');
  if (!app) return;
  app.dataset.sidebar = state.sidebarOpen ? 'open' : 'closed';
}

function renderAll() {
  renderSidebar();
  renderWorkspace();
  renderAsk();
  syncChrome();
  syncAskBar();
}

function handleScope(scope) {
  switch (scope) {
    case 'all':
      renderAll();
      break;
    case 'chrome':
      renderSidebar();
      syncChrome();
      break;
    case 'workspace':
      renderWorkspace();
      break;
    case 'findings':
      rerenderFindings();
      break;
    case 'ask':
      renderAsk();
      break;
    default:
      break;
  }
}

function onAction(event) {
  const node = event.target.closest('[data-action]');
  if (!node) return;

  switch (node.dataset.action) {
    case 'compare-run':
      runCompare(state.ticker);
      break;
    case 'filter-direction':
      setFilter({ direction: node.dataset.direction });
      document.querySelectorAll('[data-action="filter-direction"]').forEach((chip) => {
        const on = chip.dataset.direction === node.dataset.direction;
        chip.classList.toggle('is-on', on);
        chip.setAttribute('aria-pressed', String(on));
      });
      break;
    case 'filter-reset':
      setFilter({ direction: 'all', text: '' });
      renderWorkspace();
      break;
    case 'copy-cite':
    case 'copy-answer':
      copyText(node.dataset.copy || '').then((ok) => toast(ok ? 'Copied' : 'Could not copy', ok ? 'check' : 'alert'));
      break;
    case 'theme-toggle':
      toggleTheme();
      break;
    case 'sidebar-toggle':
      setSidebar(!state.sidebarOpen);
      break;
    case 'sidebar-close':
      setSidebar(false);
      break;
    case 'palette-open':
      openPalette();
      break;
    case 'ask-open':
      openAsk();
      break;
    case 'ask-close':
      closeAsk();
      break;
    case 'ask-example': {
      const input = document.getElementById('ask-input');
      if (input) input.value = node.dataset.q || '';
      submitAsk();
      break;
    }
    case 'ask-retry':
      submitAsk();
      break;
    case 'ask-reset':
      resetAsk();
      document.getElementById('ask-input')?.focus();
      break;
    case 'ask-save': {
      const result = saveCurrentAsk();
      toast(result.ok ? (result.duplicate ? 'Already pinned' : 'Pinned') : 'Nothing to pin', result.ok ? 'pin' : 'alert');
      break;
    }
    case 'history-open':
      showAskFromHistory(Number(node.dataset.index));
      break;
    case 'boot-retry':
      window.location.reload();
      break;
    default:
      break;
  }
}

function bindEvents() {
  document.addEventListener('click', (event) => {
    if (event.target.closest('[data-mobile-tab]')) return;
    if (event.target.id === 'ask-overlay') {
      closeAsk();
      return;
    }
    onAction(event);
  });

  document.getElementById('scrim')?.addEventListener('click', () => setSidebar(false));

  document.addEventListener('submit', (event) => {
    if (event.target.id === 'ask-form') {
      event.preventDefault();
      submitAsk();
      return;
    }
    if (event.target.id === 'askbar-form') {
      event.preventDefault();
      const input = document.getElementById('askbar-input');
      const question = input ? input.value.trim() : '';
      if (!question) return;
      input.value = '';
      syncAskBar();
      runAsk(question);
    }
  });

  document.addEventListener('input', (event) => {
    if (event.target.id === 'askbar-input' || event.target.id === 'ask-input') syncAskBar();
  });

  document.addEventListener('keydown', (event) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName) || event.target.isContentEditable;

    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      if (isPaletteOpen()) closePalette();
      else openPalette();
      return;
    }

    if (event.key === 'Escape') {
      if (isPaletteOpen()) { closePalette(); return; }
      if (state.askOpen) { closeAsk(); return; }
      if (state.sidebarOpen) setSidebar(false);
      return;
    }

    if (!typing && event.key === '/') {
      event.preventDefault();
      openAsk();
    }
  });

  window.addEventListener('hashchange', () => {
    applyRoute();
    renderWorkspace();
    setSidebar(false);
  });

  window.addEventListener('resize', syncChrome);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && state.route.name === 'compare' && state.ticker) renderWorkspace();
  });
}

function boot() {
  loadSaved();
  initPalette();
  bindEvents();
  subscribe(handleScope);
  applyRoute();
  renderAll();
  load();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
