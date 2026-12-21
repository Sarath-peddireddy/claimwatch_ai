#!/usr/bin/env node
// Records the compare workflow for every company in the corpus and writes it to
// `recorded/` as static JSON, so the app can render a comparison from disk with
// no model call at all.
//
//   node scripts/record-compares.mjs                record every company (5 compare requests)
//   node scripts/record-compares.mjs --only AMD     record one company
//   node scripts/record-compares.mjs --force        re-record even if a file exists
//   node scripts/record-compares.mjs --validate     check existing recordings, 0 model requests
//   node scripts/record-compares.mjs --budget 5     hard cap on compare requests
//   RECORD_STUB=1 node scripts/record-compares.mjs  offline stub (harness check, never shipped)
//   node scripts/record-compares.mjs --from-live https://claimwatchai.vercel.app
//                                                   capture through a running deployment,
//                                                   when the key lives only in its env vars
//   node scripts/record-compares.mjs --from-json saved.json
//                                                   write a recording straight from a saved
//                                                   successful compare response (a file, or a
//                                                   directory of them)
//
// A recording is only written when every finding resolves to a sentence that is
// still in the corpus, so a recorded file cannot outlive the text it cites. The
// file carries the real capture time; nothing downstream may present it as live.
import fs from 'node:fs/promises';
import path from 'node:path';
import { companies, sentenceById, docsFor } from '../src/core/corpus.js';
import { compareGuidance } from '../src/core/compare.js';
import { isConfigured, modelName, thinkingLevel } from '../src/core/gemini.js';
import { normalizeForMatch } from '../src/core/text.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const ARGS = process.argv.slice(2);
const argOf = (f) => {
  const i = ARGS.indexOf(f);
  return i >= 0 ? ARGS[i + 1] : null;
};
const has = (f) => ARGS.includes(f);

const OUT = path.resolve(ROOT, argOf('--out') || 'recorded');
const ONLY = argOf('--only');
const FORCE = has('--force');
const VALIDATE = has('--validate');
const BUDGET = Number(argOf('--budget') || 5);
const STUB = process.env.RECORD_STUB === '1';
const FROM_LIVE = argOf('--from-live');
const FROM_JSON = argOf('--from-json');
const CAPTURED_AT = argOf('--captured-at');

// Capturing through a deployment means the bytes came from that deployment's
// code, not from this checkout. The file records which, so nobody has to guess.
async function compareViaHttp(base, ticker) {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 90_000);
  try {
    const res = await fetch(`${base.replace(/\/+$/, '')}/api/compare`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ticker }),
      signal: controller.signal,
    });
    const body = await res.json();
    return { body, status: res.status, elapsedMs: Date.now() - started };
  } finally {
    clearTimeout(timer);
  }
}

if (STUB) {
  const { installStub } = await import('../eval/stub.js');
  installStub();
  process.env.GEMINI_API_KEY = process.env.GEMINI_API_KEY || 'stub-key';
  process.env.GEMINI_MODEL = process.env.GEMINI_MODEL || 'stub-model';
}

// Every citation a recording shows must point at a sentence that exists, and
// the quote it shows must be that sentence verbatim. A recording that fails
// this is not written.
function checkCitations(result) {
  const problems = [];
  const sides = [
    ...(result.items || []).flatMap((i) => [['item.filing', i.filing], ['item.call', i.call]]),
    ...(result.toneShifts || []).flatMap((t) => [['tone.filing', t.filing], ['tone.call', t.call]]),
  ];
  for (const [where, cite] of sides) {
    if (!cite) continue;
    const sentence = sentenceById(cite.sentenceId);
    if (!sentence) {
      problems.push(`${where}: ${cite.sentenceId} is not in the corpus`);
      continue;
    }
    if (normalizeForMatch(sentence.text) !== normalizeForMatch(cite.quote)) {
      problems.push(`${where}: quote does not match stored sentence ${cite.sentenceId}`);
    }
    if (!cite.url || !cite.documentUrl) problems.push(`${where}: citation has no source url`);
    if (!docsFor(cite.ticker).some((d) => d.id === cite.docId)) {
      problems.push(`${where}: document ${cite.docId} is not part of ${cite.ticker}`);
    }
  }
  return problems;
}

async function validateFile(file) {
  const payload = JSON.parse(await fs.readFile(file, 'utf8'));
  const problems = checkCitations(payload.result || {});
  return { payload, problems };
}

async function validateAll() {
  let files = [];
  try {
    files = (await fs.readdir(OUT)).filter((f) => f.endsWith('.json') && f !== 'index.json' && f !== 'asks.json');
  } catch {
    console.log(`no recordings in ${path.relative(ROOT, OUT) || '.'}`);
    return 1;
  }
  let bad = 0;
  for (const f of files.sort()) {
    const file = path.join(OUT, f);
    const { payload, problems } = await validateFile(file);
    const items = payload.result?.items?.length || 0;
    const tone = payload.result?.toneShifts?.length || 0;
    const status = problems.length ? 'FAIL' : 'ok';
    console.log(`${status.padEnd(4)} ${payload.ticker.padEnd(5)} captured ${payload.capturedAt}  ${items} movements, ${tone} tone shifts`);
    for (const p of problems) console.log(`     ${p}`);
    if (problems.length) bad += 1;
  }
  console.log(bad ? `\n${bad} recording(s) failed validation` : `\nall ${files.length} recordings validate against the corpus`);
  return bad ? 1 : 0;
}

// One index, built from whatever is actually on disk, so a capture that arrives
// through --from-json and a capture that arrives through a live run describe
// themselves the same way.
async function writeIndex() {
  const rows = [];
  let files = [];
  try {
    files = (await fs.readdir(OUT)).filter((f) => f.endsWith('.json') && f !== 'index.json' && f !== 'asks.json');
  } catch {
    return [];
  }
  for (const f of files.sort()) {
    try {
      const payload = JSON.parse(await fs.readFile(path.join(OUT, f), 'utf8'));
      if (!payload.result) continue;
      rows.push(indexRow(payload));
    } catch {
      /* a file that will not parse is not part of the index */
    }
  }
  const index = {
    schema: 'claimwatch/recorded-index@1',
    generatedAt: new Date().toISOString(),
    note: 'Static comparisons captured from the live model. Each file carries its own capture time. Nothing here is a live call.',
    model: rows.length ? rows[0].model : null,
    stub: rows.some((r) => r.stub),
    companies: rows.sort((a, b) => a.ticker.localeCompare(b.ticker)),
  };
  await fs.writeFile(path.join(OUT, 'index.json'), `${JSON.stringify(index, null, 2)}\n`);
  return rows;
}

// A successful compare response, saved to a file, becomes a recording. The
// capture time is the file's own timestamp: that is the only evidence there is
// of when the response arrived, and the file says so rather than inventing a
// tidier answer.
async function ingestJson(file) {
  const raw = JSON.parse(await fs.readFile(file, 'utf8'));
  const result = raw.result && typeof raw.result === 'object' ? raw.result : raw;
  const ticker = String(result.ticker || raw.ticker || '').toUpperCase();
  if (!ticker) throw new Error('no ticker in the payload');
  if (result.ok === false) throw new Error(`not a successful compare (${result.status || 'error'})`);
  if (!Array.isArray(result.items) || !result.items.length) throw new Error('no findings in the payload');
  // Offline stub output is harness data. It is never a recording.
  if (result.usage?.stub || raw.stub) throw new Error('payload came from the offline stub, not a model');
  const problems = checkCitations(result);
  if (problems.length) throw new Error(`citations did not validate: ${problems[0]}`);

  const stat = await fs.stat(file);
  // The file's own timestamp is the only evidence of when the response arrived.
  // An explicit --captured-at wins, for a response saved somewhere that lost it.
  const capturedAt = CAPTURED_AT ? new Date(CAPTURED_AT).toISOString() : stat.mtime.toISOString();
  const ageMinutes = Math.round((Date.now() - new Date(capturedAt).getTime()) / 60000);
  if (!CAPTURED_AT && ageMinutes > 10) {
    console.log(`note  ${path.basename(file)} was saved ${ageMinutes} minutes ago; that is the capture time being recorded`);
  }
  const payload = {
    schema: 'claimwatch/recorded-compare@1',
    ticker,
    stub: false,
    capturedAt,
    capturedAtSource: CAPTURED_AT ? 'given with --captured-at' : 'timestamp of the saved response file',
    capturedBy: `scripts/record-compares.mjs --from-json ${path.relative(ROOT, file)}`,
    capturedVia: 'a saved live compare response',
    model: result.model || raw.model || null,
    thinking: result.thinking ?? raw.thinking ?? null,
    elapsedMs: result.elapsedMs ?? raw.elapsedMs ?? null,
    usage: result.usage || null,
    result,
  };
  await fs.mkdir(OUT, { recursive: true });
  await fs.writeFile(path.join(OUT, `${ticker}.json`), `${JSON.stringify(payload, null, 2)}\n`);
  return payload;
}

async function ingestPath(target) {
  const stat = await fs.stat(target);
  const files = stat.isDirectory()
    ? (await fs.readdir(target)).filter((f) => f.endsWith('.json')).map((f) => path.join(target, f))
    : [target];
  let ok = 0;
  for (const file of files.sort()) {
    try {
      const payload = await ingestJson(file);
      console.log(`ok    ${payload.ticker.padEnd(5)} ${payload.result.items.length} movements  <- ${path.basename(file)}`);
      ok += 1;
    } catch (err) {
      console.log(`skip  ${path.basename(file)}: ${err.message}`);
    }
  }
  const rows = await writeIndex();
  console.log(`\n${ok} recording(s) written from saved responses; ${rows.length} in ${path.relative(ROOT, OUT)}.`);
  return ok ? 0 : 1;
}

async function main() {
  if (FROM_JSON) return process.exitCode = await ingestPath(FROM_JSON);

  if (VALIDATE) return process.exitCode = await validateAll();

  const targets = companies()
    .map((c) => c.ticker)
    .filter((t) => !ONLY || t === ONLY.toUpperCase());

  if (!STUB && !FROM_LIVE && !isConfigured()) {
    console.error('GEMINI_API_KEY is not set. Recordings need a real model call.');
    return process.exitCode = 1;
  }
  if (targets.length > BUDGET) {
    console.error(`This run needs ${targets.length} compare requests and the budget is ${BUDGET}.`);
    return process.exitCode = 1;
  }

  await fs.mkdir(OUT, { recursive: true });
  const captured = [];
  let requests = 0;

  for (const ticker of targets) {
    const file = path.join(OUT, `${ticker}.json`);
    if (!FORCE && !STUB) {
      try {
        const { payload, problems } = await validateFile(file);
        if (!problems.length) {
          console.log(`skip  ${ticker.padEnd(5)} recorded ${payload.capturedAt} (use --force to re-record)`);
          captured.push(indexRow(payload));
          continue;
        }
        console.log(`redo  ${ticker.padEnd(5)} existing recording failed validation`);
      } catch {
        /* no file yet */
      }
    }

    const started = Date.now();
    let result;
    let elapsedMs = 0;
    if (FROM_LIVE) {
      try {
        const captured = await compareViaHttp(FROM_LIVE, ticker);
        result = captured.body;
        elapsedMs = captured.elapsedMs;
      } catch (err) {
        console.log(`FAIL  ${ticker.padEnd(5)} ${Date.now() - started}ms  ${err.message}`);
        continue;
      }
    } else {
      try {
        result = await compareGuidance({ ticker });
      } catch (err) {
        console.log(`FAIL  ${ticker.padEnd(5)} ${Date.now() - started}ms  ${err.message}`);
        continue;
      }
      elapsedMs = Date.now() - started;
    }
    requests += 1;

    if (!result.ok) {
      console.log(`FAIL  ${ticker.padEnd(5)} ${elapsedMs}ms  status=${result.status} ${result.message || ''}`);
      continue;
    }
    const problems = checkCitations(result);
    if (problems.length) {
      console.log(`FAIL  ${ticker.padEnd(5)} citations did not validate:`);
      for (const p of problems) console.log(`      ${p}`);
      continue;
    }

    const payload = {
      schema: 'claimwatch/recorded-compare@1',
      ticker,
      stub: STUB,
      capturedAt: new Date().toISOString(),
      capturedBy: FROM_LIVE
        ? `scripts/record-compares.mjs --from-live ${FROM_LIVE}`
        : 'scripts/record-compares.mjs',
      capturedVia: FROM_LIVE ? `${FROM_LIVE.replace(/\/+$/, '')}/api/compare` : 'local pipeline',
      model: result.model,
      thinking: result.thinking ?? null,
      elapsedMs: result.elapsedMs ?? elapsedMs,
      usage: result.usage ?? null,
      result,
    };
    await fs.writeFile(file, `${JSON.stringify(payload, null, 2)}\n`);
    captured.push(indexRow(payload));
    console.log(
      `ok    ${ticker.padEnd(5)} ${String(elapsedMs).padStart(6)}ms  ${result.items.length} movements, ${result.toneShifts.length} tone shifts  -> ${path.relative(ROOT, file)}`,
    );
  }

  if (!captured.length) {
    console.log('\nnothing recorded');
    return process.exitCode = 1;
  }

  const rows = await writeIndex();
  console.log(`\n${rows.length} recording(s) in ${path.relative(ROOT, OUT)}; ${requests} live compare request(s) sent.`);
  if (STUB) console.log('STUB MODE: these files are canned harness output and must not be shipped.');
  return process.exitCode = 0;
}

function indexRow(payload) {
  return {
    ticker: payload.ticker,
    stub: Boolean(payload.stub),
    file: `${path.basename(OUT)}/${payload.ticker}.json`,
    capturedAt: payload.capturedAt,
    model: payload.model,
    movements: payload.result.items.length,
    toneShifts: payload.result.toneShifts.length,
    period: payload.result.period || '',
  };
}

await main();
