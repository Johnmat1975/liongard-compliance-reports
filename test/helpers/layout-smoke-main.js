// Must-fix one-report-per-framework smoke, Electron side (dev/QA only; test/ is never packaged). Run by
// test/one-report-per-framework.smoke.test.js as  electron test/helpers/layout-smoke-main.js   (LGCR_SMOKE_OUT=<dir>)
// One synthetic 3-framework draft (CE, PCI DSS, GDPR Art 32; Northwind Demo) printed in both layouts through the real
// report/pdf.js print window: the combined report (1 PDF) and one report per framework (3 PDFs, client and technical).
// Writes <dir>/manifest.json in pdf-smoke.py's shape plus the per-framework facts the Node side checks.
const { app, BrowserWindow, session } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const PDF = require('../../src/main/report/pdf');
const LAYOUT = require('../../src/main/report/layout');
const ISSUE = require('../../src/main/report/issue');
const { renderHtml, footerTemplate } = require('../../src/main/report/render-html');
const { stateOf, snap, loaded, NOW } = require('./report-fixture');

const OUT = process.env.LGCR_SMOKE_OUT;
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'lgcr-smoke-ud-')));
app.enableSandbox();
if (app.dock) app.dock.hide();

const FW = ['ce', 'pci', 'gdpr32'];

async function main() {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (_d, cb) => cb({ cancel: true }));
  const printer = PDF.createPrinter({ BrowserWindow, tmpRoot: os.tmpdir() });
  const brand = { name: 'Contoso IT', color: '#0E7490' };
  const manifest = [];
  const entry = (file, m, extra = {}) => ({
    file, scenario: 'northwind', pageSize: m.meta.pageSize, draft: !!m.meta.draft, lang: m.meta.language,
    controlIds: [...new Set(Object.values(m.locked.controls).map(c => c.id))],
    statement: m.locked.basis.statement, provenance: m.provenance.line, reportId: m.meta.reportId, ...extra,
  });
  for (const layout of ['combined', 'perFramework']) {
    for (const edition of ['client', 'technical']) {
      const st = stateOf({ frameworks: FW, primary: 'ce', layout, edition, language: 'en-GB' }, []);
      const set = LAYOUT.buildSet(snap('northwind'), loaded, null, st, NOW, { msp: { name: 'Contoso IT' }, purpose: 'export' });
      if (set.layout !== layout) throw new Error(`asked for ${layout}, got ${set.layout}`);
      for (const r of set.reports) {
        const m = r.model;
        const pdf = await printer.print({ html: renderHtml(m, { brand }), footer: footerTemplate(m), pageSize: m.meta.pageSize });
        const file = ISSUE.fileName({ client: m.client.name, framework: r.code || m.meta.fileCode || 'CE', date: NOW.slice(0, 10), version: 1, draft: true, ext: 'pdf', edition });
        const name = `${layout}-${file}`;
        fs.writeFileSync(path.join(OUT, name), pdf);
        manifest.push(entry(name, m, {
          layout, edition, packId: r.packId, suffix: r.suffix, parent: m.meta.parentReportId || null,
          frameworkNames: m.locked.frameworks.map(f => f.name), siblings: (m.meta.siblings || []).map(s => s.name),
          otherNames: set.combined.locked.frameworks.filter(f => !m.meta.frameworks.includes(f.id)).map(f => f.name),
        }));
      }
    }
  }
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2));
}

app.whenReady().then(main).then(() => app.quit(), err => { console.error('SMOKE', err && err.stack || err); app.exit(1); });
