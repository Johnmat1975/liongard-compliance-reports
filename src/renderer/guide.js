// Getting started and screen help (3 Dec 2026, owner request: "a tour on how to use it", built as a checklist, not an
// overlay tour: the app ships with no data, so a tour would point at empty screens).
//
//   LGCR_GUIDE.helpFor(screenId) → <details> "What this screen does" | null
//       shell.js pageHead() adds it under every screen's title, so each screen gets its help from one place (HELP).
//       Closed by default; the open/closed choice is remembered per viewer (localStorage, a convenience only).
//   LGCR_GUIDE.card(nav) → Promise<HTMLElement | null>
//       The Home "Getting started" card: the real path from Connect to an issued report, each step ticked from what
//       this computer actually holds (settings, brand, data:info, profile choices), never from clicks in a tour. Each
//       step has one button to the screen that does it. Hidden with "Hide this guide"; Settings brings it back.
//   LGCR_GUIDE.hidden() / setHidden(bool)
//
// Reads only what main already gives the renderer (counts and flags, no client data), and changes nothing.
'use strict';

(function () {
  const App = () => window.App;
  const HIDE_KEY = 'lgcr.guide.hidden';
  const OPEN_KEY = 'lgcr.help.open';
  const ALL_KEY = 'lgcr.guide.all';
  // localStorage where the page has it; an in-memory copy for this session where it doesn't (a convenience only).
  const mem = new Map();
  const store = {
    get(k) { try { const v = localStorage.getItem(k); if (v != null) return v; } catch {} return mem.has(k) ? mem.get(k) : null; },
    set(k, v) { if (v == null) mem.delete(k); else mem.set(k, v); try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch {} },
  };

  // ---------- Screen help: what each screen is for, in a few lines ----------
  const HELP = Object.freeze({
    connect: ['Connect this app to your Liongard instance with a read-only access key.', [
      'The instance is the part of your Liongard address before .app.liongard.com.',
      'The key is tested first, then stored encrypted on this computer. Only the app itself uses it; it is never shown again or sent anywhere but Liongard.',
      'The app only reads from Liongard. It never changes anything there.']],
    client: ['Pick the client (the Liongard environment) the report is about.', [
      'Everything after this, the profile, evidence and reports, belongs to the client you pick here.',
      'You can switch client at any time from the left menu. Nothing is lost.']],
    profile: ['Tell the app about the client so it can recommend the right frameworks.', [
      'Countries, sector, size, card payments, insurance and certifications decide which frameworks are recommended, and why.',
      '“Not sure” is fine everywhere. The answers never change a result: results come only from Liongard evidence.']],
    frameworks: ['Choose the frameworks the report covers.', [
      'Recommendations come in tiers (Baseline, Likely required, Recommended, Possibly applies, Not applicable), each with its reason.',
      '“Liongard tests part of X of Y” shows how much of a framework Liongard can evidence for this client’s tools, before any evidence is pulled. No framework is fully tested by Liongard.',
      'Choose one to four. By default each framework gets its own report; one combined report is an option.']],
    collect: ['Pull this client’s evidence from Liongard.', [
      'One pull reads devices, identities, email domains, firewalls, inspectors and licences, with progress you can follow or cancel. It stops after 15 minutes and keeps what it has.',
      'Anything Liongard couldn’t read shows NO EVIDENCE in the report. It is never counted as a pass.',
      'Each pull is frozen as it was read, so a report always shows the evidence it was built from. A new pull never changes an issued report.']],
    builder: ['Build the report: Liongard’s results are locked, your context sits beside them.', [
      'The outline on the left lists the sections and controls; the editor in the middle holds your text; the preview on the right is the report as it will print.',
      'You can add commentary, findings and recommendations, record attestations and accepted risks, and turn sections on or off. None of it changes a Liongard result.',
      'Words like “compliant” or “certified” next to a failing control raise a warning you must acknowledge before issuing.',
      'Everything saves as you go.']],
    issue: ['Check, issue and export the report.', [
      'Pre-flight lists what must be fixed before issuing, each with a Fix button.',
      'The client edition shows counts only. The technical edition names people and devices, and asks you to confirm first.',
      'Issuing freezes a numbered version with SHA-256 hashes. Drafts export with a DRAFT watermark.',
      'The evidence annex, for an assessor, lists every item each check looked at, passing and failing, with the value Liongard read.']],
    drafts: ['Reports you haven’t issued yet.', [
      'Open a draft with its title. “More” renames or deletes it. Issued reports are never deleted here.',
      '“All clients” shows every client’s drafts; opening one switches to that client.']],
    history: ['Issued reports, per client.', [
      'Open an issued version read-only, export it again, or run the same report again next quarter on fresh evidence.',
      'Compare two versions to see what changed.']],
    version: ['One issued version, exactly as it was issued.', [
      'Issued versions are read-only. To change one, start a correction: it becomes a new version with your reason on the cover.']],
    compare: ['What changed between two issued versions.', [
      'Changes are grouped: real changes in the client’s estate, changes in what Liongard can see, framework updates and your own edits.']],
    drift: ['What changed since the last report, from the evidence alone.', [
      'Compares the newest evidence pull with the pull behind the last report (or any report, draft or pull you pick).',
      'Checks that got worse or better, devices and accounts newly failing or fixed, and inspector changes are listed separately.',
      'Something Liongard can now or no longer see is coverage, never counted as a fix.',
      'Export a client edition (counts only) or a technical edition (names).']],
    brand: ['Your MSP name, logo, colour, disclaimer and sign-off defaults.', [
      'They print on every report. Your brand colour is checked for contrast; the result chips (PASS, FAIL, …) keep their fixed colours so they always mean the same thing.']],
    settings: ['Connection, appearance and the data this app keeps on this computer.', [
      'Everything is stored encrypted on this computer. Drafts never issued are removed after 30 days; issued reports are kept for the period you set here.']],
  });

  function helpFor(id) {
    const entry = HELP[id];
    if (!entry) return null;
    const { h } = App();
    const [lead, points] = entry;
    const d = h('details', { class: 'app-help', 'data-help': id },
      h('summary', null, h('span', { text: 'What this screen does' })),
      h('div', { class: 'app-help-b' }, h('p', { text: lead }), h('ul', null, points.map(p => h('li', { text: p })))));
    if (store.get(OPEN_KEY) === '1') d.open = true;
    d.addEventListener('toggle', () => store.set(OPEN_KEY, d.open ? '1' : null));
    return d;
  }

  // ---------- Getting started ----------
  const hidden = () => store.get(HIDE_KEY) === '1';
  const setHidden = v => store.set(HIDE_KEY, v ? '1' : null);

  // What this computer holds, as flags. Every read is allowed to fail: a step that can't be checked stays open.
  async function progressOf(s) {
    const safe = async (fn, dflt) => { try { return await fn(); } catch { return dflt; } };
    const L = window.lgcr;
    const [brand, info, prof, list] = await Promise.all([
      safe(() => L.brand.get({}), null),
      safe(() => L.data.info(), null),
      s.env ? safe(() => L.profile.get({}), null) : null,
      s.env ? safe(() => L.report.list({}), null) : null,
    ]);
    const clients = (info && info.clients) || [];
    const cur = clients.find(c => c.current) || null;
    const drafts = list ? list.items.filter(r => r.state === 'draft').length : 0;
    return {
      key: !!s.hasKey,
      brand: !!(brand && String(((brand.brand || brand).name) || '').trim()),   // BrandView = { brand: { name, … }, … }
      client: !!s.env,
      profile: !!(prof && prof.profile) || !!(cur && cur.profile),
      frameworks: !!(prof && prof.choices && (prof.choices.frameworks || []).length),
      evidence: !!(cur && cur.snapshots > 0),
      issued: clients.some(c => c.versions > 0),
      drafts,
    };
  }

  function steps(p, s) {
    const go = (...a) => () => App().go(...a);
    const client = s.env ? s.env.Name : 'the client';
    return [
      { key: 'key', title: 'Connect to Liongard', why: 'A read-only access key, stored encrypted on this computer.', label: 'Connection', run: go('connect', { edit: true }) },
      { key: 'brand', title: 'Add your MSP name and logo', why: 'They print on every report. A report can’t be issued without your MSP name.', label: 'Open Brand', run: go('brand') },
      { key: 'client', title: 'Pick a client', why: 'Each report is about one Liongard environment.', label: 'Pick a client', run: go('client', { purpose: 'pick' }) },
      { key: 'profile', title: `Describe ${client}`, why: 'A few questions about the client decide which frameworks are recommended.', label: 'Open the profile', run: go('profile'), needs: 'client' },
      { key: 'frameworks', title: 'Choose the frameworks', why: 'See how much of each framework Liongard can evidence, then choose one to four.', label: 'Choose frameworks', run: go('frameworks'), needs: 'client' },
      { key: 'evidence', title: 'Collect evidence from Liongard', why: 'One pull, frozen as read. Anything that can’t be read shows NO EVIDENCE, never a pass.', label: 'Collect evidence', run: go('collect'), needs: 'client' },
      { key: 'issued', title: 'Build and issue a report', why: 'Add your context beside the locked results, check pre-flight, then issue a numbered, hashed version.', label: p.drafts ? 'Continue a draft' : 'New report', run: p.drafts ? go('drafts') : () => App().newReport(), needs: 'client' },
    ];
  }

  async function card(nav) {
    if (hidden()) return null;
    const { h, btn, icon } = App();
    const s = nav.settings;
    const p = await progressOf(s);
    if (!nav.alive()) return null;
    const list = steps(p, s);
    const done = list.filter(x => p[x.key]).length;
    const next = list.find(x => !p[x.key]);
    const all = done === list.length;
    const clientStep = list.findIndex(x => x.key === 'client') + 1;
    const afterClient = h('span', { class: 'app-gs-after', text: `After step ${clientStep}` });
    const bar = h('div', { class: 'app-gs-bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(list.length), 'aria-valuenow': String(done), 'aria-label': 'Getting started progress' },
      h('span', { style: `width:${Math.round(done / list.length * 100)}%` }));
    const items = list.map((x, i) => {
      const isDone = !!p[x.key], isNext = x === next;
      const blocked = x.needs === 'client' && !p.client;
      return h('li', { class: `app-gs-step${isDone ? ' is-done' : ''}${isNext ? ' is-next' : ''}`, 'data-step': x.key },
        h('span', { class: 'app-gs-mark', 'aria-hidden': 'true' }, isDone ? icon('check') : String(i + 1)),
        h('div', { class: 'app-gs-t' },
          h('span', { class: 'app-gs-title', text: x.title }),
          h('span', { class: 'app-gs-sr', text: isDone ? ' (done)' : isNext ? ' (next step)' : '' }),
          h('span', { class: 'app-gs-why', text: x.why })),
        isDone && x.key !== 'issued' && x.key !== 'brand' ? null
          // UI review 2026-12-09 F2: a step that can't run yet says when it can, instead of a greyed-out button.
          : blocked && !isNext ? h('span', { class: 'app-gs-after', text: `After step ${clientStep}` })
          : btn(isDone ? 'Open' : x.label, x.run, { kind: isNext ? 'primary' : 'secondary', cls: 'app-gs-go' }));
    });
    const later = h('div', { class: 'app-gs-later' },
      h('h3', { text: 'When you have a report' }),
      h('ul', null,
        h('li', null, h('strong', { text: 'Drift report: ' }), h('span', { text: 'after a fresh evidence pull, see what changed since the last report. ' }),
          p.client ? btn('Open drift report', () => App().go('drift'), { kind: 'secondary', cls: 'app-gs-small' }) : afterClient.cloneNode(true)),
        h('li', null, h('strong', { text: 'Evidence annex: ' }), h('span', { text: 'for an assessor, every item each check looked at, passing and failing. Export it from a report’s Issue and export screen.' })),
        h('li', null, h('strong', { text: 'Run again: ' }), h('span', { text: 'next quarter, open Report history and run the same report on fresh evidence. ' }),
          p.client ? btn('Report history', () => App().go('history'), { kind: 'secondary', cls: 'app-gs-small' }) : afterClient.cloneNode(true))));
    const hideBtn = btn('Hide this guide', () => {
      setHidden(true);
      el.remove();
      App().announce('Getting started guide hidden. Settings can bring it back.');
      const t = document.querySelector('#lcNew');
      if (t) t.focus();
    }, { kind: 'secondary', cls: 'app-gs-small', id: 'gsHide' });
    // UI review 2026-12-09 F1: Home is a launcher first. The guide sits under the cards and shows only the next step;
    // "Show all steps" unfolds the rest (the choice is remembered). With every step done it shows the "later" notes.
    const openNow = () => all || store.get(ALL_KEY) === '1';
    const toggle = btn('', () => {
      const open = !el.classList.contains('is-open');
      store.set(ALL_KEY, open ? '1' : null);
      paintOpen(open);
    }, { kind: 'secondary', cls: 'app-gs-small app-gs-toggle', id: 'gsAll' });
    toggle.setAttribute('aria-controls', 'gsSteps');
    const paintOpen = open => {
      el.classList.toggle('is-open', open);
      toggle.setAttribute('aria-expanded', String(open));
      toggle.textContent = open ? 'Show only the next step' : `Show all ${list.length} steps`;
    };
    const el = h('section', { class: 'app-card app-gs', id: 'gettingStarted', 'aria-labelledby': 'gsTitle' },
      h('div', { class: 'app-gs-head' },
        h('div', null,
          h('h2', { id: 'gsTitle', text: all ? 'You’re set up' : 'Getting started' }),
          h('p', { class: 'app-hint', id: 'gsCount', text: all ? 'Every step is done. The guide stays here until you hide it.' : `${done} of ${list.length} steps done. Each step ticks itself off when it’s done in the app.` })),
        hideBtn),
      bar,
      h('ol', { class: 'app-gs-steps', id: 'gsSteps' }, items),
      later,
      all ? null : h('div', { class: 'app-gs-foot' }, toggle));
    paintOpen(openNow());
    return el;
  }

  window.LGCR_GUIDE = { HELP, helpFor, card, hidden, setHidden, progressOf, steps };
})();
