// WP2: secure shell. AC-02 (the key never crosses IPC or appears in an error; qa() is off when packaged), window
// hardening, the permission handler denies everything, no certificate bypass anywhere, the renderer CSP, and the
// LGCR_SYNTH dev-only API swap. Synthetic key values only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadMain, res, ROOT, tempDir, fakeSafeStorage } = require('./helpers/fake-electron');
const { createStore } = require('../src/main/store');
const { createCreds, createApiFactory, SYNTH_PATH } = require('../src/main/secure/creds');
const { createJobs } = require('../src/main/ipc/conn');

const KEY = { instance: 'us1', accessKey: 'SYNTHKEY-AAAA1111', accessSecret: 'SYNTHSECRET-BBBB2222' };
const AUTH = Buffer.from(`${KEY.accessKey}:${KEY.accessSecret}`).toString('base64');
const leaks = s => [KEY.accessKey, KEY.accessSecret, AUTH].filter(k => String(s).includes(k));
const realFetch = global.fetch;
test.afterEach(() => { global.fetch = realFetch; });

// A server that echoes the request's auth header and key back in an error body (the worst case for a leak).
const echoing = status => async (_url, opts) => res(status, `bad request for key ${opts.headers['X-ROAR-API-KEY']} ${KEY.accessKey} ${KEY.accessSecret}`);

test('AC-02: settings:get returns hasKey only; the key is encrypted on disk and never crosses IPC', async () => {
  const f = await loadMain();
  global.fetch = async () => res(200, [{ ID: 1, Name: 'Northwind Demo' }]);
  const saved = await f.invoke('conn:saveKey', KEY);
  assert.deepEqual(saved, { environments: 1 });
  assert.deepEqual(leaks(JSON.stringify(saved)), []);
  const s = await f.invoke('settings:get');
  assert.equal(s.hasKey, true);
  assert.deepEqual(Object.keys(s).sort(), ['encryption', 'env', 'hasKey', 'instance', 'lastTest', 'packaged', 'ready', 'synth', 'version', 'warnings']);
  assert.deepEqual(leaks(JSON.stringify(s)), []);
  for (const file of fs.readdirSync(f.app.paths.userData)) {
    assert.deepEqual(leaks(fs.readFileSync(path.join(f.app.paths.userData, file), 'utf8')), [], `${file} holds the key in plain text`);
  }
  const mode = fs.statSync(path.join(f.app.paths.userData, 'credentials.bin')).mode & 0o777;
  if (process.platform !== 'win32') assert.equal(mode, 0o600);
  f.restoreEnv();
});

test('AC-02: a thrown API error never contains the key (saveKey, conn:test, envs:list)', async () => {
  const f = await loadMain();
  global.fetch = echoing(400);
  await assert.rejects(f.invoke('conn:saveKey', KEY), err => { assert.deepEqual(leaks(err.message), []); assert.match(err.message, /\[redacted\]/); return true; });
  assert.equal(fs.existsSync(path.join(f.app.paths.userData, 'credentials.bin')), false, 'a failed test never stores the key');
  global.fetch = async () => res(200, []);
  await f.invoke('conn:saveKey', KEY);
  global.fetch = echoing(400);
  for (const ch of ['conn:test', 'envs:list']) {
    await assert.rejects(f.invoke(ch), err => { assert.deepEqual(leaks(err.message), [], ch); assert.equal(err.stack.includes(KEY.accessSecret), false); return true; });
  }
  global.fetch = async () => res(401, 'nope');
  await assert.rejects(f.invoke('envs:list'), /refused the API key \(401\)/);
  f.restoreEnv();
});

test('AC-02: qa() is undefined when packaged: no QA hooks, no LGCR_SYNTH, no alternative userData', async () => {
  const env = { LGCR_SNAPSHOT: path.join(tempDir(), 'x.png'), LGCR_USERDATA: tempDir(), LGCR_SYNTH: '1', LGCR_PAGE: 'other.html' };
  const f = await loadMain({ isPackaged: true }, env);
  assert.deepEqual(f.app.setPathCalls, [], 'LGCR_USERDATA ignored');
  assert.equal(f.app.name, 'electron', 'dev name not set');
  assert.equal(f.app.lockRequested, true, 'single-instance lock taken even with LGCR_SNAPSHOT set');
  assert.equal(path.basename(f.windows[0].loaded.f), 'index.html', 'LGCR_PAGE ignored');
  assert.equal(f.windows[0].webContents.ev['did-finish-load'], undefined, 'no snapshot hook');
  const s = await f.invoke('settings:get');
  assert.equal(s.synth, false);
  assert.equal(s.hasKey, false);
  await assert.rejects(f.invoke('envs:list'), /No API key saved yet/);
  f.restoreEnv();
  // the same env in development does turn them on
  const d = await loadMain({}, env);
  assert.equal(d.app.setPathCalls[0][1], path.resolve(env.LGCR_USERDATA));
  assert.equal(d.app.lockRequested, false, 'QA snapshots run beside the real app');
  assert.equal(typeof d.windows[0].webContents.ev['did-finish-load'][0], 'function');
  d.restoreEnv();
});

test('LGCR_SYNTH=1 (dev): clear error until WP4 writes test/helpers/synth-api.js; uses it when present', async () => {
  const settings = () => ({ instance: '' });
  const creds = { get: () => null };
  const app = { isPackaged: false };
  const on = () => '1';
  if (!fs.existsSync(SYNTH_PATH)) {
    const api = createApiFactory({ app, qa: on, creds, settings, LiongardApi: class {} });
    assert.throws(() => api(), /LGCR_SYNTH=1 needs test\/helpers\/synth-api\.js/);
  }
  const dir = tempDir(), p = path.join(dir, 'synth-api.js');
  fs.writeFileSync(p, 'module.exports = { createSynthApi: o => ({ synthetic: true, o, environments: async () => [{ ID: 1, Name: "Northwind Demo" }] }) };');
  const api = createApiFactory({ app, qa: on, creds, settings, LiongardApi: class {}, synthPath: p });
  assert.equal(api().synthetic, true);
  assert.equal(api().o.instance, 'synth');
  // packaged: never, even if the env var reached qa somehow
  const packaged = createApiFactory({ app: { isPackaged: true }, qa: on, creds, settings, LiongardApi: class {}, synthPath: p });
  assert.throws(() => packaged(), /No API key saved yet/);
});

test('saveKey refuses without OS secure storage and writes nothing', async () => {
  const f = await loadMain({ encryption: false });
  let called = 0;
  global.fetch = async () => { called++; return res(200, []); };
  await assert.rejects(f.invoke('conn:saveKey', KEY), /Secure key storage .* not available/);
  assert.equal(called, 0);
  assert.equal(fs.existsSync(path.join(f.app.paths.userData, 'credentials.bin')), false);
  assert.equal((await f.invoke('settings:get')).encryption, false);
  f.restoreEnv();
});

test('creds: Linux basic_text backend counts as unavailable; redact covers key, secret and header', () => {
  const store = createStore(tempDir());
  const linux = createCreds({ safeStorage: fakeSafeStorage({ backend: 'basic_text' }), store, platform: 'linux' });
  assert.equal(linux.available(), false);
  assert.throws(() => linux.save(KEY), /not available/);
  const mac = createCreds({ safeStorage: fakeSafeStorage({ backend: 'basic_text' }), store, platform: 'darwin' });
  assert.equal(mac.available(), true);
  mac.save(KEY);
  assert.deepEqual(mac.get(), { accessKey: KEY.accessKey, accessSecret: KEY.accessSecret });
  assert.equal(mac.redact(`${AUTH} ${KEY.accessKey} ${KEY.accessSecret}`), '[redacted] [redacted] [redacted]');
  // a credentials.bin written on another computer (can't decrypt) reads as no key
  fs.writeFileSync(store.file('credentials.bin'), 'garbage');
  assert.equal(mac.get(), null);
});

test('clearKey halts running pulls first, then purges', async () => {
  const jobs = createJobs({ tickMs: 5 });
  const order = [];
  const done = jobs.start('run', { stop: () => { order.push('stop'); setTimeout(() => { order.push('landed'); done(); }, 20); } });
  assert.equal(jobs.running(), true);
  const halting = jobs.halt(async () => { order.push('purge'); });
  assert.throws(() => jobs.start('new run'), /being cleared/, 'no new pull starts during a halt');
  await halting;
  assert.deepEqual(order, ['stop', 'landed', 'purge']);
  assert.equal(jobs.running(), false);
  // a job that never stops: nothing is purged
  const stuck = createJobs({ waitMs: 30, tickMs: 5 });
  stuck.start('stuck');
  let purged = false;
  await assert.rejects(stuck.halt(async () => { purged = true; }), /did not stop in time/);
  assert.equal(purged, false);
  assert.equal(stuck.isHalted(), false);
});

test('window hardening: sandboxed, isolated, no node, no webviews', async () => {
  const f = await loadMain();
  assert.equal(f.app.sandboxed, true);
  const wp = f.windows[0].opts.webPreferences;
  assert.equal(wp.contextIsolation, true);
  assert.equal(wp.sandbox, true);
  assert.equal(wp.nodeIntegration, false);
  assert.equal(wp.webSecurity, true);
  assert.equal(wp.webviewTag, false);
  assert.equal(path.basename(wp.preload), 'preload.js');
  assert.equal(path.basename(f.windows[0].loaded.f), 'index.html');
  assert.equal(f.app.lockRequested, true);
  f.restoreEnv();
});

test('permission handlers deny everything; page web requests are cancelled', async () => {
  const f = await loadMain();
  const ses = f.session.defaultSession;
  for (const p of ['media', 'geolocation', 'notifications', 'clipboard-read', 'clipboard-sanitized-write', 'fullscreen', 'openExternal', 'hid', 'usb', 'serial']) {
    let answer;
    ses.permissionRequest({}, p, a => { answer = a; }, {});
    assert.equal(answer, false, p);
    assert.equal(ses.permissionCheck({}, p, 'file://', {}), false, p);
  }
  assert.equal(ses.devicePermission({ deviceType: 'usb' }), false);
  let r;
  ses.beforeRequest.fn({ url: 'https://evil.example/x' }, x => { r = x; });
  assert.deepEqual(r, { cancel: true });
  assert.ok(ses.beforeRequest.filter.urls.includes('https://*/*'));
  f.restoreEnv();
});

test('navigation and pop-ups: denied; only allow-listed https links open outside', async () => {
  const f = await loadMain();
  const wc = f.makeWebContents();
  f.appEvents['web-contents-created'].forEach(fn => fn({}, wc));
  assert.deepEqual(wc.openHandler({ url: 'https://evil.example/' }), { action: 'deny' });
  assert.deepEqual(wc.openHandler({ url: 'https://docs.liongard.com/docs' }), { action: 'deny' });
  const nav = url => { let prevented = false; wc.ev['will-navigate'][0]({ preventDefault: () => { prevented = true; } }, url); return prevented; };
  assert.equal(nav('https://evil.example/'), true);
  assert.equal(nav('file:///etc/passwd'), true);
  assert.equal(nav(require('./helpers/fake-electron').OWN_PAGE), false);
  let attached = false;
  wc.ev['will-attach-webview'][0]({ preventDefault: () => { attached = true; } });
  assert.equal(attached, true);
  assert.deepEqual(f.opened, ['https://docs.liongard.com/docs']);
  assert.throws(() => f.main.pageFile('../main/main.js'), /inside src\/renderer/);
  f.restoreEnv();
});

test('second instance quits when the lock is taken', async () => {
  const f = await loadMain({ lock: false });
  assert.equal(f.app.quitCalled, true);
  assert.equal(f.windows.length, 0);
  f.restoreEnv();
});

// Every source file we ship, minus the frozen vendored engine (checked by WP1's hash test instead).
function shippedSources(dir = path.join(ROOT, 'src')) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...shippedSources(p));
    else if (/\.(js|html|json)$/.test(e.name)) out.push(p);
  }
  return out;
}

test('no certificate bypass or weakened webPreferences anywhere in src/', () => {
  const banned = [/setCertificateVerifyProc/, /ignore-certificate-errors/i, /certificate-error/, /allowRunningInsecureContent/,
    /webSecurity\s*:\s*false/, /nodeIntegration\s*:\s*true/, /contextIsolation\s*:\s*false/, /sandbox\s*:\s*false/,
    /NODE_TLS_REJECT_UNAUTHORIZED/, /rejectUnauthorized\s*:\s*false/, /--no-sandbox/];
  const files = shippedSources();
  assert.ok(files.length > 20);
  for (const f of files) {
    const text = fs.readFileSync(f, 'utf8');
    for (const re of banned) assert.doesNotMatch(text, re, `${path.relative(ROOT, f)} matches ${re}`);
  }
});

test('renderer index.html: CSP present, no inline script, no inline handlers', () => {
  const html = fs.readFileSync(path.join(ROOT, 'src/renderer/index.html'), 'utf8');
  const csp = (html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/) || [])[1];
  assert.ok(csp, 'CSP meta present');
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /script-src 'self'(;|$)/);
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /connect-src 'none'/);
  assert.doesNotMatch(csp, /unsafe-eval|script-src[^;]*unsafe-inline|https?:/);
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
    assert.match(m[1], /\bsrc="[^"]+"/, 'every script is a file');
    assert.equal(m[2].trim(), '', 'no inline script');
  }
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, 'no inline event handlers');
  assert.doesNotMatch(html, /href="#(?!main)/, 'no hash-link navigation');
});

// ---------------------------------------------------------------------------------------------------------------
// WP3: encrypted store and retention (D10, AC-03). Mocked safeStorage, synthetic "Northwind Demo" values only.
const D = require('../src/main/ipc/data');
const { createCrypto, aadFor } = require('../src/main/secure/crypto');
const { purge } = require('../src/main/store');
const P = require('../src/main/ipc/profile');

const NAMES = ['Northwind Demo', 'alice@northwind.example'];
const C = 'clients/eu1/9001';
const DRAFT = `${C}/reports/r1/report.json`;

// A ctx like main.js builds, with an injected clock and a fake safeStorage.
function dataCtx({ encryption = true, now = '2026-12-01T00:00:00Z', dir = tempDir() } = {}) {
  let settings = { instance: 'eu1', env: { ID: 9001, Name: 'Northwind Demo' } };
  let clock = new Date(now);
  const hooks = new Map();
  const ctx = {
    store: createStore(dir), safeStorage: fakeSafeStorage({ available: encryption }),
    settings: () => ({ ...settings }), saveSettings: p => { settings = { ...settings, ...p }; return { ...settings }; },
    now: () => new Date(clock.getTime()), jobs: createJobs({ tickMs: 5 }),
    on: (e, fn) => hooks.set(e, [...(hooks.get(e) || []), fn]),
    emit: async (e, a) => { for (const fn of hooks.get(e) || []) await fn(a); },
  };
  D.setup(ctx);
  return { ctx, dir, setClock: iso => { clock = new Date(iso); } };
}
const allFiles = dir => { const out = []; const go = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) go(p); else out.push(p); } }; go(dir); return out; };
const parses = f => { try { JSON.parse(fs.readFileSync(f, 'utf8')); return true; } catch { return false; } };

test('AC-03: with safeStorage unavailable, saving a draft (or a profile) fails with a message and writes nothing', () => {
  const { ctx, dir } = dataCtx({ encryption: false });
  assert.throws(() => ctx.store.write(DRAFT, { client: NAMES[0] }), /Secure storage .* not available.*Nothing was written/);
  assert.throws(() => ctx.store.writeFileSafe(`${C}/reports/r1/versions/1/report.pdf`, Buffer.from('%PDF')), /not available/);
  ctx.packs = () => require('../src/main/report/loader').loadDefault();
  assert.throws(() => P.handlers.save({ profile: { countries: ['GB'] } }, ctx), /not available/);
  const files = allFiles(dir);
  assert.deepEqual(files.filter(f => !fs.statSync(f).isDirectory()), [], 'no report file, no datakey.bin, no .tmp');
  // settings outside clients/ still save in the clear (they hold no client data)
  ctx.store.write('settings.json', { instance: 'eu1' });
  assert.deepEqual(ctx.store.read('settings.json'), { instance: 'eu1' });
  assert.equal(D.handlers.info(null, ctx).encryption, false);
});

test('AC-03: every report file on disk is ciphertext (never parses as JSON, no names); round-trips; 0600 / 0700', () => {
  const { ctx, dir } = dataCtx();
  const draft = { id: 'r1', client: NAMES[0], people: [NAMES[1]] };
  ctx.store.write(DRAFT, draft);
  ctx.store.write(DRAFT, { ...draft, rev: 2 });                         // second save keeps a sealed .bak
  ctx.store.writeJson(`${C}/snapshots/s1.json`, { pulledOn: '2026-11-30T00:00:00Z', rows: NAMES });
  ctx.store.writeFileSafe(`${C}/reports/r1/versions/1/report.pdf`, Buffer.from(`%PDF ${NAMES[0]}`));
  ctx.store.write(`${C}/exports-log.json`, [{ at: '2026-11-30', file: `${NAMES[0]}.pdf` }]);
  ctx.packs = () => require('../src/main/report/loader').loadDefault();
  P.handlers.save({ profile: { countries: ['GB'] } }, ctx);
  const files = allFiles(path.join(dir, 'clients'));
  assert.equal(files.length, 6);
  for (const f of files) {
    assert.equal(parses(f), false, `${path.relative(dir, f)} parses as JSON`);
    const raw = fs.readFileSync(f);
    assert.equal(raw.subarray(0, 4).toString(), 'LGCR');
    for (const n of NAMES) assert.equal(raw.includes(n), false, `${path.relative(dir, f)} holds "${n}"`);
    if (process.platform !== 'win32') assert.equal(fs.statSync(f).mode & 0o777, 0o600);
  }
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(path.join(dir, C)).mode & 0o777, 0o700);
    assert.equal(fs.statSync(path.join(dir, 'datakey.bin')).mode & 0o777, 0o600);
  }
  // the data key is wrapped by safeStorage (the fake's ENC1 format) and is 32 bytes inside
  const wrapped = fs.readFileSync(path.join(dir, 'datakey.bin'));
  assert.equal(wrapped.subarray(0, 4).toString(), 'ENC1');
  assert.equal(Buffer.from(ctx.safeStorage.decryptString(wrapped), 'base64').length, 32);
  // reads come back in the clear through the unchanged API, including from a fresh process (new crypto, same key)
  assert.deepEqual(ctx.store.read(DRAFT), { ...draft, rev: 2 });
  assert.equal(ctx.store.readBytes(`${C}/reports/r1/versions/1/report.pdf`).toString(), `%PDF ${NAMES[0]}`);
  const again = dataCtx({ dir });
  assert.deepEqual(again.ctx.store.readJson(`${C}/snapshots/s1.json`).rows, NAMES);
  assert.equal(P.handlers.get(null, again.ctx).profile.countries[0], 'GB');
  assert.equal(aadFor(DRAFT), 'eu1|9001|r1|report.json');
  assert.equal(aadFor(`${C}/profile.json`), 'eu1|9001|-|profile.json');
});

test('AC-03: a file moved to another client, report or record fails to decrypt (AAD); it is set aside, not read', () => {
  const { ctx, dir } = dataCtx();
  ctx.store.write(DRAFT, { client: NAMES[0] });
  const bytes = fs.readFileSync(path.join(dir, DRAFT));
  const crypto = ctx.crypto;
  assert.deepEqual(JSON.parse(crypto.open(bytes, DRAFT)), { client: NAMES[0] });
  for (const other of ['clients/eu1/9002/reports/r1/report.json', 'clients/us1/9001/reports/r1/report.json',
    `${C}/reports/r2/report.json`, `${C}/reports/r1/snapshots/s1.json`]) {
    assert.throws(() => crypto.open(bytes, other), err => err.code === 'LGCR_DAMAGED', other);
  }
  // copy into another client's folder and read it through the store: default + warning, original kept aside
  const moved = 'clients/eu1/9002/reports/r1/report.json';
  fs.mkdirSync(path.dirname(path.join(dir, moved)), { recursive: true });
  fs.writeFileSync(path.join(dir, moved), bytes);
  assert.equal(ctx.store.read(moved, null), null);
  assert.match(ctx.store.warnings.at(-1), /could not be decrypted .*moved from another client/);
  assert.equal(fs.existsSync(path.join(dir, moved)), false);
  assert.equal(fs.readdirSync(path.dirname(path.join(dir, moved))).some(n => n.startsWith('report.json.corrupt-')), true);
  // a plaintext file planted under clients/ is refused too
  fs.writeFileSync(path.join(dir, `${C}/reports/r1/planted.json`), JSON.stringify({ status: 'pass' }));
  assert.equal(ctx.store.read(`${C}/reports/r1/planted.json`, null), null);
  assert.throws(() => crypto.open(Buffer.from('{}'), DRAFT), /not an encrypted report file/);
});

test('AC-03: a tampered file (body, tag, IV or header) fails to decrypt; the last good sealed copy is restored', () => {
  const { ctx, dir } = dataCtx();
  ctx.store.write(DRAFT, { v: 1 });
  ctx.store.write(DRAFT, { v: 2 });           // .bak now holds v1, sealed
  const good = fs.readFileSync(path.join(dir, DRAFT));
  for (const at of [4, 6, 20, good.length - 1]) {   // format byte, IV, tag, ciphertext
    const bad = Buffer.from(good); bad[at] ^= 0x01;
    assert.throws(() => ctx.crypto.open(bad, DRAFT), err => err.code === 'LGCR_DAMAGED', `byte ${at}`);
  }
  assert.throws(() => ctx.crypto.open(good.subarray(0, 20), DRAFT), /could not be decrypted/);
  const bad = Buffer.from(good); bad[good.length - 1] ^= 0xff;
  fs.writeFileSync(path.join(dir, DRAFT), bad);
  assert.deepEqual(ctx.store.read(DRAFT), { v: 1 });
  assert.match(ctx.store.warnings.at(-1), /last good copy was restored/);
  assert.equal(parses(path.join(dir, DRAFT)), false, 'the restored copy is sealed again');
  assert.deepEqual(ctx.store.read(DRAFT), { v: 1 });
});

test('AC-03: a data key that can\'t be unlocked is never replaced, and no file is set aside', () => {
  const { ctx, dir } = dataCtx();
  ctx.store.write(DRAFT, { v: 1 });
  fs.writeFileSync(path.join(dir, 'datakey.bin'), 'made on another computer');
  const fresh = dataCtx({ dir }).ctx;          // a new process: no key cached
  assert.throws(() => fresh.store.read(DRAFT), /can't be unlocked/);
  assert.throws(() => fresh.store.write(DRAFT, { v: 2 }), /can't be unlocked/);
  assert.equal(fs.readFileSync(path.join(dir, 'datakey.bin'), 'utf8'), 'made on another computer');
  assert.deepEqual(fs.readdirSync(path.join(dir, `${C}/reports/r1`)), ['report.json']);
  // a random-number source is used per file: two seals of the same value differ
  assert.notDeepEqual(ctx.crypto.seal(Buffer.from('x'), DRAFT), ctx.crypto.seal(Buffer.from('x'), DRAFT));
});

// A client folder with snapshots and issued versions at known dates (now = 2026-12-01).
function seedRetention(store) {
  const snap = (rel, rec) => store.write(rel, rec);
  snap(`${C}/snapshots/new.json`, { pulledOn: '2026-11-02T00:00:00Z' });              // 29 days: kept
  snap(`${C}/snapshots/old.json`, { pulledOn: '2026-10-31T00:00:00Z' });              // 31 days, never issued: purged
  snap(`${C}/reports/r1/snapshots/s-issued-old.json`, { pulledOn: '2024-10-01T00:00:00Z' });
  snap(`${C}/reports/r1/snapshots/s-issued-new.json`, { pulledOn: '2025-01-01T00:00:00Z' });
  snap(`${C}/reports/r1/snapshots/s-marked.json`, { pulledOn: '2024-12-01T00:00:00Z', issuedAt: '2025-06-01T00:00:00Z' });
  store.write(`${C}/reports/r1/versions/1/version.json`, { issuedAt: '2024-10-15T00:00:00Z', snapshotId: 's-issued-old' });  // 25.5 months
  store.writeFileSafe(`${C}/reports/r1/versions/1/report.pdf`, Buffer.from('%PDF v1'));
  store.write(`${C}/reports/r1/versions/2/version.json`, { issuedAt: '2025-01-15T00:00:00Z', snapshotId: 's-issued-new' });  // 22.5 months
  store.writeFileSafe(`${C}/reports/r1/versions/2/report.pdf`, Buffer.from('%PDF v2'));
  store.write(DRAFT, { id: 'r1' });
}

test('retention purge: never-issued snapshots after 30 days, issued versions after the retention setting (injected clock)', () => {
  const { ctx, dir } = dataCtx();
  seedRetention(ctx.store);
  const before = ctx.store.walk('clients');
  const dry = purge(ctx.store, { now: ctx.now(), dryRun: true });
  assert.deepEqual(ctx.store.walk('clients'), before, 'a dry run changes nothing');
  const r = purge(ctx.store, { now: ctx.now() });   // default 24 months
  assert.deepEqual(r.removed, dry.removed);
  assert.deepEqual(r.removed.sort(), [`${C}/reports/r1/snapshots/s-issued-old.json`, `${C}/reports/r1/versions/1/`, `${C}/snapshots/old.json`].sort());
  const left = ctx.store.walk('clients');
  assert.ok(left.includes(`${C}/snapshots/new.json`));
  assert.ok(left.includes(`${C}/reports/r1/snapshots/s-issued-new.json`), 'kept while its version is kept, though pulled 23 months ago');
  assert.ok(left.includes(`${C}/reports/r1/snapshots/s-marked.json`), 'issued 18 months ago');
  assert.ok(left.includes(`${C}/reports/r1/versions/2/report.pdf`));
  assert.ok(left.includes(DRAFT), 'drafts are not purged by retention');
  assert.equal(left.some(f => f.includes('/versions/1/') || f.includes('old.json.bak')), false, 'the version folder and .bak copies go');
  assert.equal(fs.existsSync(path.join(dir, `${C}/reports/r1/versions/1`)), false);
  // shorter retention (12 months) takes the rest of the issued material
  const r12 = purge(ctx.store, { now: ctx.now(), retentionMonths: 12 });
  assert.deepEqual(r12.removed.sort(), [`${C}/reports/r1/snapshots/s-issued-new.json`, `${C}/reports/r1/snapshots/s-marked.json`, `${C}/reports/r1/versions/2/`].sort());
  assert.throws(() => purge(ctx.store, {}), /injected clock/);
});

test('retention purge: unreadable version.json is never removed; an unreadable snapshot goes after 30 days', () => {
  const { ctx, dir } = dataCtx();
  ctx.store.write(`${C}/reports/r1/versions/1/version.json`, { issuedAt: '2020-01-01T00:00:00Z' });
  ctx.store.write(`${C}/snapshots/x.json`, { pulledOn: '2026-11-30T00:00:00Z' });
  for (const rel of [`${C}/reports/r1/versions/1/version.json`, `${C}/snapshots/x.json`]) {
    const p = path.join(dir, rel); const b = fs.readFileSync(p); b[b.length - 1] ^= 1; fs.writeFileSync(p, b);
  }
  let r = purge(ctx.store, { now: ctx.now() });
  assert.deepEqual(r.removed, []);
  assert.equal(r.unreadable.length, 2);
  const old = new Date('2026-10-01T00:00:00Z');
  fs.utimesSync(path.join(dir, `${C}/snapshots/x.json`), old, old);
  r = purge(ctx.store, { now: ctx.now() });
  assert.deepEqual(r.removed, [`${C}/snapshots/x.json`]);
  assert.deepEqual(r.unreadable, [`${C}/reports/r1/versions/1/version.json`]);
});

test('data IPC: info counts only; retention validates, dry-runs, then saves and purges inside a halt', async () => {
  const { ctx, setClock } = dataCtx();
  seedRetention(ctx.store);
  const info = D.handlers.info(null, ctx);
  assert.equal(info.encryption, true);
  assert.equal(info.keyPresent, true);
  assert.equal(info.retentionMonths, 24);
  assert.equal(info.neverIssuedDays, 30);
  assert.deepEqual(info.clients.map(c => [c.instance, c.envId, c.current, c.reports, c.snapshots, c.versions]), [['eu1', 9001, true, 1, 5, 2]]);
  assert.equal(JSON.stringify(info).includes('Northwind'), false, 'no client names');
  for (const bad of [{}, { months: 0 }, { months: 121 }, { months: 1.5 }, { months: '12' }]) await assert.rejects(D.handlers.retention(bad, ctx), /1 to 120 months/);
  await assert.rejects(D.handlers.retention('x', ctx), /Bad request/);
  const dry = await D.handlers.retention({ months: 12, dryRun: true }, ctx);
  assert.deepEqual(dry, { retentionMonths: 12, removed: 6, unreadable: 0, dryRun: true });
  assert.equal(D.handlers.info(null, ctx).retentionMonths, 24, 'dry run saves nothing');
  // a running pull is stopped and landed before anything is purged
  const order = [];
  const done = ctx.jobs.start('run', { stop: () => { order.push('stop'); setTimeout(() => { order.push('landed'); done(); }, 10); } });
  const res12 = await D.handlers.retention({ months: 12 }, ctx);
  order.push('purged');
  assert.deepEqual(order, ['stop', 'landed', 'purged']);
  assert.deepEqual(res12, { retentionMonths: 12, removed: 6, unreadable: 0 });
  assert.equal(ctx.settings().retentionMonths, 12);
  assert.equal(D.handlers.info(null, ctx).lastPurge.removed, 6);
  // start-up purge uses the injected clock: 31 days later the 29-day snapshot is gone too
  setClock('2027-01-02T00:00:00Z');
  D.runPurge(ctx);
  assert.equal(ctx.store.walk('clients').some(f => f.endsWith('snapshots/new.json')), false);
});

test('data IPC: delete client / delete all need confirm, halt pulls first, and stay inside clients/', async () => {
  const { ctx, dir } = dataCtx();
  ctx.store.write(DRAFT, { v: 1 });
  ctx.store.write('clients/eu1/9002/profile.json', { v: 1 });
  ctx.store.write('clients/us1/9001/profile.json', { v: 1 });
  ctx.store.write('settings.json', { instance: 'eu1' });
  await assert.rejects(D.handlers.deleteClient({ envId: 9001 }, ctx), /Confirm/);
  for (const bad of [{ envId: '9001' }, { envId: -1 }, { envId: 1.2 }, { envId: 9001, instance: '../..' }, { envId: 9001, instance: 'EU1/x' }]) {
    await assert.rejects(D.handlers.deleteClient({ ...bad, confirm: true }, ctx));
  }
  const order = [];
  const done = ctx.jobs.start('run', { stop: () => { order.push('stop'); setTimeout(() => { order.push('landed'); done(); }, 10); } });
  const r = await D.handlers.deleteClient({ envId: 9001, confirm: true }, ctx);
  order.push('deleted');
  assert.deepEqual(order, ['stop', 'landed', 'deleted']);
  assert.equal(r.removed, 1);
  assert.equal(fs.existsSync(path.join(dir, C)), false);
  assert.deepEqual(ctx.store.walk('clients'), ['clients/eu1/9002/profile.json', 'clients/us1/9001/profile.json']);
  assert.deepEqual(await D.handlers.deleteClient({ instance: 'us1', envId: 9001, confirm: true }, ctx), { removed: 1 });
  assert.deepEqual(await D.handlers.deleteClient({ envId: 4242, confirm: true }, ctx), { removed: 0 });
  await assert.rejects(D.handlers.deleteAll({}, ctx), /Confirm/);
  assert.deepEqual(await D.handlers.deleteAll({ confirm: true }, ctx), { removed: 1 });
  assert.equal(fs.existsSync(path.join(dir, 'clients')), false);
  assert.equal(fs.existsSync(path.join(dir, 'settings.json')), true);
  assert.equal(fs.existsSync(path.join(dir, 'datakey.bin')), true, 'deleting reports keeps the key');
  assert.throws(() => ctx.store.removeTree('..'), /Bad path/);
  assert.throws(() => ctx.store.removeTree('.'), /Bad path/);
});

test('conn:clearKey (real IPC): report data is purged, then datakey.bin is deleted; a new key is made on the next save', async () => {
  const f = await loadMain();
  global.fetch = async () => res(200, [{ ID: 9001, Name: 'Northwind Demo' }]);
  await f.invoke('conn:saveKey', { ...KEY, instance: 'eu1' });
  await f.invoke('env:select', { ID: 9001, Name: 'Northwind Demo' });
  await f.invoke('profile:save', { profile: { countries: ['GB'] } });
  const ud = f.app.paths.userData;
  const pf = path.join(ud, `${C}/profile.json`);
  assert.equal(parses(pf), false, 'profile sealed through the real wiring');
  const oldKey = fs.readFileSync(path.join(ud, 'datakey.bin'));
  const info = await f.invoke('data:info');
  assert.equal(info.clients.length, 1);
  await assert.rejects(f.invoke('data:deleteAll', {}), /Confirm/);
  await f.invoke('conn:clearKey');
  assert.equal(fs.existsSync(path.join(ud, 'clients')), false);
  assert.equal(fs.existsSync(path.join(ud, 'datakey.bin')), false);
  await f.invoke('conn:saveKey', { ...KEY, instance: 'eu1' });
  await f.invoke('env:select', { ID: 9001, Name: 'Northwind Demo' });
  await f.invoke('profile:save', { profile: { countries: ['IE'] } });
  assert.notDeepEqual(fs.readFileSync(path.join(ud, 'datakey.bin')), oldKey, 'a fresh data key, not the cleared one held in memory');
  assert.equal((await f.invoke('profile:get')).profile.countries[0], 'IE');
  f.restoreEnv();
});
