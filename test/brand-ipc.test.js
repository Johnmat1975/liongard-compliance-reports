// WP13: the brand IPC group (brand:get / brand:save / brand:pickLogo), ctx.brand() and how the report side uses it.
// Main-side only (no Electron): the open dialog and the image decoder are injected fakes. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tempDir, fakeSafeStorage, loadMain } = require('./helpers/fake-electron');
const { fakeNativeImage, solidPng, exifJpeg, SVG_AS_PNG } = require('./helpers/fake-image');
const { createStore } = require('../src/main/store');
const { createJobs } = require('../src/main/ipc/conn');
const D = require('../src/main/ipc/data');
const BR = require('../src/main/ipc/brand');
const R = require('../src/main/ipc/report');
const X = require('../src/main/ipc/export');
const SNAP = require('../src/main/report/snapshot');
const BRAND = require('../src/main/report/brand');
const loader = require('../src/main/report/loader');
const { snapshotOf } = require('./helpers/scenarios');

const NOW = '2026-11-30T10:00:00.000Z';
const NW = { ID: 9001, Name: 'Northwind Demo' };
const loaded = loader.loadDefault();

// A ctx like main.js builds, with brand.js registered (so ctx.brand is the real one) and a scripted open dialog.
function ctxOf({ env = NW, safe = true, files = {} } = {}) {
  const dir = tempDir();
  const handlers = new Map();
  const ctx = {
    store: createStore(tempDir()), safeStorage: fakeSafeStorage({ available: safe }),
    settings: () => ({ instance: 'synth', env }), saveSettings: () => ({}),
    now: () => new Date(NOW), jobs: createJobs({ tickMs: 5 }), packs: () => loaded,
    on: () => {}, emit: async () => {}, qa: () => undefined,
    creds: { available: () => safe, redact: s => s },
    nativeImage: fakeNativeImage(),
    dialogs: [],
    openDialog: async opts => { ctx.dialogs.push(opts); return ctx.pick ? { canceled: false, filePaths: [ctx.pick] } : { canceled: true, filePaths: [] }; },
    printer: { print: async ({ html, pageSize }) => Buffer.from(`%PDF-1.7\n${pageSize}\n${html.length}`) },
    saveDialog: async o => ({ canceled: false, filePath: path.join(dir, o.defaultPath) }),
  };
  for (const [name, bytes] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), bytes);
  ctx.file = name => path.join(dir, name);
  D.setup(ctx);
  BR.register((ch, fn) => handlers.set(ch, fn), ctx);
  ctx.call = (ch, p) => handlers.get(ch)(p, {});
  return ctx;
}

test('brand:get on a fresh install: blank brand, Liongard navy slot, the name nudge, A4 by default', async () => {
  const ctx = ctxOf();
  const v = await ctx.call('brand:get');
  assert.equal(v.brand.name, '');
  assert.equal(v.brand.logo, null);
  assert.equal(v.slot.brand, BRAND.NAVY);
  assert.deepEqual(v.issues.map(i => i.code), ['name']);
  assert.equal(v.pageSizeEffective, 'A4');
  assert.deepEqual(v.client, { envId: 9001, name: 'Northwind Demo', logo: null, error: null });
  assert.deepEqual(ctx.brand(), { name: '', color: null, logo: null, clientLogo: null, disclaimer: '', preparedBy: null, pageSize: null, language: null, region: null });
});

test('AC-18 (live ratios): brand:get { color } works the slot out for that colour and saves nothing', async () => {
  const ctx = ctxOf();
  const y = await ctx.call('brand:get', { color: '#FFD100' });
  assert.equal(y.preview, true);
  assert.ok(y.slot.ratios.ink >= 4.5, `yellow heading ink ${y.slot.ratios.ink}:1`);
  assert.equal(y.slot.onBrand, BRAND.NAVY, 'navy text on the yellow band');
  assert.equal(y.slot.collision, null);
  const r = await ctx.call('brand:get', { color: '#E30613' });
  assert.equal(r.slot.collision, 'fail');
  assert.match(r.slot.messages.join(' '), /close to the red we use for FAIL/);
  assert.equal((await ctx.call('brand:get')).brand.color, null, 'a preview never saves');
  assert.equal(ctx.store.read(BR.FILE, null), null);
  await assert.rejects(Promise.resolve().then(() => ctx.call('brand:get', { color: 42 })), /hex value/);
});

test('brand:save: a partial update, validated; ctx.brand() feeds the report side (name, sign-off, language, page size)', async () => {
  const ctx = ctxOf();
  const v = await ctx.call('brand:save', { name: '  Contoso   IT ', color: 'ffd100', disclaimer: 'Prepared for **Northwind**.\r\n- Not for onward use', preparedBy: { name: 'Pat Preparer', role: 'vCIO' }, language: 'en-GB', region: 'US' });
  assert.equal(v.brand.name, 'Contoso IT');
  assert.equal(v.brand.color, '#FFD100');
  assert.equal(v.brand.disclaimer, 'Prepared for **Northwind**.\n- Not for onward use');
  assert.equal(v.pageSizeEffective, 'Letter', 'US region → Letter (D8)');
  assert.deepEqual(v.issues, []);
  await ctx.call('brand:save', { pageSize: 'A4' });
  const b = ctx.brand();
  assert.deepEqual({ ...b, disclaimer: undefined }, { name: 'Contoso IT', color: '#FFD100', logo: null, clientLogo: null, disclaimer: undefined, preparedBy: { name: 'Pat Preparer', role: 'vCIO' }, pageSize: 'A4', language: 'en-GB', region: 'US' });
  // Refusals: bad colour, too long, a path or bytes in the payload, alt text with no logo.
  for (const [p, re] of [[{ color: 'red' }, /not a colour/], [{ name: 'x'.repeat(121) }, /too long/], [{ pageSize: 'A3' }, /A4 or Letter/], [{ region: 'Mars' }, /region/],
    [{ path: '/etc/passwd' }, /Choose a logo/], [{ src: 'data:image/svg+xml,<svg>' }, /Choose a logo/], [{ logoAlt: 'x' }, /Choose a logo first/], [{ preparedBy: 'Pat' }, /Bad request/]]) {
    assert.throws(() => BR.handlers.save(p, ctx), re, JSON.stringify(p));
  }
  assert.equal(ctx.brand().name, 'Contoso IT', 'a refused save changes nothing');
  // report:create takes the brand's defaults (WP8 reads ctx.brand()).
  SNAP.save(ctx.store, snapshotOf('northwind', { now: NOW, loaded }));
  const rv = R.handlers.create({ frameworks: ['ce'] }, ctx);
  assert.equal(rv.draft.language, 'en-GB');
  assert.deepEqual(rv.draft.signoff.preparedBy, { name: 'Pat Preparer', role: 'vCIO' });
  assert.equal(rv.model.msp.name, 'Contoso IT');
});

test('AC-04 through IPC: pickLogo refuses SVG-in-.png and over-2 MB files with the instruction; a JPEG with EXIF is stored as a clean PNG', async () => {
  const ctx = ctxOf({ files: { 'logo.png': SVG_AS_PNG, 'big.png': Buffer.concat([solidPng(), Buffer.alloc(2 * 1024 * 1024)]), 'photo.jpg': exifJpeg(1600, 400) } });
  ctx.pick = ctx.file('logo.png');
  await assert.rejects(ctx.call('brand:pickLogo', { target: 'msp' }), /Export your logo as PNG or JPEG, up to 2 MB\./);
  ctx.pick = ctx.file('big.png');
  await assert.rejects(ctx.call('brand:pickLogo', { target: 'msp' }), /That file is 2\.0 MB\. Export your logo as PNG or JPEG, up to 2 MB\./);
  assert.equal(ctx.nativeImage.calls.length, 0, 'refused files never reach the decoder');
  assert.equal(ctx.brand().logo, null);
  assert.deepEqual(ctx.dialogs[0].filters, [{ name: 'PNG or JPEG image', extensions: ['png', 'jpg', 'jpeg'] }]);

  ctx.pick = ctx.file('photo.jpg');
  const v = await ctx.call('brand:pickLogo', { target: 'msp' });
  assert.equal(v.canceled, false);
  assert.deepEqual(v.picked, { target: 'msp', from: 'jpeg', width: 1200, height: 300, bytes: v.picked.bytes });
  assert.match(v.brand.logo.src, /^data:image\/png;base64,/);
  const png = Buffer.from(v.brand.logo.src.split(',')[1], 'base64');
  for (const s of ['Exif', 'GPS', '<script']) assert.ok(!png.includes(Buffer.from(s)), `no ${s}`);
  // GR-12: a logo with no alt text and no decorative flag is an issue here and a blocker at issue.
  assert.deepEqual(v.issues.map(i => i.code), ['imageAlt', 'name']);
  SNAP.save(ctx.store, snapshotOf('northwind', { now: NOW, loaded }));
  const rep = R.handlers.create({ frameworks: ['ce'], language: 'en-GB' }, ctx);
  const pf = () => X.handlers.preflight({ reportId: rep.draft.id }, ctx);
  assert.ok(pf().blockers.some(b => b.code === 'imageAlt'));
  await ctx.call('brand:save', { logoAlt: 'Contoso IT logo' });
  assert.ok(!pf().blockers.some(b => b.code === 'imageAlt'));
  await ctx.call('brand:save', { logoAlt: '', logoDecorative: true });
  assert.ok(!pf().blockers.some(b => b.code === 'imageAlt'), 'decorative is enough');
  assert.deepEqual(ctx.brand().logo, { src: v.brand.logo.src, alt: '', decorative: true });
  // Cancel changes nothing; payloads can't name a file or a target outside the two.
  ctx.pick = null;
  assert.equal((await ctx.call('brand:pickLogo', { target: 'msp' })).canceled, true);
  await assert.rejects(ctx.call('brand:pickLogo', { filePath: '/tmp/x.png' }), /Choose a logo/);
  await assert.rejects(ctx.call('brand:pickLogo', { target: 'other' }), /target/);
  // Remove.
  assert.equal((await ctx.call('brand:save', { removeLogo: true })).brand.logo, null);
});

test('client logo: stored sealed per client, read back only for that client, deleted with its data; refused with no secure storage', async () => {
  const ctx = ctxOf({ files: { 'client.png': solidPng(240, 80) } });
  ctx.pick = ctx.file('client.png');
  const v = await ctx.call('brand:pickLogo', { target: 'client' });
  assert.equal(v.client.logo.width, 240);
  assert.equal(ctx.brand().clientLogo.src, v.client.logo.src);
  const rel = BR.clientFile({ instance: 'synth', envId: 9001 });
  assert.equal(rel, 'clients/synth/9001/brand.json');
  assert.throws(() => JSON.parse(fs.readFileSync(ctx.store.file(rel), 'utf8')), 'on disk it is ciphertext, not JSON');
  assert.equal(ctx.store.read(BR.FILE, null), null, 'the MSP brand was not touched');
  // Another client sees no logo.
  const other = { ...ctx, settings: () => ({ instance: 'synth', env: { ID: 9002, Name: 'Harbour Lane Dental' } }) };
  assert.equal(BR.brandFor(other).clientLogo, null);
  // "Delete this client's reports" takes it too.
  await D.handlers.deleteClient({ envId: 9001, confirm: true }, ctx);
  assert.equal(ctx.brand().clientLogo, null);
  // No secure storage: the client logo can't be saved (nothing in plain text); the MSP brand still can.
  const off = ctxOf({ safe: false, files: { 'client.png': solidPng(240, 80) } });
  off.pick = off.file('client.png');
  await assert.rejects(off.call('brand:pickLogo', { target: 'client' }), /secure storage|Keychain|encrypt/i);
  assert.equal(off.store.walk('clients').length, 0);
  assert.equal((await off.call('brand:save', { name: 'Contoso IT' })).brand.name, 'Contoso IT');
  // No client picked: the client logo needs one.
  const none = ctxOf({ env: null });
  await assert.rejects(none.call('brand:pickLogo', { target: 'client' }), /Choose a client first/);
  assert.equal((await none.call('brand:get')).client, null);
});

test('a damaged or hand-edited branding.json never reaches a report as-is', async () => {
  const ctx = ctxOf();
  ctx.store.write(BR.FILE, { name: 'x'.repeat(500), color: 'javascript:alert(1)', logo: { src: 'data:image/svg+xml;base64,PHN2Zz4=', alt: 'x' }, pageSize: 'A0', language: 'fr', region: 'Mars', preparedBy: { name: 7 } });
  const b = ctx.brand();
  assert.equal(b.name.length, BR.LIMITS.name);
  assert.equal(b.color, null);
  assert.equal(b.logo, null);
  assert.deepEqual([b.pageSize, b.language, b.region, b.preparedBy], [null, null, null, null]);
});

test('the issued version freezes the brand it was issued with (brand.json), and the preview uses the saved brand', async () => {
  const ctx = ctxOf({ files: { 'logo.png': solidPng(360, 120) } });
  ctx.pick = ctx.file('logo.png');
  await ctx.call('brand:pickLogo', { target: 'msp' });
  await ctx.call('brand:save', { name: 'Contoso IT', color: '#0E7490', logoAlt: 'Contoso IT logo', language: 'en-GB' });
  SNAP.save(ctx.store, snapshotOf('northwind', { now: NOW, loaded }));
  const v = R.handlers.create({ frameworks: ['ce'] }, ctx);
  const pv = X.handlers.preview({ reportId: v.draft.id }, ctx);
  assert.ok(pv.html.includes('alt="Contoso IT logo"'));
  assert.ok(pv.html.includes(BRAND.brandCss(BRAND.brandSlot('#0E7490'))));
  const pf = X.handlers.preflight({ reportId: v.draft.id }, ctx);
  const iv = await X.handlers.issue({ reportId: v.draft.id, confirmUnread: pf.unread.count }, ctx);
  const frozen = ctx.store.read(path.posix.join(R.versionDir({ instance: 'synth', envId: 9001 }, v.draft.id, iv.issued.version), 'brand.json'), null);
  assert.equal(frozen.name, 'Contoso IT');
  assert.equal(frozen.logo.alt, 'Contoso IT logo');
  // A later brand change does not touch the issued version.
  await ctx.call('brand:save', { name: 'Fabrikam MSP', color: '#E30613' });
  const again = X.handlers.preview({ reportId: v.draft.id }, ctx);
  assert.ok(!again.html.includes('Fabrikam MSP'), 'the issued HTML is the stored bytes');
});

test('main.js registers the brand channels (no "Not built yet"), and ctx.brand is set', async () => {
  const f = await loadMain();
  const v = await f.invoke('brand:get', {});
  assert.equal(v.slot.brand, BRAND.NAVY);
  await assert.rejects(f.invoke('brand:get', {}, { url: 'https://evil.example/' }), /Blocked/);
  f.restoreEnv();
});
