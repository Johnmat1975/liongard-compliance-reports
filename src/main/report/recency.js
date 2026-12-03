// Recency (WP6, spec D4): two separate rules, applied to a snapshot's checks before they are rolled up.
//
// (a) Source recency. A check's evidence age is the age of the oldest inspector feeding it at pull time (the vendored
//     engine's `c.sources.days`, kept in the snapshot). Bands, with one global setting (printed in the Compliance basis):
//       0 to 30 days       current  scored as normal
//       31 to 90 days      aging    scored, labelled AGING
//       over 90, or never  stale    the check becomes `unread`: NO EVIDENCE · STALE, never a pass (GR-2)
//     A check with no source rows at all (inspector health couldn't be read, or the check has no inspector, like the
//     inspector-freshness check itself) has band `unknown`: its result stands, and the basis says the age is unknown.
//
// (b) Fact recency. Inside current data, a job whose own last-success date is too old is a FAIL (the brief's Veeam
//     case: "Success" with a 2019 last run). The vendored backup check only catches that when a metric's name reads
//     as a failure (engine/panels/compliance.js:221-224). Liongard's documentation (checked with the read-only
//     lg-readme tools in WP6) names no backup "last success" metric or dataprint field, and the snapshot keeps no
//     metric values. So a backup check that passes is capped at IN PART with the reason "job recency not verified",
//     unless the check carries `lastSuccess` dates (no collector writes them in v0.1; see docs/build/wp6.md) that are
//     all within 2 days of the pull. A date older than that fails the check.
//
// FIX-A A6: a check's age comes from its EVIDENCE sources only. The vendored engine picks a check's sources by
// capability, and some inspectors carry a capability only as context: Dark Web Monitoring is tagged identity and
// awareness, so a 32-day-old dark-web scan aged the MFA, admin MFA and leavers checks to AGING, and at 91 days it would
// have turned a fresh MFA FAIL into NO EVIDENCE. evidenceSources() rebuilds the check's source rows from the snapshot's
// per-launchpoint `sources` (inspector name, caps, ageDays) matched to the check's `sources.tools`, and leaves out the
// context-only ones (any source carrying a CONTEXT_CAPS capability, unless the check is about that capability itself).
// `ageSource` names the inspector the age comes from. When the rows can't be rebuilt exactly (the engine keeps at most
// 4 tool names, or the counts disagree), the check keeps the engine's age (`ageBasis: 'check'`): never younger than
// the engine says, so GR-2 is unchanged.
//
// Live fixes (L1, 1 Dec 2026). On live data the engine's 4-name tool list meant the rebuild never ran, and one 263-day-old
// printer inspector turned six current endpoint checks into NO EVIDENCE. Now (with a patched engine, see
// engine/PATCHES.md) each check names the launchpoints that contributed rows to its population (`sources.lpIds`) and
// its capability's other launchpoints (`sources.notUsed`), so:
//   - the age comes only from contributing sources (matched by lpId; older snapshots fall back to tool names);
//   - a stale source that contributed nothing is a disclosure line ("Managed Printer last read 263 days ago, not
//     used"), never the check's age;
//   - with some contributors current and some stale, the age comes from the current ones and the stale ones are
//     disclosed: a PASS is downgraded to IN PART ("not every source is current"), a FAIL found in that data stays a
//     FAIL. Only when every contributor is stale does the check become NO EVIDENCE · STALE;
//   - `noEvidence` says why, by cause: the inspector hasn't reported since <date>, or has never produced data.
// bandOfSources() is the one rule; ipc/run.js (screen S5) bands its areas by the same checks, so Collect and the report
// agree. usedFrom() gives the provenance start date from the sources actually used.
//
// Must-fix M5 (2 Dec 2026 review, provenance): one `ageSource` per check named the OLDEST contributor, which read as
// THE source ("MFA: Active Directory last read 6 days ago" while every MFA gap came from Microsoft 365 and Duo). Each
// check now lists EVERY contributing launchpoint (`sources.items`), each with its own as-of date, its Liongard system
// and launchpoint IDs, and its role: 'evidence' (the result was read from it) or 'population' (it only listed the
// devices or accounts). The age rule above is unchanged.
//
// Pure: the clock is the snapshot's pulledOn (the evidence date), passed in. No argument-less Date (AC-25).
const { profileOf } = require('../engine/stack-catalog');

const DAY = 864e5;

// One global setting (spec D4a). `currentDays`: the newest data may be up to this old and still be current.
// `staleDays`: older than this is stale. Between the two is AGING.
const LIMITS = Object.freeze({ currentDays: 30, staleDays: 90 });
// Fact recency (spec D4b): a backup job's last success must be within this many days of the pull.
const FACT_DAYS = Object.freeze({ backup: 2 });

// FIX-A A6: capabilities that give context to other checks but are not their evidence, and the checks that are about
// that capability themselves (where the source IS the evidence).
const CONTEXT_CAPS = Object.freeze(['awareness']);
const OWN_CONTEXT = Object.freeze({ training: 'awareness' });
const isContext = (src, checkKey) => (src.caps || []).some(c => CONTEXT_CAPS.includes(c) && OWN_CONTEXT[checkKey] !== c);
// Is this snapshot source evidence for a capability? (screen S5 bands capabilities the same way, ipc/run.js coverageOf)
const evidenceFor = (src, capId) => (src.caps || []).includes(capId) && (CONTEXT_CAPS.includes(capId) || !(src.caps || []).some(c => CONTEXT_CAPS.includes(c)));

// The oldest source of a list (the one the age comes from): the largest ageDays, or one that never produced data.
function oldestOf(rows) {
  const never = rows.find(r => r.ageDays == null || !Number.isFinite(r.ageDays));
  const aged = rows.filter(r => Number.isFinite(r.ageDays));
  if (!aged.length) return never ? { days: null, source: never.inspector || null } : { days: null, source: null };
  const top = aged.reduce((a, b) => (b.ageDays > a.ageDays ? b : a));
  return { days: top.ageDays, source: top.inspector || null };
}

// L1: the one banding rule for a set of evidence sources. Stale (or never-read) sources are set aside when at least one
// source is not stale: the age is the oldest of the others. Returns { band, days, ageSource, used, stale }.
function bandOfSources(rows, limits = LIMITS) {
  const l = limitsOf(limits);
  const list = (rows || []).filter(Boolean);
  if (!list.length) return { band: 'unknown', days: null, ageSource: null, used: [], stale: [] };
  const isStale = r => band(r.ageDays, l) === 'stale';
  const fresh = list.filter(r => !isStale(r)), stale = list.filter(isStale);
  const used = fresh.length ? fresh : list;
  const { days, source } = oldestOf(used);
  return { band: band(days, l), days, ageSource: source, used, stale: fresh.length ? stale : [] };
}

// A disclosure line for a source left out of a check's age.
const ago = d => (d == null ? 'has never produced data' : `last read ${d} day${d === 1 ? '' : 's'} ago`);
// Count-only and safe for the client edition: the inspector TYPE, never the launchpoint's name (which can carry hostnames).
const disclosure = (s, used) => ({ lpId: s.lpId, inspector: s.inspector || '', days: s.ageDays ?? null, lastGood: s.lastGood || null,
  used, text: `${s.inspector || 'An inspector'} ${ago(s.ageDays ?? null)}, ${used ? 'so results from it may be out of date' : 'not used'}` });

// evidenceSources(check, sources, limits?) → { days, tools, of, excluded, ageSource, stale, disclosures, mixed } | null
// (null: keep the engine's age).
function evidenceSources(check, sources, limits = LIMITS) {
  if (!check || !check.sources || !Array.isArray(sources) || !sources.length) return null;
  const live = sources.filter(s => s && s.enabled !== false && s.health !== 'Inactive');
  const lpIds = Array.isArray(check.sources.lpIds) ? check.sources.lpIds : null;
  let rows;
  if (lpIds) {                                                      // L1: exactly the contributing launchpoints
    rows = live.filter(s => lpIds.includes(s.lpId));
    const names = new Set(rows.map(s => s.inspector)), tools = new Set(Array.isArray(check.sources.tools) ? check.sources.tools : []);
    // Integrity: the snapshot must name every launchpoint and tool the engine counted, or the engine's age stands.
    if (rows.length !== lpIds.length || rows.length !== check.sources.of || names.size !== tools.size || [...names].some(n => !tools.has(n))) return null;
  } else {                                                            // a snapshot from before L1: match by tool names
    const tools = Array.isArray(check.sources.tools) ? check.sources.tools : [];
    rows = live.filter(s => tools.includes(s.inspector));
    if (rows.length !== check.sources.of) return null;              // can't rebuild the engine's rows exactly
  }
  if (!rows.length) return null;
  const context = rows.filter(s => isContext(s, check.key));
  const evidence = rows.filter(s => !isContext(s, check.key));
  if (!evidence.length) return null;                                   // only context sources: keep the engine's age
  const b = bandOfSources(evidence, limits);
  const notUsed = Array.isArray(check.sources.notUsed) ? live.filter(s => check.sources.notUsed.includes(s.lpId) && band(s.ageDays, limits) === 'stale') : [];
  return { days: b.days, tools: [...new Set(b.used.map(s => s.inspector))], of: b.used.length, excluded: [...new Set(context.map(s => s.inspector))], ageSource: b.ageSource,
    stale: b.stale.map(s => s.inspector), mixed: b.stale.length > 0, lpIds: b.used.map(s => s.lpId),
    staleLpIds: b.stale.map(s => s.lpId), contextLpIds: context.map(s => s.lpId),   // M5
    disclosures: [...b.stale.map(s => disclosure(s, true)), ...notUsed.map(s => disclosure(s, false))] };
}

// ---------- M5: every contributing source, with its role ----------
// Systems that hold accounts but no MFA attribute (engine/panels/identity.js MFA_BLIND, same list): for an MFA check
// they only list the people.
const MFA_BLIND = /^(active directory|windows workstation|windows server|macos|linux)$/i;
// Endpoint protection products and the Liongard agent (Windows Security Center, Defender state): engine/panels/
// coverage.js CATS 'edr' and 'agent'. Other device tools (RMM, backup-only, app control) only make a device "managed".
const PROTECTION_ROLE = /EDR|MDR|Antivirus|Backup & protection/;
const AGENT_ROLE = 'Liongard agent';
// roleOf(checkKey, inspector) → 'evidence' | 'population'
function roleOf(checkKey, inspector) {
  const role = profileOf(inspector).role || '';
  if (checkKey === 'mfa' || checkKey === 'privMfa') return MFA_BLIND.test(String(inspector || '')) ? 'population' : 'evidence';
  if (checkKey === 'malware') return PROTECTION_ROLE.test(role) || role === AGENT_ROLE ? 'evidence' : 'population';
  if (checkKey === 'edrAll') return PROTECTION_ROLE.test(role) ? 'evidence' : 'population';
  return 'evidence';
}
// sourceItems(check, sources, { staleLpIds }) → [{ name, inspector, systemId, lpId, asOf, days, role, used, stale }]
// Every launchpoint that contributed to the check: by `sources.lpIds` (L1), else (older snapshots) every live source
// whose inspector the check names. `staleLpIds`: contributors set aside from the age (used: false); `contextLpIds`:
// context-only contributors (FIX-A A6, e.g. dark-web monitoring on an identity check): role 'context', never the age.
function sourceItems(check, sources, { staleLpIds = [], contextLpIds = [] } = {}) {
  if (!check || !check.sources || !Array.isArray(sources)) return [];
  const live = sources.filter(s => s && s.enabled !== false && s.health !== 'Inactive');
  const lpIds = Array.isArray(check.sources.lpIds) ? check.sources.lpIds : null;
  const tools = Array.isArray(check.sources.tools) ? check.sources.tools : [];
  const rows = lpIds ? live.filter(s => lpIds.includes(s.lpId)) : live.filter(s => tools.includes(s.inspector));
  const rank = r => (r === 'evidence' ? 0 : r === 'population' ? 1 : 2);
  return rows.map(s => {
    const stale = staleLpIds.includes(s.lpId);
    return { name: s.name || '', inspector: s.inspector || '', systemId: s.systemId ?? null, lpId: s.lpId ?? null,
      asOf: s.lastGood || null, days: Number.isFinite(s.ageDays) ? s.ageDays : null,
      role: contextLpIds.includes(s.lpId) ? 'context' : roleOf(check.key, s.inspector), used: !stale && !contextLpIds.includes(s.lpId), stale };
  }).sort((a, b) => rank(a.role) - rank(b.role) || a.inspector.localeCompare(b.inspector) || (a.lpId ?? 0) - (b.lpId ?? 0));
}

// L1(h): the provenance start: the oldest source actually used by any check (after apply()), as whole days, or null.
function usedDays(effective) {
  const d = (effective || []).filter(c => c && c.sources && !c.staleSource && Number.isFinite(c.sources.days)).map(c => c.sources.days);
  return d.length ? Math.max(...d) : null;
}

// i18n: en.json "src.recency.*" (printed in the report language by translator.src).
const EN = require('./i18n').EN;
const REASONS = Object.freeze({
  stale: EN()('src.recency.stale'),
  someStale: EN()('src.recency.someStale'),
  never: EN()('src.recency.never'),
  jobUnverified: EN()('src.recency.jobUnverified'),
  jobOld: EN()('src.recency.jobOld'),
});

// Limits from settings, checked; anything odd falls back to the defaults (a bad setting must not hide staleness).
function limitsOf(input) {
  const v = input || {};
  const cur = Number.isInteger(v.currentDays) && v.currentDays >= 1 ? v.currentDays : LIMITS.currentDays;
  const stale = Number.isInteger(v.staleDays) && v.staleDays >= cur ? v.staleDays : Math.max(cur, LIMITS.staleDays);
  return { currentDays: cur, staleDays: stale };
}

// band(days, limits) → 'current' | 'aging' | 'stale'. `days` null means the source never produced data: stale.
function band(days, limits = LIMITS) {
  const l = limitsOf(limits);
  if (days == null || !Number.isFinite(days)) return 'stale';
  if (days <= l.currentDays) return 'current';
  if (days <= l.staleDays) return 'aging';
  return 'stale';
}

// The band of one snapshot check, from its `sources` ({ tools, days, stale, of } | null).
function checkBand(check, limits = LIMITS) {
  if (!check || !check.sources) return 'unknown';
  return band(check.sources.days, limits);
}

// Printed modifier for a band: AGING or STALE, else null.
const modifierOf = b => b === 'aging' ? 'AGING' : b === 'stale' ? 'STALE' : null;

// factAge(dates, pulledOn) → the age in whole days of the OLDEST date in the list (null when the list is empty or
// any date can't be read: an unreadable date is not proof of a recent success).
function factAge(dates, pulledOn) {
  const list = (dates || []).map(d => (d && typeof d === 'object' ? d.at : d));
  if (!list.length) return null;
  const at = Date.parse(pulledOn);
  if (!Number.isFinite(at)) return null;
  let oldest = 0;
  for (const d of list) {
    const t = typeof d === 'string' ? Date.parse(d) : NaN;
    if (!Number.isFinite(t)) return null;
    oldest = Math.max(oldest, Math.floor((at - t) / DAY));
  }
  return oldest;
}

// apply(checks, { pulledOn, limits, sourceGate, factGate, sources }) → new check objects (inputs untouched), each with:
//   band ('current'|'aging'|'stale'|'unknown'), modifier ('AGING'|'STALE'|null), reasons [string],
//   staleSource (true when rule (a) turned it into No evidence), and, when a gate changed it, `was` (the status before).
//   FIX-A A6, with `sources` (the snapshot's): `sources` rebuilt from evidence sources only (`excluded` lists the
//   context-only inspectors left out), `ageSource` (the inspector the age comes from, or null) and `ageBasis`
//   ('evidence' when rebuilt, 'check' when the engine's own age was kept).
// With both gates off this only adds the labels: status and unread are exactly the snapshot's (parity, AC-10).
function apply(checks, { pulledOn, limits = LIMITS, sourceGate = true, factGate = true, sources = null } = {}) {
  const l = limitsOf(limits);
  return (checks || []).map(c0 => {
    const c = { ...c0, reasons: [...(c0.reasons || [])], staleSource: false, ageSource: null, ageBasis: c0.sources ? 'check' : null, disclosures: [] };
    const ev = evidenceSources(c0, sources, l);
    if (ev) {
      c.sources = { ...c0.sources, days: ev.days, tools: ev.tools, of: ev.of, excluded: ev.excluded, lpIds: ev.lpIds || c0.sources.lpIds, staleTools: ev.stale };
      c.ageSource = ev.ageSource;
      c.ageBasis = 'evidence';
      c.disclosures = ev.disclosures;
    } else if (c0.sources && Array.isArray(sources)) {
      // The engine's age stands; name the inspector it most likely came from (the matching source that old).
      const hit = sources.find(s => s && (c0.sources.tools || []).includes(s.inspector) && (s.ageDays ?? null) === (c0.sources.days ?? null));
      c.ageSource = hit ? hit.inspector : null;
    }
    // M5: every contributing source, each with its own as-of date and role (stale ones set aside are marked unused).
    if (c.sources && Array.isArray(sources)) {
      c.sources = { ...c.sources, items: sourceItems(c0, sources, { staleLpIds: ev ? ev.staleLpIds : [], contextLpIds: ev ? ev.contextLpIds : [] }) };
      // M5: the age line must not read as THE source. `ageRole` is the role of the source the age comes from (MFA:
      // Active Directory is 'population', it only lists the accounts); `evidenceFrom` names the used sources the
      // result was read from (Microsoft 365, Duo), so a renderer prints those, never the population source, as the
      // evidence. The age itself is unchanged (oldest used contributor: never younger than the data, GR-2).
      const items = c.sources.items;
      const ageItem = items.find(i => i.used && i.inspector === c.ageSource);
      c.ageRole = ageItem ? ageItem.role : null;
      c.evidenceFrom = [...new Set(items.filter(i => i.used && i.role === 'evidence').map(i => i.inspector))];
    }
    c.band = checkBand(c, l);
    c.modifier = modifierOf(c.band);
    // (a) An old (or never-run) source proves nothing either way: No evidence, never a pass.
    if (sourceGate && c.band === 'stale' && !c.unread) {
      c.was = c.status;
      c.status = 'none';
      c.unread = true;
      c.staleSource = true;
      const never = c.sources && c.sources.days == null;
      c.reasons.push(never ? REASONS.never : REASONS.stale);
      // L1(g): the cause, for the report's copy: "<inspector> hasn't reported since <date>" / "has never produced data".
      if (!c0.noEvidence || c0.status !== 'none') {
        const src = Array.isArray(sources) ? sources.find(s => s && s.inspector === c.ageSource && (s.ageDays ?? null) === (c.sources ? c.sources.days ?? null : null)) : null;
        const since = src && src.lastGood ? String(src.lastGood) : null;
        c.noEvidence = { cause: never ? 'inspectorNever' : 'inspectorStale', inspectors: c.ageSource ? [c.ageSource] : [], since,
          text: never ? EN()('src.recency.neverProduced', { source: c.ageSource || EN()('src.recency.theInspector') }) : EN()('src.recency.notSince', { source: c.ageSource || EN()('src.recency.theInspector'), since: since ? since.slice(0, 10) : EN()('src.recency.daysBefore', { days: c.sources.days }) }),
          fix: EN()('src.recency.fix') };
      }
    }
    // L1(e): some contributing sources current, some stale. The stale ones are disclosed; a PASS can't stand on them
    // (IN PART), a FAIL found in the current data stays a FAIL.
    if (sourceGate && ev && ev.mixed && !c.unread && c.status === 'pass') {
      c.was = c.status;
      c.status = 'partial';
      c.reasons.push(REASONS.someStale);
    }
    // M5 remainder (2 Dec re-check): the printed "Evidence age" source prefers a source the result was read from
    // (role 'evidence'). When an evidence source is exactly as old as the age, it is named instead of the population
    // source (same number, so GR-2 is unchanged). Only when a population source is strictly older does it stay the age
    // source, and then `ageSource` says so in words ("Active Directory (lists the population only; results read from
    // Microsoft 365, Duo)"). `ageInspector` keeps the bare inspector name. A stale/unread check is left as it was (its
    // NO EVIDENCE text names the inspector that stopped reporting).
    c.ageInspector = c.ageSource;
    if (!c.unread && c.ageRole === 'population' && c.sources && Array.isArray(c.sources.items)) {
      const same = c.sources.items.find(i => i.used && i.role === 'evidence' && i.days === (c.sources.days ?? null));
      if (same) { c.ageSource = same.inspector; c.ageInspector = same.inspector; c.ageRole = 'evidence'; }
      else {
        c.ageSource = (c.evidenceFrom || []).length
          ? EN()('src.recency.populationSource', { source: c.ageInspector, from: c.evidenceFrom.join(', ') })
          : EN()('src.recency.populationOnly', { source: c.ageInspector });
      }
    }
    // (b) Backup jobs: a pass needs proof the jobs themselves succeeded recently.
    //     An old last success fails a pass or a partial; no date at all caps a pass at IN PART.
    if (factGate && c.key === 'backup' && !c.unread && (c.status === 'pass' || c.status === 'partial')) {
      const age = factAge(c.lastSuccess, pulledOn);
      if (age != null && age > FACT_DAYS.backup) { c.was = c.status; c.status = 'fail'; c.reasons.push(REASONS.jobOld); }
      else if (age == null && c.status === 'pass') { c.was = c.status; c.status = 'partial'; c.reasons.push(REASONS.jobUnverified); }
    }
    return c;
  });
}

module.exports = { LIMITS, FACT_DAYS, REASONS, DAY, CONTEXT_CAPS, limitsOf, band, checkBand, modifierOf, factAge, apply, evidenceSources, evidenceFor, isContext, bandOfSources, usedDays,
  roleOf, sourceItems, MFA_BLIND };
