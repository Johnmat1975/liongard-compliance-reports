// WP13 test harness: the WP11 jsdom boot with window.lgcr.report.*, export.* and brand.* answered by the REAL
// main-side handlers (ipc/report.js, ipc/export.js, ipc/brand.js) over an encrypted temp store, for client 9001
// (Northwind Demo). The print window, save and open dialogs, image decoder and the evidence pull are fakes.
// Also the quarter-one / quarter-two scenario pair for AC-20. Synthetic data only.
const fs = require('node:fs');
const path = require('node:path');
const { boot } = require('./renderer');
const { mainCtx, NOW, NW } = require('./builder');
const { tempDir } = require('./fake-electron');
const { fakeNativeImage } = require('./fake-image');
const { snapshotOf } = require('./scenarios');
const R = require('../../src/main/ipc/report');
const X = require('../../src/main/ipc/export');
const BR = require('../../src/main/ipc/brand');
const SNAP = require('../../src/main/report/snapshot');
const loader = require('../../src/main/report/loader');

const loaded = loader.loadDefault();
const Q2 = '2027-02-28T10:00:00.000Z';
const clone = v => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

// Quarter 1: northwind as it is, except the training platform couldn't be read (no evidence).
function q1Snapshot() {
  const s = clone(snapshotOf('northwind', { now: NOW, loaded }));
  Object.assign(s.checks.find(c => c.key === 'training'), { status: 'none', unread: true, items: [] });
  return s;
}
// Quarter 2: MFA fixed with the same inspectors (real change); the training platform now reads (coverage change).
function q2Snapshot() {
  const s = clone(snapshotOf('northwind', { now: Q2, loaded }));
  s.id = '22222222-2222-4333-8444-555555555555';
  const mfa = s.checks.find(c => c.key === 'mfa');
  Object.assign(mfa, { status: 'pass', items: [], pop: { ...mfa.pop, passing: mfa.pop.evaluated } });
  const t = s.checks.find(c => c.key === 'training');
  Object.assign(t, { status: 'pass', unread: false, items: [], pop: { ...t.pop, passing: t.pop.evaluated } });
  return s;
}

// boot13({ snapshot, brand }) → boot() result + { main: { ctx, out, prints, dialogs }, said, files(name, bytes) }.
//   snapshot: false | 'q1' | scenario name (default 'q1').
async function boot13({ snapshot = 'q1', withBrand = true } = {}) {
  const main = mainCtx({ snapshot: false });
  const ctx = main.ctx;
  if (snapshot === 'q1') SNAP.save(ctx.store, q1Snapshot());
  else if (snapshot) SNAP.save(ctx.store, snapshotOf(snapshot, { now: NOW, loaded }));
  // The real brand group: ctx.brand() becomes the stored brand (replacing the builder harness's fixed one).
  const fileDir = tempDir();
  ctx.nativeImage = fakeNativeImage();
  ctx.openDialog = async opts => { (main.opens = main.opens || []).push(opts); return ctx.pick ? { canceled: false, filePaths: [ctx.pick] } : { canceled: true, filePaths: [] }; };
  const bh = new Map();
  if (withBrand) BR.register((ch, fn) => bh.set(ch, fn), ctx);

  const b = await boot({ settings: { env: NW } });
  const call = (name, fn) => async p => {
    b.calls.push({ name, payload: clone(p) });
    if (main.fail && main.fail[name]) throw new Error(main.fail[name]);
    return clone(await fn(clone(p)));
  };
  Object.assign(b.lgcr.report, {
    list: call('report:list', p => R.handlers.list(p, ctx)),
    create: call('report:create', p => R.handlers.create(p, ctx)),
    open: call('report:open', p => R.handlers.open(p, ctx)),
    save: call('report:save', p => R.handlers.save(p, ctx)),
    runAgain: call('report:runAgain', p => R.handlers.runAgain(p, ctx)),
    diff: call('report:diff', p => R.handlers.diff(p, ctx)),
    preview: call('report:preview', p => X.handlers.preview(p, ctx)),
    preflight: call('report:preflight', p => X.handlers.preflight(p, ctx)),
    issue: call('report:issue', p => X.handlers.issue(p, ctx)),
    correct: call('report:correct', p => X.handlers.correct(p, ctx)),
  });
  b.lgcr.export = {
    pdf: call('export:pdf', p => X.handlers.pdf(p, ctx, null)),
    html: call('export:html', p => X.handlers.html(p, ctx, null)),
    csv: call('export:csv', p => X.handlers.csv(p, ctx, null)),
  };
  // Evidence annex (3 Dec 2026): the real main-side handlers too.
  b.lgcr.annex = {
    status: call('annex:status', p => require('../../src/main/ipc/annex').handlers.status(p, ctx)),
    export: call('annex:export', p => require('../../src/main/ipc/annex').handlers.export(p, ctx, null)),
  };
  if (withBrand) {
    b.lgcr.brand = {
      get: call('brand:get', p => bh.get('brand:get')(p)),
      save: call('brand:save', p => bh.get('brand:save')(p)),
      pickLogo: call('brand:pickLogo', p => bh.get('brand:pickLogo')(p, {})),
    };
  }
  // The evidence pull for Run again: main's ctx.run.start; progress goes to the page through boot's event channel.
  main.runs = [];
  ctx.run = {
    start: payload => {
      const runId = `run-${main.runs.length + 1}`;
      main.runs.push({ runId, payload });
      const view = { runId, instance: 'synth', envId: 9001, envName: 'Northwind Demo', startedOn: ctx.now().toISOString(), deadlineAt: ctx.now().toISOString(), parts: [], done: 0, of: 7, paused: null };
      if (main.onRun) setTimeout(() => main.onRun(view), 5);
      return view;
    },
  };
  b.lgcr.run.status = call('run:status', () => ({ running: null, last: null }));
  b.lgcr.run.cancel = call('run:cancel', () => ({ ok: true }));
  b.w.LGCR_BUILDER.previewDelay = 0;
  if (b.w.LGCR_BRAND) b.w.LGCR_BRAND.render.delay = 0;
  const said = [];
  const real = b.App.announce;
  b.App.announce = t => { said.push(t); real(t); };
  const files = (name, bytes) => { const f = path.join(fileDir, name); fs.writeFileSync(f, bytes); return f; };
  // emit(p): a run:progress event to the page (through the renderer harness's event channel).
  const emit = p => b.ctx.send('run:progress', p);
  return { ...b, main, ctx, said, files, emit };
}

// Issue a draft through the real handlers (confirming its unread areas).
async function issueReport(ctx, reportId) {
  const pf = X.handlers.preflight({ reportId }, ctx);
  return X.handlers.issue({ reportId, confirmUnread: pf.unread.count }, ctx);
}

module.exports = { boot13, issueReport, q1Snapshot, q2Snapshot, Q2, NOW, NW, loaded };
