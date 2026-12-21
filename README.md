# Claimwatch

Live at [claimwatchai.vercel.app](https://claimwatchai.vercel.app)

## What this is

Claimwatch reads a company's quarterly filing and its earnings call together, and shows sentence by sentence where the forward guidance moved. Every claim it makes carries the exact sentence it came from, with a link to the section and page. When the documents do not answer a question, it says so instead of guessing.

The corpus is one quarter for five US-listed companies in four industries, chosen because they guide in different ways: AMD and Texas Instruments (semiconductors), Microsoft (software and cloud, which gives its guidance only on the call), American Vanguard (crop-protection chemicals, which cut its guidance) and ProPetro (oilfield services and power generation). Fifteen documents: a 10-Q, an earnings press release and a call transcript for each, all filed in October and November 2026.

## Why I built it

An analyst covering a company reads the 10-Q, the press release and the call transcript, then holds all three in their head to notice what changed: a range that narrowed, a hedge that appeared, a metric that was in the filing and gone from the call. It takes hours per company, and the thing that matters most is the easiest to miss, because nothing in that workflow puts the two versions of the same sentence side by side.

A comparison opens from a recorded file. `recorded/` holds a captured audit per company, stamped with the time it was taken, and the page renders it from disk with no model call and no claim that it is live. After three days the page says the recording is outside its freshness window. A live comparison runs only when the reader presses Re-run live: one request that tries up to three Gemini models in turn (gemini-3.8-flash, then gemini-3.6-flash, then gemini-3.5-flash-lite) inside a 44 second model budget, under a 50 second route deadline and the platform's 60 second limit. If nothing answers in time, the recorded comparison stays on screen and the reader is told the live run did not finish, instead of a hang or an empty panel. A company with no recording says so; it never falls through to a model call. `npm run record` captures the files.

In practice the deployed app runs on the last model in that chain. In all five recorded comparisons the first model did not answer (three 503 "high demand" responses, two timeouts at its 26 second share of the budget), and gemini-3.5-flash-lite did. That fallback took a median of 37,983 ms per comparison on the deployed app (n=5) against 5,113 ms (n=5) when the same model is called directly in the eval, so most of a live comparison's wait is spent on models that do not answer.

I built it to test a harder question than whether an agent can answer. The question was whether it can be trusted on a task where a wrong number is expensive, and the answer has to be measured, not asserted.

## What it changes

An afternoon of reading becomes a few minutes, and the output is checkable in one click: the filed sentence and the call sentence sit side by side with the movement labelled between them, each with its source. It also refuses. Microsoft files no quantitative guidance for the next quarter, so on the filing side Claimwatch reports that there is nothing to cite rather than producing a plausible figure.

## Evals

The analyst's job was read off the documents first: which forward-looking sentences an analyst compares, which way guidance moves (reaffirmed, raised, lowered, narrowed, widened, introduced, dropped), which side of the quarter states it, and what a wrong answer looks like. That produced two artifacts that exist independently of the code: 43 guidance movements hand-labelled across all fifteen documents, and 12 questions across six question types, each built around a specific way an answer can be wrong (a wrong number, half an answer, a number from the wrong period, a number from the wrong company, an invented number, and a movement with the wrong direction or no evidence). The harness scores the tool against those labels, not against its own output.

| Measured | Why this measurement |
| --- | --- |
| Movement precision and recall | Recall counts the movements it misses, precision counts the ones it invents. |
| Strict scoring: direction plus which side carries the evidence | "Narrowed" when the range was unchanged is a confident, cited, wrong answer. |
| Citation precision | Every claim should trace to a sentence in a filed document. This counts the ones that do not. |
| Hallucinated quotations, against a plain-model arm | The same questions with the model writing its own quotes, so the citation mechanism shows up as a number. |
| Refusal on unanswerable and near-miss questions | A plausible number for the wrong period or the wrong company is the costly failure. |
| Misattribution | Near-miss questions answered anyway, with the nearby wrong number. |

Measured now, retrieval only, with no model calls. It returns the top passages verbatim and never refuses, so it is a floor, not the product's score:

| Metric | Retrieval-only baseline |
| --- | --- |
| Answer accuracy | 2/6 (33.3%, 95% CI 9.7-70.0) |
| Citation precision | 30/30 (100%, 95% CI 88.6-100), perfect by construction |
| Anchor hit rate | 2/6 (33.3%, 95% CI 9.7-70.0) |
| Refusal where refusing is the only correct answer | 0/4 (0%, 95% CI 0-49.0) |
| Misattribution | 1/2 (50%, 95% CI 9.5-90.5) |

Asked what revenue guidance AMD gave for the fourth quarter of 2025, that arm returned the $17 billion figure that belongs to the fourth quarter of 2026. That is the failure the near-miss questions exist to catch, and it shows up without spending a model call.

Measured on the model: one complete run on 2026-12-21 (`eval/results/latest.json`, gemini-3.5-flash-lite pinned, corpus hash `6f0d79db16e20792`), and the five recorded comparisons from 2026-12-17 scored by the same code (`eval/results/recorded-score.json`).

**Movement detection, against the 43 labels**

| Metric | Live run, 2026-12-21 | Recordings, 2026-12-17 |
| --- | --- | --- |
| Strict recall: right movement, right direction, right sides | 19/43 (44.2%, 95% CI 30.4-58.9) | 19/43 (44.2%, 95% CI 30.4-58.9) |
| Strict precision | 19/21 (90.5%, 95% CI 71.1-97.3) | 19/22 (86.4%, 95% CI 66.7-95.3) |
| Match recall: movement found at all | 21/43 (48.8%, 95% CI 34.6-63.2) | 22/43 (51.2%, 95% CI 36.8-65.4) |
| Match precision | 21/21 (100%, 95% CI 84.5-100) | 22/22 (100%, 95% CI 85.1-100) |
| Direction accuracy on matched items | 19/21 (90.5%, 95% CI 71.1-97.3) | 19/22 (86.4%, 95% CI 66.7-95.3) |

Strict recall reproduced across two independent runs four days apart, and on the same 19 movements. What it reports is almost always right; what it misses is the problem. It lists three to six items per company against six to ten labelled, and it misses things an analyst would not: Microsoft's Azure capacity constraint and its one explicit capex raise.

**Question answering, 10 questions, and the citation ablation**

| Metric | Shipped pipeline | Plain model, writes its own quotes (3 questions) |
| --- | --- | --- |
| Answer accuracy | 4/6 (66.7%, 95% CI 30.0-90.3) | 1/2 (50%, 95% CI 9.5-90.5) |
| Refusal where refusing is the only correct answer | 4/4 (100%, 95% CI 51.0-100) | 1/1 (100%, 95% CI 20.7-100) |
| Misattribution on near-miss questions | 0/2 (0%, 95% CI 0-65.8) | not asked |
| Hallucinated quotations | 0/8 (0%, 95% CI 0-32.4), by construction | 0/2 (0%, 95% CI 0-65.8) |
| Latency per question, median | 3,936 ms (n=10) | 3,142 ms (n=3) |

The two answerable questions the shipped pipeline got wrong both failed in retrieval: the sentence holding the answer was not among the 24 passages the model was shown, and it said so rather than guessing. The plain-model arm wrote no fabricated quotation on these three questions, so this run does not show the citation mechanism changing the hallucination rate. It shows that the shipped pipeline cannot fabricate one, which is a property of the design, not a measurement.

The deployed model is also not always available. 10 of the run's 28 requests (35.7%, 95% CI 20.7-54.2) came back 503 "high demand" and were retried; every unit finished. EVALS.md has the method, how the ground truth was built, the scoring rules, every miss, and exactly what these numbers do not support.
