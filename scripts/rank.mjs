// Developer helper: show the ranked guidance candidates the workflow sends to
// the model, so the prompt can be sanity-checked. Usage: node scripts/rank.mjs AMD
import { guidanceCandidates } from '../src/core/retrieve.js';

const ticker = (process.argv[2] || 'AMD').toUpperCase();
const show = Number(process.env.SHOW || 12);

for (const [side, roles] of [['FILED DOCUMENTS', ['press_release', 'filing']], ['EARNINGS CALL', ['call']]]) {
  const list = guidanceCandidates(ticker, roles, 55);
  console.log(`\n===== ${ticker} ${side} — ${list.length} candidates`);
  list.slice(0, show).forEach((s, i) => console.log(`${String(i + 1).padStart(2)}. [${s.id}] ${s.text.slice(0, 190)}`));
  const hasKey = list.filter((s) => /\$?\d.*(billion|million|percent|%)/i.test(s.text)).length;
  console.log(`    (${hasKey} of ${list.length} carry a number)`);
}
