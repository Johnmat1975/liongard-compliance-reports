// i18n foundation PDF smoke, Electron side (dev/QA only; test/ is never packaged). Run by test/i18n.smoke.test.js as
//   electron test/helpers/i18n-smoke-main.js -ApplePersistenceIgnoreState YES     (LGCR_SMOKE_OUT=<dir>)
// Synthetic Northwind reports whose MSP-entered text (client name, MSP name, title, period, classification, narrative,
// commentary, a finding, a recommendation, sign-off names) is in Japanese, Arabic, Hebrew, Thai, Russian and Hindi,
// printed through the real report/pdf.js window; plus an Arabic and a Hebrew right-to-left report (test-only locales
// registered in memory: the report's own wording falls back to English, the document is dir="rtl"). Writes
// <dir>/manifest.json with the strings test/helpers/i18n-smoke.py must find, glyph for glyph, in each PDF.
const { app, BrowserWindow, session } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const PDF = require('../../src/main/report/pdf');
const I18N = require('../../src/main/report/i18n');
const { renderHtml, footerTemplate } = require('../../src/main/report/render-html');
const { stateOf, build, controlWith } = require('./report-fixture');

const OUT = process.env.LGCR_SMOKE_OUT;
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'lgcr-i18n-ud-')));
app.enableSandbox();
if (app.dock) app.dock.hide();

// Synthetic sample text per script (no real organisation or person).
const SAMPLES = {
  ja: { client: '株式会社ノースウィンド デモ', msp: 'コントソ IT サービス', text: '多要素認証をすべての管理者アカウントに適用します。来月までに完了予定です。', person: '山田 花子' },
  ar: { client: 'شركة نورثويند التجريبية', msp: 'كونتوسو لتقنية المعلومات', text: 'سنفعّل المصادقة متعددة العوامل لجميع حسابات المسؤولين خلال هذا الربع.', person: 'سارة أحمد' },
  he: { client: 'נורת׳וינד הדגמה בע״מ', msp: 'קונטוסו מערכות מידע', text: 'נפעיל אימות רב־שלבי לכל חשבונות המנהלים ברבעון הזה.', person: 'דנה לוי' },
  th: { client: 'บริษัท นอร์ธวินด์ เดโม จำกัด', msp: 'คอนโทโซ ไอที', text: 'เราจะเปิดใช้การยืนยันตัวตนแบบหลายปัจจัยสำหรับบัญชีผู้ดูแลระบบทุกบัญชีในไตรมาสนี้', person: 'สมชาย ใจดี' },
  ru: { client: 'ООО «Нортвинд Демо»', msp: 'Контосо ИТ', text: 'Мы включим многофакторную аутентификацию для всех учётных записей администраторов в этом квартале.', person: 'Анна Смирнова' },
  hi: { client: 'नॉर्थविंड डेमो प्राइवेट लिमिटेड', msp: 'कॉन्टोसो आईटी सेवाएँ', text: 'हम इस तिमाही में सभी व्यवस्थापक खातों के लिए बहु-कारक प्रमाणीकरण लागू करेंगे।', person: 'प्रिया शर्मा' },
};
// Two right-to-left documents: the same Arabic and Hebrew text, with the report language set to ar / he.
const RUNS = [
  ...Object.keys(SAMPLES).map(k => ({ name: `msp-${k}`, script: k, language: 'en-GB' })),
  { name: 'rtl-ar', script: 'ar', language: 'ar' },
  { name: 'rtl-he', script: 'he', language: 'he' },
];

async function main() {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (_d, cb) => cb({ cancel: true }));
  I18N.register('ar', {}, { reviewed: false, reviewer: null, date: null });
  I18N.register('he', {}, { reviewed: false, reviewer: null, date: null });
  const printer = PDF.createPrinter({ BrowserWindow, tmpRoot: os.tmpdir() });
  const manifest = [];
  for (const r of RUNS) {
    const s = SAMPLES[r.script];
    const frameworks = ['ce', 'gdpr32'];
    const probe = build(stateOf({ frameworks }));
    const fail = controlWith(probe, ['fail'], ['ce']);
    const ops = [
      { op: 'meta', title: s.text.slice(0, 40), period: s.client, classification: s.client, language: r.language },
      { op: 'narrative', text: s.text },
      { op: 'commentary', controlKey: fail.key, text: s.text },
      { op: 'finding', finding: { title: s.client, severity: 'high', description: s.text, recommendation: s.text, owner: s.person, due: '2027-01-31', controls: [fail.key] } },
      { op: 'recommendation', recommendation: { title: s.client, text: s.text, priority: 'P1', effort: 'S', quarter: 'Q1 2027', owner: s.person, checks: ['privMfa'] } },
      { op: 'signoff', preparedBy: { name: s.person, role: s.msp }, reviewedBy: null, clientAck: [{ name: s.person, role: s.client }] },
    ];
    const st = stateOf({ frameworks, template: 'qbr', edition: 'client', clientName: s.client, language: 'en-GB' }, ops);
    const model = build(st, { purpose: 'export', msp: { name: s.msp } });
    const pdf = await printer.print({ html: renderHtml(model, { brand: { name: s.msp } }), footer: footerTemplate(model), pageSize: model.meta.pageSize });
    const file = `${r.name}.pdf`;
    fs.writeFileSync(path.join(OUT, file), pdf);
    manifest.push({ file, script: r.script, language: r.language, dir: I18N.dirOf(r.language), expect: [s.client, s.msp, s.person, s.text] });
  }
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2));
}

app.whenReady().then(main).then(() => app.quit(), err => { console.error('SMOKE', err && err.stack || err); app.exit(1); });
