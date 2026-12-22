# Claimwatch
Live: https://claimwatchai.vercel.app

## What it is
Claimwatch shows where a company's guidance changed across its 10-Q, press release and earnings call, with the exact sentence behind every finding.

## Who it helps
Buy-side analysts. After earnings, they compare three scattered documents to work out what changed and prove it. Claimwatch puts the evidence side by side and shows them where to look first.

## How it works
1. Collects the three public documents for each company
2. Splits them into sentences, each with its own id
3. Rules pick the guidance sentences
4. Gemini compares them and returns sentence ids, never quotes
5. Code checks each id and shows the original sentence
6. In Q&A, no valid citation means no answer

## Evals

| Eval | Metric | Grader | Result |
|---|---|---|---|
| Movement detection | Coverage: of all guidance changes, how many were found? | Code | 14/33 |
| | Correctness: of those reported, how many were right? | Code | 14/14 |
| Question answering | Answers with every expected figure | Code | 4/5 |
| | Refuses when the answer isn't there | Code | 3/3 |
| Citations | Correctness: cited sentence matches the label | Code | 22/24 |
| | Coverage: required evidence that was cited | Code | 22/51 |
| | Fabricated quotes | Code | 0/8 |
| Task completion | Questions passing every check | Code | 7/9 |
| Reliability | Median time per question | Timer | 4.2 s |

Run of 21 December 2026 on `gemini-3.5-flash-lite`. Intervals, method and every miss are in [EVALS.md](EVALS.md); commands are in [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## Limits
Four companies, one quarter, small samples. It supports an analyst's reading and doesn't replace it.
