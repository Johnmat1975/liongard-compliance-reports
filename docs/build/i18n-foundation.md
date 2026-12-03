# i18n — foundation (1 Dec 2026)

Owner request: "The output of the reports should support all languages." This package builds the machinery so the
report OUTPUT (HTML, PDF, CSV) can be in any language. The app UI stays English. Translations of the starting set
(fr, de, es, nl, it, pt, ja, ar) and the EUR-Lex framework text (NIS2, DORA, GDPR) are data files for the next packages;
this one ships `en.json` (the source), the review-state file and every hook they need.

## What I built (files)
- `src/main/report/i18n/index.js` (new): `translator(language)` → `t(key, params)` with named parameters, plurals by
  `Intl.PluralRules` (`{ one, few, many, other, … }` objects, chosen on `count` or `$count`), English fallback for a
  missing key (a key missing from en.json throws), and helpers `t.list`, `t.has`, `t.data`, `t.src`, `t.status`, `t.unit`,
  `t.date`, `t.num`, `t.tag`, `t.dir`, `t.en`. Also `languages()`, `normalise()`, `codeOf()`, `dirOf()` (rtl for ar, he, fa,
  ur), `statusOf()`, `catalogue()` (picker list), `viewStatus()`, `register()/unregister()` (tests only), `EN()`.
- `src/main/report/i18n/en.json` (new, 774 keys): every report-output string, moved out of `render-html.js`,
  `model.js` (TEXT, LEGEND, GLOSSARY, METHOD, labels, starter, top risks, plan, ask, section titles, cover text),
  `editions.js` (FIX, REASON, NONE, populations, risk lines, actions, lists, names warning), `csv.js` (headers, type,
  freshness, state), `glyphs` (status words, patterns), `diff.js` notes, `rollup.js` / `recency.js` / `exclusions.js`
  sentences (as `src.*`), lint messages and claim phrases, the paper labels, engine check names, units and part labels.
- `src/main/report/i18n/status.json` (new): `{ code: { reviewed, reviewer, date } }`, entries for fr de es nl it pt ja ar,
  all `reviewed:false`.
- Edited (all in `src/main/report/`): `render-html.js`, `model.js`, `editions.js`, `csv.js`, `lint.js`, `glyphs.js`
  (optional `label` on `chip`), `edits.js` (language validation), `exclusions.js`, `rollup.js`, `recency.js`, `diff.js`,
  `paper.js`, `report.css`.
- IPC (additive): `src/main/ipc/report.js` (`languageStatus`, `languages` on every ReportView), `src/main/ipc/export.js`
  (`languageStatus` on `report:preview`).
- Tests: `test/i18n.test.js` (18 tests, incl. the IPC views), `test/i18n.smoke.test.js` (LGCR_QA=1), helpers `test/helpers/i18n-pseudo.js`,
  `test/helpers/i18n-smoke-main.js`, `test/helpers/i18n-smoke.py`.

## How the owner's decisions and the hard rules are met
- **Any script for MSP text and client names.** Font stack in `report.css`: embedded Lato first, then Arial/Helvetica,
  then per-script system fonts (macOS: Hiragino Sans, PingFang, Apple SD Gothic Neo, Geeza Pro/SF Arabic, Arial Hebrew,
  Thonburi, Kohinoor/Noto Devanagari; Windows: Yu Gothic, Microsoft YaHei, Malgun Gothic, Segoe UI, Leelawadee UI,
  Nirmala UI). `:root:lang(ja|zh-Hans|zh-Hant|ko|ar|he|th|hi…)` set the order per language, so Han text takes Japanese,
  Chinese or Korean forms. The PDF footer gets the same stack (single-quoted) for a non-English report. **No font
  bundled**: every common script has a system font on both macOS and Windows (Cyrillic and Greek come from Arial).
- **RTL.** `<html lang dir>`: `dir="rtl"` for ar, he, fa, ur (English documents keep `<html lang="en-GB|en-US">` with no
  dir attribute). `report.css` uses logical properties only (padding/margin/border-inline-*, inset-inline, text-align
  start/end); LTR prints pixel-identical (checked: two English reports, 112 A4 pages, old CSS vs new, 0 differing pages).
  Arabic script never gets letter-spacing (`[dir=rtl] .rpt-chip/.rpt-draftflag/.rpt-cap`). The PDF footer runs
  `direction:rtl`.
- **Status words.** The model keeps the English word (an identifier the glyphs, diff, linter and CSV logic read); the
  renderer and the CSV print `t.status(word)` (`status.*` keys). The chip's class, glyph and pattern always come from the
  English word, so a translation can only change the label, never the meaning or the look.
- **Honesty invariants and G1-G9.** No status, count or fact depends on the language (test: same `locked.facts` and words
  in xx and en). The not-a-certification box (`model.notCertificationLead/Rest`), the basis statement, the four basis
  points, the assessor sentences, "Not a technical pass", "never a pass" are all keys; pack `notOfficial`/disclaimers
  print as the pack has them (framework English).
- **Machine-translated notice.** A language with `reviewed:false` prints, at the top of About this report, a note in that
  language followed by the same note in English (`<span lang="en" dir="ltr">`), plus one line (in the report language)
  that framework text stays in the framework's official English. English prints neither. The app's notice reads
  `languageStatus.machine` from the IPC views.
- **Framework text.** Untouched: control names, summaries, tested/gap, group titles, pack notes stay English (the line
  above says so). Hook for the EUR-Lex package: see contracts "i18n — foundation".
- **Claim linter.** `lint.claims[]` per language (regular-expression sources, compiled `giu`). English's list is the old
  ASSURANCE pattern plus GLOBAL_SEED (unchanged behaviour). A report in another language is linted against English plus
  that language's own list (`LINT.languagePatterns`). Messages stay English (app UI). Patterns for scripts without spaces
  must not use `\b`.
- **Dates and numbers.** `t.date` / `t.num`: English keeps the exact hand-rolled forms ("30 Nov 2026", "Nov 30, 2026",
  plain integers); other languages use `Intl.DateTimeFormat` (UTC, from the ISO string, no clock read, AC-25) and
  `Intl.NumberFormat`. Arabic uses Latin digits (`-u-nu-latn`) so numbers match control IDs and evidence.
- **CSV.** Still UTF-8 with BOM and CRLF. Headers and words in the report language; the column order is fixed by
  `REMEDIATION_COLS` / `GAP_COLS` (stable ids), identical in every language.
- **report.language.** `edits` accepts `'en'`, `'en-GB'`, `'en-US'` and every locale file code, alone or with a region
  (`fr`, `fr-CA`, `pt-BR`); anything else is refused ("Report language must be one of: …"). The value is carried into
  `model.meta.language`. **Deviation:** the default is unchanged (`report:create` still picks en-GB / en-US from the
  client's country, FIX-A A13); both map to locale `en`, so "default 'en'" holds without changing the English output.

## Acceptance
- **English byte-identical.** A 537-entry corpus (6 scenarios x 6 framework sets x 2 templates/editions x en-GB/en-US,
  plus MSP-edited, issued, prior-version/What-changed and MFA-exclusion reports: HTML, PDF footer, both CSVs, lint
  warnings, pre-flight, full model JSON, paper labels) was captured before the change and compared after: identical
  byte for byte, except the inline `<style>` (the logical-property CSS and font stacks), which prints pixel-identical.
  Goldens untouched and passing.
- **Pseudo-locale.** `xx` (every en.json string wrapped in ⟦…⟧) over 6 scenarios x 4 framework sets x 2 editions, plus the
  MSP layer, a prior version, a correction and MFA exclusions: HTML, PDF footer and both CSVs hold no English outside
  the wrapped text, the data (names, IDs, dates, inspector/tool names), the engine's own evidence sentences (technical
  edition) and the framework's own English.
- **PDF smokes (LGCR_QA=1).** MSP text in Japanese, Arabic, Hebrew, Thai, Russian and Hindi, plus an Arabic and a Hebrew
  RTL report: on every page every drawn character has a real glyph (no glyph id 0 / .notdef), every font is embedded
  (TrueType subset or Type3 outlines), no LastResort font, all sample letters in the text layer. Fonts used: Hiragino
  (as Type3), Thonburi, Geeza Pro, Arial Hebrew, Arial (Arabic/Hebrew/Cyrillic in an English report), Kohinoor
  Devanagari (as Type3). `pdf.smoke` and `fw-render.smoke` still pass.

## Tests and suite
- `node --test "test/**/*.test.js"`: 599 tests, 593 pass, 5 skipped (LGCR_QA), 1 fail = the engine-vendoring dry run
  (expected until the lead re-syncs). Mid-run, `history.test.js` (AC-20 renderer text) and `recommend.test.js` (profile
  `choices`) failed once while the UI workflow was changing `src/renderer/` and `ipc/profile.js`; both pass on the final run.
- `LGCR_QA=1 node --test test/pdf.smoke.test.js test/fw-render.smoke.test.js test/i18n.smoke.test.js`: 3/3 pass.

## Left / deferred / notes for the next packages
- **Translations**: add `i18n/<code>.json` (copy en.json, translate values, keep keys, `{params}` and `**` marks; plurals
  with the language's CLDR categories; `lint.claims` with the language's own forbidden phrases) and keep its
  `status.json` entry `reviewed:false`. `test/i18n.test.js` fails on a missing key, a changed parameter set, bold marks
  or a pattern that doesn't compile. Engine check names (`check.*.name`), units (`unit.*`) and part labels (`part.*`) are
  translated through `t.data`/`t.unit`: English keeps the engine's own text.
- **Still English in any language (data, by design)**: the engine's evidence sentences in the technical edition (they
  carry names), the engine's own partial-reason text when it isn't one of ours, snapshot part-error detail text and
  truncation notes, inspector/tool/launchpoint names, `Maturity Level One`/`ML1` (ASD terms).
- **Known PDF text-layer quirks** (print is correct): Chromium writes Hiragino and Kohinoor as Type3 fonts; the text layer
  maps a few kanji to Kangxi radicals (looks identical, NFKC-equal) and some Devanagari conjuncts to U+FFFD (copy/search
  only). Reported as notes by the smoke, not failures.
- **For the lead**: the language picker reads `ReportView.languages` (`{ code, name, native, dir, reviewed, machine }`) and
  saves with `report:save { ops: [{ op: 'meta', language }] }`; show "machine-translated, not yet reviewed" when
  `languageStatus.machine`. `issue.js` pre-flight still says "Choose the report language (English UK or English US)" (UI
  text, not changed). `ipc/brand.js` still limits the Brand default language to en-GB / en-US (not my file).

## Touched outside my WP
- `src/main/ipc/report.js`, `src/main/ipc/export.js`: additive fields only (`languageStatus`, `languages`), edited with
  exact small replacements because the UI workflow is editing `ipc/report.js` (`report:list`) at the same time.
- Nothing under `src/renderer/`. No engine, pack or golden file changed.
