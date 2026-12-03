# Live should-fix — mfa-exclusions (L22, owner decision Q3)

Item: L22. MFA and admin lists included MSP, Liongard and service accounts (`lgadmin`, "Sandbox Liongard", "MOD
Administrator", a Duo service account; msp-practitioner #5, Dunder technical PDF p10/p29/p31). Owner decision Q3: MSPs may
exclude service, break-glass and MSP accounts from the MFA counts, per client; the client edition prints "N accounts
excluded by <MSP>"; names only in the technical edition; no hard-coded default list.

Read first: BUILD-RULES, contracts (incl. Live fixes), PM fix list, msp-practitioner #5, live-fix-* notes,
live-should-collect-engine and live-should-report-content-2 notes. Live evidence read (`.qa/live/dunder/model.json`:
privMfa 20/9/0 with 11 no data, mfa 29/18/1 with 11 no data, client edition so no names); nothing re-run.

## What was built
- `src/main/report/exclusions.js` (new, pure): `apply(snapshot, items, { msp })` takes listed accounts out of the two MFA
  checks (`mfa`, `privMfa`) before the roll-up: in scope − n, evaluated − n, passing unchanged, named item removed, the
  engine's evidence sentence rebuilt (excluded names out of "Missing: …"). Status recomputed with the engine's rule
  (privMfa: any gap fails; mfa: ≥98% pass, ≥80% in part). `suggestions()`, `candidates()`, `normalise()`, `REASONS`.
- `src/main/ipc/exclusions.js` (new): `exclusions:get` / `exclusions:save`; sealed per client at
  `clients/<instance>/<envId>/exclusions.json`; `itemsFor(ctx, pin)` for the model build.
- `src/renderer/builder/exclusions.js` (new): "Accounts excluded from MFA counts" editor, shown on every control that
  cites an MFA check and under Control-by-control evidence. A row per account the newest pull names in an MFA check,
  suggestions marked "Suggested: …" but unticked; reason select (service / break-glass / MSP) required for every ticked
  row; "Add an account by name". Saving re-opens the report (`S.reload`) so counts and preview follow. Read-only on an
  issued version. textContent only.

## Acceptance checks
| Requirement | How it is met | Test |
|---|---|---|
| Per client, stored encrypted under clients/ | `clients/<i>/<e>/exclusions.json` via the sealed store; refused while clearing | `exclusions:get/save … sealed` (checks `store.sealed` and no plaintext name on disk) |
| Each exclusion needs a reason | `normalise` refuses a missing/unknown reason; UI blocks save with "Choose why …" | `no default list …`, builder test |
| Applies to both MFA checks before counting | `model.build` applies the list to the snapshot before both roll-up passes | `exclusions come out of both MFA populations` (Dunder: privMfa 20/9/0 → 17/6/0, mfa 29/18/1 → 26/15/1, fact `check.privMfa.excluded` = 3) |
| Client edition prints "N accounts excluded by <MSP>", no names | `population` and the count-only evidence carry the line; `model.exclusions.names` null; detail kept out | `client edition prints the count and no excluded name` (model JSON, HTML, remediation CSV) |
| Names only in the technical edition | evidence gains "Excluded by <MSP>: lgadmin (MSP account), …"; `model.exclusions.names`; listed-but-not-named accounts said to be still counted | `technical edition names the excluded accounts` |
| Never a FAIL → PASS on their own; line always printed | A check that wasn't a pass and would pass only after exclusions is IN PART with reason "Every remaining account has MFA only after N accounts were excluded by <MSP>"; a check that already passed stays PASS and still prints the line. CE/PCI/E8 strict rule still FAILs the control on IN PART | `never turn a FAIL into a PASS` (Northwind admins 5/7 → IN PART, CE A7.R4 FAIL; 49/50 pass stays pass with the line) |
| Lint warns over 20% | `lint.js` code `exclusions` (term "5 of 20 accounts"), acknowledged like any warning, blocks Issue until then | `lint warns when more than 20% …` |
| No hard-coded default list; suggestions the MSP ticks | No list in code; `SUGGEST` patterns (lgadmin, Sandbox, MOD Administrator, MSP, break-glass, service-looking) only flag candidates | `no default list …`, builder test (suggestion starts unticked) |
| An issued version freezes the exclusions | Issue builds with the list at that moment and stores model.json; changing the list later leaves `report:open { version }` byte-identical; new drafts follow the new list | `exclusions:get/save … issued version freezes it` |
| Channels registered the standard way | `CHANNELS`, preload `window.lgcr.exclusions`, contracts table | `the channels are in handle.js, preload.js and contracts.md`, existing `ipc.test.js` |

Tests: `test/live-should-mfa-exclusions.test.js` (9 tests, all pass).

## Suite result
`node --test "test/**/*.test.js"`: 451 tests, 440 pass, 8 fail, none from this package:
- 6 × `golden.test.js` (northwind, empty-env, all-errored, stale-91d, mfa-46-of-47, backup-2019): already failing from
  earlier packages (not regenerated). **Golden diffs I cause: none** (without an exclusion list nothing changes; the new
  `model.exclusions: null` key is not part of the model golden).
- `core-vendored.test.js` "dry run against the real Ops Portal": upstream `panels/compliance.js` / `coverage.js` changed
  (the other session's port in the Ops Portal). Not mine.
- `renderer-screens.test.js` S10 Settings: "tested 1 day ago" vs "2 days ago" (wall-clock date). Not mine.

## Deferred / unverified
- **Only accounts the engine names can be excluded.** The engine names the accounts that MISS MFA (`items`); it does not
  name accounts that pass or have no MFA data. So an exclusion of a passing account, or of one of Dunder's 11 "no MFA
  data" accounts, changes no count (the technical edition says "On <MSP>'s exclusion list but not among the accounts
  missing MFA in this pull, so still counted: …"). Fixing that needs the engine (collect-engine owner) to carry the names
  of every in-scope identity per MFA check (e.g. `pop.names` or no-data items, technical detail only). Not patched here:
  this package doesn't own `src/main/engine/`.
- A mfa check can move FAIL → IN PART when exclusions lift the share past the engine's 80% line (never to PASS). Under
  CE/PCI/E8 the strict rule still fails the control. If the owner wants exclusions never to change a status at all, cap
  at the original status in `exclusions.apply`.
- `adminAcct` ("everyday account with admin rights", the Duo account) is not covered: Q3 scoped exclusions to MFA.
- Not checked on a live tenant (lead's live re-run). The renderer box has no dedicated CSS (existing table/box classes).

## Touched outside my package (smallest additive changes)
- `src/main/report/model.js`: require `exclusions`; apply `edits.exclusions` to the snapshot at the top of `build`;
  `exclusionsInto()` (check `excludedAccounts`, population line, fact `check.<k>.excluded`, `detail.exclusions`) and
  `model.exclusions` (`exclusionsView()`).
- `src/main/report/editions.js`: client evidence gets the count line; technical evidence gets the names; `model.exclusions`
  names null in client, filled in technical.
- `src/main/report/lint.js`: `MESSAGES.exclusions` and the >20% warning.
- `src/main/ipc/report.js` `viewOf` and `src/main/ipc/export.js` `issue`: pass `exclusions: itemsFor(ctx, pin)` (lazy
  require, avoids a cycle).
- `src/main/ipc/handle.js` `CHANNELS` + `src/main/preload.js` `exclusions.{get,save}`.
- `src/renderer/index.html`: `<script src="builder/exclusions.js">` after `builder/issue.js`.
- `src/renderer/builder/screen.js` (`S.reload`) and `src/renderer/builder/editor.js` (box in the control editor and the
  Control-by-control section).
- `docs/build/contracts.md`: "Live should-fix — mfa-exclusions".
- Engine: not touched (no PATCHES.md / VENDORED.json change).
