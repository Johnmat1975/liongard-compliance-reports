'use strict';
// i18n — translate-pt: the Portuguese (pt-PT) locale file, its claim phrases, its review state and the EUR-Lex framework text.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const I18N = require('../src/main/report/i18n');

const DIR = path.join(__dirname, '..', 'src', 'main', 'report', 'i18n');
const read = f => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
const en = read('en.json');
const pt = read('pt.json');
const strings = v => Array.isArray(v) ? v : (v && typeof v === 'object') ? Object.values(v) : [v];
const params = v => strings(v).flatMap(s => [...String(s).matchAll(/\{([A-Za-z0-9_$]+)\}/g)].map(m => m[1]));

test('pt.json: every key en.json has, of the same kind, same placeholders, no empty strings', () => {
  const keys = Object.keys(en).filter(k => !k.startsWith('_'));
  assert.deepEqual(keys.filter(k => !Object.hasOwn(pt, k)), [], 'missing keys');
  assert.deepEqual(Object.keys(pt).filter(k => !k.startsWith('_') && !Object.hasOwn(en, k)), [], 'extra keys');
  for (const k of keys) {
    const a = en[k], b = pt[k];
    assert.equal(Array.isArray(b), Array.isArray(a), `${k}: list`);
    assert.equal(typeof b, typeof a, `${k}: kind`);
    if (a && typeof a === 'object' && !Array.isArray(a)) assert.deepEqual(Object.keys(b).sort(), Object.keys(a).sort(), `${k}: plural forms`);
    if (Array.isArray(a) && k !== 'lint.claims') assert.equal(b.length, a.length, `${k}: list length`);
    if (k !== 'lint.claims') {
      if (a && typeof a === 'object' && !Array.isArray(a)) for (const f of Object.keys(a)) assert.deepEqual([...new Set(params(b[f]))].sort(), [...new Set(params(a[f]))].sort(), `${k}.${f}: placeholders`);
      else assert.deepEqual([...new Set(params(b))].sort(), [...new Set(params(a))].sort(), `${k}: placeholders`);
    }
    strings(b).forEach((s, i) => {
      if (strings(a)[i] === '') return;   // empty in English too (render.footer.pageAfter)
      assert.ok(typeof s === 'string' && s.trim() !== '', `${k}: empty string`);
    });
    assert.equal(strings(b).join('').split('**').length, strings(a).join('').split('**').length, `${k}: **bold** marks`);
  }
});

test('pt: status words are distinct, upper case and keep their meaning', () => {
  const words = Object.keys(en).filter(k => k.startsWith('status.')).map(k => pt[k]);
  assert.equal(new Set(words).size, words.length, 'two statuses share a word');
  for (const w of words) assert.equal(w, w.toLocaleUpperCase('pt'), `${w}: upper case`);
  assert.equal(pt['status.PASS'], 'PASSA');
  assert.equal(pt['status.FAIL'], 'FALHA');
  assert.equal(pt['status.IN PART'], 'EM PARTE');
  assert.equal(pt['status.NO EVIDENCE'], 'SEM EVIDÊNCIAS');
  assert.equal(pt['status.NOT ASSESSED'], 'NÃO AVALIADO');
  const t = I18N.translator('pt');
  assert.equal(t.status('RISK ACCEPTED'), 'RISCO ACEITE');
  assert.equal(t('render.daysAgo', { count: 1 }), 'há 1 dia');
  assert.equal(t('render.daysAgo', { count: 3 }), 'há 3 dias');
  // pt-BR resolves to the same file
  assert.equal(I18N.translator('pt-BR').status('PASS'), 'PASSA');
});

test('pt: the honesty lines are present and faithful (not a certification, never a pass, machine-translated notice)', () => {
  assert.equal(pt['model.notCertificationLead'], 'Não é uma certificação.');
  assert.match(pt['model.notCertificationRest'], /Não é uma certificação, um parecer de auditoria/);
  assert.match(pt['model.basis'], /nunca contam como aprovação/);
  assert.match(pt['model.legend.none'], /Nunca constitui aprovação/);
  assert.match(pt['model.legend.att'], /Não constitui uma aprovação técnica/);
  assert.match(pt['render.sign.note'], /Não transforma esta pré-avaliação técnica numa certificação/);
  assert.match(pt['render.lang.machineLabel'], /Tradução automática, ainda não revista/);
});

test('pt lint.claims: compile with giu, catch the Portuguese assurance phrases, leave neutral text alone', () => {
  const res = pt['lint.claims'].map(s => new RegExp(s, 'giu'));
  const hit = s => res.some(r => { r.lastIndex = 0; return r.test(s); });
  for (const s of ['A empresa está certificada', 'Sistemas acreditados', 'Estamos em plena conformidade', 'em conformidade com o RGPD',
    'Somos totalmente conformes', 'cumpre a norma', 'Cumpre integralmente o RGPD', 'cumpre todos os requisitos', 'atende aos requisitos da LGPD',
    'compatível com o RGPD', 'passou na auditoria', 'superou a auditoria', 'pronto para auditoria', 'Garantimos a segurança', '100% seguro',
    'à prova de bala', 'O cliente é segurável', 'elegível para seguro', 'aprovado pela auditoria', 'homologado', 'Relatório de Conformidade',
    'Declaração de Conformidade', 'Declaração de Aplicabilidade', 'relatório de auditoria', 'Questionário de Autoavaliação', 'nível de garantia',
    'conformidade garantida', 'Certificamos que']) assert.ok(hit(s), `should flag: ${s}`);
  for (const s of ['Ativámos a MFA em todas as contas.', 'Vamos rever as cópias de segurança no próximo trimestre.',
    'contributo para a sua Declaração de Aplicabilidade', 'A firewall tem o firmware atualizado.', 'certificação pendente de um avaliador',
    'Segurança do tratamento', 'Não é uma certificação.', 'A conta foi aprovada pelo gestor.', 'garantia do fabricante', 'conforme indicado acima'])
    assert.ok(!hit(s), `should not flag: ${s}`);
});

test('status.json: pt is machine-translated, not yet reviewed', () => {
  const st = read('status.json');
  assert.equal(st.pt.reviewed, false);
  assert.equal(st.pt.machine, true);
  const s = I18N.statusOf('pt');
  assert.equal(s.reviewed, false);
  assert.equal(s.machine, true);
});

test('frameworks/pt.json: official EUR-Lex Portuguese for every nis2, dora and gdpr32 row, with the URL', () => {
  const fw = read(path.join('frameworks', 'pt.json'));
  const packs = path.join(__dirname, '..', 'src', 'main', 'packs');
  for (const pack of ['nis2', 'dora', 'gdpr32']) {
    assert.match(fw[pack].url, /^https:\/\/eur-lex\.europa\.eu\/legal-content\/PT\//, `${pack}: EUR-Lex PT url`);
    const ids = JSON.parse(fs.readFileSync(path.join(packs, pack, 'controls.json'), 'utf8')).map(r => r.id);
    const rows = fw[pack].rows;
    assert.deepEqual(Object.keys(rows).filter(id => !ids.includes(id)), [], `${pack}: a row the pack does not have`);
    for (const [id, r] of Object.entries(rows)) {
      assert.match(r.url, /^https:\/\/eur-lex\.europa\.eu\/legal-content\/PT\//, `${pack} ${id}: EUR-Lex PT url`);
      assert.match(r.ref, /^Artigo \d+\.º/, `${pack} ${id}: official citation`);
      assert.ok(r.heading && r.heading.trim(), `${pack} ${id}: article heading`);
      assert.ok(r.name || r.text, `${pack} ${id}: a name or the provision text`);
      for (const v of [r.name, r.text, ...(r.annex || []), ...(r.rts || [])].filter(v => v !== undefined)) assert.ok(String(v).trim(), `${pack} ${id}: empty`);
    }
  }
  assert.equal(fw.nis2.rows['21(2)(b)'].name, 'Tratamento de incidentes');
  assert.equal(fw.nis2.rows['21(2)(b)'].heading, 'Medidas de gestão dos riscos de cibersegurança');
  assert.equal(fw.gdpr32.rows['32(1)(a)'].name, 'A pseudonimização e a cifragem dos dados pessoais');
  assert.equal(fw.dora.rows['Art 10'].name, 'Deteção');
});
