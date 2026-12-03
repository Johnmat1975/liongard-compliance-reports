// WP4: the evidence snapshot (report/snapshot.js) and the AbortSignal pass-through in evidence.js.
// Synthetic data only (test/helpers/scenarios.js over test/fixtures-synth).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const SNAP = require('../src/main/report/snapshot');
const EVIDENCE = require('../src/main/evidence');
const loader = require('../src/main/report/loader');
const { createStore } = require('../src/main/store');
const { scenario, SCENARIOS } = require('./helpers/scenarios');
const { createSynthApi, CLIENTS } = require('./helpers/synth-api');
const { tempDir } = require('./helpers/fake-electron');

const NOW = '2026-11-30T10:00:00.000Z';
const ID = '11111111-2222-4333-8444-555555555555';
const loaded = loader.loadDefault();

// The raw pull a run would hand to build(), straight from a scenario.
function rawOf(name, opts = {}) {
  const s = scenario(name, { now: NOW, ...opts });
  const raw = { environment: s.env, ...s.parts, stack: s.stack, truncated: s.truncated };
  for (const [k, msg] of Object.entries(s.errors)) raw[k] = { error: msg };
  return { s, raw };
}
const buildOf = (name, extra = {}) => {
  const { s, raw } = rawOf(name);
  return SNAP.build(raw, { id: ID, instance: 'synth', env: s.env, pulledOn: NOW, finishedOn: NOW, appVersion: '0.1.0', loaded, deadlineMs: 900000, ...extra });
};

test('snapshot schema 1: every field the report needs, valid by check()', () => {
  const snap = buildOf('northwind');
  assert.deepEqual(SNAP.check(snap), []);
  assert.equal(snap.schema, 1);
  assert.equal(snap.id, ID);
  assert.deepEqual(snap.env, { ID: 9001, Name: 'Northwind Demo' });
  assert.equal(snap.pulledOn, NOW);
  assert.equal(snap.state, 'complete');
  assert.deepEqual(snap.partErrors, {});
  assert.deepEqual(snap.truncated, []);
  assert.deepEqual(snap.deadline, { ms: 900000, hit: false, parts: [] });
  // Catalogue and pack versions, plus the vendored engine's provenance.
  assert.equal(snap.catalogues.commonControls, loaded.common.version);
  for (const [id, p] of Object.entries(loaded.packs)) assert.equal(snap.catalogues.packs[id].version, p.version);
  assert.match(snap.engine.commit, /^[0-9a-f]{7,}$/);
  // Sources with ages (whole days before the pull), capabilities and health.
  assert.ok(snap.sources.length > 10);
  for (const src of snap.sources) {
    assert.ok(src.ageDays === null || (Number.isInteger(src.ageDays) && src.ageDays >= 0));
    assert.ok(Array.isArray(src.caps));
  }
  // Checks keep the vendored engine's status, population and items.
  const mfa = snap.checks.find(c => c.key === 'privMfa');
  assert.equal(mfa.status, 'fail');
  assert.deepEqual(mfa.pop, { inScope: 7, evaluated: 7, passing: 5, unit: 'accounts with admin rights' });
  assert.equal(mfa.items.length, 2);
  assert.ok(mfa.sources && Number.isInteger(mfa.sources.days));
  // Plain data: survives JSON unchanged.
  assert.deepEqual(JSON.parse(JSON.stringify(snap)), snap);
});

test('the same pull scored twice gives the same snapshot (pure, clock passed in)', () => {
  assert.deepEqual(buildOf('northwind'), buildOf('northwind'));
  const src = fs.readFileSync(path.join(__dirname, '../src/main/report/snapshot.js'), 'utf8');
  assert.doesNotMatch(src, /new Date\(\s*\)|Date\.now\(\)/);   // AC-25: no argless clock in the report path
});

test('only the chosen packs are recorded', () => {
  const snap = buildOf('northwind', { packIds: ['ce', 'pci', 'no-such-pack'] });
  assert.deepEqual(Object.keys(snap.catalogues.packs), ['ce', 'pci']);
});

test('a part error is persisted and its checks are unread, never a pass (GR-2)', () => {
  const snap = buildOf('part-error');
  assert.equal(snap.state, 'partial');
  assert.match(snap.partErrors.mail, /can't read dataprints/);
  const dmarc = snap.checks.find(c => c.key === 'dmarc');
  assert.equal(dmarc.status, 'none');
  assert.equal(dmarc.unread, true);
  assert.deepEqual(SNAP.check(snap), []);
});

test('all-errored: every part error kept, no check passes', () => {
  const snap = buildOf('all-errored');
  assert.deepEqual(Object.keys(snap.partErrors).sort(), [...SNAP.PART_KEYS].sort());
  assert.equal(snap.sources.length, 0);
  assert.ok(snap.checks.length > 0);
  for (const c of snap.checks) assert.notEqual(c.status, 'pass', c.key);
  assert.deepEqual(SNAP.check(snap), []);
});

test('truncated lists are persisted and make the snapshot partial', () => {
  const snap = buildOf('truncated');
  assert.deepEqual(snap.truncated, ['devices (first 19800)']);
  assert.equal(snap.state, 'partial');
});

test('error text is scrubbed before it is kept', () => {
  const snap = buildOf('part-error', { scrub: s => s.replace('dataprints', '[x]') });
  assert.match(snap.partErrors.mail, /\[x\]/);
});

test('check() refuses a malformed snapshot', () => {
  const good = buildOf('northwind');
  const broken = [
    s => { s.schema = 2; },
    s => { delete s.pulledOn; },
    s => { s.checks[0].unread = true; s.checks[0].status = 'pass'; },
    s => { s.checks[0].status = 'great'; },
    s => { s.partErrors = { mail: 'x' }; },             // complete, yet a part errored
    s => { s.partErrors = { nope: 'x' }; s.state = 'partial'; },
    s => { s.truncated = [1]; },
    s => { s.sources[0].ageDays = 'old'; },
    s => { s.catalogues.packs.ce.version = 3; },
  ];
  for (const f of broken) {
    const s = JSON.parse(JSON.stringify(good));
    f(s);
    assert.ok(SNAP.check(s).length > 0, f.toString());
  }
});

test('save → load → list in the store, owner-only, pinned to its client', () => {
  const store = createStore(tempDir());
  const snap = buildOf('northwind');
  const { file } = SNAP.save(store, snap);
  assert.equal(file, `clients/synth/9001/snapshots/${ID}.json`);
  assert.equal(fs.statSync(store.file(file)).mode & 0o777, 0o600);
  const pin = { instance: 'synth', envId: 9001 };
  assert.deepEqual(SNAP.load(store, pin, ID), snap);
  assert.deepEqual(SNAP.list(store, pin).map(x => [x.id, x.state]), [[ID, 'complete']]);
  // A snapshot copied into another client's folder is refused.
  const other = { instance: 'synth', envId: 9002 };
  fs.mkdirSync(store.file(SNAP.dirOf(other)), { recursive: true });
  fs.copyFileSync(store.file(file), store.file(SNAP.fileOf(other, ID)));
  assert.throws(() => SNAP.load(store, other, ID), /different client/);
  assert.deepEqual(SNAP.list(store, other), []);
  assert.throws(() => SNAP.load(store, pin, '../../x'), /Bad snapshot id/);
  assert.throws(() => SNAP.dirOf({ instance: '../x', envId: 1 }), /Connect/);
  // An invalid snapshot is never written.
  assert.throws(() => SNAP.save(store, { ...snap, id: 'aaaaaaaa-bbbb', pulledOn: 'yesterday' }), /not saved/);
});

test('synthetic client: Northwind Demo plus two more clients; every scenario builds a valid snapshot', async () => {
  const api = createSynthApi({ now: NOW });
  const envs = await api.environments();
  assert.ok(envs.length >= 3);
  assert.ok(envs.some(e => e.ID === 9001 && e.Name === 'Northwind Demo'));
  for (const name of SCENARIOS) assert.deepEqual(SNAP.check(buildOf(name)), [], name);
  assert.equal(CLIENTS.length, 3);
});

test('pull(): progress per part, one start and one end each; the synthetic client answers every part', async () => {
  const api = createSynthApi({ now: NOW });
  const ev = [];
  const { raw, stoppedByDeadline } = await SNAP.pull(api, { ID: 9002, Name: 'Harbour Lane Dental' }, { onPart: e => ev.push(e) });
  assert.deepEqual(stoppedByDeadline, []);
  for (const p of SNAP.PART_KEYS) {
    assert.equal(ev.filter(e => e.part === p && e.state === 'start').length, 1, p);
    assert.equal(ev.filter(e => e.part === p && e.state !== 'start').length, 1, p);
  }
  assert.equal(ev.find(e => e.part === 'mail' && e.state === 'error').error, raw.mail.error);
  assert.equal(raw.environment.Name, 'Harbour Lane Dental');
  assert.ok(Array.isArray(raw.id.identities) && raw.id.identities.length > 0);
});

test('evidence.collect: an aborted signal refuses new requests and rejects at once', async () => {
  const ac = new AbortController();
  let sent = 0;
  // A LiongardApi-shaped client whose requests never answer until the signal fires.
  const api = { req: () => { sent++; return new Promise(() => {}); }, systems() { return this.req('GET', '/v1/launchpoints'); },
    inventory() { return this.req('POST', '/v2/inventory/identities/query'); }, alerts() { return this.req('GET', '/v1/tasks'); },
    evaluate() { return this.req('POST', '/v2/dataprints/evaluate/1'); }, metricValues() { return this.req('POST', '/v2/metrics/evaluate/systems'); } };
  const p = EVIDENCE.collect(api, { ID: 1, Name: 'Northwind Demo' }, { signal: ac.signal });
  await new Promise(r => setImmediate(r));
  const before = sent;
  ac.abort(new Error('cancelled by test'));
  await assert.rejects(p, /cancelled by test/);
  await assert.rejects(api.req('GET', '/v1/tasks'), /cancelled by test/);
  assert.equal(sent, before);
  // Already aborted: rejects before any request.
  await assert.rejects(EVIDENCE.collect({ req: () => assert.fail('no request') }, { ID: 1 }, { signal: ac.signal }), /cancelled by test/);
});

test('endpoint names for "this key can\'t read X"', () => {
  assert.equal(SNAP.endpointOf('/v2/inventory/identities/query').label, 'identity inventory');
  assert.equal(SNAP.endpointOf('/v1/tasks?conditions[]=x').path, '/v1/tasks');
  const forbidden = SNAP.explain(new Error('Liongard refused the API key (403). Check the key'), '/v2/dataprints/evaluate/5', () => assert.fail());
  assert.match(forbidden.message, /^This key can't read dataprints \(403 on \/v2\/dataprints\/evaluate\/5\)/);
  let refused = null;
  const auth = SNAP.explain(new Error('Liongard refused the API key (401). Check'), '/v1/tasks', e => { refused = e; });
  assert.equal(refused, auth);
  assert.match(auth.message, /refused the API key \(401\)/);
  const other = new Error('GET /v1/tasks failed: 500 boom');
  assert.equal(SNAP.explain(other, '/v1/tasks', () => {}), other);
});
