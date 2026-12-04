# Pack baseline: the Ops Portal 0.7.1 engine

`scripts/build-packs.js` builds the 11 legacy framework packs from these catalogues plus the corrections logged in each
`pack.json` and in `src/main/packs/CHANGELOG.md`. It is a frozen copy of `src/main/engine/` as vendored from Ops Portal
0.7.1 (commit d136f6f), kept so the packs stay reproducible byte for byte.

Ops Portal 0.8.0 and 0.9.0 took the corrections upstream: the live engine in `src/main/engine/` now carries the same
rows as the packs (checked by `test/packs.test.js`), so building from it would apply each correction twice. Never edit
these files, and never ship them: they are a build input only.
