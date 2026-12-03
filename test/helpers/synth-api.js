// Synthetic Liongard client for development and tests (LGCR_SYNTH=1, see src/main/secure/creds.js createApiFactory).
// It serves the synthetic "Northwind Demo" data (test/fixtures-synth) and two more synthetic clients, so the whole flow
// (connect, pick a client, collect, build a report) can be exercised with no API key and no network.
// It lives in test/ and is required lazily, so it is never loaded in, or packaged with, an installed copy.
//
// How the run uses it: report/snapshot.js pull() asks `api.collectPart(part, env)` for each compliance part (cov, id,
// mail, net, insp, lic) and for the stack, instead of running the vendored collectors, which would need real dataprint
// queries. The other LiongardApi methods the collectors and screens call are here too, answering from the same data
// (systems, launchpoints) or empty (inventory, alerts, metric values…), so nothing calls Liongard by accident.
const { scenario } = require('./scenarios');

// The synthetic clients this key "sees". Names are invented; IDs are in the 9000s so they never look like a real env.
const CLIENTS = [
  { ID: 9001, Name: 'Northwind Demo', scenario: 'northwind' },
  { ID: 9002, Name: 'Harbour Lane Dental', scenario: 'part-error' },   // the key can't read email domains
  { ID: 9003, Name: 'Riverside Freight', scenario: 'empty-env' },      // nothing connected yet
];
const PARTS = ['cov', 'id', 'mail', 'net', 'insp', 'lic', 'stack'];

// createSynthApi({ instance, now, clients, delay, hang })
//   now     — Date or ISO; the fixture's timestamps are moved so its pull lands here (default: the real clock, so the
//             data never goes stale on a developer's machine).
//   clients — replaces CLIENTS ([{ ID, Name, scenario }]).
//   delay   — ms before each part answers (a number, or { [part]: ms }), to watch progress or test the deadline.
//   hang    — parts that never answer (cancel and deadline tests).
function createSynthApi({ instance = 'synth', now, clients = CLIENTS, delay = 0, hang = [] } = {}) {
  const at = now ? new Date(now) : new Date();
  const cache = new Map();
  const find = envId => clients.find(c => c.ID === +envId);
  // One fresh scenario copy per client per api object (one api object = one job, like the real client's memo).
  function dataFor(envId) {
    const c = find(envId);
    if (!c) return Promise.reject(new Error(`Liongard refused the API key (403). Check the key, secret and instance.`));
    if (!cache.has(c.ID)) cache.set(c.ID, scenario(c.scenario, { now: at, env: { ID: c.ID, Name: c.Name } }));
    return Promise.resolve(cache.get(c.ID));
  }
  const wait = part => {
    if (hang.includes(part)) return new Promise(() => {});
    const ms = typeof delay === 'number' ? delay : (delay && delay[part]) || 0;
    return ms ? new Promise(r => setTimeout(r, ms)) : Promise.resolve();
  };
  const copy = v => JSON.parse(JSON.stringify(v));

  const api = {
    synthetic: true,
    instance,
    calls: 0,
    truncated: [],
    // Same contract as LiongardApi.cut: note a list that was cut off at a page limit.
    cut(what) { if (!this.truncated.includes(what)) this.truncated.push(what); },

    async environments() {
      api.calls++;
      return clients.map(c => ({ ID: c.ID, Name: c.Name })).sort((a, b) => a.Name.localeCompare(b.Name));
    },

    // The run's hook: one raw compliance part (or 'stack') for a client, as the vendored collector would return it.
    async collectPart(part, env) {
      if (!PARTS.includes(part)) throw new Error(`Unknown part ${part}`);
      api.calls++;
      const s = await dataFor(env.ID);
      await wait(part);
      if (s.errors[part]) throw new Error(s.errors[part]);
      for (const t of s.truncated) api.cut(t);
      return copy(part === 'stack' ? s.stack : s.parts[part]);
    },

    // LiongardApi methods, answered from the same data (or empty), so no collector can reach the network.
    async systems(envId) { api.calls++; return copy((await dataFor(envId)).parts.insp.rows || []); },
    async launchpoints(envId) {
      return (await api.systems(envId)).map(r => ({ ID: r.lpId, Alias: r.name, Enabled: r.enabled, Status: r.status, Inspector: { ID: r.inspectorId, Alias: r.inspector, InspectorCategory: r.category } }));
    },
    async latestRuns() { return new Map(); },
    async lastGoodRun() { return null; },
    async inventory(_kind, envId) { await dataFor(envId); return []; },
    async evaluate() { throw new Error('The synthetic client has no dataprints to evaluate.'); },
    async metricValues() { return []; },
    async alerts(envId) { await dataFor(envId); return []; },
    async detections(envId) { await dataFor(envId); return []; },
    async inspectorCatalog() { return []; },
    async metricQuery() { return null; },
    async metricCatalog() { return []; },
    async allLaunchpoints() { return []; },
    async allLatestRuns() { return []; },
    async v1All() { return []; },
  };
  return api;
}

module.exports = { createSynthApi, CLIENTS, PARTS };
