# Must-fix — engine-truth (2 Dec 2026)

Review: `docs/reviews/2026-12-02-report-review/cybersecurity-specialist.md` §4 (M1-M6, M8, M10) and §2.3 (three coverage
numbers). Owner said "Yes, start must-fixes". Contract: `docs/build/contracts.md` "Must-fix — engine-truth" (the
`report/coverage.js` signature was written first, for the content package).

## What changed (files)
| Item | Files | What |
|---|---|---|
| M1 DORA Art 8(7) | `scripts/build-packs.js`, `packs/dora/*`, `packs/CHANGELOG.md` | `rating` partial → attest; `os` kept as supporting input (an attest row's checks are never scored). Tested/gap: the out-of-support list is input to the yearly legacy-system risk assessment, which the entity confirms. Never FAIL from `os`. |
| M2 DORA Art 8(4) | same | attest; `assets` supporting only (the PCI 12.5.1 / CIS 1.1 pattern); `proposedChecks: assetInventory`. |
| M3 PCI 12.3.4 | `build-packs.js`, `packs/pci/*` | attest; `os` supporting; gap says the 12-monthly review itself is an attestation. Chose attest (not IN PART): any status from `os` would still score a review Liongard can't see. |
| M8 DORA Art 15 | `build-packs.js`, `packs/dora/*` | **Row dropped** (correction `fields: ["removed"]`). Justification: Art 15 is the mandate for the RTS (2024/1774) and puts no obligation on the entity; the RTS articles already sit as `xref` on Arts 6-14, so folding adds nothing and keeping the row inflated the NOT ASSESSED count. DORA now has 20 rows. |
| M6 MFA caveat | `build-packs.js`, every pack | Row field `caveats: [CAVEATS.mfaRegistration]` on every full/partial row an `mfa`/`privMfa` check backs (directly or via an LCC), all 13 packs; the sentence is also appended to `gap` where it wasn't already said. Schema `control.caveats` (≤ 6 × ≤ 300). |
| M4 denominator | `report/rollup.js` (gate `estate`, R6) | Managed-only device checks (`malware`, `edrAll`, `patch`, `hostFw`, `encrypt`) carry `estate = { seen, managed, unmanaged, evaluated, notChecked, unit }`; with a current `assets` result showing unmanaged endpoints, a PASS becomes IN PART with `estateCap = { code: 'unmanagedDevices', n, of, text }` ("27 of 40 endpoints seen are not managed and were not checked"). `os` carries `estate`, never capped. FAIL / IN PART unchanged; a stale/unread `assets` caps nothing. Each control gains `estate` (fewest evaluated among its device checks). Covers CE A8.R1/A8.R3, A6.R3, A4.R1/A4.R7 and the equivalents in every pack (they cite the same checks). |
| M5 provenance | `report/recency.js` | Every check with sources gains `sources.items = [{ name, inspector, systemId, lpId, asOf, days, role, used, stale }]`: EVERY contributing launchpoint (from the engine's `sources.lpIds`; older snapshots by inspector name), role `evidence` / `population` / `context`. Plus `ageRole` and `evidenceFrom` (this session): the MFA age can still come from Active Directory (oldest contributor, GR-2 unchanged), but it is now marked `population`, and `evidenceFrom` = Microsoft 365, Duo. Age banding unchanged. No engine patch was needed (lpIds already in engine 0.7.1), so no PATCHES.md entry. |
| Coverage | `report/coverage.js` (new, pure) | `coverage(rollup, loaded)` / `frameworkCoverage(...)` → method (tested/full/partial/attest/notAssessed/supporting), achieved (evidenced/current/aging/noEvidence/stale, of = method.tested), population (devices seen/managed/unmanaged/evaluated/notChecked; accounts inScope/evaluated/noData), states (attest/awaiting/attested/expired/notAssessed/noEvidence). Never a percentage. |
| M10 data | `packs/recommend.json`, schema | DORA rule `leads: true`. |

### Decision: malware source "Acronis Cyber Cloud"
The engine catalogue lists Acronis Cyber Cloud as "Backup & protection" (Cyber Protect has anti-malware), so `roleOf('malware', 'Acronis Cyber Cloud')` is `evidence`, while Veeam or an RMM is `population`. The reviewer's complaint was that a single `ageSource` read as THE source; every contributor is now listed with its role and as-of date.

## Tests
`test/mf-engine-truth.test.js` (17 tests, all pass): M1/M3, M1 attestation, M2, M8, M6 (every pack), M4 cap / no cap / never raises (every scenario × every pack), M5 items, M5 ageRole/evidenceFrom (new), roleOf, stale contributor, pre-L1 snapshot, coverage (northwind and nothing-connected), M10 data, build reproducibility.
Related suites pass: recency, rollup, live-engine-truth, snapshot, packs, parity, core-vendored, invariants, fw-qa-guardrails (105/105).

## Full suite
First run this session: 687 tests, 654 pass, 27 fail. Second run: 228 fail, all from another package mid-edit (`Error: i18n: no text for "editions.estate.fix"`, thrown from `editions.js`/model, not my files).
Expected golden failures (not regenerated):
- `golden: northwind / empty-env / all-errored / stale-91d / mfa-46-of-47 / backup-2019` — roll-up goldens move as intended: DORA Art 15 removed; DORA 8(4)/8(7) and PCI 12.3.4 NO EVIDENCE/FAIL → AWAITING ATTESTATION; device rows gain the reason "28 of 39 endpoints seen are not managed and were not checked" and IN PART code `inpart` → `partial` (same printed word). The model golden also moves with the content package's coverage wording.
The other 21 failures from run 1 are renderer/model wording owned by the content/render packages mid-change ("Liongard evidences" → three-number coverage, a "Monitored by Liongard" column, NOT ASSESSED rename, the readiness section); none touches roll-up, recency, packs or coverage. Re-run once those packages finish.

## i18n
New key: `src.rollup.unmanaged` (en.json; English placeholder in fr, de, es, nl, it, pt, ja, ar). Parity passes. The M6 caveat is pack text (packs are English source; framework translations are a later package).

## Requests (outside my files)
1. **report/recommend.js (M10)**: a definitely-true rule with `leads: true` should become `primaryBaseline` ahead of the region baseline (which stays pre-selected as a Baseline), so Contoso (IE + finance) gets DORA primary, not CE.
2. **report/model.js / render (content)**: copy `estate`, `estateCap`, `sources.items` (drop `name` in the client edition), `ageRole`, `evidenceFrom` into `locked.checks[k]`, and `estate` + row `caveats` into `locked.controls[k]`; print `estateCap.text` beside capped results; use `coverage()` for the three numbers; never print `ageSource` as the evidence source.
3. **report/rollup.js hardening (mine, deferred)**: no device check is in any pack's `strict` list today; if one is added, an estate-only IN PART must not become FAIL under the strict rule (unknown is not failure, as for `coverageCap`).

## Touched outside my package
None this session. This package was resumed from an interrupted earlier run, whose edits outside the owned files (if any) are not recorded; `test/packs.test.js`, `test/parity.test.js` and `test/recency.test.js` changed today and may include its DORA 20-row / new-field adjustments. Please check them in review.
