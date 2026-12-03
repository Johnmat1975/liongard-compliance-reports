// i18n — translate-ja (1 Dec 2026; notes docs/build/i18n-translate-ja.md). The Japanese locale file: every key en.json
// has, the same parameters, plural kind and **bold** marks, no empty strings, distinct status words, its review state,
// and its own claim phrases. Synthetic data only.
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
const ja = JSON.parse(fs.readFileSync(path.join(DIR, 'ja.json'), 'utf8'));
const KEYS = Object.keys(en).filter(k => !k.startsWith('_'));
const kindOf = v => (Array.isArray(v) ? 'list' : v && typeof v === 'object' ? 'plural' : 'text');
const strings = v => (Array.isArray(v) ? v : typeof v === 'object' ? Object.values(v) : [v]).map(String);
const params = v => [...new Set(strings(v).flatMap(s => [...s.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map(m => m[1])))].sort();
const bolds = v => strings(v).map(s => (s.match(/\*\*/g) || []).length).reduce((a, b) => Math.max(a, b), 0);

test('ja.json: every key en.json has, nothing extra, same kind, every placeholder and **bold** mark, no empty strings', () => {
  assert.deepEqual(KEYS.filter(k => !Object.hasOwn(ja, k)), [], 'missing keys');
  assert.deepEqual(Object.keys(ja).filter(k => !k.startsWith('_') && !Object.hasOwn(en, k)), [], 'keys en.json does not have');
  for (const k of KEYS) {
    assert.equal(kindOf(ja[k]), kindOf(en[k]), `${k}: kind`);
    if (k === 'lint.claims') continue;
    assert.deepEqual(params(ja[k]), params(en[k]), `${k}: placeholders`);
    assert.equal(bolds(ja[k]), bolds(en[k]), `${k}: bold marks`);
    if (kindOf(en[k]) === 'list') assert.equal(ja[k].length, en[k].length, `${k}: list length`);
    if (kindOf(en[k]) === 'plural') {
      assert.equal(typeof ja[k].other, 'string', `${k}: "other"`);
      // Japanese has one plural category (CLDR "other"); each form keeps every placeholder.
      for (const form of Object.values(ja[k])) assert.deepEqual(params(form), params(en[k].other), `${k}: placeholders in each form`);
    }
    // No empty strings, except where the English itself is empty (render.footer.pageAfter).
    strings(ja[k]).forEach((s, i) => { if (strings(en[k])[i] !== '' || kindOf(en[k]) !== 'text') assert.ok(s.trim() !== '' || strings(en[k])[i] === '', `${k}: empty`); });
  }
  for (const src of ja['lint.claims']) assert.doesNotThrow(() => new RegExp(src, 'giu'), src);
});

test('ja status words: one each, distinct, not empty, no English left, the same glyph/class as English', () => {
  const words = Object.keys(en).filter(k => k.startsWith('status.'));
  const vals = words.map(k => ja[k]);
  assert.equal(new Set(vals).size, vals.length, 'distinct status words');
  for (const v of vals) assert.ok(v && !/[A-Za-z]/.test(v), v);
  const t = I18N.translator('ja');
  assert.equal(t.status('FAIL'), '不合格');
  assert.equal(t.status('PASS'), '合格');
  assert.equal(t.status('IN PART'), '一部合格');
  assert.equal(t.status('NO EVIDENCE'), '証跡なし');
});

test('status.json: ja is machine-translated and not yet reviewed', () => {
  const st = JSON.parse(fs.readFileSync(path.join(DIR, 'status.json'), 'utf8'));
  assert.equal(st.ja.reviewed, false);
  assert.equal(st.ja.machine, true);
  const s = I18N.statusOf('ja');
  assert.equal(s.machine, true);
  assert.equal(s.reviewed, false);
  assert.ok(I18N.languages().includes('ja'));
});

test('a Japanese report: lang/dir, the machine notice in Japanese and English, translated not-a-certification, same facts as English', () => {
  const m = build(stateOf({ frameworks: ['ce'], language: 'ja' }));
  const e = build(stateOf({ frameworks: ['ce'], language: 'en-GB' }));
  const html = renderHtml(m, { fonts: false });
  assert.match(html, /<html lang="ja" dir="ltr" class="rpt--A4">/);
  assert.ok(html.includes(ja['render.lang.machine']), 'notice in Japanese');
  assert.ok(html.includes(`<span lang="en" dir="ltr">${en['render.lang.machineLabel']} ${en['render.lang.machine']}</span>`), 'and in English');
  assert.ok(html.includes(ja['model.notCertificationLead']));
  assert.ok(html.includes(ja['render.lang.frameworkEnglish']));
  assert.ok(/<span class="rpt-chip-w">(不合格|合格|一部合格|証跡なし|申告待ち|未評価)<\/span>/.test(html), 'translated chips');
  assert.ok(!/<span class="rpt-chip-w">(PASS|FAIL|IN PART|NO EVIDENCE|AWAITING ATTESTATION|NOT ASSESSED)<\/span>/.test(html), 'no untranslated chip');
  for (const f of m.locked.frameworks) if (f.report && f.report.notOfficial) assert.ok(html.includes(f.report.notOfficial), `${f.id} notOfficial`);
  assert.deepEqual(m.locked.facts, e.locked.facts, 'same facts (GR-1)');
  assert.deepEqual(Object.values(m.locked.controls).map(c => c.word), Object.values(e.locked.controls).map(c => c.word));
  assert.ok(!/\{[A-Za-z0-9_]+\}/.test(html.replace(/<style[\s\S]*?<\/style>/g, '')), 'no unfilled placeholder');
  assert.match(footerTemplate(m), /ページ/);
  const csv = CSV.gapCsv(m);
  assert.ok(csv.startsWith('﻿') && csv.includes(ja['csv.col.control']));
});

test('lint: Japanese claim phrases warn; ordinary security wording does not', () => {
  const termsOf = text => LINT.lint(build(stateOf({ frameworks: ['ce'], language: 'ja' }, [{ op: 'narrative', text }])), [])
    .warnings.filter(w => w.code === 'assurance').map(w => w.term);
  for (const claim of ['当社はISO 27001に準拠しています。', 'ISMS認証取得済みです。', 'Cyber Essentialsの認定を取得しました。', '監査に合格しました。',
    '要件をすべて満たしています。', 'セキュリティを保証します。', '100%安全です。', 'サイバー保険に加入可能です。', '承認済みの構成です。', '適合しています。']) {
    assert.ok(termsOf(claim).length > 0, `should warn: ${claim}`);
  }
  for (const plain of ['多要素認証を全員に有効化しました。', '管理者アカウント2件の是正を進めています。', '次回の四半期レビューで結果を確認します。']) {
    assert.deepEqual(termsOf(plain), [], `should not warn: ${plain}`);
  }
});
