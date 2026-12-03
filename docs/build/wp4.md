# WP4: Run and snapshot

## Built
- `src/main/ipc/run.js`: `run:start` / `run:cancel` / `run:status` and the `run:progress` event. One pinned run at a time, `{ runId, instance, envId }` fixed at start (choosing another client mid-run doesn't move it). Each run has an AbortController for cancel, a second one for the 15-minute deadline, and registers with `ctx.jobs.start('run')`, so `jobs.halt()` (clear key, delete data) cancels it before any purge. Progress events go out per part (start, done, error) with `done/of`. When Liongard answers this run with a 429, the run sends "Liongard is busy. Paused, resuming in N s." and then `resumed` on the next good answer. `watchBusy` only observes the global `fetch` that the frozen `engine/api.js` calls, and puts it back at the end of the run. Every error text goes through `ctx.creds.redact`. Adds `ctx.run` (`start`, `cancel`, `status`, `wait`).
- `src/main/report/snapshot.js`: `pull()` starts each part itself (cov, id, mail, net, insp, lic via the vendored panel collectors, plus the stack), so it can report progress per part. It then passes them to `evidence.collect` as the vendored `have`. A 401 stops the whole pull. A 403 on one endpoint becomes "This key can't read identity inventory (403 on /v2/inventory/identities/query), so the checks that need it show No evidence." in each part that needs that endpoint. At the deadline, unfinished parts are kept as part errors and the pull returns what it has. `build()` is pure: it scores with the vendored `evidence.score`, takes the clock values from its caller, and returns snapshot schema 1. `check()` validates the schema, `save/load/list` go through `ctx.store`, and `load` refuses a file whose own instance, env or id doesn't match its folder.
- `src/main/evidence.js` (pass-through only): `collect(api, env, { signal, have, stack })`. `signal` refuses every new request on that client and rejects at once. `have` and `stack` may be promises. With no options, behaviour is unchanged. `score()` is unchanged.
- `test/helpers/synth-api.js` (LGCR_SYNTH): an in-memory client. `environments()` returns Northwind Demo (9001), Harbour Lane Dental (9002, whose key can't read email domains) and Riverside Freight (9003, nothing connected). `collectPart(part, env)` serves the synthetic fixture parts. Every other LiongardApi method the collectors call answers from the same data or empty, so nothing can reach the network. Options: `now` (timestamps are shifted so the data never goes stale), `clients`, `delay`, `hang`.
- `test/helpers/scenarios.js` (started; WP6 extends it): `northwind`, `empty-env`, `all-errored`, `part-error`, `truncated`, plus `shiftDates`. The synthetic stack is the inspector rows with no metrics, as in the Ops Portal's own tests (the fixtures have no metric capture).
- `test/helpers/fixtures.js`: lifted from the Ops Portal.

## Acceptance (spec row WP4, mocked api)
- **Cancel:** the run reports `cancelled`, saves no snapshot and releases its job, and a new run can start. `jobs.halt` cancels a run in flight before the purge function runs, and while a halt is in progress `run:start` is refused.
- **Deadline:** with `deadlineMs: 60` and a part that never answers, the run is `partial`, `partErrors.net` reads "Not read: the run reached its … limit…", `deadline = { ms, hit: true, parts: ['net'] }`, and the boundary check is unread.
- **Part error persisted:** for env 9002, `partErrors.mail` is saved, the progress event shows the error, and dmarc is `none`/unread. In all-errored, every part error is kept and no check passes (GR-2).
- **Truncated persisted:** `truncated` appears in the outcome and in the saved snapshot, and makes the snapshot `partial`.
- **401:** tested with the real vendored client and a mocked fetch. The run fails with "Liongard refused the API key (401)…", stops within a handful of calls, saves nothing, and the key appears in no event or status.
- **403 per endpoint:** 403 only on identities. `partErrors.id` and `partErrors.net` name "identity inventory". cov, mail, insp and stack are read, and mfa is unread.
- **429 with Retry-After:** the first `/v1/tasks` answer is 429 with `Retry-After: 1`. The run sends a `paused` event with `resumeInSec: 1`, then `resumed`, retries once, finishes `done`, and the fetch observer is removed.
- **Snapshot schema:** `check()` returns `[]` for every scenario and catches 9 malformed variants. Pack and catalogue versions match the loader, and the vendored commit is recorded. Each source has `ageDays` (whole days before `pulledOn`) and caps. Each check carries population and items. JSON round-trips. The build is deterministic. `snapshot.js` contains no argument-less `Date` (AC-25).
- **Store:** the snapshot is saved at `clients/<instance>/<envId>/snapshots/<runId>.json` with mode 0600. With WP3's cipher, the file starts with `LGCR`, holds no client name and loads back. With no secure storage, the run fails with WP3's message and creates nothing on disk.

## Tests
- `test/snapshot.test.js` (13) and `test/run.test.js` (12). They also pass under TZ = Pacific/Chatham, America/Los_Angeles and Asia/Kolkata.
- Full suite: `node --test "test/**/*.test.js"` gives **124 pass, 0 fail**. That includes WP3's, WP5's and WP7's tests as they stood at the end of this WP.

## Left / deferred
- Recency bands (D4) are not stored in the snapshot. WP6's `recency.js` derives them from `sources[].ageDays` and `checks[].sources.days`. The backup fact-recency path is also WP6's.
- An in-flight HTTP request can't be aborted, because the vendored `_req` uses its own 60 s timeout signal. Cancel and the deadline return at once, refuse every new request, and ignore late answers.
- The 429 pause is reported by observing the global `fetch` for the run's instance only, because the frozen client hides its retries. If Liongard sends no Retry-After, the event says 1 s while the client actually backs off 1 to 4.5 s.
- The synthetic client serves parts directly (`collectPart`) and does not emulate dataprint queries, so the vendored collectors themselves are exercised only in the mocked-fetch tests, which use empty lists.
- No `snapshots:list` channel exists. WP8 and WP10 can use `SNAP.list` and `SNAP.load` with the pinned client in main. After a run, `ctx.purgeReports()` (WP3) is not called. Call it if the owner wants a purge after each pull.
- The live Electron run with `LGCR_SYNTH=1` was not exercised here (WP2 notes that Electron doesn't start in this sandbox). The runner works with the synthetic client under node.

## Touched outside my WP
- `test/ipc.test.js`: in the "Not built yet" list, `run:start` was swapped for `export:html`, because `run:start` is now built.
- `test/helpers/fixtures.js`: new file, lifted from the Ops Portal (the spec layout lists it under helpers).
- `docs/build/contracts.md`: filled in the run rows of the preload table and added the WP4 section.
