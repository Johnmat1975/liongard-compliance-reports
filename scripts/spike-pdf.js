// WP0 spike (throwaway): what printToPDF, nativeImage and safeStorage actually do on Electron 44.4.5.
//
//   npx electron scripts/spike-pdf.js            -> writes PDFs + results.json into .qa/wp0/
//   python3 scripts/spike-pdf-inspect.py .qa/wp0 -> reads the PDFs back (catalog, tags, text layer)
//
// No network calls, no real data, no real profile: userData is pointed at a fresh temp folder before
// `ready`, so nothing in the user's Electron profiles is read or written. safeStorage.encryptString is
// only tried with SPIKE_KEYCHAIN=1, because on macOS it creates a keychain item (and may prompt).
'use strict';
const { app, BrowserWindow, nativeImage, safeStorage } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, '.qa', 'wp0');
const FONTS = path.join(ROOT, 'src', 'renderer', 'fonts');
fs.mkdirSync(OUT, { recursive: true });

// Isolated profile: must happen before `ready`.
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'lgcr-wp0-'));
app.setName('lgcr-wp0-spike');
app.setPath('userData', PROFILE);
app.disableHardwareAcceleration();

const results = { electron: process.versions.electron, chrome: process.versions.chrome, platform: process.platform };
const log = (k, v) => { results[k] = v; console.log(`[wp0] ${k}:`, typeof v === 'string' ? v : JSON.stringify(v)); };

// safeStorage before `ready`: the app must not rely on it this early.
try { log('safeStorage.beforeReady.isEncryptionAvailable', safeStorage.isEncryptionAvailable()); }
catch (e) { log('safeStorage.beforeReady.error', String(e && e.message)); }

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fontURI = f => `data:font/woff2;base64,${fs.readFileSync(path.join(FONTS, f)).toString('base64')}`;

// ---------- test document: one h1, nested headings, a captioned table, an image with alt, a decorative image ----------
function reportHtml({ title, rows = 60, bigImage = '' }) {
  const png = tinyPng();
  const body = [];
  body.push(`<section class="cover"><h1>${esc(title)}</h1><p>Northwind Demo · Technical pre-assessment, not a certification</p>
    <p style="color:#5B6B82">GREYBODY muted text, economy mode</p><p style="color:#5B6B82;print-color-adjust:exact;-webkit-print-color-adjust:exact">GREYEXACT muted text, exact</p>
    <img src="${png}" alt="Northwind Demo logo" width="120" height="40"><img src="${png}" alt="" width="20" height="20"></section>`);
  for (let s = 1; s <= 3; s++) {
    body.push(`<section class="framework"><h2>Framework ${s}: Cyber Essentials A${s + 3}</h2><p>Control summary for section ${s}. CE-A${s + 3}.1 to CE-A${s + 3}.4.</p>`);
    body.push(`<h3>Controls in section ${s}</h3><table><caption>Section ${s} controls and status</caption>
      <thead><tr><th scope="col">Control ID</th><th scope="col">Name</th><th scope="col">Status</th></tr></thead><tbody>`);
    for (let r = 1; r <= rows; r++) body.push(`<tr><th scope="row">CE-A${s + 3}.${r}</th><td>Synthetic control ${r}</td><td><span class="chip">${r % 3 ? 'PASS' : 'FAIL'}</span></td></tr>`);
    body.push(`</tbody></table><h3>Notes ${s}</h3><ul><li>List item one</li><li>List item two</li></ul><p><a href="https://example.com/">A link</a></p></section>`);
  }
  if (bigImage) body.push(`<img src="${bigImage}" alt="large filler">`);
  return `<!doctype html><html lang="en-GB"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:">
<title>${esc(title)}</title>
<style>
@font-face{font-family:"Lato";font-weight:400;src:url(${fontURI('lato-latin-400-normal.woff2')}) format("woff2")}
@font-face{font-family:"Lato";font-weight:700;src:url(${fontURI('lato-latin-700-normal.woff2')}) format("woff2")}
body{font:11pt Lato,Arial,sans-serif;color:#1b2430;margin:0}
.cover{break-after:page}
section.framework{break-before:page}
h2,h3{break-after:avoid}
tr{break-inside:avoid}
thead{display:table-header-group}
table{border-collapse:collapse;width:100%}
th,td{border:1px solid #ccd;padding:2px 6px;text-align:left}
</style></head><body>${body.join('\n')}</body></html>`;
}

// Footer variants: what the PM spec asks for (Arial 10px #5B6B82), a hostile-text escape check, and Lato via data URI.
const HOSTILE = '<img src=x onerror=alert(1)> & "MSP"';
const FOOTERS = {
  arial10: `<div style="font:10px Arial,Helvetica,sans-serif;color:#5B6B82;width:100%;padding:0 40px;display:flex;justify-content:space-between">
    <span>Technical evidence from Liongard, collected 1 Sep 2026–30 Nov 2026 · ${esc(HOSTILE)}</span>
    <span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`,
  lato10: `<style>@font-face{font-family:"LatoF";src:url(${fontURI('lato-latin-400-normal.woff2')}) format("woff2")}</style>
    <div style="font:10px LatoF,Arial;color:#5B6B82;width:100%;padding:0 40px;display:flex;justify-content:space-between">
    <span>LATOFOOTER provenance line</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`,
  // Same as arial10 but 11px and with print-color-adjust:exact, to test whether the colour survives.
  arial11exact: `<div style="-webkit-print-color-adjust:exact;print-color-adjust:exact;font:11px Arial,Helvetica,sans-serif;color:#5B6B82;width:100%;padding:0 40px;display:flex;justify-content:space-between">
    <span>EXACTFOOTER provenance</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`,
  // Colour set on the spans themselves, plus a style block.
  arial11span: `<style>.f{font:11px Arial;color:#5B6B82}</style><div class="f" style="width:100%;padding:0 40px;display:flex;justify-content:space-between">
    <span style="color:#5B6B82">SPANFOOTER provenance</span><span style="color:#c00000">Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`,
  nosize: `<div style="color:#5B6B82;width:100%;padding:0 40px">NOSIZEFOOTER Page <span class="pageNumber"></span> of <span class="totalPages"></span></div>`,
};

// The option set WP10 should use (margins in inches).
function pdfOptions(pageSize, footer, extra = {}) {
  return {
    pageSize, landscape: false, printBackground: true, preferCSSPageSize: false,
    margins: { top: 0.6, bottom: 0.7, left: 0.55, right: 0.55 },
    displayHeaderFooter: true, headerTemplate: '<span></span>', footerTemplate: footer,
    generateTaggedPDF: true, generateDocumentOutline: true, ...extra,
  };
}

// Hidden, sandboxed, script-free print window (D9).
async function printFile(htmlPath, opts, { useURL } = {}) {
  console.log('[wp0] new window');
  const win = new BrowserWindow({ show: false, width: 900, height: 1200, backgroundColor: '#ffffff',
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false, offscreen: false } });
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  const t0 = Date.now();
  try {
    if (useURL) await win.loadURL(useURL); else await win.loadFile(htmlPath);
    console.log('[wp0] loaded');
    const loadMs = Date.now() - t0;
    // With javascript:false, executeJavaScript cannot be used to await document.fonts.ready: record what happens.
    let jsProbe = 'skipped (set SPIKE_JSPROBE=1)';
    if (process.env.SPIKE_JSPROBE === '1') try { jsProbe = await Promise.race([win.webContents.executeJavaScript('1+1'), new Promise(r => setTimeout(() => r('timeout-1500ms'), 1500))]); }
    catch (e) { jsProbe = 'error: ' + e.message; }
    console.log('[wp0] printing', opts.pageSize, 'tagged=' + opts.generateTaggedPDF);
    const pdf = await win.webContents.printToPDF(opts);
    console.log('[wp0] printed', pdf.length);
    return { pdf, loadMs, jsProbe };
  } catch (e) { console.log('[wp0] error', e.message); throw e; }
  finally {
    // Close and wait for 'closed' rather than destroy(): see wp0.md (destroy() straight after a print crashed the next window).
    if (process.env.SPIKE_DESTROY === '1') win.destroy();   // reproduces the crash
    else if (!win.isDestroyed()) await new Promise(r => { win.once('closed', r); win.close(); });
    console.log('[wp0] closed');
  }
}

// ---------- nativeImage ----------
// Builds a small RGBA bitmap, encodes PNG/JPEG, then contaminates each (EXIF/GPS marker, tEXt comment, appended
// polyglot payload) and checks that createFromBuffer -> resize -> toPNG drops all of it.
function tinyPng() {
  const w = 12, h = 4, buf = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) buf.writeUInt32BE(i % 2 ? 0x2457C5FF : 0x0B1F3AFF, i * 4);   // BGRA on mac is fine for a spike
  return nativeImage.createFromBitmap(buf, { width: w, height: h }).toDataURL();
}
function crc32(b) { let c, crc = 0xffffffff; for (const x of b) { c = (crc ^ x) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; } return (crc ^ 0xffffffff) >>> 0; }
function pngChunk(type, data) { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); }

function imageSpike() {
  const r = {};
  const W = 2400, H = 800, bmp = Buffer.alloc(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const o = (y * W + x) * 4; bmp[o] = x % 256; bmp[o + 1] = y % 256; bmp[o + 2] = 128; bmp[o + 3] = 255; }
  const src = nativeImage.createFromBitmap(bmp, { width: W, height: H });
  const png = src.toPNG(), jpg = src.toJPEG(85);
  // PNG + tEXt "GPS secret" chunk before IEND + trailing "<script>" payload
  const iend = png.length - 12;
  const dirtyPng = Buffer.concat([png.subarray(0, iend), pngChunk('tEXt', Buffer.from('Comment\0GPSSECRET-PNG')), png.subarray(iend), Buffer.from('<script>POLYGLOT</script>')]);
  // JPEG + APP1 "Exif" segment after SOI + trailing payload
  const exif = Buffer.from('Exif\0\0GPSSECRET-JPG'); const app1 = Buffer.alloc(4); app1.writeUInt16BE(0xffe1); app1.writeUInt16BE(exif.length + 2, 2);
  const dirtyJpg = Buffer.concat([jpg.subarray(0, 2), app1, exif, jpg.subarray(2), Buffer.from('<script>POLYGLOT</script>')]);
  fs.writeFileSync(path.join(OUT, 'dirty.png'), dirtyPng); fs.writeFileSync(path.join(OUT, 'dirty.jpg'), dirtyJpg);

  const reencode = (buf, label) => {
    const t0 = Date.now();
    const img = nativeImage.createFromBuffer(buf);
    if (img.isEmpty()) return { label, empty: true };
    const s = img.getSize(), long = Math.max(s.width, s.height), k = Math.min(1, 1200 / long);
    const out = (k < 1 ? img.resize({ width: Math.round(s.width * k), height: Math.round(s.height * k), quality: 'best' }) : img).toPNG();
    fs.writeFileSync(path.join(OUT, `clean-${label}.png`), out);
    const str = out.toString('latin1');
    return { label, inBytes: buf.length, inSize: s, outSize: nativeImage.createFromBuffer(out).getSize(), outBytes: out.length, ms: Date.now() - t0,
      gpsSurvives: str.includes('GPSSECRET'), polyglotSurvives: str.includes('POLYGLOT'),
      textChunks: ['tEXt', 'iTXt', 'zTXt', 'eXIf'].filter(t => str.includes(t)), endsWithIEND: out.subarray(-8, -4).toString() === 'IEND' };
  };
  r.png = reencode(dirtyPng, 'png');
  r.jpeg = reencode(dirtyJpg, 'jpeg');
  // Things that must be rejected
  r.svg = { empty: nativeImage.createFromBuffer(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>')).isEmpty() };
  r.garbage = { empty: nativeImage.createFromBuffer(Buffer.from('not an image at all')).isEmpty() };
  r.truncatedPng = { empty: nativeImage.createFromBuffer(png.subarray(0, 200)).isEmpty() };
  // GIF89a 1x1 (magic-bytes check must reject it even if nativeImage decodes it)
  const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
  r.gif = { empty: nativeImage.createFromBuffer(gif).isEmpty() };
  // Data URL size of a 1200px logo, to size the template budget
  r.cleanPngDataUrlKB = Math.round(fs.readFileSync(path.join(OUT, 'clean-png.png')).length * 4 / 3 / 1024);
  return r;
}

// ---------- run ----------
app.whenReady().then(async () => {
  console.log('[wp0] ready');
  if (app.dock) app.dock.hide();
  try {
    // safeStorage after ready
    console.log('[wp0] safeStorage probe');
    const ss = { isEncryptionAvailable: safeStorage.isEncryptionAvailable() };
    if (typeof safeStorage.getSelectedStorageBackend === 'function') { try { ss.backend = safeStorage.getSelectedStorageBackend(); } catch (e) { ss.backend = 'error: ' + e.message; } }
    if (typeof safeStorage.isAsyncEncryptionAvailable === 'function') { try { ss.asyncAvailable = await safeStorage.isAsyncEncryptionAvailable(); } catch (e) { ss.asyncAvailable = 'error: ' + e.message; } }
    ss.apis = Object.keys(Object.getPrototypeOf(safeStorage)).concat(Object.keys(safeStorage)).filter((v, i, a) => a.indexOf(v) === i);
    if (process.env.SPIKE_KEYCHAIN === '1') {
      try { const c = safeStorage.encryptString('spike'); ss.roundTrip = safeStorage.decryptString(c) === 'spike'; ss.cipherPrefix = c.subarray(0, 3).toString('latin1'); }
      catch (e) { ss.roundTripError = e.message; }
    } else ss.roundTrip = 'skipped (set SPIKE_KEYCHAIN=1)';
    // decryptString of garbage: what does failure look like?
    try { safeStorage.decryptString(Buffer.from('v10garbage-not-ciphertext')); ss.decryptGarbage = 'no throw'; } catch (e) { ss.decryptGarbage = 'throws: ' + e.message; }
    log('safeStorage', ss);

    log('nativeImage', imageSpike());

    // PDFs: A4 + Letter with the spec footer, plus font/size variants and option toggles
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lcr-'));
    const htmlPath = path.join(tmpDir, 'report.html');
    fs.writeFileSync(htmlPath, reportHtml({ title: 'Northwind Demo Cyber Essentials pre-assessment' }), { mode: 0o600 });
    log('tempFileMode', (fs.statSync(htmlPath).mode & 0o777).toString(8));
    const runs = [
      ['a4-arial10', pdfOptions('A4', FOOTERS.arial10)],
      ['letter-arial10', pdfOptions('Letter', FOOTERS.arial10)],
      ['a4-lato10', pdfOptions('A4', FOOTERS.lato10)],
      ['a4-nosize', pdfOptions('A4', FOOTERS.nosize)],
      ['a4-arial11exact', pdfOptions('A4', FOOTERS.arial11exact)],
      ['a4-arial11span', pdfOptions('A4', FOOTERS.arial11span)],
      ['a4-untagged', pdfOptions('A4', FOOTERS.arial10, { generateTaggedPDF: false, generateDocumentOutline: false })],
      ['a4-noheaderfooter', pdfOptions('A4', '', { displayHeaderFooter: false })],
    ];
    const pdfs = {};
    for (const [name, opts] of runs) {
      try {
        const { pdf, loadMs, jsProbe } = await printFile(htmlPath, opts);
        fs.writeFileSync(path.join(OUT, `${name}.pdf`), pdf);
        pdfs[name] = { bytes: pdf.length, loadMs, jsProbe };
      } catch (e) { pdfs[name] = { error: e.message }; }
    }
    // Option validation: unknown pageSize, bad margins
    for (const [name, opts] of [['badPageSize', pdfOptions('A9000', FOOTERS.arial10)], ['customSizeInches', pdfOptions({ width: 8.5, height: 11 }, FOOTERS.arial10)]]) {
      try { const { pdf } = await printFile(htmlPath, opts); pdfs[name] = { bytes: pdf.length }; fs.writeFileSync(path.join(OUT, `${name}.pdf`), pdf); }
      catch (e) { pdfs[name] = { error: e.message }; }
    }
    // data: URL of ~3 MB vs temp file
    const filler = 'data:image/png;base64,' + Buffer.alloc(2.3 * 1024 * 1024, 0x41).toString('base64');
    const bigHtml = reportHtml({ title: 'Big data URL', rows: 5, bigImage: filler });
    try { const { pdf } = await printFile(null, pdfOptions('A4', FOOTERS.arial10), { useURL: 'data:text/html;charset=utf-8;base64,' + Buffer.from(bigHtml).toString('base64') }); pdfs.bigDataUrl = { bytes: pdf.length, urlMB: +(bigHtml.length * 4 / 3 / 1048576).toFixed(2) }; fs.writeFileSync(path.join(OUT, 'big-dataurl.pdf'), pdf); }
    catch (e) { pdfs.bigDataUrl = { error: e.message }; }
    const bigPath = path.join(tmpDir, 'big.html'); fs.writeFileSync(bigPath, bigHtml, { mode: 0o600 });
    try { const { pdf } = await printFile(bigPath, pdfOptions('A4', FOOTERS.arial10)); pdfs.bigTempFile = { bytes: pdf.length }; }
    catch (e) { pdfs.bigTempFile = { error: e.message }; }
    fs.rmSync(tmpDir, { recursive: true, force: true });
    log('pdfs', pdfs);
  } catch (e) { log('fatal', e.stack); }
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 2));
  fs.rmSync(PROFILE, { recursive: true, force: true });
  app.exit(0);
});
