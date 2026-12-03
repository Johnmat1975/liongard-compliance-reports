# i18n — qa (2 Dec 2026)

QA pass over the report OUTPUT in all 9 languages (en, fr, de, es, nl, it, pt, ja, ar), with the UI designer's eye for
layout. Read: `BUILD-RULES.md`, `contracts.md`, `i18n-foundation.md`, `i18n-fr.md`, `i18n-translate-{ar,de,es,it,ja,nl,pt}.md`.
Synthetic Northwind data only; no Liongard API/MCP, no userData, nothing under `src/renderer/`, no git, goldens untouched.

## What I rendered
36 PDFs + their HTML (`test/helpers/i18n-qa-main.js`, the LGCR_QA smoke pattern): 9 languages × 2 framework sets
(**fw4** = CE+ · GDPR Art 32 · CIS IG1 · ISO 27001 Annex A; **eu** = NIS2 · DORA · GDPR Art 32) × 2 editions (QBR
client, auditor technical), A4, client in Ireland, 2-line client name, both logos, DRAFT. Final set: `.qa/i18n/pdf/`
(PDF, HTML, `manifest.json`, `pdf-scan.json`, `pdf-text.json`, `html-scan.json`, `guard.txt`). Re-run everything with
`.qa/i18n/tools/run-all.sh <dir>`.

## What I checked, per language (every check now passes in all 9 languages, all 36 reports)
| Check | How | Result |
|---|---|---|
| No tofu / .notdef, fonts embedded, no LastResort | `i18n-qa.py`: glyph id per drawn char | clean (ar uses Geeza Pro; ja Hiragino as Type3) |
| Cover fits one page; not-a-certification box on p1 | p2 opens About this report (RTL: the English half of the machine notice, which opens About, is on p2 and not p1) | clean |
| No near-empty page (page-map rule, < 200 body chars, CJK counted 2) | `i18n-qa.py` | clean (was: ja/pt Appendix A, es/pt technical) |
| Footer "page N of M", Latin digits | number tokens in the footer band | clean |
| Nothing drawn off the page (German compounds, DRAFT word) | line bboxes vs the content box | clean (was: ENTWURF/RASCUNHO/BORRADOR) |
| German long words wrap | same + visual | Informationssicherheitsleitlinie, Risikomanagementmaßnahmen etc. wrap in cells |
| Arabic mirrored | `/Lang`, About page right-aligned, visual: tables, chips (glyph at start), KPI tiles, bars, numbered lists, page number at inline end | clean; IDs, dates, numbers LTR (see fix 4) |
| Japanese line breaks | no continuation line starts with 、。）」ー small kana etc. | clean (was 4–8 lines per report) |
| Machine-translated notice | About page: language + `<span lang="en">` English; PDF text | present in all 8 |
| No English outside official names and framework text | `i18n-qa-html.js` (function-word + en.json-value detector, framework strings and data removed) | client editions: 0 blocks (ar/ja keep the official form names "Report on Compliance" / "attestation of compliance" in parentheses, by design). Technical: engine evidence sentences remain (open item 1) |
| Official EU text where it exists | every control row with an official `name` prints it | fr/de/es/pt 25/25 (eu set), nl 39/39, it 22/22; fw4 GDPR rows likewise; ja/ar none (no official text) |
| Guard-rails G1–G7 in every language | `i18n-qa-guard.js` → `live-scan.js` on HTML and PDF text | clean |
| Each language's own claims list | `lint.languagePatterns` over HTML and PDF text, legend/disclaimers/denials/framework text removed | clean; mutation test (a claim injected in each language: certifié, konform, 準拠, متوافق …) is caught in all 8 |
| Status chips keep meaning | chip class (from the English word) ↔ label = `t.status(word)` | clean |
| Facts and words identical to English | `locked.facts`, every control's status/word | identical |
| Unfilled `{param}`, undefined, NaN | HTML + PDF text | clean |
| English unchanged | 96-report corpus (6 golden snapshots × 4 framework sets × 2 templates × en-GB/en-US): HTML outside `<style>` + PDF footer, old vs new renderer (`.qa/i18n/tools/en-identity.js`); the 4 English QA PDFs pixel-compared page by page | 0 differ; 0 differing pages; goldens untouched and passing |

## Defects found and fixed
1. **DRAFT watermark wrapped and clipped** in de/pt/es ("ENTWUR|F", "RASCUNH|O", "BORRAD|OR") on every page. CSS: non-English watermark `white-space:nowrap; font-size:84pt`.
2. **Japanese kinsoku**: lines started with ォ ー っ ィ ("ファイアウ|ォール", "フレ|ームワーク"). CSS: `:root:lang(ja|zh){line-break:strict}`.
3. **Near-empty pages**: ja/pt Appendix A evidence index spilled its last entry onto a page of its own (78–83 chars); es/pt technical governance table spilled 2 rows (197 chars). CSS (non-English): `.rpt-evindex` moves whole; a table's last 3 rows travel together.
4. **Arabic bidi**: control IDs printed "(e)(2)21"; ISO date ranges printed "30-11-2026–16-11-2026" (footer, About, Appendix A); English framework sentences had their full stop at the wrong end; "(Windows …, NinjaOne))". `render-html.js`: RTL documents only, Latin/ID/ISO-date runs in body text and the footer are wrapped in Unicode isolates (LRI…PDI); text already `dir="ltr"`, tags, attributes and `<head>` untouched; an unmatched closing bracket stays outside the run; a full stop belongs to the run only in a text with no Arabic letter.
5. **Official EU text was never used**: `i18n/frameworks/<code>.json` had no consumer. `render-html.js` now prints a row's official `name` (and official `text` in place of the summary when it differs from the name) in every control table/block, awaiting and risk tables; About this report names the frameworks shown in the official translation (`render.lang.frameworkOfficial`), else keeps the framework-English line.
6. **English left in client editions**: the 16 governance questions (LCC-GV-01..16), 7 pack count nouns ("measures", "requirements and CE+ test cases" …), 12 row nouns (column headers "Measure", "Article" …) and "Counted in" on About. Keys `lcc.<id>.name`, `unit.<unit>`, `noun.<rowNoun>` in every locale; render via `t.data`/`t.unit` (English keeps the pack's words). In-sentence row nouns are lower-cased except in German.
7. **"Not an official <form>" lines were English in every language** (hard rule). `pack.<id>.notOfficial` for all 13 packs × 8 languages (form names kept in English where they are the official name). Cover: the translation; pack box: the translation, then the English original (`span.rpt-notofficial-en lang="en"`), so the cover still fits.
8. **Own translations tripped own claim lists**: ja count sentence "…を満たしています" (now "…に合格しています"), nl "voldoen aan deze toets" (now "slagen voor deze toets"), ar "جهة منح الشهادة" (= the Certification Body; `lint.claims[10]` now has a lookbehind for جهة).
9. **Japanese ASCII ". "** joined by the renderer (detail lines, key-findings "to fix") → "。".

## Files
- `src/main/report/render-html.js`, `src/main/report/report.css` (the two the brief allows), locale files `src/main/report/i18n/{en,fr,de,es,nl,it,pt,ja,ar}.json` (new keys above; ja/nl `editions.count.meet`; ar `lint.claims[10]`). en.json's new values equal the packs' own words, so English is unchanged.
- Tests: `test/i18n-qa.test.js` (8 tests: official text, ja/ar fall-back, governance/units/nouns, notOfficial, RTL isolation and no isolate in LTR/English, ja full stop + count sentences vs claim lists, ar lookbehind, key coverage), `test/i18n-qa.smoke.test.js` (LGCR_QA=1: the whole 36-report pipeline).
- QA helpers (dev only): `test/helpers/i18n-qa-main.js`, `i18n-qa.py` (RTL-aware cover/footer/notice; isolates ignored), `i18n-qa-html.js` (official-text check), `i18n-qa-guard.js` (isolates stripped; RTL phrase rules on HTML only; CJK line-break spaces joined; framework text, translated notOfficial and denials treated as disclaimers; G5 in the report language). Tools in `.qa/i18n/tools/` (run-all, raster, en-identity, the key-adding scripts).

## Page images
Sample pages per report (cover, executive summary, results grid, first control table, Appendix A) at 70 dpi:
`.qa/i18n/png/<lang>-<set>-<edition>-<page>-p<N>.png` (180 files; index `png/pages.json`). One contact sheet per report
(the 5 pages side by side): `.qa/i18n/sheets/<lang>-<set>-<edition>.png` (36). Page numbers used:

| lang | fw4 client | fw4 technical | eu client | eu technical |
|---|---|---|---|---|
| en | 1 9 11 25 46 | 1 9 11 25 80 | 1 7 9 19 25 | 1 7 9 19 29 |
| fr | 1 9 12 26 50 | 1 9 12 26 76 | 1 7 9 19 26 | 1 7 9 19 29 |
| de | 1 9 12 26 49 | 1 9 12 28 84 | 1 7 9 19 26 | 1 7 9 20 32 |
| es | 1 9 12 26 51 | 1 9 12 26 77 | 1 7 9 19 26 | 1 7 9 19 29 |
| nl | 1 9 12 26 49 | 1 9 11 25 76 | 1 7 9 19 26 | 1 7 9 19 29 |
| it | 1 9 12 26 49 | 1 9 12 27 83 | 1 7 9 19 26 | 1 7 9 19 30 |
| pt | 1 9 11 25 48 | 1 9 11 25 76 | 1 7 9 19 26 | 1 7 9 19 29 |
| ja | 1 9 12 26 50 | 1 9 12 26 81 | 1 7 9 19 25 | 1 7 9 19 29 |
| ar | 1 9 11 25 47 | 1 9 11 25 80 | 1 7 9 19 25 | 1 7 9 19 29 |

Total pages (fw4 client / fw4 technical / eu client / eu technical): en 49/93/27/41, fr 53/88/28/41, de 52/98/28/45,
es 54/89/28/41, nl 52/88/28/41, it 52/97/28/43, pt 52/88/29/41, ja 54/95/28/42, ar 49/92/27/41.

## Suite
- `node --test "test/**/*.test.js"`: 659 tests, 651 pass, 6 skipped (LGCR_QA), 2 fail — the engine-vendoring dry run (expected until the lead re-syncs) and `dialogs: Attest… traps focus…` (renderer, the UI workflow's files; it failed identically in my baseline run before any change). Baseline before my changes: 650 / 643 / 2 / 5.
- `LGCR_QA=1 node --test test/*.smoke.test.js`: 6/6 pass (cover-fit, fw-render, i18n-qa, i18n, page-map, pdf).

## Open items (not fixed; for the lead)
1. **Technical edition: engine evidence sentences stay English** (frozen `src/main/engine/`): e.g. "N of M firewalls with no critical findings. Issues on …", "Not on a schedule, last good data N days ago (…)", "Seen by Auvik, no …", "BitLocker off or not confirmed". 45–90 blocks per technical report. Needs a render-side map of the engine's sentence templates (like `t.src`) — a package of its own.
2. **Pack prose stays English**: disclaimers lists (incl. "Does not establish compliance with the GDPR"), scope, lead, note, banner, "What Liongard checked" / "Not covered" (`tested`/`gap`), group titles, `xref` ("see RTS 2024/1774 Art 9"), CE+ "before the Certification Body's test" items. This is Liongard's wording, not the framework owner's, so under owner decision 3 it should be translated (`pack.<id>.*` keys, as done here for `notOfficial`). The disclaimers are honesty lines; I recommend they go first.
3. Japanese: a numeral can still break from its counter ("11件中11 / 件") — allowed by `line-break:strict`; minor.
4. Arabic PDF text layer carries the invisible isolate characters (copy/paste); print is correct. Phrase-level guard rules run on the HTML for RTL because PyMuPDF returns RTL text in visual order.
5. From the foundation, still open: `issue.js` pre-flight says "Choose the report language (English UK or English US)"; `ipc/brand.js` limits the brand default language to en-GB/en-US. CSV output was not part of this visual pass (covered by the foundation's tests).

## Touched outside my package
None beyond the brief: `render-html.js`, `report.css`, locale files, my own test files and QA helpers. Nothing under `src/renderer/`, `src/main/engine/`, packs, goldens or IPC.
