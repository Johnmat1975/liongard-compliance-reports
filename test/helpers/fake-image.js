// WP13 test helper: a stand-in for Electron's nativeImage, plus synthetic PNG/JPEG/SVG bytes. Synthetic data only.
// The fake behaves like the real decoder where secure/images.js depends on it: it reads the pixel size of a real PNG
// (IHDR) or JPEG (SOF marker), is empty for anything else (SVG, HTML, GIF, truncated files), and toPNG() encodes a
// brand-new PNG of the current size with no metadata. With { dirty: true } its encoder misbehaves on purpose (writes a
// tEXt GPS chunk, an eXIf chunk and a trailer) so the belt-and-braces chunk filter is exercised.
// The real decoder was measured in WP0 and is exercised in the WP13 Electron QA run (docs/build/wp13.md).
const zlib = require('node:zlib');
const { png } = require('../../scripts/render-sample');

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = buf => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
}

// A PNG with extra chunks inserted before IEND and bytes after it (what a hostile or careless file looks like).
function withExtras(pngBuf, { text = 'GPS 51.5007,-0.1246', exif = true, trailer = '<script>alert(1)</script>' } = {}) {
  const iend = pngBuf.length - 12;
  const extras = [];
  if (text) extras.push(chunk('tEXt', Buffer.from(`Comment\0${text}`, 'latin1')));
  if (exif) extras.push(chunk('eXIf', Buffer.from('MM\0*Exif GPS 51.5007 -0.1246', 'latin1')));
  return Buffer.concat([pngBuf.subarray(0, iend), ...extras, pngBuf.subarray(iend), Buffer.from(trailer || '', 'latin1')]);
}

// A small solid PNG (w × h).
const solidPng = (w = 40, h = 20, rgba = [14, 116, 144, 255]) => png(w, h, () => rgba);

// A JPEG-shaped file: SOI, an APP1 Exif segment with GPS text, a SOF0 header with the size, then EOI and a trailer.
// The fake decoder only needs the size; the bytes carry the EXIF text that must never reach the stored logo.
function exifJpeg(w = 1600, h = 400) {
  const app1Body = Buffer.from('Exif\0\0MM\0*GPS 51.5007 -0.1246 Camera Synthetic', 'latin1');
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1]), u16(app1Body.length + 2), app1Body]);
  const sof = Buffer.concat([Buffer.from([0xff, 0xc0]), u16(17), Buffer.from([8]), u16(h), u16(w), Buffer.from([3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1])]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app1, sof, Buffer.from([0xff, 0xd9]), Buffer.from('<script>x</script>', 'latin1')]);
}
function u16(n) { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; }

const SVG_AS_PNG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>');
const HTML_AS_PNG = Buffer.from('<!doctype html><img src=x onerror=alert(1)>');

// Size of a PNG or JPEG, or null (what a real decoder would fail on).
function sizeOf(buf) {
  if (buf.length >= 24 && buf.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) && buf.toString('latin1', 12, 16) === 'IHDR') {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 4 < buf.length && buf[i] === 0xff) {
      const marker = buf[i + 1], len = buf.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xc2 && i + 9 <= buf.length) return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
      i += 2 + len;
    }
  }
  return null;
}

function fakeNativeImage({ dirty = false, big = 0 } = {}) {
  const calls = [];
  const make = size => ({
    isEmpty: () => !size,
    getSize: () => (size ? { ...size } : { width: 0, height: 0 }),
    resize: ({ width, height }) => { calls.push(['resize', width, height]); return make({ width, height }); },
    toPNG: () => {
      if (!size) return Buffer.alloc(0);
      // A tiny stand-in image with the right IHDR size: one solid row repeated (cheap to deflate at any size).
      let out = encode(size.width, size.height);
      if (big && Math.max(size.width, size.height) > big) out = Buffer.concat([out.subarray(0, out.length - 12), chunk('IDAT', Buffer.alloc(2 * 1024 * 1024)), out.subarray(out.length - 12)]);
      return dirty ? withExtras(out) : out;
    },
  });
  return { calls, createFromBuffer: buf => { calls.push(['decode', buf.length]); return make(sizeOf(buf)); } };
}

// An RGBA PNG of w × h, all one colour (rows deflate to almost nothing).
function encode(w, h) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const row = Buffer.alloc(1 + w * 4, 0x80); row[0] = 0;
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

module.exports = { fakeNativeImage, solidPng, withExtras, exifJpeg, SVG_AS_PNG, HTML_AS_PNG, sizeOf, chunk };
