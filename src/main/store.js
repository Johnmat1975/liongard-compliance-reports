// Local stores in the app's user-data folder. Pure Node (no Electron), so tests can point it at a temp folder.
// Every file is owner-only (0600): they hold client names, findings and people.
// The MSP's own work (settings, branding, reports, commentary) can't be pulled again from Liongard, so it is written
// atomically, a .bak is kept on every save, and a damaged file is set aside (never overwritten) and the .bak restored.
//
// Encryption hook (WP3, spec D10): once a cipher is installed with useCipher() (ipc/data.js does this at start-up,
// with secure/crypto.js), every file under clients/ is sealed with AES-256-GCM on write and opened on read, through
// the same read/write/readJson/writeJson/writeFileSafe calls as before. Nothing under clients/ is ever written in
// plain text while a cipher is installed: with no OS secure storage the write throws a plain message instead.
// Files outside clients/ (settings.json, credentials.bin, datakey.bin) are unchanged.
//
// Retention (WP3): purge(store, { now, retentionMonths }) removes never-issued snapshots 30 days after their pull
// and issued versions after the retention period. The client-folder layout it relies on is in docs/build/contracts.md.
const fs = require('node:fs');
const path = require('node:path');

const CLIENTS = 'clients';
const NEVER_ISSUED_DAYS = 30;
const RETENTION_MONTHS = 24;

function createStore(dir, { cipher = null } = {}) {
  const file = n => path.join(dir, n);
  const warnings = [];
  let seal = cipher;   // { seal(buf, rel), open(buf, rel) } from secure/crypto.js, or null (tests, legacy)
  const posix = f => String(f).replace(/\\/g, '/');
  const sealed = f => !!seal && posix(f).startsWith(`${CLIENTS}/`);

  // bytes on disk ⇄ plain bytes for f
  const encode = (f, data) => (sealed(f) ? seal.seal(Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8'), posix(f)) : data);
  const decode = (f, buf) => (sealed(f) ? seal.open(buf, posix(f)) : buf);

  // Atomic owner-only write of bytes already encoded. Client folders are created owner-only (0700).
  const rawWrite = (f, data) => {
    if (posix(f).includes('/')) fs.mkdirSync(path.dirname(file(f)), { recursive: true, mode: 0o700 });
    const t = file(`${f}.tmp`);
    fs.writeFileSync(t, data, { mode: 0o600 });
    fs.renameSync(t, file(f));
  };
  const writeFileSafe = (f, data) => rawWrite(f, encode(f, data));
  const readJson = (f, d) => { try { return JSON.parse(decode(f, fs.readFileSync(file(f))).toString('utf8')); } catch { return d; } };
  const writeJson = (f, v) => writeFileSafe(f, JSON.stringify(v, null, 2));

  function read(f, d = {}) {
    let buf;
    try { buf = fs.readFileSync(file(f)); } catch (err) {
      if (err.code === 'ENOENT') return d;
      throw new Error(`Couldn't read your saved ${f} (${err.code || err.message}), so nothing was changed.`);
    }
    try { return JSON.parse(decode(f, buf).toString('utf8')); } catch (err) {
      // The data key can't be used here (no secure storage, key from another computer): every file would look
      // damaged, so set nothing aside and say why.
      if (err && err.code === 'LGCR_NOKEY') throw new Error(err.message);
      const aside = `${f}.corrupt-${new Date().toISOString().replace(/[:.]/g, '-')}`;
      try { fs.renameSync(file(f), file(aside)); } catch { throw new Error(`Your saved ${f} is damaged and couldn't be set aside, so nothing was changed.`); }
      let back = null;
      try { back = JSON.parse(decode(f, fs.readFileSync(file(`${f}.bak`))).toString('utf8')); } catch {}
      const what = sealed(f) ? 'could not be decrypted (changed, damaged, or moved from another client or report)' : 'was damaged';
      warnings.push(`${f} ${what}. It was kept as ${aside}${back ? ' and the last good copy was restored' : '; nothing could be restored'}.`);
      if (back) writeJson(f, back);
      return back || d;
    }
  }
  function write(f, v) {
    const data = encode(f, JSON.stringify(v, null, 2));   // seal first: with no key, nothing at all changes on disk
    try { fs.copyFileSync(file(f), file(`${f}.bak`)); fs.chmodSync(file(`${f}.bak`), 0o600); } catch {}
    rawWrite(f, data);
  }
  const remove = f => { try { fs.unlinkSync(file(f)); return true; } catch { return false; } };
  const list = re => { try { return fs.readdirSync(dir).filter(f => re.test(f)); } catch { return []; } };
  const age = f => { try { return Date.now() - fs.statSync(file(f)).mtimeMs; } catch { return Infinity; } };

  // --- WP3 additions -------------------------------------------------------------------------------------------
  // Resolve a relative path and refuse anything that escapes the store folder.
  function inside(rel) {
    const p = path.resolve(dir, String(rel));
    if (p !== path.resolve(dir) && !p.startsWith(path.resolve(dir) + path.sep)) throw new Error('Bad path.');
    return p;
  }
  // Plain bytes of f (decrypted under clients/), or null if missing. Throws if it can't be decrypted.
  function readBytes(f) {
    let buf;
    try { buf = fs.readFileSync(inside(f)); } catch (err) { if (err.code === 'ENOENT') return null; throw err; }
    return decode(f, buf);
  }
  // Parsed JSON of f with no side effects (no quarantine, no warning): null if missing, throws if unreadable.
  function peek(f) { const b = readBytes(f); return b == null ? null : JSON.parse(b.toString('utf8')); }
  // Every file below rel, as posix paths relative to the store folder.
  function walk(rel) {
    const out = [];
    const go = r => {
      let entries;
      try { entries = fs.readdirSync(inside(r), { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        const child = `${r}/${e.name}`;
        if (e.isDirectory()) go(child); else out.push(child);
      }
    };
    go(posix(rel).replace(/\/+$/, ''));
    return out.sort();
  }
  // Delete a folder (or file) below the store folder; returns how many files went. Never the store folder itself.
  function removeTree(rel) {
    const p = inside(rel);
    if (p === path.resolve(dir)) throw new Error('Bad path.');
    let n = 0;
    try { n = fs.statSync(p).isDirectory() ? walk(rel).length : 1; } catch { return 0; }
    fs.rmSync(p, { recursive: true, force: true });
    return n;
  }
  const useCipher = c => { seal = c || null; };

  return {
    dir, file, read, write, readJson, writeJson, writeFileSafe, remove, list, age, warnings,
    readBytes, peek, walk, removeTree, inside, useCipher, sealed, hasCipher: () => !!seal,
  };
}

// ---- Retention purge ----------------------------------------------------------------------------------------------
// Layout (see contracts.md):  clients/<instance>/<envId>/
//    [reports/<reportId>/]snapshots/<snapshotId>.json   { pulledOn, issuedAt? , ... }   (WP4 writes, WP10 marks)
//    [reports/<reportId>/]versions/<n>/version.json     { issuedAt, snapshotId?, ... } (WP10); the whole <n>/ folder
//                                                       (model, PDF, HTML) goes with it
// Rules (D10, owner decision 3):
//  - an issued version is removed when issuedAt is older than retentionMonths (default 24);
//  - a snapshot is "issued" if it has issuedAt or a version names it (snapshotId). It is kept while a kept version
//    names it, and otherwise follows the same retention from its latest issue date;
//  - a never-issued snapshot is removed 30 days after pulledOn;
//  - a snapshot that can't be decrypted is useless: it goes once its file is 30 days old. A version.json that can't
//    be decrypted is never removed by the purge (it may be the only copy of what was sent); it is reported instead.
// now is injected (a Date); nothing here reads the wall clock.
const SNAP = /^(clients\/[^/]+\/[^/]+\/)(?:reports\/[^/]+\/)?snapshots\/([^/]+)\.json$/;
const VERS = /^(clients\/[^/]+\/[^/]+\/)(?:reports\/[^/]+\/)?versions\/[^/]+\/version\.json$/;

function monthsBefore(now, months) {
  const d = new Date(now.getTime());
  d.setUTCMonth(d.getUTCMonth() - months);
  return d.getTime();
}

function purge(store, { now, retentionMonths = RETENTION_MONTHS, neverIssuedDays = NEVER_ISSUED_DAYS, dryRun = false } = {}) {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) throw new Error('purge needs an injected clock (now: Date).');
  const keepFrom = monthsBefore(now, retentionMonths);
  const freshFrom = now.getTime() - neverIssuedDays * 86400000;
  const files = store.walk(CLIENTS);
  const out = { removed: [], unreadable: [], kept: 0 };
  const del = rel => {
    out.removed.push(rel);
    if (dryRun) return;
    if (rel.endsWith('/')) { store.removeTree(rel.slice(0, -1)); return; }
    for (const f of [rel, `${rel}.bak`, `${rel}.tmp`]) store.remove(f);
  };
  const mtime = rel => { try { return fs.statSync(store.inside(rel)).mtimeMs; } catch { return now.getTime(); } };
  const time = v => { const t = Date.parse(v); return Number.isFinite(t) ? t : null; };

  // 1. versions: decide, and remember which snapshots each client's kept / removed versions name.
  const keptRefs = new Map(), goneRefs = new Map();   // `${client}${snapshotId}` → latest issuedAt
  const note = (m, k, t) => m.set(k, Math.max(m.get(k) || 0, t || 0));
  for (const rel of files.filter(f => VERS.test(f))) {
    const client = rel.match(VERS)[1];
    let v;
    try { v = store.peek(rel); } catch { out.unreadable.push(rel); continue; }
    const at = time(v && v.issuedAt);
    if (at == null) { out.unreadable.push(rel); continue; }
    const ref = v.snapshotId != null ? `${client}${v.snapshotId}` : null;
    if (at < keepFrom) { del(`${path.posix.dirname(rel)}/`); if (ref) note(goneRefs, ref, at); }
    else { out.kept++; if (ref) note(keptRefs, ref, at); }
  }

  // 2. snapshots.
  for (const rel of files.filter(f => SNAP.test(f))) {
    const [, client, base] = rel.match(SNAP);
    let s;
    try { s = store.peek(rel); } catch {
      if (mtime(rel) < freshFrom) del(rel); else out.unreadable.push(rel);
      continue;
    }
    const key = `${client}${(s && s.id != null) ? s.id : base}`;
    if (keptRefs.has(key) || keptRefs.has(`${client}${base}`)) { out.kept++; continue; }
    const issuedAt = Math.max(time(s && s.issuedAt) || 0, goneRefs.get(key) || 0, goneRefs.get(`${client}${base}`) || 0);
    if (issuedAt) { if (issuedAt < keepFrom) del(rel); else out.kept++; continue; }
    const pulled = time(s && s.pulledOn) ?? mtime(rel);
    if (pulled < freshFrom) del(rel); else out.kept++;
  }
  return out;
}

module.exports = { createStore, purge, CLIENTS, NEVER_ISSUED_DAYS, RETENTION_MONTHS };
