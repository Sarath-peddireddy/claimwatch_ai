// Server-side quote verification. The model never gets to assert a quote the
// corpus does not contain: every quote is matched back to a stored sentence.
import { DOC_BY_ID, sentenceById, sentences } from './corpus.js';
import { normalizeForMatch } from './text.js';

export function verifySentenceId(id) {
  const sentence = sentenceById(id);
  if (!sentence) return { ok: false, reason: 'unknown sentence id', sentence: null };
  return { ok: true, reason: null, sentence };
}

// Free-text quotes (used by the ask endpoint's optional `quote` field) are
// checked as a normalised substring of the document they claim to come from.
export function verifyQuote(docId, quote) {
  const doc = DOC_BY_ID.get(docId);
  if (!doc) return { ok: false, reason: 'unknown document' };
  const needle = normalizeForMatch(quote);
  if (needle.length < 15) return { ok: false, reason: 'quote too short to verify' };
  const inDoc = sentences().filter((s) => s.docId === docId);
  const exact = inDoc.find((s) => normalizeForMatch(s.text).includes(needle));
  if (exact) return { ok: true, sentence: exact };
  const body = normalizeForMatch(doc.paragraphs.map((p) => p.text).join(' '));
  if (body.includes(needle)) {
    const near = inDoc.find((s) => {
      const t = normalizeForMatch(s.text);
      return needle.includes(t) || overlap(t, needle) > 0.8;
    });
    return { ok: Boolean(near), reason: near ? null : 'quote spans sentences', sentence: near || null };
  }
  return { ok: false, reason: 'quote not found in cited document' };
}

function overlap(a, b) {
  const A = new Set(a.split(/\s+/));
  const B = new Set(b.split(/\s+/));
  if (!A.size || !B.size) return 0;
  let hit = 0;
  for (const w of A) if (B.has(w)) hit += 1;
  return hit / Math.max(A.size, B.size);
}
