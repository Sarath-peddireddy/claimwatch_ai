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

export const compareGuidance = (ticker) => request('/api/compare', { method: 'POST', body: { ticker } });

export const askQuestion = (question, ticker) =>
  request('/api/ask', { method: 'POST', body: ticker ? { question, ticker } : { question } });
