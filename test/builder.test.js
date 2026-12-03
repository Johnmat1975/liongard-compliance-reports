// WP12: the report builder (S6) and Issue and export (S7), in jsdom against the REAL report and export handlers
// (synthetic Northwind Demo snapshot, encrypted temp store, fake printer and save dialog).
// AC-26: fully keyboard-operable (Move up/down and Alt+arrows, F6 between panes, dialogs trap and return focus,
// 24px targets, nothing sticky inside a pane). The PM row: focus is restored after a list re-render, autosave makes ONE
// polite status, and the pre-flight lists every blocker with a link to fix. Plus GR-1 (MSP edits never touch a status
// in the editor), D11 names warning, D9 sandboxed preview, and axe-core clean.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { bootBuilder } = require('./helpers/builder');
const { viewText, buttonNamed } = require('./helpers/renderer');
const EDITS = require('../src/main/report/edits');
const X = require('../src/main/ipc/export');

const ROOT = path.join(__dirname, '..');
const AXE = fs.readFileSync(path.join(ROOT, 'node_modules/axe-core/axe.min.js'), 'utf8');
const APP_CSS = fs.readFileSync(path.join(ROOT, 'src/renderer/app.css'), 'utf8');

async function axe(b, label) {
  if (!b.w.axe) b.w.eval(AXE);
  const r = await b.w.axe.run(b.doc, { rules: { 'color-contrast': { enabled: false } } });
  assert.deepEqual(JSON.parse(JSON.stringify(r.violations.map(v => `${v.id} (${v.nodes.length}): ${v.nodes.slice(0, 2).map(n => n.target.join(' ')).join(' | ')}`))), [], `${label}: axe-core violations`);
}
function structure(doc, label) {
  const view = doc.getElementById('view');
  assert.equal(view.querySelectorAll('h1').length, 1, `${label}: one h1`);
  for (const a of doc.querySelectorAll('a[href]')) assert.equal(a.getAttribute('href'), '#main', `${label}: buttons, not hash links`);
  for (const b of view.querySelectorAll('button')) assert.ok((b.getAttribute('aria-label') || b.textContent).trim(), `${label}: every button has a name`);
  for (const i of view.querySelectorAll('input, select, textarea')) {
    assert.ok((i.id && doc.querySelector(`label[for="${i.id}"]`)) || i.getAttribute('aria-label'), `${label}: ${i.id} has a label`);
  }
  assert.doesNotMatch(view.textContent, /\bundefined\b|\bNaN\b|\[object Object\]|\bnull\b/, `${label}: no leaked placeholders`);
}
const key = (doc, k) => [...doc.querySelectorAll('[data-fk]')].find(el => el.dataset.fk === k);
const saves = b => b.calls.filter(c => c.name === 'report:save');
const press = (b, el, k, extra = {}) => el.dispatchEvent(new b.w.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...extra }));
// The first control in the outline with one of these statuses (from the real model the builder holds).
function controlBy(b, statuses) {
  for (const btn of b.doc.querySelectorAll('.app-bld-ctl')) {
    const k = btn.dataset.fk.slice(4);
    const word = btn.querySelector('.app-chip').textContent;
    if (statuses.some(s => word.includes(s))) return { key: k, btn };
  }
  return null;
}

test('S6 layout: outline nav, editor region and preview aside; the preview is main’s HTML in a sandboxed iframe (D9)', async () => {
  const b = await bootBuilder();
  await b.open();
  const doc = b.doc;
  assert.equal(b.App.currentScreen(), 'builder');
  assert.ok(doc.querySelector('nav[aria-label="Report outline"]'));
  assert.ok(doc.querySelector('section#bldEditor[aria-labelledby="edTitle"]'));
  assert.ok(doc.querySelector('aside[aria-label="Report preview"]'));
  const frame = doc.querySelector('aside iframe');
  assert.equal(frame.getAttribute('sandbox'), '', 'sandbox with no tokens: no script, no same origin');
  assert.match(frame.getAttribute('srcdoc'), /^<!doctype html>/i);
  assert.match(frame.getAttribute('srcdoc'), /rpt-watermark/, 'the draft preview carries the DRAFT watermark');
  assert.equal(frame.getAttribute('srcdoc'), X.handlers.preview({ reportId: b.reportId }, b.main.ctx).html, 'the same HTML main renders');
  assert.match(doc.getElementById('saveStatus').textContent, /^Draft · last saved/);
  assert.match(viewText(doc), /Northwind Demo · Cyber Essentials v3\.3 \(Danzell\), GDPR \/ UK GDPR Article 32 · Version 1 \(draft\)/);
  // Outline sections match edits.js exactly (titles, bands, locks).
  assert.deepEqual(JSON.parse(JSON.stringify(b.w.LGCR_BUILDER.SECTIONS)), JSON.parse(JSON.stringify(EDITS.SECTIONS)));
  structure(doc, 'builder');
  await axe(b, 'builder (summary)');
  b.close();
});

test('sections: real switches (required ones a lock icon, “required” in words), Move up/down and Alt+arrows keep focus on the row and say where it went', async () => {
  const b = await bootBuilder();
  await b.open();
  const doc = b.doc;
  // UI review U10: a required section shows one lock icon (tooltip "Required section"), no greyed checkbox.
  assert.equal(doc.getElementById('sw-cover'), null, 'no switch on a required section');
  const lock = doc.getElementById('lk-cover');
  assert.equal(lock.getAttribute('title'), 'Required section');
  assert.match(lock.textContent, /Cover: required section, every report carries it/);
  assert.equal(doc.querySelector('label[for="sw-findings"]').textContent, 'Include Key findings');
  // Switch Key findings off.
  const sw = doc.getElementById('sw-findings');
  sw.focus(); sw.checked = false; sw.dispatchEvent(new b.w.Event('change', { bubbles: true }));
  await b.settle(12);
  assert.deepEqual(saves(b).at(-1).payload.ops, [{ op: 'section', id: 'findings', on: false }]);
  assert.equal(doc.getElementById('sw-findings').checked, false);
  assert.equal(doc.activeElement, doc.getElementById('sw-findings'), 'focus restored to the re-drawn switch');
  // Move "Key findings" down with the button: focus stays on that button, one status line.
  b.said.length = 0;
  key(doc, 'mvd:findings').focus();
  key(doc, 'mvd:findings').click();
  await b.settle(12);
  assert.deepEqual(saves(b).at(-1).payload.ops, [{ op: 'move', id: 'findings', by: 1 }]);
  assert.equal(doc.activeElement.dataset.fk, 'mvd:findings', 'focus stays on the moved row');
  assert.equal(b.said.length, 1, 'one announcement');
  assert.match(b.said[0], /^Key findings moved to position 4 of 7\. Draft saved at \d\d:\d\d\.$/);
  const order = [...doc.querySelectorAll('.app-bld-sec')].map(li => li.dataset.sec);
  assert.ok(order.indexOf('findings') > order.indexOf('recommendations'));
  // Alt+Up on the row's button moves it back.
  key(doc, 'sec:findings').focus();
  press(b, key(doc, 'sec:findings'), 'ArrowUp', { altKey: true });
  await b.settle(12);
  assert.deepEqual(saves(b).at(-1).payload.ops, [{ op: 'move', id: 'findings', by: -1 }]);
  assert.equal(doc.activeElement.dataset.fk, 'sec:findings');
  // Front, back and appendix sections don't move: no move buttons.
  assert.ok(!key(doc, 'mvu:summary') && !key(doc, 'mvd:signoff'));
  assert.equal(key(doc, 'mvu:changes').disabled, true, 'first body section can’t move up');
  b.close();
});

test('filters: Fail / In part / No evidence narrow by status; No commentary narrows further; focus stays on the filter', async () => {
  const b = await bootBuilder();
  await b.open();
  const doc = b.doc;
  const all = doc.querySelectorAll('.app-bld-ctl').length;
  key(doc, 'flt:fail').focus();
  key(doc, 'flt:fail').click();
  assert.equal(key(doc, 'flt:fail').getAttribute('aria-pressed'), 'true');
  assert.equal(doc.activeElement.dataset.fk, 'flt:fail');
  const fails = [...doc.querySelectorAll('.app-bld-ctl .app-chip')].map(c => c.textContent);
  assert.ok(fails.length > 0 && fails.length < all);
  for (const w of fails) assert.match(w, /FAIL|RISK ACCEPTED/);
  assert.match(doc.getElementById('ctlCount').textContent, new RegExp(`Showing ${fails.length} of ${all} controls`));
  key(doc, 'flt:part').click();
  for (const w of [...doc.querySelectorAll('.app-bld-ctl .app-chip')].map(c => c.textContent)) assert.match(w, /FAIL|RISK ACCEPTED|IN PART/);
  // Comment one fail, then "No commentary" hides it.
  const target = controlBy(b, ['FAIL']);
  target.btn.click(); await b.settle(12);
  const ta = doc.getElementById('ctlComment');
  ta.focus(); ta.value = 'Contractor accounts are being moved to the MFA policy this month.'; ta.dispatchEvent(new b.w.Event('blur'));
  await b.settle(12);
  key(doc, 'flt:nocomment').click();
  assert.ok(!key(doc, `ctl:${target.key}`), 'the commented fail is no longer listed');
  for (const f of ['fail', 'part', 'nocomment']) key(doc, `flt:${f}`).click();
  key(doc, 'flt:none').click();
  for (const w of [...doc.querySelectorAll('.app-bld-ctl .app-chip')].map(c => c.textContent)) assert.match(w, /NO EVIDENCE/);
  b.close();
});

test('control editor: locked evidence block first, then MSP blocks; autosave on blur is one save and ONE polite status; focus never moves', async () => {
  const b = await bootBuilder();
  await b.open();
  const doc = b.doc;
  const fail = controlBy(b, ['FAIL']);
  fail.btn.click(); await b.settle(12);
  assert.equal(doc.activeElement.id, 'edTitle', 'choosing a control moves focus to the editor heading');
  const locked = doc.querySelector('#bldEditor [data-origin="liongard"]');
  assert.ok(locked, 'the locked evidence block');
  assert.match(locked.textContent, /Liongard evidence \(locked\).*Status.*FAIL/);
  assert.equal(locked.querySelectorAll('input, textarea, select').length, 0, 'nothing in the evidence block is editable (GR-1)');
  assert.ok(locked.compareDocumentPosition(doc.getElementById('ctlComment')) & b.w.Node.DOCUMENT_POSITION_FOLLOWING, 'MSP blocks come after the evidence');
  assert.match(doc.querySelector('label[for="ctlComment"]').textContent, /^Commentary from Contoso IT$/);
  assert.match(doc.getElementById(doc.getElementById('ctlComment').getAttribute('aria-describedby')).textContent, /can’t change the result/);
  const before = saves(b).length;
  b.said.length = 0;
  const ta = doc.getElementById('ctlComment');
  ta.focus();
  for (const ch of 'Being fixed') { ta.value += ch; ta.dispatchEvent(new b.w.Event('input')); }
  await b.settle(4);
  assert.equal(saves(b).length, before, 'no save per keystroke');
  assert.equal(b.said.length, 0, 'nothing announced while typing');
  const next = buttonNamed(doc, /^Add finding…$/);
  next.focus();   // moving on: blur saves
  ta.dispatchEvent(new b.w.Event('blur'));   // a second blur for the same text must not save twice
  await b.settle(12);
  assert.equal(saves(b).length, before + 1);
  assert.deepEqual(saves(b).at(-1).payload.ops, [{ op: 'commentary', controlKey: fail.key, text: 'Being fixed' }]);
  assert.equal(b.said.length, 1, 'one polite status per save');
  assert.match(b.said[0], /^Draft saved at \d\d:\d\d\.$/);
  assert.match(doc.getElementById('saveStatus').textContent, /^Draft · saved \d\d:\d\d$/);
  assert.equal(doc.getElementById('saveStatus').getAttribute('aria-live'), null, 'the visible line is not a second live region');
  assert.equal(doc.activeElement, next, 'focus stays where the user put it');
  assert.equal(doc.getElementById('ctlComment').value, 'Being fixed');
  // Blur again without a change: no save.
  ta.dispatchEvent(new b.w.Event('blur')); await b.settle(6);
  assert.equal(saves(b).length, before + 1);
  // The status word in the editor is unchanged by the commentary (GR-1).
  assert.match(doc.querySelector('#edTitle .app-chip').textContent, /FAIL/);
  // The preview was rebuilt with the commentary (escaped by main), in an MSP-labelled block.
  assert.match(doc.querySelector('aside iframe').getAttribute('srcdoc'), /Being fixed/);
  structure(doc, 'control editor');
  await axe(b, 'control editor');
  b.close();
});

test('AC-17 in the UI: “Fully compliant” on a FAIL warns beside the text, Acknowledge records it, the toolbar counts what is left', async () => {
  const b = await bootBuilder();
  await b.open();
  const doc = b.doc;
  const fail = controlBy(b, ['FAIL']);
  fail.btn.click(); await b.settle(12);
  const ta = doc.getElementById('ctlComment');
  ta.focus(); ta.value = 'Fully compliant.'; ta.dispatchEvent(new b.w.Event('blur'));
  await b.settle(12);
  const slot = doc.querySelector(`[data-warn-for="commentary:${fail.key}"]`);
  assert.match(slot.textContent, /reads as an assurance claim/);
  assert.match(slot.textContent, /reads as a pass, but Liongard shows this control as FAIL/);
  assert.match(key(doc, 'tb:warnings').textContent, /Wording warnings \(2\)/);
  const acks = [...slot.querySelectorAll('button')].filter(x => /Acknowledge/.test(x.textContent));
  assert.equal(acks.length, 2);
  acks[0].focus(); acks[0].click(); await b.settle(12);
  assert.equal(saves(b).at(-1).payload.ops[0].op, 'ack');
  assert.match(key(doc, 'tb:warnings').textContent, /Wording warnings \(1\)/);
  assert.match(slot.textContent, /Acknowledged by Pat Preparer/);
  assert.ok(doc.activeElement && doc.activeElement !== doc.body, 'focus lands somewhere sensible after the button goes');
  // The warnings list (toolbar) links back to the text.
  key(doc, 'tb:warnings').click(); await b.settle(6);
  assert.match(viewText(doc), /Wording warnings.*1 of 2 not yet acknowledged/);
  const go = [...doc.querySelectorAll('#bldEditor button')].find(x => /^Go to /.test(x.textContent));
  go.click(); await b.settle(6);
  assert.ok(doc.getElementById('ctlComment'), 'back on the control’s commentary');
  b.close();
});

test('dialogs: Attest… traps focus, Esc returns it to the opener, the error summary names each missing field, a save prints ATTESTED (never a pass)', async () => {
  const b = await bootBuilder();
  await b.open();
  const doc = b.doc;
  const aw = controlBy(b, ['AWAITING ATTESTATION']);
  aw.btn.click(); await b.settle(12);
  const opener = key(doc, 'act:attest');
  assert.ok(opener, 'Attest… is offered on an awaiting control');
  assert.ok(!key(doc, 'act:risk'), 'Accept risk is not offered where Liongard has no result to fail');
  opener.focus(); opener.click(); await b.settle(4);
  let dlg = doc.querySelector('dialog.app-bld-dialog');
  assert.ok(dlg);
  assert.match(dlg.textContent, /Attested: recorded by you, not a technical pass, expires after 12 months\./);
  assert.ok(dlg.contains(doc.activeElement), 'focus moves into the dialog');
  // Tab from the last control wraps to the first; Shift+Tab from the first wraps to the last.
  const list = b.w.LGCR_BUILDER.focusables(dlg);
  list.at(-1).focus(); press(b, list.at(-1), 'Tab');
  assert.equal(doc.activeElement, list[0]);
  press(b, list[0], 'Tab', { shiftKey: true });
  assert.equal(doc.activeElement, list.at(-1));
  // Esc closes and focus goes back to Attest….
  press(b, doc.activeElement, 'Escape'); await b.settle(4);
  assert.ok(!doc.querySelector('dialog'));
  assert.equal(doc.activeElement, opener);
  // Submit with "who" empty: a summary lists the problem, the field is marked.
  opener.click(); await b.settle(4);
  dlg = doc.querySelector('dialog.app-bld-dialog');
  dlg.querySelector('form').dispatchEvent(new b.w.Event('submit', { cancelable: true }));
  await b.settle(4);
  const summary = dlg.querySelector('.app-errors');
  assert.equal(summary.hidden, false);
  assert.equal(doc.activeElement, summary);
  assert.match(summary.textContent, /Who confirms it: fill this in/);
  const who = [...dlg.querySelectorAll('input')].find(i => doc.querySelector(`label[for="${i.id}"]`).textContent.startsWith('Who confirms it'));
  assert.equal(who.getAttribute('aria-invalid'), 'true');
  summary.querySelector('button').click();
  assert.equal(doc.activeElement, who, 'the summary link focuses the field');
  who.value = 'Jo Client';
  const docField = [...dlg.querySelectorAll('input')].find(i => /Document/.test(doc.querySelector(`label[for="${i.id}"]`).textContent));
  docField.value = 'Access policy v3';
  // The test clock is fixed; the dialog defaults the date to the real today, which the fixed clock may see as future.
  const dateField = [...dlg.querySelectorAll('input')].find(i => /Date confirmed/.test(doc.querySelector(`label[for="${i.id}"]`).textContent));
  dateField.value = '2026-11-01';
  dlg.querySelector('form').dispatchEvent(new b.w.Event('submit', { cancelable: true }));
  await b.settle(14);
  const op = saves(b).at(-1).payload.ops[0];
  assert.equal(op.op, 'attest');
  assert.equal(op.controlKey, aw.key);
  assert.equal(op.who, 'Jo Client');
  assert.ok(!doc.querySelector('dialog'), 'closed after the save');
  assert.equal(doc.activeElement.dataset.fk, 'act:attest', 'focus returns to the (re-drawn) opener');
  assert.match(doc.querySelector('#edTitle .app-chip').textContent, /ATTESTED/);
  assert.doesNotMatch(doc.querySelector('#edTitle .app-chip').textContent, /PASS/);
  assert.ok(key(doc, 'act:unattest'), 'the attestation can be removed');
  b.close();
});

test('Accept risk… keeps FAIL and adds RISK ACCEPTED; a refusal from main stays in the dialog; Add finding links the control', async () => {
  const b = await bootBuilder();
  await b.open();
  const doc = b.doc;
  const fail = controlBy(b, ['FAIL']);
  fail.btn.click(); await b.settle(12);
  assert.ok(!key(doc, 'act:attest'), 'no attestation on a control Liongard fails');
  key(doc, 'act:risk').click(); await b.settle(4);
  let dlg = doc.querySelector('dialog');
  const field = re => [...dlg.querySelectorAll('input, textarea')].find(i => re.test(doc.querySelector(`label[for="${i.id}"]`).textContent));
  field(/Client approver/).value = 'Sam Owner';
  field(/^Reason/).value = 'Legacy kiosk until replacement';
  field(/Accepted until/).value = '2020-01-01';   // in the past: main refuses
  dlg.querySelector('form').dispatchEvent(new b.w.Event('submit', { cancelable: true })); await b.settle(12);
  assert.ok(doc.querySelector('dialog'), 'still open');
  assert.match(dlg.querySelector('.app-errors').textContent, /until-date must be in the future/);
  field(/Accepted until/).value = '2027-02-28';
  dlg.querySelector('form').dispatchEvent(new b.w.Event('submit', { cancelable: true })); await b.settle(14);
  assert.equal(saves(b).at(-1).payload.ops[0].op, 'risk');
  const chip = doc.querySelector('#edTitle .app-chip').textContent;
  assert.match(chip, /RISK ACCEPTED/);
  assert.match(viewText(doc), /Accepted risk/);
  // Add finding from the control: linked to it.
  key(doc, 'act:finding').click(); await b.settle(4);
  dlg = doc.querySelector('dialog');
  [...dlg.querySelectorAll('input')].find(i => /^Title/.test(doc.querySelector(`label[for="${i.id}"]`).textContent)).value = 'Kiosk runs an unsupported OS';
  dlg.querySelector('form').dispatchEvent(new b.w.Event('submit', { cancelable: true })); await b.settle(14);
  const f = saves(b).at(-1).payload.ops[0];
  assert.equal(f.op, 'finding');
  assert.deepEqual(f.finding.controls, [fail.key]);
  assert.equal(f.finding.severity, 'medium');
  assert.match(viewText(doc), /Findings linked to this control.*Kiosk runs an unsupported OS/);
  b.close();
});

test('F6 / Shift+F6 cycle outline → editor → preview; Ctrl+] opens the next control in the filter', async () => {
  const b = await bootBuilder();
  await b.open();
  const doc = b.doc;
  const pane = () => ['bldOutline', 'bldEditor', 'bldPreview'].find(id => doc.getElementById(id).contains(doc.activeElement));
  key(doc, 'sec:cover').focus();
  press(b, doc.activeElement, 'F6'); assert.equal(pane(), 'bldEditor');
  press(b, doc.activeElement, 'F6'); assert.equal(pane(), 'bldPreview');
  assert.equal(doc.activeElement.id, 'previewTitle');
  press(b, doc.activeElement, 'F6'); assert.equal(pane(), 'bldOutline');
  press(b, doc.activeElement, 'F6', { shiftKey: true }); assert.equal(pane(), 'bldPreview');
  key(doc, 'flt:fail').click();
  const first = doc.querySelector('.app-bld-ctl').dataset.fk.slice(4);
  const second = doc.querySelectorAll('.app-bld-ctl')[1].dataset.fk.slice(4);
  press(b, doc.body, ']', { ctrlKey: true }); await b.settle(4);
  assert.equal(doc.activeElement.id, 'edTitle');
  assert.equal(key(doc, `ctl:${first}`).getAttribute('aria-current'), 'true');
  press(b, doc.body, ']', { ctrlKey: true }); await b.settle(4);
  assert.equal(key(doc, `ctl:${second}`).getAttribute('aria-current'), 'true');
  b.close();
});

test('section editors: summary facts locked above the narrative; cover settings save on change; sign-off; hidden groups need a reason', async () => {
  const b = await bootBuilder();
  await b.open();
  const doc = b.doc;
  // Summary (the default): locked facts, then the narrative field.
  const facts = doc.querySelector('#bldEditor [data-origin="liongard"]');
  assert.match(facts.textContent, /At a glance \(locked\).*Liongard tests part of \d+ of \d+/);   // must-fix report-content wording
  assert.ok(facts.compareDocumentPosition(doc.getElementById('sumNarrative')) & b.w.Node.DOCUMENT_POSITION_FOLLOWING);
  buttonNamed(doc, /^Start from the starter summary$/).click();
  assert.equal(doc.activeElement.id, 'sumNarrative');
  assert.match(doc.activeElement.value, /Liongard tests part of/);
  doc.activeElement.dispatchEvent(new b.w.Event('blur')); await b.settle(12);
  assert.equal(saves(b).at(-1).payload.ops[0].op, 'narrative');
  // Cover: language select saves on change.
  key(doc, 'sec:cover').click(); await b.settle(4);
  const lang = doc.getElementById('cvLang');
  lang.value = 'en-US'; lang.dispatchEvent(new b.w.Event('change')); await b.settle(12);
  assert.deepEqual(saves(b).at(-1).payload.ops, [{ op: 'meta', language: 'en-US' }]);
  // Sign-off names.
  key(doc, 'sec:signoff').click(); await b.settle(4);
  const rev = doc.getElementById('soRevName');
  rev.focus(); rev.value = 'Pat Preparer'; rev.dispatchEvent(new b.w.Event('blur')); await b.settle(12);
  assert.deepEqual(saves(b).at(-1).payload.ops, [{ op: 'signoff', reviewedBy: { name: 'Pat Preparer', role: '' } }]);
  // Controls section: hide a group with a reason.
  key(doc, 'sec:controls').click(); await b.settle(4);
  const hide = [...doc.querySelectorAll('#bldEditor button')].find(x => x.textContent === 'Hide group…');
  const fk = hide.dataset.fk;
  hide.focus(); hide.click(); await b.settle(4);
  const dlg = doc.querySelector('dialog');
  dlg.querySelector('input').value = 'Out of scope this quarter';
  dlg.querySelector('form').dispatchEvent(new b.w.Event('submit', { cancelable: true })); await b.settle(14);
  assert.equal(saves(b).at(-1).payload.ops[0].op, 'hideGroup');
  assert.equal(doc.activeElement.dataset.fk, fk, 'focus back on the row (now “Show group”)');
  assert.equal(doc.activeElement.textContent, 'Show group');
  assert.match(viewText(doc), /Hidden: Out of scope this quarter/);
  for (const id of ['findings', 'recommendations', 'needs', 'results', 'basis', 'appendix-open']) {
    key(doc, `sec:${id}`).click(); await b.settle(4);
    structure(doc, `section ${id}`);
  }
  await axe(b, 'section editors');
  b.close();
});

test('Export DRAFT PDF from S6 saves through main’s dialog; a failure names the file and reason and leaves the draft untouched', async () => {
  const b = await bootBuilder();
  await b.open();
  const doc = b.doc;
  buttonNamed(doc, /^Export DRAFT PDF$/).click(); await b.settle(14);
  const call = b.calls.find(c => c.name === 'export:pdf');
  assert.deepEqual(call.payload, { reportId: b.reportId });
  assert.match(viewText(doc), /Saved Northwind-Demo-CE-GDPR32-2026-11-30-v1-DRAFT\.pdf \(\d+ KB, DRAFT\)/);
  assert.equal(b.main.prints.length, 1);
  const before = saves(b).length;
  b.main.ctx.dialogAnswer = () => ({ canceled: false, filePath: '/nonexistent-dir-lgcr/x.pdf' });
  buttonNamed(doc, /^Export DRAFT PDF$/).click(); await b.settle(14);
  assert.match(viewText(doc), /The DRAFT PDF wasn’t saved\..*Couldn't save x\.pdf.*The draft is unchanged\./);
  assert.equal(saves(b).length, before, 'nothing written to the draft');
  b.close();
});

test('S7: pre-flight lists every blocker with a Fix link that opens the builder on it; unread areas need the tick; Issue then exports the frozen version', async () => {
  const b = await bootBuilder({ language: null });
  await b.open();
  const doc = b.doc;
  // Make a wording warning on a fail.
  const fail = controlBy(b, ['FAIL']);
  fail.btn.click(); await b.settle(12);
  const ta = doc.getElementById('ctlComment');
  ta.focus(); ta.value = 'We are certified.'; ta.dispatchEvent(new b.w.Event('blur')); await b.settle(12);
  buttonNamed(doc, /^Issue and export…$/).click(); await b.settle(14);
  assert.equal(b.App.currentScreen(), 'issue');
  const codes = [...doc.querySelectorAll('.app-bld-pf-i.is-block')].map(li => li.dataset.code);
  assert.deepEqual(codes.sort(), ['language', 'lint']);
  assert.equal(doc.getElementById('issueBtn').disabled, true);
  assert.match(doc.getElementById('issueWhy').textContent, /2 blockers to fix first/);
  structure(doc, 'issue (blocked)');
  await axe(b, 'issue (blocked)');
  // The lint blocker's Fix goes to the control's text.
  doc.querySelector('[data-code="lint"] .app-bld-fix').click(); await b.settle(14);
  assert.equal(b.App.currentScreen(), 'builder');
  assert.equal(doc.getElementById('ctlComment').value, 'We are certified.');
  const ack = [...doc.querySelectorAll('[data-warn-for] button')].find(x => /Acknowledge/.test(x.textContent));
  ack.click(); await b.settle(12);
  // The language blocker's Fix opens the cover with focus on the language field.
  buttonNamed(doc, /^Issue and export…$/).click(); await b.settle(14);
  buttonNamed(doc, /^Choose the report language$/).click(); await b.settle(14);
  assert.equal(doc.activeElement.id, 'cvLang');
  doc.activeElement.value = 'en-GB'; doc.activeElement.dispatchEvent(new b.w.Event('change')); await b.settle(12);
  buttonNamed(doc, /^Issue and export…$/).click(); await b.settle(14);
  assert.equal(doc.querySelectorAll('.app-bld-pf-i.is-block').length, 0);
  // Unread areas: a warning with the confirmation tick; Issue waits for it.
  const unread = doc.querySelector('[data-code="unread"]');
  assert.ok(unread);
  assert.match(unread.textContent, /Issue with \d+ areas? unread/);
  assert.equal(doc.getElementById('issueBtn').disabled, true);
  const tick = doc.getElementById('pfUnread');
  tick.checked = true; tick.dispatchEvent(new b.w.Event('change'));
  assert.equal(doc.getElementById('issueBtn').disabled, false);
  doc.getElementById('issueBtn').click(); await b.settle(4);
  const confirm = doc.querySelector('dialog.app-dialog');
  assert.match(confirm.textContent, /Issue version 1\?/);
  buttonNamed(confirm, /^Issue version 1$/).click(); await b.settle(16);
  const issued = b.calls.find(c => c.name === 'report:issue');
  assert.equal(typeof issued.payload.confirmUnread, 'number');
  assert.ok(issued.payload.confirmUnread > 0);
  assert.match(viewText(doc), /Version 1 is issued/);
  // Issued: exports of the frozen version, no DRAFT.
  doc.getElementById('xpPdf').click(); await b.settle(14);
  assert.match(viewText(doc), /Saved Northwind-Demo-CE-GDPR32-2026-11-30-v1\.pdf \(\d+ KB, version 1\)/);
  doc.getElementById('xpCsvG').click(); await b.settle(14);
  assert.match(viewText(doc), /Saved Northwind-Demo-CE-GDPR32-2026-11-30-v1-gaps\.csv/);
  // The builder is now read-only.
  buttonNamed(doc, /^Back to the builder$/).click(); await b.settle(14);
  assert.match(viewText(doc), /Version 1 is issued and read-only/);
  assert.ok([...doc.querySelectorAll('#bldEditor textarea, #bldEditor input, #bldOutline input')].every(i => i.disabled));
  assert.ok(!buttonNamed(doc, /^Export DRAFT PDF$/) || buttonNamed(doc, /^Export DRAFT PDF$/).hidden);
  // Correct this version → a new draft, version 2.
  buttonNamed(doc, /^Export or correct…$/).click(); await b.settle(14);
  doc.getElementById('correctBtn').click(); await b.settle(4);
  const dlg = doc.querySelector('dialog');
  dlg.querySelector('input').value = 'Wrong period on the cover';
  dlg.querySelector('form').dispatchEvent(new b.w.Event('submit', { cancelable: true })); await b.settle(20);
  assert.equal(b.App.currentScreen(), 'builder');
  assert.match(viewText(doc), /Version 2 \(draft\)/);
  b.close();
});

test('D11: the technical edition shows main’s names warning and needs a tick to issue; a draft export with names asks first', async () => {
  const b = await bootBuilder({ create: { edition: 'technical' } });
  await b.App.go('issue', { reportId: b.reportId }); await b.settle(14);
  const doc = b.doc;
  assert.match(viewText(doc), /This file names \d+ people and \d+ devices at Northwind Demo/);
  assert.ok(doc.getElementById('pfNames'));
  const tick = doc.getElementById('pfUnread'); tick.checked = true; tick.dispatchEvent(new b.w.Event('change'));
  assert.equal(doc.getElementById('issueBtn').disabled, true, 'names not yet confirmed');
  assert.match(doc.getElementById('issueWhy').textContent, /confirm the names warning/);
  // A draft HTML export asks before sending confirmNames.
  doc.getElementById('xpHtml').click(); await b.settle(4);
  const dlg = doc.querySelector('dialog');
  assert.match(dlg.textContent, /This file names/);
  const ok = buttonNamed(dlg, /^Export with names$/);
  assert.equal(ok.disabled, true, 'gated by “I understand”');
  dlg.querySelector('input[type=checkbox]').checked = true; dlg.querySelector('input[type=checkbox]').dispatchEvent(new b.w.Event('change'));
  ok.click(); await b.settle(14);
  assert.equal(b.calls.find(c => c.name === 'export:html').payload.confirmNames, true);
  // Switching back to the client edition saves on the draft and the warning goes.
  const client = doc.getElementById('pfEdition-client');
  client.checked = true; client.dispatchEvent(new b.w.Event('change')); await b.settle(16);
  assert.deepEqual(b.calls.filter(c => c.name === 'report:save').at(-1).payload.ops, [{ op: 'meta', edition: 'client' }]);
  assert.ok(!doc.getElementById('pfNames'));
  assert.equal(doc.activeElement.id, 'pfEdition-client', 'focus stays on the choice');
  b.close();
});

test('no evidence yet: the builder says so, offers Collect evidence, and still edits the cover and sign-off', async () => {
  const b = await bootBuilder({ snapshot: false });
  await b.open();
  const doc = b.doc;
  assert.match(viewText(doc), /No evidence for this report yet/);
  assert.ok(buttonNamed(doc, /^Collect evidence$/));
  assert.match(viewText(doc), /Controls appear once evidence has been pulled/);
  assert.ok(doc.getElementById('cvTitle'), 'cover settings open by default');
  assert.equal(buttonNamed(doc, /^Export DRAFT PDF$/).hidden, true);
  structure(doc, 'builder without evidence');
  b.close();
});

test('AC-26 CSS: builder targets are at least 24×24 px, panes scroll on their own under the bar, nothing sticky inside a pane', () => {
  const css = APP_CSS.replace(/\/\*[\s\S]*?\*\//g, '');
  const rule = sel => (css.match(new RegExp(`(?:^|\\})\\s*${sel.replace(/[.\-[\]="]/g, m => `\\${m}`)}\\{([^}]*)\\}`, 'm')) || [])[1] || '';
  const px = (body, prop) => { const m = new RegExp(`(?:^|;)${prop}:(\\d+)px`).exec(body); return m ? Number(m[1]) : 0; };
  assert.ok(px(rule('.app-bld-mv-b'), 'width') >= 24 && px(rule('.app-bld-mv-b'), 'height') >= 24, 'move buttons');
  assert.ok(px(rule('.app-bld-sec-b'), 'min-height') >= 24, 'section buttons');
  assert.ok(px(rule('.app-bld-flt'), 'min-height') >= 24, 'filter buttons');
  assert.ok(px(rule('.app-bld-ctl'), 'min-height') >= 24, 'control buttons');
  assert.match(rule('.app-bld-pane'), /top:calc\(var\(--bar-h\)/, 'panes sit below the sticky bar');
  const builder = css.slice(css.indexOf('.app-bld{'));
  assert.equal((builder.match(/position:sticky/g) || []).length, 1, 'only the panes themselves are sticky');
  assert.doesNotMatch(builder, /#[0-9a-fA-F]{3,8}\b|rgba?\(/, 'tokens only');
  assert.match(rule('.app-bld-paper'), /color-scheme:light/, 'the preview paper is always light');
});

test('read-only renderer rule: builder scripts never use innerHTML/outerHTML/insertAdjacentHTML or eval', () => {
  for (const f of ['dialogs', 'outline', 'editor', 'preview', 'screen', 'issue']) {
    const src = fs.readFileSync(path.join(ROOT, `src/renderer/builder/${f}.js`), 'utf8').replace(/\/\/.*$/gm, '');
    assert.doesNotMatch(src, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/, f);
    assert.doesNotMatch(src, /href\s*[:=]/, `${f}: buttons, not links`);
  }
});

test('i18n picker: Report language lists every locale file, and flags unreviewed ones as machine-translated', async () => {
  const b = await bootBuilder();
  await b.open({ reportId: b.reportId, select: 'section:cover' }); await b.settle(14);
  const sel = b.doc.getElementById('cvLang') || b.doc.querySelector('[id$="cvLang"]');
  assert.ok(sel, 'the language field renders');
  const opts = [...sel.querySelectorAll('option')].map(o => [o.value, o.textContent]);
  for (const code of ['en-GB', 'en-US', 'fr', 'de', 'es', 'nl', 'it', 'pt', 'ja', 'ar']) assert.ok(opts.some(([v]) => v === code), code);
  assert.match(opts.find(([v]) => v === 'fr')[1], /French.*machine-translated, not yet reviewed/);
  assert.doesNotMatch(opts.find(([v]) => v === 'en-GB')[1], /machine/);
  b.close();
});
