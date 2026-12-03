// Synthetic scenarios: the raw evidence one run would collect for a client, built from the checked-in synthetic
// "Northwind Demo" fixtures (test/fixtures-synth). Synthetic data only; tests never read any fixtures/ folder.
// WP4 started this file (the scenarios the run and the synthetic client need); WP6 extended it (stale-91d, aging-89d,
// fresh-1h, never-inspected, mfa-46-of-47, backup-2019, backup-failed). Each scenario is plain data:
//   { name, env: { ID, Name }, pulledOn, parts: { cov, id, mail, net, insp, lic }, stack, truncated: [], errors: {} }
// - `parts` are the raw compliance parts exactly as the vendored collectors return them (engine/panels/*.collect).
// - `stack` is the raw stack (engine/stack.js collectEnv shape: { environment, rows, metrics, metricCount }).
// - `errors[part]` makes that part fail with the message (the run keeps it as { error }); `truncated` lists cut lists.
// scenario(name, { now }) returns a fresh deep copy. With `now`, every ISO timestamp is moved by the same amount so the
// fixture's pull time lands on `now`: evidence keeps its relative age (a 40-day-old inspection stays 40 days old).
const { fixture } = require('./fixtures');

const PART_KEYS = ['cov', 'id', 'mail', 'net', 'insp', 'lic'];
const ISO = /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z\b/g;

// Move every ISO-8601 UTC timestamp in a JSON-able value by `ms`.
function shiftDates(value, ms) {
  if (!ms) return value;
  return JSON.parse(JSON.stringify(value).replace(ISO, s => new Date(Date.parse(s) + ms).toISOString()));
}

// The Northwind Demo pull: the six compliance parts plus a stack built from the inspector rows. There is no metric
// capture in the fixtures, so the stack has no metric findings (the Ops Portal's own tests do the same).
function northwind() {
  const c = fixture('compliance');
  const insp = fixture('inspectors');
  return {
    pulledOn: c.pulledOn,
    env: { ...c.environment },
    parts: Object.fromEntries(PART_KEYS.map(k => [k, c[k]])),
    stack: { environment: insp.environment, rows: insp.rows, metrics: [], metricCount: 0 },
    truncated: [],
    errors: {},
  };
}

// A client with nothing connected: every collector answers, with nothing in it.
function emptyEnv() {
  const base = northwind();
  const environment = base.env;
  return {
    ...base,
    parts: {
      cov: { environment, devices: [], deployed: [], systems: [], windows: [], bitlockerAlerts: [] },
      id: { environment, identities: [], devices: [], inventory: [], links: [], duo: null, duoSys: null },
      mail: { environment, dns: [], tls: [] },
      net: { environment, fw: [], otherNetwork: [], devices: [], emails: [] },
      insp: { environment, rows: [] },
      lic: { environment, inspectedOn: null, systems: {}, data: {}, missing: [], seatData: {} },
    },
    stack: { environment, rows: [], metrics: [], metricCount: 0 },
  };
}

// ---------- WP6 scenarios (recency, MFA population, backup facts) ----------
const DAY = 864e5;
const isoBefore = (iso, days) => new Date(Date.parse(iso) - days * DAY).toISOString();

// Every launchpoint's last good data (and last attempt) set to `days` before the pull; null = never produced data.
// Applied to both inspector lists (the compliance part and the stack), so the engine and the stack agree.
function aged(days, { scheduleDaily = false } = {}) {
  const base = northwind();
  const at = days == null ? null : isoBefore(base.pulledOn, days);
  for (const rows of [base.parts.insp.rows, base.stack.rows]) for (const r of rows) {
    if (!r.enabled || /discovered|archived/i.test(r.status || '')) continue;   // leave Inactive rows alone
    r.inspectedOn = at;
    r.lastAttempt = at ? { status: 'Completed', at, message: '' } : { status: 'Completed', at: isoBefore(base.pulledOn, 1), message: '' };
    if (scheduleDaily) { r.scheduled = true; r.freq = { type: 'days', interval: 1 }; }
  }
  return base;
}

// 47 enabled people, 3 of them admins; all have MFA except one ordinary user. The engine's "MFA for all users" check
// rounds 46 of 47 to 98% and passes it; STRICT frameworks must still fail (AC-09, roll-up rule R1).
function mfa46of47() {
  const base = northwind();
  const tpl = base.parts.id.identities.find(i => i.enabled && i.privileged && i.mfa === 'YES' && i.type === 'user');
  base.parts.id.identities = Array.from({ length: 47 }, (_, i) => ({
    ...tpl,
    id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
    name: `Synthetic Person ${i + 1}`,
    email: `person${i + 1}@northwind-demo.example`,
    username: `person${i + 1}@northwind-demo.example`,
    privileged: i < 3,
    mfa: i === 46 ? 'NO' : 'YES',
  }));
  base.parts.id.duo = null;
  base.parts.id.duoSys = null;
  return base;
}

// A fresh Veeam SPC launchpoint (daily, inspected an hour before the pull) with two current metrics.
// `metrics` is [[name, value]]; each metric is stamped an hour before the pull (inside the engine's 14-day window).
function withBackup(metrics) {
  const base = northwind();
  const at = isoBefore(base.pulledOn, 1 / 24);
  const row = {
    lpId: 109901, name: 'Veeam SPC - Northwind Demo', enabled: true, status: 'Active', inspectorId: 9901, inspector: 'Veeam SPC',
    category: 'cloud', freq: { type: 'days', interval: 1 }, scheduled: true, lastAttempt: { status: 'Completed', at, message: '' },
    systemId: 109902, systemDetailId: 109903, inspectedOn: at,
  };
  base.parts.insp.rows.push({ ...row });
  base.stack.rows.push({ ...row });
  base.stack.metrics = metrics.map(([n, v], i) => ({ s: row.systemId, id: 990000 + i, n, at, v }));
  base.stack.metricCount = base.stack.metrics.length;
  return base;
}

// name → builder. Keep names stable: tests and the synthetic client refer to them.
const BUILDERS = {
  northwind,
  'empty-env': emptyEnv,
  // Every part fails: nothing may read as a pass (GR-2).
  'all-errored': () => ({ ...northwind(), errors: Object.fromEntries([...PART_KEYS, 'stack'].map(k => [k, `GET /v1/synthetic failed: 503 (${k})`])) }),
  // The key can't read email domains: one part error, everything else read.
  'part-error': () => ({ ...northwind(), errors: { mail: "This key can't read dataprints (403 on /v2/dataprints/evaluate)." } }),
  // A list Liongard cut off at its page limit.
  truncated: () => ({ ...northwind(), truncated: ['devices (first 19800)'] }),
  // WP6. Every inspector's newest data is 91 days old: NO EVIDENCE · STALE everywhere (D4a, AC-08).
  'stale-91d': () => aged(91),
  // 89 days: still scored, labelled AGING (D4a, AC-08).
  'aging-89d': () => aged(89),
  // Every inspector inspected an hour ago on a daily schedule: all current.
  'fresh-1h': () => aged(1 / 24, { scheduleDaily: true }),
  // No inspector has ever produced data: never = stale (D4a).
  'never-inspected': () => aged(null),
  // MFA on 46 of 47 people (AC-09).
  'mfa-46-of-47': mfa46of47,
  // The brief's Veeam case: a fresh inspector reports "Success", but the last job ran in 2019 (D4b, AC-08). No metric
  // name reads as a failure, so the vendored engine passes the backup check; the roll-up caps it at IN PART.
  'backup-2019': () => withBackup([['Veeam SPC: Last Job Result', 'Success'], ['Veeam SPC: Last Job Run', '2019-03-14T02:00:00.000Z']]),
  // A failed-jobs count the engine does read: the backup check fails in the vendored engine already.
  'backup-failed': () => withBackup([['Veeam SPC: Failed Jobs Count', 2], ['Veeam SPC: Last Job Result', 'Failed']]),
};

function scenario(name = 'northwind', { now, env } = {}) {
  const build = BUILDERS[name];
  if (!build) throw new Error(`Unknown synthetic scenario "${name}". Known: ${Object.keys(BUILDERS).join(', ')}`);
  let s = build();
  if (now) s = shiftDates(s, new Date(now).getTime() - Date.parse(s.pulledOn));
  if (env) {   // the same data under another synthetic client
    s.env = { ...env };
    for (const k of PART_KEYS) if (s.parts[k]) s.parts[k].environment = { ...env };
    s.stack.environment = { ...env };
  }
  return { name, ...s };
}

// The raw pull a run hands to snapshot.build() (part errors kept as { error }), and the snapshot itself (WP6 tests).
function rawOf(name, opts = {}) {
  const s = scenario(name, opts);
  const raw = { environment: s.env, ...s.parts, stack: s.stack, truncated: s.truncated };
  for (const [k, msg] of Object.entries(s.errors)) raw[k] = { error: msg };
  return { s, raw };
}
const SNAP_ID = '11111111-2222-4333-8444-555555555555';
function snapshotOf(name, { now, loaded, ...opts } = {}) {
  const SNAP = require('../../src/main/report/snapshot');   // lazy: synth-api.js loads this file in the app (LGCR_SYNTH)
  const { s, raw } = rawOf(name, { now, ...opts });
  const pulledOn = s.pulledOn;
  return SNAP.build(raw, { id: SNAP_ID, instance: 'synth', env: s.env, pulledOn, finishedOn: pulledOn, appVersion: 'test', loaded: loaded || null });
}

module.exports = { scenario, shiftDates, SCENARIOS: Object.keys(BUILDERS), PART_KEYS, BUILDERS, isoBefore, rawOf, snapshotOf, SNAP_ID };
