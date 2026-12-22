# Development

Node 20 or later, no npm dependencies. Commands that call the model need `GEMINI_API_KEY` in `.env`; everything marked 0 calls runs without it.

## Run the app

```bash
npm start                      # http://localhost:3000
npm run dev                    # same, restarts on file changes
```

## Tests and checks (0 model calls)

```bash
npm test                       # smoke, recorded-cache and same-quarter checks
npm run check:periods          # each company's 10-Q, press release and call cover one quarter
npm run record:validate        # recorded comparisons match the stored sentences
node scripts/record-asks.mjs --validate   # recorded answers match the stored sentences
npm run measure:render         # cold load and click timings in headless Chrome (needs CHROME_BIN)
```

## Evals (0 model calls)

```bash
npm run eval:validate          # every label, anchor and near-miss checked against the corpus
npm run eval:report            # headline metrics, writes eval/results/report.json
npm run eval:gate              # release gate: fabricated quotes, failed refusals, recall floor
npm run eval:gate -- --selftest   # proves each gate check fails on tampered input
npm run eval:plan              # which units a run would make and which carry over
npm run eval:baseline          # retrieval-only arm
npm run eval:stub              # offline model stub, proves the harness end to end
node eval/score-recorded.mjs   # score recorded/*.json against the labels
```

## Evals and recordings (model calls)

The free tier allows 20 calls a day; a full eval run is 18 units. The harness does not read `.env` itself, so load it with Node, and pin the model so every unit uses the same one.

```bash
GEMINI_MODEL=gemini-3.5-flash-lite EVAL_KEY_SLOT=primary node --env-file=.env eval/run-eval.js
GEMINI_MODEL=gemini-3.5-flash-lite node --env-file=.env scripts/record-compares.mjs --force
GEMINI_MODEL=gemini-3.5-flash-lite node --env-file=.env scripts/record-asks.mjs
npm run check:live             # live compare and ask paths, timeouts and fallback
```

## Corpus

```bash
npm run build:corpus                              # rebuild all 15 documents (network; pdftotext for PDFs)
node scripts/build-corpus.mjs --only msft-call    # rebuild one call transcript, leave the rest untouched
```
