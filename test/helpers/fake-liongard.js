// A timed fake Liongard (global fetch) for the collect-engine live should-fix tests (L15, L16). It serves just the
// endpoints the vendored collectors call, from a synthetic launchpoint list, with a per-call latency, and can answer
// 429 for chosen dataprints. Synthetic names and IDs only (env 4242, IDs in the 70000s); nothing reaches the network.
'use strict';
const { res } = require('./fake-electron');

const AT = '2026-11-29T08:00:00.000Z';

// sprawl(n): a 60-launchpoint client shaped like the live Astro tenant: mostly Windows agents, some cloud and network
// tools, 9 launchpoints that never produced data (no system) and 5 failing ones that did once (they have a system).
function sprawl() {
  const lps = [];
  let id = 70000;
  const add = (inspector, { cat = 'endpoint', never = false, failing = false, alias } = {}) => {
    id++;
    lps.push({ id, inspector, cat, never, failing, alias: alias || `${inspector} ${id}`, systemId: never ? null : id + 100000, detailId: never || failing ? null : id + 200000 });
  };
  for (let i = 0; i < 28; i++) add('Windows Workstation');
  for (let i = 0; i < 5; i++) add('Windows Server');
  for (let i = 0; i < 3; i++) add('Internet Domain/DNS', { cat: 'network' });
  for (let i = 0; i < 2; i++) add('TLS/SSL', { cat: 'network' });
  add('SonicWall', { cat: 'network' });
  add('Cisco Meraki', { cat: 'network' });
  add('Microsoft 365', { cat: 'cloud' });
  add('KnowBe4', { cat: 'cloud' });
  add('Duo Security', { cat: 'cloud' });
  add('Datto RMM', { cat: 'cloud' });
  add('SentinelOne', { cat: 'cloud' });
  add('Active Directory', { cat: 'appservices' });
  for (let i = 0; i < 9; i++) add('Veeam Backup & Replication', { cat: 'appservices', never: true });
  for (let i = 0; i < 5; i++) add('Ubiquiti UniFi', { cat: 'network', failing: true });
  return lps;
}

// fakeLiongard({ lps, latencyMs, busy: Set(systemDetailId) }) → stats; installs global.fetch.
//   stats: { calls, byKind: { [kind]: n }, inFlight, maxInFlight: { [kind]: n } }
function fakeLiongard({ lps, latencyMs = 0, busy = new Set() }) {
  const stats = { calls: 0, byKind: {}, inFlight: {}, maxInFlight: {} };
  const sleep = ms => (ms ? new Promise(r => setTimeout(r, ms)) : Promise.resolve());
  global.fetch = async (url, init) => {
    const u = new URL(url);
    if (u.host !== 'us1.app.liongard.com') throw new Error(`unexpected host ${u.host}`);
    const p = u.pathname.replace(/^\/api/, '');
    const conds = u.searchParams.getAll('conditions[]').map(c => JSON.parse(c));
    const page = +(u.searchParams.get('page') || 0);
    const kind = p.startsWith('/v2/dataprints/evaluate') ? 'evaluate' : p.startsWith('/v1/timeline') ? (conds.some(c => c.path === 'Launchpoint/ID') ? 'lastGoodRun' : 'latestRuns') : p.split('/').slice(0, 3).join('/');
    stats.calls++; stats.byKind[kind] = (stats.byKind[kind] || 0) + 1;
    stats.inFlight[kind] = (stats.inFlight[kind] || 0) + 1;
    stats.maxInFlight[kind] = Math.max(stats.maxInFlight[kind] || 0, stats.inFlight[kind]);
    try {
      await sleep(latencyMs);
      if (kind === 'evaluate') {
        const detail = +p.split('/').pop();
        if (busy.has(detail)) return res(429, 'Too Many Requests', { 'retry-after': '0' });
        const lp = lps.find(l => l.detailId === detail) || {};
        if (/^Windows/.test(lp.inspector || '')) {
          return res(200, { Data: { Value: { name: `WS-${detail}`, caption: 'Microsoft Windows 11 Pro', build: '26100', av: true, rtp: true, sigOld: false, mode: 'Normal', thirdPartyAv: [], fw: { d: true, p: true, u: true }, pending: [] } } });
        }
        return res(200, { Data: { Value: null } });
      }
      if (p === '/v1/launchpoints') {
        if (page > 0) return res(200, []);
        return res(200, lps.map(l => ({ ID: l.id, Alias: l.alias, Enabled: true, Status: 'Active', System: l.systemId ? { ID: l.systemId } : null,
          Inspector: { ID: 900 + l.inspector.length, Alias: l.inspector, InspectorCategory: l.cat }, FreqType: 'days', FreqInterval: 1, NextScheduledFor: AT })));
      }
      if (kind === 'latestRuns') {
        return res(200, lps.map(l => ({ ID: l.id + 300000, Launchpoint: { ID: l.id }, System: l.never ? null : { ID: l.systemId },
          SystemDetail: l.detailId ? { ID: l.detailId } : null, Status: l.never || l.failing ? 'Failed' : 'Completed', FinishedAt: AT, CreatedOn: AT, ExitMessage: '' })));
      }
      if (kind === 'lastGoodRun') return res(200, []);
      if (p.startsWith('/v2/inventory/device-profiles')) {
        const devices = lps.filter(l => /^Windows/.test(l.inspector) && l.detailId).map(l => ({ ID: l.id, Hostname: `WS-${l.detailId}`, OperatingSystem: 'Windows 11 Pro', Type: l.inspector === 'Windows Server' ? 'Server' : 'Workstation',
          InventoryState: 'Active', LastSeen: AT, Inspectors: [{ Alias: l.inspector, SystemID: l.systemId, SystemDetailID: l.detailId }] }));
        return res(200, { Data: { DeviceProfiles: devices, Pagination: { HasMoreRows: false } } });
      }
      if (p.startsWith('/v2/inventory/identities')) return res(200, { Data: { Identities: [], Pagination: { HasMoreRows: false } } });
      if (p.startsWith('/v2/metrics/evaluate')) return res(200, { Data: [], Pagination: { HasMoreRows: false } });
      if (p.startsWith('/v2/')) return res(200, { Data: [] });
      return res(200, []);
    } finally { stats.inFlight[kind]--; }
  };
  return stats;
}

module.exports = { sprawl, fakeLiongard, AT };
