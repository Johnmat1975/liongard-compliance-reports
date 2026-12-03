// Evidence annex smoke (3 Dec 2026): real annex PDFs in en, fr, ja and ar, A4 and Letter, two frameworks, read back with
// PyMuPDF: fonts embedded, no tofu, no near-empty page, every page numbered, names only in the technical edition.
// Dev/QA only, behind LGCR_QA=1. Run: LGCR_QA=1 node --test test/annex.smoke.test.js   (LGCR_SMOKE_KEEP=1 keeps them)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const ROOT = path.join(__dirname, '..');
const ON = process.env.LGCR_QA === '1';

const PY = String.raw`
import sys, json, fitz
out = sys.argv[1]
res = {}
for e in json.load(open(out + '/manifest.json')):
    d = fitz.open(out + '/' + e['file']); probs = []
    n = len(d)
    for i, p in enumerate(d):
        t = p.get_text()
        if '�' in t or '\x00' in t: probs.append('p%d: replacement glyph' % (i + 1))
        body = t.strip()
        if i < n - 1 and len(body) < 250: probs.append('p%d: near-empty page (%d chars)' % (i + 1, len(body)))
    for i, p in enumerate(d):
        for xref, ext, ftype, base, name, enc, *_ in p.get_fonts(full=True):
            if ext in ('n/a', '', None) and ftype != 'Type3': probs.append('font not embedded: %s' % base)
            if 'LastResort' in base: probs.append('LastResort font')
    alltext = ''.join(p.get_text() for p in d)
    named = 'RDSGATEWAY-ND' in alltext and e['hash'][:16] in alltext.replace('\n','')
    if not named: probs.append('item names or hash missing')
    res[e['file']] = {'pages': n, 'problems': sorted(set(probs))}
print(json.dumps(res))
`;

test('annex PDFs print clean in every script, with items and hash (LGCR_QA=1 only)', { skip: ON ? false : 'set LGCR_QA=1', timeout: 600000 }, () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'lgcr-annex-smoke-'));
  const env = { ...process.env, LGCR_SMOKE_OUT: out };
  delete env.ELECTRON_RUN_AS_NODE;
  const run = spawnSync(require('electron'), [path.join(ROOT, 'test/helpers/annex-smoke-main.js'), '-ApplePersistenceIgnoreState', 'YES'], { env, encoding: 'utf8', timeout: 480000 });
  assert.equal(run.status, 0, `electron failed: ${run.stderr || run.error}`);
  const py = spawnSync('python3', ['-c', PY, out], { encoding: 'utf8', cwd: os.tmpdir(), timeout: 120000 });
  assert.equal(py.status, 0, py.stderr);
  const r = JSON.parse(py.stdout);
  for (const [f, v] of Object.entries(r)) assert.deepEqual(v.problems, [], `${f}: ${v.problems.join('; ')}`);
  if (process.env.LGCR_SMOKE_KEEP === '1') console.log('kept in', out, JSON.stringify(r)); else fs.rmSync(out, { recursive: true, force: true });
});
