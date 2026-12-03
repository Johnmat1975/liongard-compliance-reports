// WP6 honesty invariants over every synthetic scenario × every pack (spec GR-1, GR-2, GR-3, AC-07, AC-12).
const test = require('node:test');
const assert = require('node:assert/strict');
const loader = require('../src/main/report/loader');
const { rollup, EVIDENCED } = require('../src/main/report/rollup');
const { snapshotOf, SCENARIOS } = require('./helpers/scenarios');

const NOW = '2026-11-30T10:00:00.000Z';
const loaded = loader.loadDefault();
const PACKS = Object.keys(loaded.packs).sort();
const snaps = Object.fromEntries(SCENARIOS.map(n => [n, snapshotOf(n, { now: NOW, loaded })]));
const NO_PASS = new Set(['pass', 'inpart', 'partial']);

// A small seeded generator, so the "random" marks are the same on every run.
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
function randomMarks(r, seed) {
  const rand = rng(seed), marks = {};
  const STATES = ['attested', 'recorded', 'exception'];
  for (const f of r.frameworks) for (const c of f.controls) {
    if (rand() < 0.5) continue;
    const at = new Date(Date.parse('2025-06-01T00:00:00.000Z') + Math.floor(rand() * 600) * 864e5).toISOString();
    const until = rand() < 0.5 ? new Date(Date.parse(at) + Math.floor(rand() * 500) * 864e5).toISOString() : undefined;
    marks[c.key] = { state: STATES[Math.floor(rand() * 3)], at, ...(until ? { until } : {}) };
  }
  return marks;
}

test('AC-07: empty-env and all-errored: no control is PASS or IN PART, and every headline reads "evidenced 0 of Y"', () => {
  for (const name of ['empty-env', 'all-errored']) {
    const r = rollup(snaps[name], loaded);
    assert.deepEqual(r.frameworks.map(f => f.id), PACKS);
    for (const f of r.frameworks) {
      assert.equal(f.evidenced, 0, `${name} ${f.id}`);
      assert.equal(f.pass + f.part + f.fail, 0, `${name} ${f.id}`);
      for (const c of f.controls) assert.ok(!NO_PASS.has(c.status), `${name} ${f.id} ${c.id} ${c.status}`);
    }
  }
});

test('GR-2: no evidence, 0 of 0, an unread check or a stale source is never a pass, in any pack', () => {
  for (const name of ['empty-env', 'all-errored', 'stale-91d', 'never-inspected']) {
    const r = rollup(snaps[name], loaded);
    for (const c of r.checks) assert.notEqual(c.status, 'pass', `${name} ${c.key}`);
    for (const f of r.frameworks) for (const c of f.controls) assert.ok(!NO_PASS.has(c.status), `${name} ${f.id} ${c.id}`);
  }
  for (const name of SCENARIOS) {
    const r = rollup(snaps[name], loaded);
    for (const c of r.checks) {
      if (c.unread) assert.equal(c.status, 'none', `${name} ${c.key}`);
      if (c.status === 'pass' && c.pop) assert.ok(c.pop.evaluated > 0, `${name} ${c.key}: 0 of 0 passed`);
    }
    // A control only passes when every check behind it has a current or aging result.
    for (const f of r.frameworks) for (const c of f.controls.filter(x => x.status === 'pass')) {
      for (const k of c.checks) {
        const ck = r.checks.find(x => x.key === k);
        assert.ok(ck && !ck.unread && ck.band !== 'stale', `${name} ${f.id} ${c.id} ${k}`);
      }
    }
  }
});

test('AC-12: total = evidenced + attested + awaiting + expired + na, and evidenced = pass + part + fail, everywhere', () => {
  let seed = 1;
  for (const name of SCENARIOS) {
    const plain = rollup(snaps[name], loaded);
    for (const marks of [{}, randomMarks(plain, seed++), randomMarks(plain, seed++)]) {
      const r = rollup(snaps[name], loaded, { now: NOW, marks });
      for (const f of r.frameworks) {
        const at = `${name} ${f.id}`;
        // "recorded" prints as ATTESTED (D16); it is its own count, as in the engine.
        assert.equal(f.total, f.evidenced + f.attested + f.recorded + f.awaiting + f.expired + f.na, at);
        assert.equal(f.evidenced, f.pass + f.part + f.fail, at);
        assert.equal(f.na, f.noEvidence + f.notAssessed, at);
        assert.ok(f.risk <= f.fail, at);
        assert.equal(f.total, loaded.packs[f.id].controls.length, at);
        assert.equal(f.evidenced, f.controls.filter(c => EVIDENCED.has(c.status)).length, at);
        assert.ok(f.aging <= f.evidenced, at);
        // The policy counts can't exceed their total.
        assert.ok(f.policy.yes <= f.policy.answered && f.policy.answered <= f.policy.total, at);
      }
    }
  }
});

test('GR-3: attesting every control leaves pass and evidenced counts unchanged', () => {
  for (const name of SCENARIOS) {
    const plain = rollup(snaps[name], loaded, { now: NOW });
    const marks = {};
    for (const f of plain.frameworks) for (const c of f.controls) marks[c.key] = { state: 'attested', at: '2026-10-01T00:00:00.000Z' };
    const r = rollup(snaps[name], loaded, { now: NOW, marks });
    r.frameworks.forEach((f, i) => {
      const p = plain.frameworks[i];
      for (const k of ['evidenced', 'pass', 'part', 'fail']) assert.equal(f[k], p[k], `${name} ${f.id} ${k}`);
      // Every awaiting or no-data control is now attested, and nothing else moved.
      assert.equal(f.attested, p.awaiting + p.na, `${name} ${f.id}`);
    });
  }
});

test('GR-1: MSP marks never change a check result or a pass, and only add the RISK ACCEPTED and ATTESTED overlays', () => {
  let seed = 100;
  for (const name of SCENARIOS) {
    const plain = rollup(snaps[name], loaded, { now: NOW });
    for (let i = 0; i < 5; i++) {
      const r = rollup(snaps[name], loaded, { now: NOW, marks: randomMarks(plain, seed++) });
      assert.deepEqual(r.checks, plain.checks, name);
      r.frameworks.forEach((f, j) => {
        const p = plain.frameworks[j];
        // An accepted risk on an IN PART control moves it to the fail column (the engine's rule): part + fail is fixed.
        for (const k of ['evidenced', 'pass']) assert.equal(f[k], p[k], `${name} ${f.id} ${k}`);
        assert.equal(f.part + f.fail, p.part + p.fail, `${name} ${f.id} part + fail`);
        assert.ok(f.fail >= p.fail, `${name} ${f.id} fail`);
        f.controls.forEach((c, n) => {
          const was = p.controls[n].status;
          // The only overlays: risk over fail/partial, attested/recorded/expired over awaiting/na.
          const overlay = (c.status === 'risk' && ['fail', 'partial'].includes(was)) || (['attested', 'recorded', 'expired'].includes(c.status) && ['awaiting', 'na'].includes(was));
          if (c.status !== was) assert.ok(overlay, `${name} ${f.id} ${c.id}: ${was} → ${c.status}`);
        });
      });
    }
  }
});

test('gates only ever lower a result, never raise one', () => {
  const RANK = { pass: 4, inpart: 3, partial: 3, fail: 1, na: 0, awaiting: 0 };
  for (const name of SCENARIOS) {
    const on = rollup(snaps[name], loaded), off = rollup(snaps[name], loaded, { gates: { recency: false, strictPopulation: false, zeroPopulation: false } });
    on.frameworks.forEach((f, i) => f.controls.forEach((c, j) => {
      const was = off.frameworks[i].controls[j].status;
      if (c.status === was) return;
      // Lower means: a pass became in part, fail or no evidence; in part became fail or no evidence ("inpart" and
      // "partial" both print IN PART); a fail may become no evidence (stale source).
      assert.ok(RANK[c.status] <= RANK[was], `${name} ${f.id} ${c.id}: ${was} → ${c.status}`);
    }));
  }
});
