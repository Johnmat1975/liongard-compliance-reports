// Must-fix, engine-truth (2 Dec 2026 review, docs/reviews/2026-12-02-report-review/cybersecurity-specialist.md §4):
// M1-M3 (over-claimed rows become client-confirmed with supporting checks), M4 (in-scope device population, R6),
// M5 (every source per check, with its own as-of date and role), M6 (MFA registration caveat on every MFA row),
// M8 (DORA Art 15 removed), M10 (DORA leads, data side) and the three coverage numbers (report/coverage.js).
// Synthetic data only (test/fixtures-synth, "Northwind Demo"; live shapes rebuilt from it).
const test = require('node:test');
const assert = require('node:assert/strict');
const loader = require('../src/main/report/loader');
const { rollup, wordOf, checksOfRow, GATES, WHY, DEVICE_MANAGED, unmanagedOf } = require('../src/main/report/rollup');
const RECENCY = require('../src/main/report/recency');
const { coverage, frameworkCoverage } = require('../src/main/report/coverage');
const BUILD = require('../scripts/build-packs');
const { SCENARIOS, snapshotOf } = require('./helpers/scenarios');
const { liveSnapshot } = require('./helpers/live-shapes');

const NOW = '2026-11-30T10:00:00.000Z';
const loaded = loader.loadDefault();
const clone = v => JSON.parse(JSON.stringify(v));
const snap = name => snapshotOf(name, { now: NOW, loaded });
const ALL_PACKS = Object.keys(loaded.packs).sort();
const run = (s, opts = {}) => rollup(s, loaded, { packIds: ALL_PACKS, now: NOW, ...opts });
const ctl = (r, pack, id) => r.frameworks.find(f => f.id === pack).controls.find(c => c.id === id);
const chk = (r, key) => r.checks.find(c => c.key === key);
const row = (pack, id) => loaded.packs[pack].controls.find(c => c.id === id);

// ---------- M1-M3: supporting checks never fail a row ----------
test('M1/M3: DORA Art 8(7) and PCI 12.3.4 are client-confirmed with the os check as supporting input; never FAIL from os', () => {
  for (const [pack, id] of [['dora', 'Art 8(7)'], ['pci', '12.3.4']]) {
    const r0 = row(pack, id);
    assert.equal(r0.rating, 'attest', `${pack} ${id}`);
    assert.deepEqual(r0.checks, ['os']);
    assert.match(r0.tested, /^Supporting only/);
    assert.ok(loaded.packs[pack].corrections.some(c => /^M[13]$/.test(c.ref) && c.control === id && c.affectsStatus));
  }
  assert.match(row('pci', '12.3.4').gap, /review itself is an attestation/);
  assert.match(row('dora', 'Art 8(7)').gap, /legacy ICT systems at least yearly/);
  for (const name of SCENARIOS) {
    const r = run(snap(name));
    for (const [pack, id] of [['dora', 'Art 8(7)'], ['pci', '12.3.4']]) {
      const c = ctl(r, pack, id);
      assert.ok(['awaiting', 'expired', 'attested', 'recorded'].includes(c.status), `${name} ${pack} ${id}: ${c.status}`);
      assert.notEqual(wordOf(c), 'FAIL');
    }
    // The supporting check is not a framework reference (only full/partial rows are).
    assert.ok(!r.frameworks.find(f => f.id === 'pci').checks.find(c => c.key === 'os' && /12\.3\.4/.test(c.ref)), name);
  }
  // Northwind's os check fails, and still neither row fails.
  assert.equal(chk(run(snap('northwind')), 'os').status, 'fail');
});

test('M1: an attestation fills DORA Art 8(7); it is never a technical pass', () => {
  const r = run(snap('northwind'), { marks: { 'c:DORA:Art 8(7)': { state: 'attested', at: '2026-11-01T00:00:00.000Z' } } });
  const c = ctl(r, 'dora', 'Art 8(7)');
  assert.equal(c.status, 'attested');
  assert.equal(wordOf(c), 'ATTESTED');
  assert.ok(!['pass', 'inpart', 'partial'].includes(c.status));
});

test('M2: DORA Art 8(4) is client-confirmed; the asset check is supporting only (the PCI 12.5.1 pattern)', () => {
  const r0 = row('dora', 'Art 8(4)');
  assert.equal(r0.rating, 'attest');
  assert.deepEqual(r0.checks, ['assets']);
  assert.equal(r0.ratingWithProposed, 'partial');
  assert.match(r0.tested, /^Supporting only/);
  assert.equal(row('pci', '12.5.1').rating, 'attest');   // the pattern it follows
  const r = run(snap('northwind'));
  assert.equal(chk(r, 'assets').status, 'fail');           // unmanaged endpoints seen
  assert.equal(ctl(r, 'dora', 'Art 8(4)').status, 'awaiting');
});

// ---------- M8 ----------
test('M8: DORA Art 15 is removed and logged; the RTS 2024/1774 references stay on the rows they refine', () => {
  assert.equal(row('dora', 'Art 15'), undefined);
  assert.equal(loaded.packs.dora.controls.length, 20);
  const c = loaded.packs.dora.corrections.find(x => x.ref === 'M8');
  assert.equal(c.control, 'Art 15');
  assert.deepEqual(c.fields, ['removed']);
  assert.equal(c.affectsStatus, true);
  const withRts = loaded.packs.dora.controls.filter(x => /RTS 2024\/1774/.test(x.xref || ''));
  assert.ok(withRts.length >= 17, `${withRts.length} rows cite the RTS`);
  for (const id of ['Art 9(2)', 'Art 9(4)(f)', 'Art 10', 'Art 11', 'Art 12']) assert.match(row('dora', id).xref, /RTS 2024\/1774/, id);
  assert.equal(run(snap('northwind')).frameworks.find(f => f.id === 'dora').total, 20);
});

// ---------- M6 ----------
test('M6: every full/partial row an MFA check backs, in every pack, carries the registration caveat as data and in its gap', () => {
  let n = 0;
  for (const p of Object.values(loaded.packs)) for (const c of p.controls) {
    if (!['full', 'partial'].includes(c.rating)) continue;
    if (!checksOfRow(c, loaded.commonIndex).some(k => BUILD.MFA_CHECKS.includes(k))) continue;
    n += 1;
    assert.ok((c.caveats || []).includes(BUILD.CAVEATS.mfaRegistration), `${p.id} ${c.id}: caveat`);
    assert.match(c.gap, /registration[^.]*not enforcement/i, `${p.id} ${c.id}: gap`);
  }
  assert.ok(n >= 19, `${n} MFA rows`);   // 18 generated + gdpr32 32(1)(b) + CE+ A7.R4 by copy
  assert.ok(row('gdpr32', '32(1)(b)').caveats.includes(BUILD.CAVEATS.mfaRegistration));
  assert.deepEqual(row('ce-plus', 'A7.R4').caveats, row('ce', 'A7.R4').caveats);
  // Rows with no MFA check carry no MFA caveat.
  assert.equal(row('ce', 'A8.R1').caveats, undefined);
  // The caveat is not a claim the linter would flag, and the builder lints it.
  assert.deepEqual(BUILD.lintPack({ pack: loaded.packs.pci, controls: loaded.packs.pci.controls }), []);
});

// ---------- M4 (R6, estate) ----------
test('M4: a managed-only device PASS with unmanaged endpoints seen is IN PART "N of M endpoints seen are not managed and were not checked"', () => {
  const s = snap('northwind');
  const r = run(s);
  const est = unmanagedOf(r.checks);
  assert.ok(est.unmanaged > 0);
  const mal = chk(r, 'malware');
  assert.equal(s.checks.find(c => c.key === 'malware').status, 'pass');   // the engine's own result
  assert.equal(mal.status, 'partial');
  assert.equal(mal.was, 'pass');
  assert.deepEqual(mal.estateCap, { code: 'unmanagedDevices', n: est.unmanaged, of: est.seen, text: `${est.unmanaged} of ${est.seen} endpoints seen are not managed and were not checked` });
  assert.ok(mal.reasons.includes(WHY.unmanaged(est.unmanaged, est.seen)));
  assert.deepEqual(mal.estate, { seen: est.seen, managed: est.managed, unmanaged: est.unmanaged, evaluated: mal.pop.evaluated, notChecked: est.seen - mal.pop.evaluated, unit: 'endpoints' });
  // A FAIL keeps its status, with the population and the reason.
  const edr = chk(r, 'edrAll');
  assert.equal(edr.status, 'fail');
  assert.equal(edr.estateCap.code, 'unmanagedDevices');
  // The os check covers every endpoint seen: it carries the population and is never capped by it.
  const os = chk(r, 'os');
  assert.equal(os.estate.notChecked, 0);
  assert.equal(os.estateCap, undefined);
  // CE A8.R1 / A8.R3 / A4.R1 / A6.R3 carry the in-scope population; none is a PASS.
  for (const id of ['A8.R1', 'A8.R3', 'A4.R1', 'A6.R3', 'A6.R1']) {
    const c = ctl(r, 'ce', id);
    assert.ok(c.estate, id);
    assert.equal(c.estate.seen, est.seen, id);
    assert.notEqual(c.status, 'pass', id);
  }
  assert.equal(ctl(r, 'ce', 'A8.R1').estate.unmanaged, est.unmanaged);
  assert.ok(ctl(r, 'ce', 'A8.R1').reasons.includes(mal.estateCap.text));
  // Equivalents in every pack: every row a managed-only device check backs carries the population.
  for (const f of r.frameworks) for (const c of f.controls) {
    if (c.status === 'na' || !c.checks.some(k => DEVICE_MANAGED.includes(k))) continue;
    if (!['full', 'partial'].includes(c.rating)) continue;
    assert.ok(c.estate, `${f.id} ${c.id}`);
  }
  // The gate is a switch (logged as R6); off, the engine's pass stands.
  assert.equal(GATES.estate, true);
  assert.equal(chk(run(s, { gates: { estate: false } }), 'malware').status, 'pass');
  assert.equal(chk(run(s, { gates: { estate: false } }), 'malware').estate, undefined);
});

test('M4: no cap when every endpoint seen is managed, or when the asset check has no current result', () => {
  const s = snap('northwind');
  const assets = s.checks.find(c => c.key === 'assets');
  // Every endpoint managed: the population is carried, nothing capped.
  const all = clone(s);
  Object.assign(all.checks.find(c => c.key === 'assets'), { status: 'pass', pop: { ...assets.pop, passing: assets.pop.inScope } });
  const r1 = run(all);
  assert.equal(chk(r1, 'malware').status, 'pass');
  assert.equal(chk(r1, 'malware').estate.unmanaged, 0);
  assert.equal(chk(r1, 'malware').estateCap, undefined);
  // No asset result: no estate, no cap (unknown is never invented).
  const none = clone(s);
  Object.assign(none.checks.find(c => c.key === 'assets'), { status: 'none', unread: true });
  const r2 = run(none);
  assert.equal(chk(r2, 'malware').status, 'pass');
  assert.equal(chk(r2, 'malware').estate, undefined);
  assert.equal(ctl(r2, 'ce', 'A8.R1').estate, null);
});

test('M4: the estate rule never raises a result, on every scenario and every pack', () => {
  const rank = { none: 0, fail: 1, partial: 2, pass: 3 };
  for (const name of SCENARIOS) {
    const s = snap(name);
    const on = run(s), off = run(s, { gates: { estate: false } });
    for (const c of on.checks) {
      const o = off.checks.find(x => x.key === c.key);
      assert.ok(rank[c.status] <= rank[o.status], `${name} ${c.key}: ${o.status} → ${c.status}`);
      if (c.status !== o.status) assert.ok(c.estateCap && o.status === 'pass' && c.status === 'partial', `${name} ${c.key}`);
    }
    for (const f of on.frameworks) assert.equal(f.total, f.evidenced + f.attested + f.recorded + f.awaiting + f.expired + f.na, `${name} ${f.id} AC-12`);
  }
});

// ---------- M5 ----------
test('M5: every check lists every contributing source with its own as-of date, IDs and role (MFA: AD lists people, M365/Duo hold MFA)', () => {
  const s = snap('northwind');
  const r = run(s);
  for (const c of r.checks) {
    if (!c.sources || !Array.isArray(c.sources.lpIds)) continue;
    const items = c.sources.items;
    assert.ok(Array.isArray(items), c.key);
    const raw = s.checks.find(x => x.key === c.key);
    assert.deepEqual(items.map(i => i.lpId).sort((a, b) => a - b), [...raw.sources.lpIds].sort((a, b) => a - b), `${c.key}: every contributor, once`);
    for (const i of items) {
      const src = s.sources.find(x => x.lpId === i.lpId);
      assert.equal(i.inspector, src.inspector);
      assert.equal(i.systemId, src.systemId ?? null);
      assert.equal(i.asOf, src.lastGood || null);
      assert.equal(i.days, Number.isFinite(src.ageDays) ? src.ageDays : null);
      assert.ok(['evidence', 'population', 'context'].includes(i.role), `${c.key} ${i.role}`);
    }
    // Evidence sources first.
    const ranks = items.map(i => ({ evidence: 0, population: 1, context: 2 }[i.role]));
    assert.deepEqual(ranks, [...ranks].sort((a, b) => a - b), c.key);
  }
  const mfa = chk(r, 'mfa').sources.items;
  const roleOf = (items, insp) => [...new Set(items.filter(i => i.inspector === insp).map(i => i.role))];
  assert.deepEqual(roleOf(mfa, 'Active Directory'), ['population']);
  assert.deepEqual(roleOf(mfa, 'Microsoft 365'), ['evidence']);
  assert.deepEqual(roleOf(mfa, 'Duo Security'), ['evidence']);
  assert.ok(mfa.some(i => i.role === 'context'), 'dark-web monitoring is context, never the age');
  const mal = chk(r, 'malware').sources.items;
  assert.deepEqual(roleOf(mal, 'CrowdStrike EDR'), ['evidence']);
  assert.deepEqual(roleOf(mal, 'Windows Workstation'), ['evidence']);
  assert.deepEqual(roleOf(mal, 'NinjaOne'), ['population']);   // an RMM makes a device managed; it holds no protection result
  // The age rule is unchanged: the age is still the oldest contributing (non-context, non-stale) source.
  const used = mal.filter(i => i.used && i.days != null).map(i => i.days);
  assert.equal(chk(r, 'malware').sources.days, Math.max(...used));
});

test('M5: the age line names its role; evidenceFrom lists only the sources the result was read from (MFA never "from Active Directory")', () => {
  const r = run(snap('northwind'));
  for (const c of r.checks) {
    if (!c.sources || !Array.isArray(c.sources.items)) continue;
    const used = c.sources.items.filter(i => i.used);
    assert.deepEqual(c.evidenceFrom, [...new Set(used.filter(i => i.role === 'evidence').map(i => i.inspector))], c.key);
    if (c.ageSource && used.some(i => i.inspector === c.ageSource)) assert.ok(['evidence', 'population'].includes(c.ageRole), c.key);
  }
  for (const key of ['mfa', 'privMfa']) {
    const c = chk(r, key);
    if (!c.evidenceFrom) continue;
    assert.ok(!c.evidenceFrom.includes('Active Directory'), `${key}: AD only lists the accounts`);
    if (c.ageSource === 'Active Directory') assert.equal(c.ageRole, 'population', key);
  }
  assert.ok(chk(r, 'mfa').evidenceFrom.includes('Microsoft 365'));
});

test('M5: roleOf follows the engine categories (EDR/AV and the Liongard agent are protection evidence; MFA-blind systems list people)', () => {
  assert.equal(RECENCY.roleOf('malware', 'Acronis Cyber Cloud'), 'evidence');   // catalogued as backup AND protection
  assert.equal(RECENCY.roleOf('malware', 'Windows Server'), 'evidence');
  assert.equal(RECENCY.roleOf('malware', 'Veeam Backup & Replication'), 'population');
  assert.equal(RECENCY.roleOf('edrAll', 'Windows Workstation'), 'population');
  assert.equal(RECENCY.roleOf('privMfa', 'Active Directory'), 'population');
  assert.equal(RECENCY.roleOf('privMfa', 'Microsoft 365'), 'evidence');
  assert.equal(RECENCY.roleOf('os', 'NinjaOne'), 'evidence');
  assert.equal(RECENCY.roleOf('leavers', 'Active Directory'), 'evidence');
});

test('M5: a stale contributor set aside from the age is listed with used: false', () => {
  for (const name of ['mixed-age', 'sprawl-mixed-agent']) {
    const s = liveSnapshot(name, { loaded });
    const r = rollup(s, loaded, { now: s.pulledOn });
    const hits = r.checks.filter(c => c.sources && (c.sources.items || []).some(i => i.stale));
    assert.ok(hits.length, name);
    for (const c of hits) for (const i of c.sources.items.filter(x => x.stale)) {
      assert.equal(i.used, false);
      assert.equal(RECENCY.band(i.days), 'stale', `${name} ${c.key}`);
    }
  }
});

test('M5: an older snapshot with no lpIds still lists its sources by inspector name', () => {
  const s = clone(snap('northwind'));
  for (const c of s.checks) if (c.sources) { delete c.sources.lpIds; delete c.sources.notUsed; delete c.sources.basis; }
  const r = run(s);
  const items = chk(r, 'leavers').sources.items;
  assert.ok(items.length);
  assert.ok(items.every(i => chk(r, 'leavers').sources.tools.includes(i.inspector) || s.checks.find(c => c.key === 'leavers').sources.tools.includes(i.inspector)));
});

// ---------- Coverage (three numbers) ----------
test('coverage: method, achieved and population per framework, plus attest / awaiting / attested / not assessed counts', () => {
  const r = run(snap('northwind'));
  const cov = coverage(r, loaded);
  assert.deepEqual(Object.keys(cov).sort(), ALL_PACKS);
  for (const [id, c] of Object.entries(cov)) {
    const f = r.frameworks.find(x => x.id === id);
    const pack = loaded.packs[id];
    assert.equal(c.total, pack.controls.length, id);
    assert.equal(c.method.full, 0, `${id}: no pack row is rated full, so nothing is "evidenced" in full`);
    assert.equal(c.method.tested, pack.controls.filter(x => ['full', 'partial'].includes(x.rating)).length, id);
    assert.equal(c.method.tested + c.method.attest + c.method.notAssessed, c.total, id);
    assert.ok(c.achieved.evidenced <= c.method.tested, id);
    assert.equal(c.achieved.evidenced, f.evidenced, id);
    assert.equal(c.achieved.current + c.achieved.aging, c.achieved.evidenced, id);
    assert.equal(c.achieved.evidenced + c.achieved.noEvidence, c.achieved.of, id);
    assert.equal(c.states.awaiting, f.awaiting + f.expired, id);
    assert.equal(c.states.attested, f.attested + f.recorded, id);
    assert.equal(c.states.notAssessed, f.notAssessed, id);
    assert.equal(c.states.noEvidence, f.noEvidence, id);
    assert.ok(!JSON.stringify(c).includes('%'), id);
  }
  // CE on Northwind: 10 of 37 rows tested in part; the device population comes from the asset check.
  const ce = cov.ce;
  assert.equal(ce.total, 37);
  assert.equal(ce.method.tested, 10);
  assert.equal(ce.states.attest, 13);
  assert.equal(ce.states.notAssessed, 14);
  const est = unmanagedOf(r.checks);
  assert.deepEqual({ seen: ce.population.devices.seen, unmanaged: ce.population.devices.unmanaged }, { seen: est.seen, unmanaged: est.unmanaged });
  assert.equal(ce.population.devices.evaluated, chk(r, 'malware').pop.evaluated);
  assert.equal(ce.population.devices.notChecked, est.seen - chk(r, 'malware').pop.evaluated);
  assert.ok(ce.population.accounts.inScope > 0);
  // A framework citing no identity check has no account population (DORA cites mfa, so it has one; supporting checks don't count).
  assert.equal(cov.dora.method.supporting, 2);   // Art 8(4), Art 8(7)
  assert.equal(cov.pci.method.supporting, 2);    // 12.3.4, 12.5.1
});

test('coverage: nothing connected gives achieved 0 and no population, never a pass', () => {
  for (const name of ['empty-env', 'all-errored']) {
    const r = run(snap(name));
    for (const f of r.frameworks) {
      const c = frameworkCoverage(f, r.checks, loaded);
      assert.equal(c.achieved.evidenced, 0, `${name} ${f.id}`);
      assert.equal(c.population.devices, null, `${name} ${f.id}`);
    }
  }
  assert.throws(() => coverage(null, loaded), /roll-up/);
});

// ---------- M10 (data side) ----------
test('M10: the DORA rule says DORA leads when it definitely applies (read by report/recommend.js, requested)', () => {
  const rule = loaded.recommend.rules.find(r => r.framework === 'dora');
  assert.equal(rule.leads, true);
  assert.equal(rule.tier, 'required');
  assert.ok(loaded.recommend.rules.filter(r => r.leads).every(r => r.framework === 'dora'));
  assert.deepEqual(loaded.errors, []);   // recommend.json still validates against the schema (rules[].leads)
});

// ---------- Packs stay reproducible ----------
test('must-fix pack corrections are reproducible from the build script', () => {
  assert.deepEqual(BUILD.run({ check: true }), []);
  for (const ref of ['M1', 'M2', 'M3', 'M6', 'M8']) assert.ok(BUILD.CORRECTIONS.some(c => c.ref === ref) || ref === 'M6', ref);
});
