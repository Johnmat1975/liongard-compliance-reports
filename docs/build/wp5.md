# WP5 — Packs, common controls, recommender (D5, D6, AC-05, AC-06)

## Built
- `scripts/build-packs.js` — generates the 11 legacy packs from `src/main/engine/frameworks/*.json` (read only) plus the engine's `FRAMEWORKS`/`POLICY` metadata. Deterministic (no clock); `--check` exits 1 if a committed pack differs from a fresh build. Applies the 30 Oct corrections F4–F7 in data and asserts F2/F3 still hold in the vendored files (they already do in 0.7.0). Precomputes each row's `group` with the engine's `groupOf` rule and copies the engine's STRICT table into `pack.strict`, so packs are self-contained for WP6.
- `src/main/packs/`
  - `_schema/pack.schema.json` — JSON Schema (`$defs` pack, control, controls, common, recommend, condition).
  - `ce/ cis-ig1/ csf/ dora/ e8/ hipaa/ ins/ iso/ nis2/ pci/ popia/` — `pack.json` + `controls.json` each (generated).
  - `common-controls.json` — 17 technical LCCs (one per live engine check; `LCC-EV-01` marked `frameworkRef:false`) and GV-01..GV-16.
  - `recommend.json` — regions (UK, EU with Ireland named, US, AU, ZA, Other), countries, profile questions, tiers, 17 framework entries (13 v0.1 options incl. `gdpr32`/`ce-plus`, plus 4 planned: SOC 2, DSPT, CMMC L1, GLBA), 25 rules, CIS fallback baseline, coverage text and the 15% threshold.
  - `CHANGELOG.md` — every difference from 0.7.0, why, and whether it changes a status.
- `src/main/report/loader.js` — hand-written JSON Schema validator (no dependency), plus reference checks (unknown/uncitable check keys, unknown LCCs, duplicate IDs, id ≠ folder, reviewBy ≤ effective, cross-walk refs, overlay base). Failing pack → `{ status:'unavailable', errors }`, never half-loaded; shared-file failure → every pack unavailable. Loaded data is deep-frozen. `dueForReview(pack, now)` takes the report clock.
- `src/main/report/recommend.js` — profile normaliser ("Not sure" everywhere; missing = unsure), three-valued condition interpreter (no eval), tiers with Because/Confirm, exactly one primary baseline (CSF "alongside" CIS in the US), CIS fallback baseline when no region is confirmed, availability ("Not available yet: <name>" / "Unavailable: <name>"), coverage preview.
- `src/main/ipc/profile.js` — `profile:get`, `profile:save`, `profile:recommend`, `profile:coverage`; store at `clients/<instance>/<envId>/profile.json`; mismatched record opens read-only; sets `ctx.packs()`.

## Acceptance
- **Ported frameworks.test.js** (`test/packs.test.js`): sizes (CE 37, CIS 56, ISO 93, E8 8, NIS2 10, POPIA 34, …), every check reference exists as a technical LCC, every row has a source, the 28 Oct and 30 Oct corrections hold. The compute-level parts of the OP test (roll-up, attestations) belong to WP6's rollup/parity tests.
- **Schema rejection keeps a pack "Unavailable"**: 11 mutation cases on a temp copy (bad rating, unknown check, evidence check cited, duplicate ID, missing reviewBy, extra field, wrong id, bad JSON, missing file, bad cross-walk, unknown LCC) → CE unavailable with reasons, other 10 load.
- **Every GV is used by at least one pack**: tested; POLICY refs carried over exactly (parity-safe).
- **AC-05** (`test/recommend.test.js`): {US, Healthcare} → HIPAA "Healthcare in the US." + CIS and CSF baselines; {IE, Finance} → DORA, NIS2 (Confirm), GDPR 32 (Not available yet until WP7), CIS; {UK, Retail, cards} → CE, PCI, GDPR 32 (+ CE+ recommended); cards "Not sure" → PCI under "Possibly applies: confirm". Every item has a reason; every v0.1 framework appears in exactly one tier across 9 profiles.
- **AC-06**: N counts only full/partial rows whose LCC source capability is in the client's capabilities; "Liongard can evidence N of M <unit> for this client's stack"; under 15% → the attestation-workbook warning. Without capabilities: the ceiling ("at most X of M").

## Tests
`test/packs.test.js` (16) and `test/recommend.test.js` (19). Full suite `npm test`: **71 pass, 0 fail**.

## Decisions and open points (for the specialist / PM)
- **F6 side effect:** after NIS2 21(2)(e) → os+patch, no NIS2 row cites malware, host or boundary firewall. Logged in CHANGELOG for the specialist to confirm.
- **GV-13..GV-16** added (application control, macros, app hardening, app patching) so every engine POLICY question has a GV; spec named GV-01..12 only.
- **GV-06..GV-12 cross-walks** onto existing attest rows are my (Inferred) mapping; the specialist should review. Kept separate (`origin:'crosswalk'`) so WP6 parity can ignore them.
- `effective` dates are Inferred (background knowledge); confirm in the row-by-row source check.
- Recommender: missing answers are "Not sure" (fail-closed), so a sparse profile puts many frameworks under "Possibly applies". NIS2 needs size medium/large (or "NIS2 entity: yes") to be "Likely required"; otherwise it is "Possibly applies" with its Confirm question.
- MSP add/remove with a reason (GR-9) is per report (WP8 edits), not in the recommender.
- F8/F9 not applied (outside D6's F2–F7).

## Left for later WPs
- WP7: `packs/gdpr32/`, `packs/ce-plus/` (CE+ as `mode: { of: 'ce' }` with `assessorTest` rows) and its recommender goldens; recommend.json already references both.
- WP6: read `pack.strict`, `pack.corrections[affectsStatus]` (parity allow-list) and `governance[origin='policy']`.
- WP11: S3/S4 read `loaded.recommend.questions/countries` via `profile:recommend` output; capabilities come from the stack (not wired here).

## Touched outside my WP
- `src/main/ipc/validate.js`: added 5 official source hosts the packs cite to `EXTERNAL_HOSTS` (doi.org, www.ecfr.gov, www.gov.za, blueprint.asd.gov.au, pcisecuritystandards.org), as its comment invites. Two secondary hosts (digital-operational-resilience-act.com, golegal.co.za) were deliberately not allow-listed.
- `test/ipc.test.js` (WP2): its "unbuilt channels reject Not built yet" list used `profile:recommend`, which WP5 now implements; swapped it for `report:diff`.
- `docs/build/contracts.md`: WP5 section appended.
