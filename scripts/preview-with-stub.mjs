// Test fixture: runs the app with the Gemini endpoint stubbed so the UI can be
// reviewed without a key. Answers here are canned, not real model output.
//
//   PORT=3112 node scripts/preview-with-stub.mjs
process.env.GEMINI_API_KEY = process.env.GEMINI_API_KEY || 'stub-key-for-preview';
process.env.GEMINI_MODEL = process.env.GEMINI_MODEL || 'stub-model';
process.env.PORT = process.env.PORT || '3112';

const realFetch = globalThis.fetch;
const idList = (input) => [...input.matchAll(/\[([a-z]+-[a-z_]+#p\d+s\d+)\]/g)].map((m) => m[1]);
const firstWith = (input, re, role) => idList(input).find((id) => (!role || id.includes(`-${role}#`)) && re.test(sentenceText(input, id)));

function sentenceText(input, id) {
  const m = input.match(new RegExp(`\\[${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\]\\(?[^\\n]*`));
  return m ? m[0] : '';
}

function stub(input) {
  if (input.includes('QUESTION:')) {
    const id = idList(input).find((i) => /approximately \$17 billion/i.test(sentenceText(input, i))) || idList(input)[0];
    return {
      answer: 'AMD guided fourth-quarter 2026 revenue to approximately $17 billion, plus or minus 3%, which the call repeats from the press release.',
      refused: false,
      refusal_reason: '',
      citations: [{ sentence_id: id, supports: 'states the fourth-quarter revenue guidance' }],
    };
  }
  const filing = firstWith(input, /approximately \$17 billion/i, 'press_release');
  const call = firstWith(input, /approximately \$17 billion/i, 'call');
  const tone = firstWith(input, /more than 80% in 2027/i, 'call');
  return {
    company: 'Advanced Micro Devices, Inc.',
    period: 'Q4 2026',
    filed_guidance_found: true,
    summary: 'Fourth-quarter revenue guidance is identical in the press release and on the call: approximately $17 billion, plus or minus 3%. The call adds a longer-horizon claim that revenue grows more than 80% in 2027.',
    items: [{
      metric: 'Q4 2026 revenue',
      guidance_stated: 'Approximately $17 billion, plus or minus 3%',
      direction: 'reaffirmed',
      filing_evidence_id: filing || '',
      call_evidence_id: call || '',
      detail: 'No change between the filed document and the call; the call restates the same range and adds that the midpoint implies about 66% year-over-year growth.',
    }],
    tone_shifts: tone ? [{
      topic: '2027 revenue growth',
      note: 'More confident than the filed documents, which carry no 2027 revenue claim at all.',
      filing_evidence_id: '',
      call_evidence_id: tone,
    }] : [],
    not_found: [],
  };
}

// STUB_DELAY_MS makes the canned model answer late, which is how the slow path
// and the deadline are reviewed in the browser without a real call.
const DELAY_MS = Number(process.env.STUB_DELAY_MS || 0);

globalThis.fetch = async (url, init) => {
  if (String(url).includes('generativelanguage.googleapis.com') && DELAY_MS > 0) {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, DELAY_MS);
      init?.signal?.addEventListener('abort', () => {
        clearTimeout(timer);
        const err = new Error('The operation was aborted.');
        err.name = 'AbortError';
        reject(err);
      }, { once: true });
    });
  }
  if (String(url).includes('generativelanguage.googleapis.com')) {
    const body = JSON.parse(init.body);
    const payload = stub(body.input || '');
    return new Response(JSON.stringify({
      status: 'completed',
      steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify(payload) }] }],
      usage: { total_input_tokens: 0, total_output_tokens: 0 },
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  return realFetch(url, init);
};

await import('../src/node/server.js');
