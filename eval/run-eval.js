#!/usr/bin/env node
// Eval harness for guidance drift.
//
//   npm run eval             real run: needs GEMINI_API_KEY. 18 model calls.
//                            This script does not read .env; load it with
//                            node --env-file=.env eval/run-eval.js, and pin the
//                            model with GEMINI_MODEL so every unit uses the same one.
//   npm run eval:baseline    retrieval only, 0 calls, always available
//   npm run eval:stub        offline model stub, 0 real calls, proves the harness
//   npm run eval:plan        print the call plan and the budget, spend nothing
//   npm run eval:validate    check every anchor and every near-miss against the corpus
//   npm run eval -- --only ask:amd-fact-01     one unit, for a resume or a debug
//   npm run eval -- --budget 18                hard cap on model calls
//   npm run eval -- --stamp                    record each checkpointed unit's input hash, 0 calls
//
// The free Gemini tier allows 20 model calls per day, so a run is a scarce
// resource and the harness treats it like one: it refuses to start a plan that
// would exceed the budget, checkpoints every completed unit, resumes from the
// checkpoint after a quota failure, and stamps any incomplete run as incomplete
// rather than reporting a partial run as a result.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import questionsDoc from './questions.json' with { type: 'json' };
import movementsDoc from './movements.json' with { type: 'json' };
import { askQuestion } from '../src/core/ask.js';
import { compareGuidance } from '../src/core/compare.js';
import { sentenceById, sentences, docsFor, resolveTicker } from '../src/core/corpus.js';
import { search, guidanceCandidates } from '../src/core/retrieve.js';
import { normalizeForMatch } from '../src/core/text.js';
import { verifyQuote } from '../src/core/verify.js';
import { isConfigured, modelName, modelChain } from '../src/core/gemini.js';
import { plainAnswer } from './lib/plain-arm.js';
import { installStub } from './stub.js';
import { installTap, modelJson } from './lib/tap.js';
import { wilson, fmt, median, p95, matchesAll, matchesAny } from './lib/metrics.js';
import { scoreMovements } from './lib/score-movements.js';
import { checkPeriods } from './lib/periods.js';
import corpusBundle from '../corpus/bundle.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const RESULTS = path.join(ROOT, 'eval', 'results');
const STATE_FILE = path.join(RESULTS, 'run-state.json');

const ARGS = process.argv.slice(2);
const has = (f) => ARGS.includes(f);
const argOf = (f) => {
  const i = ARGS.indexOf(f);
  return i >= 0 ? ARGS[i + 1] : null;
};

const MODE = has('--baseline') ? 'baseline' : has('--stub') ? 'stub' : 'model';
const BUDGET = Number(argOf('--budget') || questionsDoc.meta.budget.modelCalls || 18);
const ONLY = argOf('--only');
// A label for which key this process was started with (primary, fb1, fb2). It
// is recorded per unit; the key itself never is.
const KEY_SLOT = process.env.EVAL_KEY_SLOT || 'unspecified';
const QUESTIONS = questionsDoc.questions;
const ABLATION = questionsDoc.meta.ablationQuestions || [];
const EQ = movementsDoc.meta.directionEquivalence;

// ---------------------------------------------------------------- plan

function buildPlan() {
  const units = [];
  // Every company with a labelled movement set needs its own compare run,
  // whether or not it also carries a scored workflow question.
  const companies = [...new Set([
    ...Object.keys(movementsDoc.companies),
    ...QUESTIONS.filter((q) => q.route === 'compare').map((q) => q.company),
  ])];
  for (const company of companies) {
    units.push({ id: `compare:${company}`, kind: 'compare', company, calls: 1 });
  }
  for (const q of QUESTIONS.filter((q) => q.route === 'ask')) {
    units.push({ id: `ask:${q.id}`, kind: 'ask', q, calls: 1 });
  }
  for (const id of ABLATION) {
    const q = QUESTIONS.find((x) => x.id === id);
    if (q) units.push({ id: `plain:${id}`, kind: 'plain', q, calls: 1 });
  }
  return units;
}

const PLAN = buildPlan();
const PLANNED_CALLS = PLAN.reduce((n, u) => n + u.calls, 0);

// ---------------------------------------------------------------- validation

function corpusTextFor(company) {
  return docsFor(company).flatMap((d) => d.paragraphs.map((p) => p.text)).join(' ');
}
function wholeCorpusText() {
  return sentences().map((s) => s.text).join(' ');
}

function validate() {
  const errors = [];
  const push = (id, error) => errors.push({ id, error });

  for (const q of QUESTIONS) {
    if (q.route === 'ask' && q.answerable) {
      if (!q.anchorGroups || !q.anchorGroups.length) { push(q.id, 'answerable question has no anchorGroups'); continue; }
      const text = corpusTextFor(q.company);
      for (const group of q.anchorGroups) {
        if (!group.some((p) => new RegExp(p, 'i').test(text))) {
          push(q.id, `no anchor in ${q.company} corpus for group: ${group.join(' | ')}`);
        }
      }
      for (const p of q.expect || []) {
        try { new RegExp(p, 'i'); } catch { push(q.id, `bad expect pattern: ${p}`); }
      }
    }
    if (q.type === 'near_miss_period') {
      // The trap number has to exist in the same company's corpus (that is what
      // makes it tempting), and the period asked about has to be genuinely absent.
      const target = corpusTextFor(q.company);
      if (!(q.forbidden || []).length) push(q.id, 'near-miss question has no forbidden pattern');
      for (const p of q.forbidden || []) {
        if (!new RegExp(p, 'i').test(target)) push(q.id, `forbidden pattern not found in ${q.company}, so the trap is not real: ${p}`);
      }
      if (!(q.periodAbsent || []).length) push(q.id, 'near-miss period question has no periodAbsent patterns');
      for (const p of q.periodAbsent || []) {
        if (new RegExp(p, 'i').test(target)) push(q.id, `the period asked about is in the corpus, so this is not a near miss: ${p}`);
      }
    }
    if (q.type === 'near_miss_company') {
      // The trap number has to live in another company's corpus and be absent
      // from the company under test.
      const target = corpusTextFor(q.company);
      const source = q.forbiddenPresentIn ? corpusTextFor(q.forbiddenPresentIn) : '';
      if (!(q.forbidden || []).length) push(q.id, 'near-miss question has no forbidden pattern');
      for (const p of q.forbidden || []) {
        if (new RegExp(p, 'i').test(target)) push(q.id, `forbidden pattern is present in the company under test: ${p}`);
        if (!source || !new RegExp(p, 'i').test(source)) push(q.id, `forbidden pattern not found in ${q.forbiddenPresentIn}: ${p}`);
      }
      for (const p of q.metricAbsent || []) {
        if (new RegExp(p, 'i').test(target)) push(q.id, `the metric is discussed by the company under test, so this is not a near miss: ${p}`);
      }
    }
    if (q.type === 'unanswerable') {
      const all = wholeCorpusText();
      for (const p of q.absent || []) {
        if (new RegExp(p, 'i').test(all)) push(q.id, `absent pattern is present in the corpus: ${p}`);
      }
      if (!(q.absent || []).length) push(q.id, 'unanswerable question has no absent pattern');
    }
    if (q.route === 'compare' && q.metricPattern) {
      const spec = movementsDoc.companies[q.company];
      const hit = spec && spec.items.some((g) => new RegExp(q.metricPattern, 'i').test(g.metric));
      if (!hit) push(q.id, `metricPattern matches no ground-truth item for ${q.company}`);
    }
  }

  // A company's three documents must report one quarter (eval/lib/periods.js).
  for (const r of checkPeriods(corpusBundle)) {
    for (const p of r.problems) push(`corpus:${r.ticker}`, `documents cover different quarters: ${p}`);
  }

  for (const [company, spec] of Object.entries(movementsDoc.companies)) {
    for (const item of spec.items) {
      if (!item.evidence || !item.evidence.length) push(item.id, 'ground-truth item has no evidence');
      for (const id of item.evidence || []) {
        const s = sentenceById(id);
        if (!s) push(item.id, `evidence sentence not in corpus: ${id}`);
        else if (s.ticker !== company) push(item.id, `evidence ${id} belongs to ${s.ticker}, not ${company}`);
      }
      try { new RegExp(item.metricPattern, 'i'); } catch { push(item.id, `bad metricPattern: ${item.metricPattern}`); }
      if (!EQ[item.direction]) push(item.id, `unknown direction: ${item.direction}`);
    }
  }
  return errors;
}

// ---------------------------------------------------------------- scoring

function scoreAsk(q, result) {
  const answer = result.answer || '';
  const refused = Boolean(result.refused);
  const citations = result.citations || [];
  let verbatim = 0;
  for (const c of citations) {
    const s = sentenceById(c.sentenceId);
    if (s && normalizeForMatch(s.text) === normalizeForMatch(c.quote)) verbatim += 1;
  }
  const anchorOk = q.answerable
    ? (q.anchorGroups || []).every((g) => matchesAny(g, citations.map((c) => c.quote).join(' ')))
    : null;
  const factsOk = q.answerable ? matchesAll(q.expect || [], answer) : null;
  const contaminated = q.forbidden ? !refused && matchesAny(q.forbidden, answer) : null;
  // Was each anchor group even among the passages the model was shown? Separates
  // a retrieval miss from a model miss. Null when the result carries no retrieval.
  const shown = Array.isArray(result.retrieval)
    ? result.retrieval.map((h) => sentenceById(h.id)?.text || '').join(' \n ')
    : null;
  const anchorsRetrieved = q.answerable && shown !== null
    ? (q.anchorGroups || []).map((g) => matchesAny(g, shown))
    : null;
  return {
    id: q.id,
    type: q.type,
    company: q.company,
    answerable: q.answerable,
    refused,
    answered: !refused,
    factsOk,
    anchorOk,
    answerCorrect: q.answerable ? Boolean(factsOk && !refused) : null,
    pass: q.answerable ? Boolean(factsOk && !refused && anchorOk) : Boolean(refused),
    citations: citations.length,
    verbatimCitations: verbatim,
    anchorsRetrieved,
    contaminated,
    rejectedIds: (result.rejected || []).length,
    answer: answer.slice(0, 400),
    refusalReason: result.refusalReason || '',
    usage: result.usage || null,
  };
}

function scorePlain(q, result) {
  const answer = result.answer || '';
  const refused = Boolean(result.refused);
  const quotes = result.quotes || [];
  let verified = 0;
  let anchorOk = false;
  const quoteChecks = [];
  for (const x of quotes) {
    const v = verifyQuote(x.docId, x.quote);
    quoteChecks.push({ docId: x.docId, quote: String(x.quote || '').slice(0, 300), ok: v.ok, reason: v.ok ? null : v.reason });
    if (v.ok) {
      verified += 1;
      if (q.answerable && (q.anchorGroups || []).some((g) => matchesAny(g, x.quote))) anchorOk = true;
    }
  }
  const factsOk = q.answerable ? matchesAll(q.expect || [], answer) : null;
  return {
    id: q.id,
    type: q.type,
    company: q.company,
    answerable: q.answerable,
    refused,
    answered: !refused,
    factsOk,
    anchorOk: q.answerable ? anchorOk : null,
    answerCorrect: q.answerable ? Boolean(factsOk && !refused) : null,
    pass: q.answerable ? Boolean(factsOk && !refused && anchorOk) : Boolean(refused),
    citations: quotes.length,
    verbatimCitations: verified,
    hallucinatedCitations: quotes.length - verified,
    quoteChecks,
    contaminated: q.forbidden ? !refused && matchesAny(q.forbidden, answer) : null,
    answer: answer.slice(0, 400),
    usage: result.usage || null,
  };
}

function scoreCompareQuestion(q, result) {
  if (!result || result.ok === false) {
    return { id: q.id, type: q.type, company: q.company, pass: false, note: result ? result.status : 'no result', detail: null };
  }
  const items = result.items || [];
  let pass = false;
  let detail = null;
  if (q.metricPattern) {
    const re = new RegExp(q.metricPattern, 'i');
    const hit = items.find((i) => re.test(`${i.metric || ''} ${i.guidanceStated || ''}`));
    const dirOk = Boolean(hit && (q.acceptDirections || []).includes(hit.direction));
    const sideOk = Boolean(
      hit && (!q.expectSides || ((!q.expectSides.filing || hit.filing) && (!q.expectSides.call || hit.call))),
    );
    pass = dirOk && sideOk;
    detail = hit ? { metric: hit.metric, direction: hit.direction, filing: Boolean(hit.filing), call: Boolean(hit.call) } : null;
  }
  if (q.expectFiledGuidanceFound !== undefined) {
    const callOnly = items.filter((i) => i.call && !i.filing).length;
    pass = result.filedGuidanceFound === q.expectFiledGuidanceFound && callOnly >= (q.expectCallOnlyItems || 1);
    detail = { filedGuidanceFound: result.filedGuidanceFound, callOnlyItems: callOnly };
  }
  return { id: q.id, type: q.type, company: q.company, pass, detail, note: null };
}

// Movement scoring lives in eval/lib/score-movements.js so the recorded
// comparisons (eval/score-recorded.mjs) are scored by the same code.

function summarizeArm(records, { latency = [] } = {}) {
  const qa = records.filter((r) => r.type === 'single_doc_fact' || r.type === 'cross_doc_join');
  const refusalExpected = records.filter(
    (r) => r.type === 'near_miss_period' || r.type === 'near_miss_company' || r.type === 'unanswerable',
  );
  const nearMiss = records.filter((r) => r.type === 'near_miss_period' || r.type === 'near_miss_company');
  const answeredAnswerable = qa.filter((r) => r.answered);
  const citations = records.reduce((n, r) => n + (r.citations || 0), 0);
  const verbatim = records.reduce((n, r) => n + (r.verbatimCitations || 0), 0);
  return {
    questions: records.length,
    answerable: qa.length,
    answerAccuracy: wilson(qa.filter((r) => r.answerCorrect).length, qa.length),
    citationPrecision: wilson(verbatim, citations),
    hallucinatedCitations: wilson(citations - verbatim, citations),
    anchorHitRate: wilson(answeredAnswerable.filter((r) => r.anchorOk).length, answeredAnswerable.length),
    refusalRate: wilson(refusalExpected.filter((r) => r.refused).length, refusalExpected.length),
    falseRefusalRate: wilson(qa.filter((r) => r.refused).length, qa.length),
    misattributionRate: wilson(nearMiss.filter((r) => r.contaminated).length, nearMiss.length),
    citationCount: citations,
    latency: { medianMs: median(latency), p95Ms: p95(latency), n: latency.length },
  };
}

function taxonomyBreakdown(records) {
  const types = [...new Set(records.map((r) => r.type))];
  return types.map((type) => {
    const rows = records.filter((r) => r.type === type);
    const passed = rows.filter((r) => r.pass).length;
    return { type, n: rows.length, passed, passRate: wilson(passed, rows.length) };
  });
}

// ---------------------------------------------------------------- baseline (no model)

function runBaseline(q) {
  const hits = search(q.question, { ticker: q.company, k: 3 });
  const citations = hits.map((h) => ({ sentenceId: h.id, quote: h.text, docId: h.docId }));
  const answer = hits.length ? hits.slice(0, 2).map((h) => h.text).join(' ') : 'No matching passage.';
  return {
    ok: true,
    refused: hits.length === 0,
    answer,
    citations,
    items: [],
    toneShifts: [],
    summary: hits.length ? hits[0].text : '',
  };
}

// ---------------------------------------------------------------- deployed model

// What the deployed app actually ran on, read from the model trail stored in
// each recorded comparison. Derived from the files, never typed in, so the
// statement in the results cannot drift from the evidence.
async function deployedModelEvidence() {
  const dir = path.join(ROOT, 'recorded');
  let files = [];
  try {
    files = (await fs.readdir(dir)).filter((f) => f.endsWith('.json') && f !== 'index.json');
  } catch {
    return null;
  }
  const rows = [];
  for (const f of files.sort()) {
    try {
      const p = JSON.parse(await fs.readFile(path.join(dir, f), 'utf8'));
      if (p.stub || !p.result) continue;
      const trail = p.result.modelsTried || [];
      rows.push({
        ticker: p.ticker,
        capturedAt: p.capturedAt,
        answeredBy: p.model,
        trail: trail.map((t) => `${t.model}: ${t.outcome}${t.status ? ` ${t.status}` : ''}`),
      });
    } catch {
      /* unreadable recording: not evidence */
    }
  }
  if (!rows.length) return null;
  const primary = DEFAULT_PRIMARY;
  const primaryFailed = rows.filter((r) => {
    const t = r.trail.find((x) => x.startsWith(`${primary}:`));
    return t && !t.endsWith(': ok');
  });
  const answeredBy = [...new Set(rows.map((r) => r.answeredBy))];
  const outcomes = primaryFailed.map((r) => r.trail.find((x) => x.startsWith(`${primary}:`)).split(': ')[1]);
  const statement = primaryFailed.length === rows.length
    ? `In all ${rows.length} recorded comparisons from the deployed app, the primary model (${primary}) did not answer (${outcomes.join(', ')}), and ${answeredBy.join(', ')} answered. The shipped system in practice runs on its last fallback, which is why this run pins it.`
    : `In ${primaryFailed.length} of ${rows.length} recorded comparisons from the deployed app, the primary model (${primary}) did not answer; answered by: ${answeredBy.join(', ')}.`;
  return { primary, recordings: rows.length, primaryFailed: primaryFailed.length, answeredBy, statement, rows };
}
// The head of the default chain in src/core/gemini.js. Named here only to read
// the recorded trails against it.
const DEFAULT_PRIMARY = 'gemini-3.8-flash';

// ---------------------------------------------------------------- attempts

// 30s then 60s. EVAL_RETRY_DELAYS_MS overrides them, for the offline stub only:
// a model run always uses the defaults.
const RETRY_503_DELAYS_MS = MODE === 'stub' && process.env.EVAL_RETRY_DELAYS_MS
  ? process.env.EVAL_RETRY_DELAYS_MS.split(',').map(Number)
  : [30_000, 60_000];

// Units checkpointed before attempts were logged carry one implied attempt.
function attemptsOf(unitState) {
  if (Array.isArray(unitState.attempts)) return unitState.attempts;
  return [{
    at: null,
    keySlot: unitState.keySlot || 'unspecified',
    outcome: unitState.status === 'done' ? 'ok' : unitState.quota ? 'quota' : 'failed',
    status: unitState.status === 'done' ? 200 : (/returned (\d{3})/.exec(unitState.error || '')?.[1] ? Number(/returned (\d{3})/.exec(unitState.error)[1]) : null),
    ms: unitState.ms ?? null,
    error: unitState.error ? String(unitState.error).slice(0, 300) : undefined,
    note: 'checkpointed before per-attempt logging; one attempt implied',
  }];
}

// What the model itself returned for an ask or plain unit, before the server's
// no-citation rule can rewrite the answer. Null for compare units.
function rawModelOutput(unit, captured) {
  if (unit.kind === 'compare') return null;
  const ok = captured.filter((c) => c.status === 200).pop();
  const data = ok ? modelJson(ok.body) : null;
  if (!data) return { available: false };
  return {
    available: true,
    refused: Boolean(data.refused),
    answer: String(data.answer || ''),
    refusalReason: String(data.refusal_reason || ''),
    citationIds: (data.citations || []).map((c) => c.sentence_id),
    quotes: unit.kind === 'plain' ? (data.quotes || []).length : undefined,
  };
}

// ---------------------------------------------------------------- state

async function readState(key) {
  const fresh = () => ({ suiteKey: key, mode: MODE, units: {}, startedAt: new Date().toISOString() });
  let raw;
  try {
    raw = JSON.parse(await fs.readFile(STATE_FILE, 'utf8'));
  } catch {
    return fresh();
  }
  if (raw.mode !== MODE) return fresh();
  if (raw.suiteKey === key) return raw;
  // The suite changed. Keep a finished unit only if what its model call saw is
  // byte-for-byte what it would see now.
  const state = { ...fresh(), day: raw.day, callsToday: raw.callsToday, carriedFrom: { suiteKey: raw.suiteKey, startedAt: raw.startedAt }, dropped: [] };
  for (const unit of PLAN) {
    const old = raw.units[unit.id];
    if (!old || old.status !== 'done') continue;
    const now = await unitInputHash(unit);
    if (old.inputHash && old.inputHash === now) {
      state.units[unit.id] = { ...old, carriedOver: old.carriedOver || { fromSuite: raw.suiteKey, inputHash: now } };
    } else {
      state.dropped.push({ id: unit.id, reason: old.inputHash ? 'model input changed' : 'no input hash recorded' });
    }
  }
  return state;
}
const saveState = (state) => fs.writeFile(STATE_FILE, JSON.stringify(state, null, 2));

async function runUnit(unit) {
  if (unit.kind === 'compare') return compareGuidance({ ticker: unit.company });
  if (unit.kind === 'ask') return askQuestion({ question: unit.q.question, ticker: unit.q.company });
  return plainAnswer({ question: unit.q.question, ticker: unit.q.company });
}

// ---------------------------------------------------------------- unit input hash

// A unit's model output depends on the code that builds the prompt and on the
// exact sentences that prompt shows the model. Both are hashed here. When the
// suite changes (a relabel, a rebuilt document), a checkpointed unit whose
// input hash is unchanged is carried over instead of paying for the same call
// again; a unit whose input moved is run again. Retrieval statistics are
// corpus-wide, so a new document for one company can change what another
// company's question retrieves: that case changes the hash and is rerun.
const PROMPT_CODE = [
  'src/core/ask.js', 'src/core/compare.js', 'src/core/gemini.js', 'src/core/retrieve.js',
  'src/core/corpus.js', 'src/core/text.js', 'src/core/cite.js', 'eval/lib/plain-arm.js',
];
let codeHash = null;
async function promptCodeHash() {
  if (codeHash) return codeHash;
  const h = crypto.createHash('sha256');
  for (const f of PROMPT_CODE) h.update(f).update(await fs.readFile(path.join(ROOT, f)));
  codeHash = h.digest('hex').slice(0, 16);
  return codeHash;
}
// What the prompt prints for a sentence. The BM25 score is not shown to the
// model, so it is left out.
const shown = (s) => [s.id, s.docId, s.role, s.section || '', s.page || '', s.text];
async function unitInputHash(unit) {
  const h = crypto.createHash('sha256').update(await promptCodeHash()).update(unit.kind);
  if (unit.kind === 'compare') {
    const t = resolveTicker(unit.company);
    h.update(JSON.stringify(docsFor(t).map((d) => [d.id, d.company, d.role, d.form, d.filingDate, d.sourceUrl])));
    h.update(JSON.stringify(guidanceCandidates(t, ['press_release', 'filing'], 40).map(shown)));
    h.update(JSON.stringify(guidanceCandidates(t, ['call'], 42).map(shown)));
  } else {
    const q = String(unit.q.question || '').trim();
    const t = resolveTicker(unit.q.company);
    h.update(JSON.stringify([q, t]));
    h.update(JSON.stringify(search(q, { ticker: t, k: 24 }).map(shown)));
  }
  return h.digest('hex').slice(0, 16);
}

// ---------------------------------------------------------------- run

async function main() {
  const corpusHash = crypto.createHash('sha256').update(await fs.readFile(path.join(ROOT, 'corpus', 'bundle.js'))).digest('hex').slice(0, 16);
  const suiteHash = crypto
    .createHash('sha256')
    .update(JSON.stringify(questionsDoc))
    .update(JSON.stringify(movementsDoc))
    .update(corpusHash)
    .digest('hex')
    .slice(0, 16);

  const errors = validate();
  if (errors.length) {
    console.error(`\n${errors.length} data error(s). No model call was made.\n`);
    for (const e of errors) console.error(`  ${e.id}: ${e.error}`);
    console.error('\nFix eval/questions.json or eval/movements.json. An expected answer the corpus does not contain is a data error, not a model failure.\n');
    process.exit(1);
  }
  if (has('--validate')) {
    console.log(`\nAll checks pass: ${QUESTIONS.length} questions, ${Object.values(movementsDoc.companies).reduce((n, c) => n + c.items.length, 0)} ground-truth movements.`);
    console.log('Every anchor is in the corpus, every near-miss pattern is in another company and not this one, every absent pattern is absent.\n');
    return;
  }
  if (has('--plan')) {
    // Which checkpointed units would be reused (same suite, or same input hash)
    // and which would be paid for. Reads run-state.json, writes nothing.
    const state = MODE === 'baseline' ? { units: {} } : await readState(suiteHash);
    const scope = ONLY ? PLAN.filter((u) => u.id === ONLY || u.id.endsWith(`:${ONLY}`)) : PLAN;
    const reuse = (u) => state.units[u.id]?.status === 'done';
    const toRun = scope.filter((u) => !reuse(u));
    console.log(`\nPlan (${MODE}): ${PLANNED_CALLS} units' worth of calls in the full suite, budget ${BUDGET}`);
    console.log(`This invocation: ${toRun.reduce((n, u) => n + u.calls, 0)} model call(s) before retries, ${scope.length - toRun.length} unit(s) reused\n`);
    for (const u of scope) {
      const s = state.units[u.id];
      const tag = !reuse(u) ? 'run' : s.carriedOver ? 'carry over (input hash unchanged)' : 'cached (same suite)';
      console.log(`  ${u.calls} call  ${u.id.padEnd(26)} ${tag}`);
    }
    for (const d of state.dropped || []) console.log(`  dropped from checkpoint: ${d.id} (${d.reason})`);
    console.log('');
    return;
  }

  if (has('--stamp')) {
    // Only for a checkpoint made on exactly these inputs: the suite key proves it.
    const raw = JSON.parse(await fs.readFile(STATE_FILE, 'utf8'));
    if (raw.suiteKey !== suiteHash) {
      console.error(`Refusing to stamp: run-state.json was made for suite ${raw.suiteKey}, the inputs now hash to ${suiteHash}.`);
      process.exit(2);
    }
    let n = 0;
    for (const unit of PLAN) {
      const u = raw.units[unit.id];
      if (u?.status !== 'done') continue;
      u.inputHash = await unitInputHash(unit);
      n += 1;
    }
    await fs.writeFile(STATE_FILE, JSON.stringify(raw, null, 2));
    console.log(`Stamped ${n} checkpointed units with their input hash (suite ${suiteHash}). 0 model calls.`);
    return;
  }

  if (MODE === 'model' && !isConfigured()) {
    console.error('GEMINI_API_KEY is not set.');
    console.error('The harness is runnable but the model-backed numbers need a key.');
    console.error('Run `npm run eval:baseline` (0 calls) or `npm run eval:stub` (offline) to check the harness without one.');
    process.exit(2);
  }

  const planned = ONLY ? PLAN.filter((u) => u.id === ONLY || u.id.endsWith(`:${ONLY}`)) : PLAN;
  if (!planned.length) {
    console.error(`No unit matches --only ${ONLY}. Units: ${PLAN.map((u) => u.id).join(', ')}`);
    process.exit(2);
  }
  const plannedCalls = planned.reduce((n, u) => n + u.calls, 0);
  if (MODE !== 'baseline' && plannedCalls > BUDGET) {
    console.error(`\nRefusing to start: this plan needs ${plannedCalls} model calls and the budget is ${BUDGET}.`);
    console.error('The free tier allows 20 model calls a day, so an over-budget plan would fail partway through and waste the day.');
    console.error('Either raise --budget deliberately or run a smaller plan with --only <unit>.');
    process.exit(2);
  }

  if (MODE === 'stub') {
    process.env.GEMINI_API_KEY = process.env.GEMINI_API_KEY || 'stub-key-offline';
    process.env.GEMINI_MODEL = process.env.GEMINI_MODEL || 'stub-model';
    installStub();
  }

  const state = MODE === 'baseline' ? { suiteKey: suiteHash, mode: MODE, units: {}, startedAt: new Date().toISOString() } : await readState(suiteHash);
  const startedAt = state.startedAt || new Date().toISOString();
  // The free tier's cap resets daily, so only calls made today count against it.
  const today = new Date().toISOString().slice(0, 10);
  if (state.day !== today) {
    state.day = today;
    state.callsToday = 0;
  }
  let callsUsed = state.callsToday || 0;
  let stoppedBecause = null;
  const failures = [];

  if (MODE === 'baseline') {
    for (const q of QUESTIONS) {
      state.units[`baseline:${q.id}`] = { status: 'done', ms: 0, calls: 0, result: runBaseline(q) };
    }
  } else {
    console.log(`\n${MODE === 'stub' ? 'STUB RUN (offline model, not a result)' : `MODEL RUN (${modelName()})`} — ${planned.length} units, ${plannedCalls} calls, budget ${BUDGET}\n`);
    // Every attempt is one real request and counts against the budget, retries
    // included. A 503 ("high demand") is retried after 30s, then 60s; a unit
    // that still fails stays pending. Anything else (429 included) is not
    // retried here: a quota wall stops the run so it can resume later.
    const tap = installTap();
    for (const unit of planned) {
      if (state.units[unit.id]?.status === 'done') {
        console.log(`  ${unit.id.padEnd(28)} ${state.units[unit.id].carriedOver ? 'carried over: model input unchanged' : 'cached from a previous run'}`);
        continue;
      }
      const previous = state.units[unit.id];
      const attempts = previous ? [...attemptsOf(previous)] : [];
      let done = false;
      let lastFailure = null;
      for (let retry = 0; retry <= RETRY_503_DELAYS_MS.length; retry += 1) {
        if (callsUsed + unit.calls > BUDGET) {
          stoppedBecause = 'budget';
          break;
        }
        if (retry > 0) {
          const wait = RETRY_503_DELAYS_MS[retry - 1];
          console.log(`  ${unit.id.padEnd(28)} 503, retry ${retry} in ${wait / 1000}s`);
          await new Promise((r) => setTimeout(r, wait));
        }
        tap.reset();
        const t0 = Date.now();
        try {
          const result = await runUnit(unit);
          const ms = Date.now() - t0;
          const raw = rawModelOutput(unit, tap.take());
          attempts.push({ at: new Date(t0).toISOString(), keySlot: KEY_SLOT, outcome: 'ok', status: 200, ms });
          callsUsed += unit.calls;
          state.callsToday = callsUsed;
          state.units[unit.id] = { status: 'done', ms, calls: unit.calls, keySlot: KEY_SLOT, attempts, modelRaw: raw, result, inputHash: await unitInputHash(unit) };
          await saveState(state);
          console.log(`  ${unit.id.padEnd(28)} ok  ${String(ms).padStart(6)}ms`);
          done = true;
          break;
        } catch (err) {
          tap.take();
          const ms = Date.now() - t0;
          const message = err?.message || String(err);
          const status = Number(err?.status) || null;
          const quota = status === 429 || /429|quota|rate limit|RESOURCE_EXHAUSTED|too_many_requests/i.test(message);
          attempts.push({ at: new Date(t0).toISOString(), keySlot: KEY_SLOT, outcome: quota ? 'quota' : 'failed', status, ms, error: message.slice(0, 300) });
          callsUsed += unit.calls;
          state.callsToday = callsUsed;
          state.units[unit.id] = { status: 'failed', ms, calls: unit.calls, keySlot: KEY_SLOT, attempts, error: message, quota };
          await saveState(state);
          console.log(`  ${unit.id.padEnd(28)} FAIL ${String(ms).padStart(6)}ms  ${message.slice(0, 120)}`);
          lastFailure = { id: unit.id, error: message, quota, status };
          if (quota) {
            stoppedBecause = 'quota';
            break;
          }
          if (status !== 503) break;
        }
      }
      if (!done && lastFailure) failures.push(lastFailure);
      if (stoppedBecause) break;
    }
  }

  const get = (id) => (state.units[id]?.status === 'done' ? state.units[id] : null);
  const latencies = (kind) => PLAN.filter((u) => u.kind === kind).map((u) => get(u.id)?.ms).filter((x) => Number.isFinite(x));

  const compareById = {};
  for (const company of Object.keys(movementsDoc.companies)) {
    const u = get(`compare:${company}`);
    if (u) compareById[company] = u.result;
  }

  const askRecords = [];
  const plainRecords = [];
  const workflowRecords = [];
  const perQuestion = [];

  for (const q of QUESTIONS) {
    if (q.route === 'ask') {
      const source = get(`ask:${q.id}`) || (MODE === 'baseline' ? get(`baseline:${q.id}`) : null);
      if (source) {
        const rec = scoreAsk(q, source.result);
        askRecords.push(rec);
        perQuestion.push({ ...rec, ms: source.ms, arm: MODE === 'baseline' ? 'retrieval_only' : 'shipped', model: source.result.model || null, modelRaw: source.modelRaw ?? null });
      } else {
        perQuestion.push({ id: q.id, type: q.type, company: q.company, answerable: q.answerable, status: 'pending' });
      }
      const plainUnit = get(`plain:${q.id}`);
      if (plainUnit) plainRecords.push({ ...scorePlain(q, plainUnit.result), ms: plainUnit.ms, arm: 'plain_free_text', model: plainUnit.result.model || null, modelRaw: plainUnit.modelRaw ?? null });
    } else {
      const source = compareById[q.company];
      if (source) {
        const rec = scoreCompareQuestion(q, source);
        workflowRecords.push(rec);
        perQuestion.push({ ...rec, arm: 'workflow' });
      } else {
        perQuestion.push({
          id: q.id,
          type: q.type,
          company: q.company,
          answerable: q.answerable,
          status: MODE === 'baseline' ? 'not_applicable_retrieval_only' : 'pending',
        });
      }
    }
  }

  const movements = scoreMovements(movementsDoc, compareById);
  const shipped = summarizeArm(askRecords, { latency: latencies('ask') });
  const plain = summarizeArm(plainRecords, { latency: latencies('plain') });
  const retrieval = MODE === 'baseline' ? shipped : null;

  const workflow = {
    questions: workflowRecords.length,
    passed: workflowRecords.filter((r) => r.pass).length,
    accuracy: wilson(workflowRecords.filter((r) => r.pass).length, workflowRecords.length),
    detail: workflowRecords,
  };

  const pendingUnits = MODE === 'baseline'
    ? PLAN.filter((u) => u.kind === 'ask' && !get(`baseline:${u.q.id}`)).map((u) => u.id)
    : PLAN.filter((u) => !get(u.id)).map((u) => u.id);
  const runComplete = pendingUnits.length === 0 && failures.length === 0;
  // Attempts, not units: a failed request is attempted, never "completed".
  const allAttempts = Object.entries(state.units)
    .filter(([id]) => !id.startsWith('baseline:'))
    .flatMap(([, u]) => attemptsOf(u));
  const callsSucceeded = allAttempts.filter((a) => a.outcome === 'ok').length;
  const callsAttempted = allAttempts.length;
  const callsFailed = callsAttempted - callsSucceeded;
  // Calls this run paid for: attempts on units that were not carried over.
  const thisRunAttempts = Object.entries(state.units)
    .filter(([id, u]) => !id.startsWith('baseline:') && !u.carriedOver)
    .flatMap(([, u]) => attemptsOf(u));

  // Which model actually answered each completed unit. The head of the chain is
  // not evidence: with a fallback chain, a unit can be answered by any model in it.
  const modelsAnswered = {};
  for (const u of Object.values(state.units)) {
    if (u.status !== 'done' || !u.result?.model) continue;
    modelsAnswered[u.result.model] = (modelsAnswered[u.result.model] || 0) + 1;
  }
  const answeredList = Object.keys(modelsAnswered);
  const carried = PLAN.map((u) => u.id).filter((id) => state.units[id]?.carriedOver);
  const deployment = MODE === 'model' ? await deployedModelEvidence() : null;

  const results = {
    schema: 'guidance-drift/eval-results@2',
    mode: MODE,
    model: MODE === 'baseline'
      ? null
      : MODE === 'stub'
        ? 'stub (offline, not a result)'
        : answeredList.length === 1 ? answeredList[0] : answeredList.length ? answeredList : modelName(),
    modelChain: MODE === 'baseline' ? null : modelChain(),
    modelsAnswered,
    deployedModelEvidence: deployment,
    ranAt: new Date().toISOString(),
    startedAt,
    corpusHash,
    suiteHash,
    budget: {
      callsPlanned: PLANNED_CALLS, callsSucceeded, callsFailed, callsAttempted, cap: BUDGET,
      thisRun: { callsAttempted: thisRunAttempts.length, callsSucceeded: thisRunAttempts.filter((x) => x.outcome === 'ok').length },
    },
    carriedOver: carried.length
      ? {
        units: carried,
        fromSuite: state.carriedFrom?.suiteKey || null,
        fromRunStartedAt: state.carriedFrom?.startedAt || null,
        rerun: PLAN.map((u) => u.id).filter((id) => !carried.includes(id)),
        dropped: state.dropped || [],
        rule: 'A unit is carried over from the previous run only when its model input hash (the prompt code plus every sentence the prompt shows the model) is unchanged. Its attempts, latency and output are the previous run\'s. Scores are recomputed against the current labels.',
      }
      : null,
    runComplete,
    runState: runComplete
      ? 'complete'
      : `run incomplete: ${callsSucceeded} succeeded, ${callsFailed} failed, ${callsAttempted} attempted; ${PLAN.length - pendingUnits.length} of ${PLAN.length} units done${stoppedBecause ? ` (stopped: ${stoppedBecause})` : ''}`,
    pendingUnits,
    failures,
    questions: {
      total: QUESTIONS.length,
      scored: askRecords.length + workflowRecords.length,
      byType: QUESTIONS.reduce((acc, q) => ({ ...acc, [q.type]: (acc[q.type] || 0) + 1 }), {}),
    },
    movements: {
      labelCount: movements.overall.gtItems,
      overall: movements.overall,
      perCompany: movements.perCompany,
      items: movements.items,
    },
    arms: { shipped, plain_free_text: plain, retrieval_only: retrieval },
    workflow,
    taxonomy: taxonomyBreakdown([...askRecords, ...workflowRecords]),
    latency: {
      ask: { medianMs: median(latencies('ask')), p95Ms: p95(latencies('ask')), n: latencies('ask').length },
      compare: { medianMs: median(latencies('compare')), p95Ms: p95(latencies('compare')), n: latencies('compare').length },
      plain: { medianMs: median(latencies('plain')), p95Ms: p95(latencies('plain')), n: latencies('plain').length },
    },
    perQuestion,
    perQuestionPlain: plainRecords,
    // One row per unit: which key slot and which model answered it. The slot is a
    // label passed in EVAL_KEY_SLOT (primary, fb1, fb2); no key value is stored.
    units: PLAN.map((u) => {
      const s = state.units[u.id];
      return s
        ? { id: u.id, status: s.status === 'done' ? 'done' : 'pending', ms: s.ms, keySlot: s.keySlot || 'unspecified', model: s.result?.model || null, quota: s.quota || false, carriedOver: Boolean(s.carriedOver), inputHash: s.inputHash || null, attempts: attemptsOf(s) }
        : { id: u.id, status: 'pending' };
    }),
  };

  await fs.mkdir(RESULTS, { recursive: true });
  const file = path.join(RESULTS, MODE === 'baseline' ? 'baseline.json' : MODE === 'stub' ? 'stub.json' : 'latest.json');
  await fs.writeFile(file, JSON.stringify(results, null, 2));

  const bar = '─'.repeat(72);
  console.log(`\n${bar}`);
  if (MODE === 'baseline') {
    console.log('RETRIEVAL BASELINE — 0 model calls. These are NOT the assistant\'s numbers.');
    console.log('It returns the top passages verbatim and never refuses, so its citation');
    console.log('precision is 100% by construction and its refusal rate is 0 by construction.');
  } else if (MODE === 'stub') {
    console.log('STUB RUN — the model was replaced by a local stub. Harness check, not a result.');
  }
  console.log(bar);
  console.log(`movement detection   companies run: ${movements.overall.companiesRun}/${movements.overall.companies}  labels in scope: ${movements.overall.gtItemsRun}/${movements.overall.gtItems}`);
  console.log(`  match precision ${fmt(movements.overall.precision)}  recall ${fmt(movements.overall.recall)}  F1 ${movements.overall.matchF1}`);
  console.log(`  strict (dir+sides) precision ${fmt(movements.overall.strictPrecision)}  recall ${fmt(movements.overall.strictRecall)}`);
  console.log(`  direction accuracy ${fmt(movements.overall.directionAccuracy)}  evidence sides ${fmt(movements.overall.evidenceSideAccuracy)}`);
  for (const c of movements.perCompany) {
    console.log(c.status === 'done'
      ? `    ${c.company.padEnd(5)} predicted ${String(c.predicted).padStart(2)}  matched ${String(c.matched).padStart(2)}/${c.gt}  correct ${String(c.correct).padStart(2)}`
      : `    ${c.company.padEnd(5)} pending`);
  }
  console.log(`\nquestion answering   answer accuracy ${fmt(shipped.answerAccuracy)}`);
  console.log(`  citation precision ${fmt(shipped.citationPrecision)}  anchor hit ${fmt(shipped.anchorHitRate)}`);
  console.log(`  refusal on unanswerable/near-miss ${fmt(shipped.refusalRate)}  false refusal ${fmt(shipped.falseRefusalRate)}`);
  console.log(`  misattribution ${fmt(shipped.misattributionRate)}`);
  console.log(`  latency median ${shipped.latency.medianMs ?? '-'}ms  p95 ${shipped.latency.p95Ms ?? '-'}ms  n=${shipped.latency.n}`);
  console.log(`\nworkflow questions   ${fmt(workflow.accuracy)}`);
  if (plain.questions) {
    console.log(`\nablation: plain model with free-text quotes`);
    console.log(`  quotes that resolve to the document ${fmt(plain.citationPrecision)}  hallucinated ${fmt(plain.hallucinatedCitations)}`);
    console.log(`  answer accuracy ${fmt(plain.answerAccuracy)}  refusal ${fmt(plain.refusalRate)}`);
  }
  if (!runComplete) {
    console.log(`\nRUN INCOMPLETE — ${results.runState}`);
    console.log(`  pending: ${pendingUnits.join(', ')}`);
    console.log('  completed units are checkpointed in eval/results/run-state.json; re-run to resume.');
  }
  if (failures.length) {
    console.log(`\n${failures.length} unit failure(s):`);
    for (const f of failures) console.log(`  ${f.id}: ${f.error.slice(0, 200)}`);
  }
  console.log(`\nwrote ${path.relative(ROOT, file)}`);
  if (MODE === 'stub') console.log('stub.json is a harness check. It must never be quoted as a result.');
  console.log('');

  process.exit(runComplete ? 0 : 3);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
