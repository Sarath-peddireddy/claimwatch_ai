# Evals

This is the measurement side of guidance drift. It exists to answer one question with numbers instead of adjectives: **when this tool reports a change in forward guidance, or answers a question from a filing, is it right, and can you tell how often it is wrong?**

Everything here runs from one command against a fixed corpus, with no network dependency except the model call itself.

---

## What the product claims, and what therefore has to be measured

The tool makes three claims. Each one gets its own measurement.

1. **It finds guidance movements that a human analyst would find.** Not "summarises the quarter" but "flags that this range was narrowed, that one was cut, and this one was restated unchanged". Measured as precision and recall against a hand-labelled ground truth.
2. **Every claim it makes is traceable to a sentence in a filed document.** Measured as citation precision, plus a comparison against a version of the same system that is allowed to write its own quotations.
3. **When the documents do not support an answer, it refuses.** Measured against questions whose answers are deliberately absent, including questions where a nearby wrong number is sitting in the same document.

A tool that scores well on 2 and 3 but badly on 1 is a well-cited summariser. A tool that scores well on 1 and badly on 3 is dangerous, because the movements look authoritative whether or not they are real.

---

## The test set

Twelve scored questions, five companies, fifteen documents, 6,541 citable sentences. The size is set by the model quota, not by ambition: the free tier allows 20 model calls a day, and one complete run costs 18. See [Cost and reproducibility](#cost-and-reproducibility).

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

This is the product's actual claim, so it gets the strongest measurement. Five model calls, one per company, scored against 43 hand-labelled movements.

**43 movements across the corpus, labelled by reading the documents:**

| Company | Movements | Examples |
| --- | --- | --- |
| AMD | 10 | Q4 revenue and gross margin restated unchanged; 2027 revenue growth above 80% stated on the call only |
| MSFT | 10 | Every quantitative item is call-only by the company's own design; the one explicit raise is the FY26 capex growth rate |
| TXN | 6 | Q4 revenue and EPS unchanged on both sides; Q4 and 2027 tax rates appear on the call only |
| AVD | 8 | Full-year revenue cut to $500-530m from $530-550m; adjusted EBITDA cut to $36-40m from $44-48m |
| PUMP | 9 | PROPWR capex narrowed to $400-430m; cost per megawatt explicitly unchanged |

Each label records the metric, the direction (`reaffirmed`, `raised`, `lowered`, `narrowed`, `widened`, `introduced`, `dropped`), which sides state it (filed documents, the call, or both), the prior and current figures, and the sentence ids that prove it. The labels were written from the documents, not from the tool's output.

Scoring is deliberately strict. A predicted item is matched to a ground-truth item by metric, then scored twice:

- **match precision and recall**: did the tool identify the right movements at all
- **strict precision and recall**: was the movement identified, the direction right, and the evidence on exactly the sides where it exists

Strict is the number that matters. A tool that says "revenue guidance narrowed" when the range was unchanged has produced a confident, cited, wrong answer, and only the strict measure counts that as a miss.

Both are reported with denominators and Wilson intervals. At 43 labels an interval is narrow enough to be worth quoting, which is why this metric carries the weight in the write-up.

---

## The ablation: is the citation mechanism doing anything?

Same questions, three ways of answering, one table.

| Arm | What it does | Model calls |
| --- | --- | --- |
| **A. Plain model, free-text quotes** | Sees the same retrieved excerpts, writes the answer, and copies the supporting sentences into a `quote` field itself. | 1 per question |
| **B. Retrieval only** | Returns the top passages verbatim. No model, no answer, never refuses. | 0 |
| **C. Shipped pipeline** | The model returns sentence **ids** only; the server resolves each id back to the stored sentence and rejects ids it was not given. | 1 per question |

Every quotation from every arm is checked against the corpus with the same verifier. A quote either exists in the cited document or it does not.

What this is for: arm C cannot produce a fabricated quotation, because the quote text never passes through the model. Arm A can, and arm B is trivially perfect on citation precision while being useless, because it never refuses and never answers. Put side by side, the table shows whether the architecture is doing the work or the model is.

**The honest reading:** arm C's citation precision is 100% by construction, not by skill. It is the mechanism, not an achievement. The number that carries information is arm A's, because it measures what a system without that mechanism produces on the same questions.

---

## Results

### Retrieval-only baseline (measured, 0 model calls)

Reproducible right now with `npm run eval:baseline`. These are **not** the assistant's numbers. This arm returns the top three passages and never refuses, so its citation precision is perfect by construction and its refusal rate is zero by construction.

| Metric | Result | Denominator |
| --- | --- | --- |
| Answer accuracy | 2/6 (33.3%, 95% CI 9.7-70.0%) | 6 answerable questions |
| Citation precision | 30/30 (100%, 95% CI 88.6-100%) | 30 returned passages |
| Anchor hit rate | 2/6 (33.3%, 95% CI 9.7-70.0%) | 6 answerable questions |
| Refusal on unanswerable and near-miss | 0/4 (0%, 95% CI 0-49.0%) | 4 questions |
| Misattribution | 1/2 (50%, 95% CI 9.5-90.5%) | 2 near-miss questions |

The last row is the interesting one. Asked what revenue guidance AMD gave for the **fourth quarter of 2025**, the retrieval arm returned the $17 billion figure that belongs to the fourth quarter of **2026**. That is exactly the failure the near-miss questions exist to catch, and it is visible without spending a single model call.

### Shipped pipeline and the ablation (pending one run)

| Metric | Arm C: shipped | Arm A: plain model | Arm B: retrieval |
| --- | --- | --- | --- |
| Movement precision (matched / predicted) | pending run | n/a | n/a |
| Movement recall (matched / 43) | pending run | n/a | n/a |
| Strict movement precision | pending run | n/a | n/a |
| Strict movement recall | pending run | n/a | n/a |
| Direction accuracy on matched items | pending run | n/a | n/a |
| Answer accuracy | pending run | pending run | 2/6 |
| Citation precision | pending run | pending run | 30/30 |
| Hallucinated quotations | 0 by construction | pending run | 0 by construction |
| Refusal on unanswerable and near-miss | pending run | pending run | 0/4 |
| Misattribution on near-miss | pending run | pending run | 1/2 |
| Latency, median per question | pending run | pending run | n/a |

**Why these cells are empty rather than estimated.** Producing them needs 18 model calls. The free tier allows 20 per day, and the Gemini key on this project is currently on the free tier with billing deliberately switched off. One command produces every number in the table above; nothing else is missing. No cell here is filled with an estimate, a projection, or a number from a different model, because a number that cannot be reproduced is worse than a blank.

The cells fill themselves in `eval/results/latest.json` the first time `npm run eval` completes.

---

## What the numbers will and will not support

Read this before quoting any figure from a run.

**Supported at this size:**
- movement precision, recall and direction accuracy, on 43 labelled movements across five companies, with intervals narrow enough to be meaningful
- whether the citation mechanism changes the hallucinated-quotation rate, as a demonstration on three questions
- latency and model calls per query, measured directly
- refusal behaviour on four questions where refusing is the only correct answer

**Not supported:**
- **"94% accurate" as a general claim.** Twelve questions do not support a headline accuracy figure. A 10-out-of-12 result has a 95% interval of roughly 52% to 97%. The interval is reported next to every rate for exactly this reason.
- **Any claim about question answering beyond these twelve.** One quarter per company, five companies, all large US-listed issuers with clean filings.
- **The ablation as a rate.** Three questions demonstrate a mechanism difference. Three is not a sample size, and it is labelled as a demonstration wherever it appears.
- **Anything about other models.** Every number is one model on one day. `GEMINI_MODEL` is recorded in the results file.
- **Answer quality in the human sense.** The scoring checks whether required facts and anchors are present. It does not judge whether the answer is well written, well ordered, or useful to an analyst.

---

## Cost and reproducibility

```bash
npm run eval:validate    # 0 calls: every anchor and every near-miss checked against the corpus
npm run eval:plan        # 0 calls: the exact call plan and the budget
npm run eval:baseline    # 0 calls: the retrieval baseline above
npm run eval:stub        # 0 calls: offline model stub, proves the harness end to end
npm run eval             # 18 calls: the real run
```

**One complete run is 18 model calls:** 5 for movement detection, 10 for question answering, 3 for the ablation arm. The two workflow questions cost nothing extra because they are scored from the comparison runs that movement detection already pays for.

At the latency measured on the deployed build (26.8s and 33.8s for two real questions on 2026-12-13), 18 calls is roughly **9 to 11 minutes** of wall clock run sequentially.

The harness treats the quota as a budget rather than an obstacle:

- it **refuses to start** a plan that would exceed the budget (18 by default, `--budget` to change it deliberately)
- it **checkpoints every completed unit** to `eval/results/run-state.json` and resumes from the checkpoint after a quota failure, so a 429 at call 14 costs nothing already paid for
- an incomplete run is written with `runComplete: false` and an explicit `"run incomplete, N of 18 calls completed"` line, so a partial run can never be mistaken for a result
- results are stamped by mode: `latest.json` for a real run, `baseline.json` for retrieval only, `stub.json` for the offline harness check

Every results file records the corpus hash, the suite hash, the model name, the call count and the timestamp, so a number can be traced to the exact code and data that produced it.

---

## Where the numbers live

`eval/results/latest.json` is the file the README renders. Schema `guidance-drift/eval-results@2`:

| Path | Meaning |
| --- | --- |
| `runComplete`, `runState`, `budget` | whether the run finished, and how many of the planned calls it used |
| `movements.overall` | precision, recall, F1, direction accuracy, evidence-side accuracy, each as `{k, n, pct, low, high}` |
| `movements.perCompany[]` | the same per company, plus the ground-truth items missed and the predictions that matched nothing |
| `movements.items[]` | every matched pair: ground-truth direction against predicted direction, and whether each was right |
| `arms.shipped`, `arms.plain_free_text`, `arms.retrieval_only` | the three ablation arms on the same metric set |
| `workflow` | the two comparison-workflow questions and what the workflow actually returned |
| `taxonomy[]` | pass rate by question type |
| `latency` | median and p95 milliseconds per route |
| `perQuestion[]` | one row per question, with the answer text, the citations, and every scoring flag |

`{k, n, pct, low, high}` is a count, its denominator, the rate, and the 95% Wilson interval. Any table in the README is a direct rendering of those fields.

---

## Method notes

- **The ground truth is hand-labelled from the documents.** It is not generated by the pipeline and it was not adjusted after seeing the pipeline's output.
- **Matching is greedy and documented.** A prediction is credited to the first unmatched ground-truth item whose metric pattern it matches, so a prediction that names two metrics is credited once. Ground-truth items the pipeline never mentions count as misses; predictions that match nothing count as false positives.
- **Direction equivalence is explicit.** The pipeline's own vocabulary includes `only_in_call` and `only_in_filing`; the ground truth uses `introduced` plus a record of which sides state the item. The equivalence table lives in `eval/movements.json` so the mapping is auditable rather than buried in scoring code.
- **Refusal is scored from the API's own flag**, not from the wording of the answer. A system that answers a near-miss question correctly but without refusing is scored as not refusing, because the contract the product claims is "no answer without a citation", not "a careful-sounding answer".
- **Nothing here touches the application.** The harness imports the same modules the endpoints use. No API contract, response shape, or piece of app behaviour was changed to make the eval easier to run.
