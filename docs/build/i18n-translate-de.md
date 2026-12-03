# i18n — translate-de (German) (1 Dec 2026)

## What I built (files)
- `src/main/report/i18n/de.json`: every en.json key (827), same kind, `{params}`, `**bold**` marks, list lengths and CLDR
  plural forms (`one`/`other`). Formal register (Sie). Terms follow BSI usage: Schadsoftware, Sicherheitsupdates,
  Datensicherung, Sensibilisierung, Endgerät, Mehr-Faktor-Authentisierung (MFA), Sicherheitsvorfall; control = Maßnahme
  (as in DIN EN ISO/IEC 27001 Anhang A), check = Prüfung, evidence = Nachweis, attestation = Erklärung, finding =
  Feststellung. `paper.*` and `lint.message.*` are app UI and stay English (as en).
- Status words (labels only; class/glyph/pattern come from the English word): PASS BESTANDEN, IN PART TEILWEISE,
  FAIL NICHT BESTANDEN, RISK ACCEPTED RISIKO AKZEPTIERT, ATTESTED ERKLÄRT (the client's own statement; never
  "bestätigt", which reads as verified), AWAITING ATTESTATION ERKLÄRUNG AUSSTEHEND, NOT ASSESSED NICHT BEWERTET,
  NO EVIDENCE KEIN NACHWEIS, AGING ALTERND, STALE VERALTET. Honesty lines: "Keine Zertifizierung.", "kein
  Prüfungsurteil, kein Report on Compliance, kein SOC-Bericht", "zählen nie als bestanden", "nie als bestanden
  gewertet", "zählt nicht als technisch bestanden"; form names (Report on Compliance, SoA etc.) stay as the official
  English names. Notice: "Maschinell übersetzt, noch nicht geprüft." + "Maßgeblich ist die englische Fassung."
- `lint.claims` (de, 21 regexps, `(?<!\p{L})…(?!\p{L})` word edges so umlauts work): konform / DSGVO-/NIS2-/ISO-konform,
  Konformität bestätigt/erreicht…, Konformitätserklärung/-bescheinigung, zertifiziert, akkreditiert, genehmigt/testiert,
  behördlich zugelassen, erfüllt die Anforderungen / entspricht den Vorgaben / Anforderungen (sind) vollständig erfüllt,
  normgerecht, Audit/Revision/Zertifizierung (wurde) bestanden, audit-/revisionssicher, versicherbar/versicherungsfähig,
  garantiert, 100 % / absolut sicher, kugelsicher/unhackbar, Prüfungsurteil/Testat/Bestätigungsvermerk/Prüfbericht/
  Gütesiegel, Erklärung zur Anwendbarkeit (not after "Grundlage für …"), verliehen. Bare "Prüfung bestanden" is NOT
  flagged: Prüfung is our word for a check.
- `src/main/report/i18n/frameworks/de.json`: official EUR-Lex German, same shape as `frameworks/es.json`
  (`nis2|dora|gdpr32` → `title`, `sources`, `rows[rowId]` = `{ article, ref, name?, text?, lead?, annex?, url, annexUrl? }`;
  `dora.rts` = RTS 2024/1774 article headings; `gdpr32.groups['32']`). Every row of all three packs has an official
  counterpart, so none is omitted. Pages opened on 1 Dec 2026 (in the Browser pane: curl/WebFetch get a CloudFront WAF
  challenge, 202 with an empty body):
  - https://eur-lex.europa.eu/legal-content/DE/TXT/HTML/?uri=CELEX:32022L2555 (NIS2 Art 21)
  - https://eur-lex.europa.eu/legal-content/DE/TXT/HTML/?uri=OJ:L_202402690 (IR 2024/2690 Annex headings 1–12)
  - https://eur-lex.europa.eu/legal-content/DE/TXT/HTML/?uri=CELEX:32022R2554 (DORA Art 5–15)
  - https://eur-lex.europa.eu/legal-content/DE/TXT/HTML/?uri=CELEX:32024R1774 (RTS Art 2–27 headings)
  - https://eur-lex.europa.eu/legal-content/DE/TXT/HTML/?uri=CELEX:32016R0679 (GDPR Art 32–34)
  Text is verbatim; only formatting is ours ("Artikel N. Heading" join, collapsed run-on spaces after annex numbers,
  name = point text without the closing ";"/".", "[…]" for omitted paragraphs in Art 33).
- `status.json` `de`: `{ reviewed:false, machine:true, reviewer:null, date:null, drafted:"2026-12-01" }` (one line edited).
- Test: `test/i18n-de.test.js` (8 tests): every key/kind/placeholder/plural form/bold mark, no empty strings; status
  words distinct, upper case, exact; honesty lines; lint.claims hits and non-hits; status.json; frameworks/de.json
  coverage, DE URLs, German citations; a rendered German report (CE, and NIS2+DORA+GDPR) with lang, both notices,
  translated chips, no placeholders, same facts/words as English, CSV headers; MSP-text lint end to end.

## Suite
`node --test "test/**/*.test.js"`: 643 tests, 637 pass, 5 skipped (LGCR_QA), 1 fail = the engine-vendoring dry run
(expected until the lead re-syncs). Goldens untouched; English output unchanged (no en.json or code edit).

## Left / notes
- Nothing renders frameworks/de.json yet (the foundation's hook): the lead or the framework-render package prints it in
  place of the pack English and narrows `render.lang.frameworkEnglish`. UK GDPR has no German version (EU text only).
- IR 2024/2690 Annex section 13 (physical security, Art 21(2)(c), (e), (i)) is recorded nowhere, matching es.
- Native-speaker review should check: "Vorabbewertung" (pre-assessment), "ERKLÄRT" vs. "SELBSTERKLÄRT", "ALTERND".

## Touched outside my WP
- `status.json`: `de` entry only. Nothing under `src/renderer/`, no engine, pack, golden or en.json change.
