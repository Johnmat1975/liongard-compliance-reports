# Re-check — report-layout (2 Dec 2026)

Package from the re-checks `docs/reviews/2026-12-02-report-review/ui-designer-recheck.md` (N1-N7, items 3/4/7) and
`cybersecurity-specialist-recheck.md` (readiness, wording, N2-N6, document hash). The owner's brief: reports shorter and
clearer. Synthetic data only; no Liongard API or MCP call; no userData; no commit; goldens not regenerated.
**Owner instruction for this run: "Skip QA".** The LGCR_QA smokes and the `.qa/mf/render.js` re-renders were NOT run,
so this package reports no page counts. Cover fit (L12) with the new hash row is unverified in print.

## What changed
- `src/main/report/model.js`
  - Readiness gate `readinessOf(achieved, total)`: `none` at zero, under 5% (`READINESS_SHARE`), or under 3 controls
    (`READINESS_MIN`) **while also under 20%**. Deviation from the brief's literal rule: "fewer than 3" alone turned
    2-of-8 frameworks (E8, GDPR Art 32 on Northwind) with real FAILs into readiness reports; hiding a read FAIL is a
    worse honesty risk than a long report. `warnFew` for a readiness framework with some evidence.
  - `meta.readiness` (every framework in the report is a readiness framework) → starter `model.starter.ready`, plan
    `model.plan.ready`, summary `readiness:true, risks:null`, no check tiles (no "TOP RISKS", "0 of 0", "each quarter").
  - Connect list: `L.checks[k].toolType` from `CHECK_CAPS` (copy of the frozen engine's `SOURCE` map) and
    `model.connect.cap.*` (examples are inspectors in `engine/stack-catalog.js` with that capability).
  - Findings: the asset check carries `limits` (controls whose device check has the unmanaged cap).
  - `basis.snapshotHash` = snapshot's own `sha256`/`hash`, else SHA-256 of its canonical JSON (keys sorted), taken
    before MFA exclusions; `basis.methodVersion`. `scrubSource` drops an empty trailing "Scope rationale:.".
- `src/main/report/render-html.js`
  - N1: out rows in Control-by-control are one line (ID+ref · requirement · chip · small eye-off · one-line evidence
    type); expanded blocks likewise (strategy view, auditor blank fields and CE+ prep list kept). Intro
    `render.ctl.introCompact` / `introLine` (N5: technical edition never mentions the auditor template). "What we need
    from you" prints counts + pointer (`render.needs.outPointer`), no per-control tables.
  - N2: outside list = 3 columns, two-line rows (ID + requirement; type · evidence to supply, 8pt muted), owner pill,
    status chip (markLine only when attested/expired). Client edition: one sentence per type present
    (`render.out.typeWhy.*`); technical edition: the row's own why. N3: `.rpt-blockhead` wrapper. Item 7: the first
    `<thead>` row names client + framework and repeats on every page.
  - N4: Total is the last `<tbody>` row (`tbody.rpt-grp--total` in the split table); results table kept whole.
  - N5: cover warning is a `<ul>`, one item per framework, regular weight, `**counts**` bold (`boldText`).
  - Readiness document: drops basis, changes, recommendations, working, needs, controls, appendix-open (findings kept
    only if a read check fails); results print "Sources to connect" with the tool type; summary has a readiness box.
  - Cyber N2 "Limits A4.R1 … (unmanaged endpoints not checked)"; N3 shared R-number line (per-framework reports).
  - Hash on the cover meta and Appendix A evidence dates, with the method version. N6 `cap1` on detail leads.
- `src/main/report/report.css`: "Re-check — report-layout" block (compact rows, block head, repeated header row, total
  row, warning list, hash, zero tile `rpt-kpi--zero`, finer hatch `.6mm/.9mm`).
- `src/main/report/i18n/*.json`: keys below; `editions.js` and `templates/*.json` unchanged.

## i18n
New keys (English placeholders in fr de es nl it pt ja ar): model.cov.warnFew, model.connect.cap.{identity,security,
management,network,dns,awareness,backup}, model.connect.either, model.plan.ready, model.starter.ready,
render.summary.{readyLabel,readyText}, render.ready.{heading,connectTool,sectionIntro}, render.findings.{limits,
limitsWhy,sharedR}, render.ctl.{introCompact,introLine}, render.needs.outPointer, render.out.{typesIntro,theadFw},
render.out.typeWhy.{policy,physical,assessor,integration}, render.basis.{snapshotHash,methodVersion}.
Changed English, re-translate: `model.cov.warnLow` ("monitors" → "tests part of", bold counts; the 8 locales got `**`
around their counts but still say "monitors"), `model.methodRules[0]` (framework-neutral; locales still name CE/PCI).

## Tests
- New `test/rc-report-layout.test.js` (5): hash stability/canonical order/own-hash/cover+Appendix A; gate thresholds;
  N1/N2/N5; cover warning list and asset "Limits"; total row, neutral method rule, Scope rationale scrub.
- Updated to the new design: `mf-report-content` (coverage/outside/needs/results/readiness tests), `render` (GR-5 in a
  readiness report; attested and statement-count detail read from the outside row), `fw-render` S14 (readiness prep in
  the outside row), `helpers/i18n-pseudo.js` (hash and method version are data).
- `node --test "test/**/*.test.js"`: 741 tests, 728 pass, 6 fail (goldens), 7 skipped (LGCR_QA).

## Golden diffs (not regenerated)
- Roll-up goldens (`<scenario>/<pack>.json`): the diffs shown (estate cap pass→partial, CE+ "Not tested by Liongard: the
  Certification Body tests this") come from engine-truth/rollup, not this package; intended per mf-qa.
- 4-framework `model.json` (this package, all intended): new `locked.basis.snapshotHash`/`methodVersion`,
  `checks.<k>.toolType` on readiness-connect checks, `meta.readiness`, findings `limits`, readiness summary shape
  (`readiness`, `risks:null`, no check facts), readiness starter/plan text, `warnLow`/`warnFew` wording, method rule 0,
  frameworks moving low→none under the new gate, `source` without an empty "Scope rationale:.". No status changes.

## Requests / left
- Preview/builder (not mine): show the report language in the preview header (UI item 4).
- QA package: run the LGCR_QA smokes (cover-fit with the hash row) and re-render CE per-framework client + readiness CIS.
- Packs: optional row `outside` block (type/owner accuracy, cyber N1).

## Touched outside my package
`test/helpers/i18n-pseudo.js` (one additive line: snapshotHash, methodVersion allowed as data).
