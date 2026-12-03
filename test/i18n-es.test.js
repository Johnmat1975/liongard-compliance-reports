'use strict';
// i18n — translate-es: the Spanish locale file, its claim phrases, its review state and the EUR-Lex framework text.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const I18N = require('../src/main/report/i18n');

const DIR = path.join(__dirname, '..', 'src', 'main', 'report', 'i18n');
const read = f => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
const en = read('en.json');
const es = read('es.json');
const strings = v => Array.isArray(v) ? v : (v && typeof v === 'object') ? Object.values(v) : [v];
const params = v => strings(v).flatMap(s => [...String(s).matchAll(/\{([A-Za-z0-9_]+)\}/g)].map(m => m[1]));

test('es.json: every key en.json has, of the same kind, same placeholders, no empty strings', () => {
  const keys = Object.keys(en).filter(k => !k.startsWith('_'));
  assert.deepEqual(keys.filter(k => !Object.hasOwn(es, k)), [], 'missing keys');
  assert.deepEqual(Object.keys(es).filter(k => !k.startsWith('_') && !Object.hasOwn(en, k)), [], 'extra keys');
  for (const k of keys) {
    const a = en[k], b = es[k];
    assert.equal(Array.isArray(b), Array.isArray(a), `${k}: list`);
    assert.equal(typeof b, typeof a, `${k}: kind`);
    if (a && typeof a === 'object' && !Array.isArray(a)) assert.deepEqual(Object.keys(b).sort(), Object.keys(a).sort(), `${k}: plural forms`);
    if (Array.isArray(a) && k !== 'lint.claims') assert.equal(b.length, a.length, `${k}: list length`);
    if (k !== 'lint.claims') {
      // the same set of placeholders in every form (plural forms checked one by one)
      if (a && typeof a === 'object' && !Array.isArray(a)) for (const f of Object.keys(a)) assert.deepEqual([...new Set(params(b[f]))].sort(), [...new Set(params(a[f]))].sort(), `${k}.${f}: placeholders`);
      else assert.deepEqual([...new Set(params(b))].sort(), [...new Set(params(a))].sort(), `${k}: placeholders`);
    }
    strings(b).forEach((s, i) => {
      const src = strings(a)[i];
      if (src === '') return;            // empty in English too (render.footer.pageAfter)
      assert.ok(typeof s === 'string' && s.trim() !== '', `${k}: empty string`);
    });
    assert.equal(strings(b).join('').split('**').length, strings(a).join('').split('**').length, `${k}: **bold** marks`);
  }
});

test('es: status words are distinct, upper case and keep their meaning (one word per English status)', () => {
  const words = Object.keys(en).filter(k => k.startsWith('status.')).map(k => es[k]);
  assert.equal(new Set(words).size, words.length, 'two statuses share a word');
  for (const w of words) assert.equal(w, w.toLocaleUpperCase('es'), `${w}: upper case`);
  assert.equal(es['status.PASS'], 'SUPERADO');
  assert.equal(es['status.FAIL'], 'NO SUPERADO');
  assert.equal(es['status.NO EVIDENCE'], 'SIN EVIDENCIAS');
  const t = I18N.translator('es');
  assert.equal(t.status('IN PART'), 'PARCIAL');
  assert.equal(t('render.daysAgo', { count: 1 }), 'hace 1 día');
  assert.equal(t('render.daysAgo', { count: 3 }), 'hace 3 días');
  assert.equal(t('render.daysAgo', { count: 1000000 }), 'hace 1.000.000 días');   // Intl number format; CLDR "many" falls back to "other"
});

test('es: the honesty lines are present and faithful (not a certification, never a pass, machine-translated notice)', () => {
  assert.match(es['model.notCertificationLead'], /^No es una certificación\.$/);
  assert.match(es['model.notCertificationRest'], /No es una certificación/);
  assert.match(es['model.basis'], /nunca cuentan como superados/);
  assert.match(es['render.sign.note'], /No convierte esta preevaluación técnica en una certificación/);
  assert.match(es['render.lang.machineLabel'], /Traducción automática, aún no revisada/);
  assert.match(es['render.results.neverPass'], /nunca/);
});

test('es lint.claims: compile with giu, catch the Spanish assurance phrases, leave neutral text alone', () => {
  const res = es['lint.claims'].map(s => new RegExp(s, 'giu'));
  const hit = s => res.some(r => { r.lastIndex = 0; return r.test(s); });
  for (const s of ['La empresa está certificada', 'Sistemas acreditados', 'Somos plenamente conformes', 'Conforme', 'cumple con la normativa',
    'Cumple con el RGPD', 'cumplimiento garantizado', 'superó la auditoría', 'auditoría superada', 'Lista para auditoría', 'Garantizamos la seguridad',
    'totalmente seguro', '100% seguro', 'a prueba de balas', 'El cliente es asegurable', 'apto para el ciberseguro', 'aprobado por el auditor',
    'homologado', 'Informe sobre el Cumplimiento', 'Declaración de Cumplimiento', 'Declaración de Aplicabilidad', 'informe de auditoría',
    'Cuestionario de Autoevaluación', 'nivel de aseguramiento', 'galardonado', 'declaración de conformidad']) assert.ok(hit(s), `should flag: ${s}`);
  for (const s of ['Hemos activado la MFA en todas las cuentas.', 'Revisaremos las copias de seguridad el próximo trimestre.',
    'información de entrada para su Declaración de Aplicabilidad', 'El cortafuegos tiene el firmware al día.', 'certificación pendiente de un evaluador',
    'Seguridad del tratamiento']) assert.ok(!hit(s), `should not flag: ${s}`);
});

test('status.json: es is machine-translated, not yet reviewed', () => {
  const st = read('status.json');
  assert.equal(st.es.reviewed, false);
  assert.equal(st.es.machine, true);
  const s = I18N.statusOf('es');
  assert.equal(s.reviewed, false);
  assert.equal(s.machine, true);
});

test('frameworks/es.json: official EUR-Lex Spanish for every nis2, dora and gdpr32 row, with the URL opened', () => {
  const fw = read(path.join('frameworks', 'es.json'));
  const packs = path.join(__dirname, '..', 'src', 'main', 'packs');
  for (const pack of ['nis2', 'dora', 'gdpr32']) {
    const ids = JSON.parse(fs.readFileSync(path.join(packs, pack, 'controls.json'), 'utf8')).map(r => r.id);
    const rows = fw[pack].rows;
    assert.deepEqual(Object.keys(rows).filter(id => !ids.includes(id)), [], `${pack}: a row the pack does not have`);
    for (const [id, r] of Object.entries(rows)) {
      assert.match(r.url, /^https:\/\/eur-lex\.europa\.eu\/legal-content\/ES\//, `${pack} ${id}: EUR-Lex ES url`);
      assert.match(r.article, /^Artículo \d+\. \S/, `${pack} ${id}: article heading`);
      assert.ok(r.name || r.text, `${pack} ${id}: a name or the provision text`);
      for (const v of [r.name, r.text, r.lead, r.ref, ...(r.annex || [])].filter(v => v !== undefined)) assert.ok(String(v).trim(), `${pack} ${id}: empty`);
    }
  }
  assert.equal(fw.nis2.rows['21(2)(b)'].name, 'la gestión de incidentes');
  assert.equal(fw.gdpr32.rows['32(1)(a)'].name, 'la seudonimización y el cifrado de datos personales');
  assert.equal(fw.dora.rows['Art 10'].name, 'Detección');
});
