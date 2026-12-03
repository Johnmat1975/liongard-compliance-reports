// S2 Pick a client: a type-ahead list of the Liongard environments this key can see (MSPs have 50 to 1,800 tenants).
// Each row shows profile status, the last issued report and the data age, from what is already on this computer
// (data:info: file presence and dates only; nothing is pulled to fill them). Picking a client with a draft offers
// "Continue draft" or "New report" (UX §2 Step 1).
// States (Screens S2): the key sees 0 environments; the list was cut off at the page limit; the client picked before
// is no longer visible to the key; Liongard can't be reached.
// Keyboard: ↓ from the search box goes into the list; ↑/↓/Home/End move between clients; Esc goes back to the search.
'use strict';

(function () {
  const { h, btn, banner, pageHead, loading, steps, announce, errorText, go, fill, put } = window.App;
  const ST = window.LGCR_STATUS;
  const SHOW_MAX = 200;   // rows drawn at once; typing narrows the rest

  function metaLine(meta) {
    if (!meta) return ['No profile yet', 'No evidence pulled yet', 'No issued report'];
    return [
      meta.profile ? 'Profile set' : 'No profile yet',
      meta.lastPull ? `Evidence pulled ${ST.ageText(meta.lastPull)}` : 'No evidence pulled yet',
      meta.lastIssued ? `Last issued ${ST.dateText(meta.lastIssued)}` : meta.reports ? `${ST.plural(meta.reports, 'report')}, none issued` : 'No issued report',
    ];
  }

  async function render(view, params, nav) {
    const s = nav.settings;
    const purpose = params.purpose || 'pick';
    const lead = purpose === 'new' ? 'Each Liongard environment is one client. The report is pinned to the client you pick.'
      : 'Each Liongard environment is one client. Everything you open next is for this client only.';
    put(view, purpose === 'new' ? steps('client') : null, pageHead('Pick a client', lead));
    const slot = h('div', { class: 'app-pick' }, loading('Reading your clients from Liongard…'));
    put(view, slot);

    let envs, info = null;
    try {
      [envs, info] = await Promise.all([window.lgcr.env.list(), window.lgcr.data.info().catch(() => null)]);
    } catch (err) {
      if (!nav.alive()) return;
      fill(slot, banner('error', 'Can’t reach Liongard.', [errorText(err), 'Drafts and issued reports already on this computer are still there.'],
        [btn('Try again', () => go('client', params, { replace: true }), { kind: 'primary' }), btn('Change key', () => go('connect', { edit: true })), btn('Home', () => go('home'))]));
      return;
    }
    if (!nav.alive()) return;
    const items = envs.items || [];
    // U8: the picked client's live Liongard name is the one name shown everywhere (nav, subtitles, Settings).
    if (window.App.syncClientName && await window.App.syncClientName(items)) { const fresh = window.App.settings(); if (fresh && fresh.env) s.env = fresh.env; }
    if (!nav.alive()) return;
    const metaOf = new Map(((info && info.clients) || []).filter(c => c.instance === (s.instance || 'synth')).map(c => [c.envId, c]));

    // 0 environments: the key works but sees no clients.
    if (!items.length) {
      fill(slot, banner('warn', 'This key can’t see any clients.', 'Check the key’s access in Liongard: it needs read access to the environments you report on.',
        [btn('Change key', () => go('connect', { edit: true }), { kind: 'primary' }), btn('Try again', () => go('client', params, { replace: true }))]));
      return;
    }
    const notes = [];
    if (envs.truncated && envs.truncated.length) notes.push(banner('warn', 'Only part of the client list was read.', `Liongard returned more environments than the app reads in one go (${envs.truncated.join(', ')}). Search by name to find the rest.`));
    // The client picked before is no longer visible to this key (UX states: open read-only with a banner).
    if (s.env && !items.some(e => e.ID === s.env.ID)) {
      notes.push(banner('warn', `${s.env.Name} isn’t visible to your key any more.`, `Environment ${s.env.ID} wasn’t in Liongard’s answer. Its drafts and issued reports stay on this computer, but new evidence can’t be pulled for it. Pick another client, or check the key’s access in Liongard.`));
    }

    const search = h('input', { type: 'search', id: 'clientSearch', class: 'app-search', autocomplete: 'off', spellcheck: 'false', 'aria-controls': 'clientList', 'aria-describedby': 'clientCount' });
    const count = h('p', { class: 'app-hint', id: 'clientCount', 'aria-live': 'polite' });
    const list = h('ul', { class: 'app-pick-list', id: 'clientList', 'aria-label': 'Clients' });
    const status = h('p', { class: 'app-status', role: 'status' });
    const choice = h('div', { class: 'app-choice', hidden: true });

    function draw() {
      const q = search.value.trim().toLowerCase();
      const hits = q ? items.filter(e => e.Name.toLowerCase().includes(q) || String(e.ID) === q) : items;
      const shown = hits.slice(0, SHOW_MAX);
      fill(list, ...shown.map(e => {
        const current = s.env && s.env.ID === e.ID;
        const meta = metaLine(metaOf.get(e.ID));
        return h('li', null, h('button', { type: 'button', class: `app-pick-b${current ? ' is-current' : ''}`, dataset: { id: String(e.ID) }, on: { click: () => pick(e), keydown: listKeys } },
          h('span', { class: 'app-pick-n' }, h('span', { text: e.Name }), current ? h('span', { class: 'app-tag', text: 'Current' }) : null),
          h('span', { class: 'app-pick-m', text: `Environment ${e.ID} · ${meta.join(' · ')}` })));
      }));
      count.textContent = !hits.length ? `No client matches “${search.value.trim()}”.`
        : hits.length > shown.length ? `Showing ${shown.length} of ${hits.length} matches. Type more of the name to narrow the list.`
          : q ? `${ST.plural(hits.length, 'match', 'matches')}.` : `${ST.plural(items.length, 'client')}.`;
    }
    const buttons = () => [...list.querySelectorAll('button')];
    function listKeys(ev) {
      const all = buttons(), i = all.indexOf(ev.currentTarget);
      const to = ev.key === 'ArrowDown' ? i + 1 : ev.key === 'ArrowUp' ? i - 1 : ev.key === 'Home' ? 0 : ev.key === 'End' ? all.length - 1 : null;
      if (ev.key === 'Escape') { ev.preventDefault(); search.focus(); return; }
      if (to == null) return;
      ev.preventDefault();
      if (to < 0) { search.focus(); return; }
      if (all[Math.min(to, all.length - 1)]) all[Math.min(to, all.length - 1)].focus();
    }
    search.addEventListener('input', draw);
    search.addEventListener('keydown', ev => {
      if (ev.key === 'ArrowDown') { ev.preventDefault(); const b = buttons()[0]; if (b) b.focus(); }
      if (ev.key === 'Enter') { ev.preventDefault(); const all = buttons(); if (all.length === 1) all[0].click(); }
    });

    async function pick(env) {
      status.textContent = `Opening ${env.Name}…`;
      try {
        const before = s.env && s.env.ID;
        await window.lgcr.env.select({ ID: env.ID, Name: env.Name });
        if (before !== env.ID) window.App.resetWizard();
      } catch (err) { status.textContent = errorText(err); status.className = 'app-status is-error'; return; }
      announce(`${env.Name} picked.`);
      if (params.next) return go(params.next, params.nextParams || {});
      if (purpose === 'switch' || purpose === 'pick') return go('home');
      // New report: a client with drafts offers Continue or New (UX §2 Step 1).
      let drafts = [];
      try { drafts = (await window.lgcr.report.list()).items.filter(r => r.state === 'draft'); } catch {}
      if (!nav.alive()) return;
      if (!drafts.length) return go('profile');
      choice.hidden = false;
      fill(choice, 
        h('h2', { id: 'choiceTitle', tabindex: '-1', text: `${env.Name} has ${drafts.length === 1 ? 'a draft' : `${drafts.length} drafts`}` }),
        h('p', { class: 'app-hint', text: 'Carry on where you left off, or start a new report for this client.' }),
        h('ul', { class: 'app-rows' }, drafts.slice(0, 3).map(d => h('li', { class: 'app-row' },
          h('div', { class: 'app-row-main' }, h('p', { class: 'app-row-t', text: d.title || 'Untitled report' }), h('p', { class: 'app-row-m', text: `${(d.frameworks || []).join(', ').toUpperCase()} · edited ${ST.ageText(d.updatedAt)}` })),
          continueBtn(d)))),
        h('div', { class: 'app-actions' }, btn('Start a new report', () => go('profile'), { kind: 'primary', icon: 'plus' }), drafts.length > 3 ? btn('See every draft', () => go('drafts')) : null));
      choice.querySelector('h2').focus();
    }
    function continueBtn(d) {
      const b = btn('Continue draft', () => go('builder', { reportId: d.id }));
      b.setAttribute('aria-label', `Continue draft: ${d.title || 'untitled report'}`);
      return b;
    }

    fill(slot, ...notes, choice,
      h('div', { class: 'app-field' }, h('label', { for: 'clientSearch', text: 'Search clients' }), search, count),
      list, status);
    draw();
    // Focus goes to the search box once the list is in (the heading gets it first, from the shell).
    setTimeout(() => { if (nav.alive()) search.focus(); }, 0);
  }

  window.App.register('client', { title: 'Pick a client', needs: 'key', render });
})();
