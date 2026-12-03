# Must-fix — translate-new-keys (2 Dec 2026)

Package of the 2 Dec report review. Owner said "Yes, start must-fixes". Translates every report key the must-fix packages
added with an English placeholder into the 8 report languages. No code, en.json, golden, pack or renderer change; no
Liongard API/MCP call, no userData, no commit.

## How the key list was built
- Sources: `mf-engine-truth.md` (`src.rollup.unmanaged`), `mf-report-content.md` (81 keys), `mf-one-report-per-framework.md`
  (`render.siblings.label`, `render.siblings.same`, `csv.col.remediationId`), `mf-language-picker.md` (none).
- Cross-checked mechanically: current `en.json` against the 07:08 snapshot `.qa/i18n/i18n-before/en.json` (134 keys added,
  **0 English values changed**), then every locale value compared with English. The i18n-qa keys added after that
  snapshot (`lcc.*`, `noun.*`, `unit.*`, `pack.*.notOfficial`, `render.lang.frameworkOfficial`) were already translated.
- Result: the same **85 keys** were still English in all 8 locales; all 85 are now translated in fr de es nl it pt ja ar.
- No key had its English reworded since the translations, so nothing needed re-translating.

## The 85 keys
`src.rollup.unmanaged`, `render.status.notTested`, `render.out.{title,label,intro,fwHeading,caption,why,type,owner,ownerIs,supply,none,pillStatement,pillOther,pillAttested,definition,seeList}`,
`render.cover.{meterCaption,coverageMon,aboutLater}`, `render.mon.{label,subtotal,count,outCount}`, `render.ready.{intro,nothing,connect,caption}`,
`render.needs.{other,otherText,otherCaption}`, `render.context`, `render.contextRest`, `render.basis.scopeInAppendix`, `render.legend.pointer`,
`render.tech.{sourcesCaption,systemId,asOf,notUsed,role.evidence,role.population}`, `render.summary.kpiFrameworkTested`, `render.ctl.caveat`,
`render.siblings.{label,same}`, `csv.col.remediationId`, `model.evidenceType.{await,notTested}`, `model.legend.notTested`,
`model.outside.state.{attested,expired,awaiting,needed,received}`, `model.outside.type.{policy,physical,assessor,integration}`,
`model.outside.owner.{client,msp,third}`, `model.outside.evidence.{policy,physical,assessor,integration}`, `model.outside.noGap`,
`model.cov.{testedNone,testedSome,testedZero,noData,outside,outsideStatement,outsideOther,population,warnLow,warnNone,tile}`,
`model.readiness.title`, `model.vocab.{notEvidenced,notEvidencedShort}`, `model.ask.other`, `model.legendPointer`,
`model.starter.fwTests`, `editions.estate.fix`.

## Conventions kept (from `i18n-translate-*.md`)
- Terms of each file (ANSSI / BSI / INCIBE-CCN / NCSC-NL / ACN / CNCS / NISC-IPA / NCA-ECC usage as already chosen there):
  control = mesure / Maßnahme / control / beheersmaatregel / controllo / controlo / 管理策 / ضابط; evidence = preuves / Nachweis /
  evidencias / bewijs / evidenze / evidências / 証跡 / أدلة; statement = déclaration / Erklärung / declaración / verklaring /
  dichiarazione / declaração / 申告 / إقرار; test verb as in each file (tester / prüfen / comprobar / toetsen / verificare /
  testar / 検査 / اختبار); IT provider, Appendix, Executive summary, About this report, snapshot as already translated.
- Formal register (vous, Sie, usted, u, voi, a sua, です・ます + 貴社, Arabic plural of respect). Fix lines follow each
  file's existing style (fr/it infinitive, de/es/nl/pt imperative, ja ください, ar masdar).
- **New status word** for NOT ASSESSED's printed chip (`render.status.notTested`), exact meaning "Liongard has no test for
  this control (by design)", distinct from every other status word: NON TESTÉ PAR LIONGARD · NICHT VON LIONGARD GEPRÜFT ·
  NO COMPROBADO POR LIONGARD · NIET GETOETST DOOR LIONGARD · NON VERIFICATO DA LIONGARD · NÃO TESTADO PELA LIONGARD ·
  Liongard検査対象外 · لا يختبره Liongard. Sentences that quote status words use each file's existing words (DÉCLARÉ, ERKLÄRUNG
  AUSSTEHEND, AUCUNE PREUVE, 「証跡なし」, «لا توجد أدلة» …).
- "Monitored / Not monitored by Liongard" and the section title "Controls outside Liongard's view" have one wording per
  language, repeated verbatim where `render.mon.outCount` and `render.out.seeList` quote the title.
- Honesty kept: "tests part of … fully tests none" stays exact (no "covers"/"evidences"); "never a pass" / "not a technical
  pass" use each file's existing phrasing; no compliant/certified wording; ja does not reuse 「証跡なし」 for "Not evidenced
  here" (ここでは証明されていません) and ar uses غير مُثبت هنا, so neither reads as the NO EVIDENCE status.
- Placeholders identical in every form; plurals: one/other (fr de es nl it pt), other only (ja), one/two/few/many/other (ar,
  one/two state the number in words with واحد / the dual, as the ar test requires). Noun-agnostic wording where the `{unit}`
  noun's gender is unknown (élément / elemento / Punkt …).
- French typography as fr.json: U+00A0 before `:` and inside « », U+202F before `;`, ’ apostrophe.
- `status.json` untouched: every language stays `reviewed:false`.

## Values still equal to English (by design)
- es `render.mon.subtotal` "Subtotal", pt `render.mon.subtotal` "Subtotal": the correct word in both languages.
- Pre-existing by-design identicals unchanged (separators, `{list}.`, `ID`, `Liongard`, loanwords such as Inspector /
  endpoint / Status, `lint.message.*`, `paper.*`); fr `noun.Article|Question|Section`, `unit.questions`; es `noun.Control`.

## Tests and suite
- `node --test test/i18n*.test.js` (key parity, kind, placeholders per plural form, bold marks, ar/ja plural rules,
  status words, rendered reports per language): 79 tests, 77 pass, 2 skipped (LGCR_QA), 0 fail.
- Extra check (scratch script, not committed): every locale rendered from the synthetic Northwind data (CE+PCI+DORA+E8,
  client and technical editions): no unfilled placeholder and no English fragment of the 85 keys in visible text (the only
  matches are CSS comments in `report.css` and pack text, below).
- Full suite `node --test "test/**/*.test.js"`: 730 tests, 717 pass, 6 fail, 7 skipped. The 6 failures are the goldens,
  expected and unchanged by this package (English-only; en.json untouched): `golden: northwind | empty-env | all-errored |
  stale-91d | mfa-46-of-47 | backup-2019` move with engine-truth's DORA/estate corrections and report-content's model
  wording/fields, as recorded in those packages' notes. Not regenerated.

## Requests (outside my files)
1. **Packs (vocab maps):** `packs/ce|ce-plus|pci/pack.json` `vocab.map.noEvidence` (and similar) now hold our own wording
   "Not evidenced here"; it prints in English in every translated legend's "nearest term" column. Either route it through
   `model.vocab.notEvidencedShort` (the model already does for "Outside this report") or let the framework-translation
   package translate pack vocab text. Same for pack gap text such as "upkeep for the IT provider".
2. **en.json `model.basis`** (report-content's request 5): the English prose still says "not assessed"; once reworded,
   re-translate that key in the 8 files (the current translations follow today's English).
3. A native reviewer should check the new chip words (especially ja Liongard検査対象外 and ar لا يختبره Liongard) and the section
   title "Controls outside Liongard's view" per language.

## Touched outside my package
None. Files changed: `src/main/report/i18n/{fr,de,es,nl,it,pt,ja,ar}.json` (85 values each, key order and JSON format
unchanged); this note; `contracts.md` (additive section).
