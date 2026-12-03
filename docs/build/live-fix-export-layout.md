# Live fixes: export-layout package (1 Dec 2026)

Items: L8, L11, L12 from `docs/reviews/2026-12-01-live/product-manager.md`, with owner decision Q1 (the paper follows the client's first country). Synthetic data only. No live run, no API or MCP data calls, nothing committed. The `.qa/live/` evidence was read only (client countries: Dunder GB, Contoso GB+IE, Astro AU; `meta.pageSize` null in all three).

## Done, and how each acceptance check is met

**L8: CSVs are always count-only.**
- `export.js`: a draft CSV is built with `edition: 'client'`, whatever the draft's edition. A CSV no longer goes through the names gate, the file name has no `-technical`, and the exports log records `edition: 'client'`. An issued version's CSV ignores `edition` and is passed through `CSV.countOnly`.
- `csv.js`: new `countOnly(model)`. A client model passes through unchanged; any other model goes through `editions.apply(model, 'client')`, which does not mutate its input. Both list builders call it, so even a direct `remediationCsv(technicalModel)` comes out count-only.
- Acceptance: a draft set to Technical exports both CSVs. The test collects every `locked.checks[*].items[*].t` name from the technical edition of the same draft (these are the names that come from `detail.checks[*].items`; the technical PDF/HTML prints them), and asserts that none appears in the bytes. It runs over Northwind, `sprawl-stale-printer` and `mfa-ad-no-field`.
- The same check covers an issued technical version.
- The live Contoso shape is reproduced: a fix sentence that lists hostnames ("Deploy the EDR sensor to …") is injected into a technical model. The CSV prints the count-only fix instead.
- Note: with report-content's L9 in place, the old code path no longer leaked on the stock synthetic shapes. The injected-fix case is the one that fails without this fix.
- Appendix C's "+N more not shown" was done by report-content.

**L11: the paper follows the client.**
- New `src/main/report/paper.js` `resolve({ override, profile, msp })`, which resolves in this order:
  1. The per-report override.
  2. The first-listed client country: Letter for US/CA/MX/PH/CL/CO/VE, otherwise A4.
  3. Only when there is no country: the MSP Brand `pageSize`, else Letter for a US/CA region, else A4.
  4. Otherwise `default` A4.
- Labels read like "A4, from client country GB".
- `model.js` (minimal additive change) records `meta.pageSize`, which is never null, and `meta.paper = { source, country, label, auto }`.
- `export.js`: every print uses `model.meta.pageSize`. `pageOf`/`paperOf` use the same resolver. `report:preview` returns `paper`.
- On issue, the resolved size is no longer written into the draft, so a correction still follows the client. `version.json.pageSize` records the printed size.
- Builder (`editor.js`): the cover's Page size field reads "Automatic: A4, from client country GB", with the hint "This report prints on A4, from client country GB." The select now has `aria-describedby`.
- Builder (`preview.js`): the preview status line ends with the same label.
- D8 text updated in `docs/build/contracts.md`. The `report:preview` and `export:csv` rows were updated too.
- Acceptance:
  - The live shapes run with a US-region MSP (the live bug): GB, GB+IE and AU clients give A4 in create, open, preview, preflight, the printed PDF (`@page` A4), `version.json` and the issued model.
  - US-first gives Letter even with Brand A4.
  - The override wins. "Not sure" falls back to Brand, or to the settings region.
  - AC-23 smoke (`LGCR_QA=1`) passes on both sizes. `pdf-smoke-main.js` now prints `model.meta.pageSize` and fails if it differs.
  - The new cover smoke resolves A4 and Letter from the client country, not from an override.

**L12: the cover is always one page.**
- `report.css`:
  - The tighter cover spacing (previously Letter only) now applies on A4 too. A 2-framework A4 cover with a logo, a client logo, a 2-line name and the PII notice also spilled.
  - New `.rpt-cover--compact` rules from 3 frameworks: a 2-column coverage list, a smaller band, logo, h1 and client name, and a tighter notice.
  - Nothing is hidden. The coverage lines and "Not a certification" always print.
- `render-html.js` (outside my package, minimal change): adds `rpt-cover--fw<n>` and `rpt-cover--compact`, and moves the PII notice above the coverage list.
- Acceptance: new `test/cover-fit.smoke.test.js` (QA_PDF-gated like the AC-23 smoke: `LGCR_QA=1`), using Electron and the PyMuPDF pattern.
  - It prints 4, 3 and 2 frameworks × GB (A4) and US (Letter) × the technical and client editions: 12 PDFs, all with the MSP logo plate, a client logo and a 2-line client name. One uses a stripe band.
  - Per PDF it checks:
    - The size is right.
    - The client name really wraps.
    - Page 1 holds the classification strip, "Not a certification" and the PII notice.
    - Page 2 starts "About this report" and carries none of the cover's text.
  - It passes. With the compact CSS switched off it fails on `fw4` (strip and notice on page 2), so it reproduces the live Contoso spill.
- The HTML half (classes, notice order, every coverage line kept) is in the normal suite.

## Tests added
- `test/live-fix-export.test.js` (8 tests): L11 resolver; meta.pageSize never null; live shapes A4 end to end; US/override/Brand fallback; Builder display (jsdom); L8 draft-technical CSV (3 shapes); L8 issued-technical CSV and live fix-text shape; L12 HTML.
- `test/cover-fit.smoke.test.js` + `test/helpers/cover-fit-main.js` + `test/helpers/cover-fit.py` (LGCR_QA=1).
- `test/helpers/pdf-smoke-main.js`: prints `model.meta.pageSize`.

## Suite result
- `node --test "test/**/*.test.js"`: 402 tests, 394 pass, 6 fail, 2 skipped (the two LGCR_QA smokes).
- The 6 failures are the golden files, already failing from engine-truth and report-content. Not regenerated.
- With LGCR_QA=1, both smokes pass: AC-23 and the L12 cover-fit.

## Golden diffs this package causes
- None that I can see. The golden draft sets `pageSize: 'A4'`, so `meta.pageSize` is unchanged. `meta.paper` is not in the golden projection. The golden HTML projection (headings, sections, control elements) does not see the cover classes or the notice order.

## Deferred / unverified
- The live re-run (Dunder, Contoso, Astro on A4) was not run, per the rules.
- The Brand screen (`src/renderer/brand.js`) still labels its page-size default "From your region". It should say it applies only when a client has no country. That is not my file; left for the lead or UI.
- `report:preflight` still computes `pageSize` via `pageOf`. It gives the same answer as the model, but is not read from it.
- Cover headroom at the worst case (4 frameworks, client logo, 2-line name, PII notice, Letter) is about 4 mm. A longer custom title (3 lines) or a 3-line client name could still spill. The smoke covers the PM's stated worst case only.

## Touched outside my package
- `src/main/report/model.js`: requires `paper.js`; records `meta.pageSize` (resolved) and `meta.paper`; reads `opts.paper`.
- `src/main/ipc/report.js`: requires `paper.js`; adds and exports `mspPaperOf(ctx)`; `viewOf` passes `paper` to `MODEL.build`.
- `src/main/report/render-html.js` (cover only): adds the cover classes and moves `${names}` above the coverage caption.
- `docs/build/contracts.md`: D8, the cover line, and the `report:preview` / `export:csv` rows.
- `test/helpers/pdf-smoke-main.js`: prints with `model.meta.pageSize`.
