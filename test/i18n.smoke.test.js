// i18n foundation: MSP-entered text in Japanese, Arabic, Hebrew, Thai, Russian and Hindi prints without missing glyphs
// (no tofu), and Arabic and Hebrew reports print right to left. Real print through Electron, read back with PyMuPDF
// (glyph ids per character, so a .notdef box is caught even when the text layer looks right). Dev/QA only, behind
// LGCR_QA=1 (Electron binary, a window server, python3 with PyMuPDF; outside the Claude Code sandbox).
// Run: LGCR_QA=1 node --test test/i18n.smoke.test.js     (LGCR_SMOKE_KEEP=1 keeps the PDFs)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const ON = process.env.LGCR_QA === '1';

test('i18n: any script in MSP text and RTL reports print with every glyph embedded (LGCR_QA=1 only)', { skip: ON ? false : 'set LGCR_QA=1 to run the Electron + PyMuPDF smoke', timeout: 240000 }, () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'lgcr-i18n-smoke-'));
  const electron = require('electron');
  const env = { ...process.env, LGCR_SMOKE_OUT: out };
  delete env.ELECTRON_RUN_AS_NODE;
  const run = spawnSync(electron, [path.join(ROOT, 'test/helpers/i18n-smoke-main.js'), '-ApplePersistenceIgnoreState', 'YES'], { env, encoding: 'utf8', timeout: 180000 });
  assert.equal(run.status, 0, `electron failed: ${run.stderr || run.error}`);
  const manifest = JSON.parse(fs.readFileSync(path.join(out, 'manifest.json'), 'utf8'));
  assert.equal(manifest.length, 8);
  const py = spawnSync('python3', [path.join(ROOT, 'test/helpers/i18n-smoke.py'), out], { encoding: 'utf8', timeout: 120000, cwd: os.tmpdir() });
  assert.equal(py.status, 0, `PyMuPDF reader failed: ${py.stderr}`);
  const result = JSON.parse(py.stdout);
  for (const e of manifest) {
    const r = result[e.file];
    assert.ok(r && r.pages > 1, `${e.file}: no pages`);
    assert.deepEqual(r.problems, [], `${e.file} (fonts ${r.fonts.join(', ')}): ${r.problems.join('; ')}`);
  }
  if (process.env.LGCR_SMOKE_KEEP !== '1') fs.rmSync(out, { recursive: true, force: true });
  else console.log('PDFs kept in', out, JSON.stringify(Object.fromEntries(Object.entries(result).map(([k, v]) => [k, v.fonts]))));
});
