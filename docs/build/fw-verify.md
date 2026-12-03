# fw-verify: S26 source verification (cybersecurity-specialist)

Date: 1 Dec 2026. Package: `verify`. Output: `docs/research/2026-12-01-sample-reports/verification.md`.

## What was done
Opened the primary sources the spec lists as unopened and checked the references to be printed:
- **CE / CE+**: Danzell v16 question numbers for all 37 A2–A8 rows (36 confirmed; A7.R9 has no matching question), the automatic-fail list (A6.4, A6.5, A7.15, A7.16, A7.17), and the CE+ v3.2 preparation items for TS.Scope and TC1–TC5. IASME's own PDF refused the download (403). The numbers come from two independent verbatim CB-hosted copies of IASME's v16 booklet, and IASME's page confirms Danzell (27 Apr 2026) is current. Label-to-question pairs were checked by page position because the PDF text layer scrambles some labels.
- **NIS2**: Annex sections of 2024/2690 checked against the OJ on EUR-Lex. All 10 rows confirmed, and each Annex heading names its Art 21(2) point. (j) is only Annex-backed for MFA (11.6/11.7).
- **E8**: the ASD assessment process guide has **seven** outcomes, including Not implemented and Not applicable. It also gives the level rule, evidence-quality terms and exceptions (one year at most). The ASD Essentials banner facts are confirmed (transition guide 15 Oct 2026; ratings don't carry over). The ML1 text for all 8 rows was checked: 5 rows need wording fixes (PA, PO, MFA, RAP, RB; RAP's "privileged service accounts" exception is wrong).
- **CSF**: 62 of 66 row names are verbatim in CSWP 29. ID.AM-03, ID.IM-02, PR.AA-05 and PR.AT-02 are shortened.
- **DORA**: an RTS 2024/1774 article for every row. The basis is marked explicit (the RTS cites the DORA provision) or title-match (our mapping). Art 5, 13 and 13(6) have no Title II article.
- **GDPR**: the ICO outcomes A.1–D.2 are confirmed. Every row link is our own mapping. The page is under DUAA review.
- **HIPAA**: all 35 R/A labels match the eCFR. Nine rows are standards, which the pack stores as `R`; they should badge "Standard".

## Corrections to earlier research notes
- `uk-ce.md` §2b had A7.3 as the unique-credentials question (it's A7.2) and A8.2/A8.3 reversed (A8.2 is updates and blocking, A8.3 is websites).
- `cis-e8.md` listed five ASD outcomes; there are seven.
- The S12 marker "a No here is automatic fail" is exact for A6.4, A6.5, A7.16 and A7.17. A7.15 fails differently, so A7.R4's marker should be worded more generally.

## Acceptance (S26)
The spec's acceptance check is "each item ticked in CHANGELOG.md with the source opened". `packs/CHANGELOG.md` belongs to pack-data, so I did not edit it. pack-data should tick each item against the V-numbers in verification.md §0. The brief said "No code changes", so this package adds no test. The checks are recorded per row in verification.md, ready for pack-data's tests to assert on.

## Contracts
No new contract fields, so nothing was added to `contracts.md`.

## Tests
`node --test "test/**/*.test.js"`: 465 tests, 461 pass, 1 fail. The failure is the known engine-vendoring "dry run against the real Ops Portal" test, which the brief says to ignore. No goldens changed and no golden diffs were caused.

## Touched outside my WP
None. No reads of userData, no Liongard API or MCP calls. The scratch downloads are in the session scratchpad only.
