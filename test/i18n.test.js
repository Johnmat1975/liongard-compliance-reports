// i18n foundation (1 Dec 2026; notes docs/build/i18n-foundation.md). Report OUTPUT in any language; the app UI stays
// English. English stays byte-identical (the goldens and every existing test run untouched); these tests cover the
// locale files, the translator, report.language, the pseudo-locale sweep (no hard-coded English left in the output),
// <html lang dir>, the claim linter per language, CSV and the review notice. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const I18N = require('../src/main/report/i18n');
const MODEL = require('../src/main/report/model');
const EDITS = require('../src/main/report/edits');
const LINT = require('../src/main/report/lint');
const CSV = require('../src/main/report/csv');
const { renderHtml, footerTemplate } = require('../src/main/report/render-html');
const { stateOf, snap, loaded, NOW, build, controlWith } = require('./helpers/report-fixture');
const P = require('./helpers/i18n-pseudo');

const DIR = path.join(__dirname, '..', 'src', 'main', 'report', 'i18n');
const en = I18N.load('en');
const kindOf = v => (Array.isArray(v) ? 'list' : v && typeof v === 'object' ? 'plural' : 'text');
const params = v => new Set((Array.isArray(v) ? v : typeof v === 'object' ? Object.values(v) : [v]).flatMap(s => [...String(s).matchAll(/\{([A-Za-z0-9_]+)\}/g)].map(m => m[1])));
const bolds = v => (Array.isArray(v) ? v : typeof v === 'object' ? Object.values(v) : [v]).map(s => (String(s).match(/\*\*/g) || []).length).reduce((a, b) => Math.max(a, b), 0);
const PROFILE = { schema: 1, countries: ['GB'], vertical: 'healthcare', certifications: [] };
const modelIn = (language, o = {}, ops = [], scenario = 'northwind') =>
  MODEL.build(snap(scenario), loaded, PROFILE, stateOf({ frameworks: ['ce', 'gdpr32', 'cis-ig1', 'pci'], language, ...o }, ops), NOW, { msp: { name: 'Contoso IT' }, purpose: 'export' });

// ---------- Locale files ----------
test('every locale file has every key en.json has, of the same kind, with the same parameters and bold marks', () => {
  const files = fs.readdirSync(DIR).filter(f => /^[a-z]{2,3}\.json$/.test(f));
  assert.ok(files.includes('en.json'));
  for (const f of files) {
    const code = f.slice(0, -5);
    const d = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
    const missing = I18N.flatKeys(en).filter(k => !Object.hasOwn(d, k));
    assert.deepEqual(missing, [], `${code} lacks ${missing.length} key(s) en has: ${missing.slice(0, 10).join(', ')}`);
    for (const k of I18N.flatKeys(en)) {
      assert.equal(kindOf(d[k]), kindOf(en[k]), `${code} ${k}: kind`);
      if (k === 'lint.claims') continue;   // regular expressions, per language
      if (kindOf(en[k]) === 'plural') assert.ok(typeof d[k].other === 'string', `${code} ${k}: a plural needs "other"`);
      assert.deepEqual([...params(d[k])].sort(), [...params(en[k])].sort(), `${code} ${k}: parameters`);
      assert.equal(bolds(d[k]), bolds(en[k]), `${code} ${k}: **bold** marks`);
    }
    for (const src of d['lint.claims']) assert.doesNotThrow(() => new RegExp(src, 'giu'), `${code} lint.claims: ${src}`);
  }
});

test('status.json: every translation carries its review state; English is the source', () => {
  const st = JSON.parse(fs.readFileSync(path.join(DIR, 'status.json'), 'utf8'));
  for (const code of I18N.available().filter(c => c !== 'en')) {
    assert.ok(st[code], `${code} has no status entry`);
    assert.equal(typeof st[code].reviewed, 'boolean', `${code} reviewed`);
    if (st[code].reviewed) assert.ok(st[code].reviewer && /^\d{4}-\d{2}-\d{2}$/.test(st[code].date), `${code}: a review names the reviewer and the date`);
  }
  assert.deepEqual(I18N.statusOf('en-GB'), { language: 'en-GB', code: 'en', reviewed: true, reviewer: null, date: null, source: true, machine: false });
  assert.equal(I18N.statusOf('fr').machine, !st.fr || st.fr.reviewed !== true);
});

test('every key the report code asks for exists in en.json (a missing key throws, never prints a key name)', () => {
  const src = ['render-html.js', 'model.js', 'editions.js', 'csv.js', 'lint.js', 'exclusions.js', 'rollup.js', 'recency.js', 'diff.js', 'paper.js']
    .map(f => fs.readFileSync(path.join(DIR, '..', f), 'utf8')).join('\n');
  const used = [...src.matchAll(/(?:\bt|EN\(\)|x\.t|x\.tm|tr)\(\s*'([a-zA-Z][\w.\- ]+)'/g)].map(m => m[1]);
  const missing = [...new Set(used)].filter(k => !Object.hasOwn(en, k));
  assert.deepEqual(missing, []);
  assert.throws(() => I18N.translator('en')('no.such.key'), /no text for "no.such.key"/);
});

// ---------- Translator ----------
test('t(): named parameters, plurals by Intl.PluralRules (one/few/many/other), English fallback for a missing key', () => {
  I18N.register('ru', { 'render.daysAgo': { one: '{count} день назад', few: '{count} дня назад', many: '{count} дней назад', other: '{count} дня назад' } }, { reviewed: false });
  try {
    const t = I18N.translator('ru');
    assert.equal(t('render.daysAgo', { count: 1 }), '1 день назад');
    assert.equal(t('render.daysAgo', { count: 3 }), '3 дня назад');
    assert.equal(t('render.daysAgo', { count: 5 }), '5 дней назад');
    assert.equal(t('render.daysAgo', { count: 21 }), '21 день назад');
    assert.equal(t('render.recordedBy', { who: 'Contoso IT' }), 'Recorded by Contoso IT', 'missing in ru: English');
    const e = I18N.translator('en-GB');
    assert.equal(e('render.daysAgo', { count: 1 }), '1 day ago');
    assert.equal(e('render.daysAgo', { count: 0 }), '0 days ago');
    assert.equal(e('render.fromTo', { from: 'a', to: 'b' }), 'a to b');
  } finally { I18N.unregister('ru'); }
});

test('dates and numbers go through Intl for the report locale, in UTC from the ISO string (AC-25: no clock read)', () => {
  assert.equal(I18N.translator('en-GB').date('2026-11-30T23:59:00.000Z'), '30 Nov 2026');
  assert.equal(I18N.translator('en-US').date('2026-01-05'), 'Jan 5, 2026');
  assert.equal(I18N.translator('en').num(1234), '1234', 'English numbers print as before');
  I18N.register('ja', {}, null); I18N.register('de', {}, null); I18N.register('ar', {}, null);
  try {
    assert.equal(I18N.translator('ja').date('2026-11-30T23:59:00.000Z'), '2026年11月30日');
    assert.equal(I18N.translator('de').date('2026-03-01'), '1. März 2026');
    assert.equal(I18N.translator('de').num(1234.5), '1.234,5');
    assert.match(I18N.translator('ar').date('2026-11-30'), /2026/, 'Arabic dates and numbers use Latin digits (documented)');
    assert.equal(I18N.translator('ar').num(47), '47');
  } finally { ['ja', 'de', 'ar'].forEach(I18N.unregister); }
});

test('t.src prints another module\'s English sentence in the report language; unknown text is left alone', () => {
  P.registerPseudo('xx');
  try {
    const t = I18N.translator('xx');
    assert.equal(t.src('not every device could be read'), P.wrap(`not every ${P.wrap('device')} could be read`));
    assert.equal(t.src('2 accounts excluded by your IT provider'), P.wrap(`2 accounts excluded by ${P.wrap('your IT provider')}`));
    assert.equal(t.src('An engine sentence of its own.'), 'An engine sentence of its own.');
    assert.equal(I18N.translator('en').src('not every device could be read'), 'not every device could be read');
  } finally { I18N.unregister('xx'); }
});

// ---------- report.language ----------
test('report.language: validated against the locale files, carried into model.meta.language and the view status', () => {
  const st = stateOf({ frameworks: ['ce'] });
  const env = { clock: NOW, author: 'Pat', loaded, newId: () => 'blk-1' };
  for (const ok of ['en', 'en-GB', 'en-US']) assert.equal(EDITS.apply(st, { op: 'meta', language: ok }, env).draft.language, ok);
  for (const bad of ['zz', 'qq', 'english', 'en_GB', 'EN', 7, '']) assert.throws(() => EDITS.apply(st, { op: 'meta', language: bad }, env), /Report language must be one of/, String(bad));
  P.registerPseudo('xx');
  try {
    assert.ok(I18N.languages().includes('xx'));
    const d = EDITS.apply(st, { op: 'meta', language: 'xx-GB' }, env).draft;
    assert.equal(d.language, 'xx-GB');
    const m = build({ ...st, draft: d });
    assert.equal(m.meta.language, 'xx-GB');
    const v = I18N.viewStatus(d.language);
    assert.deepEqual([v.languageStatus.code, v.languageStatus.reviewed, v.languageStatus.machine], ['xx', false, true]);
    assert.ok(v.languages.some(l => l.code === 'xx' && l.machine) && v.languages[0].code === 'en');
  } finally { I18N.unregister('xx'); }
  assert.equal(build(stateOf({ frameworks: ['ce'], language: 'en' })).meta.language, 'en');
});

test('an English report is the same whichever English tag it carries, apart from <html lang> and US dates', () => {
  const html = lang => renderHtml(modelIn(lang), { fonts: false });
  assert.equal(html('en'), html('en-GB'));
  assert.match(html('en-GB'), /<html lang="en-GB" class="rpt--A4">/, 'no dir attribute on an English document');
  assert.equal(html('en-US').replace(/lang="en-US"/, 'lang="en-GB"').replace(/(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{1,2}), (\d{4})/g, '$2 $1 $3'), html('en-GB'));
});

// ---------- The pseudo-locale sweep ----------
// Every en.json string wrapped in ⟦…⟧. Whatever English is left once the wrapped text, the data (names, IDs, dates,
// inspector and tool names, the engine's own evidence sentences) and the framework's own English are taken out was
// hard-coded: the test names it.
const MSP_OPS = probe => {
  const fail = controlWith(probe, ['fail'], ['ce']);
  const awaiting = controlWith(probe, ['awaiting'], ['ce']);
  const partial = controlWith(probe, ['fail'], ['cis-ig1']);
  const grp = probe.locked.controls[controlWith(probe, ['pass', 'fail'], ['pci']).key].group;
  return [
    { op: 'meta', period: 'Q4 review', classification: 'Restricted' },
    { op: 'narrative', text: 'Narrative text from the MSP.' },
    { op: 'commentary', controlKey: fail.key, text: 'Commentary text from the MSP.' },
    { op: 'finding', finding: { title: 'Shared admin', severity: 'high', description: 'Finding description.', recommendation: 'Finding advice.', owner: 'IT lead', due: '2027-01-31', controls: [fail.key] } },
    { op: 'finding', finding: { title: 'Closed item', severity: 'low', description: 'Closed description.', recommendation: '', owner: '', due: '2027-01-31', controls: [fail.key], status: 'closed' } },
    { op: 'recommendation', recommendation: { title: 'Enforce MFA', text: 'Recommendation text.', priority: 'P1', effort: 'S', quarter: 'Q1 2027', owner: 'Contoso IT', price: '£450', checks: ['privMfa'], retestOn: '2027-02-01', resources: 'Resource text.', delivery: 'external' } },
    { op: 'recommendation', recommendation: { title: 'Untied', text: 'Untied text.', priority: 'P3', effort: 'L', quarter: 'Q2 2027', owner: 'Client team', price: '£1', checks: [], delivery: 'internal' } },
    { op: 'attest', controlKey: awaiting.key, who: 'Jo Lindqvist', role: 'Operations Director', document: 'Scope v2', date: '2026-10-15' },
    { op: 'risk', controlKey: partial.key, approver: 'Jo Lindqvist', reason: 'Legacy PC', until: '2026-12-15', compensating: 'Isolated VLAN' },
    { op: 'governance', lcc: 'LCC-GV-03', answer: 'yes', who: 'Jo Lindqvist', role: 'Operations Director', document: 'IR plan', date: '2026-09-01' },
    { op: 'hideGroup', packId: 'pci', group: grp, reason: 'Hidden reason.' },
    { op: 'signoff', preparedBy: { name: 'Pat Preparer', role: 'vCIO' }, reviewedBy: { name: 'Rae Reviewer', role: 'Head of Security' }, clientAck: [{ name: 'Jo Lindqvist', role: 'Operations Director' }] },
  ];
};
const MSP_TEXT = ['Q4 review', 'Restricted', 'Narrative text from the MSP.', 'Commentary text from the MSP.', 'Shared admin', 'Finding description.', 'Finding advice.', 'IT lead', 'Closed item', 'Closed description.',
  'Enforce MFA', 'Recommendation text.', 'Contoso IT', 'Resource text.', 'Untied', 'Untied text.', 'Client team', 'Jo Lindqvist', 'Operations Director', 'Scope v2', 'Legacy PC', 'Isolated VLAN', 'IR plan',
  'Hidden reason.', 'Pat Preparer', 'vCIO', 'Rae Reviewer', 'Head of Security', 'Northwind Demo', 'GB', 'Not relevant here.', 'Fixed a typo', 'Q1 2027', 'Q2 2027', 'P1', 'P2', 'P3', 'lgadmin', 'svc-sync'];

function sweep(models) {
  const left = new Map();
  for (const [name, m] of models) {
    const text = [P.textOf(renderHtml(m, { fonts: false })), P.textOf(footerTemplate(m)), P.csvText(CSV.gapCsv(m)), P.csvText(CSV.remediationCsv(m))].join(P.SEP);
    for (const l of P.leftovers(text, P.allowedOf(m, MSP_TEXT))) if (!left.has(l.left.join(' '))) left.set(l.left.join(' '), `${name}: ${l.text}`);
  }
  return [...left].map(([k, v]) => `[${k}] ${v}`);
}

test('pseudo-locale: no hard-coded English is left in the HTML, PDF footer or CSVs (scenarios x frameworks x editions)', () => {
  P.registerPseudo('xx');
  try {
    const models = [];
    for (const scenario of ['northwind', 'stale-91d', 'empty-env', 'mfa-46-of-47', 'backup-2019', 'all-errored']) {
      for (const fws of [['ce', 'gdpr32', 'cis-ig1', 'pci'], ['ce-plus', 'hipaa', 'ins', 'csf'], ['nis2', 'dora', 'gdpr32', 'popia'], ['e8', 'iso']]) {
        for (const [template, edition] of [['qbr', 'client'], ['auditor', 'technical']]) {
          models.push([`${scenario}/${fws[0]}/${template}/${edition}`, modelIn('xx', { frameworks: fws, primary: fws[0], template, edition }, [], scenario)]);
        }
      }
    }
    assert.deepEqual(sweep(models), []);
  } finally { I18N.unregister('xx'); }
});

test('pseudo-locale: the MSP layer, a prior version (What changed), an issued correction and MFA exclusions', () => {
  P.registerPseudo('xx');
  try {
    const models = [];
    for (const [template, edition] of [['qbr', 'client'], ['auditor', 'technical']]) {
      const o = { template, edition, frameworks: ['ce', 'gdpr32', 'cis-ig1', 'pci'], language: 'xx', recommended: ['ce', 'gdpr32', 'cis-ig1', 'pci', 'iso', 'hipaa'], reasons: { iso: 'Not relevant here.', hipaa: 'Also relevant, available on request.' } };
      const st = stateOf(o, MSP_OPS(build(stateOf({ template, edition, frameworks: o.frameworks }))));
      models.push([`msp/${edition}`, build(st, { purpose: 'export' })]);
      const issued = build({ ...st, draft: { ...st.draft, state: 'issued' } }, { scenario: 'stale-91d', purpose: 'export' });
      const st2 = { ...st, draft: { ...st.draft, prior: { reportId: st.draft.id, version: 1, issuedAt: NOW }, version: 2, supersedes: { version: 1, reason: 'Fixed a typo' }, sections: st.draft.sections.map(x => (x.id === 'changes' ? { ...x, on: true } : x)) } };
      const prior = build(st2, { prior: issued, purpose: 'preview' });
      assert.ok(prior.sections.find(s => s.id === 'changes').on, 'What changed is on');
      models.push([`prior/${edition}`, prior]);
      const d = JSON.parse(JSON.stringify(snap('northwind')));
      const k = key => d.checks.find(c => c.key === key);
      Object.assign(k('privMfa'), { status: 'fail', pop: { inScope: 20, evaluated: 9, passing: 0, unit: 'accounts with admin rights', noData: 11 }, items: ['lgadmin', 'svc-sync', 'Pam'].map(t => ({ kind: 'Admin', t, d: 'x' })) });
      Object.assign(k('mfa'), { status: 'fail', pop: { inScope: 29, evaluated: 18, passing: 17, unit: 'people', noData: 11 }, items: ['lgadmin', 'Pam'].map(t => ({ kind: 'User', t, d: 'x' })) });
      models.push([`excl/${edition}`, build({ ...st, exclusions: [{ name: 'lgadmin', reason: 'msp' }, { name: 'svc-sync', reason: 'service' }, { name: 'ghost', reason: 'service' }] }, { snapshot: d, purpose: 'export' })]);
    }
    const prior = models.find(([n]) => n === 'prior/client')[1];
    assert.ok(Object.values(prior.sections.find(s => s.id === 'changes').buckets).some(b => b.length), 'the change set has rows');
    assert.deepEqual(sweep(models), []);
  } finally { I18N.unregister('xx'); }
});

test('pseudo-locale: status words print translated with the same glyph, class and meaning; the model keeps the English word', () => {
  P.registerPseudo('xx');
  try {
    const m = modelIn('xx');
    const html = renderHtml(m, { fonts: false });
    assert.match(html, /<span class="rpt-chip rpt-chip--fail[^"]*"><svg[^>]*>[\s\S]*?<\/svg><span class="rpt-chip-w">⟦FAIL⟧<\/span>/);
    assert.match(html, /<span class="rpt-chip rpt-chip--pass[^"]*"><svg[^>]*>[\s\S]*?<\/svg><span class="rpt-chip-w">⟦PASS⟧<\/span>/);
    assert.ok(!/<span class="rpt-chip-w">(PASS|FAIL|IN PART|NO EVIDENCE)<\/span>/.test(html), 'no untranslated chip');
    const words = Object.values(m.locked.controls).map(c => c.word);
    assert.deepEqual(words, Object.values(modelIn('en-GB').locked.controls).map(c => c.word), 'same words in every language');
    assert.deepEqual(m.locked.facts, modelIn('en-GB').locked.facts, 'same facts in every language (GR-1)');
    // The not-a-certification and the not-an-official-form lines are present, translated (G5 and the honesty invariants).
    assert.ok(html.includes(P.wrap('Not a certification.')));
    for (const f of m.locked.frameworks) if (f.report && f.report.notOfficial) assert.ok(html.split(f.report.notOfficial).length - 1 >= 2, `${f.id} notOfficial printed twice`);
  } finally { I18N.unregister('xx'); }
});

// ---------- <html lang dir>, the review notice, the framework-English line ----------
test('<html lang dir>: rtl for ar, he, fa and ur; ltr otherwise; English unchanged', () => {
  for (const code of ['ar', 'he', 'fa', 'ur', 'ja', 'th']) I18N.register(code, {}, { reviewed: false });
  try {
    for (const [lang, dir] of [['ar', 'rtl'], ['he', 'rtl'], ['fa', 'rtl'], ['ur', 'rtl'], ['ja', 'ltr'], ['th', 'ltr']]) {
      const html = renderHtml(modelIn(lang), { fonts: false });
      assert.match(html, new RegExp(`<html lang="${lang}" dir="${dir}" class="rpt--A4">`), lang);
      assert.match(footerTemplate(modelIn(lang)), new RegExp(`direction:${dir};`), `${lang} footer`);
    }
  } finally { ['ar', 'he', 'fa', 'ur', 'ja', 'th'].forEach(I18N.unregister); }
  assert.ok(!/ dir=/.test(renderHtml(modelIn('en-GB'), { fonts: false }).slice(0, 200)));
});

test('About this report: an unreviewed language says "machine-translated, not yet reviewed" in that language and English, plus the framework-English line', () => {
  P.registerPseudo('xx', { reviewed: false, reviewer: null, date: null });
  try {
    const basis = h => h.slice(h.indexOf('id="sec-basis"'), h.indexOf('</section>', h.indexOf('id="sec-basis"')));
    const b = basis(renderHtml(modelIn('xx'), { fonts: false }));
    assert.ok(b.includes(P.wrap(en['render.lang.machineLabel'])) && b.includes(P.wrap(en['render.lang.machine'])));
    assert.ok(b.includes(`<span lang="en" dir="ltr">${en['render.lang.machineLabel']} ${en['render.lang.machine']}</span>`));
    assert.ok(b.includes(P.wrap(en['render.lang.frameworkEnglish'].replace(/'/g, '&#39;'))));
    I18N.register('xx', P.pseudoDict(), { reviewed: true, reviewer: 'A Native Speaker', date: '2026-12-01' });
    const r = basis(renderHtml(modelIn('xx'), { fonts: false }));
    assert.ok(!r.includes('rpt-langnote'), 'a reviewed language prints no machine notice');
    assert.ok(r.includes('rpt-fwenglish'), 'the framework-English line stays');
  } finally { I18N.unregister('xx'); }
  const e = renderHtml(modelIn('en-GB'), { fonts: false });
  assert.ok(!e.includes('rpt-langnote') && !e.includes('rpt-fwenglish'), 'English prints neither');
});

// ---------- Linter ----------
test('lint: the MSP text is checked against the report language\'s claim phrases and English', () => {
  I18N.register('fr', { 'lint.claims': ['\\bconformes?\\b', 'certifié(?:e|s|es)?', 'Déclaration d\'applicabilité'] }, { reviewed: false });
  I18N.register('ja', { 'lint.claims': ['準拠', '認証取得'] }, { reviewed: false });
  try {
    const ops = [{ op: 'narrative', text: 'Le client est conforme et certifié. It is fully compliant. 当社は準拠しています。認証取得済み。' }];
    const terms = lang => LINT.lint(build(stateOf({ frameworks: ['ce'], language: lang }, ops)), []).warnings.filter(w => w.code === 'assurance').map(w => w.term).sort();
    assert.deepEqual(terms('fr'), ['certifié', 'conforme', 'fully compliant'].sort());
    assert.deepEqual(terms('ja'), ['fully compliant', '準拠', '認証取得'].sort());
    assert.deepEqual(terms('en-GB'), ['fully compliant']);
    assert.match(LINT.lint(build(stateOf({ frameworks: ['ce'], language: 'fr' }, ops)), []).warnings[0].message, /reads as an assurance claim/, 'messages stay English (app UI)');
  } finally { I18N.unregister('fr'); I18N.unregister('ja'); }
});

// ---------- CSV ----------
test('CSV: UTF-8 with a BOM, headers in the report language, the same machine column order in every language', () => {
  P.registerPseudo('xx');
  try {
    const x = modelIn('xx'), e = modelIn('en-GB');
    for (const [fn, cols] of [[CSV.gapCsv, CSV.GAP_COLS], [CSV.remediationCsv, CSV.REMEDIATION_COLS]]) {
      const a = fn(x), b = fn(e);
      assert.ok(a.startsWith('﻿') && b.startsWith('﻿'));
      const ha = P.csvText(a.split('\r\n')[0]).split(P.SEP), hb = P.csvText(b.split('\r\n')[0]).split(P.SEP);
      assert.equal(ha.length, hb.length);
      cols.forEach((id, i) => { assert.equal(hb[i], en[`csv.col.${id}`]); assert.equal(ha[i], P.wrap(en[`csv.col.${id}`])); });
      assert.equal(a.split('\r\n').length, b.split('\r\n').length, 'same rows');
    }
  } finally { I18N.unregister('xx'); }
});

// ---------- Any script in MSP-entered text ----------
test('client and MSP text in any script prints as written, escaped, in an English report', () => {
  const names = ['株式会社ノースウィンド', 'شركة نورثويند', 'נורת׳וינד בע״מ', 'บริษัท นอร์ธวินด์', 'ООО «Нортвинд»', 'नॉर्थविंड प्राइवेट लिमिटेड'];
  for (const n of names) {
    const m = build(stateOf({ frameworks: ['ce'], clientName: n }, [{ op: 'narrative', text: `${n} <b>x</b>` }]));
    const h = renderHtml(m, { fonts: false });
    assert.ok(h.includes(`<p class="rpt-client">${n}</p>`), n);
    assert.ok(h.includes(`${n} &lt;b&gt;x&lt;/b&gt;`), `${n} escaped`);
    assert.ok(CSV.gapCsv(m).includes(n));
  }
});

test('report.css: logical properties only (RTL mirrors, LTR unchanged) and a font stack for every common script', () => {
  const css = fs.readFileSync(path.join(DIR, '..', 'report.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/(?:margin|padding|border)-(?:left|right)\s*:|(?:^|[;{\s])(?:left|right)\s*:|text-align\s*:\s*(?:left|right)/m.test(css), 'no physical left/right');
  const stack = /--r-f:([^;]+);/.exec(css)[1];
  for (const f of ['"Lato"', '"Hiragino Sans"', '"PingFang SC"', '"Geeza Pro"', '"Arial Hebrew"', 'Thonburi', '"Kohinoor Devanagari"', '"Yu Gothic"', '"Microsoft YaHei"', '"Malgun Gothic"', '"Segoe UI"', '"Leelawadee UI"', '"Nirmala UI"']) assert.ok(stack.includes(f), f);
  assert.ok(stack.startsWith('"Lato",Arial'), 'Latin text keeps Lato, then Arial');
  for (const l of ['ja', 'zh-Hans', 'zh-Hant', 'ko', 'ar', 'he', 'th', 'hi']) assert.ok(css.includes(`:root:lang(${l})`), `:lang(${l})`);
});

// ---------- IPC (additive): the views carry the language's review state ----------
test('IPC: report:create/save/open and report:preview carry languageStatus; report:save sets report.language', () => {
  const { tempDir, fakeSafeStorage } = require('./helpers/fake-electron');
  const { createStore } = require('../src/main/store');
  const { createJobs } = require('../src/main/ipc/conn');
  const D = require('../src/main/ipc/data');
  const R = require('../src/main/ipc/report');
  const X = require('../src/main/ipc/export');
  const SNAP = require('../src/main/report/snapshot');
  const { snapshotOf } = require('./helpers/scenarios');
  const ctx = {
    store: createStore(tempDir()), safeStorage: fakeSafeStorage(), settings: () => ({ instance: 'synth', env: { ID: 9001, Name: 'Northwind Demo' } }), saveSettings: p => p,
    now: () => new Date(NOW), jobs: createJobs({ tickMs: 5 }), packs: () => loaded, brand: () => ({ name: 'Contoso IT' }), on: () => {}, emit: async () => {},
  };
  D.setup(ctx);
  SNAP.save(ctx.store, snapshotOf('northwind', { now: NOW, loaded }));
  P.registerPseudo('xx');
  try {
    const v = R.handlers.create({ frameworks: ['ce'] }, ctx);
    assert.equal(v.languageStatus.code, 'en');
    assert.equal(v.languageStatus.reviewed, true);
    assert.ok(v.languages.some(l => l.code === 'xx' && l.machine === true && l.name));
    const s = R.handlers.save({ reportId: v.draft.id, ops: [{ op: 'meta', language: 'xx' }] }, ctx);
    assert.equal(s.draft.language, 'xx');
    assert.equal(s.model.meta.language, 'xx');
    assert.deepEqual([s.languageStatus.code, s.languageStatus.machine], ['xx', true]);
    assert.throws(() => R.handlers.save({ reportId: v.draft.id, ops: [{ op: 'meta', language: 'zz' }] }, ctx), /Report language must be one of/);
    const o = R.handlers.open({ reportId: v.draft.id }, ctx);
    assert.equal(o.languageStatus.code, 'xx');
    const pv = X.handlers.preview({ reportId: v.draft.id }, ctx);
    assert.equal(pv.languageStatus.code, 'xx');
    assert.match(pv.html, /<html lang="xx" dir="ltr"/);
  } finally { I18N.unregister('xx'); }
});
