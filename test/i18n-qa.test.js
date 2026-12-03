// i18n-qa (2 Dec 2026; notes docs/build/i18n-qa.md). The fixes the 9-language QA pass made, held in place: official
// EUR-Lex text where it exists, the governance questions, unit and row nouns and "Not an official <form>" lines in the
// report language, right-to-left isolation of IDs, dates and Latin runs, the Japanese full stop, and an English report
// that is unchanged by all of it. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const I18N = require('../src/main/report/i18n');
const LINT = require('../src/main/report/lint');
const { renderHtml, footerTemplate } = require('../src/main/report/render-html');
const { stateOf, build } = require('./helpers/report-fixture');

const DIR = path.join(__dirname, '..', 'src', 'main', 'report', 'i18n');
const load = code => JSON.parse(fs.readFileSync(path.join(DIR, `${code}.json`), 'utf8'));
const official = code => JSON.parse(fs.readFileSync(path.join(DIR, 'frameworks', `${code}.json`), 'utf8'));
const EU = ['nis2', 'dora', 'gdpr32'];
const report = (language, frameworks = EU, extra = {}) => build(stateOf({ frameworks, primary: frameworks[0], language, ...extra }));
const body = html => html.replace(/<style>[\s\S]*?<\/style>/, '');
// Must-fix report-content: a row Liongard does not monitor carries class="rpt-out" after data-ctl.
const rowOf = (html, key) => { const m = new RegExp(`<tr data-ctl="${key.replace(/[()]/g, '\\$&')}"[^>]*>([\\s\\S]*?)</tr>`).exec(html); return m ? m[1] : ''; };

test('official EU text: a control with an official name in the report language prints it (fr, de, es, nl, it, pt)', () => {
  for (const code of ['fr', 'de', 'es', 'nl', 'it', 'pt']) {
    const j = official(code);
    const rows = (j.nis2 || j.packs.nis2).rows;
    const html = renderHtml(report(code), { fonts: false });
    const row = rowOf(html, 'c:NIS2:21(2)(a)');
    assert.ok(row.includes(rows['21(2)(a)'].name.replace(/'/g, '&#39;').replace(/"/g, '&quot;')) || row.includes(rows['21(2)(a)'].name), `${code}: official NIS2 21(2)(a) name`);
    assert.ok(!row.includes('Policies on risk analysis and information system security'), `${code}: not the pack English`);
    assert.ok(html.includes(load(code)['render.lang.frameworkOfficial'].split('{frameworks}')[1].slice(0, 30)), `${code}: the official-text line on About this report`);
  }
});

test('official EU text: none for ja and ar; a set with no EU framework keeps the framework-English line', () => {
  for (const code of ['ja', 'ar']) {
    const html = renderHtml(report(code), { fonts: false });
    assert.ok(html.includes('Policies on risk analysis and information system security'), `${code}: pack English`);
    assert.ok(html.includes(load(code)['render.lang.frameworkEnglish']), `${code}: framework-English line`);
  }
  const html = renderHtml(report('fr', ['ce']), { fonts: false });
  assert.ok(html.includes(load('fr')['render.lang.frameworkEnglish']));
});

test('governance questions, unit and row nouns print in the report language; English keeps the pack words', () => {
  const fr = load('fr');
  const m = report('fr', ['ce-plus', 'gdpr32', 'cis-ig1', 'iso'], { template: 'auditor', edition: 'technical' });
  const html = body(renderHtml(m, { fonts: false }));
  for (const g of (m.sections.find(s => s.id === 'needs') || { governance: [] }).governance || []) {
    assert.ok(html.includes(fr[`lcc.${g.lcc}.name`].replace(/’/g, '’')), `${g.lcc} in French`);
    assert.ok(!html.includes(`<td>${g.name}`), `${g.lcc} not in English`);
  }
  assert.ok(html.includes(`${fr['render.basis.countedIn']}</dt><dd>${fr['unit.requirements and CE+ test cases'].other}`), 'unit noun on About this report');
  const en = body(renderHtml(report('en-GB', ['nis2']), { fonts: false }));
  assert.ok(en.includes('>Measure<'), 'English keeps the pack row noun');
  const de = body(renderHtml(report('de', ['nis2']), { fonts: false }));
  assert.ok(de.includes('>Maßnahme<') && !/\d+ measures\b/.test(de), 'German row noun and unit');
});

test('"Not an official <form>": translated on the cover and in the pack box, with the English original in the box', () => {
  for (const code of ['fr', 'de', 'ja', 'ar']) {
    const d = load(code);
    const m = report(code);
    const html = body(renderHtml(m, { fonts: false })).replace(/[⁦-⁩]/g, '');
    for (const f of m.locked.frameworks) {
      const tr = d[`pack.${f.id}.notOfficial`];
      const n = html.split(tr.replace(/'/g, '&#39;')).length - 1 || html.split(tr).length - 1;
      assert.ok(n >= 2, `${code} ${f.id}: translation on the cover and in the box (${n})`);
      assert.ok(html.includes(`<span class="rpt-notofficial-en" lang="en" dir="ltr">${f.report.notOfficial.replace(/’/g, '’')}</span>`), `${code} ${f.id}: English original`);
    }
  }
  const en = renderHtml(report('en-GB'), { fonts: false });
  assert.ok(!en.includes('rpt-notofficial-en"'), 'English prints the pack line alone');
});

test('RTL: IDs, ISO dates and Latin runs are isolated (LRI…PDI); LTR documents and English never get an isolate', () => {
  const m = report('ar');
  const html = body(renderHtml(m, { fonts: false }));
  assert.ok(html.includes('⁦21(2)(a)⁩'), 'control ID isolated');
  assert.match(footerTemplate(m), /⁦2026-11-\d\d–2026-11-\d\d⁩/, 'footer date range isolated');
  assert.ok(!/<[^>]*[⁦⁩][^>]*>/.test(html), 'never inside a tag or attribute');
  assert.ok(html.includes(`<span lang="en" dir="ltr">${load('en')['render.lang.machineLabel']}`), 'text already marked dir="ltr" untouched');
  for (const code of ['en-GB', 'en-US', 'fr', 'ja', 'de']) {
    const h = renderHtml(report(code), { fonts: false });
    assert.ok(!/[⁦-⁩]/.test(h + footerTemplate(report(code))), `${code}: no isolate`);
  }
});

test('Japanese: the renderer\'s own full stops are 。 and the count sentence does not trip the ja claim list', () => {
  const m = report('ja', ['ce-plus', 'gdpr32', 'cis-ig1', 'iso'], { template: 'auditor', edition: 'technical' });
  const html = body(renderHtml(m, { fonts: false }));
  assert.ok(!/[぀-ヿ一-鿿]\. /.test(html), 'no ". " after Japanese text');
  const pats = LINT.languagePatterns(m);
  const line = I18N.translator('ja')('editions.count.meet', { unit: '利用者', evaluated: 18, passing: 14 });
  for (const re of pats) { re.lastIndex = 0; assert.ok(!re.test(line), `ja count sentence vs ${re.source.slice(0, 30)}`); }
  const nl = I18N.translator('nl')('editions.count.meet', { unit: 'firewalls', evaluated: 13, passing: 10 });
  for (const re of LINT.languagePatterns(report('nl'))) { re.lastIndex = 0; assert.ok(!re.test(nl), `nl count sentence vs ${re.source.slice(0, 30)}`); }
});

test('ar claim list: "جهة منح الشهادة" (the Certification Body) is a noun, not a claim; a granted certificate still is', () => {
  const pats = LINT.languagePatterns(report('ar'));
  const hits = s => pats.some(re => { re.lastIndex = 0; return re.test(s); });
  assert.equal(hits('قبل اختبار جهة منح الشهادة'), false);
  assert.equal(hits('مُنحت الشركة الشهادة'), true);
});

test('every locale has the i18n-qa keys (governance questions, units, row nouns, notOfficial, official-text line)', () => {
  const en = load('en');
  const keys = Object.keys(en).filter(k => /^(lcc\.|noun\.|pack\.)|^unit\.(measures|questions)|^render\.lang\.frameworkOfficial$/.test(k));
  assert.ok(keys.length >= 16 + 12 + 13 + 3);
  // Words that are the same in the language (fr Article, Question, Section; es Control) may equal the English.
  const SAME = { fr: ['noun.Article', 'noun.Question', 'noun.Section', 'unit.questions'], es: ['noun.Control'] };
  for (const code of I18N.available().filter(c => c !== 'en')) {
    const d = load(code);
    for (const k of keys) assert.ok(Object.hasOwn(d, k) && (JSON.stringify(d[k]) !== JSON.stringify(en[k]) || (SAME[code] || []).includes(k)), `${code}: ${k} translated`);
  }
});
