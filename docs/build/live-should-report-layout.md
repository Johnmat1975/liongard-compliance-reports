# Live should-fix: report-layout package (1 Dec 2026)

Items: L18, L21 from `docs/reviews/2026-12-01-live/product-manager.md`. Sources: ui-designer F2, F3, F6, F7 and security-engineer S2. This package ran after report-content-2, whose L19/L20 output it renders.

Ground rules kept:
- Synthetic data only. `.qa/live/*/out` PDFs were page-mapped read-only (PyMuPDF), never re-run.
- No API or MCP data call. Nothing committed. `src/main/engine/` was not touched.

## Done, and how each acceptance check is met

**L18: pagination with real volume** (`render-html.js`, `report.css`)
- (a) `.rpt-docfoot` is hidden in print. printToPDF already prints the same provenance, ID and version in the page footer. This was the live Astro technical p28 orphan. The footer still shows in the HTML export on screen.
- (b) The starter-summary closing sentence ("This is evidence of technical controls Liongard can see…") now prints inside the locked At a glance panel (`.rpt-closing`).
  - A template narrative that ends with it prints without it. The model text is unchanged, and MSP narrative text is never altered.
  - Also: the last paragraph of a template block keeps with the one before (`break-before:avoid`), and report paragraphs get `orphans/widows:3`.
  - Why the extra rule: the first smoke run found the starter's last paragraph alone on fw4 Letter p8 (115 chars), the same failure as live Contoso p9.
- (c) Each control group is wrapped as `.rpt-ctlgroup` (heading + caption + table).
  - 6 rows or fewer: `--keep` (`break-inside:avoid`).
  - Longer groups: the first body row has `break-before:avoid`.
  - Expanded (auditor) rows keep the heading with the first control block.
  - The smoke also checks that no page ends on a control-table header (live Dunder p20).
- (d) Appendix A prints the schedule word only. The "Not on a schedule, last good data N days ago" reason is dropped, because Last good and Age carry the date. Both source tables have `<colgroup>` widths and `table-layout:fixed`: named 30/18/16/14/12/10, as the UI report gives them.
- (e) The results-by-framework table is full width (`width:100%`), lined up with the bar.
- (f) report-content-2's L20 summary is styled. Top risks are an ordered list whose items never split.
  - The KPI tiles are tighter (20pt numbers, smaller padding), and an odd last tile spans both columns.
  - The At a glance panel may continue between tile rows (a tile never splits, and its label stays with the first row). Before this, the top risks pushed the whole panel to the next page and left half the summary page empty (heavy A4).
  - L19 labels need no layout change: units print in the labels report-content-2 wrote.
- (g) The cover is unchanged and still one page: the cover-fit smoke passes.
- **Acceptance: page map.** New `test/page-map.smoke.test.js` (LGCR_QA=1).
  - It prints 12 PDFs: 3 synthetic shapes × A4/Letter (from the client's country, L11) × client/technical, with an MSP logo. The shapes are fw4 (Northwind, CE/GDPR/CIS/PCI), sparse (Astro-like: E8 only, 80/70/20 inspectors) and heavy (Contoso-like: CE/CIS/NIS2/DORA with 10- and 21-row groups, 47 named launchpoints, MFA/OS failing).
  - PyMuPDF checks each page. Body text is the text above the footer band, without the watermark.
    - No page has under 200 characters of body text.
    - Page 2 starts "About this report".
    - No page ends on a control-table header.
    - Appendix A has no schedule reason.
  - Result: all 12 pass. The smallest page is 306–320 characters (the sign-off page). Page counts:

    | Shape | Client A4 / Letter | Technical A4 / Letter |
    |---|---|---|
    | fw4 | 35 / 36 | 44 / 45 |
    | sparse | 15 / 15 | 22 / 23 |
    | heavy | 33 / 33 | 42 / 42 |

**L21: the technical PDF says so on every page**
- For `edition === 'technical'`, " (technical edition: names people)" is added to:
  - the `<title>`, which is the PDF Info title;
  - `footerTemplate`, on every printed page. It is a bold no-wrap span, so it wraps whole under the provenance line on A4/Letter and never splits mid-phrase;
  - the HTML export's document footer.
- The client edition is unchanged.
- Acceptance:
  - The unit test checks the title, footer template and doc footer in both editions, and draft vs issued.
  - The page-map smoke reads the PDF metadata title and the footer text of every page of every technical PDF. The mark is present and "Page N of M" still prints. The client PDFs carry the mark nowhere.

## Tests
- New `test/live-should-report-layout.test.js` (7 tests): L18 a–f and L21.
- New `test/page-map.smoke.test.js`, with `test/helpers/page-map-main.js`, `test/helpers/page-map.py` and `test/helpers/layout-shapes.js` (synthetic shape builders).
- With LGCR_QA=1, these pass: `page-map.smoke`, `cover-fit.smoke` (L12) and `pdf.smoke` (AC-23).

## Suite result
`node --test "test/**/*.test.js"`: 442 tests, 430 pass, 9 fail, 3 skipped (the LGCR_QA smokes). None of the failures is in a file this package owns.
- 6 golden failures. These are pre-existing, from other packages, and were not regenerated.
- `core-vendored` dry run: the Ops Portal port is running.
- `S10 Settings`: date-dependent ("tested 1 day ago" vs "2 days ago").
- `ipc.test.js` "contracts.md documents every channel": `exclusions:get missing from contracts.md`. This is another package's new channel (Q3 exclusions) mid-change, and is not mine.

## Golden diffs this package causes
None. The golden projection reads headings, section ids and `data-ctl` elements. Wrapper divs, CSS, the closing sentence's position, the colgroup and the title or footer mark change none of them, and the model is untouched.

## Deferred / unverified
- No live re-run, per the rules, so the Dunder, Contoso and Astro PDFs were not regenerated. The synthetic shapes stand in for them.
- Results by framework still sets `break-inside:avoid` per framework, so on A4 one framework per page can leave the lower part of a page blank (heavy p8). It passes the 200-character rule. A side-by-side bar and table (UI F7 alternative) was not done; the PM parked it.
- Still not done from the UI report: the running header on continuation pages (F8, "Later") and the client-edition collapse of unassessed rows (F9, "Later").
- The cover headroom note from L12 still stands. The worst-case cover was re-printed (cover-fit smoke) but was not changed.
- The footer mark makes the technical footer two lines on A4 and Letter. It fits inside the 0.7in bottom margin (checked on rasters), but has not been checked with a longer provenance line, such as a multi-year collection range.

## Touched outside my package
- `docs/build/contracts.md`: new section "Live should-fix — report-layout".
- No other file outside `render-html.js`, `report.css` and the new tests and helpers.
