#!/usr/bin/env node
// Fails if any company's press release, 10-Q and call cover different quarters.
// See eval/lib/periods.js for the rule.
//
//   node scripts/check-periods.mjs
//   node scripts/check-periods.mjs --call path/to/msft-call.json
//       swap one stored call for another file first, e.g. the old transcript
//       from git, to see the check catch it: the corpus is not modified.
import fs from 'node:fs';
import bundle from '../corpus/bundle.js';
import { checkPeriods } from '../eval/lib/periods.js';

const at = process.argv.indexOf('--call');
const docs = { ...bundle };
if (at >= 0) {
  const swap = JSON.parse(fs.readFileSync(process.argv[at + 1], 'utf8'));
  if (!docs[swap.id]) throw new Error(`${swap.id} is not a corpus document`);
  docs[swap.id] = swap;
  console.log(`using ${process.argv[at + 1]} for ${swap.id} (${swap.title})\n`);
}

const rows = checkPeriods(docs);
for (const r of rows) {
  const d = r.detail;
  console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.ticker.padEnd(5)} quarter ended ${d?.quarterEnd ?? '?'}; call restates ${d ? `${d.shared.length}/${d.headline.length}` : '?'} headline figures${d?.shared.length ? ` (${d.shared.join(', ')})` : ''}`);
  for (const p of r.problems) console.log(`       ${p}`);
}
const bad = rows.filter((r) => !r.ok);
if (bad.length) {
  console.error(`\n${bad.length} compan${bad.length === 1 ? 'y has' : 'ies have'} documents from different quarters: ${bad.map((r) => r.ticker).join(', ')}`);
  process.exit(1);
}
console.log(`\nall ${rows.length} companies: press release, 10-Q and call cover the same quarter`);
