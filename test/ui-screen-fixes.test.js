// UI review 2026-12-01, screen-fixes package: the must and should items outside the shell.
//   U2  Drafts you can tell apart (a table, newest first), open with one button, Rename and Delete draft (confirm).
//   U3  The wizard's choices persist with the client (profile:save { choices }) and seed Evidence; steps from state.
//   U5  The print preview says loading / error (with Try again) and exposes data-pv-state for QA captures.
//   U6  A report of another client: a banner with "Switch to <client>".
//   U7  Drafts and Report history: This client / All clients.
//   U8  One client name: the live Liongard name replaces a stale one.
//   U9  Connect for a returning MSP: Go to Home is the primary.
//   U10 Builder outline: a required section is one lock icon (tested in builder.test.js).
// jsdom against the real main handlers where they matter (report:list/save/delete, profile:save). Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { boot, viewText, buttonNamed, ENVS } = require('./helpers/renderer');
const { bootBuilder, mainCtx } = require('./helpers/builder');
const R = require('../src/main/ipc/report');
const P = require('../src/main/ipc/profile');

const NW = { ID: 9001, Name: 'Northwind Demo' };
const ROOT = path.join(__dirname, '..');
const AXE = fs.readFileSync(path.join(ROOT, 'node_modules/axe-core/axe.min.js'), 'utf8');
async function axe(b, label) {
  if (!b.w.axe) b.w.eval(AXE);
  const r = await b.w.axe.run(b.doc, { rules: { 'color-contrast': { enabled: false } } });
  assert.deepEqual(JSON.parse(JSON.stringify(r.violations.map(v => `${v.id} (${v.nodes.length}): ${v.nodes.slice(0, 2).map(n => n.target.join(' ')).join(' | ')}`))), [], `${label}: axe-core violations`);
}
const dialogButton = async (b, re) => {
  const d = b.doc.querySelector('dialog.app-dialog');
  assert.ok(d, 'a dialog is open');
  [...d.querySelectorAll('button')].find(x => re.test(x.textContent)).click();
  d.dispatchEvent(new b.w.Event('close'));
  await b.settle(12);
};

test('U2 Drafts: a table newest first with frameworks by name, version, evidence date, edited time and status; one button opens a row', async () => {
  const b = await bootBuilder({ frameworks: ['ce', 'gdpr32'] });
  R.handlers.create({ frameworks: ['cis-ig1'], language: 'en-GB', title: 'Second draft' }, b.main.ctx);
  await b.App.go('drafts'); await b.settle(12);
  const doc = b.doc;
  assert.equal(doc.querySelector('#view h1').textContent, 'Drafts', 'the screen is called Drafts (the Home card keeps “Continue a draft”)');
  assert.ok(!buttonNamed(doc, /^Change client$/), 'no per-screen Change client: the switcher is in the nav');
  const heads = [...doc.querySelectorAll('.app-dt thead th')].map(th => th.textContent);
  assert.deepEqual(heads, ['Report', 'Frameworks', 'Version', 'Evidence as of', 'Last edited', 'Status', 'Actions']);
  const rows = [...doc.querySelectorAll('.app-dt-row')];
  assert.equal(rows.length, 2);
  assert.match(rows[0].textContent + rows[1].textContent, /Cyber Essentials/, 'frameworks by name, not pack ids');
  assert.doesNotMatch(doc.querySelector('.app-dt tbody').textContent, /\btoday\b/, 'edited time is a time or a date, never just “today”');
  assert.ok(rows.every(r => r.querySelectorAll('button.app-dt-open').length === 1), 'one open button per row');
  assert.ok(!doc.querySelector('.app-dt .app-btn--primary'), 'no column of filled Open buttons');
  await axe(b, 'drafts table');
  rows[0].querySelector('.app-dt-open').click(); await b.settle(12);
  assert.equal(b.App.currentScreen(), 'builder');
  b.close();
});

test('U2 Drafts: Rename… saves the title; Delete draft… asks first, deletes through main, and the list follows', async () => {
  const b = await bootBuilder();
  await b.App.go('drafts'); await b.settle(12);
  const doc = b.doc;
  const more = doc.querySelector('.app-more-b');
  assert.equal(more.getAttribute('aria-expanded'), 'false');
  more.click(); await b.settle();
  assert.equal(more.getAttribute('aria-expanded'), 'true');
  const pop = doc.getElementById(more.getAttribute('aria-controls'));
  assert.equal(pop.hidden, false);
  // Esc closes the popover and returns focus to its button.
  pop.querySelector('button').dispatchEvent(new b.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(pop.hidden, true);
  assert.equal(doc.activeElement, more);
  // Rename.
  more.click(); await b.settle();
  [...pop.querySelectorAll('button')].find(x => /Rename/.test(x.textContent)).click(); await b.settle();
  const dlg = doc.querySelector('dialog.app-dialog');
  dlg.querySelector('input').value = 'Q4 board pack';
  dlg.querySelector('form').dispatchEvent(new b.w.Event('submit', { cancelable: true }));
  dlg.dispatchEvent(new b.w.Event('close'));
  await b.settle(15);
  assert.deepEqual(b.calls.filter(c => c.name === 'report:save').pop().payload, { reportId: b.reportId, ops: [{ op: 'meta', title: 'Q4 board pack' }] });
  assert.match(doc.querySelector('.app-dt-open').textContent, /Q4 board pack/);
  // Delete: cancel first (nothing happens), then confirm.
  doc.querySelector('.app-more-b').click(); await b.settle();
  [...doc.querySelectorAll('.app-more-i')].find(x => /Delete draft/.test(x.textContent)).click(); await b.settle();
  assert.match(doc.querySelector('dialog.app-dialog').textContent, /can’t be undone/);
  await dialogButton(b, /^Cancel$/);
  assert.ok(!b.calls.some(c => c.name === 'report:delete'));
  doc.querySelector('.app-more-b').click(); await b.settle();
  [...doc.querySelectorAll('.app-more-i')].find(x => /Delete draft/.test(x.textContent)).click(); await b.settle();
  await dialogButton(b, /^Delete draft$/);
  assert.deepEqual(b.calls.find(c => c.name === 'report:delete').payload, { reportId: b.reportId, confirm: true });
  assert.match(viewText(doc), /No drafts for Northwind Demo/);
  assert.ok(buttonNamed(doc, /^New report$/), 'the empty state starts a new report');
  b.close();
});

test('U2 builder: Delete draft… in the header deletes the draft and goes to Drafts; the header uses the list’s title format', async () => {
  const b = await bootBuilder({ create: { title: 'Board pack' } });
  await b.open();
  const lead = b.doc.querySelector('#view .app-lead').textContent;
  assert.match(lead, /^Board pack · Northwind Demo · .*Cyber Essentials.* · Version 1 \(draft\)$/);
  b.doc.getElementById('deleteDraft').click(); await b.settle();
  await dialogButton(b, /^Delete draft$/);
  await b.settle(12);
  assert.equal(b.App.currentScreen(), 'drafts');
  assert.ok(b.calls.some(c => c.name === 'report:delete'));
  b.close();
});

test('U7 All clients: report:list { scope: "all" } lists every client of the instance; another client’s draft switches client, then opens', async () => {
  const b = await bootBuilder();
  // A draft for a second client, made through the real handler with that client pinned.
  const other = { ID: 9002, Name: 'Harbour Lane Dental' };
  const ctx2 = { ...b.main.ctx, settings: () => ({ instance: 'synth', env: other }) };
  const made = R.handlers.create({ frameworks: ['cis-ig1'], language: 'en-GB', title: 'Harbour draft' }, ctx2);
  // Main: current client only by default; every client with scope 'all', each item saying its client.
  assert.equal(R.handlers.list({}, b.main.ctx).items.length, 1);
  const all = R.handlers.list({ scope: 'all' }, b.main.ctx).items;
  assert.deepEqual(all.map(r => [r.envId, r.current]).sort(), [[9001, true], [9002, false]]);
  assert.ok(all.every(r => Array.isArray(r.frameworkNames) && r.frameworkNames.length === r.frameworks.length));
  await b.App.go('drafts'); await b.settle(12);
  const seg = [...b.doc.querySelectorAll('.app-seg-b')];
  assert.deepEqual(seg.map(x => [x.textContent, x.getAttribute('aria-pressed')]), [['This client', 'true'], ['All clients', 'false']]);
  seg[1].click(); await b.settle(15);
  assert.deepEqual(b.calls.filter(c => c.name === 'report:list').pop().payload, { scope: 'all' });
  assert.ok([...b.doc.querySelectorAll('.app-dt thead th')].some(th => th.textContent === 'Client'), 'All clients adds a Client column');
  assert.equal(b.doc.querySelectorAll('.app-dt-row').length, 2);
  const row = [...b.doc.querySelectorAll('.app-dt-row')].find(r => /Harbour draft/.test(r.textContent));
  assert.ok(!row.querySelector('.app-more-b'), 'another client’s draft has no Rename/Delete until you switch');
  row.querySelector('.app-dt-open').click(); await b.settle(15);
  assert.deepEqual(b.calls.filter(c => c.name === 'env:select').pop().payload, other);
  assert.equal(b.App.currentScreen(), 'builder');
  assert.equal(b.calls.filter(c => c.name === 'report:open').pop().payload.reportId, made.draft.id);
  b.close();
});

test('U7 Report history: All clients is one table across clients; a row opens that client’s history', async () => {
  const reports = [{ id: 'rep-hist-0001', state: 'issued', title: 'Q3 review', frameworks: ['ce'], version: 1, versions: [{ n: 1, issuedAt: '2026-09-12T09:00:00Z' }], updatedAt: '2026-09-12T09:00:00Z', envId: 9001 }];
  const allReports = [...reports, { id: 'rep-hist-0002', state: 'issued', title: 'Dental Q3', clientName: 'Harbour Lane Dental', frameworks: ['cis-ig1'], frameworkNames: ['CIS Controls v8.1 IG1'], version: 2, versions: [{ n: 1, issuedAt: '2026-06-01T09:00:00Z' }, { n: 2, issuedAt: '2026-10-01T09:00:00Z' }], updatedAt: '2026-10-01T09:00:00Z', envId: 9002 }];
  const b = await boot({ settings: { env: NW }, reports, allReports });
  await b.App.go('history'); await b.settle(10);
  assert.ok(!buttonNamed(b.doc, /^Change client$/));
  [...b.doc.querySelectorAll('.app-seg-b')].find(x => x.textContent === 'All clients').click(); await b.settle(10);
  const rows = [...b.doc.querySelectorAll('.app-dt-row')];
  assert.equal(rows.length, 2);
  assert.match(rows[0].textContent, /Dental Q3.*Harbour Lane Dental.*CIS Controls v8\.1 IG1.*Version 2/, 'newest issue first, frameworks by name');
  await axe(b, 'history all clients');
  rows[0].querySelector('.app-dt-open').click(); await b.settle(12);
  assert.deepEqual(b.calls.filter(c => c.name === 'env:select').pop().payload, { ID: 9002, Name: 'Harbour Lane Dental' });
  assert.equal(b.App.currentScreen(), 'history');
  assert.equal(b.doc.querySelector('.app-seg-b[aria-pressed="true"]').textContent, 'This client');
  b.close();
});

test('U3: choices saved on Frameworks seed the Evidence step in a fresh session; the step bar marks done from state', async () => {
  // Session 1: choose on Frameworks, Continue → profile:save { choices }.
  const a = await boot({ settings: { env: NW } });
  await a.App.go('frameworks'); await a.settle(15);
  a.doc.getElementById('fwForm').dispatchEvent(new a.w.Event('submit', { cancelable: true })); await a.settle(15);
  assert.equal(a.App.currentScreen(), 'collect');
  const sent = a.calls.find(c => c.name === 'profile:save' && c.payload.choices).payload.choices;
  assert.ok(sent.frameworks.length >= 1 && sent.frameworks.includes(sent.primary));
  a.close();
  // Session 2 (the app restarted): Evidence shows those frameworks, not "No frameworks chosen yet".
  const b = await boot({ settings: { env: NW }, choices: sent });
  await b.App.go('collect'); await b.settle(15);
  assert.doesNotMatch(viewText(b.doc), /No frameworks chosen yet/);
  assert.match(viewText(b.doc), /Report on:/);
  const step = id => b.doc.querySelector(`.app-steps li:nth-child(${['client', 'profile', 'frameworks', 'collect'].indexOf(id) + 1})`);
  assert.ok(step('frameworks').classList.contains('is-done'), 'Frameworks is done: choices exist');
  assert.ok(!step('profile').classList.contains('is-done'), 'Profile is not done: none saved, not skipped');
  assert.match(step('profile').textContent, /to do/);
  b.close();
  // Main: choices are validated (known packs, 1-4, lead among them) and stored beside the profile.
  const { ctx } = mainCtx({ snapshot: false });
  assert.deepEqual(P.handlers.save({ choices: { frameworks: ['ce', 'gdpr32'], primary: 'gdpr32', reasons: { 'cis-ig1': 'CE is the baseline' } } }, ctx).choices,
    { frameworks: ['ce', 'gdpr32'], primary: 'gdpr32', recommended: [], reasons: { 'cis-ig1': 'CE is the baseline' }, skip: false });
  assert.deepEqual(P.handlers.get({}, ctx).choices.frameworks, ['ce', 'gdpr32']);
  assert.equal(P.handlers.get({}, ctx).profile, null, 'saving choices never writes a profile');
  assert.throws(() => P.handlers.save({ choices: { frameworks: ['nope'] } }, ctx), /Bad framework/);
  assert.throws(() => P.handlers.save({ choices: { frameworks: ['ce'], primary: 'gdpr32' } }, ctx), /lead framework/);
  assert.throws(() => P.handlers.save({ choices: { frameworks: ['ce', 'gdpr32', 'cis-ig1', 'e8', 'pci'] } }, ctx), /Bad framework/);
});

test('U5: the print preview shows a loading layer, then says ready; a failed build shows an error with Try again', async () => {
  const b = await bootBuilder();
  b.main.fail = { 'report:preview': 'The renderer stopped.' };
  await b.open();
  const pane = b.doc.getElementById('bldPreview');
  assert.equal(pane.dataset.pvState, 'error');
  assert.match(pane.textContent, /The preview couldn’t be built.*The renderer stopped/);
  b.main.fail = null;
  [...pane.querySelectorAll('button')].find(x => /Try again/.test(x.textContent)).click(); await b.settle(12);
  // New HTML: loading until the frame says it has loaded (jsdom may already have fired the frame's load).
  assert.ok(['loading', 'ready'].includes(pane.dataset.pvState));
  assert.equal(pane.querySelector('.app-bld-pv-veil').hidden, pane.dataset.pvState === 'ready');
  assert.doesNotMatch(pane.textContent, /couldn’t be built/, 'the error is gone');
  pane.querySelector('iframe').dispatchEvent(new b.w.Event('load'));
  assert.equal(pane.dataset.pvState, 'ready');
  assert.equal(pane.querySelector('.app-bld-pv-veil').hidden, true);
  b.close();
});

test('U6: a report of another client opens a banner with “Switch to <client>”, which pins it and opens the report', async () => {
  const b = await boot({ settings: { env: NW }, open: new Error('That report belongs to a different client.') });
  await b.App.go('builder', { reportId: 'rep-other-01', envId: 9002, envName: 'Harbour Lane Dental' }); await b.settle(10);
  assert.match(viewText(b.doc), /That report belongs to Harbour Lane Dental\./);
  buttonNamed(b.doc, /^Switch to Harbour Lane Dental$/).click(); await b.settle(12);
  assert.deepEqual(b.calls.filter(c => c.name === 'env:select').pop().payload, { ID: 9002, Name: 'Harbour Lane Dental' });
  assert.deepEqual(b.calls.filter(c => c.name === 'report:open').pop().payload, { reportId: 'rep-other-01' });
  b.close();
  // Without knowing the client: a plain "Pick the client".
  const c = await boot({ settings: { env: NW }, open: new Error('That report belongs to a different client.') });
  await c.App.go('builder', { reportId: 'rep-other-01' }); await c.settle(10);
  assert.ok(buttonNamed(c.doc, /^Pick the client$/));
  c.close();
});

test('U8: a stale client name is replaced by the live Liongard name (Settings and the nav agree)', async () => {
  const live = ENVS[0];
  const b = await boot({ settings: { env: { ID: live.ID, Name: `${live.Name} (old)` } } });
  await b.App.go('settings'); await b.settle(15);
  assert.deepEqual(b.calls.filter(c => c.name === 'env:select').pop().payload, { ID: live.ID, Name: live.Name });
  assert.equal(b.doc.querySelector('#navClient .app-nav-client-n').textContent, live.Name);
  assert.ok(buttonNamed(b.doc, new RegExp(`^Delete ${live.Name}’s reports$`)));
  b.close();
});

test('U9: Connect for a returning MSP: Go to Home is the primary, Start a new report the other, no step-3 number', async () => {
  const b = await boot({ info: { encryption: true, keyPresent: true, retentionMonths: 24, neverIssuedDays: 30, lastPurge: null, clients: [{ instance: 'synth', envId: 9001, reports: 3 }] } });
  await b.App.go('connect'); await b.settle(10);
  const home = buttonNamed(b.doc, /^Go to Home$/);
  const start = buttonNamed(b.doc, /^Start a new report$/);
  assert.ok(home.classList.contains('app-btn--primary'));
  assert.ok(start.classList.contains('app-btn--secondary'));
  assert.ok(home.compareDocumentPosition(start) & b.w.Node.DOCUMENT_POSITION_FOLLOWING, 'Go to Home comes first');
  assert.doesNotMatch(b.doc.querySelector('#step3 .app-step-n').textContent, /3/);
  start.click(); await b.settle(10);
  assert.equal(b.App.currentScreen(), 'client');
  b.close();
  // A first-time user still sees "Start your first report" as the primary.
  const c = await boot();
  await c.App.go('connect'); await c.settle(10);
  assert.ok(buttonNamed(c.doc, /^Start your first report$/).classList.contains('app-btn--primary'));
  c.close();
});

test('Home: New report goes through App.newReport (Client step, fresh wizard); no Settings card', async () => {
  const b = await boot({ settings: { env: NW } });
  b.App.wizardFor(NW.ID).frameworks = ['ce'];
  b.doc.getElementById('lcNew').click(); await b.settle(10);
  assert.equal(b.App.currentScreen(), 'client');
  assert.equal(b.App.wizardFor(NW.ID).frameworks.length, 0, 'a fresh wizard');
  await b.App.go('home'); await b.settle(5);
  assert.equal(b.doc.getElementById('lcSettings'), null);
  b.close();
});
