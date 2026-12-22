// The metrics the README reports, computed from files with 0 model calls.
// Movement matching is the shared scorer (score-movements.js); this adds the
// views on top of it: filter recall, citation precision and recall, and task
// completion. Every rate is k/n with a Wilson interval.
import { wilson } from './metrics.js';
import { scoreMovements } from './score-movements.js';
import { guidanceCandidates } from '../../src/core/retrieve.js';
import { sentenceById } from '../../src/core/corpus.js';
import { normalizeForMatch } from '../../src/core/text.js';

// The caps compare.js uses (src/core/compare.js: 40 filed, 42 call).
export const FILED_CAP = 40;
export const CALL_CAP = 42;

const sideOf = (id) => (sentenceById(id)?.role === 'call' ? 'call' : 'filing');

// Filter recall: a label counts when, for every side it says the guidance is on,
// at least one of its evidence sentences from that side is among the candidates
// compare.js sends the model. A property of the code and the corpus, not of a
// model run: a label that fails here cannot be found by any model.
export function filterRecall(movementsDoc, companies) {
  const rows = [];
  for (const company of companies) {
    const spec = movementsDoc.companies[company];
    const shown = {
      filing: new Set(guidanceCandidates(company, ['press_release', 'filing'], FILED_CAP).map((s) => s.id)),
      call: new Set(guidanceCandidates(company, ['call'], CALL_CAP).map((s) => s.id)),
    };
    for (const g of spec.items) {
      const sides = ['filing', 'call'].filter((s) => g.sides[s]);
      const perSide = Object.fromEntries(sides.map((side) => {
        const ids = g.evidence.filter((id) => sideOf(id) === side);
        return [side, { evidence: ids, shown: ids.filter((id) => shown[side].has(id)) }];
      }));
      const reached = sides.every((s) => perSide[s].shown.length > 0);
      rows.push({ company, id: g.id, reached, perSide });
    }
  }
  return { rate: wilson(rows.filter((r) => r.reached).length, rows.length), rows, notReached: rows.filter((r) => !r.reached).map((r) => r.id) };
}

// Citation precision and recall on movements, against the labels' evidence ids.
//   precision: of the sentence ids the predictions cite, how many are evidence
//              of the label the prediction matched (an unmatched prediction's
//              citations count as not correct)
//   recall:    of the labels' required sides (filing, call), how many the
//              matched prediction supports with one of that side's evidence ids.
//              Counted per side, not per id: a prediction cites one sentence a
//              side, so a label with two filed evidence sentences needs one.
// A cited id outside the label's evidence is listed with its text, because it
// can still state the same guidance (the label records one sentence, the call
// may say it twice).
export function citationScores(movementsDoc, compareById) {
  const scored = scoreMovements(movementsDoc, compareById);
  let cited = 0;
  let citedCorrect = 0;
  let evidence = 0;
  let evidenceCited = 0;
  const mismatches = [];
  for (const [company, spec] of Object.entries(movementsDoc.companies)) {
    const result = compareById[company];
    if (!result) continue;
    const preds = result.ok === false ? [] : result.items || [];
    const pairs = scored.items.filter((i) => i.company === company);
    const byPred = new Map(pairs.map((p) => [p.predIndex, p]));
    preds.forEach((pred, idx) => {
      const pair = byPred.get(idx);
      for (const c of [pred.filing, pred.call]) {
        if (!c?.sentenceId) continue;
        cited += 1;
        if (pair && pair.gtEvidence.includes(c.sentenceId)) { citedCorrect += 1; continue; }
        const label = pair ? spec.items.find((g) => g.id === pair.gt) : null;
        mismatches.push({
          company,
          predMetric: pred.metric,
          cited: c.sentenceId,
          citedText: sentenceById(c.sentenceId)?.text || null,
          label: pair?.gt || null,
          labelCurrent: label?.current || null,
          labelEvidence: pair?.gtEvidence || [],
        });
      }
    });
    for (const g of spec.items) {
      const pair = pairs.find((p) => p.gt === g.id);
      for (const side of ['filing', 'call'].filter((x) => g.sides[x])) {
        evidence += 1;
        const predId = pair ? (side === 'filing' ? pair.predFilingId : pair.predCallId) : null;
        if (predId && g.evidence.includes(predId) && sideOf(predId) === side) evidenceCited += 1;
      }
    }
  }
  return {
    precision: wilson(citedCorrect, cited),
    recall: wilson(evidenceCited, evidence),
    mismatches,
    movements: scored,
  };
}

// A company is complete when every one of its labels is matched with the right
// direction and sides.
export function companiesComplete(scored) {
  const done = scored.perCompany.filter((c) => c.status === 'done');
  return {
    rate: wilson(done.filter((c) => c.correct === c.gt).length, done.length),
    rows: done.map((c) => ({ company: c.company, strictlyCorrect: c.correct, labels: c.gt })),
  };
}

// Every quote a result shows has to be the stored sentence, word for word.
export function fabricatedQuotes(citations) {
  return citations.filter((c) => {
    const s = sentenceById(c.sentenceId);
    return !s || normalizeForMatch(s.text) !== normalizeForMatch(c.quote || '');
  });
}

export function comparisonCitations(result) {
  return [...(result.items || []), ...(result.toneShifts || [])].flatMap((i) => [i.filing, i.call]).filter(Boolean);
}
