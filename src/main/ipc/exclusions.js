// exclusions group (live should-fix L22, owner decision Q3): the accounts an MSP excludes from the MFA counts, per client.
//   exclusions:get   none → ExclusionsView
//   exclusions:save  { items: [{ name, reason: 'service'|'break-glass'|'msp', note? }] } → ExclusionsView. Replaces the
//                    list (0..200 accounts). Every account needs a reason. Refused while report data is being cleared.
// ExclusionsView = { envId, items: [{ name, reason, note, by, at }], updatedAt, reasons: { id: label },
//                    candidates: [{ name, checks, kind, suggested: { why, reason } | null, listed }], from: { snapshotId,
//                    pulledOn } | null, lintShare }
// `candidates` are the accounts the client's newest pull names in the MFA checks; `suggested` marks the ones that look
// like service, break-glass or MSP accounts. Nothing is excluded until the MSP ticks it (there is no default list).
// Stored sealed at clients/<instance>/<envId>/exclusions.json (WP3 store). Drafts read it when their model is built
// (ipc/report.js viewOf, ipc/export.js issue); an issued version keeps the model it was issued with, so later changes
// to the list never reach it.
'use strict';
const path = require('node:path');
const EXCL = require('../report/exclusions');
const SNAP = require('../report/snapshot');
const R = require('./report');

const bad = (msg = 'Bad request.') => { throw new Error(msg); };
const obj = v => { if (v == null) return {}; if (typeof v !== 'object' || Array.isArray(v)) bad(); return v; };
const FILE = 'exclusions.json';
const fileOf = pin => path.posix.join('clients', pin.instance, String(pin.envId), FILE);

function readRecord(ctx, pin) {
  const r = ctx.store.read(fileOf(pin), null);
  if (!r) return EXCL.newRecord(pin);
  if (r.instance !== pin.instance || r.envId !== pin.envId) bad('The MFA exclusion list belongs to a different client.');
  return { ...EXCL.newRecord(pin), ...r, items: Array.isArray(r.items) ? r.items : [] };
}

// The items a report model applies (ipc/report.js and ipc/export.js). [] when there is no list or it can't be read
// for this client (a damaged list is set aside by the store and the report simply has no exclusions).
function itemsFor(ctx, pin) {
  try { return readRecord(ctx, pin).items; } catch { return []; }
}

function newestSnapshot(ctx, pin) {
  let rows = [];
  try { rows = SNAP.list(ctx.store, pin); } catch { return null; }
  for (const row of rows) { try { return SNAP.load(ctx.store, pin, row.id); } catch { /* next */ } }
  return null;
}

function viewOf(ctx, pin, rec) {
  const snap = newestSnapshot(ctx, pin);
  const listed = new Set(rec.items.map(x => EXCL.keyOf(x.name)));
  const sugg = new Map(EXCL.suggestions(snap, []).map(x => [EXCL.keyOf(x.name), x]));
  const candidates = EXCL.candidates(snap).map(c => {
    const s = sugg.get(EXCL.keyOf(c.name));
    return { ...c, suggested: s ? { why: s.why, reason: s.reason } : null, listed: listed.has(EXCL.keyOf(c.name)) };
  });
  return {
    envId: pin.envId, items: rec.items.map(x => ({ ...x })), updatedAt: rec.updatedAt || null, reasons: { ...EXCL.REASONS },
    candidates, from: snap ? { snapshotId: snap.id, pulledOn: snap.pulledOn } : null, lintShare: EXCL.LINT_SHARE,
  };
}

const handlers = {
  get(_payload, ctx) {
    const pin = R.pinned(ctx);
    return viewOf(ctx, pin, readRecord(ctx, pin));
  },
  save(payload, ctx) {
    R.notWhileClearing(ctx);
    const pin = R.pinned(ctx);
    const p = obj(payload);
    const cur = readRecord(ctx, pin);
    const at = ctx.now().toISOString();
    const items = EXCL.normalise(p.items, { by: R.authorOf(ctx, null), at, prior: cur.items });
    const rec = { schema: EXCL.SCHEMA, instance: pin.instance, envId: pin.envId, items, updatedAt: at };
    ctx.store.write(fileOf(pin), rec);
    return viewOf(ctx, pin, rec);
  },
};

function register(handle, ctx) {
  handle('exclusions:get', p => handlers.get(p, ctx));
  handle('exclusions:save', p => handlers.save(p, ctx));
}

module.exports = { register, handlers, itemsFor, readRecord, fileOf, viewOf, FILE };
