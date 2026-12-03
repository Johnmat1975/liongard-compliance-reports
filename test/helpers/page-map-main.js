// L18/L21 page-map smoke, Electron side (dev/QA only; test/ is never packaged). Run by test/page-map.smoke.test.js as
//   electron test/helpers/page-map-main.js -ApplePersistenceIgnoreState YES     (LGCR_SMOKE_OUT=<dir>)
// Prints the three layout shapes (test/helpers/layout-shapes.js: fw4, sparse Astro-like, heavy Contoso-like) on A4 and
// Letter (from the client's country, L11), in both editions, through the real report/pdf.js print window, with an MSP
// logo. Writes <dir>/manifest.json for test/helpers/page-map.py.
const { app, BrowserWindow, session } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const PDF = require('../../src/main/report/pdf');
const { renderHtml, footerTemplate, TECH_MARK } = require('../../src/main/report/render-html');
const { SHAPES, layoutModel } = require('./layout-shapes');
const { sampleLogo } = require('../../scripts/render-sample');

const OUT = process.env.LGCR_SMOKE_OUT;
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'lgcr-pagemap-ud-')));
app.enableSandbox();
if (app.dock) app.dock.hide();

async function main() {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (_d, cb) => cb({ cancel: true }));
  const printer = PDF.createPrinter({ BrowserWindow, tmpRoot: os.tmpdir() });
  const brand = { color: '#0E7490', logo: { src: `data:image/png;base64,${sampleLogo().toString('base64')}`, alt: 'Contoso IT logo' } };
  const manifest = [];
  for (const name of Object.keys(SHAPES)) {
    for (const country of ['GB', 'US']) {
      for (const edition of ['client', 'technical']) {
        const model = layoutModel(name, { edition, country });
        const pdf = await printer.print({ html: renderHtml(model, { brand }), footer: footerTemplate(model), pageSize: model.meta.pageSize });
        const file = `${name}-${model.meta.pageSize}-${edition}.pdf`;
        fs.writeFileSync(path.join(OUT, file), pdf);
        manifest.push({ file, shape: name, edition, pageSize: model.meta.pageSize, techMark: TECH_MARK.trim(), frameworks: SHAPES[name].frameworks.length });
      }
    }
  }
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2));
}

app.whenReady().then(main).then(() => app.quit(), err => { console.error('SMOKE', err && err.stack || err); app.exit(1); });
