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
const TICKER = argOf('--ticker', 'AMD');
const QUESTION = argOf('--question', 'What fourth quarter revenue guidance did AMD give?');

process.env.GEMINI_API_KEY = process.env.GEMINI_API_KEY || 'stub-key';
process.env.GEMINI_MODEL = process.env.GEMINI_MODEL || 'stub-model';

installStub();
const stubFetch = globalThis.fetch;
// The delay has to honour the abort signal the way a real fetch does, or the
// measurement would test the harness instead of the deadline.
globalThis.fetch = async (url, init) => {
  if (String(url).includes('generativelanguage.googleapis.com') && DELAY > 0) {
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
  message: (b.message || b.answer || '').slice(0, 160),
  hint: b.hint || '',
};
console.log(JSON.stringify(summary, null, 2));
