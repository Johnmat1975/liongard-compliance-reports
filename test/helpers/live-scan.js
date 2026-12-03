'use strict';
// L23 live QA scan (docs/reviews/2026-12-01-live/product-manager.md L23; qa-engineer fixture 10). Dev and test only.
// The rules every live run must pass, as plain functions over text, so the same code runs on the live harness's output
// (.qa/live/run.js → scan.py → this file's CLI) and on synthetic renders in test/live-should-qa-harness.test.js.
//
// scanBundle({ model, result, pdfs, files, screens }) → [problem, ...] (empty = pass)
//   model    the report model of the run (client edition, as `report.open` returns it)
//   result   the run's result.json (optional): ok, error, exports, env.answers/countries, savedProfile
//   pdfs     { name: { width, height, title, pages: [{ text, body, foot }] } }   (test/helpers/pdf-pages.py output)
//   files    { name: text }   HTML and CSV exports (raw)
//   screens  { name: text }   screen-*.txt captures
// A file is the technical edition when its name contains "technical"; everything else is a client file.
//
// Hard failures:
//   bad tokens            undefined / NaN / null / Infinity / [object …] / Invalid Date / ${ in any file or screen
//   WP14 per page         "Page i of n", DRAFT on every page of a draft (none on an issued one), the provenance line on
//                         every page after the cover, every control ID somewhere, the model's paper size; the technical
//                         edition carries "This file names" and the L21 mark in its title and every footer
//   near-empty page       under 200 characters of body text (the L18 orphan pages)
//   NO EVIDENCE + N of M  a NO EVIDENCE word with a population count before the next status word (live Contoso p29),
//                         or a NO EVIDENCE check whose population/evidence carries "N of M" ("0 of 0" allowed)
//   Connect … to Liongard a check whose capability has a source tells the client to connect one (model), the
//                         "No evidence for: … Connecting" sentence names a check that has a source, or a file says
//                         "Connect … to Liongard" while every check has a source
//   upkeep words          client files: Evidence upkeep, overdue, not scheduled, failing inspectors (L4)
//   client leaks          client files: e-mail addresses, "technical appendix", Ops Portal page names (L8, L9)
//   profile read-back     result.savedProfile differs from what the run meant to answer (L23 / fixture 6)
//   run failures          result.ok false, an export that errored

const BAD_TOKENS = /\b(?:undefined|NaN|null|Infinity)\b|\[object [A-Za-z]+\]|Invalid Date|\$\{/;
// Upkeep as the L4 acceptance means it: pack text such as "failing SPF" is a control's own wording, not upkeep.
const UPKEEP_WORDS = /Evidence upkeep|\boverdue\b|\bnot scheduled\b|failing inspectors?|inspectors? (?:are )?failing|\d+ failing/i;
const OPS_PAGES = /Licence reconciliation|Identity (?:&|&amp;) access|Network (?:&|&amp;) firmware|Email (?:&|&amp;) domain security|Inspector health|Customer stack page/;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/;
const STATUS_WORD = /\b(?:PASS|FAIL|IN PART|NO EVIDENCE|AWAITING ATTESTATION|ATTESTED|NOT ASSESSED|NOT TESTED|NOT APPLICABLE)\b/;
// A count of something ("0 of 0" is the report's own definition of nothing to evaluate, so it may sit beside NO EVIDENCE).
const N_OF_M = /\b(?!0 of 0\b)\d+ of \d+\b/;
const CONNECT = /\bConnect(?:ing)?\b[^.]{0,160}?\bto Liongard\b/;
const TECH_MARK = '(technical edition: names people)';
const MIN_BODY = 200;
const SIZES = { A4: [595.28, 841.89], Letter: [612, 792] };
const SIZE_TOLERANCE = 2;

const sq = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const squash = s => String(s == null ? '' : s).replace(/\s+/g, '');
const isTech = name => /technical/i.test(name);
const htmlText = h => String(h).replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, '\'');

const checksOf = model => Object.values(((model || {}).locked || {}).checks || {});
// "Has a source": the engine lists a contributing tool and did not say no inspector covers it (editions.fixOf rule).
const hasSource = c => Array.isArray(c.tools) && c.tools.length > 0 && c.cause !== 'noInspector' && c.cause !== 'noSource';
const isNoEvidence = c => c.status === 'none' || /^NO EVIDENCE/.test(String(c.word || ''));

function badToken(label, text, out) {
  const m = BAD_TOKENS.exec(text);
  if (m) out.push(`${label}: bad token ${JSON.stringify(m[0])} near ${JSON.stringify(sq(text.slice(Math.max(0, m.index - 40), m.index + 40)))}`);
}

// "NO EVIDENCE" followed by an "N of M" count before the next status word (the row's own text only).
function noEvidenceCount(label, text, out) {
  const t = sq(text);
  const re = /NO EVIDENCE/g;
  let m;
  while ((m = re.exec(t))) {
    let rest = t.slice(m.index + m[0].length, m.index + m[0].length + 100);
    // The legend and the per-framework tiles print "NO EVIDENCE never a pass <count>": a label, not a check row.
    if (/^\s*never a pass\b/.test(rest)) continue;
    const next = STATUS_WORD.exec(rest);
    if (next) rest = rest.slice(0, next.index);
    const stop = /\bTotal\b|Liongard evidences|Evidenced =/.exec(rest);
    if (stop) rest = rest.slice(0, stop.index);
    rest = rest.replace(/Page \d+ of \d+/g, '');
    const n = N_OF_M.exec(rest);
    if (n) { out.push(`${label}: NO EVIDENCE next to an N of M count: ${JSON.stringify(sq(t.slice(m.index, m.index + m[0].length + n.index + n[0].length)))}`); return; }
  }
}

function connectInFile(label, text, model, out) {
  const t = sq(text);
  const sourced = checksOf(model).filter(hasSource);
  const lists = [...t.matchAll(/No evidence for: ([^]*?)\. Connecting\b/g)].map(x => x[1]);
  for (const list of lists) for (const c of sourced) {
    if (c.name && list.includes(c.name)) out.push(`${label}: "No evidence for … Connecting … to Liongard" names "${c.name}", which has a source (${c.tools.join(', ')})`);
  }
  const all = checksOf(model);
  if (all.length && all.every(hasSource) && CONNECT.test(t)) out.push(`${label}: says ${JSON.stringify(CONNECT.exec(t)[0])} but every check has a source`);
}

let MSP_EMAILS = new Set();
function clientLeaks(label, text, out) {
  const u = UPKEEP_WORDS.exec(text);
  if (u) out.push(`${label}: client file contains upkeep wording ${JSON.stringify(u[0])}`);
  // The MSP's own contact address in its disclaimer (branding settings, data-origin="msp") is the MSP's text, not data
  // read from the client's systems: it is allowed; any other address is a leak.
  const e = (String(text).match(new RegExp(EMAIL.source, 'g')) || []).filter(a => !MSP_EMAILS.has(a.toLowerCase()));
  if (e.length) out.push(`${label}: client file contains an e-mail address`);
  if (/technical appendix/i.test(text)) out.push(`${label}: client file says "technical appendix"`);
}

function scanModel(model, out) {
  if (!model || model.error) { out.push(`model: missing or errored (${model && model.error})`); return; }
  for (const c of checksOf(model)) {
    if (isNoEvidence(c)) for (const f of ['population', 'evidence']) {
      if (N_OF_M.test(String(c[f] || ''))) out.push(`model check ${c.key}: NO EVIDENCE with an N of M ${f}: ${JSON.stringify(c[f])}`);
    }
    if (hasSource(c)) for (const f of ['fix', 'evidence']) {
      if (CONNECT.test(String(c[f] || ''))) out.push(`model check ${c.key}: ${f} says connect a tool to Liongard, but ${c.tools.join(', ')} covers it`);
    }
  }
  const narrative = ((model.blocks || {}).narrative || {}).text;
  if (narrative) connectInFile('model narrative', narrative, model, out);
  guardModel(model, out);
}

function scanPdf(name, pdf, model, out) {
  const tech = isTech(name);
  const pages = pdf.pages || [];
  const n = pages.length;
  const meta = (model && model.meta) || {};
  const draft = meta.draft !== false && meta.state !== 'issued';
  const prov = squash(((model || {}).provenance || {}).line);
  if (!n) { out.push(`${name}: no pages`); return; }
  const want = SIZES[meta.pageSize];
  if (!want) out.push(`${name}: model has no page size (${JSON.stringify(meta.pageSize)})`);
  else if (Math.abs(pdf.width - want[0]) > SIZE_TOLERANCE || Math.abs(pdf.height - want[1]) > SIZE_TOLERANCE) {
    out.push(`${name}: page size ${Math.round(pdf.width)}x${Math.round(pdf.height)} is not ${meta.pageSize}`);
  }
  // i18n: the per-page marks in the report's own language (English when the model has none).
  const L = pageMarksOf(model);
  pages.forEach((p, i) => {
    const at = `${name} p${i + 1}`;
    const text = sq(p.text);
    const pageMark = sq(`${L.before}${i + 1}${L.middle}${n}${L.after}`);
    if (!text.includes(pageMark)) out.push(`${at}: no "${pageMark}"`);
    if (draft && !L.draftRe.test(text)) out.push(`${at}: no DRAFT mark`);
    if (!draft && L.draftRe.test(text)) out.push(`${at}: DRAFT on an issued report`);
    if (i > 0 && prov && !squash(p.text).includes(prov)) out.push(`${at}: no provenance line`);
    const body = sq(p.body != null ? p.body : p.text);
    if (body.length < MIN_BODY) out.push(`${at}: near-empty page (${body.length} characters of body text): ${JSON.stringify(body.slice(0, 80))}`);
    badToken(at, p.text, out);
    noEvidenceCount(at, p.body != null ? p.body : p.text, out);
    if (tech && !sq(p.foot != null ? p.foot : p.text).includes(L.tech)) out.push(`${at}: footer has no technical-edition mark`);
    if (!tech && text.includes(L.tech)) out.push(`${at}: client page carries the technical-edition mark`);
  });
  const all = pages.map(p => p.text).join('\n');
  const allSq = squash(all);
  const ids = Object.values(((model || {}).locked || {}).controls || {}).map(c => c.id).filter(Boolean);
  const missing = ids.filter(id => !allSq.includes(squash(id)));
  if (missing.length) out.push(`${name}: ${missing.length} control IDs missing (${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ', …' : ''})`);
  if (tech) {
    if (!sq(all).includes(L.names)) out.push(`${name}: technical edition has no "${L.names} …" warning`);
    if (!sq(String(pdf.title || '')).trim().endsWith(L.tech)) out.push(`${name}: title metadata does not end with "${TECH_MARK}"`);
  } else {
    if (String(pdf.title || '').includes(L.tech)) out.push(`${name}: client title metadata carries the technical mark`);
    clientLeaks(name, sq(all), out);
  }
  if (OPS_PAGES.test(all)) out.push(`${name}: names an Ops Portal page`);
  if (/in the CSV export/.test(sq(all))) out.push(`${name}: says "in the CSV export"`);
  connectInFile(name, all, model, out);
  // Guard-rails over the page bodies joined (a disclaimer split by a page break is still one string), the title and name.
  guardText(name, pages.map(p => (p.body != null ? p.body : p.text)).join('\n'), model, out);
  for (const [what, t] of [['title metadata', pdf.title], ['file name', name]]) {
    if (formIn(String(t || '').replace(SOA_OK, ' '))) out.push(`${name}: G1 official form name in the ${what} ${JSON.stringify(t)}`);
  }
}

function scanFile(name, raw, model, out) {
  const text = /\.html?$/i.test(name) ? htmlText(raw) : String(raw);
  badToken(name, text, out);
  noEvidenceCount(name, text, out);
  if (!isTech(name)) clientLeaks(name, text, out);
  if (OPS_PAGES.test(raw)) out.push(`${name}: names an Ops Portal page`);
  connectInFile(name, text, model, out);
  const html = /\.html?$/i.test(name);
  // G5 counts the notOfficial lines only in a whole exported document, not in a fragment.
  guardText(name, text, model, out, { notOfficial: html && /<html\b/i.test(String(raw)) });
  if (html) guardHtml(name, String(raw), model, out);
}

// ---------- Framework-native guard-rails G1-G7 (spec docs/research/2026-12-01-sample-reports/SPEC.md section 4) ----------
// Text rules run on what is left after the legend and disclaimers are taken out: every disclaimer-type string the
// model carries (basis statement, assessor sentences, points, sampling, legend meanings, pack notOfficial/disclaimers/
// scope/assessor/banner/refLabel, cover "Not a certification", vocab notes and footnotes) and each nearest-term legend
// table (from its caption "<name>: <label>" to its footnote). The same code runs on PDF text, HTML and CSV.
//   G1  an official form name outside a disclaimer (PDF/HTML/CSV text), or in any HTML title, heading, caption or label,
//       the PDF title metadata or a file name; "Statement of Applicability" only as "input to your …"
//   G2  "Who certifies" anywhere; a check-mark glyph
//   G3  "achieved", "compliant" or "certified" outside the legend and disclaimers (a negated form, "Not achieved",
//       "Non-compliant", "not certified", "Partially achieved", is not a claim and passes)
//   G4  assessor-only fields (certificate number, Lead Assessor, QSA signature, …)
//   G5  a framework with no report.notOfficial in the model, a pack box without it, or a file that does not print it
//       on the cover and in the pack box (at least twice)
//   G6  assessor vocabulary (PCI, ASD, CE, ISO NC, ICO assurance terms, plus every assessor vocab term in the model) in a
//       control row cell (HTML rows without MSP text), or anywhere outside the legend in PDF/CSV text
//   G7  a NO EVIDENCE or ATTESTED control whose "Suggested" term is the client vocabulary's passing term
const FORMS = ['Report on Compliance', 'Attestation of Compliance', 'Self-Assessment Questionnaire', 'Compensating Controls Worksheet',
  'Readiness Action Plan', 'Essential Eight Assessment Report', 'Certification audit report', 'Surveillance audit report',
  'Stage 1 audit report', 'Stage 2 audit report', 'Risk Report', 'Detailed Report', 'Register of information', 'Article 27 report',
  'Supplemental Application', 'Statement of Applicability'];
const FORM_LONG = new RegExp(`\\b(?:${FORMS.map(f => f.replace(/ /g, '\\s+')).join('|')})\\b`, 'i');
const FORM_ABBR = /\b(?:ROC|AOC|SAQ|DPIA|PIIA)\b/;   // case-sensitive: "roc" inside a word is not a form
const formIn = s => FORM_LONG.exec(s) || FORM_ABBR.exec(s);
const SOA_OK = /input\s+to\s+(?:your|the|its|our)\s+Statement\s+of\s+Applicability/gi;
const CLAIM = /\b(achieved|compliant|certified)\b/gi;
const NEGATED = /(?:\bnot|\bnon-?|\bnever|\bno|\bnor|\bpartially|n't|\bwithout|\bcannot)\s*-?\s*$/i;
const ASSESSOR_TERMS = ['In Place', 'Not in Place', 'Not Tested', 'Effective', 'Ineffective', 'Alternate control', 'No visibility',
  'Compliant', 'Non-compliant', 'major nonconformity', 'minor nonconformity', 'High assurance', 'Reasonable assurance',
  'Limited assurance', 'Very limited assurance'];
const ASSESSOR_ONLY = /Certificate number|Lead Assessor|QSA signature|ISA signature|recommendation for certification|recommended for certification|date of assessment visit|Certification Body:\s/i;
const CHECK_GLYPH = /[✓✔☑✅]/;
const MIN_ALLOWED = 16;
const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wsRe = s => reEsc(sq(s)).replace(/ /g, '\\s*');

function stringsIn(v, out, skip = new Set()) {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) for (const x of v) stringsIn(x, out, skip);
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (!skip.has(k)) stringsIn(x, out, skip);
  return out;
}
// Per-page marks in the report language: "Page N of M", the DRAFT word, the technical mark, the names warning.
function pageMarksOf(model) {
  const en = require(require('node:path').join(__dirname, '../../src/main/report/i18n/en.json'));
  const d = { ...en, ...(localeOf(model) || {}) };
  const draft = String(d['csv.draft'] || 'DRAFT').trim();
  const esc = draft.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return {
    before: d['render.footer.pageBefore'], middle: d['render.footer.pageMiddle'], after: d['render.footer.pageAfter'],
    draftRe: /^[A-Za-z]+$/.test(draft) ? new RegExp(`\\b${esc}\\b`) : new RegExp(esc),
    tech: sq(String(d['render.techMark'] || TECH_MARK)).trim(),
    names: sq(String(d['editions.names.warning'] || 'This file names').split('{')[0]).trim(),
  };
}
// The report language's locale file (i18n), or null for English.
function localeOf(model) {
  const lang = String((((model || {}).meta || {}).language) || 'en').split('-')[0];
  if (lang === 'en') return null;
  try { return require(require('node:path').join(__dirname, '../../src/main/report/i18n', `${lang}.json`)); } catch { return null; }
}
// The legend and disclaimer strings of a model, longest first (so a sentence goes before a phrase inside it).
function allowedOf(model) {
  const L = (model || {}).locked || {};
  const out = [];
  const B = L.basis || {};
  for (const k of ['statement', 'assessor', 'points', 'sampling', 'legend', 'packs']) stringsIn(B[k], out, new Set(['name', 'id', 'packId', 'version', 'edition', 'unit', 'reviewBy', 'effective']));
  for (const v of B.vocab || []) { stringsIn(v.notes, out); out.push(v.footnote); }
  stringsIn(L.legend, out);
  for (const f of L.frameworks || []) {
    out.push(f.assessor, f.scope);
    const r = f.report || {};
    out.push(r.notOfficial, r.refLabel, ...(r.disclaimers || []));
    if (r.vocab) stringsIn(r.vocab.notes, out);
  }
  for (const s of (model || {}).sections || []) if (s.id === 'cover') out.push(s.notCertification);
  // i18n: a translated report prints the same disclaimers in its language (the pack notOfficial lines, the
  // not-a-certification and machine-translation notices); those are disclaimers too.
  const dict = localeOf(model);
  if (dict) for (const [k, v] of Object.entries(dict)) if (typeof v === 'string' && /(^pack\.|notOfficial|notCert|disclaim|machine|neverPass|notTechPass)/i.test(k)) out.push(v);
  return [...new Set(out.filter(s => typeof s === 'string').map(sq).filter(s => s.length >= MIN_ALLOWED))].sort((a, b) => b.length - a.length);
}
// Text with the legend tables and the disclaimer strings removed (whitespace-normalised).
function stripAllowed(text, model) {
  let t = sq(text);
  const B = (((model || {}).locked || {}).basis) || {};
  for (const v of B.vocab || []) {
    if (!v.name || !v.label || !v.footnote) continue;
    t = t.replace(new RegExp(`${wsRe(`${v.name}: ${v.label}`)}[^]{0,2500}?${wsRe(v.footnote)}`, 'g'), ' ');
  }
  for (const s of allowedOf(model)) {
    t = t.split(s).join(' ');
    // CJK text breaks lines with no space, so a PDF line break shows up as a space inside the sentence: match it with
    // optional whitespace between characters.
    if (/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(s)) t = t.replace(new RegExp([...s.replace(/\s+/g, '')].map(c => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s*'), 'g'), ' ');
  }
  return t.replace(SOA_OK, ' ');
}
// Assessor-owned terms (G6). The packs' own assessor vocab terms all contain one of these ("Non-compliant until fixed",
// "In Place, pending …", "Effective, pending assessment"), so the list covers them; plain words the product also uses
// for itself ("Not assessed", "Not evidenced here") are not assessor terms.
function assessorTermsOf() { return ASSESSOR_TERMS; }
// Case-sensitive for the short title-case terms ("Effective"), so prose such as "effective" never trips it.
const termRe = terms => new RegExp(`(?<![A-Za-z-])(?:${terms.map(wsRe).join('|')})(?![A-Za-z])`);

function claimIn(text) {
  CLAIM.lastIndex = 0;
  let m;
  while ((m = CLAIM.exec(text))) if (!NEGATED.test(text.slice(Math.max(0, m.index - 24), m.index))) return m;
  return null;
}
const ctx = (t, i, n) => JSON.stringify(t.slice(Math.max(0, i - 50), i + n + 40));

// Rules on any text (PDF pages joined, HTML text, CSV).
function guardText(label, text, model, out, { notOfficial = true } = {}) {
  const raw = sq(text);
  if (/Who certifies/i.test(raw)) out.push(`${label}: G2 says "Who certifies"`);
  if (CHECK_GLYPH.test(raw)) out.push(`${label}: G2 check-mark glyph`);
  const t = stripAllowed(raw, model);
  const f = formIn(t);
  if (f) out.push(`${label}: G1 official form name outside a disclaimer: ${ctx(t, f.index, f[0].length)}`);
  const c = claimIn(t);
  if (c) out.push(`${label}: G3 "${c[0]}" outside the legend and disclaimers: ${ctx(t, c.index, c[0].length)}`);
  const a = ASSESSOR_ONLY.exec(t);
  if (a) out.push(`${label}: G4 assessor-only field ${JSON.stringify(a[0])}`);
  const v = termRe(assessorTermsOf(model)).exec(t);
  if (v) out.push(`${label}: G6 assessor vocabulary ${JSON.stringify(v[0])} outside the legend: ${ctx(t, v.index, v[0].length)}`);
  if (notOfficial) {
    const all = squash(text);
    for (const fw of ((model || {}).locked || {}).frameworks || []) {
      const no = fw.report && fw.report.notOfficial;
      if (!no) continue;
      const dict = localeOf(model);
      const tr = dict && fw.packId ? dict[`pack.${fw.packId}.notOfficial`] : dict && fw.id ? dict[`pack.${fw.id}.notOfficial`] : null;
      // A translated report prints the line in its language on the cover and in the pack box (the box adds English).
      const n = Math.max(all.split(squash(no)).length - 1, tr ? all.split(squash(tr)).length - 1 : 0);
      if (n < 2) out.push(`${label}: G5 ${fw.name || fw.id} notOfficial line printed ${n} time(s), want the cover and the pack box`);
    }
  }
}

// One balanced element from the start tag at `i` (tag name `tag`) → end index.
function closeOf(h, i, tag) {
  const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'gi');
  re.lastIndex = i;
  let depth = 0;
  let m;
  while ((m = re.exec(h))) { depth += m[1] ? -1 : 1; if (!depth) return re.lastIndex; }
  return h.length;
}
function elementsWith(h, attr) {
  const re = new RegExp(`<([a-z][a-z0-9]*)\\b[^>]*\\b${attr}[^>]*>`, 'gi');
  const out = [];
  let m;
  while ((m = re.exec(h))) { const end = closeOf(h, m.index, m[1]); out.push({ start: m.index, end, html: h.slice(m.index, end), open: m[0] }); re.lastIndex = end; }
  return out;
}
const withoutMsp = h => { let s = h; for (const e of elementsWith(h, 'data-origin="msp"').reverse()) s = s.slice(0, e.start) + s.slice(e.end); return s; };
// Document title, headings, captions and labels (G1 titles).
function titlesOf(h) {
  const out = [];
  for (const m of h.matchAll(/<(title|h[1-6]|caption|th)\b[^>]*>([^]*?)<\/\1>/gi)) out.push(sq(htmlText(m[2])));
  for (const e of elementsWith(h, 'class="rpt-label')) out.push(sq(htmlText(e.html)));
  return out;
}

function guardHtml(name, raw, model, out) {
  for (const t of titlesOf(raw)) {
    const s = t.replace(SOA_OK, ' ');
    if (formIn(s)) out.push(`${name}: G1 official form name in a title ${JSON.stringify(t.slice(0, 120))}`);
  }
  const boxes = !/<html\b/i.test(raw) ? Infinity : (raw.match(/class="rpt-notofficial rpt-notofficial--box"/g) || []).length;
  const native = (((model || {}).locked || {}).frameworks || []).filter(f => f.report && f.report.notOfficial).length;
  if (boxes < native) out.push(`${name}: G5 ${native - boxes} pack box(es) with no notOfficial line`);
  const terms = termRe(assessorTermsOf(model));
  for (const row of elementsWith(raw, 'data-ctl="')) {
    const key = /data-ctl="([^"]*)"/.exec(row.open)[1];
    const t = sq(htmlText(withoutMsp(row.html)));
    const v = terms.exec(t);
    if (v) out.push(`${name}: G6 assessor vocabulary ${JSON.stringify(v[0])} in row ${key}: ${ctx(t, v.index, v[0].length)}`);
    const c = claimIn(t);
    if (c) out.push(`${name}: G3 "${c[0]}" in row ${key}: ${ctx(t, c.index, c[0].length)}`);
  }
}

// Model-side guard-rails (G5 notOfficial present on every framework and pack box; G7 suggested terms).
function guardModel(model, out) {
  const L = (model || {}).locked;
  if (!L) return;
  const fws = L.frameworks || [];
  for (const f of fws) if (!(f.report && f.report.notOfficial)) out.push(`model framework ${f.id || f.name}: G5 no report.notOfficial`);
  for (const p of ((L.basis || {}).packs) || []) if (!p.notOfficial) out.push(`model basis pack ${p.id || p.name}: G5 pack box has no notOfficial`);
  const vocabOf = id => { const f = fws.find(x => x.id === id); return (f && f.report && f.report.vocab) || null; };
  for (const c of Object.values(L.controls || {})) {
    if (!c.suggested) continue;
    const v = vocabOf(c.packId);
    if (v && v.owner === 'assessor') out.push(`model control ${c.key}: G6 a per-row "Suggested" term on an assessor-vocabulary framework`);
    if (v && v.owner === 'client' && c.suggested.term === v.map.pass && !/^PASS\b/.test(String(c.word || ''))) {
      out.push(`model control ${c.key}: G7 ${c.word} suggests the passing term ${JSON.stringify(c.suggested.term)}`);
    }
  }
}

// The profile the run meant to save, in the stored shape (multi-selects are arrays).
function intendedProfile(env) {
  const multi = new Set(['countries', 'certifications']);
  const want = { countries: env.countries };
  for (const [k, v] of Object.entries(env.answers || {})) want[k] = multi.has(k) && !Array.isArray(v) ? [v] : v;
  return want;
}
function profileDiff(want, saved) {
  const n = x => JSON.stringify(Array.isArray(x) ? [...x].sort() : x);
  return Object.entries(want).filter(([k, v]) => n((saved || {})[k]) !== n(v)).map(([k, v]) => `${k}: wanted ${JSON.stringify(v)}, saved ${JSON.stringify((saved || {})[k])}`);
}

function scanResult(result, out) {
  if (!result) return;
  if (!result.ok) out.push(`run failed: ${result.error || 'no error text'}${result.screen ? ` (screen "${result.screen}")` : ''}`);
  for (const [k, v] of Object.entries(result.exports || {})) if (v && v.error) out.push(`export ${k} failed: ${v.error}`);
  const ax = (result.exports || {}).annexStatus;
  if (ax && !ax.error && !ax.available) out.push(`annex not available: ${ax.message || ax.reason}`);
  if (ax && Array.isArray(ax.disagree) && ax.disagree.length) out.push(`annex lists don't add up to their checks' counts: ${ax.disagree.join(', ')}`);
  if (result.env && result.savedProfile !== undefined) {
    const d = profileDiff(intendedProfile(result.env), result.savedProfile);
    if (d.length) out.push(`profile read-back mismatch: ${d.join('; ')}`);
  } else if (result.ok && result.env) out.push('profile read-back: result.json has no savedProfile (flow.js too old?)');
}

// Must-fix one-report-per-framework: in the per-framework layout each PDF / HTML file is one framework's report
// ("<Client>-<CODE>-<date>-v<n>…"), so it is scanned with that framework's part of the (combined) model: its controls,
// its pack text, its report ID. A CSV (one file for every framework) and the combined layout use the whole model.
function modelFor(name, model) {
  const meta = (model && model.meta) || {};
  if (meta.layout !== 'perFramework' || !Array.isArray(meta.reports) || /\.csv$/i.test(name)) return model;
  const r = [...meta.reports].sort((a, b) => String(b.code || '').length - String(a.code || '').length)
    .find(x => x.code && new RegExp(`-${String(x.code).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-\\d{4}-\\d{2}-\\d{2}-`).test(name));
  if (!r) return model;
  const L = model.locked || {};
  const keep = id => id === r.packId;
  return {
    ...model,
    meta: { ...meta, frameworks: [r.packId], primary: r.packId, reportId: r.reportId, fileCode: r.code },
    locked: {
      ...L, frameworks: (L.frameworks || []).filter(f => keep(f.id)),
      controls: Object.fromEntries(Object.entries(L.controls || {}).filter(([, c]) => keep(c.packId))),
      basis: L.basis ? { ...L.basis, packs: (L.basis.packs || []).filter(p => keep(p.id)) } : L.basis,
    },
  };
}

// Evidence annex (3 Dec 2026): "<Client>-<CODE>-annex-<date>-…". It names people by design (an assessor file), so the
// client-leak rules don't apply. Rules: no bad tokens, every page numbered, the 64-hex annex hash on page 1 and the
// short hash in every footer, no Ops Portal page names; the run's annex status must be available with every list
// adding up to its check's count.
const isAnnex = name => /-annex-\d{4}-\d{2}-\d{2}-/.test(name);
function scanAnnexPdf(name, pdf, model, out) {
  const pages = pdf.pages || [];
  const n = pages.length;
  if (!n) { out.push(`${name}: no pages`); return; }
  const L = pageMarksOf(model);
  const first = sq(pages[0].text).replace(/\s+/g, '');
  const hash = (/[0-9a-f]{64}/.exec(first) || [])[0];
  if (!hash) out.push(`${name}: no annex SHA-256 on page 1`);
  pages.forEach((p, i) => {
    const text = sq(p.text);
    const at = `${name} p${i + 1}`;
    if (!text.includes(sq(`${L.before}${i + 1}${L.middle}${n}${L.after}`))) out.push(`${at}: no page number`);
    if (hash && !text.replace(/\s+/g, '').includes(hash.slice(0, 16))) out.push(`${at}: footer has no annex hash`);
    if (i < n - 1 && sq(p.body != null ? p.body : p.text).length < 250) out.push(`${at}: near-empty page`);
  });
  const all = pages.map(p => p.text).join('\n');
  badToken(name, verbatimOk(all), out);
  if (OPS_PAGES.test(all)) out.push(`${name}: names an Ops Portal page`);
}
// Record text Liongard itself reports, printed verbatim in "Value read" (e.g. the DKIM finding "Empty (null) DKIM keys
// published"): not a rendering bug.
const verbatimOk = text => String(text).replace(/Empty \(null\) DKIM keys/g, 'Empty DKIM keys');
function scanAnnexFile(name, raw, model, out) {
  const text = verbatimOk(/\.html?$/i.test(name) ? htmlText(raw) : String(raw));
  badToken(name, text, out);
  if (OPS_PAGES.test(raw)) out.push(`${name}: names an Ops Portal page`);
  if (/\.csv$/i.test(name) && /(^|,)[=+@]/m.test(text)) out.push(`${name}: a formula-looking cell`);
}

function scanBundle({ model, result, pdfs = {}, files = {}, screens = {} }) {
  MSP_EMAILS = new Set();
  for (const [name, raw] of Object.entries(files)) {
    if (!/\.html?$/i.test(name)) continue;
    for (const b of String(raw).matchAll(/<div class="rpt-msp"[^>]*>([\s\S]*?)<\/div>/g)) for (const a of htmlText(b[1]).match(new RegExp(EMAIL.source, 'g')) || []) MSP_EMAILS.add(a.toLowerCase());
  }
  const out = [];
  scanResult(result, out);
  if (result && !result.ok && !model) return out;
  scanModel(model, out);
  for (const [name, pdf] of Object.entries(pdfs)) (isAnnex(name) ? scanAnnexPdf : scanPdf)(name, pdf, modelFor(name, model), out);
  for (const [name, raw] of Object.entries(files)) (isAnnex(name) ? scanAnnexFile : scanFile)(name, raw, modelFor(name, model), out);
  for (const [name, text] of Object.entries(screens)) badToken(`screen ${name}`, text, out);
  return out;
}

// Read one live run folder (.qa/live/<slug>/): model.json, result.json, screen-*.txt, out/*.html|csv and pdf-text.json
// (written by scan.py from out/*.pdf).
function loadDir(dir) {
  const fs = require('node:fs');
  const path = require('node:path');
  const json = f => { try { return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { return null; } };
  const outDir = path.join(dir, 'out');
  const outFiles = fs.existsSync(outDir) ? fs.readdirSync(outDir) : [];
  const files = {};
  for (const f of outFiles) if (/\.(html?|csv)$/i.test(f)) files[f] = fs.readFileSync(path.join(outDir, f), 'utf8');
  const screens = {};
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    const m = /^screen-(.+)\.txt$/.exec(f);
    if (m) screens[m[1]] = fs.readFileSync(path.join(dir, f), 'utf8');
  }
  const pdfs = json('pdf-text.json') || {};
  const missingPdf = outFiles.filter(f => /\.pdf$/i.test(f) && !pdfs[f]);
  return { model: json('model.json'), result: json('result.json'), pdfs, files, screens, missingPdf };
}
function scanDir(dir) {
  const b = loadDir(dir);
  const out = scanBundle(b);
  for (const f of b.missingPdf) out.push(`${f}: PDF text not extracted (run .qa/live/scan.py, which extracts it first)`);
  if (!b.result && !b.model) out.push('no result.json or model.json in this folder');
  return out;
}

if (require.main === module) {
  const path = require('node:path');
  const dirs = process.argv.slice(2);
  if (!dirs.length) { console.error('Usage: node test/helpers/live-scan.js <run dir>...'); process.exit(2); }
  let failed = 0;
  const report = {};
  for (const d of dirs) { report[path.basename(d)] = scanDir(d); failed += report[path.basename(d)].length; }
  console.log(JSON.stringify(report, null, 1));
  console.log(failed ? `L23 + G1-G7 live scan: ${failed} problem(s). FAIL` : 'L23 + G1-G7 live scan: clean. PASS');
  process.exit(failed ? 1 : 0);
}

module.exports = { modelFor, scanBundle, scanDir, loadDir, scanModel, intendedProfile, profileDiff, htmlText, hasSource,
  guardText, guardHtml, guardModel, allowedOf, stripAllowed, assessorTermsOf, titlesOf, FORMS, ASSESSOR_TERMS,
  BAD_TOKENS, UPKEEP_WORDS, OPS_PAGES, CONNECT, TECH_MARK, MIN_BODY, SIZES };
