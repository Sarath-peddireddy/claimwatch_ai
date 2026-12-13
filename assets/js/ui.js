// Shared markup. No boxes: hairlines, air and colour only.

import { esc, icon, fmtDate, citationText } from './util.js';

export function quoteBlock(citation, side) {
  if (!citation) {
    return `<p class="missing">No matching sentence in the ${side === 'filed' ? 'filed documents' : 'call'}.</p>`;
  }
  const where = citation.page ? `p. ${citation.page}` : `¶ ${Number(citation.paragraphIndex || 0) + 1}`;
  return `<blockquote>${esc(citation.quote)}</blockquote>
    <div class="src">
      <span>${esc(citation.form)}</span><span class="sep">·</span>
      <span>${esc(fmtDate(citation.filingDate))}</span><span class="sep">·</span>
      <span>${esc(where)}</span><span class="sep">·</span>
      <a href="${esc(citation.url)}" target="_blank" rel="noopener">source${icon('external', 'icon--sm')}</a>
      <button type="button" data-action="copy-cite" data-copy="${esc(citationText(citation))}" aria-label="Copy the quote and its source" title="Copy">${icon('copy', 'icon--sm')}</button>
    </div>`;
}

export function documentsLine(sources = []) {
  if (!sources.length) return '';
  const links = sources.map((s) => `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.form)}</a>`);
  return `<div>${esc(sources[0]?.company || '')} · ${links.join(' · ')}</div>`;
}

export function emptyState({ title, text, action = '' }) {
  return `<div class="empty">
    <p class="empty__title">${esc(title)}</p>
    ${text ? `<p class="empty__text">${esc(text)}</p>` : ''}
    ${action ? `<div class="empty__actions">${action}</div>` : ''}
  </div>`;
}

export function errorHeadline(err) {
  if (err?.needsApiKey || err?.status === 503) return 'No API key on the server';
  if (err?.status === 429) return 'Model quota exhausted';
  if (err?.status === 504 || err?.code === 'timeout') return 'The model ran out of time';
  if (err?.code === 'network') return 'Cannot reach the server';
  return 'The comparison failed';
}

// A server error reads as one sentence. The raw payload is folded away, so the
// state stays calm and the detail is still one click from the reader.
export function errorDetail(err) {
  const raw = String(err?.message || 'Unknown error').trim();
  const brace = raw.indexOf('{');
  if (brace < 0) return { raw, line: raw, cause: '' };
  const cause = raw.slice(0, brace).replace(/[:\s]+$/, '');
  let line = raw;
  try {
    const parsed = JSON.parse(raw.slice(brace));
    const inner = parsed?.error?.message || parsed?.message || '';
    if (inner) line = String(inner);
  } catch {
    // The payload was not valid JSON; show it whole rather than guess.
  }
  return { raw, line, cause };
}

export function errorCard(err, { retryAction = 'compare-run', retryLabel = 'Try again', extra = '' } = {}) {
  const status = err?.status ? `HTTP ${err.status}` : err?.code || 'error';
  const hint = err?.payload?.hint || '';
  const { raw, line, cause } = errorDetail(err);
  const folded = raw !== line;
  return `<div class="errorbox" role="alert">
    <div class="errorbox__head">${icon('alert', 'icon--sm')}${esc(errorHeadline(err))}</div>
    <p class="errorbox__msg">${esc(line)}</p>
    ${folded ? `<details class="errorbox__raw">
      <summary>Server response${cause ? ` · ${esc(cause)}` : ''}</summary>
      <pre>${esc(raw)}</pre>
    </details>` : ''}
    <div class="errorbox__foot">
      <span>${esc(status)}</span>
      ${hint ? `<span>${esc(hint)}</span>` : ''}
      <span class="grow"></span>
      ${extra}
      <button class="btn btn--secondary" type="button" data-action="${esc(retryAction)}">${esc(retryLabel)}</button>
    </div>
  </div>`;
}

export function skeletonFinding() {
  return `<div class="finding" aria-hidden="true">
    <div class="skeleton sk-line" style="width:32%;height:11px;margin-bottom:12px"></div>
    <div class="skeleton" style="width:38%;height:26px;border-radius:5px;margin-bottom:22px"></div>
    <div class="pair">
      <div><div class="skeleton sk-line" style="width:100%"></div><div class="skeleton sk-line" style="width:84%"></div><div class="skeleton sk-line" style="width:52%"></div></div>
      <div><div class="skeleton sk-line" style="width:96%"></div><div class="skeleton sk-line" style="width:72%"></div><div class="skeleton sk-line" style="width:40%"></div></div>
    </div>
  </div>`;
}

export function skeletonFindings(count = 3) {
  return `<div class="findings">${Array.from({ length: count }, skeletonFinding).join('')}</div>`;
}

// The ask bar's button is disabled until there is a question to send.
export function syncAskBar() {
  const barInput = document.getElementById('askbar-input');
  const barButton = document.getElementById('askbar-submit');
  if (barInput && barButton) barButton.disabled = !barInput.value.trim();
  const sheetInput = document.getElementById('ask-input');
  const sheetButton = document.getElementById('ask-submit');
  if (sheetInput && sheetButton && !sheetButton.querySelector('.btn__spin')) {
    sheetButton.disabled = !sheetInput.value.trim();
  }
}

export function toast(message, iconName = 'check') {
  const host = document.getElementById('toasts');
  if (!host) return;
  const node = document.createElement('div');
  node.className = 'toast';
  node.innerHTML = `${icon(iconName, 'icon--sm')}<span>${esc(message)}</span>`;
  host.appendChild(node);
  setTimeout(() => {
    node.style.transition = 'opacity 180ms ease';
    node.style.opacity = '0';
    setTimeout(() => node.remove(), 200);
  }, 2000);
}
