// i18n — translate-ar (1 Dec 2026; notes docs/build/i18n-translate-ar.md). The Modern Standard Arabic locale file: every
// key en.json has, the same parameters, plural kind and **bold** marks, no empty strings, distinct status words, its
// review state, an RTL report, and its own claim phrases. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const I18N = require('../src/main/report/i18n');
const LINT = require('../src/main/report/lint');
const CSV = require('../src/main/report/csv');
const { renderHtml, footerTemplate } = require('../src/main/report/render-html');
const { stateOf, build } = require('./helpers/report-fixture');

const DIR = path.join(__dirname, '..', 'src', 'main', 'report', 'i18n');
const en = JSON.parse(fs.readFileSync(path.join(DIR, 'en.json'), 'utf8'));
const ar = JSON.parse(fs.readFileSync(path.join(DIR, 'ar.json'), 'utf8'));
const KEYS = Object.keys(en).filter(k => !k.startsWith('_'));
const kindOf = v => (Array.isArray(v) ? 'list' : v && typeof v === 'object' ? 'plural' : 'text');
const strings = v => (Array.isArray(v) ? v : typeof v === 'object' ? Object.values(v) : [v]).map(String);
const paramsOf = s => [...new Set([...String(s).matchAll(/\{([A-Za-z0-9_]+)\}/g)].map(m => m[1]))].sort();
const params = v => [...new Set(strings(v).flatMap(paramsOf))].sort();
const bolds = v => strings(v).map(s => (s.match(/\*\*/g) || []).length).reduce((a, b) => Math.max(a, b), 0);
const AR_FORMS = ['zero', 'one', 'two', 'few', 'many', 'other'];

test('ar.json: every key en.json has, nothing extra, same kind, every placeholder and **bold** mark, no empty strings', () => {
  assert.deepEqual(KEYS.filter(k => !Object.hasOwn(ar, k)), [], 'missing keys');
  assert.deepEqual(Object.keys(ar).filter(k => !k.startsWith('_') && !Object.hasOwn(en, k)), [], 'keys en.json does not have');
  for (const k of KEYS) {
    assert.equal(kindOf(ar[k]), kindOf(en[k]), `${k}: kind`);
    if (k === 'lint.claims') continue;
    assert.deepEqual(params(ar[k]), params(en[k]), `${k}: placeholders`);
    assert.equal(bolds(ar[k]), bolds(en[k]), `${k}: bold marks`);
    if (kindOf(en[k]) === 'list') assert.equal(ar[k].length, en[k].length, `${k}: list length`);
    if (kindOf(en[k]) === 'plural') {
      assert.equal(typeof ar[k].other, 'string', `${k}: "other"`);
      for (const [form, s] of Object.entries(ar[k])) {
        assert.ok(AR_FORMS.includes(form), `${k}: "${form}" is not an Arabic CLDR category`);
        const want = paramsOf(en[k].other);
        // Arabic states 1 and 2 with the noun itself (singular + واحد, or the dual), never with a numeral: CLDR "one" is
        // only n = 1 and "two" only n = 2, so dropping {count} there cannot change the number. Nothing else may drop.
        const may = (form === 'one' || form === 'two') ? want.filter(p => p !== 'count') : want;
        const got = paramsOf(s);
        assert.ok(may.every(p => got.includes(p)) && got.every(p => want.includes(p)), `${k}.${form}: placeholders ${got} vs ${want}`);
        if (form === 'one' && want.includes('count') && !got.includes('count')) {
          assert.match(s, /واحد/, `${k}.one states "one" in words`);
        }
      }
    }
    strings(ar[k]).forEach((s, i) => assert.ok(s.trim() !== '' || strings(en[k])[i] === '', `${k}: empty`));
  }
  assert.ok(ar['lint.claims'].length >= 20, 'Arabic claim phrases');
  for (const src of ar['lint.claims']) {
    assert.doesNotThrow(() => new RegExp(src, 'giu'), src);
    assert.ok(!src.includes('\\b'), `no \\b (ASCII-only under /u): ${src}`);
  }
});

test('ar plurals: the exact count in every form (1, the dual, 3-10, 11-99, 100+, 0)', () => {
  const t = I18N.translator('ar');
  assert.match(t('editions.risk.mfa', { count: 1 }), /^شخص واحد /);
  assert.match(t('editions.risk.mfa', { count: 2 }), /^شخصان /);
  for (const n of [0, 3, 10, 11, 99, 100, 101]) assert.ok(t('editions.risk.mfa', { count: n }).startsWith(`${n} `), String(n));
  assert.match(t('render.daysAgo', { count: 2 }), /يومين/);
  assert.match(t('render.daysAgo', { count: 45 }), /^منذ 45 يومًا$/);
  assert.equal(t.num(1234), '1,234', 'Latin digits (match control IDs and evidence)');
});

test('ar status words: one each, distinct, not empty, no Latin letters, exact meaning', () => {
  const words = Object.keys(en).filter(k => k.startsWith('status.'));
  const vals = words.map(k => ar[k]);
  assert.equal(new Set(vals).size, vals.length, 'distinct status words');
  for (const v of vals) assert.ok(v && !/[A-Za-z]/.test(v), v);
  const t = I18N.translator('ar');
  assert.equal(t.status('PASS'), 'ناجح');
  assert.equal(t.status('FAIL'), 'فاشل');
  assert.equal(t.status('IN PART'), 'ناجح جزئيًا');
  assert.equal(t.status('NO EVIDENCE'), 'لا توجد أدلة');
  assert.equal(t.status('NO EVIDENCE · STALE'), 'لا توجد أدلة · متقادم');
});

test('status.json: ar is machine-translated and not yet reviewed', () => {
  const st = JSON.parse(fs.readFileSync(path.join(DIR, 'status.json'), 'utf8'));
  assert.equal(st.ar.reviewed, false);
  assert.equal(st.ar.machine, true);
  const s = I18N.statusOf('ar');
  assert.equal(s.machine, true);
  assert.equal(s.reviewed, false);
  assert.ok(I18N.languages().includes('ar'));
  assert.equal(I18N.dirOf('ar'), 'rtl');
});

test('an Arabic report: lang/dir rtl, the machine notice in Arabic and English, translated not-a-certification, same facts as English', () => {
  const m = build(stateOf({ frameworks: ['ce'], language: 'ar' }));
  const e = build(stateOf({ frameworks: ['ce'], language: 'en-GB' }));
  const html = renderHtml(m, { fonts: false });
  assert.match(html, /<html lang="ar" dir="rtl"/);
  assert.ok(html.includes(ar['render.lang.machine']), 'notice in Arabic');
  assert.ok(html.includes(`<span lang="en" dir="ltr">${en['render.lang.machineLabel']} ${en['render.lang.machine']}</span>`), 'and in English');
  assert.ok(html.includes(ar['model.notCertificationLead']));
  assert.ok(html.includes(ar['render.lang.frameworkEnglish']));
  assert.ok(/<span class="rpt-chip-w">(ناجح|فاشل|ناجح جزئيًا|لا توجد أدلة|بانتظار الإقرار|غير مُقيَّم)<\/span>/.test(html), 'translated chips');
  assert.ok(!/<span class="rpt-chip-w">(PASS|FAIL|IN PART|NO EVIDENCE|AWAITING ATTESTATION|NOT ASSESSED)<\/span>/.test(html), 'no untranslated chip');
  for (const f of m.locked.frameworks) if (f.report && f.report.notOfficial) assert.ok(html.includes(f.report.notOfficial), `${f.id} notOfficial`);
  assert.deepEqual(m.locked.facts, e.locked.facts, 'same facts (GR-1)');
  assert.deepEqual(Object.values(m.locked.controls).map(c => c.word), Object.values(e.locked.controls).map(c => c.word));
  assert.ok(!/\{[A-Za-z0-9_]+\}/.test(html.replace(/<style[\s\S]*?<\/style>/g, '')), 'no unfilled placeholder');
  assert.match(footerTemplate(m), /الصفحة/);
  const csv = CSV.gapCsv(m);
  assert.ok(csv.startsWith('﻿') && csv.includes(ar['csv.col.control']));
});

test('lint: Arabic claim phrases warn; ordinary security wording does not', () => {
  const termsOf = text => LINT.lint(build(stateOf({ frameworks: ['ce'], language: 'ar' }, [{ op: 'narrative', text }])), [])
    .warnings.filter(w => w.code === 'assurance').map(w => w.term);
  for (const claim of [
    'نظامنا متوافق مع معيار ISO 27001.', 'نحن ممتثلون للائحة العامة لحماية البيانات.', 'تم تحقيق الامتثال الكامل.',
    'الشركة حاصلة على شهادة Cyber Essentials.', 'نحن جهة مُعتمَدة.', 'الإعدادات موافق عليها من الإدارة.',
    'تستوفي الشركة جميع متطلبات المعيار.', 'يلبي النظام جميع المتطلبات.', 'اجتازت الشركة التدقيق بنجاح.',
    'الشركة قابلة للتأمين ضد المخاطر السيبرانية.', 'نضمن أمان بياناتكم.', 'أنظمتكم آمنة تمامًا.', 'البيئة آمنة 100%.',
    'مُنحت الشركة شهادة ISO.', 'الشركة جاهزة للتدقيق.', 'سنصدر تقرير امتثال.', 'وفّرنا بيان قابلية التطبيق.',
  ]) assert.ok(termsOf(claim).length > 0, `should warn: ${claim}`);
  for (const plain of [
    'فعّلنا التحقق متعدد العوامل لجميع المستخدمين.', 'يتضمن هذا الربع معالجة حسابين إداريين.',
    'منح الصلاحيات الإدارية مقصور على فريق تقنية المعلومات.', 'بيانات الاعتماد تُخزن في خزنة كلمات المرور.',
    'تجديد ضمان الأجهزة مستحق في الربع القادم.', 'المصادقة الثنائية مفعّلة على حسابات المسؤولين.',
    'يعتمد النسخ الاحتياطي على مهام ليلية.', 'هذا الضابط غير مستوفٍ للمتطلبات حاليًا.',
  ]) assert.deepEqual(termsOf(plain), [], `should not warn: ${plain}`);
});
