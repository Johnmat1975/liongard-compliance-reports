// Live fixes, package export-layout (1 Dec 2026): L8 (CSV always count-only), L11 (paper follows the client), and the
// HTML half of L12 (cover compaction classes, personal-data notice above the coverage list). The print half of L12 is
// test/cover-fit.smoke.test.js (Electron + PyMuPDF, LGCR_QA=1). Synthetic data only; the print window and the save
// dialog are fakes, as in issue.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tempDir, fakeSafeStorage } = require('./helpers/fake-electron');
const { createStore } = require('../src/main/store');
const { createJobs } = require('../src/main/ipc/conn');
const D = require('../src/main/ipc/data');
const R = require('../src/main/ipc/report');
const X = require('../src/main/ipc/export');
const PROFILE = require('../src/main/ipc/profile');
const PAPER = require('../src/main/report/paper');
const CSV = require('../src/main/report/csv');
const MODEL = require('../src/main/report/model');
const SNAP = require('../src/main/report/snapshot');
const RENDER = require('../src/main/report/render-html');
const loader = require('../src/main/report/loader');
const { snapshotOf } = require('./helpers/scenarios');
const { liveSnapshot } = require('./helpers/live-shapes');
const { stateOf, build } = require('./helpers/report-fixture');
const { bootBuilder } = require('./helpers/builder');
const { JSDOM } = require('jsdom');

const NOW = '2026-11-30T10:00:00.000Z';
const loaded = loader.loadDefault();
const pin = { instance: 'synth', envId: 9001 };

function ctxOf({ brand = {}, snapshot = null, settings = {} } = {}) {
  const out = tempDir();
  const prints = [];
  const ctx = {
    store: createStore(tempDir()), safeStorage: fakeSafeStorage(),
    settings: () => ({ instance: 'synth', env: { ID: 9001, Name: 'Northwind Demo' }, ...settings }), saveSettings: () => ({}),
    now: () => new Date(NOW), jobs: createJobs({ tickMs: 5 }), packs: () => loaded,
    brand: () => ({ name: 'Contoso IT', preparedBy: { name: 'Pat Preparer', role: 'vCIO' }, ...brand }),
    on: () => {}, emit: async () => {}, qa: () => undefined,
    printer: { print: async ({ html, pageSize }) => { prints.push({ html, pageSize }); return Buffer.from(`%PDF-1.7\n${pageSize}\n${html.length}`); } },
    saveDialog: async opts => ({ canceled: false, filePath: path.join(out, opts.defaultPath) }),
  };
  D.setup(ctx);
  SNAP.save(ctx.store, snapshot || snapshotOf('northwind', { now: NOW, loaded }));
  return { ctx, out, prints };
}
const setCountries = (ctx, countries) => PROFILE.handlers.save({ profile: { countries } }, ctx);
// Must-fix one-report-per-framework: these tests cover the one-file (combined) layout.
const create = (ctx, extra = {}) => R.handlers.create({ frameworks: ['ce', 'gdpr32'], language: 'en-GB', layout: 'combined', ...extra }, ctx);
async function issue(ctx, id) {
  const pf = X.handlers.preflight({ reportId: id }, ctx);
  return X.handlers.issue({ reportId: id, confirmUnread: pf.unread.count, confirmNames: true }, ctx);
}
const logOf = ctx => require('../src/main/report/issue').readLog(ctx.store, X.logFile(pin)).entries;

// ---------- L11: the paper follows the client ----------
test('L11 paper.resolve: per-report override, then the client\'s FIRST country, then the MSP Brand default', () => {
  const r = o => PAPER.resolve(o);
  // (1) override wins over everything
  assert.deepEqual(r({ override: 'Letter', profile: { countries: ['GB'] }, msp: { pageSize: 'A4' } }), { size: 'Letter', source: 'report', country: null, label: 'US Letter, set for this report' });
  // (2) the client's first-listed country
  assert.equal(r({ profile: { countries: ['GB'] } }).label, 'A4, from client country GB');
  for (const c of ['US', 'CA', 'MX', 'PH', 'CL', 'CO', 'VE']) assert.equal(r({ profile: { countries: [c, 'GB'] } }).size, 'Letter', c);
  for (const c of ['GB', 'IE', 'AU', 'ZA', 'DE', 'NZ']) assert.equal(r({ profile: { countries: [c, 'US'] } }).size, 'A4', `${c} listed first`);
  assert.equal(r({ profile: { countries: ['US'] }, msp: { pageSize: 'A4', region: 'GB' } }).size, 'Letter', 'the client beats the Brand default');
  assert.equal(r({ profile: { countries: ['GB'] }, msp: { pageSize: 'Letter', region: 'US' } }).size, 'A4', 'a US MSP prints A4 for a GB client');
  // (3) the MSP Brand default only when the client has no country
  for (const profile of [null, { countries: 'unsure' }, { countries: [] }]) {
    assert.deepEqual([r({ profile, msp: { pageSize: 'Letter' } }).size, r({ profile, msp: { pageSize: 'Letter' } }).source], ['Letter', 'msp']);
    assert.equal(r({ profile, msp: { region: 'CA' } }).size, 'Letter');
    assert.equal(r({ profile, msp: { region: 'GB' } }).size, 'A4');
    assert.deepEqual([r({ profile }).size, r({ profile }).source], ['A4', 'default']);
  }
  assert.deepEqual(PAPER.mspOf({ pageSize: 'A3', region: null }, { region: 'us' }), { pageSize: null, region: 'US' });
});

test('L11: model.meta.pageSize is never null (every scenario, both editions, no report choice)', () => {
  for (const scenario of ['northwind', 'empty-env', 'all-errored', 'stale-91d', 'mfa-46-of-47', 'backup-2019']) {
    for (const edition of ['client', 'technical']) {
      const m = build(stateOf({ edition, pageSize: null }), { scenario });
      assert.ok(['A4', 'Letter'].includes(m.meta.pageSize), `${scenario} ${edition}: ${m.meta.pageSize}`);
      assert.ok(m.meta.paper && m.meta.paper.label, `${scenario} ${edition}: paper label`);
    }
  }
  const st = stateOf({ pageSize: null });
  const m = MODEL.build(snapshotOf('northwind', { now: NOW, loaded }), loaded, { countries: ['US', 'GB'] }, st, NOW, { msp: { name: 'Contoso IT' } });
  assert.equal(m.meta.pageSize, 'Letter');
  assert.equal(m.meta.paper.label, 'US Letter, from client country US');
});

test('L11 live shapes: Dunder (GB), Contoso (GB, IE) and Astro (AU) print A4 even for a US MSP; preview, PDF, issue agree', async () => {
  for (const [name, countries, frameworks] of [['dunder', ['GB'], ['ce', 'gdpr32', 'cis-ig1']], ['contoso', ['GB', 'IE'], ['ce', 'dora', 'gdpr32', 'cis-ig1']], ['astro', ['AU'], ['e8']]]) {
    const { ctx, prints } = ctxOf({ brand: { region: 'US' }, snapshot: liveSnapshot('sprawl-stale-printer') });   // the live D8 bug: the MSP's region won
    setCountries(ctx, countries);
    const v = create(ctx, { frameworks });
    assert.equal(v.model.meta.pageSize, 'A4', `${name}: the draft's model (report:create)`);
    assert.equal(R.handlers.open({ reportId: v.draft.id }, ctx).model.meta.pageSize, 'A4', `${name}: report:open`);
    assert.equal(v.model.meta.paper.label, `A4, from client country ${countries[0]}`);
    const pv = X.handlers.preview({ reportId: v.draft.id }, ctx);
    assert.deepEqual([pv.pageSize, pv.paper], ['A4', `A4, from client country ${countries[0]}`], name);
    assert.equal(X.handlers.preflight({ reportId: v.draft.id }, ctx).pageSize, 'A4');
    const r = await X.handlers.pdf({ reportId: v.draft.id }, ctx);
    assert.equal(r.pageSize, 'A4');
    assert.equal(prints[prints.length - 1].pageSize, 'A4');
    assert.match(prints[prints.length - 1].html, /size:\s*A4/, `${name}: @page A4`);
    await issue(ctx, v.draft.id);
    const rec = ctx.store.read(path.posix.join(R.versionDir(pin, v.draft.id, 1), 'version.json'));
    assert.equal(rec.pageSize, 'A4', `${name}: version.json`);
    assert.equal(R.storedModel(ctx, pin, v.draft.id, 1).meta.pageSize, 'A4', `${name}: issued model`);
    assert.equal(R.readDraft(ctx, pin, v.draft.id).pageSize, null, `${name}: the issued draft still follows the client`);
  }
});

test('L11: a US client prints Letter; the report\'s own choice and an export\'s choice win; no country falls back to Brand', async () => {
  const { ctx, prints } = ctxOf({ brand: { pageSize: 'A4', region: 'GB' } });
  setCountries(ctx, ['US', 'GB']);
  const v = create(ctx);
  assert.equal(X.handlers.preview({ reportId: v.draft.id }, ctx).pageSize, 'Letter');
  await X.handlers.pdf({ reportId: v.draft.id }, ctx);
  assert.equal(prints[prints.length - 1].pageSize, 'Letter');
  const a4 = await X.handlers.pdf({ reportId: v.draft.id, pageSize: 'A4' }, ctx);
  assert.equal(a4.pageSize, 'A4', 'the export\'s own choice');
  R.handlers.save({ reportId: v.draft.id, ops: [{ op: 'meta', pageSize: 'A4' }] }, ctx);
  const pv = X.handlers.preview({ reportId: v.draft.id }, ctx);
  assert.deepEqual([pv.pageSize, pv.paper], ['A4', 'A4, set for this report']);
  // No client country (profile "Not sure"): the MSP Brand default.
  const b = ctxOf({ brand: { pageSize: 'Letter' } });
  setCountries(b.ctx, 'unsure');
  const w = create(b.ctx);
  assert.deepEqual([w.model.meta.pageSize, w.model.meta.paper.source], ['Letter', 'msp']);
  const c = ctxOf({ settings: { region: 'CA' } });   // no Brand size; the settings region
  assert.equal(create(c.ctx).model.meta.pageSize, 'Letter');
});

test('L11 Builder: the cover editor shows the resolved paper ("A4, from client country GB") and the automatic option', async () => {
  const b = await bootBuilder({ frameworks: ['ce', 'gdpr32'] });
  setCountries(b.main.ctx, ['GB', 'US']);
  await b.open({ select: 'section:cover' });
  const sel = b.doc.getElementById('cvPage');
  assert.ok(sel, 'page size field');
  assert.equal(sel.value, '');
  assert.equal(sel.options[0].textContent, 'Automatic: A4, from client country GB');
  const hint = b.doc.getElementById(sel.getAttribute('aria-describedby'));
  assert.equal(hint.textContent, 'This report prints on A4, from client country GB.');
  await b.settle(12);
  const status = [...b.doc.querySelectorAll('p, span, div')].map(e => e.textContent).find(t => /Draft \(DRAFT watermark until issued\) · /.test(t) && t.length < 120);
  assert.match(status || '', /· A4, from client country GB$/, 'preview status names the paper');
});

// ---------- L8: CSVs are always count-only ----------
function namesOf(model) {
  const names = new Set();
  for (const c of Object.values(model.locked.checks)) for (const i of c.items || []) if (String(i.t).trim().length >= 3) names.add(String(i.t));
  return [...names];
}
test('L8: a draft set to Technical exports CSVs with none of the technical edition\'s item names; no names gate', async () => {
  for (const snapshot of [null, liveSnapshot('sprawl-stale-printer'), liveSnapshot('mfa-ad-no-field')]) {
    const { ctx, out } = ctxOf({ snapshot });
    const v = create(ctx, { frameworks: ['ce', 'cis-ig1', 'gdpr32'], edition: 'technical' });
    assert.equal(v.draft.edition, 'technical');
    // The technical edition of this very draft: the names the CSV must not carry.
    const tech = X.handlers.preview({ reportId: v.draft.id }, ctx);
    const techModel = R.handlers.open({ reportId: v.draft.id }, ctx).model;
    assert.equal(techModel.meta.edition, 'technical');
    const names = namesOf(techModel);
    assert.ok(names.length >= 5, `the technical edition names items (${names.length})`);
    assert.ok(names.some(n => tech.html.includes(n)), 'and prints them');
    for (const list of ['remediation', 'gaps']) {
      const r = await X.handlers.csv({ reportId: v.draft.id, list }, ctx);   // no confirmNames: none needed
      const bytes = fs.readFileSync(path.join(out, r.name), 'utf8');
      const leaked = names.filter(n => bytes.includes(n));
      assert.deepEqual(leaked, [], `${list} CSV carries names`);
      assert.doesNotMatch(r.name, /technical/, 'a client-edition file name');
      assert.equal(logOf(ctx).at(-1).edition, 'client', 'logged as the client edition');
    }
  }
});

test('L8: an issued technical version\'s CSV is count-only too; its PDF and HTML stay technical', async () => {
  const { ctx, out } = ctxOf({ snapshot: liveSnapshot('sprawl-stale-printer') });
  const v = create(ctx, { frameworks: ['ce', 'cis-ig1'], edition: 'technical' });
  await issue(ctx, v.draft.id);
  const stored = R.storedModel(ctx, pin, v.draft.id, 1);
  assert.equal(stored.meta.edition, 'technical');
  const names = namesOf(stored);
  assert.ok(names.length >= 5);
  for (const list of ['remediation', 'gaps']) {
    const r = await X.handlers.csv({ reportId: v.draft.id, list }, ctx);
    const bytes = fs.readFileSync(path.join(out, r.name), 'utf8');
    assert.deepEqual(names.filter(n => bytes.includes(n)), [], `${list}`);
  }
  // csv.js on its own: a technical model in, count-only out, input untouched.
  const before = JSON.stringify(stored);
  const csv = CSV.remediationCsv(stored) + CSV.gapCsv(stored);
  assert.deepEqual(names.filter(n => csv.includes(n)), []);
  assert.equal(JSON.stringify(stored), before);
  assert.equal(CSV.countOnly(stored).meta.edition, 'client');
  // The live shape (Contoso, technical): the engine's own fix sentence listed hosts, "Deploy the EDR sensor to
  // CN-APP01, …". Recreated with synthetic hostnames on a finding's check: the CSV still carries none of them.
  const key = stored.sections.find(s => s.id === 'findings').checks[0].key;
  const hosts = names.slice(0, 5);
  const live = JSON.parse(JSON.stringify(stored));
  live.locked.checks[key].fix = `Deploy the EDR sensor to ${hosts.join(', ')}`;
  live.locked.checks[key].evidence = `Missing on ${hosts.join(', ')}`;
  const liveCsv = CSV.remediationCsv(live) + CSV.gapCsv(live);
  assert.deepEqual(hosts.filter(n => liveCsv.includes(n)), [], 'a technical fix sentence listing hosts never reaches the CSV');
  assert.match(liveCsv, new RegExp(require('../src/main/report/editions').fixOf(live.locked.checks[key]).slice(0, 30).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'the count-only fix is printed instead');
  const h = await X.handlers.html({ reportId: v.draft.id, confirmNames: true }, ctx);
  assert.ok(names.some(n => fs.readFileSync(path.join(out, h.name), 'utf8').includes(n)), 'the HTML is the issued technical file');
});

// ---------- L12 (HTML half): compact cover by framework count; personal-data notice above the coverage list ----------
test('L12: 3+ frameworks get the compact cover; the personal-data notice sits above the coverage list', () => {
  for (const [frameworks, compact] of [[['ce'], false], [['ce', 'gdpr32'], false], [['ce', 'gdpr32', 'cis-ig1'], true], [['ce-plus', 'gdpr32', 'cis-ig1', 'iso'], true]]) {
    const m = build(stateOf({ frameworks, edition: 'technical', clientName: 'Northwind Demo Regional Health and Community Services Partnership Ltd' }), { purpose: 'export' });
    const d = new JSDOM(RENDER.renderHtml(m, { fonts: false })).window.document;
    const cover = d.querySelector('.rpt-cover');
    assert.equal(cover.classList.contains('rpt-cover--compact'), compact, frameworks.join(','));
    assert.ok(cover.classList.contains(`rpt-cover--fw${frameworks.length}`));
    const warn = cover.querySelector('.rpt-warn'), list = cover.querySelector('.rpt-coverage');
    assert.ok(warn && /This file names/.test(warn.textContent));
    assert.ok(warn.compareDocumentPosition(list) & 4, 'notice before the coverage list');   // DOCUMENT_POSITION_FOLLOWING
    assert.equal(list.querySelectorAll('li').length, frameworks.length, 'every coverage line still prints');
    assert.ok(cover.querySelector('.rpt-notcert'), '"Not a certification" still prints');
  }
  const css = fs.readFileSync(path.join(__dirname, '../src/main/report/report.css'), 'utf8');
  assert.match(css, /\.rpt-cover--compact \.rpt-coverage\{[^}]*grid-template-columns:1fr 1fr/, '2-column coverage list from 3 frameworks');
  assert.doesNotMatch(css, /\.rpt-cover[^{]*\{[^}]*(display:none|overflow:hidden)/, 'nothing on the cover is hidden to make it fit');
});
