// WP9: the HTML renderer (spec D9, D13-D16, D22, "Report sections", GR-5, GR-6, AC-14 and AC-15 in the HTML,
// AC-16, AC-22 watermark, AC-24 structure; brief rule 9 escaping). Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const EDITS = require('../src/main/report/edits');
const MODEL = require('../src/main/report/model');
const { renderHtml, footerTemplate, dateOf, CSP } = require('../src/main/report/render-html');
const { html, raw, md, esc, dataImage } = require('../src/main/report/html');
const { chip, WORDS } = require('../src/main/report/glyphs');
const { NOW, loaded, stateOf, build, snap, controlWith } = require('./helpers/report-fixture');
const { sampleLogo } = require('../scripts/render-sample');

const LOGO = `data:image/png;base64,${sampleLogo().toString('base64')}`;
const BRAND = { color: '#0E7490', logo: { src: LOGO, alt: 'Contoso IT logo' } };
const render = (model, opts = {}) => renderHtml(model, { fonts: false, brand: BRAND, ...opts });
const dom = s => new JSDOM(s).window.document;
const SWITCHABLE = EDITS.SECTIONS.filter(s => !s.locked && s.id !== 'appendix-technical').map(s => s.id);

// Text of the body with every MSP block removed (what Liongard and the app wrote).
function textOutsideMsp(doc) {
  const body = doc.body.cloneNode(true);
  for (const el of body.querySelectorAll('[data-origin="msp"]')) el.remove();
  return body.textContent;
}

test('html``: escapes every interpolation, keeps SafeHtml, joins arrays, drops null/false', () => {
  const bad = '<img src=x onerror=alert(1)> & "q" \'s\'';
  assert.equal(String(html`<p title="${bad}">${bad}</p>`), `<p title="${esc(bad)}">${esc(bad)}</p>`);
  assert.ok(!String(html`${bad}`).includes('<img'));
  assert.equal(String(html`<b>${raw('<i>x</i>')}</b>`), '<b><i>x</i></b>');
  assert.equal(String(html`${['<a>', html`<b>ok</b>`]}`), '&lt;a&gt;<b>ok</b>');
  assert.equal(String(html`${null}${undefined}${false}${0}`), '0');
  assert.equal(dataImage(LOGO), LOGO);
  for (const v of ['data:image/svg+xml;base64,PHN2Zz4=', 'javascript:alert(1)', 'data:image/png;base64,AAA" onerror="x', 'https://example.com/a.png', null]) assert.equal(dataImage(v), null, v);
});

test('md(): the D14 subset only (paragraphs, bullets, bold, italic; https links print as text plus URL), escaped first', () => {
  assert.equal(String(md('**Bold** and *it* and _it2_.\n\n- one\n- two')), '<p><strong>Bold</strong> and <em>it</em> and <em>it2</em>.</p><ul><li>one</li><li>two</li></ul>');
  assert.equal(String(md('See [the plan](https://example.com/p).')), '<p>See the plan (https://example.com/p).</p>');
  assert.equal(String(md('[x](javascript:alert(1))')), '<p>[x](javascript:alert(1))</p>');
  const out = String(md('<img src=x onerror=alert(1)> <script>alert(1)</script> **<b>x</b>**'));
  assert.ok(!/<img|<script|<b>/.test(out), out);
  assert.match(out, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.equal(String(md('')), '');
  assert.equal(String(md('line one\nline two')), '<p>line one<br>line two</p>');
});

test('dates print from the ISO string in the report language (no time zone can move a day)', () => {
  assert.equal(dateOf('2026-11-30T23:59:00.000Z', 'en-GB'), '30 Nov 2026');
  assert.equal(dateOf('2026-01-05', 'en-US'), 'Jan 5, 2026');
  assert.equal(dateOf('', 'en-GB'), '');
  assert.equal(dateOf(null), '');
});

test('chips: fixed word + aria-hidden SVG glyph; modifiers kept; unknown words never look like a pass', () => {
  for (const w of WORDS) {
    const d = dom(`<body>${chip(w)}</body>`);
    const c = d.querySelector('.rpt-chip');
    assert.equal(c.querySelector('.rpt-chip-w').textContent, w);
    assert.equal(c.querySelector('svg').getAttribute('aria-hidden'), 'true');
  }
  const aging = dom(`<body>${chip('IN PART · AGING')}</body>`).querySelector('.rpt-chip');
  assert.match(aging.className, /rpt-chip--part/);
  assert.match(aging.className, /rpt-chip--aging/);
  assert.equal(aging.textContent.replace(/\s+/g, ' ').trim(), 'IN PART · AGING');
  assert.match(String(chip('NO EVIDENCE · STALE')), /rpt-chip--none rpt-chip--stale/);
  assert.match(String(chip('SOMETHING ELSE')), /rpt-chip--na/);
});

test('renders every scenario, template and edition: one document, no script, no bad words, deterministic', () => {
  for (const scenario of ['northwind', 'empty-env', 'all-errored', 'part-error', 'truncated', 'stale-91d', 'mfa-46-of-47', 'backup-2019']) {
    for (const template of ['qbr', 'auditor']) {
      for (const edition of ['client', 'technical']) {
        const m = build(stateOf({ template, edition, frameworks: ['ce', 'gdpr32', 'cis-ig1', 'ce-plus'] }), { scenario });
        const out = render(m);
        assert.equal(out, render(m), 'deterministic');
        assert.match(out, /^<!doctype html>/);
        const d = dom(out);
        assert.equal(d.querySelectorAll('script, link, iframe, object, embed, form').length, 0);
        for (const el of d.querySelectorAll('*')) for (const a of el.getAttributeNames()) assert.ok(!/^on/i.test(a), `${scenario}: ${el.tagName} has ${a}`);
        for (const img of d.querySelectorAll('img')) assert.ok(img.getAttribute('src').startsWith('data:image/png;base64,'));
        assert.equal(d.querySelector('meta[http-equiv="Content-Security-Policy"]').getAttribute('content'), CSP);
        const text = d.body.textContent;
        for (const w of ['undefined', 'NaN', '[object Object]', 'null']) assert.ok(!text.includes(w), `${scenario}/${template}/${edition}: "${w}"`);
        // Every chip carries one of the D16 words.
        // Must-fix report-content: NOT ASSESSED prints as NOT TESTED BY LIONGARD (same chip class, glyph and pattern).
        for (const c of d.querySelectorAll('.rpt-chip')) assert.ok([...WORDS, 'NOT TESTED BY LIONGARD'].includes(c.querySelector('.rpt-chip-w').textContent), c.textContent);
      }
    }
  }
});

test('AC-14 (HTML): every control of every chosen framework renders exactly once as a control row, whatever is hidden', () => {
  const probe = build(stateOf());
  const groups = Object.values(probe.locked.controls).slice(0, 60).map(c => [c.packId, c.group]);
  const uniq = [...new Map(groups.map(g => [g.join('|'), g])).values()].slice(0, 5);
  const st = stateOf({ template: 'qbr' }, uniq.map(([packId, group]) => ({ op: 'hideGroup', packId, group, reason: 'Run by the landlord' })));
  for (const template of ['qbr', 'auditor']) {
    const m = build({ ...st, draft: { ...st.draft, template } });
    const d = dom(render(m));
    const seen = [...d.querySelectorAll('[data-ctl]')].map(e => e.getAttribute('data-ctl'));
    assert.equal(seen.length, new Set(seen).size, 'no duplicates');
    assert.deepEqual(new Set(seen), new Set(Object.keys(m.locked.controls)));
    assert.deepEqual(new Set(seen), new Set(MODEL.placements(m).map(([k]) => k)));
  }
});

test('AC-15: basis, Not a certification, provenance, pack versions, dates, report ID and version print whatever the switches', () => {
  for (const template of ['qbr', 'auditor']) {
    const st = stateOf({ template }, SWITCHABLE.map(id => ({ op: 'section', id, on: false })));
    const m = build(st);
    const d = dom(render(m));
    const text = d.body.textContent;
    const ids = [...d.querySelectorAll('main > section')].map(s => s.id);
    assert.equal(ids[0], 'sec-cover');
    assert.equal(ids[1], 'sec-basis', 'Compliance basis is always second (D15)');
    for (const id of ['sec-results', 'sec-controls', 'sec-appendix-sources', 'sec-appendix-method']) assert.ok(ids.includes(id), id);
    for (const id of SWITCHABLE) assert.ok(!ids.includes(`sec-${id}`), `${id} switched off`);
    assert.match(d.querySelector('.rpt-notcert').textContent, /^Not a certification\./);
    assert.match(text, /not a certification, audit opinion, Report on Compliance, SOC report or attestation of compliance/);
    assert.ok(d.querySelector('#sec-basis').textContent.includes(m.provenance.line));
    assert.ok(d.querySelector('.rpt-docfoot').textContent.includes(m.provenance.line));
    assert.ok(d.querySelector('.rpt-cover').textContent.includes(m.provenance.line));
    for (const f of m.locked.frameworks) {
      assert.ok(d.querySelector('#sec-basis').textContent.includes(f.name), f.name);
      assert.ok(d.querySelector('#sec-basis').textContent.includes(f.version), f.version);
      assert.ok(d.querySelector('.rpt-coverage').textContent.includes(f.coverage.line), f.coverage.line);
    }
    assert.ok(text.includes('30 Nov 2026'), 'evidence date');
    assert.ok(d.querySelector('.rpt-cover').textContent.includes(m.meta.reportId));
    assert.ok(d.querySelector('.rpt-docfoot').textContent.includes(m.meta.reportId));
    assert.match(d.querySelector('.rpt-docfoot').textContent, /version 1/);
  }
});

test('AC-22 (HTML): a draft carries the DRAFT watermark and cover flag; an issued model carries neither', () => {
  const draft = build(stateOf());
  const dd = dom(render(draft));
  assert.equal(dd.querySelector('.rpt-watermark').textContent, 'DRAFT');
  assert.equal(dd.querySelector('.rpt-watermark').getAttribute('aria-hidden'), 'true');
  assert.match(dd.querySelector('.rpt-cover').textContent, /DRAFT · not issued/);
  const st = stateOf();
  const issued = build({ ...st, draft: { ...st.draft, state: 'issued' } });
  const out = render(issued);
  assert.ok(!out.includes('rpt-watermark"'), 'no watermark element');
  assert.ok(!dom(out).body.textContent.includes('DRAFT'));
  assert.match(footerTemplate(draft), /DRAFT/);
  assert.doesNotMatch(footerTemplate(issued), /DRAFT/);
});

// Every place the MSP can type text, with a marker, so GR-6 can find each one.
function mspFixture(t) {
  const probe = build(stateOf({ frameworks: ['ce', 'gdpr32'] }));
  const fail = controlWith(probe, ['fail'], ['ce']);
  const awaiting = controlWith(probe, ['awaiting'], ['gdpr32']);
  const risky = controlWith(probe, ['fail'], ['gdpr32']);
  const hide = Object.values(probe.locked.controls).find(c => c.packId === 'gdpr32' && c.group === '33');
  const ops = [
    { op: 'meta', title: t('title'), period: t('period'), classification: t('classification') },
    { op: 'frameworks', frameworks: ['ce', 'gdpr32'], reasons: { 'cis-ig1': t('removedReason') } },
    { op: 'narrative', text: t('narrative') },
    { op: 'commentary', controlKey: fail.key, text: t('commentary') },
    { op: 'finding', finding: { title: t('findingTitle'), severity: 'high', description: t('findingDesc'), recommendation: t('findingRec'), owner: t('findingOwner'), due: '2027-01-31', controls: [fail.key] } },
    { op: 'finding', finding: { title: t('closedTitle'), severity: 'low', status: 'closed' } },
    { op: 'recommendation', recommendation: { title: t('recTitle'), text: t('recText'), priority: 'P1', effort: 'S', quarter: t('recQuarter'), owner: t('recOwner'), price: t('recPrice'), checks: ['mfa'] } },
    { op: 'recommendation', recommendation: { title: t('otherRec'), text: t('otherRecText') } },
    { op: 'hideGroup', packId: 'gdpr32', group: hide.group, reason: t('hideReason') },
    { op: 'attest', controlKey: awaiting.key, who: t('attWho'), role: t('attRole'), document: t('attDoc'), date: '2026-06-01' },
    { op: 'risk', controlKey: risky.key, approver: t('riskWho'), reason: t('riskReason'), until: '2026-12-15', compensating: t('riskComp') },
    { op: 'governance', lcc: 'LCC-GV-03', answer: 'yes', who: t('govWho'), role: t('govRole'), document: t('govDoc'), date: '2026-09-01' },
    { op: 'signoff', preparedBy: { name: t('prep'), role: t('prepRole') }, reviewedBy: { name: t('rev'), role: t('revRole') }, clientAck: [{ name: t('ack'), role: t('ackRole') }] },
  ];
  return ops;
}

test('GR-6 / AC-16: every MSP string renders only inside a data-origin="msp" block', () => {
  for (const template of ['qbr', 'auditor']) {
    const st = stateOf({ template, frameworks: ['ce', 'gdpr32'], recommended: ['ce', 'gdpr32', 'cis-ig1'], reasons: { 'cis-ig1': 'placeholder' } }, mspFixture(k => `MSPTXT-${k}-zq`));
    const m = build(st);
    const out = render(m, { brand: { ...BRAND, disclaimer: 'MSPTXT-disclaimer-zq' } });
    const d = dom(out);
    const walker = d.createTreeWalker(d.body, 4);
    const seen = new Set();
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      for (const hit of n.nodeValue.match(/MSPTXT-[A-Za-z]+-zq/g) || []) {
        seen.add(hit);
        assert.ok(n.parentElement.closest('[data-origin="msp"]'), `${template}: ${hit} outside an MSP block (in <${n.parentElement.tagName}>)`);
      }
    }
    for (const k of ['title', 'period', 'classification', 'removedReason', 'narrative', 'commentary', 'findingTitle', 'findingDesc', 'findingRec', 'findingOwner', 'closedTitle', 'recTitle', 'recText', 'recOwner', 'otherRec', 'hideReason', 'attWho', 'attRole', 'attDoc', 'riskReason', 'riskComp', 'prep', 'rev', 'ack', 'disclaimer']) {
      assert.ok(seen.has(`MSPTXT-${k}-zq`), `${template}: ${k} printed`);
    }
    if (template === 'auditor') for (const k of ['govWho', 'govDoc', 'riskWho']) assert.ok(seen.has(`MSPTXT-${k}-zq`), k);
    // QBR shows price; the auditor preset hides it.
    assert.equal(seen.has('MSPTXT-recPrice-zq'), template === 'qbr');
    // Every MSP block says whose it is.
    for (const b of d.querySelectorAll('.rpt-msp')) assert.ok(b.querySelector('.rpt-label').textContent.trim(), 'labelled');
  }
});

test('AC-16: a fixture whose every MSP string is <img src=x onerror=alert(1)> renders escaped everywhere', () => {
  const PAY = '<img src=x onerror=alert(1)>';
  const st = stateOf({ template: 'auditor', frameworks: ['ce', 'gdpr32'], recommended: ['ce', 'gdpr32', 'cis-ig1'], reasons: { 'cis-ig1': PAY }, clientName: PAY }, mspFixture(() => PAY));
  const m = build(st, { msp: { name: PAY } });
  const out = render(m, { brand: { ...BRAND, name: PAY, disclaimer: PAY, logo: { src: LOGO, alt: PAY } } });
  assert.ok(!out.includes('<img src=x'), 'no raw payload');
  const d = dom(out);
  const imgs = [...d.querySelectorAll('img')];
  assert.ok(imgs.length >= 1);
  for (const img of imgs) assert.equal(img.getAttribute('src'), LOGO);
  assert.ok(d.body.textContent.includes(PAY), 'printed as text');
  // The PDF footer template is HTML too.
  const evil = { ...m, provenance: { ...m.provenance, line: PAY }, meta: { ...m.meta, reportId: `${PAY}${PAY}` } };
  const foot = footerTemplate(evil);
  assert.ok(!foot.includes('<img'), foot);
  assert.match(foot, /class="pageNumber".*class="totalPages"/);
  // A non-image logo is dropped, not printed.
  const svgLogo = render(m, { brand: { logo: { src: 'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+', alt: 'x' } } });
  assert.equal(dom(svgLogo).querySelectorAll('img').length, 0);
});

test('GR-5: no percentage outside MSP text in the client edition; every coverage number has its denominator', () => {
  for (const scenario of ['northwind', 'empty-env', 'mfa-46-of-47']) {
    const st = stateOf({ edition: 'client' }, [{ op: 'narrative', text: 'We are 100% confident.' }]);
    const d = dom(render(build(st, { scenario })));
    // Headlines: cover, executive summary, results and findings (pack scope text in the basis may quote a "0%").
    const ready = !!d.querySelector('.rpt-readybox');   // re-check: a readiness report has no findings or plan sections
    for (const id of ['cover', 'summary', 'results', 'findings', 'recommendations']) {
      const sec = d.querySelector(`#sec-${id}`);
      if (ready && !sec && ['findings', 'recommendations'].includes(id)) continue;
      assert.ok(sec, id);
      const clone = sec.cloneNode(true);
      for (const el of clone.querySelectorAll('[data-origin="msp"]')) el.remove();
      assert.ok(!clone.textContent.includes('%'), `${scenario}: % in ${id}`);
    }
    assert.ok(textOutsideMsp(d).length > 0);
    for (const li of d.querySelectorAll('.rpt-coverage li')) assert.match(li.textContent, /Liongard tests part of \d+ of \d+|Liongard has current evidence for none of the \d+/);
    for (const k of d.querySelectorAll('.rpt-kpi-n')) assert.match(k.textContent, /^\d+( of \d+)?$/);
  }
});

test('AC-07 (HTML): empty and errored evidence never prints PASS or IN PART; headlines read evidenced 0 of Y', () => {
  for (const scenario of ['empty-env', 'all-errored']) {
    const d = dom(render(build(stateOf({ frameworks: ['ce', 'gdpr32', 'cis-ig1', 'pci'] }), { scenario })));
    for (const row of d.querySelectorAll('[data-ctl]')) assert.doesNotMatch(row.textContent, /\bPASS\b|\bIN PART\b/, scenario);
    for (const li of d.querySelectorAll('.rpt-coverage li')) assert.match(li.textContent, /Liongard has current evidence for none of the \d+/);
  }
});

test('a risk-accepted control keeps its FAIL chip next to RISK ACCEPTED (D19); attested never shows a pass', () => {
  const probe = build(stateOf());
  const failing = controlWith(probe, ['fail'], ['ce']);
  const awaiting = controlWith(probe, ['awaiting'], ['ce']);
  const m = build(stateOf({}, [
    { op: 'risk', controlKey: failing.key, approver: 'Jo', reason: 'Budget', until: '2027-03-31' },
    { op: 'attest', controlKey: awaiting.key, who: 'Jo', date: '2026-06-01' },
  ]));
  const d = dom(render(m));
  const risk = d.querySelector(`[data-ctl="${failing.key}"]`);
  const words = [...risk.querySelectorAll('.rpt-chip-w')].map(e => e.textContent);
  assert.deepEqual(words, ['FAIL', 'RISK ACCEPTED']);
  assert.match(risk.textContent, /Still counted as a fail/);
  // Re-check (UI N1): a not-monitored control's full detail (who attested, "not a technical pass") prints once, in
  // "Controls outside Liongard's view"; its control-by-control line carries the chip only.
  const att = d.querySelector(`#sec-outside [data-out="${awaiting.key}"]`);
  assert.deepEqual([...att.querySelectorAll('.rpt-chip-w')].map(e => e.textContent), ['ATTESTED']);
  assert.deepEqual([...d.querySelector(`#sec-controls [data-ctl="${awaiting.key}"]`).querySelectorAll('.rpt-chip-w')].map(e => e.textContent), ['ATTESTED']);
  assert.match(att.textContent, /Not a technical pass/);
  assert.match(att.textContent, /Recorded by Contoso IT/);
});

test('technical edition: names warning on the cover and Appendix C; client edition has no Appendix C', () => {
  const tech = dom(render(build(stateOf({ edition: 'technical' }))));
  assert.match(tech.querySelector('.rpt-cover').textContent, /This file names \d+ people and \d+ devices at Northwind Demo/);
  assert.ok(tech.querySelector('#sec-appendix-technical'));
  const client = dom(render(build(stateOf({ edition: 'client' }))));
  assert.equal(client.querySelector('#sec-appendix-technical'), null);
  // D11 at render level: the synthetic names in the snapshot never reach the client edition.
  const names = new Set();
  for (const c of snap('northwind').checks) for (const i of c.items || []) if (String(i.t).length > 3) names.add(String(i.t));
  for (const s of snap('northwind').sources || []) if (s.name) names.add(s.name);
  const text = render(build(stateOf({ edition: 'client', template: 'auditor' })));
  for (const n of names) assert.ok(!text.includes(esc(n)), `client edition names ${n}`);
});

test('page size and language follow the model: Letter and en-US', () => {
  const st = stateOf({}, [{ op: 'meta', pageSize: 'Letter', language: 'en-US' }]);
  const out = render(build(st));
  const d = dom(out);
  assert.equal(d.documentElement.getAttribute('lang'), 'en-US');
  assert.match(d.documentElement.className, /rpt--Letter/);
  assert.match(out, /@page\{size:letter;margin:0\.6in 0\.55in 0\.7in\}/);
  assert.match(d.body.textContent, /Nov 30, 2026/);
  const a4 = render(build(stateOf()));
  assert.match(a4, /@page\{size:A4;/);
  assert.equal(dom(a4).documentElement.getAttribute('lang'), 'en-GB');
});

test('fonts are embedded as data: URIs (no fetch in the print window, WP0)', () => {
  const out = renderHtml(build(stateOf()), {});
  assert.equal((out.match(/src:url\(data:font\/woff2;base64,/g) || []).length, 5);
  assert.doesNotMatch(out, /url\((?!data:)/);
  assert.ok(out.length < 3e6, 'well under the 3 MB data: URL limit WP0 found, even though WP10 uses a file');
});

test('renderHtml refuses something that is not a report model', () => {
  assert.throws(() => renderHtml({}), /not a report model/);
  assert.throws(() => renderHtml(null), /not a report model/);
});

test('clock: the rendered bytes depend on the model only (same model under another clock reading gives the same HTML)', () => {
  const m = build(stateOf(), { clock: NOW });
  assert.equal(render(m), render(JSON.parse(JSON.stringify(m))));
  assert.ok(loaded.packs.ce);
});

// ---------- FIX-A (v0.1 review) in the HTML ----------
const appendixA = doc => doc.getElementById('sec-appendix-sources');

test('FIX-A A8: Appendix A says "Schedule", not "Health", and the word "Stale" appears nowhere in it', () => {
  for (const edition of ['client', 'technical']) for (const template of ['qbr', 'auditor']) {
    const doc = dom(render(build(stateOf({ edition, template }))));
    const a = appendixA(doc);
    assert.ok(a, `${edition} ${template}: Appendix A`);
    // Live fix L4: the client edition has no schedule column and no upkeep words at all.
    if (edition === 'client') { assert.doesNotMatch(a.textContent, /Schedule|Evidence upkeep|overdue|failing|not scheduled|Stale/i, `${edition} ${template}`); continue; }
    const heads = [...a.querySelectorAll('th[scope="col"]')].map(th => th.textContent);
    assert.ok(heads.includes('Schedule'), `${edition} ${template}: a Schedule column`);
    assert.ok(!heads.includes('Health'), `${edition} ${template}: no Health column`);
    assert.doesNotMatch(a.textContent, /Stale/, `${edition} ${template}: "Stale" (schedule) is gone; STALE is only the 90-day rule`);
    assert.match(a.textContent, /on schedule|overdue|failing|not scheduled/i);
  }
  const { scheduleWord } = require('../src/main/report/render-html');
  assert.deepEqual(['Fresh', 'Due', 'Stale', 'Failing', 'Inactive', 'constructor'].map(h => scheduleWord(h)), ['On schedule', 'Overdue', 'Overdue', 'Failing', 'Not scheduled', 'Not scheduled']);
  assert.equal(scheduleWord('Fresh', 'Not scheduled'), 'Not scheduled');
});

test('FIX-A A9: the basis prints the assessor sentences, and no report says "Ops Portal engine (vendored, unchanged)"', () => {
  const m = build(stateOf({ template: 'auditor' }));
  const htmlOut = render(m);
  const doc = dom(htmlOut);
  const basis = doc.getElementById('sec-basis').textContent;
  for (const t of m.locked.basis.assessor) assert.ok(basis.includes(t), t);
  assert.match(basis, /PASS means only that the conditions Liongard tested were met/);
  assert.match(basis, /Scope not declared by the client\./);
  assert.match(basis, /Liongard Compliance Reports method 2026\.12 \(check engine 0\.7\.1, [0-9a-f]{7}\)/);
  assert.doesNotMatch(htmlOut, /Ops Portal engine|vendored, unchanged/);
  const method = doc.getElementById('sec-appendix-method').textContent;
  assert.match(method, /Strict population/);
  assert.match(method, /0 of 0/);
  assert.match(method, /Attestations and accepted risks last at most 12 months/);
});

test('FIX-A A11: the inspector-freshness check prints only in Appendix A, as "Evidence upkeep (for your team)"', () => {
  for (const edition of ['client', 'technical']) {
    const m = build(stateOf({ edition }));
    const doc = dom(render(m));
    const name = m.locked.checks.evidence.name;
    for (const id of ['sec-findings', 'sec-recommendations', 'sec-summary']) {
      const sec = doc.getElementById(id);
      if (sec) assert.ok(!sec.textContent.includes(name), `${edition}: not in ${id}`);
    }
    assert.doesNotMatch(doc.body.textContent, /Affects: ?No framework control|No framework control in this report/);
    const a = appendixA(doc);
    if (edition === 'client') { assert.doesNotMatch(doc.body.textContent, /Evidence upkeep/); assert.ok(!doc.body.textContent.includes(name)); continue; }   // live fix L4
    assert.match(a.textContent, /Evidence upkeep \(for your team\)/);
    assert.ok(a.textContent.includes(name));
    assert.match(a.textContent, /Inspectors: \d+ /);
    assert.doesNotMatch(a.textContent, /see the findings|launchpoint/i);
  }
});

test('FIX-A A6: the basis names the inspector an AGING or STALE age comes from', () => {
  const s = JSON.parse(JSON.stringify(snap('northwind')));
  // Live fix L1: training's population is KnowBe4's licensed users, so KnowBe4 (not the dark-web scan) is its source.
  for (const src of s.sources) if (src.inspector === 'Dark Web Monitoring' || src.inspector === 'KnowBe4') src.ageDays = 40;
  for (const c of s.checks) if (c.sources && c.sources.tools.some(t => t === 'Dark Web Monitoring' || t === 'KnowBe4')) c.sources.days = 40;
  const m = build(stateOf({ frameworks: ['ce', 'cis-ig1'] }), { snapshot: s });
  assert.equal(m.locked.checks.mfa.ageSource, 'Duo Security', 're-check M5: an evidence source as old as AD is named, never the population source');
  assert.deepEqual(m.locked.checks.mfa.excludedSources, ['Dark Web Monitoring']);
  assert.ok(!m.locked.basis.agingChecks.includes('mfa'), 'the dark-web scan no longer ages MFA');
  const basis = dom(render(m)).getElementById('sec-basis').textContent;
  assert.match(basis, /AGING\): .*\(KnowBe4 last read 40 days ago\)/, 'training is aged by its own source, named');
});

test('FIX-A A4: a control waiting on several statements says how many are recorded', () => {
  const m = build(stateOf({ template: 'auditor' }, [{ op: 'governance', lcc: 'LCC-GV-12', answer: 'yes', who: 'Jo Client', date: '2026-09-01' }]));
  const row = dom(render(m)).querySelector('#sec-outside [data-out="c:GDPR32:33"]');   // re-check N1: the full row is here
  assert.match(row.textContent, /1 of 2 statements recorded \(LCC-GV-03, LCC-GV-12\); every one is needed before this control is attested\./);
  assert.match(row.textContent, /AWAITING ATTESTATION/);
});
