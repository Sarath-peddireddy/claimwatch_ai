// Eval harness.
//
//   npm run eval            real run: needs GEMINI_API_KEY
//   npm run eval:baseline   no-key retrieval baseline: proves the harness runs,
//                           prints numbers that are NOT the model's numbers
//
// Three scores, as the brief asks:
//   answer accuracy   - answerable questions whose answer contains every expected fact
//   citation accuracy - answerable questions that were answered, whose every citation
//                       resolves to a verbatim corpus sentence, and where at least one
//                       cited sentence contains the expected supporting passage
//   refusal rate      - unanswerable questions the system refused
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import questionsDoc from './questions.json' with { type: 'json' };
import { askQuestion } from '../src/core/ask.js';
import { compareGuidance } from '../src/core/compare.js';
import { docsFor, sentenceById } from '../src/core/corpus.js';
import { search } from '../src/core/retrieve.js';
import { normalizeForMatch } from '../src/core/text.js';
import { isConfigured, modelName } from '../src/core/gemini.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const BASELINE = process.argv.includes('--baseline');
const ONLY = (() => {
  const i = process.argv.indexOf('--only');
  return i >= 0 ? process.argv[i + 1] : null;
})();

const QUESTIONS = questionsDoc.questions;

function flatten(result, route) {
  if (route === 'ask') return result.answer || '';
  const parts = [result.summary || ''];
  for (const it of result.items || []) {
    parts.push(`${it.metric}: ${it.guidanceStated} (${it.direction}) ${it.detail}`);
  }
  for (const t of result.toneShifts || []) parts.push(`${t.topic}: ${t.note}`);
  return parts.join(' ');
}

function collectCitations(result, route) {
  if (route === 'ask') return result.citations || [];
  const out = [];
  for (const it of result.items || []) {
    if (it.filing) out.push(it.filing);
    if (it.call) out.push(it.call);
  }
  for (const t of result.toneShifts || []) {
    if (t.filing) out.push(t.filing);
    if (t.call) out.push(t.call);
  }
  return out;
}

function citationsVerbatim(citations) {
  if (!citations.length) return false;
  for (const c of citations) {
    const sentence = sentenceById(c.sentenceId);
    if (!sentence) return false;
    if (normalizeForMatch(sentence.text) !== normalizeForMatch(c.quote)) return false;
  }
  return true;
}

const matchesAny = (patterns, text) => patterns.some((p) => new RegExp(p, 'i').test(text));
const matchesAll = (patterns, text) => patterns.every((p) => new RegExp(p, 'i').test(text));

// Integrity check on the question file: an expected answer that no sentence in
// the corpus supports is a data error, not a model failure.
function validateQuestion(q) {
  if (!q.anchors || !q.anchors.length) return q.answerable ? 'answerable question has no anchor' : null;
  const corpus = docsFor(q.company).flatMap((d) => d.paragraphs.map((p) => p.text)).join(' ');
  const missing = q.anchors.filter((a) => !new RegExp(a, 'i').test(corpus));
  return missing.length ? `anchor not found in ${q.company} corpus: ${missing.join(' | ')}` : null;
}

async function runBaseline(q) {
  const hits = search(q.question, { ticker: q.company, k: 3 });
  const citations = hits.map((h) => {
    const doc = docsFor(q.company).find((d) => d.id === h.docId);
    return { sentenceId: h.id, quote: h.text, docId: h.docId, url: doc ? doc.sourceUrl : '' };
  });
  return {
    ok: true,
    refused: hits.length === 0,
    answer: hits.length ? hits.slice(0, 2).map((h) => h.text).join(' ') : 'No matching passage.',
    citations,
    items: [],
    toneShifts: [],
    summary: hits.length ? hits[0].text : '',
  };
}

async function main() {
  if (!BASELINE && !isConfigured()) {
    console.error('GEMINI_API_KEY is not set.');
    console.error('The harness is shipped and runnable, but the model-backed numbers cannot be produced without a key.');
    console.error('Run `npm run eval:baseline` to check the harness end to end without a key (those numbers are a retrieval baseline, not the eval result).');
    process.exit(2);
  }

  const dataErrors = QUESTIONS.map((q) => ({ id: q.id, error: validateQuestion(q) })).filter((x) => x.error);
  const rows = [];
  const selected = ONLY ? QUESTIONS.filter((q) => q.company === ONLY || q.id === ONLY) : QUESTIONS;

  console.log(`\n${BASELINE ? 'BASELINE (retrieval only, no model)' : `MODEL RUN (${modelName()})`} — ${selected.length} questions\n`);

  for (const q of selected) {
    if (dataErrors.some((e) => e.id === q.id)) {
      rows.push({ q, status: 'data-error', note: dataErrors.find((e) => e.id === q.id).error });
      continue;
    }
    let result;
    let failure = null;
    try {
      result = BASELINE
        ? await runBaseline(q)
        : q.route === 'compare'
          ? await compareGuidance({ ticker: q.company })
          : await askQuestion({ question: q.question, ticker: q.company });
    } catch (err) {
      failure = err.message;
      rows.push({ q, status: 'error', note: err.message });
      continue;
    }

    const flat = flatten(result, q.route);
    const citations = collectCitations(result, q.route);
    const refused = q.route === 'ask' ? Boolean(result.refused) : result.ok === false;
    const answered = !refused;

    const factsOk = q.answerable ? matchesAll(q.expect || [], flat) : null;
    const verbatim = answered && citationsVerbatim(citations);
    const anchored = answered && citations.length > 0 && matchesAny(q.anchors || ['$^'], citations.map((c) => c.quote).join(' '));
    const citesOk = q.answerable ? Boolean(answered && verbatim && anchored) : null;

    rows.push({
      q,
      status: 'ok',
      refused,
      answered,
      factsOk,
      citesOk,
      verbatim,
      anchored,
      citations: citations.length,
      answer: flat.slice(0, 240),
      failure,
    });
    const mark = q.answerable
      ? `${factsOk ? 'fact:yes' : 'fact:NO '} ${citesOk ? 'cite:yes' : 'cite:NO '}`
      : `${refused ? 'refused' : 'ANSWERED (should have refused)'}`;
    console.log(`${q.id.padEnd(9)} ${q.company.padEnd(5)} ${q.route.padEnd(8)} ${mark}`);
  }

  const answerable = rows.filter((r) => r.status === 'ok' && r.q.answerable);
  const unanswerable = rows.filter((r) => r.status === 'ok' && !r.q.answerable);
  const pct = (n, d) => (d ? `${((100 * n) / d).toFixed(1)}%` : 'n/a');

  const answerHits = answerable.filter((r) => r.factsOk).length;
  const citeHits = answerable.filter((r) => r.citesOk).length;
  const refusals = unanswerable.filter((r) => r.refused).length;
  const errors = rows.filter((r) => r.status !== 'ok');

  const summary = {
    mode: BASELINE ? 'baseline_retrieval_only' : 'model',
    model: BASELINE ? null : modelName(),
    ranAt: new Date().toISOString(),
    corpusHash: crypto.createHash('sha256').update(await fs.readFile(path.join(ROOT, 'corpus', 'bundle.js'))).digest('hex').slice(0, 16),
    questions: rows.length,
    answerAccuracy: { correct: answerHits, total: answerable.length, pct: pct(answerHits, answerable.length) },
    citationAccuracy: { correct: citeHits, total: answerable.length, pct: pct(citeHits, answerable.length) },
    refusalRate: { refused: refusals, total: unanswerable.length, pct: pct(refusals, unanswerable.length) },
    dataErrors: dataErrors.length,
    errors: errors.map((r) => ({ id: r.q.id, note: r.note })),
    perQuestion: rows.map((r) => ({
      id: r.q.id, company: r.q.company, route: r.q.route, answerable: r.q.answerable,
      status: r.status, refused: r.refused ?? null, factsOk: r.factsOk ?? null, citesOk: r.citesOk ?? null,
      citations: r.citations ?? 0, note: r.note || null,
    })),
  };

  console.log('\n' + '─'.repeat(64));
  if (BASELINE) {
    console.log('BASELINE RUN — these are NOT the eval numbers.');
    console.log('Retrieval only: it returns the top passages and never refuses, so the');
    console.log('numbers below measure the harness, not the research assistant.');
    console.log('─'.repeat(64));
  }
  console.log(`answer accuracy    ${pct(answerHits, answerable.length)}   (${answerHits}/${answerable.length} answerable questions)`);
  console.log(`citation accuracy  ${pct(citeHits, answerable.length)}   (${citeHits}/${answerable.length} answerable questions)`);
  console.log(`refusal rate       ${pct(refusals, unanswerable.length)}   (${refusals}/${unanswerable.length} unanswerable questions)`);
  if (dataErrors.length) {
    console.log(`\n${dataErrors.length} question data error(s):`);
    dataErrors.forEach((e) => console.log(`  ${e.id}: ${e.error}`));
  }
  if (errors.length) {
    console.log(`\n${errors.length} question(s) could not be scored:`);
    errors.forEach((e) => console.log(`  ${e.q.id}: ${e.note}`));
  }

  const outDir = path.join(ROOT, 'eval', 'results');
  await fs.mkdir(outDir, { recursive: true });
  const file = path.join(outDir, BASELINE ? 'baseline.json' : 'latest.json');
  await fs.writeFile(file, JSON.stringify(summary, null, 2));
  console.log(`\nwrote ${path.relative(ROOT, file)}`);
  process.exit(dataErrors.length || errors.length ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
