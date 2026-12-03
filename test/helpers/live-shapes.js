// Live-shaped synthetic scenarios (live fixes, 1 Dec 2026; package engine-truth). The first live run on roar2 showed
// shapes the Northwind fixtures never had: tool sprawl with one forgotten inspector (Contoso's 263-day Managed Printer),
// inspectors a few days behind a daily schedule ("Stale" to the engine, current to the report), people with no MFA
// data, and string booleans. These builders recreate those SHAPES from the synthetic Northwind Demo data only (no live
// data, no names from it). Each returns the same plain shape as test/helpers/scenarios.js: { name, env, pulledOn,
// parts, stack, truncated, errors }, and liveSnapshot(name) builds the snapshot the run would save.
//   sprawl-stale-printer  Windows Workstation agents 5 days old, Windows Server agents 5 days old, plus a Managed
//                         Printer launchpoint (and its printer device) last read 263 days ago        (L1 acceptance)
//   mixed-age             every launchpoint's age drawn in turn from {0, 5, 20, 42, 263, never}         (L1 Collect = report)
//   sprawl-mixed-agent    sprawl-stale-printer, plus one CONTRIBUTING Windows agent 120 days old         (L1(e))
//   daily-5d              every launchpoint daily, last good data 5 days ago (engine "Stale"), with a
//                         Veeam SPC backup system reporting "Success"                                  (L2 acceptance)
//   fresh-daily           the same, inspected an hour ago (the daily-5d baseline)
//   daily-5d-backup-failing   daily-5d, the backup inspector's last attempt failed (engine "Failing")    (L2)
//   daily-5d-backup-jobfail   daily-5d, the 5-day-old Veeam data reports failed jobs                     (L2)
//   mfa-ad-no-field       directory accounts with no MFA attribute beside M365/Duo with MFA            (L5 acceptance)
//   string-booleans       Duo enrolment and Windows agent flags as "False" / "FALSE" / missing          (L7 acceptance)
const { scenario, isoBefore } = require('./scenarios');

const NOW = '2026-11-30T10:00:00.000Z';
const clone = v => JSON.parse(JSON.stringify(v));

// Both inspector lists (the compliance part and the stack) carry every launchpoint, so the engine and stack agree.
const eachRow = (s, fn) => { for (const rows of [s.parts.insp.rows, s.stack.rows]) for (const r of rows) fn(r); };
const active = r => r.enabled && !/discovered|archived/i.test(r.status || '');
function setAge(r, pulledOn, days, { daily = true } = {}) {
  const at = days == null ? null : isoBefore(pulledOn, days);
  r.inspectedOn = at;
  r.lastAttempt = at ? { status: 'Completed', at, message: '' } : { status: 'Completed', at: isoBefore(pulledOn, 1), message: '' };
  if (daily) { r.scheduled = true; r.freq = { type: 'days', interval: 1 }; }
}
function addLaunchpoint(s, row) { s.parts.insp.rows.push(clone(row)); s.stack.rows.push(clone(row)); }

// The Managed Printer the live Contoso run had: management capability, role "Printers", 263 days old.
function withStalePrinter(s, days = 263) {
  const at = isoBefore(s.pulledOn, days);
  const lp = { lpId: 108801, name: 'Managed Printer - Northwind Demo', enabled: true, status: 'Active', inspectorId: 8801, inspector: 'Managed Printer',
    category: 'endpoint', freq: { type: 'days', interval: 1 }, scheduled: true, lastAttempt: { status: 'Completed', at, message: '' },
    systemId: 108802, systemDetailId: 108803, inspectedOn: at };
  addLaunchpoint(s, lp);
  s.parts.cov.devices.push({ id: 'synthetic-printer-0001', host: 'PRN-SYNTH-01', os: 'Embedded', osVersion: null, type: 'printer', category: 'iot', role: 'Printer', state: 'Inventory',
    lastSeen: isoBefore(s.pulledOn, 1), edr: [], antivirus: [], lastUser: null, inspectors: [{ alias: 'Managed Printer', systemId: lp.systemId, systemDetailId: lp.systemDetailId }] });
  if (Array.isArray(s.parts.cov.deployed)) s.parts.cov.deployed.push('Managed Printer');
  if (Array.isArray(s.parts.cov.systems)) s.parts.cov.systems.push({ inspector: 'Managed Printer', name: lp.name, systemId: lp.systemId, systemDetailId: lp.systemDetailId, lpId: lp.lpId, inspectorId: lp.inspectorId });
  return lp;
}

function sprawlStalePrinter() {
  const s = scenario('northwind', { now: NOW });
  eachRow(s, r => { if (active(r) && /^Windows (Workstation|Server)$/.test(r.inspector)) setAge(r, s.pulledOn, 5); });
  for (const w of s.parts.cov.windows) w.inspectedOn = isoBefore(s.pulledOn, 5);
  withStalePrinter(s);
  return s;
}

function mixedAge() {
  const s = scenario('northwind', { now: NOW });
  const AGES = [0, 5, 20, 42, 263, null];
  const byLp = new Map();
  let i = 0;
  for (const r of s.parts.insp.rows) if (active(r)) byLp.set(r.lpId, AGES[i++ % AGES.length]);
  eachRow(s, r => { if (byLp.has(r.lpId)) setAge(r, s.pulledOn, byLp.get(r.lpId)); });
  return s;
}

// One Windows agent that DID contribute devices, 120 days old: its devices still count, the age comes from the others.
function sprawlMixedAgent() {
  const s = sprawlStalePrinter();
  const used = new Set(s.parts.cov.windows.map(w => w.systemId));
  const target = s.parts.insp.rows.find(r => r.inspector === 'Windows Workstation' && used.has(r.systemId));
  eachRow(s, r => { if (r.lpId === target.lpId) setAge(r, s.pulledOn, 120); });
  for (const w of s.parts.cov.windows) if (w.systemId === target.systemId) w.inspectedOn = isoBefore(s.pulledOn, 120);
  return s;
}

// A Veeam SPC launchpoint with metrics stamped `days` before the pull.
function withVeeam(s, days, metrics, { failing = false } = {}) {
  const at = isoBefore(s.pulledOn, days);
  const lp = { lpId: 109901, name: 'Veeam SPC - Northwind Demo', enabled: true, status: 'Active', inspectorId: 9901, inspector: 'Veeam SPC',
    category: 'cloud', freq: { type: 'days', interval: 1 }, scheduled: true,
    lastAttempt: failing ? { status: 'Failed', at: isoBefore(s.pulledOn, 0.5), message: 'Authentication failed' } : { status: 'Completed', at, message: '' },
    systemId: 109902, systemDetailId: 109903, inspectedOn: at };
  addLaunchpoint(s, lp);
  s.stack.metrics = [...(s.stack.metrics || []), ...metrics.map(([n, v], i) => ({ s: lp.systemId, id: 990000 + i, n, at, v }))];
  s.stack.metricCount = s.stack.metrics.length;
  return lp;
}
function daily(days, veeam = [['Veeam SPC: Last Job Result', 'Success']], opts) {
  const s = scenario('northwind', { now: NOW });
  eachRow(s, r => { if (active(r)) setAge(r, s.pulledOn, days); });
  withVeeam(s, days, veeam, opts);
  return s;
}

// L5: three people with MFA in Microsoft 365 (and Duo) whose directory account has no MFA attribute, so Liongard's
// reconciled status reads PARTIAL; and two directory-only people with no MFA data at all.
function mfaAdNoField() {
  const s = scenario('northwind', { now: NOW });
  const tpl = s.parts.id.identities.find(i => i.enabled && i.mfa === 'YES');
  const mk = (n, extra) => ({ ...tpl, id: `00000000-0000-4000-8000-${String(900 + n).padStart(12, '0')}`, name: `Synthetic Person ${n}`, email: `synth${n}@northwind-demo.example`,
    username: `synth${n}@northwind-demo.example`, first: 'Synthetic', last: `Person${n}`, type: 'user', state: 'Inventory', enabled: true, privileged: false, activity: 'Active',
    lastLogin: isoBefore(s.pulledOn, 2), licences: [], deleted: false, ...extra });
  s.parts.id.identities = [
    mk(1, { mfa: 'PARTIAL', sources: ['Active Directory', 'Microsoft 365'] }),
    mk(2, { mfa: 'PARTIAL', sources: ['Active Directory', 'Microsoft 365'] }),
    mk(3, { mfa: 'PARTIAL', sources: ['Active Directory', 'Microsoft 365'], privileged: true }),
    mk(4, { mfa: null, sources: ['Active Directory'] }),
    mk(5, { mfa: null, sources: ['Active Directory'], privileged: true }),
  ];
  s.parts.id.duo = { users: [1, 2, 3].map(n => ({ u: `Synthetic Person ${n}`, e: `synth${n}@northwind-demo.example`, enr: true, last: isoBefore(s.pulledOn, 1), status: 'active' })), bypass: [], admins: [] };
  return s;
}

// L7: Duo "False", "FALSE" and a missing is_enrolled; Windows agents with string and missing flags.
function stringBooleans() {
  const s = scenario('northwind', { now: NOW });
  const users = s.parts.id.duo.users;
  users[0].enr = 'False';
  users[1].enr = 'FALSE';
  delete users[2].enr;
  const w = s.parts.cov.windows;
  w[0].sigOld = undefined; w[0].av = 'True'; w[0].rtp = 'True';
  w[1].fw = { d: 'True', p: 'False', u: 'True' };
  w[2].fw = { d: true, p: true };   // the Public profile flag missing
  return s;
}

const BUILDERS = {
  'sprawl-stale-printer': sprawlStalePrinter,
  'mixed-age': mixedAge,
  'sprawl-mixed-agent': sprawlMixedAgent,
  'daily-5d': () => daily(5),
  'fresh-daily': () => daily(1 / 24),
  'daily-5d-backup-failing': () => daily(5, [['Veeam SPC: Last Job Result', 'Success']], { failing: true }),
  'daily-5d-backup-jobfail': () => daily(5, [['Veeam SPC: Failed Jobs Count', 2], ['Veeam SPC: Last Job Result', 'Failed']]),
  'mfa-ad-no-field': mfaAdNoField,
  'string-booleans': stringBooleans,
};

function liveScenario(name) {
  const b = BUILDERS[name];
  if (!b) throw new Error(`Unknown live-shaped scenario "${name}". Known: ${Object.keys(BUILDERS).join(', ')}`);
  return { name, ...b() };
}
function liveRaw(name) {
  const s = liveScenario(name);
  return { s, raw: { environment: s.env, ...s.parts, stack: s.stack, truncated: s.truncated } };
}
function liveSnapshot(name, { loaded = null } = {}) {
  const SNAP = require('../../src/main/report/snapshot');
  const { s, raw } = liveRaw(name);
  return SNAP.build(raw, { id: '11111111-2222-4333-8444-666666666666', instance: 'synth', env: s.env, pulledOn: s.pulledOn, finishedOn: s.pulledOn, appVersion: 'test', loaded });
}

module.exports = { LIVE: Object.keys(BUILDERS), liveScenario, liveRaw, liveSnapshot, NOW };
