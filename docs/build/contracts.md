# Shared contracts (living)

Every WP adds what it exposes here: IPC channels, `ctx` fields, module exports, data shapes. See BUILD-RULES.md for the base IPC/preload/QA-hook contracts.

## WP1 — vendoring guard

### `src/main/engine/VENDORED.json`
```json
{ "note": "...", "source": "~/Documents/Claude/MSP_Ops_Portal_App/src/main",
  "opsPortalVersion": "0.7.0", "commit": "0fd5d9c", "algorithm": "sha256",
  "files": { "<posix path relative to engine/>": { "source": "src/main/<same path>", "sha256": "<64 hex>" } } }
```
Never edited by hand; only `scripts/vendor-sync.js` writes it (and `engine/`).

### `scripts/vendor-sync.js` exports (dev-only, not shipped)
- `verify(engineDir?) -> string[]` — problems vs the manifest (changed byte, unlisted file, missing file); `[]` when clean.
- `diff(engineDir?, sourceDir?) -> [{ file, kind: 'differs'|'missing-in-source'|'missing-in-engine'|'manifest-stale', detail }]`
- `sync(engineDir?, sourceDir?, { commit? }) -> manifest` — re-copy + rewrite manifest; throws before copying if a source file is missing.
- `buildManifest(engineDir, { sourceLabel, version, commit })`, `readManifest(engineDir)`, `listFiles(dir)`, `hashFile(f)`, `sha256(buf)`, `sourceInfo(sourceDir, commit?)`, `main(argv) -> exitCode`
- Constants: `MANIFEST` (`'VENDORED.json'`), `DEFAULT_ENGINE`, `DEFAULT_SOURCE`.

CLI: `node scripts/vendor-sync.js [--dry-run] [--source <dir>] [--engine <dir>] [--commit <sha>]`; dry run exits 1 on any difference.

## WP2 — secure shell and connect

### IPC module contract
- `src/main/main.js` loads every `src/main/ipc/*.js` (sorted by name) that exports `register(handle, ctx)`, then calls `fillGaps(handle)`: any channel in `CHANNELS` nobody registered rejects with `Not built yet`.
- `handle(channel, fn)` (from `ipc/handle.js` `createHandle`): `channel` must be in `CHANNELS` (else it throws at start-up) and may be registered once. **`fn(payload, event)`**: `payload` is the renderer's single argument (untrusted: validate it with `ipc/validate.js`). The return value goes back to the renderer. A thrown error reaches the renderer as its **message only**, after `ctx.creds.redact()` (no stack, never the key).
- Origin guard: the sender must be a **top-level** frame whose URL starts with `OWN` (`file://…/src/renderer/`). Child frames (the preview iframe), `about:srcdoc`, remote and sibling-folder pages get `Blocked: request did not come from the app.`
- Main → renderer events: `ctx.send(channel, payload)`; only channels in `EVENTS` are sent.
- To add a channel: add it to `CHANNELS` in `ipc/handle.js`, to `preload.js`, and to the table below (`test/ipc.test.js` checks all three agree).

### `ipc/handle.js` exports
`OWN`, `CHANNELS` (string[]), `EVENTS` (string[]), `fromOwnPage(event, own?) -> bool`, `createHandle({ ipcMain, own?, scrub? }) -> handle` (with `handle.registered: Set`), `fillGaps(handle)`.

### `ctx` (built in `main.js buildCtx()`)
| Field | Type | Notes |
|---|---|---|
| `app` | Electron `app` | `app.isPackaged`, `app.getVersion()`, `app.getPath('temp')` |
| `store` | `createStore(userData)` | atomic `.bak`/quarantine JSON store (`read`, `write`, `file`, `writeFileSafe`, `remove`, `list`, `age`, `warnings`). WP3 adds the encryption hook. |
| `qa(name)` | `string \| undefined` | `process.env[name]` in development; **always `undefined` when packaged** |
| `now()` | `Date` | the main-process clock; tests inject. Report code takes a clock argument instead (AC-25). |
| `userFile(name)` | `string` | absolute path in userData |
| `settings()` | object (copy) | `{ instance, env: {ID,Name}\|null, lastTest: {at, environments}\|null }`; later WPs may add keys |
| `saveSettings(patch)` | `-> settings()` | shallow merge, written to `settings.json` (0600, `.bak`) |
| `creds` | `createCreds()` | `available()`, `has()`, `get() -> {accessKey, accessSecret}\|null` (**main only, never return it over IPC**), `save()`, `clear()`, `redact(text, extraPair?)` |
| `api()` | `-> LiongardApi` | a fresh client per job for the saved instance and key (throws "No API key saved yet…"). With `LGCR_SYNTH=1` in development: `require('test/helpers/synth-api.js').createSynthApi({ instance })` (WP4 writes it; it must offer the same methods as `engine/api.js` `LiongardApi` that the collectors call, plus `truncated`). `api.synth() -> bool`. |
| `jobs` | `createJobs()` | `start(name, { stop }) -> done()` (throws while a halt runs), `running()`, `isHalted()`, `halt(async fn)` stops every job, waits ≤60 s for them to land, runs `fn`; rejects (and runs nothing) if a job won't stop. WP4's run uses `start`; WP3's deletes use `halt`. |
| `on(event, fn)` / `emit(event, arg)` | hooks | events: `keyChanged` `{ instanceChanged }` (after a new key or instance is saved), `clearKey` (inside the halt, before the key and `datakey.bin` are deleted: WP3 purges report data here) |
| `send(channel, payload)` | | main → renderer event, `EVENTS` only |

### `secure/creds.js` exports
`createCreds({ safeStorage, store, platform? })` (above), `createApiFactory({ app, qa, creds, settings, LiongardApi, synthPath? }) -> api`, `SYNTH_PATH` (`test/helpers/synth-api.js`). File: `credentials.bin` (safeStorage ciphertext of `{accessKey, accessSecret}`, 0600). Linux `basic_text` backend = unavailable.

### `ipc/validate.js` exports
`obj(v)`, `str(v, { max, min, name })`, `envChoice(env) -> {ID, Name}`, `connInput(v) -> {instance, accessKey, accessSecret}`, `externalUrl(url) -> bool` (https, exact host in `EXTERNAL_HOSTS` or `<x>.app.liongard.com`), `EXTERNAL_HOSTS` (Set; WP5/WP7 add pack source domains here explicitly).

### `ipc/conn.js` exports
`register`, `createJobs({ waitMs?, tickMs? })`, `publicSettings(ctx)`.

### Preload (`window.lgcr`)
Grouped named functions; each takes at most one plain payload object and returns a Promise. Errors arrive with Electron's `Error invoking remote method…` prefix removed. Event subscriptions return an unsubscribe function.

| `window.lgcr.` | Channel | Owner | Payload → result |
|---|---|---|---|
| `conn.settings()` | `settings:get` | WP2 | → `{ instance, env, hasKey, ready, encryption, synth, lastTest, warnings[], version, packaged }` (never the key) |
| `conn.saveKey(p)` | `conn:saveKey` | WP2 | `{ instance, accessKey, accessSecret }` → `{ environments }`. Tests the key first; refuses while a pull runs or without secure storage; a new instance clears `env` |
| `conn.test()` | `conn:test` | WP2 | → `{ at, environments }` |
| `conn.clearKey()` | `conn:clearKey` | WP2 | → `{ ok: true }`; halts pulls, emits `clearKey`, deletes `credentials.bin` and `datakey.bin`, clears `env` |
| `env.list()` | `envs:list` | WP2 | → `{ items: [{ ID, Name }], truncated: string[] }` (v1All, 500 × ≤40 pages, hidden dropped, sorted by name) |
| `env.select(p)` | `env:select` | WP2 | `{ ID, Name }` → `{ ID, Name }` (pinned in main) |
| `profile.get/save/recommend/coverage(p)` | `profile:get` `profile:save` `profile:recommend` `profile:coverage` | WP5 | Not built yet |
| `run.start/cancel/status(p)` | `run:start` `run:cancel` `run:status` | WP4 | `{ packs?: [packId] }` → `RunView` · `{ runId }` → `{ ok, reason? }` · → `{ running: RunView\|null, last: Outcome\|null }` (see WP4) |
| `run.onProgress(fn)` | event `run:progress` | WP4 | `fn(payload)`; returns unsubscribe. Payloads in WP4 below |
| `report.list/create/open/save/runAgain/diff/delete(p)` | `report:list` `report:create` `report:open` `report:save` `report:runAgain` `report:diff` `report:delete` | WP8 | Built: see the WP8 section |
| `report.preview/preflight/issue/correct(p)` | `report:preview` `report:preflight` `report:issue` `report:correct` | WP10 | Built: see the WP10 section (`report:correct` added by WP10) |
| `brand.get(p?)`, `brand.save(p)`, `brand.pickLogo(p)` | `brand:get` `brand:save` `brand:pickLogo` | WP13 | Built: see the WP13 section (`brand.get` now takes an optional `{ color }`) |
| `export.pdf/html/csv(p)` | `export:pdf` `export:html` `export:csv` | WP10 | Built: see the WP10 section |
| `data.info()`, `data.retention/deleteClient/deleteAll(p)` | `data:info` `data:retention` `data:deleteClient` `data:deleteAll` | WP3 | Built: see the WP3 section |

### Renderer shell
- `src/renderer/index.html` CSP: `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'`. `'unsafe-inline'` styles and `data:` fonts/images are there for the `<iframe sandbox srcdoc>` preview, which inherits this policy. No inline script.
- `src/renderer/connect-stub.js` is a temporary S0 stub; WP11 replaces it.
- Window: `contextIsolation`, `sandbox`, `app.enableSandbox()`, no node, no webviews; every permission denied; page http(s)/ws(s) requests cancelled (main fetches with Node, unaffected); navigation off `OWN` and pop-ups denied; allow-listed links go to `shell.openExternal`.

### QA hooks (development only)
`LGCR_USERDATA=<dir>` (isolated profile; set before ready), `LGCR_PAGE=<file.html?query>` (inside `src/renderer` only), `LGCR_SIZE=WxH`, `LGCR_EVAL=<js>` (prints `EVAL <json>`), `LGCR_SNAPSHOT=/out.png` (captures ~1 s after load, then quits; skips the single-instance lock), `LGCR_SYNTH=1` (synthetic API, see `ctx.api`).

## WP5 — packs, common controls, recommender

### `ctx` additions
- `ctx.packs()` → the loaded packs (`report/loader.js loadDefault()`, cached). Set by `ipc/profile.js register()` if main.js hasn't set it. WP6/WP8 should read packs through it.

### IPC (`ipc/profile.js`, channels already in `handle.js CHANNELS`)
| Channel | Payload | Returns |
|---|---|---|
| `profile:get` | none | `{ envId, profile \| null, updatedAt \| null, readOnly, mismatch }` for the pinned client (`settings().env`, `settings().instance`) |
| `profile:save` | `{ profile }` | `{ envId, profile, updatedAt }` (normalised; missing answers → `'unsure'`). Refused when the record is read-only |
| `profile:recommend` | `{ profile?, capabilities? }` | `recommend()` output + `{ unavailable: [{ id, name }], dueForReview: [packId], reviewText }`. No `profile` → the saved one |
| `profile:coverage` | `{ packs?: [packId], capabilities }` | `{ [packId]: CoveragePreview }` (ready packs only) |
Stored at `clients/<instance>/<envId>/profile.json` via `ctx.store` as `{ instance, envId, profile, updatedAt }` (0600; WP3's encryption hook applies when it lands).

### Profile shape (`recommend.normaliseProfile`)
```js
{ schema: 1, countries: ['GB','IE',…|'OTHER'] | 'unsure', vertical: 'healthcare'|'finance'|'retail'|'publicSector'|'criticalInfra'|'legal'|'education'|'defence'|'general'|'unsure',
  size: 'micro'|'small'|'medium'|'large'|'unsure', cards, insurance, nis2Entity, regulatedFinancial, publicSectorSupplier, usFederalSupplier: 'yes'|'no'|'unsure',
  certifications: ['ce'|'ce-plus'|'iso27001'|'soc2'|'none'] | 'unsure' }
```
Question labels/options for the form (S3) are in `recommend.json → questions` and `countries` (`loaded.recommend`).

### Pack shape (`src/main/packs/<id>/pack.json` + `controls.json`; schema `packs/_schema/pack.schema.json` `$defs.pack` / `$defs.control`)
- `pack.json`: `{ schema:1, id, key (engine key: CE, CIS, PCI, HIPAA, NIS2, DORA, CSF, ISO, E8, POPIA, INS), name, edition, version, effective, reviewBy, regions[], verticals[], unit, assessor, note, scope, lead?, banner?, groups{}, strict[checkKey], governance[{ lcc, origin:'policy'|'crosswalk', refs[] }], sources[url], corrections[{ ref, control|null, fields[], affectsStatus, why }], mode?{ of }, generatedFrom? }`
- `controls.json`: `[{ id, name, summary, rating:'full'|'partial'|'attest'|'not_assessed', checks[] XOR lccs[], tested, gap, source, group, ra?, level?, parent?, note?, assessorTest?, proposedChecks?, ratingWithProposed? }]`. `group` is precomputed (engine `groupOf`). New packs (WP7) cite `lccs`; an overlay pack (CE+) sets `mode.of`.
- `strict` replaces the engine's STRICT table; `governance` with `origin:'policy'` reproduces the engine's POLICY refs exactly (use only these for the `policy` counts in parity); `corrections` with `affectsStatus:true` are the parity allow-list (AC-10).

### `common-controls.json` (`$defs.common`)
`{ schema:1, version, controls: [{ id:'LCC-XX-nn', kind:'technical'|'governance', name, checks?, sources?(stack capability ids), population?, policyKey?, expiresMonths?, frameworkRef?:false, deprecated?, note? }] }`. Each engine check feeds exactly one technical LCC. `LCC-EV-01` (`evidence`) is `frameworkRef:false`. GV-01..16; `policyKey` links GV-01..05, 13..16 to engine POLICY keys.

### `report/loader.js` exports
- `loadPacks({ dir? }) → { dir, common, commonIndex, recommend, packs: { [id]: frozen pack + controls + status:'ready' }, unavailable: [{ id, name, status:'unavailable', errors[] }], errors[] }`
- `loadDefault()` (cached), `reload()`, `availability(loaded, packId) → 'ready'|'unavailable'|'not-yet'`, `dueForReview(pack, now)` (now required: Date or ISO), `REVIEW_TEXT`, `sourceHosts(loaded)`, `validate(schema, value) → string[]`, `indexCommon(common) → { byId, checkToLcc, checkKeys, notCitable }`, `checkCommon`, `checkPack`, `loadSchema`, `deepFreeze`, `PACKS_DIR`.

### `report/recommend.js` exports
- `recommend(profile, { loaded, capabilities? }) → { profile, regions: [regionId]|null, primaryBaseline, tiers: { baseline, required, recommended, possible, notApplicable }, items: [Item] }`
  `Item = { id, name, tier, tierLabel, because, reasons[], confirm|null, unsure[questionId], primary, alongside, availability, availabilityLabel|null ('Not available yet: <name>' | 'Unavailable: <name>'), wave, pack: { id, version, reviewBy, unit, name }|null, coverage: CoveragePreview|null }`
- `coveragePreview(pack, capabilities|null, { commonIndex, settings: loaded.recommend.coverage }) → { known, n|null, m, full, partial, possible, unit, text, low, warning|null }`
- `normaliseProfile(input, rec)`, `regionsOf(profile, rec)`, `evaluate(cond, { profile, regions })`, `rowCapabilities(row, idx)`, `cleanCapabilities(list)`, `TIERS`, `YESNO_FIELDS`, `UNSURE`.

### `scripts/build-packs.js` (dev only)
`node scripts/build-packs.js [--check]`; exports `build()`, `run({ check, dir })`, `LEGACY`, `CORRECTIONS`, `ALREADY`, `POLICY_LCC`, `CROSSWALK`, `PACK_VERSION`, `REVIEW_BY`.

## WP0 — PDF spike (findings, not code)
Details and evidence in `docs/build/wp0.md`. Shapes WP9/WP10 rely on:
- Print window: `BrowserWindow({ show:false, backgroundColor:'#ffffff', webPreferences:{ sandbox:true, contextIsolation:true, nodeIntegration:false, javascript:false } })`, `loadFile(<mkdtemp>/report.html, 0600)` (never a `data:` URL), teardown by `win.close()` + await `'closed'` (never `destroy()`: crashes the next print), one export at a time.
- `printToPDF` options: `{ pageSize:'A4'|'Letter', landscape:false, printBackground:true, preferCSSPageSize:false, margins:{top:0.6,bottom:0.7,left:0.55,right:0.55}, displayHeaderFooter:true, headerTemplate:'<span></span>', footerTemplate, generateTaggedPDF:true, generateDocumentOutline:true }`.
- `footerTemplate`: inline styles with an explicit size (`11px` → 8.25 pt) and `print-color-adjust:exact` (otherwise light text is darkened to #20252E); every value through `esc()`; `pageNumber`/`totalPages` spans. The footer is untagged in the PDF.
- Report HTML must set `<html lang>` (→ `/Lang`) and `<title>` (→ Info `/Title`; not in the catalog), fonts as `data:` URIs.

## WP3 — encrypted store and retention

### Client data layout (every WP that saves client data uses it; everything under `clients/` is sealed)
```
clients/<instance>/<envId>/profile.json                                   WP5
clients/<instance>/<envId>/exports-log.json                               WP10
clients/<instance>/<envId>/snapshots/<snapshotId>.json                    WP4 (client-level), or
clients/<instance>/<envId>/reports/<reportId>/snapshots/<snapshotId>.json WP4 (report-level)
clients/<instance>/<envId>/register.json                                  WP8 attestations, accepted risks, governance answers (per client)
clients/<instance>/<envId>/reports/<reportId>/report.json                 WP8 draft + MSP layer (never purged by retention)
clients/<instance>/<envId>/reports/<reportId>/versions/<n>/version.json   WP10 { issuedAt, snapshotId?, hashes, ... }
clients/<instance>/<envId>/reports/<reportId>/versions/<n>/*              WP10 model.json, report.pdf, report.html (bytes)
```
- Snapshot records must carry `pulledOn` (ISO). WP10 marks an issued snapshot by naming it in `version.json.snapshotId` (and/or setting `issuedAt` on the snapshot). `version.json` must carry `issuedAt` (ISO).
- `<instance>` matches `^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$`, `<envId>` a positive integer; `<reportId>`, `<snapshotId>`, `<n>` must be single path segments with no `/`, `.` or `..` (validate before building a path).

### Store (`src/main/store.js`) — existing API unchanged, now encryption-aware
- `createStore(dir, { cipher? })`. Once `useCipher(cipher)` is called (ipc/data.js does it at start-up), `read`/`write`/`readJson`/`writeJson`/`writeFileSafe` seal every path under `clients/` (AES-256-GCM) and open it on read. With no OS secure storage a write under `clients/` throws a plain message and **nothing** changes on disk. Paths outside `clients/` (settings.json, credentials.bin, datakey.bin) are untouched. Folders under `clients/` are created 0700, files 0600.
- `read(f, d)` on a sealed file that fails to decrypt (tampered, truncated, plaintext, or moved from another client/report/record) sets it aside as `<f>.corrupt-<ts>`, restores the sealed `.bak` if it decrypts, and pushes a warning (same as a damaged JSON file). If the **key itself** can't be used (no secure storage, `datakey.bin` from another computer) it throws a plain message and sets nothing aside.
- New: `readBytes(f) -> Buffer|null` (decrypted; for PDF/HTML bytes, write them with `writeFileSafe(f, buf)`), `peek(f) -> JSON|null` (no side effects; throws if unreadable), `walk(rel) -> posix paths[]`, `removeTree(rel) -> files removed` (refuses the store folder and anything outside it), `inside(rel) -> abs path` (throws `Bad path.` outside the store), `useCipher(c)`, `sealed(f) -> bool`, `hasCipher()`.
- `purge(store, { now: Date (required), retentionMonths = 24, neverIssuedDays = 30, dryRun = false }) -> { removed: rel[] (a version folder ends with "/"), unreadable: rel[], kept }`. Rules: issued version older than retention → its whole `versions/<n>/` folder; a snapshot named by a kept version is kept; an issued snapshot otherwise follows retention from its latest issue date; a never-issued snapshot goes 30 days after `pulledOn` (file mtime if missing); an undecryptable snapshot goes once its file is 30 days old; an undecryptable `version.json` is never removed (reported in `unreadable`).
- Exports: `createStore`, `purge`, `CLIENTS` (`'clients'`), `NEVER_ISSUED_DAYS` (30), `RETENTION_MONTHS` (24).

### `src/main/secure/crypto.js`
`createCrypto({ safeStorage, store, available?, randomBytes? }) -> { FILE, available(), keyPresent(), dataKey({create}), seal(buf, rel) -> Buffer, open(buf, rel) -> Buffer, clearKey(), isSealedPath, aadFor }`; also exports `aadFor(rel)`, `isSealed(buf)`, `isSealedPath(rel)`, `FILE` (`datakey.bin`), `MAGIC`, `FORMAT`.
- Data key: 32 random bytes, base64 → `safeStorage.encryptString` → `datakey.bin` (0600), made on first seal, cached in memory. A `datakey.bin` that can't be unwrapped is never replaced.
- Sealed file: `"LGCR" | 0x01 | IV(12) | tag(16) | ciphertext`. AAD = header + `instance|envId|reportId|schema` from the path (`reportId` = `-` for client-level files; `schema` = the record path inside the report or client folder, e.g. `report.json`, `snapshots/s1.json`, `versions/1/report.pdf`).
- Errors: `code: 'LGCR_NOKEY'` (key unusable), `code: 'LGCR_DAMAGED'` (this file can't be decrypted).

### `ctx` additions (set by `ipc/data.js setup(ctx)` during `register`)
| Field | Notes |
|---|---|
| `crypto` | the `createCrypto` instance (availability follows `ctx.creds.available`, so Linux `basic_text` = unavailable) |
| `purgeReports(opts?)` | runs `purge` with `ctx.now()` and the saved retention; skipped (`{ skipped: true }`) with no secure storage or no key |
| `retentionMonths()` | saved `settings().retentionMonths` (1–120) or 24 |
| `lastPurge` | `{ at, removed, unreadable }` after the start-up purge or a retention change |
| `safeStorage` (optional input) | tests inject it; otherwise `require('electron').safeStorage` |
- `settings.json` gains `retentionMonths` (not exposed by `settings:get`; read it with `data:info`).
- Hook: `ctx.on('clearKey')` → `removeTree('clients')`, then `crypto.clearKey()` (zero the cached key, delete `datakey.bin`). conn.js's own `remove('datakey.bin')` is then a no-op.
- Start-up: `register` runs `purgeReports()` once (before the window opens); errors go to `store.warnings`.

### IPC (`ipc/data.js`)
| Channel | Payload | Returns |
|---|---|---|
| `data:info` | none | `{ encryption, keyPresent, retentionMonths, neverIssuedDays, clients: [{ instance, envId, current, files, bytes, reports, snapshots, versions }], lastPurge \| null }` (counts only, no names) |
| `data:retention` | `{ months: 1..120, dryRun?: true }` | `{ retentionMonths, removed, unreadable, dryRun? }`. Not dry-run: inside `jobs.halt`, saves the setting, purges at once |
| `data:deleteClient` | `{ envId, instance?, confirm: true }` | `{ removed }` files; the whole `clients/<instance>/<envId>/` folder (instance defaults to the saved one), inside `jobs.halt` |
| `data:deleteAll` | `{ confirm: true }` | `{ removed }`; the whole `clients/` folder, inside `jobs.halt`. Keeps `datakey.bin` and settings |
Handlers: `handlers.{info,retention,deleteClient,deleteAll}(payload, ctx)`; exports `register`, `setup`, `handlers`, `runPurge`, `summary`, `MAX_MONTHS`.

## WP4 — run and snapshot

### IPC (`ipc/run.js`)
| Channel | Payload | Returns |
|---|---|---|
| `run:start` | `{ packs?: [packId] }` (≤20, `[a-z0-9-]`; omitted = every ready pack's version is recorded) | `RunView` at once; the pull runs in the background. Refused: another run in flight ("A pull for X is already running…"), data being cleared, no client, no connection, no key |
| `run:cancel` | `{ runId? }` | `{ ok: true }` or `{ ok: false, reason }`. Nothing is saved for a cancelled run |
| `run:status` | none | `{ running: RunView \| null, last: Outcome \| null }` |

`RunView = { runId, instance, envId, envName, startedOn, deadlineAt, parts: [{ part, label, state: 'waiting'|'start'|'done'|'error', error? }], done, of, paused: { resumeInSec } | null }`

`run:progress` payloads (all carry `runId`, `envId`):
- `{ state: 'running', part, label, partState: 'start'|'done'|'error', error?, done, of }`
- `{ state: 'paused', resumeInSec, message: 'Liongard is busy. Paused, resuming in N s.' }` (a 429 from this run's instance; the vendored client waits and retries, honouring Retry-After, capped 30 s)
- `{ state: 'running', resumed: true }` (first good answer after a pause)
- final `Outcome = { runId, envId, envName, instance, startedOn, finishedOn, state: 'done'|'partial'|'cancelled'|'failed', snapshotId?, partErrors?, truncated?, error? }`

Parts (`SNAP.PARTS`, in order): `cov` Devices and endpoint protection · `id` Identities and MFA · `mail` Email domains · `net` Network and firewalls · `insp` Inspector health · `lic` Licences · `stack` Inspector metrics.

Rules: one run at a time, pinned at start to `{ runId, instance, envId }` (choosing another client mid-run doesn't move it); `ctx.jobs.start('run')` so `jobs.halt()` cancels it; deadline `DEADLINE_MS` = 15 min, after which unfinished parts become part errors and a **partial** snapshot is saved; a 401 fails the run (nothing saved); a 403 on one endpoint becomes "This key can't read <endpoint> (403 on <path>), so the checks that need it show No evidence." on the parts that need it; every error text goes through `ctx.creds.redact`.

### `ctx` additions
- `ctx.run` = `createRunner(ctx)`: `start(payload)`, `cancel(payload)`, `status()`, `wait()` → promise of the run in flight's `Outcome` (or the last one).

### `ipc/run.js` exports
`register`, `createRunner(ctx, { deadlineMs?, newId? })`, `watchBusy(base, { onPause, onResume }) → restore()`, `startInput(payload) → packIds|null`, `DEADLINE_MS`.

### `src/main/evidence.js` (additive)
`collect(api, env, { signal?, have?, stack? })`: `signal` refuses every new request on that client and rejects with `signal.reason` at once; `have`/`stack` may be parts or promises of parts (the vendored `have`). Without options: unchanged. `score()` unchanged.

### `report/snapshot.js` exports
- `pull(api, env, { signal?, deadline?, onPart? }) → { raw, stoppedByDeadline: [part] }`. `raw` is `evidence.collect` output plus `calls`. A client with `collectPart(part, env)` (the synthetic one) answers parts itself.
- `build(raw, { id, instance, env, pulledOn, finishedOn, appVersion, loaded, packIds, deadlineMs, stoppedByDeadline, thresholds, scrub }) → Snapshot` (pure; no clock).
- `check(snapshot) → string[]`, `save(store, snap) → { id, file }` (refuses an invalid snapshot), `load(store, { instance, envId }, id) → Snapshot` (refuses a file whose instance/env/id don't match its folder), `list(store, pin) → [{ id, pulledOn, finishedOn, state, partErrors: [part], truncated: n, checks: n }]` newest first.
- `dirOf(pin)`, `fileOf(pin, id)`, `PARTS`, `PART_KEYS`, `ENDPOINTS`, `endpointOf(path)`, `explain(err, path, onRefused)`, `instrument(api, { deadline, onRefused })`, `sourcesOf(raw, pulledOn)`, `SCHEMA` (1).

Stored at `clients/<instance>/<envId>/snapshots/<id>.json` via `ctx.store.write` (0600; WP3's encryption applies under the same API; suggested AAD `instance|envId|<snapshot id>|1`). `id` = the run's `runId` (UUID).

### Snapshot schema 1
```js
{ schema: 1, id, instance, env: { ID, Name },
  pulledOn, finishedOn,               // ISO; pulledOn = run start (ctx.now()), the "evidence as of" date
  appVersion, state: 'complete' | 'partial',   // partial = a part error, a truncated list, or the deadline cut a part
  deadline: { ms, hit, parts: [part] },
  engine: { source: 'MSP_Ops_Portal_App', version: '0.7.0', commit },
  catalogues: { commonControls: '2026.12', packs: { [packId]: { key, version, edition, effective, reviewBy } } },
  thresholds: { device: 45, account: 90 },
  calls: n | null,                    // Liongard requests made
  scope: { endpoints, identity, network, domains, cloud, from, to },   // vendored compute().scope
  sources: [{ lpId, systemId, systemDetailId, inspectorId, inspector, name, caps: [capability], health: 'Fresh'|'Due'|'Stale'|'Failing'|'Inactive',
              why, lastGood, ageDays: int | null, every, enabled }],  // ageDays = whole days before pulledOn; null = never produced data
  truncated: [string],                // e.g. 'devices (first 19800)'
  partErrors: { [part]: string },     // part ∈ cov id mail net insp lic stack
  checks: [{ key, name, status: 'pass'|'partial'|'fail'|'none', unread: bool,   // unread ⇒ status 'none'
             evidence, fix, refs: { [frameworkKey]: [controlId] },
             pop: { inScope, evaluated, passing, unit } | null,
             items: [{ kind, t, d, tool?, link? }],                            // ≤500 per check (engine cap); names live here
             sources: { tools: [inspector], days, stale, of } | null }] }
```
Recency bands (D4) are **not** in the snapshot: `report/recency.js` (WP6) derives them from `sources[].ageDays` / `checks[].sources.days`.

### Test helpers (`test/helpers/`, WP6 extends)
- `fixtures.js`: `fixture(name)`, `panels()`, `DIR` (lifted from the Ops Portal).
- `scenarios.js`: `scenario(name, { now?, env? }) → { name, env, pulledOn, parts: {cov,id,mail,net,insp,lic}, stack, truncated, errors }` (with `now`, every ISO timestamp is shifted so the fixture's pull lands on `now`); `SCENARIOS` = `northwind`, `empty-env`, `all-errored`, `part-error`, `truncated`; `BUILDERS`, `shiftDates`, `PART_KEYS`.
- `synth-api.js`: `createSynthApi({ instance, now?, clients?, delay?, hang? })` (LGCR_SYNTH); `CLIENTS` = 9001 Northwind Demo (`northwind`), 9002 Harbour Lane Dental (`part-error`), 9003 Riverside Freight (`empty-env`); `collectPart(part, env)` plus the LiongardApi methods (`environments`, `systems`, `launchpoints`, `latestRuns`, `lastGoodRun`, `inventory`, `evaluate` (rejects), `metricValues`, `alerts`, `detections`, `inspectorCatalog`, `metricQuery`, `metricCatalog`, `allLaunchpoints`, `allLatestRuns`, `v1All`, `cut`, `truncated`, `calls`).

## WP7 — new content packs (gdpr32, ce-plus)
No new IPC channels, `ctx` fields or module exports. Two packs in the WP5 pack shape; what later WPs (WP6 roll-up, WP8 model, WP9 renderer) must honour:

### `packs/gdpr32/` (`key: "GDPR32"`, regions UK + EU, `unit: "provisions"`, `strict: []`)
- 8 rows: `32(1)(a)`, `32(1)(b)`, `32(1)(c)` (`partial`), `32(1)(d)`, `32(2)`, `32(4)`, `33`, `34` (`attest`). Groups `"32"` and `"33"` (Articles 33–34).
- Rows cite **`lccs` only** (no `checks`). Convention: a `partial`/`full` row cites technical LCCs only; an `attest` row cites governance LCCs only (the GV answer shows there; it is never a technical pass). The same GV links are also in `pack.governance` with `origin: "crosswalk"`.
- Roll-up (WP6): expand each technical LCC to its check (`commonIndex.byId.get(l).checks`), worst-of, non-strict. `32(1)(b)` cites six LCCs (ID-01, ID-02, ID-07, EP-02, EP-04, EP-05).
- `pack.lead` (risk-based caveat) and the per-pack `scope` line belong in the Compliance basis.

### `packs/ce-plus/` (`key: "CEPLUS"`, `mode: { of: "ce" }`)
- `controls.json` = the 37 `ce` rows **byte-for-byte, same order** (test-enforced), then 6 rows: `TS.Scope`, `TC1`..`TC5`, each `{ rating: "not_assessed", assessorTest: true, lccs: [], group: "TS" }`.
- Render `assessorTest` rows as NOT ASSESSED with the detail "performed by the Certification Body" (the row's `tested` starts with that sentence). They never take an attestation as a pass and never count in N.
- `strict` and `governance` equal CE's, so a CE check has the same status in CE and CE+ (AC-11). The overlay is Unavailable whenever `ce` is (loader).
- A report choosing both CE and CE+ should be steered to one (they share 37 rows); not enforced here.

## WP6 — recency and roll-up

No new IPC channels or `ctx` fields. WP8 reads packs through `ctx.packs()` and calls `rollup(snapshot, ctx.packs(), opts)`.

### `report/rollup.js` exports
- `rollup(snapshot, loaded, { packIds?, marks?, now?, gates?, limits? }) → Rollup` (pure; `now` ISO or Date, default `snapshot.pulledOn`; GR-3 expiry is measured from it, so WP8 passes the report clock).
  - `packIds` default: every ready pack, sorted. Unknown ids are listed in `missing`.
  - `marks` use the vendored keys: `c:<pack.key>:<controlId>` → `{ state: 'attested'|'recorded'|'exception', at, until?, … }` (extra fields pass through to `control.mark`); `q:<policyKey>` → `{ state: 'yes'|'partly'|'no' }`. WP8 maps its edits to these.
  - `gates` (all `true` by default; tests switch them off): `recency` (D4a source age + D4b backup cap), `strictPopulation` (R1), `zeroPopulation` (R2), `attestCap` (R3). Logged in `packs/CHANGELOG.md` "WP6 roll-up rules".
  - `limits`: `{ currentDays: 30, staleDays: 90 }` (one global setting; print it in the Compliance basis).
- `Rollup = { pulledOn, now (ISO), gates, limits, checks: [EffectiveCheck], frameworks: [Framework], missing: [packId] }`
- `EffectiveCheck` = the snapshot check plus `{ band: 'current'|'aging'|'stale'|'unknown', modifier: 'AGING'|'STALE'|null, reasons: [string], staleSource: bool, zeroPop?: true, was?: <status before a gate> }`. `status`/`unread` are after the gates. One list for every framework (AC-11).
- `Framework = { id (packId), key, name, edition, version, unit, assessor, note, scope, lead, groups, mode, controls: [Control], total, evidenced, pass, part, fail (incl. risk), risk, attested, recorded, awaiting, expired, na, noEvidence, notAssessed, aging, provisional, unread, stale, checks: [{ key, name, status, ref, band, modifier }], policy: { total, yes, answered } }`. No `score` (no single percentage). Invariants (AC-12): `total = evidenced + attested + recorded + awaiting + expired + na`; `evidenced = pass + part + fail`; `na = noEvidence + notAssessed`.
- `Control = { id, key ('c:<KEY>:<id>'), name, summary, rating, group, ra, tested, gap, source, checks: [checkKey], status: 'pass'|'inpart'|'partial'|'fail'|'risk'|'attested'|'recorded'|'awaiting'|'expired'|'na', why, mark: {…, expired, superseded?}|null, strict, noEvidence, assessorTest, band, modifier, reasons }`. `noEvidence` = rated full/partial but no result (NO EVIDENCE); other `na` = NOT ASSESSED (incl. CE+ assessor tests, why "Not assessed: performed by the Certification Body").
- `wordOf(control) → string`: the D16 word with modifier, e.g. `PASS`, `IN PART · AGING`, `FAIL`, `RISK ACCEPTED`, `ATTESTED` (attested and recorded), `AWAITING ATTESTATION` (awaiting and expired), `NO EVIDENCE · STALE`, `NOT ASSESSED`.
- Also: `checksOfRow(row, commonIndex)` (legacy `checks`, or `lccs` expanded), `effectiveChecks(snapshot, { gates, limits })`, `GATES`, `WHY`, `EVIDENCED` (Set), `ATTEST_MONTHS` (12), `DAY`.

### `report/recency.js` exports
`LIMITS` `{ currentDays: 30, staleDays: 90 }`, `FACT_DAYS` `{ backup: 2 }`, `REASONS` (`stale`, `never`, `jobUnverified` = "job recency not verified", `jobOld`), `limitsOf(v)`, `band(days, limits)`, `checkBand(check, limits)`, `modifierOf(band)`, `factAge(dates, pulledOn)` (oldest, whole days; null if empty or unreadable), `apply(checks, { pulledOn, limits, sourceGate, factGate })`.
- Optional snapshot check field read by D4b: `lastSuccess: [ISO | { system, at }]` (backup jobs' last success). **No collector writes it in v0.1** (no Liongard field confirmed); without it a passing backup check is capped at IN PART.

### `report/bool.js` exports
`toBool(v) → true|false|null` (string booleans: "True"/"false"/"Yes"/"Enabled"/"0", quoted, one-element arrays; anything else null), `isTrue`, `isFalse`, `countBool(rows, get) → { yes, no, unknown, of }`, `TRUE_WORDS`, `FALSE_WORDS`. Use it for every yes/no field read on the report side.

### Test helpers (`test/helpers/scenarios.js`, WP6 additions)
- Scenarios: `stale-91d`, `aging-89d`, `fresh-1h`, `never-inspected`, `mfa-46-of-47`, `backup-2019` (fresh Veeam SPC, "Success", last run 2019), `backup-failed` (failed-jobs count the engine reads).
- `rawOf(name, opts) → { s, raw }` (part errors as `{ error }`), `snapshotOf(name, { now, loaded }) → Snapshot` (id `SNAP_ID`, instance `synth`), `isoBefore(iso, days)`, `SNAP_ID`.

## WP8 — report model, MSP layer, linter, change set, editions

### IPC (`ipc/report.js`; `report:delete` added to `CHANNELS` and preload by WP8)
Every handler is scoped to the pinned client (`settings().instance`, `settings().env.ID`); a record whose own `instance`/`envId`/`id` doesn't match its folder is refused. `reportId` matches `^[A-Za-z0-9-]{8,64}$`. Writes are refused while `ctx.jobs.isHalted()`.
| Channel | Payload | Returns |
|---|---|---|
| `report:list` | none | `{ items: [{ id, title, clientName, state, version, frameworks, primary, template, edition, createdAt, updatedAt, snapshotId, prior, versions: [{ n, issuedAt }] }] }` newest first |
| `report:create` | `{ frameworks: [packId 1..4], primary?, recommended?: [packId], reasons?: { packId: text }, template?: 'qbr'\|'auditor', edition?: 'client'\|'technical', language?: 'en-GB'\|'en-US', pageSize?: 'A4'\|'Letter', title? }` | `ReportView`. The newest snapshot of the client is attached. A recommended pack left out needs a reason (GR-9) |
| `report:open` | `{ reportId, version? }` (WP10: `version: n` = issued version n read-only, `ReportView + { version }`) | `ReportView`. A draft with no snapshot attaches the newest one (after Run again: only one pulled since the draft was made). An **issued** report returns its stored `versions/<n>/model.json`, never a rebuild |
| `report:save` | `{ reportId, ops: [Op] (1..50) }` | `ReportView`. All or nothing. `ack` ops must name a warning the linter currently raises (`{ op:'ack', warning:{ id } }`); `snapshot` ops must name a snapshot of this client |
| `report:runAgain` | `{ reportId, pull?: false }` | `ReportView + { run: RunView\|null, runError }`. Needs an issued version; uses `versions/<n>/draft.json` if WP10 keeps one, else `report.json`. Starts `ctx.run.start({ packs: frameworks })` |
| `report:diff` | `{ reportId }` | `{ prior: { reportId, version, issuedAt }\|null, buckets: { real, coverage, framework, msp }\|null, counts }` |
| `report:delete` | `{ reportId, confirm: true }` | `{ removed }`. Only a report with no issued version |

`ReportView = { draft, register, model: ReportModel|null, lint: { warnings, unacknowledged }|null, readOnly, needsRun, snapshots: [SNAP.list row], versions: [{ n, issuedAt }] }`.

Ops (`edits.js apply`): `meta { title?, clientName?, template?, edition?, language?, pageSize?, period?, classification? }` · `frameworks { frameworks, primary?, reasons? }` · `snapshot { snapshotId }` · `section { id, on }` · `move { id, by: -1|1 }` (body band only) · `hideGroup { packId, group, reason }` · `showGroup { packId, group }` · `narrative { text|null }` · `commentary { controlKey, text|null }` · `finding { finding: { id?, title, severity: critical|high|medium|low, description, recommendation, owner, due (YYYY-MM-DD), controls[], status: open|closed } }` · `removeFinding { id }` · `recommendation { recommendation: { id?, title, text, priority: P1|P2|P3, effort: S|M|L, quarter, owner, price, checks[] } }` · `removeRecommendation { id }` · `signoff { preparedBy?, reviewedBy?, clientAck? }` · `attest { controlKey, who, role, document, date, expires? (≤ date + 12 months) }` · `unattest { controlKey }` · `risk { controlKey, approver, reason, until, compensating }` · `unrisk` · `governance { lcc, answer: yes|partly|no, who, role, document, date, expires? }` · `ungovern { lcc }` · `ack { warning: { id, code, term } }` · `confirm { id }` (narrative id, control key of a commentary, finding id or recommendation id). Limits: 20,000 characters per text, 200 findings, 200 recommendations, 4 frameworks.

### `ctx` reads (optional, set by later WPs)
- `ctx.brand()` → `{ name, preparedBy: { name, role }, language }` (WP13). Without it the MSP name is blank ("your IT provider" in labels).
- `ctx.run.start(payload)` (WP4) for Run again. `ctx.packs()` (WP5; set here too if missing). `ctx.now()` is the report clock.

### Records
- Draft `report.json` (`edits.js SCHEMA` 1): `{ schema, id, instance, envId, title, clientName, createdAt, updatedAt, state: 'draft'|'issued', version, supersedes: {version, reason}|null, prior: {reportId, version, issuedAt}|null, snapshotId, frameworks, primary, recommended, removed: [{packId, reason}], template, edition, language, pageSize, cover: {period, classification}, sections: [{id, on}], hiddenGroups: [{packId, group, reason}], narrative: Block|null, commentary: {controlKey: Block}, findings: [Finding], recommendations: [Rec], signoff: {preparedBy: {name, role}, reviewedBy|null, clientAck: [{name, role}]}, acks: [{id, code, term, by, at}], carriedBy? }`. **WP10's Issue sets `state: 'issued'`** and writes `versions/<n>/{version.json, model.json}` (and may write `draft.json`).
- `Block = { id, origin: 'template'|'msp', text, author, at, cites: [ 'all' | controlKey | 'check:<key>' | 'fw:<packId>' ], evidenceHash, carried: null | { fromReportId, fromVersion, confirmed, statusThen, by?, at? } }`. Findings and recommendations carry the same `origin/author/at/cites/evidenceHash/carried` fields.
- Register `register.json`: `{ schema, instance, envId, attestations: { controlKey: { who, role, document, date, expires, by, at } }, risks: { controlKey: { approver, reason, until, compensating, by, at } }, governance: { 'LCC-GV-xx': { answer, who, role, document, date, expires, by, at } }, updatedAt }`. Mapped to roll-up marks by `edits.marksOf()`: a GV "yes" attests every control citing it (`pack.governance` refs and row `lccs`) in every chosen framework; a control attestation wins over a GV one; a risk applies only when the control's unmarked status is fail/partial.

### `report/model.js` exports
- `build(snapshot, loaded, profile, { draft, register }, clock, { msp: { name }, prior: ReportModel|null, purpose: 'preview'|'export', gates?, limits? }) → ReportModel` (pure; `export` drops unconfirmed carried text, GR-8). Then `editions.apply` for `draft.edition`.
- `placements(model) → [[controlKey, 'controls'|'open'|'excluded']]` (AC-14: each key once), `evidenceHash(model, cites)`, `modelHash(model)` (sha256 of the JSON), `fact(model, key)`, `starterText(locked, packIds)`, `checkWord(check)`, `TEXT`, `LEGEND`, `GLOSSARY`, `SEVERITY`, `COUNTS`, `SCHEMA`.

### ReportModel (schema 1, `kind: 'lgcr-report'`; what WP9 renders and WP10 stores)
```js
{ schema, kind,
  meta: { reportId, version, state, draft /* watermark */, purpose, builtAt, title, template, templateName, rows: 'collapsed'|'expanded',
          showPrice, attestationRegister, evidenceTimestamps, edition, language, pageSize, supersedes, prior, frameworks, primary,
          names: null | { people, devices, other, warning } /* technical edition only */ },
  client: { name, envId, instance }, msp: { name },
  provenance: { line /* "Technical evidence from Liongard, collected <from>–<to>" */, from, to },
  locked: {                      // only from the roll-up and packs; MSP edits never change it (GR-1)
    facts: { 'fw.<packId>.<total|evidenced|pass|part|fail|risk|attested|recorded|awaiting|expired|na|noEvidence|notAssessed|aging|unread|stale|attestedAll|awaitingAll>': n,
             'check.<key>.<inScope|evaluated|passing|failing>': n, 'checks.<total|read|pass|part|fail|none>': n, 'scope.<endpoints|identity|network|domains|cloud>': n, 'sources.count': n },
    frameworks: [{ id, key, name, edition, version, effective, reviewBy, dueForReview, reviewText, unit, assessor, note, scope, lead, banner, mode, primary, groups, provisional, policy,
                   coverage: { line, evidenced: factKey, total: factKey }, controls: [controlKey] }],
    controls: { controlKey: { key, packId, packKey, id, name, summary, group, rating, status, word /* D16 */, why, noEvidence, assessorTest, strict, band, modifier, reasons,
                              checks, tested, gap, source, ra, hidden, commentary: blockKey|null,
                              mark: null | { kind: 'attested', label, who, role, document, date, until, expired, superseded, via, recordedBy }
                                         | { kind: 'risk', label, approver, reason, compensating, until, expired, recordedBy } } },
    checks: { key: { key, name, status, word, unread, band, modifier, reasons, staleSource, pop, population, tools, days, controls, frameworks, severity,
                     evidence /* client: count-only sentence */, fix /* client: generic */, items: null | [item] /* technical, ≤200 */, more } },
    sources: { kind: 'summary', rows: [{ inspector, caps, count, health, newest, oldestDays, neverRead }] } | { kind: 'named', rows: snapshot.sources },
    basis: { statement, provenance, from, to, pulledOn, snapshotId, snapshotState, engine, commonControls, packs: [...], missing, systems: { k: factKey|null },
             unread: [checkKey], partErrors: [{ part, label, text }], partLabels, truncated, deadline, staleChecks, agingChecks, unknownAge, recency: { currentDays, staleDays, text },
             thresholds: { device, account, text }, backup, legend },
    legend },
  register: { attestations, risks, governance },   // as entered, with labels
  blocks: { narrative: BlockView, 'commentary:<controlKey>': BlockView, 'reason:removed|<packId>': …, 'reason:<packId>|<group>': … },
  findings: [Finding + { label, controlStatus: [{ key, word }], carried, evidenceChanged }], recommendations: [Rec + { label, carried }],
  sections: [{ id, title, band, locked, on, ...content }],   // spec order, then the MSP's body order; off sections carry no content
  issues: { unconfirmedCarried, expiredAttestations, expiredRisks, unreadChecks, partErrors, language, missingFrameworks } }   // GR-12 inputs for WP10
```
`BlockView = { id, kind, origin, label ('Commentary from <MSP>', 'Finding raised by <MSP>', 'Starter summary written from the Liongard results', 'Excluded by <MSP>' …), text, author, at, cites, controlKey, evidenceHash, currentHash, evidenceChanged, carried: null | { label: 'Carried from v<n>: confirm', confirmed, statusThen, statusNow, statusChanged } }`.
Section content: `cover { heading, client, msp, period, classification, frameworks[{packId, name, edition, version, primary, coverage}], vertical, regions, evidenceAsOf, preparedBy, version, supersedes, notCertification, provenance }` · `basis { ref:'basis', removed[{packId, name, reasonBlock}] }` · `summary { facts[{label, refs, text}], narrative: blockKey }` · `changes { prior, buckets }` · `results { rows[{packId, name, unit, primary, refs{count: factKey}}] }` · `findings { checks[{key, name, word, status, severity, affected: factKey, population, controls, frameworks}], msp[id], closed[id] }` · `recommendations { groups[{check, name, improves, frameworks, controls, recs[id]}], other[id], showPrice }` · `needs { awaiting[{packId, controls}], risks[{key, until, expired}], governance[{lcc, name, packs, expired}] }` · `controls { rows, frameworks[{packId, name, groups[{group, title, rows[controlKey]}]}] }` · `signoff { preparedBy, reviewedBy, clientAck, line }` · `appendix-sources { ref:'sources' }` · `appendix-method { legend, glossary, method, attested }` · `appendix-technical { warning, checks, cap }` (technical edition only) · `appendix-open { open[{key, reason}], excluded[{key, reason, label, reasonBlock}] }` (on and locked when not empty).

### Other module exports
- `report/edits.js`: `newDraft(o, loaded)`, `newRegister(pin)`, `apply(state, op, env)`, `OPS`, `marksOf(register, loaded, packIds, baseStatus?)`, `runAgain(prevDraft, { id, clock, author, statusOf, issuedVersion, issuedAt })`, `correction(issued, { reason, clock })` (version n+1, `supersedes`), `checkDraft(d) → string[]`, `defaultSections(template)`, `mergeSections`, `findControl(loaded, key)`, `timeOf`, `isoOf`, `text`; constants `SECTIONS` (`{ id, title, band: front|body|back|appendix, locked }`), `SECTION`, `SECTION_IDS`, `TEMPLATES`, `EDITIONS`, `LANGUAGES`, `PAGE_SIZES`, `SEVERITIES`, `PRIORITIES`, `EFFORTS`, `GOV_ANSWERS`, `MAX_TEXT`, `MAX_FINDINGS`, `MAX_RECS`, `MAX_FRAMEWORKS`, `ATTEST_MONTHS`, `DEFAULT_TITLE`.
- `report/lint.js`: `lint(model, acks) → { warnings: [{ id (16 hex), blockId, kind, code: 'assurance'|'contradiction'|'number', term, message, controlKey, acknowledged, ack }], unacknowledged }`, `textsOf`, `allowedNumbers`, `wid(blockId, code, term, status)`, `ASSURANCE`, `PASS_WORDS`.
- `report/diff.js`: `diff(prevModel, nextModel) → { buckets: { real, coverage, framework, msp }, counts }`; entries `{ kind: 'check'|'framework'|'control'|'finding', key, name, from, to, fromStatus?, toStatus?, controls?, added?, removed?, note }`.
- `report/editions.js`: `apply(model, 'client'|'technical')`, `countLine(check)`, `sourceSummary(rows)`, `nameCounts(detail)`, `FIX`, `FIX_DEFAULT`, `ITEM_CAP` (200).
- `report/templates/{qbr,auditor}.json`: `{ id, name, description, sections: [{ id, on }], controls: { rows }, recommendations: { price }, attestationRegister, evidenceTimestamps }`.

## WP9 — HTML renderer, report design, brand slot
No IPC channels or `ctx` fields. WP10 (`report:preview`, `export:html`, `pdf.js`) and WP13 (Brand screen) call these modules in main.

### `report/render-html.js` exports
- `renderHtml(model, { brand?, fonts? }) → string`: the whole self-contained document (pure; no clock). The same string is the preview (`<iframe sandbox srcdoc>`), the HTML export and the PDF source. Throws `This is not a report model.` for anything without `kind: 'lgcr-report'`.
  - `brand = { name?, color?: '#RRGGBB', logo?: { src: 'data:image/png|jpeg;base64,…', alt, decorative }, clientLogo?: { src }, disclaimer?: Markdown }` (all optional; WP13 builds it from `branding.json`). A logo that is not a base64 PNG/JPEG data URI is dropped. `model.msp.name` wins over `brand.name`.
  - `fonts: false` leaves out the five embedded woff2 faces (tests only; exports always embed them, ~140 KB of base64).
  - Page size and `<html lang>` come from `model.meta.pageSize` (`'Letter'` else A4) and `model.meta.language` (`'en-US'` else en-GB); the document emits `@page{size:…;margin:0.6in 0.55in 0.7in}` to match WP0's printToPDF margins.
- `footerTemplate(model) → string`: the printToPDF `footerTemplate` (WP0 shape: Arial 11px `#5B6B82`, `print-color-adjust:exact`, provenance · `Report <first 8 of id> v<n>` (· DRAFT) · Page X of Y). Every value escaped. WP10 passes it with `headerTemplate:'<span></span>'`.
- `titleOf(ctx)`, `dateOf(iso, lang)` (ISO split, no Date object), `CSP` (the export's meta CSP: `default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:`), `PAGE_MARGIN`, `RENDER` (section id → renderer).
- Document hooks other WPs/tests may rely on: `main > section#sec-<sectionId>` per section (cover first, basis second), `[data-ctl="<controlKey>"]` on exactly one element per control (control section rows or Appendix D rows; AC-14), `[data-origin="msp"]` around every MSP string (GR-6), `[data-origin="liongard"]` on locked evidence blocks, `.rpt-watermark` (draft only), `.rpt-notcert`, `.rpt-coverage li`, `.rpt-docfoot`, `.rpt-chip` with `.rpt-chip-w` holding the D16 word.

### `report/html.js` exports
`html` (tagged template; escapes every interpolation unless it is a `SafeHtml`), `raw(s)` (constants only), `esc(v)`, `md(text)` (D14 subset: paragraphs, `-`/`*` bullets, `**bold**`, `*italic*`/`_italic_`, `[text](https://…)` → "text (url)"; escaped first, never a link or tag), `join(list, sep)`, `dataImage(v) → v|null` (base64 PNG/JPEG data URI only, < 4 MB), `SafeHtml`.

### `report/brand.js` exports (WP13's live ratios use the same functions)
- `brandSlot(colour) → { input, valid, brand, onBrand, brandInk, brandTint, band: 'band'|'stripe', collision: null|'fail'|'pass', inkAdjusted, bandAdjusted, ratios: { ink, onBrand, tintInk }, messages: [string] }`. Empty → Liongard navy; unreadable → navy with `valid:false` and a message.
  Rules: ink darkened in OKLCH (hue kept) to ≥ 4.5:1 on white; band text = white or navy (≥ 4.5:1) else the band is darkened; tint lifted until report ink on it is ≥ 7:1; collision = OKLCH chroma ≥ 0.07 and hue within 25° of the Fail red or Pass green → headings/table heads fall back to `INK`/`NEUTRAL_TINT` (brand on cover band and rules only); luminance > 0.8 → `stripe`.
- `brandCss(slot) → ':root{--r-brand:…;--r-on-brand:…;--r-brand-ink:…;--r-brand-tint:…}'` (hex only).
- Maths: `parseHex`, `toHex`, `luminance`, `contrast`, `toOklch`, `fromOklch`, `darkenTo`, `tintOf`, `collisionOf`, `hueGap`; constants `WHITE`, `NAVY`, `INK`, `NEUTRAL_TINT`, `TARGET`, `TINT_TARGET`, `STATUS` (`{ fail, pass }`, equal to report.css), `HUE_WINDOW`, `MIN_CHROMA`, `STRIPE_LUMINANCE`.

### `report/glyphs.js` exports
`chip(word, { size: 'sm'? }) → SafeHtml`, `controlChips(control, opts)` (a `risk` control prints FAIL + RISK ACCEPTED), `svg(kind)`, `parseWord(word) → { base, modifier, kind }`, `KIND` (D16 word → `pass|part|fail|risk|att|await|na|none`), `WORDS`, `MODIFIERS` (`AGING`, `STALE`), `PATTERN` (greyscale description per kind), `SVG`. The renderer app (`src/renderer/status.js`, WP11) should use the same words and kinds.

### `report/report.css`
Print tokens (`--r-*`), `rpt-` classes only, always light. The brand slot is the four `--r-brand*` tokens; status tokens (`--r-pass*`, `--r-part*`, `--r-fail`, `--r-on-fail`, `--r-att`, `--r-na*`, `--r-none-dot`) are fixed and no status rule reads a brand token (test-enforced). Inlined by `renderHtml`.

### Dev script
`node scripts/render-sample.js [--auditor] [--technical] [--letter] [--issued] [--colour "#RRGGBB"] [--out <file>]` → `docs/build/samples/sample-report.html` from the synthetic Northwind Demo data (exports `sampleModel()`, `sampleLogo()` (a synthetic PNG mark), `png(w, h, pixelFn)`).

## WP11 — app shell and setup screens (S0-S5, S10)

### Renderer page and load order (`src/renderer/index.html`)
`tokens.css` → `fonts.css` → `liongard-theme.css` (chrome: bar, buttons, launcher, setup card) → `app.css` (screens, `app-` prefix). Scripts, in order: `status.js`, `shell.js`, then one file per screen (`connect`, `home`, `client`, `profile`, `frameworks`, `collect`, `settings`). **WP12/WP13 add their screen scripts after `settings.js`** and register `builder`, `history`, `brand`; until they do, the shell shows a "later build" placeholder for those ids. `connect-stub.js` (WP2) is deleted.

### `window.App` (shell.js) — what later screens use
- `App.register(id, { title: string | (params, settings) => string, needs: 'none'|'key'|'client', render(view, params, nav) → cleanup? })`. `nav = { token, alive(), settings }` (settings = `settings:get` at navigation). Return a cleanup function to unsubscribe (e.g. `run.onProgress`). `needs:'client'` without a picked client opens the picker first and comes back with the same params. With no key every screen except `connect` redirects to Connect (AC-01).
- `App.go(id, params?, { replace?, back?, noFocus? })` (focus lands on the screen's `h1` afterwards), `App.goBack(fallback?)`, `App.currentScreen()`, `App.refresh()` → settings, `App.settings()` (last fetched).
- DOM: `App.h(tag, props, ...kids)` (props: `class`, `text`, `on:{event:fn}`, `dataset`, booleans, any attribute; children are text or nodes; never parses HTML), `App.fill(el, ...kids)` / `App.put(el, ...kids)` (null-safe replaceChildren/append), `App.icon(name)`, `App.btn(label, onClick, { kind: primary|secondary|danger, icon, type, id, disabled, describedby, cls })`, `App.banner(kind: info|ok|warn|error, title, body, actions)`, `App.pageHead(title, lead, actions)` (the one `h1`), `App.loading(text)`, `App.steps(currentId)` (Client → Profile → Frameworks → Evidence → Build; ids `client|profile|frameworks|collect|builder`).
- `App.announce(text)` (one polite live region, `#live`), `App.confirmDialog({ title, body, confirm, cancel, danger, check }) → Promise<boolean>` (native `<dialog>`, Cancel focused first, optional "I understand" checkbox gating the confirm button, focus returns to the opener), `App.themeSwitch(label)`, `App.setTheme('light'|'dark'|'system')` (localStorage `lgcr-theme`, per viewer).
- Wizard state (memory, per client): `App.wizardFor(envId) → { envId, frameworks: [packId], primary, recommended: [packId], reasons: { packId: text }, skip, lastRunId }`, `App.resetWizard()`. S4 fills it; S5 passes it to `report:create`.
  FIX-B (B1, GR-9 as decided): `recommended` = every ready Baseline, Likely required and Recommended pack; `reasons` has an entry for **every** one of them left out: the MSP's typed text, or the automatic scope line `Not included: <tier label, lower case> because the client profile shows: <because>` (+ " A report covers at most 4 frameworks." for packs beyond the 4 pre-ticks), at most 200 characters (main's `short` limit). S4 asks for a reason only when a pre-ticked pack (Baseline then Likely required, top 4) is un-ticked. Main's `frameworks` op is unchanged and still requires a reason per left-out recommended pack, which this always supplies.
- S4 coverage line (FIX-B/B5) reads A16's `item.coverage.basis`: `pull` → "Liongard evidences N of M <unit> in the last pull."; `ceiling` → "Liongard can evidence at most N of M <unit>, depending on this client's stack." (N = `n`, else `possible`); no `basis` → the recommender's `text`.
- S5 coverage (FIX-B/B2) reads A7's `coverage.anyCurrent`, `coverage.allNotCovered` (both computed from `capabilities` when absent), `checks.scope` (`'frameworks'` → "N of M checks used by these frameworks have evidence"; absent → the old "N of M checks have evidence"), and `capabilities[].state === 'error'` with `capabilities[].error` (chip "Couldn’t read (403)" + the reason).
- Navigation to the builder: `App.go('builder', { reportId })` (from S5 after `report:create`, from Continue a draft, and from the client picker's "Continue draft").
- QA: `index.html?screen=<id>&k=v` opens that screen (still behind the lock). `window.LGCR_NO_AUTOSTART = true` stops the auto-start (tests call `App.start()`).

### `window.LGCR_STATUS` (status.js; also `require`-able in node)
`STATUS` (control status → `{ word, tone, glyph }`; words equal `rollup.wordOf`, test-enforced; ATTESTED tone `attest`, never `ok`), `MODIFIER`, `COVERAGE` (`current|aging|stale|unread|not-covered|error` → word, tone, glyph, help; `error` added by FIX-B for A7's refused parts, word "Couldn’t read", S5 appends the HTTP code), `PART` (`waiting|start|done|error`), `TIER_ORDER`, `ageText(iso, now?, fallback?)` (the one date-age formula), `dateText(iso)` ("30 Nov 2026"), `timeText(iso)`, `plural(n, one, many?)`, `wordOf(status, modifier)`, `chip(document, entry, extra?)` → `<span class="app-chip app-chip--<tone>">` with an aria-hidden glyph and the word. Chip tones: `ok`, `part`, `fail`, `risk`, `attest`, `none`.

### Main-side additions (additive; owners' contracts unchanged)
- `run.js`: the final `Outcome` (event and `run:status().last`) gains `coverage` = `coverageOf(snapshot)` → `{ capabilities: [{ id, label, state: 'current'|'aging'|'stale'|'unread'|'not-covered', inspectors, newestDays }], checks: { total, read, unread }, partErrors: [{ part, label, text }], truncated: n }` (capability labels and counts only). Exported: `coverageOf(snapshot, limits?)`.
- `profile.js` `profile:recommend`: payload `capabilities` may be the string `'latest'` = the capabilities of the pinned client's newest snapshot (sources with data, enabled). Output gains `questions`, `countries`, `tierLabels`, `regionLabels` (from recommend.json) and `capabilitiesFrom: { snapshotId, pulledOn } | null`. Exported: `latestCapabilities(ctx)`.
- `data.js` `data:info` clients gain `profile` (bool: `profile.json` present), `lastPull` (ISO mtime of the newest snapshot file or null) and `lastIssued` (ISO mtime of the newest `version.json` or null). No names, no contents read.

### Test helpers
- `test/helpers/contrast.js` (lifted from the Ops Portal): `tokens()`, `resolve(v, theme)`, `ratio(fg, bg, theme, { opacity })`, `parse`, `CSS(file)`.
- `test/helpers/renderer.js`: `boot({ settings, envs, profile, reports, info, create, saveKey, runner, search }) → { w, doc, App, lgcr, calls, ctx, settings, runner, settle, close }` — index.html in jsdom with a fake `window.lgcr` that answers `profile:recommend` and `run:*` through the real handlers (synthetic client); `viewText(doc)`, `buttonNamed(doc, re)`, `ENVS`, `NOW`, `SCRIPTS`. WP12/WP13 can reuse it for their screens (add their scripts to index.html and they load automatically).

## WP10 — issue and export

### IPC (`ipc/export.js`; `report:correct` added to `CHANNELS`, preload `report.correct`)
Scoped to the pinned client like WP8's channels (`R.pinned`, `reportId` pattern). A payload carrying `path`, `filePath`, `file`, `dir`, `directory` or `defaultPath` is refused ("The save location is chosen in the save dialog.").
| Channel | Payload | Returns |
|---|---|---|
| `report:preview` | `{ reportId, version?, pageSize? }` | `{ html, state: 'draft'\|'issued', version, readOnly, pageSize, paper, needsRun? }` (`paper` = the Builder's wording, e.g. "A4, from client country GB"; issued: "A4, as issued"). Draft: `renderHtml(previewModel, { brand })` (watermarked). Issued: the stored `report.html`, never a rebuild. `html: null, needsRun: true` with no snapshot |
| `report:preflight` | `{ reportId }` | `Preflight + { pageSize, edition, names, version }` (refused on an issued report). No snapshot → `ok:false`, one blocker `evidence` |
| `report:issue` | `{ reportId, confirmUnread?: n, confirmNames?: true }` | `ReportView + { issued: { version, issuedAt, hashes, modelHash } }`. Refused while blocked (message lists every blocker), while `confirmUnread` ≠ the unread count, for a technical edition without `confirmNames`, if `versions/<n>/version.json` exists, during a halt, or while another export runs. Prints the PDF before writing anything: a failure writes nothing ("… Nothing was issued.") |
| `report:correct` | `{ reportId, reason }` | `ReportView` of the new draft: `edits.correction` (version n+1, `supersedes: { version: n, reason }`, acks cleared). Only on an issued report |
| `export:pdf` | `{ reportId, version?, pageSize?: 'A4'\|'Letter', edition?, confirmNames? }` | `Saved \| null` |
| `export:html` | `{ reportId, version?, edition?, confirmNames? }` | `Saved \| null` |
| `export:csv` | `{ reportId, version?, list?: 'remediation'\|'gaps' }` | `Saved \| null` (null = dialog cancelled; nothing logged). **Always the client edition (count-only), whatever the draft's or issued version's edition (live fix L8)**: a draft is built with `edition: 'client'`; a stored technical model goes through `csv.countOnly` (= `editions.apply(model, 'client')`). No names gate; the file name has no `-technical`; the log says `edition: 'client'` |
`Saved = { name (basename only), format, sha256, bytes, state: 'draft'|'issued', version, pageSize?, list?, derivedFrom? }`. The renderer never gets the full path.
- **Which report:** `version: n` (must be issued) → that frozen version; else an issued report → its own version; else the draft (export model, `purpose: 'export'`, DRAFT watermark + "· DRAFT" footer).
- **Issued exports** re-hash every stored file first (`verifyVersion`); a mismatch refuses the export. PDF in the issued page size = the stored bytes; in the other size = printed from the stored `model.json` (with `meta.pageSize` swapped) and `brand.json`, logged with `derivedFrom`. HTML = the stored bytes. CSV = built from the stored model, count-only (L8). An issued version can't change edition for PDF/HTML (`edition` ≠ stored → refused; CSV ignores `edition`).
- **Draft exports:** `edition` overrides the draft's for this export only (not saved). Any export whose model names people (`meta.names`) needs `confirmNames: true`; the error text is the D11 warning.
- **Page size (D8, amended by live fix L11, owner decision Q1): the paper follows the CLIENT.** `report/paper.js` `resolve({ override, profile, msp })`: (1) the per-report override (an export's `pageSize`, else `draft.pageSize`); (2) the client profile's **first-listed** country: Letter for US, CA, MX, PH, CL, CO, VE, A4 for every other country; (3) only when the client has no country (no profile, `'unsure'`, empty): the MSP Brand default, `brand.pageSize`, else Letter when `brand.region` (or `settings().region`) is US or CA, else A4; (4) nothing → A4. The model resolves it itself: `model.meta.pageSize` is never null, and `model.meta.paper = { source: 'report'|'client'|'msp'|'default', country, label, auto: { size, label } }` (`label` e.g. "A4, from client country GB"; `auto` = the size without the per-report choice, the Builder's "Automatic" option). `MODEL.build` takes `opts.paper = paper.mspOf(brand, settings)` (passed by `ipc/report.js viewOf` via `R.mspPaperOf(ctx)` and by `report:issue`). Every print uses `model.meta.pageSize`; `export.pageOf(ctx, draft, requested)` / `paperOf(...)` give the same answer for preflight. Issuing no longer writes the resolved size into the draft (`draft.pageSize` stays the MSP's own choice, null = follow the client); `version.json.pageSize` records what was printed.
- **Cover (L12):** always one page. `render-html.js` puts `rpt-cover--fw<n>` on the cover and `rpt-cover--compact` from 3 frameworks (2-column coverage list, tighter band and client name); the personal-data notice sits above the coverage list; nothing is hidden to make it fit. QA: `LGCR_QA=1 node --test test/cover-fit.smoke.test.js`.
- **File name:** `<client>-<primary pack key>-<yyyy-mm-dd>-v<n>[-DRAFT].<ext>`; CSV adds `-remediation`/`-gaps`. Date = `issuedAt` (issued) or `ctx.now()` (draft).
- **Save path:** `dialog.showSaveDialog(BrowserWindow.fromWebContents(event.sender), { defaultPath: <name>, filters, properties: ['createDirectory','showOverwriteConfirmation'] })` in main; missing extension added; written `<file>.lgcr-tmp` (0600) then renamed. QA: `LGCR_EXPORT_DIR=<dir>` (through `ctx.qa`, so never when packaged) writes `<dir>/<name>` with no dialog.
- **One at a time:** `ctx.exporting` guards every export and issue ("Another export is still running…"); the printer also queues.

### `ctx` additions (all optional; set lazily or injected by tests)
| Field | Notes |
|---|---|
| `printer` | `{ print({ html, footer, pageSize }) → Promise<Buffer> }`; default `pdf.createPrinter({ BrowserWindow, tmpRoot: app.getPath('temp') })` on first use |
| `saveDialog(opts)` | tests only: replaces `dialog.showSaveDialog` (`→ { canceled, filePath }`) |
| `electron` | tests only: replaces `require('electron')` |
| `exporting` | bool, the one-export lock |
| `brand()` read | `{ name, color, logo: { src, alt, decorative }, clientLogo, disclaimer, preparedBy, pageSize?, region? }` (WP13) — passed whole to `renderHtml` and frozen as `brand.json` at issue |

### Version folder (`clients/<i>/<e>/reports/<id>/versions/<n>/`, all sealed)
`model.json` (export model, `meta.draft:false`), `draft.json` (the MSP layer as issued, `state:'issued'`; WP8's Run again reads it), `brand.json`, `report.html`, `report.pdf`, then **`version.json` last** (its presence marks the version issued):
```js
{ schema: 1, kind: 'lgcr-version', reportId, instance, envId, version, issuedAt, issuedBy, snapshotId, supersedes,
  frameworks, primary, template, edition, language, pageSize, names: { people, devices } | null,
  unreadConfirmed: { count, checks, by, at } | null, modelHash /* MODEL.modelHash(model) */,
  hashes: { 'model.json', 'draft.json', 'brand.json', 'report.html', 'report.pdf' /* sha256 hex of the plain bytes */ }, algorithm: 'sha256' }
```
After writing it, `report.json` becomes `{ ...draft, state: 'issued', pageSize, updatedAt: issuedAt }`. The snapshot is kept by WP3's purge because `version.json` names it.

### Exports log (`clients/<i>/<e>/exports-log.json`, sealed)
`{ schema: 1, entries: [{ at, reportId, version, state, client, envId, edition, format, pageSize?, list?, derivedFrom?, sha256, bytes, file, path, by }] }` (newest last, ≤ 5000).

### `report/issue.js` exports
`preflight(model, { lint, brand }) → { ok, blockers: [Item], warnings: [Item], unread: { count, checks, parts } }` with `Item = { code, message, fix: { kind }, items: [{ key, label, … }], confirm? }`. Blocker codes: `expiredAttestations`, `imageAlt`, `lint`, `carried`, `language` (plus `evidence` from the IPC). Warning codes: `unread` (with `confirm: 'Issue with N areas unread'`), `expiredRisks`, `missingFrameworks`. Also `versionRecord(o)`, `writeVersion(store, dir, files, record)`, `verifyVersion(store, dir) → { ok, record, mismatched }`, `fileName({ client, framework, date, version, draft, ext })`, `safePart`, `readLog(store, file)`, `logExport(store, file, entry)`, `sha256`, `bytesOf`, `SCHEMA`, `FILES`, `LOG_MAX`.

### `report/pdf.js` exports
`pdfOptions({ pageSize, footer })` (WP0 option set: tagged + outline, empty header, margins 0.6/0.7/0.55 in), `printHtml({ BrowserWindow, html, footer, pageSize, tmpRoot })` (hidden, sandboxed, `javascript:false` window; `mkdtemp` + 0600 `report.html` via `loadFile`; navigation/pop-ups denied; output must start `%PDF-`; `close()` + await `'closed'`, never `destroy()`; temp folder removed), `createPrinter({ BrowserWindow, tmpRoot }) → { print, busy }` (serial queue), `pageSizeOf`, `PAGE_SIZES`, `MARGINS`, `WINDOW`.

### `report/csv.js` exports
`remediationCsv(model)`, `gapCsv(model)` (pure; BOM + CRLF), `csvCell(v)` (OP formula guard), `LISTS` (`remediation`, `gaps`), `REMEDIATION_HEAD`, `GAP_HEAD`, `BOM`. Remediation: one row per failing/in-part check (per tied MSP recommendation), then open MSP findings, then untied recommendations. Gaps: every control without a technical PASS, in pack order, with its D16 word.

### `ipc/report.js` additions (exports)
`readDraft`, `readRegister`, `writeDraft`, `profileOf`, `brandOf`, `authorOf`, `versionNumber(ctx, pin, id, n)`, `versionView(ctx, pin, draft, n)`, `notWhileClearing`, `reportId`.

### QA
- `LGCR_QA=1 node --test test/pdf.smoke.test.js` (outside the Claude Code sandbox): Electron runs `test/helpers/pdf-smoke-main.js` (3 scenarios × A4/Letter through the real `pdf.js`), `test/helpers/pdf-smoke.py` (PyMuPDF) checks AC-23 and the PDF half of AC-24. `LGCR_SMOKE_KEEP=1` keeps the PDFs.

## WP12 — report builder (S6) and Issue and export (S7)
No new IPC channels or `ctx` fields. The renderer calls the existing WP8/WP10 channels: `report.open/save/preview/preflight/issue/correct`, `export.pdf/html/csv`.

### Screens (registered with `App.register`, both `needs: 'client'`)
- `builder` — params `{ reportId, select?: 'section:<id>' | 'control:<controlKey>' | 'block:<blockId>' | 'warnings', focus?: <focus key> }`. `select` opens that item in the editor (a `block:` id is resolved to its control or section; unknown → the warnings view); `focus` is focused after the shell's h1 focus. Without `reportId` it shows "No report is open". This replaces WP11's builder placeholder.
- `issue` — params `{ reportId }`. S7: pre-flight, edition, Issue, exports; for an issued report, exports of the frozen version and "Correct this version…". WP13's history can link here for an issued version's exports and corrections.
- Body class `is-builder` while the builder is open (wide layout).

### Pre-flight Fix targets (S7 → builder)
`fix.kind` `control` → `builder { select: 'control:<item.key>' }` · `block` → `control:<item.controlKey>` or `block:<item.blockId|item.key>` · `meta` → `section:cover`, focus `fld:cvLang` · `brand` → `brand` screen · `run` → `collect` · `frameworks` → `frameworks`.
FIX-B (B7): the item's `fix.field`, else its `code`, picks the field within a kind: `brand` + `mspName` (or `name`) → `brand { focus: 'mspName' }` (button "Add your MSP name"); `meta` + `preparedBy` → `builder { select: 'section:signoff', focus: 'fld:soPrepName' }` (button "Add who prepared it"). Every other `brand`/`meta` item keeps the routes above.

### `window.LGCR_BUILDER` (renderer namespace, files in `src/renderer/builder/`, load order dialogs → outline → editor → preview → screen → issue)
- Focus keys: `fk(el, key)`, `focusKey()`, `byKey(key)`, `refocus(key, fallback)`, `focusables(root)`. Keys in use: `sec:<id>`, `swi:<id>`, `mvu:<id>`, `mvd:<id>`, `flt:<fail|part|none|nocomment|carried>`, `ctl:<controlKey>`, `ed:title`, `fld:<inputId>`, `cm:<controlKey>`, `act:attest|unattest|risk|unrisk|finding|newFinding|newRec`, `ack:<warningId>`, `conf:<blockId>`, `fe:/fr:<findingId>`, `re:/rr:<recId>`, `gv:/gvc:/gvx:<lcc>`, `grp:<packId>:<group>`, `tb:warnings|export|issue|pv`, `wgo:<warningId>`, `xp:correct`.
- Dialogs: `openDialog(dlg, { returnKey, returnTo, initial })`, `formDialog({ title, intro, fields: [{ name, label, type: text|textarea|date|select|radio|checkboxes, required, value, hint, options, max, rows }], submit, danger, validate, onSubmit, returnKey, returnTo }) → Promise<values|null>`, `today()`, `plusDays(iso, n)`. WP13 can reuse `formDialog` for Brand/History dialogs.
- Outline: `SECTIONS` / `SECTION` (equal to `edits.SECTIONS`, test-enforced), `FILTERS`, `statusOf(control) → { word, tone, glyph }`, `chipOf(control)`, `matches(S, control)`, `moveSection(S, id, by, keepKey)`, `renderOutline(S)`, `sectionAvailable(S, draftSection) → boolean` (FIX-B/B6: false when the draft's section entry or the model's `sections[]` entry has `available: false`, and for `changes` while `draft.prior` is null; the row's switch is then disabled and unticked, described by "Appears from version 2 (after Run again)").
- Editor: `renderEditor(S)`, `field(S, opts)` (autosaving input/textarea/select), `warnSlot(S, token)` / `fillWarnings` / `refreshWarnings` (tokens `narrative`, `commentary:<key>`, `finding:<id>`, `rec:<id>`), `targetOfBlock(S, blockId)`, `canAttest(control)`, `canRisk(control)`, `dialogs: { attestDialog, riskDialog, findingDialog, recDialog, govDialog }`.
- Preview: `renderPreviewPane(S)`, `refreshPreview(S, { now })`, `previewDelay` (ms, default 350; tests set 0).
- Exports: `exportFile(reportId, 'pdf'|'html'|'csv', payload, { names }) → Saved | null` (asks first when `names` is set, then sends `confirmNames: true`), `savedText(Saved)`.
- Session `S` (per open builder): `{ reportId, nav, view, draft, model, lint, readOnly, sel: { kind: 'section'|'control'|'warnings', id }, filters: Set, govNames, visibleControls, els: { outline, editor, preview, root }, pv, queue, savedAt, select(sel, { focusEditor }), save(ops, { message, focus, fallbackFocus, keepEditor }) → Promise<ReportView>, autosave(el, opFn) }`. `save` runs one `report:save` at a time and announces once per save.

### Test helpers
`test/helpers/builder.js`: `bootBuilder({ frameworks, language, create, scenario, brand, snapshot }) → boot() result + { main: { ctx, out, prints, dialogs }, reportId, said: [announcements], open(params) }` — WP11's jsdom boot with `lgcr.report.*` and `lgcr.export.*` answered by the real handlers; `main.ctx.dialogAnswer = opts => ({ canceled, filePath })` scripts the save dialog. `mainCtx(opts)` builds the main-side ctx alone.

## WP13 — history, Run again, Brand (S8, S9)

### IPC (`ipc/brand.js`; channels already in `handle.js CHANNELS`)
| Channel | Payload | Returns |
|---|---|---|
| `brand:get` | `{ color? }` (≤ 32 chars or null) | `BrandView`. With `color`: `slot` is `brandSlot(color)` and `preview: true`; **nothing is saved** (the S9 live ratios) |
| `brand:save` | partial: `{ name?, color? ('#RRGGBB'\|'RRGGBB'\|null), logoAlt?, logoDecorative?: bool, disclaimer?, preparedBy?: { name, role }, pageSize?: 'A4'\|'Letter'\|null, language?: 'en-GB'\|'en-US'\|null, region?: REGION id\|null, removeLogo?: true, removeClientLogo?: true }` | `BrandView`. Limits: name 120, alt 250, disclaimer 2000, person fields 120. A payload with `path`, `filePath`, `file`, `dir`, `directory`, `defaultPath`, `src`, `bytes` or `data` is refused. `logoAlt`/`logoDecorative` need a logo |
| `brand:pickLogo` | `{ target?: 'msp'\|'client' }` (default msp) | `BrandView + { canceled, picked?: { target, from: 'png'\|'jpeg', width, height, bytes } }`. Main's `dialog.showOpenDialog` (PNG/JPEG filter); file size checked (≤ 2 MB) before reading; `secure/images.cleanLogo`; saved at once. Refusals end "Export your logo as PNG or JPEG, up to 2 MB." `client` needs a pinned client and secure storage |

`BrandView = { brand: { schema, name, color: '#RRGGBB'|null, logo: { src, alt, decorative, width, height, bytes, from, at } | null, disclaimer, preparedBy: { name, role }, pageSize, language, region, updatedAt }, slot: brandSlot(...), preview: bool, client: { envId, name, logo: { src, width, height, bytes, from, at } | null, error: string|null } | null, issues: [{ code: 'imageAlt'|'name', message }], limits: { name, alt, disclaimer, person, logoBytes, logoSide }, options: { regions: [{ id, label }], pageSizes, languages }, pageSizeEffective: 'A4'|'Letter' }`.
REGION ids: `GB IE EU US CA AU NZ ZA OTHER` (only used for the default page size: US/CA → Letter).

### `ctx` additions
- `ctx.brand()` (set by `ipc/brand.js register`) → `{ name, color, logo: { src, alt, decorative } | null, clientLogo: { src } | null, disclaimer, preparedBy: { name, role } | null, pageSize, language, region }`. `clientLogo` is the **pinned** client's. This is what WP8 (`report:create` defaults, MSP name), WP10 (preview, pre-flight `imageAlt`, `pageOf`, frozen `brand.json`) and `renderHtml({ brand })` read.
- Optional, tests/QA only: `ctx.nativeImage` (replaces Electron's), `ctx.openDialog(opts) → { canceled, filePaths }` (replaces `dialog.showOpenDialog`), `ctx.electron`. QA hook (development only, via `ctx.qa`): `LGCR_LOGO_FILE=<file>` answers the open dialog.

### Storage
- `branding.json` (store root, **not** under `clients/`): the MSP brand. Owner-only, atomic, `.bak`; not sealed (it is the MSP's own public branding, not client data). Survives "Delete all reports" and removing the key. Read defensively: unknown or invalid fields (a non-PNG logo src, a bad colour) are dropped.
- `clients/<instance>/<envId>/brand.json` (sealed, WP3): `{ schema: 1, instance, envId, logo: { src, width, height, bytes, from, at }, updatedAt }`. Deleted with the client's data; refused with no secure storage.
- Logos are stored as `data:image/png;base64,…` only, re-checked on read (`images.storedLogoOk`).

### `secure/images.js` exports
`cleanLogo(buf, { nativeImage, maxSide = 1200, maxInput = 2 MB, maxStored = 1.5 MB }) → { src, width, height, bytes, from }` (throws `code: 'LGCR_IMAGE'`), `sniff(buf) → 'png'|'jpeg'|null`, `pngChunks(buf) → [{ type, start, end }]`, `stripPng(buf)` (keeps IHDR, PLTE, tRNS, IDAT, IEND; drops bytes after IEND), `pngSize(buf)`, `storedLogoOk(src)`, `MAX_INPUT`, `MAX_SIDE`, `MAX_STORED`, `KEEP`, `ASK`.

### `ipc/brand.js` exports
`register`, `handlers.{get,save,pickLogo}(payload, ctx[, event])`, `brandFor(ctx)`, `viewOf(ctx, { color? })`, `readBrand(ctx)`, `readClient(ctx, pin)`, `clientFile(pin)`, `FILE`, `LIMITS`, `REGIONS`, `PAGE_SIZES`, `LANGUAGES`, `SCHEMA`.

### Renderer screens (`src/renderer/history.js`, `src/renderer/brand.js`, loaded after the builder scripts)
- `history` (needs client): reports with issued versions or a prior; per version **Open**; per issued report **Run again** (confirm → `report:runAgain` → follows `run:progress` for that `runId` → `builder { reportId: <new> }` when the pull lands; a pull that can't start keeps the draft and says so) or **Open the new draft** if one was already run again from its newest version; **Exports and corrections** (→ `issue`); **Compare with version n** for a report with `prior`.
- `version` — params `{ reportId, version }`: read-only details, results counts per framework, Export PDF/HTML of the frozen version (via `LGCR_BUILDER.exportFile`, names warning honoured), the stored HTML in `<iframe sandbox srcdoc>`.
- `compare` — params `{ reportId }`: `report:diff` in four sections `[data-bucket="real|coverage|framework|msp"]`, rows `tr[data-key]`, status words as chips.
- `brand` — params `{ focus?: 'logoAlt' | 'mspName' }` (`mspName`/`brName` added by FIX-B for the A12 blocker) (the S7 pre-flight "Open Brand" fix passes it). `window.LGCR_BRAND.render.delay` (ms before the live colour preview; tests set 0).

### Test helpers
- `test/helpers/fake-image.js`: `fakeNativeImage({ dirty?, big? })`, `solidPng(w, h)`, `withExtras(png)`, `exifJpeg(w, h)`, `SVG_AS_PNG`, `HTML_AS_PNG`, `sizeOf`, `chunk`.
- `test/helpers/wp13.js`: `boot13({ snapshot: 'q1'|false|scenario, withBrand })` (WP11 jsdom boot + real report/export/brand handlers + fake pull: set `main.onRun = view => …` and `emit(progress)`), `issueReport(ctx, id)`, `q1Snapshot()`, `q2Snapshot()` (MFA fixed with the same inspectors; training readable), `Q2`.

## WP14 — QA hardening and release checklist
No new IPC channels, `ctx` fields or `src/` exports.

### `package.json` scripts
`test` (unchanged) · `test:tz` (the whole suite under `TZ=` Europe/Helsinki, Australia/Sydney, America/Los_Angeles, UTC, Asia/Kolkata, Pacific/Chatham) · `test:golden:update` (`UPDATE_GOLDEN=1`, rewrites `test/golden/`; review the diff) · `qa:pdf` (`LGCR_QA=1` PDF smoke, WP10) · `qa:e2e` (below) · `dist:mac`, `dist:win` (unchanged).

### Goldens (`test/golden/`)
- `<scenario>/<packId>.json` for scenarios `northwind`, `empty-env`, `all-errored`, `stale-91d`, `mfa-46-of-47`, `backup-2019` × the 13 ready packs: `{ pack: { id, key, version, edition, unit }, counts: { total, evidenced, pass, part, fail, risk, attested, recorded, awaiting, expired, na, noEvidence, notAssessed, aging, provisional, unread, stale }, policy, checks: [{ key, status, band, modifier }], controls: [{ id, rating, status, word, why, checks, band, modifier, reasons, noEvidence, assessorTest, strict }] }` from `rollup(snapshotOf(name, { now }), loaded, { now })`.
- `<scenario>/model.json`: a client-edition auditor draft over CE, GDPR 32, CIS IG1, PCI (`purpose: 'export'`): `{ meta (subset), provenance, facts, frameworks: [{ id, version, primary, coverage, controls: n }], words: { controlKey: word }, basis (honesty fields), sections: [{ id, on, locked }], issues, html: { headings: [level], sections: [id], controlElements, uniqueControls } }`.
- Fixed clock `2026-11-30T09:00:00.000Z`; keys sorted; must be byte-identical in every `test:tz` zone. A pack change that moves a status, or a model/renderer change that moves a fact or a section, fails here.
- `golden.test.js` also asserts, independently of the files: no PASS/IN PART and `evidenced 0` in `empty-env`/`all-errored`/`stale-91d`; the AC-12 identities; one `h1` and no skipped heading level; each control printed once; cover then basis first; AC-08 and AC-09 words; the TZ variable takes effect.
- `release.test.js`: `build.files`, no extra resources, no test/fixture/golden path or synthetic name in `src/`, zero runtime deps, fuses, `LGCR_*` only via `qa()`, `test:tz` zones, pack versions/dates/https sources (`ins` alone may have none, with "No single standard." on every row).

### End-to-end QA (`test/golden/e2e-synth.js`, `test/golden/e2e-flow.js`; dev only, needs Electron + PyMuPDF)
`npm run qa:e2e`: empties `.qa/wp14/`, starts the app with `LGCR_SYNTH=1 LGCR_USERDATA=.qa/wp14/ud LGCR_EXPORT_DIR=.qa/wp14/out LGCR_PAGE=index.html?screen=connect LGCR_SNAPSHOT=… LGCR_EVAL=<e2e-flow.js>`; the flow clicks Connect → client → profile → frameworks → collect → builder → Export DRAFT PDF and returns `{ ok, steps, reportId, frameworks, edition, pageSize, draft, controlIds, statement, provenance, names }`. The PDF is checked by `test/helpers/pdf-smoke.py` (manifest written beside it) and for synthetic names; a second launch exports the technical edition (`export:pdf { edition: 'technical', confirmNames: true }`) and checks it names people and carries the warning. Prints a JSON summary; exit 1 on any problem. Exports `syntheticNames()` (the `editions.test.js` rule over the Northwind snapshot), which `release.test.js` reuses.

## FIX-A — v0.1 review, Group A (main side)
No new IPC channels and no new `ctx` fields. Shapes that grew (all additive unless marked **changed**):

### Secure (A1)
- `secure/creds.js`: `guardRedirects(target = globalThis) → fetch` wraps the global fetch once (idempotent, marked with `Symbol.for('lgcr.redirectGuard')`): any request whose URL matches `LIONGARD_HOST` (`https://<instance>.app.liongard.com…`) is sent with `redirect: 'error'`; other URLs pass through. Called by `createApiFactory`'s `api()` before it builds a `LiongardApi`, and by `conn:saveKey` before it tests a key. Exports `guardRedirects`, `LIONGARD_HOST`.

### Lookups keyed by renderer input (A2)
- `loader.loadPacks().packs` has **no prototype** (`Object.create(null)`): `loaded.packs[id]` is safe for any string. `edits.SECTION` likewise. `edits.apply` dispatches with `Object.hasOwn(OPS, op.op)`; `export:csv` checks `Object.hasOwn(CSV.LISTS, list)`.

### Packs (A3, A10) — `scripts/build-packs.js`
- New corrections **C8–C12** (not F8–F11: F8/F9 already name 30 Oct items). C8 `ce` A8.R1, C9 `cis-ig1` 10.1, C10 `ins` INS-05, C11 `ins` INS-09: `full` → `partial` (`affectsStatus: true`, `fields` include `rating`). C12: wording only (A7.R4, A7.R9, A8.R2, A8.R5 by hand; 104 rows by the `PLAIN` table). **No shipped pack has a `full` row now**, so no control can print PASS until a future full row exists.
- `run()` also rewrites `ce-plus/controls.json`: its first rows are re-copied from the built CE rows; the CE+ test-case rows are kept.
- Exports `PLAIN`, `plain(text)`, `LINT` (patterns), `lintPack({ pack, controls }) → ['<pack> <row> <field>: <re>']` (row fields name/summary/tested/gap/note; pack fields name/note/scope/lead/banner/unit/groups). `build()` throws if a generated pack fails the lint.

### Edits and the register (A4, A5, A15) — `report/edits.js`
- `RISK_MONTHS = 12`: `risk` op refuses an `until` more than 12 months after now.
- `governanceCites(pack, loaded) → Map rowId → [lcc]` (row governance lccs + pack.governance refs; assessor tests left out).
- `governanceProgress(register, loaded, packIds, now?) → { 'c:<KEY>:<id>': { recorded, of, lccs } }` for controls citing ≥ 2 GVs.
- `marksOf` **changed**: a governance attestation needs **every** cited GV answered "yes"; `at` = earliest answer date, `until` = earliest expiry, `who/role/document/by` from the answer that expires first, `via` = the lccs joined with ", " (was one lcc).
- New drafts have `sections[changes].on = false`; `section` op refuses `changes` on with no `draft.prior` ("What changed appears from version 2 (after Run again)."). `runAgain` puts it back to the template default when the issued draft had no prior.

### Recency (A6) — `report/recency.js`
- `apply(checks, { …, sources })`: with the snapshot's `sources`, each check gets `ageSource` (inspector name or null), `ageBasis` ('evidence' | 'check' | null) and, when rebuilt, `sources: { tools, days, of, excluded: [inspector] }` from evidence sources only. `rollup.effectiveChecks` passes `snapshot.sources` when the recency gate is on.
- Exports `CONTEXT_CAPS` (`['awareness']`), `evidenceSources(check, sources) → { days, tools, of, excluded, ageSource } | null`, `evidenceFor(source, capId)`, `isContext(source, checkKey)`.
- `rollup` R3 (`attestCap`) also caps an `exception` mark at `at` + 12 months.

### Report model (A4, A6, A9, A11, A12, A15) — `report/model.js`
- `locked.checks[k]`: + `ageSource`, `ageBasis`, `excludedSources: [inspector]`.
- `locked.controls[k].statements` (awaiting/expired/na controls citing ≥ 2 GVs, not all yes): `{ recorded, of, lccs, text: 'N of M statements recorded' }`.
- `locked.basis`: + `assessor: [4 strings]` (PASS means…, not the assessor, attestations not verified, scope from GV-11 or "Scope not declared by the client."), + `method: 'Liongard Compliance Reports method 2026.12 (check engine <version>, <commit>)'`.
- `sections[]`: every section has `available` (false only for `changes` without a prior issued version). `appendix-sources` + `upkeep: 'evidence' | null`; `appendix-method.method` **changed** wording, + `rules: [string]`.
- `findings.checks` and `recommendations.groups` never include the `evidence` (inspector freshness) check.
- `issues.preparedBy: boolean`.
- Exports `METHOD(engine)`, `METHOD_RULES`, `METHOD_VERSION`, `methodName(engine)`, `SCOPE_LCC`.

### Renderer of the report — `report/render-html.js`, `report/editions.js`
- Appendix A column "Health" → **Schedule**; `scheduleWord(health, every?)` and `SCHEDULE` exported (Fresh → On schedule, Due/Stale → Overdue, Failing → Failing, Inactive or unscheduled → Not scheduled). Appendix A gains "Evidence upkeep (for your team)" (counts by Schedule word, the fix line; the engine sentence in the technical edition only) and an "Age from" column in the auditor's evidence-age table. The basis lists the assessor sentences and names `ageSource` on AGING/STALE lines; Appendix C prints "Evidence age: <source> last read N days ago".
- `editions.FIX.evidence` no longer says "launchpoint"; the technical edition uses it for the `evidence` check too.

### Issue and export (A12, A14) — `report/issue.js`, `ipc/export.js`
- `preflight` blocker `{ code: 'mspName', fix: { kind: 'brand', field: 'mspName' } }` when `brand.name` (or `brand.mspName`) is empty or no brand is given; warning `{ code: 'preparedBy', fix: { kind: 'meta', field: 'preparedBy' } }` when `model.issues.preparedBy === false`.
- `fileName({ …, edition = 'client' })`: `'technical'` adds `-technical` before `-DRAFT` and the extension; export passes the model's edition.

### Report create (A13) — `ipc/report.js`
- `report:create` language = payload `language` ?? brand `language` ?? `languageOf(profile, brand)`; exported `languageOf(profile, brand) → 'en-US' | 'en-GB'` (first named country US → en-US; no country: brand `region` US → en-US; else en-GB).

### S5 coverage (A7, A11) — `ipc/run.js`
- `coverageOf(snapshot, limits?, { loaded?, packIds? })` → **changed** shape: `capabilities[].state` may be `'error'` with `error: text` (a part error, via `PART_CAPS` cov → security+management, id → identity, mail → email, net → network, stack → backup); context-only sources don't band a capability; `checks: { total, read, unread, scope: 'frameworks'|'all' }` counted after the roll-up gates over the checks the packs cite (never `evidence`); + `anyCurrent`, `allNotCovered`, `upkeep: { of, onSchedule, overdue, failing, notScheduled }`. The run outcome passes the snapshot's packs. Exports `PART_CAPS`.

### S4 coverage (A16) — `report/recommend.js`, `ipc/profile.js`
- Every `coverage` has `basis: 'ceiling' | 'pull'`. `coveragePreview(pack, caps, { commonIndex, settings, evidenced })`: with an integer `evidenced`, basis `'pull'`, `n` = evidenced, text "Liongard evidences N of M <unit> in the last pull". `recommend(profile, { loaded, capabilities, snapshot })` and `evidencedFrom(snapshot, loaded) → (packId) → n | null` (roll-up after the gates, no marks). `profile:recommend { capabilities: 'latest' }` passes the newest pull's snapshot (never returned).

### Tests added
`test/redirect.test.js`; FIX-A cases in `packs`, `parity` (re-rated rows), `model`, `lint`, `recency`, `render`, `run`, `wp11-main`, `issue`, `report-ipc`, `recommend`, `renderer-screens` (`s4-defaults-valid`), `renderer-contrast` (all:unset ↔ :focus-visible); `test/golden/e2e-flow.js` (no S4 workaround; a11y selector) and `e2e-synth.js` (asserts 1 h1, 0 hash links).

## Live fixes — report-content (L3, L4, L5/L6/L9 report side, L8 wording)

### Roll-up (`report/rollup.js`)
- New gate `coverage` (R4, on by default; logged in `packs/CHANGELOG.md`): a check with `unreadItems = max(pop.inScope − pop.evaluated, pop.noData)` > 0 carries `unreadItems`; a PASS becomes `partial` with `coverageCap: true`, `was: 'pass'` and the reason `not every <device|account|person|…> could be read`. Under a STRICT rule a capped check stays IN PART unless what was read has a gap (R1). Exports `unreadItems(pop)`, `nounOf(unit)`.

### Engine fields read (engine-truth; every one optional, absence handled)
- `check.reason`: `{ code, n, text, fix }` (or a plain string). `code: 'seeEvidence'` is ignored (its text is the engine's evidence sentence and can name people).
- `check.noEvidence`: `{ cause: noInspector|inspectorFailing|noData|unread, inspectors, since, text, fix }`.
- `check.pop.noData` (MFA checks).

### Report model check (`locked.checks[k]`) additions
- `unreadItems`, `coverageCap`, `engineReason` (normalised `{ code, text, fix }` | null), `cause` (`noSource|stale|never|failing|noData|unread` | null), `noEvidence` (copy, no fix), `reason` (printed reason for a partial check whose count shows nothing failing; never empty for one), `affected` (technical edition only: `{ names: first 3, more }`; null in the client edition).
- `population` names unread items ("10 of 10 checked pass; 3 of 13 managed endpoints could not be read") and MFA no-data ("1 of 18 people with MFA data have MFA everywhere; no MFA data for 11").
- Facts `check.<k>.unread` (always) and `check.<k>.noData` (when the engine gives it).
- `issues.upkeep`: `{ overdue, failing, notScheduled, total }` from `snapshot.sources` → `issue.preflight` warning `upkeep` (fix kind `run`), never a blocker.
- Key findings / plan / remediation CSV leave out IN PART checks whose population shows every counted item passing (`model.nothingToFix`). Order: severity, then FAIL before IN PART, then controls lifted, then number affected.

### Editions (`report/editions.js`)
- Both editions: `fix = fixOf(check)` (FIX map, reason-matched fix, cause-worded no-evidence fix; "Connect …" only when no system covers the check). Exports `fixOf`, `popText`, `partialReason`, `causeOf`, `hasSource`, `engineReasonOf`, `engineCause`, `scrubPages`, `OPS_PAGES`, `REASON`, `NONE`.
- Client edition: `locked.sources = { kind: 'areas', rows: [] }` (Appendix A = evidence date + systems by area); `appendix-sources.upkeep = null`; the `evidence` check's evidence and fix are ''.
- `scrubPages(text)` removes Ops Portal page names from engine evidence (technical) and from pack `summary` / `tested` / `gap` (both editions).

## Live fixes — engine-truth (L1, L2, L4 Collect half, L5, L6 engine side, L7)
All additive. Notes: `docs/build/live-fix-engine-truth.md`. Engine patches: `src/main/engine/PATCHES.md`.

### Vendored engine (D1 amendment)
- `engine/VENDORED.json` `files[<rel>]` may carry `upstreamSha256` (the Ops Portal file's hash), `sha256` (the patched file's hash, what `verify()` checks) and `localPatches: ['L1', …]`. Patched now: `panels/compliance.js` (L1 L2 L5 L6), `panels/identity.js` (L5 L7), `panels/coverage.js` (L1 L7), `panels/network.js` (L2).
- `engine/PATCHES.md`: one `## <rel>` section per patched file naming each ID in bold (`**L1**`); not vendored (`listFiles` skips it).
- `scripts/vendor-sync.js` adds exports `PATCHES`, `readPatches(engineDir) → Map(rel → text)`, `patchedFiles(engineDir) → [{ file, ids }]`, `markPatched(engineDir, rel, ids)`; `verify()` also reports a patched file with no section, an ID its section doesn't name, or no `upstreamSha256`; `diff()` gives patched files kind `local-patch` (upstream unchanged) or `upstream-changed`; `sync(…, { dropLocalPatches })` throws "Locally patched, nothing copied: …" unless `dropLocalPatches`. CLI: `--dry-run` lists patched files and exits 0 if nothing else differs; `--drop-local-patches`; `--mark-patched <rel> <ID,ID>`.

### Snapshot check (schema 1, `report/snapshot.js` `checkOf`) additions
- `sources`: `tools` is the FULL list (no 4-name cut; displays slice); + `lpIds` (the launchpoints that contributed rows to the check's population), `notUsed` (the capability's other live launchpoints, for disclosure), `basis: 'population' | 'capability'` (fallback when a population names no inspector). `days` = oldest contributing source. Endpoint checks never take printer / NAS / UPS inspectors.
- `pop.noData` (L5, MFA checks, present only when > 0): people / admins with no MFA data in any system. They are out of `evaluated` and never counted as passing or failing. `mfa`: `inScope` = enabled people, `evaluated` = people with MFA data, `passing` = MFA in every system; `privMfa` likewise (admins with no MFA data no longer pass).
- `reason` (L6): `{ code, n, text, fix }` on every `partial` check whose `pop.passing === pop.evaluated`. Codes: `noSignInData`, `sourcesDisagree` (stale), `seatsNeverUsed` (training), `noProtectionData` (malware), `edrUnconfirmed` (edrAll), `jobWarnings` (backup), fallback `seeEvidence` (text = the engine's evidence sentence, may name people). `text` and `fix` of the named codes are count-only and name no Ops Portal page.
- `noEvidence` (L1(g)/L2) on every `none` check except `evidence`: `{ cause: 'noInspector' | 'inspectorFailing' | 'noData' | 'unread', inspectors: [inspector type], since: ISO | null, text, fix }`. `fix` says "Connect …" only for `noInspector`; the check's own `fix` no longer says "Connect …" when an inspector exists.
- `backup` (L2): unit `'backup systems reporting'`; `inScope` = live backup inspectors, `evaluated` = those not `Failing`, `passing` = reporting systems with no job finding. `Stale`/`Due` inspectors are never a FAIL; all failing → `none` with `noEvidence.cause: 'inspectorFailing'`; FAIL only from job findings (≤ 90 days) of reporting systems.
- Snapshot `engine.patches: ['L1', 'L2', 'L5', 'L6', 'L7']` (from the manifest). Snapshot `scope.from` = the oldest source any check actually USED after the recency rule (default limits), not the oldest inspector the client has.

### `report/recency.js` additions
- `apply()` per check, when the snapshot check has `sources.lpIds`: rebuilt from exactly those launchpoints (integrity: every lpId and tool must be found, else the engine's age stands, `ageBasis: 'check'`); + `disclosures: [{ lpId, inspector, days, lastGood, used, text }]` (inspector type only, never the launchpoint name): `used: false` = a stale capability source that contributed nothing ("Managed Printer last read 263 days ago, not used"); `used: true` = a stale source that did contribute while others are current ("… so results from it may be out of date"); + `sources.staleTools`, `sources.lpIds`.
- Mixed contributors (some current, some stale): age = oldest non-stale; a PASS becomes `partial` with reason `REASONS.someStale` ('not every source is current'); a FAIL or partial stays. All contributors stale: NO EVIDENCE · STALE as before, now with `noEvidence: { cause: 'inspectorStale' | 'inspectorNever', inspectors: [ageSource], since, text: '<inspector> hasn’t reported since <YYYY-MM-DD>' | '<inspector> has never produced data', fix }` (an engine `noEvidence` on a check that was already `none` is kept). editions.js reads these through `staleSource` first.
- Exports `bandOfSources(rows, limits) → { band, days, ageSource, used, stale }` (the one rule: stale sources set aside while any is not stale) and `usedDays(effectiveChecks) → int | null`.

### `ipc/run.js` (screen S5)
- `coverageOf().capabilities[].state` follows the report: the worst band (stale > aging > current) of the effective checks (the chosen frameworks') whose used `lpIds` carry that capability; with no such check, `bandOfSources` over the area's evidence inspectors. + `basis: 'checks' | 'sources'`. `newestDays` unchanged (still shown as "Newest data").
- Export `upkeepOf(sources) → { of, onSchedule, overdue, failing, notScheduled }` (Appendix A schedule words), already in `coverage.upkeep`.

### Renderer (`src/renderer/collect.js`)
- After a pull, `#teamUpkeep`: "For your team: N inspectors overdue, N failing, N not scheduled. Fix before issuing: the report shows this evidence’s age." Shown only when one of the counts is > 0. MSP-only screen; never in a report.

### Test helpers
- `test/helpers/live-shapes.js`: `LIVE` (`sprawl-stale-printer`, `mixed-age`, `sprawl-mixed-agent`, `daily-5d`, `fresh-daily`, `daily-5d-backup-failing`, `daily-5d-backup-jobfail`, `mfa-ad-no-field`, `string-booleans`), `liveScenario(name)`, `liveRaw(name) → { s, raw }`, `liveSnapshot(name, { loaded })`, `NOW`.

## Live should-fix — frameworks (L13, L17, pack page names)
Notes: `docs/build/live-should-frameworks.md`. All additive.

### Recommender (`report/recommend.js`, `packs/recommend.json`, schema `recommend`)
- `recommend()` output gains `defaults: [packId]` (the pre-selection: lead baseline, then every Likely required, then further baselines; ready packs only; at most `MAX_FRAMEWORKS` = 4), `cappedDefaults: [packId]` (would have been pre-selected but for the cap) and `alsoRelevantText` ("Also relevant, available on request."). Exports `defaultPicks(items)`, `MAX_FRAMEWORKS`.
- Each item gains `secondBaseline` (bool: a further non-alongside baseline, shown as `tier: 'recommended'`), `coveredBy` (framework id | null: e.g. NIS2 covered by DORA, `tier: 'notApplicable'`, still selectable), `override` (text | null) and `reasonOptional` (tier is recommended).
- `confirm` is non-null only when `tier === 'possible'`. A possible item's `because` is `Possibly applies: If …` (rule `possibly`, else a generic conditional). A settled item whose rule has `answered[field]` and the profile answered that field Yes uses that text ("You said the client is …").
- `recommend.json` (schema-validated): rules may carry `possibly` (string) and `answered` ({ yesNoField: text }); top-level `supersedes: [{ framework, by, when, because, override }]` (applies when `by` is Baseline or Likely required and `when` is definitely true), `secondBaseline` (template with `{lead}`), `alsoRelevant`.

### Frameworks screen (`src/renderer/frameworks.js`) → wizard
- Pre-ticks = `out.defaults` (fallback: the old Baseline + Likely required order).
- `wiz.reasons[packId]` for a Recommended framework left out with no typed reason is the neutral `alsoRelevantText`; `wiz.alsoRelevant: [packId]` lists exactly those. **For report-content:** `report:create` doesn't carry `alsoRelevant` yet (`collect.js` passes `frameworks, primary, recommended, reasons`); until it does, a `draft.removed` entry whose reason equals "Also relevant, available on request." should print under a neutral heading ("Also relevant to this client, available on request: …") without the "Excluded by <MSP>" label (`render-html.js` "Frameworks left out", `model.js` `basis.removed`).

### Roll-up (`report/rollup.js`)
- New gate `patchAge` (R5, on by default, logged in `packs/CHANGELOG.md`): a `patch` check with `status: 'fail'` and no `pop.pastWindow > 0` becomes `partial` with `patchCap: true`, `was: 'fail'`; every `fail`/`partial` patch without that signal carries the reason `WHY.patchAge` = "updates waiting; age and severity unknown". Exports `pastWindow(pop)`.
- **For collect-engine (engine field, optional):** `checks.patch.pop.pastWindow` = endpoints with an update waiting longer than the window (14 days is the strictest, CE A6.R3). Absent today, so every patch FAIL is capped.
- **For report-content:** the patch reason is in `check.reasons` / control `reasons` but not in the check's evidence line (`locked.checks.patch.evidence`); print it there when `patchCap` or the reason is present.

### Packs (`scripts/build-packs.js`, schema `control`)
- Control rows may carry `context: [checkKey]`: checks shown beside the row as context, never scored (CE and CE+ A8.R1: `["assets"]`). **For report-content:** print the context check's population beside the row ("13 of 40 endpoints seen are managed; the other 27 are not tested here").
- Corrections C13-C17 (see `packs/CHANGELOG.md`). `build-packs.js` exports `OPS_PAGE_NAMES` (same source as `editions.OPS_PAGES`); `LINT` rejects every Ops Portal page name, so `scrubPages` has nothing left to do on pack text.
- **For collect-engine (proposed checks, not cited until they exist):** `boundaryPresent` (a firewall exists and reports; CE A4.R1), `fwFirmwareSupport` / `fwFirmwareCurrent` (firmware support and currency; CIS 12.1, CE A6.R1, PCI 6.3.3), so `boundary` can stop counting subscription, HA, health and warranty items against clients.

## Live should-fix — collect-engine (L14, L15, L16)
All additive. Notes: `docs/build/live-should-collect-engine.md`.

### Vendored engine (patches under "Added after the first Ops Portal port" in `engine/PATCHES.md`)
- `engine/api.js` (L16): exports `PACE = { rate: 80, windowMs: 60000, sent: [] }` (the app never raises `rate`; tests may shorten `windowMs`). A client may set `api.onPace = ({ waitMs, calls }) => …`, called before each self-throttle wait. `api.stats = { retries, busy, serverErrors, retryWaitMs, throttleWaits, throttleWaitMs, lastGoodRuns, lastGoodSkipped }` (counts only). `_systems()` skips `lastGoodRun()` for a launchpoint whose record has an empty `System` and whose latest run names no system, or whose `Status` is Discovered.
- `engine/panels/licences.js` (L16): licence-rule reads run together, seat reads start alongside; `collect(api, env, { cov, id, seats: false })` skips seat reads.

### `report/snapshot.js`
- `pull(api, env, { signal, deadline, onPart, onPace, skip, clock })`: `onPart` events gain `calls` and the state `'skipped'`; `onPace({ waitMs, calls })`; `skip: { partKey: reason }` (only `lic` today) keeps the part as `{ error: reason, skipped: true }`; `clock: () => ms` (monotonic, injected) for timings. The `lic` part receives the tracked `cov`/`id` promises and `seats: false`. `raw` gains `itemErrors` and `diagnostics`.
- Exports `countReads(api, als)`, `itemErrorsOf(tally, settled)`, `READS` (per-part nouns), `CHECK_PART` (`{ training: 'lic' }`).
- Snapshot (schema 1, optional fields):
  - `itemErrors?: { [part]: { reads, failed, busy, lists, text } }` (L15). Per-item reads (`evaluate`) and lists (`inventory`) that failed inside a part that otherwise finished. `text` like "3 of 40 device reads failed (Liongard busy)" / "the device list couldn’t be read (Liongard busy)"; causes: Liongard busy (429), no permission (403), Liongard took too long, Liongard didn’t answer. Each `text` is also appended to `truncated` (so the Compliance basis prints it as "Cut short: …"). Any item error makes `state: 'partial'`; `check()` refuses `complete` with item errors.
  - `skipped?: { [part]: reason }` (L16). Not a part error; state unaffected. The checks of `CHECK_PART` for a skipped part are `none`, `unread: true`, evidence = the reason.
  - `diagnostics?: { totalMs, calls, retries, busy, serverErrors, retryWaitSec, throttleWaits, throttleWaitSec, lastGoodRuns, lastGoodSkipped, parts: { [part]: { state: done|error|skipped, ms, reads, failed } } }` (L16). Numbers only; `null` where the client (synthetic) has no counters or no clock was given.
  - `engine.patches` now includes `L16`.

### `ipc/run.js`
- `run:progress` running events carry `calls`; `partState` may be `'skipped'`; new `{ runId, envId, state: 'running', pacing: { waitSec, calls }, message }` (at most one per wait).
- RunView gains `calls`, `pacing`; `done` counts skipped parts.
- Outcome (done/partial) gains `calls` and `diagnostics` (counts only).
- `run:status` gains `names: { packId: framework name }`.
- `coverageOf()` gains `itemErrors: [{ part, label, text, failed, reads }]`, `skipped: [{ part, label, text }]`, `neverRead` (distinct enabled evidence launchpoints for a listed area that have never produced data), `frameworks: [{ id, name, unit, evidenced, total, low }]` (the report roll-up's own N of M, no marks; `low` under 15%). `truncated` now counts only lists cut short (not item errors).
- Exports `citedChecks(loaded, packIds) → Set`, `skipFor(loaded, packIds) → { lic?: reason }` (licences collected only when a chosen framework cites `training`; everything when packIds is null or names an unknown pack), `LOW_SHARE`.

### Renderer
- `status.js` `PART.skipped` ("Not needed").
- `collect.js`: "Report on:" uses framework names (`run:status` names; ids in capitals as fallback). Running view: `#runCalls` ("N calls to Liongard so far."), `#runPacing` ("Pacing requests to stay under Liongard’s rate limit: continuing in N s (M calls so far)."). Finished view: `#readErrors` lists part errors and item errors; the clean banner says "Liongard answered every request; N inspector(s) ha(s/ve) never produced data." when `neverRead > 0` (else "Every part was read."); a skipped line; `#fwEvidenced` ("<Framework>: Liongard evidences N of M <unit>.", with an attestation-workbook note under 15%); `#runCallsDone`.

## Live should-fix — report-content-2 (L19, L20, L24, L13 report wording)
All additive. Notes: `docs/build/live-should-report-content-2.md`.

### Roll-up (`report/rollup.js`)
- `Framework.stale` now counts **controls** (`band === 'stale'`, i.e. NO EVIDENCE · STALE), the framework's unit like `aging`. New `Framework.staleChecks`: the cited checks whose evidence is stale (a check count; not printed under a controls table).

### Report model (`report/model.js`)
- Facts `sources.active` (launchpoints whose health is not `Inactive`, the engine's "live" set) and `sources.current` (active with `Fresh` or `Due` data); `sources.count` unchanged (every launchpoint).
- `locked.basis.inspectors = { configured, active, current: '<n> of <active> active inspectors have current data (<configured> configured)', line: '<configured> inspectors configured · <active> active' }`. The technical edition's `evidence` check prints `current` as its evidence sentence.
- `summary` section content adds `risks: [{ key|null, name, word, status, severity, text, why, controls }]` (top 3 by plan order, count-only; a `key: null` row names checks with no current evidence when fewer than 3 risks), `plan: 'plan'` (key of `blocks.plan`), `ask: { label, text }` (from "What we need from you", counts with units), `explain` (`TEXT.checksVsControls` when any check passes or is in part). Fact label `Checks with no evidence` → `Checks (tests) with no evidence`.
- `blocks.plan`: BlockView, `kind: 'plan'`; the MSP's (`origin: 'msp'`, label `What <MSP> will do this quarter`) or the suggested line (`origin: 'template'`, label `… (suggested from the Liongard results)`). Linted as MSP text; an unconfirmed carried plan is in `issues.unconfirmedCarried` and drops out of an export.
- `findings.checks[].toFix`: "17 people to fix" / "1 endpoint to fix" (`editions.toFixText`).
- `basis.removed[].kind: 'excluded' | 'available'`. `available` (L13) = left out with the neutral scope line `Also relevant, available on request.` (packs/recommend.json `alsoRelevant`), an empty reason, or `removed[i].alsoRelevant === true`; its `reason:removed|<packId>` block is `origin: 'template'`, label `Also relevant to this client`, text `Available on request.`.
- Starter summary: "Checks that fail" capped at 3 + "and N more"; the checks-vs-controls sentence; attested counts name the framework unit.
- Exports + `findingsOf(L)`, `topRisks(L, findingChecks)`, `planText(findingChecks, who)`, `askText({ awaiting, risks, gov, listed })`, `TOP_RISKS` (3); `TEXT.checksVsControls`, `TEXT.inspectors(configured, active)`, `TEXT.inspectorsCurrent(current, active, configured)`, `TEXT.alsoRelevantLabel`, `TEXT.alsoRelevant`.

### Edits (`report/edits.js`, additive)
- Op `plan { text|null }` → `draft.plan` Block (`cites: ['all']`); null/empty → the suggested line. `confirm { id: 'plan' | <plan block id> }` confirms a carried plan; `runAgain` carries `plan` like the narrative. A draft without `plan` reads as null (no schema change).

### Editions (`report/editions.js`)
- Exports `capList(names, { cap = 3, sep = ', ', open })` (de-duplicated, "Name (5)", "a, b, c and N more"; `open` → "and more"), `tidyLists(text)` (applied to the engine's evidence sentences in the technical edition; leaves lists with parentheses and short lists without repeats as written), `riskOf(check) → { text, why } | null`, `RISK`, `ACTION`, `toFixText(n, unit)`, `NOUN`, `LIST_CAP`.

### CSV (`report/csv.js`)
- Remediation head: `Report, Version, Client, Type, Reference, Title, Status, Freshness, Severity, Affected, Population, Frameworks, Controls affected, Suggested fix, Raised by, Priority, Effort, Target quarter, Owner, Due, Price`. Gap head: `Report, Version, Client, Framework, Framework version, Control, Control name, Group, Status, Freshness, Why, …` (rest unchanged).
- `Status` = the D16 base word (no ` · `); `Freshness` = `Aging`/`Stale` from the word's modifier, else the evidence band (`Current`/`Unknown`), '' for MSP recommendations. `Priority` = the MSP recommendation's priority, else from severity (`PRIORITY`: critical/high → P1, medium → P2, low → P3); MSP findings too. Still count-only (L8). Exports + `PRIORITY`, `priorityOf`, `freshnessOf`, `splitWord`.

### Renderer (`report/render-html.js`, minimal additive edits, owner report-layout)
- Executive summary: "Top risks · from the Liongard evidence" (ordered list, chip + plain-English sentence + why), then `blocks.plan`, then the `ask` note, then the At a glance tiles (+ `explain` under them).
- Results by framework: the evidenced/aging/stale line names the unit ("N requirements with no evidence because the evidence is stale").
- Key findings: `<toFix>.` instead of "N to fix.".
- About this report and client Appendix A: the inspector row label is `Evidence sources: <basis.inspectors.line>` (fallback the old label).
- About this report: `removed` with `kind: 'available'` print as one line under "Also relevant to this client" ("Available on request: A; B."), not under "Frameworks left out".

## Live should-fix — report-layout (L18, L21)
Rendering only; no model, edit or schema change. Notes: `docs/build/live-should-report-layout.md`.

### Renderer (`report/render-html.js`)
- Exports + `TECH_MARK` (`' (technical edition: names people)'`) and `KEEP_ROWS` (6).
- L21: when `model.meta.edition === 'technical'`, `titleOf` (the `<title>`, so the PDF Info title) ends with `TECH_MARK`; `footerTemplate(model)` appends it to the provenance line as a no-wrap bold span (every printed page); the HTML export's `.rpt-docfoot` carries it too. The client edition is unchanged.
- L18 executive summary: the At a glance panel is `.rpt-locked.rpt-locked--glance` and ends with `<p class="rpt-closing">` = `model.TEXT.closing`. A **template** narrative block whose text ends with that sentence prints without it (the model's `blocks.narrative.text` keeps it); MSP narrative text is never altered.
- L18 control-by-control: collapsed rows wrap each group as `<div class="rpt-ctlgroup[ rpt-ctlgroup--keep]">` (h4 + table; `--keep` when the group has ≤ `KEEP_ROWS` rows). Expanded rows wrap the h4 with the group's first `.rpt-ctl` as `<div class="rpt-ctlgroup rpt-ctlgroup--head">`; the rest follow unwrapped. `data-ctl` count and heading levels unchanged.
- L18 Appendix A: both source tables have `class="rpt-srctab"` and a `<colgroup>` (named: 30/18/16/14/12/10 %; by inspector type: 24/18/9/19/12/9/9 %). The named table's Schedule cell is the schedule word only (`sources.rows[].why` is no longer printed).

### Stylesheet (`report/report.css`)
- Print: `.rpt-docfoot{display:none}` (screen/HTML export only).
- `.rpt-ctlgroup--keep, .rpt-ctlgroup--head {break-inside:avoid}`; first row of a long group `break-before:avoid`.
- `.rpt-template > p:last-child {break-before:avoid}`; `orphans:3; widows:3` on report `p`, `li`, `dd`.
- `.rpt-fwres table{width:100%}`; `.rpt-srctab{table-layout:fixed}`.
- Summary: `.rpt-risks` styles (items never split); KPI tiles tighter (20pt numbers); an odd last tile spans both columns; `.rpt-locked--glance{break-inside:auto}` (tiles never split, the label stays with the first row).

### Tests
- `test/live-should-report-layout.test.js` (normal suite); `test/page-map.smoke.test.js` + `test/helpers/page-map-main.js` + `test/helpers/page-map.py` (LGCR_QA=1); shapes in `test/helpers/layout-shapes.js` (`layoutModel(name, { edition, country, template })`, names `fw4`, `sparse`, `heavy`).

## Live should-fix — mfa-exclusions (L22, owner decision Q3)
All additive. Notes: `docs/build/live-should-mfa-exclusions.md`.

### Storage
`clients/<instance>/<envId>/exclusions.json` (sealed, per client): `{ schema: 1, instance, envId, items: [{ name, reason: 'service'|'break-glass'|'msp', note, by, at }], updatedAt }`. No default list.

### IPC (`ipc/exclusions.js`; channels added to `CHANNELS` and preload `window.lgcr.exclusions`)
| `window.lgcr.` | Channel | Payload → result |
|---|---|---|
| `exclusions.get()` | `exclusions:get` | → `ExclusionsView` |
| `exclusions.save(p)` | `exclusions:save` | `{ items: [{ name, reason, note? }] (0..200) }` → `ExclusionsView`. Replaces the list; every item needs a reason; names de-duplicated (case and spacing ignored); refused while report data is being cleared |
| `drift.get(p)` | `drift:get` | `{ baseline?: id }` → `DriftView` (ipc/drift.js): the newest pull of the pinned client against a baseline (an issued version `v:<reportId>:<n>`, a draft `d:<reportId>` or a pull `s:<snapshotId>`); default = newest issued version with older evidence, else draft, else the previous pull. `reason` = `noEvidence` \| `onePull` \| `noNewEvidence` when there is nothing to compare. Read-only |
| `drift.export(p)` | `drift:export` | `{ baseline?, format: 'pdf'\|'html'\|'csv', edition: 'client'\|'technical', pageSize?, language?, confirmNames? }` → `{ file }` \| `null`. Client edition = counts only; technical edition names devices and accounts and needs `confirmNames: true` |
| `annex.status(p)` | `annex:status` | `{ reportId, version? }` → `{ available, reason: null\|'noEvidence'\|'beforeAnnex'\|'snapshotGone', message, frameworks: [{ packId, key, name, rows }], rows, names }`. Evidence annex (3 Dec 2026): whether the report's evidence pull kept item lists |
| `annex.export(p)` | `annex:export` | `{ reportId, version?, format: 'pdf'\|'html'\|'csv', pageSize?, confirmNames: true }` → Saved \| `null`. One PDF/HTML per framework (a folder when several), one CSV with every row; always names people and devices, so `confirmNames` is required; logged with `edition: 'annex'` and the annex SHA-256 |
| `app.about()` | `app:about` | → `AboutView = { product, version, packaged, pilot, system, arch, electron, engine: { opsPortalVersion, commit, intact }, packs: [{ id, name, version, reviewBy }], instance, releaseNotes }` (ipc/about.js, 4 Dec 2026). Never the key, client names or report content |
| `app.copyDetails()` | `app:copyDetails` | → `{ ok, text }`: "Copy details for support" puts `text` (version, system, engine, packs, instance host) on the clipboard |
| `app.open(p)` | `app:open` | `{ target: 'releaseNotes'\|'licences' }` → `{ ok, message? }`: opens this version's GitHub release notes, or Electron's bundled licence list (installed app only) |
| `app.onShow(fn)` | event `app:show` | `fn({ screen: 'about' })` when the app menu's About item is chosen (macOS app menu, Help menu elsewhere) |
`ExclusionsView = { envId, items, updatedAt, reasons: { id: label }, candidates: [{ name, checks: ['mfa'|'privMfa'], kind, suggested: { why, reason } | null, listed }], from: { snapshotId, pulledOn } | null, lintShare: 0.2 }` (candidates = accounts the newest pull names in the MFA checks; MSP screen only). Exports `register, handlers, itemsFor(ctx, pin), readRecord, fileOf, viewOf, FILE`.

### `report/exclusions.js` exports
`apply(snapshot, items, { msp }) → { snapshot, summary|null }` (pure, never mutates), `suggestions(snapshot, items)`, `candidates(snapshot)`, `normalise(items, { by, at, prior })`, `statusOf(key, pop)`, `evidenceOf`, `technicalLine(summary, key)`, `unmatchedLine(summary)`, `lineOf(n, msp)`, `keyOf`, `newRecord(pin)`, `REASONS`, `REASON_WORDS`, `SUGGEST`, `CHECKS` (`mfa`, `privMfa`), `LINT_SHARE` (0.2), `MAX_ITEMS`.
- Applies only to accounts the engine names in the check (those missing MFA): `inScope − n`, `evaluated − n`, `passing` unchanged, item removed, engine evidence sentence rebuilt. Status recomputed with the engine rule; a check that was not a pass and would pass only because of exclusions is `partial` with `reason: { code: 'excluded', n, text, fix }` and `mfaExcluded.capped`. Snapshot check gains `mfaExcluded: { count, inScope, line, capped }`. A listed name the pull doesn't name changes nothing (technical edition says so).

### Report model
- `model.build(…, { draft, register, exclusions }, …)`: `ipc/report.js viewOf` and `ipc/export.js issue` pass `itemsFor(ctx, pin)`. An issued version keeps its stored model, so later list changes never reach it.
- `locked.checks[k].excludedAccounts = { count, line: 'N accounts excluded by <MSP>', capped }`; `population` gains `; <line>`; fact `check.<k>.excluded`.
- `model.exclusions = { count, listed, line, reasons: { service, 'break-glass', msp }, checks: { k: { count, inScope, line, capped, over } }, over: [k], unmatched (count), names, unmatchedNames, unmatchedLine? }`; `names`/`unmatchedNames` are null in the client edition (`detail.exclusions` → technical only).
- Editions: client evidence + "N accounts excluded by <MSP>." (skipped when capped: the reason says it); technical evidence + "Excluded by <MSP>: name (reason), …." and, on `mfa`, the still-counted listed names.
- Lint (`report/lint.js`): code `exclusions`, `blockId: 'exclusions:<checkKey>'`, term `"<n> of <inScope> accounts"`, when a check's share > 20%. Acknowledged like any warning; blocks Issue until then.

### Renderer
`src/renderer/builder/exclusions.js` (loaded after `builder/issue.js`): `B.exclusionsBox(S)`, `B.citesMfa(control)`. Shown in the control editor of any control citing an MFA check and under Control-by-control evidence. `screen.js` adds `S.reload({ message, focus })` (re-opens the report after a change outside the draft).

## Live should-fix — qa-harness (L23)
Dev and test only; nothing in `src/` changed.
- `test/helpers/live-scan.js`: `scanBundle({ model, result?, pdfs?, files?, screens? }) → [problem]` (empty = pass), `scanDir(dir)`, `loadDir(dir)`, `intendedProfile(env)`, `profileDiff(want, saved)`, `htmlText(html)`, `hasSource(check)` (= `tools.length > 0` and `cause` not `noInspector`/`noSource`). CLI `node test/helpers/live-scan.js <run dir>...` exits 1 on any problem. A file is the technical edition when its name contains "technical".
- `test/helpers/pdf-pages.py <out.json> <pdf>...` → `{ basename: { width, height, title, pages: [{ text, body, foot }] } }` (footer band = bottom 48 pt; body excludes the DRAFT watermark; same split as `page-map.py`).
- Live run folder (`.qa/live/<slug>/`): `result.json` gains `savedProfile` (the profile read back after Save, from `flow.js`); `pdf-text.json` is written by `scan.py`.
- `.qa/live/run.js <slug>... [--scan-only]` → runs each client, then `python3 .qa/live/scan.py <slugs>`; exit 0 only when every run is ok and the scan is clean (2 = usage).
- Scan rules (hard failures): bad tokens; per PDF page "Page i of n", DRAFT (draft) / none (issued), provenance line after the cover, body ≥ 200 characters; every `locked.controls[*].id`; page size = `meta.pageSize` ±2 pt; technical: "This file names", title and every footer end/carry "(technical edition: names people)"; NO EVIDENCE beside an "N of M" count ("0 of 0" allowed) in text or in a NO EVIDENCE check's `population`/`evidence`; "Connect … to Liongard" in a sourced check's `fix`/`evidence`, in the "No evidence for: … Connecting" sentence for a sourced check, or anywhere when every check has a source; client files: upkeep words, e-mail addresses, "technical appendix"; any file: Ops Portal page names; `result.ok` false, an export error, `savedProfile` ≠ intended answers.

## Framework-native — pack-data (1 Dec 2026; spec `docs/research/2026-12-01-sample-reports/SPEC.md` S1)
Data and loader only. Renderer, model, linter and CSV packages read these fields; none of them may branch on a pack id (G8). Every field is optional: a pack with no `report` block, or a row with none of the new fields, renders exactly as before.

### `pack.json → report` (schema `$defs.report`, `additionalProperties: false`)
```js
report: {
  view: 'table'|'grid'|'strategy'|'soa'|'profile',          // required. ce, ce-plus, cis-ig1, hipaa, ins, nis2, dora, gdpr32, popia: table; pci: grid; e8: strategy; iso: soa; csf: profile
  notOfficial: string ≤400,                                  // required. "Mapped to <framework> terms. Not <official form>." First line of the pack box and under the cover coverage line (S2b, G5)
  rowNoun?: string ≤40,                                      // column header word: Requirement, Outcome, Strategy, Control, Safeguard, Question, Measure, Article, Provision, Section, …
  refLabel?: string ≤300,                                    // explains the row `xref` line / idPrefix once per framework (group caption or legend)
  idPrefix?: /^[A-Z][A-Za-z]{0,7}\.$/,                       // display-only ID prefix (iso: 'A.'). Row IDs, control keys and governance refs are unchanged
  disclaimers?: [string ≤400] (≤12),                         // S2c, printed in the pack box
  vocab?: { label: string ≤80, owner: 'client'|'assessor',   // S5. assessor: legend "nearest term" column only, never per row (G6). client: also "Suggested <label>" per row
            map: { pass, inpart, fail, risk, attested, awaiting, na, noEvidence },   // all eight required, each ≤80. Keys = rollup status family (partial→inpart, recorded→attested, expired→awaiting; na with noEvidence→noEvidence)
            notes?: { inpart?, risk?, attested? } },          // ≤400 each, printed under the legend
  superGroups?: [{ title: string ≤120, groups: [groupKey] }],// S6. Loader: groups exist in pack.groups, each once, in row order, and cover every group with rows
  lint?: [string 2..120] (≤60)                               // S3. Each is a RegExp source: new RegExp(src, 'iu'). Loader checks it compiles. Pack-specific only; the global seed ("Report on Compliance", "awarded", …) belongs in lint.js
}
```
`vocab` present: ce, ce-plus, pci, e8 (assessor); iso, csf, hipaa, ins (client). Absent: cis-ig1, nis2, dora, gdpr32, popia (no official scale). `superGroups`: pci (six goals), ins (four topic clusters). G7 is enforced in `test/fw-pack-data.test.js`: only `map.pass` may be a passing term, and an assessor `map.pass` is always qualified ("…, pending …" / "if the assessor agrees").

### `controls.json` row fields (schema `$defs.control`)
- `xref?: string ≤60`: the framework's own reference, printed under the ID in mono small type (S4). ce/ce-plus `Q A7.14–A7.17 (Danzell v16)`; nis2 `IR 2024/2690 Annex …`; dora `RTS 2024/1774 Art …` or `see RTS …` (our mapping); gdpr32 `see ICO security outcome …`. Only Confirmed references (verification.md).
- `badge?: 'R'|'A'|'Standard'`: HIPAA only (all 44 rows). `ra` stays as it was.
- `autoFail?: boolean`: ce/ce-plus A6.R3, A6.R4, A7.R4. Suggested marker wording that is accurate for all three: "Some answers to these questions are marked as automatic fail of the self-assessment." (A7.15 is not a plain "No"; verification.md §1.)
- `prep?: [string ≤300] (1..12)`: "Before the Certification Body's test" list (S14), ce-plus TS.Scope and TC1–TC5. Loader refuses `prep` on a row not rated `not_assessed`.
- `milestone?: integer 1..6`, `superseded?: string ≤200`: schema only (S22, later); no pack uses them.

### `report/loader.js` additions
`REPORT_VIEWS` (frozen list of the five views), `reportOf(pack) → pack.report | null`, `checkReport(pack, controls) → [error]` (called by `checkPack`; a failing pack is Unavailable like any other schema error).

### `scripts/build-packs.js` additions (dev only)
Exports `ASSESSOR`, `REPORT`, `ROW_FIELDS`, `REWRITES`, `HIPAA_STANDARDS`, `INS_ROWS`, `reportStrings(report)`. Corrections gain optional `rowGroups` and `order` (C23); `lintPack` also lints the report block, `xref` and `prep`.

## Framework-native — model-lint (1 Dec 2026; spec `docs/research/2026-12-01-sample-reports/SPEC.md` S1, S2d, S3, S5, S9, S12, S15, S17, S19; CSV side of S4, S10, S11, S19)
Model, linter, edits and CSV only. Nothing branches on a pack id (G8): views come from `report.view`, flags from row fields. A framework whose pack has no `report` block gets none of the keys marked *(report)*; S15, S17 and S2d apply to every report. No status, word or fact changes (test: the same facts and words with and without the blocks). Notes: `docs/build/fw-model-lint.md`.

### `locked.frameworks[i]`
- `report` *(report)*: `clone(pack.report)`, unchanged (S1). `report.lint` is linter input only: never print it.
- `strategy` *(view `strategy`)*: `{ target: 'Maturity Level One', short: 'ML1', overall, level: 'notMet'|'notShown'|'indicated', rows: [{ key, level, indicative, evidenceType }] }`. Per row: FAIL or RISK ACCEPTED → `ML1 not met on Liongard evidence`; PASS on a `full` row → `ML1 indicated (not assessed under ASD's process)`; anything else → `ML1 not demonstrated`. `overall` = the weakest row's form with `Maturity Level One` (S9, owner Q2). These three forms are the only ones; "achieved" never appears.
- `grid` *(view `grid`)*: `{ heading: 'Our statuses, not PCI DSS findings', words: [8 legend words], rows: [{ group, title, superGroup|null, counts: { '<base word>': n }, rows }] }`, one per group in pack order. Counts leave out principal rows that have sub-rows (S8, owner Q4).

### `locked.controls[k]`
- Row fields *(report data)*, only when the pack row has them: `xref`, `badge`, `autoFail`, `prep`, `milestone`, `superseded` (S1).
- `displayId` *(report with `idPrefix`)*: e.g. `A.5.1`. Keys and `id` are unchanged.
- `suggested` *(vocab owner `client` only)*: `{ label /* "Suggested …" */, term }` from `vocab.map[vocabKey(c)]` (S5d). Never present for an assessor vocabulary (G6).
- `autoFailText` *(row `autoFail`)*: `TEXT.autoFail`, "Some answers to these questions are marked as automatic fail of the self-assessment." Print it under the chip (S12).
- `indicative` *(view `strategy`)*: the row's indicative line (S9).
- `subRows: [controlKey]`, `principalText: 'see sub-requirements'` *(view `grid`)*: a principal requirement with sub-requirements prints `principalText` instead of its chip (S8).
- `checkRating` *(view `profile`)*: `{ pass, of, text: 'N of M checks passing' } | null` (S11 Rating; never a percentage).
- `evidenceType` (every control, S15): `Configuration read (automated)` (PASS / IN PART / FAIL / RISK ACCEPTED) · `Client statement` (ATTESTED) · `No current evidence` (NO EVIDENCE) · `Not assessed` (AWAITING ATTESTATION, NOT ASSESSED).
- `evRefs: ['EV-nn']` (every control, S15): the index refs of the inspectors behind its checks; only for `Configuration read` and `No current evidence`; `[]` otherwise. Every control with a Liongard result has at least one.

### `locked` and `locked.basis`
- `locked.evidenceIndex: [{ ref: 'EV-01', inspector, asOf: 'YYYY-MM-DD'|null, systems, line: 'EV-01 Microsoft 365, data as of 2026-11-30, 3 systems' }]` (S15). One per inspector type, sorted by name; disabled launchpoints left out; no launchpoint or system names, so both editions keep it. Also `sections['appendix-sources'].index`.
- `basis.packs[i].notOfficial`, `basis.packs[i].disclaimers` *(report)* (S2b/c).
- `basis.points: [4 strings]` (S2d: only matters seen; management responsible; no third-party reliance; not for comparison) and `basis.sampling` (S15 no-sampling sentence). Every report.
- `basis.vocab: [{ packId, name, label, owner, footnote, rows: [{ word, term }] /* the 8 legend words */, notes: [{ key: inpart|risk|attested, word, text }] }]` (S5b/c), one per framework with `report.vocab`; `[]` when none. Footnote: assessor "Indicative only: the formal finding is the assessor's."; client "A suggestion only: the status is the client's own to decide." Also `sections['appendix-method'].vocab`, with `resultHeader: 'Liongard result'` (S5a).

### Sections
- New section **`working`**, "Where the evidence shows controls working" (`edits.SECTIONS`, band `body`, **locked**, between `recommendations` and `needs`; the builder's `outline.js` copy matches). Content `{ line: 'At the time of collection and based on the evidence Liongard read.', empty: 'No check passed in full on this evidence.', checks: [{ key, name, word, population, controls, frameworks }] }`: only PASS checks (never `evidence`), most controls first (S17). A draft saved without it gets it (`model.build` runs `edits.mergeSections`).
- `findings.checks[]`: when the primary framework has a FAIL / IN PART / RISK ACCEPTED row flagged `autoFail`, the checks behind those rows come first (plan order within each part) and carry `autoFail: [controlKey]` (S12). Otherwise unchanged.
- `results.rows[i]` *(report)*: `view`, plus `strategy` / `grid` (same objects as on the framework).
- `controls.frameworks[i].view` *(report)*; each group gains `evidenced`, `total`, `line: 'N of M <unit> with technical evidence'` *(report)* (S10).
- `recommendations` *(primary has a report)*: `advisoryLabel: 'Advisory note (not a <primary name without parentheses> requirement)'`; `groups[i].advisory: true` and `model.recommendations[i].advisory: true` when none of the checks is cited by the primary framework (S19: backup in a CE-primary report).

### Edits (`report/edits.js`, additive)
- `recommendation` op: optional `retestOn` (YYYY-MM-DD, a real date), `resources` (text ≤ `MAX_RESOURCES` 2,000), `delivery: 'internal'|'external'` (`DELIVERIES`). Keys are absent when not given. Model adds `deliveryLabel` (`Internal (client team)` / `External (MSP)`; `model.DELIVERY`).

### Linter (`report/lint.js`)
- `GLOBAL_SEED` (every report, code `assurance`): Report on Compliance, Attestation of Compliance, Statement of Applicability (not after "input to (your|the|its|our)"), Readiness Action Plan, Self-Assessment Questionnaire, awarded, audit report, assurance rating.
- `packPatterns(model)`: each `locked.frameworks[].report.lint` source as `new RegExp(src, 'giu')`, so a pack's phrases warn only when that pack is in the report. Term = the matched text; acknowledged like any warning.

### CSV (`report/csv.js`; columns appended so earlier positions are unchanged)
- `GAP_HEAD` + `Reference` (row `xref`), `Badge` (row `badge`). Control column prints `displayId` when present (ISO `A.5.1`).
- Gap CSV client-to-complete columns after `GAP_HEAD`, blank, only when a framework in the report has the view (`model.CLIENT_COLUMNS`): `soa` → Applicable, Justification, Owner, Last reviewed; `profile` → Priority, Goals (owner Q7). `clientColumns(model)`.
- `REMEDIATION_HEAD` + `Requirement` (`<packId> <group>`, or `<packId> <id>` for a pack with no groups, de-duplicated; from the check's open controls, the finding's controls, or the recommendation's checks' controls) and `Delivery` (MSP recommendations only). `requirementOf(model, keys)`.

### `report/model.js` exports (additive)
`EVIDENCE_TYPE`, `STRATEGY`, `CLIENT_COLUMNS`, `LEGEND_KEYS`, `DELIVERY`, `ROW_FIELDS`, `vocabKey(control)`, `evidenceIndexOf(sources)`, `evidenceTypeOf(control)`, `autoFailFirst(locked, findings)`, `strategyOf(locked, fw, keys)`, `gridOf(locked, fw, keys)`, `shortName(name)`; `TEXT` + `basisPoints`, `noSampling`, `resultHeader`, `legendFootnote`, `autoFail`, `gridHeading`, `seeSub`, `working`, `workingEmpty`, `advisory(name)`.

## Framework-native — render (1 Dec 2026; spec `docs/research/2026-12-01-sample-reports/SPEC.md` S2b-c, S4-S6, S8-S12, S14, S15, S17, S19; notes `docs/build/fw-render.md`)
Rendering only. The renderer branches on `locked.frameworks[].report.view`, never on a pack id (G8). A pack with no block prints its pack box, results and control tables as before.

### `report/templates/{qbr,auditor}.json`
- `clientColumns: boolean`. auditor `true`, qbr `false`. When true, soa/profile blocks print `model.CLIENT_COLUMNS[view]` as blank fields under "For the client to complete" (owner Q7). Never in the QBR client PDF.

### Document hooks (`report/render-html.js`; stable for tests and QA)
- `section#sec-working` (S17): `.rpt-item` per PASS check; the empty state is a `p`.
- Pack box: `.rpt-notofficial--box` (first element after the h4), `dt` "Formal assessment by", `ul.rpt-disclaimers`. Cover: `.rpt-coverage li .rpt-notofficial`; the section gets `.rpt-cover--native` when any framework has `notOfficial`.
- Control rows (`[data-ctl]`): `.rpt-xref` (with `.rpt-badge`) in the ID cell; under the chip `.rpt-suggest` (client vocab only), `.rpt-rating`, `.rpt-indic`, `.rpt-autofail`; `.rpt-seesub` replaces the chips on a principal row with `subRows`; `.rpt-evref` "Evidence: <type> · EV-nn"; `.rpt-prep` (`.rpt-prep-h` "Before the Certification Body's test"); `.rpt-prompts` (strategy view: 4 `dt`s); `.rpt-tocomplete` (auditor, soa/profile).
- Control section: `h4.rpt-supergroup` (the groups under it become `h5.rpt-group`, expanded headings `h6`). The first table caption carries `.rpt-capnote` (`.rpt-viewnote`, `.rpt-reflabel`). soa adds `.rpt-groupline`. Column headers per view: table/grid/strategy `ID · <rowNoun> · Liongard result · Detail`; soa `Ref · <rowNoun> · Liongard result · Evidence`; profile `Identifier · <rowNoun> · Liongard result · Practices (Liongard evidence and attestations)`.
- Results: `table.rpt-strategy` and `p.rpt-overall` (view strategy); `h4.rpt-gridh`, `table.rpt-grid` with `tr.rpt-gridsuper` (view grid).
- Legends (basis and Appendix B): `.rpt-vocab` per `basis.vocab` entry.
- Appendix A: `ul.rpt-evindex` ("Evidence index"); the empty attestation register prints before "Evidence upkeep".
- Recommendations: `h3.rpt-advisory` followed by the advisory groups; MSP recommendation facts "Retest by", "Delivery", plus "Resources".
- `.rpt-tail`: a short closing block kept with what comes before it.

### QA (dev only, `LGCR_QA=1`)
`test/fw-render.smoke.test.js` → `test/helpers/fw-render-main.js` (20 PDFs) → `test/helpers/fw-render.py <dir>` → `{ file: [problem] }`.

## Framework-native — qa (1 Dec 2026; spec `docs/research/2026-12-01-sample-reports/SPEC.md` section 4, G1-G7; notes `docs/build/fw-qa.md`)
Dev and test only; nothing in `src/` changed.
- `test/helpers/live-scan.js` adds guard-rail rules to `scanBundle` (so `.qa/live/scan.py`, via `run.js`, hard-fails on them). Every problem string carries its rule tag (`G1`…`G7`). New exports: `guardText(label, text, model, out, { notOfficial })`, `guardHtml(name, html, model, out)`, `guardModel(model, out)`, `allowedOf(model)` (legend and disclaimer strings, longest first), `stripAllowed(text, model)`, `assessorTermsOf()`, `titlesOf(html)`, `FORMS`, `ASSESSOR_TERMS`.
- "Legend and disclaimers" = `locked.basis.{statement, assessor, points, sampling, legend, packs[*] (scope, assessor, lead, note, banner, notOfficial, disclaimers…)}`, `locked.legend`, `basis.vocab[*].{notes, footnote}`, `locked.frameworks[*].{assessor, scope}` and `report.{notOfficial, refLabel, disclaimers, vocab.notes}`, the cover's `notCertification`, and each nearest-term table (caption `"<name>: <label>"` through its footnote). Strings under 16 characters are never stripped.
- Rules: G1 form name in an HTML `title/h1-h6/caption/th/.rpt-label`, the PDF title metadata, a file name, or anywhere outside the legend and disclaimers (except "input to your Statement of Applicability"); G2 "Who certifies", check-mark glyphs; G3 un-negated achieved/compliant/certified outside the legend and disclaimers (also per `[data-ctl]` row); G4 assessor-only fields; G5 `locked.frameworks[*].report.notOfficial` and `basis.packs[*].notOfficial` present, each whole HTML export has one `.rpt-notofficial--box` per framework, and each whole HTML/PDF prints every notOfficial at least twice (cover and pack box); G6 assessor terms in a `[data-ctl]` row without `data-origin="msp"` text, anywhere outside the legend in PDF/HTML/CSV text, or a `suggested` term on an assessor-vocabulary control; G7 a non-PASS control whose `suggested.term` is the client vocabulary's `map.pass`.

## i18n — foundation (1 Dec 2026; notes `docs/build/i18n-foundation.md`)
Report OUTPUT (HTML, PDF, CSV) in any language; the app UI stays English. English output is byte-identical (the inline stylesheet changed to logical properties and font stacks, which print pixel-identical in LTR).

### Locale files (`src/main/report/i18n/`)
- `<code>.json` (`/^[a-z]{2,3}$/`): one flat object of stable keys. `en.json` is the source; another language is a data file with the same keys (test-enforced: same keys, kind, `{params}` and `**bold**` marks; a missing key falls back to English at runtime). Values: `"text {name}"`; plural objects `{ one, few, many, two, zero, other }` chosen by `Intl.PluralRules` on `count` (or `$count`); lists (`lint.claims`, `model.basisPoints`, `model.methodRules`). Keys starting `_` are notes.
- Key families: `status.*` (the D16 words, exact meaning), `glyph.pattern.*`, `render.*`, `model.*`, `section.<id>`, `editions.*`, `csv.*` (`csv.col.<id>` headers), `excl.*`, `lint.claims` / `lint.message.*`, `paper.*` (app UI, English), `template.<id>.name`, `edits.defaultTitle`; data overrides `check.<key>.name`, `unit.<unit>` (plural nouns), `part.<key>`; and `src.*` = English sentences other modules write (roll-up, recency, exclusions, diff) that the renderer prints in the report language through `t.src` (matched back to key + parameters; unknown text is left as it is).
- `status.json`: `{ code: { reviewed: bool, reviewer: string|null, date: 'YYYY-MM-DD'|null } }`. Every non-English locale file needs an entry (test). `reviewed:false` = machine-translated, not yet reviewed.

### `report/i18n/index.js` exports
`translator(language) → t` (`t(key, params)`, `t.list`, `t.has`, `t.data(key, english, params)`, `t.src(englishSentence)`, `t.status(word)`, `t.unit(unit, count)`, `t.date(iso)`, `t.num(n)`, `t.code`, `t.tag`, `t.dir`, `t.en`), `languages()` (`['en','en-GB','en-US', …codes]`), `normalise(language) → tag|null`, `codeOf`, `dirOf` (rtl: ar, he, fa, ur), `tagOf`, `available()`, `load(code)`, `status()`, `statusOf(language) → { language, code, reviewed, reviewer, date, source, machine }`, `catalogue() → [{ code, name, native, dir, reviewed, machine, reviewer, date }]`, `viewStatus(language) → { languageStatus, languages }`, `flatKeys`, `EN()`, `RTL`, and `register(code, dict, status)` / `unregister` (tests only; never reachable from IPC).

### report.language and the model
- `draft.language` (`edits.js` `meta` op, `report:create`): `'en' | 'en-GB' | 'en-US' | <locale code> | <code>-<REGION>` with a locale file; anything else is refused. Default unchanged (create picks en-GB / en-US from the client country; both use `en.json`). `edits.LANGUAGES` = `I18N.languages()` at load.
- `model.meta.language` = `draft.language`. `model.build` writes its sentences in that language; `locked` facts, statuses and words are identical in every language (words stay English identifiers). `editions.apply` and `csv.js` read the language from `model.meta.language`; `renderHtml` / `footerTemplate` too.
- Signatures gained an optional trailing translator (default English): `starterText(L, packIds, t)`, `planText(checks, who, t)`, `askText(o, t)`, `topRisks(L, checks, t)`, `findingsOf(L, t)`, `evidenceIndexOf(sources, t)`, `evidenceTypeOf(c, t)`, `strategyOf/gridOf(L, fw, keys, t)`, `methodName/METHOD(engine, t)`; `editions.popText(p, key, unread, t)`, `countLine(c, t)`, `fixOf(c, t)`, `partialReason(c, t)`, `riskOf(c, t)`, `toFixText(n, unit, t)`, `technicalNoneLine(c, t)`, `capList(names, { …, t })`; `exclusions.technicalLine(summary, key, t)`, `unmatchedLine(summary, t)`; `csv.stateOf/freshnessOf(…, t)`. New exports: `model.textOf(t)`, `legendOf(t)`, `glossaryOf(t)`, `CLIENT_COLUMN_KEYS`; `csv.REMEDIATION_COLS`, `GAP_COLS` (stable machine column ids; headers are `csv.col.<id>`); `lint.languagePatterns(model)`; `glyphs.chip(word, { size, label })` (label prints the word; class/glyph/pattern from the English word).

### Rendering
- `<html lang="<tag>" dir="rtl|ltr">`; English keeps `<html lang="en-GB|en-US">` with no dir attribute. `report.css` uses logical properties only; `:root:lang(ja|zh*|ko|ar|fa|ur|he|th|hi|mr|ne)` set the font order per language. The printToPDF footer of a non-English report adds the per-script font stack and `direction`.
- About this report, non-English only: `.rpt-langnote` (when the language is not reviewed: the notice in the language, then `<span lang="en" dir="ltr">` with the English notice) and `.rpt-fwenglish` (framework text stays in the official English).

### Linter
`lint.claims[]` per language (regexp sources, `giu`). English = `ASSURANCE` (first entry) + `GLOBAL_SEED` (the rest), unchanged. A report in another language is also checked against its own list. Messages (`lint.message.*`) stay English (app UI).

### IPC (additive)
- Every `ReportView` (`report:create/open/save/runAgain`, `report:open {version}`) gains `languageStatus` (`statusOf(draft.language)`, or the issued model's language) and `languages` (`catalogue()`) for the lead's picker. Save a language with `report:save { ops: [{ op: 'meta', language }] }`.
- `report:preview` gains `languageStatus`.

### Framework text (next package's hook)
Framework text stays the pack's English. The EUR-Lex package (NIS2, DORA, GDPR in fr, de, es, nl, it, pt) should add official translations as pack data and print them in place of the English where present; the `.rpt-fwenglish` line (`render.lang.frameworkEnglish`) should then name only the frameworks left in English.

### QA (dev only)
`test/i18n.test.js` (completeness, translator, report.language, pseudo-locale sweep with `test/helpers/i18n-pseudo.js`, lang/dir, review notice, linter, CSV). `LGCR_QA=1 node --test test/i18n.smoke.test.js` → `test/helpers/i18n-smoke-main.js` (8 PDFs: MSP text in ja, ar, he, th, ru, hi; RTL ar and he) → `test/helpers/i18n-smoke.py <dir>` (no `.notdef` glyph, every font embedded, no LastResort, sample letters in the text layer).

## i18n — translate-ja (1 Dec 2026; notes `docs/build/i18n-translate-ja.md`)
- `src/main/report/i18n/ja.json`: every en.json key, same placeholders/bold/list lengths; plurals carry CLDR `other` only. Status words: PASS 合格, IN PART 一部合格, FAIL 不合格, RISK ACCEPTED リスク受容, ATTESTED 申告済み, AWAITING ATTESTATION 申告待ち, NOT ASSESSED 未評価, NO EVIDENCE 証跡なし, AGING 鮮度低下, STALE 陳腐化 (labels only; class/glyph from the English word).
- `lint.claims` (ja): own regexp list without `\b` (準拠, 認証取得/済み, 認定取得, 承認済み, 監査に合格, 要件を満たす, 保証します, 100%安全, 保険に加入可能, 準拠性報告書, 準拠証明書, 適用宣言書 …); bare 認証 is not flagged (多要素認証).
- `status.json` `ja`: `{ reviewed:false, machine:true, reviewer:null, date:null }`. Framework text stays English (no official Japanese translation of our frameworks).
- Test: `test/i18n-ja.test.js`.

## i18n — translate-nl (1 Dec 2026; notes `docs/build/i18n-translate-nl.md`)
- `src/main/report/i18n/nl.json`: every en.json key, same placeholders/bold/list lengths; plurals `one`/`other`. Status words: PASS GESLAAGD, IN PART GEDEELTELIJK, FAIL NIET GESLAAGD, RISK ACCEPTED RISICO GEACCEPTEERD, ATTESTED VERKLAARD, AWAITING ATTESTATION WACHT OP VERKLARING, NOT ASSESSED NIET BEOORDEELD, NO EVIDENCE GEEN BEWIJS, AGING VEROUDEREND, STALE VEROUDERD (labels only).
- `lint.claims` (nl): 27 regexp sources (gecertificeerd, geaccrediteerd, goedgekeurd, compliant/conform, voldoet aan, naleving bevestigd, geslaagd voor de audit, garanderen, 100% veilig, verzekerbaar, verklaring van naleving …); "voldoen niet" is not flagged.
- `src/main/report/i18n/frameworks/nl.json`: `{ language, retrieved, <pack>: { instrument, sources[] (EUR-Lex NL URLs), retrievedFrom[], groups?, rows: { <rowId>: { ref, heading, name, summary?, annex?[{section, heading}], rts?[{article, heading}] } } } }` for `nis2` (10 rows), `dora` (21), `gdpr32` (8). Verbatim official text only; rows/fields without an official counterpart are absent and stay English. Not yet read by the renderer.
- `status.json` `nl`: `{ reviewed:false, machine:true, reviewer:null, date:null, drafted }`. Test: `test/i18n-nl.test.js`.

## i18n — translate-es (1 Dec 2026; notes `docs/build/i18n-translate-es.md`)
- `src/main/report/i18n/es.json`: every en.json key, with the same placeholders, bold marks and list lengths. Plurals are `one`/`other`. Status words: PASS SUPERADO, IN PART PARCIAL, FAIL NO SUPERADO, RISK ACCEPTED RIESGO ACEPTADO, ATTESTED DECLARADO, AWAITING ATTESTATION PENDIENTE DE DECLARACIÓN, NOT ASSESSED NO EVALUADO, NO EVIDENCE SIN EVIDENCIAS, AGING ENVEJECIDA, STALE DESACTUALIZADA. These are labels only; class and glyph come from the English word. `paper.*` and `lint.message.*` stay English (app UI).
- `lint.claims` (es): 10 regexp sources (`giu`, Unicode letter lookarounds, no `\b`), for example certificado, acreditado, homologado, conforme, cumple con la normativa/RGPD/ENS, superó la auditoría, garantizamos, 100 % seguro, asegurable, apto para el ciberseguro, Informe/Declaración/Certificado de Cumplimiento and Declaración de Aplicabilidad. Bare "certificación" is not flagged.
- `src/main/report/i18n/frameworks/es.json` shape:
  `{ language, checked, nis2: { title, annexTitle, sources[], rows: { <rowId>: { article, ref?, name?, text?, lead?, annex?[], url } } }, dora: { title, sources[], rts: { title, url, articles: { <n>: heading } }, rows }, gdpr32: { title, sources[], groups: { "32": { article, name, url } }, rows } }`.
  - Row IDs are the pack `controls.json` ids; all 39 nis2/dora/gdpr32 rows are present.
  - The text is verbatim official Spanish, checked string by string against the OJ ES documents.
  - A row absent from this file stays in the pack's English.
- `status.json` `es`: `{ reviewed:false, machine:true, reviewer:null, date:null, drafted:'2026-12-01' }`.
- Test: `test/i18n-es.test.js`.

## i18n — translate-it (1 Dec 2026; notes `docs/build/i18n-translate-it.md`)
- `src/main/report/i18n/it.json`: every en.json key, same placeholders/bold/list lengths; plurals `one`/`other`. Status words: PASS SUPERATO, IN PART IN PARTE, FAIL NON SUPERATO, RISK ACCEPTED RISCHIO ACCETTATO, ATTESTED ATTESTATO, AWAITING ATTESTATION IN ATTESA DI ATTESTAZIONE, NOT ASSESSED NON VALUTATO, NO EVIDENCE NESSUNA EVIDENZA, AGING DATATA, STALE OBSOLETA (labels only). `lint.message.*` and `paper.*` stay English (app UI).
- `lint.claims` (it): conforme/conformità piena, in regola con, certificato, accreditato, approvato/omologato, soddisfa/rispetta i requisiti, audit superato, assicurabile, garantito, sicuro al 100%, attestazione/rapporto di conformità, Dichiarazione di applicabilità (not after "input per la vostra"), …; no `\b`.
- `src/main/report/i18n/frameworks/it.json`: `{ language:'it', checked, reviewed:false, sources{nis2,nis2-ir,dora,dora-rts,gdpr}, packs: { nis2|dora|gdpr32: { edition, title, url, groups?, rows: { <pack row id>: { ref, heading, name?, text?, annex?[{ref,title,url}], rts?[{ref,title,url}], url } } } } }`. `name` = official text that may replace the English row name; `text` = official provision shown alongside (never replaces the name). Every string verified on EUR-Lex IT. Rows with no official counterpart are omitted.
- `status.json` `it`: `{ reviewed:false, machine:true, reviewer:null, date:null, drafted:'2026-12-01' }`.
- Test: `test/i18n-it.test.js`.

## i18n — translate-ar (1 Dec 2026; notes `docs/build/i18n-translate-ar.md`)
- `src/main/report/i18n/ar.json` (Modern Standard Arabic, `dir="rtl"` from `I18N.dirOf`): every en.json key, same placeholders/bold/list lengths. Plurals use the Arabic CLDR categories `one`/`two`/`few`/`many`/`other` (`zero` falls back to `other`, "0 …"). `one` and `two` state the number in words (singular + واحد, or the dual) and may omit `{count}` only; every other placeholder stays. `unit.*` have no `two` (the translator asks for a unit with count 2 to mean the generic plural). Numbers print with Latin digits (foundation). Status words: PASS ناجح, IN PART ناجح جزئيًا, FAIL فاشل, RISK ACCEPTED مخاطرة مقبولة, ATTESTED مُقَرّ به, AWAITING ATTESTATION بانتظار الإقرار, NOT ASSESSED غير مُقيَّم, NO EVIDENCE لا توجد أدلة, AGING يتقادم, STALE متقادم (labels only; Arabic has no case). `lint.message.*` and `paper.*` stay English (app UI).
- `lint.claims` (ar): 33 regexp sources, no `\b` (ASCII-only under `/u`); each Arabic letter tolerates optional harakat/tatweel and alef/ya/ta-marbuta spelling variants; verb-first order allows up to two words between verb and object. Covers متوافق, ممتثل, امتثال كامل/تحقيق الامتثال, ملتزم بالمعيار/بمتطلبات, مطابق للمعيار, معتمد, مصادق عليه, موافق عليه, حاصل على شهادة, مُنحت شهادة, يستوفي/يلبي/يفي بـ المتطلبات, اجتاز/نجح في التدقيق, جاهز للتدقيق, قابل/مؤهل للتأمين, نضمن/يضمن/مضمون, آمن تمامًا/100%, منيع, خالٍ من الثغرات, تقرير امتثال/تدقيق, رأي تدقيق, إقرار امتثال, بيان قابلية التطبيق (not after مدخل إلى), استبيان التقييم الذاتي, خطة عمل الجاهزية, تصنيف الضمان. Not flagged: يتضمن, منح الصلاحيات, بيانات الاعتماد, يعتمد على, ضمان الأجهزة (warranty), المصادقة, غير مستوفٍ.
- No `frameworks/ar.json`: no official Arabic translation of our frameworks exists; framework text stays English.
- `status.json` `ar`: `{ reviewed:false, machine:true, reviewer:null, date:null, drafted:'2026-12-01' }`. Test: `test/i18n-ar.test.js`.

## i18n — translate-pt (1 Dec 2026; notes `docs/build/i18n-translate-pt.md`)
- `src/main/report/i18n/pt.json` (pt-PT; `pt-BR` resolves to it): every en.json key, same placeholders/bold/list lengths; plurals `one`/`other`. Status words: PASS PASSA, IN PART EM PARTE, FAIL FALHA, RISK ACCEPTED RISCO ACEITE, ATTESTED ATESTADO, AWAITING ATTESTATION A AGUARDAR ATESTAÇÃO, NOT ASSESSED NÃO AVALIADO, NO EVIDENCE SEM EVIDÊNCIAS, AGING A ENVELHECER, STALE DESATUALIZADAS (labels only).
- `lint.claims` (pt): 16 regexp sources with `(?<![\p{L}\p{N}])` boundaries (conformidade/conforme, certificado/acreditado/homologado, cumpre/atende a norma/RGPD/LGPD, compatível com, passou na auditoria, garantido/100% seguro, segurável, Relatório/Declaração de Conformidade, Declaração de Aplicabilidade except "contributo para a sua …", Questionário de Autoavaliação).
- `src/main/report/i18n/frameworks/pt.json`: `{ language, retrieved, <pack>: { act, url, fetched, …, rows: { <rowId>: { ref, heading, name | text, annex?, rts?, url } } } }` for nis2 (10), dora (21), gdpr32 (8); verbatim official PT Official Journal text. No consumer yet.
- `status.json` `pt`: `{ reviewed:false, machine:true, reviewer:null, date:null, drafted }`. Test: `test/i18n-pt.test.js`.

## i18n — translate-de (1 Dec 2026; notes `docs/build/i18n-translate-de.md`)
- `src/main/report/i18n/de.json`: every en.json key, same placeholders/bold/list lengths; plurals `one`/`other`. Status words: PASS BESTANDEN, IN PART TEILWEISE, FAIL NICHT BESTANDEN, RISK ACCEPTED RISIKO AKZEPTIERT, ATTESTED ERKLÄRT, AWAITING ATTESTATION ERKLÄRUNG AUSSTEHEND, NOT ASSESSED NICHT BEWERTET, NO EVIDENCE KEIN NACHWEIS, AGING ALTERND, STALE VERALTET (labels only; class/glyph from the English word).
- `lint.claims` (de): letter-boundary regexps `(?<!\p{L})…(?!\p{L})` (konform, Konformitätserklärung, zertifiziert, akkreditiert, genehmigt, erfüllt die Anforderungen, Audit bestanden, revisionssicher, versicherbar, garantiert, 100 % sicher, Prüfungsurteil/Testat, Erklärung zur Anwendbarkeit …); bare "Prüfung bestanden" is not flagged (Prüfung = check).
- `src/main/report/i18n/frameworks/de.json`: official EUR-Lex German (NIS2 Art 21 + IR 2024/2690 Annex headings, DORA Art 5–15 + RTS 2024/1774 headings, GDPR Art 32–34), same shape as `frameworks/es.json`; every nis2/dora/gdpr32 row present, each with its EUR-Lex DE `url`.
- `status.json` `de`: `{ reviewed:false, machine:true, reviewer:null, date:null, drafted }`.
- Test: `test/i18n-de.test.js`.

## i18n — translate-fr (1 Dec 2026; notes `docs/build/i18n-fr.md`)
- `src/main/report/i18n/fr.json`: every en.json key, same placeholders/bold/list lengths; plurals `one`/`other` (French `one` = 0 and 1). French typography (NBSP before `:`, NNBSP before `; ? !`, « »). Status words: PASS RÉUSSI, IN PART PARTIEL, FAIL ÉCHEC, RISK ACCEPTED RISQUE ACCEPTÉ, ATTESTED DÉCLARÉ, AWAITING ATTESTATION EN ATTENTE DE DÉCLARATION, NOT ASSESSED NON ÉVALUÉ, NO EVIDENCE AUCUNE PREUVE, AGING VIEILLISSANT, STALE OBSOLÈTE (labels only).
- `lint.claims` (fr): accent-safe boundaries (no `\b`): conforme(s) (not "non conforme"), certifié, accrédité, agréé, homologué, approuvé/validé par l'auditeur…, répond/satisfait/respecte aux exigences/norme/RGPD…, a réussi l'audit, garanti, 100 % sécurisé, assurable, éligible à la cyberassurance, rapport/attestation/déclaration de conformité, déclaration d'applicabilité (unless "pour votre …"), rapport d'audit, niveau d'assurance.
- `src/main/report/i18n/frameworks/fr.json`: official Official-Journal French, same shape as `frameworks/es.json`: `{ _about, language:'fr', checked, nis2:{ title, annexTitle, sources, rows{ '21(2)(a)'…'(j)': { article, ref, name, text, lead, annex[], url, annexUrl } } }, dora:{ title, sources, rows{ 'Art 5'…'Art 15', 'Art 8(1)'…'Art 13(6)': { article, ref, name|text, lead?, url } }, rts:{ title, url, articles{ '2'…'27' } } }, gdpr32:{ title, sources, groups{ '32' }, rows{ '32(1)(a)'…'34' } } }`. Every pack row present; group `33` omitted (ours). URLs are EUR-Lex FR addresses; text fetched from the Publications Office cellar (EUR-Lex bot-challenges scripts).
- `status.json` `fr`: `{ reviewed:false, machine:true, reviewer:null, date:null, drafted:'2026-12-01' }`.
- Test: `test/i18n-fr.test.js`. `test/i18n.test.js` "bad language" list: `'fr'` → `'qq'`.

## i18n — qa (2 Dec 2026; notes `docs/build/i18n-qa.md`)
English output is unchanged (96-report corpus, HTML outside `<style>` + footer identical; QA PDFs pixel-identical).
- **Official framework text** (`render-html.js`): `i18n/frameworks/<code>.json` is now read (lazily, cached). Shape tolerated: `{ <packId>: { rows } }` or `{ packs: { <packId>: { rows } } }`; only `rows[<control id>].name` and `.text` are used. `x.cname(c)` = official `name` else the pack's name; `x.csum(c)` = official `text` when it differs from the name, else the pack's summary. Used in control tables/blocks, the strategy/grid row label, awaiting and risk tables. About this report prints `render.lang.frameworkOfficial` ({frameworks} = names of frameworks with at least one official row) instead of `render.lang.frameworkEnglish`; both carry `.rpt-fwenglish`.
- **New locale keys** (every locale; English values = the packs' own words): `lcc.<LCC id>.name` (governance questions, `t.data`), `unit.<unit>` for every pack unit, `noun.<rowNoun>` (control-table column header and in-sentence noun; lower-cased in a sentence except German), `pack.<packId>.notOfficial`, `render.lang.frameworkOfficial`. A new pack needs its `unit.*`, `noun.*` and `pack.<id>.notOfficial` keys in every locale (`test/i18n-qa.test.js`).
- **"Not an official <form>"**: cover `.rpt-notofficial` = the translation; pack box `.rpt-notofficial--box` = translation + `<span class="rpt-notofficial-en" lang="en" dir="ltr">English</span>`. English: the pack line alone. G5 in another language = the translation twice (cover and box) and the English once.
- **RTL** (`dir="rtl"` documents only): body text and the footer's left span get Unicode isolates (U+2066…U+2069) around Latin/Greek/Cyrillic runs, IDs and ISO dates; never inside tags/attributes/`<head>` or under an element with `dir="ltr"`. A plain number is not wrapped. Scanners must strip U+2066–U+2069 before matching phrases.
- **Sentence joins**: the renderer's own full stop is `x.stop` / `x.sep` ("。" with no space for ja/zh; ". " otherwise).
- **report.css** (non-English only, `:root:not(:lang(en))`): watermark nowrap at 84pt; `.rpt-evindex` unbreakable; a table's last 3 rows kept together; `:root:lang(ja|zh){line-break:strict}`; `.rpt-notofficial-en`.
- **QA (dev only)**: `LGCR_QA=1 node --test test/i18n-qa.smoke.test.js` → `test/helpers/i18n-qa-main.js` (36 PDFs: 9 languages × fw4/eu × client/technical, A4) → `i18n-qa.py` (tofu, cover, page map, footer, overflow, notice, RTL, kinsoku) + `pdf-pages.py` + `i18n-qa-html.js` (English left, notice, official text) + `i18n-qa-guard.js` (G1–G7, each language's claims, chips, tokens, facts). Unit tests: `test/i18n-qa.test.js`.

## Must-fix — engine-truth (2 Dec 2026; review `docs/reviews/2026-12-02-report-review`, items M1-M6, M8, M10 + coverage; notes `docs/build/mf-engine-truth.md`)
All additive. No new IPC channels or `ctx` fields.

### `report/coverage.js` (new, pure; the content package calls it from the model)
- `coverage(rollupResult, loaded) → { [packId]: Coverage }` — one entry per `rollupResult.frameworks[i]` (pass the same `rollup()` output the model already has, and `ctx.packs()`).
- `frameworkCoverage(framework, effectiveChecks, loaded) → Coverage` — one framework (`framework` = a `rollup().frameworks[i]`, `effectiveChecks` = `rollup().checks`).
- Also exported: `DEVICE_MANAGED`, `DEVICE_ALL`, `IDENTITY_CHECKS`, `devicePopulation(checks, keys)`, `accountPopulation(checks, keys)`.
```js
Coverage = {
  packId, unit, total,                                  // total = every row of the pack (the framework's own unit)
  method:   { tested, full, partial, attest, notAssessed, assessorTest, supporting },
            // tested = rows rated full|partial (what Liongard's METHOD tests part of; "tests part of N of total";
            // full = 0 in every pack today, so never say "evidences"); attest = rows rated attest (supporting = those
            // of them with a supporting check, e.g. PCI 12.5.1, DORA 8(4)/8(7)); notAssessed incl. assessorTest
  achieved: { evidenced, current, aging, noEvidence, stale, of },
            // evidenced = controls with a Liongard result for THIS client (PASS / IN PART / FAIL / RISK ACCEPTED);
            // current/aging split it by band; noEvidence = tested rows with no result (stale = of those, NO EVIDENCE · STALE);
            // of = method.tested (achieved is always ≤ method)
  population: {
    devices:  { seen, managed, unmanaged, evaluated, notChecked, checks: [{ key, inScope, evaluated }] } | null,
              // from the assets check (seen = endpoints seen, managed = managed endpoints) and the framework's cited
              // managed-only device checks (evaluated = the most endpoints any of them evaluated; notChecked = seen −
              // evaluated). null when the framework cites no device check or the assets check has no result
    accounts: { inScope, evaluated, noData, checks: [{ key, inScope, evaluated, noData }] } | null,
              // the framework's cited identity checks (mfa, privMfa, leavers, stale, adminAcct): the largest inScope,
              // the evaluated of that same check, noData = in scope with no data
  },
  states: { attest, awaiting, attested, expired, notAssessed, noEvidence },
            // attest = rows rated attest; awaiting = AWAITING ATTESTATION (incl. expired); attested = ATTESTED
            // (attested + recorded); expired = attestations past 12 months; notAssessed = NOT ASSESSED (never NO EVIDENCE)
}
```
Never a percentage (GR-5): three numbers, worded by the renderer ("tests part of", never "evidences").

### Roll-up (`report/rollup.js`)
- New gate `estate` (R6, on by default; `packs/CHANGELOG.md`): for the managed-only device checks (`malware`, `edrAll`, `patch`, `hostFw`, `encrypt`), when the `assets` check has a result (not unread) and shows unmanaged endpoints, every such check carries `estate = { seen, managed, unmanaged, evaluated, notChecked, unit: 'endpoints' }`, and a PASS becomes `partial` with `estateCap: { code: 'unmanagedDevices', n: unmanaged, of: seen, text }`, `was: 'pass'` and the reason `WHY.unmanaged(n, of)` = "27 of 40 endpoints seen are not managed and were not checked" (en.json `src.rollup.unmanaged`). `os` (all endpoints seen) carries `estate` with `notChecked: seen − evaluated` and is never capped by it. A FAIL or IN PART keeps its status. Exports `unmanagedOf(checks)`, `DEVICE_MANAGED`.
- `Control.estate`: the in-scope population of a control's device checks (`{ seen, managed, unmanaged, evaluated, notChecked }`, evaluated = the fewest endpoints any of its device checks evaluated) or `null`.

### Recency (`report/recency.js`) — provenance (M5)
- Every effective check with sources gains `sources.items: [{ name, inspector, systemId, lpId, asOf, days, role, used, stale }]`: EVERY launchpoint that contributed rows to the check (from `sources.lpIds`; older snapshots: by inspector name), each with its own as-of (`lastGood`, ISO, null = never produced data) and age in days. `name` is the launchpoint name (can carry hostnames: technical edition only; the client edition prints `inspector`). `role`: `'evidence'` (the result was read from this source: an EDR/AV or the Windows agent for malware, an MFA-capable system for MFA, …) or `'population'` (it only listed the devices/accounts: e.g. Active Directory for MFA, an RMM or backup agent for malware). `used: false` + `stale: true` = a stale contributor set aside from the age (disclosed). Sorted evidence first, then by inspector.
- Exports `roleOf(checkKey, inspector)`, `sourceItems(check, sources, { limits, staleLpIds })`, `MFA_BLIND`.
- Age banding is unchanged (oldest contributing source, stale ones set aside while any is current); `ageSource` still names the source the age comes from.
- Every effective check with `sources.items` also gains `ageRole` (`'evidence'|'population'|null`: the role of `ageSource`) and `evidenceFrom: [inspector]` (the used sources the result was read from, role `evidence`). A renderer names `evidenceFrom` as the evidence and prints `ageSource` as the age only with its role (MFA: "accounts listed by Active Directory, last read 6 days ago"), never as THE source.

### Packs (`scripts/build-packs.js`, schema `control`)
- Corrections **M1** DORA Art 8(7), **M2** DORA Art 8(4), **M3** PCI 12.3.4: `rating: 'attest'` with the check kept as supporting input (the PCI 12.5.1 pattern: an attest row's `checks` are never scored; the model may print their population beside the row). **M8**: DORA Art 15 removed (`corrections[].fields: ['removed']`; the RTS 2024/1774 references stay on Arts 6-14 as `xref`). DORA has 20 rows.
- **M6**: new optional row field `caveats: [string]` (≤ 6, each ≤ 300). Every row in every pack whose checks (or LCCs) include `mfa` or `privMfa` carries `CAVEATS.mfaRegistration` = "MFA is read as registration reported by each source, not enforcement: Conditional Access and security defaults are not read." The same sentence is in the row's `gap` (printed today). Exports `CAVEATS`, `MFA_CHECKS`.
- `recommend.json` rule field `leads: true` (schema `recommend.rules[].leads`) on the DORA rule: **for report/recommend.js (M10 request)** a definitely-true `leads` rule becomes `primaryBaseline` ahead of the region baseline, which stays pre-selected as a Baseline.

### For the content package (model / renderer)
- `locked.checks[k]` should copy `estate`, `estateCap` and `sources.items` (as `sourceItems`; drop `name` in the client edition); `locked.controls[k]` should copy `estate` and the row's `caveats`.
- Print `estateCap.text` beside a capped result and `Coverage.population.devices` in the coverage statement.

## Must-fix — language-picker (2 Dec 2026; notes `docs/build/mf-language-picker.md`)
- **Renderer component** `src/renderer/lang-picker.js` → `window.LGCR_LANG` (loaded after `shell.js`): `HINT`, `MACHINE`, `nameOf(code, languages)` ("Français (French)"), `labelOf` (+ " (machine-translated, not yet reviewed)" when `reviewed !== true`), `machine`, `resolve({ saved, countries, countryLanguages, brandLanguage, brandRegion })` (mirror of main, parity-tested), `sourceText`, `resolvedText`, `optionsOf(languages, auto)`, `select`, `field`, `inline({ id, prefix, text, readOnly, languages, value, auto, onPick, hint })`. Ids: `<id>`, `<id>-change`, `<id>-box`, `<id>-sel`, `<id>-v`. Used as `pfLang` (Profile), `fwLang` (Frameworks), `bldLang` (builder; Change has data-fk `tb:lang`), `xpLang` (Issue), plus the Cover `cvLang` options.
- **Main** `src/main/client-language.js`: `COUNTRY_LANGUAGE`, `fromCountry`, `countryLanguages()`, `clean(language)` (null/'' → null, unknown → undefined, 'en' → 'en-GB'), `resolve({ saved, countries, brand }) → { language, source: 'client'|'brand'|'country'|'region'|'default', country, saved }`. Order: client's saved → Brand `language` → first country → region US → en-GB.
- **profile.json** (additive): `language` (string | absent = automatic), `languageUpdatedAt` when saved alone.
- **IPC (additive)**: `profile:get { languages: true }` adds `language`, `reportLanguage`, `languages` (`I18N.catalogue()`), `countryLanguages`, `brandLanguage`, `brandRegion`. `profile:save { profile, language? }` (absent keeps the saved one; null clears) or `{ language }` alone (answers untouched) → `{ envId, language, …same language fields }`; an unknown language → "Bad report language.". `PROFILE.clientLanguage(ctx, pin)` exported.
- **report:create**: `language = payload.language ?? PROFILE.clientLanguage(ctx, pin).language`.

## Must-fix — report-content (2 Dec 2026; review `docs/reviews/2026-12-02-report-review`; notes `docs/build/mf-report-content.md`)
All additive. No new IPC channels or `ctx` fields. Reads engine-truth's fields defensively (absent → previous behaviour).

### ReportModel additions (`report/model.js`)
- `meta.fileCode`: every framework's pack key, primary first, joined by "-" (`"CE-PCI-GDPR32"`), for the export file name.
- `locked.frameworks[i].monitoring = { total, evidenced, method, full, noData, outside, statement, other, monitored, notMonitored, population, readiness, lines, numbers, warning, title, tile, connect }`
  - `monitored` / `notMonitored`: counts per bucket (`pass part fail risk attested awaiting noEvidence notTested total`). Monitored = rows rated full|partial (NO EVIDENCE stays here: an MSP action); not monitored = attest|not_assessed rows (ATTESTED, AWAITING ATTESTATION, NOT TESTED BY LIONGARD).
  - `lines.tested` ("Liongard tests part of X of Y <unit>; it fully tests none." / "… has current evidence for none of the Y …"), `lines.noData`, `lines.outside` ("Z are outside Liongard's view: A need a statement …, B need evidence from another source."), `lines.population` ("N endpoints seen are not managed and are not covered by any device result.", from `Coverage.population.devices`, else the asset check). `fw.coverage.line === lines.tested`.
  - `readiness`: `'none'` (no control with a Liongard result) | `'low'` (< `READINESS_LOW` = 0.2 of controls) | null; `title` = "Evidence readiness: <name>" when none; `warning` (cover); `connect` = check keys with no current evidence behind the framework's tested rows.
  - `numbers`: engine-truth `Coverage` as `{ method, results (its achieved), population, states }`, or null when `report/coverage.js` is missing or throws.
- Facts: `fw.<id>.mon.<bucket>`, `fw.<id>.out.<bucket>`, `fw.<id>.method|outside|statement|otherSource|fullTested`.
- `locked.controls[k]`: `monitored` (bool); for not-monitored rows `outside = { type: policy|physical|assessor|integration, typeLabel, owner: client|msp|third, ownerLabel, evidence, why (the pack gap), state: needed|attested|expired, stateText, need: statement|other }` (pack row `outside` block read first, else inferred); optional `estate`, `caveats` (pack row), `context`.
- `locked.checks[k]`: `estate` (`{ seen, managed, unmanaged, evaluated, notChecked }` | null), `estateCap` (`{ code, n, of, text }` | null, text translated), `reasonText` (engine reason), `sourceItems` (technical edition only: `[{ id, inspector, name, asOf, days, used, role, stale }]`; null in the client edition).
- Sections: `summary.outside: [{ packId, refs, value, text }]`, `summary.legendNote`; `needs.notTested: [{ packId, controls }]`.
- `evidenceType` words: AWAITING → "Client statement needed", NOT ASSESSED → "Not tested by Liongard".
- Exports added: `MONITORED, READINESS_LOW, OUTSIDE_TYPES, OUTSIDE_OWNERS, bucketOf, unmanagedOf, sourceItemsOf, monitoringInto, estateOf, estateCapOf, coverageOf, fileCodeOf, nearestTerm`.

### Renderer (`report/render-html.js`, `report.css`)
- Section order printed: cover, summary, then the model order; a synthetic `outside` section ("Controls outside Liongard's view", `#sec-outside`, rows `tr[data-out]`) right before `controls`; `working` dropped when empty (`.rpt-noworking` line in the summary). Page starts (`rpt-sec--page`): summary, controls, first appendix; framework blocks after the first in outside/controls (`rpt-fwblock--page`, own `.rpt-runhead`).
- Status word NOT ASSESSED prints as `render.status.notTested` ("NOT TESTED BY LIONGARD"); chip class/glyph/pattern unchanged. Also in the gap and remediation CSVs.
- Hooks: `.rpt-out` (row), `[data-mon="out"]` (expanded block), `.rpt-subhead--out`, `.rpt-outmark` + `svg.rpt-eyeoff`, `.rpt-restab tbody.rpt-grp--mon|--out` with `.rpt-subtotal`, `.rpt-kpi--out[data-out]`, `.rpt-meter-on|-nodata|-out`, `.rpt-covpop`, `.rpt-lowcov`, `.rpt-cover-fws`, `.rpt-nw`, `.rpt-srcitems`, `.rpt-caveat`, `.rpt-connect`.
- Tokens: `--r-out:#5B4B8A`, `--r-out-tint:#F1EEF8` (status family, never brandable).
- Technical edition: `meta.attestationRegister = true` (any template); rows print `tested`/`gap` for every framework.

### For other packages
- Export (`ipc/export.js`): use `model.meta.fileCode` for the file name's framework part (and widen `issue.js safePart(framework, 20)`).
- Packs: optional row `outside { type, owner, evidence }` is read by the model when present.

## Must-fix — one-report-per-framework (2 Dec 2026; notes `docs/build/mf-one-report-per-framework.md`)
- **Draft:** `layout: 'perFramework' | 'combined'` (`edits.LAYOUTS`, default `DEFAULT_LAYOUT = 'perFramework'` for new drafts; missing = combined). Op `meta { layout }`. Op `narrative { packId, text|null }` writes `draft.narratives[packId]` (that framework's report only). `report:create { layout? }`. Wizard choices (`profile:save { choices }`) keep `layout`.
- **`report/layout.js`:** `buildSet(snapshot, loaded, profile, edits, clock, opts) → { layout, combined, reports: [{ packId, key, code, suffix, name, reportId, model }] }` (combined layout: one entry, packId null), `effective(draft)`, `suffixOf(pack)`, `siblingDraft`, `narrowPrior`, `remediationIds`, `lintSet(set, acks)`, `folderName({ client, date, version, draft, edition })`, `reportsView(set)`. Per-framework model meta: `layout:'perFramework'`, `reportId: <id>-<suffix>`, `parentReportId`, `suffix`, `framework`, `siblings[{ packId, key, name, suffix, reportId }]`, `setFrameworks`, `fileCode`. Combined model meta: `layout`, and in that layout `reports` (no models). Findings checks carry `rid` ('R-01'…) in that layout. `MODEL.build(..., { only })` drops MSP findings/recs not tied to that framework.
- **ReportView:** `+ layout, reports`; `lint` covers every report. `report:preview { framework? } → + { layout, reports, framework }`. `report:preflight → + { layout, reports }`.
- **Issue (per-framework):** version folder `model.json` (combined), `draft.json`, `brand.json`, and per framework `model-<s>.json`, `report-<s>.html`, `report-<s>.pdf`; `version.json + { layout: 'perFramework', reports: [{ packId, key, code, suffix, name, reportId, modelHash, files: { model, html, pdf } }] }`, every file in `hashes`. `issue.versionRecord({ …, reports })`, `issue.namesOf(files)`.
- **Export (per-framework):** `export:pdf|html { framework? } → { name: <folder>, folder: true, format, files: [{ name, packId, framework, reportId, sha256, bytes, pageSize?, derivedFrom? }], bytes, state, version, layout }`; file `<Client>-<FW>-<date>-v<n>[-technical][-DRAFT].<ext>` in folder `<Client>-<date>-v<n>[-technical][-DRAFT]`; log entries gain `frameworkReportId`, `framework`. CSV: one file; `framework` refused; remediation CSV appends `Remediation ID` in this layout; gap rows' Report column = the framework report's ID.
- **Render:** `.rpt-siblings` (cover + About this report), `.rpt-rid`; footer `Report <8>-<suffix> v<n>`. i18n `render.siblings.label`, `render.siblings.same`, `csv.col.remediationId`.
- **QA:** `live-scan.modelFor(name, model)`; `LGCR_QA=1 node --test test/one-report-per-framework.smoke.test.js`.

## Must-fix — translate-new-keys (2 Dec 2026; notes `docs/build/mf-translate-new-keys.md`)
- No new keys and no code change. The 85 keys the must-fix packages added with English placeholders are translated in
  `fr de es nl it pt ja ar` (same placeholders, plural forms per language, formal register); `status.json` stays
  `reviewed:false` for every language.
- New printed status word per language for `render.status.notTested` (NOT TESTED BY LIONGARD): fr NON TESTÉ PAR LIONGARD,
  de NICHT VON LIONGARD GEPRÜFT, es NO COMPROBADO POR LIONGARD, nl NIET GETOETST DOOR LIONGARD, it NON VERIFICATO DA
  LIONGARD, pt NÃO TESTADO PELA LIONGARD, ja Liongard検査対象外, ar لا يختبره Liongard. Chip class/glyph still come from the
  English model word (NOT ASSESSED).
- Rule for later packages: a new report key ships with English placeholders in the 8 files and is listed in that package's
  notes; the translation package compares each locale with en.json (identical = untranslated, except the by-design list in
  the notes) and re-translates any key whose English changed.

## Must-fix — qa (2 Dec 2026; notes `docs/build/mf-qa.md`)
- **Print rules (report.css, "Must-fix QA" block):** in print, the in-flow `.rpt-runhead` shows only on a section that
  starts a page (`.rpt-sec--page`) or a control-section framework block (`.rpt-fwblock--page`). The outside-view section's
  framework blocks flow (no forced break, no header). A first appendix that directly follows the sign-off does not force a
  page. The first control group after a framework's intro may split; L18 `rpt-ctlgroup--keep` still applies to later
  groups. `.rpt-item` containing a table may split. `.rpt-locked--glance` may split.
- **No horizontal overflow:** nothing in the document may be wider than the page box. Chromium then shrinks every page
  (about 3% from the clipped chip), and layout depends on it. Status chips wrap in `.rpt-outtab` / `.rpt-readytab`. Outside
  table columns: 24/25/13/16/22%.
- **Cover fit at 100% scale:** a cover with a notice box (`.rpt-cover:has(.rpt-warn)`) uses the tighter spacing. The L12
  worst cases (Letter technical, 2-line client, 4 frameworks, de/it) keep 7 pt of headroom or more. A new cover element
  must be checked with `LGCR_QA=1 node --test test/cover-fit.smoke.test.js test/fw-render.smoke.test.js test/i18n-qa.smoke.test.js`.
- **RTL isolates:** in a text node with no RTL letter, the isolate includes the closing `"`/`'`/`’`/`”` together with the
  final punctuation.
- **QA tools (dev only):** `.qa/mf/render.js` (78-PDF matrix: layouts × editions × A4/Letter × en/fr/ja/ar + readiness
  + 4-framework cover), `.qa/mf/pdf-pages-safe.py` (per-page fork, survives the PyMuPDF segfault on some Arabic pages),
  `.qa/mf/scan.js` (live-scan + must-fix checks, ar via HTML), `.qa/mf/sheet.py` (contact sheets).
- **i18n:** no new keys. English changed in `render.results.intro` and `model.basis` ("not assessed" → "not tested by
  Liongard"); the 8 locales need re-translation of those two keys.

## Re-check — data-fixes (2 Dec 2026; notes `docs/build/rc-data-fixes.md`)
- **Pack row `outside`** (optional, attest / not_assessed rows only; schema `control.outside`):
  `{ type: 'policy'|'physical'|'assessor'|'integration', owner: 'client'|'msp'|'thirdParty', ownerLabel?: string ≤ 80, evidence: string ≤ 300 }`.
  When present it overrides the model's inference (type from `assessorTest`/`prep`/physical words/rating; owner from type). `ownerLabel`
  names the third party ("ASV or penetration tester"). Pack text, framework English like `gap`. `model.js rowExtras` reads it
  (`outsidePack`); it should also accept `thirdParty` and `ownerLabel` (request 1).
- **Check age source** (`report/recency.js`): `ageSource` names a role-`evidence` source whenever one is as old as the age; when a
  population source is strictly older, `ageSource` is the sentence from `src.recency.populationSource` / `populationOnly` (translate with
  `t.src`). `ageInspector` is always the bare inspector name; `ageRole` is the role of the named source.
- **Recommender**: `rules[].leads: true` + definitely true → that framework is `primaryBaseline` and first in `defaults`; the displaced
  region baseline stays tier `baseline` (pre-selected). `items[].primary` may now be a Required-tier framework.
- **Export file name**: one-file exports use `model.meta.fileCode` (all codes, primary first); per-framework files keep their own code.

## Re-check — report-layout (2 Dec 2026; notes `docs/build/rc-report-layout.md`)
- `MODEL.readinessOf(achieved, total)`: `'none'` when 0, < 5% (`READINESS_SHARE`), or < 3 (`READINESS_MIN`) while < 20%
  (`READINESS_LOW`); `'low'` under 20%; else null. `model.meta.readiness` = every framework is `'none'`.
- `locked.basis.snapshotHash` (64 hex; `MODEL.snapshotHashOf(snapshot)`: own `sha256`/`hash`, else SHA-256 of canonical
  JSON, before MFA exclusions) and `locked.basis.methodVersion` (= `METHOD_VERSION`). Printed on the cover and Appendix A.
- `locked.checks[k].toolType` (string, readiness connect checks only); findings entries carry `limits: [controlKey]`.
- Summary section: `readiness: true` and `risks: null` in a readiness report (renderers must accept a null `risks`).
- Render: a readiness report prints cover, summary, results (sources to connect), outside view, findings only if a read
  check fails, sign-off and appendices A/B (C in the technical edition). Out rows in `#sec-controls` carry
  `class="rpt-out rpt-out--line"` (table) or `data-line="out"` (blocks); the full row lives at `#sec-outside [data-out]`.
  Results tables have no `<tfoot>`: `tr.rpt-total` is the last body row.

## Re-check — translate (2 Dec 2026; notes `docs/build/rc-translate.md`)
- fr de es nl it pt ja ar: 34 keys the re-check packages added with English placeholders are translated, and 8 keys whose
  English changed (`render.summary.kpiFramework`, `render.results.coverage`, `render.results.intro`, `model.basis`,
  `model.methodRules[0]`, `model.coverage`, `model.starter.fw`, `model.cov.warnLow`) are re-translated to "tests part of" /
  "not tested by Liongard" / framework-neutral wording. Placeholders and bold marks identical to en.json.
- No key is English in all 8 locales except `csv.liongard` and empty `render.footer.pageAfter`. `status.json` unchanged
  (all `reviewed:false`). No code, en.json or golden change.
