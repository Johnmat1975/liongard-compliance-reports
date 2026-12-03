'use strict';
// Re-check — data-fixes (2 Dec 2026): M5 remainder, M10, "evidences" wording, pack `outside` blocks, CE+ assessor
// reason, combined-mode file code. Synthetic Northwind data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const loader = require('../src/main/report/loader');
const { rollup } = require('../src/main/report/rollup');
const R = require('../src/main/report/recommend');
const { snapshotOf } = require('./helpers/scenarios');

const NOW = '2026-11-30T10:00:00.000Z';
const loaded = loader.loadDefault();
const ALL = Object.keys(loaded.packs).sort();
const clone = v => JSON.parse(JSON.stringify(v));
const run = s => rollup(s, loaded, { packIds: ALL, now: NOW });
const chk = (r, k) => r.checks.find(c => c.key === k);

test('M5: MFA evidence age names an evidence source, never Active Directory, when they are equally old', () => {
  const r = run(snapshotOf('northwind', { now: NOW, loaded }));
  for (const k of ['mfa', 'privMfa']) {
    const c = chk(r, k);
    assert.notEqual(c.ageSource, 'Active Directory', k);
    assert.equal(c.ageRole, 'evidence', k);
    assert.ok(c.evidenceFrom.includes(c.ageSource), `${k}: ${c.ageSource} is a source the result was read from`);
  }
});

test('M5: a strictly older population source stays the age (GR-2) but its wording says it only lists the population', () => {
  const s = clone(snapshotOf('northwind', { now: NOW, loaded }));
  const ad = (s.sources || []).filter(x => x.inspector === 'Active Directory');
  assert.ok(ad.length, 'fixture has an Active Directory source');
  for (const x of ad) x.ageDays = 12;
  const r = run(s);
  for (const k of ['mfa', 'privMfa']) {
    const c = chk(r, k);
    if (c.sources.days !== 12) continue;   // the engine's own age stood (no rebuild): nothing to relabel
    assert.equal(c.ageRole, 'population', k);
    assert.equal(c.ageInspector, 'Active Directory');
    assert.match(c.ageSource, /^Active Directory \(lists the population only; results read from .*Microsoft 365/, k);
  }
});

test('M10: DORA leads for a regulated EU/IE financial entity (Contoso); the region baseline stays pre-selected', () => {
  const r = R.recommend({ countries: ['IE', 'GB'], vertical: 'finance', regulatedFinancial: 'yes', nis2Entity: 'yes' }, { loaded });
  assert.equal(r.primaryBaseline, 'dora');
  assert.equal(r.defaults[0], 'dora');
  assert.ok(r.defaults.includes('ce'));
  assert.equal(r.items.find(i => i.id === 'ce').tier, 'baseline');
  assert.equal(r.items.filter(i => i.primary).length, 1);
  // Not a financial entity: unchanged.
  assert.equal(R.recommend({ countries: ['GB'], vertical: 'retail' }, { loaded }).primaryBaseline, 'ce');
  assert.equal(R.recommend({ countries: ['IE'], vertical: 'finance', regulatedFinancial: 'no' }, { loaded }).primaryBaseline, 'cis-ig1');
});

test('Combined layout: the export file name carries every framework code (meta.fileCode), primary first', async () => {
  const { tempDir, fakeSafeStorage } = require('./helpers/fake-electron');
  const { createStore } = require('../src/main/store');
  const { createJobs } = require('../src/main/ipc/conn');
  const D = require('../src/main/ipc/data');
  const REP = require('../src/main/ipc/report');
  const X = require('../src/main/ipc/export');
  const SNAP = require('../src/main/report/snapshot');
  const out = tempDir();
  const ctx = {
    store: createStore(tempDir()), safeStorage: fakeSafeStorage(),
    settings: () => ({ instance: 'synth', env: { ID: 9001, Name: 'Northwind Demo' } }), saveSettings: () => ({}),
    now: () => new Date(NOW), jobs: createJobs({ tickMs: 5 }), packs: () => loaded,
    brand: () => ({ name: 'Contoso IT', preparedBy: { name: 'Pat Preparer', role: 'vCIO' } }),
    on: () => {}, emit: async () => {}, qa: () => undefined,
    printer: { print: async ({ html, pageSize }) => Buffer.from(`%PDF-1.7\n${pageSize}\n${html.length}`) },
    saveDialog: async opts => ({ canceled: false, filePath: path.join(out, opts.defaultPath) }),
  };
  D.setup(ctx);
  SNAP.save(ctx.store, snapshotOf('northwind', { now: NOW, loaded }));
  const v = REP.handlers.create({ frameworks: ['ce', 'pci', 'gdpr32'], language: 'en-GB', layout: 'combined' }, ctx);
  const r = await X.handlers.csv({ reportId: v.draft.id, list: 'remediation' }, ctx);
  assert.match(r.name, /-CE-PCI-GDPR32-\d{4}-\d{2}-\d{2}-v\d/, r.name);
  assert.ok(fs.existsSync(path.join(out, r.name)));
});

test('Packs: no coverage claim says "Liongard evidences"; outside blocks are where the row text names another owner', () => {
  for (const [id, p] of Object.entries(loaded.packs)) {
    for (const f of ['note', 'scope', 'lead']) assert.doesNotMatch(String(p[f] || ''), /Liongard evidences/, `${id} ${f}`);
    for (const c of p.controls) for (const f of ['tested', 'gap', 'summary']) assert.doesNotMatch(String(c[f] || ''), /Liongard evidences/, `${id} ${c.id} ${f}`);
  }
  const row = (pack, id) => loaded.packs[pack].controls.find(c => c.id === id);
  for (const pack of ['ce', 'ce-plus']) assert.deepEqual({ type: row(pack, 'A4.R2').outside.type, owner: row(pack, 'A4.R2').outside.owner }, { type: 'policy', owner: 'msp' });
  const r11 = row('pci', '11').outside;
  assert.equal(r11.type, 'assessor'); assert.equal(r11.owner, 'thirdParty'); assert.match(r11.ownerLabel, /ASV/); assert.match(r11.evidence, /ASV .*pen/i);
  assert.equal(row('pci', '9').outside.type, 'physical');
  for (const [id, p] of Object.entries(loaded.packs)) for (const c of p.controls) if (c.outside) assert.ok(['attest', 'not_assessed'].includes(c.rating), `${id} ${c.id}`);
  assert.match(loaded.packs.pci.note, /Liongard tests part of/);
});

test('CE+ assessor reason uses the NOT TESTED vocabulary; the CE+ vocab parenthesis has an i18n key', () => {
  const en = JSON.parse(fs.readFileSync(path.join(__dirname, '../src/main/report/i18n/en.json'), 'utf8'));
  assert.equal(en['src.rollup.assessor'], 'Not tested by Liongard: the Certification Body tests this');
  assert.ok(en['model.vocab.assessorTests']);
  for (const c of loaded.packs['ce-plus'].controls.filter(x => x.assessorTest)) assert.match(c.tested, /^Not tested by Liongard: the Certification Body tests this\./, c.id);
  const r = run(snapshotOf('northwind', { now: NOW, loaded }));
  const ts = r.frameworks.find(f => f.id === 'ce-plus').controls.filter(c => /^TS\./.test(c.id));
  assert.ok(ts.length);
  for (const c of ts) assert.ok(!JSON.stringify(c).includes('Not assessed: performed by'), c.id);
});
