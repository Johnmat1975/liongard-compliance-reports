# fw-qa: guard-rail scan for the live harness (qa package)

Date: 1 Dec 2026. Spec: `docs/research/2026-12-01-sample-reports/SPEC.md` section 4 (G1-G7). Owner decisions Q1-Q4 and Q6-Q8 accepted; Q5 open (CIS pack unchanged, plus its S2 disclaimer). Contract: `contracts.md`, "Framework-native — qa".

## What was built
- `test/helpers/live-scan.js`: a G1-G7 rule set inside `scanBundle`, so the live harness (`.qa/live/run.js` → `scan.py` → `node test/helpers/live-scan.js <dirs>`) exits 1 on any of them. It runs on the model, every PDF (page bodies joined, so a disclaimer split by a page break is still whole), every HTML export and every CSV. Each problem string names its rule (`G1`…`G7`). The CLI's last line now reads "L23 + G1-G7 live scan".
  - **G1** official form names (ROC/AOC/SAQ, Report on Compliance, Attestation of Compliance, SAQ, CCW, Readiness Action Plan, Essential Eight Assessment Report, certification/surveillance/stage audit reports, SRA Risk/Detailed Report, register of information, Article 27 report, DPIA/PIIA, Supplemental Application, Statement of Applicability except "input to your …") in an HTML title, heading, caption, `th` or label, in the PDF title metadata or file name, or anywhere outside the legend and disclaimers.
  - **G2** "Who certifies" anywhere; a check-mark glyph.
  - **G3** "achieved", "compliant" or "certified" outside the legend and disclaimers, also per control row. A negated form ("Not achieved", "not certified", "Partially achieved") is not a claim and passes.
  - **G4** assessor-only fields (certificate number, Lead Assessor, QSA/ISA signature, recommendation for certification, date of assessment visit).
  - **G5** a framework or pack box with no `notOfficial`, or a whole HTML/PDF that does not print each framework's line at least twice (cover and pack box).
  - **G6** assessor vocabulary (In Place, Not in Place, Not Tested, Effective, Ineffective, Alternate control, No visibility, Compliant, Non-compliant, ISO major/minor nonconformity, ICO assurance ratings; title case, case-sensitive) in a control row cell (MSP text removed), anywhere outside the legend, or as a per-row "Suggested" term on an assessor vocabulary.
  - **G7** a non-PASS control (NO EVIDENCE, ATTESTED, IN PART, …) whose "Suggested" term is the client vocabulary's passing term.
- `.qa/live/scan.py`: header now documents the G1-G7 rules (it already hands every run folder to `live-scan.js`). Not run against live folders.

## How the rules know the legend and disclaimers
They take out every disclaimer-type string the model carries (basis statement, assessor sentences, points, sampling, legend meanings, pack box text, `notOfficial`, `disclaimers`, `refLabel`, vocab notes and footnotes, the cover's "Not a certification") and each nearest-term table, from its caption to its footnote. Everything left is scanned. HTML rows are found by `data-ctl` with a small tag balancer (no jsdom, so the CLI stays dependency-free).

## Sweep (acceptance)
All 12 synthetic scenarios and 9 live shapes × 13 packs (4 sets) × client/technical × QBR/auditor, HTML + remediation CSV + gap CSV: **no G1-G7 problem**. The 20 framework-native smoke PDFs (A4/Letter, every view) were also read back with `pdf-pages.py` and scanned: no G1-G7 problem.

## Product failures found (not fixed; owning package)
1. **CSF Rating beside NO EVIDENCE** (owner: model-lint `checkRating`, shown by render, S11). A CSF NO EVIDENCE row prints "Rating: 0 of 1 checks passing", which the existing L23 rule reads as NO EVIDENCE next to an N of M count. Every scenario with CSF, both editions, HTML and PDF (smoke PDFs p26/p27/p34/p37). The live harness will fail on any CSF report. Fix: no rating on NO EVIDENCE rows, or a wording the L23 rule accepts; marked `todo` in `test/fw-qa-guardrails.test.js`.
2. **CSF "Achieved, on what Liongard tested"** (owner: pack-data, `csf/pack.json` `report.vocab.map.pass`; flagged as a decision in `fw-render.md`). No synthetic CSF row passes, so the sweep is clean, but a live CSF PASS row would print "Suggested status: Achieved, …" and G3 hard-fails. Tested with a forced PASS row. Owner decides: reword the map, or the lead relaxes G3 for client-owned "Suggested" lines.

## Tests
- New `test/fw-qa-guardrails.test.js` (14): 13-pack coverage; the full sweep (G1-G7 clean); whole-scan clean without CSF; a `todo` for the whole scan with CSF (failure 1); one canary per rule G1-G7 (each fires, and the legend, disclaimers, the SoA "input to your" heading, negated forms and lower-case prose pass); the forced CSF PASS row (failure 2); the CLI exits 1 on a G2 problem and 0 clean; `scan.py` delegates to `live-scan.js`.
- `node --test "test/**/*.test.js"`: 551 tests, 539 pass, 7 fail, 4 skipped, 1 todo. The fails are the same seven as before: the engine-vendoring dry run (ignore) and the 6 golden scenarios (render/model-lint diffs, already listed in `fw-render.md`). I cause no golden diffs (no `src/` change).
- `LGCR_QA=1` smokes: `pdf.smoke`, `cover-fit.smoke`, `page-map.smoke` and `fw-render.smoke` all pass (4/4).

## Touched outside my package
- `test/live-should-qa-harness.test.js`: `cleanPdf` (hand-built PDF fixture) now prints each framework's `notOfficial` on the cover and an inner page, so G5 holds on it (3 tests had failed on G5 only). Additive, 2 lines.
- `docs/build/contracts.md`: new section "Framework-native — qa".
- No `src/`, engine, pack, userData or Ops Portal file touched; no API/MCP calls; live harness not run; no git commit.
