// AC-23 (and the PDF half of AC-24): a real print through Electron, read back with PyMuPDF. 3 scenarios x A4 and
// Letter. Dev/QA only, behind LGCR_QA=1, because it needs the Electron binary, a window server and python3 with
// PyMuPDF (memory: no poppler or LibreOffice on this Mac). In the Claude Code shell, Electron must run outside the
// sandbox (WP0). Run: LGCR_QA=1 node --test test/pdf.smoke.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const ON = process.env.LGCR_QA === '1';

test('AC-23: PDF text layer for 3 scenarios x A4/Letter (LGCR_QA=1 only)', { skip: ON ? false : 'set LGCR_QA=1 to run the Electron + PyMuPDF smoke', timeout: 240000 }, () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'lgcr-smoke-'));
  const electron = require('electron');   // the binary path when required from Node
  const env = { ...process.env, LGCR_SMOKE_OUT: out };
  delete env.ELECTRON_RUN_AS_NODE;
  const run = spawnSync(electron, [path.join(ROOT, 'test/helpers/pdf-smoke-main.js'), '-ApplePersistenceIgnoreState', 'YES'], { env, encoding: 'utf8', timeout: 180000 });
  assert.equal(run.status, 0, `electron failed: ${run.stderr || run.error}`);
  const manifest = JSON.parse(fs.readFileSync(path.join(out, 'manifest.json'), 'utf8'));
  assert.equal(manifest.length, 6);
  const py = spawnSync('python3', [path.join(ROOT, 'test/helpers/pdf-smoke.py'), out], { encoding: 'utf8', timeout: 120000, cwd: os.tmpdir() });   // not -I: PyMuPDF is in the user site-packages
  assert.equal(py.status, 0, `PyMuPDF reader failed: ${py.stderr}`);
  const result = JSON.parse(py.stdout);
  for (const e of manifest) {
    const r = result[e.file];
    assert.ok(r && r.pages > 1, `${e.file}: no pages`);
    assert.deepEqual(r.problems, [], `${e.file}: ${r.problems.join('; ')}`);
  }
  if (process.env.LGCR_SMOKE_KEEP !== '1') fs.rmSync(out, { recursive: true, force: true });
  else console.log('PDFs kept in', out);
});
