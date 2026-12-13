// The ask overlay: one input, the answer, and the sentences behind it.
// Closed by default. Nothing about asking lives on the page.

import { state, runAsk, saveCurrentAsk, showAskFromHistory, resetAsk } from '../store.js';
import { esc, icon, fmtMs, fmtDate, EXAMPLE_QUESTIONS, shortName } from '../util.js';
import { errorCard, syncAskBar } from '../ui.js';

function citeHtml(citation) {
  const side = citation.role === 'call' ? 'call' : 'filed';
  const where = citation.page ? `p. ${citation.page}` : `¶ ${Number(citation.paragraphIndex || 0) + 1}`;
  return `<div class="cite">
    <div class="cite__side cite__side--${side}">${esc(side === 'call' ? 'call' : 'filed')}</div>
    <blockquote class="cite__qt">${esc(citation.quote)}</blockquote>
    ${citation.supports ? `<p class="cite__sp">${esc(citation.supports)}</p>` : ''}
    <div class="cite__src">
      <span>${esc(citation.form)}</span><span class="sep">·</span>
      <span>${esc(fmtDate(citation.filingDate))}</span><span class="sep">·</span>
      <span>${esc(where)}</span><span class="sep">·</span>
      <a href="${esc(citation.url)}" target="_blank" rel="noopener">source${icon('external', 'icon--sm')}</a>
    </div>
  </div>`;
}

function panel() {
  const { ask } = state;

  if (ask.status === 'idle') {
    return `<div class="ask__idle">
      <p class="ask__hint">Answers come only from the corpus, cite the sentence they used, and refuse when the documents do not cover the question.</p>
      <div class="ask__examples">
        ${EXAMPLE_QUESTIONS.map((q) => `<button class="ask__example" type="button" data-action="ask-example" data-q="${esc(q)}"><span>${esc(q)}</span>${icon('chevron', 'icon--sm')}</button>`).join('')}
      </div>
    </div>`;
  }

  if (ask.status === 'loading') {
    return `<div>
      <p class="ask__q">${esc(ask.question)}</p>
      <div class="skeleton sk-line" style="width:96%;height:13px"></div>
      <div class="skeleton sk-line" style="width:88%;height:13px"></div>
      <div class="skeleton sk-line" style="width:54%;height:13px;margin-bottom:22px"></div>
      <div class="skeleton" style="height:64px;border-radius:5px;margin-bottom:10px"></div>
      <div class="skeleton" style="height:64px;border-radius:5px"></div>
    </div>`;
  }

  if (ask.status === 'error') {
    return `<div>
      <p class="ask__q">${esc(ask.question)}</p>
      ${errorCard(ask.error, { retryAction: 'ask-retry', retryLabel: 'Ask again' })}
    </div>`;
  }

  const data = ask.data || {};

  if (data.refused) {
    const text = data.answer || data.refusalReason || 'The corpus does not support an answer to this question.';
    return `<div>
      <p class="ask__q">${esc(ask.question)}</p>
      <div class="refusal">
        <div class="refusal__head">${icon('alert', 'icon--sm')}Not in the corpus</div>
        <p class="refusal__text">${esc(text)}</p>
        <p class="refusal__note">No citation came back, so nothing is shown. A system that always answers would score zero on refusal.</p>
      </div>
      <div class="ask__foot">
        <span>${esc(fmtMs(ask.ms))} · 0 citations, by design</span>
        <span class="actions"><button class="btn btn--ghost" type="button" data-action="ask-reset">Ask something else</button></span>
      </div>
    </div>`;
  }

  const citations = data.citations || [];
  return `<div>
    <p class="ask__q">${esc(ask.question)}</p>
    <p class="ask__a">${esc(data.answer)}</p>
    ${citations.map(citeHtml).join('')}
    <div class="ask__foot">
      <span>${citations.length} citation${citations.length === 1 ? '' : 's'}, each resolved against the stored sentence${ask.ms ? ` · ${esc(fmtMs(ask.ms))}` : ''}</span>
      <span class="actions">
        <button class="btn btn--ghost" type="button" data-action="ask-save">${icon('pin', 'icon--sm')} Pin</button>
        <button class="btn btn--ghost" type="button" data-action="copy-answer" data-copy="${esc(`${data.answer} ${citations.map((c) => c.url).join(' ')}`)}">Copy</button>
        <button class="btn btn--ghost" type="button" data-action="ask-reset">Ask again</button>
      </span>
    </div>
  </div>`;
}

function history() {
  const { askHistory } = state;
  if (askHistory.length < 2) return '';
  return `<div class="ask__history">
    <div class="label">Earlier</div>
    ${askHistory.map((item, index) => `<button type="button" data-action="history-open" data-index="${index}">${esc(item.question)}</button>`).join('')}
  </div>`;
}

export function renderAsk() {
  const overlay = document.getElementById('ask-overlay');
  if (!overlay) return;
  overlay.hidden = !state.askOpen;
  document.body.style.overflow = state.askOpen ? 'hidden' : '';

  const panelHost = document.getElementById('ask-panel');
  if (panelHost) panelHost.innerHTML = `${panel()}${history()}`;

  const input = document.getElementById('ask-input');
  if (input) {
    const company = state.companies.find((c) => c.ticker === state.ticker);
    input.placeholder = company
      ? `Ask about ${shortName(company.name)}…`
      : 'Ask about the guidance, the call, or a number you saw…';
  }

  const submit = document.getElementById('ask-submit');
  if (submit) {
    const loading = state.ask.status === 'loading';
    submit.innerHTML = loading ? '<span class="btn__spin"></span>Asking…' : 'Ask';
  }
  syncAskBar();
}

export function openAsk() {
  state.askOpen = true;
  renderAsk();
  const input = document.getElementById('ask-input');
  if (input) {
    input.focus();
    input.select();
  }
}

export function closeAsk() {
  state.askOpen = false;
  renderAsk();
}

export function submitAsk() {
  const input = document.getElementById('ask-input');
  if (!input) return;
  const question = input.value.trim();
  if (!question) {
    input.focus();
    return;
  }
  runAsk(question);
  input.value = '';
}

export { resetAsk, saveCurrentAsk, showAskFromHistory };
