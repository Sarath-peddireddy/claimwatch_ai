// Ablation arm (a): the plain model answer.
//
// Same retrieved excerpts as the shipped pipeline, same question, but the model
// writes the quotation text itself instead of returning sentence ids. This is
// the arm that can produce a quote the document does not contain, which is the
// whole point of measuring it next to the id-resolution pipeline.
import { detectTicker } from '../../src/core/ask.js';
import { search } from '../../src/core/retrieve.js';
import { resolveTicker } from '../../src/core/corpus.js';
import { generateJSON, modelName } from '../../src/core/gemini.js';

const SYSTEM = `You answer questions about companies' own financial disclosures, using only the excerpts supplied.

Rules:
- Every factual claim must be supported by an excerpt.
- For each excerpt you rely on, copy the exact sentence into "quote" and give its document id.
- If the excerpts do not contain the answer, set refused=true and return no quotes.
- Return JSON only.`;

const SCHEMA = {
  type: 'object',
  properties: {
    answer: { type: 'string' },
    refused: { type: 'boolean' },
    refusal_reason: { type: 'string' },
    quotes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          document_id: { type: 'string' },
          quote: { type: 'string', description: 'The exact sentence from the excerpt, copied character for character.' },
        },
        required: ['document_id', 'quote'],
      },
    },
  },
  required: ['answer', 'refused', 'quotes'],
};

const line = (s) => {
  const where = s.page ? `p. ${s.page}` : (s.section || '').slice(0, 70);
  return `[document ${s.docId}] (${s.role}, ${where}) ${s.text}`;
};

export async function plainAnswer({ question, ticker }) {
  const q = String(question || '').trim();
  const explicit = ticker ? resolveTicker(ticker) : null;
  const detected = explicit || detectTicker(q);
  const hits = search(q, { ticker: detected, k: 24 });
  if (!hits.length) {
    return { ok: true, refused: true, answer: 'No matching passage in the corpus.', refusalReason: 'no matching passages', quotes: [], calls: 1 };
  }
  const input = [
    `QUESTION: ${q}`,
    detected ? `COMPANY IN CORPUS: ${detected}` : '',
    '',
    'EXCERPTS:',
    hits.map(line).join('\n'),
    '',
    'Answer from these excerpts only. Copy your supporting sentences exactly into "quote". Return JSON.',
  ].filter(Boolean).join('\n');
  const { data, usage, model, trail } = await generateJSON({ system: SYSTEM, input, schema: SCHEMA, maxOutputTokens: 1200 });
  return {
    ok: true,
    refused: Boolean(data.refused) || !(data.quotes || []).length,
    answer: data.answer || '',
    refusalReason: data.refusal_reason || '',
    quotes: (data.quotes || []).map((x) => ({ docId: x.document_id, quote: x.quote })),
    usage,
    // The model that actually answered, not the head of the chain.
    model: model || modelName(),
    modelsTried: trail,
    calls: 1,
  };
}
