#!/usr/bin/env node
// The README's numbers, from files only: 0 model calls.
//
//   node eval/report.mjs            writes eval/results/report.json
//
// Headline: 21 December 2026.
//   movements  the recorded comparisons in recorded/<TICKER>.json, captured that
//              day, the ones the app serves
//   questions  the eval run in eval/results/latest.json, run that day
// Companies in eval/scope.json "notRerun" are left out of every model-scored
// number (their documents or labels changed after the run) and kept in filter
// recall, which needs no model.
import fs from 'node:fs/promises';
import path from 'node:path';
import movementsDoc from './movements.json' with { type: 'json' };
import questionsDoc from './questions.json' with { type: 'json' };
import scope from './scope.json' with { type: 'json' };
import { wilson, fmt } from './lib/metrics.js';
import { filterRecall, citationScores, companiesComplete, fabricatedQuotes, comparisonCitations } from './lib/report-metrics.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'eval', 'results', 'report.json');

const excluded = Object.keys(scope.notRerun || {});
const allCompanies = Object.keys(movementsDoc.companies);
const companies = allCompanies.filter((c) => !excluded.includes(c));
const REFUSE = new Set(['near_miss_period', 'near_miss_company', 'unanswerable']);

export async function loadInputs() {
  const latest = JSON.parse(await fs.readFile(path.join(ROOT, 'eval', 'results', 'latest.json'), 'utf8'));
  const recordings = {};
  for (const c of companies) {
    recordings[c] = JSON.parse(await fs.readFile(path.join(ROOT, 'recorded', `${c}.json`), 'utf8'));
  }
  let asks = null;
  try {
    asks = JSON.parse(await fs.readFile(path.join(ROOT, 'recorded', 'asks.json'), 'utf8'));
  } catch { /* optional */ }
  return { latest, recordings, asks };
}

export function computeReport({ latest, recordings, asks }) {
  const inScope = { ...movementsDoc, companies: Object.fromEntries(companies.map((c) => [c, movementsDoc.companies[c]])) };
  const compareById = Object.fromEntries(companies.map((c) => [c, recordings[c].result]));

  const filter = filterRecall(movementsDoc, companies);
  const filterAll = filterRecall(movementsDoc, allCompanies);
  const cites = citationScores(inScope, compareById);
  const o = cites.movements.overall;
  const complete = companiesComplete(cites.movements);

  // Where the misses are: labels the filter never showed the model, and labels
  // it showed but the model did not report.
  const matchedIds = new Set(cites.movements.items.map((i) => i.gt));
  const shownNotReported = filter.rows.filter((r) => r.reached && !matchedIds.has(r.id)).map((r) => r.id);

  // Questions: the eval run, companies in scope.
  const qs = latest.perQuestion.filter((q) => !excluded.includes(q.company));
  const answerable = qs.filter((q) => q.type === 'single_doc_fact' || q.type === 'cross_doc_join');
  const refuse = qs.filter((q) => REFUSE.has(q.type));
  const questionIds = new Set(questionsDoc.questions.filter((q) => !excluded.includes(q.company)).map((q) => q.id));

  // Runtime gates as they fired in the headline data.
  const rejected = companies.flatMap((c) => (recordings[c].result.rejected || []).map((r) => ({ company: c, ...r })));
  const dropped = companies.reduce((n, c) => n + (recordings[c].result.droppedItems || 0), 0);
  const uncitedRefused = qs.filter((q) => q.modelRaw?.available && q.modelRaw.refused === false && q.refused === true).map((q) => q.id);
  const askRejected = qs.reduce((n, q) => n + (q.rejectedIds || 0), 0);

  // Release-gate inputs.
  const recordedCitations = companies.flatMap((c) => comparisonCitations(recordings[c].result).map((x) => ({ ...x, from: `recorded/${c}.json` })));
  const askEntries = (asks?.entries || []).filter((e) => !excluded.includes(e.ticker));
  const askCitations = askEntries.flatMap((e) => (e.result.citations || []).map((x) => ({ ...x, from: `recorded/asks.json ${e.ticker}: ${e.question}` })));
  const fabricated = fabricatedQuotes([...recordedCitations, ...askCitations]).map((x) => ({ from: x.from, sentenceId: x.sentenceId }));
  const evalUnverbatim = qs.filter((q) => (q.citations || 0) !== (q.verbatimCitations || 0)).map((q) => q.id);
  const refusalFailures = refuse.filter((q) => !q.refused).map((q) => q.id);
  // A recorded answer to a question the eval expects refused must be a refusal too.
  const refuseQuestions = new Map(questionsDoc.questions.filter((q) => REFUSE.has(q.type) && !excluded.includes(q.company)).map((q) => [q.question, q]));
  const recordedRefusalFailures = askEntries.filter((e) => refuseQuestions.has(e.question) && !e.result.refused).map((e) => `${e.ticker}: ${e.question}`);

  return {
    schema: 'claimwatch/eval-report@1',
    modelCalls: 0,
    generatedAt: new Date().toISOString(),
    headline: {
      name: '21 December 2026',
      movements: {
        source: companies.map((c) => `recorded/${c}.json`),
        capturedAt: Object.fromEntries(companies.map((c) => [c, recordings[c].capturedAt])),
        model: [...new Set(companies.map((c) => recordings[c].model))],
      },
      questions: { source: 'eval/results/latest.json', ranAt: latest.ranAt, model: latest.model, suiteHash: latest.suiteHash },
    },
    scope: { companies, excluded: scope.notRerun || {}, labels: o.gtItems, questions: qs.length },
    testSets: {
      movements: { labels: Object.values(movementsDoc.companies).reduce((n, c) => n + c.items.length, 0), perCompany: Object.fromEntries(allCompanies.map((c) => [c, movementsDoc.companies[c].items.length])) },
      questions: { total: questionsDoc.questions.length, byType: questionsDoc.questions.reduce((a, q) => ({ ...a, [q.type]: (a[q.type] || 0) + 1 }), {}) },
    },
    metrics: {
      filterRecall: filter.rate,
      filterRecallNotReached: filter.notReached,
      filterRecallAllCompanies: filterAll.rate,
      filterRecallAllNotReached: filterAll.notReached,
      movementRecall: o.recall,
      movementPrecision: o.precision,
      directionAccuracy: o.directionAccuracy,
      evidenceSideAccuracy: o.evidenceSideAccuracy,
      strictRecall: o.strictRecall,
      strictPrecision: o.strictPrecision,
      citationPrecision: cites.precision,
      citationRecall: cites.recall,
      citationMismatches: cites.mismatches,
      questionAccuracy: wilson(answerable.filter((q) => q.answerCorrect).length, answerable.length),
      correctRefusal: wilson(refuse.filter((q) => q.refused).length, refuse.length),
      misattribution: wilson(refuse.filter((q) => q.contaminated).length, refuse.filter((q) => q.contaminated !== null && q.contaminated !== undefined).length),
      taskCompletion: {
        questions: wilson(qs.filter((q) => q.pass).length, qs.length),
        questionsFailed: qs.filter((q) => !q.pass).map((q) => q.id),
        companies: complete.rate,
        companyRows: complete.rows,
      },
    },
    funnel: {
      labels: o.gtItems,
      reachedModel: filter.rate.k,
      reported: o.matched,
      strictlyCorrect: o.correct,
      notReached: filter.notReached,
      shownNotReported,
    },
    runtimeGates: {
      rejectedIds: rejected,
      droppedItems: dropped,
      askRejectedIds: askRejected,
      uncitedAnswersRefused: uncitedRefused,
    },
    releaseGateInputs: {
      citationsChecked: recordedCitations.length + askCitations.length,
      fabricated,
      evalUnverbatim,
      refusalFailures,
      recordedRefusalFailures,
      questionIdsInScope: [...questionIds],
    },
  };
}

async function main() {
  const report = computeReport(await loadInputs());
  await fs.mkdir(path.dirname(OUT), { recursive: true });
  await fs.writeFile(OUT, `${JSON.stringify(report, null, 2)}\n`);
  const m = report.metrics;
  console.log(`\nEVAL REPORT — 0 model calls. Headline: ${report.headline.name}. Companies: ${report.scope.companies.join(', ')}${excluded.length ? `; left out: ${excluded.join(', ')} (not rerun)` : ''}`);
  console.log(`  filter recall        ${fmt(m.filterRecall)}   all five companies ${fmt(m.filterRecallAllCompanies)}`);
  console.log(`  movement recall      ${fmt(m.movementRecall)}`);
  console.log(`  movement precision   ${fmt(m.movementPrecision)}`);
  console.log(`  direction accuracy   ${fmt(m.directionAccuracy)}`);
  console.log(`  strict recall        ${fmt(m.strictRecall)}`);
  console.log(`  citation precision   ${fmt(m.citationPrecision)}`);
  console.log(`  citation recall      ${fmt(m.citationRecall)}`);
  for (const x of m.citationMismatches) console.log(`    cited ${x.cited} for ${x.label}; label evidence ${x.labelEvidence.join(', ')}`);
  console.log(`  question accuracy    ${fmt(m.questionAccuracy)}`);
  console.log(`  correct refusal      ${fmt(m.correctRefusal)}`);
  console.log(`  task: questions      ${fmt(m.taskCompletion.questions)}  failed ${m.taskCompletion.questionsFailed.join(', ')}`);
  console.log(`  task: companies      ${fmt(m.taskCompletion.companies)}`);
  const f = report.funnel;
  console.log(`  funnel: ${f.labels} labels, ${f.reachedModel} reach the model, ${f.reported} reported, ${f.strictlyCorrect} strictly correct`);
  console.log(`\nwrote ${path.relative(ROOT, OUT)}\n`);
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}` || process.argv[1].endsWith('report.mjs')) {
  main().catch((err) => { console.error(err); process.exit(1); });
}
