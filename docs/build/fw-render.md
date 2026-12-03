# fw-render: framework-native report layout, render side

Date: 1 Dec 2026. Spec: `docs/research/2026-12-01-sample-reports/SPEC.md` (sections 3 and 4). Owner decisions Q1–Q4 and Q6–Q8 accepted. Q5 (CIS licence) is open, so the CIS pack renders through the generic `table` view plus its S2 independence disclaimer only. The model and pack data come from `fw-model-lint.md` and `fw-pack-data.md` (the brief called them `fw-model.md` and `fw-data.md`). Contract: `contracts.md`, "Framework-native — render".

## What was built
All of it is in `src/main/report/render-html.js` and `report.css`, plus one flag in each of `templates/{qbr,auditor}.json`. The renderer reads `locked.frameworks[].report` and its `view`. It never names a pack id; a test greps the source for every id. A pack with no `report` block prints its pack box, results and control tables byte for byte as before. That was checked against the HEAD renderer with every block stripped, for 3 sets × 2 templates; the only differences are the report-wide S2d, S15 and S17 additions.

| Item | What prints |
|---|---|
| S2b/c | Each pack box opens with `notOfficial` in bold. The `assessor` label reads **"Formal assessment by"** (a pack with no block keeps "Who certifies"). Then the `disclaimers` list, and `refLabel` as "References.". The cover prints `notOfficial` in small italic under each coverage line. A cover carrying these lines gets `rpt-cover--native`, which sets it slightly tighter so 4 frameworks still fit on one page. |
| S2d, S15 | `basis.points` follow the assessor sentences. `basis.sampling` sits under Evidence dates. |
| S4 | `xref` and `badge` sit on a second line in the ID cell (`.rpt-xref`, 6.8pt mono). Groups that have references widen the ID column to 24 mm, which keeps the table at 4 columns. `displayId` (ISO `A.5.1`) is used everywhere an ID prints. `refLabel` and the view note print once, in the framework's first table caption. They used to sit in a paragraph after the h3, but the PDF smoke showed that paragraph stranded at a page foot. |
| S5 | The control-table, results and Appendix D headers read **"Liongard result"** for frameworks with a block (Q1). The basis and Appendix B legends gain one small "nearest term" table per vocabulary: caption `<name>: <vocab.label>`, then the footnote and the notes. ATTESTED and RISK ACCEPTED are footnoted, not renamed (Q3). "Suggested …" under the chip appears only when `vocab.owner` is `client` (G6). |
| S6 | `superGroups` print as `h4.rpt-supergroup`, and their groups become `h5` (expanded control headings become `h6`), so no heading level is skipped. |
| S8 | Results has a "Summary by requirement" grid, captioned "Our statuses, not PCI DSS findings". It has one column per status word that occurs, a "–" for zero, and goal rows. A principal row with sub-rows prints "see sub-requirements" and no chip (Q4). |
| S9 | Results has a strategy table: Strategy · Target · Liongard result · Evidence type · Indicative line. One capped overall line follows (Q2: the three model forms only). Every strategy prints as a block in every template, with ASD's four prompts as `dt`s: Requirement met? (chip plus indicative line) · How Liongard tested · What was found · Why this result (`why`, or the legend meaning, plus `gap`). |
| S10 | The ISO section heading is "<name>: Annex A control status (input to your Statement of Applicability)". Columns: Ref · Control · Liongard result (with Suggested implementation status) · Evidence. Each theme gets the line "N of M controls with technical evidence". |
| S11 | The CSF heading is "<name>: CSF 2.0 Current Profile (technical evidence)". Columns: Identifier · Outcome · Liongard result (with "Rating: N of M checks passing" and Suggested status) · Practices (Liongard evidence and attestations). The first caption carries "The CSF outcomes are not a checklist." |
| Q7 | In the auditor template only (`clientColumns: true`), each soa/profile block gets a dashed "For the client to complete" box with blank Applicable, Justification, Owner, Last reviewed, or Priority, Goals. The QBR client PDF never shows it. |
| S12 | `autoFailText` prints under the chip as `.rpt-autofail`. A key finding behind a flagged row gets "Flagged: <ids>: <marker>". |
| S14 | Rows with `prep` print "Before the Certification Body's test" and the list. The chip stays the model's word (NOT ASSESSED). |
| S15 | Appendix A, in both editions, opens with "Evidence index": EV-nn, inspector type, data as of, systems. Each control row prints "Evidence: <type> · EV-nn, …"; expanded rows get a `dt` "Evidence". |
| S17 | New `RENDER.working`: one item per PASS check (chip, population, "Supports"), the `line` as intro, and the `empty` state. |
| S19 | Recommendations show Retest by, Delivery and Resources. Advisory groups print after the others under `h3.rpt-advisory` (`advisoryLabel`), with numbering running on. |

Pagination (from the PDF smoke): `.rpt-tail` keeps "About this document" and an empty attestation register with what comes before them. The empty register now prints before "Evidence upkeep". A control table's last row is kept with the row above it. The last item in Recommendations or "Where the evidence shows controls working" is kept with the item above it.

## Acceptance
- **Cover stays one page:** `LGCR_QA=1 node --test test/cover-fit.smoke.test.js` passes. The new smoke also checks page 1 of 20 PDFs for every framework's `notOfficial` line.
- **No page under 200 characters, A4 and Letter:** `test/page-map.smoke.test.js` passes (12 PDFs). The new `test/fw-render.smoke.test.js` passes: 20 PDFs covering every view and all 13 packs' blocks, on A4 and Letter, QBR client and auditor technical. It also checks for stranded headers (old and new column names), "Who certifies" and the E8 "achieved". `pdf.smoke` passes too.
- **Guard-rail byte scans** (`test/fw-render.test.js`, every pack × both templates × both editions): no "Who certifies"; no In Place, Not in Place, Effective, Ineffective, Compliant or Non-compliant in any CE, CE+, PCI or E8 row; no official form name in the title, any heading, caption or label (the SoA appears only as "input to your …"); no compliant, certified, ready or achieved in the title, h1 or h2; no images or check glyphs; no assessor-only fields.

## Tests
- New: `test/fw-render.test.js` (24 tests): S1/G8 (no block = old output; no pack id in the source), S2 (×2), S4 (×2), S5 (×3), S6, S8, S9 (×2), S10 (×2, with Q7), S11, S12, S14, S15, S17, S19, G1–G7 scans, G7 honesty, and escaping of every new string. New smoke: `test/fw-render.smoke.test.js` with `test/helpers/fw-render-main.js` and `test/helpers/fw-render.py`.
- Full suite: `node --test "test/**/*.test.js"`: 537 tests, 526 pass, 7 fail, 4 skipped. The fails are the same seven as before this package: the engine-vendoring dry run (ignore) and the 6 golden scenarios.

## Golden diffs I cause (not regenerated)
`test/golden/<scenario>/model.json`, all six scenarios. In `html.sections`, "working" appears between recommendations and needs; the renderer now prints the section model-lint added. `html.headings` changes too: the working h2 and its h3s, the PCI grid h4, and PCI super-groups (h4) with groups moved to h5. `ctl` (one element per control), facts and words are unchanged. The `ins.json` diffs are pack-data's C23. The goldens were backed up, regenerated to measure the diff, then restored byte for byte (`diff -rq` clean). Lead: `UPDATE_GOLDEN=1 node --test test/golden/golden.test.js`.

## Decisions to review
- **"achieved":** the CSF pack's own client vocabulary includes "Achieved, on what Liongard tested" and "Not achieved", and these print as "Suggested status" (G6 allows client terms). The scans therefore ban "achieved" everywhere only when CSF is not in the report, and ban the E8 sense (ML/Maturity Level … achieved) always. If the owner wants "achieved" gone entirely, pack-data should reword the CSF map.
- **"Tier":** the CSF disclaimer says "any Tier", so the scan bans `Tier \d`, not the word.
- **Nearest-term column:** printed as one small table per framework under the legend, not as extra legend columns (4 vocabularies would not fit A4). Same content and header (`vocab.label`).
- **View note and refLabel:** printed in the first table caption. In block layouts (auditor expanded, E8) they print only in the pack box ("References.") and the disclaimers, which already say the CSF outcomes are not a checklist.
- **Per-row evidence line:** printed only for frameworks with a block. The evidence index, basis points, sampling sentence and working section are report-wide.
- **Empty group heading:** E8 prints no empty group heading. Other packs with no groups keep the old empty `h4`, which `test/live-should-report-layout.test.js` matches.

## Left or deferred
- S13, S16, S18, S20 and S21–S25 are out of scope. The builder has no inputs for `retestOn`, `resources` or `delivery`; that is renderer-screen work.
- The xref wraps to 3–4 lines in the 24 mm ID cell for long DORA/CE refs. The row height is set by the Detail column in practice, and the page-map smoke is clean.

## Touched outside my package
- None in `src/`. The template JSON flags (`clientColumns`) are in owned files. No engine, model, pack, CSV, lint, userData or Ops Portal file was touched. No API or MCP calls, no git commit.
- `docs/build/contracts.md`: new section "Framework-native — render".
