// Corpus access. The corpus is a generated module (corpus/bundle.js) so the
// same import works locally and inside a serverless function bundle.
import bundle from '../../corpus/bundle.js';
import { splitSentences } from './text.js';

export const DOCS = Object.values(bundle);
export const DOC_BY_ID = new Map(DOCS.map((d) => [d.id, d]));

const ROLE_LABEL = {
  press_release: 'Earnings press release',
  filing: 'SEC filing',
  call: 'Earnings call',
};

export const roleLabel = (role) => ROLE_LABEL[role] || role;

export function companies() {
  const byTicker = new Map();
  for (const doc of DOCS) {
    if (!byTicker.has(doc.ticker)) {
      byTicker.set(doc.ticker, { ticker: doc.ticker, name: doc.company, documents: [] });
    }
    byTicker.get(doc.ticker).documents.push({
      id: doc.id,
      role: doc.role,
      roleLabel: roleLabel(doc.role),
      form: doc.form,
      title: doc.title,
      filingDate: doc.filingDate,
      sourceUrl: doc.sourceUrl,
      hasPageNumbers: doc.paragraphs.some((p) => p.page),
    });
  }
  return [...byTicker.values()].sort((a, b) => a.ticker.localeCompare(b.ticker));
}

export function docsFor(ticker) {
  const t = String(ticker || '').toUpperCase();
  return DOCS.filter((d) => d.ticker === t);
}

export function resolveTicker(input) {
  if (!input) return null;
  const raw = String(input).trim().toLowerCase();
  if (!raw) return null;
  for (const doc of DOCS) {
    if (doc.ticker.toLowerCase() === raw) return doc.ticker;
  }
  for (const doc of DOCS) {
    const name = doc.company.toLowerCase();
    if (name === raw || name.startsWith(raw)) return doc.ticker;
    const firstWord = name.replace(/[^a-z0-9 ]/g, '').split(' ')[0];
    if (firstWord.length > 3 && raw === firstWord) return doc.ticker;
    if (raw.length > 3 && name.includes(raw)) return doc.ticker;
  }
  return null;
}

let SENTENCE_CACHE = null;

// Every sentence in the corpus, with a stable id that a model can cite.
export function sentences() {
  if (SENTENCE_CACHE) return SENTENCE_CACHE;
  const out = [];
  for (const doc of DOCS) {
    for (const para of doc.paragraphs) {
      const parts = splitSentences(para.text);
      parts.forEach((text, idx) => {
        if (text.length < 25) return; // too short to carry a claim
        out.push({
          id: `${doc.id}#p${para.i}s${idx}`,
          docId: doc.id,
          ticker: doc.ticker,
          role: doc.role,
          text,
          section: para.section,
          page: para.page ?? null,
          paragraphIndex: para.i,
          sentenceIndex: idx,
        });
      });
    }
  }
  SENTENCE_CACHE = out;
  return out;
}

export function sentenceById(id) {
  return sentences().find((s) => s.id === id) || null;
}

export function corpusStats() {
  const list = sentences();
  return {
    documents: DOCS.length,
    companies: companies().length,
    sentences: list.length,
    characters: DOCS.reduce((n, d) => n + d.paragraphs.reduce((m, p) => m + p.text.length, 0), 0),
  };
}
