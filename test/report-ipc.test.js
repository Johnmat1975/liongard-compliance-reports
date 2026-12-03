// WP8: report IPC (ipc/report.js). Draft CRUD, MSP edits, attest, accept risk, findings, sections, linter
// acknowledgements, run again and the change set, all through the encrypted store and scoped to the pinned client.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tempDir, fakeSafeStorage } = require('./helpers/fake-electron');
const { createStore } = require('../src/main/store');
const { createJobs } = require('../src/main/ipc/conn');
const D = require('../src/main/ipc/data');
const R = require('../src/main/ipc/report');
const IPC = require('../src/main/ipc/handle');
const SNAP = require('../src/main/report/snapshot');
const MODEL = require('../src/main/report/model');
const loader = require('../src/main/report/loader');
const { snapshotOf } = require('./helpers/scenarios');

const NOW = '2026-11-30T10:00:00.000Z';
const loaded = loader.loadDefault();

// A ctx like main.js builds: encrypted store (WP3), pinned client 9001 on instance "synth", injected clock.
function ctxOf({ now = NOW, dir = tempDir(), withSnapshot = true } = {}) {
  let settings = { instance: 'synth', env: { ID: 9001, Name: 'Northwind Demo' } };
  let clock = new Date(now);
  const hooks = new Map();
  const runs = [];
  const ctx = {
    store: createStore(dir), safeStorage: fakeSafeStorage(),
    settings: () => ({ ...settings }), saveSettings: p => { settings = { ...settings, ...p }; return { ...settings }; },
    now: () => new Date(clock.getTime()), jobs: createJobs({ tickMs: 5 }), packs: () => loaded,
    brand: () => ({ name: 'Contoso IT', preparedBy: { name: 'Pat Preparer', role: 'vCIO' } }),
    run: { start: p => { runs.push(p); return { runId: 'run-1', envId: 9001 }; } },
    on: (e, fn) => hooks.set(e, [...(hooks.get(e) || []), fn]),
    emit: async (e, a) => { for (const fn of hooks.get(e) || []) await fn(a); },
  };
  D.setup(ctx);
  if (withSnapshot) SNAP.save(ctx.store, snapshotOf('northwind', { now, loaded }));
  return { ctx, dir, runs, setClock: iso => { clock = new Date(iso); }, pin: env => { settings = { ...settings, env }; } };
}
const allFiles = dir => { const out = []; const go = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) go(p); else out.push(p); } }; go(dir); return out; };

// What WP10's Issue will do, minimally: store the model and version record, mark the draft issued.
function issue(ctx, view) {
  const pin = { instance: 'synth', envId: 9001 };
  const id = view.draft.id;
  const n = view.draft.version;
  const model = MODEL.build(SNAP.load(ctx.store, pin, view.draft.snapshotId), loaded, null, { draft: { ...view.draft, state: 'issued' }, register: view.register }, ctx.now(), { msp: { name: 'Contoso IT' }, purpose: 'export' });
  ctx.store.write(path.posix.join(R.versionDir(pin, id, n), 'model.json'), model);
  ctx.store.write(path.posix.join(R.versionDir(pin, id, n), 'version.json'), { issuedAt: ctx.now().toISOString(), snapshotId: view.draft.snapshotId });
  ctx.store.write(R.draftFile(pin, id), { ...view.draft, state: 'issued' });
  return model;
}

test('register(): the report channels go through handle(); preview, preflight and issue are left for WP10', () => {
  const seen = [];
  R.register((ch, fn) => { seen.push(ch); assert.equal(typeof fn, 'function'); }, { packs: () => loaded });
  assert.deepEqual(seen.sort(), ['report:create', 'report:delete', 'report:diff', 'report:list', 'report:open', 'report:runAgain', 'report:save']);
  for (const ch of seen) assert.ok(IPC.CHANNELS.includes(ch), ch);
});

test('create → list → open: a sealed draft for the pinned client, with the newest snapshot attached and a model', () => {
  const { ctx, dir } = ctxOf();
  const v = R.handlers.create({ frameworks: ['ce', 'gdpr32'], recommended: ['ce', 'gdpr32', 'pci'], reasons: { pci: 'No card payments' }, language: 'en-GB' }, ctx);
  assert.equal(v.draft.state, 'draft');
  assert.equal(v.draft.clientName, 'Northwind Demo');
  assert.equal(v.draft.signoff.preparedBy.name, 'Pat Preparer');
  assert.ok(v.draft.snapshotId);
  assert.equal(v.needsRun, false);
  assert.equal(v.model.msp.name, 'Contoso IT');
  assert.equal(v.model.meta.edition, 'client');
  assert.deepEqual(v.draft.removed, [{ packId: 'pci', reason: 'No card payments' }]);
  const list = R.handlers.list(null, ctx);
  assert.deepEqual(list.items.map(i => i.id), [v.draft.id]);
  assert.equal(R.handlers.open({ reportId: v.draft.id }, ctx).model.meta.reportId, v.draft.id);
  // On disk the draft is ciphertext (WP3) and holds no client name in the clear.
  const f = allFiles(dir).find(x => x.endsWith('report.json'));
  assert.ok(f && f.includes(path.join('clients', 'synth', '9001', 'reports', v.draft.id)));
  assert.throws(() => JSON.parse(fs.readFileSync(f, 'utf8')));
  assert.ok(!fs.readFileSync(f).includes('Northwind'));
  // Bad input is refused plainly.
  assert.throws(() => R.handlers.create({ frameworks: [] }, ctx), /at least one framework/);
  assert.throws(() => R.handlers.create({ frameworks: ['nope'] }, ctx), /unavailable/);
  assert.throws(() => R.handlers.open({ reportId: '../x' }, ctx), /Bad report id/);
});

test('save: ops apply all-or-nothing; attestations and risks go to the client register, shared by every report', () => {
  const { ctx } = ctxOf();
  const a = R.handlers.create({ frameworks: ['ce'] }, ctx);
  const awaiting = Object.values(a.model.locked.controls).find(c => c.status === 'awaiting');
  const failing = Object.values(a.model.locked.controls).find(c => c.status === 'fail');
  const v = R.handlers.save({ reportId: a.draft.id, ops: [
    { op: 'attest', controlKey: awaiting.key, who: 'Jo Client', role: 'IT lead', document: 'Scope v2', date: '2026-10-01' },
    { op: 'risk', controlKey: failing.key, approver: 'Jo Client', reason: 'Hardware refresh in Q1', until: '2027-03-31' },
    { op: 'finding', finding: { title: 'Shared admin account', severity: 'high', controls: [failing.key] } },
    { op: 'section', id: 'needs', on: false },
    { op: 'hideGroup', packId: 'ce', group: 'A2', reason: 'Scope agreed with the CB separately' },
  ] }, ctx);
  assert.equal(v.model.locked.controls[awaiting.key].word, 'ATTESTED');
  assert.equal(v.model.locked.controls[failing.key].word, 'RISK ACCEPTED');
  assert.equal(v.register.attestations[awaiting.key].by, 'Pat Preparer');
  assert.equal(v.model.findings.length, 1);
  assert.equal(v.model.sections.find(s => s.id === 'needs').on, false);
  // A second report for the same client sees the same register (answered once per client).
  const b = R.handlers.create({ frameworks: ['ce'] }, ctx);
  assert.equal(b.model.locked.controls[awaiting.key].word, 'ATTESTED');
  // One bad op: nothing from the batch is saved.
  assert.throws(() => R.handlers.save({ reportId: a.draft.id, ops: [{ op: 'narrative', text: 'kept?' }, { op: 'finding', finding: { title: 'x', severity: 'pass' } }] }, ctx), /Severity/);
  assert.equal(R.handlers.open({ reportId: a.draft.id }, ctx).draft.narrative, null);
  assert.throws(() => R.handlers.save({ reportId: a.draft.id, ops: [] }, ctx), /Send 1 to 50/);
  assert.throws(() => R.handlers.save({ reportId: a.draft.id, ops: [{ op: 'section', id: 'basis', on: false }] }, ctx), /can't be switched off/);
});

test('AC-17 through IPC: a contradicting comment warns, and the acknowledgement is stored with the user and time', () => {
  const { ctx, setClock } = ctxOf();
  const a = R.handlers.create({ frameworks: ['ce'] }, ctx);
  const failing = Object.values(a.model.locked.controls).find(c => c.status === 'fail');
  const v = R.handlers.save({ reportId: a.draft.id, ops: [{ op: 'commentary', controlKey: failing.key, text: 'Fully compliant' }] }, ctx);
  assert.equal(v.lint.unacknowledged, 2);
  setClock('2026-11-30T12:00:00.000Z');
  let w = v.lint.warnings;
  let after = R.handlers.save({ reportId: a.draft.id, ops: w.map(x => ({ op: 'ack', warning: { id: x.id } })) }, ctx);
  assert.equal(after.lint.unacknowledged, 0);
  assert.ok(after.lint.warnings.every(x => x.ack.by === 'Pat Preparer' && x.ack.at === '2026-11-30T12:00:00.000Z'));
  // An unknown warning id is refused (it must be one the linter raised).
  assert.throws(() => R.handlers.save({ reportId: a.draft.id, ops: [{ op: 'ack', warning: { id: '0123456789abcdef' } }] }, ctx), /no longer applies/);
});

test('scoped to the pinned client: another client cannot open, list or edit it; a moved record is refused', () => {
  const { ctx, pin } = ctxOf();
  const a = R.handlers.create({ frameworks: ['ce'] }, ctx);
  pin({ ID: 9002, Name: 'Harbour Lane Dental' });
  assert.deepEqual(R.handlers.list(null, ctx).items, []);
  assert.throws(() => R.handlers.open({ reportId: a.draft.id }, ctx), /no longer on this computer/);
  assert.throws(() => R.handlers.save({ reportId: a.draft.id, ops: [{ op: 'narrative', text: 'x' }] }, ctx), /no longer on this computer/);
  // A record whose own client doesn't match its folder (written there by hand) is refused.
  const pin2 = { instance: 'synth', envId: 9002 };
  ctx.store.write(R.draftFile(pin2, a.draft.id), { ...a.draft });
  assert.throws(() => R.handlers.open({ reportId: a.draft.id }, ctx), /different client/);
  pin(null);
  assert.throws(() => R.handlers.list(null, ctx), /Choose a client/);
});

test('issued: read-only, opens the stored model; run again carries the MSP layer, pulls, and the change set works', () => {
  const { ctx, runs, setClock } = ctxOf();
  const a = R.handlers.create({ frameworks: ['ce', 'cis-ig1'] }, ctx);
  const failing = Object.values(a.model.locked.controls).find(c => c.status === 'fail');
  const v = R.handlers.save({ reportId: a.draft.id, ops: [
    { op: 'narrative', text: 'Quarter one view.' }, { op: 'commentary', controlKey: failing.key, text: 'Rollout booked.' },
  ] }, ctx);
  assert.throws(() => R.handlers.runAgain({ reportId: a.draft.id }, ctx), /Issue this report/);
  const issuedModel = issue(ctx, v);
  const opened = R.handlers.open({ reportId: a.draft.id }, ctx);
  assert.equal(opened.readOnly, true);
  assert.equal(MODEL.modelHash(opened.model), MODEL.modelHash(issuedModel), 'the issued model, not a rebuild (AC-19)');
  assert.throws(() => R.handlers.save({ reportId: a.draft.id, ops: [{ op: 'narrative', text: 'edit' }] }, ctx), /issued and read-only/);
  assert.throws(() => R.handlers.delete({ reportId: a.draft.id, confirm: true }, ctx), /issued versions/);

  setClock('2027-02-28T10:00:00.000Z');
  const next = R.handlers.runAgain({ reportId: a.draft.id }, ctx);
  assert.deepEqual(runs, [{ packs: ['ce', 'cis-ig1'] }]);
  assert.equal(next.needsRun, true, 'no snapshot pulled since the run-again draft was made');
  assert.equal(next.draft.prior.reportId, a.draft.id);
  assert.equal(next.draft.narrative.carried.confirmed, false);
  // The pull lands: the next open attaches it and builds with the prior version for "What changed".
  SNAP.save(ctx.store, { ...snapshotOf('northwind', { now: '2027-02-28T10:00:00.000Z', loaded }), id: '33333333-2222-4333-8444-555555555555' });
  const o = R.handlers.open({ reportId: next.draft.id }, ctx);
  assert.equal(o.draft.snapshotId, '33333333-2222-4333-8444-555555555555');
  assert.equal(o.model.blocks.narrative.carried.label, 'Carried from v1: confirm');
  assert.equal(o.model.sections.find(s => s.id === 'changes').on, true);
  const d = R.handlers.diff({ reportId: next.draft.id }, ctx);
  assert.equal(d.prior.reportId, a.draft.id);
  assert.deepEqual(Object.keys(d.buckets).sort(), ['coverage', 'framework', 'msp', 'real']);
  assert.deepEqual(R.handlers.diff({ reportId: a.draft.id }, ctx), { prior: null, buckets: null, counts: null });
  // Confirming the carried items through IPC.
  const c = R.handlers.save({ reportId: next.draft.id, ops: [{ op: 'confirm', id: o.draft.narrative.id }, { op: 'confirm', id: failing.key }] }, ctx);
  assert.deepEqual(c.model.issues.unconfirmedCarried, []);
});

test('delete: a never-issued draft, with confirmation; refused while report data is being cleared', async () => {
  const { ctx } = ctxOf();
  const a = R.handlers.create({ frameworks: ['ce'] }, ctx);
  assert.throws(() => R.handlers.delete({ reportId: a.draft.id }, ctx), /Confirm/);
  assert.ok(R.handlers.delete({ reportId: a.draft.id, confirm: true }, ctx).removed >= 1);
  assert.deepEqual(R.handlers.list(null, ctx).items, []);
  let release;
  const halting = ctx.jobs.halt(() => new Promise(r => { release = r; }));
  await new Promise(r => setTimeout(r, 20));
  assert.throws(() => R.handlers.create({ frameworks: ['ce'] }, ctx), /being cleared/);
  release();
  await halting;
});

test('no snapshot yet: the draft opens with needsRun and no model', () => {
  const { ctx } = ctxOf({ withSnapshot: false });
  const a = R.handlers.create({ frameworks: ['ce'] }, ctx);
  assert.equal(a.needsRun, true);
  assert.equal(a.model, null);
  assert.throws(() => R.handlers.save({ reportId: a.draft.id, ops: [{ op: 'snapshot', snapshotId: '99999999-2222-4333-8444-555555555555' }] }, ctx), /no longer on this computer/);
});

// ---------- FIX-A A12 and A13 ----------
const X = require('../src/main/ipc/export');
const PROFILE_IPC = require('../src/main/ipc/profile');

test('FIX-A A12: no MSP name blocks Issue (fix: brand); no "Prepared by" is a warning (fix: meta)', async () => {
  const { ctx } = ctxOf();
  ctx.printer = { print: async () => Buffer.from('%PDF-1.7\n') };
  ctx.brand = () => ({ name: '   ', preparedBy: null });
  const v = R.handlers.create({ frameworks: ['ce'], language: 'en-GB' }, ctx);
  const pf = X.handlers.preflight({ reportId: v.draft.id }, ctx);
  const b = pf.blockers.find(x => x.code === 'mspName');
  assert.ok(b, 'blocked without an MSP name');
  assert.deepEqual(b.fix, { kind: 'brand', field: 'mspName' });
  assert.match(b.message, /^Add your MSP name/);
  const w = pf.warnings.find(x => x.code === 'preparedBy');
  assert.ok(w, 'warned without a preparer');
  assert.deepEqual(w.fix, { kind: 'meta', field: 'preparedBy' });
  assert.ok(!pf.blockers.some(x => x.code === 'preparedBy'), 'a warning, never a blocker');
  await assert.rejects(X.handlers.issue({ reportId: v.draft.id, confirmUnread: pf.unread.count }, ctx), /Issue is blocked\. Add your MSP name/);
  // Name the MSP and the preparer: both go away.
  ctx.brand = () => ({ name: 'Contoso IT', preparedBy: null });
  R.handlers.save({ reportId: v.draft.id, ops: [{ op: 'signoff', preparedBy: { name: 'Pat Preparer', role: 'vCIO' } }] }, ctx);
  const ok = X.handlers.preflight({ reportId: v.draft.id }, ctx);
  assert.ok(!ok.blockers.some(x => x.code === 'mspName'));
  assert.ok(!ok.warnings.some(x => x.code === 'preparedBy'));
  assert.equal(ok.ok, true);
});

test('FIX-A A13: a new report always has a language: the payload, the brand, else the client\'s country (US → en-US)', () => {
  const lang = (profile, brand = {}, payload = {}) => {
    const { ctx } = ctxOf();
    ctx.brand = () => ({ name: 'Contoso IT', ...brand });
    if (profile) PROFILE_IPC.handlers.save({ profile }, ctx);
    return R.handlers.create({ frameworks: ['ce'], ...payload }, ctx).draft.language;
  };
  assert.equal(lang({ countries: ['US'] }), 'en-US');
  assert.equal(lang({ countries: ['GB'] }), 'en-GB');
  assert.equal(lang({ countries: ['IE', 'US'] }), 'en-GB', 'the first named country decides');
  assert.equal(lang(null), 'en-GB', 'no profile: English (UK)');
  assert.equal(lang(null, { region: 'US' }), 'en-US', 'no country: the MSP region');
  assert.equal(lang({ countries: ['US'] }, { language: 'en-GB' }), 'en-GB', 'the brand default wins over the country');
  assert.equal(lang({ countries: ['GB'] }, {}, { language: 'en-US' }), 'en-US', 'the payload wins');
  assert.equal(lang({ countries: ['GB'] }, {}, { language: null }), 'en-GB', 'null asks for the default');
  // So a first Issue is not blocked on language.
  const { ctx } = ctxOf();
  const v = R.handlers.create({ frameworks: ['ce'] }, ctx);
  assert.ok(!X.handlers.preflight({ reportId: v.draft.id }, ctx).blockers.some(b => b.code === 'language'));
  assert.equal(R.languageOf({ countries: 'unsure' }, {}), 'en-GB');
});
