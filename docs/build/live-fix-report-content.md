# Live fixes: report-content package (1 Dec 2026)

Items: L3, L6 (report side), L9, L4 (report side), L8's Appendix C wording, L5 print side. Source: `docs/reviews/2026-12-01-live/product-manager.md`, owner decisions Q1, Q2, Q4, Q5. Synthetic data only; no live run, API or MCP data call; nothing committed.

## Done, and how each acceptance check is met

**L3: unread in-scope items (Q5: any unread item caps PASS at IN PART).**
- `rollup.js` gate `coverage` (R4, logged in `packs/CHANGELOG.md`): `unreadItems = max(inScope − evaluated, pop.noData)`. A PASS becomes IN PART with the reason "not every device could be read" (noun from the unit: device / account / person / firewall / domain / backup system / item). FAIL and IN PART keep their status. Under a STRICT rule a capped check stays IN PART (unknown is not a failure, L5); a gap in what was read still fails it (R1).
- The printed population (`model.population`, the client count line, the technical evidence line, Key findings, control rows, gap CSV) reads "10 of 10 checked pass; 3 of 13 managed endpoints could not be read". Fact `check.<k>.unread`.
- Acceptance: invariant test over every synthetic scenario plus four live shapes (Dunder hostFw/patch/stale, Contoso training, Astro patch): wherever `evaluated < inScope` the model, the client and technical evidence and the rendered HTML name the unread count, and the status is not PASS; no PASS control rests on a check with unread items.

**L5 print side.** When the engine gives `pop.noData` (engine-truth has landed it for `mfa` and `privMfa`), both editions print "1 of 18 people with MFA data have MFA everywhere; no MFA data for 11". Fact `check.<k>.noData`. Test builds the Dunder shape and checks both editions' model and HTML.

**L6 report side.**
- Reason: a partial check whose count shows nothing failing gets `locked.checks[k].reason`, printed in its evidence line and in every control row that cites it. Source order: engine-truth's `reason { code, n, text, fix }` (text and fix printed as given; `code: 'seeEvidence'` is ignored because its text is the engine's evidence sentence, which can carry names); then the backup job-recency cap; then the coverage cap; then the engine's own partial causes per check (training seats never used, accounts with no sign-in, sources disagree, no protection data, EDR unconfirmed); then a generic reason. The fix always matches the reason. A plain-string reason (older shape) is read too.
- Nothing to fix: IN PART checks whose population shows every counted item passing stay out of Key findings, the remediation plan and the remediation CSV (the CSV reads the findings list), and print control by control with their reason. A FAIL is always a finding.
- Plan and Key findings order: severity, then FAIL before IN PART, then controls lifted, then number affected.
- Acceptance: invariant test "partial with passing == evaluated carries a reason, and its fix is not the generic FIX line" over every scenario and live shape, both editions; Contoso training 19 of 19 out of findings, plan and CSV, reason printed; plan #1 is admin MFA in a Contoso-shaped build.

**L9: copy that points at things that don't exist.**
- `FIX.privMfa` is now "Enforce MFA on every account with admin rights. Your IT provider holds the list of affected accounts." (no "technical appendix").
- The technical edition maps every fix through `FIX` too (`fixOf`); the names a fix applies to print separately as "Affected: a, b, c and N more (Appendix C)" (`check.affected`, technical only).
- "Connect … to Liongard" appears only when no system covers the check: by engine-truth's `noEvidence.cause` when present (noInspector / inspectorFailing / noData / unread), else by the recency gate (stale / never) or the check's sources. Backup with a reporting inspector gets "Fix the backup jobs that did not succeed…". The starter summary splits "no system covers it" (connect) from "the system behind it has not reported recent data".
- Ops Portal page names: the engine's fix text is never printed; the engine's evidence text (technical) and the generated pack texts (`summary`, `tested`, `gap`; 15 occurrences of "Identity & access" and one "Customer stack page" across the packs) go through `scrubPages`.
- Acceptance: tests grep the HTML, remediation CSV and gap CSV of both editions and both templates (Northwind, live shapes, backup-failed, and every pack) for the page names, and the client files for "technical appendix".

**L4 report side.**
- Client edition Appendix A: provenance, "Evidence as of", collected range, and a "Systems counted, by area" table (the five areas plus the inspector count). No per-inspector table, no Schedule column, no "Evidence upkeep", and the per-check age table (auditor template) is gone from the client edition. The model's client `sources` is `{ kind: 'areas' }`, the `evidence` check carries no text, and `appendix-sources.upkeep` is null.
- Technical edition: per-inspector table, Schedule words and Evidence upkeep unchanged.
- Issue pre-flight warning `upkeep` (fix kind `run`, never a blocker) when any inspector is overdue or failing: "N inspectors overdue and M inspectors failing in Liongard (K not scheduled). Fix them and collect the evidence again before issuing…". Built from `model.issues.upkeep`.
- Acceptance: client HTML for Northwind, stale-91d and never-inspected, both templates, has no upkeep wording (Evidence upkeep, overdue, not scheduled, failing inspectors); technical keeps the Schedule column; pre-flight warns and `ok` is unaffected. Generic client copy that said "failing" ("Failing:", "Nothing is failing", "Each failing or in-part check…", Appendix D caption) was reworded. One legitimate "failing" stays: the DMARC control's own pack text "failing SPF" in the auditor template (QA's L23 scan should match upkeep phrases, not the bare word).

**L8 wording.** Appendix C: "+N more not shown." (test with 205 items).

## Tests
- New: `test/live-fix-report.test.js` (14 tests: L3 invariant + Dunder shape + strict/noData, L5, L6 invariant + Contoso training + Dunder stale + engine-reason shapes + plan order, L9 ×4 incl. every pack, L4, L8).
- Updated (outside my package, behaviour deliberately changed): `test/parity.test.js` (OFF includes `coverage: false`; R4 is an explained difference), `test/editions.test.js` (client sources `areas`), `test/model.test.js` (plan order; upkeep technical only), `test/render.test.js` (A8/A11: client Appendix A has no schedule or upkeep).

## Suite result
`node --test "test/**/*.test.js"` (last run): 372 tests, 361 pass, 10 fail, 1 skipped. The counts moved between runs while engine-truth worked.
- 6 golden failures (`test/golden/golden.test.js`): expected; not regenerated. Golden diffs I cause: per-pack roll-ups for northwind, mfa-46-of-47 and backup-2019: the hostFw check (10 of 10, 11 in scope) is now `partial`, so the controls citing it change `inpart` → `partial` (word IN PART unchanged, counts unchanged) and gain the reason "not every device could be read" (ce A4.R1/A4.R7, ce-plus same, cis-ig1 4.4/4.5, csf PR.IR-01, dora Art 9(2), iso 8.1/8.20, pci 1/1.5.1, popia 19(2)(b)); `model.json`: new facts `check.*.unread`, `issues.upkeep`, hostFw dropped from findings/plan (nothing to fix), plan reordered by severity/status, client Appendix A structure. empty-env, all-errored and stale-91d roll-ups are unchanged by me. engine-truth's engine changes move the goldens too.
- 3 vendoring-guard failures (`core-vendored` dry run, `vendor-sync`): engine-truth is editing `src/main/engine/` (its own package).
- 1 `render.test.js` "FIX-A A6: the basis names the inspector an AGING or STALE age comes from": the training check is no longer aged by the 40-day Dark Web Monitoring source; this follows engine-truth's L1 source changes (`recency.js` / engine sources), not a report-content file. Not fixed here.

## Deferred / unverified
- Not verified on live output (no re-run allowed); the six live PDFs need the lead's re-run for the PM's grep checks.
- Pack texts naming Ops Portal pages are scrubbed at report time; the right fix is a correction in `scripts/build-packs.js` (pack owner).
- Engine-truth's `noEvidence.text` and `reason.text` are trusted to be count-only (as their code shows); `seeEvidence` is the one exception handled.
- `REASON`/`NONE` wording is mine, not reviewed by the ux-designer/business-analyst.

## Touched outside my package
- `test/parity.test.js` (R4 allowed; OFF gains `coverage: false`), `test/editions.test.js`, `test/model.test.js`, `test/render.test.js` (assertions updated for L4/L6).
- `src/main/packs/CHANGELOG.md`: R4 row in "Roll-up rules".
- `docs/build/contracts.md`: new section "Live fixes — report-content".
