// WP13: Report history (S8): versions per client, open read-only, Run again, Compare, and AC-20 end to end on the
// quarter-one → quarter-two scenario pair. jsdom over the real main-side handlers (test/helpers/wp13.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { viewText, buttonNamed } = require('./helpers/renderer');
const { boot13, issueReport, q2Snapshot, Q2, NOW } = require('./helpers/wp13');
const R = require('../src/main/ipc/report');
const X = require('../src/main/ipc/export');
const SNAP = require('../src/main/report/snapshot');

const ROOT = path.join(__dirname, '..');
const AXE = fs.readFileSync(path.join(ROOT, 'node_modules/axe-core/axe.min.js'), 'utf8');
async function axe(b, label) {
  if (!b.w.axe) b.w.eval(AXE);
  const r = await b.w.axe.run(b.doc, { rules: { 'color-contrast': { enabled: false } } });
  assert.deepEqual(JSON.parse(JSON.stringify(r.violations.map(v => `${v.id} (${v.nodes.length}): ${v.nodes.slice(0, 2).map(n => n.target.join(' ')).join(' | ')}`))), [], `${label}: axe-core violations`);
}
function structure(doc, label) {
  const view = doc.getElementById('view');
  assert.equal(view.querySelectorAll('h1').length, 1, `${label}: one h1`);
  for (const a of doc.querySelectorAll('a[href]')) assert.equal(a.getAttribute('href'), '#main', `${label}: buttons, not hash links`);
  for (const b of view.querySelectorAll('button')) {
    assert.ok((b.getAttribute('aria-label') || b.textContent).trim(), `${label}: every button has a name`);
    assert.equal(b.getAttribute('type'), 'button', `${label}: buttons say their type`);
  }
  for (const i of view.querySelectorAll('input, select, textarea')) assert.ok((i.id && doc.querySelector(`label[for="${i.id}"]`)) || i.getAttribute('aria-label'), `${label}: ${i.id} has a label`);
  assert.doesNotMatch(view.textContent, /\bundefined\b|\bNaN\b|\[object Object\]|\bnull\b/, `${label}: no leaked placeholders`);
}
// Answer the open confirm dialog with its confirm button.
const confirmOpen = async (b, re) => { const d = b.doc.querySelector('dialog.app-dialog'); assert.ok(d, 'a confirm dialog is open'); [...d.querySelectorAll('button')].find(x => re.test(x.textContent)).click(); d.dispatchEvent(new b.w.Event('close')); await b.settle(10); };

// Quarter one, issued: commentary on a FAIL control, an attestation that expires before quarter two (Dec 2025 + 12
// months), an accepted risk that expires at the end of January, and a finding. Returns the issued report and keys.
async function quarterOne(b) {
  const ctx = b.ctx;
  await b.lgcr.brand.save({ name: 'Contoso IT', preparedBy: { name: 'Pat Preparer', role: 'vCIO' }, language: 'en-GB' });
  const v = R.handlers.create({ frameworks: ['ce', 'gdpr32', 'cis-ig1'], primary: 'ce', title: 'Quarterly cyber review', layout: 'combined' }, ctx);   // one file (WP13); per-framework: mf-one-report-per-framework.test.js
  const C = v.model.locked.controls;
  const ce = Object.values(C).filter(c => c.packId === 'ce');
  const failMfa = ce.find(c => c.status === 'fail' && c.checks.includes('mfa'));
  const failOther = ce.find(c => c.status === 'fail' && !c.checks.includes('mfa') && !c.checks.includes('training'));
  const awaiting = ce.find(c => c.status === 'awaiting');
  assert.ok(failMfa && failOther && awaiting, 'the scenario has the controls this test needs');
  R.handlers.save({ reportId: v.draft.id, ops: [
    { op: 'narrative', text: 'Quarter one: MFA is the priority.' },
    { op: 'commentary', controlKey: failMfa.key, text: 'MFA rollout booked for January.' },
    { op: 'finding', finding: { title: 'Shared admin account', severity: 'high', description: 'One admin login is shared.', recommendation: 'Give each admin their own.', owner: 'Jo Client', due: '2027-01-31', controls: [failOther.key], status: 'open' } },
    { op: 'attest', controlKey: awaiting.key, who: 'Jo Client', role: 'IT lead', document: 'Scope v1', date: '2025-12-15' },
    { op: 'risk', controlKey: failOther.key, approver: 'Jo Client', reason: 'Waiting for licences', until: '2027-01-31', compensating: 'Monitoring' },
  ] }, ctx);
  const iv = await issueReport(ctx, v.draft.id);
  assert.equal(iv.draft.state, 'issued');
  return { reportId: v.draft.id, failMfa, failOther, awaiting, issuedModel: iv.model };
}

test('S8 empty state: no issued reports yet offers the drafts and a new report, never a placeholder', async () => {
  const b = await boot13();
  R.handlers.create({ frameworks: ['ce'] }, b.ctx);
  await b.App.go('history'); await b.settle(10);
  assert.match(viewText(b.doc), /No issued reports for Northwind Demo yet/);
  assert.ok(buttonNamed(b.doc, /^Continue a draft \(1\)$/));
  structure(b.doc, 'history empty');
  await axe(b, 'history empty');
  b.close();
});

test('AC-20 end to end: issue Q1, Run again from history, the pull lands, the builder opens on a draft with carried text flagged; Compare sorts the change set', async () => {
  const b = await boot13();
  const q1 = await quarterOne(b);

  // History lists the issued report with its version, Open, Run again, Exports.
  await b.App.go('history'); await b.settle(10);
  const card = b.doc.querySelector('.app-hist-card');
  assert.match(card.textContent, /Quarterly cyber review/);
  assert.match(card.textContent, /Issued · version 1/);
  // UI review U2: frameworks by name, the lead marked (not pack ids in capitals).
  assert.match(card.textContent, /Cyber Essentials v[\d.]+ \(Danzell\) \(lead\), GDPR \/ UK GDPR Article 32, CIS Controls v8\.1 \(IG1\)/);
  assert.ok(buttonNamed(b.doc, /^Open version 1 of Quarterly cyber review, read-only$/));
  structure(b.doc, 'history');
  await axe(b, 'history');

  // Quarter two: the clock moves on; Run again pulls fresh evidence (the fake pull saves the Q2 snapshot, then lands).
  b.ctx.now = () => new Date(Q2);
  b.main.onRun = view => { SNAP.save(b.ctx.store, q2Snapshot()); b.emit({ runId: view.runId, envId: 9001, state: 'done', snapshotId: q2Snapshot().id, finishedOn: Q2 }); };
  buttonNamed(b.doc, /^Run again$/).click(); await b.settle(4);
  assert.match(b.doc.querySelector('dialog.app-dialog').textContent, /stays out of every export until you confirm/);
  await confirmOpen(b, /^Run again$/);
  await b.settle(20);
  assert.deepEqual(b.main.runs.map(r => r.payload), [{ packs: ['ce', 'gdpr32', 'cis-ig1'] }], 'the pull is for the report’s frameworks');
  assert.equal(b.App.currentScreen(), 'builder', 'the builder opens once the pull lands');
  assert.ok(b.said.some(t => /Evidence collected\. Opening the new draft\./.test(t)));
  const list = R.handlers.list({}, b.ctx).items;
  const next = list.find(r => r.prior && r.prior.reportId === q1.reportId);
  assert.ok(next && next.state === 'draft');
  assert.deepEqual(next.prior, { reportId: q1.reportId, version: 1, issuedAt: NOW });

  // The new draft: Q2 evidence attached, carried text flagged, expired overlays fallen back (AC-20).
  const view = R.handlers.open({ reportId: next.id }, b.ctx);
  assert.equal(view.draft.snapshotId, q2Snapshot().id);
  assert.match(viewText(b.doc), /Carried from v1: confirm/);
  const C = view.model.locked.controls;
  assert.equal(C[q1.awaiting.key].word, 'AWAITING ATTESTATION', 'the Dec 2025 attestation expired');
  assert.equal(C[q1.failOther.key].word, 'FAIL', 'the risk accepted until 31 Jan 2027 expired: plain FAIL');
  assert.ok(view.model.issues.unconfirmedCarried.length >= 3);
  // Carried text is out of every export until confirmed (GR-8): byte search of a DRAFT HTML export.
  const saved = await X.handlers.html({ reportId: next.id }, b.ctx, null);
  const html = fs.readFileSync(path.join(b.main.out, saved.name), 'utf8');
  for (const t of ['Quarter one: MFA is the priority.', 'MFA rollout booked for January.', 'Shared admin account']) assert.ok(!html.includes(t), `not exported until confirmed: ${t}`);
  // Issue is blocked while carried items are unconfirmed (GR-12).
  assert.ok(X.handlers.preflight({ reportId: next.id }, b.ctx).blockers.some(x => x.code === 'carried'));

  // History now: the Q1 report offers the new draft (not a second Run again); the new draft compares with v1.
  await b.App.go('history'); await b.settle(10);
  assert.ok(buttonNamed(b.doc, /^Open the new draft$/));
  assert.ok(!buttonNamed(b.doc, /^Run again$/), 'no second Run again from the same version by mistake');
  assert.match(viewText(b.doc), /Run again from “Quarterly cyber review” version 1, issued 30 Nov 2026\./);

  // Compare: Fail → Pass with the same source is a Real change; No evidence → Pass (new inspector) is a Coverage change.
  buttonNamed(b.doc, /^Compare with version 1$/).click(); await b.settle(12);
  assert.equal(b.App.currentScreen(), 'compare');
  const bucket = id => b.doc.querySelector(`[data-bucket="${id}"]`);
  assert.ok(bucket('real').querySelector('tr[data-key="mfa"]'), 'MFA fixed: Real change');
  assert.ok(!bucket('coverage').querySelector('tr[data-key="mfa"]'));
  assert.ok(bucket('coverage').querySelector('tr[data-key="training"]'), 'training now readable: Coverage change');
  assert.ok(!bucket('real').querySelector('tr[data-key="training"]'), 'we can now see it is not we fixed it');
  const mfaRow = bucket('real').querySelector('tr[data-key="mfa"]');
  assert.match(mfaRow.textContent, /FAIL.*PASS.*Same evidence source/);
  assert.equal(mfaRow.querySelectorAll('.app-chip').length, 2, 'statuses are word chips');
  const msp = bucket('msp').textContent;
  assert.match(msp, /Attestation expired/);
  assert.match(msp, /Risk acceptance expired/);
  assert.match(viewText(b.doc), /Real change \(\d+\).*Coverage change \(\d+\).*Framework change \(0\).*Your changes \(\d+\)/);
  structure(b.doc, 'compare');
  await axe(b, 'compare');
  b.close();
});

test('S8 open read-only: the issued version is the stored HTML, with its numbers and frozen exports', async () => {
  const b = await boot13();
  const q1 = await quarterOne(b);
  await b.App.go('history'); await b.settle(10);
  buttonNamed(b.doc, /^Open version 1 of/).click(); await b.settle(14);
  assert.equal(b.App.currentScreen(), 'version');
  assert.match(b.doc.querySelector('#view h1').textContent, /Quarterly cyber review: version 1/);
  const frame = b.doc.querySelector('iframe.app-hist-frame');
  assert.equal(frame.getAttribute('sandbox'), '', 'no script, no same-origin');
  const stored = b.ctx.store.readBytes(path.posix.join(R.versionDir({ instance: 'synth', envId: 9001 }, q1.reportId, 1), 'report.html')).toString('utf8');
  assert.equal(frame.srcdoc, stored, 'exactly what was issued, never a rebuild');
  const t = viewText(b.doc);
  assert.match(t, /Results as issued \(counts, never a single percentage\)/);
  assert.doesNotMatch(t, /%/);
  const ev = q1.issuedModel.locked.facts['fw.ce.evidenced'], tot = q1.issuedModel.locked.facts['fw.ce.total'];
  assert.match(t, new RegExp(`${ev} of ${tot}`));
  assert.match(t, /Technical evidence from Liongard, collected/);
  // Export the frozen PDF from here.
  buttonNamed(b.doc, /^Export PDF$/).click(); await b.settle(14);
  const x = b.calls.find(c => c.name === 'export:pdf');
  assert.deepEqual(x.payload, { reportId: q1.reportId, version: 1 });
  assert.match(viewText(b.doc), /Saved .*version 1/);
  structure(b.doc, 'version');
  await axe(b, 'version');
  // A version that wasn't issued is refused plainly.
  await b.App.go('version', { reportId: q1.reportId, version: 7 }); await b.settle(10);
  assert.match(viewText(b.doc), /That version couldn’t be opened.*Version 7 of this report has not been issued/);
  b.close();
});

test('Run again refused by main changes nothing; one whose pull can’t start keeps the new draft and says so', async () => {
  const b = await boot13();
  await quarterOne(b);
  b.ctx.now = () => new Date(Q2);
  await b.App.go('history'); await b.settle(10);
  // Refused by main (e.g. data being cleared): an error in the card, no new report, Run again still offered.
  b.main.fail = { 'report:runAgain': 'Report data is being cleared on this computer. Try again in a moment.' };
  buttonNamed(b.doc, /^Run again$/).click(); await b.settle(4);
  await confirmOpen(b, /^Run again$/);
  assert.match(viewText(b.doc), /Run again didn’t start\..*being cleared/);
  assert.equal(R.handlers.list({}, b.ctx).items.length, 1);
  assert.equal(b.doc.activeElement.textContent, 'Run again', 'focus back on the button');
  // The pull can't start (another client's pull is running): the new draft is kept and the page says so.
  b.main.fail = null;
  b.ctx.run = { start: () => { throw new Error('A pull for Harbour Lane Dental is already running.'); } };
  buttonNamed(b.doc, /^Run again$/).click(); await b.settle(4);
  await confirmOpen(b, /^Run again$/);
  assert.match(viewText(b.doc), /The new draft is ready, but the evidence pull didn’t start\..*already running/);
  assert.equal(R.handlers.list({}, b.ctx).items.length, 2);
  assert.equal(b.doc.activeElement.textContent, 'Open the new draft');
  b.doc.activeElement.click(); await b.settle(12);
  assert.equal(b.App.currentScreen(), 'builder');
  assert.match(viewText(b.doc), /No evidence for this report yet/, 'it waits for a pull after the draft was made');
  b.close();
});
