// Gemini API client (Interactions API, v1beta).
// Docs: https://ai.google.dev/api/interactions
// The key is read from the environment only. It is never logged, returned to
// the browser, or written into a response.
//
// Timing matters here: the Vercel functions have a 60 second ceiling, so one
// deadline covers every model and every attempt. A slow call is aborted in time
// to serialise a real error payload instead of letting the platform kill the
// request with no body.

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/interactions';

// Explicit model ids, tried in this order. The gemini-flash-latest alias is
// deliberately not used: it is hot-swapped between releases, so the model that
// answered yesterday is not necessarily the model that answers tomorrow, and a
// swap is exactly when latency and quota behaviour change underneath you.
//
//   1. gemini-3.8-flash        The current Flash flagship, and what the alias
//                              resolves to today. First because the fast path
//                              should be the good path.
//   2. gemini-3.6-flash        Previous generation Flash. Its own daily quota
//                              and its own demand pool, so a 503 "high demand"
//                              or a 429 on 3.8 does not take the compare down.
//   3. gemini-3.5-flash-lite   The lite tier, and what Google now routes the
//                              retired gemini-2.5-flash to. Weaker, kept last as
//                              a floor: pairing sentences and returning ids is
//                              work it can do, and a cited comparison from it
//                              beats no comparison at all.
const DEFAULT_MODEL_CHAIN = ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite'];

// gemini-flash-latest resolves to a thinking model whose default effort is
// "medium". That default is what made a compare take 40+ seconds: the model
// reasons before it writes a byte of JSON, and the wall clock is the reasoning,
// not the prompt. These workflows are extraction against a supplied list of
// sentences, so "low" is enough and it is several times faster. Every model in
// the chain above accepts "low". Set GEMINI_THINKING_LEVEL=none to leave the
// field out entirely (for a model that rejects it), or to
// minimal/low/medium/high to override.
const DEFAULT_THINKING_LEVEL = 'low';

// A model that has less than this left in the budget is not started: it would be
// cut off before it could answer, and the time is better left unspent.
const MIN_MODEL_MS = 6_000;

// The whole model chain gets this, inside the route's 50 second deadline and the
// function's 60 second ceiling. A compare that has not answered in 44 seconds is
// not going to make the reader's time back.
export const MODEL_BUDGET_MS = 44_000;

// Of the time remaining, the strongest remaining model gets this share, so a
// slow but working model is not cut short to make room for a weaker one.
const FIRST_MODEL_SHARE = 0.6;

export class ConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ConfigError';
    this.code = 'missing_api_key';
  }
}

export class ModelError extends Error {
  constructor(message, status, { code = 'model_error', retryable = false, model = null } = {}) {
    super(message);
    this.name = 'ModelError';
    this.status = status;
    this.code = code;
    this.retryable = retryable;
    this.model = model;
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

// GEMINI_MODELS is a comma-separated chain. GEMINI_MODEL pins one model and
// nothing else, for when a single model must be used deliberately.
export function modelChain() {
  const list = String(process.env.GEMINI_MODELS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (list.length) return list;
  const pin = String(process.env.GEMINI_MODEL || '').trim();
  if (pin) return [pin];
  return DEFAULT_MODEL_CHAIN;
}

export const modelName = () => modelChain()[0];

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

function parseJson(text, model) {
  const cleaned = text
    .replace(/^\s*```(?:json)?/i, '')
    .replace(/```\s*$/, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        /* fall through to the error below */
      }
    }
    throw new ModelError(`Model did not return JSON. First 300 chars: ${cleaned.slice(0, 300)}`, 502, {
      code: 'bad_model_output',
      retryable: true,
      model,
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

// One attempt against one model, under its own slice of the deadline.
async function attemptModel({ model, key, body, budget, thinking }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), budget);
  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ ...body, model, generation_config: { ...body.generation_config, ...(thinking ? { thinking_level: thinking } : {}) } }),
      signal: controller.signal,
    });
    const raw = await res.text();

    if (res.status === 429) {
      // A daily quota wall on this model. The next model has its own quota, so
      // this is a reason to move on, not to give up.
      throw new ModelError(`Gemini rate limit on ${model}: ${upstreamMessage(raw)}`, 429, {
        code: 'rate_limited',
        retryable: true,
        model,
      });
    }

    if (res.status >= 500) {
      throw new ModelError(`Gemini returned ${res.status} on ${model}: ${upstreamMessage(raw)}`, res.status, {
        code: 'upstream_unavailable',
        retryable: true,
        model,
      });
    }

    if (!res.ok) {
      // A rejected request is our bug or a dead key. Another model will reject
      // it the same way, so this one stops the chain.
      throw new ModelError(`Gemini returned ${res.status} on ${model}: ${upstreamMessage(raw)}`, res.status, {
        code: 'bad_request',
        retryable: false,
        model,
      });
    }

    const payload = JSON.parse(raw);
    if (payload.status === 'incomplete') {
      // max_output_tokens covers thought tokens too, so a truncated answer is
      // the model running out of output budget rather than a network fault.
      throw new ModelError(
        `${model} hit its output token budget before it finished the JSON. Nothing partial is reported.`,
        502,
        { code: 'output_truncated', retryable: true, model },
      );
    }
    if (payload.status && payload.status !== 'completed') {
      throw new ModelError(`Gemini interaction status "${payload.status}" on ${model}`, 502, {
        code: 'model_error',
        retryable: true,
        model,
      });
    }

    const text = extractText(payload);
    if (!text) {
      throw new ModelError(`Gemini returned no text blocks on ${model}`, 502, {
        code: 'empty_response',
        retryable: true,
        model,
      });
    }

    return { data: parseJson(text, model), usage: payload.usage || null, raw: text, model };
  } catch (err) {
    if (controller.signal.aborted || err?.name === 'AbortError') {
      throw new ModelError(`The model did not answer within ${Math.round(budget / 1000)} seconds.`, 504, {
        code: 'timeout',
        retryable: true,
        model,
      });
    }
    if (err instanceof ModelError) throw err;
    throw new ModelError(`Gemini request failed on ${model}: ${err.message}`, 502, {
      code: 'network_error',
      retryable: true,
      model,
    });
  } finally {
    clearTimeout(timer);
  }
}

const shortTrail = (trail) =>
  trail
    .map((t) => `${t.model} (${t.outcome}${t.status ? ` ${t.status}` : ''})`)
    .join(', ');

export async function generateJSON({ system, input, schema, maxOutputTokens = 4096, deadlineMs = MODEL_BUDGET_MS }) {
  const key = apiKey();
  const chain = modelChain();
  const thinking = thinkingLevel();
  const started = Date.now();
  const remaining = () => deadlineMs - (Date.now() - started);

  const body = {
    system_instruction: system,
    input,
    response_format: { type: 'text', mime_type: 'application/json', schema },
    generation_config: { max_output_tokens: maxOutputTokens },
  };

  const trail = [];
  let lastError = new ModelError('No model in the chain ran.', 502, { code: 'model_error' });

  for (let i = 0; i < chain.length; i += 1) {
    const model = chain[i];
    const left = remaining();
    if (left < MIN_MODEL_MS) {
      trail.push({ model, outcome: 'skipped', reason: 'no budget left', ms: Date.now() - started });
      break;
    }
    const modelsLeft = chain.length - i;
    const budget = modelsLeft > 1
      ? Math.max(MIN_MODEL_MS, Math.round(left * FIRST_MODEL_SHARE))
      : left;

    try {
      const out = await attemptModel({ model, key, body, budget, thinking });
      return {
        ...out,
        elapsedMs: Date.now() - started,
        attempts: i + 1,
        trail: [...trail, { model, outcome: 'ok', ms: Date.now() - started }],
        thinking,
      };
    } catch (err) {
      const failure = err instanceof ModelError
        ? err
        : new ModelError(`Gemini request failed on ${model}: ${err.message}`, 502, { code: 'model_error', retryable: true, model });
      trail.push({
        model,
        outcome: failure.code,
        status: failure.status,
        ms: Date.now() - started,
        message: failure.message.slice(0, 200),
      });
      lastError = failure;
      if (!failure.retryable) break;
    }
  }

  // Every model that was tried failed. Report what was tried, so the next
  // person knows whether to wait, change a key, or change the request.
  const tried = trail.filter((t) => t.outcome !== 'skipped');
  lastError.trail = trail;
  if (tried.length > 1) {
    // The per-model detail stays on the trail, which the API returns; the
    // sentence a reader sees names every model that was tried.
    lastError.message = `No model answered. Tried ${shortTrail(tried)}.`;
  }
  throw lastError;
}
