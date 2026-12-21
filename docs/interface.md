# The interface

The front end is plain HTML, CSS and ES modules served as static files. No build
step, no bundler, no npm packages, no CDN fonts. Vercel serves it as-is with
framework preset **Other**, and `npm start` serves the same files locally.

The layout is one column of content with a fixed sidebar. There are no cards:
findings sit on hairlines, and colour carries meaning rather than decoration.
Controls are the exception to the restraint: a button has to look like a button.

## Where things live

```
index.html                    shell: sidebar, content column, ask bar, ask overlay, palette, icon sprite
assets/css/tokens.css         design tokens: colour ramps, movement colours, type scale, spacing, both themes
assets/css/base.css           reset, type defaults, focus, kbd, scrollbars
assets/css/app.css            shell layout + shared components (buttons, states, ask overlay, palette, toasts)
assets/css/views.css          per-view layout (findings, guidance band, quote pairs, sources, welcome, documents)
assets/js/app.js              boot, routing, event delegation, keyboard shortcuts
assets/js/store.js            all state, the actions (compare, ask, filters), localStorage
assets/js/api.js              the only place that calls /api/*
assets/js/util.js             escaping, dates, the direction vocabulary, clipboard
assets/js/ui.js               shared markup: quote + source, empty / error / skeleton states, toasts
assets/js/sidebar.js          wordmark, the two views, the five companies
assets/js/palette.js          command palette (Cmd/Ctrl+K)
assets/js/views/*.js          one module per screen: workspace, compare, welcome, documents, ask
scripts/preview-recorded.mjs  dev preview that replays recorded API responses
scripts/fixtures/             those recorded responses, with provenance in its README
```

## How a screen renders

`store.js` holds one `state` object. Views read it and return HTML strings; the
only escaping boundary is `esc()` in `util.js`, applied to every value that came
from the API.

```
user action → store action (runCompare, runAsk, setFilter …)
            → notify(scope)  ('all' | 'chrome' | 'workspace' | 'findings' | 'ask')
            → app.js handleScope() re-renders only the regions that scope owns
```

Two regions are never re-rendered while you type: the findings filter and the
ask input. Filtering re-renders `#findings` only, so focus and selection
survive.

## Adding a screen

1. Add a module in `assets/js/views/` that renders into `#view`.
2. Add the route to `parseRoute()` in `store.js` (`#/c/<TICKER>/<view>`).
3. Dispatch it in `views/workspace.js`.
4. If it needs data, add a function to `api.js` and an entry in `store.js`.
5. If it needs a new movement or state colour, add it to the vocabulary in
   `util.js` and to `tokens.css`. Do not put a colour in a view.

## Controls

Three control types, and nothing clickable is styled like static text.

| Class | Use | Look |
| --- | --- | --- |
| `.btn` | the one primary action on a screen | filled `--accent`, 36px, 8px radius, 600 weight, label in `--accent-fg` |
| `.btn--secondary` | a peer action next to the primary (Documents) | 1px `--ctl-border`, transparent, fills with `--surface-2` on hover |
| `.btn--ghost` | a small action inside a footer (Pin, Copy, Ask again) | 28px, bordered, muted label |

Every one has hover, active (`translateY(1px)` plus a darker fill), `:focus-visible`
(a 2px accent ring) and disabled states, on a 120ms transition. Disabled keeps
the shape of a button rather than fading it out: a tinted fill (`--accent-disabled`)
with a readable label (`--accent-disabled-fg`) and `cursor: not-allowed`.
Tokens: `--ctl-h`, `--ctl-r`, `--ctl-border`, `--t`.

- **Segmented control** (`.seg` / `.seg__item`) is the movement filter: one
  bordered group, the selected segment filled with `--ink` and inverted text,
  hover on the others. Counts sit inside each segment in tabular numbers. The
  text filter next to it is a real bordered input.
- **The ask bar** is a real form, not a button: a bordered field with a filled
  Ask button inside it, disabled until there is a question and showing a
  `.btn__spin` while the answer is in flight. The overlay uses the same field
  and the same button. The bar is fixed, so the content column reserves
  `calc(var(--askbar-h) + a gutter)` at the bottom and the bar carries a top
  hairline, so a long finding scrolls under it instead of appearing clipped.
- **Rows** (company rows, document rows) are whole-row links: hover background,
  a chevron that shifts 2px, `:focus-visible` ring.
- **Links** (source, document) stay links: accent colour, hover underline, the
  external-link icon.

## The colour system

Colour marks the direction a piece of guidance moved, and nothing else. The word
always sits next to the number, so colour is never the only carrier of meaning.

| `direction` from the API | word shown | token |
| --- | --- | --- |
| `raised`, `widened` | raised / widened | `--green` |
| `lowered`, `narrowed` | lowered / narrowed | `--red` |
| `introduced`, `only_in_call`, `only_in_filing` | introduced / on the call only / in the filing only | `--blue` |
| `reaffirmed`, `unclear` | reaffirmed / unclear | `--slate` (quiet) |
| `dropped` | dropped | `--grey`, with the number struck through |

The vocabulary lives in one place, `DIRECTIONS` in `util.js`. A view calls
`movement(direction)` for the word and `mvClass(direction)` / `toneClass(direction)`
for the colour class; it never decides a colour itself.

- The guidance figure sits in a band tinted with the movement's own colour at low
  opacity (`--green-tint`, `--red-tint`, `--blue-tint`, `--slate-tint`,
  `--grey-tint`). That band is the only filled surface in a finding.
- `--accent` (indigo) is reserved for the primary action, source links and focus
  rings. It never marks data.
- Light theme is warm off-white (`--bg: #faf9f6`), dark is a lifted charcoal
  (`--bg: #15161a`), not pure black or white.

## States

Every state is designed, not an afterthought: loading (skeleton findings, a live
elapsed counter), empty (no movements match the filter), refusal (the corpus does
not cover the question), error (one readable line plus the raw server response
folded into a `<details>`), and blocked (no API key on the server).

## Themes

`data-theme="light|dark"` on `<html>`. Tokens are defined twice in
`tokens.css`; nothing else hard-codes a colour. The choice is stored in
`localStorage` under `cw.theme` and applied before first paint by a small script
in `index.html`.

## API contracts (unchanged)

| Route | Body | Response |
| --- | --- | --- |
| `GET /api/health` | – | `{ ok, geminiConfigured, model, corpus }` |
| `GET /api/companies` | – | `{ ok, corpus, companies[] }` |
| `POST /api/compare` | `{ ticker }` | `{ ok, ticker, company, period, summary, filedGuidanceFound, items[], toneShifts[], notFound[], rejected[], droppedItems, model, usage, sources[], reviewed }` |
| `POST /api/ask` | `{ question, ticker? }` | `{ ok, refused, answer, refusalReason, citations[], company, rejected[], model, usage }` |

Errors are JSON with `{ ok:false, status, message, hint? }` and a real HTTP
status: `503 missing_api_key`, `429 rate_limited`, `504 timeout`,
`502 upstream_error`, `400 bad_request`.

A compare is one request that tries up to three models in turn
(gemini-3.8-flash, gemini-3.6-flash, gemini-3.5-flash-lite) inside a 44 second
model budget, wrapped by a 50 second handler deadline, so a slow model returns
`504` with a message instead of letting the platform kill the request. Each model
but the last gets 60% of the time left (the first gets about 26 seconds). A `429`,
a `503` or a timeout on one model moves on to the next; nothing is retried on the
same model, and the `429` is returned only when every model in the chain has
failed. A finished compare is cached in memory per ticker for 15 minutes, so a
repeat in the same function instance costs no model call.

Some outcomes are not HTTP errors: an unknown ticker (`unknown_company`), no
candidate sentences (`no_candidates`), no finding that survives citation checks
(`no_cited_findings`) and a too-short question (`bad_request` from `/api/ask`)
come back as `200` with `ok:false` and a `status`.

## Reviewing the UI without a key

```bash
node scripts/preview-recorded.mjs        # http://localhost:3112
PREVIEW_DELAY_MS=6000 node scripts/preview-recorded.mjs
```

It replays recorded responses from `scripts/fixtures/`, including a real
rate-limit error, so the loading, answered, refused and error states can all be
seen. Each fixture is replayed only for the question or ticker that produced it,
so a recorded refusal never answers a different question. It is a review tool,
not the product: `npm start` runs the real handlers.

## Keyboard

| Key | Action |
| --- | --- |
| `Cmd/Ctrl + K` | command palette |
| `/` | open the ask overlay |
| `Enter` | send the question |
| `Esc` | close the palette, the ask overlay, or the sidebar drawer |

## Small screens

Below 900px the sidebar becomes a drawer opened from the menu button at the top
of the column, the quote pair stacks, and the ask overlay goes full screen.
