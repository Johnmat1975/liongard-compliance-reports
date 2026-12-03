// WP14 end-to-end flow, run INSIDE the app's renderer by e2e-synth.js (through the dev-only LGCR_EVAL hook).
// It drives the real screens with real button clicks, the way a person would:
//   Connect (connected, synthetic) → Start your first report → pick Northwind Demo → profile (UK, retail, takes cards)
//   → frameworks (the recommended defaults) → Collect evidence → Build the report → builder → Export DRAFT PDF.
// The expression evaluates to a Promise of a plain object that main prints as `EVAL {...}`.
// Every wait has a deadline, so a broken screen fails the run with the step it stopped on instead of hanging.
(async () => {
  const steps = [];
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const h1 = () => ((document.querySelector('main h1') || {}).textContent || '').trim();
  async function until(what, fn, ms = 30000) {
    const t0 = Date.now();
    for (;;) {
      const v = fn();
      if (v) return v;
      if (Date.now() - t0 > ms) throw new Error(`Timed out waiting for ${what} (screen "${h1()}")`);
      await sleep(100);
    }
  }
  const visible = el => el && !el.disabled && !el.hidden && el.getClientRects().length > 0;
  const buttonNamed = re => [...document.querySelectorAll('button')].find(b => visible(b) && re.test(b.textContent.replace(/\s+/g, ' ').trim()));
  async function click(what, re) {
    const b = await until(`button ${what}`, () => buttonNamed(re));
    b.click();
    steps.push(`${h1()}: clicked "${b.textContent.replace(/\s+/g, ' ').trim()}"`);
  }
  const tick = el => { if (el && !el.checked) el.click(); };

  try {
    // S0 Connect: synthetic mode counts as connected, so step 3 "Start your first report" is live.
    await until('Connect screen', () => /connect/i.test(h1()));
    steps.push(`opened "${h1()}"`);
    await click('Start your first report', /^Start your first report$/);

    // S2 Pick a client.
    const row = await until('Northwind Demo in the client list', () => [...document.querySelectorAll('.app-pick-b')].find(b => /Northwind Demo/.test(b.textContent)));
    row.click();
    steps.push('picked Northwind Demo');

    // S3 Profile: UK, retail, takes card payments; everything else left as "Not sure".
    await until('profile form', () => document.getElementById('profileForm'));
    const unsureCountries = document.getElementById('pq-countries-unsure');
    if (unsureCountries && unsureCountries.checked) unsureCountries.click();
    tick(await until('country GB', () => document.getElementById('pq-countries-GB')));
    tick(document.getElementById('pq-vertical-retail'));
    tick(document.getElementById('pq-cards-yes'));
    steps.push('profile: GB, retail, cards yes');
    await click('Save and see frameworks', /^Save and see frameworks$/);

    // S4 Frameworks: keep the recommended defaults and Continue with no other clicks. FIX-A A17: no "type a reason"
    // workaround any more: the defaults must validate on their own (review B1, GR-9), so an error here fails the run.
    await until('frameworks form', () => document.getElementById('fwForm'));
    await click('Continue to evidence', /^Continue to evidence$/);
    await sleep(200);
    const fwErrors = document.getElementById('fwErrors');
    if (fwErrors && !fwErrors.hidden) throw new Error(`S4: the default choices failed their own validation: ${fwErrors.textContent.replace(/\s+/g, ' ').trim().slice(0, 200)}`);
    const wizard = window.App.wizardFor(window.App.settings().env.ID);
    steps.push(`frameworks: ${wizard.frameworks.join(', ')} (lead ${wizard.primary})`);

    // S5 Collect evidence: the synthetic client answers every part.
    await click('Collect evidence', /^Collect evidence$/);
    await click('Build the report', /^Build the report$/);

    // S6 Builder: wait for the model (the export button only shows once there is one), then export the DRAFT PDF.
    await until('Report builder', () => h1() === 'Report builder');
    await until('Export DRAFT PDF', () => buttonNamed(/^Export DRAFT PDF$/), 60000);
    await click('Export DRAFT PDF', /^Export DRAFT PDF$/);
    const ok = await until('export result banner', () => {
      const b = [...document.querySelectorAll('.app-banner, [role=alert], [role=status]')].map(e => e.textContent).join(' | ');
      return /\.pdf/i.test(b) ? b : (/wasn’t saved/.test(b) ? `ERROR ${b}` : null);
    }, 120000);
    steps.push(`export: ${ok.replace(/\s+/g, ' ').slice(0, 200)}`);
    if (/^ERROR/.test(ok)) throw new Error(ok);

    // What the checker needs, read back through the app's own channel.
    const reportId = (await window.lgcr.report.list()).items[0].id;
    const view = await window.lgcr.report.open({ reportId });
    const m = view.model;
    return {
      ok: true, steps, reportId,
      frameworks: m.meta.frameworks, edition: m.meta.edition, pageSize: m.meta.pageSize, draft: m.meta.draft,
      controlIds: Object.values(m.locked.controls).map(c => c.id),
      statement: m.locked.basis.statement, provenance: m.provenance.line, names: m.meta.names,
      // FIX-A A17: the skip link's class is app-skip (the old ':not(.skip)' counted it, so the check could never pass).
      a11y: { h1s: document.querySelectorAll('main h1').length, hashLinks: document.querySelectorAll('a[href^="#"]:not(.app-skip)').length },
    };
  } catch (err) {
    return { ok: false, steps, error: String(err && err.message || err), screen: h1() };
  }
})()
