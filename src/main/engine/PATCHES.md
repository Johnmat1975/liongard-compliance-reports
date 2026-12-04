# Local patches to the vendored engine

The engine in this folder is a copy of the Ops Portal's compliance engine (decision D1), re-vendored from Ops Portal
0.7.1, commit d136f6f, on 2 Dec 2026, and again after the 0.9.0 rules work (4 Dec 2026; VENDORED.json has the commit). The first set of local patches (L1, L2, L5, L6, L7 in panels/compliance.js,
coverage.js, identity.js and network.js) shipped in Ops Portal 0.7.1, so those files are byte-identical to upstream again.

Files may still be patched here ahead of the Ops Portal, as long as every patch is recorded:

- `VENDORED.json` keeps each patched file's upstream hash as `upstreamSha256`, its patched hash as `sha256`, and the
  item IDs as `localPatches`.
- `scripts/vendor-sync.js` refuses to overwrite a patched file unless given `--drop-local-patches`, and `--dry-run`
  lists patched files as `local-patch` (or `upstream-changed` when the Ops Portal file has moved on).
- `test/core-vendored.test.js` checks every hash against `sha256` and that every patched file has a section here that
  names each of its IDs.

Each patch is commented in the code with its ID. To port: apply the same change to the Ops Portal file named below
(`~/Documents/Claude/MSP_Ops_Portal_App/src/main/<file>`), then re-vendor with
`node scripts/vendor-sync.js --drop-local-patches` once the Ops Portal carries it. Item IDs refer to
`docs/reviews/2026-12-01-live/product-manager.md`.

# Still to port

Nothing. L16 (api.js pacing counters, parallel licence reads) shipped in Ops Portal 0.8.0, and the shared scoring rules
(R1-R6, D4a, D4b, M5) moved into the engine as `compliance-rules.js` for 0.9.0. The engine was re-vendored with
`--drop-local-patches` on 4 Dec 2026, so every file is byte-identical to the Ops Portal.

The rules are switched off when a snapshot is scored (`evidence.js` passes `gates: false`): a snapshot freezes the
engine's own results, and `report/rollup.js` applies the same rules once, at roll-up, in the report's language.
