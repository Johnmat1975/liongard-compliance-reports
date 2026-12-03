// WP9: accessibility of the report HTML (AC-24 HTML part; accessibility reviewer §1 and §7). Static checks over the
// rendered document plus axe-core in jsdom. Colour contrast is not run by axe here (jsdom has no layout); it is
// computed from the report tokens in brand.test.js instead.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');
const { renderHtml } = require('../src/main/report/render-html');
const { WORDS } = require('../src/main/report/glyphs');
const { stateOf, build, controlWith } = require('./helpers/report-fixture');
const { sampleLogo } = require('../scripts/render-sample');

const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const LOGO = `data:image/png;base64,${sampleLogo().toString('base64')}`;

// A broad model: every template and edition, attestations, a risk, MSP text, a hidden group.
function models() {
  const probe = build(stateOf());
  const fail = controlWith(probe, ['fail'], ['ce']);
  const awaiting = controlWith(probe, ['awaiting'], ['ce']);
  const ops = [
    { op: 'narrative', text: 'Good progress.\n\n- MFA next' },
    { op: 'commentary', controlKey: fail.key, text: 'Firewall replacement booked.' },
    { op: 'finding', finding: { title: 'Shared admin', severity: 'high', description: 'One shared admin account.', controls: [fail.key] } },
    { op: 'recommendation', recommendation: { title: 'MFA for admins', text: 'Turn it on.', checks: ['privMfa'], price: '£450' } },
    { op: 'attest', controlKey: awaiting.key, who: 'Jo Client', role: 'Director', document: 'Scope v2', date: '2026-06-01' },
    { op: 'risk', controlKey: fail.key, approver: 'Jo Client', reason: 'Budget', until: '2026-12-20' },
    { op: 'hideGroup', packId: 'gdpr32', group: '33', reason: 'Handled by the DPO' },
    { op: 'signoff', preparedBy: { name: 'Pat Preparer', role: 'vCIO' } },
  ];
  const out = [];
  for (const template of ['qbr', 'auditor']) for (const edition of ['client', 'technical']) {
    out.push([`${template}/${edition}`, build(stateOf({ template, edition }, ops))]);
  }
  out.push(['empty-env', build(stateOf({ frameworks: ['ce', 'pci'] }), { scenario: 'empty-env' })]);
  return out;
}
const HTML = models().map(([name, m]) => [name, renderHtml(m, { fonts: false, brand: { color: '#FFD100', logo: { src: LOGO, alt: 'Contoso IT logo' } } })]);

test('AC-24: html[lang], a <title>, exactly one h1, no skipped heading levels', () => {
  for (const [name, out] of HTML) {
    const d = new JSDOM(out).window.document;
    assert.match(d.documentElement.getAttribute('lang'), /^en-(GB|US)$/, name);
    assert.ok(d.title.trim().length > 10, name);
    assert.equal(d.querySelectorAll('h1').length, 1, name);
    let prev = 1;
    for (const h of d.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
      const lvl = Number(h.tagName[1]);
      assert.ok(lvl <= prev + 1, `${name}: ${h.tagName} "${h.textContent.trim()}" follows h${prev}`);
      assert.ok(h.textContent.trim(), `${name}: empty ${h.tagName}`);
      prev = lvl;
    }
  }
});

test('AC-24: every table has a caption and th[scope]; every img has alt; every status cell contains its word', () => {
  for (const [name, out] of HTML) {
    const d = new JSDOM(out).window.document;
    for (const t of d.querySelectorAll('table')) {
      const cap = t.querySelector(':scope > caption');
      assert.ok(cap && cap.textContent.trim(), `${name}: table without caption`);
      const ths = t.querySelectorAll('th');
      assert.ok(ths.length, `${name}: table "${cap.textContent}" has no th`);
      for (const th of ths) assert.ok(['col', 'row'].includes(th.getAttribute('scope')), `${name}: th "${th.textContent}" in "${cap.textContent}"`);
    }
    for (const img of d.querySelectorAll('img')) assert.ok(img.hasAttribute('alt'), name);
    // The cover logo stands alone, so it carries the MSP's alt text; the running-header copy is decorative.
    assert.equal(d.querySelector('.rpt-cover img.rpt-logo').getAttribute('alt'), 'Contoso IT logo');
    for (const img of d.querySelectorAll('.rpt-runhead img')) assert.equal(img.getAttribute('alt'), '');
    // NOT ASSESSED prints as NOT TESTED BY LIONGARD (must-fix report-content).
    for (const cell of d.querySelectorAll('[data-ctl] .rpt-chips')) assert.ok([...WORDS, 'NOT TESTED BY LIONGARD'].some(w => cell.textContent.includes(w)), `${name}: ${cell.textContent}`);
    for (const svg of d.querySelectorAll('svg')) assert.equal(svg.getAttribute('aria-hidden'), 'true');
  }
});

test('landmarks: a skip link, main, a contents nav, and a document footer; decoration hidden from assistive tech', () => {
  const d = new JSDOM(HTML[0][1]).window.document;
  assert.equal(d.querySelectorAll('main').length, 1);
  assert.ok(d.querySelector('a.rpt-skip[href="#sec-basis"]'));
  assert.ok(d.getElementById('sec-basis'));
  assert.ok(d.querySelector('nav[aria-labelledby="toc-h"]'));
  for (const a of d.querySelectorAll('nav a')) assert.ok(d.getElementById(a.getAttribute('href').slice(1)), a.href);
  assert.ok(d.querySelector('body > div > footer.rpt-docfoot'));
  for (const el of d.querySelectorAll('.rpt-runhead, .rpt-watermark, .rpt-meter, .rpt-bar')) assert.equal(el.getAttribute('aria-hidden'), 'true');
  // Every section is labelled by its own heading.
  for (const s of d.querySelectorAll('main > section')) assert.ok(d.getElementById(s.getAttribute('aria-labelledby')), s.id);
});

test('axe-core finds no violations in the rendered report (colour contrast checked from tokens instead)', async () => {
  for (const [name, out] of HTML) {
    const { window } = new JSDOM(out, { runScripts: 'outside-only', pretendToBeVisual: true });
    window.eval(AXE);
    const res = await window.axe.run(window.document, {
      rules: { 'color-contrast': { enabled: false } },
      resultTypes: ['violations'],
    });
    const v = Array.from(res.violations, x => `${x.id}: ${x.nodes.length} (${x.nodes.slice(0, 2).map(n => n.target.join(' ')).join(' | ')})`);
    assert.equal(v.length, 0, `${name}:\n${v.join('\n')}`);  // (axe's arrays come from the jsdom realm)
    window.close();
  }
});
