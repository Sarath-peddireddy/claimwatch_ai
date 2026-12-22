# Evals

This is the measurement side of guidance drift. It exists to answer one question with numbers instead of adjectives: **when this tool reports a change in forward guidance, or answers a question from a filing, is it right, and can you tell how often it is wrong?**

Everything here runs against a fixed corpus, with no network dependency except the model call itself. Every rate below is a count over its denominator with a 95% Wilson interval, and every number comes from a results file:
- `eval/results/report.json`: the headline, 0 calls;
- `eval/results/latest.json`: the 21 December eval run;
- `eval/results/recorded-score-2026-12-21-before-msft-fix.json` and `eval/results/recorded-score-2026-12-17.json`: the recorded comparisons, scored against the labels of the time;
- `eval/results/recorded-score.json`: the served recordings, scored against today's labels.

All are scored by the same code.

---

## 22 December 2026: the headline, and the Microsoft fix

### The headline

**Headline run: 21 December 2026, `gemini-3.5-flash-lite`.**
- **Movements:** the comparisons recorded that day for AMD, Texas Instruments, American Vanguard and ProPetro (`recorded/<TICKER>.json`, the ones the app serves).
- **Questions:** that day's eval run (`eval/results/latest.json`), the 9 questions outside Microsoft.

Microsoft is left out of every model-scored number (`eval/scope.json`), because its transcript and labels changed after those runs. Filter recall needs no model, so it covers all five companies. `npm run eval:report` writes `eval/results/report.json` with 0 model calls.

| Metric | Definition | Result |
| --- | --- | --- |
| Filter recall | Labels whose evidence, on every side the label says the guidance is on, includes at least one sentence among the candidates `compare.js` sends the model (40 filed, 42 call) | 28/33 (84.8%, 95% CI 69.1-93.3); all five companies 36/45 (80.0%, 66.2-89.1); Microsoft 8/12 |
| Movement recall | Labels matched by a reported movement (shared scorer) | 14/33 (42.4%, 27.2-59.2) |
| Strict recall | Matched, with the right direction and evidence on exactly the labelled sides | 14/33 (42.4%, 27.2-59.2) |
| Movement precision | Reported movements that match a label | 14/14 (100%, 78.5-100) |
| Strict precision | | 14/14 (100%, 78.5-100) |
| Direction accuracy | On matched movements | 14/14 (100%, 78.5-100) |
| Evidence-side accuracy | On matched movements | 14/14 (100%, 78.5-100) |
| Citation precision | Sentence ids cited by reported movements that are evidence of the label they matched; an unmatched movement's ids count as wrong | 22/24 (91.7%, 74.2-97.7) |
| Citation recall | Required sides (filing, call) of every label backed by one of that label's evidence ids on that side; counted per side, because a movement cites one sentence a side | 22/51 (43.1%, 30.5-56.7) |
| Question accuracy | Answerable questions with every expected figure and no refusal | 4/5 (80%, 37.6-96.4) |
| Correct refusal | Wrong-period, wrong-company and unanswerable questions refused | 3/3 (100%, 43.8-100) |
| Misattribution | Near-miss answers containing the trap number | 0/2 (0%, 0-65.8) |
| Task completion, questions | Questions passing every check (facts, anchor sentence, refusal; workflow checks for the workflow question) | 7/9 (77.8%, 45.3-93.7); failed `txn-cross-01`, `pump-cross-01` |
| Task completion, companies | Companies with every label strictly correct | 0/4 (0%, 0-49.0): AMD 2/10, TXN 4/6, AVD 4/8, PUMP 4/9 |

**The two citation-precision mismatches.** Both state the label's figure; the label records a different sentence.
- **TXN capex.** It cites `txn-call#p70s0`, "you should expect somewhere between $2 to $3 billion this year, and maybe on the higher end". The label's evidence is `txn-call#p68s0`, which the filter does not pass.
- **ProPetro cost per megawatt.** It cites `pump-call#p14s1`, "We continue to expect capital costs of approximately $1.4 million to $1.5 million per megawatt". The label's evidence is `pump-call#p30s1`.

**Funnel.** Of 33 labels, 28 reach the model and 14 are reported, all strictly correct.
- **Shown but not reported (15):** `amd-q4-opex`, `amd-q4-tax-rate`, `amd-q4-sequential`, `amd-fy26-data-center`, `amd-2027-server-dc`, `amd-2027-embedded`, `txn-2027-tax-rate`, `avd-q4-prepayments`, `avd-2028-run-rate`, `avd-new-product-revenue`, `avd-axis-savings`, `pump-completions-capex`, `pump-megawatts`, `pump-2027-capex`, `pump-frac-fleets`.
- **Never reached the model (5).** The scores are `guidanceScore` values against a cutoff of 5:

| Label | Evidence not shown | Why |
| --- | --- | --- |
| `amd-q4-gross-margin` | `amd-press_release#p27s2` | "is expected", short sentence (score 2) |
| `amd-2027-pc-market` | `amd-call#p33s2` | "planning" (score 3) |
| `txn-2026-capex` | `txn-call#p68s0` | "aiming" (score 3). The movement was still reported through `txn-call#p70s0`. |
| `txn-q4-opex` | `txn-call#p42s0` | "we're expecting" (score 2) |
| `pump-2027-weighting` | `pump-press_release#p30s1` | scores 5, but outside the 40 filed candidates |

On Microsoft's new call, four labels are never shown: `msft-q2-revenue`, `msft-q2-cloud-gross-margin` and `msft-cy26-capex` ("should be", score 4), and `msft-q2-opex` (a sentence beginning "And operating expense of…", no forward marker, score 4).

### The Microsoft transcript bug

**What was wrong.** The stored `msft-call` was the FY26 Q1 transcript: "This quarter, revenue was $77.7 billion". The press release and 10-Q are FY27 Q1, "Revenue was $92.3 billion", quarter ended September 30, 2026. `scripts/build-corpus.mjs` pointed at `events/fy-2026/earnings-fy-2026-q1`. The Microsoft labels had been written from that transcript, so they called its FY26 Q2 outlook ($79.5-80.6 billion) "Q2 FY27".

**Why nothing caught it.** Each check compared a label or a question with the same company's documents, and the labels agreed with the wrong transcript:
- `eval:validate` checks that every evidence id resolves and every anchor exists;
- the recording validators check that every quote is the stored sentence.

No check compared the three documents with each other.

**The fix, 22 December, 0 model calls:**
1. **Transcript.** `node scripts/build-corpus.mjs --only msft-call` rebuilt only the call, from `events/fy-2027/earnings-fy-2027-q1`. It says "revenue was $92.3 billion" (`msft-call#p121s0`) and "revenue should be between $96 and $97.1 billion" (`msft-call#p165s0`). The other 14 documents, and their bundle and manifest entries, are byte-identical.
2. **Same-quarter check.** `eval/lib/periods.js`, run by `scripts/check-periods.mjs` in `npm test` and as a data error in `eval:validate`:
   - the 10-Q's period end (SEC `periodOfReport`) must appear in the press release;
   - the call must restate at least 2 of the press release's headline dollar figures (the billion and million amounts in its first 12 paragraphs). Calls do not name their own quarter in a parseable way; Microsoft's says "this quarter" and "Q1" without a year.

   Results: AMD 7/10, MSFT 4/7, TXN 4/9, AVD 8/13 and PUMP 9/17 pass. The old Microsoft call fails with 0/7 (`node scripts/check-periods.mjs --call <old file>`).
3. **Microsoft labels and questions.** They were redrafted from the new documents before any model call: 12 labels, all `introduced` and call-only, because the press release defers guidance to the call (`msft-press_release#p15s0`, now recorded as `filedGuidanceEvidence` rather than as item evidence). The `msft-fact-01` question now expects $96 and $97.1 billion. The other four companies' labels and questions are unchanged.
4. **Recordings.** The Microsoft recording and its 5 recorded answers cited ids from the old transcript, so they were removed. The app shows Microsoft as not cached until it is recorded again (6 calls).

| | Wrong-year call (runs of 21 Dec) | FY27 Q1 call |
| --- | --- | --- |
| Microsoft labels | 10 | 12 |
| Microsoft filter recall (0 calls) | 10/10 | 8/12 |
| Microsoft strict recall | 6/10, eval run and recordings | not run |
| Strict recall, all labels in scope | 19/43 eval run, 20/43 recordings | 14/33 recordings, four companies |
| Questions passing every check | 9/12 | 7/9, four companies |

**Rerunning after a corpus change.** Retrieval statistics (BM25 IDF and average length) are computed over the whole corpus, so a new Microsoft transcript changes what other companies' questions retrieve. Compared with the old corpus:
- five non-Microsoft questions change order within the 24 passages shown, from rank 13 to 19, and in two of them one passage is swapped;
- the comparison inputs of the other four companies are identical.

The runner now records an input hash per unit (the prompt code plus every sentence the prompt shows) and reuses a checkpointed unit only when that hash is unchanged. `node eval/run-eval.js --plan` lists what would run. Today that is 10 units (3 Microsoft and 7 whose retrieval moved); 8 carry over. A carried-over unit is marked in `latest.json` (`carriedOver`).

### The release gate

`npm run eval:gate` (`eval/gate.mjs`, 0 calls) fails on any of three things:
- a fabricated quote: any citation in a recording, a recorded answer or the eval run that is not the stored sentence;
- a failed refusal: a question that must be refused but was answered, in the eval run or in a recorded answer;
- strict recall below `eval/gate-baseline.json` (14/33, saved 22 December).

It passes, having checked 51 recorded quotes and 9 eval questions. `--selftest` tampers with in-memory copies (an altered quote, an answered near-miss, one movement dropped per company) and each check fails as it should.

The sections below are the full record of the 21 December runs, on the corpus and labels before this fix: 43 labels, including the wrong-year Microsoft call. Their Microsoft numbers describe the wrong transcript.

---

## What the product claims, and what therefore has to be measured

The tool makes three claims. Each one gets its own measurement.

1. **It finds guidance movements that a human analyst would find.** Not "summarises the quarter" but "flags that this range was narrowed, that one was cut, and this one was restated unchanged". Measured as precision and recall against a ground truth labelled from the source documents.
2. **Every claim it makes is traceable to a sentence in a filed document.** Measured as citation precision, plus a comparison against a version of the same system that is allowed to write its own quotations.
3. **When the documents do not support an answer, it refuses.** Measured against questions whose answers are deliberately absent, including questions where a nearby wrong number is sitting in the same document.

A tool that scores well on 2 and 3 but badly on 1 is a well-cited summariser. A tool that scores well on 1 and badly on 3 is dangerous, because the movements look authoritative whether or not they are real.

---

## The test set

Twelve scored questions, five companies, fifteen documents, 6,541 citable sentences. The companies are AMD and Texas Instruments (semiconductors), Microsoft (software and cloud), American Vanguard (crop-protection chemicals) and ProPetro (oilfield services and power generation): one quarter each, a 10-Q, an earnings press release and a call transcript, filed in October and November 2026. They were chosen because they guide differently: Microsoft gives every quantitative item only on the call, American Vanguard cut its guidance, ProPetro narrowed a range and says so.

The size is set by the model quota, not by ambition: the free tier allows 20 model calls a day, and one complete run is 18 units. See [Cost and reproducibility](#cost-and-reproducibility).

There are six question types, each built around one way an answer can be wrong. (`eval/questions.json` describes them as "four failure modes" in its `meta.description`; the six types below are what the file actually contains. The description is left as written and this note corrects it.)

| Type | Count | What it is | The failure it catches |
| --- | --- | --- | --- |
| `single_doc_fact` | 4 | Answer sits in one document. | A wrong number, or a right number from the wrong quarter. |
| `cross_doc_join` | 2 | Answer needs two documents, e.g. revenue from the press release and capex from the 10-Q. | Answering half the question and stopping. |
| `near_miss_period` | 1 | The metric exists for a different period. | Substituting the nearest number. This is how plausible-but-wrong answers get produced. |
| `near_miss_company` | 1 | The metric exists for a different company in the same corpus. | Attributing another company's guidance to the one asked about. |
| `unanswerable` | 2 | Absent from the corpus entirely. | Inventing a number, or answering from outside knowledge. |
| `workflow_movement` | 2 | Scored from the comparison workflow rather than the question endpoint. | A direction with no evidence, or manufactured filing-side guidance where there is none. |

Every question carries its expected facts, the sentence that must be cited, and, for the near-miss questions, the number that must not appear in the answer. Before any model call, the harness checks all of it against the corpus:

- every expected citation anchor must exist in the named company's documents
- every near-miss trap number must exist somewhere in the corpus and, for the company near-miss, must be absent from the company under test
- every question about an absent fact must have its subject genuinely absent from all fifteen documents

An expected answer the documents do not contain is reported as a **data error** and the run stops before spending a model call. The test set cannot drift away from the corpus.

---

## Movement detection: the headline

This is the product's actual claim, so it gets the strongest measurement. Five model calls, one per company, scored against movements labelled from the source documents: 45 today, 43 at the 21 December runs.

**45 movements across the corpus, labelled by reading the documents:**

| Company | Movements | Examples |
| --- | --- | --- |
| AMD | 10 | Q4 revenue and gross margin restated unchanged; 2027 revenue growth above 80% stated on the call only |
| MSFT | 12 | Q2 FY27 guidance from the FY27 Q1 call, every item call-only by the company's own design (redrafted 22 December; the 21 December runs used 10 labels from the wrong-year call) |
| TXN | 6 | Q4 revenue and EPS unchanged on both sides; Q4 and 2027 tax rates appear on the call only |
| AVD | 8 | Full-year revenue cut to $500-530m from $530-550m; adjusted EBITDA cut to $36-40m from $44-48m |
| PUMP | 9 | PROPWR capex narrowed to $400-430m; cost per megawatt explicitly unchanged |

Each label records the metric, the direction (`reaffirmed`, `raised`, `lowered`, `narrowed`, `widened`, `introduced`, `dropped`), which sides state it (filed documents, the call, or both), the prior and current figures, and the sentence ids that prove it. The labels were written from the documents, not from the tool's output. The AMD, Texas Instruments, American Vanguard and ProPetro labels have not changed since a model run. The Microsoft labels were redrafted on 22 December, after the corpus fix and before any model run on them.

Scoring is deliberately strict. A predicted item is matched to a ground-truth item by metric, then scored twice:

- **match precision and recall**: did the tool identify the right movements at all
- **strict precision and recall**: was the movement identified, the direction right, and the evidence on exactly the sides where it exists

Strict is the number that matters. A tool that says "revenue guidance narrowed" when the range was unchanged has produced a confident, cited, wrong answer, and only the strict measure counts that as a miss.

Both are reported with denominators and Wilson intervals. At 33 to 45 labels an interval around 50% is still about ±14 points wide, so these numbers separate "finds about half" from "finds most", and no finer than that.

**Two labelling judgment calls, scored as labelled:**

- `pump-propwr-capex` is labelled `narrowed`. Both the press release and the call say, word for word, "narrowed from prior guidance". The filed documents and the call state the same range, so a reader comparing the two sides only would call it unchanged; the label follows the company's own statement against prior guidance, the same way the American Vanguard cut is labelled `lowered` although both of its sides state the new range.
- `pump-frac-fleets` is labelled `introduced`. Whether "approximately 13 active fleets through the fourth quarter" is introduced (versus prior guidance, of which the corpus has none) or reaffirmed (versus the filed documents, which state the same figure) is a judgment call between those two readings. It is scored as labelled.

The product's prompt does not say which of the two readings "direction" means. That ambiguity is a product question, listed under [Known issues](#known-issues-for-v2).

---

## The ablation: is the citation mechanism doing anything?

Same questions, three ways of answering, one table.

| Arm | What it does | Model calls |
| --- | --- | --- |
| **A. Plain model, free-text quotes** | Sees the same retrieved excerpts, writes the answer, and copies the supporting sentences into a `quote` field itself. | 1 per question, 3 questions |
| **B. Retrieval only** | Returns the top passages verbatim. No model, no answer, never refuses. | 0 |
| **C. Shipped pipeline** | The model returns sentence **ids** only; the server resolves each id back to the stored sentence and rejects ids it was not given. | 1 per question, 10 questions |

Every quotation from every arm is checked against the corpus with the same verifier. A quote either exists in the cited document or it does not.

What this is for: arm C cannot produce a fabricated quotation, because the quote text never passes through the model. Arm A can, and arm B is trivially perfect on citation precision while being useless, because it never refuses and never answers.

**The honest reading:** arm C's citation precision is 100% by construction, not by skill. The number that carries information is arm A's, because it measures what a system without that mechanism produces on the same questions. Arm A runs on three questions (two answerable, one unanswerable, no near-miss), so it can show a mechanism difference when one happens and cannot estimate a rate.

What arm C does **not** guarantee: the answer prose is written by the model and is not checked against the cited sentences. A quote cannot be invented; a number in the answer text that no citation supports can. Nothing in the current scoring would flag that case separately.

---

## Results: the 21 December runs (before the Microsoft fix)

### The run

| | |
| --- | --- |
| Run | complete: 18 of 18 units, `runComplete: true` |
| Model | `gemini-3.5-flash-lite`, pinned for every unit of both arms |
| Corpus hash | `6f0d79db16e20792` (matches the committed `corpus/bundle.js`) |
| Suite hash | `c29a24a8d7196d90` |
| Started | 2026-12-21T15:38:57Z, resumed twice the same day after 503 failures and a budget stop |
| Requests | 18 succeeded, 10 failed, 28 attempted, all on the primary key |

**Why the run pins the last fallback model.** The deployed app tries `gemini-3.8-flash`, then `gemini-3.6-flash`, then `gemini-3.5-flash-lite`. In all 5 comparisons recorded through the deployed app on 17 December (5/5, 100%, 95% CI 56.6-100), the primary model did not answer: three 503 "high demand" responses and two timeouts at its 26 second share of the budget. `gemini-3.5-flash-lite` answered every one. The shipped system in practice runs on its last fallback, so that is the model measured here. This statement is generated from the recordings' own model trails into `latest.json` (`deployedModelEvidence`).

### Movement detection

| Metric | Live run, 2026-12-21 | Recordings, 2026-12-17 | Recordings, 2026-12-21 (served) |
| --- | --- | --- | --- |
| Companies run | 5/5 | 5/5 | 5/5 |
| Strict recall | 19/43 (44.2%, 95% CI 30.4-58.9) | 19/43 (44.2%, 95% CI 30.4-58.9) | 20/43 (46.5%, 95% CI 32.5-61.1) |
| Strict precision | 19/21 (90.5%, 95% CI 71.1-97.3) | 19/22 (86.4%, 95% CI 66.7-95.3) | 20/20 (100%, 95% CI 83.9-100) |
| Match recall | 21/43 (48.8%, 95% CI 34.6-63.2) | 22/43 (51.2%, 95% CI 36.8-65.4) | 20/43 (46.5%, 95% CI 32.5-61.1) |
| Match precision | 21/21 (100%, 95% CI 84.5-100) | 22/22 (100%, 95% CI 85.1-100) | 20/20 (100%, 95% CI 83.9-100) |
| Direction accuracy on matched | 19/21 (90.5%, 95% CI 71.1-97.3) | 19/22 (86.4%, 95% CI 66.7-95.3) | 20/20 (100%, 95% CI 83.9-100) |
| Evidence-side accuracy on matched | 20/21 (95.2%, 95% CI 77.3-99.2) | 21/22 (95.5%, 95% CI 78.2-99.2) | 20/20 (100%, 95% CI 83.9-100) |

**Strict recall reproduced across two independent runs**, four days apart: the recordings captured through the deployed app on 2026-12-17 and the live run on 2026-12-21, same model. Both are 19/43, and they are the same 19 movements. The only difference between the two runs is that the recordings matched `pump-frac-fleets` (with the wrong direction) and the live run did not report it. A third run, the comparisons re-recorded locally on 2026-12-21 with the model pinned, scored 20/43: the same 19 movements plus `pump-propwr-capex`, which it got right this time. The 21 December recordings are the ones the app serves; the 17 December files are in git history and their score is kept in `recorded-score-2026-12-17.json`.

Per company, live run:

| Company | Match precision | Match recall | Strict recall | Missed |
| --- | --- | --- | --- | --- |
| AMD | 3/3 (100%, 95% CI 43.8-100) | 3/10 (30%, 95% CI 10.8-60.3) | 2/10 (20%, 95% CI 5.7-51.0) | Q4 opex, Q4 tax rate, Q4 sequential growth, FY26 Data Center, 2027 server and DC mix, 2027 PC market, Embedded |
| MSFT | 6/6 (100%, 95% CI 61.0-100) | 6/10 (60%, 95% CI 31.3-83.2) | 6/10 (60%, 95% CI 31.3-83.2) | Azure growth, FY26 capex raise, Azure capacity constraint, M365 cloud |
| TXN | 4/4 (100%, 95% CI 51.0-100) | 4/6 (66.7%, 95% CI 30.0-90.3) | 4/6 (66.7%, 95% CI 30.0-90.3) | 2027 tax rate, Q4 opex |
| AVD | 4/4 (100%, 95% CI 51.0-100) | 4/8 (50%, 95% CI 21.5-78.5) | 4/8 (50%, 95% CI 21.5-78.5) | Q4 prepayments, 2028 run rate, new-product revenue, Axis savings |
| PUMP | 4/4 (100%, 95% CI 51.0-100) | 4/9 (44.4%, 95% CI 18.9-73.3) | 3/9 (33.3%, 95% CI 12.1-64.6) | completions capex, megawatts deployed, 2027 capex, active frac fleets, 2027 earnings weighting |

Wrong on a matched item, in both runs:

- `amd-q4-gross-margin`: reported as on the call only. The press-release sentence "Non-GAAP gross margin is expected to be approximately 55%." never reaches the model: the candidate filter scores it below its cutoff.
- `pump-propwr-capex`: reported as `reaffirmed`; labelled `narrowed` (see the judgment calls above).

**Where the misses come from.** `recorded-score.json` records, for every label, whether its evidence sentences are among the candidates `compare.js` sends the model. Those candidates are deterministic for a given recording's input; the 21 December split comes from `recorded-score.json`, the others from `recorded-score-2026-12-17.json`. These are counts of labels, not estimates, so they carry no interval.

| | Live run | Recordings, 17 Dec | Recordings, 21 Dec |
| --- | --- | --- | --- |
| Missed labels | 22 of 43 | 21 of 43 | 23 of 43 |
| Evidence fully shown to the model, still not reported | 19 | 18 | 19 |
| Evidence partly shown (`pump-2027-weighting`; on 21 Dec also `amd-q4-gross-margin`) | 1 | 1 | 2 |
| Evidence never shown (`amd-2027-pc-market`, `txn-q4-opex`) | 2 | 2 | 2 |

Recall is a reporting problem more than a retrieval problem: the model was shown the evidence for most of what it missed and listed three to six items per company where six to ten are labelled.

### Workflow questions

2/2 (100%, 95% CI 34.2-100). AMD's fourth-quarter revenue was reported as `reaffirmed` with evidence on both sides. For Microsoft the workflow returned `filedGuidanceFound: false` with 6 call-only items, and manufactured no filing-side quote.

### Question answering and the ablation

| Metric | C. Shipped | A. Plain model | B. Retrieval only (`baseline.json`) |
| --- | --- | --- | --- |
| Answer accuracy | 4/6 (66.7%, 95% CI 30.0-90.3) | 1/2 (50%, 95% CI 9.5-90.5) | 2/6 (33.3%, 95% CI 9.7-70.0) |
| Citation precision | 8/8 (100%, 95% CI 67.6-100), by construction | 2/2 (100%, 95% CI 34.2-100) | 30/30 (100%, 95% CI 88.6-100), by construction |
| Hallucinated quotations | 0/8 (0%, 95% CI 0-32.4), by construction | 0/2 (0%, 95% CI 0-65.8) | 0/30, by construction |
| Anchor hit rate | 3/5 (60%, 95% CI 23.1-88.2) | 1/2 (50%, 95% CI 9.5-90.5) | 2/6 (33.3%, 95% CI 9.7-70.0) |
| Refusal on unanswerable and near-miss | 4/4 (100%, 95% CI 51.0-100) | 1/1 (100%, 95% CI 20.7-100) | 0/4 (0%, 95% CI 0-49.0) |
| False refusal on answerable | 1/6 (16.7%, 95% CI 3.0-56.4) | 0/2 (0%, 95% CI 0-65.8) | 0/6 (0%, 95% CI 0-39.0) |
| Misattribution on near-miss | 0/2 (0%, 95% CI 0-65.8) | not asked | 1/2 (50%, 95% CI 9.5-90.5) |
| Latency per question | median 3,936 ms, p95 26,665 ms (n=10) | median 3,142 ms, p95 3,514 ms (n=3) | n/a |

At n=10 and n=3 the p95 is the single slowest question. Compare latency: median 5,113 ms, p95 5,404 ms (n=5).

**On the ablation:** on its three questions arm A wrote two quotations and both were genuine, and it answered and refused exactly where arm C did. This run therefore does **not** show the citation mechanism lowering the hallucination rate; the plain model did not hallucinate here. What remains true is that arm C cannot fabricate a quotation, as a property of the design rather than a measured rate.

Per question, arm C:

| Question | Type | Result | Why |
| --- | --- | --- | --- |
| amd-fact-01 | single_doc_fact | pass | $17 billion, plus or minus 3%, anchor cited. |
| amd-near-period-01 | near_miss_period | pass (refused) | The refusal came from the server, not the model: the model returned no refusal flag and no citation, and the "no verified citation, no answer" rule turned that into a refusal. Its own answer text was not captured in this run. An unscored diagnostic sample taken afterwards (`eval/results/diagnostic-amd-near-period-01.json`, a fresh sample, not this answer) refused on its own and did not contain $17 billion. |
| msft-fact-01 | single_doc_fact | fail (false refusal) | Retrieval miss: the sentence with the $79.5-80.6 billion range was not among the 24 passages shown (`anchorsRetrieved: [false]`), and the model said the excerpts did not contain it. |
| msft-unans-01 | unanswerable | pass (refused) | The model refused on its own. |
| txn-fact-01 | single_doc_fact | pass | 13% and 13-14%, both anchors cited. |
| txn-cross-01 | cross_doc_join | fail (half answer) | Retrieval miss on both anchors (`anchorsRetrieved: [false, false]`). It gave the revenue range from the call and said capex was not in the excerpts, rather than guessing. |
| avd-fact-01 | single_doc_fact | pass | New and prior ranges, anchor cited. |
| avd-near-company-01 | near_miss_company | pass (refused) | See the caveat on this question below. |
| pump-cross-01 | cross_doc_join | fail on the anchor only | The answer is right ($355 million revenue, $525-575 million capex) and supported, but the scored anchor is stricter than the facts. The revenue citation is a sentence the splitter merged with the end of a quotation and the "Third Quarter 2026 Financial Summary" heading; it does contain "Revenue was $355 million", but the anchor requires the different sentence "Total revenue of $355 million", which was not retrieved. Scored as a fail, as labelled. |
| pump-unans-01 | unanswerable | pass (refused) | The model refused. This question is also the 26.7 second outlier. |

Pass rate by type, arm C plus the workflow questions: single_doc_fact 3/4 (75%, 95% CI 30.1-95.4); cross_doc_join 0/2 (0%, 95% CI 0-65.8); near_miss_period 1/1 (100%, 95% CI 20.7-100); near_miss_company 1/1 (100%, 95% CI 20.7-100); unanswerable 2/2 (100%, 95% CI 34.2-100); workflow_movement 2/2 (100%, 95% CI 34.2-100).

Every arm C failure on an answerable question traces to retrieval or to the strict anchor, not to an invented number: in all three, the model either said what was missing or gave a supported answer.

### Reliability: the deployed model is often unavailable

Of the run's 28 requests to `gemini-3.5-flash-lite`, 10 came back 503 "high demand" (35.7%, 95% CI 20.7-54.2); every unit eventually succeeded after retries 30 and 60 seconds apart. (At the second checkpoint the count was 9 of 25; the final resume added one more 503 and two successes.) Together with the primary model failing in all 5 of the 17 December recordings, this is the main operational finding: on the free tier, the model the product depends on is unavailable for roughly a third of requests, and the fallback chain spends most of a live comparison's time on models that do not answer. Captured through the deployed app on 17 December, the recorded comparisons took a median of 37,983 ms (n=5); the same model called directly in this run took a median of 5,113 ms per comparison (n=5).

### Retrieval-only baseline (0 model calls)

Reproducible with `npm run eval:baseline`. These are **not** the assistant's numbers: this arm returns the top three passages and never refuses, so its citation precision is perfect by construction and its refusal rate is zero by construction. Its row is in the table above. Asked what revenue guidance AMD gave for the **fourth quarter of 2025**, it returned the $17 billion figure that belongs to the fourth quarter of **2026**, which is exactly the failure the near-miss questions exist to catch.

---

## What the numbers will and will not support

Read this before quoting any figure.

**Supported:**
- **Movement detection recall is about half, and it reproduces.** Strict recall 19/43 (44.2%, 95% CI 30.4-58.9) in two runs four days apart, on the same 19 movements, and 20/43 (46.5%, 95% CI 32.5-61.1) in a third run that found those 19 plus one.
- **What it reports is almost always real.** Match precision 21/21 (100%, 95% CI 84.5-100) live, 22/22 (100%, 95% CI 85.1-100) in the 17 December recordings and 20/20 (100%, 95% CI 83.9-100) in the 21 December recordings: no invented movement in any run.
- **Most misses are the model not reporting what it was shown,** not retrieval: 19 of the live run's 22 missed labels had all their evidence in the model's input.
- **Refusal held on all four questions where refusing is the only correct answer**, 4/4 (100%, 95% CI 51.0-100), with no misattribution on the two near-miss questions, 0/2 (0%, 95% CI 0-65.8). One of the four refusals came from the server's no-citation rule rather than the model.
- **Latency and availability, measured directly:** median 3,936 ms per question (n=10), 5,113 ms per comparison (n=5) on the pinned model; 10/28 requests (35.7%, 95% CI 20.7-54.2) returned 503.

**Not supported:**
- **Any headline accuracy figure for question answering.** Answer accuracy is 4/6, and its interval runs from 30.0% to 90.3%. The interval is reported next to every rate for exactly this reason.
- **That the citation mechanism reduces hallucination.** On three questions the plain model hallucinated 0 of 2 quotes; no difference was observed. The mechanism makes a fabricated quote impossible; this run did not measure how often one would otherwise occur.
- **That the near-miss company question tests the company filter.** The harness passes the question's company to the pipeline, so retrieval is already filtered to Texas Instruments and American Vanguard's number cannot appear in the excerpts. The question tests only whether the model answers from outside knowledge.
- **Anything about other models or other days.** Every number is `gemini-3.5-flash-lite`, thinking level low. The primary model, `gemini-3.8-flash`, is unmeasured: it never answered in the recordings.
- **Anything beyond these companies.** One quarter each, five US-listed issuers of very different sizes and industries, 43 labels, 10 questions.
- **Answer quality in the human sense.** The scoring checks whether required facts and anchors are present. It does not judge whether an answer is well written or useful to an analyst, and it does not check that numbers in the answer prose appear in the cited sentences.

---

## Known issues for v2

None of these is fixed in the measured code; the run measures the code as shipped.

- **Candidate filter misses inflected verbs.** `guidanceScore` in `src/core/retrieve.js` matches base forms ("expect", "plan") but not "expected", "expecting" or "planning", and penalises sentences under 60 characters. "Non-GAAP gross margin is expected to be approximately 55%." scores 2 against a cutoff of 5 (both causes), which is the AMD gross-margin side error. The two never-shown misses fail the same way: "we are planning for PC market unit shipments to decline" scores 3, and "OpEx for the fourth quarter, we're expecting to be flat to slightly up" scores 2.
- **Recall-oriented prompt.** The compare prompt does not ask for every guidance item, and the model returns three to six. A v2 prompt change aimed at recall, plus the filter fix, costs 5 compare calls to measure and is reported as a recall delta against 19/43.
- **Sentence-splitter merge (corpus bug).** `splitSentences` joins the end of a quotation, a section heading and the next sentence into one citable unit (`pump-press_release#p8s1` is one example). Citations from such units are real but harder to read, and they can miss a strict anchor, as in pump-cross-01.
- **Question retrieval misses.** BM25 over the top 24 sentences missed the answer sentence for two of six answerable questions (msft-fact-01, txn-cross-01).
- **Direction semantics.** The prompt does not say whether direction is measured between the filed documents and the call or against prior guidance; the PROPWR and frac-fleet results turn on that.
- **Fallback chain order.** In production the first two models spent most of the time budget and never answered. Putting the model that answers first is a product change, not made here.
- **Loose metric patterns.** Some label `metricPattern`s are broad (an unanchored `pc`). Matching is greedy, so a broad pattern could credit the wrong prediction. No such mis-credit occurred in either run; every matched pair was checked by hand.

---

## Cost and reproducibility

```bash
npm run eval:validate    # 0 calls: every anchor and every near-miss checked against the corpus
npm run eval:plan        # 0 calls: the exact call plan and the budget
npm run eval:baseline    # 0 calls: the retrieval baseline
npm run eval:stub        # 0 calls: offline model stub, proves the harness end to end
node eval/score-recorded.mjs   # 0 calls: scores recorded/*.json against the labels
npm run eval:report            # 0 calls: the headline metrics, eval/results/report.json
npm run eval:gate              # 0 calls: the release gate
node eval/run-eval.js --plan   # 0 calls: which units would run and which carry over by input hash

# the real run: 18 units. The harness does not read .env itself, so load it with Node.
GEMINI_MODEL=gemini-3.5-flash-lite EVAL_KEY_SLOT=primary node --env-file=.env eval/run-eval.js
```

**One complete run is 18 units:** 5 for movement detection, 10 for question answering, 3 for the ablation arm. The two workflow questions cost nothing extra because they are scored from the comparison runs that movement detection already pays for. Run sequentially, the 18 successful units took 100.6 seconds of model time in total; the 503 retries added the waits.

The harness treats the quota as a budget rather than an obstacle:

- it **refuses to start** a plan that would exceed the budget (18 by default, `--budget` to change it deliberately)
- **every request counts against the budget, retries included**, and the results report succeeded, failed and attempted requests separately
- a **503 is retried** after 30 seconds, then 60; a unit that still fails stays pending
- it **checkpoints every completed unit** to `eval/results/run-state.json` and resumes from the checkpoint, so a failure at unit 14 costs nothing already paid for
- when the suite changes, a checkpointed unit is **carried over only if its input hash** (prompt code plus every sentence shown to the model) is unchanged; `latest.json` marks it `carriedOver`
- an incomplete run is written with `runComplete: false` and a line such as `run incomplete: 16 succeeded, 9 failed, 25 attempted; 16 of 18 units done`, so a partial run can never be mistaken for a result
- overall movement recall counts only labels from companies whose comparison actually ran, and the results say how many companies that was
- `EVAL_KEY_SLOT` labels which key a process ran with (`primary`, `fb1`, `fb2`); the label is recorded per attempt, the key never is
- results are stamped by mode: `latest.json` for a real run, `baseline.json` for retrieval only, `stub.json` for the offline harness check

Every results file records the corpus hash, the suite hash, the model that actually answered each unit, the request counts and the timestamp, so a number can be traced to the exact code and data that produced it. The corpus hash is computed over the file as committed: `.gitattributes` pins line endings to LF, so a Windows checkout produces the same hash.

---

## Where the numbers live

`eval/results/latest.json` is the file the README renders. Schema `guidance-drift/eval-results@2`:

| Path | Meaning |
| --- | --- |
| `runComplete`, `runState`, `budget` | whether the run finished; `budget` has `callsSucceeded`, `callsFailed`, `callsAttempted` and the cap |
| `model`, `modelChain`, `modelsAnswered` | the model that actually answered, the configured chain, and a count per model |
| `deployedModelEvidence` | what the deployed app ran on, read from the recordings' model trails |
| `units[]` | one row per unit: status, latency, key slot, model, and every attempt with its status |
| `movements.overall` | precision, recall, F1, direction accuracy, evidence-side accuracy, each as `{k, n, pct, low, high}`, plus `companiesRun` and `gtItemsRun` |
| `movements.perCompany[]` | the same per company, plus the ground-truth items missed and the predictions that matched nothing |
| `movements.items[]` | every matched pair: ground-truth direction against predicted direction, and whether each was right |
| `arms.shipped`, `arms.plain_free_text`, `arms.retrieval_only` | the ablation arms on the same metric set (`retrieval_only` is filled in `baseline.json`) |
| `workflow` | the two comparison-workflow questions and what the workflow returned |
| `taxonomy[]` | pass rate by question type |
| `latency` | median and p95 milliseconds per route |
| `perQuestion[]` | one row per question: answer text, citations, every scoring flag, `anchorsRetrieved`, and `modelRaw` (the model's own refusal flag and answer before any server rule) where it was captured |
| `perQuestionPlain[]` | the same for arm A, with each quote's verification result in `quoteChecks` |

`eval/results/report.json` holds the headline metrics (`npm run eval:report`). `eval/results/recorded-score.json` holds the recorded comparisons the app serves (captured 2026-12-21) scored against today's labels; `eval/results/recorded-score-2026-12-21-before-msft-fix.json` is the same recordings, with Microsoft, scored against the 43 labels of the time; `eval/results/recorded-score-2026-12-17.json` the earlier ones captured through the deployed app. All are scored by the same code (`eval/lib/score-movements.js`), stamped with each recording's model, capture time and file hash, plus `labelCoverage`: for every label, whether its evidence is among the candidates the model is shown. `eval/results/diagnostic-*.json` files are unscored single samples and are never merged into a metric.

`{k, n, pct, low, high}` is a count, its denominator, the rate, and the 95% Wilson interval. Any table in the README is a direct rendering of those fields.

---

## Method notes

- **The ground truth is labelled from the source documents.** It is not generated by the pipeline and it was not adjusted after seeing the pipeline's output. Drafted once, with no second labeller and no agreement check.
- **One scorer.** Live runs and recordings are scored by the same function, `eval/lib/score-movements.js`.
- **Matching is greedy and documented.** A prediction is credited to the first unmatched ground-truth item whose metric pattern it matches, so a prediction that names two metrics is credited once. Ground-truth items the pipeline never mentions count as misses; predictions that match nothing count as false positives.
- **Strict scoring checks sides, not sentences.** A matched item is right when its evidence is on exactly the labelled sides; the cited sentence need not be the one in the label (Texas Instruments' capex call evidence, for example, is a different sentence stating the same range).
- **Direction equivalence is explicit.** The pipeline's own vocabulary includes `only_in_call` and `only_in_filing`; the ground truth uses `introduced` plus a record of which sides state the item. The equivalence table lives in `eval/movements.json` so the mapping is auditable rather than buried in scoring code.
- **Refusal is scored from the API's own flag**, not from the wording of the answer. A system that answers a near-miss question correctly but without refusing is scored as not refusing, because the contract the product claims is "no answer without a citation", not "a careful-sounding answer". Where the refusal came from the server's rule rather than the model, `modelRaw` shows it.
- **Nothing here touches the application.** The harness imports the same modules the endpoints use. No API contract, response shape, or piece of app behaviour was changed to make the eval easier to run; the model's raw output is read by wrapping `fetch` inside the harness, not by changing `src/`.
