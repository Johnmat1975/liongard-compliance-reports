// Narrow bridge: window.lgcr has one named function per IPC channel and nothing else. The pages can ask main for
// results, never for the key, for Node, or for ipcRenderer itself. Runs sandboxed, so it can only require 'electron'
// and must list the channels inline: keep in step with src/main/ipc/handle.js CHANNELS (test/ipc.test.js checks).
// Every function takes at most one plain payload object. Channels no WP has built yet reject with "Not built yet".
const { contextBridge, ipcRenderer } = require('electron');

// Electron wraps handler errors as "Error invoking remote method 'x': Error: <message>"; show only <message>.
const clean = err => {
  const msg = String((err && err.message) || err).replace(/^Error invoking remote method '[^']*': (?:[A-Za-z]*Error: )?/, '');
  return Promise.reject(new Error(msg));
};
const call = channel => payload => ipcRenderer.invoke(channel, payload).catch(clean);
const none = channel => () => ipcRenderer.invoke(channel).catch(clean);
// Subscribe to a main → renderer event; returns an unsubscribe function. The event object never reaches the page.
const on = channel => fn => { const h = (_e, p) => fn(p); ipcRenderer.on(channel, h); return () => ipcRenderer.removeListener(channel, h); };

contextBridge.exposeInMainWorld('lgcr', {
  conn: {
    settings: none('settings:get'),          // → { instance, env, hasKey, ready, encryption, synth, lastTest, warnings, version, packaged }
    saveKey: call('conn:saveKey'),           // { instance, accessKey, accessSecret } → { environments }
    test: none('conn:test'),                 // → { at, environments }
    clearKey: none('conn:clearKey'),         // → { ok }
  },
  env: {
    list: none('envs:list'),                 // → { items: [{ ID, Name }], truncated }
    select: call('env:select'),              // { ID, Name } → { ID, Name }
  },
  profile: {
    get: call('profile:get'),
    save: call('profile:save'),
    recommend: call('profile:recommend'),
    coverage: call('profile:coverage'),
  },
  run: {
    start: call('run:start'),
    cancel: call('run:cancel'),
    status: call('run:status'),
    onProgress: on('run:progress'),
  },
  report: {
    list: call('report:list'),
    create: call('report:create'),
    open: call('report:open'),
    save: call('report:save'),
    preview: call('report:preview'),
    preflight: call('report:preflight'),
    issue: call('report:issue'),
    correct: call('report:correct'),         // { reportId, reason } → draft v n+1 superseding the issued one (WP10)
    runAgain: call('report:runAgain'),
    diff: call('report:diff'),
    delete: call('report:delete'),
  },
  brand: {
    get: call('brand:get'),                  // { color? } → BrandView (with color: live ratios for it, nothing saved) (WP13)
    save: call('brand:save'),                // partial brand → BrandView
    pickLogo: call('brand:pickLogo'),        // { target: 'msp'|'client' } → BrandView + { canceled }; main opens the dialog
  },
  export: {
    pdf: call('export:pdf'),
    html: call('export:html'),
    csv: call('export:csv'),
  },
  data: {
    info: none('data:info'),
    retention: call('data:retention'),
    deleteClient: call('data:deleteClient'),
    deleteAll: call('data:deleteAll'),
  },
  exclusions: {
    get: none('exclusions:get'),             // → ExclusionsView (L22)
    save: call('exclusions:save'),           // { items: [{ name, reason, note? }] } → ExclusionsView
  },
  annex: {
    status: call('annex:status'),            // { reportId, version? } → { available, reason, message, frameworks, rows, names } (ipc/annex.js)
    export: call('annex:export'),            // { reportId, version?, format, pageSize?, confirmNames } → Saved | null
  },
  drift: {
    get: call('drift:get'),                  // { baseline? } → DriftView (ipc/drift.js)
    export: call('drift:export'),            // { baseline?, format, edition, pageSize?, language?, confirmNames? } → { file } | null
  },
  app: {
    about: none('app:about'),                // → AboutView (ipc/about.js): version, system, engine, packs, instance host
    copyDetails: none('app:copyDetails'),    // → { ok, text }: support details on the clipboard (no key, no client data)
    open: call('app:open'),                  // { target: 'releaseNotes'|'licences' } → { ok, message? }
    onShow: on('app:show'),                  // fn({ screen: 'about' }) when the app menu's About item is chosen
  },
});
