# About the app (4 Dec 2026)

Owner request: an "About" in the app, about the app itself (what it is and does), not only version details. Mockup first (`.qa/mockups/about.html`, internal), then built.

## Screen
`src/renderer/about.js` registers `about` with `needs: 'none'`, so it opens before a key is saved. It has:
- a navy hero with the icon (`src/renderer/app-icon.png`, 192 px, from `build/icon.png`) and a one-line description;
- What it is, Who it's for, How it works (6 steps), What you get;
- Frameworks covered, grouped by region from the loaded packs (a new pack falls under International);
- Honest by design, Your data stays yours;
- a footer with the version, Copy details for support, What's new and Licences, plus the legal line.

It opens from:
- Settings ▸ About ▸ **About this app** (`#aboutOpen`);
- the macOS app menu ▸ About Liongard Compliance Reports;
- Help ▸ About on Windows.

The header line avoids an unmeasured time-saving claim ("without building it by hand", not "minutes instead of days").

## Main side
`src/main/ipc/about.js`:
- **`app:about` → AboutView:** version, pilot, packaged, system, arch, Electron version, engine provenance from `VENDORED.json` with a run-time hash check of every vendored file (`intact`), packs (id, name, version, review date), the instance host, and the release-notes URL. Never the key, client names or report content.
- **`app:copyDetails`:** the same details as plain text, on the clipboard.
- **`app:open`:** `{ target: 'releaseNotes' }` opens this version's GitHub release; `{ target: 'licences' }` opens Electron's `LICENSES.chromium.html` (installed app only; a development copy says so). Any other target is refused.
- **`menuTemplate()`:** the app menu that `main.js` sets. Edit stays for copy and paste; reload and developer tools appear only in a development copy. About sends the `app:show` event, which `about.js` listens for.

Colours come from tokens only: `--chrome-ink` and `--chrome-ink-soft` were added for text on the navy hero.

## Tests
`test/about.test.js`:
- the view, and that it holds no client or key;
- the copy text, the links, and that an unknown link is refused;
- the menu on macOS, Windows and in development;
- that `main.js` sets the menu and its About sends `app:show`;
- the screen from Settings, from the menu with no key, and the licences message.

The renderer harness gained `lgcr.app` and `showAbout()`; the fake Electron gained `Menu` and `clipboard`. Full suite: 777 tests, 0 failures.
