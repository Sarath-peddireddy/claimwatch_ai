#!/usr/bin/env node
// Scores the checked-in recorded comparisons (recorded/<TICKER>.json) against
// the 43 hand-labelled movements in eval/movements.json. 0 model calls.
//
//   node eval/score-recorded.mjs
//
// It uses the same scorer as eval/run-eval.js (eval/lib/score-movements.js), so
// a recorded comparison is held to exactly the rules a live run is. The labels
// are read, never written. Output: eval/results/recorded-score.json.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import movementsDoc from './movements.json' with { type: 'json' };
import { scoreMovements } from './lib/score-movements.js';
import { wilson, fmt } from './lib/metrics.js';
import { guidanceCandidates } from '../src/core/retrieve.js';

// The candidate caps compare.js uses (src/core/compare.js: 40 filed, 42 call).
// Checked below against the candidate counts each recording reports, so a drift
// between this file and compare.js fails loudly instead of skewing coverage.
const FILED_CAP = 40;
const CALL_CAP = 42;

const ROOT = path.resolve(import.meta.dirname, '..');
const RECORDED = path.join(ROOT, 'recorded');
const OUT = path.join(ROOT, 'eval', 'results', 'recorded-score.json');

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);

async function main() {
  const bundle = await fs.readFile(path.join(ROOT, 'corpus', 'bundle.js'));
  // Same method as run-eval.js (raw bytes). The LF-normalised hash is recorded
  // too, because a Windows checkout with autocrlf changes the raw bytes but not
  // the corpus; the LF hash is the one that matches the committed file.
  const corpusHash = sha(bundle);
  const corpusHashLF = sha(Buffer.from(bundle.toString('utf8').replace(/\r\n/g, '\n')));

  const compareById = {};
  const recordings = [];
  for (const company of Object.keys(movementsDoc.companies)) {
    const file = path.join(RECORDED, `${company}.json`);
    let raw;
    try {
      raw = await fs.readFile(file);
    } catch {
      recordings.push({ company, status: 'missing' });
      continue;
    }
    const payload = JSON.parse(raw);
    if (payload.stub) {
      recordings.push({ company, status: 'refused: stub recording' });
      continue;
    }
    compareById[company] = payload.result;
    recordings.push({
      company,
      status: 'scored',
      file: path.relative(ROOT, file).replace(/\\/g, '/'),
      fileHash: sha(raw),
      capturedAt: payload.capturedAt,
      capturedVia: payload.capturedVia,
      model: payload.model,
      thinking: payload.thinking,
      elapsedMs: payload.elapsedMs,
      modelsTried: (payload.result.modelsTried || []).map((t) => ({ model: t.model, outcome: t.outcome, status: t.status ?? null, ms: t.ms })),
    });
  }

  const movements = scoreMovements(movementsDoc, compareById);

  // Detail for review: every missed label and every unmatched prediction, with
  // what the label says and what the recording said. Counts come from the
  // shared scorer above; this only attaches the text.
  const labelById = new Map(
    Object.entries(movementsDoc.companies).flatMap(([c, spec]) => spec.items.map((g) => [g.id, { company: c, ...g }])),
  );
  const perCompany = movements.perCompany.map((c) => {
    if (c.status !== 'done') return c;
    const preds = compareById[c.company].items || [];
    const matchedMetrics = new Set(movements.items.filter((i) => i.company === c.company).map((i) => i.predMetric));
    return {
      ...c,
      evidenceSideAccuracy: wilson(c.sidesCorrect, c.matched),
      missedDetail: c.missed.map((id) => {
        const g = labelById.get(id);
        return { id, metric: g.metric, direction: g.direction, sides: g.sides, current: g.current };
      }),
      falsePositiveDetail: preds
        .filter((p) => !matchedMetrics.has(p.metric))
        .map((p) => ({ metric: p.metric, direction: p.direction, filing: p.filing?.sentenceId || null, call: p.call?.sentenceId || null, guidanceStated: p.guidanceStated })),
      wrongOnMatched: movements.items
        .filter((i) => i.company === c.company && !i.correct)
        .map((i) => ({ gt: i.gt, gtDirection: i.gtDirection, predMetric: i.predMetric, predDirection: i.predDirection, directionCorrect: i.directionCorrect, sidesCorrect: i.sidesCorrect })),
    };
  });

  // Candidate coverage: for every label, whether its evidence sentences are
  // among the candidates compare.js sends the model (same function, same caps).
  // A property of the code and the corpus, not of any one run, so it applies to
  // the live run as well. It separates "never shown" from "shown but not reported".
  const labelCoverage = [];
  for (const [company, spec] of Object.entries(movementsDoc.companies)) {
    const filed = new Set(guidanceCandidates(company, ['press_release', 'filing'], FILED_CAP).map((s) => s.id));
    const call = new Set(guidanceCandidates(company, ['call'], CALL_CAP).map((s) => s.id));
    for (const g of spec.items) {
      const evidence = g.evidence.map((id) => ({ id, offered: filed.has(id) || call.has(id) }));
      labelCoverage.push({
        company,
        id: g.id,
        offered: evidence.every((e) => e.offered) ? 'all' : evidence.some((e) => e.offered) ? 'some' : 'none',
        evidence,
      });
    }
  }

  const scored = recordings.filter((r) => r.status === 'scored');
  for (const r of scored) {
    const reviewed = compareById[r.company].reviewed || {};
    const filed = guidanceCandidates(r.company, ['press_release', 'filing'], FILED_CAP).length;
    const call = guidanceCandidates(r.company, ['call'], CALL_CAP).length;
    if (reviewed.filingCandidates !== filed || reviewed.callCandidates !== call) {
      throw new Error(`candidate counts for ${r.company} (${filed}/${call}) do not match the recording (${reviewed.filingCandidates}/${reviewed.callCandidates})`);
    }
  }
  const models = [...new Set(scored.map((r) => r.model))];
  const result = {
    schema: 'claimwatch/recorded-score@1',
    mode: 'recorded',
    modelCalls: 0,
    note: 'Scores of the checked-in recordings, not a fresh run. Each recording is one model answer captured at the time shown.',
    scoredAt: new Date().toISOString(),
    corpusHash,
    corpusHashLF,
    corpusHashNote: 'corpusHash uses run-eval.js\'s method (raw bytes of corpus/bundle.js on this checkout); corpusHashLF is the same file with CRLF normalised to LF, which matches the committed blob.',
    labelsHash: sha(JSON.stringify(movementsDoc)),
    model: models.length === 1 ? models[0] : models,
    capturedAt: Object.fromEntries(scored.map((r) => [r.company, r.capturedAt])),
    recordings,
    labelCoverage,
    labelCoverageSummary: {
      all: labelCoverage.filter((l) => l.offered === 'all').length,
      some: labelCoverage.filter((l) => l.offered === 'some').length,
      none: labelCoverage.filter((l) => l.offered === 'none').length,
      noneIds: labelCoverage.filter((l) => l.offered === 'none').map((l) => l.id),
      someIds: labelCoverage.filter((l) => l.offered === 'some').map((l) => l.id),
    },
    movements: {
      labelCount: movements.overall.gtItems,
      overall: movements.overall,
      perCompany,
      items: movements.items,
    },
  };

  await fs.mkdir(path.dirname(OUT), { recursive: true });
  await fs.writeFile(OUT, `${JSON.stringify(result, null, 2)}\n`);

  const o = movements.overall;
  console.log(`\nRECORDED COMPARISONS — 0 model calls, model ${models.join(', ')}`);
  console.log(`  match   precision ${fmt(o.precision)}  recall ${fmt(o.recall)}  F1 ${o.matchF1}`);
  console.log(`  strict  precision ${fmt(o.strictPrecision)}  recall ${fmt(o.strictRecall)}  F1 ${o.strictF1}`);
  console.log(`  direction accuracy ${fmt(o.directionAccuracy)}  evidence sides ${fmt(o.evidenceSideAccuracy)}`);
  for (const c of perCompany) {
    if (c.status !== 'done') { console.log(`  ${c.company.padEnd(5)} ${c.status}`); continue; }
    console.log(`\n  ${c.company}  predicted ${c.predicted}  matched ${c.matched}/${c.gt}  strictly correct ${c.correct}`);
    console.log(`    match P ${fmt(c.precision)}  R ${fmt(c.recall)}`);
    console.log(`    strict P ${fmt(c.strictPrecision)}  R ${fmt(c.strictRecall)}`);
    console.log(`    direction ${fmt(c.directionAccuracy)}  sides ${fmt(c.evidenceSideAccuracy)}`);
    for (const w of c.wrongOnMatched) console.log(`    WRONG  ${w.gt}: label ${w.gtDirection}, recorded "${w.predMetric}" ${w.predDirection}${w.sidesCorrect ? '' : ' (evidence sides wrong)'}`);
    for (const m of c.missedDetail) console.log(`    MISSED ${m.id} (${m.direction})`);
    for (const f of c.falsePositiveDetail) console.log(`    FALSE+ "${f.metric}" ${f.direction}`);
  }
  console.log(`\nwrote ${path.relative(ROOT, OUT)}\n`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
