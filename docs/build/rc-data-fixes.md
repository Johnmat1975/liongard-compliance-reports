# Re-check — data-fixes (2 Dec 2026)

Inputs: `docs/reviews/2026-12-02-report-review/cybersecurity-specialist-recheck.md`, `ui-designer-recheck.md`, `docs/build/mf-qa.md`.
Synthetic data only. No Liongard API/MCP call, no userData, no commit, goldens not regenerated. The user said "Skip QA, get it done
by 6pm", so the `.qa/mf` render matrix was NOT re-run; unit tests were.

## What changed
| Item | Files | What |
|---|---|---|
| M5 remainder | `report/recency.js`, i18n `src.recency.populationSource` / `populationOnly` | After the gates, when the age's source has role `population`: if a used `evidence` source is exactly as old, it is named instead (Northwind MFA/privMfa: Duo Security, not Active Directory). If the population source is strictly older it stays the age (GR-2 unchanged) but `ageSource` reads "Active Directory (lists the population only; results read from Duo Security, Microsoft 365)". New field `ageInspector` = bare inspector name. Unread/stale checks unchanged. |
| M10 | `report/recommend.js` | A definitely-true rule with `leads: true` becomes `primaryBaseline`; the region baseline it displaces keeps tier Baseline and stays pre-selected (Contoso IE+GB finance: defaults `dora, ce, gdpr32`; CIS Recommended; the second-baseline sentence names the region baseline). `defaultPicks` puts the primary first whatever its tier. |
| "evidences" | `build-packs.js` (C27), packs pci/nis2/csf/popia, `report/recommend.js`, en.json | PCI note "with the sub-requirements Liongard tests part of"; NIS2/CSF scope lines and POPIA 19(3) gap reworded; recommend pull-basis text/warning "Liongard tests part of …"; en.json `render.summary.kpiFramework`, `render.results.coverage`, `model.coverage`, `model.starter.fw` → "tests part of". Left: cis-ig1 3.? / 8.? gaps ("config drift evidences drift", "connector health evidences collection": not coverage claims); recommend.json ceiling text "Liongard can evidence at most" (pre-pull, tests assert it). |
| N1/M7 `outside` block | schema, `build-packs.js` (`OUTSIDE`, ref N1), packs ce/ce-plus/pci/popia, CHANGELOG | CE (+CE+) A4.R2 policy/msp; A7.R9, A8.R2, A8.R5 policy/client (gap says the client confirms; inference gave integration/MSP); PCI 9 physical/client; PCI 11 assessor/thirdParty "ASV or penetration tester", evidence the ASV scan and pen-test reports; POPIA s20, 21(2) policy/msp. Build refuses an `outside` on a full/partial row. |
| CE+ reason | en.json `src.rollup.assessor` (English placeholder in 8 locales); ce-plus TS rows `tested` | "Not tested by Liongard: the Certification Body tests this" |
| CE+ vocab parenthesis | en.json `model.vocab.assessorTests` (+ placeholders) | Key added; model must use it (request 2). Pack term unchanged. |
| Combined file name | `ipc/export.js` | `meta.fileCode` (every code, primary first), e.g. `Northwind-Demo-CE-GDPR32-…`. Also applies to the single CSV of a per-framework export (`…-CE-PCI-GDPR32-…-remediation.csv`). |
| i18n-qa smoke | `test/i18n-qa.smoke.test.js` | "Statement of Applicability" in `FORM`. |

Sweep beyond the named rows: done for rows whose gap names another owner (MSP / client confirms / assessor / physical). Not swept: CIS/CSF "client or MSP answers" rows (default client is acceptable), E8-PA (owner arguably MSP).

## Tests
New `test/rc-data-fixes.test.js` (6): M5 tie and strictly-older cases, M10 Contoso + non-finance unchanged, combined file name, pack "evidences"/outside rows, CE+ reason + key.
Updated (intended behaviour change): recommend, live-should-frameworks (M10 order/primary), packs-new (CE+ tested text), fw-pack-data (C18-C26 regex excludes C27), packs (compare `outside`), issue/builder/mf-one-report-per-framework (file names), render (A6 age source = Duo Security), helpers/i18n-pseudo (pack `outside` text allowed as framework English).

Full suite (last run): 736 tests, 705 pass, 24 fail, 7 skipped. Not mine: render-html.js and model.js were being edited by another package during this run (null rows/`rpt-needother`, readiness title, A4 statements, GR-5, S4/S9/S10/S14/S15, L18(c), control tables, coverage, outside section). Golden failures (6) listed below.

## Golden diffs (not regenerated)
Intended: ce-plus TS.* `tested` and reason text (CE+ assessor wording); `outside` on CE/CE+/PCI/POPIA rows if the golden copies row fields; PCI note / NIS2 / CSF scope wording in the 4-framework model; `model.coverage` wording; `checks.mfa/privMfa.ageSource` Active Directory → Duo Security. Not intended: none known; check the 4-framework model golden for render/model changes from the other package before regenerating.

## Requests (other owners)
1. **report-layout (model.js)**: `rowExtras` accepts owner `'thirdParty'` (map to `'third'`) and `ownerLabel` (print it instead of the generic owner label). Today `thirdParty` falls back to the type's owner, which is `third` for assessor rows, so PCI 11 is right already, but `ownerLabel` is not printed.
2. **model.js `nearestTerm`**: when the parenthesis equals `EN('model.vocab.assessorTests')`, print `t('model.vocab.assessorTests')` (i18n-qa English-left cause (a)).
3. **render-html.js / model.js**: pass `ageSource` through `t.src()` so the population wording translates; it is English in other locales until then.
4. **renderer/frameworks.js**: S4 builds its own "Liongard evidences N of M … in the last pull" (line ~201): reword to "tests part of"; the "Baseline" tag (line ~116) keys on `it.primary`, so DORA leading shows "Baseline": key it on `it.tier === 'baseline'` instead.
5. **issue.js `fileName`**: `safePart(framework, 20)` can truncate a 4-code combined name (e.g. CEPLUS-GDPR32-POPIA-INS). Raise to 40.
6. **Translate** (later step): `src.rollup.assessor`, `src.recency.populationSource`, `src.recency.populationOnly`, `model.vocab.assessorTests`; re-translate the four "tests part of" en values above.

## Touched outside my package
`src/main/report/i18n/*.json` (new keys and the five en values above); `src/main/packs/_schema/pack.schema.json` (`control.outside`); tests listed above.
