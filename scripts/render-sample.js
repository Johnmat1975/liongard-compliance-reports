#!/usr/bin/env node
// Dev only (not shipped: build.files is src/**). Renders a sample report from the synthetic Northwind Demo data, so the
// report design can be reviewed without a Liongard key or the app.
//
//   node scripts/render-sample.js                       → docs/build/samples/sample-report.html (client edition, QBR, draft)
//   node scripts/render-sample.js --auditor --technical  → auditor template, technical appendix edition
//   --letter                                             → US Letter and en-US dates
//   node scripts/render-sample.js --issued --colour "#FFD100" --out docs/build/samples/x.html
//
// Synthetic data only (test/fixtures-synth via test/helpers): the MSP is "Contoso IT", the client "Northwind Demo".
// The logo is a plain geometric mark drawn here, not a real company's.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { stateOf, build, controlWith } = require('../test/helpers/report-fixture');
const { renderHtml } = require('../src/main/report/render-html');

const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const flag = f => args.includes(f);
const value = (f, d) => { const i = args.indexOf(f); return i >= 0 && args[i + 1] ? args[i + 1] : d; };

// A minimal PNG encoder (RGBA, no filter) for the synthetic logo.
function png(w, h, pixel) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = buf => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const rows = [];
  for (let y = 0; y < h; y++) { const r = Buffer.alloc(1 + w * 4); for (let x = 0; x < w; x++) r.set(pixel(x, y), 1 + x * 4); rows.push(r); }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}
// "Contoso IT" mark: three stepped bars in a teal and slate, on transparency.
function sampleLogo() {
  const W = 360, H = 120;
  const bars = [[20, 70, 60, 100, [14, 116, 144]], [70, 45, 110, 100, [14, 116, 144]], [120, 20, 160, 100, [51, 65, 85]], [180, 58, 340, 66, [51, 65, 85]], [180, 74, 300, 82, [14, 116, 144]]];
  return png(W, H, (x, y) => { for (const [x0, y0, x1, y1, c] of bars) if (x >= x0 && x < x1 && y >= y0 && y < y1) return [...c, 255]; return [0, 0, 0, 0]; });
}

function sampleModel() {
  const template = flag('--auditor') ? 'auditor' : 'qbr';
  const edition = flag('--technical') ? 'technical' : 'client';
  const probe = build(stateOf({ template, edition }));
  const fail = controlWith(probe, ['fail'], ['ce']);
  const awaiting = controlWith(probe, ['awaiting'], ['ce']);
  const partial = controlWith(probe, ['fail'], ['cis-ig1']);
  const ops = [
    { op: 'meta', period: 'Q4 2026 review', classification: 'Confidential · Prepared for Northwind Demo', pageSize: flag('--letter') ? 'Letter' : 'A4', language: flag('--letter') ? 'en-US' : 'en-GB' },
    { op: 'narrative', text: 'Northwind has **closed the patching gap** on its servers this quarter. Two areas need attention before a Cyber Essentials submission:\n\n- MFA is not yet on every admin account.\n- Four laptops have no disk encryption reporting back.\n\nWe recommend the MFA work first; it lifts results in all three frameworks.' },
    { op: 'commentary', controlKey: fail.key, text: 'The remote-office SonicWall is being replaced in January; the new unit is already licensed.' },
    { op: 'finding', finding: { title: 'Shared admin account used by the accounts team', severity: 'high', description: 'One shared mailbox has admin rights and is signed in to by three people.', recommendation: 'Give each person their own admin account with MFA, then remove the shared one.', owner: 'Northwind IT lead', due: '2027-01-31', controls: [fail.key] } },
    { op: 'recommendation', recommendation: { title: 'Enforce MFA for every admin', text: 'Turn on the Conditional Access policy we drafted and enrol the remaining admins in one session.', priority: 'P1', effort: 'S', quarter: 'Q1 2027', owner: 'Contoso IT', price: '£450 one-off', checks: ['privMfa'] } },
    { op: 'recommendation', recommendation: { title: 'Roll out BitLocker reporting', text: 'Push the encryption policy and confirm the four laptops report back.', priority: 'P2', effort: 'M', quarter: 'Q1 2027', owner: 'Contoso IT', price: '£900', checks: ['encrypt'] } },
    { op: 'attest', controlKey: awaiting.key, who: 'Jo Lindqvist', role: 'Operations Director', document: 'Scope statement v2', date: '2026-10-15' },
    { op: 'risk', controlKey: partial.key, approver: 'Jo Lindqvist', reason: 'Legacy finance PC kept until the ERP migration', until: '2027-03-31', compensating: 'Isolated VLAN and no internet access' },
    { op: 'governance', lcc: 'LCC-GV-03', answer: 'yes', who: 'Jo Lindqvist', role: 'Operations Director', document: 'Incident response plan 2026', date: '2026-09-01' },
    { op: 'signoff', preparedBy: { name: 'Pat Preparer', role: 'vCIO, Contoso IT' }, reviewedBy: { name: 'Rae Reviewer', role: 'Head of Security, Contoso IT' }, clientAck: [{ name: 'Jo Lindqvist', role: 'Operations Director' }] },
  ];
  const st = stateOf({ template, edition }, ops);
  if (flag('--issued')) st.draft = { ...st.draft, state: 'issued' };
  return build(st);
}

function main() {
  const model = sampleModel();
  const logo = `data:image/png;base64,${sampleLogo().toString('base64')}`;
  const out = path.resolve(ROOT, value('--out', 'docs/build/samples/sample-report.html'));
  const htmlText = renderHtml(model, { brand: { color: value('--colour', '#0E7490'), logo: { src: logo, alt: 'Contoso IT logo' }, disclaimer: 'Prepared by Contoso IT for Northwind Demo. Not for onward distribution without our consent.' } });
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, htmlText);
  console.log(`Wrote ${path.relative(ROOT, out)} (${Math.round(htmlText.length / 1024)} KB, ${model.meta.template}, ${model.meta.edition} edition${model.meta.draft ? ', draft' : ''})`);
}

if (require.main === module) main();
module.exports = { sampleModel, sampleLogo, png };
