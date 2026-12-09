// data group (WP3): report data on this computer (Settings S10). Spec D10, AC-03.
//   data:info        → { encryption, keyPresent, retentionMonths, neverIssuedDays, clients: [{ instance, envId,
//                        current, files, bytes, reports, snapshots, versions }], lastPurge }
//                        Counts only: no client names, no file contents.
//   data:retention   { months, dryRun? } → { retentionMonths, removed, unreadable }. Sets how long issued versions
//                        are kept (1-120 months, default 24) and purges at once. dryRun: count what would go, change
//                        nothing (the UI shows "This removes N issued versions" before the real call).
//   data:deleteClient { instance?, envId, confirm: true } → { removed }. Every file this app holds for that client
//                        (profile, drafts, snapshots, issued versions, exports log). instance defaults to the saved one.
//   data:deleteAll   { confirm: true } → { removed }. Every client folder.
// Deletes and retention changes go through ctx.jobs.halt(): running pulls are stopped and landed first, so nothing
// is written into a folder after it is purged.
//
// At start-up register() installs the encryption hook on ctx.store (secure/crypto.js) and runs the retention purge.
// It also hooks 'clearKey' (conn:clearKey, already inside a halt): the data key is about to be deleted, which makes
// every sealed file unreadable, so the client data goes first, then datakey.bin.
const fs = require('node:fs');
const { createCrypto } = require('../secure/crypto');
const { purge, CLIENTS, NEVER_ISSUED_DAYS, RETENTION_MONTHS } = require('../store');

const bad = (msg = 'Bad request.') => { throw new Error(msg); };
const obj = v => { if (v == null) return {}; if (typeof v !== 'object' || Array.isArray(v)) bad(); return v; };
const INSTANCE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const MAX_MONTHS = 120;

const retentionOf = ctx => {
  const m = ctx.settings().retentionMonths;
  return Number.isInteger(m) && m >= 1 && m <= MAX_MONTHS ? m : RETENTION_MONTHS;
};

// The startup / post-change purge with the injected clock. Skipped (not an error) when nothing can be decrypted.
function runPurge(ctx, opts = {}) {
  if (!ctx.crypto.available() || !ctx.crypto.keyPresent()) return { removed: [], unreadable: [], kept: 0, skipped: true };
  const r = purge(ctx.store, { now: ctx.now(), retentionMonths: retentionOf(ctx), ...opts });
  if (!opts.dryRun) ctx.lastPurge = { at: ctx.now().toISOString(), removed: r.removed.length, unreadable: r.unreadable.length };
  return r;
}

// clients/<instance>/<envId>/… → per-client counts.
function summary(ctx) {
  const pinned = ctx.settings();
  const by = new Map();
  for (const rel of ctx.store.walk(CLIENTS)) {
    const [, instance, envId, ...rest] = rel.split('/');
    if (!instance || !envId || !rest.length || instance === '_app') continue;   // _app: the sealed picked-client name, not a client
    const k = `${instance}/${envId}`;
    if (!by.has(k)) {
      by.set(k, { instance, envId: Number(envId), current: pinned.instance === instance && !!pinned.env && String(pinned.env.ID) === envId,
        files: 0, bytes: 0, reports: new Set(), snapshots: 0, versions: new Set(), profile: false, lastPull: 0, lastIssued: 0 });
    }
    const c = by.get(k);
    c.files++;
    let st = null;
    try { st = fs.statSync(ctx.store.inside(rel)); c.bytes += st.size; } catch {}
    const tail = rest.join('/');
    if (rest[0] === 'reports' && rest[1]) c.reports.add(rest[1]);
    if (tail === 'profile.json') c.profile = true;   // WP11: S2 "Profile set" (file present; contents not read)
    if (/(^|\/)snapshots\/[^/]+\.json$/.test(tail)) { c.snapshots++; if (st) c.lastPull = Math.max(c.lastPull, st.mtimeMs); }
    const v = tail.match(/^(.*?versions\/[^/]+)\/version\.json$/);
    if (v) { c.versions.add(v[1]); if (st) c.lastIssued = Math.max(c.lastIssued, st.mtimeMs); }
  }
  // WP11: lastPull / lastIssued are file times (ISO or null), for the S2 client list's data age and last issued report.
  const iso = ms => (ms ? new Date(ms).toISOString() : null);
  return [...by.values()].map(c => ({ ...c, reports: c.reports.size, versions: c.versions.size, lastPull: iso(c.lastPull), lastIssued: iso(c.lastIssued) }))
    .sort((a, b) => a.instance.localeCompare(b.instance) || a.envId - b.envId);
}

function confirmOf(p) { if (p.confirm !== true) bad('Confirm the delete first.'); }

// Handler bodies are plain functions of (payload, ctx) so tests can call them without Electron.
const handlers = {
  info(_payload, ctx) {
    const clients = summary(ctx);
    return {
      encryption: ctx.crypto.available(),
      keyPresent: ctx.crypto.keyPresent(),
      retentionMonths: retentionOf(ctx),
      neverIssuedDays: NEVER_ISSUED_DAYS,
      clients,
      lastPurge: ctx.lastPurge || null,
    };
  },

  async retention(payload, ctx) {
    const p = obj(payload);
    const months = p.months;
    if (!Number.isInteger(months) || months < 1 || months > MAX_MONTHS) bad(`Keep issued reports for 1 to ${MAX_MONTHS} months.`);
    if (p.dryRun === true) {
      const r = runPurge(ctx, { retentionMonths: months, dryRun: true });
      return { retentionMonths: months, removed: r.removed.length, unreadable: r.unreadable.length, dryRun: true };
    }
    return ctx.jobs.halt(async () => {
      ctx.saveSettings({ retentionMonths: months });
      const r = runPurge(ctx);
      return { retentionMonths: months, removed: r.removed.length, unreadable: r.unreadable.length };
    });
  },

  async deleteClient(payload, ctx) {
    const p = obj(payload);
    confirmOf(p);
    const instance = p.instance == null ? String(ctx.settings().instance || '') : p.instance;
    if (typeof instance !== 'string' || !INSTANCE.test(instance)) bad('Connect to Liongard first.');
    const envId = p.envId;
    if (!Number.isInteger(envId) || envId <= 0 || envId > 1e9) bad();
    return ctx.jobs.halt(async () => ({ removed: ctx.store.removeTree(`${CLIENTS}/${instance}/${envId}`) }));
  },

  async deleteAll(payload, ctx) {
    confirmOf(obj(payload));
    return ctx.jobs.halt(async () => ({ removed: ctx.store.removeTree(CLIENTS) }));
  },
};

// Install the cipher on the store, hook clearKey, purge once. ctx.safeStorage may be injected (tests).
function setup(ctx) {
  if (ctx.crypto) return ctx.crypto;
  const safeStorage = ctx.safeStorage || require('electron').safeStorage;
  ctx.crypto = createCrypto({ safeStorage, store: ctx.store, available: ctx.creds && ctx.creds.available });
  ctx.store.useCipher(ctx.crypto);
  if (ctx.sealPin) { try { ctx.sealPin(); } catch {} }
  ctx.purgeReports = opts => runPurge(ctx, opts);
  ctx.retentionMonths = () => retentionOf(ctx);
  if (ctx.on) {
    ctx.on('clearKey', () => {          // runs inside conn:clearKey's halt: no nested halt here
      ctx.store.removeTree(CLIENTS);
      ctx.crypto.clearKey();            // forget the key in memory and delete datakey.bin
    });
  }
  try { runPurge(ctx); } catch (err) { (ctx.store.warnings || []).push(`Old report data could not be cleared: ${err.message}`); }
  return ctx.crypto;
}

function register(handle, ctx) {
  setup(ctx);
  handle('data:info', p => handlers.info(p, ctx));
  handle('data:retention', p => handlers.retention(p, ctx));
  handle('data:deleteClient', p => handlers.deleteClient(p, ctx));
  handle('data:deleteAll', p => handlers.deleteAll(p, ctx));
}

module.exports = { register, setup, handlers, runPurge, summary, MAX_MONTHS };
