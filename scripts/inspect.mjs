// Developer helper: list guidance-like sentences in the corpus so questions can
// be written against real text. Run: node scripts/inspect.mjs TXN AVD
import bundle from '../corpus/bundle.js';

const GUID = /(expect|anticipat|outlook|guidance|forecast|project(ed|ing)?|we believe|going forward|next quarter|full year|full-year|second half|target|intend)/i;
const NUM = /(\$|\d+(\.\d+)?\s?(billion|million|percent|%|basis points)|\d+(\.\d+)?\s*(to|-)\s*\d+)/i;
const split = (t) => t.split(/(?<=[.!?])\s+(?=[A-Z(“"])/).map((s) => s.trim()).filter(Boolean);

const tickers = process.argv.slice(2).length ? process.argv.slice(2) : ['AMD', 'MSFT', 'TXN', 'AVD', 'PUMP'];
const limit = Number(process.env.LIMIT || 10);

for (const ticker of tickers) {
  for (const role of ['press_release', 'filing', 'call']) {
    const d = Object.values(bundle).find((x) => x.ticker === ticker && x.role === role);
    if (!d) continue;
    const hits = [];
    for (const p of d.paragraphs) {
      for (const s of split(p.text)) {
        if (GUID.test(s) && NUM.test(s) && s.length > 60 && s.length < 420) hits.push({ s, sec: p.section, page: p.page });
      }
    }
    console.log(`\n########## ${d.id} (${hits.length} candidates, showing ${Math.min(limit, hits.length)})`);
    hits.slice(0, limit).forEach((h) => console.log(`- [${h.page ? 'p' + h.page : h.sec.slice(0, 44)}] ${h.s}`));
  }
}
