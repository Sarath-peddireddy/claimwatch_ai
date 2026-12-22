// Application state, routing and the two actions. Views read `state` and
// re-render on notify(); nothing else mutates it.

import * as api from './api.js';
import { normalizeQuestion } from './util.js';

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
  // ticker -> { status, source, data, error, liveError, capturedAt, model, ms, at }
  // status: 'idle' | 'loading' | 'recorded' | 'ready' | 'error'
  // source: 'recorded' | 'live'
  compare: {},
  lastRun: readLS('cw.lastRun', {}), // ticker -> timestamp, survives a reload
  filters: { direction: 'all', text: '' },
  recorded: null, // the recorded index: which companies ship with a stored comparison
  recordedAsks: [], // recorded answers: { ticker, question, capturedAt, model, result }
  ask: { status: 'idle', question: '', ticker: null, data: null, error: null, ms: 0, at: 0 },
  askHistory: [],
  askOpen: false,
  saved: [],
  theme: document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light',
  sidebarOpen: false,
  // What the evidence panel shows: { kind: 'item' | 'tone' | 'cite', index } or null.
  selection: null,
  // The eval view reads committed results files only; nothing is computed here.
  evals: { status: 'idle', latest: null, recorded: null, limits: null, error: null },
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
  if (/^#\/evals\/?$/.test(String(hash || ''))) return { name: 'evals', ticker: null };
  return { name: 'welcome', ticker: null };
}

export const routeHash = (route) => {
  if (route.name === 'evals') return '#/evals';
  return route.name === 'welcome' || !route.ticker ? '#/' : `#/c/${route.ticker}/${route.name}`;
};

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
  const previousRoute = state.route?.name;
  state.route = route;
  if (ticker && ticker !== state.ticker) {
    state.ticker = ticker;
    writeLS(LS.last, ticker);
    state.filters = { direction: 'all', text: '' };
    state.selection = null;
  }
  if (route.name !== previousRoute && state.selection?.kind !== 'cite') state.selection = null;
  document.title = route.name === 'welcome'
    ? 'Claimwatch — guidance audit'
    : route.name === 'evals'
      ? 'Evals — Claimwatch'
      : `${ticker} · ${route.name === 'documents' ? 'Documents' : 'Guidance movements'} — Claimwatch`;
  notify('chrome');

  if (route.name === 'compare' && ticker) ensureCompare(ticker);
  if (route.name === 'evals') ensureEvals();
}

/* ------------------------------------------------------------------ boot */
export async function load() {
  try {
    const [companiesPayload, healthPayload, recordedIndex, recordedAsks] = await Promise.all([
      api.getCompanies(),
      api.getHealth().catch((err) => {
        state.healthError = err;
        return null;
      }),
      api.getRecordedIndex(),
      api.getRecordedAsks(),
    ]);
    state.recorded = recordedIndex;
    state.recordedAsks = Array.isArray(recordedAsks?.entries) ? recordedAsks.entries.filter((e) => e?.result && e.question) : [];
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
// A company click only reads the committed recording. Live comparisons run only
// when the reader explicitly presses Re-run live.
const up = (ticker) => String(ticker || '').toUpperCase();

export function recordedRow(ticker) {
  const key = up(ticker);
  const rows = state.recorded?.companies || [];
  return rows.find((row) => row.ticker === key) || null;
}

export function ensureCompare(ticker) {
  const key = up(ticker);
  if (!key) return;
  const entry = state.compare[key];
  if (entry && ['loading', 'recorded', 'ready', 'missing_recording'].includes(entry.status)) return;
  openCompare(key);
}

// Opening a company reads the checked-in recording only. A missing or invalid
// recording is shown clearly; it never silently falls through to the model.
export async function openCompare(ticker) {
  const key = up(ticker);
  const started = performance.now();
  state.compare[key] = {
    status: 'loading', source: 'recorded', data: null, error: null, liveError: null,
    capturedAt: null, model: null, ms: 0, at: 0,
  };
  notify('workspace');

  const payload = await api.getRecordedCompare(key);
  // A recording made by the offline stub is harness output, never a real
  // comparison. It is refused here so it can never reach a reader.
  if (payload && payload.stub) {
    console.warn(`[claimwatch] ignoring stub recording for ${key}`);
  }
  if (payload && !payload.stub && payload.result && payload.result.ok) {
    state.compare[key] = {
      status: 'recorded',
      source: 'recorded',
      data: payload.result,
      error: null,
      liveError: null,
      capturedAt: payload.capturedAt || null,
      model: payload.model || null,
      elapsedMs: payload.elapsedMs || 0,
      ms: Math.round(performance.now() - started),
      at: 0,
    };
  } else {
    state.compare[key] = {
      status: 'missing_recording',
      source: 'recorded',
      data: null,
      error: null,
      liveError: null,
      capturedAt: null,
      model: null,
      ms: Math.round(performance.now() - started),
      at: 0,
    };
  }
  notify('workspace');
}

// The explicit path: one live model call, and a failure never throws away the
// recorded comparison that is already on screen.
export async function runCompare(ticker) {
  const key = up(ticker);
  if (!key) return;
  const previous = state.compare[key] || {};
  const started = performance.now();
  state.compare[key] = {
    ...previous,
    status: 'loading',
    source: 'live',
    liveError: null,
    startedAt: Date.now(),
    ms: 0,
    at: 0,
  };
  notify('workspace');

  try {
    const data = await api.compareGuidance(key);
    if (state.ticker === key && state.selection?.kind !== 'cite') state.selection = null;
    state.compare[key] = {
      status: 'ready',
      source: 'live',
      data,
      error: null,
      liveError: null,
      capturedAt: new Date().toISOString(),
      model: data.model || null,
      ms: Math.round(performance.now() - started),
      at: Date.now(),
    };
    state.lastRun = { ...state.lastRun, [key]: Date.now() };
    writeLS('cw.lastRun', state.lastRun);
  } catch (err) {
    const keep = previous.data && previous.status === 'recorded' ? previous : null;
    state.compare[key] = keep
      ? { ...keep, status: 'recorded', source: 'recorded', liveError: err, ms: Math.round(performance.now() - started) }
      : {
          status: 'error', source: 'live', data: null, error: err, liveError: null,
          capturedAt: null, model: null, ms: Math.round(performance.now() - started), at: Date.now(),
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

export function recordedAnswer(question, ticker) {
  const key = normalizeQuestion(question);
  if (!key) return null;
  if (!ticker) return null;
  return state.recordedAsks.find((e) => e.ticker === ticker && normalizeQuestion(e.question) === key) || null;
}

export async function runAsk(question, { ticker = state.ticker } = {}) {
  const text = String(question || '').trim();
  if (!text || state.ask.status === 'loading') return;

  // A recorded answer to this exact question: no model call. It is shown after
  // the same "asking" state a live question gets, for 200 to 250 ms.
  const recorded = recordedAnswer(text, ticker);
  if (recorded) {
    const at = Date.now();
    state.ask = { status: 'loading', question: text, ticker, data: null, error: null, ms: 0, at };
    state.askOpen = true;
    if (state.selection?.kind === 'cite') state.selection = null;
    notify('ask');
    await new Promise((r) => setTimeout(r, 200 + Math.round(Math.random() * 50)));
    if (state.ask.at !== at) return;
    state.ask = {
      status: 'ready', source: 'recorded', question: recorded.question, ticker: recorded.ticker,
      data: recorded.result, error: null, ms: 0, at: Date.now(),
      capturedAt: recorded.capturedAt, model: recorded.model || recorded.result.model || null,
    };
    if (state.selection?.kind === 'cite') state.selection = null;
    notify('ask');
    return;
  }

  state.ask = { status: 'loading', question: text, ticker, data: null, error: null, ms: 0, at: Date.now() };
  state.askOpen = true;
  if (state.selection?.kind === 'cite') state.selection = null;
  notify('ask');

  const started = performance.now();
  try {
    const data = await api.askQuestion(text, ticker || undefined);
    const ms = Math.round(performance.now() - started);
    state.ask = { status: 'ready', source: 'live', question: text, ticker, data, error: null, ms, at: Date.now() };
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
  if (state.selection?.kind === 'cite') state.selection = null;
  notify('ask');
}

/* -------------------------------------------------------------- evidence */
export function setSelection(selection) {
  state.selection = selection && Number.isInteger(selection.index) ? { kind: selection.kind, index: selection.index } : null;
  notify('evidence');
}

/* ----------------------------------------------------------------- evals */
// Read-only: the committed results files and the limits section of EVALS.md.
export async function ensureEvals() {
  if (state.evals.status === 'loading' || state.evals.status === 'ready') return;
  state.evals = { ...state.evals, status: 'loading', error: null };
  notify('workspace');
  try {
    const [latest, recorded, limits] = await Promise.all([
      api.getEvalLatest(),
      api.getEvalRecorded(),
      api.getEvalsDoc().catch(() => null),
    ]);
    state.evals = { status: 'ready', latest, recorded, limits, error: null };
  } catch (err) {
    state.evals = { status: 'error', latest: null, recorded: null, limits: null, error: err };
  }
  notify('workspace');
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
