// Framework-native report layout, render side (package render; spec docs/research/2026-12-01-sample-reports/SPEC.md
// S2b-c, S4, S5, S6, S8, S9, S10, S11, S12, S14, S15, S17, S19; guard-rails G1-G9; owner decisions Q1-Q4, Q6-Q8).
// One or more tests per acceptance check, plus the guard-rail byte scans. Synthetic data only (Northwind Demo).
// The PDF side (one-page cover, no page under 200 characters on A4 and Letter) is test/fw-render.smoke.test.js
// (LGCR_QA=1).
const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const MODEL = require('../src/main/report/model');
const { renderHtml } = require('../src/main/report/render-html');
const { WORDS } = require('../src/main/report/glyphs');
const { loaded, stateOf, build, snap } = require('./helpers/report-fixture');

const clone = v => JSON.parse(JSON.stringify(v));
const render = (m, opts = {}) => renderHtml(m, { fonts: false, ...opts });
const dom = s => new JSDOM(s).window.document;
const sq = s => String(s || '').replace(/\s+/g, ' ').trim();
const ckey = (packId, id) => `c:${loaded.packs[packId].key}:${id}`;
const ALL = Object.keys(loaded.packs).sort();
const report = id => loaded.packs[id].report;
// Every pack in groups of at most four (a report holds four frameworks, D21).
const SETS = [['ce', 'pci', 'e8', 'iso'], ['csf', 'cis-ig1', 'hipaa', 'ins'], ['nis2', 'dora', 'gdpr32', 'popia'], ['ce-plus']];
const doc = (opts, ops = [], b = {}) => { const m = build(stateOf(opts, ops), b); return { m, d: dom(render(m)) }; };
const rowOf = (d, key) => d.querySelector(`[data-ctl="${key}"]`);
// The control-table rows (collapsed) or blocks (expanded / strategy) of one pack.
const rowsOf = (m, d, packId) => Object.values(m.locked.controls).filter(c => c.packId === packId).map(c => rowOf(d, c.key)).filter(Boolean);
// Row cells only: the control row without MSP text (G6 applies to what Liongard prints on a row).
const rowText = el => { const c = el.cloneNode(true); for (const x of c.querySelectorAll('[data-origin="msp"]')) x.remove(); return sq(c.textContent); };

// The loaded packs with every report block and row field removed: "a pack with no report block" (S1, G8).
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

// ---------- S1 / G8 ----------
test('S1/G8: a pack with no report block prints its pack box, tables and legend as before', () => {
  const st = stateOf({ frameworks: ['ce', 'pci', 'iso', 'e8'], primary: 'ce', template: 'qbr' });
  const m = MODEL.build(snap('northwind'), bare(), null, st, '2026-11-30T10:00:00.000Z', { msp: { name: 'Contoso IT' } });
  const out = render(m);
  const d = dom(out);
  // Must-fix report-content: the framework scope cards moved from About this report to Appendix A.
  assert.match(sq(d.querySelector('#sec-appendix-sources').textContent), /Who certifies/, 'old label kept for a pack with no block');
  for (const cls of ['rpt-xref', 'rpt-suggest', 'rpt-notofficial', 'rpt-evref', 'rpt-autofail', 'rpt-seesub', 'rpt-indic', 'rpt-supergroup', 'rpt-grid', 'rpt-strategy', 'rpt-vocab', 'rpt-prep', 'rpt-tocomplete', 'rpt-advisory'])
    assert.equal(d.querySelectorAll(`.${cls}`).length, 0, cls);
  assert.ok(!out.includes('>Liongard result<'), 'header unchanged');
  assert.ok(!out.includes('Formal assessment by'));
  for (const t of d.querySelectorAll('#sec-controls table.rpt-ctltab')) assert.deepEqual([...t.querySelectorAll('thead th')].map(th => th.textContent), ['ID', 'Requirement', 'Result', 'Detail']);
  // IDs print as stored (no display prefix without a block).
  assert.equal(rowOf(d, ckey('iso', '5.1')).querySelector('.rpt-id').textContent, '5.1');
});

test('S1/G8: the renderer branches on report.view, never on a pack id', () => {
  const src = require('node:fs').readFileSync(require.resolve('../src/main/report/render-html.js'), 'utf8');
  for (const id of ALL) assert.ok(!new RegExp(`['"\`]${id.replace('-', '\\-')}['"\`]`).test(src), `render-html.js names pack ${id}`);
  // The same pack data under another id renders the same way: the view comes from the block.
  const m = build(stateOf({ frameworks: ['pci'] }));
  assert.ok(dom(render(m)).querySelector('.rpt-grid'));
});

// ---------- S2 ----------
test('S2: every pack box opens with notOfficial, says "Formal assessment by" and lists its disclaimers; no "Who certifies"', () => {
  for (const set of SETS) {
    const { d } = doc({ frameworks: set, primary: set[0] });
    const basis = d.querySelector('#sec-appendix-sources');   // Must-fix report-content: scope cards are in Appendix A
    assert.ok(!basis.textContent.includes('Who certifies'), set.join());
    const boxes = [...basis.querySelectorAll('.rpt-locked')].filter(b => b.querySelector('h4'));
    for (const id of set) {
      const rep = report(id);
      const box = boxes.find(b => b.querySelector('h4').textContent === loaded.packs[id].name);
      assert.ok(box, id);
      const first = box.querySelector('h4').nextElementSibling;
      assert.equal(sq(first.textContent), sq(rep.notOfficial), `${id}: notOfficial is the first line`);
      assert.match(sq(box.textContent), /Formal assessment by/, id);
      for (const t of rep.disclaimers || []) assert.ok(sq(box.textContent).includes(sq(t)), `${id}: ${t}`);
    }
  }
});

test('S2b: the cover prints each framework\'s notOfficial under its coverage line; S2d and S15 basis sentences print', () => {
  const { m, d } = doc({ frameworks: ['ce', 'pci', 'e8', 'iso'], primary: 'ce' });
  const lis = [...d.querySelectorAll('.rpt-coverage li')];
  assert.equal(lis.length, 4);
  for (const li of lis) {
    const name = li.querySelector('.rpt-fw').textContent;
    const id = Object.keys(loaded.packs).find(k => loaded.packs[k].name === name);
    assert.equal(sq(li.querySelector('.rpt-notofficial').textContent), sq(report(id).notOfficial), id);
    assert.match(li.textContent, /Liongard (tests part of|has current evidence for none of) \d+/);   // Must-fix report-content: never "evidences"
  }
  const basis = sq(d.querySelector('#sec-basis').textContent);
  for (const p of m.locked.basis.points) assert.ok(basis.includes(sq(p)), p);
  // Must-fix report-content: the evidence dates (with the no-sampling sentence) moved to Appendix A.
  assert.ok(sq(d.querySelector('#sec-appendix-sources').textContent).includes(m.locked.basis.sampling));
});

// ---------- S4 ----------
test('S4: the reference prints under the ID in mono small type, in both editions and templates; 4 columns kept', () => {
  for (const edition of ['client', 'technical']) {
    for (const template of ['qbr', 'auditor']) {
      const { m, d } = doc({ frameworks: ['ce', 'hipaa', 'nis2', 'dora'], primary: 'ce', edition, template });
      let n = 0;
      for (const c of Object.values(m.locked.controls)) {
        const el = rowOf(d, c.key);
        if (!el) continue;
        if (c.xref || c.badge) {
          const ref = el.querySelector('.rpt-xref');
          assert.ok(ref, `${edition}/${template} ${c.key}: reference`);
          if (c.xref) assert.ok(ref.textContent.includes(c.xref), c.key);
          if (c.badge) assert.equal(ref.querySelector('.rpt-badge').textContent, c.badge, c.key);
          n++;
        } else assert.equal(el.querySelectorAll('.rpt-xref').length, 0, c.key);
      }
      assert.ok(n > 60, `${edition}/${template}: ${n} references`);
      if (template === 'qbr') {
        for (const t of d.querySelectorAll('#sec-controls table.rpt-ctltab')) {
          assert.equal(t.querySelectorAll('thead th').length, 4);
          for (const tr of t.querySelectorAll('tbody tr:not(.rpt-subhead)')) assert.equal(tr.children.length, 4);   // the "Not monitored" subhead spans the 4
          // The reference sits in the ID cell (a second line), never in a column of its own.
          for (const ref of t.querySelectorAll('.rpt-xref')) assert.equal(ref.closest('th, td').getAttribute('scope'), 'row');
        }
      }
    }
  }
  const css = require('node:fs').readFileSync(require.resolve('../src/main/report/report.css'), 'utf8');
  assert.match(css, /\.rpt-xref\{[^}]*var\(--r-mono\)/, 'mono');
  assert.match(css, /\.rpt-xref\{[^}]*6\.8pt/, 'small');
  assert.match(css, /\.rpt-xref\{[^}]*display:block/, 'second line');
});

test('S4/S10: ISO prints IDs with the A. display prefix everywhere it prints an ID; keys unchanged', () => {
  const { m, d } = doc({ frameworks: ['iso'], template: 'qbr' });
  const c = m.locked.controls[ckey('iso', '5.1')];
  assert.equal(c.id, '5.1');
  assert.equal(rowOf(d, c.key).querySelector('.rpt-id').textContent, 'A.5.1');
  for (const id of d.querySelectorAll('#sec-controls [data-ctl] .rpt-id')) assert.match(id.textContent, /^A\.\d/);
});

// ---------- S5 ----------
test('S5a (Q1): every control table of a framework with a report block says "Liongard result"', () => {
  for (const set of SETS) {
    const { d } = doc({ frameworks: set, primary: set[0] });
    const tabs = d.querySelectorAll('#sec-controls table.rpt-ctltab');
    for (const t of tabs) assert.equal(t.querySelectorAll('thead th')[2].textContent, 'Liongard result', set.join());
    for (const t of d.querySelectorAll('#sec-results .rpt-fwres > table:not(.rpt-grid):not(.rpt-strategy)')) assert.equal(t.querySelector('thead th').textContent, 'Liongard result');
  }
});

test('S5b/c: CE, PCI and E8 legends show their nearest-term column, the indicative footnote and the notes', () => {
  const { m, d } = doc({ frameworks: ['ce', 'pci', 'e8', 'iso'], primary: 'ce' });
  for (const secId of ['appendix-method']) {   // Must-fix report-content: the legend prints once, in Appendix B
    const sec = d.querySelector(`#sec-${secId}`);
    for (const id of ['ce', 'pci', 'e8']) {
      const v = m.locked.basis.vocab.find(x => x.packId === id);
      const t = [...sec.querySelectorAll('.rpt-vocab')].find(x => x.querySelector('caption').textContent.startsWith(loaded.packs[id].name));
      assert.ok(t, `${secId}/${id}`);
      assert.equal(t.querySelectorAll('thead th')[1].textContent, report(id).vocab.label);
      for (const r of v.rows) if (r.term) assert.ok(sq(t.textContent).includes(sq(r.term)), `${id} ${r.word}`);
      assert.ok(t.textContent.includes('Indicative only: the formal finding is the assessor\'s.'), id);
      for (const n of v.notes) assert.ok(sq(t.textContent).includes(sq(n.text)), `${id} note ${n.key}`);
    }
  }
  // PCI notes: ATTESTED and RISK ACCEPTED are footnoted, not renamed (Q3).
  const pci = sq(d.querySelector('#sec-appendix-method').textContent);
  assert.ok(pci.includes(sq(report('pci').vocab.notes.attested)));
  assert.ok(pci.includes(sq(report('pci').vocab.notes.risk)));
  // NOT ASSESSED prints as NOT TESTED BY LIONGARD (must-fix report-content); every other chip word is unchanged.
  for (const c of d.querySelectorAll('.rpt-chip')) assert.ok([...WORDS, 'NOT TESTED BY LIONGARD'].includes(c.querySelector('.rpt-chip-w').textContent));
});

test('S5d/G6: client-owned vocabularies print "Suggested …" per row; assessor terms never print on a PCI, E8 or CE row', () => {
  const { m, d } = doc({ frameworks: ['iso', 'csf', 'hipaa', 'ins'], primary: 'iso' });
  for (const id of ['iso', 'csf', 'hipaa', 'ins']) {
    for (const el of rowsOf(m, d, id)) {
      const s = el.querySelector('.rpt-suggest');
      const c = m.locked.controls[el.getAttribute('data-ctl')];
      if (c.subRows) continue;
      assert.ok(s, `${id} ${c.id}`);
      assert.ok(s.textContent.startsWith(report(id).vocab.label), s.textContent);
      assert.match(report(id).vocab.label, /^Suggested/);
    }
  }
  for (const template of ['qbr', 'auditor']) {
    const r = doc({ frameworks: ['ce', 'pci', 'e8', 'ce-plus'], primary: 'ce', template });
    for (const id of ['ce', 'pci', 'e8', 'ce-plus']) {
      for (const el of rowsOf(r.m, r.d, id)) {
        assert.equal(el.querySelectorAll('.rpt-suggest').length, 0);
        const t = rowText(el);
        for (const w of [/\bIn Place\b/, /\bNot in Place\b/, /\bEffective\b/, /\bIneffective\b/, /\bCompliant\b/, /\bNon-compliant\b/]) assert.doesNotMatch(t, w, `${template} ${id} ${el.getAttribute('data-ctl')}`);
      }
    }
  }
});

// ---------- S6 / S8 ----------
test('S6: the PCI control section shows the six goal headings over Req 1-12 in order', () => {
  const { d } = doc({ frameworks: ['pci'] });
  const sec = d.querySelector('#sec-controls');
  const goals = [...sec.querySelectorAll('h4.rpt-supergroup')].map(h => h.textContent);
  assert.deepEqual(goals, report('pci').superGroups.map(s => s.title));
  const order = [...sec.querySelectorAll('h4.rpt-supergroup, h5.rpt-group')].map(h => h.textContent);
  const want = report('pci').superGroups.flatMap(s => [s.title, ...s.groups.map(g => loaded.packs.pci.groups[g])]);
  assert.deepEqual(order, want);
});

test('S8 (Q4): the PCI summary grid prints 12 requirement rows with counts per status; principals show "see sub-requirements"', () => {
  const s = clone(snap('northwind'));
  const { m, d } = doc({ frameworks: ['pci'] }, [], { snapshot: s });
  const grid = d.querySelector('#sec-results table.rpt-grid');
  assert.ok(grid);
  assert.match(grid.querySelector('caption').textContent, /^Our statuses, not PCI DSS findings/);
  const rows = [...grid.querySelectorAll('tbody tr:not(.rpt-gridsuper)')];
  assert.equal(rows.length, 12);
  const heads = [...grid.querySelectorAll('thead th')].map(t => t.textContent).slice(1);
  const g8 = m.sections.find(x => x.id === 'results').rows[0].grid.rows.find(r => r.group === '8');
  const tr8 = rows.find(r => r.querySelector('th').textContent.startsWith('Req 8'));
  const cell = w => tr8.children[heads.indexOf(w) + 1].textContent;
  assert.ok(g8.counts.FAIL > 0 && g8.counts['IN PART'] > 0, 'Req 8 has FAIL and IN PART in Northwind');
  assert.equal(cell('FAIL'), String(g8.counts.FAIL));
  assert.equal(cell('IN PART'), String(g8.counts['IN PART']));
  // Every word that occurs has a column; no single roll-up word per requirement.
  // NOT ASSESSED prints as NOT TESTED BY LIONGARD (must-fix report-content).
  const shown = w => (w === 'NOT ASSESSED' ? 'NOT TESTED BY LIONGARD' : w);
  for (const r of m.sections.find(x => x.id === 'results').rows[0].grid.rows) for (const w of Object.keys(r.counts)) assert.ok(heads.includes(shown(w)), w);
  assert.equal(grid.querySelectorAll('.rpt-chip').length, 0);
  // Principal rows: the text, no chip.
  const principals = Object.values(m.locked.controls).filter(c => c.subRows && c.subRows.length);
  assert.ok(principals.length >= 5);
  for (const c of principals) {
    const el = rowOf(d, c.key);
    assert.equal(el.querySelectorAll('.rpt-chip').length, 0, c.id);
    assert.equal(el.querySelector('.rpt-seesub').textContent, 'see sub-requirements');
  }
  // GR-5: no percentage in the results section.
  assert.ok(!d.querySelector('#sec-results').textContent.includes('%'));
});

// ---------- S9 ----------
test('S9 (Q2): E8 prints an 8-row strategy table, one capped overall line in a qualified form, and never "achieved"', () => {
  for (const scenario of ['northwind', 'empty-env', 'all-errored', 'stale-91d', 'backup-2019']) {
    const { m, d } = doc({ frameworks: ['e8'] }, [], { scenario });
    // Must-fix report-content (readiness gate): with no current Liongard evidence E8 prints as "Evidence readiness",
    // with no strategy table; the model's overall line is still a qualified form.
    if (m.locked.frameworks[0].monitoring.readiness === 'none') {
      assert.equal(d.querySelector('#sec-results table.rpt-strategy'), null, scenario);
      assert.match(sq(d.querySelector('#sec-results').textContent), /Evidence readiness: Essential Eight/, scenario);
      assert.match(m.locked.frameworks[0].strategy.overall, /^Maturity Level One not demonstrated$/, scenario);
      assert.doesNotMatch(render(m), /achieved/i, scenario);
      continue;
    }
    const t = d.querySelector('#sec-results table.rpt-strategy');
    assert.equal(t.querySelectorAll('tbody tr').length, 8, scenario);
    assert.deepEqual([...t.querySelectorAll('thead th')].map(x => x.textContent), ['Strategy', 'Target', 'Liongard result', 'Evidence type', 'Indicative line']);
    for (const tr of t.querySelectorAll('tbody tr')) {
      assert.equal(tr.children[1].textContent, 'Maturity Level One');
      assert.match(tr.children[4].textContent, /^ML1 (not met on Liongard evidence|not demonstrated|indicated \(not assessed under ASD's process\))$/);
    }
    const overall = sq(d.querySelector('#sec-results .rpt-overall').textContent);
    assert.ok(overall.endsWith(`${m.locked.frameworks[0].strategy.overall}.`), overall);
    assert.match(overall, /Maturity Level One (not met on Liongard evidence|not demonstrated|indicated)/);
    assert.equal(d.querySelectorAll('.rpt-overall').length, 1);
    assert.doesNotMatch(render(m), /achieved/i, scenario);
  }
  // Empty evidence: "not demonstrated", never met or indicated (the readiness gate prints no strategy table).
  assert.match(doc({ frameworks: ['e8'] }, [], { scenario: 'empty-env' }).m.locked.frameworks[0].strategy.overall, /Maturity Level One not demonstrated/);
});

test('S9: attested strategies show evidence type "Client statement"; the control section prints ASD\'s four prompts', () => {
  const key = ckey('e8', 'E8-AC');
  const { m, d } = doc({ frameworks: ['e8'] }, [{ op: 'attest', controlKey: key, who: 'Dana Client', role: 'IT lead', document: 'Policy v2', date: '2026-11-01' }]);
  assert.equal(m.locked.controls[key].word, 'ATTESTED');
  const tr = [...d.querySelectorAll('#sec-results table.rpt-strategy tbody tr')].find(r => r.textContent.includes('E8-AC'));
  assert.equal(tr.children[3].textContent, 'Client statement');
  for (const template of ['qbr', 'auditor']) {
    const r = doc({ frameworks: ['e8'], template });
    for (const el of rowsOf(r.m, r.d, 'e8')) {
      const dts = [...el.querySelectorAll('.rpt-prompts > dt')].map(x => x.textContent);
      assert.deepEqual(dts, ['Requirement met?', 'How Liongard tested', 'What was found', 'Why this result'], template);
      assert.ok(el.querySelector('.rpt-prompts .rpt-indic'), 'indicative line under the chip');
    }
  }
});

// ---------- S10 / S11 (Q7) ----------
test('S10: the ISO section is "Annex A control status (input to your Statement of Applicability)", with theme lines and A. refs', () => {
  const { m, d } = doc({ frameworks: ['iso'] });
  const sec = d.querySelector('#sec-controls');
  assert.match(sec.querySelector('h3').textContent, /Annex A control status \(input to your Statement of Applicability\)$/);
  for (const t of sec.querySelectorAll('table.rpt-ctltab')) assert.deepEqual([...t.querySelectorAll('thead th')].map(x => x.textContent), ['Ref', 'Control', 'Liongard result', 'Evidence']);
  const lines = [...sec.querySelectorAll('.rpt-groupline')].map(p => p.textContent);
  assert.equal(lines.length, 4);
  for (const l of lines) assert.match(l, /^\d+ of \d+ controls with technical evidence$/);
  for (const el of rowsOf(m, d, 'iso')) assert.match(el.querySelector('.rpt-suggest').textContent, /^Suggested implementation status: (Implemented, on what Liongard tested|Partially implemented|Not implemented|Not implemented \(risk accepted\)|Client to decide)$/);
});

test('S10/S11 (Q7): Applicable, Justification, Owner, Last reviewed and Priority, Goals print blank in the auditor template only', () => {
  const q = doc({ frameworks: ['iso', 'csf'], template: 'qbr' });
  assert.equal(q.d.querySelectorAll('.rpt-tocomplete').length, 0, 'never in the client QBR PDF');
  for (const w of ['Justification', 'Last reviewed']) assert.ok(!q.d.querySelector('#sec-controls').textContent.includes(w), w);
  const a = doc({ frameworks: ['iso', 'csf'], template: 'auditor' });
  for (const [id, cols] of [['iso', ['Applicable', 'Justification', 'Owner', 'Last reviewed']], ['csf', ['Priority', 'Goals']]]) {
    for (const el of rowsOf(a.m, a.d, id)) {
      const box = el.querySelector('.rpt-tocomplete');
      assert.ok(box, `${id} ${el.getAttribute('data-ctl')}`);
      assert.deepEqual([...box.querySelectorAll('dt')].map(x => x.textContent), cols);
      for (const dd of box.querySelectorAll('dd')) assert.equal(dd.textContent, '', 'blank for the client');
    }
  }
  // Template flags (owned here): the auditor template asks for them, the QBR template does not.
  assert.equal(require('../src/main/report/templates/auditor.json').clientColumns, true);
  assert.equal(require('../src/main/report/templates/qbr.json').clientColumns, false);
});

test('S11: CSF prints "CSF 2.0 Current Profile (technical evidence)" with Outcome rows, a checks rating and no Tier', () => {
  const { m, d } = doc({ frameworks: ['csf'] });
  const sec = d.querySelector('#sec-controls');
  assert.match(sec.querySelector('h3').textContent, /CSF 2\.0 Current Profile \(technical evidence\)$/);
  assert.ok(sec.textContent.includes('The CSF outcomes are not a checklist.'));
  for (const t of sec.querySelectorAll('table.rpt-ctltab')) assert.deepEqual([...t.querySelectorAll('thead th')].map(x => x.textContent), ['Identifier', 'Outcome', 'Liongard result', 'Practices (Liongard evidence and attestations)']);
  for (const el of rowsOf(m, d, 'csf')) {
    const c = m.locked.controls[el.getAttribute('data-ctl')];
    if (c.checkRating) assert.equal(el.querySelector('.rpt-rating').textContent, `Rating: ${c.checkRating.text}`);
    else assert.equal(el.querySelectorAll('.rpt-rating').length, 0);
  }
  assert.ok(d.querySelectorAll('.rpt-rating').length > 0);
  assert.doesNotMatch(render(m), /Tier \d/);
  assert.ok(!sec.textContent.includes('%'));
});

// ---------- S12 ----------
test('S12: CE A7.R4 (and every autoFail row) carries the marker under the chip; flagged key findings say so; never "you will fail"', () => {
  for (const id of ['ce', 'ce-plus']) {
    const { m, d } = doc({ frameworks: [id] });
    const flagged = Object.values(m.locked.controls).filter(c => c.autoFail);
    assert.deepEqual(flagged.map(c => c.id).sort(), ['A6.R3', 'A6.R4', 'A7.R4']);
    for (const c of flagged) assert.equal(rowOf(d, c.key).querySelector('.rpt-autofail').textContent, MODEL.TEXT.autoFail, c.id);
    assert.equal(d.querySelectorAll('.rpt-autofail').length, 3);
    const out = render(m);
    assert.doesNotMatch(out, /you will fail/i);
    const f = m.sections.find(s => s.id === 'findings').checks.filter(x => x.autoFail);
    const items = [...d.querySelectorAll('#sec-findings .rpt-item')];
    f.forEach((x, i) => assert.match(sq(items[i].textContent), /Flagged.*automatic fail of the self-assessment/, x.key));
  }
});

// ---------- S14 ----------
test('S14: CE+ prints the preparation list on TS.Scope and TC1-TC5; those rows are never PASS or FAIL', () => {
  for (const template of ['qbr', 'auditor']) {
    for (const scenario of ['northwind', 'all-errored']) {
      const { m, d } = doc({ frameworks: ['ce-plus'], template }, [], { scenario });
      const tc = Object.values(m.locked.controls).filter(c => c.prep);
      assert.deepEqual(tc.map(c => c.id).sort(), ['TC1', 'TC2', 'TC3', 'TC4', 'TC5', 'TS.Scope']);
      for (const c of tc) {
        // Re-check: a readiness report has no control section; the outside-view row carries the preparation list.
        const el = m.meta.readiness ? d.querySelector(`#sec-outside [data-out="${c.key}"]`) : rowOf(d, c.key);
        const prep = el.querySelector('.rpt-prep');
        assert.equal(prep.querySelector('.rpt-prep-h').textContent, 'Before the Certification Body\'s test');
        assert.deepEqual([...prep.querySelectorAll('li')].map(li => sq(li.textContent)), c.prep.map(sq));
        const words = [...el.querySelectorAll('.rpt-chip-w')].map(w => w.textContent);
        assert.ok(words.length, c.id);
        for (const w of words) assert.ok(!/^(PASS|FAIL)\b/.test(w), `${template}/${scenario} ${c.id}: ${w}`);
      }
    }
  }
});

// ---------- S15 ----------
test('S15: Appendix A lists the evidence index; every control with a Liongard result cites EV refs that exist there', () => {
  for (const edition of ['client', 'technical']) {
    const key = ckey('ce', 'A2.R1');
    const { m, d } = doc({ frameworks: ['ce', 'pci', 'e8', 'iso'], primary: 'ce', edition }, [{ op: 'attest', controlKey: key, who: 'Dana Client', role: 'IT lead', document: 'Scope list', date: '2026-11-01' }]);
    const app = d.querySelector('#sec-appendix-sources');
    const refs = new Set([...app.querySelectorAll('.rpt-evindex li .rpt-mono')].map(x => x.textContent));
    assert.equal(refs.size, m.locked.evidenceIndex.length);
    assert.ok(refs.size > 5);
    for (const c of Object.values(m.locked.controls)) {
      const el = rowOf(d, c.key);
      if (!el) continue;
      const line = el.querySelector('.rpt-evref') || [...el.querySelectorAll('dt')].find(x => x.textContent === 'Evidence');
      if (['pass', 'partial', 'inpart', 'fail', 'risk'].includes(c.status)) {
        const cited = (sq(el.textContent).match(/EV-\d\d/g) || []);
        assert.ok(cited.length, `${edition} ${c.key}: cites an EV ref`);
        for (const r of cited) assert.ok(refs.has(r), `${c.key}: ${r} in Appendix A`);
      }
      assert.ok(line, `${c.key}: evidence line`);
    }
    assert.ok(sq(rowOf(d, key).textContent).includes('Client statement'), 'attested row says Client statement');
  }
});

// ---------- S17 ----------
test('S17: "Where the evidence shows controls working" lists only PASS checks, with the controls they support; empty state', () => {
  const { m, d } = doc({ frameworks: ['ce', 'pci'], primary: 'ce' });
  const sec = d.querySelector('#sec-working');
  assert.ok(sec);
  assert.equal(sec.querySelector('h2').textContent, 'Where the evidence shows controls working');
  const want = m.sections.find(s => s.id === 'working').checks;
  assert.ok(want.length > 0);
  const items = [...sec.querySelectorAll('.rpt-item')];
  assert.equal(items.length, want.length);
  for (const [i, it] of items.entries()) {
    assert.equal(it.querySelector('h3').textContent, want[i].name);
    assert.equal(m.locked.checks[want[i].key].status, 'pass');
    for (const w of it.querySelectorAll('.rpt-chip-w')) assert.equal(w.textContent, 'PASS');
  }
  assert.ok(sec.textContent.includes('At the time of collection and based on the evidence Liongard read.'));
  // Must-fix report-content: an empty section is dropped; its one line prints in the executive summary instead.
  const ed = doc({ frameworks: ['ce'] }, [], { scenario: 'all-errored' }).d;
  assert.equal(ed.querySelector('#sec-working'), null);
  assert.ok(ed.querySelector('#sec-summary .rpt-noworking').textContent.includes('No check passed in full on this evidence.'));
});

// ---------- S19 ----------
test('S19: recommendations print retest date, resources and delivery; a CE-primary report prints backup under the advisory note', () => {
  const s = clone(snap('northwind'));
  const b = s.checks.find(c => c.key === 'backup');
  Object.assign(b, { status: 'fail', noEvidence: null });
  b.pop = { inScope: 4, evaluated: 4, passing: 2, unit: 'backup systems reporting' };
  const rec = { title: 'Roll out MFA', text: 'Enrol everyone', checks: ['mfa'], retestOn: '2027-02-15', resources: 'Two engineer days', delivery: 'external' };
  const { m, d } = doc({ frameworks: ['ce', 'gdpr32'], primary: 'ce' }, [{ op: 'recommendation', recommendation: rec }, { op: 'recommendation', recommendation: { title: 'Fix backups', checks: ['backup'] } }], { snapshot: s });
  const sec = d.querySelector('#sec-recommendations');
  const box = [...sec.querySelectorAll('[data-origin="msp"]')].find(x => x.textContent.includes('Roll out MFA'));
  const facts = Object.fromEntries([...box.querySelectorAll('dt')].map(dt => [dt.textContent, dt.nextElementSibling.textContent]));
  assert.equal(facts['Retest by'], '15 Feb 2027');
  assert.equal(facts.Delivery, 'External (MSP)');
  assert.ok(box.textContent.includes('Two engineer days'));
  const adv = sec.querySelector('h3.rpt-advisory');
  assert.equal(adv.textContent, 'Advisory note (not a Cyber Essentials v3.3 requirement)');
  // Everything after the advisory heading is advisory; the backup action is there, and nothing CE asks for is.
  const after = [];
  for (let n = adv.nextElementSibling; n; n = n.nextElementSibling) after.push(n);
  const titles = after.filter(n => n.classList.contains('rpt-item')).map(n => n.querySelector('h3').textContent.replace(/^\d+\. /, ''));
  assert.ok(titles.includes(m.locked.checks.backup.name), titles.join());
  const advKeys = new Set(m.sections.find(x => x.id === 'recommendations').groups.filter(g => g.advisory).map(g => m.locked.checks[g.check].name));
  assert.deepEqual(new Set(titles), advKeys);
  // A non-CE-primary report has no advisory heading for the same data unless its own primary does not cite backup.
  assert.equal(doc({ frameworks: ['gdpr32', 'ce'], primary: 'gdpr32' }, [], { snapshot: s }).d.querySelectorAll('h3.rpt-advisory').length,
    doc({ frameworks: ['gdpr32', 'ce'], primary: 'gdpr32' }, [], { snapshot: s }).m.sections.find(x => x.id === 'recommendations').groups.some(g => g.advisory) ? 1 : 0);
});

// ---------- Guard-rails (byte scans) ----------
const FORMS = ['Report on Compliance', 'Attestation of Compliance', 'Self-Assessment Questionnaire', 'Compensating Controls Worksheet', 'Readiness Action Plan', 'Essential Eight Assessment Report', 'Certification audit report', 'Surveillance audit report', 'Risk Report', 'Detailed Report', 'Register of information', 'Article 27 report', 'Supplemental Application'];
test('G1-G7: no "Who certifies", no official form name as a title, no "achieved", no assessor verdict on a PCI/E8/CE row, no marks', () => {
  for (const template of ['qbr', 'auditor']) {
    for (const edition of ['client', 'technical']) {
      for (const set of SETS) {
        const { m, d } = doc({ frameworks: set, primary: set[0], template, edition });
        const out = render(m);
        assert.ok(!out.includes('Who certifies'), set.join());
        // G1: titles (document title, headings, captions, labels) never carry an official form name, except
        // "input to your Statement of Applicability".
        const titles = [d.title, ...[...d.querySelectorAll('h1, h2, h3, h4, h5, h6, caption, .rpt-label')].map(h => h.textContent)];
        for (const t of titles) {
          for (const f of FORMS) assert.ok(!t.toLowerCase().includes(f.toLowerCase()), `${set}: title "${t}"`);
          if (/Statement of Applicability/.test(t)) assert.match(t, /input to your Statement of Applicability/);
        }
        // G3: the document and section titles never claim a result.
        for (const t of [d.title, ...[...d.querySelectorAll('h1, h2')].map(h => h.textContent)]) assert.doesNotMatch(t, /\b(compliant|certified|accredited|approved|validated|ready|achieved)\b/i, t);
        // "achieved": never in the E8 sense; CSF's client-owned "Not achieved" status vocabulary is the pack's (see notes).
        assert.doesNotMatch(out, /(ML\s?\d|Maturity Level \w+)[^.<]{0,12}achieved|achieved Maturity Level/i);
        if (!set.includes('csf')) assert.doesNotMatch(out, /achieved/i, set.join());
        // G6: assessor terms never on a row of an assessor-vocabulary framework.
        for (const id of set.filter(i => report(i).vocab && report(i).vocab.owner === 'assessor')) {
          for (const el of rowsOf(m, d, id)) assert.doesNotMatch(rowText(el), /\bIn Place\b|\bNot in Place\b|\bEffective\b|\bCompliant\b/, `${id} ${el.getAttribute('data-ctl')}`);
        }
        // G2: no images other than the MSP/client logos; no check-mark glyph next to a framework name.
        assert.equal(d.querySelectorAll('img').length, 0);
        assert.doesNotMatch(out, /[✓✔☑]/);
        // G4: no assessor-only fields.
        assert.doesNotMatch(out, /Certificate number|Lead Assessor|QSA signature|recommendation for certification|date of assessment visit/i);
      }
    }
  }
});

test('G7: RISK ACCEPTED still prints FAIL beside it, NO EVIDENCE never maps to a passing term in any framework view', () => {
  const key = ckey('pci', '8.4.2');
  const st = stateOf({ frameworks: ['pci', 'e8', 'iso', 'csf'], primary: 'pci' });
  const m0 = build(st);
  const c0 = m0.locked.controls[key];
  const ops = c0 && ['fail', 'partial', 'inpart'].includes(c0.status) ? [{ op: 'risk', controlKey: key, approver: 'Dana Client', reason: 'Legacy kiosk', until: '2027-03-01' }] : [];
  const { m, d } = doc({ frameworks: ['pci', 'e8', 'iso', 'csf'], primary: 'pci' }, ops);
  if (ops.length) {
    const words = [...rowOf(d, key).querySelectorAll('.rpt-chip-w')].map(w => w.textContent);
    assert.deepEqual(words.slice(0, 2), ['FAIL', 'RISK ACCEPTED']);
  }
  for (const c of Object.values(m.locked.controls).filter(x => x.word.startsWith('NO EVIDENCE'))) {
    const el = rowOf(d, c.key);
    if (!el) continue;
    assert.doesNotMatch(rowText(el), /Implemented, on what|Achieved, on what|\bPASS\b/, c.key);
  }
});

test('escaping: framework-native strings from the model are escaped in every new place they print', () => {
  const bad = '<img src=x onerror=alert(1)>';
  const m = build(stateOf({ frameworks: ['ce', 'pci', 'e8', 'iso'], primary: 'ce', template: 'auditor' }));
  for (const c of Object.values(m.locked.controls)) {
    c.xref = bad; c.badge = 'R';
    if (c.suggested) c.suggested.term = bad;
    if (c.prep) c.prep = [bad];
    if (c.autoFail) c.autoFailText = bad;
    if (c.indicative) c.indicative = bad;
    if (c.subRows) c.principalText = bad;
    c.evRefs = [bad];
  }
  for (const f of m.locked.frameworks) { f.report.notOfficial = bad; f.report.refLabel = bad; f.report.disclaimers = [bad]; }
  for (const p of m.locked.basis.packs) { p.notOfficial = bad; p.disclaimers = [bad]; }
  for (const v of m.locked.basis.vocab) { v.label = bad; v.rows.forEach(r => { r.term = bad; }); v.notes.forEach(n => { n.text = bad; }); }
  m.locked.evidenceIndex.forEach(e => { e.inspector = bad; });
  const out = render(m);
  const d = dom(out);
  assert.equal(d.querySelectorAll('img').length, 0);
  assert.ok(!out.includes(bad));
  assert.ok(out.includes('&lt;img src=x onerror=alert(1)&gt;'));
});
