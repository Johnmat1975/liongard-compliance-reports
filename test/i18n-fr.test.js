'use strict';
// i18n — translate-fr: the French locale file, its claim phrases, its review state and the EUR-Lex framework text.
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
const read = f => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
const en = read('en.json');
const fr = read('fr.json');
const strings = v => Array.isArray(v) ? v : (v && typeof v === 'object') ? Object.values(v) : [v];
const params = v => strings(v).flatMap(s => [...String(s).matchAll(/\{([A-Za-z0-9_]+)\}/g)].map(m => m[1]));

test('fr.json: every key en.json has, of the same kind, same placeholders, no empty strings', () => {
  const keys = Object.keys(en).filter(k => !k.startsWith('_'));
  assert.deepEqual(keys.filter(k => !Object.hasOwn(fr, k)), [], 'missing keys');
  assert.deepEqual(Object.keys(fr).filter(k => !k.startsWith('_') && !Object.hasOwn(en, k)), [], 'extra keys');
  for (const k of keys) {
    const a = en[k], b = fr[k];
    assert.equal(Array.isArray(b), Array.isArray(a), `${k}: list`);
    assert.equal(typeof b, typeof a, `${k}: kind`);
    if (a && typeof a === 'object' && !Array.isArray(a)) assert.deepEqual(Object.keys(b).sort(), Object.keys(a).sort(), `${k}: plural forms`);
    if (Array.isArray(a) && k !== 'lint.claims') assert.equal(b.length, a.length, `${k}: list length`);
    if (k !== 'lint.claims') {
      if (a && typeof a === 'object' && !Array.isArray(a)) for (const f of Object.keys(a)) assert.deepEqual([...new Set(params(b[f]))].sort(), [...new Set(params(a[f]))].sort(), `${k}.${f}: placeholders`);
      else assert.deepEqual([...new Set(params(b))].sort(), [...new Set(params(a))].sort(), `${k}: placeholders`);
    }
    strings(b).forEach((s, i) => {
      if (strings(a)[i] === '') return;            // empty in English too (render.footer.pageAfter)
      assert.ok(typeof s === 'string' && s.trim() !== '', `${k}: empty string`);
    });
    assert.equal(strings(b).join('').split('**').length, strings(a).join('').split('**').length, `${k}: **bold** marks`);
  }
});

test('fr: status words are distinct, upper case, and carry their exact meaning', () => {
  const words = Object.keys(en).filter(k => k.startsWith('status.')).map(k => fr[k]);
  assert.equal(new Set(words).size, words.length, 'two statuses share a word');
  for (const w of words) assert.equal(w, w.toLocaleUpperCase('fr'), `${w}: upper case`);
  assert.deepEqual(Object.fromEntries(Object.keys(en).filter(k => k.startsWith('status.')).map(k => [k.slice(7), fr[k]])), {
    PASS: 'RÉUSSI', 'IN PART': 'PARTIEL', FAIL: 'ÉCHEC', 'RISK ACCEPTED': 'RISQUE ACCEPTÉ', ATTESTED: 'DÉCLARÉ',
    'AWAITING ATTESTATION': 'EN ATTENTE DE DÉCLARATION', 'NOT ASSESSED': 'NON ÉVALUÉ', 'NO EVIDENCE': 'AUCUNE PREUVE',
    AGING: 'VIEILLISSANT', STALE: 'OBSOLÈTE',
  });
  // a status word is never one of the forbidden claim words
  const res = fr['lint.claims'].map(s => new RegExp(s, 'giu'));
  for (const w of words) assert.ok(!res.some(r => { r.lastIndex = 0; return r.test(w); }), `${w}: reads as a claim`);
  const t = I18N.translator('fr');
  assert.equal(t.status('IN PART'), 'PARTIEL');
  assert.equal(t('render.daysAgo', { count: 1 }), 'il y a 1 jour');
  assert.equal(t('render.daysAgo', { count: 0 }), 'il y a 0 jour');        // French "one" covers 0 and 1
  assert.equal(t('render.daysAgo', { count: 3 }), 'il y a 3 jours');
});

test('fr: the honesty lines are present and faithful', () => {
  assert.equal(fr['model.notCertificationLead'], 'Ceci n’est pas une certification.');
  for (const form of ['ni une certification', 'ni une opinion d’audit', 'ni un rapport de conformité (Report on Compliance)', 'ni un rapport SOC', 'ni une attestation de conformité (attestation of compliance)']) {
    assert.ok(fr['model.notCertificationRest'].includes(form), `notCertificationRest: ${form}`);
    assert.ok(fr['model.basis'].includes(form), `basis: ${form}`);
  }
  assert.match(fr['model.basis'], /ne comptent jamais comme réussies/);
  assert.match(fr['render.sign.note'], /ne transforme pas cette pré-évaluation technique en certification/);
  assert.match(fr['render.lang.machineLabel'], /^Traduction automatique, non encore relue\.$/);
  assert.match(fr['model.legend.att'], /Ce n’est pas une réussite technique/);
  assert.match(fr['model.passMeans'], /^RÉUSSI signifie uniquement/);
  // status words quoted in sentences are the French words
  assert.ok(fr['model.recency'].includes('AUCUNE PREUVE · OBSOLÈTE') && fr['model.recency'].includes('VIEILLISSANT'));
  assert.ok(fr['model.backup'].includes('PARTIEL') && fr['model.backup'].includes(fr['src.recency.jobUnverified']));
  assert.ok(fr['render.needs.statementsText'].includes('DÉCLARÉ'));
});

test('status.json: fr is machine-translated, not yet reviewed', () => {
  const st = read('status.json');
  assert.equal(st.fr.reviewed, false);
  assert.equal(st.fr.machine, true);
  const s = I18N.statusOf('fr');
  assert.equal(s.reviewed, false);
  assert.equal(s.machine, true);
  assert.ok(I18N.languages().includes('fr'));
});

test('a French report: lang/dir, the machine notice in French and English, translated chips, same facts as English', () => {
  const m = build(stateOf({ frameworks: ['ce'], language: 'fr' }));
  const e = build(stateOf({ frameworks: ['ce'], language: 'en-GB' }));
  const html = renderHtml(m, { fonts: false });
  assert.match(html, /<html lang="fr" dir="ltr" class="rpt--A4">/);
  assert.ok(html.includes(fr['render.lang.machine']), 'notice in French');
  assert.ok(html.includes(`<span lang="en" dir="ltr">${en['render.lang.machineLabel']} ${en['render.lang.machine']}</span>`), 'and in English');
  assert.ok(html.includes(fr['model.notCertificationLead']));
  assert.ok(/<span class="rpt-chip-w">(ÉCHEC|RÉUSSI|PARTIEL|AUCUNE PREUVE|EN ATTENTE DE DÉCLARATION|NON ÉVALUÉ)<\/span>/.test(html), 'translated chips');
  assert.ok(!/<span class="rpt-chip-w">(PASS|FAIL|IN PART|NO EVIDENCE|AWAITING ATTESTATION|NOT ASSESSED)<\/span>/.test(html), 'no untranslated chip');
  for (const f of m.locked.frameworks) if (f.report && f.report.notOfficial) assert.ok(html.includes(f.report.notOfficial), `${f.id} notOfficial`);
  assert.deepEqual(m.locked.facts, e.locked.facts, 'same facts (GR-1)');
  assert.deepEqual(Object.values(m.locked.controls).map(c => c.word), Object.values(e.locked.controls).map(c => c.word));
  assert.ok(!/\{[A-Za-z0-9_]+\}/.test(html.replace(/<style[\s\S]*?<\/style>/g, '')), 'no unfilled placeholder');
  assert.match(footerTemplate(m), /Page/);
  const csv = CSV.gapCsv(m);
  assert.ok(csv.startsWith('﻿') && csv.includes(fr['csv.col.control']));
});

test('fr lint.claims: compile with giu, catch the French assurance phrases, leave neutral text alone', () => {
  const res = fr['lint.claims'].map(s => new RegExp(s, 'giu'));
  const hit = s => res.some(r => { r.lastIndex = 0; return r.test(s); });
  for (const s of ['Votre SI est conforme', 'Nous sommes pleinement conformes au RGPD', 'Conforme', 'conformité garantie', 'en conformité avec NIS2',
    'Société certifiée ISO 27001', 'Nous sommes certifiés', 'prestataire accrédité', 'solution homologuée', 'configuration approuvée par l’auditeur',
    'validé par l’ANSSI', 'répond aux exigences de la norme', 'satisfait aux exigences', 'respecte le RGPD', 'Le client a réussi l’audit', 'audit réussi',
    'prêt pour l’audit', 'Nous garantissons la sécurité', 'sécurité garantie', 'totalement sécurisé', '100 % sécurisé', 'infaillible', 'à toute épreuve',
    'Le client est assurable', 'éligible à la cyberassurance', 'rapport de conformité', 'attestation de conformité', 'déclaration de conformité',
    'Déclaration d’applicabilité', 'questionnaire d’auto-évaluation', 'rapport d’audit', 'niveau d’assurance', 'prix décerné', 'entreprise primée']) {
    assert.ok(hit(s), `should flag: ${s}`);
  }
  for (const s of ['Nous avons activé la MFA sur tous les comptes.', 'Nous vérifierons les sauvegardes au prochain trimestre.',
    'élément d’entrée pour votre déclaration d’applicabilité', 'Le pare-feu a un micrologiciel à jour.', 'certification en attente d’un évaluateur',
    'Sécurité du traitement', 'Deux comptes non conformes à la politique interne seront corrigés.', 'Authentification à plusieurs facteurs']) {
    assert.ok(!hit(s), `should not flag: ${s}`);
  }
  // through the linter on MSP text of a French report
  const termsOf = text => LINT.lint(build(stateOf({ frameworks: ['ce'], language: 'fr' }, [{ op: 'narrative', text }])), [])
    .warnings.filter(w => w.code === 'assurance').map(w => w.term);
  assert.ok(termsOf('Votre entreprise est désormais conforme et certifiée.').length >= 2);
  assert.deepEqual(termsOf('Nous avons déployé l’EDR sur les terminaux gérés.'), []);
});

test('frameworks/fr.json: official EUR-Lex French for every nis2, dora and gdpr32 row, with the URL', () => {
  const fw = read(path.join('frameworks', 'fr.json'));
  assert.equal(fw.language, 'fr');
  const packs = path.join(__dirname, '..', 'src', 'main', 'packs');
  for (const pack of ['nis2', 'dora', 'gdpr32']) {
    const ids = JSON.parse(fs.readFileSync(path.join(packs, pack, 'controls.json'), 'utf8')).map(r => r.id);
    const rows = fw[pack].rows;
    assert.deepEqual(Object.keys(rows).filter(id => !ids.includes(id)), [], `${pack}: a row the pack does not have`);
    assert.deepEqual(ids.filter(id => !Object.hasOwn(rows, id)), [], `${pack}: every row has official text`);
    for (const [id, r] of Object.entries(rows)) {
      assert.match(r.url, /^https:\/\/eur-lex\.europa\.eu\/legal-content\/FR\//, `${pack} ${id}: EUR-Lex FR url`);
      assert.match(r.article, /^Article \d+\. \S/, `${pack} ${id}: article heading`);
      assert.ok(r.name || r.text, `${pack} ${id}: a name or the provision text`);
      for (const v of [r.name, r.text, r.lead, r.ref, ...(r.annex || [])].filter(v => v !== undefined)) assert.ok(String(v).trim(), `${pack} ${id}: empty`);
    }
  }
  assert.equal(fw.nis2.rows['21(2)(b)'].name, 'la gestion des incidents');
  assert.equal(fw.nis2.rows['21(2)(a)'].article, 'Article 21. Mesures de gestion des risques en matière de cybersécurité');
  assert.equal(fw.nis2.rows['21(2)(j)'].annex[1], '11.7. Authentification à plusieurs facteurs');
  assert.equal(fw.gdpr32.rows['32(1)(a)'].name, 'la pseudonymisation et le chiffrement des données à caractère personnel');
  assert.equal(fw.gdpr32.groups['32'].name, 'Sécurité du traitement');
  assert.equal(fw.dora.rows['Art 10'].name, 'Détection');
  assert.equal(fw.dora.rts.articles['21'], 'Contrôle d’accès');
  assert.equal(Object.keys(fw.dora.rts.articles).length, 26);
});
