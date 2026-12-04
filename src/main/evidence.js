// Evidence: pull one client's technical-control evidence from Liongard and score it against every framework.
// The engine in ./engine is the Ops Portal's compliance engine (vendored from MSP_Ops_Portal_App; version and commit in engine/VENDORED.json),
// so the two apps give the same answer for the same data. Edit the framework catalogues in engine/frameworks, not MAP.
// Live fixes (1 Dec 2026): four engine files carry local patches ahead of the Ops Portal (L1, L2, L5, L6, L7), each
// recorded in engine/PATCHES.md and VENDORED.json ("localPatches") until the Ops Portal takes them. The should-fix round
// added L16 (engine/api.js pacing hook and counters, never-read launchpoints not looked up; panels/licences.js parallel
// reads and `seats: false`), under "Added after the first Ops Portal port" in PATCHES.md.
// A part in `have` may resolve to { error, skipped: true } (L16: not collected because no chosen framework uses it);
// the engine treats it like any failed part (its checks are unread), and report/snapshot.js build() lists it as skipped.
const STACK = require('./engine/stack');
const COMPLIANCE = require('./engine/panels/compliance');

// Raw pull: the compliance parts (devices, identities, email, network, inspectors, licences) plus every inspector's
// Liongard metrics (the stack). A part that fails is kept as { error } so its checks show "No evidence", never a pass.
// Options (WP4, all optional; without them this is the vendored behaviour):
//   signal — an AbortSignal. Once it fires, every new Liongard request on this client is refused and collect() rejects
//            with signal.reason straight away (requests already in flight land later and are ignored). The client
//            object stays guarded for the rest of its life, which is one job (ctx.api() hands out a fresh one per job).
//   have   — parts already pulled, or promises of them, keyed cov/id/mail/net/insp/lic (the vendored `have`): the run
//            starts each part itself so it can report progress per part (report/snapshot.js pull()).
//   stack  — the stack, or a promise of it, likewise.
async function collect(api, env, { signal, have = {}, stack } = {}) {
  if (signal) { signal.throwIfAborted(); passSignal(api, signal); }
  const work = Promise.all([
    COMPLIANCE.collect(api, env, have),
    Promise.resolve(stack || STACK.collectEnv(api, env)).catch(e => ({ error: e.message })),
  ]);
  const [raw, st] = signal ? await untilAborted(work, signal) : await work;
  return { ...raw, stack: st, truncated: api.truncated || [] };
}

// Refuse every new request once `signal` fires. Wraps the client's own req() (every LiongardApi method goes through it).
function passSignal(api, signal) {
  if (typeof api.req !== 'function') return;   // the synthetic client has no HTTP layer
  const req = api.req;
  api.req = function guarded(...args) {
    if (signal.aborted) return Promise.reject(signal.reason);
    return req.apply(this, args);
  };
}

// The promise's result, or a rejection with signal.reason as soon as the signal fires.
function untilAborted(promise, signal) {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason);
    signal.addEventListener('abort', stop, { once: true });
    promise.then(v => { signal.removeEventListener('abort', stop); resolve(v); },
      e => { signal.removeEventListener('abort', stop); reject(e); });
  });
}

// Score a raw pull. `profile` picks frameworks in scope; `marks` are the MSP's attestations, exceptions and answers.
// Attestations never count as a technical pass: the engine keeps them apart (attested/recorded) from pass/part/fail.
function score(raw, { profile = null, marks = {}, history = [], thresholds, msp, coveragePolicy } = {}) {
  let stackEnv = null;
  if (raw.stack && !raw.stack.error) { try { stackEnv = STACK.computeEnv(raw.stack); } catch { stackEnv = null; } }
  return COMPLIANCE.compute({
    ...raw, stack: stackEnv || undefined, profile, marks, history, remediation: {},
    thresholds: thresholds || { device: 45, account: 90 }, msp, coveragePolicy,
    // The engine's shared scoring rules (engine/compliance-rules.js) stay off here: a snapshot freezes the engine's own
    // results, and report/rollup.js applies the same rules (in the report's language) once, at roll-up.
    gates: false,
  });
}

module.exports = { collect, score, CATALOGUE: COMPLIANCE.CATALOGUE, FRAMEWORKS: COMPLIANCE.FRAMEWORKS, POLICY: COMPLIANCE.POLICY, MAP: COMPLIANCE.MAP };
