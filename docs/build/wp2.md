# WP2: Secure shell and connect

## Built
- `src/main/main.js` (133 lines, wiring only): `qa()` gate (undefined when packaged), dev app name, `LGCR_USERDATA` isolated profile, `app.enableSandbox()`, `buildCtx()` (settings in `settings.json` via `store.js`, creds, jobs, hooks, `send`, `api()`), IPC auto-loader (`ipc/*.js` exporting `register(handle, ctx)`, then `fillGaps` → "Not built yet"), `harden(session)` (every permission request/check/device denied; page http/https/ws/wss requests cancelled), `web-contents-created` guard on every web contents (pop-ups denied, navigation/redirect off `OWN` prevented, webviews refused, allow-listed links to `shell.openExternal`), hardened `BrowserWindow`, single-instance lock, QA snapshot hook (`LGCR_SNAPSHOT`, `LGCR_PAGE` confined to `src/renderer`, `LGCR_SIZE`, `LGCR_EVAL`).
- `src/main/preload.js`: `window.lgcr` with grouped named functions for the whole v0.1 surface (33 invoke channels + `run:progress` event). One payload argument at most; Electron's "Error invoking remote method" prefix removed, so pages see "Not built yet".
- `src/main/ipc/handle.js`: `OWN`, `CHANNELS`, `EVENTS`, origin guard (own `file://…/src/renderer/` URL **and** top-level frame), `createHandle` (unknown/duplicate channels throw at start-up; every error goes back as a redacted message only), `fillGaps`.
- `src/main/ipc/conn.js`: `settings:get` (explicit whitelist of fields, `hasKey` boolean), `conn:saveKey` (validate → refuse while a pull runs or without secure storage → test via `environments()` → store; new instance clears `env`; emits `keyChanged`), `conn:test`, `conn:clearKey` (halt pulls → `clearKey` hooks → delete `credentials.bin` and `datakey.bin` → clear `env`). `createJobs` = the Ops Portal's `haltPulls` as a reusable registry for WP3/WP4.
- `src/main/ipc/env.js`: `envs:list` (vendored `environments()` → `v1All`, 500 × ≤40 pages; returns `{ items, truncated }`), `env:select` (`envChoice`).
- `src/main/ipc/validate.js`: `obj`, `str`, `envChoice` (lifted), `connInput`, `externalUrl` + `EXTERNAL_HOSTS` (exact https hosts; Liongard instance hosts, docs, and official framework publishers).
- `src/main/secure/creds.js`: safeStorage key store (lifted from OP `credentials()`/`saveKey`), fail closed without OS storage, Linux `basic_text` treated as unavailable, `redact()` for key, secret and the base64 header; `createApiFactory` (`ctx.api()`), with the lazy dev-only `LGCR_SYNTH=1` swap to `test/helpers/synth-api.js` (clear error until WP4 writes it; impossible when packaged, checked twice: `qa()` and `app.isPackaged`).
- `src/renderer/index.html`: CSP (OP's, tightened: `connect-src 'none'`, `object-src 'none'`, `base-uri 'none'`, `form-action 'none'`, `data:` fonts for the srcdoc preview), minimal S0 Connect form and Connected state.
- `docs/build/contracts.md`: WP2 section (IPC module contract, ctx, exports, the full `window.lgcr` table, CSP, QA hooks).

## Acceptance
- **AC-02**: `settings:get` returns exactly `{ instance, env, hasKey, ready, encryption, synth, lastTest, warnings, version, packaged }`, never the key; nothing in userData holds the key in plain text; `credentials.bin` is 0600. An error body that echoes the key, secret and auth header is redacted on `conn:saveKey` (pending key), `conn:test` and `envs:list` (stored key, via the handle-level scrub). Packaged: `LGCR_SNAPSHOT/USERDATA/PAGE/SYNTH` all ignored, single-instance lock always taken.
- **AC-01 (UI lock, shell part)**: with no key the page shows only Connect; everything else is behind `hasKey`. The real lock across screens is WP11's.
- Spec row: grep test for `setCertificateVerifyProc`, `ignore-certificate-errors`, `certificate-error`, insecure webPreferences, TLS overrides over all of `src/`; permission handlers deny 10 permission types including clipboard; `envs:list` paging with mocked fetch (3 pages / 1,037 rows, hidden dropped, sorted; 41-page server → `truncated`); origin guard refuses remote, sibling-folder, `about:srcdoc`, child-frame and frameless senders.

## Tests
- `test/ipc.test.js` (14): origin guard, channel registry and "Not built yet", handle refuses unknown/duplicate channels, preload surface = `CHANNELS` with one argument max and no raw ipcRenderer, error unwrap, contracts.md lists every channel, envs paging and truncation, no-key error, `env:select` validation, `conn:saveKey` validation before any fetch, test/clearKey flow, instance change forgets client, `externalUrl` table.
- `test/secure.test.js` (13): AC-02 ×3, `LGCR_SYNTH`, no secure storage, creds (Linux backend, redact, undecryptable file), jobs halt ordering and stuck job, window prefs, permissions, navigation/pop-ups/webview, second instance, banned-pattern grep, index.html CSP / no inline script.
- `test/helpers/fake-electron.js`: a fake `electron` module (injected into the require cache) so `main.js` and `preload.js` run under `node --test`.
- Full suite: `node --test "test/**/*.test.js"` → **36 pass, 0 fail** (WP1 9 + WP2 27).

## Left / deferred
- **Live launch not verified here:** Electron 44 never reaches `ready` in this agent's sandbox (even a 3-line `app.whenReady()` script hangs), so `LGCR_SNAPSHOT` could not be exercised. Run `LGCR_USERDATA=.qa/ud LGCR_SNAPSHOT=.qa/shell.png npx electron .` on a normal session to confirm the Connect page renders.
- `conn:clearKey` deletes `datakey.bin` as the spec's lift table says; that makes every encrypted report unreadable. WP3 must purge report files in its `clearKey` hook (or the owner may prefer to keep the data key on "change key"): flagged for WP3 / owner.
- `settings:update` (theme, MSP region, page size) is not in the channel list; theme can be per-viewer in the renderer, and page size/region live in Brand (WP13). Add a channel if WP11 needs one.
- The CSP keeps `style-src 'unsafe-inline'` because the srcdoc preview inherits the parent policy; WP12 should confirm the preview renders under it (and whether `frame-src` needs setting).
- `EXTERNAL_HOSTS` holds a first list of official framework publishers; WP5/WP7 add each pack's source host explicitly.
- `env:select` does not re-check the env against `envs:list` (the key may no longer see it); WP4's run will fail with Liongard's 403 in that case. S2's "client no longer visible" state is WP11's.

## Touched outside my WP
- `src/renderer/connect-stub.js` (new, temporary): the Connect form's script, since index.html can't carry inline script. WP11 deletes it when `shell.js`/`connect.js` land.
- `test/helpers/fake-electron.js` (new, test helper; `test/helpers/` is otherwise WP4/WP6's).
- `docs/build/contracts.md`: appended the WP2 section (as the brief asks).
