# WP6: recency and roll-up

Spec: `docs/design/2026-11-30/product-manager.md` row WP6, D2, D3, D4, GR-1 to GR-3, AC-07 to AC-12.

## What I built
| File | What |
|---|---|
| `src/main/report/rollup.js` | `rollup(snapshot, loaded, opts)`: ports `engine/panels/compliance.js:280-325` (controlsOf and the framework counts) rule for rule, but reads packs: legacy rows' `checks` and new rows' `lccs` (expanded through `common-controls.json`). It keeps marks in the vendored key shape, STRICT rules from `pack.strict`, policy counts from `pack.governance` (`origin: 'policy'`). It drops `score` (no single percentage). Also `wordOf(control)`, which gives the D16 printed word with its AGING/STALE modifier. |
| `src/main/report/recency.js` | D4a source bands (0-30 current, 31-90 AGING, over 90 or never: `unread`, NO EVIDENCE · STALE) and the D4b backup fact rule. |
| `src/main/report/bool.js` | `toBool` / `isTrue` / `isFalse` / `countBool` for Liongard string booleans. |
| `test/helpers/scenarios.js` | Added the `stale-91d`, `aging-89d`, `fresh-1h`, `never-inspected`, `mfa-46-of-47`, `backup-2019` and `backup-failed` scenarios, plus the `rawOf` and `snapshotOf` helpers. |
| `test/{parity,recency,rollup,invariants}.test.js` | 27 tests (below). |

Extra roll-up rules, beyond the vendored engine. Each one can only lower a result, each has a `gates` switch, and each is logged in `packs/CHANGELOG.md` ("WP6 roll-up rules"):
- **D4a/D4b `recency`:** see above.
- **R1 `strictPopulation`:** the engine passes "MFA for all users" at a rounded 98%, so 46 of 47 people passes. Without R1, AC-09 can't hold. Under a STRICT rule, a pass whose own population has a gap now fails the control.
- **R2 `zeroPopulation`:** a pass over 0 evaluated items is No evidence (GR-2). The engine passes "Leavers removed" when there are no disabled accounts at all.
- **R3 `attestCap`:** an attestation expires at the earlier of its `until` and 12 months after its `at`, measured from the report clock `now` (GR-3). One with no `at` has expired.
- D19: a control attestation on a control Liongard has a result for stays beside the result, with `mark.superseded = true`.

## Backup fact recency (D4b): the field check
I searched the read-only lg-readme docs for a backup last-success metric or dataprint field ("Veeam … last successful backup", the Metric API, the Veeam SPC inspector page). They name none. The Veeam SPC page says only that the inspector reports on "backup jobs", and the snapshot keeps no metric values. So I took the spec's fallback: a passing backup check is capped at **IN PART, "job recency not verified"**. The date path exists but nothing feeds it. A check may carry `lastSuccess: [ISO | {system, at}]`: all dates within 2 days gives PASS, any older date gives FAIL (the 2019 case), and an unreadable date leaves it capped. No collector writes `lastSuccess` in v0.1. Wiring it needs a confirmed metric (for example, one checked against a real Veeam dataprint with `liongard-metrics` by someone allowed live data) and a small additive change to `snapshot.js` to carry it.

## Acceptance criteria
- **AC-07:** `invariants.test.js`. In `empty-env` and `all-errored`, every pack has `evidenced 0`, and no control is PASS or IN PART.
- **AC-08:** `recency.test.js`. At 89 days: scored, `FAIL · AGING`, same counts as a fresh pull. At 91 days: `NO EVIDENCE · STALE` and zero passes in every pack. Never-inspected counts as stale. Backup 2019 is IN PART "job recency not verified", and the date path turns 2019 into FAIL.
- **AC-09:** `rollup.test.js`. With 46 of 47: CE A7.R4 (and CE+), PCI 8.4.2 and E8-MFA are FAIL; CIS 6.3 is IN PART.
- **AC-10:** `parity.test.js`. (1) Every gate off, all 13 scenarios: statuses, why, strict flag, checks and every count are deep-equal to the vendored `compute().frameworks` for the 11 legacy packs. The only exceptions are the logged F4/F6 rows (same status today; only the cited checks, and so `unread`, differ). (2) Recency off, the other rules on: each difference must be explained by R1 or R2 and must lower the result. (3) Marks (attested, recorded with an expired `until`, exceptions, policy answers) give the same statuses and counts in both apps.
- **AC-11:** `rollup.test.js`. One effective check list feeds every framework. Every framework's check rows match it. Single-check controls with the same rating and strictness read the same in every pack. CE+ rows 1-37 equal CE.
- **AC-12:** `invariants.test.js`. Across every scenario, with and without seeded random marks: `total = evidenced + attested + recorded + awaiting + expired + na`, `evidenced = pass + part + fail`, `na = noEvidence + notAssessed`. "recorded" prints as ATTESTED (D16) but is kept as its own count, as in the engine.
- **GR-1/GR-3:** marks never change check results, `evidenced` or `pass`. Only the RISK ACCEPTED and ATTESTED overlays appear. Attesting every control changes no pass or evidenced count.
- **AC-25:** no argument-less `Date` in `bool.js`, `recency.js` or `rollup.js` (test).

## Tests and suite
New: `parity.test.js` (3), `recency.test.js` (9, including the string-boolean table), `rollup.test.js` (9), `invariants.test.js` (6). Full suite: `npm test` → **151 tests, 151 pass, 0 fail**.

## Left / deferred
- Backup `lastSuccess` collection (above). Until it exists, every passing backup check is IN PART.
- Source age uses the vendored `c.sources.days`, the **oldest** inspector feeding the check. One 91-day-old inspector beside a fresh one makes that check No evidence. This is conservative, but it can hide a real fail from the fresh source. A per-source split needs the engine's `SOURCE` map, which is not exported. Revisit with the specialist.
- A check with no matching inspector row (`band: 'unknown'`, e.g. inspector health unreadable) keeps its result. The Compliance basis (WP9) should say "evidence age unknown" for these.
- WP8 should map its edits to the `c:`/`q:` mark keys, pass the report clock as `now`, and print `limits` in the basis.

## Touched outside my WP
- `src/main/packs/CHANGELOG.md` (WP5): added the "2026.12 · WP6 roll-up rules" section (additive). The parity allow-list cites it.
- `docs/build/contracts.md`: added the WP6 section.
