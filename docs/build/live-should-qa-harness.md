# Live should-fix: qa-harness (L23)

Item: L23 "Live QA harness lets these through" (docs/reviews/2026-12-01-live/product-manager.md; qa-engineer.md fixtures 1-10).
Acceptance: "Next live run fails loudly on any of these." Nothing in `src/` was changed.

## What I built
- `test/helpers/live-scan.js` (new): the scan rules as plain JS over text, shared by the live harness and the tests. CLI over a run folder; exit 1 on any problem.
- `test/helpers/pdf-pages.py` (new): PyMuPDF per-page text, body (above the 48 pt footer band, no DRAFT watermark) and footer, title metadata, page size.
- `.qa/live/scan.py` (rewritten): extracts every `out/*.pdf` into `<slug>/pdf-text.json`, then runs `live-scan.js` over model, result, PDFs, HTML, CSV and screens; exits with its code (0 clean, 1 problems, 2 usage/tooling).
- `.qa/live/run.js`: takes several slugs (`node .qa/live/run.js dunder contoso astro`) and `--scan-only`; always calls `scan.py` after the runs; exits 1 when any run fails or the scan finds anything, 2 on usage.
- `.qa/live/flow.js`: keeps its read-back throw and also returns `savedProfile`, so the scan re-checks it (and catches a result.json written by an older flow).
- `test/live-should-qa-harness.test.js` (new, 14 tests).

## Hard failures and how each is met
| Required | Rule in live-scan.js | Test |
|---|---|---|
| bad tokens | undefined / NaN / null / Infinity / [object …] / Invalid Date / `${` in every PDF page, HTML (visible text), CSV, screen | "bad tokens" |
| WP14 per-page checks | "Page i of n", DRAFT on every page of a draft (none when issued), provenance line on every page after the cover, every control ID, page size = `meta.pageSize`; technical: "This file names", L21 mark in title and every footer | "WP14 per page", "technical PDF" |
| near-empty pages | body text under 200 characters (L18 rule, page-map.py measure) | "WP14 per page" (live Contoso p6 text) |
| NO EVIDENCE next to N of M | a NO EVIDENCE word followed by a count before the next status word (legend "never a pass" and "0 of 0" excluded), and model-level: a NO EVIDENCE check with an N of M `population`/`evidence` | "NO EVIDENCE next to an N of M count" (live Contoso p29 row) |
| "Connect … to Liongard" with a source | model: sourced check's fix/evidence; the starter summary's "No evidence for: … Connecting" list naming a sourced check; any file when every check has a source | "Connect … to Liongard" (live backup/Datto shape; Northwind no-backup stays allowed) |
| client files with upkeep words | L4's phrases (Evidence upkeep, overdue, not scheduled, failing inspectors, N failing); plus e-mail addresses and "technical appendix" | "client files" |
| profile read-back mismatch | flow.js throws; the scan compares `savedProfile` with the intended answers | "run result" (live Dunder `ce` → "unsure" shape), fixtures 6/7 renderer test |
| run.js exits non-zero, scan.py called from run.js | as above | "harness wiring", "live-scan CLI" |

## The 10 live-shaped fixtures
1 sprawl-stale-printer, 2 evidenceSources > 4 tools, 3 daily-5d, 4 mixed-age, 9 mfa-ad-no-field: already built by engine-truth (`test/helpers/live-shapes.js`, `live-engine-truth.test.js`). 5 population invariant: report-content (`live-fix-report.test.js` L3). 8 sprawl-60: collect-engine (`live-should-collect-engine.test.js` L16). 7 multi-select never disabled: `renderer-screens.test.js` S3. New here: 6 (profile round-trip in the renderer, clicking the way flow.js does, for the Dunder/Contoso/Astro answer shapes) and 10 (the live scan). A registry test fails if any of the ten disappears. Every synthetic scenario and live shape, both editions, HTML and CSV, is scanned clean in one test.

## Found by the scan (not fixed: other packages own them)
- **NO EVIDENCE · STALE prints its old population** ("Leavers removed from every system: 2 of 3 disabled accounts" on the control row beside NO EVIDENCE · STALE): synthetic `stale-91d`, `never-inspected`, live shape `mixed-age`. `population` is kept for stale/unread checks and `render-html.js` control rows print `population || word`. Owner report-content / report-layout. **PM call**: the L23 rule as written fails this; if the PM wants stale counts shown (e.g. "2 of 3, data 263 days old"), relax `N_OF_M` in `scanModel`. Until then the next live run hard-fails on any check over 90 days old (likely on roar2).
- **all-errored client edition names "Inspector health"** in its "Not read:" list (an Ops Portal page name under L9's list). Owner report-content.
- Both tracked as one `todo` test, not hidden: the clean-scan test excludes only those exact (shape, rule) pairs.
- Observed, not a rule breach: `daily-5d-backup-failing` backup prints "0 of 0 backup systems reporting" with 1 backup system in scope (failing). Owner engine-truth.

## Scan dry-check on the existing live evidence (read only, no re-run, no API)
`python3 .qa/live/scan.py dunder contoso astro` over the post-must-fix outputs exits 1 with: no savedProfile (old flow), the technical PDFs' missing L21 title/footer mark (run predates L21), Contoso client and technical p6 near-empty (152/160 chars, L18). No false positives after calibrating the NO EVIDENCE window (legend tiles). The generated `pdf-text.json` files were removed afterwards.

## Tests and suite
- `node --test test/live-should-qa-harness.test.js`: 13 pass, 1 todo.
- Full suite `node --test "test/**/*.test.js"`: 465 tests, 453 pass, 8 fail, 3 skipped, 1 todo (mine). Failures, none mine:
  - 6 goldens (`test/golden/golden.test.js`): expected, lead regenerates. I cause no golden diffs (no `src/` change).
  - `core-vendored.test.js` "dry run against the real Ops Portal…": upstream-changed under local patches; the Ops Portal port session is mid-change (engine owners).
  - `renderer-screens.test.js` S10 Settings: "tested 1 day ago" vs "2 days ago": wall-clock-relative fixture date (renderer/WP11 owner).

## Deferred / unverified
- The live harness was not run (it uses the user's key): the lead runs `node .qa/live/run.js dunder contoso astro`.
- L19's "every count names its unit" scan and L14's Collect wording are not in the hard-fail list (not asked for L23).
- `scan.py` needs python3 with PyMuPDF (not with `-I`: fitz is a user site-package here).

## Touched outside my package
- `docs/build/contracts.md`: appended "Live should-fix — qa-harness (L23)".
