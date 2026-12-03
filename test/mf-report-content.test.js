// Must-fix report-content (2 Dec 2026 review: docs/reviews/2026-12-02-report-review/{ui-designer,cybersecurity-specialist}.md;
// notes docs/build/mf-report-content.md). One or more tests per item of the package brief. Synthetic data only (Northwind
// Demo scenarios); no Liongard call, no userData.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const MODEL = require('../src/main/report/model');
const CSV = require('../src/main/report/csv');
const BRAND = require('../src/main/report/brand');
const { renderHtml } = require('../src/main/report/render-html');
const { loaded, stateOf, build, snap, controlWith } = require('./helpers/report-fixture');

const render = (m, o = {}) => renderHtml(m, { fonts: false, ...o });
const dom = s => new JSDOM(s).window.document;
const sq = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const txt = el => sq(el ? el.textContent : '');
const doc = (opts, ops = [], b = {}) => { const m = build(stateOf(opts, ops), b); const h = render(m); return { m, h, d: dom(h) }; };
const fwOf = (m, id) => m.locked.frameworks.find(f => f.id === id);
const CSS = fs.readFileSync(path.join(__dirname, '../src/main/report/report.css'), 'utf8');
const EN = JSON.parse(fs.readFileSync(path.join(__dirname, '../src/main/report/i18n/en.json'), 'utf8'));
const SETS = [['ce', 'pci', 'gdpr32'], ['ce-plus', 'hipaa', 'ins', 'csf'], ['nis2', 'dora', 'popia', 'e8'], ['cis-ig1', 'iso']];
const SCENARIOS = ['northwind', 'empty-env', 'stale-91d', 'all-errored', 'mfa-46-of-47', 'backup-2019'];
const COV_RE = /^Liongard (tests part of \d+ of \d+ [\w /+-]+?; it fully tests none\.|tests \d+ of \d+ [\w /+-]+?: \d+ in full, the rest in part\.|has current evidence for none of the \d+ [\w /+-]+? yet; it can test part of \d+ once their sources report\.)$/;

// ---------- 1. Coverage wording: three numbers, never "evidences" ----------
test('coverage: "tests part of X of Y; it fully tests none" (only when true), the outside split, and the population line', () => {
  for (const scenario of SCENARIOS) {
    for (const set of SETS) {
      const { m, h, d } = doc({ frameworks: set, primary: set[0] }, [], { scenario });
      assert.doesNotMatch(h, /Liongard evidences \d/, `${scenario} ${set}: never "evidences N of M"`);
      for (const fw of m.locked.frameworks) {
        const mo = fw.monitoring;
        const f = k => m.locked.facts[`fw.${fw.id}.${k}`];
        assert.match(mo.lines.tested, COV_RE, `${scenario}/${fw.id}`);
        // "fully tests none" only when no row rated full has a Liongard result.
        const full = Object.values(m.locked.controls).filter(c => c.packId === fw.id && c.rating === 'full' && ['pass', 'partial', 'inpart', 'fail', 'risk'].includes(c.status)).length;
        assert.equal(/fully tests none/.test(mo.lines.tested), mo.evidenced > 0 && full === 0, `${scenario}/${fw.id}: "none" only when true`);
        // Tested + no data + outside = every control of the framework (the three numbers add up).
        assert.equal(mo.evidenced + mo.noData + mo.outside, f('total'), `${scenario}/${fw.id}: the numbers add up`);
        assert.equal(mo.statement + mo.other, mo.outside);
        if (mo.outside && mo.statement && mo.other) assert.equal(mo.lines.outside, `${mo.outside} are outside Liongard's view: ${mo.statement} need a statement from you or your IT provider, ${mo.other} need evidence from another source.`);
        // On the cover, and again on the framework's first page in Results and in the control section.
        const li = [...d.querySelectorAll('.rpt-coverage li')].find(x => x.querySelector('.rpt-fw').textContent === fw.name);
        assert.ok(txt(li).includes(mo.lines.tested), `${scenario}/${fw.id}: cover`);
        if (mo.lines.outside) assert.ok(txt(li).includes(mo.lines.outside), `${scenario}/${fw.id}: cover outside`);
        assert.ok(txt(d.querySelector('#sec-results')).includes(mo.lines.tested), `${scenario}/${fw.id}: results`);
        // An evidence readiness report keeps only the compact one-line list of every control (AC-14), no full tables.
        if (m.meta.readiness) assert.equal(d.querySelectorAll('#sec-controls table.rpt-ctltab').length, 0, `${scenario}: readiness, no full control tables`);
        else assert.ok(txt(d.querySelector('#sec-controls')).includes(mo.lines.tested), `${scenario}/${fw.id}: controls`);
      }
    }
  }
});

test('coverage: the population line names the unmanaged endpoints when a framework reads devices (engine-truth numbers)', () => {
  const { m, d } = doc({ frameworks: ['ce', 'gdpr32'], primary: 'ce' });
  const ce = fwOf(m, 'ce').monitoring;
  assert.ok(ce.population && ce.population.unmanaged > 0, 'Northwind has unmanaged endpoints');
  assert.equal(ce.lines.population, `${ce.population.unmanaged} endpoints seen are not managed and are not covered by any device result.`);
  // On the cover once (the same line for every framework that reads devices), and on each framework's first page.
  assert.ok(txt(d.querySelector('#sec-cover .rpt-covpop')).includes(ce.lines.population));
  assert.ok(txt(d.querySelector('#sec-results')).includes(ce.lines.population));
  // engine-truth's numbers are carried (renamed: no "achieved" in the model, E8 guard-rail).
  assert.ok(ce.numbers && ce.numbers.method && ce.numbers.results && ce.numbers.population);
  assert.equal(ce.numbers.population.devices.unmanaged, ce.population.unmanaged);
  assert.doesNotMatch(JSON.stringify(ce), /achieved/i);
});

test('coverage: without engine-truth\'s coverage.js the model falls back to its own counts (defensive)', () => {
  const covPath = require.resolve('../src/main/report/coverage');
  const modelPath = require.resolve('../src/main/report/model');
  const saved = { cov: require.cache[covPath], model: require.cache[modelPath] };
  try {
    require.cache[covPath] = { id: covPath, filename: covPath, loaded: true, exports: {} };   // no coverage()
    delete require.cache[modelPath];
    const M2 = require(modelPath);
    const st = stateOf({ frameworks: ['ce'] });
    const m = M2.build(snap('northwind'), loaded, null, st, '2026-11-30T10:00:00.000Z', { msp: { name: 'Contoso IT' } });
    const mo = m.locked.frameworks[0].monitoring;
    assert.equal(mo.numbers, null);
    assert.match(mo.lines.tested, COV_RE);
    assert.ok(mo.population && mo.population.unmanaged > 0, 'the asset check still gives the population');
  } finally {
    require.cache[covPath] = saved.cov;
    require.cache[modelPath] = saved.model;
  }
});

// ---------- 2. Status renames ----------
test('renames: NOT ASSESSED prints as NOT TESTED BY LIONGARD (same chip class and glyph); the model keeps the word', () => {
  const { m, d } = doc({ frameworks: ['ce', 'pci'], primary: 'ce' });
  const na = Object.values(m.locked.controls).filter(c => c.word.startsWith('NOT ASSESSED'));
  assert.ok(na.length > 5);
  for (const c of na) {
    const el = d.querySelector(`[data-ctl="${c.key}"]`);
    const chip = el && el.querySelector('.rpt-chip');
    if (!chip) continue;   // a principal requirement prints "see sub-requirements" instead of a chip (S8)
    assert.equal(chip.querySelector('.rpt-chip-w').textContent, 'NOT TESTED BY LIONGARD');
    assert.ok(chip.className.includes('rpt-chip--na'), chip.className);
  }
  assert.doesNotMatch(sq(d.body.textContent), /NOT ASSESSED/);
  // The gap CSV prints the same word.
  assert.ok(CSV.gapCsv(m).includes('NOT TESTED BY LIONGARD'));
  assert.ok(!/,NOT ASSESSED,/.test(CSV.gapCsv(m)));
});

test('renames: "Outside this report" never prints; CE reads "Not evidenced here: the client must answer", CE+ keeps its own parenthesis', () => {
  for (const set of [['ce', 'pci'], ['ce-plus', 'iso']]) {
    const { h } = doc({ frameworks: set, primary: set[0] });
    assert.doesNotMatch(h, /Outside this report/i, set.join());
  }
  assert.equal(MODEL.nearestTerm('Outside this report'), 'Not evidenced here: the client must answer');
  assert.equal(MODEL.nearestTerm('Outside this report (CE+ tests are the assessor’s)'), 'Not evidenced here (CE+ tests are the assessor’s)');
  assert.equal(MODEL.nearestTerm('Client to decide'), 'Client to decide');
  const { d } = doc({ frameworks: ['ce'] });
  assert.ok(txt(d.querySelector('#sec-appendix-method')).includes('Not evidenced here: the client must answer'));
});

test('renames: an AWAITING row never prints "Evidence: Not assessed"; NOT TESTED rows say "Not tested by Liongard"', () => {
  for (const template of ['qbr', 'auditor']) {
    const { m, d } = doc({ frameworks: ['ce', 'pci', 'e8'], primary: 'ce', template });
    for (const c of Object.values(m.locked.controls)) {
      const el = d.querySelector(`[data-ctl="${c.key}"]`);
      if (!el) continue;
      assert.doesNotMatch(txt(el), /Evidence:? Not assessed/i, `${template} ${c.key}`);
      if (c.status === 'awaiting') assert.equal(c.evidenceType, 'Client statement needed', c.key);
      if (c.status === 'na' && !c.noEvidence) assert.equal(c.evidenceType, 'Not tested by Liongard', c.key);
    }
  }
});

// ---------- 3. "Not monitored by Liongard" treatment ----------
test('not monitored: --r-out token (print-safe, 4.5:1 on white and on its tint), eye-off mark on every out row', () => {
  const tok = n => (new RegExp(`${n}:(#[0-9A-Fa-f]{6})`).exec(CSS) || [])[1];
  const out = tok('--r-out'), tint = tok('--r-out-tint');
  assert.ok(out && tint);
  assert.ok(BRAND.contrast(out, '#FFFFFF') >= 4.5, `--r-out on white ${BRAND.contrast(out, '#FFFFFF')}`);
  assert.ok(BRAND.contrast(out, tint) >= 4.5, `--r-out on its tint ${BRAND.contrast(out, tint)}`);
  assert.ok(BRAND.contrast('#14202E', tint) >= 4.5, 'ink on the tint');
  // Never brandable: no --r-out rule reads a brand token.
  for (const rule of (CSS.match(/[^{}]*\{[^}]*var\(--r-out[^}]*\}/g) || []).filter(x => !/:root/.test(x))) assert.doesNotMatch(rule, /--r-brand/, rule.slice(0, 80));
  const { m, d } = doc({ frameworks: ['ce'] });
  const outs = Object.values(m.locked.controls).filter(c => c.monitored === false);
  assert.ok(outs.length);
  for (const c of outs) {
    const row = d.querySelector(`#sec-controls [data-ctl="${c.key}"]`);
    assert.ok(row.classList.contains('rpt-out'), c.key);
    assert.ok(row.querySelector('.rpt-outmark svg.rpt-eyeoff'), `${c.key}: eye-off glyph`);
    assert.match(txt(row.querySelector('.rpt-outmark')), /Not monitored by Liongard/);
  }
  // "Not monitored" = attested + awaiting + not tested; NO EVIDENCE stays monitored (an MSP action).
  for (const c of Object.values(m.locked.controls)) {
    assert.equal(c.monitored, ['full', 'partial'].includes(c.rating), c.key);
    if (c.noEvidence) assert.equal(c.monitored, true, `${c.key}: NO EVIDENCE is monitored`);
  }
});

test('not monitored: the cover meter has three segments (brand colour for tested); one framework gets a caption in words', () => {
  assert.match(CSS, /\.rpt-meter \.rpt-meter-on\{background:var\(--r-brand\)\}/);
  assert.match(CSS, /\.rpt-meter-nodata\{/);
  assert.match(CSS, /\.rpt-meter-out\{[^}]*var\(--r-out\)/);
  for (const set of [['ce'], ['ce', 'pci']]) {
  const { m, d } = doc({ frameworks: set, primary: 'ce' });
  for (const li of d.querySelectorAll('.rpt-coverage li')) {
    const fw = m.locked.frameworks.find(f => f.name === li.querySelector('.rpt-fw').textContent);
    const mo = fw.monitoring;
    const seg = cls => { const s = li.querySelector(`.${cls}`); return s ? Number(/flex:(\d+)/.exec(s.getAttribute('style'))[1]) : 0; };
    assert.equal(seg('rpt-meter-on'), mo.evidenced, fw.id);
    assert.equal(seg('rpt-meter-nodata'), mo.noData, fw.id);
    assert.equal(seg('rpt-meter-out'), mo.outside, fw.id);
    // The caption prints on a one-framework cover; with more, the sentence beside the bar carries the same counts (L12).
    if (set.length === 1) assert.equal(txt(li.querySelector('.rpt-meter-cap')), `${mo.evidenced} tested · ${mo.noData} no data · ${mo.outside} not monitored by Liongard`);
    else assert.equal(li.querySelector('.rpt-meter-cap'), null);
  }
  }
});

test('not monitored: the summary tile reads "27 of 37 CE requirements are outside what Liongard monitors. 13 need your statement, 14 …"', () => {
  const { m, d } = doc({ frameworks: ['ce', 'pci'], primary: 'ce' });
  const ce = fwOf(m, 'ce').monitoring;
  const tile = d.querySelector('#sec-summary .rpt-kpi--out[data-out="ce"]');
  assert.ok(tile);
  assert.equal(txt(tile.querySelector('.rpt-kpi-n')), `${ce.outside} of ${ce.total}`);
  assert.equal(txt(tile.querySelector('.rpt-kpi-l')), `Cyber Essentials v3.3 requirements are outside what Liongard monitors. ${ce.statement} need your statement, ${ce.other} need the assessor or another source.`);
  assert.ok(tile.querySelector('svg.rpt-eyeoff'));
  assert.ok(!txt(d.querySelector('#sec-summary')).includes('%'), 'GR-5: no percentage');
});

// ---------- 4. Controls outside Liongard's view ----------
test('outside section: before the control-by-control results in every edition and template, one table per framework', () => {
  for (const [template, edition] of [['qbr', 'client'], ['qbr', 'technical'], ['auditor', 'client'], ['auditor', 'technical']]) {
    const { m, d } = doc({ frameworks: ['ce', 'pci', 'gdpr32'], primary: 'ce', template, edition });
    const secs = [...d.querySelectorAll('main > section')].map(s => s.id);
    assert.ok(secs.indexOf('sec-outside') > 0 && secs.indexOf('sec-outside') === secs.indexOf('sec-controls') - 1, `${template}/${edition}: ${secs}`);
    const sec = d.querySelector('#sec-outside');
    assert.equal(sec.querySelector('h2').textContent, 'Controls outside Liongard\'s view');
    if (edition === 'client') for (const li of sec.querySelectorAll('.rpt-outtypes li')) assert.match(txt(li), /^(Policy or process|Physical|Assessor test|Not yet integrated): /);
    for (const fw of m.locked.frameworks) {
      const want = fw.controls.map(k => m.locked.controls[k]).filter(c => c.monitored === false && !c.hidden);
      const tab = [...sec.querySelectorAll('table.rpt-outtab')].find(t => t.querySelector('caption').textContent.startsWith(fw.name));
      assert.ok(tab, `${fw.id}: table`);
      // Re-check (UI N2): two-line rows; the first header row names the framework (it repeats on every page).
      assert.ok(txt(tab.querySelector('thead tr.rpt-thead-fw')).includes(fw.name), `${fw.id}: framework in the repeated header`);
      assert.deepEqual([...tab.querySelectorAll('thead tr:last-child th')].map(th => th.textContent).slice(1), ['Who closes it', 'Status']);
      const rows = [...tab.querySelectorAll('tbody tr')];
      assert.deepEqual(rows.map(r => r.getAttribute('data-out')), want.map(c => c.key), `${fw.id}: every outside control, in order`);
      for (const c of want) {
        const r = tab.querySelector(`tr[data-out="${c.key}"]`);
        const cells = [...r.children].map(txt);
        assert.ok(cells[0].includes(c.displayId || c.id) && cells[0].includes(c.name), c.key);
        assert.match(cells[0], /(Policy or process|Physical|Assessor test|Not yet integrated) · Evidence to supply: .{10,}/, `${c.key}: type and evidence to supply`);
        // "Why Liongard can't see it": the row's own gap text in the technical edition; one sentence per type in the client edition.
        const why = sq(c.gap || 'Liongard has no test for this control.');
        if (edition === 'technical') assert.ok(cells[0].includes(why), `${c.key}: why (the pack gap, as written)`);
        else assert.ok(!r.querySelector('.rpt-outwhy'), `${c.key}: no per-row why in the client edition`);
        assert.match(cells[1], /^(the client|the IT provider|a third party \(assessor or tester\))$/, c.key);
        assert.match(cells[2], /AWAITING ATTESTATION|NOT TESTED BY LIONGARD|ATTESTED|expired/, c.key);
      }
    }
  }
});

test('outside section: NOT TESTED rows are listed and also requested in "What we need from you"; attested rows show who, date, expiry', () => {
  const probe = build(stateOf({ frameworks: ['ce'] }));
  const aw = controlWith(probe, ['awaiting'], ['ce']);
  const { m, d } = doc({ frameworks: ['ce', 'pci'], primary: 'ce' }, [{ op: 'attest', controlKey: aw.key, who: 'Dana Client', role: 'IT lead', document: 'Scope list', date: '2026-11-01' }]);
  const nt = Object.values(m.locked.controls).filter(c => c.status === 'na' && !c.noEvidence);
  assert.ok(nt.length > 5);
  const needs = m.sections.find(s => s.id === 'needs');
  const requested = new Set(needs.notTested.flatMap(x => x.controls));
  for (const c of nt) {
    assert.ok(d.querySelector(`#sec-outside tr[data-out="${c.key}"]`), `${c.key}: in the outside list`);
    assert.ok(requested.has(c.key), `${c.key}: requested`);
  }
  // Re-check (UI N1): "What we need from you" keeps the counts and points to the outside-view list; no per-control table.
  assert.equal(d.querySelector('#sec-needs table.rpt-needother'), null, 'no duplicate per-control table');
  assert.ok(txt(d.querySelector('#sec-needs')).includes(`Evidence from another source needed: ${requested.size}.`));
  assert.match(txt(d.querySelector('#sec-needs')), /under "Controls outside Liongard’s view"/);
  assert.match(m.sections.find(s => s.id === 'summary').ask.text, /evidence from another source for \d+ controls Liongard does not test/);
  const row = d.querySelector(`#sec-outside tr[data-out="${aw.key}"]`);
  assert.equal(m.locked.controls[aw.key].outside.state, 'attested');
  assert.match(txt(row), /Attested by Dana Client/);
  assert.match(txt(row), /expires/i);
});

// ---------- 5. Control tables split, with subtotals ----------
test('control tables: monitored rows first, then a "Not monitored by Liongard (N)" subhead; results split with subtotals', () => {
  const { m, d } = doc({ frameworks: ['ce', 'pci'], primary: 'ce' });
  for (const t of d.querySelectorAll('#sec-controls table.rpt-ctltab')) {
    const rows = [...t.querySelectorAll('tbody tr')];
    const firstOut = rows.findIndex(r => r.classList.contains('rpt-out') || r.classList.contains('rpt-subhead--out'));
    if (firstOut < 0) continue;
    assert.ok(rows[firstOut].classList.contains('rpt-subhead--out'), 'the subhead leads the not-monitored rows');
    const outRows = rows.slice(firstOut + 1);
    assert.ok(outRows.every(r => r.classList.contains('rpt-out')), 'only not-monitored rows after it');
    assert.match(txt(rows[firstOut]), new RegExp(`Not monitored by Liongard \\(${outRows.length}\\)`));
    assert.ok(rows.slice(0, firstOut).every(r => !r.classList.contains('rpt-out')));
  }
  for (const fw of m.locked.frameworks) {
    const box = [...d.querySelectorAll('#sec-results .rpt-fwres')].find(x => x.querySelector('h3').textContent.startsWith(fw.name));
    const groups = [...box.querySelectorAll('table.rpt-restab tbody.rpt-grp:not(.rpt-grp--total)')];
    assert.equal(groups.length, 2);
    // Re-check (UI N4): Total is the last body row, never a repeated <tfoot>.
    assert.equal(box.querySelector('table.rpt-restab tfoot'), null);
    const last = [...box.querySelectorAll('table.rpt-restab tbody tr')].pop();
    assert.ok(last.classList.contains('rpt-total') && Number(txt(last.querySelector('td'))) === m.locked.facts[`fw.${fw.id}.total`]);
    const sub = g => Number(txt(g.querySelector('.rpt-subtotal td')));
    const sum = g => [...g.querySelectorAll('tr:not(.rpt-subhead):not(.rpt-subtotal) td.rpt-n')].reduce((n, td) => n + Number(txt(td)), 0);
    for (const g of groups) assert.equal(sub(g), sum(g), `${fw.id}: subtotal adds up`);
    assert.equal(sub(groups[0]), fw.monitoring.method);
    assert.equal(sub(groups[1]), fw.monitoring.outside);
    assert.equal(sub(groups[0]) + sub(groups[1]), m.locked.facts[`fw.${fw.id}.total`]);
    assert.match(txt(groups[0].querySelector('.rpt-subhead')), /^Monitored by Liongard$/);
    assert.match(txt(groups[1].querySelector('.rpt-subhead')), /Not monitored by Liongard/);
  }
});

// ---------- 6. Readiness gate ----------
test('readiness gate: no current Liongard evidence → "Evidence readiness: <framework>", tools to connect, no control tables; the outside list stays', () => {
  const { m, d, h } = doc({ frameworks: ['cis-ig1', 'iso'], primary: 'cis-ig1' }, [], { scenario: 'empty-env' });
  for (const fw of m.locked.frameworks) {
    assert.equal(fw.monitoring.readiness, 'none', fw.id);
    assert.equal(fw.monitoring.title, `Evidence readiness: ${fw.name}`);
  }
  assert.ok(txt(d.querySelector('.rpt-cover-fws')).includes('Evidence readiness: CIS Controls v8.1 (IG1)'));
  assert.ok(d.querySelector('title').textContent.includes('Evidence readiness: ISO/IEC 27001:2022 Annex A'), 'the PDF title');
  assert.equal(d.querySelectorAll('table.rpt-ctltab').length, 0, 'no full control tables');
  assert.ok(d.querySelectorAll('table.rpt-readytab').length > 0, 'the compact list of every control (AC-14)');
  assert.ok(d.querySelector('#sec-basis'), 'the basis (disclaimers) always prints');
  assert.ok(m.meta.readiness, 'a readiness document');
  assert.equal(d.querySelectorAll('#sec-results table.rpt-restab').length, 0, 'no result tables');
  assert.ok(d.querySelectorAll('#sec-results .rpt-connect li').length > 0, 'the connect-these-tools list');
  assert.ok(d.querySelectorAll('#sec-outside table.rpt-outtab').length === 2, 'the outside-view list is kept');
  assert.match(txt(d.querySelector('.rpt-lowcov')), /Evidence readiness only/);
  // A short document: the control section is only the compact one-line list (AC-14); each not-monitored control prints
  // in full once, in the outside-view list.
  assert.equal(d.querySelectorAll('#sec-controls table.rpt-ctltab').length, 0);
  for (const [k, c] of Object.entries(m.locked.controls)) if (c.monitored === false) assert.equal(d.querySelectorAll(`#sec-outside [data-out="${k}"]`).length, 1, k);
  // Readiness wording: no "Top risks", no "0 of 0 … pass", no quarterly review line; the connect list names a tool type.
  const sum = txt(d.querySelector('#sec-summary'));
  assert.doesNotMatch(sum, /Top risks|0 of 0|each quarter/i);
  assert.match(sum, /evidence readiness report/);
  assert.match(txt(d.querySelector('#sec-results .rpt-connect')), /Connect (an|a|the) [a-z]/);
  assert.doesNotMatch(h, /tests part of 0 of/);
  const secs = [...d.querySelectorAll('main > section')].map(x => x.id);
  for (const id of ['sec-needs', 'sec-recommendations']) assert.ok(!secs.includes(id), id);
  for (const id of ['sec-basis', 'sec-controls']) assert.ok(secs.includes(id), id);   // disclaimers and the every-control list always print
  assert.doesNotMatch(h, /Liongard evidences \d/);
});

test('readiness gate: under 20% of controls with a Liongard result → a cover warning; never for a framework above it', () => {
  for (const scenario of SCENARIOS) {
    for (const set of SETS) {
      const { m, d } = doc({ frameworks: set, primary: set[0] }, [], { scenario });
      const warn = txt(d.querySelector('.rpt-lowcov'));
      for (const fw of m.locked.frameworks) {
        const mo = fw.monitoring;
        const share = mo.evidenced / mo.total;
        // Re-check: the gate fires under 5%, or under 3 controls while also under the low line (20%).
        const none = mo.evidenced === 0 || share < MODEL.READINESS_SHARE || (mo.evidenced < MODEL.READINESS_MIN && share < MODEL.READINESS_LOW);
        assert.equal(mo.readiness, none ? 'none' : share < MODEL.READINESS_LOW ? 'low' : null, `${scenario}/${fw.id}`);
        if (mo.readiness) assert.ok(warn.includes(mo.warning.replace(/\*\*/g, '')), `${scenario}/${fw.id}: cover warning`);
        else assert.ok(!warn.includes(fw.name), `${scenario}/${fw.id}: no warning`);
      }
    }
  }
});

// ---------- 7. Layout ----------
test('layout: executive summary straight after the cover; scope cards, systems and dates in Appendix A; the legend once (Appendix B)', () => {
  for (const edition of ['client', 'technical']) {
    const { d } = doc({ frameworks: ['ce', 'pci', 'gdpr32'], primary: 'ce', edition });
    const secs = [...d.querySelectorAll('main > section')].map(s => s.id);
    assert.deepEqual(secs.slice(0, 3), ['sec-cover', 'sec-summary', 'sec-basis'], secs.join());
    const basis = d.querySelector('#sec-basis');
    assert.equal(basis.querySelectorAll('.rpt-locked h4').length, 0, 'no scope cards in About this report');
    assert.equal(basis.querySelectorAll('table').length, 0, 'no systems table or legend in About this report');
    assert.ok(basis.querySelector('.rpt-legendptr'), 'a one-line pointer to the legend');
    const appA = d.querySelector('#sec-appendix-sources');
    assert.equal(appA.querySelectorAll('.rpt-locked h4').length, 3, 'scope cards in Appendix A');
    assert.ok(txt(appA).includes('Snapshot'), 'evidence dates in Appendix A');
    // The status legend prints once in the whole document.
    const legends = [...d.querySelectorAll('table caption')].filter(c => /status/i.test(c.textContent) && c.closest('#sec-appendix-method'));
    assert.ok(legends.length >= 1);
    assert.equal(d.querySelectorAll('.rpt-chip-mod').length, 2, 'AGING and STALE rows of the one legend');
    assert.ok(d.querySelector('#sec-summary .rpt-legendptr'), 'pointer near the summary');
  }
});

test('layout: page breaks only on summary, controls and the first appendix; short sections flow; empty "working" dropped', () => {
  assert.match(CSS, /\.rpt-sec\{margin-top:10mm\}/);
  assert.match(CSS, /\.rpt-sec--page\{break-before:page/);
  assert.doesNotMatch(CSS, /\.rpt-sec\{[^}]*break-before:page/, 'no new page for every section');
  assert.match(CSS, /\.rpt-fwres\{break-inside:auto/, 'framework results may split');
  assert.match(CSS, /\.rpt-sec--signoff\{break-inside:avoid/, 'sign-off kept whole, never split from its boxes');
  const { d } = doc({ frameworks: ['ce', 'pci'], primary: 'ce', edition: 'technical' });
  const paged = [...d.querySelectorAll('main > section.rpt-sec--page')].map(s => s.id);
  assert.deepEqual(paged, ['sec-summary', 'sec-controls', 'sec-appendix-sources']);
  const e = doc({ frameworks: ['ce'] }, [], { scenario: 'all-errored' }).d;
  assert.equal(e.querySelector('#sec-working'), null);
  assert.ok(txt(e.querySelector('#sec-summary .rpt-noworking')).length > 10);
  assert.ok(!e.querySelector('.rpt-toc').textContent.includes('Where the evidence shows controls working'), 'not in the contents either');
});

// ---------- 8. Running header, cover title, file name ----------
test('running header: shared sections name every framework; each framework block names its own (no CE header on PCI pages)', () => {
  const { m, d } = doc({ frameworks: ['ce', 'pci', 'gdpr32'], primary: 'ce' });
  const all = m.locked.frameworks.map(f => f.name).join(' · ');
  for (const id of ['sec-summary', 'sec-results', 'sec-findings', 'sec-needs', 'sec-appendix-sources']) assert.ok(txt(d.querySelector(`#${id} .rpt-runhead`)).includes(all), id);
  for (const secId of ['sec-outside', 'sec-controls']) {
    const sec = d.querySelector(`#${secId}`);
    assert.ok(txt(sec.querySelector(':scope > .rpt-runhead')).includes('Cyber Essentials v3.3 (Danzell)'));
    assert.ok(!txt(sec.querySelector(':scope > .rpt-runhead')).includes('PCI DSS'), `${secId}: first block is CE only`);
    const blocks = [...sec.querySelectorAll('.rpt-fwblock--page')];
    assert.equal(blocks.length, 2, secId);
    assert.ok(txt(blocks[0].querySelector('.rpt-runhead')).includes('PCI DSS v4.0.1') && !txt(blocks[0].querySelector('.rpt-runhead')).includes('Cyber Essentials'), `${secId}: PCI header`);
    assert.ok(txt(blocks[1].querySelector('.rpt-runhead')).includes('GDPR') && !txt(blocks[1].querySelector('.rpt-runhead')).includes('PCI'), `${secId}: GDPR header`);
  }
  assert.ok(d.querySelector('title').textContent.includes(all), 'the PDF title names every framework');
});

test('cover title: frameworks in full names on their own line; short parts of the MSP title never wrap; file code carries every framework', () => {
  const { m, d } = doc({ frameworks: ['ce', 'pci', 'gdpr32'], primary: 'ce' }, [{ op: 'meta', title: 'Northwind · CE, PCI, GDPR32 · Q4 2026' }]);
  const h1 = d.querySelector('#h-title');
  assert.deepEqual([...h1.querySelectorAll('.rpt-nw')].map(x => x.textContent), ['Northwind', 'CE, PCI, GDPR32', 'Q4 2026']);
  assert.equal(txt(d.querySelector('.rpt-cover-fws')), m.locked.frameworks.map(f => f.name).join(' · '));
  assert.match(CSS, /\.rpt-nw\{white-space:nowrap\}/);
  assert.equal(m.meta.fileCode, 'CE-PCI-GDPR32');
  assert.equal(build(stateOf({ frameworks: ['ce', 'pci'], primary: 'pci' })).meta.fileCode, 'PCI-CE', 'primary first');
});

// ---------- 9. Engine-truth reason codes and sources ----------
test('engine-truth: an unmanaged-endpoints cap prints its reason (once per row); the technical edition lists every source with as-of and system ID', () => {
  const { m, d } = doc({ frameworks: ['ce'], edition: 'technical' });
  const capped = Object.values(m.locked.checks).filter(c => c.estateCap);
  assert.ok(capped.length, 'Northwind has a capped device check');
  for (const c of capped) {
    assert.equal(c.estateCap.code, 'unmanagedDevices');
    assert.match(c.estateCap.text, /^\d+ of \d+ endpoints seen are not managed and were not checked\.$/);
    // A capped PASS (nothing failing in its count) prints the cap as its reason; a check with failures keeps the
    // cap among its reasons, which its controls print.
    if (c.status === 'partial' && c.pop && c.pop.passing >= c.pop.evaluated) assert.equal(c.reason, c.estateCap.text, `${c.key}: the reason printed beside the check`);
    else assert.ok((c.reasons || []).some(x => c.estateCap.text.startsWith(x)), `${c.key}: among its reasons`);
  }
  const row = d.querySelector('[data-ctl="c:CE:A8.R1"]');
  const t = txt(row);
  const reason = capped.find(c => m.locked.controls['c:CE:A8.R1'].checks.includes(c.key)).estateCap.text.replace(/\.$/, '');
  assert.equal(t.split(reason).length - 1, 1, 'the cap prints once on the row');
  // Every source behind each check, with its system ID and as-of date (technical edition only).
  const app = d.querySelector('#sec-appendix-technical');
  const tabs = [...app.querySelectorAll('table.rpt-srcitems')];
  assert.ok(tabs.length > 3);
  for (const tab of tabs) {
    assert.deepEqual([...tab.querySelectorAll('thead th')].map(x => x.textContent), ['Inspector', 'System', 'System ID', 'Data as of']);
    for (const tr of tab.querySelectorAll('tbody tr')) assert.ok(txt(tr.children[2]).length > 0);
  }
  assert.match(txt(app), /\(result read here\)/);
  assert.match(txt(app), /\(lists the population only\)/);
  const client = build(stateOf({ frameworks: ['ce'] }));
  assert.ok(Object.values(client.locked.checks).every(c => c.sourceItems == null), 'no system IDs in the client edition');
  assert.equal(dom(render(client)).querySelectorAll('table.rpt-srcitems').length, 0);
});

test('engine-truth: optional fields absent → today\'s behaviour (no cap text, no source table, no crash)', () => {
  // A model built before engine-truth (no estate, estateCap or sourceItems on its checks) renders as before.
  const m = build(stateOf({ frameworks: ['ce'], edition: 'technical' }));
  for (const c of Object.values(m.locked.checks)) { delete c.sourceItems; delete c.estate; delete c.estateCap; }
  for (const c of Object.values(m.locked.controls)) { delete c.estate; delete c.caveats; }
  const d = dom(render(m));
  assert.equal(d.querySelectorAll('table.rpt-srcitems').length, 0);
  assert.equal(d.querySelectorAll('.rpt-caveat').length, 0);
  assert.deepEqual(MODEL.sourceItemsOf({}), []);
  assert.equal(MODEL.estateOf(null), null);
  assert.equal(MODEL.estateCapOf({ code: 'x' }), null);
  assert.deepEqual(MODEL.sourceItemsOf({ sources: { items: [{ lpId: 7, inspector: 'Microsoft 365', lastGood: '2026-11-26T08:00:00Z', role: 'evidence' }] } }),
    [{ id: '7', inspector: 'Microsoft 365', name: '', asOf: '2026-11-26', days: null, used: true, role: 'evidence', stale: false }]);
});

// ---------- 10. Technical edition rows and the attestation register ----------
test('technical edition: every framework\'s tested rows print "Liongard tested" and "Not covered" (the E8 pattern); the client edition does not', () => {
  const tech = doc({ frameworks: ['ce', 'pci', 'gdpr32', 'dora'], primary: 'ce', edition: 'technical' });
  const client = doc({ frameworks: ['ce', 'pci', 'gdpr32', 'dora'], primary: 'ce' });
  for (const c of Object.values(tech.m.locked.controls)) {
    if (!['full', 'partial'].includes(c.rating) || !c.tested) continue;
    const t = txt(tech.d.querySelector(`[data-ctl="${c.key}"]`));
    assert.ok(t.includes(`Liongard tested: ${sq(c.tested)}`), `${c.key}: tested`);
    if (c.gap) assert.ok(t.includes(`Not covered: ${sq(c.gap)}`), `${c.key}: gap`);
    assert.ok(!txt(client.d.querySelector(`[data-ctl="${c.key}"]`)).includes('Liongard tested:'), `${c.key}: not in the client edition`);
  }
});

test('attestation register: on in the auditor template and in the technical edition; off in the QBR client edition', () => {
  const reg = o => doc({ frameworks: ['ce'], ...o }).d.querySelector('#sec-appendix-sources').textContent.includes('Attestation register');
  assert.equal(JSON.parse(fs.readFileSync(path.join(__dirname, '../src/main/report/templates/auditor.json'), 'utf8')).attestationRegister, true);
  assert.equal(reg({ template: 'auditor' }), true);
  assert.equal(reg({ template: 'auditor', edition: 'technical' }), true);
  assert.equal(reg({ template: 'qbr', edition: 'technical' }), true);
  assert.equal(reg({ template: 'qbr' }), false);
  assert.equal(build(stateOf({ frameworks: ['ce'], edition: 'technical' })).meta.attestationRegister, true);
});

// ---------- 11. Honesty and i18n ----------
test('honesty: the monitoring split never moves a status or a count, and no single percentage appears (GR-1, GR-5)', () => {
  for (const scenario of SCENARIOS) {
    const m = build(stateOf({ frameworks: ['ce', 'pci', 'iso'], primary: 'ce' }), { scenario });
    for (const fw of m.locked.frameworks) {
      const f = k => m.locked.facts[`fw.${fw.id}.${k}`];
      assert.equal(f('mon.total') + f('out.total'), f('total'));
      assert.equal(f('mon.pass') + f('out.pass'), f('pass'), 'out rows never pass');
      assert.equal(f('out.pass') + f('out.part') + f('out.fail'), 0, 'nothing outside Liongard\'s view has a Liongard result');
      assert.equal(fw.monitoring.evidenced, f('evidenced'));
    }
    assert.doesNotMatch(JSON.stringify(m.locked.frameworks.map(f => f.monitoring.lines)), /%/);
  }
});

test('i18n: every new report string is in en.json and in the 8 other locales (English placeholders until translated)', () => {
  const NEW = ['render.status.notTested', 'render.out.title', 'render.out.label', 'render.out.definition', 'render.mon.label', 'render.ready.intro', 'render.cover.meterCaption',
    'model.cov.testedNone', 'model.cov.outside', 'model.cov.population', 'model.cov.warnLow', 'model.cov.warnNone', 'model.cov.tile', 'model.readiness.title', 'model.vocab.notEvidenced',
    'model.vocab.notEvidencedShort', 'model.outside.type.policy', 'model.evidenceType.await', 'model.evidenceType.notTested', 'render.summary.kpiFrameworkTested', 'render.ctl.caveat',
    'render.tech.role.evidence', 'render.tech.role.population', 'render.cover.coverageMon', 'render.contextRest', 'editions.estate.fix'];
  for (const code of ['en', 'fr', 'de', 'es', 'nl', 'it', 'pt', 'ja', 'ar']) {
    const j = JSON.parse(fs.readFileSync(path.join(__dirname, `../src/main/report/i18n/${code}.json`), 'utf8'));
    for (const k of NEW) assert.ok(Object.hasOwn(j, k), `${code}: ${k}`);
  }
  assert.equal(EN['render.status.notTested'], 'NOT TESTED BY LIONGARD');
});
