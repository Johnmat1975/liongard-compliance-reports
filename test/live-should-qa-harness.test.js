// Live should-fix, qa-harness package (docs/reviews/2026-12-01-live/product-manager.md L23; qa-engineer.md fixtures 1-10).
// The live QA scan's rules (test/helpers/live-scan.js, run by .qa/live/scan.py after every live run) are exercised here
// on synthetic renders of the live shapes (test/helpers/live-shapes.js) and on hand-built copies of what the 1 Dec
// live run printed. Synthetic data only; nothing here calls Liongard or reads the live evidence.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { build, stateOf } = require('./helpers/report-fixture');
const { LIVE, liveSnapshot } = require('./helpers/live-shapes');
const { SCENARIOS, snapshotOf } = require('./helpers/scenarios');
const { renderHtml } = require('../src/main/report/render-html');
const CSV = require('../src/main/report/csv');
const S = require('./helpers/live-scan');
const { boot } = require('./helpers/renderer');

const ROOT = path.join(__dirname, '..');
const NOW = '2026-11-30T10:00:00.000Z';
const FW = ['ce', 'gdpr32', 'cis-ig1', 'pci'];
const clone = v => JSON.parse(JSON.stringify(v));
const render = m => renderHtml(m, { fonts: false, brand: { name: 'Contoso IT' } });
const modelOf = (snapshot, edition = 'client') => build(stateOf({ edition, frameworks: FW }), { snapshot });
const bundleOf = (m, edition = 'client') => {
  const tag = edition === 'technical' ? '-technical' : '';
  return { model: m, files: { [`Northwind-Demo-CE-v1${tag}-DRAFT.html`]: render(m), [`Northwind-Demo-CE-v1${tag}-DRAFT-remediation.csv`]: CSV.remediationCsv(m) } };
};
const has = (problems, re) => problems.some(p => re.test(p));

// A PDF as test/helpers/pdf-pages.py returns it, built from page bodies: footer "<provenance> · DRAFT / Page i of n".
function pdfOf(m, bodies, { tech = false, size = [595.92, 842.88], title } = {}) {
  const n = bodies.length;
  const foot = i => `${m.provenance.line} · Report v1 · DRAFT${tech ? ` ${S.TECH_MARK}` : ''} Page ${i + 1} of ${n}`;
  return { width: size[0], height: size[1], title: title != null ? title : `Northwind Demo: pre-assessment (DRAFT)${tech ? ` ${S.TECH_MARK}` : ''}`,
    pages: bodies.map((b, i) => ({ body: b, foot: foot(i), text: `${b}\nDRAFT\n${foot(i)}` })) };
}
const LONG = 'Liongard checked this area across every connected system and the counts below are what it found. '.repeat(3);
function cleanPdf(m, opts = {}) {
  const ids = Object.values(m.locked.controls).map(c => c.id).join(' ');
  // G5 (fw-qa): each framework's notOfficial line on the cover and in its pack box.
  const no = m.locked.frameworks.map(f => (f.report && f.report.notOfficial) || '').join(' ');
  return pdfOf(m, [`Cover ${no} ${LONG}`, `About this report ${no} ${LONG}${opts.tech ? ' This file names 3 people and 2 devices at Northwind Demo.' : ''}`, `Controls ${ids} ${LONG}`], opts);
}

// ---------- fixture 10: the scan passes clean output and fails each live defect ----------
// Formerly known issues, fixed by the lead (1 Dec 2026): stale checks print their data age, not an old N of M; the
// "Not read:" part is "Inspector status". No exclusions remain: every shape must scan clean.
const NOFM = /NO EVIDENCE with an N of M population/;
const KNOWN = [];
const WAS_KNOWN = [['stale-91d', NOFM], ['never-inspected', NOFM], ['live:mixed-age', NOFM], ['all-errored', /names an Ops Portal page/]];
const SHAPES = () => ({ ...Object.fromEntries(SCENARIOS.map(n => [n, snapshotOf(n, { now: NOW })])), ...Object.fromEntries(LIVE.map(n => [`live:${n}`, liveSnapshot(n)])) });
const isKnown = (name, p) => KNOWN.some(([n, re]) => n === name && re.test(p));

test('L23: every synthetic scenario and live shape renders clean under the live scan (bad tokens, upkeep, leaks, Connect, N of M)', () => {
  for (const [name, snap] of Object.entries(SHAPES())) for (const edition of ['client', 'technical']) {
    const problems = S.scanBundle(bundleOf(modelOf(snap, edition), edition)).filter(p => !isKnown(name, p));
    assert.deepEqual(problems, [], `${name} ${edition}`);
  }
});

test('L23 formerly known: stale-91d, never-inspected, mixed-age and all-errored scan clean', () => {
  const shapes = SHAPES();
  for (const [name] of WAS_KNOWN) assert.deepEqual(S.scanBundle(bundleOf(modelOf(shapes[name]))), [], name);
});

test('L23 bad tokens: undefined / NaN / null / [object Object] / Invalid Date / ${ in a file or a screen fail the scan', () => {
  const m = modelOf(liveSnapshot('daily-5d'));
  for (const tok of ['undefined', 'NaN', 'null', '[object Object]', 'Invalid Date', '${x}']) {
    const b = bundleOf(m);
    const html = Object.keys(b.files)[0];
    b.files[html] = b.files[html].replace('</body>', `<p>Evidence ${tok}</p></body>`);
    assert.ok(has(S.scanBundle(b), /bad token/), `html ${tok}`);
    assert.ok(has(S.scanBundle({ model: m, screens: { collect: `Endpoint security ${tok} inspectors` } }), /screen collect: bad token/), `screen ${tok}`);
  }
  // Words that only contain a token are fine.
  assert.deepEqual(S.scanBundle({ model: m, screens: { s: 'Nullable fields, NaNo, undefinedness' } }), []);
});

test('L23 "NO EVIDENCE" next to an N of M count: the live Contoso p29 row fails; the legend and "0 of 0" do not', () => {
  const m = modelOf(liveSnapshot('daily-5d'));
  const row = 'Anti-malware active NO EVIDENCE · STALE Supported operating systems only: 19 of 26 endpoints';
  assert.ok(has(S.scanBundle({ model: m, files: { 'c-DRAFT.csv': row } }), /NO EVIDENCE next to an N of M count/));
  const legend = 'NO EVIDENCE never a pass 0 Total 37 Evidenced = pass + in part + fail (10). PCI DSS v4.0.1 Liongard evidences 19 of 32';
  const zero = 'Backups monitored and current NO EVIDENCE No evidence: Liongard had nothing to evaluate for this control (0 of 0)';
  const next = 'Backups NO EVIDENCE · STALE Leavers removed PASS 3 of 3 disabled accounts';
  assert.deepEqual(S.scanBundle({ model: m, files: { 'c-DRAFT.csv': [legend, zero, next].join('\n') } }), []);
  // The model rule: a NO EVIDENCE check whose population or evidence carries a count.
  const bad = clone(m);
  Object.assign(bad.locked.checks.malware, { status: 'none', word: 'NO EVIDENCE · STALE', population: '19 of 26 endpoints' });
  assert.ok(has(S.scanBundle({ model: bad }), /model check malware: NO EVIDENCE with an N of M population/));
});

test('L23 "Connect … to Liongard" when the capability has a source: model fix, starter summary and files fail; no source is fine', () => {
  const m = modelOf(liveSnapshot('daily-5d-backup-jobfail'));
  assert.ok(m.locked.checks.backup.tools.length, 'precondition: backup has a source');
  assert.deepEqual(S.scanBundle({ model: m }), []);
  // The live shape: backup FAIL from Datto BCDR, told to connect the backup platform.
  const bad = clone(m);
  bad.locked.checks.backup.fix = 'Connect the backup platform to Liongard and confirm every job succeeds on schedule.';
  assert.ok(has(S.scanBundle({ model: bad }), /model check backup: fix says connect/));
  // The starter summary naming a check that has a source.
  const nar = clone(m);
  nar.blocks.narrative.text = `No evidence for: ${m.locked.checks.malware.name}. Connecting a system that covers it to Liongard would give evidence.`;
  assert.ok(has(S.scanBundle({ model: nar }), /model narrative: .*names "Anti-malware/));
  // A file saying "Connect … to Liongard" when every check has a source.
  const every = clone(m);
  for (const c of Object.values(every.locked.checks)) if (!c.tools.length) c.tools = ['Synthetic Tool'];
  assert.ok(has(S.scanBundle({ model: every, files: { 'x-DRAFT.html': '<p>Connecting the right tool to Liongard would cover them.</p>' } }), /every check has a source/));
  // Northwind has no backup system: "Connect the backup platform to Liongard" is right, and passes.
  const nw = modelOf(snapshotOf('northwind', { now: NOW }));
  assert.equal(nw.locked.checks.backup.tools.length, 0);
  assert.match(nw.locked.checks.backup.fix, /^Connect/);
  assert.deepEqual(S.scanBundle(bundleOf(nw)), []);
});

test('L23 client files: upkeep words, e-mail addresses and "technical appendix" fail; the technical edition may carry them', () => {
  const m = modelOf(liveSnapshot('daily-5d'));
  for (const s of ['Evidence upkeep (for your team)', '3 inspectors overdue', '2 not scheduled', '1 failing inspector', 'inspectors failing', 'see the technical appendix', 'pat@northwind-demo.example']) {
    assert.ok(S.scanBundle({ model: m, files: { 'Northwind-DRAFT.html': `<p>${s}</p>` } }).length, `client: ${s}`);
    assert.deepEqual(S.scanBundle({ model: m, files: { 'Northwind-technical-DRAFT.html': `<p>${s}</p>` } }), [], `technical: ${s}`);
  }
  // A control's own wording is not upkeep.
  assert.deepEqual(S.scanBundle({ model: m, files: { 'Northwind-DRAFT.html': '<p>Reject mail failing SPF and DKIM.</p>' } }), []);
});

test('L23 WP14 per page: Page i of n, DRAFT, provenance after the cover, control IDs, paper size, near-empty pages', () => {
  const m = modelOf(liveSnapshot('daily-5d'));
  assert.equal(m.meta.pageSize, 'A4');
  const ok = { model: m, pdfs: { 'N-DRAFT.pdf': cleanPdf(m), 'N-technical-DRAFT.pdf': cleanPdf(m, { tech: true }) } };
  assert.deepEqual(S.scanBundle(ok), []);
  const one = (mut, re, label) => {
    const b = clone(ok); mut(b.pdfs['N-DRAFT.pdf'], b);
    assert.ok(has(S.scanBundle(b), re), `${label}: ${JSON.stringify(S.scanBundle(b))}`);
  };
  one(p => { p.pages[1].text = p.pages[1].text.replace(/Page 2 of 3/, 'Page 2 of 4'); }, /p2: no "Page 2 of 3"/, 'page number');
  one(p => { p.pages[2].text = p.pages[2].text.replace(/DRAFT/g, ''); }, /p3: no DRAFT mark/, 'DRAFT');
  one((p, b) => { b.model = clone(m); b.model.meta.draft = false; b.model.meta.state = 'issued'; }, /DRAFT on an issued report/, 'issued');
  one(p => { p.pages[1].text = p.pages[1].text.replace(m.provenance.line, ''); }, /p2: no provenance line/, 'provenance');
  one(p => { p.pages[2].text = p.pages[2].text.replace(Object.values(m.locked.controls)[0].id, ''); p.pages[2].text = p.pages[2].text.replace(Object.values(m.locked.controls)[0].id, ''); }, /control IDs missing/, 'control id');
  one(p => { p.width = 612; p.height = 792; }, /is not A4/, 'Letter for an A4 client');
  // L18: a lone heading or a doc footer on its own page (live Contoso p6, 152 characters).
  one(p => { p.pages[1].body = 'Template QBR / Board Edition Client report (counts only, no names) Prepared for Northwind Demo'; }, /p2: near-empty page/, 'near-empty');
  // The cover needs no provenance line.
  const cover = clone(ok); cover.pdfs['N-DRAFT.pdf'].pages[0].text = cover.pdfs['N-DRAFT.pdf'].pages[0].text.replace(m.provenance.line, '');
  assert.deepEqual(S.scanBundle(cover), []);
});

test('L23 technical PDF: the D11 warning, the L21 mark in the title and every footer; never on the client edition', () => {
  const m = modelOf(liveSnapshot('daily-5d'));
  const tech = (mut, re) => { const p = cleanPdf(m, { tech: true }); mut(p); assert.ok(has(S.scanBundle({ model: m, pdfs: { 'N-technical-DRAFT.pdf': p } }), re), String(re)); };
  tech(p => { p.pages[1].text = p.pages[1].text.replace('This file names', 'This file lists'); }, /no "This file names/);
  tech(p => { p.title = 'Northwind Demo: pre-assessment (DRAFT)'; }, /title metadata does not end/);
  tech(p => { p.pages[2].foot = p.pages[2].foot.replace(S.TECH_MARK, ''); }, /p3: footer has no technical-edition mark/);
  const client = cleanPdf(m); client.title += ` ${S.TECH_MARK}`;
  assert.ok(has(S.scanBundle({ model: m, pdfs: { 'N-DRAFT.pdf': client } }), /client title metadata carries/));
});

test('L23 run result: a failed run, a failed export and a profile read-back mismatch fail the scan', () => {
  const env = { id: 9001, name: 'Northwind Demo', countries: ['GB'], answers: { vertical: 'retail', cards: 'yes', certifications: 'ce' } };
  const want = S.intendedProfile(env);
  assert.deepEqual(want, { countries: ['GB'], vertical: 'retail', cards: 'yes', certifications: ['ce'] });
  // The live Dunder shape: the CE click was ignored, so certifications saved as "unsure".
  const r = { ok: true, env, savedProfile: { ...want, certifications: 'unsure' }, exports: {} };
  assert.ok(has(S.scanBundle({ result: r, model: modelOf(liveSnapshot('daily-5d')) }), /profile read-back mismatch: certifications: wanted \["ce"\], saved "unsure"/));
  assert.deepEqual(S.profileDiff(want, { ...want, countries: ['GB'], certifications: ['ce'] }), []);
  assert.ok(has(S.scanBundle({ result: { ok: false, env, error: 'Timed out waiting for button Build the report' } }), /run failed: Timed out/));
  assert.ok(has(S.scanBundle({ result: { ok: true, env, savedProfile: want, exports: { pdfClient: { error: 'printToPDF failed' } } }, model: modelOf(liveSnapshot('daily-5d')) }), /export pdfClient failed/));
  assert.ok(has(S.scanBundle({ result: { ok: true, env, exports: {} }, model: modelOf(liveSnapshot('daily-5d')) }), /no savedProfile/));
});

// ---------- fixtures 6 and 7: the profile round-trip the live flow does, in the renderer ----------
test('L23 fixtures 6/7: clicking multi-select options the way .qa/live/flow.js does saves exactly the intended profile', async () => {
  const SHAPES = [
    { countries: ['GB'], answers: { vertical: 'retail', size: 'medium', cards: 'yes', insurance: 'yes', certifications: 'ce' } },
    { countries: ['IE', 'GB'], answers: { vertical: 'finance', size: 'large', cards: 'no', insurance: 'yes', nis2Entity: 'yes', regulatedFinancial: 'yes' } },
    { countries: ['AU'], answers: { vertical: 'general', size: 'small', cards: 'no', insurance: 'no', certifications: 'none' } },
  ];
  for (const shape of SHAPES) {
    const b = await boot({ settings: { env: { ID: 9001, Name: 'Northwind Demo' } } });
    await b.App.go('profile'); await b.settle(10);
    const id = (q, v) => b.doc.getElementById(`pq-${q}-${v}`);
    const tick = el => { if (el && !el.checked) el.click(); };
    for (const c of shape.countries) tick(id('countries', c));
    for (const [q, v] of Object.entries(shape.answers)) {
      const el = id(q, v);
      assert.ok(el, `option ${q}=${v}`);
      assert.equal(el.disabled, false, `${q}=${v} is not disabled`);
      tick(el);
      assert.equal(el.checked, true, `one click selects ${q}=${v}`);
    }
    b.doc.getElementById('profileForm').dispatchEvent(new b.w.Event('submit', { cancelable: true }));
    await b.settle(10);
    const call = b.calls.find(c => c.name === 'profile:save');
    assert.ok(call, 'saved');
    assert.deepEqual(S.profileDiff(S.intendedProfile(shape), call.payload.profile), [], JSON.stringify(shape.countries));
    b.close();
  }
});

// ---------- the PDF side and the CLI ----------
const havePyMuPDF = spawnSync('python3', ['-c', 'import fitz'], { encoding: 'utf8' }).status === 0;
test('L23 pdf-pages.py: body above the footer band without the DRAFT mark, footer apart, title and size', { skip: !havePyMuPDF && 'needs python3 with PyMuPDF' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lgcr-l23-'));
  try {
    const pdf = path.join(dir, 'Northwind-technical-DRAFT.pdf');
    const make = `import fitz,sys
d=fitz.open()
for i in range(2):
    p=d.new_page(width=595.28,height=841.89)
    p.insert_text((72,100),"Body text of page %d" % (i+1))
    p.insert_text((250,420),"DRAFT")
    p.insert_text((72,820),"Technical evidence from Liongard (technical edition: names people) Page %d of 2" % (i+1))
d.set_metadata({"title":"Northwind Demo (technical edition: names people)"})
d.save(sys.argv[1])`;
    assert.equal(spawnSync('python3', ['-c', make, pdf], { encoding: 'utf8' }).status, 0);
    const out = path.join(dir, 'pdf-text.json');
    const r = spawnSync('python3', [path.join(ROOT, 'test/helpers/pdf-pages.py'), out, pdf], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const got = JSON.parse(fs.readFileSync(out, 'utf8'))['Northwind-technical-DRAFT.pdf'];
    assert.equal(Math.round(got.width), 595);
    assert.equal(got.title, 'Northwind Demo (technical edition: names people)');
    assert.equal(got.pages.length, 2);
    assert.equal(got.pages[1].body, 'Body text of page 2');
    assert.match(got.pages[1].foot, /\(technical edition: names people\) Page 2 of 2/);
    assert.match(got.pages[1].text, /DRAFT/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('L23 live-scan CLI: exits 1 on any problem and 0 on a clean run folder', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lgcr-l23-'));
  try {
    const m = modelOf(liveSnapshot('daily-5d'));
    const env = { countries: ['GB'], answers: { vertical: 'retail' } };
    fs.mkdirSync(path.join(dir, 'out'));
    fs.writeFileSync(path.join(dir, 'model.json'), JSON.stringify(m));
    fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify({ ok: true, env, savedProfile: S.intendedProfile(env), exports: {} }));
    fs.writeFileSync(path.join(dir, 'screen-collect.txt'), 'Endpoint security ✓ Current');
    for (const [k, v] of Object.entries(bundleOf(m).files)) fs.writeFileSync(path.join(dir, 'out', k), v);
    fs.writeFileSync(path.join(dir, 'out', 'N-DRAFT.pdf'), '%PDF-synthetic');
    fs.writeFileSync(path.join(dir, 'pdf-text.json'), JSON.stringify({ 'N-DRAFT.pdf': cleanPdf(m) }));
    const cli = () => spawnSync(process.execPath, [path.join(ROOT, 'test/helpers/live-scan.js'), dir], { encoding: 'utf8' });
    let r = cli();
    assert.equal(r.status, 0, r.stdout);
    assert.match(r.stdout, /clean\. PASS/);
    fs.writeFileSync(path.join(dir, 'screen-collect.txt'), 'Endpoint security undefined');
    r = cli();
    assert.equal(r.status, 1);
    assert.match(r.stdout, /screen collect: bad token/);
    // A PDF whose text was never extracted is a failure, not a silent pass.
    fs.writeFileSync(path.join(dir, 'screen-collect.txt'), 'ok');
    fs.unlinkSync(path.join(dir, 'pdf-text.json'));
    r = cli();
    assert.equal(r.status, 1);
    assert.match(r.stdout, /PDF text not extracted/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// The live harness itself is dev-only and gitignored: check its wiring when it is present.
const LIVE_DIR = path.join(ROOT, '.qa/live');
test('L23 harness wiring: run.js calls scan.py and exits non-zero; scan.py runs live-scan.js; flow.js reads the profile back', { skip: !fs.existsSync(path.join(LIVE_DIR, 'run.js')) && 'live harness not present (gitignored)' }, () => {
  const run = fs.readFileSync(path.join(LIVE_DIR, 'run.js'), 'utf8');
  assert.match(run, /spawnSync\('python3', \[path\.join\(__dirname, 'scan\.py'\)/);
  assert.match(run, /process\.exit\(failed \? 1 : 0\)/);
  const scan = fs.readFileSync(path.join(LIVE_DIR, 'scan.py'), 'utf8');
  assert.match(scan, /live-scan\.js/);
  assert.match(scan, /pdf-pages\.py/);
  assert.match(scan, /sys\.exit\(subprocess\.run\(\["node", RULES/);
  const flow = fs.readFileSync(path.join(LIVE_DIR, 'flow.js'), 'utf8');
  assert.match(flow, /profile read-back mismatch/);
  assert.match(flow, /savedProfile, collectSecs/);
  const usage = spawnSync(process.execPath, [path.join(LIVE_DIR, 'run.js'), 'no-such-client'], { encoding: 'utf8' });
  assert.equal(usage.status, 2);
});

// ---------- fixtures 1-9: where each live shape is covered ----------
test('L23: every qa-engineer live-shaped fixture exists with assertions', () => {
  const read = f => fs.readFileSync(path.join(__dirname, f), 'utf8');
  const COVER = [
    ['1 sprawl-stale-printer', 'live-engine-truth.test.js', /L1 sprawl-stale-printer/],
    ['2 evidenceSources > 4 tools', 'live-engine-truth.test.js', /no 4-name cut/],
    ['3 daily-5d', 'live-engine-truth.test.js', /L2 daily-5d/],
    ['4 mixed-age', 'live-engine-truth.test.js', /mixed-age: 0, 5, 20, 42, 263 days and never/],
    ['5 population invariant', 'live-fix-report.test.js', /L3 invariant: over every synthetic scenario and live shape/],
    ['6 profile round-trip', 'live-should-qa-harness.test.js', /fixtures 6\/7/],
    ['7 multi-select not disabled', 'renderer-screens.test.js', /no checkbox is disabled/],
    ['8 sprawl-60 budget', 'live-should-collect-engine.test.js', /L16 sprawl-60: 60 launchpoints collect under 30 s/],
    ['9 mfa-ad-no-field', 'live-engine-truth.test.js', /L5 mfa-ad-no-field/],
    ['10 live scan', 'live-should-qa-harness.test.js', /L23 "NO EVIDENCE" next to an N of M count/],
  ];
  for (const [label, file, re] of COVER) assert.match(read(file), re, label);
  for (const n of ['sprawl-stale-printer', 'mixed-age', 'daily-5d', 'mfa-ad-no-field']) assert.ok(LIVE.includes(n), n);
});
