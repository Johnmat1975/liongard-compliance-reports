// S9 Brand (WP13): the MSP's name, logo (with alt text or a "decorative" flag), one brand colour with live contrast
// ratios and the status-collision warning, the disclaimer, sign-off defaults, default page size and report language,
// and the picked client's logo.
//
// What the MSP can and can't change (spec "Report customisation model", D13, D16, GR-10, AC-18):
//   - The brand colour is decorative. Main works out the report's four brand tokens with report/brand.js, the same
//     maths the report uses, and this screen shows the result live: the heading ink (at least 4.5:1 on white), the text
//     on the cover band, the table-head tint, and a warning when the colour is close to the FAIL red or PASS green (it is
//     then kept to the cover band and rules). Status chips never change colour; the screen shows them fixed.
//   - Logos are PNG or JPEG only. Main opens the file dialog, checks the magic bytes and re-encodes the image (at most
//     1200 px, metadata removed). This page never reads a file and never sees a path.
//   - Text (name, disclaimer, sign-off) is set with textContent here and escaped by the report renderer.
// The preview swatches are always light, like the report paper.
'use strict';

(function () {
  const { h, btn, banner, pageHead, loading, errorText, go, fill, put } = window.App;
  const ST = window.LGCR_STATUS;
  const announce = t => window.App.announce(t);   // looked up at call time (tests wrap it)
  const PAPER = '#FFFFFF';   // the report is always printed on white (the swatches show it as it prints)
  const kb = n => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
  const HEX = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;

  async function render(view, params, nav) {
    put(view, pageHead('Brand', 'How your reports look: your name, logo, one brand colour, a disclaimer and sign-off defaults. Statuses, their words and colours never change with your brand.'));
    const slot = h('div', null, loading('Loading your brand…'));
    put(view, slot);
    let V;
    try { V = await window.lgcr.brand.get(); } catch (err) {
      if (nav.alive()) fill(slot, banner('error', 'Your brand couldn’t be loaded.', errorText(err), [btn('Try again', () => go('brand', params, { replace: true }))]));
      return;
    }
    if (!nav.alive()) return;
    const B = V.brand;
    const L = V.limits;

    // ---------- Status line and the issues banner (alt text, name) ----------
    const status = h('p', { class: 'app-status', role: 'status', id: 'brStatus' });
    const issuesSlot = h('div', { class: 'app-br-issues' });
    const say = (t, error) => { status.textContent = t; status.className = `app-status${error ? ' is-error' : ''}`; announce(t); };
    function paintIssues(list) {
      fill(issuesSlot, list.length ? banner('warn', list.length === 1 ? 'One thing to finish' : `${list.length} things to finish`, list.map(i => h('p', null, i.message,
        i.code === 'imageAlt' ? [' ', h('button', { type: 'button', class: 'app-link', on: { click: () => altIn.focus() } }, 'Go to alt text')] : null,
        i.code === 'name' ? [' ', h('button', { type: 'button', class: 'app-link', on: { click: () => nameIn.focus() } }, 'Go to MSP name')] : null))) : null);
    }

    // ---------- Your company ----------
    const nameIn = h('input', { type: 'text', id: 'brName', maxlength: String(L.name), value: B.name, autocomplete: 'organization', 'aria-describedby': 'brNameHint' });
    const regionSel = h('select', { id: 'brRegion', 'aria-describedby': 'brRegionHint' },
      h('option', { value: '', text: 'Not set (A4 by default)', selected: !B.region }),
      V.options.regions.map(r => h('option', { value: r.id, text: r.label, selected: B.region === r.id })));
    const langSel = h('select', { id: 'brLang' },
      h('option', { value: '', text: 'Choose on each report', selected: !B.language }),
      h('option', { value: 'en-GB', text: 'English (UK): en-GB', selected: B.language === 'en-GB' }),
      h('option', { value: 'en-US', text: 'English (US): en-US', selected: B.language === 'en-US' }));
    const pageSel = h('select', { id: 'brPage', 'aria-describedby': 'brPageHint' },
      h('option', { value: '', text: 'From your region', selected: !B.pageSize }),
      V.options.pageSizes.map(p => h('option', { value: p, text: p, selected: B.pageSize === p })));
    const pageHint = h('p', { class: 'app-hint', id: 'brPageHint' });
    const paintPageHint = () => {
      const auto = ['US', 'CA'].includes(regionSel.value) ? 'Letter' : 'A4';
      pageHint.textContent = pageSel.value ? `New reports print on ${pageSel.value} unless a report says otherwise.` : `New reports print on ${auto} (from your region) unless a report says otherwise.`;
    };
    regionSel.addEventListener('change', paintPageHint);
    pageSel.addEventListener('change', paintPageHint);
    paintPageHint();
    const company = h('section', { class: 'app-card', 'aria-labelledby': 'brCompanyT' },
      h('h2', { id: 'brCompanyT', text: 'Your company' }),
      h('div', { class: 'app-field' }, h('label', { for: 'brName', text: 'MSP name' }), nameIn,
        h('p', { class: 'app-hint', id: 'brNameHint', text: 'Printed on the cover and on every block you write: “Commentary from …”, “Finding raised by …”.' })),
      h('div', { class: 'app-grid2' },
        h('div', { class: 'app-field' }, h('label', { for: 'brRegion', text: 'Where your company is based' }), regionSel,
          h('p', { class: 'app-hint', id: 'brRegionHint', text: 'Only sets the default paper size: Letter for the US and Canada, A4 elsewhere.' })),
        h('div', { class: 'app-field' }, h('label', { for: 'brPage', text: 'Default page size' }), pageSel, pageHint)),
      h('div', { class: 'app-field' }, h('label', { for: 'brLang', text: 'Report language' }), langSel,
        h('p', { class: 'app-hint', text: 'Date and spelling style for new reports. A report can’t be issued without one.' })));

    // ---------- Logo ----------
    const altIn = h('input', { type: 'text', id: 'brAlt', maxlength: String(L.alt), value: B.logo ? B.logo.alt : '', 'aria-describedby': 'brAltHint' });
    const decoIn = h('input', { type: 'checkbox', id: 'brDeco', checked: !!(B.logo && B.logo.decorative), 'aria-describedby': 'brDecoHint' });
    const syncAlt = () => { altIn.disabled = decoIn.checked; };
    decoIn.addEventListener('change', syncAlt);
    const logoView = h('div', { class: 'app-br-logo' });
    const logoNote = h('div', { class: 'app-br-note' });
    const altBox = h('div', { class: 'app-br-alt' },
      h('div', { class: 'app-field' }, h('label', { for: 'brAlt', text: 'Alt text (what the logo says or shows)' }), altIn,
        h('p', { class: 'app-hint', id: 'brAltHint', text: 'Read aloud by screen readers in the HTML report and the tagged PDF, e.g. “Contoso IT logo”.' })),
      h('p', { class: 'app-check' }, decoIn, h('label', { for: 'brDeco', text: 'Decorative: my company name is printed beside it, so it needs no description' })),
      h('p', { class: 'app-hint', id: 'brDecoHint', text: 'A report can’t be issued while the logo has neither alt text nor this tick.' }));
    let logo = B.logo;
    function paintLogo() {
      const meta = logo ? `PNG · ${logo.width} × ${logo.height} px · ${kb(logo.bytes)}${logo.from === 'jpeg' ? ' · converted from JPEG' : ''}. Re-encoded by the app: hidden metadata removed.` : null;
      fill(logoView,
        logo ? h('div', { class: 'app-br-plate' }, h('img', { src: logo.src, alt: logo.decorative ? '' : (altIn.value.trim() || 'Your logo'), class: 'app-br-img' }))
          : h('div', { class: 'app-br-plate app-br-plate--empty' }, h('span', { text: 'No logo yet: the cover prints your name instead.' })),
        meta ? h('p', { class: 'app-hint', text: meta }) : null,
        h('div', { class: 'app-actions' },
          btn(logo ? 'Replace logo…' : 'Choose logo…', () => pick('msp', logoNote), { kind: logo ? 'secondary' : 'primary', id: 'brPick' }),
          logo ? btn('Remove logo', removeLogo, { id: 'brRemove' }) : null));
      altBox.hidden = !logo;
      syncAlt();
    }
    async function removeLogo() {
      try {
        const r = await window.lgcr.brand.save({ removeLogo: true });
        if (!nav.alive()) return;
        logo = null; paintLogo(); paintIssues(r.issues); fill(logoNote);
        say('Logo removed. The cover prints your name instead.');
        const b = document.getElementById('brPick'); if (b) b.focus();
      } catch (err) { say(errorText(err), true); }
    }
    const logoCard = h('section', { class: 'app-card', 'aria-labelledby': 'brLogoT' },
      h('h2', { id: 'brLogoT', text: 'Logo' }),
      h('p', { class: 'app-hint', text: 'PNG or JPEG, up to 2 MB. SVG isn’t accepted: export your logo as PNG. The app redraws it at up to 1200 pixels, which removes any hidden metadata.' }),
      logoView, logoNote, altBox);

    // ---------- Brand colour (live ratios from main's report/brand.js) ----------
    const colorText = h('input', { type: 'text', id: 'brColor', value: B.color || '', placeholder: '#0B1F3A', maxlength: '7', spellcheck: 'false', autocomplete: 'off', 'aria-describedby': 'brColorHint' });
    const colorPick = h('input', { type: 'color', id: 'brColorPick', value: (B.color || V.slot.brand || '#0B1F3A').toLowerCase(), 'aria-label': 'Pick a brand colour' });
    const live = h('div', { class: 'app-br-live', 'aria-live': 'off' });
    const ratioSlot = h('div', null);
    const msgSlot = h('div', { 'aria-live': 'polite' });
    let colourSeq = 0, colourTimer = null;
    function paintSlot(s) {
      const sample = (label, fg, bg, ratio, need, id) => h('tr', { dataset: { ratio: id } },
        h('th', { scope: 'row', text: label }),
        h('td', null, h('span', { class: 'app-br-sw', style: `background:${bg};color:${fg}`, text: 'Aa' })),
        h('td', { class: 'app-num', text: `${ratio.toFixed(2)}:1` }),
        h('td', null, ST.chip(document, ratio >= need ? { word: `Meets ${need}:1`, tone: 'ok', glyph: '✓' } : { word: `Below ${need}:1`, tone: 'fail', glyph: '✕' })));
      fill(live,
        h('div', { class: s.band === 'stripe' ? 'app-br-cover app-br-cover--stripe' : 'app-br-cover', style: s.band === 'stripe' ? `border-top:8px solid ${s.brand};background:${PAPER};color:${s.onBrand}` : `background:${s.brand};color:${s.onBrand}` },
          h('span', { class: 'app-br-eyebrow', text: nameIn.value.trim() || 'Your company' }),
          h('span', { class: 'app-br-title', text: 'Cyber security compliance: technical pre-assessment' })),
        h('div', { class: 'app-br-paper', style: `background:${PAPER}` },
          h('span', { class: 'app-br-head', style: `color:${s.brandInk};border-bottom:2px solid ${s.brand}`, text: 'Executive summary' }),
          h('span', { class: 'app-br-th', style: `background:${s.brandTint};color:#14202E`, text: 'Control · Status · Evidence' }),
          h('span', { class: 'app-br-fixed' }, h('span', { class: 'app-br-fixed-t', text: 'Fixed, whatever your colour:' }),
            ['pass', 'inpart', 'fail', 'attested', 'noEvidence'].map(k => ST.chip(document, ST.STATUS[k])))));
      fill(ratioSlot, h('table', { class: 'app-table', id: 'brRatios' },
        h('caption', { text: `Contrast for ${s.input ? s.brand : 'Liongard navy (the default)'}` }),
        h('thead', null, h('tr', null, ['Where', 'Sample', 'Ratio', 'Readable?'].map((t, i) => h('th', { scope: 'col', class: i === 2 ? 'app-num' : null, text: t })))),
        h('tbody', null,
          sample(s.collision ? 'Headings (kept dark: see below)' : 'Headings and rules on white', s.brandInk, PAPER, s.ratios.ink, 4.5, 'ink'),
          sample(s.band === 'stripe' ? 'Cover title (stripe on white)' : 'Text on the cover band', s.onBrand, s.band === 'stripe' ? PAPER : s.brand, s.ratios.onBrand, 4.5, 'onBrand'),
          sample('Report text on table heads', '#14202E', s.brandTint, s.ratios.tintInk, 7, 'tint'))));
      const collision = s.collision ? s.messages.filter(m => /FAIL|PASS/.test(m)) : [];
      const other = s.messages.filter(m => !collision.includes(m));
      fill(msgSlot,
        collision.length ? banner('warn', `Close to the ${s.collision === 'fail' ? 'FAIL red' : 'PASS green'}`, collision) : null,
        other.length ? h('ul', { class: 'app-list app-br-msgs' }, other.map(m => h('li', { text: m }))) : null);
    }
    // Ask main for the slot of the colour being typed (debounced; the newest answer wins). Nothing is saved.
    function previewColour() {
      clearTimeout(colourTimer);
      colourTimer = setTimeout(async () => {
        const my = ++colourSeq;
        const v = colorText.value.trim();
        try {
          const r = await window.lgcr.brand.get({ color: v || null });
          if (my !== colourSeq || !nav.alive()) return;
          paintSlot(r.slot);
        } catch (err) { if (my === colourSeq && nav.alive()) fill(msgSlot, banner('error', 'The colour preview failed.', errorText(err))); }
      }, render.delay);
    }
    colorText.addEventListener('input', () => {
      const v = colorText.value.trim();
      if (HEX.test(v)) { const x = v.replace('#', ''); colorPick.value = `#${x.length === 3 ? [...x].map(c => c + c).join('') : x}`.toLowerCase(); }
      previewColour();
    });
    colorPick.addEventListener('input', () => { colorText.value = colorPick.value.toUpperCase(); previewColour(); });
    nameIn.addEventListener('input', () => { const e = live.querySelector('.app-br-eyebrow'); if (e) e.textContent = nameIn.value.trim() || 'Your company'; });
    const colourCard = h('section', { class: 'app-card', 'aria-labelledby': 'brColourT' },
      h('h2', { id: 'brColourT', text: 'Brand colour' }),
      h('p', { class: 'app-hint', id: 'brColorHint', text: 'One colour, as a hex value. It colours the cover band, rules and headings. Headings are darkened until they read at 4.5:1 or better; status words and colours never use it.' }),
      h('div', { class: 'app-field app-inline' }, h('label', { for: 'brColor', text: 'Hex colour' }), colorText, colorPick,
        btn('Use Liongard navy', () => { colorText.value = ''; colorPick.value = '#0b1f3a'; previewColour(); colorText.focus(); }, { id: 'brColorReset' })),
      live, ratioSlot, msgSlot);
    paintSlot(V.slot);

    // ---------- Disclaimer ----------
    const disc = h('textarea', { id: 'brDisc', rows: '4', maxlength: String(L.disclaimer), 'aria-describedby': 'brDiscHint brDiscCount' });
    disc.value = B.disclaimer || '';
    const discCount = h('p', { class: 'app-hint', id: 'brDiscCount' });
    const countDisc = () => { discCount.textContent = `${disc.value.length} of ${L.disclaimer} characters`; };
    disc.addEventListener('input', countDisc);
    countDisc();
    const discCard = h('section', { class: 'app-card', 'aria-labelledby': 'brDiscT' },
      h('h2', { id: 'brDiscT', text: 'Disclaimer' }),
      h('div', { class: 'app-field' }, h('label', { for: 'brDisc', text: 'Your disclaimer (printed in the Compliance basis, labelled as yours)' }), disc,
        h('p', { class: 'app-hint', id: 'brDiscHint', text: 'Added to the report; it never replaces the “Not a certification” box or the line “Technical evidence from Liongard, collected …”. You can use **bold**, *italic* and “- ” bullets; links print as text.' }),
        discCount));

    // ---------- Sign-off defaults ----------
    const prepName = h('input', { type: 'text', id: 'brPrepName', maxlength: String(L.person), value: B.preparedBy.name, autocomplete: 'name' });
    const prepRole = h('input', { type: 'text', id: 'brPrepRole', maxlength: String(L.person), value: B.preparedBy.role, autocomplete: 'organization-title' });
    const signCard = h('section', { class: 'app-card', 'aria-labelledby': 'brSignT' },
      h('h2', { id: 'brSignT', text: 'Sign-off defaults' }),
      h('p', { class: 'app-hint', text: 'Filled in as “Prepared by” on new reports. You can change it on any report.' }),
      h('div', { class: 'app-grid2' },
        h('div', { class: 'app-field' }, h('label', { for: 'brPrepName', text: 'Prepared by: name' }), prepName),
        h('div', { class: 'app-field' }, h('label', { for: 'brPrepRole', text: 'Prepared by: role' }), prepRole)));

    // ---------- The picked client's logo ----------
    const clientNote = h('div', { class: 'app-br-note' });
    const clientView = h('div', { class: 'app-br-logo' });
    let clientLogo = V.client ? V.client.logo : null;
    function paintClient() {
      if (!V.client) {
        fill(clientView, h('p', { class: 'app-hint', text: 'Pick a client to add its logo to its reports’ cover.' }),
          h('div', { class: 'app-actions' }, btn('Pick a client', () => go('client', { purpose: 'pick', next: 'brand' }))));
        return;
      }
      fill(clientView,
        V.client.error ? banner('warn', 'This client’s logo can’t be read on this computer.', V.client.error) : null,
        clientLogo ? h('div', { class: 'app-br-plate' }, h('img', { src: clientLogo.src, alt: `${V.client.name} logo`, class: 'app-br-img' }))
          : h('div', { class: 'app-br-plate app-br-plate--empty' }, h('span', { text: 'No client logo: the cover prints the client’s name.' })),
        clientLogo ? h('p', { class: 'app-hint', text: `PNG · ${clientLogo.width} × ${clientLogo.height} px · ${kb(clientLogo.bytes)}. Stored encrypted with this client’s reports.` }) : null,
        h('div', { class: 'app-actions' },
          btn(clientLogo ? `Replace ${V.client.name}’s logo…` : `Choose ${V.client.name}’s logo…`, () => pick('client', clientNote), { id: 'brPickClient' }),
          clientLogo ? btn('Remove client logo', async () => {
            try {
              await window.lgcr.brand.save({ removeClientLogo: true });
              if (!nav.alive()) return;
              clientLogo = null; paintClient(); fill(clientNote); say(`${V.client.name}’s logo removed.`);
              const b = document.getElementById('brPickClient'); if (b) b.focus();
            } catch (err) { say(errorText(err), true); }
          }, { id: 'brRemoveClient' }) : null));
    }
    const clientCard = h('section', { class: 'app-card', 'aria-labelledby': 'brClientT' },
      h('h2', { id: 'brClientT', text: V.client ? `Client logo: ${V.client.name}` : 'Client logo' }),
      h('p', { class: 'app-hint', text: 'Shown on the cover beside “Prepared for”. It is decorative there: the client’s name is always printed.' }),
      clientView, clientNote);

    // Pick a logo: main opens the dialog, checks and re-encodes, and saves it at once.
    async function pick(target, note) {
      const b = document.getElementById(target === 'client' ? 'brPickClient' : 'brPick');
      if (b) b.disabled = true;
      fill(note);
      try {
        const r = await window.lgcr.brand.pickLogo({ target });
        if (!nav.alive()) return;
        if (r.canceled) { say('No file chosen. Nothing changed.'); return; }
        if (target === 'client') { clientLogo = r.client && r.client.logo; paintClient(); }
        else { logo = r.brand.logo; paintLogo(); paintIssues(r.issues); }
        const p = r.picked;
        fill(note, banner('ok', 'Logo saved.', `${p.from === 'jpeg' ? 'Converted from JPEG to PNG' : 'Re-encoded as PNG'} at ${p.width} × ${p.height} px (${kb(p.bytes)}); hidden metadata removed.`));
        say('Logo saved.');
        if (target === 'msp' && !decoIn.checked && !altIn.value.trim()) altIn.focus();
        else { const again = document.getElementById(target === 'client' ? 'brPickClient' : 'brPick'); if (again) again.focus(); }
      } catch (err) {
        if (!nav.alive()) return;
        fill(note, banner('error', 'That logo wasn’t used.', errorText(err)));
        say(`That logo wasn’t used. ${errorText(err)}`, true);
        const again = document.getElementById(target === 'client' ? 'brPickClient' : 'brPick'); if (again) { again.disabled = false; again.focus(); }
      } finally { const again = document.getElementById(target === 'client' ? 'brPickClient' : 'brPick'); if (again) again.disabled = false; }
    }

    // ---------- Save ----------
    const saveBtn = btn('Save brand', async () => {
      const color = colorText.value.trim();
      if (color && !HEX.test(color)) { say('That colour isn’t a hex value such as #0B1F3A. Nothing was saved.', true); colorText.setAttribute('aria-invalid', 'true'); colorText.focus(); return; }
      colorText.removeAttribute('aria-invalid');
      saveBtn.disabled = true;
      const patch = {
        name: nameIn.value, region: regionSel.value || null, language: langSel.value || null, pageSize: pageSel.value || null,
        color: color ? (color.startsWith('#') ? color : `#${color}`) : null, disclaimer: disc.value,
        preparedBy: { name: prepName.value, role: prepRole.value },
      };
      if (logo) { patch.logoAlt = altIn.value; patch.logoDecorative = decoIn.checked; }
      try {
        const r = await window.lgcr.brand.save(patch);
        if (!nav.alive()) return;
        logo = r.brand.logo;
        colorText.value = r.brand.color || '';
        paintSlot(r.slot);
        paintLogo();
        paintIssues(r.issues);
        say(`Brand saved${r.issues.length ? `, with ${ST.plural(r.issues.length, 'thing', 'things')} still to finish` : ''}. New previews and exports use it; issued versions keep the brand they were issued with.`);
      } catch (err) { if (nav.alive()) say(`Not saved: ${errorText(err)}`, true); }
      finally { saveBtn.disabled = false; }
    }, { kind: 'primary', id: 'brSave' });

    paintLogo();
    paintClient();
    paintIssues(V.issues);
    fill(slot, issuesSlot, company, logoCard, colourCard, discCard, signCard, clientCard,
      h('div', { class: 'app-actions app-actions--end' }, btn('Back to Home', () => go('home')), saveBtn), status);

    // From the issue pre-flight ("Fix" on an image with no alt text): focus the field after the shell focuses the h1.
    if (params.focus === 'logoAlt' || params.focus === 'brAlt') setTimeout(() => { if (nav.alive() && !altBox.hidden) altIn.focus(); }, 0);
    // From the pre-flight "Add your MSP name" blocker (v0.1 review A12/B7): land on the MSP name.
    if (params.focus === 'mspName' || params.focus === 'brName') setTimeout(() => { if (nav.alive()) nameIn.focus(); }, 0);
    return () => clearTimeout(colourTimer);
  }
  render.delay = 150;   // ms after the last keystroke before the colour preview is asked for (tests set 0)

  window.App.register('brand', { title: 'Brand', needs: 'key', render });
  window.LGCR_BRAND = { render };
})();
