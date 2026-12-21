#!/usr/bin/env node
// Records answers to a fixed set of questions, so the ask box can show a
// recorded answer without a model call when one of these questions is asked.
// Every entry is the exact /api/ask response the app would have received,
// stamped with its real capture time and the model that answered.
//
//   GEMINI_MODEL=gemini-3.5-flash-lite node --env-file=.env scripts/record-asks.mjs
//   node scripts/record-asks.mjs --validate        check citations, 0 model calls
//   node scripts/record-asks.mjs --only AMD         one company's questions
//   node scripts/record-asks.mjs --force            re-record entries that exist
//
// Questions: the ask questions in eval/questions.json (read, never changed),
// plus three general questions per company. A 503 is retried after 30 and 60
// seconds. A 429 moves to the next key slot (primary, then GEMINI_FB1_API_KEY,
// then GEMINI_FB2_API_KEY); the slot name is recorded, never a key value.
import fs from 'node:fs/promises';
import path from 'node:path';
import { handle } from '../src/core/api.js';
import { companies, sentenceById } from '../src/core/corpus.js';
import { normalizeForMatch } from '../src/core/text.js';
import { normalizeQuestion } from '../assets/js/util.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'recorded', 'asks.json');
const ARGS = process.argv.slice(2);
const argOf = (f) => { const i = ARGS.indexOf(f); return i >= 0 ? ARGS[i + 1] : null; };
const ONLY = (argOf('--only') || '').toUpperCase();
const FORCE = ARGS.includes('--force');
const VALIDATE = ARGS.includes('--validate');
const RETRY_503_MS = [30_000, 60_000];

// The questions the ask box used to offer, asked of each company.
export const GENERAL_QUESTIONS = [
  'What revenue range did the company guide to for next quarter?',
  'Did management change the gross margin outlook?',
  'What did they say about operating expenses?',
];


async function questionSet() {
  const evalDoc = JSON.parse(await fs.readFile(path.join(ROOT, 'eval', 'questions.json'), 'utf8'));
  const fromEval = (evalDoc.questions || [])
    .filter((q) => q.type !== 'workflow_movement')
    .map((q) => ({ ticker: q.company, question: q.question, source: `eval/questions.json#${q.id}` }));
  const general = companies().flatMap((c) => GENERAL_QUESTIONS.map((question) => ({ ticker: c.ticker, question, source: 'general' })));
  return [...fromEval, ...general].filter((q) => !ONLY || q.ticker === ONLY);
}

// A recorded answer must cite real corpus sentences, verbatim.
function checkCitations(result) {
  const problems = [];
  for (const c of result.citations || []) {
    const s = sentenceById(c.sentenceId);
    if (!s) problems.push(`${c.sentenceId} is not in the corpus`);
    else if (normalizeForMatch(s.text) !== normalizeForMatch(c.quote)) problems.push(`${c.sentenceId} quote does not match`);
  }
  if (result.refused && (result.citations || []).length) problems.push('a refusal carries citations');
  return problems;
}

async function readStore() {
  try {
    return JSON.parse(await fs.readFile(OUT, 'utf8'));
  } catch {
    return { schema: 'claimwatch/recorded-asks@1', entries: [] };
  }
}

const SLOTS = [
  { name: 'primary', env: 'GEMINI_API_KEY' },
  { name: 'fb1', env: 'GEMINI_FB1_API_KEY' },
  { name: 'fb2', env: 'GEMINI_FB2_API_KEY' },
];
const PRIMARY = process.env.GEMINI_API_KEY;
let slot = 0;
function useSlot(i) {
  slot = i;
  process.env.GEMINI_API_KEY = i === 0 ? PRIMARY : process.env[SLOTS[i].env];
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function askOnce(ticker, question) {
  const started = Date.now();
  const res = await handle({ method: 'POST', path: '/api/ask', body: { question, ticker } });
  return { status: res.status, body: res.body, ms: Date.now() - started };
}

async function askWithRetries(ticker, question, log) {
  let tries503 = 0;
  for (;;) {
    const r = await askOnce(ticker, question);
    log.push({ keySlot: SLOTS[slot].name, status: r.status, ms: r.ms, outcome: r.status === 200 && r.body?.ok !== false ? 'ok' : r.body?.status || 'error' });
    if (r.status === 200 && r.body?.ok !== false) return r;
    const text = JSON.stringify(r.body || {});
    if (r.status === 429 || /\b429\b|rate_limited|quota/i.test(r.body?.status || '')) {
      const next = SLOTS.findIndex((s, i) => i > slot && process.env[s.env] && (i > 0));
      if (next < 0) throw new Error('quota exhausted on every key slot');
      console.log(`      429 on ${SLOTS[slot].name}; moving to ${SLOTS[next].name}`);
      useSlot(next);
      continue;
    }
    if (([502, 503, 504].includes(r.status) || /\b503\b|high demand|unavailable/i.test(text)) && tries503 < RETRY_503_MS.length) {
      console.log(`      ${r.status} (${r.body?.status || 'error'}); retrying in ${RETRY_503_MS[tries503] / 1000}s`);
      await sleep(RETRY_503_MS[tries503]);
      tries503 += 1;
      continue;
    }
    return r;
  }
}

async function main() {
  const store = await readStore();

  if (VALIDATE) {
    let bad = 0;
    for (const e of store.entries) {
      const problems = checkCitations(e.result);
      console.log(`${problems.length ? 'FAIL' : 'ok  '} ${e.ticker.padEnd(5)} ${e.result.refused ? 'refused ' : 'answered'} ${(e.result.citations || []).length} cites  ${e.question}`);
      for (const p of problems) console.log(`     ${p}`);
      if (problems.length) bad += 1;
    }
    console.log(bad ? `\n${bad} entr(ies) failed` : `\nall ${store.entries.length} recorded answers validate`);
    process.exitCode = bad ? 1 : 0;
    return;
  }

  if (!process.env.GEMINI_API_KEY) {
    console.error('GEMINI_API_KEY is not set. Recording needs a real model call.');
    process.exitCode = 1;
    return;
  }

  const questions = await questionSet();
  const key = (t, q) => `${t}|${normalizeQuestion(q)}`;
  const byKey = new Map(store.entries.map((e) => [key(e.ticker, e.question), e]));
  let calls = 0;
  let failed = 0;

  for (const q of questions) {
    const k = key(q.ticker, q.question);
    if (byKey.has(k) && !FORCE) {
      console.log(`skip  ${q.ticker.padEnd(5)} ${q.question}`);
      continue;
    }
    const log = [];
    let r;
    try {
      r = await askWithRetries(q.ticker, q.question, log);
    } catch (err) {
      console.log(`STOP  ${err.message}`);
      break;
    }
    calls += log.length;
    if (r.status !== 200 || r.body?.ok === false) {
      failed += 1;
      console.log(`FAIL  ${q.ticker.padEnd(5)} HTTP ${r.status} ${r.body?.status || ''}  ${q.question}`);
      continue;
    }
    const problems = checkCitations(r.body);
    if (problems.length) {
      failed += 1;
      console.log(`FAIL  ${q.ticker.padEnd(5)} citations: ${problems[0]}`);
      continue;
    }
    byKey.set(k, {
      ticker: q.ticker,
      question: q.question,
      source: q.source,
      capturedAt: new Date().toISOString(),
      model: r.body.model || null,
      keySlot: SLOTS[slot].name,
      attempts: log,
      result: r.body,
    });
    console.log(`ok    ${q.ticker.padEnd(5)} ${String(r.ms).padStart(6)}ms  ${r.body.refused ? 'refused ' : 'answered'} ${(r.body.citations || []).length} cites  ${q.question}`);
    // Write after every answer, so an interrupted run keeps what it got.
    const entries = [...byKey.values()].sort((a, b) => a.ticker.localeCompare(b.ticker) || a.question.localeCompare(b.question));
    await fs.writeFile(OUT, `${JSON.stringify({
      schema: 'claimwatch/recorded-asks@1',
      note: 'Answers captured from the live /api/ask pipeline. Each entry carries its own capture time. Nothing here is a live call.',
      generatedAt: new Date().toISOString(),
      entries,
    }, null, 2)}\n`);
  }
  console.log(`\n${calls} model request(s), ${failed} failed; ${byKey.size} answers recorded in ${path.relative(ROOT, OUT)}`);
  process.exitCode = failed ? 1 : 0;
}

await main();
