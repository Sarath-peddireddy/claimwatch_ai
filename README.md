# Claimwatch

Claimwatch compares what a US company told the SEC and said in its earnings press release against what management said on the earnings call. It flags where the story moved, and every answer comes back with the exact sentence it relied on plus a link to the section. When the documents do not support an answer, it refuses instead of guessing.

## How this is done today

An analyst opens the 10-Q or 10-K, the press release and the call transcript, and reads all three. Then they hold the language in their head long enough to notice what changed: a range that narrowed, a hedge that appeared, a metric that was in the filing and gone from the call. It takes hours per company. The thing that matters most is the easiest to miss, because nothing in that workflow puts the two versions of the same sentence side by side.

## What this changes

- Pairs the forward-looking sentences in the filed documents with the ones on the call and labels the movement: reaffirmed, raised, lowered, narrowed, widened, introduced, dropped, only in the filing, only on the call.
- Shows both sentences verbatim, each with its document and section. Nothing is summarised away.
- Never lets the model write the quote. The model returns sentence ids, and the server resolves each one back to the stored sentence, so a citation that does not exist is rejected before it reaches the page.
- Says when there is nothing to cite. Microsoft files no quantitative guidance for the next quarter, so on the filing side the app reports that there is nothing there and cites the call only.
- Turns an afternoon into minutes, and makes the answer checkable in one click.

## Eval

The analyst's job was read off the documents first: which forward-looking sentences an analyst compares, which way guidance moves (reaffirmed, raised, lowered, narrowed, widened, introduced, dropped), which side of the quarter states it, and what a wrong answer looks like. That produced two artifacts that exist independently of the code: 43 guidance movements hand-labelled across all fifteen documents, and 12 questions built around four ways an answer can be wrong. The harness scores the tool against those labels, not against its own output.

| Measured | Why this measurement |
| --- | --- |
| Movement precision and recall | Recall counts the movements it misses, precision counts the ones it invents. |
| Strict scoring: direction plus which side carries the evidence | "Narrowed" when the range was unchanged is a confident, cited, wrong answer. |
| Citation precision | Every claim should trace to a sentence in a filed document. This counts the ones that do not. |
| Hallucinated quotations, against a plain-model arm | Same questions with the model writing its own quotes, so the citation mechanism shows up as a number. |
| Refusal on unanswerable and near-miss questions | A plausible number for the wrong period or the wrong company is the costly failure. |
| Misattribution | Near-miss questions answered anyway, with the nearby wrong number. |

Measured now, retrieval only, 0 model calls. It returns the top passages verbatim and never refuses, so it is a floor, not the product's score:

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

```
npm run eval:validate   # every anchor and near-miss trap checked against the corpus, 0 calls
npm run eval:plan       # the call plan and the budget, 0 calls
npm run eval:baseline   # the table above, 0 calls
npm run eval            # the real run, 18 model calls
```

The harness is verified end to end against an offline stub, including the budget check, the per-question checkpoint and the resume after a quota failure. A run that stops partway is written as runComplete: false, so a partial run cannot be read as a result. EVALS.md has the method, how the ground truth was built, the scoring rules and what these numbers do not support.

## Run it

```
cp .env.example .env   # paste your key after GEMINI_API_KEY=
npm start              # http://localhost:3000
npm test               # full request path with the model stubbed, no key needed
npm run eval           # the 25-question eval, needs the key
```

No dependencies to install. On Vercel: import the repo, framework preset Other, no build step, and add `GEMINI_API_KEY` for Production and Preview.

## Limits

Five companies, 15 documents, one quarter each, English filings only. It answers inside that corpus and refuses outside it. The corpus is fixed at build time; `npm run build:corpus` refreshes it from the same free public sources, all recorded in `corpus/manifest.json`. It has no permissions layer, no audit trail and no private firm data, which is the part of the real problem a prototype cannot test.
