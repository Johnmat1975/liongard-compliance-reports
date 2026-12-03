# fw-model-lint: framework-native report layout, model and linter side

Date: 1 Dec 2026. Spec: `docs/research/2026-12-01-sample-reports/SPEC.md` (sections 3 and 4). Owner decisions Q1–Q4 and Q6–Q8 accepted. Q5 (CIS licence) is open, so the CIS pack is unchanged. Pack data comes from `docs/build/fw-pack-data.md` (the brief named it `fw-data.md`).
Scope: the model side of S2d, S3, S5, S9, S12, S15, S17 and S19, S1 carry-through, and the CSV side of S4, S10, S11 and S19. Field shapes are in `contracts.md` under "Framework-native — model-lint".

## What was built
| Item | File | What |
|---|---|---|
| S1 | `model.js` | `locked.frameworks[].report` = `pack.report`, unchanged. Row fields `xref`, `badge`, `autoFail`, `prep`, `milestone` and `superseded` go on `controls[k]` only when the row has them. A pack with no block gets no new keys; test with every block stripped. |
| S2b/c | `model.js` | `basis.packs[].notOfficial` and `disclaimers` |
| S2d | `model.js` | `TEXT.basisPoints` → `basis.points`: the four generic points in our words |
| S3 | `lint.js` | `GLOBAL_SEED` warns in every report. `packPatterns(model)` reads `report.lint` from the frameworks in the model, so a pack's phrases warn only when that pack is in the report. Both use the `assurance` code; the warnings are acknowledgeable and nothing is rewritten. "input to your/the Statement of Applicability" does not warn. |
| S5 | `model.js` | `basis.vocab`: the legend's nearest-term column (8 words), the footnote by owner, and the notes. `controls[k].suggested` appears only when `vocab.owner` is `client` (G6). `TEXT.resultHeader` = "Liongard result" (Q1). |
| S9 | `model.js` | The `strategy` view: per-row `indicative`, plus `framework.strategy` with an overall line capped by the weakest strategy. Only the three qualified forms exist. |
| S12 | `model.js` | When the primary framework has a FAIL, IN PART or RISK ACCEPTED row flagged `autoFail`, the checks behind it lead Key findings (`autoFail: [keys]`). `autoFailText` uses pack-data's wording, which holds for all three rows. |
| S15 | `model.js` | `locked.evidenceIndex` (EV-nn per inspector type, no system names). Every control gets `evidenceType` and `evRefs`. `basis.sampling` holds the no-sampling sentence. |
| S17 | `edits.js`, `model.js` | New locked body section `working`, placed between `recommendations` and `needs`, with an empty state. Older drafts get it through `mergeSections`. |
| S19 | `edits.js`, `model.js` | A recommendation can carry `retestOn`, `resources` and `delivery`, each validated. The model adds `deliveryLabel`. When the primary framework has a report block and doesn't cite a check, that check is marked `advisory` with `advisoryLabel` (for example backup in a CE-primary report). |
| CSV | `csv.js` | Gap CSV: adds `Reference` and `Badge`, and prints `displayId` in Control. It adds blank client-to-complete columns per view: `soa` gets Applicable, Justification, Owner and Last reviewed; `profile` gets Priority and Goals. Remediation CSV: adds `Requirement` (`<packId> <group>`) and `Delivery`. All new columns are appended, so existing positions are unchanged. |
| For render | `model.js` | Not assigned to this package but needed by render: S8 `grid` (per-group counts, `subRows`, `principalText` "see sub-requirements"), S10 per-group `line`, S11 `checkRating` ("N of M checks passing"), and `view` on the results and controls sections. |

`editions.js` needed no change. Everything new is count-only or pack text, so both editions keep it.

## Decisions to review
- Evidence types: the spec has three. A fourth, **"No current evidence"**, is used for NO EVIDENCE rows, so that "Not assessed" isn't used for a row Liongard could test. AWAITING ATTESTATION is "Not assessed".
- The S9 target ("Maturity Level One", "ML1", "ASD's process") is a constant of the `strategy` view, because the pack schema has no target field. That is fine while E8 is the only pack using this view. If another pack uses it, the target should move into pack data.
- S12 reorders only Key findings, which also changes the remediation CSV row order. Top risks and the plan keep plan order.
- S19 advisory: generic rule (a check the primary doesn't cite), applied only when the primary pack has a report block. It covers backup in CE and is true for any framework.
- `working` sits before `needs`, not straight after Key findings. Any spot after Key findings shifts the builder's move-position text and the model's move test more, so this placement keeps the other packages' tests closest to unchanged.
- S2d points are separate (`basis.points`), not appended to `TEXT.basis`. The statement string, which tests and the PDF smoke test read, is unchanged.

## Tests
- New: `test/fw-model-lint.test.js`, 19 tests. They cover S1 (carry-through, and no keys or status changes when there are no blocks), S2, the S3 canaries (one per pack phrase, warning only with that pack in the report, plus the global seed and the "input to" exception), S5 (legend data, and Suggested only for the client owner, never an assessor term on a row), S9 (across 5 scenarios, never "achieved", attested → "Client statement", the indicated/not-met rule), S12, S15, S17, S19 (op validation, advisory), and the CSV for S4, S10, S11 and S19. Also the S8/S10/S11 data, GR-1, and no names.
- Full suite: `node --test "test/**/*.test.js"`: 512 tests, 502 pass, 7 fail, 3 skipped. The fails are the known engine-vendoring "dry run against the real Ops Portal" test and the 6 golden scenario tests (below). That is the same set that failed before this package.

## Golden diffs (not regenerated)
- `test/golden/<scenario>/model.json` in all six scenarios: one added entry in `sections`, `{ id: 'working', on: true, locked: true }`, between `recommendations` and `needs` (5 lines each). No fact, word, heading or HTML-structure change; the renderer skips `working` until the render package adds it, after which `html.sections` and `headings` will change too.
- `test/golden/<scenario>/ins.json`: pack-data's C23 row order, already listed in `fw-pack-data.md`. Not caused here.
- Lead: accept both with `UPDATE_GOLDEN=1 node --test test/golden/golden.test.js` after the render package.

## For the render package
Everything it needs is in the model; see contracts. Print `report.notOfficial` first in each pack box, then `disclaimers`, `basis.points` and `basis.sampling`. The legend's nearest-term columns come from `basis.vocab`. Never print `report.lint`. The `suggested` line goes under the chip; it exists only for client vocabularies. `autoFailText` goes under the chip. For a principal row with `subRows`, print `principalText` instead of the chip. The S9 table is `results.rows[i].strategy`. The S8 grid is `results.rows[i].grid`, under `report.superGroups`. `evRefs` and `evidenceType` go in the control detail. Appendix A uses `sections['appendix-sources'].index`. Render `working` (the empty state is `empty`). Recommendations: `advisory`/`advisoryLabel`, `retestOn`, `resources`, `deliveryLabel`. The S10/S11 client columns are `model.CLIENT_COLUMNS[view]`: auditor template only, never the client PDF (Q7).

## Left or deferred
- S13, S16, S18, S20 and S21–S25 are out of scope. The builder UI has no inputs yet for `retestOn`, `resources` or `delivery` (renderer screens are not this package's). They can be set through the `recommendation` op.

## Touched outside my package
- `src/renderer/builder/outline.js`: one line added to the `B.SECTIONS` copy for `working`. `test/builder.test.js` requires it to equal `EDITS.SECTIONS`.
- `src/renderer/builder/editor.js`: one `LOCKED_TEXT.working` help line.
- `test/model.test.js`: `SPEC_SECTIONS` gains `working`.
- `test/builder.test.js`: "position 4 of 6" → "of 7" (one more body section).
- `test/live-fix-report.test.js` (L6): plan order is now checked within the autoFail part and within the rest, and the autoFail part must come first (S12).
- `docs/build/contracts.md`: new section "Framework-native — model-lint".
- No engine, pack, schema, loader, render-html, CSS, userData or Ops Portal file touched. No API or MCP calls. No git commit. To measure the golden diff, the goldens were backed up to the scratchpad, regenerated in place, then restored byte for byte from the backup (checked with `diff -rq`).
