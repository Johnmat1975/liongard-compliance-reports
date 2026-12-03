# Build rules for every work package (WP) agent

The spec is `docs/design/2026-11-30/product-manager.md` (the PM's v0.1 build spec). Read it in full, plus the specialist proposals your WP names. The project root is `~/Documents/Claude/Liongard_Compliance_Reports_App`.

## Product owner decisions (taken on the PM's recommended defaults; the owner reviews at the end)
1. No full white-label: the locked line "Technical evidence from Liongard, collected <from>–<to>" stays in the footer and on the Compliance basis page.
2. No DOCX in v0.1 (PDF A4/Letter, self-contained HTML, CSV).
3. Counts by default; names only in the opt-in Technical appendix edition. Encrypted at rest. Never-issued snapshots purged after 30 days; issued versions kept 24 months (configurable).
4. Frameworks: the 11 existing catalogues plus GDPR / UK GDPR Art 32 and a CE+ mode. Regions UK, EU (Ireland named), US, AU, ZA; "Other" → CIS baseline.
5. Unsigned builds for pilot users only.

## Hard rules
1. **Build phase:** you write code, but only in the files your WP owns (listed in your brief). If you need a change in a file another WP owns, make the smallest possible additive change, and record it under "Touched outside my WP" in your notes.
2. **Never edit `src/main/engine/`** (frozen vendored copy, D1). Never touch `~/Documents/Claude/MSP_Ops_Portal_App` (read only) or `~/Documents/Claude/MSP_Ops_Portal`.
3. **No secrets, no live calls:** do not read any Electron userData folder, `credentials.bin` or `settings.json`. Do not call the Liongard API or Liongard MCP data tools (the read-only `lg-readme` docs tools are fine). Do not push to git; do not commit (the lead commits between phases).
4. **Synthetic data only:** `test/fixtures-synth/` ("Northwind Demo"). Never read any `fixtures/` folder.
5. **Zero runtime dependencies.** Dev-only dependencies need a strong reason (jsdom and axe-core are pre-approved for tests); install with `npm install --save-dev --no-audit --no-fund`.
6. **Plain CommonJS JavaScript** in main (Node 22 / Electron 44.4.5), no build step, no TypeScript. Renderer is plain ES2022 scripts with no bundler, sandboxed, CSP `default-src 'self'`, no inline script.
7. **Tests:** `node --test "test/**/*.test.js"`. Your WP adds tests named in the spec. Before you finish, run the full suite. If something outside your WP fails because another agent is mid-change, note it rather than "fixing" their files.
8. **Clock:** the report path takes an injected clock; no argument-less `new Date()` or `Date.now()` in `src/main/report/` (AC-25).
9. **Escaping:** every string that came from Liongard or the MSP is escaped before it reaches HTML (use `report/html.js` once it exists; in the renderer, set `textContent`, never `innerHTML` with data).
10. **Honesty invariants** (brief rules 3-5, spec GR-1..GR-12): no evidence is never a pass; attestations never count as a technical pass; MSP text never changes a status; no single compliance percentage.
11. **UI conventions (product owner's standing preferences):** launcher cards on Home with data only behind a click; real `<button>`s, never hash links; light and dark themes (`tokens.css` is the single colour source; the Ops Portal's v2 palette: navy #0B1F3A, menu #132B4F, blue #2457C5, gold accent for accents only); Lato from bundled fonts; the report preview and exports are always light.
12. **Notes:** finish by writing `docs/build/<wp>.md`: what you built (files), how it meets the WP's acceptance criteria, tests added and the suite result, what's left or deferred, and "Touched outside my WP". Your final message: at most 10 lines, with the notes path and test result.

## Shared contracts (keep stable; later WPs build on them)
- **IPC:** every channel is registered via `src/main/ipc/handle.js` (origin guard). `src/main/main.js` loads every `src/main/ipc/*.js` module that exports `register(handle, ctx)`. `ctx` carries `{ app, store, settings(), saveSettings(), creds, api(), qa(name), userFile(name) }` and grows as WPs add to it (document it in `docs/build/contracts.md`).
- **Preload:** `src/main/preload.js` exposes `window.lgcr` with one named function per channel. WP2 creates it with the whole v0.1 channel list from the spec; later WPs implement the handlers. Channels with no handler yet reject with "Not built yet".
- **QA hooks (dev only, `!app.isPackaged`):** `LGCR_SNAPSHOT=/path.png`, `LGCR_PAGE=<file.html?query>`, `LGCR_EVAL=<js>`, `LGCR_SIZE=WxH`, `LGCR_USERDATA=<dir>` (isolated profile for QA), and `LGCR_SYNTH=1`, which replaces the Liongard API with an in-memory client that serves the synthetic Northwind Demo data (so the whole flow can be exercised without a key). `LGCR_SYNTH` must be impossible in a packaged build, and the synthetic data must never be in the installer (`build.files` is `src/**` only; the synthetic client lives in `test/` and is required lazily from there).
