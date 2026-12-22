#!/usr/bin/env node
// Builds the offline corpus from free, public sources:
//   - SEC EDGAR submissions + filing documents (press release exhibit, 10-Q)
//   - company investor-relations pages (earnings call transcripts)
//   - company-filed 8-K exhibits (prepared remarks / call script)
// Writes corpus/docs/*.json, corpus/manifest.json and corpus/bundle.js.
//
// Run: npm run build:corpus      (needs network; pdftotext for PDF transcripts)
//      node scripts/build-corpus.mjs --only msft-call
//                                 rebuild one call transcript and leave the other
//                                 documents untouched: the 8-K metadata comes from
//                                 the stored press release, so nothing is re-fetched
//                                 from SEC, and only that entry changes in
//                                 manifest.json and bundle.js.

import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const DOCS = path.join(ROOT, 'corpus', 'docs');
const SEC_UA = process.env.SEC_USER_AGENT || 'guidance-drift-prototype research@example.com';
const WEB_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

const COMPANIES = [
  {
    ticker: 'AMD', cik: 2488, name: 'Advanced Micro Devices, Inc.',
    call: { kind: 'ir-pdf', url: 'https://d1io3yog0oux5.cloudfront.net/_a1f509c1e220d5c28f1d2dcf24bab29b/amd/db/841/9247/webcast_transcript/AMD_Q3_2026_Earnings_Call.pdf',
      label: 'AMD Q3 2026 earnings call transcript (ir.amd.com)' },
  },
  {
    ticker: 'MSFT', cik: 789019, name: 'Microsoft Corporation',
    // FY27 Q1 (quarter ended September 30, 2026): the quarter of the 10-Q and the
    // press release. This URL pointed at FY26 Q1 until 2026-12-22, which the
    // same-quarter check (scripts/check-periods.mjs) now catches.
    call: { kind: 'ir-html', url: 'https://www.microsoft.com/en-us/investor/events/fy-2027/earnings-fy-2027-q1',
      label: 'Microsoft FY27 Q1 earnings call transcript (microsoft.com/investor)',
      startRe: /good afternoon and thank you for joining us today/i,
      endRe: /^(this concludes|thank you for joining|all rights reserved)/i },
  },
  {
    ticker: 'TXN', cik: 97476, name: 'Texas Instruments Incorporated',
    call: { kind: 'ir-pdf', url: 'https://investor.ti.com/static-files/b012c095-ee25-4280-970f-728ceed4af7b',
      label: 'Texas Instruments Q3 2026 earnings call transcript (investor.ti.com)' },
  },
  {
    ticker: 'AVD', cik: 5981, name: 'American Vanguard Corporation',
    call: { kind: 'sec-exhibit', name: 'd166645dex992.htm', label: 'American Vanguard earnings call prepared remarks (8-K Exhibit 99.2)' },
  },
  {
    ticker: 'PUMP', cik: 1680247, name: 'ProPetro Holding Corp.',
    call: { kind: 'sec-exhibit', name: 'exhibit993-3q26earningsc.htm', label: 'ProPetro Q3 2026 earnings call script (8-K Exhibit 99.3)' },
  },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url, ua = SEC_UA, tries = 3) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': ua, Accept: '*/*' } });
      if (res.status === 429 || res.status >= 500) { await sleep(700 * (i + 1)); lastErr = new Error(String(res.status)); continue; }
      if (!res.ok) throw new Error(`${res.status} ${url}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (e) { lastErr = e; await sleep(700 * (i + 1)); }
  }
  throw lastErr;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '\u2019', lsquo: '\u2018', ldquo: '\u201c', rdquo: '\u201d', mdash: '\u2014', ndash: '\u2013', hellip: '\u2026', reg: '\u00ae', trade: '\u2122', copy: '\u00a9', deg: '\u00b0', eacute: '\u00e9' };

function unescapeHtml(s) {
  return s.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (m, g) => {
    if (g[0] === '#') {
      const code = g[1] === 'x' || g[1] === 'X' ? parseInt(g.slice(2), 16) : parseInt(g.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[g.toLowerCase()] ?? m;
  });
}

export function htmlToBlocks(html) {
  let s = html.replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|head)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/?(p|div|tr|table|h[1-6]|li|ul|ol|br|hr|section|article|header|footer|center)\b[^>]*>/gi, '\n')
    .replace(/<\/t[dh]>/gi, ' | ')
    .replace(/<[^>]+>/g, '');
  s = unescapeHtml(s).replace(/\u00a0/g, ' ').replace(/\r/g, '');
  const out = [];
  for (const raw of s.split('\n')) {
    const b = raw.replace(/[ \t]+/g, ' ').trim().replace(/(\s*\|\s*)+$/g, '').trim();
    if (!b || b.length < 3) continue;
    const letters = (b.match(/[A-Za-z]/g) || []).length;
    if (letters < 3 && !/^(item|part)\b/i.test(b)) continue;
    if (out[out.length - 1] !== b) out.push(b);
  }
  // Long blocks (single-cell tables, run-on filings) are split at sentence
  // boundaries so each stored paragraph is a usable citation unit.
  const split = [];
  for (const b of out) {
    if (b.length <= 900) { split.push(b); continue; }
    let chunk = '';
    for (const sentence of b.split(/(?<=[.!?])\s+/)) {
      if (chunk && (chunk.length + sentence.length) > 600) { split.push(chunk.trim()); chunk = ''; }
      chunk += sentence + ' ';
    }
    if (chunk.trim()) split.push(chunk.trim());
  }
  return split;
}

// PDF -> blocks with page numbers. Uses poppler's pdftotext (build time only).
export function pdfToBlocks(file) {
  const text = execFileSync('pdftotext', ['-layout', file, '-'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const pages = text.split('\f');
  const blocks = [];
  pages.forEach((pageText, idx) => {
    const lines = pageText.split('\n').map((l) => l.replace(/[ \t]+/g, ' ').trim());
    let buf = [];
    const flush = () => {
      if (buf.length) {
        const joined = buf.join(' ').trim();
        if (joined.length >= 3) blocks.push({ text: joined, page: idx + 1 });
      }
      buf = [];
    };
    for (const line of lines) {
      if (!line) { flush(); continue; }
      buf.push(line);
      // treat a short line as a paragraph boundary (headings, speaker labels)
      if (line.length < 45) flush();
      if (buf.join(' ').length > 900) flush();
    }
    flush();
  });
  return blocks;
}

const SECTION_PATTERNS = [
  /^item\s+\d+[\.\d]*\s*[.:\-–]?\s+\S/i,
  /^part\s+[ivx]+\b/i,
  /^(forward[- ]looking statements?|special note regarding|cautionary statement)/i,
  /^(outlook|guidance|business outlook|financial outlook)\b/i,
  /^(management'?s discussion and analysis|md&a|liquidity and capital resources|results of operations)\b/i,
  /^(prepared remarks|operator|question[- ]and[- ]answer|closing remarks)\b/i,
  /^[A-Z][A-Z0-9 ,'&\/\-\.\(\)]{6,90}$/,
];

const looksLikeHeading = (t) => {
  const s = t.trim();
  if (s.length > 120) return false;
  if (/[.;]$/.test(s) && !/^(item|part)\b/i.test(s)) return false;
  return SECTION_PATTERNS.some((re) => re.test(s));
};

// Line-wrapped PDF text and run-on filing HTML both produce fragments that end
// mid-clause. A citation should quote a whole sentence, so fragments are joined
// back onto the block they belong to.
function mergeDangling(blocks) {
  const out = [];
  for (const block of blocks) {
    const text = (typeof block === 'string' ? block : block.text).trim();
    const prev = out[out.length - 1];
    if (prev) {
      const prevText = (typeof prev === 'string' ? prev : prev.text).trim();
      const prevOpen = !/[.!?:"')]$/.test(prevText);
      const prevComma = /[,;\u2013\u2014-]$/.test(prevText);
      const startsLower = /^[a-z(]/.test(text);
      const mergeable = (prevOpen || prevComma || startsLower) && prevText.length < 800 && !looksLikeHeading(text);
      if (mergeable) {
        const joined = `${prevText} ${text}`.replace(/\s+/g, ' ').trim();
        out[out.length - 1] = typeof prev === 'string' ? joined : { ...prev, text: joined };
        continue;
      }
    }
    out.push(block);
  }
  return out;
}

function assembleDoc(meta, blocks) {
  const paragraphs = [];
  const sections = [];
  let heading = meta.defaultSection || meta.title;
  for (const b of mergeDangling(blocks)) {
    const text = typeof b === 'string' ? b : b.text;
    if (looksLikeHeading(text)) {
      heading = text.replace(/\s+/g, ' ').trim();
      sections.push({ heading, paragraphIndex: paragraphs.length });
      continue;
    }
    paragraphs.push({ i: paragraphs.length, text, section: heading, ...(b.page ? { page: b.page } : {}) });
  }
  if (!sections.length) sections.push({ heading, paragraphIndex: 0 });
  return { ...meta, sections, paragraphs };
}

const accPath = (acc) => acc.replace(/-/g, '');

async function submissions(cik) {
  const json = JSON.parse((await get(`https://data.sec.gov/submissions/CIK${String(cik).padStart(10, '0')}.json`)).toString('utf8'));
  const r = json.filings.recent;
  return r.form.map((form, i) => ({
    form, accession: r.accessionNumber[i], primaryDocument: r.primaryDocument[i],
    filingDate: r.filingDate[i], reportDate: r.reportDate[i], items: r.items ? r.items[i] : '',
  }));
}

async function filingIndex(cik, acc) {
  const json = JSON.parse((await get(`https://www.sec.gov/Archives/edgar/data/${cik}/${accPath(acc)}/index.json`)).toString('utf8'));
  return json.directory.item || [];
}

const filingBase = (cik, acc) => `https://www.sec.gov/Archives/edgar/data/${cik}/${accPath(acc)}/`;

async function buildCompany(c) {
  const rows = await submissions(c.cik);
  const eightK = rows.find((r) => r.form === '8-K' && /2\.02/.test(r.items || ''));
  const periodic = rows.find((r) => r.form === '10-Q') || rows.find((r) => r.form === '10-K');
  if (!eightK) throw new Error(`${c.ticker}: no 8-K with Item 2.02`);
  const index = await filingIndex(c.cik, eightK.accession);
  const base = filingBase(c.cik, eightK.accession);
  const exHtml = index.filter((it) => /\.html?$/i.test(it.name)
    && !/index|^r\d+\.htm|filingsummary/i.test(it.name)
    && it.name !== eightK.primaryDocument
    && Number(it.size || 0) < 2_000_000);
  const hint = (n) => (/99.?1|991/.test(n) ? 4 : 0) + (/earnings|press|release|results/i.test(n) ? 2 : 0);
  const ordered = exHtml.slice().sort((a, b) => hint(b.name) - hint(a.name) || Number(b.size) - Number(a.size));
  let prUrl = null;
  let prHtml = null;
  for (const it of ordered) {
    const html = (await get(base + it.name)).toString('utf8');
    const text = htmlToBlocks(html).join(' ').toLowerCase();
    if (text.length > 2000 && /revenue/.test(text) && /(quarter|fiscal|financial results)/.test(text)) {
      prUrl = base + it.name; prHtml = html; break;
    }
  }
  if (!prUrl) throw new Error(`${c.ticker}: no press release exhibit found in 8-K index`);
  const docs = [];

  docs.push(assembleDoc({
    id: `${c.ticker.toLowerCase()}-press_release`, ticker: c.ticker, company: c.name, role: 'press_release',
    form: '8-K (Exhibit 99.1)', filingDate: eightK.filingDate, periodOfReport: eightK.reportDate,
    accession: eightK.accession, sourceUrl: prUrl,
    title: `${c.name} earnings press release, filed ${eightK.filingDate}`,
    defaultSection: 'Earnings press release',
  }, htmlToBlocks(prHtml)));

  if (periodic) {
    const pUrl = filingBase(c.cik, periodic.accession) + periodic.primaryDocument;
    docs.push(assembleDoc({
      id: `${c.ticker.toLowerCase()}-filing`, ticker: c.ticker, company: c.name, role: 'filing',
      form: periodic.form, filingDate: periodic.filingDate, periodOfReport: periodic.reportDate,
      accession: periodic.accession, sourceUrl: pUrl,
      title: `${c.name} ${periodic.form}, filed ${periodic.filingDate}`,
      defaultSection: `${periodic.form}`,
    }, htmlToBlocks((await get(pUrl)).toString('utf8'))));
  }

  docs.push(await buildCall(c, { filingDate: eightK.filingDate, reportDate: eightK.reportDate, accession: eightK.accession }));
  return docs;
}

async function buildCall(c, eightK) {
  const base = filingBase(c.cik, eightK.accession);
  const callMeta = {
    id: `${c.ticker.toLowerCase()}-call`, ticker: c.ticker, company: c.name, role: 'call',
    form: 'Earnings call transcript', filingDate: eightK.filingDate, periodOfReport: eightK.reportDate,
    accession: eightK.accession, sourceUrl: c.call.url || base + c.call.name,
    title: c.call.label, defaultSection: 'Earnings call', callProvenance: c.call.kind,
  };
  if (c.call.kind === 'sec-exhibit') {
    callMeta.sourceUrl = base + c.call.name;
    return assembleDoc(callMeta, htmlToBlocks((await get(callMeta.sourceUrl)).toString('utf8')));
  }
  if (c.call.kind === 'ir-html') {
    const blocks = htmlToBlocks((await get(c.call.url, WEB_UA)).toString('utf8'));
    const start = blocks.findIndex((b) => c.call.startRe.test(b));
    if (start < 0) throw new Error(`${c.ticker}: transcript start marker not found`);
    let end = blocks.length;
    for (let i = start + 5; i < blocks.length; i++) if (c.call.endRe.test(blocks[i])) { end = i + 1; break; }
    return assembleDoc(callMeta, blocks.slice(start, end));
  }
  if (c.call.kind === 'ir-pdf') {
    const buf = await get(c.call.url, WEB_UA);
    const tmp = path.join('/tmp', `${c.ticker.toLowerCase()}-call.pdf`);
    await fs.writeFile(tmp, buf);
    return assembleDoc(callMeta, pdfToBlocks(tmp));
  }
  throw new Error(`${c.ticker}: unknown call kind ${c.call.kind}`);
}

const manifestEntry = (d) => ({
  id: d.id, ticker: d.ticker, company: d.company, role: d.role, form: d.form,
  filingDate: d.filingDate, sourceUrl: d.sourceUrl, title: d.title,
  paragraphs: d.paragraphs.length, hasPageNumbers: d.paragraphs.some((p) => p.page),
  chars: d.paragraphs.reduce((n, p) => n + p.text.length, 0),
});

const bundleSource = (bundle) => `// Generated by scripts/build-corpus.mjs. Do not edit.\nexport default ${JSON.stringify(bundle)};\n`;

// Rebuild one call transcript in place. Every other document file is left as
// it is, and only this document's entry changes in the manifest and the bundle.
async function rebuildOne(id) {
  const m = /^([a-z]+)-call$/.exec(id || '');
  if (!m) throw new Error(`--only takes a call transcript id such as msft-call, not "${id}"`);
  const c = COMPANIES.find((x) => x.ticker.toLowerCase() === m[1]);
  if (!c) throw new Error(`no company for ${id}`);
  const pr = JSON.parse(await fs.readFile(path.join(DOCS, `${m[1]}-press_release.json`), 'utf8'));
  const doc = await buildCall(c, { filingDate: pr.filingDate, reportDate: pr.periodOfReport, accession: pr.accession });
  doc.retrievedAt = new Date().toISOString().slice(0, 10);
  await fs.writeFile(path.join(DOCS, doc.id + '.json'), JSON.stringify(doc, null, 1));

  const manifestPath = path.join(ROOT, 'corpus', 'manifest.json');
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  const at = manifest.findIndex((e) => e.id === doc.id);
  if (at < 0) throw new Error(`${doc.id} is not in manifest.json`);
  manifest[at] = manifestEntry(doc);
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2));

  const bundlePath = path.join(ROOT, 'corpus', 'bundle.js');
  const { default: bundle } = await import(`${pathToFileURL(bundlePath).href}?t=${Date.now()}`);
  if (!bundle[doc.id]) throw new Error(`${doc.id} is not in bundle.js`);
  bundle[doc.id] = doc;
  await fs.writeFile(bundlePath, bundleSource(bundle));
  const e = manifest[at];
  console.log(`${doc.id.padEnd(22)} ${String(doc.form).padEnd(22)} ${doc.filingDate}  paras=${String(e.paragraphs).padStart(4)} chars=${e.chars}`);
  console.log(`rebuilt ${doc.id} from ${doc.sourceUrl}; other documents untouched`);
}

async function main() {
  await fs.mkdir(DOCS, { recursive: true });
  const manifest = [];
  const bundle = {};
  for (const c of COMPANIES) {
    let docs;
    try { docs = await buildCompany(c); } catch (e) { console.error(`FAILED ${c.ticker}: ${e.message}`); continue; }
    for (const d of docs) {
      d.retrievedAt = new Date().toISOString().slice(0, 10);
      await fs.writeFile(path.join(DOCS, d.id + '.json'), JSON.stringify(d, null, 1));
      bundle[d.id] = d;
      manifest.push(manifestEntry(d));
      console.log(`${d.id.padEnd(22)} ${String(d.form).padEnd(22)} ${d.filingDate}  paras=${String(d.paragraphs.length).padStart(4)} chars=${d.paragraphs.reduce((n, p) => n + p.text.length, 0)}`);
    }
    await sleep(250);
  }
  await fs.writeFile(path.join(ROOT, 'corpus', 'manifest.json'), JSON.stringify(manifest, null, 2));
  await fs.writeFile(path.join(ROOT, 'corpus', 'bundle.js'), bundleSource(bundle));
  console.log(`\n${manifest.length} documents, ${manifest.reduce((n, m) => n + m.chars, 0)} characters of source text`);
}

const onlyAt = process.argv.indexOf('--only');
(onlyAt >= 0 ? rebuildOne(process.argv[onlyAt + 1]) : main()).catch((e) => { console.error(e); process.exit(1); });
