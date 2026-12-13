// The workflow: compare forward guidance in the SEC filing / press release with
// what management said on the earnings call, and flag where numbers or tone moved.
//
// The model never writes the quote. It returns sentence ids, and the server
// resolves each id back to the stored sentence, so a citation cannot be invented.
import { docsFor, resolveTicker, roleLabel } from './corpus.js';
import { guidanceCandidates } from './retrieve.js';
import { citationFor } from './cite.js';
import { sentenceById } from './corpus.js';
import { generateJSON, modelName, thinkingLevel } from './gemini.js';

const SYSTEM = `You are an equity research analyst building a guidance audit for one US-listed company.

You compare forward guidance stated in a company's filed documents (SEC filing, earnings press release) with what management said on the earnings call for the same quarter, and you flag where the numbers or the tone shifted.

Hard rules:
- Use only the candidate sentences supplied, identified by their ids. Never invent an id.
- Never write a quotation. Quote text is resolved from the ids you return.
- A filed-document id must start with the filing or press-release prefix. A call id must start with the call prefix. Do not cross them.
- If the filed documents contain no quantitative forward guidance, say so by setting filed_guidance_found=false and leaving filing_evidence_id empty. Do not manufacture guidance that is not there.
- If a guidance item appears on only one side, leave the other evidence id empty and set direction to "only_in_call" or "only_in_filing".
- Prefer specific, numeric guidance (revenue, EPS, margin, capex, segment outlook) over vague optimism.
- Return JSON only.`;

const SCHEMA = {
  type: 'object',
  properties: {
    company: { type: 'string' },
    period: { type: 'string', description: 'Fiscal period under discussion, e.g. "Q4 fiscal 2026" or "Q3 2026".' },
    filed_guidance_found: {
      type: 'boolean',
      description: 'True only if the filed documents state quantitative forward guidance.',
    },
    summary: {
      type: 'string',
      description: 'Two to four sentences. Say whether guidance moved, and name the largest change.',
    },
    items: {
      type: 'array',
      description: 'One entry per forward-guidance metric compared across the two sides.',
      items: {
        type: 'object',
        properties: {
          metric: { type: 'string', description: 'e.g. "Q4 revenue", "full-year adjusted EBITDA", "2026 capex".' },
          guidance_stated: { type: 'string', description: 'The guidance as stated, with its numbers.' },
          direction: {
            type: 'string',
            enum: [
              'reaffirmed', 'raised', 'lowered', 'narrowed', 'widened',
              'introduced', 'dropped', 'only_in_filing', 'only_in_call', 'unclear',
            ],
          },
          filing_evidence_id: { type: 'string', description: 'Sentence id from the filed-document candidates, or empty.' },
          call_evidence_id: { type: 'string', description: 'Sentence id from the earnings-call candidates, or empty.' },
          detail: { type: 'string', description: 'What changed and by how much. One or two sentences.' },
        },
        required: ['metric', 'guidance_stated', 'direction', 'detail'],
      },
    },
    tone_shifts: {
      type: 'array',
      description: 'Places where the language about the outlook changed in tone, with evidence on both sides where possible.',
      items: {
        type: 'object',
        properties: {
          topic: { type: 'string' },
          note: { type: 'string', description: 'How the tone moved: more cautious, more confident, hedged, dropped entirely.' },
          filing_evidence_id: { type: 'string' },
          call_evidence_id: { type: 'string' },
        },
        required: ['topic', 'note'],
      },
    },
    not_found: {
      type: 'array',
      description: 'Guidance topics an analyst would expect but that are absent from the corpus.',
      items: { type: 'string' },
    },
  },
  required: ['company', 'period', 'filed_guidance_found', 'summary', 'items', 'tone_shifts'],
};

// Candidate breadth is kept: it drives recall, and the measured prompt is not
// the bottleneck (AMD: 72 candidates, 16.5k characters, 5.4k input tokens, which
// a flash model reads in about a second). What is bounded here is the tail: a
// handful of candidates run past 400 characters and add nothing the model needs
// to pair a figure, so they are cut at a word boundary. The id stays whole, so
// the quote the reader sees is still the full stored sentence, resolved by id.
const CANDIDATE_CHAR_CAP = 480;

function clip(text) {
  if (text.length <= CANDIDATE_CHAR_CAP) return text;
  const cut = text.slice(0, CANDIDATE_CHAR_CAP);
  const at = cut.lastIndexOf(' ');
  return `${(at > 200 ? cut.slice(0, at) : cut).trimEnd()}...`;
}

const line = (s) => {
  const where = s.page ? `p. ${s.page}` : (s.section || '').slice(0, 70);
  return `[${s.id}] (${where}) ${clip(s.text)}`;
};

// A finished comparison is expensive (one model call, 20 to 50 seconds), so a
// warm serverless instance answers a repeat request from memory. Keyed by
// ticker only: the corpus is a committed snapshot, so it cannot go stale under
// a running instance.
const CACHE = new Map();
const CACHE_TTL_MS = 15 * 60 * 1000;

export const COMPARE_MODEL_BUDGET_MS = 26_000;

export function clearCompareCache() {
  CACHE.clear();
}

export async function compareGuidance({ ticker }) {
  const resolved = resolveTicker(ticker);
  if (!resolved) {
    return {
      ok: false,
      status: 'unknown_company',
      message: `No corpus for "${ticker}". Try one of the companies listed by /api/companies.`,
    };
  }
  const cached = CACHE.get(resolved);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    console.log(`[compare] cache hit ${resolved} (${Math.round((Date.now() - cached.at) / 1000)}s old)`);
    return cached.data;
  }

  const docs = docsFor(resolved);
  const filingSide = guidanceCandidates(resolved, ['press_release', 'filing'], 40);
  const callSide = guidanceCandidates(resolved, ['call'], 42);

  if (!filingSide.length && !callSide.length) {
    return {
      ok: false,
      status: 'no_candidates',
      message: `No forward-looking sentences found in the corpus for ${resolved}.`,
    };
  }

  const docLines = docs
    .map((d) => `- ${d.id} | ${roleLabel(d.role)} | ${d.form} | filed ${d.filingDate} | ${d.sourceUrl}`)
    .join('\n');

  const input = [
    `COMPANY: ${docs[0].company} (${resolved})`,
    '',
    'DOCUMENTS IN THE CORPUS:',
    docLines,
    '',
    'FILED-DOCUMENT GUIDANCE CANDIDATES (SEC filing and earnings press release):',
    filingSide.length ? filingSide.map(line).join('\n') : '(none found)',
    '',
    'EARNINGS-CALL GUIDANCE CANDIDATES (what management said on the call):',
    callSide.length ? callSide.map(line).join('\n') : '(none found)',
    '',
    'TASK:',
    '1. Identify each forward-guidance metric in this corpus.',
    '2. For each, decide whether the filed documents and the call say the same thing, and whether the number was raised, lowered, narrowed, widened, introduced or dropped.',
    '3. Flag tone shifts in how the outlook is described.',
    '4. Return the JSON object described by the schema. Use only the ids above.',
  ].join('\n');

  // One model call for the whole comparison. The budget is short on purpose:
  // the function ceiling is 60 seconds, and a compare that has not answered in
  // 26 is not going to make the reader's time back. On a miss this throws a
  // typed timeout, which the transport turns into a readable error; the client
  // keeps showing the recorded comparison instead of an empty panel.
  const started = Date.now();
  const { data, usage } = await generateJSON({
    system: SYSTEM,
    input,
    schema: SCHEMA,
    maxOutputTokens: 4096,
    deadlineMs: COMPARE_MODEL_BUDGET_MS,
    maxAttempts: 1,
  });

  const allowed = new Set([...filingSide, ...callSide].map((s) => s.id));
  const filingAllowed = new Set(filingSide.map((s) => s.id));
  const callAllowed = new Set(callSide.map((s) => s.id));
  const rejected = [];

  const resolve = (id, side) => {
    if (!id) return null;
    if (!allowed.has(id)) { rejected.push({ id, reason: 'id not among supplied candidates' }); return null; }
    if (side === 'filing' && !filingAllowed.has(id)) { rejected.push({ id, reason: 'wrong side: expected a filed-document id' }); return null; }
    if (side === 'call' && !callAllowed.has(id)) { rejected.push({ id, reason: 'wrong side: expected a call id' }); return null; }
    const s = sentenceById(id);
    if (!s) { rejected.push({ id, reason: 'unknown sentence id' }); return null; }
    return citationFor(s);
  };

  const items = (data.items || []).map((it) => ({
    metric: it.metric,
    guidanceStated: it.guidance_stated,
    direction: it.direction || 'unclear',
    detail: it.detail,
    filing: resolve(it.filing_evidence_id, 'filing'),
    call: resolve(it.call_evidence_id, 'call'),
  }));

  const toneShifts = (data.tone_shifts || []).map((t) => ({
    topic: t.topic,
    note: t.note,
    filing: resolve(t.filing_evidence_id, 'filing'),
    call: resolve(t.call_evidence_id, 'call'),
  }));

  const withEvidence = items.filter((i) => i.filing || i.call);
  const citedTone = toneShifts.filter((t) => t.filing || t.call);

  if (!withEvidence.length && !citedTone.length) {
    return {
      ok: false,
      status: 'no_cited_findings',
      elapsedMs: Date.now() - started,
      ticker: resolved,
      company: docs[0].company,
      summary: data.summary || '',
      message: 'The comparison produced no finding that could be tied to a sentence in the corpus, so nothing is reported.',
      rejected,
    };
  }

  const result = {
    ok: true,
    ticker: resolved,
    company: docs[0].company,
    period: data.period || '',
    summary: data.summary || '',
    filedGuidanceFound: Boolean(data.filed_guidance_found),
    items: withEvidence,
    toneShifts: citedTone,
    droppedItems: items.length - withEvidence.length,
    notFound: data.not_found || [],
    rejected,
    model: modelName(),
    thinking: thinkingLevel(),
    elapsedMs: Date.now() - started,
    usage,
    sources: docs.map((d) => ({
      id: d.id,
      role: d.role,
      roleLabel: roleLabel(d.role),
      title: d.title,
      form: d.form,
      filingDate: d.filingDate,
      url: d.sourceUrl,
    })),
    reviewed: { filingCandidates: filingSide.length, callCandidates: callSide.length },
  };

  CACHE.set(resolved, { at: Date.now(), data: result });
  return result;
}
