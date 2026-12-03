// Re-check — report-layout (2 Dec 2026; reviews docs/reviews/2026-12-02-report-review/{ui-designer,cybersecurity-specialist}-recheck.md;
// notes docs/build/rc-report-layout.md). Synthetic data only (Northwind Demo scenarios); no Liongard call, no userData.
const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const MODEL = require('../src/main/report/model');
const { renderHtml } = require('../src/main/report/render-html');
const { stateOf, build, snap } = require('./helpers/report-fixture');

const render = m => renderHtml(m, { fonts: false });
const dom = s => new JSDOM(s).window.document;
const sq = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const txt = el => sq(el ? el.textContent : '');
const doc = (opts, ops = [], b = {}) => { const m = build(stateOf(opts, ops), b); const h = render(m); return { m, h, d: dom(h) }; };

test('document integrity: the snapshot SHA-256 is stable, key-order independent, and prints in Appendix A with the method version', () => {
  const a = MODEL.snapshotHashOf({ b: 1, a: [1, { y: 2, x: 3 }] });
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.equal(a, MODEL.snapshotHashOf({ a: [1, { x: 3, y: 2 }], b: 1 }), 'canonical JSON: key order does not matter');
  assert.notEqual(a, MODEL.snapshotHashOf({ b: 1, a: [{ y: 2, x: 3 }, 1] }), 'array order does');
  assert.equal(MODEL.snapshotHashOf({ sha256: 'A'.repeat(64) }), 'a'.repeat(64), 'the snapshot\'s own hash wins');
  const one = doc({ frameworks: ['ce'] }), two = doc({ frameworks: ['ce'] });
  const h = one.m.locked.basis.snapshotHash;
  assert.match(h, /^[0-9a-f]{64}$/);
  assert.equal(h, two.m.locked.basis.snapshotHash, 'same snapshot, same hash');
  assert.equal(one.m.locked.basis.methodVersion, MODEL.METHOD_VERSION);
  // The full hash prints in Appendix A (the cover has no room for it on a 4-framework technical cover; 2 Dec, lead).
  assert.ok(!txt(one.d.querySelector('#sec-cover .rpt-meta')).includes(h), 'not on the cover');
  const app = txt(one.d.querySelector('#sec-appendix-sources'));
  assert.ok(app.includes(h) && new RegExp(`Method version ?${MODEL.METHOD_VERSION.replace('.', '\\.')}`).test(app), 'Appendix A');
  // MFA exclusions change the counts, never the hash of the stored snapshot.
  assert.equal(MODEL.snapshotHashOf(snap()), MODEL.snapshotHashOf(snap()));
});

test('readiness gate: under 5%, or under 3 controls while under 20%; zero still says "none"', () => {
  assert.equal(MODEL.readinessOf(0, 56), 'none');
  assert.equal(MODEL.readinessOf(1, 93), 'none');     // the Wayne ISO case
  assert.equal(MODEL.readinessOf(2, 37), 'none');     // under 3 and under 20%
  assert.equal(MODEL.readinessOf(2, 8), null);        // 2 of 8 (25%) keeps its full report and its FAILs
  assert.equal(MODEL.readinessOf(5, 37), 'low');
  assert.equal(MODEL.readinessOf(9, 37), null);
});

test('not-monitored controls print in full once; control-by-control has one compact line; needs points to the outside list', () => {
  const { m, d } = doc({ frameworks: ['ce'] });
  const outs = Object.values(m.locked.controls).filter(c => c.monitored === false);
  assert.ok(outs.length > 10);
  for (const c of outs) {
    assert.equal(d.querySelectorAll(`#sec-outside [data-out="${c.key}"]`).length, 1, c.key);
    const line = d.querySelector(`#sec-controls [data-ctl="${c.key}"]`);
    assert.ok(line.classList.contains('rpt-out--line'), c.key);
    assert.doesNotMatch(txt(line), /see "Controls outside|Why, who closes it/, `${c.key}: no pointer block`);
  }
  assert.match(txt(d.querySelector('#sec-controls .rpt-intro')), /Controls outside Liongard’s view print as one line each/);
  assert.equal(d.querySelectorAll('#sec-needs table.rpt-needother').length, 0);
  // Client edition: one sentence per type, once, above the list; no per-row why.
  assert.ok(d.querySelectorAll('#sec-outside .rpt-outtypes li').length >= 1);
  assert.equal(d.querySelectorAll('#sec-outside .rpt-outwhy').length, 0);
  const tech = doc({ frameworks: ['ce'], edition: 'technical' });
  assert.ok(tech.d.querySelectorAll('#sec-outside .rpt-outwhy').length > 0, 'technical edition keeps the why');
  assert.doesNotMatch(tech.h, /The auditor template expands each row/, 'N5');
});

test('cover warning: one list item per framework, "tests part of", counts bold; asset finding limits the capped controls', () => {
  const { m, d } = doc({ frameworks: ['ce-plus', 'hipaa', 'ins', 'csf'], primary: 'ce-plus' });
  const items = [...d.querySelectorAll('.rpt-lowcov-list li')];
  const warned = m.locked.frameworks.filter(f => f.monitoring.warning);
  assert.equal(items.length, warned.length);
  for (const li of items) { assert.doesNotMatch(txt(li), /\bmonitors\b|\*\*/); assert.ok(li.querySelector('strong')); }
  const n = doc({ frameworks: ['ce'] });
  const f = (n.m.sections.find(s => s.id === 'findings').checks || []).find(x => x.key === 'assets');
  if (f && !f.controls.length) {
    assert.ok(f.limits.length > 0);
    const item = [...n.d.querySelectorAll('#sec-findings .rpt-item')].find(el => el.textContent.includes(f.name));
    assert.match(txt(item), /Limits .*A4\.R1.*\(unmanaged endpoints not checked\)/);
    assert.doesNotMatch(txt(item), /No framework control in this report/);
  }
});

test('results: Total is the last body row (no tfoot); method rule names no framework; no empty "Scope rationale:." clause', () => {
  const { d } = doc({ frameworks: ['gdpr32'] });
  for (const t of d.querySelectorAll('table.rpt-restab')) { assert.equal(t.querySelector('tfoot'), null); assert.ok([...t.querySelectorAll('tbody tr')].pop().classList.contains('rpt-total')); }
  assert.doesNotMatch(txt(d.querySelector('#sec-appendix-method')), /Cyber Essentials|PCI DSS/);
  assert.equal(MODEL.scrubSource('Row text. Scope rationale:.'), 'Row text.');
  assert.equal(MODEL.scrubSource('Row text. Scope rationale: CDE only.'), 'Row text. Scope rationale: CDE only.');
});
