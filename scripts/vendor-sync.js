// Vendor sync: keeps src/main/engine/ a byte-identical copy of the Ops Portal's compliance engine (decision D1).
// Nobody edits engine/ by hand. A fix goes to the Ops Portal first, then this script re-copies it here.
//
// Usage: node scripts/vendor-sync.js --dry-run       diff every vendored file against the Ops Portal; change nothing
//        node scripts/vendor-sync.js                 re-copy every vendored file and rewrite engine/VENDORED.json
//        options: --source <dir>   Ops Portal src/main (default ~/Documents/Claude/MSP_Ops_Portal_App/src/main)
//                 --engine <dir>   vendored folder (default src/main/engine; tests point this at a temp copy)
//                 --commit <sha>   commit to record when the source is not a git checkout
// Dry run exits 0 with "0 differences", or 1 and lists each difference. The file list is the manifest's (plus any
// unlisted file found in engine/): new Ops Portal files are never pulled in by accident, only what we already vendor.
// The script reads the Ops Portal (and runs `git rev-parse` there) and never writes to it.
//
// Local patches (amendment to D1, live fixes 1 Dec 2026): a file patched here ahead of the Ops Portal keeps the
// upstream hash as "upstreamSha256", its patched hash as "sha256" and the item IDs as "localPatches"; each patched file
// has a section in engine/PATCHES.md (what changed, why, where to port it). verify() checks the patched hash and that
// section. --dry-run lists patched files as "local-patch" (exit 0 if nothing else differs) or "upstream-changed" when
// the Ops Portal file moved on. A sync refuses to overwrite a patched file unless given --drop-local-patches.
//   node scripts/vendor-sync.js --mark-patched <file> <ID>[,<ID>…]   records a patch in the manifest (dev only)
'use strict';
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const MANIFEST = 'VENDORED.json';
const PATCHES = 'PATCHES.md';   // the local patch log (not vendored)
const DEFAULT_ENGINE = path.join(__dirname, '..', 'src', 'main', 'engine');
const DEFAULT_SOURCE = path.join(os.homedir(), 'Documents', 'Claude', 'MSP_Ops_Portal_App', 'src', 'main');

const sha256 = buf => crypto.createHash('sha256').update(buf).digest('hex');
const hashFile = f => sha256(fs.readFileSync(f));
const toPosix = p => p.split(path.sep).join('/');   // manifest keys are '/'-separated on every OS

// Every file under `dir` (recursive), as sorted posix paths relative to it. VENDORED.json itself is not vendored.
function listFiles(dir, rel = '') {
  const out = [];
  for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    const r = rel ? path.join(rel, e.name) : e.name;
    if (e.isDirectory()) out.push(...listFiles(dir, r));
    else if (e.isFile() && r !== MANIFEST && r !== PATCHES && e.name !== '.DS_Store') out.push(toPosix(r));
  }
  return out.sort();
}

function readManifest(engineDir) {
  const f = path.join(engineDir, MANIFEST);
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null;
}

// Checks engine/ against its own manifest, with no Ops Portal needed (this is what the test runs).
// Returns a list of problems: a changed byte, a file added to engine/ without the manifest, or one missing from it.
function verify(engineDir = DEFAULT_ENGINE) {
  const m = readManifest(engineDir);
  if (!m) return [`${MANIFEST} is missing`];
  const problems = [];
  const onDisk = new Set(listFiles(engineDir));
  for (const [rel, entry] of Object.entries(m.files)) {
    if (!onDisk.has(rel)) { problems.push(`${rel}: listed in ${MANIFEST} but missing from engine/`); continue; }
    const got = hashFile(path.join(engineDir, rel));
    if (got !== entry.sha256) problems.push(`${rel}: sha256 ${got.slice(0, 12)}… does not match manifest ${entry.sha256.slice(0, 12)}…`);
    onDisk.delete(rel);
  }
  for (const rel of onDisk) problems.push(`${rel}: in engine/ but not in ${MANIFEST}`);
  // Local patches: each patched file names its items, keeps the upstream hash, and has its PATCHES.md section.
  const log = readPatches(engineDir);
  for (const [rel, entry] of Object.entries(m.files)) {
    if (!entry.localPatches) continue;
    if (!Array.isArray(entry.localPatches) || !entry.localPatches.length) problems.push(`${rel}: localPatches must list the item IDs`);
    if (!/^[0-9a-f]{64}$/.test(entry.upstreamSha256 || '')) problems.push(`${rel}: a locally patched file needs its upstreamSha256`);
    const sec = log.get(rel);
    if (!sec) { problems.push(`${rel}: locally patched but has no section in ${PATCHES}`); continue; }
    for (const id of entry.localPatches || []) if (!new RegExp(`\\b${id}\\b`).test(sec)) problems.push(`${rel}: ${PATCHES} does not describe ${id}`);
  }
  return problems;
}

// engine/PATCHES.md → Map(file → its section text). A section starts with a line "## <file>".
function readPatches(engineDir = DEFAULT_ENGINE) {
  const f = path.join(engineDir, PATCHES);
  const out = new Map();
  if (!fs.existsSync(f)) return out;
  let cur = null;
  for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
    const h = /^## +`?([^`\s]+)`?\s*$/.exec(line);
    if (h) { cur = h[1]; out.set(cur, ''); continue; }
    if (/^# /.test(line)) { cur = null; continue; }
    if (cur) out.set(cur, out.get(cur) + line + '\n');
  }
  return out;
}

// The manifest's locally patched files: [{ file, ids }].
function patchedFiles(engineDir = DEFAULT_ENGINE) {
  const m = readManifest(engineDir);
  return Object.entries((m && m.files) || {}).filter(([, e]) => Array.isArray(e.localPatches) && e.localPatches.length).map(([file, e]) => ({ file, ids: [...e.localPatches] }));
}

// Records a local patch of `rel` in the manifest: upstreamSha256 kept (the hash before the first patch), sha256 = the
// file now, localPatches = the IDs (merged). Dev only; the PATCHES.md section is written by hand.
function markPatched(engineDir, rel, ids) {
  const m = readManifest(engineDir);
  if (!m || !m.files[rel]) throw new Error(`${rel} is not a vendored file`);
  const e = m.files[rel];
  e.upstreamSha256 = e.upstreamSha256 || e.sha256;
  e.sha256 = hashFile(path.join(engineDir, rel));
  e.localPatches = [...new Set([...(e.localPatches || []), ...ids])];
  writeManifest(engineDir, m);
  return e;
}

// Byte-compares each vendored file with its Ops Portal original. Returns [{ file, kind, detail }].
function diff(engineDir = DEFAULT_ENGINE, sourceDir = DEFAULT_SOURCE) {
  const m = readManifest(engineDir);
  const files = [...new Set([...Object.keys((m && m.files) || {}), ...listFiles(engineDir)])].sort();
  const out = [];
  for (const rel of files) {
    const src = path.join(sourceDir, rel), dst = path.join(engineDir, rel);
    if (!fs.existsSync(src)) { out.push({ file: rel, kind: 'missing-in-source', detail: `not found in ${sourceDir}` }); continue; }
    if (!fs.existsSync(dst)) { out.push({ file: rel, kind: 'missing-in-engine', detail: 'listed in manifest, not in engine/' }); continue; }
    const e = m && m.files[rel];
    if (e && Array.isArray(e.localPatches) && e.localPatches.length) {   // patched here: compare the source with the upstream it was patched from
      const moved = hashFile(src) !== e.upstreamSha256;
      out.push({ file: rel, kind: moved ? 'upstream-changed' : 'local-patch', detail: moved ? `the Ops Portal file changed since it was patched here (${e.localPatches.join(', ')}); port the patch, then re-sync` : `patched here (${e.localPatches.join(', ')}), see ${PATCHES}; upstream unchanged` });
      continue;
    }
    const a = fs.readFileSync(dst), b = fs.readFileSync(src);
    if (!a.equals(b)) {
      let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++;   // first differing byte, to help a reader
      out.push({ file: rel, kind: 'differs', detail: `first difference at byte ${i} (engine ${a.length} B, source ${b.length} B)` });
    }
  }
  if (m) for (const rel of Object.keys(m.files)) {
    const dst = path.join(engineDir, rel);
    if (fs.existsSync(dst) && hashFile(dst) !== m.files[rel].sha256) out.push({ file: rel, kind: 'manifest-stale', detail: 'engine file does not match its VENDORED.json hash' });
  }
  return out;
}

// The Ops Portal's version (its package.json, one level above src/) and short commit. Read-only.
function sourceInfo(sourceDir, commitOverride) {
  const root = path.resolve(sourceDir, '..', '..');
  let version = null;
  try { version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version; } catch { /* not an app checkout */ }
  let commit = commitOverride || null, dirty = false;
  if (!commit) {
    try {
      commit = execFileSync('git', ['-C', root, 'rev-parse', '--short=7', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      dirty = execFileSync('git', ['-C', root, 'status', '--porcelain', '--', 'src/main'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() !== '';
    } catch { commit = null; }
  }
  return { version, commit, dirty };
}

// Builds the manifest object for the files now in engine/. `sourceLabel` is how the source is shown (with ~ for home).
function buildManifest(engineDir, { sourceLabel, version, commit }) {
  const files = {};
  for (const rel of listFiles(engineDir)) files[rel] = { source: `src/main/${rel}`, sha256: hashFile(path.join(engineDir, rel)) };
  return {
    note: 'Frozen vendored copy of the Ops Portal compliance engine (D1). Never edit by hand: change the Ops Portal, then run scripts/vendor-sync.js.',
    source: sourceLabel, opsPortalVersion: version, commit, algorithm: 'sha256', files,
  };
}

const writeManifest = (engineDir, m) => fs.writeFileSync(path.join(engineDir, MANIFEST), JSON.stringify(m, null, 2) + '\n');

// Re-copies every vendored file from the source and rewrites the manifest. Refuses if a source file is missing,
// so a half-sync can't happen. Returns the new manifest.
function sync(engineDir = DEFAULT_ENGINE, sourceDir = DEFAULT_SOURCE, { commit: commitOverride, dropLocalPatches = false } = {}) {
  const prev = readManifest(engineDir);
  const files = [...new Set([...Object.keys((prev && prev.files) || {}), ...listFiles(engineDir)])].sort();
  const missing = files.filter(rel => !fs.existsSync(path.join(sourceDir, rel)));
  if (missing.length) throw new Error(`Not in the source, nothing copied: ${missing.join(', ')}`);
  const patched = patchedFiles(engineDir);
  if (patched.length && !dropLocalPatches) throw new Error(`Locally patched, nothing copied: ${patched.map(p => `${p.file} (${p.ids.join(', ')})`).join('; ')}. Port the patches in ${PATCHES} to the Ops Portal first, or run with --drop-local-patches.`);
  for (const rel of files) {
    const dst = path.join(engineDir, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(path.join(sourceDir, rel), dst);
  }
  const info = sourceInfo(sourceDir, commitOverride);
  if (info.dirty) console.warn('Warning: the Ops Portal has uncommitted changes in src/main; the recorded commit does not fully describe them.');
  const home = os.homedir();
  const abs = path.resolve(sourceDir);
  const m = buildManifest(engineDir, {
    sourceLabel: abs.startsWith(home + path.sep) ? toPosix('~' + abs.slice(home.length)) : toPosix(abs),
    version: info.version || (prev && prev.opsPortalVersion) || null,
    commit: info.commit || (prev && prev.commit) || null,
  });
  writeManifest(engineDir, m);
  return m;
}

function main(argv) {
  const opt = name => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  const engineDir = path.resolve(opt('--engine') || DEFAULT_ENGINE);
  const sourceDir = path.resolve(opt('--source') || DEFAULT_SOURCE);
  if (!fs.existsSync(sourceDir)) { console.error(`Source not found: ${sourceDir}`); return 2; }
  const mi = argv.indexOf('--mark-patched');
  if (mi >= 0) {
    const e = markPatched(engineDir, argv[mi + 1], String(argv[mi + 2] || '').split(',').filter(Boolean));
    console.log(`${argv[mi + 1]}: localPatches ${e.localPatches.join(', ')}; describe it in ${PATCHES}.`);
    return 0;
  }
  if (argv.includes('--dry-run')) {
    const d = diff(engineDir, sourceDir);
    for (const x of d) console.log(`${x.kind.padEnd(18)} ${x.file}  (${x.detail})`);
    const real = d.filter(x => x.kind !== 'local-patch');
    console.log(`${real.length} difference${real.length === 1 ? '' : 's'} between ${engineDir} and ${sourceDir}${d.length - real.length ? `; ${d.length - real.length} locally patched file${d.length - real.length === 1 ? '' : 's'} (see ${PATCHES})` : ''}`);
    return real.length ? 1 : 0;
  }
  let m;
  try { m = sync(engineDir, sourceDir, { commit: opt('--commit'), dropLocalPatches: argv.includes('--drop-local-patches') }); }
  catch (e) { console.error(e.message); return 1; }
  console.log(`Re-vendored ${Object.keys(m.files).length} files from Ops Portal ${m.opsPortalVersion} (${m.commit}); ${MANIFEST} rewritten.`);
  console.log('Update the "vendored from" line in src/main/evidence.js if the version or commit changed.');
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { MANIFEST, PATCHES, DEFAULT_ENGINE, DEFAULT_SOURCE, sha256, hashFile, listFiles, readManifest, readPatches, patchedFiles, markPatched, verify, diff, sourceInfo, buildManifest, sync, main };
