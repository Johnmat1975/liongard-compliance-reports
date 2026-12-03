# Must-fix: report-content (2 Dec 2026)

Package of the 2 Dec report review (`docs/reviews/2026-12-02-report-review/ui-designer.md`, `cybersecurity-specialist.md`). Owner said "Yes, start must-fixes". Synthetic data only; no Liongard API or MCP call, no userData, no commit, goldens not regenerated.

## What changed (files)
- `src/main/report/model.js`
  - **Coverage, three numbers** (`monitoringInto`): per framework `fw.monitoring = { total, evidenced, method, full, noData, outside, statement, other, monitored{…}, notMonitored{…}, population, readiness, lines{tested,noData,outside,population}, numbers, warning, title, tile, connect }`. `fw.coverage.line` is now `lines.tested` ("Liongard tests part of X of Y <unit>; it fully tests none." — "none" only when no `full` row has a result; "has current evidence for none of the Y … yet" at zero).
  - Reads engine-truth's `report/coverage.js` defensively (`coverageOf`: missing module or a throw → `numbers: null` and the model's own counts). Population comes from `Coverage.population.devices` when present, else the asset check. engine-truth's `achieved` is carried as `numbers.results` (the E8 guard-rail keeps the word "achieved" out of the model).
  - Facts `fw.<id>.mon.<bucket>`, `fw.<id>.out.<bucket>`, `.method`, `.outside`, `.statement`, `.otherSource`, `.fullTested`.
  - Every not-monitored control (`rating` attest / not_assessed) gets `monitored:false` and `outside { type, typeLabel, owner, ownerLabel, evidence, why, state, stateText, need }`. Type and owner are inferred (assessor test / physical / policy / not yet integrated) until packs carry an optional row `outside` block, which is read first.
  - Checks copy `estate` and `estateCap` (text translated); controls copy `estate` and the pack row's `caveats`. `detail.checks[k].sources` = engine-truth `sources.items` (id, inspector, name, asOf, days, used, role, stale); the client edition drops it.
  - `nearestTerm`: "Outside this report" → "Not evidenced here: the client must answer"; a term with its own parenthesis (CE+) → "Not evidenced here (CE+ tests are the assessor's)".
  - Evidence types: AWAITING → "Client statement needed", NOT ASSESSED → "Not tested by Liongard" (never "Not assessed").
  - `needs.notTested` (NOT TESTED rows requested, with owner and evidence to supply); the summary `ask` counts them; `summary.outside` tiles.
  - `meta.fileCode` ("CE-PCI-GDPR32", primary first) for the export file name.
- `src/main/report/render-html.js`
  - Order: cover, **executive summary (p2)**, About this report (half page: no scope cards, systems table, dates or legend; one-line pointer), results, findings, recommendations, working (dropped when empty, one line in the summary), needs, **Controls outside Liongard's view**, controls, sign-off, appendices. Scope cards, systems table and evidence dates moved to Appendix A; the legend prints once (Appendix B) with the "Not monitored by Liongard" definition.
  - Page breaks only on summary, controls and the first appendix (plus each framework block after the first in the outside and control sections); the rest flows with a 10 mm gap. Results and the outside list flow too: forcing them left near-empty pages in the smoke shapes.
  - Running header: shared sections name every framework (full names); each framework block of the outside and control sections names its own. `<title>` names every framework. Readiness frameworks read "Evidence readiness: <name>".
  - Cover: frameworks on their own line under the MSP title (parts of the title never wrap mid-run, `rpt-nw`); per-framework coverage sentences; three-segment meter (`rpt-meter-on` brand, `-nodata` dotted, `-out` hatched violet); one shared population line; low-coverage / readiness warning box; "About this report (after the executive summary)". The Frameworks meta row prints only on a one-framework cover; the meter caption likewise (the sentence beside the bar has the counts). Compact rules keep the cover on one page (L12 smoke passes A4 and Letter, 2-4 frameworks, PII notice).
  - Results: "Monitored by Liongard" / "Not monitored by Liongard" row groups with subtotals; readiness frameworks print the connect list instead of tables.
  - Control tables: monitored rows first, then a `rpt-subhead--out` row "Not monitored by Liongard (N)" and the out rows (violet edge, eye-off mark, type, owner, evidence line, pointer). Expanded blocks get `data-mon="out"`.
  - NOT ASSESSED prints as "NOT TESTED BY LIONGARD" (chip class, glyph and pattern unchanged; model word unchanged).
  - Technical edition: `tested` / `gap` on every framework's rows; Appendix C lists every source per check (inspector, system, system ID, as of, role, stale). Pack caveats print on tested rows (not where the gap text already says it). A capped check's reason prints once per row (no duplicate control reason or context line).
- `src/main/report/editions.js`: `partialReason` gives the estate cap reason first (`editions.estate.fix`); technical edition sets `meta.attestationRegister = true` and carries `sourceItems`.
- `src/main/report/csv.js`: gap and remediation CSVs print NOT TESTED BY LIONGARD.
- `src/main/report/report.css`: `--r-out:#5B4B8A`, `--r-out-tint:#F1EEF8` (7.45:1 on white, 6.5:1 on its tint); out rows, pills, tiles, meter segments; relaxed breaks; compact cover rules.
- `src/main/report/i18n/*.json`: 81 new keys (list below).
- Templates: `auditor.json` already had `attestationRegister: true` (unchanged); the technical edition now turns it on in any template.

## Tests
- New `test/mf-report-content.test.js` (24 tests): coverage wording across 6 scenarios x 4 framework sets (numbers add up, "none" only when true, cover + results + controls); population line and engine-truth numbers; fallback without coverage.js; renames (chip, CSV, vocab, evidence type); `--r-out` contrast and never brandable; eye-off on every out row; meter segments; summary tile; outside section placement/columns/rows in 4 edition x template combos; NOT TESTED rows requested; attested who/date/expiry; control-table split and results subtotals; readiness gate (none and low); layout order, Appendix A/B moves, page classes, empty working dropped; running headers per framework; cover title and `fileCode`; estate cap reason once per row; source table with system IDs (technical only); absent optional fields; technical tested/gap; attestation register; GR-1/GR-5; i18n keys in all 9 locales.
- Non-golden tests updated because they encoded the old wording or layout:
  - `test/model.test.js` (2): coverage line regex "Liongard evidences" → "tests part of / has current evidence for none".
  - `test/builder.test.js` (1): same wording in the At a glance facts and the starter.
  - `test/fw-render.test.js` (S1, S2, S2b, S4, S5b/c, S8, S9 Q2, S17): scope cards now in Appendix A; legend only in Appendix B; the "Not monitored" subhead row spans 4 columns; NOT TESTED BY LIONGARD chip word; E8 readiness gate prints no strategy table in no-evidence scenarios; empty "working" section dropped.
  - `test/a11y.test.js` (1): status cells may say NOT TESTED BY LIONGARD.
  - `test/csv.test.js` (1): gap CSV word.
  - `test/i18n-qa.test.js` (1): row regex allows `class="rpt-out"` after `data-ctl`.
  - `test/helpers/i18n-pseudo.js`: pack caveats and a vocab term's own parenthesis are pack text (allowed).
  - LGCR_QA helpers: `cover-fit.py`, `page-map.py`, `fw-render.py`, `i18n-qa-main.js`, `i18n-qa.py` — page 2 is the executive summary; About this report is found on pages 2-4.
- Suite: `node --test "test/**/*.test.js"` → 712 tests, 700 pass, 6 fail, 6 skipped (LGCR_QA). The 6 failures are the goldens, expected:
  - `golden: northwind | empty-env | all-errored | stale-91d | mfa-46-of-47 | backup-2019`: the roll-up goldens changed with engine-truth's M1-M4/M8 corrections (DORA rows, estate cap), and the 4-framework `model.json` golden changes with this package's wording, layout and new model fields (monitoring, outside, fileCode).
- LGCR_QA=1 smokes run here: cover-fit (L12), fw-render, page-map, pdf, i18n pass. `i18n-qa.smoke` fails only on "English left" in the ar/ja/… client PDFs: the English placeholder keys below, expected until the translation package runs.

## i18n keys added (English placeholders in fr de es nl it pt ja ar)
render.status.notTested, render.out.{title,label,intro,fwHeading,caption,why,type,owner,ownerIs,supply,none,pillStatement,pillOther,pillAttested,definition,seeList}, render.cover.{meterCaption,coverageMon,aboutLater}, render.mon.{label,subtotal,count,outCount}, render.ready.{intro,nothing,connect,caption}, render.needs.{other,otherText,otherCaption}, render.context, render.contextRest, render.basis.scopeInAppendix, render.legend.pointer, render.tech.{sourcesCaption,systemId,asOf,notUsed,role.evidence,role.population}, render.summary.kpiFrameworkTested, render.ctl.caveat, model.evidenceType.{await,notTested}, model.legend.notTested, model.outside.state.{attested,expired,awaiting,needed,received}, model.outside.type.{policy,physical,assessor,integration}, model.outside.owner.{client,msp,third}, model.outside.evidence.{policy,physical,assessor,integration}, model.outside.noGap, model.cov.{testedNone,testedSome,testedZero,noData,outside,outsideStatement,outsideOther,population,warnLow,warnNone,tile}, model.readiness.title, model.vocab.{notEvidenced,notEvidencedShort}, model.ask.other, model.legendPointer, model.starter.fwTests, editions.estate.fix. (`src.rollup.unmanaged` is engine-truth's.) Key parity test passes.

## Requests outside my files
1. **ipc/export.js** (file name): pass `framework: model.meta.fileCode || fw.key` to `ISSUE.fileName`, and raise `safePart(framework, 20)` in `report/issue.js` to about 40 so "CIS-IG1-HIPAA-CSF-ISO" is not cut (until the split package changes naming).
2. **packs** (build-packs): an optional row block `outside: { type: policy|physical|assessor|integration, owner: client|msp|third, evidence }` — the model already reads it first; today type/owner are inferred from rating, `assessorTest`, `prep` and physical wording. PCI `pack.json` note says "sub-requirements Liongard evidences": reword to "tests".
3. **rollup** (engine-truth): `src.rollup.assessor` "Not assessed: performed by the Certification Body" still prints as a CE+ row reason; suggest "Not tested by Liongard: performed by the Certification Body".
4. **recency** (engine-truth M5): the technical appendix's "Evidence age: Active Directory last read …" for MFA still names the population source; `ageSource` should prefer a `role: 'evidence'` source.
5. **Translation package**: the keys above, plus `model.basis` (still says "not assessed" in prose).

## Left / deferred
- Readiness gate threshold: "no current evidence" = no control with a Liongard result (AGING still counts; stale is NO EVIDENCE). A framework whose evidence is all AGING (live Astro) stays a framework report.
- The readiness branch keeps a compact one-line list of every control (no detail column) so AC-14 (every control printed once) holds.
- Sign-off: kept whole (`break-inside:avoid`) and flowing after the controls; not forced to share a page.
- Per-framework split, evidence annex, printed integrity hash: other packages.
