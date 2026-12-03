// Logo images (WP13, spec D13, AC-04; security I2). The only images a report ever carries are the MSP's logo and the
// client's logo, so this is the one way in for image bytes, and it is deliberately narrow:
//
//   1. Size first: more than 2 MB is refused before anything looks at the bytes.
//   2. Magic bytes: the file must START with a PNG or JPEG signature. The file name and extension are never trusted, so
//      an SVG, HTML, GIF or script renamed to .png is refused ("Export your logo as PNG or JPEG, up to 2 MB").
//   3. Re-encode: Chromium's decoder (Electron nativeImage) decodes the pixels and we encode a brand-new PNG from them,
//      at most 1200 px on the long side. Nothing from the original file survives except pixels: EXIF and GPS, text
//      chunks, ICC profiles, comments and anything appended after the image end (polyglots) are gone.
//   4. Belt and braces: the new PNG is walked chunk by chunk and only the chunks that draw pixels are kept (IHDR, PLTE,
//      tRNS, IDAT, IEND); bytes after IEND are dropped. So even an encoder that wrote metadata could not leak it.
//   5. Stored as a data: URI (PNG only), which is all the report renderer accepts (report/html.js dataImage).
//
// WP0 measured the real nativeImage on Electron 44.4.5: a PNG with a GPS tEXt chunk plus a <script> trailer and a JPEG
// with an APP1 Exif segment both came out as clean PNGs; isEmpty() is true for SVG, GIF, truncated PNG and text.
//
// Pure apart from the injected nativeImage (tests pass a fake; ipc/brand.js passes Electron's).

const MAX_INPUT = 2 * 1024 * 1024;     // 2 MB: the cap on what the MSP may pick (D13)
const MAX_SIDE = 1200;                 // px on the long side after re-encoding (D13)
const MAX_STORED = 1536 * 1024;        // the stored PNG; its data: URI stays well under html.js's 4 MB limit
const STEPS = [MAX_SIDE, 900, 600, 400];   // a photo-like logo that encodes too big is shrunk until it fits
const ASK = 'Export your logo as PNG or JPEG, up to 2 MB.';

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_SIG = Buffer.from([0xff, 0xd8, 0xff]);
// The chunks that carry pixels. Everything else (tEXt, zTXt, iTXt, eXIf, iCCP, tIME, pHYs, private chunks) is dropped.
const KEEP = new Set(['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND']);

const refuse = msg => { const e = new Error(msg); e.code = 'LGCR_IMAGE'; throw e; };
const mb = n => `${(n / 1048576).toFixed(1)} MB`;

// 'png' | 'jpeg' | null, from the first bytes only.
function sniff(buf) {
  if (!Buffer.isBuffer(buf)) return null;
  if (buf.length >= PNG_SIG.length && buf.subarray(0, PNG_SIG.length).equals(PNG_SIG)) return 'png';
  if (buf.length >= JPEG_SIG.length && buf.subarray(0, JPEG_SIG.length).equals(JPEG_SIG)) return 'jpeg';
  return null;
}

// The chunks of a PNG: [{ type, start, end }] (end exclusive, including length, type and CRC). Throws on a PNG whose
// chunk lengths run past the end, which only a damaged or hostile file has.
function pngChunks(buf) {
  if (sniff(buf) !== 'png') refuse('That is not a PNG image.');
  const out = [];
  let at = PNG_SIG.length;
  while (at + 12 <= buf.length) {
    const len = buf.readUInt32BE(at);
    const type = buf.toString('latin1', at + 4, at + 8);
    const end = at + 12 + len;
    if (!/^[A-Za-z]{4}$/.test(type) || end > buf.length) refuse('That PNG image is damaged.');
    out.push({ type, start: at, end });
    at = end;
    if (type === 'IEND') break;   // anything after IEND is not part of the image
  }
  if (!out.length || out[0].type !== 'IHDR' || out[out.length - 1].type !== 'IEND') refuse('That PNG image is damaged.');
  return out;
}

// A PNG with only the pixel chunks kept, and nothing after IEND.
function stripPng(buf) {
  const chunks = pngChunks(buf);
  return Buffer.concat([PNG_SIG, ...chunks.filter(c => KEEP.has(c.type)).map(c => buf.subarray(c.start, c.end))]);
}

// Width and height from a PNG's IHDR.
function pngSize(buf) {
  const [ihdr] = pngChunks(buf);
  return { width: buf.readUInt32BE(ihdr.start + 8), height: buf.readUInt32BE(ihdr.start + 12) };
}

// cleanLogo(bytes, { nativeImage, maxSide?, maxInput?, maxStored? })
//   → { src: 'data:image/png;base64,…', width, height, bytes, from: 'png'|'jpeg' }
// Throws an Error with code LGCR_IMAGE and a sentence the MSP can act on.
function cleanLogo(buf, { nativeImage, maxSide = MAX_SIDE, maxInput = MAX_INPUT, maxStored = MAX_STORED } = {}) {
  if (!nativeImage || typeof nativeImage.createFromBuffer !== 'function') throw new Error('The image decoder is not available.');
  if (!Buffer.isBuffer(buf) || !buf.length) refuse(`That file is empty. ${ASK}`);
  if (buf.length > maxInput) refuse(`That file is ${mb(buf.length)}. ${ASK}`);
  const from = sniff(buf);
  if (!from) refuse(`That file isn’t a PNG or JPEG image (SVG and other formats aren’t accepted). ${ASK}`);

  let img;
  try { img = nativeImage.createFromBuffer(buf); } catch { img = null; }
  if (!img || img.isEmpty()) refuse(`That image couldn’t be read; it may be damaged. ${ASK}`);
  const size = img.getSize();
  if (!size || !(size.width > 0) || !(size.height > 0)) refuse(`That image couldn’t be read; it may be damaged. ${ASK}`);

  // Re-encode at the largest step that fits both the pixel cap and the stored-bytes cap.
  for (const side of [maxSide, ...STEPS.filter(s => s < maxSide)]) {
    const long = Math.max(size.width, size.height);
    let out = img;
    if (long > side) {
      const scale = side / long;
      out = img.resize({ width: Math.max(1, Math.round(size.width * scale)), height: Math.max(1, Math.round(size.height * scale)), quality: 'best' });
    }
    let png = out.toPNG();
    if (sniff(png) !== 'png') refuse(`That image couldn’t be converted. ${ASK}`);
    png = stripPng(png);
    if (png.length <= maxStored) {
      const dim = pngSize(png);
      return { src: `data:image/png;base64,${png.toString('base64')}`, width: dim.width, height: dim.height, bytes: png.length, from };
    }
  }
  return refuse(`That image has too much detail to use as a logo. ${ASK}`);
}

// A stored logo src is only ever one we produced: a base64 PNG data URI whose bytes are a clean PNG.
function storedLogoOk(src) {
  const m = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(src || ''));
  if (!m) return false;
  try {
    const buf = Buffer.from(m[1], 'base64');
    return buf.length <= MAX_STORED && pngChunks(buf).every(c => KEEP.has(c.type));
  } catch { return false; }
}

module.exports = { cleanLogo, sniff, pngChunks, stripPng, pngSize, storedLogoOk, MAX_INPUT, MAX_SIDE, MAX_STORED, KEEP, ASK };
