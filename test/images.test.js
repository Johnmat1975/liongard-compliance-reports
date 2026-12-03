// WP13: logo intake (spec D13, AC-04). Magic bytes decide, never the extension; everything is re-encoded to a clean PNG.
// The decoder here is a fake with the real one's contract (test/helpers/fake-image.js); the real Electron decoder was
// measured in WP0 and is run in the WP13 QA pass. Synthetic images only.
const test = require('node:test');
const assert = require('node:assert/strict');
const IMG = require('../src/main/secure/images');
const { fakeNativeImage, solidPng, withExtras, exifJpeg, SVG_AS_PNG, HTML_AS_PNG } = require('./helpers/fake-image');

const bytesOf = src => Buffer.from(src.replace(/^data:image\/png;base64,/, ''), 'base64');
const has = (buf, s) => buf.includes(Buffer.from(s, 'latin1'));

test('AC-04: a file named .png holding SVG or HTML bytes is refused by its magic bytes, before decoding', () => {
  const ni = fakeNativeImage();
  for (const bad of [SVG_AS_PNG, HTML_AS_PNG, Buffer.from('GIF89a\x01\x00\x01\x00'), Buffer.from('%PDF-1.7')]) {
    assert.throws(() => IMG.cleanLogo(bad, { nativeImage: ni }), e => e.code === 'LGCR_IMAGE' && /Export your logo as PNG or JPEG, up to 2 MB\./.test(e.message));
  }
  assert.equal(ni.calls.length, 0, 'nothing was handed to the decoder');
  assert.equal(IMG.sniff(SVG_AS_PNG), null);
  assert.equal(IMG.sniff(solidPng()), 'png');
  assert.equal(IMG.sniff(exifJpeg()), 'jpeg');
});

test('AC-04: over 2 MB, empty, or undecodable (a truncated PNG) is refused with the same instruction', () => {
  const ni = fakeNativeImage();
  const huge = Buffer.concat([solidPng(), Buffer.alloc(IMG.MAX_INPUT)]);
  assert.throws(() => IMG.cleanLogo(huge, { nativeImage: ni }), /That file is 2\.0 MB\. Export your logo as PNG or JPEG, up to 2 MB\./);
  assert.throws(() => IMG.cleanLogo(Buffer.alloc(0), { nativeImage: ni }), /empty/);
  assert.throws(() => IMG.cleanLogo(solidPng().subarray(0, 16), { nativeImage: ni }), /couldn’t be read/);
});

test('AC-04: a JPEG with EXIF (GPS) comes out as a PNG without it, at most 1200 px on the long side', () => {
  const ni = fakeNativeImage();
  const jpg = exifJpeg(1600, 400);
  assert.ok(has(jpg, 'Exif') && has(jpg, 'GPS'));
  const out = IMG.cleanLogo(jpg, { nativeImage: ni });
  assert.equal(out.from, 'jpeg');
  assert.match(out.src, /^data:image\/png;base64,/);
  const png = bytesOf(out.src);
  assert.equal(IMG.sniff(png), 'png');
  assert.deepEqual([out.width, out.height], [1200, 300]);
  for (const s of ['Exif', 'GPS', 'Camera', '<script']) assert.ok(!has(png, s), `no ${s} in the stored logo`);
  assert.ok(IMG.storedLogoOk(out.src));
});

test('belt and braces: metadata chunks and a trailer are dropped even if the encoder wrote them', () => {
  const dirty = withExtras(solidPng(300, 100));
  assert.ok(has(dirty, 'GPS') && has(dirty, '<script'));
  const stripped = IMG.stripPng(dirty);
  assert.deepEqual(IMG.pngChunks(stripped).map(c => c.type), ['IHDR', 'IDAT', 'IEND']);
  assert.ok(!has(stripped, 'GPS') && !has(stripped, '<script') && !has(stripped, 'eXIf'));
  // The whole pipeline with a careless encoder: still clean.
  const out = IMG.cleanLogo(dirty, { nativeImage: fakeNativeImage({ dirty: true }) });
  const png = bytesOf(out.src);
  assert.ok(!has(png, 'GPS') && !has(png, 'eXIf') && !has(png, '<script'));
  assert.deepEqual([out.width, out.height], [300, 100], 'a small logo is not resized');
  // A stored src that isn't a clean PNG is not trusted on read.
  assert.equal(IMG.storedLogoOk(`data:image/png;base64,${dirty.toString('base64')}`), false);
  assert.equal(IMG.storedLogoOk('data:image/svg+xml;base64,PHN2Zz4='), false);
  assert.equal(IMG.storedLogoOk('javascript:alert(1)'), false);
});

test('a logo that encodes too large is shrunk step by step; one that never fits is refused', () => {
  const ni = fakeNativeImage({ big: 900 });   // anything over 900 px encodes to over 2 MB
  const out = IMG.cleanLogo(solidPng(1200, 600), { nativeImage: ni });
  assert.deepEqual([out.width, out.height], [900, 450]);
  assert.ok(out.bytes <= IMG.MAX_STORED);
  assert.throws(() => IMG.cleanLogo(solidPng(1200, 600), { nativeImage: fakeNativeImage({ big: 1 }) }), /too much detail/);
});

test('a damaged PNG (chunk running past the end) is refused, not half-read', () => {
  const p = solidPng(10, 10);
  const broken = Buffer.from(p);
  broken.writeUInt32BE(0x7fffffff, 33);   // IDAT length
  assert.throws(() => IMG.pngChunks(broken), /damaged/);
});
