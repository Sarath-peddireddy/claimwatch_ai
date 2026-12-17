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

// Direction is the API's vocabulary; this is the only place it becomes words
// and colour. The word always travels with the colour, so colour is never the
// only carrier of meaning.
const DIRECTIONS = {
  reaffirmed: { label: 'reaffirmed', tone: 'slate' },
  raised: { label: 'raised', tone: 'green' },
  lowered: { label: 'lowered', tone: 'red' },
  narrowed: { label: 'narrowed', tone: 'amber' },
  widened: { label: 'widened', tone: 'amber' },
  introduced: { label: 'introduced', tone: 'violet' },
  dropped: { label: 'dropped', tone: 'red' },
  only_in_call: { label: 'on the call only', tone: 'violet' },
  only_in_filing: { label: 'in the filing only', tone: 'violet' },
  unclear: { label: 'unclear', tone: 'slate' },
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
  return `<span class="mv ${mvClass(key)}">${esc(DIRECTIONS[key].label)}</span>`;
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

export const EXAMPLE_QUESTIONS = [
  'What revenue range did the company guide to for next quarter?',
  'Did management change the gross margin outlook?',
  'What did they say about operating expenses?',
];
