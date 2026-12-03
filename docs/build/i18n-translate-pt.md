# i18n — translate-pt (1 Dec 2026)

Portuguese report output: European Portuguese (pt-PT, Acordo Ortográfico 1990), Brazilian variants recorded. App UI stays English.

## Files
- `src/main/report/i18n/pt.json`: every en.json key (773 + `_about`), same `{params}`, `**bold**` marks, list lengths and
  plural forms (CLDR pt: `one`/`other`, `many` falls back). Terminology follows CNCS and the official PT texts of the
  Diretiva SRI 2 (NIS2), DORA and RGPD (controlo, referencial, evidências, atestação, cópia de segurança, cifragem,
  utilizador, início de sessão, prestador). `_about` lists the pt-BR variants where terms differ (controle, usuário,
  registro, arquivo, equipe, treinamento, conscientização, provedor, aceito, aguardando, detecção). `pt-BR` resolves to
  this file (index.js `codeOf`); no separate pt-BR file.
- `src/main/report/i18n/frameworks/pt.json`: official EUR-Lex PT text for all 10 nis2, 21 dora and 8 gdpr32 rows
  (`ref` official citation, `heading` official article heading, `name` official point title or `text` the official
  paragraph, `annex` = Implementing Reg. 2024/2690 Annex section headings, `rts` = Delegated Reg. 2024/1774 article
  headings, `url` per row and per act). Our own paraphrases (summary/tested/gap) are not included and stay English.
- `src/main/report/i18n/status.json` `pt`: `{ reviewed:false, machine:true, reviewer:null, date:null, drafted:"2026-12-01" }`.
- `test/i18n-pt.test.js` (6 tests).

## Status words (labels only; class/glyph/pattern come from the English word)
PASS PASSA · IN PART EM PARTE · FAIL FALHA · RISK ACCEPTED RISCO ACEITE · ATTESTED ATESTADO · AWAITING ATTESTATION
A AGUARDAR ATESTAÇÃO · NOT ASSESSED NÃO AVALIADO · NO EVIDENCE SEM EVIDÊNCIAS · AGING A ENVELHECER · STALE DESATUALIZADAS
(the modifiers agree with "evidências": "SEM EVIDÊNCIAS · DESATUALIZADAS"). "Never a pass" = "nunca constitui/conta como
aprovação"; "Not a certification" = "Não é uma certificação"; the not-a-certification list is translated in full and keeps
"Relatório de Conformidade (Report on Compliance)".

## Claim linter (`lint.claims`, pt)
16 patterns, Unicode letter boundaries instead of `\b`: em (plena) conformidade / conforme(s) / conformidade garantida;
certificado/certificamos/acreditado/homologado; aprovado na/pela auditoria/certificação; cumpre/satisfaz/atende/respeita
a norma/os requisitos/RGPD/LGPD/DORA/SRI 2; compatível/alinhado com RGPD/LGPD/ISO 27001/...; passou/superou a auditoria;
pronto para auditoria, relatório de auditoria; garantido/garantimos/100% seguro/à prova de bala/risco zero; segurável/
elegível para seguro/aceite pela seguradora; galardoado; nível de garantia/selo de conformidade; Relatório/Declaração/
Atestado de Conformidade; Declaração de Aplicabilidade (not after "contributo/entrada para a sua"); Questionário de
Autoavaliação. Neutral text (certificação pendente, garantia do fabricante, conforme indicado, aprovada pelo gestor) passes.

## Verification
- Framework text: every heading/name/text/annex/rts string was checked verbatim (case-sensitive, after normalising the OJ's
  superscript ".º" markup) against the PT Official Journal acts served by the Publications Office
  (`publications.europa.eu/resource/celex/<CELEX>`, `Accept-Language: por`; EUR-Lex HTML pages sit behind a bot
  challenge). Fixed this run: capitalisation restored to the OJ's own form; per-row `url` added.
- A pt report rendered from the synthetic Northwind data (nis2, dora, gdpr32, ce): `<html lang="pt" dir="ltr">`,
  machine-translated notice in pt + English, PT status words, PT CSV headers, 0 lint warnings.
- Suite: `node --test "test/**/*.test.js"`: 635 tests, 629 pass, 5 skipped, 1 fail = engine-vendoring dry run (expected).
  Goldens untouched.

## Left / for the lead
- Nothing renders `frameworks/pt.json` yet (no consumer; the sibling packages used different shapes: es `article`,
  it `packs.*`, nl `instrument`). The lead should pick one shape; pt uses `{ act, url, rows: { id: { ref, heading, name|text,
  annex?|rts?, url } } }`. Until wired, `render.lang.frameworkEnglish` correctly says all framework text is English.
- UK GDPR has no official PT text: a UK client keeps the pack's English (note in `gdpr32.note`).
- Native review: a pt-PT speaker should sign off in `status.json`; pt-BR clients may prefer a later `pt-BR` overlay.

## Touched outside my WP
- None. (`status.json` pt entry was already present with `machine:true`; left as is.)
