# i18n — translate-fr (French, 1 Dec 2026)

## What I built (files)
- `src/main/report/i18n/fr.json` (new): every key en.json has (774 incl. `_about`), formal register (vous), for an MSP's
  client reading a cyber security pre-assessment. Placeholders, plural forms (CLDR `one`/`other`; French `one` covers 0
  and 1, `many` falls back to `other`), list lengths and `**bold**` marks identical to en.json. French typography: no-break
  space before `:`, narrow no-break space before `; ? !`, guillemets « » (not applied inside `lint.claims`).
- `src/main/report/i18n/frameworks/fr.json` (new): official French text from the Official Journal for every `nis2`
  (10 rows, with IR 2024/2690 Annex headings), `dora` (21 rows + RTS 2024/1774 Art 2-27 headings) and `gdpr32` (8 rows +
  group `32`) row. Same shape as `frameworks/es.json` (`article`, `ref`, `name`, `text`, `lead`, `annex`, `url`,
  `annexUrl`); NIS2 rows also carry the official `lead` of Art 21(2). Group `33` (our own grouping) is omitted, so it stays English.
  Extracted programmatically from the downloaded texts (verbatim, the OJ's own apostrophes and «»), not retyped.
- `src/main/report/i18n/status.json`: `fr` gained `"machine": true, "drafted": "2026-12-01"` (still `reviewed:false`).
- `test/i18n-fr.test.js` (new, 7 tests).

## Source retrieval (honest note)
`eur-lex.europa.eu/legal-content/FR/TXT/HTML/?uri=…` answers scripted requests with an empty HTTP 202 (bot challenge).
The same Official Journal documents were fetched from the Publications Office cellar
(`publications.europa.eu/resource/celex/<CELEX>`, French manifestation: `L_2022333FR…` NIS2 and DORA,
`L_202402690FR` IR, `L_202401774FR` RTS, `L_2016119FR` GDPR), which is what EUR-Lex renders. `url`/`sources` give the
EUR-Lex FR address of each document (CELEX 32022L2555, 32024R2690, 32022R2554, 32024R1774, 32016R0679). GDPR Arts 32-34
were compared with the consolidated text 02016R0679-20160504 (corrigenda included): identical. A reviewer can open each
EUR-Lex URL in a browser to confirm. `ref` strings are built in the OJ's citation style ("Article 21, paragraphe 2, point a)").

## Terminology (ANSSI usage; ISO/IEC 27001 French)
control mesure (de sécurité) · check vérification · evidence preuves / éléments de preuve · attestation déclaration (to
keep it apart from "attestation de conformité") · finding constat · remediation remédiation · assessor évaluateur ·
Certification Body organisme de certification · Statement of Applicability déclaration d'applicabilité · MFA (authentification
multifacteur) · endpoint terminal · host firewall pare-feu local · phishing hameçonnage · ransomware rançongiciel ·
spoofing usurpation · leaver ancien collaborateur · break-glass compte d'urgence (bris de glace) · draft PROJET · scope périmètre.

## Status words (exact meaning; label only, class/glyph from the English word)
PASS RÉUSSI · IN PART PARTIEL · FAIL ÉCHEC · RISK ACCEPTED RISQUE ACCEPTÉ · ATTESTED DÉCLARÉ · AWAITING ATTESTATION EN
ATTENTE DE DÉCLARATION · NOT ASSESSED NON ÉVALUÉ · NO EVIDENCE AUCUNE PREUVE · AGING VIEILLISSANT · STALE OBSOLÈTE.
"CONFORME" was deliberately NOT used for PASS (it is a forbidden claim word). Sentences that quote a status use these words
(model.recency, model.backup, methodRules, statementsText, notReadText, passMeans).

## Honesty lines
"Ceci n'est pas une certification." and the basis/notCertification sentences name every excluded form ("ni une
certification, ni une opinion d'audit, ni un rapport de conformité (Report on Compliance), ni un rapport SOC, ni une
attestation de conformité (attestation of compliance)"), English form names kept in brackets. "never a pass" → "ne comptent
jamais comme réussies"; "Not a technical pass" → "Pas une réussite technique". Machine notice: "Traduction automatique, non
encore relue." Pack `notOfficial` lines are framework text and stay English.

## lint.claims (fr)
One combined pattern with accent-safe boundaries (`(?<![\p{L}\p{N}_])…(?![\p{L}\p{N}_])`, never `\b`): conforme(s)
(not after "non"), conformité atteinte/garantie/…, en conformité avec, mise en conformité achevée, certifié/certifier…,
certification obtenue/délivrée, accrédité, agréé, homologué, labellisé, qualifié par l'ANSSI/PASSI/SecNumCloud,
approuvé/validé par l'auditeur/ANSSI/CNIL/assureur…, répond/satisfait/respecte/remplit … norme/exigences/RGPD/NIS 2/DORA/
PCI DSS/ISO 27001, en règle avec, a réussi/passé/validé l'audit, audit réussi, prêt pour l'audit, garanti(e)/garantissons,
totalement/100 % sécurisé, infaillible, inviolable, à toute épreuve, assurable(s), éligible à la cyberassurance; plus the
forms: rapport/attestation/déclaration/certificat de conformité, déclaration d'applicabilité (unless "pour votre …"),
questionnaire d'auto-évaluation, plan d'action de préparation, décerné/primé/lauréat/récompensé, rapport d'audit,
niveau/notation d'assurance. Not flagged: "certification" alone, "non conforme", "authentification".

## Tests and suite
`node --test "test/**/*.test.js"`: 650 tests, 644 pass, 5 skipped (LGCR_QA), 1 fail = the engine-vendoring dry run
(`core-vendored.test.js`, expected until the lead re-syncs). Goldens untouched and passing; no code changed, so English
output is unchanged.

## Left / notes
- Machine-drafted: needs a native reviewer (set `reviewed:true`, `reviewer`, `date` in status.json).
- `frameworks/fr.json` is data only: nothing reads `frameworks/*.json` yet (the lead's integration). Until then framework
  text prints in English and the `.rpt-fwenglish` line says so.
- Some pack-derived words stay English inside French sentences (e.g. "Comptabilisé en measures", grid nouns), because
  they come from pack data, not en.json.
- Dates the foundation prints as ISO (provenance, "texte en vigueur au 2026-04") are its formatting, not the locale file.

## Touched outside my package
- `test/i18n.test.js` line 115 (foundation's test): the "bad language" list contained `'fr'`, which is now a real locale;
  replaced it with `'qq'` (one token). No other change.
- `status.json`: `fr` entry only. Nothing under `src/renderer/`, no code, engine, pack or golden.
