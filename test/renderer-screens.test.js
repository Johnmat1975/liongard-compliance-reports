// WP11: the app shell and setup screens S0-S5 and S10, in jsdom (no Electron, no network, synthetic data only).
// Every state in the spec's Screens table renders: no key locked (AC-01, UI part), encryption unavailable,
// 0 environments, no profile, under-15% coverage, partial pull, rate-limited, 403. Plus: buttons not hash links,
// one h1 per screen, labelled controls, axe-core clean (colour contrast is checked from the tokens in
// renderer-contrast.test.js, since jsdom has no layout), and the status words agree with the roll-up's.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { boot, viewText, buttonNamed, ENVS } = require('./helpers/renderer');
const SNAP = require('../src/main/report/snapshot');
const { snapshotOf } = require('./helpers/scenarios');
const loader = require('../src/main/report/loader');
const R = require('../src/main/report/recommend');
const ROLLUP = require('../src/main/report/rollup');

const NW = { ID: 9001, Name: 'Northwind Demo' };
const ROOT = path.join(__dirname, '..');
const AXE = fs.readFileSync(path.join(ROOT, 'node_modules/axe-core/axe.min.js'), 'utf8');

// Structural accessibility checks every screen must pass.
function structure(doc, label) {
  const view = doc.getElementById('view');
  assert.equal(view.querySelectorAll('h1').length, 1, `${label}: exactly one h1`);
  for (const a of doc.querySelectorAll('a[href]')) assert.equal(a.getAttribute('href'), '#main', `${label}: only the skip link is a link (buttons, not hash links)`);
  for (const b of doc.querySelectorAll('button')) {
    const name = (b.getAttribute('aria-label') || b.textContent).trim();
    assert.ok(name, `${label}: every button has a name (${b.outerHTML.slice(0, 80)})`);
    assert.notEqual(b.getAttribute('type'), null, `${label}: buttons say their type`);
  }
  for (const i of view.querySelectorAll('input, select, textarea')) {
    const labelled = i.id && doc.querySelector(`label[for="${i.id}"]`);
    assert.ok(labelled || i.getAttribute('aria-label') || i.getAttribute('aria-labelledby'), `${label}: control ${i.id || i.name} has a label`);
  }
  assert.doesNotMatch(view.textContent, /\bundefined\b|\bNaN\b|\[object Object\]|\bnull\b/, `${label}: no leaked placeholders`);
}
async function axe(b, label) {
  if (!b.w.axe) b.w.eval(AXE);
  const r = await b.w.axe.run(b.doc, { rules: { 'color-contrast': { enabled: false } } });
  assert.deepEqual(JSON.parse(JSON.stringify(r.violations.map(v => `${v.id} (${v.nodes.length}): ${v.nodes.slice(0, 2).map(n => n.target.join(' ')).join(' | ')}`))), [], `${label}: axe-core violations`);
}

test('AC-01 (UI): with no key only Connect opens; every other screen is locked; the bar shows no navigation', async () => {
  const b = await boot({ settings: { hasKey: false, synth: false, instance: '' } });
  assert.equal(b.App.currentScreen(), 'connect');
  for (const id of ['home', 'client', 'profile', 'frameworks', 'collect', 'settings', 'drafts', 'builder', 'history', 'brand', 'nonsense']) {
    await b.App.go(id);
    assert.equal(b.App.currentScreen(), 'connect', `${id} is locked`);
  }
  // UI review 2026-12-01: Settings and the client switcher moved into the left nav, which is hidden in first run.
  assert.equal(b.doc.getElementById('settingsBtn'), null, 'no Settings button in the bar');
  assert.equal(b.doc.getElementById('clientPill'), null, 'no client pill in the bar');
  assert.equal(b.doc.getElementById('appNav').hidden, true, 'no left nav without a key');
  assert.equal(b.doc.getElementById('navMenuBtn').hidden, true, 'no Menu button without a key');
  assert.equal(b.doc.getElementById('homeBtn').disabled, true);
  assert.ok(b.doc.body.classList.contains('is-firstrun'));
  assert.match(viewText(b.doc), /Connect to Liongard.*Three steps/);
  assert.equal(buttonNamed(b.doc, /Start your first report/).disabled, true, 'step 3 waits for a connection');
  structure(b.doc, 'connect');
  await axe(b, 'connect');
  assert.ok(!b.calls.some(c => /^(envs:list|profile|run|report|data)/.test(c.name)), 'nothing but settings is asked for while locked');
  b.close();
});

test('S0: connecting sends trimmed values, clears the secret, then step 3 starts the first report', async () => {
  const b = await boot({ settings: { hasKey: false, synth: false, instance: '' } });
  const $ = id => b.doc.getElementById(id);
  // Empty submit: an error names each missing field, nothing is sent.
  $('keyForm').dispatchEvent(new b.w.Event('submit', { cancelable: true }));
  await b.settle();
  assert.match($('keyStatus').textContent, /Enter the instance, the access key, the access secret/);
  assert.equal($('instance').getAttribute('aria-invalid'), 'true');
  assert.ok(!b.calls.some(c => c.name === 'conn:saveKey'));
  $('instance').value = ' EU1 '; $('accessKey').value = ' SYNTHKEY-1 '; $('accessSecret').value = 'SYNTHSECRET-2';
  $('keyForm').dispatchEvent(new b.w.Event('submit', { cancelable: true }));
  await b.settle(10);
  assert.deepEqual(b.calls.find(c => c.name === 'conn:saveKey').payload, { instance: 'eu1', accessKey: 'SYNTHKEY-1', accessSecret: 'SYNTHSECRET-2' });
  assert.equal(b.App.currentScreen(), 'connect');
  assert.match(viewText(b.doc), /You’re connected/);
  assert.ok(!b.doc.getElementById('accessSecret'), 'the secret field is gone once connected');
  const start = buttonNamed(b.doc, /Start your first report/);
  assert.equal(start.disabled, false);
  start.click(); await b.settle(10);
  assert.equal(b.App.currentScreen(), 'client');
  b.close();
});

test('S0: a refused key shows main’s message and empties the secret; encryption unavailable is explained up front', async () => {
  const b = await boot({ settings: { hasKey: false, synth: false, instance: '', encryption: false }, saveKey: new Error('Secure key storage (macOS Keychain or Windows DPAPI) is not available on this computer, so the key was not saved.') });
  assert.match(viewText(b.doc), /can’t keep a key or reports safely/);
  const $ = id => b.doc.getElementById(id);
  $('instance').value = 'us1'; $('accessKey').value = 'K'; $('accessSecret').value = 'S';
  $('keyForm').dispatchEvent(new b.w.Event('submit', { cancelable: true }));
  await b.settle(10);
  assert.match($('keyStatus').textContent, /not available on this computer/);
  assert.equal($('accessSecret').value, '');
  assert.equal($('saveKey').disabled, false);
  b.close();
  // Connected (synthetic) but no secure storage: every screen carries the "can't be saved" banner (Screens S0).
  const c = await boot({ settings: { encryption: false } });
  assert.match(c.doc.getElementById('banners').textContent, /Reports can’t be saved on this computer/);
  c.close();
});

test('S1 Home: a launcher of four real buttons, the wide primary first, no data until a client is picked', async () => {
  const b = await boot();
  assert.equal(b.App.currentScreen(), 'home');
  const cards = [...b.doc.querySelectorAll('.app-launcher button')];
  // UI review 2026-12-01 Q2: Settings lives in the left nav, so it is no longer a Home card.
  assert.deepEqual(cards.map(c => c.querySelector('.app-lc-t').textContent), ['New report', 'Continue a draft', 'Report history', 'Brand']);
  assert.ok(cards[0].classList.contains('app-lc--wide'));
  assert.match(b.doc.getElementById('lcDraftsNote').textContent, /Pick a client/);
  assert.ok(!b.calls.some(c => c.name === 'report:list'), 'no report data is asked for without a client');
  assert.doesNotMatch(viewText(b.doc), /%/, 'no percentage anywhere on Home');
  structure(b.doc, 'home');
  await axe(b, 'home');
  cards[2].click(); await b.settle();
  // WP13: history is per client, so with no client picked the picker opens first (and comes back to history).
  assert.equal(b.App.currentScreen(), 'client');
  b.close();
  const c = await boot({ settings: { env: NW }, reports: [{ id: 'rep-1', state: 'draft', title: 'Q4', frameworks: ['ce'], updatedAt: '2026-11-28T10:00:00Z' }, { id: 'rep-2', state: 'draft', frameworks: ['cis-ig1'], updatedAt: '2026-11-20T10:00:00Z' }, { id: 'rep-3', state: 'issued', frameworks: ['ce'] }] });
  assert.equal(c.doc.getElementById('lcDraftsNote').textContent, '2 drafts for Northwind Demo');
  buttonNamed(c.doc, /^Continue a draft/).click(); await c.settle();
  assert.equal(c.App.currentScreen(), 'drafts');
  assert.equal(c.doc.querySelectorAll('.app-dt-row').length, 2, 'issued reports are not drafts');
  structure(c.doc, 'drafts');
  buttonNamed(c.doc, /^Open Q4,/).click(); await c.settle();
  assert.equal(c.App.currentScreen(), 'builder');
  assert.match(viewText(c.doc), /Report builder/, 'the builder (WP12) opens; it is tested against the real handlers in builder.test.js');
  c.close();
});

test('S2: type-ahead list with profile, pull and issue status; arrows move through it; picking pins the client', async () => {
  const b = await boot({ info: { encryption: true, keyPresent: true, retentionMonths: 24, neverIssuedDays: 30, lastPurge: null,
    clients: [{ instance: 'synth', envId: 9001, current: false, files: 3, bytes: 900, reports: 1, snapshots: 1, versions: 1, profile: true, lastPull: '2026-11-28T09:00:00Z', lastIssued: '2026-09-12T09:00:00Z' }] } });
  await b.App.go('client', { purpose: 'new' }); await b.settle(10);
  const rows = () => [...b.doc.querySelectorAll('#clientList button')];
  assert.equal(rows().length, ENVS.length);
  const nw = rows().find(r => /Northwind/.test(r.textContent));
  assert.match(nw.textContent, /Environment 9001 · Profile set · Evidence pulled \d+ days? ago · Last issued 12 Sep 2026/);
  assert.match(rows().find(r => /Riverside/.test(r.textContent)).textContent, /No profile yet · No evidence pulled yet · No issued report/);
  const search = b.doc.getElementById('clientSearch');
  search.value = 'north'; search.dispatchEvent(new b.w.Event('input'));
  assert.equal(rows().length, 1);
  assert.match(b.doc.getElementById('clientCount').textContent, /1 match/);
  search.dispatchEvent(new b.w.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  assert.equal(b.doc.activeElement, rows()[0], '↓ moves into the list');
  rows()[0].dispatchEvent(new b.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(b.doc.activeElement, search, 'Esc returns to the search');
  structure(b.doc, 'client');
  await axe(b, 'client');
  rows()[0].click(); await b.settle(10);
  assert.deepEqual(b.calls.find(c => c.name === 'env:select').payload, NW);
  assert.equal(b.App.currentScreen(), 'profile', 'no drafts: straight to the profile');
  b.close();
});

test('S2 states: 0 environments, Liongard unreachable, a cut-off list, the old client no longer visible, a client with drafts', async () => {
  let b = await boot({ envs: { items: [], truncated: [] } });
  await b.App.go('client'); await b.settle(10);
  assert.match(viewText(b.doc), /This key can’t see any clients\..*Check the key’s access/);
  assert.ok(buttonNamed(b.doc, /Change key/));
  structure(b.doc, 'client 0 envs'); b.close();

  b = await boot({ envs: new Error('Liongard refused the API key (401).') });
  await b.App.go('client'); await b.settle(10);
  assert.match(viewText(b.doc), /Can’t reach Liongard\..*401.*still there/);
  b.close();

  b = await boot({ settings: { env: { ID: 4242, Name: 'Old Client Ltd' } }, envs: { items: ENVS, truncated: ['environments (first 20000)'] } });
  await b.App.go('client'); await b.settle(10);
  assert.match(viewText(b.doc), /Only part of the client list was read/);
  assert.match(viewText(b.doc), /Old Client Ltd isn’t visible to your key any more/);
  b.close();

  b = await boot({ reports: [{ id: 'rep-9', state: 'draft', title: 'CE draft', frameworks: ['ce'], updatedAt: '2026-11-27T10:00:00Z' }] });
  await b.App.go('client', { purpose: 'new' }); await b.settle(10);
  [...b.doc.querySelectorAll('#clientList button')].find(r => /Northwind/.test(r.textContent)).click();
  await b.settle(10);
  assert.equal(b.App.currentScreen(), 'client');
  assert.match(viewText(b.doc), /Northwind Demo has a draft.*Continue draft.*Start a new report/);
  assert.equal(b.doc.activeElement.id, 'choiceTitle', 'focus moves to the choice');
  buttonNamed(b.doc, /^Start a new report/).click(); await b.settle(10);
  assert.equal(b.App.currentScreen(), 'profile');
  b.close();
});

test('S3: no profile offers "Answer 6 questions" or "Skip"; every question allows Not sure; saving sends a valid profile', async () => {
  const b = await boot({ settings: { env: NW } });
  await b.App.go('profile'); await b.settle(10);
  const text = viewText(b.doc);
  assert.match(text, /Answer 6 questions so we recommend the right frameworks/);
  assert.ok(buttonNamed(b.doc, /Skip: show all frameworks/));
  const fieldsets = [...b.doc.querySelectorAll('fieldset.app-q')];
  assert.equal(fieldsets.length, 10);
  for (const f of fieldsets) {
    if (['countries', 'certifications'].includes(f.dataset.q)) assert.doesNotMatch(f.textContent, /Not sure/, `${f.dataset.q} is a multi-select: no Not sure box`);
    else assert.match(f.textContent, /Not sure/, `${f.dataset.q} allows Not sure`);
  }
  structure(b.doc, 'profile');
  await axe(b, 'profile');
  // Answer UK, retail, cards yes; leave the rest.
  const $ = id => b.doc.getElementById(id);
  assert.equal($('pq-countries-unsure'), null);
  // No country ticked: the form refuses to save and says why.
  $('profileForm').dispatchEvent(new b.w.Event('submit', { cancelable: true }));
  await b.settle(5);
  assert.ok(!b.calls.some(c => c.name === 'profile:save'), 'nothing saved without a country');
  assert.match(viewText(b.doc), /Pick at least one country/);
  // L10: no option starts disabled; CE options appear only once GB is ticked.
  assert.ok([...b.doc.querySelectorAll('input[type=checkbox]')].every(i => !i.disabled), 'no checkbox is disabled');
  assert.equal($('pq-certifications-ce').closest('.app-opt').hidden, true, 'CE hidden until GB is ticked');
  $('pq-countries-GB').checked = true; $('pq-countries-GB').dispatchEvent(new b.w.Event('change', { bubbles: true }));
  assert.equal($('pq-certifications-ce').closest('.app-opt').hidden, false, 'CE shows for a UK client');
  $('pq-vertical-retail').checked = true;
  $('pq-cards-yes').checked = true;
  $('profileForm').dispatchEvent(new b.w.Event('submit', { cancelable: true }));
  await b.settle(10);
  const sent = b.calls.find(c => c.name === 'profile:save').payload.profile;
  assert.deepEqual(sent.countries, ['GB']);
  assert.equal(sent.vertical, 'retail');
  assert.equal(sent.cards, 'yes');
  assert.equal(sent.insurance, 'unsure');
  assert.equal(sent.certifications, 'unsure');
  assert.doesNotThrow(() => R.normaliseProfile(sent, loader.loadDefault().recommend), 'main accepts what the form sends');
  assert.equal(b.App.currentScreen(), 'frameworks');
  b.close();
});

test('S3: a profile from another client record opens read-only; Skip shows every framework as "Possibly applies"', async () => {
  let b = await boot({ settings: { env: NW }, profile: { envId: 9001, profile: { schema: 1, countries: ['GB'], vertical: 'retail' }, updatedAt: '2026-11-01T00:00:00Z', readOnly: true, mismatch: true } });
  await b.App.go('profile'); await b.settle(10);
  assert.match(viewText(b.doc), /This profile opens read-only/);
  assert.equal(b.doc.querySelector('fieldset.app-qs').disabled, true);
  assert.equal(b.doc.getElementById('pq-countries-GB').checked, true, 'the saved answers show');
  assert.ok(!b.doc.getElementById('saveProfile'), 'no save button');
  b.close();

  b = await boot({ settings: { env: NW } });
  await b.App.go('profile'); await b.settle(10);
  buttonNamed(b.doc, /Skip: show all frameworks/).click(); await b.settle(10);
  assert.equal(b.App.currentScreen(), 'frameworks');
  assert.deepEqual(b.calls.filter(c => c.name === 'profile:recommend').pop().payload, { profile: {}, capabilities: 'latest' });
  assert.match(viewText(b.doc), /Showing every framework/);
  assert.match(viewText(b.doc), /Possibly applies: confirm/);
  b.close();
});

test('S4: tiers with Because and Confirm, the ceiling before any pull, 1-4 frameworks, a reason to leave one out (GR-9)', async () => {
  const b = await boot({ settings: { env: NW } });
  // UK retail taking cards (AC-05): CE baseline, PCI and GDPR 32.
  b.lgcr.profile.recommend = async p => JSON.parse(JSON.stringify(require('../src/main/ipc/profile').handlers.recommend({ ...p, profile: { countries: ['GB'], vertical: 'retail', cards: 'yes' } }, b.ctx)));
  await b.App.go('frameworks'); await b.settle(10);
  const text = viewText(b.doc);
  assert.match(text, /Baseline/);
  assert.match(text, /Because: /);
  assert.match(text, /No evidence has been pulled for this client yet/);
  assert.match(text, /Liongard can evidence at most \d+ of \d+/);
  const box = id => b.doc.getElementById(`fw-${id}`);
  assert.equal(box('ce').checked, true, 'the baseline is chosen by default');
  assert.equal(b.doc.getElementById('fw-ce-p').checked, true, 'and leads');
  assert.ok(box('pci'), 'PCI is offered');
  structure(b.doc, 'frameworks');
  await axe(b, 'frameworks');
  // Untick every chosen one → error summary; then leave a recommended one out without a reason → asked for one.
  for (const el of b.doc.querySelectorAll('.app-fw input[type=checkbox]:checked')) { el.checked = false; el.dispatchEvent(new b.w.Event('change')); }
  b.doc.getElementById('fwForm').dispatchEvent(new b.w.Event('submit', { cancelable: true }));
  await b.settle();
  const errs = b.doc.getElementById('fwErrors');
  assert.equal(errs.hidden, false);
  assert.match(errs.textContent, /Choose at least one framework/);
  assert.match(errs.textContent, /Say why .* is left out/);
  assert.equal(b.doc.activeElement, errs, 'focus moves to the summary');
  box('ce').checked = true; box('ce').dispatchEvent(new b.w.Event('change'));
  // Give every left-out recommended framework a reason.
  for (const t of b.doc.querySelectorAll('.app-fw-reason:not([hidden]) textarea')) { t.value = 'Out of scope this quarter'; t.dispatchEvent(new b.w.Event('input')); }
  b.doc.getElementById('fwForm').dispatchEvent(new b.w.Event('submit', { cancelable: true }));
  await b.settle(10);
  assert.equal(b.App.currentScreen(), 'collect');
  const w = JSON.parse(JSON.stringify(b.App.wizardFor(9001)));
  assert.deepEqual(w.frameworks, ['ce']);
  assert.equal(w.primary, 'ce');
  assert.ok(Object.keys(w.reasons).length >= 1 && Object.values(w.reasons).every(r => r === 'Out of scope this quarter'));
  b.close();
});

test('S4 states: no regional match shows the CIS baseline; under 15% coverage shows the attestation-workbook warning', async () => {
  const b = await boot({ settings: { env: NW } });
  // A pull with nothing Liongard could read: every framework falls under 15%. (FIX-A A16: after a pull, coverage is the
  // pull's evidenced count, so the low-coverage case needs a pull with little evidence, not just few inspectors.)
  const snap = snapshotOf('empty-env', { now: new Date('2026-11-30T10:00:00Z'), loaded: loader.loadDefault() });
  SNAP.save(b.ctx.store, { ...snap, instance: 'synth', env: NW });
  b.lgcr.profile.recommend = async p => JSON.parse(JSON.stringify(require('../src/main/ipc/profile').handlers.recommend({ ...p, profile: { countries: ['OTHER'] } }, b.ctx)));
  await b.App.go('frameworks'); await b.settle(10);
  const text = viewText(b.doc);
  assert.match(text, /No regional framework matched this profile\..*CIS Controls v8\.1 IG1/);
  assert.match(text, /Coverage uses the inspectors in this client’s last evidence pull/);
  assert.match(text, /Liongard evidences \d+ of \d+ .* in the last pull/);
  assert.match(text, /under 15% of this framework .* attestation workbook/);
  b.close();
});

test('S5: a pull shows per-part progress, then a coverage summary per capability, then builds the draft', async () => {
  const b = await boot({ settings: { env: NW } });
  Object.assign(b.App.wizardFor(9001), { frameworks: ['ce', 'gdpr32'], primary: 'ce', recommended: ['ce', 'gdpr32', 'cis-ig1'], reasons: { 'cis-ig1': 'CE is the UK baseline' } });
  await b.App.go('collect'); await b.settle(10);
  assert.match(viewText(b.doc), /Report on: Cyber Essentials v3\.3 \(Danzell\) \(lead\), GDPR \/ UK GDPR Article 32.*Ready to collect/);   // live should-fix L14: names, not pack ids
  structure(b.doc, 'collect ready');
  buttonNamed(b.doc, /^Collect evidence$/).click();
  await b.runner.wait(); await b.settle(20);
  assert.deepEqual(b.calls.find(c => c.name === 'run:start').payload, { packs: ['ce', 'gdpr32'] });
  const text = viewText(b.doc);
  assert.match(text, /Evidence collected at \d\d:\d\d\./);
  const table = b.doc.querySelector('table.app-table');
  assert.equal(table.querySelector('caption').textContent, 'Evidence by area');
  assert.ok(table.querySelectorAll('tbody tr').length >= 10);
  for (const td of table.querySelectorAll('tbody td:nth-child(2)')) assert.match(td.textContent, /Current|Aging|Stale|Never read|Not covered/, 'every area says its state in words');
  assert.match(text, /\d+ of \d+ checks used by these frameworks have evidence/);   // FIX-A A7: counted after the gates, per framework
  structure(b.doc, 'collect done');
  await axe(b, 'collect done');
  buttonNamed(b.doc, /^Build the report$/).click(); await b.settle(10);
  const { title, ...created } = b.calls.find(c => c.name === 'report:create').payload;
  assert.deepEqual(created, { frameworks: ['ce', 'gdpr32'], primary: 'ce', recommended: ['ce', 'gdpr32', 'cis-ig1'], reasons: { 'cis-ig1': 'CE is the UK baseline' } });
  // Must-fix one-report-per-framework: with separate reports (the default for 2+ frameworks) the shared title names no
  // framework (each report's cover names its own under it); a combined report keeps "client · frameworks · quarter".
  assert.match(title, /^Northwind Demo · Q[1-4] \d{4}$/, 'a distinct default title: client · quarter');
  assert.equal(b.App.currentScreen(), 'builder');
  b.close();
});

test('S5 states: partial pull with a 403 ("this key can’t read X"), rate-limited pause, cancel, failure', async () => {
  // Harbour Lane Dental: the synthetic key can't read email domains (403).
  const b = await boot({ settings: { env: { ID: 9002, Name: 'Harbour Lane Dental' } } });
  Object.assign(b.App.wizardFor(9002), { frameworks: ['ce'], primary: 'ce', recommended: ['ce'], reasons: {} });
  await b.App.go('collect'); await b.settle(10);
  buttonNamed(b.doc, /^Collect evidence$/).click();
  await b.runner.wait(); await b.settle(20);
  const text = viewText(b.doc);
  assert.match(text, /with gaps/);
  assert.match(text, /NO EVIDENCE in the report, never a pass/);
  assert.match(text, /Email domains: .*(403|can’t read|can't read)/i);
  b.close();

  // Paused (429) and cancel, driven through a fake runner so the timing is exact.
  const view = { runId: 'run-1', instance: 'synth', envId: 9001, envName: 'Northwind Demo', startedOn: '2026-11-30T10:00:00.000Z', deadlineAt: '2026-11-30T10:15:00.000Z', parts: [{ part: 'cov', label: 'Devices and endpoint protection', state: 'waiting' }, { part: 'id', label: 'Identities and MFA', state: 'waiting' }], done: 0, of: 2, paused: null };
  const fake = { start: () => view, cancel: () => ({ ok: true }), status: () => ({ running: null, last: null }) };
  const c = await boot({ settings: { env: NW }, runner: fake });
  await c.App.go('collect'); await c.settle(10);
  buttonNamed(c.doc, /^Collect evidence$/).click(); await c.settle(10);
  assert.match(viewText(c.doc), /Collecting evidence….*stops by/);
  assert.ok(c.doc.querySelector('progress'));
  c.ctx.send('run:progress', { runId: 'run-1', envId: 9001, state: 'running', part: 'cov', label: 'Devices and endpoint protection', partState: 'done', done: 1, of: 2 });
  c.ctx.send('run:progress', { runId: 'run-1', envId: 9001, state: 'running', part: 'id', label: 'Identities and MFA', partState: 'error', error: 'This key can’t read identity inventory (403 on /v2/inventory/identities/query), so the checks that need it show No evidence.', done: 2, of: 2 });
  c.ctx.send('run:progress', { runId: 'run-1', envId: 9001, state: 'paused', resumeInSec: 40, message: 'Liongard is busy. Paused, resuming in 40 s.' });
  await c.settle(5);
  const t = viewText(c.doc);
  assert.match(t, /Liongard is busy\. Paused, resuming in 40 s\./);
  assert.match(t, /Devices and endpoint protection.*Read/);
  assert.match(t, /Identities and MFA.*Couldn’t read.*can’t read identity inventory \(403/);
  assert.equal(c.doc.querySelector('progress').value, 2);
  structure(c.doc, 'collect running');
  c.ctx.send('run:progress', { runId: 'run-1', envId: 9001, state: 'running', resumed: true });
  await c.settle();
  assert.doesNotMatch(viewText(c.doc), /Paused, resuming/);
  c.ctx.send('run:progress', { runId: 'other-run', envId: 9001, state: 'failed', error: 'not mine' });
  await c.settle();
  assert.doesNotMatch(viewText(c.doc), /not mine/, 'events from another run are ignored');
  buttonNamed(c.doc, /^Cancel$/).click(); await c.settle();
  assert.deepEqual(c.calls.find(x => x.name === 'run:cancel').payload, { runId: 'run-1' });
  c.ctx.send('run:progress', { runId: 'run-1', envId: 9001, state: 'cancelled', finishedOn: '2026-11-30T10:01:00.000Z' });
  await c.settle();
  assert.match(viewText(c.doc), /Pull cancelled\..*Nothing was saved/);
  // Failure: the reason, nothing saved, and a way to change the key.
  buttonNamed(c.doc, /^Collect evidence$/).click(); await c.settle(10);
  c.ctx.send('run:progress', { runId: 'run-1', envId: 9001, state: 'failed', error: 'Liongard refused the API key (401).', finishedOn: '2026-11-30T10:02:00.000Z' });
  await c.settle();
  assert.match(viewText(c.doc), /The pull failed\. Nothing was saved\..*401/);
  assert.ok(buttonNamed(c.doc, /^Change key$/));
  c.close();
});

test('S5: report:create failing (no secure storage) shows the reason and keeps the user on the screen', async () => {
  const b = await boot({ settings: { env: NW }, create: new Error('Secure storage is not available on this computer, so nothing was saved.') });
  Object.assign(b.App.wizardFor(9001), { frameworks: ['ce'], primary: 'ce', recommended: ['ce'], reasons: {} });
  await b.App.go('collect'); await b.settle(10);
  buttonNamed(b.doc, /^Collect evidence$/).click();
  await b.runner.wait(); await b.settle(20);
  buttonNamed(b.doc, /^Build the report$/).click(); await b.settle(10);
  assert.equal(b.App.currentScreen(), 'collect');
  assert.match(viewText(b.doc), /Secure storage is not available/);
  b.close();
});

test('S10 Settings: connection, theme, encryption, retention with a preview, deletes behind a confirm dialog', async () => {
  const b = await boot({ settings: { env: NW, synth: false, instance: 'us1', lastTest: { at: new Date(Date.now() - 26 * 3600e3).toISOString(), environments: 3 } },   // 1 day ago whatever today is
    info: { encryption: true, keyPresent: true, retentionMonths: 24, neverIssuedDays: 30, lastPurge: { at: '2026-11-30T08:00:00Z', removed: 1, unreadable: 0 },
      clients: [{ instance: 'us1', envId: 9001, current: true, files: 5, bytes: 20480, reports: 2, snapshots: 2, versions: 1 }, { instance: 'eu1', envId: 7, current: false, files: 1, bytes: 10, reports: 0, snapshots: 1, versions: 0 }] } });
  await b.App.go('settings'); await b.settle(10);
  const text = viewText(b.doc);
  assert.match(text, /us1\.app\.liongard\.com/);
  assert.match(text, /3 clients visible, tested 1 day ago/);
  assert.match(text, /Encrypted at rest/);
  assert.match(text, /deleted 30 days after they were pulled/);
  assert.match(text, /1 client from another Liongard instance is also stored here/);
  const table = b.doc.querySelector('table.app-table');
  assert.match(table.textContent, /Northwind Demo.*Current/, 'names come from the client list by environment ID');
  structure(b.doc, 'settings');
  await axe(b, 'settings');
  // Theme: the Settings switch and the bar switch stay in step.
  b.doc.querySelector('#view [data-theme-choice="dark"]').click();
  assert.equal(b.doc.documentElement.getAttribute('data-theme'), 'dark');
  assert.equal(b.doc.querySelector('.app-bar [data-theme-choice="dark"]').getAttribute('aria-pressed'), 'true');
  b.doc.querySelector('.app-bar [data-theme-choice="system"]').click();
  assert.equal(b.doc.documentElement.hasAttribute('data-theme'), false);
  // Retention: a dry run first, then a confirm dialog because something would be removed.
  b.doc.getElementById('retention').value = '12';
  buttonNamed(b.doc, /^Apply$/).click(); await b.settle(5);
  assert.deepEqual(b.calls.find(c => c.name === 'data:retention').payload, { months: 12, dryRun: true });
  let dlg = b.doc.querySelector('dialog.app-dialog');
  assert.ok(dlg, 'a dialog asks first');
  assert.match(dlg.textContent, /deletes 2 issued versions and snapshots now.*can’t be undone/);
  assert.equal(b.doc.activeElement.textContent.trim(), 'Cancel', 'the safe choice has focus');
  [...dlg.querySelectorAll('button')].find(x => /Change and delete/.test(x.textContent)).click(); await b.settle(5);
  assert.deepEqual(b.calls.filter(c => c.name === 'data:retention').pop().payload, { months: 12 });
  // Delete all: the confirm button only works once the "I understand" box is ticked.
  buttonNamed(b.doc, /^Delete all reports$/).click(); await b.settle();
  dlg = b.doc.querySelector('dialog.app-dialog');
  const ok = [...dlg.querySelectorAll('button')].find(x => /Delete all reports/.test(x.textContent));
  assert.equal(ok.disabled, true);
  const box = dlg.querySelector('input[type=checkbox]');
  box.checked = true; box.dispatchEvent(new b.w.Event('change'));
  assert.equal(ok.disabled, false);
  ok.click(); await b.settle(10);
  assert.deepEqual(b.calls.find(c => c.name === 'data:deleteAll').payload, { confirm: true });
  // Cancelling a delete sends nothing.
  buttonNamed(b.doc, /^Delete Northwind Demo’s reports$/).click(); await b.settle();
  [...b.doc.querySelector('dialog.app-dialog').querySelectorAll('button')].find(x => x.textContent.trim() === 'Cancel').click(); await b.settle();
  assert.ok(!b.calls.some(c => c.name === 'data:deleteClient'));
  assert.equal(b.doc.querySelector('dialog.app-dialog'), null, 'the dialog is gone');
  b.close();
});

test('the shell: damaged-store warning banner, client switcher, focus on the screen title, placeholders for later screens', async () => {
  const b = await boot({ settings: { env: NW, warnings: ['settings.json was damaged; the backup copy was restored and the damaged file kept as settings.json.corrupt-1.'] } });
  assert.match(b.doc.getElementById('banners').textContent, /Saved work was repaired.*backup copy was restored/);
  // The client switcher is at the top of the left nav now (UI review 2026-12-01 §2.3); "All clients…" opens the picker.
  assert.equal(b.doc.querySelector('#navClient .app-nav-client-n').textContent, 'Northwind Demo');
  assert.match(b.doc.getElementById('navClient').getAttribute('aria-label'), /Client: Northwind Demo, environment 9001\. Change client/);
  b.doc.getElementById('navClient').click(); await b.settle(10);
  b.doc.getElementById('navAllClients').click(); await b.settle(10);
  assert.equal(b.App.currentScreen(), 'client');
  await b.App.go('settings'); await b.settle(10);
  assert.equal(b.doc.activeElement.tagName, 'H1', 'focus lands on the new screen’s heading');
  buttonNamed(b.doc, /^Dismiss$/).click();
  assert.doesNotMatch(b.doc.getElementById('banners').textContent, /repaired/);
  // WP13 registers history and brand (no placeholders remain).
  await b.App.go('history'); assert.match(viewText(b.doc), /Report history/); assert.doesNotMatch(viewText(b.doc), /arrives in a later build/);
  await b.App.go('builder'); assert.match(viewText(b.doc), /No report is open/, 'WP12 registers the builder');
  // ?screen= opens a screen directly (dev snapshots) but still honours the lock.
  b.close();
  const c = await boot({ settings: { hasKey: false, synth: false, instance: '' }, search: '?screen=settings' });
  assert.equal(c.App.currentScreen(), 'connect');
  c.close();
});

test('status vocabulary: one word per status, the same as the roll-up prints (D16); ATTESTED is never green', () => {
  const ST = require('../src/renderer/status');
  for (const status of ['pass', 'inpart', 'partial', 'fail', 'risk', 'attested', 'recorded', 'awaiting', 'expired']) {
    assert.equal(ST.STATUS[status].word, ROLLUP.wordOf({ status, modifier: null, noEvidence: false }), status);
  }
  assert.equal(ST.wordOf('inpart', 'AGING'), ROLLUP.wordOf({ status: 'inpart', modifier: 'AGING', noEvidence: false }));
  assert.notEqual(ST.STATUS.attested.tone, 'ok');
  assert.notEqual(ST.STATUS.recorded.tone, 'ok');
  for (const s of Object.values(ST.STATUS)) assert.ok(s.word && s.glyph, 'word and glyph, never colour alone');
  const now = Date.parse('2026-11-30T10:00:00Z');
  assert.equal(ST.ageText('2026-11-30T01:00:00Z', now), 'today');
  assert.equal(ST.ageText('2026-11-29T09:00:00Z', now), '1 day ago');
  assert.equal(ST.ageText('2026-10-01T10:00:00Z', now), '2 months ago');
  assert.equal(ST.ageText(null, now), 'never');
});

test('renderer sources: no innerHTML or insertAdjacentHTML, no inline handlers, no hash links, no Node or ipcRenderer', () => {
  const dir = path.join(ROOT, 'src/renderer');
  for (const f of fs.readdirSync(dir).filter(n => n.endsWith('.js'))) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    assert.doesNotMatch(src, /\.innerHTML\s*=|\.outerHTML\s*=|insertAdjacentHTML|document\.write/, `${f}: data reaches the page as text only`);
    assert.doesNotMatch(src, /\brequire\(|ipcRenderer|process\.versions/, `${f}: the renderer uses window.lgcr only`);
    assert.doesNotMatch(src, /href\s*[:=]\s*['"`]#/, `${f}: buttons, not hash links`);
    assert.doesNotMatch(src, /\beval\(|new Function\(/, `${f}: no eval`);
  }
  assert.ok(!fs.existsSync(path.join(dir, 'connect-stub.js')), 'the WP2 stub is gone');
});

// ---------- FIX-A A17 (QA #1): the defaults validate on their own ----------
// Every profile recommend.test.js uses (each over its full BASE profile): open S4, press Continue with no other
// clicks, and the wizard moves to Collect with no errors. Goes red until review item B1 (GR-9 reason rule) lands.
test('s4-defaults-valid: for every recommend.test.js profile, Continue with no clicks gives no errors', async () => {
  const BASE = { countries: ['GB'], vertical: 'general', size: 'small', cards: 'no', insurance: 'no', certifications: ['none'],
    nis2Entity: 'no', regulatedFinancial: 'no', publicSectorSupplier: 'no', usFederalSupplier: 'no' };
  const PROFILES = [
    {}, { countries: ['AU'] }, { countries: ['NZ'] }, { countries: ['ZA'] }, { countries: ['OTHER'] }, { countries: ['GB'] },
    { countries: ['GB'], vertical: 'retail', cards: 'yes' }, { countries: ['GB'], vertical: 'retail', cards: 'no' }, { countries: ['GB'], vertical: 'retail', cards: 'unsure' },
    { countries: ['FR'], vertical: 'general', nis2Entity: 'yes' }, { countries: ['FR'], vertical: 'healthcare', size: 'large', nis2Entity: 'no', regulatedFinancial: 'no' },
    { countries: ['IE'], vertical: 'finance', size: 'medium', nis2Entity: 'unsure', regulatedFinancial: 'yes' },
    { countries: ['US'], vertical: 'healthcare', size: 'medium' }, { countries: ['US'], vertical: 'finance', insurance: 'yes', certifications: ['soc2'], usFederalSupplier: 'yes' },
  ];
  const failures = [];
  for (const p of PROFILES) {
    const profile = { ...BASE, ...p };
    const b = await boot({ settings: { env: NW } });
    b.lgcr.profile.recommend = async q => JSON.parse(JSON.stringify(require('../src/main/ipc/profile').handlers.recommend({ ...q, profile }, b.ctx)));
    await b.App.go('frameworks'); await b.settle(10);
    const btn = buttonNamed(b.doc, /^Continue to evidence$/);
    if (btn) btn.click(); else b.doc.getElementById('fwForm').dispatchEvent(new b.w.Event('submit', { cancelable: true }));
    await b.settle(10);
    const errs = b.doc.getElementById('fwErrors');
    if (b.App.currentScreen() !== 'collect' || (errs && !errs.hidden)) failures.push(`${JSON.stringify(p)}: ${errs && !errs.hidden ? errs.textContent.replace(/\s+/g, ' ').trim().slice(0, 160) : `stayed on ${b.App.currentScreen()}`}`);
    b.close();
  }
  assert.deepEqual(failures, [], 'the default choices must pass their own validation');
});
