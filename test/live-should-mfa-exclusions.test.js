// Live should-fix, mfa-exclusions package (docs/reviews/2026-12-01-live/product-manager.md L22, owner decision Q3).
// Synthetic data only: the Dunder shape (lgadmin, "Sandbox Liongard", "MOD Administrator", a Duo service account in the
// admin MFA list) is rebuilt from the Northwind Demo snapshot by changing populations and item names.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { NOW, loaded, snap, build, stateOf } = require('./helpers/report-fixture');
const EXCL = require('../src/main/report/exclusions');
const LINT = require('../src/main/report/lint');
const CSV = require('../src/main/report/csv');
const IPC = require('../src/main/ipc/handle');
const XI = require('../src/main/ipc/exclusions');
const R = require('../src/main/ipc/report');
const X = require('../src/main/ipc/export');
const { renderHtml } = require('../src/main/report/render-html');
const { mainCtx, bootBuilder } = require('./helpers/builder');

const MSP = 'Contoso IT';
const render = m => renderHtml(m, { fonts: false, brand: { name: MSP } });
const clone = v => JSON.parse(JSON.stringify(v));
const pop = (inScope, evaluated, passing, unit, extra = {}) => ({ inScope, evaluated, passing, unit, ...extra });
const item = (t, kind = 'Admin', d = 'No MFA reported') => ({ kind, t, d });
const SERVICE = ['lgadmin', 'Sandbox Liongard', 'MOD Administrator', 'Dunder Mifflin Duo'];
const PEOPLE = ['Jordan Blake', 'Pam Synth', 'Jim Synth', 'Dwight Synth', 'Angela Synth'];

// Dunder (live 1 Dec, technical PDF p10/p29/p31): admin MFA 0 of 9 with MFA data (11 no data), the 9 named including
// the Liongard, sandbox, demo-tenant and Duo service accounts; people MFA 1 of 18 (11 no data).
function dunder() {
  const s = clone(snap('northwind'));
  const k = key => s.checks.find(c => c.key === key);
  Object.assign(k('privMfa'), { status: 'fail', pop: pop(20, 9, 0, 'accounts with admin rights', { noData: 11 }), items: [...SERVICE, ...PEOPLE].map(n => item(n)),
    evidence: `0 of 9 accounts with admin rights and MFA data have MFA everywhere; no MFA data for 11. Missing: ${[...SERVICE, ...PEOPLE].join(', ')}` });
  const users = [...SERVICE, ...PEOPLE, ...Array.from({ length: 8 }, (_, i) => `Person ${i + 1}`)];
  Object.assign(k('mfa'), { status: 'fail', pop: pop(29, 18, 1, 'people', { noData: 11 }), items: users.map(n => item(n, 'User')),
    evidence: '1 of 18 people with MFA data have MFA in every system; no MFA data for 11' });
  return s;
}
const EXCLUDE = [{ name: 'lgadmin', reason: 'msp' }, { name: 'sandbox  liongard', reason: 'service' }, { name: 'MOD Administrator', reason: 'service' }];
const modelOf = (edition, items = EXCLUDE, snapshot = dunder(), frameworks = ['ce', 'gdpr32']) =>
  build({ ...stateOf({ edition, frameworks }), exclusions: items }, { snapshot, msp: { name: MSP } });
const text = h => h.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, '\'').replace(/&quot;/g, '"').replace(/\s+/g, ' ');

// ---------- Counts ----------
test('L22: exclusions come out of both MFA populations before counting (Dunder shape)', () => {
  const before = modelOf('client', []);
  const m = modelOf('client');
  assert.deepEqual(before.locked.checks.privMfa.pop, pop(20, 9, 0, 'accounts with admin rights', { noData: 11 }));
  assert.deepEqual(m.locked.checks.privMfa.pop, pop(17, 6, 0, 'accounts with admin rights', { noData: 11 }));
  assert.deepEqual(m.locked.checks.mfa.pop, pop(26, 15, 1, 'people', { noData: 11 }));
  assert.equal(m.locked.facts['check.privMfa.inScope'], 17);
  assert.equal(m.locked.facts['check.privMfa.failing'], 6);
  assert.equal(m.locked.facts['check.privMfa.excluded'], 3);
  assert.equal(m.locked.checks.privMfa.status, 'fail');   // still people without MFA: still FAIL
  assert.match(m.locked.checks.privMfa.population, /; 3 accounts excluded by Contoso IT$/);
  assert.equal(m.exclusions.count, 3);
  assert.deepEqual(m.exclusions.reasons, { service: 2, 'break-glass': 0, msp: 1 });
  assert.equal(before.exclusions, null);
});

test('L22: no default list: with nothing ticked, nothing changes; suggestions are only suggestions', () => {
  const s = dunder();
  const out = EXCL.apply(s, [], { msp: MSP });
  assert.equal(out.summary, null);
  assert.equal(out.snapshot, s);
  const sugg = EXCL.suggestions(s, []).map(x => x.name);
  for (const n of SERVICE) assert.ok(sugg.includes(n), `${n} suggested`);
  for (const n of PEOPLE) assert.ok(!sugg.includes(n), `${n} not suggested`);
  assert.ok(!EXCL.suggestions(s, [{ name: 'LGADMIN', reason: 'msp' }]).some(x => x.name === 'lgadmin'), 'a listed name is not suggested again');
  assert.throws(() => EXCL.normalise([{ name: 'lgadmin' }]), /Choose why lgadmin is excluded/);
  assert.throws(() => EXCL.normalise([{ name: '', reason: 'msp' }]), /needs a name/);
  assert.equal(EXCL.normalise([{ name: 'a', reason: 'msp' }, { name: ' A ', reason: 'service' }]).length, 1);
});

// ---------- Editions ----------
test('L22: the client edition prints the count and no excluded name (model, HTML, CSV)', () => {
  const m = modelOf('client');
  const json = JSON.stringify(m), html = text(render(m)), csv = CSV.remediationCsv ? CSV.remediationCsv(m) : '';
  for (const n of ['lgadmin', 'Sandbox Liongard', 'MOD Administrator']) {
    assert.ok(!json.includes(n), `${n} in client model`);
    assert.ok(!html.includes(n), `${n} in client HTML`);
    if (csv) assert.ok(!csv.includes(n), `${n} in client CSV`);
  }
  assert.equal(m.exclusions.names, null);
  assert.match(m.locked.checks.privMfa.evidence, /3 accounts excluded by Contoso IT\.$/);
  assert.ok(html.includes('3 accounts excluded by Contoso IT'), 'count printed in the client HTML');
});

test('L22: the technical edition names the excluded accounts with their reason, and the ones still counted', () => {
  const m = modelOf('technical', [...EXCLUDE, { name: 'Breakglass Admin', reason: 'break-glass' }]);
  const ev = m.locked.checks.privMfa.evidence;
  assert.match(ev, /^0 of 6 accounts with admin rights and MFA data have MFA everywhere; no MFA data for 11\. Missing: /);
  assert.ok(!/Missing:[^.]*lgadmin/.test(ev), 'an excluded account is not in the Missing list');
  assert.match(ev, /Excluded by Contoso IT: lgadmin \(MSP account\), MOD Administrator \(service account\), Sandbox Liongard \(service account\)\./);
  assert.ok(!m.locked.checks.privMfa.items.some(i => i.t === 'lgadmin'));
  assert.deepEqual(m.exclusions.names.map(x => x.name), ['lgadmin', 'MOD Administrator', 'Sandbox Liongard']);
  assert.deepEqual(m.exclusions.unmatchedNames.map(x => x.name), ['Breakglass Admin']);
  assert.match(m.locked.checks.mfa.evidence, /still counted: Breakglass Admin\./);
  const html = text(render(m));
  assert.ok(html.includes('lgadmin (MSP account)'), 'names printed in the technical HTML');
});

// ---------- Never a pass on their own ----------
test('L22: exclusions never turn a FAIL into a PASS; the line always prints', () => {
  // Northwind: admin MFA 5 of 7, the two named are the MSP's and a demo admin.
  const items = [{ name: 'Wingtiptoys MSP', reason: 'msp' }, { name: 'northwinddemodemoadmin', reason: 'service' }];
  for (const edition of ['client', 'technical']) {
    const m = build({ ...stateOf({ edition }), exclusions: items }, { msp: { name: MSP } });
    const c = m.locked.checks.privMfa;
    assert.deepEqual([c.pop.evaluated, c.pop.passing], [5, 5]);
    assert.equal(c.status, 'partial', `${edition}: IN PART, not PASS`);
    assert.equal(c.word, 'IN PART');
    assert.match(c.reason, /only after 2 accounts were excluded by Contoso IT/);
    assert.match(c.population, /2 accounts excluded by Contoso IT/);
    assert.match(c.evidence, /excluded by Contoso IT/);
    // CE is strict on MFA: the control still fails.
    assert.equal(m.locked.controls['c:CE:A7.R4'].status, 'fail');
    assert.ok(!Object.values(m.locked.controls).some(x => x.checks.includes('privMfa') && x.status === 'pass'));
  }
  // A check that already passed keeps its PASS, and still says accounts were excluded.
  const s = clone(snap('northwind'));
  Object.assign(s.checks.find(c => c.key === 'mfa'), { status: 'pass', pop: pop(50, 50, 49, 'people'), items: [item('svc-scanner', 'User')] });
  const m = build({ ...stateOf({}), exclusions: [{ name: 'svc-scanner', reason: 'service' }] }, { snapshot: s, msp: { name: MSP } });
  assert.equal(m.locked.checks.mfa.status, 'pass');
  assert.match(m.locked.checks.mfa.population, /49 of 49 people; 1 account excluded by Contoso IT/);
});

test('L22: lint warns when more than 20% of a check’s accounts are excluded, and only then', () => {
  const few = modelOf('client', [{ name: 'lgadmin', reason: 'msp' }]);   // 1 of 20 admins, 1 of 29 people
  assert.ok(!LINT.lint(few, []).warnings.some(w => w.code === 'exclusions'));
  const many = modelOf('client', SERVICE.map(n => ({ name: n, reason: 'service' })).concat([{ name: 'Jordan Blake', reason: 'msp' }]));   // 5 of 20 admins
  const w = LINT.lint(many, []).warnings.filter(x => x.code === 'exclusions');
  assert.equal(w.length, 1);
  assert.equal(w[0].term, '5 of 20 accounts');
  assert.match(w[0].message, /^MFA on every account with admin rights: 5 of 20 accounts are excluded/);
  assert.equal(LINT.lint(many, [{ id: w[0].id }]).warnings.find(x => x.code === 'exclusions').acknowledged, true);
});

// ---------- IPC, storage, issue ----------
test('L22: exclusions:get/save store the list sealed per client; drafts follow it; an issued version freezes it', async () => {
  const { ctx } = mainCtx();
  const v0 = XI.handlers.get(null, ctx);
  assert.deepEqual(v0.items, []);
  assert.ok(v0.candidates.some(c => c.name === 'Wingtiptoys MSP' && c.suggested && c.suggested.reason === 'msp'), 'suggested, not listed');
  assert.ok(v0.candidates.every(c => !c.listed));
  assert.throws(() => XI.handlers.save({ items: [{ name: 'Wingtiptoys MSP' }] }, ctx), /Choose why/);
  const v1 = XI.handlers.save({ items: [{ name: 'Wingtiptoys MSP', reason: 'msp' }] }, ctx);
  assert.equal(v1.items[0].by, 'Pat Preparer');
  const rel = XI.fileOf({ instance: 'synth', envId: 9001 });
  assert.ok(ctx.store.sealed(rel), 'sealed at rest');
  assert.ok(!fs.readFileSync(ctx.store.file(rel)).includes('Wingtiptoys'), 'no plaintext name on disk');

  const draft = R.handlers.create({ frameworks: ['ce', 'gdpr32'], language: 'en-GB' }, ctx);
  assert.deepEqual(draft.model.locked.checks.privMfa.pop.evaluated, 6);
  const pf = X.handlers.preflight({ reportId: draft.draft.id }, ctx);
  const issued = await X.handlers.issue({ reportId: draft.draft.id, confirmUnread: pf.unread.count }, ctx);
  assert.equal(issued.model.exclusions.count, 1);
  const frozen = JSON.stringify(issued.model);

  XI.handlers.save({ items: [{ name: 'Wingtiptoys MSP', reason: 'msp' }, { name: 'northwinddemodemoadmin', reason: 'service' }] }, ctx);
  const reopened = R.handlers.open({ reportId: draft.draft.id, version: 1 }, ctx);
  assert.equal(JSON.stringify(reopened.model), frozen, 'the issued version keeps its exclusions');
  assert.equal(reopened.model.locked.checks.privMfa.pop.evaluated, 6);
  const fresh = R.handlers.create({ frameworks: ['ce'], language: 'en-GB' }, ctx);
  assert.equal(fresh.model.locked.checks.privMfa.pop.evaluated, 5, 'a new draft follows the current list');
});

test('L22: the channels are in handle.js, preload.js and contracts.md', () => {
  const root = path.join(__dirname, '..');
  for (const ch of ['exclusions:get', 'exclusions:save']) {
    assert.ok(IPC.CHANNELS.includes(ch));
    assert.ok(fs.readFileSync(path.join(root, 'src/main/preload.js'), 'utf8').includes(`'${ch}'`));
    assert.ok(fs.readFileSync(path.join(root, 'docs/build/contracts.md'), 'utf8').includes(`\`${ch}\``));
  }
});

// ---------- Builder ----------
test('L22: the builder editor offers suggestions unticked, needs a reason, and reloads the counts after saving', async () => {
  const b = await bootBuilder();
  const calls = [];
  b.lgcr.exclusions = {
    get: async () => { calls.push(['get']); return clone(XI.handlers.get(null, b.main.ctx)); },
    save: async p => { calls.push(['save', clone(p)]); return clone(XI.handlers.save(clone(p), b.main.ctx)); },
  };
  await b.open({ select: 'control:c:CE:A7.R4' });
  const box = b.doc.querySelector('.app-bld-exc');
  assert.ok(box, 'editor shown on an MFA control');
  const row = [...box.querySelectorAll('tbody tr')].find(tr => tr.textContent.includes('Wingtiptoys MSP'));
  assert.ok(row.textContent.includes('Suggested'), 'marked as a suggestion');
  const tick = row.querySelector('input[type=checkbox]');
  assert.equal(tick.checked, false, 'a suggestion starts unticked');
  tick.checked = true;
  row.querySelector('select').value = '';
  const save = [...box.querySelectorAll('button')].find(x => x.textContent === 'Save excluded accounts');
  save.click();
  await b.settle(6);
  assert.ok(!calls.some(c => c[0] === 'save'), 'no save without a reason');
  assert.match(box.querySelector('.app-bld-ferr').textContent, /Choose why Wingtiptoys MSP is excluded/);
  row.querySelector('select').value = 'msp';
  save.click();
  await b.settle(12);
  assert.deepEqual(calls.find(c => c[0] === 'save')[1], { items: [{ name: 'Wingtiptoys MSP', reason: 'msp', note: '' }] });
  const opened = b.calls.filter(c => c.name === 'report:open').length;
  assert.ok(opened >= 2, 'the report was re-opened after saving');
  assert.ok(b.said.some(t => /1 account excluded from the MFA counts/.test(t)));
  b.close();
});
