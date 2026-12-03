# UI build: screen-fixes package (1 Dec 2026)

Spec: `docs/reviews/2026-12-01-ui/product-manager.md` §3. This package covers the must and should U-items that the left-nav package (`docs/build/ui-left-nav.md`) left to the screens: the Home items from §2.9, U2, the screen side of U3, U5 and U6, and U7, U8, U9 and U10.

## What I built
- **Home (`home.js`)**
  - There are four cards now. The Settings card is gone (Q2), because Settings is in the nav.
  - New report goes through `App.newReport()`.
  - The three secondary cards share one row (`@container view ≥ 760px`).
- **U2 Drafts (`home.js`)**
  - The h1 is now "Drafts", and the "Change client" button is gone.
  - Drafts show as a table, newest first, with these columns: Report, Frameworks (by name, with the lead marked), Version, Evidence as of, Last edited ("Today 16:18" or "28 Nov 2026 09:10", never just "today"), and Status.
  - The title is the row's one open button, and its hit area stretches over the whole row. Its accessible name is "Open <title>, <frameworks>, last edited <time>".
  - Each row has a "More" disclosure (`aria-expanded`/`aria-controls`, not `role=menu`; Esc closes it and returns focus) with Rename… and Delete draft…:
    - Rename opens a native dialog and saves through `report:save` `meta.title`.
    - Delete asks for confirmation in a danger `confirmDialog`, calls `report:delete`, then `App.refreshNav()`.
  - The empty state goes through `App.newReport()`.
- **U2 builder (`builder/screen.js`)**
  - New "Delete draft…" button in the header (quiet style). It shows only on a draft that has never been issued.
  - The builder and Issue (`builder/issue.js`) headers use one title format: "title · client · frameworks · Version n (draft)".
- **U7 All clients (`home.js`, `history.js`)**
  - Drafts and Report history get a "This client / All clients" switch (`aria-pressed` buttons). The choice is remembered for the session.
  - All clients calls `report:list { scope: 'all' }` and adds a Client column.
  - Opening another client's draft pins that client first, then opens it. Rename and Delete appear only for the current client.
  - History's All clients view is one table. A row opens that client's history.
  - The "Change client" button is removed from History.
- **U3 (`profile.js`, `frameworks.js`, `collect.js`, plus shell helpers)**
  - When you continue on Frameworks, the choices are saved through `profile:save { choices }`. Skip saves them too, with `skip: true`.
  - Frameworks and Evidence call `App.loadWizard(envId)`, which fills an empty wizard from the saved choices. This fixes "No frameworks chosen yet" after a restart.
  - Each step-bar step is marked done from state (`steps(id, { done: App.wizardDone(wiz) })`). Profile counts as done only when a profile is saved or skipped.
- **U5 (`builder/preview.js`)**
  - A loading layer ("Rendering the preview…") sits over the paper until the frame's `load` event fires.
  - If the preview fails, the pane shows an error banner with a Try again button.
  - The pane exposes `data-pv-state` (loading, ready, empty or error).
  - Issue already shows "Checking the report…" straight away.
- **U6 (`builder/screen.js`)**: opening a report that belongs to another client shows a warning banner:
  - With "Switch to <client>" when the params carry `envId`/`envName`.
  - Otherwise with "Pick the client".
- **U8**: `App.syncClientName(items)` re-pins the picked client under its live Liongard name whenever a live env list is read. That happens in the client picker, in Settings and in the nav switcher. Since then the nav, the subtitles and Settings ("Delete <name>'s reports") show the same name.
- **U9 (`connect.js`)**: when you are connected and `data:info` shows reports, "Go to Home" is the primary button and "Start a new report" is secondary. Step 3 becomes "Ready to work" with a tick, not a "3".
- **U10 (`builder/outline.js`)**: a required section shows one lock icon with the tooltip "Required section" and screen-reader text "<title>: required section, every report carries it". It no longer has a disabled checkbox, a padlock and the word "Required".
- **`app.css`** (appended block): the scope switch, the drafts table with a stretched row button and a focus ring on the row, the More popover, the quiet button, status tags, the required lock, the preview loading layer and the 3-up launcher. All colours come from tokens.

## Tests
- New `test/ui-screen-fixes.test.js` (11 tests) runs in jsdom against the real `report:list/save/delete` and `profile:save` handlers. It covers:
  - the drafts table, columns and one open button per row, axe-clean;
  - Rename, plus Delete with cancel and confirm;
  - the builder's Delete draft and its header format;
  - All clients through main and the UI, including the switch before opening;
  - the History All clients table, axe-clean;
  - U3 across two sessions, plus main validation of `choices`;
  - U5 error → Try again → loading → ready;
  - U6 Switch to and Pick the client;
  - U8 live name;
  - U9 returning versus first-time users;
  - Home New report and the missing Settings card.
- Updated only where the spec changes behaviour:
  - `renderer-screens.test.js` S1: four cards, the drafts table row and the open button name;
  - `builder.test.js`: the required section is a lock, not a checkbox (U10);
  - `history.test.js` AC-20: frameworks by name.
- Helpers (additive):
  - `test/helpers/renderer.js`: `report:list` takes a payload (`opts.allReports`); profile choices round-trip (`opts.choices`); optional `report:open` (`opts.open`).
  - `test/helpers/builder.js`: real `report:delete`.
- Full suite `node --test "test/**/*.test.js"`: 575 tests, 570 pass, 4 skipped, 1 fail. The failure is the expected engine-vendoring dry-run.
  - Mid-build, another package's i18n change broke every module load for a while. I verified against a scratch copy in that window, then re-ran the full suite here once it was fixed.

## Visual check
- Synthetic mode only, with an isolated profile at `.qa/ui-build/ud/screenfix`. The data was seeded through the app's own IPC: two clients, four drafts.
- The capture runs from a scratch copy, because the real tree briefly failed to load.
- Shots are in `.qa/ui-build/screenfix/`:
  - home at 1280 light and 1440 dark;
  - drafts in light and dark, All clients at 1280, and the More popover in light and dark;
  - builder at 1440 light and 1280 dark, both with the preview ready;
  - collect (Profile "to do", frameworks seeded);
  - frameworks in dark, connect (returning), settings in dark, history in light, issue in dark.

## Touched outside my WP (all additive)
- `src/main/ipc/report.js` `list`:
  - every item now also carries `envId`, `current`, `frameworkNames` and `evidenceAt`;
  - `{ scope: 'all' }` walks every client folder of the connected instance.
- `src/main/ipc/profile.js`:
  - `profile:save { choices }` (with no `profile`) validates them (known packs, 1-4, lead among them, reasons ≤ 200) and writes them to `clients/<i>/<env>/choices.json`;
  - `profile:get` adds `choices` only when some are saved, so the existing round-trip test is unchanged.
- `src/main/main.js` `snapshot()` (dev QA only):
  - it now polls for `body[data-ready="1"]` and the preview's `data-pv-state` for up to 15 s, instead of waiting a fixed second;
  - on a timeout it logs, sets exit code 2 and still captures.
- `src/renderer/shell.js` (additive helpers):
  - `loadWizard`, `saveWizard`, `wizardDone` and `syncClientName` on `App`;
  - one call to `syncClientName` when the switcher's env list loads.
- `src/renderer/app.css`: one appended block.

## Left or deferred
- The "Ready to issue" status chip needs a pre-flight per row, which is too costly for a list. Rows show "In progress", "Needs evidence" or "Run again from vN" instead.
- Recent clients are still kept in memory only. That is the left-nav package's note, and it needs a settings-write channel.
- In All clients, another client's name comes from the draft's stored `clientName` until you switch to that client. The live list isn't read just to label rows.
