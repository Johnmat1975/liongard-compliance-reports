// IPC registration with an origin guard (lifted from Ops Portal main.js:49-53, made testable).
// Every channel the renderer can call goes through handle(): only the app's own pages, loaded from src/renderer/
// as file:// URLs in a top-level frame, may call the main process. A report preview iframe (about:srcdoc), a
// navigated-away page or a remote page is refused.
// Errors are passed through `scrub` before they leave main, so an API error can never carry the key to the renderer.
const path = require('node:path');
const { pathToFileURL } = require('node:url');

// The app's own pages: src/renderer/ as a file URL, with a trailing slash so "renderer-evil/" can't match.
const OWN = pathToFileURL(path.join(__dirname, '../../renderer')).href + '/';

// The whole v0.1 IPC surface (invoke channels). preload.js exposes one named function per channel; a channel no WP
// has implemented yet is registered by main.js with a handler that rejects "Not built yet".
// Keep in step with src/main/preload.js and docs/build/contracts.md (test/ipc.test.js checks all three agree).
const CHANNELS = [
  // conn (WP2): connection and app settings. settings:get never returns the key, only hasKey.
  'settings:get', 'conn:saveKey', 'conn:test', 'conn:clearKey',
  // env (WP2): the environments this key can see, and the client picked.
  'envs:list', 'env:select',
  // profile (WP5): client profile, framework recommendation and coverage preview.
  'profile:get', 'profile:save', 'profile:recommend', 'profile:coverage',
  // run (WP4): one pinned evidence pull at a time; progress arrives on the run:progress event.
  'run:start', 'run:cancel', 'run:status',
  // report (WP8/WP10): drafts, preview, pre-flight, issue, run again, change set.
  'report:list', 'report:create', 'report:open', 'report:save', 'report:preview', 'report:preflight',
  'report:issue', 'report:correct', 'report:runAgain', 'report:diff', 'report:delete',
  // brand (WP13): MSP branding; the logo is chosen with a dialog in main and re-encoded there.
  'brand:get', 'brand:save', 'brand:pickLogo',
  // export (WP10): main builds the content and asks for the save path itself.
  'export:pdf', 'export:html', 'export:csv',
  // data (WP3): what is stored on this computer, retention, and deletion.
  'data:info', 'data:retention', 'data:deleteClient', 'data:deleteAll',
  // exclusions (live should-fix L22): accounts excluded from the MFA counts, per client.
  'exclusions:get', 'exclusions:save',
  // drift (3 Dec 2026): what changed since the last report, for the pinned client (ipc/drift.js).
  'drift:get', 'drift:export',
  // evidence annex (3 Dec 2026): every item each check evaluated, for the assessor (ipc/annex.js).
  'annex:status', 'annex:export',
  // about (4 Dec 2026): the About screen's details, "Copy details for support", release notes and licences (ipc/about.js).
  'app:about', 'app:copyDetails', 'app:open',
];
// Events main sends to the renderer (not invokable).
// app:show (4 Dec 2026): the app menu's About item asks the page to open the About screen.
const EVENTS = ['run:progress', 'app:show'];

// Is this IPC event from one of our own pages, in the top-level frame?
function fromOwnPage(e, own = OWN) {
  const f = e && e.senderFrame;
  if (!f || typeof f.url !== 'string' || !f.url.startsWith(own)) return false;
  return !f.parent;   // a child frame (e.g. a preview iframe) never talks to main
}

// createHandle({ ipcMain, own, scrub }) → handle(channel, fn). fn(payload, e) gets the first renderer argument only.
// handle.registered is the set of channels registered so far (main.js uses it to fill the "Not built yet" gaps).
function createHandle({ ipcMain, own = OWN, scrub = s => s }) {
  const registered = new Set();
  function handle(channel, fn) {
    if (!CHANNELS.includes(channel)) throw new Error(`IPC channel ${channel} is not in the v0.1 channel list (ipc/handle.js CHANNELS).`);
    if (registered.has(channel)) throw new Error(`IPC channel ${channel} is registered twice.`);
    registered.add(channel);
    ipcMain.handle(channel, async (e, payload) => {
      if (!fromOwnPage(e, own)) throw new Error('Blocked: request did not come from the app.');
      try { return await fn(payload, e); } catch (err) {
        throw new Error(scrub(String((err && err.message) || err)));   // message only: no stack, no key
      }
    });
  }
  handle.registered = registered;
  return handle;
}

// Give every channel nobody has implemented yet a handler that rejects with "Not built yet".
function fillGaps(handle) {
  for (const ch of CHANNELS) if (!handle.registered.has(ch)) handle(ch, () => { throw new Error('Not built yet'); });
}

module.exports = { OWN, CHANNELS, EVENTS, fromOwnPage, createHandle, fillGaps };
