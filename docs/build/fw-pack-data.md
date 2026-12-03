# fw-pack-data: framework-native pack data (S1 schema and loader, S7, report data for S2a, S4, S5, S6, S12, S14; S26 for CE/NIS2/E8/CSF)

Date: 1 Dec 2026. Spec: `docs/research/2026-12-01-sample-reports/SPEC.md` (sections 3 and 4), owner decisions Q1–Q4 and Q6–Q8. References come only from `verification.md` rows marked Confirmed. Q5 (CIS licence) is still open, so the CIS pack is unchanged apart from its report block with the S2 independence disclaimer.

## What was built
- **Schema** (`src/main/packs/_schema/pack.schema.json`): optional `pack.report` (`$defs.report`, `$defs.statusMap`) exactly as S1 describes: view enum, rowNoun, refLabel, idPrefix, notOfficial (required in the block), disclaimers, vocab {label, owner enum, map of all eight statuses, notes inpart/risk/attested}, superGroups, lint. Optional row fields `xref` (≤60), `badge` (R/A/Standard), `autoFail`, `prep`, `milestone` (1–6), `superseded`. Every object has `additionalProperties: false`.
- **Loader** (`src/main/report/loader.js`): `checkReport` covers the rules the schema can't express. Lint patterns must compile. superGroups must name declared groups, each once, in row order, and cover every group that has rows. `prep` is only allowed on `not_assessed` rows. Also new: `reportOf(pack)` and `REPORT_VIEWS`. A pack with no block loads unchanged.
- **Generated packs** (`scripts/build-packs.js`, then `node scripts/build-packs.js`): `REPORT` blocks for the 11 legacy packs. Also `ROW_FIELDS` (CE `xref` + `autoFail`, NIS2 and DORA `xref`), HIPAA `badge`, and corrections C18 and C20–C26 (`REWRITES` handles source and note wording). `lintPack` now also lints report text, `xref` and `prep`.
- **Hand-written packs**: `ce-plus/pack.json` and `gdpr32/pack.json` (report block and assessor), `gdpr32/controls.json` (`xref`), `ce-plus/controls.json` TC rows (`prep`; the CE rows are re-copied by the build).
- **CHANGELOG**: C18–C26 table, the new presentation data, and the S26 tick list against V1–V15.

| S-item | Where | Done |
|---|---|---|
| S1 | schema, loader | block and row fields, semantic checks, `reportOf` |
| S2a | `assessor` in all 13 packs (C18) | "certif" only in CE, CE+ and ISO |
| S2b/c | `report.notOfficial`, `report.disclaimers` | all 13. Nothing relies on unopened sources: no ®, no CC BY-NC-ND line, no PCI trademark wording |
| S3 seed | `report.lint` | pack-specific phrases. The global seed is the linter package's |
| S4 | `xref` / `badge` / `refLabel` / `idPrefix` | CE/CE+ 36 rows (A7.R9 none), NIS2 10, DORA 18 (none on Art 5, 13, 13(6)), GDPR 8 ("see"), HIPAA 44 badges (9 Standard), ISO `A.` |
| S5 | `report.vocab` | assessor: CE, CE+, PCI, E8 (ASD's seven outcomes; NO EVIDENCE → "No visibility"). client: ISO, CSF, HIPAA, ins. PCI ATTESTED and RISK ACCEPTED are footnoted, not renamed (Q3) |
| S6 | `report.superGroups` | PCI six goals; ins four topic clusters |
| S7a | C19 (decision) | GV-02 = Annex A **A.5.1**. The ref stays `"5.1"` because `edits.js governanceCites` links it to row 5.1; it displays as A.5.1 via `idPrefix`. Cybersecurity-specialist to confirm |
| S7b | C20 | empty 164.314 group removed. 164.314 was not opened, so adding rows would break G9 |
| S7c | C21 | A6.R3/A6.R4 "a No … automatic fail"; A7.R4 "some answers" (A7.15 has another trigger) |
| S7d | C22 | E8 ASD Essentials banner (Q6) |
| S7e | C23 | ins rows in carrier topic order, 10 groups |
| S7f | report blocks | all 13 packs |
| S12 | `autoFail` | A6.R3, A6.R4, A7.R4 (CE, CE+); not A6.R1 |
| S14 | `prep` | CE+ TS.Scope and TC1–TC5, paraphrased from V4. The rows stay NOT ASSESSED |
| S26 | C21, C24, C25, C26 | CE sources, NIS2 OJ citation and (j), E8 ML1 summaries and sources, CSF four verbatim names and note |

## Tests
- New: `test/fw-pack-data.test.js` (28 tests, one or more per S-item acceptance check). Schema negatives cover unknown keys in the block, vocab, map, notes and superGroups; bad view, owner, badge and idPrefix enums or patterns; an over-long xref; milestone range and integer; an unknown row field; plus the loader's semantic rules. A no-report pack still loads.
- Updated (pack tests): `test/packs.test.js` (catalogue order is compared as a set only when an `order` correction is logged; the unit check is skipped only when a pack-level correction lists `unit`). `test/parity.test.js` now compares rows by ID in the vendored order and skips `group` for a pack with a logged regroup. Both changes are needed for C23 and are additive.
- Full suite: `node --test "test/**/*.test.js"`: 493 tests, 483 pass, 7 fail, 3 skipped. The fails: 1 is the known engine-vendoring "dry run against the real Ops Portal" test (ignore). The other 6 are the golden tests, failing only on `test/golden/<scenario>/ins.json` in all six scenarios.

## Golden diffs I cause (not regenerated)
`test/golden/{northwind,empty-env,all-errored,stale-91d,mfa-46-of-47,backup-2019}/ins.json`: **row order only** (C23). I regenerated into the scratchpad and compared: with controls sorted by ID, each file is byte-identical to its golden, so no status, word, count or check changes. No other golden file (the other 12 packs, `model.json`) differs. Lead: accept with `UPDATE_GOLDEN=1 node --test test/golden/golden.test.js`.

## For the other packages
- Rendered wording changes already visible without renderer work: the `assessor` text (still under the old "Who certifies" label until the renderer relabels it "Formal assessment by"), the E8 banner, the CSF names, the E8 summaries and the CE summaries.
- autoFail marker: use "Some answers to these questions are marked as automatic fail of the self-assessment". It is accurate for all three rows, while "a No here" is wrong for A7.R4.
- `vocab.map` keys follow the status family: `partial`→`inpart`, `recorded`→`attested`, `expired`→`awaiting`, and `na` with `noEvidence`→`noEvidence`.
- The ins `superGroups` titles are ours, not carrier wording.

## Left or deferred
- S13, S16, S18, S20–S25 are out of scope. `milestone` and `superseded` exist in the schema only.
- Not opened, so not used: CIS ® and licence wording, PCI SAQ lists, Prioritized Approach, and PCI trademark guidance. IASME's own Danzell PDF also needs closing: the owner can drop it into the repo.
- DORA row sources still cite the third-party mirror, and the GDPR/HIPAA row text is unchanged. S26 for those packs was out of scope this round.

## Touched outside my package
- `test/parity.test.js`: compares rows by ID (`inVendoredOrder`) and skips `group` for a logged regroup (`fieldsOf`). Additive, needed for S7e, as S7 asks.
- `docs/build/contracts.md`: new section "Framework-native — pack-data".
- No engine, model, renderer, lint, CSV, userData or Ops Portal files were touched. No API or MCP calls, no git commit.
