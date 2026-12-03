// Live should-fix, report-layout package (docs/reviews/2026-12-01-live/product-manager.md L18, L21; ui-designer F2, F3,
// F6, F7; security-engineer S2). Synthetic only: the live shapes come from test/helpers/layout-shapes.js. The printed
// page map (no page under 200 characters of body text, A4 and Letter) is test/page-map.smoke.test.js (LGCR_QA=1).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { stateOf, build } = require('./helpers/report-fixture');
const { layoutModel } = require('./helpers/layout-shapes');
const MODEL = require('../src/main/report/model');
const { renderHtml, footerTemplate, TECH_MARK, KEEP_ROWS } = require('../src/main/report/render-html');

const CSS = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'report', 'report.css'), 'utf8');
const render = m => renderHtml(m, { fonts: false, brand: { name: 'Contoso IT' } });
const sectionOf = (doc, id) => { const m = new RegExp(`<section[^>]*id="sec-${id}"[\\s\\S]*?</section>`).exec(doc); return m ? m[0] : ''; };
const text = h => h.replace(/<[^>]+>/g, ' ').replace(/&#39;/g, '\'').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
// The print-only rules: the body of @media print{...}.
const printCss = () => { const i = CSS.indexOf('@media print{'); return CSS.slice(i, CSS.indexOf('\n}', i)); };

// ---------- L18 ----------
test('L18(a): the in-flow document footer is screen-only (printToPDF prints the same line in the page footer)', () => {
  assert.match(printCss(), /\.rpt-docfoot\b[^{]*\{[^}]*display:none/);
  // It still prints in the HTML export, on screen.
  const doc = render(layoutModel('sparse', { edition: 'technical' }));
  assert.match(doc, /<footer class="rpt-docfoot">/);
});

test('L18(b): the starter summary\'s closing sentence prints inside the locked At a glance panel, not as the starter\'s last paragraph', () => {
  const closing = MODEL.TEXT.closing;
  for (const name of ['fw4', 'sparse', 'heavy']) {
    for (const edition of ['client', 'technical']) {
      const m = layoutModel(name, { edition });
      // The model keeps the sentence in the starter (template text); only the rendering moves it.
      assert.ok(m.blocks.narrative.text.trimEnd().endsWith(closing), `${name}/${edition}: model starter`);
      const sum = sectionOf(render(m), 'summary');
      const panel = /<div class="rpt-locked rpt-locked--glance"[\s\S]*?<p class="rpt-small rpt-closing">([^<]*)<\/p><\/div>/.exec(sum);
      assert.ok(panel, `${name}/${edition}: closing inside the At a glance panel`);
      assert.equal(panel[1], closing);
      const starter = /<div class="rpt-template" data-origin="template">[\s\S]*?<\/div>/.exec(sum.slice(sum.indexOf('Starter summary')- 200));
      assert.ok(starter, `${name}/${edition}: starter block printed`);
      assert.ok(!starter[0].includes(closing), `${name}/${edition}: closing removed from the starter block`);
      assert.equal(text(sum).split(closing).length - 1, 1, `${name}/${edition}: printed once`);
    }
  }
  // MSP text is never edited: an MSP summary that ends with the same words keeps them, and the panel still prints it.
  const m = build(stateOf({ frameworks: ['ce'] }, [{ op: 'narrative', text: `Good quarter.\n\n${closing}` }]), { purpose: 'preview' });
  assert.equal(m.blocks.narrative.origin === 'template', false);
  const sum = sectionOf(render(m), 'summary');
  assert.equal(text(sum).split(closing).length - 1, 2, 'MSP block unchanged + locked panel');
  assert.match(sum, /<div class="rpt-msp" data-origin="msp">[\s\S]*Good quarter\./);
});

test('L18(c): every control group is wrapped; groups of 6 rows or fewer never split, longer groups keep their header with a row', () => {
  assert.equal(KEEP_ROWS, 6);
  assert.match(CSS, /\.rpt-ctlgroup--keep[^{]*\{[^}]*break-inside:avoid/);
  assert.match(CSS, /\.rpt-ctlgroup \.rpt-ctltab tbody tr:first-child\{[^}]*break-before:avoid/);
  // Heavy (Contoso-like): CE/CIS groups are short; NIS2 (10) and DORA (21) are long (the live Dunder p20 shape).
  const m = layoutModel('heavy');
  const sec = m.sections.find(s => s.id === 'controls');
  const groups = sec.frameworks.flatMap(f => f.groups);
  assert.ok(groups.some(g => g.rows.length > KEEP_ROWS) && groups.some(g => g.rows.length <= KEEP_ROWS), 'both kinds present');
  const doc = sectionOf(render(m), 'controls');
  const wrappers = [...doc.matchAll(/<div class="rpt-ctlgroup( rpt-ctlgroup--keep)?"><h4 class="rpt-group">([^<]*)<\/h4><table class="rpt-ctltab">/g)];
  assert.equal(wrappers.length, groups.length, 'one wrapper per group, heading and table together');
  assert.equal((doc.match(/<h4 class="rpt-group">/g) || []).length, groups.length, 'no bare group heading');
  groups.forEach((g, i) => assert.equal(!!wrappers[i][1], g.rows.length <= KEEP_ROWS, `${g.title}: ${g.rows.length} rows`));
  // Expanded rows (auditor template): the heading is kept with its first control block.
  const a = layoutModel('fw4', { template: 'auditor', edition: 'technical' });
  assert.equal(a.meta.rows, 'expanded');
  const ad = sectionOf(render(a), 'controls');
  const heads = [...ad.matchAll(/<div class="rpt-ctlgroup rpt-ctlgroup--head"><h4 class="rpt-group">[^<]*<\/h4>(<div class="rpt-ctl"[\s\S]*?)(?=<div class="rpt-ctl"|<h[34]|<div class="rpt-ctlgroup|<\/section>)/g)];
  assert.ok(heads.length > 5);
  assert.equal((ad.match(/<h4 class="rpt-group">/g) || []).length, heads.length, 'every expanded heading wrapped with its first control');
});

test('L18(d): Appendix A prints the schedule word only, with column widths from a colgroup (technical, live shape)', () => {
  const m = layoutModel('fw4', { edition: 'technical' });
  // The live shape: a launchpoint with no schedule whose reason repeats the date ("Not on a schedule, last good data …").
  const why = m.locked.sources.rows.find(r => /^Not on a schedule, last good data/.test(r.why || ''));
  assert.ok(why, 'the synthetic shape has the live "why" text');
  const app = sectionOf(render(m), 'appendix-sources');
  assert.ok(!app.includes('Not on a schedule, last good data'), 'reason not repeated');
  const named = /<table class="rpt-srctab"><caption>Evidence sources \(named[^<]*<\/caption><colgroup>((?:<col style="width:\d+%">){6})<\/colgroup>/.exec(app);
  assert.ok(named, 'named table has a 6-column colgroup');
  assert.deepEqual([...named[1].matchAll(/width:(\d+)%/g)].map(x => Number(x[1])), [30, 18, 16, 14, 12, 10]);
  const row = new RegExp(`<th scope="row">${why.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</th><td>[^<]*</td><td>[^<]*</td><td>Not scheduled</td>`);
  assert.match(app, row, 'the schedule cell is the word only');
  assert.match(CSS, /\.rpt-srctab\{table-layout:fixed\}/);
});

test('L18(e): the results-by-framework table spans the bar\'s full width', () => {
  assert.match(CSS, /\.rpt-fwres table\{width:100%\}/);
  assert.doesNotMatch(CSS, /min-width:110mm/);
});

test('L18(f): report-content-2\'s summary renders risk-first and styled: top risks, plan, ask, then the tiles', () => {
  for (const name of ['fw4', 'sparse', 'heavy']) {
    const m = layoutModel(name);
    const sum = sectionOf(render(m), 'summary');
    const at = k => sum.indexOf(k);
    assert.ok(at('class="rpt-risks"') > 0 && at('class="rpt-risks"') < at('rpt-locked--glance'), `${name}: risks before tiles`);
    assert.equal((sum.match(/<li>/g) || []).length >= Math.min(3, m.sections.find(s => s.id === 'summary').risks.length), true);
  }
  assert.match(CSS, /\.rpt-risks\{/);
  assert.match(CSS, /\.rpt-risks li\{[^}]*break-inside:avoid/);
  assert.match(CSS, /\.rpt-glance > \.rpt-kpi:last-child:nth-child\(odd\)\{grid-column:1\/-1\}/);
  // The tiles may continue on the next page between rows, never mid-tile, so the summary does not leave half a page empty.
  assert.match(CSS, /\.rpt-locked--glance\{break-inside:auto\}/);
  assert.match(CSS, /\.rpt-kpi\{[^}]*break-inside:avoid/);
});

// ---------- L21 ----------
test('L21: the technical edition says "(technical edition: names people)" in its title metadata and its footer on every page', () => {
  assert.equal(TECH_MARK, ' (technical edition: names people)');
  for (const name of ['fw4', 'sparse', 'heavy']) {
    const tech = layoutModel(name, { edition: 'technical' });
    const client = layoutModel(name, { edition: 'client' });
    const tTitle = /<title>([^<]*)<\/title>/.exec(render(tech))[1];
    const cTitle = /<title>([^<]*)<\/title>/.exec(render(client))[1];
    assert.ok(tTitle.endsWith('(technical edition: names people)'), tTitle);
    assert.equal(tTitle, `${cTitle}${TECH_MARK}`, 'otherwise the same title');
    assert.ok(!cTitle.includes('technical edition'));
    // printToPDF's footerTemplate repeats on every page (the smoke reads it back from each page of the PDF).
    const tf = footerTemplate(tech), cf = footerTemplate(client);
    assert.match(tf, /<span style="white-space:nowrap[^"]*"> \(technical edition: names people\)<\/span>/);
    assert.ok(!cf.includes('technical edition'));
    assert.match(tf, /Page <span class="pageNumber"><\/span> of <span class="totalPages"><\/span>/);
    // The HTML export's own document footer too.
    assert.match(render(tech), /<footer class="rpt-docfoot">[\s\S]*\(technical edition: names people\)[\s\S]*<\/footer>/);
  }
  // Issued technical versions are marked too; the mark never replaces DRAFT.
  const st = stateOf({ edition: 'technical', frameworks: ['ce'] });
  const issued = build({ draft: { ...st.draft, state: 'issued' }, register: st.register }, { purpose: 'export' });
  assert.ok(!issued.meta.draft);
  assert.match(footerTemplate(issued), /v\d+<span[^>]*> \(technical edition: names people\)/);
  const draft = build(st, { purpose: 'export' });
  assert.match(footerTemplate(draft), /· DRAFT<span[^>]*> \(technical edition: names people\)/);
});
