# CMMC Level 1 and SOC 2 readiness packs (4 Dec 2026)

Owner request: "build CMMC Level 1 and SOC 2". Both were v0.2 placeholders in `recommend.json` (`pack: null`, shown as "Not available yet"). They now ship as data-only framework packs, written like `gdpr32` (hand-written content; `build-packs.js` doesn't touch them).

## Packs
- **`cmmc-l1`, CMMC Level 1:** 15 requirements, the FAR 52.204-21(b)(1)(i)-(xv) basic safeguarding requirements, with the CMMC IDs (AC.L1-b.1.i … SI.L1-b.1.xv) and the NIST SP 800-171 r2 references from 32 CFR 170.15 Table 2. PE.L1-b.1.ix maps to three NIST requirements.
  - **Ratings (after the 4 Dec review):** 6 partial, 2 attest (physical access, GV-09), 7 not assessed.
  - **MFA is deliberately not mapped:** Level 1 doesn't require it, so an MFA gap must not fail a CMMC requirement.
  - **Wording:** the lead and the result vocabulary say every requirement must be MET, with no partial result and no plan of action (170.15(a)(1), 170.21(a)(1)).
  - **Scope:** names FCI scoping as the contractor's call, says this is not an SPRS entry or affirmation, and notes that GCC High can't be inspected.
- **`soc2`, SOC 2 readiness (Security):** the 33 Common Criteria CC1.1 to CC9.2.
  - **Ratings (after the 4 Dec review):** 10 partial, 17 attest (governance LCCs), 6 not assessed.
  - **Licensing:** criterion names are paraphrased; the AICPA text is licensed and not reproduced, and a disclaimer says so.
  - **Banner:** the AICPA published exposure drafts of proposed 2027 criteria on 16 Nov 2026, so numbering may change.
  - **Scope:** readiness only. The client describes its system and sets the boundary. Evidence is point-in-time, not Type 2 operating effectiveness. Security category only.
  - **MFA rows** CC6.1 and CC6.6 carry the MFA-registration caveat (M6).
- **Source:** `scripts/new-packs-cmmc-soc2.js` writes both packs; edit it and re-run it to change them.
- **Source check:** recorded row by row in `src/main/packs/CHANGELOG.md`.
  - **CMMC:** read on the eCFR, both FAR 52.204-21 and 32 CFR 170, via its API because the web pages refuse automated reads. The DoD CIO Assessment Guide could not be read (403), so its short titles aren't used.
  - **SOC 2:** the AICPA PDF needs a login, so the IDs and topics were checked against secondary listings. The CHANGELOG says this.

## Wiring
- `recommend.json`: both frameworks point at their packs. The existing rules are unchanged:
  - `usFederalSupplier: yes` makes CMMC L1 required;
  - a SOC 2 certification target makes SOC 2 recommended.
- `validate.js`: `www.aicpa-cima.com` is an allowed source host.
- i18n: `pack.cmmc-l1.notOfficial` and `pack.soc2.notOfficial` in all nine languages (machine-drafted, like the rest). Other pack text prints in English, as for the other packs.

## Tests
- `test/packs-cmmc-soc2.test.js` (new) checks:
  - the CMMC IDs and roman numerals, the NIST references, and that no MFA mapping is used;
  - the 33 SOC 2 IDs and the banner;
  - every row's fields, an allow-listed source, and a rating consistent with its common controls (attest → governance; partial → technical; not assessed → none);
  - the CHANGELOG lines;
  - the recommender tiers;
  - built reports in three scenarios: no pass without evidence, no single percentage, the notOfficial line printed.
- Updated for 15 packs:
  - `fw-pack-data` (views, owners, C18 exemption);
  - `fw-qa-guardrails` (sweep sets);
  - `packs` (GLBA is now the "not yet" example);
  - `recommend` (SOC 2 and CMMC ready, GLBA planned);
  - `golden` (count, plus 12 new golden files reviewed: nothing passes without evidence, attest rows await attestation).
- `fw-render.smoke`: a CMMC and SOC 2 set was added (24 PDFs). All of them print cleanly in Electron.
- Live runs (`.qa/live/run.js`, internal test environments only) with a US defence profile (federal supplier, SOC 2 target): every run passes and scans clean, and every evidence-annex list adds up to its check's count. One run found a near-empty page in the existing CIS technical PDF (a short sources table spilling over), since fixed.

## Left
- A native-speaker review of the two translated lines.
- A recheck of SOC 2 numbering when the 2027 criteria are final, and of CMMC at `reviewBy` (2027-06-01).
- (Done) The CIS technical PDF page-break issue found in a live run.

## Specialist review (4 Dec 2026)
`docs/reviews/2026-12-04-cmmc-soc2/cybersecurity-specialist.md` (internal): both packs are "on point with fixes", with 4 Must, 18 Should and 13 Nice-to-have findings. Every Must and Should is applied, except the two engine-level parts, which are still open: the IN PART split (F1; the pack wording fix is applied) and the firewall-only boundary check (F11; the wording is applied). F22, the evidence-date mismatch, is also still open. The full list is in `src/main/packs/CHANGELOG.md` under "Review corrections".

Rating changes:
- CMMC SI.L1-b.1.xiv and IA.L1-b.1.v are now not assessed;
- SOC 2 CC1.1 is now not assessed;
- SOC 2 CC3.4 is attested through GV-01;
- SOC 2 CC6.6 no longer cites DMARC.

Other changes:
- Every not-assessed row now has an `outside` block.
- The recommender has a new question, `dodSupplierFci` (CMMC required for DoD contracts with FCI; a plain federal supplier gets CMMC recommended).
- The coverage tile now reads "need evidence from another source".
- The SOC 2 2027 banner is corrected and also printed on the results page (`report.bannerInResults`).

Re-run after the fixes: the internal live run passes with a clean scan (CMMC tests part of 6 of 15 requirements, SOC 2 part of 10 of 33); the PDF smokes pass.
