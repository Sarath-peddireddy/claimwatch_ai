// Citation objects. Every finding the app returns is built from a sentence id
// that exists in the corpus, so a citation can never point at text that is not
// in the source document.
import { DOC_BY_ID, roleLabel } from './corpus.js';

// Chrome/Firefox text fragments: open the HTML source and highlight the words.
function textFragmentLink(url, sentence) {
  const words = sentence.replace(/["'“”‘’]/g, '').split(/\s+/).filter(Boolean).slice(0, 10);
  if (words.length < 4) return url;
  return `${url}#:~:text=${encodeURIComponent(words.join(' '))}`;
}

export function citationFor(sentence) {
  if (!sentence) return null;
  const doc = DOC_BY_ID.get(sentence.docId);
  if (!doc) return null;
  const isPdf = Boolean(sentence.page);
  const link = isPdf
    ? `${doc.sourceUrl}#page=${sentence.page}`
    : textFragmentLink(doc.sourceUrl, sentence.text);
  return {
    sentenceId: sentence.id,
    docId: doc.id,
    company: doc.company,
    ticker: doc.ticker,
    role: doc.role,
    roleLabel: roleLabel(doc.role),
    form: doc.form,
    title: doc.title,
    filingDate: doc.filingDate,
    // "page or section": PDFs carry a page, HTML filings carry the section
    // heading plus the paragraph number, and the link lands on the sentence.
    locator: isPdf ? `p. ${sentence.page}` : `${sentence.section}`,
    section: sentence.section,
    page: sentence.page,
    paragraphIndex: sentence.paragraphIndex,
    quote: sentence.text,
    documentUrl: doc.sourceUrl,
    url: link,
  };
}

export function citationsFor(sentences) {
  return sentences.filter(Boolean).map(citationFor).filter(Boolean);
}

export function formatCitationLine(c) {
  const where = c.page ? `p. ${c.page}` : `section "${c.section}", para. ${c.paragraphIndex + 1}`;
  return `${c.company} ${c.form}, ${c.filingDate}, ${where}: "${c.quote}" (${c.url})`;
}
