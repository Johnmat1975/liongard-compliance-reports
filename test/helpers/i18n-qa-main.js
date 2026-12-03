// i18n-qa PDF smoke, Electron side (dev/QA only; test/ is never packaged). Run by test/i18n-qa.smoke.test.js (or by
// hand) as   electron test/helpers/i18n-qa-main.js -ApplePersistenceIgnoreState YES     (LGCR_SMOKE_OUT=<dir>)
// The synthetic Northwind report in every report language (en + every locale file), two framework sets (the 4-framework
// Northwind set and NIS2 + DORA + GDPR), the QBR client edition and the auditor technical edition, A4 (client in
// Ireland), with a 2-line client name and both logos. Writes <dir>/<lang>-<set>-<edition>.pdf and .html, and
// <dir>/manifest.json for test/helpers/i18n-qa.py. LGCR_I18N_LANGS=fr,ar limits the languages.
const { app, BrowserWindow, session } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const PDF = require('../../src/main/report/pdf');
const MODEL = require('../../src/main/report/model');
const I18N = require('../../src/main/report/i18n');
const { renderHtml, footerTemplate, TECH_MARK } = require('../../src/main/report/render-html');
const { stateOf, snap, loaded, NOW } = require('./report-fixture');
const { sampleLogo } = require('../../scripts/render-sample');

const OUT = process.env.LGCR_SMOKE_OUT;
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'lgcr-i18nqa-ud-')));
app.enableSandbox();
if (app.dock) app.dock.hide();

const CLIENT = 'Northwind Demo Regional Health and Community Services Partnership Ltd';
const SETS = { fw4: ['ce-plus', 'gdpr32', 'cis-ig1', 'iso'], eu: ['nis2', 'dora', 'gdpr32'] };
const RUNS = [['qbr', 'client'], ['auditor', 'technical']];
const LANGS = (process.env.LGCR_I18N_LANGS ? process.env.LGCR_I18N_LANGS.split(',') : ['en', ...I18N.available()]).filter(Boolean);

async function main() {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (_d, cb) => cb({ cancel: true }));
  const printer = PDF.createPrinter({ BrowserWindow, tmpRoot: os.tmpdir() });
  const src = `data:image/png;base64,${sampleLogo().toString('base64')}`;
  const brand = { color: '#0E7490', logo: { src, alt: 'Contoso IT logo' }, clientLogo: { src } };
  const manifest = [];
  for (const lang of LANGS) {
    const language = lang === 'en' ? 'en-GB' : lang;
    for (const [set, frameworks] of Object.entries(SETS)) {
      for (const [template, edition] of RUNS) {
        const st = stateOf({ frameworks, primary: frameworks[0], edition, template, pageSize: null, clientName: CLIENT, language, preparedBy: { name: 'Pat Preparer', role: 'Virtual CISO' } }, []);
        const profile = { schema: 1, countries: ['IE', 'GB'], vertical: 'healthcare', certifications: [] };
        const model = MODEL.build(snap('northwind'), loaded, profile, st, NOW, { msp: { name: 'Contoso IT' }, purpose: 'export' });
        const html = renderHtml(model, { brand });
        const pdf = await printer.print({ html, footer: footerTemplate(model), pageSize: model.meta.pageSize });
        const base = `${lang}-${set}-${edition}`;
        fs.writeFileSync(path.join(OUT, `${base}.pdf`), pdf);
        fs.writeFileSync(path.join(OUT, `${base}.html`), html);
        const t = I18N.translator(language);
        const cover = model.sections.find(s => s.id === 'cover');
        manifest.push({ file: `${base}.pdf`, html: `${base}.html`, lang, language, dir: t.dir, set, edition, template, pageSize: model.meta.pageSize, client: CLIENT,
          techMark: TECH_MARK.trim(), notCert: String(cover.notCertification).slice(0, 60),
          about: t('section.summary'),   // must-fix report-content: the summary follows the cover
          machine: lang === 'en' ? null : t('render.lang.machine'), machineEn: lang === 'en' ? null : I18N.EN()('render.lang.machine'),
          pageWord: t('render.footer.pageBefore').trim(), statusWords: ['PASS', 'FAIL', 'IN PART', 'NOT ASSESSED', 'NO EVIDENCE'].map(w => t.status(w)) });
      }
    }
  }
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2));
}

app.whenReady().then(main).then(() => app.quit(), err => { console.error('SMOKE', err && err.stack || err); app.exit(1); });
