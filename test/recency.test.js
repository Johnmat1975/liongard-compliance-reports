// WP6 recency (spec D4, AC-08) and string booleans (D2: the skills' traps as test cases).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const BOOL = require('../src/main/report/bool');
const RECENCY = require('../src/main/report/recency');
const loader = require('../src/main/report/loader');
const { rollup, wordOf } = require('../src/main/report/rollup');
const { snapshotOf } = require('./helpers/scenarios');

const NOW = '2026-11-30T10:00:00.000Z';
const loaded = loader.loadDefault();
const run = (name, opts) => rollup(snapshotOf(name, { now: NOW, loaded }), loaded, opts);
const check = (r, key) => r.checks.find(c => c.key === key);
const control = (r, pack, id) => r.frameworks.find(f => f.id === pack).controls.find(c => c.id === id);

// ---------- String booleans ----------
test('toBool: the string-boolean table (a truthiness filter would keep "False")', () => {
  const TABLE = [
    [true, true], [false, false], [1, true], [0, false], [2, null], [NaN, null],
    ['true', true], ['True', true], ['TRUE', true], [' yes ', true], ['Y', true], ['1', true], ['on', true], ['Enabled', true], ['"True"', true], ['Active', true],
    ['false', false], ['False', false], ['FALSE', false], ['no', false], ['N', false], ['0', false], ['off', false], ['Disabled', false], ['"false"', false], ['Not Enforced', false],
    ['', null], ['  ', null], ['N/A', null], ['unknown', null], ['null', null], ['Success', null], ['2019-03-14', null],
    [null, null], [undefined, null], [{}, null], [[], null], [[true], true], [['False'], false], [[true, false], null],
  ];
  for (const [v, want] of TABLE) assert.equal(BOOL.toBool(v), want, `toBool(${JSON.stringify(v)})`);
  // The trap itself: every one of these strings is truthy in JavaScript.
  const rows = ['False', 'false', 'No', '0', 'Disabled'].map(v => ({ mfa: v }));
  assert.equal(rows.filter(r => r.mfa).length, 5);
  assert.equal(rows.filter(r => BOOL.isTrue(r.mfa)).length, 0);
  assert.equal(rows.filter(r => BOOL.isFalse(r.mfa)).length, 5);
  assert.deepEqual(BOOL.countBool([{ v: 'True' }, { v: 'false' }, { v: 'n/a' }, {}], r => r.v), { yes: 1, no: 1, unknown: 2, of: 4 });
});

// ---------- Bands ----------
test('band: 0-30 current, 31-90 aging, over 90 or never stale; limits are one setting', () => {
  const B = RECENCY.band;
  assert.equal(B(0), 'current');
  assert.equal(B(30), 'current');
  assert.equal(B(31), 'aging');
  assert.equal(B(89), 'aging');
  assert.equal(B(90), 'aging');
  assert.equal(B(91), 'stale');
  assert.equal(B(null), 'stale');
  assert.equal(B(undefined), 'stale');
  assert.equal(B(10, { currentDays: 7, staleDays: 14 }), 'aging');
  assert.equal(B(15, { currentDays: 7, staleDays: 14 }), 'stale');
  // A bad setting falls back to the defaults: it can't hide staleness.
  assert.deepEqual(RECENCY.limitsOf({ currentDays: -1, staleDays: 'x' }), { currentDays: 30, staleDays: 90 });
  assert.deepEqual(RECENCY.limitsOf({ currentDays: 30, staleDays: 10 }), { currentDays: 30, staleDays: 90 });
  assert.equal(RECENCY.checkBand({ sources: null }), 'unknown');
  assert.equal(RECENCY.checkBand({ sources: { days: null } }), 'stale');
});

test('AC-08: source age 89 days scores with AGING', () => {
  const r = run('aging-89d');
  const mfa = check(r, 'privMfa');
  assert.equal(mfa.band, 'aging');
  assert.equal(mfa.status, 'fail');
  assert.equal(mfa.unread, false);
  const a74 = control(r, 'ce', 'A7.R4');
  assert.equal(a74.status, 'fail');
  assert.equal(a74.modifier, 'AGING');
  assert.equal(wordOf(a74), 'FAIL · AGING');
  // Scored: evidenced counts are the same as a fresh pull of the same data.
  const fresh = run('fresh-1h');
  for (const f of r.frameworks) {
    const g = fresh.frameworks.find(x => x.id === f.id);
    for (const k of ['evidenced', 'pass', 'part', 'fail']) assert.equal(f[k], g[k], `${f.id} ${k}`);
    assert.equal(g.aging, 0);
  }
  assert.ok(r.frameworks.find(f => f.id === 'ce').aging > 0);
});

test('AC-08: source age 91 days gives NO EVIDENCE · STALE, never a pass', () => {
  const r = run('stale-91d');
  for (const key of ['privMfa', 'mfa', 'malware', 'hostFw', 'stale', 'patch']) {
    const c = check(r, key);
    assert.equal(c.status, 'none', key);
    assert.equal(c.unread, true, key);
    assert.equal(c.staleSource, true, key);
    assert.equal(c.modifier, 'STALE', key);
  }
  const a74 = control(r, 'ce', 'A7.R4');
  assert.equal(a74.status, 'na');
  assert.equal(a74.noEvidence, true);
  assert.equal(wordOf(a74), 'NO EVIDENCE · STALE');
  for (const f of r.frameworks) {
    assert.equal(f.pass, 0, f.id);
    assert.ok(f.controls.every(c => !['pass', 'inpart', 'partial'].includes(c.status)), f.id);
  }
  // The same data 89 days old still had passes: the gate, not the data, made them No evidence.
  assert.ok(run('aging-89d').checks.some(c => c.status === 'pass'));
  // Gate off: the snapshot's own results come back (parity mode).
  assert.equal(check(run('stale-91d', { gates: { recency: false, estate: false } }), 'malware').status, 'pass');   // estate: R6 (M4) off too
});

test('never produced data counts as stale', () => {
  const r = run('never-inspected');
  const c = check(r, 'mfa');
  assert.equal(c.status, 'none');
  assert.equal(c.staleSource, true);
  assert.match(c.reasons.join(' '), /never produced data/);
});

// ---------- Backup fact recency (D4b) ----------
test('AC-08: a backup "Success" with a 2019 last run is IN PART "job recency not verified" (no date field in v0.1)', () => {
  const plain = run('backup-2019', { gates: { recency: false } });
  assert.equal(check(plain, 'backup').status, 'pass', 'the vendored engine passes it (the gap D4b closes)');
  const r = run('backup-2019');
  const b = check(r, 'backup');
  assert.equal(b.status, 'partial');
  assert.equal(b.was, 'pass');
  assert.deepEqual(b.reasons, [RECENCY.REASONS.jobUnverified]);
  // Every control the check feeds is at most IN PART, with the reason carried.
  for (const f of r.frameworks) for (const ct of f.controls.filter(c => c.checks.includes('backup') && !['awaiting', 'na'].includes(c.status))) {
    assert.ok(['partial', 'inpart', 'fail'].includes(ct.status), `${f.id} ${ct.id} ${ct.status}`);
    assert.ok(ct.reasons.includes('job recency not verified'), `${f.id} ${ct.id}`);
  }
  assert.equal(wordOf(control(r, 'e8', 'E8-RB')), 'IN PART');
});

test('backup with last-success dates: within 2 days passes, older fails (the date path)', () => {
  const snap = snapshotOf('backup-2019', { now: NOW, loaded });
  const b = snap.checks.find(c => c.key === 'backup');
  b.lastSuccess = [{ system: 'Veeam SPC - Northwind Demo', at: '2019-03-14T02:00:00.000Z' }];
  assert.equal(rollup(snap, loaded).checks.find(c => c.key === 'backup').status, 'fail');
  assert.equal(control(rollup(snap, loaded), 'e8', 'E8-RB').status, 'fail');
  b.lastSuccess = ['2026-11-29T02:00:00.000Z'];
  assert.equal(rollup(snap, loaded).checks.find(c => c.key === 'backup').status, 'pass');
  b.lastSuccess = ['2026-11-29T02:00:00.000Z', 'not a date'];
  assert.equal(rollup(snap, loaded).checks.find(c => c.key === 'backup').status, 'partial', 'an unreadable date proves nothing');
  assert.equal(RECENCY.factAge(['2026-11-27T09:00:00.000Z'], NOW), 3);
  assert.equal(RECENCY.factAge([], NOW), null);
});

test('a failing backup job the engine already reads stays FAIL', () => {
  assert.equal(check(run('backup-failed'), 'backup').status, 'fail');
});

test('AC-25: the recency and roll-up code never reads the clock without an argument', () => {
  for (const f of ['bool.js', 'recency.js', 'rollup.js']) {
    const src = fs.readFileSync(path.join(__dirname, '../src/main/report', f), 'utf8').replace(/\/\/.*$/gm, '');
    assert.doesNotMatch(src, /new Date\(\s*\)|Date\.now\(/, f);
  }
});

// ---------- FIX-A A6: a check's age comes from its evidence sources only ----------
// Northwind: Dark Web Monitoring (caps awareness + identity) is 32 days old; the identity inspectors are 3 days old.
const withDarkWeb = days => {
  const s = JSON.parse(JSON.stringify(snapshotOf('northwind', { now: NOW, loaded })));
  for (const src of s.sources) if (src.inspector === 'Dark Web Monitoring') src.ageDays = days;
  for (const c of s.checks) if (c.sources && c.sources.tools.includes('Dark Web Monitoring')) c.sources.days = days;   // the engine's rule: the oldest source
  return s;
};

test('FIX-A A6: a 32-day-old dark-web scan no longer ages the MFA, admin MFA and leavers checks', () => {
  const s = withDarkWeb(32);
  const r = rollup(s, loaded);
  for (const k of ['mfa', 'privMfa', 'leavers']) {
    const c = check(r, k);
    assert.equal(c.band, 'current', k);
    assert.equal(c.ageBasis, 'evidence', k);
    assert.notEqual(c.ageSource, 'Dark Web Monitoring', k);
    // Live fix L1: leavers counts disabled directory accounts, which the dark-web scan never contributed, so it isn't a
    // source of that check at all (not even an excluded one).
    if (k !== 'leavers') assert.deepEqual(c.sources.excluded, ['Dark Web Monitoring'], k);
    assert.ok(!c.sources.tools.includes('Dark Web Monitoring'), k);
  }
  // Live fix L1: training counts KnowBe4's licensed users; the dark-web scan contributed none of them, so it no longer
  // ages training either (FIX-A A6 kept it as training's evidence because it shares the awareness capability).
  const t = check(r, 'training');
  assert.equal(t.band, 'current');
  assert.equal(t.ageSource, 'KnowBe4');
});

test('FIX-A A6: at 91 days the dark-web scan doesn\'t turn a fresh MFA FAIL into NO EVIDENCE', () => {
  const r = rollup(withDarkWeb(91), loaded);
  const mfa = check(r, 'mfa');
  assert.equal(mfa.unread, false);
  assert.equal(mfa.status, 'fail');
  assert.equal(control(r, 'ce', 'A7.R4').status, 'fail');
  // Without the evidence-source rule (sources unknown) the old behaviour comes back: the stale source decides.
  const old = RECENCY.apply(withDarkWeb(91).checks, { pulledOn: NOW });
  assert.equal(old.find(c => c.key === 'mfa').unread, true, 'precondition: the engine age alone would make it stale');
});

test('FIX-A A6: GR-2 unchanged: when the real evidence is stale, the check is still NO EVIDENCE · STALE', () => {
  const s = withDarkWeb(2);
  for (const src of s.sources) if ((src.caps || []).includes('identity') && src.inspector !== 'Dark Web Monitoring') src.ageDays = 120;
  for (const c of s.checks) if (c.sources && c.sources.tools.includes('Active Directory')) c.sources.days = 120;
  const mfa = check(rollup(s, loaded), 'mfa');
  assert.equal(mfa.unread, true);
  assert.equal(mfa.staleSource, true);
  assert.equal(wordOf({ status: 'na', noEvidence: true, modifier: mfa.modifier }), 'NO EVIDENCE · STALE');
  assert.equal(mfa.sources.days, 120);
});

test('FIX-A A6: when the rows can\'t be rebuilt exactly, the engine\'s own age stands (never younger)', () => {
  const s = withDarkWeb(32);
  const c = s.checks.find(x => x.key === 'mfa');
  c.sources.of += 1;   // the engine saw one more source than the snapshot can name
  const out = RECENCY.apply([c], { pulledOn: NOW, sources: s.sources })[0];
  assert.equal(out.ageBasis, 'check');
  assert.equal(out.sources.days, 32);
  assert.equal(out.band, 'aging');
  assert.equal(out.ageSource, 'Dark Web Monitoring', 'it still names the source the age most likely came from');
  assert.equal(RECENCY.evidenceSources({ key: 'mfa', sources: null }, s.sources), null);
});
