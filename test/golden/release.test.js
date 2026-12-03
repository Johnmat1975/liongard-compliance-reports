// WP14: release guards that run with every `npm test` (QA release checklist items 4, 5 and 7; AC-01, AC-02, AC-25).
// The real `asar list` of a packaged build is a manual step in docs/build/release-checklist.md; these are the static
// halves of it, so a change to package.json or src/ that would ship test data or a live QA hook fails at once.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '../..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}
const SRC = walk(path.join(ROOT, 'src'));
const rel = f => path.relative(ROOT, f).split(path.sep).join('/');

test('AC-01: the installer takes src/** and package.json only; no test, fixture, golden or QA folder can be packaged', () => {
  assert.deepEqual(pkg.build.files, ['src/**/*', 'package.json']);
  for (const k of ['extraResources', 'extraFiles', 'asarUnpack']) assert.ok(!(k in pkg.build), `build.${k} would ship extra files`);
  for (const k of ['extraResources', 'extraFiles']) {
    assert.ok(!(pkg.build.mac && k in pkg.build.mac) && !(pkg.build.win && k in pkg.build.win), `platform ${k}`);
  }
  for (const f of SRC.map(rel)) {
    assert.ok(!/(^|\/)(test|tests|fixtures[^/]*|golden|\.qa|docs)(\/|$)/.test(f), `${f} looks like test or working data inside src/`);
    assert.ok(!/(credentials\.bin|datakey\.bin|settings\.json|\.bak|\.corrupt-)/.test(f), `${f} is app data, not source`);
  }
});

test('AC-01: src/ contains no synthetic tenant data (people, devices, domains from the Northwind Demo fixtures)', () => {
  const { syntheticNames } = require('./e2e-synth');
  const names = syntheticNames().filter(n => n.length >= 6);
  assert.ok(names.length > 20, 'the fixture has names to look for');
  const hits = [];
  for (const f of SRC.filter(x => /\.(js|json|html|css|md)$/.test(x))) {
    const text = fs.readFileSync(f, 'utf8');
    for (const n of names) if (text.includes(n)) hits.push(`${rel(f)}: ${n}`);
  }
  assert.deepEqual(hits, []);
});

test('zero runtime dependencies; dev tools pinned as devDependencies only', () => {
  assert.ok(!pkg.dependencies || Object.keys(pkg.dependencies).length === 0, 'runtime dependencies');
  assert.equal(pkg.devDependencies.electron, '44.4.5');
  assert.equal(pkg.devDependencies['electron-builder'], '26.16.1');
});

test('checklist 5: Electron fuses as in the Ops Portal', () => {
  assert.deepEqual(pkg.build.electronFuses, {
    runAsNode: false, enableNodeOptionsEnvironmentVariable: false, enableNodeCliInspectArguments: false,
    enableEmbeddedAsarIntegrityValidation: true, onlyLoadAppFromAsar: true, enableCookieEncryption: true, resetAdHocDarwinSignature: true,
  });
});

test('AC-02: every LGCR_* QA hook is read through qa() / ctx.qa (undefined when packaged); the synthetic client lives outside src/', () => {
  for (const f of SRC.filter(x => x.endsWith('.js'))) {
    const code = fs.readFileSync(f, 'utf8').replace(/\/\/.*$/gm, '');
    assert.ok(!/process\.env\.LGCR_|process\.env\[['"]LGCR_/.test(code), `${rel(f)} reads an LGCR_ variable directly`);
  }
  const main = fs.readFileSync(path.join(ROOT, 'src/main/main.js'), 'utf8');
  assert.match(main, /const qa = n => \(app\.isPackaged \? undefined : process\.env\[n\]\);/);
  const creds = fs.readFileSync(path.join(ROOT, 'src/main/secure/creds.js'), 'utf8');
  assert.match(creds, /const synth = \(\) => !app\.isPackaged && qa\('LGCR_SYNTH'\) === '1';/);
  assert.match(creds, /SYNTH_PATH = path\.join\(__dirname, '\.\.\/\.\.\/\.\.\/test\/helpers\/synth-api\.js'\)/);
  assert.ok(!SRC.some(f => /synth/i.test(path.basename(f))), 'a synthetic data file inside src/');
});

test('AC-25: test:tz runs the whole suite in Helsinki, Sydney, Los Angeles, UTC, Kolkata and Chatham', () => {
  const tz = pkg.scripts['test:tz'];
  for (const z of ['Europe/Helsinki', 'Australia/Sydney', 'America/Los_Angeles', 'UTC', 'Asia/Kolkata', 'Pacific/Chatham']) {
    assert.ok(tz.includes(`TZ=${z} npm test`), z);
  }
});

// Cyber insurance readiness (ins) has no single standard to link: its rows say so in their own source text, and that
// is the only pack allowed an empty source list.
test('checklist 7: every pack carries a version, effective date, review date and https sources (or says why not)', () => {
  const loader = require('../../src/main/report/loader');
  const loaded = loader.loadDefault();
  for (const p of Object.values(loaded.packs)) {
    assert.ok(p.version && p.effective && p.reviewBy, `${p.id} dates`);
    assert.ok(p.sources.every(u => /^https:\/\//.test(u)), `${p.id} sources must be https`);
    if (!p.sources.length) {
      assert.equal(p.id, 'ins', `${p.id} has no source URL`);
      assert.ok(p.controls.every(c => /^No single standard\./.test(c.source)), `${p.id}: every row must say why there is no source`);
    }
    assert.ok(p.controls.every(c => String(c.source || '').trim()), `${p.id}: a row without a source`);
  }
});
