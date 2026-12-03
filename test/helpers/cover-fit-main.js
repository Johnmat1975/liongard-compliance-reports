// L12 cover-fit smoke, Electron side (dev/QA only; test/ is never packaged). Run by test/cover-fit.smoke.test.js as
//   electron test/helpers/cover-fit-main.js -ApplePersistenceIgnoreState YES     (LGCR_SMOKE_OUT=<dir>)
// The worst cover the product allows: 4 frameworks (its maximum), a client name that wraps to 2 lines, the MSP logo
// plate AND a client logo, the sector/region line, a "Prepared by" person, and in the technical edition the
// personal-data notice. Also 3 and 2 frameworks. The paper is NOT forced: it comes from the client's first country
// (L11: GB → A4, US → Letter), so both sizes are printed the way a real export resolves them.
const { app, BrowserWindow, session } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const PDF = require('../../src/main/report/pdf');
const MODEL = require('../../src/main/report/model');
const { renderHtml, footerTemplate } = require('../../src/main/report/render-html');
const { stateOf, snap, loaded, NOW } = require('./report-fixture');
const { sampleLogo } = require('../../scripts/render-sample');

const OUT = process.env.LGCR_SMOKE_OUT;
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'lgcr-cover-ud-')));
app.enableSandbox();
if (app.dock) app.dock.hide();

const CLIENT = 'Northwind Demo Regional Health and Community Services Partnership Ltd';
const SETS = { fw4: ['ce-plus', 'gdpr32', 'cis-ig1', 'iso'], fw3: ['ce', 'gdpr32', 'pci'], fw2: ['ce-plus', 'iso'] };

async function main() {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (_d, cb) => cb({ cancel: true }));
  const printer = PDF.createPrinter({ BrowserWindow, tmpRoot: os.tmpdir() });
  const src = `data:image/png;base64,${sampleLogo().toString('base64')}`;
  const brands = { solid: { color: '#0E7490', logo: { src, alt: 'Contoso IT logo' }, clientLogo: { src } }, stripe: { color: '#F5D000', logo: { src, alt: 'Contoso IT logo' }, clientLogo: { src } } };
  const manifest = [];
  for (const [set, frameworks] of Object.entries(SETS)) {
    for (const country of ['GB', 'US']) {
      for (const edition of ['technical', 'client']) {
        const brandName = set === 'fw4' && edition === 'client' ? 'stripe' : 'solid';
        const st = stateOf({ frameworks, edition, template: 'auditor', pageSize: null, clientName: CLIENT, preparedBy: { name: 'Pat Preparer', role: 'Virtual CISO' } }, []);
        const profile = { schema: 1, countries: [country, 'IE'], vertical: 'healthcare', certifications: [] };
        const model = MODEL.build(snap('northwind'), loaded, profile, st, NOW, { msp: { name: 'Contoso IT' }, purpose: 'export' });
        const pageSize = model.meta.pageSize;
        const pdf = await printer.print({ html: renderHtml(model, { brand: brands[brandName] }), footer: footerTemplate(model), pageSize });
        const file = `${set}-${country}-${edition}.pdf`;
        fs.writeFileSync(path.join(OUT, file), pdf);
        const cover = model.sections.find(s => s.id === 'cover');
        manifest.push({ file, pageSize, expectSize: country === 'US' ? 'Letter' : 'A4', client: CLIENT, classification: cover.classification,
          names: model.meta.names ? model.meta.names.warning : null, notCert: String(cover.notCertification).slice(0, 90), frameworks: frameworks.length, brand: brandName });
      }
    }
  }
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2));
}

app.whenReady().then(main).then(() => app.quit(), err => { console.error('SMOKE', err && err.stack || err); app.exit(1); });
