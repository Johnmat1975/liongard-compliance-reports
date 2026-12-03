# Must-fix — qa (2 Dec 2026)

QA pass over the must-fix packages (engine-truth, report-content, one-report-per-framework, language-picker,
translate-new-keys) after John's "Yes, start must-fixes". Reviews: `docs/reviews/2026-12-02-report-review/ui-designer.md`,
`cybersecurity-specialist.md`. Synthetic Northwind data only; no Liongard API or MCP call, no userData, no commit, goldens
not regenerated.

## 1. Test suite
`node --test "test/**/*.test.js"`: **730 tests, 717 pass, 6 fail, 7 skipped** (LGCR_QA-only smokes), about 26 s.
The 6 failures are the goldens. Each is expected. I rebuilt them into a scratch copy (`UPDATE_GOLDEN=1` on a copy outside
`test/`) and diffed them structurally against the committed files:

| Golden | Why it moved (all intended) |
|---|---|
| `northwind`, `mfa-46-of-47`, `backup-2019` × 13 packs | M4 estate cap: the malware check PASS becomes IN PART (`partial`); device rows add the reason "28 of 39 endpoints seen are not managed and were not checked"; `inpart` becomes `partial`, but the printed word (IN PART) is the same. M1/M2/M3: DORA Art 8(4), Art 8(7) and PCI 12.3.4 change from FAIL to AWAITING ATTESTATION (the `os`/`assets` checks are supporting only). M8: DORA Art 15 is removed, so DORA has 20 rows. |
| `empty-env`, `all-errored`, `stale-91d` (dora, pci) | Same M1-M3/M8 rows: NO EVIDENCE (· STALE) becomes AWAITING ATTESTATION; Art 15 is removed. |
| `*/model.json` (4-framework model) | Coverage wording: "Liongard evidences N of M" becomes "Liongard tests part of N of M …; it fully tests none" (or "has current evidence for none … yet"). New facts `fw.<id>.mon.*`, `out.*`, `method`, `outside`, `statement`, `otherSource`, `fullTested`. HTML section order is now cover, summary, basis, …, needs, **outside**, controls, and the heading levels follow. `checks.pass` goes from 2 to 1 and `checks.part` from 3 to 4 (malware cap). PCI tested part moves from 15 to 14 (12.3.4). |

Checked direction: across every roll-up diff, no status moves upward. The only transitions are pass→partial (33 checks),
inpart→partial (29), fail/na→awaiting (18, all DORA 8(4)/8(7) and PCI 12.3.4), and removed rows/checks. The number of
control elements in the HTML and the unique controls (AC-14) are unchanged. My own edits change no golden: the scratch
goldens came out byte-identical before and after them.

LGCR_QA=1 smokes (`node --test test/*.smoke.test.js`): **6 of 7 pass** (cover-fit, fw-render, page-map, pdf, i18n,
one-report-per-framework). `i18n-qa.smoke` fails only on "English left", which predates this package and has two causes:
- (a) Real English. The CE+ nearest-term parenthesis "(CE+ tests are the assessor's)" comes from pack vocab text that the
  model appends to the translated "Not evidenced here". It shows in fr, de, es, it, pt, ja and ar.
- (b) A false positive in the detector. On the ISO cover line, the loanword "IT" ("IT-Dienstleister", "ITプロバイダー") and
  the official form "Statement of Applicability" fall in one element, which makes two English "hits". The form list in
  `i18n-qa.smoke.test.js` lacks "Statement of Applicability".

## 2. Render matrix (`.qa/mf/`)
`.qa/mf/render.js` (Electron, the real `report/pdf.js` print path) renders 78 PDFs into `.qa/mf/out/`, each with its
.html and .model.json:
- **Main set:** CE + PCI + GDPR32 on Northwind × {combined, perFramework} × {client, technical} × {A4, Letter} ×
  {en-GB, fr, ja, ar}.
- **Readiness gate:** empty-env, CIS IG1 + ISO, both layouts, in 4 languages.
- **4-framework combined cover:** CIS, HIPAA, CSF and ISO, en-US, A4 and Letter.

Supporting scripts:
- `.qa/mf/pdf-pages-safe.py`: extracts the text page by page in forked children. **PyMuPDF 1.26.5 segfaults** on some
  Arabic pages; the first run hit this on `main-ar-A4-combined` p4. `test/helpers/pdf-pages.py` crashes on those files.
- `.qa/mf/scan.js`: the live-scan rules plus the must-fix checks.
- `.qa/mf/sheet.py`: builds contact sheets.

I rasterised the pages with PyMuPDF and read them at 25-80 dpi: cover, p2 summary, outside-view section, control tables
(monitored and not-monitored rows), readiness report, Appendix A/B, and the ja/ar/fr sheets.

**Final scan: 78 reports, 39 hits, none a report defect:**

| Hits | What | Owner / why |
|---|---|---|
| 34 | "Liongard evidences" in the PCI scope card (Appendix A): `packs/pci/pack.json` note "Requirements 1–12, with the sub-requirements Liongard evidences" | Packs. This is the review's overclaim word ("tests part of"). report-content request 2 is still open. |
| 4 | G1 on ja A4 per-framework PDFs | Tool artefact. The ja DRAFT watermark "ドラフト" is extracted mid-sentence inside the basis statement, so the disclaimer strip fails. `pdf-pages.py` only drops the English "DRAFT". The HTML scan passes. |
| 1 | G1 on fr Letter combined technical PDF | Tool artefact. "Self-\nAssessment" is hyphenated at a line end, so the PDF text no longer equals the disclaimer. The HTML scan passes. |

Checks that pass on every report (Arabic is checked on the HTML with isolates removed, plus footer page digits, because
PyMuPDF returns RTL text in visual order):
- The cover fits one page.
- The summary starts p2: the p2 heading for LTR, section order for ar, and visual checks of en, fr, ja and ar.
- The legend heading is printed once (Appendix B).
- No status chip says NOT ASSESSED in any language.
- No "Outside this report".
- Per-framework running headers: control-section blocks and per-framework files name only their own framework.
- No page under 200 characters. The two lightest pages are readiness tails of 268/285 characters before the next
  framework's forced break.
- No English left in fr/ja/ar client HTML outside official form names and framework (pack) text.
- Live-scan L23 + G1-G7 pass apart from the hits above.

Page counts after my fixes (en-GB A4):
- **Combined:** client 44 (was 45), technical 65 (was 70).
- **Per framework:** CE 24, PCI 23, GDPR32 16 (client); CE 38, PCI 38, GDPR32 25 (technical).
- **Readiness:** CIS 20, combined CIS+ISO 39.

## 3. Fixed here (my files)
`src/main/report/report.css`, in the "Must-fix QA (mf-qa)" block at the end:
1. **p2 half empty:** `.rpt-locked{break-inside:avoid}` was declared later than `.rpt-locked--glance{break-inside:auto}`, so
   At a glance jumped whole to p3. Fix: `.rpt-locked.rpt-locked--glance{break-inside:auto}`.
2. **Clipped status chip:** in the outside-view table, "AWAITING ATTESTATIO…" was cut off at the column edge. Chips now
   wrap in `.rpt-outtab` / `.rpt-readytab`, and the Status column widens from 19% to 22% (render-html colgroup
   24/25/13/16/22). **Side effect found:** that overflow made Chromium shrink *every* page by about 3%. The old cover only
   fitted thanks to the shrink (it now prints at 100%).
3. **Running header mid-page:** sections now flow, so their in-flow header printed mid-page (above Key findings, About
   this report, the outside view and Sign-off). In print, it now shows only on sections and framework blocks that start a
   page.
4. **Near-empty page before each framework of the outside view** (combined p20): those blocks now flow on under their own
   framework heading. The control-section blocks still break, with their own header.
5. **First control group of a framework:** a short group kept whole left the framework heading alone on a page (GDPR
   p36, about 75% blank). The first group after the framework intro may now split. Later groups still move whole (L18 is
   unchanged).
6. **Technical appendix items** (source table + item list) were kept whole and jumped pages, leaving 3-row tails (ja
   Letter p66). They may now split, with the heading kept with what follows; there is no bottom padding, so no blank
   trailing page.
7. **Sign-off alone on a page** before Appendix A's forced break: the first appendix follows the sign-off on the same page.
8. **Cover fit at 100% scale:** covers that carry a notice box (technical edition personal-data notice or low coverage)
   get about 5-8 mm of air back (band, meta gaps, not-a-certification box, foot). For 3-4 frameworks with a notice:
   h1 17pt, not-a-certification text 8.5pt. Worst cases now leave 7-9 pt of headroom: Letter fw2/fw4-US-technical,
   csf-hipaa-ins-ceplus Letter, de/it fw4 technical. cover-fit, fw-render and i18n-qa covers pass.

`src/main/report/render-html.js`:
- The outside-table colgroup (item 2).
- `LTR_RUN`: in an RTL report, an English sentence on its own keeps its closing quote and full stop inside its isolate.
  Before, `…tested⁩".` split the pack gap text, and the ar outside table read as stray English.

`src/main/report/i18n/en.json`: two English rewordings (the old "not assessed" wording):
- `render.results.intro`: "…awaiting, not-tested-by-Liongard and no-evidence controls…"
- `model.basis`: "…awaiting attestation or not tested by Liongard, and never count as a pass."

## 4. i18n keys
- **No new keys.**
- **Two English values changed, needing re-translation in fr de es nl it pt ja ar:** `render.results.intro`, `model.basis`.
  The locale values still say "not assessed" (ja 未評価, ar غير مُقيَّم, fr non évalué) in prose. It is not a chip.
- **Key parity passes.**
- **Tried and reverted:** making `render.summary.kpiNone` plural ("1 checks (tests) with no evidence"), because
  `live-should-report-content-2.test.js` L19 asserts the exact plural string.

## 5. Bigger items (not fixed; requests)
1. **Readiness report is still long.** A no-evidence CIS report is 20 pp and CIS+ISO combined is 39 pp. The outside-view
   table (full why/type/evidence per control) and the readiness compact list print the same 41-78 controls twice. The
   review asked to suppress the framework tables. Owner: render (`outsideSection` / readiness branch).
2. **Not-monitored rows in the control tables:** each takes about 4 lines, with "Why, who closes it… see Controls outside
   Liongard's view" repeated on every row. The UI review's compact one-line list (issue 5, about 40% fewer control pages)
   is not done. The subtotal line says "10 requirements printed below" while the 27 others are printed below too.
3. **Readiness wording (model.js):** with nothing connected, the starter says "0 of 0 technical checks Liongard could
   read pass. No check fails." and the plan says "Contoso IT will keep the evidence current…". Both should point to
   connecting sources.
4. **`render.summary.kpiNone` plural** ("1 checks (tests) with no evidence"): let L19 accept the singular, then make the
   key plural.
5. **CE+ vocab parenthesis** "(CE+ tests are the assessor's)": route it through an i18n key (model `nearestTerm`). This
   is the i18n-qa smoke English-left cause (a).
6. **QA helpers (test/):**
   - `pdf-pages.py`: drop the localized DRAFT word, and survive the PyMuPDF segfault (see `.qa/mf/pdf-pages-safe.py`).
   - `live-scan.js`: strip U+2066-2069 before G5/strip matching; treat RTL PDFs by digits.
   - i18n-qa smoke: add "Statement of Applicability" to `FORM`; count an uppercase "IT" as data.
7. **PCI pack note "Liongard evidences" → "tests part of"** (packs; report-content request 2).
8. **L18 KEEP_ROWS:** rows are taller now (out rows, estate lines). A later short group can still move whole and leave
   about half a page (fr PCI p20). Consider weighting by row type.
9. `src.rollup.assessor` "Not assessed: performed by the Certification Body" still prints as the CE+ row reason. It
   needs golden and `packs-new.test` updates (engine-truth).

## Touched outside my package
None. Files changed: `src/main/report/report.css`, `src/main/report/render-html.js`, `src/main/report/i18n/en.json`. The
other 8 locale files were edited and then restored byte-for-byte to their single-line `kpiNone` value. New QA files:
`.qa/mf/*`. Notes and contract: this file, `contracts.md`.
