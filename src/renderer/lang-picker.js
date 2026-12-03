// Must-fix language-picker (2 Dec 2026): ONE report-language control, shown in four places with the same label and hint:
//   1. Client profile (profile.js): the client's default report language (automatic = from the first country).
//   2. Frameworks step (frameworks.js): "Report language: English (UK), from client country GB · Change".
//   3. Report builder header (builder/screen.js): "Report language: English (UK) · Change"; the Cover field stays.
//   4. Issue and export (builder/issue.js): "Language: Français (French) (machine-translated, not yet reviewed) · Change".
// Options print the language in its own name first, then the English name, then "(machine-translated, not yet
// reviewed)" where status.json says reviewed:false (main's catalogue: profile:get `languages`, ReportView `languages`).
// The automatic option names the language it resolves to ("English (UK), from client country GB"), never "Not chosen".
// The app UI stays English: only the PDF, HTML and CSV change language (HINT says so wherever the control shows).
//
// window.LGCR_LANG:
//   HINT, MACHINE                     the shared hint and review-state words
//   nameOf(code, languages)           "Français (French)", "English (UK)", "日本語 (Japanese)"
//   labelOf(code, languages)          nameOf + " (machine-translated, not yet reviewed)" when not reviewed
//   machine(code, languages)          true when the language is machine-translated and not yet reviewed
//   resolve({ saved, countries, countryLanguages, brandLanguage, brandRegion }) → { language, source, country }
//                                     the same order as main's client-language.js (client, brand, country, region)
//   sourceText(res)                   "from client country GB", "this client’s default", …
//   resolvedText(res, languages)      "English (UK), from client country GB"
//   select({ id, value, languages, auto, disabled, describedby })   a native <select>; auto = a resolve() result
//                                     gives a first option '' that names what it resolves to
//   field({ id, label, hint, … })    label + hint + select, in .app-field (the hint is the select's description)
//   inline({ id, prefix, text, readOnly, languages, value, auto, onPick })
//                                     "<prefix> <text> · Change": Change (aria-expanded) opens a select in place;
//                                     picking calls onPick(value) (may be async; a throw keeps it open with the reason),
//                                     then closes and puts focus back on Change. Esc closes too. el.lgcrSetText(text).
'use strict';

(function () {
  const HINT = 'Language of the PDF and HTML. The app itself stays in English.';
  const MACHINE = 'machine-translated, not yet reviewed';
  const ENGLISH = { 'en-GB': 'English (UK)', 'en-US': 'English (US)', en: 'English (UK)' };
  const codeOf = c => String(c || '').split('-')[0].toLowerCase();
  const capital = (s, code) => { try { return s.charAt(0).toLocaleUpperCase(code) + s.slice(1); } catch { return s; } };
  const entryOf = (code, languages) => (Array.isArray(languages) ? languages : []).find(l => l && l.code === codeOf(code)) || null;

  function nameOf(code, languages) {
    if (!code) return 'English (UK)';
    if (ENGLISH[code]) return ENGLISH[code];
    if (codeOf(code) === 'en') return `English (${String(code).split('-')[1] || 'UK'})`;
    const l = entryOf(code, languages);
    if (!l) return String(code);
    const native = capital(String(l.native || l.name || code), l.code);
    const english = String(l.name || '');
    return english && english.toLowerCase() !== native.toLowerCase() ? `${native} (${english})` : native;
  }
  function machine(code, languages) {
    if (!code || codeOf(code) === 'en') return false;
    const l = entryOf(code, languages);
    return !l || l.reviewed !== true;   // unknown review state is never shown as reviewed
  }
  const labelOf = (code, languages) => `${nameOf(code, languages)}${machine(code, languages) ? ` (${MACHINE})` : ''}`;

  // Mirror of src/main/client-language.js resolve() (test-enforced parity): the profile form re-resolves live as
  // countries are ticked; main is the authority when a report is created.
  function resolve({ saved = null, countries = null, countryLanguages = {}, brandLanguage = null, brandRegion = null } = {}) {
    const list = Array.isArray(countries) ? countries.filter(c => typeof c === 'string' && /^[A-Z]{2}$/.test(c)) : [];
    const country = list[0] || null;
    if (saved) return { language: saved === 'en' ? 'en-GB' : saved, source: 'client', country };
    if (brandLanguage) return { language: brandLanguage === 'en' ? 'en-GB' : brandLanguage, source: 'brand', country };
    if (country) return { language: (countryLanguages || {})[country] || 'en-GB', source: 'country', country };
    if (String(brandRegion || '').toUpperCase() === 'US') return { language: 'en-US', source: 'region', country: null };
    return { language: 'en-GB', source: 'default', country: null };
  }
  function sourceText(res) {
    if (!res) return '';
    if (res.source === 'client') return 'this client’s default';
    if (res.source === 'brand') return 'your default in Brand';
    if (res.source === 'country') return `from client country ${res.country}`;
    if (res.source === 'region') return 'from your region (US)';
    return 'the app’s default';
  }
  const resolvedText = (res, languages) => `${labelOf(res.language, languages)}, ${sourceText(res)}`;

  // The option list: [value, label, lang]. English (UK) and (US) first, then every locale main ships.
  function optionsOf(languages, auto) {
    const opts = [];
    if (auto) opts.push(['', `Automatic: ${nameOf(auto.language, languages)}, ${sourceText(auto)}${machine(auto.language, languages) ? ` (${MACHINE})` : ''}`, null]);
    opts.push(['en-GB', 'English (UK)', 'en-GB'], ['en-US', 'English (US)', 'en-US']);
    for (const l of Array.isArray(languages) ? languages : []) {
      if (!l || !l.code || l.code === 'en') continue;
      opts.push([l.code, labelOf(l.code, languages), l.code]);
    }
    return opts;
  }

  function select({ id, value = '', languages = [], auto = null, disabled = false, describedby = null }) {
    const { h } = window.App;
    const v = value == null ? '' : String(value);
    const opts = optionsOf(languages, auto);
    // A saved value the list doesn't know (an older locale): keep it visible rather than silently changing it.
    if (v && !opts.some(o => o[0] === v)) opts.push([v, labelOf(v, languages), v]);
    return h('select', { id, class: 'app-lang-sel', disabled, 'aria-describedby': describedby },
      opts.map(([val, label, lang]) => h('option', { value: val, text: label, lang, selected: val === v })));
  }

  function field({ id, label = 'Report language', hint = HINT, value, languages, auto, disabled }) {
    const { h } = window.App;
    const hintId = `${id}-h`;
    const sel = select({ id, value, languages, auto, disabled, describedby: hintId });
    const el = h('div', { class: 'app-field app-lang-field' }, h('label', { for: id, text: label }), h('p', { class: 'app-hint', id: hintId, text: hint }), sel);
    el.lgcrSelect = sel;
    return el;
  }

  function inline({ id, prefix = 'Report language:', text, readOnly = false, languages = [], value = '', auto = null, onPick, hint = HINT, label = 'Report language' }) {
    const { h } = window.App;
    const textEl = h('span', { class: 'app-lang-v', id: `${id}-v`, text });
    const box = h('div', { class: 'app-lang-box', id: `${id}-box`, hidden: true });
    const err = h('p', { class: 'app-hint is-error', role: 'alert', hidden: true });
    const change = readOnly ? null : h('button', { type: 'button', class: 'app-link app-lang-change', id: `${id}-change`, 'aria-expanded': 'false', 'aria-controls': `${id}-box`, 'aria-describedby': `${id}-v` }, 'Change');
    let current = value == null ? '' : String(value);
    function close(focus = true) {
      box.hidden = true;
      if (change) change.setAttribute('aria-expanded', 'false');
      if (focus && change) change.focus();
    }
    function open() {
      err.hidden = true;
      const f = field({ id: `${id}-sel`, label, hint, value: current, languages, auto });
      const sel = f.lgcrSelect;
      sel.addEventListener('change', async () => {
        sel.disabled = true;
        try {
          if (onPick) await onPick(sel.value);
          current = sel.value;
          close();
        } catch (e) {
          err.textContent = `The language wasn’t changed. ${(e && e.message) || e}`;
          err.hidden = false;
          sel.disabled = false;
          sel.focus();
        }
      });
      sel.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); close(); } });
      window.App.fill(box, f, err);
      box.hidden = false;
      change.setAttribute('aria-expanded', 'true');
      sel.focus();
    }
    if (change) change.addEventListener('click', () => (box.hidden ? open() : close()));
    const el = h('div', { class: 'app-lang', id, role: 'group', 'aria-label': label },
      h('p', { class: 'app-lang-line' }, h('span', { class: 'app-lang-k', text: `${prefix} ` }), textEl, change ? [h('span', { class: 'app-lang-sep', 'aria-hidden': 'true', text: ' · ' }), change] : null),
      readOnly ? null : h('p', { class: 'app-hint app-lang-hint', text: hint }),
      box);
    el.lgcrSetText = t => { textEl.textContent = t; };
    el.lgcrSetValue = v => { current = v == null ? '' : String(v); };
    return el;
  }

  window.LGCR_LANG = { HINT, MACHINE, nameOf, labelOf, machine, resolve, sourceText, resolvedText, optionsOf, select, field, inline };
})();
