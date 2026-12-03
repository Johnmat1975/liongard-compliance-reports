// WP4: the run job (ipc/run.js). One pinned pull at a time, cancel, the 15-minute deadline, progress events, part
// errors and truncation persisted, and how Liongard's 401 / 403 / 429 answers land. The real (vendored) LiongardApi is
// driven by a mocked fetch; the synthetic client covers the data paths. Synthetic key values only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createRunner, register, startInput, DEADLINE_MS } = require('../src/main/ipc/run');
const { createJobs } = require('../src/main/ipc/conn');
const { createStore } = require('../src/main/store');
const { LiongardApi } = require('../src/main/engine/api');
const SNAP = require('../src/main/report/snapshot');
const { createSynthApi } = require('./helpers/synth-api');
const { tempDir, res } = require('./helpers/fake-electron');

const NOW = new Date('2026-11-30T10:00:00.000Z');
const KEY = { instance: 'us1', accessKey: 'SYNTHKEY-AAAA1111', accessSecret: 'SYNTHSECRET-BBBB2222' };
const realFetch = global.fetch;
test.afterEach(() => { global.fetch = realFetch; });

// A ctx with just what run.js uses. `api` is a factory; events land in ctx.events.
function makeCtx({ api, env = { ID: 9001, Name: 'Northwind Demo' }, instance = 'synth' } = {}) {
  const events = [];
  const factory = api || (() => createSynthApi({ now: NOW }));
  factory.synth = () => instance === 'synth';
  return {
    events,
    store: createStore(tempDir()),
    jobs: createJobs({ waitMs: 2000, tickMs: 5 }),
    settings: () => ({ instance, env }),
    api: factory,
    now: () => NOW,
    app: { getVersion: () => '0.1.0' },
    creds: { redact: s => String(s).split(KEY.accessKey).join('[redacted]').split(KEY.accessSecret).join('[redacted]') },
    send: (ch, p) => { assert.equal(ch, 'run:progress'); events.push(p); },
  };
}
const snapshotsOf = (ctx, envId = 9001, instance = 'synth') => SNAP.list(ctx.store, { instance, envId });
const finalOf = ctx => ctx.events[ctx.events.length - 1];

// A mocked Liongard: every list empty, except where `route(path, n)` returns a response (n = calls so far to it).
function liongard(route = () => null) {
  const seen = new Map(), calls = [];
  calls.fetch = global.fetch = async (url, init) => {
    const u = new URL(url);
    assert.equal(u.host, 'us1.app.liongard.com');
    const p = u.pathname.replace(/^\/api/, '');
    calls.push({ path: p, auth: init.headers['X-ROAR-API-KEY'] });
    seen.set(p, (seen.get(p) || 0) + 1);
    const r = route(p, seen.get(p));
    if (r) return r;
    if (p.startsWith('/v2/inventory/device-profiles')) return res(200, { Data: { DeviceProfiles: [], Pagination: { HasMoreRows: false } } });
    if (p.startsWith('/v2/inventory/identities')) return res(200, { Data: { Identities: [], Pagination: { HasMoreRows: false } } });
    if (p.startsWith('/v2/')) return res(200, { Data: [] });
    return res(200, []);
  };
  return calls;
}
const realApi = () => new LiongardApi(KEY);

test('a run pulls every part, saves a schema-1 snapshot and reports progress', async () => {
  const ctx = makeCtx();
  const r = createRunner(ctx);
  const view = r.start();
  assert.equal(view.envId, 9001);
  assert.equal(view.of, SNAP.PARTS.length);
  assert.equal(view.deadlineAt, new Date(NOW.getTime() + DEADLINE_MS).toISOString());
  assert.ok(r.status().running);
  const out = await r.wait();
  assert.equal(out.state, 'done');
  assert.equal(out.snapshotId, view.runId);
  assert.equal(r.status().running, null);
  assert.equal(r.status().last.state, 'done');
  const snap = SNAP.load(ctx.store, { instance: 'synth', envId: 9001 }, out.snapshotId);
  assert.deepEqual(SNAP.check(snap), []);
  assert.equal(snap.pulledOn, NOW.toISOString());
  // Progress: a start and an end per part, then the final event.
  for (const p of SNAP.PART_KEYS) assert.ok(ctx.events.some(e => e.part === p && e.partState === 'done'), p);
  assert.ok(ctx.events.every(e => e.runId === view.runId && e.envId === 9001));
  assert.equal(finalOf(ctx).state, 'done');
  assert.equal(ctx.jobs.running(), false);
});

test('a second run is refused while one is in flight; cancel stops it and saves nothing', async () => {
  const ctx = makeCtx({ api: () => createSynthApi({ now: NOW, hang: ['net'] }) });
  const r = createRunner(ctx);
  const { runId } = r.start();
  assert.throws(() => r.start(), /already running/);
  assert.equal(ctx.jobs.running(), true);
  await new Promise(res => setTimeout(res, 20));
  assert.deepEqual(r.cancel({ runId: 'someone-else' }), { ok: false, reason: 'That pull has already finished.' });
  assert.deepEqual(r.cancel({ runId }), { ok: true });
  const out = await r.wait();
  assert.equal(out.state, 'cancelled');
  assert.equal(finalOf(ctx).state, 'cancelled');
  assert.deepEqual(snapshotsOf(ctx), []);
  assert.equal(ctx.jobs.running(), false);
  assert.deepEqual(r.cancel({ runId }), { ok: false, reason: 'No pull is running.' });
  // A new run can start once the old one has landed.
  r.start();
  r.cancel();
  await r.wait();
});

test('clearing data (jobs.halt) stops a run in flight before the purge runs', async () => {
  const ctx = makeCtx({ api: () => createSynthApi({ now: NOW, hang: ['id'] }) });
  const r = createRunner(ctx);
  r.start();
  let purged = false;
  await ctx.jobs.halt(async () => { purged = true; });
  assert.equal(purged, true);
  assert.equal((await r.wait()).state, 'cancelled');
  assert.deepEqual(snapshotsOf(ctx), []);
  // While a halt is in progress, a run is refused.
  const slow = ctx.jobs.halt(() => new Promise(res => setTimeout(res, 30)));
  assert.throws(() => r.start(), /being cleared/);
  await slow;
});

test('deadline: parts not finished in time are part errors and the partial snapshot is saved', async () => {
  const ctx = makeCtx({ api: () => createSynthApi({ now: NOW, hang: ['net'], delay: { insp: 5 } }) });
  const r = createRunner(ctx, { deadlineMs: 60 });
  r.start();
  const out = await r.wait();
  assert.equal(out.state, 'partial');
  assert.match(out.partErrors.net, /reached its 1-second limit/);
  const snap = SNAP.load(ctx.store, { instance: 'synth', envId: 9001 }, out.snapshotId);
  assert.deepEqual(snap.deadline, { ms: 60, hit: true, parts: ['net'] });
  assert.equal(snap.state, 'partial');
  assert.equal(snap.checks.find(c => c.key === 'boundary').unread, true);
  assert.equal(snap.partErrors.insp, undefined);
});

test('a part error is persisted in the snapshot (and in the progress events)', async () => {
  const ctx = makeCtx({ env: { ID: 9002, Name: 'Harbour Lane Dental' } });
  const r = createRunner(ctx);
  r.start();
  const out = await r.wait();
  assert.equal(out.state, 'partial');
  const snap = SNAP.load(ctx.store, { instance: 'synth', envId: 9002 }, out.snapshotId);
  assert.match(snap.partErrors.mail, /can't read dataprints/);
  assert.ok(ctx.events.some(e => e.part === 'mail' && e.partState === 'error' && /403/.test(e.error)));
  assert.equal(snap.checks.find(c => c.key === 'dmarc').status, 'none');
});

test('truncated lists are persisted in the snapshot', async () => {
  const clients = [{ ID: 9001, Name: 'Northwind Demo', scenario: 'truncated' }];
  const ctx = makeCtx({ api: () => createSynthApi({ now: NOW, clients }) });
  const r = createRunner(ctx);
  r.start();
  const out = await r.wait();
  assert.deepEqual(out.truncated, ['devices (first 19800)']);
  assert.deepEqual(SNAP.load(ctx.store, { instance: 'synth', envId: 9001 }, out.snapshotId).truncated, ['devices (first 19800)']);
});

test('401: the key is refused, the run fails at once, nothing is saved and the key never leaks', async () => {
  const calls = liongard(() => res(401, `bad key ${KEY.accessKey}`));
  const ctx = makeCtx({ api: realApi, instance: 'us1' });
  const r = createRunner(ctx);
  r.start();
  const out = await r.wait();
  assert.equal(out.state, 'failed');
  assert.match(out.error, /Liongard refused the API key \(401\)/);
  assert.deepEqual(snapshotsOf(ctx, 9001, 'us1'), []);
  assert.ok(calls.length >= 1 && calls.length <= 6, `stopped early (${calls.length} calls)`);
  const all = JSON.stringify(ctx.events) + JSON.stringify(r.status());
  assert.ok(!all.includes(KEY.accessKey) && !all.includes(KEY.accessSecret));
});

test('403 on one endpoint: "this key can\'t read X" for the parts that need it, the rest are read', async () => {
  liongard(p => (p.startsWith('/v2/inventory/identities') ? res(403, 'forbidden') : null));
  const ctx = makeCtx({ api: realApi, instance: 'us1' });
  const r = createRunner(ctx);
  r.start();
  const out = await r.wait();
  assert.equal(out.state, 'partial');
  const snap = SNAP.load(ctx.store, { instance: 'us1', envId: 9001 }, out.snapshotId);
  assert.match(snap.partErrors.id, /^This key can't read identity inventory \(403 on \/v2\/inventory\/identities\/query\)/);
  assert.match(snap.partErrors.net, /identity inventory \(403/);   // network also reads identities
  for (const k of ['cov', 'mail', 'insp', 'stack']) assert.equal(snap.partErrors[k], undefined, k);
  assert.equal(snap.checks.find(c => c.key === 'mfa').unread, true);
});

test('429 with Retry-After: the run says "Paused, resuming in N s", retries and finishes', async () => {
  const calls = liongard((p, n) => (p === '/v1/tasks' && n === 1 ? res(429, 'busy', { 'retry-after': '1' }) : null));
  const ctx = makeCtx({ api: realApi, instance: 'us1' });
  const r = createRunner(ctx);
  r.start();
  const out = await r.wait();
  assert.equal(out.state, 'done');
  assert.equal(calls.filter(c => c.path === '/v1/tasks').length, 2);
  const paused = ctx.events.find(e => e.state === 'paused');
  assert.equal(paused.resumeInSec, 1);
  assert.equal(paused.message, 'Liongard is busy. Paused, resuming in 1 s.');
  assert.ok(ctx.events.some(e => e.resumed === true));
  assert.equal(global.fetch, calls.fetch);   // the run's 429 observer was taken off again
});

test('start needs a client, a connection and valid input', () => {
  assert.throws(() => createRunner(makeCtx({ env: null })).start(), /Choose a client/);
  assert.throws(() => createRunner(makeCtx({ instance: '' })).start(), /Connect to Liongard/);
  const noKey = makeCtx({ api: () => { throw new Error('No API key saved yet. Connect to Liongard first.'); }, instance: 'us1' });
  assert.throws(() => createRunner(noKey).start(), /No API key/);
  assert.equal(noKey.jobs.running(), false);
  assert.throws(() => startInput({ packs: ['../x'] }), /Bad framework list/);
  assert.throws(() => startInput([]), /Bad request/);
  assert.deepEqual(startInput({ packs: ['ce', 'ce', 'pci'] }), ['ce', 'pci']);
  assert.equal(startInput(undefined), null);
});

test('register(): the three run channels, and ctx.run for later WPs', async () => {
  const ctx = makeCtx();
  const fns = new Map();
  register((ch, fn) => fns.set(ch, fn), ctx);
  assert.deepEqual([...fns.keys()].sort(), ['run:cancel', 'run:start', 'run:status']);
  assert.equal(typeof ctx.run.start, 'function');
  const v = await fns.get('run:start')({ packs: ['ce'] });
  assert.equal((await fns.get('run:status')()).running.runId, v.runId);
  const out = await ctx.run.wait();
  const snap = SNAP.load(ctx.store, { instance: 'synth', envId: 9001 }, out.snapshotId);
  assert.deepEqual(Object.keys(snap.catalogues.packs), ['ce']);
  assert.equal((await fns.get('run:status')()).last.snapshotId, out.snapshotId);
  // The snapshot is on disk owner-only.
  const file = ctx.store.file(SNAP.fileOf({ instance: 'synth', envId: 9001 }, out.snapshotId));
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test('with WP3 encryption: the snapshot is sealed on disk and loads back; no secure storage → the run fails, nothing written', async () => {
  const D = require('../src/main/ipc/data');
  const { fakeSafeStorage } = require('./helpers/fake-electron');
  for (const available of [true, false]) {
    const ctx = makeCtx();
    ctx.safeStorage = fakeSafeStorage({ available });
    ctx.saveSettings = p => p;
    ctx.on = () => {};
    ctx.emit = async () => {};
    D.setup(ctx);
    const r = createRunner(ctx);
    r.start();
    const out = await r.wait();
    const dir = ctx.store.file('clients/synth/9001/snapshots');
    if (available) {
      assert.equal(out.state, 'done');
      const raw = fs.readFileSync(`${dir}/${out.snapshotId}.json`);
      assert.equal(raw.subarray(0, 4).toString(), 'LGCR');
      assert.ok(!raw.includes('Northwind Demo'));
      assert.equal(SNAP.load(ctx.store, { instance: 'synth', envId: 9001 }, out.snapshotId).env.Name, 'Northwind Demo');
    } else {
      assert.equal(out.state, 'failed');
      assert.match(out.error, /not available/);
      assert.equal(fs.existsSync(dir), false);
    }
  }
});

// ---------- FIX-A A7: the S5 coverage summary counts what the report counts ----------
const { coverageOf } = require('../src/main/ipc/run');
const loaderA7 = require('../src/main/report/loader');
const MODEL_A7 = require('../src/main/report/model');
const { snapshotOf } = require('./helpers/scenarios');
const { stateOf } = require('./helpers/report-fixture');

test('FIX-A A7: an environment with no inspectors has no evidence, says so, and is never "current"', () => {
  const loaded = loaderA7.loadDefault();
  const snap = snapshotOf('empty-env', { now: NOW, loaded });
  const c = coverageOf(snap, undefined, { loaded, packIds: ['ce', 'gdpr32', 'cis-ig1'] });
  assert.equal(c.checks.read, 0, 'no check has evidence');
  assert.equal(c.checks.unread, c.checks.total);
  assert.equal(c.checks.scope, 'frameworks');
  assert.equal(c.anyCurrent, false);
  assert.equal(c.allNotCovered, true);
  assert.ok(c.capabilities.every(x => x.state === 'not-covered'));
});

test('FIX-A A7: a part Liongard refused marks its capabilities as errors, with the reason', async () => {
  liongard(p => (p.startsWith('/v2/inventory/identities') ? res(403, 'forbidden') : null));
  const ctx = makeCtx({ api: realApi, instance: 'us1' });
  const r = createRunner(ctx);
  r.start();
  const out = await r.wait();
  const id = out.coverage.capabilities.find(x => x.id === 'identity');
  assert.equal(id.state, 'error');
  assert.match(id.error, /can't read identity inventory \(403/);
  assert.equal(out.coverage.capabilities.find(x => x.id === 'network').state, 'error', 'network reads identities too');
  assert.ok(!JSON.stringify(out.coverage).includes(KEY.accessKey));
  // The synthetic part-error scenario (email domains refused).
  const loaded = loaderA7.loadDefault();
  const snap = snapshotOf('part-error', { now: NOW, loaded });
  const c = coverageOf(snap, undefined, { loaded, packIds: ['ce'] });
  assert.deepEqual(c.capabilities.filter(x => x.state === 'error').map(x => x.id), Object.keys(snap.partErrors).flatMap(k => ({ mail: ['email'], id: ['identity'], cov: ['security', 'management'], net: ['network'], stack: ['backup'] })[k] || []));
});

test('FIX-A A7: after the gates, S5\'s count equals the report\'s ("checks used by these frameworks")', () => {
  const loaded = loaderA7.loadDefault();
  for (const name of ['northwind', 'stale-91d', 'empty-env', 'mfa-46-of-47']) {
    const snap = snapshotOf(name, { now: NOW, loaded });
    const frameworks = ['ce', 'gdpr32', 'cis-ig1'];
    const c = coverageOf(snap, undefined, { loaded, packIds: frameworks });
    const m = MODEL_A7.build(snap, loaded, null, stateOf({ frameworks }), NOW, { msp: { name: 'Contoso IT' } });
    assert.equal(c.checks.total, m.locked.facts['checks.total'], `${name} total`);
    assert.equal(c.checks.read, m.locked.facts['checks.read'], `${name} read`);
    // The stale scenario: stale evidence is not evidence on S5 either.
    if (name === 'stale-91d') assert.equal(c.anyCurrent, false);
  }
});

test('FIX-A A11: S5 carries the inspector upkeep as counts only (no names)', () => {
  const loaded = loaderA7.loadDefault();
  const snap = snapshotOf('northwind', { now: NOW, loaded });
  const u = coverageOf(snap, undefined, { loaded, packIds: ['ce'] }).upkeep;
  assert.equal(u.of, snap.sources.length);
  assert.equal(u.onSchedule + u.overdue + u.failing + u.notScheduled, u.of);
  assert.ok(u.failing >= 1);
});
