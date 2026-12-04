// Shared scoring rules for compliance evidence (0.9.0). These were first built in Liongard Compliance Reports
// (report/rollup.js and report/recency.js) and now live here, in the engine both apps share, so the Ops Portal and the
// reports give the same answer for the same data.
//
// Every rule can only make a result less certain, never raise it: pass → in part, pass/in part → no evidence, and the
// one exception (R5) moves a patch FAIL to IN PART because the engine can't see update age or severity. Each rule is a
// switch in GATES (all on by default). Compliance Reports turns them off when it freezes a snapshot (compute's
// `input.gates: false`) and applies its own, report-language copy of the same rules, so nothing is applied twice.
//
// Check rules (applyChecks), in this order:
//   recency   D4a  a check's age is the age of its evidence sources. 0-30 days current, 31-90 aging (labelled), over 90
//                  or never read is stale: if every source is stale the check is NO EVIDENCE · STALE; if only some are,
//                  the stale ones are set aside and a PASS is IN PART ("not every source is current"). Context-only
//                  sources (dark-web monitoring on an identity check) never set a check's age.
//             D4b  a backup PASS is IN PART ("job recency not verified") unless every job's last success is known and
//                  within 2 days; an older last success fails it.
//   zeroPopulation  R2  a pass over 0 evaluated items is no evidence (0 of 0), not a pass.
//   patchAge   R5  with no update age or severity, a patch FAIL is IN PART ("updates waiting; age and severity unknown").
//   coverage   R4  a check that couldn't read every in-scope item is never a plain pass (IN PART, with the unread count).
//   estate     R6  managed-only device checks never saw unmanaged endpoints: with the assets check showing some, a PASS is
//                  IN PART ("27 of 40 endpoints seen are not managed and were not checked").
// Control rules (controlStatus, markExpiry):
//   strictPopulation R1  under a framework's "all" rule (CE, PCI, E8 MFA) a pass whose own population shows a gap fails.
//   attestCap  R3  an attestation lasts 12 months from when it was recorded (or its own end date, if sooner); an accepted
//                  risk is capped the same way.
// Plus provenance (M5): every source behind a check is listed with its own age and role (evidence or population).
//
// Pure: the clock is passed in. Never raises a result.
'use strict';

const DAY = 864e5;
const GATES = Object.freeze({ recency: true, strictPopulation: true, zeroPopulation: true, attestCap: true, coverage: true, patchAge: true, estate: true });
const LIMITS = Object.freeze({ currentDays: 30, staleDays: 90 });
const FACT_DAYS = Object.freeze({ backup: 2 });
const ATTEST_MONTHS = 12;
// The same English sentences as Compliance Reports (src/main/report/i18n/en.json, src.rollup.* and src.recency.*).
const WHY = Object.freeze({
  noData: 'No data: the tool behind this control isn’t connected to Liongard or couldn’t be read',
  stale: 'No evidence: the data behind this control is over 90 days old, or the inspector has never produced data',
  zero: 'No evidence: Liongard had nothing to evaluate for this control (0 of 0)',
  checkStale: 'No evidence: the inspector behind this check has no data from the last 90 days (stale)',
  checkNever: 'No evidence: the inspector behind this check has never produced data',
  someStale: 'not every source is current',
  jobUnverified: 'job recency not verified',
  jobOld: 'backup job has not succeeded recently',
  coverage: noun => `not every ${noun} could be read`,
  patchAge: 'updates waiting; age and severity unknown',
  unmanaged: (n, of) => `${n} of ${of} endpoints seen are not managed and were not checked`,
  staleFix: 'Get the inspector reporting again in Liongard, then refresh',
});
// R6: device checks whose population is managed endpoints only, and the one that counts every endpoint seen.
const DEVICE_MANAGED = Object.freeze(['malware', 'edrAll', 'patch', 'hostFw', 'encrypt']);
const DEVICE_ALL = Object.freeze(['os']);
// D4a (FIX-A A6): capabilities that give other checks context but are not their evidence.
const CONTEXT_CAPS = Object.freeze(['awareness']);
const OWN_CONTEXT = Object.freeze({ training: 'awareness' });
// M5: systems that list accounts but hold no MFA attribute, and the endpoint tools whose data is the protection result.
const MFA_BLIND = /^(active directory|windows workstation|windows server|macos|linux)$/i;
const PROTECTION_ROLE = /EDR|MDR|Antivirus|Backup & protection/;
const AGENT_ROLE = 'Liongard agent';

const gatesOf = g => (g === false ? Object.fromEntries(Object.keys(GATES).map(k => [k, false])) : { ...GATES, ...(g || {}) });

// band(days) → 'current' | 'aging' | 'stale'. null days: the source never produced data, so stale.
function band(days, l = LIMITS) {
  if (days == null || !Number.isFinite(days)) return 'stale';
  return days <= l.currentDays ? 'current' : days <= l.staleDays ? 'aging' : 'stale';
}
const modifierOf = b => (b === 'aging' ? 'AGING' : b === 'stale' ? 'STALE' : null);
const isContext = (src, key) => (src.caps || []).some(c => CONTEXT_CAPS.includes(c) && OWN_CONTEXT[key] !== c);

// M5: is this source where the result was read from, or does it only list the population?
function roleOf(key, inspector, role = '') {
  if (key === 'mfa' || key === 'privMfa') return MFA_BLIND.test(String(inspector || '')) ? 'population' : 'evidence';
  if (key === 'malware') return PROTECTION_ROLE.test(role) || role === AGENT_ROLE ? 'evidence' : 'population';
  if (key === 'edrAll') return PROTECTION_ROLE.test(role) ? 'evidence' : 'population';
  return 'evidence';
}

// How many in-scope items a population couldn't read: in scope minus evaluated, or its own no-data count if larger.
function unreadItems(pop) {
  if (!pop) return 0;
  const gap = Number.isFinite(pop.inScope) && Number.isFinite(pop.evaluated) ? Math.max(0, pop.inScope - pop.evaluated) : 0;
  return Math.max(gap, Number.isFinite(pop.noData) ? Math.max(0, pop.noData) : 0);
}
function nounOf(unit) {
  const u = String(unit || '').toLowerCase();
  if (/endpoint|device|server|workstation/.test(u)) return 'device';
  if (/account/.test(u)) return 'account';
  if (/people|person|user/.test(u)) return 'person';
  if (/firewall/.test(u)) return 'firewall';
  if (/domain/.test(u)) return 'domain';
  if (/backup/.test(u)) return 'backup system';
  return 'item';
}
const pastWindow = pop => !!pop && Number.isFinite(pop.pastWindow) && pop.pastWindow > 0;
// R6: endpoints seen, managed and unmanaged, from the assets check (after recency). null when it has no current result.
function unmanagedOf(checks) {
  const a = checks.find(c => c && c.key === 'assets');
  if (!a || a.unread || a.status === 'none' || !a.pop) return null;
  const seen = a.pop.inScope, managed = a.pop.passing;
  if (!Number.isFinite(seen) || !Number.isFinite(managed) || seen <= 0) return null;
  return { seen, managed, unmanaged: Math.max(0, seen - managed) };
}
// D4b: the age in whole days of the oldest date (null when there are none or one can't be read).
function factAge(dates, pulledOn) {
  const list = (dates || []).map(d => (d && typeof d === 'object' ? d.at : d));
  const at = Date.parse(pulledOn);
  if (!list.length || !Number.isFinite(at)) return null;
  let oldest = 0;
  for (const d of list) { const t = typeof d === 'string' ? Date.parse(d) : NaN; if (!Number.isFinite(t)) return null; oldest = Math.max(oldest, Math.floor((at - t) / DAY)); }
  return oldest;
}

const lower = (c, to, reason, extra = {}) => {
  if (c.was == null) c.was = c.status;
  c.status = to;
  if (reason && !c.reasons.includes(reason)) c.reasons.push(reason);
  Object.assign(c, extra);
};

// applyChecks(checks, { pulledOn, gates, limits }): the rules above, in place, on compute()'s checks. Each check gains
// `reasons` (why a rule changed or qualified it), `band`/`modifier` (evidence age), `was` (its status before a rule
// changed it) and, where the rules say, `unreadItems`, `estate`, `staleSource`, `zeroPop`.
function applyChecks(checks, { pulledOn = null, gates = GATES, limits = LIMITS } = {}) {
  const g = gatesOf(gates);
  for (const c of checks) {
    c.reasons = c.reasons || [];
    // ---- D4a: source recency ----
    const rows = (c.sources && c.sources.items) || [];
    const ev = rows.filter(r => !isContext(r, c.key));
    if (ev.length) {
      const fresh = ev.filter(r => band(r.days, limits) !== 'stale'), stale = ev.filter(r => band(r.days, limits) === 'stale');
      const used = fresh.length ? fresh : ev;
      const aged = used.map(r => r.days).filter(d => d != null && Number.isFinite(d));
      const days = used.some(r => r.days == null) && !fresh.length ? null : aged.length ? Math.max(...aged) : null;
      for (const r of rows) { r.used = used.includes(r); r.stale = stale.includes(r); r.context = !ev.includes(r); }
      c.sources.days = days;
      c.sources.ageSource = (used.find(r => r.days === days) || used[0] || {}).inspector || null;
      c.band = band(days, limits);
      if (g.recency && c.band === 'stale' && !c.unread) {
        const never = days == null;
        lower(c, 'none', never ? WHY.checkNever : WHY.checkStale, { unread: true, staleSource: true });
        const src = used.find(r => r.days === days) || used[0] || {};
        c.noEvidence = { cause: never ? 'inspectorNever' : 'inspectorStale', inspectors: [...new Set(used.map(r => r.inspector))],
          since: src.lastGood || null, text: never ? `${src.inspector || 'The inspector behind this check'} has never produced data`
            : `${src.inspector || 'The inspector behind this check'} hasn’t reported since ${src.lastGood ? String(src.lastGood).slice(0, 10) : `${days} days before the pull`}`,
          fix: WHY.staleFix };
      } else if (g.recency && stale.length && fresh.length && !c.unread && c.status === 'pass') lower(c, 'partial', WHY.someStale);
    } else c.band = c.sources ? band(c.sources.days, limits) : 'unknown';
    c.modifier = modifierOf(c.band);
    // ---- D4b: backup job recency ----
    if (g.recency && c.key === 'backup' && !c.unread && (c.status === 'pass' || c.status === 'partial')) {
      const age = factAge(c.lastSuccess, pulledOn);
      if (age != null && age > FACT_DAYS.backup) lower(c, 'fail', WHY.jobOld);
      else if (age == null && c.status === 'pass') lower(c, 'partial', WHY.jobUnverified);
    }
  }
  // ---- R2: 0 of 0 is no evidence ----
  if (g.zeroPopulation) for (const c of checks) {
    if (c.status === 'pass' && !c.unread && c.pop && c.pop.evaluated === 0) {
      lower(c, 'none', WHY.zero, { zeroPop: true });
      c.noEvidence = c.noEvidence || { cause: 'zeroPopulation', inspectors: [], text: 'Liongard had nothing to evaluate for this (0 of 0)', fix: c.fix || '' };
    }
  }
  // ---- R5: patch results without an age signal ----
  if (g.patchAge) for (const c of checks) {
    if (c.key !== 'patch' || c.unread || !['fail', 'partial'].includes(c.status) || pastWindow(c.pop)) continue;
    if (c.status === 'fail') lower(c, 'partial', WHY.patchAge, { patchCap: true });
    else if (!c.reasons.includes(WHY.patchAge)) c.reasons.push(WHY.patchAge);
  }
  // ---- R4: unread in-scope items ----
  if (g.coverage) for (const c of checks) {
    if (c.unread || c.status === 'none') continue;
    const n = unreadItems(c.pop);
    if (!n) continue;
    c.unreadItems = n;
    if (c.status === 'pass') lower(c, 'partial', WHY.coverage(nounOf(c.pop && c.pop.unit)), { coverageCap: true });
  }
  // ---- R6: the unmanaged estate ----
  if (g.estate) {
    const est = unmanagedOf(checks);
    if (est) for (const c of checks) {
      if (!DEVICE_MANAGED.includes(c.key) && !DEVICE_ALL.includes(c.key)) continue;
      const evaluated = c.pop && Number.isFinite(c.pop.evaluated) && !c.unread && c.status !== 'none' ? c.pop.evaluated : 0;
      c.estate = { seen: est.seen, managed: est.managed, unmanaged: est.unmanaged, evaluated, notChecked: Math.max(0, est.seen - evaluated) };
      if (!DEVICE_MANAGED.includes(c.key) || !est.unmanaged || c.unread || c.status === 'none') continue;
      const text = WHY.unmanaged(est.unmanaged, est.seen);
      if (c.status === 'pass') lower(c, 'partial', text, { estateCap: true });
      else if (!c.reasons.includes(text)) c.reasons.push(text);
    }
  }
  // A check a rule changed explains itself in the page's own words ("In part because …").
  for (const c of checks) if (c.was != null && c.status === 'partial' && c.reasons.length) c.reason = { code: 'rule', n: null, text: c.reasons[c.reasons.length - 1], fix: c.fix || '' };
  return checks;
}

// R1: a control's view of one check under a framework's strict ("all") keys: a partial, or a pass with a gap in what
// was read, fails it; a pass capped only because some items couldn't be read stays in part (unknown is not a failure).
function strictStatus(c, strict, gates = GATES) {
  const g = gatesOf(gates);
  const v = c.unread ? 'none' : c.status;
  if (!strict) return v;
  const popGap = g.strictPopulation && c.pop && c.pop.evaluated > 0 && c.pop.passing < c.pop.evaluated;
  if (c.coverageCap) return popGap ? 'fail' : v;
  if (v === 'partial' || (v === 'pass' && popGap)) return 'fail';
  return v;
}

// R3: when a mark stops counting (time value; Infinity = never). An unreadable `until` is ignored.
function plusMonths(iso, months) { const t = Date.parse(iso); if (!Number.isFinite(t)) return NaN; const d = new Date(t); d.setUTCMonth(d.getUTCMonth() + months); return d.getTime(); }
function markExpiry(mk, gates = GATES) {
  const g = gatesOf(gates);
  const until = mk && mk.until ? Date.parse(mk.until) : NaN;
  let end = Number.isFinite(until) ? until : Infinity;
  if (!mk) return end;
  if (g.attestCap && (mk.state === 'attested' || mk.state === 'recorded')) { const cap = mk.at ? plusMonths(mk.at, ATTEST_MONTHS) : NaN; end = Math.min(end, Number.isFinite(cap) ? cap : -Infinity); }
  if (g.attestCap && mk.state === 'exception' && mk.at) { const cap = plusMonths(mk.at, ATTEST_MONTHS); if (Number.isFinite(cap)) end = Math.min(end, cap); }
  return end;
}

module.exports = { GATES, LIMITS, FACT_DAYS, ATTEST_MONTHS, WHY, DEVICE_MANAGED, DEVICE_ALL, CONTEXT_CAPS, gatesOf, band, modifierOf, roleOf, isContext,
  unreadItems, nounOf, pastWindow, unmanagedOf, factAge, applyChecks, strictStatus, markExpiry };
