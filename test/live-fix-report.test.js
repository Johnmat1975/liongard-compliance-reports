// Live-data fixes, report-content package (docs/reviews/2026-12-01-live/product-manager.md L3, L4, L5, L6, L8, L9).
// Synthetic data only: every live shape that broke is rebuilt from the Northwind Demo snapshot (test/fixtures-synth) by
// changing one check's population, status or engine fields, so no live data is read here.
const test = require('node:test');
const assert = require('node:assert/strict');
const { NOW, loaded, snap, build, stateOf } = require('./helpers/report-fixture');
const { SCENARIOS, snapshotOf } = require('./helpers/scenarios');
const { rollup } = require('../src/main/report/rollup');
const EDITIONS = require('../src/main/report/editions');
const { renderHtml } = require('../src/main/report/render-html');
const CSV = require('../src/main/report/csv');
const ISSUE = require('../src/main/report/issue');

const render = m => renderHtml(m, { fonts: false, brand: { name: 'Contoso IT' } });
const clone = v => JSON.parse(JSON.stringify(v));
const text = h => h.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, '\'').replace(/&quot;/g, '"').replace(/\s+/g, ' ');
const OPS_PAGES = /Licence reconciliation|Identity (?:&|&amp;) access|Network (?:&|&amp;) firmware|Email (?:&|&amp;) domain security|Inspector health|Customer stack page/;
// Upkeep words as the live QA scan means them (pack text such as "failing SPF" is a control's own wording, not upkeep).
const UPKEEP_WORDS = /Evidence upkeep|overdue|not scheduled|failing inspectors?|inspectors? (?:are )?failing|\d+ failing/i;

// A Northwind snapshot with one check changed to a live shape.
function shaped(edit) {
  const s = clone(snap('northwind'));
  edit(s, key => s.checks.find(c => c.key === key));
  return s;
}
const synthSnaps = Object.fromEntries(SCENARIOS.map(n => [n, snapshotOf(n, { now: NOW, loaded })]));
// Every scenario plus the live shapes below, for the invariants.
const LIVE = {
  // Dunder: host firewall PASS "10 of 10" with 13 managed endpoints in scope; patch FAIL 3 of 10 (13).
  'dunder-hostfw': shaped((s, k) => { Object.assign(k('hostFw'), { status: 'pass' }); k('hostFw').pop = { inScope: 13, evaluated: 10, passing: 10, unit: 'managed endpoints' }; k('patch').pop = { inScope: 13, evaluated: 10, passing: 3, unit: 'managed endpoints' }; }),
  // Dunder: "Unused accounts disabled · IN PART · 28 of 28" (29 in scope, 1 with no sign-in data).
  'dunder-stale': shaped((s, k) => { Object.assign(k('stale'), { status: 'partial' }); k('stale').pop = { inScope: 29, evaluated: 28, passing: 28, unit: 'enabled accounts' }; }),
  // Contoso: "Security awareness training · IN PART · 19 of 19" (seats never used).
  'contoso-training': shaped((s, k) => { Object.assign(k('training'), { status: 'partial' }); k('training').pop = { inScope: 19, evaluated: 19, passing: 19, unit: 'licensed users' }; }),
  // Astro: E8 patch FAIL "0 of 1" with 15 in scope.
  'astro-patch': shaped((s, k) => { k('patch').pop = { inScope: 15, evaluated: 1, passing: 0, unit: 'managed endpoints' }; }),
};
const ALL = { ...synthSnaps, ...LIVE };
const FW = ['ce', 'gdpr32', 'cis-ig1', 'pci'];

// ---------- L3 ----------
test('L3 invariant: over every synthetic scenario and live shape, a check with evaluated < inScope names the unread count and is never PASS', () => {
  let seen = 0;
  for (const [name, s] of Object.entries(ALL)) {
    const r = rollup(s, loaded);
    for (const c of r.checks) {
      if (!c.pop || c.unread || c.status === 'none' || !(c.pop.evaluated < c.pop.inScope)) continue;
      seen += 1;
      assert.notEqual(c.status, 'pass', `${name} ${c.key}`);
      assert.equal(c.unreadItems, c.pop.inScope - c.pop.evaluated, `${name} ${c.key}`);
    }
    for (const f of r.frameworks) for (const ct of f.controls.filter(x => x.status === 'pass')) {
      for (const k of ct.checks) { const c = r.checks.find(x => x.key === k); assert.ok(!c.unreadItems, `${name} ${f.id} ${ct.id} passes over unread items`); }
    }
    for (const edition of ['client', 'technical']) {
      const m = build(stateOf({ edition, frameworks: FW }), { snapshot: s });
      const doc = text(render(m));
      for (const c of Object.values(m.locked.checks)) {
        if (!c.pop || c.unread || c.status === 'none' || !(c.pop.evaluated < c.pop.inScope)) continue;
        const n = c.pop.inScope - c.pop.evaluated;
        const line = `${n} of ${c.pop.inScope} ${c.pop.unit} could not be read`;
        assert.ok(c.population.includes(line), `${name} ${edition} ${c.key}: population "${c.population}"`);
        assert.ok(c.evidence.includes(line), `${name} ${edition} ${c.key}: evidence "${c.evidence}"`);
        assert.notEqual(c.status, 'pass', `${name} ${edition} ${c.key}`);
        assert.equal(m.locked.facts[`check.${c.key}.unread`], n);
        assert.ok(doc.includes(line), `${name} ${edition} ${c.key}: the HTML prints "${line}"`);
      }
    }
  }
  assert.ok(seen > 10, 'the scenarios exercise the rule');
});

test('L3: live Dunder shape: host firewall PASS 10 of 10 (13 in scope) becomes IN PART "not every device could be read"; patch FAIL stays FAIL with the line', () => {
  const r = rollup(LIVE['dunder-hostfw'], loaded);
  const fw = r.checks.find(c => c.key === 'hostFw');
  assert.equal(fw.status, 'partial');
  assert.equal(fw.was, 'pass');
  assert.ok(fw.reasons.includes('not every device could be read'));
  const ce = r.frameworks.find(f => f.id === 'ce');
  for (const ct of ce.controls.filter(x => x.checks.includes('hostFw'))) {
    assert.notEqual(ct.status, 'pass', ct.id);
    if (ct.status !== 'fail') assert.ok(ct.reasons.includes('not every device could be read'), ct.id);
  }
  const m = build(stateOf({ frameworks: ['ce'] }), { snapshot: LIVE['dunder-hostfw'] });
  assert.equal(m.locked.checks.hostFw.population, '10 of 10 checked pass; 3 of 13 managed endpoints could not be read');
  // L17 (R5, frameworks package): no patch age signal, so the FAIL prints IN PART with the unread line.
  assert.equal(m.locked.checks.patch.status, 'partial');
  assert.equal(m.locked.checks.patch.word, 'IN PART');
  assert.equal(m.locked.checks.patch.population, '3 of 10 checked pass; 3 of 13 managed endpoints could not be read');
  // The gate is a switch, logged as R4; off, the engine's pass stands (parity).
  assert.equal(rollup(LIVE['dunder-hostfw'], loaded, { gates: { coverage: false, estate: false } }).checks.find(c => c.key === 'hostFw').status, 'pass');   // estate: R6 (M4) off too
});

test('L3/L5: under a STRICT rule a pass capped only by unread items stays IN PART; a gap in what was read still fails it', () => {
  const s = shaped((x, k) => { Object.assign(k('mfa'), { status: 'pass' }); k('mfa').pop = { inScope: 29, evaluated: 18, passing: 18, unit: 'people', noData: 11 }; });
  const ce = rollup(s, loaded, { packIds: ['ce'] }).frameworks[0];
  const rows = ce.controls.filter(c => c.checks.includes('mfa'));
  assert.ok(rows.length);
  for (const c of rows) assert.notEqual(c.status, 'pass', c.id);
  assert.ok(rows.every(c => !c.strict), 'unknown is not a failure (L5)');
  const gap = shaped((x, k) => { Object.assign(k('mfa'), { status: 'pass' }); k('mfa').pop = { inScope: 29, evaluated: 18, passing: 17, unit: 'people' }; });
  assert.ok(rollup(gap, loaded, { packIds: ['ce'] }).frameworks[0].controls.filter(c => c.checks.includes('mfa')).some(c => c.status === 'fail'));
});

// ---------- L5 (print side) ----------
test('L5: when the engine gives a no-MFA-data count, both editions print it apart from the failures', () => {
  const s = shaped((x, k) => { k('mfa').pop = { inScope: 29, evaluated: 18, passing: 1, unit: 'people', noData: 11 }; });
  for (const edition of ['client', 'technical']) {
    const m = build(stateOf({ edition }), { snapshot: s });
    const line = '1 of 18 people with MFA data have MFA everywhere; no MFA data for 11';
    assert.equal(m.locked.checks.mfa.population, line, edition);
    assert.ok(m.locked.checks.mfa.evidence.includes(line), `${edition}: ${m.locked.checks.mfa.evidence}`);
    assert.ok(text(render(m)).includes(line), `${edition}: HTML`);
    assert.equal(m.locked.facts['check.mfa.noData'], 11);
  }
  // Without the field (engine-truth not landed), nothing changes.
  assert.equal(EDITIONS.popText({ inScope: 18, evaluated: 18, passing: 14, unit: 'people' }, 'mfa', 0), '14 of 18 people');
});

// ---------- L6 ----------
test('L6 invariant: over every scenario and live shape, a partial check with passing == evaluated carries a reason, in both editions', () => {
  let seen = 0;
  for (const [name, s] of Object.entries(ALL)) for (const edition of ['client', 'technical']) {
    const m = build(stateOf({ edition, frameworks: FW }), { snapshot: s });
    for (const c of Object.values(m.locked.checks)) {
      if (c.unread || c.status !== 'partial' || !c.pop || c.pop.passing < c.pop.evaluated) continue;
      seen += 1;
      assert.ok(typeof c.reason === 'string' && c.reason.length > 10, `${name} ${edition} ${c.key}: no reason`);
      assert.ok(c.fix && c.fix !== EDITIONS.FIX[c.key], `${name} ${edition} ${c.key}: the fix matches the reason, not the generic fix`);
    }
  }
  assert.ok(seen > 0, 'the live shapes exercise the rule');
});

test('L6: live Contoso training IN PART 19 of 19 prints why and a matching fix; it stays out of Key findings, the plan and the CSV', () => {
  const m = build(stateOf({ frameworks: ['ce', 'cis-ig1'] }), { snapshot: LIVE['contoso-training'] });
  const t = m.locked.checks.training;
  assert.equal(t.status, 'partial');
  assert.equal(t.reason, EDITIONS.REASON.training.reason);
  assert.equal(t.fix, EDITIONS.REASON.training.fix);
  assert.match(t.evidence, /19 of 19 licensed users meet this check\. Some training seats have never been used\./);
  assert.ok(!m.sections.find(s => s.id === 'findings').checks.some(c => c.key === 'training'));
  assert.ok(!m.sections.find(s => s.id === 'recommendations').groups.some(g => g.check === 'training'));
  assert.doesNotMatch(CSV.remediationCsv(m), /,training,/);
  // ...and it still prints control by control, with its reason.
  const doc = text(render(m));
  assert.ok(doc.includes('Some training seats have never been used.'));
});

test('L6: live Dunder "Unused accounts disabled 28 of 28" (29 in scope) gives the no-sign-in reason, and an engine reason wins when present', () => {
  const m = build(stateOf(), { snapshot: LIVE['dunder-stale'] });
  const st = m.locked.checks.stale;
  assert.equal(st.reason, EDITIONS.REASON.staleUnread.reason);
  assert.equal(st.fix, EDITIONS.REASON.staleUnread.fix);
  assert.match(st.evidence, /28 of 28 checked pass; 1 of 29 enabled accounts could not be read\. Some enabled accounts have no sign-in recorded/);
  assert.ok(!m.sections.find(s => s.id === 'findings').checks.some(c => c.key === 'stale'));
  // The engine-truth shape ({ code, n, text, fix }): its text and fix are printed.
  const R = { code: 'seatsNeverUsed', n: 19, text: '19 training seats have never been used', fix: 'Make sure every licensed user starts their training, and reclaim seats nobody uses' };
  const withReason = shaped((s, k) => { Object.assign(k('training'), { status: 'partial', reason: R }); k('training').pop = { inScope: 19, evaluated: 19, passing: 19, unit: 'licensed users' }; });
  for (const edition of ['client', 'technical']) {
    const m2 = build(stateOf({ edition }), { snapshot: withReason });
    assert.equal(m2.locked.checks.training.reason, '19 training seats have never been used.', edition);
    assert.equal(m2.locked.checks.training.engineReason.code, 'seatsNeverUsed');
    assert.equal(m2.locked.checks.training.fix, `${R.fix}.`, edition);
    assert.match(m2.locked.checks.training.evidence, /19 training seats have never been used\./, edition);
  }
  // 'seeEvidence' only repeats the engine's sentence (it can carry names), so the report's own reason is used.
  const see = shaped((s, k) => { Object.assign(k('training'), { status: 'partial', reason: { code: 'seeEvidence', n: null, text: 'Jo Bloggs, Sam Smith not enrolled', fix: '' } }); k('training').pop = { inScope: 19, evaluated: 19, passing: 19, unit: 'licensed users' }; });
  const m3 = build(stateOf(), { snapshot: see });
  assert.equal(m3.locked.checks.training.reason, EDITIONS.REASON.training.reason);
  assert.doesNotMatch(JSON.stringify(m3), /Jo Bloggs/);
  // A plain string reason (older shape) is read too.
  const str = shaped((s, k) => { Object.assign(k('training'), { status: 'partial', reason: '19 seats have never been used' }); k('training').pop = { inScope: 19, evaluated: 19, passing: 19, unit: 'licensed users' }; });
  assert.equal(build(stateOf(), { snapshot: str }).locked.checks.training.reason, '19 seats have never been used.');
});

test('L6: plan order is severity and status first, then controls lifted, then number affected (admin MFA leads)', () => {
  const s = shaped((x, k) => { Object.assign(k('stale'), { status: 'partial' }); k('stale').pop = { inScope: 40, evaluated: 32, passing: 31, unit: 'enabled accounts' }; });
  const m = build(stateOf({ frameworks: FW }), { snapshot: s });
  const groups = m.sections.find(x => x.id === 'recommendations').groups;
  const findings = m.sections.find(x => x.id === 'findings').checks;
  assert.equal(groups[0].check, 'privMfa');
  assert.equal(findings[0].key, 'privMfa');
  const SEV = ['critical', 'high', 'medium', 'low'];
  const rank = k => [SEV.indexOf(m.locked.checks[k].severity), m.locked.checks[k].status === 'fail' ? 0 : 1];
  // Framework-native S12 (model-lint): in a CE-primary report the checks behind an autoFail row lead Key findings;
  // plan order holds within each part.
  const lead = findings.findIndex(f => !f.autoFail);
  assert.ok(lead < 0 || findings.slice(lead).every(f => !f.autoFail), 'autoFail findings lead');
  for (const list of [groups.map(g => [g.check, g.improves]), findings.filter(f => f.autoFail).map(f => [f.key, f.controls.length]), findings.filter(f => !f.autoFail).map(f => [f.key, f.controls.length])]) {
    for (let i = 1; i < list.length; i++) {
      const [a, b] = [rank(list[i - 1][0]), rank(list[i][0])];
      assert.ok(a[0] < b[0] || (a[0] === b[0] && (a[1] < b[1] || (a[1] === b[1] && list[i - 1][1] >= list[i][1]))), `${list[i - 1][0]} before ${list[i][0]}`);
    }
  }
  // No row in the plan or the CSV has nothing to fix.
  for (const f of findings) assert.ok(m.locked.facts[`check.${f.key}.failing`] > 0 || m.locked.checks[f.key].status === 'fail', f.key);
  for (const line of CSV.remediationCsv(m).split('\r\n').slice(1).filter(l => /Liongard check/.test(l))) assert.doesNotMatch(line, /,IN PART,[A-Za-z]*,[a-z]+,0,/);   // L24: Status, Freshness, Severity, Affected
});

// ---------- L9 ----------
test('L9: no "technical appendix" in client files and no Ops Portal page names in any edition, HTML or CSV', () => {
  for (const [name, s] of Object.entries({ northwind: snap('northwind'), ...LIVE, 'backup-failed': synthSnaps['backup-failed'] })) {
    for (const edition of ['client', 'technical']) for (const template of ['qbr', 'auditor']) {
      const m = build(stateOf({ edition, template, frameworks: FW }), { snapshot: s });
      const out = [render(m), CSV.remediationCsv(m), CSV.gapCsv(m)];
      for (const o of out) assert.doesNotMatch(o, OPS_PAGES, `${name} ${edition} ${template}`);
      if (edition === 'client') for (const o of out) assert.doesNotMatch(o, /technical appendix/i, `${name} ${template}`);
    }
  }
  assert.equal(EDITIONS.FIX.privMfa, 'Enforce MFA on every account with admin rights. Your IT provider holds the list of affected accounts.');
});

test('L9: the technical edition maps every fix through FIX and lists the names separately', () => {
  const m = build(stateOf({ edition: 'technical' }));
  const priv = m.locked.checks.privMfa;
  assert.equal(priv.fix, EDITIONS.FIX.privMfa);
  assert.ok(priv.affected && priv.affected.names.length >= 1);
  for (const c of Object.values(m.locked.checks)) for (const i of c.items || []) assert.ok(!c.fix.includes(i.t), `${c.key}: no name inside the fix`);
  const doc = text(render(m));
  assert.match(doc, /Affected [^.]*\S/);
  const client = build(stateOf());
  assert.equal(client.locked.checks.privMfa.affected, null);
});

test('L9: never "Connect … to Liongard" when the capability has a source; the engine cause is read when present', () => {
  // Backup FAIL with a reporting backup inspector (backup-failed scenario).
  for (const edition of ['client', 'technical']) {
    const m = build(stateOf({ edition }), { snapshot: synthSnaps['backup-failed'] });
    assert.equal(m.locked.checks.backup.status, 'fail');
    assert.doesNotMatch(render(m), /Connect the backup platform/);
    assert.equal(m.locked.checks.backup.fix, EDITIONS.FIX.backupJobs);
  }
  // Stale sources: the starter summary doesn't tell the client to connect tools it has (only Northwind's backup check,
  // which no system covers, is in the "Connecting" sentence).
  const stale = build(stateOf(), { snapshot: synthSnaps['stale-91d'] });
  const connect = stale.blocks.narrative.text.split('\n\n').find(p => /Connecting/.test(p)) || '';
  assert.equal(connect, 'No evidence for: Backups monitored and current. Connecting a system that covers it to Liongard would give evidence.');
  assert.match(stale.blocks.narrative.text, /not reported recent data/);
  for (const c of Object.values(stale.locked.checks)) if (c.unread && c.tools.length) assert.doesNotMatch(c.fix, /^Connect/, c.key);
  // An engine cause wins over the shape: noSource → connect; stale → not connect.
  assert.match(EDITIONS.fixOf({ key: 'malware', status: 'none', unread: true, cause: 'noInspector', tools: ['NinjaOne'] }), /^Connect/);
  assert.doesNotMatch(EDITIONS.fixOf({ key: 'malware', status: 'none', unread: true, cause: 'stale', tools: [] }), /^Connect/);
  assert.match(EDITIONS.fixOf({ key: 'backup', status: 'fail', pop: { inScope: 1, evaluated: 1, passing: 0 }, tools: [] }), /did not succeed/);
  // The engine-truth shape: noEvidence { cause: 'inspectorFailing' } never says connect; the technical edition names it.
  const failing = shaped((s, k) => { Object.assign(k('backup'), { status: 'none', noEvidence: { cause: 'inspectorFailing', inspectors: ['Veeam SPC'], since: '2026-11-01T00:00:00.000Z', text: 'The inspector behind this is failing in Liongard, so its data can’t be read', fix: 'Fix the failing inspector in Liongard so its data can be read' } }); });
  const fc = build(stateOf(), { snapshot: failing }).locked.checks.backup;
  assert.equal(fc.cause, 'failing');
  assert.doesNotMatch(fc.fix, /^Connect/);
  assert.equal(fc.evidence, EDITIONS.NONE.failing.line);
  const ft = build(stateOf({ edition: 'technical' }), { snapshot: failing }).locked.checks.backup;
  assert.match(ft.evidence, /Veeam SPC, last good data 2026-11-01/);
  // No backup system at all (Northwind): "connect" is right.
  assert.match(build(stateOf()).locked.checks.backup.fix, /^Connect/);
});

// ---------- L4 ----------
test('L4: the client edition shows no inspector upkeep; the technical edition keeps the table; Issue warns, never blocks', () => {
  for (const [name, s] of Object.entries({ northwind: snap('northwind'), 'stale-91d': synthSnaps['stale-91d'], 'never-inspected': synthSnaps['never-inspected'] })) {
    for (const template of ['qbr', 'auditor']) {
      const client = build(stateOf({ template, frameworks: FW }), { snapshot: s });
      const h = render(client);
      assert.doesNotMatch(text(h), UPKEEP_WORDS, `${name} ${template} client`);
      assert.match(h, /Systems counted, by area/);
      assert.doesNotMatch(h, /<th scope="col">Inspector<\/th>/);
      const tech = build(stateOf({ template, edition: 'technical', frameworks: FW }), { snapshot: s });
      const th = render(tech);
      assert.match(th, /<th scope="col">Schedule<\/th>/, `${name} ${template} technical`);
    }
  }
  const m = build(stateOf());
  assert.ok(m.issues.upkeep.overdue + m.issues.upkeep.failing > 0, 'precondition: Northwind has upkeep to do');
  const pf = ISSUE.preflight(m, { brand: { name: 'Contoso IT' } });
  const w = pf.warnings.find(x => x.code === 'upkeep');
  assert.ok(w, 'upkeep warning');
  assert.match(w.message, /overdue|failing/);
  assert.ok(!pf.blockers.some(b => b.code === 'upkeep'));
  assert.equal(pf.ok, !pf.blockers.length);
  const fresh = build(stateOf(), { snapshot: synthSnaps['fresh-1h'] });
  assert.ok(!ISSUE.preflight(fresh, { brand: { name: 'Contoso IT' } }).warnings.some(x => x.code === 'upkeep') || fresh.issues.upkeep.overdue + fresh.issues.upkeep.failing > 0);
});

// ---------- L8 wording ----------
test('L8: Appendix C says "+N more not shown", never "in the CSV export"', () => {
  const s = clone(snap('northwind'));
  s.checks.find(c => c.key === 'assets').items = Array.from({ length: 205 }, (_, i) => ({ kind: 'Device', t: `PC-SYNTH-${i}`, d: 'Seen by discovery only' }));
  const h = render(build(stateOf({ edition: 'technical' }), { snapshot: s }));
  assert.match(h, /\+5 more not shown\./);
  assert.doesNotMatch(h, /in the CSV export/);
});

test('L9: no pack text prints an Ops Portal page name, in any pack, either edition, HTML or CSV', () => {
  for (const id of Object.keys(loaded.packs).filter(p => !loaded.packs[p].mode)) for (const edition of ['client', 'technical']) {
    const m = build(stateOf({ frameworks: [id], template: 'auditor', edition }));
    for (const o of [render(m), CSV.gapCsv(m), CSV.remediationCsv(m)]) assert.doesNotMatch(o, OPS_PAGES, `${id} ${edition}`);
  }
  assert.equal(EDITIONS.scrubPages('Enrol and chase the users listed on Licence reconciliation'), 'Enrol and chase the users listed in the licence data');
});
