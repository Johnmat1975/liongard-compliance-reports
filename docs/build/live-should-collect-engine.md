# Live should-fix: package collect-engine (L14, L15, L16)

Round: live review of 1 Dec 2026 (`docs/reviews/2026-12-01-live/product-manager.md`, items L14-L16; specialist reports
full-stack-developer F3/F4/F6, qa-engineer #5/#8, ux-designer). Synthetic data only; the live evidence in `.qa/live/`
was read, never re-run; no Liongard API or MCP data calls (the read-only lg-readme docs were used once to confirm that a
v1 launchpoint record carries a `System` field). The Ops Portal folders were not touched; `scripts/vendor-sync.js` was
not run (VENDORED.json was updated by hand, same fields `markPatched` writes).

## Files
- Engine (patch policy, ID L16): `src/main/engine/api.js`, `src/main/engine/panels/licences.js`;
  `src/main/engine/PATCHES.md` (new heading "Added after the first Ops Portal port", sections `## api.js` and
  `## panels/licences.js`); `src/main/engine/VENDORED.json` (`sha256` = patched hash, `upstreamSha256` kept,
  `localPatches: ['L16']`).
- `src/main/report/snapshot.js`, `src/main/ipc/run.js`, `src/main/evidence.js` (comment), `src/renderer/collect.js`,
  `src/renderer/status.js`.
- New: `test/live-should-collect-engine.test.js` (11 tests), `test/helpers/fake-liongard.js` (timed fake Liongard and
  the `sprawl-60` fixture).
- `docs/build/contracts.md`: "Live should-fix — collect-engine".

## L14 Collect said "Every part was read" over a "Never read" row, gave no evidenced count, and showed pack ids
- `coverageOf()` gains `neverRead` (distinct enabled launchpoints that are evidence for a listed area and have never
  produced data, i.e. the inspectors behind the "Never read" rows). With `neverRead > 0` the banner says
  "Liongard answered every request; 1 inspector has never produced data." (plural "N inspectors have"); "Every part was
  read." only when there are none. Also added to the "none of the evidence is current" banner.
- `coverageOf()` gains `frameworks` from the report's own `rollup()` (no MSP marks, same packs as the pull), and
  Collect lists "<Framework>: Liongard evidences N of M <unit>." (`#fwEvidenced`) before "Build the report", with a
  note under 15% ("Mostly an attestation workbook").
- `run:status` returns `names` (pack id → framework name); "Report on:" reads e.g. "Essential Eight (lead)" instead of
  "E8 (lead)". Falls back to the id in capitals if an older main gives no names.
- Acceptance (screen text check): `L14 Astro shape` test boots Collect on a live-shaped snapshot with one extra
  never-read evidence inspector and asserts the wording, no "Every part was read", "Report on: Essential Eight (lead)",
  no "E8 (lead)", and the evidences line. `L14 … equals the report roll-up's` asserts Collect's N of M per framework
  equals `rollup()`'s. Not re-run live (lead's pilot gate).

## L15 Per-item read failures were swallowed, so a thinner pull was "complete"
- `snapshot.pull()` runs each part in its own `AsyncLocalStorage` context and wraps the client's `evaluate()` and
  `inventory()` on the instance: per part, reads made, reads failed, and the cause (429 → "Liongard busy", 403 → "no
  permission", timeout, other). No engine patch was needed for the counting: it sees every per-item read the vendored
  collectors catch (`coverage.js:17`, `email.js:19-20`, `network.js:18`, `identity.js:11,13`, `user-devices.js:27`,
  `licences-seats.js`).
- Only parts that otherwise finished get item errors (a failed part is already a part error). `build()` stores
  `itemErrors[part] = { reads, failed, busy, lists, text }`, appends each `text` to `truncated` (the report's
  Compliance basis prints it), and sets `state: 'partial'`; `check()` refuses `complete` with item errors.
- The `lic` part now reuses the `cov`/`id` parts in flight (`have`) instead of re-running both collectors inside itself,
  so a failed device read is counted once (under devices), not twice.
- Collect lists them under the "with gaps" banner (`#readErrors`), e.g. "Devices and endpoint protection: 3 of 40
  device reads failed (Liongard busy)"; `coverage.truncated` no longer counts them as lists cut short.
- Acceptance (fake API, 429s on 3 items): `L15: 429s on 3 of 40 device reads…` drives the real `LiongardApi` (real
  retries: each busy read is answered 429 four times) through `createRunner`: outcome and snapshot `partial`, no part
  error, `itemErrors.cov.text === '3 of 40 device reads failed (Liongard busy)'`, in `truncated`, diagnostics
  `busy 12`, `retries 9`, and the Collect screen lists the line. Two unit tests cover the list wording
  ("the device list couldn’t be read (Liongard busy)"), the 403 wording and the schema check.
- Not done: the FSD's "make a Duo read failure an identity part warning" is covered generically (it now shows as
  "1 of N identity reads failed …"), not as a Duo-specific sentence.

## L16 Astro's 61 s: silent self-throttle, no diagnostics
- Pacing event: `engine/api.js` calls `api.onPace({ waitMs, calls })` before each self-throttle wait; `run.js` sends at
  most one `{ state: 'running', pacing: { waitSec, calls }, message }` per wait. Collect shows "Pacing requests to stay
  under Liongard’s rate limit: continuing in 48 s (80 calls so far)." with a countdown (`#runPacing`), and a live
  counter "N calls to Liongard so far." (`#runCalls`) updated from every part event.
- Diagnostics (counts only): `snapshot.diagnostics` and the run outcome carry `totalMs, calls, retries, busy,
  serverErrors, retryWaitSec, throttleWaits, throttleWaitSec, lastGoodRuns, lastGoodSkipped` and per part
  `{ state, ms, reads, failed }`. Timings use a clock injected by `run.js` (`performance.now`), nothing in `report/`
  reads the time. The finished Collect screen shows "N calls to Liongard[, X s of it pacing…]." The QA harness can
  dump `run:status().last.diagnostics` into `result.json` (not changed here: `.qa/live/run.js` is QA's).
- `lastGoodRun` skipped for launchpoints that can't have data: record `System` present but empty and the latest run
  names no system, or `Status` Discovered. A record with no `System` field at all is still looked up (conservative).
- Licence and seat evaluates run in parallel (`licences.js`), and the compliance pull passes `seats: false`: seat
  counts never reach the snapshot, and training reads only the licence rules' people and KnowBe4 data (checked in
  `compute()`), so those per-system reads were pure cost.
- `lic` is collected only when a chosen framework cites `training` (`skipFor`; CE, CE+, E8, GDPR 32, POPIA don't).
  Skipped is not a part error: the state stays complete, the part shows "Not needed", the snapshot lists `skipped`, and
  the training check is `none`/unread with "Not collected: no framework chosen for this report uses licence or training
  data." (never a pass). With no frameworks chosen, or an unknown pack id, everything is collected.
- The 80-a-minute limit is unchanged (`PACE.rate` 80; only tests shorten the window).
- Acceptance (`sprawl-60`, 60 launchpoints: 33 Windows agents, DNS/TLS, 2 firewalls, M365, KnowBe4, Duo, RMM, EDR, AD,
  9 never-read, 5 failing that once read; 40 ms per call): E8 run 56 calls, 0 throttle waits, about 0.35 s, per-part
  timings for every collected part, `lastGoodSkipped 9`, `lastGoodRuns 5`; CIS IG1 (licences collected) 60 calls,
  0 waits, about 0.35 s. Both well under 30 s. Before these changes the same fixture needed about 106 calls (97 with
  the never-read skip alone: 41 of them licence and seat reads), so it would have waited about 60 s.
- Other tests: the pacing event (rate shortened to 6 per 300 ms), the running-screen banner and counter, the parallel
  licence reads (4 in flight at once; a failed licence-rule read still fails the part), and `skipFor`.

### Why Astro took 61 s (Inferred from code and the fixture; not re-run live)
Astro has 80 launchpoints and the report was E8 only. Each Electron run starts with an empty 80-call window, and every
call past 80 waits for the oldest to be 60 s old, so any run needing 81-160 calls takes about 60 s plus latency: 61.2 s
matches. Astro went past 80 because of the per-launchpoint and per-device fan-out: one `lastGoodRun` per enabled
launchpoint whose latest run failed (5 failing and up to 9 never-read), one dataprint per Windows agent, DNS/TLS and
firewall, and above all the licences part, which E8 never uses: it ran the licence-rule reads one after another and a
seat read for every billable system, which includes every Windows agent. Dunder (36) and Contoso (47) stayed under 80.
After this round, an E8 run on Astro skips the licences part and the never-read lookups; whether it now fits in one
window is not verified (`snapshot.calls` was never dumped). The next live run's `diagnostics` will say.

## Tests and suite
- New: `test/live-should-collect-engine.test.js`: 11 tests, all pass (about 9 s; the L15 test waits for the client's
  real 429 back-off).
- Full suite `node --test "test/**/*.test.js"`: 434 tests, 424 pass, 8 fail, none from this package:
  - `golden.test.js` × 6 (northwind, empty-env, all-errored, stale-91d, mfa-46-of-47, backup-2019): diffs are patch
    "updates waiting; age and severity unknown" and boundary FAIL → IN PART, i.e. L17 work in another package. This
    package causes no golden diffs (goldens hold no `engine.patches`; no scenario skips a part). Not regenerated.
  - `core-vendored.test.js` "dry run against the real Ops Portal…": compliance/coverage/identity/network are
    `upstream-changed` because the port session is editing the Ops Portal right now. `api.js` and `panels/licences.js`
    report as `local-patch` (fine).
  - `renderer-screens.test.js` S10 Settings: "tested 2 days ago" vs the expected "1 day ago" (clock-dependent, in
    settings, not this package).

## Deferred / unverified
- Not re-run live (L14 screen check, Astro timing): the lead's pilot gate.
- `calls` in the technical edition's Compliance basis (FSD F3 fix 2) is not added: `model.js` belongs to another
  package; `snapshot.calls` and `snapshot.diagnostics` are there to read.
- `.qa/live/run.js` should copy `diagnostics` into `result.json` (QA's file).
- The report prints item errors as "Cut short: 3 of 40 device reads failed (Liongard busy)" (render-html's existing
  wording for `truncated`); a better label ("Not read: …") is render-html's call.
- If an MSP changes a skipped-licences report to a framework that cites training without pulling again, training shows
  NO EVIDENCE with "Not collected: …" (honest; a new pull fixes it).
- The never-read skip assumes the v1 launchpoint list returns `System` (documented in the v1 reference); verified in
  docs only, not on a live response.

## Touched outside my package
- `test/live-engine-truth.test.js:74`: the expected `snapshot.engine.patches` list gains `'L16'` (it lists the
  manifest's patch IDs).
- `test/renderer-screens.test.js:303` (S5): "Report on: CE (lead), GDPR32" → the framework names (L14).
- `docs/build/contracts.md`: new section only.
