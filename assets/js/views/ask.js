// The ask box, pinned at the bottom of the centre panel. An answer says plainly
// whether it was answered or refused; its citations are chips that open the
// cited sentence in the evidence panel.

import { state, runAsk, saveCurrentAsk, showAskFromHistory, resetAsk } from '../store.js';
import { esc, icon, fmtMs, fmtDate, fmtDateTime, shortName, locatorText, sideOfCitation } from '../util.js';
import { errorHeadline, errorDetail, syncAskBar } from '../ui.js';

function chip(citation, index) {
  const side = sideOfCitation(citation);
  const selected = state.selection?.kind === 'cite' && state.selection.index === index;
  const form = side === 'call' ? 'call' : String(citation.form || '').replace(/\s*\(.*\)$/, '');
  return `<button class="cite-chip${selected ? ' is-selected' : ''}" type="button" data-action="evidence-open" data-kind="cite" data-index="${index}" aria-pressed="${selected}" title="${esc(citation.sentenceId || '')}" aria-label="${esc(`Citation ${index + 1}, ${side}, ${citation.form}, ${locatorText(citation)}. Show the sentence`)}">
    <span class="cite-chip__side">${esc(side)}</span>${esc(form)} · ${esc(locatorText(citation).replace(/^Earnings (press release|call), /, ''))}
  </button>`;
}

// Where the answer came from: a recording (with its capture date) or a live call.
function origin(ask) {
  if (ask.source === 'recorded') {
    return `<span title="${esc(fmtDateTime(ask.capturedAt))}">recorded ${esc(fmtDate(ask.capturedAt))} · not a live call</span>`;
  }
  return ask.ms ? `live · ${esc(fmtMs(ask.ms))}` : 'live';
}

const clearBtn = '<button class="iconbtn" type="button" data-action="ask-reset" aria-label="Clear the answer" title="Clear">' + icon('x', 'icon--sm') + '</button>';

function panel() {
  const { ask } = state;
  if (ask.status === 'idle') return '';

  if (ask.status === 'loading') {
    return `<div class="answer__head"><span class="verdict verdict--pending"><span class="btn__spin" aria-hidden="true"></span>asking</span><span class="answer__q">${esc(ask.question)}</span></div>
      <div class="skeleton sk-line" style="width:92%"></div><div class="skeleton sk-line" style="width:64%"></div>`;
  }

  if (ask.status === 'error') {
    const { line } = errorDetail(ask.error);
    return `<div class="answer__head"><span class="verdict verdict--error">error</span><span class="answer__q">${esc(ask.question)}</span>
        <button class="btn btn--ghost" type="button" data-action="ask-retry">Ask again</button>${clearBtn}</div>
      <p class="answer__text"><b>${esc(errorHeadline(ask.error))}.</b> ${esc(line)}</p>`;
  }

  const data = ask.data || {};
  if (data.refused) {
    const text = data.answer || data.refusalReason || 'The corpus does not support an answer to this question.';
    return `<div class="answer__head"><span class="verdict verdict--refused">refused</span><span class="answer__q">${esc(ask.question)}</span>
        <span class="answer__meta">${origin(ask)} · 0 citations</span>${clearBtn}</div>
      <p class="answer__text">${esc(text)}</p>`;
  }

  const citations = data.citations || [];
  return `<div class="answer__head"><span class="verdict verdict--answered">answered</span><span class="answer__q">${esc(ask.question)}</span>
      <span class="answer__meta">${origin(ask)} · ${citations.length} citation${citations.length === 1 ? '' : 's'}</span>
      <button class="iconbtn" type="button" data-action="copy-answer" data-copy="${esc(`${data.answer} ${citations.map((c) => c.url).join(' ')}`)}" aria-label="Copy the answer and its sources" title="Copy">${icon('copy', 'icon--sm')}</button>${clearBtn}</div>
    <p class="answer__text">${esc(data.answer)}</p>
    ${citations.length ? `<div class="chips" aria-label="Citations">${citations.map(chip).join('')}</div>` : ''}`;
}

export function renderAsk() {
  const dock = document.getElementById('ask-dock');
  if (!dock) return;
  dock.hidden = state.route.name === 'evals';

  const panelHost = document.getElementById('ask-panel');
  if (panelHost) panelHost.innerHTML = panel();


  const input = document.getElementById('ask-input');
  if (input) {
    const company = state.companies.find((c) => c.ticker === state.ticker);
    input.placeholder = company && state.route.name !== 'welcome'
      ? `Ask about ${shortName(company.name)}`
      : 'Ask the documents';
  }

  // Recorded questions for this company, offered as native suggestions.
  const list = document.getElementById('ask-suggestions');
  if (list) {
    const ticker = state.route.name === 'compare' || state.route.name === 'documents' ? state.ticker : null;
    const questions = [...new Set(state.recordedAsks.filter((e) => !ticker || e.ticker === ticker).map((e) => e.question))];
    const html = questions.map((q) => `<option value="${esc(q)}"></option>`).join('');
    if (list.innerHTML !== html) list.innerHTML = html;
  }

  const submit = document.getElementById('ask-submit');
  if (submit) {
    const loading = state.ask.status === 'loading';
    submit.innerHTML = loading ? '<span class="btn__spin" aria-hidden="true"></span>Asking…' : 'Ask';
  }
  syncAskBar();
}

// Opening "ask" now means focusing the pinned box.
export function openAsk() {
  const input = document.getElementById('ask-input');
  if (input) {
    input.focus();
    input.select();
  }
}

export function closeAsk() {
  document.getElementById('ask-input')?.blur();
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
  syncAskBar();
}

export { resetAsk, saveCurrentAsk, showAskFromHistory };
