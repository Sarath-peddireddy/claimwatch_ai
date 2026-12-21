// Records what the model actually said, before any server-side rule rewrites it.
//
// askQuestion() replaces the model's answer with a fixed sentence when no
// citation survives verification, which is right for the product but hides
// from the eval what the model wrote. Rather than change src/, the harness
// wraps fetch for the Gemini endpoint only and keeps each response body.
//
// Only the HTTP status and the response body are kept. Request headers (which
// carry the API key) are never read or stored.
const GEMINI_HOST = 'generativelanguage.googleapis.com';

export function installTap() {
  const inner = globalThis.fetch;
  let captured = [];
  globalThis.fetch = async (url, init) => {
    if (!String(url).includes(GEMINI_HOST)) return inner(url, init);
    const t0 = Date.now();
    const res = await inner(url, init);
    let text = '';
    try {
      text = await res.clone().text();
    } catch {
      /* body not readable: record the status only */
    }
    captured.push({ status: res.status, ms: Date.now() - t0, body: text });
    return res;
  };
  return {
    reset() { captured = []; },
    take() { const out = captured; captured = []; return out; },
  };
}

// The model's own JSON from one successful interaction body, or null.
export function modelJson(body) {
  try {
    const payload = JSON.parse(body);
    const steps = Array.isArray(payload?.steps) ? payload.steps : [];
    const text = steps
      .filter((s) => !s?.type || s.type === 'model_output')
      .flatMap((s) => s.content || [])
      .filter((b) => b?.type === 'text' && typeof b.text === 'string')
      .map((b) => b.text)
      .join('')
      .replace(/^\s*```(?:json)?/i, '')
      .replace(/```\s*$/, '')
      .trim();
    return JSON.parse(text);
  } catch {
    return null;
  }
}
