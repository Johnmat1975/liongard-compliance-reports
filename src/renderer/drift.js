// Drift report screen (3 Dec 2026, owner request "what changed since the last report"). Per client: the newest evidence
// pull against the last report (or another report or pull chosen in "Compare with"), sorted into what got worse, what
// Liongard can no longer see, different devices or accounts, what got better, what Liongard can now see, scope moves,
// the framework change set of the report, and inspector changes. "Collect fresh evidence" runs a pull from here; the
// exports (PDF, HTML, CSV; client edition with counts only, technical edition with names) come from main (drift:export).
// Data from main (drift:get); text only via textContent.
'use strict';

(function () {
  const { h, btn, banner, pageHead, loading, confirmDialog, errorText, go, fill, put } = window.App;
  const ST = window.LGCR_STATUS;
  const announce = t => window.App.announce(t);
  const WORD = { pass: 'PASS', partial: 'IN PART', fail: 'FAIL', none: 'NO EVIDENCE', na: 'NOT ASSESSED' };
  const KINDS = [
    { id: 'worse', title: 'Got worse', help: 'The result went down with evidence both times: something in the estate changed.' },
    { id: 'lostSight', title: 'Liongard can no longer see', help: 'There was evidence last time and none now: an inspector stopped reporting or lost access. A gap in what Liongard sees, not a failure.' },
    { id: 'items', title: 'Different devices or accounts', help: 'Same result, but different devices or accounts fail now.' },
    { id: 'better', title: 'Got better', help: 'The result went up with evidence both times.' },
    { id: 'seeNow', title: 'Liongard can now see', help: 'No evidence last time, evidence now. Liongard can now see this area; that is not a fix.' },
    { id: 'scope', title: 'More or fewer in scope', help: 'Same result and failures, but the number of devices or accounts in scope changed.' },
  ];
  const BUCKETS = { real: 'Real change', coverage: 'Coverage change', framework: 'Framework change', msp: 'MSP change' };
  let chosen = {};   // per client: the baseline id picked in "Compare with"

  const chipOf = s => { const word = WORD[s] || 'NO EVIDENCE'; const entry = Object.values(ST.STATUS).find(x => x.word === word); return ST.chip(document, entry || { word, tone: 'none', glyph: '–' }); };
  const wordCell = w => { if (w == null) return h('span', { class: 'app-hint', text: '–' }); const base = String(w).split(' · ')[0]; const entry = Object.values(ST.STATUS).find(x => x.word === base); return entry ? ST.chip(document, { ...entry, word: String(w) }) : h('span', { text: String(w) }); };
  const popText = p => (p && Number.isFinite(p.inScope) ? `${p.passing || 0} of ${p.inScope} ${p.unit || ''} passing` : '');
  const kpi = (n, label, tone) => h('div', { class: `app-drift-kpi${tone && n ? ` app-drift-kpi--${tone}` : ''}` }, h('span', { class: 'app-drift-n', text: String(n) }), h('span', { text: label }));
  const names = l => l.slice(0, 12).map(i => i.t).join(', ') + (l.length > 12 ? ` and ${l.length - 12} more` : '');

  function checkTable(list, title) {
    return h('table', { class: 'app-table' },
      h('caption', { class: 'sr-only', text: title }),
      h('thead', null, h('tr', null, ['Check', 'Last report', 'Now', 'What changed'].map(t => h('th', { scope: 'col', text: t })))),
      h('tbody', null, list.map(c => h('tr', { dataset: { key: c.key } },
        h('th', { scope: 'row', text: c.name || c.key }),
        h('td', null, chipOf(c.from), popText(c.pop.from) ? h('span', { class: 'app-row-m app-block', text: popText(c.pop.from) }) : null),
        h('td', null, chipOf(c.to), popText(c.pop.to) ? h('span', { class: 'app-row-m app-block', text: popText(c.pop.to) }) : null),
        h('td', null,
          c.newlyFailing.length ? h('p', { class: 'app-drift-line' }, h('strong', { text: `Newly failing (${c.newlyFailing.length}): ` }), names(c.newlyFailing)) : null,
          c.fixed.length ? h('p', { class: 'app-drift-line' }, h('strong', { text: `Fixed (${c.fixed.length}): ` }), names(c.fixed)) : null,
          !c.sameSources && ['worse', 'better', 'items'].includes(c.kind) ? h('p', { class: 'app-hint', text: 'Read from a different set of inspectors this time.' }) : null,
          c.tools && c.tools.length ? h('p', { class: 'app-hint', text: `Sources: ${c.tools.join(', ')}` }) : null)))));
  }

  async function exportIt(v, format, edition) {
    if (edition === 'technical') {
      const ok = await confirmDialog({ title: 'Export the technical edition?', body: `It names devices and accounts at ${v.client}. Share it only with people who need the names.`, confirm: 'Export with names' });
      if (!ok) return;
    }
    try {
      const r = await window.lgcr.drift.export({ baseline: v.baseline && v.baseline.id, format, edition, confirmNames: edition === 'technical' });
      if (r && r.file) { announce(`Saved ${r.file}`); const m = document.getElementById('driftExpMsg'); if (m) m.textContent = `Saved ${r.file}`; }
      return r;
    } catch (err) { announce(errorText(err)); const m = document.getElementById('driftExpMsg'); if (m) m.textContent = errorText(err); return null; }
  }

  async function collect(slot, nav, rerender) {
    let runId = null;
    const status = h('p', { class: 'app-hint', role: 'status', text: 'Starting the evidence pull…' });
    fill(slot, h('section', { class: 'app-card' }, h('h2', { text: 'Collecting fresh evidence' }), status, h('progress', { max: 7, value: 0, class: 'app-drift-progress' })));
    const bar = slot.querySelector('progress');
    const unsub = window.lgcr.run.onProgress(p => {
      if (!nav.alive() || !p || (runId && p.runId !== runId)) return;
      if (p.state === 'running' && p.part) { status.textContent = `${p.label}: ${p.partState === 'done' ? 'read' : p.partState === 'error' ? 'couldn’t read' : 'reading'}`; if (bar && Number.isFinite(p.of)) { bar.max = p.of; bar.value = p.done; } }
      else if (p.state === 'paused') status.textContent = p.message || 'Liongard asked the app to slow down; it will resume by itself.';
      else if (['done', 'partial', 'cancelled', 'failed'].includes(p.state)) { unsub(); if (nav.alive()) rerender(); }
    });
    try { const r = await window.lgcr.run.start({}); runId = r && r.runId; } catch (err) { unsub(); if (nav.alive()) fill(slot, banner('error', 'The evidence pull couldn’t start.', errorText(err), [btn('Back', rerender)])); }
  }

  async function render(view, _params, nav) {
    const s = nav.settings;
    const slot = h('div', null, loading('Working out what changed…'));
    put(view, pageHead('Drift report', `What changed for ${s.env.Name} since the last report: the newest evidence pull against the pull behind that report.`), slot);
    const rerender = () => render(view, _params, nav);
    let v;
    try { v = await window.lgcr.drift.get({ baseline: chosen[s.env.ID] }); } catch (err) {
      if (chosen[s.env.ID]) { delete chosen[s.env.ID]; return rerender(); }
      if (nav.alive()) fill(slot, banner('error', 'The drift report couldn’t be worked out.', errorText(err), [btn('Back to Home', () => go('home'), { kind: 'primary' })]));
      return;
    }
    if (!nav.alive()) return;
    const collectBtn = btn('Collect fresh evidence', () => collect(slot, nav, rerender), { kind: v.reason === 'noNewEvidence' || v.reason === 'onePull' || v.reason === 'noEvidence' ? 'primary' : 'secondary', id: 'driftCollect' });
    // "Compare with": issued versions, drafts, then pulls no report uses; the current pull itself is never offered.
    const usedByReport = new Set(v.baselines.filter(b => b.kind !== 'pull').map(b => b.snapshotId));
    const offer = v.baselines.filter(b => !v.current || b.snapshotId !== v.current.snapshotId).filter(b => b.kind !== 'pull' || !usedByReport.has(b.snapshotId) || (v.baseline && v.baseline.id === b.id));
    const labelOf = b => (b.kind === 'issued' ? `${b.title} · version ${b.version}, issued ${ST.dateText(b.issuedAt)}` : b.kind === 'draft' ? `${b.title} · draft, evidence ${ST.dateText(b.pulledOn)}` : `Evidence pull of ${ST.dateText(b.pulledOn)}`);
    const group = (kind, label) => { const l = offer.filter(b => b.kind === kind); return l.length ? h('optgroup', { label }, l.map(b => h('option', { value: b.id, selected: !!(v.baseline && b.id === v.baseline.id), text: labelOf(b) }))) : null; };
    const picker = offer.length ? h('div', { class: 'app-field' },
      h('label', { for: 'driftBase', text: 'Compare with' }),
      h('select', { id: 'driftBase', on: { change: e => { chosen[s.env.ID] = e.target.value; rerender(); } } },
        group('issued', 'Issued reports'), group('draft', 'Drafts'), group('pull', 'Evidence pulls with no report'))) : null;
    const head = h('section', { class: 'app-card' },
      h('h2', { text: 'Comparison' }),
      v.current ? h('p', { text: `Newest evidence: ${ST.dateText(v.current.pulledOn)}${v.current.state === 'partial' ? ' (partial pull)' : ''}.` }) : null,
      picker, h('div', { class: 'app-actions' }, collectBtn));
    if (v.reason === 'noEvidence') { fill(slot, head, banner('info', 'No evidence for this client yet.', 'Collect evidence first; the drift report compares two pulls.')); return; }
    if (v.reason === 'onePull') { fill(slot, head, banner('info', 'Only one evidence pull so far.', 'Collect fresh evidence to see what changed since then.')); return; }
    if (v.reason === 'noNewEvidence' || !v.drift) { fill(slot, head, banner('info', 'Nothing newer than the last report.', 'The last report used the newest evidence pull. Collect fresh evidence to see what changed since.')); return; }

    const d = v.drift, c = d.counts;
    const edition = h('select', { id: 'driftEdition' }, h('option', { value: 'client', text: 'Client edition (counts only)' }), h('option', { value: 'technical', text: 'Technical edition (names devices and accounts)' }));
    const exp = h('section', { class: 'app-card', 'aria-labelledby': 'driftExp' }, h('h2', { id: 'driftExp', text: 'Export' }),
      h('div', { class: 'app-field' }, h('label', { for: 'driftEdition', text: 'Edition' }), edition),
      h('div', { class: 'app-actions' }, ['pdf', 'html', 'csv'].map(f => btn(`Export ${f.toUpperCase()}`, () => exportIt(v, f, edition.value), { kind: f === 'pdf' ? 'primary' : 'secondary', id: `driftExp-${f}` }))),
      h('p', { class: 'app-hint', text: `In ${window.LGCR_LANG && v.language ? window.LGCR_LANG.nameOf(v.language) : 'the client’s report language'} (the last report’s language). The client edition carries counts only.` }),
      h('p', { id: 'driftExpMsg', class: 'app-hint', role: 'status' }));
    const summary = h('section', { class: 'app-card', 'aria-labelledby': 'driftSum' },
      h('h2', { id: 'driftSum', text: `Since ${labelOf(v.baseline)}` }),
      h('p', { class: 'app-lead', text: `Evidence of ${ST.dateText(d.from)} against ${ST.dateText(d.to)}${d.days != null ? ` (${ST.plural(d.days, 'day')})` : ''}.${d.fromState === 'partial' || d.toState === 'partial' ? ' One of the pulls was partial, so some changes may only be gaps in reading.' : ''}` }),
      d.engineChanged ? banner('warn', 'Scored by different check rules.', 'The two pulls were scored by different versions of the check rules (an app update), so some changes may come from the scoring rather than the client’s systems.') : null,
      h('div', { class: 'app-drift-kpis' },
        kpi(c.worse, 'got worse', 'bad'), kpi(c.better, 'got better', 'good'), kpi(c.newlyFailing, 'newly failing devices or accounts', 'bad'), kpi(c.fixed, 'fixed', 'good'),
        kpi(c.seeNow, 'Liongard can now see'), kpi(c.lostSight, 'Liongard can no longer see', 'bad'), kpi(c.sourcesAdded + c.sourcesRemoved + c.sourcesWorse + c.sourcesBetter, 'inspector changes')),
      h('p', { class: 'app-hint', text: 'A fix is counted only when Liongard had evidence both times. What Liongard can now (or no longer) see is coverage, listed on its own.' }));
    const kinds = KINDS.map(k => {
      const list = d.checks.filter(x => x.kind === k.id);
      if (!list.length) return null;
      return h('section', { class: 'app-card', 'aria-labelledby': `dk-${k.id}`, dataset: { kind: k.id } },
        h('h2', { id: `dk-${k.id}` }, k.title, ' ', h('span', { class: 'app-count', text: `(${list.length})` })), h('p', { class: 'app-hint', text: k.help }), checkTable(list, k.title));
    });
    const rows = d.controls ? Object.keys(BUCKETS).flatMap(b => (d.controls.buckets[b] || []).map(e => ({ ...e, bucket: b }))) : [];
    const controls = h('section', { class: 'app-card', 'aria-labelledby': 'dk-controls' }, h('h2', { id: 'dk-controls', text: 'Framework controls' }),
      !d.controls ? h('p', { class: 'app-hint', text: 'Compared with an evidence pull, not a report, so there is no framework view.' })
        : rows.length ? h('table', { class: 'app-table' }, h('thead', null, h('tr', null, ['What', 'Kind of change', 'Last report', 'Now', 'Why it is here'].map(t => h('th', { scope: 'col', text: t })))),
          h('tbody', null, rows.map(e => h('tr', null, h('th', { scope: 'row', text: e.name || e.key }), h('td', { text: BUCKETS[e.bucket] }), h('td', null, wordCell(e.from)), h('td', null, wordCell(e.to)), h('td', { text: e.note || '' })))))
          : h('p', { class: 'app-hint', text: 'No framework control changed.' }));
    const src = d.sources;
    const srcGroups = [['added', 'Inspectors added'], ['removed', 'Inspectors removed'], ['worse', 'Inspectors in worse health'], ['better', 'Inspectors in better health']].filter(([k]) => src[k].length);
    const sources = h('section', { class: 'app-card', 'aria-labelledby': 'dk-src' }, h('h2', { id: 'dk-src', text: 'Inspectors' }),
      srcGroups.length ? srcGroups.map(([k, t]) => h('div', null, h('h3', { text: `${t} (${src[k].length})` }), h('ul', null, src[k].map(r => h('li', { text: `${r.inspector}${r.name ? ` · ${r.name}` : ''}${r.from ? ` (${r.from} → ${r.health})` : ''}` })))))
        : h('p', { class: 'app-hint', text: 'No inspector was added or removed, and none changed health.' }));
    fill(slot, head, summary, c.changes ? null : banner('info', 'Nothing changed between the two pulls.', ''), kinds, controls, sources, exp);
  }

  window.App.register('drift', { title: 'Drift report', needs: 'client', render });
})();
