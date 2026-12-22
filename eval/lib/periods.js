// Same-quarter check: a company's press release, periodic filing and earnings
// call must all report the same fiscal quarter. Without it, a transcript from
// the wrong year passes every other check, because its sentences exist, its ids
// resolve and its labels match its own text.
//
//   1. The quarter is the 10-Q's period end, from SEC metadata (periodOfReport).
//   2. The press release has to name that quarter-end date.
//   3. The call has to restate at least MIN_SHARED of the press release's
//      headline dollar figures (the billion/million amounts in its opening
//      paragraphs). A call about another quarter restates none of them.
//
// Calls rarely name their own period in a parseable way (Microsoft's says
// "this quarter" and "Q1" without a year), so the call is tied to the quarter
// through the numbers it reports, not through a date.

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONEY = /\$\s?(\d{1,3}(?:,\d{3})*(?:\.\d+)?)\s*(billion|million)\b/gi;
export const HEADLINE_PARAGRAPHS = 12;
export const MIN_SHARED = 2;

const text = (doc) => doc.paragraphs.map((p) => p.text).join(' ');
const figures = (t) => [...new Set([...t.matchAll(MONEY)].map((m) => `$${m[1]} ${m[2].toLowerCase()}`))];

export function quarterEnd(iso) {
  const [y, m, d] = String(iso || '').split('-').map(Number);
  return y && m && d ? `${MONTHS[m - 1]} ${d}, ${y}` : null;
}

// docs: the corpus documents of one company. Returns { ticker, ok, problems, detail }.
export function checkCompanyPeriod(ticker, docs) {
  const by = Object.fromEntries(docs.map((d) => [d.role, d]));
  const problems = [];
  const { filing, press_release: pr, call } = by;
  if (!filing || !pr || !call) {
    return { ticker, ok: false, problems: [`needs a filing, a press release and a call; has ${Object.keys(by).join(', ')}`], detail: null };
  }
  const qEnd = quarterEnd(filing.periodOfReport);
  if (!qEnd) problems.push(`filing has no period of report (${filing.periodOfReport})`);
  const prNamesQuarter = qEnd ? text(pr).includes(qEnd) : false;
  if (qEnd && !prNamesQuarter) problems.push(`press release never names the 10-Q's quarter end, ${qEnd}`);
  const headline = figures(pr.paragraphs.slice(0, HEADLINE_PARAGRAPHS).map((p) => p.text).join(' '));
  const callFigures = new Set(figures(text(call)));
  const shared = headline.filter((f) => callFigures.has(f));
  if (shared.length < MIN_SHARED) {
    problems.push(`call restates ${shared.length} of the press release's ${headline.length} headline figures (${headline.join(', ')}); a call about the same quarter restates at least ${MIN_SHARED}`);
  }
  return {
    ticker,
    ok: problems.length === 0,
    problems,
    detail: { quarterEnd: qEnd, prNamesQuarter, headline, shared, call: call.title },
  };
}

// bundle: { docId: doc } as in corpus/bundle.js.
export function checkPeriods(bundle) {
  const byTicker = new Map();
  for (const d of Object.values(bundle)) {
    if (!byTicker.has(d.ticker)) byTicker.set(d.ticker, []);
    byTicker.get(d.ticker).push(d);
  }
  return [...byTicker.entries()].map(([t, docs]) => checkCompanyPeriod(t, docs));
}
