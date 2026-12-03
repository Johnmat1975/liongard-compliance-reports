# WP9: HTML renderer and report design

Spec: `docs/design/2026-11-30/product-manager.md` row WP9; D9, D13 to D16 and D22; "Report sections"; GR-5, GR-6 and GR-10; AC-15, AC-16, AC-18 and AC-24 (HTML part). Design sources: `ui-designer.md` §3 and `accessibility-reviewer.md` §1, §3 and §7. Print findings come from `wp0.md`. Every export and shape is in `docs/build/contracts.md`, in the WP9 section.

## What I built
| File | What |
|---|---|
| `src/main/report/html.js` | The `html``…``` tagged template. It escapes every interpolated value. The only exceptions are values already marked safe by `html`, `raw()` (used only for constants) or `md()`. `md()` is the D14 Markdown subset. It escapes the text first, then applies formatting, and never produces a link, an image or raw HTML. `dataImage()` accepts only a base64 PNG or JPEG data URI. |
| `src/main/report/glyphs.js` | Status chips: the fixed D16 word, an inline SVG glyph (`aria-hidden`) and a pattern class. A risk-accepted control prints **FAIL** and **RISK ACCEPTED** together (D19). AGING and STALE print as a modifier that adds a clock mark. |
| `src/main/report/brand.js` | The brand slot. Heading ink is darkened in OKLCH, with the hue kept, until it reaches 4.5:1. Text on the band is white or navy, and if neither works the band itself is darkened. The table tint keeps report ink at 7:1 or more. The collision guard keeps a red or green brand on the cover band and rules only. A very light brand becomes a stripe instead of a band. `brandCss()` writes the four `--r-brand*` tokens and nothing else. |
| `src/main/report/report.css` | Print-first and always light, using `rpt-` classes and pt/mm units. It holds the UI §3.1 tokens (adjusted for contrast), the cover, the running header, the chips and bars, tables, MSP blocks, the DRAFT watermark, page breaks, a screen view ("paper on a desk") and a reflow at phone width for the HTML export. |
| `src/main/report/render-html.js` | `renderHtml(model, { brand, fonts })` returns one self-contained document. It renders all 14 sections in model order and skips sections that are switched off. `footerTemplate(model)` builds the printToPDF footer. |
| `scripts/render-sample.js` | Dev script. It builds a model from the synthetic Northwind Demo data with a full MSP layer and a synthetic PNG mark, and writes `docs/build/samples/sample-report.html`. |
| `docs/build/samples/sample-report.html`, `sample-auditor-technical.html` | Synthetic samples. The first is the client edition with the QBR template on A4. The second is the auditor template, technical edition, on US Letter. |

### The report, page by page (A4 sample: 29 pages; Letter auditor/technical: 49)
1. **Cover.** A brand band holds the MSP logo on a white plate (or the MSP name), an eyebrow (the period, or "Evidence as of …"), the h1 title and a "DRAFT · not issued" flag. Below the band come "Prepared for" with the client name (and the client logo if supplied) and a definition list in DOM reading order: frameworks with catalogue version, sector and region, evidence date, prepared by, version (with supersedes), and report ID. Then come the coverage lines ("Liongard evidences 9 of 37 requirements", each with a neutral meter that has no percentage), the boxed **Not a certification**, the names warning (technical edition only), and the classification and provenance at the foot.
2. **About this report.** This section is always second. It holds the statement, the provenance, one block per pack (edition, catalogue version, effective and review-by dates, who certifies, unit, lead, scope, banner, review-due warning) and any frameworks left out with the MSP's reason. It also has a systems-in-scope table, evidence dates and snapshot, areas not read, the recency rule, thresholds and the backup rule, the status legend table, the report identity and the MSP disclaimer.
3. **Executive summary.** An "At a glance" block of locked KPIs, each printed with its denominator, followed by the narrative: either the MSP's block or the labelled starter text.
4. **What changed.** Four buckets, each a table.
5. **Results by framework.** For each framework: "Liongard evidences X of Y", a patterned segmented bar (`aria-hidden`), and a two-column table with a chip per result and the total. There is no percentage.
6. **Key findings.** Each failing or in-part check appears once, with severity, evidence, the controls it affects grouped by framework, and the suggested fix. MSP findings follow, each badged, then "Closed since the last report".
7. **Recommendations.** Fixes are grouped as "fix once, improve many", with the MSP's plan cards (priority, effort, target, owner, and the price when the template shows it).
8. **What we need from you.** Statements needed for each framework, risks to re-confirm, and governance questions.
9. **Control-by-control evidence.** For each framework (h3) and group (h4), a one-line table in QBR, or in Auditor an expanded block per control (h5) showing tested, not covered and the evidence age. Attestation and risk lines and MSP commentary sit inside the row.
10. **Sign-off.** Prepared by, reviewed by and received-by boxes.
11. **Appendices.** A: sources (a per-type summary in the client edition, named in the technical edition), plus the evidence age per check and the attestation register in the Auditor template. B: method, legend with greyscale description, and glossary. C: names, capped at 200 (technical edition only). D: open and excluded items.

Every page after the cover starts with a running header drawn in the page flow (`aria-hidden`), as D9 requires: small MSP logo, then "client · primary framework", then "Version n · DRAFT". The PDF footer comes from `footerTemplate`. The HTML export has its own `<footer>` with the provenance, the full report ID and version, and the classification.

## How it meets the acceptance criteria
- **AC-15:** with every switchable section off, in both templates, the output still has: cover first, basis second, results, controls, Appendices A and B, the Not a certification box, the provenance line (cover, basis and document footer), every pack name and version, the evidence date, the report ID (cover and footer) and the version. Tested in `render.test.js`.
- **AC-16 / GR-6:**
  - A fixture puts a unique marker in every MSP-typed field: title, period, classification, removed-framework reason, narrative, commentary, finding title/description/recommendation/owner, closed finding, recommendation title/text/owner/price, other recommendation, hidden-group reason, attestation who/role/document, risk approver/reason/compensating, governance who/document, sign-off names and the disclaimer. Every marker is found only inside `[data-origin="msp"]`, and every `.rpt-msp` block has a label.
  - A second fixture sets every MSP string (plus client name, MSP name, logo alt and disclaimer) to `<img src=x onerror=alert(1)>`. The output contains no raw payload, every `<img>` is the logo data URI, and the payload prints as text. `footerTemplate` escapes a hostile provenance line and report ID. An SVG data URI logo is dropped.
  - No document has a `script`, `link`, `iframe`, `object`, `embed`, `form` or `on*` attribute, and the export CSP is set.
- **AC-18 / GR-10:**
  - `#FFD100` gives heading ink `#897011` (4.78:1, same hue), navy text on the band (11.3:1) and no collision.
  - `#E30613` collides with Fail red, so headings and table heads fall back to neutral ink and tint while the band stays red.
  - Across 20 synthetic colours, ink is at least 4.5:1, band text at least 4.5:1 and the tint at least 7:1.
  - No chip, segment, bar, glyph or KPI rule in `report.css` reads a brand token.
  - The same model rendered with 20 brand colours is byte-identical apart from the one `:root` brand block (and the stripe class for very light brands).
- **AC-24 (HTML):** checked on 5 documents (QBR and Auditor, client and technical, plus empty-env):
  - `html[lang]` and a `<title>`; exactly one `h1`; no skipped heading level;
  - every table has a `caption` and every `th` a `scope`; every `img` has `alt` (the cover logo carries the MSP's alt text, the running-header copy is `alt=""`);
  - every status cell contains its D16 word, and every SVG is `aria-hidden`;
  - axe-core in jsdom reports **0 violations** (contrast is off there because jsdom has no layout; it is computed from the tokens instead).
- **GR-5:** the client edition has no `%` in the cover, summary, results, findings or recommendations outside MSP text. Every KPI reads "n" or "n of m", and bars and meters are sized by flex counts, not percentages. Pack scope text in the basis may quote "0%", which is CIS's own wording.
- **Greyscale chips:** each of the 8 kinds has a unique fill and border signature:
  - PASS: tint with a solid outline;
  - IN PART: hatch;
  - FAIL: the only solid dark fill;
  - RISK ACCEPTED: heavy outline;
  - ATTESTED: dotted outline;
  - AWAITING ATTESTATION: dashed;
  - NOT ASSESSED: flat grey;
  - NO EVIDENCE: dots.
  
  Each also has its own glyph and word. Every chip word is at least 4.5:1 on its own fill, including on the hatch and dots. Borders and fills are at least 3:1 on white.
- **D15, D22, D7:** basis is second, provenance is locked, and the DRAFT watermark (fixed position, so it repeats on every printed page, `aria-hidden`) plus a DRAFT cover flag appear in the text flow until the model is issued.
- **AC-07, AC-14 and AC-21 at render level:** empty-env and all-errored never print PASS or IN PART in a control row, and the coverage lines read "evidenced 0 of Y". Every control key appears on exactly one `[data-ctl]` element even with groups hidden, matching `model.placements()`. The client-edition HTML contains none of the snapshot's item or source names.

### Print QA (manual, not a test)
I printed both samples through Electron 44.4.5 using the WP0 option set: hidden, script-free window, temp file, tagged PDF and outline. I then read them back with PyMuPDF:
- "Page N of M" and DRAFT appear on every page, and no page contains "undefined", "NaN", "[object Object]" or "null".
- The Info title is set, and the outline has 80 entries (A4) and 194 (Letter).

That QA found the cover spilling onto a second page, so I tightened the cover spacing, with Letter-specific rules. Both samples now keep the cover on page 1. The print script lived in my scratchpad only. Electron has to run outside the Claude Code sandbox (WP0).

## Tests and suite
New tests:
- `test/render.test.js` (18): `html` and `md` escaping, dates, chips, every scenario × template × edition, AC-14, AC-15, AC-22 (HTML), GR-6/AC-16 ×2, GR-5, AC-07, risk and attest chips, editions, Letter and en-US, fonts, refusal, determinism.
- `test/brand.test.js` (8): AC-18, 20 colours, input handling, no brand on status, token contrast, greyscale signatures, reading-order CSS lint.
- `test/a11y.test.js` (4): AC-24 structure, tables/images/status words, landmarks, axe-core.

Full suite `npm test`: **238 tests, 238 pass, 0 fail**. Dev dependencies `jsdom` and `axe-core` were already in `package.json` (pre-approved); `npm install` changed nothing.

## Design decisions worth a look
- **Amber is not in the collision guard.** UI §3.3 lists red, amber and green. AC-18, however, requires `#FFD100` (an amber hue) to keep a derived heading ink. IN PART always prints a hatch, a glyph and its word, so I guard only Fail red and Pass green, with a 25° window: that catches orange (`#FF6600`) and lime (`#8DC63F` is 25° from the pass green).
- **Control IDs are set in Lato bold, not IBM Plex Mono.** In Plex Mono, "32(1)(b)" and "A4.R1" printed with gaps and looked broken. Counts in table number columns stay in Plex Mono.
- The **contents list is screen-only**, so in print the basis stays the second thing after the cover (D15). The PDF gets bookmarks from h1 to h3 instead.
- The **cover** is a fixed-height flex column: 234 mm on A4, 216 mm on Letter. A cover carrying four frameworks with long names on Letter may push the classification footer onto page 2. The content isn't lost, but WP10's AC-23 smoke should include a four-framework Letter case.
- **Brand colour** sits in the report's `:root`, so the preview, the HTML and the PDF can't disagree. `brandSlot()` is the same function WP13's Brand screen should call for its live ratios and messages.
- **Watermark:** the word DRAFT at 7.5% ink opacity. It is untagged decoration; the text-flow DRAFT is on the cover and in the running header.

## Left or deferred
- **WP10:** call `renderHtml(model, { brand })` for `report:preview`, `export:html` and the PDF source, and pass `footerTemplate(model)` to printToPDF. Store the bytes. The PDF tag, outline and page smoke (AC-23 / AC-24 PDF part) is WP10's.
- **WP13:** supply `brand = { name, color, logo: { src, alt, decorative }, clientLogo: { src }, disclaimer }` from `branding.json`, and use `brandSlot()` for live ratios. The model has no client-logo field yet; WP13 can pass it in through `brand.clientLogo`.
- The `report/templates/*.json` presets named in the WP9 row were already built by WP8. I didn't change them.
- Per-block `lang` on MSP text (accessibility §1.1) and a greyscale preview toggle are v0.2.

## Touched outside my WP
- `scripts/render-sample.js` (new, dev only; named in the brief).
- `docs/build/samples/` (new; synthetic sample output).
- `docs/build/contracts.md`: appended the WP9 section.
