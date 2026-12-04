// Report builder (WP12), editor pane: what the MSP writes, always beside (never instead of) what Liongard found.
//
// A control opens as two parts (UX §5, spec S6):
//   1. The LOCKED evidence block: status word, why, what was tested, what Liongard can't see, each check with its
//      population and evidence age, and any attestation or accepted risk. Nothing here is editable (GR-1): there is no
//      "override status" anywhere.
//   2. The MSP blocks: commentary (a native <textarea>, the D14 Markdown subset; main escapes and parses it), then
//      Attest…, Accept risk… and Add finding. Attest is offered only where the control awaits an attestation or has no
//      evidence; Accept risk only where Liongard shows FAIL or IN PART (D19, edits.js rules). Each opens a dialog.
// Sections open their own editors: cover settings, the executive narrative under the locked facts, findings,
// recommendations, governance answers, hidden control groups, sign-off. Locked sections say why they are locked.
//
// Autosave: text fields save when they lose focus (blur), never per keystroke. Saving updates the outline, the
// warnings and the preview, and says "Draft · saved 10:44" once (screen.js). The field keeps focus and its text.
// Linter warnings (D12) show under the text they are about, each with Acknowledge ("this word or number is mine").
'use strict';

(function () {
  const B = window.LGCR_BUILDER = window.LGCR_BUILDER || {};
  const { h, btn, banner, icon, confirmDialog } = window.App;
  const ST = window.LGCR_STATUS;

  const MD_HINT = 'Shown to the client in a block labelled as yours. You can use **bold**, *italic* and lines starting "- " for bullets. Links print as text with their address. No HTML.';
  const GUARD = 'Your text sits beside Liongard’s result. It can’t change the result.';
  const SEVERITY = [['critical', 'Critical'], ['high', 'High'], ['medium', 'Medium'], ['low', 'Low']];
  const mspName = S => (S.model && S.model.msp && S.model.msp.name) || 'your IT provider';

  // ---------- Autosaving fields ----------
  // field(S, { id, label, value, op(value) → Op | Op[], multiline, hint, max, warn, fk, rows }) → wrapper element.
  // Saves on blur (and on change for <select>) when the value differs from the last saved one.
  function field(S, o) {
    const hintId = `${o.id}-h`;
    const hints = [o.hint, o.guard ? GUARD : null].filter(Boolean);
    const el = o.options
      ? h('select', { id: o.id, disabled: S.readOnly, 'aria-describedby': hints.length ? hintId : null }, o.options.map(([v, l]) => h('option', { value: v, text: l, selected: String(o.value ?? '') === v })))
      : o.multiline
        ? h('textarea', { id: o.id, rows: String(o.rows || 6), maxlength: String(o.max || 20000), disabled: S.readOnly, placeholder: o.placeholder || null, 'aria-describedby': hints.length ? hintId : null })
        : h('input', { type: 'text', id: o.id, maxlength: String(o.max || 200), disabled: S.readOnly, autocomplete: 'off', 'aria-describedby': hints.length ? hintId : null });
    if (!o.options) el.value = o.value || '';
    el._saved = el.value;
    B.fk(el, o.fk || `fld:${o.id}`);
    const commit = () => S.autosave(el, () => o.op(el.value));
    if (o.options) el.addEventListener('change', commit); else el.addEventListener('blur', commit);
    // Character limit: said once when reached, never per key (accessibility §5).
    const limit = h('p', { class: 'app-hint', hidden: true, text: `This field is at its limit of ${(o.max || 20000).toLocaleString('en-GB')} characters.` });
    if (o.multiline) el.addEventListener('input', () => { const at = el.value.length >= (o.max || 20000); if (at && limit.hidden) window.App.announce(limit.textContent); limit.hidden = !at; });
    return h('div', { class: 'app-field' },
      h('label', { for: o.id, text: o.label }),
      hints.length ? h('p', { class: 'app-hint', id: hintId, text: hints.join(' ') }) : null,
      el, limit, o.warn ? B.warnSlot(S, o.warn) : null);
  }
  B.field = field;

  // ---------- Linter warnings (D12, AC-17) ----------
  // A slot shows the warnings for one MSP text: 'narrative', 'commentary:<controlKey>', 'finding:<id>', 'rec:<id>'.
  const blockIdOf = (S, token) => {
    const m = S.model;
    if (!m) return null;
    if (token === 'narrative') { const b = m.blocks.narrative; return b && b.origin === 'msp' ? b.id : null; }
    // Must-fix one-report-per-framework: one framework's own narrative (draft.narratives[packId]).
    if (token.startsWith('narrative:')) { const b = (S.draft.narratives || {})[token.slice(10)]; return b ? b.id : null; }
    if (token.startsWith('commentary:')) { const b = m.blocks[token]; return b ? b.id : null; }
    if (token.startsWith('finding:') || token.startsWith('rec:')) return token.slice(token.indexOf(':') + 1);
    return null;
  };
  B.warnSlot = (S, token) => { const slot = h('div', { class: 'app-bld-warns', tabindex: '-1', dataset: { warnFor: token } }); B.fillWarnings(S, slot); return slot; };
  B.fillWarnings = (S, slot) => {
    const id = blockIdOf(S, slot.dataset.warnFor);
    const list = id && S.lint ? S.lint.warnings.filter(w => w.blockId === id) : [];
    window.App.fill(slot, list.length ? warningList(S, list, () => slot) : null);
  };
  B.refreshWarnings = S => { document.querySelectorAll('[data-warn-for]').forEach(slot => B.fillWarnings(S, slot)); };

  function warningList(S, list, back) {
    return h('ul', { class: 'app-bld-wlist', 'aria-label': 'Wording warnings' }, list.map(w => h('li', { class: `app-bld-w${w.acknowledged ? ' is-acked' : ''}` },
      icon(w.acknowledged ? 'check' : 'warn', 'app-bld-w-ic'),
      h('div', { class: 'app-bld-w-b' },
        h('p', { class: 'app-bld-w-m', text: w.message }),
        w.acknowledged
          ? h('p', { class: 'app-hint', text: `Acknowledged by ${(w.ack && w.ack.by) || 'you'}${w.ack && w.ack.at ? ` on ${ST.dateText(w.ack.at)}` : ''}.` })
          : S.readOnly ? null : B.fk(btn('Acknowledge: this is my wording', () => S.save([{ op: 'ack', warning: { id: w.id, code: w.code, term: w.term } }],
            { message: 'Warning acknowledged.', keepEditor: true, fallbackFocus: back })), `ack:${w.id}`)))));
  }

  // ---------- Carried-forward text (D18, GR-8) ----------
  function carriedBanner(S, carried, id, what) {
    if (!carried || carried.confirmed) return null;
    const lines = [`${what} came from the last issued version. It stays out of the export until you confirm it still holds.`];
    if (carried.statusChanged) lines.push(`The control’s status changed since then (${carried.statusThen || '?'} → ${carried.statusNow || '?'}): your text may be out of date.`);
    return banner('warn', carried.label || 'Carried: confirm', lines, S.readOnly ? [] : [B.fk(btn('Confirm this text', () => S.save([{ op: 'confirm', id }], { message: 'Carried text confirmed.' }), { kind: 'primary' }), `conf:${id}`)]);
  }

  // ---------- Headings ----------
  function head(S, title, sub, chipEl) {
    return h('div', { class: 'app-bld-ed-h' },
      B.fk(h('h2', { id: 'edTitle', class: 'app-bld-pane-t app-bld-ed-t', tabindex: '-1' }, h('span', { text: title }), chipEl ? ' ' : null, chipEl || null), 'ed:title'),
      sub ? h('p', { class: 'app-hint', text: sub }) : null);
  }
  const lockedBox = (title, ...kids) => h('section', { class: 'app-bld-locked', 'data-origin': 'liongard', 'aria-label': title },
    h('h3', { class: 'app-bld-box-t' }, icon('lock'), h('span', { text: title })), kids);
  const mspBox = (S, title, ...kids) => h('section', { class: 'app-bld-mspbox', 'aria-label': title },
    h('h3', { class: 'app-bld-box-t', text: title }), kids);
  const kv = rows => h('dl', { class: 'app-kv app-bld-kv' }, rows.filter(r => r && r[1] != null && r[1] !== '').map(([k, v]) => [h('dt', { text: k }), h('dd', null, v)]));

  // ---------- Dialog launchers ----------
  // Attestation (D19): who, role, document reference, date, expiry ≤ 12 months. Never a technical pass.
  function attestDialog(S, c) {
    const cur = S.model.register.attestations[c.key];
    return B.formDialog({
      title: `${cur ? 'Change the attestation' : 'Attest'} · ${c.id}`,
      intro: ['Attested: recorded by you, not a technical pass, expires after 12 months.', `${c.id} ${c.name}`],
      fields: [
        { name: 'who', label: 'Who confirms it', required: true, value: cur && cur.who, hint: 'The person at the client who confirms this, by name.' },
        { name: 'role', label: 'Their role', value: cur && cur.role },
        { name: 'document', label: 'Document or evidence reference', value: cur && cur.document, hint: 'For example "Access policy v3, approved 12 Oct 2026".' },
        { name: 'date', label: 'Date confirmed', type: 'date', required: true, value: (cur && cur.date) || B.today() },
        { name: 'expires', label: 'Expires (optional)', type: 'date', value: cur && cur.expires, hint: 'At most 12 months after the date. Left empty, it expires exactly 12 months after.' },
      ],
      submit: 'Save attestation',
      onSubmit: v => S.save([{ op: 'attest', controlKey: c.key, who: v.who, role: v.role, document: v.document, date: v.date, ...(v.expires ? { expires: v.expires } : {}) }],
        { message: `Attestation saved for ${c.id}. It prints as ATTESTED, never as a pass.`, focus: 'act:attest' }),
      returnKey: 'act:attest',
    });
  }
  // Accepted risk (D19): the control keeps FAIL and adds RISK ACCEPTED; it still counts as a fail.
  function riskDialog(S, c) {
    const cur = S.model.register.risks[c.key];
    return B.formDialog({
      title: `${cur ? 'Change the accepted risk' : 'Accept risk'} · ${c.id}`,
      intro: ['The control keeps its FAIL and adds RISK ACCEPTED. It still counts in the fail total.', `${c.id} ${c.name}`],
      fields: [
        { name: 'approver', label: 'Client approver', required: true, value: cur && cur.approver, hint: 'The person at the client who accepts the risk.' },
        { name: 'reason', label: 'Reason', type: 'textarea', required: true, value: cur && cur.reason, max: 2000, rows: 3 },
        { name: 'until', label: 'Accepted until', type: 'date', required: true, value: (cur && cur.until) || B.plusDays(B.today(), 90), hint: 'A date in the future. After it, the control prints as plain FAIL again.' },
        { name: 'compensating', label: 'Compensating controls (optional)', type: 'textarea', value: cur && cur.compensating, max: 2000, rows: 3 },
      ],
      submit: 'Save accepted risk',
      onSubmit: v => S.save([{ op: 'risk', controlKey: c.key, approver: v.approver, reason: v.reason, until: v.until, compensating: v.compensating }],
        { message: `Accepted risk saved for ${c.id}. It still prints as FAIL.`, focus: 'act:risk' }),
      returnKey: 'act:risk',
    });
  }
  // An MSP finding (GR-4: it can only add risk; no pass severity).
  function findingDialog(S, f, controls, returnKey) {
    return B.formDialog({
      title: f ? 'Change the finding' : 'Add a finding',
      intro: [`Shown to the client as “Finding raised by ${mspName(S)}”. A finding can only add risk: it never changes a Liongard result.`,
        controls && controls.length ? `Linked to ${controls.map(k => (S.model.locked.controls[k] || { id: k }).id).join(', ')}.` : null].filter(Boolean),
      fields: [
        { name: 'title', label: 'Title', required: true, value: f && f.title },
        { name: 'severity', label: 'Severity (your rating)', type: 'radio', required: true, value: f ? f.severity : 'medium', options: SEVERITY.map(([v, l]) => ({ value: v, label: l })) },
        { name: 'description', label: 'What you found', type: 'textarea', value: f && f.description, hint: MD_HINT },
        { name: 'recommendation', label: 'What to do', type: 'textarea', value: f && f.recommendation },
        { name: 'owner', label: 'Owner (optional)', value: f && f.owner },
        { name: 'due', label: 'Due (optional)', type: 'date', value: f && f.due },
        ...(f ? [{ name: 'status', label: 'Status', type: 'radio', value: f.status, options: [{ value: 'open', label: 'Open' }, { value: 'closed', label: 'Closed (prints under “Closed since the last report”)' }] }] : []),
      ],
      submit: f ? 'Save finding' : 'Add finding',
      onSubmit: v => S.save([{ op: 'finding', finding: { ...(f ? { id: f.id } : {}), title: v.title, severity: v.severity, description: v.description, recommendation: v.recommendation, owner: v.owner, due: v.due || '', controls: controls || [], ...(f ? { status: v.status || f.status } : {}) } }],
        { message: f ? 'Finding saved.' : 'Finding added.', focus: returnKey }),
      returnKey,
    });
  }
  // A recommendation, optionally tied to failing checks ("fix once, improve many", D21).
  function recDialog(S, r, returnKey) {
    const checks = Object.values(S.model.locked.checks).filter(k => ['fail', 'partial'].includes(k.status));
    return B.formDialog({
      title: r ? 'Change the recommendation' : 'Add a recommendation',
      intro: [`Shown as “Recommendation from ${mspName(S)}”. The Auditor template hides the price.`],
      fields: [
        { name: 'title', label: 'Title', required: true, value: r && r.title },
        { name: 'text', label: 'Detail', type: 'textarea', value: r && r.text, hint: MD_HINT },
        { name: 'priority', label: 'Priority', type: 'radio', value: (r && r.priority) || 'P2', options: [['P1', 'P1 (first)'], ['P2', 'P2'], ['P3', 'P3']].map(([value, label]) => ({ value, label })) },
        { name: 'effort', label: 'Effort', type: 'radio', value: (r && r.effort) || 'M', options: [['S', 'Small'], ['M', 'Medium'], ['L', 'Large']].map(([value, label]) => ({ value, label })) },
        { name: 'quarter', label: 'Target quarter (optional)', value: r && r.quarter, hint: 'For example "Q1 2027".' },
        { name: 'owner', label: 'Owner (optional)', value: r && r.owner },
        { name: 'price', label: 'Price (optional)', value: r && r.price },
        ...(checks.length ? [{ name: 'checks', label: 'Fixes these failing checks (optional)', type: 'checkboxes', value: (r && r.checks) || [], options: checks.map(k => ({ value: k.key, label: `${k.name} (${k.word})` })) }] : []),
      ],
      submit: r ? 'Save recommendation' : 'Add recommendation',
      onSubmit: v => S.save([{ op: 'recommendation', recommendation: { ...(r ? { id: r.id } : {}), title: v.title, text: v.text, priority: v.priority || 'P2', effort: v.effort || 'M', quarter: v.quarter, owner: v.owner, price: v.price, checks: v.checks || [] } }],
        { message: r ? 'Recommendation saved.' : 'Recommendation added.', focus: returnKey }),
      returnKey,
    });
  }
  // A governance answer (GV-xx), answered once per client; "yes" attests every control citing it (never a pass).
  function govDialog(S, lcc, name, returnKey) {
    const cur = S.model.register.governance[lcc];
    return B.formDialog({
      title: `Governance: ${name || lcc}`,
      intro: ['Answered once for this client and reused in every report. “Yes” records an attestation on every control that cites it: ATTESTED, never a technical pass.'],
      fields: [
        { name: 'answer', label: 'Answer', type: 'radio', required: true, value: cur && cur.answer, options: [['yes', 'Yes'], ['partly', 'Partly'], ['no', 'No']].map(([value, label]) => ({ value, label })) },
        { name: 'who', label: 'Who confirms it', required: true, value: cur && cur.who },
        { name: 'role', label: 'Their role', value: cur && cur.role },
        { name: 'document', label: 'Document reference', value: cur && cur.document },
        { name: 'date', label: 'Date confirmed', type: 'date', required: true, value: (cur && cur.date) || B.today() },
        { name: 'expires', label: 'Expires (optional)', type: 'date', value: cur && cur.expires, hint: 'At most 12 months after the date.' },
      ],
      submit: 'Save answer',
      onSubmit: v => S.save([{ op: 'governance', lcc, answer: v.answer, who: v.who, role: v.role, document: v.document, date: v.date, ...(v.expires ? { expires: v.expires } : {}) }], { message: 'Governance answer saved.', focus: returnKey }),
      returnKey,
    });
  }
  B.dialogs = { attestDialog, riskDialog, findingDialog, recDialog, govDialog };

  const removeBtn = (S, label, what, op, msg, key) => B.fk(btn(label, async () => {
    if (!(await confirmDialog({ title: `${label}?`, body: what, confirm: label, danger: true }))) return;
    await S.save([op], { message: msg, fallbackFocus: () => document.getElementById('edTitle') });
  }, { kind: 'danger' }), key);

  // ---------- A control ----------
  // Attest where the control awaits an attestation, isn't assessed, or has no evidence (not CE+ assessor tests).
  // ---------- Your input panel ----------
  const WHO = { client: ['The client', 'you can record their statement for them'], msp: ['You (the IT provider)', ''], thirdParty: ['A third party (assessor or tester)', ''], third: ['A third party (assessor or tester)', ''] };
  function inputPanel(S, c, input, att) {
    const o = c.outside || {};
    const [who, whoNote] = WHO[o.owner] || WHO.client;
    const focusNote = () => { const el = document.getElementById('ctlComment'); if (el) { el.focus(); if (el.scrollIntoView) el.scrollIntoView({ block: 'center' }); } };
    if (input.state === 'statement' || input.state === 'note') {
      return h('section', { class: 'app-bld-yi-panel is-done', 'aria-labelledby': 'yiT' },
        h('h3', { id: 'yiT', class: 'app-bld-box-t' }, icon('check'), h('span', { text: 'Your input is recorded' })),
        input.state === 'statement' && att
          ? h('p', { class: 'app-bld-yi-rec', text: `Attested by ${att.who}${att.role ? `, ${att.role}` : ''}${att.document ? ` · Document: ${att.document}` : ''} · ${att.date} · expires ${att.expires}` })
          : h('p', { class: 'app-bld-yi-rec', text: 'Your note is beside the result in the report. Record a statement as well if the client confirms it.' }),
        h('p', { class: 'app-hint', text: input.state === 'statement' ? 'Prints as ATTESTED: a statement, never a technical pass. It also appears in the attestation register.' : 'Prints in a block labelled as yours, beside NOT ASSESSED. It can’t change the result.' }),
        !S.readOnly && input.state === 'note' && canAttest(c) ? h('div', { class: 'app-actions' }, B.fk(btn('Record a statement (attest)…', () => attestDialog(S, c)), 'yi:attest')) : null);
    }
    if (input.state === 'assessor') {
      return h('section', { class: 'app-bld-yi-panel', 'aria-labelledby': 'yiT' },
        h('h3', { id: 'yiT', class: 'app-bld-box-t' }, h('span', { text: 'An assessor performs this test' })),
        h('p', { class: 'app-hint', text: 'Liongard can’t check it and it can’t be attested. You can add a note, for example what the Liongard pre-checks show.' }));
    }
    return h('section', { class: 'app-bld-yi-panel', 'aria-labelledby': 'yiT' },
      h('h3', { id: 'yiT', class: 'app-bld-box-t' }, h('span', { class: 'app-bld-yi-ic', 'aria-hidden': 'true', text: '✎' }), h('span', { text: 'Liongard can’t check this. Your input completes it.' })),
      h('p', { class: 'app-bld-yi-sub', text: 'Nothing in Liongard’s data shows this control, so the report prints it as outside Liongard’s view until you record a statement or a note. Your input prints as yours, beside Liongard’s result: a statement shows as ATTESTED, never as a pass.' }),
      kv([
        ['Who completes it', h('span', null, h('b', { text: who }), whoNote ? h('span', { class: 'app-muted', text: ` (${whoNote})` }) : null)],
        ['Evidence to supply', o.evidence || null],
        ['In the report', 'A statement prints as ATTESTED with who, role, document and expiry. A note prints beside the result, labelled as yours.'],
      ]),
      S.readOnly ? null : h('div', { class: 'app-actions' },
        canAttest(c) ? B.fk(btn('Record a statement (attest)…', () => attestDialog(S, c), { kind: 'primary' }), 'yi:attest') : null,
        B.fk(btn('Add a note instead', focusNote), 'yi:note'),
        canAttest(c) ? h('p', { class: 'app-hint', text: 'A statement lasts up to 12 months.' }) : null));
  }

  const canAttest = c => !c.assessorTest && (['awaiting', 'expired', 'na', 'attested', 'recorded'].includes(c.status) || c.noEvidence);
  // Accept risk only where Liongard shows FAIL or IN PART on a control it tests.
  const canRisk = c => ['full', 'partial'].includes(c.rating) && ['fail', 'partial', 'inpart', 'risk'].includes(c.status) && !c.noEvidence;
  B.canAttest = canAttest;
  B.canRisk = canRisk;

  function controlEditor(S, key) {
    const m = S.model;
    const c = m && m.locked.controls[key];
    if (!c) return [head(S, 'Control not found'), banner('warn', 'That control is not in this report.', 'Pick a control in the outline.')];
    const fw = m.locked.frameworks.find(f => f.id === c.packId) || {};
    const checks = (c.checks || []).map(k => m.locked.checks[k]).filter(Boolean);
    const b = m.blocks[`commentary:${key}`];
    const mspText = b && b.origin === 'msp' ? b.text : '';
    const mark = c.mark;
    const att = m.register.attestations[key];
    const risk = m.register.risks[key];
    const linked = m.findings.filter(f => (f.controls || []).includes(key));

    // Your input (4 Dec 2026, owner request): a control Liongard has no test for, in any framework, gets a panel saying
    // who completes it and with what (the model's `outside` block, from the pack), with Attest as the main action.
    const input = B.inputOf(S, c);
    const yourInput = input ? inputPanel(S, c, input, att) : null;
    const evidence = lockedBox('Liongard evidence (locked)',
      h('p', { class: 'app-hint', text: 'This comes from Liongard and the framework pack. You can’t change it; your text sits beside it.' }),
      kv([
        ['Status', B.chipOf(c)],
        ['Why', c.why || null],
        ['What Liongard tested', c.tested || null],
        ['What it can’t see', c.gap || null],
        mark && mark.kind === 'attested' ? ['Attestation', `${mark.label || 'Attested'}${mark.superseded ? ' · Superseded: evidence wins' : ''}${mark.expired ? ' · expired' : ''}`] : null,
        mark && mark.kind === 'risk' ? ['Accepted risk', `${mark.label || 'Risk accepted'}${mark.expired ? ' · expired: prints as plain FAIL' : ''}`] : null,
      ]),
      checks.length ? h('table', { class: 'app-table app-bld-checks-t' },
        h('caption', { text: 'Checks behind this control' }),
        h('thead', null, h('tr', null, ['Check', 'Result', 'Population', 'Evidence age'].map(t => h('th', { scope: 'col', text: t })))),
        h('tbody', null, checks.map(k => h('tr', null,
          h('th', { scope: 'row' }, h('span', { text: k.name }), k.evidence ? h('span', { class: 'app-bld-ev', text: k.evidence }) : null),
          h('td', null, ST.chip(document, { ...(ST.STATUS[k.unread ? 'noEvidence' : k.status === 'none' ? 'noEvidence' : k.status] || ST.STATUS.na), word: k.word })),
          h('td', { text: k.population || '–' }),
          h('td', { text: k.days == null ? 'never read' : k.days === 0 ? 'today' : `${ST.plural(k.days, 'day')} old` }))))) : null);

    const actions = [];
    if (!S.readOnly) {
      if (canAttest(c)) actions.push(B.fk(btn(att ? 'Change attestation…' : 'Attest…', () => attestDialog(S, c)), 'act:attest'));
      if (att) actions.push(removeBtn(S, 'Remove attestation', `The attestation on ${c.id} will be removed for this client.`, { op: 'unattest', controlKey: key }, 'Attestation removed.', 'act:unattest'));
      if (canRisk(c)) actions.push(B.fk(btn(risk ? 'Change accepted risk…' : 'Accept risk…', () => riskDialog(S, c)), 'act:risk'));
      if (risk) actions.push(removeBtn(S, 'Remove accepted risk', `The accepted risk on ${c.id} will be removed for this client.`, { op: 'unrisk', controlKey: key }, 'Accepted risk removed.', 'act:unrisk'));
      actions.push(B.fk(btn('Add finding…', () => findingDialog(S, null, [key], 'act:finding')), 'act:finding'));
    }
    if (c.assessorTest) actions.push(h('p', { class: 'app-hint', text: 'Performed by the Certification Body: this test can’t be attested.' }));

    // A note typed here completes the control: once the text field is saved (blur), the panel shows "recorded" straight
    // away (the editor isn't redrawn after a text-field save, so focus and the text stay put).
    if (yourInput && input.state !== 'assessor') queueMicrotask(() => {
      const ta = document.getElementById('ctlComment');
      if (!ta) return;
      ta.addEventListener('blur', () => setTimeout(() => {
        const cur = document.querySelector('.app-bld-yi-panel');
        if (!cur || !cur.isConnected) return;
        const now = att ? 'statement' : ta.value.trim() ? 'note' : 'needed';
        if (now !== (cur.classList.contains('is-done') ? (att ? 'statement' : 'note') : 'needed')) cur.replaceWith(inputPanel(S, c, { state: now }, att));
      }, 0));
    });
    return [
      head(S, `${c.id} ${c.name}`, `${fw.name || c.packKey} · ${(fw.groups && fw.groups[c.group]) || c.group}`, B.chipOf(c)),
      c.hidden ? banner('info', 'This control’s group is hidden.', `It still prints, in Appendix D (${['fail', 'risk', 'partial', 'inpart'].includes(c.status) ? 'Open findings' : 'Excluded'}). Show the group again from the Control-by-control evidence section.`) : null,
      yourInput,
      evidence,
      mspBox(S, `Your blocks (shown as “${mspName(S)}”)`,
        b ? carriedBanner(S, b.carried, b.id, 'This commentary') : null,
        field(S, { id: 'ctlComment', label: `Commentary from ${mspName(S)}`, value: mspText, multiline: true, hint: MD_HINT, guard: true, warn: `commentary:${key}`, fk: `cm:${key}`,
          placeholder: input && input.state !== 'assessor' ? `Describe how the client meets this, and where the evidence is kept.${c.outside && c.outside.evidence ? ` Evidence to name: ${c.outside.evidence}` : ''}` : null,
          op: v => ({ op: 'commentary', controlKey: key, text: v.trim() ? v : null }) }),
        actions.length ? h('div', { class: 'app-actions' }, actions) : null,
        linked.length ? h('div', { class: 'app-bld-linked' }, h('h4', { text: 'Findings linked to this control' }),
          h('ul', { class: 'app-list' }, linked.map(f => h('li', null, h('b', { text: f.title }), ` · ${f.severity} · ${f.status}`)))) : null),
      B.citesMfa && B.citesMfa(c) ? B.exclusionsBox(S) : null,   // L22
    ];
  }

  // L11: the paper follows the client (first-listed country), unless the report sets its own; main resolves it into
  // model.meta.paper ({ label: "A4, from client country GB", auto: { label } }).
  const paperOf = S => (S.model && S.model.meta && S.model.meta.paper) || null;
  const paperAuto = S => { const p = paperOf(S); return p && p.auto && p.auto.label ? `Automatic: ${p.auto.label}` : 'Automatic (from the client’s country)'; };
  const paperHint = S => { const p = paperOf(S); return p && p.label ? `This report prints on ${p.label}.` : 'The paper follows the client’s first-listed country: US Letter for the US and Canada, A4 elsewhere.'; };

  // ---------- Sections ----------
  function coverEditor(S) {
    const d = S.draft;
    return [
      head(S, 'Cover', 'The cover always carries the “Not a certification” box, the coverage line per framework and the provenance line. Those can’t be changed.'),
      mspBox(S, 'Report settings',
        field(S, { id: 'cvTitle', label: 'Title', value: d.title, op: v => ({ op: 'meta', title: v || 'Cyber security compliance: technical pre-assessment' }) }),
        field(S, { id: 'cvPeriod', label: 'Period (optional)', value: d.cover.period, hint: 'For example "Q4 2026".', op: v => ({ op: 'meta', period: v }) }),
        field(S, { id: 'cvClass', label: 'Classification (optional)', value: d.cover.classification, hint: 'Printed on the cover. Left empty, it reads "Confidential · Prepared for <client>".', op: v => ({ op: 'meta', classification: v }) }),
        field(S, { id: 'cvTemplate', label: 'Template', value: d.template, options: [['qbr', 'QBR / Board (controls as one-line rows)'], ['auditor', 'Auditor evidence pack (everything expanded)']], op: v => ({ op: 'meta', template: v }) }),
        field(S, { id: 'cvLang', label: 'Report language', value: d.language || '', options: langOptions(S), hint: langHint(S, d.language), op: v => ({ op: 'meta', language: v || (S.clientLang && S.clientLang.language) || null }) }),
        field(S, { id: 'cvPage', label: 'Page size', value: d.pageSize || '', options: [['', paperAuto(S)], ['A4', 'A4 (set for this report)'], ['Letter', 'US Letter (set for this report)']], hint: paperHint(S), op: v => ({ op: 'meta', pageSize: v || null }) }),
        // Must-fix one-report-per-framework: shown with 2 or more frameworks (one framework is one report either way).
        (d.frameworks || []).length >= 2 ? field(S, { id: 'cvLayout', label: 'Report layout', value: d.layout === 'perFramework' ? 'perFramework' : 'combined',
          options: [['perFramework', `A separate report for each framework (${d.frameworks.length} reports)`], ['combined', 'One combined report (management summary)']],
          hint: 'Separate reports are each complete for one assessor: own cover, results, controls, appendices and report ID, all from the same evidence. The combined report puts every framework in one document.',
          op: v => ({ op: 'meta', layout: v }) }) : null),
    ];
  }

  function summaryEditor(S) {
    const m = S.model;
    const sec = m && m.sections.find(s => s.id === 'summary');
    const nb = m && m.blocks.narrative;
    const mine = nb && nb.origin === 'msp' ? nb.text : '';
    const starter = nb && nb.origin === 'template' ? nb.text : null;
    const ta = field(S, { id: 'sumNarrative', label: `Narrative from ${mspName(S)}`, value: mine, multiline: true, rows: 10, hint: `${MD_HINT} Left empty, the report prints the starter summary written from the Liongard results.`, guard: true, warn: 'narrative', fk: 'fld:narrative',
      op: v => ({ op: 'narrative', text: v.trim() ? v : null }) });
    return [
      head(S, 'Executive summary', 'The “At a glance” facts come first and are locked. Your narrative prints below them.'),
      sec && sec.facts ? lockedBox('At a glance (locked)', kv(sec.facts.map(f => [f.label, f.text]))) : null,
      perFrameworkNarrative(S),
      mspBox(S, (S.view && S.view.layout === 'perFramework') ? 'Your narrative (shared by every report)' : 'Your narrative',
        nb ? carriedBanner(S, nb.carried, nb.id, 'This narrative') : null,
        ta,
        starter && !S.readOnly ? h('div', { class: 'app-actions' }, btn('Start from the starter summary', () => {
          const el = document.getElementById('sumNarrative');
          el.value = starter;
          el.focus();
          window.App.announce('Starter summary copied into the narrative. It saves when you leave the field.');
        })) : null,
        starter ? h('details', { class: 'app-details' }, h('summary', { text: 'The starter summary (prints while your narrative is empty)' }), h('p', { class: 'app-bld-pre', text: starter })) : null),
    ];
  }

  // Must-fix one-report-per-framework: the shared narrative prints in every framework's report unless that framework
  // has its own. One toggle button per framework picks which override is edited; empty text goes back to the shared one.
  function perFrameworkNarrative(S) {
    const reps = (S.view && S.view.layout === 'perFramework' && S.view.reports) || [];
    if (!reps.length) return null;
    if (!S.narFw || !reps.some(r => r.packId === S.narFw)) S.narFw = reps[0].packId;
    const cur = reps.find(r => r.packId === S.narFw);
    const own = (S.draft.narratives || {})[cur.packId];
    const ta = field(S, { id: `sumNarrative-${cur.packId}`, label: `Narrative for the ${cur.name} report only`, value: own ? own.text : '', multiline: true, rows: 6,
      hint: `${MD_HINT} Left empty, the ${cur.name} report prints the shared narrative below.`, guard: true, warn: `narrative:${cur.packId}`, fk: `fld:narrative:${cur.packId}`,
      op: v => ({ op: 'narrative', packId: cur.packId, text: v.trim() ? v : null }) });
    const tabs = h('div', { class: 'app-bld-pv-fw', role: 'group', 'aria-label': 'Which framework report’s narrative to edit' },
      reps.map(r => B.fk(h('button', { type: 'button', class: 'app-btn app-btn--secondary app-bld-pv-fw-b', 'aria-pressed': String(r.packId === cur.packId), title: r.name,
        on: { click: () => { if (S.narFw === r.packId) return; S.narFw = r.packId; B.renderEditor(S); B.refocus(`nar:${r.packId}`, () => null); } } },
      `${r.code || r.key}${(S.draft.narratives || {})[r.packId] ? ' (own text)' : ''}`), `nar:${r.packId}`)));
    return mspBox(S, 'Narrative for one framework’s report (optional)',
      h('p', { class: 'app-hint', text: `This draft makes ${reps.length} separate reports. Each prints the shared narrative unless you write one for it here.` }),
      tabs, own ? carriedBanner(S, own.carried, own.id, 'This narrative') : null, ta);
  }

  function findingsEditor(S) {
    const m = S.model;
    const sec = m.sections.find(s => s.id === 'findings') || {};
    const checks = sec.checks || [];
    return [
      head(S, 'Key findings', 'Each failing or in-part check is listed once, with the framework controls it affects. Your findings follow, badged as yours.'),
      lockedBox('Failing and in-part checks (locked)', checks.length
        ? h('ul', { class: 'app-list' }, checks.map(k => h('li', null, h('b', { text: k.name }), ` · ${k.word} · ${k.population || ''}`)))
        : h('p', { text: 'No failing or in-part checks.' })),
      mspBox(S, `Findings from ${mspName(S)}`,
        m.findings.length ? h('ul', { class: 'app-bld-cards' }, m.findings.map(f => h('li', { class: 'app-bld-card' },
          h('h4', { text: f.title }),
          h('p', { class: 'app-hint', text: `${(SEVERITY.find(s => s[0] === f.severity) || [0, f.severity])[1]} · ${f.status === 'closed' ? 'Closed' : 'Open'}${f.owner ? ` · Owner: ${f.owner}` : ''}${f.due ? ` · Due ${f.due}` : ''}${(f.controlStatus || []).length ? ` · Linked: ${f.controlStatus.map(x => `${(m.locked.controls[x.key] || { id: x.key }).id} (${x.word})`).join(', ')}` : ''}` }),
          carriedBanner(S, f.carried, f.id, 'This finding'),
          B.warnSlot(S, `finding:${f.id}`),
          S.readOnly ? null : h('div', { class: 'app-actions' },
            B.fk(btn('Edit…', () => findingDialog(S, f, f.controls, `fe:${f.id}`)), `fe:${f.id}`),
            removeBtn(S, 'Remove finding', `“${f.title}” will be removed from this report.`, { op: 'removeFinding', id: f.id }, 'Finding removed.', `fr:${f.id}`)))))
          : h('p', { class: 'app-hint', text: 'No findings of your own yet.' }),
        S.readOnly ? null : h('div', { class: 'app-actions' }, B.fk(btn('Add finding…', () => findingDialog(S, null, [], 'act:newFinding'), { kind: 'primary', icon: 'plus' }), 'act:newFinding'))),
    ];
  }

  function recsEditor(S) {
    const m = S.model;
    return [
      head(S, 'Recommendations and remediation plan', 'Fixes are grouped “fix once, improve many”. Your plan items carry priority, effort, quarter and owner.'),
      mspBox(S, `Recommendations from ${mspName(S)}`,
        m.recommendations.length ? h('ul', { class: 'app-bld-cards' }, m.recommendations.map(r => h('li', { class: 'app-bld-card' },
          h('h4', { text: r.title }),
          h('p', { class: 'app-hint', text: [r.priority, `effort ${r.effort}`, r.quarter, r.owner && `Owner: ${r.owner}`, r.price && `Price: ${r.price}`].filter(Boolean).join(' · ') }),
          carriedBanner(S, r.carried, r.id, 'This recommendation'),
          B.warnSlot(S, `rec:${r.id}`),
          S.readOnly ? null : h('div', { class: 'app-actions' },
            B.fk(btn('Edit…', () => recDialog(S, r, `re:${r.id}`)), `re:${r.id}`),
            removeBtn(S, 'Remove recommendation', `“${r.title}” will be removed from this report.`, { op: 'removeRecommendation', id: r.id }, 'Recommendation removed.', `rr:${r.id}`)))))
          : h('p', { class: 'app-hint', text: 'No recommendations of your own yet.' }),
        S.readOnly ? null : h('div', { class: 'app-actions' }, B.fk(btn('Add recommendation…', () => recDialog(S, null, 'act:newRec'), { kind: 'primary', icon: 'plus' }), 'act:newRec'))),
    ];
  }

  function needsEditor(S) {
    const m = S.model;
    const sec = m.sections.find(s => s.id === 'needs') || { awaiting: [], risks: [], governance: [] };
    for (const g of sec.governance || []) S.govNames[g.lcc] = g.name;
    const answered = Object.entries(m.register.governance || {});
    const fwName = id => (m.locked.frameworks.find(f => f.id === id) || { name: id }).name;
    return [
      head(S, 'What we need from you', 'Attestations the client still owes, risks to sign off again, and governance questions. Governance answers are kept for this client and reused every quarter.'),
      lockedBox('Statements still needed (locked)', (sec.awaiting || []).length
        ? h('ul', { class: 'app-list' }, sec.awaiting.map(a => h('li', null, `${fwName(a.packId)}: ${ST.plural(a.controls.length, 'control')} awaiting an attestation`)))
        : h('p', { text: 'No control is awaiting an attestation.' })),
      mspBox(S, 'Governance questions',
        (sec.governance || []).length ? h('ul', { class: 'app-bld-rows' }, sec.governance.map(g => h('li', { class: 'app-bld-rowi' },
          h('span', { class: 'app-bld-rowi-t' }, h('b', { text: g.name }), h('span', { class: 'app-hint', text: ` ${g.lcc}${g.expired ? ' · answer expired' : ' · not answered'}` })),
          S.readOnly ? null : B.fk(btn('Answer…', () => govDialog(S, g.lcc, g.name, `gv:${g.lcc}`)), `gv:${g.lcc}`))))
          : h('p', { class: 'app-hint', text: 'Every governance question for these frameworks is answered.' }),
        answered.length ? [h('h4', { text: 'Answered for this client' }), h('ul', { class: 'app-bld-rows' }, answered.map(([lcc, a]) => h('li', { class: 'app-bld-rowi' },
          h('span', { class: 'app-bld-rowi-t' }, h('b', { text: S.govNames[lcc] || lcc }), h('span', { class: 'app-hint', text: ` ${a.answer} · ${a.who} · until ${a.expires}` })),
          S.readOnly ? null : [B.fk(btn('Change…', () => govDialog(S, lcc, S.govNames[lcc], `gvc:${lcc}`)), `gvc:${lcc}`),
            removeBtn(S, 'Clear answer', 'The answer will be removed for this client.', { op: 'ungovern', lcc }, 'Governance answer cleared.', `gvx:${lcc}`)])))] : null),
    ];
  }

  function controlsSectionEditor(S) {
    const m = S.model;
    const hidden = S.draft.hiddenGroups || [];
    return [
      head(S, 'Control-by-control evidence', 'Every control of every framework prints exactly once. Hiding a group moves its failing and in-part controls to “Open findings” and the rest to “Excluded” with your reason; nothing disappears.'),
      h('p', { class: 'app-hint', text: 'Pick a control in the outline to add commentary, attest it or accept a risk.' }),
      m.locked.frameworks.map(fw => mspBox(S, `${fw.name}: control groups`,
        h('ul', { class: 'app-bld-rows' }, Object.entries(fw.groups || {}).map(([g, title]) => {
          const hid = hidden.find(x => x.packId === fw.id && x.group === g);
          return h('li', { class: 'app-bld-rowi' },
            h('span', { class: 'app-bld-rowi-t' }, h('b', { text: title }), h('span', { class: 'app-hint', text: hid ? ` · Hidden: ${hid.reason}` : ' · Shown' })),
            S.readOnly ? null : hid
              ? B.fk(btn('Show group', () => S.save([{ op: 'showGroup', packId: fw.id, group: g }], { message: `${title} shown again.`, focus: `grp:${fw.id}:${g}` })), `grp:${fw.id}:${g}`)
              : B.fk(btn('Hide group…', () => B.formDialog({
                title: `Hide ${title}`, intro: ['Its failing and in-part controls move to “Open findings”; the rest print under “Excluded” with this reason.'],
                fields: [{ name: 'reason', label: 'Reason (printed in the report)', required: true }], submit: 'Hide group',
                onSubmit: v => S.save([{ op: 'hideGroup', packId: fw.id, group: g, reason: v.reason }], { message: `${title} hidden.`, focus: `grp:${fw.id}:${g}` }),
                returnKey: `grp:${fw.id}:${g}`,
              })), `grp:${fw.id}:${g}`));
        })))),
      B.exclusionsBox && Object.values(m.locked.controls).some(c => B.citesMfa(c)) ? B.exclusionsBox(S) : null,   // L22
    ];
  }

  function signoffEditor(S) {
    const so = S.draft.signoff || {};
    const pb = so.preparedBy || { name: '', role: '' };
    const rb = so.reviewedBy || { name: '', role: '' };
    const val = id => (document.getElementById(id) || { value: '' }).value;
    const prepared = () => ({ op: 'signoff', preparedBy: { name: val('soPrepName'), role: val('soPrepRole') } });
    const reviewed = () => ({ op: 'signoff', reviewedBy: val('soRevName').trim() ? { name: val('soRevName'), role: val('soRevRole') } : null });
    return [
      head(S, 'Sign-off', 'Typed names. When “Prepared by” and “Reviewed by” are the same person, the report prints “Prepared and approved by”.'),
      mspBox(S, 'Names',
        h('div', { class: 'app-grid2' },
          field(S, { id: 'soPrepName', label: 'Prepared by', value: pb.name, op: prepared }),
          field(S, { id: 'soPrepRole', label: 'Their role', value: pb.role, op: prepared }),
          field(S, { id: 'soRevName', label: 'Reviewed by (optional)', value: rb.name, op: reviewed }),
          field(S, { id: 'soRevRole', label: 'Their role', value: rb.role, op: reviewed }))),
    ];
  }

  function resultsEditor(S) {
    const m = S.model;
    const F = m.locked.facts;
    const cols = [['evidenced', 'Evidenced'], ['pass', 'Pass'], ['part', 'In part'], ['fail', 'Fail'], ['attested', 'Attested'], ['awaiting', 'Awaiting'], ['na', 'Not assessed']];
    return [
      head(S, 'Results by framework', 'Locked: every report carries this table. There is no single compliance percentage.'),
      lockedBox('Results (locked)', h('table', { class: 'app-table' },
        h('caption', { text: 'Results by framework' }),
        h('thead', null, h('tr', null, h('th', { scope: 'col', text: 'Framework' }), cols.map(([, l]) => h('th', { scope: 'col', class: 'app-num', text: l })), h('th', { scope: 'col', class: 'app-num', text: 'Total' }))),
        h('tbody', null, m.locked.frameworks.map(fw => h('tr', null, h('th', { scope: 'row', text: fw.name }),
          cols.map(([k]) => h('td', { class: 'app-num', text: String(F[`fw.${fw.id}.${k}`] ?? 0) })), h('td', { class: 'app-num', text: String(F[`fw.${fw.id}.total`] ?? 0) })))))),
    ];
  }

  const LOCKED_TEXT = {
    basis: 'Always second, and locked: the pack scope text, “not a certification”, the sources and dates, unread areas, the recency rule and the status legend. Frameworks you left out print here with your reason.',
    changes: 'Shown only when an earlier issued version exists: real change, coverage change, framework change and your changes, computed from the two versions. Switch it off in the outline if you don’t want it.',
    working: 'Locked: the checks that pass on this evidence, with the controls they support.',   // S17 (model-lint)
    'appendix-sources': 'Locked: every evidence source and the date it was read.',
    'appendix-method': 'Locked: the method, the status legend and the glossary.',
    'appendix-technical': 'Names of people and devices print only in the Technical appendix edition, chosen when you issue or export.',
    'appendix-open': 'Lists failing and in-part controls from hidden groups (Open findings) and the rest (Excluded, with your reason). It turns on by itself when it isn’t empty.',
  };

  function sectionEditor(S, id) {
    const meta = B.SECTION[id] || { title: id };
    if (id === 'cover') return coverEditor(S);
    if (id === 'signoff') return signoffEditor(S);
    if (!S.model) return [head(S, meta.title), banner('info', 'Pull evidence to edit this section.', 'The section’s content is built from the Liongard results.')];
    if (id === 'summary') return summaryEditor(S);
    if (id === 'findings') return findingsEditor(S);
    if (id === 'recommendations') return recsEditor(S);
    if (id === 'needs') return needsEditor(S);
    if (id === 'controls') return controlsSectionEditor(S);
    if (id === 'results') return resultsEditor(S);
    return [head(S, meta.title), lockedBox(meta.locked ? 'Locked section' : 'Built from the results', h('p', { text: LOCKED_TEXT[id] || 'Built from the Liongard results.' })),
      h('p', { class: 'app-hint', text: 'See it in the preview.' })];
  }

  // Every wording warning in the report, with a button to the text it is about (from the toolbar).
  function warningsEditor(S) {
    const list = (S.lint && S.lint.warnings) || [];
    const open = list.filter(w => !w.acknowledged).length;
    const where = w => {
      const m = S.model;
      const t = B.targetOfBlock(S, w.blockId);
      if (!t) return null;
      const label = t.kind === 'control' ? `${(m.locked.controls[t.id] || { id: t.id }).id} commentary` : (B.SECTION[t.id] || { title: t.id }).title;
      return B.fk(h('button', { type: 'button', class: 'app-link', on: { click: () => S.select(t, { focusEditor: true }) } }, `Go to ${label}`), `wgo:${w.id}`);
    };
    return [
      head(S, 'Wording warnings', 'The linter flags assurance words, pass words on a control that isn’t a pass, and numbers that aren’t in the Liongard data. It never changes your text. Acknowledge a warning when the wording is deliberately yours; Issue waits until every warning is acknowledged.'),
      list.length ? [h('p', { class: 'app-hint', text: `${open} of ${list.length} not yet acknowledged.` }),
        h('ul', { class: 'app-bld-cards' }, list.map(w => h('li', { class: 'app-bld-card' }, warningList(S, [w], () => document.getElementById('edTitle')), where(w))))]
        : h('p', { text: 'No wording warnings.' }),
    ];
  }

  // Where a block lives: { kind: 'control', id: key } or { kind: 'section', id }.
  B.targetOfBlock = (S, id) => {
    const m = S.model;
    if (!m || !id) return null;
    if (m.blocks.narrative && m.blocks.narrative.id === id) return { kind: 'section', id: 'summary' };
    for (const [k, b] of Object.entries(m.blocks)) if (b.id === id && k.startsWith('commentary:')) return { kind: 'control', id: k.slice(11) };
    if (m.findings.some(f => f.id === id)) return { kind: 'section', id: 'findings' };
    if (m.recommendations.some(r => r.id === id)) return { kind: 'section', id: 'recommendations' };
    // A carried commentary is keyed by its control in the draft.
    for (const [k, b] of Object.entries(S.draft.commentary || {})) if (b.id === id || k === id) return { kind: 'control', id: k };
    return null;
  };

  // Draw the editor for the current selection.
  B.renderEditor = S => {
    const sel = S.sel;
    const body = sel.kind === 'control' ? controlEditor(S, sel.id) : sel.kind === 'warnings' ? warningsEditor(S) : sectionEditor(S, sel.id);
    window.App.fill(S.els.editor, S.readOnly ? banner('info', `Version ${S.draft.version} is issued and read-only.`, 'Correcting it makes a new version with a reason. Open Issue and export to start a correction or export this version.') : null, body);
  };
})();  // Report output language (i18n): English (UK/US) plus every locale file main offers (view.languages), labelled by
  // the shared picker (lang-picker.js, must-fix language-picker): own name first, then the English name, then
  // "(machine-translated, not yet reviewed)". A draft always has a language (report:create resolves the client default),
  // so there is no "Not chosen yet" option; only a draft whose language was cleared shows a first option naming the
  // client default, which picks it.
  function langOptions(S) {
    const L = window.LGCR_LANG;
    const list = (S.view && S.view.languages) || [];
    const opts = L.optionsOf(list, null).map(([v, l]) => [v, l]);
    if (!S.draft.language) {
      const def = S.clientLang || { language: 'en-GB', source: 'default' };
      opts.unshift(['', `Not set: choose one (client default: ${L.resolvedText(def, list)})`]);
    }
    return opts;
  }
  function langHint(S, lang) {
    const L = window.LGCR_LANG;
    const st = S.view && S.view.languageStatus;
    if (!lang || !st || st.reviewed) return `${L.HINT} The report’s own wording prints in this language. Your text prints as you type it. Framework text stays in its official English unless the framework owner publishes an official translation.`;
    return `${L.HINT} Machine-translated, not yet reviewed by a native speaker: the report says so on its About page. Framework text stays in its official English unless an official translation exists.`;
  }
