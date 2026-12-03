# i18n — translate-es (Spanish) (1 Dec 2026)

## What I built (files)
- `src/main/report/i18n/es.json`: all 827 en.json keys. The Spanish is formal (usted) and written for an MSP's client reading a technical pre-assessment. Terms follow INCIBE / CCN-CERT usage: cortafuegos, autenticación multifactor, copias de seguridad, concienciación, suplantación, parches, evidencias. Every key keeps its placeholders, `**bold**` marks and list lengths. Plurals use `one`/`other`, and CLDR `many` falls back to `other`. `paper.*` stays English (app UI, per the foundation contract), as do `lint.message.*` and pure-placeholder keys.
- Status words (labels only; class and glyph come from the English word): PASS **SUPERADO**, IN PART **PARCIAL**, FAIL **NO SUPERADO**, RISK ACCEPTED **RIESGO ACEPTADO**, ATTESTED **DECLARADO**, AWAITING ATTESTATION **PENDIENTE DE DECLARACIÓN**, NOT ASSESSED **NO EVALUADO**, NO EVIDENCE **SIN EVIDENCIAS**, AGING **ENVEJECIDA**, STALE **DESACTUALIZADA**. All are distinct and in capitals.
- The honesty lines are translated faithfully. "No es una certificación." The not-a-certification rest line keeps "Report on Compliance (informe de cumplimiento)". Attestations "nunca cuentan como superados". The notice reads "Traducción automática, aún no revisada.", with "La edición en inglés es la de referencia".
- `lint.claims` (es): 10 regexp sources, compiled `giu`, with Unicode letter boundaries instead of `\b`. They cover certificado/a(s), acreditado, homologado, conforme(s), conformidad con, declaración de conformidad, en pleno cumplimiento, cumplimiento garantizado/total, cumple con la norma/normativa/RGPD/ENS/NIS2/DORA/PCI DSS, supera(ó) la auditoría, aprobado por el auditor/regulador/INCIBE/CCN/AEPD, listo para auditoría, garantiza(mos), garantía, totalmente / 100 % seguro, a prueba de balas, infalible, invulnerable, asegurable, apto para el ciberseguro, cumple la póliza, Informe de Cumplimiento, Certificado/Declaración de Cumplimiento, Declaración de Aplicabilidad (not after "para su"), Cuestionario de Autoevaluación, informe de auditoría, nivel de aseguramiento, otorgado/galardonado. Bare "certificación" is not flagged, so "certificación pendiente de un evaluador" passes.
- `src/main/report/i18n/frameworks/es.json`: official EUR-Lex Spanish, keyed by pack and row ID, with a `url` on every row.
  - NIS2: Art 21(2)(a)-(j), plus the Annex headings of Implementing Regulation 2024/2690 per point.
  - DORA: Arts 5-15 headings, the Art 8(1)/(4)/(7), 9(2)/(3)/(4)(a)-(f) and 13(6) texts, and the RTS 2024/1774 article headings.
  - GDPR: Art 32(1)(a)-(d), (2) and (4), Arts 33 and 34, and the Art 32 group heading.
  - All 39 pack rows (10 + 21 + 8) have an official counterpart, so none is omitted. UK GDPR has no Spanish version and stays English.
- `status.json` `es`: `{ reviewed:false, machine:true, reviewer:null, date:null, drafted:"2026-12-01" }`. This is my entry only.
- `test/i18n-es.test.js` (6 tests) checks:
  - every key, kind, placeholder, plural form and bold mark, with no empty strings;
  - the status words;
  - the honesty lines;
  - the claim phrases (26 should flag, 6 neutral);
  - the review state;
  - that every framework row is a real pack row with a EUR-Lex ES URL.

## Verification of the official text
- EUR-Lex HTML (`eur-lex.europa.eu`) now sits behind an AWS WAF bot challenge (HTTP 202 `x-amzn-waf-action: challenge`). I did not bypass it.
- I fetched the same Official Journal documents from the Publications Office Cellar instead (`publications.europa.eu/resource/celex/<CELEX>`, `Accept-Language: es`): L_2022333ES (NIS2, DORA), L_2016119ES (GDPR), L_202401774ES, L_202402690ES.
- Every one of the 164 strings in `frameworks/es.json` (headings, names, texts, leads, Annex headings) matches the official text verbatim. The only differences in 2 DORA texts were spaces left where italic tags were stripped. All 26 RTS headings match.
- Titles are in citation form ("Reglamento Delegado (UE) 2024/1774 de la Comisión, de 13 de marzo de 2024"); the OJ prints them in capitals.
- The row URLs keep the EUR-Lex `legal-content/ES` form (the canonical public link).

## Tests and suite
- `node --test test/i18n-es.test.js`: 6/6 pass.
- `node --test "test/**/*.test.js"`: 616 tests, 610 pass, 5 skipped (LGCR_QA), 1 fail. The failure is the engine-vendoring dry run (expected until the lead re-syncs).
- No golden changed, and the English output is untouched.

## Left / deferred
- A native Spanish speaker must review es.json and frameworks/es.json, then set `reviewed:true`, `reviewer` and `date`.
- Rendering `frameworks/es.json` in place of the pack English (and narrowing `render.lang.frameworkEnglish`) is the framework-render package's job. Until then a Spanish report prints framework text in English, which the line says.

## Touched outside my WP
- `status.json` (my `es` entry only; additive). Nothing under `src/renderer/`, no engine, pack or golden file.
