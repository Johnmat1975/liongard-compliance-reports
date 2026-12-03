// Live should-fix, report-content-2 package (docs/reviews/2026-12-01-live/product-manager.md L19, L20, L24, L13 report
// wording). Synthetic data only: the live shapes (Dunder, Contoso, Astro) are rebuilt from the Northwind Demo snapshot by
// changing populations, statuses and inspector rows; no live data is read here.
const test = require('node:test');
const assert = require('node:assert/strict');
const { NOW, loaded, snap, build, stateOf } = require('./helpers/report-fixture');
const EDITS = require('../src/main/report/edits');
const EDITIONS = require('../src/main/report/editions');
const MODEL = require('../src/main/report/model');
const LINT = require('../src/main/report/lint');
const CSV = require('../src/main/report/csv');
const { rollup } = require('../src/main/report/rollup');
const { renderHtml } = require('../src/main/report/render-html');

const render = m => renderHtml(m, { fonts: false, brand: { name: 'Contoso IT' } });
const clone = v => JSON.parse(JSON.stringify(v));
const text = h => h.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, '\'').replace(/&quot;/g, '"').replace(/\s+/g, ' ');
const parse = csv => csv.replace(/^﻿/, '').split('\r\n').filter(Boolean).map(line => {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
    else if (ch === '"') q = true; else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out;
});
const summaryOf = m => m.sections.find(s => s.id === 'summary');

function shaped(edit) {
  const s = clone(snap('northwind'));
  edit(s, key => s.checks.find(c => c.key === key));
  return s;
}
// Inspector rows as the live run had them: `configured` launchpoints, `inactive` of them Inactive, `current` Fresh.
function withInspectors(s, { configured, inactive, current }) {
  const base = s.sources[0];
  s.sources = Array.from({ length: configured }, (_, i) => ({ ...base, lpId: 9000 + i, name: `Synthetic launchpoint ${i}`,
    health: i < inactive ? 'Inactive' : i < inactive + current ? 'Fresh' : 'Stale' }));
  return s;
}
const pop = (inScope, evaluated, passing, unit, extra = {}) => ({ inScope, evaluated, passing, unit, ...extra });
// Dunder (live 1 Dec): admin MFA 0 of 9 with MFA data (11 no data), all-users MFA 1 of 18 (11 no data), firewalls 1 of 4;
// 36 inspectors configured, 1 inactive, 8 current.
const DUNDER = shaped((s, k) => {
  Object.assign(k('privMfa'), { status: 'fail', pop: pop(20, 9, 0, 'accounts with admin rights', { noData: 11 }) });
  Object.assign(k('mfa'), { status: 'fail', pop: pop(29, 18, 1, 'people', { noData: 11 }) });
  Object.assign(k('boundary'), { status: 'fail', pop: pop(4, 4, 1, 'firewalls') });
  withInspectors(s, { configured: 36, inactive: 1, current: 8 });
});
// Contoso: admin MFA 1 of 16 (3 no data), OS 19 of 26, people MFA 5 of 28 (6 no data); 47 configured, 5 inactive, 7 current.
const CONTOSO = shaped((s, k) => {
  Object.assign(k('privMfa'), { status: 'fail', pop: pop(19, 16, 1, 'accounts with admin rights', { noData: 3 }) });
  Object.assign(k('os'), { status: 'fail', pop: pop(26, 26, 19, 'endpoints') });
  Object.assign(k('mfa'), { status: 'fail', pop: pop(34, 28, 5, 'people', { noData: 6 }) });
  withInspectors(s, { configured: 47, inactive: 5, current: 7 });
});
// Astro: one framework (E8), admin MFA 6 of 16 (30 no data), 80 inspectors configured, 70 active, 20 current.
const ASTRO = shaped((s, k) => {
  Object.assign(k('privMfa'), { status: 'fail', pop: pop(46, 16, 6, 'accounts with admin rights', { noData: 30 }) });
  Object.assign(k('mfa'), { status: 'fail', pop: pop(131, 97, 51, 'people', { noData: 34 }) });
  Object.assign(k('os'), { status: 'fail', pop: pop(31, 31, 12, 'endpoints') });
  withInspectors(s, { configured: 80, inactive: 10, current: 20 });
});
const SHAPES = { dunder: [DUNDER, ['ce', 'pci', 'gdpr32']], contoso: [CONTOSO, ['ce', 'cis-ig1', 'nis2', 'dora']], astro: [ASTRO, ['e8']] };

// ---------- L19 ----------
test('L19: one inspector definition everywhere: "80 inspectors configured · 70 active"; the technical upkeep line uses the same numbers', () => {
  for (const edition of ['client', 'technical']) {
    const m = build(stateOf({ edition, frameworks: ['e8'] }), { snapshot: ASTRO });
    assert.equal(m.locked.facts['sources.count'], 80);
    assert.equal(m.locked.facts['sources.active'], 70);
    assert.equal(m.locked.facts['sources.current'], 20);
    assert.equal(m.locked.basis.inspectors.line, '80 inspectors configured · 70 active');
    const doc = text(render(m));
    assert.ok(doc.includes('Evidence sources: 80 inspectors configured · 70 active'), edition);
    assert.doesNotMatch(doc, /Evidence sources \(inspectors\)/, edition);
    if (edition === 'technical') {
      assert.equal(m.locked.checks.evidence.evidence, '20 of 70 active inspectors have current data (80 configured).');
      assert.ok(doc.includes('20 of 70 active inspectors have current data (80 configured)'));
      // QA scan: every "N of M … inspectors" uses the same M.
      for (const hit of doc.matchAll(/(\d+) of (\d+) (?:active )?inspectors/g)) assert.equal(hit[2], '70', hit[0]);
    } else assert.doesNotMatch(doc, /inspectors have current data/);
  }
});

test('L19: "with stale evidence" counts controls (the framework\'s unit), not checks; the checks count is kept apart', () => {
  const s = snap('stale-91d');
  const r = rollup(s, loaded);
  let seen = 0;
  for (const f of r.frameworks) {
    assert.equal(f.stale, f.controls.filter(c => c.band === 'stale').length, f.id);
    assert.ok(f.stale <= f.noEvidence, `${f.id}: stale controls are no-evidence controls`);
    assert.equal(f.staleChecks, f.checks.filter(c => r.checks.find(x => x.key === c.key).staleSource).length, f.id);
    seen += f.stale;
  }
  assert.ok(seen > 0, 'the scenario has stale controls');
  const m = build(stateOf({ frameworks: ['ce'] }), { scenario: 'stale-91d' });
  const doc = text(render(m));
  const n = m.locked.facts['fw.ce.stale'];
  assert.ok(doc.includes(`${n} requirements with no evidence because the evidence is stale`), 'the unit prints');
  assert.ok(doc.includes(`(${m.locked.facts['fw.ce.evidenced']} requirements)`));
});

test('L19: every count names its unit: tiles, "to fix" lines and the starter summary; the checks-vs-controls line prints', () => {
  for (const [name, [s, fw]] of Object.entries(SHAPES)) {
    for (const edition of ['client', 'technical']) {
      const m = build(stateOf({ edition, frameworks: fw }), { snapshot: s });
      const doc = text(render(m));
      assert.doesNotMatch(doc, /(?<![\w)])\d+ to fix\b/, `${name} ${edition}: a bare "N to fix"`);
      for (const f of m.sections.find(x => x.id === 'findings').checks) {
        const n = m.locked.facts[`check.${f.key}.failing`];
        if (n > 0) assert.ok(doc.includes(`${f.toFix}.`), `${name} ${edition} ${f.key}: "${f.toFix}"`);
      }
      assert.ok(doc.includes('checks (tests) with no evidence'), `${name} ${edition}: tile label`);
      const sum = summaryOf(m);
      if (m.locked.facts['checks.pass'] || m.locked.facts['checks.part']) {
        assert.equal(sum.explain, MODEL.TEXT.checksVsControls);
        assert.ok(doc.includes('a control passes only when every check behind it passes'), `${name} ${edition}`);
      }
      const starter = m.blocks.narrative.text;
      for (const id of fw) {
        const f = m.locked.frameworks.find(x => x.id === id);
        assert.ok(starter.includes(`${m.locked.facts[`fw.${id}.attestedAll`]} ${f.unit} attested`), `${name} ${id}: attested count names "${f.unit}"`);
      }
    }
  }
  assert.equal(EDITIONS.toFixText(1, 'endpoints seen'), '1 endpoint to fix');
  assert.equal(EDITIONS.toFixText(2, 'backup systems reporting'), '2 backup systems to fix');
  assert.equal(EDITIONS.toFixText(17, 'people'), '17 people to fix');
  assert.equal(EDITIONS.toFixText(1, 'widgets of note'), '1 to fix');
});

test('L19: inline lists are de-duplicated and capped at 3 + "and N more" (engine sentences in the technical edition, starter summary)', () => {
  // Contoso: "Issues on UniFi Cloud, UniFi Cloud, UniFi Cloud, UniFi Cloud, UniFi Cloud, Auvik".
  const unifi = '3 of 9 firewalls with no critical findings. Issues on UniFi Cloud, UniFi Cloud, UniFi Cloud, UniFi Cloud, UniFi Cloud, Auvik';
  assert.equal(EDITIONS.tidyLists(unifi), '3 of 9 firewalls with no critical findings. Issues on UniFi Cloud (5) and Auvik');
  // Astro: 19 hostnames inline.
  const hosts = Array.from({ length: 19 }, (_, i) => `AST-PC${String(i + 1).padStart(2, '0')}`);
  assert.equal(EDITIONS.tidyLists(`19 devices on an unsupported OS: ${hosts.join(', ')}`), '19 devices on an unsupported OS: AST-PC01, AST-PC02, AST-PC03 and 16 more');
  // Left as written: short lists with no repeats, lists of names with a parenthesised detail, sentences with no list.
  assert.equal(EDITIONS.tidyLists('Issues on Barracuda F80b, Meraki MX68, Auvik'), 'Issues on Barracuda F80b, Meraki MX68, Auvik');
  const leavers = '6 disabled accounts are still present in other tools: Pat (Duo, M365); Sam (Duo)';
  assert.equal(EDITIONS.tidyLists(leavers), leavers);
  assert.equal(EDITIONS.tidyLists('3 of 5 confirmed, 2 missing'), '3 of 5 confirmed, 2 missing');
  assert.equal(EDITIONS.tidyLists('Encryption off or not confirmed on 8: a, b, c, d, e, f and more'), 'Encryption off or not confirmed on 8: a, b, c and more');
  assert.equal(EDITIONS.capList(['x', 'y', 'x']), 'x (2) and y');

  // In a built technical edition: the engine's sentence prints tidied, with its full stop (Astro's OS line).
  const s = shaped((x, k) => { Object.assign(k('os'), { status: 'fail', pop: pop(31, 31, 12, 'endpoints'), evidence: `19 devices on an unsupported OS: ${hosts.join(', ')}` }); });
  const m = build(stateOf({ edition: 'technical', frameworks: ['ce'] }), { snapshot: s });
  assert.ok(m.locked.checks.os.evidence.startsWith('19 devices on an unsupported OS: AST-PC01, AST-PC02, AST-PC03 and 16 more.'), m.locked.checks.os.evidence);
  assert.doesNotMatch(text(render(m)), /AST-PC03, AST-PC04, AST-PC05/);
  // Starter summary: "Checks that fail" lists 3 then "and N more".
  const dm = build(stateOf({ frameworks: ['ce', 'pci', 'gdpr32'] }), { snapshot: DUNDER });
  const fails = Object.values(dm.locked.checks).filter(c => c.key !== 'evidence' && !c.unread && c.status === 'fail');
  assert.ok(fails.length > 3);
  assert.match(dm.blocks.narrative.text, new RegExp(`Checks that fail: [^.]*; [^.]*; [^.]* and ${fails.length - 3} more\\.`));
});

// ---------- L20 ----------
test('L20: the executive summary leads with the top 3 risks in plain English, then the plan for the quarter, then the client\'s part, then the tiles (Dunder, Contoso, Astro shapes)', () => {
  const expect = {
    dunder: [/^9 accounts with admin rights can sign in without MFA in at least one system \(9 of 9 checked; no MFA data for 11 more\)\.$/, /^17 people can sign in to at least one system without MFA \(17 of 18 checked; no MFA data for 11 more\)\.$/],
    contoso: [/^15 accounts with admin rights can sign in without MFA in at least one system \(15 of 16 checked; no MFA data for 3 more\)\.$/],
    astro: [/^10 accounts with admin rights can sign in without MFA in at least one system \(10 of 16 checked; no MFA data for 30 more\)\.$/],
  };
  for (const [name, [s, fw]] of Object.entries(SHAPES)) {
    for (const edition of ['client', 'technical']) {
      const m = build(stateOf({ edition, frameworks: fw }), { snapshot: s });
      const sum = summaryOf(m);
      assert.equal(sum.risks.length, 3, `${name} ${edition}`);
      assert.equal(sum.risks[0].key, 'privMfa', `${name}: the critical risk leads`);
      expect[name].forEach((re, i) => assert.match(sum.risks[i].text, re, `${name} risk ${i + 1}`));
      for (const r of sum.risks) {
        assert.ok(r.why, `${name} ${r.key}: says why it matters`);
        assert.ok(['FAIL', 'IN PART'].includes(r.word.split(' · ')[0]), `${name} ${r.key}`);
        // Count-only: no item name of the check in a risk line, in either edition.
        for (const it of (s.checks.find(c => c.key === r.key).items || [])) assert.ok(!r.text.includes(String(it.t)), `${name} ${r.key} names ${it.t}`);
      }
      // The plan: a suggested line (template), naming the actions for the top risks.
      const plan = m.blocks[sum.plan];
      assert.equal(plan.origin, 'template');
      assert.equal(plan.label, 'What Contoso IT will do this quarter (suggested from the Liongard results)');
      assert.match(plan.text, /^This quarter Contoso IT will start with the top risks: enforce MFA on every admin account, /);
      // The ask: counted from "What we need from you", with units.
      const needs = m.sections.find(x => x.id === 'needs');
      const gov = needs.governance.length, ctl = needs.awaiting.reduce((n, a) => n + a.controls.length, 0);
      if (gov) assert.ok(sum.ask.text.includes(`${gov} ${gov === 1 ? 'question' : 'questions'} about policy and process`), `${name}: ${sum.ask.text}`);
      if (ctl) assert.ok(sum.ask.text.includes(`statements for ${ctl} ${ctl === 1 ? 'control' : 'controls'} Liongard cannot test`), `${name}: ${sum.ask.text}`);
      // Rendered order: risks, plan, ask, then the tiles.
      const doc = text(render(m));
      const at = t => { const i = doc.indexOf(t); assert.ok(i >= 0, `${name} ${edition}: "${t}" printed`); return i; };
      const [a, b, c, d] = [at('Top risks · from the Liongard evidence'), at(plan.text), at(sum.ask.text), at('At a glance · from the Liongard evidence')];
      assert.ok(a < b && b < c && c < d, `${name} ${edition}: order risks < plan < ask < tiles`);
      assert.ok(doc.indexOf(sum.risks[2].text) < d);
    }
  }
});

test('L20: the MSP writes the plan with the `plan` edit: labelled as theirs, linted, carried with Run again, and it never changes a status', () => {
  const base = build(stateOf({ frameworks: ['ce'] }), { snapshot: DUNDER });
  const st = stateOf({ frameworks: ['ce'] }, [{ op: 'plan', text: 'We will roll out MFA to every admin by 31 January and get you certified.' }]);
  assert.equal(st.draft.plan.origin, 'msp');
  const m = build(st, { snapshot: DUNDER });
  const plan = m.blocks[summaryOf(m).plan];
  assert.equal(plan.origin, 'msp');
  assert.equal(plan.label, 'What Contoso IT will do this quarter');
  assert.equal(plan.text, st.draft.plan.text);
  assert.deepEqual(m.locked, base.locked, 'MSP text never changes a status or a count');
  assert.deepEqual(summaryOf(m).risks, summaryOf(base).risks);
  const doc = render(m);
  assert.match(doc, /data-origin="msp"><span class="rpt-label">What Contoso IT will do this quarter<\/span>/);
  const w = LINT.lint(m, []).warnings.filter(x => x.blockId === plan.id);
  assert.ok(w.some(x => x.code === 'assurance' && /certified/i.test(x.term)), 'the linter reads the plan');
  // Empty text goes back to the suggested line.
  const back = EDITS.apply(st, { op: 'plan', text: null }, { clock: NOW, author: 'Pat', loaded });
  assert.equal(build(back, { snapshot: DUNDER }).blocks.plan.origin, 'template');
  // Run again carries it, unconfirmed: preview shows it, export drops it until confirmed (GR-8).
  const issued = { ...st.draft, state: 'issued' };
  const next = EDITS.runAgain(issued, { id: 'bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee', clock: NOW, issuedVersion: 1 });
  assert.equal(next.plan.carried.confirmed, false);
  const nst = { draft: next, register: st.register };
  assert.equal(build(nst, { snapshot: DUNDER, purpose: 'export' }).blocks.plan.origin, 'template');
  assert.ok(build(nst, { snapshot: DUNDER }).issues.unconfirmedCarried.includes(next.plan.id));
  const ok = EDITS.apply(nst, { op: 'confirm', id: 'plan' }, { clock: NOW, author: 'Pat', loaded });
  assert.equal(build(ok, { snapshot: DUNDER, purpose: 'export' }).blocks.plan.origin, 'msp');
});

test('L20: no failing check → no invented risk; no-evidence checks are named as such; the default plan and ask still read', () => {
  const s = shaped((x, k) => { for (const c of x.checks) if (c.key !== 'evidence') { c.status = 'pass'; if (c.pop) c.pop = { ...c.pop, evaluated: c.pop.inScope, passing: c.pop.inScope }; } Object.assign(k('os'), { status: 'none', pop: pop(0, 0, 0, 'endpoints') }); });
  const m = build(stateOf({ frameworks: ['ce'] }), { snapshot: s });
  const sum = summaryOf(m);
  assert.ok(sum.risks.every(r => r.key === null || r.status !== 'pass'));
  const none = sum.risks.find(r => r.key === null);
  assert.ok(none && /Liongard has no current evidence for \d+ checks?:/.test(none.text), JSON.stringify(sum.risks));
  assert.match(m.blocks.plan.text, /keep the evidence current|start with the top risks/);
  assert.ok(sum.ask.text.length > 10);
});

// ---------- L24 ----------
test('L24: remediation CSV has a Client column, Status and Freshness split, Priority pre-filled from severity; count-only', () => {
  const rec = { op: 'recommendation', recommendation: { title: 'MFA', text: 'Roll out MFA', priority: 'P3', effort: 'M', quarter: '2027 Q1', owner: 'Contoso IT', price: '', checks: ['mfa'] } };
  for (const edition of ['client', 'technical']) {
    const m = build(stateOf({ edition, frameworks: ['ce', 'pci', 'gdpr32'] }, [rec]), { snapshot: DUNDER });
    const rows = parse(CSV.remediationCsv(m));
    const H = rows[0];
    for (const h of ['Client', 'Status', 'Freshness', 'Priority']) assert.ok(H.includes(h), h);
    const col = h => H.indexOf(h);
    const body = rows.slice(1).filter(r => r[col('Type')] === 'Liongard check');
    assert.ok(body.length >= 3);
    for (const r of body) {
      assert.equal(r[col('Client')], 'Northwind Demo');
      assert.doesNotMatch(r[col('Status')], /·/);
      assert.ok(['PASS', 'IN PART', 'FAIL', 'NO EVIDENCE'].includes(r[col('Status')]), r[col('Status')]);
      assert.ok(['Current', 'Aging', 'Stale', 'Unknown', ''].includes(r[col('Freshness')]), r[col('Freshness')]);
      const sev = r[col('Severity')];
      const mspRow = r[col('Raised by')].startsWith('Recommendation from');
      assert.equal(r[col('Priority')], mspRow ? 'P3' : CSV.PRIORITY[sev], `${r[col('Reference')]} ${sev}`);
    }
    assert.equal(body.find(r => r[col('Reference')] === 'privMfa')[col('Priority')], 'P1');
    // Count-only whatever the edition (L8): no item name from the snapshot.
    const out = CSV.remediationCsv(m) + CSV.gapCsv(m);
    for (const c of DUNDER.checks) for (const it of c.items || []) if (String(it.t).length > 3) assert.ok(!out.includes(String(it.t)), `${edition}: ${it.t}`);
  }
  // Freshness from the word's modifier (live Astro: "FAIL · AGING").
  assert.deepEqual(CSV.splitWord('FAIL · AGING'), ['FAIL', 'AGING']);
  assert.equal(CSV.freshnessOf('FAIL · AGING', 'aging'), 'Aging');
  assert.equal(CSV.freshnessOf('NO EVIDENCE · STALE', 'stale'), 'Stale');
  assert.equal(CSV.freshnessOf('FAIL', 'current'), 'Current');
  const am = build(stateOf({ frameworks: ['ce'] }), { scenario: 'aging-89d' });
  const ar = parse(CSV.remediationCsv(am));
  const aging = ar.slice(1).filter(r => r[ar[0].indexOf('Freshness')] === 'Aging');
  assert.ok(aging.length > 0, 'the aging scenario gives Aging rows');
  // Gap CSV: Client and the split Status/Freshness too.
  const gm = build(stateOf({ frameworks: ['ce'] }), { scenario: 'stale-91d' });
  const g = parse(CSV.gapCsv(gm));
  const gi = h => g[0].indexOf(h);
  assert.ok(g.slice(1).every(r => r[gi('Client')] === 'Northwind Demo' && !/·/.test(r[gi('Status')])));
  assert.ok(g.slice(1).some(r => r[gi('Status')] === 'NO EVIDENCE' && r[gi('Freshness')] === 'Stale'));
});

// ---------- L13 report wording ----------
test('L13: a Recommended framework left out with no reason of the MSP\'s prints as "Also relevant to this client", never "Excluded by"', () => {
  const st = stateOf({ frameworks: ['ce'], recommended: ['ce', 'pci', 'iso'], reasons: { pci: 'Also relevant, available on request.', iso: 'The client has no ISO programme.' } });
  const m = build(st, { snapshot: DUNDER });
  const basis = m.sections.find(s => s.id === 'basis');
  assert.deepEqual(basis.removed.map(r => [r.packId, r.kind]), [['pci', 'available'], ['iso', 'excluded']]);
  assert.equal(m.blocks['reason:removed|pci'].origin, 'template');
  assert.equal(m.blocks['reason:removed|iso'].origin, 'msp');
  const doc = text(render(m));
  assert.match(doc, /Also relevant to this client Available on request: PCI DSS[^;.]*\./);
  assert.match(doc, /Excluded by Contoso IT The client has no ISO programme\./);
  assert.doesNotMatch(doc, /Excluded by Contoso IT Also relevant/);
  // The linter does not treat the app's neutral line as MSP text.
  assert.ok(!LINT.textsOf(m).some(t => t.blockId === 'reason:removed|pci'));
});
