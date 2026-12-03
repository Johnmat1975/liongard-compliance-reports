// jsdom harness for the renderer screens (WP11). Loads src/renderer/index.html, gives it a fake window.lgcr (the
// preload surface), evaluates the screen scripts in the page and starts the shell. Synthetic data only.
// The fake answers through the REAL main-side handlers where that is cheap (profile:recommend, run:* via the WP4
// runner with the synthetic client), so the screens are tested against the shapes main really returns.
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');
const { createStore } = require('../../src/main/store');
const loader = require('../../src/main/report/loader');
const PROFILE = require('../../src/main/ipc/profile');
const { createRunner } = require('../../src/main/ipc/run');
const { createJobs } = require('../../src/main/ipc/conn');
const { createSynthApi, CLIENTS } = require('./synth-api');
const { tempDir } = require('./fake-electron');
const I18N = require('../../src/main/report/i18n');
const LANG = require('../../src/main/client-language');

const ROOT = path.join(__dirname, '../..');
const R = f => path.join(ROOT, 'src/renderer', f);
const SCRIPTS = [...fs.readFileSync(R('index.html'), 'utf8').matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]);
const NOW = new Date('2026-11-30T10:00:00.000Z');
const ENVS = CLIENTS.map(c => ({ ID: c.ID, Name: c.Name })).sort((a, b) => a.Name.localeCompare(b.Name));

// jsdom's console, minus its "not implemented" notes (axe-core probes canvas); real page errors still surface.
function quiet() {
  const vc = new VirtualConsole();
  vc.on('error', e => { if (!/Not implemented/.test(String(e && e.message || e))) console.error(e); });
  vc.on('jsdomError', e => { if (!/Not implemented/.test(String(e && e.message || e))) console.error(e); });
  return vc;
}
const tick = (ms = 0) => new Promise(r => setTimeout(r, ms));

// boot(opts) → { w, doc, App, lgcr, calls, ctx, settle() }
//   opts.settings   overrides for settings:get (default: synthetic, key present, no client)
//   opts.envs       envs:list answer, or an Error to throw
//   opts.profile    profile:get answer, opts.reports report:list items, opts.info data:info answer
//   opts.search     '?screen=…' for the start screen
async function boot(opts = {}) {
  const calls = [];
  // Payloads are copied into this realm (jsdom objects have their own prototypes, which deepStrictEqual compares).
  const log = (name, payload) => calls.push({ name, payload: payload === undefined ? undefined : JSON.parse(JSON.stringify(payload)) });
  const settings = { instance: 'synth', env: null, hasKey: true, ready: false, encryption: true, synth: true, lastTest: null, warnings: [], version: '0.1.0', packaged: false, ...(opts.settings || {}) };

  // A main-side ctx for the real handlers (profile, run). Store in a temp folder; no cipher (plain JSON is fine here).
  const store = createStore(tempDir());
  const events = new Set();
  const ctx = {
    store, now: () => NOW, packs: () => loader.loadDefault(), jobs: createJobs({ waitMs: 2000, tickMs: 5 }),
    settings: () => ({ instance: settings.instance, env: settings.env }),
    app: { getVersion: () => '0.1.0' },
    creds: { redact: s => String(s) },
    send: (_ch, p) => { for (const fn of events) fn(JSON.parse(JSON.stringify(p))); },
  };
  ctx.api = Object.assign(() => createSynthApi({ now: NOW }), { synth: () => true });
  const runner = opts.runner || createRunner(ctx);

  const fail = v => (v instanceof Error ? Promise.reject(v) : Promise.resolve(v));
  const saved = { choices: opts.choices || null };
  const clone = v => JSON.parse(JSON.stringify(v));
  const lgcr = {
    conn: {
      settings: async () => { log('settings:get'); return clone({ ...settings, ready: settings.hasKey && !!settings.env }); },
      saveKey: async p => { log('conn:saveKey', p); if (opts.saveKey instanceof Error) throw opts.saveKey; settings.hasKey = true; settings.instance = p.instance; return { environments: 3 }; },
      test: async () => { log('conn:test'); return { at: NOW.toISOString(), environments: 3 }; },
      clearKey: async () => { log('conn:clearKey'); settings.hasKey = false; settings.env = null; return { ok: true }; },
    },
    env: {
      list: async () => { log('envs:list'); return fail(opts.envs instanceof Error ? opts.envs : clone(opts.envs || { items: ENVS, truncated: [] })); },
      select: async e => { log('env:select', e); settings.env = { ID: e.ID, Name: e.Name }; return settings.env; },
    },
    profile: {
      // UI screen-fixes (U3): profile:save { choices } keeps the wizard's choices; profile:get returns them.
      // Must-fix language-picker: the language fields main's profile:get adds (real catalogue and resolver), unless the
      // test's opts.profile already gives them; profile:save { language } is remembered like the choices.
      get: async p => {
        log('profile:get', p);
        const r = { ...(opts.profile || { envId: settings.env && settings.env.ID, profile: null, updatedAt: null, readOnly: false, mismatch: false }) };
        if (saved.language !== undefined) r.language = saved.language;
        const lang = { languages: I18N.catalogue(), countryLanguages: LANG.countryLanguages(), brandLanguage: null, brandRegion: null,
          reportLanguage: LANG.resolve({ saved: r.language, countries: r.profile && r.profile.countries }) };
        const out = { ...lang, ...r, language: r.language || null };
        return clone(saved.choices ? { ...out, choices: saved.choices } : out);
      },
      save: async p => {
        log('profile:save', p);
        if (opts.profileSave instanceof Error) throw opts.profileSave;
        if (p.choices && p.profile === undefined) { saved.choices = p.choices; return clone({ envId: settings.env.ID, choices: p.choices }); }
        if (p.language !== undefined) saved.language = p.language;
        if (p.profile === undefined) return clone({ envId: settings.env.ID, language: p.language });
        return clone({ envId: settings.env.ID, profile: p.profile, updatedAt: NOW.toISOString() });
      },
      recommend: async p => { log('profile:recommend', p); return clone(PROFILE.handlers.recommend(p, ctx)); },
      coverage: async p => { log('profile:coverage', p); return clone(PROFILE.handlers.coverage(p, ctx)); },
    },
    run: {
      start: async p => { log('run:start', p); return clone(runner.start(p)); },
      cancel: async p => { log('run:cancel', p); return clone(runner.cancel(p)); },
      status: async () => { log('run:status'); return clone(runner.status()); },
      onProgress: fn => { events.add(fn); return () => events.delete(fn); },
    },
    report: {
      list: async p => { log('report:list', p); return clone({ items: (p && p.scope === 'all' && opts.allReports) || opts.reports || [] }); },
      create: async p => { log('report:create', p); if (opts.create instanceof Error) throw opts.create; return clone({ draft: { id: 'rep-00000001', frameworks: p.frameworks } }); },
      ...(opts.open ? { open: async p => { log('report:open', p); if (opts.open instanceof Error) throw opts.open; return clone(opts.open); } } : {}),
    },
    data: {
      info: async () => { log('data:info'); return clone(opts.info || { encryption: true, keyPresent: true, retentionMonths: 24, neverIssuedDays: 30, clients: [], lastPurge: null }); },
      retention: async p => { log('data:retention', p); return { retentionMonths: p.months, removed: p.dryRun ? 2 : 2, unreadable: 0, ...(p.dryRun ? { dryRun: true } : {}) }; },
      deleteClient: async p => { log('data:deleteClient', p); return { removed: 4 }; },
      deleteAll: async p => { log('data:deleteAll', p); return { removed: 9 }; },
    },
  };

  const dom = new JSDOM(fs.readFileSync(R('index.html'), 'utf8'), { url: `file://${R('index.html')}${opts.search || ''}`, runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: quiet() });
  const w = dom.window;
  w.LGCR_NO_AUTOSTART = true;
  w.lgcr = lgcr;
  for (const s of SCRIPTS) w.eval(fs.readFileSync(R(s), 'utf8'));
  await w.App.start();
  const settle = async (n = 6) => { for (let i = 0; i < n; i++) await tick(5); };
  await settle();
  return { w, doc: w.document, App: w.App, lgcr, calls, ctx, settings, runner, settle, close: () => w.close() };
}

// Text of the current view, whitespace collapsed.
const viewText = doc => doc.getElementById('view').textContent.replace(/\s+/g, ' ');
const buttonNamed = (doc, re) => [...doc.querySelectorAll('button')].find(b => re.test((b.getAttribute('aria-label') || b.textContent).trim()));

module.exports = { boot, viewText, buttonNamed, tick, ENVS, NOW, SCRIPTS };
