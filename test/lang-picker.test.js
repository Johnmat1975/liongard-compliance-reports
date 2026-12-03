// Must-fix language-picker (2 Dec 2026): one report-language control in four places (client profile, Frameworks
// step, builder header, Issue and export), the client default resolved from the first country, stored on the profile
// and used by report:create. Synthetic data only (Northwind Demo); no Liongard calls.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { boot, viewText, buttonNamed } = require('./helpers/renderer');
const { bootBuilder } = require('./helpers/builder');
const { tempDir, fakeSafeStorage } = require('./helpers/fake-electron');
const { createStore } = require('../src/main/store');
const { createJobs } = require('../src/main/ipc/conn');
const D = require('../src/main/ipc/data');
const PROFILE = require('../src/main/ipc/profile');
const R = require('../src/main/ipc/report');
const LANG = require('../src/main/client-language');
const I18N = require('../src/main/report/i18n');
const loader = require('../src/main/report/loader');

const ROOT = path.join(__dirname, '..');
const AXE = fs.readFileSync(path.join(ROOT, 'node_modules/axe-core/axe.min.js'), 'utf8');
const NW = { ID: 9001, Name: 'Northwind Demo' };
const loaded = loader.loadDefault();

async function axe(b, label) {
  if (!b.w.axe) b.w.eval(AXE);
  const r = await b.w.axe.run(b.doc, { rules: { 'color-contrast': { enabled: false } } });
  assert.deepEqual(JSON.parse(JSON.stringify(r.violations.map(v => `${v.id} (${v.nodes.length}): ${v.nodes.slice(0, 2).map(n => n.target.join(' ')).join(' | ')}`))), [], `${label}: axe-core violations`);
}
// No snapshot: report:create returns a draft without building a model (main side only).
function ctxOf(brand = {}) {
  const ctx = {
    store: createStore(tempDir()), safeStorage: fakeSafeStorage(),
    settings: () => ({ instance: 'synth', env: NW }), saveSettings: () => ({}),
    now: () => new Date('2026-12-02T10:00:00Z'), jobs: createJobs({ tickMs: 5 }), packs: () => loaded,
    brand: () => ({ name: 'Contoso IT', ...brand }), on: () => {}, emit: async () => {},
  };
  D.setup(ctx);
  return ctx;
}
const options = sel => [...sel.querySelectorAll('option')].map(o => [o.value, o.textContent]);

// ---------- Main: the client default ----------
test('client default: first country decides (FR → fr, DE/AT/CH → de, JP → ja, US → en-US, else en-GB); saved beats Brand beats country', () => {
  const r = c => LANG.resolve({ countries: c }).language;
  assert.equal(r(['FR']), 'fr');
  assert.equal(r(['DE']), 'de'); assert.equal(r(['AT']), 'de'); assert.equal(r(['CH']), 'de');
  assert.equal(r(['JP']), 'ja'); assert.equal(r(['ES']), 'es'); assert.equal(r(['NL']), 'nl'); assert.equal(r(['IT']), 'it'); assert.equal(r(['PT']), 'pt');
  assert.equal(r(['US']), 'en-US'); assert.equal(r(['GB']), 'en-GB'); assert.equal(r(['IE', 'FR']), 'en-GB', 'the first country decides');
  assert.equal(r(['BE']), 'en-GB', 'a multi-language country stays English until the MSP picks');
  assert.equal(r(null), 'en-GB');
  assert.deepEqual(LANG.resolve({ countries: ['FR'] }), { language: 'fr', source: 'country', country: 'FR', saved: null });
  assert.equal(LANG.resolve({ countries: ['FR'], brand: { language: 'en-GB' } }).source, 'brand');
  assert.deepEqual(LANG.resolve({ saved: 'ja', countries: ['FR'], brand: { language: 'en-GB' } }).language, 'ja');
  assert.equal(LANG.resolve({ brand: { region: 'US' } }).language, 'en-US');
  assert.equal(LANG.clean('xx'), undefined, 'an unknown language is refused');
  assert.equal(LANG.clean(''), null);
  for (const l of Object.values(LANG.countryLanguages())) assert.ok(I18N.normalise(l), `${l} has a locale file`);
});

test('renderer resolve() mirrors main’s client-language.js', async () => {
  const b = await boot({ settings: { env: NW } });
  const L = b.w.LGCR_LANG;
  const cl = LANG.countryLanguages();
  const cases = [
    {}, { countries: ['FR'] }, { countries: ['US'] }, { countries: ['JP', 'GB'] }, { countries: ['BE'] }, { saved: 'de', countries: ['FR'] },
    { brand: { language: 'en-US' }, countries: ['FR'] }, { brand: { region: 'US' } }, { brand: { region: 'US' }, countries: ['GB'] },
  ];
  for (const c of cases) {
    const m = LANG.resolve(c);
    const r = L.resolve({ saved: c.saved, countries: c.countries, countryLanguages: cl, brandLanguage: c.brand && c.brand.language, brandRegion: c.brand && c.brand.region });
    assert.deepEqual({ language: r.language, source: r.source, country: r.country }, { language: m.language, source: m.source, country: m.country }, JSON.stringify(c));
  }
  b.close();
});

test('profile IPC: get carries the resolved language and the picker list; save { language } alone keeps the answers; a bad code is refused', () => {
  const ctx = ctxOf();
  assert.deepEqual(PROFILE.handlers.get(null, ctx), { envId: 9001, profile: null, updatedAt: null, readOnly: false, mismatch: false }, 'without the flag the shape is unchanged');
  let g = PROFILE.handlers.get({ languages: true }, ctx);
  assert.deepEqual(g.reportLanguage, { language: 'en-GB', source: 'default', country: null, saved: null });
  assert.ok(g.languages.some(l => l.code === 'fr' && l.reviewed === false), 'catalogue with the review state');
  assert.equal(g.countryLanguages.FR, 'fr');
  PROFILE.handlers.save({ profile: { countries: ['FR'] } }, ctx);
  g = PROFILE.handlers.get({ languages: true }, ctx);
  assert.equal(g.reportLanguage.language, 'fr');
  assert.equal(g.reportLanguage.source, 'country');
  assert.equal(g.language, null);
  const s = PROFILE.handlers.save({ language: 'de' }, ctx);
  assert.equal(s.language, 'de');
  g = PROFILE.handlers.get({ languages: true }, ctx);
  assert.deepEqual(g.profile.countries, ['FR'], 'the answers are untouched');
  assert.equal(g.reportLanguage.language, 'de'); assert.equal(g.reportLanguage.source, 'client');
  PROFILE.handlers.save({ profile: { countries: ['GB'] } }, ctx);
  assert.equal(PROFILE.handlers.get({ languages: true }, ctx).language, 'de', 'saving the answers keeps the language');
  PROFILE.handlers.save({ profile: { countries: ['GB'] }, language: null }, ctx);
  assert.equal(PROFILE.handlers.get({ languages: true }, ctx).reportLanguage.language, 'en-GB', 'null = automatic again');
  assert.throws(() => PROFILE.handlers.save({ language: 'klingon' }, ctx), /Bad report language/);
  // A language saved before any profile: the profile still reads as not answered.
  const fresh = ctxOf();
  PROFILE.handlers.save({ language: 'ja' }, fresh);
  const f = PROFILE.handlers.get({ languages: true }, fresh);
  assert.equal(f.profile, null);
  assert.equal(f.reportLanguage.language, 'ja');
});

test('report:create starts in the client default: saved language, else Brand, else first country; the payload still wins', () => {
  const lang = (save, brand = {}, payload = {}) => {
    const ctx = ctxOf(brand);
    if (save) PROFILE.handlers.save(save, ctx);
    return R.handlers.create({ frameworks: ['ce'], ...payload }, ctx).draft.language;
  };
  assert.equal(lang({ profile: { countries: ['FR'] } }), 'fr');
  assert.equal(lang({ profile: { countries: ['JP'] } }), 'ja');
  assert.equal(lang({ profile: { countries: ['GB'] }, language: 'de' }), 'de', 'the client’s saved default');
  assert.equal(lang({ profile: { countries: ['FR'] } }, { language: 'en-GB' }), 'en-GB', 'Brand beats the inferred country');
  assert.equal(lang({ profile: { countries: ['FR'] }, language: 'es' }, { language: 'en-GB' }), 'es', 'the client choice beats Brand');
  assert.equal(lang({ profile: { countries: ['FR'] } }, {}, { language: 'en-US' }), 'en-US', 'the payload wins');
});

// ---------- 1. Client profile ----------
test('Profile: "Default report language" with an automatic option that names the resolved language and follows the first country', async () => {
  const b = await boot({ settings: { env: NW } });
  await b.App.go('profile'); await b.settle(10);
  const $ = id => b.doc.getElementById(id);
  const sel = $('pfLang');
  assert.ok(sel, 'the field renders');
  assert.equal(b.doc.querySelector('label[for="pfLang"]').textContent, 'Default report language');
  assert.ok(b.calls.some(c => c.name === 'profile:get' && c.payload && c.payload.languages === true), 'the profile asks main for the language fields');
  assert.match($('pfLang-h').textContent, /The app itself stays in English/);
  assert.equal(sel.getAttribute('aria-describedby'), 'pfLang-h');
  const opts = options(sel);
  assert.equal(opts[0][0], '');
  assert.match(opts[0][1], /^Automatic: English \(UK\)/);
  assert.doesNotMatch(sel.textContent, /Not chosen/);
  assert.match(opts.find(([v]) => v === 'fr')[1], /^Français \(French\) \(machine-translated, not yet reviewed\)$/);
  assert.match(opts.find(([v]) => v === 'ja')[1], /^日本語 \(Japanese\)/);
  assert.equal(opts.find(([v]) => v === 'en-GB')[1], 'English (UK)');
  // Tick France: the automatic option follows.
  $('pq-countries-FR').checked = true; $('pq-countries-FR').dispatchEvent(new b.w.Event('change', { bubbles: true }));
  assert.match(sel.querySelector('option[value=""]').textContent, /^Automatic: Français \(French\), from client country FR \(machine-translated, not yet reviewed\)$/);
  await axe(b, 'profile with language');
  // Choose German and save: sent with the profile.
  sel.value = 'de';
  $('profileForm').dispatchEvent(new b.w.Event('submit', { cancelable: true })); await b.settle(10);
  const call = b.calls.find(c => c.name === 'profile:save');
  assert.equal(call.payload.language, 'de');
  assert.deepEqual(call.payload.profile.countries, ['FR']);
  b.close();
});

test('Profile: automatic stays automatic (language null); a saved client language is preselected', async () => {
  let b = await boot({ settings: { env: NW } });
  await b.App.go('profile'); await b.settle(10);
  b.doc.getElementById('pq-countries-GB').checked = true;
  b.doc.getElementById('profileForm').dispatchEvent(new b.w.Event('submit', { cancelable: true })); await b.settle(10);
  assert.equal(b.calls.find(c => c.name === 'profile:save').payload.language, null);
  b.close();
  b = await boot({ settings: { env: NW }, profile: { envId: 9001, profile: { schema: 1, countries: ['GB'] }, updatedAt: '2026-11-01T00:00:00Z', readOnly: false, mismatch: false, language: 'ja' } });
  await b.App.go('profile'); await b.settle(10);
  assert.equal(b.doc.getElementById('pfLang').value, 'ja');
  assert.match(b.doc.getElementById('pfLang').querySelector('option[value=""]').textContent, /English \(UK\), from client country GB/);
  b.close();
});

// ---------- 2. Frameworks step ----------
test('Frameworks: "Report language: English (UK), from client country GB · Change"; Change opens the picker, a pick saves the client default', async () => {
  const b = await boot({ settings: { env: NW }, profile: { envId: 9001, profile: { schema: 1, countries: ['GB'] }, updatedAt: '2026-11-01T00:00:00Z', readOnly: false, mismatch: false } });
  await b.App.go('frameworks'); await b.settle(12);
  const row = b.doc.getElementById('fwLang');
  assert.ok(row, 'the language row renders');
  assert.equal(row.getAttribute('role'), 'group');
  assert.equal(row.getAttribute('aria-label'), 'Report language');
  assert.match(row.textContent.replace(/\s+/g, ' '), /Report language: English \(UK\), from client country GB · Change/);
  assert.match(row.textContent, /The app itself stays in English/);
  // It sits under the framework list, before the Continue button.
  const list = b.doc.querySelector('#fwForm fieldset.app-qs');
  assert.ok(list.compareDocumentPosition(row) & b.w.Node.DOCUMENT_POSITION_FOLLOWING);
  assert.ok(row.compareDocumentPosition(b.doc.getElementById('fwNext')) & b.w.Node.DOCUMENT_POSITION_FOLLOWING);
  const change = b.doc.getElementById('fwLang-change');
  assert.equal(change.tagName, 'BUTTON'); assert.equal(change.getAttribute('type'), 'button');
  assert.equal(change.getAttribute('aria-expanded'), 'false');
  assert.equal(b.doc.getElementById('fwLang-box').hidden, true);
  change.click(); await b.settle(2);
  assert.equal(change.getAttribute('aria-expanded'), 'true');
  const sel = b.doc.getElementById('fwLang-sel');
  assert.equal(b.doc.activeElement, sel, 'focus moves into the picker');
  assert.ok(b.doc.querySelector('label[for="fwLang-sel"]'));
  assert.match(sel.querySelector('option[value=""]').textContent, /^Automatic: English \(UK\), from client country GB$/);
  await axe(b, 'frameworks with the language picker open');
  // Escape closes without saving and returns focus.
  sel.dispatchEvent(new b.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  assert.equal(b.doc.getElementById('fwLang-box').hidden, true);
  assert.equal(b.doc.activeElement, change);
  assert.ok(!b.calls.some(c => c.name === 'profile:save' && 'language' in (c.payload || {})));
  // Pick French.
  change.click(); await b.settle(2);
  const sel2 = b.doc.getElementById('fwLang-sel');
  sel2.value = 'fr'; sel2.dispatchEvent(new b.w.Event('change')); await b.settle(6);
  assert.deepEqual(b.calls.filter(c => c.name === 'profile:save').pop().payload, { language: 'fr' });
  assert.match(row.textContent, /Français \(French\) \(machine-translated, not yet reviewed\), this client’s default/);
  assert.equal(b.doc.getElementById('fwLang-box').hidden, true);
  assert.equal(b.doc.activeElement, change, 'focus back on Change');
  b.close();
});

test('Frameworks: a failed save keeps the picker open and says why', async () => {
  const b = await boot({ settings: { env: NW }, profileSave: new Error('Secure storage is unavailable.') });
  await b.App.go('frameworks'); await b.settle(12);
  b.doc.getElementById('fwLang-change').click(); await b.settle(2);
  const sel = b.doc.getElementById('fwLang-sel');
  sel.value = 'de'; sel.dispatchEvent(new b.w.Event('change')); await b.settle(6);
  assert.equal(b.doc.getElementById('fwLang-box').hidden, false);
  assert.match(b.doc.getElementById('fwLang-box').textContent, /The language wasn’t changed\. Secure storage is unavailable\./);
  assert.match(b.doc.getElementById('fwLang').textContent, /English \(UK\)/, 'the line is unchanged');
  b.close();
});

// ---------- 3. Builder ----------
test('Builder: "Report language: English (UK) · Change" under the header saves the draft language; the Cover field stays', async () => {
  const b = await bootBuilder();
  await b.open();
  const doc = b.doc;
  const row = doc.getElementById('bldLang');
  assert.ok(row);
  assert.match(row.textContent.replace(/\s+/g, ' '), /Report language: English \(UK\) · Change/);
  const change = doc.getElementById('bldLang-change');
  change.click(); await b.settle(2);
  const sel = doc.getElementById('bldLang-sel');
  assert.equal(doc.activeElement, sel);
  assert.equal(sel.value, 'en-GB');
  assert.equal(sel.querySelector('option[value=""]'), null, 'no empty option on a draft that has a language');
  sel.value = 'fr'; sel.dispatchEvent(new b.w.Event('change')); await b.settle(14);
  assert.deepEqual(b.calls.filter(c => c.name === 'report:save').pop().payload.ops, [{ op: 'meta', language: 'fr' }]);
  assert.match(doc.getElementById('bldLang').textContent, /Français \(French\) \(machine-translated, not yet reviewed\)/);
  assert.equal(doc.activeElement.id, 'bldLang-change', 'focus back on Change');
  // The Cover field is still there and agrees.
  b.w.LGCR_BUILDER && [...doc.querySelectorAll('[data-fk]')].find(el => el.dataset.fk === 'sec:cover').click(); await b.settle(4);
  const cv = doc.getElementById('cvLang');
  assert.equal(cv.value, 'fr');
  assert.doesNotMatch(cv.textContent, /Not chosen/);
  assert.match(doc.getElementById('cvLang-h').textContent, /The app itself stays in English/);
  await axe(b, 'builder with language row');
  b.close();
});

// ---------- 4. Issue and export ----------
test('Issue and export: "Language: English (UK) · Change" before anything is issued; a change saves and re-runs the pre-flight', async () => {
  const b = await bootBuilder();
  await b.open();
  const doc = b.doc;
  buttonNamed(doc, /^Issue and export…$/).click(); await b.settle(14);
  assert.equal(b.App.currentScreen(), 'issue');
  const row = doc.getElementById('xpLang');
  assert.match(row.textContent.replace(/\s+/g, ' '), /Language: English \(UK\) · Change/);
  assert.match(row.textContent, /The app itself stays in English/);
  assert.ok(row.compareDocumentPosition(doc.getElementById('issueBtn')) & b.w.Node.DOCUMENT_POSITION_FOLLOWING, 'shown before Issue');
  doc.getElementById('xpLang-change').click(); await b.settle(2);
  const sel = doc.getElementById('xpLang-sel');
  sel.value = 'ja'; sel.dispatchEvent(new b.w.Event('change')); await b.settle(20);
  assert.deepEqual(b.calls.filter(c => c.name === 'report:save').pop().payload.ops, [{ op: 'meta', language: 'ja' }]);
  assert.match(doc.getElementById('xpLang').textContent, /日本語 \(Japanese\) \(machine-translated, not yet reviewed\)/);
  assert.equal(doc.activeElement.id, 'xpLang-change');
  assert.ok(b.calls.filter(c => c.name === 'report:preflight').length >= 2, 'the pre-flight ran again');
  await axe(b, 'issue with language row');
  b.close();
});

// ---------- Shared: styling ----------
test('the language row uses tokens only (light and dark), and every place uses the shared component', () => {
  const css = fs.readFileSync(path.join(ROOT, 'src/renderer/app.css'), 'utf8');
  const rules = css.split('\n').filter(l => /^\.app-lang|^\.app-card \.app-lang/.test(l));
  assert.ok(rules.length >= 5);
  for (const r of rules) assert.doesNotMatch(r, /#[0-9a-f]{3,8}\b|rgb\(/i, `${r}: colours come from tokens.css`);
  for (const f of ['profile.js', 'frameworks.js', 'builder/screen.js', 'builder/issue.js', 'builder/editor.js']) {
    assert.match(fs.readFileSync(path.join(ROOT, 'src/renderer', f), 'utf8'), /LGCR_LANG/, `${f} uses lang-picker.js`);
  }
  assert.match(fs.readFileSync(path.join(ROOT, 'src/renderer/index.html'), 'utf8'), /<script src="lang-picker\.js"><\/script>/);
});
