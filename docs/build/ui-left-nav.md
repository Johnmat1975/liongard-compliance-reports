# UI build: left-nav package (1 Dec 2026)

Spec: `docs/reviews/2026-12-01-ui/product-manager.md` §2 (LEFT NAV SPEC) plus the shell/header/app.css parts of U1, U3, U4, U5, U6 and U11.

## What I built
- `src/renderer/index.html`: new frame. Header (logo/Home, synth flag, theme, and a Menu button shown only at ≤ 900px) → `div.app-frame` → `nav#appNav[aria-label=Main]` + `div.app-col` (banners, main, footer). The nav sits between the header and main in the DOM, so the tab order is skip link → bar → nav → content. `#clientPill` and `#settingsBtn` are gone from the bar.
- `src/renderer/shell.js`:
  - One `NAV` list, built once in `wireChrome()` and repainted only in `paintChrome()`. Every item is `<li><button type=button data-nav>` in a `<ul aria-labelledby>` (Reports / Workspace). There is no role=menu and no links. Items call `go()`, and New report calls the new `App.newReport()` (resetWizard → client `purpose:'new'`), so `gate()` still applies.
  - `aria-current="page"` comes from `navKeyOf(id, params)`: a screen's own optional `nav` key on `App.register`, then the shell's `NAV_OF` map (builder/issue→drafts, version/compare→history, profile/frameworks/collect→new, connect→settings, missing→none). `client` maps to `new` only when `purpose==='new'`.
  - New report step badge (`3/5`, aria-hidden, plus sr-only ", step 3 of 5"). Drafts badge (the current client's draft count, `aria-label="Drafts, N for <client>"`, hidden at 0). It is never requested without a client. `App.refreshNav()` recounts, for the drafts package to call after a delete.
  - Client switcher at the top of the nav: a 56px button (eyebrow, name, "Environment N", chevron; initials circle in rail) with the old pill's accessible name. It opens a non-modal popover (`aria-expanded`/`aria-controls`) with a search over the env list (read once per session), Recent (up to 5 env IDs, most recent first) and "All clients…" (→ client `purpose:'switch'`). Esc or a click outside closes it and returns focus to the switcher.
  - Switch rules: Home/Drafts/History/Brand/Settings stay where they are; builder/Issue go to Drafts; wizard screens reset and go to Profile.
  - U6: `go()` clears the back stack and `resetWizard()` whenever `settings.env.ID` changes, by any route.
  - Collapse toggle (`aria-expanded`, remembered in localStorage `lgcr-nav` in try/catch). `body.nav-narrow` comes from matchMedia (< 1180px). The drawer is open/closed via `body.nav-open` (Esc closes it and refocuses Menu).
  - U5 (shell part): `body.dataset.ready` is cleared at the start of `go()` and set to '1' after render resolves. A failed `refresh()` keeps the last known settings, so the chrome never repaints as "no key".
  - U3 (shell part): `steps(currentId, { done })`. With a `done` list, an earlier step not in it shows "to do" (still a button back). Without the list, the v0.1 behaviour is unchanged.
- `src/renderer/app.css`:
  - Frame grid and nav styles. Active styling keys only off `[aria-current="page"]`: a gold inset bar, the `--chrome-menu-active` fill, and white bold text.
  - A white focus ring inside the nav, and the switcher popover styled as a card.
  - The rail rules sit under `@media (min-width:901px)`, keyed on `body:is(.nav-collapsed,.nav-narrow,.is-builder,[data-screen=builder],[data-screen=issue])`. That is CSS only, so the builder's cleanup is unchanged. Labels become hover/focus tooltips, and Esc hides them.
  - The ≤ 900px drawer and Menu button.
  - One page container (`.app-view` 1120px, 24px 32px padding, centred in the content column, `container-type:inline-size`). The builder uses `max-width:none` with the same 32px gutter.
  - The builder's two `@media` queries are now `@container view` queries (3 columns ≥ 1100, 2 from 700, 1 below). The outline column is `minmax(260px,300px)`.
  - U4: `.app-btn--primary`, the Home hero, the step circles, the setup step number and the builder filter chips use `--action-fill`/`--on-action-fill`. The gold top rule is on the hero only. The pressed theme chip is white with a navy icon on the bar, and filled in Settings.
- `src/renderer/tokens.css` (additions, plus one value change): `--chrome-menu` is #132B4F in both themes. New tokens: `--chrome-menu-ink`, `--chrome-menu-muted`, `--chrome-menu-hover`, `--chrome-menu-active`, `--chrome-menu-line`, `--chrome-focus`, `--chrome-menu-edge` (a 1px edge in dark), `--action-fill`, `--action-fill-hover`, `--on-action-fill`, and `--nav-w-collapsed:64px`. `--chrome-menu-on` is removed (it was unused).

## Tests
- New `test/renderer-nav.test.js` (13 tests):
  - nav DOM order, buttons only, no menu roles, group labels; header clean-up; axe-clean with the nav and with the popover open.
  - `aria-current` across every screen and the sub-screen map; step badge; a screen's own `nav` key.
  - the gate through nav items; `newReport()` resets the wizard; focus stays out of the nav.
  - nav hidden with no key; the drafts badge and its label; no `report:list` without a client.
  - the switcher popover: search, Esc, click outside.
  - a switch keeps the section, clears Back, fills Recent, sends builder→Drafts and wizard→Profile.
  - the collapse toggle, plus CSS assertions for the forced rail, the drawer and the container queries.
  - routing: the goBack fallback, the 30-entry cap, latest-wins, the gate `next` round-trip, the ready flag.
  - refresh failure keeps the chrome; `steps({done})`.
  - nav and action-fill contrast in both themes.
  - U6 builder leave-and-save: type, click Report history at once, reopen, and the text is there. The existing `flushFocused()` in cleanup is enough, so `go()` needs no async `leave()`.
- Updated `test/renderer-screens.test.js`, only where the spec changes behaviour: the AC-01 test asserts there is no pill or Settings button and that the nav is hidden. The shell test uses the nav switcher → All clients.
- Full suite `node --test "test/**/*.test.js"`: 564 tests, 559 pass, 4 skipped, 1 fail. The failure is the expected engine-vendoring dry-run.

## Visual check
Synthetic mode, isolated profile `.qa/ui-build/ud/leftnav`. Shots are in `.qa/ui-build/leftnav/`:
- home at 1440 light and dark;
- builder at 1280 (rail, 3 columns) and at the 1024 minimum, dark (rail, 2 columns, preview toggle, no sideways scroll);
- frameworks at 1280 (New report 3/5, Drafts badge);
- switcher popover in dark;
- collapsed rail with the keyboard tooltip;
- a 1100px window (forced rail, toggle hidden).

The ≤ 900px drawer can't be captured, because Electron now clamps the window to 1024. It is covered by the CSS assertions only.

## Left for other packages / deferred
- `home.js` (not mine): remove the Settings card (Q2), rename the drafts screen h1 to "Drafts", remove the per-screen "Change client" buttons (`home.js`, `history.js`), and route Home's New report and the drafts empty state through `App.newReport()`. The S1 Home test still expects five cards until that lands.
- U3 wizard persistence and calling `steps(id, { done })` from client/profile/frameworks/collect: the wizard package.
- U5: `main.js` `snapshot()` polling for `body[data-ready="1"]` and the preview `data-state`, the preview loading/error state, and the re-shoot: the QA package.
- Recent clients are kept **in memory for the session only**. The spec wants them in the encrypted settings store through IPC, but there is no settings-write channel yet. It needs a main-side field plus a preload channel.
- U8 (one client name): the nav shows `settings.env.Name` as main stores it. Making that the live Liongard name is a main/client-screen change.

## Touched outside my WP
- `src/main/main.js:91`: `minWidth: 1024, minHeight: 680` (spec §2.5 / Q7). This is a one-line change.
- `test/renderer-screens.test.js`: the two assertions above.
