# Drift report (3 Dec 2026)

Owner request: "a drift report function, what changed since the last report".

## What it is
A per-client screen (left nav → **Drift report**) and an export (PDF, HTML, CSV) that compares the **newest evidence
pull** with the pull behind **the last report**:

- default baseline: the newest issued version; else the newest draft with evidence; with no report, the previous pull;
- "Compare with" picks any other issued version, draft or pull;
- when the last report already uses the newest pull, the screen says so and offers **Collect fresh evidence**
  (a pull run from the screen, `run:start`).

## What it lists (report/drift.js, pure)
| Kind | Meaning |
|---|---|
| Got worse / Got better | result moved with evidence both times (the estate changed) |
| Liongard can no longer see / can now see | evidence appeared or disappeared: **coverage, never a fix** (GR-3) |
| Different devices or accounts | same result, different failing items (newly failing / fixed) |
| More or fewer in scope | same result and items, population moved |
| Framework controls | with a report baseline: diff.js four buckets (real, coverage, framework, MSP) of that report's frameworks, stored issued model vs the same report rebuilt over the newest pull |
| Inspectors | added, removed, worse or better health (Fresh/Due/Stale/Failing) |

"Fixed" is only claimed when the check had evidence both times.

## Output (report/render-drift.js)
Same stylesheet, fonts, CSP and escaping as the report; footer with page N of M; 9 report languages (`drift.*` keys,
machine-drafted like the rest). Language = the baseline report's language, else the client's default. Client edition:
counts only; technical edition names devices and accounts (capped at 25 per check) and needs `confirmNames`.

## Tests
`test/drift.test.js` (engine, output in every language, names rule, `drift:get`/`drift:export`), and
`LGCR_QA=1 node --test test/drift.smoke.test.js` (16 PDFs: en/fr/ja/ar × client/technical × A4/Letter; fonts
embedded, no tofu, no near-empty page, names only in technical).
