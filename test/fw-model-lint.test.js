// Framework-native report layout, model and linter side (package model-lint; spec
// docs/research/2026-12-01-sample-reports/SPEC.md S1, S2d, S3, S5, S9, S12, S15, S17, S19, and the CSV side of S4,
// S10, S11, S19). One or more tests per acceptance check. Synthetic data only (Northwind Demo scenarios).
const test = require('node:test');
const assert = require('node:assert/strict');
const MODEL = require('../src/main/report/model');
const EDITS = require('../src/main/report/edits');
const LINT = require('../src/main/report/lint');
const CSV = require('../src/main/report/csv');
const { NOW, loaded, stateOf, build, snap, ids } = require('./helpers/report-fixture');

const clone = v => JSON.parse(JSON.stringify(v));
const sec = (m, id) => m.sections.find(s => s.id === id);
const fw = (m, id) => m.locked.frameworks.find(f => f.id === id);
const ctls = (m, packId) => Object.values(m.locked.controls).filter(c => c.packId === packId);
const ckey = (packId, id) => `c:${loaded.packs[packId].key}:${id}`;

// A minimal RFC 4180 reader (as in csv.test.js).
function parse(text) {
  const s = text.replace(/^﻿/, '');
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) { if (ch === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; continue; }
    if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\r' && s[i + 1] === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; i++; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

// The loaded packs with every `report` block and every framework-native row field removed: "a pack with no report
// block" (S1, G8).
function bare() {
  const L = { ...loaded, packs: Object.assign(Object.create(null), {}) };
  for (const [id, p] of Object.entries(loaded.packs)) {
    const q = clone(p);
    delete q.report;
    for (const r of q.controls) for (const k of MODEL.ROW_FIELDS) delete r[k];
    L.packs[id] = q;
  }
  return L;
}
const buildWith = (L, st, scenario = 'northwind') => MODEL.build(snap(scenario), L, null, st, NOW, { msp: { name: 'Contoso IT' } });

// ---------- S1 ----------
test('S1: pack.report and the row fields are carried unchanged into the model', () => {
  const m = build(stateOf({ frameworks: ['ce', 'hipaa', 'ce-plus', 'iso'], primary: 'ce' }));
  for (const f of m.locked.frameworks) assert.deepEqual(f.report, loaded.packs[f.id].report, f.id);
  for (const f of m.locked.frameworks) {
    for (const row of loaded.packs[f.id].controls) {
      const c = m.locked.controls[ckey(f.id, row.id)];
      for (const k of MODEL.ROW_FIELDS) {
        if (row[k] === undefined) assert.ok(!(k in c), `${f.id} ${row.id} has no ${k}`);
        else assert.deepEqual(c[k], row[k], `${f.id} ${row.id} ${k}`);
      }
    }
  }
  assert.equal(m.locked.controls[ckey('ce', 'A7.R4')].autoFail, true);
  assert.match(m.locked.controls[ckey('ce', 'A7.R4')].xref, /^Q A7\./);
  assert.ok(ctls(m, 'hipaa').every(c => ['R', 'A', 'Standard'].includes(c.badge)));
  assert.ok(ctls(m, 'ce-plus').some(c => Array.isArray(c.prep) && c.prep.length && c.status === 'na'));
});

test('S1/G8: a pack with no report block gets none of the framework-native keys; statuses are unchanged', () => {
  const L = bare();
  const st = stateOf({ frameworks: ['ce', 'pci', 'e8', 'iso'], primary: 'ce' });
  const plain = buildWith(L, st);
  const native = build(st);
  for (const f of plain.locked.frameworks) for (const k of ['report', 'strategy', 'grid']) assert.ok(!(k in f), `${f.id} ${k}`);
  for (const c of Object.values(plain.locked.controls)) {
    for (const k of [...MODEL.ROW_FIELDS, 'displayId', 'suggested', 'autoFailText', 'indicative', 'subRows', 'principalText', 'checkRating']) assert.ok(!(k in c), `${c.key} ${k}`);
  }
  for (const p of plain.locked.basis.packs) assert.ok(!('notOfficial' in p) && !('disclaimers' in p), p.id);
  assert.deepEqual(plain.locked.basis.vocab, []);
  const fs = sec(plain, 'findings').checks;
  assert.ok(fs.every(f => !('autoFail' in f)), 'no autoFail flag without row data');
  assert.ok(!('advisoryLabel' in sec(plain, 'recommendations')));
  for (const f of sec(plain, 'controls').frameworks) {
    assert.ok(!('view' in f));
    for (const g of f.groups) assert.deepEqual(Object.keys(g).sort(), ['group', 'rows', 'title']);
  }
  for (const r of sec(plain, 'results').rows) for (const k of ['view', 'strategy', 'grid']) assert.ok(!(k in r));
  // Presentation only: the same statuses, words and facts with or without the blocks (GR-1).
  assert.deepEqual(plain.locked.facts, native.locked.facts);
  for (const [k, c] of Object.entries(native.locked.controls)) assert.equal(plain.locked.controls[k].word, c.word, k);
  // Findings hold the same checks; only the order may differ (S12).
  assert.deepEqual(fs.map(f => f.key).sort(), sec(native, 'findings').checks.map(f => f.key).sort());
});

// ---------- S2 ----------
test('S2b/c/d: notOfficial and disclaimers reach the basis; the four generic basis points are there, with no claim', () => {
  const m = build(stateOf({ frameworks: ['pci', 'hipaa', 'e8', 'csf'] }));
  for (const p of m.locked.basis.packs) {
    assert.equal(p.notOfficial, loaded.packs[p.id].report.notOfficial);
    assert.deepEqual(p.disclaimers, loaded.packs[p.id].report.disclaimers || []);
  }
  const pts = m.locked.basis.points;
  assert.equal(pts.length, 4);
  assert.match(pts.join(' '), /came to light/);
  assert.match(pts.join(' '), /management is responsible/);
  assert.match(pts.join(' '), /No other party should rely on it/);
  assert.match(pts.join(' '), /not for comparison/);
  assert.doesNotMatch(pts.join(' '), /certif|compliant|accredit/i);
});

// ---------- S3 ----------
// A phrase that a pattern matches, built from the pattern itself (and then checked against it).
function sample(src) {
  return src.replace(/\\b/g, '').replace(/\\d/g, '1').replace(/\\\+/g, '+')
    .replace(/\(([^|()]*)(?:\|[^()]*)?\)\??/g, '$1')
    .replace(/\[(.)[^\]]*\]/g, '$1')
    .replace(/(\S)\?/g, '$1');
}
// One built model per pack, so each canary only swaps the narrative text (lint is pure over the model).
const ONE = Object.fromEntries(Object.keys(loaded.packs).map(id => [id, build(stateOf({ frameworks: [id] }))]));
function lintText(model, text) {
  const m = clone(model);
  m.blocks.narrative = { id: 'nar-canary', kind: 'narrative', origin: 'msp', text, cites: ['all'], controlKey: null };
  m.findings = []; m.recommendations = [];
  return LINT.lint(m, []).warnings.filter(w => w.code === 'assurance');
}
const globalHit = t => LINT.GLOBAL_SEED.some(src => new RegExp(src, 'iu').test(t));

test('S3 canaries: every pack phrase raises an assurance warning only when its pack is in the report', () => {
  let n = 0;
  for (const [id, p] of Object.entries(loaded.packs)) {
    for (const src of p.report.lint || []) {
      const phrase = sample(src);
      const re = new RegExp(src, 'iu');
      assert.ok(re.test(phrase), `${id}: sample "${phrase}" must match /${src}/`);
      const hit = re.exec(phrase)[0];
      const text = `Note for the client: ${phrase}.`;
      assert.ok(lintText(ONE[id], text).some(w => w.term.toLowerCase() === hit.toLowerCase()), `${id}: "${phrase}" warns with ${id} in the report`);
      if (globalHit(phrase)) continue;   // the global seed warns in every report by design
      const other = Object.keys(loaded.packs).find(x => !(loaded.packs[x].report.lint || []).some(s => new RegExp(s, 'iu').test(phrase)));
      assert.ok(other, phrase);
      assert.ok(!lintText(ONE[other], text).some(w => w.term.toLowerCase() === hit.toLowerCase()), `${id}: "${phrase}" must not warn in a ${other}-only report`);
      n++;
    }
  }
  assert.ok(n > 60, `canaries run: ${n}`);
});

test('S3: the global seed warns in every report; "input to your Statement of Applicability" does not', () => {
  for (const phrase of ['Report on Compliance', 'Attestation of Compliance', 'Statement of Applicability', 'Readiness Action Plan', 'Self-Assessment Questionnaire', 'awarded', 'audit report', 'assurance rating']) {
    for (const id of ['gdpr32', 'ins']) assert.ok(lintText(ONE[id], `We have ${phrase} here.`).some(w => w.term.toLowerCase() === phrase.toLowerCase()), `${id}: ${phrase}`);
  }
  assert.equal(lintText(ONE.iso, 'This table is an input to your Statement of Applicability.').length, 0);
  assert.equal(lintText(ONE.iso, 'This table is an input to the Statement of Applicability.').length, 0);
  // Template text (the starter summary) is never linted.
  assert.equal(LINT.lint(ONE.pci, []).warnings.length, 0);
  // A pack phrase is an acknowledgeable warning like any other: the linter never rewrites or blocks.
  const w = lintText(ONE.pci, 'You are PCI compliant.');
  assert.ok(w.some(x => x.term === 'PCI compliant') && w.some(x => x.term === 'compliant'));
});

// ---------- S5 ----------
test('S5: legend data per pack with a vocabulary (nearest-term column, footnote, notes); none for packs without one', () => {
  const m = build(stateOf({ frameworks: ['ce', 'pci', 'e8', 'iso'] }));
  const v = Object.fromEntries(m.locked.basis.vocab.map(x => [x.packId, x]));
  assert.deepEqual(Object.keys(v).sort(), ['ce', 'e8', 'iso', 'pci']);
  for (const id of ['ce', 'pci', 'e8']) {
    assert.equal(v[id].owner, 'assessor');
    assert.equal(v[id].footnote, 'Indicative only: the formal finding is the assessor\'s.');
    assert.deepEqual(v[id].rows.map(r => r.word), ['PASS', 'IN PART', 'FAIL', 'RISK ACCEPTED', 'ATTESTED', 'AWAITING ATTESTATION', 'NOT ASSESSED', 'NO EVIDENCE']);
    assert.ok(v[id].rows.every(r => r.term), id);
    assert.deepEqual(v[id].notes.map(x => x.word).sort(), ['ATTESTED', 'IN PART', 'RISK ACCEPTED']);
  }
  assert.match(v.pci.notes.find(x => x.key === 'risk').text, /no risk acceptance/);
  assert.match(v.pci.notes.find(x => x.key === 'attested').text, /not the attestation/);
  assert.deepEqual(sec(m, 'appendix-method').vocab, m.locked.basis.vocab);
  assert.equal(sec(m, 'appendix-method').resultHeader, 'Liongard result');
  const none = build(stateOf({ frameworks: ['gdpr32', 'nis2'] }));
  assert.deepEqual(none.locked.basis.vocab, []);
});

test('S5d/G6: "Suggested <term>" per row only for client-owned vocabularies; no assessor term on any row', () => {
  const m = build(stateOf({ frameworks: ['iso', 'csf', 'hipaa', 'pci'] }));
  for (const id of ['iso', 'csf', 'hipaa']) {
    for (const c of ctls(m, id)) {
      assert.ok(c.suggested && /^Suggested /.test(c.suggested.label) && c.suggested.term, `${id} ${c.id}`);
      assert.equal(c.suggested.term, loaded.packs[id].report.vocab.map[MODEL.vocabKey(c)]);
      // G7: no evidence and attestations never suggest an implemented/achieved state.
      if (!['pass'].includes(c.status)) assert.doesNotMatch(c.suggested.term, /^(Implemented|Achieved|Yes)\b/, `${id} ${c.id} ${c.word}`);
    }
  }
  const m2 = build(stateOf({ frameworks: ['pci', 'e8', 'ce'] }));
  for (const c of Object.values(m2.locked.controls)) {
    assert.ok(!('suggested' in c), c.key);
    assert.doesNotMatch(JSON.stringify(c), /In Place|Not in Place|Effective|Ineffective|Compliant/, c.key);
  }
});

// ---------- S9 ----------
test('S9: E8 strategy view: 8 rows, overall line capped by the weakest, only the three qualified forms, never "achieved"', () => {
  const FORMS = /^(ML1 not met on Liongard evidence|ML1 not demonstrated|ML1 indicated \(not assessed under ASD's process\))$/;
  const OVERALL = /^Maturity Level One (not met on Liongard evidence|not demonstrated|indicated \(not assessed under ASD's process\))$/;
  for (const scenario of ['northwind', 'empty-env', 'mfa-46-of-47', 'all-errored', 'stale-91d']) {
    const m = build(stateOf({ frameworks: ['e8'] }), { scenario });
    const s = fw(m, 'e8').strategy;
    assert.equal(s.rows.length, 8, scenario);
    assert.equal(s.target, 'Maturity Level One');
    for (const r of s.rows) { assert.match(r.indicative, FORMS); assert.equal(m.locked.controls[r.key].indicative, r.indicative); }
    assert.match(s.overall, OVERALL);
    if (s.rows.some(r => r.level === 'notMet')) assert.equal(s.overall, 'Maturity Level One not met on Liongard evidence', scenario);
    else assert.equal(s.overall, 'Maturity Level One not demonstrated', scenario);
    assert.deepEqual(sec(m, 'results').rows[0].strategy, s);
    // Nothing the model says (pack lint patterns aside: they exist to catch the word) contains "achieved".
    const L = clone(m.locked);
    for (const f of L.frameworks) delete f.report.lint;
    assert.doesNotMatch(JSON.stringify({ L, sections: m.sections }), /achieved/i, scenario);
  }
  assert.equal(build(stateOf({ frameworks: ['e8'] }), { scenario: 'empty-env' }).locked.frameworks[0].strategy.overall, 'Maturity Level One not demonstrated');
  assert.equal(build(stateOf({ frameworks: ['e8'] }), { scenario: 'mfa-46-of-47' }).locked.frameworks[0].strategy.overall, 'Maturity Level One not met on Liongard evidence');
});

test('S9: an attested strategy shows evidence type "Client statement"; "indicated" needs a PASS on a full row', () => {
  const key = ckey('e8', 'E8-AC');
  const st = stateOf({ frameworks: ['e8'] }, [{ op: 'attest', controlKey: key, who: 'Dana Client', role: 'IT lead', document: 'Policy v2', date: '2026-11-01' }]);
  const m = build(st);
  assert.match(m.locked.controls[key].word, /^ATTESTED/);
  assert.equal(fw(m, 'e8').strategy.rows.find(r => r.key === key).evidenceType, 'Client statement');
  assert.equal(m.locked.controls[key].indicative, 'ML1 not demonstrated');
  // The rule, on a hand-made locked layer: all PASS on full rows → indicated; one attested → not demonstrated; one FAIL
  // or RISK ACCEPTED → not met.
  const mk = rows => ({ controls: Object.fromEntries(rows.map((r, i) => [`k${i}`, { key: `k${i}`, ...r }])) });
  const run = rows => { const L = mk(rows); return MODEL.strategyOf(L, {}, Object.keys(L.controls)); };
  assert.equal(run([{ status: 'pass', rating: 'full' }, { status: 'pass', rating: 'full' }]).overall, 'Maturity Level One indicated (not assessed under ASD\'s process)');
  assert.equal(run([{ status: 'pass', rating: 'partial' }]).overall, 'Maturity Level One not demonstrated');
  assert.equal(run([{ status: 'pass', rating: 'full' }, { status: 'attested', rating: 'attest' }]).overall, 'Maturity Level One not demonstrated');
  assert.equal(run([{ status: 'pass', rating: 'full' }, { status: 'risk', rating: 'partial' }]).overall, 'Maturity Level One not met on Liongard evidence');
});

// ---------- S12 ----------
test('S12: in a CE-primary report the checks behind a FAIL or IN PART autoFail row lead Key findings', () => {
  const m = build(stateOf({ frameworks: ['ce', 'gdpr32', 'pci'], primary: 'ce' }));
  const list = sec(m, 'findings').checks;
  const af = list.filter(f => f.autoFail);
  assert.ok(af.length > 0);
  assert.deepEqual(list.slice(0, af.length).map(f => f.key), af.map(f => f.key), 'autoFail findings first');
  for (const f of af) {
    for (const k of f.autoFail) {
      const c = m.locked.controls[k];
      assert.equal(c.autoFail, true);
      assert.ok(['fail', 'partial', 'inpart', 'risk'].includes(c.status), `${k} ${c.word}`);
      assert.ok(c.checks.includes(f.key));
      assert.equal(c.autoFailText, MODEL.TEXT.autoFail);
    }
  }
  assert.ok(af.some(f => f.autoFail.includes(ckey('ce', 'A7.R4'))), 'A7.R4 carries the marker');
  assert.doesNotMatch(JSON.stringify(m), /you will fail/i);
  // Another primary (no autoFail rows): plan order, no flag.
  const g = build(stateOf({ frameworks: ['gdpr32', 'ce', 'pci'], primary: 'gdpr32' }));
  assert.ok(sec(g, 'findings').checks.every(f => !('autoFail' in f)));
  assert.deepEqual(sec(g, 'findings').checks.map(f => f.key), MODEL.findingsOf(g.locked).map(f => f.key));
});

// ---------- S15 ----------
test('S15: evidence index EV-nn; every control with a Liongard result cites an EV ref in the index; attested rows say Client statement', () => {
  for (const edition of ['client', 'technical']) {
    const key = ckey('ce', 'A2.R2');
    const st = stateOf({ frameworks: ['ce', 'pci', 'iso', 'e8'], primary: 'ce', edition }, [{ op: 'attest', controlKey: key, who: 'Dana Client', role: 'IT lead', document: 'Scope list', date: '2026-11-01' }]);
    const m = build(st);
    const idx = m.locked.evidenceIndex;
    assert.ok(idx.length > 0);
    idx.forEach((x, i) => {
      assert.equal(x.ref, `EV-${String(i + 1).padStart(2, '0')}`);
      assert.match(x.line, new RegExp(`^${x.ref} .+, (data as of \\d{4}-\\d{2}-\\d{2}|no data collected), \\d+ systems?$`));
    });
    assert.deepEqual(sec(m, 'appendix-sources').index, idx);
    const refs = new Set(idx.map(x => x.ref));
    for (const c of Object.values(m.locked.controls)) {
      if (['pass', 'partial', 'inpart', 'fail', 'risk'].includes(c.status)) {
        assert.equal(c.evidenceType, 'Configuration read (automated)', c.key);
        assert.ok(c.evRefs.length >= 1, `${c.key} cites an EV ref`);
      }
      for (const r of c.evRefs) assert.ok(refs.has(r), `${c.key} ${r}`);
      if (c.status === 'attested' || c.status === 'recorded') { assert.equal(c.evidenceType, 'Client statement'); assert.deepEqual(c.evRefs, []); }
      if (c.noEvidence) assert.equal(c.evidenceType, 'No current evidence');
    }
    assert.equal(m.locked.controls[key].evidenceType, 'Client statement');
    assert.equal(m.locked.basis.sampling, 'No sampling: Liongard read every item it could see; items not read are counted beside each result.');
    // The index never names a system (client edition included).
    const s = snap('northwind');
    for (const src of s.sources) assert.ok(!JSON.stringify(idx).includes(src.name), src.name);
  }
});

// ---------- S17 ----------
test('S17: "Where the evidence shows controls working" is locked, lists only PASS checks, and has an empty state', () => {
  assert.equal(EDITS.SECTION.working.locked, true);
  const m = build(stateOf({ frameworks: ['ce', 'gdpr32', 'cis-ig1'] }));
  const w = sec(m, 'working');
  assert.equal(w.on, true);
  assert.equal(w.title, 'Where the evidence shows controls working');
  assert.equal(w.line, 'At the time of collection and based on the evidence Liongard read.');
  assert.ok(w.checks.length > 0);
  for (const c of w.checks) {
    assert.equal(m.locked.checks[c.key].status, 'pass', c.key);
    assert.match(c.word, /^PASS/);
    assert.deepEqual(c.controls, m.locked.checks[c.key].controls);
  }
  const passing = Object.values(m.locked.checks).filter(c => c.key !== 'evidence' && !c.unread && c.status === 'pass').map(c => c.key).sort();
  assert.deepEqual(w.checks.map(c => c.key).sort(), passing);
  const empty = sec(build(stateOf({ frameworks: ['ce'] }), { scenario: 'empty-env' }), 'working');
  assert.deepEqual(empty.checks, []);
  assert.equal(empty.empty, 'No check passed in full on this evidence.');
  assert.throws(() => stateOf({}, [{ op: 'section', id: 'working', on: false }]), /can't be switched off/);
  // A draft saved before the section existed still gets it.
  const st = stateOf({ frameworks: ['ce'] });
  st.draft.sections = st.draft.sections.filter(s => s.id !== 'working');
  assert.ok(sec(build(st), 'working').on);
});

// ---------- S19 ----------
test('S19: recommendations take retestOn, resources and delivery (validated); the model labels delivery', () => {
  const rec = { title: 'Roll out MFA', text: 'Enrol everyone', priority: 'P1', effort: 'M', quarter: '2027 Q1', owner: 'Contoso IT', checks: ['mfa'],
    retestOn: '2027-02-15', resources: 'Two engineer days; Entra ID P1 licences', delivery: 'external' };
  const st = stateOf({ frameworks: ['ce'] }, [{ op: 'recommendation', recommendation: rec }]);
  const r = st.draft.recommendations[0];
  assert.equal(r.retestOn, '2027-02-15');
  assert.equal(r.resources, rec.resources);
  assert.equal(r.delivery, 'external');
  const m = build(st);
  assert.equal(m.recommendations[0].deliveryLabel, 'External (MSP)');
  assert.equal(m.recommendations[0].retestOn, '2027-02-15');
  assert.throws(() => stateOf({}, [{ op: 'recommendation', recommendation: { ...rec, delivery: 'vendor' } }]), /Delivery must be one of: internal, external/);
  assert.throws(() => stateOf({}, [{ op: 'recommendation', recommendation: { ...rec, retestOn: '2027-02-30' } }]), /Retest date is not a real date/);
  assert.throws(() => stateOf({}, [{ op: 'recommendation', recommendation: { ...rec, resources: 'x'.repeat(EDITS.MAX_RESOURCES + 1) } }]), /Resources is too long/);
  // Optional: none given, no keys (older records read the same).
  const plain = stateOf({}, [{ op: 'recommendation', recommendation: { title: 'Plain' } }]).draft.recommendations[0];
  for (const k of ['retestOn', 'resources', 'delivery']) assert.ok(!(k in plain), k);
  // An MSP recommendation never changes a status (GR-1).
  assert.deepEqual(m.locked.facts, build(stateOf({ frameworks: ['ce'] })).locked.facts);
});

test('S19: in a CE-primary report a check CE does not cite (backup) is an advisory note; CE checks are not', () => {
  const s = clone(snap('northwind'));
  const b = s.checks.find(c => c.key === 'backup');
  Object.assign(b, { status: 'fail', noEvidence: null });
  b.pop = { inScope: 4, evaluated: 4, passing: 2, unit: 'backup systems reporting' };
  const m = build(stateOf({ frameworks: ['ce', 'gdpr32'], primary: 'ce' }, [{ op: 'recommendation', recommendation: { title: 'Fix backups', checks: ['backup'] } }]), { snapshot: s });
  const r = sec(m, 'recommendations');
  assert.equal(r.advisoryLabel, 'Advisory note (not a Cyber Essentials v3.3 requirement)');
  const ceChecks = new Set(fw(m, 'ce').controls.flatMap(k => m.locked.controls[k].checks));
  const backup = r.groups.find(g => g.check === 'backup');
  assert.ok(backup && backup.advisory, 'backup is advisory');
  for (const g of r.groups) assert.equal(!!g.advisory, !ceChecks.has(g.check), g.check);
  assert.equal(m.recommendations[0].advisory, true);
  // Status untouched: still a FAIL finding.
  assert.equal(m.locked.checks.backup.status, 'fail');
});

// ---------- CSV (S4, S10, S11, S19) ----------
test('CSV S4: the gap CSV has Reference and Badge columns, filled from xref and badge', () => {
  const m = build(stateOf({ frameworks: ['ce', 'hipaa'], primary: 'ce' }));
  const rows = parse(CSV.gapCsv(m));
  const head = rows[0];
  assert.deepEqual(head, CSV.GAP_HEAD);
  const [ref, badge, ctl, name] = ['Reference', 'Badge', 'Control', 'Framework'].map(h => head.indexOf(h));
  assert.ok(ref > 0 && badge > 0);
  const body = rows.slice(1);
  for (const r of body) {
    const f = m.locked.frameworks.find(x => x.name === r[name]);
    const c = m.locked.controls[ckey(f.id, r[ctl])];
    assert.equal(r[ref], c.xref || '', c.key);
    assert.equal(r[badge], c.badge || '', c.key);
  }
  assert.ok(body.some(r => /Danzell v16/.test(r[ref])));
  assert.ok(body.some(r => ['R', 'A', 'Standard'].includes(r[badge])));
});

test('CSV S10/S11: ISO adds Applicable, Justification, Owner, Last reviewed; CSF adds Priority, Goals; all blank; IDs print A.', () => {
  const iso = parse(CSV.gapCsv(build(stateOf({ frameworks: ['iso', 'csf'] }))));
  assert.deepEqual(iso[0], [...CSV.GAP_HEAD, 'Applicable', 'Justification', 'Owner', 'Last reviewed', 'Priority', 'Goals']);
  for (const r of iso.slice(1)) {
    assert.equal(r.length, iso[0].length);
    assert.deepEqual(r.slice(CSV.GAP_HEAD.length), ['', '', '', '', '', '']);
  }
  assert.ok(iso.slice(1).filter(r => r[3] === 'ISO/IEC 27001:2022 Annex A').every(r => /^A\.\d/.test(r[5])), 'ISO IDs print A.');
  const ce = parse(CSV.gapCsv(build(stateOf({ frameworks: ['ce'] }))));
  assert.deepEqual(ce[0], CSV.GAP_HEAD, 'no client columns without a soa or profile view');
  const csf = parse(CSV.gapCsv(build(stateOf({ frameworks: ['csf'] }))));
  assert.deepEqual(csf[0].slice(CSV.GAP_HEAD.length), ['Priority', 'Goals']);
});

test('CSV S19: the remediation CSV has Requirement and Delivery columns', () => {
  const st = stateOf({ frameworks: ['pci', 'ce'], primary: 'pci' }, [
    { op: 'recommendation', recommendation: { title: 'Roll out MFA', checks: ['mfa'], delivery: 'external' } },
    { op: 'recommendation', recommendation: { title: 'Write a policy', delivery: 'internal' } },
  ]);
  const m = build(st);
  const rows = parse(CSV.remediationCsv(m));
  assert.deepEqual(rows[0], CSV.REMEDIATION_HEAD);
  const [req, del, type, ref, by] = ['Requirement', 'Delivery', 'Type', 'Reference', 'Raised by'].map(h => rows[0].indexOf(h));
  const mfa = rows.find(r => r[type] === 'Liongard check' && r[ref] === 'mfa' && /^Recommendation from/.test(r[by]));
  assert.equal(mfa[del], 'External (MSP)');
  assert.match(mfa[req], /(^|; )pci 8(;|$)/);
  assert.match(mfa[req], /(^|; )ce A7(;|$)/);
  const other = rows.find(r => r[type] === 'MSP recommendation');
  assert.equal(other[del], 'Internal (client team)');
  const plain = rows.find(r => r[type] === 'Liongard check' && r[by] === 'Liongard');
  assert.equal(plain[del], '');
  assert.ok(plain[req].length > 0);
});

// ---------- Model support for the render package (S8, S10, S11) ----------
test('S8/S10/S11 data: PCI principal rows with sub-requirements, grid counts, ISO group lines, CSF check ratings', () => {
  const m = build(stateOf({ frameworks: ['pci', 'iso', 'csf'] }));
  const grid = fw(m, 'pci').grid;
  assert.equal(grid.heading, 'Our statuses, not PCI DSS findings');
  assert.equal(grid.rows.length, 12);
  assert.deepEqual(grid.rows.map(r => r.group), ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12']);
  assert.ok(grid.rows.every(r => r.superGroup && /^Goal [1-6] · /.test(r.superGroup)));
  const p8 = m.locked.controls[ckey('pci', '8')];
  assert.ok(p8.subRows.length > 0 && p8.principalText === 'see sub-requirements');
  for (const r of grid.rows) {
    const rows = fw(m, 'pci').controls.map(k => m.locked.controls[k]).filter(c => String(c.group) === r.group && !c.subRows);
    assert.equal(r.rows, rows.length, r.group);
    assert.equal(Object.values(r.counts).reduce((a, b) => a + b, 0), rows.length, r.group);
  }
  const iso = sec(m, 'controls').frameworks.find(f => f.packId === 'iso');
  assert.equal(iso.view, 'soa');
  for (const g of iso.groups) assert.match(g.line, /^\d+ of \d+ controls with technical evidence$/);
  for (const c of ctls(m, 'iso')) assert.equal(c.displayId, `A.${c.id}`);
  for (const c of ctls(m, 'csf')) if (c.checkRating) { assert.match(c.checkRating.text, /^(\d+ of \d+ checks with current evidence passing|No current evidence)$/); assert.doesNotMatch(c.checkRating.text, /%/); }
  assert.deepEqual(MODEL.CLIENT_COLUMNS.soa, ['Applicable', 'Justification', 'Owner', 'Last reviewed']);
  assert.deepEqual(MODEL.CLIENT_COLUMNS.profile, ['Priority', 'Goals']);
});

test('framework-native data never moves a status or a count (GR-1) and the client edition names nobody', () => {
  const st = stateOf({ frameworks: ['ce', 'pci', 'e8', 'iso'], primary: 'ce' });
  const a = build(st);
  const b = buildWith(bare(), st);
  assert.deepEqual(a.locked.facts, b.locked.facts);
  const s = snap('northwind');
  const names = new Set();
  for (const c of s.checks) for (const it of c.items || []) if (it.t && String(it.t).length > 3) names.add(String(it.t));
  for (const src of s.sources) if (src.name && src.name.length > 3) names.add(src.name);
  const out = JSON.stringify({ idx: a.locked.evidenceIndex, working: sec(a, 'working'), vocab: a.locked.basis.vocab, fw: a.locked.frameworks.map(f => [f.strategy, f.grid]) });
  for (const n of names) assert.ok(!out.includes(n), n);
  // Pure: the same inputs give the same model.
  assert.equal(MODEL.modelHash(build(st)), MODEL.modelHash(a));
  void ids;
});
