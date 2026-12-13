// Application state, routing and the two actions. Views read `state` and
// re-render on notify(); nothing else mutates it.

import * as api from './api.js';

const LS = { theme: 'cw.theme', saved: 'cw.saved', last: 'cw.lastTicker' };

const readLS = (key, fallback) => {
  try {
    const raw = localStorage.getItem(key);
    return raw == null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
};

const writeLS = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage can be unavailable; the app still works */
  }
};

export const state = {
  booted: false,
  bootError: null,
  companies: [],
  corpus: null,
  health: null,
  healthError: null,
  ticker: null,
  route: { name: 'welcome', ticker: null },
  compare: {}, // ticker -> { status, data, error, ms, at }
  lastRun: readLS('cw.lastRun', {}), // ticker -> timestamp, survives a reload
  filters: { direction: 'all', text: '' },
  ask: { status: 'idle', question: '', ticker: null, data: null, error: null, ms: 0, at: 0 },
  askHistory: [],
  askOpen: false,
  saved: [],
  theme: document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light',
  sidebarOpen: false,
};

const listeners = new Set();

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function notify(scope = 'all') {
  for (const fn of listeners) {
    try {
      fn(scope);
    } catch (err) {
      console.error('[claimwatch] render failed', err);
    }
  }
}

/* --------------------------------------------------------------- routing */
export function parseRoute(hash) {
  const match = String(hash || '').match(/^#\/c\/([A-Za-z0-9.\-]{1,12})\/(compare|documents)\/?$/);
  if (match) return { name: match[2], ticker: match[1].toUpperCase() };
  return { name: 'welcome', ticker: null };
}

export const routeHash = (route) =>
  route.name === 'welcome' || !route.ticker ? '#/' : `#/c/${route.ticker}/${route.name}`;

export function go(route) {
  const next = routeHash(route);
  if (window.location.hash === next) {
    applyRoute();
    return;
  }
  window.location.hash = next;
}

export function applyRoute() {
  const route = parseRoute(window.location.hash);
  const ticker = route.ticker || null;
  state.route = route;
  if (ticker && ticker !== state.ticker) {
    state.ticker = ticker;
    writeLS(LS.last, ticker);
    state.filters = { direction: 'all', text: '' };
  }
  document.title = route.name === 'welcome'
    ? 'Claimwatch — guidance audit'
    : `${ticker} · ${route.name === 'documents' ? 'Documents' : 'Guidance audit'} — Claimwatch`;
  notify('chrome');

  if (route.name === 'compare' && ticker) ensureCompare(ticker);
}

/* ------------------------------------------------------------------ boot */
export async function load() {
  try {
    const [companiesPayload, healthPayload] = await Promise.all([
      api.getCompanies(),
      api.getHealth().catch((err) => {
        state.healthError = err;
        return null;
      }),
    ]);
    state.companies = companiesPayload.companies || [];
    state.corpus = companiesPayload.corpus || null;
    state.health = healthPayload;
    state.bootError = null;
  } catch (err) {
    state.bootError = err;
  }
  state.booted = true;

  if (state.route.name === 'welcome' && !window.location.hash) {
    const last = readLS(LS.last, null);
    if (state.companies.some((c) => c.ticker === last)) {
      go({ name: 'compare', ticker: last });
      notify('all');
      return;
    }
  }

  notify('all');
  if (state.route.name === 'compare' && state.route.ticker) ensureCompare(state.route.ticker);
}

/* --------------------------------------------------------------- compare */
export function ensureCompare(ticker) {
  const key = String(ticker || '').toUpperCase();
  if (!key) return;
  const entry = state.compare[key];
  if (entry && (entry.status === 'loading' || entry.status === 'ready')) return;
  if (state.health && state.health.geminiConfigured === false) {
    state.compare[key] = { status: 'blocked', data: null, error: null, ms: 0, at: Date.now() };
    notify('workspace');
    return;
  }
  runCompare(key);
}

export async function runCompare(ticker) {
  const key = String(ticker || '').toUpperCase();
  if (!key) return;
  const started = performance.now();
  state.compare[key] = { status: 'loading', data: null, error: null, ms: 0, at: Date.now() };
  notify('workspace');

  try {
    const data = await api.compareGuidance(key);
    state.compare[key] = {
      status: 'ready', data, error: null,
      ms: Math.round(performance.now() - started), at: Date.now(),
    };
    state.lastRun = { ...state.lastRun, [key]: Date.now() };
    writeLS('cw.lastRun', state.lastRun);
  } catch (err) {
    state.compare[key] = {
      status: 'error', data: null, error: err,
      ms: Math.round(performance.now() - started), at: Date.now(),
    };
  }
  notify('workspace');
}

export function setFilter(patchValue) {
  state.filters = { ...state.filters, ...patchValue };
  notify('findings');
}

/* -------------------------------------------------------------------- ask */
export function setAskOpen(open) {
  state.askOpen = Boolean(open);
  notify('ask');
}

export async function runAsk(question, { ticker = state.ticker } = {}) {
  const text = String(question || '').trim();
  if (!text || state.ask.status === 'loading') return;

  state.ask = { status: 'loading', question: text, ticker, data: null, error: null, ms: 0, at: Date.now() };
  state.askOpen = true;
  notify('ask');

  const started = performance.now();
  try {
    const data = await api.askQuestion(text, ticker || undefined);
    const ms = Math.round(performance.now() - started);
    state.ask = { status: 'ready', question: text, ticker, data, error: null, ms, at: Date.now() };
    state.askHistory = [
      { question: text, ticker, ms, at: Date.now(), refused: Boolean(data.refused), data },
      ...state.askHistory,
    ].slice(0, 6);
  } catch (err) {
    state.ask = {
      status: 'error', question: text, ticker, data: null, error: err,
      ms: Math.round(performance.now() - started), at: Date.now(),
    };
  }
  notify('ask');
}

export function showAskFromHistory(index) {
  const item = state.askHistory[index];
  if (!item) return;
  state.ask = { status: 'ready', question: item.question, ticker: item.ticker, data: item.data, error: null, ms: item.ms, at: item.at };
  notify('ask');
}

export function resetAsk() {
  state.ask = { status: 'idle', question: '', ticker: state.ticker, data: null, error: null, ms: 0, at: 0 };
  notify('ask');
}

/* ------------------------------------------------------------------ saved */
export function loadSaved() {
  const stored = readLS(LS.saved, []);
  state.saved = Array.isArray(stored) ? stored.filter((item) => item && item.question) : [];
}

export function saveCurrentAsk() {
  const { ask } = state;
  if (ask.status !== 'ready' || !ask.data) return { ok: false };
  const exists = state.saved.some((item) => item.question === ask.question && item.ticker === ask.ticker);
  if (exists) return { ok: true, duplicate: true };
  state.saved = [
    { id: `s-${Date.now().toString(36)}`, question: ask.question, ticker: ask.ticker || state.ticker || '', refused: Boolean(ask.data.refused), at: Date.now() },
    ...state.saved,
  ].slice(0, 12);
  writeLS(LS.saved, state.saved);
  return { ok: true };
}

/* ------------------------------------------------------------------ theme */
export function setTheme(theme) {
  const next = theme === 'dark' ? 'dark' : 'light';
  state.theme = next;
  document.documentElement.setAttribute('data-theme', next);
  try {
    localStorage.setItem(LS.theme, next);
  } catch {
    /* ignore */
  }
  notify('chrome');
}

export function toggleTheme() {
  setTheme(state.theme === 'dark' ? 'light' : 'dark');
}

export function setSidebar(open) {
  state.sidebarOpen = Boolean(open);
  notify('chrome');
}
