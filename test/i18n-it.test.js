'use strict';
// i18n — translate-it: the Italian locale file, its claim phrases, its review state and the EUR-Lex framework text.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const I18N = require('../src/main/report/i18n');

const DIR = path.join(__dirname, '..', 'src', 'main', 'report', 'i18n');
const read = f => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
const en = read('en.json');
const it = read('it.json');
const strings = v => Array.isArray(v) ? v : (v && typeof v === 'object') ? Object.values(v) : [v];
const params = v => strings(v).flatMap(s => [...String(s).matchAll(/\{([A-Za-z0-9_$]+)\}/g)].map(m => m[1]));

test('it.json: every key en.json has, nothing extra, same kind, every placeholder and **bold** mark, no empty strings', () => {
  const keys = Object.keys(en).filter(k => !k.startsWith('_'));
  assert.deepEqual(keys.filter(k => !Object.hasOwn(it, k)), [], 'missing keys');
  assert.deepEqual(Object.keys(it).filter(k => !k.startsWith('_') && !Object.hasOwn(en, k)), [], 'extra keys');
  for (const k of keys) {
    const a = en[k], b = it[k];
    assert.equal(Array.isArray(b), Array.isArray(a), `${k}: list`);
    assert.equal(typeof b, typeof a, `${k}: kind`);
    if (a && typeof a === 'object' && !Array.isArray(a)) {
      // Italian CLDR plural categories are one/many/other; every form en.json has must be there
      for (const f of Object.keys(a)) assert.ok(Object.hasOwn(b, f), `${k}: plural form ${f}`);
    }
    if (Array.isArray(a) && k !== 'lint.claims') assert.equal(b.length, a.length, `${k}: list length`);
    if (k !== 'lint.claims') {
      if (a && typeof a === 'object' && !Array.isArray(a)) {
        for (const f of Object.keys(a)) assert.deepEqual([...new Set(params(b[f]))].sort(), [...new Set(params(a[f]))].sort(), `${k}.${f}: placeholders`);
      } else if (Array.isArray(a)) {
        a.forEach((s, i) => assert.deepEqual([...new Set(params(b[i]))].sort(), [...new Set(params(s))].sort(), `${k}[${i}]: placeholders`));
      } else {
        assert.deepEqual([...new Set(params(b))].sort(), [...new Set(params(a))].sort(), `${k}: placeholders`);
      }
    }
    strings(b).forEach((s, i) => {
      if (k !== 'lint.claims' && strings(a)[i] === '') return;   // empty in English too (render.footer.pageAfter)
      assert.ok(typeof s === 'string' && s.trim() !== '', `${k}: empty string`);
    });
    if (k !== 'lint.claims') assert.equal(strings(b).join('').split('**').length, strings(a).join('').split('**').length, `${k}: **bold** marks`);
  }
});

test('it: status words are distinct, upper case and keep their exact meaning', () => {
  const words = Object.keys(en).filter(k => k.startsWith('status.')).map(k => it[k]);
  assert.equal(new Set(words).size, words.length, 'two statuses share a word');
  for (const w of words) assert.equal(w, w.toLocaleUpperCase('it'), `${w}: upper case`);
  assert.equal(it['status.PASS'], 'SUPERATO');
  assert.equal(it['status.FAIL'], 'NON SUPERATO');
  assert.equal(it['status.IN PART'], 'IN PARTE');
  assert.equal(it['status.NO EVIDENCE'], 'NESSUNA EVIDENZA');
  assert.equal(it['status.NOT ASSESSED'], 'NON VALUTATO');
  const t = I18N.translator('it');
  assert.equal(t.status('RISK ACCEPTED'), 'RISCHIO ACCETTATO');
  assert.equal(t('render.daysAgo', { count: 1 }), '1 giorno fa');
  assert.equal(t('render.daysAgo', { count: 3 }), '3 giorni fa');
});

test('it: the honesty lines are present and faithful (not a certification, never a pass, machine-translated notice)', () => {
  assert.equal(it['model.notCertificationLead'], 'Non è una certificazione.');
  assert.match(it['model.notCertificationRest'], /Non costituisce una certificazione/);
  assert.match(it['model.basis'], /non sono mai conteggiati come superati/);
  assert.match(it['render.sign.note'], /Non trasforma la presente pre-valutazione tecnica in una certificazione/);
  assert.match(it['render.lang.machineLabel'], /Traduzione automatica, non ancora rivista/);
  assert.match(it['render.results.neverPass'], /mai/);
});

test('it lint.claims: compile with giu, catch the Italian assurance phrases, leave neutral text alone', () => {
  const res = it['lint.claims'].map(s => new RegExp(s, 'giu'));
  const hit = s => res.some(r => { r.lastIndex = 0; return r.test(s); });
  for (const s of ['Siamo pienamente conformi', 'Conforme', 'Sistemi conformi al GDPR', 'piena conformità', 'conformità garantita',
    "L'azienda è certificata", 'Abbiamo ottenuto la certificazione', 'Fornitore accreditato', 'Configurazione approvata', 'omologato',
    'soddisfa tutti i requisiti', 'rispetta lo standard', "ha superato l'audit", 'audit superato', "pronto per l'audit", 'in regola con la NIS2',
    'Il cliente è assicurabile', 'Garantiamo la sicurezza', 'completamente sicuro', 'sicuro al 100%', 'a prova di hacker', 'premiato',
    'Dichiarazione di applicabilità', 'attestazione di conformità', 'rapporto di conformità', 'relazione di audit',
    'Questionario di autovalutazione', 'livello di garanzia']) assert.ok(hit(s), `should flag: ${s}`);
  for (const s of ['Abbiamo attivato la MFA su tutti gli account.', 'Verificheremo i backup nel prossimo trimestre.',
    'input per la vostra Dichiarazione di applicabilità', 'Il firewall ha il firmware aggiornato.',
    'Sicurezza del trattamento', 'Il cliente ha attestato il controllo.']) assert.ok(!hit(s), `should not flag: ${s}`);
});

test('status.json: it is machine-translated, not yet reviewed', () => {
  const st = read('status.json');
  assert.equal(st.it.reviewed, false);
  assert.equal(st.it.machine, true);
  const s = I18N.statusOf('it');
  assert.equal(s.reviewed, false);
  assert.equal(s.machine, true);
});

test('frameworks/it.json: official EUR-Lex Italian for nis2, dora and gdpr32 rows, with the URL opened', () => {
  const fw = read(path.join('frameworks', 'it.json'));
  assert.equal(fw.language, 'it');
  assert.equal(fw.reviewed, false);
  const packs = path.join(__dirname, '..', 'src', 'main', 'packs');
  for (const pack of ['nis2', 'dora', 'gdpr32']) {
    const ids = JSON.parse(fs.readFileSync(path.join(packs, pack, 'controls.json'), 'utf8')).map(r => r.id);
    const p = fw.packs[pack];
    assert.match(p.url, /^https:\/\/eur-lex\.europa\.eu\/legal-content\/IT\//, `${pack}: EUR-Lex IT url`);
    assert.deepEqual(Object.keys(p.rows).filter(id => !ids.includes(id)), [], `${pack}: a row the pack does not have`);
    for (const [id, r] of Object.entries(p.rows)) {
      assert.match(r.url, /^https:\/\/eur-lex\.europa\.eu\/legal-content\/IT\//, `${pack} ${id}: EUR-Lex IT url`);
      assert.match(r.ref, /^Articolo \d+/, `${pack} ${id}: official reference`);
      assert.ok(r.heading && r.heading.trim(), `${pack} ${id}: article heading`);
      for (const v of [r.name, r.text].filter(v => v !== undefined)) assert.ok(String(v).trim(), `${pack} ${id}: empty`);
      for (const a of [...(r.annex || []), ...(r.rts || [])]) {
        assert.ok(a.ref && a.title && a.title.trim(), `${pack} ${id}: annex/RTS ref and title`);
        assert.match(a.url, /^https:\/\/eur-lex\.europa\.eu\/legal-content\/IT\//, `${pack} ${id}: annex/RTS url`);
      }
    }
  }
  assert.equal(fw.packs.nis2.rows['21(2)(b)'].name, 'gestione degli incidenti');
  assert.equal(fw.packs.gdpr32.rows['32(1)(a)'].name, 'la pseudonimizzazione e la cifratura dei dati personali');
  assert.equal(fw.packs.dora.rows['Art 10'].name, 'Individuazione');
});

test('it: a report renders in Italian with the same facts and statuses as English, plus the review notice', () => {
  const MODEL = require('../src/main/report/model');
  const CSV = require('../src/main/report/csv');
  const { renderHtml } = require('../src/main/report/render-html');
  const { stateOf, snap, loaded, NOW } = require('./helpers/report-fixture');
  const PROFILE = { schema: 1, countries: ['IT'], vertical: 'healthcare', certifications: [] };
  const build = language => MODEL.build(snap('northwind'), loaded, PROFILE, stateOf({ frameworks: ['nis2', 'gdpr32', 'dora', 'ce'], language }), NOW, { msp: { name: 'Contoso IT' }, purpose: 'export' });
  const mi = build('it'), me = build('en-GB');
  assert.deepEqual(JSON.stringify(mi.locked.facts), JSON.stringify(me.locked.facts), 'facts do not depend on the language');
  const html = renderHtml(mi, { fonts: false });
  assert.match(html.slice(0, 300), /<html lang="it"/);
  assert.ok(html.includes(it['render.lang.machineLabel']), 'Italian machine-translated notice');
  assert.ok(html.includes('Non è una certificazione.'), 'not-a-certification line in Italian');
  assert.ok(!/\{[a-zA-Z]+\}/.test(html.replace(/<style[\s\S]*?<\/style>/g, '')), 'no unfilled placeholder');
  const csv = CSV.gapCsv(mi);
  assert.ok(csv.startsWith('﻿'), 'CSV keeps its BOM');
});
