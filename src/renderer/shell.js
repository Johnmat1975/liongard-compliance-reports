// App shell (WP11): the top bar, the screen router, the lock (AC-01), focus handling, the live region, banners,
// confirm dialogs and the tiny DOM helper every screen uses. One page (index.html), many screens; each screen file
// calls App.register(id, def) and the shell draws it into <main>. Navigation is always App.go() from a real <button>,
// never a hash link (brief rule 6).
//
// Screen definition: App.register(id, { title, needs, step?, nav?, render(view, params, nav) → cleanup? })
//   nav:   which left-nav item is lit (aria-current="page") on this screen: 'new' | 'home' | 'drafts' | 'history' |
//          'brand' | 'settings' | null. Defaults to NAV_OF below, then to the screen id (UI review 2026-12-01 §2.2).
//   needs: 'none'   open with no key (Connect only)
//          'key'    needs a saved key (or the dev-only synthetic client)
//          'client' needs a key and a picked client; otherwise the client picker opens first and comes back here
//   render() may be async. It returns an optional cleanup function, run when the user leaves the screen
//   (S5 uses it to unsubscribe from run:progress). nav.alive() is false once the user has moved on, so a late IPC
//   answer never paints over the next screen.
//
// Safety: data from Liongard or the MSP only ever reaches the page as textContent (App.h never parses HTML).
// The renderer talks to main through window.lgcr only (preload); it never sees the key.
'use strict';

(function () {
  const doc = document;
  const ST = window.LGCR_STATUS;
  const $ = id => doc.getElementById(id);
  const THEME_KEY = 'lgcr-theme';
  const NAV_KEY = 'lgcr-nav';   // 'rail' when the user collapsed the left nav (a per-viewer convenience only)

  // ---------- DOM helper: h('button', { class, text, on: { click } }, ...children) ----------
  const BOOL_PROPS = new Set(['hidden', 'disabled', 'checked', 'required', 'readOnly', 'open', 'multiple', 'selected', 'indeterminate']);
  function h(tag, props, ...kids) {
    const el = doc.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = String(v);
      else if (k === 'on') for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn);
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (BOOL_PROPS.has(k)) el[k] = true;
      else if (k === 'value') el.value = String(v);
      else el.setAttribute(k, v === true ? '' : String(v));
    }
    return add(el, kids);
  }
  function add(el, kids) {
    for (const k of [kids].flat(Infinity)) {
      if (k == null || k === false || k === '') continue;
      el.append(typeof k === 'string' || typeof k === 'number' ? doc.createTextNode(String(k)) : k);
    }
    return el;
  }

  // ---------- Icons: static stroke paths (no data), drawn as inline SVG ----------
  const ICONS = {
    plus: ['M12 5v14', 'M5 12h14'],
    draft: ['M4 20h4l10-10-4-4L4 16z', 'M13.5 6.5l4 4'],
    history: ['M3 12a9 9 0 1 0 3-6.7', 'M3 4v4h4', 'M12 7v5l3 2'],
    drift: ['M3 17l5-5 4 4 8-8', 'M15 8h5v5'],
    brand: ['M12 3l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.3 6.8 19.1l1-5.8L3.5 9.2l5.9-.9z'],
    settings: ['M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3H9a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V9a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z'],
    chev: ['M9 6l6 6-6 6'],
    back: ['M15 6l-6 6 6 6'],
    lock: ['M6 11h12v10H6z', 'M8 11V8a4 4 0 0 1 8 0v3'],
    sun: ['M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z', 'M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4'],
    monitor: ['M3 4h18v12H3z', 'M8 20h8'],
    moon: ['M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z'],
    client: ['M4 21V5l8-3 8 3v16', 'M9 21v-5h6v5', 'M8 8h.01M12 8h.01M16 8h.01M8 12h.01M12 12h.01M16 12h.01'],
    info: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', 'M12 16v-5', 'M12 8h.01'],
    warn: ['M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z', 'M12 9v4', 'M12 17h.01'],
    error: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', 'M15 9l-6 6M9 9l6 6'],
    check: ['M20 6L9 17l-5-5'],
    home: ['M3 11l9-8 9 8', 'M5 10v10h14V10', 'M10 20v-6h4v6'],
    menu: ['M4 6h16', 'M4 12h16', 'M4 18h16'],
    chevDown: ['M6 9l6 6 6-6'],
    // About tiles (UI review 2026-12-09 F4: SVG icons, not Unicode glyphs)
    user: ['M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2', 'M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z'],
    file: ['M14 3H6v18h12V7z', 'M14 3v4h4', 'M9 13h6', 'M9 17h6'],
    search: ['M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z', 'M21 21l-5-5'],
    hash: ['M4 9h16', 'M4 15h16', 'M10 3L8 21', 'M16 3l-2 18'],
  };
  function icon(name, cls) {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = doc.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    svg.setAttribute('class', `app-ic${cls ? ` ${cls}` : ''}`);
    for (const d of ICONS[name] || []) { const p = doc.createElementNS(NS, 'path'); p.setAttribute('d', d); svg.append(p); }
    return svg;
  }

  // ---------- Small building blocks screens share ----------
  const errorText = err => String((err && err.message) || err || 'Something went wrong.');

  // A banner: kind 'info' | 'warn' | 'error' | 'ok'. role=alert only for errors the user just caused (opts.alert).
  function banner(kind, title, body, actions) {
    return h('div', { class: `app-banner app-banner--${kind}`, role: kind === 'error' ? 'alert' : null },
      icon(kind === 'ok' ? 'check' : kind === 'info' ? 'info' : kind === 'warn' ? 'warn' : 'error', 'app-banner-ic'),
      h('div', { class: 'app-banner-b' }, title ? h('p', { class: 'app-banner-t', text: title }) : null, body ? [body].flat().map(t => (typeof t === 'string' ? h('p', { text: t }) : t)) : null,
        actions && actions.length ? h('div', { class: 'app-actions' }, actions) : null));
  }
  function btn(label, onClick, { kind = 'secondary', icon: ic, type = 'button', id, disabled, describedby, cls } = {}) {
    return h('button', { type, id, class: `app-btn app-btn--${kind}${cls ? ` ${cls}` : ''}`, disabled, 'aria-describedby': describedby, on: onClick ? { click: onClick } : null },
      ic ? icon(ic) : null, h('span', { text: label }));
  }
  // The page header every screen starts with: one h1, an optional lead line, optional actions on the right.
  // Guide (3 Dec 2026): the screen's "What this screen does" panel (guide.js HELP) sits under the title and lead, inside
  // the header block, so every screen gets its help from one place and pageHead still returns one element.
  function pageHead(title, lead, actions) {
    const help = window.LGCR_GUIDE && doc.body.dataset.screen ? window.LGCR_GUIDE.helpFor(doc.body.dataset.screen) : null;
    return h('div', { class: 'app-head' },
      h('div', { class: 'app-head-t' }, h('h1', { id: 'screenTitle', tabindex: '-1', text: title }), lead ? h('p', { class: 'app-lead', text: lead }) : null, help),
      actions && actions.length ? h('div', { class: 'app-actions' }, actions) : null);
  }
  function loading(text) {
    return h('div', { class: 'app-loading', role: 'status' }, h('span', { class: 'app-spin', 'aria-hidden': 'true' }), h('span', { text: text || 'Loading…' }));
  }
  // Null-safe DOM filling: Element.append(null) would print "null", so screens use these instead.
  const fill = (el, ...kids) => { el.replaceChildren(); return add(el, kids); };
  const put = (el, ...kids) => add(el, kids);
  function card(...kids) { return h('section', { class: 'app-card' }, kids); }

  // The new-report spine (UX §2): Client → Profile → Frameworks → Evidence → Build. Done steps are buttons back.
  const STEPS = [
    { id: 'client', label: 'Client', screen: 'client', params: { purpose: 'new' } },
    { id: 'profile', label: 'Profile', screen: 'profile' },
    { id: 'frameworks', label: 'Frameworks', screen: 'frameworks' },
    { id: 'collect', label: 'Evidence', screen: 'collect' },
    { id: 'builder', label: 'Build', screen: null },
  ];
  // steps(currentId, { done }?): with `done` (the step ids the wizard's state says are finished, U3) a step before the
  // current one is marked done only if it is in that list; otherwise it shows "to do" and is still a button back.
  // Without `done`, every step before the current one counts as done (the v0.1 behaviour).
  function steps(currentId, opts) {
    const at = STEPS.findIndex(s => s.id === currentId);
    const done = opts && Array.isArray(opts.done) ? new Set(opts.done) : null;
    return h('nav', { class: 'app-steps', 'aria-label': 'New report steps' },
      h('ol', null, STEPS.map((s, i) => {
        const label = h('span', { class: 'app-steps-l' }, h('span', { class: 'app-steps-n', 'aria-hidden': 'true', text: String(i + 1) }), h('span', { text: s.label }));
        if (i === at) return h('li', { class: 'is-current', 'aria-current': 'step' }, label, h('span', { class: 'sr-only', text: ' (current step)' }));
        if (i < at && s.screen && (!done || done.has(s.id))) return h('li', { class: 'is-done' }, h('button', { type: 'button', class: 'app-steps-b', on: { click: () => go(s.screen, s.params || {}) } }, label, h('span', { class: 'sr-only', text: ' (done: go back)' })));
        if (i < at && s.screen) return h('li', { class: 'is-todo is-open' }, h('button', { type: 'button', class: 'app-steps-b', on: { click: () => go(s.screen, s.params || {}) } }, label, h('span', { class: 'app-steps-todo', text: 'to do' }), h('span', { class: 'sr-only', text: ': go back' })));
        return h('li', { class: 'is-todo' }, label);
      })));
  }

  // ---------- Live region: one polite status line, never moves focus ----------
  let liveTimer = null;
  function announce(text) {
    const el = $('live');
    if (!el) return;
    el.textContent = '';
    clearTimeout(liveTimer);
    liveTimer = setTimeout(() => { el.textContent = text; }, 30);   // re-set so the same text is read again
  }

  // ---------- Dialogs: native <dialog>, focus trapped by showModal, Esc closes, focus returns to the opener ----------
  // confirmDialog({ title, body: string|string[], confirm, danger, check }) → Promise<boolean>
  //   check: a sentence the user must tick before the confirm button works (for deletes that can't be undone).
  function confirmDialog({ title, body, confirm = 'Confirm', cancel = 'Cancel', danger = false, check = null }) {
    return new Promise(resolve => {
      const opener = doc.activeElement;
      const tid = `dlg-${Math.random().toString(36).slice(2, 8)}`;
      const okBtn = btn(confirm, null, { kind: danger ? 'danger' : 'primary' });
      const noBtn = btn(cancel, null, { kind: 'secondary' });
      const box = check ? h('input', { type: 'checkbox', id: `${tid}-c` }) : null;
      if (box) { okBtn.disabled = true; box.addEventListener('change', () => { okBtn.disabled = !box.checked; }); }
      const dlg = h('dialog', { class: 'app-dialog', 'aria-labelledby': `${tid}-t`, 'aria-describedby': `${tid}-b` },
        h('h2', { id: `${tid}-t`, text: title }),
        h('div', { id: `${tid}-b`, class: 'app-dialog-b' }, [body].flat().filter(Boolean).map(t => h('p', { text: t }))),
        box ? h('p', { class: 'app-check' }, box, h('label', { for: `${tid}-c`, text: check })) : null,
        h('div', { class: 'app-actions app-dialog-a' }, noBtn, okBtn));
      let answer = false;
      const finish = () => { dlg.remove(); if (opener && opener.isConnected && opener.focus) opener.focus(); resolve(answer); };
      okBtn.addEventListener('click', () => { answer = true; close(); });
      noBtn.addEventListener('click', () => close());
      const close = () => { if (typeof dlg.close === 'function' && dlg.open) dlg.close(); else finish(); };
      dlg.addEventListener('close', finish);
      dlg.addEventListener('cancel', () => { answer = false; });   // Esc
      doc.body.append(dlg);
      if (typeof dlg.showModal === 'function') { try { dlg.showModal(); } catch { dlg.setAttribute('open', ''); } } else dlg.setAttribute('open', '');
      noBtn.focus();   // the safe choice has focus first
    });
  }

  // ---------- Theme: Light / Match system / Dark, remembered per viewer (localStorage is a convenience only) ----------
  function themePref() { let t = null; try { t = localStorage.getItem(THEME_KEY); } catch {} return t === 'light' || t === 'dark' ? t : 'system'; }
  function setTheme(t) {
    const v = t === 'light' || t === 'dark' ? t : 'system';
    if (v === 'system') doc.documentElement.removeAttribute('data-theme'); else doc.documentElement.setAttribute('data-theme', v);
    try { if (v === 'system') localStorage.removeItem(THEME_KEY); else localStorage.setItem(THEME_KEY, v); } catch {}
    doc.querySelectorAll('[data-theme-choice]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.themeChoice === v)));
    return v;
  }
  // The three-way switch (used in the top bar and in Settings).
  function themeSwitch(label = 'Colour theme') {
    const cur = themePref();
    return h('div', { class: 'app-theme', role: 'group', 'aria-label': label },
      [['light', 'Light', 'sun'], ['system', 'Match system', 'monitor'], ['dark', 'Dark', 'moon']].map(([v, l, ic]) =>
        h('button', { type: 'button', class: 'app-theme-b', 'data-theme-choice': v, 'aria-pressed': String(cur === v), title: l, on: { click: () => { setTheme(v); announce(`Theme: ${l}.`); } } },
          icon(ic), h('span', { class: 'sr-only', text: l }))));
  }

  // ---------- Router ----------
  const screens = new Map();
  const back = [];
  let current = null, seq = 0, settings = null, lastEnvId;

  function register(id, def) { screens.set(id, def); }

  async function refresh() {
    settings = await window.lgcr.conn.settings();
    paintChrome();
    return settings;
  }
  const getSettings = () => settings;

  // AC-01 (UI part): with no key every screen except Connect is locked; a client-scoped screen opens the picker first.
  function gate(id, def, s, params) {
    if (!s.hasKey && def.needs !== 'none') return { id: 'connect', params: {} };
    if (def.needs === 'client' && !s.env) return { id: 'client', params: { purpose: 'pick', next: id, nextParams: params } };
    return null;
  }

  async function go(id, params = {}, opts = {}) {
    delete doc.body.dataset.ready;   // U5: QA captures wait for this to come back
    let s;
    // U5: a failed refresh keeps the last known settings, so the chrome never repaints as "no key".
    try { s = await refresh(); } catch (err) { s = settings || { hasKey: false }; }
    let def = screens.get(id) || screens.get('missing');
    const redirect = gate(id, def, s, params);
    if (redirect) { id = redirect.id; params = redirect.params; def = screens.get(id); }
    if (current && current.cleanup) { try { current.cleanup(); } catch {} }
    // U6: a different client clears the back stack and the wizard, so Back never lands on another client's screen.
    const envId = s.env ? s.env.ID : null;
    const switched = lastEnvId !== undefined && envId !== lastEnvId;
    if (envId != null && envId !== lastEnvId) remember(envId);
    lastEnvId = envId;
    if (switched) { back.length = 0; resetWizard(); }
    if (current && !switched && !opts.replace && !opts.back && current.id !== id) back.push({ id: current.id, params: current.params });
    if (back.length > 30) back.shift();
    const token = ++seq;
    current = { id, params, cleanup: null, token };
    const view = $('view');
    view.replaceChildren();
    doc.body.dataset.screen = id;
    const title = typeof def.title === 'function' ? def.title(params, s) : def.title;
    doc.title = `${title} · Liongard Compliance Reports`;
    closeDrawer(false);
    paintChrome();
    countDrafts(s, token);
    const nav = { token, alive: () => current && current.token === token, settings: s };
    try {
      const cleanup = await def.render(view, params || {}, nav);
      if (nav.alive()) current.cleanup = typeof cleanup === 'function' ? cleanup : null;
      else if (typeof cleanup === 'function') cleanup();
    } catch (err) {
      if (nav.alive()) view.replaceChildren(pageHead(title), banner('error', 'This screen couldn’t load.', errorText(err), [btn('Back to Home', () => go('home'))]));
    }
    if (nav.alive()) doc.body.dataset.ready = '1';
    if (nav.alive() && !opts.noFocus) focusTitle();
  }
  function focusTitle() {
    const t = $('view').querySelector('h1');
    if (t) { if (!t.hasAttribute('tabindex')) t.setAttribute('tabindex', '-1'); t.focus({ preventScroll: false }); }
  }
  function goBack(fallback = 'home') {
    const prev = back.pop();
    return prev ? go(prev.id, prev.params, { back: true }) : go(fallback, {}, { back: true });
  }
  const currentScreen = () => (current ? current.id : null);

  // ---------- The new-report wizard's choices (kept in memory for this session, per client) ----------
  let wizard = null;
  function wizardFor(envId) {
    if (!wizard || wizard.envId !== envId) wizard = { envId, frameworks: [], primary: null, recommended: [], reasons: {}, skip: false };
    return wizard;
  }
  const resetWizard = () => { wizard = null; };
  // U3 (screen-fixes): the wizard's choices persist per client through profile:save { choices } (encrypted in main),
  // so the Evidence step and a restarted app see what was chosen on Frameworks. loadWizard() seeds an empty wizard
  // from them once, and notes whether the profile step is done (a saved profile, or Skip).
  async function loadWizard(envId) {
    const wiz = wizardFor(envId);
    if (wiz.loaded) return wiz;
    try {
      const rec = (await window.lgcr.profile.get()) || {};
      const c = rec.choices;
      if (c && !wiz.frameworks.length && Array.isArray(c.frameworks) && c.frameworks.length) {
        Object.assign(wiz, { frameworks: c.frameworks.slice(), primary: c.primary || c.frameworks[0], recommended: (c.recommended || []).slice(), reasons: { ...(c.reasons || {}) },
          ...(c.layout ? { layout: c.layout } : {}) });   // must-fix one-report-per-framework
      }
      if (c && c.skip) wiz.skip = true;
      wiz.profileSaved = !!rec.profile;
      wiz.loaded = true;
    } catch {}
    return wiz;
  }
  async function saveWizard(envId) {
    const wiz = wizardFor(envId);
    try { await window.lgcr.profile.save({ choices: { frameworks: wiz.frameworks, primary: wiz.primary, recommended: wiz.recommended, reasons: wiz.reasons, skip: !!wiz.skip, ...(wiz.layout ? { layout: wiz.layout } : {}) } }); } catch {}
  }
  // The wizard steps its state says are done (for steps(id, { done })).
  const wizardDone = wiz => ['client', wiz && (wiz.profileSaved || wiz.skip) ? 'profile' : null, wiz && wiz.frameworks.length ? 'frameworks' : null].filter(Boolean);
  // U8 (screen-fixes): one client name everywhere: when a live env list shows the picked client under a new name,
  // pin it again with the live Liongard name, so the nav, subtitles and Settings all agree.
  async function syncClientName(items) {
    const s = settings || {};
    if (!s.env || !Array.isArray(items)) return false;
    const live = items.find(e => e && e.ID === s.env.ID);
    if (!live || !live.Name || live.Name === s.env.Name) return false;
    try { await window.lgcr.env.select({ ID: live.ID, Name: live.Name }); await refresh(); return true; } catch { return false; }
  }
  // U3: every "New report" starts here: a fresh wizard, then the client step.
  function newReport() { resetWizard(); return go('client', { purpose: 'new' }); }

  // ---------- Chrome: top bar and app-wide banners ----------
  function paintChrome() {
    const s = settings || { hasKey: false };
    doc.body.classList.toggle('is-firstrun', !s.hasKey);
    if ($('homeBtn')) $('homeBtn').disabled = !s.hasKey;
    if ($('synthFlag')) $('synthFlag').hidden = !s.synth;
    paintNav(s);
    const box = $('banners');
    if (!box) return;
    box.replaceChildren();
    // Encryption unavailable: connecting is allowed, saving isn't (Screens S0). Say it on every screen once connected.
    if (s.hasKey && s.encryption === false) {
      box.append(banner('warn', 'Reports can’t be saved on this computer.',
        'Secure storage (macOS Keychain or Windows DPAPI) isn’t available, so the app can read from Liongard but can’t keep a profile, a draft or a report here. Nothing is written in plain text.'));
    }
    // Damaged saved work: the store set the bad file aside (.corrupt) and restored the .bak (Screens S8, WP3).
    for (const w of (s.warnings || []).filter(w => !dismissed.has(w))) {
      const b = banner('warn', 'Saved work was repaired.', w, [btn('Dismiss', () => { dismissed.add(w); b.remove(); })]);
      box.append(b);
    }
  }
  const dismissed = new Set();

  // ---------- Left nav (UI review 2026-12-01 §2) ----------
  // Built once in wireChrome() from NAV, repainted only in paintChrome() (every go() and refresh()). Every item is a
  // real <button> that calls go() or newReport(), so gate() still locks what needs a key or a client. Focus is never
  // moved into the nav on navigation: focusTitle() still puts it on the new screen's h1.
  const NAV = [
    { group: 'reports', key: 'home', label: 'Home', icon: 'home', go: () => go('home') },
    { group: 'reports', key: 'drafts', label: 'Drafts', icon: 'draft', go: () => go('drafts') },
    { group: 'reports', key: 'history', label: 'Report history', icon: 'history', go: () => go('history') },
    { group: 'reports', key: 'drift', label: 'Drift report', icon: 'drift', go: () => go('drift') },
    { group: 'workspace', key: 'brand', label: 'Brand', icon: 'brand', go: () => go('brand') },
    { group: 'workspace', key: 'settings', label: 'Settings', icon: 'settings', go: () => go('settings') },
  ];
  const GROUPS = [['reports', 'Reports'], ['workspace', 'Workspace']];
  // Which item is lit for screens that aren't nav items themselves. A screen's own `nav` key wins over this.
  const NAV_OF = { builder: 'drafts', issue: 'drafts', version: 'history', compare: 'history', profile: 'new', frameworks: 'new', collect: 'new', connect: 'settings', missing: null };
  const WIZ_STEP = { profile: 2, frameworks: 3, collect: 4 };
  function navKeyOf(id, params) {
    if (id === 'client') return params && params.purpose === 'new' ? 'new' : null;
    const def = screens.get(id);
    if (def && def.nav !== undefined) return def.nav;
    if (Object.prototype.hasOwnProperty.call(NAV_OF, id)) return NAV_OF[id];
    return NAV.some(n => n.key === id) ? id : null;
  }
  const wizStep = (id, params) => (id === 'client' && params && params.purpose === 'new' ? 1 : WIZ_STEP[id] || 0);
  const initials = name => String(name || '').split(/[\s\-_.]+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('') || '?';

  // Recent clients: env IDs only, in memory for this session (names come from the live env list). Never localStorage:
  // client names are customer data and the app promises nothing is written in plain text.
  const recent = [];
  function remember(envId) { const i = recent.indexOf(envId); if (i >= 0) recent.splice(i, 1); recent.unshift(envId); recent.length = Math.min(recent.length, 5); }
  let envCache = null;   // the env list, read once per session when the switcher first opens

  const navEls = {};
  let draftCount = { envId: null, n: 0 };

  function navPref() { let v = null; try { v = localStorage.getItem(NAV_KEY); } catch {} return v === 'rail' ? 'rail' : 'full'; }
  function setNavPref(v) {
    doc.body.classList.toggle('nav-collapsed', v === 'rail');
    try { if (v === 'rail') localStorage.setItem(NAV_KEY, 'rail'); else localStorage.removeItem(NAV_KEY); } catch {}
    if (navEls.toggle) {
      navEls.toggle.setAttribute('aria-expanded', String(v !== 'rail'));
      navEls.toggleLabel.textContent = v === 'rail' ? 'Expand menu' : 'Collapse menu';
    }
  }

  function navItem(n) {
    const label = h('span', { class: 'app-nav-l', text: n.label });
    const b = h('button', { type: 'button', class: 'app-nav-b', 'data-nav': n.key, on: { click: () => n.go() } }, icon(n.icon), label);
    if (n.key === 'drafts') { navEls.draftsBadge = h('span', { class: 'app-nav-badge', 'aria-hidden': 'true', hidden: true }); b.append(navEls.draftsBadge); navEls.drafts = b; }
    return h('li', null, b);
  }

  function buildNav() {
    const nav = $('appNav');
    if (!nav) return;
    // Client switcher (§2.3): one switcher, at the top of the nav, opening a non-modal popover.
    navEls.clientName = h('span', { class: 'app-nav-client-n' });
    navEls.clientMeta = h('span', { class: 'app-nav-client-m' });
    navEls.clientInit = h('span', { class: 'app-nav-client-av', 'aria-hidden': 'true' });
    navEls.client = h('button', { type: 'button', id: 'navClient', class: 'app-nav-client', 'data-nav': 'client', 'aria-expanded': 'false', 'aria-controls': 'navClientPop', on: { click: togglePop } },
      icon('client', 'app-nav-client-ic'), navEls.clientInit,
      h('span', { class: 'app-nav-client-t' }, h('span', { class: 'app-nav-eyebrow', 'aria-hidden': 'true', text: 'Client' }), navEls.clientName, navEls.clientMeta),
      icon('chevDown', 'app-nav-client-chev'));
    navEls.pop = buildPop();
    // New report (§2.2): the primary job, a full-width blue button with the wizard's step badge.
    navEls.stepBadge = h('span', { class: 'app-nav-step', 'aria-hidden': 'true', hidden: true });
    navEls.stepSr = h('span', { class: 'sr-only' });
    navEls.newBtn = h('button', { type: 'button', id: 'navNew', class: 'app-nav-new', 'data-nav': 'new', on: { click: () => newReport() } },
      icon('plus'), h('span', { class: 'app-nav-l' }, 'New report', navEls.stepSr), navEls.stepBadge);
    const groups = GROUPS.map(([g, title]) => h('div', { class: `app-nav-g app-nav-g--${g}` },
      h('p', { class: 'app-nav-h', id: `navH-${g}`, text: title }),
      h('ul', { class: 'app-nav-list', 'aria-labelledby': `navH-${g}` }, NAV.filter(n => n.group === g).map(navItem))));
    navEls.toggleLabel = h('span', { class: 'app-nav-l' });
    navEls.toggle = h('button', { type: 'button', id: 'navToggle', class: 'app-nav-b app-nav-toggle', 'aria-controls': 'appNav', on: { click: () => setNavPref(doc.body.classList.contains('nav-collapsed') ? 'full' : 'rail') } },
      icon('back', 'app-nav-toggle-ic'), navEls.toggleLabel);
    nav.replaceChildren(
      h('div', { class: 'app-nav-top' }, h('div', { class: 'app-nav-cw' }, navEls.client, navEls.pop), navEls.newBtn),
      groups[0], groups[1], h('div', { class: 'app-nav-foot' }, navEls.toggle));
    setNavPref(navPref());

    // Rail tooltips are the item labels themselves (hover and focus). Esc hides them until the pointer or focus moves.
    nav.addEventListener('keydown', ev => {
      if (ev.key !== 'Escape') return;
      if (!navEls.pop.hidden) return;   // the popover handles its own Esc
      if (doc.body.classList.contains('nav-open')) { ev.preventDefault(); closeDrawer(true); return; }
      nav.classList.add('is-tips-off');
    });
    const tipsOn = () => nav.classList.remove('is-tips-off');
    nav.addEventListener('focusin', tipsOn);
    nav.addEventListener('mouseover', tipsOn);

    // Narrow windows (< 1180px) force the rail; ≤ 900px CSS px (high zoom) turns the nav into a drawer behind Menu.
    if (typeof window.matchMedia === 'function') {
      const mq = window.matchMedia('(max-width: 1179px)');
      const apply = () => doc.body.classList.toggle('nav-narrow', mq.matches);
      apply();
      if (mq.addEventListener) mq.addEventListener('change', apply);
      const tiny = window.matchMedia('(max-width: 900px)');
      if (tiny.addEventListener) tiny.addEventListener('change', () => { if (!tiny.matches) closeDrawer(false); });
    }
    const menu = $('navMenuBtn');
    if (menu) {
      menu.prepend(icon('menu'));
      menu.addEventListener('click', () => (doc.body.classList.contains('nav-open') ? closeDrawer(true) : openDrawer()));
    }
    doc.addEventListener('mousedown', ev => {
      if (!navEls.pop.hidden && !navEls.pop.contains(ev.target) && !navEls.client.contains(ev.target)) closePop(false);
      if (doc.body.classList.contains('nav-open') && !nav.contains(ev.target) && !(menu && menu.contains(ev.target))) closeDrawer(false);
    });
  }

  function openDrawer() {
    doc.body.classList.add('nav-open');
    const menu = $('navMenuBtn');
    if (menu) menu.setAttribute('aria-expanded', 'true');
    navEls.client.focus();
  }
  function closeDrawer(refocus) {
    if (!doc.body.classList.contains('nav-open')) return;
    doc.body.classList.remove('nav-open');
    const menu = $('navMenuBtn');
    if (menu) { menu.setAttribute('aria-expanded', 'false'); if (refocus) menu.focus(); }
  }

  // ---------- The switcher popover: search the env list, Recent, All clients… ----------
  function buildPop() {
    navEls.search = h('input', { type: 'search', id: 'navClientSearch', class: 'app-search app-search--sm', autocomplete: 'off', spellcheck: 'false', 'aria-describedby': 'navClientHint', 'aria-controls': 'navClientHits' });
    navEls.hint = h('p', { class: 'app-hint', id: 'navClientHint', 'aria-live': 'polite' });
    navEls.hits = h('ul', { class: 'app-nav-pop-list', id: 'navClientHits', 'aria-labelledby': 'navClientListH' });
    navEls.listH = h('p', { class: 'app-nav-pop-h', id: 'navClientListH', text: 'Recent' });
    navEls.search.addEventListener('input', drawHits);
    navEls.search.addEventListener('keydown', ev => {
      if (ev.key === 'ArrowDown') { ev.preventDefault(); const b = navEls.hits.querySelector('button'); if (b) b.focus(); }
      if (ev.key === 'Enter') { ev.preventDefault(); const all = navEls.hits.querySelectorAll('button'); if (all.length === 1) all[0].click(); }
    });
    const pop = h('div', { id: 'navClientPop', class: 'app-nav-pop', role: 'group', 'aria-label': 'Change client', hidden: true, on: { keydown: popKeys } },
      h('label', { for: 'navClientSearch', text: 'Search clients' }), navEls.search, navEls.hint,
      navEls.listH, navEls.hits,
      h('div', { class: 'app-nav-pop-a' }, btn('All clients…', () => { closePop(false); go('client', { purpose: 'switch' }); }, { icon: 'client', id: 'navAllClients' })));
    return pop;
  }
  function popKeys(ev) {
    if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); closePop(true); return; }
    if (ev.target.closest && ev.target.closest('#navClientHits') && (ev.key === 'ArrowDown' || ev.key === 'ArrowUp')) {
      ev.preventDefault();
      const all = [...navEls.hits.querySelectorAll('button')], i = all.indexOf(ev.target);
      const to = i + (ev.key === 'ArrowDown' ? 1 : -1);
      if (to < 0) navEls.search.focus(); else if (all[to]) all[to].focus();
    }
  }
  async function togglePop() {
    if (!navEls.pop.hidden) { closePop(true); return; }
    navEls.pop.hidden = false;
    navEls.client.setAttribute('aria-expanded', 'true');
    navEls.search.value = '';
    navEls.search.focus();
    drawHits();
    if (!envCache) {
      navEls.hint.textContent = 'Reading your clients from Liongard…';
      try { envCache = ((await window.lgcr.env.list()) || {}).items || []; } catch (err) {
        navEls.hint.textContent = `Can’t reach Liongard: ${errorText(err)}`;
        return;
      }
      syncClientName(envCache);
      if (!navEls.pop.hidden) drawHits();
    }
  }
  function closePop(refocus) {
    if (!navEls.pop || navEls.pop.hidden) return;
    navEls.pop.hidden = true;
    navEls.client.setAttribute('aria-expanded', 'false');
    if (refocus) navEls.client.focus();
  }
  function drawHits() {
    const s = settings || {};
    const q = navEls.search.value.trim().toLowerCase();
    const all = envCache || [];
    let list, head;
    if (q) {
      const hits = all.filter(e => String(e.Name).toLowerCase().includes(q) || String(e.ID) === q);
      list = hits.slice(0, 8);
      head = 'Matches';
      navEls.hint.textContent = !envCache ? 'Reading your clients from Liongard…' : !hits.length ? `No client matches “${navEls.search.value.trim()}”.`
        : hits.length > list.length ? `Showing ${list.length} of ${hits.length}. Type more, or use All clients.` : `${hits.length === 1 ? '1 match' : `${hits.length} matches`}.`;
    } else {
      const byId = new Map(all.map(e => [e.ID, e]));
      const ids = recent.slice();
      if (s.env && !ids.includes(s.env.ID)) ids.unshift(s.env.ID);
      list = ids.map(id => byId.get(id) || (s.env && s.env.ID === id ? s.env : null)).filter(Boolean);
      head = 'Recent';
      navEls.hint.textContent = envCache ? (list.length ? 'Type to search every client.' : 'No recent clients yet. Type to search.') : navEls.hint.textContent || 'Reading your clients from Liongard…';
    }
    navEls.listH.textContent = head;
    navEls.hits.replaceChildren(...list.map(e => {
      const cur = s.env && s.env.ID === e.ID;
      return h('li', null, h('button', { type: 'button', class: `app-nav-pop-b${cur ? ' is-current' : ''}`, 'aria-current': cur ? 'true' : null, on: { click: () => switchClient(e) } },
        h('span', { class: 'app-nav-pop-n', text: e.Name }), h('span', { class: 'app-nav-pop-m', text: `Environment ${e.ID}${cur ? ' · current' : ''}` })));
    }));
  }
  // After a switch, stay in the same section (§2.3): Home, Drafts, Report history, Brand and Settings re-render for
  // the new client; the builder and Issue go to Drafts (they hold the old client's reportId); the wizard restarts at
  // Profile. go() clears the back stack and the wizard when the client changes (U6).
  async function switchClient(env) {
    const s = settings || {};
    const before = s.env ? s.env.ID : null;
    closePop(false);
    if (before === env.ID) { navEls.client.focus(); return; }
    try { await window.lgcr.env.select({ ID: env.ID, Name: env.Name }); } catch (err) {
      $('banners').prepend(banner('error', 'Couldn’t change client.', errorText(err)));
      return;
    }
    remember(env.ID);
    announce(`${env.Name} picked.`);
    const id = current ? current.id : 'home';
    const key = current ? navKeyOf(current.id, current.params) : 'home';
    const target = key === 'new' ? 'profile' : key === 'drafts' ? 'drafts' : key === 'history' ? 'history' : key === 'drift' ? 'drift'
      : ['home', 'brand', 'settings'].includes(id) ? id : 'home';
    if (key === 'new') resetWizard();
    return go(target, {}, { replace: true });
  }

  // Drafts badge: the number of drafts for the current client (the Home card's figure). Asked for once per client
  // and screen change, never without a client (report IPC is pinned to the picked client).
  async function countDrafts(s, token, force) {
    if (!navEls.drafts) return;
    if (!s || !s.hasKey || !s.env) { draftCount = { envId: null, n: 0 }; paintDrafts(s || {}); return; }
    if (!force && current && !['home', 'drafts', 'builder', 'issue', 'history'].includes(current.id) && draftCount.envId === s.env.ID) return;
    try {
      const { items } = await window.lgcr.report.list();
      if (token !== seq && !force) return;
      draftCount = { envId: s.env.ID, n: (items || []).filter(r => r.state === 'draft').length };
    } catch { draftCount = { envId: s.env.ID, n: 0 }; }
    paintDrafts(settings || s);
  }
  function paintDrafts(s) {
    const n = s.env && draftCount.envId === s.env.ID ? draftCount.n : 0;
    navEls.draftsBadge.hidden = !n;
    navEls.draftsBadge.textContent = n ? String(n) : '';
    if (n) navEls.drafts.setAttribute('aria-label', `Drafts, ${n} for ${s.env.Name}`); else navEls.drafts.removeAttribute('aria-label');
  }

  function paintNav(s) {
    const nav = $('appNav');
    if (!nav || !navEls.client) return;
    nav.hidden = !s.hasKey;   // first run: no nav at all, Connect is full width (AC-01)
    const menu = $('navMenuBtn');
    if (menu) menu.hidden = !s.hasKey;
    if (!s.hasKey) { closePop(false); closeDrawer(false); }
    navEls.clientName.textContent = s.env ? s.env.Name : 'No client picked';
    navEls.clientMeta.textContent = s.env ? `Environment ${s.env.ID}` : 'Pick a client';
    navEls.clientInit.textContent = s.env ? initials(s.env.Name) : '?';
    const name = s.env ? `Client: ${s.env.Name}, environment ${s.env.ID}. Change client` : 'No client picked. Pick a client';
    navEls.client.setAttribute('aria-label', name);
    navEls.client.title = s.env ? `${s.env.Name} · Environment ${s.env.ID}` : 'Pick a client';
    navEls.client.classList.toggle('is-empty', !s.env);
    const key = current ? navKeyOf(current.id, current.params) : null;
    for (const b of nav.querySelectorAll('[data-nav]')) {
      if (b.dataset.nav !== 'client' && b.dataset.nav === key) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    }
    const step = current ? wizStep(current.id, current.params) : 0;
    navEls.stepBadge.hidden = !step;
    navEls.stepBadge.textContent = step ? `${step}/5` : '';
    navEls.stepSr.textContent = step ? `, step ${step} of 5` : '';
    paintDrafts(s);
  }

  // A placeholder for screens a later work package builds (builder WP12, history and brand WP13).
  function placeholder(id, title, what) {
    register(id, {
      title, needs: id === 'builder' ? 'client' : 'key',
      render(view, params) {
        view.append(pageHead(title),
          banner('info', `${title} arrives in a later build.`, [what, params.reportId ? `Report ${params.reportId} is saved as a draft for this client.` : ''].filter(Boolean)),
          h('div', { class: 'app-actions' }, btn('Back to Home', () => go('home'), { kind: 'primary' })));
      },
    });
  }

  function wireChrome() {
    $('homeBtn').addEventListener('click', () => go('home'));
    $('themeSlot').replaceWith(themeSwitch());
    setTheme(themePref());
    buildNav();
  }

  // Start: Connect with no key, Home otherwise. QA may open one screen with index.html?screen=<id> (dev snapshots).
  async function start() {
    if (!screens.has('builder')) placeholder('builder', 'Report builder', 'The builder edits the report: sections, commentary, attestations and the live preview.');
    if (!screens.has('history')) placeholder('history', 'Report history', 'History lists issued versions per client, with Open, Run again and Compare.');
    if (!screens.has('brand')) placeholder('brand', 'Brand', 'Brand holds your MSP name, logo, brand colour, disclaimer and sign-off defaults.');
    register('missing', { title: 'Not found', needs: 'key', render(view) { view.append(pageHead('That screen isn’t here'), btn('Back to Home', () => go('home'), { kind: 'primary' })); } });
    wireChrome();
    let s;
    try { s = await refresh(); } catch (err) { s = { hasKey: false }; }
    const q = new URLSearchParams(location.search);
    const want = q.get('screen');
    const params = {};
    for (const [k, v] of q) if (k !== 'screen') params[k] = v;
    await go(want && screens.has(want) ? want : s.hasKey ? 'home' : 'connect', params, { replace: true, noFocus: true });
  }

  window.App = {
    h, add, fill, put, icon, btn, banner, pageHead, loading, card, steps, announce, confirmDialog, errorText, themeSwitch, setTheme, themePref,
    register, go, goBack, refresh, settings: getSettings, currentScreen, wizardFor, resetWizard, newReport, start, focusTitle,
    refreshNav: () => countDrafts(settings || {}, seq, true), navKeyOf,
    loadWizard, saveWizard, wizardDone, syncClientName,   // screen-fixes (U3, U8)
    ST,
  };
  if (!window.LGCR_NO_AUTOSTART) doc.addEventListener('DOMContentLoaded', () => { start(); });
})();
