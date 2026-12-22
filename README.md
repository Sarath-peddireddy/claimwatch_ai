# Claimwatch

Live at [claimwatchai.vercel.app](https://claimwatchai.vercel.app)

Claimwatch compares the forward guidance in a company's 10-Q and earnings press release with what management said on the earnings call. Every finding cites the exact sentence it came from. When the documents don't support an answer, it refuses.

**Corpus:** one quarter (Oct–Nov 2026 filings) for AMD, Texas Instruments, Microsoft, American Vanguard and ProPetro. That's 15 documents and 6,495 sentences.

## How it stays honest

- **The model never writes a quote.** It returns sentence ids, and the server resolves each id to the stored sentence. Any id the model wasn't shown is rejected.
- **The app reads recorded results.** Comparisons and answers to 20 fixed questions are stored in `recorded/` with their capture time, so opening the app makes no model call. A model call happens only when you press **Run live** or ask a new question. Microsoft has no recording since its transcript was replaced (see [A bug I found](#a-bug-i-found)).
- **Links land on the figure.** A source link opens the original filing with the cited figure highlighted (HTML documents only; the two PDF transcripts open at the right page).

## Evals

**Headline run: 21 December 2026, `gemini-3.5-flash-lite`.** Movements are scored on the comparisons recorded that day, which are the ones the app serves. Questions are scored on that day's eval run. Microsoft is left out of every model-scored number, because its transcript and labels changed afterwards and it hasn't been rerun. Every number below is k/n with a 95% Wilson interval, from [`eval/results/report.json`](eval/results/report.json) (`npm run eval:report`, 0 model calls).

### What I test

- **Movements: 45 labels.** Each is one guidance item in a company's documents, with its direction (raised, lowered, narrowed, reaffirmed, introduced…), the sides that state it (filed documents, call, or both) and the sentence ids that prove it. There are 10 for AMD, 12 for Microsoft, 6 for TXN, 8 for American Vanguard and 9 for ProPetro. The headline uses the 33 outside Microsoft.
- **Questions: 12.** Six types, each built around one way to be wrong: single-document fact (4), cross-document join (2), wrong period (1), wrong company (1), unanswerable (2) and comparison workflow (2). The headline uses the 9 outside Microsoft.

The labels and questions were written from the source documents, not from model output. Before any model call, `npm run eval:validate` checks every expected sentence, trap number and absent fact against the corpus.

### Results

| Eval | What it checks | Metric | Grader | Result |
| --- | --- | --- | --- | --- |
| Filter recall | Did each label's evidence reach the model, on every side it's on? | labels / 33 | code: candidate ids vs label ids | 28/33 (84.8%, 69.1–93.3) |
| Movement recall | Did the model report the labelled movement? | labels found / 33 | code: metric pattern match | 14/33 (42.4%, 27.2–59.2) |
| Movement precision | Is each reported movement a real one? | matched / reported | code | 14/14 (100%, 78.5–100) |
| Direction accuracy | Right direction on the movements it found? | correct / matched | code | 14/14 (100%, 78.5–100) |
| Citation precision | Does the cited sentence match the label's evidence? | label ids / cited ids | code: id comparison | 22/24 (91.7%, 74.2–97.7) |
| Citation recall | Is each side of each label backed by one of its evidence ids? | sides cited / 51 | code: id comparison | 22/51 (43.1%, 30.5–56.7) |
| Question accuracy | Answerable question: every expected figure, no refusal | correct / answerable | code: regex on the answer | 4/5 (80%, 37.6–96.4) |
| Correct refusal | Wrong-period, wrong-company and unanswerable questions refused | refused / 3 | code: API's refused flag | 3/3 (100%, 43.8–100) |
| Task completion | Question passes every check (facts, anchor sentence, refusal) | passed / 9 | code | 7/9 (77.8%, 45.3–93.7) |
| | Company with every movement strictly right | companies / 4 | code | 0/4 (0%, 0–49.0) |

Every grader is deterministic code, with no model judging a model. All 14 movements it found also had the right direction and sides, so strict recall is 14/33 too. Both citation "misses" in precision cite a different sentence stating the same figure: TXN capex "$2 to $3 billion… the higher end" and ProPetro "$1.4 million to $1.5 million per megawatt".

### Where it fails

**Recall.** Of the 33 labels, 28 reach the model and it reports 14.
- **Shown but not reported (15):** the model saw the evidence and left the item out. It returns two to four items per company where six to ten are labelled. This is the biggest loss.
- **Never reached the model (5):** the candidate filter dropped the sentence.
  - Four times it was the wording: the filter looks for words like "expect" and misses "is expected", "planning", "aiming" and "we're expecting".
  - Once it was the cap: ProPetro's 2027 weighting scored high enough but fell outside the 40 filed sentences sent to the model.
  - On Microsoft's new call the filter also misses "should be", which leaves 4 of its 12 labels never shown.
  - One of the five, TXN capex, was still found through a second sentence on the call stating the same range.

**What I'd fix first:** a prompt that asks for every guidance item, then the filter. Measuring the change costs 5 comparison calls, and it would be reported as a change against 14/33.

### Gates

**Runtime gates.** These run on every response and are tested in `npm test` (`scripts/smoke-test.mjs`):
- **Bad id rejected:** a sentence id the model wasn't shown is dropped.
- **Wrong side rejected:** a call sentence offered as filed evidence, or the reverse, is dropped.
- **No proof, removed:** a finding with no surviving citation is not shown. If none survive, the comparison reports nothing.
- **No citation, refused:** an answer without a verified citation becomes a refusal.

**Release gate.** `npm run eval:gate` (0 calls) fails if any of these happen:
- a quote in a recording or an eval answer isn't the stored sentence word for word;
- a question that must be refused was answered;
- strict recall falls below the saved baseline, 14/33 ([`eval/gate-baseline.json`](eval/gate-baseline.json)).

It passes today. `npm run eval:gate -- --selftest` alters a quote, answers a near-miss question and drops movements in memory, and each check catches its case.

### A bug I found

**The bug.** The stored Microsoft call was the **FY26 Q1** transcript ("revenue was $77.7 billion"), while its press release and 10-Q are **FY27 Q1** ($92.3 billion). The corpus builder pointed at the previous year's page.

**Why the checks missed it.** Every check compared a label with the same company's documents: anchors exist, evidence ids resolve, trap numbers sit where they should. The Microsoft labels had been written from the wrong transcript, so they agreed with it. Nothing compared the three documents with each other.

**The fix.**
- I rebuilt only that transcript; the other 14 documents are byte-identical.
- I added [`scripts/check-periods.mjs`](scripts/check-periods.mjs), which runs in `npm test` and `eval:validate`. The press release must name the 10-Q's quarter end, and the call must restate at least 2 of the press release's headline figures. The old call restates 0 of 7, and the correct calls restate between 4 of 7 and 9 of 17.
- I redrafted Microsoft's labels from the new documents, before any model call on them.

| | Wrong-year call | FY27 Q1 call |
| --- | --- | --- |
| Microsoft labels | 10 | 12 |
| Microsoft filter recall (0 calls) | 10/10 | 8/12 |
| Microsoft strict recall | 6/10, the most correct of any company | not run |
| Strict recall, headline | 20/43 (46.5%, 32.5–61.1), five companies | 14/33 (42.4%, 27.2–59.2), four companies |

On the wrong document, Microsoft supplied 6 of the 20 correct movements, more than any other company.

### What these numbers don't prove

- **Precise rates.** 33 labels and 9 questions give wide intervals: question accuracy 4/5 spans 38–96%.
- **Anything about Microsoft today.** It hasn't been run on the corrected documents.
- **That citing by id reduces hallucination.** A plain model writing its own quotes also invented none (see [EVALS.md](EVALS.md)).
- **That answer prose matches its citations.** The quotes can't be invented, but numbers in the answer text aren't checked against them.
- **Label agreement.** The labels were drafted once from the documents. There's no second labeller and no agreement check.
- **Other models, quarters or companies.**

[EVALS.md](EVALS.md) has the method, the comparison across runs, the ablation, latency and reliability, and every miss.

## Run it

```bash
npm start                                   # http://localhost:3000
npm test                                    # smoke, recorded-cache and same-quarter checks, 0 model calls
npm run eval:validate                       # labels and questions against the corpus, 0 calls
npm run eval:report                         # every number above, 0 calls
npm run eval:gate                           # release gate, 0 calls
node eval/run-eval.js --plan                # which units would run and which carry over
GEMINI_MODEL=gemini-3.5-flash-lite node --env-file=.env eval/run-eval.js   # full run, 18 calls
GEMINI_MODEL=gemini-3.5-flash-lite node --env-file=.env scripts/record-compares.mjs --force
GEMINI_MODEL=gemini-3.5-flash-lite node --env-file=.env scripts/record-asks.mjs
```
