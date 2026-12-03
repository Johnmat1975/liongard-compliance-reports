// The Liongard API key: stored only in main, encrypted with the OS secure store (macOS Keychain / Windows DPAPI via
// Electron safeStorage) in credentials.bin (0600). Lifted from Ops Portal main.js:59-63 and :102-135.
// - The key is decrypted per use and handed straight to the API client. No IPC ever returns it (settings:get says hasKey).
// - With no OS secure store the key is never saved (fail closed). On Linux the "basic_text" backend is plaintext
//   in all but name, so it counts as unavailable (security engineer, Inferred; we ship mac and win only today).
// - redact() strips the key, the secret and their base64 header from any text, so an error can't leak them.
const fs = require('node:fs');
const path = require('node:path');

const FILE = 'credentials.bin';

function createCreds({ safeStorage, store, platform = process.platform }) {
  function available() {
    try {
      if (!safeStorage.isEncryptionAvailable()) return false;
      if (platform === 'linux' && typeof safeStorage.getSelectedStorageBackend === 'function' &&
          safeStorage.getSelectedStorageBackend() === 'basic_text') return false;
      return true;
    } catch { return false; }
  }
  // { accessKey, accessSecret } or null (missing, unreadable, or encrypted on another computer/user).
  function get() {
    try {
      const c = JSON.parse(safeStorage.decryptString(fs.readFileSync(store.file(FILE))));
      return c && typeof c.accessKey === 'string' && typeof c.accessSecret === 'string' ? c : null;
    } catch { return null; }
  }
  const has = () => !!get();
  function save({ accessKey, accessSecret }) {
    if (!available()) throw new Error('Secure key storage (macOS Keychain or Windows DPAPI) is not available on this computer, so the key was not saved.');
    store.writeFileSafe(FILE, safeStorage.encryptString(JSON.stringify({ accessKey, accessSecret })));
  }
  const clear = () => store.remove(FILE);
  // Replace every form of the saved key (and any extra pair given, e.g. one being tested) with [redacted].
  function redact(text, extra) {
    let out = String(text);
    for (const c of [get(), extra]) {
      if (!c) continue;
      const secrets = [Buffer.from(`${c.accessKey}:${c.accessSecret}`).toString('base64'), c.accessSecret, c.accessKey];
      for (const s of secrets) if (s && s.length >= 4) out = out.split(s).join('[redacted]');
    }
    return out;
  }
  return { FILE, available, get, has, save, clear, redact };
}

// ctx.api(): a fresh Liongard client for the saved instance and key (its request memo lives for one job).
// LGCR_SYNTH=1 (development only) swaps in the synthetic "Northwind Demo" client from test/helpers/synth-api.js,
// required lazily so it is never loaded, or packaged, in an installed copy (build.files is src/** only).
const SYNTH_PATH = path.join(__dirname, '../../../test/helpers/synth-api.js');

// FIX-A A1 (security S1): the API key must never follow a redirect. The vendored client (engine/api.js, frozen, D1)
// sends the key in a header and calls the global fetch, which follows 30x by default, so a redirect from Liongard (or
// anything answering for its host) to another host would carry X-ROAR-API-KEY there. We can't edit the client, so this
// wraps globalThis.fetch once: every request to https://<instance>.app.liongard.com is sent with `redirect: 'manual'`
// and only same-host https redirects are followed (followSameOrigin); a 30x anywhere else rejects before a second
// request is made. Other URLs pass through untouched. It sits under any later
// wrapper (run.js's 429 watcher calls whatever fetch it found), so it doesn't depend on one being installed.
const LIONGARD_HOST = /^https:\/\/[a-z0-9-]+\.app\.liongard\.com(?:[/?#]|$)/i;
const GUARD = Symbol.for('lgcr.redirectGuard');
// Liongard itself redirects within its own host (e.g. /api/v1/environments → /api/v1/environments/, a 301), so
// refusing every 30x breaks Connect. Each hop is fetched with redirect: 'manual' and followed by hand only when the
// Location is https on the exact same host; any other target rejects before a second request is made. At most 5 hops.
const MAX_HOPS = 5;
async function followSameOrigin(inner, url, init) {
  const origin = new URL(url).origin;
  let current = url;
  let opts = { ...init, redirect: 'manual' };
  for (let hop = 0; ; hop++) {
    const res = await inner(current, opts);
    if (res.status < 300 || res.status >= 400 || res.status === 304) return res;
    const loc = res.headers && res.headers.get('location');
    if (!loc) return res;
    let next;
    try { next = new URL(loc, current); } catch { throw new TypeError('fetch failed', { cause: new Error('bad redirect') }); }
    if (next.origin !== origin || next.protocol !== 'https:') {
      throw new TypeError('fetch failed', { cause: new Error('redirect away from the Liongard host refused') });
    }
    if (hop >= MAX_HOPS) throw new TypeError('fetch failed', { cause: new Error('too many redirects') });
    // 303 (and 301/302 on POST, as fetch does) turn into a GET without a body.
    if (res.status === 303 || ((res.status === 301 || res.status === 302) && String(opts.method || 'GET').toUpperCase() === 'POST')) {
      opts = { ...opts, method: 'GET', body: undefined };
    }
    current = next.href;
  }
}

function guardRedirects(target = globalThis) {
  const inner = target.fetch;
  if (typeof inner !== 'function' || inner[GUARD]) return inner;
  const guarded = function fetchNoRedirect(input, init) {
    const url = typeof input === 'string' ? input : input && (input.url || input.href) ? String(input.url || input.href) : String(input);
    if (!LIONGARD_HOST.test(url)) return inner(input, init);
    return followSameOrigin(inner, url, init || {});
  };
  guarded[GUARD] = true;
  target.fetch = guarded;
  return guarded;
}

function createApiFactory({ app, qa, creds, settings, LiongardApi, synthPath = SYNTH_PATH }) {
  const synth = () => !app.isPackaged && qa('LGCR_SYNTH') === '1';
  function api() {
    if (synth()) {
      let mod;
      try { mod = require(synthPath); } catch (err) {
        if (err && err.code === 'MODULE_NOT_FOUND' && String(err.message).includes(synthPath)) {
          throw new Error('LGCR_SYNTH=1 needs test/helpers/synth-api.js (written in WP4), which is not there yet.');
        }
        throw err;
      }
      return mod.createSynthApi({ instance: settings().instance || 'synth' });
    }
    const c = creds.get();
    if (!c) throw new Error('No API key saved yet. Connect to Liongard first.');
    const { instance } = settings();
    if (!instance) throw new Error('No Liongard instance saved yet. Connect to Liongard first.');
    guardRedirects();   // before the client can send the key (idempotent; re-applied if something replaced fetch)
    return new LiongardApi({ instance, ...c });
  }
  api.synth = synth;
  return api;
}

module.exports = { createCreds, createApiFactory, guardRedirects, LIONGARD_HOST, SYNTH_PATH };
