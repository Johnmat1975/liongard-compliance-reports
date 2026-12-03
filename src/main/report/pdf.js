// PDF from the report HTML (WP10, spec D9; print findings in docs/build/wp0.md).
//
// One render path: renderHtml(model) → this module → printToPDF. The HTML is written to a fresh temp folder as a 0600
// file and loaded in a hidden, sandboxed BrowserWindow with JavaScript off, navigation and pop-ups denied. It is never
// the app window and never a data: URL (a ~3 MB data: URL fails to load, WP0 §1). The window is closed and its
// 'closed' event awaited, never destroy()ed: destroy() straight after printing crashes the next print (WP0 §2).
// One print at a time: createPrinter() queues calls.
//
//   pdfOptions({ pageSize, footer }) → the printToPDF options (pure; tagged PDF and outline flags on, empty header,
//                                      the locked footer from render-html.js footerTemplate(model))
//   printHtml({ BrowserWindow, html, footer, pageSize, tmpRoot }) → Promise<Buffer>   one print
//   createPrinter({ BrowserWindow, tmpRoot }) → { print({ html, footer, pageSize }) → Promise<Buffer>, busy() }
//   PAGE_SIZES, MARGINS
//
// The PDF is "Tagged PDF" (structure tree, /Lang, outline). It is never described as PDF/UA: the footer is untagged
// and there is no XMP title (WP0 §3-4).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PAGE_SIZES = ['A4', 'Letter'];
const MARGINS = { top: 0.6, bottom: 0.7, left: 0.55, right: 0.55 };   // inches; render-html.js PAGE_MARGIN matches

function pageSizeOf(v) {
  if (!PAGE_SIZES.includes(v)) throw new Error('Choose A4 or Letter for the PDF.');   // printToPDF throws on unknown names
  return v;
}

function pdfOptions({ pageSize, footer }) {
  if (typeof footer !== 'string' || !footer) throw new Error('The PDF needs its footer (provenance and page numbers).');
  return {
    pageSize: pageSizeOf(pageSize), landscape: false, printBackground: true, preferCSSPageSize: false,
    margins: { ...MARGINS },
    displayHeaderFooter: true, headerTemplate: '<span></span>', footerTemplate: footer,
    generateTaggedPDF: true, generateDocumentOutline: true,
  };
}

// The print window: never shown, sandboxed, no script, no preload, no navigation, no pop-ups.
const WINDOW = Object.freeze({
  show: false, backgroundColor: '#ffffff',
  webPreferences: Object.freeze({ sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false, webviewTag: false, spellcheck: false }),
});

async function printHtml({ BrowserWindow, html, footer, pageSize, tmpRoot = os.tmpdir() }) {
  if (typeof BrowserWindow !== 'function') throw new Error('PDF printing is only available in the app.');
  if (typeof html !== 'string' || !html.startsWith('<!doctype html>')) throw new Error('This is not a rendered report.');
  const options = pdfOptions({ pageSize, footer });
  const dir = fs.mkdtempSync(path.join(tmpRoot, 'lgcr-print-'));   // 0700, unique per print
  const file = path.join(dir, 'report.html');
  let win = null;
  try {
    fs.writeFileSync(file, html, { mode: 0o600 });
    win = new BrowserWindow({ ...WINDOW, webPreferences: { ...WINDOW.webPreferences } });
    win.webContents.on('will-navigate', e => e.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    await win.loadFile(file);                       // fonts are data: URIs, applied by the time this resolves (WP0 §1)
    const pdf = Buffer.from(await win.webContents.printToPDF(options));
    if (pdf.subarray(0, 5).toString('latin1') !== '%PDF-') throw new Error('The PDF engine returned something that is not a PDF.');
    return pdf;
  } finally {
    if (win && !win.isDestroyed()) await new Promise(r => { win.once('closed', r); win.close(); });
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// A queue so only one print window exists at a time (WP0 §2).
function createPrinter({ BrowserWindow, tmpRoot } = {}) {
  let tail = Promise.resolve();
  let pending = 0;
  return {
    print({ html, footer, pageSize }) {
      pending++;
      const job = tail.then(() => printHtml({ BrowserWindow, html, footer, pageSize, tmpRoot }));
      tail = job.catch(() => {}).finally(() => { pending--; });
      return job;
    },
    busy: () => pending > 0,
  };
}

module.exports = { pdfOptions, printHtml, createPrinter, pageSizeOf, PAGE_SIZES, MARGINS, WINDOW };
