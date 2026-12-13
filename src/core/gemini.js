// Gemini API client (Interactions API, v1beta).
// Docs: https://ai.google.dev/api/interactions
// The key is read from the environment only. It is never logged, returned to
// the browser, or written into a response.
//
// Timing matters here: the Vercel functions have a 60 second ceiling, so one
// deadline covers every attempt. A single slow call is aborted in time to
// serialise a real error payload instead of letting the platform kill the
// request with no body.

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const DEFAULT_MODEL = 'gemini-flash-latest';

// gemini-flash-latest currently resolves to a thinking model whose default
// effort is "medium". That default is what made a compare take 40+ seconds: the
// model reasons before it writes a byte of JSON, and the wall clock is the
// reasoning, not the prompt. These workflows are extraction against a supplied
// list of sentences, so "low" is enough and it is several times faster. Set
// GEMINI_THINKING_LEVEL=none to leave the field out entirely (for a model that
// rejects it), or to minimal/low/medium/high to override.
const DEFAULT_THINKING_LEVEL = 'low';

export class ConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ConfigError';
    this.code = 'missing_api_key';
  }
}

export class ModelError extends Error {
  constructor(message, status, { code = 'model_error', retryable = false } = {}) {
    super(message);
    this.name = 'ModelError';
    this.status = status;
    this.code = code;
    this.retryable = retryable;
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

export const thinkingLevel = () => {
  const raw = String(process.env.GEMINI_THINKING_LEVEL || DEFAULT_THINKING_LEVEL).trim().toLowerCase();
  return raw === 'none' || raw === 'off' ? null : raw;
};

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
    throw new ModelError(`Model did not return JSON. First 300 chars: ${cleaned.slice(0, 300)}`, 502, {
      code: 'bad_model_output',
      retryable: true,
    });
  }
}

// Google wraps errors as {"error":{"message":"..."}}. Surface that sentence,
// not the raw envelope, because it is what the analyst needs to act on.
function upstreamMessage(raw) {
  try {
    const parsed = JSON.parse(raw);
    const message = parsed?.error?.message || parsed?.message;
    if (message) return String(message);
  } catch {
    /* not JSON */
  }
  return String(raw || '').slice(0, 300);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function generateJSON({
  system,
  input,
  schema,
  maxOutputTokens = 4096,
  deadlineMs = 26_000,
  maxAttempts = 1,
}) {
  const key = apiKey();
  const started = Date.now();
  const remaining = () => deadlineMs - (Date.now() - started);

  const generationConfig = { max_output_tokens: maxOutputTokens };
  const level = thinkingLevel();
  if (level) generationConfig.thinking_level = level;

  const body = {
    model: modelName(),
    system_instruction: system,
    input,
    response_format: { type: 'text', mime_type: 'application/json', schema },
    generation_config: generationConfig,
  };

  let lastError = new ModelError('The model call did not run.', 500, { code: 'model_error' });

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const left = remaining();
    if (left < 4_000) break;

    const budget = Math.min(left - 500, 45_000);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), budget);

    try {
      const res = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const raw = await res.text();

      if (res.status === 429) {
        // Retrying a daily quota wall just burns the request budget and the
        // clock. Fail fast with the message the analyst can act on.
        throw new ModelError(`Gemini rate limit: ${upstreamMessage(raw)}`, 429, {
          code: 'rate_limited',
          retryable: false,
        });
      }

      if (res.status >= 500) {
        throw new ModelError(`Gemini returned ${res.status}: ${upstreamMessage(raw)}`, res.status, {
          code: 'upstream_unavailable',
          retryable: true,
        });
      }

      if (!res.ok) {
        throw new ModelError(`Gemini returned ${res.status}: ${upstreamMessage(raw)}`, res.status, {
          code: 'model_error',
          retryable: false,
        });
      }

      const payload = JSON.parse(raw);
      if (payload.status === 'incomplete') {
        // max_output_tokens covers thought tokens too, so a truncated answer is
        // the model running out of output budget rather than a network fault.
        throw new ModelError(
          'The model hit its output token budget before it finished the JSON. Nothing partial is reported.',
          502,
          { code: 'output_truncated', retryable: false },
        );
      }
      if (payload.status && payload.status !== 'completed') {
        throw new ModelError(`Gemini interaction status "${payload.status}"`, 502, {
          code: 'model_error',
          retryable: false,
        });
      }

      const text = extractText(payload);
      if (!text) {
        throw new ModelError('Gemini returned no text blocks', 502, { code: 'empty_response', retryable: true });
      }

      return {
        data: parseJson(text),
        usage: payload.usage || null,
        raw: text,
        elapsedMs: Date.now() - started,
        attempts: attempt + 1,
      };
    } catch (err) {
      const aborted = controller.signal.aborted || err?.name === 'AbortError';
      if (aborted) {
        lastError = new ModelError(
          `The model did not answer within ${Math.round(budget / 1000)} seconds.`,
          504,
          { code: 'timeout', retryable: false },
        );
        break;
      }

      lastError = err instanceof ModelError
        ? err
        : new ModelError(`Gemini request failed: ${err.message}`, 502, { code: 'model_error', retryable: true });

      if (!lastError.retryable) break;

      const wait = Math.min(1_000 * (attempt + 1), Math.max(0, remaining() - 3_000));
      if (wait <= 0) break;
      await sleep(wait);
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError;
}
