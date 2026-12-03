// WP11's small additions on the main side, used by the setup screens: the S5 coverage summary (run.js coverageOf),
// the S4 "capabilities from the last pull" and form labels (profile:recommend), and the S2 per-client status
// (data:info profile / lastPull / lastIssued). Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { coverageOf } = require('../src/main/ipc/run');
const PROFILE = require('../src/main/ipc/profile');
const DATA = require('../src/main/ipc/data');
const SNAP = require('../src/main/report/snapshot');
const loader = require('../src/main/report/loader');
const { createStore } = require('../src/main/store');
const { snapshotOf } = require('./helpers/scenarios');
const { tempDir } = require('./helpers/fake-electron');

const NOW = new Date('2026-11-30T10:00:00.000Z');
const NW = { ID: 9001, Name: 'Northwind Demo' };

test('coverageOf: one row per capability, banded by its freshest inspector; part errors and unread checks counted', () => {
  const snap = snapshotOf('northwind', { now: NOW, loaded: loader.loadDefault() });
  snap.sources = [
    { caps: ['identity'], ageDays: 3, enabled: true },
    { caps: ['identity'], ageDays: 200, enabled: true },     // the freshest one decides
    { caps: ['backup'], ageDays: 45, enabled: true },
    { caps: ['network'], ageDays: 120, enabled: true },
    { caps: ['email'], ageDays: null, enabled: true },
    { caps: ['servers'], ageDays: 1, enabled: false },        // disabled launchpoints don't count
  ];
  snap.partErrors = { mail: 'This key can’t read email domains (403 on /v1/domains).' };
  const c = coverageOf(snap);
  const st = Object.fromEntries(c.capabilities.map(x => [x.id, x.state]));
  assert.equal(st.identity, 'current');
  assert.equal(st.backup, 'aging');
  assert.equal(st.network, 'stale');
  assert.equal(st.email, 'error', 'FIX-A A7: a part Liongard refused is an error, never "unread" or "current"');
  assert.equal(st.servers, 'not-covered');
  assert.ok(!('other' in st));
  assert.deepEqual(c.partErrors, [{ part: 'mail', label: 'Email domains', text: snap.partErrors.mail }]);
  assert.equal(c.checks.scope, 'frameworks');   // FIX-A A7: only the checks the run's frameworks cite, after the gates
  assert.ok(c.checks.total < snap.checks.length && !('evidence' in c.checks));
  assert.equal(c.checks.read + c.checks.unread, c.checks.total);
  assert.doesNotMatch(JSON.stringify(c), /Northwind/, 'no client data in the summary');
});

test('profile:recommend: form labels for S3/S4, and capabilities "latest" from the newest pull of the pinned client', () => {
  const store = createStore(tempDir());
  const ctx = { store, now: () => NOW, packs: () => loader.loadDefault(), settings: () => ({ instance: 'synth', env: NW }), api: { synth: () => true } };
  let out = PROFILE.handlers.recommend({ capabilities: 'latest' }, ctx);
  assert.ok(out.questions.length >= 6 && out.countries.length > 30 && out.tierLabels.length === 5 && out.regionLabels.length >= 5);
  assert.equal(out.capabilitiesFrom, null, 'no pull yet');
  assert.ok(out.items.every(i => !i.coverage || i.coverage.known === false), 'without a pull: the ceiling');
  const snap = snapshotOf('northwind', { now: NOW, loaded: loader.loadDefault() });
  SNAP.save(store, { ...snap, instance: 'synth', env: NW });
  out = PROFILE.handlers.recommend({ capabilities: 'latest' }, ctx);
  assert.deepEqual(out.capabilitiesFrom, { snapshotId: snap.id, pulledOn: snap.pulledOn });
  // FIX-A A16: after a pull, coverage is the pull's evidenced count, worded as the report words it.
  assert.ok(out.items.some(i => i.coverage && i.coverage.known === true && i.coverage.basis === 'pull' && /in the last pull$/.test(i.coverage.text)));
  assert.ok(!JSON.stringify(out).includes('"checks"'), 'the snapshot itself never leaves main');
  // An explicit list still works as before (WP5 contract unchanged).
  out = PROFILE.handlers.recommend({ capabilities: ['email'] }, ctx);
  assert.equal(out.capabilitiesFrom, null);
});

test('data:info: per-client profile flag and the newest pull / issue times (file dates only, no names)', () => {
  const store = createStore(tempDir());
  const ctx = { store, settings: () => ({ instance: 'synth', env: NW }), crypto: { available: () => true, keyPresent: () => true }, lastPurge: null };
  const put = (rel, obj) => { fs.mkdirSync(path.dirname(store.file(rel)), { recursive: true }); store.write(rel, obj); };
  put('clients/synth/9001/profile.json', { profile: {} });
  put('clients/synth/9001/snapshots/s1.json', { pulledOn: NOW.toISOString() });
  put('clients/synth/9002/reports/rep-00000001/report.json', { id: 'rep-00000001' });
  const info = DATA.handlers.info(null, ctx);
  const a = info.clients.find(c => c.envId === 9001), b = info.clients.find(c => c.envId === 9002);
  assert.equal(a.profile, true);
  assert.match(a.lastPull, /^\d{4}-\d\d-\d\dT/);
  assert.equal(a.lastIssued, null);
  assert.equal(b.profile, false);
  assert.equal(b.lastPull, null);
  assert.equal(b.reports, 1);
});
