// The eval view. Rendered only from eval/results/latest.json and
// eval/results/recorded-score.json, plus the "Not supported" list from
// EVALS.md in its own words. Nothing here is computed by a model, and no
// number is typed into this file: every count is read from a results file.

import { state } from '../store.js';
import { esc, fmtDateTime, fmtInt, wilson } from '../util.js';
import { errorCard } from '../ui.js';

const RESULTS = {
  latest: '/eval/results/latest.json',
  recorded: '/eval/results/recorded-score.json',
};

const ci = (m) => (m && m.n ? `${m.pct}% · 95% CI ${m.low}–${m.high}` : 'no data');

// k/n first, the interval under it, and a strip showing where the interval
// sits on 0–100. Never a bare percentage.
function tile({ label, metric, src, extra = '' }) {
  if (!metric || !metric.n) {
    return `<div class="tile"><div class="tile__label">${esc(label)}</div><div class="tile__value">—</div><div class="tile__ci">not in the results file</div><div class="tile__src">${esc(src)}</div></div>`;
  }
  const { k, n, low, high, pct } = metric;
  const desc = `${label}: ${k} of ${n}, ${pct}%, 95% confidence interval ${low} to ${high}`;
  return `<div class="tile" role="group" aria-label="${esc(desc)}">
    <div class="tile__label">${esc(label)}</div>
    <div class="tile__value">${k}<small>/${n}</small></div>
    <div class="tile__ci">${esc(ci(metric).replace(' · 95% CI ', ' · CI '))}</div>
    <div class="tile__bar" title="${esc(`${src}. 95% interval ${low}–${high} on a 0–100 scale; the tick is ${pct}${extra}`)}" aria-hidden="true"><span style="left:${low}%;width:${Math.max(0.5, high - low)}%"></span><i style="left:${pct}%"></i></div>
  </div>`;
}

// The 503 rate is a count over the attempts the run logged. The interval uses
// the same Wilson formula as the harness; the count is checked against the
// run's own budget line so a mismatch shows instead of a number.
function rate503(latest) {
  const attempts = (latest.units || []).flatMap((unit) => unit.attempts || []);
  const k = attempts.filter((a) => a.status === 503).length;
  const n = attempts.length;
  const budget = latest.budget || {};
  const agrees = n === budget.callsAttempted;
  return { metric: agrees ? wilson(k, n) : null, agrees, n, budgetN: budget.callsAttempted };
}

// Pull the "**Not supported:**" list out of EVALS.md, unchanged. Only bold and
// code spans are rendered; everything else is escaped text.
function notSupported(markdown) {
  if (!markdown) return null;
  const text = markdown.replace(/\r\n/g, '\n');
  const start = text.indexOf('**Not supported:**');
  if (start < 0) return null;
  const lines = text.slice(start).split('\n').slice(1);
  const items = [];
  for (const line of lines) {
    if (/^- /.test(line)) items.push(line.slice(2));
    else if (items.length && /^\s+\S/.test(line)) items[items.length - 1] += ` ${line.trim()}`;
    else if (items.length) break;
  }
  return items.length ? items : null;
}

const inline = (md) => esc(md)
  .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
  .replace(/`([^`]+)`/g, '<code>$1</code>');

// Each item's bold lead is the headline; the rest of the EVALS.md sentence is
// one click away, unchanged.
function limitItem(item) {
  const match = item.match(/^\*\*(.+?)\*\*\s*(.*)$/);
  if (!match || !match[2]) return `<li>${inline(item)}</li>`;
  return `<li><details><summary>${inline(match[1])}</summary><p>${inline(match[2])}</p></details></li>`;
}

function companyTable(latest, recorded) {
  const live = latest.movements?.perCompany || [];
  const rec = new Map((recorded?.movements?.perCompany || []).map((row) => [row.company, row]));
  const overall = latest.movements?.overall || {};
  const recOverall = recorded?.movements?.overall || {};
  const name = (ticker) => state.companies.find((c) => c.ticker === ticker)?.name || ticker;
  const missedTotal = live.reduce((sum, row) => sum + (row.missed?.length || 0), 0);

  const rows = live.map((row) => {
    const r = rec.get(row.company);
    return `<tr>
      <td><span class="mono">${esc(row.company)}</span> <span class="muted">${esc(name(row.company))}</span></td>
      <td>${row.gt}</td>
      <td>${row.predicted}</td>
      <td>${row.matched}</td>
      <td>${row.correct}</td>
      <td>${row.missed?.length ?? '—'}</td>
      <td class="muted">${r && r.status === 'done' ? `${r.matched} / ${r.correct}` : '—'}</td>
    </tr>`;
  }).join('');

  return `<div class="tablewrap"><table class="et" aria-label="Movements by company">
    <thead><tr><th scope="col">Company</th><th scope="col">Labels</th><th scope="col">Predicted</th><th scope="col">Matched</th><th scope="col">Strict</th><th scope="col">Missed</th><th scope="col" title="The five recordings the app serves, scored the same way">Recorded</th></tr></thead>
    <tbody>${rows}</tbody>
    <tfoot><tr><td>All ${overall.companiesRun ?? live.length} companies</td><td>${overall.gtItemsRun ?? '—'}</td><td>${overall.predicted ?? '—'}</td><td>${overall.matched ?? '—'}</td><td>${overall.correct ?? '—'}</td><td>${missedTotal}</td><td class="muted">${recOverall.matched ?? '—'} / ${recOverall.correct ?? '—'}</td></tr></tfoot>
  </table></div>`;
}

export function renderEvals() {
  const host = document.getElementById('view');
  if (!host) return;
  const { evals } = state;

  if (evals.status === 'error') {
    host.innerHTML = errorCard(evals.error, { retryAction: 'evals-retry', retryLabel: 'Load again' });
    return;
  }
  if (evals.status !== 'ready') {
    host.innerHTML = `<div class="skeleton sk-line" style="width:140px"></div><div class="tiles">${'<div class="tile"><div class="skeleton" style="height:70px"></div></div>'.repeat(5)}</div>`;
    return;
  }

  const { latest, recorded, limits } = evals;
  const m = latest.movements?.overall || {};
  const shipped = latest.arms?.shipped || {};
  const r503 = rate503(latest);
  const recM = recorded?.movements?.overall || {};
  const list = notSupported(limits);
  const budget = latest.budget || {};

  const tiles = [
    tile({ label: 'Strict recall', metric: m.strictRecall, src: 'movements, live run', extra: recM.strictRecall ? `. Recordings: ${recM.strictRecall.k}/${recM.strictRecall.n}` : '' }),
    tile({ label: 'Match precision', metric: m.precision, src: 'movements, live run', extra: recM.precision ? `. Recordings: ${recM.precision.k}/${recM.precision.n}` : '' }),
    tile({ label: 'Refusals', metric: shipped.refusalRate, src: 'questions that must be refused' }),
    tile({ label: 'Misattribution', metric: shipped.misattributionRate, src: 'near-miss questions, lower is better' }),
    r503.agrees
      ? tile({ label: '503 rate', metric: r503.metric, src: 'model requests, lower is better' })
      : `<div class="tile"><div class="tile__label">503 rate</div><div class="tile__value">—</div><div class="tile__ci">attempt log (${r503.n}) and budget (${esc(String(r503.budgetN))}) disagree; not shown</div></div>`,
  ].join('');

  host.innerHTML = `<article>
    <header class="ch">
      <div class="ch__row"><h1 class="ch__title">Evals</h1></div>
      <div class="statline">
        <span class="mono">${esc(latest.model || '')}</span><span class="sep" aria-hidden="true">·</span>
        <span>run ${esc(fmtDateTime(latest.ranAt))}</span><span class="sep" aria-hidden="true">·</span>
        <span>${latest.runComplete ? 'complete' : 'incomplete'}, ${fmtInt(budget.callsSucceeded)} of ${fmtInt(budget.callsPlanned)} units, ${fmtInt(budget.callsAttempted)} requests</span><span class="sep" aria-hidden="true">·</span>
        <span>corpus <span class="mono">${esc(String(latest.corpusHash || '').slice(0, 8))}</span></span>
      </div>
      <p class="summary">${m.gtItemsRun ?? '—'} movement labels, ${shipped.questions ?? '—'} questions. k/n with 95% intervals.</p>
    </header>

    <div class="tiles">${tiles}</div>

    <h2 class="subhead">Movements by company</h2>
    ${companyTable(latest, recorded)}

    <section class="limits" aria-labelledby="limits-title">
      <h2 id="limits-title">What these numbers don't support</h2>
      ${list ? `<ul>${list.map(limitItem).join('')}</ul>` : '<p class="ev-note">The list could not be read from EVALS.md. Read the section "What the numbers will and will not support" there.</p>'}
      <p class="limits__src">From EVALS.md</p>
    </section>

    <div class="docline">
      <div>Source: <a href="${RESULTS.latest}" target="_blank" rel="noopener">latest.json</a> · <a href="${RESULTS.recorded}" target="_blank" rel="noopener">recorded-score.json</a></div>
    </div>
  </article>`;
}
