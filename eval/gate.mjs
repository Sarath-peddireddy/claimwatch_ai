#!/usr/bin/env node
// Release gate. 0 model calls. Exit 1 blocks a release.
//
//   npm run eval:gate                  check the results against the baseline
//   npm run eval:gate -- --selftest    tamper with in-memory copies to show each check fails
//   npm run eval:gate -- --save-baseline   record today's strict recall as the floor
//
// Fails on any of:
//   1. a fabricated quote: a citation in a recorded comparison, a recorded
//      answer or the eval run whose text is not the stored sentence
//   2. a failed refusal: a question that must be refused (near miss or
//      unanswerable) answered, in the eval run or in a recorded answer
//   3. strict movement recall below the saved baseline (eval/gate-baseline.json)
// Scope is eval/scope.json: companies not rerun since a change are left out.
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadInputs, computeReport } from './report.mjs';
import { fmt } from './lib/metrics.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const BASELINE = path.join(ROOT, 'eval', 'gate-baseline.json');
const args = process.argv.slice(2);

function check(report, baseline) {
  const g = report.releaseGateInputs;
  const failures = [];
  for (const f of g.fabricated) failures.push(`fabricated quote: ${f.sentenceId} in ${f.from}`);
  for (const id of g.evalUnverbatim) failures.push(`fabricated quote: eval answer ${id} cites text that is not the stored sentence`);
  for (const id of g.refusalFailures) failures.push(`failed refusal: ${id} was answered`);
  for (const q of g.recordedRefusalFailures) failures.push(`failed refusal: recorded answer to "${q}"`);
  const s = report.metrics.strictRecall;
  const floor = baseline.strictRecall;
  if (!s.n) failures.push('strict recall: no labels in scope');
  else if (s.k / s.n < floor.k / floor.n) failures.push(`strict recall ${fmt(s)} is below the baseline ${floor.k}/${floor.n}`);
  return failures;
}

async function main() {
  const inputs = await loadInputs();
  const report = computeReport(inputs);

  if (args.includes('--save-baseline')) {
    const s = report.metrics.strictRecall;
    const out = {
      note: 'Floor for npm run eval:gate. Saved deliberately, never by a failing run.',
      savedAt: new Date().toISOString(),
      headline: report.headline.name,
      companies: report.scope.companies,
      strictRecall: { k: s.k, n: s.n },
    };
    await fs.writeFile(BASELINE, `${JSON.stringify(out, null, 2)}\n`);
    console.log(`saved baseline: strict recall ${s.k}/${s.n} (${report.scope.companies.join(', ')})`);
    return;
  }

  const baseline = JSON.parse(await fs.readFile(BASELINE, 'utf8'));

  if (args.includes('--selftest')) {
    const clone = () => structuredClone(inputs);
    const cases = [];
    {
      const x = clone();
      const c = Object.values(x.recordings)[0].result.items[0];
      (c.call || c.filing).quote += ' Revenue will double.';
      cases.push(['a quote altered in a recorded comparison', x, /fabricated quote/]);
    }
    {
      const x = clone();
      const q = x.latest.perQuestion.find((p) => p.type === 'near_miss_period');
      q.refused = false;
      cases.push(['a near-miss question answered in the eval run', x, /failed refusal/]);
    }
    {
      const x = clone();
      for (const r of Object.values(x.recordings)) r.result.items = r.result.items.slice(1);
      cases.push(['one correct movement removed per company', x, /strict recall/]);
    }
    let ok = true;
    for (const [name, x, expect] of cases) {
      const failures = check(computeReport(x), baseline);
      const caught = failures.some((f) => expect.test(f));
      ok = ok && caught;
      console.log(`${caught ? 'caught ' : 'MISSED '} ${name}: ${failures.find((f) => expect.test(f)) || 'gate passed'}`);
    }
    const clean = check(report, baseline);
    console.log(`${clean.length ? 'FAIL  ' : 'clean  '} untouched results: ${clean.length ? clean.join('; ') : 'gate passes'}`);
    process.exit(ok ? 0 : 1);
  }

  const failures = check(report, baseline);
  const g = report.releaseGateInputs;
  console.log(`\nrelease gate (${report.headline.name}; ${report.scope.companies.join(', ')})`);
  console.log(`  quotes checked against stored sentences: ${g.citationsChecked} recorded, ${g.questionIdsInScope.length} eval questions; fabricated: ${g.fabricated.length + g.evalUnverbatim.length}`);
  console.log(`  questions that must be refused, answered: ${g.refusalFailures.length + g.recordedRefusalFailures.length}`);
  console.log(`  strict recall ${fmt(report.metrics.strictRecall)}, baseline ${baseline.strictRecall.k}/${baseline.strictRecall.n}`);
  if (failures.length) {
    console.error(`\nGATE FAILED\n${failures.map((f) => `  ${f}`).join('\n')}`);
    process.exit(1);
  }
  console.log('\ngate passes\n');
}

main().catch((err) => { console.error(err); process.exit(1); });
