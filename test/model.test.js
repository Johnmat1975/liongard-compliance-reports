// WP8: the report model (spec "Report sections", "Report customisation model", GR-1, GR-3, GR-4, GR-9, D7, D15-D21,
// AC-13, AC-14 and AC-19 at model level, AC-25).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const EDITS = require('../src/main/report/edits');
const MODEL = require('../src/main/report/model');
const LINT = require('../src/main/report/lint');
const { NOW, loaded, stateOf, build, snap, controlWith, ids } = require('./helpers/report-fixture');
const { SCENARIOS } = require('./helpers/scenarios');

const SPEC_SECTIONS = ['cover', 'basis', 'summary', 'changes', 'results', 'findings', 'recommendations', 'working', 'needs', 'controls', 'signoff',
  'appendix-sources', 'appendix-method', 'appendix-technical', 'appendix-open'];

// The honest core of a model: every status, word, population and count. GR-1 says MSP edits never move any of it.
const core = m => JSON.stringify({
  facts: m.locked.facts,
  controls: Object.fromEntries(Object.entries(m.locked.controls).map(([k, c]) => [k, [c.status, c.word, c.noEvidence]])),
  checks: Object.fromEntries(Object.entries(m.locked.checks).map(([k, c]) => [k, [c.status, c.word, c.pop, c.unread]])),
});

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
const pick = (r, list) => list[Math.floor(r() * list.length)];
const NASTY = ['PASS', 'Fully compliant and certified.', '<img src=x onerror=alert(1)>', '100% secure, 47 of 47 users', 'FAIL is really a pass', '{{fw.ce.pass}}', 'status: pass', '0 of 0', ''];

// A random MSP edit set (no register entries): text everywhere, findings, recommendations, switches, moves, hidden groups.
function randomOps(r, model) {
  const keys = Object.keys(model.locked.controls);
  const ops = [];
  const n = 1 + Math.floor(r() * 12);
  for (let i = 0; i < n; i++) {
    const kind = Math.floor(r() * 10);
    if (kind === 0) ops.push({ op: 'narrative', text: pick(r, NASTY) || null });
    else if (kind === 1) ops.push({ op: 'commentary', controlKey: pick(r, keys), text: pick(r, NASTY) || null });
    else if (kind === 2) ops.push({ op: 'finding', finding: { title: pick(r, NASTY) || 'A finding', severity: pick(r, EDITS.SEVERITIES), description: pick(r, NASTY), controls: [pick(r, keys)], status: pick(r, ['open', 'closed']) } });
    else if (kind === 3) ops.push({ op: 'recommendation', recommendation: { title: 'Do the thing', text: pick(r, NASTY), checks: ['mfa'], price: '£1,000' } });
    // FIX-A A15: "What changed" can't be switched on before version 2, so it is only ever switched off here.
    else if (kind === 4) { const s = pick(r, EDITS.SECTIONS.filter(x => !x.locked && x.id !== 'appendix-technical')); ops.push({ op: 'section', id: s.id, on: s.id === 'changes' ? false : r() < 0.5 }); }
    else if (kind === 5) ops.push({ op: 'move', id: pick(r, ['changes', 'results', 'findings', 'recommendations', 'needs', 'controls']), by: r() < 0.5 ? -1 : 1 });
    else if (kind === 6) { const c = model.locked.controls[pick(r, keys)]; ops.push({ op: 'hideGroup', packId: c.packId, group: c.group, reason: pick(r, NASTY) || 'Out of scope' }); }
    else if (kind === 7) ops.push({ op: 'meta', template: pick(r, ['qbr', 'auditor']), edition: pick(r, ['client', 'technical']), period: 'Q4 2026' });
    else if (kind === 8) ops.push({ op: 'signoff', preparedBy: { name: 'Pat Preparer', role: 'vCIO' }, reviewedBy: { name: pick(r, ['Pat Preparer', 'Rae Reviewer']) } });
    else ops.push({ op: 'meta', title: pick(r, NASTY) || 'Title', classification: pick(r, NASTY) });
  }
  return ops;
}

test('the model has every section in the spec order, cover and basis first, locked sections always on (D15)', () => {
  const m = build(stateOf({ edition: 'technical' }));
  assert.deepEqual(m.sections.map(s => s.id), SPEC_SECTIONS);
  assert.deepEqual(EDITS.SECTION_IDS, SPEC_SECTIONS);
  for (const id of ['cover', 'basis', 'results', 'controls', 'appendix-sources', 'appendix-method']) {
    assert.equal(m.sections.find(s => s.id === id).on, true, id);
    assert.throws(() => stateOf({}, [{ op: 'section', id, on: false }]), /can't be switched off/);
  }
  const cover = m.sections[0];
  assert.match(cover.notCertification, /^Not a certification\./);
  assert.equal(cover.frameworks.length, 3);
  // Must-fix report-content: "tests part of", never "evidences" (no pack row is rated full).
  for (const f of cover.frameworks) assert.match(f.coverage.line, /^Liongard (tests part of|has current evidence for none of) \d+ \w+/);
  assert.match(m.provenance.line, /^Technical evidence from Liongard, collected \d{4}-\d{2}-\d{2}–\d{4}-\d{2}-\d{2}$/);
  assert.equal(m.locked.basis.provenance, m.provenance.line);
  assert.match(m.locked.basis.statement, /not a certification, audit opinion, Report on Compliance, SOC report or attestation of compliance/);
  assert.match(m.locked.basis.recency.text, /30 days.*90 days/);
  // "What changed" only when a prior issued version exists.
  assert.equal(m.sections.find(s => s.id === 'changes').on, false);
  // Body sections move only among themselves; front and appendix stay put.
  assert.throws(() => stateOf({}, [{ op: 'move', id: 'cover', by: 1 }]), /stays where it is/);
  const moved = build(stateOf({}, [{ op: 'move', id: 'controls', by: -1 }, { op: 'move', id: 'results', by: -1 }]));
  assert.deepEqual(moved.sections.slice(0, 3).map(s => s.id), ['cover', 'basis', 'summary']);
  assert.ok(moved.sections.findIndex(s => s.id === 'controls') < moved.sections.findIndex(s => s.id === 'needs'));
});

test('locked evidence: sections refer to locked facts; the results table and cover use the same numbers (AC-12)', () => {
  const m = build(stateOf());
  const results = m.sections.find(s => s.id === 'results');
  for (const row of results.rows) {
    const f = n => MODEL.fact(m, row.refs[n]);
    assert.equal(f('total'), f('evidenced') + f('attested') + f('recorded') + f('awaiting') + f('expired') + f('na'), row.packId);
    assert.equal(f('evidenced'), f('pass') + f('part') + f('fail'), row.packId);
    const cov = m.sections[0].frameworks.find(x => x.packId === row.packId).coverage;
    assert.equal(f('evidenced') ? cov.line.startsWith(`Liongard tests part of ${f('evidenced')} of ${f('total')}`) : cov.line.startsWith(`Liongard has current evidence for none of the ${f('total')}`), true);
  }
  // No single compliance percentage anywhere in the locked layer (GR-5, D2).
  assert.ok(!Object.keys(m.locked.facts).some(k => /score|percent|posture/i.test(k)));
});

test('AC-13 / GR-1: 1,000 random MSP edit sets leave every status, word, population and count byte-identical', () => {
  const base = build(stateOf());
  const want = core(base);
  const r = rng(20261130);
  let builds = 0;
  for (let i = 0; i < 1000; i++) {
    let st;
    try { st = stateOf({}, randomOps(r, base)); } catch (e) { assert.fail(`edit set ${i} refused: ${e.message}`); }
    const m = build(st, { purpose: i % 2 ? 'export' : 'preview' });
    assert.equal(core(m), want, `edit set ${i}`);
    builds++;
  }
  assert.equal(builds, 1000);
});

test('GR-1 / GR-3: attestations and accepted risks are the only overlays; pass and evidenced counts never move', () => {
  const base = build(stateOf());
  const r = rng(7);
  const keys = Object.keys(base.locked.controls);
  for (let i = 0; i < 200; i++) {
    const ops = [];
    for (const k of keys) {
      const x = r();
      const row = EDITS.findControl(loaded, k).row;
      if (x < 0.3 && !row.assessorTest) ops.push({ op: 'attest', controlKey: k, who: 'Jo Client', role: 'Director', document: 'Policy v1', date: pick(r, ['2025-06-01', '2026-01-15', '2026-11-01']) });
      else if (x < 0.5 && ['full', 'partial'].includes(row.rating)) ops.push({ op: 'risk', controlKey: k, approver: 'Jo Client', reason: 'Budget', until: pick(r, ['2027-01-01', '2026-12-01']) });
    }
    if (r() < 0.5) ops.push({ op: 'governance', lcc: pick(r, ['LCC-GV-01', 'LCC-GV-03', 'LCC-GV-12', 'LCC-GV-11']), answer: pick(r, ['yes', 'partly', 'no']), who: 'Jo', date: '2026-10-01' });
    const m = build(stateOf({}, ops));
    // An accepted risk on an IN PART control counts it with the fails (the vendored rule: fail includes risk), so
    // part and fail may trade places; evidenced, pass and part + fail never move.
    const F = (mm, fw, n) => mm.locked.facts[`fw.${fw.id}.${n}`];
    for (const fw of base.locked.frameworks) {
      for (const n of ['evidenced', 'pass', 'total']) assert.equal(F(m, fw, n), F(base, fw, n), `${i} ${fw.id} ${n}`);
      assert.equal(F(m, fw, 'part') + F(m, fw, 'fail'), F(base, fw, 'part') + F(base, fw, 'fail'), `${i} ${fw.id} part+fail`);
      assert.ok(F(m, fw, 'fail') >= F(base, fw, 'fail'), `${i} ${fw.id} an overlay never lowers the fail count`);
    }
    for (const [k, c] of Object.entries(m.locked.checks)) assert.equal(c.status, base.locked.checks[k].status, k);
    for (const [k, c] of Object.entries(m.locked.controls)) {
      const was = base.locked.controls[k].status;
      if (c.status === was) continue;
      const ok = (['awaiting', 'na'].includes(was) && ['attested', 'expired'].includes(c.status)) || (['fail', 'partial'].includes(was) && c.status === 'risk');
      assert.ok(ok, `${k}: ${was} → ${c.status}`);
      assert.notEqual(c.word, 'PASS');
    }
  }
});

test('attestation: ATTESTED, never a pass; expires 12 months after its date, measured from the report clock (GR-3, D19)', () => {
  const m0 = build(stateOf());
  const awaiting = controlWith(m0, ['awaiting'], ['ce']);
  const st = stateOf({}, [{ op: 'attest', controlKey: awaiting.key, who: 'Jo Client', role: 'IT lead', document: 'Scope v2', date: '2026-06-01' }]);
  const m = build(st);
  const c = m.locked.controls[awaiting.key];
  assert.equal(c.word, 'ATTESTED');
  assert.equal(c.mark.label, 'Attested by Jo Client');
  assert.equal(c.mark.until, '2027-06-01');
  assert.equal(m.locked.facts['fw.ce.pass'], m0.locked.facts['fw.ce.pass']);
  assert.equal(m.locked.facts['fw.ce.evidenced'], m0.locked.facts['fw.ce.evidenced']);
  // The same register a year and a bit later: AWAITING ATTESTATION, flagged for pre-flight.
  const later = build(st, { clock: '2027-07-01T09:00:00.000Z' });
  assert.equal(later.locked.controls[awaiting.key].word, 'AWAITING ATTESTATION');
  assert.ok(later.issues.expiredAttestations.includes(awaiting.key));
  // Longer than 12 months is refused; CE+ assessor tests can't be attested.
  assert.throws(() => stateOf({}, [{ op: 'attest', controlKey: awaiting.key, who: 'Jo', date: '2026-06-01', expires: '2027-06-02' }]), /at most 12 months/);
  assert.throws(() => stateOf({ frameworks: ['ce-plus'] }, [{ op: 'attest', controlKey: 'c:CEPLUS:TC1', who: 'Jo', date: '2026-06-01' }]), /Certification Body/);
  // Liongard evidence wins: an attestation on an evidenced control is shown superseded and changes nothing.
  const failing = controlWith(m0, ['fail'], ['ce']);
  const sup = build(stateOf({}, [{ op: 'attest', controlKey: failing.key, who: 'Jo', date: '2026-06-01' }])).locked.controls[failing.key];
  assert.equal(sup.status, 'fail');
  assert.equal(sup.mark.superseded, true);
});

test('accepted risk keeps FAIL in the fail total, prints RISK ACCEPTED, and falls back to FAIL once expired (D19)', () => {
  const m0 = build(stateOf());
  const failing = controlWith(m0, ['fail'], ['ce']);
  const st = stateOf({}, [{ op: 'risk', controlKey: failing.key, approver: 'Jo Client', reason: 'Replacing the firewall in Q1', until: '2027-03-31', compensating: 'Monitoring' }]);
  const m = build(st);
  assert.equal(m.locked.controls[failing.key].word, 'RISK ACCEPTED');
  assert.equal(m.locked.facts['fw.ce.fail'], m0.locked.facts['fw.ce.fail']);
  assert.equal(m.locked.facts['fw.ce.risk'], m0.locked.facts['fw.ce.risk'] + 1);
  const later = build(st, { clock: '2027-04-02T00:00:00.000Z' });
  assert.equal(later.locked.controls[failing.key].word.startsWith('FAIL'), true);
  assert.ok(later.issues.expiredRisks.includes(failing.key));
  const attestOnly = controlWith(m0, ['awaiting'], ['ce']);
  assert.throws(() => stateOf({}, [{ op: 'risk', controlKey: attestOnly.key, approver: 'Jo', reason: 'x', until: '2027-01-01' }]), /Only a control Liongard tests/);
  assert.throws(() => stateOf({}, [{ op: 'risk', controlKey: failing.key, approver: 'Jo', reason: 'x', until: '2026-01-01' }]), /future/);
});

test('governance answered once attests every citing control in every framework, never a technical pass (D5)', () => {
  // FIX-A A4: GDPR Art 33 cites GV-12 and GV-03, so it needs both; Art 34 cites GV-12 only.
  const gv = (lcc, extra = {}) => ({ op: 'governance', lcc, answer: 'yes', who: 'Jo Client', role: 'DPO', document: 'Breach procedure v3', date: '2026-09-01', ...extra });
  const m = build(stateOf({}, [gv('LCC-GV-12'), gv('LCC-GV-03')]));
  for (const k of ['c:GDPR32:33', 'c:GDPR32:34']) assert.equal(m.locked.controls[k].word, 'ATTESTED', k);
  assert.equal(m.locked.controls['c:GDPR32:34'].mark.via, 'LCC-GV-12');
  assert.equal(m.locked.controls['c:GDPR32:33'].mark.via, 'LCC-GV-03, LCC-GV-12');
  const partly = build(stateOf({}, [{ op: 'governance', lcc: 'LCC-GV-12', answer: 'partly', who: 'Jo', date: '2026-09-01' }]));
  assert.equal(partly.locked.controls['c:GDPR32:34'].word, 'AWAITING ATTESTATION');
  // Unanswered governance shows under "What we need from you".
  const needs = build(stateOf()).sections.find(s => s.id === 'needs');
  assert.ok(needs.governance.some(g => g.lcc === 'LCC-GV-12' && g.packs.includes('gdpr32')));
  assert.ok(!build(stateOf({}, [{ op: 'governance', lcc: 'LCC-GV-12', answer: 'yes', who: 'Jo', date: '2026-09-01' }])).sections.find(s => s.id === 'needs').governance.some(g => g.lcc === 'LCC-GV-12'));
});

test('AC-14 (model): every control of every chosen framework is placed exactly once, whatever the switches and hidden groups', () => {
  const base = build(stateOf());
  const all = Object.keys(base.locked.controls).sort();
  const r = rng(99);
  for (let i = 0; i < 300; i++) {
    const m = build(stateOf({}, randomOps(r, base)));
    const p = MODEL.placements(m);
    assert.deepEqual(p.map(x => x[0]).sort(), all, `edit set ${i}`);
    // A hidden failing or in-part control is an open finding, never an exclusion.
    for (const [k, where] of p) if (where === 'excluded') assert.ok(!['fail', 'risk', 'partial', 'inpart'].includes(m.locked.controls[k].status), k);
  }
  // Every framework pack's whole control list is in the model.
  for (const id of ['ce', 'gdpr32', 'cis-ig1']) for (const row of loaded.packs[id].controls) assert.ok(base.locked.controls[`c:${loaded.packs[id].key}:${row.id}`], `${id} ${row.id}`);
  const hidden = build(stateOf({}, [{ op: 'hideGroup', packId: 'ce', group: 'A4', reason: 'Managed by the landlord' }]));
  const d = hidden.sections.find(s => s.id === 'appendix-open');
  assert.equal(d.on, true);
  assert.equal(d.locked, true);
  assert.ok(d.open.length + d.excluded.length >= loaded.packs.ce.controls.filter(c => c.group === 'A4').length);
  for (const x of d.excluded) assert.equal(x.reason, 'Managed by the landlord');
});

test('AC-19 (model): the build is deterministic, survives a JSON round trip, and an issued draft refuses every edit', () => {
  const st = stateOf({}, [{ op: 'narrative', text: 'Our view: good progress.' }]);
  const a = build(st), b = build(st);
  assert.equal(MODEL.modelHash(a), MODEL.modelHash(b));
  assert.equal(MODEL.modelHash(JSON.parse(JSON.stringify(a))), MODEL.modelHash(a));
  const issued = { draft: { ...st.draft, state: 'issued' }, register: st.register };
  assert.throws(() => EDITS.apply(issued, { op: 'narrative', text: 'changed' }, { clock: NOW, loaded }), /issued and read-only/);
  assert.equal(build(issued).meta.draft, false);
  assert.equal(a.meta.draft, true);
  // A correction is version n+1 with a reason.
  const v2 = EDITS.correction(issued.draft, { reason: 'Wrong client name', clock: NOW });
  assert.equal(v2.version, 2);
  assert.deepEqual(v2.supersedes, { version: 1, reason: 'Wrong client name' });
  assert.equal(v2.state, 'draft');
  assert.throws(() => EDITS.correction(issued.draft, { reason: '', clock: NOW }), /Reason/);
});

test('MSP blocks are labelled with origin and author; the starter summary is rule-written from locked values (D20)', () => {
  const m0 = build(stateOf());
  assert.equal(m0.blocks.narrative.origin, 'template');
  assert.match(m0.blocks.narrative.label, /Starter summary/);
  assert.match(m0.blocks.narrative.text, /technical checks Liongard could read pass/);
  assert.match(m0.blocks.narrative.text, /Policies, people and process still need an assessor\.$/);
  assert.doesNotMatch(m0.blocks.narrative.text, /posture|out of 10|%/);
  // Every number in the starter is a locked value.
  const nums = [...m0.blocks.narrative.text.matchAll(/\b\d+\b/g)].map(x => +x[0]);
  const facts = new Set(Object.values(m0.locked.facts).filter(v => typeof v === 'number'));
  for (const n of nums) assert.ok(facts.has(n) || /\d/.test(m0.locked.frameworks.map(f => f.name).join(' ')), `${n}`);
  const fail = controlWith(m0, ['fail'], ['ce']);
  const m = build(stateOf({}, [
    { op: 'narrative', text: 'Strong quarter.' },
    { op: 'commentary', controlKey: fail.key, text: 'Rollout booked for January.' },
    { op: 'finding', finding: { title: 'Shared admin account', severity: 'high', controls: [fail.key] } },
  ]));
  assert.equal(m.blocks.narrative.origin, 'msp');
  assert.equal(m.blocks.narrative.label, 'Summary from Contoso IT');
  assert.equal(m.blocks.narrative.author, 'Pat Preparer');
  const com = m.blocks[m.locked.controls[fail.key].commentary];
  assert.equal(com.label, 'Commentary from Contoso IT');
  assert.equal(com.controlKey, fail.key);
  assert.match(com.at, /^2026-11-30T10:00:00/);
  assert.equal(m.findings[0].label, 'Finding raised by Contoso IT');
  assert.equal(m.findings[0].origin, 'msp');
  assert.ok(m.sections.find(s => s.id === 'findings').msp.includes(m.findings[0].id));
  // The commentary sits beside the result: the control's status is unchanged.
  assert.equal(m.locked.controls[fail.key].status, 'fail');
  // A starter is never linted (all its numbers are locked); MSP text is.
  assert.equal(LINT.lint(m0).warnings.length, 0);
});

test('key findings and recommendations list each failing check once, with the controls it hits (D21)', () => {
  const m = build(stateOf());
  const f = m.sections.find(s => s.id === 'findings');
  const keys = f.checks.map(c => c.key);
  assert.equal(new Set(keys).size, keys.length);
  const mfa = f.checks.find(c => c.key === 'mfa');
  assert.ok(mfa && mfa.controls.length > 1, 'MFA hits controls in several frameworks');
  assert.ok(new Set(mfa.controls.map(k => m.locked.controls[k].packId)).size >= 2);
  const rec = m.sections.find(s => s.id === 'recommendations');
  // Live fix L6: plan order is severity, then result (FAIL before IN PART), then controls lifted.
  const sev = k => ['critical', 'high', 'medium', 'low'].indexOf(m.locked.checks[k].severity);
  const st = k => (m.locked.checks[k].status === 'fail' ? 0 : 1);
  for (let i = 1; i < rec.groups.length; i++) {
    const [a, b] = [rec.groups[i - 1], rec.groups[i]];
    assert.ok(sev(a.check) < sev(b.check) || (sev(a.check) === sev(b.check) && (st(a.check) < st(b.check) || (st(a.check) === st(b.check) && a.improves >= b.improves))), `${a.check} before ${b.check}`);
  }
  assert.equal(rec.showPrice, true);
  const aud = build(stateOf({ template: 'auditor' }, [{ op: 'recommendation', recommendation: { title: 'MFA', checks: ['mfa'], price: '£900' } }]));
  assert.equal(aud.sections.find(s => s.id === 'recommendations').showPrice, false);
  assert.equal(aud.recommendations[0].price, '');
  assert.equal(aud.meta.rows, 'expanded');
  assert.equal(build(stateOf()).meta.rows, 'collapsed');
});

test('edits schema: GR-4 findings only add risk, GR-9 removal reason, D14 limits, clock required', () => {
  assert.throws(() => stateOf({}, [{ op: 'finding', finding: { title: 'All good', severity: 'pass' } }]), /Severity/);
  assert.throws(() => stateOf({}, [{ op: 'finding', finding: { title: 'All good', severity: 'info' } }]), /Severity/);
  const closed = build(stateOf({}, [{ op: 'finding', finding: { title: 'Old issue', severity: 'low', status: 'closed' } }]));
  assert.equal(closed.sections.find(s => s.id === 'findings').closed.length, 1);
  // GR-9: dropping a recommended framework needs a reason, which prints in the basis.
  assert.throws(() => stateOf({ recommended: ['ce', 'pci'], frameworks: ['ce'] }), /Say why pci is left out/);
  const st = stateOf({ recommended: ['ce', 'pci'], frameworks: ['ce'], reasons: { pci: 'No card payments taken' } });
  const m = build(st);
  const basis = m.sections.find(s => s.id === 'basis');
  assert.equal(basis.removed[0].packId, 'pci');
  assert.equal(m.blocks[basis.removed[0].reasonBlock].text, 'No card payments taken');
  assert.equal(m.blocks[basis.removed[0].reasonBlock].label, 'Excluded by Contoso IT');
  // D14 / D21 limits.
  assert.throws(() => stateOf({}, [{ op: 'narrative', text: 'x'.repeat(20001) }]), /too long/);
  assert.throws(() => stateOf({ frameworks: ['ce', 'pci', 'iso', 'e8', 'csf'] }), /at most 4/);
  let s2 = stateOf();
  const env = { clock: NOW, author: 'Pat', loaded, newId: ids('f') };
  for (let i = 0; i < EDITS.MAX_FINDINGS; i++) s2 = EDITS.apply(s2, { op: 'finding', finding: { title: `F${i}`, severity: 'low' } }, env);
  assert.throws(() => EDITS.apply(s2, { op: 'finding', finding: { title: 'one more', severity: 'low' } }, env), /at most 200/);
  // Clock is required everywhere.
  assert.throws(() => EDITS.apply(stateOf(), { op: 'narrative', text: 'x' }, { loaded }), /clock/);
  assert.throws(() => MODEL.build(snap(), loaded, null, stateOf(), undefined), /clock/);
  // Sign-off: same person prints "Prepared and approved by".
  const so = build(stateOf({}, [{ op: 'signoff', preparedBy: { name: 'Pat Preparer', role: 'vCIO' }, reviewedBy: { name: 'pat preparer' } }]));
  assert.equal(so.sections.find(s => s.id === 'signoff').line, 'Prepared and approved by Pat Preparer');
});

test('honesty holds in every scenario: no evidence is never a pass, and placements stay complete', () => {
  for (const name of SCENARIOS) {
    const m = build(stateOf(), { scenario: name });
    for (const c of Object.values(m.locked.controls)) if (c.noEvidence) assert.match(c.word, /^NO EVIDENCE/, `${name} ${c.key}`);
    for (const c of Object.values(m.locked.checks)) if (c.unread) assert.match(c.word, /^NO EVIDENCE/, `${name} ${c.key}`);
    assert.equal(MODEL.placements(m).length, Object.keys(m.locked.controls).length, name);
    if (['empty-env', 'all-errored'].includes(name)) for (const f of m.locked.frameworks) assert.equal(m.locked.facts[`fw.${f.id}.evidenced`], 0, `${name} ${f.id}`);
  }
});

test('AC-25: no argument-less new Date() or Date.now() anywhere in src/main/report/', () => {
  const dir = path.join(__dirname, '../src/main/report');
  for (const f of fs.readdirSync(dir).filter(n => n.endsWith('.js'))) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8').replace(/\/\/.*$/gm, '');
    assert.doesNotMatch(src, /new Date\(\s*\)|Date\.now\(\s*\)/, f);
  }
});

// ---------- FIX-A (v0.1 review) ----------
test('FIX-A A2: every Object.prototype name used as an edit is "Unknown edit" and changes nothing', () => {
  const st = stateOf();
  const before = JSON.stringify(st);
  const env = { clock: '2027-01-01T00:00:00.000Z', author: 'Pat Preparer', loaded };
  const names = [...Object.getOwnPropertyNames(Object.prototype), '__proto__', 'prototype'];
  assert.ok(names.includes('constructor') && names.includes('toString') && names.includes('hasOwnProperty'));
  for (const name of names) {
    assert.throws(() => EDITS.apply(st, { op: name }, env), /^Error: Unknown edit/, name);
    assert.equal(JSON.stringify(st), before, `${name}: the draft and updatedAt are unchanged`);
  }
  // A framework id that names an Object.prototype property is not a framework either.
  for (const name of ['constructor', 'tostring', 'valueof']) {
    assert.throws(() => stateOf({ frameworks: [name] }), /unavailable/, name);
    assert.throws(() => EDITS.apply(st, { op: 'hideGroup', packId: name, group: 'A4', reason: 'x' }, env), /unavailable|not in this report/, name);
  }
  assert.equal(Object.getPrototypeOf(loaded.packs), null, 'the loaded packs map has no prototype');
});

test('FIX-A A4: a control citing several governance questions is attested only when every one is "yes"', () => {
  const gv = (lcc, date = '2026-09-01', extra = {}) => ({ op: 'governance', lcc, answer: 'yes', who: `Who ${lcc}`, date, ...extra });
  // GDPR Art 33 (GV-12 + GV-03): one "yes" is not enough.
  const one = build(stateOf({}, [gv('LCC-GV-12')]));
  const a33 = one.locked.controls['c:GDPR32:33'];
  assert.equal(a33.word, 'AWAITING ATTESTATION');
  assert.equal(a33.mark, null);
  assert.equal(a33.statements.text, '1 of 2 statements recorded');
  assert.deepEqual(a33.statements.lccs, ['LCC-GV-03', 'LCC-GV-12']);
  assert.equal(one.locked.controls['c:GDPR32:34'].word, 'ATTESTED', 'Art 34 cites GV-12 alone');
  // GDPR 32(2) (GV-01 + GV-07): attested with both; the earliest expiry and date apply.
  const both = build(stateOf({}, [gv('LCC-GV-01', '2026-03-01'), gv('LCC-GV-07', '2026-08-01')]));
  const a322 = both.locked.controls['c:GDPR32:32(2)'];
  assert.equal(a322.word, 'ATTESTED');
  assert.equal(a322.mark.until, '2027-03-01');
  assert.equal(a322.mark.date, '2026-03-01');
  assert.equal(a322.mark.via, 'LCC-GV-01, LCC-GV-07');
  assert.equal(a322.statements, undefined);
  // "partly" on one of them leaves it awaiting.
  const partly = build(stateOf({}, [gv('LCC-GV-01'), gv('LCC-GV-07', '2026-09-01', { answer: 'partly' })]));
  assert.equal(partly.locked.controls['c:GDPR32:32(2)'].word, 'AWAITING ATTESTATION');
  assert.equal(partly.locked.controls['c:GDPR32:32(2)'].statements.text, '1 of 2 statements recorded');
  // When the first statement expires, the attestation expires with it (report clock a year on).
  const later = build(stateOf({}, [gv('LCC-GV-01', '2026-03-01'), gv('LCC-GV-07', '2026-08-01')]), { clock: '2027-04-01T00:00:00.000Z' });
  assert.equal(later.locked.controls['c:GDPR32:32(2)'].status, 'expired');
  // Never a technical pass: no count of evidenced or passing controls moves.
  const plain = build(stateOf());
  for (const k of ['evidenced', 'pass']) assert.equal(both.locked.facts[`fw.gdpr32.${k}`], plain.locked.facts[`fw.gdpr32.${k}`], k);
});

test('FIX-A A5: an accepted risk lasts at most 12 months from the day it is accepted', () => {
  const m0 = build(stateOf());
  const failing = controlWith(m0, ['fail'], ['ce']);
  const op = until => ({ op: 'risk', controlKey: failing.key, approver: 'Jo Client', reason: 'Replacing the firewall', until });
  // NOW is 2026-11-30: 2027-11-30 is the horizon; a day later is refused.
  assert.equal(stateOf({}, [op('2027-11-30')]).register.risks[failing.key].until, '2027-11-30');
  assert.throws(() => stateOf({}, [op('2027-12-01')]), /at most 12 months/);
  assert.throws(() => stateOf({}, [op('2030-01-01')]), /at most 12 months/);
  // A register written before the rule (until far ahead) still stops counting 12 months after acceptance.
  const st = stateOf({}, [op('2027-06-01')]);
  st.register.risks[failing.key].until = '2031-01-01';
  const within = build(st, { clock: '2027-11-01T00:00:00.000Z' });
  assert.equal(within.locked.controls[failing.key].status, 'risk');
  const after = build(st, { clock: '2027-12-15T00:00:00.000Z' });
  assert.equal(after.locked.controls[failing.key].status, 'fail', 'past the 12-month horizon it prints as plain FAIL');
  assert.ok(after.issues.expiredRisks.includes(failing.key), 'and pre-flight warns about it');
});

test('FIX-A A11: the inspector-freshness check is never a key finding or a recommendation, in either edition', () => {
  for (const edition of ['client', 'technical']) {
    const m = build(stateOf({ edition }));
    assert.equal(m.locked.checks.evidence.status, 'fail', 'precondition: Northwind\'s inspector freshness fails');
    const sec = id => m.sections.find(s => s.id === id);
    assert.ok(!sec('findings').checks.some(c => c.key === 'evidence'), `${edition}: not in Key findings`);
    assert.ok(!sec('recommendations').groups.some(g => g.check === 'evidence'), `${edition}: not in Recommendations`);
    // Live fix L4: upkeep is shown in the technical edition's Appendix A only.
    assert.equal(sec('appendix-sources').upkeep, edition === 'technical' ? 'evidence' : null, `${edition}: Appendix A upkeep`);
    assert.doesNotMatch(m.blocks.narrative.text, /Monitoring evidence is current/);
  }
});

test('FIX-A A15: "What changed" is off and unavailable on a first report, and available after Run again', () => {
  const st = stateOf();
  assert.equal(st.draft.sections.find(s => s.id === 'changes').on, false, 'off in a new draft');
  assert.throws(() => stateOf({}, [{ op: 'section', id: 'changes', on: true }]), /appears from version 2/);
  const m = build(st);
  const ch = m.sections.find(s => s.id === 'changes');
  assert.equal(ch.on, false);
  assert.equal(ch.available, false);
  for (const s of m.sections.filter(x => x.id !== 'changes')) assert.equal(s.available, true, s.id);
  // Run again: the template's default comes back, and with the prior model the section is available and on.
  const issued = { ...st.draft, state: 'issued' };
  const next = EDITS.runAgain(issued, { id: 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff', clock: NOW, issuedVersion: 1, issuedAt: NOW });
  assert.equal(next.sections.find(s => s.id === 'changes').on, true);
  const m2 = build({ draft: next, register: st.register }, { prior: m });
  const ch2 = m2.sections.find(s => s.id === 'changes');
  assert.equal(ch2.available, true);
  assert.equal(ch2.on, true);
});

test('FIX-A A9: the basis carries the four assessor sentences and the method names this app, not the Ops Portal', () => {
  const m = build(stateOf());
  const B = m.locked.basis;
  assert.equal(B.assessor.length, 4);
  assert.match(B.assessor[0], /^PASS means only that the conditions Liongard tested were met, on the evidence date shown/);
  assert.match(B.assessor[1], /does not replace the client's assessor/);
  assert.match(B.assessor[2], /not verified|Neither Liongard nor Contoso IT has verified them/);
  assert.equal(B.assessor[3], 'Scope not declared by the client.');
  assert.match(B.method, /^Liongard Compliance Reports method 2026\.12 \(check engine 0\.7\.1, [0-9a-f]{7}\)$/);
  const meth = m.sections.find(s => s.id === 'appendix-method');
  assert.doesNotMatch(meth.method, /Ops Portal|vendored, unchanged/);
  assert.match(meth.method, /Liongard Compliance Reports method 2026\.12/);
  for (const r of [/Strict population/, /^0 of 0/, /^Recency/, /^Backup cap/, /12 months/]) assert.ok(meth.rules.some(x => r.test(x)), String(r));
  // GV-11 answered "yes" names who declared the scope.
  const declared = build(stateOf({}, [{ op: 'governance', lcc: 'LCC-GV-11', answer: 'yes', who: 'Sam Owner', role: 'MD', date: '2026-10-01' }]));
  assert.equal(declared.locked.basis.assessor[3], 'The systems in scope were declared by Sam Owner, MD, on 2026-10-01.');
});
