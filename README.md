# Claimwatch

Live at [claimwatchai.vercel.app](https://claimwatchai.vercel.app)

Claimwatch compares the forward guidance in a company's 10-Q and earnings press release with what management said on the earnings call. Every finding cites the exact sentence it came from. When the documents don't support an answer, it refuses.

**Corpus:** one quarter (Oct–Nov 2026 filings) for AMD, Texas Instruments, Microsoft, American Vanguard and ProPetro. That's 15 documents and 6,541 sentences.

## How it stays honest

- **The model never writes a quote.** It returns sentence ids, and the server resolves each id to the stored sentence. Any id the model wasn't shown is rejected.
- **The app reads recorded results.** Comparisons and answers to 25 fixed questions are stored in `recorded/` with their capture time, so opening the app makes no model call. A model call happens only when you press **Re-run live** or ask a new question.
- **Links land on the figure.** A source link opens the original filing with the cited figure highlighted (HTML documents only; the two PDF transcripts open at the right page).

## Evals

The ground truth was written from the documents, never from model output, and hasn't been changed since a model run. It has 43 hand-labelled guidance movements and 12 questions across 6 failure types. Every rate below is k/n with a 95% Wilson interval. All runs used `gemini-3.5-flash-lite`, and the sources are `eval/results/latest.json` and `eval/results/recorded-score*.json`.

### Movement detection (43 labels)

| | Live run, 21 Dec | Recordings, 17 Dec | Recordings, 21 Dec (served) |
| --- | --- | --- | --- |
| Strict recall (right movement, direction and sides) | 19/43 (44.2%, 30.4–58.9) | 19/43 (44.2%, 30.4–58.9) | 20/43 (46.5%, 32.5–61.1) |
| Match precision (nothing invented) | 21/21 (100%, 84.5–100) | 22/22 (100%, 85.1–100) | 20/20 (100%, 83.9–100) |
| Strict precision | 19/21 (90.5%, 71.1–97.3) | 19/22 (86.4%, 66.7–95.3) | 20/20 (100%, 83.9–100) |

The three runs share the same 19 strict matches. It almost never invents a movement, but it misses about half of them. Of the live run's 22 misses, 19 had their evidence in the model's input, so most misses come from the model not reporting what it was shown, not from retrieval.

### Questions (10)

| | Shipped pipeline | Plain model, writes its own quotes (3 questions) | Retrieval only (0 calls) |
| --- | --- | --- | --- |
| Answer accuracy | 4/6 (66.7%, 30.0–90.3) | 1/2 (50%, 9.5–90.5) | 2/6 (33.3%, 9.7–70.0) |
| Refuses when it must | 4/4 (100%, 51.0–100) | 1/1 (100%, 20.7–100) | 0/4 (0%, 0–49.0) |
| Misattribution on near-miss questions | 0/2 (0%, 0–65.8) | not asked | 1/2 (50%, 9.5–90.5) |
| Hallucinated quotes | 0/8 (0%, 0–32.4) | 0/2 (0%, 0–65.8) | n/a |

### Reliability and latency

- **503 rate:** 10/28 requests (35.7%, 20.7–54.2) came back 503 "high demand". Every request succeeded on retry.
- **Median latency:** 3,936 ms per question (n=10) and 5,113 ms per comparison (n=5) on the pinned model. Through the deployed fallback chain a comparison took 37,983 ms (n=5).
- **Primary model:** `gemini-3.8-flash` didn't answer in any of the 5 deployed recordings, so it is unmeasured.

### What these numbers don't support

- A headline accuracy figure: 4/6 has an interval of 30–90%.
- A claim that the citation mechanism reduces hallucination: the plain model also invented none on these questions.
- Anything about other models, other quarters or other companies.

[EVALS.md](EVALS.md) has the method, every miss and the full limits.

## Run it

```bash
npm start                                   # http://localhost:3000
npm test                                    # smoke and recorded-cache tests, 0 model calls
node eval/run-eval.js --baseline            # retrieval-only arm, 0 calls
node eval/score-recorded.mjs                # score recorded/ against the labels, 0 calls
GEMINI_MODEL=gemini-3.5-flash-lite node --env-file=.env eval/run-eval.js   # full run, 18 calls
GEMINI_MODEL=gemini-3.5-flash-lite node --env-file=.env scripts/record-compares.mjs --force
GEMINI_MODEL=gemini-3.5-flash-lite node --env-file=.env scripts/record-asks.mjs
```
