// Must-fix one-report-per-framework: real PDFs through Electron, read back with PyMuPDF, for one synthetic
// 3-framework draft (CE, PCI DSS, GDPR Art 32) in both layouts and both editions. Dev/QA only (LGCR_QA=1): needs the
// Electron binary, a window server and python3 with PyMuPDF. Run: LGCR_QA=1 node --test test/one-report-per-framework.smoke.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const ON = process.env.LGCR_QA === '1';
const sq = s => String(s || '').replace(/\s+/g, ' ');

test('one report per framework: 3-framework PDFs in both layouts (LGCR_QA=1 only)', { skip: ON ? false : 'set LGCR_QA=1 to run the Electron + PyMuPDF smoke', timeout: 300000 }, () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'lgcr-layout-smoke-'));
  const electron = require('electron');
  const env = { ...process.env, LGCR_SMOKE_OUT: out };
  delete env.ELECTRON_RUN_AS_NODE;
  const run = spawnSync(electron, [path.join(ROOT, 'test/helpers/layout-smoke-main.js'), '-ApplePersistenceIgnoreState', 'YES'], { env, encoding: 'utf8', timeout: 240000 });
  assert.equal(run.status, 0, `electron failed: ${run.stderr || run.error}`);
  const manifest = JSON.parse(fs.readFileSync(path.join(out, 'manifest.json'), 'utf8'));
  assert.equal(manifest.length, 8, '2 combined + 6 per-framework PDFs');
  // The AC-23 reader: page marks, DRAFT, control IDs, statement, provenance, page size, tags.
  const py = spawnSync('python3', [path.join(ROOT, 'test/helpers/pdf-smoke.py'), out], { encoding: 'utf8', timeout: 120000, cwd: os.tmpdir() });
  assert.equal(py.status, 0, `PyMuPDF reader failed: ${py.stderr}`);
  const result = JSON.parse(py.stdout);
  for (const e of manifest) assert.deepEqual(result[e.file].problems, [], `${e.file}: ${result[e.file].problems.join('; ')}`);
  // Page text, for the per-framework facts.
  const pagesFile = path.join(out, 'pages.json');
  const px = spawnSync('python3', [path.join(ROOT, 'test/helpers/pdf-pages.py'), pagesFile, ...manifest.map(e => path.join(out, e.file))], { encoding: 'utf8', timeout: 120000, cwd: os.tmpdir() });
  assert.equal(px.status, 0, `pdf-pages failed: ${px.stderr}`);
  const pages = JSON.parse(fs.readFileSync(pagesFile, 'utf8'));
  const counts = {};
  for (const e of manifest) {
    const p = pages[e.file].pages;
    const all = sq(p.map(x => x.text).join(' '));
    counts[e.file] = p.length;
    if (e.layout === 'combined') {
      assert.doesNotMatch(all, /Sibling reports from the same evidence/i, `${e.file}: no sibling line`);
      for (const n of e.otherNames.concat(e.frameworkNames)) assert.ok(all.includes(n), `${e.file}: names ${n}`);
      continue;
    }
    const short = `${e.parent.slice(0, 8)}-${e.suffix}`;
    p.forEach((x, i) => assert.ok(sq(x.foot).includes(`Report ${short} v1`), `${e.file} p${i + 1}: footer report ID ${short}`));
    assert.ok(all.includes(e.reportId) || all.includes(short), `${e.file}: report ID`);
    assert.match(all, /Sibling reports from the same evidence/i);
    for (const s of e.siblings) assert.ok(all.includes(s), `${e.file}: sibling ${s}`);
    // The cover page names this framework only.
    const cover = sq(p[0].body);
    assert.ok(cover.includes(e.frameworkNames[0]), `${e.file}: cover names its framework`);
    const coverOwn = cover.replace(/Sibling reports from the same evidence.*?(?=Coverage: what Liongard monitors)/i, '');
    for (const n of e.otherNames) assert.ok(!coverOwn.includes(n), `${e.file}: cover names ${n} outside the sibling line`);
  }
  // Each framework's report is shorter than the combined one.
  for (const ed of ['client', 'technical']) {
    const comb = manifest.find(e => e.layout === 'combined' && e.edition === ed);
    for (const e of manifest.filter(x => x.layout === 'perFramework' && x.edition === ed)) assert.ok(counts[e.file] < counts[comb.file], `${e.file}: ${counts[e.file]} pages vs combined ${counts[comb.file]}`);
  }
  console.log(JSON.stringify(counts));
  if (process.env.LGCR_SMOKE_KEEP !== '1') fs.rmSync(out, { recursive: true, force: true });
  else console.log('PDFs kept in', out);
});
