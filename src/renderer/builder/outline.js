// Report builder (WP12), outline pane: the report's sections and its controls.
//
// Sections (spec S6, accessibility §5 "Report outline"): one row per section, in the draft's order. Each row has a
// button that opens the section in the editor (aria-current on the open one), a real checkbox "Include <section>"
// (disabled, with "Required" in words, for the sections every report carries), and for the body sections Move up /
// Move down buttons. Alt+Up / Alt+Down move the focused row too (WCAG 2.5.7: no drag needed). After a move, focus
// stays on the moved row and one polite line says where it went ("Key findings moved to position 3 of 6.").
//
// Controls: every control of every framework in the report, grouped by framework, each a button that opens it in the
// editor, showing its locked status word. Filters (toggle buttons, aria-pressed): Fail, In part, No evidence narrow
// by status (any of the ones pressed); No commentary and Carried narrow further (all of the ones pressed). So "Fail"
// + "No commentary" lists the Fails the MSP hasn't explained yet (UX §5).
//
// "What changed" needs an issued version to compare with (v0.1 review A15/B6): on a first report its row shows a
// disabled, unticked switch and "Appears from version 2 (after Run again)".
//
// The pane is drawn from the session S (screen.js) and re-drawn after every save; focus comes back by focus key.
'use strict';

(function () {
  const B = window.LGCR_BUILDER = window.LGCR_BUILDER || {};
  const { h, icon } = window.App;
  const ST = window.LGCR_STATUS;

  // The report sections: the same list, titles, bands and locks as src/main/report/edits.js SECTIONS
  // (test/builder.test.js checks they agree). Only `body` sections move, and only among themselves.
  B.SECTIONS = Object.freeze([
    { id: 'cover', title: 'Cover', band: 'front', locked: true },
    { id: 'basis', title: 'About this report', band: 'front', locked: true },
    { id: 'summary', title: 'Executive summary', band: 'front', locked: false },
    { id: 'changes', title: 'What changed', band: 'body', locked: false },
    { id: 'results', title: 'Results by framework', band: 'body', locked: true },
    { id: 'findings', title: 'Key findings', band: 'body', locked: false },
    { id: 'recommendations', title: 'Recommendations and remediation plan', band: 'body', locked: false },
    { id: 'working', title: 'Where the evidence shows controls working', band: 'body', locked: true },   // S17 (model-lint)
    { id: 'needs', title: 'What we need from you', band: 'body', locked: false },
    { id: 'controls', title: 'Control-by-control evidence', band: 'body', locked: true },
    { id: 'signoff', title: 'Sign-off', band: 'back', locked: false },
    { id: 'appendix-sources', title: 'Appendix A: Evidence sources and dates', band: 'appendix', locked: true },
    { id: 'appendix-method', title: 'Appendix B: Method, status legend and glossary', band: 'appendix', locked: true },
    { id: 'appendix-technical', title: 'Appendix C: Technical appendix', band: 'appendix', locked: false },
    { id: 'appendix-open', title: 'Appendix D: Open findings and excluded items', band: 'appendix', locked: false },
  ]);
  B.SECTION = Object.fromEntries(B.SECTIONS.map(s => [s.id, s]));

  B.FILTERS = Object.freeze([
    { id: 'fail', label: 'Fail', kind: 'status' },
    { id: 'part', label: 'In part', kind: 'status' },
    { id: 'none', label: 'No evidence', kind: 'status' },
    { id: 'outside', label: 'Outside Liongard’s view', kind: 'extra' },   // 4 Dec 2026: the controls only your input completes
    { id: 'nocomment', label: 'No commentary', kind: 'extra' },
    { id: 'carried', label: 'Carried', kind: 'extra' },
  ]);

  // The status entry (word, tone, glyph) for a control. The WORD is always main's D16 word (with AGING/STALE); the
  // tone and glyph come from status.js so the app and the report never disagree.
  B.statusOf = c => {
    const base = c.noEvidence ? ST.STATUS.noEvidence : ST.STATUS[c.status] || ST.STATUS.na;
    return { word: c.word || base.word, tone: base.tone, glyph: base.glyph };
  };
  B.chipOf = c => ST.chip(document, B.statusOf(c));

  // Does a control pass the outline filters?
  B.matches = (S, c) => {
    const f = S.filters;
    const status = B.FILTERS.filter(x => x.kind === 'status' && f.has(x.id));
    if (status.length && !status.some(x => (x.id === 'fail' && ['fail', 'risk'].includes(c.status))
      || (x.id === 'part' && ['inpart', 'partial'].includes(c.status))
      || (x.id === 'none' && c.noEvidence))) return false;
    const b = S.model && S.model.blocks[`commentary:${c.key}`];
    if (f.has('outside') && c.monitored !== false) return false;
    if (f.has('nocomment') && b && b.origin === 'msp') return false;
    if (f.has('carried') && !(b && b.carried && !b.carried.confirmed)) return false;
    return true;
  };

  // ---------- Your input (4 Dec 2026, owner request) ----------
  // A control Liongard has no test for (model `monitored: false`, every framework) is completed by the MSP's input: a
  // statement (attestation) or a note (commentary). B.inputOf → null for a monitored control, else
  //   { state: 'statement' | 'note' | 'assessor' | 'needed' }   ('assessor': a test only the assessor performs)
  // B.inputProgress → { total, done } over the report's controls that the MSP can complete (assessor tests left out).
  B.inputOf = (S, c) => {
    if (!c || c.monitored !== false) return null;
    const m = S.model;
    const att = m && m.register && m.register.attestations[c.key];
    const b = m && m.blocks[`commentary:${c.key}`];
    if (att && !(c.mark && c.mark.expired)) return { state: 'statement' };
    if (b && b.origin === 'msp' && String(b.text || '').trim()) return { state: 'note' };
    if (c.assessorTest) return { state: 'assessor' };
    return { state: 'needed' };
  };
  B.inputProgress = S => {
    const m = S.model;
    if (!m) return { total: 0, done: 0 };
    const keys = [...new Set(m.locked.frameworks.flatMap(f => f.controls))];
    const states = keys.map(k => B.inputOf(S, m.locked.controls[k])).filter(x => x && x.state !== 'assessor');
    return { total: states.length, done: states.filter(x => x.state !== 'needed').length };
  };
  const INPUT_MARK = { needed: ['✎ Needs your input', 'app-bld-yi'], statement: ['✓ Statement recorded', 'app-bld-yi app-bld-yi--done'], note: ['✓ Note added', 'app-bld-yi app-bld-yi--done'], assessor: ['Assessor test', 'app-bld-badge'] };
  B.inputMark = (S, c) => { const i = B.inputOf(S, c); if (!i) return null; const [text, cls] = INPUT_MARK[i.state]; return h('span', { class: cls, text }); };

  // The body band in the draft's order (for "position k of n").
  const bodyOrder = draft => draft.sections.filter(s => (B.SECTION[s.id] || {}).band === 'body').map(s => s.id);

  // Move a section by -1/+1 and say where it landed.
  B.moveSection = async (S, id, by, keepKey) => {
    const order = bodyOrder(S.draft);
    const i = order.indexOf(id);
    if (i < 0 || i + by < 0 || i + by >= order.length) return;
    const title = B.SECTION[id].title;
    await S.save([{ op: 'move', id, by }], {
      message: () => { const now = bodyOrder(S.draft); return `${title} moved to position ${now.indexOf(id) + 1} of ${now.length}.`; },
      focus: keepKey || `sec:${id}`, fallbackFocus: `sec:${id}`,
    });
  };

  // Is a section available in this draft? A15 marks it `available: false` (on the draft's section entry or the model's);
  // "What changed" is also unavailable while the draft has no prior issued version, whatever an older main says.
  const UNAVAILABLE_TEXT = { changes: 'Appears from version 2 (after Run again)' };
  B.sectionAvailable = (S, s) => {
    if (s.available === false) return false;
    const ms = S.model && Array.isArray(S.model.sections) ? S.model.sections.find(x => x.id === s.id) : null;
    if (ms && ms.available === false) return false;
    if (s.id === 'changes' && !S.draft.prior) return false;
    return true;
  };

  // ---------- Sections ----------
  function sectionRow(S, s, order) {
    const meta = B.SECTION[s.id];
    if (!meta) return null;
    const isTech = s.id === 'appendix-technical';
    const current = S.sel.kind === 'section' && S.sel.id === s.id;
    const sw = `sw-${s.id}`;
    const lockId = `lk-${s.id}`;
    const pos = order.indexOf(s.id);
    const carried = sectionCarried(S, s.id);
    const available = B.sectionAvailable(S, s);
    const offText = available ? null : UNAVAILABLE_TEXT[s.id] || 'Not available for this report';
    const open = B.fk(h('button', { type: 'button', class: 'app-bld-sec-b', 'aria-current': current ? 'true' : null, on: { click: () => S.select({ kind: 'section', id: s.id }, { focusEditor: true }) } },
      h('span', { class: 'app-bld-sec-t', text: meta.title }),
      s.on && available ? null : h('span', { class: 'app-bld-off', text: available ? 'Off' : 'Not yet' }),
      carried ? h('span', { class: 'app-bld-badge', text: `${carried} carried` }) : null), `sec:${s.id}`);
    const row = h('li', { class: `app-bld-sec${current ? ' is-current' : ''}${s.on && available ? '' : ' is-off'}`, dataset: { sec: s.id } }, open);
    // The switch: a real checkbox. Locked sections keep it, disabled and checked, with the reason in words.
    const box = B.fk(h('input', { type: 'checkbox', id: sw, checked: !!s.on && available, disabled: meta.locked || isTech || !available || S.readOnly,
      'aria-describedby': meta.locked || isTech || !available ? lockId : null,
      on: { change: e => S.save([{ op: 'section', id: s.id, on: e.target.checked }], { message: `${meta.title} ${e.target.checked ? 'included' : 'left out'}.`, focus: `swi:${s.id}` }) } }), `swi:${s.id}`);
    // UI review U10: a required section shows one lock icon (tooltip "Required section"), not a greyed checkbox, a
    // padlock and a word, so the titles keep their width. Its reason stays in words for screen readers.
    const ctl = h('div', { class: 'app-bld-sec-c' },
      meta.locked ? h('span', { class: 'app-bld-lock app-bld-req', id: lockId, title: 'Required section' }, icon('lock'), h('span', { class: 'sr-only', text: `${meta.title}: required section, every report carries it.` }))
        : h('span', { class: 'app-bld-sw' }, box, h('label', { for: sw, class: 'sr-only', text: `Include ${meta.title}` }),
          isTech ? h('span', { class: 'app-bld-lock', id: lockId, text: 'Follows the edition' }) : null),
      meta.band === 'body' ? h('span', { class: 'app-bld-mv' },
        B.fk(h('button', { type: 'button', class: 'app-bld-mv-b', 'aria-label': `Move ${meta.title} up`, title: 'Move up (Alt+Up)', disabled: pos <= 0 || S.readOnly,
          on: { click: () => B.moveSection(S, s.id, -1, `mvu:${s.id}`) } }, h('span', { 'aria-hidden': 'true', text: '↑' })), `mvu:${s.id}`),
        B.fk(h('button', { type: 'button', class: 'app-bld-mv-b', 'aria-label': `Move ${meta.title} down`, title: 'Move down (Alt+Down)', disabled: pos >= order.length - 1 || S.readOnly,
          on: { click: () => B.moveSection(S, s.id, 1, `mvd:${s.id}`) } }, h('span', { 'aria-hidden': 'true', text: '↓' })), `mvd:${s.id}`)) : null);
    row.append(ctl);
    // An unavailable section says why on its own line under the row, so a long reason never squeezes the title.
    if (!available && !meta.locked && !isTech) row.append(h('span', { class: 'app-bld-hint', id: lockId, text: offText }));
    if (meta.band === 'body' && !S.readOnly) {
      row.addEventListener('keydown', e => {
        if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
        e.preventDefault();
        B.moveSection(S, s.id, e.key === 'ArrowUp' ? -1 : 1, `sec:${s.id}`);
      });
    }
    return row;
  }

  // How many carried (unconfirmed) items a section holds, for its badge.
  function sectionCarried(S, id) {
    const m = S.model;
    if (!m) return 0;
    const open = b => b && b.carried && !b.carried.confirmed;
    if (id === 'summary') return open(m.blocks.narrative) ? 1 : 0;
    if (id === 'findings') return m.findings.filter(open).length;
    if (id === 'recommendations') return m.recommendations.filter(open).length;
    if (id === 'controls') return Object.entries(m.blocks).filter(([k, b]) => k.startsWith('commentary:') && open(b)).length;
    return 0;
  }

  // ---------- Controls ----------
  function controlList(S) {
    const m = S.model;
    if (!m) return h('p', { class: 'app-hint', text: 'Controls appear once evidence has been pulled.' });
    const sec = m.sections.find(s => s.id === 'controls');
    const fws = (sec && sec.frameworks) || m.locked.frameworks.map(f => ({ packId: f.id, name: f.name, groups: [{ group: '', title: '', rows: f.controls }] }));
    let shown = 0, total = 0;
    const blocks = fws.map(fw => {
      const items = [];
      for (const g of fw.groups) for (const key of g.rows) {
        const c = m.locked.controls[key];
        if (!c) continue;
        total++;
        if (!B.matches(S, c)) continue;
        shown++;
        const b = m.blocks[`commentary:${key}`];
        const current = S.sel.kind === 'control' && S.sel.id === key;
        items.push(h('li', null, B.fk(h('button', { type: 'button', class: `app-bld-ctl${current ? ' is-current' : ''}`, 'aria-current': current ? 'true' : null,
          on: { click: () => S.select({ kind: 'control', id: key }, { focusEditor: true }) } },
          h('span', { class: 'app-bld-ctl-id', text: c.id }),
          h('span', { class: 'app-bld-ctl-n', text: c.name }),
          h('span', { class: 'app-bld-ctl-m' }, B.chipOf(c),
            B.inputMark(S, c),
            b && b.origin === 'msp' && (c.monitored !== false || (b.carried && !b.carried.confirmed)) ? h('span', { class: 'app-bld-badge', text: b.carried && !b.carried.confirmed ? 'Carried' : 'Commentary' }) : null,
            c.hidden ? h('span', { class: 'app-bld-badge', text: 'Group hidden' }) : null)), `ctl:${key}`)));
      }
      return items.length ? h('div', { class: 'app-bld-fw' }, h('h3', { class: 'app-bld-fw-t', text: fw.name }), h('ul', { class: 'app-bld-ctls' }, items)) : null;
    });
    S.visibleControls = fws.flatMap(fw => fw.groups.flatMap(g => g.rows)).filter(k => m.locked.controls[k] && B.matches(S, m.locked.controls[k]));
    return [
      h('p', { class: 'app-hint', id: 'ctlCount', text: `${S.filters.size ? `Showing ${shown} of ${total} controls.` : `${total} controls.`}${S.filters.has('outside') ? (() => { const p = B.inputProgress(S); return ` ${p.total - p.done} still need your input.`; })() : ''}` }),
      shown ? blocks : h('p', { class: 'app-bld-empty', text: 'No control matches these filters.' }),
    ];
  }

  function filterBar(S) {
    const m = S.model;
    const count = id => (m ? Object.values(m.locked.controls).filter(c => B.matches({ ...S, filters: new Set([id]) }, c)).length : 0);
    return h('div', { class: 'app-bld-filters', role: 'group', 'aria-label': 'Filter controls', 'aria-describedby': 'ctlCount' },
      B.FILTERS.map(f => B.fk(h('button', { type: 'button', class: 'app-bld-flt', 'aria-pressed': String(S.filters.has(f.id)), disabled: !m,
        on: { click: () => {
          if (S.filters.has(f.id)) S.filters.delete(f.id); else S.filters.add(f.id);
          B.renderOutline(S);
          B.refocus(`flt:${f.id}`);
        } } }, h('span', { text: f.label }), h('span', { class: 'app-bld-flt-n', text: String(count(f.id)) })), `flt:${f.id}`)));
  }

  // Draw (or re-draw) the outline pane.
  B.renderOutline = S => {
    const order = bodyOrder(S.draft);
    window.App.fill(S.els.outline,
      h('h2', { class: 'app-bld-pane-t', id: 'outlineTitle', tabindex: '-1', text: 'Outline' }),
      h('h3', { class: 'app-bld-sub', id: 'secTitle', text: 'Sections' }),
      h('ul', { class: 'app-bld-secs', 'aria-labelledby': 'secTitle' }, S.draft.sections.map(s => sectionRow(S, s, order))),
      h('p', { class: 'app-hint', text: 'Move body sections with the arrow buttons, or Alt+Up and Alt+Down.' }),
      h('h3', { class: 'app-bld-sub', id: 'ctlTitle', text: 'Controls' }),
      filterBar(S),
      controlList(S));
  };
})();
