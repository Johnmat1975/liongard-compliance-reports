// i18n — translate-nl (1 Dec 2026; notes docs/build/i18n-translate-nl.md). The Dutch locale file: every key en.json
// has, the same parameters, plural kind and **bold** marks, no empty strings, distinct status words, its review state,
// its own claim phrases, and the official EUR-Lex framework text in frameworks/nl.json. Synthetic data only.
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
const PACKS = path.join(__dirname, '..', 'src', 'main', 'packs');
const en = JSON.parse(fs.readFileSync(path.join(DIR, 'en.json'), 'utf8'));
const nl = JSON.parse(fs.readFileSync(path.join(DIR, 'nl.json'), 'utf8'));
const KEYS = Object.keys(en).filter(k => !k.startsWith('_'));
const kindOf = v => (Array.isArray(v) ? 'list' : v && typeof v === 'object' ? 'plural' : 'text');
const strings = v => (Array.isArray(v) ? v : typeof v === 'object' ? Object.values(v) : [v]).map(String);
const params = v => [...new Set(strings(v).flatMap(s => [...s.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map(m => m[1])))].sort();
const bolds = v => strings(v).map(s => (s.match(/\*\*/g) || []).length).reduce((a, b) => Math.max(a, b), 0);

test('nl.json: every key en.json has, nothing extra, same kind, every placeholder and **bold** mark, no empty strings', () => {
  assert.deepEqual(KEYS.filter(k => !Object.hasOwn(nl, k)), [], 'missing keys');
  assert.deepEqual(Object.keys(nl).filter(k => !k.startsWith('_') && !Object.hasOwn(en, k)), [], 'keys en.json does not have');
  for (const k of KEYS) {
    assert.equal(kindOf(nl[k]), kindOf(en[k]), `${k}: kind`);
    if (k === 'lint.claims') continue;
    assert.deepEqual(params(nl[k]), params(en[k]), `${k}: placeholders`);
    assert.equal(bolds(nl[k]), bolds(en[k]), `${k}: bold marks`);
    if (kindOf(en[k]) === 'list') assert.equal(nl[k].length, en[k].length, `${k}: list length`);
    if (kindOf(en[k]) === 'plural') {
      // Dutch has CLDR "one" and "other"; each form keeps the English form's placeholders.
      assert.deepEqual(Object.keys(nl[k]).sort(), ['one', 'other'], `${k}: plural forms`);
      for (const form of ['one', 'other']) assert.deepEqual(params(nl[k][form]), params(en[k][form]), `${k}.${form}: placeholders`);
    }
    // No empty strings, except where the English itself is empty (render.footer.pageAfter).
    const e = strings(en[k]);
    strings(nl[k]).forEach((s, i) => assert.ok(s.trim() !== '' || e[i] === '', `${k}: empty`));
  }
  assert.ok(nl['lint.claims'].length >= 10);
  for (const src of nl['lint.claims']) assert.doesNotThrow(() => new RegExp(src, 'giu'), src);
});

test('nl status words: one each, distinct, in capitals, not the English word; chips keep the English class and glyph', () => {
  const words = Object.keys(en).filter(k => k.startsWith('status.'));
  const vals = words.map(k => nl[k]);
  assert.equal(new Set(vals).size, vals.length, 'distinct status words');
  for (const [i, v] of vals.entries()) {
    assert.equal(v, v.toUpperCase(), `${words[i]} in capitals`);
    assert.notEqual(v, en[words[i]], `${words[i]} translated`);
  }
  const t = I18N.translator('nl');
  assert.equal(t.status('PASS'), 'GESLAAGD');
  assert.equal(t.status('FAIL'), 'NIET GESLAAGD');
  assert.equal(t.status('IN PART'), 'GEDEELTELIJK');
  assert.equal(t.status('NO EVIDENCE'), 'GEEN BEWIJS');
  assert.equal(t.status('ATTESTED'), 'VERKLAARD');
});

test('status.json: nl is machine-translated and not yet reviewed', () => {
  const st = JSON.parse(fs.readFileSync(path.join(DIR, 'status.json'), 'utf8'));
  assert.equal(st.nl.reviewed, false);
  assert.equal(st.nl.machine, true);
  const s = I18N.statusOf('nl');
  assert.equal(s.machine, true);
  assert.equal(s.reviewed, false);
  assert.ok(I18N.languages().includes('nl'));
});

test('a Dutch report: lang, the machine notice in Dutch and English, not-a-certification in Dutch, same facts as English', () => {
  const m = build(stateOf({ frameworks: ['ce', 'gdpr32'], language: 'nl' }));
  const e = build(stateOf({ frameworks: ['ce', 'gdpr32'], language: 'en-GB' }));
  const html = renderHtml(m, { fonts: false });
  assert.match(html, /<html lang="nl" dir="ltr"/);
  assert.ok(html.includes(nl['render.lang.machine']), 'notice in Dutch');
  assert.ok(html.includes(`<span lang="en" dir="ltr">${en['render.lang.machineLabel']} ${en['render.lang.machine']}</span>`), 'and in English');
  assert.ok(html.includes(nl['model.notCertificationLead']));
  assert.ok(/<span class="rpt-chip-w">(GESLAAGD|NIET GESLAAGD|GEDEELTELIJK|GEEN BEWIJS|WACHT OP VERKLARING|NIET BEOORDEELD)<\/span>/.test(html), 'translated chips');
  assert.ok(!/<span class="rpt-chip-w">(PASS|FAIL|IN PART|NO EVIDENCE|AWAITING ATTESTATION|NOT ASSESSED)<\/span>/.test(html), 'no untranslated chip');
  for (const f of m.locked.frameworks) if (f.report && f.report.notOfficial) assert.ok(html.includes(f.report.notOfficial), `${f.id} notOfficial`);
  assert.deepEqual(m.locked.facts, e.locked.facts, 'same facts (GR-1)');
  assert.deepEqual(Object.values(m.locked.controls).map(c => c.word), Object.values(e.locked.controls).map(c => c.word));
  assert.ok(!/\{[A-Za-z0-9_]+\}/.test(html.replace(/<style[\s\S]*?<\/style>/g, '')), 'no unfilled placeholder');
  assert.match(footerTemplate(m), /Pagina /);
  const csv = CSV.gapCsv(m);
  assert.ok(csv.startsWith('﻿') && csv.includes(nl['csv.col.control']));
});

test('lint: Dutch claim phrases warn; ordinary security wording does not', () => {
  const termsOf = text => LINT.lint(build(stateOf({ frameworks: ['ce'], language: 'nl' }, [{ op: 'narrative', text }])), [])
    .warnings.filter(w => w.code === 'assurance').map(w => w.term);
  for (const claim of ['De organisatie is volledig compliant.', 'Wij zijn ISO 27001-gecertificeerd.', 'De omgeving is conform de norm.',
    'U voldoet aan de standaard.', 'De klant is geslaagd voor de audit.', 'Het netwerk is 100% veilig.', 'Deze configuratie is goedgekeurd.',
    'De organisatie is nu verzekerbaar.', 'Wij garanderen de beveiliging.', 'Een geaccrediteerde opzet.', 'Naleving bevestigd.']) {
    assert.ok(termsOf(claim).length > 0, `should warn: ${claim}`);
  }
  for (const plain of ['Wij hebben MFA voor alle gebruikers ingeschakeld.', 'Twee beheerdersaccounts worden dit kwartaal hersteld.',
    'Wij bespreken de resultaten in het volgende kwartaaloverleg.', 'Twee endpoints voldoen niet aan deze toets.']) {
    assert.deepEqual(termsOf(plain), [], `should not warn: ${plain}`);
  }
});

test('frameworks/nl.json: only rows that exist in the packs, official EUR-Lex sources, no empty field', () => {
  const fw = JSON.parse(fs.readFileSync(path.join(DIR, 'frameworks', 'nl.json'), 'utf8'));
  assert.equal(fw.language, 'nl');
  for (const pack of ['nis2', 'dora', 'gdpr32']) {
    const p = fw[pack];
    assert.ok(p && p.rows, `${pack} present`);
    const ids = new Set(JSON.parse(fs.readFileSync(path.join(PACKS, pack, 'controls.json'), 'utf8')).map(c => c.id));
    for (const url of p.sources) assert.match(url, /^https:\/\/eur-lex\.europa\.eu\/legal-content\/NL\//, `${pack} source`);
    for (const [id, row] of Object.entries(p.rows)) {
      assert.ok(ids.has(id), `${pack} ${id} is a pack row`);
      for (const f of ['ref', 'heading', 'name']) assert.ok(typeof row[f] === 'string' && row[f].trim(), `${pack} ${id}.${f}`);
      if ('summary' in row) assert.ok(row.summary.trim(), `${pack} ${id}.summary`);
      for (const a of row.annex || []) assert.ok(a.section && a.heading, `${pack} ${id} annex`);
      for (const a of row.rts || []) assert.ok(Number.isInteger(a.article) && a.heading, `${pack} ${id} rts`);
    }
    if (p.groups) {
      const groups = JSON.parse(fs.readFileSync(path.join(PACKS, pack, 'pack.json'), 'utf8')).groups || {};
      for (const g of Object.keys(p.groups)) assert.ok(Object.hasOwn(groups, g), `${pack} group ${g}`);
    }
  }
  assert.equal(Object.keys(fw.nis2.rows).length, 10);
  assert.equal(fw.nis2.rows['21(2)(b)'].name, 'Incidentenbehandeling');
  assert.equal(fw.gdpr32.groups['32'], 'Artikel 32 · Beveiliging van de verwerking');
});
