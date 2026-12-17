#!/usr/bin/env node
// Exercises the live path with a stubbed model whose latency is set on purpose,
// so the deadline and the degradation can be measured without spending a real
// call. The stub answers with mechanically derived findings; what is being
// measured is the transport, the budget and the shape of the failure.
//
//   node scripts/check-live-path.mjs --route compare --delay-ms 2000
//   node scripts/check-live-path.mjs --route compare --delay-ms 60000
//   node scripts/check-live-path.mjs --route ask --delay-ms 2000 --question "..."
import { installStub } from '../eval/stub.js';

const ARGS = process.argv.slice(2);
const argOf = (f, d) => {
  const i = ARGS.indexOf(f);
  return i >= 0 ? ARGS[i + 1] : d;
};

const ROUTE = argOf('--route', 'compare');
const DELAY = Number(argOf('--delay-ms', '0'));
// --fail-models 'gemini-3.8-flash=503,gemini-3.6-flash=429' makes those models
// fail with that status while the rest of the chain answers normally, which is
// how the fallback is exercised without touching a real model.
const FAIL = new Map(
  String(argOf('--fail-models', '') || '')
    .split(',')
    .map((pair) => pair.split('=').map((x) => x.trim()))
    .filter((pair) => pair.length === 2 && pair[0])
    .map(([model, status]) => [model, Number(status)]),
);
// --delay-model gemini-3.8-flash --delay-ms 60000 slows only that model.
const DELAY_MODEL = argOf('--delay-model', '');
const TICKER = argOf('--ticker', 'AMD');
const QUESTION = argOf('--question', 'What fourth quarter revenue guidance did AMD give?');

process.env.GEMINI_API_KEY = process.env.GEMINI_API_KEY || 'stub-key';
// The chain, not a single model: the point of these runs is what happens when
// one model in it fails.
process.env.GEMINI_MODELS = process.env.GEMINI_MODELS || 'gemini-3.8-flash,gemini-3.6-flash,gemini-3.5-flash-lite';

installStub();
const stubFetch = globalThis.fetch;
// The delay has to honour the abort signal the way a real fetch does, or the
// measurement would test the harness instead of the deadline.
globalThis.fetch = async (url, init) => {
  const isModel = String(url).includes('generativelanguage.googleapis.com');
  const body = isModel ? JSON.parse(init?.body || '{}') : {};
  const model = body.model || '';

  if (isModel && FAIL.has(model)) {
    const status = FAIL.get(model);
    return new Response(
      JSON.stringify({
        error: {
          message: status === 429
            ? `Rate limit exceeded for model ${model} (limit: 20 requests per day on Free Tier).`
            : `${model} is currently experiencing high demand, spikes in demand are usually temporary.`,
          code: status === 429 ? 'too_many_requests' : 'unavailable',
        },
      }),
      { status, headers: { 'content-type': 'application/json' } },
    );
  }

  const slow = isModel && DELAY > 0 && (!DELAY_MODEL || DELAY_MODEL === model);
  if (slow) {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, DELAY);
      init?.signal?.addEventListener('abort', () => {
        clearTimeout(timer);
        const err = new Error('The operation was aborted.');
        err.name = 'AbortError';
        reject(err);
      }, { once: true });
    });
  }
  return stubFetch(url, init);
};

const { handle } = await import('../src/core/api.js');

const path = ROUTE === 'ask' ? '/api/ask' : '/api/compare';
const body = ROUTE === 'ask' ? { question: QUESTION, ticker: TICKER } : { ticker: TICKER };

const started = Date.now();
const result = await handle({ method: 'POST', path, body });
const elapsed = Date.now() - started;
const b = result.body || {};

const summary = {
  route: path,
  simulatedModelMs: DELAY,
  httpStatus: result.status,
  elapsedMs: elapsed,
  ok: b.ok ?? null,
  status: b.status || null,
  degraded: b.degraded ?? null,
  movements: Array.isArray(b.items) ? b.items.length : null,
  toneShifts: Array.isArray(b.toneShifts) ? b.toneShifts.length : null,
  citations: Array.isArray(b.citations) ? b.citations.length : null,
  refused: b.refused ?? null,
  model: b.model || null,
  modelsTried: Array.isArray(b.modelsTried)
    ? b.modelsTried.map((t) => `${t.model}:${t.outcome}${t.status ? `:${t.status}` : ''}`)
    : (Array.isArray(b.models) ? b.models.map((t) => `${t.model}:${t.outcome}${t.status ? `:${t.status}` : ''}`) : null),
  message: (b.message || b.answer || '').slice(0, 200),
  hint: b.hint || '',
};
console.log(JSON.stringify(summary, null, 2));
