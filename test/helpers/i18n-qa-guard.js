'use strict';
// i18n-qa guard-rail scan (dev/QA only). Usage: node test/helpers/i18n-qa-guard.js <dir>
// For every report in <dir>/manifest.json (test/helpers/i18n-qa-main.js) and its PDF text (<dir>/pdf-text.json from
// test/helpers/pdf-pages.py), rebuilds the same model (synthetic Northwind, fixed clock) and runs, in every language:
//   G1-G7     live-scan.js guardModel / guardText / guardHtml (the framework text and form names stay English, so the
//             English rules still mean what they say); disclaimers are taken out from the model of that language.
//   claims    the language's own lint.claims (plus English) over the report text with the legend and disclaimers
//             taken out: the report must not make a claim in its own words in any language.
//   status    every chip's label is the language's word for the chip's class (class and glyph come from the English
//             word): a translation can never turn a FAIL chip into a PASS-looking word.
//   tokens    undefined / NaN / [object …] / an unfilled {placeholder} anywhere in HTML or PDF text.
//   facts     locked facts and every control's status and word equal the English model's.
// Prints { file: [problem, ...] } and exits 1 on any problem.
const fs = require('node:fs');
const path = require('node:path');
const MODEL = require('../../src/main/report/model');
const I18N = require('../../src/main/report/i18n');
const LINT = require('../../src/main/report/lint');
const LIVE = require('./live-scan');
const { stateOf, snap, loaded, NOW } = require('./report-fixture');

const SETS = { fw4: ['ce-plus', 'gdpr32', 'cis-ig1', 'iso'], eu: ['nis2', 'dora', 'gdpr32'] };
const RUNS = { client: 'qbr', technical: 'auditor' };
const KIND = { pass: 'PASS', part: 'IN PART', fail: 'FAIL', risk: 'RISK ACCEPTED', att: 'ATTESTED', await: 'AWAITING ATTESTATION', na: 'NOT ASSESSED', none: 'NO EVIDENCE' };

function modelOf(e, language) {
  const frameworks = SETS[e.set];
  const st = stateOf({ frameworks, primary: frameworks[0], edition: e.edition, template: RUNS[e.edition], pageSize: null, clientName: e.client, language, preparedBy: { name: 'Pat Preparer', role: 'Virtual CISO' } }, []);
  const profile = { schema: 1, countries: ['IE', 'GB'], vertical: 'healthcare', certifications: [] };
  return MODEL.build(snap('northwind'), loaded, profile, st, NOW, { msp: { name: 'Contoso IT' }, purpose: 'export' });
}
const sq = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
// Unicode isolates (LRI/PDI) that render-html puts around Latin runs in an RTL report: invisible, never part of a phrase.
const unIso = s => String(s).replace(/[\u2066-\u2069]/g, '');
// Framework text is quoted, not the report's own claim: the packs' English and the official EUR-Lex translation of
// the report language are taken out before that language's claim list runs (the English G-rules still see them).
function strings(v, out = []) {
  if (typeof v === 'string') { if (v.length > 12) out.push(sq(v)); }
  else if (Array.isArray(v)) v.forEach(x => strings(x, out));
  else if (v && typeof v === 'object') Object.values(v).forEach(x => strings(x, out));
  return out;
}
const PACK_TEXT = [...new Set(strings(loaded.packs))].sort((a, b) => b.length - a.length);
function officialText(code) {
  try { return [...new Set(strings(JSON.parse(fs.readFileSync(path.join(__dirname, '../../src/main/report/i18n/frameworks', `${code}.json`), 'utf8'))))].sort((a, b) => b.length - a.length); } catch { return []; }
}
const stripAll = (text, list) => { let s = sq(text); for (const x of list) if (s.includes(x)) s = s.split(x).join(' '); return s; };

function scan(dir) {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  const pdfText = fs.existsSync(path.join(dir, 'pdf-text.json')) ? JSON.parse(fs.readFileSync(path.join(dir, 'pdf-text.json'), 'utf8')) : {};
  const report = {};
  for (const e of manifest) {
    const out = [];
    const model = modelOf(e, e.language);
    const en = modelOf(e, 'en-GB');
    const t = I18N.translator(e.language);
    const raw = unIso(fs.readFileSync(path.join(dir, e.html), 'utf8'));
    // An RTL text layer comes out of PyMuPDF in visual order (words reversed, mixed runs interleaved), so phrase rules
    // run on the HTML only (the PDF is printed from it); the PDF's glyph, footer and page checks are in i18n-qa.py.
    const rtl = e.dir === 'rtl';
    // facts and words identical to English
    if (JSON.stringify(model.locked.facts) !== JSON.stringify(en.locked.facts)) out.push('locked facts differ from English');
    for (const [k, c] of Object.entries(model.locked.controls)) {
      const d = en.locked.controls[k];
      if (!d || d.status !== c.status || d.word !== c.word) out.push(`control ${k}: status/word differs from English`);
    }
    // G1-G7 (model, HTML, PDF body text)
    LIVE.guardModel(model, out);
    // A translated "Not an official <form>" line is a disclaimer too (it names the forms to deny them): taken out before
    // the English G-rules, and checked on its own (G5 in the report language, below). Its English original prints once,
    // in the pack box, so the English G5 count of 1 is expected there.
    const trLines = t.en ? [] : model.locked.frameworks.filter(f => f.report && f.report.notOfficial && t.has(`pack.${f.id}.notOfficial`)).map(f => sq(t(`pack.${f.id}.notOfficial`)));
    const noTr = text => { let v = sq(text); for (const l of trLines) v = v.split(l).join(' '); return v; };
    const g5once = p => !t.en && / G5 .* notOfficial line printed 1 time\(s\)/.test(p);
    const live = (label, text, m) => { const o = []; LIVE.guardText(label, noTr(text), m, o); out.push(...o.filter(p => !g5once(p))); };
    live(e.html, LIVE.htmlText(raw), model);
    LIVE.guardHtml(e.html, raw, model, out);
    const pdf0 = pdfText[e.file];
    // A CJK line break comes out of the text layer as a space ("ありま せん"): joined again, so phrases match.
    // (Spaces next to a CJK character are dropped on both sides: in the PDF text and in the model strings it is compared with.)
    const isCjk = /^(ja|zh)/.test(t.code);
    const cjk = s => (isCjk ? String(s).replace(/\s+(?=[\u3000-\u9fff\uff00-\uffef])|(?<=[\u3000-\u9fff\uff00-\uffef])\s+/gu, '') : s);
    const deep = v => (typeof v === 'string' ? cjk(v) : Array.isArray(v) ? v.map(deep) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, w]) => [k, deep(w)])) : v);
    const pdfModel = isCjk ? deep(model) : model;
    // The DRAFT watermark word can land inside a sentence of the text layer ("que PROJET\nLiongard"): taken out of the
    // body so a disclaimer still matches whole.
    const wm = new RegExp(`\\s${String(t('render.watermark')).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\n|$)`, 'g');
    const pdf = pdf0 && !rtl ? { ...pdf0, pages: pdf0.pages.map(p => ({ ...p, body: cjk(unIso(p.body)).replace(wm, ' '), text: cjk(unIso(p.text)) })) } : null;
    if (rtl) { /* see above */ } else if (pdf) live(e.file, pdf.pages.map(p => p.body).join('\n'), pdfModel);
    else out.push(`${e.file}: no PDF text (run pdf-pages.py first)`);
    // the language's claim list over the report's own text, legend and disclaimers removed
    if (!t.en) {
      const pats = LINT.languagePatterns(model);
      // The denial sentences of the language (they name the forms to deny them) are disclaimers too.
      const denials = ['model.notCertificationRest', 'model.basis', 'render.cover.aboutNext', 'model.notCertificationLead', ...model.locked.frameworks.map(f => `pack.${f.id}.notOfficial`)].filter(k => t.has(k)).map(k => sq(String(t(k, {})).replace(/\*\*/g, '')));
      // G5 in the report language: each translated "Not an official <form>" line prints on the cover and in the pack box.
      const htmlText = sq(LIVE.htmlText(raw));
      for (const f of model.locked.frameworks) {
        if (!(f.report && f.report.notOfficial) || !t.has(`pack.${f.id}.notOfficial`)) continue;
        const line = sq(t(`pack.${f.id}.notOfficial`));
        const n = htmlText.split(line).length - 1;
        if (n < 2) out.push(`G5 ${f.id}: translated notOfficial printed ${n} time(s) in HTML, want the cover and the pack box`);
      }
      // A line break inside a hyphenated word comes out of the text layer as "self- assessment", so a pack sentence no
      // longer matches whole. The PDF is scanned as printed and with such breaks joined; a claim counts only when it is
      // in both (a real "Aufsichts- oder" never hides a claim, and a joined pack sentence is taken out).
      const pdfBody = pdf ? pdf.pages.map(p => p.body).join('\n') : '';
      const texts = { html: LIVE.htmlText(raw), pdf: pdfBody, pdfJoined: pdfBody.replace(/(\p{Ll})- (\p{Ll})/gu, '$1-$2') };
      const found = { html: [], pdf: [], pdfJoined: [] };
      for (const [kind, text] of Object.entries(texts)) {
        const pdfSide = kind !== 'html';
        let s = stripAll(LIVE.stripAllowed(pdfSide ? cjk(text) : text, pdfSide ? pdfModel : model), [...officialText(t.code), ...PACK_TEXT].map(x => (pdfSide ? cjk(x) : x)));
        for (const d of denials) s = s.split(pdfSide ? cjk(d) : d).join(' ');
        for (const re of pats) {
          re.lastIndex = 0;
          let m;
          while ((m = re.exec(s))) found[kind].push({ word: m[0], at: s.slice(Math.max(0, m.index - 60), m.index + m[0].length + 40) });
        }
      }
      for (const f of found.html) out.push(`html: ${e.lang} claim ${JSON.stringify(f.word)}: ${JSON.stringify(f.at)}`);
      const joinedWords = found.pdfJoined.map(f => f.word);
      for (const f of found.pdf) if (joinedWords.includes(f.word)) out.push(`pdf: ${e.lang} claim ${JSON.stringify(f.word)}: ${JSON.stringify(f.at)}`);
    }
    // status chips: label = t.status(word of the chip's class)
    for (const m of raw.matchAll(/<span class="rpt-chip rpt-chip--([a-z]+)[^"]*"[^>]*>([^]*?)<\/span>/g)) {
      const word = KIND[m[1]];
      if (!word) continue;
      const label = sq(m[2].replace(/<svg[^]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' '));
      // Must-fix report-content: the NOT ASSESSED chip prints as NOT TESTED BY LIONGARD (render.status.notTested).
      const want = m[1] === 'na' ? t('render.status.notTested') : t.status(word);
      if (!label.startsWith(want)) out.push(`chip rpt-chip--${m[1]} labelled ${JSON.stringify(label)}, want ${JSON.stringify(want)}`);
    }
    // tokens
    for (const [kind, text] of [['html', LIVE.htmlText(raw)], ['pdf', pdf ? pdf.pages.map(p => p.text).join('\n') : '']]) {
      const b = LIVE.BAD_TOKENS.exec(text);
      if (b) out.push(`${kind}: bad token ${JSON.stringify(b[0])} near ${JSON.stringify(text.slice(Math.max(0, b.index - 40), b.index + 40))}`);
      const ph = /\{[a-zA-Z$][a-zA-Z0-9_]*\}/.exec(text);
      if (ph) out.push(`${kind}: unfilled placeholder ${ph[0]}`);
    }
    report[e.file] = [...new Set(out)];
  }
  return report;
}

if (require.main === module) {
  const r = scan(process.argv[2]);
  console.log(JSON.stringify(r, null, 1));
  const n = Object.values(r).reduce((a, v) => a + v.length, 0);
  console.log(n ? `i18n guard scan: ${n} problem(s). FAIL` : 'i18n guard scan: clean. PASS');
  process.exit(n ? 1 : 0);
}
module.exports = { scan };
