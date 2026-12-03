// run group (WP4): one evidence pull at a time for the pinned client, saved as a snapshot (screen S5).
//   run:start   { packs?: [packId] } → RunView. Starts the pull and returns at once; progress arrives on run:progress.
//               Refused while another run is in flight, while data is being cleared, with no key or no client.
//   run:cancel  { runId } → { ok, reason? }. Aborts the pull; nothing is saved.
//   run:status  → { running: RunView | null, last: Outcome | null }
// Event run:progress (main → renderer), one of:
//   { runId, envId, state: 'running', part, label, partState: 'start'|'done'|'error'|'skipped', error?, done, of, calls }
//   { runId, envId, state: 'running', pacing: { waitSec, calls }, message }   L16: the app is pacing its own requests
//                                                  to stay under Liongard's rate limit (engine/api.js PACE, 80 a minute)
//   { runId, envId, state: 'paused', resumeInSec, message }      Liongard answered 429: the client waits and retries
//   { runId, envId, state: 'running', resumed: true }            the first good answer after a pause
//   { runId, envId, state: 'done'|'partial'|'cancelled'|'failed', snapshotId?, partErrors?, truncated?, error?, finishedOn }
// The run is pinned at start to { runId, instance, envId }: choosing another client mid-run doesn't move it.
// Deadline: 15 minutes. Parts not finished by then are kept as part errors and the snapshot is saved as partial.
// A part that fails stays { error } in the snapshot, so its checks are unread (No evidence), never a pass.
const crypto = require('node:crypto');
const SNAP = require('../report/snapshot');
const loader = require('../report/loader');
const RECENCY = require('../report/recency');
const { effectiveChecks, checksOfRow, GATES, rollup } = require('../report/rollup');
const { CAPABILITIES } = require('../engine/stack-catalog');

const DEADLINE_MS = 15 * 60 * 1000;
const bad = (msg = 'Bad request.') => { throw new Error(msg); };
const INSTANCE_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const minutes = ms => (ms >= 60000 ? `${Math.round(ms / 60000)}-minute` : `${Math.max(1, Math.round(ms / 1000))}-second`);

// { packs?: [packId] } → packIds | null
function startInput(p) {
  if (p == null) return null;
  if (typeof p !== 'object' || Array.isArray(p)) bad();
  if (p.packs == null) return null;
  if (!Array.isArray(p.packs) || p.packs.length > 20 || p.packs.some(x => typeof x !== 'string' || !/^[a-z0-9-]{1,40}$/.test(x))) bad('Bad framework list.');
  return [...new Set(p.packs)];
}

// While a run is in flight, watch Liongard's answers for 429 so the screen can say "Paused, resuming in 40 s".
// The vendored client (engine/api.js, frozen) already waits and retries, honouring Retry-After (capped at 30 s);
// it calls the global fetch, so this observes that call and changes nothing about it. Only answers from this run's
// instance are reported. Returns a function that puts the original fetch back.
function watchBusy(base, { onPause, onResume }) {
  const orig = globalThis.fetch;
  if (typeof orig !== 'function' || !base) return () => {};
  let paused = false;
  const watched = async function fetchWatched(url, init) {
    const res = await orig(url, init);
    if (String(url).startsWith(base)) {
      if (res && res.status === 429) {
        const ra = Number(res.headers && res.headers.get && res.headers.get('retry-after'));
        paused = true;
        onPause(Math.min(30, Math.max(1, Number.isFinite(ra) ? Math.ceil(ra) : 1)));
      } else if (paused) { paused = false; onResume(); }
    }
    return res;
  };
  globalThis.fetch = watched;
  return () => { if (globalThis.fetch === watched) globalThis.fetch = orig; };
}

// WP11 (additive): the per-capability coverage summary that screen S5 shows after a pull. Pure, from the snapshot only.
// coverageOf(snapshot, limits?, { loaded?, packIds? }) → {
//   capabilities: [{ id, label, state: 'current'|'aging'|'stale'|'unread'|'not-covered'|'error', inspectors: n,
//                    newestDays: int|null, error?: text }],
//   checks: { total, read, unread, scope: 'frameworks'|'all' },
//   partErrors: [{ part, label, text }], truncated, anyCurrent, allNotCovered,
//   upkeep: { of, onSchedule, overdue, failing, notScheduled } }
// A capability's state follows the report's rule (live fix L1(f), below); 'unread' = inspectors exist but none has ever
// produced data. No inspector names or client data leave main: only Liongard's capability labels and counts.
//
// FIX-A A7 (the S5 screen said "14 of 14 checks have evidence" for a client with no inspectors, and "Current" for a part
// Liongard refused):
//   - checks are counted AFTER the roll-up's gates (recency, 0 of 0: rollup.effectiveChecks), so a stale or empty
//     check is not "evidence", and only the checks the chosen frameworks cite are counted (`scope: 'frameworks'`; the
//     packs chosen at run start, from the snapshot, else every ready pack). The report counts the same way.
//   - a part that failed marks the capabilities it reads as state 'error', with the reason.
//   - anyCurrent: at least one capability is current. allNotCovered: no capability has an evidence inspector at all.
// FIX-A A6: a context-only inspector (Dark Web Monitoring under identity) doesn't band a capability it only gives
// context to (report/recency.js evidenceFor), so S5 and the report agree on what is current.
// FIX-A A11: `upkeep` is the MSP's own inspector housekeeping (counts only), shown on Collect, never as a client finding.
// Each launchpoint once, in the Appendix A "Schedule" words (report/render-html.js scheduleWord): failing first, then
// not scheduled (switched off or no schedule), then overdue, else on schedule.
function upkeepOf(sources) {
  const out = { of: sources.length, onSchedule: 0, overdue: 0, failing: 0, notScheduled: 0 };
  for (const s of sources) {
    if (s.health === 'Failing') out.failing++;
    else if (s.health === 'Inactive' || s.every === 'Not scheduled') out.notScheduled++;
    else if (s.health === 'Due' || s.health === 'Stale') out.overdue++;
    else out.onSchedule++;
  }
  return out;
}
const PART_CAPS = Object.freeze({ cov: ['security', 'management'], id: ['identity'], mail: ['email'], net: ['network'], stack: ['backup'] });
// Live fix L1(f): an area's freshness follows the report's rule. It is the worst band of the checks (the ones the chosen
// frameworks use) whose evidence came from this area's inspectors, after the report's gates; an area no such check
// draws on is banded by report/recency.js bandOfSources() over its inspectors (stale ones set aside while any is not
// stale). It used to be the area's NEWEST inspector, so Collect said "Current" over checks the report printed as
// NO EVIDENCE · STALE.
// The check keys the chosen frameworks cite (full and partial rows), never the freshness check. Empty without packs.
function citedChecks(L, ids) {
  const cited = new Set();
  for (const id of ids || []) if (L && L.packs && Object.hasOwn(L.packs, id)) for (const row of L.packs[id].controls) if (['full', 'partial'].includes(row.rating)) for (const k of checksOfRow(row, L.commonIndex)) cited.add(k);
  cited.delete('evidence');
  return cited;
}
// L16: the parts a pull can leave out because no chosen framework reads them. Licences feed one check (training);
// without chosen frameworks (packIds null) everything is collected.
function skipFor(L, packIds) {
  if (!Array.isArray(packIds) || !packIds.length || !L || !L.packs) return {};
  const known = packIds.filter(id => Object.hasOwn(L.packs, id));
  if (known.length !== packIds.length) return {};   // an unknown pack: collect everything rather than guess
  return citedChecks(L, known).has('training') ? {} : { lic: 'Not collected: no framework chosen for this report uses licence or training data.' };
}
const WORST = ['stale', 'aging', 'current'];
const worstOf = bands => WORST.find(b => bands.includes(b)) || null;
function coverageOf(snap, limits = RECENCY.LIMITS, { loaded = null, packIds = null } = {}) {
  const sources = Array.isArray(snap && snap.sources) ? snap.sources.filter(s => s.enabled !== false) : [];
  const partErrors = Object.entries((snap && snap.partErrors) || {});
  const capErr = new Map();
  for (const [part, text] of partErrors) for (const cap of (Object.hasOwn(PART_CAPS, part) ? PART_CAPS[part] : [])) if (!capErr.has(cap)) capErr.set(cap, String(text));
  // The checks the report would count: the chosen frameworks' full and partial rows (never the freshness check).
  let L = loaded;
  if (!L) { try { L = loader.loadDefault(); } catch { L = null; } }
  const ids = (packIds || Object.keys((snap && snap.catalogues && snap.catalogues.packs) || {})).filter(id => L && L.packs && Object.hasOwn(L.packs, id));
  const cited = citedChecks(L, ids);
  let effective = [];
  try { effective = Array.isArray(snap && snap.checks) ? effectiveChecks(snap, { gates: GATES, limits: RECENCY.limitsOf(limits) }) : []; } catch { effective = []; }
  const counted = effective.filter(c => c.key !== 'evidence' && (!ids.length || cited.has(c.key)));
  const read = counted.filter(c => !c.unread && c.status !== 'none').length;
  const byLp = new Map(sources.map(s => [s.lpId, s]));
  const capabilities = CAPABILITIES.filter(c => c.id !== 'other').map(c => {
    const mine = sources.filter(s => RECENCY.evidenceFor(s, c.id));
    const ages = mine.map(s => s.ageDays).filter(d => Number.isFinite(d));
    const newestDays = ages.length ? Math.min(...ages) : null;
    if (capErr.has(c.id)) return { id: c.id, label: c.label, state: 'error', inspectors: mine.length, newestDays, error: capErr.get(c.id) };
    if (!mine.length) return { id: c.id, label: c.label, state: 'not-covered', inspectors: 0, newestDays };
    if (newestDays == null) return { id: c.id, label: c.label, state: 'unread', inspectors: mine.length, newestDays };
    const drawn = counted.filter(k => k.sources && Array.isArray(k.sources.lpIds) && k.sources.lpIds.some(id => byLp.has(id) && RECENCY.evidenceFor(byLp.get(id), c.id)));
    const fromChecks = worstOf(drawn.map(k => (k.staleSource ? 'stale' : k.band)));
    const state = fromChecks || RECENCY.bandOfSources(mine, limits).band;
    return { id: c.id, label: c.label, state, inspectors: mine.length, newestDays, basis: fromChecks ? 'checks' : 'sources' };
  });
  const labels = Object.fromEntries(SNAP.PARTS.map(p => [p.key, p.label]));
  const all = (snap && Array.isArray(snap.sources) ? snap.sources : []);
  // L15: per-item read failures, per part ("3 of 40 device reads failed (Liongard busy)"). They are also in
  // snap.truncated (so the report prints them); `truncated` here counts only the lists Liongard cut short.
  const itemErrors = Object.entries((snap && snap.itemErrors) || {}).map(([part, v]) => ({ part, label: labels[part] || part, text: String(v.text), failed: v.failed, reads: v.reads }));
  const itemTexts = new Set(itemErrors.map(x => x.text));
  // L14: inspectors the table counts (evidence for a listed area) that have never produced data, each launchpoint once.
  const never = new Set();
  for (const c of CAPABILITIES) if (c.id !== 'other') for (const s of sources) if (s.ageDays == null && RECENCY.evidenceFor(s, c.id)) never.add(s.lpId);
  // L14: per chosen framework, "Liongard evidences N of M" from this pull, by the report's own roll-up (no MSP marks:
  // an attestation is never evidence). The same number the report prints.
  let frameworks = [];
  if (L && ids.length && snap && Array.isArray(snap.checks)) {
    try {
      frameworks = rollup(snap, L, { packIds: ids, limits }).frameworks.map(f => ({ id: f.id, name: f.name, unit: f.unit, evidenced: f.evidenced, total: f.total, low: f.total > 0 && f.evidenced / f.total < LOW_SHARE }));
    } catch { frameworks = []; }
  }
  return {
    capabilities,
    checks: { total: counted.length, read, unread: counted.length - read, scope: ids.length ? 'frameworks' : 'all' },
    partErrors: partErrors.map(([part, text]) => ({ part, label: labels[part] || part, text: String(text) })),
    itemErrors,
    skipped: Object.entries((snap && snap.skipped) || {}).map(([part, text]) => ({ part, label: labels[part] || part, text: String(text) })),
    truncated: Array.isArray(snap && snap.truncated) ? snap.truncated.filter(t => !itemTexts.has(String(t))).length : 0,
    neverRead: never.size,
    frameworks,
    anyCurrent: capabilities.some(c => c.state === 'current'),
    allNotCovered: capabilities.every(c => c.state === 'not-covered'),
    upkeep: upkeepOf(all),
  };
}
// The share under which a framework is "mostly an attestation workbook" (recommend.js lowShare default, 15%).
const LOW_SHARE = 0.15;

// createRunner(ctx, { deadlineMs, newId }) → { start, cancel, status, wait }
function createRunner(ctx, { deadlineMs = DEADLINE_MS, newId = () => crypto.randomUUID() } = {}) {
  let current = null, last = null;
  const scrub = s => (ctx.creds && typeof ctx.creds.redact === 'function' ? ctx.creds.redact(String(s)) : String(s));
  const send = p => { try { ctx.send('run:progress', p); } catch {} };
  const packsLoaded = () => { try { return ctx.packs ? ctx.packs() : loader.loadDefault(); } catch { return null; } };

  // What the renderer may see of a run: no key, no raw data, no file paths.
  const view = r => ({
    runId: r.runId, instance: r.instance, envId: r.env.ID, envName: r.env.Name, startedOn: r.startedOn, deadlineAt: r.deadlineAt,
    parts: SNAP.PARTS.map(p => ({ part: p.key, label: p.label, ...(r.parts[p.key] || { state: 'waiting' }) })),
    done: Object.values(r.parts).filter(x => ['done', 'error', 'skipped'].includes(x.state)).length, of: SNAP.PARTS.length,
    paused: r.paused || null, calls: r.calls || 0, pacing: r.pacing || null,
  });

  function start(payload) {
    const packIds = startInput(payload);
    if (current) bad(`A pull for ${current.env.Name} is already running. Wait for it to finish, or cancel it, before starting another.`);
    const s = ctx.settings();
    const env = s.env;
    if (!env || !Number.isInteger(env.ID) || env.ID <= 0 || typeof env.Name !== 'string') bad('Choose a client first.');
    const synth = !!(ctx.api && ctx.api.synth && ctx.api.synth());
    const instance = String(s.instance || (synth ? 'synth' : ''));
    if (!INSTANCE_RE.test(instance)) bad('Connect to Liongard first.');
    const api = ctx.api();                                   // throws "No API key saved yet…"
    const cancel = new AbortController(), deadline = new AbortController();
    const done = ctx.jobs.start('run', { stop: () => cancel.abort(new Error('Stopped: data on this computer is being cleared.')) });
    const startedAt = ctx.now();
    const r = current = {
      runId: newId(), instance, env: { ID: env.ID, Name: env.Name }, packIds, cancel, parts: {}, paused: null,
      startedOn: startedAt.toISOString(), deadlineAt: new Date(startedAt.getTime() + deadlineMs).toISOString(),
    };
    const base = { runId: r.runId, envId: r.env.ID };
    const timer = setTimeout(() => deadline.abort(new Error(`Not read: the run reached its ${minutes(deadlineMs)} limit before this finished.`)), deadlineMs);
    const unwatch = watchBusy(api.base, {
      onPause: sec => { r.paused = { resumeInSec: sec }; send({ ...base, state: 'paused', resumeInSec: sec, message: `Liongard is busy. Paused, resuming in ${sec} s.` }); },
      onResume: () => { r.paused = null; send({ ...base, state: 'running', resumed: true }); },
    });
    const onPart = ({ part, label, state, error, calls }) => {
      if (Number.isFinite(calls)) r.calls = calls;
      r.parts[part] = { state, ...(error ? { error: scrub(error) } : {}) };
      const v = view(r);
      send({ ...base, state: 'running', part, label, partState: state, ...(error ? { error: scrub(error) } : {}), done: v.done, of: v.of, calls: r.calls || 0 });
    };
    // L16: the app's own pacing (80 requests a minute). Many requests wait at once; tell the screen once per wait.
    let paceUntil = 0;
    const onPace = ({ waitMs, calls }) => {
      const until = ctx.now().getTime() + waitMs;
      if (Math.abs(until - paceUntil) < 1500) return;
      paceUntil = until;
      if (Number.isFinite(calls)) r.calls = calls;
      const waitSec = Math.max(1, Math.ceil(waitMs / 1000));
      r.pacing = { waitSec, calls: r.calls || 0 };
      send({ ...base, state: 'running', pacing: { ...r.pacing }, message: `Pacing requests to stay under Liongard’s rate limit: continuing in ${waitSec} s (${r.calls || 0} calls so far).` });
    };
    const loadedNow = packsLoaded();
    const skip = skipFor(loadedNow, packIds);
    const clock = () => performance.now();

    r.promise = (async () => {
      let outcome;
      try {
        const { raw, stoppedByDeadline } = await SNAP.pull(api, r.env, { signal: cancel.signal, deadline: deadline.signal, onPart, onPace, skip, clock });
        if (cancel.signal.aborted) throw cancel.signal.reason;
        const snap = SNAP.build(raw, {
          id: r.runId, instance, env: r.env, pulledOn: r.startedOn, finishedOn: ctx.now().toISOString(),
          appVersion: ctx.app && ctx.app.getVersion ? ctx.app.getVersion() : '', loaded: loadedNow, packIds,
          deadlineMs, stoppedByDeadline, scrub,
        });
        SNAP.save(ctx.store, snap);
        outcome = { state: snap.state === 'complete' ? 'done' : 'partial', snapshotId: snap.id, partErrors: snap.partErrors, truncated: snap.truncated,
          coverage: coverageOf(snap, RECENCY.LIMITS, { loaded: loadedNow, packIds: snap.catalogues && Object.keys(snap.catalogues.packs || {}) }),
          // L16: counts only (calls, retries, waits, per-part timings), for the screen and the QA harness's result.json.
          calls: snap.calls, ...(snap.diagnostics ? { diagnostics: snap.diagnostics } : {}) };   // WP11 + FIX-A A7: the S5 coverage summary (counts and capability labels only)
      } catch (err) {
        outcome = cancel.signal.aborted ? { state: 'cancelled' } : { state: 'failed', error: scrub((err && err.message) || err) };
      } finally {
        clearTimeout(timer);
        unwatch();
        done();
        current = null;
      }
      last = { ...base, envName: r.env.Name, instance, startedOn: r.startedOn, ...outcome, finishedOn: ctx.now().toISOString() };
      send({ ...last });
      return last;
    })();
    return view(r);
  }

  function cancel(payload) {
    const p = payload == null ? {} : payload;
    if (typeof p !== 'object' || Array.isArray(p)) bad();
    if (!current) return { ok: false, reason: 'No pull is running.' };
    if (p.runId != null && p.runId !== current.runId) return { ok: false, reason: 'That pull has already finished.' };
    current.cancel.abort();
    return { ok: true };
  }

  // L14: `names` (pack id → framework name) so Collect names the chosen frameworks before a pull, not by pack id.
  const names = () => {
    const L = packsLoaded();
    return L && L.packs ? Object.fromEntries(Object.entries(L.packs).map(([id, p]) => [id, String(p.name || id)])) : {};
  };
  const status = () => ({ running: current ? view(current) : null, last, names: names() });
  // For tests and later WPs: the promise of the run in flight (resolves to its outcome), or null.
  const wait = () => (current ? current.promise : Promise.resolve(last));
  return { start, cancel, status, wait };
}

function register(handle, ctx) {
  const runner = createRunner(ctx);
  ctx.run = runner;
  handle('run:start', p => runner.start(p));
  handle('run:cancel', p => runner.cancel(p));
  handle('run:status', () => runner.status());
}

module.exports = { register, createRunner, watchBusy, startInput, coverageOf, upkeepOf, citedChecks, skipFor, PART_CAPS, DEADLINE_MS, LOW_SHARE };
