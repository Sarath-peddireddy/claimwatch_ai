// Sentence splitting, tokenisation and text normalisation.
// No dependencies: this runs the same in Node and in a serverless function.

const ABBREVIATIONS = new Set([
  'inc', 'corp', 'co', 'ltd', 'llc', 'plc', 'lp', 'mr', 'mrs', 'ms', 'dr', 'jr', 'sr',
  'no', 'nos', 'vs', 'approx', 'est', 'fig', 'u.s', 'u.k', 'e.g', 'i.e', 'etc', 'ca',
  'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec',
  'st', 'mt', 'dept', 'univ', 'assn', 'bros', 'al',
]);

export const STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'is', 'are', 'was', 'were',
  'be', 'been', 'by', 'as', 'at', 'from', 'that', 'this', 'it', 'its', 'with', 'we', 'our',
  'us', 'you', 'your', 'they', 'their', 'he', 'she', 'his', 'her', 'but', 'not', 'no',
  'will', 'would', 'can', 'could', 'should', 'may', 'might', 'do', 'does', 'did', 'has',
  'have', 'had', 'than', 'then', 'so', 'if', 'into', 'over', 'about', 'which', 'who',
  'what', 'when', 'where', 'how', 'there', 'these', 'those', 'also', 'just', 'up', 'out',
  'more', 'most', 'some', 'any', 'all', 'each', 'other', 'such', 'very', 'per', 'vs',
]);

export function normalizeSpace(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim();
}

// Used for quote verification: case, whitespace, quote style and dashes are
// cosmetic; the words themselves are not.
export function normalizeForMatch(text) {
  return normalizeSpace(
    String(text ?? '')
      .toLowerCase()
      .replace(/[\u2018\u2019\u02bc]/g, "'")
      .replace(/[\u201c\u201d]/g, '"')
      .replace(/[\u2013\u2014\u2212]/g, '-')
      .replace(/\u00a0/g, ' '),
  );
}

export function tokenize(text) {
  return normalizeForMatch(text)
    .replace(/[^a-z0-9$.%\s-]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

export function splitSentences(text) {
  const clean = normalizeSpace(text);
  if (!clean) return [];
  const raw = clean.split(/(?<=[.!?])\s+(?=[A-Z0-9(“"'$])/);
  const out = [];
  let buffer = '';
  for (const piece of raw) {
    const candidate = buffer ? `${buffer} ${piece}` : piece;
    const lastWord = (candidate.match(/([A-Za-z.]+)\.$/)?.[1] || '').toLowerCase();
    const endsAbbrev = lastWord && ABBREVIATIONS.has(lastWord);
    const tooShort = candidate.length < 12;
    if (endsAbbrev || tooShort) {
      buffer = candidate;
      continue;
    }
    out.push(candidate.trim());
    buffer = '';
  }
  if (buffer.trim()) out.push(buffer.trim());
  // Trim to a usable citation unit: long sentences get cut at a clause boundary.
  return out.map((s) => (s.length > 600 ? `${s.slice(0, 597).trimEnd()}...` : s));
}

// Percentages and dollar figures are what guidance questions turn on, so they
// are kept as tokens rather than stripped as punctuation.
export function numbersIn(text) {
  const out = [];
  const re = /(\$?\d[\d,]*(?:\.\d+)?\s?(?:billion|million|trillion|bn|mn|bps|basis points|percent|%)?)/gi;
  let m;
  while ((m = re.exec(String(text ?? '')))) {
    const v = m[1].replace(/,/g, '').trim().toLowerCase();
    if (/\d/.test(v)) out.push(v);
  }
  return out;
}

export function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
