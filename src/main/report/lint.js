// Claim linter (WP8, spec D12, GR-7, AC-17). It warns; it never blocks or rewrites. Each warning needs a recorded
// acknowledgement ("this number or word is mine": the `ack` edit, stored with the user and the time). Issue is
// blocked only while a warning is unacknowledged (GR-12, checked by WP10's pre-flight).
//
// Three rules, over every MSP-written text in a ReportModel (narrative, the quarter's plan (L20), commentary, findings,
// recommendations, reasons; the app's neutral "Also relevant" line (L13) is template text and is not linted):
//   assurance      assurance words: certified, compliant, passed audit, meets, guaranteed, fully secure ...
//   contradiction  pass words in commentary (or a finding) on a control whose locked status is FAIL, RISK ACCEPTED,
//                  IN PART or NO EVIDENCE ("Fully compliant" on a FAIL control).
//   number         a number in the text that is not in the data the block cites (years and control IDs are ignored).
// The rule-written starter summary (origin "template") is not linted: every number in it comes from the locked facts.
//
// A warning's id is stable for the same block, rule, word and control status, so an acknowledgement survives edits
// elsewhere but not a change of the word or of the control's status. Pure.
const { createHash } = require('node:crypto');
const I18N = require('./i18n');

// i18n: the forbidden claim phrases are lint.claims[] in report/i18n/<code>.json (regular-expression sources, compiled
// 'giu'). English's first entry is the assurance-word list below; the rest are the GLOBAL_SEED form names. MSP text is
// checked against English and, for a report in another language, that language's own list too (fr "conforme",
// "certifié"; de "konform", "zertifiziert"; ja "準拠", "認証取得"; ar "متوافق", "معتمد"). A script without spaces
// between words must not rely on \b in its patterns.
const EN_CLAIMS = I18N.EN().list('lint.claims');
const ASSURANCE = new RegExp(EN_CLAIMS[0], 'gi');
const PASS_WORDS = /\b(pass(?:es|ed|ing)?|compliant|met|meets|satisf(?:ied|ies|y)|in place|fully (?:implemented|covered|protected|enforced|deployed)|no (?:issues|gaps|problems|findings)|resolved|fixed|remediated|secured?|all good|green)\b/gi;
// Locked statuses a pass word contradicts.
const NOT_PASS = new Set(['fail', 'risk', 'partial', 'inpart']);
// Framework-native S3 (model-lint): official form names and assessor-only claims, in every report (G1, G3). The packs
// in the report add their own (`pack.report.lint`, carried into model.locked.frameworks[].report.lint), so a pack's
// phrases warn only when that pack is in the report. All raise the `assurance` rule.
const GLOBAL_SEED = Object.freeze(EN_CLAIMS.slice(1));
const GLOBAL = GLOBAL_SEED.map(src => new RegExp(src, 'giu'));
// The packs' patterns, compiled with the loader's flags ('iu') plus 'g'. A pattern that doesn't compile is skipped
// (the loader already refuses such a pack).
function packPatterns(model) {
  const out = [];
  for (const fw of (model.locked && model.locked.frameworks) || []) {
    for (const src of (fw.report && Array.isArray(fw.report.lint) ? fw.report.lint : [])) {
      try { out.push(new RegExp(src, 'giu')); } catch { /* refused at load */ }
    }
  }
  return out;
}
const NUMBER = /(?<![\w.\-/:])(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)(\s?%)?(?![\w/]|\.\d)/g;

// The messages show in the app (English UI); their wording is in en.json (lint.message.*).
const EN = I18N.EN;
const MESSAGES = {
  assurance: term => EN()('lint.message.assurance', { term }),
  contradiction: (term, word) => EN()('lint.message.contradiction', { term, word }),
  number: term => EN()('lint.message.number', { term }),
  // L22 (mfa-exclusions, additive): more than 20% of a check's accounts excluded from the MFA counts.
  exclusions: (term, word) => EN()('lint.message.exclusions', { term, word }),
};
// The report language's own claim phrases (none for English: its list is ASSURANCE + GLOBAL). A pattern that doesn't
// compile is skipped (test/i18n.test.js compiles every list).
const langCache = new Map();
function languagePatterns(model) {
  const t = I18N.translator((model.meta && model.meta.language) || 'en-GB');
  if (t.en) return [];
  if (!langCache.has(t.code)) {
    const out = [];
    const own = (I18N.load(t.code) || {})['lint.claims'];   // the language's own list only (never English again)
    for (const src of Array.isArray(own) ? own : []) { try { out.push(new RegExp(src, 'giu')); } catch { /* skipped */ } }
    langCache.set(t.code, out);
  }
  return langCache.get(t.code);
}

const wid = (blockId, code, term, status) => createHash('sha256').update(`${blockId}|${code}|${String(term).toLowerCase()}|${status || ''}`).digest('hex').slice(0, 16);

// Every MSP text in the model: { blockId, kind, text, controlKeys[], cites[] }.
function textsOf(model) {
  const out = [];
  for (const b of Object.values(model.blocks || {})) {
    if (b.origin !== 'msp' || !b.text) continue;
    out.push({ blockId: b.id, kind: b.kind, text: b.text, controlKeys: b.controlKey ? [b.controlKey] : [], cites: b.cites || [] });
  }
  for (const f of model.findings || []) out.push({ blockId: f.id, kind: 'finding', text: [f.title, f.description, f.recommendation].filter(Boolean).join('\n'), controlKeys: f.controls || [], cites: f.controls || [], finding: true });
  for (const r of model.recommendations || []) out.push({ blockId: r.id, kind: 'recommendation', text: [r.title, r.text].filter(Boolean).join('\n'), controlKeys: [], cites: (r.checks || []).map(k => `check:${k}`) });
  return out;
}

// The numbers a block may quote: the locked values it cites (and percentages of cited populations).
function allowedNumbers(model, cites) {
  const L = model.locked;
  const set = new Set();
  const addFacts = prefix => { for (const [k, v] of Object.entries(L.facts)) if (!prefix || prefix.some(p => k.startsWith(p))) if (typeof v === 'number') set.add(v); };
  const addCheck = k => {
    const c = L.checks[k];
    if (!c || !c.pop) return;
    const p = c.pop;
    for (const v of [p.inScope, p.evaluated, p.passing, p.evaluated - p.passing]) if (Number.isFinite(v)) set.add(v);
    if (p.evaluated > 0) { set.add(Math.round(p.passing / p.evaluated * 100)); set.add(Math.round((p.evaluated - p.passing) / p.evaluated * 100)); }
  };
  const list = cites && cites.length ? cites : ['all'];
  for (const c of list) {
    if (c === 'all') { addFacts(null); Object.keys(L.checks).forEach(addCheck); }
    else if (c.startsWith('c:') && L.controls[c]) { L.controls[c].checks.forEach(addCheck); addFacts([`fw.${L.controls[c].packId}.`]); }
    else if (c.startsWith('check:')) addCheck(c.slice(6));
    else if (c.startsWith('fw:')) addFacts([`fw.${c.slice(3)}.`]);
  }
  return set;
}

// Text with control IDs and check keys of the cited controls blanked, so "A7.R4" or "8.4.2" isn't read as a number.
function withoutIds(model, text, cites) {
  let t = text;
  const ids = new Set();
  for (const c of cites) if (c.startsWith('c:') && model.locked.controls[c]) ids.add(model.locked.controls[c].id);
  for (const c of Object.values(model.locked.controls)) if (/\d/.test(c.id) && text.includes(c.id)) ids.add(c.id);   // any control ID quoted
  // Only a whole token: "3.5" is blanked in "CIS 3.5", not inside "73.5%".
  const esc = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const id of [...ids].sort((a, b) => b.length - a.length)) t = t.replace(new RegExp(`(?<![\\w.])${esc(id)}(?![\\w]|\\.\\d)`, 'g'), ' ');
  return t;
}

// lint(model, acks = draft.acks) → { warnings: [{ id, blockId, kind, code, term, message, controlKey, acknowledged, ack }],
//                                    unacknowledged: n }
function lint(model, acks = []) {
  const ackBy = new Map((acks || []).map(a => [a.id, a]));
  const warnings = [];
  const seen = new Set();
  const push = (t, code, term, controlKey = null, status = null, word = '') => {
    const id = wid(t.blockId, code, term, status);
    if (seen.has(id)) return;
    seen.add(id);
    const ack = ackBy.get(id) || null;
    warnings.push({ id, blockId: t.blockId, kind: t.kind, code, term, message: MESSAGES[code](term, word), controlKey, acknowledged: !!ack, ack });
  };
  const claims = [...GLOBAL, ...packPatterns(model), ...languagePatterns(model)];
  for (const t of textsOf(model)) {
    for (const m of t.text.matchAll(ASSURANCE)) push(t, 'assurance', m[0].trim());
    for (const re of claims) for (const m of t.text.matchAll(re)) if (m[0].trim()) push(t, 'assurance', m[0].trim());
    // Pass words against the locked status of each control the text is about.
    for (const key of t.controlKeys) {
      const c = model.locked.controls[key];
      if (!c) continue;
      const contradicts = NOT_PASS.has(c.status) || c.noEvidence;
      if (!contradicts) continue;
      for (const m of t.text.matchAll(PASS_WORDS)) push(t, 'contradiction', m[0].trim(), key, c.status, c.word);
    }
    // Numbers not in the cited data. Years (1990-2099) are dates, not claims.
    const allowed = allowedNumbers(model, t.cites);
    for (const m of withoutIds(model, t.text, t.cites).matchAll(NUMBER)) {
      const v = Number(m[1].replace(/,/g, ''));
      if (!m[2] && Number.isInteger(v) && v >= 1990 && v <= 2099) continue;
      if (allowed.has(v)) continue;
      push(t, 'number', `${m[1]}${m[2] ? '%' : ''}`);
    }
  }
  // L22: an MFA check with more than 20% of its accounts excluded (report/exclusions.js LINT_SHARE). The term is the
  // count, so a changed exclusion list needs a fresh acknowledgement.
  const ex = model.exclusions;
  for (const k of (ex && ex.over) || []) {
    const v = ex.checks && ex.checks[k];
    const c = model.locked.checks[k];
    if (!v || !c) continue;
    push({ blockId: `exclusions:${k}`, kind: 'exclusions' }, 'exclusions', `${v.count} of ${v.inScope} accounts`, null, null, c.name);
  }
  return { warnings, unacknowledged: warnings.filter(w => !w.acknowledged).length };
}

module.exports = { lint, textsOf, allowedNumbers, packPatterns, languagePatterns, ASSURANCE, PASS_WORDS, GLOBAL_SEED, wid };
