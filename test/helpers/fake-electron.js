// A fake 'electron' module, so src/main/main.js and src/main/preload.js run under plain node --test.
// loadMain() injects it into the require cache, loads main.js fresh, waits for whenReady, and returns the fakes
// plus invoke(channel, payload, { url, parent }) to call an IPC handler the way a page would.
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const ROOT = path.join(__dirname, '../..');
const MAIN = path.join(ROOT, 'src/main/main.js');
const PRELOAD = path.join(ROOT, 'src/main/preload.js');
const OWN_PAGE = require('node:url').pathToFileURL(path.join(ROOT, 'src/renderer/index.html')).href;

function tempDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'lgcr-test-')); }

// Not real encryption: enough to prove the file is written through safeStorage and is not the plain JSON.
function fakeSafeStorage({ available = true, backend = 'keychain' } = {}) {
  return {
    isEncryptionAvailable: () => available,
    getSelectedStorageBackend: () => backend,
    encryptString: s => Buffer.from('ENC1' + Buffer.from(s, 'utf8').reverse().toString('base64')),
    decryptString: b => { const t = Buffer.from(b).toString(); if (!t.startsWith('ENC1')) throw new Error('bad'); return Buffer.from(t.slice(4), 'base64').reverse().toString('utf8'); },
  };
}

function fakeElectron({ isPackaged = false, userData = tempDir(), encryption = true, backend, lock = true } = {}) {
  const handlers = new Map(), appEvents = {}, windows = [], opened = [];
  const listeners = () => ({});
  const app = {
    isPackaged, name: 'electron', paths: { userData, temp: os.tmpdir() }, setPathCalls: [], sandboxed: false, quitCalled: false, lockRequested: false,
    setName(n) { this.name = n; }, getPath(k) { return this.paths[k]; }, setPath(k, v) { this.setPathCalls.push([k, v]); this.paths[k] = v; },
    enableSandbox() { this.sandboxed = true; }, requestSingleInstanceLock() { this.lockRequested = true; return lock; },
    quit() { this.quitCalled = true; }, on(ev, fn) { (appEvents[ev] = appEvents[ev] || []).push(fn); },
    whenReady() { return Promise.resolve(); }, getVersion() { return '0.1.0'; },
  };
  function makeWebContents() {
    const ev = listeners();
    return {
      ev, sent: [], openHandler: null,
      on(n, fn) { (ev[n] = ev[n] || []).push(fn); }, once(n, fn) { (ev[n] = ev[n] || []).push(fn); },
      send(ch, p) { this.sent.push([ch, p]); }, setWindowOpenHandler(fn) { this.openHandler = fn; },
      executeJavaScript: async () => null, capturePage: async () => ({ toPNG: () => Buffer.alloc(0) }),
    };
  }
  class BrowserWindow {
    constructor(opts) { this.opts = opts; this.webContents = makeWebContents(); this.loaded = null; windows.push(this);
      (appEvents['web-contents-created'] || []).forEach(fn => fn({}, this.webContents)); }
    loadFile(f, o) { this.loaded = { f, o }; return Promise.resolve(); }
    isDestroyed() { return false; } isMinimized() { return false; } restore() {} focus() {} setContentSize() {}
    static getAllWindows() { return windows; }
  }
  const ses = {
    permissionRequest: null, permissionCheck: null, devicePermission: null, beforeRequest: null,
    setPermissionRequestHandler(fn) { this.permissionRequest = fn; }, setPermissionCheckHandler(fn) { this.permissionCheck = fn; },
    setDevicePermissionHandler(fn) { this.devicePermission = fn; },
    webRequest: { onBeforeRequest(filter, fn) { ses.beforeRequest = { filter, fn }; } },
  };
  return {
    app, BrowserWindow, windows, appEvents, handlers, opened, makeWebContents,
    ipcMain: { handle(ch, fn) { if (handlers.has(ch)) throw new Error(`dup ${ch}`); handlers.set(ch, fn); } },
    safeStorage: fakeSafeStorage({ available: encryption, backend }),
    shell: { openExternal(u) { opened.push(u); } },
    session: { defaultSession: ses },
  };
}

function inject(fake) {
  const id = require.resolve('electron');
  require.cache[id] = { id, filename: id, loaded: true, exports: fake };
}

// Load main.js with a fresh fake electron. env: extra process.env values for this load (restored afterwards).
async function loadMain(opts = {}, env = {}) {
  const fake = fakeElectron(opts);
  inject(fake);
  const saved = {};
  for (const k of Object.keys(env)) { saved[k] = process.env[k]; process.env[k] = env[k]; }
  try {
    delete require.cache[MAIN];
    fake.main = require(MAIN);
    await new Promise(r => setImmediate(r));   // whenReady().then(...)
  } finally {
    // QA env vars are read at load and later (qa() is live), so keep them set until restore() is called.
    fake.restoreEnv = () => { for (const k of Object.keys(saved)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } };
  }
  fake.invoke = (channel, payload, { url = OWN_PAGE, parent = null, frame } = {}) => {
    const h = fake.handlers.get(channel);
    if (!h) throw new Error(`no handler for ${channel}`);
    const senderFrame = frame !== undefined ? frame : { url, parent };
    return h({ senderFrame }, payload);
  };
  return fake;
}

// Load preload.js with a fake contextBridge/ipcRenderer; returns { api, calls, ipcRenderer }.
function loadPreload(invokeImpl = async () => 'ok') {
  const exposed = {}, calls = [];
  const ipcRenderer = {
    invoke: (ch, ...args) => { calls.push([ch, ...args]); return invokeImpl(ch, ...args); },
    on() {}, removeListener() {},
  };
  inject({ contextBridge: { exposeInMainWorld: (k, v) => { exposed[k] = v; } }, ipcRenderer });
  delete require.cache[PRELOAD];
  require(PRELOAD);
  return { api: exposed.lgcr, exposed, calls, ipcRenderer };
}

// A fetch Response-like object.
function res(status, body, headers = {}) {
  return {
    status, ok: status >= 200 && status < 300,
    headers: { get: k => headers[k.toLowerCase()] ?? null },
    json: async () => body, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  };
}

module.exports = { ROOT, OWN_PAGE, tempDir, fakeSafeStorage, fakeElectron, loadMain, loadPreload, res };
