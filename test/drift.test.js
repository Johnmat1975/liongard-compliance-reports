// Drift report (3 Dec 2026): what changed since the last report. Engine (report/drift.js), output (render-drift.js)
// and the drift:get / drift:export handlers over a synthetic client with two pulls.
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
const DI = require('../src/main/ipc/drift');
const IPC = require('../src/main/ipc/handle');
const SNAP = require('../src/main/report/snapshot');
const MODEL = require('../src/main/report/model');
const DRIFT = require('../src/main/report/drift');
const RD = require('../src/main/report/render-drift');
const I18N = require('../src/main/report/i18n');
const loader = require('../src/main/report/loader');
const { snapshotOf } = require('./helpers/scenarios');

const NOW = '2026-11-30T10:00:00.000Z', LATER = '2026-12-28T10:00:00.000Z';
const loaded = loader.loadDefault();
const clone = o => JSON.parse(JSON.stringify(o));
const prevSnap = () => snapshotOf('northwind', { now: NOW, loaded });
// The next pull: one admin newly without MFA, stale accounts now FAIL, backups now visible, one patch item fixed,
// one inspector gone and one failing.
function nextSnap(prev = prevSnap()) {
  const n = clone(prev);
  n.id = 'northwind-next-pull';
  n.pulledOn = n.finishedOn = LATER;
  const c = k => n.checks.find(x => x.key === k);
  c('privMfa').items.push({ kind: 'account', t: 'new.admin', d: 'no MFA' });
  c('stale').status = 'fail'; c('stale').items = [{ kind: 'account', t: 'old.user', d: '120 days' }];
  c('backup').status = 'pass'; c('backup').unread = false;
  c('patch').items.shift();
  n.sources[0].health = 'Failing';
  n.sources.pop();
  return n;
}

test('drift engine: worse, items, coverage and inspector changes, each in its own list; nothing claimed as fixed without evidence both times', () => {
  const p = prevSnap(), n = nextSnap(p);
  const d = DRIFT.drift(p, n);
  const kind = k => d.checks.find(x => x.key === k).kind;
  assert.equal(kind('stale'), 'worse');
  assert.equal(kind('privMfa'), 'items');
  assert.equal(kind('patch'), 'items');
  assert.equal(kind('backup'), 'seeNow', 'evidence appearing is coverage, not a fix');
  assert.deepEqual(d.checks.find(x => x.key === 'privMfa').newlyFailing.map(i => i.t), ['new.admin']);
  assert.equal(d.checks.find(x => x.key === 'patch').fixed.length, 1);
  assert.equal(d.checks.find(x => x.key === 'backup').fixed.length, 0);
  assert.equal(d.counts.sourcesRemoved, 1);
  assert.equal(d.counts.sourcesWorse, 1);
  assert.equal(d.days, 28);
  assert.equal(d.controls, null);
  assert.equal(d.engineChanged, false);
  assert.equal(DRIFT.drift(p, { ...n, engine: { ...n.engine, commit: 'other' } }).engineChanged, true, 'a different engine is flagged');
  // The reverse: lost sight is its own kind, never "worse".
  const back = DRIFT.drift(n, p);
  assert.equal(back.checks.find(x => x.key === 'backup').kind, 'lostSight');
  // Same pull twice: nothing changed.
  assert.equal(DRIFT.drift(p, clone(p)).counts.changes, 0);
});

test('drift output: renders in every report language; the client edition and CSV never name devices or accounts', () => {
  const p = prevSnap(), n = nextSnap(p);
  const d = DRIFT.drift(p, n);
  for (const language of ['en-GB', ...I18N.available().filter(c => c !== 'en')]) {
    for (const edition of ['client', 'technical']) {
      const view = { drift: d, client: 'Northwind Demo', msp: 'Contoso IT', preparedBy: 'Pat', baseline: { kind: 'issued', title: 'CE report', version: 1, issuedAt: '2026-11-30T10:00:00.000Z', label: 'CE report · version 1' }, language, edition, pageSize: 'A4' };
      const html = RD.renderDrift(view, { fonts: false });
      const csv = RD.driftCsv(view);
      assert.match(html, /<html lang=/);
      assert.doesNotMatch(html, /\{[a-zA-Z]+\}/, `${language}: unfilled token`);
      assert.equal(html.includes('new.admin'), edition === 'technical', `${language} ${edition}: names only in the technical edition`);
      assert.equal(csv.includes('new.admin'), edition === 'technical', `${language} ${edition} CSV`);
      assert.ok(RD.driftFooter(view).includes('pageNumber'));
    }
  }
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

test('drift:get: no pulls, one pull, then the last issued report against the newest pull, with the framework change set', async () => {
  const seen = [];
  DI.register(ch => seen.push(ch), {});
  assert.deepEqual(seen.sort(), ['drift:export', 'drift:get']);
  for (const ch of seen) assert.ok(IPC.CHANNELS.includes(ch));

  const ctx = ctxOf();
  assert.equal(DI.handlers.get({}, ctx).reason, 'noEvidence');
  const p = prevSnap();
  SNAP.save(ctx.store, p);
  assert.equal(DI.handlers.get({}, ctx).reason, 'onePull');

  // Issue a report on the first pull (as report-ipc.test.js does).
  const v = R.handlers.create({ frameworks: ['ce', 'gdpr32'], language: 'fr' }, ctx);
  const pin = { instance: 'synth', envId: 9001 };
  const model = MODEL.build(p, loaded, null, { draft: { ...v.draft, state: 'issued' }, register: v.register }, new Date(NOW), { msp: { name: 'Contoso IT' }, purpose: 'export' });
  ctx.store.write(path.posix.join(R.versionDir(pin, v.draft.id, 1), 'model.json'), model);
  ctx.store.write(path.posix.join(R.versionDir(pin, v.draft.id, 1), 'version.json'), { issuedAt: NOW, snapshotId: p.id });
  ctx.store.write(R.draftFile(pin, v.draft.id), { ...v.draft, state: 'issued', snapshotId: p.id });
  // Only the report's own pull: nothing newer.
  SNAP.save(ctx.store, { ...clone(p), id: 'older-pull', pulledOn: '2026-11-01T10:00:00.000Z', finishedOn: '2026-11-01T10:00:00.000Z' });
  assert.equal(DI.handlers.get({}, ctx).reason, 'noNewEvidence');

  SNAP.save(ctx.store, nextSnap(p));
  const g = DI.handlers.get({}, ctx);
  assert.equal(g.reason, null);
  assert.equal(g.baseline.kind, 'issued');
  assert.equal(g.baseline.id, `v:${v.draft.id}:1`);
  assert.equal(g.current.snapshotId, 'northwind-next-pull');
  assert.equal(g.language, 'fr', 'the drift report follows the last report’s language');
  assert.ok(g.drift.controls, 'a report baseline brings its framework change set');
  assert.ok(g.drift.controls.counts.real >= 1, 'stale accounts FAIL is a real change in CE');
  assert.equal(g.draft, undefined, 'internal fields stay in main');
  // Another baseline: the oldest pull (no framework view).
  const h = DI.handlers.get({ baseline: 's:older-pull' }, ctx);
  assert.equal(h.baseline.kind, 'pull');
  assert.equal(h.drift.controls, null);
  assert.throws(() => DI.handlers.get({ baseline: 's:gone' }, ctx), /no longer on this computer/);

  // Export: the technical edition needs the names confirmed; HTML and CSV are written where QA points.
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'lgcr-drift-'));
  ctx.qa = k => (k === 'LGCR_EXPORT_DIR' ? out : undefined);
  await assert.rejects(DI.handlers.export({ format: 'html', edition: 'technical' }, ctx), /confirm/);
  const r1 = await DI.handlers.export({ format: 'html', edition: 'client' }, ctx);
  const r2 = await DI.handlers.export({ format: 'csv', edition: 'technical', confirmNames: true }, ctx);
  const html = fs.readFileSync(r1.file, 'utf8');
  assert.match(html, /lang="fr/);
  assert.ok(!html.includes('new.admin'));
  assert.ok(fs.readFileSync(r2.file, 'utf8').includes('new.admin'));
  fs.rmSync(out, { recursive: true, force: true });
});
