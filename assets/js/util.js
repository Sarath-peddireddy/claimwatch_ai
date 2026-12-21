// Small helpers. Everything that comes from the API is escaped here.

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export const esc = (value) => String(value == null ? '' : value).replace(/[&<>"']/g, (c) => ESCAPES[c]);

export function icon(name, cls = '') {
  return `<svg class="icon ${cls}" aria-hidden="true" focusable="false"><use href="#i-${name}"/></svg>`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function fmtDate(iso) {
  if (!iso) return '';
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return String(iso);
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1] || ''} ${m[1]}`;
}

export function fmtInt(n) {
  const num = Number(n);
  return Number.isFinite(num) ? num.toLocaleString('en-US') : '';
}

// An absolute local date and time. Recorded results are labelled with this, never
// with a relative phrase, so nothing reads as if it were captured just now.
export function fmtDateTime(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return new Intl.DateTimeFormat(undefined, {
      day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 16).replace('T', ' ');
  }
}

export function fmtMs(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  return ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`;
}

export const RECORDING_TTL_MS = 3 * 24 * 60 * 60 * 1000;

export function recordingFreshness(capturedAt, now = Date.now()) {
  const timestamp = Date.parse(capturedAt || '');
  if (!Number.isFinite(timestamp) || timestamp > now + 5 * 60 * 1000) {
    return { stale: true, msUntilStale: 0, timestamp: null };
  }
  const ageMs = Math.max(0, now - timestamp);
  return {
    stale: ageMs >= RECORDING_TTL_MS,
    msUntilStale: Math.max(0, RECORDING_TTL_MS - ageMs),
    timestamp,
  };
}

// Direction is the API's vocabulary; this is the only place it becomes words,
// a glyph and colour. The word always travels with the colour, and the glyph
// is a second cue for readers who cannot separate the hues.
const DIRECTIONS = {
  reaffirmed: { label: 'reaffirmed', glyph: '=' },
  raised: { label: 'raised', glyph: '\u2191' },
  lowered: { label: 'lowered', glyph: '\u2193' },
  narrowed: { label: 'narrowed', glyph: '\u203a\u2039' },
  widened: { label: 'widened', glyph: '\u2039\u203a' },
  introduced: { label: 'introduced', glyph: '+' },
  dropped: { label: 'dropped', glyph: '\u2212' },
  only_in_call: { label: 'call only', glyph: '\u00b7' },
  only_in_filing: { label: 'filed only', glyph: '\u00b7' },
  unclear: { label: 'unclear', glyph: '?' },
};

export const DIRECTION_ORDER = [
  'raised', 'lowered', 'reaffirmed', 'narrowed', 'widened',
  'introduced', 'dropped', 'only_in_call', 'only_in_filing', 'unclear',
];

export const directionLabel = (direction) => (DIRECTIONS[direction] || DIRECTIONS.unclear).label;

export const mvClass = (direction) => `mv--${DIRECTIONS[direction] ? direction : 'unclear'}`;

export const toneClass = (direction) => `n--${DIRECTIONS[direction] ? direction : 'unclear'}`;

export function movement(direction) {
  const key = DIRECTIONS[direction] ? direction : 'unclear';
  return `<span class="mv ${mvClass(key)}"><span class="mv__g" aria-hidden="true">${esc(DIRECTIONS[key].glyph)}</span>${esc(DIRECTIONS[key].label)}</span>`;
}

// Which side of the comparison a movement has a resolved sentence for.
export function sidesOf(item) {
  const filed = Boolean(item?.filing);
  const call = Boolean(item?.call);
  if (filed && call) return 'both';
  if (filed) return 'filed';
  if (call) return 'call';
  return 'none';
}

export function sidesChip(item) {
  const side = sidesOf(item);
  const on = (name) => (side === 'both' || side === name ? ' class="on"' : '');
  const label = { both: 'filed and call', filed: 'filed only', call: 'call only', none: 'no evidence' }[side];
  return `<span class="sides" title="Evidence: ${label}"><span class="sr-only">${label}</span><i${on('filed')} aria-hidden="true">filed</i><i${on('call')} aria-hidden="true">call</i></span>`;
}

// Figures in a quoted sentence: money, percentages, ranges, counts. Years and
// the digit in "Q4" are left alone so the highlight stays on the guidance.
const NUMBER = /(?<![A-Za-z0-9])(?:[$\u20ac\u00a3]\s?)?\d(?:[\d,]*\d)?(?:\.\d+)?(?:\s?%|\s?(?:percent|percentage points?|basis points|bps|billion|million|thousand|B|M)\b)?/g;

export function highlightNumbers(text) {
  const raw = String(text == null ? '' : text);
  let out = '';
  let last = 0;
  for (const match of raw.matchAll(NUMBER)) {
    const token = match[0];
    const plainYear = /^(19|20)\d\d$/.test(token);
    const tiny = /^\d$/.test(token) && !/[%$]/.test(token);
    out += esc(raw.slice(last, match.index));
    out += plainYear || tiny ? esc(token) : `<mark class="n">${esc(token)}</mark>`;
    last = match.index + token.length;
  }
  return out + esc(raw.slice(last));
}

// A verbatim window of a quote that starts a few words before its first figure,
// so a two-line table cell shows the number rather than the preamble. The cut
// is marked with an ellipsis; the full sentence is in the evidence panel.
export function excerptAround(text, lead = 30) {
  const raw = String(text == null ? '' : text);
  for (const match of raw.matchAll(NUMBER)) {
    const token = match[0];
    if (/^(19|20)\d\d$/.test(token) || (/^\d$/.test(token) && !/[%$]/.test(token))) continue;
    if (match.index <= lead + 12) return raw;
    const from = raw.lastIndexOf(' ', match.index - lead);
    return `…${raw.slice(from < 0 ? match.index - lead : from + 1)}`;
  }
  return raw;
}

// The guidance figure in a sentence: from its first figure to its last, when
// they sit close together ("$26.35 to $26.55 billion, or growth of 21% to 22%"),
// otherwise the first figure alone.
export function figureSpan(text) {
  const raw = String(text == null ? '' : text);
  const hits = [];
  for (const match of raw.matchAll(NUMBER)) {
    const token = match[0];
    if (/^(19|20)\d\d$/.test(token) || (/^\d$/.test(token) && !/[%$]/.test(token))) continue;
    hits.push({ start: match.index, end: match.index + token.length });
  }
  if (!hits.length) return null;
  let end = hits[0].end;
  for (const hit of hits.slice(1)) {
    if (hit.end - hits[0].start > 80) break;
    end = hit.end;
  }
  return { start: hits[0].start, end, text: raw.slice(hits[0].start, end) };
}

// A link into the original report that lands on the cited figure.
// HTML filings: a text fragment that highlights the figure, anchored by the
// words around it, followed by the server's own sentence-start fragment as a
// fallback (browsers highlight every directive that matches). PDF transcripts:
// the page, plus a search term that PDF viewers which support it will find.
const fragmentPart = (value) => encodeURIComponent(value).replace(/-/g, '%2D');
const QUOTES = /["'\u201c\u201d\u2018\u2019]/;

export function reportLink(citation) {
  if (!citation?.url) return '';
  const url = String(citation.url);
  const base = citation.documentUrl || url.split('#')[0];
  const quote = String(citation.quote || '');
  const span = figureSpan(quote);

  if (citation.page) {
    return span ? `${base}#page=${citation.page}&search=${encodeURIComponent(span.text)}` : `${base}#page=${citation.page}`;
  }

  const fallback = url.includes('#:~:') ? url.slice(url.indexOf('#:~:') + 4) : '';
  if (!span || QUOTES.test(span.text)) return url;

  const before = quote.slice(0, span.start).trim().split(/\s+/).filter(Boolean);
  const after = quote.slice(span.end).trim().split(/\s+/).filter(Boolean);
  const prefixWords = [];
  for (let i = before.length - 1; i >= 0 && prefixWords.length < 3; i -= 1) {
    if (QUOTES.test(before[i])) break;
    prefixWords.unshift(before[i]);
  }
  const suffixWords = [];
  for (const word of after) {
    if (QUOTES.test(word) || suffixWords.length >= 2) break;
    suffixWords.push(word);
  }
  const prefix = prefixWords.join(' ');
  let suffix = suffixWords.join(' ');
  if (!/[A-Za-z0-9]/.test(suffix)) suffix = '';
  // Punctuation glued to the figure's end belongs in the suffix, not the match.
  const directive = `text=${prefix ? `${fragmentPart(prefix)}-,` : ''}${fragmentPart(span.text)}${suffix ? `,-${fragmentPart(suffix)}` : ''}`;
  return `${base}#:~:${directive}${fallback ? `&${fallback}` : ''}`;
}

// Where a citation sits: a page for PDF transcripts, otherwise the section and
// the paragraph, because HTML filings have no page numbers.
export function locatorText(c) {
  if (!c) return '';
  if (c.page) return `p. ${c.page}`;
  return `${c.section || 'document'}, para. ${Number(c.paragraphIndex || 0) + 1}`;
}

export function docKind(doc) {
  if (!doc) return '';
  if (doc.role === 'call') return 'Call transcript';
  if (doc.role === 'press_release') return 'Press release';
  return doc.form || doc.roleLabel || 'Filing';
}

export const sideOfCitation = (c) => (c?.role === 'call' ? 'call' : 'filed');

// Coverage groups. Industry is a display label for the five issuers in this
// corpus; the API does not carry it.
export const INDUSTRY = {
  AMD: 'Semiconductors',
  TXN: 'Semiconductors',
  MSFT: 'Software',
  AVD: 'Agricultural chemicals',
  PUMP: 'Oilfield services',
};
export const INDUSTRY_ORDER = ['Semiconductors', 'Software', 'Agricultural chemicals', 'Oilfield services', 'Other'];

// Wilson score interval, the same formula as eval/lib/metrics.js. Used only to
// put an interval on a count read from a results file, never to make a count.
export function wilson(k, n, z = 1.96) {
  if (!n) return { k: 0, n: 0, pct: null, low: null, high: null };
  const p = k / n;
  const denom = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
  return {
    k,
    n,
    pct: Number((p * 100).toFixed(1)),
    low: Number((Math.max(0, centre - half) * 100).toFixed(1)),
    high: Number((Math.min(1, centre + half) * 100).toFixed(1)),
  };
}

export function shortName(name) {
  return String(name || '')
    .replace(/,\s*Inc\.?$/i, '')
    .replace(/\s+Incorporated$/i, '')
    .replace(/\s+Corporation$/i, '')
    .replace(/\s+Holding Corp\.?$/i, '')
    .replace(/\s+Corp\.?$/i, '')
    .replace(/\s+Company$/i, '')
    .replace(/,\s*$/, '')
    .trim();
}

export async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through */
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

export function timeAgo(ts) {
  if (!ts) return '';
  const secs = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (secs < 45) return 'just now';
  if (secs < 3600) return `${Math.round(secs / 60)} min ago`;
  if (secs < 86400) return `${Math.round(secs / 3600)} h ago`;
  return `${Math.round(secs / 86400)} d ago`;
}

export function citationText(c) {
  if (!c) return '';
  const where = c.page ? `p. ${c.page}` : `${c.section || 'document'}, para. ${(c.paragraphIndex || 0) + 1}`;
  return `"${c.quote}" — ${c.company}, ${c.form}, filed ${fmtDate(c.filingDate)}, ${where}. ${c.url}`;
}

// One sentence for the lede. The full summary is several sentences of model
// prose; the first one carries the finding, the rest repeat the rows below.
export function firstSentence(text) {
  const clean = String(text || '').trim();
  if (!clean) return '';
  const match = clean.match(/^.*?[.!?](\s|$)/);
  return (match ? match[0] : clean).trim();
}

// How a typed question is matched to a recorded one: case, punctuation and
// spacing are ignored; the words must be the same. scripts/record-asks.mjs
// uses the same function.
export const normalizeQuestion = (q) => String(q || '')
  .toLowerCase()
  .replace(/[\u2019']/g, "'")
  .replace(/[^a-z0-9$%.' ]+/g, ' ')
  .replace(/\s+/g, ' ')
  .replace(/[ .]+$/, '')
  .trim();

export const EXAMPLE_QUESTIONS = [
  'What revenue range did the company guide to for next quarter?',
  'Did management change the gross margin outlook?',
  'What did they say about operating expenses?',
];
