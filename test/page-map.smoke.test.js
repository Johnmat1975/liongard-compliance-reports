// Live should-fix L18 (pagination with real volume) and L21 (the technical PDF says so on every page), report-layout
// package. A real print through Electron, read back with PyMuPDF: the 4-framework, sparse (Astro-like) and heavy
// (Contoso-like) synthetic shapes, on A4 and Letter, in both editions (12 PDFs). No page may carry under 200 characters
// of body text; the cover stays one page; no control-group header is stranded; the technical edition's title and every
// footer say "(technical edition: names people)".
// Dev/QA only, behind LGCR_QA=1 like test/pdf.smoke.test.js (needs the Electron binary, a window server and python3
// with PyMuPDF). Run: LGCR_QA=1 node --test test/page-map.smoke.test.js   (LGCR_SMOKE_KEEP=1 keeps the PDFs)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const ON = process.env.LGCR_QA === '1';

test('L18/L21: page map of fw4, sparse and heavy shapes on A4 and Letter, both editions (LGCR_QA=1 only)', { skip: ON ? false : 'set LGCR_QA=1 to run the Electron + PyMuPDF smoke', timeout: 300000 }, () => {
  const out = process.env.LGCR_KEEP ? (fs.mkdirSync(process.env.LGCR_KEEP, { recursive: true }), process.env.LGCR_KEEP) : fs.mkdtempSync(path.join(os.tmpdir(), 'lgcr-pagemap-'));
  const electron = require('electron');
  const env = { ...process.env, LGCR_SMOKE_OUT: out };
  delete env.ELECTRON_RUN_AS_NODE;
  const run = spawnSync(electron, [path.join(ROOT, 'test/helpers/page-map-main.js'), '-ApplePersistenceIgnoreState', 'YES'], { env, encoding: 'utf8', timeout: 240000 });
  assert.equal(run.status, 0, `electron failed: ${run.stderr || run.error}`);
  const manifest = JSON.parse(fs.readFileSync(path.join(out, 'manifest.json'), 'utf8'));
  assert.equal(manifest.length, 12);
  assert.deepEqual([...new Set(manifest.map(e => e.pageSize))].sort(), ['A4', 'Letter'], 'both paper sizes');
  const py = spawnSync('python3', [path.join(ROOT, 'test/helpers/page-map.py'), out], { encoding: 'utf8', timeout: 120000, cwd: os.tmpdir() });
  assert.equal(py.status, 0, `PyMuPDF reader failed: ${py.stderr}`);
  const result = JSON.parse(py.stdout);
  if (process.env.LGCR_SMOKE_KEEP === '1') { console.log('PDFs kept in', out); console.log(JSON.stringify(result, null, 1)); }
  for (const e of manifest) assert.deepEqual((result[e.file] || { problems: ['missing'] }).problems, [], e.file);
  if (process.env.LGCR_SMOKE_KEEP !== '1') fs.rmSync(out, { recursive: true, force: true });
});
