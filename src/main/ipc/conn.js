// conn group: connection to Liongard and the settings the renderer may see.
// Lifted from Ops Portal main.js:102-135 (settings:get, saveKey, haltPulls, clearKey), split into a testable module.
//   settings:get   → { instance, env, hasKey, ready, encryption, synth, lastTest, warnings, version, packaged }
//                    never the key: hasKey is a boolean (AC-02).
//   conn:saveKey   { instance, accessKey, accessSecret } → { environments: n }. Tests the key before storing it,
//                    refuses while a pull runs or without OS secure storage.
//   conn:test      → { at, environments } (the saved key, re-tested).
//   conn:clearKey  → { ok: true }. Halts every pull first, then runs the 'clearKey' hooks (WP3 purges report data),
//                    deletes credentials.bin and datakey.bin, and forgets the chosen client.
const { LiongardApi } = require('../engine/api');
const { guardRedirects } = require('../secure/creds');
const V = require('./validate');

// Running jobs (evidence pulls). WP4's run:start calls ctx.jobs.start(); clearing the key or deleting data calls
// ctx.jobs.halt(), which stops them all and waits for the call in flight to land, so nothing is written after a purge.
function createJobs({ waitMs = 60000, tickMs = 50 } = {}) {
  const live = new Set();
  let halted = false;
  // start(name, { stop }) → done(). Refused while a halt is in progress.
  function start(name, { stop = () => {} } = {}) {
    if (halted) throw new Error('Data on this computer is being cleared. Try again in a moment.');
    const job = { name, stop };
    live.add(job);
    return () => live.delete(job);
  }
  const running = () => live.size > 0;
  async function halt(fn) {
    halted = true;
    try {
      for (const j of live) { try { j.stop(); } catch {} }
      for (let t = 0; live.size && t < waitMs; t += tickMs) await new Promise(r => setTimeout(r, tickMs));
      if (live.size) throw new Error('A pull from Liongard did not stop in time, so nothing was cleared. Try again.');
      return await fn();
    } finally { halted = false; }
  }
  return { start, running, halt, isHalted: () => halted };
}

function publicSettings(ctx) {
  const s = ctx.settings();
  const synth = !!(ctx.api.synth && ctx.api.synth());
  const hasKey = ctx.creds.has() || synth;
  return {
    instance: s.instance || (synth ? 'synth' : ''),
    env: s.env || null,
    hasKey,
    ready: hasKey && !!s.env,
    encryption: ctx.creds.available(),
    synth,
    lastTest: s.lastTest || null,
    warnings: [...(ctx.store.warnings || [])],
    version: ctx.app.getVersion(),
    packaged: !!ctx.app.isPackaged,
  };
}

function register(handle, ctx) {
  handle('settings:get', () => publicSettings(ctx));

  handle('conn:saveKey', async payload => {
    const c = V.connInput(payload);
    if (ctx.jobs.running() || ctx.jobs.isHalted()) throw new Error('A pull from Liongard is still running. Wait for it to finish, then save the key.');
    if (!ctx.creds.available()) throw new Error('Secure key storage (macOS Keychain or Windows DPAPI) is not available on this computer, so the key was not saved.');
    let envs;
    guardRedirects();   // FIX-A A1: the key being tested never follows a redirect either
    try { envs = await new LiongardApi(c).environments(); }   // proves the key works before storing it
    catch (err) { throw new Error(ctx.creds.redact((err && err.message) || String(err), c)); }
    const before = ctx.settings(), old = ctx.creds.get();
    ctx.creds.save({ accessKey: c.accessKey, accessSecret: c.accessSecret });
    const instanceChanged = c.instance !== before.instance;
    const patch = { instance: c.instance, lastTest: { at: ctx.now().toISOString(), environments: envs.length } };
    if (instanceChanged) patch.env = null;   // environment IDs repeat across instances: forget the old client
    ctx.saveSettings(patch);
    if (instanceChanged || !old || old.accessKey !== c.accessKey) await ctx.emit('keyChanged', { instanceChanged });
    return { environments: envs.length };
  });

  handle('conn:test', async () => {
    const envs = await ctx.api().environments();
    const lastTest = { at: ctx.now().toISOString(), environments: envs.length };
    ctx.saveSettings({ lastTest });
    return lastTest;
  });

  handle('conn:clearKey', () => ctx.jobs.halt(async () => {
    await ctx.emit('clearKey');      // WP3: purge report data that the data key protects
    ctx.creds.clear();
    ctx.store.remove('datakey.bin'); // spec "What to lift": clearKey also deletes the report data key (D10)
    ctx.saveSettings({ env: null, lastTest: null });
    return { ok: true };
  }));
}

module.exports = { register, createJobs, publicSettings };
