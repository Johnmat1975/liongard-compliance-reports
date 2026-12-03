// Report-layout shapes (live should-fix L18, package report-layout). Synthetic only: each is the Northwind Demo snapshot
// with populations, statuses and inspector rows changed to the SHAPE the live run had (docs/reviews/2026-12-01-live),
// the same way test/live-should-report-content-2.test.js rebuilds them. No live data or names.
//   fw4     Northwind, 4 frameworks (CE, GDPR Art 32, CIS IG1, PCI): the product's maximum
//   sparse  Astro-like: one framework (E8), 80 inspectors configured, 70 active, 20 current, few fails
//   heavy   Contoso-like: 4 frameworks (CE, CIS IG1, NIS2, DORA: long control groups), 47 launchpoints named in
//           Appendix A, admin/people MFA and OS failing
const { snap, stateOf, loaded, NOW } = require('./report-fixture');
const MODEL = require('../../src/main/report/model');

const clone = v => JSON.parse(JSON.stringify(v));
function shaped(edit) {
  const s = clone(snap('northwind'));
  edit(s, key => s.checks.find(c => c.key === key));
  return s;
}
function withInspectors(s, { configured, inactive, current }) {
  const base = s.sources;
  s.sources = Array.from({ length: configured }, (_, i) => ({ ...base[i % base.length], lpId: 9000 + i, name: `${base[i % base.length].name} ${i + 1}`,
    health: i < inactive ? 'Inactive' : i < inactive + current ? 'Fresh' : 'Stale' }));
  return s;
}
const pop = (inScope, evaluated, passing, unit, extra = {}) => ({ inScope, evaluated, passing, unit, ...extra });

const SPARSE = () => shaped((s, k) => {
  Object.assign(k('privMfa'), { status: 'fail', pop: pop(46, 16, 6, 'accounts with admin rights', { noData: 30 }) });
  Object.assign(k('mfa'), { status: 'fail', pop: pop(131, 97, 51, 'people', { noData: 34 }) });
  Object.assign(k('os'), { status: 'fail', pop: pop(31, 31, 12, 'endpoints') });
  withInspectors(s, { configured: 80, inactive: 10, current: 20 });
});
const HEAVY = () => shaped((s, k) => {
  Object.assign(k('privMfa'), { status: 'fail', pop: pop(19, 16, 1, 'accounts with admin rights', { noData: 3 }) });
  Object.assign(k('os'), { status: 'fail', pop: pop(26, 26, 19, 'endpoints') });
  Object.assign(k('mfa'), { status: 'fail', pop: pop(34, 28, 5, 'people', { noData: 6 }) });
  withInspectors(s, { configured: 47, inactive: 5, current: 7 });
});

const SHAPES = {
  fw4: { snapshot: () => snap('northwind'), frameworks: ['ce', 'gdpr32', 'cis-ig1', 'pci'] },
  sparse: { snapshot: SPARSE, frameworks: ['e8'] },
  heavy: { snapshot: HEAVY, frameworks: ['ce', 'cis-ig1', 'nis2', 'dora'] },
};

// layoutModel(name, { edition, country, template }) → a report model printed the way an export resolves the paper
// (L11: the client's first country; GB → A4, US → Letter).
function layoutModel(name, { edition = 'client', country = 'GB', template = 'qbr', purpose = 'export' } = {}) {
  const sh = SHAPES[name];
  const st = stateOf({ frameworks: sh.frameworks, edition, template, pageSize: null, clientName: `Northwind Demo (${name})` });
  const profile = { schema: 1, countries: [country], vertical: 'general', certifications: [] };
  return MODEL.build(sh.snapshot(), loaded, profile, st, NOW, { msp: { name: 'Contoso IT' }, purpose });
}

module.exports = { SHAPES, layoutModel, NOW };
