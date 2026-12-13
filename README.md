# Guidance drift

A small, working prototype of one institutional-research workflow: **compare the forward guidance a US-listed company states in its SEC filings and earnings press release against what management said on the earnings call, and flag where the numbers or the tone shifted.**

Every answer returns the exact sentence it relied on, plus a link to the document and the page or section. There is no answer without a citation. If the documents do not support an answer, the app refuses.

Public data only, free stack only: SEC EDGAR, company investor-relations pages, Google Gemini (free tier), Vercel (free tier). No paid APIs, no third-party or paid transcripts.

Not affiliated with, endorsed by, or connected to Pascal or any other firm. This is an independent prototype.

---

## What it does

Two things, both grounded in a fixed offline corpus:

1. **Guidance comparison** (`POST /api/compare`). For a company in the corpus, the app pulls the candidate forward-looking sentences from the filed documents (10-Q and earnings press release) and from the earnings call, then asks the model to pair them up and label the movement: `reaffirmed`, `raised`, `lowered`, `narrowed`, `widened`, `introduced`, `dropped`, `only_in_filing`, `only_in_call`. Each item carries both sides' sentences. If the filed documents contain no quantitative guidance (Microsoft, in this corpus), the app says so instead of inventing one.

2. **Cited question answering** (`POST /api/ask`). Retrieval over 6,500+ sentences, then a model answer restricted to the retrieved excerpts.

### How a citation is built

The model never writes the quote. It returns **sentence ids** from the excerpts it was given, and the server resolves each id back to the stored sentence:

- an id that was not in the supplied excerpts is rejected and reported in `rejected[]`
- a filing-side id used in the call-side slot is rejected as a wrong-side reference
- if nothing survives, the response is a refusal (`status: "no_cited_findings"`), not a best guess

Each citation carries `quote` (the sentence), `documentUrl`, `section`, `paragraphIndex`, `page` (PDFs only), and `url`, which deep-links the passage:

- PDF transcripts: `...#page=6` jumps to the page
- HTML filings: `...#:~:text=<first words of the sentence>` highlights the sentence in Chrome and Firefox

Filing HTML has no page numbers, so those citations use section heading plus paragraph number. That is the "page or section" in the brief.

---

## Quick start (local)

Requires Node 20+. There are **no dependencies** to install.

```bash
cd guidance-drift
cp .env.example .env          # then paste your key into GEMINI_API_KEY=
npm start                     # http://localhost:3000
```

`npm start` reads `.env` itself (a 20-line parser, no dotenv package). The key is read server-side only; it is never sent to the browser, never logged, and never echoed in an error.

Other commands:

```bash
npm test              # smoke test: full request path with the model stubbed
npm run eval:validate # 0 calls: every anchor and near-miss checked against the corpus
npm run eval:plan     # 0 calls: the exact call plan and the budget
npm run eval:baseline # 0 calls: retrieval baseline, NOT the assistant's numbers
npm run eval:stub     # 0 calls: offline model stub, proves the harness end to end
npm run eval          # 18 model calls: the real run (needs the key)
npm run build:corpus  # re-fetch the corpus from EDGAR and the IR pages
node scripts/rank.mjs AMD   # see the guidance candidates sent to the model
```

`.env` is gitignored. `.env.example` is committed.

---

## Deploy to Vercel (exact steps)

The app is plain static files plus four Node serverless functions in `api/`. No build step, no framework.

### 1. Push the repo

```bash
git init && git add . && git commit -m "guidance drift prototype"
gh repo create guidance-drift --private --source=. --push
# or: create the repo on github.com, then
# git remote add origin git@github.com:<you>/guidance-drift.git && git push -u origin main
```

### 2. Import the project

Vercel dashboard, **Add New... > Project**, pick the repo, **Import**. Leave Framework Preset as **Other**, leave Build Command and Output Directory empty, click **Deploy**. The first deploy succeeds but answers will fail until the key is set.

### 3. Add the key

In the project: **Settings > Environment Variables** (left sidebar) **> Add New**:

| Field | Value |
| --- | --- |
| Key | `GEMINI_API_KEY` |
| Value | your key from https://aistudio.google.com/apikey |
| Environments | check **Production** and **Preview** (and Development if you will run `vercel dev`) |

Click **Save**. Optionally add `GEMINI_MODEL` with a value such as `gemini-flash-latest` to pin the model instead of using the default.

**The variable must be added for both Production and Preview.** A preview deployment without it returns 503 with `needsApiKey: true`, which is the intended behaviour, not a bug.

### 4. Redeploy

Environment variable changes apply only to new deployments. Open **Deployments**, pick the latest, **... > Redeploy** (leave "Use existing Build Cache" unchecked). Preview deployments from earlier commits need their own redeploy, or push a new commit.

### 5. Verify

Open `https://<your-project>.vercel.app/api/health`. You want:

```json
{ "ok": true, "geminiConfigured": true, "model": "gemini-flash-latest",
  "corpus": { "documents": 15, "companies": 5, "sentences": 6541 } }
```

Then open the root URL, pick a company, press **Compare**.

### CLI alternative

```bash
npm i -g vercel
vercel link
vercel env add GEMINI_API_KEY production    # paste the key when prompted
vercel env add GEMINI_API_KEY preview
vercel --prod
```

Function duration: the two model-calling functions export `maxDuration = 60`. Vercel's default for Node functions on fluid compute is already 300s on Hobby, so this is a floor, not a ceiling.

---

## The corpus

Fifteen documents, five companies, one quarter each. All fetched from free public sources; `corpus/bundle.js` is generated and committed, so the app runs offline and the deployment needs no scraping.

| Company | Press release (8-K Ex-99.1) | Periodic filing | Earnings call |
| --- | --- | --- | --- |
| Advanced Micro Devices (AMD) | [2026-11-03](https://www.sec.gov/Archives/edgar/data/2488/000000248826000188/q32026991.htm) | [10-Q 2026-11-04](https://www.sec.gov/Archives/edgar/data/2488/000000248826000191/amd-20260926.htm) | [Q3 2026 transcript, ir.amd.com](https://d1io3yog0oux5.cloudfront.net/_a1f509c1e220d5c28f1d2dcf24bab29b/amd/db/841/9247/webcast_transcript/AMD_Q3_2026_Earnings_Call.pdf) |
| Microsoft (MSFT) | [2026-10-28](https://www.sec.gov/Archives/edgar/data/789019/000119312526436122/msft-ex99_1.htm) | [10-Q 2026-10-28](https://www.sec.gov/Archives/edgar/data/789019/000119312526436133/msft-20260930.htm) | [FY26 Q1 transcript, microsoft.com/investor](https://www.microsoft.com/en-us/investor/events/fy-2026/earnings-fy-2026-q1) |
| Texas Instruments (TXN) | [2026-10-21](https://www.sec.gov/Archives/edgar/data/97476/000009747626000165/q32026txnex99-eredgar.htm) | [10-Q 2026-10-23](https://www.sec.gov/Archives/edgar/data/97476/000009747626000169/txn-20260930.htm) | [Q3 2026 transcript, investor.ti.com](https://investor.ti.com/static-files/b012c095-ee25-4280-970f-728ceed4af7b) |
| American Vanguard (AVD) | [2026-11-10](https://www.sec.gov/Archives/edgar/data/5981/000119312526455384/d166645dex991.htm) | [10-Q 2026-11-09](https://www.sec.gov/Archives/edgar/data/5981/000119312526453724/avd-20260930.htm) | [8-K Ex-99.2 prepared remarks](https://www.sec.gov/Archives/edgar/data/5981/000119312526455384/d166645dex992.htm) |
| ProPetro (PUMP) | [2026-10-28](https://www.sec.gov/Archives/edgar/data/1680247/000168024726000122/exhibit991-earningsrelea.htm) | [10-Q 2026-10-29](https://www.sec.gov/Archives/edgar/data/1680247/000168024726000126/pump-20260930.htm) | [8-K Ex-99.3 call script](https://www.sec.gov/Archives/edgar/data/1680247/000168024726000122/exhibit993-3q26earningsc.htm) |

Call material is either the company's own published transcript on its investor-relations site (AMD, Microsoft, Texas Instruments) or the call remarks the company filed with the SEC as an 8-K exhibit (American Vanguard, ProPetro). No third-party transcript is used anywhere.

The corpus covers one quarter per company: the latest quarter reported as of the build date. `npm run build:corpus` re-fetches everything, so the snapshot can be refreshed, but nothing refreshes itself at runtime.

`pdftotext` (poppler) is used at build time only, to read the two PDF transcripts. The runtime has no PDF dependency.

---

## Eval

The analyst's job was read off the documents first: which forward-looking sentences an analyst compares, which way guidance moves (reaffirmed, raised, lowered, narrowed, widened, introduced, dropped), which side of the quarter states it, and what a wrong answer looks like. That produced two artifacts that exist independently of the code: **43 guidance movements hand-labelled across all fifteen documents**, and **12 questions** built around four ways an answer can be wrong. The harness scores the tool against those labels, not against its own output.

| Measured | Why this measurement |
| --- | --- |
| Movement precision and recall | Recall counts the movements it misses, precision counts the ones it invents. |
| Strict scoring: direction plus which side carries the evidence | "Narrowed" when the range was unchanged is a confident, cited, wrong answer. |
| Citation precision | Every claim should trace to a sentence in a filed document. This counts the ones that do not. |
| Hallucinated quotations, against a plain-model arm | Same questions with the model writing its own quotes, so the citation mechanism shows up as a number. |
| Refusal on unanswerable and near-miss questions | A plausible number for the wrong period or the wrong company is the costly failure. |
| Misattribution | Near-miss questions answered anyway, with the nearby wrong number. |

Measured now, **retrieval only, 0 model calls**. It returns the top passages verbatim and never refuses, so it is a floor, not the product's score:

| Metric | Retrieval-only baseline |
| --- | --- |
| Answer accuracy | 2/6 (33.3%, 95% CI 9.7-70.0) |
| Citation precision | 30/30 (100%, 95% CI 88.6-100), perfect by construction |
| Anchor hit rate | 2/6 (33.3%, 95% CI 9.7-70.0) |
| Refusal where refusing is the only correct answer | 0/4 (0%, 95% CI 0-49.0) |
| Misattribution | 1/2 (50%, 95% CI 9.5-90.5) |

Asked what revenue guidance AMD gave for the fourth quarter of 2025, that arm returned the $17 billion figure that belongs to the fourth quarter of 2026. That is the failure the near-miss questions exist to catch, and it shows up without spending a model call.

| Measured on the model | State |
| --- | --- |
| Movement precision, recall and strict direction scoring, against the 43 labels | pending one run |
| Question answering and the citation ablation, 12 questions | pending one run |

One run is 18 model calls, the free tier allows 20 a day, and a number that cannot be reproduced is worse than a blank.

```bash
npm run eval:validate   # every anchor and near-miss trap checked against the corpus, 0 calls
npm run eval:plan       # the call plan and the budget, 0 calls
npm run eval:baseline   # the table above, 0 calls
npm run eval            # the real run, 18 model calls
```

The harness is verified end to end against an offline stub, including the budget check, the per-question checkpoint and the resume after a quota failure. A run that stops partway is written as `runComplete: false`, so a partial run cannot be read as a result. `EVALS.md` has the method, how the ground truth was built, the scoring rules and what these numbers do not support.

---

## What it deliberately does not do

- **No permissions.** There is no login, no per-user access control, no document-level entitlement check. Anyone who can reach the deployment sees the same five public companies. A real institutional tool needs per-user entitlement to licensed research and a check on every retrieval, and this prototype has none.
- **No audit trail.** No request logging, no record of who asked what, no model-input retention, no review workflow. In a regulated research setting, every answer a professional sees has to be reproducible and attributable; this app keeps nothing.
- **No private firm data.** Only public SEC filings and public company web pages. No internal notes, no broker research, no licensed estimates, no position data, no client information.
- **No paid or scraped transcripts.** No third-party transcript provider is used, and nothing is scraped from behind a login.
- **No investment advice.** It reports what documents say. No ratings, price targets, recommendations, valuation or forecasts of its own.
- **No live data.** The corpus is a committed snapshot; the deployed app does not call EDGAR at request time. Filings after the build date are invisible until `npm run build:corpus` is re-run.
- **No financial statement modelling.** XBRL facts are not parsed; figures come from the text of the documents.
- **No cross-company comparison, no history.** One quarter per company, no trend across quarters.

## Known limits

- Filing HTML has no page numbers, so citations there are section plus paragraph. Only the two PDF transcripts carry real page numbers.
- Transcripts hosted on IR sites can be moved or replaced by the company; `npm run build:corpus` would then need a new URL. The five source URLs above are the record of what was used.
- Text extraction is regex-based HTML and `pdftotext`. It handles these fifteen documents cleanly, but a badly formed filing could produce a mangled paragraph. Sentences are split at query time, so a citation is always a whole sentence, never a fragment.
- Gemini free tier has rate limits. The client retries 429 and 5xx twice with backoff, then returns a 502 with the upstream message.
- The model name defaults to `gemini-flash-latest` (a Google-maintained alias). Pin `GEMINI_MODEL` if you need a fixed version.
- On Vercel, a project with no build step serves the repository root as static files. That means the corpus and the source files are downloadable from the deployment too. Nothing secret lives in the repo (the key is an environment variable and `.env` is gitignored), but do not commit anything private to this repo.
- There is no request logging or rate limiting. A public deployment can be called by anyone and will spend your Gemini quota. Put it behind Vercel deployment protection if that matters.

## Files

```
index.html                  one-screen UI (no framework, no build step)
api/ask.js                  Vercel function: POST /api/ask
api/compare.js              Vercel function: POST /api/compare
api/companies.js            Vercel function: GET /api/companies
api/health.js               Vercel function: GET /api/health
src/core/gemini.js          Gemini Interactions API client (key from env only)
src/core/compare.js         the guidance-vs-call workflow
src/core/ask.js             cited Q&A with the refusal path
src/core/retrieve.js        BM25 retrieval + guidance candidate scoring
src/core/cite.js            citation objects, page and text-fragment links
src/core/verify.js          quote verification against the corpus
src/core/corpus.js          corpus loading, sentence ids
src/core/api.js             request handling shared by Vercel and local
src/node/server.js          local server (`npm start`), reads .env
corpus/bundle.js            generated corpus (15 documents, committed)
corpus/manifest.json        provenance: url, form, date, size per document
scripts/build-corpus.mjs    fetch and rebuild the corpus
scripts/smoke-test.mjs      full request path with the model stubbed (`npm test`)
scripts/preview-with-stub.mjs  run the UI with canned model output (layout only)
scripts/rank.mjs            inspect the candidates the workflow sends to the model
eval/questions.json         12 scored questions: expected facts, citation anchors, near-miss traps
eval/movements.json         43 hand-labelled guidance movements with their evidence
eval/run-eval.js            the harness: budget, checkpoint, scoring, Wilson intervals
eval/lib/plain-arm.js       ablation arm A: plain model writing free-text quotations
eval/lib/metrics.js         Wilson interval and scoring helpers
eval/stub.js                offline model stub for `npm run eval:stub`
eval/results/baseline.json  the retrieval baseline (real, 0 calls)
EVALS.md                    the eval write-up, for a reader who wants the method
```

## Verification status

Verified while building:

- the 15 documents were fetched from the live SEC and IR URLs in the table, and the extraction produced clean, citable text
- the corpus loads, 6,541 sentences are indexed, and retrieval returns on-target passages
- `npm test`: citation resolution, rejection of invented ids, wrong-side rejection, the refusal path, the uncited-answer path, the missing-key 503, and the `no_cited_findings` path all behave as described (all checks pass)
- `npm run eval:validate` checks all 12 questions and all 43 movement labels against the corpus and passes
- `npm run eval:baseline` scores all 12 questions with retrieval only, 0 model calls, and writes `eval/results/baseline.json`
- `npm run eval:stub` runs the full 18-call plan against an offline model stub, exercising every scoring path, the budget check, the checkpoint and the resume path, and writes `eval/results/stub.json`
- `npm start` serves the UI and the API on port 3000
- the UI was rendered in a headless browser and inspected: the comparison view, the tone-shift block, the citation blocks with their "open source" links, and the answer view all display as intended

Verified against the live deployment on 2026-12-13:

- `/api/health` returned `geminiConfigured: true` with the full corpus (15 documents, 5 companies, 6,541 sentences) in 0.3s, so the key is registered and the function bundle resolves `corpus/bundle.js` at runtime
- two real `/api/ask` calls returned answers whose citations resolved to the stored sentences: one answered in 33.8s, one refused in 26.8s
- `/api/compare` could not be verified on 2026-12-13: the day's free-tier requests were spent, which returned one clean upstream 429. The retry and deadline fix is in this repository and unverified in production until the next deploy.

Not verified:

- the model-backed eval numbers: movement detection, question answering and the ablation. They need one command and 18 model calls: `npm run eval`. The harness around them is verified; the numbers themselves are not yet run.
