// Smoke test: exercises the whole request path with the Gemini endpoint stubbed.
//
//   node scripts/smoke-test.mjs      (npm test)
//
// This proves the plumbing: id validation, citation resolution, link building,
// the refusal path, and the missing-key path. It does NOT prove the live Gemini
// call works, because it never leaves the machine.
process.env.GEMINI_API_KEY = 'stub-key-for-tests';
process.env.GEMINI_MODEL = 'stub-model';

const realFetch = globalThis.fetch;
let mode = 'valid';
let modelCalls = 0;

const ids = (text, role) => [...text.matchAll(/\[([a-z]+-[a-z_]+#p\d+s\d+)\]/g)]
  .map((m) => m[1])
  .filter((id) => (role ? id.includes(`-${role}#`) : true));

function stubPayload(body) {
  const input = body.input || '';
  const filingIds = [...ids(input, 'press_release'), ...ids(input, 'filing')];
  const callIds = ids(input, 'call');

  if (input.includes('QUESTION:')) {
    if (mode === 'refuse') {
      return { answer: 'The corpus does not disclose this.', refused: true, refusal_reason: 'not disclosed in the supplied excerpts', citations: [] };
    }
    if (mode === 'uncited') {
      return { answer: 'Revenue was $17 billion.', refused: false, refusal_reason: '', citations: [] };
    }
    const pick = ids(input)[0];
    return {
      answer: 'Per the filing, the figure stated is as quoted.',
      refused: false,
      refusal_reason: '',
      citations: [
        { sentence_id: pick, supports: 'states the figure' },
        { sentence_id: 'amd-call#p999s9', supports: 'invented id, must be rejected' },
      ],
    };
  }

  // compare request
  if (mode === 'compare-all-invalid') {
    return {
      company: 'Advanced Micro Devices, Inc.',
      period: 'Q4 2026',
      filed_guidance_found: true,
      summary: 'A comparison was requested.',
      items: [{ metric: 'Q4 revenue', guidance_stated: '$17 billion', direction: 'reaffirmed', filing_evidence_id: 'nope#p0s0', call_evidence_id: 'nope#p0s1', detail: 'x' }],
      tone_shifts: [],
    };
  }
  return {
    company: 'Advanced Micro Devices, Inc.',
    period: 'Q4 2026',
    filed_guidance_found: true,
    summary: 'Fourth-quarter revenue guidance is unchanged between the press release and the call.',
    items: [{
      metric: 'Q4 2026 revenue',
      guidance_stated: 'approximately $17 billion, plus or minus 3%',
      direction: 'reaffirmed',
      filing_evidence_id: filingIds[0] || '',
      call_evidence_id: filingIds[0] || '', // deliberately the wrong side: must be rejected
      detail: 'Same figure on both sides.',
    }],
    tone_shifts: [],
  };
}

globalThis.fetch = async (url, init) => {
  if (String(url).includes('generativelanguage.googleapis.com')) {
    modelCalls += 1;
    if (mode === 'timeout') {
      const err = new Error('simulated timeout');
      err.name = 'AbortError';
      throw err;
    }
    const body = JSON.parse(init.body);
    const payload = stubPayload(body);
    return new Response(JSON.stringify({
      status: 'completed',
      steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify(payload) }] }],
      usage: { total_input_tokens: 10, total_output_tokens: 10 },
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  return realFetch(url, init);
};

const { handle } = await import('../src/core/api.js');
const { clearCompareCache } = await import('../src/core/compare.js');
const { detectTicker } = await import('../src/core/ask.js');

let failures = 0;
function check(name, condition, detail) {
  if (condition) {
    console.log(`  ok   ${name}`);
  } else {
    failures += 1;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const call = async (path, body, method = 'POST') => {
  const res = await handle({ method, path, body });
  return res;
};

console.log('\nhealth + corpus');
{
  const res = await call('/api/health', null, 'GET');
  check('health returns 200', res.status === 200);
  check('reports the key as configured', res.body.geminiConfigured === true);
  check('corpus has 5 companies', res.body.corpus.companies === 5, JSON.stringify(res.body.corpus));
  check('corpus has 15 documents', res.body.corpus.documents === 15);
  const companies = await call('/api/companies', null, 'GET');
  check('companies endpoint lists tickers', companies.body.companies.map((c) => c.ticker).join(',') === 'AMD,AVD,MSFT,PUMP,TXN');
  const withPages = companies.body.companies.flatMap((c) => c.documents).filter((d) => d.hasPageNumbers).length;
  check('PDF transcripts carry page numbers', withPages >= 2, `${withPages} docs with pages`);
}

console.log('\nask: citation resolution');
{
  const res = await call('/api/ask', { question: 'What revenue guidance did AMD give for the fourth quarter?', ticker: 'AMD' });
  const b = res.body;
  check('ask returns 200', res.status === 200);
  check('answer is not refused', b.refused === false);
  check('one citation survives', b.citations.length === 1, `${b.citations.length} citations`);
  check('invented id is rejected', b.rejected.length === 1 && /not among retrieved/.test(b.rejected[0].reason));
  const c = b.citations[0];
  check('citation has a document url', Boolean(c.documentUrl && c.documentUrl.startsWith('https://')));
  check('citation has a page or a section', Boolean(c.page) || Boolean(c.section && c.section.length > 2));
  check('citation quote is corpus text', typeof c.quote === 'string' && c.quote.length > 20);
  check('link deep-links the passage', /#page=\d+|#:~:text=/.test(c.url), c.url);
}

console.log('\nask: company detection');
{
  check('a ticker in the question wins', detectTicker('What revenue range did AMD guide to?') === 'AMD');
  check('a company name resolves to that company', detectTicker('What did Texas Instruments say about capex?') === 'TXN');
  check(
    'Microsoft is not matched as AMD through "micro"',
    detectTicker('What free cash flow guidance did Microsoft give for fiscal 2028?') === 'MSFT',
    String(detectTicker('What free cash flow guidance did Microsoft give for fiscal 2028?')),
  );
  check('a generic question detects no company', detectTicker('How did the company describe demand?') === null);
}

console.log('\nask: refusal paths');
{
  mode = 'refuse';
  const res = await call('/api/ask', { question: 'What free cash flow does AMD expect for Q4 2026?', ticker: 'AMD' });
  check('model refusal is passed through', res.body.refused === true);
  check('refusal carries no citations', res.body.citations.length === 0);
  mode = 'uncited';
  const res2 = await call('/api/ask', { question: 'What free cash flow does AMD expect for Q4 2026?', ticker: 'AMD' });
  check('uncited answer becomes a refusal', res2.body.refused === true);
  mode = 'valid';
}

console.log('\ncompare: side validation');
{
  const res = await call('/api/compare', { ticker: 'AMD' });
  const b = res.body;
  check('compare returns 200', res.status === 200);
  check('item keeps its filing citation', Boolean(b.items[0].filing));
  check('call id from the wrong side is rejected', b.items[0].call === null && b.rejected.some((r) => /wrong side/.test(r.reason)));
  check('sources are listed with urls', b.sources.every((s) => s.url.startsWith('https://')));

  // A finished comparison is cached per ticker for the life of the instance, so
  // a repeat costs no model call.
  const before = modelCalls;
  const resCached = await call('/api/compare', { ticker: 'AMD' });
  check('a repeat compare is served from cache', modelCalls === before && resCached.body.ok === true);
  clearCompareCache();

  mode = 'compare-all-invalid';
  const res2 = await call('/api/compare', { ticker: 'AMD' });
  check('all-invalid result refuses to report', res2.body.ok === false && res2.body.status === 'no_cited_findings');
  mode = 'timeout';
  clearCompareCache();
  const timedOut = await call('/api/compare', { ticker: 'AMD' });
  check(
    'timeout hint does not claim a cached comparison is shown',
    timedOut.body.status === 'timeout'
      && /No partial comparison is shown/.test(timedOut.body.hint)
      && !/recorded comparison is unchanged/.test(timedOut.body.hint),
    timedOut.body.hint,
  );
  mode = 'valid';
  clearCompareCache();

  const res3 = await call('/api/compare', { ticker: 'NOPE' });
  check('unknown company is handled', res3.body.status === 'unknown_company');
}

console.log('\nmissing key');
{
  const saved = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  const res = await call('/api/ask', { question: 'What did AMD guide for the fourth quarter?' });
  check('missing key returns 503', res.status === 503, String(res.status));
  check('missing key is flagged for the UI', res.body.needsApiKey === true);
  check('message never contains a key', !/stub-key/.test(JSON.stringify(res.body)));
  process.env.GEMINI_API_KEY = saved;
}

console.log(`\n${failures ? `${failures} check(s) failed` : 'all checks passed'}\n`);
process.exit(failures ? 1 : 0);
