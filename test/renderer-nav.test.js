// UI review 2026-12-01 (U1, U11): the left nav, the client switcher in it, the header clean-up, and the routing rules
// the shell keeps (goBack fallback, 30-entry cap, back cleared on a client change, the gate's `next` round-trip,
// latest-wins). jsdom, synthetic data only. jsdom has no layout, so the rail and drawer rules are checked in the CSS.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { boot, viewText } = require('./helpers/renderer');
const C = require('./helpers/contrast');

const NW = { ID: 9001, Name: 'Northwind Demo' };
const ROOT = path.join(__dirname, '..');
const AXE = fs.readFileSync(path.join(ROOT, 'node_modules/axe-core/axe.min.js'), 'utf8');
const APP = fs.readFileSync(path.join(ROOT, 'src/renderer/app.css'), 'utf8');
const DRAFTS = [
  { id: 'rep-1', state: 'draft', title: 'Q4', frameworks: ['ce'], updatedAt: '2026-11-28T10:00:00Z' },
  { id: 'rep-2', state: 'draft', frameworks: ['cis-ig1'], updatedAt: '2026-11-20T10:00:00Z' },
  { id: 'rep-3', state: 'issued', frameworks: ['ce'] },
];
const lit = doc => [...doc.querySelectorAll('#appNav [aria-current="page"]')].map(b => b.dataset.nav);
async function axe(b, label) {
  if (!b.w.axe) b.w.eval(AXE);
  const r = await b.w.axe.run(b.doc, { rules: { 'color-contrast': { enabled: false } } });
  assert.deepEqual(JSON.parse(JSON.stringify(r.violations.map(v => `${v.id}: ${v.nodes.slice(0, 2).map(n => n.target.join(' ')).join(' | ')}`))), [], `${label}: axe-core violations`);
}

test('left nav: real buttons in labelled lists, in the DOM between the bar and main; the bar keeps logo, flag and theme', async () => {
  const b = await boot({ settings: { env: NW } });
  const nav = b.doc.getElementById('appNav');
  assert.equal(nav.tagName, 'NAV');
  assert.equal(nav.getAttribute('aria-label'), 'Main');
  assert.equal(nav.hidden, false);
  // DOM order: header, nav, main (no CSS `order`), so tab order is bar → nav → content and the skip link jumps past it.
  const header = b.doc.querySelector('header.app-bar'), main = b.doc.getElementById('main');
  assert.ok(header.compareDocumentPosition(nav) & b.w.Node.DOCUMENT_POSITION_FOLLOWING);
  assert.ok(nav.compareDocumentPosition(main) & b.w.Node.DOCUMENT_POSITION_FOLLOWING);
  assert.equal(nav.querySelectorAll('a').length, 0, 'no links in the nav');
  assert.equal(nav.querySelectorAll('[role=menu],[role=menuitem],[aria-selected],div[role=button]').length, 0, 'page navigation, not a menu');
  const items = [...nav.querySelectorAll('[data-nav]')];
  for (const i of items) { assert.equal(i.tagName, 'BUTTON'); assert.equal(i.getAttribute('type'), 'button'); }
  assert.deepEqual(items.map(i => i.dataset.nav), ['client', 'new', 'home', 'drafts', 'history', 'drift', 'brand', 'settings']);
  assert.deepEqual([...nav.querySelectorAll('.app-nav-list')].map(ul => b.doc.getElementById(ul.getAttribute('aria-labelledby')).textContent), ['Reports', 'Workspace']);
  assert.deepEqual([...nav.querySelectorAll('.app-nav-list .app-nav-l')].map(l => l.textContent), ['Home', 'Drafts', 'Report history', 'Drift report', 'Brand', 'Settings']);
  // The bar: no client pill, no Settings button.
  assert.equal(b.doc.getElementById('clientPill'), null);
  assert.equal(b.doc.getElementById('settingsBtn'), null);
  assert.ok(header.querySelector('.app-theme'), 'theme switch stays in the bar');
  await axe(b, 'home with nav');
  b.close();
});

test('left nav: aria-current follows the screen, including the sub-screen map; New report shows the step badge', async () => {
  const b = await boot({ settings: { env: NW } });
  assert.deepEqual(lit(b.doc), ['home']);
  const want = [
    ['drafts', {}, ['drafts']], ['builder', {}, ['drafts']], ['history', {}, ['history']], ['version', { reportId: 'x' }, ['history']],
    ['compare', { reportId: 'x' }, ['history']], ['brand', {}, ['brand']], ['settings', {}, ['settings']],
    ['client', { purpose: 'new' }, ['new']], ['client', { purpose: 'switch' }, []], ['profile', {}, ['new']], ['frameworks', {}, ['new']],
  ];
  for (const [id, params, exp] of want) {
    await b.App.go(id, params); await b.settle(4);
    assert.deepEqual(lit(b.doc), exp, `${id} ${JSON.stringify(params)}`);
    assert.equal(b.doc.querySelector('#navClient').hasAttribute('aria-current'), false, 'the switcher is never "current"');
  }
  // On Frameworks (step 3), New report says so: a visual badge and screen-reader text.
  const nb = b.doc.getElementById('navNew');
  assert.equal(nb.querySelector('.app-nav-step').textContent, '3/5');
  assert.equal(nb.querySelector('.app-nav-step').getAttribute('aria-hidden'), 'true');
  assert.match(nb.textContent, /New report, step 3 of 5/);
  await b.App.go('home'); await b.settle(4);
  assert.equal(nb.querySelector('.app-nav-step').hidden, true);
  assert.doesNotMatch(nb.textContent, /step/);
  // A screen's own `nav` key wins over the shell's map.
  b.App.register('xtra', { title: 'Extra', needs: 'key', nav: 'brand', render(v) { v.append(b.App.pageHead('Extra')); } });
  await b.App.go('xtra'); await b.settle(4);
  assert.deepEqual(lit(b.doc), ['brand']);
  b.close();
});

test('left nav: every item goes through App.go, so the gate still applies; New report starts a fresh wizard at Client', async () => {
  const b = await boot();   // a key, no client
  b.doc.querySelector('[data-nav="drafts"]').click(); await b.settle(10);
  assert.equal(b.App.currentScreen(), 'client', 'Drafts needs a client: the picker opens first');
  b.doc.querySelector('[data-nav="settings"]').click(); await b.settle(10);
  assert.equal(b.App.currentScreen(), 'settings');
  const w = b.App.wizardFor(9001); w.frameworks.push('ce');
  b.doc.getElementById('navNew').click(); await b.settle(10);
  assert.equal(b.App.currentScreen(), 'client');
  assert.match(viewText(b.doc), /Pick a client/);
  assert.deepEqual(lit(b.doc), ['new']);
  assert.deepEqual([...b.App.wizardFor(9001).frameworks], [], 'newReport() resets the wizard');
  assert.ok(!b.doc.getElementById('appNav').contains(b.doc.activeElement), 'focus is not moved into the nav on navigation');
  b.doc.querySelector('[data-nav="brand"]').click(); await b.settle(10);
  assert.equal(b.doc.activeElement.tagName, 'H1', 'focus goes to the new screen’s h1');
  b.close();
});

test('left nav: hidden with no key (Connect is full width); the Drafts badge counts the current client’s drafts', async () => {
  const a = await boot({ settings: { hasKey: false, synth: false, instance: '' } });
  assert.equal(a.doc.getElementById('appNav').hidden, true);
  assert.equal(a.doc.getElementById('navMenuBtn').hidden, true);
  a.close();
  const none = await boot();
  assert.equal(none.doc.querySelector('[data-nav="drafts"] .app-nav-badge').hidden, true, 'no client, no badge');
  assert.ok(!none.calls.some(c => c.name === 'report:list'), 'no report data is asked for without a client');
  none.close();
  const b = await boot({ settings: { env: NW }, reports: DRAFTS });
  const d = b.doc.querySelector('[data-nav="drafts"]');
  assert.equal(d.querySelector('.app-nav-badge').hidden, false);
  assert.equal(d.querySelector('.app-nav-badge').textContent, '2');
  assert.equal(d.getAttribute('aria-label'), 'Drafts, 2 for Northwind Demo');
  b.close();
  const z = await boot({ settings: { env: NW }, reports: [DRAFTS[2]] });
  assert.equal(z.doc.querySelector('[data-nav="drafts"] .app-nav-badge').hidden, true, 'no badge at 0');
  assert.equal(z.doc.querySelector('[data-nav="drafts"]').hasAttribute('aria-label'), false);
  z.close();
});

test('client switcher: a non-modal popover with search, Recent and All clients; Esc closes and returns focus', async () => {
  const b = await boot({ settings: { env: NW } });
  const sw = b.doc.getElementById('navClient');
  const pop = b.doc.getElementById('navClientPop');
  assert.equal(sw.getAttribute('aria-controls'), 'navClientPop');
  assert.equal(sw.getAttribute('aria-expanded'), 'false');
  assert.equal(pop.hidden, true);
  sw.click(); await b.settle(10);
  assert.equal(sw.getAttribute('aria-expanded'), 'true');
  assert.equal(pop.hidden, false);
  assert.equal(b.doc.activeElement.id, 'navClientSearch');
  assert.ok(!pop.closest('dialog') && pop.getAttribute('aria-modal') !== 'true', 'non-modal');
  assert.match(pop.textContent, /Recent.*Northwind Demo/);
  await axe(b, 'switcher open');
  // Search filters the live env list (read once); the results are buttons.
  const q = b.doc.getElementById('navClientSearch');
  q.value = 'harb'; q.dispatchEvent(new b.w.Event('input'));
  const hits = [...pop.querySelectorAll('#navClientHits button')];
  assert.deepEqual(hits.map(x => x.querySelector('.app-nav-pop-n').textContent), ['Harbour Lane Dental']);
  assert.equal(b.calls.filter(c => c.name === 'envs:list').length, 1);
  // Esc closes and puts focus back on the switcher.
  q.dispatchEvent(new b.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(pop.hidden, true);
  assert.equal(sw.getAttribute('aria-expanded'), 'false');
  assert.equal(b.doc.activeElement, sw);
  // A click outside closes it too.
  sw.click(); await b.settle(4);
  b.doc.getElementById('view').dispatchEvent(new b.w.MouseEvent('mousedown', { bubbles: true }));
  assert.equal(pop.hidden, true);
  b.close();
});

test('client switcher: a switch stays in the same section, clears the back stack, and fills Recent', async () => {
  const b = await boot({ settings: { env: NW } });
  await b.App.go('settings'); await b.App.go('history'); await b.settle(6);
  const pickFromPop = async name => {
    b.doc.getElementById('navClient').click(); await b.settle(10);
    const q = b.doc.getElementById('navClientSearch');
    q.value = name; q.dispatchEvent(new b.w.Event('input'));
    b.doc.querySelector('#navClientHits button').click(); await b.settle(12);
  };
  await pickFromPop('Harbour');
  assert.deepEqual(b.calls.filter(c => c.name === 'env:select').pop().payload, { ID: 9002, Name: 'Harbour Lane Dental' });
  assert.equal(b.App.currentScreen(), 'history', 'Report history stays Report history');
  assert.equal(b.doc.querySelector('#navClient .app-nav-client-n').textContent, 'Harbour Lane Dental');
  await b.App.goBack(); await b.settle(6);
  assert.equal(b.App.currentScreen(), 'home', 'the back stack was cleared: Back falls back to Home, not the old client’s Settings');
  // Recent lists the clients used this session, most recent first.
  b.doc.getElementById('navClient').click(); await b.settle(10);
  assert.deepEqual([...b.doc.querySelectorAll('#navClientHits .app-nav-pop-n')].map(x => x.textContent), ['Harbour Lane Dental', 'Northwind Demo']);
  b.doc.getElementById('navClientSearch').dispatchEvent(new b.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  // From the builder, a switch goes to Drafts (the builder holds the old client's reportId).
  await b.App.go('builder'); await b.settle(6);
  await pickFromPop('Northwind');
  assert.equal(b.App.currentScreen(), 'drafts');
  // From a wizard step, a switch restarts the wizard at Profile for the new client.
  await b.App.go('frameworks'); await b.settle(6);
  b.App.wizardFor(9001).frameworks.push('ce');
  await pickFromPop('Riverside');
  assert.equal(b.App.currentScreen(), 'profile');
  assert.deepEqual([...b.App.wizardFor(9001).frameworks], []);
  b.close();
});

test('collapse toggle: aria-expanded, remembered per viewer; the rail is forced on builder/Issue and narrow windows (CSS)', async () => {
  const b = await boot({ settings: { env: NW } });
  const t = b.doc.getElementById('navToggle');
  assert.equal(t.getAttribute('aria-expanded'), 'true');
  assert.equal(t.textContent, 'Collapse menu');
  t.click();
  assert.ok(b.doc.body.classList.contains('nav-collapsed'));
  assert.equal(t.getAttribute('aria-expanded'), 'false');
  assert.equal(t.textContent, 'Expand menu');
  // jsdom's file:// page has no localStorage (it throws, as in a private window): the toggle still works, unsaved.
  let ls = null; try { ls = b.w.localStorage; } catch {}
  if (ls) assert.equal(ls.getItem('lgcr-nav'), 'rail');
  t.click();
  assert.equal(b.doc.body.classList.contains('nav-collapsed'), false);
  if (ls) assert.equal(ls.getItem('lgcr-nav'), null);
  await b.App.go('builder'); await b.settle(4);
  assert.equal(b.doc.body.dataset.screen, 'builder');
  const css = APP.replace(/\/\*[\s\S]*?\*\//g, '');
  const rail = 'body:is(.nav-collapsed,.nav-narrow,.is-builder,[data-screen="builder"],[data-screen="issue"]) .app-nav{--nav-current-w:var(--nav-w-collapsed)';
  assert.ok(css.includes(rail), 'the rail is a CSS rule keyed on the screen, not JS in the builder');
  assert.match(css, /@media \(max-width:900px\)\{[\s\S]*body\.nav-open \.app-nav\{display:flex\}/, 'the drawer at ≤ 900px');
  assert.match(css, /@container view \(max-width:1099px\)/, 'builder columns follow the content width');
  assert.doesNotMatch(css, /@media \(max-width:1279px\)/, 'no window query for the builder any more');
  b.close();
});

test('shell routing: goBack falls back to Home, the stack is capped at 30, latest navigation wins, gate next round-trips', async () => {
  const b = await boot({ settings: { env: NW } });
  await b.App.goBack(); await b.settle(4);
  assert.equal(b.App.currentScreen(), 'home', 'an empty stack falls back to Home');
  for (let i = 0; i < 40; i++) await b.App.go(i % 2 ? 'brand' : 'settings');
  let steps = 0;
  while (steps < 50) { await b.App.goBack(); steps++; if (b.App.currentScreen() === 'home') break; }
  assert.ok(steps >= 30 && steps <= 31, `30 entries kept (${steps} backs to reach Home)`);
  // Latest wins: two go() calls in a row end on the second.
  const p1 = b.App.go('settings'), p2 = b.App.go('brand');
  await Promise.all([p1, p2]); await b.settle(6);
  assert.equal(b.App.currentScreen(), 'brand');
  assert.equal(b.doc.body.dataset.ready, '1', 'U5: the shell flags the screen as ready once render resolves');
  b.close();
  // Gate: a client-scoped screen with no client opens the picker, then comes back to it.
  const c = await boot();
  await c.App.go('drafts'); await c.settle(6);
  assert.equal(c.App.currentScreen(), 'client');
  [...c.doc.querySelectorAll('#clientList button')].find(x => /Northwind/.test(x.textContent)).click(); await c.settle(12);
  assert.equal(c.App.currentScreen(), 'drafts');
  c.close();
});

test('U5: a failed settings refresh keeps the last known chrome (never repaints as "no key")', async () => {
  const b = await boot({ settings: { env: NW } });
  b.lgcr.conn.settings = async () => { throw new Error('IPC down'); };
  await b.App.go('settings'); await b.settle(6);
  assert.equal(b.App.currentScreen(), 'settings');
  assert.equal(b.doc.body.classList.contains('is-firstrun'), false);
  assert.equal(b.doc.getElementById('appNav').hidden, false);
  assert.equal(b.doc.querySelector('#navClient .app-nav-client-n').textContent, 'Northwind Demo');
  b.close();
});

test('wizard step bar: with a `done` list, a skipped earlier step says "to do" and is not marked done', async () => {
  const b = await boot({ settings: { env: NW } });
  const bar = b.App.steps('collect', { done: ['client', 'profile'] });
  const li = [...bar.querySelectorAll('li')];
  assert.deepEqual(li.map(x => x.className), ['is-done', 'is-done', 'is-todo is-open', 'is-current', 'is-todo']);
  assert.match(li[2].textContent, /Frameworks.*to do/);
  assert.equal(li[2].querySelector('button').getAttribute('type'), 'button');
  // Without `done`, the v0.1 behaviour: everything before the current step is done.
  assert.deepEqual([...b.App.steps('collect').querySelectorAll('li')].map(x => x.className), ['is-done', 'is-done', 'is-done', 'is-current', 'is-todo']);
  b.close();
});

for (const theme of ['light', 'dark']) {
  test(`left nav contrast (${theme}): menu text, focus ring and filled primaries`, () => {
    const bad = [];
    for (const [fg, bg, min, where] of [
      ['--chrome-focus', '--chrome-menu', 4.5, 'active item text and the white focus ring on the menu'],
      ['--chrome-menu-ink', '--chrome-menu', 4.5, 'resting nav items'],
      ['--chrome-menu-muted', '--chrome-menu', 3, 'group headings (large, letter-spaced caps)'],
      ['--on-action-fill', '--action-fill', 4.5, 'primary buttons and New report (U4)'],
      ['--on-action-fill', '--action-fill-hover', 4.5, 'primary hover'],
      ['--chrome-bar', '--chrome-focus', 4.5, 'pressed theme chip on the bar'],
    ]) {
      const r = C.ratio(fg, bg, theme);
      if (r < min) bad.push(`${fg} on ${bg} = ${r.toFixed(2)} < ${min} (${where})`);
    }
    assert.deepEqual(bad, []);
  });
}

test('U6: leaving the builder through the nav keeps typed text (type, click Report history at once, reopen)', async () => {
  const { bootBuilder } = require('./helpers/builder');
  const b = await bootBuilder();
  await b.open();
  const ta = b.doc.getElementById('sumNarrative');
  ta.focus();
  ta.value = 'Typed just before leaving through the nav.';
  ta.dispatchEvent(new b.w.Event('input', { bubbles: true }));
  b.doc.querySelector('#appNav [data-nav="history"]').click();
  await b.settle(12);
  assert.equal(b.App.currentScreen(), 'history');
  await b.open();
  assert.equal(b.doc.getElementById('sumNarrative').value, 'Typed just before leaving through the nav.');
  b.close();
});
