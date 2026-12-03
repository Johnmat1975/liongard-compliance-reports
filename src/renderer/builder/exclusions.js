// Report builder: "Accounts excluded from MFA counts" (live should-fix L22, owner decision Q3).
//
// Per client, the MSP can set aside service, break-glass and MSP accounts from the two MFA checks. Shown beside every
// control that cites an MFA check, and under Control-by-control evidence. Nothing is excluded until the MSP ticks an
// account and chooses why; names that look like such accounts (lgadmin, Sandbox, "MOD Administrator", service-looking
// names) are marked "Suggested" but start unticked. There is no built-in list.
// The client edition prints only "N accounts excluded by <MSP>"; names print only in the technical edition. Saving
// reloads the report (the counts change); an issued version keeps the model it was issued with.
// Data reaches the page as textContent only (App.h).
'use strict';

(function () {
  const B = window.LGCR_BUILDER = window.LGCR_BUILDER || {};
  const { h, btn, banner, errorText, fill } = window.App;
  const say = text => window.App.announce(text);
  const MFA_CHECKS = ['mfa', 'privMfa'];
  const CHECK_NAMES = { mfa: 'MFA for all users', privMfa: 'MFA on admin accounts' };
  const REASONS = [['', 'Choose why…'], ['service', 'Service account'], ['break-glass', 'Break-glass account'], ['msp', 'MSP account']];
  let seq = 0;

  B.citesMfa = c => !!c && (c.checks || []).some(k => MFA_CHECKS.includes(k));

  // B.exclusionsBox(S) → section element; it loads the list itself (exclusions:get).
  B.exclusionsBox = S => {
    const id = `exc${++seq}`;
    const mspName = (S.model && S.model.msp && S.model.msp.name) || 'your IT provider';
    const body = h('div', { class: 'app-bld-exc-b' }, h('p', { class: 'app-hint', text: 'Loading the excluded accounts…' }));
    const box = h('section', { class: 'app-bld-mspbox app-bld-exc', 'aria-labelledby': `${id}-t` },
      h('h3', { class: 'app-bld-box-t', id: `${id}-t`, text: 'Accounts excluded from MFA counts' }),
      h('p', { class: 'app-hint', text: `Only for service, break-glass and ${mspName}’s own accounts, for this client. The client edition prints “N accounts excluded by ${mspName}”; the names print only in the technical edition. Exclusions never make a check pass on their own.` }),
      body);
    load();
    return box;

    async function load(message) {
      let v;
      try { v = await window.lgcr.exclusions.get(); } catch (err) {
        fill(body, banner('error', 'The excluded accounts couldn’t be loaded.', errorText(err)));
        return;
      }
      draw(v, message);
    }

    function draw(v, message) {
      // One row per account: those the newest pull names in an MFA check, then listed accounts it doesn't name.
      const listed = new Map((v.items || []).map(x => [x.name.toLowerCase(), x]));
      const rows = (v.candidates || []).map(c => ({ name: c.name, checks: c.checks, suggested: c.suggested, item: listed.get(c.name.toLowerCase()) || null }));
      const seen = new Set(rows.map(r => r.name.toLowerCase()));
      for (const x of v.items || []) if (!seen.has(x.name.toLowerCase())) rows.push({ name: x.name, checks: [], suggested: null, item: x, absent: true });
      const ro = !!S.readOnly;
      const tbody = h('tbody');
      const rowEl = r => {
        const n = tbody.children.length;
        const cid = `${id}-c${n}`, rid = `${id}-r${n}`;
        const tick = h('input', { type: 'checkbox', id: cid, checked: !!r.item, disabled: ro, dataset: { name: r.name } });
        const reason = h('select', { id: rid, disabled: ro, 'aria-label': `Why ${r.name} is excluded` },
          REASONS.map(([val, label]) => h('option', { value: val, text: label, selected: (r.item ? r.item.reason : r.suggested ? r.suggested.reason : '') === val })));
        B.fk(tick, `exc:tick:${r.name}`);
        const where = r.absent ? 'Not named in the newest pull' : r.checks.map(k => CHECK_NAMES[k] || k).join(', ');
        return h('tr', null,
          h('td', null, tick),
          h('th', { scope: 'row' }, h('label', { for: cid, text: r.name }),
            r.suggested ? h('span', { class: 'app-hint app-bld-exc-s', text: ` · Suggested: ${r.suggested.why.toLowerCase()}` }) : null),
          h('td', { text: where }),
          h('td', null, reason));
      };
      for (const r of rows) tbody.append(rowEl(r));
      const err = h('p', { class: 'app-bld-ferr', role: 'alert', hidden: true });
      const status = h('p', { class: 'app-hint', role: 'status' });
      const addName = h('input', { type: 'text', id: `${id}-an`, maxlength: '200', autocomplete: 'off', disabled: ro });
      const addBtn = B.fk(btn('Add account', () => {
        const name = addName.value.trim().replace(/\s+/g, ' ');
        if (!name) { err.hidden = false; err.textContent = 'Type the account name to add.'; addName.focus(); return; }
        if ([...tbody.querySelectorAll('input[type=checkbox]')].some(x => x.dataset.name.toLowerCase() === name.toLowerCase())) {
          err.hidden = false; err.textContent = `${name} is already in the list: tick it.`; return;
        }
        const tr = rowEl({ name, checks: [], suggested: null, item: { name, reason: '' }, absent: true });
        tbody.append(tr);
        addName.value = '';
        err.hidden = true;
        tr.querySelector('select').focus();
      }, { disabled: ro }), 'exc:add');
      const saveBtn = B.fk(btn('Save excluded accounts', () => save(), { kind: 'primary', disabled: ro }), 'exc:save');
      const count = (v.items || []).length;
      fill(body,
        message ? banner('ok', message) : null,
        v.from ? null : h('p', { class: 'app-hint', text: 'Pull evidence to see the accounts the MFA checks name. You can still add accounts by name.' }),
        rows.length ? h('table', { class: 'app-table app-bld-exc-t' },
          h('caption', { text: count ? `${count} ${count === 1 ? 'account' : 'accounts'} excluded for this client` : 'No accounts excluded for this client' }),
          h('thead', null, h('tr', null, ['Exclude', 'Account', 'Named in', 'Reason'].map(t => h('th', { scope: 'col', text: t })))),
          tbody) : h('p', { text: 'No account is named in the MFA checks of the newest pull.' }),
        ro ? h('p', { class: 'app-hint', text: 'This version is issued: it keeps the exclusions it was issued with.' }) : h('div', { class: 'app-field' },
          h('label', { for: `${id}-an`, text: 'Add an account by name' }), addName, h('div', { class: 'app-actions' }, addBtn)),
        err,
        ro ? null : h('div', { class: 'app-actions' }, saveBtn),
        status);

      async function save() {
        const items = [];
        const missing = [];
        for (const tr of tbody.children) {
          const tick = tr.querySelector('input[type=checkbox]');
          if (!tick.checked) continue;
          const reason = tr.querySelector('select').value;
          if (!reason) missing.push(tick.dataset.name);
          const prior = listed.get(tick.dataset.name.toLowerCase());
          items.push({ name: tick.dataset.name, reason, note: prior ? prior.note || '' : '' });
        }
        if (missing.length) {
          err.hidden = false;
          err.textContent = `Choose why ${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} excluded: service, break-glass or MSP account.`;
          return;
        }
        err.hidden = true;
        status.textContent = 'Saving…';
        try { await window.lgcr.exclusions.save({ items }); } catch (e) {
          status.textContent = '';
          err.hidden = false;
          err.textContent = `Couldn’t save: ${errorText(e)}`;
          return;
        }
        const msg = items.length ? `${items.length} ${items.length === 1 ? 'account' : 'accounts'} excluded from the MFA counts for this client.` : 'No accounts are excluded from the MFA counts now.';
        if (typeof S.reload === 'function') await S.reload({ message: msg, focus: 'exc:save' });
        else { say(msg); load(msg); }
      }
    }
  };
})();
