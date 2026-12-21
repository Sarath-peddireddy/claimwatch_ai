// The only place the front end talks to the API. Routes and payloads are the
// same ones the prototype shipped with, so anything built on top keeps working.

export class ApiError extends Error {
  constructor(message, { status = 0, code = '', needsApiKey = false, payload = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.needsApiKey = needsApiKey;
    this.payload = payload;
  }
}

async function request(path, { method = 'GET', body = null, signal = null } = {}) {
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: body ? { 'content-type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal,
    });
  } catch (err) {
    if (err && err.name === 'AbortError') throw err;
    throw new ApiError('Could not reach the server. Check the connection and try again.', { code: 'network' });
  }

  const raw = await res.text();
  let payload = null;
  if (raw) {
    try {
      payload = JSON.parse(raw);
    } catch {
      payload = null;
    }
  }

  if (!res.ok) {
    throw new ApiError(payload?.message || `The server returned HTTP ${res.status}.`, {
      status: res.status,
      code: payload?.status || '',
      needsApiKey: Boolean(payload?.needsApiKey),
      payload,
    });
  }

  if (!payload) throw new ApiError('The server returned an empty response.', { status: res.status });
  return payload;
}

export const getCompanies = () => request('/api/companies');
export const getHealth = () => request('/api/health');

// Recorded comparisons are plain JSON files next to the app, so opening a
// company costs one static fetch and no model call. A missing file is a normal
// answer, not an error: it means that company was never recorded.
export const getRecordedIndex = () => request('/recorded/index.json').catch(() => null);
export const getRecordedCompare = (ticker) =>
  request(`/recorded/${encodeURIComponent(String(ticker || '').toUpperCase())}.json`).catch(() => null);

// Recorded answers to a fixed set of questions (scripts/record-asks.mjs).
export const getRecordedAsks = () => request('/recorded/asks.json').catch(() => null);

export const compareGuidance = (ticker) => request('/api/compare', { method: 'POST', body: { ticker } });

export const askQuestion = (question, ticker) =>
  request('/api/ask', { method: 'POST', body: ticker ? { question, ticker } : { question } });

// The eval view renders committed results only. EVALS.md is fetched as text so
// the "not supported" list on screen is the document's own wording.
export const getEvalLatest = () => request('/eval/results/latest.json');
export const getEvalRecorded = () => request('/eval/results/recorded-score.json');
export async function getEvalsDoc() {
  const res = await fetch('/EVALS.md');
  if (!res.ok) throw new ApiError(`EVALS.md returned HTTP ${res.status}.`, { status: res.status });
  return res.text();
}
