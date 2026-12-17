// Cited question answering over the corpus. Used by the UI and by the eval.
import { companies, docsFor, resolveTicker } from './corpus.js';
import { search } from './retrieve.js';
import { citationFor } from './cite.js';
import { sentenceById } from './corpus.js';
import { generateJSON, MODEL_BUDGET_MS, modelName } from './gemini.js';

const SYSTEM = `You answer questions about companies' own financial disclosures, using only the excerpts supplied.

Hard rules:
- Every factual claim must be supported by an excerpt, cited by its id. Never invent an id and never write quotation text: quote text is resolved from the ids you return.
- If the excerpts do not contain the answer, set refused=true, explain in one sentence what is missing, and return no citations. Do not use outside knowledge, do not estimate, do not guess a number.
- If the excerpts only partly answer the question, answer the part that is supported and say plainly what is not covered.
- Keep the answer to two or three sentences. Lead with the number or the fact.
- Return JSON only.`;

const SCHEMA = {
  type: 'object',
  properties: {
    answer: { type: 'string', description: 'Two or three sentences, plain prose, no markdown.' },
    refused: { type: 'boolean', description: 'True when the excerpts do not answer the question.' },
    refusal_reason: { type: 'string', description: 'One sentence on what is missing. Empty when not refusing.' },
    citations: {
      type: 'array',
      description: 'One entry per excerpt relied on. Empty when refusing.',
      items: {
        type: 'object',
        properties: {
          sentence_id: { type: 'string', description: 'Excerpt id, exactly as supplied.' },
          supports: { type: 'string', description: 'The part of the answer this excerpt supports.' },
        },
        required: ['sentence_id', 'supports'],
      },
    },
  },
  required: ['answer', 'refused', 'citations'],
};

const line = (s) => {
  const where = s.page ? `p. ${s.page}` : (s.section || '').slice(0, 70);
  return `[${s.id}] (${s.role}, ${where}) ${s.text}`;
};

// Words that appear in a legal name but carry no company signal.
const NAME_STOPWORDS = new Set(['corporation', 'incorporated', 'company', 'holding', 'corp', 'limited', 'group']);

export function detectTicker(question) {
  const q = String(question || '').toLowerCase();

  // A ticker as a standalone token is the strongest signal.
  for (const c of companies()) {
    if (new RegExp(`\\b${c.ticker.toLowerCase()}\\b`).test(q)) return c.ticker;
  }

  // Otherwise the longest company-name word that appears as a whole word wins.
  // Whole words matter: "micro" must not match inside "Microsoft", which used
  // to route a Microsoft question to AMD and produce a refusal about the wrong
  // company.
  let best = null;
  for (const c of companies()) {
    const words = c.name.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/)
      .filter((w) => w.length > 3 && !NAME_STOPWORDS.has(w));
    for (const w of words) {
      if (!new RegExp(`\\b${w}\\b`).test(q)) continue;
      if (!best || w.length > best.length) best = { ticker: c.ticker, length: w.length };
    }
  }
  return best ? best.ticker : null;
}

export async function askQuestion({ question, ticker }) {
  const q = String(question || '').trim();
  if (q.length < 4) return { ok: false, status: 'bad_request', message: 'Ask a longer question.' };

  const explicit = ticker ? resolveTicker(ticker) : null;
  const detected = explicit || detectTicker(q);
  const hits = search(q, { ticker: detected, k: 24 });

  if (!hits.length) {
    return {
      ok: true,
      refused: true,
      answer: 'The corpus has no passage that matches this question, so there is nothing to cite.',
      refusalReason: 'no matching passages in the corpus',
      citations: [],
      company: detected,
      model: modelName(),
      retrieval: [],
    };
  }

  const input = [
    `QUESTION: ${q}`,
    detected ? `COMPANY IN CORPUS: ${detected}` : '',
    '',
    'EXCERPTS:',
    hits.map(line).join('\n'),
    '',
    'Answer from these excerpts only, citing ids. Return JSON.',
  ].filter(Boolean).join('\n');

  const { data, usage, model, trail } = await generateJSON({
    system: SYSTEM,
    input,
    schema: SCHEMA,
    maxOutputTokens: 1200,
    // Under the route's own deadline (50s), so the model client returns its own
    // clean timeout instead of the transport cutting a live socket.
    deadlineMs: MODEL_BUDGET_MS,
  });

  const allowed = new Set(hits.map((h) => h.id));
  const rejected = [];
  const cited = [];
  for (const c of data.citations || []) {
    if (!allowed.has(c.sentence_id)) { rejected.push({ id: c.sentence_id, reason: 'id not among retrieved excerpts' }); continue; }
    const s = sentenceById(c.sentence_id);
    if (!s) { rejected.push({ id: c.sentence_id, reason: 'unknown sentence id' }); continue; }
    cited.push({ ...citationFor(s), supports: c.supports || '' });
  }

  const refused = Boolean(data.refused) || cited.length === 0;
  return {
    ok: true,
    refused,
    answer: refused && cited.length === 0 && !data.refused
      ? 'No answer: the model produced no citation that could be verified against the corpus.'
      : data.answer,
    refusalReason: refused ? (data.refusal_reason || (cited.length === 0 ? 'no verifiable citation' : '')) : '',
    citations: refused ? [] : cited,
    company: detected,
    rejected,
    model,
    modelsTried: trail,
    usage,
    retrieval: hits.map((h) => ({ id: h.id, score: h.score, role: h.role })),
  };
}
