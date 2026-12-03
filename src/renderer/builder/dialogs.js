// Report builder (WP12): dialogs and focus helpers shared by the outline, the editor and the Issue screen.
//
// Every builder dialog is a native <dialog> opened with showModal (the browser keeps focus inside it), plus an
// explicit Tab/Shift+Tab wrap so the trap also holds where showModal isn't available. Esc closes. Focus goes back to
// the button that opened the dialog; when a save has re-drawn the editor meanwhile, it goes to the new button with the
// same focus key (data-fk), so the user never lands on <body> (AC-26, accessibility proposal §5 "Dialogs").
//
// formDialog() is the one form pattern (attest, accept risk, findings, recommendations, governance, hide group,
// correction): visible labels, hints tied with aria-describedby, required fields checked on submit, and an error
// summary at the top whose buttons move focus to each problem field (WCAG 3.3.1 / 3.3.3). The save itself happens
// in main (report:save); a refusal from main is shown in the same summary and the dialog stays open.
//
// Safety: every string reaches the page through App.h (textContent), never innerHTML.
'use strict';

(function () {
  const B = window.LGCR_BUILDER = window.LGCR_BUILDER || {};
  const doc = document;
  const { h, btn, errorText } = window.App;

  // ---------- Focus keys: stable names for elements that get re-drawn ----------
  // B.fk(el, 'ctl:c:CE:A4.R1') tags an element; B.focusKey() reads the focused element's key; B.refocus(key) finds the
  // element carrying that key now (after a re-draw) and focuses it. Keys are compared as strings, never as selectors.
  B.fk = (el, key) => { if (el && key) el.dataset.fk = key; return el; };
  B.focusKey = () => { const a = doc.activeElement; return a && a.dataset && a.dataset.fk ? a.dataset.fk : null; };
  B.byKey = key => (key ? [...doc.querySelectorAll('[data-fk]')].find(el => el.dataset.fk === key) || null : null);
  B.refocus = (key, fallback) => {
    const el = B.byKey(key);
    if (el && !el.disabled && el.isConnected) { el.focus(); return el; }
    const fb = typeof fallback === 'function' ? fallback() : fallback;
    if (fb && fb.focus) { if (!fb.hasAttribute('tabindex') && !/^(BUTTON|INPUT|TEXTAREA|SELECT|A)$/.test(fb.tagName)) fb.setAttribute('tabindex', '-1'); fb.focus(); }
    return fb || null;
  };

  // Elements Tab can reach inside a container (for the dialog trap and F6).
  const FOCUSABLE = 'button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[href],[tabindex]:not([tabindex="-1"])';
  B.focusables = root => [...root.querySelectorAll(FOCUSABLE)].filter(el => !el.closest('[hidden]'));

  let seq = 0;
  const uid = p => `${p}-${(++seq).toString(36)}`;

  // Open a <dialog>, trap focus, close on Esc. Returns { dlg, close(), closed: Promise }.
  function openDialog(dlg, { returnKey, returnTo, initial }) {
    const opener = doc.activeElement;
    const openerKey = returnKey || (opener && opener.dataset ? opener.dataset.fk : null);
    let done;
    const closed = new Promise(r => { done = r; });
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      dlg.remove();
      // Back to the opener; if a save re-drew it, to its replacement (same focus key); else the fallback.
      if (opener && opener.isConnected && !opener.disabled && opener.focus) opener.focus();
      else B.refocus(openerKey, returnTo);
      done();
    };
    const close = () => { if (typeof dlg.close === 'function' && dlg.open) dlg.close(); else finish(); };
    dlg.addEventListener('close', finish);
    dlg.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); close(); return; }
      if (e.key !== 'Tab') return;
      const list = B.focusables(dlg);
      if (!list.length) return;
      const first = list[0], last = list[list.length - 1];
      if (e.shiftKey && doc.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && doc.activeElement === last) { e.preventDefault(); first.focus(); }
      else if (!dlg.contains(doc.activeElement)) { e.preventDefault(); first.focus(); }
    });
    doc.body.append(dlg);
    if (typeof dlg.showModal === 'function') { try { dlg.showModal(); } catch { dlg.setAttribute('open', ''); } } else dlg.setAttribute('open', '');
    const first = (initial && initial()) || B.focusables(dlg)[0];
    if (first) first.focus();
    return { dlg, close, closed };
  }
  B.openDialog = openDialog;

  // ---------- The form dialog ----------
  // formDialog({ title, intro: string|Node|[...], fields: [Field], submit, danger, validate(values) → [{ name, message }],
  //              onSubmit(values) → Promise (throw to show main's message), returnKey, returnTo }) → Promise<values|null>
  // Field = { name, label, type: 'text'|'textarea'|'date'|'select'|'radio'|'checkboxes', required, value, hint,
  //           options: [{ value, label }], max, rows }
  function formDialog(spec) {
    const id = uid('fd');
    const ids = {};
    const inputs = {};
    const errs = {};
    const fieldEls = spec.fields.map(f => {
      const fid = ids[f.name] = `${id}-${f.name}`;
      const hintId = f.hint ? `${fid}-h` : null;
      const errEl = errs[f.name] = h('p', { class: 'app-bld-ferr', id: `${fid}-e`, hidden: true });
      const described = [hintId].filter(Boolean).join(' ') || null;
      const req = f.required ? h('span', { class: 'app-bld-req', text: ' (required)' }) : null;
      if (f.type === 'radio' || f.type === 'checkboxes') {
        const kind = f.type === 'radio' ? 'radio' : 'checkbox';
        const values = [f.value].flat().filter(v => v != null);
        const opts = (f.options || []).map((o, i) => {
          const oid = `${fid}-${i}`;
          const inp = h('input', { type: kind, id: oid, name: fid, value: o.value, checked: values.includes(o.value) });
          return h('div', { class: 'app-opt' }, inp, h('label', { for: oid, text: o.label }));
        });
        inputs[f.name] = { group: true, kind, el: null, all: () => [...doc.querySelectorAll(`input[name="${fid}"]`)] };
        const fs = h('fieldset', { class: 'app-bld-fs', id: fid, tabindex: '-1', 'aria-describedby': [described, `${fid}-e`].filter(Boolean).join(' ') },
          h('legend', null, f.label, req), f.hint ? h('p', { class: 'app-hint', id: hintId, text: f.hint }) : null,
          h('div', { class: f.type === 'radio' ? 'app-opts--row' : 'app-bld-checks' }, opts), errEl);
        inputs[f.name].el = fs;
        return fs;
      }
      let input;
      if (f.type === 'textarea') input = h('textarea', { id: fid, rows: String(f.rows || 4), maxlength: String(f.max || 20000) });
      else if (f.type === 'select') input = h('select', { id: fid }, (f.options || []).map(o => h('option', { value: o.value, text: o.label, selected: o.value === f.value })));
      else input = h('input', { type: f.type === 'date' ? 'date' : 'text', id: fid, maxlength: String(f.max || 200), autocomplete: 'off', placeholder: f.type === 'date' ? 'YYYY-MM-DD' : null });
      if (f.value != null && f.type !== 'select') input.value = String(f.value);
      if (f.required) input.setAttribute('aria-required', 'true');
      if (described) input.setAttribute('aria-describedby', described);
      inputs[f.name] = { el: input };
      return h('div', { class: 'app-field' }, h('label', { for: fid }, f.label, req), f.hint ? h('p', { class: 'app-hint', id: hintId, text: f.hint }) : null, input, errEl);
    });

    const valuesOf = () => {
      const out = {};
      for (const f of spec.fields) {
        const i = inputs[f.name];
        if (i.group) {
          const checked = i.all().filter(x => x.checked).map(x => x.value);
          out[f.name] = i.kind === 'radio' ? checked[0] || '' : checked;
        } else out[f.name] = i.el.value.trim ? (f.type === 'textarea' ? i.el.value : i.el.value.trim()) : i.el.value;
      }
      return out;
    };

    const summary = h('div', { class: 'app-errors', role: 'alert', tabindex: '-1', hidden: true });
    const okBtn = btn(spec.submit || 'Save', null, { kind: spec.danger ? 'danger' : 'primary', type: 'submit' });
    const noBtn = btn('Cancel', null, { kind: 'secondary' });
    const form = h('form', { class: 'app-bld-form', novalidate: true },
      summary,
      spec.intro ? h('div', { class: 'app-dialog-b', id: `${id}-d` }, [spec.intro].flat().filter(Boolean).map(t => (typeof t === 'string' ? h('p', { text: t }) : t))) : null,
      fieldEls,
      h('div', { class: 'app-actions app-dialog-a' }, noBtn, okBtn));
    const dlg = h('dialog', { class: 'app-dialog app-bld-dialog', 'aria-labelledby': `${id}-t`, 'aria-describedby': spec.intro ? `${id}-d` : null },
      h('h2', { id: `${id}-t`, text: spec.title }), form);

    // Show problems: the summary lists each one as a button that focuses its field; each field says it inline too.
    function showErrors(list) {
      for (const f of spec.fields) {
        const i = inputs[f.name];
        errs[f.name].hidden = true;
        (i.group ? i.el : i.el).removeAttribute('aria-invalid');
        if (!i.group) { if (f.hint) i.el.setAttribute('aria-describedby', `${ids[f.name]}-h`); else i.el.removeAttribute('aria-describedby'); }
      }
      summary.replaceChildren();
      if (!list.length) { summary.hidden = true; return; }
      for (const e of list.filter(x => x.name && inputs[x.name])) {
        const i = inputs[e.name];
        errs[e.name].textContent = e.message;
        errs[e.name].hidden = false;
        i.el.setAttribute('aria-invalid', 'true');
        if (!i.group) i.el.setAttribute('aria-describedby', [i.el.getAttribute('aria-describedby'), `${ids[e.name]}-e`].filter(Boolean).join(' '));
      }
      summary.append(h('h2', { text: list.length === 1 ? 'There is 1 problem' : `There are ${list.length} problems` }),
        h('ul', null, list.map(e => h('li', null, e.name && inputs[e.name]
          ? h('button', { type: 'button', class: 'app-link', on: { click: () => { const i = inputs[e.name]; (i.group ? (i.all()[0] || i.el) : i.el).focus(); } } }, e.message)
          : e.message))));
      summary.hidden = false;
      summary.focus();
    }

    return new Promise(resolve => {
      let result = null;
      const d = openDialog(dlg, { returnKey: spec.returnKey, returnTo: spec.returnTo, initial: () => { const f = spec.fields[0]; if (!f) return null; const i = inputs[f.name]; return i.group ? i.all().find(x => x.checked) || i.all()[0] : i.el; } });
      noBtn.addEventListener('click', () => d.close());
      form.addEventListener('submit', async e => {
        e.preventDefault();
        const v = valuesOf();
        const problems = [];
        for (const f of spec.fields) {
          const val = v[f.name];
          if (f.required && (Array.isArray(val) ? !val.length : !String(val || '').trim())) problems.push({ name: f.name, message: `${f.label}: ${f.type === 'radio' ? 'choose one' : 'fill this in'}.` });
          else if (f.type === 'date' && val && !/^\d{4}-\d{2}-\d{2}$/.test(val)) problems.push({ name: f.name, message: `${f.label}: write the date as YYYY-MM-DD.` });
        }
        if (!problems.length && spec.validate) problems.push(...(spec.validate(v) || []));
        if (problems.length) { showErrors(problems); return; }
        okBtn.disabled = true;
        try {
          if (spec.onSubmit) await spec.onSubmit(v);
          result = v;
          d.close();
        } catch (err) {
          okBtn.disabled = false;
          showErrors([{ name: null, message: errorText(err) }]);
        }
      });
      d.closed.then(() => resolve(result));
    });
  }
  B.formDialog = formDialog;

  // ---------- Dates for the dialogs (local calendar day, the user's own) ----------
  B.today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  B.plusDays = (iso, n) => { const t = Date.parse(`${iso}T00:00:00.000Z`) + n * 864e5; return new Date(t).toISOString().slice(0, 10); };
})();
