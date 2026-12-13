// Ad-hoc checker: does a phrase appear anywhere in a company's corpus text?
// Usage: node scripts/grep-corpus.mjs AMD "free cash flow" "headcount"
import bundle from '../corpus/bundle.js';

const [ticker, ...phrases] = process.argv.slice(2);
if (!ticker || !phrases.length) {
  console.log('usage: node scripts/grep-corpus.mjs <TICKER> <phrase> [phrase...]');
  process.exit(1);
}
const docs = Object.values(bundle).filter((d) => d.ticker === ticker.toUpperCase());
for (const phrase of phrases) {
  const re = new RegExp(phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  const hits = [];
  for (const d of docs) {
    for (const p of d.paragraphs) {
      if (re.test(p.text)) hits.push(`${d.id}${p.page ? ' p' + p.page : ''}: ${p.text.slice(0, 220)}`);
    }
  }
  console.log(`\n=== ${ticker} :: "${phrase}" -> ${hits.length} paragraph hit(s)`);
  hits.slice(0, 6).forEach((h) => console.log('  ' + h));
}
