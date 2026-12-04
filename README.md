# Liongard Compliance Reports (desktop)

An Electron app that turns one client's Liongard evidence into an MSP-branded, versioned **technical pre-assessment** against the compliance frameworks that fit the client's region and vertical. Liongard's results are locked; the MSP's context sits beside them; the report is never a certification.

It reads the **Liongard REST API** directly (no MCP, no MCP credits) and ships with **no data**: the first run is "Connect to Liongard". To build from source, see [BUILDME.md](BUILDME.md).

## What it does

1. **Connect** with your instance (the part before `.app.liongard.com`) and a **read-only** access key. The key is tested, then encrypted with the OS keychain (Electron `safeStorage`). Only the main process ever sees it.
2. **Pick a client** (a Liongard environment) and answer a short **profile**: countries, vertical, size, card payments, insurance, certifications. "Not sure" is allowed everywhere.
3. **Frameworks:** the app recommends frameworks in tiers (Baseline, Likely required, Recommended, Possibly applies, Not applicable), each with its reason, and shows how many controls Liongard can evidence for this client's stack before anything is pulled. Choose one to four.
4. **Collect evidence:** one pull per client, with progress, cancel and a 15-minute deadline. A part that can't be read becomes **No evidence**, never a pass.
5. **Build the report:** sections on and off, executive narrative, per-control commentary, findings, recommendations, attestations, accepted risks, sign-off, with a live preview.
6. **Issue and export:** pre-flight checks, then an immutable, numbered, hashed version. PDF (A4 or Letter), a self-contained HTML file, and remediation or gap CSVs. Drafts export with a DRAFT watermark.
7. **History:** open issued versions read-only, **Run again** next quarter, and compare what changed.
8. **Drift report:** what changed since the last report, from the evidence alone, with coverage kept apart from fixes.
9. **Evidence annex:** for the assessor, every item each check evaluated (passing and failing), with the value read, an as-of date, Liongard IDs and a SHA-256 over the content.

New in 0.2.0: a Getting started guide on Home and a "What this screen does" panel on every screen; a "Your input completes this" panel in the builder for every control outside Liongard's view (who completes it, the evidence to supply, and a filter and progress count); the Profile step starts with nothing selected.

### Frameworks
Cyber Essentials v3.3 and CE+ mode, CIS Controls v8.1 IG1, NIST CSF 2.0, ISO 27001:2022 Annex A, PCI DSS 4.0.1, HIPAA Security Rule, NIS2 Article 21, DORA, Essential Eight ML1, POPIA, cyber insurance readiness, GDPR / UK GDPR Article 32, and (new in 0.2.0) CMMC Level 1 and SOC 2 readiness (Security). Each is a data-only pack in `src/main/packs/` with a version, effective date, review date and sources.

## Honesty rules (built into the code and tested)

These come from the product brief and the v0.1 build spec (guard-rails GR-1 to GR-12, kept as internal working papers). They are enforced in the data model, not only in the screens.

- **Not a certification.** Every report says so on the cover and in the Compliance basis (always the second section, can't be removed). It is a technical pre-assessment, never a certification, audit opinion, Report on Compliance, SOC report or attestation of compliance.
- **No evidence is never a pass.** An unread source, an inspector over 90 days old, or "0 of 0" reads **NO EVIDENCE**. A backup job that says "Success" but last ran in 2019 is not a pass.
- **Attestations are never a technical pass.** They print ATTESTED (never green), expire after 12 months at most, and never add to a pass count. An accepted risk keeps the FAIL and still counts as a fail.
- **MSP text never changes a result.** Commentary, findings and branding sit in labelled blocks beside the locked Liongard result. Words such as "compliant" or "certified" next to a failing control raise a warning that must be acknowledged before Issue.
- **No single compliance percentage.** Every number has its denominator ("Liongard evidences 9 of 37 requirements").
- **Names only when asked.** The client edition shows counts. Named people and devices appear only in the opt-in Technical appendix edition, with a warning.
- **Provenance stays.** "Technical evidence from Liongard, collected <from>–<to>" is in every footer and in the Compliance basis.
- **Fixed status words and colours:** PASS · IN PART · FAIL · RISK ACCEPTED · ATTESTED · AWAITING ATTESTATION · NOT ASSESSED · NO EVIDENCE (with AGING or STALE). The MSP's brand colour never touches a status.

## How client data is protected

- **Encrypted at rest.** Every draft, snapshot, issued version and export log is AES-256-GCM, with a data key wrapped by `safeStorage`. Each file is bound to its client and record, so a file moved to another client won't decrypt. Without OS secure storage the app can connect but won't save.
- **Retention.** A snapshot that is never issued is deleted 30 days after its pull. Issued versions are kept 24 months by default (configurable in Settings). "Delete this client's reports" and "Delete all reports" stop any pull first.
- **One render path.** The report HTML is built in main and printed from a hidden, sandboxed window with JavaScript off. The preview is the same HTML in a sandboxed iframe. Save locations always come from the system save dialog.
- **Electron hardening.** Only the app's own pages can call the main process; every permission is refused; page web requests are cancelled (main fetches with Node); installers set Electron fuses (no run-as-Node, no `NODE_OPTIONS` or `--inspect`, `app.asar` integrity checked, app loads only from `app.asar`).
- **No runtime dependencies.** Only Electron and electron-builder (build time), plus jsdom and axe-core for tests.

## Where things are

| Path | What |
|---|---|
| `src/main/` | Main process: `main.js` (wiring), `ipc/` (one module per channel group), `secure/` (key, encryption, logo intake), `report/` (roll-up, model, linter, renderer, PDF, CSV, issue), `packs/` (frameworks as data) |
| `src/main/engine/` | A frozen, byte-identical copy of the Ops Portal 0.7.0 evidence engine. Never edited by hand; `scripts/vendor-sync.js` checks it |
| `src/renderer/` | The app's screens (plain scripts, sandboxed, strict CSP) |
| `test/` | `node:test` suites, golden reports and release guards on synthetic data only. Kept in the private development copy, not published here: this repository and the installers carry no test data |
| `docs/build/` | Build notes per work package, shared contracts, the release checklist |

## Status

v0.1, built for internal and pilot use. Builds are **unsigned**: give them only to named internal or pilot users, with published SHA-256 hashes. See `docs/build/release-checklist.md`.
