# FIX-B: v0.1 review Group B (`src/renderer/**`)

Source: `docs/reviews/2026-11-30-v0.1/product-manager.md`, Group B (B1-B7). Only `src/renderer/**` was edited; no
`src/main/**` or `test/**` change. Group A had not landed A7/A12/A15/A16 when this ran, so every B item reads the
field names fixed in the review and falls back to today's shapes when they are absent.

## What changed (files)
| Item | Files | What it does now |
|---|---|---|
| B1 defaults validate (GR-9 as decided) | `frameworks.js` | Pre-ticks Baseline then Likely required, top 4 (`preTicked`). Only un-ticking one of those asks for a reason. A Recommended pack left unticked, or a pack beyond the 4 pre-ticks, shows an **optional** reason field whose hint prints the automatic line. Packs beyond 4 are named in an info banner ("N more frameworks also fit … no reason is needed"), never dropped silently. On Continue, `wiz.reasons` gets a reason for every left-out recommended pack: the typed one or `Not included: recommended because the client profile shows: …` (≤200 chars). Textarea `maxlength` fixed 300 → 200 (main's limit; 201-300 chars used to fail at Build). |
| B2 S5 banner and rows | `collect.js`, `status.js`, `app.css` | Banner order: `allNotCovered` → warn "Liongard has no inspectors for this client. Every technical control will print NO EVIDENCE; the report will be an attestation workbook." · partial → the gaps banner · `anyCurrent` → green "Evidence collected" · otherwise warn "none of the evidence is current". `anyCurrent`/`allNotCovered` are computed from `capabilities` if main doesn't send them. Rows with `state: 'error'` show the new `COVERAGE.error` chip "Couldn’t read (403)" (code parsed from `error`) and the reason. Count line: "N of M checks used by these frameworks have evidence" when `checks.scope === 'frameworks'`, pluralised ("1 of 1 check … has"); without `scope` it keeps the old wording so it never claims a framework scope it doesn't have. |
| B3 focus rings | `liongard-theme.css`, `app.css` | `.app-bar :focus-visible{outline:var(--focus-w) solid #fff;outline-offset:2px}` replaces the colour-only rule; explicit `:focus-visible` rules for `.app-brand`, `.app-pill`, `.app-bar-btn`, `.app-theme-b` (blue, white inside the bar); `.app-errors:focus-visible{outline:3px solid var(--focus)…}`. Checked: every `all:unset` selector in the renderer CSS now has a `:focus-visible` rule with a solid outline. |
| B4 masked access key | `connect.js`, `app.css` | Access key is `type="password"`. Both key and secret have a Show/Hide button (`aria-pressed`, `aria-controls`, name "Show access key" / "Hide access secret"); both re-mask on every Connect attempt. |
| B5 S4 coverage words | `frameworks.js` | `coverage.basis === 'pull'` → "Liongard evidences N of M <unit> in the last pull." (the report's verb); `ceiling` → "Liongard can evidence at most N of M <unit>, depending on this client's stack."; no `basis` → the recommender's text (today's behaviour). |
| B6 "What changed" on a first report | `builder/outline.js` | `B.sectionAvailable(S, s)`: false when A15 marks `available: false` (draft or model section) or, for `changes`, while `draft.prior` is null. The switch is disabled and unticked, described by "Appears from version 2 (after Run again)", and the row shows "Not yet". |
| B7 pre-flight Fix routes | `builder/issue.js`, `brand.js` | The existing routes did **not** cover the new items correctly (`brand` always landed on the logo alt text; `meta` was labelled "Choose the report language" and focused the language field). Now `brand` + `mspName` → Brand with focus on the MSP name (`brand { focus: 'mspName' }`, new in `brand.js`); `meta` + `preparedBy` → builder Sign-off with focus on "Prepared by" (`fld:soPrepName`). Other routes unchanged. |

## Verification
- Full suite `node --test "test/**/*.test.js"`: **325 tests, 324 pass, 0 fail, 1 skipped** (the pre-existing skip).
- `npm run qa:e2e` (Electron, LGCR_SYNTH): ok; the flow's S4 "type a reason" workaround no longer triggers (defaults are CE, PCI, GDPR 32 and Continue goes straight on).
- Ad hoc jsdom checks (scratch scripts, not in the suite since `test/**` is Group A's):
  - B1: for all 9 `recommend.test.js` profiles plus two more (insurance + CE+; an Irish finance client with 5 pre-tick candidates), Continue with no clicks reaches Collect, and `edits.newDraft` accepts the wizard's `recommended`/`reasons`. Un-ticking pre-ticked PCI still asks "Say why PCI DSS v4.0.1 is left out."; an unticked Recommended pack doesn't.
  - B2: empty env (allNotCovered) shows the attestation-workbook warning and "0 of 14 checks used by these frameworks have evidence. 14 checks will print as NO EVIDENCE."; a 403 row shows "Couldn’t read (403)" with the reason; nothing current (no A7 flags) shows no green banner.
  - B4, B5, B6, B7 (both routes land focus on `soPrepName` / `brName`): pass.

## For Group A / QA (tests I could not add: `test/**` is out of scope)
- B7 asks for a jsdom case: stub `report:preflight` with `{ code: 'mspName', fix: { kind: 'brand' } }` and `{ code: 'preparedBy', fix: { kind: 'meta' } }`, click "Add your MSP name" (focus `brName`, via `boot13`) and "Add who prepared it" (focus `soPrepName`).
- When A7 lands, `test/renderer-screens.test.js:302` (`/\d+ of \d+ checks have evidence/`) must change to the scoped wording "checks used by these frameworks have evidence".
- When A16 lands, `renderer-screens.test.js` "S4 states" (`/Liongard can evidence \d+ of \d+ .* for this client's stack/`) must change to "Liongard evidences N of M … in the last pull".
- The S4 test still passes, but its "Say why" step now comes only from the un-ticked Baseline; `s4-defaults-valid` (A17) should go green with this change.
- B3 visual: `:focus-visible` can't be triggered from `LGCR_EVAL` (programmatic focus isn't focus-visible), so the rings were checked from the CSS rules, not a screenshot. A17's CSS test covers this class.

## Left / deferred
- Nothing in B1-B7 is left. The fallbacks above can be removed once A7/A15/A16 are merged and their tests are green.
- Main's GR-9 message ("Say why <id> is left out…") is unchanged and would only appear if a caller other than S4 omits a reason.

## Touched outside my WP
None. (`brand.js` and `status.js` are renderer files; the additions are one focus param and one `COVERAGE` entry.)
