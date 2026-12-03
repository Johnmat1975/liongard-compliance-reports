// Evidence annex (3 Dec 2026): every item each check evaluated, pass and fail, with the value read. Capture
// (report/annex.js, kept with the snapshot), output (render-annex.js) and the annex:status / annex:export handlers over
// the synthetic Northwind client.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { tempDir, fakeSafeStorage } = require('./helpers/fake-electron');
const { createStore } = require('../src/main/store');
const { createJobs } = require('../src/main/ipc/conn');
const D = require('../src/main/ipc/data');
const R = require('../src/main/ipc/report');
const AI = require('../src/main/ipc/annex');
const IPC = require('../src/main/ipc/handle');
const SNAP = require('../src/main/report/snapshot');
const MODEL = require('../src/main/report/model');
const ANNEX = require('../src/main/report/annex');
const RA = require('../src/main/report/render-annex');
const I18N = require('../src/main/report/i18n');
const loader = require('../src/main/report/loader');
const { snapshotOf, SCENARIOS } = require('./helpers/scenarios');

const NOW = '2026-11-30T10:00:00.000Z';
const loaded = loader.loadDefault();
const key = i => `${i.t}`.trim().toLowerCase();

test('annex capture: every scored check lists its whole population, adding up to the engine’s own count, in every scenario', () => {
  for (const name of SCENARIOS) {
    const s = snapshotOf(name, { now: NOW, loaded });
    assert.deepEqual(SNAP.check(s), [], `${name}: the snapshot with its annex is valid`);
    assert.ok(s.annex && s.annex.v === ANNEX.VERSION, `${name}: annex kept`);
    for (const c of s.checks) {
      const a = s.annex.checks[c.key];
      if (c.unread || c.status === 'none') { assert.equal(a, undefined, `${name} ${c.key}: no list without evidence`); continue; }
      assert.ok(a, `${name} ${c.key}: a scored check has a list`);
      assert.notEqual(a.agree, false, `${name} ${c.key}: the list adds up to pop ${JSON.stringify(c.pop)}`);
      // Every exception the engine names is in the list as FAIL or NO EVIDENCE, never as a pass.
      const byName = new Map(a.rows.map(r => [key(r), r]));
      for (const i of c.items) {
        const r = byName.get(key(i));
        assert.ok(r, `${name} ${c.key}: ${i.t} is listed`);
        assert.notEqual(r.r, 'pass', `${name} ${c.key}: ${i.t} is not a pass`);
      }
      // And nothing the list fails is missing from the engine's exceptions (device and account checks).
      if (!['evidence', 'boundary', 'dmarc', 'backup', 'training'].includes(c.key)) {
        const engine = new Set(c.items.map(key));
        for (const r of a.rows.filter(x => x.r === 'fail')) assert.ok(engine.has(key(r)), `${name} ${c.key}: ${r.t} fails in the engine too`);
      }
    }
  }
  // A pull with no annex (collected before it existed) is still a valid snapshot.
  const old = snapshotOf('northwind', { now: NOW, loaded });
  delete old.annex;
  assert.deepEqual(SNAP.check(old), []);
  assert.deepEqual(ANNEX.check({ v: 1, checks: { x: { rows: [{ t: 'a', r: 'maybe', val: [] }] } } }), ['annex.x.rows']);
});

function modelOf(s, frameworks = ['ce', 'gdpr32'], language = 'en-GB') {
  const EDITS = require('../src/main/report/edits');
  const draft = { ...EDITS.newDraft({ id: '0f0e0d0c-0b0a-4908-8706-050403020100', instance: 'synth', envId: 9001, clientName: 'Northwind Demo', frameworks, language, edition: 'technical', clock: new Date(NOW), author: 'Pat' }, loaded), snapshotId: s.id };
  return MODEL.build(s, loaded, null, { draft, register: EDITS.newRegister({ instance: 'synth', envId: 9001 }) }, new Date(NOW), { msp: { name: 'Contoso IT' }, purpose: 'export' });
}

test('annex output: every report language, names on every page, NO EVIDENCE never a pass, CSV safe, same hash whatever the language', () => {
  const s = snapshotOf('northwind', { now: NOW, loaded });
  const hashes = new Set();
  for (const language of ['en-GB', ...I18N.available().filter(c => c !== 'en')]) {
    const m = modelOf(s, ['ce', 'gdpr32'], language);
    for (const f of m.locked.frameworks) {
      const view = ANNEX.viewOf(m, s, f.id);
      assert.equal(view.missing, false);
      const doc = { view, hash: ANNEX.hashOf(view), client: 'Northwind Demo', msp: 'Contoso IT', report: { title: 'CE report', version: 1, draft: true }, language, pageSize: 'A4' };
      if (f.id === 'ce') hashes.add(doc.hash);
      const html = RA.renderAnnex(doc, { fonts: false });
      assert.match(html, /<html lang=/);
      assert.doesNotMatch(html, /\{[a-zA-Z]+\}/, `${language}: unfilled token`);
      assert.ok(html.includes(doc.hash), `${language}: the hash is printed`);
      assert.ok(RA.annexFooter(doc).includes(doc.hash.slice(0, 16)), `${language}: the footer carries the hash`);
      if (f.id === 'ce') {
        const passing = view.checks.flatMap(c => c.rows).filter(r => r.r === 'pass');
        assert.ok(passing.length > 0, 'passing items are listed, not only exceptions');
        assert.ok(html.includes(passing[0].t.replace(/&/g, '&amp;')), `${language}: a passing item is named`);
      }
    }
    const csv = RA.annexCsv(m.locked.frameworks.map(f => { const view = ANNEX.viewOf(m, s, f.id); return { view, hash: ANNEX.hashOf(view), client: 'Northwind Demo', language }; }));
    assert.ok(csv.split('\r\n').length > 20, `${language}: one CSV row per item`);
    assert.doesNotMatch(csv, /(^|,)[=+@]/m, `${language}: no formula cells`);
  }
  assert.equal(hashes.size, 1, 'the annex hash does not depend on the language');
  // Only Liongard-tested controls are indexed; the others are listed as outside Liongard's view.
  const m = modelOf(s, ['ce']);
  const v = ANNEX.viewOf(m, s, 'ce');
  assert.ok(v.controls.length > 0 && v.outside.length > 0);
  assert.ok(v.controls.every(c => ['full', 'partial'].includes(c.rating)));
  // A pull without an annex says so instead of printing empty lists.
  const old = { ...s }; delete old.annex;
  assert.equal(ANNEX.viewOf(m, old, 'ce').missing, true);
});

function ctxOf() {
  let settings = { instance: 'synth', env: { ID: 9001, Name: 'Northwind Demo' } };
  const ctx = {
    store: createStore(tempDir()), safeStorage: fakeSafeStorage(),
    settings: () => ({ ...settings }), saveSettings: p => { settings = { ...settings, ...p }; return { ...settings }; },
    now: () => new Date(NOW), jobs: createJobs({ tickMs: 5 }), packs: () => loaded,
    brand: () => ({ name: 'Contoso IT', preparedBy: { name: 'Pat Preparer' } }),
    on: () => {}, emit: async () => {},
  };
  D.setup(ctx);
  return ctx;
}

test('annex:status and annex:export: names confirmed first, one file per framework, CSV with every row, logged; old pulls refused with the reason', async () => {
  const seen = [];
  AI.register(ch => seen.push(ch), {});
  assert.deepEqual(seen.sort(), ['annex:export', 'annex:status']);
  for (const ch of seen) assert.ok(IPC.CHANNELS.includes(ch));

  const ctx = ctxOf();
  const s = snapshotOf('northwind', { now: NOW, loaded });
  SNAP.save(ctx.store, s);
  const v = R.handlers.create({ frameworks: ['ce', 'gdpr32'], language: 'fr' }, ctx);
  const reportId = v.draft.id;
  const st = AI.handlers.status({ reportId }, ctx);
  assert.equal(st.available, true);
  assert.equal(st.frameworks.length, 2);
  assert.ok(st.rows > 50);
  assert.match(st.names.warning, /names people/);

  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'lgcr-annex-'));
  ctx.qa = k => (k === 'LGCR_EXPORT_DIR' ? out : undefined);
  await assert.rejects(AI.handlers.export({ reportId, format: 'html' }, ctx), /confirm/);
  const h = await AI.handlers.export({ reportId, format: 'html', confirmNames: true }, ctx);
  assert.equal(h.folder, true);
  assert.equal(h.files.length, 2);
  for (const f of h.files) {
    const html = fs.readFileSync(path.join(out, f.name), 'utf8');
    assert.match(html, /lang="fr/);
    assert.ok(html.includes(f.annexSha256));
    assert.match(f.name, /-annex-.*-DRAFT\.html$/);
  }
  const c = await AI.handlers.export({ reportId, format: 'csv', confirmNames: true }, ctx);
  const csv = fs.readFileSync(path.join(out, c.name), 'utf8');
  assert.equal(csv.trim().split('\r\n').length - 1, st.rows, 'every row of every framework');
  const log = ctx.store.read(path.posix.join('clients', 'synth', '9001', 'exports-log.json'), null);
  assert.ok(log.entries.filter(e => e.edition === 'annex').length >= 3);

  // A report on a pull from before the annex: refused, with the reason.
  const old = { ...s, id: 'older-pull-no-annex', pulledOn: '2026-11-29T10:00:00.000Z', finishedOn: '2026-11-29T10:00:00.000Z' };
  delete old.annex;
  SNAP.save(ctx.store, old);
  ctx.store.write(R.draftFile({ instance: 'synth', envId: 9001 }, reportId), { ...R.readDraft(ctx, { instance: 'synth', envId: 9001 }, reportId), snapshotId: old.id });
  const st2 = AI.handlers.status({ reportId }, ctx);
  assert.equal(st2.available, false);
  assert.equal(st2.reason, 'beforeAnnex');
  await assert.rejects(AI.handlers.export({ reportId, format: 'csv', confirmNames: true }, ctx), /before the evidence annex existed/);
  fs.rmSync(out, { recursive: true, force: true });
});
