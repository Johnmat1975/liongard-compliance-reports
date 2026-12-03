// i18n-qa (2 Dec 2026; notes docs/build/i18n-qa.md): the synthetic Northwind report in every report language (en + each
// locale file), two framework sets (Northwind 4-framework and NIS2 + DORA + GDPR), client and technical editions, A4,
// printed through Electron and read back:
//   test/helpers/i18n-qa.py        no .notdef/tofu, fonts embedded, cover one page, no near-empty page, page N of M,
//                                  no text off the page (DRAFT word, German compounds), machine notice, RTL alignment
//                                  and /Lang, Japanese kinsoku;
//   test/helpers/i18n-qa-html.js   no English report wording left in the client edition (outside framework text, data
//                                  and official form names), the machine notice in the language and in English, the
//                                  framework-text line, and the official EUR-Lex name on every row that has one;
//   test/helpers/i18n-qa-guard.js  G1-G7 and each language's own claim list, status chips, unfilled tokens, same facts.
// Dev/QA only, behind LGCR_QA=1 (Electron, a window server, python3 with PyMuPDF; outside the Claude Code sandbox).
// Run: LGCR_QA=1 node --test test/i18n-qa.smoke.test.js     (LGCR_SMOKE_KEEP=1 keeps the files; LGCR_I18N_LANGS=fr,ar)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const ON = process.env.LGCR_QA === '1';
// Official form names a translation keeps in English inside the not-a-certification sentence (ar, ja).
const FORM = /Report on Compliance|attestation of compliance|Attestation of Compliance|Statement of Applicability/;

test('i18n-qa: every report language prints clean PDFs, keeps the guard-rails and uses official EU text (LGCR_QA=1 only)', { skip: ON ? false : 'set LGCR_QA=1 to run the Electron + PyMuPDF smoke', timeout: 600000 }, () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'lgcr-i18nqa-'));
  const env = { ...process.env, LGCR_SMOKE_OUT: out };
  delete env.ELECTRON_RUN_AS_NODE;
  const run = spawnSync(require('electron'), [path.join(ROOT, 'test/helpers/i18n-qa-main.js'), '-ApplePersistenceIgnoreState', 'YES'], { env, encoding: 'utf8', timeout: 480000 });
  assert.equal(run.status, 0, `electron failed: ${run.stderr || run.error}`);
  const manifest = JSON.parse(fs.readFileSync(path.join(out, 'manifest.json'), 'utf8'));
  const py = spawnSync('python3', [path.join(ROOT, 'test/helpers/i18n-qa.py'), out], { encoding: 'utf8', timeout: 300000, cwd: os.tmpdir(), maxBuffer: 1 << 26 });
  assert.equal(py.status, 0, `PyMuPDF reader failed: ${py.stderr}`);
  const pdf = JSON.parse(py.stdout);
  for (const e of manifest) assert.deepEqual(pdf[e.file].problems, [], `${e.file}: ${pdf[e.file].problems.join('; ')}`);
  const txt = spawnSync('python3', [path.join(ROOT, 'test/helpers/pdf-pages.py'), path.join(out, 'pdf-text.json'), ...manifest.map(e => path.join(out, e.file))], { encoding: 'utf8', timeout: 300000, cwd: os.tmpdir() });
  assert.equal(txt.status, 0, txt.stderr);
  const htmlScan = spawnSync(process.execPath, [path.join(ROOT, 'test/helpers/i18n-qa-html.js'), out], { encoding: 'utf8', maxBuffer: 1 << 26 });
  assert.equal(htmlScan.status, 0, htmlScan.stderr);
  const h = JSON.parse(htmlScan.stdout);
  for (const e of manifest.filter(m => m.lang !== 'en')) {
    const r = h[e.html];
    assert.ok(r.notice && r.fwLine, `${e.html}: machine notice and framework-text line`);
    assert.equal(r.official.found, r.official.expected, `${e.html}: official EU text missing on ${r.official.missing.join(', ')}`);
    if (e.edition === 'client') assert.deepEqual(r.english.filter(x => !FORM.test(x.text)), [], `${e.html}: English left`);
  }
  const guard = spawnSync(process.execPath, [path.join(ROOT, 'test/helpers/i18n-qa-guard.js'), out], { encoding: 'utf8', maxBuffer: 1 << 26 });
  assert.equal(guard.status, 0, `guard-rail scan: ${guard.stdout.slice(-4000)}`);
  if (process.env.LGCR_SMOKE_KEEP !== '1') fs.rmSync(out, { recursive: true, force: true });
  else console.log('kept in', out);
});
