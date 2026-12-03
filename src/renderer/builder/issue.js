// S7 Issue and export (WP12; main side is WP10's ipc/export.js).
//
// Draft:  1. Pre-flight (GR-12, report:preflight). Every blocker is listed with what it is about and a "Fix" button
//            that opens the builder on the thing to fix (a control, the text with the warning, the cover's language
//            field) or the screen that fixes it (Brand, Collect evidence, Frameworks). Unread areas are a warning, never
//            a block, but Issue needs the box "Issue with N areas unread" ticked (sent as confirmUnread: N).
//         2. Edition: Client report (counts, no names; the default) or Technical appendix (names, D11). The technical
//            edition shows main's warning ("This file names N people and M devices at <client>") and needs a tick.
//         3. Issue: a confirm, then report:issue. Issuing freezes version n (model, MSP layer, HTML and PDF bytes, SHA-256
//            hashes); after it the report is read-only and a correction makes version n+1 with a reason (D7).
//         4. DRAFT exports (PDF, HTML, both CSVs), watermarked until issued (D8, AC-22).
// Issued: the exports of the frozen version (PDF in either page size, HTML, CSVs) and "Correct this version…".
// A failed export names the file and the reason, and leaves the draft untouched (Screens S7).
// Must-fix language-picker: "Language: Français (French) (machine-translated, not yet reviewed) · Change" shows before
// anything is issued or exported (lang-picker.js); a change saves the draft's language and re-runs the pre-flight.
// An issued version shows its language without Change (it is frozen).
// Must-fix one-report-per-framework: a "Layout: 3 separate reports, one per framework (CE, PCI, GDPR32)" line with Change
// (opens the builder's Cover field; a draft with 2 or more frameworks only). In that layout, PDF and HTML exports write
// one file per framework into one folder and Issue issues them all together; the CSVs stay one file each.
'use strict';

(function () {
  const B = window.LGCR_BUILDER = window.LGCR_BUILDER || {};
  const { h, btn, banner, pageHead, loading, errorText, go, fill, put, card, confirmDialog } = window.App;
  const ST = window.LGCR_STATUS;
  const say = text => window.App.announce(text);
  const SHOW_ITEMS = 8;   // items listed per blocker before "and N more"

  // Where a pre-flight item is fixed: builder params, or another screen.
  // The fix kind says which screen; the item's code (or fix.field) says which field on it. v0.1 review B7: the brand
  // kind covers both the logo alt text and the MSP name (A12 `mspName`), and the meta kind covers both the report
  // language and the sign-off "Prepared by" (A12 `preparedBy`), so each lands on its own field.
  function fixOf(reportId, item, it) {
    const kind = item.fix && item.fix.kind;
    const what = (item.fix && item.fix.field) || item.code;
    if (kind === 'brand' && (what === 'mspName' || what === 'name')) return { label: 'Add your MSP name', go: () => go('brand', { focus: 'mspName' }) };
    if (kind === 'meta' && what === 'preparedBy') return { label: 'Add who prepared it', go: () => go('builder', { reportId, select: 'section:signoff', focus: 'fld:soPrepName' }) };
    if (kind === 'control') return { label: `Open ${it.label}`, go: () => go('builder', { reportId, select: `control:${it.key}` }) };
    if (kind === 'block') {
      const sel = it.controlKey ? `control:${it.controlKey}` : `block:${it.blockId || it.key}`;
      return { label: 'Go to the text', go: () => go('builder', { reportId, select: sel }) };
    }
    if (kind === 'meta') return { label: 'Choose the report language', go: () => go('builder', { reportId, select: 'section:cover', focus: 'fld:cvLang' }) };
    if (kind === 'brand') return { label: 'Open Brand', go: () => go('brand', { focus: 'logoAlt' }) };   // WP13: lands on the alt text
    if (kind === 'run') return { label: 'Collect evidence', go: () => go('collect') };
    if (kind === 'frameworks') return { label: 'Open Frameworks', go: () => go('frameworks') };
    return null;
  }

  function itemList(reportId, entry) {
    const items = entry.items || [];
    const fixOne = !items.length ? fixOf(reportId, entry, {}) : null;
    return [
      items.length ? h('ul', { class: 'app-bld-pf-items' }, items.slice(0, SHOW_ITEMS).map(it => {
        const f = fixOf(reportId, entry, it);
        return h('li', null, h('span', { text: it.label || it.key }), f ? h('button', { type: 'button', class: 'app-link app-bld-fix', on: { click: f.go }, 'aria-label': `Fix: ${f.label === 'Go to the text' ? `${f.label} for “${it.label}”` : f.label}` }, 'Fix') : null);
      }), items.length > SHOW_ITEMS ? h('li', { class: 'app-hint', text: `and ${items.length - SHOW_ITEMS} more` }) : null) : null,
      fixOne ? h('div', { class: 'app-actions' }, btn(fixOne.label, fixOne.go)) : null,
    ];
  }

  // The four exports, for a draft (watermarked) or an issued version.
  function exportsCard(reportId, view, noteEl, nav) {
    const issued = view.draft.state === 'issued';
    const names = view.model && view.model.meta.names;
    const pageSel = h('select', { id: 'xpPage' }, [['', 'Report’s page size'], ['A4', 'A4'], ['Letter', 'US Letter']].map(([v, l]) => h('option', { value: v, text: l })));
    const run = (format, extra, label) => async e => {
      const b = e.currentTarget;
      b.disabled = true;
      fill(noteEl);
      try {
        const payload = { ...extra };
        if (format === 'pdf' && pageSel.value) payload.pageSize = pageSel.value;
        const r = await B.exportFile(reportId, format, payload, { names: issued ? null : names });
        if (!nav.alive()) return;
        if (!r) { say('Export cancelled. Nothing was saved.'); return; }
        fill(noteEl, banner('ok', B.savedText(r), r.derivedFrom ? `Printed from the frozen version (${r.derivedFrom}).` : null));
        say(B.savedText(r));
      } catch (err) {
        if (!nav.alive()) return;
        fill(noteEl, banner('error', `${label} wasn’t saved.`, [errorText(err), issued ? 'The issued version is unchanged.' : 'The draft is unchanged.']));
        say(`${label} wasn’t saved. ${errorText(err)}`);
      } finally { b.disabled = false; }
    };
    const D = issued ? '' : 'DRAFT ';
    const multi = view.layout === 'perFramework' && (view.reports || []).length ? view.reports.length : 0;   // one-report-per-framework
    return card(
      h('h2', { text: issued ? `Export version ${view.draft.version}` : 'Export a DRAFT' }),
      h('p', { class: 'app-hint', text: issued ? 'Exports of an issued version are its frozen bytes, checked against their recorded hashes first.' : 'Draft exports carry the DRAFT watermark on every page until the report is issued.' }),
      h('div', { class: 'app-field app-inline' }, h('label', { for: 'xpPage', text: 'PDF page size' }), pageSel),
      h('div', { class: 'app-actions' },
        btn(`Export ${D}PDF${multi ? `s (${multi})` : ''}`, run('pdf', {}, `The ${D}PDF${multi ? 's' : ''}`), { id: 'xpPdf' }),
        btn(`Export ${D}HTML${multi ? ` (${multi} files)` : ''}`, run('html', {}, `The ${D}HTML file${multi ? 's' : ''}`), { id: 'xpHtml' }),
        btn('Remediation list (CSV)', run('csv', { list: 'remediation' }, 'The remediation CSV'), { id: 'xpCsvR' }),
        btn('Gap list (CSV)', run('csv', { list: 'gaps' }, 'The gap CSV'), { id: 'xpCsvG' })));
  }

  // Evidence annex (3 Dec 2026): every item each check evaluated, pass and fail, with the value read, for the assessor.
  // Always names people and devices, so every export asks first. annex:status says whether the report's pull has the item
  // lists (pulls made before the annex existed don't) and how many rows there are.
  function annexCard(reportId, view, noteEl, nav) {
    const issued = view.draft.state === 'issued';
    const body = h('div', { class: 'app-annex-body' }, h('p', { class: 'app-hint', text: 'Checking the evidence behind this report…' }));
    const c = card(
      h('h2', { text: 'Evidence annex (for the assessor)' }),
      h('p', { class: 'app-hint', text: 'Every device, account, domain, firewall and inspector each check looked at, passing and failing, with the value Liongard read, when it was read and its Liongard IDs. One PDF or web page per framework, plus a CSV with every row. It names people and devices.' }),
      body);
    (async () => {
      let st;
      try { st = await window.lgcr.annex.status({ reportId, ...(issued ? { version: view.draft.version } : {}) }); } catch (err) { if (nav.alive()) fill(body, banner('error', 'The annex can’t be checked.', errorText(err))); return; }
      if (!nav.alive()) return;
      if (!st.available) {
        fill(body, banner('warn', 'No annex for this report yet.', st.message, st.reason === 'beforeAnnex' || st.reason === 'noEvidence' ? [btn('Collect fresh evidence', () => go('collect'), { kind: 'primary', icon: 'run' })] : null));
        return;
      }
      const pageSel = document.getElementById('xpPage');
      const run = (format, label) => async e => {
        const b = e.currentTarget;
        const ok = await confirmDialog({ title: 'This file names people', body: [st.names.warning, 'Only send it to people who need the names.'], confirm: 'Export with names', check: 'I understand this file names people and devices.' });
        if (!ok || !nav.alive()) return;
        b.disabled = true;
        fill(noteEl);
        try {
          const payload = { reportId, format, confirmNames: true, ...(issued ? { version: view.draft.version } : {}) };
          if (format === 'pdf' && pageSel && pageSel.value) payload.pageSize = pageSel.value;
          const r = await window.lgcr.annex.export(payload);
          if (!nav.alive()) return;
          if (!r) { say('Export cancelled. Nothing was saved.'); return; }
          const text = r.folder ? `Saved ${r.files.length} annex files in the folder ${r.name}.` : `Saved ${r.name}.`;
          fill(noteEl, banner('ok', text, r.files && r.files.some(f => f.annexSha256) ? r.files.filter(f => f.annexSha256).map(f => `${f.framework}: annex SHA-256 ${f.annexSha256.slice(0, 16)}…`).join(' · ') : null));
          say(text);
        } catch (err) {
          if (!nav.alive()) return;
          fill(noteEl, banner('error', `${label} wasn’t saved.`, errorText(err)));
          say(`${label} wasn’t saved. ${errorText(err)}`);
        } finally { b.disabled = false; }
      };
      const n = st.frameworks.length;
      fill(body,
        h('p', { text: `${st.rows.toLocaleString('en-GB')} rows across ${n === 1 ? st.frameworks[0].name : `${n} frameworks (${st.frameworks.map(f => f.key || f.name).join(', ')})`}.` }),
        h('div', { class: 'app-actions' },
          btn(`Annex PDF${n > 1 ? `s (${n})` : ''}`, run('pdf', 'The annex PDF'), { id: 'axPdf' }),
          btn(`Annex HTML${n > 1 ? ` (${n} files)` : ''}`, run('html', 'The annex HTML'), { id: 'axHtml' }),
          btn('Annex CSV (every row)', run('csv', 'The annex CSV'), { id: 'axCsv' })));
    })();
    return c;
  }

  async function render(view, params, nav) {
    const reportId = params.reportId;
    put(view, pageHead('Issue and export'), loading('Checking the report…'));
    if (!reportId) { fill(view, pageHead('Issue and export'), banner('info', 'No report is open.', null, [btn('Continue a draft', () => go('drafts'))])); return; }
    let v, pf = null;
    try {
      v = await window.lgcr.report.open({ reportId });
      if (v.draft.state === 'draft') pf = await window.lgcr.report.preflight({ reportId });
    } catch (err) {
      if (!nav.alive()) return;
      fill(view, pageHead('Issue and export'), banner('error', 'This report couldn’t be checked.', errorText(err), [btn('Back to the builder', () => go('builder', { reportId }))]));
      return;
    }
    if (!nav.alive()) return;
    const back = btn('Back to the builder', () => go('builder', { reportId }), { icon: 'back' });
    // U2: the same title format as Drafts and the builder: report title · client · frameworks · version.
    const fws = v.model && v.model.locked ? v.model.locked.frameworks.map(f => f.name).join(', ') : (v.draft.frameworks || []).map(f => String(f).toUpperCase()).join(', ');
    const lead = `${v.draft.title || 'Untitled report'} · ${nav.settings.env.Name || v.draft.clientName} · ${fws} · Version ${window.App.versionLabel ? window.App.versionLabel(v.draft) : v.draft.version}${v.draft.state === 'issued' ? ' (issued)' : ' (draft)'}`;
    const note = h('div', { class: 'app-bld-note', id: 'xpNote' });
    // Must-fix language-picker: the language every file below is written in.
    const LP = window.LGCR_LANG;
    const issuedLang = v.model && v.model.meta && v.model.meta.language;
    const curLang = (v.draft.state === 'issued' && issuedLang) || v.draft.language || null;
    const langRow = LP.inline({ id: 'xpLang', prefix: 'Language:', readOnly: v.draft.state === 'issued',
      text: curLang ? LP.labelOf(curLang, v.languages) : 'Not set: choose one before issuing',
      languages: v.languages, value: curLang || '',
      hint: `The PDF, HTML and CSV files below are written in this language. ${LP.HINT}`,
      onPick: async val => {
        if (!val) return;
        await window.lgcr.report.save({ reportId, ops: [{ op: 'meta', language: val }] });
        say(`Report language: ${LP.nameOf(val, v.languages)}.`);
        setTimeout(async () => { await go('issue', { reportId }, { replace: true, noFocus: true }); const c = document.getElementById('xpLang-change'); if (c) c.focus(); }, 0);
      } });
    const langCard = card(h('h2', { text: 'Report language' }), langRow);
    // Must-fix one-report-per-framework: the layout every export below follows.
    const per = v.layout === 'perFramework' && (v.reports || []).length;
    const canChange = v.draft.state === 'draft' && (v.draft.frameworks || []).length >= 2;
    const layoutCard = (v.draft.frameworks || []).length >= 2 || per ? card(h('h2', { text: 'Report layout' }),
      h('p', { class: 'app-lang-line', id: 'xpLayout' }, h('span', { text: `Layout: ${B.layoutText(v)}` }), canChange ? ' · ' : null,
        canChange ? B.fk(h('button', { type: 'button', class: 'app-link', id: 'xpLayout-change', on: { click: () => go('builder', { reportId, select: 'section:cover', focus: 'fld:cvLayout' }) } }, 'Change'), 'xp:layout') : null),
      per ? h('ul', { class: 'app-list', 'aria-label': 'Reports from this draft' }, v.reports.map(r => h('li', null, h('b', { text: r.name }), ` · report ID ${String(r.reportId).slice(0, 8)}-${r.suffix}`))) : null,
      h('p', { class: 'app-hint', text: per ? `${v.draft.state === 'issued' ? 'These were issued together under one version' : 'Issuing issues all of them together under one version'}, each from the same evidence. PDF and HTML exports save one file per framework in one folder; each CSV stays one file with a Frameworks column.` : 'Every framework is in one document.' })) : null;

    // ---------- An issued report: exports and corrections ----------
    if (v.draft.state === 'issued') {
      const vi = (v.versions || []).find(x => x.n === v.draft.version);
      fill(view, pageHead('Issue and export', lead, [back]),
        banner('ok', `Version ${v.draft.version} is issued${vi && vi.issuedAt ? ` (${ST.dateText(vi.issuedAt)})` : ''}.`, 'It is read-only. A correction makes a new version with a reason; this one stays exportable.'),
        langCard, layoutCard, note, exportsCard(reportId, v, note, nav), annexCard(reportId, v, note, nav),
        card(h('h2', { text: 'Correct this version' }), h('p', { text: 'Starts version ' + (v.draft.version + 1) + ' as a draft with your reason, which prints on the cover (“supersedes version ' + v.draft.version + '”).' }),
          h('div', { class: 'app-actions' }, B.fk(btn('Correct this version…', () => B.formDialog({
            title: `Correct version ${v.draft.version}`, intro: ['The reason prints in the new version.'],
            fields: [{ name: 'reason', label: 'Reason for the correction', required: true }], submit: 'Start the correction',
            onSubmit: async x => { const r = await window.lgcr.report.correct({ reportId, reason: x.reason }); say(`Version ${r.draft.version} started as a draft.`); setTimeout(() => go('builder', { reportId }), 0); },
          }), { id: 'correctBtn' }), 'xp:correct'))));
      return;
    }

    // ---------- A draft: pre-flight, edition, issue ----------
    const unread = (pf.warnings || []).find(w => w.code === 'unread');
    const unreadBox = unread ? h('input', { type: 'checkbox', id: 'pfUnread' }) : null;
    const tech = v.draft.edition === 'technical';
    const namesBox = tech ? h('input', { type: 'checkbox', id: 'pfNames' }) : null;
    const status = h('p', { class: 'app-status', id: 'issueStatus' });
    const issueBtn = btn(`Issue version ${v.draft.version}`, doIssue, { kind: 'primary', id: 'issueBtn', describedby: 'issueWhy' });
    const why = h('p', { class: 'app-hint', id: 'issueWhy' });
    const paintIssue = () => {
      const reasons = [];
      if (!pf.ok) reasons.push(`${ST.plural(pf.blockers.length, 'blocker')} to fix first`);
      if (unreadBox && !unreadBox.checked) reasons.push(`tick “${unread.confirm}”`);
      if (namesBox && !namesBox.checked) reasons.push('confirm the names warning');
      issueBtn.disabled = reasons.length > 0;
      why.textContent = reasons.length ? `To issue: ${reasons.join('; ')}.` : 'Ready to issue.';
    };
    if (unreadBox) unreadBox.addEventListener('change', paintIssue);
    if (namesBox) namesBox.addEventListener('change', paintIssue);

    const blockers = pf.blockers || [];
    const warnings = (pf.warnings || []);
    const pfCard = card(
      h('h2', { text: 'Pre-flight checks' }),
      pf.ok && !warnings.length ? banner('ok', 'Nothing blocks issuing.', null) : null,
      blockers.length ? [h('h3', { class: 'app-bld-sub', text: `Must fix before issuing (${blockers.length})` }),
        h('ol', { class: 'app-bld-pf', 'aria-label': 'Blockers' }, blockers.map(b => h('li', { class: 'app-bld-pf-i is-block', dataset: { code: b.code } },
          h('p', { class: 'app-bld-pf-m' }, h('span', { class: 'app-bld-pf-k', text: 'Blocker: ' }), b.message), itemList(reportId, b))))] : null,
      warnings.length ? [h('h3', { class: 'app-bld-sub', text: `Check before issuing (${warnings.length})` }),
        h('ol', { class: 'app-bld-pf', 'aria-label': 'Warnings' }, warnings.map(w => h('li', { class: 'app-bld-pf-i is-warn', dataset: { code: w.code } },
          h('p', { class: 'app-bld-pf-m' }, h('span', { class: 'app-bld-pf-k', text: 'Warning: ' }), w.message), itemList(reportId, w),
          w.code === 'unread' ? h('p', { class: 'app-check' }, unreadBox, h('label', { for: 'pfUnread', text: w.confirm })) : null)))] : null);

    // Edition (D11): saved on the draft, so the issued version uses it.
    const edName = 'pfEdition';
    const edition = card(h('fieldset', null,
      h('legend', { class: 'app-bld-legend', text: 'Edition' }),
      h('p', { class: 'app-hint', text: 'The client report shows counts only. The technical appendix adds the names of people and devices, capped at 200 per check.' }),
      [['client', 'Client report (counts, no names)'], ['technical', 'Technical appendix (names people and devices)']].map(([val, label]) => h('div', { class: 'app-opt' },
        h('input', { type: 'radio', name: edName, id: `${edName}-${val}`, value: val, checked: v.draft.edition === val,
          on: { change: async () => {
            try { await window.lgcr.report.save({ reportId, ops: [{ op: 'meta', edition: val }] }); say(`Edition: ${label}.`); await go('issue', { reportId }, { replace: true, noFocus: true }); const r = document.getElementById(`${edName}-${val}`); if (r) r.focus(); } catch (err) { status.textContent = errorText(err); status.className = 'app-status is-error'; }
          } } }), h('label', { for: `${edName}-${val}`, text: label }))),
      tech ? banner('warn', (pf.names && pf.names.warning) || 'This file names people and devices at the client.', null) : null,
      tech ? h('p', { class: 'app-check' }, namesBox, h('label', { for: 'pfNames', text: 'I understand the issued version names people and devices.' })) : null));

    const issueCard = card(h('h2', { text: `Issue version ${v.draft.version}` }),
      h('p', { text: 'Issuing freezes this version: the evidence, your text, the brand and the rendered PDF and HTML, each with a SHA-256 hash. It becomes read-only; a correction makes a new version with a reason. The DRAFT watermark comes off.' }),
      why, h('div', { class: 'app-actions' }, issueBtn), status);

    async function doIssue() {
      const ok = await confirmDialog({ title: `Issue version ${v.draft.version}?`, body: ['After this the version can’t be edited. A correction makes a new version.', unread ? `${unread.confirm}: they print as NO EVIDENCE and are listed in the Compliance basis.` : null].filter(Boolean), confirm: `Issue version ${v.draft.version}` });
      if (!ok) return;
      issueBtn.disabled = true;
      status.className = 'app-status';
      status.textContent = 'Issuing: rendering and printing the PDF…';
      try {
        const r = await window.lgcr.report.issue({ reportId, ...(unread ? { confirmUnread: pf.unread.count } : {}), ...(tech ? { confirmNames: true } : {}) });
        if (!nav.alive()) return;
        say(`Version ${r.issued.version} issued.`);
        go('issue', { reportId }, { replace: true });
      } catch (err) {
        if (!nav.alive()) return;
        status.textContent = `Not issued: ${errorText(err)}`;
        status.className = 'app-status is-error';
        say(`Not issued. ${errorText(err)}`);
        paintIssue();
      }
    }

    paintIssue();
    fill(view, pageHead('Issue and export', lead, [back]), pfCard, langCard, layoutCard, edition, issueCard, note, exportsCard(reportId, v, note, nav), annexCard(reportId, v, note, nav));
  }

  window.App.register('issue', { title: 'Issue and export', needs: 'client', render });
})();
