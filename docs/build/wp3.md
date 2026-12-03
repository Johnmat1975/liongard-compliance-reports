# WP3: Encrypted store and retention

## Built
- `src/main/secure/crypto.js` (new): the report data key and AES-256-GCM sealing. 32 random bytes, wrapped with `safeStorage` in `datakey.bin` (0600), made on the first save and cached in memory. Sealed format `"LGCR" | 0x01 | IV(12) | tag(16) | ciphertext`; AAD = header + `instance|envId|reportId|schema` derived from the file's path under `clients/` (`reportId` is `-` for client-level files; `schema` is the record path inside the report/client folder). A `datakey.bin` that can't be unwrapped is never replaced (that would orphan every report). Availability follows `ctx.creds.available` (Linux `basic_text` = unavailable). `clearKey()` zero-fills the cached key and deletes `datakey.bin`.
- `src/main/store.js` (extended, API unchanged): `useCipher()` hook. With a cipher installed every path under `clients/` is sealed on `write`/`writeJson`/`writeFileSafe` and opened on `read`/`readJson`; the seal happens before the `.bak` copy, so with no secure storage nothing changes on disk. A sealed file that fails to decrypt goes through the existing quarantine-and-restore-`.bak` path; an unusable key throws a plain message and sets nothing aside. New helpers: `readBytes`, `peek`, `walk`, `removeTree` (confined to the store folder), `inside`, `sealed`, `hasCipher`. New `purge(store, { now, retentionMonths, neverIssuedDays, dryRun })` with an injected clock.
- `src/main/ipc/data.js` (new): `data:info` (counts only), `data:retention` (1–120 months, dry run, then save + purge inside `jobs.halt`), `data:deleteClient` and `data:deleteAll` (both need `confirm: true`, halt-then-purge). `setup(ctx)` installs the cipher on `ctx.store`, adds `ctx.crypto`, `ctx.purgeReports()`, `ctx.retentionMonths()`, `ctx.lastPurge`, hooks `clearKey` (delete `clients/`, then the data key), and runs the start-up purge.
- Client data layout and every new export/ctx field: `docs/build/contracts.md` (WP3 section). WP4, WP8 and WP10 must write to that layout (`pulledOn` on snapshots, `issuedAt` + `snapshotId` in `version.json`).

## Acceptance
- **AC-03**: with `safeStorage` mocked unavailable, saving a draft, a PDF and a profile all throw "Secure storage … not available … Nothing was written" and the folder stays empty (no `datakey.bin`, no `.tmp`). With it available, every file under `clients/` (draft + sealed `.bak`, snapshot, PDF bytes, exports log, profile) fails `JSON.parse`, starts with `LGCR`, holds no synthetic name, and is 0600 (folders 0700). The same bytes fail to decrypt as another client, another instance, another report or another record (AAD); read through the store, a moved file is set aside and the default returned with a warning. Tampering with the format byte, IV, tag or body fails; truncation fails; a planted plaintext file is refused; the last good sealed copy is restored.
- **D10 retention**: never-issued snapshots purged after 30 days (29 kept, 31 purged); issued versions purged with their whole folder after 24 months (configurable; 12 months tested); a snapshot named by a kept version is kept however old its pull; drafts are not purged; undecryptable `version.json` is never removed; dry run changes nothing. All with an injected clock.
- **Halt-then-purge**: `data:retention`, `data:deleteClient` and `data:deleteAll` stop and land a running job before deleting (order asserted). `conn:clearKey` (real IPC through `main.js`) removes `clients/` and `datakey.bin`; the next save makes a fresh key.

## Tests
- `test/secure.test.js`: 10 new WP3 tests (AC-03 ×5: no secure storage, ciphertext on disk, AAD move, tamper, unusable key; purge ×2; data IPC ×2; clearKey end-to-end through `loadMain`).
- Full suite: `node --test "test/**/*.test.js"` → **81 pass, 0 fail**.

## Left / deferred
- Purge runs at start-up and on a retention change. A long-running session past midnight doesn't re-purge until restart or the next change; WP4/WP10 can call `ctx.purgeReports()` after a run or issue if wanted.
- `data:deleteClient` removes the client's whole folder, including its profile (it is client data too). If the owner wants "reports only", change it to `reports/` + `snapshots/` + `exports-log.json`.
- Without a cipher installed (`createStore(dir)` in unit tests) the store still writes plain JSON under `clients/`, so WP5's existing tests keep working. In the app the cipher is always installed by `ipc/data.js` before any handler runs.
- `data:info` gives envIds, not client names (no names are stored in clear); the Settings screen (WP11) can label rows from `envs:list`.
- Files written in plain text under `clients/` during development before WP3 (old `profile.json`) will be set aside as damaged on first read.
- WP4/WP8/WP10 must validate `reportId`/`snapshotId`/`n` as single path segments before building paths (`aadFor` refuses `.`/`..`/empty segments; `store.inside` refuses escapes on the new helpers only).

## Touched outside my WP
- `test/ipc.test.js`: the "unbuilt channels reject Not built yet" example list used `data:deleteAll`, which is now built; swapped it for `brand:get` (one string).
- `docs/build/contracts.md`: WP3 section appended; the `data:*` preload row now points to it.
- `ipc/conn.js` not edited: the `clearKey` hook does the purge and key deletion, so conn.js's own `remove('datakey.bin')` is a harmless no-op.
