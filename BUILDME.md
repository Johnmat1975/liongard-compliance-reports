# Building Liongard Compliance Reports

How to set up, test, run and package the app from source. What the app is and the rules it keeps are in [README.md](README.md). The pre-release steps are in [docs/build/release-checklist.md](docs/build/release-checklist.md).

## What you need

| | Version used for 0.1.0 | Notes |
|---|---|---|
| Node.js | 24.x (24.14.1) | 22 or later: `npm test` uses Node's built-in test runner with a glob |
| npm | 11.x | Comes with Node |
| macOS | 14 or later | Builds the Mac `.dmg`; can also build the Windows installer |
| Python 3 + PyMuPDF | 3.9, PyMuPDF 1.26 | Only for the PDF checks (`npm run qa:pdf`, `npm run qa:e2e`). This Mac has no poppler or LibreOffice |

Everything else comes from `npm`: Electron 44.12.2 and electron-builder 26.16.1, pinned in `package.json`, plus jsdom and axe-core for tests. The app has **no runtime dependencies**.

## 1. Install

```bash
npm ci
```

`npm ci` installs exactly what `package-lock.json` lists. Use `npm install --save-dev --no-audit --no-fund <pkg>` only when you mean to add a dev dependency.

## 2. Test

> **Note:** the `test/` folder (suites, synthetic data and golden reports) is kept in the private development copy and is not published in this repository; the commands below run there.

```bash
npm test                 # every test/**/*.test.js (about 330 tests, ~10 s)
npm run test:tz          # the whole suite in Helsinki, Sydney, Los Angeles, UTC, Kolkata (+05:30) and Chatham (+12:45)
```

- The tests use **synthetic** data only: `test/fixtures-synth/`, a made-up client, built into scenarios by `test/helpers/scenarios.js` (`northwind`, `empty-env`, `all-errored`, `stale-91d`, `aging-89d`, `mfa-46-of-47`, `backup-2019` and more). No Liongard access is needed.
- **Golden reports:** `test/golden/<scenario>/<pack>.json` (6 scenarios × 13 packs: counts and every control's status and word) and `test/golden/<scenario>/model.json` (a 4-framework report model and the rendered HTML's structure), at a fixed clock. If a change is deliberate:

  ```bash
  npm run test:golden:update     # rewrites the goldens
  git diff test/golden           # read every line before committing
  ```

  The golden tests also check, independently of the files, that no-evidence scenarios have no PASS or IN PART and that every count adds up, so a careless update can't bless a dishonest result.
- `test/golden/release.test.js` guards the installer contents, fuses, QA hooks, zero dependencies and pack sources.

### Checks that need Electron and PyMuPDF (run from a normal terminal)

```bash
npm run qa:pdf     # prints 3 scenarios x A4/Letter through the real PDF path and checks the text layer (AC-23, AC-24)
npm run qa:e2e     # the whole flow in the real app on synthetic data, then checks the exported PDF (below)
```

`qa:e2e` (`test/golden/e2e-synth.js`) starts the app with `LGCR_SYNTH=1` and a fresh profile in `.qa/wp14/ud`, clicks through Connect → pick the made-up client → profile → frameworks → Collect evidence → builder → **Export DRAFT PDF**, then checks the PDF with PyMuPDF: every control ID, "Page N of M" and DRAFT on every page, the Compliance basis and provenance line, no `undefined`/`NaN`/`null`, tagged-PDF flags, and **no synthetic person, device or domain name** in the client edition. A second run exports the Technical appendix edition and checks it does name them, with the warning. Output and screenshots stay in `.qa/wp14/` (git-ignored).

## 3. Run from source

```bash
npm start
```

- The app opens on **Connect**. Enter your instance and a **read-only** access key and secret, then pick a client.
- Development runs keep their data in `~/Library/Application Support/liongard-compliance-reports` (macOS) or `%APPDATA%\liongard-compliance-reports` (Windows). Installed copies use a separate "Liongard Compliance Reports" folder.

### Development-only QA hooks

These only work when running from source. In an installed app `qa()` returns `undefined`, so every one of them is ignored.

| Variable | Does |
|---|---|
| `LGCR_SYNTH=1` | Replaces the Liongard API with the synthetic client in `test/helpers/synth-api.js` (made-up clients). Never packaged |
| `LGCR_USERDATA=<dir>` | Uses an isolated profile folder (use one for every QA run) |
| `LGCR_EXPORT_DIR=<dir>` | Exports write there instead of opening the save dialog |
| `LGCR_LOGO_FILE=<file>` | Answers the logo open dialog |
| `LGCR_SNAPSHOT=<out.png>` | Saves a PNG of the window about 1 s after load, then quits |
| `LGCR_PAGE=index.html?screen=<id>` | Which screen to open |
| `LGCR_SIZE=1440x900` | Window size |
| `LGCR_EVAL=<js>` | Runs a JavaScript expression in the page before the snapshot; its (awaited) result prints as `EVAL …` |

Example:

```bash
LGCR_SYNTH=1 LGCR_USERDATA=.qa/ud LGCR_SNAPSHOT=.qa/home.png LGCR_SIZE=1440x900 npx electron .
```

If Electron hangs when started from a sandboxed tool (for example an AI agent's shell), run it from a normal terminal.

### Other dev scripts

- `node scripts/vendor-sync.js --dry-run` — confirms `src/main/engine/` still matches the Ops Portal 0.7.0 source byte for byte (`VENDORED.json`). Never edit `engine/` by hand.
- `node scripts/build-packs.js --check` — confirms the 11 legacy packs match what the vendored catalogues generate.
- `node scripts/render-sample.js [--auditor] [--technical] [--letter] [--issued]` — writes a sample report from synthetic data to `docs/build/samples/`.

## 4. Package

```bash
npm run dist:mac    # dist/Liongard Compliance Reports-0.1.0-universal.dmg
npm run dist:win    # dist/Liongard Compliance Reports Setup 0.1.0.exe (x64, NSIS)
```

- Only `src/**` and `package.json` go into `app.asar` (`build.files`). Tests, fixtures, goldens, docs and `.qa/` are never packaged; `test/golden/release.test.js` fails if that config changes.
- Electron fuses are set at build time: no run-as-Node, no `NODE_OPTIONS`, no `--inspect`, embedded `app.asar` integrity check on, load the app only from `app.asar`, cookie encryption on.
- Builds are **unsigned** (`mac.identity: null`, `win.signExecutable: false`). Pilot users only, with published SHA-256 hashes. Signing (Apple Developer ID, Windows) must be in place before any build goes to an MSP outside Liongard.
- A quick local check without the universal build (uses the Electron already in `node_modules`, no download):

  ```bash
  npx electron-builder --mac dir --arm64 -c.electronDist=node_modules/electron/dist -c.directories.output=/tmp/lgcr-dist
  npx asar list "/tmp/lgcr-dist/mac-arm64/Liongard Compliance Reports.app/Contents/Resources/app.asar"
  ```

  This copy also carries Electron's `default_app.asar` (it comes from the unpacked Electron), so use it for the `asar list` check only, never to ship.

Then follow `docs/build/release-checklist.md`.
