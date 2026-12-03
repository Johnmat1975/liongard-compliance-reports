# Re-check — translate (2 Dec 2026)

Translates every report key the re-check packages (`rc-data-fixes.md`, `rc-report-layout.md`) added with an English
placeholder, and re-translates every key whose English changed, into fr de es nl it pt ja ar. No code, en.json, golden,
pack or renderer change; no Liongard API/MCP call, no userData, no commit. Owner said "Skip QA": the `.qa/mf` render
matrix was not re-run; unit tests were.

## How the key list was built
- Mechanical scan (scratch script): every en.json string still equal in all 8 locales, plus en.json against HEAD and the
  07:08 snapshot `.qa/i18n/i18n-before/en.json` (the mf round's base; mf-translate-new-keys found 0 changes then).
- en vs HEAD/snapshot changed (8): `render.summary.kpiFramework`, `render.results.coverage`, `render.results.intro`,
  `model.basis` (mf-translate request 2: "not assessed" → "not tested by Liongard"), `model.methodRules[0]`,
  `model.coverage`, `model.starter.fw`, `src.rollup.assessor`. Plus `model.cov.warnLow` (added after the snapshot,
  reworded by report-layout: "monitors" → "tests part of").
- Still English in all 8 (33 besides `src.rollup.assessor`): `model.vocab.assessorTests`, `src.recency.{populationSource,
  populationOnly}`, `model.cov.warnFew`, `model.connect.cap.{identity,security,management,network,dns,awareness,backup}`,
  `model.connect.either`, `model.plan.ready`, `model.starter.ready`, `render.summary.{readyLabel,readyText}`,
  `render.ready.{heading,connectTool,sectionIntro}`, `render.findings.{limits,limitsWhy,sharedR}`,
  `render.ctl.{introCompact,introLine}`, `render.needs.outPointer`, `render.out.{typesIntro,theadFw}`,
  `render.out.typeWhy.{policy,physical,assessor,integration}`, `render.basis.{snapshotHash,methodVersion}`.
- 42 keys × 8 locales written; after the run no key is English in all 8 except `csv.liongard` and the empty
  `render.footer.pageAfter` (by design). Per-locale by-design identicals unchanged (as mf-translate-new-keys lists).

## Conventions kept (`i18n-translate-*.md`, `mf-translate-new-keys.md`)
- "tests part of" uses each file's existing `kpiFrameworkTested`/`starter.fwTests` wording (teste en partie / prüft …
  teilweise / comprueba en parte / toetst gedeeltelijk / verifica in parte / testa em parte / 部分的に検査 / يختبر … جزئيًا):
  no "evidences"/"monitors"/"covers". "not tested by Liongard" = each file's `model.evidenceType.notTested` /
  status word. "Controls outside Liongard's view" quoted verbatim from `render.out.title`; "Sources to connect" in
  `readyText` matches `render.ready.heading`. Certification Body as in `model.legend.notTested`.
- Placeholders and `**` marks checked equal to English per key before writing; French U+00A0/U+202F typography;
  register and quote marks per file. Product/inspector names (Microsoft 365, Internet Domain/DNS …) untouched.
- `render.findings.limits` is a verb label before control refs ("Limits A4.R1 …"): Limite / Schränkt ein: / Limita /
  Beperkt / Limita / Limita / 制約対象： / يحدّ من.
- `status.json` untouched (every language `reviewed:false`).

## Tests
- `node --test test/i18n*.test.js`: 79 tests, 77 pass, 2 skipped (LGCR_QA), 0 fail.
- Full suite: 741 tests, 728 pass, 6 fail, 7 skipped. The 6 failures are the goldens (northwind, empty-env, all-errored,
  stale-91d, mfa-46-of-47, backup-2019): English-only, not touched by this package (no en.json change); their diffs are
  the intended ones listed in rc-data-fixes / rc-report-layout. Not regenerated.

## Left / requests
1. `src.recency.populationSource|populationOnly` and `model.vocab.assessorTests` are now translated but still print in
   English until rc-data-fixes requests 2 and 3 land (recency.js calls `EN()`; model.js `nearestTerm`).
2. `model.cov.tile` English still says "monitors" (not changed in en.json); if reworded, re-translate.
3. Native review of the new strings, esp. ja 制約対象, ar يحدّ من, and the "Sources to connect" headings.
4. Rendered-report check of the new strings in every locale (QA skipped this run).

## Touched outside my package
None. Files: `src/main/report/i18n/{fr,de,es,nl,it,pt,ja,ar}.json` (42 values each, key order/format unchanged); this
note; `contracts.md` (additive section).
