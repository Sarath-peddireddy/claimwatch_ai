// Command palette: jump to a company, a view, or an action. Keyboard first.

import { state, go, runCompare } from './store.js';
import { openAsk } from './views/ask.js';
import { esc, icon, shortName } from './util.js';

let items = [];
let active = 0;
let isOpen = false;
let lastFocused = null;

function buildItems() {
  const list = [];

  for (const company of state.companies) {
    list.push({
      group: 'Coverage',
      label: `${company.ticker} — ${shortName(company.name)}`,
      hint: 'Guidance movements',
      iconName: 'corner-down',
      run: () => go({ name: 'compare', ticker: company.ticker }),
    });
  }

  list.push({
    group: 'Actions',
    label: 'Ask the documents',
    hint: 'Focus the ask box ( / )',
    iconName: 'quote',
    run: () => openAsk(),
  });

  list.push({
    group: 'Views',
    label: 'Evals',
    hint: 'Results from eval/results',
    iconName: 'chart',
    run: () => go({ name: 'evals' }),
  });

  if (state.ticker) {
    list.push({
      group: 'Actions',
      label: 'Documents & sources',
      hint: state.ticker,
      iconName: 'doc',
      run: () => go({ name: 'documents', ticker: state.ticker }),
    });
    list.push({
      group: 'Actions',
      label: 'Re-run this comparison live',
      hint: 'Calls the model now',
      iconName: 'refresh',
      run: () => {
        go({ name: 'compare', ticker: state.ticker });
        runCompare(state.ticker);
      },
    });
  }

  list.push({
    group: 'Actions',
    label: `Switch to ${state.theme === 'dark' ? 'light' : 'dark'} theme`,
    hint: 'Appearance',
    iconName: state.theme === 'dark' ? 'sun' : 'moon',
    run: () => document.querySelector('[data-action="theme-toggle"]')?.click(),
  });

  return list;
}

function visibleItems() {
  const input = document.getElementById('palette-input');
  const query = (input?.value || '').trim().toLowerCase();
  if (!query) return items;
  return items.filter((item) => `${item.label} ${item.hint}`.toLowerCase().includes(query));
}

function render() {
  const list = document.getElementById('palette-list');
  if (!list) return;
  const shown = visibleItems();
  if (active >= shown.length) active = Math.max(0, shown.length - 1);

  if (!shown.length) {
    list.innerHTML = '<li class="palette__none">Nothing matches that.</li>';
    return;
  }

  let html = '';
  let lastGroup = '';
  shown.forEach((item, index) => {
    if (item.group !== lastGroup) {
      html += `<li class="palette__group" role="presentation">${esc(item.group)}</li>`;
      lastGroup = item.group;
    }
    html += `<li class="palette__item${index === active ? ' is-active' : ''}" role="option" aria-selected="${index === active}" data-index="${index}">
      ${icon(item.iconName, 'icon--sm')}
      <span class="palette__item__label">${esc(item.label)}</span>
      <span class="palette__item__hint">${esc(item.hint)}</span>
    </li>`;
  });
  list.innerHTML = html;
  list.querySelector('.is-active')?.scrollIntoView({ block: 'nearest' });
}

function commit(index) {
  const shown = visibleItems();
  const item = shown[index];
  if (!item) return;
  close();
  item.run();
}

export function openPalette() {
  const root = document.getElementById('palette');
  const input = document.getElementById('palette-input');
  if (!root || !input) return;
  lastFocused = document.activeElement;
  items = buildItems();
  active = 0;
  isOpen = true;
  root.hidden = false;
  input.value = '';
  render();
  input.focus();
}

export function close() {
  const root = document.getElementById('palette');
  if (!root) return;
  root.hidden = true;
  isOpen = false;
  if (lastFocused && typeof lastFocused.focus === 'function') lastFocused.focus();
}

export const isPaletteOpen = () => isOpen;

export function initPalette() {
  const input = document.getElementById('palette-input');
  const list = document.getElementById('palette-list');
  const root = document.getElementById('palette');
  if (!input || !list || !root) return;

  input.addEventListener('input', () => {
    active = 0;
    render();
  });

  input.addEventListener('keydown', (event) => {
    const shown = visibleItems();
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      active = shown.length ? (active + 1) % shown.length : 0;
      render();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      active = shown.length ? (active - 1 + shown.length) % shown.length : 0;
      render();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      commit(active);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  });

  list.addEventListener('click', (event) => {
    const node = event.target.closest('[data-index]');
    if (!node) return;
    commit(Number(node.dataset.index));
  });

  root.addEventListener('click', (event) => {
    if (event.target.closest('[data-palette-close]')) close();
  });
}
