# Getting started guide and screen help (3 Dec 2026)

Owner request: "a tour function on how to use it". It is built as a checklist plus per-screen help, not an overlay tour, for three reasons:

- the app ships with no data, so a tour would point at empty screens;
- people skip tours;
- tours break whenever a screen changes.

## What it is
- **Getting started card on Home** (`src/renderer/guide.js` `card`), above the launcher. It has seven steps:
  1. Connect to Liongard.
  2. Add your MSP name and logo.
  3. Pick a client.
  4. Describe the client.
  5. Choose the frameworks.
  6. Collect evidence.
  7. Build and issue a report.

  Each step:
  - ticks itself off from what this computer actually holds: `settings:get`, `brand:get` (BrandView `brand.name`), `data:info` (per-client profile, snapshot and version counts), and `profile:get` choices;
  - has a one-line "why" and one button to the screen that does it. The next step's button is the primary one, and steps that need a client are disabled until one is picked.

  The card also has a progress bar and "N of 7 steps done". Below the steps, "When you have a report" points to the drift report, the evidence annex and Run again. **Hide this guide** hides the card. **Settings > Help > Show Getting started on Home** brings it back.
- **"What this screen does"** is a `<details>` panel under the title of every screen except Home (`HELP` in `guide.js`). `shell.js` `pageHead()` adds it inside the header block, so every screen gets its help from one place. It is closed by default, and its open/closed state is remembered.
- Both remembered settings (card hidden, panel open) are a per-viewer convenience: `localStorage`, with an in-memory copy for the session when storage isn't available.
- Nothing is changed or sent anywhere. The guide reads only counts and flags main already gives the renderer. The app UI stays English, like the rest of the UI.

## Files
- `src/renderer/guide.js` (new): HELP, `helpFor`, `card`, `progressOf`, `steps`, `hidden`/`setHidden`.
- `src/renderer/shell.js`: `pageHead` adds the help panel.
- `src/renderer/home.js`: the card slot above the launcher.
- `src/renderer/settings.js`: the Help card with "Show Getting started on Home".
- `src/renderer/index.html`: loads `guide.js` after `shell.js`.
- `src/renderer/app.css`: `.app-gs-*` and `.app-help*`, using tokens only, in light and dark themes.

## Tests
`test/guide.test.js` covers:
- step order and ticks from synthetic data, the next step's primary button, and disabled client-only steps;
- every step done shows "You're set up", and a missing step's button opens its screen;
- Hide and Show from Settings;
- the help panel on each screen: one h1, closed by default, open state remembered;
- axe structure rules on Home and Frameworks.

Checked in the real app with the live profile: Home ticked every step, and the help panel was checked on Frameworks, in light and dark themes.
