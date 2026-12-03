'use strict';
// i18n — translate-de: the German locale file, its claim phrases, its review state and the EUR-Lex framework text.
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
const de = read('de.json');
const strings = v => Array.isArray(v) ? v : (v && typeof v === 'object') ? Object.values(v) : [v];
const params = v => strings(v).flatMap(s => [...String(s).matchAll(/\{([A-Za-z0-9_]+)\}/g)].map(m => m[1]));

test('de.json: every key en.json has, of the same kind, same placeholders, no empty strings', () => {
  const keys = Object.keys(en).filter(k => !k.startsWith('_'));
  assert.deepEqual(keys.filter(k => !Object.hasOwn(de, k)), [], 'missing keys');
  assert.deepEqual(Object.keys(de).filter(k => !k.startsWith('_') && !Object.hasOwn(en, k)), [], 'extra keys');
  for (const k of keys) {
    const a = en[k], b = de[k];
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

test('de: status words are distinct, upper case and keep their meaning (one word per English status)', () => {
  const words = Object.keys(en).filter(k => k.startsWith('status.')).map(k => de[k]);
  assert.equal(new Set(words).size, words.length, 'two statuses share a word');
  for (const w of words) assert.equal(w, w.toLocaleUpperCase('de'), `${w}: upper case`);
  assert.equal(de['status.PASS'], 'BESTANDEN');
  assert.equal(de['status.FAIL'], 'NICHT BESTANDEN');
  assert.equal(de['status.ATTESTED'], 'ERKLÄRT');            // the client's own statement, never "bestätigt" (verified)
  assert.equal(de['status.NO EVIDENCE'], 'KEIN NACHWEIS');
  const t = I18N.translator('de');
  assert.equal(t.status('IN PART'), 'TEILWEISE');
  assert.equal(t('render.daysAgo', { count: 1 }), 'vor 1 Tag');
  assert.equal(t('render.daysAgo', { count: 3 }), 'vor 3 Tagen');
  assert.equal(t('render.daysAgo', { count: 1000000 }), 'vor 1.000.000 Tagen');
});

test('de: the honesty lines are present and faithful (not a certification, never a pass, machine-translated notice)', () => {
  assert.equal(de['model.notCertificationLead'], 'Keine Zertifizierung.');
  assert.match(de['model.notCertificationRest'], /keine Zertifizierung, kein Prüfungsurteil/);
  assert.match(de['model.basis'], /zählen nie als bestanden/);
  assert.match(de['render.sign.note'], /keine Zertifizierung/);
  assert.match(de['render.lang.machineLabel'], /Maschinell übersetzt, noch nicht geprüft/);
  assert.match(de['render.results.neverPass'], /nie als bestanden/);
  assert.match(de['render.results.notTechPass'], /nicht als technisch bestanden/);
});

test('de lint.claims: compile with giu, catch the German assurance phrases, leave neutral text alone', () => {
  const res = de['lint.claims'].map(s => new RegExp(s, 'giu'));
  const hit = s => res.some(r => { r.lastIndex = 0; return r.test(s); });
  for (const s of ['Das Unternehmen ist zertifiziert', 'Zertifizierte Systeme', 'Wir sind vollständig konform', 'DSGVO-konform', 'NIS2-konforme IT',
    'Konformität bestätigt', 'akkreditierte Prüfstelle', 'vom Auditor genehmigt', 'behördlich zugelassen', 'erfüllt die Anforderungen',
    'entspricht vollständig den Vorgaben', 'alle Anforderungen vollständig erfüllt', 'normgerecht', 'Audit bestanden', 'Zertifizierung erfolgreich bestanden',
    'audit-sicher', 'revisionssicher', 'versicherbar', 'versicherungsfähig', 'Wir garantieren die Sicherheit', '100% sicher', 'absolut sicher',
    'kugelsicher', 'Prüfungsurteil', 'Testat', 'Konformitätserklärung', 'Erklärung zur Anwendbarkeit', 'Gütesiegel verliehen']) assert.ok(hit(s), `should flag: ${s}`);
  for (const s of ['Wir haben MFA für alle Konten aktiviert.', 'Die Datensicherung prüfen wir im nächsten Quartal.', 'Die Prüfung der Firewall ist bestanden.',
    'Grundlage für Ihre Erklärung zur Anwendbarkeit', 'Die Firmware der Firewall ist aktuell.', 'Zertifizierung durch eine Prüfstelle steht aus',
    'Sicherheit der Verarbeitung', 'Wir empfehlen eine Mehr-Faktor-Authentisierung.']) assert.ok(!hit(s), `should not flag: ${s}`);
});

test('status.json: de is machine-translated, not yet reviewed', () => {
  const st = read('status.json');
  assert.equal(st.de.reviewed, false);
  assert.equal(st.de.machine, true);
  const s = I18N.statusOf('de');
  assert.equal(s.reviewed, false);
  assert.equal(s.machine, true);
});

test('frameworks/de.json: official EUR-Lex German for every nis2, dora and gdpr32 row, with the URL opened', () => {
  const fw = read(path.join('frameworks', 'de.json'));
  const packs = path.join(__dirname, '..', 'src', 'main', 'packs');
  for (const pack of ['nis2', 'dora', 'gdpr32']) {
    const ids = JSON.parse(fs.readFileSync(path.join(packs, pack, 'controls.json'), 'utf8')).map(r => r.id);
    const rows = fw[pack].rows;
    assert.deepEqual(Object.keys(rows).filter(id => !ids.includes(id)), [], `${pack}: a row the pack does not have`);
    for (const [id, r] of Object.entries(rows)) {
      assert.match(r.url, /^https:\/\/eur-lex\.europa\.eu\/legal-content\/DE\//, `${pack} ${id}: EUR-Lex DE url`);
      assert.match(r.article, /^Artikel \d+\. \S/, `${pack} ${id}: article heading`);
      assert.match(r.ref, /^Artikel \d+/, `${pack} ${id}: German citation`);
      assert.ok(r.name || r.text, `${pack} ${id}: a name or the provision text`);
      for (const v of [r.name, r.text, r.lead, r.ref, ...(r.annex || [])].filter(v => v !== undefined)) assert.ok(String(v).trim(), `${pack} ${id}: empty`);
    }
  }
  assert.equal(fw.nis2.rows['21(2)(b)'].name, 'Bewältigung von Sicherheitsvorfällen');
  assert.equal(fw.nis2.rows['21(2)(j)'].annex[1], '11.7. Multifaktor-Authentifizierung');
  assert.equal(fw.gdpr32.rows['32(1)(a)'].name, 'die Pseudonymisierung und Verschlüsselung personenbezogener Daten');
  assert.equal(fw.gdpr32.groups['32'].name, 'Sicherheit der Verarbeitung');
  assert.equal(fw.dora.rows['Art 10'].name, 'Erkennung');
  assert.equal(fw.dora.rts.articles['10'], 'Schwachstellen- und Patch-Management');
});

test('a German report: lang, the machine notice in German and English, translated not-a-certification and chips, same facts as English', () => {
  for (const frameworks of [['ce'], ['nis2', 'dora', 'gdpr32']]) {
    const m = build(stateOf({ frameworks, language: 'de' }));
    const e = build(stateOf({ frameworks, language: 'en-GB' }));
    const html = renderHtml(m, { fonts: false });
    assert.match(html, /<html lang="de" dir="ltr"/);
    assert.ok(html.includes(de['render.lang.machine']), 'notice in German');
    assert.ok(html.includes(`<span lang="en" dir="ltr">${en['render.lang.machineLabel']} ${en['render.lang.machine']}</span>`), 'and in English');
    assert.ok(html.includes(de['model.notCertificationLead']));
    assert.ok(/<span class="rpt-chip-w">(BESTANDEN|NICHT BESTANDEN|TEILWEISE|KEIN NACHWEIS|ERKLÄRUNG AUSSTEHEND|NICHT BEWERTET)<\/span>/.test(html), 'translated chips');
    assert.ok(!/<span class="rpt-chip-w">(PASS|FAIL|IN PART|NO EVIDENCE|AWAITING ATTESTATION|NOT ASSESSED)<\/span>/.test(html), 'no untranslated chip');
    for (const f of m.locked.frameworks) if (f.report && f.report.notOfficial) assert.ok(html.includes(f.report.notOfficial), `${f.id} notOfficial`);
    assert.deepEqual(m.locked.facts, e.locked.facts, 'same facts (GR-1)');
    assert.deepEqual(Object.values(m.locked.controls).map(c => c.word), Object.values(e.locked.controls).map(c => c.word));
    assert.ok(!/\{[A-Za-z0-9_]+\}/.test(html.replace(/<style[\s\S]*?<\/style>/g, '')), 'no unfilled placeholder');
    assert.ok(footerTemplate(m).length > 0);
    const csv = CSV.gapCsv(m);
    assert.ok(csv.startsWith('\ufeff') && csv.includes(de['csv.col.control']));
  }
});

test('lint: German claim phrases in MSP text warn; ordinary security wording does not', () => {
  const termsOf = text => LINT.lint(build(stateOf({ frameworks: ['ce'], language: 'de' }, [{ op: 'narrative', text }])), [])
    .warnings.filter(w => w.code === 'assurance').map(w => w.term);
  for (const claim of ['Das Unternehmen ist nach ISO 27001 zertifiziert.', 'Die IT ist DSGVO-konform.', 'Alle Anforderungen sind vollständig erfüllt.', 'Das Audit wurde bestanden.', 'Sie sind versicherbar.']) {
    assert.ok(termsOf(claim).length > 0, `should warn: ${claim}`);
  }
  for (const plain of ['Wir haben die Mehr-Faktor-Authentisierung für alle Konten aktiviert.', 'Zwei Administratorkonten werden derzeit bereinigt.']) {
    assert.deepEqual(termsOf(plain), [], `should not warn: ${plain}`);
  }
});
