// AC-23 smoke, Electron side (dev/QA only; test/ is never packaged). Run by test/pdf.smoke.test.js as
//   electron test/helpers/pdf-smoke-main.js -ApplePersistenceIgnoreState YES     (LGCR_SMOKE_OUT=<dir>)
// It builds 3 synthetic scenarios, renders them with render-html.js and prints each on A4 and Letter through the real
// report/pdf.js print window, then writes <dir>/manifest.json with what the Python reader must find in each PDF.
const { app, BrowserWindow, session } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const PDF = require('../../src/main/report/pdf');
const { renderHtml, footerTemplate } = require('../../src/main/report/render-html');
const { stateOf, build } = require('./report-fixture');
const { sampleLogo } = require('../../scripts/render-sample');

const OUT = process.env.LGCR_SMOKE_OUT;
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'lgcr-smoke-ud-')));
app.enableSandbox();
if (app.dock) app.dock.hide();

// 3 scenarios: a 4-framework auditor/technical issued report (the long-cover Letter case WP9 asked for), an empty
// environment as a QBR draft, and the MFA 46-of-47 tenant across CE, PCI, E8 and CIS, issued in en-US.
const SCENARIOS = [
  { name: 'northwind', scenario: 'northwind', opts: { frameworks: ['ce', 'gdpr32', 'cis-ig1', 'pci'], template: 'auditor', edition: 'technical', language: 'en-GB' }, issued: true },
  { name: 'empty-env', scenario: 'empty-env', opts: { frameworks: ['ce', 'cis-ig1'], template: 'qbr', edition: 'client', language: 'en-GB' }, issued: false },
  { name: 'mfa-46-of-47', scenario: 'mfa-46-of-47', opts: { frameworks: ['ce', 'pci', 'e8', 'cis-ig1'], template: 'qbr', edition: 'client', language: 'en-US' }, issued: true },
];

async function main() {
  // No page may reach the network (the report has none to fetch; this proves it).
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (_d, cb) => cb({ cancel: true }));
  const printer = PDF.createPrinter({ BrowserWindow, tmpRoot: os.tmpdir() });
  const brand = { color: '#0E7490', logo: { src: `data:image/png;base64,${sampleLogo().toString('base64')}`, alt: 'Contoso IT logo' } };
  const manifest = [];
  for (const s of SCENARIOS) {
    for (const pageSize of PDF.PAGE_SIZES) {
      const st = stateOf({ ...s.opts, pageSize }, []);
      const draft = s.issued ? { ...st.draft, state: 'issued' } : st.draft;
      const model = build({ draft, register: st.register }, { scenario: s.scenario, purpose: 'export' });
      // L11: print the size the model resolved (model.meta.pageSize is never null); it must be the one asked for.
      if (model.meta.pageSize !== pageSize) throw new Error(`${s.name}: model.meta.pageSize ${model.meta.pageSize}, expected ${pageSize}`);
      const pdf = await printer.print({ html: renderHtml(model, { brand }), footer: footerTemplate(model), pageSize: model.meta.pageSize });
      const file = `${s.name}-${pageSize}.pdf`;
      fs.writeFileSync(path.join(OUT, file), pdf);
      manifest.push({
        file, scenario: s.name, pageSize, draft: !!model.meta.draft, lang: model.meta.language,
        controlIds: [...new Set(Object.values(model.locked.controls).map(c => c.id))],
        statement: model.locked.basis.statement, provenance: model.provenance.line, reportId: model.meta.reportId,
      });
    }
  }
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2));
}

app.whenReady().then(main).then(() => app.quit(), err => { console.error('SMOKE', err && err.stack || err); app.exit(1); });
