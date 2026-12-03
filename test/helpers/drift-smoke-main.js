// Drift report smoke, Electron side (dev/QA only). Run by test/drift.smoke.test.js:
//   electron test/helpers/drift-smoke-main.js -ApplePersistenceIgnoreState YES     (LGCR_SMOKE_OUT=<dir>)
// Prints the synthetic drift (test/drift.test.js scenario) in en, fr, ja and ar, client and technical, A4 and Letter,
// through the real report/pdf.js print window, and writes <dir>/manifest.json.
const { app, BrowserWindow, session } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const PDF = require('../../src/main/report/pdf');
const RD = require('../../src/main/report/render-drift');
const DRIFT = require('../../src/main/report/drift');
const MODEL = require('../../src/main/report/model');
const { stateOf, loaded } = require('./report-fixture');
const { snapshotOf } = require('./scenarios');

const OUT = process.env.LGCR_SMOKE_OUT;
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'lgcr-smoke-ud-')));
app.enableSandbox();
if (app.dock) app.dock.hide();

function scenario() {
  const NOW = '2026-11-30T10:00:00.000Z';
  const p = snapshotOf('northwind', { now: NOW, loaded });
  const n = JSON.parse(JSON.stringify(p));
  n.id = 'next'; n.pulledOn = n.finishedOn = '2026-12-28T10:00:00.000Z';
  const c = k => n.checks.find(x => x.key === k);
  for (let i = 0; i < 30; i++) c('privMfa').items.push({ kind: 'account', t: `admin${i}@northwinddemo.com`, d: 'no MFA' });
  c('stale').status = 'fail'; c('stale').items = [{ kind: 'account', t: 'old.user', d: '120 days' }];
  c('backup').status = 'pass'; c('backup').unread = false;
  c('patch').items.shift();
  c('dmarc').status = 'pass'; c('dmarc').items = [];
  n.sources[0].health = 'Failing'; n.sources.pop();
  const st = stateOf({ frameworks: ['ce', 'pci', 'gdpr32'] });
  const m = s => MODEL.build(s, loaded, null, st, NOW, { msp: { name: 'Contoso IT' } });
  return DRIFT.drift(p, n, { prevModel: m(p), nextModel: m(n) });
}

async function main() {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_d, cb) => cb({ cancel: true }));
  const printer = PDF.createPrinter({ BrowserWindow, tmpRoot: os.tmpdir() });
  const drift = scenario();
  const manifest = [];
  for (const language of ['en-GB', 'fr', 'ja', 'ar']) for (const edition of ['client', 'technical']) for (const pageSize of PDF.PAGE_SIZES) {
    const view = { drift, client: 'Northwind Demo Regional Health and Community Services Partnership Ltd', msp: 'Contoso IT', preparedBy: 'Pat Preparer', baseline: { kind: 'issued', title: 'Cyber Essentials report', version: 1, issuedAt: '2026-11-30T10:00:00.000Z' }, language, edition, pageSize };
    const file = `drift-${language}-${edition}-${pageSize}.pdf`;
    fs.writeFileSync(path.join(OUT, file), await printer.print({ html: RD.renderDrift(view), footer: RD.driftFooter(view), pageSize }));
    manifest.push({ file, language, edition, pageSize });
  }
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 1));
}
app.whenReady().then(main).then(() => app.exit(0), err => { console.error(err && err.stack || err); app.exit(1); });
