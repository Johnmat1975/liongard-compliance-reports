// Accounts excluded from the MFA counts (live should-fix L22, owner decision Q3).
//
// An MSP may set aside service, break-glass and MSP accounts from the two MFA checks ("MFA for all users", "MFA on every
// account with admin rights"), per client. The list is the MSP's own: there is no built-in list of account names. The
// app only SUGGESTS names that look like such accounts (lgadmin, Sandbox, "MOD Administrator", service-looking names);
// the MSP ticks each one and gives a reason.
//
// How an exclusion is applied (before the roll-up counts anything):
//   - It matches an account the engine NAMED in the check, by name (case and spacing ignored). The engine names the
//     accounts that miss MFA; those are taken out of the population (in scope − n, evaluated − n; passing unchanged)
//     and out of the technical edition's list.
//   - An exclusion that matches no named account changes nothing (the engine does not name accounts that pass or have
//     no MFA data, so those stay counted as they are). The technical edition says so.
//   - The check's status is worked out again from the new counts with the engine's own rule. Exclusions never make a
//     PASS on their own: a check that was not a pass and would pass only because accounts were excluded is IN PART
//     with the reason "… only after N accounts were excluded by <MSP>". A strict framework (CE, PCI DSS, E8) still
//     fails a control on an IN PART MFA check (roll-up R1).
//   - Every check with an exclusion prints "N accounts excluded by <MSP>" in both editions (population and evidence).
//     Names print only in the technical edition.
//   - Lint (report/lint.js) warns when more than 20% of a check's accounts are excluded.
//
// Pure: no clock, no I/O. ipc/exclusions.js stores the list (encrypted, clients/<instance>/<envId>/exclusions.json).
'use strict';

const SCHEMA = 1;
// i18n: the report sentences below are en.json "src.excl.*" templates, written in English here and printed in the
// report language by the model and editions (translator.src), or directly with the report's translator.
const I18N = require('./i18n');
const EN = I18N.EN;
const CHECKS = Object.freeze(['mfa', 'privMfa']);
const REASONS = Object.freeze({ service: 'Service account', 'break-glass': 'Break-glass account', msp: 'MSP account' });
const REASON_WORDS = Object.freeze({ service: 'service account', 'break-glass': 'break-glass account', msp: 'MSP account' });
const MAX_ITEMS = 200;
const MAX_NAME = 200;
const MAX_NOTE = 500;
const LINT_SHARE = 0.2;           // lint warns above this share of a check's accounts (in scope before exclusion)
const MFA_PASS = 98, MFA_PART = 80;   // engine/panels/compliance.js "MFA for all users" thresholds (percent with MFA)

// Suggestions only. Each is shown unticked; nothing is excluded until the MSP ticks it and gives a reason.
const SUGGEST = Object.freeze([
  { re: /lgadmin/i, why: 'Looks like the Liongard admin account', reason: 'msp' },
  { re: /sandbox/i, why: 'Looks like a sandbox account', reason: 'service' },
  { re: /\bMOD Administrator\b/i, why: 'Looks like the Microsoft demo tenant admin', reason: 'service' },
  { re: /(^|[\s._-])msp([\s._-]|$)/i, why: 'Looks like an MSP account', reason: 'msp' },
  { re: /break[\s._-]?glass|emergency[\s._-]?(access|admin)/i, why: 'Looks like a break-glass account', reason: 'break-glass' },
  { re: /(^|[\s._-])(svc|service|sync|noreply|no-reply|donotreply|scan(ner)?|backup|automation|integration|api|bot|duo|connector|monitor(ing)?|liongard)([\s._-]|$)/i, why: 'Looks like a service account', reason: 'service' },
]);

const bad = (msg = 'Bad request.') => { throw new Error(msg); };
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
// The matching key of a name: trimmed, inner spaces collapsed, lower case.
const keyOf = name => String(name == null ? '' : name).normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const whoOf = msp => (msp && String(msp).trim()) || EN()('src.yourItProvider');

// "2 accounts excluded by Contoso IT" (count only: safe in the client edition).
const lineOf = (n, msp) => EN()('src.excl.line', { count: n, who: whoOf(msp) });

function newRecord(pin) { return { schema: SCHEMA, instance: pin.instance, envId: pin.envId, items: [], updatedAt: null }; }

// normalise(items, { by, at, prior }) → validated items (de-duplicated by name; the first wins). Each needs a name and
// a reason; `by`/`at` are kept from the prior record for an unchanged entry, else set to the given author and time.
function normalise(items, { by = '', at = null, prior = [] } = {}) {
  if (!Array.isArray(items)) bad('Send the list of excluded accounts.');
  if (items.length > MAX_ITEMS) bad(`At most ${MAX_ITEMS} accounts can be excluded.`);
  const before = new Map((prior || []).map(x => [keyOf(x.name), x]));
  const out = [], seen = new Set();
  for (const raw of items) {
    if (!isObj(raw)) bad('Bad excluded account.');
    const name = String(raw.name == null ? '' : raw.name).trim().replace(/\s+/g, ' ');
    if (!name) bad('Each excluded account needs a name.');
    if (name.length > MAX_NAME) bad(`An account name can be at most ${MAX_NAME} characters.`);
    if (/[\u0000-\u001f\u007f]/.test(name)) bad('An account name can’t contain control characters.');
    const reason = String(raw.reason || '');
    if (!Object.hasOwn(REASONS, reason)) bad(`Choose why ${name} is excluded: service, break-glass or MSP account.`);
    const note = String(raw.note == null ? '' : raw.note).trim();
    if (note.length > MAX_NOTE) bad(`A note can be at most ${MAX_NOTE} characters.`);
    const k = keyOf(name);
    if (seen.has(k)) continue;
    seen.add(k);
    const old = before.get(k);
    const same = old && old.reason === reason && (old.note || '') === note;
    out.push({ name, reason, note, by: same ? old.by : String(by || ''), at: same ? old.at : at });
  }
  return out;
}

// suggestions(snapshot, items) → [{ name, why, reason, checks }]: named accounts in the MFA checks (and the admin
// account check) of a pull that look like service, break-glass or MSP accounts, not already on the list.
function suggestions(snapshot, items = []) {
  const listed = new Set((items || []).map(x => keyOf(x.name)));
  const by = new Map();
  for (const c of (snapshot && snapshot.checks) || []) {
    if (![...CHECKS, 'adminAcct'].includes(c.key)) continue;
    for (const i of c.items || []) {
      const name = String(i.t || '').trim();
      const k = keyOf(name);
      if (!k || listed.has(k)) continue;
      const hit = SUGGEST.find(s => s.re.test(name));
      if (!hit) continue;
      const cur = by.get(k) || { name, why: hit.why, reason: hit.reason, checks: [] };
      if (!cur.checks.includes(c.key)) cur.checks.push(c.key);
      by.set(k, cur);
    }
  }
  return [...by.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// candidates(snapshot) → [{ name, checks, kind }]: every account an MFA check names in this pull (what the editor offers
// to tick). Names only; the renderer shows them to the MSP, never in a client report.
function candidates(snapshot) {
  const by = new Map();
  for (const c of (snapshot && snapshot.checks) || []) {
    if (!CHECKS.includes(c.key)) continue;
    for (const i of c.items || []) {
      const name = String(i.t || '').trim();
      const k = keyOf(name);
      if (!k) continue;
      const cur = by.get(k) || { name, checks: [], kind: i.kind || '' };
      if (!cur.checks.includes(c.key)) cur.checks.push(c.key);
      by.set(k, cur);
    }
  }
  return [...by.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// The engine's status rule for each MFA check, from a population (engine/panels/compliance.js).
function statusOf(key, p) {
  if (!p || !(p.evaluated > 0)) return 'none';
  if (key === 'privMfa') return p.passing < p.evaluated ? 'fail' : 'pass';
  const pct = Math.round(p.passing / p.evaluated * 100);
  return pct >= MFA_PASS ? 'pass' : pct >= MFA_PART ? 'partial' : 'fail';
}

// The engine's evidence sentence for each MFA check, rebuilt with the new counts (technical edition; names kept).
function evidenceOf(key, p, names) {
  const nd = Number.isFinite(p.noData) && p.noData > 0 ? `; no MFA data for ${p.noData}` : '';
  if (key === 'privMfa') return `${p.passing} of ${p.evaluated} accounts with admin rights and MFA data have MFA everywhere${nd}${names.length ? `. Missing: ${names.join(', ')}` : ''}`;
  return `${p.passing} of ${p.evaluated} people with MFA data have MFA in every system${nd}`;
}

// apply(snapshot, items, { msp }) → { snapshot, summary }. Never mutates the input. `summary` is null when no item is
// listed. Otherwise: { listed, count, line, reasons: { service, break-glass, msp }, checks: { key: { count, inScope,
// share, line, was, status, capped } }, over: [checkKey] (share > 20%), names: [{ name, reason, reasonLabel, note,
// checks }] (applied), unmatched: [{ name, reason, reasonLabel }] }. Names are for the technical edition only.
function apply(snapshot, items, { msp = '' } = {}) {
  const list = Array.isArray(items) ? items.filter(x => isObj(x) && keyOf(x.name) && Object.hasOwn(REASONS, x.reason)) : [];
  if (!snapshot || !list.length) return { snapshot, summary: null };
  const want = new Map(list.map(x => [keyOf(x.name), x]));
  const s = { ...snapshot, checks: (snapshot.checks || []).map(c => ({ ...c })) };
  const used = new Map();   // key → { item, checks }
  const checks = {};
  for (const c of s.checks) {
    if (!CHECKS.includes(c.key) || c.unread || !c.pop || !Number.isFinite(c.pop.evaluated) || !Array.isArray(c.items)) continue;
    const gone = c.items.filter(i => want.has(keyOf(i.t)));
    if (!gone.length) continue;
    const hit = [...new Set(gone.map(i => keyOf(i.t)))];
    const failing = Math.max(0, c.pop.evaluated - c.pop.passing);
    const n = Math.min(hit.length, failing);   // only accounts that miss MFA are named; never more than those
    if (!n) continue;
    const before = { ...c.pop };
    const pop = { ...c.pop, inScope: Math.max(0, before.inScope - n), evaluated: before.evaluated - n };
    const items2 = c.items.filter(i => !want.has(keyOf(i.t)));
    let status = statusOf(c.key, pop);
    const capped = status === 'pass' && c.status !== 'pass';
    if (capped) status = 'partial';
    const line = lineOf(n, msp);
    Object.assign(c, {
      was: c.was || c.status, status, pop, items: items2,
      evidence: evidenceOf(c.key, pop, items2.map(i => String(i.t))),
      mfaExcluded: { count: n, inScope: before.inScope, line, capped },
      reasons: [...(c.reasons || []), ...(capped ? [EN()('src.excl.passesAfter', { line })] : [])],
    });
    if (capped) {
      c.reason = {
        code: 'excluded', n,
        text: EN()('src.excl.onlyAfter', { count: n, who: whoOf(msp) }),
        fix: EN()('src.excl.review', { who: whoOf(msp) }),
      };
    }
    if (status === 'none') {
      c.noEvidence = { cause: 'noData', inspectors: [], since: null, text: EN()('src.excl.noneLeft', { line }), fix: EN()('src.excl.noneLeftFix') };
    }
    const share = before.inScope > 0 ? n / before.inScope : 0;
    checks[c.key] = { count: n, inScope: before.inScope, share, line, was: c.was, status, capped };
    for (const k of hit) {
      // The name as the pull wrote it (the MSP may have typed it in another case or spacing).
      const u = used.get(k) || { item: want.get(k), shown: String(gone.find(i => keyOf(i.t) === k).t), checks: [] };
      u.checks.push(c.key);
      used.set(k, u);
    }
  }
  const names = [...used.values()].map(u => ({ name: u.shown, reason: u.item.reason, reasonLabel: REASONS[u.item.reason], note: u.item.note || '', checks: u.checks }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const unmatched = list.filter(x => !used.has(keyOf(x.name))).map(x => ({ name: x.name, reason: x.reason, reasonLabel: REASONS[x.reason] }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const reasons = Object.fromEntries(Object.keys(REASONS).map(r => [r, names.filter(x => x.reason === r).length]));
  const summary = {
    listed: list.length, count: names.length, line: lineOf(names.length, msp), msp: whoOf(msp), reasons, checks,
    over: Object.entries(checks).filter(([, v]) => v.share > LINT_SHARE).map(([k]) => k),
    names, unmatched,
  };
  return { snapshot: s, summary };
}

// The technical edition's sentence naming the excluded accounts of one check ("Excluded by Contoso IT: lgadmin (MSP
// account), Sandbox Liongard (service account).") and the listed accounts the pull didn't name.
// `t`: the report's translator (i18n; English by default).
function technicalLine(summary, key, t = EN()) {
  if (!summary) return '';
  const here = summary.names.filter(x => x.checks.includes(key));
  if (!here.length) return '';
  const word = x => (Object.hasOwn(REASON_WORDS, x.reason) ? t(`excl.reasonWord.${x.reason}`) : x.reasonLabel);
  return t('excl.technical', { who: t.src(summary.msp), list: here.map(x => `${x.name} (${word(x)})`).join(', ') });
}
function unmatchedLine(summary, t = EN()) {
  if (!summary || !summary.unmatched.length) return '';
  return t('excl.unmatched', { who: t.src(summary.msp), list: summary.unmatched.map(x => x.name).join(', ') });
}

module.exports = { SCHEMA, CHECKS, REASONS, REASON_WORDS, SUGGEST, MAX_ITEMS, MAX_NAME, MAX_NOTE, LINT_SHARE, keyOf, lineOf, newRecord, normalise, suggestions, candidates, statusOf, evidenceOf, apply, technicalLine, unmatchedLine };
