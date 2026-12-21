import assert from 'node:assert/strict';

const view = { innerHTML: '' };
globalThis.document = {
  documentElement: { getAttribute: () => null, setAttribute: () => {} },
  hidden: false,
  getElementById: (id) => id === 'view' ? view : null,
  addEventListener: () => {},
};
globalThis.window = { location: { hash: '' }, addEventListener: () => {} };
globalThis.localStorage = { getItem: () => null, setItem: () => {} };

const { recordingFreshness, RECORDING_TTL_MS, fmtDateTime } = await import('../assets/js/util.js');
const now = Date.now();
assert.equal(recordingFreshness(new Date(now - RECORDING_TTL_MS + 1).toISOString(), now).stale, false);
assert.equal(recordingFreshness(new Date(now - RECORDING_TTL_MS).toISOString(), now).stale, true);
assert.equal(recordingFreshness('not-a-date', now).stale, true);

const citation = (ticker, form, quote) => ({
  quote,
  company: ticker,
  form,
  filingDate: '2026-12-15',
  paragraphIndex: 0,
  url: 'https://example.com/source',
  documentUrl: 'https://example.com/document',
  ticker,
});

const resultFor = (ticker, direction = 'reaffirmed') => ({
  ok: true,
  ticker,
  company: ticker,
  period: 'Q4 2026',
  summary: 'The stated guidance is supported by the sources.',
  filedGuidanceFound: true,
  items: [{
    metric: 'Revenue',
    guidanceStated: '$10 billion',
    direction,
    detail: 'The figure is supported by both sentences.',
    filing: citation(ticker, '8-K', 'The filing quote.'),
    call: citation(ticker, 'Earnings call transcript', 'The call quote.'),
  }],
  toneShifts: [],
  sources: [],
  reviewed: { filingCandidates: 1, callCandidates: 1 },
  model: 'gemini-3.8-flash',
  elapsedMs: 1000,
});

const day = 24 * 60 * 60 * 1000;
const recordings = {
  AMD: {
    ticker: 'AMD',
    capturedAt: new Date(Date.now() - day).toISOString(),
    model: 'gemini-3.8-flash',
    result: resultFor('AMD'),
  },
  TXN: {
    ticker: 'TXN',
    capturedAt: new Date(Date.now() - 4 * day).toISOString(),
    model: 'gemini-3.5-flash-lite',
    result: resultFor('TXN', 'only_in_call'),
  },
};

const liveCalls = [];
const askCalls = [];
globalThis.fetch = async (url, init = {}) => {
  const target = String(url);
  if (target.startsWith('/recorded/')) {
    const ticker = target.split('/').pop().replace(/\.json$/, '').toUpperCase();
    if (!recordings[ticker]) return new Response('not found', { status: 404 });
    return new Response(JSON.stringify(recordings[ticker]), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  if (target === '/api/ask') {
    askCalls.push(JSON.parse(init.body || '{}'));
    return new Response(JSON.stringify({ ok: true, refused: false, answer: 'live', citations: [], model: 'gemini-test' }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  if (target === '/api/compare') {
    liveCalls.push(JSON.parse(init.body || '{}'));
    return new Response(JSON.stringify({ ...resultFor('TXN'), model: 'gemini-test' }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  throw new Error(`Unexpected request in recorded-cache test: ${target}`);
};

const { state, openCompare, runCompare, runAsk } = await import('../assets/js/store.js');
const { renderCompare } = await import('../assets/js/views/compare.js');
state.companies = [
  { ticker: 'AMD', name: 'Advanced Micro Devices' },
  { ticker: 'TXN', name: 'Texas Instruments' },
  { ticker: 'PUMP', name: 'ProPetro' },
];

await openCompare('AMD');
assert.equal(state.compare.AMD.status, 'recorded');
assert.equal(state.compare.AMD.source, 'recorded');
assert.equal(liveCalls.length, 0, 'opening a fresh cached company must not call /api/compare');
state.ticker = 'AMD';
renderCompare();
assert.match(view.innerHTML, /class="mv mv--reaffirmed"/);
assert.match(view.innerHTML, new RegExp(fmtDateTime(recordings.AMD.capturedAt)));
assert.doesNotMatch(view.innerHTML, /outside its three-day freshness window/);

await openCompare('TXN');
assert.equal(state.compare.TXN.status, 'recorded');
assert.equal(liveCalls.length, 0, 'opening a stale cached company must not call /api/compare');
state.ticker = 'TXN';
renderCompare();
assert.match(view.innerHTML, /outside its three-day freshness window/);
assert.match(view.innerHTML, new RegExp(fmtDateTime(recordings.TXN.capturedAt)));
assert.match(view.innerHTML, /Re-run live/);

await openCompare('PUMP');
assert.equal(state.compare.PUMP.status, 'missing_recording');
assert.equal(liveCalls.length, 0, 'missing cached data must not silently call /api/compare');
state.ticker = 'PUMP';
renderCompare();
assert.match(view.innerHTML, /No saved comparison yet/);

await runCompare('TXN');
assert.equal(liveCalls.length, 1, 'an explicit live re-run should make exactly one compare request');
assert.equal(state.compare.TXN.status, 'ready');
assert.equal(state.compare.TXN.source, 'live');

// A recorded answer is served without a model call; anything else is live.
state.recordedAsks = [{
  ticker: 'AMD', question: 'What revenue range did the company guide to for next quarter?',
  capturedAt: recordings.AMD.capturedAt, model: 'gemini-3.5-flash-lite',
  result: { ok: true, refused: false, answer: 'recorded', citations: [] },
}];
await runAsk('  what revenue range did the company guide to for next quarter ', { ticker: 'AMD' });
assert.equal(askCalls.length, 0, 'a recorded question must not call /api/ask');
assert.equal(state.ask.source, 'recorded');
assert.equal(state.ask.data.answer, 'recorded');
await runAsk('What revenue range did the company guide to for next quarter?', { ticker: 'TXN' });
assert.equal(askCalls.length, 1, 'the same question for a company without a recording goes live');
assert.equal(state.ask.source, 'live');

console.log('recorded-cache checks passed: freshness boundary, no-call open, stale notice, visible timestamp, colored verdict, missing-cache safety, explicit live rerun, recorded answers without a call');
