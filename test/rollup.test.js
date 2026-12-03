// WP6 roll-up (spec D2, D3, D16, D19, AC-09, AC-11): packs read by report/rollup.js, legacy `checks` and new `lccs`.
const test = require('node:test');
const assert = require('node:assert/strict');
const loader = require('../src/main/report/loader');
const { rollup, wordOf, checksOfRow, WHY } = require('../src/main/report/rollup');
const { snapshotOf, SCENARIOS } = require('./helpers/scenarios');

const NOW = '2026-11-30T10:00:00.000Z';
const loaded = loader.loadDefault();
const snapOf = name => snapshotOf(name, { now: NOW, loaded });
const control = (r, pack, id) => r.frameworks.find(f => f.id === pack).controls.find(c => c.id === id);

test('AC-09: MFA on 46 of 47 users fails CE A7, PCI 8.4.2 and E8 MFA, and is IN PART for CIS 6.3', () => {
  const snap = snapOf('mfa-46-of-47');
  const mfa = snap.checks.find(c => c.key === 'mfa');
  assert.equal(mfa.status, 'pass', 'the vendored engine rounds 46 of 47 to 98% and passes it');
  assert.deepEqual([mfa.pop.passing, mfa.pop.evaluated], [46, 47]);
  const r = rollup(snap, loaded);
  assert.equal(control(r, 'ce', 'A7.R4').status, 'fail');
  assert.equal(control(r, 'ce', 'A7.R4').strict, true);
  assert.equal(control(r, 'ce-plus', 'A7.R4').status, 'fail');
  assert.equal(control(r, 'pci', '8.4.2').status, 'fail');
  assert.equal(control(r, 'e8', 'E8-MFA').status, 'fail');
  assert.equal(control(r, 'cis-ig1', '6.3').status, 'inpart');
  assert.equal(wordOf(control(r, 'cis-ig1', '6.3')).replace(/ · AGING$/, ''), 'IN PART');
  // The check itself is not rewritten: only the STRICT frameworks read the gap as a failure.
  assert.equal(r.checks.find(c => c.key === 'mfa').status, 'pass');
});

test('AC-11: a check has the same status in every framework that cites it', () => {
  for (const name of SCENARIOS) {
    const r = rollup(snapOf(name), loaded);
    const seen = new Map();
    for (const f of r.frameworks) for (const c of f.checks) {
      if (seen.has(c.key)) assert.equal(c.status, seen.get(c.key), `${name} ${f.id} ${c.key}`);
      else seen.set(c.key, c.status);
      assert.equal(c.status, r.checks.find(x => x.key === c.key).status);
    }
    // Controls citing exactly one check, with the same rating and the same strictness, read the same everywhere.
    const groups = new Map();
    for (const f of r.frameworks) {
      const pack = loaded.packs[f.id];
      f.controls.forEach((ct, i) => {
        const keys = checksOfRow(pack.controls[i], loaded.commonIndex);
        if (keys.length !== 1 || !['full', 'partial'].includes(ct.rating)) return;
        const g = `${keys[0]}|${ct.rating}|${(pack.strict || []).includes(keys[0])}`;
        if (groups.has(g)) assert.equal(ct.status, groups.get(g).status, `${name} ${f.id} ${ct.id} vs ${groups.get(g).where}`);
        else groups.set(g, { status: ct.status, where: `${f.id} ${ct.id}` });
      });
    }
  }
});

test('CE+ mode: the 37 CE rows read exactly as CE; the six test rows are NOT ASSESSED (Certification Body)', () => {
  for (const name of ['northwind', 'mfa-46-of-47', 'stale-91d']) {
    const r = rollup(snapOf(name), loaded);
    const ce = r.frameworks.find(f => f.id === 'ce'), plus = r.frameworks.find(f => f.id === 'ce-plus');
    assert.deepEqual(plus.controls.slice(0, 37).map(c => [c.id, c.status, c.why]), ce.controls.map(c => [c.id, c.status, c.why]));
    const tests = plus.controls.slice(37);
    assert.equal(tests.length, 6);
    for (const t of tests) {
      assert.equal(t.status, 'na');
      assert.equal(t.assessorTest, true);
      assert.equal(t.noEvidence, false);
      assert.equal(t.why, WHY.assessor);
      assert.equal(wordOf(t), 'NOT ASSESSED');
    }
    for (const k of ['evidenced', 'pass', 'part', 'fail']) assert.equal(plus[k], ce[k], `${name} ${k}`);
  }
});

test('GDPR Art 32: rows citing common controls roll up through their checks; governance rows await the MSP', () => {
  const r = rollup(snapOf('northwind'), loaded);
  const g = r.frameworks.find(f => f.id === 'gdpr32');
  const b = g.controls.find(c => c.id === '32(1)(b)');
  // ID-01 mfa, ID-02 privMfa, ID-07 leavers, EP-02 malware, EP-04 os, EP-05 patch: all read, and some fail.
  assert.equal(b.status, 'fail');
  assert.deepEqual([...b.checks].sort(), ['leavers', 'malware', 'mfa', 'os', 'patch', 'privMfa']);
  assert.equal(g.controls.find(c => c.id === '32(1)(c)').status, 'na', 'no backup inspector: no evidence');
  assert.equal(g.controls.find(c => c.id === '32(1)(c)').noEvidence, true);
  for (const id of ['32(1)(d)', '32(2)', '32(4)', '33', '34']) assert.equal(g.controls.find(c => c.id === id).status, 'awaiting', id);
  assert.equal(g.total, 8);
});

test('worst-of and IN PART: a partial-rated control never shows a plain pass', () => {
  for (const name of SCENARIOS) {
    const r = rollup(snapOf(name), loaded);
    for (const f of r.frameworks) for (const c of f.controls) {
      if (c.status === 'pass') assert.equal(c.rating, 'full', `${name} ${f.id} ${c.id}`);
    }
  }
});

test('marks: an attestation fills only a control with no result, never counts as a pass, and expires after 12 months', () => {
  const snap = snapOf('northwind');
  const base = rollup(snap, loaded, { now: NOW });
  const ce = base.frameworks.find(f => f.id === 'ce');
  const awaiting = ce.controls.find(c => c.status === 'awaiting');
  const failing = ce.controls.find(c => c.status === 'fail');
  const marks = {
    [awaiting.key]: { state: 'attested', at: '2026-01-15T00:00:00.000Z' },
    [failing.key]: { state: 'attested', at: '2026-11-01T00:00:00.000Z' },
  };
  const r = rollup(snap, loaded, { now: NOW, marks });
  const a = control(r, 'ce', awaiting.id), f = control(r, 'ce', failing.id);
  assert.equal(a.status, 'attested');
  assert.equal(wordOf(a), 'ATTESTED');
  assert.equal(f.status, 'fail', 'evidence wins');
  assert.equal(f.mark.superseded, true);
  const fw = r.frameworks.find(x => x.id === 'ce');
  assert.equal(fw.pass, ce.pass);
  assert.equal(fw.evidenced, ce.evidenced);
  assert.equal(fw.attested, 1);
  // Measured from the report clock, not the pull: 13 months after it was recorded it has expired.
  const later = rollup(snap, loaded, { now: '2027-02-16T00:00:00.000Z', marks });
  assert.equal(control(later, 'ce', awaiting.id).status, 'expired');
  assert.equal(wordOf(control(later, 'ce', awaiting.id)), 'AWAITING ATTESTATION');
  // An `until` past 12 months doesn't extend it; one with no record date has expired.
  const long = rollup(snap, loaded, { now: '2027-02-16T00:00:00.000Z', marks: { [awaiting.key]: { state: 'attested', at: '2026-01-15T00:00:00.000Z', until: '2030-01-01T00:00:00.000Z' } } });
  assert.equal(control(long, 'ce', awaiting.id).status, 'expired');
  const undated = rollup(snap, loaded, { now: NOW, marks: { [awaiting.key]: { state: 'attested' } } });
  assert.equal(control(undated, 'ce', awaiting.id).status, 'expired');
});

test('marks: an accepted risk keeps the failure and still counts in the fail total', () => {
  const snap = snapOf('northwind');
  const failing = rollup(snap, loaded).frameworks.find(f => f.id === 'pci').controls.find(c => c.status === 'fail');
  const r = rollup(snap, loaded, { now: NOW, marks: { [failing.key]: { state: 'exception', at: '2026-11-01T00:00:00.000Z', until: '2027-05-01T00:00:00.000Z', approver: 'Synthetic Client' } } });
  const c = control(r, 'pci', failing.id);
  assert.equal(c.status, 'risk');
  assert.equal(wordOf(c).startsWith('RISK ACCEPTED'), true);
  const before = rollup(snap, loaded).frameworks.find(f => f.id === 'pci'), after = r.frameworks.find(f => f.id === 'pci');
  assert.equal(after.fail, before.fail);
  assert.equal(after.risk, 1);
  const expired = rollup(snap, loaded, { now: '2027-06-01T00:00:00.000Z', marks: { [failing.key]: { state: 'exception', until: '2027-05-01T00:00:00.000Z' } } });
  assert.equal(control(expired, 'pci', failing.id).status, 'fail');
});

test('rollup: chosen packs only, missing packs reported, bad input refused', () => {
  const snap = snapOf('northwind');
  const r = rollup(snap, loaded, { packIds: ['gdpr32', 'ce', 'nope'] });
  assert.deepEqual(r.frameworks.map(f => f.id), ['gdpr32', 'ce']);
  assert.deepEqual(r.missing, ['nope']);
  assert.equal(r.now, snap.pulledOn, 'the clock defaults to the evidence date');
  assert.throws(() => rollup({}, loaded), /snapshot/);
  assert.throws(() => rollup(snap, {}), /packs/);
  assert.throws(() => rollup(snap, loaded, { now: 'not a date' }), /clock/);
  // Plain data, and the snapshot isn't touched.
  const copy = JSON.parse(JSON.stringify(snap));
  rollup(snap, loaded);
  assert.deepEqual(snap, copy);
  assert.deepEqual(JSON.parse(JSON.stringify(r)), r);
});

test('wordOf: the fixed vocabulary (D16); anything unknown is never a pass', () => {
  assert.equal(wordOf({ status: 'pass', modifier: null }), 'PASS');
  assert.equal(wordOf({ status: 'inpart', modifier: 'AGING' }), 'IN PART · AGING');
  assert.equal(wordOf({ status: 'recorded' }), 'ATTESTED');
  assert.equal(wordOf({ status: 'awaiting', modifier: 'AGING' }), 'AWAITING ATTESTATION');
  assert.equal(wordOf({ status: 'na', noEvidence: true, modifier: null }), 'NO EVIDENCE');
  assert.equal(wordOf({ status: 'na', noEvidence: false }), 'NOT ASSESSED');
  assert.equal(wordOf({ status: 'weird' }), 'NO EVIDENCE');
});
