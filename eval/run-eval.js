#!/usr/bin/env node
// Eval harness for guidance drift.
//
//   npm run eval             real run: needs GEMINI_API_KEY. 18 model calls.
//   npm run eval:baseline    retrieval only, 0 calls, always available
//   npm run eval:stub        offline model stub, 0 real calls, proves the harness
//   npm run eval:plan        print the call plan and the budget, spend nothing
//   npm run eval:validate    check every anchor and every near-miss against the corpus
//   npm run eval -- --only ask:amd-fact-01     one unit, for a resume or a debug
//   npm run eval -- --budget 18                hard cap on model calls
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
import { sentenceById, sentences, docsFor } from '../src/core/corpus.js';
import { search } from '../src/core/retrieve.js';
import { normalizeForMatch } from '../src/core/text.js';
import { verifyQuote } from '../src/core/verify.js';
import { isConfigured, modelName } from '../src/core/gemini.js';
import { plainAnswer } from './lib/plain-arm.js';
import { installStub } from './stub.js';
import { wilson, fmt, median, p95, matchesAll, matchesAny } from './lib/metrics.js';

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
const QUESTIONS = questionsDoc.questions;
const ABLATION = questionsDoc.meta.ablationQuestions || [];
const EQ = movementsDoc.meta.directionEquivalence;

// ---------------------------------------------------------------- plan

function buildPlan() {
  const units = [];
  // Every company with a hand-labelled movement set needs its own compare run,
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
  for (const x of quotes) {
    const v = verifyQuote(x.docId, x.quote);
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

function directionOk(gtDirection, predDirection) {
  return (EQ[gtDirection] || []).includes(String(predDirection || '').toLowerCase());
}
function sidesOk(gtSides, pred) {
  return Boolean(pred.filing) === Boolean(gtSides.filing) && Boolean(pred.call) === Boolean(gtSides.call);
}

function scoreMovements(compareById) {
  const perCompany = [];
  const totals = { gt: 0, predicted: 0, matched: 0, correct: 0, directionCorrect: 0, sidesCorrect: 0, pending: 0 };
  const items = [];

  for (const [company, spec] of Object.entries(movementsDoc.companies)) {
    totals.gt += spec.items.length;
    const result = compareById[company];
    if (!result) {
      totals.pending += spec.items.length;
      perCompany.push({ company, status: 'pending', gt: spec.items.length });
      continue;
    }
    const preds = result.ok === false ? [] : result.items || [];
    const used = new Set();
    const pairs = [];
    for (const g of spec.items) {
      const re = new RegExp(g.metricPattern, 'i');
      const idx = preds.findIndex((p, i) => !used.has(i) && re.test(`${p.metric || ''} ${p.guidanceStated || ''}`));
      if (idx >= 0) {
        used.add(idx);
        pairs.push({ gt: g, pred: preds[idx] });
      }
    }
    let dirs = 0;
    let sides = 0;
    let correct = 0;
    for (const { gt, pred } of pairs) {
      const d = directionOk(gt.direction, pred.direction);
      const s = sidesOk(gt.sides, pred);
      if (d) dirs += 1;
      if (s) sides += 1;
      if (d && s) correct += 1;
      items.push({
        company,
        gt: gt.id,
        metric: gt.metric,
        gtDirection: gt.direction,
        predDirection: pred.direction || null,
        predMetric: pred.metric || null,
        directionCorrect: d,
        sidesCorrect: s,
        correct: d && s,
      });
    }
    const missed = spec.items.filter((g) => !pairs.some((p) => p.gt.id === g.id)).map((g) => g.id);
    const spurious = preds.filter((_, i) => !used.has(i)).map((p) => p.metric);
    totals.predicted += preds.length;
    totals.matched += pairs.length;
    totals.correct += correct;
    totals.directionCorrect += dirs;
    totals.sidesCorrect += sides;
    perCompany.push({
      company,
      status: 'done',
      gt: spec.items.length,
      predicted: preds.length,
      matched: pairs.length,
      correct,
      directionCorrect: dirs,
      sidesCorrect: sides,
      rejectedIds: (result.rejected || []).length,
      precision: wilson(pairs.length, preds.length),
      recall: wilson(pairs.length, spec.items.length),
      directionAccuracy: wilson(dirs, pairs.length),
      strictPrecision: wilson(correct, preds.length),
      strictRecall: wilson(correct, spec.items.length),
      missed,
      spurious,
    });
  }

  const f1 = (p, r) => (p + r > 0 ? Number(((2 * p * r) / (p + r)).toFixed(1)) : null);
  const overall = {
    gtItems: totals.gt,
    predicted: totals.predicted,
    matched: totals.matched,
    correct: totals.correct,
    pendingItems: totals.pending,
    precision: wilson(totals.matched, totals.predicted),
    recall: wilson(totals.matched, totals.gt),
    directionAccuracy: wilson(totals.directionCorrect, totals.matched),
    evidenceSideAccuracy: wilson(totals.sidesCorrect, totals.matched),
    strictPrecision: wilson(totals.correct, totals.predicted),
    strictRecall: wilson(totals.correct, totals.gt),
  };
  overall.matchF1 = f1(overall.precision.pct || 0, overall.recall.pct || 0);
  overall.strictF1 = f1(overall.strictPrecision.pct || 0, overall.strictRecall.pct || 0);
  return { perCompany, overall, items };
}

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

// ---------------------------------------------------------------- state

async function readState(key) {
  try {
    const raw = JSON.parse(await fs.readFile(STATE_FILE, 'utf8'));
    if (raw.suiteKey !== key || raw.mode !== MODE) return { suiteKey: key, mode: MODE, units: {}, startedAt: new Date().toISOString() };
    return raw;
  } catch {
    return { suiteKey: key, mode: MODE, units: {}, startedAt: new Date().toISOString() };
  }
}
const saveState = (state) => fs.writeFile(STATE_FILE, JSON.stringify(state, null, 2));

async function runUnit(unit) {
  if (unit.kind === 'compare') return compareGuidance({ ticker: unit.company });
  if (unit.kind === 'ask') return askQuestion({ question: unit.q.question, ticker: unit.q.company });
  return plainAnswer({ question: unit.q.question, ticker: unit.q.company });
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
    console.log(`\nPlan (${MODE}): ${PLANNED_CALLS} model calls, budget ${BUDGET}\n`);
    for (const u of PLAN) console.log(`  ${u.calls} call  ${u.id}`);
    console.log('');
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
    for (const unit of planned) {
      if (state.units[unit.id]?.status === 'done') {
        console.log(`  ${unit.id.padEnd(28)} cached from a previous run`);
        continue;
      }
      if (callsUsed + unit.calls > BUDGET) {
        stoppedBecause = 'budget';
        break;
      }
      const t0 = Date.now();
      try {
        const result = await runUnit(unit);
        const ms = Date.now() - t0;
        state.units[unit.id] = { status: 'done', ms, calls: unit.calls, result };
        callsUsed += unit.calls;
        state.callsToday = callsUsed;
        await saveState(state);
        console.log(`  ${unit.id.padEnd(28)} ok  ${String(ms).padStart(6)}ms`);
      } catch (err) {
        const ms = Date.now() - t0;
        const message = err?.message || String(err);
        const quota = /429|quota|rate limit|RESOURCE_EXHAUSTED|too_many_requests/i.test(message);
        state.units[unit.id] = { status: 'failed', ms, calls: unit.calls, error: message, quota };
        callsUsed += unit.calls;
        state.callsToday = callsUsed;
        await saveState(state);
        failures.push({ id: unit.id, error: message, quota });
        console.log(`  ${unit.id.padEnd(28)} FAIL ${String(ms).padStart(6)}ms  ${message.slice(0, 120)}`);
        if (quota) {
          stoppedBecause = 'quota';
          break;
        }
      }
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
        perQuestion.push({ ...rec, ms: source.ms, arm: MODE === 'baseline' ? 'retrieval_only' : 'shipped' });
      } else {
        perQuestion.push({ id: q.id, type: q.type, company: q.company, answerable: q.answerable, status: 'pending' });
      }
      const plainUnit = get(`plain:${q.id}`);
      if (plainUnit) plainRecords.push({ ...scorePlain(q, plainUnit.result), ms: plainUnit.ms });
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

  const movements = scoreMovements(compareById);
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
  const callsCompleted = Object.values(state.units).reduce((n, u) => n + (u.status === 'done' || u.status === 'failed' ? u.calls || 0 : 0), 0);

  const results = {
    schema: 'guidance-drift/eval-results@2',
    mode: MODE,
    model: MODE === 'baseline' ? null : MODE === 'stub' ? 'stub (offline, not a result)' : modelName(),
    ranAt: new Date().toISOString(),
    startedAt,
    corpusHash,
    suiteHash,
    budget: { callsPlanned: PLANNED_CALLS, callsCompleted, cap: BUDGET },
    runComplete,
    runState: runComplete
      ? 'complete'
      : `run incomplete, ${callsCompleted} of ${PLANNED_CALLS} calls completed${stoppedBecause ? ` (stopped: ${stoppedBecause})` : ''}`,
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
  console.log(`movement detection   precision ${fmt(movements.overall.precision)}  recall ${fmt(movements.overall.recall)}  F1 ${movements.overall.matchF1}`);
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
