// S4 Frameworks: the recommender's tiers, each framework with its "Because …" reason, a "Confirm: …" question where
// the rule needs one, and the coverage preview ("Liongard can evidence N of M … for this client's stack") before any
// pull. The MSP chooses 1 to 4 frameworks and one primary. Every framework appears in exactly one tier; nothing is
// left out silently: a framework with no pack says "Not available yet: <name>".
// States (Screens S4): no regional match → the CIS baseline state; under 15% coverage → the attestation-workbook
// warning.
// GR-9 (product owner decision, v0.1 review B1): the defaults always validate. A reason is asked for only when the MSP
// un-ticks a framework the app pre-ticked (Baseline or Likely required). A Recommended framework left unticked, or one
// left out because more than 4 would have been pre-ticked, needs no reason: the report's scope prints it automatically
// ("Not included: recommended because …"), unless the MSP types their own reason in the optional field.
// L13 (live review, 1 Dec 2026): the pre-ticks come from main (`defaults`: the lead baseline, then Likely required,
// then further baselines); a Recommended framework left out with no typed reason goes to the report as the neutral
// "Also relevant, available on request." and is flagged in `wiz.alsoRelevant` (never "Excluded by <MSP>" with no reason);
// a framework covered by another for this entity (NIS2 by DORA) sits under Not applicable and ticking it is the override.
// Native checkboxes and radios in fieldsets; problems are listed in one summary at the top that links to each field.
// Must-fix language-picker: under the list, "Report language: English (UK), from client country GB · Change". Change
// opens the shared picker (lang-picker.js); a pick is saved as this client's default (profile:save { language }), which
// report:create uses for the new draft.
// Must-fix one-report-per-framework: with 2 or more frameworks ticked, a "Report layout" radio group under the list:
// "A separate report for each framework (N reports)" (the default) or "One combined report (management summary)". It
// goes to report:create as `layout` (wizard state, saved with the client's choices). With separate reports the "Lead
// framework" radios are hidden (there is no shared order to lead; the first ticked one is listed first).
'use strict';

(function () {
  const { h, btn, banner, pageHead, loading, steps, errorText, go, fill, put } = window.App;
  const ST = window.LGCR_STATUS;
  const MAX = 4;
  const PRETICK = new Set(['baseline', 'required']);                       // pre-ticked tiers (up to MAX of them)
  const LISTED = new Set(['baseline', 'required', 'recommended']);         // left out → printed in the report's scope
  const REASON_MAX = 200;                                                  // main's limit for a short text (edits.js)
  const ALSO_RELEVANT = 'Also relevant, available on request.';            // L13 fallback if main sends no text

  // The scope line printed for a recommended framework the MSP left out without typing a reason (B1).
  //   autoReason(item, tierLabel, capped) → "Not included: recommended because the client profile shows: Takes card payments."
  function autoReason(it, label, capped) {
    const why = String(it.because || '').replace(/^Possibly applies: /, '').trim();
    const text = `Not included: ${label.toLowerCase()} because the client profile shows: ${why}${capped ? ` A report covers at most ${MAX} frameworks.` : ''}`;
    return text.length > REASON_MAX ? `${text.slice(0, REASON_MAX - 1)}…` : text;
  }

  async function render(view, params, nav) {
    const s = nav.settings;
    // U3: the wizard's saved choices for this client seed an empty wizard; the step bar marks done from state.
    const wiz = window.App.loadWizard ? await window.App.loadWizard(s.env.ID) : window.App.wizardFor(s.env.ID);
    if (!nav.alive()) return;
    const skip = params.skip === '1' || wiz.skip;
    put(view, steps('frameworks', window.App.wizardDone ? { done: window.App.wizardDone(wiz) } : undefined), pageHead(`Frameworks for ${s.env.Name}`, 'Choose 1 to 4 frameworks for this report, and which one leads. Each recommendation says why.'));
    const slot = h('div', null, loading('Working out which frameworks fit…'));
    put(view, slot);
    let out, prof = null;
    try {
      [out, prof] = await Promise.all([
        window.lgcr.profile.recommend(skip ? { profile: {}, capabilities: 'latest' } : { capabilities: 'latest' }),
        window.lgcr.profile.get({ languages: true }).catch(() => null),   // the language row only; a failure leaves it on its defaults
      ]);
    } catch (err) {
      if (nav.alive()) fill(slot, banner('error', 'The recommendation couldn’t load.', errorText(err), [btn('Try again', () => go('frameworks', params, { replace: true }), { kind: 'primary' }), btn('Edit profile', () => go('profile'))]));
      return;
    }
    if (!nav.alive()) return;

    const tierLabel = id => ((out.tierLabels || []).find(t => t.id === id) || { label: id }).label;
    const due = new Set(out.dueForReview || []);
    const items = out.items || [];
    const selectable = it => it.availability === 'ready' && it.pack;
    // Every recommended framework (Baseline, Likely required, Recommended): main records each one left out, with its
    // reason, in the report's scope (GR-9).
    const recommended = items.filter(it => LISTED.has(it.tier) && selectable(it)).map(it => it.pack.id);
    // The app's own pre-ticks (L13: main's `defaults`, the lead baseline, then Likely required, then further baselines),
    // at most MAX. Only un-ticking one of THESE needs a reason. Any beyond MAX are listed above the form
    // ("Not pre-selected …") and need no reason. An older main without `defaults`: Baseline, then Likely required.
    const preferred = Array.isArray(out.defaults)
      ? [...out.defaults, ...(out.cappedDefaults || [])].filter(pid => items.some(it => selectable(it) && it.pack.id === pid))
      : ['baseline', 'required'].flatMap(t => items.filter(it => it.tier === t && selectable(it)).map(it => it.pack.id));
    const preTicked = preferred.slice(0, MAX);
    const capped = preferred.slice(MAX);
    const needsReason = pid => preTicked.includes(pid);
    const itemOf = pid => items.find(it => it.pack && it.pack.id === pid);
    const alsoText = out.alsoRelevantText || ALSO_RELEVANT;
    // L13: a Recommended framework (not one capped out of the pre-ticks) left out with no typed reason is listed neutrally.
    const quietly = pid => { const it = itemOf(pid); return !!it && it.tier === 'recommended' && !needsReason(pid) && !capped.includes(pid); };
    const scopeLine = pid => { const it = itemOf(pid); return quietly(pid) ? alsoText : autoReason(it, tierLabel(it.tier), capped.includes(pid)); };

    // Starting choice: what the MSP picked before in this session, else the app's pre-ticks.
    let chosen = wiz.frameworks.length ? [...wiz.frameworks] : [...preTicked];
    let layout = wiz.layout === 'combined' ? 'combined' : 'perFramework';   // must-fix one-report-per-framework
    let primary = wiz.primary && chosen.includes(wiz.primary) ? wiz.primary
      : (items.find(it => it.primary && selectable(it) && chosen.includes(it.pack.id)) || {}).pack?.id || chosen[0] || null;
    const reasons = { ...wiz.reasons };

    // Context lines: region, the CIS baseline state, where the coverage figure comes from.
    const regions = out.regions;
    const regionNames = (regions || []).map(r => ((out.regionLabels || []).find(x => x.id === r) || { label: r }).label);
    const notes = [];
    if (skip) notes.push(banner('info', 'Showing every framework.', 'You skipped the profile, so every answer counts as “Not sure” and most frameworks sit under “Possibly applies”.', [btn('Answer the questions', () => go('profile'))]));
    if (!regions || !regions.length || regions.includes('Other')) {
      notes.push(banner('info', 'No regional framework matched this profile.', `We recommend CIS Controls v8.1 IG1 as a baseline${regions && regions.includes('Other') ? ' for clients outside the UK, EU, US, Australia and South Africa' : ''}. You can add any other framework below.`));
    }
    const coverageFrom = out.capabilitiesFrom
      ? `Coverage uses the inspectors in this client’s last evidence pull (${ST.dateText(out.capabilitiesFrom.pulledOn)}).`
      : 'No evidence has been pulled for this client yet, so coverage shows the most Liongard could evidence. The exact figure appears after the pull.';

    const summary = h('div', { class: 'app-errors', id: 'fwErrors', tabindex: '-1', hidden: true });
    const counter = h('p', { class: 'app-hint', id: 'fwCount', 'aria-live': 'polite' });
    const rows = new Map();   // packId → { box, radio, reasonWrap, reason }

    function itemEl(it) {
      const ok = selectable(it);
      const pid = ok ? it.pack.id : null;
      const id = `fw-${it.id}`;
      const kids = [];
      const box = ok ? h('input', { type: 'checkbox', id, value: pid, checked: chosen.includes(pid), 'aria-describedby': `${id}-why ${id}-cov` }) : null;
      kids.push(h('div', { class: 'app-fw-h' },
        box, h(ok ? 'label' : 'span', { for: ok ? id : null, class: 'app-fw-n', text: it.pack ? `${it.name}` : it.name }),
        it.primary ? h('span', { class: 'app-tag', text: 'Baseline' }) : null,
        it.pack ? h('span', { class: 'app-fw-v', text: `v${it.pack.version}` }) : null));
      const whyLabel = it.coveredBy ? 'Not pre-selected: ' : it.tier === 'notApplicable' ? 'Not applicable: ' : it.tier === 'possible' ? 'Possibly: ' : 'Because: ';
      kids.push(h('p', { class: 'app-fw-why', id: `${id}-why` }, h('b', { text: whyLabel }), it.because.replace(/^Possibly applies: /, '')));
      if (it.override) kids.push(h('p', { class: 'app-hint app-fw-override', text: it.override }));
      // L13: "Confirm" only where the rule only possibly applies (main sends none otherwise; this guards an older main).
      if (it.confirm && it.tier === 'possible') kids.push(h('p', { class: 'app-fw-confirm' }, h('b', { text: 'Confirm: ' }), it.confirm.replace(/^Confirm: /, '')));
      if (it.coverage) {
        kids.push(h('p', { class: 'app-fw-cov', id: `${id}-cov`, text: coverageText(it) }));
        if (it.coverage.low) kids.push(banner('warn', null, it.coverage.warning));
      } else kids.push(h('p', { class: 'app-fw-cov', id: `${id}-cov`, text: it.availabilityLabel || 'Not available yet.' }));
      if (pid && due.has(pid)) kids.push(h('p', { class: 'app-fw-due', text: out.reviewText || 'This framework catalogue is due for review.' }));
      let radio = null, reasonWrap = null, reason = null;
      if (ok) {
        radio = h('input', { type: 'radio', name: 'primary', id: `${id}-p`, value: pid, checked: primary === pid });
        const primWrap = h('div', { class: 'app-opt app-fw-prim' }, radio, h('label', { for: `${id}-p`, text: 'Lead framework (the report follows its order)' }));
        kids.push(primWrap);
        if (recommended.includes(pid)) {
          // A pre-ticked framework needs a reason to leave out; any other recommended one takes an optional reason,
          // and without one the scope prints the automatic line shown in the hint.
          const must = needsReason(pid);
          reason = h('textarea', { id: `${id}-r`, rows: '2', maxlength: String(REASON_MAX), 'aria-describedby': `${id}-rh` });
          reason.value = reasons[pid] && reasons[pid] !== scopeLine(pid) ? reasons[pid] : '';
          reason.addEventListener('input', () => { reasons[pid] = reason.value; });
          reasonWrap = h('div', { class: 'app-field app-fw-reason' },
            h('label', { for: `${id}-r`, text: must ? `Why leave ${it.name} out?` : `Why leave ${it.name} out? (optional: prints in the client’s report)` }),
            h('p', { class: 'app-hint', id: `${id}-rh`, text: must
              ? 'The app chose it for this client, so leaving it out needs a reason. The reason prints in the report’s scope.'
              : quietly(pid)
                ? `If you leave this empty, the report lists it as: “${alsoText}”`
                : `If you leave this empty, the report’s scope prints: “${scopeLine(pid)}”` }), reason);
          kids.push(reasonWrap);
        }
        box.addEventListener('change', () => { toggle(pid, box.checked); });
        radio.addEventListener('change', () => { if (radio.checked) primary = pid; });
        rows.set(pid, { box, radio, primWrap, reasonWrap, reason, name: it.name });
      }
      return h('li', { class: `app-fw${ok ? '' : ' is-off'}`, dataset: { tier: it.tier } }, kids);
    }

    function toggle(pid, on) {
      chosen = on ? [...new Set([...chosen, pid])] : chosen.filter(x => x !== pid);
      if (on && !primary) primary = pid;
      if (!on && primary === pid) primary = chosen[0] || null;
      paint();
    }
    // Keep every row's state in step with `chosen` and `primary`.
    function paint() {
      for (const [pid, r] of rows) {
        const on = chosen.includes(pid);
        r.box.checked = on;
        r.primWrap.hidden = !on || (layout === 'perFramework' && chosen.length >= 2);
        r.radio.checked = on && primary === pid;
        if (r.reasonWrap) r.reasonWrap.hidden = on;
      }
      counter.textContent = `${ST.plural(chosen.length, 'framework')} chosen (1 to ${MAX}).${chosen.length > MAX ? ` Remove ${chosen.length - MAX}.` : ''}`;
      both.hidden = !(chosen.includes('ce') && chosen.includes('ce-plus'));
      layoutBox.hidden = chosen.length < 2;
      layoutSep.querySelector('label').textContent = `A separate report for each framework (${chosen.length >= 2 ? `${chosen.length} reports` : 'one per framework'})`;
    }
    // Must-fix one-report-per-framework: the layout choice (native radios in a fieldset).
    const layoutRadio = (val, label, hint) => h('div', { class: 'app-opt' },
      h('input', { type: 'radio', name: 'fwLayout', id: `fwLayout-${val}`, value: val, checked: layout === val, 'aria-describedby': `fwLayout-${val}-h`,
        on: { change: e => { if (e.currentTarget.checked) { layout = val; paint(); } } } }),
      h('label', { for: `fwLayout-${val}`, text: label }),
      h('p', { class: 'app-hint', id: `fwLayout-${val}-h`, text: hint }));
    const layoutSep = layoutRadio('perFramework', 'A separate report for each framework', 'Each report is complete for its own assessor: own cover, results, controls, appendices and report ID. All come from the same evidence and one draft.');
    const layoutBox = h('fieldset', { class: 'app-layout', id: 'fwLayout', hidden: true },
      h('legend', { text: 'Report layout' }),
      layoutSep,
      layoutRadio('combined', 'One combined report (management summary)', 'Every framework in one document, with the “fix once, improve many” view.'));

    const both = h('p', { class: 'app-hint app-fw-both', hidden: true, text: 'Cyber Essentials and Cyber Essentials Plus share the same 37 controls. Most reports need only one of them.' });

    // More than MAX frameworks would have been pre-ticked: say which ones weren't, instead of dropping them silently.
    const cappedNote = capped.length ? banner('info', `${ST.plural(capped.length, 'more framework')} also ${capped.length === 1 ? 'fits' : 'fit'} this client.`,
      `A report covers at most ${MAX} frameworks, so these weren’t pre-selected: ${capped.map(p => itemOf(p).name).join(', ')}. You can swap one in; no reason is needed to leave them out.`) : null;

    // B5: the coverage line says which number it is, in the report's words (A16's coverage.basis).
    //   'pull'     → evidenced after the evidence gates in the last pull (the same N the report prints);
    //   'ceiling'  → the most Liongard could evidence before any pull ("at most").
    // Without a basis (an older main) the recommender's own text is shown.
    function coverageText(it) {
      const c = it.coverage;
      const unit = c.unit || (it.pack && it.pack.unit) || 'controls';
      if (c.basis === 'pull' && c.n != null) return `Liongard evidences ${c.n} of ${c.m} ${unit} in the last pull.`;
      if (c.basis === 'ceiling') return `Liongard can evidence at most ${c.n != null ? c.n : c.possible} of ${c.m} ${unit}, depending on this client's stack.`;
      return c.text;
    }

    const tiers = ST.TIER_ORDER.map(t => {
      const list = items.filter(it => it.tier === t);
      if (!list.length) return null;
      return h('section', { class: `app-tier app-tier--${t}`, 'aria-labelledby': `tier-${t}` },
        h('h2', { id: `tier-${t}`, class: 'app-sub' }, tierLabel(t), h('span', { class: 'app-count', text: ` (${list.length})` })),
        t === 'notApplicable' ? h('p', { class: 'app-hint', text: 'Not indicated by this profile. You can still add any of them.' }) : null,
        h('ul', { class: 'app-fws' }, list.map(itemEl)));
    });

    // Validation: 1-4 chosen, a lead framework among them, a reason for each pre-ticked one left out (GR-9, B1).
    function problems() {
      const out = [];
      if (!chosen.length) out.push({ text: 'Choose at least one framework.', focus: () => (rows.values().next().value || {}).box });
      if (chosen.length > MAX) out.push({ text: `Choose at most ${MAX} frameworks (${chosen.length} chosen).`, focus: () => rows.get(chosen[chosen.length - 1]).box });
      if (chosen.length && !chosen.includes(primary)) out.push({ text: 'Pick the lead framework.', focus: () => rows.get(chosen[0]).radio });
      for (const pid of preTicked) {
        if (chosen.includes(pid)) continue;
        const r = rows.get(pid);
        if (!(reasons[pid] || '').trim()) out.push({ text: `Say why ${r.name} is left out.`, focus: () => r.reason });
      }
      return out;
    }
    async function next() {
      const list = problems();
      if (list.length) {
        summary.hidden = false;
        fill(summary, h('h2', { text: `${ST.plural(list.length, 'thing')} to fix before you continue` }),
          h('ul', null, list.map(p => h('li', null, h('button', { type: 'button', class: 'app-link', on: { click: () => { const el = p.focus(); if (el) el.focus(); } } }, p.text)))));
        summary.focus();
        return;
      }
      summary.hidden = true;
      Object.assign(wiz, {
        frameworks: [...chosen], primary, layout,
        recommended: recommended.slice(),
        // Every recommended framework left out goes to main with a reason: the MSP's, else the automatic scope line
        // (L13: the neutral "Also relevant, available on request." for a Recommended one).
        reasons: Object.fromEntries(recommended.filter(p => !chosen.includes(p)).map(p => [p, (reasons[p] || '').trim() || scopeLine(p)])),
        // L13 flag for the report: left out with no reason of the MSP's, so print it neutrally, not "Excluded by <MSP>".
        alsoRelevant: recommended.filter(p => !chosen.includes(p) && !(reasons[p] || '').trim() && quietly(p)),
      });
      // U3: keep the choices with the client (encrypted in main), so Evidence and a restarted app still see them.
      if (window.App.saveWizard) await window.App.saveWizard(s.env.ID);
      if (!nav.alive()) return;
      go('collect');
    }

    // Must-fix language-picker: the report language, resolved from the client (saved default, Brand, country).
    const L = window.LGCR_LANG;
    const pr = prof || {};
    const langs = pr.languages || [];
    const linfo = { countryLanguages: pr.countryLanguages || {}, brandLanguage: pr.brandLanguage || null, brandRegion: pr.brandRegion || null, countries: pr.profile && pr.profile.countries };
    const autoRes = L.resolve(linfo);
    const nowRes = () => (pr.language ? L.resolve({ ...linfo, saved: pr.language }) : autoRes);
    const langRow = L.inline({ id: 'fwLang', text: L.resolvedText(nowRes(), langs), languages: langs, value: pr.language || '', auto: autoRes, readOnly: !!pr.readOnly,
      hint: `Saved as this client’s default for new reports. ${L.HINT}`,
      onPick: async v => {
        await window.lgcr.profile.save({ language: v || null });
        pr.language = v || null;
        langRow.lgcrSetText(L.resolvedText(nowRes(), langs));
        window.App.announce(`Report language: ${L.nameOf(nowRes().language, langs)}.`);
      } });

    fill(slot, ...notes, cappedNote, summary,
      h('p', { class: 'app-hint' }, coverageFrom),
      counter, both,
      h('form', { id: 'fwForm', novalidate: true, on: { submit: ev => { ev.preventDefault(); next(); } } },
        h('fieldset', { class: 'app-qs' }, h('legend', { class: 'sr-only', text: 'Frameworks for this report' }), tiers),
        layoutBox,
        langRow,
        h('div', { class: 'app-actions app-actions--end' }, btn('Edit profile', () => go('profile')), btn('Continue to evidence', null, { kind: 'primary', type: 'submit', id: 'fwNext' }))));
    paint();
  }

  window.App.register('frameworks', { title: 'Frameworks', needs: 'client', render });
})();
