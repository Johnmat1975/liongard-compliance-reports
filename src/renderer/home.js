// S1 Home: a launcher, not a dashboard (product owner's standing preference; UX §1). One wide primary card
// "New report", then Continue a draft, Report history and Brand. Settings lives in the left nav (UI review 2026-12-01
// Q2), so it is no longer a card. Cards are real <button>s (never div role=button, never hash links). Home ships with
// no data and no demo mode: the only number on it is how many drafts the picked client has, and the drafts themselves
// open behind a click (the "drafts" screen below).
//
// Drafts (UI review U2/U7): a table you can tell drafts apart in (title, frameworks by name with the lead marked,
// version, when the evidence was pulled, when it was last edited, a status chip), newest first. Each row opens with
// one button (the title); a "More" button per row offers Rename… and Delete draft… (a confirm; drafts only, never an
// issued version). "This client / All clients" switches the scope: All clients adds a Client column, and opening
// another client's draft switches the client first.
'use strict';

(function () {
  const { h, btn, banner, icon, pageHead, loading, errorText, go, fill, put, confirmDialog } = window.App;
  const ST = window.LGCR_STATUS;
  const say = t => window.App.announce(t);   // looked up at call time (tests wrap it)

  // One launcher card. `wide` = the primary card. `note` is a live line filled in after the card is drawn.
  function launcher({ id, title, desc, ic, wide, onClick }) {
    const note = h('span', { class: 'app-lc-note', id: `${id}Note` });
    const b = h('button', { type: 'button', id, class: `app-lc${wide ? ' app-lc--wide' : ''}`, 'aria-describedby': `${id}Desc ${id}Note`, on: { click: onClick } },
      h('span', { class: 'app-lc-ic' }, icon(ic)),
      h('span', { class: 'app-lc-t', text: title }),
      h('span', { class: 'app-lc-d', id: `${id}Desc`, text: desc }),
      h('span', { class: 'app-lc-ft' }, note, h('span', { class: 'app-lc-go' }, icon('chev'))));
    return { el: h('li', null, b), note };
  }

  async function render(view, _params, nav) {
    const s = nav.settings;
    const client = s.env ? s.env.Name : null;
    put(view, pageHead('Compliance reports', client ? `Client: ${client}. Reports are technical pre-assessments from Liongard evidence, never a certification.`
      : 'Reports are technical pre-assessments from Liongard evidence, never a certification. Start by picking a client.'));

    const cards = [
      launcher({ id: 'lcNew', title: 'New report', ic: 'plus', wide: true, desc: 'Pick a client, answer a few questions about it, collect evidence from Liongard and build the report.', onClick: () => window.App.newReport() }),
      launcher({ id: 'lcDrafts', title: 'Continue a draft', ic: 'draft', desc: 'Open a report you haven’t issued yet.', onClick: () => go('drafts') }),
      launcher({ id: 'lcHistory', title: 'Report history', ic: 'history', desc: 'Issued versions per client: open, run again next quarter, compare.', onClick: () => go('history') }),
      launcher({ id: 'lcBrand', title: 'Brand', ic: 'brand', desc: 'Your MSP name, logo, brand colour, disclaimer and sign-off defaults.', onClick: () => go('brand') }),
    ];
    // Guide (3 Dec 2026): the Getting started card, once its progress is read (guide.js). UI review 2026-12-09 F1:
    // it goes UNDER the launcher, so the cards are the first thing on Home at any window size.
    const gsSlot = h('div', { id: 'gsSlot' });
    put(view, h('ul', { class: 'app-launcher', 'aria-label': 'Start' }, cards.map(c => c.el)), gsSlot);
    if (window.LGCR_GUIDE) window.LGCR_GUIDE.card(nav).then(el => { if (el && nav.alive()) gsSlot.replaceChildren(el); }).catch(() => {});
    put(view, h('p', { class: 'app-foot-note', text: 'Statuses come only from Liongard evidence. Your commentary sits beside a result and never changes it.' }));

    // Drafts count for the picked client only (report IPC is scoped to the pinned client).
    const draftsNote = cards[1].note;
    if (!client) { draftsNote.textContent = 'Pick a client to see its drafts'; return; }
    try {
      const { items } = await window.lgcr.report.list();
      if (!nav.alive()) return;
      const n = items.filter(r => r.state === 'draft').length;
      draftsNote.textContent = n ? `${ST.plural(n, 'draft')} for ${client}` : `No drafts for ${client}`;
    } catch (err) { if (nav.alive()) draftsNote.textContent = `Couldn’t list drafts: ${errorText(err)}`; }
  }

  // ---------- Shared by Drafts and Report history ----------
  // "15:35" for today, else "28 Nov 2026" (never just "today": six drafts edited today must still differ).
  function whenText(iso) {
    if (!iso) return '–';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '–';
    return d.toDateString() === new Date().toDateString() ? `Today ${ST.timeText(iso)}` : `${ST.dateText(iso)} ${ST.timeText(iso)}`;
  }
  // Frameworks by name, the lead first and marked (an older main without names: the ids in capitals).
  function fwText(r) {
    const ids = r.frameworks || [];
    const names = Array.isArray(r.frameworkNames) && r.frameworkNames.length === ids.length ? r.frameworkNames : ids.map(f => String(f).toUpperCase());
    const order = ids.map((id, i) => ({ id, name: names[i] })).sort((a, b) => (a.id === r.primary ? -1 : b.id === r.primary ? 1 : 0));
    return order.map(f => (f.id === r.primary && ids.length > 1 ? `${f.name} (lead)` : f.name)).join(', ') || '–';
  }
  function statusOf(r) {
    if (r.prior) return { word: `Run again from v${r.prior.version}`, cls: 'app-tag--run' };
    if (!r.snapshotId) return { word: 'Needs evidence', cls: 'app-tag--todo' };
    return { word: 'In progress', cls: 'app-tag--draft' };
  }
  // The scope switch: This client / All clients (U7). Pressed state in aria-pressed; real buttons.
  function scopeSwitch(scope, onPick, label) {
    return h('div', { class: 'app-seg', role: 'group', 'aria-label': label },
      [['client', 'This client'], ['all', 'All clients']].map(([v, l]) => h('button', { type: 'button', class: 'app-seg-b', 'aria-pressed': String(scope === v), dataset: { scope: v }, on: { click: () => { if (scope !== v) onPick(v); } } }, l)));
  }
  // Open a report that may belong to another client: pin that client first (the shell clears Back and the wizard).
  async function openFor(r, target, params, s) {
    if (s.env && r.envId != null && r.envId !== s.env.ID) {
      try { await window.lgcr.env.select({ ID: r.envId, Name: r.clientName || `Environment ${r.envId}` }); } catch (err) { say(`Couldn’t change client. ${errorText(err)}`); return; }
      say(`${r.clientName || `Environment ${r.envId}`} picked.`);
    }
    return go(target, params);
  }
  const scopes = { drafts: 'client', history: 'client' };   // remembered for this session

  // A small text prompt in a native <dialog> (focus trapped by showModal, Esc cancels, focus returns to the opener).
  function promptDialog({ title, label, value, confirm, max = 200 }) {
    return new Promise(resolve => {
      const opener = document.activeElement;
      const tid = `dlg-${Math.random().toString(36).slice(2, 8)}`;
      const input = h('input', { id: `${tid}-i`, type: 'text', maxlength: String(max), value: value || '', autocomplete: 'off' });
      const err = h('p', { class: 'app-status', role: 'status' });
      const ok = btn(confirm, null, { kind: 'primary', type: 'submit' });
      const no = btn('Cancel', null);
      let answer = null;
      const form = h('form', { method: 'dialog', novalidate: true },
        h('h2', { id: `${tid}-t`, text: title }),
        h('div', { class: 'app-field' }, h('label', { for: `${tid}-i`, text: label }), input), err,
        h('div', { class: 'app-actions app-dialog-a' }, no, ok));
      const dlg = h('dialog', { class: 'app-dialog', 'aria-labelledby': `${tid}-t` }, form);
      const finish = () => { dlg.remove(); if (opener && opener.isConnected && opener.focus) opener.focus(); resolve(answer); };
      const close = () => { if (typeof dlg.close === 'function' && dlg.open) dlg.close(); else finish(); };
      form.addEventListener('submit', ev => {
        ev.preventDefault();
        const v = input.value.trim();
        if (!v) { err.textContent = `Enter ${label.toLowerCase()}.`; err.className = 'app-status is-error'; input.focus(); return; }
        answer = v; close();
      });
      no.addEventListener('click', () => close());
      dlg.addEventListener('close', finish);
      document.body.append(dlg);
      if (typeof dlg.showModal === 'function') { try { dlg.showModal(); } catch { dlg.setAttribute('open', ''); } } else dlg.setAttribute('open', '');
      input.focus();
      if (input.select) input.select();
    });
  }

  // A row's "More" disclosure: Rename… and Delete draft…, as buttons in a small popover (not a role=menu).
  let openMore = null;
  function closeMore(refocus) {
    if (!openMore) return;
    const { b, pop } = openMore;
    pop.hidden = true;
    b.setAttribute('aria-expanded', 'false');
    openMore = null;
    if (refocus) b.focus();
  }
  document.addEventListener('mousedown', ev => { if (openMore && !openMore.wrap.contains(ev.target)) closeMore(false); });
  function moreMenu(r, title, actions) {
    const pid = `more-${r.id}`;
    const pop = h('div', { class: 'app-more-pop', id: pid, hidden: true, role: 'group', 'aria-label': `Actions for ${title}` },
      actions.map(a => h('button', { type: 'button', class: `app-more-i${a.danger ? ' is-danger' : ''}`, on: { click: () => { closeMore(false); a.run(); } } }, a.label)));
    const b = h('button', { type: 'button', class: 'app-more-b', 'aria-expanded': 'false', 'aria-controls': pid, 'aria-label': `More actions for ${title}`, title: 'More actions' },
      h('span', { 'aria-hidden': 'true', text: '⋯' }));
    const wrap = h('div', { class: 'app-more' }, b, pop);
    b.addEventListener('click', () => {
      const was = openMore && openMore.b === b;
      closeMore(false);
      if (was) return;
      pop.hidden = false;
      b.setAttribute('aria-expanded', 'true');
      openMore = { b, pop, wrap };
      const first = pop.querySelector('button');
      if (first) first.focus();
    });
    wrap.addEventListener('keydown', ev => { if (ev.key === 'Escape' && openMore && openMore.wrap === wrap) { ev.preventDefault(); ev.stopPropagation(); closeMore(true); } });
    return wrap;
  }

  // QA (UI round): a run-again draft is version 1 of a new report record; say which issued version it follows.
  const versionLabel = r => (r.prior && r.prior.version ? `${r.version || 1} (follows v${r.prior.version})` : String(r.version || 1));
  window.App.versionLabel = versionLabel;

  // ---------- Drafts ----------
  async function drafts(view, _params, nav) {
    const s = nav.settings;
    const scope = scopes.drafts;
    const all = scope === 'all';
    put(view, pageHead('Drafts', all ? 'Drafts for every client on this computer, newest first. Issued reports are in Report history.'
      : `Drafts for ${s.env.Name}, newest first. Issued reports are in Report history.`,
    [scopeSwitch(scope, v => { scopes.drafts = v; go('drafts', {}, { replace: true, noFocus: true }); }, 'Show drafts for')]));
    const slot = h('div', null, loading('Loading drafts…'));
    put(view, slot);
    let items;
    try { ({ items } = await window.lgcr.report.list(all ? { scope: 'all' } : undefined)); } catch (err) {
      if (nav.alive()) fill(slot, banner('error', 'Couldn’t list the drafts.', errorText(err), [btn('Try again', () => go('drafts', {}, { replace: true }))]));
      return;
    }
    if (!nav.alive()) return;
    const list = items.filter(r => r.state === 'draft');
    if (!list.length) {
      fill(slot, h('div', { class: 'app-empty' }, h('h2', { text: all ? 'No drafts on this computer' : `No drafts for ${s.env.Name}` }),
        h('p', { text: 'A draft is made when you build a report from collected evidence.' }),
        btn('New report', () => window.App.newReport(), { kind: 'primary', icon: 'plus' })));
      return;
    }
    const clientOf = r => (r.envId == null || (s.env && r.envId === s.env.ID) ? s.env.Name : r.clientName || `Environment ${r.envId}`);
    const cols = ['Report', all ? 'Client' : null, 'Frameworks', 'Version', 'Evidence as of', 'Last edited', 'Status'].filter(Boolean);
    const rows = list.map(r => {
      const title = r.title || 'Untitled report';
      const st = statusOf(r);
      const mine = !all || r.envId == null || (s.env && r.envId === s.env.ID);
      const open = h('button', { type: 'button', class: 'app-dt-open', 'aria-label': `Open ${title}${all ? ` for ${clientOf(r)}` : ''}, ${fwText(r)}, last edited ${whenText(r.updatedAt)}`,
        on: { click: () => openFor(r, 'builder', { reportId: r.id }, s) } }, title);
      const actions = mine ? moreMenu(r, title, [
        { label: 'Rename…', run: () => rename(r, title) },
        { label: 'Delete draft…', danger: true, run: () => remove(r, title) },
      ]) : null;
      return h('tr', { class: 'app-dt-row', dataset: { id: r.id } },
        h('th', { scope: 'row', class: 'app-dt-t' }, open),
        all ? h('td', { text: clientOf(r) }) : null,
        h('td', { class: 'app-dt-fw', text: fwText(r) }),
        h('td', { class: 'app-num', text: versionLabel(r) }),
        h('td', { text: r.evidenceAt ? whenText(r.evidenceAt) : 'Not pulled yet' }),
        h('td', { text: whenText(r.updatedAt) }),
        h('td', null, h('span', { class: `app-tag ${st.cls}`, text: st.word })),
        h('td', { class: 'app-dt-act' }, actions));
    });
    fill(slot, h('div', { class: 'app-dt-wrap' }, h('table', { class: 'app-table app-dt' },
      h('caption', { class: 'sr-only', text: all ? `${ST.plural(list.length, 'draft')} on this computer, newest first` : `${ST.plural(list.length, 'draft')} for ${s.env.Name}, newest first` }),
      h('thead', null, h('tr', null, cols.map(c => h('th', { scope: 'col', class: c === 'Version' ? 'app-num' : null, text: c })), h('th', { scope: 'col' }, h('span', { class: 'sr-only', text: 'Actions' })))),
      h('tbody', null, rows))));

    async function rename(r, title) {
      const v = await promptDialog({ title: 'Rename draft', label: 'Report title', value: title, confirm: 'Rename' });
      if (!v || v === title || !nav.alive()) return;
      try { await window.lgcr.report.save({ reportId: r.id, ops: [{ op: 'meta', title: v }] }); } catch (err) {
        if (nav.alive()) slot.prepend(banner('error', 'The draft wasn’t renamed.', errorText(err)));
        return;
      }
      say(`Renamed to ${v}.`);
      go('drafts', {}, { replace: true });
    }
    async function remove(r, title) {
      const ok = await confirmDialog({ title: `Delete “${title}”?`, danger: true, confirm: 'Delete draft',
        body: [`This deletes the draft${r.evidenceAt ? ' and its link to the evidence pulled' : ''} from this computer. It can’t be undone.`, 'Issued reports are never deleted here; they are kept for the retention period in Settings.'] });
      if (!ok || !nav.alive()) return;
      try { await window.lgcr.report.delete({ reportId: r.id, confirm: true }); } catch (err) {
        if (nav.alive()) slot.prepend(banner('error', 'The draft wasn’t deleted.', errorText(err)));
        return;
      }
      say(`Deleted ${title}.`);
      if (window.App.refreshNav) window.App.refreshNav();
      go('drafts', {}, { replace: true });
    }
  }

  window.App.register('home', { title: 'Home', needs: 'key', render });
  window.App.register('drafts', { title: 'Drafts', needs: 'client', render: drafts });
  // Shared with history.js and the builder (same title format, scope switch, open-for-another-client).
  window.App.reports = { whenText, fwText, statusOf, scopeSwitch, openFor, scopes, promptDialog };
})();
