// S8 Report history (WP13): per client, every report with its issued versions, and three things to do with them
// (spec D7, D18, AC-19, AC-20):
//   - Open a version read-only ("version" screen): exactly what was issued, from its stored HTML and model, never a
//     rebuild. Exports of that version come from its frozen bytes (WP10).
//   - Run again (next quarter): main clones the last issued version into a new draft (frameworks, template, sections,
//     the MSP's text) and pulls fresh evidence. Carried text is flagged "Carried from v<n>: confirm" and stays out of
//     every export until it is confirmed; expired attestations and risks fall back. Then the builder opens.
//   - Compare ("compare" screen): the four-bucket change set between the prior issued version and this report:
//     Real change (same evidence source), Coverage change (Liongard can now, or can no longer, see it), Framework change
//     (catalogue version) and MSP change (attestations, risks, closed findings). "We fixed it" is never confused with
//     "we can now see it".
// Data shown here comes from main (report:list, report:open, report:preview, report:diff); text only via textContent.
// The read-only preview is the stored report HTML in an <iframe sandbox srcdoc> (no script, no same-origin).
'use strict';

(function () {
  const { h, btn, banner, pageHead, loading, confirmDialog, errorText, go, fill, put } = window.App;
  const ST = window.LGCR_STATUS;
  const announce = t => window.App.announce(t);   // looked up at call time (tests wrap it)
  const up = list => (list || []).map(f => String(f).toUpperCase()).join(', ');

  // ================= History list =================
  async function render(view, _params, nav) {
    const s = nav.settings;
    const R = window.App.reports;   // home.js: scope switch, dates, framework names (UI review U7)
    const all = R && R.scopes.history === 'all';
    put(view, pageHead('Report history', all ? 'Issued reports for every client on this computer, newest first. Open one to work with it under its client.'
      : `Reports for ${s.env.Name}. Issued versions are read-only; run one again next quarter, or compare what changed.`,
    R ? [R.scopeSwitch(all ? 'all' : 'client', v => { R.scopes.history = v; go('history', {}, { replace: true, noFocus: true }); }, 'Show reports for')] : null));
    const slot = h('div', null, loading('Loading reports…'));
    put(view, slot);
    let items;
    try { ({ items } = await window.lgcr.report.list(all ? { scope: 'all' } : undefined)); } catch (err) {
      if (nav.alive()) fill(slot, banner('error', 'Couldn’t list the reports.', errorText(err), [btn('Try again', () => go('history', {}, { replace: true }))]));
      return;
    }
    if (!nav.alive()) return;
    if (all) return allClients(slot, items, s, R);
    const byId = new Map(items.map(r => [r.id, r]));
    // History = reports issued at least once, and drafts made by Run again (they have a prior version to compare with).
    const shown = items.filter(r => (r.versions || []).length || r.prior);
    const plainDrafts = items.filter(r => !(r.versions || []).length && !r.prior);
    const allDrafts = items.filter(r => r.state === 'draft');   // QA: the same count as the nav badge
    if (!shown.length) {
      fill(slot, h('div', { class: 'app-empty' }, h('h2', { text: `No issued reports for ${s.env.Name} yet` }),
        h('p', { text: 'A report appears here once it is issued (Issue and export). Then you can open it read-only, run it again next quarter and compare.' }),
        h('div', { class: 'app-actions' },
          plainDrafts.length ? btn(`Continue a draft (${plainDrafts.length})`, () => go('drafts'), { kind: 'primary', icon: 'draft' }) : null,
          btn('New report', () => window.App.newReport(), { kind: plainDrafts.length ? 'secondary' : 'primary', icon: 'plus' }))));
      return;
    }
    let unsub = null;
    const cleanup = () => { if (unsub) { unsub(); unsub = null; } };
    fill(slot,
      h('ul', { class: 'app-hist', 'aria-label': `Reports for ${s.env.Name}` }, shown.map(r => h('li', null, reportCard(r, byId, items, nav, s, u => { cleanup(); unsub = u; })))),
      allDrafts.length ? h('p', { class: 'app-hint' }, `${ST.plural(allDrafts.length, 'draft')} not issued yet. `,
        h('button', { type: 'button', class: 'app-link', on: { click: () => go('drafts') } }, 'Continue a draft')) : null);
    return cleanup;
  }

  // All clients (U7): one table across every client on this computer. A row opens that client's history (switching
  // client first), because Run again, versions and exports all work on the pinned client.
  function allClients(slot, items, s, R) {
    const shown = items.filter(r => (r.versions || []).length || r.prior);
    if (!shown.length) {
      fill(slot, h('div', { class: 'app-empty' }, h('h2', { text: 'No issued reports on this computer yet' }),
        h('p', { text: 'A report appears here once it is issued (Issue and export).' })));
      return;
    }
    const issuedAt = r => { const v = r.versions || []; return v.length ? v[v.length - 1].issuedAt : null; };
    const list = shown.slice().sort((a, b) => String(issuedAt(b) || b.updatedAt).localeCompare(String(issuedAt(a) || a.updatedAt)));
    const clientOf = r => (r.envId == null || (s.env && r.envId === s.env.ID) ? s.env.Name : r.clientName || `Environment ${r.envId}`);
    fill(slot, h('div', { class: 'app-dt-wrap' }, h('table', { class: 'app-table app-dt' },
      h('caption', { class: 'sr-only', text: `${ST.plural(list.length, 'report')} on this computer, newest first` }),
      h('thead', null, h('tr', null, ['Report', 'Client', 'Frameworks', 'Latest version', 'Issued', 'Status'].map(c => h('th', { scope: 'col', text: c })))),
      h('tbody', null, list.map(r => {
        const title = r.title || 'Untitled report';
        const v = r.versions || [];
        return h('tr', { class: 'app-dt-row' },
          h('th', { scope: 'row', class: 'app-dt-t' }, h('button', { type: 'button', class: 'app-dt-open', 'aria-label': `Open ${title} for ${clientOf(r)}`,
            on: { click: () => { R.scopes.history = 'client'; R.openFor(r, 'history', {}, s); } } }, title)),
          h('td', { text: clientOf(r) }),
          h('td', { class: 'app-dt-fw', text: R.fwText(r) }),
          h('td', { text: v.length ? `Version ${v[v.length - 1].n}` : '–' }),
          h('td', { text: issuedAt(r) ? ST.dateText(issuedAt(r)) : 'Not issued yet' }),
          h('td', null, h('span', { class: `app-tag${r.state === 'issued' ? '' : ' app-tag--draft'}`, text: r.state === 'issued' ? 'Issued' : r.prior ? `Run again from v${r.prior.version}` : 'Correction in progress' })));
      })))));
  }

  // One report: its state, where it came from, its versions, and what can be done with it.
  function reportCard(r, byId, items, nav, s, setUnsub) {
    const versions = r.versions || [];
    const last = versions[versions.length - 1] || null;
    const title = r.title || 'Untitled report';
    const hid = `hist-${r.id}`;
    const from = r.prior ? byId.get(r.prior.reportId) : null;
    // A draft already run again from this report's newest version (so Run again isn't done twice by mistake).
    const child = last ? items.find(x => x.prior && x.prior.reportId === r.id && x.prior.version === last.n && x.state === 'draft') : null;
    const stateLine = r.state === 'issued' ? `Issued · version ${r.version}`
      : versions.length ? `Version ${r.version} in progress (a correction of version ${last.n})` : 'Draft · not issued yet';
    const note = h('div', { class: 'app-hist-note' });

    const actions = [];
    if (r.state === 'draft') actions.push(btn(versions.length ? `Continue version ${r.version}` : 'Continue the draft', () => go('builder', { reportId: r.id }), { kind: 'primary' }));
    if (last && r.state === 'issued') {
      if (child) actions.push(btn('Open the new draft', () => go('builder', { reportId: child.id }), { kind: 'primary', describedby: `${hid}-child` }));
      else actions.push(btn('Run again', () => runAgain(r, last, note, nav, s, setUnsub), { kind: 'primary', id: `run-${r.id}` }));
      actions.push(btn('Exports and corrections', () => go('issue', { reportId: r.id })));
    }
    if (r.prior) actions.push(btn(`Compare with version ${r.prior.version}`, () => go('compare', { reportId: r.id }), { id: `cmp-${r.id}` }));
    for (const b of actions) if (!b.getAttribute('aria-describedby')) b.setAttribute('aria-describedby', `${hid}-t`);

    return h('section', { class: 'app-card app-hist-card', 'aria-labelledby': `${hid}-t` },
      h('h2', { id: `${hid}-t`, text: title }),
      h('p', { class: 'app-row-m', text: [window.App.reports ? window.App.reports.fwText(r) : up(r.frameworks), r.template === 'auditor' ? 'Auditor evidence pack' : 'QBR / Board', r.edition === 'technical' ? 'Technical appendix edition' : 'Client edition'].filter(Boolean).join(' · ') }),
      h('p', { class: 'app-hist-state' }, h('span', { class: `app-tag${r.state === 'issued' ? '' : ' app-tag--draft'}`, text: stateLine })),
      r.prior ? h('p', { class: 'app-hint', text: `Run again from ${from ? `“${from.title || 'Untitled report'}” ` : ''}version ${r.prior.version}, issued ${ST.dateText(r.prior.issuedAt)}.` }) : null,
      child ? h('p', { class: 'app-hint', id: `${hid}-child`, text: `Already run again from version ${last.n}: a draft started ${ST.ageText(child.createdAt)}.` }) : null,
      versions.length ? h('ol', { class: 'app-rows app-hist-vers', 'aria-label': `Issued versions of ${title}` }, versions.slice().reverse().map(v => h('li', { class: 'app-row' },
        h('div', { class: 'app-row-main' }, h('p', { class: 'app-row-t', text: `Version ${v.n}` }), h('p', { class: 'app-row-m', text: `Issued ${ST.dateText(v.issuedAt)} · read-only` })),
        (() => { const b = btn('Open', () => go('version', { reportId: r.id, version: v.n }), { cls: 'app-row-act' }); b.setAttribute('aria-label', `Open version ${v.n} of ${title}, read-only`); return b; })()))) : null,
      h('div', { class: 'app-actions' }, actions),
      note);
  }

  // Run again: confirm, then main makes the new draft and starts the pull. Progress shows here; the builder opens at the end.
  async function runAgain(r, last, note, nav, s, setUnsub) {
    const ok = await confirmDialog({
      title: `Run “${r.title || 'this report'}” again?`, confirm: 'Run again',
      body: [
        `This starts a new draft from version ${last.n}: the same frameworks, template, sections and your text, then pulls fresh evidence for ${s.env.Name} from Liongard.`,
        `Your text is marked “Carried from v${last.n}: confirm” and stays out of every export until you confirm or rewrite it. Attestations and accepted risks that have expired fall back to Awaiting attestation or a plain Fail.`,
        `Version ${last.n} stays exactly as issued.`,
      ],
    });
    if (!ok || !nav.alive()) return;
    const b = document.getElementById(`run-${r.id}`);
    if (b) b.disabled = true;
    fill(note, loading('Starting the new draft…'));
    let res;
    try { res = await window.lgcr.report.runAgain({ reportId: r.id }); } catch (err) {
      if (!nav.alive()) return;
      fill(note, banner('error', 'Run again didn’t start.', errorText(err)));
      announce(`Run again didn’t start. ${errorText(err)}`);
      if (b) { b.disabled = false; b.focus(); }
      return;
    }
    if (!nav.alive()) return;
    const newId = res.draft.id;
    const openDraft = () => go('builder', { reportId: newId });
    if (!res.run) {
      fill(note, banner('warn', 'The new draft is ready, but the evidence pull didn’t start.', [res.runError || 'Liongard couldn’t be reached.', 'Open the draft and collect evidence when you’re ready; it builds from the next pull.'],
        [btn('Open the new draft', openDraft, { kind: 'primary', id: 'openNewDraft' }), btn('Collect evidence', () => go('collect'))]));
      announce('The new draft is ready, but the evidence pull didn’t start.');
      const o = document.getElementById('openNewDraft'); if (o) o.focus();
      return;
    }
    // Follow this pull's progress. When it lands (done or partial), open the builder on the new draft.
    const run = res.run;
    const bar = h('progress', { max: String(run.of), value: String(run.done), 'aria-labelledby': 'raText' });
    const txt = h('p', { class: 'app-hint', id: 'raText', text: `Collecting fresh evidence: ${run.done} of ${run.of} parts read.` });
    const paused = h('div', { role: 'status' });
    fill(note, h('div', { class: 'app-hist-run' }, h('p', { class: 'app-row-t', text: 'New draft made. Collecting fresh evidence…' }), bar, txt, paused,
      h('div', { class: 'app-actions' }, btn('Cancel the pull', async e => {
        e.currentTarget.disabled = true;
        try { await window.lgcr.run.cancel({ runId: run.runId }); } catch (err) { announce(errorText(err)); }
      }))));
    announce('New draft made. Collecting fresh evidence.');
    const handle = p => {
      if (!nav.alive() || !p || p.runId !== run.runId) return;
      if (p.state === 'paused') { fill(paused, banner('warn', null, p.message)); return; }
      if (p.state === 'running' && p.resumed) { fill(paused); return; }
      if (p.state === 'running' && p.part) { bar.value = p.done; txt.textContent = `Collecting fresh evidence: ${p.done} of ${p.of} parts read.`; return; }
      if (p.state === 'done' || p.state === 'partial') {
        setUnsub(null);
        announce(p.state === 'partial' ? 'Evidence collected, with gaps. Opening the new draft.' : 'Evidence collected. Opening the new draft.');
        openDraft();
        return;
      }
      if (p.state === 'cancelled' || p.state === 'failed') {
        setUnsub(null);
        fill(note, banner(p.state === 'failed' ? 'error' : 'info', p.state === 'failed' ? 'The pull failed; nothing was collected.' : 'Pull cancelled; nothing was collected.',
          [p.error || null, 'The new draft is kept. Collect evidence for it when you’re ready.'].filter(Boolean),
          [btn('Open the new draft', openDraft, { kind: 'primary', id: 'openNewDraft' }), btn('Collect evidence', () => go('collect'))]));
        announce(p.state === 'failed' ? 'The pull failed.' : 'Pull cancelled.');
      }
    };
    setUnsub(window.lgcr.run.onProgress(handle));
    // A very fast pull may have finished before we subscribed: check once.
    try {
      const st = await window.lgcr.run.status();
      if (nav.alive() && !st.running && st.last && st.last.runId === run.runId) handle(st.last);
    } catch {}
  }

  // ================= One issued version, read-only =================
  async function version(view, params, nav) {
    const reportId = params.reportId;
    const n = Number(params.version);
    const slot = h('div', null, loading('Opening the issued version…'));
    put(view, pageHead(`Version ${Number.isInteger(n) ? n : ''}`.trim(), 'Read-only: exactly what was issued, from its stored file. A correction makes a new version.'), slot);
    let v;
    try { v = await window.lgcr.report.open({ reportId, version: n }); } catch (err) {
      if (nav.alive()) fill(slot, banner('error', 'That version couldn’t be opened.', errorText(err), [btn('Report history', () => go('history'), { kind: 'primary' })]));
      return;
    }
    if (!nav.alive()) return;
    const m = v.model;
    const title = (m && m.meta.title) || v.draft.title || 'Untitled report';
    const issuedAt = ((v.versions || []).find(x => x.n === n) || {}).issuedAt;
    view.querySelector('h1').textContent = `${title}: version ${n}`;
    document.title = `${title}: version ${n} · Liongard Compliance Reports`;
    const facts = (m && m.locked && m.locked.facts) || {};
    const fws = (m && m.locked && m.locked.frameworks) || [];

    const exportNote = h('div', null);
    const B = window.LGCR_BUILDER;
    const exp = (fmt, label) => btn(label, async e => {
      const b = e.currentTarget; b.disabled = true;
      try {
        const r = B && B.exportFile ? await B.exportFile(reportId, fmt, { version: n }, { names: (m && m.meta.names) || null }) : await window.lgcr.export[fmt]({ reportId, version: n });
        if (!nav.alive()) return;
        if (!r) { announce('Export cancelled. Nothing was saved.'); return; }
        const t = B && B.savedText ? B.savedText(r) : `Saved ${r.name}.`;
        fill(exportNote, banner('ok', t, r.derivedFrom ? `Printed from the frozen version (${r.derivedFrom}).` : null)); announce(t);
      } catch (err) { if (nav.alive()) { fill(exportNote, banner('error', `${label} wasn’t saved.`, [errorText(err), 'The issued version is unchanged.'])); announce(errorText(err)); } }
      finally { b.disabled = false; }
    });
    const current = v.draft.state === 'issued' && v.draft.version === n;
    const frame = h('iframe', { class: 'app-hist-frame', title: `Version ${n} of ${title}, as issued (always light)`, sandbox: '', referrerpolicy: 'no-referrer' });
    const pvStatus = h('p', { class: 'app-hint', role: 'status', text: 'Loading the issued report…' });

    fill(slot,
      h('section', { class: 'app-card', 'aria-labelledby': 'verDetails' },
        h('h2', { id: 'verDetails', text: 'About this version' }),
        h('dl', { class: 'app-kv' },
          h('dt', { text: 'Issued' }), h('dd', { text: issuedAt ? `${ST.dateText(issuedAt)} at ${ST.timeText(issuedAt)}` : '–' }),
          h('dt', { text: 'Frameworks' }), h('dd', { text: fws.map(f => `${f.name} (catalogue ${f.version})${f.primary ? ', lead' : ''}`).join('; ') || up(v.draft.frameworks) }),
          h('dt', { text: 'Edition' }), h('dd', { text: m && m.meta.edition === 'technical' ? 'Technical appendix (names people and devices)' : 'Client report (counts only)' }),
          h('dt', { text: 'Evidence' }), h('dd', { text: (m && m.provenance && m.provenance.line) || '–' }),
          h('dt', { text: 'Report ID' }), h('dd', { class: 'app-mono', text: `${reportId} · version ${n}` }),
          m && m.meta.supersedes ? [h('dt', { text: 'Supersedes' }), h('dd', { text: `Version ${m.meta.supersedes.version}: ${m.meta.supersedes.reason || ''}` })] : null),
        fws.length ? h('table', { class: 'app-table' },
          h('caption', { text: 'Results as issued (counts, never a single percentage)' }),
          h('thead', null, h('tr', null, ['Framework', 'Evidenced', 'Pass', 'In part', 'Fail', 'Attested', 'Awaiting', 'Not assessed or no evidence'].map((t, i) => h('th', { scope: 'col', class: i ? 'app-num' : null, text: t })))),
          h('tbody', null, fws.map(f => {
            const k = x => facts[`fw.${f.id}.${x}`] ?? 0;
            return h('tr', null, h('th', { scope: 'row', text: f.name }),
              h('td', { class: 'app-num', text: `${k('evidenced')} of ${k('total')}` }), h('td', { class: 'app-num', text: String(k('pass')) }),
              h('td', { class: 'app-num', text: String(k('part')) }), h('td', { class: 'app-num', text: `${k('fail')}${k('risk') ? ` (${k('risk')} risk accepted)` : ''}` }),
              h('td', { class: 'app-num', text: String(k('attestedAll') || k('attested')) }), h('td', { class: 'app-num', text: String(k('awaitingAll') || k('awaiting')) }),
              h('td', { class: 'app-num', text: String(k('na')) }));
          }))) : null,
        h('div', { class: 'app-actions' },
          exp('pdf', 'Export PDF'), exp('html', 'Export HTML'),
          current ? btn('Exports and corrections', () => go('issue', { reportId })) : null,
          v.draft.prior ? btn(`Compare with version ${v.draft.prior.version}`, () => go('compare', { reportId })) : null,
          btn('Report history', () => go('history'))),
        exportNote),
      h('section', { class: 'app-card', 'aria-labelledby': 'verPreview' },
        h('h2', { id: 'verPreview', text: 'The report as issued' }), pvStatus, h('div', { class: 'app-bld-paper' }, frame)));

    try {
      const r = await window.lgcr.report.preview({ reportId, version: n });
      if (!nav.alive()) return;
      frame.srcdoc = r.html;
      pvStatus.textContent = `Issued version ${r.version} · ${r.pageSize || 'A4'} · stored file, not rebuilt`;
    } catch (err) { if (nav.alive()) pvStatus.textContent = `The issued report couldn’t be shown: ${errorText(err)}`; }
  }

  // ================= Compare: the four-bucket change set =================
  const BUCKETS = [
    { id: 'real', title: 'Real change', help: 'A result changed with the same evidence source and the same framework catalogue: something was really fixed, or broke.' },
    { id: 'coverage', title: 'Coverage change', help: 'What Liongard can see changed (No evidence ↔ a result, or different inspectors). “We can now see it” is not “we fixed it”.' },
    { id: 'framework', title: 'Framework change', help: 'A framework catalogue version changed, or a framework was added or dropped.' },
    { id: 'msp', title: 'Your changes', help: 'Attestations and accepted risks recorded, expired or removed, and findings closed. MSP change.' },
  ];
  const WORD = new Set(Object.values(ST.STATUS).map(x => x.word));
  // A status word becomes a chip (word + glyph); anything else (a catalogue version, open/closed) stays text.
  function wordCell(w) {
    if (w == null) return h('span', { class: 'app-hint', text: '–' });
    const base = String(w).split(' · ')[0];
    if (!WORD.has(base)) return h('span', { text: String(w) });
    const entry = Object.values(ST.STATUS).find(x => x.word === base);
    return ST.chip(document, { ...entry, word: String(w) });
  }
  function whatOf(e) {
    if (e.kind === 'framework') return [e.added && e.added.length ? `${ST.plural(e.added.length, 'control')} added` : null, e.removed && e.removed.length ? `${ST.plural(e.removed.length, 'control')} removed` : null].filter(Boolean).join(', ');
    if (e.kind === 'check' && e.controls && e.controls.length) return `Affects ${ST.plural(e.controls.length, 'control')}`;
    return '';
  }

  async function compare(view, params, nav) {
    const reportId = params.reportId;
    const slot = h('div', null, loading('Working out what changed…'));
    put(view, pageHead('What changed', 'Between the last issued version and this report, sorted into four kinds of change.'), slot);
    let d, v;
    try { [d, v] = await Promise.all([window.lgcr.report.diff({ reportId }), window.lgcr.report.open({ reportId })]); } catch (err) {
      if (nav.alive()) fill(slot, banner('error', 'The change set couldn’t be worked out.', errorText(err), [btn('Report history', () => go('history'), { kind: 'primary' })]));
      return;
    }
    if (!nav.alive()) return;
    const title = (v.draft && v.draft.title) || 'this report';
    view.querySelector('h1').textContent = `What changed: ${title}`;
    const back = h('div', { class: 'app-actions' },
      v.draft.state === 'draft' ? btn('Open the draft', () => go('builder', { reportId }), { kind: 'primary' }) : null,
      btn('Report history', () => go('history')));
    if (!d.prior) { fill(slot, banner('info', 'Nothing to compare with.', 'This report wasn’t run again from an issued version.'), back); return; }
    if (d.prior.missing) { fill(slot, banner('warn', `Version ${d.prior.version} is no longer on this computer.`, 'It may have passed the retention period (Settings), so the change set can’t be worked out.'), back); return; }
    if (d.needsRun || !d.buckets) {
      fill(slot, banner('info', 'No fresh evidence yet.', 'Collect evidence for this draft; the change set compares it with the last issued version.', [btn('Collect evidence', () => go('collect'), { kind: 'primary' })]), back);
      return;
    }
    const total = BUCKETS.reduce((n, b) => n + (d.counts[b.id] || 0), 0);
    fill(slot,
      h('p', { class: 'app-lead', text: `Compared with version ${d.prior.version}, issued ${ST.dateText(d.prior.issuedAt)}. ${total ? ST.plural(total, 'change') : 'No changes'} in all${v.draft.state === 'draft' ? ' (this draft’s evidence may still change before it is issued)' : ''}.` }),
      h('nav', { class: 'app-hist-jump', 'aria-label': 'Kinds of change' }, h('ul', null, BUCKETS.map(b => h('li', null,
        h('button', { type: 'button', class: 'app-link', on: { click: () => { const t = document.getElementById(`bk-${b.id}`); if (t) { t.focus(); t.scrollIntoView({ block: 'start' }); } } } }, `${b.title} (${d.counts[b.id] || 0})`))))),
      BUCKETS.map(b => {
        const list = d.buckets[b.id] || [];
        return h('section', { class: 'app-card app-hist-bucket', 'aria-labelledby': `bk-${b.id}`, dataset: { bucket: b.id } },
          h('h2', { id: `bk-${b.id}`, tabindex: '-1' }, b.title, ' ', h('span', { class: 'app-count', text: `(${list.length})` })),
          h('p', { class: 'app-hint', text: b.help }),
          list.length ? h('table', { class: 'app-table' },
            h('caption', { class: 'sr-only', text: `${b.title}: ${ST.plural(list.length, 'item')}` }),
            h('thead', null, h('tr', null, ['What', `Version ${d.prior.version}`, 'Now', 'Why it is here'].map(t => h('th', { scope: 'col', text: t })))),
            h('tbody', null, list.map(e => h('tr', { dataset: { key: e.key } },
              h('th', { scope: 'row' }, h('span', { text: e.name || e.key }), whatOf(e) ? h('span', { class: 'app-row-m app-block', text: whatOf(e) }) : null),
              h('td', null, wordCell(e.from)), h('td', null, wordCell(e.to)), h('td', { text: e.note || '' })))))
            : h('p', { class: 'app-hint', text: 'None.' }));
      }),
      back);
  }

  window.App.register('history', { title: 'Report history', needs: 'client', render });
  window.App.register('version', { title: 'Issued version', needs: 'client', render: version });
  window.App.register('compare', { title: 'What changed', needs: 'client', render: compare });
})();
