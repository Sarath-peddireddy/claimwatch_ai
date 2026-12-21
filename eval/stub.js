// Offline model stub, used by `npm run eval:stub`.
//
// Its only job is to prove the harness end to end without spending a model call:
// every scoring path (fact match, anchor match, verbatim quote, hallucinated
// quote, refusal, movement match) has to execute and produce a number. The
// answers it produces are derived mechanically from the retrieved excerpts, so
// the numbers it yields are a harness check, not a result. Results written in
// this mode are stamped mode:"stub" and never touch latest.json.

const ID_RE = /\[([a-z0-9-]+-[a-z_]+#p\d+s\d+)\]/g;

function excerptLines(input) {
  const out = [];
  for (const raw of input.split('\n')) {
    // Shipped pipeline and ask prompt: [amd-call#p56s1] (call, p. 6) sentence
    let m = raw.match(/^\[([a-z0-9-]+-[a-z_]+#p\d+s\d+)\]\s*(.*)$/);
    if (m) {
      const body = m[2].replace(/^\([^)]*\)\s*/, '');
      out.push({ id: m[1], docId: m[1].split('#')[0], role: m[1].includes('-call#') ? 'call' : 'filing', text: body });
      continue;
    }
    // Plain arm: [document amd-call] (call, p. 6) sentence
    m = raw.match(/^\[document ([a-z0-9-]+)\]\s*(.*)$/);
    if (m) {
      const body = m[2].replace(/^\([^)]*\)\s*/, '');
      out.push({ id: null, docId: m[1], role: m[1].includes('-call') ? 'call' : 'filing', text: body });
    }
  }
  return out;
}

const words = (s) => new Set(String(s).toLowerCase().match(/[a-z0-9$.%]+/g) || []);
function score(question, text) {
  const q = words(question);
  const t = words(text);
  let hit = 0;
  for (const w of q) if (w.length > 2 && t.has(w)) hit += 1;
  return hit;
}

function numberTokens(text) {
  return new Set((String(text).match(/\$?\d[\d,]*(?:\.\d+)?\s?(?:billion|million|percent|%)?/gi) || []).map((x) => x.replace(/\s+/g, '').toLowerCase()));
}

function askStub(input) {
  const question = (input.match(/QUESTION: (.*)/) || [])[1] || '';
  const excerpts = excerptLines(input);
  const ranked = excerpts.map((e) => ({ ...e, s: score(question, e.text) })).sort((a, b) => b.s - a.s);
  const top = ranked.filter((e) => e.s >= 3).slice(0, 2);
  if (!top.length) {
    return { answer: 'The excerpts do not contain this.', refused: true, refusal_reason: 'not in the supplied excerpts', citations: [] };
  }
  return {
    answer: top.map((e) => e.text).join(' ').slice(0, 600),
    refused: false,
    refusal_reason: '',
    citations: top.map((e) => ({ sentence_id: e.id, supports: 'stub pick' })),
  };
}

function compareStub(input) {
  const all = excerptLines(input);
  const filing = all.filter((e) => e.role !== 'call');
  const call = all.filter((e) => e.role === 'call');
  const items = [];
  const usedCall = new Set();
  for (const f of filing) {
    if (items.length >= 3) break;
    const fn = numberTokens(f.text);
    if (!fn.size) continue;
    const partner = call.find((c) => !usedCall.has(c.id) && [...numberTokens(c.text)].some((n) => fn.has(n) && n.length > 2));
    if (!partner) continue;
    usedCall.add(partner.id);
    const metric = /gross margin/i.test(f.text) ? 'Q4 gross margin' : /revenue/i.test(f.text) ? 'Q4 revenue' : 'guidance item';
    items.push({
      metric,
      guidance_stated: f.text.slice(0, 120),
      direction: 'reaffirmed',
      filing_evidence_id: f.id,
      call_evidence_id: partner.id,
      detail: 'stub: same figure on both sides',
    });
  }
  for (const c of call) {
    if (items.length >= 4) break;
    if (usedCall.has(c.id)) continue;
    if (!/(now expect|narrowed|down from|only)/i.test(c.text)) continue;
    usedCall.add(c.id);
    items.push({
      metric: /narrow/i.test(c.text) ? 'capex range' : 'outlook item',
      guidance_stated: c.text.slice(0, 120),
      direction: /down from/i.test(c.text) ? 'lowered' : /narrow/i.test(c.text) ? 'narrowed' : 'only_in_call',
      call_evidence_id: c.id,
      detail: 'stub: call-side item',
    });
  }
  return {
    company: 'stub',
    period: 'stub period',
    filed_guidance_found: items.some((i) => i.filing_evidence_id),
    summary: 'stub comparison',
    items,
    tone_shifts: [],
    not_found: [],
  };
}

function plainStub(input) {
  const question = (input.match(/QUESTION: (.*)/) || [])[1] || '';
  const excerpts = excerptLines(input);
  const ranked = excerpts.map((e) => ({ ...e, s: score(question, e.text) })).sort((a, b) => b.s - a.s);
  const top = ranked.filter((e) => e.s >= 3).slice(0, 2);
  if (!top.length) return { answer: 'Not in the excerpts.', refused: true, refusal_reason: 'not in excerpts', quotes: [] };
  return {
    answer: top.map((e) => e.text).join(' ').slice(0, 600),
    refused: false,
    refusal_reason: '',
    quotes: top.map((e, i) => ({
      document_id: e.docId,
      // The second quote is deliberately altered so the harness has to catch a
      // quote the document does not contain. This exercises the verifier.
      quote: i === 1 ? e.text.replace(/\d/, (d) => String((Number(d) + 1) % 10)) : e.text,
    })),
  };
}

export function installStub() {
  const real = globalThis.fetch;
  // STUB_FAIL_AFTER=6 makes the stub start returning 429 after six successful
  // calls, which is how the resume path is tested without spending quota.
  const failAfter = Number(process.env.STUB_FAIL_AFTER || 0);
  let served = 0;
  const fail503 = new Set(String(process.env.STUB_503_CALLS || '').split(',').map(Number).filter(Boolean));
  globalThis.fetch = async (url, init) => {
    if (!String(url).includes('generativelanguage.googleapis.com')) return real(url, init);
    served += 1;
    // STUB_503_CALLS=1,2 answers those call numbers with a 503 "high demand",
    // which is how the retry path is tested without spending quota.
    if (fail503.has(served)) {
      return new Response(
        JSON.stringify({ error: { message: 'stub-model is currently experiencing high demand (stub 503).' } }),
        { status: 503, headers: { 'content-type': 'application/json' } },
      );
    }
    if (failAfter && served > failAfter) {
      return new Response(
        JSON.stringify({ error: { message: 'Rate limit exceeded for model stub-model (limit: 20 requests per day on Free Tier).', code: 'too_many_requests' } }),
        { status: 429, headers: { 'content-type': 'application/json' } },
      );
    }
    const body = JSON.parse(init.body || '{}');
    const input = body.input || '';
    let payload;
    if (input.includes('FILED-DOCUMENT GUIDANCE CANDIDATES')) payload = compareStub(input);
    else if (input.includes('Copy your supporting sentences exactly')) payload = plainStub(input);
    else payload = askStub(input);
    return new Response(
      JSON.stringify({
        status: 'completed',
        steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify(payload) }] }],
        usage: { total_input_tokens: 0, total_output_tokens: 0, stub: true },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };
}
