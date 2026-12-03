// Framework recommender (AC-05), coverage preview (AC-06) and the profile IPC handlers (WP5).
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const L = require('../src/main/report/loader');
const R = require('../src/main/report/recommend');
const P = require('../src/main/ipc/profile');
const { createStore } = require('../src/main/store');

const loaded = L.loadPacks();
// A full profile with every answer given; each golden overrides what it is about.
const BASE = { countries: ['GB'], vertical: 'general', size: 'small', cards: 'no', insurance: 'no', certifications: ['none'],
  nis2Entity: 'no', regulatedFinancial: 'no', publicSectorSupplier: 'no', usFederalSupplier: 'no' };
const rec = (p, caps) => R.recommend({ ...BASE, ...p }, { loaded, capabilities: caps });
const tierOf = (r, id) => (r.items.find(i => i.id === id) || {}).tier;
const item = (r, id) => r.items.find(i => i.id === id);
const ids = (r, tier) => r.tiers[tier].map(i => i.id);

// ---------- AC-05 goldens ----------
test('AC-05: {US, Healthcare} recommends HIPAA ("Healthcare in the US") plus the CIS and CSF baselines', () => {
  const r = rec({ countries: ['US'], vertical: 'healthcare', size: 'medium' });
  assert.deepEqual(ids(r, 'baseline'), ['cis-ig1', 'csf']);
  assert.equal(r.primaryBaseline, 'cis-ig1');
  assert.equal(item(r, 'csf').alongside, true);
  assert.deepEqual(ids(r, 'required'), ['hipaa']);
  assert.equal(item(r, 'hipaa').because, 'Healthcare in the US.');
  assert.deepEqual(ids(r, 'possible'), []);
  assert.equal(tierOf(r, 'gdpr32'), 'notApplicable');
  assert.equal(tierOf(r, 'ce'), 'notApplicable');
});

test('AC-05: {IE, Finance} recommends DORA, GDPR 32 and CIS; NIS2 is covered by DORA (L13, owner decision Q6)', () => {
  const r = rec({ countries: ['IE'], vertical: 'finance', size: 'medium', nis2Entity: 'unsure', regulatedFinancial: 'yes' });
  // M10: DORA leads for an EU financial entity; CIS stays the pre-selected Baseline.
  assert.equal(r.primaryBaseline, 'dora');
  assert.equal(tierOf(r, 'cis-ig1'), 'baseline');
  assert.deepEqual(r.regions, ['EU']);
  for (const id of ['dora', 'gdpr32']) assert.equal(tierOf(r, id), 'required', id);
  // L13: a confirmed DORA financial entity: NIS2 Article 21 gives way to DORA (NIS2 Art 4); the MSP can still tick it.
  assert.equal(tierOf(r, 'nis2'), 'notApplicable');
  assert.equal(item(r, 'nis2').because, 'Covered by DORA for this entity (NIS2 Art 4).');
  assert.equal(item(r, 'nis2').coveredBy, 'dora');
  // L13: no "Confirm" once the tier is settled; the MSP's Yes is named as their answer.
  assert.equal(item(r, 'dora').confirm, null);
  assert.match(item(r, 'dora').because, /^You said the client is a regulated financial entity/);
  // GDPR 32 is WP7's pack: shipped, so it is ready with no availability label.
  assert.equal(item(r, 'gdpr32').availability, 'ready');
  assert.equal(item(r, 'gdpr32').availabilityLabel, null);
  assert.equal(tierOf(r, 'iso'), 'recommended');
});

test('AC-05: {IE, Finance} with only the two answers still recommends DORA and asks to confirm NIS2', () => {
  const r = R.recommend({ countries: ['IE'], vertical: 'finance' }, { loaded });
  assert.equal(tierOf(r, 'dora'), 'required');
  assert.equal(tierOf(r, 'gdpr32'), 'required');
  assert.ok(['required', 'possible'].includes(tierOf(r, 'nis2')));
  assert.match(item(r, 'nis2').confirm, /^Confirm: /);
  assert.equal(r.primaryBaseline, 'dora', 'M10: the DORA rule is definitely true (vertical finance in the EU), so it leads');
});

test('AC-05: {UK, Retail, takes cards} recommends CE, PCI and GDPR 32', () => {
  const r = rec({ countries: ['GB'], vertical: 'retail', cards: 'yes' });
  assert.deepEqual(ids(r, 'baseline'), ['ce']);
  assert.equal(r.primaryBaseline, 'ce');
  assert.equal(tierOf(r, 'pci'), 'required');
  assert.equal(item(r, 'pci').because, 'Takes card payments.');
  assert.equal(tierOf(r, 'gdpr32'), 'required');
  assert.equal(tierOf(r, 'ce-plus'), 'recommended');
  assert.equal(item(r, 'ce-plus').availability, 'ready');   // WP7
  assert.equal(tierOf(r, 'cis-ig1'), 'notApplicable');
});

test('AC-05: "Not sure" on cards puts PCI under Possibly applies, with a Confirm question', () => {
  const r = rec({ countries: ['GB'], vertical: 'retail', cards: 'unsure' });
  assert.equal(tierOf(r, 'pci'), 'possible');
  assert.equal(item(r, 'pci').tierLabel, 'Possibly applies: confirm');
  assert.deepEqual(item(r, 'pci').unsure, ['cards']);
  assert.equal(item(r, 'pci').confirm, 'Confirm: takes card payments?');
  assert.equal(tierOf(rec({ countries: ['GB'], vertical: 'retail', cards: 'no' }), 'pci'), 'notApplicable');
});

test('AC-05: each recommendation shows its reason, and every framework appears in exactly one tier', () => {
  const profiles = [
    { countries: ['US'], vertical: 'healthcare' }, { countries: ['IE'], vertical: 'finance' }, { countries: ['GB'], vertical: 'retail', cards: 'yes' },
    { countries: ['AU'], vertical: 'publicSector' }, { countries: ['ZA'], vertical: 'legal', insurance: 'yes' }, { countries: ['NZ'] },
    { countries: 'unsure' }, {}, { countries: ['GB', 'US', 'DE'], vertical: 'defence', certifications: ['soc2', 'iso27001'], usFederalSupplier: 'yes' },
  ];
  const v01 = loaded.recommend.frameworks.filter(f => f.pack).map(f => f.id);
  for (const p of profiles) {
    for (const r of [rec(p), R.recommend(p, { loaded })]) {
      const all = R.TIERS.flatMap(t => r.tiers[t].map(i => i.id));
      assert.equal(new Set(all).size, all.length, `${JSON.stringify(p)}: a framework is in two tiers`);
      for (const id of v01) assert.ok(all.includes(id), `${JSON.stringify(p)}: ${id} is missing (never left out silently)`);
      for (const i of r.items) assert.ok(i.because && i.because.length > 5, `${i.id} has a reason`);
      for (const i of r.tiers.possible) assert.match(i.confirm, /^Confirm: /);
      assert.equal(r.items.filter(i => i.primary).length, 1, 'exactly one primary baseline');
      const lead = r.items.find(i => i.primary);
      assert.ok(lead.tier === 'baseline' || loaded.recommend.rules.some(x => x.leads && x.framework === lead.id), 'the primary is a baseline or a leading framework (M10)');
    }
  }
});

test('recommender: regions UK, EU (Ireland named), US, AU, ZA and Other; Other and "Not sure" fall back to the CIS baseline', () => {
  assert.equal(rec({ countries: ['AU'] }).primaryBaseline, 'e8');
  assert.equal(tierOf(rec({ countries: ['ZA'] }), 'popia'), 'required');
  assert.equal(rec({ countries: ['NZ'] }).primaryBaseline, 'cis-ig1');
  assert.deepEqual(rec({ countries: ['OTHER'] }).regions, ['Other']);
  assert.ok(loaded.recommend.countries.some(c => c.code === 'IE' && c.label === 'Ireland'));
  const unsure = R.recommend({ countries: 'unsure' }, { loaded });
  assert.equal(unsure.primaryBaseline, 'cis-ig1');
  assert.match(item(unsure, 'cis-ig1').because, /No region confirmed/);
  assert.equal(tierOf(unsure, 'ce'), 'possible');
  assert.equal(tierOf(unsure, 'gdpr32'), 'possible');
});

test('recommender: a definite "No" excludes NIS2 and DORA with the answer as the reason', () => {
  const r = rec({ countries: ['FR'], vertical: 'healthcare', size: 'large', nis2Entity: 'no', regulatedFinancial: 'no' });
  assert.equal(tierOf(r, 'nis2'), 'notApplicable');
  assert.match(item(r, 'nis2').because, /^You answered No to: .*NIS2/);
  assert.equal(tierOf(rec({ countries: ['FR'], vertical: 'general', nis2Entity: 'yes' }), 'nis2'), 'required');
});

test('recommender: insurance, certifications and planned frameworks', () => {
  const r = rec({ countries: ['US'], vertical: 'finance', insurance: 'yes', certifications: ['soc2'], usFederalSupplier: 'yes' });
  assert.equal(tierOf(r, 'ins'), 'recommended');
  assert.equal(item(r, 'soc2').availabilityLabel, 'Not available yet: SOC 2 readiness');
  assert.equal(item(r, 'cmmc-l1').tier, 'required');
  assert.equal(item(r, 'glba').availability, 'not-yet');
  // A planned framework the profile doesn't point to is left out rather than listed as not applicable.
  assert.equal(item(rec({ countries: ['GB'] }), 'soc2'), undefined);
});

test('recommender: profile validation refuses bad answers and stores "Not sure" for missing ones', () => {
  const p = R.normaliseProfile({ countries: ['gb', 'GB'] }, loaded.recommend);
  assert.deepEqual(p.countries, ['GB']);
  assert.equal(p.cards, 'unsure');
  assert.equal(p.certifications, 'unsure');
  assert.deepEqual(R.normaliseProfile({ certifications: ['none', 'ce'] }, loaded.recommend).certifications, ['ce']);
  for (const badP of [{ cards: 'maybe' }, { vertical: 'mining' }, { countries: ['GBR'] }, { countries: 'GB' }, { extra: 1 }, [], 'x', { certifications: ['pci'] }])
    assert.throws(() => R.normaliseProfile(badP, loaded.recommend), undefined, JSON.stringify(badP));
});

test('recommender: the rules are data only (no code, no eval) and every rule names a known framework', () => {
  const src = fs.readFileSync(path.join(__dirname, '../src/main/report/recommend.js'), 'utf8');
  assert.doesNotMatch(src, /\beval\s*\(|new Function|require\(['"]vm['"]\)/);
  const known = new Set(loaded.recommend.frameworks.map(f => f.id));
  for (const rule of loaded.recommend.rules) assert.ok(known.has(rule.framework), rule.framework);
  for (const f of loaded.recommend.frameworks) if (f.pack) assert.ok(f.notApplicable, `${f.id} has a not-applicable reason`);
  assert.throws(() => R.evaluate({ exec: 'x' }, { profile: {}, regions: [] }), /Unknown condition/);
});

// ---------- AC-06 coverage preview ----------
test('AC-06: N counts only full or partial rows whose capability the client has', () => {
  const idx = loaded.commonIndex, settings = loaded.recommend.coverage;
  for (const pack of Object.values(loaded.packs)) {
    const none = R.coveragePreview(pack, [], { commonIndex: idx, settings });
    assert.equal(none.n, 0, `${pack.id}: no capabilities, nothing evidenced`);
    const all = R.coveragePreview(pack, ['identity', 'email', 'security', 'management', 'backup', 'network', 'monitoring', 'servers', 'cloud', 'awareness'], { commonIndex: idx, settings });
    const expected = pack.controls.filter(c => ['full', 'partial'].includes(c.rating) && R.rowCapabilities(c, idx).length).length;   // checks (legacy) or lccs (WP7)
    assert.equal(all.n, expected, pack.id);
    assert.equal(all.m, pack.controls.length);
    assert.equal(all.n, all.full + all.partial);
    assert.equal(all.text, `Liongard can evidence ${all.n} of ${all.m} ${pack.unit} for this client's stack`);
  }
  // Identity-only stack on CE: only rows whose checks come from identity tools count.
  const ce = R.coveragePreview(loaded.packs.ce, ['identity'], { commonIndex: idx, settings });
  const identityRows = loaded.packs.ce.controls.filter(c => ['full', 'partial'].includes(c.rating) && c.checks.some(k => ['mfa', 'privMfa', 'stale', 'leavers', 'adminAcct'].includes(k)));
  assert.equal(ce.n, identityRows.length);
  assert.ok(ce.n > 0 && ce.n < R.coveragePreview(loaded.packs.ce, ['identity', 'management', 'network', 'security'], { commonIndex: idx, settings }).n);
});

test('AC-06: under 15% shows the attestation-workbook warning', () => {
  const settings = loaded.recommend.coverage;
  const iso = R.coveragePreview(loaded.packs.iso, ['awareness'], { commonIndex: loaded.commonIndex, settings });
  assert.ok(iso.n / iso.m < 0.15);
  assert.equal(iso.low, true);
  assert.match(iso.warning, /mostly an attestation workbook/);
  const e8 = R.coveragePreview(loaded.packs.e8, ['identity', 'management', 'backup'], { commonIndex: loaded.commonIndex, settings });
  assert.equal(e8.low, false);
  assert.equal(e8.warning, null);
  // Recommendation items carry the preview for ready packs, and nothing for packs not shipped yet.
  const r = rec({ countries: ['GB'], vertical: 'retail', cards: 'yes' }, ['identity']);
  assert.match(item(r, 'ce').coverage.text, /^Liongard can evidence \d+ of 37 requirements for this client's stack$/);
  assert.match(item(r, 'gdpr32').coverage.text, /of 8 provisions/);   // WP7 pack shipped
  assert.equal(item(rec({ countries: ['US'], certifications: ['soc2'] }, ['identity']), 'soc2').coverage, null);
  // Before anything is known about the stack, the preview gives the ceiling instead of N.
  const unknown = R.coveragePreview(loaded.packs.ce, null, { commonIndex: loaded.commonIndex, settings });
  assert.equal(unknown.n, null);
  assert.equal(unknown.known, false);
  assert.match(unknown.text, /at most \d+ of 37/);
});

test('coverage: unknown capability names are ignored, not trusted', () => {
  assert.deepEqual(R.cleanCapabilities(['identity', 'nope', 'identity', 5]), ['identity']);
  assert.throws(() => R.cleanCapabilities('identity'));
});

// ---------- profile IPC handlers ----------
function ctxFor({ instance = 'eu1', env = { ID: 9001, Name: 'Northwind Demo' } } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lgcr-profile-'));
  let settings = { instance, env };
  const ctx = { store: createStore(dir), settings: () => ({ ...settings }), now: () => new Date('2026-12-01T10:00:00Z'), packs: () => loaded };
  return { ctx, dir, set: s => { settings = { ...settings, ...s }; } };
}

test('profile IPC: save then get round-trips a validated profile, stored owner-only per instance and client', () => {
  const { ctx, dir } = ctxFor();
  assert.deepEqual(P.handlers.get(null, ctx), { envId: 9001, profile: null, updatedAt: null, readOnly: false, mismatch: false });
  const saved = P.handlers.save({ profile: { countries: ['IE'], vertical: 'finance' } }, ctx);
  assert.equal(saved.updatedAt, '2026-12-01T10:00:00.000Z');
  assert.equal(saved.profile.cards, 'unsure');
  const got = P.handlers.get(null, ctx);
  assert.deepEqual(got.profile, saved.profile);
  const f = path.join(dir, 'clients/eu1/9001/profile.json');
  assert.ok(fs.existsSync(f));
  if (process.platform !== 'win32') assert.equal(fs.statSync(f).mode & 0o777, 0o600);
  // recommend with no profile argument uses the saved one.
  const r = P.handlers.recommend({ capabilities: ['identity'] }, ctx);
  assert.equal(r.primaryBaseline, 'dora', 'M10: DORA leads for IE finance');
  assert.equal(tierOf(r, 'dora'), 'required');
  assert.deepEqual(r.dueForReview, []);
  assert.equal(r.reviewText, 'This framework catalogue is due for review');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('profile IPC: refuses bad input and works only on the pinned client', () => {
  const { ctx, dir, set } = ctxFor();
  assert.throws(() => P.handlers.save({ profile: { cards: 'maybe' } }, ctx));
  assert.throws(() => P.handlers.save('x', ctx));
  set({ env: null });
  assert.throws(() => P.handlers.get(null, ctx), /Choose a client/);
  set({ env: { ID: 9001 }, instance: '../etc' });
  assert.throws(() => P.handlers.get(null, ctx), /Connect/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('profile IPC: a record that belongs to another client opens read-only', () => {
  const { ctx, dir } = ctxFor();
  P.handlers.save({ profile: { countries: ['GB'] } }, ctx);
  const f = path.join(dir, 'clients/eu1/9001/profile.json');
  const rec0 = JSON.parse(fs.readFileSync(f, 'utf8'));
  fs.writeFileSync(f, JSON.stringify({ ...rec0, envId: 1234 }));
  const got = P.handlers.get(null, ctx);
  assert.equal(got.readOnly, true);
  assert.throws(() => P.handlers.save({ profile: { countries: ['GB'] } }, ctx), /read-only/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('profile IPC: coverage for chosen packs; due-for-review follows the injected clock', () => {
  const { ctx, dir } = ctxFor();
  const cov = P.handlers.coverage({ packs: ['ce', 'gdpr32'], capabilities: ['identity'] }, ctx);
  assert.deepEqual(Object.keys(cov), ['ce', 'gdpr32']);   // gdpr32 ships in WP7
  ctx.now = () => new Date('2027-07-01T00:00:00Z');
  assert.equal(P.handlers.recommend({ profile: { countries: ['GB'] } }, ctx).dueForReview.length, Object.keys(loaded.packs).length);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('profile IPC: register() wires the four profile channels and gives ctx a packs() loader', () => {
  const seen = [];
  const ctx = {};
  P.register((ch, fn) => seen.push([ch, typeof fn]), ctx);
  assert.deepEqual(seen.map(s => s[0]), ['profile:get', 'profile:save', 'profile:recommend', 'profile:coverage']);
  assert.equal(typeof ctx.packs, 'function');
  assert.ok(ctx.packs().packs.ce);
});

// ---------- FIX-A A16: one coverage number, S4 and the report ----------
test('FIX-A A16: after a pull, S4\'s N for every pack equals the report\'s evidenced count; before it, the ceiling', () => {
  const { snapshotOf } = require('./helpers/scenarios');
  const MODEL = require('../src/main/report/model');
  const EDITS = require('../src/main/report/edits');
  const NOW = '2026-11-30T10:00:00.000Z';
  const before = rec({});
  for (const i of before.items.filter(x => x.coverage)) {
    assert.equal(i.coverage.basis, 'ceiling', i.id);
    assert.match(i.coverage.text, /at most/);
  }
  for (const name of ['northwind', 'stale-91d', 'empty-env', 'mfa-46-of-47', 'part-error']) {
    const snap = snapshotOf(name, { now: NOW, loaded });
    const after = R.recommend(BASE, { loaded, capabilities: [], snapshot: snap });
    for (const i of after.items.filter(x => x.coverage)) {
      assert.equal(i.coverage.basis, 'pull', `${name} ${i.id}`);
      const draft = EDITS.newDraft({ id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', instance: 'synth', envId: 9001, clientName: 'Northwind Demo', frameworks: [i.id], clock: NOW }, loaded);
      const m = MODEL.build(snap, loaded, null, { draft, register: null }, NOW, { msp: { name: 'Contoso IT' } });
      assert.equal(i.coverage.n, m.locked.facts[`fw.${i.id}.evidenced`], `${name} ${i.id}: S4 n = report evidenced`);
      assert.equal(i.coverage.m, m.locked.facts[`fw.${i.id}.total`], `${name} ${i.id}: S4 m = report total`);
      assert.equal(i.coverage.text, `Liongard tests part of ${i.coverage.n} of ${i.coverage.m} ${i.pack.unit} in the last pull`);
    }
  }
});
