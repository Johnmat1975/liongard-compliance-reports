// Framework-native render (package render; spec 2026-12-01 S2b, S4-S19): a real print through Electron, read back
// with PyMuPDF. Every view with four frameworks' "Mapped to … terms" lines on the cover, plus PCI and E8 alone, on
// A4 and Letter, QBR client and auditor technical (20 PDFs): the cover stays one page, no page carries under 200
// characters of body text, no control-table header is stranded, and the guard-rail text scans pass on the PDF text.
// Dev/QA only, behind LGCR_QA=1 like test/page-map.smoke.test.js (needs the Electron binary, a window server and
// python3 with PyMuPDF). Run: LGCR_QA=1 node --test test/fw-render.smoke.test.js   (LGCR_SMOKE_KEEP=1 keeps the PDFs)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const ON = process.env.LGCR_QA === '1';

test('framework-native views: one-page cover and no page under 200 characters on A4 and Letter (LGCR_QA=1 only)', { skip: ON ? false : 'set LGCR_QA=1 to run the Electron + PyMuPDF smoke', timeout: 420000 }, () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'lgcr-fwrender-'));
  const electron = require('electron');
  const env = { ...process.env, LGCR_SMOKE_OUT: out };
  delete env.ELECTRON_RUN_AS_NODE;
  const run = spawnSync(electron, [path.join(ROOT, 'test/helpers/fw-render-main.js'), '-ApplePersistenceIgnoreState', 'YES'], { env, encoding: 'utf8', timeout: 360000 });
  assert.equal(run.status, 0, `electron failed: ${run.stderr || run.error}`);
  const manifest = JSON.parse(fs.readFileSync(path.join(out, 'manifest.json'), 'utf8'));
  assert.equal(manifest.length, 20);
  assert.deepEqual([...new Set(manifest.map(e => e.pageSize))].sort(), ['A4', 'Letter'], 'both paper sizes');
  const py = spawnSync('python3', [path.join(ROOT, 'test/helpers/fw-render.py'), out], { encoding: 'utf8', timeout: 180000, cwd: os.tmpdir() });
  assert.equal(py.status, 0, `PyMuPDF reader failed: ${py.stderr}`);
  const result = JSON.parse(py.stdout);
  if (process.env.LGCR_SMOKE_KEEP === '1') { console.log('PDFs kept in', out); console.log(JSON.stringify(result, null, 1)); }
  for (const e of manifest) assert.deepEqual(result[e.file] || ['missing'], [], e.file);
  if (process.env.LGCR_SMOKE_KEEP !== '1') fs.rmSync(out, { recursive: true, force: true });
});
