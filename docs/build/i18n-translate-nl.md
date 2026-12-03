# i18n — translate-nl (Dutch) (1 Dec 2026)

## What I built (files)
- `src/main/report/i18n/nl.json`: every en.json key (827 incl. notes), same parameters, `**bold**` marks, list lengths and
  plural kinds (CLDR `one`/`other`). Formal register ("u"), NCSC-NL / Digitale Overheid terminology (beheersmaatregel,
  beoordelaar, certificatie-instelling, verklaring van naleving, kwetsbaarheid, patch, MFA, back-up). 39 values are
  identical to English by design: separators/punctuation templates (`{text}.`, `, `), `ID`, `Status`, `Type`, `Frameworks`,
  `Inspector(s)` (Liongard product term), `Liongard`, `A4`/`US Letter`, `endpoint(s)`/`firewall(s)`/`account` (standard
  Dutch IT loanwords), and the `lint.message.*` / `paper.*` keys (app UI, stays English).
- Status words (labels only; chip class, glyph and pattern stay keyed on the English word): PASS GESLAAGD, IN PART
  GEDEELTELIJK, FAIL NIET GESLAAGD, RISK ACCEPTED RISICO GEACCEPTEERD, ATTESTED VERKLAARD, AWAITING ATTESTATION WACHT OP
  VERKLARING, NOT ASSESSED NIET BEOORDEELD, NO EVIDENCE GEEN BEWIJS, AGING VEROUDEREND, STALE VEROUDERD.
- Honesty lines translated faithfully: "Geen certificering." + "Het is geen certificering, auditoordeel, Report on
  Compliance, SOC-rapport of verklaring van naleving (attestation of compliance)." (form names kept in English beside the
  Dutch so the reader recognises the official form); "telt nooit als geslaagd"; machine notice "Machinaal vertaald, nog
  niet nagekeken."
- `lint.claims` (nl, 27 patterns): (ge)certificeerd(e), certificering behaald/verkregen, geaccrediteerd(e), goedgekeurd(e),
  compliant/conform(e), in overeenstemming met de norm/eisen/wetgeving, voldoet/voldoen (not "voldoen niet"), volledige
  naleving, naleving bevestigd/aangetoond, geslaagd voor / doorstaat de audit/keuring/toets, audit-klaar, garanderen/
  garantie, 100% veilig, waterdicht/onkwetsbaar, verzekerbaar(heid), dekking gegarandeerd, toegekend, auditrapport,
  zekerheidsverklaring/assurance-rapport, nalevingsverklaring/verklaring van naleving, Verklaring van toepasselijkheid (not
  after "input voor"), zelfbeoordelingsvragenlijst, keurmerk behaald.
- `src/main/report/i18n/frameworks/nl.json`: official Dutch text, keyed by pack and row ID. nis2: all 10 Art 21(2)(a)-(j)
  rows (point text, Art 21 heading, IR 2024/2690 Annex section headings). dora: 21 rows (Art 5-15 headings, paragraph text
  where the row is one paragraph, RTS 2024/1774 article headings). gdpr32: 32(1)(a)-(d), 32(2), 32(4), 33, 34 plus group
  title for 32 (group "33" has no official joint title, so it stays English). Each pack records the EUR-Lex NL URLs
  (`sources`) and the Publications Office repository URIs actually fetched (`retrievedFrom`, Accept-Language nld).
  **Verified** this run: every heading, name, summary, annex and RTS heading string occurs verbatim in the official Dutch
  texts (0 mismatches over 5 instruments).
- `status.json` `nl`: `{ reviewed:false, machine:true, reviewer:null, date:null, drafted:'2026-12-01' }`.
- Test: `test/i18n-nl.test.js` (6 tests: completeness/placeholders/bold/no empty strings, status words, review state, a
  Dutch report render + same facts as English, Dutch claim linting with false-positive checks, frameworks/nl.json shape).

## Suite
`node --test "test/**/*.test.js"`: 616 tests, 610 pass, 5 skipped (LGCR_QA), 1 fail = engine-vendoring dry run
(expected until the lead re-syncs). English goldens untouched and passing.

## Left / for the lead
- `frameworks/nl.json` is data only: nothing in `src/main/report/` reads `i18n/frameworks/<code>.json` yet, so a Dutch
  report still prints NIS2/DORA/GDPR text in English and `render.lang.frameworkEnglish` (which says so) is accurate today.
  Once a loader prints official text, that line should name only the frameworks left in English.
- Native-speaker review pending (set `reviewed:true`, reviewer, date in status.json).

## Touched outside my WP
- Nothing. `status.json` `nl` entry only; no renderer, engine, pack or golden file changed.
