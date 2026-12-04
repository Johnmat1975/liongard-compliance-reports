// S3 Client profile: the questions that drive the framework recommendation (spec "Framework strategy", step 1).
// The questions, options and countries come from recommend.json through profile:recommend, so the form can't drift
// from the rules that read it. Yes/no and single-choice questions offer "Not sure", which is never treated as "No": a
// framework it touches moves to "Possibly applies: confirm" (fail-closed scoping). Multi-selects have no "Not sure"
// box (owner decision, 1 Dec 2026, live review L10/Q2): options are never disabled, and nothing ticked saves as
// unanswered (= unsure). Countries are required: the form won't save with none ticked. Cyber Essentials options show
// only when the United Kingdom is one of the countries.
// States (Screens S3): no profile yet ("Answer 6 questions…" or "Skip: show all"); a stored profile that belongs to a
// different client record opens read-only with a banner (UX risk 9).
// Every group is a <fieldset> with a <legend>; radios and checkboxes are native, so arrow keys and Space just work.
// Must-fix language-picker: "Report language" (lang-picker.js) is the client's default for new reports. Its automatic
// option names what it resolves to and follows the first ticked country live (FR → Français, US → English (US)).
'use strict';

(function () {
  const { h, btn, banner, pageHead, loading, steps, announce, errorText, go, fill, put } = window.App;
  const ST = window.LGCR_STATUS;
  const UNSURE = 'unsure';
  // The six essentials first, then the regulatory questions (all optional; unanswered = Not sure).
  const ESSENTIAL = ['countries', 'vertical', 'size', 'cards', 'insurance', 'certifications'];

  const idOf = (q, v) => `pq-${q}-${String(v).replace(/[^A-Za-z0-9-]/g, '_')}`;

  // A radio group: options + "Not sure". Yes/no questions get Yes / No / Not sure.
  function radios(q, value) {
    const opts = q.type === 'yesno' ? [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }] : q.options;
    const cur = value == null ? null : value;   // 4 Dec 2026 (owner): nothing is pre-selected, not even Not sure
    return h('fieldset', { class: 'app-q', dataset: { q: q.id } }, h('legend', { text: q.label }),
      h('div', { class: q.type === 'yesno' ? 'app-opts app-opts--row' : 'app-opts' },
        [...opts, { id: UNSURE, label: 'Not sure' }].map(o => h('div', { class: 'app-opt' },
          h('input', { type: 'radio', name: q.id, id: idOf(q.id, o.id), value: o.id, checked: cur === o.id }),
          h('label', { for: idOf(q.id, o.id), text: o.label })))));
  }

  // A checkbox group. No "Not sure" box: nothing ticked = unanswered (unsure), except countries (required).
  // Countries add a filter box (34 options).
  const UK_ONLY = new Set(['ce', 'ce-plus']);
  function checks(q, options, value) {
    const required = q.id === 'countries';
    const picked = new Set(Array.isArray(value) ? value : []);
    const boxes = options.map(o => h('div', { class: 'app-opt', dataset: { label: o.label.toLowerCase(), opt: o.id } },
      h('input', { type: 'checkbox', name: q.id, id: idOf(q.id, o.id), value: o.id, checked: picked.has(o.id) }),
      h('label', { for: idOf(q.id, o.id), text: o.label })));
    const count = h('p', { class: 'app-hint', id: `${idOf(q.id, 'count')}`, 'aria-live': 'polite' });
    const sync = () => {
      const n = boxes.filter(b => b.querySelector('input').checked).length;
      count.classList.remove('is-error');
      count.textContent = n ? `${n} selected.` : required ? 'Pick at least one country.' : 'Nothing ticked yet: frameworks that depend on this show under “Possibly applies”.';
    };
    boxes.forEach(b => b.querySelector('input').addEventListener('change', sync));
    let filter = null;
    if (q.id === 'countries') {
      filter = h('input', { type: 'search', id: 'countryFilter', class: 'app-search app-search--sm', autocomplete: 'off', 'aria-controls': 'countryList' });
      filter.addEventListener('input', () => {
        const t = filter.value.trim().toLowerCase();
        boxes.forEach(b => { b.hidden = !!t && !b.dataset.label.includes(t); });
      });
    }
    sync();
    const set = h('fieldset', { class: 'app-q', dataset: { q: q.id } }, h('legend', { text: q.label }),
      filter ? h('div', { class: 'app-field' }, h('label', { for: 'countryFilter', text: 'Filter countries' }), filter) : null,
      h('div', { class: q.id === 'countries' ? 'app-opts app-opts--scroll' : 'app-opts app-opts--row', id: q.id === 'countries' ? 'countryList' : null }, boxes),
      count);
    set.lgcrSync = sync;
    return set;
  }

  // Cyber Essentials is a UK scheme: its certification options show only when GB is ticked. Hiding unticks them.
  function linkCertsToCountries(form) {
    const certs = form.querySelector('fieldset[data-q="certifications"]');
    const countries = form.querySelector('fieldset[data-q="countries"]');
    if (!certs || !countries) return;
    const apply = () => {
      const uk = !!form.querySelector(`#${idOf('countries', 'GB')}:checked`);
      certs.querySelectorAll('.app-opt').forEach(o => {
        if (!UK_ONLY.has(o.dataset.opt)) return;
        o.hidden = !uk;
        if (!uk) o.querySelector('input').checked = false;
      });
      if (certs.lgcrSync) certs.lgcrSync();
    };
    countries.addEventListener('change', apply);
    apply();
  }

  // Read the form back into the profile shape recommend.normaliseProfile accepts.
  function readForm(form, questions) {
    const p = {};
    for (const q of questions) {
      if (q.type === 'multi') {
        const vals = [...form.querySelectorAll(`input[type=checkbox][name="${q.id}"]:checked`)].map(i => i.value);
        p[q.id] = !vals.length ? UNSURE : vals;
      } else {
        const r = form.querySelector(`input[type=radio][name="${q.id}"]:checked`);
        p[q.id] = r ? r.value : UNSURE;
      }
    }
    return p;
  }

  async function render(view, _params, nav) {
    const s = nav.settings;
    put(view, steps('profile', { done: ['client'] }), pageHead(`Profile: ${s.env.Name}`, 'Your answers decide which frameworks the app recommends and highlights. Nothing is pre-selected: pick what applies. The countries are required; anything you leave blank counts as “Not sure”.'));
    const slot = h('div', null, loading('Loading the profile…'));
    put(view, slot);
    let rec, out;
    try { [rec, out] = await Promise.all([window.lgcr.profile.get({ languages: true }), window.lgcr.profile.recommend({})]); } catch (err) {
      if (nav.alive()) fill(slot, banner('error', 'The profile couldn’t load.', errorText(err), [btn('Try again', () => go('profile', {}, { replace: true }), { kind: 'primary' })]));
      return;
    }
    if (!nav.alive()) return;
    const questions = out.questions || [];
    // 4 Dec 2026 (owner): the form starts with nothing selected. The MSP makes every choice; answers saved for this
    // client earlier are offered with a button ("Use the answers saved …"), never filled in automatically. A read-only
    // profile (another client record) still shows its answers, since it can't be edited.
    const savedProfile = rec.profile || null;
    const value = rec.readOnly && savedProfile ? savedProfile : {};
    const countries = (out.countries || []).map(c => ({ id: c.code, label: c.label }));
    const build = q => (q.type === 'multi' ? checks(q, q.optionsFrom === 'countries' ? countries : q.options, value[q.id]) : radios(q, value[q.id]));

    const intro = !rec.profile && !rec.readOnly ? h('div', { class: 'app-intro' },
      h('h2', { text: 'Answer 6 questions so we recommend the right frameworks' }),
      h('p', { text: 'The profile is saved for this client and reused on every later report. You can also skip it and see every framework.' }),
      h('div', { class: 'app-actions' }, btn('Skip: show all frameworks', () => { window.App.wizardFor(s.env.ID).skip = true; if (window.App.saveWizard) window.App.saveWizard(s.env.ID); go('frameworks', { skip: '1' }); }))) : null;
    const ro = rec.readOnly ? banner('warn', 'This profile opens read-only.', 'The saved profile belongs to a different client record (another instance or environment), so it can’t be changed here. Pick the right client, or start from this one’s answers in a new profile.') : null;
    const saved = savedProfile && !rec.readOnly ? h('div', { class: 'app-note app-pf-saved' },
      h('p', { text: `This client has answers saved${rec.updatedAt ? ` ${ST.ageText(rec.updatedAt)}` : ''}. They aren’t filled in: answer afresh, or start from them.` }),
      h('div', { class: 'app-actions' }, btn('Use the saved answers', () => fillFrom(savedProfile), { id: 'useSavedProfile' }))) : null;

    // Must-fix language-picker: the client's default report language (saved with the profile; '' = automatic).
    const L = window.LGCR_LANG;
    const langInfo = { countryLanguages: rec.countryLanguages || {}, brandLanguage: rec.brandLanguage || null, brandRegion: rec.brandRegion || null };
    const autoOf = countries => L.resolve({ ...langInfo, countries });
    const savedCountries = Array.isArray(value.countries) ? value.countries : null;
    const langField = L.field({ id: 'pfLang', label: 'Default report language', value: rec.language || '', languages: rec.languages || [], auto: autoOf(savedCountries),
      hint: `New reports for this client start in this language; you can still change it per report. ${L.HINT}` });
    const langSet = h('section', { class: 'app-lang-sec', 'aria-labelledby': 'pfLangH' }, h('h2', { class: 'app-sub', id: 'pfLangH', text: 'Report language' }), langField);
    const status = h('p', { class: 'app-status', role: 'status' });
    const essentials = questions.filter(q => ESSENTIAL.includes(q.id));
    const more = questions.filter(q => !ESSENTIAL.includes(q.id));
    const body = h('fieldset', { class: 'app-qs', disabled: rec.readOnly }, h('legend', { class: 'sr-only', text: 'Client profile' }),
      h('h2', { class: 'app-sub', text: 'The essentials' }), essentials.map(build), langSet,
      more.length ? [h('h2', { class: 'app-sub', text: 'Regulation and contracts' }), h('p', { class: 'app-hint', text: 'These sharpen the result. Leave them as Not sure if you don’t know.' }), more.map(build)] : null);
    const saveBtn = btn('Save and see frameworks', null, { kind: 'primary', type: 'submit', id: 'saveProfile' });
    const form = h('form', { id: 'profileForm', novalidate: true }, body,
      h('div', { class: 'app-actions app-actions--end' }, btn('Back', () => window.App.goBack()),
        rec.readOnly ? btn('See frameworks', () => go('frameworks'), { kind: 'primary' }) : saveBtn), status);
    form.addEventListener('submit', async ev => {
      ev.preventDefault();
      if (rec.readOnly) return;
      const answers = readForm(form, questions);
      if (questions.some(q => q.id === 'countries') && !Array.isArray(answers.countries)) {
        const hint = form.querySelector(`#${idOf('countries', 'count')}`);
        if (hint) { hint.textContent = 'Pick at least one country the client operates in.'; hint.classList.add('is-error'); }
        status.textContent = 'Pick at least one country before saving.';
        status.className = 'app-status is-error';
        const first = form.querySelector('input[type=checkbox][name="countries"]');
        if (first) first.focus();
        return;
      }
      saveBtn.disabled = true;
      status.textContent = 'Saving…';
      status.className = 'app-status';
      try {
        await window.lgcr.profile.save({ profile: answers, language: langField.lgcrSelect.value || null });
        Object.assign(window.App.wizardFor(s.env.ID), { skip: false, profileSaved: true });
        announce('Profile saved.');
        go('frameworks');
      } catch (err) { status.textContent = errorText(err); status.className = 'app-status is-error'; saveBtn.disabled = false; }
    });
    // Fill the form from the saved answers, on request only ("Not sure" saved = the Not sure option chosen).
    function fillFrom(p) {
      for (const q of questions) {
        const v = p[q.id];
        if (q.type === 'multi') {
          const set = new Set(Array.isArray(v) ? v : []);
          form.querySelectorAll(`input[type=checkbox][name="${q.id}"]`).forEach(i => { i.checked = set.has(i.value); });
          const fs = form.querySelector(`fieldset[data-q="${q.id}"]`);
          if (fs && fs.lgcrSync) fs.lgcrSync();
        } else if (v != null) {
          const r = form.querySelector(`#${idOf(q.id, v)}`);
          if (r) r.checked = true;
        }
      }
      linkCertsToCountries(form);
      relabel();
      announce('Saved answers filled in. Check them, then save.');
      const first = form.querySelector('input:checked') || form.querySelector('input');
      if (first) first.focus();
    }
    linkCertsToCountries(form);
    // The automatic language option follows the first ticked country (in list order, as main reads it).
    const relabel = () => {
      const ticked = [...form.querySelectorAll('input[type=checkbox][name="countries"]:checked')].map(i => i.value);
      const opt = langField.lgcrSelect.querySelector('option[value=""]');
      const fresh = L.optionsOf(rec.languages || [], autoOf(ticked.length ? ticked : null))[0];
      if (opt && fresh) opt.textContent = fresh[1];
    };
    const cset = form.querySelector('fieldset[data-q="countries"]');
    if (cset) cset.addEventListener('change', relabel);
    fill(slot, ...[intro, ro, saved, form].filter(Boolean));
  }

  window.App.register('profile', { title: 'Client profile', needs: 'client', render });
  // For tests: the form reader is pure DOM (no IPC).
  window.App.profileForm = { readForm, idOf };
})();
