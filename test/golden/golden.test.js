// WP14: golden reports. 6 synthetic scenarios x every v0.1 pack, normalised to JSON and compared exactly.
//
// Two levels (QA proposal §4):
//   test/golden/<scenario>/<packId>.json   the roll-up of one framework: counts, per-control status and D16 word,
//                                          and the checks it reads. This is the real gate: a status that moves
//                                          shows up as a one-line diff.
//   test/golden/<scenario>/model.json      a 4-framework ReportModel (CE, GDPR 32, CIS IG1, PCI): the locked facts,
//                                          section order, provenance, the basis's honesty fields, the pre-flight
//                                          inputs, and the rendered HTML's structure (heading levels, one element per
//                                          control, section order). No prose, so wording edits don't churn it.
//
// Fixed clock 2026-11-30T09:00:00.000Z. The goldens must come out identical in every timezone (`npm run test:tz`).
// To accept a deliberate change: `UPDATE_GOLDEN=1 node --test test/golden/golden.test.js`, then read the diff before
// it is committed (release checklist item 2). Synthetic data only (test/fixtures-synth, "Northwind Demo").
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const loader = require('../../src/main/report/loader');
const ROLLUP = require('../../src/main/report/rollup');
const MODEL = require('../../src/main/report/model');
const EDITS = require('../../src/main/report/edits');
const { renderHtml } = require('../../src/main/report/render-html');
const { snapshotOf, SCENARIOS } = require('../helpers/scenarios');

const NOW = '2026-11-30T09:00:00.000Z';
const DIR = __dirname;
const UPDATE = process.env.UPDATE_GOLDEN === '1';

// The six scenarios: fresh data, nothing connected, everything failing, every source stale, the MFA 46-of-47
// boundary (AC-09) and the brief's 2019 Veeam "Success" (AC-08).
const GOLDEN_SCENARIOS = ['northwind', 'empty-env', 'all-errored', 'stale-91d', 'mfa-46-of-47', 'backup-2019'];
// The model golden's frameworks: a report holds at most four (D21).
const MODEL_PACKS = ['ce', 'gdpr32', 'cis-ig1', 'pci'];

const loaded = loader.loadDefault();
const PACKS = Object.keys(loaded.packs).sort();

// Sorted keys, so a golden's bytes depend only on its content.
function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map(k => [k, sortKeys(v[k])]));
  return v;
}
const text = v => `${JSON.stringify(sortKeys(v), null, 2)}\n`;

// One framework of the roll-up, without catalogue prose (pack tests own that).
const COUNTS = ['total', 'evidenced', 'pass', 'part', 'fail', 'risk', 'attested', 'recorded', 'awaiting', 'expired', 'na', 'noEvidence', 'notAssessed', 'aging', 'provisional', 'unread', 'stale'];
function frameworkGolden(fw) {
  return {
    pack: { id: fw.id, key: fw.key, version: fw.version, edition: fw.edition, unit: fw.unit },
    counts: Object.fromEntries(COUNTS.map(k => [k, fw[k]])),
    policy: fw.policy,
    checks: fw.checks.map(c => ({ key: c.key, status: c.status, band: c.band, modifier: c.modifier })),
    controls: fw.controls.map(c => ({
      id: c.id, rating: c.rating, status: c.status, word: ROLLUP.wordOf(c), why: c.why || '',
      checks: c.checks, band: c.band, modifier: c.modifier, reasons: c.reasons,
      noEvidence: !!c.noEvidence, assessorTest: !!c.assessorTest, strict: !!c.strict,
    })),
  };
}

// The model level: everything locked, nothing the MSP wrote, no prose.
function modelGolden(model, html) {
  const b = model.locked.basis;
  const headings = [...html.matchAll(/<h([1-6])\b/g)].map(m => Number(m[1]));
  const sections = [...html.matchAll(/<section[^>]*\bid="sec-([a-z0-9-]+)"/g)].map(m => m[1]);
  const ctl = [...html.matchAll(/\bdata-ctl="([^"]+)"/g)].map(m => m[1]);
  return {
    meta: { state: model.meta.state, draft: model.meta.draft, purpose: model.meta.purpose, builtAt: model.meta.builtAt,
            template: model.meta.template, rows: model.meta.rows, edition: model.meta.edition, language: model.meta.language,
            pageSize: model.meta.pageSize, frameworks: model.meta.frameworks, primary: model.meta.primary, names: model.meta.names },
    provenance: model.provenance,
    facts: model.locked.facts,
    frameworks: model.locked.frameworks.map(f => ({ id: f.id, version: f.version, primary: f.primary, coverage: f.coverage, controls: f.controls.length })),
    words: Object.fromEntries(Object.values(model.locked.controls).map(c => [c.key, c.word])),
    basis: { pulledOn: b.pulledOn, from: b.from, to: b.to, snapshotState: b.snapshotState, unread: b.unread,
             partErrors: (b.partErrors || []).map(p => p.part), truncated: b.truncated, staleChecks: b.staleChecks,
             agingChecks: b.agingChecks, unknownAge: b.unknownAge, recency: { currentDays: b.recency.currentDays, staleDays: b.recency.staleDays },
             thresholds: { device: b.thresholds.device, account: b.thresholds.account } },
    sections: model.sections.map(s => ({ id: s.id, on: s.on, locked: !!s.locked })),
    issues: model.issues,
    html: { headings, sections, controlElements: ctl.length, uniqueControls: new Set(ctl).size },
  };
}

function compare(file, value) {
  const want = text(value);
  if (UPDATE || !fs.existsSync(file)) {
    if (!UPDATE) assert.fail(`Missing golden ${path.relative(DIR, file)}. Run UPDATE_GOLDEN=1 node --test test/golden/golden.test.js and review it.`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, want);
    return;
  }
  const have = fs.readFileSync(file, 'utf8');
  if (have !== want) {
    // deepEqual on the parsed values gives a readable diff of what moved.
    assert.deepEqual(JSON.parse(want), JSON.parse(have), `${path.relative(DIR, file)} differs from its golden (TZ=${process.env.TZ || 'system'}). If the change is deliberate, UPDATE_GOLDEN=1 and review the diff.`);
    assert.equal(want, have);
  }
}

// A plain draft with no MSP edits, built with the same clock every time.
function draftModel(snapshot) {
  const draft = EDITS.newDraft({ id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', instance: 'synth', envId: 9001, clientName: 'Northwind Demo',
    frameworks: MODEL_PACKS, primary: 'ce', edition: 'client', template: 'auditor', language: 'en-GB', pageSize: 'A4', clock: NOW, author: 'Pat Preparer' }, loaded);
  const st = { draft, register: EDITS.newRegister({ instance: 'synth', envId: 9001 }) };
  return MODEL.build(snapshot, loaded, null, st, NOW, { msp: { name: 'Contoso IT' }, purpose: 'export' });
}

test('golden scenarios exist in the scenario builder, and every v0.1 pack is ready', () => {
  for (const s of GOLDEN_SCENARIOS) assert.ok(SCENARIOS.includes(s), `scenario ${s}`);
  assert.equal(PACKS.length, 13, `13 v0.1 framework options, got ${PACKS.join(', ')}`);
  assert.deepEqual(loaded.unavailable, []);
});

for (const name of GOLDEN_SCENARIOS) {
  test(`golden: ${name} x ${PACKS.length} packs (roll-up) and the 4-framework model`, () => {
    const snapshot = snapshotOf(name, { now: NOW, loaded });
    const r = ROLLUP.rollup(snapshot, loaded, { now: NOW });
    assert.deepEqual(r.missing, []);
    for (const fw of r.frameworks) compare(path.join(DIR, name, `${fw.id}.json`), frameworkGolden(fw));

    const model = draftModel(snapshot);
    const html = renderHtml(model, { fonts: false });
    compare(path.join(DIR, name, 'model.json'), modelGolden(model, html));
  });
}

// Golden-independent guards, so a careless UPDATE_GOLDEN=1 can't bless a dishonest result.
test('goldens never bless a pass without evidence (GR-2, AC-07) or a single percentage (GR-5)', () => {
  for (const name of ['empty-env', 'all-errored', 'stale-91d']) {
    for (const id of PACKS) {
      const g = JSON.parse(fs.readFileSync(path.join(DIR, name, `${id}.json`), 'utf8'));
      assert.equal(g.counts.pass + g.counts.part, 0, `${name}/${id}: PASS or IN PART with no current evidence`);
      assert.equal(g.counts.evidenced, 0, `${name}/${id}: evidenced must be 0 of ${g.counts.total}`);
      for (const c of g.controls) assert.ok(!/^(PASS|IN PART)/.test(c.word), `${name}/${id} ${c.id} reads ${c.word}`);
    }
  }
  for (const name of GOLDEN_SCENARIOS) {
    for (const id of PACKS) {
      const g = JSON.parse(fs.readFileSync(path.join(DIR, name, `${id}.json`), 'utf8'));
      const c = g.counts;
      assert.equal(c.total, c.evidenced + c.attested + c.recorded + c.awaiting + c.expired + c.na, `${name}/${id} AC-12 total`);
      assert.equal(c.evidenced, c.pass + c.part + c.fail, `${name}/${id} AC-12 evidenced`);
      assert.ok(!('score' in c), 'no score field');
    }
    const m = JSON.parse(fs.readFileSync(path.join(DIR, name, 'model.json'), 'utf8'));
    assert.equal(m.html.headings.filter(h => h === 1).length, 1, `${name}: one h1`);
    for (let i = 1; i < m.html.headings.length; i++) assert.ok(m.html.headings[i] <= m.html.headings[i - 1] + 1, `${name}: heading level skipped`);
    assert.equal(m.html.controlElements, m.html.uniqueControls, `${name}: a control printed twice`);
    assert.equal(m.html.controlElements, Object.keys(m.words).length, `${name}: AC-14 every control once`);
    // D15 as amended 2 Dec 2026 (owner accepted the UI review): the executive summary is page 2, then the basis.
    assert.deepEqual(m.html.sections.slice(0, 3), ['cover', 'summary', 'basis'], `${name}: D15 order`);
  }
});

test('backup-2019: a fresh "Success" with a 2019 last run is never a PASS (AC-08, D4b)', () => {
  const r = ROLLUP.rollup(snapshotOf('backup-2019', { now: NOW, loaded }), loaded, { now: NOW });
  const backup = r.checks.find(c => c.key === 'backup');
  assert.ok(backup, 'backup check present');
  assert.notEqual(backup.status, 'pass');
});

test('mfa-46-of-47: CE A7, PCI 8.4.2 and E8 MFA FAIL; CIS 6.3 IN PART (AC-09)', () => {
  const g = id => JSON.parse(fs.readFileSync(path.join(DIR, 'mfa-46-of-47', `${id}.json`), 'utf8'));
  const word = (pack, ctl) => g(pack).controls.find(c => c.id === ctl).word;
  assert.match(word('ce', 'A7.R4') + word('ce', 'A7.R5'), /FAIL/);
  assert.match(word('pci', '8.4.2'), /^FAIL/);
  assert.match(word('e8', 'E8-MFA'), /^FAIL/);
  assert.match(word('cis-ig1', '6.3'), /^IN PART/);
});

// test:tz must really move the clock's zone, or the matrix proves nothing (AC-25).
test('test:tz: the TZ variable takes effect in this process', () => {
  const offsets = { 'Pacific/Chatham': [-765, -825], 'Asia/Kolkata': [-330], 'Australia/Sydney': [-600, -660], 'America/Los_Angeles': [420, 480], 'Europe/Helsinki': [-120, -180], UTC: [0] };
  const tz = process.env.TZ;
  if (!tz || !offsets[tz]) return;   // plain `npm test`: nothing to check
  assert.ok(offsets[tz].includes(new Date(Date.parse(NOW)).getTimezoneOffset()), `${tz} offset`);
});
