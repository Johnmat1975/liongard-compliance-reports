// Live fixes, package engine-truth (L1, L2, L5, L6 engine side, L7, L4 Collect half). Each test reproduces a shape the
// first live run on roar2 broke on (docs/reviews/2026-12-01-live/product-manager.md), built from the synthetic
// Northwind Demo data (test/helpers/live-shapes.js). Synthetic data only.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const EVIDENCE = require('../src/main/evidence');
const RECENCY = require('../src/main/report/recency');
const SNAP = require('../src/main/report/snapshot');
const loader = require('../src/main/report/loader');
const { rollup } = require('../src/main/report/rollup');
const { coverageOf, upkeepOf } = require('../src/main/ipc/run');
const IDENTITY = require('../src/main/engine/panels/identity');
const COVERAGE = require('../src/main/engine/panels/coverage');
const { liveSnapshot, liveRaw, LIVE } = require('./helpers/live-shapes');
const { SCENARIOS, snapshotOf } = require('./helpers/scenarios');

const loaded = loader.loadDefault();
const NOW = '2026-11-30T10:00:00.000Z';
const effective = snap => rollup(snap, loaded).checks;
const eff = (snap, key) => effective(snap).find(c => c.key === key);
const engine = name => { const { s, raw } = liveRaw(name); return EVIDENCE.score({ ...raw, pulledOn: s.pulledOn }); };
const DAY = 864e5;

// ---------------------------------------------------------------- L1 ----------------------------------------------
test('L1 sprawl-stale-printer: a 263-day printer inspector no longer voids current endpoint evidence', () => {
  const snap = liveSnapshot('sprawl-stale-printer', { loaded });
  const printer = snap.sources.find(s => s.inspector === 'Managed Printer');
  // Precondition: the printer is there, carries `management` (the capability os/patch/malware read) and is 263 days old.
  assert.equal(printer.ageDays, 263);
  assert.ok(printer.caps.includes('management'));
  for (const key of ['malware', 'os', 'patch']) {
    const raw = snap.checks.find(c => c.key === key);
    assert.ok(!raw.sources.tools.includes('Managed Printer'), `${key}: the printer contributed no devices, so it is not a source`);
    assert.ok(raw.sources.notUsed.includes(printer.lpId), `${key}: it is listed as a capability source that wasn't used`);
    const c = eff(snap, key);
    assert.notEqual(c.status, 'none', `${key} is not NO EVIDENCE`);
    assert.equal(c.unread, false, key);
    assert.equal(c.staleSource, false, key);
    assert.notEqual(c.ageSource, 'Managed Printer', key);
    assert.equal(c.band, 'current', key);
    assert.equal(c.sources.days, 5, `${key}: aged by the Windows agents (5 days)`);
    // (d) the printer is a disclosure line, never the age.
    const d = c.disclosures.find(x => x.inspector === 'Managed Printer');
    assert.ok(d, `${key}: printer disclosed`);
    assert.equal(d.used, false);
    assert.equal(d.text, 'Managed Printer last read 263 days ago, not used');
  }
  // The failures found in current data are still failures (Contoso: os 19 of 26 FAIL, patch FAIL).
  assert.equal(eff(snap, 'os').status, 'fail');
  // L17 (R5, frameworks package): a patch FAIL with no age signal prints IN PART; it was a FAIL, never NO EVIDENCE.
  assert.equal(eff(snap, 'patch').was || eff(snap, 'patch').status, 'fail');
  assert.equal(eff(snap, 'patch').status, 'partial');
  // (h) provenance starts at the oldest source actually used, not at the printer.
  const fromDays = Math.round((Date.parse(snap.pulledOn) - Date.parse(snap.scope.from)) / DAY);
  assert.ok(fromDays < 263, `provenance from is ${fromDays} days before the pull`);
  assert.equal(fromDays, RECENCY.usedDays(effective(snap)));
});

test('L1(b): an endpoint check never takes a printer, NAS or UPS inspector, even as its capability fallback', () => {
  const { s, raw } = liveRaw('sprawl-stale-printer');
  raw.cov = { ...raw.cov, devices: raw.cov.devices.map(d => ({ ...d, inspectors: d.inspectors.filter(i => i.alias === 'Managed Printer') })) };   // no device names any other tool
  const m = EVIDENCE.score({ ...raw, pulledOn: s.pulledOn });
  for (const c of m.checks.filter(x => ['malware', 'os', 'patch', 'encrypt', 'hostFw', 'assets', 'edrAll'].includes(x.key))) {
    if (c.sources) assert.ok(!c.sources.tools.includes('Managed Printer'), c.key);
  }
});

test('L1(c): the full tool list is kept in the snapshot (no 4-name cut); a check names its contributing launchpoints', () => {
  const snap = liveSnapshot('sprawl-stale-printer', { loaded });
  const malware = snap.checks.find(c => c.key === 'malware');
  assert.ok(malware.sources.tools.length > 4, `malware has ${malware.sources.tools.length} tools`);
  assert.equal(malware.sources.lpIds.length, malware.sources.of);
  assert.equal(malware.sources.basis, 'population');
  assert.deepEqual(SNAP.check(snap), []);
  assert.deepEqual(snap.engine.patches, ['L16'], 'the snapshot records the engine\'s remaining local patches (L1-L7 shipped in Ops Portal 0.7.1)');
  // The rebuild runs (it never could with more than 4 tools): the age is from evidence, matched by launchpoint.
  assert.equal(eff(snap, 'malware').ageBasis, 'evidence');
});

test('L1(e): a stale source that DID contribute is disclosed; a PASS drops to IN PART, a FAIL found in the data stays FAIL', () => {
  const snap = liveSnapshot('sprawl-mixed-agent', { loaded });
  const patch = eff(snap, 'patch'), malware = eff(snap, 'malware');
  assert.equal(patch.was || patch.status, 'fail', 'never turned into NO EVIDENCE');
  assert.equal(patch.status, 'partial', 'L17 (R5): no age signal, so IN PART');
  assert.equal(patch.unread, false);
  assert.equal(patch.band, 'current');
  assert.ok(patch.disclosures.some(d => d.used && d.days === 120 && /Windows Workstation last read 120 days ago, so results from it may be out of date/.test(d.text)));
  assert.equal(malware.was, 'pass');
  assert.equal(malware.status, 'partial');
  assert.ok(malware.reasons.includes(RECENCY.REASONS.someStale));
  // Every contributing source stale: still NO EVIDENCE · STALE (GR-2), with the cause.
  const all = JSON.parse(JSON.stringify(snap));
  for (const s of all.sources) if (all.checks.find(c => c.key === 'patch').sources.lpIds.includes(s.lpId)) { s.ageDays = 120; s.lastGood = '2026-08-02T10:00:00.000Z'; }
  const p2 = eff(all, 'patch');
  assert.equal(p2.status, 'none');
  assert.equal(p2.staleSource, true);
  assert.equal(p2.noEvidence.cause, 'inspectorStale');
  assert.match(p2.noEvidence.text, /hasn’t reported since 2026-08-02$/);
});

test('L1(f): Collect and the report band by the same rule (mixed-age: 0, 5, 20, 42, 263 days and never)', () => {
  for (const name of ['mixed-age', 'sprawl-stale-printer', 'sprawl-mixed-agent', 'daily-5d']) {
    const snap = liveSnapshot(name, { loaded });
    const checks = effective(snap);
    const cov = coverageOf(snap, RECENCY.LIMITS, { loaded, packIds: Object.keys(snap.catalogues.packs) });
    const byLp = new Map(snap.sources.map(s => [s.lpId, s]));
    const rank = { current: 0, aging: 1, stale: 2 };
    for (const area of cov.capabilities.filter(a => rank[a.state] != null)) {
      const drawn = checks.filter(c => c.key !== 'evidence' && c.sources && (c.sources.lpIds || []).some(id => byLp.has(id) && RECENCY.evidenceFor(byLp.get(id), area.id)));
      const bands = drawn.map(c => (c.staleSource ? 'stale' : c.band)).filter(b => rank[b] != null);
      if (!bands.length) continue;
      // The area never looks fresher than a check it feeds, and its word is one the report prints for such a check.
      assert.ok(bands.every(b => rank[b] <= rank[area.state]), `${name} ${area.id}: area ${area.state}, checks ${bands}`);
      assert.ok(bands.includes(area.state), `${name} ${area.id}`);
    }
  }
  // The printer case: Collect's device management area is current, as the report's endpoint checks are.
  const snap = liveSnapshot('sprawl-stale-printer', { loaded });
  const cov = coverageOf(snap, RECENCY.LIMITS, { loaded });
  assert.equal(cov.capabilities.find(a => a.id === 'management').state, 'current');
});

test('L1(g): the no-evidence reason follows the cause (no inspector / failing / no data / unread), never "connect" when one exists', () => {
  const none = snapshotOf('northwind', { now: NOW, loaded }).checks.find(c => c.key === 'backup');
  assert.equal(none.status, 'none');
  assert.equal(none.noEvidence.cause, 'noInspector');
  assert.match(none.fix, /^Connect the backup platform/);
  const failing = liveSnapshot('daily-5d-backup-failing', { loaded }).checks.find(c => c.key === 'backup');
  assert.equal(failing.noEvidence.cause, 'inspectorFailing');
  assert.deepEqual(failing.noEvidence.inspectors, ['Veeam SPC']);
  assert.doesNotMatch(failing.fix, /Connect/);
  // A licence part that couldn't be read is unread, not "No KnowBe4 inspector".
  const { s, raw } = liveRaw('daily-5d');
  const m = EVIDENCE.score({ ...raw, lic: { error: 'GET /v1/synthetic failed: 503' }, pulledOn: s.pulledOn });
  const t = m.checks.find(c => c.key === 'training');
  assert.equal(t.unread, true);
  assert.equal(t.noEvidence.cause, 'unread');
  assert.doesNotMatch(t.fix, /Connect/);
  // Every none check in every scenario says why, and only "noInspector" may tell the MSP to connect a tool.
  for (const snap of [...SCENARIOS.map(n => snapshotOf(n, { now: NOW, loaded })), ...LIVE.map(n => liveSnapshot(n, { loaded }))]) {
    for (const c of snap.checks.filter(x => x.status === 'none' && x.key !== 'evidence')) {
      assert.ok(c.noEvidence && c.noEvidence.cause, `${snap.env.Name} ${c.key}`);
      if (c.noEvidence.cause !== 'noInspector') assert.doesNotMatch(`${c.fix} ${c.noEvidence.fix}`, /^Connect|\bConnect\b/, `${c.key}: ${c.fix}`);
    }
  }
});

// ---------------------------------------------------------------- L2 ----------------------------------------------
test('L2 daily-5d: an inspector behind its daily schedule is not a backup FAIL; boundary is unchanged from fresh', () => {
  const five = liveSnapshot('daily-5d', { loaded }), fresh = liveSnapshot('fresh-daily', { loaded });
  const veeam = five.sources.find(s => s.inspector === 'Veeam SPC');
  assert.equal(veeam.health, 'Stale', 'precondition: 5 days on a daily schedule is engine "Stale"');
  const b = five.checks.find(c => c.key === 'backup');
  assert.notEqual(b.status, 'fail');
  assert.equal(b.status, 'pass', 'the engine passes it; the report caps it at IN PART (D4b)');
  assert.equal(eff(five, 'backup').status, 'partial');
  assert.ok(eff(five, 'backup').reasons.includes(RECENCY.REASONS.jobUnverified), 'D4(b) cap kept');
  assert.equal(b.pop.unit, 'backup systems reporting');
  assert.doesNotMatch(b.fix, /Connect the backup platform/);
  const bound = k => { const c = k.checks.find(x => x.key === 'boundary'); return { status: c.status, pop: c.pop }; };
  assert.deepEqual(bound(five), bound(fresh));
});

test('L2: a failing backup inspector is NO EVIDENCE with the reason; a client FAIL comes only from job failures in the data', () => {
  const failing = liveSnapshot('daily-5d-backup-failing', { loaded });
  const b = failing.checks.find(c => c.key === 'backup');
  assert.equal(b.status, 'none');
  assert.deepEqual(b.pop, { inScope: 1, evaluated: 0, passing: 0, unit: 'backup systems reporting' });
  assert.match(b.evidence, /failing in Liongard/);
  const jobs = liveSnapshot('daily-5d-backup-jobfail', { loaded }).checks.find(c => c.key === 'backup');
  assert.equal(jobs.status, 'fail', 'failed jobs in 5-day-old data are current evidence');
  assert.match(jobs.evidence, /Failed Jobs|Last Job Result/);
  assert.equal(jobs.fix, 'Fix the failing or stale backup jobs');
});

test('L2 audit: a "Stale" network inspector no longer makes a firewall card critical; a "Failing" one is unread', () => {
  const NET = require('../src/main/engine/panels/network');
  const STACK = require('../src/main/engine/stack');
  const { s, raw } = liveRaw('daily-5d');
  const stack = STACK.computeEnv({ ...raw.stack, pulledOn: s.pulledOn });
  const sys = stack.systems.find(x => x.caps.includes('network') && x.health === 'Stale' && !/DNS filtering|Web security|Public IP/.test(x.role) && !['SonicWall', 'Barracuda Firewall', 'Cisco Meraki'].includes(x.inspector));
  assert.ok(sys, 'precondition: a generic network card from a Stale inspector');
  const out = NET.compute({ ...raw.net, pulledOn: s.pulledOn, stack });
  const card = out.cards.find(c => c.systemId === sys.systemId);
  assert.notEqual(card.flag, 'crit');
  assert.deepEqual(card.rows.find(r => r[0] === 'Inspector').slice(2), ['warn']);
  sys.health = 'Failing';
  const out2 = NET.compute({ ...raw.net, pulledOn: s.pulledOn, stack });
  assert.equal(out2.cards.find(c => c.systemId === sys.systemId).unread, true);
});

// ---------------------------------------------------------------- L5 ----------------------------------------------
test('L5 mfa-ad-no-field: a directory with no MFA attribute does not fail "MFA for all users"; no-data is counted apart', () => {
  const snap = liveSnapshot('mfa-ad-no-field', { loaded });
  const mfa = snap.checks.find(c => c.key === 'mfa'), priv = snap.checks.find(c => c.key === 'privMfa');
  assert.notEqual(mfa.status, 'fail');
  assert.equal(mfa.status, 'pass');
  assert.deepEqual(mfa.pop, { inScope: 5, evaluated: 3, passing: 3, unit: 'people', noData: 2 });
  assert.match(mfa.evidence, /^3 of 3 people with MFA data have MFA in every system; no MFA data for 2$/);
  // An admin with no MFA data is neither a pass nor a failure.
  assert.deepEqual(priv.pop, { inScope: 2, evaluated: 1, passing: 1, unit: 'accounts with admin rights', noData: 1 });
  assert.equal(priv.items.length, 0);
  // The row keeps what Liongard said, and why it was read as MFA everywhere.
  const { s, raw } = liveRaw('mfa-ad-no-field');
  const id = IDENTITY.compute({ ...raw.id, pulledOn: s.pulledOn });
  const p1 = id.rows.find(r => r.name === 'Synthetic Person 1');
  assert.equal(p1.mfa, 'YES');
  assert.equal(p1.mfaReported, 'PARTIAL');
  assert.deepEqual(p1.mfaBlind, ['Active Directory']);
  assert.equal(id.mfa.noData.length, 2);
  // A PARTIAL person with two MFA-capable systems is still a gap (we can't tell which one lacks MFA).
  const two = JSON.parse(JSON.stringify(raw.id));
  two.identities[0].sources = ['Active Directory', 'Microsoft 365', 'Google Workspace'];
  assert.equal(IDENTITY.compute({ ...two, pulledOn: s.pulledOn }).rows.find(r => r.name === 'Synthetic Person 1').mfa, 'PARTIAL');
});

test('L5: no MFA data for anyone is no evidence, never a failure; the old KPI parse is kept only as a fallback', () => {
  const { s, raw } = liveRaw('mfa-ad-no-field');
  raw.id = { ...raw.id, identities: raw.id.identities.map(i => ({ ...i, mfa: null })), duo: null };
  const m = EVIDENCE.score({ ...raw, pulledOn: s.pulledOn });
  const mfa = m.checks.find(c => c.key === 'mfa');
  assert.equal(mfa.status, 'none');
  assert.equal(mfa.pop.evaluated, 0);
  assert.equal(mfa.pop.noData, 5);
  assert.equal(mfa.noEvidence.cause, 'noData');
  assert.equal(m.checks.find(c => c.key === 'privMfa').status, 'none');
});

// ---------------------------------------------------------------- L6 ----------------------------------------------
test('L6: a partial check whose evaluated items all pass carries a machine-readable reason (every scenario)', () => {
  // Plus the live shape: an account with no sign-in recorded (Dunder "Unused accounts disabled · IN PART · 28 of 28").
  const { s, raw } = liveRaw('mfa-ad-no-field');
  raw.id.identities[0].lastLogin = null;
  const dunderShape = SNAP.build(raw, { id: '11111111-2222-4333-8444-888888888888', instance: 'synth', env: s.env, pulledOn: s.pulledOn });
  const snaps = [...SCENARIOS.map(n => snapshotOf(n, { now: NOW, loaded })), ...LIVE.map(n => liveSnapshot(n, { loaded })), dunderShape];
  let seen = 0;
  for (const snap of snaps) for (const c of snap.checks) {
    if (c.status !== 'partial' || !c.pop || c.pop.passing !== c.pop.evaluated) continue;
    seen++;
    assert.ok(c.reason && typeof c.reason.code === 'string' && c.reason.code, `${snap.env.Name} ${c.key}`);
    assert.equal(typeof c.reason.text, 'string');
  }
  assert.ok(seen >= 1, 'the invariant was exercised');
});

test('L6: "28 of 28" beside IN PART names the real cause and a fix that matches it', () => {
  // Accounts with no sign-in recorded (Dunder: "Unused accounts disabled · IN PART · 28 of 28").
  const { s, raw } = liveRaw('mfa-ad-no-field');
  raw.id.identities[0].lastLogin = null;
  const stale = EVIDENCE.score({ ...raw, pulledOn: s.pulledOn }).checks.find(c => c.key === 'stale');
  assert.equal(stale.status, 'partial');
  assert.equal(stale.pop.passing, stale.pop.evaluated);
  assert.equal(stale.reason.code, 'noSignInData');
  assert.equal(stale.reason.n, 1);
  assert.doesNotMatch(stale.reason.fix, /Identity & access|Licence reconciliation/, 'no Ops Portal page names');
  // Anti-malware with protection data missing on some endpoints.
  const r2 = liveRaw('daily-5d');
  r2.raw.cov = { ...r2.raw.cov, windows: [], devices: r2.raw.cov.devices.map(d => ({ ...d, edr: [], antivirus: [], inspectors: d.inspectors.filter(i => !/crowdstrike|senteon|threatlocker/i.test(i.alias)) })) };
  const mal = EVIDENCE.score({ ...r2.raw, pulledOn: r2.s.pulledOn }).checks.find(c => c.key === 'malware');
  if (mal.status === 'partial' && mal.pop.passing === mal.pop.evaluated) assert.equal(mal.reason.code, 'noProtectionData');
  // The snapshot keeps the reason.
  const kept = SNAP.build({ ...raw }, { id: '11111111-2222-4333-8444-777777777777', instance: 'synth', env: s.env, pulledOn: s.pulledOn }).checks.find(c => c.key === 'stale');
  assert.deepEqual(kept.reason, { code: 'noSignInData', n: 1, text: stale.reason.text, fix: stale.reason.fix });
});

// ---------------------------------------------------------------- L7 ----------------------------------------------
test('L7: Duo enrolment "False", "FALSE" and a missing field are not enrolled / unknown, never enrolled', () => {
  const { s, raw } = liveRaw('string-booleans');
  const users = raw.id.duo.users;
  const id = IDENTITY.compute({ ...raw.id, pulledOn: s.pulledOn });
  const stateOf = u => { const r = id.rows.find(x => (x.email || '').toLowerCase() === String(u.e).toLowerCase()); return r && r.duo; };
  assert.equal(stateOf(users[0]), 'not-enrolled', '"False"');
  assert.equal(stateOf(users[1]), 'not-enrolled', '"FALSE"');
  assert.equal(stateOf(users[2]), 'unknown', 'missing');
  const group = id.groups.find(g => g.key === 'bypass');
  assert.ok(group.items.some(i => i.d === 'Not enrolled in Duo'));
  assert.ok(group.items.some(i => i.d === 'Duo enrolment not reported'));
  // The not-enrolled admins now fail admin MFA (before: counted as enrolled, a false PASS risk).
  const base = engine('fresh-daily').checks.find(c => c.key === 'privMfa');
  const now = engine('string-booleans').checks.find(c => c.key === 'privMfa');
  assert.ok(now.pop.passing < base.pop.passing, `admins with MFA: ${base.pop.passing} → ${now.pop.passing}`);
});

test('L7: Windows agent flags: a missing signature-age flag is unknown, "False" is off, a missing firewall profile is unknown', () => {
  const { s, raw } = liveRaw('string-booleans');
  const cov = COVERAGE.compute({ ...raw.cov, pulledOn: s.pulledOn });
  const host = name => cov.rows.find(r => r.host === String(name).split('.')[0].toUpperCase());
  const [w0, w1, w2] = raw.cov.windows;
  assert.equal(w0.sigOld, undefined);
  // Every agent says Defender is on ("True") but none says whether its signatures are current: never "ok" under Defender.
  const allMissing = { ...raw.cov, windows: raw.cov.windows.map(w => ({ ...w, av: 'True', rtp: 'True', sigOld: undefined })) };
  const rows = COVERAGE.compute({ ...allMissing, pulledOn: s.pulledOn }).rows.filter(r => r.protection !== 'edr' && raw.cov.windows.some(w => host(w.name) && host(w.name).id === r.id));
  assert.ok(rows.length, 'precondition: devices protected by Defender alone');
  for (const r of rows) assert.equal(r.defender, 'none', `${r.host}: sigOld missing is unknown, not "up to date"`);
  assert.equal(host(w1.name).firewall, 'bad', 'Private profile "False"');
  assert.equal(host(w2.name).firewall, 'none', 'Public profile missing: unknown, not off and not on');
  const hostFw = engine('string-booleans').checks.find(c => c.key === 'hostFw');
  const fresh = engine('fresh-daily').checks.find(c => c.key === 'hostFw');
  assert.equal(hostFw.pop.evaluated, fresh.pop.evaluated - 1, 'the unknown device is not evaluated');
});

// ---------------------------------------------------------------- L4 (main side) -----------------------------------
test('L4: coverage.upkeep counts inspectors by the report\'s schedule words (failing, not scheduled, overdue)', () => {
  const u = upkeepOf([{ health: 'Failing' }, { health: 'Stale' }, { health: 'Due' }, { health: 'Fresh' }, { health: 'Inactive' }, { health: 'Fresh', every: 'Not scheduled' }]);
  assert.deepEqual(u, { of: 6, onSchedule: 1, overdue: 2, failing: 1, notScheduled: 2 });
  const snap = liveSnapshot('daily-5d-backup-failing', { loaded });
  const cov = coverageOf(snap, RECENCY.LIMITS, { loaded });
  assert.ok(cov.upkeep.overdue > 30 && cov.upkeep.failing >= 1, JSON.stringify(cov.upkeep));
});
