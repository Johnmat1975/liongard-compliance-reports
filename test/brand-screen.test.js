// WP13: the Brand screen (S9) in jsdom over the real brand handlers. AC-18 (UI live ratios and the collision rule,
// status chips fixed), AC-04 (the rejected-logo message), the alt-text rule (GR-12), and the client logo.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { viewText, buttonNamed } = require('./helpers/renderer');
const { boot13 } = require('./helpers/wp13');
const { solidPng, exifJpeg, SVG_AS_PNG } = require('./helpers/fake-image');
const BRAND = require('../src/main/report/brand');

const ROOT = path.join(__dirname, '..');
const AXE = fs.readFileSync(path.join(ROOT, 'node_modules/axe-core/axe.min.js'), 'utf8');
async function axe(b, label) {
  if (!b.w.axe) b.w.eval(AXE);
  const r = await b.w.axe.run(b.doc, { rules: { 'color-contrast': { enabled: false } } });
  assert.deepEqual(JSON.parse(JSON.stringify(r.violations.map(v => `${v.id} (${v.nodes.length}): ${v.nodes.slice(0, 2).map(n => n.target.join(' ')).join(' | ')}`))), [], `${label}: axe-core violations`);
}
const $ = (b, id) => b.doc.getElementById(id);
const type = async (b, el, value) => { el.value = value; el.dispatchEvent(new b.w.Event('input', { bubbles: true })); await b.settle(8); };
const ratioRow = (b, id) => b.doc.querySelector(`#brRatios tr[data-ratio="${id}"]`);
const ratioOf = row => Number(row.querySelector('.app-num').textContent.replace(':1', ''));
const chipClasses = b => [...b.doc.querySelectorAll('.app-br-fixed .app-chip')].map(c => `${c.className}|${c.textContent}`);

test('S9 renders every section, labelled, axe-clean; one h1; no placeholders', async () => {
  const b = await boot13({ snapshot: false });
  await b.App.go('brand'); await b.settle(10);
  assert.equal(b.App.currentScreen(), 'brand');
  const t = viewText(b.doc);
  for (const s of ['Your company', 'Logo', 'Brand colour', 'Disclaimer', 'Sign-off defaults', 'Client logo: Northwind Demo']) assert.match(t, new RegExp(s));
  assert.match(t, /Add your MSP name/, 'the name nudge');
  assert.equal(b.doc.querySelectorAll('#view h1').length, 1);
  for (const i of b.doc.querySelectorAll('#view input, #view select, #view textarea')) assert.ok((i.id && b.doc.querySelector(`label[for="${i.id}"]`)) || i.getAttribute('aria-label'), `${i.id} labelled`);
  for (const x of b.doc.querySelectorAll('#view button')) assert.equal(x.getAttribute('type'), 'button');
  assert.doesNotMatch(t, /\bundefined\b|\bNaN\b|\[object Object\]|\bnull\b/);
  await axe(b, 'brand');
  b.close();
});

test('AC-18 (UI): #FFD100 gives heading ink ≥ 4.5:1 and navy text on the band; #E30613 triggers the collision rule; status chips never change', async () => {
  const b = await boot13({ snapshot: false });
  await b.App.go('brand'); await b.settle(10);
  const chipsBefore = chipClasses(b);
  assert.deepEqual(chipsBefore.map(c => c.split('|')[1].replace(/^\W+/, '').trim()), ['PASS', 'IN PART', 'FAIL', 'ATTESTED', 'NO EVIDENCE']);

  await type(b, $(b, 'brColor'), '#FFD100');
  const yellow = BRAND.brandSlot('#FFD100');
  assert.ok(ratioOf(ratioRow(b, 'ink')) >= 4.5, 'heading ink at least 4.5:1');
  assert.equal(ratioOf(ratioRow(b, 'ink')), yellow.ratios.ink, 'the same maths the report uses');
  assert.match(ratioRow(b, 'ink').textContent, /Meets 4\.5:1/);
  assert.equal(ratioOf(ratioRow(b, 'onBrand')), yellow.ratios.onBrand);
  const cover = b.doc.querySelector('.app-br-cover');
  assert.match(cover.getAttribute('style'), /background:#FFD100/i);
  assert.match(cover.getAttribute('style'), new RegExp(`color:${BRAND.NAVY}`, 'i'), 'navy text on the yellow band');
  assert.doesNotMatch(viewText(b.doc), /Close to the/);
  assert.equal($(b, 'brColorPick').value, '#ffd100', 'the picker follows the typed value');
  assert.deepEqual(chipClasses(b), chipsBefore, 'chips unchanged by a yellow brand');

  await type(b, $(b, 'brColor'), '#E30613');
  assert.match(viewText(b.doc), /Close to the FAIL red/);
  assert.match(viewText(b.doc), /used on the cover and rules only/);
  assert.match(ratioRow(b, 'ink').textContent, /Headings \(kept dark: see below\)/);
  assert.equal(b.doc.querySelector('.app-br-head').getAttribute('style').match(/color:(#[0-9A-F]{6})/i)[1].toUpperCase(), BRAND.INK, 'headings fall back to the report ink');
  assert.deepEqual(chipClasses(b), chipsBefore, 'chips unchanged by a red brand');
  // Live preview saves nothing; Save does.
  assert.equal(b.ctx.brand().color, null);
  assert.ok(b.calls.filter(c => c.name === 'brand:get').some(c => c.payload && c.payload.color === '#E30613'));
  $(b, 'brSave').click(); await b.settle(10);
  assert.equal(b.ctx.brand().color, '#E30613');
  assert.match($(b, 'brStatus').textContent, /Brand saved/);
  // Not a colour: refused here with a plain message; nothing saved.
  await type(b, $(b, 'brColor'), 'teal');
  $(b, 'brSave').click(); await b.settle(6);
  assert.match($(b, 'brStatus').textContent, /isn’t a hex value.*Nothing was saved/);
  assert.equal($(b, 'brColor').getAttribute('aria-invalid'), 'true');
  assert.equal(b.ctx.brand().color, '#E30613');
  b.close();
});

test('AC-04 (UI): an SVG named .png is rejected with "Export your logo as PNG or JPEG, up to 2 MB"; a JPEG is converted and needs alt text', async () => {
  const b = await boot13({ snapshot: false });
  await b.App.go('brand'); await b.settle(10);
  b.ctx.pick = b.files('logo.png', SVG_AS_PNG);
  $(b, 'brPick').click(); await b.settle(10);
  assert.match(viewText(b.doc), /That logo wasn’t used\..*Export your logo as PNG or JPEG, up to 2 MB\./);
  assert.equal(b.ctx.brand().logo, null);
  assert.equal(b.doc.activeElement.id, 'brPick');

  b.ctx.pick = b.files('photo.jpg', exifJpeg(1600, 400));
  $(b, 'brPick').click(); await b.settle(10);
  assert.match(viewText(b.doc), /Logo saved\.Converted from JPEG to PNG at 1200 × 300 px/);
  const img = b.doc.querySelector('.app-br-logo img');
  assert.match(img.getAttribute('src'), /^data:image\/png;base64,/);
  assert.match(viewText(b.doc), /Your logo has no alt text/);
  assert.equal(b.doc.activeElement.id, 'brAlt', 'focus goes to the alt text a new logo needs');
  await type(b, $(b, 'brName'), 'Contoso IT');
  await type(b, $(b, 'brAlt'), 'Contoso IT logo');
  $(b, 'brSave').click(); await b.settle(10);
  assert.deepEqual(b.ctx.brand().logo, { src: img.getAttribute('src'), alt: 'Contoso IT logo', decorative: false });
  assert.doesNotMatch(viewText(b.doc), /no alt text|Add your MSP name/);
  assert.equal(b.ctx.brand().name, 'Contoso IT');
  // Decorative disables the alt field and satisfies the rule.
  $(b, 'brDeco').click(); await b.settle(2);
  assert.equal($(b, 'brAlt').disabled, true);
  $(b, 'brSave').click(); await b.settle(10);
  assert.equal(b.ctx.brand().logo.decorative, true);
  // Remove.
  $(b, 'brRemove').click(); await b.settle(10);
  assert.equal(b.ctx.brand().logo, null);
  assert.equal(b.doc.activeElement.id, 'brPick');
  b.close();
});

test('S9: company, disclaimer and sign-off save together; the pre-flight "Fix" lands on the alt text; the client logo is per client', async () => {
  const b = await boot13({ snapshot: false });
  b.ctx.pick = b.files('mark.png', solidPng(360, 120));
  await b.lgcr.brand.pickLogo({ target: 'msp' });
  await b.App.go('brand', { focus: 'logoAlt' }); await b.settle(10);
  assert.equal(b.doc.activeElement.id, 'brAlt');
  $(b, 'brRegion').value = 'US'; $(b, 'brRegion').dispatchEvent(new b.w.Event('change'));
  assert.match($(b, 'brPageHint').textContent, /Letter \(from your region\)/);
  $(b, 'brLang').value = 'en-US';
  await type(b, $(b, 'brDisc'), 'Prepared by **Contoso IT**. <img src=x onerror=alert(1)>');
  assert.match($(b, 'brDiscCount').textContent, /^\d+ of 2000 characters$/);
  await type(b, $(b, 'brPrepName'), 'Pat Preparer');
  await type(b, $(b, 'brPrepRole'), 'vCIO');
  await type(b, $(b, 'brAlt'), 'Contoso IT logo');
  $(b, 'brSave').click(); await b.settle(10);
  const saved = b.ctx.brand();
  assert.equal(saved.region, 'US');
  assert.equal(saved.language, 'en-US');
  assert.equal(saved.disclaimer, 'Prepared by **Contoso IT**. <img src=x onerror=alert(1)>', 'stored as typed; the report escapes it');
  assert.deepEqual(saved.preparedBy, { name: 'Pat Preparer', role: 'vCIO' });
  assert.equal(b.doc.querySelectorAll('#view img').length, 1, 'MSP text never becomes markup on this screen');

  // Client logo for Northwind Demo.
  b.ctx.pick = b.files('client.png', solidPng(200, 80));
  buttonNamed(b.doc, /^Choose Northwind Demo’s logo…$/).click(); await b.settle(10);
  assert.ok(b.ctx.brand().clientLogo);
  assert.match(viewText(b.doc), /Stored encrypted with this client’s reports/);
  assert.equal(b.doc.querySelector('#view .app-br-logo:last-of-type img, #view img[alt="Northwind Demo logo"]').getAttribute('alt'), 'Northwind Demo logo');
  buttonNamed(b.doc, /^Remove client logo$/).click(); await b.settle(10);
  assert.equal(b.ctx.brand().clientLogo, null);
  // Cancelled dialog: nothing changes.
  b.ctx.pick = null;
  buttonNamed(b.doc, /^Choose Northwind Demo’s logo…$/).click(); await b.settle(10);
  assert.match($(b, 'brStatus').textContent, /No file chosen\. Nothing changed\./);
  b.close();
});
