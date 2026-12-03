// WP2: the IPC surface. Origin guard, channel list in step across handle.js / preload.js / contracts.md,
// "Not built yet" for unbuilt channels, envs:list paging (mocked fetch), env:select validation, connect flow.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { loadMain, loadPreload, res, ROOT, OWN_PAGE } = require('./helpers/fake-electron');
const IPC = require('../src/main/ipc/handle');
const V = require('../src/main/ipc/validate');

const KEY = { instance: 'us1', accessKey: 'SYNTHKEY-AAAA1111', accessSecret: 'SYNTHSECRET-BBBB2222' };
const realFetch = global.fetch;
test.afterEach(() => { global.fetch = realFetch; });

// A mocked v1 /environments with `total` rows (every 10th hidden), honouring page/pageSize.
function envServer(total, { calls = [] } = {}) {
  return async url => {
    calls.push(url);
    const u = new URL(url);
    assert.match(u.pathname, /\/api\/v1\/environments$/);
    const page = +u.searchParams.get('page'), size = +u.searchParams.get('pageSize');
    const rows = [];
    for (let i = page * size; i < Math.min(total, (page + 1) * size); i++) rows.push({ ID: i + 1, Name: `Northwind ${String(total - i).padStart(5, '0')}`, Visible: i % 10 !== 9 });
    return res(200, rows);
  };
}

test('origin guard: only top-level frames of our own pages may call main', async () => {
  const f = await loadMain();
  const evil = [
    { url: 'https://evil.example/' },
    { url: pathToFileURL(path.join(ROOT, 'src/renderer-evil/index.html')).href },
    { url: pathToFileURL(path.join(ROOT, 'src/main/x.html')).href },
    { url: 'about:srcdoc' },
    { url: OWN_PAGE, parent: { url: OWN_PAGE } },   // a child frame (preview iframe) of our page
    { frame: null },
  ];
  for (const o of evil) await assert.rejects(f.invoke('settings:get', undefined, o), /Blocked/);
  const s = await f.invoke('settings:get');
  assert.equal(s.hasKey, false);
  assert.equal(IPC.fromOwnPage({ senderFrame: { url: OWN_PAGE, parent: null } }), true);
  f.restoreEnv();
});

test('every v0.1 channel is registered; unbuilt ones reject "Not built yet"', async () => {
  const f = await loadMain();
  assert.deepEqual([...f.handlers.keys()].sort(), [...IPC.CHANNELS].sort());
  f.restoreEnv();
  // WP13 built the last channels (brand:*), so fillGaps is checked directly: a channel nobody registered rejects.
  const fake = new Map();
  const handle = IPC.createHandle({ ipcMain: { handle: (ch, fn) => fake.set(ch, fn) } });
  handle('settings:get', () => ({}));
  IPC.fillGaps(handle);
  assert.deepEqual([...fake.keys()].sort(), [...IPC.CHANNELS].sort());
  for (const ch of ['brand:pickLogo', 'brand:get', 'brand:save']) {
    await assert.rejects(Promise.resolve().then(() => fake.get(ch)({ senderFrame: { url: OWN_PAGE, parent: null } }, {})), /Not built yet/);
  }
});

test('handle() refuses channels outside the list and double registration', () => {
  const fakeIpc = { handle() {} };
  const handle = IPC.createHandle({ ipcMain: fakeIpc });
  assert.throws(() => handle('shell:exec', () => {}), /not in the v0.1 channel list/);
  handle('settings:get', () => {});
  assert.throws(() => handle('settings:get', () => {}), /registered twice/);
});

test('preload exposes one named function per channel, and nothing else', async () => {
  const { api, calls, exposed } = loadPreload();
  assert.deepEqual(Object.keys(exposed), ['lgcr']);
  const fns = [];
  for (const [group, o] of Object.entries(api)) for (const [name, fn] of Object.entries(o)) {
    assert.equal(typeof fn, 'function', `${group}.${name}`);
    if (name.startsWith('on')) continue;   // event subscriptions
    fns.push(fn);
  }
  for (const fn of fns) await fn({ x: 1 }, 'extra-arg-dropped');
  const channels = calls.map(c => c[0]);
  assert.deepEqual([...channels].sort(), [...IPC.CHANNELS].sort());
  assert.ok(calls.every(c => c.length <= 2), 'at most one payload argument crosses IPC');
  // no raw ipcRenderer, send or invoke exposed
  const flat = JSON.stringify(Object.fromEntries(Object.entries(api).map(([g, o]) => [g, Object.keys(o)])));
  assert.doesNotMatch(flat, /ipcRenderer|invoke|"send"/);
  assert.equal(typeof api.run.onProgress, 'function');
});

test('preload unwraps Electron error prefixes so pages see "Not built yet"', async () => {
  const { api } = loadPreload(async ch => { throw new Error(`Error invoking remote method '${ch}': Error: Not built yet`); });
  await assert.rejects(api.report.issue({}), err => err.message === 'Not built yet');
});

test('contracts.md documents every channel', () => {
  const doc = fs.readFileSync(path.join(ROOT, 'docs/build/contracts.md'), 'utf8');
  for (const ch of [...IPC.CHANNELS, ...IPC.EVENTS]) assert.ok(doc.includes(`\`${ch}\``), `${ch} missing from contracts.md`);
});

test('envs:list pages through v1All (mocked fetch): 3 pages, hidden ones dropped, sorted by name', async () => {
  const f = await loadMain();
  const calls = [];
  global.fetch = envServer(1037, { calls });
  await f.invoke('conn:saveKey', KEY);            // proves the key with one environments() pull, then stores it
  calls.length = 0;
  const r = await f.invoke('envs:list');
  assert.equal(calls.length, 3, 'pages 0, 1 and 2 of 500');
  assert.deepEqual(calls.map(u => new URL(u).searchParams.get('page')), ['0', '1', '2']);
  assert.ok(calls.every(u => u.startsWith('https://us1.app.liongard.com/api/v1/environments?')));
  assert.equal(r.items.length, 1037 - Math.floor(1037 / 10));
  assert.deepEqual(r.truncated, []);
  assert.deepEqual(Object.keys(r.items[0]).sort(), ['ID', 'Name']);
  const names = r.items.map(e => e.Name);
  assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b)));
  f.restoreEnv();
});

test('envs:list says "truncated" when the 40-page limit cuts the list off', async () => {
  const f = await loadMain();
  global.fetch = envServer(5);
  await f.invoke('conn:saveKey', KEY);
  global.fetch = envServer(500 * 41);
  const r = await f.invoke('envs:list');
  assert.equal(r.items.length, 500 * 40 - 2000);
  assert.equal(r.truncated.length, 1);
  assert.match(r.truncated[0], /environments \(first 20000\)/);
  f.restoreEnv();
});

test('envs:list with no key fails with a plain message', async () => {
  const f = await loadMain();
  await assert.rejects(f.invoke('envs:list'), /No API key saved yet/);
  f.restoreEnv();
});

test('env:select validates and pins the client in main', async () => {
  const f = await loadMain();
  for (const bad of [null, {}, { ID: -1 }, { ID: 'x' }, { ID: 1.5 }, { ID: 2e9 }]) await assert.rejects(f.invoke('env:select', bad), /Bad request/);
  const env = await f.invoke('env:select', { ID: '42', Name: 'N'.repeat(500) });
  assert.equal(env.ID, 42);
  assert.equal(env.Name.length, 200);
  const s = await f.invoke('settings:get');
  assert.deepEqual(s.env, env);
  assert.equal(s.ready, false, 'not ready without a key');
  f.restoreEnv();
});

test('conn:saveKey validates input before calling Liongard', async () => {
  const f = await loadMain();
  let called = 0;
  global.fetch = async () => { called++; return res(200, []); };
  await assert.rejects(f.invoke('conn:saveKey', { ...KEY, instance: 'us1.evil.com/x' }), /Instance should look like/);
  await assert.rejects(f.invoke('conn:saveKey', { ...KEY, accessKey: '' }), /Access key is missing|Enter both/);
  await assert.rejects(f.invoke('conn:saveKey', { ...KEY, accessSecret: 'a b' }), /spaces/);
  await assert.rejects(f.invoke('conn:saveKey', 'not an object'), /Bad request/);
  assert.equal(called, 0);
  f.restoreEnv();
});

test('conn:test re-tests the saved key and records lastTest; conn:clearKey forgets everything', async () => {
  const f = await loadMain();
  global.fetch = envServer(12);
  await f.invoke('conn:saveKey', KEY);
  await f.invoke('env:select', { ID: 7, Name: 'Northwind' });
  const t = await f.invoke('conn:test');
  assert.equal(t.environments, 11);
  let s = await f.invoke('settings:get');
  assert.equal(s.ready, true);
  assert.equal(s.instance, 'us1');
  fs.writeFileSync(path.join(f.app.paths.userData, 'datakey.bin'), 'x');
  await f.invoke('conn:clearKey');
  s = await f.invoke('settings:get');
  assert.equal(s.hasKey, false);
  assert.equal(s.env, null);
  assert.equal(fs.existsSync(path.join(f.app.paths.userData, 'credentials.bin')), false);
  assert.equal(fs.existsSync(path.join(f.app.paths.userData, 'datakey.bin')), false);
  f.restoreEnv();
});

test('a new instance forgets the chosen client', async () => {
  const f = await loadMain();
  global.fetch = envServer(3);
  await f.invoke('conn:saveKey', KEY);
  await f.invoke('env:select', { ID: 7, Name: 'Northwind' });
  await f.invoke('conn:saveKey', { ...KEY, instance: 'eu1' });
  const s = await f.invoke('settings:get');
  assert.equal(s.instance, 'eu1');
  assert.equal(s.env, null);
  f.restoreEnv();
});

test('validate.externalUrl: exact https hosts only', () => {
  for (const ok of ['https://docs.liongard.com/docs/x', 'https://us1.app.liongard.com/#/env/4', 'https://www.ncsc.gov.uk/cyberessentials']) assert.equal(V.externalUrl(ok), true, ok);
  for (const no of ['http://docs.liongard.com/', 'https://docs.liongard.com.evil.com/', 'https://evil.com/docs.liongard.com/',
    'https://user:pw@docs.liongard.com/', 'https://docs.liongard.com:8443/', 'javascript:alert(1)', 'file:///etc/passwd', 'not a url', 'https://a.b.app.liongard.com.evil/']) {
    assert.equal(V.externalUrl(no), false, no);
  }
});
