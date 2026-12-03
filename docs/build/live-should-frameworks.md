# Live should-fix: frameworks package (1 Dec 2026)

Items: L13, L17, and the pack texts that still named Ops Portal pages (L9, pack side). Source: `docs/reviews/2026-12-01-live/product-manager.md`, cybersecurity-specialist F3-F7, ux-designer F6, msp-practitioner #8; owner decision Q6 (DORA supersedes NIS2 for a confirmed DORA financial entity, with an MSP override). Synthetic data only; no live run, API or MCP data call; the engine (`src/main/engine/`) was not touched; nothing committed.

## Done, and how each acceptance check is met

### L13: framework recommendations on real profiles
- **DORA supersedes NIS2 (Q6).** `recommend.json` `supersedes`: when DORA is Baseline or Likely required and the client answered Yes to "regulated financial entity", NIS2 moves to Not applicable with "Covered by DORA for this entity (NIS2 Art 4)." and an override line ("… Tick NIS2 to report it as well."). It stays selectable: ticking it is the MSP's override, and since it is not recommended it is never printed as "left out". NIS2 stays recommended for non-financial NIS2 entities and when "regulated financial" is unanswered (finance sector only).
- **Default picks.** `recommend()` returns `defaults`: the lead baseline, then every Likely required, then further baselines (alongside, e.g. NIST CSF), at most 4. A second non-alongside baseline is now **Recommended** ("Cyber Essentials v3.3 is this client's lead baseline, so this second baseline is recommended rather than pre-selected."). The screen pre-ticks `defaults`.
  - Acceptance: the live Contoso profile (IE + GB, finance, large, insurance, NIS2 Yes, regulated financial Yes) gives defaults **CE, DORA, GDPR 32**, CIS IG1 under Recommended, nothing capped. Dunder gives CE, PCI, GDPR 32; Astro E8.
- **"Confirm" only on Possibly applies.** `confirm` is null for every other tier; a settled DORA/NIS2 reason names the MSP's answer ("You said the client is a regulated financial entity, and it operates in the EU: DORA applies."). The screen also only draws Confirm on `tier === 'possible'`.
  - Acceptance: no Confirm after a Yes (Contoso DORA, and an invariant over 12 profiles).
- **Possibly-applies reasons are conditionals.** Every rule has `possibly` ("If the client supplies the US federal government: NIST CSF 2.0 is the common reference."); the screen labels them "Possibly:" instead of "Because:". Generic fallback for a rule without one.
- **Left-out Recommended, no reason.** The screen sends the neutral reason "Also relevant, available on request." (not "Not included: recommended because …") and flags those packs in `wiz.alsoRelevant`; the optional field now says "(optional: prints in the client's report)". Baseline and Likely required keep "Excluded by <MSP>" with a reason. **Report rendering is not in my files**: the "Excluded by <MSP>" label is drawn by `render-html.js`/`model.js`. Handed to report-content in `contracts.md` ("Live should-fix — frameworks"): print entries with that reason (or in `alsoRelevant`, once `report:create` carries it) under a neutral heading with no "Excluded by" label.

### L17: mappings live data shows are wrong
- **Patch capped at IN PART** (cyber F4). New roll-up rule **R5** (`patchAge` gate, `rollup.js`): a patch FAIL with no age signal is `partial` with the reason "updates waiting; age and severity unknown"; any non-pass patch carries the reason. An age signal (`pop.pastWindow` > 0, a future engine field) keeps the FAIL. Never makes a pass; never touches NO EVIDENCE. Pack `gap` texts on CE A6.R3, E8-PO and PCI 6.3.3 say so (C14, C15).
  - Acceptance: Dunder shape (3 of 10, 13 in scope) and Astro shape (0 of 1, 15 in scope) give IN PART on CE A6.R3, E8-PO, PCI 6.3.3, CIS 7.3, with the reason, never PASS; a `pastWindow` breach stays FAIL; the gate off gives the engine's FAIL (parity).
- **Boundary split** (cyber F5). The engine has one `boundary` check, so the split is done in the mapping: CE A4.R1 and PCI 1 now cite host firewall only, PCI 1.2.1 is client-confirmed (attest) (C13). CIS 12.1 keeps `boundary` (its gap says HA and health still count there until the engine splits them). The firmware checks are recorded as `proposedChecks` on CIS 12.1, CE A6.R1 and PCI 6.3.3, and `boundaryPresent` on CE A4.R1 (C13, C14).
  - Acceptance: Dunder shape (boundary 1 of 4, host firewall passing): CE and CE+ A4.R1 and PCI 1 not FAIL, PCI 1.2.1 AWAITING ATTESTATION; no CE row cites `boundary`.
- **Assets** (cyber F3, F6). CIS 1.2 already cites `assets` (tested). CIS 1.1 and PCI 12.5.1 become client-confirmed with `assets` as supporting evidence; PCI 12 cites training only (C16). CE A2.R1 already carries `assets` as supporting; CE (and CE+) A8.R1 gains `context: ["assets"]` (new schema field, never scored) and its gap names it (C17).
  - Acceptance: Dunder shape (13 of 40 managed): CIS 1.2 FAIL; CIS 1.1, PCI 12.5.1 AWAITING ATTESTATION; PCI 12 not FAIL.
- Every remap is logged in `pack.json` corrections and `packs/CHANGELOG.md` (C13-C17, R5).

### Pack texts naming Ops Portal pages
- `PLAIN` rewrites in `scripts/build-packs.js` for every occurrence in the vendored catalogues: "(Identity & access "Admins without MFA")" (13 rows), "Customer stack page" (CE A2.R2, POPIA s17), "Dark web findings on Identity & access", "Network & firmware" (CSF PR.IR-03), HIPAA 164.312(a)(2)(i), INS-17, POPIA s16 and s20. Logged as C12 by the build.
- `LINT` now includes `OPS_PAGE_NAMES` (the same pattern as `editions.OPS_PAGES`), so the build throws if a page name comes back. Packs regenerated; `node scripts/build-packs.js --check`: 0 differ.

## Tests
- New `test/live-should-frameworks.test.js` (12 tests): L13 Contoso picks and NIS2 cover; NIS2 cover only for a confirmed DORA entity; default-pick order and cap; Confirm only on possible + conditional reasons (12-profile invariant, every rule has `possibly`); S4 screen for Contoso (pre-ticks, cover line, no Confirm after a Yes, neutral line and flag on Continue); S4 override (tick NIS2, typed reason clears the flag); L17 patch cap (Dunder and Astro shapes, both editions print IN PART); age signal / partial / gate off; boundary remap (Dunder 1 of 4); assets remap and A8 context; corrections and CHANGELOG logged, packs match a fresh build; no page names in any shipped pack, lint rejects one, same list as the report scrub.
- Updated `test/recommend.test.js` (IE Finance: NIS2 now covered by DORA, no Confirm on DORA).

## Suite result
`node --test "test/**/*.test.js"`: 434 tests, 423 pass, 9 fail, 2 skipped.
- 6 golden failures (`test/golden/golden.test.js`): expected, not regenerated. Diffs I cause (roll-up goldens):
  - northwind, mfa-46-of-47, backup-2019 (patch FAIL in these): ce and ce-plus A4.R1 fail → partial (checks hostFw, boundary → hostFw) and A6.R3 fail → partial; cis-ig1 1.1 fail → awaiting, 7.3 fail → partial; dora Art 9(4)(f) fail → partial; ins INS-07 fail → partial; pci 1 fail → partial (checks → hostFw), 1.2.1 fail → awaiting (checks → []), 6 and 6.3.3 fail → partial, 12 fail → partial (checks → training), 12.5.1 fail → awaiting; the `patch` check itself fail → partial; framework counts move accordingly.
  - empty-env, all-errored, stale-91d: checks lists change on ce/ce-plus A4.R1, pci 1, 1.2.1, 12; cis-ig1 1.1 and pci 1.2.1, 12.5.1 na → awaiting.
  - `model.json` goldens: the patch check's status/word, findings and plan order follow; other packages' changes move them too.
- 1 `core-vendored` dry run (engine vs Ops Portal): engine package, not mine.
- 2 `renderer-screens`: S5 expects "Report on: CE (lead), GDPR32" (collect.js now prints pack names, L14, another package); S10 "tested 1 day ago" is date-dependent. Neither touches my files.

## Deferred / unverified
- **Engine (for collect-engine):** split `boundary` into firmware/support (`fwFirmwareSupport`, `fwFirmwareCurrent`) and health, plus `boundaryPresent`; a patch age signal `pop.pastWindow`. Until then CIS 12.1 still counts HA/health findings, CE A6.R1 / PCI 6.3.3 don't score firmware, and every patch FAIL is capped.
- Other rows citing `boundary` (CSF PR.IR-01, DORA Art 9(4)(b), INS-13, ISO 8.20, POPIA 19(2)(b)) and inventory rows citing `assets` (CSF ID.AM-01, DORA Art 8(4), HIPAA 164.310(d)(2)(iii), ISO 5.9, NIS2 21(2)(i)) are unchanged: the review named CE/PCI/CIS only; the specialist should confirm the same logic for these.
- **For report-content:** neutral printing of `alsoRelevant` frameworks (and passing `alsoRelevant` through `collect.js` → `report:create` → draft); the patch reason in the check's evidence line; A8.R1 `context` population beside the row.
- Not verified on live output (no re-run allowed): the lead's re-run should show Contoso S4 with CE, DORA, GDPR 32 ticked and CIS under Recommended, and Dunder CE A4.R1 not FAIL.
- Wording ("Possibly:", the override line, the second-baseline sentence, the conditionals) is mine, not reviewed by the ux-designer.
- The US-federal question is still asked for non-US clients (ux 30 Nov #10); its reasons are now conditionals.

## Touched outside my package
- `src/main/report/rollup.js`: gate `patchAge` (R5), `WHY.patchAge`, `pastWindow()`; header comment (R5 is the one rule that moves a FAIL).
- `test/parity.test.js`: OFF gains `patchAge: false`; R5 allowed in the "logged rule" test; C13/C16 remapped rows exempt from the status match (checked in my test file).
- `test/live-engine-truth.test.js` (L1 sprawl, L1(e)) and `test/live-fix-report.test.js` (L3 Dunder): patch now `partial` with `was: 'fail'` (behaviour deliberately changed by R5).
- `src/main/packs/CHANGELOG.md` (mine by package, listed for the lead): R5 row; "Live should-fix" section.
- `docs/build/contracts.md`: "Live should-fix — frameworks".
