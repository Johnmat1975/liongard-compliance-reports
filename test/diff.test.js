// WP8: Run again and the four-bucket change set (spec D18, GR-8, AC-20 at model level).
const test = require('node:test');
const assert = require('node:assert/strict');
const EDITS = require('../src/main/report/edits');
const MODEL = require('../src/main/report/model');
const DIFF = require('../src/main/report/diff');
const { NOW, loaded, stateOf, build, snap, controlWith, ids } = require('./helpers/report-fixture');

const Q2 = '2027-02-28T10:00:00.000Z';
const clone = v => JSON.parse(JSON.stringify(v));

// Quarter 1: northwind as it is, except the training check couldn't be read (no evidence).
function q1Snapshot() {
  const s = clone(snap('northwind'));
  const d = s.checks.find(c => c.key === 'training');
  Object.assign(d, { status: 'none', unread: true, items: [] });
  return s;
}
// Quarter 2, three months on: MFA fixed with the same inspectors; the training platform now reads, everyone enrolled.
function q2Snapshot() {
  const s = clone(snap('northwind'));
  s.id = '22222222-2222-4333-8444-555555555555';
  const shift = Date.parse(Q2) - Date.parse(s.pulledOn);
  s.pulledOn = s.finishedOn = Q2;
  if (s.scope) { s.scope.to = Q2; s.scope.from = new Date(Date.parse(s.scope.from) + shift).toISOString(); }
  const mfa = s.checks.find(c => c.key === 'mfa');
  Object.assign(mfa, { status: 'pass', items: [], pop: { ...mfa.pop, passing: mfa.pop.evaluated } });
  const d = s.checks.find(c => c.key === 'training');
  Object.assign(d, { status: 'pass', unread: false, items: [], pop: { ...d.pop, passing: d.pop.evaluated } });
  return s;
}

function quarterOne() {
  const m0 = build(stateOf());
  const fail = controlWith(m0, ['fail'], ['ce']);
  const awaiting = controlWith(m0, ['awaiting'], ['ce']);
  const st = stateOf({}, [
    { op: 'narrative', text: 'Quarter one: MFA is the priority.' },
    { op: 'commentary', controlKey: fail.key, text: 'Rollout booked.' },
    { op: 'finding', finding: { title: 'Shared admin account', severity: 'high', controls: [fail.key] } },
    { op: 'finding', finding: { title: 'Old printer', severity: 'low', status: 'closed' } },
    { op: 'recommendation', recommendation: { title: 'Enrol MFA', checks: ['mfa'] } },
    // Attested in Dec 2025: expires Dec 2026, before quarter two.
    { op: 'attest', controlKey: awaiting.key, who: 'Jo Client', role: 'IT lead', document: 'Scope v1', date: '2025-12-15' },
    { op: 'risk', controlKey: fail.key, approver: 'Jo Client', reason: 'Waiting for licences', until: '2027-01-31' },
  ]);
  const issuedDraft = { ...st.draft, state: 'issued' };
  const issued = MODEL.build(q1Snapshot(), loaded, null, { draft: issuedDraft, register: st.register }, NOW, { msp: { name: 'Contoso IT' }, purpose: 'export' });
  return { st, issuedDraft, issued, fail, awaiting };
}

test('AC-20: run again carries the MSP layer, hides carried text from export until confirmed, and expires overlays', () => {
  const { st, issuedDraft, issued, fail, awaiting } = quarterOne();
  assert.equal(issued.locked.controls[fail.key].word, 'RISK ACCEPTED');
  assert.equal(issued.locked.controls[awaiting.key].word, 'ATTESTED');
  const statusOf = k => issued.locked.controls[k] && issued.locked.controls[k].status;
  const next = EDITS.runAgain(issuedDraft, { id: 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff', clock: Q2, statusOf, issuedVersion: 1, issuedAt: NOW });
  assert.equal(next.state, 'draft');
  assert.deepEqual(next.prior, { reportId: issuedDraft.id, version: 1, issuedAt: NOW });
  assert.equal(next.snapshotId, null);
  assert.deepEqual(next.frameworks, issuedDraft.frameworks);
  assert.equal(next.template, issuedDraft.template);
  assert.equal(next.findings.length, 1, 'closed findings printed last time; only open ones carry');
  for (const b of [next.narrative, next.commentary[fail.key], next.findings[0], next.recommendations[0]]) assert.deepEqual(b.carried && b.carried.confirmed, false);
  assert.equal(next.commentary[fail.key].carried.statusThen, 'risk');

  const state = { draft: next, register: st.register };
  const opts = { snapshot: q2Snapshot(), clock: Q2, prior: issued };
  const preview = build(state, opts);
  const exported = build(state, { ...opts, purpose: 'export' });
  // Preview shows carried items flagged; the export leaves them out (GR-8) and falls back to the starter summary.
  assert.equal(preview.blocks.narrative.carried.label, 'Carried from v1: confirm');
  assert.equal(preview.blocks.narrative.text, 'Quarter one: MFA is the priority.');
  const dump = JSON.stringify(exported);
  for (const t of ['Quarter one: MFA is the priority.', 'Rollout booked.', 'Shared admin account', 'Enrol MFA']) assert.ok(!dump.includes(t), t);
  assert.equal(exported.blocks.narrative.origin, 'template');
  assert.equal(preview.issues.unconfirmedCarried.length, 4);
  // A carried comment whose control changed says so (the risk expired at the end of January: plain FAIL).
  const com = preview.blocks[preview.locked.controls[fail.key].commentary];
  assert.equal(com.carried.statusChanged, true);
  assert.equal(com.carried.statusNow, 'fail');
  // Expired attestation → AWAITING; expired risk → plain FAIL.
  assert.equal(preview.locked.controls[awaiting.key].word, 'AWAITING ATTESTATION');
  assert.match(preview.locked.controls[fail.key].word, /^FAIL/);
  // Confirming brings an item back into the export.
  const env = { clock: Q2, author: 'Pat Preparer', loaded };
  let s2 = EDITS.apply(state, { op: 'confirm', id: next.narrative.id }, env);
  s2 = EDITS.apply(s2, { op: 'confirm', id: fail.key }, env);
  const ex2 = build(s2, { ...opts, purpose: 'export' });
  assert.equal(ex2.blocks.narrative.text, 'Quarter one: MFA is the priority.');
  assert.ok(ex2.locked.controls[fail.key].commentary);
  assert.equal(ex2.issues.unconfirmedCarried.length, 2);
  // Rewriting a carried item also confirms it.
  const s3 = EDITS.apply(state, { op: 'narrative', text: 'Quarter two view.' }, env);
  assert.equal(s3.draft.narrative.carried, null);
});

test('AC-20: the change set puts No evidence → Pass under Coverage and Fail → Pass with the same source under Real', () => {
  const { st, issuedDraft, issued, fail, awaiting } = quarterOne();
  const next = EDITS.runAgain(issuedDraft, { id: 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff', clock: Q2, issuedVersion: 1, issuedAt: NOW });
  const m = build({ draft: next, register: st.register }, { snapshot: q2Snapshot(), clock: Q2, prior: issued });
  const { buckets, counts } = DIFF.diff(issued, m);
  const real = buckets.real.find(x => x.key === 'mfa');
  assert.ok(real, 'MFA fixed with the same inspectors is a real change');
  assert.equal(real.fromStatus, 'fail');
  assert.equal(real.toStatus, 'pass');
  assert.ok(!buckets.coverage.some(x => x.key === 'mfa'));
  const cov = buckets.coverage.find(x => x.key === 'training');
  assert.ok(cov, 'a newly readable area is a coverage change');
  assert.equal(cov.fromStatus, 'none');
  assert.equal(cov.toStatus, 'pass');
  assert.ok(!buckets.real.some(x => x.key === 'training'));
  // MSP layer: the attestation and the risk acceptance expired; the closed finding was not carried.
  assert.ok(buckets.msp.some(x => x.key === awaiting.key && /Attestation expired/.test(x.note)));
  assert.ok(buckets.msp.some(x => x.key === fail.key && /Risk acceptance expired/.test(x.note)));
  assert.equal(buckets.framework.length, 0);
  assert.deepEqual(counts, Object.fromEntries(Object.entries(buckets).map(([k, v]) => [k, v.length])));
  // The model's own "What changed since <date>" section carries the same buckets.
  const ch = m.sections.find(s => s.id === 'changes');
  assert.equal(ch.on, true);
  assert.match(ch.title, /^What changed since 2026-11-30$/);
  assert.deepEqual(ch.buckets, buckets);
});

test('change set: a framework version change, a source change and a closed finding land in their buckets', () => {
  const st = stateOf({}, [{ op: 'finding', finding: { title: 'Shared admin account', severity: 'high' } }]);
  const prev = build(st);
  const fid = st.draft.findings[0].id;
  const env = { clock: NOW, author: 'Pat', loaded, newId: ids('x') };
  const closed = EDITS.apply(st, { op: 'finding', finding: { id: fid, title: 'Shared admin account', severity: 'high', status: 'closed' } }, env);
  const s2 = clone(snap('northwind'));
  const os = s2.checks.find(c => c.key === 'os');
  Object.assign(os, { status: 'pass', items: [], pop: { ...os.pop, passing: os.pop.evaluated }, sources: { ...os.sources, tools: ['Some Other RMM'] } });
  const next = build(closed, { snapshot: s2 });
  const fake = clone(prev);
  fake.locked.frameworks.find(f => f.id === 'ce').version = '2025.06';
  const d = DIFF.diff(fake, next);
  assert.ok(d.buckets.framework.some(x => x.key === 'ce' && x.from === '2025.06'));
  assert.ok(d.buckets.coverage.some(x => x.key === 'os' && /different set of inspectors/.test(x.note)));
  assert.ok(!d.buckets.real.some(x => x.key === 'os'));
  assert.ok(d.buckets.msp.some(x => x.kind === 'finding' && x.key === fid));
  assert.deepEqual(DIFF.diff(null, next).counts, { real: 0, coverage: 0, framework: 0, msp: 0 });
});
