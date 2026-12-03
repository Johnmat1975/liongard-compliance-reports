# Local patches to the vendored engine

The engine in this folder is a copy of the Ops Portal's compliance engine (decision D1), re-vendored from Ops Portal
0.7.1, commit d136f6f, on 2 Dec 2026. The first set of local patches (L1, L2, L5, L6, L7 in panels/compliance.js,
coverage.js, identity.js and network.js) shipped in Ops Portal 0.7.1, so those files are byte-identical to upstream again.

Files may still be patched here ahead of the Ops Portal, as long as every patch is recorded:

- `VENDORED.json` keeps each patched file's upstream hash as `upstreamSha256`, its patched hash as `sha256`, and the
  item IDs as `localPatches`.
- `scripts/vendor-sync.js` refuses to overwrite a patched file unless given `--drop-local-patches`, and `--dry-run`
  lists patched files as `local-patch` (or `upstream-changed` when the Ops Portal file has moved on).
- `test/core-vendored.test.js` checks every hash against `sha256` and that every patched file has a section here that
  names each of its IDs.

Each patch is commented in the code with its ID. To port: apply the same change to the Ops Portal file named below
(`~/Documents/Claude/MSP_Ops_Portal_App/src/main/<file>`), then re-vendor with
`node scripts/vendor-sync.js --drop-local-patches` once the Ops Portal carries it. Item IDs refer to
`docs/reviews/2026-12-01-live/product-manager.md`.

# Still to port

Patches made during the live should-fix round (1 Dec 2026, package collect-engine), after the first port of the
sections above to the Ops Portal had started. A later port picks these up the same way: apply the change to the Ops
Portal file named, then re-vendor. Notes: `docs/build/live-should-collect-engine.md`.

## api.js

Upstream: `src/main/api.js`.

- **L16** (Astro's 61 s was the app's own 80-a-minute throttle: silent, and no way to diagnose it afterwards).
  - Upstream lines 17-26 (`RATE`, `WINDOW`, `sent`, `throttle()`): the limit now lives in an exported
    `PACE = { rate: 80, windowMs: 60000, sent: [] }` (same values; tests may shorten the window, the app never raises
    the rate). `throttle(api)` takes the client: before each wait it adds to `api.stats.throttleWaits` /
    `throttleWaitMs` and calls `api.onPace({ waitMs, calls })` if the client has one (errors in the hook are ignored).
  - Upstream lines 50-68 (`_req`): `api.stats` also counts `busy` (429 answers), `serverErrors` (5xx), `retries` and
    `retryWaitMs`. Counts only, no paths or data. Retry behaviour unchanged.
  - Upstream line 125 (`_systems`): `lastGoodRun()` is no longer called for a launchpoint that can't have produced
    data: its record carries a `System` field that is empty and its latest run names no system, or its `Status` is
    Discovered. A record with no `System` field at all is still looked up. `api.stats.lastGoodRuns` /
    `lastGoodSkipped` count both. Saves one timeline call per never-read launchpoint (Astro: up to 9).
  - Port: additive. The Ops Portal can show its own pacing message from `onPace`.

## panels/licences.js

Upstream: `src/main/panels/licences.js`.

- **L16** (serial licence and seat evaluates). Upstream lines 15-23: the licence-rule dataprint reads (Microsoft 365,
  KnowBe4, Duo, ThreatLocker, …) ran one after another, and the seat reads (`licences-seats.js`) only started after
  them. Now the seat reads start first and the licence-rule reads run together (`Promise.all`). Same requests, same
  results; a failed licence-rule read still fails the part (after the seat reads settle), seat reads are still caught
  per system. Only latency changes; the call count is the same. Also new: `collect(api, env, { seats: false })` skips
  the seat reads entirely (one dataprint read per billable system, which includes every Windows agent): Compliance
  Reports only needs the licence rules for its training check (`compute()` takes training from the rules' people and
  KnowBe4 data; `withSeats` only adds Subscriptions rows). Without the flag the behaviour is upstream's. Port: additive;
  the Ops Portal's licence page keeps calling without it.
