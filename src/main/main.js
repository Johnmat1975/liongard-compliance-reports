// Electron main process: wiring only (lifecycle, window, permissions, single instance, IPC loading).
// Main owns the API key, talks to Liongard and builds every report; the renderer only gets results.
// IPC handlers live in ./ipc/*.js: each exports register(handle, ctx). ctx is documented in docs/build/contracts.md.
const { app, BrowserWindow, ipcMain, safeStorage, shell, session, Menu } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { createSettings } = require('./settings-store');
const { createStore } = require('./store');
const { LiongardApi } = require('./engine/api');
const IPC = require('./ipc/handle');
const V = require('./ipc/validate');
const { createJobs } = require('./ipc/conn');
const { createCreds, createApiFactory } = require('./secure/creds');
const ABOUT = require('./ipc/about');

// QA hooks (LGCR_SNAPSHOT, LGCR_PAGE, LGCR_EVAL, LGCR_SIZE, LGCR_USERDATA, LGCR_SYNTH) only work in development,
// never in an installed copy: qa() returns undefined when packaged.
const qa = n => (app.isPackaged ? undefined : process.env[n]);
// Dev runs keep their own settings folder; QA runs can use an isolated profile.
if (!app.isPackaged) app.setName('liongard-compliance-reports');
if (qa('LGCR_USERDATA')) app.setPath('userData', path.resolve(qa('LGCR_USERDATA')));
app.enableSandbox();   // every renderer, including later print windows, runs sandboxed

const RENDERER = path.join(__dirname, '../renderer');
let win = null;

// A safeStorage stand-in for dev QA runs only (synthetic data): AES-256-GCM under a key derived from the QA folder's
// path, so runs that share a throwaway folder can read each other's files. Never used for real data.
function qaVault(dir) {
  const c = require('crypto'), k = c.createHash('sha256').update(`lgcr-qa-vault:${dir}`).digest();
  return {
    isEncryptionAvailable: () => true,
    encryptString: t => { const iv = c.randomBytes(12), x = c.createCipheriv('aes-256-gcm', k, iv); const b = Buffer.concat([x.update(String(t), 'utf8'), x.final()]); return Buffer.concat([iv, x.getAuthTag(), b]); },
    decryptString: b => { const d = c.createDecipheriv('aes-256-gcm', k, b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); },
  };
}

// The shared context every IPC module gets. Settings live in settings.json via the atomic .bak store.
function buildCtx() {
  const dir = app.getPath('userData');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const store = createStore(dir);
  // Dev-only QA runs (synthetic data in a throwaway LGCR_USERDATA folder) use an in-memory vault, so screenshots never
  // touch the Keychain (each Electron update otherwise re-asks for the login password). qa() is undefined when packaged.
  const vault = qa('LGCR_SYNTH') && qa('LGCR_USERDATA') ? qaVault(dir) : safeStorage;
  const SET = createSettings(store);   // the client's name is sealed, not in plain settings.json (review 2026-12-09 F5)
  const hooks = new Map();
  const ctx = {
    app, store, qa,
    now: () => new Date(),                                   // the one clock main hands out (tests inject their own)
    userFile: n => store.file(n),
    settings: SET.settings,
    saveSettings: SET.saveSettings,
    sealPin: SET.sealPin,
    creds: createCreds({ safeStorage: vault, store }),
    safeStorage: vault,
    jobs: createJobs(),
    on: (ev, fn) => { hooks.set(ev, [...(hooks.get(ev) || []), fn]); },
    emit: async (ev, arg) => { for (const fn of hooks.get(ev) || []) await fn(arg); },
    send: (ch, payload) => { if (IPC.EVENTS.includes(ch) && win && !win.isDestroyed()) win.webContents.send(ch, payload); },
  };
  ctx.api = createApiFactory({ app, qa, creds: ctx.creds, settings: ctx.settings, LiongardApi });
  return ctx;
}

// Register every ./ipc/*.js module that exports register(handle, ctx), then fill the rest with "Not built yet".
function loadIpc(ctx) {
  const handle = IPC.createHandle({ ipcMain, scrub: s => ctx.creds.redact(s) });
  const dir = path.join(__dirname, 'ipc');
  for (const f of fs.readdirSync(dir).filter(n => n.endsWith('.js')).sort()) {
    const mod = require(path.join(dir, f));
    if (typeof mod.register === 'function') mod.register(handle, ctx);
  }
  IPC.fillGaps(handle);
  return handle;
}

// Only allow-listed https sites open in the default browser (validate.externalUrl).
function openExternal(url) { if (V.externalUrl(url)) shell.openExternal(url); }

// The app needs no camera, microphone, location, notifications, clipboard or devices: refuse every permission.
// The renderer never talks to the network itself (main fetches with Node), so web requests from pages are cancelled.
function harden(ses) {
  ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
  if (ses.setDevicePermissionHandler) ses.setDevicePermissionHandler(() => false);
  ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (_d, cb) => cb({ cancel: true }));
}

// Every web contents (window, iframe host, later the print window): no pop-ups, no navigation off our pages, no webviews.
app.on('web-contents-created', (_e, wc) => {
  wc.setWindowOpenHandler(({ url }) => { openExternal(url); return { action: 'deny' }; });
  const stay = (ev, url) => { if (!String(url).startsWith(IPC.OWN)) { ev.preventDefault(); openExternal(url); } };
  wc.on('will-navigate', stay);
  wc.on('will-redirect', stay);
  wc.on('will-attach-webview', ev => ev.preventDefault());
});

// A page inside src/renderer only (LGCR_PAGE can't point outside it).
function pageFile(name) {
  const f = path.resolve(RENDERER, name);
  if (!f.startsWith(RENDERER + path.sep)) throw new Error('LGCR_PAGE must name a file inside src/renderer.');
  return f;
}

function createWindow() {
  const w = new BrowserWindow({
    width: 1320, height: 900, minWidth: 1024, minHeight: 680, backgroundColor: '#0B1F3A', title: 'Liongard Compliance Reports',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false,
      webSecurity: true, webviewTag: false, navigateOnDragDrop: false, spellcheck: false,
    },
  });
  const [page, search] = (qa('LGCR_PAGE') || 'index.html').split('?');
  w.loadFile(pageFile(page), search ? { search } : {});
  return w;
}

// Headless screenshot for QA: LGCR_SNAPSHOT=/out.png [LGCR_PAGE=index.html?x] [LGCR_SIZE=1440x900] [LGCR_EVAL=js] npx electron .
function snapshot(w) {
  const size = qa('LGCR_SIZE');
  if (size && /^\d+x\d+$/.test(size)) { const [x, y] = size.split('x').map(Number); w.setContentSize(x, y); }
  // UI review U5: wait until the screen says it is ready (body[data-ready="1"], and a builder preview pane's
  // data-pv-state "ready", "empty" or "error") for up to 15 s, instead of a fixed second; a timeout fails loudly.
  const READY = `(() => { const b = document.body; if (!b || b.dataset.ready !== '1') return false;
    const pv = document.querySelector('[data-pv-state]'); return !pv || ['ready', 'error', 'empty'].includes(pv.dataset.pvState); })()`;
  const waitReady = async () => {
    for (const t0 = Date.now(); Date.now() - t0 < 15000;) {
      try { if (await w.webContents.executeJavaScript(READY)) return; } catch {}
      await new Promise(r => setTimeout(r, 150));
    }
    console.error('SNAPSHOT not ready after 15 s (body[data-ready] / preview data-pv-state); capturing anyway.');
    process.exitCode = 2;
  };
  w.webContents.once('did-finish-load', () => setTimeout(async () => {
    try {
      await waitReady();
      await new Promise(r => setTimeout(r, 250));   // one more paint (fonts, iframe layout)
      if (qa('LGCR_EVAL')) {
        console.log('EVAL', JSON.stringify(await w.webContents.executeJavaScript(qa('LGCR_EVAL'))));
        await new Promise(r => setTimeout(r, 500));   // let the page paint what the QA step opened
      }
      fs.writeFileSync(qa('LGCR_SNAPSHOT'), (await w.webContents.capturePage()).toPNG());
    } catch (err) { console.error('SNAPSHOT', err.message); }
    app.quit();
  }, 300));
}

// One copy at a time, so an old window never keeps running stale code. QA snapshots run separately.
const primary = !!qa('LGCR_SNAPSHOT') || app.requestSingleInstanceLock();
if (!primary) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(() => {
    harden(session.defaultSession);
    const ctx = buildCtx();
    loadIpc(ctx);
    win = createWindow();
    // App menu with our own About (4 Dec 2026): it opens the About screen in the window instead of the bare default box.
    Menu.setApplicationMenu(Menu.buildFromTemplate(ABOUT.menuTemplate({
      isMac: process.platform === 'darwin', packaged: app.isPackaged,
      showAbout: () => { if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.focus(); ctx.send('app:show', { screen: 'about' }); } },
      openReleaseNotes: () => shell.openExternal(ABOUT.viewOf(ctx).releaseNotes),
    })));
    if (qa('LGCR_SNAPSHOT')) snapshot(win);
  });
  app.on('window-all-closed', () => app.quit());
}

module.exports = { harden, pageFile, openExternal };   // for tests only
