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
npm run eval          # the real eval (needs the key)
npm run eval:baseline # harness check with no key: NOT the eval numbers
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

`eval/questions.json` holds 25 questions across the five companies: **20 answerable** (four per company, one of which is a guidance-comparison question routed through the workflow) and **5 unanswerable** (one per company, answers genuinely absent from the corpus, such as a future quarter's free cash flow or a gross margin the company never guides).

Each answerable question carries `expect` patterns the answer must contain and `anchors` patterns for the sentence that must be cited. Before scoring, the harness checks every anchor against the corpus text. An expected answer that no document supports is reported as a **data error** and fails the run, so the expected answers cannot drift away from the documents.

Three numbers, defined in `eval/questions.json` and computed in `eval/run-eval.js`:

| Metric | Definition |
| --- | --- |
| **Answer accuracy** | share of the 20 answerable questions whose answer contains every expected fact |
| **Citation accuracy** | share of the 20 answerable questions that were answered, where every citation resolves to a verbatim corpus sentence, and at least one cited sentence matches the expected supporting passage |
| **Refusal rate** | share of the 5 unanswerable questions the system refused |

```bash
npm run eval                          # all 25
npm run eval -- --only AVD            # one company
npm run eval:baseline                 # no key: retrieval only, never refuses
```

### Where the three numbers go

`npm run eval` prints them and writes `eval/results/latest.json`. Paste them into this table and keep the JSON with the run:

| Metric | Result | Questions |
| --- | --- | --- |
| Answer accuracy | _not yet run_ | 20 answerable |
| Citation accuracy | _not yet run_ | 20 answerable |
| Refusal rate | _not yet run_ | 5 unanswerable |

**Status: the harness is shipped and runs end to end, but it has not been run against the live model, because no Gemini API key was available while this was built.** The numbers above are therefore empty on purpose. Nothing here is a claimed benchmark result.

What *has* been run, and is reproducible without a key:

```
npm run eval:baseline
answer accuracy    50.0%   (10/20 answerable questions)
citation accuracy  45.0%   (9/20 answerable questions)
refusal rate        0.0%   (0/5 unanswerable questions)
```

Those are a **retrieval baseline, not the assistant's numbers**: it returns the top passages verbatim and never refuses, which is exactly why its refusal rate is zero. It exists to prove the harness, the scoring and the anchor validation work. The file it writes is `eval/results/baseline.json`, deliberately separate from `latest.json`.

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
eval/questions.json         25 questions, expected facts, citation anchors
eval/run-eval.js            the three scores
```

## Verification status

Verified while building:

- the 15 documents were fetched from the live SEC and IR URLs in the table, and the extraction produced clean, citable text
- the corpus loads, 6,541 sentences are indexed, and retrieval returns on-target passages
- `npm test`: citation resolution, rejection of invented ids, wrong-side rejection, the refusal path, the uncited-answer path, the missing-key 503, and the `no_cited_findings` path all behave as described (all checks pass)
- `npm run eval:baseline` runs all 25 questions, validates every anchor against the corpus, and writes results
- `npm start` serves the UI and the API on port 3000
- the UI was rendered in a headless browser and inspected: the comparison view, the tone-shift block, the citation blocks with their "open source" links, and the answer view all display as intended

Not verified, because there was no API key and no Vercel account in this environment:

- the live Gemini call. The request shape follows the current Interactions API (`POST /v1beta/interactions`, `x-goog-api-key`, `response_format` with a JSON schema), but the first real call has not been made. The stub exercises everything except the network hop.
- an actual Vercel deployment, including that the function bundle resolves `corpus/bundle.js` at runtime.
- the three eval numbers. They need one command and a key: `npm run eval`.
