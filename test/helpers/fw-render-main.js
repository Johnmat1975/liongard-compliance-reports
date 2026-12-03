// Framework-native render smoke, Electron side (dev/QA only; test/ is never packaged). Run by
// test/fw-render.smoke.test.js as   electron test/helpers/fw-render-main.js -ApplePersistenceIgnoreState YES
// (LGCR_SMOKE_OUT=<dir>). Prints every view (table, grid, strategy, soa, profile) with every pack's report block,
// four frameworks at a time (the product's maximum, so the cover carries four "Mapped to … terms" lines), plus PCI
// and E8 alone, with a 2-line client name and both logos, on A4 and Letter (from the client's country, L11), in the
// QBR client edition and the auditor technical edition. Writes <dir>/manifest.json in test/helpers/page-map.py's shape.
const { app, BrowserWindow, session } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const PDF = require('../../src/main/report/pdf');
const MODEL = require('../../src/main/report/model');
const { renderHtml, footerTemplate, TECH_MARK } = require('../../src/main/report/render-html');
const { stateOf, snap, loaded, NOW } = require('./report-fixture');
const { sampleLogo } = require('../../scripts/render-sample');

const OUT = process.env.LGCR_SMOKE_OUT;
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'lgcr-fwrender-ud-')));
app.enableSandbox();
if (app.dock) app.dock.hide();

const CLIENT = 'Northwind Demo Regional Health and Community Services Partnership Ltd';
const SETS = {
  'ce-pci-e8-iso': ['ce', 'pci', 'e8', 'iso'],
  'csf-hipaa-ins-ceplus': ['csf', 'hipaa', 'ins', 'ce-plus'],
  'nis2-dora-gdpr-popia': ['nis2', 'dora', 'gdpr32', 'popia'],
  pci: ['pci'],
  e8: ['e8'],
};
const RUNS = [['qbr', 'client'], ['auditor', 'technical']];

async function main() {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (_d, cb) => cb({ cancel: true }));
  const printer = PDF.createPrinter({ BrowserWindow, tmpRoot: os.tmpdir() });
  const src = `data:image/png;base64,${sampleLogo().toString('base64')}`;
  const brand = { color: '#0E7490', logo: { src, alt: 'Contoso IT logo' }, clientLogo: { src } };
  const manifest = [];
  for (const [set, frameworks] of Object.entries(SETS)) {
    for (const country of ['GB', 'US']) {
      for (const [template, edition] of RUNS) {
        const st = stateOf({ frameworks, primary: frameworks[0], edition, template, pageSize: null, clientName: CLIENT, preparedBy: { name: 'Pat Preparer', role: 'Virtual CISO' } }, []);
        const profile = { schema: 1, countries: [country, 'IE'], vertical: 'healthcare', certifications: [] };
        const model = MODEL.build(snap('northwind'), loaded, profile, st, NOW, { msp: { name: 'Contoso IT' }, purpose: 'export' });
        const pdf = await printer.print({ html: renderHtml(model, { brand }), footer: footerTemplate(model), pageSize: model.meta.pageSize });
        const file = `${set}-${model.meta.pageSize}-${template}-${edition}.pdf`;
        fs.writeFileSync(path.join(OUT, file), pdf);
        const cover = model.sections.find(s => s.id === 'cover');
        manifest.push({ file, set, template, edition, pageSize: model.meta.pageSize, expectSize: country === 'US' ? 'Letter' : 'A4', techMark: TECH_MARK.trim(),
          client: CLIENT, classification: cover.classification, names: model.meta.names ? model.meta.names.warning : null, notCert: String(cover.notCertification).slice(0, 90),
          notOfficial: model.locked.frameworks.map(f => (f.report && f.report.notOfficial) || '').filter(Boolean), frameworks: frameworks.length });
      }
    }
  }
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2));
}

app.whenReady().then(main).then(() => app.quit(), err => { console.error('SMOKE', err && err.stack || err); app.exit(1); });
