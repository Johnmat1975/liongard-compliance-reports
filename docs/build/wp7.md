# WP7 — New content: GDPR / UK GDPR Article 32 and Cyber Essentials Plus mode (D6)

Author: cybersecurity-specialist (build phase). Date: 30 Nov 2026.

## Built (files)
- `src/main/packs/gdpr32/pack.json`, `controls.json` — GDPR / UK GDPR Art 32 plus the breach duties in Arts 33 and 34. 8 rows: **0 full, 3 partial, 5 attest** (spec estimate was ~7 rows 0/3/4; Arts 33 and 34 are kept as two rows because they are two duties with different triggers). Partial rows cite technical LCCs: 32(1)(a) EP-07 (disk encryption); 32(1)(b) ID-01, ID-02, ID-07, EP-02, EP-04, EP-05; 32(1)(c) BK-01. Attest rows cite governance LCCs (GV-08; GV-01 + GV-07; GV-02; GV-12 + GV-03; GV-12). `strict: []` (risk-based, not "all"). Art 32(3) is named in scope, not scored (not a requirement). UK/EU differences named on the rows (32(4) "domestic law"; Art 33 regulator "the Commission" after the 30 Sep 2026 UK amendments).
- `src/main/packs/ce-plus/pack.json`, `controls.json` — CE+ mode as an overlay (`mode.of: "ce"`): the 37 CE rows byte-identical, plus 6 assessor-test rows rated `not_assessed`, `assessorTest: true`, `lccs: []`: `TS.Scope` (Before you begin: scope/segregation/sample), `TC1` remote vulnerability assessment, `TC2` authenticated patch scan, `TC3` malware protection (3.1.1/3.1.2/3.1.3/3.2), `TC4` MFA configuration, `TC5` account separation. Each names the related Liongard pre-check row. Scope line adds "The CE+ technical audit tests are carried out by the Certification Body." (specialist §6).
- `src/main/packs/CHANGELOG.md` — "2026.12 · WP7 new content" section with the **row-by-row source check** (51 rows, all Verified) and the sources read; "Not yet shipped" note updated.
- `test/packs-new.test.js` — 18 tests (below).
- `docs/build/contracts.md` — WP7 section (pack conventions for WP6/WP8/WP9).

The CE+ controls were produced by copying `packs/ce/controls.json` and appending the test rows (one-off script, not kept: if the CE pack is regenerated, re-copy its 37 rows; the test names the drift).

## Source check (D6 gate) — done
Primary texts read on 30 Nov 2026: legislation.gov.uk UK GDPR Arts 32/33/34 (revised) and the EU text as adopted (Arts 32, 33); ICO "A guide to data security"; NCSC CE Requirements for IT Infrastructure v3.3 (full text); NCSC CE+ Test Specification v3.2 (full text). EUR-Lex refused automated fetches, so EU wording was verified via legislation.gov.uk's "as adopted" copy; the EUR-Lex ELI link stays as the official citation. **Unverified / Inferred, recorded:** (1) whether a v3.3-aligned CE+ test spec will replace v3.2 (NCSC lists v3.2 as current beside v3.3); (2) "the Commission" in revised UK Art 33 = the Information Commission (inferred from DUAA 2025); (3) the LCC choice for 32(1)(b) is a mapping, not text (Art 32 lists no controls). None of these changes a row's rating, so both packs ship (gate passed).

## Acceptance (spec WP7 row)
- Every row has id, name, summary, rating, `lccs` (only existing LCCs; no raw check keys), `tested`, `gap`, and a source with an allow-listed official URL — tested.
- Row-by-row source check recorded in `packs/CHANGELOG.md` — tested (every row of both packs has a `| pack | row | Verified/Unverified |` line; Unverified must be attest/not_assessed).
- Recommender goldens for UK and EU profiles — tested: UK general (CE baseline, GDPR 32 required + ready + "3 of 8 provisions", CE+ not applicable), UK legal / public-sector supplier / CE+ target (CE+ recommended, ready, "of 43 requirements and CE+ test cases"), UK healthcare, IE and DE (CIS baseline, GDPR 32 required, CE+ n/a), DE retail with cards (PCI + GDPR 32), US (GDPR 32 n/a), countries unsure (GDPR 32 Possibly applies + Confirm).
- Honesty: attest rows cite only governance LCCs (never a technical pass); CE+ test rows are not_assessed with no evidence and never add to N; CE+ is unavailable whenever CE is; CE+ rows equal CE rows so statuses match (AC-11).
- `recommend.json`: unchanged. WP5 had already added the gdpr32 and ce-plus rules matching the spec matrix; I found nothing to add that the profile questions can express (e.g. GDPR Art 3(2) extraterritorial reach has no profile question).

## Tests and suite result
`test/packs-new.test.js`: 18 tests. Full suite `npm test`: **123 pass, 0 fail**. `node scripts/build-packs.js --check`: 0 differences.

## Left / deferred
- WP6 roll-up must expand `lccs` to checks and treat `assessorTest` rows as Not assessed (see contracts.md). Not testable here until `rollup.js` exists.
- Recheck at `reviewBy` (2027-06-01): a new CE+ test spec; UK GDPR amendments from DUAA commencement; ICO guidance rewrite.
- CE pack owner (no change made): A6.R4 and A7.R9 are the pack's own splits of a single NCSC sentence; consider saying so in their `source`.

## Touched outside my WP
- `test/packs.test.js` (WP5): its WP5-era assertions said gdpr32/ce-plus were "not-yet" and that only the 11 legacy packs load. Updated minimally: pack list includes the WP7 ids; the size table filters legacy packs; the Unavailable-case count is "all packs minus CE and its CE+ overlay"; the not-yet example uses `cmmc-l1`.
- `test/recommend.test.js` (WP5): same reason. gdpr32/ce-plus now `ready`; the AC-06 expected-N formula uses `R.rowCapabilities` so it covers `lccs` rows; the "no coverage for unshipped packs" example uses `soc2`; `profile:coverage` returns gdpr32; due-for-review count uses the loaded pack count.
- `docs/build/contracts.md`: WP7 section appended.
