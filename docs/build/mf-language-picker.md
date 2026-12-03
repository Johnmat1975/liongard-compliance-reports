# Must-fix — language-picker (2 Dec 2026)

Owner ask: John could not find where to change the report language (only Builder → Cover → Report settings).
Source: `docs/reviews/2026-12-02-report-review/ui-designer.md` section D. John said "Yes, start must-fixes".

## What I built

One shared control, `src/renderer/lang-picker.js` (`window.LGCR_LANG`), used in four places with the same label
("Report language") and hint ("Language of the PDF and HTML. The app itself stays in English."):

| Place | File | What the user sees |
|---|---|---|
| 1. Client profile | `src/renderer/profile.js` | A "Report language" section after the essentials: select "Default report language". First option = `Automatic: English (UK), from client country GB` and it re-labels live as countries are ticked (FR → `Automatic: Français (French), from client country FR (machine-translated, not yet reviewed)`). Saved with the profile (`language`, null = automatic). |
| 2. Frameworks step | `src/renderer/frameworks.js` | Under the framework list, before Continue: `Report language: English (UK), from client country GB · Change`. Change opens the picker in place; a pick saves the client default (`profile:save { language }`). |
| 3. Builder | `src/renderer/builder/screen.js`, `builder/editor.js` | Under the page header: `Report language: English (UK) · Change` (saves `meta` language on the draft). The Cover field stays, now with the same option labels; "Not chosen yet" is gone. |
| 4. Issue and export | `src/renderer/builder/issue.js` | A "Report language" card before Edition / Issue: `Language: Français (French) (machine-translated, not yet reviewed) · Change`. A change saves and re-renders the screen (the pre-flight runs again). An issued version shows its frozen language without Change. |

Option labels: own name first, then the English name, then `(machine-translated, not yet reviewed)` where
`status.json` says `reviewed:false` (from main's `catalogue()`: `view.languages` in the builder and Issue, and the
new `profile:get` `languages` on Profile/Frameworks). Each option carries `lang="<code>"`. English options are
`English (UK)` and `English (US)`.

Inline pattern (Frameworks, Builder, Issue): a real `<button type="button">` Change with `aria-expanded` /
`aria-controls`; opening focuses the labelled `<select>` (hint via `aria-describedby`); Esc closes and returns focus
to Change; a pick closes and returns focus to Change; a failed save keeps it open with "The language wasn’t changed.
<reason>" (role=alert). The row is `role="group" aria-label="Report language"`. CSS in `app.css` (`.app-lang*`)
uses tokens only, so dark mode works.

### Main side (additive)
- New `src/main/client-language.js`: `COUNTRY_LANGUAGE` (FR/MC → fr; DE/AT/CH/LI → de; ES + Spanish-speaking
  Americas → es; NL → nl; IT/SM → it; PT/BR → pt; JP → ja; Gulf/EG/JO → ar; US → en-US; BE, LU, CA and the rest →
  en-GB), `fromCountry`, `countryLanguages()` (only languages with a locale file), `clean`, `resolve()`.
- Resolution order (unchanged precedence from FIX-A A13, plus the per-client choice on top):
  **client's saved language → Brand default language → first country → MSP region (US) → English (UK)**.
  Note for John: an explicit Brand default still beats the inferred country (as before). If Brand has a language set,
  an FR client shows `English (UK), your default in Brand` until a per-client language is chosen.
- `src/main/ipc/profile.js`: the profile record keeps `language`; `profile:get { languages: true }` adds `language`, `reportLanguage`
  (resolve result), `languages` (catalogue), `countryLanguages`, `brandLanguage`, `brandRegion` (without the flag the
  shape is unchanged, so existing callers and `recommend.test.js` are untouched); `profile:save`
  takes `{ profile, language? }` (absent keeps it) or `{ language }` alone (answers untouched; works before a
  profile exists). Exports `clientLanguage(ctx, pin)`.
- `src/main/ipc/report.js` `report:create`: `language: p.language ?? PROFILE.clientLanguage(ctx, pin).language`.
  `languageOf()` kept (now country-aware via `client-language.js`).

## Behaviour change to flag
A new report for a client whose first country has a shipped locale (FR, DE, AT, CH, ES, NL, IT, PT, JP …) now starts
in that language (machine-translated, labelled so everywhere) unless Brand has a default language or the client has a
saved one. GB/IE/US/AU/ZA/NZ/CA clients are unchanged.

## i18n keys
None added. Everything this package adds is app UI, which stays English; no report string changed, so no keys in
`en.json` or the 8 other locale files.

## Tests
- New `test/lang-picker.test.js` (11 tests): main resolver and country map; renderer/main resolver parity;
  profile IPC get/save/refuse; report:create default order; Profile field (label, hint, automatic option, live
  re-label, saved value preselected, sends `language`); Frameworks row (position, Change/aria-expanded, focus, Esc,
  pick saves `{ language }`, focus back, failed save stays open); Builder row (saves meta op, focus back, Cover field
  agrees, no "Not chosen"); Issue row (before Issue, saves, pre-flight re-runs); token-only CSS; axe-core on each.
- `test/helpers/renderer.js`: the fake `profile:get` now adds the real catalogue / resolver fields; `profile:save`
  remembers `language`; `opts.profileSave` (an Error) makes save fail.
- Suite result: see "Suite result" at the end.

## Touched outside my package
- `src/renderer/index.html`: one `<script src="lang-picker.js">` line after `shell.js` (needed to load the shared
  component; the jsdom harness reads the script list from it).

## Requests / left for others
- `src/main/ipc/data.js` S2 "Profile set" is true when `profile.json` exists; a client with only a saved language
  (no answers yet) now has that file. Harmless (the profile screen still shows "Answer 6 questions"), but data.js
  could check `profile` inside the record if that matters.
- `builder/preview.js` (not mine): the review suggested the language in the print-preview header line too; the
  builder row above the panes covers it. Add it there if wanted.
- A legacy draft with no language (only reachable by clearing it before this change) shows `Not set: choose one
  (client default: …)` in the Cover field and the rows; pre-flight still blocks it (GR-12).

## Suite result (2 Dec 2026, full `node --test "test/**/*.test.js"`)
671 tests: 638 pass, 27 fail, 6 skipped/LGCR_QA-only. `test/lang-picker.test.js` 11/11 pass. None of the 27 failures
touches this package (other must-fix packages are mid-change in `src/main/report/**`; earlier runs even hit
`rowExtras is not defined` / a missing `model.evidenceType.await` key while they edited):
- golden (6): `golden: <scenario> x 13 packs …`: report model wording/layout changed by the report packages (expected).
- report model/render/i18n, not mine: a11y AC-24 ("Monitored by Liongard" th), fw-model-lint / fw-render S1, S2,
  S2b, S4, S5b/c, S8, S9 x2, S14, S15, S17, model D15 + AC-12, live L18(c), L19, i18n Japanese full stops, i18n-qa
  official EU text, pseudo-locale x2.
- `builder.test.js` "section editors": fails at its first assert on the At a glance wording (`Liongard evidences N of
  M` became `Liongard tests part of N of M …` in the report model, another package). Its cover-language step is
  unchanged by me; I left the wording regex for the package that owns that sentence.
Checked: the only failing file that calls report:create (i18n.test.js) has its create test passing.
