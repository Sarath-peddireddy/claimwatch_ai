# Claimwatch

Live at [claimwatchai.vercel.app](https://claimwatchai.vercel.app)

## What this is

Claimwatch reads a company's quarterly filing and its earnings call together, and shows sentence by sentence where the forward guidance moved. Every claim it makes carries the exact sentence it came from, with a link to the section and page. When the documents do not answer a question, it says so instead of guessing.

## Why I built it

An analyst covering a company reads the 10-Q, the press release and the call transcript, then holds all three in their head to notice what changed: a range that narrowed, a hedge that appeared, a metric that was in the filing and gone from the call. It takes hours per company, and the thing that matters most is the easiest to miss, because nothing in that workflow puts the two versions of the same sentence side by side.

A comparison opens from a recorded file when one exists. `recorded/` holds a captured audit per company, stamped with the time it was taken, and the page renders it from disk with no model call and no claim that it is live. When there is no recorded file for a company, the app runs the comparison live in the same gesture: one model call with a 26 second budget, and if it does not come back the reader gets a plain sentence saying the run did not finish, instead of a hang or an empty panel. `npm run record` captures the files.

I built it to test a harder question than whether an agent can answer. The question was whether it can be trusted on a task where a wrong number is expensive, and the answer has to be measured, not asserted.

## What it changes

An afternoon of reading becomes a few minutes, and the output is checkable in one click: the filed sentence and the call sentence sit side by side with the movement labelled between them, each with its source. It also refuses. Microsoft files no quantitative guidance for the next quarter, so on the filing side Claimwatch reports that there is nothing to cite rather than producing a plausible figure.

## Evals

The analyst's job was read off the documents first: which forward-looking sentences an analyst compares, which way guidance moves (reaffirmed, raised, lowered, narrowed, widened, introduced, dropped), which side of the quarter states it, and what a wrong answer looks like. That produced two artifacts that exist independently of the code: 43 guidance movements hand-labelled across all fifteen documents, and 12 questions built around four ways an answer can be wrong. The harness scores the tool against those labels, not against its own output.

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

| Measured on the model | State |
| --- | --- |
| Movement precision, recall and strict direction scoring, against the 43 labels | pending one run |
| Question answering and the citation ablation, 12 questions | pending one run |

One run is 18 model calls, the free tier allows 20 a day, and a number that cannot be reproduced is worse than a blank. The harness is verified end to end against an offline stub, including the budget check, the per-question checkpoint and the resume after a quota failure, so a partial run is never written as a result. EVALS.md has the method, how the ground truth was built, the scoring rules, and exactly what these numbers do not support.
