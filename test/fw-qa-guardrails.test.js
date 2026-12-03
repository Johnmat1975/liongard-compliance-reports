// Framework-native guard-rails G1-G7 in the live QA scan (package qa; spec docs/research/2026-12-01-sample-reports/SPEC.md
// section 4; notes docs/build/fw-qa.md). The rules live in test/helpers/live-scan.js, which .qa/live/scan.py runs after
// every live run (through .qa/live/run.js). Here they run over every synthetic scenario and live shape, all 13 packs,
// both editions and both templates (HTML, remediation CSV and gap CSV), and each rule is shown to fire on a canary.
// Synthetic data only (Northwind Demo); nothing here calls Liongard or reads a live run folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { build, stateOf, loaded } = require('./helpers/report-fixture');
const { LIVE, liveSnapshot } = require('./helpers/live-shapes');
const { SCENARIOS, snapshotOf } = require('./helpers/scenarios');
const { renderHtml } = require('../src/main/report/render-html');
const CSV = require('../src/main/report/csv');
const S = require('./helpers/live-scan');

const ROOT = path.join(__dirname, '..');
const NOW = '2026-11-30T10:00:00.000Z';
// Every pack, four at a time (a report holds at most four frameworks).
const SETS = [['ce', 'pci', 'e8', 'iso'], ['csf', 'cis-ig1', 'hipaa', 'ins'], ['nis2', 'dora', 'gdpr32', 'popia'], ['ce-plus']];
const GUARD = /\bG[1-7]\b/;
const clone = v => JSON.parse(JSON.stringify(v));
const render = m => renderHtml(m, { fonts: false, brand: { name: 'Contoso IT' } });
const modelOf = (set, { edition = 'client', template = 'qbr', snapshot } = {}) => build(stateOf({ frameworks: set, primary: set[0], edition, template }), snapshot ? { snapshot } : {});
const filesOf = (m, edition = m.meta.edition) => {
  const tag = edition === 'technical' ? '-technical' : '';
  return { [`Northwind-Demo-v1${tag}-DRAFT.html`]: render(m), [`Northwind-Demo-v1${tag}-DRAFT-remediation.csv`]: CSV.remediationCsv(m), [`Northwind-Demo-v1${tag}-DRAFT-gaps.csv`]: CSV.gapCsv(m) };
};
const htmlName = files => Object.keys(files).find(f => f.endsWith('.html'));
const guard = b => S.scanBundle(b).filter(p => GUARD.test(p));
const has = (problems, re) => problems.some(p => re.test(p));
const SHAPES = () => ({ ...Object.fromEntries(SCENARIOS.map(n => [n, snapshotOf(n, { now: NOW })])), ...Object.fromEntries(LIVE.map(n => [`live:${n}`, liveSnapshot(n)])) });
const ALL = Object.keys(loaded.packs).sort();

// A clean HTML bundle to break, one per test.
function base(set = ['ce', 'pci', 'e8', 'iso'], opts = {}) {
  const m = modelOf(set, opts);
  return { model: m, files: filesOf(m, opts.edition) };
}
function inject(b, snippet, where = '</main>') {
  const name = htmlName(b.files);
  const h = b.files[name];
  b.files[name] = h.includes(where) ? h.replace(where, `${snippet}${where}`) : h.replace('</body>', `${snippet}</body>`);
  return b;
}

test('the sweep covers all 13 packs', () => {
  assert.deepEqual([...new Set(SETS.flat())].sort(), ALL);
  assert.equal(ALL.length, 13);
});

test('G1-G7: every synthetic scenario and live shape, all 13 packs, both editions and templates scan clean of guard-rail problems', () => {
  for (const [name, snap] of Object.entries(SHAPES())) for (const set of SETS) for (const edition of ['client', 'technical']) for (const template of ['qbr', 'auditor']) {
    const m = modelOf(set, { edition, template, snapshot: snap });
    assert.deepEqual(guard({ model: m, files: filesOf(m, edition) }), [], `${name} ${set.join(',')} ${edition} ${template}`);
  }
});

// Product failure (owner: model-lint / render, S11): a CSF NO EVIDENCE row prints "Rating: 0 of 1 checks passing", which
// the L23 rule reads as NO EVIDENCE beside an N of M count. Every other L23 rule is clean on every pack. todo until fixed.
test('L23 + G1-G7: the whole scan is clean on every pack (CSF rating beside NO EVIDENCE is a known product failure)', () => {
  for (const [name, snap] of Object.entries(SHAPES())) for (const set of SETS) for (const edition of ['client', 'technical']) {
    const m = modelOf(set, { edition, snapshot: snap });
    assert.deepEqual(S.scanBundle({ model: m, files: filesOf(m, edition) }), [], `${name} ${set.join(',')} ${edition}`);
  }
});

test('L23 + G1-G7: the whole scan is clean on every pack set without CSF', () => {
  for (const [name, snap] of Object.entries(SHAPES())) for (const set of SETS.map(s => s.filter(x => x !== 'csf'))) for (const edition of ['client', 'technical']) {
    const m = modelOf(set, { edition, snapshot: snap });
    assert.deepEqual(S.scanBundle({ model: m, files: filesOf(m, edition) }), [], `${name} ${set.join(',')} ${edition}`);
  }
});

// ---------- G1: official form names ----------
test('G1: an official form name as a heading, caption, label, PDF title or file name fails; "input to your Statement of Applicability" passes', () => {
  for (const [form, tag] of [['Report on Compliance', 'h2'], ['Attestation of Compliance', 'h3'], ['Readiness Action Plan', 'caption'], ['Essential Eight Assessment Report', 'h4'], ['Statement of Applicability', 'h2'], ['SAQ D', 'h3']]) {
    const snippet = tag === 'caption' ? `<table><caption>${form}</caption><tr><td>x</td></tr></table>` : `<${tag}>${form}</${tag}>`;
    assert.ok(has(guard(inject(base(), snippet)), /G1 official form name in a title/), form);
  }
  assert.ok(has(guard(inject(base(), '<span class="rpt-label">Self-Assessment Questionnaire</span>')), /G1/), 'label');
  // The ISO SoA view's own heading passes.
  const iso = base(['iso']);
  assert.match(iso.files[htmlName(iso.files)], /input to your Statement of Applicability/);
  assert.deepEqual(guard(iso), []);
  assert.deepEqual(guard(inject(base(['iso']), '<h3>Annex A status (input to your Statement of Applicability)</h3>')), []);
  // PDF: outside a disclaimer, in the title metadata, or in the file name.
  const m = modelOf(['pci']);
  const pdf = t => ({ width: 595.28, height: 841.89, title: t, pages: [{ text: 'x', body: 'x', foot: '' }] });
  assert.ok(has(S.scanBundle({ model: m, pdfs: { 'r.pdf': pdf('Northwind: Report on Compliance') } }), /G1 official form name in the title metadata/));
  assert.ok(has(S.scanBundle({ model: m, pdfs: { 'Northwind-AOC.pdf': pdf('Northwind') } }), /G1 official form name in the file name/));
  const body = 'Attestation of Compliance for Northwind Demo';
  assert.ok(has(S.scanBundle({ model: m, pdfs: { 'r.pdf': { ...pdf('x'), pages: [{ text: body, body, foot: '' }] } } }), /G1 official form name outside a disclaimer/));
  // The same words inside the pack's own notOfficial line are a disclaimer, not a title.
  const no = m.locked.frameworks[0].report.notOfficial;
  assert.match(no, /Report on Compliance/);
  assert.ok(!has(S.scanBundle({ model: m, pdfs: { 'r.pdf': { ...pdf('x'), pages: [{ text: `${no}\n${no}`, body: `${no}\n${no}`, foot: '' }] } } }), /G1/));
});

// ---------- G2: "Who certifies", marks ----------
test('G2: "Who certifies" anywhere, or a check-mark glyph, fails', () => {
  const b = base();
  b.files[htmlName(b.files)] = b.files[htmlName(b.files)].replace('Formal assessment by', 'Who certifies');
  assert.ok(has(guard(b), /G2 says "Who certifies"/));
  assert.ok(has(guard(inject(base(), '<p>PCI DSS ✔</p>')), /G2 check-mark glyph/));
});

// ---------- G3: claims ----------
test('G3: "achieved", "compliant" or "certified" outside the legend and disclaimers fails; negated forms and the legend pass', () => {
  for (const w of ['The client is PCI compliant.', 'Northwind is certified.', 'Maturity Level One achieved.']) {
    assert.ok(has(guard(inject(base(), `<p>${w}</p>`)), /G3/), w);
  }
  for (const w of ['This is not certified.', 'Devices that are not compliant are listed.', 'Partially achieved on this evidence.']) {
    assert.deepEqual(guard(inject(base(), `<p>${w}</p>`)), [], w);
  }
  // The CE legend prints "Compliant, if the assessor agrees" and "Non-compliant": legend only, so it passes.
  const ce = base(['ce']);
  assert.match(ce.files[htmlName(ce.files)], /Compliant, if the assessor agrees/);
  assert.deepEqual(guard(ce), []);
  // CSV too.
  const c = base();
  c.files[Object.keys(c.files).find(f => f.endsWith('remediation.csv'))] += '\r\n"x","PCI DSS compliant"';
  assert.ok(has(guard(c), /remediation\.csv: G3/));
});

// Fixed by the lead: the CSF pass term is "Met, on what Liongard tested" (never "achieved"), so a forced CSF PASS row
// now scans clean of G3.
test('G3: a CSF PASS row prints "Met, on what Liongard tested" and scans clean (was "Achieved")', () => {
  const m = modelOf(['csf']);
  const map = m.locked.frameworks[0].report.vocab.map;
  const c = Object.values(m.locked.controls).find(x => x.packId === 'csf' && x.suggested);
  Object.assign(c, { status: 'pass', word: 'PASS', suggested: { ...c.suggested, term: map.pass } });
  const p = guard({ model: m, files: { 'r.html': render(m) } });
  assert.ok(!has(p, /G3/), JSON.stringify(p));
  assert.match(render(m), /Met, on what Liongard tested/);
});

// ---------- G4: assessor-only fields ----------
test('G4: an assessor-only field fails', () => {
  for (const f of ['Certificate number: 12345', 'Lead Assessor: Pat', 'QSA signature', 'Date of assessment visit: 1 Dec']) {
    assert.ok(has(guard(inject(base(), `<p>${f}</p>`)), /G4/), f);
  }
});

// ---------- G5: notOfficial on every pack block ----------
test('G5: a framework or pack box with no notOfficial line, or a file that does not print it twice, fails', () => {
  const b = base();
  delete b.model.locked.frameworks[1].report.notOfficial;
  assert.ok(has(guard(b), /model framework pci: G5 no report\.notOfficial/));
  const b2 = base();
  b2.model.locked.basis.packs[0].notOfficial = '';
  assert.ok(has(guard(b2), /model basis pack ce: G5/));
  const b3 = base();
  const name = htmlName(b3.files);
  b3.files[name] = b3.files[name].replace(/<p class="rpt-notofficial rpt-notofficial--box">[^<]*<\/p>/, '');
  const p3 = guard(b3);
  assert.ok(has(p3, /G5 1 pack box\(es\) with no notOfficial line/), JSON.stringify(p3));
  assert.ok(has(p3, /G5 .* notOfficial line printed 1 time/), JSON.stringify(p3));
  // A PDF whose cover lost the lines.
  const m = modelOf(['e8']);
  const no = m.locked.frameworks[0].report.notOfficial;
  const pdf = bodies => ({ width: 595.28, height: 841.89, title: 'x', pages: bodies.map(t => ({ text: t, body: t, foot: '' })) });
  assert.ok(has(S.scanBundle({ model: m, pdfs: { 'r.pdf': pdf(['Cover', `Pack box ${no}`]) } }), /G5 Essential Eight.* printed 1 time/));
  assert.ok(!has(S.scanBundle({ model: m, pdfs: { 'r.pdf': pdf([`Cover ${no}`, `Pack box ${no}`]) } }), /G5/));
});

// ---------- G6: assessor vocabulary on a row ----------
test('G6: assessor vocabulary in a control row cell (or outside the legend) fails; the legend passes', () => {
  const b = base(['pci']);
  const key = Object.values(b.model.locked.controls).find(c => c.packId === 'pci').key;
  const name = htmlName(b.files);
  const re = new RegExp(`(<tr data-ctl="${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}">[^]*?<td class="rpt-detail">)`);
  assert.match(b.files[name], re);
  for (const term of ['In Place', 'Not in Place', 'Effective', 'Ineffective', 'No visibility', 'Compliant']) {
    const c = clone(b);
    c.files[name] = c.files[name].replace(re, `$1${term}. `);
    const p = guard(c);
    assert.ok(has(p, new RegExp(`G6 assessor vocabulary "${term}" in row ${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`)), `${term}: ${JSON.stringify(p)}`);
  }
  // Lower-case prose is not the assessor's term.
  const c = clone(b);
  c.files[name] = c.files[name].replace(re, '$1an effective control. ');
  assert.deepEqual(guard(c), []);
  // The legends of every assessor vocabulary (CE, CE+, PCI, E8) print these terms and pass.
  assert.deepEqual(guard(base(['ce', 'ce-plus', 'pci', 'e8'])), []);
  // A per-row "Suggested" term on an assessor vocabulary is a model failure.
  const m = modelOf(['e8']);
  Object.values(m.locked.controls)[0].suggested = { label: 'Suggested', term: 'Effective' };
  assert.ok(has(guard({ model: m }), /G6 a per-row "Suggested" term on an assessor-vocabulary framework/));
});

// ---------- G7: honesty inside a framework view ----------
test('G7: a NO EVIDENCE or ATTESTED control suggesting the client vocabulary\'s passing term fails', () => {
  for (const word of ['NO EVIDENCE', 'ATTESTED', 'IN PART']) {
    const m = modelOf(['iso']);
    const pass = m.locked.frameworks[0].report.vocab.map.pass;
    const c = Object.values(m.locked.controls).find(x => x.suggested);
    Object.assign(c, { word, suggested: { ...c.suggested, term: pass } });
    assert.ok(has(guard({ model: m }), /G7/), word);
  }
});

// ---------- the CLI the live harness runs (scan.py → node test/helpers/live-scan.js <dir>) ----------
test('live harness CLI: a run folder with a guard-rail problem exits 1; the clean one exits 0', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lgcr-fwqa-'));
  try {
    const m = modelOf(['ce', 'pci', 'e8', 'iso']);
    fs.mkdirSync(path.join(dir, 'out'));
    fs.writeFileSync(path.join(dir, 'model.json'), JSON.stringify(m));
    const files = filesOf(m);
    for (const [f, t] of Object.entries(files)) fs.writeFileSync(path.join(dir, 'out', f), t);
    const run = () => spawnSync(process.execPath, [path.join(ROOT, 'test/helpers/live-scan.js'), dir], { encoding: 'utf8' });
    const ok = run();
    assert.equal(ok.status, 0, ok.stdout);
    fs.writeFileSync(path.join(dir, 'out', htmlName(files)), files[htmlName(files)].replace('Formal assessment by', 'Who certifies'));
    const bad = run();
    assert.equal(bad.status, 1);
    assert.match(bad.stdout, /G2 says \\?"Who certifies\\?"/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('scan.py hands every run folder to live-scan.js (the guard-rails run on the live harness)', () => {
  const py = fs.readFileSync(path.join(ROOT, '.qa/live/scan.py'), 'utf8');
  assert.match(py, /live-scan\.js/);
  assert.match(py, /G1-G7/);
});
