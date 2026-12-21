#!/usr/bin/env node
// Unscored diagnostic: one fresh model sample for one ask question, with the
// model's own output captured before the server's no-citation rule can rewrite
// it. Written to eval/results/diagnostic-<id>.json. Never read by run-eval.js
// and never merged into a scored metric.
//
//   GEMINI_MODEL=gemini-3.5-flash-lite EVAL_KEY_SLOT=primary \
//     node --env-file=.env eval/diagnose.mjs amd-near-period-01
//
// Exactly one attempt. A failure is written as a failure, not retried.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import questionsDoc from './questions.json' with { type: 'json' };
import { askQuestion } from '../src/core/ask.js';
import { isConfigured, modelChain } from '../src/core/gemini.js';
import { installTap, modelJson } from './lib/tap.js';
import { matchesAny } from './lib/metrics.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const id = process.argv[2];
const q = questionsDoc.questions.find((x) => x.id === id && x.route === 'ask');
if (!q) {
  console.error(`No ask question with id ${id}.`);
  process.exit(2);
}
if (!isConfigured()) {
  console.error('GEMINI_API_KEY is not set.');
  process.exit(2);
}

const bundle = await fs.readFile(path.join(ROOT, 'corpus', 'bundle.js'));
const tap = installTap();
const t0 = Date.now();
let result = null;
let error = null;
try {
  result = await askQuestion({ question: q.question, ticker: q.company });
} catch (err) {
  error = { message: String(err?.message || err).slice(0, 300), status: err?.status ?? null };
}
const captured = tap.take();
const ok = captured.filter((c) => c.status === 200).pop();
const data = ok ? modelJson(ok.body) : null;
const modelRaw = data
  ? {
      available: true,
      refused: Boolean(data.refused),
      answer: String(data.answer || ''),
      refusalReason: String(data.refusal_reason || ''),
      citationIds: (data.citations || []).map((c) => c.sentence_id),
    }
  : { available: false };

const out = {
  schema: 'claimwatch/eval-diagnostic@1',
  scored: false,
  note: 'Unscored diagnostic. One fresh model sample, not the answer from the scored run, and not part of any metric.',
  questionId: q.id,
  question: q.question,
  type: q.type,
  ranAt: new Date(t0).toISOString(),
  ms: Date.now() - t0,
  keySlot: process.env.EVAL_KEY_SLOT || 'unspecified',
  modelChain: modelChain(),
  model: result?.model || null,
  corpusHash: crypto.createHash('sha256').update(bundle).digest('hex').slice(0, 16),
  httpStatuses: captured.map((c) => c.status),
  error,
  modelRaw,
  // What the reader would have seen, after the server's rules.
  served: result ? { refused: result.refused, answer: result.answer, refusalReason: result.refusalReason, citations: (result.citations || []).map((c) => c.sentenceId), rejected: result.rejected } : null,
  // Observation only: does the model's own text contain the trap number?
  forbiddenInModelAnswer: q.forbidden && modelRaw.available ? matchesAny(q.forbidden, modelRaw.answer) : null,
};

const file = path.join(ROOT, 'eval', 'results', `diagnostic-${q.id}.json`);
await fs.writeFile(file, `${JSON.stringify(out, null, 2)}\n`);
console.log(JSON.stringify({ model: out.model, httpStatuses: out.httpStatuses, modelRaw, served: out.served, forbiddenInModelAnswer: out.forbiddenInModelAnswer, error }, null, 2));
console.log(`\nwrote ${path.relative(ROOT, file)} (unscored)`);
