// Entry point: wire the three panels, the router and the events, then load
// the corpus. Opening a company reads its recording; nothing here calls the
// model unless the reader presses Re-run live or asks a question.

import {
  state, load, subscribe, applyRoute, runCompare, setFilter, toggleTheme,
  setSidebar, resetAsk, loadSaved, runAsk, setSelection, ensureEvals,
} from './store.js';
import { renderSidebar } from './sidebar.js';
import { renderWorkspace } from './views/workspace.js';
import { rerenderFindings } from './views/compare.js';
import { renderAsk, openAsk, submitAsk } from './views/ask.js';
import { renderEvidence } from './views/evidence.js';
import { initPalette, openPalette, close as closePalette, isPaletteOpen } from './palette.js';
import { copyText } from './util.js';
import { toast, syncAskBar } from './ui.js';

// Re-rendering the sidebar replaces its links; put keyboard focus back on the
// same link so a keyboard reader does not lose their place.
function renderSidebarKeepingFocus() {
  const active = document.activeElement;
  const sidebar = document.getElementById('sidebar');
  const href = active && sidebar?.contains(active) ? active.getAttribute('href') : null;
  const action = active && sidebar?.contains(active) ? active.dataset?.action : null;
  renderSidebar();
  if (href) sidebar.querySelector(`a[href="${CSS.escape(href)}"]`)?.focus();
  else if (action) sidebar.querySelector(`[data-action="${CSS.escape(action)}"]`)?.focus();
}

function renderAll() {
  renderSidebarKeepingFocus();
  renderWorkspace();
  renderAsk();
  renderEvidence();
}

function handleScope(scope) {
  switch (scope) {
    case 'all':
      renderAll();
      break;
    case 'chrome':
      renderSidebarKeepingFocus();
      break;
    case 'workspace':
      renderWorkspace();
      renderSidebarKeepingFocus();
      renderEvidence();
      break;
    case 'findings':
      rerenderFindings();
      break;
    case 'ask':
      renderAsk();
      renderEvidence();
      break;
    case 'evidence':
      renderEvidence();
      break;
    default:
      break;
  }
}

const rowButtons = () => [...document.querySelectorAll('#view .mt .rowbtn')];

// Closing the evidence returns focus to the row or chip that opened it.
function closeEvidence() {
  const sel = state.selection;
  setSelection(null);
  if (!sel) return;
  const selector = sel.kind === 'cite'
    ? `.cite-chip[data-index="${sel.index}"]`
    : `#view .rowbtn[data-kind="${sel.kind}"][data-index="${sel.index}"]`;
  document.querySelector(selector)?.focus();
}

function openEvidence(kind, index) {
  if (!['item', 'tone', 'cite'].includes(kind) || !Number.isInteger(index)) return;
  setSelection({ kind, index });
}

function onAction(event) {
  const node = event.target.closest('[data-action]');
  if (!node) {
    // A click anywhere on a movement row opens its evidence, not only the name.
    const row = event.target.closest('#view .mt tbody tr[data-kind]');
    if (row && !event.target.closest('a')) openEvidence(row.dataset.kind, Number(row.dataset.index));
    return;
  }

  switch (node.dataset.action) {
    case 'evidence-open':
      openEvidence(node.dataset.kind, Number(node.dataset.index));
      break;
    case 'evidence-close':
      closeEvidence();
      break;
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
    case 'open-report':
      // The link opens normally; for a PDF the figure is also copied for Ctrl+F.
      if (node.dataset.copy) {
        copyText(node.dataset.copy).then((ok) => { if (ok) toast(`Copied ${node.dataset.copy}. Press Ctrl+F and paste`, 'check'); });
      }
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
    case 'ask-example': {
      const input = document.getElementById('ask-input');
      if (input) input.value = node.dataset.q || '';
      submitAsk();
      break;
    }
    case 'ask-retry':
      if (state.ask.question) runAsk(state.ask.question, { ticker: state.ask.ticker });
      break;
    case 'ask-reset':
      resetAsk();
      document.getElementById('ask-input')?.focus();
      break;
    case 'evals-retry':
      state.evals = { ...state.evals, status: 'idle' };
      ensureEvals();
      break;
    case 'boot-retry':
      window.location.reload();
      break;
    default:
      break;
  }
}

// Up and down move between rows only while the reader is in the centre panel
// (or nowhere in particular), so arrows still work normally elsewhere.
function moveRow(step) {
  const buttons = rowButtons();
  if (!buttons.length) return false;
  const active = document.activeElement;
  let index = buttons.indexOf(active);
  if (index < 0) {
    const sel = state.selection;
    const current = sel ? buttons.findIndex((b) => b.dataset.kind === sel.kind && Number(b.dataset.index) === sel.index) : -1;
    index = current >= 0 ? current + step : step > 0 ? 0 : buttons.length - 1;
  } else {
    index += step;
  }
  index = Math.max(0, Math.min(buttons.length - 1, index));
  buttons[index].focus();
  buttons[index].closest('tr')?.scrollIntoView({ block: 'nearest' });
  return true;
}

function bindEvents() {
  document.addEventListener('click', onAction);

  document.addEventListener('submit', (event) => {
    if (event.target.id === 'ask-form') {
      event.preventDefault();
      submitAsk();
    }
  });

  document.addEventListener('input', (event) => {
    if (event.target.id === 'ask-input') syncAskBar();
  });

  document.addEventListener('keydown', (event) => {
    // The palette handles its own keys and marks them handled.
    if (event.defaultPrevented) return;
    const target = event.target;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable;

    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      if (isPaletteOpen()) closePalette();
      else openPalette();
      return;
    }

    if (isPaletteOpen()) {
      if (event.key === 'Escape') closePalette();
      return;
    }

    if (event.key === 'Escape') {
      if (state.selection) {
        closeEvidence();
        return;
      }
      if (target.id === 'ask-input') target.blur();
      if (state.sidebarOpen) setSidebar(false);
      return;
    }

    if (typing || event.altKey || event.metaKey || event.ctrlKey) return;

    if (event.key === '/') {
      event.preventDefault();
      openAsk();
      return;
    }

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const inCentre = target === document.body || document.getElementById('view')?.contains(target) || target.id === 'main';
      if (inCentre && state.route.name === 'compare' && moveRow(event.key === 'ArrowDown' ? 1 : -1)) event.preventDefault();
    }
  });

  window.addEventListener('hashchange', () => {
    applyRoute();
    renderWorkspace();
    renderAsk();
    renderEvidence();
    document.getElementById('view')?.scrollTo?.({ top: 0 });
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && state.route.name === 'compare' && state.ticker) {
      renderWorkspace();
      renderEvidence();
    }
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
