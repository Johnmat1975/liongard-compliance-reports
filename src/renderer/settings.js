// S10 Settings: the connection, the theme, the data this app keeps on this computer (encryption status, how long
// issued reports are kept, "Delete this client's reports", "Delete all reports"), and the version.
// Everything destructive asks first in a native dialog (focus trapped, Esc cancels, focus returns to the button) and
// says exactly what goes and that it can't be undone. Counts only: data:info never returns client names; the
// names here come from the client list this key can see, matched by environment ID.
'use strict';

(function () {
  const { h, btn, banner, pageHead, loading, confirmDialog, announce, errorText, themeSwitch, go, fill, put } = window.App;
  const ST = window.LGCR_STATUS;
  const MONTHS = [6, 12, 24, 36, 60, 120];
  const size = b => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : b >= 1024 ? `${Math.round(b / 1024)} KB` : `${b} B`);

  async function render(view, _params, nav) {
    const s = nav.settings;
    put(view, pageHead('Settings', 'Connection, appearance and the data this app keeps on this computer.'));

    // ---------- Connection ----------
    const connStatus = h('p', { class: 'app-status', role: 'status' });
    const tested = s.lastTest ? `${ST.plural(s.lastTest.environments, 'client')} visible, tested ${ST.ageText(s.lastTest.at)}.` : 'Not tested yet.';
    const testBtn = btn('Test connection', async () => {
      testBtn.disabled = true; connStatus.textContent = 'Testing…'; connStatus.className = 'app-status';
      try { const r = await window.lgcr.conn.test(); connStatus.textContent = `Connected. ${ST.plural(r.environments, 'client')} visible.`; }
      catch (err) { connStatus.textContent = `Can’t reach Liongard: ${errorText(err)}`; connStatus.className = 'app-status is-error'; }
      finally { testBtn.disabled = false; }
    });
    const removeBtn = btn('Remove saved key', async () => {
      const ok = await confirmDialog({
        title: 'Remove the saved key?', danger: true, confirm: 'Remove key and delete reports',
        body: ['Removing the key stops any pull that is running, deletes the key, and deletes every profile, draft, snapshot and issued report this app keeps on this computer (they are encrypted with a key that goes with it).',
          'This can’t be undone. Export anything you need first.'],
        check: 'I understand every report on this computer will be deleted.',
      });
      if (!ok) return;
      try { await window.lgcr.conn.clearKey(); announce('Key removed.'); go('connect', {}, { replace: true }); }
      catch (err) { connStatus.textContent = errorText(err); connStatus.className = 'app-status is-error'; }
    }, { kind: 'danger' });
    const conn = h('section', { class: 'app-card', 'aria-labelledby': 'setConn' },
      h('h2', { id: 'setConn', text: 'Connection to Liongard' }),
      h('dl', { class: 'app-kv' },
        h('dt', { text: 'Instance' }), h('dd', { text: s.synth ? 'Synthetic data (development only)' : `${s.instance}.app.liongard.com` }),
        h('dt', { text: 'Access key' }), h('dd', { text: s.synth ? 'None needed' : 'Saved, encrypted on this computer (read-only key)' }),
        h('dt', { text: 'Last test' }), h('dd', { text: tested })),
      h('div', { class: 'app-actions' }, s.synth ? null : testBtn, s.synth ? null : btn('Change instance or key', () => go('connect', { edit: true })), s.synth ? null : removeBtn),
      connStatus);

    // ---------- Appearance ----------
    const look = h('section', { class: 'app-card', 'aria-labelledby': 'setLook' },
      h('h2', { id: 'setLook', text: 'Appearance' }),
      h('p', { class: 'app-hint', text: 'Light, dark, or match your computer. The report preview and every export are always light, as they print.' }),
      themeSwitch('Colour theme (Settings)'));

    // ---------- Data on this computer ----------
    const dataSlot = h('div', null, loading('Reading what is stored…'));
    const data = h('section', { class: 'app-card', 'aria-labelledby': 'setData' }, h('h2', { id: 'setData', text: 'Data on this computer' }), dataSlot);

    // ---------- About ----------
    const about = h('section', { class: 'app-card', 'aria-labelledby': 'setAbout' },
      h('h2', { id: 'setAbout', text: 'About' }),
      h('dl', { class: 'app-kv' },
        h('dt', { text: 'Version' }), h('dd', { text: `${s.version}${s.packaged ? '' : ' (development build)'}` }),
        h('dt', { text: 'Evidence' }), h('dd', { text: 'Read-only, from the Liongard REST API with your key. Nothing is sent anywhere else.' })),
      h('div', { class: 'app-actions' }, btn('About this app', () => go('about'), { id: 'aboutOpen' })));

    // ---------- Guide (3 Dec 2026): bring the Home "Getting started" card back after hiding it ----------
    const guideStatus = h('p', { class: 'app-status', role: 'status' });
    const guideBtn = btn('Show Getting started on Home', () => {
      window.LGCR_GUIDE.setHidden(false);
      guideBtn.disabled = true;
      guideStatus.textContent = 'The Getting started guide is back on Home.';
      announce('The Getting started guide is back on Home.');
    }, { id: 'guideShow', disabled: window.LGCR_GUIDE && !window.LGCR_GUIDE.hidden() ? true : undefined });
    const guide = window.LGCR_GUIDE ? h('section', { class: 'app-card', 'aria-labelledby': 'setGuide' },
      h('h2', { id: 'setGuide', text: 'Help' }),
      h('p', { class: 'app-hint', text: 'Every screen has a “What this screen does” panel under its title. The Getting started guide on Home walks through the steps to your first issued report and ticks them off as you go.' }),
      h('div', { class: 'app-actions' }, guideBtn), guideStatus) : null;
    put(view, conn, look, guide, data, about);
    await paintData(dataSlot, s, nav);
  }

  async function paintData(slot, s, nav) {
    let info, names = new Map();
    try { info = await window.lgcr.data.info(); } catch (err) {
      if (nav.alive()) fill(slot, banner('error', 'Couldn’t read what is stored.', errorText(err)));
      return;
    }
    let envItems = null;
    try { envItems = (await window.lgcr.env.list()).items; envItems.forEach(e => names.set(e.ID, e.Name)); } catch {}   // names are optional
    // U8: one client name: the picked client's live Liongard name, here and in the nav.
    if (envItems && window.App.syncClientName && await window.App.syncClientName(envItems)) { const fresh = window.App.settings(); if (fresh && fresh.env) s.env = fresh.env; }
    if (!nav.alive()) return;
    const status = h('p', { class: 'app-status', role: 'status' });
    const fail = err => { status.textContent = errorText(err); status.className = 'app-status is-error'; };

    const enc = info.encryption
      ? banner('ok', 'Encrypted at rest.', 'Profiles, drafts, evidence snapshots and issued reports are encrypted with a key held by macOS Keychain or Windows DPAPI.')
      : banner('warn', 'Secure storage isn’t available.', 'Nothing can be saved on this computer until macOS Keychain or Windows DPAPI is available to the app. Nothing is written in plain text.');

    // Retention for issued versions (D10): show what a change would remove before doing it.
    const sel = h('select', { id: 'retention' }, MONTHS.concat(MONTHS.includes(info.retentionMonths) ? [] : [info.retentionMonths]).sort((a, b) => a - b)
      .map(m => h('option', { value: String(m), selected: m === info.retentionMonths, text: m % 12 === 0 ? `${m / 12} year${m === 12 ? '' : 's'}` : `${m} months` })));
    const apply = btn('Apply', async () => {
      const months = Number(sel.value);
      if (months === info.retentionMonths) { status.textContent = 'That is already the setting.'; status.className = 'app-status'; return; }
      try {
        const dry = await window.lgcr.data.retention({ months, dryRun: true });
        if (dry.removed) {
          const ok = await confirmDialog({ title: 'Change how long issued reports are kept?', danger: true, confirm: 'Change and delete',
            body: [`Keeping issued reports for ${sel.selectedOptions[0].textContent} deletes ${ST.plural(dry.removed, 'issued version or snapshot', 'issued versions and snapshots')} now.`, 'This can’t be undone.'] });
          if (!ok) return;
        }
        const r = await window.lgcr.data.retention({ months });
        status.textContent = `Issued reports are now kept for ${sel.selectedOptions[0].textContent}. ${r.removed ? `${r.removed} removed.` : 'Nothing was removed.'}`;
        status.className = 'app-status';
        info.retentionMonths = months;
      } catch (err) { fail(err); }
    });

    // Per-client counts (no names from main; names come from the key's client list, by environment ID).
    const mine = info.clients.filter(c => c.instance === (s.instance || 'synth'));
    const table = mine.length ? h('table', { class: 'app-table' },
      h('caption', { text: 'Reports kept on this computer, by client' }),
      h('thead', null, h('tr', null, ['Client', 'Drafts and reports', 'Issued versions', 'Evidence pulls', 'Size'].map((t, i) => h('th', { scope: 'col', class: i ? 'app-num' : null, text: t })))),
      h('tbody', null, mine.map(c => h('tr', null,
        h('th', { scope: 'row' }, names.get(c.envId) || `Environment ${c.envId}`, c.current ? h('span', { class: 'app-tag', text: 'Current' }) : null),
        h('td', { class: 'app-num', text: String(c.reports) }), h('td', { class: 'app-num', text: String(c.versions) }),
        h('td', { class: 'app-num', text: String(c.snapshots) }), h('td', { class: 'app-num', text: size(c.bytes) })))))
      : h('p', { class: 'app-hint', text: 'No client data is stored on this computer yet.' });
    const other = info.clients.length - mine.length;

    const delClient = s.env ? btn(`Delete ${s.env.Name}’s reports`, async () => {
      const ok = await confirmDialog({ title: `Delete everything for ${s.env.Name}?`, danger: true, confirm: 'Delete this client’s reports',
        body: [`This deletes ${s.env.Name}’s profile, drafts, evidence snapshots, issued reports and export log from this computer. Files you already exported stay where you saved them.`, 'This can’t be undone.'],
        check: `I understand ${s.env.Name}’s reports will be deleted.` });
      if (!ok) return;
      try { const r = await window.lgcr.data.deleteClient({ envId: s.env.ID, confirm: true }); announce(`Deleted ${ST.plural(r.removed, 'file')}.`); window.App.go('settings', {}, { replace: true }); }
      catch (err) { fail(err); }
    }, { kind: 'danger' }) : null;
    const delAll = btn('Delete all reports', async () => {
      const ok = await confirmDialog({ title: 'Delete every report on this computer?', danger: true, confirm: 'Delete all reports',
        body: ['This deletes every client’s profile, drafts, evidence snapshots, issued reports and export logs from this computer. Your Liongard key and settings stay.', 'This can’t be undone.'],
        check: 'I understand every report on this computer will be deleted.' });
      if (!ok) return;
      try { const r = await window.lgcr.data.deleteAll({ confirm: true }); announce(`Deleted ${ST.plural(r.removed, 'file')}.`); window.App.go('settings', {}, { replace: true }); }
      catch (err) { fail(err); }
    }, { kind: 'danger' });

    fill(slot, enc,
      h('div', { class: 'app-field app-inline' },
        h('label', { for: 'retention', text: 'Keep issued reports for' }), sel, apply),
      h('p', { class: 'app-hint', text: `Evidence pulls that never became an issued report are deleted ${info.neverIssuedDays} days after they were pulled.${info.lastPurge ? ` Last clean-up ${ST.ageText(info.lastPurge.at)}: ${ST.plural(info.lastPurge.removed, 'item')} removed.` : ''}` }),
      table,
      other > 0 ? h('p', { class: 'app-hint', text: `${ST.plural(other, 'client')} from another Liongard instance ${other === 1 ? 'is' : 'are'} also stored here.` }) : null,
      h('div', { class: 'app-actions' }, delClient, delAll),
      status);
  }

  window.App.register('settings', { title: 'Settings', needs: 'key', render });
})();
