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

## Evals

25 questions across the five companies, with a hand-checked answer key and the harness in `eval/`. 20 questions are answerable from the corpus and 5 are not.

- **Answer accuracy.** The share of questions whose answer matches the key. Status: not run yet. It needs a Gemini key.
- **Citation precision.** The share of cited sentences that actually support the claim they are attached to. This is the one that matters, because a wrong citation is worse than no answer: it looks checkable and is not. Status: not run yet.
- **Hallucinated citations.** How often it cites a sentence that is not in the corpus, or does not say what it is claimed to say. The target is zero, and the design enforces it: every id is resolved against a stored sentence before anything is returned, and unknown or mismatched ids are dropped and reported. Status: not run yet.
- **Correct refusal.** The share of the 5 unanswerable questions where it refuses instead of inventing. A model that always answers scores zero here. Status: not run yet.

This is the right set to judge it on: 25 questions, five per company, with a hand-checked key, and it deliberately includes the five questions the corpus cannot answer, because a system that scores well only on answerable questions has not been tested on the thing that breaks trust.

What has been run is the retrieval-only baseline with the model stubbed, recorded in `eval/results/baseline.json`: 50% answer accuracy (10 of 20), 45% citation precision (9 of 20), 0% correct refusal (0 of 5), and 0 hallucinated citations. That is a harness check with no model in the loop. It is not the product's score and should not be quoted as one.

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
