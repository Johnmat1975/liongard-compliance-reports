# Live fixes: package engine-truth (L1, L2, L4 Collect half, L5, L6 engine side, L7)

Round: live-data review of 1 Dec 2026 (`docs/reviews/2026-12-01-live/product-manager.md`). Owner decisions applied:
Q4 (upkeep leaves the client edition: the Collect half is here) and Q5 (an unread in-scope item caps PASS: the engine
now exposes the unread and no-data counts it needs). Synthetic data only; no Liongard API or MCP calls; the live run
evidence in `.qa/live/` was read, never re-run; the Ops Portal was read only (hashes and the dry run).

## What changed (files)
- `src/main/engine/panels/compliance.js`, `identity.js`, `coverage.js`, `network.js`: local patches, each commented with
  its ID, recorded in `src/main/engine/PATCHES.md` (what, why, upstream file and lines to port) and in `VENDORED.json`
  (`upstreamSha256`, `sha256` = patched hash, `localPatches`).
- `src/main/report/recency.js`, `src/main/report/snapshot.js`, `src/main/ipc/run.js`, `src/main/evidence.js` (comment),
  `src/renderer/collect.js`, `scripts/vendor-sync.js`, `test/core-vendored.test.js`.
- New: `src/main/engine/PATCHES.md`, `test/helpers/live-shapes.js`, `test/live-engine-truth.test.js`,
  `test/live-collect-upkeep.test.js`.
- `docs/build/contracts.md`: section "Live fixes — engine-truth" (every new field).

## Items and how each acceptance check is met

### L1 One stale, unrelated inspector voided current evidence; Collect disagreed with the report
- (a) A check's sources are now the launchpoints that contributed rows to its population (device rows' new `via`,
  accounts' `sources`/`sourceRefs`/MFA gaps/Duo/admin systems, firewall cards' `systemId`, KnowBe4, reporting backup
  systems), stored as `sources.lpIds`; the age is the oldest contributor.
- (b) Endpoint checks never take a printer, NAS or UPS inspector (role filter), even in the capability fallback.
- (c) `tools` is the full list in the engine and snapshot (no `.slice(0, 4)`); display slices. The FIX-A A6 rebuild
  now runs on any client (matched by lpId, with an integrity check).
- (d) A stale capability source that contributed nothing is a `disclosures[]` line ("Managed Printer last read 263
  days ago, not used"), never the age.
- (e) Mixed contributors: age from the current ones; a PASS drops to IN PART ("not every source is current"); a FAIL
  stays FAIL. Only all-stale contributors give NO EVIDENCE · STALE.
- (f) Collect bands each area by the worst band of the report's effective checks that draw on it (else the same
  `bandOfSources` rule over its inspectors). Legend copy in `status.js` updated to match.
- (g) `noEvidence.cause` on every `none` check (`noInspector`, `inspectorFailing`, `noData`, `unread`; recency adds
  `inspectorStale`/`inspectorNever` with `since`). "Connect …" only when no inspector exists. A licence part error now
  makes training unread, not "No KnowBe4 inspector".
- (h) Snapshot `scope.from` = the oldest source actually used, so the provenance line no longer starts at the printer.
- Acceptance `sprawl-stale-printer` (Windows agents 5 days, printer 263 days): malware/os/patch are not NO EVIDENCE,
  band current, `ageSource` not the printer, the printer is a "not used" disclosure, os and patch stay FAIL, provenance
  `from` is 14 days before the pull, not 263. Mixed-age fixture (0, 5, 20, 42, 263 days, never): Collect never shows
  an area fresher than a check it feeds, and its word is one the report prints (test over 4 fixtures).
- Not re-run: "re-run Contoso: os FAIL (19 of 26), patch FAIL, no 'Connecting the right tool'" needs the live harness
  (the lead's pilot gate).

### L2 Backup FAIL measured the inspector schedule
- `Stale`/`Due` is a recency signal only; `Failing` inspectors are not evaluated; all failing → `none` with
  `noEvidence.cause: 'inspectorFailing'` and an MSP fix; a FAIL only from job findings of reporting systems (within 90
  days, ignoring the stack's 14-day/Stale `old` flag). D4(b) IN PART cap kept (report side, unchanged). Unit "backup
  systems reporting". Fix text by cause.
- Acceptance `daily-5d` (every launchpoint daily, 5 days old, so engine "Stale"): backup is not FAIL (engine pass,
  report IN PART "job recency not verified"), no "Connect the backup platform", and boundary status and population are
  identical to `fresh-daily`. Plus `daily-5d-backup-failing` (NO EVIDENCE, failing cause) and `daily-5d-backup-jobfail`
  (FAIL from failed jobs in 5-day-old data).
- Audit of the other `health === 'Stale'` uses:
  - `network.js:97` (generic firewall/network cards): same cause, fixed. A Stale inspector row was `bad`, which made
    the card critical; now `warn`. A Failing inspector's card is `unread` (counted as "couldn't be read"). The
    boundary rule's "more than 2 rows" no longer counts the inspector row. Whether Dunder 1 of 4 and Contoso 2 of 8
    were caused by this is **not verified** (needs snapshot items); on roar2 almost every inspector was Stale, so it is
    likely for generic cards (UniFi, Auvik, Cisco Umbrella).
  - `coverage.js:124` (per-device agent check-in note): display only, no check reads it. Unchanged.
  - `stack.js:153` (`old` flag on findings from Stale or Failing inspectors): the backup check no longer depends on it.
    **Not changed for `encrypt`**: encryption findings from a Stale inspector are still dropped by `current()`, which
    can hide a real encryption failure (fail-open, not a false FAIL). Left for the cyber specialist to decide; changing
    it moves the Ops Portal's 14-day "current exposure" rule.
  - `stack.js:189, 220` (capability "blind", page feeds): display only. `compliance.js` `sources.stale`: a count only.

### L4 (Collect half)
- Collect shows "For your team: N inspectors overdue, N failing, N not scheduled. Fix before issuing: …" from
  `coverage.upkeep`, the same Appendix A schedule words the report uses (`upkeepOf`, now exported). Hidden when every
  inspector is on schedule. The pre-flight warning and client-edition removal are report-content's.

### L5 "No MFA data" counted as "no MFA"
- `mfa`: share over people WITH MFA data; `pop = { inScope: enabled people, evaluated: with data, passing: MFA
  everywhere, noData }`; evidence "1 of 18 people with MFA data have MFA in every system; no MFA data for 11". No data
  for anyone → `none` (`noData`). `privMfa`: admins with no MFA data no longer pass (out of `evaluated`, in `noData`).
- A blind system (on-prem AD, Liongard agents' local accounts) doesn't count against a person: Liongard's `PARTIAL`
  with exactly one MFA-capable source, a blind source and no system naming a gap reads `YES` (`mfaReported`,
  `mfaBlind` kept on the row). With two or more capable sources it stays `PARTIAL` (we can't tell which lacks MFA).
- Acceptance `mfa-ad-no-field`: "MFA for all users" is not FAIL (3 of 3 with data, no data for 2); `pop.noData` is on
  the snapshot so both editions can print it (report-content prints it). Dunder re-run not done (live).

### L6 (engine side)
- `reason: { code, n, text, fix }` on every partial check whose `passing === evaluated`: `noSignInData`,
  `sourcesDisagree`, `seatsNeverUsed`, `noProtectionData`, `edrUnconfirmed`, `jobWarnings`, fallback `seeEvidence`.
  Fix text matches the cause and names no Ops Portal page. Invariant test over every scenario plus the Dunder shape
  ("28 of 28", one account with no sign-in → `noSignInData`).

### L7 Booleans failed open
- Duo `is_enrolled`: `"False"`, `"FALSE"` → not enrolled (a Duo MFA gap); missing → `unknown`, never enrolled, listed
  "Duo enrolment not reported". Windows agent: `toBool` rule inlined in the engine; missing `DefenderSignaturesOutOfDate`
  is unknown (Defender never "ok"), a missing firewall profile is unknown (`none`, not evaluated) instead of off.
- Acceptance: `string-booleans` fixture (Duo "False", "FALSE", missing; agent "True"/"False"/missing).

## Tests added
- `test/live-engine-truth.test.js` (16): L1 printer, L1(b), L1(c), L1(e), L1(f), L1(g), L2 daily-5d, L2 failing/jobs,
  L2 network audit, L5 x2, L6 x2, L7 x2, L4 upkeep counts.
- `test/live-collect-upkeep.test.js` (2): the Collect line, and no line when on schedule.
- `test/core-vendored.test.js`: hashes against `sha256`; every patched file has a PATCHES.md section naming each ID and
  keeps `upstreamSha256`; verify() catches a missing section or ID; sync refuses patched files without
  `--drop-local-patches` (no half-sync, CLI too) and drops them with it; dry run lists `local-patch` /
  `upstream-changed`; the real Ops Portal dry run has 0 differences besides the 4 recorded patches.

## Suite result
`node --test "test/**/*.test.js"`: 393 tests, 386 pass, 6 fail, 1 skipped. The 6 failures are the golden files only
(listed below; the lead regenerates). Before this package started the suite had 6 failures (3 golden, 3 parity, from
the report-content package mid-change); parity passes now. New tests also pass with `TZ=Pacific/Chatham`.

## Golden diffs this package causes (do not regenerate here)
- `northwind`, `mfa-46-of-47`, `backup-2019`: training is no longer aged by Dark Web Monitoring (its population is
  KnowBe4's licensed users), so every framework citing training goes AGING → current (`cis-ig1`, `csf`, `dora`,
  `hipaa`, `ins`, `iso`, `nis2`, `pci` incl. `c:PCI:12` "FAIL · AGING" → "FAIL"; `counts.aging`, `basis.agingChecks`,
  `facts.fw.*.aging`). Provenance `from` 2026-10-29 → 2026-11-16 (the oldest source actually used is now 14 days old;
  the 32-day dark-web scan no longer sets it).
- `all-errored`: training is now unread when the licence part fails (was "no KnowBe4 inspector"): `counts.unread` +1
  for frameworks citing training; `basis.unknownAge` loses `training`.
- The other golden diffs (`not every device could be read`, `facts.check.*.unread`, `issues.upkeep`, headings,
  `checks.pass/part`) come from report-content (L3, L4).

## Deferred or unverified
- Live re-runs (Contoso os/patch, Dunder MFA no-data count, backup on all three) are the pilot gate, not run here.
- L1(e) keeps a FAIL when some contributors are current and some stale; per-item source attribution isn't in the data,
  so such a FAIL could come from the stale part. It is disclosed ("results from it may be out of date"), never hidden.
- Identity contributors match by inspector alias when `sourceRefs` are absent (older fixtures), so two tenants of the
  same inspector both count.
- Collect shows a failing backup inspector's area by age ("Current", 5 days) while the report says NO EVIDENCE
  (failing); the new "For your team" line names the failing count. A "Failing" area word would need a new coverage state.
- `encrypt` and Stale-inspector findings (see the L2 audit).
- The L5 `PARTIAL` → `YES` rule is inferred from Liongard's reconciliation; the live technical PDFs show most gaps are
  explicit ("No MFA in Microsoft 365"), so the live no-data fix matters more than this rule. Not verified on a tenant.
- Port to the Ops Portal: every patch in `src/main/engine/PATCHES.md`.

## Touched outside my package
- `test/recency.test.js` (FIX-A A6 test): two assertions now expect L1 (leavers has no dark-web source at all;
  training is aged by KnowBe4, not the dark-web scan).
- `test/render.test.js` ("FIX-A A6: the basis names the inspector…"): ages KnowBe4 to 40 days and expects "(KnowBe4
  last read 40 days ago)" instead of Dark Web Monitoring, same reason.
- `src/renderer/status.js`: the Collect legend's Current/Aging help text ("The evidence its checks use…") now that areas
  band like the report.
- `docs/build/contracts.md`: appended "Live fixes — engine-truth".
