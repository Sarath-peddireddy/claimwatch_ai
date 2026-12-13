// Gemini API client (Interactions API, v1beta).
// Docs: https://ai.google.dev/api/interactions
// The key is read from the environment only. It is never logged, returned to
// the browser, or written into a response.

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const DEFAULT_MODEL = 'gemini-flash-latest';

export class ConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ConfigError';
    this.code = 'missing_api_key';
  }
}

export class ModelError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'ModelError';
    this.status = status;
  }
}

export function apiKey() {
  const key = process.env.GEMINI_API_KEY;
  if (!key || !key.trim()) {
    throw new ConfigError(
      'GEMINI_API_KEY is not set. Add it to .env locally, or to the project environment variables in Vercel, then restart.',
    );
  }
  return key.trim();
}

export const modelName = () => process.env.GEMINI_MODEL || DEFAULT_MODEL;

export function isConfigured() {
  return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim());
}

function extractText(payload) {
  const steps = Array.isArray(payload?.steps) ? payload.steps : [];
  const parts = [];
  for (const step of steps) {
    if (step?.type && step.type !== 'model_output') continue;
    for (const block of step?.content || []) {
      if (block?.type === 'text' && typeof block.text === 'string') parts.push(block.text);
    }
  }
  return parts.join('').trim();
}

function parseJson(text) {
  const cleaned = text
    .replace(/^\s*```(?:json)?/i, '')
    .replace(/```\s*$/, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) return JSON.parse(cleaned.slice(start, end + 1));
    throw new ModelError(`Model did not return JSON. First 300 chars: ${cleaned.slice(0, 300)}`);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function generateJSON({ system, input, schema, maxOutputTokens = 2400, retries = 2 }) {
  const key = apiKey();
  const body = {
    model: modelName(),
    system_instruction: system,
    input,
    response_format: { type: 'text', mime_type: 'application/json', schema },
    generation_config: { max_output_tokens: maxOutputTokens },
  };

  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60_000);
    try {
      const res = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const raw = await res.text();
      if (res.status === 429 || res.status >= 500) {
        lastError = new ModelError(`Gemini returned ${res.status}: ${raw.slice(0, 300)}`, res.status);
        await sleep(1200 * (attempt + 1));
        continue;
      }
      if (!res.ok) throw new ModelError(`Gemini returned ${res.status}: ${raw.slice(0, 500)}`, res.status);
      const payload = JSON.parse(raw);
      if (payload.status && payload.status !== 'completed') {
        throw new ModelError(`Gemini interaction status "${payload.status}"`);
      }
      const text = extractText(payload);
      if (!text) throw new ModelError('Gemini returned no text blocks');
      return { data: parseJson(text), usage: payload.usage || null, raw: text };
    } catch (err) {
      lastError = err instanceof ModelError ? err : new ModelError(`Gemini request failed: ${err.message}`);
      if (attempt === retries) break;
      await sleep(1200 * (attempt + 1));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError;
}
