# Live should-fix: report-content-2 package (1 Dec 2026)

Items: L19, L20, L24, and the L13 report wording (the frameworks package flags it: a Recommended framework left out with no reason reaches the report with the reason "Also relevant, available on request.", `packs/recommend.json` `alsoRelevant`; `wiz.alsoRelevant` in `src/renderer/frameworks.js`). Source: `docs/reviews/2026-12-01-live/product-manager.md`, ui-designer F4/F5, business-analyst F5, ux-designer F7/F8, msp-practitioner #7/#9. Synthetic data only; the live models in `.qa/live/{dunder,contoso,astro}/model.json` were read (and fed to the pure summary functions in a scratch script outside the repo), never re-run. No API or MCP data call; nothing committed. `src/main/engine/` not touched.

## Done, and how each acceptance check is met

**L19: numbers and units that disagree side by side.**
- One definition and label per inspector number. Facts `sources.count` (every launchpoint, unchanged), `sources.active` (health not `Inactive`, the engine's own "live" set behind "Monitoring evidence is current") and `sources.current` (active, Fresh or Due). `basis.inspectors.line` = "80 inspectors configured · 70 active" prints on About this report and on the client Appendix A ("Evidence sources: …"); the technical edition's evidence check reads "20 of 70 active inspectors have current data (80 configured)". The Astro shape (80/70) and the live disagreement (About 80 vs Appendix C 70) now print the same two numbers with their labels. Note: the UI report suggested "scheduled"; the real definition of the 70 is "not Inactive" (`compliance.js:291`), and 53 of Astro's 80 were "not scheduled", so the label is "active", not "scheduled".
- Units on every count: `rollup.js` `Framework.stale` now counts **controls** with NO EVIDENCE · STALE (BA F5: it counted checks under a controls table); the checks count is kept as `staleChecks`. Results by framework prints "Evidenced = pass + in part + fail (10 requirements). 4 requirements with no evidence because the evidence is stale." Key findings print "17 people to fix" / "1 endpoint to fix" (`findings.checks[].toFix`, `editions.toFixText`). Tile label "Checks (tests) with no evidence". Starter summary: "N <unit> attested".
- One line on why passing checks don't make a passing control (`TEXT.checksVsControls`): under the At a glance tiles and in the starter summary, whenever any check passes or is in part (Dunder's "2 of 15 checks pass" beside "0 pass" per framework).
- Inline lists: `editions.capList` (de-duplicated, "UniFi Cloud (5)", capped at 3 + "and N more") and `editions.tidyLists`, applied to the engine's evidence sentences in the technical edition (Contoso "Issues on UniFi Cloud, UniFi Cloud, …, Auvik" → "Issues on UniFi Cloud (5) and Auvik"; Astro's 19 hostnames → "AST-PC01, AST-PC02, AST-PC03 and 16 more"; an engine list already cut "… and more" stays "and more", never a made-up count) and to the starter summary's "Checks that fail" / "No evidence for" lists. Lists whose names carry a parenthesised detail (leavers) and short lists with no repeats are left as written.
- Acceptance "QA scan: every count label names its unit; About and Appendix C counts match": test asserts no bare "N to fix" in any shape/edition, every `toFix` prints, the tile label, the unit on the stale line, and that every "N of M (active) inspectors" in the technical HTML uses the same M as the About line.

**L20: the executive summary leads with risk.**
- Model `summary.risks`: the top 3 checks in plan order (severity, FAIL before IN PART, controls lifted, number affected), each as one plain-English, count-only sentence plus why it matters (`editions.RISK`/`riskOf`). Live shapes, read against the three `model.json`s:
  - Dunder: "9 accounts with admin rights can sign in without MFA in at least one system (9 of 9 checked; no MFA data for 11 more)"; "17 people can sign in to at least one system without MFA (17 of 18 checked; no MFA data for 11 more)"; "3 firewalls have critical findings in health, subscriptions, firmware or configuration (3 of 4 checked)".
  - Contoso: admin MFA 15 of 16 (3 no data); "7 devices run an operating system past end of support (7 of 26 checked)"; people MFA 23 of 28 (6 no data).
  - Astro: admin MFA 10 of 16 (30 no data, FAIL · AGING); people MFA 46 of 97 (34 no data); OS 19 of 31.
  When fewer than 3 checks fail, a "Liongard has no current evidence for N checks: …" line fills in; nothing is invented when nothing fails.
- One line on what the MSP will do this quarter: `blocks.plan`. The MSP writes it with the new edit `plan { text|null }` (labelled "What <MSP> will do this quarter", `origin: 'msp'`, linted, carried by Run again and kept out of an export until confirmed). Without one, a suggested line from the top risks, labelled "(suggested from the Liongard results)": "This quarter MSP ABC will start with the top risks: enforce MFA on every admin account, enrol everyone in MFA and resolve the firewall findings." MSP text never touches `locked` (test: `locked` and `risks` deep-equal with and without a plan).
- One line on what's needed from the client (`summary.ask`), counted from "What we need from you": Dunder "Answers to 10 questions about policy and process and statements for 24 controls Liongard cannot test."; Contoso 13 / 45; Astro 5 / 4.
- Coverage tiles below: rendered order is Top risks → plan → ask → At a glance (test asserts the order in both editions for all three shapes).
- Not verified: the owner reading the Dunder re-run summary (needs the lead's live re-run).

**L24: ticket-ready CSV.** Remediation and gap CSVs gain a `Client` column; the D16 word splits into `Status` (base word) and `Freshness` (Aging / Stale from the modifier, else Current / Unknown from the evidence band); remediation `Priority` is the MSP recommendation's priority, else from severity (critical/high → P1, medium → P2, low → P3), MSP findings too. Count-only unchanged (built from the client edition, L8). Test covers both editions of the Dunder shape, the aging-89d scenario (Aging rows), stale-91d gap rows (NO EVIDENCE / Stale), and that no item name reaches the bytes. Not verified: an actual PSA import.

**L13 report wording.** A left-out framework whose reason is the neutral scope line (or empty, or flagged `alsoRelevant: true`) is `basis.removed[].kind: 'available'`: its block is template text (not MSP text, not linted), and About this report prints it under "Also relevant to this client · Available on request: PCI DSS v4.0.1." instead of "Excluded by <MSP>". A typed reason still prints "Excluded by <MSP>: <reason>". NIS2 covered by DORA is never in `removed` (the frameworks package puts it under Not applicable), so nothing prints for it.

## Tests
- New: `test/live-should-report-content-2.test.js` (9 tests): L19 inspector definition (Astro 80/70/20, both editions, QA count scan); L19 stale counts controls (stale-91d, every pack); L19 units (Dunder/Contoso/Astro shapes, both editions); L19 list tidying (live strings + built technical edition + starter cap); L20 risks/plan/ask/order (three shapes, both editions, count-only); L20 `plan` edit (label, lint, GR-1 locked unchanged, Run again carry/confirm/export); L20 nothing failing; L24 CSV; L13 neutral wording.
- Updated (outside my package): `test/csv.test.js` column indexes (+1 for Client; Status compared to the base word), `test/live-fix-report.test.js` one CSV regex (Status, Freshness, Severity, Affected).

## Suite result
`node --test "test/**/*.test.js"`: 434 tests, 424 pass, 8 fail, 2 skipped.
- 6 golden failures (expected; not regenerated). Golden diffs I cause: every scenario's `model.json` gains facts `sources.active` / `sources.current` (northwind 44 / 9; empty-env and all-errored 0 / 0; stale-91d 44 / 0; mfa-46-of-47 44 / 9; backup-2019 45 / 10); stale-91d per-pack `counts.stale` now counts controls (cis-ig1 12→13, csf 13→10, dora 13→10, e8 4→2, gdpr32 7→2, hipaa 8→7, ins 12→11, iso 13→14, nis2 9→5, pci 12→15, popia 10→4; ce and ce-plus unchanged) and the model's `fw.<id>.stale` facts likewise. The other golden diffs come from other packages (pack mappings L17, engine). Section list, issues and HTML headings are unchanged by me.
- `S10 Settings` (renderer-screens, "tested 1 day ago" vs "2 days ago"): date-dependent, another package's screen; not touched.
- `core-vendored` dry run: `panels/compliance.js` upstream-changed while the Ops Portal port runs; engine package, not touched.

## Deferred / unverified
- The Builder's control filter chip "No evidence 20" beside the checks tile (ux F7): `src/renderer/builder/outline.js` is another package's file; it should read "Controls: … No evidence 20". The model tile now says "Checks (tests) with no evidence".
- No Builder UI for the `plan` edit yet (it is reachable through `report:save` ops; the builder package adds the field). Issue pre-flight does not warn when the suggested plan line was never edited.
- `report.css` has no style for `.rpt-risks` (a plain ordered list); report-layout may style it and check pagination (L18).
- The basis "Checks with stale evidence (STALE): a; b; …" list in `render-html.js` is not capped (render-owned; the names are check names, not items).
- Risk wording is mine; not reviewed by msp-practitioner / ux-designer. Live outputs not regenerated (no re-run allowed).

## Touched outside my package
- `src/main/report/edits.js` (additive): op `plan`, `confirm` handles the plan, `runAgain` carries it.
- `src/main/report/render-html.js` (minimal additive, owner report-layout): summary order (risks, plan, ask, then tiles, plus the explain line); unit on the evidenced/aging/stale line; `toFix` in Key findings; inspector row label (`inspectorsLabel`); "Also relevant to this client" line for `kind: 'available'`.
- `test/csv.test.js`, `test/live-fix-report.test.js`: CSV column indexes for L24.
- `docs/build/contracts.md`: new section "Live should-fix — report-content-2".
