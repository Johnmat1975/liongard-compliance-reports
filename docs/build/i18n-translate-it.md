# i18n — translate-it (Italian) (1 Dec 2026)

## What I built (files)
- `src/main/report/i18n/it.json`: all 774 en.json keys, formal Italian for an MSP's client reading a cyber security
  pre-assessment. Same `{placeholders}`, `**bold**` marks and list lengths; plurals carry `one` + `other` (Italian CLDR;
  `many` falls back to `other`). Terminology follows ACN (Agenzia per la Cybersicurezza Nazionale) and the Italian EU texts:
  "cibersicurezza", "gestione degli incidenti", "autenticazione a più fattori", "cifratura", "evidenza", "pre-valutazione
  tecnica". Kept English by design (app UI per the foundation contract): `lint.message.*`, `paper.*`. Kept as is because
  they are Italian usage too: "account", "endpoint", "framework", "Inspector", "Liongard", formats like `{text}.`.
- Status words (labels only; class/glyph/pattern come from the English word): PASS SUPERATO, IN PART IN PARTE, FAIL NON
  SUPERATO, RISK ACCEPTED RISCHIO ACCETTATO, ATTESTED ATTESTATO, AWAITING ATTESTATION IN ATTESA DI ATTESTAZIONE, NOT
  ASSESSED NON VALUTATO, NO EVIDENCE NESSUNA EVIDENZA, AGING DATATA, STALE OBSOLETA.
- `lint.claims` (it): 19 patterns (no `\b`; Unicode letter look-arounds): conforme/conformi (incl. pienamente…), piena
  conformità / conformità garantita…, in regola con, certificato/-a/-i/-e and ottenuto la certificazione, accreditato,
  approvato/omologato, soddisfa/rispetta (tutti) i requisiti/lo standard/la norma, superato l'audit / audit superato /
  pronto per l'audit, assicurabile, garantito/garantiamo, completamente sicuro / sicuro al 100% / a prova di hacker /
  inattaccabile, premiato, Dichiarazione di applicabilità (except "input per la vostra …"), attestazione/certificato di
  conformità, rapporto di conformità, questionario di autovalutazione, relazione di audit, livello di garanzia.
- `src/main/report/i18n/frameworks/it.json`: official Italian EUR-Lex text, `{ language, checked, reviewed:false, sources,
  packs: { nis2|dora|gdpr32: { edition, title, url, rows: { <pack row id>: { ref, heading, name?, text?, annex?|rts?, url } } } } }`.
  - nis2: all 10 rows 21(2)(a)–(j): ref, Art 21 heading "Misure di gestione dei rischi di cibersicurezza", the official
    letter text as `name`, plus the IR 2024/2690 Annex point headings the row's xref cites (`annex[]`).
  - dora: all 21 rows: article headings (Art 5–15); `name` only where the row is a whole article; Art 9(4)(a)–(f) carry the
    official letter text as `text` (our English row names are paraphrases); RTS 2024/1774 article headings in `rts[]`.
  - gdpr32: 32(1)(a)–(d) official letter text as `name`; 32(2), 32(4) official paragraph as `text`; 33, 34 headings;
    `groups["32"]` = "Articolo 32 · Sicurezza del trattamento".
  - Pack summaries, tested/gap text and notes are our own wording: no official counterpart, left out (stay English).
- `src/main/report/i18n/status.json`: `it` → `{ reviewed:false, machine:true, reviewer:null, date:null, drafted:"2026-12-01" }` (one line, additive).
- `test/i18n-it.test.js` (7 tests): keys/kind/placeholders/bold/no empty strings; status words distinct, upper case, exact;
  honesty lines; lint.claims compile + hit/miss corpus; status.json; frameworks file shape and pack-row ids; an Italian
  render (lang="it", review notice, Italian not-a-certification line, no unfilled placeholder, same `locked.facts` as English).

## EUR-Lex verification
Opened in the browser pane on 1 Dec 2026 and checked every recorded string (normalised apostrophes/whitespace) against the
page text: 32022L2555 (NIS2, 12/12), OJ:L_202402690 (IR Annex, 21/21, with point numbers), 32022R2554 (DORA, headings
5–15 and 9(4)(a)–(f) letters), 32024R1774 (RTS, 22 article headings + Title II), 32016R0679 (GDPR 32/33/34). 0 missing.
(curl/WebFetch get an empty page from EUR-Lex; the browser works.)

## Suite
`node --test "test/**/*.test.js"`: 623 tests, 617 pass, 5 skipped (LGCR_QA), 1 fail = engine-vendoring dry run (expected).
Goldens untouched; English output unchanged (no code changed).

## Left / deferred
- Nothing renders `frameworks/it.json` yet (the integration package's job). Note the shape differs slightly from
  `frameworks/es.json` (es puts packs at top level and uses `article`; it uses `packs.<id>` and `ref`/`heading`).
  The integration package should normalise both.
- Native-speaker review: set `status.json it.reviewed:true` with reviewer and date.

## Touched outside my WP
- `status.json`: the `it` line only. Nothing under `src/renderer/`, no engine, pack or golden file.
