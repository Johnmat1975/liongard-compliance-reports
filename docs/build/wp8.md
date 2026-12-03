# WP8: report model, MSP layer, claim linter, change set, editions

Spec: `docs/design/2026-11-30/product-manager.md` row WP8, "Report customisation model", "Report sections", GR-1 to GR-12, D7, D11, D12, D17 to D21. Every shape, channel and export is in `docs/build/contracts.md` (WP8 section).

## What I built
| File | What |
|---|---|
| `src/main/report/edits.js` | The MSP layer. The **draft** (`report.json`, per report) holds frameworks, template, edition, language, cover, section order and switches, hidden control groups with reasons, narrative, per-control commentary, findings, recommendations, sign-off and linter acks. The **register** (`register.json`, per client, reused every quarter) holds attestations, accepted risks and GV answers. `apply(state, op, env)` runs one validated op and never mutates its input. An issued draft refuses every op. Also `marksOf` (register → roll-up marks), `runAgain` (D18), `correction` (D7: version n+1 with a reason) and `checkDraft`. |
| `src/main/report/model.js` | `build(snapshot, loaded, profile, {draft, register}, clock, opts) → ReportModel`. This is pure and deterministic, and it has every spec section in order. The `locked` layer (facts, frameworks, controls, checks, basis) comes only from `rollup()`. Sections refer to it by key. MSP text sits in `blocks`/`findings`/`recommendations`, each with origin, label, author and time. Also the rule-written starter summary (the `compliance.js` summary pattern, without the posture score), `placements()` for AC-14, `evidenceHash` (D20) and `modelHash`. |
| `src/main/report/lint.js` | Claim linter with three rules: assurance words, pass words on FAIL / IN PART / RISK / NO EVIDENCE controls, and numbers that aren't in the cited data. Years and quoted control IDs are ignored. It warns and never blocks. A warning id is stable per block, rule, word and control status. |
| `src/main/report/diff.js` | The four buckets: real (same inspectors, same pack version), coverage (No evidence ↔ result, or a different inspector set), framework (pack version, framework added or dropped) and msp (attestation or risk recorded, expired or removed, findings closed). |
| `src/main/report/editions.js` | Redaction on the model. The **client** edition has no item lists, uses count-only evidence sentences and generic fixes, summarises sources per inspector type, and shows part errors as labels only. The **technical** edition keeps names, caps items at 200 per check (with `more`), adds the warning "This file names N people and M devices at <client>." and turns Appendix C on. |
| `src/main/report/templates/{qbr,auditor}.json` | The two D17 presets: QBR has collapsed rows and shows price; Auditor has expanded rows, the attestation register and evidence timestamps, and hides price. |
| `src/main/ipc/report.js` | `report:list/create/open/save/runAgain/diff/delete`. Everything goes through `ctx.store` (sealed by WP3) and is scoped to the pinned `{instance, envId}`. Records whose own client doesn't match their folder are refused. Writes are refused during a halt. |
| `test/{model,lint,diff,editions,report-ipc}.test.js`, `test/helpers/report-fixture.js` | 34 tests (below). |

Design choices worth checking:
- **Attestations, risks and GV answers live per client (`register.json`), not per report.** This follows the spec table ("Client (reused every quarter)"). A second report for the same client sees them. Run again needs no copy, and expiry follows the new clock. An issued model freezes them as printed.
- **A GV "yes" attests every control that cites it** (`pack.governance` refs and row `lccs`) in every chosen framework, with `mark.via`. "partly" and "no" attest nothing. A per-control attestation wins. It is never a pass: the roll-up only lets an attestation fill an awaiting or na control.
- **Picking between a risk and an attestation on the same control** takes two roll-up passes: the first, with no control marks, finds the base status; the second applies the risk only if that status is fail or partial.
- The model **attaches the snapshot by id**. A new draft gets the newest one. A Run again draft only takes one pulled after the draft was created (`needsRun` until then).
- **Linter acks** are recorded with the author: the draft's "Prepared by", else `ctx.brand().preparedBy`, else the OS user name.

## Acceptance criteria
- **AC-13 / GR-1:** `model.test.js` runs 1,000 random MSP edit sets: text with HTML, "PASS", fake fact tokens and numbers, plus findings, recommendations, switches, moves, hidden groups, template and edition changes, in both preview and export. Every status, word, population and count is byte-identical. Separately, 200 random attestation, risk and GV sets leave `evidenced`, `pass`, `part+fail` and every check status unchanged. The only status moves are awaiting/na → attested/expired and fail/partial → risk. One honest nuance: a risk on an IN PART control moves it from `part` to `fail`, because the vendored rule counts risk in fail. So `part` and `fail` can trade places; their sum can't.
- **AC-14 (model):** across 300 random edit sets, every control of every chosen framework is placed exactly once, either in its control section or in Appendix D. A hidden failing or in-part control is always "open", never "excluded". Appendix D is on and locked when it isn't empty.
- **AC-17:** "Fully compliant" on a FAIL control raises an `assurance` and a `contradiction` warning. `unacknowledged` stays above 0 until both are acked. Each ack stores `by` and `at` (tested directly and through `report:save`). An unknown warning id is refused.
- **AC-19 (model):** the build is deterministic, and `modelHash` survives a JSON round trip. An issued draft refuses every edit. `report:open` on an issued report returns the stored `versions/<n>/model.json` (same hash), never a rebuild. A correction is v n+1 with a reason.
- **AC-20 (model + IPC):** Run again carries frameworks, template, sections and MSP text. Carried text is flagged "Carried from v1: confirm" and absent from an `export` build (byte search) until confirmed or rewritten. A carried comment whose control changed says so. An expired attestation reads AWAITING ATTESTATION and an expired risk reads plain FAIL. The change set puts No evidence → Pass under coverage, Fail → Pass with the same inspectors under real, and a different inspector set under coverage.
- **AC-21 (model):** for northwind, mfa-46-of-47, part-error and truncated, the client-edition JSON contains none of the snapshot's item names, emails, domains or launchpoint names. The technical edition contains them, carries the warning and caps items at 200.
- **AC-25:** a test scans every `src/main/report/*.js` for argument-less `new Date()` or `Date.now()`. `build` and `apply` throw without a clock. The WP8 tests pass under Pacific/Chatham, America/Los_Angeles and Asia/Kolkata.
- Also covered: GR-3 (expiry measured from the report clock; max 12 months; CE+ assessor tests can't be attested), GR-4 (no pass or info severity; closed findings under "closed"), GR-9 (dropping a recommended framework needs a reason, which prints in the basis as an MSP-labelled block), D14 limits, D21 (each failing check listed once with the controls it hits across frameworks; recommendations ordered "fix once, improve many"), and the sign-off line "Prepared and approved by".

## Tests and suite
New: `model.test.js` (14), `lint.test.js` (5), `diff.test.js` (3), `editions.test.js` (4), `report-ipc.test.js` (8). Full suite `npm test`: **185 tests, 185 pass, 0 fail**.

## Left / deferred
- **WP10:** `report:preview`, `report:preflight` and `report:issue` are not registered here, so they still reject "Not built yet". Issue must:
  - set the draft's `state: 'issued'`;
  - write `versions/<n>/version.json` (`issuedAt`, `snapshotId`) and `model.json`, built with `purpose: 'export'`;
  - ideally also write `draft.json`, so Run again clones the MSP layer exactly as issued.
  
  The pre-flight inputs are in `model.issues` plus `lint().unacknowledged`. Images-alt and "unread areas confirmation" are WP10/WP13.
- **WP9:** escape every `blocks`/`findings`/`recommendations`/`register` string and every `reason`. Render MSP blocks inside `[data-origin=msp]` using `label`, and resolve `refs` through `locked.facts`. Skip sections with `on: false`, and render `rows` collapsed or expanded per `meta.rows`.
- **WP13:** `ctx.brand()` (`{ name, preparedBy, language }`) is read if present. Until it exists, labels say "your IT provider".
- The renderer still needs a way to list GV questions with their names; it can use `loaded.common` via a future channel or `needs.governance` in the model.
- `report:diff` compares against the prior **report** (Run again). Comparing two arbitrary versions of the same report is not built.
- The number rule is heuristic. Dates written as "30 Nov" or quarters such as "Q1" are fine, but "3 laptops" warns unless 3 is a cited fact. That is by design (warn and acknowledge).

## Touched outside my WP
- `src/main/ipc/handle.js` and `src/main/preload.js`: added the `report:delete` channel (one entry each) for "draft CRUD".
- `test/ipc.test.js`: the "unbuilt channels" example list used `report:diff`, which is now built; I swapped it for `report:preview`.
- `docs/build/contracts.md`: split the report row of the preload table (WP8 built, WP10 not yet), added `register.json` to the WP3 client layout, and appended the WP8 section.
