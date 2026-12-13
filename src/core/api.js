// Transport-neutral request handling, shared by the local Node server and the
// Vercel serverless functions.
import { companies, corpusStats } from './corpus.js';
import { askQuestion } from './ask.js';
import { compareGuidance } from './compare.js';
import { ConfigError, isConfigured, modelName } from './gemini.js';

function json(status, payload) {
  return { status, body: payload };
}

function errorPayload(err) {
  if (err instanceof ConfigError) {
    return json(503, {
      ok: false,
      status: 'missing_api_key',
      needsApiKey: true,
      message: err.message,
      hint: 'Set GEMINI_API_KEY as an environment variable (locally in .env, on Vercel in Project Settings > Environment Variables).',
    });
  }
  return json(502, {
    ok: false,
    status: 'upstream_error',
    message: err?.message || 'Unexpected error',
  });
}

export async function handle({ method, path, body }) {
  const route = String(path || '').replace(/\/+$/, '') || '/';

  if (route === '/api/health') {
    return json(200, {
      ok: true,
      geminiConfigured: isConfigured(),
      model: modelName(),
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
      return json(200, await compareGuidance({ ticker: body.ticker }));
    } catch (err) {
      return errorPayload(err);
    }
  }

  if (route === '/api/ask') {
    if (method !== 'POST') return json(405, { ok: false, status: 'method_not_allowed' });
    if (!body?.question) return json(400, { ok: false, status: 'bad_request', message: 'Send {"question": "..."}.' });
    try {
      return json(200, await askQuestion({ question: body.question, ticker: body.ticker }));
    } catch (err) {
      return errorPayload(err);
    }
  }

  return json(404, { ok: false, status: 'not_found', message: `No route for ${route}` });
}
