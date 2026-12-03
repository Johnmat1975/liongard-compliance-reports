// Coverage per framework (must-fix, engine-truth; 2 Dec 2026 review, cybersecurity-specialist §2.3): three numbers,
// never one percentage (GR-5), and never "evidences" (no pack row is rated `full`):
//   method      what Liongard's method tests part of, from the pack alone (rows rated full|partial of all rows);
//   achieved    what it actually has a current result for, for THIS client (PASS / IN PART / FAIL / RISK ACCEPTED);
//   population  the devices and accounts those results cover, against what Liongard saw (seen vs evaluated).
// Plus the per-framework counts of the rows Liongard does not test: attest, awaiting, attested, expired, not assessed.
//
// Pure: reads a roll-up (report/rollup.js) and the loaded packs (report/loader.js). No clock, no I/O.
const { checksOfRow, DEVICE_MANAGED, DEVICE_ALL, unmanagedOf } = require('./rollup');

const IDENTITY_CHECKS = Object.freeze(['mfa', 'privMfa', 'leavers', 'stale', 'adminAcct']);
const TESTED = new Set(['full', 'partial']);
const EVIDENCED = new Set(['pass', 'partial', 'inpart', 'fail', 'risk']);

// The checks a framework's tested rows cite (supporting checks on attest rows are not coverage).
function citedChecks(pack, loaded) {
  const out = new Set();
  for (const row of pack ? pack.controls : []) if (TESTED.has(row.rating)) for (const k of checksOfRow(row, loaded && loaded.commonIndex)) out.add(k);
  return out;
}

const resultOf = c => !!c && !c.unread && c.status !== 'none';
const num = v => (Number.isFinite(v) ? v : 0);

// devicePopulation(checks, keys) → { seen, managed, unmanaged, evaluated, notChecked, checks } | null
// The endpoints the framework's cited managed-only device checks evaluated, against every endpoint seen (assets check).
function devicePopulation(checks, keys) {
  const est = unmanagedOf(checks);
  const cited = (checks || []).filter(c => keys.has(c.key) && (DEVICE_MANAGED.includes(c.key) || DEVICE_ALL.includes(c.key)));
  if (!est || !cited.length) return null;
  const read = cited.filter(c => resultOf(c) && c.pop);
  const managedOnly = read.filter(c => DEVICE_MANAGED.includes(c.key));
  // The most endpoints any managed-only result covers (an os result covers every endpoint seen, so it is not used here:
  // "evaluated" is what the device-protection results stand on).
  const evaluated = managedOnly.length ? Math.max(...managedOnly.map(c => num(c.pop.evaluated))) : read.length ? Math.max(...read.map(c => num(c.pop.evaluated))) : 0;
  return {
    seen: est.seen, managed: est.managed, unmanaged: est.unmanaged, evaluated, notChecked: Math.max(0, est.seen - evaluated),
    checks: cited.map(c => ({ key: c.key, inScope: resultOf(c) && c.pop ? num(c.pop.inScope) : 0, evaluated: resultOf(c) && c.pop ? num(c.pop.evaluated) : 0 })),
  };
}

// accountPopulation(checks, keys) → { inScope, evaluated, noData, checks } | null
// The framework's cited identity checks: the largest in-scope population, with the evaluated count of that same check.
function accountPopulation(checks, keys) {
  const cited = (checks || []).filter(c => keys.has(c.key) && IDENTITY_CHECKS.includes(c.key));
  if (!cited.length) return null;
  const rows = cited.map(c => {
    const ok = resultOf(c) && c.pop;
    return { key: c.key, inScope: ok ? num(c.pop.inScope) : 0, evaluated: ok ? num(c.pop.evaluated) : 0, noData: ok ? num(c.pop.noData) : 0 };
  });
  const top = rows.reduce((a, b) => (b.inScope > a.inScope ? b : a));
  if (!top.inScope) return { inScope: 0, evaluated: 0, noData: 0, checks: rows };
  return { inScope: top.inScope, evaluated: top.evaluated, noData: Math.max(top.noData, top.inScope - top.evaluated), checks: rows };
}

// frameworkCoverage(framework, effectiveChecks, loaded) → Coverage (docs/build/contracts.md, "Must-fix — engine-truth")
function frameworkCoverage(framework, effectiveChecks, loaded) {
  if (!framework || !Array.isArray(framework.controls)) throw new Error('frameworkCoverage() needs a roll-up framework.');
  const pack = loaded && loaded.packs ? loaded.packs[framework.id] : null;
  const rows = framework.controls;
  const rated = r => rows.filter(c => c.rating === r).length;
  const supporting = rows.filter(c => c.rating === 'attest' && (c.checks || []).length).length;
  const tested = rows.filter(c => TESTED.has(c.rating));
  const ev = tested.filter(c => EVIDENCED.has(c.status));
  const st = (...s) => rows.filter(c => s.includes(c.status)).length;
  const keys = citedChecks(pack, loaded);
  return {
    packId: framework.id, unit: framework.unit, total: rows.length,
    method: { tested: tested.length, full: rated('full'), partial: rated('partial'), attest: rated('attest'),
      notAssessed: rated('not_assessed'), assessorTest: rows.filter(c => c.assessorTest).length, supporting },
    achieved: { evidenced: ev.length, current: ev.filter(c => c.band !== 'aging').length, aging: ev.filter(c => c.band === 'aging').length,
      noEvidence: tested.filter(c => c.noEvidence).length, stale: tested.filter(c => c.noEvidence && c.band === 'stale').length, of: tested.length },
    population: { devices: devicePopulation(effectiveChecks, keys), accounts: accountPopulation(effectiveChecks, keys) },
    states: { attest: rated('attest'), awaiting: st('awaiting', 'expired'), attested: st('attested', 'recorded'), expired: st('expired'),
      notAssessed: rows.filter(c => c.status === 'na' && !c.noEvidence).length, noEvidence: rows.filter(c => c.noEvidence).length },
  };
}

// coverage(rollupResult, loaded) → { [packId]: Coverage }
function coverage(rollupResult, loaded) {
  if (!rollupResult || !Array.isArray(rollupResult.frameworks)) throw new Error('coverage() needs a roll-up.');
  return Object.fromEntries(rollupResult.frameworks.map(f => [f.id, frameworkCoverage(f, rollupResult.checks || [], loaded)]));
}

module.exports = { coverage, frameworkCoverage, devicePopulation, accountPopulation, citedChecks, DEVICE_MANAGED, DEVICE_ALL, IDENTITY_CHECKS };
