# UI build: QA package (1 Dec 2026)

The full report is in `docs/reviews/2026-12-01-ui/qa-after.md`.

## What I did
- I re-shot all 12 screens in synthetic mode, in light and dark, at 1440×900 and 1280×800, into `.qa/ui-build/after/` (48 PNGs, each with a `.txt` and `checks.json`). I also shot six extra interaction states (`x-*.png`).
  - Profile: `.qa/ui-build/ud/qa`, seeded only through the app's flow and IPC.
  - Capture script (not in the repo): `scratchpad/capture.js`. It runs `npx electron .` with LGCR_SYNTH/USERDATA/SNAPSHOT/SIZE/PAGE/EVAL.
- I checked §2 (the left nav) and U1–U11 against the shots and the tests. All the must and should items are present. Recent clients (in memory only) and the "Ready to issue" chip were already known deferrals.
- I ran the e2e flow a second time, starting from the nav's New report button. It passes.

## Results
- Full suite: 598 tests, 592 pass, 5 skipped, 1 fail. The failure is the expected engine-vendoring dry-run.
- LGCR_QA smokes (pdf, cover-fit, page-map, fw-render): 4/4 pass.
- `npm run qa:e2e`: ok. `e2e-flow.js` is unchanged.

## Tests added
- `test/ui-qa-after.test.js`: 5 tests, covering the window minimum, the ready-based snapshot, the §2.8 tokens, the no-hex rule and the rail's accessible names.

## Product findings reported to the lead (not fixed; QA edits only test files)
1. The scope switch moves focus to the h1: `home.js:162`, `history.js:29`.
2. A run-again draft shows "Version 1": `home.js:194`, `builder/screen.js:89`, `builder/issue.js:108`.
3. Identical default draft titles.
4. The History "2 drafts not issued yet" line versus the badge's 3: `history.js:55`.

## Touched outside my WP
None. I added one new test file only.
