# Release checklist: Liongard Compliance Reports v0.1

Owner: qa-engineer (WP14). Walked on 30 Nov 2026 against the synthetic data only (`test/fixtures-synth/`, "Northwind Demo"). Spec: `docs/design/2026-11-30/product-manager.md` (acceptance criteria AC-01 to AC-26) and the QA proposal's release checklist (`docs/design/2026-11-30/qa-engineer.md` §9).

Result key: **PASS** = an automated test or a recorded run shows it · **PASS (manual left)** = automated part passes, a named manual step remains before shipping · **NOT COVERED** = nothing checks it yet.

## Before every release build

Run these in order from a normal terminal (Electron does not start inside some sandboxed agent shells). Record the result line of each.

| # | Step | Command / action | 30 Nov 2026 result |
|---|---|---|---|
| 1 | Unit, integration and golden tests | `npm test` | 325 tests: 324 pass, 0 fail, 1 skipped (the PDF smoke, step 3) |
| 2 | The same in six timezones | `npm run test:tz` | Exit 0. Helsinki, Sydney, Los Angeles, UTC, Kolkata, Chatham: 324 pass, 0 fail each |
| 3 | PDF text-layer smoke | `npm run qa:pdf` | Pass: 3 scenarios × A4/Letter |
| 4 | End-to-end in the real app (synthetic) | `npm run qa:e2e` | Pass: 27-page DRAFT PDF, 0 of 85 synthetic names in the client edition, 83 of 85 in the technical edition |
| 5 | Golden diffs reviewed | `git diff test/golden` after any `npm run test:golden:update` | First version of the goldens written in WP14; read in review |
| 6 | Vendored engine unchanged | `node scripts/vendor-sync.js --dry-run` | 0 differences |
| 7 | Packs match their generator | `node scripts/build-packs.js --check` | 0 files differ |
| 8 | Build the installers | `npm run dist:mac`, `npm run dist:win` | **Not run in WP14** (the universal DMG downloads both Electron arches). A local arm64 `--dir` build was used for steps 9–10 |
| 9 | Nothing but source in the installer | `npx asar list <app>/Contents/Resources/app.asar` | 155 entries: `/package.json` and 154 under `/src/`. No `test/`, `fixtures*`, `golden/`, `.qa`, docs, `settings.json`, `credentials.bin` or `datakey.bin`. **Repeat on the real DMG and EXE** |
| 10 | Fuses | `@electron/fuses` read of the built app | RunAsNode off, NODE_OPTIONS off, inspect args off, asar integrity on, only-load-from-asar on, cookie encryption on. **Repeat on the real DMG and EXE** |
| 11 | Packaged first run | Install the DMG on a clean user account; open it | **Manual, not done.** Expect "Connect to Liongard" with no client, no synthetic flag in the bar, every other screen locked, and `LGCR_SYNTH=1 open -a …` still showing Connect |
| 12 | Eyeball the PDFs | Open `.qa/wp14/client-*.pdf` and the `qa:pdf` output (`LGCR_SMOKE_KEEP=1`) in Preview, light mode, A4 and Letter | **Manual** |
| 13 | Publish hashes | `shasum -a 256 dist/*.dmg dist/*.exe` | With the pilot build only. Unsigned builds go to named internal or pilot users (owner decision 5) |

QA release checklist items from the QA proposal §9: 1 = steps 1–2; 2 = step 5; 3 = steps 3, 4 and 12; 4 = step 9; 5 = step 10 and `test/golden/release.test.js` (QA hooks go through `qa()`, which is `undefined` when packaged); 6 = step 11; 7 = `test/golden/release.test.js` "checklist 7" and `test/packs.test.js`.

## Acceptance criteria walk (AC-01 to AC-26)

Test files are under `test/`. "jsdom" = the real renderer scripts in jsdom with the real main-process handlers behind a fake `window.lgcr`.

### Setup and safety
| AC | Result | Evidence |
|---|---|---|
| AC-01 no key → only Connect; no client data packaged; `asar list` clean | PASS (manual left) | `renderer-screens.test.js` (every screen id lands on Connect with no key; nothing but `settings:get` called). `golden/release.test.js` (`build.files` is `src/**` + `package.json` only, no extra resources, no test/fixture/golden path in `src/`, no synthetic name in `src/`). Step 9 `asar list` on a local arm64 build. Left: step 9 on the real DMG/EXE and step 11 (packaged first run) |
| AC-02 key never crosses IPC; errors never carry it; `qa()` undefined when packaged | PASS | `secure.test.js` (three AC-02 tests); `golden/release.test.js` (every `LGCR_*` read goes through `qa()`/`ctx.qa`; `LGCR_SYNTH` gated on `!app.isPackaged`; synthetic client outside `src/`) |
| AC-03 no secure storage → nothing saved; files are ciphertext; AAD binds the client | PASS | `secure.test.js` (five AC-03 tests: refusal writes nothing, ciphertext on disk, moved file fails, tamper, unusable key) |
| AC-04 SVG/HTML in a .png refused; JPEG EXIF stripped | PASS | `images.test.js`, `brand-ipc.test.js`, `brand-screen.test.js`; WP13 also checked the real `nativeImage` decoder headless |

### Scoping
| AC | Result | Evidence |
|---|---|---|
| AC-05 recommender cases with reasons | PASS | `recommend.test.js` (US healthcare, IE finance ×2, UK retail + cards, cards "Not sure" → Possibly applies, reasons and one tier each); `renderer-screens.test.js` (S4). The e2e run (GB, retail, cards) recommended CE, PCI, GDPR 32 |
| AC-06 "N of M for this stack" before a pull; under 15% warning | PASS | `recommend.test.js` (two AC-06 tests); `renderer-screens.test.js` (S4 under-15% state) |

### Evidence honesty
| AC | Result | Evidence |
|---|---|---|
| AC-07 empty and errored → no PASS/IN PART; "evidenced 0 of Y" | PASS | `invariants.test.js`, `render.test.js` (HTML), `golden/golden.test.js` (all 13 packs for `empty-env`, `all-errored` and `stale-91d`, checked independently of the golden files) |
| AC-08 89 d AGING, 91 d NO EVIDENCE · STALE, 2019 Veeam not a pass | PASS | `recency.test.js` (three AC-08 tests: IN PART "job recency not verified", as v0.1 has no confirmed date field); `golden/golden.test.js` (`backup-2019` golden + guard) |
| AC-09 MFA 46 of 47: CE A7, PCI 8.4.2, E8 MFA FAIL; CIS 6.3 IN PART | PASS | `rollup.test.js`; `golden/golden.test.js` reads the same words from the `mfa-46-of-47` goldens |
| AC-10 parity with the vendored engine (gates off) | PASS | `parity.test.js` (every scenario; differences only the logged CHANGELOG rules) |
| AC-11 same check, same status in every framework | PASS | `rollup.test.js` |
| AC-12 totals add up; cover, summary, table, appendix agree | PASS | `invariants.test.js`, `model.test.js`; `golden/golden.test.js` re-checks the identities for 6 scenarios × 13 packs |

### Customisation and guard-rails
| AC | Result | Evidence |
|---|---|---|
| AC-13 GR-1 fuzz, 1,000 edit sets | PASS | `model.test.js` ("1,000 random MSP edit sets leave every status, word, population and count byte-identical") |
| AC-14 every control once in the HTML, whatever the switches | PASS | `model.test.js` (placements), `render.test.js` (HTML, hidden groups), `golden/golden.test.js` (`data-ctl` count = control count for 6 scenarios) |
| AC-15 basis, Not-a-certification box, footer, versions, dates, ID in every export | PASS | `render.test.js` (AC-15, every switch); `pdf.smoke` (`qa:pdf`) and the e2e check statement + provenance in the PDF text layer |
| AC-16 MSP text only in MSP blocks; `<img onerror>` escaped everywhere incl. footer | PASS | `render.test.js` (GR-6 / AC-16, footer template included) |
| AC-17 "Fully compliant" on FAIL warns; Issue blocked until acknowledged (user + time stored) | PASS | `lint.test.js`, `report-ipc.test.js`, `builder.test.js` (UI) |
| AC-18 `#FFD100` ink ≥ 4.5:1 and navy on band; `#E30613` collision; chips never change | PASS | `brand.test.js`, `brand-ipc.test.js`, `brand-screen.test.js` |

### Lifecycle, history, privacy
| AC | Result | Evidence |
|---|---|---|
| AC-19 issued read-only; same numbers after the 30-day purge; PDF hash matches | PASS | `issue.test.js` (purge, re-open, `modelHash`, PDF SHA-256, tamper refused), `model.test.js`, `history.test.js` (UI shows the stored HTML) |
| AC-20 Run again: carried text hidden until confirmed; expiries; four buckets | PASS | `diff.test.js` (two AC-20 tests), `report-ipc.test.js`, `history.test.js` (end to end Q1 → Q2 through the real handlers) |
| AC-21 client edition names nobody (PDF text layer and HTML); technical edition warns and names | PASS | `editions.test.js` (model), `csv.test.js` (CSV); **PDF text layer: `qa:e2e`** (client DRAFT PDF: 0 of 85 synthetic names; technical DRAFT PDF: 83 of 85 plus "This file names …") |
| AC-22 DRAFT watermark on every page; none when issued; issued can't be edited | PASS | `render.test.js`, `issue.test.js`; `qa:pdf` (DRAFT on every page of the draft, none on issued); `qa:e2e` (DRAFT on all 27 pages) |

### Output quality and accessibility
| AC | Result | Evidence |
|---|---|---|
| AC-23 PDF text layer, 3 scenarios × A4/Letter | PASS | `npm run qa:pdf` (`pdf.smoke.test.js` + `helpers/pdf-smoke.py`): every control ID, "Page N of M" on every page, scope statement, no bad words; the e2e PDF passes the same checker |
| AC-24 one h1, no skipped levels, captions, `th[scope]`, alt, words in status cells, `lang`; PDF `/MarkInfo`, `/StructTreeRoot`, `/Lang`, title | PASS | `a11y.test.js` (+ axe-core), `golden/golden.test.js` (heading levels for 6 scenarios), `qa:pdf` (catalog). Catalog `/Title` is absent: WP0's recorded gap (title is in the Info dictionary) |
| AC-25 all tests pass under `test:tz`; no argument-less `Date` in the report path | PASS | `npm run test:tz` exit 0; `model.test.js` and `recency.test.js` (lint over `src/main/report/`); `golden/golden.test.js` (goldens identical in all six zones, and the TZ really takes effect) |
| AC-26 builder keyboard: reorder by buttons/Alt+arrows, dialogs trap/return focus, 24×24 targets, focus not under sticky bars | PASS | `builder.test.js` (sections, dialogs, F6, AC-26 CSS). Real `showModal` focus seen only by screenshot (WP12) |

## Known issues and risks found in WP14 (not fixed: owners named)
1. **Client and technical exports share one file name** (`<client>-<pack>-<date>-v<n>[-DRAFT].pdf`, no edition). Exporting both editions of a draft to the same folder overwrites one with the other (after the save dialog's overwrite prompt), and a named-people file looks exactly like the client file. Suggest adding `-technical` to the name of the names-bearing edition (`report/issue.js fileName`, called from `ipc/export.js`; WP10). The e2e run moves the client PDF aside before exporting the technical one.
2. **Packaged first run not exercised** (step 11). QA hooks can't run in a packaged app by design, so this is a person with a clean account.
3. **The real DMG/EXE were not built here** (step 8). The `asar list` and fuse checks ran on a local arm64 `--dir` build made from `node_modules/electron/dist`; that copy also contains Electron's `default_app.asar`, which must be checked to be absent in the real DMG.
4. **Cyber insurance readiness (`ins`) has no source URL** by design: there's no single standard. Every row says so in its source text; `release.test.js` allows only this pack an empty source list.
