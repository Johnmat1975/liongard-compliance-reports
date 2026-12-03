// Evidence annex smoke, Electron side (dev/QA only). Run by test/annex.smoke.test.js:
//   electron test/helpers/annex-smoke-main.js -ApplePersistenceIgnoreState YES     (LGCR_SMOKE_OUT=<dir>)
// Prints the synthetic Northwind annex (CE and GDPR Art 32) in en, fr, ja and ar, A4 and Letter, through the real
// report/pdf.js print window, and writes <dir>/manifest.json.
const { app, BrowserWindow, session } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const PDF = require('../../src/main/report/pdf');
const RA = require('../../src/main/report/render-annex');
const ANNEX = require('../../src/main/report/annex');
const MODEL = require('../../src/main/report/model');
const { stateOf, loaded } = require('./report-fixture');
const { snapshotOf } = require('./scenarios');

const OUT = process.env.LGCR_SMOKE_OUT;
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'lgcr-smoke-ud-')));
app.enableSandbox();
if (app.dock) app.dock.hide();

async function main() {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_d, cb) => cb({ cancel: true }));
  const printer = PDF.createPrinter({ BrowserWindow, tmpRoot: os.tmpdir() });
  const NOW = '2026-11-30T10:00:00.000Z';
  const s = snapshotOf('northwind', { now: NOW, loaded });
  const manifest = [];
  for (const language of ['en-GB', 'fr', 'ja', 'ar']) {
    const st = stateOf({ frameworks: ['ce', 'gdpr32'] });
    st.draft = { ...st.draft, language, edition: 'technical' };
    const m = MODEL.build(s, loaded, null, st, NOW, { msp: { name: 'Contoso IT' }, purpose: 'export' });
    for (const f of m.locked.frameworks) for (const pageSize of language === 'en-GB' ? PDF.PAGE_SIZES : ['A4']) {
      const view = ANNEX.viewOf(m, s, f.id);
      const doc = { view, hash: ANNEX.hashOf(view), client: 'Northwind Demo Regional Health and Community Services Partnership Ltd', msp: 'Contoso IT', report: { title: 'Cyber security compliance', version: 1, draft: true }, language, pageSize };
      const file = `annex-${language}-${f.id}-${pageSize}.pdf`;
      fs.writeFileSync(path.join(OUT, file), await printer.print({ html: RA.renderAnnex(doc), footer: RA.annexFooter(doc), pageSize }));
      manifest.push({ file, language, pageSize, hash: doc.hash, edition: 'annex' });
    }
  }
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 1));
}
app.whenReady().then(main).then(() => app.exit(0), err => { console.error(err && err.stack || err); app.exit(1); });
