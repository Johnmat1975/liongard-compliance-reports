// Live should-fix, package collect-engine (L14, L15, L16). docs/build/live-should-collect-engine.md.
// The real vendored LiongardApi is driven by a timed fake Liongard (test/helpers/fake-liongard.js, global fetch), so the
// pull, the throttle and the per-item failures run exactly as they would live. Synthetic data only.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createRunner, coverageOf, skipFor } = require('../src/main/ipc/run');
const { createJobs } = require('../src/main/ipc/conn');
const { createStore } = require('../src/main/store');
const { LiongardApi, PACE } = require('../src/main/engine/api');
const LICENCES = require('../src/main/engine/panels/licences');
const SNAP = require('../src/main/report/snapshot');
const loader = require('../src/main/report/loader');
const RECENCY = require('../src/main/report/recency');
const { tempDir } = require('./helpers/fake-electron');
const { sprawl, fakeLiongard } = require('./helpers/fake-liongard');
const { boot, viewText } = require('./helpers/renderer');
const { liveSnapshot } = require('./helpers/live-shapes');

const NOW = new Date('2026-11-30T10:00:00.000Z');
const KEY = { instance: 'us1', accessKey: 'SYNTHKEY-CCCC3333', accessSecret: 'SYNTHSECRET-DDDD4444' };
const ENV = { ID: 4242, Name: 'Sprawl Synthetic' };
const loaded = loader.loadDefault();
const realFetch = global.fetch;
const pace0 = { rate: PACE.rate, windowMs: PACE.windowMs };
test.beforeEach(() => { PACE.sent.length = 0; });   // every test starts with an empty rate window (one process per file)
test.afterEach(() => { global.fetch = realFetch; Object.assign(PACE, pace0); PACE.sent.length = 0; });

function makeCtx() {
  const events = [];
  const factory = () => new LiongardApi(KEY);
  factory.synth = () => false;
  return {
    events, store: createStore(tempDir()), jobs: createJobs({ waitMs: 2000, tickMs: 5 }),
    settings: () => ({ instance: 'us1', env: ENV }), api: factory, now: () => NOW, app: { getVersion: () => '0.1.0' },
    creds: { redact: s => String(s) }, send: (_ch, p) => events.push(p), packs: () => loaded,
  };
}
const load = (ctx, id) => SNAP.load(ctx.store, { instance: 'us1', envId: ENV.ID }, id);

// ---------- L15 ----------
test('L15: 429s on 3 of 40 device reads make the pull partial, with "3 of 40 device reads failed (Liongard busy)"', async () => {
  const lps = Array.from({ length: 40 }, (_, i) => ({ id: 71000 + i, inspector: 'Windows Workstation', cat: 'endpoint', alias: `WS ${i}`, systemId: 81000 + i, detailId: 91000 + i }));
  const busy = new Set([91003, 91017, 91031]);
  const fake = fakeLiongard({ lps, busy });
  const ctx = makeCtx();
  const r = createRunner(ctx);
  r.start({ packs: ['ce'] });
  const out = await r.wait();
  assert.equal(out.state, 'partial', 'a thinner pull is never "complete"');
  const snap = load(ctx, out.snapshotId);
  assert.deepEqual(SNAP.check(snap), []);
  assert.equal(snap.state, 'partial');
  assert.deepEqual(snap.partErrors, {}, 'the part itself was read: not a part error');
  assert.equal(snap.itemErrors.cov.text, '3 of 40 device reads failed (Liongard busy)');
  assert.equal(snap.itemErrors.cov.failed, 3);
  assert.ok(snap.truncated.includes('3 of 40 device reads failed (Liongard busy)'), 'the report\'s Compliance basis lists it');
  assert.equal(out.coverage.itemErrors[0].text, '3 of 40 device reads failed (Liongard busy)');
  assert.equal(out.coverage.truncated, 0, 'not counted as a list cut short');
  // Each busy read was retried 3 times by the client: 4 answers of 429 each; the diagnostics count them.
  assert.equal(fake.byKind.evaluate, 37 + 3 * 4);
  assert.equal(out.diagnostics.busy, 12);
  assert.equal(out.diagnostics.retries, 9);
  assert.equal(out.diagnostics.parts.cov.failed, 3);
  assert.equal(out.diagnostics.parts.cov.reads, 40);
  // Licences reuse the devices part: its reads are not counted twice (no lic item errors; lic was skipped for CE).
  assert.equal(snap.itemErrors.lic, undefined);

  // Collect lists it under the partial banner.
  const b = await collectScreen(out, ['ce']);
  const list = b.doc.getElementById('readErrors');
  assert.ok(list, 'the read errors are listed');
  assert.match(list.textContent, /Devices and endpoint protection: 3 of 40 device reads failed \(Liongard busy\)/);
  assert.match(viewText(b.doc), /with gaps/);
  b.close();
});

test('L15: a swallowed device-list failure inside identities is listed too; a part that failed outright stays a part error', () => {
  const tally = {
    id: { reads: 1, failed: 0, causes: {}, lists: [{ what: 'the device list', cause: 'busy' }] },
    net: { reads: 2, failed: 2, causes: { forbidden: 2 }, lists: [] },
    cov: { reads: 5, failed: 1, causes: { busy: 1 }, lists: [] },
  };
  const out = SNAP.itemErrorsOf(tally, { id: 'done', net: 'done', cov: 'error' });
  assert.equal(out.id.text, 'the device list couldn’t be read (Liongard busy)');
  assert.equal(out.net.text, '2 of 2 firewall reads failed (no permission)');
  assert.equal(out.cov, undefined, 'a part error already says it');
});

test('L15: the snapshot check refuses "complete" with item errors', () => {
  const snap = liveSnapshot('fresh-daily', { loaded });
  assert.deepEqual(SNAP.check(snap), []);
  const bad = { ...snap, state: 'complete', truncated: [], itemErrors: { cov: { reads: 40, failed: 3, text: '3 of 40 device reads failed (Liongard busy)' } } };
  assert.ok(SNAP.check(bad).includes('state is complete but something was not read'));
  assert.ok(SNAP.check({ ...snap, itemErrors: { nope: { failed: 1, text: 'x' } } }).includes('itemErrors'));
});

// ---------- L16 ----------
test('L16 sprawl-60: 60 launchpoints collect under 30 s with no throttle wait, per-part timings and counts only', async () => {
  const lps = sprawl();
  assert.equal(lps.length, 60);
  const fake = fakeLiongard({ lps, latencyMs: 40 });
  const ctx = makeCtx();
  const r = createRunner(ctx);
  r.start({ packs: ['e8'] });   // Essential Eight cites no training check: licences are not collected
  const out = await r.wait();
  assert.equal(out.state, 'done');
  const d = out.diagnostics;
  assert.ok(d.totalMs < 30000, `collect took ${d.totalMs} ms`);
  assert.ok(d.calls <= PACE.rate, `${d.calls} calls stay inside one rate window`);
  assert.equal(d.calls, fake.calls);
  assert.equal(d.throttleWaits, 0);
  assert.equal(d.lastGoodSkipped, 9, 'never-read launchpoints are not looked up');
  assert.equal(d.lastGoodRuns, 5, 'failing launchpoints that once produced data still are');
  assert.equal(fake.byKind.lastGoodRun, 5);
  for (const k of SNAP.PART_KEYS) assert.ok(d.parts[k], k);
  for (const k of SNAP.PART_KEYS.filter(k => k !== 'lic')) assert.ok(Number.isFinite(d.parts[k].ms), `${k} has a timing`);
  assert.equal(d.parts.lic.state, 'skipped');
  // Counts only: no names, paths or IDs from Liongard in the diagnostics.
  assert.doesNotMatch(JSON.stringify(d), /Windows|Sprawl|\/v[12]\/|7\d{4}/);
  const snap = load(ctx, out.snapshotId);
  assert.deepEqual(snap.skipped, { lic: 'Not collected: no framework chosen for this report uses licence or training data.' });
  assert.deepEqual(snap.partErrors, {});
  const training = snap.checks.find(c => c.key === 'training');
  assert.equal(training.status, 'none', 'not collected is never a pass');
  assert.equal(training.unread, true);
  assert.match(training.evidence, /^Not collected/);
  assert.ok(ctx.events.some(e => e.part === 'lic' && e.partState === 'skipped'));
  assert.ok(ctx.events.filter(e => e.part).every(e => Number.isFinite(e.calls)), 'every part event carries the call counter');
});

test('L16 sprawl-60 with a framework that cites training: licences are collected, licence reads run together (seat reads skipped), still under budget', async () => {
  const fake = fakeLiongard({ lps: sprawl(), latencyMs: 40 });
  const ctx = makeCtx();
  const r = createRunner(ctx);
  r.start({ packs: ['cis-ig1'] });
  const out = await r.wait();
  assert.equal(out.state, 'done');
  assert.equal(out.diagnostics.parts.lic.state, 'done');
  assert.ok(out.diagnostics.totalMs < 30000);
  assert.ok(out.diagnostics.calls <= PACE.rate, `${out.diagnostics.calls} calls`);
  assert.equal(out.diagnostics.throttleWaits, 0);
  assert.ok(fake.maxInFlight.evaluate > 1);
});

test('L16: licence-rule and seat reads run in parallel (one round of latency, not one per read)', async () => {
  const sys = ['Microsoft 365', 'KnowBe4', 'Duo Security', 'NinjaOne'].map((inspector, i) => ({ enabled: true, inspector, name: inspector, systemId: 10 + i, systemDetailId: 20 + i, inspectedOn: '2026-11-29T00:00:00.000Z' }));
  let inFlight = 0, max = 0;
  const api = {
    systems: async () => sys,
    evaluate: async () => { inFlight++; max = Math.max(max, inFlight); await new Promise(r => setTimeout(r, 30)); inFlight--; return null; },
  };
  const out = await LICENCES.collect(api, { ID: 1 }, { cov: { error: 'n/a' }, id: { error: 'n/a' } });
  assert.equal(max, 4, 'all four licence-rule reads were in flight together');
  assert.deepEqual(Object.keys(out.systems).sort(), ['Duo Security', 'KnowBe4', 'Microsoft 365', 'NinjaOne']);
  // A failed licence-rule read still fails the part.
  api.evaluate = async () => { throw new Error('POST /v2/dataprints/evaluate/20 failed: 429 Too Many Requests'); };
  await assert.rejects(LICENCES.collect(api, { ID: 1 }, { cov: {}, id: {} }), /429/);
});

test('L16: when the app paces itself, Collect hears about it (pacing event with the call count), and the run still finishes', async () => {
  Object.assign(PACE, { rate: 6, windowMs: 300 });
  const lps = Array.from({ length: 6 }, (_, i) => ({ id: 72000 + i, inspector: 'Windows Workstation', cat: 'endpoint', alias: `WS ${i}`, systemId: 82000 + i, detailId: 92000 + i }));
  fakeLiongard({ lps });
  const ctx = makeCtx();
  const r = createRunner(ctx);
  r.start({ packs: ['ce'] });
  const out = await r.wait();
  assert.equal(out.state, 'done');
  const pacing = ctx.events.filter(e => e.pacing);
  assert.ok(pacing.length >= 1, 'a pacing event was sent');
  assert.match(pacing[0].message, /^Pacing requests to stay under Liongard’s rate limit: continuing in \d+ s \(\d+ calls so far\)\.$/);
  assert.ok(out.diagnostics.throttleWaits >= 1 && out.diagnostics.throttleWaitSec >= 0);
  assert.ok(pacing.length < out.diagnostics.throttleWaits || out.diagnostics.throttleWaits === 1, 'one event per wait, not one per waiting request');
});

test('L16: the pacing banner and live call counter on the running screen', async () => {
  let send = null;
  const view = { runId: 'run-0002', instance: 'us1', envId: 9001, envName: 'Northwind Demo', startedOn: NOW.toISOString(), deadlineAt: NOW.toISOString(),
    parts: SNAP.PARTS.map(p => ({ part: p.part || p.key, label: p.label, state: 'waiting' })), done: 0, of: SNAP.PARTS.length, paused: null, calls: 0, pacing: null };
  const runner = { start: () => view, cancel: () => ({ ok: true }), status: () => ({ running: null, last: null, names: { ce: 'Cyber Essentials v3.3 (Danzell)' } }), wait: async () => null };
  const b = await boot({ settings: { env: { ID: 9001, Name: 'Northwind Demo' } }, runner });
  Object.assign(b.App.wizardFor(9001), { frameworks: ['ce'], primary: 'ce' });
  const orig = b.lgcr.run.onProgress;
  b.lgcr.run.onProgress = fn => { send = fn; return orig(fn); };
  await b.App.go('collect'); await b.settle(10);
  assert.match(viewText(b.doc), /Report on: Cyber Essentials v3\.3 \(Danzell\) \(lead\)/, 'L14: the name, not "CE (lead)"');
  b.doc.getElementById('startRun').click(); await b.settle(10);
  assert.equal(b.doc.getElementById('runCalls').textContent, '0 calls to Liongard so far.');
  send({ runId: 'run-0002', envId: 9001, state: 'running', part: 'cov', label: 'Devices and endpoint protection', partState: 'start', done: 0, of: 7, calls: 41 });
  assert.equal(b.doc.getElementById('runCalls').textContent, '41 calls to Liongard so far.');
  send({ runId: 'run-0002', envId: 9001, state: 'running', pacing: { waitSec: 48, calls: 80 }, message: 'x' });
  assert.match(b.doc.getElementById('runPacing').textContent, /Pacing requests to stay under Liongard’s rate limit: continuing in 48 s \(80 calls so far\)\./);
  assert.equal(b.doc.getElementById('runCalls').textContent, '80 calls to Liongard so far.');
  b.close();
});

test('L16: skipFor collects licences only when a chosen framework cites training (and everything when unsure)', () => {
  assert.deepEqual(Object.keys(skipFor(loaded, ['e8'])), ['lic']);
  assert.deepEqual(Object.keys(skipFor(loaded, ['ce', 'gdpr32'])), ['lic']);
  assert.deepEqual(skipFor(loaded, ['ce', 'cis-ig1']), {});
  assert.deepEqual(skipFor(loaded, null), {});
  assert.deepEqual(skipFor(loaded, ['e8', 'not-a-pack']), {});
});

// ---------- L14 ----------
async function collectScreen(last, frameworks) {
  const runner = { start: () => { throw new Error('not here'); }, cancel: () => ({ ok: false }),
    status: () => ({ running: null, last: { ...last, envId: 9001, runId: 'run-0001' }, names: Object.fromEntries(Object.entries(loaded.packs).map(([id, p]) => [id, p.name])) }), wait: async () => last };
  const b = await boot({ settings: { env: { ID: 9001, Name: 'Northwind Demo' } }, runner });
  Object.assign(b.App.wizardFor(9001), { frameworks, primary: frameworks[0], lastRunId: 'run-0001' });
  await b.App.go('collect'); await b.settle(10);
  return b;
}

test('L14 Astro shape: a never-read inspector means "Liongard answered every request; 1 inspector has never produced data", not "Every part was read"', async () => {
  const snap = liveSnapshot('fresh-daily', { loaded });
  // One more evidence inspector that has never produced data (Astro's "Servers & virtualisation: Never read").
  const live = snap.sources.find(s => s.caps && s.caps.length);
  snap.sources.push({ ...live, lpId: 99999, systemId: null, systemDetailId: null, ageDays: null, lastGood: null, health: 'Failing' });
  const cov = coverageOf(snap, RECENCY.LIMITS, { loaded, packIds: ['e8'] });
  assert.ok(cov.neverRead >= 1);
  assert.equal(cov.frameworks.length, 1);
  assert.equal(cov.frameworks[0].name, 'Essential Eight');
  const b = await collectScreen({ state: 'done', finishedOn: NOW.toISOString(), coverage: { ...cov, anyCurrent: true }, calls: 64, diagnostics: { throttleWaitSec: 0 } }, ['e8']);
  const t = viewText(b.doc);
  assert.doesNotMatch(t, /Every part was read/);
  assert.match(t, new RegExp(`Liongard answered every request; ${cov.neverRead === 1 ? '1 inspector has' : `${cov.neverRead} inspectors have`} never produced data\\.`));
  assert.match(t, /Report on: Essential Eight \(lead\)/);
  assert.doesNotMatch(t, /E8 \(lead\)/);
  const fw = b.doc.getElementById('fwEvidenced');
  assert.ok(fw, 'per-framework coverage shows before Build');
  assert.match(fw.textContent, new RegExp(`Essential Eight: Liongard evidences ${cov.frameworks[0].evidenced} of ${cov.frameworks[0].total} strategies\\.`));
  assert.ok(b.doc.getElementById('buildReport'));
  assert.match(b.doc.getElementById('runCallsDone').textContent, /^64 calls to Liongard\.$/);
  b.close();
});

test('L14: with every inspector read, the clean wording stays; Collect\'s "evidences N of M" equals the report roll-up\'s', async () => {
  const snap = liveSnapshot('fresh-daily', { loaded });
  const cov = coverageOf(snap, RECENCY.LIMITS, { loaded, packIds: ['ce', 'cis-ig1'] });
  const { rollup } = require('../src/main/report/rollup');
  const r = rollup(snap, loaded, { packIds: ['ce', 'cis-ig1'] });
  assert.deepEqual(cov.frameworks.map(f => [f.id, f.evidenced, f.total]), r.frameworks.map(f => [f.id, f.evidenced, f.total]));
  if (cov.neverRead === 0 && cov.anyCurrent) {
    const b = await collectScreen({ state: 'done', finishedOn: NOW.toISOString(), coverage: cov }, ['ce', 'cis-ig1']);
    assert.match(viewText(b.doc), /Every part was read\./);
    b.close();
  }
});
