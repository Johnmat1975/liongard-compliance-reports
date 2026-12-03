// Roll-up (WP6, spec D2, D3, D4): a snapshot's checks → each framework pack's controls, with counts.
//
// This is engine/panels/compliance.js:280-325 ported rule for rule, outside the frozen vendored folder (D1), so it can
// read data-only packs (D6) instead of the engine's hard-coded catalogues, and add the recency gate (D4):
//   - Check results come only from the vendored compute(), as frozen in the snapshot (D2). Nothing here invents a
//     check result; the gates below can only lower one (pass → in part / fail / no evidence), never raise it, except
//     R5 (patchAge, L17), which moves a patch FAIL with no age signal to IN PART (never to a pass).
//   - Worst of: any mapped check failing fails the control; a partial check, a check with no data, or a control
//     Liongard tests only in part makes it "partial" or "inpart" (IN PART, never a plain pass); no data at all is
//     "na" with a reason (NO EVIDENCE). Attest-rated controls wait for the MSP ("awaiting"); not_assessed are "na".
//   - STRICT "all" rules (pack.strict: CE, CE+, PCI, E8 MFA): a partial MFA check fails the control.
//   - MSP marks never change a Liongard result (GR-1, GR-3): an attestation only fills a control Liongard has no
//     result for, and never counts as a pass; an accepted risk keeps the failure (status "risk", counted in `fail`).
//
// Additions over the vendored roll-up, each one a switch in `gates` (all on by default) and each logged in
// src/main/packs/CHANGELOG.md ("Roll-up rules"), so the parity test (AC-10) can allow exactly these and nothing else:
//   recency          D4 (report/recency.js): a source over 90 days old (or never run) makes its checks No evidence ·
//                    STALE; 31-90 days labels them AGING; a passing backup check is capped at IN PART
//                    ("job recency not verified") unless its jobs' last success is known and within 2 days.
//   strictPopulation R1: under a STRICT rule, a check the engine passes while its own population shows a gap is a
//                    fail. The engine passes "MFA for all users" at 98%, and 46 of 47 rounds to 98% (AC-09).
//   zeroPopulation   R2: a pass over a population of 0 evaluated is no evidence, not a pass (GR-2: "0 of 0").
//   attestCap        R3: an attestation expires 12 months after it was recorded (or at its own `until`, if sooner),
//                    measured from the report clock `now`, not the pull date (GR-3). The engine only reads `until`.
//                    FIX-A A5: an accepted risk is capped the same way, 12 months after it was accepted.
//   coverage         R4 (live fix L3, owner decision Q5): a check whose population read fewer items than were in scope
//                    (evaluated < inScope, or the engine's own no-data count) is never a plain pass: a PASS becomes IN
//                    PART with the reason "not every <device> could be read". A FAIL or IN PART keeps its status; every
//                    such check carries `unreadItems` so the report prints the unread count beside the result.
//   patchAge         R5 (live should-fix L17, cybersecurity-specialist F4): the engine's patch check has no update age or
//                    severity, so no framework window (CE 14 days, E8 and PCI one month) can be applied. A patch FAIL is
//                    IN PART with the reason "updates waiting; age and severity unknown" unless the check's population
//                    carries an age signal (`pop.pastWindow` > 0: endpoints with an update older than the window), and
//                    every non-pass patch result carries that reason. This is the one rule that can move a FAIL to IN
//                    PART; it never makes a pass, and it never touches a NO EVIDENCE.
//   estate           R6 (must-fix M4, 2 Dec 2026 review): the managed-only device checks (malware, edrAll, patch,
//                    hostFw, encrypt) count managed endpoints only. When the assets check has a result and shows
//                    endpoints seen with no management, those endpoints were never checked, so a PASS on the managed
//                    ones is IN PART ("27 of 40 endpoints seen are not managed and were not checked", code
//                    unmanagedDevices). Every device check, os included, carries the in-scope population (`estate`:
//                    seen, managed, unmanaged, evaluated, notChecked) for the report. Never raises a result.
//
// Marks use the vendored keys so the same marks give the same answer in both apps:
//   `c:<pack.key>:<controlId>` → { state: 'attested'|'recorded'|'exception', at, until?, ... }
//   `q:<policyKey>`            → { state: 'yes'|'partly'|'no' } (governance questions, for the `policy` counts)
//
// Pure: the clock is passed in (`now`, default the snapshot's pulledOn). No argument-less Date (AC-25).
const RECENCY = require('./recency');

const DAY = 864e5;
// Statuses that count as "evidenced" (Liongard has a result), and how they read (vendored CW keys).
const EVIDENCED = new Set(['pass', 'partial', 'inpart', 'fail', 'risk']);
const GATES = Object.freeze({ recency: true, strictPopulation: true, zeroPopulation: true, attestCap: true, coverage: true, patchAge: true, estate: true });
// i18n: the English sentences are en.json "src.rollup.*" (the renderer prints them in the report language through
// translator.src); the roll-up itself always writes English, so its goldens and the engine parity are unchanged.
const EN = require('./i18n').EN;
const WHY = Object.freeze({
  // Vendored wording (compliance.js:294), kept byte-for-byte for parity.
  noData: EN()('src.rollup.noData'),
  stale: EN()('src.rollup.stale'),
  assessor: EN()('src.rollup.assessor'),
  zero: EN()('src.rollup.zero'),
  // R4 (L3): the PM's wording, with the population's own noun.
  coverage: noun => EN()('src.rollup.coverage', { noun }),
  // R5 (L17): the cyber specialist's wording.
  patchAge: EN()('src.rollup.patchAge'),
  // R6 (M4): the in-scope endpoints the managed-only device checks never saw.
  unmanaged: (n, of) => EN()('src.rollup.unmanaged', { n, of }),
});
// R6 (M4): device checks whose population is managed endpoints only, and the one whose population is every endpoint seen.
const DEVICE_MANAGED = Object.freeze(['malware', 'edrAll', 'patch', 'hostFw', 'encrypt']);
const DEVICE_ALL = Object.freeze(['os']);
const ATTEST_MONTHS = 12;

// The controls' check keys: a legacy row's `checks`, or a new row's `lccs` expanded through the common controls.
// Governance LCCs have no checks (they are answered once per client, never a technical pass).
function checksOfRow(row, commonIndex) {
  if (Array.isArray(row.checks)) return row.checks;
  const out = [];
  for (const id of row.lccs || []) {
    const lcc = commonIndex && commonIndex.byId.get(id);
    for (const k of (lcc && lcc.checks) || []) if (!out.includes(k)) out.push(k);
  }
  return out;
}

// 12 calendar months after an ISO date (UTC), as a time value; NaN when the date can't be read.
function plusMonths(iso, months) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return NaN;
  const d = new Date(t);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.getTime();
}

// When a mark stops counting (time value; Infinity = never). An unreadable `until` is ignored, as the engine does.
function expiryOf(mk, gates) {
  const until = mk.until ? Date.parse(mk.until) : NaN;
  let end = Number.isFinite(until) ? until : Infinity;
  // R3: an attestation lasts at most 12 months from when it was recorded; with no readable record date it has expired.
  if (gates.attestCap && (mk.state === 'attested' || mk.state === 'recorded')) {
    const cap = mk.at ? plusMonths(mk.at, ATTEST_MONTHS) : NaN;
    end = Math.min(end, Number.isFinite(cap) ? cap : -Infinity);
  }
  // FIX-A A5: an accepted risk has the same 12-month horizon from when it was accepted, whatever its `until` says (a
  // register written before the edit rule existed can hold a later date). With no readable `at`, its own `until` stands.
  if (gates.attestCap && mk.state === 'exception' && mk.at) {
    const cap = plusMonths(mk.at, ATTEST_MONTHS);
    if (Number.isFinite(cap)) end = Math.min(end, cap);
  }
  return end;
}

// The checks as the roll-up sees them: the snapshot's checks with the recency gate (D4) and R2 applied. Every
// framework reads this one list, so a check has the same status wherever it is cited (AC-11).
function effectiveChecks(snapshot, { gates, limits }) {
  const checks = RECENCY.apply(snapshot.checks || [], {
    pulledOn: snapshot.pulledOn, limits, sourceGate: gates.recency, factGate: gates.recency,
    sources: gates.recency ? snapshot.sources || null : null,   // FIX-A A6: age from evidence sources only
  });
  if (gates.zeroPopulation) for (const c of checks) {
    if (c.status === 'pass' && !c.unread && c.pop && c.pop.evaluated === 0) {
      c.was = c.was || c.status;
      c.status = 'none';
      c.zeroPop = true;
      c.reasons.push(WHY.zero);
    }
  }
  // R5 (L17): patch results without an age signal are capped at IN PART (FAIL → partial), with the reason.
  if (gates.patchAge) for (const c of checks) {
    if (c.key !== 'patch' || c.unread || !['fail', 'partial'].includes(c.status) || pastWindow(c.pop)) continue;
    if (c.status === 'fail') { c.was = c.was || c.status; c.status = 'partial'; c.patchCap = true; }
    c.reasons = [...(c.reasons || []), WHY.patchAge];
  }
  // R4 (L3): unread in-scope items cap a pass at IN PART; every result carries the unread count.
  if (gates.coverage) for (const c of checks) {
    if (c.unread || c.status === 'none') continue;
    const n = unreadItems(c.pop);
    if (!n) continue;
    c.unreadItems = n;
    if (c.status === 'pass') {
      c.was = c.was || c.status;
      c.status = 'partial';
      c.coverageCap = true;
      c.reasons.push(WHY.coverage(nounOf(c.pop && c.pop.unit)));
    }
  }
  // R6 (M4): the estate the managed-only device checks never saw. From the assets check AFTER recency (a stale or
  // unread assets check gives no estate, and nothing is capped on it).
  if (gates.estate) {
    const est = unmanagedOf(checks);
    if (est) for (const c of checks) {
      if (!DEVICE_MANAGED.includes(c.key) && !DEVICE_ALL.includes(c.key)) continue;
      const evaluated = c.pop && Number.isFinite(c.pop.evaluated) && !c.unread && c.status !== 'none' ? c.pop.evaluated : 0;
      c.estate = { seen: est.seen, managed: est.managed, unmanaged: est.unmanaged, evaluated, notChecked: Math.max(0, est.seen - evaluated), unit: 'endpoints' };
      if (!DEVICE_MANAGED.includes(c.key) || !est.unmanaged || c.unread || c.status === 'none') continue;
      const text = WHY.unmanaged(est.unmanaged, est.seen);
      c.estateCap = { code: 'unmanagedDevices', n: est.unmanaged, of: est.seen, text };
      if (c.status === 'pass') { c.was = c.was || c.status; c.status = 'partial'; }
      if (!c.reasons.includes(text)) c.reasons.push(text);
    }
  }
  return checks;
}

// R6 (M4): endpoints seen, managed and unmanaged, from the assets check (in scope = every endpoint seen, passing =
// managed). null when the assets check has no current result.
function unmanagedOf(checks) {
  const a = (checks || []).find(c => c && c.key === 'assets');
  if (!a || a.unread || a.status === 'none' || !a.pop) return null;
  const seen = a.pop.inScope, managed = a.pop.passing;
  if (!Number.isFinite(seen) || !Number.isFinite(managed) || seen <= 0) return null;
  return { seen, managed, unmanaged: Math.max(0, seen - managed) };
}

// R5: the engine's age signal for the patch check, when it has one (collect-engine): endpoints with an update waiting
// longer than the framework window. Absent today, so every patch FAIL is capped.
const pastWindow = pop => !!pop && Number.isFinite(pop.pastWindow) && pop.pastWindow > 0;

// How many in-scope items a population could not read: in scope minus evaluated, or the engine's own no-data count
// (L5: "no MFA data for 11") when that is larger. 0 when the population can't say.
function unreadItems(pop) {
  if (!pop) return 0;
  const gap = Number.isFinite(pop.inScope) && Number.isFinite(pop.evaluated) ? Math.max(0, pop.inScope - pop.evaluated) : 0;
  const noData = Number.isFinite(pop.noData) ? Math.max(0, pop.noData) : 0;
  return Math.max(gap, noData);
}
// The singular noun of a population unit ("managed endpoints" → "device"), for the R4 reason.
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

// One pack's controls (compliance.js:285-307, controlsOf).
function controlsOf(pack, checks, { marks, now, gates, commonIndex }) {
  const strictKeys = new Set(pack.strict || []);
  const byKey = new Map(checks.map(c => [c.key, c]));
  // R1: a strict check whose own population shows a gap counts as partial, so the strict rule then fails it.
  const popGap = c => gates.strictPopulation && c.status === 'pass' && c.pop && c.pop.evaluated > 0 && c.pop.passing < c.pop.evaluated;
  // R4 (L3): a pass capped only because some items couldn't be read stays IN PART under a strict rule (unknown is not a
  // failure, L5); a gap in what WAS read still fails it (R1).
  const capGap = c => c.coverageCap && gates.strictPopulation && c.pop && c.pop.evaluated > 0 && c.pop.passing < c.pop.evaluated;
  const st = c => {
    const v = c.unread ? 'none' : c.status;
    if (strictKeys.has(c.key) && c.coverageCap) return capGap(c) ? 'fail' : v;
    if (strictKeys.has(c.key) && (v === 'partial' || (v === 'pass' && popGap(c)))) return 'fail';
    return v;
  };
  return pack.controls.map(ct => {
    const keys = checksOfRow(ct, commonIndex);
    const mk = marks[`c:${pack.key}:${ct.id}`] || null;
    const res = keys.map(k => byKey.get(k)).filter(Boolean);
    const withData = ['full', 'partial'].includes(ct.rating) ? res.filter(c => st(c) !== 'none') : [];
    let status, why = '';
    if (ct.rating === 'attest') status = 'awaiting';
    else if (ct.rating === 'not_assessed') { status = 'na'; if (ct.assessorTest) why = WHY.assessor; }
    else if (!withData.length) { status = 'na'; why = res.some(c => c.staleSource) ? WHY.stale : res.some(c => c.zeroPop) ? WHY.zero : WHY.noData; }
    else if (withData.some(c => st(c) === 'fail')) status = 'fail';
    else if (withData.some(c => st(c) === 'partial')) status = 'partial';
    else status = ct.rating === 'full' && withData.length === res.length ? 'pass' : 'inpart';
    let mark = null;
    if (mk) {
      const expired = expiryOf(mk, gates) < now;
      mark = { ...mk, expired };
      if (mk.state === 'exception' && ['fail', 'partial'].includes(status) && !expired) status = 'risk';
      else if ((mk.state === 'attested' || mk.state === 'recorded') && ['awaiting', 'na'].includes(status)) status = expired ? 'expired' : mk.state;
      // D19: Liongard evidence wins over an attestation; the mark stays beside the result, marked superseded.
      else if (mk.state === 'attested' || mk.state === 'recorded') mark.superseded = true;
    }
    // Recency labels: AGING when any check behind the result is 31-90 days old; STALE when the only data was stale.
    const noEvidence = status === 'na' && ['full', 'partial'].includes(ct.rating);
    const band = withData.some(c => c.band === 'aging') ? 'aging' : withData.some(c => c.band === 'current') ? 'current'
      : noEvidence && res.some(c => c.staleSource) ? 'stale' : 'unknown';
    const reasons = [...new Set(withData.flatMap(c => c.reasons || []))];
    // R6 (M4): the control's in-scope device population: the fewest endpoints any of its device checks evaluated.
    const dev = withData.filter(c => c.estate);
    const estate = dev.length ? (() => {
      const e = dev[0].estate, evaluated = Math.min(...dev.map(c => c.estate.evaluated));
      return { seen: e.seen, managed: e.managed, unmanaged: e.unmanaged, evaluated, notChecked: Math.max(0, e.seen - evaluated) };
    })() : null;
    return {
      id: ct.id, key: `c:${pack.key}:${ct.id}`, name: ct.name, summary: ct.summary || '', rating: ct.rating, group: ct.group == null ? '' : ct.group,
      ra: ct.ra || null, tested: ct.tested || '', gap: ct.gap || '', source: ct.source || '',
      checks: withData.length ? withData.map(c => c.key) : keys, status, why, mark,
      strict: res.some(c => strictKeys.has(c.key) && (c.coverageCap ? capGap(c) : (c.status === 'partial' || popGap(c)))),
      noEvidence, assessorTest: !!ct.assessorTest, band, modifier: RECENCY.modifierOf(band), reasons, estate,
    };
  });
}

// One framework: controls plus counts (compliance.js:311-323). No `score`: no single percentage (D2, GR-5).
function frameworkOf(pack, checks, ctx) {
  const controls = controlsOf(pack, checks, ctx);
  const cnt = (...st) => controls.filter(c => st.includes(c.status)).length;
  const ev = controls.filter(c => EVIDENCED.has(c.status));
  // The checks this framework cites (full or partial rows; the inspector-freshness check is never a reference).
  const refs = new Map();
  for (const ct of pack.controls) {
    if (!['full', 'partial'].includes(ct.rating)) continue;
    for (const k of checksOfRow(ct, ctx.commonIndex)) if (k !== 'evidence') (refs.get(k) || refs.set(k, []).get(k)).push(ct.id);
  }
  const rel = checks.filter(c => refs.has(c.key));
  const unread = rel.filter(c => c.unread).length;
  const qs = (pack.governance || []).filter(g => g.origin === 'policy' && (g.refs || []).length).map(g => {
    const lcc = ctx.commonIndex && ctx.commonIndex.byId.get(g.lcc);
    return lcc && lcc.policyKey;
  }).filter(Boolean);
  const na = cnt('na'), noEvidence = controls.filter(c => c.noEvidence).length;
  return {
    id: pack.id, key: pack.key, name: pack.name, edition: pack.edition, version: pack.version, unit: pack.unit, assessor: pack.assessor,
    note: pack.note || '', scope: pack.scope || '', lead: pack.lead || '', groups: pack.groups || {}, mode: pack.mode || null,
    controls, total: controls.length, evidenced: ev.length,
    pass: cnt('pass'), part: cnt('partial', 'inpart'), fail: cnt('fail', 'risk'), risk: cnt('risk'),
    attested: cnt('attested'), recorded: cnt('recorded'), awaiting: cnt('awaiting'), expired: cnt('expired'), na,
    noEvidence, notAssessed: na - noEvidence, aging: ev.filter(c => c.band === 'aging').length,
    provisional: unread > 0, unread,
    // L19: `stale` counts CONTROLS (the framework's unit, like `aging`) that show NO EVIDENCE · STALE; `staleChecks` is
    // the number of checks behind them whose evidence is stale (a different unit, never printed under a controls table).
    stale: controls.filter(c => c.band === 'stale').length, staleChecks: rel.filter(c => c.staleSource).length,
    checks: rel.map(c => ({ key: c.key, name: c.name, status: c.status, ref: refs.get(c.key).join(', '), band: c.band, modifier: c.modifier })),
    policy: { total: qs.length, yes: qs.filter(k => (ctx.marks[`q:${k}`] || {}).state === 'yes').length, answered: qs.filter(k => ctx.marks[`q:${k}`]).length },
  };
}

// rollup(snapshot, loaded, opts) → { pulledOn, now, gates, limits, checks, frameworks, missing }
//   snapshot  report/snapshot.js schema 1 (only pulledOn and checks are read)
//   loaded    report/loader.js output ({ packs, commonIndex }); ctx.packs() in main
//   opts      { packIds (default: every ready pack, sorted), marks {}, now (ISO or Date; default pulledOn),
//               gates { recency, strictPopulation, zeroPopulation, attestCap, coverage, patchAge, estate } (default all on), limits (recency) }
// `missing` lists asked-for pack ids that aren't loaded (shown as "Unavailable", never silently dropped).
function rollup(snapshot, loaded, { packIds = null, marks = {}, now = null, gates = {}, limits = RECENCY.LIMITS } = {}) {
  if (!snapshot || !Array.isArray(snapshot.checks)) throw new Error('rollup() needs a snapshot with checks.');
  if (!loaded || !loaded.packs) throw new Error('rollup() needs the loaded packs.');
  const g = { ...GATES, ...gates };
  const clock = now == null ? Date.parse(snapshot.pulledOn) : now instanceof Date ? now.getTime() : Date.parse(now);
  if (!Number.isFinite(clock)) throw new Error('rollup() needs a valid clock (now or snapshot.pulledOn).');
  const lim = RECENCY.limitsOf(limits);
  const ids = packIds ? [...packIds] : Object.keys(loaded.packs).sort();
  const missing = ids.filter(id => !loaded.packs[id]);
  const checks = effectiveChecks(snapshot, { gates: g, limits: lim });
  const ctx = { marks: marks || {}, now: clock, gates: g, commonIndex: loaded.commonIndex };
  const frameworks = ids.filter(id => loaded.packs[id]).map(id => frameworkOf(loaded.packs[id], checks, ctx));
  return { pulledOn: snapshot.pulledOn, now: new Date(clock).toISOString(), gates: g, limits: lim, checks, frameworks, missing };
}

// The printed status word (D16) for a control, with its AGING / STALE modifier. WP9 draws the chip; this is the word.
function wordOf(control) {
  const base = {
    pass: 'PASS', partial: 'IN PART', inpart: 'IN PART', fail: 'FAIL', risk: 'RISK ACCEPTED',
    attested: 'ATTESTED', recorded: 'ATTESTED', awaiting: 'AWAITING ATTESTATION', expired: 'AWAITING ATTESTATION',
    na: control.noEvidence ? 'NO EVIDENCE' : 'NOT ASSESSED',
  }[control.status] || 'NO EVIDENCE';   // anything unknown is never shown as a pass
  const mod = control.modifier && (EVIDENCED.has(control.status) || control.noEvidence) ? control.modifier : null;
  return mod ? `${base} · ${mod}` : base;
}

module.exports = { rollup, wordOf, checksOfRow, effectiveChecks, unreadItems, nounOf, pastWindow, unmanagedOf, GATES, WHY, EVIDENCED, ATTEST_MONTHS, DAY, DEVICE_MANAGED, DEVICE_ALL };
