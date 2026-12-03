// Report builder (WP12), preview pane: the live print preview.
//
// The preview is the export itself (D9): main renders the HTML (report:preview → render-html.js, the same string the
// HTML export and the PDF print use), and the builder shows it in an <iframe sandbox srcdoc>. sandbox="" with no
// tokens: no script, no same-origin access, no forms, no navigation. The iframe is a child frame, so even if a report
// tried to call the app's IPC, the origin guard refuses it (WP2). The renderer never sends HTML back to main.
//
// Refresh: after each save, debounced (never per keystroke), and the newest answer wins (an older, slower answer is
// dropped). The pane is always light: the paper is the report's own CSS (UI §2 "Print preview (always light)").
// Below about 1280 px the preview becomes a toggle ("Show preview"), so outline and editor keep their width.
// Must-fix one-report-per-framework: with one report per framework, a switcher above the paper (one toggle button per
// framework, aria-pressed) picks which framework's report is shown (report:preview { framework }).
'use strict';

(function () {
  const B = window.LGCR_BUILDER = window.LGCR_BUILDER || {};
  const { h, banner, btn, errorText } = window.App;
  B.previewDelay = 350;   // ms after the last save before the preview is rebuilt (tests set 0)

  // Draw the pane's frame once; B.refreshPreview fills it.
  B.renderPreviewPane = S => {
    const status = h('p', { class: 'app-hint app-bld-pv-s', id: 'pvStatus', text: 'Loading the preview…' });
    const frame = h('iframe', { class: 'app-bld-frame', title: 'Report preview (always light, as it prints)', sandbox: '', referrerpolicy: 'no-referrer' });
    const empty = h('div', { class: 'app-bld-pv-empty', hidden: true });
    // UI review U5: a loading layer over the paper until the frame has loaded, so a blank frame never looks finished.
    // The pane says its state in data-pv-state (loading | ready | empty | error); QA captures wait for it.
    const veil = h('div', { class: 'app-bld-pv-veil', 'aria-hidden': 'true' }, h('span', { class: 'app-spin' }), h('span', { text: 'Rendering the preview…' }));
    frame.addEventListener('load', () => { if (frame.srcdoc && S.pv && S.els.preview.dataset.pvState === 'loading') { veil.hidden = true; S.els.preview.dataset.pvState = 'ready'; } });
    const switcher = h('div', { class: 'app-bld-pv-fw', id: 'pvFw', role: 'group', 'aria-label': 'Framework report shown in the preview', hidden: true });
    window.App.fill(S.els.preview,
      h('div', { class: 'app-bld-pv-h' },
        h('h2', { class: 'app-bld-pane-t', id: 'previewTitle', tabindex: '-1', text: 'Print preview' }),
        h('span', { class: 'app-hint', text: 'Always light, exactly as it prints' })),
      switcher, status, empty, h('div', { class: 'app-bld-paper' }, frame, veil));
    S.els.preview.dataset.pvState = 'loading';
    S.pv = { frame, status, empty, veil, switcher, seq: 0, timer: null, framework: (S.pv && S.pv.framework) || null };
  };
  // One toggle button per framework report; the pressed one is shown. Redrawn only when the list changes.
  function paintSwitcher(S, r) {
    const sw = S.pv.switcher;
    const reps = r && r.layout === 'perFramework' ? (r.reports || []) : [];
    sw.hidden = reps.length < 2;
    S.pv.framework = reps.length ? (r.framework || reps[0].packId) : null;
    const sig = reps.map(x => x.packId).join(',');
    if (sw.dataset.sig !== sig) {
      sw.dataset.sig = sig;
      window.App.fill(sw, reps.length ? h('span', { class: 'app-hint app-bld-pv-fw-l', text: 'Report:' }) : null, reps.map(x => h('button', {
        type: 'button', class: 'app-btn app-btn--secondary app-bld-pv-fw-b', dataset: { fw: x.packId }, 'aria-pressed': 'false', title: x.name,
        on: { click: () => { if (S.pv.framework === x.packId) return; S.pv.framework = x.packId; B.refreshPreview(S, { now: true }); window.App.announce(`Preview: the ${x.name} report.`); } },
      }, x.code || x.key || x.packId)));
    }
    for (const b of sw.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.fw === S.pv.framework));
  }
  B.paintPreviewSwitcher = paintSwitcher;
  const pvState = (S, st) => { S.els.preview.dataset.pvState = st; S.pv.veil.hidden = st !== 'loading'; };

  // Ask main for the preview HTML again (debounced unless `now`).
  B.refreshPreview = (S, { now = false } = {}) => {
    if (!S.pv) return Promise.resolve();
    clearTimeout(S.pv.timer);
    const run = async () => {
      const my = ++S.pv.seq;
      S.pv.status.textContent = 'Updating the preview…';
      try {
        const r = await window.lgcr.report.preview({ reportId: S.reportId, ...(S.pv.framework ? { framework: S.pv.framework } : {}) });
        if (my !== S.pv.seq || !S.nav.alive()) return;   // a newer request is on its way, or the user left
        paintSwitcher(S, r);
        if (!r || r.needsRun || !r.html) {
          S.pv.frame.hidden = true;
          S.pv.empty.hidden = false;
          window.App.fill(S.pv.empty, banner('info', 'No preview yet.', 'Pull evidence for this client first; the report is built from it.', [btn('Collect evidence', () => window.App.go('collect'))]));
          S.pv.status.textContent = '';
          pvState(S, 'empty');
          return;
        }
        S.pv.frame.hidden = false;
        S.pv.empty.hidden = true;
        window.App.fill(S.pv.empty);
        // Same HTML as shown: nothing reloads, so the frame stays ready. New HTML: loading until the frame's load.
        if (S.pv.frame.srcdoc !== r.html) { pvState(S, 'loading'); S.pv.frame.srcdoc = r.html; } else if (S.els.preview.dataset.pvState !== 'loading') pvState(S, 'ready');
        const shown = r.layout === 'perFramework' ? (r.reports || []).find(x => x.packId === r.framework) : null;
        S.pv.status.textContent = `${r.state === 'issued' ? `Issued version ${r.version}` : 'Draft (DRAFT watermark until issued)'} · ${r.paper || r.pageSize || 'A4'}${shown ? ` · ${shown.name} report (${(r.reports || []).length} reports)` : ''}`;
      } catch (err) {
        if (my !== S.pv.seq || !S.nav.alive()) return;
        S.pv.status.textContent = `The preview couldn’t be built: ${errorText(err)}`;
        // U5: say so in the pane, with Try again (the last good preview, if any, stays behind it).
        S.pv.empty.hidden = false;
        window.App.fill(S.pv.empty, banner('error', 'The preview couldn’t be built.', errorText(err), [btn('Try again', () => B.refreshPreview(S, { now: true }), { kind: 'primary' })]));
        pvState(S, 'error');
      }
    };
    if (now) return run();
    return new Promise(resolve => { S.pv.timer = setTimeout(() => run().then(resolve), B.previewDelay); });
  };
})();
