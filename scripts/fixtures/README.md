# Recorded fixtures

Responses captured from the deployed app on 13 Dec 2026, used only by
`scripts/preview-recorded.mjs` so the interface can be reviewed without an API
key. They are not used at runtime and are not test expectations.

| File | What it is |
| --- | --- |
| `health.json` | `GET /api/health` with the key configured |
| `companies.json` | `GET /api/companies`, all five companies |
| `compare-amd.json` | a real `POST /api/compare` for AMD: 6 movements, 1 tone shift |
| `ask-amd.json` | a real `POST /api/ask` answer with two verified citations |
| `ask-refuse.json` | a real model refusal, for the question "What free cash flow guidance did Microsoft give for fiscal 2028?" |
| `ask-no-hits.json` | the code's own zero-hit refusal, produced by `src/core/ask.js` with no model call |
| `compare-msft.json` | a real failure: the free-tier daily quota ran out |

Two notes on provenance.

`ask-refuse.json` was recorded before the company-detection fix in `src/core/ask.js`.
That run asked about Microsoft, the detector matched "micro" inside "Microsoft"
and routed the question to AMD excerpts, and the model correctly described what
it was given: "the excerpts contain financial information for AMD and do not
mention Microsoft". The layout is real, the reason names the wrong company
because the retrieval was wrong. The fix is in place and covered by a smoke-test
check; this file is kept as a layout fixture only, and the preview replays it
only for a Microsoft-worded question so the reason never contradicts the ask.

`ask-no-hits.json` is deterministic output from `src/core/ask.js`, not model
text: retrieval finds no passage, so the answer refuses before any model call.

`compare-msft.json` was recorded before the error mapping changed, so its
`status` field still reads `upstream_error` while the preview replays it with
HTTP 429. The message inside is the model's own words and is what the UI shows.
