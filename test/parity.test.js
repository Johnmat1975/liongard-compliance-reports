// WP6 parity (spec D3, AC-10): report/rollup.js against the vendored compute().frameworks, on every synthetic scenario,
// for the 11 legacy packs. The only differences allowed are the logged ones in src/main/packs/CHANGELOG.md:
//   - catalogue corrections with affectsStatus (pack.json → corrections): that row, its check list and the framework's
//     check references (and so its `unread` count) may differ;
//   - the WP6 roll-up rules R1 (strictPopulation) and R2 (zeroPopulation), and the live-fix rule R4 (coverage, L3), on
//     the controls they explain.
// With every gate off, statuses are identical everywhere (only the corrections' check lists differ).
const test = require('node:test');
const assert = require('node:assert/strict');
const EVIDENCE = require('../src/main/evidence');
const loader = require('../src/main/report/loader');
const { rollup, checksOfRow } = require('../src/main/report/rollup');
const { SCENARIOS, rawOf, snapshotOf } = require('./helpers/scenarios');

const NOW = '2026-11-30T10:00:00.000Z';
const loaded = loader.loadDefault();
const LEGACY = ['ce', 'cis-ig1', 'csf', 'dora', 'e8', 'hipaa', 'ins', 'iso', 'nis2', 'pci', 'popia'];
const OFF = { recency: false, strictPopulation: false, zeroPopulation: false, attestCap: false, coverage: false, patchAge: false, estate: false };
const COUNTS = ['total', 'evidenced', 'pass', 'part', 'fail', 'risk', 'attested', 'recorded', 'awaiting', 'expired', 'na'];
// Statuses and what produced them; names and wording may differ by logged corrections (F5, F7).
const CONTROL_FIELDS = ['id', 'key', 'rating', 'group', 'status', 'why', 'strict', 'checks'];

// The vendored answer for a scenario (exactly what the Ops Portal would compute) and ours.
function both(name, { gates, marks = {} } = {}) {
  const { raw } = rawOf(name, { now: NOW });
  const vendored = EVIDENCE.score({ ...raw, pulledOn: NOW }, { marks });
  const snap = snapshotOf(name, { now: NOW, loaded });
  const ours = rollup(snap, loaded, { packIds: LEGACY, gates, marks, now: NOW });
  return { vendored, ours, snap };
}
const pick = (o, keys) => Object.fromEntries(keys.map(k => [k, o[k]]));
const corrected = pack => new Set((pack.corrections || []).filter(c => c.affectsStatus && c.control).map(c => c.control));
// FIX-A A3 (C8-C11): a correction that re-rates a row full → partial may lower that row's PASS to IN PART, and only that.
const rerated = pack => new Set((pack.corrections || []).filter(c => c.affectsStatus && c.control && (c.fields || []).includes('rating')).map(c => c.control));
// Live should-fix L17 (C13, C16): rows re-mapped off a check (boundary off CE A4.R1 / PCI 1, assets off PCI 12) or made
// client-confirmed (PCI 1.2.1, PCI 12.5.1, CIS 1.1) may change status; their own status is checked from their own checks.
const LIVE_REMAP = new Set(['C13', 'C16', 'M1', 'M2', 'M3', 'M8']);   // M1-M3, M8: must-fix engine-truth (2 Dec 2026)
// M8: rows a logged correction removed (DORA Art 15) leave the vendored counts.
const removedRows = pack => new Set((pack.corrections || []).filter(c => c.control && (c.fields || []).includes('removed')).map(c => c.control));
const remapped = pack => new Set((pack.corrections || []).filter(c => c.affectsStatus && c.control && LIVE_REMAP.has(c.ref)).map(c => c.control));
// The vendored counts with the re-rated rows' PASS moved to IN PART, so the rest must still match exactly.
// Framework-native C23 (S7e): a pack may reorder its rows (insurance, carrier topic order) without changing any row, so
// rows are compared by ID in the vendored order, not by position.
const inVendoredOrder = (o, v) => ({ ...o, controls: v.controls.map(vc => o.controls.find(c => c.id === vc.id) || { id: vc.id, missing: true }) });
// C23 also gives insurance rows topic groups (logged with field 'group'), so `group` is not compared for that pack.
const fieldsOf = pack => ((pack.corrections || []).some(c => (c.fields || []).includes('group')) ? CONTROL_FIELDS.filter(f => f !== 'group') : CONTROL_FIELDS);
function vendoredCounts(v, pack, o) {
  const out = pick(v, COUNTS);
  const re = rerated(pack);
  const rm = remapped(pack);
  const bucket = st => ({ pass: 'pass', partial: 'part', inpart: 'part', fail: 'fail', risk: 'fail', attested: 'attested', recorded: 'recorded', awaiting: 'awaiting', expired: 'expired', na: 'na' }[st]);
  v.controls.forEach((vc, i) => {
    const oc = o.controls[i];
    const ev0 = s => ['pass', 'partial', 'inpart', 'fail', 'risk'].includes(s);
    if (oc.missing && removedRows(pack).has(vc.id)) {   // M8: the row is gone
      out.total -= 1; out[bucket(vc.status)] -= 1;
      if (vc.status === 'risk') out.risk -= 1;
      if (ev0(vc.status)) out.evidenced -= 1;
      return;
    }
    if (rm.has(vc.id) && vc.status !== oc.status) {   // L17 re-map: move the row between the count buckets
      out[bucket(vc.status)] -= 1; out[bucket(oc.status)] += 1;
      if (vc.status === 'risk') out.risk -= 1;
      if (oc.status === 'risk') out.risk += 1;
      const ev = s => ['pass', 'partial', 'inpart', 'fail', 'risk'].includes(s);
      out.evidenced += (ev(oc.status) ? 1 : 0) - (ev(vc.status) ? 1 : 0);
      return;
    }
    if (!re.has(vc.id) || vc.status === oc.status) return;
    assert.equal(vc.status, 'pass'); assert.equal(o.controls[i].status, 'inpart');
    out.pass -= 1; out.part += 1;
  });
  return out;
}

test('parity: with every gate off, statuses and counts deep-equal the vendored engine on every scenario (AC-10)', () => {
  for (const name of SCENARIOS) {
    const { vendored, ours } = both(name, { gates: OFF });
    assert.deepEqual(ours.missing, []);
    for (const id of LEGACY) {
      const pack = loaded.packs[id];
      const v = vendored.frameworks.find(f => f.key === pack.key);
      const o = inVendoredOrder(ours.frameworks.find(f => f.id === id), v);
      const fixes = corrected(pack);
      assert.deepEqual(pick(o, COUNTS), vendoredCounts(v, pack, o), `${name} ${id} counts`);
      assert.deepEqual(o.policy, v.policy, `${name} ${id} policy`);
      assert.equal(o.controls.length, v.controls.length);
      v.controls.forEach((vc, i) => {
        const oc = o.controls[i];
        if (fixes.has(vc.id)) {   // logged correction: same row, same status today; only the cited checks changed
          assert.equal(oc.id, vc.id);
          if (remapped(pack).has(vc.id)) return;   // L17: checked against its own checks in test/live-should-frameworks.test.js
          if (rerated(pack).has(vc.id) && vc.status === 'pass') assert.equal(oc.status, 'inpart', `${name} ${id} ${vc.id}: re-rated full → partial`);
          else assert.equal(oc.status, vc.status, `${name} ${id} ${vc.id}: a correction changed a status; log it and allow it here`);
          return;
        }
        assert.deepEqual(pick(oc, fieldsOf(pack)), pick(vc, fieldsOf(pack)), `${name} ${id} ${vc.id}`);
      });
      if (!fixes.size) {
        assert.equal(o.unread, v.unread, `${name} ${id} unread`);
        assert.equal(o.provisional, v.provisional, `${name} ${id} provisional`);
        assert.deepEqual(o.checks.map(c => [c.name, c.status, c.ref]), v.checks.map(c => [c.name, c.status, c.ref]), `${name} ${id} check refs`);
      }
    }
  }
});

test('parity: with the recency gate off (app defaults otherwise), every difference is a logged rule (R1, R2)', () => {
  let r1 = 0, r2 = 0;
  for (const name of SCENARIOS) {
    const { vendored, ours, snap } = both(name, { gates: { recency: false } });
    const byKey = new Map(snap.checks.map(c => [c.key, c]));
    for (const id of LEGACY) {
      const pack = loaded.packs[id];
      const v = vendored.frameworks.find(f => f.key === pack.key);
      const o = inVendoredOrder(ours.frameworks.find(f => f.id === id), v);
      const fixes = corrected(pack);
      const strict = new Set(pack.strict || []);
      let changed = 0;
      v.controls.forEach((vc, i) => {
        const oc = o.controls[i];
        if (fixes.has(vc.id) || (oc.status === vc.status && oc.why === vc.why && oc.strict === vc.strict)) return;
        changed += 1;
        const cited = checksOfRow(pack.controls.find(r => r.id === vc.id), loaded.commonIndex).map(k => byKey.get(k)).filter(Boolean);
        const gap = c => c.status === 'pass' && c.pop && c.pop.evaluated > 0 && c.pop.passing < c.pop.evaluated;
        const isR1 = cited.some(c => strict.has(c.key) && gap(c)) && oc.status === 'fail';
        const isR2 = cited.some(c => c.status === 'pass' && c.pop && c.pop.evaluated === 0);
        // Live fix L3 (R4, coverage): a pass that couldn't read every in-scope item is IN PART.
        const isR4 = cited.some(c => c.status === 'pass' && c.pop && c.pop.evaluated > 0 && c.pop.evaluated < c.pop.inScope) && ['inpart', 'partial'].includes(oc.status);
        // Live should-fix L17 (R5, patchAge): a patch FAIL with no age signal is IN PART; never a pass.
        const isR5 = cited.some(c => c.key === 'patch' && c.status === 'fail') && vc.status === 'fail' && ['inpart', 'partial'].includes(oc.status);
        // Must-fix M4 (R6, estate): a managed-only device check passing while the asset check shows unmanaged endpoints is IN PART.
        const assets = byKey.get('assets');
        const isR6 = !!assets && assets.status !== 'none' && assets.pop && assets.pop.inScope > assets.pop.passing
          && cited.some(c => ['malware', 'edrAll', 'patch', 'hostFw', 'encrypt'].includes(c.key) && c.status === 'pass') && ['inpart', 'partial'].includes(oc.status);
        assert.ok(isR1 || isR2 || isR4 || isR5 || isR6, `${name} ${id} ${vc.id}: ${vc.status} → ${oc.status} is not explained by a logged rule`);
        if (isR1) r1 += 1; else if (isR2) r2 += 1;
        // A rule only ever lowers a result, except R5 (FAIL → IN PART, never to a pass).
        if (!isR5) assert.ok(['pass', 'inpart', 'partial'].includes(vc.status), `${name} ${id} ${vc.id}: rule raised ${vc.status}`);
      });
      if (!changed && !remapped(pack).size) assert.deepEqual(pick(o, COUNTS), vendoredCounts(v, pack, o), `${name} ${id} counts`);
    }
  }
  assert.ok(r1 > 0 && r2 > 0, 'the mfa-46-of-47 scenario exercises both rules');
});

test('parity: the MSP marks give the same answer in both apps (gates off)', () => {
  // Attest every attest row, accept the risk on every failing row, answer every POLICY question: same counts.
  const { vendored } = both('northwind', { gates: OFF });
  const marks = {};
  for (const f of vendored.frameworks) for (const c of f.controls) {
    if (c.status === 'awaiting') marks[c.key] = { state: 'attested', at: '2026-06-01T00:00:00.000Z', by: 'Synthetic MSP' };
    if (c.status === 'na') marks[c.key] = { state: 'recorded', at: '2024-01-01T00:00:00.000Z', until: '2025-01-01T00:00:00.000Z' };
    if (c.status === 'fail') marks[c.key] = { state: 'exception', at: '2026-06-01T00:00:00.000Z', until: '2027-06-01T00:00:00.000Z' };
  }
  for (const q of EVIDENCE.POLICY) marks[`q:${q.key}`] = { state: q.key.length % 2 ? 'yes' : 'no' };
  const again = both('northwind', { gates: OFF, marks });
  for (const id of LEGACY) {
    const pack = loaded.packs[id];
    const v = again.vendored.frameworks.find(f => f.key === pack.key);
    const o = inVendoredOrder(again.ours.frameworks.find(f => f.id === id), v);
    assert.deepEqual(pick(o, COUNTS), vendoredCounts(v, pack, o), `${id} counts with marks`);
    assert.deepEqual(o.policy, v.policy, `${id} policy with marks`);
    const re = rerated(pack);
    const rm = remapped(pack);   // L17: re-mapped rows are checked against their own checks elsewhere
    assert.deepEqual(o.controls.map((c, i) => (rm.has(c.id) ? v.controls[i].status : re.has(c.id) && c.status === 'inpart' ? 'pass' : c.status)), v.controls.map(c => c.status), `${id} statuses with marks`);
  }
  assert.ok(Object.keys(marks).length > 100);
});
