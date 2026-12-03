// UI review 2026-12-01, QA after the build round: static guards for the parts of the spec that jsdom can't render
// (window minimum size, the ready-based snapshot hook, the token rules of §2.8) and the rail's accessible names.
// No Liongard calls, no userData: source files and the jsdom shell with synthetic settings only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { boot } = require('./helpers/renderer');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const MAIN = read('src/main/main.js');
const TOKENS = read('src/renderer/tokens.css');
const stripComments = s => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

test('§2.5 / Q7: the window keeps the 1320×900 default and a 1024×680 minimum', () => {
  const win = MAIN.match(/new BrowserWindow\(\{([\s\S]*?)webPreferences/);
  assert.ok(win, 'createWindow() options found');
  assert.match(win[1], /width:\s*1320\b/);
  assert.match(win[1], /height:\s*900\b/);
  assert.match(win[1], /minWidth:\s*1024\b/);
  assert.match(win[1], /minHeight:\s*680\b/);
});

test('U5: the dev snapshot waits for body[data-ready] and the preview state, up to 15 s, and fails loudly', () => {
  const fn = MAIN.slice(MAIN.indexOf('function snapshot('), MAIN.indexOf('// One copy at a time'));
  assert.ok(fn.length > 100, 'snapshot() found');
  assert.match(fn, /dataset\.ready\s*!==\s*'1'/, 'waits for the shell ready flag');
  assert.match(fn, /data-pv-state/, 'waits for the preview pane state');
  assert.match(fn, /15000/, '15 s deadline');
  assert.match(fn, /process\.exitCode\s*=\s*2/, 'a timeout sets a failing exit code');
  // The fixed one-second wait is gone: there is no lone setTimeout(…, 1000) before the capture.
  assert.doesNotMatch(fn, /setTimeout\([^)]*,\s*1000\)\s*\)\s*;\s*\n\s*fs\.writeFileSync/);
});

test('§2.8: the menu colour is the v2 #132B4F in both themes, and the new chrome tokens exist', () => {
  assert.match(TOKENS, /--slate-600:\s*#132B4F/i);
  assert.match(TOKENS, /--chrome-menu:\s*var\(--slate-600\)/);
  // No dark-only override of --chrome-menu (Q6: the same menu colour in both themes, with an edge in dark).
  assert.equal((stripComments(TOKENS).match(/--chrome-menu\s*:/g) || []).length, 1, '--chrome-menu is defined once');
  for (const t of ['--chrome-menu-ink', '--chrome-menu-hover', '--chrome-menu-active', '--chrome-focus', '--chrome-menu-edge', '--action-fill', '--on-action-fill'])
    assert.match(TOKENS, new RegExp(`${t}\\s*:`), `${t} defined in tokens.css`);
  assert.doesNotMatch(TOKENS, /--chrome-menu-on\s*:/, '--chrome-menu-on is replaced by --chrome-menu-ink');
  assert.match(TOKENS, /--nav-w:\s*232px/);
  assert.match(TOKENS, /--nav-w-collapsed:\s*64px/);
  assert.match(TOKENS, /--action-fill:\s*light-dark\(var\(--blue-600\),\s*#2F63D6\)/i);
  assert.match(TOKENS, /--blue-600:\s*#2457C5/i);
});

test('§2.8: tokens.css is the only colour source: no hex colours in app.css, shell.js or home.js', () => {
  for (const f of ['src/renderer/app.css', 'src/renderer/shell.js', 'src/renderer/home.js']) {
    const hits = stripComments(read(f)).match(/#[0-9a-fA-F]{3,8}\b(?![-\w])/g) || [];
    // Element ids such as '#appNav' are not colours; keep only strings that are valid hex lengths and pure hex.
    const colours = hits.filter(h => /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(h));
    assert.deepEqual(colours, [], `${f}: hex colours outside tokens.css`);
  }
});

test('§2.5: in the rail every nav button keeps an accessible name (aria-label or text), and the toggle says its state', async () => {
  const b = await boot({ settings: { env: { ID: 9001, Name: 'Northwind Demo' } } });
  const nav = b.doc.getElementById('appNav');
  const buttons = [...nav.querySelectorAll('button')];
  assert.ok(buttons.length >= 8, 'client, new, 5 items and the collapse toggle');
  for (const btn of buttons) {
    const name = (btn.getAttribute('aria-label') || btn.textContent).replace(/\s+/g, ' ').trim();
    assert.ok(name.length > 1, `nav button without a name: ${btn.outerHTML.slice(0, 120)}`);
  }
  const toggle = buttons.find(x => x.hasAttribute('aria-expanded') && !x.dataset.nav);
  assert.ok(toggle, 'collapse toggle found');
  assert.match(toggle.getAttribute('aria-expanded'), /^(true|false)$/);
  b.close();
});
