// i18n foundation test helper: the pseudo-locale 'xx' (every en.json string wrapped in ⟦…⟧, parameters and **bold**
// marks kept), and a scanner that finds English left in a rendered report once the wrapped text, the data and the
// framework's own English are taken out. Test-only: registered in memory (I18N.register), never written to src/.
const I18N = require('../../src/main/report/i18n');

const OPEN = '⟦', CLOSE = '⟧';
const wrap = s => `${OPEN}${s}${CLOSE}`;
// lint.claims are regular expressions, not text: the pseudo-locale keeps none of its own.
function pseudoDict() {
  const en = I18N.load('en');
  const out = {};
  for (const [k, v] of Object.entries(en)) {
    if (k.startsWith('_') || k === 'lint.claims') continue;
    if (typeof v === 'string') out[k] = wrap(v);
    else if (Array.isArray(v)) out[k] = v.map(wrap);
    else out[k] = Object.fromEntries(Object.entries(v).map(([f, s]) => [f, f.startsWith('$') ? s : wrap(s)]));
  }
  out['lint.claims'] = [];
  return out;
}
function registerPseudo(code = 'xx', status = { reviewed: false, reviewer: null, date: null }) {
  I18N.register(code, pseudoDict(), status);
  return code;
}

// The parts of a string outside its wrapped (translated) spans, nested spans included.
function unwrapParts(v) {
  let t = String(v || '');
  for (let i = 0; i < 20 && /⟦[^⟦⟧]*⟧/.test(t); i++) t = t.replace(/⟦[^⟦⟧]*⟧/g, '\u0002');
  return t.split(/[\u0002⟦⟧]+/).map(x => x.trim().replace(/^[.;:,]\s*/, '').trim()).filter(Boolean);
}
// Every string of the packs in a model (the framework's own English) and every data value (names, IDs, versions).
function allowedOf(model, extra = []) {
  const out = new Set(extra.filter(Boolean).map(String));
  const add = v => {
    if (v == null) return;
    if (typeof v === 'string') { if (v.trim()) out.add(v.trim()); return; }
    if (typeof v === 'number') return;
    if (Array.isArray(v)) { v.forEach(add); return; }
    if (typeof v === 'object') Object.values(v).forEach(add);
  };
  const L = model.locked;
  for (const f of L.frameworks) { add([f.name, f.key, f.edition, f.version, f.effective, f.reviewBy, f.unit, f.assessor, f.note, f.scope, f.lead, f.banner, f.report, f.groups]); add(f.strategy && [f.strategy.target, f.strategy.short]); }
  for (const p of L.basis.packs) add([p.name, p.notOfficial, p.disclaimers, p.assessor, p.scope, p.lead, p.note, p.banner, p.unit, p.edition, p.version, p.reviewText]);
  for (const c of Object.values(L.controls)) add([c.id, c.displayId, c.key, c.name, c.summary, c.tested, c.gap, c.xref, c.badge, c.prep, c.group, c.evRefs, c.suggested && c.suggested.label, c.suggested && c.suggested.term, c.caveats]);
  for (const c of Object.values(L.controls)) add(c.outsidePack && [c.outsidePack.evidence, c.outsidePack.ownerLabel]);   // re-check N1: pack `outside` text is framework English, like the gap
  // Checks: keys and tools are identifiers; the technical edition's evidence sentence is the engine's own (it names people
  // and devices), so its parts outside our wrapped text are data.
  for (const c of Object.values(L.checks)) add([c.key, c.tools, c.ageSource, c.excludedSources, (c.items || []).map(i => [i.t, i.d, i.kind, i.tool]),
    model.meta.edition === 'technical' ? unwrapParts(c.evidence) : null]);
  for (const c of Object.values(L.controls)) add(c.checks);
  for (const f of L.frameworks) add(f.id);
  for (const v of L.basis.vocab || []) add([v.name, v.label, v.rows && v.rows.map(r => r.term), v.notes && v.notes.map(n => n.text)]);
  // Must-fix report-content: a pack term rewritten from "Outside this report (…)" keeps the pack's own parenthesis.
  for (const v of L.basis.vocab || []) add((v.rows || []).map(r => (/\([^()]*\)\s*$/.exec(r.term || '') || [])[0]));
  for (const c of Object.values(L.controls)) add(c.suggested && (/\([^()]*\)\s*$/.exec(c.suggested.term || '') || [])[0]);
  for (const e of L.evidenceIndex || []) add([e.ref, e.inspector]);
  const src = L.sources || {};
  for (const r of src.rows || []) add([r.name, r.inspector, r.caps]);
  add([L.basis.snapshotId, L.basis.snapshotHash, L.basis.methodVersion, L.basis.engine, L.basis.commonControls, model.meta.reportId, model.client.name, model.msp.name]);
  for (const s of model.sections) if (s.id === 'needs') for (const g of s.governance || []) add([g.lcc, g.name]);
  for (const s of model.sections) if (s.id === 'basis') for (const r of s.removed || []) add(r.name);
  // Identifiers of the MSP layer (finding and recommendation ids, governance references) and, in the technical edition,
  // the raw detail Liongard returned for a part it could not read.
  add([(model.findings || []).map(f => f.id), (model.recommendations || []).map(r => r.id), Object.keys((model.register || {}).governance || {})]);
  if (model.meta.edition === 'technical') add((L.basis.partErrors || []).map(p => p.text));
  return [...out].sort((a, b) => b.length - a.length);
}

// The text of an HTML document as fragments: the stylesheet, SVG glyphs and the English copy of the machine-translation
// notice (lang="en", on purpose) taken out; tags become a separator, so a wrapped string that holds markup (**bold**)
// is still one ⟦…⟧ span.
const SEP = '\u0001';
function textOf(html) {
  const body = html.replace(/<style>[\s\S]*?<\/style>/g, '').replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<span lang="en" dir="ltr">[\s\S]*?<\/span>/g, '');
  const ent = s => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, '\'');
  return ent(body.replace(/<[^>]+>/g, SEP));
}
// A CSV's cells (RFC 4180 quotes), as one text with separators.
function csvText(csv) {
  const cells = [];
  let cur = '', q = false;
  const s = csv.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"' && s[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',' || c === '\n' || c === '\r') { cells.push(cur); cur = ''; }
    else cur += c;
  }
  cells.push(cur);
  return cells.join(SEP);
}

// English words left over: wrapped text (innermost first, so nested parameters go with their sentence), allowed strings
// (longest first), dates and numbers removed; what is left must hold no word of two or more Latin letters.
const DATE = /\b(?:\d{1,2} )?(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?(?: \d{1,2},)? \d{4}\b|\b\d{4}-\d{2}-\d{2}(?:T[\d:.]+Z)?\b/g;
function leftovers(text, allowed) {
  let t = text;
  for (let i = 0; i < 20 && /⟦[^⟦⟧]*⟧/.test(t); i++) t = t.replace(/⟦[^⟦⟧]*⟧/g, ' ');
  const out = [];
  for (let frag of t.split(SEP)) {
    const f0 = frag;
    // Short identifiers ('ce', 'A7') only as whole tokens, so they never cut a word; strings without a letter are skipped.
    for (const a of allowed) {
      if (!/[A-Za-z]/.test(a) || !frag.includes(a)) continue;
      frag = a.length < 6 ? frag.replace(new RegExp(`(?<![A-Za-z])${a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z])`, 'g'), ' ') : frag.split(a).join(' ');
    }
    frag = frag.replace(DATE, ' ');
    const words = frag.match(/[A-Za-z]{2,}/g);
    if (words) out.push({ text: f0.trim().slice(0, 200), left: [...new Set(words)] });
  }
  return out;
}

module.exports = { pseudoDict, registerPseudo, allowedOf, textOf, csvText, leftovers, wrap, OPEN, CLOSE, SEP };
