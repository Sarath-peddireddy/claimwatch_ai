// Lexical retrieval (BM25) over corpus sentences. No vector store, no API.
import { sentences } from './corpus.js';
import { normalizeForMatch, tokenize } from './text.js';

const K1 = 1.2;
const B = 0.75;

let INDEX = null;

function buildIndex() {
  const list = sentences();
  const df = new Map();
  let totalLen = 0;
  const prepared = list.map((s) => {
    const tokens = tokenize(`${s.text} ${s.section || ''}`);
    const tf = new Map();
    for (const t of tokens) tf.set(t, (tf.get(t) || 0) + 1);
    for (const t of tf.keys()) df.set(t, (df.get(t) || 0) + 1);
    totalLen += tokens.length;
    return { sentence: s, tf, len: tokens.length, norm: normalizeForMatch(s.text) };
  });
  const idf = new Map();
  const N = prepared.length;
  for (const [t, n] of df) idf.set(t, Math.log(1 + (N - n + 0.5) / (n + 0.5)));
  return { prepared, idf, avgLen: totalLen / Math.max(1, N) };
}

export function getIndex() {
  if (!INDEX) INDEX = buildIndex();
  return INDEX;
}

// Sections that carry forward guidance. Used only as a small ranking nudge.
const SECTION_BONUS = /(outlook|guidance|forward[- ]looking|results of operations|md&a|prepared remarks|earnings call|press release|news release)/i;

export function search(query, { ticker = null, roles = null, k = 20 } = {}) {
  const { prepared, idf, avgLen } = getIndex();
  const qTokens = [...new Set(tokenize(query))];
  if (!qTokens.length) return [];
  const phrase = normalizeForMatch(query).replace(/[^a-z0-9$%. ]/g, ' ').replace(/\s+/g, ' ').trim();
  const scored = [];
  for (const item of prepared) {
    const s = item.sentence;
    if (ticker && s.ticker !== ticker) continue;
    if (roles && !roles.includes(s.role)) continue;
    let score = 0;
    for (const t of qTokens) {
      const f = item.tf.get(t);
      if (!f) continue;
      const idfT = idf.get(t) || 0;
      score += idfT * ((f * (K1 + 1)) / (f + K1 * (1 - B + (B * item.len) / avgLen)));
    }
    if (!score) continue;
    if (phrase.length > 12 && item.norm.includes(phrase)) score *= 1.6;
    if (SECTION_BONUS.test(s.section || '')) score *= 1.05;
    scored.push({ score, sentence: s });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, k).map((r) => ({ ...r.sentence, score: Number(r.score.toFixed(3)) }));
}

// Candidate sentences for the guidance workflow: everything that looks like it
// is talking about the future, ranked by how much it looks that way.
const FORWARD_MARKER = /\b(expect|expects|anticipate|anticipates|forecast|forecasts|project|projects|outlook|guidance|target|targets|will)\b/i;
const FIRST_PERSON_FORWARD = /\b(we|the company|company|management)\b[^.]{0,80}\b(expect|anticipate|forecast|project|target|intend|plan)\b/i;
const SHIFT_MARKER = /\b(now expect|prior range|prior forecast|prior guidance|previous guidance|remain(s|ed)? unchanged|narrow(ed|ing)?|raise(d|s)?|lower(ed|s)?|reaffirm(s|ed)?|down from)\b/i;
const NUMBERISH = /(\$\s?\d|\d+(\.\d+)?\s?(billion|million|percent|%|basis points|bps)|\d+(\.\d+)?\s*(to|-)\s*\$?\d)/i;
const PAST_TENSE_NOISE = /(as expected|than expected|better-than-expected|ahead of expectations|expected at this stage)/i;

export function guidanceScore(sentence) {
  const text = sentence.text;
  let score = 0;
  if (FIRST_PERSON_FORWARD.test(text)) score += 3;
  if (FORWARD_MARKER.test(text)) score += 2;
  if (SHIFT_MARKER.test(text)) score += 3;
  if (NUMBERISH.test(text)) score += 2;
  if (/(next quarter|full[- ]year|fiscal 20|20\d\d|second half|going forward|fourth quarter|first quarter|second quarter|third quarter)/i.test(text)) score += 1;
  if (PAST_TENSE_NOISE.test(text) && !FIRST_PERSON_FORWARD.test(text)) score -= 4;
  if (/(was|were|increased|decreased|declined|grew|totaled)\b/i.test(text) && !FORWARD_MARKER.test(text)) score -= 2;
  if (SECTION_BONUS.test(sentence.section || '')) score += 1;
  // Guidance is usually stated on the call and in the earnings release; the
  // periodic filing carries it less often, so those two sides rank first.
  if (sentence.role === 'call' || sentence.role === 'press_release') score += 1;
  if (text.length < 60) score -= 2;
  return score;
}

export function guidanceCandidates(ticker, roles, limit) {
  const list = sentences().filter((s) => s.ticker === ticker && roles.includes(s.role));
  return list
    .map((s) => ({ sentence: s, score: guidanceScore(s) }))
    .filter((r) => r.score >= 5)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((r) => r.sentence);
}
