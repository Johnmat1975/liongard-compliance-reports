// WP12 test harness: the WP11 jsdom boot, with window.lgcr.report.* and window.lgcr.export.* answered by the REAL
// main-side handlers (ipc/report.js and ipc/export.js) over an encrypted temp store holding the synthetic Northwind
// Demo snapshot. The print window and the save dialog are fakes (as in issue.test.js). Synthetic data only.
const path = require('node:path');
const { boot } = require('./renderer');
const { tempDir, fakeSafeStorage } = require('./fake-electron');
const { createStore } = require('../../src/main/store');
const { createJobs } = require('../../src/main/ipc/conn');
const D = require('../../src/main/ipc/data');
const R = require('../../src/main/ipc/report');
const X = require('../../src/main/ipc/export');
const SNAP = require('../../src/main/report/snapshot');
const loader = require('../../src/main/report/loader');
const { snapshotOf } = require('./scenarios');

const NOW = '2026-11-30T10:00:00.000Z';
const NW = { ID: 9001, Name: 'Northwind Demo' };
const loaded = loader.loadDefault();

// mainCtx({ scenario, brand, failSave, failExport }) → a ctx like main.js builds for client 9001.
function mainCtx({ scenario = 'northwind', brand = {}, snapshot = true } = {}) {
  const out = tempDir();
  const prints = [], dialogs = [];
  const ctx = {
    store: createStore(tempDir()), safeStorage: fakeSafeStorage(),
    settings: () => ({ instance: 'synth', env: NW }), saveSettings: () => ({}),
    now: () => new Date(NOW), jobs: createJobs({ tickMs: 5 }), packs: () => loaded,
    brand: () => ({ name: 'Contoso IT', preparedBy: { name: 'Pat Preparer', role: 'vCIO' }, ...brand }),
    on: () => {}, emit: async () => {}, qa: () => undefined,
    printer: { print: async ({ html, pageSize }) => { prints.push({ html, pageSize }); return Buffer.from(`%PDF-1.7\n${pageSize}\n${html.length}`); } },
    saveDialog: async opts => { dialogs.push(opts); return ctx.dialogAnswer ? ctx.dialogAnswer(opts) : { canceled: false, filePath: path.join(out, opts.defaultPath) }; },
  };
  D.setup(ctx);
  if (snapshot) SNAP.save(ctx.store, snapshotOf(scenario, { now: NOW, loaded }));
  return { ctx, out, prints, dialogs };
}

// bootBuilder(opts) → boot() result + { main, reportId, open(params) }. The draft is created through the real handler.
async function bootBuilder({ frameworks = ['ce', 'gdpr32'], language = 'en-GB', create = {}, ...opts } = {}) {
  const main = mainCtx(opts);
  const b = await boot({ settings: { env: NW } });
  const clone = v => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  const call = (name, fn) => async p => {
    b.calls.push({ name, payload: clone(p) });
    if (main.fail && main.fail[name]) throw new Error(main.fail[name]);
    return clone(await fn(clone(p)));
  };
  Object.assign(b.lgcr.report, {
    list: call('report:list', p => R.handlers.list(p, main.ctx)),
    create: call('report:create', p => R.handlers.create(p, main.ctx)),
    open: call('report:open', p => R.handlers.open(p, main.ctx)),
    save: call('report:save', p => R.handlers.save(p, main.ctx)),
    preview: call('report:preview', p => X.handlers.preview(p, main.ctx)),
    preflight: call('report:preflight', p => X.handlers.preflight(p, main.ctx)),
    issue: call('report:issue', p => X.handlers.issue(p, main.ctx)),
    correct: call('report:correct', p => X.handlers.correct(p, main.ctx)),
    delete: call('report:delete', p => R.handlers.delete(p, main.ctx)),   // UI screen-fixes (U2)
  });
  b.lgcr.export = {
    pdf: call('export:pdf', p => X.handlers.pdf(p, main.ctx, null)),
    html: call('export:html', p => X.handlers.html(p, main.ctx, null)),
    csv: call('export:csv', p => X.handlers.csv(p, main.ctx, null)),
  };
  // Evidence annex (3 Dec 2026): the real main-side handlers too.
  b.lgcr.annex = {
    status: call('annex:status', p => require('../../src/main/ipc/annex').handlers.status(p, main.ctx)),
    export: call('annex:export', p => require('../../src/main/ipc/annex').handlers.export(p, main.ctx, null)),
  };
  // Announcements: every App.announce call, in order (the builder looks App.announce up at call time).
  const said = [];
  const real = b.App.announce;
  b.App.announce = t => { said.push(t); real(t); };
  b.w.LGCR_BUILDER.previewDelay = 0;
  // Must-fix one-report-per-framework: the WP12 builder tests cover the one-file (combined) layout unless they ask.
  const view = R.handlers.create({ frameworks, language, layout: 'combined', ...create }, main.ctx);
  const reportId = view.draft.id;
  // FIX-A A13: report:create now always picks a language (from the client's country). `language: null` asks for a
  // draft with none, so tests can still reach the language blocker: clear it the way the cover field would.
  if (language === null) R.handlers.save({ reportId, ops: [{ op: 'meta', language: null }] }, main.ctx);
  const open = async (params = {}) => { await b.App.go('builder', { reportId, ...params }); await b.settle(12); };
  return { ...b, main, reportId, said, open };
}

module.exports = { bootBuilder, mainCtx, NOW, NW };
