// Movement scoring, shared by eval/run-eval.js (live runs) and
// eval/score-recorded.mjs (the checked-in recordings). One scorer, so a
// recorded comparison and a live one are held to exactly the same rules.
//
// Matching is greedy in ground-truth order: each label takes the first unused
// prediction whose "metric + guidanceStated" matches its metricPattern. A
// matched pair is strictly correct when the direction agrees after the
// equivalence table in movements.json AND evidence sits on exactly the sides
// the label records.
import { wilson } from './metrics.js';

export function directionOk(eq, gtDirection, predDirection) {
  return (eq[gtDirection] || []).includes(String(predDirection || '').toLowerCase());
}

export function sidesOk(gtSides, pred) {
  return Boolean(pred.filing) === Boolean(gtSides.filing) && Boolean(pred.call) === Boolean(gtSides.call);
}

export function scoreMovements(movementsDoc, compareById) {
  const EQ = movementsDoc.meta.directionEquivalence;
  const perCompany = [];
  // gt counts every label; gtRun counts labels of companies whose compare
  // actually ran. Recall is over gtRun, so a partial run is not reported as
  // missing the movements of companies it never asked about.
  const totals = { gt: 0, gtRun: 0, companies: 0, companiesRun: 0, predicted: 0, matched: 0, correct: 0, directionCorrect: 0, sidesCorrect: 0, pending: 0 };
  const items = [];

  for (const [company, spec] of Object.entries(movementsDoc.companies)) {
    totals.gt += spec.items.length;
    totals.companies += 1;
    const result = compareById[company];
    if (!result) {
      totals.pending += spec.items.length;
      perCompany.push({ company, status: 'pending', gt: spec.items.length });
      continue;
    }
    totals.gtRun += spec.items.length;
    totals.companiesRun += 1;
    const preds = result.ok === false ? [] : result.items || [];
    const used = new Set();
    const pairs = [];
    for (const g of spec.items) {
      const re = new RegExp(g.metricPattern, 'i');
      const idx = preds.findIndex((p, i) => !used.has(i) && re.test(`${p.metric || ''} ${p.guidanceStated || ''}`));
      if (idx >= 0) {
        used.add(idx);
        pairs.push({ gt: g, pred: preds[idx], predIndex: idx });
      }
    }
    let dirs = 0;
    let sides = 0;
    let correct = 0;
    for (const { gt, pred, predIndex } of pairs) {
      const d = directionOk(EQ, gt.direction, pred.direction);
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
        // The ids the prediction cited, beside the label's evidence, for the
        // citation metrics in eval/lib/report-metrics.js.
        predIndex,
        predFilingId: pred.filing?.sentenceId || null,
        predCallId: pred.call?.sentenceId || null,
        gtEvidence: gt.evidence,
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
    gtItemsRun: totals.gtRun,
    companies: totals.companies,
    companiesRun: totals.companiesRun,
    predicted: totals.predicted,
    matched: totals.matched,
    correct: totals.correct,
    pendingItems: totals.pending,
    precision: wilson(totals.matched, totals.predicted),
    recall: wilson(totals.matched, totals.gtRun),
    directionAccuracy: wilson(totals.directionCorrect, totals.matched),
    evidenceSideAccuracy: wilson(totals.sidesCorrect, totals.matched),
    strictPrecision: wilson(totals.correct, totals.predicted),
    strictRecall: wilson(totals.correct, totals.gtRun),
  };
  overall.matchF1 = f1(overall.precision.pct || 0, overall.recall.pct || 0);
  overall.strictF1 = f1(overall.strictPrecision.pct || 0, overall.strictRecall.pct || 0);
  return { perCompany, overall, items };
}
