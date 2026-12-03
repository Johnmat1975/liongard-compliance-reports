# Evidence annex (3 Dec 2026)

Owner request: "build the evidence annex next". The design comes from the cybersecurity specialist's review of 2 Dec 2026, section 1.4 (`docs/reviews/2026-12-02-report-review/cybersecurity-specialist.md`). The review asked for every evaluated item, pass and fail, with:

- the value read;
- a per-item timestamp;
- system and launchpoint IDs;
- the check ID and method version;
- the attestation register;
- an annex hash.

## What it is
For each framework in a report, the annex lists the controls Liongard tests and the checks behind them. Under each check it lists **every item the check evaluated**: devices, accounts, domains, firewalls and inspectors, passing and failing. Each item shows:

- the value Liongard read, printed in the report language for coded values and verbatim otherwise;
- the result: PASS, FAIL or NO EVIDENCE (in scope but nothing read, never a pass);
- an "as of" date: the newest last-good date of the systems that reported it;
- its Liongard device, identity, system and launchpoint IDs.

It also has:

- a control index (how each control was tested and what it does not cover);
- the framework's attestation register (who, role, document, date, expiry);
- the controls outside Liongard's view;
- an integrity block.

The annex SHA-256 is computed over the content, not the wording. It prints on the cover, in every page footer and in the CSV, and is the same in every language and format.

## Files
- `src/main/report/annex.js`:
  - `capture(raw, …)` runs the vendored panel rules (`engine/panels/*.compute`) over the same pull the engine scored, with the same inputs `evidence.score` gives them. It keeps each scored check's whole population, capped at 10,000 rows per check with a `cut` count.
  - `agree` records whether the list adds up to the engine's own `pop` (inScope, evaluated, passing). When it doesn't, the annex says so and the engine's count stands.
  - `viewOf(model, snapshot, packId)`, `hashOf(view)`, `totalsOf(view)`, and `check()` for the snapshot schema.
  - The backup rules (the BACKUP regex and the 90-day job window) are repeated from `engine/panels/compliance.js`, which doesn't export them. The tests catch any drift between the two.
- `src/main/report/snapshot.js`: `build()` adds `snapshot.annex`. This is additive and optional: snapshot schema 1 is unchanged, older pulls have no annex, and a capture failure never stops a pull. Values go through the run's `scrub`, and `check()` validates the annex when present.
- `src/main/report/render-annex.js`: `renderAnnex(doc)` uses the same CSS, fonts, CSP and escaping as the report. Also `annexFooter(doc)` and `annexCsv(docs)`, which writes one row per item per check, with formula cells guarded. The PDF and HTML print the first 1,500 items per check; the CSV has every row.
- `src/main/ipc/annex.js`:
  - `annex:status { reportId, version? }` returns `{ available, reason, message, frameworks, rows, disagree, names }`.
  - `annex:export { reportId, version?, format, pageSize?, confirmNames }` writes one PDF or HTML file per framework (a folder when there are several) and one CSV. Every export is logged with `edition: 'annex'` and its `annexSha256`.
  - A draft uses its current model. An issued version uses its frozen model. Both use the snapshot that model names.
  - Reasons the annex can't be built: `noEvidence`, `beforeAnnex` (the pull predates the annex: collect fresh evidence and refresh, or correct an issued version) and `snapshotGone`.
- `src/main/ipc/handle.js` and `preload.js` (`lgcr.annex.status/export`), `docs/build/contracts.md`.
- `src/main/ipc/export.js` now exports `saveMany`, the per-framework folder writer.
- `src/main/report/render-html.js` now exports `officialRow` (the official control-name translations).
- `src/renderer/builder/issue.js`: a new "Evidence annex (for the assessor)" card under the exports. It shows the row count, or the reason with a "Collect fresh evidence" button, and has Annex PDF, HTML and CSV buttons. Each asks first, because the file names people and devices.
- i18n: 159 `annex.*` keys in `en.json`, machine-drafted in fr, de, es, nl, it, pt, ja and ar (to be reviewed by native speakers with the rest). "Launchpoint" is untranslated in the European languages; ja uses ローンチポイント and ar uses نقطة الإطلاق.

## Tests
- `test/annex.test.js`:
  - in every synthetic scenario, each scored check's list adds up to the engine's count;
  - every engine exception is listed as FAIL or NO EVIDENCE, never PASS, and every FAIL is an engine exception;
  - all nine languages render with no unfilled tokens, and the hash is the same in every language;
  - the status and export handlers work, with the names gate, per-framework files, every row in the CSV, the export log, and old pulls refused with their reason.
- `test/annex.smoke.test.js` and `test/helpers/annex-smoke-main.js` (`LGCR_QA=1`): real PDFs in en (A4 and Letter), fr, ja and ar. Each is checked for embedded fonts, no missing characters, no near-empty pages, item names present, and the hash in the text.
- The builder and wp13 test harnesses answer `lgcr.annex.*` with the real handlers.
- Live harness:
  - `.qa/live/flow.js` exports the annex status, PDFs and CSV on every run.
  - `test/helpers/live-scan.js` scans annex files with their own rules: page numbers, the hash on page 1 and in every footer, no near-empty pages, no bad tokens, no formula cells. It also checks that the status is available and every list adds up.

## Limits
- "Value read" is the value as the vendored engine normalises it (for example "Antivirus off", "3 updates waiting", the DMARC record text), not the raw dataprint field.
- Per-item "as of" is the reporting system's last good data date, not a per-field read time.
- Pulls made before today have no item lists. The annex asks for fresh evidence.
- The annex is built on demand from frozen inputs, not frozen at issue. For an issued version its hash is stable because the model and snapshot are frozen.
