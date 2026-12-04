// S6 Report builder (WP12): three panes, the save queue, autosave, F6, and the draft exports.
//
//   ┌ nav: Outline ────────┬ section: Editor ───────────────────┬ aside: Print preview ─────┐
//   │ sections (switches,  │ locked evidence block, then the     │ <iframe sandbox srcdoc>   │
//   │ Move up/down), then  │ MSP blocks: commentary, Attest…,    │ from main's render-html,  │
//   │ controls + filters   │ Accept risk…, Add finding           │ always light              │
//   └──────────────────────┴─────────────────────────────────────┴───────────────────────────┘
// Landmarks (accessibility §5): the shell's <main> holds a <nav aria-label="Report outline">, the editor region and an
// <aside aria-label="Report preview">. F6 / Shift+F6 cycle the three panes (focus lands on the pane's heading).
// Ctrl+] / Ctrl+[ open the next / previous control in the outline's current filter.
//
// Saving: every change is one report:save call with edits.js operations, run one at a time in order (a queue), so
// two quick edits can't race. After a save the outline is re-drawn, the editor too unless the change came from a text
// field (autosave keeps the field and its focus), the warnings are refreshed, the preview is rebuilt (debounced) and
// ONE polite status is announced ("Draft saved at 10:44."). Focus comes back to the same control by its focus key, so a
// re-drawn list never drops the user on <body> (spec WP12 row: "Focus is restored after list re-render").
// A save main refuses leaves the text where it is and says why; nothing is lost.
//
// Must-fix language-picker: under the header, "Report language: English (UK) · Change" (lang-picker.js) saves the
// draft's language (meta op); the Cover's "Report language" field stays. S.clientLang = the client's default
// (profile:get reportLanguage), used to name it when a draft has no language.
//
// Params: { reportId, select?: 'section:<id>' | 'control:<key>' | 'block:<blockId>' | 'warnings', focus?: <focus key> }
'use strict';

(function () {
  const B = window.LGCR_BUILDER = window.LGCR_BUILDER || {};
  const { h, btn, banner, pageHead, loading, errorText, go, fill, put, confirmDialog } = window.App;
  const ST = window.LGCR_STATUS;
  const say = text => window.App.announce(text);   // looked up at call time (tests watch it)

  // ---------- Draft exports from S6 (and the Issue screen) ----------
  // B.exportFile(reportId, 'pdf'|'html'|'csv', payload, { names }) → Saved | null. D11: a file that names people asks
  // first, with the warning main wrote ("This file names N people and M devices at <client>").
  B.exportFile = async (reportId, format, payload, { names = null } = {}) => {
    const p = { reportId, ...payload };
    if (names && format !== 'csv') {
      const ok = await confirmDialog({ title: 'This file names people', body: [names.warning || 'This file names people and devices at the client.', 'Only send it to people who need the names.'], confirm: 'Export with names', check: 'I understand this file names people and devices.' });
      if (!ok) return null;
      p.confirmNames = true;
    }
    const call = { pdf: window.lgcr.export.pdf, html: window.lgcr.export.html, csv: window.lgcr.export.csv }[format];
    return call(p);
  };
  // A short sentence for a finished export.
  const sizeText = n => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
  // Must-fix one-report-per-framework: a per-framework export is several files in one folder ("Saved 3 reports in …").
  B.savedText = s => (Array.isArray(s.files) && s.folder
    ? `Saved ${s.files.length === 1 ? '1 report' : `${s.files.length} reports`} in the folder ${s.name} (${s.files.map(f => f.name).join(', ')}; ${sizeText(s.bytes)}${s.state === 'draft' ? ', DRAFT' : `, version ${s.version}`}).`
    : `Saved ${s.name} (${sizeText(s.bytes)}${s.state === 'draft' ? ', DRAFT' : `, version ${s.version}`}).`);
  // Must-fix one-report-per-framework: the layout in words ("3 separate reports" / "One combined report").
  B.layoutText = view => {
    const reps = (view && view.reports) || [];
    if (view && view.layout === 'perFramework' && reps.length) return `${reps.length} separate reports, one per framework (${reps.map(r => r.code || r.key).join(', ')})`;
    const n = view && view.draft ? (view.draft.frameworks || []).length : 0;
    return n >= 2 ? 'One combined report (management summary)' : 'One report';
  };

  async function render(view, params, nav) {
    if (!params.reportId) {
      put(view, pageHead('Report builder'), banner('info', 'No report is open.', 'Start a new report, or continue a draft.', [btn('Continue a draft', () => go('drafts'), { kind: 'primary' }), btn('Home', () => go('home'))]));
      return null;
    }
    put(view, pageHead('Report builder'), loading('Opening the report…'));
    let v;
    try { v = await window.lgcr.report.open({ reportId: params.reportId }); } catch (err) {
      if (!nav.alive()) return null;
      // UI review U6: a report of another client says so, with a button that switches to it (when we know which).
      if (/different client/i.test(errorText(err))) {
        const name = params.envName || (params.envId ? `environment ${params.envId}` : null);
        const sw = params.envId ? btn(`Switch to ${name}`, async () => {
          try { await window.lgcr.env.select({ ID: Number(params.envId), Name: params.envName || `Environment ${params.envId}` }); } catch (e) { say(`Couldn’t change client. ${errorText(e)}`); return; }
          go('builder', { reportId: params.reportId });
        }, { kind: 'primary', icon: 'client' }) : btn('Pick the client', () => go('client', { purpose: 'switch' }), { kind: 'primary', icon: 'client' });
        fill(view, pageHead('Report builder'), banner('warn', name ? `That report belongs to ${name}.` : 'That report belongs to a different client.',
          `You’re working on ${nav.settings.env.Name}. Switch client to open it; nothing is lost.`, [sw, btn('Drafts', () => go('drafts'))]));
        return null;
      }
      fill(view, pageHead('Report builder'), banner('error', 'This report couldn’t be opened.', errorText(err), [btn('Drafts', () => go('drafts')), btn('Home', () => go('home'))]));
      return null;
    }
    if (!nav.alive()) return null;
    let clientLang = null;
    try { const pr = await window.lgcr.profile.get({ languages: true }); clientLang = (pr && pr.reportLanguage) || null; } catch { clientLang = null; }
    if (!nav.alive()) return null;

    // ---------- The session: everything the three panes share ----------
    const S = {
      reportId: params.reportId, nav, sel: { kind: 'section', id: 'cover' }, filters: new Set(), govNames: {}, visibleControls: [],
      els: {}, pv: null, queue: Promise.resolve(), clientLang,
    };
    const applyView = x => { S.view = x; S.draft = x.draft; S.model = x.model; S.lint = x.lint; S.readOnly = !!x.readOnly; };
    applyView(v);
    S.sel = S.model ? { kind: 'section', id: 'summary' } : { kind: 'section', id: 'cover' };

    // ---------- Chrome: head, status line, toolbar ----------
    const statusEl = h('p', { class: 'app-bld-status', id: 'saveStatus' });
    const note = h('div', { class: 'app-bld-note' });
    const warnBtn = B.fk(h('button', { type: 'button', class: 'app-btn app-btn--secondary', on: { click: () => S.select({ kind: 'warnings' }, { focusEditor: true }) } }), 'tb:warnings');
    const pvToggle = B.fk(h('button', { type: 'button', class: 'app-btn app-btn--secondary app-bld-pvtoggle', 'aria-controls': 'bldPreview', 'aria-expanded': 'false',
      on: { click: () => { const open = !root.classList.contains('is-pv-open'); root.classList.toggle('is-pv-open', open); pvToggle.setAttribute('aria-expanded', String(open)); pvToggle.textContent = open ? 'Hide preview' : 'Show preview'; if (open) S.els.preview.querySelector('h2').focus(); } } }, 'Show preview'), 'tb:pv');
    const exportBtn = B.fk(btn('Export DRAFT PDF', () => exportDraft(), { id: 'exportDraft' }), 'tb:export');
    const issueBtn = B.fk(btn(S.readOnly ? 'Export or correct…' : 'Issue and export…', () => go('issue', { reportId: S.reportId }), { kind: 'primary', id: 'openIssue' }), 'tb:issue');

    const fwNames = () => (S.model ? S.model.locked.frameworks.map(f => f.name).join(', ') : (S.draft.frameworks || []).map(f => f.toUpperCase()).join(', '));
    // U2: the same title format as Drafts and Issue: report title · client · frameworks · version.
    const lead = () => `${S.draft.title || 'Untitled report'} · ${nav.settings.env.Name || S.draft.clientName} · ${fwNames()} · Version ${window.App.versionLabel ? window.App.versionLabel(S.draft) : S.draft.version}${S.readOnly ? ' (issued, read-only)' : ' (draft)'}${S.view.layout === 'perFramework' && (S.view.reports || []).length ? ` · ${S.view.reports.length} reports from this draft` : ''}`;
    // U2: Delete draft from the builder (drafts never issued only; main refuses anything else).
    const deleteBtn = B.fk(btn('Delete draft…', async () => {
      flushFocused();
      const title = S.draft.title || 'this draft';
      const ok = await confirmDialog({ title: `Delete “${title}”?`, danger: true, confirm: 'Delete draft',
        body: ['This deletes the draft from this computer. It can’t be undone.', 'Issued reports are never deleted here; they are kept for the retention period in Settings.'] });
      if (!ok || !nav.alive()) return;
      await S.queue;
      try { await window.lgcr.report.delete({ reportId: S.reportId, confirm: true }); } catch (err) { setStatus(`Couldn’t delete: ${errorText(err)}`, true); say(`Couldn’t delete. ${errorText(err)}`); return; }
      say(`Deleted ${title}.`);
      if (window.App.refreshNav) window.App.refreshNav();
      go('drafts', {}, { replace: true });
    }, { id: 'deleteDraft', cls: 'app-btn--quiet' }), 'tb:delete');
    // Your input (4 Dec 2026): how many controls outside Liongard's view (every framework) have the MSP's statement or
    // note. A button: it shows just those controls in the outline.
    const yiProg = B.fk(h('button', { type: 'button', class: 'app-bld-yiprog', id: 'yiProgress', on: { click: () => {
      S.filters = new Set(['outside']);
      B.renderOutline(S);
      say('Showing the controls outside Liongard’s view.');
      B.refocus('flt:outside');
    } } }), 'tb:yi');
    const headEl = pageHead('Report builder', lead(), [yiProg, statusEl, warnBtn, exportBtn, issueBtn, pvToggle, deleteBtn]);
    // Must-fix language-picker: the report language, in view at the top, with Change (the Cover field stays too).
    const LP = window.LGCR_LANG;
    const langText = () => (S.draft.language ? LP.labelOf(S.draft.language, S.view.languages) : `Not set (client default: ${LP.resolvedText(S.clientLang || { language: 'en-GB', source: 'default' }, S.view.languages)})`);
    const langBar = LP.inline({ id: 'bldLang', text: langText(), readOnly: S.readOnly, languages: S.view.languages, value: S.draft.language || '',
      onPick: async v => {
        if (!v) return;
        flushFocused();
        await S.save([{ op: 'meta', language: v }], { message: `Report language: ${LP.nameOf(v, S.view.languages)}.`, focus: 'tb:lang', keepEditor: S.sel.kind !== 'section' || S.sel.id !== 'cover' });
      } });
    const langChange = langBar.querySelector('.app-lang-change');
    if (langChange) B.fk(langChange, 'tb:lang');

    function paintToolbar() {
      const yp = B.inputProgress(S);
      yiProg.hidden = !yp.total;
      yiProg.classList.toggle('is-done', yp.total > 0 && yp.done === yp.total);
      yiProg.replaceChildren(h('span', null, h('b', { text: `${yp.done} of ${yp.total}` }), h('span', { text: ' controls outside Liongard’s view have your input' })),
        h('span', { class: 'app-bld-yiprog-m', 'aria-hidden': 'true' }, h('span', { style: `width:${yp.total ? Math.round(yp.done / yp.total * 100) : 0}%` })));
      const open = S.lint ? S.lint.unacknowledged : 0;
      warnBtn.replaceChildren(h('span', { text: open ? `Wording warnings (${open})` : 'Wording warnings' }));
      warnBtn.classList.toggle('app-bld-hasw', !!open);
      exportBtn.hidden = S.readOnly || !S.model;
      exportBtn.lastChild.textContent = S.view.layout === 'perFramework' && (S.view.reports || []).length ? `Export DRAFT PDFs (${S.view.reports.length})` : 'Export DRAFT PDF';
      deleteBtn.hidden = S.readOnly || S.draft.state !== 'draft' || !!(S.view.versions || []).length;
      const lp = headEl.querySelector('.app-lead');
      if (lp) lp.textContent = lead();
      langBar.lgcrSetText(langText());
      langBar.lgcrSetValue(S.draft.language || '');
    }
    const savedLine = () => (S.readOnly ? `Issued · version ${S.draft.version}` : S.savedAt ? `Draft · saved ${ST.timeText(S.savedAt)}` : `Draft · last saved ${ST.dateText(S.draft.updatedAt)} ${ST.timeText(S.draft.updatedAt)}`);
    const setStatus = (text, error) => { statusEl.textContent = text; statusEl.classList.toggle('is-error', !!error); };

    // ---------- Panes ----------
    const outline = h('nav', { class: 'app-bld-pane app-bld-outline', 'aria-label': 'Report outline', id: 'bldOutline' });
    const editor = h('section', { class: 'app-bld-pane app-bld-editor', 'aria-labelledby': 'edTitle', id: 'bldEditor' });
    const preview = h('aside', { class: 'app-bld-pane app-bld-preview', 'aria-label': 'Report preview', id: 'bldPreview' });
    const root = h('div', { class: 'app-bld' }, outline, editor, preview);
    S.els = { outline, editor, preview, root };
    const banners = h('div', { class: 'app-bld-banners' },
      S.view.needsRun ? banner('warn', 'No evidence for this report yet.', 'Pull evidence for this client; the report is built from it. You can set up the cover and sign-off meanwhile.', [btn('Collect evidence', () => go('collect'), { kind: 'primary' })]) : null);
    fill(view, headEl, langBar, banners, note, root);
    document.body.classList.add('is-builder');

    // ---------- Selection ----------
    S.select = (sel, { focusEditor = false } = {}) => {
      flushFocused();
      S.sel = sel;
      B.renderOutline(S);
      B.renderEditor(S);
      if (focusEditor) B.refocus('ed:title', () => document.getElementById('edTitle'));
    };

    // ---------- Saving ----------
    // S.save(ops, { message, focus, fallbackFocus, keepEditor }) → Promise<ReportView>. Rejects with main's message.
    S.save = (ops, opts = {}) => {
      const job = S.queue.then(async () => {
        setStatus('Saving…');
        let x;
        try { x = await window.lgcr.report.save({ reportId: S.reportId, ops }); } catch (err) {
          if (nav.alive()) { setStatus(`Couldn’t save: ${errorText(err)}`, true); say(`Couldn’t save. ${errorText(err)}`); }
          throw err;
        }
        if (!nav.alive()) return x;
        // Where focus was (or should go), before anything is re-drawn. Inside an open dialog, the dialog decides.
        const inDialog = document.activeElement && document.activeElement.closest && document.activeElement.closest('dialog');
        const key = opts.focus || B.focusKey();
        applyView(x);
        S.savedAt = x.draft.updatedAt;
        B.renderOutline(S);
        if (opts.keepEditor) B.refreshWarnings(S); else B.renderEditor(S);
        paintToolbar();
        if (!inDialog && !(opts.keepEditor && root.contains(document.activeElement) && document.activeElement !== document.body)) {
          B.refocus(key, opts.fallbackFocus ? (typeof opts.fallbackFocus === 'string' ? () => B.byKey(opts.fallbackFocus) : opts.fallbackFocus) : () => document.getElementById('edTitle'));
        }
        setStatus(savedLine());
        const msg = typeof opts.message === 'function' ? opts.message() : opts.message;
        say(msg ? `${msg} Draft saved at ${ST.timeText(S.savedAt)}.` : `Draft saved at ${ST.timeText(S.savedAt)}.`);
        B.refreshPreview(S);
        return x;
      });
      S.queue = job.catch(() => {});
      return job;
    };
    // Autosave a field on blur: only when its value changed since the last save; the field keeps its text on failure.
    // A second blur for the same value while its save is still on the way is ignored (no duplicate save).
    S.autosave = (el, opFn) => {
      if (S.readOnly || el.value === el._saved || el.value === el._pending) return;
      const v = el.value;
      el._pending = v;
      S.save([opFn()].flat(), { keepEditor: true }).then(() => { el._saved = v; }, () => {}).finally(() => { if (el._pending === v) el._pending = undefined; });
    };
    // L22: re-open the report after a change outside the draft (the client's MFA exclusions) so counts and preview follow.
    S.reload = async ({ message, focus } = {}) => {
      await S.queue;
      const x = await window.lgcr.report.open({ reportId: S.reportId });
      if (!nav.alive()) return x;
      applyView(x);
      B.renderOutline(S);
      B.renderEditor(S);
      paintToolbar();
      if (focus) B.refocus(focus, () => document.getElementById('edTitle'));
      if (message) say(message);
      B.refreshPreview(S);
      return x;
    };
    // Before the editor is re-drawn (selection change, leaving the screen), save the field being typed in.
    function flushFocused() {
      const a = document.activeElement;
      if (a && a._saved !== undefined && editor.contains(a) && a.value !== a._saved && a.value !== a._pending) a.blur();
    }

    // ---------- Draft export (S6 "Export DRAFT PDF") ----------
    async function exportDraft() {
      flushFocused();
      await S.queue;
      fill(note);
      try {
        setStatus('Exporting the DRAFT PDF…');
        const r = await B.exportFile(S.reportId, 'pdf', {}, { names: S.model && S.model.meta.names });
        if (!nav.alive()) return;
        setStatus(savedLine());
        if (!r) { say('Export cancelled. Nothing was saved.'); return; }
        fill(note, banner('ok', B.savedText(r), r.folder ? 'Each PDF carries the DRAFT watermark on every page until the report is issued.' : 'The PDF carries the DRAFT watermark on every page until the report is issued.'));
        say(B.savedText(r));
      } catch (err) {
        if (!nav.alive()) return;
        setStatus(savedLine());
        fill(note, banner('error', 'The DRAFT PDF wasn’t saved.', [errorText(err), 'The draft is unchanged.']));
        say(`The DRAFT PDF wasn’t saved. ${errorText(err)}`);
      }
    }

    // ---------- Keyboard: F6 between panes, Ctrl+] / Ctrl+[ between controls ----------
    const visible = el => !el.hidden && !(window.getComputedStyle && window.getComputedStyle(el).display === 'none');
    function onKey(e) {
      if (document.querySelector('dialog[open]')) return;
      if (e.key === 'F6') {
        const panes = [outline, editor, preview].filter(visible);
        const at = panes.findIndex(p => p.contains(document.activeElement));
        const next = panes[(at < 0 ? (e.shiftKey ? panes.length - 1 : 0) : (at + (e.shiftKey ? -1 : 1) + panes.length) % panes.length)];
        e.preventDefault();
        const t = next.querySelector('h2[tabindex="-1"]') || next;
        if (!t.hasAttribute('tabindex')) t.setAttribute('tabindex', '-1');
        t.focus();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && (e.key === ']' || e.key === '[') && S.visibleControls.length) {
        e.preventDefault();
        const list = S.visibleControls;
        const i = S.sel.kind === 'control' ? list.indexOf(S.sel.id) : -1;
        const j = e.key === ']' ? Math.min(list.length - 1, i + 1) : Math.max(0, i < 0 ? 0 : i - 1);
        S.select({ kind: 'control', id: list[j] }, { focusEditor: true });
      }
    }
    document.addEventListener('keydown', onKey);

    // ---------- First draw ----------
    const pick = String(params.select || '');
    if (pick.startsWith('control:') && S.model && S.model.locked.controls[pick.slice(8)]) S.sel = { kind: 'control', id: pick.slice(8) };
    else if (pick.startsWith('section:') && B.SECTION[pick.slice(8)]) S.sel = { kind: 'section', id: pick.slice(8) };
    else if (pick.startsWith('block:')) S.sel = B.targetOfBlock(S, pick.slice(6)) || { kind: 'warnings' };
    else if (pick === 'warnings') S.sel = { kind: 'warnings' };
    B.renderOutline(S);
    B.renderEditor(S);
    B.renderPreviewPane(S);
    paintToolbar();
    setStatus(savedLine());
    B.refreshPreview(S, { now: true });
    if (params.focus || pick) {
      // Arriving from a pre-flight "Fix" link: land on the thing to fix (after the shell focuses the h1).
      setTimeout(() => { if (nav.alive()) B.refocus(params.focus || 'ed:title', () => document.getElementById('edTitle')); }, 0);
    }

    return () => {
      flushFocused();
      document.removeEventListener('keydown', onKey);
      document.body.classList.remove('is-builder');
      if (S.pv) clearTimeout(S.pv.timer);
    };
  }

  window.App.register('builder', { title: 'Report builder', needs: 'client', render });
  B.renderBuilder = render;
})();
