// WP8: the claim linter (spec D12, GR-7, AC-17). Warn, never block or rewrite; each warning needs an acknowledgement
// recorded with the user and the time; issue is blocked while any is unacknowledged.
const test = require('node:test');
const assert = require('node:assert/strict');
const EDITS = require('../src/main/report/edits');
const LINT = require('../src/main/report/lint');
const { NOW, loaded, stateOf, build, controlWith } = require('./helpers/report-fixture');

const base = build(stateOf());
const FAIL = controlWith(base, ['fail'], ['ce']);
const NOEV = Object.values(base.locked.controls).find(c => c.noEvidence);
const lintOf = ops => { const st = stateOf({}, ops); const m = build(st); return { st, m, r: LINT.lint(m, st.draft.acks) }; };
// FIX-A A3 re-rated the malware and dmarc rows to partial; they were the last "full" rows, so no shipped pack can print
// PASS today. The PASS case below marks one evidenced control as PASS in the built model (a future full row).
const asPass = (m, key) => { const c = m.locked.controls[key]; c.status = 'pass'; c.word = 'PASS'; return m; };
const PASS = controlWith(base, ['inpart', 'partial', 'fail'], ['ce']);

test('AC-17: "Fully compliant" on a FAIL control warns; issue stays blocked until the warning is acknowledged', () => {
  const { st, m, r } = lintOf([{ op: 'commentary', controlKey: FAIL.key, text: 'Fully compliant.' }]);
  const codes = r.warnings.map(w => w.code).sort();
  assert.deepEqual(codes, ['assurance', 'contradiction']);
  const contra = r.warnings.find(w => w.code === 'contradiction');
  assert.equal(contra.controlKey, FAIL.key);
  assert.match(contra.message, /reads as a pass, but Liongard shows this control as FAIL/);
  assert.equal(r.unacknowledged, 2);
  // The linter changes nothing: the text and the status are as written.
  assert.equal(m.locked.controls[FAIL.key].status, 'fail');
  assert.equal(m.blocks[m.locked.controls[FAIL.key].commentary].text, 'Fully compliant.');
  // Acknowledge one: still blocked. Both: unblocked, each stored with the user and the time.
  const env = { clock: '2026-11-30T11:15:00.000Z', author: 'Pat Preparer', loaded };
  let s2 = EDITS.apply(st, { op: 'ack', warning: r.warnings[0] }, env);
  assert.equal(LINT.lint(build(s2), s2.draft.acks).unacknowledged, 1);
  s2 = EDITS.apply(s2, { op: 'ack', warning: r.warnings[1] }, env);
  const after = LINT.lint(build(s2), s2.draft.acks);
  assert.equal(after.unacknowledged, 0);
  for (const w of after.warnings) {
    assert.equal(w.acknowledged, true);
    assert.equal(w.ack.by, 'Pat Preparer');
    assert.equal(w.ack.at, '2026-11-30T11:15:00.000Z');
  }
  // An acknowledgement needs a named user.
  assert.throws(() => EDITS.apply(st, { op: 'ack', warning: r.warnings[0] }, { clock: NOW, author: '', loaded }), /Prepared by/);
});

test('contradiction: pass words warn on FAIL, IN PART and NO EVIDENCE controls, not on a PASS control', () => {
  const p = lintOf([{ op: 'commentary', controlKey: PASS.key, text: 'This passes and is in place.' }]);
  assert.equal(LINT.lint(asPass(p.m, PASS.key), p.st.draft.acks).warnings.length, 0);
  const noev = lintOf([{ op: 'commentary', controlKey: NOEV.key, text: 'Backups are in place.' }]).r;
  assert.deepEqual(noev.warnings.map(w => w.code), ['contradiction']);
  // A legitimate future-tense sentence still warns (D12: warn, acknowledge), then is accepted.
  const fut = lintOf([{ op: 'commentary', controlKey: FAIL.key, text: 'Will be compliant once MFA is rolled out.' }]).r;
  assert.ok(fut.warnings.some(w => w.code === 'contradiction'));
  // Findings linked to a failing control are checked too.
  const fnd = lintOf([{ op: 'finding', finding: { title: 'MFA gap resolved', severity: 'high', controls: [FAIL.key] } }]).r;
  assert.ok(fnd.warnings.some(w => w.code === 'contradiction' && w.term === 'resolved'));
});

test('assurance words warn wherever the MSP writes them', () => {
  for (const text of ['The client is certified.', 'This meets the standard.', 'Passed the audit last year.', 'Guaranteed secure.', '100% compliant']) {
    const r = lintOf([{ op: 'narrative', text }]).r;
    assert.ok(r.warnings.some(w => w.code === 'assurance'), text);
  }
  assert.equal(lintOf([{ op: 'narrative', text: 'Good progress on device management this quarter.' }]).r.warnings.length, 0);
  const reason = lintOf([{ op: 'hideGroup', packId: 'ce', group: 'A4', reason: 'Fully compliant via the landlord' }]).r;
  assert.ok(reason.warnings.some(w => w.code === 'assurance'));
});

test('numbers: a number not in the cited data warns; cited populations, percentages, years and control IDs do not', () => {
  const mfa = base.locked.checks.mfa;
  const ctl = mfa.controls.find(k => k.startsWith('c:CE:'));
  const c = base.locked.controls[ctl];
  const ok = `${mfa.pop.passing} of ${mfa.pop.evaluated} people (${Math.round(mfa.pop.passing / mfa.pop.evaluated * 100)}%) per ${c.id} in 2026.`;
  assert.deepEqual(lintOf([{ op: 'commentary', controlKey: ctl, text: ok }]).r.warnings.filter(w => w.code === 'number'), []);
  const badNum = lintOf([{ op: 'commentary', controlKey: ctl, text: '999 people are covered.' }]).r;
  assert.deepEqual(badNum.warnings.map(w => [w.code, w.term]), [['number', '999']]);
  const pct = lintOf([{ op: 'narrative', text: 'We are 73.5% of the way there.' }]).r;
  assert.ok(pct.warnings.some(w => w.code === 'number' && w.term === '73.5%'));
});

test('acknowledgement ids are stable for the same word and status, and new when the status changes', () => {
  const { r } = lintOf([{ op: 'commentary', controlKey: FAIL.key, text: 'Fully compliant.' }]);
  const again = lintOf([{ op: 'commentary', controlKey: FAIL.key, text: 'Now: fully compliant. Really.' }]).r;
  // Same block id (commentary keeps its id when rewritten), same words → same ids.
  assert.deepEqual(new Set(again.warnings.map(w => w.id)).size, again.warnings.length);
  const id = r.warnings.find(w => w.code === 'contradiction').id;
  assert.equal(id, LINT.wid(r.warnings[0].blockId, 'contradiction', 'compliant', 'fail'));
  assert.notEqual(id, LINT.wid(r.warnings[0].blockId, 'contradiction', 'compliant', 'risk'));
  // The starter summary (origin template) is never linted.
  assert.equal(LINT.lint(base).warnings.length, 0);
});
