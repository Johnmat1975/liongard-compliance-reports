// Must-fix one-report-per-framework (2 Dec 2026 review: docs/reviews/2026-12-02-report-review/{ui-designer,
// cybersecurity-specialist}.md; notes docs/build/mf-one-report-per-framework.md). John: "an option to separate the report
// into their own report regardless of the number of frameworks selected". One draft, a "Report layout" choice, and in
// the per-framework layout one complete report per framework from the same snapshot. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { JSDOM } = require('jsdom');
const EDITS = require('../src/main/report/edits');
const LAYOUT = require('../src/main/report/layout');
const CSV = require('../src/main/report/csv');
const ISSUE = require('../src/main/report/issue');
const { renderHtml, footerTemplate } = require('../src/main/report/render-html');
const { loaded, stateOf, snap, NOW, REPORT_ID } = require('./helpers/report-fixture');
const { tempDir, fakeSafeStorage } = require('./helpers/fake-electron');
const { createStore } = require('../src/main/store');
const { createJobs } = require('../src/main/ipc/conn');
const D = require('../src/main/ipc/data');
const R = require('../src/main/ipc/report');
const X = require('../src/main/ipc/export');
const PROFILE = require('../src/main/ipc/profile');
const SNAP = require('../src/main/report/snapshot');
const { snapshotOf } = require('./helpers/scenarios');
const { boot, buttonNamed } = require('./helpers/renderer');
const { bootBuilder } = require('./helpers/builder');

const FW3 = ['ce', 'pci', 'gdpr32'];
const sq = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const dom = s => new JSDOM(s).window.document;
const sha = b => createHash('sha256').update(b).digest('hex');
const setOf = (opts = {}, ops = [], { scenario = 'northwind', ...o } = {}) => LAYOUT.buildSet(snap(scenario), loaded, null, stateOf({ frameworks: FW3, primary: 'ce', ...opts }, ops), NOW, { msp: { name: 'Contoso IT' }, ...o });
const AXE = fs.readFileSync(path.join(__dirname, '../node_modules/axe-core/axe.min.js'), 'utf8');
async function axe(b, label) {
  if (!b.w.axe) b.w.eval(AXE);
  const r = await b.w.axe.run(b.doc, { rules: { 'color-contrast': { enabled: false } } });
  assert.deepEqual(JSON.parse(JSON.stringify(r.violations.map(v => `${v.id}: ${v.nodes.slice(0, 2).map(n => n.target.join(' ')).join(' | ')}`))), [], `${label}: axe-core`);
}

// ---------- The draft field ----------
test('draft: layout is stored and validated; the default is a report per framework; old drafts read as combined', () => {
  const st = stateOf({ frameworks: FW3 });
  assert.equal(st.draft.layout, 'perFramework');
  assert.equal(stateOf({ frameworks: FW3, layout: 'combined' }).draft.layout, 'combined');
  assert.throws(() => stateOf({ frameworks: FW3, layout: 'split' }), /Report layout must be one of: perFramework, combined/);
  assert.throws(() => EDITS.apply(st, { op: 'meta', layout: 'both' }, { clock: NOW, loaded }), /Report layout/);
  assert.equal(EDITS.apply(st, { op: 'meta', layout: 'combined' }, { clock: NOW, loaded }).draft.layout, 'combined');
  assert.deepEqual(EDITS.checkDraft({ ...st.draft, layout: 'nope' }), ['layout']);
  const legacy = { ...st.draft };
  delete legacy.layout;
  assert.deepEqual(EDITS.checkDraft(legacy), []);
  assert.equal(LAYOUT.effective(legacy), 'combined', 'a draft stored before the field keeps one report');
  assert.equal(LAYOUT.effective({ ...st.draft, frameworks: ['ce'] }), 'combined', 'one framework is one report either way');
  // Carried into the model.
  assert.equal(setOf().combined.meta.layout, 'perFramework');
  assert.equal(setOf({ layout: 'combined' }).combined.meta.layout, 'combined');
});

test('draft: a per-framework narrative override is validated, kept per framework and dropped with its framework', () => {
  const env = { clock: NOW, loaded, author: 'Pat', newId: (() => { let n = 0; return () => `n-${++n}`; })() };
  let st = stateOf({ frameworks: FW3 });
  st = EDITS.apply(st, { op: 'narrative', packId: 'pci', text: 'PCI only text.' }, env);
  assert.equal(st.draft.narratives.pci.text, 'PCI only text.');
  assert.equal(st.draft.narrative, null, 'the shared narrative is untouched');
  assert.throws(() => EDITS.apply(st, { op: 'narrative', packId: 'iso', text: 'x' }, env), /not in this report/);
  st = EDITS.apply(st, { op: 'frameworks', frameworks: ['ce', 'gdpr32'], primary: 'ce' }, env);
  assert.deepEqual(Object.keys(st.draft.narratives), []);
});

// ---------- The model per framework ----------
test('model: one complete model per framework from the same snapshot, register and draft', () => {
  const set = setOf();
  assert.equal(set.layout, 'perFramework');
  assert.deepEqual(set.reports.map(r => r.packId), FW3, 'primary first, then the draft order');
  for (const r of set.reports) {
    const m = r.model;
    assert.deepEqual(m.meta.frameworks, [r.packId]);
    assert.deepEqual(m.locked.frameworks.map(f => f.id), [r.packId]);
    assert.equal(m.meta.reportId, `${REPORT_ID}-${r.suffix}`);
    assert.equal(m.meta.parentReportId, REPORT_ID);
    assert.equal(m.meta.layout, 'perFramework');
    assert.equal(m.locked.basis.snapshotId, set.combined.locked.basis.snapshotId, 'same snapshot ID in every report');
    assert.equal(m.provenance.line, set.combined.provenance.line, 'same evidence window');
    assert.deepEqual(m.meta.siblings.map(x => x.packId), FW3.filter(id => id !== r.packId));
    assert.ok(Object.values(m.locked.controls).every(c => c.packId === r.packId), 'only its own controls');
    // Same statuses as the combined report for its controls (same roll-up).
    for (const [k, c] of Object.entries(m.locked.controls)) assert.equal(c.word, set.combined.locked.controls[k].word, k);
    // Every section a report needs.
    for (const id of ['cover', 'basis', 'summary', 'results', 'findings', 'needs', 'controls', 'signoff', 'appendix-sources', 'appendix-method']) assert.ok(m.sections.find(s => s.id === id && s.on), `${r.packId}: ${id}`);
  }
  assert.equal(set.reports[0].suffix, 'ce');
  assert.equal(setOf({ layout: 'combined' }).reports.length, 1);
});

test('model: a common-control fix keeps one remediation ID in every report; findings are only that framework\'s', () => {
  const set = setOf();
  const comb = new Map(set.combined.sections.find(s => s.id === 'findings').checks.map(c => [c.key, c.rid]));
  assert.ok(comb.size > 2);
  const seen = new Map();
  for (const r of set.reports) {
    for (const f of r.model.sections.find(s => s.id === 'findings').checks) {
      assert.equal(f.rid, comb.get(f.key), `${r.packId} ${f.key}`);
      assert.ok((f.frameworks || []).every(id => id === r.packId), 'no "also in" other frameworks');
      seen.set(f.key, [...(seen.get(f.key) || []), r.packId]);
    }
  }
  assert.ok([...seen.values()].some(v => v.length > 1), 'at least one fix is shared by two reports');
});

test('model: MSP findings and recommendations go only to the reports they apply to; governance answers are shared', () => {
  const ceCtl = 'c:CE:A7.R4';
  const pciCtl = Object.keys(setOf().combined.locked.controls).find(k => k.startsWith('c:PCI:'));
  const ops = [
    { op: 'finding', finding: { title: 'CE only', severity: 'high', description: 'd', recommendation: 'r', owner: 'o', due: '2026-12-31', controls: [ceCtl], status: 'open' } },
    { op: 'finding', finding: { title: 'PCI only', severity: 'low', description: 'd', recommendation: 'r', owner: 'o', due: '2026-12-31', controls: [pciCtl], status: 'open' } },
    { op: 'finding', finding: { title: 'Everyone', severity: 'low', description: 'd', recommendation: 'r', owner: 'o', due: '2026-12-31', controls: [], status: 'open' } },
    { op: 'governance', lcc: 'LCC-GV-01', answer: 'yes', who: 'Dana Director', role: 'CEO', document: 'Policy v2', date: '2026-11-01' },
  ];
  const set = setOf({}, ops);
  const titles = id => set.reports.find(r => r.packId === id).model.findings.map(f => f.title).sort();
  assert.deepEqual(titles('ce'), ['CE only', 'Everyone']);
  assert.deepEqual(titles('pci'), ['Everyone', 'PCI only']);
  assert.deepEqual(titles('gdpr32'), ['Everyone']);
  for (const r of set.reports) assert.deepEqual(r.model.register.governance, set.combined.register.governance, 'the same answers');
});

test('model: the shared narrative prints everywhere unless a framework has its own', () => {
  const env = { clock: NOW, loaded, author: 'Pat', newId: (() => { let n = 0; return () => `n-${++n}`; })() };
  let st = stateOf({ frameworks: FW3, primary: 'ce' });
  st = EDITS.apply(st, { op: 'narrative', text: 'Shared words.' }, env);
  st = EDITS.apply(st, { op: 'narrative', packId: 'pci', text: 'Words for the QSA.' }, env);
  const set = LAYOUT.buildSet(snap(), loaded, null, st, NOW, { msp: { name: 'Contoso IT' } });
  const nar = id => set.reports.find(r => r.packId === id).model.blocks.narrative.text;
  assert.equal(nar('ce'), 'Shared words.');
  assert.equal(nar('pci'), 'Words for the QSA.');
  assert.equal(nar('gdpr32'), 'Shared words.');
  assert.equal(set.combined.blocks.narrative.text, 'Shared words.');
  // The linter reads every report: a number in the shared narrative that is only CE's is flagged once, by id.
  const lint = LAYOUT.lintSet(set, []);
  assert.equal(new Set(lint.warnings.map(w => w.id)).size, lint.warnings.length);
});

// ---------- Rendering per framework ----------
test('render: each report names only its framework (title, running header, cover, coverage, disclaimers) and its siblings', () => {
  const set = setOf();
  const names = Object.fromEntries(set.reports.map(r => [r.packId, r.name]));
  for (const r of set.reports) {
    const h = renderHtml(r.model, { fonts: false });
    const d = dom(h);
    const others = FW3.filter(id => id !== r.packId);
    assert.match(d.title, new RegExp(names[r.packId].replace(/[()]/g, '.')));
    for (const o of others) assert.ok(!d.title.includes(names[o]), `${r.packId}: title`);
    for (const rh of d.querySelectorAll('.rpt-runhead')) for (const o of others) assert.ok(!rh.textContent.includes(names[o]), `${r.packId}: running header`);
    assert.equal(sq(d.querySelector('.rpt-cover-fws').textContent), names[r.packId]);
    assert.deepEqual([...d.querySelectorAll('.rpt-coverage li .rpt-fw')].map(e => e.textContent), [names[r.packId]]);
    // The report ID (with its suffix) on the cover and in About this report; the footer keeps the suffix.
    assert.ok(sq(d.querySelector('#sec-cover').textContent).includes(`${REPORT_ID}-${r.suffix}`));
    assert.ok(sq(d.querySelector('#sec-basis').textContent).includes(`${REPORT_ID}-${r.suffix}`));
    assert.match(footerTemplate(r.model), new RegExp(`Report ${REPORT_ID.slice(0, 8)}-${r.suffix} v1`));
    // "Sibling reports from the same evidence" names the others (cover and About this report), with the snapshot ID.
    const sib = [...d.querySelectorAll('.rpt-siblings')];
    assert.equal(sib.length, 2);
    for (const o of others) assert.ok(sib[0].textContent.includes(names[o]), `${r.packId}: sibling ${o}`);
    assert.ok(sib[1].textContent.includes(set.combined.locked.basis.snapshotId));
    // Outside the sibling lines, no other framework is named in the content (no "Also in" cross-reference), apart from
    // the method's generic example sentence.
    const body = h.replace(/<dd class="rpt-siblings[\s\S]*?<\/dd>/g, '').replace(/for example MFA in Cyber Essentials and PCI DSS/g, '');
    for (const o of others) assert.ok(!body.includes(names[o]), `${r.packId}: names ${names[o]}`);
    assert.doesNotMatch(body, /Also in\b/);
    // Disclaimers and marking legend: only this framework's pack text.
    for (const o of others) {
      const rep = loaded.packs[o].report || {};
      for (const disc of rep.disclaimers || []) assert.ok(!body.includes(disc.slice(0, 60)), `${r.packId}: ${o} disclaimer`);
    }
    // Remediation IDs on findings.
    for (const f of r.model.sections.find(s => s.id === 'findings').checks) assert.ok(d.querySelector('#sec-findings').textContent.includes(f.rid));
  }
});

test('render: the combined layout is unchanged (no siblings, no suffix, numbered findings)', () => {
  const set = setOf({ layout: 'combined' });
  const h = renderHtml(set.combined, { fonts: false });
  assert.doesNotMatch(h, /rpt-siblings|rpt-rid/);
  assert.match(footerTemplate(set.combined), new RegExp(`Report ${REPORT_ID.slice(0, 8)} v1`));
});

test('CSV: one file from the combined model, a Frameworks column, a Remediation ID column and per-framework gap report IDs', () => {
  const set = setOf();
  const rem = CSV.remediationCsv(set.combined).replace(/^﻿/, '').split('\r\n').filter(Boolean);
  assert.ok(rem[0].endsWith(',Remediation ID'));
  assert.ok(rem[0].includes('Frameworks'));
  assert.ok(rem.slice(1).some(l => /,R-01$/.test(l)));
  const gap = CSV.gapCsv(set.combined).replace(/^﻿/, '').split('\r\n').filter(Boolean).slice(1);
  for (const id of FW3) assert.ok(gap.some(l => l.startsWith(`${REPORT_ID}-${LAYOUT.suffixOf(loaded.packs[id])},`)), id);
  // Combined layout: columns as before.
  assert.doesNotMatch(CSV.remediationCsv(setOf({ layout: 'combined' }).combined), /Remediation ID/);
});

// ---------- Export and issue (main, fake printer and dialog) ----------
function ctxOf({ dialog = null } = {}) {
  const out = tempDir();
  const prints = [], dialogs = [];
  const ctx = {
    store: createStore(tempDir()), safeStorage: fakeSafeStorage(),
    settings: () => ({ instance: 'synth', env: { ID: 9001, Name: 'Northwind Demo' } }), saveSettings: () => ({}),
    now: () => new Date(NOW), jobs: createJobs({ tickMs: 5 }), packs: () => loaded,
    brand: () => ({ name: 'Contoso IT', preparedBy: { name: 'Pat Preparer', role: 'vCIO' } }),
    on: () => {}, emit: async () => {}, qa: () => undefined,
    printer: { print: async ({ html, footer, pageSize }) => { prints.push({ html, footer, pageSize }); return Buffer.from(`%PDF-1.7\n${pageSize}\n${sha(html)}\n${footer}`); } },
    saveDialog: async opts => { dialogs.push(opts); return dialog ? dialog(opts) : { canceled: false, filePath: path.join(out, opts.defaultPath) }; },
  };
  D.setup(ctx);
  SNAP.save(ctx.store, snapshotOf('northwind', { now: NOW, loaded }));
  return { ctx, out, prints, dialogs };
}
const pin = { instance: 'synth', envId: 9001 };
const create = (ctx, extra = {}) => R.handlers.create({ frameworks: FW3, primary: 'ce', language: 'en-GB', ...extra }, ctx);

test('report:create / open: the layout and the list of reports (no models) in the view', () => {
  const { ctx } = ctxOf();
  const v = create(ctx);
  assert.equal(v.draft.layout, 'perFramework');
  assert.equal(v.layout, 'perFramework');
  assert.deepEqual(v.reports.map(r => [r.packId, r.reportId]), FW3.map(id => [id, `${v.draft.id}-${LAYOUT.suffixOf(loaded.packs[id])}`]));
  assert.ok(v.reports.every(r => !r.model));
  assert.equal(create(ctx, { layout: 'combined' }).layout, 'combined');
  assert.throws(() => create(ctx, { layout: 'x' }), /Report layout/);
  // The wizard's choice is kept with the client (profile choices).
  PROFILE.handlers.save({ choices: { frameworks: FW3, primary: 'ce', layout: 'combined' } }, ctx);
  assert.equal(PROFILE.handlers.get({}, ctx).choices.layout, 'combined');
  assert.throws(() => PROFILE.handlers.save({ choices: { frameworks: FW3, layout: 'weird' } }, ctx), /layout/);
});

test('export: DRAFT PDF and HTML are one file per framework in one folder, named <Client>-<FW>-<date>-v<n>-DRAFT; CSV stays one file', async () => {
  const { ctx, out, prints, dialogs } = ctxOf();
  const id = create(ctx).draft.id;
  const pdf = await X.handlers.pdf({ reportId: id }, ctx, null);
  assert.equal(pdf.folder, true);
  assert.equal(pdf.name, 'Northwind-Demo-2026-11-30-v1-DRAFT');
  assert.deepEqual(pdf.files.map(f => f.name), ['Northwind-Demo-CE-2026-11-30-v1-DRAFT.pdf', 'Northwind-Demo-PCI-2026-11-30-v1-DRAFT.pdf', 'Northwind-Demo-GDPR32-2026-11-30-v1-DRAFT.pdf']);
  assert.equal(dialogs.length, 1, 'one dialog for the folder');
  for (const f of pdf.files) {
    const b = fs.readFileSync(path.join(out, pdf.name, f.name));
    assert.equal(sha(b), f.sha256);
  }
  assert.equal(prints.length, 3);
  assert.ok(prints.every((p, i) => p.footer.includes(`-${['ce', 'pci', 'gdpr32'][i]} v1`)), 'each footer carries its report ID suffix');
  const html = await X.handlers.html({ reportId: id }, ctx, null);
  assert.deepEqual(html.files.map(f => f.name), pdf.files.map(f => f.name.replace(/\.pdf$/, '.html')));
  // One framework only.
  const one = await X.handlers.pdf({ reportId: id, framework: 'pci' }, ctx, null);
  assert.deepEqual(one.files.map(f => f.name), ['Northwind-Demo-PCI-2026-11-30-v1-DRAFT.pdf']);
  await assert.rejects(X.handlers.pdf({ reportId: id, framework: 'iso' }, ctx, null), /not in this report/);
  // Technical edition names.
  const tech = await X.handlers.pdf({ reportId: id, edition: 'technical', confirmNames: true }, ctx, null);
  assert.equal(tech.name, 'Northwind-Demo-2026-11-30-v1-technical-DRAFT');
  assert.ok(tech.files.every(f => /-technical-DRAFT\.pdf$/.test(f.name)));
  // CSV: one file.
  const csv = await X.handlers.csv({ reportId: id, list: 'remediation' }, ctx, null);
  assert.equal(csv.name, 'Northwind-Demo-CE-PCI-GDPR32-2026-11-30-v1-DRAFT-remediation.csv');
  await assert.rejects(X.handlers.csv({ reportId: id, framework: 'ce' }, ctx, null), /every framework/);
  // Every file is in the exports log with its own hash.
  const log = ISSUE.readLog(ctx.store, X.logFile(pin)).entries;
  assert.ok(pdf.files.every(f => log.some(e => e.file === f.name && e.sha256 === f.sha256 && e.frameworkReportId === f.reportId)));
  // Cancelled: nothing saved, null.
  const c2 = ctxOf({ dialog: () => ({ canceled: true }) });
  const id2 = create(c2.ctx).draft.id;
  assert.equal(await X.handlers.pdf({ reportId: id2 }, c2.ctx, null), null);
  // Combined layout: one file, as before.
  const id3 = create(ctx, { layout: 'combined' }).draft.id;
  const single = await X.handlers.pdf({ reportId: id3 }, ctx, null);
  assert.equal(single.folder, undefined);
  assert.equal(single.name, 'Northwind-Demo-CE-PCI-GDPR32-2026-11-30-v1-DRAFT.pdf');
});

test('issue: every framework report issued together under one version; the manifest hashes every file; issued exports are the frozen bytes', async () => {
  const { ctx, out, prints } = ctxOf();
  const id = create(ctx).draft.id;
  const pf = X.handlers.preflight({ reportId: id }, ctx);
  assert.equal(pf.layout, 'perFramework');
  assert.equal(pf.reports.length, 3);
  const r = await X.handlers.issue({ reportId: id, confirmUnread: pf.unread.count }, ctx);
  assert.equal(r.issued.layout, 'perFramework');
  assert.deepEqual(r.issued.reports.map(x => x.packId), FW3);
  const dir = R.versionDir(pin, id, 1);
  const rec = ctx.store.peek(path.posix.join(dir, 'version.json'));
  assert.equal(rec.layout, 'perFramework');
  for (const s of ['ce', 'pci', 'gdpr32']) for (const f of [`model-${s}.json`, `report-${s}.html`, `report-${s}.pdf`]) {
    assert.ok(rec.hashes[f], `${f} hashed`);
    assert.equal(sha(ctx.store.readBytes(path.posix.join(dir, f))), rec.hashes[f]);
  }
  for (const f of ['model.json', 'draft.json', 'brand.json']) assert.ok(rec.hashes[f]);
  assert.equal(rec.hashes['report.pdf'], undefined, 'no combined PDF in this layout');
  assert.equal(ISSUE.verifyVersion(ctx.store, dir).ok, true);
  const sm = ctx.store.peek(path.posix.join(dir, 'model-pci.json'));
  assert.equal(sm.meta.reportId, `${id}-pci`);
  assert.equal(sm.meta.draft, false);
  assert.equal(prints.length, 3);
  // The view of the issued report keeps the list.
  const v = R.handlers.open({ reportId: id }, ctx);
  assert.equal(v.layout, 'perFramework');
  assert.deepEqual(v.reports.map(x => x.packId), FW3);
  // Preview of the issued version: the stored HTML of the framework asked for.
  const pv = X.handlers.preview({ reportId: id, framework: 'gdpr32' }, ctx);
  assert.equal(pv.html, ctx.store.readBytes(path.posix.join(dir, 'report-gdpr32.html')).toString('utf8'));
  assert.equal(pv.framework, 'gdpr32');
  // Issued exports: the stored bytes, no new print; the file names have no DRAFT.
  const before = prints.length;
  const x = await X.handlers.pdf({ reportId: id }, ctx, null);
  assert.equal(prints.length, before);
  assert.equal(x.name, 'Northwind-Demo-2026-11-30-v1');
  assert.deepEqual(x.files.map(f => f.sha256), ['ce', 'pci', 'gdpr32'].map(s => rec.hashes[`report-${s}.pdf`]));
  assert.ok(x.files.every(f => !/DRAFT/.test(f.name)));
  // The other page size is printed from each frozen model.
  const letter = await X.handlers.pdf({ reportId: id, pageSize: rec.pageSize === 'A4' ? 'Letter' : 'A4' }, ctx, null);
  assert.equal(prints.length, before + 3);
  assert.ok(letter.files.every(f => /v1 \(/.test(f.derivedFrom || '')));
  // A tampered sibling file refuses the export.
  ctx.store.writeFileSafe(path.posix.join(dir, 'report-pci.pdf'), Buffer.from('%PDF-tampered'));
  await assert.rejects(X.handlers.pdf({ reportId: id }, ctx, null), /report-pci\.pdf/);
  assert.ok(fs.existsSync(out));
});

test('preview: the draft preview renders the framework asked for, with the list for the switcher', () => {
  const { ctx } = ctxOf();
  const id = create(ctx).draft.id;
  const a = X.handlers.preview({ reportId: id }, ctx);
  assert.equal(a.layout, 'perFramework');
  assert.equal(a.framework, 'ce');
  assert.equal(a.reports.length, 3);
  const b = X.handlers.preview({ reportId: id, framework: 'pci' }, ctx);
  assert.equal(b.framework, 'pci');
  assert.match(dom(b.html).querySelector('.rpt-cover-fws').textContent, /PCI DSS/);
  // A framework not in the set falls back to the first (it may just have been removed).
  assert.equal(X.handlers.preview({ reportId: id, framework: 'iso' }, ctx).framework, 'ce');
});

// ---------- Renderer controls ----------
test('Frameworks step: the "Report layout" choice shows with 2 or more frameworks, defaults to separate reports and goes to the wizard', async () => {
  const b = await boot({ settings: { env: { ID: 9001, Name: 'Northwind Demo' } }, profile: { envId: 9001, profile: { schema: 1, countries: ['GB'] }, updatedAt: '2026-11-01T00:00:00Z', readOnly: false, mismatch: false } });
  await b.App.go('frameworks'); await b.settle(12);
  const box = b.doc.getElementById('fwLayout');
  assert.ok(box, 'the layout fieldset renders');
  assert.equal(box.tagName, 'FIELDSET');
  assert.equal(box.querySelector('legend').textContent, 'Report layout');
  const boxes = [...b.doc.querySelectorAll('#fwForm input[type="checkbox"]')];
  const ticked = boxes.filter(x => x.checked);
  // Make exactly two ticked.
  for (const x of boxes) if (x.checked) { x.checked = false; x.dispatchEvent(new b.w.Event('change', { bubbles: true })); }
  await b.settle(2);
  assert.equal(box.hidden, true, 'hidden with no framework');
  boxes[0].checked = true; boxes[0].dispatchEvent(new b.w.Event('change', { bubbles: true }));
  await b.settle(2);
  assert.equal(box.hidden, true, 'hidden with one framework');
  boxes[1].checked = true; boxes[1].dispatchEvent(new b.w.Event('change', { bubbles: true }));
  await b.settle(2);
  assert.equal(box.hidden, false, 'shown with two');
  const sep = b.doc.getElementById('fwLayout-perFramework');
  assert.equal(sep.checked, true, 'separate reports by default');
  assert.match(b.doc.querySelector('label[for="fwLayout-perFramework"]').textContent, /A separate report for each framework \(2 reports\)/);
  assert.ok(b.doc.querySelector('label[for="fwLayout-combined"]').textContent.startsWith('One combined report'));
  // Lead framework radios hidden while separate reports are chosen.
  assert.ok([...b.doc.querySelectorAll('.app-fw-prim')].every(el => el.hidden));
  const comb = b.doc.getElementById('fwLayout-combined');
  comb.checked = true; comb.dispatchEvent(new b.w.Event('change', { bubbles: true }));
  await b.settle(2);
  assert.ok([...b.doc.querySelectorAll('.app-fw-prim')].some(el => !el.hidden), 'the lead framework is back for a combined report');
  await axe(b, 'frameworks with the layout choice');
  b.doc.getElementById('fwNext').click(); await b.settle(10);
  assert.equal(b.App.wizardFor(9001).layout, 'combined');
  const save = b.calls.filter(c => c.name === 'profile:save').pop();
  assert.equal(save.payload.choices.layout, 'combined');
  assert.ok(ticked.length >= 0);
  b.close();
});

test('Builder: Cover "Report layout" field, the preview framework switcher and the per-framework narrative tabs', async () => {
  const b = await bootBuilder({ frameworks: FW3, create: { layout: 'perFramework' } });
  await b.open();
  const doc = b.doc;
  // Preview switcher: one pressed button per framework.
  const sw = doc.getElementById('pvFw');
  assert.equal(sw.hidden, false);
  const btns = [...sw.querySelectorAll('button')];
  assert.deepEqual(btns.map(x => x.textContent), ['CE', 'PCI', 'GDPR32']);
  assert.deepEqual(btns.map(x => x.getAttribute('aria-pressed')), ['true', 'false', 'false']);
  btns[1].click(); await b.settle(10);
  assert.deepEqual(b.calls.filter(c => c.name === 'report:preview').pop().payload, { reportId: b.reportId, framework: 'pci' });
  assert.deepEqual([...sw.querySelectorAll('button')].map(x => x.getAttribute('aria-pressed')), ['false', 'true', 'false']);
  assert.match(doc.getElementById('pvStatus').textContent, /PCI DSS v4\.0\.1 report \(3 reports\)/);
  // The toolbar export says how many PDFs.
  assert.ok(buttonNamed(doc, /^Export DRAFT PDFs \(3\)$/));
  // Cover field.
  [...doc.querySelectorAll('[data-fk]')].find(el => el.dataset.fk === 'sec:cover').click(); await b.settle(4);
  const sel = doc.getElementById('cvLayout');
  assert.ok(sel);
  assert.equal(sel.value, 'perFramework');
  assert.deepEqual([...sel.options].map(o => o.textContent), ['A separate report for each framework (3 reports)', 'One combined report (management summary)']);
  await axe(b, 'builder cover with the layout field');
  sel.value = 'combined'; sel.dispatchEvent(new b.w.Event('change')); await b.settle(16);
  assert.deepEqual(b.calls.filter(c => c.name === 'report:save').pop().payload.ops, [{ op: 'meta', layout: 'combined' }]);
  assert.equal(doc.getElementById('pvFw').hidden, true, 'no switcher for a combined report');
  b.close();

  // Narrative tabs (separate reports only).
  const c = await bootBuilder({ frameworks: FW3, create: { layout: 'perFramework' } });
  await c.open();
  [...c.doc.querySelectorAll('[data-fk]')].find(el => el.dataset.fk === 'sec:summary').click(); await c.settle(4);
  const tabs = [...c.doc.querySelectorAll('[data-fk^="nar:"]')];
  assert.deepEqual(tabs.map(x => x.textContent), ['CE', 'PCI', 'GDPR32']);
  tabs[1].click(); await c.settle(4);
  const ta = c.doc.getElementById('sumNarrative-pci');
  assert.ok(ta);
  ta.focus(); ta.value = 'For the QSA.'; ta.dispatchEvent(new c.w.Event('blur')); await c.settle(16);
  assert.deepEqual(c.calls.filter(x => x.name === 'report:save').pop().payload.ops, [{ op: 'narrative', packId: 'pci', text: 'For the QSA.' }]);
  await axe(c, 'builder summary with narrative tabs');
  c.close();
});

test('Issue and export: the layout line with Change, the reports listed, and the export buttons say how many files', async () => {
  const b = await bootBuilder({ frameworks: FW3, create: { layout: 'perFramework' } });
  await b.open();
  const doc = b.doc;
  buttonNamed(doc, /^Issue and export…$/).click(); await b.settle(14);
  const line = doc.getElementById('xpLayout');
  assert.match(sq(line.textContent), /^Layout: 3 separate reports, one per framework \(CE, PCI, GDPR32\) · Change$/);
  assert.ok(buttonNamed(doc, /^Export DRAFT PDFs \(3\)$/));
  assert.ok(buttonNamed(doc, /^Export DRAFT HTML \(3 files\)$/));
  await axe(b, 'issue with the layout line');
  buttonNamed(doc, /^Export DRAFT PDFs \(3\)$/).click(); await b.settle(14);
  assert.match(doc.getElementById('xpNote').textContent, /Saved 3 reports in the folder Northwind-Demo-2026-11-30-v1-DRAFT/);
  doc.getElementById('xpLayout-change').click(); await b.settle(14);
  assert.equal(b.App.currentScreen(), 'builder');
  b.close();
});

test('live harness: each per-framework file is scanned with its own framework\'s part of the model; CSV with the whole', () => {
  const SCAN = require('./helpers/live-scan');
  const set = setOf();
  const m = JSON.parse(JSON.stringify(set.combined));
  const pci = SCAN.modelFor('Northwind-Demo-PCI-2026-11-30-v1-DRAFT.pdf', m);
  assert.deepEqual(pci.locked.frameworks.map(f => f.id), ['pci']);
  assert.ok(Object.values(pci.locked.controls).every(c => c.packId === 'pci'));
  assert.equal(pci.meta.reportId, `${REPORT_ID}-pci`);
  assert.deepEqual(SCAN.modelFor('Northwind-Demo-GDPR32-2026-11-30-v1-technical-DRAFT.html', m).meta.frameworks, ['gdpr32']);
  assert.equal(SCAN.modelFor('Northwind-Demo-CE-2026-11-30-v1-DRAFT-remediation.csv', m), m);
  const comb = setOf({ layout: 'combined' }).combined;
  assert.equal(SCAN.modelFor('Northwind-Demo-CE-2026-11-30-v1-DRAFT.pdf', comb), comb);
  // The real renderer's per-framework HTML passes the file scan with its narrowed model.
  for (const r of set.reports) {
    const name = `Northwind-Demo-${r.code}-2026-11-30-v1-DRAFT.html`;
    const out = SCAN.scanBundle({ model: m, result: null, files: { [name]: renderHtml(r.model, { fonts: false }) } }).filter(p => p.startsWith(name));
    assert.deepEqual(out, [], name);
  }
});
