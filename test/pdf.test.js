// WP10: report/pdf.js with a fake BrowserWindow (the real print is pdf.smoke.test.js, behind LGCR_QA=1).
// D9 and WP0: hidden, sandboxed, script-free window; temp file 0600 (never a data: URL); tagged PDF and outline;
// empty header and the locked footer; close and await 'closed' (never destroy); one print at a time.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const PDF = require('../src/main/report/pdf');
const { tempDir } = require('./helpers/fake-electron');

const HTML = '<!doctype html><html lang="en-GB"><head><title>t</title></head><body>x</body></html>';
const FOOTER = '<div>footer</div>';

// A fake BrowserWindow that records what the module does with it.
function fakeWindowClass({ output = Buffer.from('%PDF-1.7 fake'), delay = 0, fail = null } = {}) {
  const log = { created: [], live: 0, maxLive: 0 };
  class Win {
    constructor(opts) {
      this.opts = opts; this.handlers = {}; this.closed = false; this.destroyed = false; this.events = {};
      log.created.push(this); log.live++; log.maxLive = Math.max(log.maxLive, log.live);
      const self = this;
      this.webContents = {
        on(n, fn) { self.handlers[n] = fn; },
        setWindowOpenHandler(fn) { self.openHandler = fn; },
        async printToPDF(o) {
          self.printOptions = o;
          self.fileAtPrint = { exists: fs.existsSync(self.file), mode: fs.statSync(self.file).mode & 0o777, text: fs.readFileSync(self.file, 'utf8') };
          if (delay) await new Promise(r => setTimeout(r, delay));
          if (fail) throw new Error(fail);
          return output;
        },
      };
    }
    async loadFile(f) { this.file = f; }
    loadURL() { throw new Error('loadURL must not be used'); }
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; throw new Error('destroy() must not be used'); }
    once(n, fn) { this.events[n] = fn; }
    close() { this.closed = true; log.live--; setImmediate(() => this.events.closed && this.events.closed()); }
  }
  return { Win, log };
}

test('pdfOptions: tagged PDF and outline, empty header, the given footer, WP0 margins, page size validated', () => {
  const o = PDF.pdfOptions({ pageSize: 'Letter', footer: FOOTER });
  assert.deepEqual(o, {
    pageSize: 'Letter', landscape: false, printBackground: true, preferCSSPageSize: false,
    margins: { top: 0.6, bottom: 0.7, left: 0.55, right: 0.55 },
    displayHeaderFooter: true, headerTemplate: '<span></span>', footerTemplate: FOOTER,
    generateTaggedPDF: true, generateDocumentOutline: true,
  });
  assert.throws(() => PDF.pdfOptions({ pageSize: 'A9000', footer: FOOTER }), /A4 or Letter/);
  assert.throws(() => PDF.pdfOptions({ pageSize: 'A4', footer: '' }), /footer/);
});

test('printHtml: hidden, sandboxed, JS-off window; 0600 temp file loaded by path; closed (not destroyed); temp removed', async () => {
  const { Win, log } = fakeWindowClass();
  const root = tempDir();
  const out = await PDF.printHtml({ BrowserWindow: Win, html: HTML, footer: FOOTER, pageSize: 'A4', tmpRoot: root });
  assert.equal(out.toString(), '%PDF-1.7 fake');
  const w = log.created[0];
  assert.equal(w.opts.show, false);
  assert.deepEqual(w.opts.webPreferences, { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false, webviewTag: false, spellcheck: false });
  assert.ok(!('preload' in w.opts.webPreferences));
  assert.ok(path.isAbsolute(w.file) && w.file.startsWith(root) && w.file.endsWith('report.html'));
  assert.deepEqual(w.fileAtPrint, { exists: true, mode: 0o600, text: HTML });
  assert.equal(w.printOptions.generateTaggedPDF, true);
  assert.equal(w.printOptions.footerTemplate, FOOTER);
  // Navigation and pop-ups are refused.
  let prevented = false;
  w.handlers['will-navigate']({ preventDefault: () => { prevented = true; } });
  assert.ok(prevented);
  assert.deepEqual(w.openHandler(), { action: 'deny' });
  assert.equal(w.closed, true);
  assert.equal(w.destroyed, false);
  assert.deepEqual(fs.readdirSync(root), [], 'temp folder removed');
});

test('printHtml: refuses non-report HTML, a non-PDF result, and outside the app; cleans up after a failure', async () => {
  const root = tempDir();
  await assert.rejects(PDF.printHtml({ BrowserWindow: fakeWindowClass().Win, html: '<p>x</p>', footer: FOOTER, pageSize: 'A4', tmpRoot: root }), /not a rendered report/);
  await assert.rejects(PDF.printHtml({ BrowserWindow: fakeWindowClass({ output: Buffer.from('<html>') }).Win, html: HTML, footer: FOOTER, pageSize: 'A4', tmpRoot: root }), /not a PDF/);
  const broken = fakeWindowClass({ fail: 'GPU process gone' });
  await assert.rejects(PDF.printHtml({ BrowserWindow: broken.Win, html: HTML, footer: FOOTER, pageSize: 'A4', tmpRoot: root }), /GPU process gone/);
  assert.equal(broken.log.created[0].closed, true);
  assert.deepEqual(fs.readdirSync(root), []);
  await assert.rejects(PDF.printHtml({ BrowserWindow: undefined, html: HTML, footer: FOOTER, pageSize: 'A4' }), /only available in the app/);
});

test('createPrinter: one print window at a time, in order, and a failure does not stall the queue', async () => {
  const { Win, log } = fakeWindowClass({ delay: 15 });
  const printer = PDF.createPrinter({ BrowserWindow: Win, tmpRoot: tempDir() });
  const jobs = [printer.print({ html: HTML, footer: FOOTER, pageSize: 'A4' }), printer.print({ html: HTML, footer: FOOTER, pageSize: 'Bad' }), printer.print({ html: HTML, footer: FOOTER, pageSize: 'Letter' })];
  assert.equal(printer.busy(), true);
  const res = await Promise.allSettled(jobs);
  assert.deepEqual(res.map(r => r.status), ['fulfilled', 'rejected', 'fulfilled']);
  assert.equal(log.maxLive, 1);
  assert.deepEqual(log.created.map(w => w.printOptions.pageSize), ['A4', 'Letter']);
  await new Promise(r => setImmediate(r));
  assert.equal(printer.busy(), false);
});
