// About the app (4 Dec 2026, owner request; mockup .qa/mockups/about.html): what the app is, who it's for, how it
// works, what you get, the frameworks it covers, the evidence rules and what happens to your data. The version,
// "Copy details for support", release notes and licences sit in a footer.
// Opens from Settings ("About this app"), the macOS app menu and Help ▸ About on Windows (the app:show event).
// Works with no key saved (needs: 'none'), so the menu item always opens it.
'use strict';

(function () {
  const { h, btn, put, announce, errorText, go, icon } = window.App;

  // Frameworks by where they apply. A pack not listed here goes under International, so a new pack still shows.
  const REGIONS = [
    ['United Kingdom', ['ce', 'ce-plus']],
    ['European Union and UK', ['nis2', 'dora', 'gdpr32']],
    ['United States', ['hipaa', 'cmmc-l1', 'csf', 'soc2']],
    ['Australia and South Africa', ['e8', 'popia']],
  ];
  const SHORT = {
    ce: 'Cyber Essentials', 'ce-plus': 'Cyber Essentials Plus', nis2: 'NIS2 Art. 21', dora: 'DORA', gdpr32: 'GDPR / UK GDPR Art. 32',
    hipaa: 'HIPAA Security Rule', 'cmmc-l1': 'CMMC Level 1', csf: 'NIST CSF 2.0', soc2: 'SOC 2 readiness', e8: 'Essential Eight',
    popia: 'POPIA', iso: 'ISO/IEC 27001:2022', pci: 'PCI DSS v4.0.1', 'cis-ig1': 'CIS Controls v8.1 IG1', ins: 'Cyber insurance readiness',
  };

  const tile = (ic, title, text) => h('div', { class: 'app-ab-tile' }, h('span', { class: 'app-ab-ic', 'aria-hidden': 'true' }, icon(ic)), h('h3', { text: title }), h('p', { text: text }));
  const section = (id, title, sub, ...kids) => h('section', { class: 'app-card', 'aria-labelledby': id },
    h('h2', { id, class: 'app-ab-h2', text: title }), sub ? h('p', { class: 'app-ab-sub', text: sub }) : null, kids);

  function frameworks(packs) {
    const byId = new Map(packs.map(p => [p.id, p]));
    const used = new Set();
    const groups = REGIONS.map(([name, ids]) => {
      const here = ids.filter(id => byId.has(id));
      here.forEach(id => used.add(id));
      return [name, here];
    });
    groups.push(['International', packs.map(p => p.id).filter(id => !used.has(id))]);
    return h('div', { class: 'app-ab-fw' }, groups.filter(([, ids]) => ids.length).map(([name, ids]) =>
      h('div', null, h('h3', { text: name }), h('ul', null, ids.map(id => h('li', { text: SHORT[id] || byId.get(id).name, title: byId.get(id).name }))))));
  }

  async function render(view) {
    const v = await window.lgcr.app.about();
    const status = h('p', { class: 'app-status', role: 'status', id: 'aboutStatus' });
    const say = (text, bad) => { status.textContent = text; status.className = `app-status${bad ? ' is-error' : ''}`; if (!bad) announce(text); };
    const copyBtn = btn('Copy details for support', async () => {
      try { await window.lgcr.app.copyDetails(); say('Copied: version, engine, framework packs and system. No key, client data or report content.'); }
      catch (err) { say(errorText(err), true); }
    }, { id: 'aboutCopy' });
    const notesBtn = btn('What’s new', async () => {
      try { await window.lgcr.app.open({ target: 'releaseNotes' }); } catch (err) { say(errorText(err), true); }
    }, { id: 'aboutNotes' });
    const licBtn = btn('Licences', async () => {
      try { const r = await window.lgcr.app.open({ target: 'licences' }); if (!r.ok) say(r.message, true); } catch (err) { say(errorText(err), true); }
    }, { id: 'aboutLicences', kind: 'quiet' });

    put(view,
      h('section', { class: 'app-ab-hero' },
        h('img', { src: 'app-icon.png', alt: '', width: '96', height: '96' }),
        h('div', { class: 'app-ab-hero-b' },
          h('p', { class: 'app-ab-eyebrow', text: 'About the app' }),
          h('h1', { id: 'screenTitle', tabindex: '-1', text: v.product }),
          h('p', { class: 'app-ab-tag', text: 'Turn the evidence you already collect in Liongard into a branded, client-ready compliance pre-assessment, without building it by hand.' }))),

      section('abWhat', 'What it is', null,
        h('p', { text: 'Liongard Compliance Reports is a desktop app for MSPs. It reads one client’s Liongard data (Microsoft 365, firewalls, endpoints, backup, identity and more) and checks it against the compliance frameworks that fit that client. The result is a report under your brand that shows where the client stands, what Liongard proved, what still needs fixing, and what only the client can supply.' }),
        h('p', { class: 'app-ab-last' }, 'It’s a ', h('b', { text: 'technical pre-assessment' }), ': the groundwork before an audit or certification, not the certificate itself.')),

      section('abWho', 'Who it’s for', 'One report, three audiences.',
        h('div', { class: 'app-ab-grid' },
          tile('settings', 'Your engineers', 'See exactly which settings fail, on which systems, with the evidence behind each finding.'),
          tile('user', 'Account managers and vCISOs', 'Turn a compliance conversation into a scoped, billable remediation plan.'),
          tile('client', 'Your client', 'Gets a clear, honest picture of their readiness, and the list of what they need to provide.'))),

      section('abHow', 'How it works', 'Six steps from client to issued report. The Getting started guide on Home ticks them off as you go.',
        h('ol', { class: 'app-ab-steps' },
          [['Connect', 'Add a read-only Liongard access key, once.'],
            ['Client', 'Pick the client’s Liongard environment.'],
            ['Profile', 'Answer a few questions: where they operate, their sector, what they handle.'],
            ['Frameworks', 'The app recommends which frameworks apply. You choose.'],
            ['Evidence', 'One pull of live Liongard data, dated and fingerprinted.'],
            ['Build and issue', 'Add your commentary and the client’s input, check the wording, and issue.']]
            .map(([t, d]) => h('li', null, h('b', { text: t }), d)))),

      section('abGet', 'What you get', null,
        h('div', { class: 'app-ab-grid' },
          tile('file', 'A branded report', 'PDF or HTML per framework, in your colours and logo, in 9 languages.'),
          tile('search', 'Technical appendix', 'Every finding with the systems and settings behind it, for your engineers.'),
          tile('hash', 'Evidence annex', 'Each item checked, the value read, its date and a SHA-256 fingerprint, plus a CSV.'),
          tile('draft', '“Your input” list', 'The controls Liongard can’t see, who completes each one, and what evidence to supply.'),
          tile('drift', 'Drift report', 'What changed since the last report: the basis for a regular compliance review.'))),

      section('abFw', 'Frameworks covered', `${v.packs.length} frameworks. The Profile step recommends the ones that fit each client.`, frameworks(v.packs)),

      section('abHonest', 'Honest by design', 'So you can put the report in front of a client or an auditor with confidence.',
        h('div', { class: 'app-ab-two' },
          h('div', null, h('h3', { class: 'app-ab-h3', text: 'It always' }), h('ul', { class: 'app-ab-list app-ab-yes' },
            ['Shows the evidence and the date behind every result', 'Marks what Liongard can’t see as NOT ASSESSED',
              'Labels your commentary and the client’s statements as theirs', 'Warns you before issuing if wording overclaims'].map(t => h('li', { text: t })))),
          h('div', null, h('h3', { class: 'app-ab-h3', text: 'It never' }), h('ul', { class: 'app-ab-list app-ab-no' },
            ['Counts no evidence as a pass', 'Counts an attestation as a technical pass', 'Lets your text change a result',
              'Gives a single “% compliant” score, or certifies anyone'].map(t => h('li', { text: t })))))),

      section('abData', 'Your data stays yours', null,
        h('p', { class: 'app-ab-last' }, 'The app reads Liongard ', h('b', { text: 'read-only' }), ' and changes nothing there. Your access key is stored encrypted on this computer. Reports and evidence stay on this computer. Nothing is sent anywhere else: no analytics, no tracking, no cloud copy.')),

      h('footer', { class: 'app-ab-foot', 'aria-label': 'Version and support' },
        h('span', { id: 'aboutVersion', text: `Version ${v.version}${v.pilot ? ' · pilot build' : ''}${v.packaged ? '' : ' · development build'}` }),
        h('span', { class: 'app-ab-foot-acts' }, copyBtn, notesBtn, licBtn)),
      status,
      h('p', { class: 'app-ab-legal', text: '© 2026 Liongard. Framework names belong to their owners; SOC 2 criterion names are paraphrased, not the AICPA’s licensed text. Lato and IBM Plex Mono fonts: SIL Open Font License 1.1.' }));
  }

  window.App.register('about', { title: 'About', needs: 'none', nav: 'settings', render });   // nav: Settings stays lit (review 2026-12-09 F7)

  // The app menu's About item (macOS app menu, Help menu on Windows) opens this screen.
  if (window.lgcr && window.lgcr.app && window.lgcr.app.onShow) window.lgcr.app.onShow(p => { if (p && p.screen === 'about') go('about'); });
})();
