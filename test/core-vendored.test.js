// WP1 vendoring guard (D1): src/main/engine/ is a copy of Ops Portal 0.7.1 (commit d136f6f), byte-identical except the recorded local patches.
// These tests fail on any one-byte change to a vendored file that is not matched by a manifest change,
// and check that scripts/vendor-sync.js diffs and re-vendors correctly. Mutation tests work on temp copies only.
// Live fixes (D1 amendment, 1 Dec 2026): a file may be patched here ahead of the Ops Portal. Its manifest entry keeps
// "upstreamSha256", "sha256" is the patched file's hash (what verify() checks), "localPatches" names the items, and
// engine/PATCHES.md has a section for it naming each item. vendor-sync never overwrites a patched file without
// --drop-local-patches, and --dry-run lists it.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const V = require('../scripts/vendor-sync');

const ENGINE = V.DEFAULT_ENGINE;
const manifest = V.readManifest(ENGINE);

// A throwaway copy of engine/ (and, if asked, a fake Ops Portal src/main beside it) under the OS temp dir.
// By default the copy is "as if unpatched": its manifest drops the local-patch fields (the fake Ops Portal is a copy of
// the engine files, so it holds the patched bytes). With { keepPatches: true } the copy keeps them.
function tempCopy(t, { keepPatches = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lgcr-vendor-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const engine = path.join(root, 'engine'), source = path.join(root, 'ops', 'src', 'main');
  fs.cpSync(ENGINE, engine, { recursive: true });
  if (!keepPatches) {
    const m = V.readManifest(engine);
    for (const e of Object.values(m.files)) { delete e.upstreamSha256; delete e.localPatches; }
    fs.writeFileSync(path.join(engine, V.MANIFEST), JSON.stringify(m, null, 2) + '\n');
  }
  fs.mkdirSync(source, { recursive: true });
  for (const rel of Object.keys(manifest.files)) {
    fs.mkdirSync(path.dirname(path.join(source, rel)), { recursive: true });
    fs.copyFileSync(path.join(ENGINE, rel), path.join(source, rel));
  }
  fs.writeFileSync(path.join(root, 'ops', 'package.json'), JSON.stringify({ version: '9.9.9' }));
  return { root, engine, source };
}

// Flips one bit of one byte in the middle of a file.
function flipByte(file) {
  const b = fs.readFileSync(file);
  const i = Math.floor(b.length / 2);
  b[i] ^= 0x01;
  fs.writeFileSync(file, b);
}

test('manifest records the source, Ops Portal 0.7.1 and commit d136f6f', () => {
  assert.ok(manifest, 'src/main/engine/VENDORED.json exists');
  assert.equal(manifest.opsPortalVersion, '0.7.1');
  assert.equal(manifest.commit, 'd136f6f');
  assert.equal(manifest.algorithm, 'sha256');
  assert.match(manifest.source, /MSP_Ops_Portal_App\/src\/main$/);
});

test('manifest lists exactly the files in engine/, each with its source path and a sha256', () => {
  assert.deepEqual(Object.keys(manifest.files).sort(), V.listFiles(ENGINE));
  assert.equal(Object.keys(manifest.files).length, 29, 'the 29 files the spec says were vendored');
  for (const [rel, e] of Object.entries(manifest.files)) {
    assert.equal(e.source, `src/main/${rel}`);
    assert.match(e.sha256, /^[0-9a-f]{64}$/);
  }
});

test('every vendored file matches its manifest hash ("sha256": unedited, or the recorded local patch)', () => {
  assert.deepEqual(V.verify(ENGINE), []);
});

test('local patches: every patched file keeps its upstream hash and has a PATCHES.md section naming each item', () => {
  const patched = V.patchedFiles(ENGINE);
  assert.ok(patched.length >= 1, 'the live fixes patch the engine');
  const log = V.readPatches(ENGINE);
  for (const { file, ids } of patched) {
    const e = manifest.files[file];
    assert.match(e.upstreamSha256, /^[0-9a-f]{64}$/, file);
    assert.notEqual(e.upstreamSha256, e.sha256, `${file}: a patch changes the hash`);
    assert.equal(V.hashFile(path.join(ENGINE, file)), e.sha256, `${file}: checked against "sha256"`);
    assert.ok(log.has(file), `${file}: has a "## ${file}" section in ${V.PATCHES}`);
    for (const id of ids) {
      assert.match(id, /^L\d+$/, `${file}: item IDs look like L1`);
      assert.match(log.get(file), new RegExp(`\\*\\*${id}\\*\\*`), `${file}: ${V.PATCHES} describes ${id}`);
      assert.ok(fs.readFileSync(path.join(ENGINE, file), 'utf8').includes(`${id} (`) || fs.readFileSync(path.join(ENGINE, file), 'utf8').includes(`${id}:`), `${file}: the code is commented with ${id}`);
    }
  }
  // Unpatched files carry no patch fields.
  for (const [rel, e] of Object.entries(manifest.files)) if (!e.localPatches) assert.equal(e.upstreamSha256, undefined, rel);
});

test('local patches: verify() reports a patched file with no PATCHES.md section, or one that skips an item', t => {
  const { engine } = tempCopy(t, { keepPatches: true });
  const [first] = V.patchedFiles(engine);
  const text = fs.readFileSync(path.join(engine, V.PATCHES), 'utf8');
  fs.writeFileSync(path.join(engine, V.PATCHES), text.replace(`## ${first.file}`, '## somewhere-else.js'));
  assert.deepEqual(V.verify(engine), [`${first.file}: locally patched but has no section in ${V.PATCHES}`]);
  const m = V.readManifest(engine);
  fs.writeFileSync(path.join(engine, V.PATCHES), text);
  m.files[first.file].localPatches.push('L99');
  fs.writeFileSync(path.join(engine, V.MANIFEST), JSON.stringify(m, null, 2));
  assert.deepEqual(V.verify(engine), [`${first.file}: ${V.PATCHES} does not describe L99`]);
});

test('local patches: sync refuses to overwrite a patched file unless told to drop it; --dry-run lists it', t => {
  const { engine, source } = tempCopy(t, { keepPatches: true });
  const patched = V.patchedFiles(engine).map(p => p.file);
  // The fake Ops Portal holds the patched bytes; make one look like the untouched upstream for the dry run.
  const d = V.diff(engine, source);
  for (const f of patched) assert.ok(d.some(x => x.file === f && ['local-patch', 'upstream-changed'].includes(x.kind)), f);
  assert.equal(d.filter(x => !['local-patch', 'upstream-changed'].includes(x.kind)).length, 0, 'nothing else differs');
  const m = V.readManifest(engine);
  m.files[patched[0]].upstreamSha256 = V.hashFile(path.join(source, patched[0]));   // upstream unchanged since the patch
  fs.writeFileSync(path.join(engine, V.MANIFEST), JSON.stringify(m, null, 2));
  assert.equal(V.diff(engine, source).find(x => x.file === patched[0]).kind, 'local-patch');
  fs.appendFileSync(path.join(source, patched[0]), '\n// upstream moved on\n');
  assert.equal(V.diff(engine, source).find(x => x.file === patched[0]).kind, 'upstream-changed');
  // Sync: refused, nothing copied.
  const before = fs.readFileSync(path.join(engine, patched[0]));
  fs.appendFileSync(path.join(source, 'stack.js'), '\n// upstream fix\n');
  assert.throws(() => V.sync(engine, source, { commit: 'abc1234' }), new RegExp(`Locally patched, nothing copied: .*${patched[0].replace(/[./]/g, '\\$&')}.*--drop-local-patches`));
  assert.ok(fs.readFileSync(path.join(engine, patched[0])).equals(before), 'the patched file is untouched');
  assert.ok(!fs.readFileSync(path.join(engine, 'stack.js'), 'utf8').endsWith('// upstream fix\n'), 'no half-sync');
  assert.equal(V.main(['--engine', engine, '--source', source, '--commit', 'abc1234']), 1, 'the CLI refuses too');
  // With the flag: re-copied from the Ops Portal, patch fields gone.
  const m2 = V.sync(engine, source, { commit: 'abc1234', dropLocalPatches: true });
  for (const f of patched) assert.equal(m2.files[f].localPatches, undefined, f);
  assert.deepEqual(V.verify(engine), []);
});

test('a one-byte change to any vendored file is caught', t => {
  const { engine } = tempCopy(t);
  for (const rel of Object.keys(manifest.files)) {
    const f = path.join(engine, rel), orig = fs.readFileSync(f);
    flipByte(f);
    const problems = V.verify(engine);
    assert.equal(problems.length, 1, `${rel}: exactly one problem`);
    assert.match(problems[0], new RegExp(`^${rel.replace(/[.]/g, '\\.')}: sha256`));
    fs.writeFileSync(f, orig);
  }
  assert.deepEqual(V.verify(engine), []);
});

test('an added or removed file in engine/ is caught', t => {
  const { engine } = tempCopy(t);
  fs.writeFileSync(path.join(engine, 'panels', 'extra.js'), '// not vendored\n');
  assert.deepEqual(V.verify(engine), [`panels/extra.js: in engine/ but not in ${V.MANIFEST}`]);
  fs.rmSync(path.join(engine, 'panels', 'extra.js'));
  fs.rmSync(path.join(engine, 'catalog.js'));
  assert.deepEqual(V.verify(engine), [`catalog.js: listed in ${V.MANIFEST} but missing from engine/`]);
});

test('vendor-sync --dry-run reports 0 differences against an identical source, and names a changed file', t => {
  const { engine, source } = tempCopy(t);
  assert.deepEqual(V.diff(engine, source), []);
  flipByte(path.join(source, 'panels', 'compliance.js'));
  const d = V.diff(engine, source);
  assert.equal(d.length, 1);
  assert.equal(d[0].file, 'panels/compliance.js');
  assert.equal(d[0].kind, 'differs');
  fs.rmSync(path.join(source, 'api.js'));
  assert.ok(V.diff(engine, source).some(x => x.file === 'api.js' && x.kind === 'missing-in-source'));
  assert.equal(fs.readFileSync(path.join(engine, 'panels', 'compliance.js')).equals(fs.readFileSync(path.join(ENGINE, 'panels', 'compliance.js'))), true, 'dry run changed nothing');
});

test('vendor-sync without --dry-run re-copies the files and rewrites the manifest', t => {
  const { engine, source } = tempCopy(t);
  fs.appendFileSync(path.join(source, 'stack.js'), '\n// upstream fix\n');
  const m = V.sync(engine, source, { commit: 'abc1234' });
  assert.equal(m.opsPortalVersion, '9.9.9', 'version read from the source app package.json');
  assert.equal(m.commit, 'abc1234');
  assert.ok(fs.readFileSync(path.join(engine, 'stack.js'), 'utf8').endsWith('// upstream fix\n'));
  assert.deepEqual(V.verify(engine), [], 'new manifest matches the re-copied files');
  assert.deepEqual(V.diff(engine, source), []);
  assert.notEqual(m.files['stack.js'].sha256, manifest.files['stack.js'].sha256);
});

test('vendor-sync refuses to half-sync when a source file is missing', t => {
  const { engine, source } = tempCopy(t);
  fs.rmSync(path.join(source, 'catalog.js'));
  fs.appendFileSync(path.join(source, 'stack.js'), '// x\n');
  assert.throws(() => V.sync(engine, source, { commit: 'abc1234' }), /catalog\.js/);
  assert.deepEqual(V.verify(engine), [], 'engine/ untouched');
});

// The real Ops Portal is read only; skip when it is not on this machine (CI, another developer).
test('dry run against the real Ops Portal reports 0 differences besides the recorded local patches', { skip: !fs.existsSync(V.DEFAULT_SOURCE) && 'Ops Portal not present' }, () => {
  const d = V.diff(ENGINE, V.DEFAULT_SOURCE);
  assert.deepEqual(d.filter(x => x.kind !== 'local-patch'), [], 'upstream has not moved under a patch, and nothing else differs');
  assert.deepEqual(d.map(x => x.file).sort(), V.patchedFiles(ENGINE).map(p => p.file).sort());
});
