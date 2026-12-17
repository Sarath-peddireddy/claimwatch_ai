// Transport-neutral request handling, shared by the local Node server and the
// Vercel serverless functions.
//
// Every model-backed route runs under a hard deadline shorter than the
// function's maxDuration, so a slow model call returns a JSON error the UI can
// render instead of a connection that dies with no body.
import { companies, corpusStats } from './corpus.js';
import { askQuestion } from './ask.js';
import { compareGuidance } from './compare.js';
import { ConfigError, ModelError, MODEL_BUDGET_MS, isConfigured, modelName, modelChain, thinkingLevel } from './gemini.js';

// Both ceilings sit under the 60 second function limit, so a slow model returns
// a JSON error the UI can render instead of a connection that dies with no
// body. The model itself gets MODEL_BUDGET_MS inside that, and the rest covers
// serialising the answer and the response.
const COMPARE_DEADLINE_MS = 50_000;
const ASK_DEADLINE_MS = 50_000;

class DeadlineError extends Error {
  constructor(ms, what) {
    super(`${what} did not finish within ${Math.round(ms / 1000)} seconds. The model was still working when the request was cut off.`);
    this.name = 'DeadlineError';
    this.code = 'timeout';
    this.status = 504;
  }
}

function withDeadline(promise, ms, what) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new DeadlineError(ms, what)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function json(status, payload) {
  return { status, body: payload };
}

function errorPayload(err, route = '') {
  if (err instanceof ConfigError) {
    return json(503, {
      ok: false,
      status: 'missing_api_key',
      needsApiKey: true,
      message: err.message,
      hint: 'Set GEMINI_API_KEY as an environment variable (locally in .env, on Vercel in Project Settings > Environment Variables).',
    });
  }

  if (err?.code === 'rate_limited' || err?.status === 429) {
    return json(429, {
      ok: false,
      status: 'rate_limited',
      message: err?.message || 'The model is rate limited right now.',
      hint: 'The free tier allows a small number of requests per day. Wait for the limit to reset, or set GEMINI_MODEL to a model with quota left.',
    });
  }

  if (err?.code === 'timeout' || err?.status === 504) {
    const compare = route === '/api/compare';
    return json(504, {
      ok: false,
      status: 'timeout',
      degraded: true,
      message: err?.message || 'The model did not finish in time.',
      models: err?.trail || undefined,
      hint: compare
        ? 'Nothing was invented: the recorded comparison is unchanged. Run it again to retry the live model.'
        : 'Ask a narrower question, or try again in a moment.',
    });
  }

  if (err?.code === 'output_truncated') {
    return json(502, {
      ok: false,
      status: 'output_truncated',
      message: err?.message || 'The model stopped before it finished the JSON.',
      models: err?.trail || undefined,
      hint: 'Retry; a partial answer is never reported.',
    });
  }

  return json(502, {
    ok: false,
    status: 'upstream_error',
    message: err?.message || 'Unexpected error',
    models: err?.trail || undefined,
  });
}

export async function handle({ method, path, body }) {
  const route = String(path || '').replace(/\/+$/, '') || '/';

  if (route === '/api/health') {
    return json(200, {
      ok: true,
      geminiConfigured: isConfigured(),
      model: modelName(),
      models: modelChain(),
      thinking: thinkingLevel(),
      modelBudgetMs: MODEL_BUDGET_MS,
      corpus: corpusStats(),
    });
  }

  if (route === '/api/companies') {
    if (method !== 'GET') return json(405, { ok: false, status: 'method_not_allowed' });
    return json(200, { ok: true, corpus: corpusStats(), companies: companies() });
  }

  if (route === '/api/compare') {
    if (method !== 'POST') return json(405, { ok: false, status: 'method_not_allowed' });
    if (!body?.ticker) return json(400, { ok: false, status: 'bad_request', message: 'Send {"ticker": "AMD"}.' });
    try {
      return json(200, await withDeadline(compareGuidance({ ticker: body.ticker }), COMPARE_DEADLINE_MS, 'The comparison'));
    } catch (err) {
      return errorPayload(err, route);
    }
  }

  if (route === '/api/ask') {
    if (method !== 'POST') return json(405, { ok: false, status: 'method_not_allowed' });
    if (!body?.question) return json(400, { ok: false, status: 'bad_request', message: 'Send {"question": "..."}.' });
    try {
      return json(
        200,
        await withDeadline(askQuestion({ question: body.question, ticker: body.ticker }), ASK_DEADLINE_MS, 'The answer'),
      );
    } catch (err) {
      return errorPayload(err, route);
    }
  }

  return json(404, { ok: false, status: 'not_found', message: `No route for ${route}` });
}
