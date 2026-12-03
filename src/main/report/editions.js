// Editions (WP8, spec D11, GR-11, AC-21): redaction is done on the report model, never in CSS.
//
//   client     (default) counts only. No person, account, device, host, domain or launchpoint name anywhere in the
//              model: the per-check item lists are dropped, the engine's evidence and fix sentences (which list names,
//              e.g. "Missing: <account>, <account>") are replaced by count-only sentences, and Appendix A shows only
//              the evidence date and the systems counted by area (L4: no inspector upkeep). Part errors print as the
//              part's label only.
//   technical  opt-in per export. Keeps the names: items per check capped at 200 ("+N more not shown"), the engine's
//              evidence sentences and each source's name, and adds the warning "This file names N people and M
//              devices at <client>." Appendix C is switched on.
//
// apply(model, edition) never mutates its input. model.js builds the full detail into `model.detail` and calls this
// last, so a model with names never leaves model.js unless the technical edition was chosen.

const EXCL = require('./exclusions');   // L22 (mfa-exclusions package, additive)
const I18N = require('./i18n');         // i18n foundation: sentences in the report language (model.meta.language)
const EN = I18N.EN;

const ITEM_CAP = 200;
const AFFECTED_CAP = 3;   // L9/L19: names printed beside a fix in the technical edition: 3, then "and N more"

// Count-only fix lines per engine check (the engine's own fix text can name the devices to fix, and points at Ops
// Portal pages the client never sees). Live fix L9: both editions print these; the technical edition adds the names
// separately (`affected`), never inside the sentence. No line says "Connect … to Liongard" unless no system covers the
// check (see fixOf).
const FIX_KEYS = Object.freeze(['privMfa', 'mfa', 'leavers', 'stale', 'adminAcct', 'edrAll', 'malware', 'os', 'patch', 'encrypt', 'hostFw', 'assets', 'boundary', 'dmarc',
  // L2/L9: backup only when no backup system reports to Liongard; with a source, fixOf uses backupJobs.
  'backup', 'backupJobs', 'training',
  // FIX-A A10/A11: no "launchpoint". L4: technical edition only (the client edition carries no upkeep text).
  'evidence']);
// i18n: the sentences are editions.fix.<key> in report/i18n/<code>.json; FIX is the English set.
const fixesOf = t => Object.freeze(Object.fromEntries(FIX_KEYS.map(k => [k, t(`editions.fix.${k}`)])));
const FIX = fixesOf(EN());
const FIX_DEFAULT = EN()('editions.fixDefault');

// L6: a check the engine rates IN PART while every item it counted passes ("28 of 28") says why, and its fix matches
// that reason. The engine-truth package exposes `reason` (count-only) on the check; until it does, or for a check it
// doesn't explain, these are the engine's own partial causes per check (engine/panels/compliance.js), then a generic one.
const REASON_KEYS = Object.freeze(['training', 'staleUnread', 'staleDisagree', 'malware', 'edrAll', 'backup', 'generic']);
const reasonsOf = t => Object.freeze(Object.fromEntries(REASON_KEYS.map(k => [k, { reason: t(`editions.reason.${k}`), fix: t(`editions.reasonFix.${k}`) }])));
const REASON = reasonsOf(EN());
const coverageReason = (n, p, t = EN()) => ({
  reason: t('editions.coverage.reason', { n, inScope: p.inScope, unit: p.unit ? t.unit(p.unit, p.inScope) : t('editions.items') }),
  fix: t('editions.coverage.fix', { unit: p.unit ? t.unit(p.unit, 2) : t('editions.items') }),
  kind: 'coverage',
});

// L1(g)/L9: why a check has no evidence, from the engine's cause when it gives one (engine-truth's
// `noEvidence.cause`: noInspector | inspectorFailing | noData | unread), else from the check itself.
//   noSource  no system connected to Liongard covers it ("connect a tool" is right only here)
//   stale     the system behind it hasn't reported within the stale limit; never: it has never produced data
//   failing   its inspector reports errors; noData: the connected systems don't report this
//   unread    Liongard couldn't read the area for this pull
const CAUSES = new Set(['noSource', 'stale', 'never', 'failing', 'noData', 'unread']);
const CAUSE_ALIAS = Object.freeze({ noInspector: 'noSource', none: 'noSource', missing: 'noSource', notConnected: 'noSource', inspectorFailing: 'failing', partError: 'unread', error: 'unread', neverRead: 'never' });
const NONE_CAUSES = Object.freeze(['noSource', 'stale', 'never', 'failing', 'noData', 'unread']);
const noneOf = t => Object.freeze(Object.fromEntries(NONE_CAUSES.map(k => [k, { line: t(`editions.none.${k}`), fix: t(`editions.noneFix.${k}`) }])));
const NONE = noneOf(EN());
// The per-language sets, built once per language.
const SETS = new Map();
function setsOf(t) {
  if (t.en) return { FIX, REASON, NONE };
  if (!SETS.has(t.tag)) SETS.set(t.tag, { FIX: fixesOf(t), REASON: reasonsOf(t), NONE: noneOf(t) });
  return SETS.get(t.tag);
}

// The engine's cause, normalised (a model check carries `cause`; a roll-up check `noEvidence.cause`). null when absent.
function engineCause(c) {
  const raw = c.cause || (c.noEvidence && typeof c.noEvidence === 'object' ? c.noEvidence.cause : null);
  if (typeof raw !== 'string' || !raw) return null;
  const n = Object.hasOwn(CAUSE_ALIAS, raw) ? CAUSE_ALIAS[raw] : raw;
  return CAUSES.has(n) ? n : null;
}
// Does any system feed this check? (An engine cause that says so, a named source, or a population with items.)
function hasSource(c) {
  const cause = engineCause(c);
  if (cause) return cause !== 'noSource';
  return (c.tools || []).length > 0 || !!(c.pop && Number.isFinite(c.pop.inScope) && c.pop.inScope > 0);
}
function causeOf(c) {
  // The recency gate (report side) wins: the engine had a result, the data behind it is too old.
  if (c.staleSource) return Number.isFinite(c.days) ? 'stale' : 'never';
  return engineCause(c) || (hasSource(c) ? 'unread' : 'noSource');
}
// The engine's L6 reason, normalised to { code, text, fix } (engine-truth: { code, n, text, fix } on the check; a model
// check keeps it as `engineReason`). 'seeEvidence' only repeats the engine's evidence sentence, which can name people
// or devices, so it is not used as a reason here.
function engineReasonOf(c) {
  const r = Object.hasOwn(c, 'engineReason') ? c.engineReason : c.reason;
  if (typeof r === 'string') return r.trim() ? { code: '', text: r.trim(), fix: '' } : null;
  if (!r || typeof r !== 'object' || r.code === 'seeEvidence' || !String(r.text || '').trim()) return null;
  return { code: String(r.code || ''), text: String(r.text).trim(), fix: String(r.fix || '').trim() };
}
const sentence = t => { const x = String(t).trim(); return x ? `${x[0].toUpperCase()}${x.slice(1)}${/[.!?]$/.test(x) ? '' : '.'}` : ''; };

const unreadOf = c => (Number.isFinite(c.unreadItems) ? c.unreadItems : 0);
const allCountedPass = c => !!(c.pop && Number.isFinite(c.pop.evaluated) && c.pop.passing >= c.pop.evaluated);

// The reason (and its fix) for a partial check whose count shows nothing failing; null for any other check.
//   from: 'engine' (the engine's own reason) | 'report' (mapped here)
function partialReason(c, t = EN()) {
  if (c.unread || c.status !== 'partial' || !allCountedPass(c)) return null;
  const { REASON: R } = setsOf(t);
  const mapped = c.key === 'stale' ? R[unreadOf(c) ? 'staleUnread' : 'staleDisagree'] : Object.hasOwn(R, c.key) ? R[c.key] : null;
  // Must-fix report-content (engine-truth M4): a PASS capped because endpoints seen are not managed says so.
  if (c.estateCap && String(c.estateCap.text || '').trim()) return { reason: sentence(c.estateCap.text), fix: t('editions.estate.fix'), from: 'report', code: c.estateCap.code || 'unmanagedDevices' };
  const eng = engineReasonOf(c);
  if (eng) {
    // The engine's own sentence (or the exclusions package's) prints in the report language when it is one of ours.
    return { reason: sentence(t.src(eng.text)), fix: eng.fix ? sentence(t.src(eng.fix)) : mapped ? mapped.fix : unreadOf(c) ? coverageReason(unreadOf(c), c.pop, t).fix : R.generic.fix, from: 'engine', code: eng.code };
  }
  if (c.key === 'backup' && (c.reasons || []).some(r => /job recency not verified/.test(r))) return { ...R.backup, from: 'report' };
  if (c.coverageCap) return { ...coverageReason(unreadOf(c), c.pop, t), from: 'report' };
  if (mapped) return { ...mapped, from: 'report' };
  if (unreadOf(c)) return { ...coverageReason(unreadOf(c), c.pop, t), from: 'report' };
  return { ...R.generic, from: 'report' };
}

// The fix line for a check, in either edition.
function fixOf(c, t = EN()) {
  const { FIX: F, NONE: N } = setsOf(t);
  if (c.unread || c.status === 'none') return N[causeOf(c)].fix;
  const pr = partialReason(c, t);
  if (pr) return pr.fix;
  if (c.key === 'backup') return hasSource(c) ? F.backupJobs : F.backup;
  return Object.hasOwn(F, c.key) ? F[c.key] : t('editions.fixDefault');
}

// The printed population (both editions): "10 of 10 managed endpoints", with the unread items named when any in-scope
// item could not be read (L3) and MFA's no-data count kept apart from the failures (L5).
function popText(p, key, unreadItems = 0, t = EN()) {
  if (!p || !Number.isFinite(p.evaluated)) return '';
  const unit = n => (p.unit ? t.unit(p.unit, n) : t('editions.items'));
  const noData = Number.isFinite(p.noData) && p.noData > 0 ? p.noData : 0;
  if (noData && /mfa/i.test(String(key))) {
    const rest = Math.max(0, (unreadItems || 0) - noData);
    return t('editions.pop.mfa', { passing: p.passing, evaluated: p.evaluated, unit: unit(p.evaluated), noData, rest: rest ? t('editions.pop.mfaRest', { count: rest }) : '' });
  }
  if (unreadItems > 0) return t('editions.pop.unread', { passing: p.passing, evaluated: p.evaluated, unread: unreadItems, inScope: p.inScope, unit: unit(p.inScope) });
  return t('editions.pop.plain', { passing: p.passing, evaluated: p.evaluated, unit: unit(p.evaluated) });
}

// L9: Ops Portal page names never reach a report, in either edition. The engine's evidence text and some generated
// pack texts (tested / gap, built from the vendored catalogues by scripts/build-packs.js) point at Ops Portal pages; the
// report says what the data is instead. Applied by model.js to control texts and here to the engine's evidence.
const PAGE_TEXT = Object.freeze([
  [/Dark web findings on Identity & access/g, 'Dark web findings'],
  [/Identity & access "Admins without MFA"/g, 'the identity data\'s list of admins without MFA'],
  [/Identity & access source disagreements/g, 'Identity source disagreements'],
  [/\bon Identity & access\b/g, 'in the identity data'],
  [/Identity & access/g, 'the identity data'],
  [/The Customer stack page lists/g, 'The list of systems connected to Liongard shows'],
  [/(?:the )?Customer stack page/gi, 'the list of systems connected to Liongard'],
  [/\b(?:on|in|see) Licence reconciliation\b/g, 'in the licence data'],
  [/Licence reconciliation/g, 'the licence data'],
  [/\b(?:on|in|see) Network & firmware\b/g, 'in the network data'],
  [/Network & firmware/g, 'the network data'],
  [/\b(?:on|in|see) Email & domain security\b/g, 'in the email and domain data'],
  [/Email & domain security/g, 'the email and domain data'],
  [/\(see Inspector health\)/g, ''],
  [/Inspector health/g, 'the inspector status'],
]);
const OPS_PAGES = /Licence reconciliation|Identity & access|Network & firmware|Email & domain security|Inspector health|Customer stack page/;
function scrubPages(t) {
  if (typeof t !== 'string' || !OPS_PAGES.test(t)) return t;
  let out = t;
  for (const [re, to] of PAGE_TEXT) out = out.replace(re, to);
  return out.replace(/ {2,}/g, ' ');
}

// ---------- L19: inline lists ----------
// A list printed inline is de-duplicated (a repeated name prints once with its count: "UniFi Cloud (5)") and capped at
// LIST_CAP entries plus "and N more". `capList(names, { sep })` joins names; `tidyLists(text)` rewrites the comma lists
// inside an engine sentence ("Issues on UniFi Cloud, UniFi Cloud, …, Auvik" → "Issues on UniFi Cloud (5) and Auvik").
const LIST_CAP = 3;
//   open: the list was already cut short with no count ("… and more"): it ends "and more", never a made-up number.
function capList(names, { cap = LIST_CAP, sep = ', ', open = false, t = EN() } = {}) {
  const counts = new Map();
  for (const n of names || []) { const k = String(n == null ? '' : n).trim(); if (k) counts.set(k, (counts.get(k) || 0) + 1); }
  const parts = [...counts].map(([k, v]) => (v > 1 ? `${k} (${t.num(v)})` : k));
  if (!parts.length) return '';
  if (open) return t('editions.list.open', { head: parts.slice(0, cap).join(sep) });
  if (parts.length <= cap) return parts.length === 1 ? parts[0] : t('editions.list.last', { head: parts.slice(0, -1).join(sep), last: parts[parts.length - 1] });
  const rest = [...counts.values()].slice(cap).reduce((a, b) => a + b, 0);
  return t('editions.list.more', { head: parts.slice(0, cap).join(sep), count: rest });
}
// Words that end the text before an inline list in the engine's sentences ("…: a, b", "Issues on a, b", "Off on a, b").
const LIST_LEADS = [': ', ' on ', ' by '];
function tidyLists(text) {
  if (typeof text !== 'string' || !text.includes(', ')) return text;
  return text.split(/(?<=\.) (?=\S)/).map(seg => {
    if (/[()]/.test(seg)) return seg;                       // names with a parenthesised detail: left as the engine wrote them
    const end = /\.$/.test(seg) ? '.' : '';
    let body = end ? seg.slice(0, -1) : seg;
    let open = false;
    if (/ and more$/.test(body)) { body = body.replace(/ and more$/, ''); open = true; }
    const parts = body.split(', ');
    if (parts.length < 2) return seg;
    let cut = -1, lead = '';
    for (const l of LIST_LEADS) { const i = parts[0].lastIndexOf(l); if (i > cut) { cut = i; lead = l; } }
    if (cut < 0) return seg;
    const items = [parts[0].slice(cut + lead.length), ...parts.slice(1)].map(t => t.trim()).filter(Boolean);
    if (new Set(items).size === items.length && items.length <= LIST_CAP) return seg;   // short, no repeats: as written
    const listed = open ? capList(items, { open: true }) : capList(items);
    return `${parts[0].slice(0, cut + lead.length)}${listed}${end}`;
  }).join(' ');
}

// ---------- L20: the top risks in plain English (count-only, both editions) ----------
// One sentence per check: what is at risk, counted in the check's own unit, and why it matters to a business owner.
// i18n: editions.risk.<key> (a plural on the count) and editions.riskWhy.<key>. RISK keeps the English functions.
const RISK_KEYS = Object.freeze(['privMfa', 'mfa', 'leavers', 'stale', 'adminAcct', 'edrAll', 'malware', 'os', 'patch', 'encrypt', 'hostFw', 'assets', 'boundary', 'dmarc', 'backup', 'training']);
const riskFor = (key, t) => n => [t(`editions.risk.${key}`, { count: n }), t(`editions.riskWhy.${key}`)];
const RISK = Object.freeze(Object.fromEntries(RISK_KEYS.map(k => [k, riskFor(k, EN())])));
// The short action for each check, for the default "what we will do this quarter" line.
const ACTION = Object.freeze(Object.fromEntries(RISK_KEYS.map(k => [k, EN()(`editions.action.${k}`)])));
// L19: "17 people to fix", "1 endpoint to fix": the count with its unit as a noun (qualifiers such as "seen" or
// "reporting" dropped); an unknown unit in the singular prints as "1 to fix".
const NOUN = Object.freeze({ 'endpoints seen': ['endpoint', 'endpoints'], 'backup systems reporting': ['backup system', 'backup systems'],
  people: ['person', 'people'], endpoints: ['endpoint', 'endpoints'], 'managed endpoints': ['managed endpoint', 'managed endpoints'],
  firewalls: ['firewall', 'firewalls'], domains: ['domain', 'domains'], 'licensed users': ['licensed user', 'licensed users'],
  'enabled accounts': ['enabled account', 'enabled accounts'], 'disabled accounts': ['disabled account', 'disabled accounts'],
  'accounts with admin rights': ['account with admin rights', 'accounts with admin rights'], 'accounts with admin roles': ['account with admin roles', 'accounts with admin roles'] });
function toFixText(n, unit, t = EN()) {
  const u = String(unit || '');
  if (!t.en) return u ? t('editions.toFix', { count: n, noun: t.unit(u, n) }) : t('editions.toFixBare', { count: n });
  const [one, many] = Object.hasOwn(NOUN, u) ? NOUN[u] : [null, u || t('editions.items')];
  return n === 1 ? (one ? t('editions.toFix', { count: 1, noun: one }) : t('editions.toFixBare', { count: 1 })) : t('editions.toFix', { count: n, noun: many });
}

// riskOf(check) → { text, why } | null (null: nothing counted as failing). Count-only: no names in either edition.
function riskOf(c, t = EN()) {
  const p = c && c.pop;
  if (!p || !Number.isFinite(p.evaluated) || c.unread || c.status === 'none') return null;
  const n = Math.max(0, p.evaluated - p.passing);
  if (!n) return null;
  const [lead, why] = RISK_KEYS.includes(c.key) ? riskFor(c.key, t)(n) : [t('editions.risk.default', { n, of: p.evaluated, unit: p.unit ? t.unit(p.unit, p.evaluated) : t('editions.items'), name: c.name }), ''];
  const noData = Number.isFinite(p.noData) && p.noData > 0 ? p.noData : 0;
  const unread = Math.max(0, unreadOf(c) - noData);
  const ctx = [t('editions.risk.ctxChecked', { n, of: p.evaluated }), noData ? t(/mfa/i.test(c.key) ? 'editions.risk.ctxNoMfaData' : 'editions.risk.ctxNoData', { count: noData }) : '', unread ? t('editions.risk.ctxUnread', { count: unread }) : ''].filter(Boolean).join('; ');
  return { text: t('editions.risk.text', { lead, ctx }), why };
}

// Which item kinds name a person (or an account) and which name a device, for the technical appendix warning.
const PEOPLE = /^(user|admin|account|identity|person|guest|member)/i;
const DEVICES = /^(device|server|workstation|endpoint|firewall|switch|router|access point|ap|laptop|desktop|printer|nas|host|vm)/i;

const clone = v => JSON.parse(JSON.stringify(v));

// "14 of 18 people" style sentence from a population; no names. Unread in-scope items are always named (L3); a partial
// check whose count shows nothing failing adds its reason (L6).
function countLine(c, t = EN()) {
  if (c.unread || c.status === 'none') return setsOf(t).NONE[causeOf(c)].line;
  const p = c.pop;
  const pr = partialReason(c, t);
  const unit = n => (p && p.unit ? t.unit(p.unit, n) : t('editions.items'));
  if (!p || !Number.isFinite(p.evaluated)) return pr ? pr.reason : c.status === 'pass' ? t('editions.count.noIssue') : t('editions.count.issues');
  if (p.evaluated === 0) return t('editions.count.nothing', { unit: unit(0) });
  const special = unreadOf(c) > 0 || (Number.isFinite(p.noData) && p.noData > 0);
  const base = special ? t('editions.sentence', { text: popText(p, c.key, unreadOf(c), t) }) : t('editions.count.meet', { passing: p.passing, evaluated: p.evaluated, unit: unit(p.evaluated) });
  // The unread line already says what couldn't be read; a coverage reason would repeat it.
  return pr && !(pr.kind === 'coverage' && special) ? `${base} ${pr.reason}` : base;
}

// Technical edition, no evidence: the cause, naming the inspector the age comes from (L1(g): "the X inspector hasn't
// reported for N days"; names are allowed here).
function technicalNoneLine(c, t = EN()) {
  const cause = causeOf(c);
  const ne = c.noEvidence && typeof c.noEvidence === 'object' ? c.noEvidence : null;
  if (ne && !c.staleSource && ne.text) {
    const who = (ne.inspectors || []).length ? t('editions.tech.who', { list: ne.inspectors.join(', '), since: ne.since ? t('editions.tech.since', { date: String(ne.since).slice(0, 10) }) : '' }) : '';
    const raw0 = String(ne.text).trim().replace(/[.]$/, '');
    const x = t.en ? raw0 : String(t.src(raw0)).replace(/[.]$/, '');
    return t('editions.tech.none', { text: `${x[0].toLowerCase()}${x.slice(1)}`, who });
  }
  if ((cause === 'stale' || cause === 'never') && c.ageSource) {
    return cause === 'never' || !Number.isFinite(c.days) ? t('editions.tech.never', { source: c.ageSource }) : t('editions.tech.notReported', { source: c.ageSource, count: c.days });
  }
  return setsOf(t).NONE[cause].line;
}

// Sources summarised per inspector type (client edition): no launchpoint or system names.
function sourceSummary(rows) {
  const by = new Map();
  for (const s of rows || []) {
    const k = s.inspector || 'Unknown inspector';
    const g = by.get(k) || { inspector: k, caps: [], count: 0, health: {}, newest: null, oldestDays: null, neverRead: 0 };
    g.count++;
    for (const c of s.caps || []) if (!g.caps.includes(c)) g.caps.push(c);
    g.health[s.health] = (g.health[s.health] || 0) + 1;
    if (s.lastGood && (!g.newest || s.lastGood > g.newest)) g.newest = s.lastGood;
    if (s.ageDays == null) g.neverRead++;
    else g.oldestDays = g.oldestDays == null ? s.ageDays : Math.max(g.oldestDays, s.ageDays);
    by.set(k, g);
  }
  return [...by.values()].sort((a, b) => a.inspector.localeCompare(b.inspector));
}

// Distinct names per class across every check's items (for the warning).
function nameCounts(detail) {
  const people = new Set(), devices = new Set(), other = new Set();
  for (const d of Object.values((detail && detail.checks) || {})) for (const i of d.items || []) {
    const kind = String(i.kind || '');
    (PEOPLE.test(kind) ? people : DEVICES.test(kind) ? devices : other).add(String(i.t));
  }
  return { people: people.size, devices: devices.size, other: other.size };
}

// apply(model, 'client'|'technical') → model for that edition.
function apply(model, edition = 'client') {
  if (!['client', 'technical'].includes(edition)) throw new Error('Unknown edition.');
  const m = clone(model);
  const t = I18N.translator((m.meta && m.meta.language) || 'en-GB');
  const detail = m.detail || { checks: {}, sources: [], partErrors: {} };
  delete m.detail;
  m.meta.edition = edition;
  const L = m.locked;
  if (edition === 'client') {
    for (const c of Object.values(L.checks)) {
      // L4: inspector upkeep is the MSP's housekeeping; the client edition carries none of its text.
      c.evidence = c.key === 'evidence' ? '' : countLine(c, t);
      c.fix = c.key === 'evidence' ? '' : fixOf(c, t);
      c.items = null;
      c.more = 0;
      c.affected = null;
      c.sourceItems = null;   // Must-fix report-content: per-source system IDs are technical-edition detail
      if (c.excludedAccounts && !c.excludedAccounts.capped) c.evidence = `${c.evidence} ${sentence(c.excludedAccounts.line)}`;   // L22: count only (a capped check's reason already says it)
    }
    if (m.exclusions) Object.assign(m.exclusions, { names: null, unmatchedNames: null });   // L22: no names
    // L4: Appendix A shows the evidence date and the systems counted by area only (from basis.systems); no
    // per-inspector table and no schedule or health words.
    L.sources = { kind: 'areas', rows: [] };
    L.basis.partErrors = Object.keys(L.basis.partErrors || {}).map(part => ({ part, label: t.data(`part.${part}`, L.basis.partLabels[part] || part), text: t('editions.partNotRead') }));
    m.sections = m.sections.filter(s => s.id !== 'appendix-technical');
    for (const s of m.sections) if (s.id === 'appendix-sources' && Object.hasOwn(s, 'upkeep')) s.upkeep = null;
    m.meta.names = null;
    return m;
  }
  // Technical appendix: names, capped per check. L9: the fix is the same mapped sentence as the client's; the names it
  // applies to are listed separately (`affected`), never spliced into it.
  for (const c of Object.values(L.checks)) {
    const d = detail.checks[c.key] || { evidence: '', fix: '', items: [] };
    if (c.unread || c.status === 'none') c.evidence = technicalNoneLine(c, t);
    else if (d.evidence) {   // the engine's sentence (names kept), page names scrubbed
      const pr = partialReason(c, t);
      const special = (unreadOf(c) > 0 || (c.pop && Number.isFinite(c.pop.noData) && c.pop.noData > 0)) && !/no MFA data|could not be read|couldn.t be read|can.t be checked/i.test(d.evidence);
      const extra = [special ? t('editions.sentence', { text: popText(c.pop, c.key, unreadOf(c), t) }) : '', pr && !(pr.kind === 'coverage' && special) ? pr.reason : ''].filter(Boolean).join(' ');
      const ev = c.key === 'evidence' && L.basis.inspectors ? L.basis.inspectors.current : tidyLists(scrubPages(d.evidence));   // L19
      c.evidence = `${ev}${/[.!?]$/.test(ev) ? '' : '.'}${extra ? ` ${extra}` : ''}`;
    } else c.evidence = countLine(c, t);
    c.fix = c.key === 'evidence' ? setsOf(t).FIX.evidence : fixOf(c, t);
    // L22: the technical edition names the excluded accounts beside the count.
    if (c.excludedAccounts) c.evidence = `${c.evidence} ${EXCL.technicalLine(detail.exclusions, c.key, t) || sentence(c.excludedAccounts.line)}`;
    const items = d.items || [];
    c.items = items.slice(0, ITEM_CAP);
    c.more = Math.max(0, items.length - ITEM_CAP);
    const names = [...new Set(items.map(i => String(i.t)))];
    c.affected = names.length && c.key !== 'evidence' ? { names: names.slice(0, AFFECTED_CAP), more: Math.max(0, names.length - AFFECTED_CAP) } : null;
    // Must-fix report-content (cybersecurity M5): every source behind the check, with its as-of date and system ID.
    c.sourceItems = (d.sources || []).map(x => ({ ...x }));
  }
  // Must-fix report-content: the technical edition always carries the attestation register (who, role, document,
  // date, expiry), as the auditor template does.
  m.meta.attestationRegister = true;
  if (m.exclusions && detail.exclusions) {   // L22: names, technical edition only
    m.exclusions.names = detail.exclusions.names.map(x => ({ ...x }));
    m.exclusions.unmatchedNames = detail.exclusions.unmatched.map(x => ({ ...x }));
    m.exclusions.unmatchedLine = EXCL.unmatchedLine(detail.exclusions, t);
    const at = L.checks.mfa || L.checks.privMfa;
    if (at && m.exclusions.unmatchedLine) at.evidence = `${at.evidence} ${m.exclusions.unmatchedLine}`;
  }
  L.sources = { kind: 'named', rows: detail.sources || [] };
  L.basis.partErrors = Object.entries(detail.partErrors || {}).map(([part, text]) => ({ part, label: t.data(`part.${part}`, L.basis.partLabels[part] || part), text }));
  const n = nameCounts(detail);
  const client = m.client.name || t('editions.thisClient');
  m.meta.names = { ...n, warning: t('editions.names.warning', { people: t('editions.names.people', { count: n.people }), devices: t('editions.names.devices', { count: n.devices }), client }) };
  const sec = m.sections.find(s => s.id === 'appendix-technical');
  if (sec) Object.assign(sec, { on: true, warning: m.meta.names.warning, checks: Object.keys(L.checks).filter(k => (L.checks[k].items || []).length || (L.checks[k].sourceItems || []).length), cap: ITEM_CAP });
  // Live 3 Dec: a report with nothing to name (no check lists people, devices or sources) has no technical appendix,
  // not a page that says "This file names 0 people and 0 devices".
  if (sec && !sec.checks.length) m.sections = m.sections.filter(s => s !== sec);
  return m;
}

module.exports = { sentenceOf: sentence, capList, tidyLists, riskOf, toFixText, NOUN, RISK, ACTION, LIST_CAP, scrubPages, OPS_PAGES, engineReasonOf, engineCause, apply, countLine, sourceSummary, nameCounts, fixOf, popText, partialReason, causeOf, hasSource, technicalNoneLine, FIX, FIX_DEFAULT, REASON, NONE, ITEM_CAP, AFFECTED_CAP };
