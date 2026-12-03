// Snapshot: one run's evidence for one client, frozen (WP4, spec D3/D4/D10 and "Architecture": snapshot.js).
//   pull(api, env, opts)   → { raw, stoppedByDeadline }   the Liongard pull, part by part, with progress
//   build(raw, opts)       → Snapshot (schema 1)          pure: scores the pull with the vendored engine
//   save / load / list     snapshots in the store at clients/<instance>/<envId>/snapshots/<id>.json
//   check(snapshot)        → string[]                     schema problems ([] when valid)
//
// A snapshot is written once and never edited. Report statuses come only from its `checks` (via report/rollup.js);
// MSP text lives elsewhere (GR-1). What the run couldn't read stays visible: a failed part is kept in `partErrors`
// and its checks are `unread` (No evidence, never a pass), and lists Liongard cut off are in `truncated`, so the
// Compliance basis can print both.
// Clock: nothing here reads the time. The run passes pulledOn/finishedOn in (AC-25).
const fs = require('node:fs');
const path = require('node:path');
const { AsyncLocalStorage } = require('node:async_hooks');
const EVIDENCE = require('../evidence');
const STACK = require('../engine/stack');
const { profileOf } = require('../engine/stack-catalog');
const INSPECTORS = require('../engine/panels/inspectors');
const VENDORED = require('../engine/VENDORED.json');
const RECENCY = require('./recency');
const ANNEX = require('./annex');   // evidence annex (3 Dec 2026): every item each check evaluated, kept with the pull

const SCHEMA = 1;
// Live fixes: the item IDs patched into the vendored engine ahead of the Ops Portal (engine/PATCHES.md), recorded with
// every snapshot so the engine that scored it is fully described.
const PATCHES = [...new Set(Object.values(VENDORED.files).flatMap(f => f.localPatches || []))].sort((a, b) => parseInt(a.slice(1), 10) - parseInt(b.slice(1), 10));

// The parts of a pull, in the order the progress list shows them. Keys are the vendored compliance part keys
// (engine/panels/compliance.js collect) plus the stack (every inspector's Liongard metrics).
const PARTS = [
  { key: 'cov', label: 'Devices and endpoint protection', collect: require('../engine/panels/coverage').collect },
  { key: 'id', label: 'Identities and MFA', collect: require('../engine/panels/identity').collect },
  { key: 'mail', label: 'Email domains', collect: require('../engine/panels/email').collect },
  { key: 'net', label: 'Network and firewalls', collect: require('../engine/panels/network').collect },
  { key: 'insp', label: 'Inspector status', collect: INSPECTORS.collect },
  // L16: licences reuse the devices and identities parts already in flight (`have`), instead of collecting them again
  // inside this part (the requests were shared, but the work and any per-item failures were counted twice), and skip the
  // per-system seat reads (`seats: false`): the snapshot keeps only checks, and the one check that reads this part
  // (training) uses the licence rules' people and KnowBe4 data, never seat counts.
  { key: 'lic', label: 'Licences', collect: (api, env, have) => require('../engine/panels/licences').collect(api, env, have) },
  { key: 'stack', label: 'Inspector metrics', collect: STACK.collectEnv },
];
const PART_KEYS = PARTS.map(p => p.key);

// Liongard endpoints in words, for "this key can't read X" (a 403 on one endpoint is a part error, not a bad key).
const ENDPOINTS = [
  [/^\/v1\/environments/, 'environments'],
  [/^\/v1\/launchpoints/, 'launchpoints'],
  [/^\/v1\/timeline/, 'inspection history'],
  [/^\/v2\/inventory\/device-profiles/, 'device inventory'],
  [/^\/v2\/inventory\/identities/, 'identity inventory'],
  [/^\/v2\/dataprints\/evaluate/, 'dataprints'],
  [/^\/v2\/metrics\/evaluate/, 'metric values'],
  [/^\/v2\/metrics/, 'the metric catalogue'],
  [/^\/v1\/tasks/, 'alerts'],
  [/^\/v1\/detections/, 'change detections'],
  [/^\/v1\/inspectors/, 'the inspector catalogue'],
];
function endpointOf(p) {
  const bare = String(p || '').split('?')[0];
  const hit = ENDPOINTS.find(([re]) => re.test(bare));
  return { path: bare, label: hit ? hit[1] : bare };
}

// The vendored client says "Liongard refused the API key (401|403)" for both. A 401 is the key itself: the whole run
// stops. A 403 on one endpoint means this key can't read that data: the parts that need it become part errors.
function explain(err, p, onRefused) {
  const m = /refused the API key \((\d{3})\)/.exec((err && err.message) || '');
  if (!m) return err;
  if (m[1] === '403') {
    const ep = endpointOf(p);
    const e = new Error(`This key can't read ${ep.label} (403 on ${ep.path}), so the checks that need it show No evidence.`);
    e.code = 'LG_FORBIDDEN';
    return e;
  }
  const e = new Error(`Liongard refused the API key (${m[1]}). Check the key, secret and instance, then run again.`);
  e.code = 'LG_AUTH';
  onRefused(e);
  return e;
}

// Wrap the client's req() (every LiongardApi call goes through it): refuse new requests after the deadline, and turn
// 401/403 into the messages above. The synthetic client has no req() and needs neither.
function instrument(api, { deadline, onRefused }) {
  if (typeof api.req !== 'function') return;
  const req = api.req;
  api.req = function instrumented(method, p, body) {
    if (deadline && deadline.aborted) return Promise.reject(deadline.reason);
    return req.call(this, method, p, body).catch(err => { throw explain(err, p, onRefused); });
  };
}

// L15: per-item reads, per part. The vendored collectors catch a failed per-item read (one device's dataprint, Duo, a
// firewall, a domain, a seat count, the device list inside identities) and carry on, so a pull thinned by 429s used to
// look complete. Each part runs inside its own async context (AsyncLocalStorage), and the client's evaluate() and
// inventory() are wrapped to count, per part, how many reads were made and how many failed, and why. Counts only.
const READS = { cov: 'device reads', id: 'identity reads', mail: 'domain reads', net: 'firewall reads', lic: 'licence reads', insp: 'inspector reads', stack: 'metric reads' };
const LISTS = { devices: 'the device list', identities: 'the identity list' };
const causeOf = e => {
  const m = String((e && e.message) || e || '');
  if (/\b429\b|Too Many|busy/i.test(m)) return 'busy';
  if ((e && e.code === 'LG_FORBIDDEN') || /\b403\b/.test(m)) return 'forbidden';
  if (/too long|timed? ?out/i.test(m)) return 'timeout';
  return 'other';
};
const CAUSE_TEXT = { busy: 'Liongard busy', forbidden: 'no permission', timeout: 'Liongard took too long', other: 'Liongard didn’t answer' };
function countReads(api, als) {
  const tally = Object.create(null);
  const of = part => tally[part] || (tally[part] = { reads: 0, failed: 0, causes: Object.create(null), lists: [] });
  const wrap = (name, onFail) => {
    const fn = api[name];
    if (typeof fn !== 'function') return;
    api[name] = function counted(...args) {
      const st = als.getStore();
      if (!st) return fn.apply(this, args);
      const t = of(st.part);
      if (name === 'evaluate') t.reads++;
      return Promise.resolve().then(() => fn.apply(this, args)).catch(err => { onFail(t, err, args); throw err; });
    };
  };
  wrap('evaluate', (t, err) => { t.failed++; const c = causeOf(err); t.causes[c] = (t.causes[c] || 0) + 1; });
  wrap('inventory', (t, err, args) => { t.lists.push({ what: LISTS[args[0]] || 'a list', cause: causeOf(err) }); });
  return tally;
}
// "3 of 40 device reads failed (Liongard busy)"; "the device list couldn’t be read (Liongard busy)".
function itemErrorsOf(tally, settled) {
  const out = {};
  for (const [part, t] of Object.entries(tally)) {
    if (settled[part] !== 'done' || (!t.failed && !t.lists.length)) continue;   // a part that failed is a part error already
    const why = causes => Object.entries(causes).sort((a, b) => b[1] - a[1]).map(([c]) => CAUSE_TEXT[c]).join(', ');
    const bits = [];
    if (t.failed) bits.push(`${t.failed} of ${t.reads} ${READS[part] || 'reads'} failed (${why(t.causes)})`);
    for (const l of t.lists) bits.push(`${l.what} couldn’t be read (${CAUSE_TEXT[l.cause]})`);
    out[part] = { reads: t.reads, failed: t.failed, busy: (t.causes.busy || 0) + t.lists.filter(l => l.cause === 'busy').length, lists: t.lists.length, text: bits.join('; ') };
  }
  return out;
}

const message = e => String((e && e.message) || e || 'Unknown error');
const onAbort = sig => new Promise(resolve => {
  if (!sig) return;
  if (sig.aborted) resolve(); else sig.addEventListener('abort', resolve, { once: true });
});

// pull(api, env, { signal, deadline, onPart, onPace, skip, clock }) → { raw, stoppedByDeadline: [partKey] }
//   signal   — cancel: rejects with signal.reason; nothing is returned (the run saves nothing).
//   deadline — the run deadline: parts not finished by then are kept as { error: deadline.reason.message } and the
//              pull returns what it has (a partial snapshot).
//   onPart   — progress: ({ part, label, state: 'start'|'done'|'error'|'skipped', error?, calls }) once per state per part.
//   onPace   — L16: ({ waitMs, calls }) when the client waits to stay under Liongard's rate limit (engine/api.js PACE).
//   skip     — L16: { partKey: reason } parts not collected because no chosen framework uses them (only 'lic' today).
//              A skipped part is kept as { error: reason, skipped: true }, so the engine treats its checks as unread
//              (No evidence, never a pass); build() lists it under `skipped`, not as a part error.
//   clock    — L16: () => milliseconds (a monotonic clock, injected: nothing in report/ reads the time). Without it the
//              diagnostics carry no timings.
// raw gains `itemErrors` (L15) and `diagnostics` (L16, counts only).
// A 401 rejects the whole pull (the key is wrong); a 403 or any other failure stays inside its part.
// A client that offers collectPart(part, env) (the synthetic one, test/helpers/synth-api.js) answers each part itself.
async function pull(api, env, { signal, deadline, onPart = () => {}, onPace = null, skip = {}, clock = null } = {}) {
  const refused = new AbortController();
  instrument(api, { deadline, onRefused: e => refused.abort(e) });
  const als = new AsyncLocalStorage();
  const tally = countReads(api, als);
  const stop = signal ? AbortSignal.any([signal, refused.signal]) : refused.signal;
  const late = onAbort(deadline);
  const stoppedByDeadline = [];
  const calls = () => (Number.isFinite(api.calls) ? api.calls : null);
  const tell = ev => { if (!stop.aborted) { try { onPart({ ...ev, calls: calls() }); } catch {} } };
  if (typeof onPace === 'function') api.onPace = info => { if (!stop.aborted) { try { onPace(info); } catch {} } };
  const t0 = clock ? clock() : null;
  const timing = {}, settled = {};

  const have = {};
  const track = p => {
    if (Object.hasOwn(skip, p.key)) {
      settled[p.key] = 'skipped';
      tell({ part: p.key, label: p.label, state: 'skipped' });
      return Promise.resolve({ error: String(skip[p.key]), skipped: true });
    }
    tell({ part: p.key, label: p.label, state: 'start' });
    const started = clock ? clock() : null;
    let isSettled = false;
    const finish = r => {
      if (isSettled) return r;
      isSettled = true;
      settled[p.key] = r && r.error ? 'error' : 'done';
      if (clock) timing[p.key] = Math.round(clock() - started);
      tell(r && r.error ? { part: p.key, label: p.label, state: 'error', error: r.error } : { part: p.key, label: p.label, state: 'done' });
      return r;
    };
    const run = typeof api.collectPart === 'function' ? () => api.collectPart(p.key, env)
      : () => als.run({ part: p.key }, () => p.collect(api, env, p.key === 'lic' ? { cov: have.cov, id: have.id, seats: false } : undefined));
    const work = Promise.resolve().then(run).catch(e => ({ error: message(e) })).then(finish);
    if (!deadline) return work;
    const cut = late.then(() => {
      if (isSettled) return null;
      stoppedByDeadline.push(p.key);
      return finish({ error: message(deadline.reason) });
    });
    return Promise.race([work, cut.then(r => r || work)]);
  };

  for (const p of PARTS) if (p.key !== 'stack') have[p.key] = track(p);
  const stack = track(PARTS.find(p => p.key === 'stack'));
  const raw = await EVIDENCE.collect(api, env, { signal: stop, have, stack });
  const itemErrors = itemErrorsOf(tally, settled);
  const st = api.stats || null;
  const secs = ms => (Number.isFinite(ms) ? Math.round(ms / 100) / 10 : null);
  const diagnostics = {
    totalMs: clock ? Math.round(clock() - t0) : null,
    calls: calls(),
    retries: st ? st.retries : null, busy: st ? st.busy : null, serverErrors: st ? st.serverErrors : null,
    retryWaitSec: st ? secs(st.retryWaitMs) : null,
    throttleWaits: st ? st.throttleWaits : null, throttleWaitSec: st ? secs(st.throttleWaitMs) : null,
    lastGoodRuns: st ? st.lastGoodRuns : null, lastGoodSkipped: st ? st.lastGoodSkipped : null,
    parts: Object.fromEntries(PARTS.map(p => [p.key, {
      state: settled[p.key] || 'error', ms: Number.isFinite(timing[p.key]) ? timing[p.key] : null,
      reads: tally[p.key] ? tally[p.key].reads : 0, failed: tally[p.key] ? tally[p.key].failed : 0,
    }])),
  };
  return { raw: { ...raw, calls: calls(), itemErrors, diagnostics }, stoppedByDeadline };
}

// Evidence sources: every launchpoint with its inspector, capabilities, health and age at pull time.
// ageDays is whole days before pulledOn (null = never produced data). report/recency.js turns it into a band (D4).
function sourcesOf(raw, pulledOn) {
  if (!raw.insp || raw.insp.error || !Array.isArray(raw.insp.rows)) return [];
  let rows;
  try { rows = INSPECTORS.compute({ ...raw.insp, pulledOn }).rows; } catch { return []; }
  const byLp = new Map(raw.insp.rows.map(r => [r.lpId, r]));
  return rows.map(r => {
    const src = byLp.get(r.lpId) || {};
    return {
      lpId: r.lpId, systemId: r.systemId || null, systemDetailId: r.systemDetailId || null, inspectorId: r.inspectorId || null,
      inspector: r.inspector || '', name: r.name || '', caps: profileOf(r.inspector, src.category).caps,
      health: r.health, why: r.why || '', lastGood: r.lastGood || null, ageDays: r.days, every: r.every, enabled: src.enabled !== false,
    };
  }).sort((a, b) => a.lpId - b.lpId);
}

// One check as the snapshot keeps it: status, population and items exactly as the vendored engine computed them.
// Live fixes (additive, see docs/build/contracts.md "Live fixes"): pop.noData (L5), reason (L6), noEvidence (L1/L2) and
// sources.lpIds / notUsed / basis (L1). `tools` is the full list; displays slice it.
const plainObj = o => (o && typeof o === 'object' && !Array.isArray(o) ? o : null);
function checkOf(c) {
  const reason = plainObj(c.reason), ne = plainObj(c.noEvidence);
  return {
    key: c.key, name: c.name, status: c.status, unread: !!c.unread,
    evidence: c.evidence || '', fix: c.fix || '', refs: c.refs || {},
    pop: c.pop ? { inScope: c.pop.inScope, evaluated: c.pop.evaluated, passing: c.pop.passing, unit: c.pop.unit, ...(Number.isFinite(c.pop.noData) && c.pop.noData > 0 ? { noData: c.pop.noData } : {}) } : null,
    items: (c.items || []).map(i => ({ kind: i.kind, t: i.t, d: i.d || '', ...(i.tool ? { tool: i.tool } : {}), ...(i.link ? { link: i.link } : {}) })),
    sources: c.sources ? { tools: [...(c.sources.tools || [])], days: c.sources.days, stale: c.sources.stale, of: c.sources.of,
      ...(Array.isArray(c.sources.lpIds) ? { lpIds: [...c.sources.lpIds], notUsed: [...(c.sources.notUsed || [])], basis: c.sources.basis || null } : {}) } : null,
    ...(reason ? { reason: { code: String(reason.code), n: Number.isFinite(reason.n) ? reason.n : null, text: String(reason.text || ''), fix: String(reason.fix || '') } } : {}),
    ...(ne ? { noEvidence: { cause: String(ne.cause), inspectors: Array.isArray(ne.inspectors) ? ne.inspectors.map(String) : [], since: ne.since || null, text: String(ne.text || ''), fix: String(ne.fix || '') } } : {}),
  };
}

// L1(h): the evidence period starts at the oldest source a check actually used (recency rule, default limits), not at
// the oldest inspector the client has. Falls back to the engine's `from`.
function scopeOf(model, checks, sources, pulledOn) {
  const sc = model.scope ? { ...model.scope } : null;
  if (!sc) return null;
  try {
    const d = RECENCY.usedDays(RECENCY.apply(checks, { pulledOn, sources, factGate: false }));
    if (d != null) sc.from = new Date(Date.parse(pulledOn) - d * RECENCY.DAY).toISOString();
  } catch { /* keep the engine's */ }
  return sc;
}

// build(raw, opts) → Snapshot. Pure: everything time-related comes in through opts.
//   opts: { id, instance, env: {ID, Name}, pulledOn, finishedOn (ISO), appVersion, loaded (report/loader output),
//           packIds (null = every ready pack), deadlineMs, stoppedByDeadline, thresholds, scrub (text → text) }
function build(raw, { id, instance, env, pulledOn, finishedOn, appVersion = '', loaded = null, packIds = null,
  deadlineMs = null, stoppedByDeadline = [], thresholds = { device: 45, account: 90 }, scrub = s => s } = {}) {
  if (!pulledOn) throw new Error('build() needs pulledOn.');
  const model = EVIDENCE.score({ ...raw, pulledOn }, { thresholds });
  const partErrors = {}, skipped = {};
  for (const k of PART_KEYS) {
    if (!raw[k] || !raw[k].error) continue;
    if (raw[k].skipped) skipped[k] = scrub(String(raw[k].error));   // L16: not collected on purpose; its checks stay unread
    else partErrors[k] = scrub(String(raw[k].error));
  }
  // L15: per-item read failures in parts that otherwise finished. Listed with the lists Liongard cut short, so the
  // Compliance basis prints them, and the snapshot is partial.
  const itemErrors = Object.fromEntries(Object.entries(plainObj(raw.itemErrors) || {}).filter(([k, v]) => PART_KEYS.includes(k) && !partErrors[k] && !skipped[k] && plainObj(v) && v.text)
    .map(([k, v]) => [k, { reads: +v.reads || 0, failed: +v.failed || 0, busy: +v.busy || 0, lists: +v.lists || 0, text: scrub(String(v.text)) }]));
  const truncated = [...new Set([...(raw.truncated || []).map(String), ...Object.values(itemErrors).map(v => v.text)])];
  const ready = loaded ? loaded.packs : Object.create(null);   // FIX-A A2: no inherited keys
  const ids = (packIds || Object.keys(ready)).filter(p => ready[p]).sort();
  const packs = Object.fromEntries(ids.map(p => {
    const k = ready[p];
    return [p, { key: k.key, version: k.version, edition: k.edition, effective: k.effective, reviewBy: k.reviewBy }];
  }));
  const stopped = [...stoppedByDeadline];
  const sources = sourcesOf(raw, pulledOn);
  const checks = (model.checks || []).map(checkOf);
  // L16: a check whose only part was skipped says so, instead of "Couldn’t read licence data from Liongard".
  for (const c of checks) {
    const part = CHECK_PART[c.key];
    if (part && skipped[part] && c.status === 'none') { c.evidence = skipped[part]; c.unread = true; if (c.noEvidence) c.noEvidence = { ...c.noEvidence, cause: 'unread', text: skipped[part] }; }
  }
  return {
    schema: SCHEMA,
    id, instance, env: { ID: env.ID, Name: env.Name },
    pulledOn, finishedOn: finishedOn || pulledOn, appVersion,
    state: Object.keys(partErrors).length || truncated.length || stopped.length || Object.keys(itemErrors).length ? 'partial' : 'complete',
    deadline: { ms: deadlineMs, hit: stopped.length > 0, parts: stopped },
    engine: { source: 'MSP_Ops_Portal_App', version: VENDORED.opsPortalVersion, commit: VENDORED.commit, patches: PATCHES },
    catalogues: { commonControls: loaded && loaded.common ? loaded.common.version : null, packs },
    thresholds: { ...thresholds },
    calls: Number.isFinite(raw.calls) ? raw.calls : null,
    scope: scopeOf(model, checks, sources, pulledOn),
    sources,
    truncated,
    partErrors,
    ...(Object.keys(itemErrors).length ? { itemErrors } : {}),
    ...(Object.keys(skipped).length ? { skipped } : {}),
    ...(plainObj(raw.diagnostics) ? { diagnostics: diagnosticsOf(raw.diagnostics) } : {}),
    checks,
    // Evidence annex: each scored check's whole population (pass and fail) with the values read. Additive and optional:
    // pulls made before it have none, and the annex export says so. A failure here never stops the pull.
    ...annexOf(raw, { pulledOn, thresholds, checks, sources, scrub }),
  };
}

function annexOf(raw, { pulledOn, thresholds, checks, sources, scrub }) {
  try {
    const a = ANNEX.capture(raw, { pulledOn, thresholds, checks, sources });
    for (const c of Object.values(a.checks)) for (const r of c.rows) r.val = r.val.map(([f, v]) => [f, scrub(String(v))]);
    return { annex: a };
  } catch { return {}; }
}

// L16: the checks that read only one part (engine/panels/compliance.js PAGE: training reads the licences part).
const CHECK_PART = Object.freeze({ training: 'lic' });
// L16: the diagnostics kept with the snapshot: numbers and part states only, nothing from Liongard.
function diagnosticsOf(d) {
  const n = v => (Number.isFinite(v) ? v : null);
  return {
    totalMs: n(d.totalMs), calls: n(d.calls), retries: n(d.retries), busy: n(d.busy), serverErrors: n(d.serverErrors),
    retryWaitSec: n(d.retryWaitSec), throttleWaits: n(d.throttleWaits), throttleWaitSec: n(d.throttleWaitSec),
    lastGoodRuns: n(d.lastGoodRuns), lastGoodSkipped: n(d.lastGoodSkipped),
    parts: Object.fromEntries(PART_KEYS.map(k => {
      const p = plainObj(d.parts && d.parts[k]) || {};
      return [k, { state: ['done', 'error', 'skipped'].includes(p.state) ? p.state : 'error', ms: n(p.ms), reads: n(p.reads) || 0, failed: n(p.failed) || 0 }];
    })),
  };
}

// ---------- Schema check ----------
const ISO = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(s) && !Number.isNaN(Date.parse(s));
const STATUS = new Set(['pass', 'partial', 'fail', 'none']);
const isObj = v => v != null && typeof v === 'object' && !Array.isArray(v);
function check(s) {
  const e = [];
  if (!isObj(s)) return ['not an object'];
  if (s.schema !== SCHEMA) e.push(`schema is ${s.schema}, expected ${SCHEMA}`);
  if (typeof s.id !== 'string' || !ID_RE.test(s.id)) e.push('id');
  if (typeof s.instance !== 'string' || !s.instance) e.push('instance');
  if (!isObj(s.env) || !Number.isInteger(s.env.ID) || typeof s.env.Name !== 'string') e.push('env');
  if (!ISO(s.pulledOn)) e.push('pulledOn');
  if (!ISO(s.finishedOn)) e.push('finishedOn');
  if (!['complete', 'partial'].includes(s.state)) e.push('state');
  if (!isObj(s.deadline) || typeof s.deadline.hit !== 'boolean' || !Array.isArray(s.deadline.parts)) e.push('deadline');
  if (!isObj(s.engine) || typeof s.engine.commit !== 'string') e.push('engine');
  if (!isObj(s.catalogues) || !isObj(s.catalogues.packs)) e.push('catalogues');
  else for (const [k, p] of Object.entries(s.catalogues.packs)) if (!isObj(p) || typeof p.version !== 'string') e.push(`catalogues.packs.${k}`);
  if (!Array.isArray(s.truncated) || s.truncated.some(t => typeof t !== 'string')) e.push('truncated');
  if (!isObj(s.partErrors) || Object.entries(s.partErrors).some(([k, v]) => !PART_KEYS.includes(k) || typeof v !== 'string')) e.push('partErrors');
  if (s.itemErrors !== undefined && (!isObj(s.itemErrors) || Object.entries(s.itemErrors).some(([k, v]) => !PART_KEYS.includes(k) || !isObj(v) || typeof v.text !== 'string' || !Number.isFinite(v.failed)))) e.push('itemErrors');
  if (s.skipped !== undefined && (!isObj(s.skipped) || Object.entries(s.skipped).some(([k, v]) => !PART_KEYS.includes(k) || typeof v !== 'string'))) e.push('skipped');
  if (s.diagnostics !== undefined && !isObj(s.diagnostics)) e.push('diagnostics');
  if (!Array.isArray(s.sources)) e.push('sources');
  else s.sources.forEach((x, i) => {
    if (!isObj(x) || typeof x.inspector !== 'string' || !(x.ageDays === null || Number.isFinite(x.ageDays)) || !Array.isArray(x.caps)) e.push(`sources[${i}]`);
  });
  if (!Array.isArray(s.checks)) e.push('checks');
  else s.checks.forEach((c, i) => {
    const at = `checks[${i}]`;
    if (!isObj(c) || typeof c.key !== 'string' || typeof c.name !== 'string') { e.push(at); return; }
    if (!STATUS.has(c.status)) e.push(`${at}.status`);
    if (typeof c.unread !== 'boolean') e.push(`${at}.unread`);
    if (c.unread && c.status !== 'none') e.push(`${at}: unread but status ${c.status}`);
    if (!Array.isArray(c.items)) e.push(`${at}.items`);
    if (!isObj(c.refs)) e.push(`${at}.refs`);
    if (c.pop !== null && !(isObj(c.pop) && ['inScope', 'evaluated', 'passing'].every(k => Number.isFinite(c.pop[k])))) e.push(`${at}.pop`);
  });
  e.push(...ANNEX.check(s.annex));
  if (s.state === 'complete' && (Object.keys(s.partErrors || {}).length || (s.truncated || []).length || Object.keys(s.itemErrors || {}).length)) e.push('state is complete but something was not read');
  return e;
}

// ---------- Store ----------
// The store (src/main/store.js) is atomic and owner-only; WP3 adds encryption under the same read/write API.
const ID_RE = /^[A-Za-z0-9-]{8,64}$/;
const INSTANCE_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
function dirOf({ instance, envId }) {
  if (!INSTANCE_RE.test(String(instance || ''))) throw new Error('Connect to Liongard first.');
  if (!Number.isInteger(envId) || envId <= 0) throw new Error('Choose a client first.');
  return path.posix.join('clients', instance, String(envId), 'snapshots');
}
function fileOf(pin, id) {
  if (typeof id !== 'string' || !ID_RE.test(id)) throw new Error('Bad snapshot id.');
  return path.posix.join(dirOf(pin), `${id}.json`);
}

function save(store, snap) {
  const problems = check(snap);
  if (problems.length) throw new Error(`The snapshot is incomplete (${problems.slice(0, 3).join('; ')}), so it was not saved.`);
  const rel = fileOf({ instance: snap.instance, envId: snap.env.ID }, snap.id);
  store.write(rel, snap);   // the store seals it (WP3) and creates the client folders owner-only (0700)
  return { id: snap.id, file: rel };
}

// The snapshot `id` of the pinned client. A file whose own instance/env doesn't match its folder is refused.
function load(store, pin, id) {
  const s = store.read(fileOf(pin, id), null);
  if (!s) throw new Error('That evidence snapshot is no longer on this computer.');
  if (s.instance !== pin.instance || !s.env || s.env.ID !== pin.envId || s.id !== id) throw new Error('That evidence snapshot belongs to a different client.');
  const problems = check(s);
  if (problems.length) throw new Error(`That evidence snapshot is damaged (${problems.slice(0, 3).join('; ')}).`);
  return s;
}

// Summaries of the pinned client's snapshots, newest first (damaged ones are skipped).
function list(store, pin) {
  let names = [];
  try { names = fs.readdirSync(store.file(dirOf(pin))).filter(f => /^[A-Za-z0-9-]{8,64}\.json$/.test(f)); } catch { return []; }
  const out = [];
  for (const f of names) {
    try {
      const s = load(store, pin, f.slice(0, -5));
      out.push({ id: s.id, pulledOn: s.pulledOn, finishedOn: s.finishedOn, state: s.state, partErrors: Object.keys(s.partErrors), truncated: s.truncated.length, checks: s.checks.length });
    } catch {}
  }
  return out.sort((a, b) => b.pulledOn.localeCompare(a.pulledOn));
}

module.exports = { SCHEMA, PARTS, PART_KEYS, ENDPOINTS, endpointOf, explain, instrument, countReads, itemErrorsOf, READS, CHECK_PART, pull, build, check, save, load, list, dirOf, fileOf, sourcesOf };
