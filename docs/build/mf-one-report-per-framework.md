# Must-fix: one-report-per-framework (2 Dec 2026)

Owner ask (John): "an option to separate the report into their own report regardless of the number of frameworks selected".
Lead decision per both reviews (`docs/reviews/2026-12-02-report-review/ui-designer.md` §B, `cybersecurity-specialist.md` §3).
Synthetic data only; no Liongard API/MCP call, no userData, no commit, goldens not regenerated.

## What I built
One draft per client run, with `draft.layout = 'perFramework' | 'combined'` (validated; `perFramework` is the default
for new drafts; a draft stored before the field reads as `combined`; one framework is one report either way).

| Area | Files | What |
|---|---|---|
| Draft | `report/edits.js` | `LAYOUTS`, `DEFAULT_LAYOUT`; `meta { layout }`; `newDraft({ layout })`; `narrative { packId, text }` = per-framework narrative override (`draft.narratives[packId]`, cites `fw:<id>`; dropped when its framework is removed; carried by Run again; `confirm` covers it); `checkDraft` checks both fields. |
| Model | `report/model.js` | `meta.layout` (effective); `opts.only` (set by layout.js) keeps MSP findings / recommendations only in the reports they apply to (none tied = every report); unconfirmed carried per-framework narratives block Issue. |
| Set | `report/layout.js` (new, pure) | `buildSet` → combined model + one model per framework (same snapshot, register, exclusions, clock; `siblingDraft`: own narrative else shared, own hidden groups; `narrowPrior` for "What changed"). Per-framework meta: `reportId = <id>-<suffix>` (suffix = lower-case pack key: ce, pci, gdpr32, cis-ig1), `parentReportId`, `suffix`, `framework`, `siblings`, `setFrameworks`, `fileCode`. Remediation IDs `R-01…` from the combined plan order, stamped on every model's findings (one ID per fix across reports). `lintSet` = every report's warnings once by id. `folderName`, `reportsView`. |
| Render | `report/render-html.js` | "Sibling reports from the same evidence: …" row on the cover and in About this report (with the shared snapshot ID); findings headed by their remediation ID when present; footer `Report <8>-<suffix> v<n>`. Everything else comes from the one-framework model (own cover, coverage, scorecard, findings, outside list, requests, controls, appendices A/B, disclaimers/legend of that pack only, method, snapshot/evidence window, sign-off). No "Also in" (checks list only their own framework). |
| CSV | `report/csv.js` | Still one file from the combined model (Frameworks column as before). Per-framework layout only: appended `Remediation ID` column; gap rows carry their framework report's ID. Combined columns unchanged. |
| IPC | `ipc/report.js` | `report:create { layout? }`; `ReportView` gains `layout`, `reports: [{ packId, key, code, suffix, name, reportId }]`; `lint` = `lintSet`; `ack` accepts any report's warning; `setOf()`, `storedLayout()` exported. |
| IPC | `ipc/export.js` | `report:preview { framework? }` → that framework's report (unknown → first) + `layout, reports, framework`; issued → stored `report-<suffix>.html`. `report:preflight` adds `layout, reports`. `report:issue`: all framework reports rendered and printed before anything is written, issued together under one version; `version.json` hashes `model.json, draft.json, brand.json, model-<s>.json, report-<s>.html, report-<s>.pdf` (no combined html/pdf in this layout) and records `layout`, `reports[]` (with `modelHash`, file names). `export:pdf|html { framework? }`: one file per framework, `<Client>-<FW>-<date>-v<n>[-technical][-DRAFT].<ext>`, in one folder `<Client>-<date>-v<n>[-technical][-DRAFT]` (one save dialog names the folder; `LGCR_EXPORT_DIR` writes straight into the QA dir); every file logged with its own hash and `frameworkReportId`. Issued: stored bytes re-hashed first (a tampered sibling refuses), other page size printed from `model-<s>.json`. CSV refuses `framework`. Combined layout unchanged. |
| IPC | `ipc/profile.js` | wizard choices keep `layout` (validated). |
| Issue | `report/issue.js` | `versionRecord`/`writeVersion` hash and write every file given (FILES first); `versionRecord({ reports })` adds `layout`, `reports`; `namesOf`. |
| UI | `renderer/frameworks.js`, `shell.js`, `collect.js` | "Report layout" fieldset under the list when 2+ ticked: "A separate report for each framework (N reports)" (default) / "One combined report (management summary)"; Lead-framework radios hidden in split mode; kept in the wizard and the saved choices; sent to `report:create`. The default title no longer lists framework codes in split mode (each cover names its own). |
| UI | `builder/editor.js`, `preview.js`, `screen.js`, `issue.js`, `app.css` | Cover → Report settings "Report layout" select (2+ frameworks); preview switcher (toggle buttons per framework, aria-pressed); Executive summary: per-framework narrative tabs (own text or shared); toolbar "Export DRAFT PDFs (N)", lead "· N reports from this draft"; Issue: "Layout: 3 separate reports, one per framework (CE, PCI, GDPR32) · Change" (opens the Cover field), the report IDs, buttons "Export DRAFT PDFs (3)" / "HTML (3 files)", saved message lists the folder and files. Token-only CSS. |
| Live QA | `test/helpers/live-scan.js`, `.qa/live/flow.js` | `modelFor(name, model)`: a per-framework PDF/HTML is scanned with its framework's part of the combined model (controls, packs, report ID); CSV and combined files with the whole. flow.js accepts "Export DRAFT PDFs (N)". |

## i18n keys (English placeholders in fr de es nl it pt ja ar)
`render.siblings.label`, `render.siblings.same`, `csv.col.remediationId`. Key parity passes. (The locale files were rewritten
by a JSON round trip: content identical, a few `\u` escapes in fr/ar became literal characters.)

## Tests
- New `test/mf-one-report-per-framework.test.js` (17): draft field and validation; narrative override; model per
  framework (same snapshot/statuses, own controls, all sections, IDs, siblings); remediation IDs shared; MSP
  findings/recs routing and shared governance; shared vs own narrative + lintSet; render per framework (title, running
  header, cover, coverage, report ID, footer, siblings, other frameworks never named, only own disclaimers); combined
  render unchanged; CSV; create/open view and wizard choices; DRAFT export file list/folder/one-framework/technical/
  cancel/combined; issue manifest, issued preview/exports/other page size/tamper; draft preview switcher payloads;
  Frameworks, Builder and Issue renderer controls (with axe-core); live-scan `modelFor`.
- New `test/one-report-per-framework.smoke.test.js` + `test/helpers/layout-smoke-main.js` (LGCR_QA=1): CE+PCI+GDPR32
  printed in both layouts and both editions through the real print window, read back with PyMuPDF (pdf-smoke.py rules
  + footer suffix on every page, sibling line, cover names only its framework). **Passed**. Pages: combined 45 (client)
  / 70 (technical); per framework CE 24/39, PCI 24/41, GDPR32 16/28. Also re-ran pdf, cover-fit, fw-render smokes: pass.
- Tests changed because they encode the one-file layout (now not the default for 2+ frameworks): `test/issue.test.js`,
  `test/live-fix-export.test.js` (create helper `layout: 'combined'`), `test/helpers/builder.js` (bootBuilder creates
  `combined` unless the test asks), `test/history.test.js` (one create). `test/renderer-screens.test.js` S5: the default
  title is now "client · quarter" in split mode.
- Suite: `node --test "test/**/*.test.js"` → 730 tests, 717 pass, 6 fail, 7 skipped (LGCR_QA). The 6 failures are the
  goldens, expected: `golden: northwind | empty-env | all-errored | stale-91d | mfa-46-of-47 | backup-2019` — already
  failing from engine-truth/report-content; this package adds `meta.layout` (draft default perFramework) to the
  4-framework model golden.

## Left / requests
- The method rules' generic example sentence ("for example MFA in Cyber Essentials and PCI DSS") prints in every report;
  it is method text, not a cross-reference. Reword it framework-neutral if an assessor objects (en.json `model.methodRules`).
- Combined-mode file name still uses the primary's code (behaves like today); report-content's request for
  `meta.fileCode` + `safePart(…, 40)` is still open.
- No "Also export a combined report" checkbox; switching the Cover field to combined and exporting gives it.
- Issued per-framework versions store no combined PDF/HTML; history/preview read the framework files.
- Builder editor/outline still edit the combined model (all frameworks' controls); the switcher only changes the preview.
- Translation package: the 3 keys above.

## Touched outside a single area
All files above (the lead allowed any file; changes are additive).
