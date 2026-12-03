// i18n-qa, HTML side (dev/QA only). Usage: node test/helpers/i18n-qa-html.js <dir>
// Reads <dir>/manifest.json (test/helpers/i18n-qa-main.js) and every rendered .html, and prints one JSON object
//   { file: { english: [ { tag, text } ], framework: n, data: n, notice: bool, fwLine: bool, lint: [...] } }
// "english" = block-level text in a non-English report that still reads as English report wording: an element whose own
// text holds two or more distinct English function words, or that equals an en.json value of 3+ words, after removing
// what is English by design: framework text (any string in the loaded packs: names, summaries, notes, headings),
// <span lang="en"> (the English half of the machine notice), data (client, MSP, inspector/tool names, IDs, evidence
// sentences from the synthetic engine) and the product/scheme names.
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const I18N = require('../../src/main/report/i18n');
const LINT = require('../../src/main/report/lint');
const { loaded } = require('./report-fixture');

const dir = process.argv[2];
const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
const STOP = ['the', 'and', 'with', 'your', 'which', 'this', 'that', 'from', 'have', 'has', 'been', 'are', 'were', 'not', 'for', 'each', 'any', 'should', 'would', 'will', 'must', 'only', 'these', 'those', 'their', 'what', 'when', 'where', 'who', 'how', 'there', 'than', 'into', 'about', 'every', 'never', 'does', 'did', 'was', 'shows', 'yet', 'its', 'our', 'you', 'they', 'it', 'of', 'to', 'in', 'by', 'on', 'or', 'is', 'be', 'no', 'at', 'an'];
// Words that are also ordinary words in a target language (so they never count there).
const SHARED = { fr: ['on', 'a', 'an', 'est'], de: ['an', 'was', 'in', 'will', 'so', 'die'], nl: ['is', 'was', 'in', 'on', 'have', 'been', 'are', 'die', 'van', 'of', 'to', 'en'], it: ['a', 'no', 'on', 'in', 'is'], es: ['no', 'a', 'en', 'is'], pt: ['no', 'a', 'as', 'is', 'on'], ja: [], ar: [] };

// Every string in the loaded packs (framework text: English by design).
const fwStrings = new Set();
(function walk(v) {
  if (typeof v === 'string') { if (v.length > 3) fwStrings.add(v.replace(/\s+/g, ' ').trim()); }
  else if (Array.isArray(v)) v.forEach(walk);
  else if (v && typeof v === 'object') Object.values(v).forEach(walk);
})(loaded.packs);
const fwList = [...fwStrings].filter(s => s.length > 12).sort((a, b) => b.length - a.length);
const enValues = new Set();
(function walk(v) {
  if (typeof v === 'string') { const s = v.replace(/\{[^}]+\}|\*\*/g, '').replace(/\s+/g, ' ').trim(); if (s.split(' ').length >= 3) enValues.add(s); }
  else if (Array.isArray(v)) v.forEach(walk);
  else if (v && typeof v === 'object') Object.values(v).forEach(walk);
})(Object.fromEntries(Object.entries(I18N.load('en')).filter(([k]) => !k.startsWith('_') && !k.startsWith('paper.') && !k.startsWith('lint.'))));
const DATA = /Northwind|Contoso|Liongard|Pat Preparer|Virtual CISO|Inspector|Microsoft|Windows|Google|SonicWall|Datto|Veeam|Cyber Essentials|PCI DSS|ISO\/IEC|NIS2|DORA|GDPR|CIS|SOC|MFA|EDR|RMM|SPF|DKIM|DMARC/g;

// Official form names kept in English by design (the smoke's FORM list); stripped before counting so a long cell that
// names one is judged on its own words (the reported text is cut to 160 characters, after the name).
const FORMS = /Report on Compliance|[Aa]ttestation of [Cc]ompliance|Statement of Applicability/g;
const BLOCK = 'p, li, td, th, h1, h2, h3, h4, h5, caption, dt, dd, figcaption, summary, .rpt-chip, title';
function ownText(el) {
  // The element's text without nested blocks (they are checked on their own) and without <span lang="en">.
  const c = el.cloneNode(true);
  c.querySelectorAll(`${BLOCK}, [lang="en"], style, script`).forEach(n => { if (n !== c) n.remove(); });
  return c.textContent.replace(/\s+/g, ' ').trim();
}

const out = {};
for (const e of manifest) {
  if (e.lang === 'en') continue;
  const html = fs.readFileSync(path.join(dir, e.html), 'utf8');
  const doc = new JSDOM(html).window.document;
  const shared = new Set(SHARED[e.lang] || []);
  const english = [];
  let framework = 0;
  for (const el of doc.querySelectorAll(BLOCK)) {
    let text = ownText(el);
    if (!text) continue;
    // Strip framework text and data, then look at what is left.
    let rest = text;
    let fw = false;
    for (const s of fwList) if (rest.includes(s)) { rest = rest.split(s).join(' '); fw = true; }
    rest = rest.replace(DATA, ' ').replace(FORMS, ' ').replace(/\s+/g, ' ').trim();
    const words = (rest.toLowerCase().match(/[a-z']+/g) || []);
    const hits = new Set(words.filter(w => STOP.includes(w) && !shared.has(w)));
    const enEq = enValues.has(rest);
    if (hits.size >= 2 || enEq) english.push({ tag: el.tagName.toLowerCase() + (el.className ? `.${String(el.className).split(' ')[0]}` : ''), text: text.slice(0, 160), left: rest.slice(0, 120), hits: [...hits] });
    else if (fw) framework++;
  }
  // Notices on About this report.
  const basis = doc.querySelector('#sec-basis') || doc;
  const note = basis.querySelector('.rpt-langnote');
  const notice = !!note && note.textContent.includes(e.machine) && note.textContent.includes(e.machineEn);
  const fwLine = !!basis.querySelector('.rpt-fwenglish');
  // Guard-rail scan of the report's own wording against that language's claim list + English: the report must not
  // make a claim in its own words. Sentences that name a form to deny it carry a negation in the same element.
  const pats = LINT.languagePatterns ? LINT.languagePatterns({ meta: { language: e.language } }) : [];
  const lint = [];
  for (const el of doc.querySelectorAll(BLOCK)) {
    const text = ownText(el);
    for (const re of pats) { re.lastIndex = 0; const m = re.exec(text); if (m) lint.push({ match: m[0], text: text.slice(0, 200) }); }
  }
  // Official EU text (owner decision 3): every control row with an official name in this language prints it.
  const official = { expected: 0, found: 0, missing: [] };
  let fw = null;
  try { fw = JSON.parse(fs.readFileSync(path.join(__dirname, '../../src/main/report/i18n/frameworks', `${e.lang}.json`), 'utf8')); } catch { fw = null; }
  if (fw) {
    const text = doc.body.textContent.replace(/[\u2066-\u2069]/g, '').replace(/\s+/g, ' ');
    for (const row of doc.querySelectorAll('[data-ctl]')) {
      const [, pack, id] = /^c:([^:]+):(.+)$/.exec(row.getAttribute('data-ctl')) || [];
      if (!pack) continue;
      const packId = pack.toLowerCase().replace(/^gdpr$/, 'gdpr32');
      const pk = (fw.packs && fw.packs[packId]) || fw[packId] || fw[pack.toLowerCase()];
      const r = pk && pk.rows && pk.rows[id];
      if (!r || !r.name) continue;
      official.expected++;
      if (row.textContent.replace(/\s+/g, ' ').includes(r.name.replace(/\s+/g, ' '))) official.found++; else official.missing.push(`${pack} ${id}`);
    }
    void text;
  }
  out[e.html] = { official, english, framework, notice, fwLine, lang: doc.documentElement.getAttribute('lang'), dir: doc.documentElement.getAttribute('dir'), lint };
}
console.log(JSON.stringify(out, null, 1));
