// Report model (WP8, spec D2, D7, D9, D11, D12, D15-D22, "Report customisation model", "Report sections").
//
// build(snapshot, loaded, profile, edits, clock, opts) → ReportModel. Pure: the same inputs and clock give the same
// model, byte for byte (the issued version stores it; AC-19). The renderer (WP9) turns it into HTML; nothing else
// decides what a report says.
//
// How the honesty rules are kept:
//   - Every status, count, population and coverage figure lives under `locked`, built only from the roll-up
//     (report/rollup.js) of the frozen snapshot. Sections refer to it by key (`fw.<pack>.<count>`, control keys,
//     check keys); MSP text is kept apart in `blocks`, `findings` and `recommendations`, each labelled with its origin
//     and author. Nothing an MSP writes is read when `locked` is built (GR-1; test: 1,000 random edit sets).
//   - The only MSP-driven overlays are RISK ACCEPTED (still counted as a fail) and ATTESTED (never a pass, never
//     evidenced), and the roll-up applies them, not this file (GR-1, GR-3).
//   - Every control of every chosen framework appears exactly once: in its framework's control section, or (when the
//     MSP hides its group) in Appendix D as an open finding or an exclusion with the MSP's reason (AC-14).
//   - The cover's "Not a certification" box, the per-framework coverage line, the Compliance basis (always second)
//     and the provenance line are fixed text plus locked values (D15, D22).
//   - Names: the full detail is built into `detail` and editions.apply() removes it for the client edition (D11).
//   - Carried-forward text (Run again) stays out of an export until confirmed (D18, GR-8).
//
// No argument-less Date anywhere (AC-25): the clock is an argument.
const { createHash } = require('node:crypto');
const { rollup, wordOf, EVIDENCED } = require('./rollup');
const RECENCY = require('./recency');
const loader = require('./loader');
const EDITS = require('./edits');
const EDITIONS = require('./editions');
const DIFF = require('./diff');
const { PARTS } = require('./snapshot');
const PAPER = require('./paper');
const EXCL = require('./exclusions');   // L22 (mfa-exclusions package, additive)
const I18N = require('./i18n');         // i18n foundation: the report language's wording
// Must-fix engine-truth's coverage numbers (method / results / population). Optional: a missing or failing module
// leaves the report on its own counts (contracts.md "Must-fix — engine-truth").
let COVERAGE = null;
try { COVERAGE = require('./coverage'); } catch { COVERAGE = null; }

const SCHEMA = 1;
const PART_LABELS = Object.fromEntries(PARTS.map(p => [p.key, p.label]));

// Fixed wording (locked rules 2 and 3). The MSP can't edit these. i18n: every sentence comes from report/i18n/<code>.json
// for the report language (textOf(t)); TEXT is the English set (en.json), kept for callers and tests.
function textOf(t) {
  const lead = t('model.notCertificationLead'), rest = t('model.notCertificationRest');
  return Object.freeze({
    notCertification: `${lead} ${rest}`, notCertificationLead: lead, notCertificationRest: rest,
    basis: t('model.basis'),
    provenance: (from, to) => t('model.provenance', { from, to }),
    recency: l => t('model.recency', { current: l.currentDays, next: l.currentDays + 1, stale: l.staleDays }),
    thresholds: th => t('model.thresholds', { device: th.device, account: th.account }),
    backup: t('model.backup'),
    closing: t('model.closing'),
    attested: t('model.attested'),
    // L19: why passing checks don't make a passing control (printed under the summary tiles and in the starter summary).
    checksVsControls: t('model.checksVsControls'),
    // L13: a Recommended framework left out with no reason of the MSP's.
    alsoRelevantLabel: t('model.alsoRelevantLabel'), alsoRelevant: t('model.alsoRelevant'),
    // L19: one definition of the inspector count, used everywhere it prints.
    inspectors: (configured, active) => t('model.inspectors', { count: configured, active }),
    inspectorsCurrent: (current, active, configured) => t('model.inspectorsCurrent', { current, active, configured }),
    // FIX-A A9: the assessor sentences (cybersecurity-specialist §6), locked into the basis.
    passMeans: date => t('model.passMeans', { date }),
    notAssessor: t('model.notAssessor'),
    notVerified: msp => t('model.notVerified', { msp: msp || t('model.theItProvider') }),
    scope: g => (g ? t(g.role ? 'model.scopeDeclaredRole' : 'model.scopeDeclared', { who: g.who, role: g.role, date: g.date }) : t('model.scopeNone')),
    // Framework-native (model-lint, spec 2026-12-01 S2d): the generic points an ICO-style report states, in our words.
    basisPoints: Object.freeze(t.list('model.basisPoints')),
    // S15: one sentence per report.
    noSampling: t('model.noSampling'),
    // S5a: the results column header in every control table.
    resultHeader: t('model.resultHeader'),
    legendFootnote: { assessor: t('model.legendFootnote.assessor'), client: t('model.legendFootnote.client') },
    // S12: under the chip of a row the pack flags `autoFail` (wording accurate for all three CE rows; fw-pack-data notes).
    autoFail: t('model.autoFail'),
    // S8: heading of the grid view's summary.
    gridHeading: t('model.gridHeading'),
    seeSub: t('model.seeSub'),
    // S17
    working: t('model.working'),
    workingEmpty: t('model.workingEmpty'),
    // S19
    advisory: name => t('model.advisory', { name }),
  });
}
const TEXT = textOf(I18N.EN());
// Framework-native presentation (model-lint, S1-S19). Everything below is read from `pack.report` and the optional row
// fields; nothing branches on a pack id (G8). A pack with no `report` block gets none of these keys.
const ROW_FIELDS = ['xref', 'badge', 'autoFail', 'prep', 'milestone', 'superseded'];
const EVIDENCE_TYPE_KEYS = Object.freeze(['auto', 'client', 'none', 'await', 'notTested']);
const evidenceTypesOf = t => Object.freeze(Object.fromEntries(EVIDENCE_TYPE_KEYS.map(k => [k, t(`model.evidenceType.${k}`)])));
const EVIDENCE_TYPE = evidenceTypesOf(I18N.EN());
// Status family → `report.vocab.map` key (contracts: partial→inpart, recorded→attested, expired→awaiting, na+noEvidence→noEvidence).
const vocabKey = c => ({ pass: 'pass', partial: 'inpart', inpart: 'inpart', fail: 'fail', risk: 'risk', attested: 'attested', recorded: 'attested', awaiting: 'awaiting', expired: 'awaiting' }[c.status]
  || (c.status === 'na' && !c.noEvidence ? 'na' : 'noEvidence'));
// The legend's words, in LEGEND order, with their vocab key (AGING and STALE are modifiers: no nearest term).
const LEGEND_KEYS = Object.freeze([['PASS', 'pass'], ['IN PART', 'inpart'], ['FAIL', 'fail'], ['RISK ACCEPTED', 'risk'], ['ATTESTED', 'attested'], ['AWAITING ATTESTATION', 'awaiting'], ['NOT ASSESSED', 'na'], ['NO EVIDENCE', 'noEvidence']]);
// Must-fix report-content (cybersecurity 2.3(3)): "Outside this report" is never used for an in-scope control. A pack's
// nearest term that says so prints as "Not evidenced here: the client must answer" (a parenthesis after it is kept).
// Matched on the term's words, never on a pack id (G8).
const OUTSIDE_TERM_RE = /^\s*outside this report\b/i;
// A term with its own parenthesis (CE+: "(CE+ tests are the assessor's)") says who answers already, so it gets the short
// form "Not evidenced here (…)", never "the client must answer" beside an assessor test.
// The CE+ parenthesis is the pack's English; it prints in the report language (model.vocab.assessorTests).
const ASSESSOR_TESTS_EN = I18N.EN()('model.vocab.assessorTests');
const nearestTerm = (term, t = I18N.EN()) => (OUTSIDE_TERM_RE.test(term)
  ? term.replace(OUTSIDE_TERM_RE, t(/\(.*\)\s*$/.test(term.replace(OUTSIDE_TERM_RE, '')) ? 'model.vocab.notEvidencedShort' : 'model.vocab.notEvidenced'))
    .replace(ASSESSOR_TESTS_EN, () => t('model.vocab.assessorTests')) : term);
const NOTE_WORDS = Object.freeze({ inpart: 'IN PART', risk: 'RISK ACCEPTED', attested: 'ATTESTED' });
// S9: the `strategy` view's indicative line. Only these three forms ever print (owner Q2); never "achieved".
// 'Maturity Level One' and 'ML1' are ASD's own terms (framework English); the sentences around them are translated.
const strategyFor = tr => Object.freeze({
  target: 'Maturity Level One', short: 'ML1',
  notMet: t => tr('model.strategy.notMet', { t }),
  notShown: t => tr('model.strategy.notShown', { t }),
  indicated: t => tr('model.strategy.indicated', { t }),
});
const STRATEGY = strategyFor(I18N.EN());
// S10/S11: client-to-complete columns per view (owner Q7: auditor template and gap CSV only, never the client PDF).
const CLIENT_COLUMN_KEYS = Object.freeze({ soa: Object.freeze(['applicable', 'justification', 'owner', 'lastReviewed']), profile: Object.freeze(['priority', 'goals']) });
const clientColumnsFor = t => Object.freeze(Object.fromEntries(Object.entries(CLIENT_COLUMN_KEYS).map(([v, ks]) => [v, Object.freeze(ks.map(k => t(`model.clientColumn.${k}`)))])));
const CLIENT_COLUMNS = clientColumnsFor(I18N.EN());
const SCOPE_LCC = 'LCC-GV-11';         // "The systems in scope are declared" (common-controls.json)
const METHOD_VERSION = '2026.12';      // the report method: packs, roll-up rules and wording, versioned together

// D16 status vocabulary and what each word means (Appendix B and the basis legend). The word stays English (an
// identifier); its meaning is in the report language (model.legend.<id>).
const LEGEND_IDS = Object.freeze([['PASS', 'pass'], ['IN PART', 'part'], ['FAIL', 'fail'], ['RISK ACCEPTED', 'risk'], ['ATTESTED', 'att'], ['AWAITING ATTESTATION', 'await'], ['NOT ASSESSED', 'notTested'], ['NO EVIDENCE', 'none'], ['AGING', 'aging'], ['STALE', 'stale']]);
const legendOf = t => Object.freeze(LEGEND_IDS.map(([word, id]) => ({ word, meaning: t(`model.legend.${id}`) })));
const LEGEND = legendOf(I18N.EN());
const GLOSSARY_IDS = Object.freeze(['check', 'control', 'evidenced', 'inspector']);
const glossaryOf = t => Object.freeze(GLOSSARY_IDS.map(id => ({ term: t(`model.glossary.${id}.term`), text: t(`model.glossary.${id}.text`) })));
const GLOSSARY = glossaryOf(I18N.EN());
// FIX-A A9: the method as it really is: this app's method, built on the vendored check engine, plus the rules it adds.
const methodName = (engine, t = I18N.EN()) => t('model.methodName', { version: METHOD_VERSION, engine: `${(engine && engine.version) || t('model.unknown')}${engine && engine.commit ? `, ${engine.commit}` : ''}` });
const METHOD_RULES = Object.freeze(I18N.EN().list('model.methodRules'));
const METHOD = (engine, t = I18N.EN()) => t('model.method', { method: methodName(engine, t) });

// Default severity per check (vendored engine/panels/compliance.js SEV_DEFAULT), for ordering key findings.
const SEVERITY = Object.freeze({ privMfa: 'critical', leavers: 'high', mfa: 'high', edrAll: 'high', malware: 'high', os: 'high', assets: 'high', boundary: 'high', dmarc: 'high', backup: 'high', encrypt: 'medium', patch: 'medium', hostFw: 'medium', stale: 'medium', adminAcct: 'medium', evidence: 'medium', training: 'low' });
const SEV_ORDER = ['critical', 'high', 'medium', 'low'];
const OPEN = new Set(['fail', 'risk', 'partial', 'inpart']);
const COUNTS = ['total', 'evidenced', 'pass', 'part', 'fail', 'risk', 'attested', 'recorded', 'awaiting', 'expired', 'na', 'noEvidence', 'notAssessed', 'aging', 'unread', 'stale'];
const CHECK_WORD = { pass: 'PASS', partial: 'IN PART', fail: 'FAIL', none: 'NO EVIDENCE' };

const clone = v => JSON.parse(JSON.stringify(v));
// Re-check (cybersecurity N6): a pack row's source text never ends with an empty "Scope rationale:." clause.
const scrubSource = v => (typeof v === 'string' ? v.replace(/\s*Scope rationale:\s*\.?\s*$/u, '').trim() : v);
// Re-check (document integrity): the evidence snapshot's SHA-256. The snapshot's own hash when it carries one, else the
// hash of its canonical JSON (keys sorted at every level, arrays in order), so the same snapshot always prints the same
// value and an assessor can tie the PDF to the stored snapshot.
const canonicalJson = v => (Array.isArray(v) ? `[${v.map(canonicalJson).join(',')}]`
  : v && typeof v === 'object' ? `{${Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => `${JSON.stringify(k)}:${canonicalJson(v[k])}`).join(',')}}`
    : JSON.stringify(v === undefined ? null : v));
function snapshotHashOf(snapshot) {
  const own = snapshot && (snapshot.sha256 || snapshot.hash);
  if (typeof own === 'string' && /^[0-9a-f]{64}$/i.test(own)) return own.toLowerCase();
  return createHash('sha256').update(canonicalJson(snapshot || null)).digest('hex');
}
const day = iso => (iso ? String(iso).slice(0, 10) : '');
const sha = v => createHash('sha256').update(typeof v === 'string' ? v : JSON.stringify(v)).digest('hex');

// The printed word for a check (a check is never ATTESTED: marks are per control).
function checkWord(c) {
  const base = c.unread ? 'NO EVIDENCE' : CHECK_WORD[c.status] || 'NO EVIDENCE';
  const mod = c.modifier && (base !== 'NO EVIDENCE' || c.staleSource) ? c.modifier : null;
  return mod ? `${base} · ${mod}` : base;
}
// Lead decision (1 Dec 2026, L23 todo): a check with no current evidence never prints its old count beside
// NO EVIDENCE (an old "2 of 3" reads like a result). It says how old the last data is instead.
function staleOrPop(c, t = I18N.EN()) {
  if (c.status !== 'none') return popLine(c.pop, c.key, c.unreadItems || 0, t);
  const days = c.sources && Number.isFinite(c.sources.days) ? c.sources.days : null;
  return days != null && days > 0 ? t('model.lastDataOld', { days }) : t('model.noCurrentEvidence');
}

// L3/L5: the printed population names unread in-scope items and MFA's no-data count (editions.popText).
const popLine = (p, key = '', unreadItems = 0, t) => EDITIONS.popText(p, key, unreadItems, t);

// ---------- Evidence hash (D20) ----------
// The facts a text block cites, hashed: when they change (a new pull), the block is flagged so the MSP re-reads it.
//   cites: 'all' | 'c:<KEY>:<id>' (control status + its checks) | 'check:<key>' | 'fw:<packId>'
function evidenceHash(model, cites) {
  const L = model.locked;
  const parts = [];
  for (const c of cites && cites.length ? cites : ['all']) {
    if (c === 'all') parts.push(['all', L.facts, Object.fromEntries(Object.entries(L.controls).map(([k, v]) => [k, v.status]))]);
    else if (c.startsWith('c:') && L.controls[c]) {
      const ct = L.controls[c];
      parts.push([c, ct.status, ct.checks.map(k => L.checks[k] ? [k, L.checks[k].status, L.checks[k].pop] : [k, null])]);
    } else if (c.startsWith('check:') && L.checks[c.slice(6)]) { const k = L.checks[c.slice(6)]; parts.push([c, k.status, k.pop]); }
    else if (c.startsWith('fw:')) parts.push([c, COUNTS.map(n => L.facts[`fw.${c.slice(3)}.${n}`])]);
    else parts.push([c, null]);
  }
  return sha(parts).slice(0, 16);
}

// ---------- Locked layer ----------
function lockedOf({ snapshot, loaded, packIds, r, primary, now, register, msp, t = I18N.EN() }) {
  const TX = t.en ? TEXT : textOf(t);
  const facts = {};
  const frameworks = [];
  const controls = {};
  const checks = {};
  const cited = new Set();
  for (const f of r.frameworks) {
    for (const n of COUNTS) facts[`fw.${f.id}.${n}`] = f[n];
    facts[`fw.${f.id}.attestedAll`] = f.attested + f.recorded;
    facts[`fw.${f.id}.awaitingAll`] = f.awaiting + f.expired;
    const pack = loaded.packs[f.id];
    frameworks.push({
      id: f.id, key: f.key, name: f.name, edition: f.edition, version: f.version, effective: pack.effective, reviewBy: pack.reviewBy,
      dueForReview: loader.dueForReview(pack, now), reviewText: loader.dueForReview(pack, now) ? loader.REVIEW_TEXT : '',
      unit: f.unit, assessor: f.assessor, note: f.note, scope: f.scope, lead: f.lead, banner: pack.banner || '', mode: f.mode,
      primary: f.id === primary, groups: f.groups, provisional: f.provisional, policy: f.policy,
      coverage: { line: t('model.coverage', { evidenced: f.evidenced, total: f.total, unit: t.unit(f.unit, f.total) }), evidenced: `fw.${f.id}.evidenced`, total: `fw.${f.id}.total` },
      controls: f.controls.map(c => c.key),
      ...(pack.report ? { report: clone(pack.report) } : {}),   // S1: carried unchanged; absent when the pack has none
    });
    const rows = new Map((pack.controls || []).map(row => [row.id, row]));
    for (const c of f.controls) {
      for (const k of c.checks) cited.add(k);
      controls[c.key] = {
        // L9: pack texts generated from the vendored catalogues can name Ops Portal pages; they print without them.
        key: c.key, packId: f.id, packKey: f.key, id: c.id, name: c.name, summary: EDITIONS.scrubPages(c.summary), group: c.group, rating: c.rating,
        status: c.status, word: wordOf(c), why: c.why, noEvidence: c.noEvidence, assessorTest: c.assessorTest, strict: c.strict,
        band: c.band, modifier: c.modifier, reasons: c.reasons, checks: c.checks, tested: EDITIONS.scrubPages(c.tested), gap: EDITIONS.scrubPages(c.gap), source: scrubSource(c.source),
        ra: c.ra, mark: markView(c), commentary: null,
        ...rowFields(rows.get(c.id)),   // S1: xref, badge, autoFail, prep, milestone, superseded, only when the row has them
        ...rowExtras(rows.get(c.id)),   // Must-fix report-content: `context` checks, `caveats` and an optional `outside` block
        ...(c.estate ? { estate: estateOf(c.estate) } : {}),
      };
    }
  }
  // The checks the chosen frameworks cite (only rows Liongard tests), plus the inspector-freshness check for the basis.
  const relevant = new Set(r.frameworks.flatMap(f => f.checks.map(c => c.key)));
  for (const k of cited) if (r.checks.some(c => c.key === k)) relevant.add(k);
  for (const c of Object.values(controls)) for (const k of c.context || []) if (r.checks.some(x => x.key === k)) relevant.add(k);   // context checks print beside their rows
  relevant.add('evidence');
  for (const c of r.checks) {
    if (!relevant.has(c.key)) continue;
    const ctl = Object.values(controls).filter(x => x.checks.includes(c.key) && ['full', 'partial'].includes(x.rating));
    checks[c.key] = {
      key: c.key, name: t.data(`check.${c.key}.name`, c.name), status: c.status, word: checkWord(c), unread: c.unread, band: c.band, modifier: c.modifier,
      reasons: c.reasons, staleSource: !!c.staleSource, pop: c.pop, population: staleOrPop(c, t),
      tools: (c.sources && c.sources.tools) || [], days: c.sources ? c.sources.days : null,
      // L3: in-scope items the population couldn't read (0 when none); `coverageCap` when that alone made a pass IN PART.
      unreadItems: c.unreadItems || 0, coverageCap: !!c.coverageCap,
      // Must-fix report-content (engine-truth M4): the endpoints seen beside a device check, and the cap the unmanaged
      // ones put on a PASS ("27 of 40 endpoints seen are not managed and were not checked"). null when absent.
      estate: estateOf(c.estate), estateCap: estateCapOf(c.estateCap, t),
      // L6/L9: the engine's own reason and cause when it gives them (engine-truth; null until then), and `reason`, the
      // reason printed for a partial check whose count shows nothing failing (never empty for one: invariant test).
      engineReason: EDITIONS.engineReasonOf(c), cause: EDITIONS.engineCause(c), reason: null,
      noEvidence: c.noEvidence && typeof c.noEvidence === 'object' ? { cause: String(c.noEvidence.cause || ''), inspectors: [...(c.noEvidence.inspectors || [])], since: c.noEvidence.since || null, text: String(c.noEvidence.text || '') } : null,
      // FIX-A A6: the inspector the age comes from, and the context-only sources left out of it.
      ageSource: c.ageSource || null, ageBasis: c.ageBasis || null, excludedSources: (c.sources && c.sources.excluded) || [],
      controls: ctl.map(x => x.key), frameworks: [...new Set(ctl.map(x => x.packId))],
      severity: SEVERITY[c.key] || 'medium', evidence: '', fix: '', items: null, more: 0,
    };
    const pr = EDITIONS.partialReason(checks[c.key], t);
    if (pr) checks[c.key].reason = pr.reason;
    if (c.pop) {
      for (const n of ['inScope', 'evaluated', 'passing']) facts[`check.${c.key}.${n}`] = c.pop[n];
      facts[`check.${c.key}.failing`] = Math.max(0, c.pop.evaluated - c.pop.passing);
      facts[`check.${c.key}.unread`] = c.unreadItems || 0;
      if (Number.isFinite(c.pop.noData)) facts[`check.${c.key}.noData`] = c.pop.noData;
    }
  }
  const tech = Object.values(checks).filter(c => c.key !== 'evidence');
  const n = s => tech.filter(c => !c.unread && c.status === s).length;
  Object.assign(facts, {
    'checks.total': tech.length, 'checks.read': tech.filter(c => !c.unread && c.status !== 'none').length,
    'checks.pass': n('pass'), 'checks.part': n('partial'), 'checks.fail': n('fail'), 'checks.none': tech.filter(c => c.unread || c.status === 'none').length,
    'sources.count': (snapshot.sources || []).length,
    // L19: one definition per inspector number. configured = every launchpoint; active = not Inactive (the engine's
    // "live" set, the denominator of "Monitoring evidence is current"); current = active with Fresh or Due data.
    ...inspectorFacts(snapshot.sources),
  });
  const sc = snapshot.scope || {};
  for (const k of ['endpoints', 'identity', 'network', 'domains', 'cloud']) if (Number.isFinite(sc[k])) facts[`scope.${k}`] = sc[k];
  const from = day(sc.from || snapshot.pulledOn), to = day(sc.to || snapshot.pulledOn);
  const unknownAge = tech.filter(c => c.band === 'unknown' && !c.unread).map(c => c.key);
  const basis = {
    statement: TX.basis, provenance: TX.provenance(from, to), from, to, pulledOn: snapshot.pulledOn, snapshotId: snapshot.id,
    snapshotState: snapshot.state, engine: snapshot.engine, commonControls: (snapshot.catalogues || {}).commonControls || null,
    packs: frameworks.map(f => ({ id: f.id, name: f.name, edition: f.edition, version: f.version, effective: f.effective, reviewBy: f.reviewBy, dueForReview: f.dueForReview, reviewText: f.reviewText, scope: f.scope, lead: f.lead, note: f.note, banner: f.banner, assessor: f.assessor, unit: f.unit,
      ...(f.report ? { notOfficial: f.report.notOfficial, disclaimers: [...(f.report.disclaimers || [])] } : {}) })),   // S2b/c
    missing: r.missing,
    systems: Object.fromEntries(['endpoints', 'identity', 'network', 'domains', 'cloud'].map(k => [k, Number.isFinite(sc[k]) ? `scope.${k}` : null])),
    unread: tech.filter(c => c.unread || c.status === 'none').map(c => c.key),
    partErrors: { ...(snapshot.partErrors || {}) }, partLabels: PART_LABELS,
    truncated: [...(snapshot.truncated || [])], deadline: snapshot.deadline || null,
    staleChecks: tech.filter(c => c.staleSource).map(c => c.key), agingChecks: tech.filter(c => c.band === 'aging').map(c => c.key), unknownAge,
    recency: { ...r.limits, text: TX.recency(r.limits) }, thresholds: { ...(snapshot.thresholds || {}), text: TX.thresholds(snapshot.thresholds || { device: 45, account: 90 }) },
    backup: TX.backup, legend: t.en ? LEGEND : legendOf(t),
    // FIX-A A9: the four assessor sentences, and the method's real name.
    assessor: [TX.passMeans(to), TX.notAssessor, TX.notVerified(msp && msp.name), TX.scope(scopeOf(register, now))],
    method: methodName(snapshot.engine, t),
    inspectors: {
      configured: facts['sources.count'], active: facts['sources.active'], current: TX.inspectorsCurrent(facts['sources.current'], facts['sources.active'], facts['sources.count']),
      line: TX.inspectors(facts['sources.count'], facts['sources.active']),
    },
    // S2d and S15 (every report): the generic basis points and the no-sampling sentence.
    points: [...TX.basisPoints], sampling: TX.noSampling,
  };
  // Detail with names (removed by editions.apply for the client edition).
  const detail = {
    checks: Object.fromEntries(r.checks.filter(c => checks[c.key]).map(c => [c.key, { evidence: c.evidence || '', fix: c.fix || '', items: (c.items || []).map(i => ({ ...i })) }])),
    sources: (snapshot.sources || []).map(s => ({ ...s })),
    partErrors: { ...(snapshot.partErrors || {}) },
  };
  const locked = { facts, frameworks, controls, checks, sources: null, basis, legend: basis.legend };
  nativeInto(locked, snapshot.sources, t);
  // Must-fix report-content: engine reason text, every source behind a check (technical detail), and what Liongard
  // monitors per framework (three coverage numbers, the outside-view list, the readiness gate).
  for (const c of r.checks) {
    if (!checks[c.key]) continue;
    const eng = checks[c.key].engineReason;
    checks[c.key].reasonText = eng && eng.text && !checks[c.key].reason ? EDITIONS.sentenceOf(t.src(eng.text)) : null;
    detail.checks[c.key].sources = sourceItemsOf(c);
  }
  monitoringInto(locked, snapshot, t, coverageOf(r, loaded));
  return { locked, detail, from, to };
}

// ---------- Framework-native presentation (model-lint; spec 2026-12-01 S1, S5, S8-S11, S15) ----------
const rowFields = row => {
  const out = {};
  if (!row) return out;
  for (const k of ROW_FIELDS) if (row[k] !== undefined && row[k] !== null) out[k] = clone(row[k]);
  return out;
};
const baseWord = w => String(w || '').split(' · ')[0];

// S15: the evidence index. One reference per inspector type (no launchpoint or system names, so the client edition can
// print it): "EV-01 Microsoft 365, data as of 2026-11-30, 3 systems". Disabled launchpoints are left out.
function evidenceIndexOf(sources, t = I18N.EN()) {
  const by = new Map();
  for (const s of sources || []) {
    if (!s || s.enabled === false) continue;
    const k = String(s.inspector || t('model.unknownInspector'));
    const g = by.get(k) || { inspector: k, systems: 0, asOf: null };
    g.systems += 1;
    const d = day(s.lastGood);
    if (d && (!g.asOf || d > g.asOf)) g.asOf = d;
    by.set(k, g);
  }
  return [...by.values()].sort((a, b) => a.inspector.localeCompare(b.inspector)).map((g, i) => {
    const ref = `EV-${String(i + 1).padStart(2, '0')}`;
    return { ref, inspector: g.inspector, asOf: g.asOf, systems: g.systems,
      line: `${ref} ${g.inspector}, ${g.asOf ? t('render.evindex.asOf', { date: g.asOf }) : t('render.evindex.noData')}, ${t('render.evindex.systems', { count: g.systems })}` };
  });
}
// S15: how a control's result was reached. Never "Configuration read" for a row without a Liongard result (GR-2, GR-3).
// Must-fix report-content: AWAITING (a statement is needed) and NOT TESTED BY LIONGARD (evidence from another source) are
// told apart; neither is ever "Not assessed" (cybersecurity review 2.2(3)).
const evidenceTypeKey = c => (EVIDENCED.has(c.status) ? 'auto' : c.status === 'attested' || c.status === 'recorded' ? 'client' : c.noEvidence ? 'none'
  : c.status === 'awaiting' || c.status === 'expired' ? 'await' : 'notTested');
const evidenceTypeOf = (c, t = I18N.EN()) => t(`model.evidenceType.${evidenceTypeKey(c)}`);

function nativeInto(L, sources, t = I18N.EN()) {
  const TX = t.en ? TEXT : textOf(t);
  const index = evidenceIndexOf(sources, t);
  const refOf = new Map(index.map(x => [x.inspector, x.ref]));
  L.evidenceIndex = index;
  // Per control (every pack: S15 is not pack data): evidence type and the EV refs of the inspectors behind its checks.
  for (const c of Object.values(L.controls)) {
    const typeKey = evidenceTypeKey(c);
    c.evidenceType = evidenceTypeOf(c, t);
    const cite = typeKey === 'auto' || typeKey === 'none';
    const refs = new Set();
    if (cite) for (const k of c.checks || []) for (const t of (L.checks[k] && L.checks[k].tools) || []) if (refOf.has(t)) refs.add(refOf.get(t));
    c.evRefs = [...refs].sort();
  }
  const vocab = [];
  for (const fw of L.frameworks) {
    const rep = fw.report;
    if (!rep) continue;
    const keys = fw.controls.filter(k => L.controls[k]);
    for (const k of keys) {
      const c = L.controls[k];
      if (rep.idPrefix) c.displayId = `${rep.idPrefix}${c.id}`;   // S4/S10: display only; keys and IDs unchanged
      // S5d (G6): client-owned vocabulary only, per row, as "Suggested …". An assessor's term never prints on a row.
      if (rep.vocab && rep.vocab.owner === 'client') c.suggested = { label: rep.vocab.label, term: nearestTerm(rep.vocab.map[vocabKey(c)] || '', t) };
      if (c.autoFail) c.autoFailText = TX.autoFail;
      // S11 rating: checks passing "N of M", never a bare percentage (GR-5).
      if (rep.view === 'profile') {
        const cs = (c.checks || []).map(x => L.checks[x]).filter(Boolean);
        // Lead: count only checks with current evidence; with none, say so (never "0 of 1" beside NO EVIDENCE, L23).
        const read = cs.filter(x => !x.unread && x.status !== 'none');
        const pass = read.filter(x => x.status === 'pass').length;
        c.checkRating = !cs.length ? null : read.length ? { pass, of: read.length, text: t('model.checkRating', { pass, of: read.length }) } : { pass: 0, of: 0, text: t('model.noCurrentEvidence') };
      }
    }
    if (rep.vocab) {
      vocab.push({
        packId: fw.id, name: fw.name, label: rep.vocab.label, owner: rep.vocab.owner, footnote: TX.legendFootnote[rep.vocab.owner] || TX.legendFootnote.assessor,
        rows: LEGEND_KEYS.map(([word, key]) => ({ word, term: nearestTerm(rep.vocab.map[key] || '', t) })),
        notes: Object.entries(rep.vocab.notes || {}).filter(([, t]) => t).map(([key, text]) => ({ key, word: NOTE_WORDS[key] || key, text })),
      });
    }
    if (rep.view === 'strategy') fw.strategy = strategyOf(L, fw, keys, t);
    if (rep.view === 'grid') fw.grid = gridOf(L, fw, keys, t);
  }
  L.basis.vocab = vocab;   // S5b/c: the legend's "nearest term" columns and notes, one per pack with a vocabulary
}

// ---------- Must-fix report-content: what Liongard monitors (UI designer C, cybersecurity specialist 2.3) ----------
// "Monitored by Liongard" = a control the pack rates full or partial (Liongard has a test for it). "Not monitored by
// Liongard" (outside Liongard's view) = rated attest (a statement is needed) or not_assessed (evidence from another
// source): ATTESTED, AWAITING ATTESTATION and NOT TESTED BY LIONGARD. NO EVIDENCE stays with the monitored controls: it
// is an MSP action (connect or fix a source), not a client one. Nothing here changes a status (GR-1).
const MONITORED = new Set(['full', 'partial']);
const BUCKETS = Object.freeze(['pass', 'part', 'fail', 'risk', 'attested', 'awaiting', 'noEvidence', 'notTested']);
const bucketOf = c => ({ pass: 'pass', partial: 'part', inpart: 'part', fail: 'fail', risk: 'risk', attested: 'attested', recorded: 'attested', awaiting: 'awaiting', expired: 'awaiting' }[c.status]
  || (c.noEvidence ? 'noEvidence' : 'notTested'));
const READINESS_LOW = 0.2;   // a framework with fewer than 1 in 5 of its controls evidenced gets a cover warning
// Re-check (report-layout, cybersecurity §4): a framework with current evidence for under 5% of its controls, or for
// fewer than 3 of them, is an evidence readiness report (cover, summary, the sources to connect, the outside-view list).
const READINESS_SHARE = 0.05;
const READINESS_MIN = 3;
// "Fewer than 3" applies only where that is also under the low-coverage line (READINESS_LOW): 2 of an 8-row framework
// (E8, GDPR Art 32) is real evidence, with real FAILs, and keeps its full report.
const readinessOf = (achieved, total) => (total > 0 && (achieved === 0 || achieved / total < READINESS_SHARE || (achieved < READINESS_MIN && achieved / total < READINESS_LOW)) ? 'none'
  : total > 0 && achieved / total < READINESS_LOW ? 'low' : null);
// The tool type that gives each check its evidence (vendored engine/panels/compliance.js SOURCE, by capability; the
// examples are inspectors in engine/stack-catalog.js with that capability). The readiness list names it per check.
const CHECK_CAPS = Object.freeze({ privMfa: ['identity'], mfa: ['identity'], leavers: ['identity'], stale: ['identity'], adminAcct: ['identity'],
  malware: ['security', 'management'], edrAll: ['security'], os: ['management'], patch: ['management'], encrypt: ['management', 'security'], hostFw: ['management'], assets: ['management', 'network'],
  boundary: ['network'], dmarc: ['dns'], training: ['awareness'], backup: ['backup'] });
function toolTypeOf(key, t = I18N.EN()) {
  const caps = CHECK_CAPS[key] || [];
  if (!caps.length) return '';
  const names = caps.map(c => t(`model.connect.cap.${c}`));
  return names.length === 1 ? names[0] : t('model.connect.either', { first: names[0], second: names.slice(1).join(', ') });
}
const OUTSIDE_TYPES = Object.freeze(['policy', 'physical', 'assessor', 'integration']);
const OUTSIDE_OWNERS = Object.freeze(['client', 'msp', 'third']);
const OWNER_OF = Object.freeze({ policy: 'client', physical: 'client', assessor: 'third', integration: 'msp' });
// Inferred from the pack's words until packs carry an `outside` block (request to the packs owner, notes mf-report-content).
const PHYSICAL_RE = /\bphysical|premises|\bfacilit(?:y|ies)\b|\bvisitors?\b|\bCCTV\b|\bbadges?\b|media destruction|secure areas?\b|environmental threats/i;

// Pack row extras carried onto a locked control (only when the row has them).
function rowExtras(row) {
  const out = {};
  if (!row) return out;
  if (Array.isArray(row.context) && row.context.length) out.context = row.context.map(String);
  // engine-truth M6: caveats the pack states on the row (e.g. MFA read as registration, not enforcement).
  if (Array.isArray(row.caveats) && row.caveats.length) out.caveats = row.caveats.filter(x => typeof x === 'string' && x.trim()).map(x => x.trim());
  const o = row.outside;
  if (o && typeof o === 'object') {
    const v = {};
    if (OUTSIDE_TYPES.includes(o.type)) v.type = o.type;
    if (OUTSIDE_OWNERS.includes(o.owner)) v.owner = o.owner;
    if (typeof o.evidence === 'string' && o.evidence.trim()) v.evidence = o.evidence.trim();
    if (Object.keys(v).length) out.outsidePack = v;
  }
  return out;
}

// engine-truth (optional): every source behind a check, with its as-of date and system ID. Accepts the shapes the
// engine may give ({ lpId|systemId|system|id, inspector|type|tool, name, asOf|lastGood|at, days }); absent → [].
function sourceItemsOf(c) {
  const items = c && c.sources && Array.isArray(c.sources.items) ? c.sources.items : [];
  return items.filter(i => i && typeof i === 'object').map(i => {
    const id = [i.systemId, i.lpId, i.system, i.id].find(v => (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.trim()));
    const asOf = [i.asOf, i.lastGood, i.at, i.date].find(v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v));
    return { id: id == null ? null : String(id), inspector: String(i.inspector || i.type || i.tool || ''), name: typeof i.name === 'string' ? i.name : '', asOf: asOf ? day(asOf) : null, days: Number.isFinite(i.days) ? i.days : null,
      used: i.used !== false, role: i.role === 'evidence' || i.role === 'population' ? i.role : null, stale: i.stale === true };
  });
}

// engine-truth M4 (optional fields): a device check's endpoints seen, and the cap unmanaged endpoints put on a PASS.
const fin = v => (Number.isFinite(v) ? v : 0);
function estateOf(e) {
  if (!e || typeof e !== 'object' || !Number.isFinite(e.seen)) return null;
  return { seen: e.seen, managed: fin(e.managed), unmanaged: fin(e.unmanaged), evaluated: fin(e.evaluated), notChecked: fin(e.notChecked) };
}
function estateCapOf(cap, t = I18N.EN()) {
  if (!cap || typeof cap !== 'object' || !String(cap.text || '').trim()) return null;
  return { code: String(cap.code || ''), n: fin(cap.n), of: fin(cap.of), text: EDITIONS.sentenceOf(t.src(String(cap.text).trim())) };
}
// engine-truth's coverage per framework, or null when the module is missing or refuses this roll-up.
function coverageOf(r, loaded) {
  if (!COVERAGE || typeof COVERAGE.coverage !== 'function') return null;
  try { return COVERAGE.coverage(r, loaded); } catch { return null; }
}

// The export file name's framework part: each pack's key (its short code), in report order, joined by "-".
function fileCodeOf(packIds, loaded) {
  return (packIds || []).map(id => String(((loaded && loaded.packs && loaded.packs[id]) || {}).key || id)).filter(Boolean).join('-');
}

// Endpoints seen that no device result covers: engine-truth's population numbers when present, else the asset check.
function unmanagedOf(snapshot) {
  const pe = snapshot && snapshot.population && snapshot.population.endpoints;
  if (pe && Number.isFinite(pe.unmanaged)) return { count: pe.unmanaged, seen: Number.isFinite(pe.seen) ? pe.seen : null };
  const a = (snapshot.checks || []).find(c => c && c.key === 'assets');
  const p = a && a.pop;
  if (!p || a.unread || a.status === 'none' || !Number.isFinite(p.inScope) || !Number.isFinite(p.passing)) return null;
  return { count: Math.max(0, p.inScope - p.passing), seen: p.inScope };
}
const isDeviceCheck = k => !!(k && k.pop && /endpoint/i.test(String(k.pop.unit || '')) && k.key !== 'assets');

// A pack row's own "evidence to supply" sentence is pack English; the locale files carry it under
// model.outside.packEvidence.<id> (matched on the English text), so a translated report prints it in its language.
// A sentence with no locale entry prints as the pack wrote it.
const PACK_EVIDENCE_KEYS = (() => {
  const en = I18N.load('en'), m = new Map();
  for (const [k, v] of Object.entries(en)) if (k.startsWith('model.outside.packEvidence.')) m.set(String(v).trim(), k);
  return m;
})();
function packEvidenceIn(text, t) {
  if (!text) return '';
  const k = PACK_EVIDENCE_KEYS.get(text.trim());
  return k ? t(k) : text;
}

function outsideTypeOf(c) {
  const p = c.outsidePack || {};
  if (p.type) return p.type;
  if (c.assessorTest || (c.prep || []).length) return 'assessor';
  if (PHYSICAL_RE.test(`${c.name} ${c.gap || ''}`)) return 'physical';
  return c.rating === 'not_assessed' ? 'integration' : 'policy';
}

function monitoringInto(L, snapshot, t = I18N.EN(), cov = null) {
  const unmanaged = unmanagedOf(snapshot);
  for (const c of Object.values(L.controls)) {
    c.monitored = MONITORED.has(c.rating);
    if (c.monitored) continue;
    const type = outsideTypeOf(c);
    const owner = (c.outsidePack && c.outsidePack.owner) || OWNER_OF[type];
    const m = c.mark && c.mark.kind === 'attested' ? c.mark : null;
    let state = 'needed', stateText;
    if (m && m.expired) { state = 'expired'; stateText = t('model.outside.state.expired', { who: m.who, until: m.until }); }
    else if (m) { state = 'attested'; stateText = t('model.outside.state.attested', { who: m.who, date: m.date, until: m.until }); }
    else stateText = t(c.status === 'awaiting' || c.status === 'expired' ? 'model.outside.state.awaiting' : 'model.outside.state.needed');
    if (m && m.document) stateText = `${stateText} ${t('model.outside.state.received', { document: m.document })}`;
    c.outside = {
      type, typeLabel: t(`model.outside.type.${type}`), owner, ownerLabel: t(`model.outside.owner.${owner}`),
      evidence: packEvidenceIn((c.outsidePack && c.outsidePack.evidence) || '', t) || t(`model.outside.evidence.${type}`),
      why: c.gap || t('model.outside.noGap'), state, stateText, need: c.rating === 'attest' ? 'statement' : 'other',
    };
  }
  for (const fw of L.frameworks) {
    const cs = fw.controls.map(k => L.controls[k]).filter(Boolean);
    const mon = Object.fromEntries([...BUCKETS, 'total'].map(b => [b, 0]));
    const out = Object.fromEntries([...BUCKETS, 'total'].map(b => [b, 0]));
    for (const c of cs) { const g = c.monitored ? mon : out; g[bucketOf(c)] += 1; g.total += 1; if (c.status === 'risk') g.fail += 1; }
    const f = k => L.facts[`fw.${fw.id}.${k}`];
    const total = f('total'), achieved = f('evidenced');
    const statement = cs.filter(c => !c.monitored && c.rating === 'attest').length;
    const other = out.total - statement;
    const full = cs.filter(c => c.rating === 'full' && EVIDENCED.has(c.status)).length;
    for (const b of [...BUCKETS, 'total']) { L.facts[`fw.${fw.id}.mon.${b}`] = mon[b]; L.facts[`fw.${fw.id}.out.${b}`] = out[b]; }
    Object.assign(L.facts, { [`fw.${fw.id}.method`]: mon.total, [`fw.${fw.id}.outside`]: out.total, [`fw.${fw.id}.statement`]: statement, [`fw.${fw.id}.otherSource`]: other, [`fw.${fw.id}.fullTested`]: full });
    const unit = n => t.unit(fw.unit, n);
    const noData = Math.max(0, mon.total - achieved);
    // Population: endpoints seen that no device result covers, for a framework whose tested controls read devices.
    // engine-truth's population numbers when it gives them for this framework (the endpoints its device results stand
    // on, against every endpoint seen); else the asset check, for a framework whose tested rows read devices.
    const cv = cov && cov[fw.id] ? cov[fw.id] : null;
    const devices = cs.some(c => c.monitored && ((c.checks || []).some(k => isDeviceCheck(L.checks[k])) || (c.context || []).length));
    const pd = cv && cv.population ? cv.population.devices : undefined;
    const population = pd !== undefined
      ? (pd && fin(pd.unmanaged) > 0 ? { unmanaged: pd.unmanaged, seen: Number.isFinite(pd.seen) ? pd.seen : null, evaluated: fin(pd.evaluated), notChecked: fin(pd.notChecked) } : null)
      : unmanaged && unmanaged.count > 0 && devices ? { unmanaged: unmanaged.count, seen: unmanaged.seen } : null;
    const readiness = readinessOf(achieved, total);
    const lines = {
      tested: achieved === 0 ? t('model.cov.testedZero', { total, unit: unit(total), method: mon.total })
        : full ? t('model.cov.testedSome', { achieved, total, unit: unit(total), full }) : t('model.cov.testedNone', { achieved, total, unit: unit(total) }),
      noData: achieved > 0 && noData ? t('model.cov.noData', { count: noData }) : '',
      outside: !out.total ? '' : statement && other ? t('model.cov.outside', { outside: out.total, statement, other })
        : statement ? t('model.cov.outsideStatement', { count: out.total }) : t('model.cov.outsideOther', { count: out.total }),
      population: population ? t('model.cov.population', { count: population.unmanaged }) : '',
    };
    const name = fw.name;
    fw.monitoring = {
      total, evidenced: achieved, method: mon.total, full, noData, outside: out.total, statement, other, monitored: mon, notMonitored: out, population, readiness, lines,
      // engine-truth's three numbers (null when coverage.js is absent): method, results (its `achieved`: renamed, the E8
      // guard-rail keeps that word out of the model), population, states.
      numbers: cv ? clone({ method: cv.method, results: cv.achieved, population: cv.population, states: cv.states }) : null,
      warning: readiness === 'none' ? (achieved === 0 ? t('model.cov.warnNone', { name }) : t('model.cov.warnFew', { achieved, total, unit: unit(total), name })) : readiness === 'low' ? t('model.cov.warnLow', { achieved, total, unit: unit(total), name }) : '',
      title: readiness === 'none' ? t('model.readiness.title', { name }) : name,
      tile: out.total ? { value: t('render.nOfM', { n: out.total, m: total }), text: t('model.cov.tile', { name: shortName(name), unit: unit(total), statement, other }) } : null,
      // The readiness gate's "connect these tools" list: checks behind this framework's tested controls with no current evidence.
      connect: [...new Set(cs.filter(c => c.monitored).flatMap(c => c.checks || []))].filter(k => L.checks[k] && (L.checks[k].unread || L.checks[k].status === 'none')),
    };
    // Re-check: the tool type to connect for each of those checks ("an endpoint protection platform such as …").
    for (const k of fw.monitoring.connect) if (!L.checks[k].toolType) L.checks[k].toolType = toolTypeOf(k, t);
    // The cover's and the results' first coverage sentence (was "Liongard evidences N of M <unit>": an overclaim, M9).
    fw.coverage.line = lines.tested;
  }
}

// S9: per strategy, and one overall line capped by the weakest strategy. Only the three qualified forms.
const LEVEL = { notMet: 0, notShown: 1, indicated: 2 };
function strategyOf(L, fw, keys, t = I18N.EN()) {
  const ST = t.en ? STRATEGY : strategyFor(t);
  const rows = keys.map(k => {
    const c = L.controls[k];
    const level = c.status === 'fail' || c.status === 'risk' ? 'notMet'
      : c.status === 'pass' && c.rating === 'full' ? 'indicated' : 'notShown';
    c.indicative = ST[level](ST.short);
    return { key: k, level, indicative: c.indicative, evidenceType: c.evidenceType };
  });
  const worst = rows.reduce((w, r) => (LEVEL[r.level] < LEVEL[w] ? r.level : w), rows.length ? 'indicated' : 'notShown');
  return { target: ST.target, short: ST.short, overall: ST[worst](ST.target), level: worst, rows };
}

// S8: a principal requirement with sub-requirements prints "see sub-requirements" instead of its own chip (owner Q4);
// the summary grid counts each requirement's rows per status word (every word that occurs; no roll-up word).
function gridOf(L, fw, keys, t = I18N.EN()) {
  const ids = keys.map(k => L.controls[k]);
  for (const c of ids) {
    const subs = ids.filter(x => x !== c && String(x.group) === String(c.group) && x.id.startsWith(`${c.id}.`)).map(x => x.key);
    if (subs.length) { c.subRows = subs; c.principalText = t('model.seeSub'); }
  }
  const supers = new Map();
  for (const s of fw.report.superGroups || []) for (const g of s.groups) supers.set(String(g), s.title);
  const groups = new Map();
  for (const c of ids) {
    const g = String(c.group);
    if (!groups.has(g)) groups.set(g, { group: g, title: fw.groups[c.group] || g, superGroup: supers.get(g) || null, counts: {}, rows: 0 });
    if (c.subRows) continue;
    const e = groups.get(g);
    const w = baseWord(c.word);
    e.counts[w] = (e.counts[w] || 0) + 1;
    e.rows += 1;
  }
  return { heading: t('model.gridHeading'), words: LEGEND_KEYS.map(([w]) => w), rows: [...groups.values()] };
}

// L13: the frameworks screen sends a Recommended framework left out with no reason as the neutral scope line
// (packs/recommend.json `alsoRelevant`) or flags it `alsoRelevant: true`; an empty reason reads the same way.
const ALSO_RELEVANT_RE = /^\s*(?:also relevant,? available on request\.?)?\s*$/i;
const alsoRelevant = x => !!x && (x.alsoRelevant === true || ALSO_RELEVANT_RE.test(String(x.reason == null ? '' : x.reason)));

// L19: inspector counts with one definition each (see TEXT.inspectors).
function inspectorFacts(sources) {
  const rows = (sources || []).filter(Boolean);
  const active = rows.filter(r => r.health !== 'Inactive');
  return { 'sources.active': active.length, 'sources.current': active.filter(r => r.health === 'Fresh' || r.health === 'Due').length };
}

// Who declared the scope: a current "yes" to GV-11 ("The systems in scope are declared"), else null.
function scopeOf(register, now) {
  const g = register && register.governance && Object.hasOwn(register.governance, SCOPE_LCC) ? register.governance[SCOPE_LCC] : null;
  if (!g || g.answer !== 'yes' || !g.who) return null;
  if (g.expires && Date.parse(`${g.expires}T00:00:00.000Z`) < Date.parse(now)) return null;
  return { who: g.who, role: g.role || '', date: g.date };
}

// The overlay on a control, as printed (never a result: rollup.js decided the status).
function markView(c) {
  const m = c.mark;
  if (!m) return null;
  if (m.state === 'exception') {
    return { kind: 'risk', approver: m.approver || '', reason: m.reason || '', compensating: m.compensating || '', until: day(m.until), expired: !!m.expired, recordedBy: m.by || '' };
  }
  return { kind: 'attested', who: m.who || '', role: m.role || '', document: m.document || '', date: day(m.at), until: day(m.until), expired: !!m.expired, superseded: !!m.superseded, via: m.via || null, recordedBy: m.by || '' };
}

// ---------- MSP layer views ----------
function labels(msp, t = I18N.EN()) {
  const who = msp || t('model.yourItProvider');
  return {
    narrative: t('model.label.narrative', { who }), template: t('model.label.template'), commentary: t('model.label.commentary', { who }),
    finding: t('model.label.finding', { who }), recommendation: t('model.label.recommendation', { who }), reason: t('model.label.reason', { who }),
    plan: t('model.label.plan', { who }), planTemplate: t('model.label.planTemplate', { who }),
  };
}

// The rule-written starter (pattern: engine/panels/compliance.js summary). Only locked values; no posture score.
function starterText(L, packIds, t = I18N.EN()) {
  const TX = t.en ? TEXT : textOf(t);
  const f = L.facts;
  const tech = Object.values(L.checks).filter(c => c.key !== 'evidence');
  const fails = tech.filter(c => !c.unread && c.status === 'fail');
  const none = tech.filter(c => c.unread || c.status === 'none');
  // L9: "connect a tool" only for checks no connected system covers; the others say their system hasn't reported.
  const noSource = none.filter(c => !EDITIONS.hasSource(c));
  const quiet = none.filter(c => EDITIONS.hasSource(c));
  // L19: inline lists are de-duplicated and capped at 3 + "and N more"; every count names its unit.
  const list = cs => EDITIONS.capList(cs.map(c => c.name), { sep: '; ', t });
  // Re-check: an evidence readiness report says what it is and what to connect; no "0 of 0 checks pass".
  if (readyAll(L)) {
    return [
      ...packIds.map(id => {
        const fw = L.frameworks.find(x => x.id === id);
        const mo = fw && fw.monitoring;
        return mo ? t('model.starter.ready', { name: fw.name, achieved: mo.evidenced, total: mo.total, unit: t.unit(fw.unit, mo.total), method: mo.method, outside: mo.outside }) : '';
      }),
      noSource.length ? t('model.starter.noSource', { count: noSource.length, list: list(noSource) }) : '',
      quiet.length ? t('model.starter.quiet', { count: quiet.length, list: list(quiet) }) : '',
      TX.closing,
    ].filter(Boolean).join('\n\n');
  }
  const lines = [
    t('model.starter.checks', { pass: f['checks.pass'], read: f['checks.read'], part: f['checks.part'] ? t('model.starter.inPart', { count: f['checks.part'] }) : '', fails: fails.length ? t('model.starter.fails', { list: list(fails) }) : t('model.starter.noFail') }),
    f['checks.pass'] || f['checks.part'] ? TX.checksVsControls : '',
    ...packIds.map(id => {
      const fw = L.frameworks.find(x => x.id === id);
      if (!fw) return '';
      const g = n => f[`fw.${id}.${n}`];
      return t('model.starter.fwTests', { name: fw.name, evidenced: g('evidenced'), total: g('total'), unit: t.unit(fw.unit, g('total')), pass: g('pass'), part: g('part'), fail: g('fail'),
        risk: g('risk') ? t('model.starter.risk', { count: g('risk') }) : '', attested: g('attestedAll'), unitAttested: t.unit(fw.unit, g('attestedAll')), open: g('awaitingAll') + g('na') });
    }),
    noSource.length ? t('model.starter.noSource', { count: noSource.length, list: list(noSource) }) : '',
    quiet.length ? t('model.starter.quiet', { count: quiet.length, list: list(quiet) }) : '',
    TX.closing,
  ];
  return lines.filter(Boolean).join('\n\n');
}

// One block as the model shows it: origin, label, author, time, carried state and whether its cited facts changed.
function blockView(b, { kind, label, model, controlKey = null, t = I18N.EN() }) {
  const statusNow = controlKey && model.locked.controls[controlKey] ? model.locked.controls[controlKey].status : null;
  const carried = b.carried ? {
    fromReportId: b.carried.fromReportId, fromVersion: b.carried.fromVersion, confirmed: !!b.carried.confirmed,
    label: t('model.carried', { version: b.carried.fromVersion }), statusThen: b.carried.statusThen || null, statusNow,
    statusChanged: !!(b.carried.statusThen && statusNow && b.carried.statusThen !== statusNow),
  } : null;
  const hash = evidenceHash(model, b.cites);
  return {
    id: b.id, kind, origin: b.origin || 'msp', label, text: b.text, author: b.author || '', at: b.at || '', cites: b.cites || [],
    controlKey, evidenceHash: b.evidenceHash || null, currentHash: hash, evidenceChanged: !!(b.evidenceHash && b.evidenceHash !== hash), carried,
  };
}
const exportable = b => !(b.carried && !b.carried.confirmed);

// ---------- Sections ----------
// L6: nothing to fix = an IN PART check whose population shows every counted item passing (its reason prints control
// by control). A FAIL is always a finding.
const nothingToFix = c => !!(c.status === 'partial' && c.pop && Number.isFinite(c.pop.evaluated) && c.pop.evaluated > 0 && c.pop.passing >= c.pop.evaluated);
const STATUS_ORDER = { fail: 0, risk: 0, partial: 1 };
// L6 plan order: severity and status first, then controls lifted, then number affected (then the key, for stability).
const planOrder = L => (a, b) => SEV_ORDER.indexOf(a.severity) - SEV_ORDER.indexOf(b.severity)
  || (STATUS_ORDER[a.status] ?? 2) - (STATUS_ORDER[b.status] ?? 2)
  || b.controls.length - a.controls.length
  || (L.facts[`check.${b.key}.failing`] || 0) - (L.facts[`check.${a.key}.failing`] || 0)
  || a.key.localeCompare(b.key);

// Key findings (D21, L6): each failing or in-part check with something to fix, in plan order. L19: `toFix` names the
// unit ("17 people to fix").
function findingsOf(L, t = I18N.EN()) {
  return Object.values(L.checks).filter(c => c.key !== 'evidence' && !c.unread && (c.status === 'fail' || c.status === 'partial') && !nothingToFix(c))
    .map(c => {
      const n = L.facts[`check.${c.key}.failing`];
      return { key: c.key, name: c.name, word: c.word, status: c.status, severity: c.severity, affected: n != null ? `check.${c.key}.failing` : null,
        toFix: Number.isFinite(n) && n > 0 ? EDITIONS.toFixText(n, c.pop && c.pop.unit, t) : '',
        population: c.population, controls: c.controls.filter(k => OPEN.has(L.controls[k].status)), frameworks: c.frameworks,
        // Re-check (cybersecurity N2): the asset check is the population behind the unmanaged-endpoints cap: it limits
        // every control whose device check carries that cap, even when none of its own controls is open.
        limits: c.key === 'assets' ? Object.values(L.controls).filter(ct => (ct.checks || []).some(k => L.checks[k] && L.checks[k].estateCap)).map(ct => ct.key) : [] };
    })
    .sort(planOrder(L));
}

// S12: checks behind a FAIL, IN PART or RISK ACCEPTED row that the primary framework flags `autoFail` go first, in plan
// order; the rest keep plan order. Such a finding carries `autoFail: [controlKey]`. No flag in the primary: unchanged.
function autoFailFirst(L, list) {
  const prim = L.frameworks.find(f => f.primary);
  const rows = prim ? prim.controls.map(k => L.controls[k]).filter(c => c && c.autoFail && OPEN.has(c.status)) : [];
  if (!rows.length) return list;
  const by = new Map();
  for (const c of rows) for (const k of c.checks || []) by.set(k, [...(by.get(k) || []), c.key]);
  const first = list.filter(f => by.has(f.key)).map(f => ({ ...f, autoFail: by.get(f.key) }));
  return [...first, ...list.filter(f => !by.has(f.key))];
}
// "Cyber Essentials v3.3 (Danzell)" → "Cyber Essentials v3.3" for a sentence.
const shortName = n => String(n || '').replace(/\s*\([^)]*\)\s*$/, '').trim() || String(n || '');
const deliveryFor = t => Object.freeze({ internal: t('model.delivery.internal'), external: t('model.delivery.external') });
const DELIVERY = deliveryFor(I18N.EN());

// L20: the executive summary leads with the top risks in plain English (locked: from the checks only), then what the MSP
// will do this quarter (MSP text, or a suggested line), then what is needed from the client, then the coverage tiles.
const TOP_RISKS = 3;
function topRisks(L, findingChecks, t = I18N.EN()) {
  const out = [];
  for (const f of findingChecks) {
    if (out.length >= TOP_RISKS) break;
    const r = EDITIONS.riskOf(L.checks[f.key], t);
    if (r) out.push({ key: f.key, name: f.name, word: f.word, status: f.status, severity: f.severity, text: r.text, why: r.why, controls: f.controls.length });
  }
  const none = Object.values(L.checks).filter(c => c.key !== 'evidence' && (c.unread || c.status === 'none'));
  if (out.length < TOP_RISKS && none.length) {
    out.push({ key: null, name: t('model.noCurrentEvidence'), word: 'NO EVIDENCE', status: 'none', severity: null, controls: 0,
      text: t('model.risk.none', { count: none.length, list: EDITIONS.capList(none.map(c => c.name), { sep: '; ', t }) }),
      why: t('model.risk.noneWhy') });
  }
  return out;
}
// Re-check: every framework in the report is an evidence readiness report.
const readyAll = L => !!(L.frameworks.length && L.frameworks.every(f => f.monitoring && f.monitoring.readiness === 'none'));
// The suggested "this quarter" line (template origin; the MSP replaces it with the `plan` edit).
function planText(findingChecks, who, t = I18N.EN(), { ready = false } = {}) {
  if (ready) return t('model.plan.ready', { who: `${who[0].toUpperCase()}${who.slice(1)}` });
  const acts = [...new Set(findingChecks.map(f => (Object.hasOwn(EDITIONS.ACTION, f.key) ? t(`editions.action.${f.key}`) : null)).filter(Boolean))].slice(0, TOP_RISKS);
  if (!acts.length) return t('model.plan.keep', { who: `${who[0].toUpperCase()}${who.slice(1)}` });
  const joined = acts.length === 1 ? acts[0] : t('editions.list.last', { head: acts.slice(0, -1).join(t('editions.list.sep')), last: acts[acts.length - 1] });
  return t('model.plan.start', { who, list: joined });
}
// What is needed from the client, from "What we need from you" (counts with their units).
function askText({ awaiting, risks, gov, other = [], listed = true }, t = I18N.EN()) {
  const ctl = awaiting.reduce((n, a) => n + a.controls.length, 0);
  const oth = (other || []).reduce((n, a) => n + a.controls.length, 0);
  const parts = [
    gov.length ? t('model.ask.gov', { count: gov.length }) : '',
    ctl ? t('model.ask.controls', { count: ctl }) : '',
    oth ? t('model.ask.other', { count: oth }) : '',
    risks.length ? t('model.ask.risks', { count: risks.length }) : '',
  ].filter(Boolean);
  if (!parts.length) return t('model.ask.none');
  const joined = parts.length === 1 ? parts[0] : t('editions.list.last', { head: parts.slice(0, -1).join(t('editions.list.sep')), last: parts[parts.length - 1] });
  return t('model.ask.sentence', { list: `${joined[0].toUpperCase()}${joined.slice(1)}` }) + (listed ? t('model.ask.listed') : '');
}

function sectionsOf(model, { draft, loaded, profile, template, lab, priorModel, t = I18N.EN() }) {
  const L = model.locked;
  const TX = t.en ? TEXT : textOf(t);
  const ready = readyAll(L);
  const ids = draft.frameworks.filter(id => L.frameworks.some(f => f.id === id));
  const hidden = new Map(draft.hiddenGroups.map(h => [`${h.packId}|${h.group}`, h]));
  const open = [], excluded = [];
  const controlsSec = { rows: (template.controls && template.controls.rows) || 'collapsed', frameworks: [] };
  for (const fw of L.frameworks) {
    const groups = new Map();
    for (const key of fw.controls) {
      const c = L.controls[key];
      const h = hidden.get(`${fw.id}|${c.group}`);
      if (h) {
        c.hidden = true;
        if (OPEN.has(c.status)) open.push({ key, reason: t('model.open.reason', { group: fw.groups[c.group] || c.group, word: t.status(c.word) }) });
        else excluded.push({ key, reason: h.reason, label: lab.reason, reasonBlock: `reason:${fw.id}|${c.group}` });
        continue;
      }
      c.hidden = false;
      if (!groups.has(c.group)) groups.set(c.group, { group: c.group, title: fw.groups[c.group] || String(c.group), rows: [] });
      groups.get(c.group).rows.push(key);
    }
    // S10: a framework with a report block gets the per-group line "N of M <unit> with technical evidence".
    if (fw.report) {
      for (const g of groups.values()) {
        const ev = g.rows.filter(k => EVIDENCED.has(L.controls[k].status)).length;
        Object.assign(g, { evidenced: ev, total: g.rows.length, line: t('model.groupLine', { evidenced: ev, total: g.rows.length, unit: t.unit(fw.unit, g.rows.length) }) });
      }
    }
    controlsSec.frameworks.push({ packId: fw.id, name: fw.name, groups: [...groups.values()], ...(fw.report ? { view: fw.report.view } : {}) });
  }

  // Key findings: each failing or in-part check once, with the controls it hits across frameworks (D21).
  // FIX-A A11: the inspector-freshness check ('evidence') is the MSP's own upkeep, not a client finding: it is left out
  // of Key findings and Recommendations in both editions and shown only in Appendix A ("Evidence upkeep").
  // L6: a check with nothing to fix (every item it counted passes: "28 of 28") stays out of Key findings, the plan and
  // the CSV; it prints control by control, with its reason. Order: severity, then result (FAIL before IN PART), then
  // controls lifted, then number affected.
  const findingChecks = findingsOf(L, t);
  // S12: the checks behind a FAIL or IN PART row the primary framework flags `autoFail` lead Key findings.
  const keyFindings = autoFailFirst(L, findingChecks);
  // S19: in a report whose primary framework has a report block, a check that framework does not cite is an advisory
  // note ("not a <framework> requirement"), e.g. backup in a Cyber Essentials-primary report.
  const prim = L.frameworks.find(f => f.primary && f.report) || null;
  const primChecks = prim ? new Set(prim.controls.flatMap(k => (L.controls[k] && L.controls[k].checks) || [])) : null;
  const advisory = checks => !!(primChecks && checks.length && checks.every(k => !primChecks.has(k)));

  // Recommendations: "fix once, improve many": the open checks ordered by how many controls they would lift.
  const recIds = model.recommendations.map(r => r.id);
  const linked = new Set();
  const groupsRec = [...findingChecks].sort(planOrder(L))
    .map(c => {
      const recs = model.recommendations.filter(r => r.checks.includes(c.key)).map(r => r.id);
      recs.forEach(x => linked.add(x));
      return { check: c.key, name: c.name, improves: c.controls.length, frameworks: c.frameworks, controls: c.controls, recs, ...(advisory([c.key]) ? { advisory: true } : {}) };
    });
  if (prim) for (const r of model.recommendations) if (advisory(r.checks || [])) r.advisory = true;
  // S17: checks that pass, with the controls they support. Locked (from the roll-up only).
  const working = {
    line: TX.working, empty: TX.workingEmpty,
    checks: Object.values(L.checks).filter(c => c.key !== 'evidence' && !c.unread && c.status === 'pass')
      .map(c => ({ key: c.key, name: c.name, word: c.word, population: c.population, controls: [...c.controls], frameworks: [...c.frameworks] }))
      .sort((a, b) => b.controls.length - a.controls.length || a.key.localeCompare(b.key)),
  };

  // What we need from the client: attestations, risks to sign off again, governance questions unanswered.
  const awaiting = L.frameworks.map(fw => ({ packId: fw.id, controls: fw.controls.filter(k => ['awaiting', 'expired'].includes(L.controls[k].status) && !L.controls[k].assessorTest) })).filter(x => x.controls.length);
  // Must-fix report-content: NOT TESTED BY LIONGARD controls are requests too (evidence from another source), with
  // who closes each one (cybersecurity 2.2(2): they were orphaned).
  const notTested = L.frameworks.map(fw => ({ packId: fw.id, controls: fw.controls.filter(k => { const c = L.controls[k]; return c.status === 'na' && !c.noEvidence && !c.monitored; }) })).filter(x => x.controls.length);
  const risks = Object.values(L.controls).filter(c => c.mark && c.mark.kind === 'risk').map(c => ({ key: c.key, until: c.mark.until, expired: c.mark.expired }))
    .filter(x => x.expired || Date.parse(`${x.until}T00:00:00.000Z`) - Date.parse(model.meta.builtAt) < 30 * 864e5);
  const gov = [];
  for (const lcc of (loaded.common.controls || []).filter(c => c.kind === 'governance' && !c.deprecated)) {
    const packs = ids.filter(id => {
      const p = loaded.packs[id];
      return (p.governance || []).some(g => g.lcc === lcc.id) || p.controls.some(r => (r.lccs || []).includes(lcc.id));
    });
    if (!packs.length) continue;
    const ans = model.register.governance[lcc.id];
    const expired = ans && Date.parse(`${ans.expires}T00:00:00.000Z`) < Date.parse(model.meta.builtAt);
    if (!ans || expired) gov.push({ lcc: lcc.id, name: lcc.name, packs, expired: !!expired });
  }

  const sp = draft.signoff.preparedBy || { name: '', role: '' };
  const rv = draft.signoff.reviewedBy;
  const same = rv && sp.name && rv.name.trim().toLowerCase() === sp.name.trim().toLowerCase();
  const signoff = {
    preparedBy: sp, reviewedBy: rv || null, clientAck: draft.signoff.clientAck,
    line: same ? t('model.signoff.same', { name: sp.name }) : sp.name ? `${t('model.signoff.prepared', { name: sp.name })}${rv ? t('model.signoff.reviewed', { name: rv.name }) : ''}` : '',
  };

  const content = {
    cover: {
      heading: draft.title === EDITS.DEFAULT_TITLE ? t('edits.defaultTitle') : draft.title, client: model.client.name, msp: model.msp.name, period: draft.cover.period,
      classification: draft.cover.classification || t('model.classification', { client: model.client.name || t('model.theClient') }),
      frameworks: L.frameworks.map(f => ({ packId: f.id, name: f.name, edition: f.edition, version: f.version, primary: f.primary, coverage: f.coverage })),
      vertical: profile ? profile.vertical || null : null, regions: profile && Array.isArray(profile.countries) ? profile.countries : [],
      evidenceAsOf: L.basis.pulledOn, preparedBy: signoff.line, version: model.meta.version, supersedes: model.meta.supersedes,
      notCertification: TX.notCertification, provenance: L.basis.provenance,
    },
    // L13: a Recommended framework left out with no reason of the MSP's is listed neutrally (kind 'available'), never as
    // "Excluded by <MSP>"; one left out with a reason keeps the MSP's reason (kind 'excluded').
    basis: { ref: 'basis', removed: draft.removed.map(x => ({ packId: x.packId, name: (loaded.packs[x.packId] || {}).name || x.packId, kind: alsoRelevant(x) ? 'available' : 'excluded', reasonBlock: `reason:removed|${x.packId}` })) },
    summary: {
      // L20: risks first, then the MSP's plan for the quarter, then the client's part; the coverage tiles follow.
      // Re-check: a readiness report has no "Top risks" (nothing was read): it says what to connect instead.
      ...(ready ? { readiness: true, risks: null } : { risks: topRisks(L, findingChecks, t) }),
      plan: model.blocks.plan ? 'plan' : null,   // the key in model.blocks
      ask: { label: t('model.askLabel'), text: askText({ awaiting, risks, gov, other: notTested, listed: draft.sections.some(x => x.id === 'needs' && x.on !== false) }, t) },
      // Must-fix report-content: per framework, how much is outside what Liongard monitors (count tiles, never a %).
      outside: L.frameworks.filter(f => f.monitoring && f.monitoring.tile).map(f => ({ packId: f.id, refs: [`fw.${f.id}.outside`, `fw.${f.id}.total`], value: f.monitoring.tile.value, text: f.monitoring.tile.text })),
      legendNote: t('model.legendPointer'),
      explain: !ready && (L.facts['checks.pass'] || L.facts['checks.part']) ? TX.checksVsControls : '',
      facts: [
        ...(ready ? [] : [{ label: t('model.fact.checksPassing'), refs: ['checks.pass', 'checks.read'], text: t('render.nOfM', { n: L.facts['checks.pass'], m: L.facts['checks.read'] }) },
          { label: t('model.fact.noEvidence'), refs: ['checks.none'], text: t.num(L.facts['checks.none']) }]),
        ...L.frameworks.map(f => ({ label: f.name, refs: [`fw.${f.id}.evidenced`, `fw.${f.id}.total`], text: f.coverage.line })),
      ],
      narrative: model.blocks.narrative ? model.blocks.narrative.id : null,
    },
    changes: priorModel ? { prior: { reportId: priorModel.meta.reportId, version: priorModel.meta.version, builtAt: priorModel.meta.builtAt, evidenceAsOf: priorModel.locked.basis.pulledOn } } : null,
    results: { rows: L.frameworks.map(f => ({ packId: f.id, name: f.name, unit: f.unit, primary: f.primary, refs: Object.fromEntries([...COUNTS, 'attestedAll', 'awaitingAll'].map(n => [n, `fw.${f.id}.${n}`])),
      ...(f.report ? { view: f.report.view } : {}), ...(f.strategy ? { strategy: f.strategy } : {}), ...(f.grid ? { grid: f.grid } : {}) })) },
    findings: { checks: keyFindings, msp: model.findings.filter(x => x.status === 'open').map(x => x.id), closed: model.findings.filter(x => x.status === 'closed').map(x => x.id) },
    recommendations: { groups: groupsRec, other: recIds.filter(x => !linked.has(x)), showPrice: !!(template.recommendations && template.recommendations.price),
      ...(prim ? { advisoryLabel: TX.advisory(shortName(prim.name)) } : {}) },
    working,
    needs: { awaiting, risks, governance: gov, notTested },
    controls: controlsSec,
    signoff,
    'appendix-method': { legend: L.basis.legend, glossary: t.en ? GLOSSARY : glossaryOf(t), method: METHOD(L.basis.engine, t), rules: t.en ? METHOD_RULES : t.list('model.methodRules'), attested: TX.attested, vocab: L.basis.vocab, resultHeader: TX.resultHeader },
    'appendix-sources': { ref: 'sources', upkeep: L.checks.evidence ? 'evidence' : null, index: L.evidenceIndex },
    'appendix-technical': {},
    'appendix-open': { open, excluded },
  };
  // S17: a draft saved before the 'working' section existed gets it in its default place.
  return EDITS.mergeSections(draft.sections, EDITS.defaultSections(draft.template)).map(s => {
    const def = EDITS.SECTION[s.id];
    let on = def.locked ? true : s.on !== false;
    let locked = def.locked;
    if (s.id === 'changes' && !priorModel) on = false;                       // only when a prior issued version exists
    if (s.id === 'appendix-technical') on = draft.edition === 'technical';   // follows the edition (D11)
    if (s.id === 'appendix-open' && (open.length || excluded.length)) { on = true; locked = true; }   // 🔒 when not empty
    else if (s.id === 'appendix-open') on = false;
    const title = s.id === 'changes' && priorModel ? t('model.changesSince', { date: day(priorModel.locked.basis.pulledOn) }) : t(`section.${s.id}`);
    // FIX-A A15: "What changed" is available only to a draft that follows an issued version (Run again).
    const available = s.id === 'changes' ? !!(draft.prior && priorModel) : true;
    return { id: s.id, title, band: def.band, locked, on, available, ...(on ? content[s.id] || {} : {}) };
  });
}

// ---------- build ----------
// build(snapshot, loaded, profile, edits, clock, opts) → ReportModel
//   snapshot  report/snapshot.js schema 1 (the frozen evidence)
//   loaded    report/loader.js output (ctx.packs())
//   profile   the client profile (recommend.normaliseProfile shape) or null
//   edits     { draft (edits.js Draft), register (edits.js Register | null), exclusions? (L22: the client's accounts
//             excluded from the MFA counts, report/exclusions.js items; applied to the snapshot before the roll-up) }
//   clock     Date | ISO | { now() } (the report clock: attestation and risk expiry are measured from it, GR-3)
//   opts      { msp: { name }, prior: ReportModel of the last issued version | null,
//               purpose: 'preview' (default) | 'export' (drops unconfirmed carried text, GR-8),
//               paper: { pageSize, region } the MSP Brand paper default (paper.mspOf; L11),
//               gates, limits (roll-up options; tests only) }
function build(snapshot, loaded, profile, edits, clock, opts = {}) {
  if (!snapshot || !Array.isArray(snapshot.checks)) throw new Error('The report needs an evidence snapshot: pull evidence first.');
  if (!loaded || !loaded.packs) throw new Error('The framework packs are unavailable.');
  const draft = edits && edits.draft;
  if (!draft || EDITS.checkDraft(draft).length) throw new Error('The report draft is damaged.');
  if (!draft.frameworks.length) throw new Error('Choose at least one framework for this report.');
  const register = (edits && edits.register) || EDITS.newRegister({ instance: draft.instance, envId: draft.envId });
  const now = EDITS.isoOf(clock);
  const purpose = opts.purpose === 'export' ? 'export' : 'preview';
  const msp = { name: String((opts.msp && opts.msp.name) || '') };
  // i18n: the report language's wording (draft.language; English when none or unknown). Statuses, counts and words
  // in `locked` are the same in every language: only the sentences around them change.
  const t = I18N.translator(draft.language || 'en-GB');
  const TX = t.en ? TEXT : textOf(t);
  const lab = labels(msp.name, t);
  // L22: the MSP's MFA exclusions come out of the two MFA checks' populations before anything is counted.
  const snapshotHash = snapshotHashOf(snapshot);   // re-check: of the stored snapshot, before any exclusion is applied
  const excl = EXCL.apply(snapshot, (edits && edits.exclusions) || [], { msp: msp.name });
  snapshot = excl.snapshot;
  const template = EDITS.TEMPLATES[draft.template] || EDITS.TEMPLATES.qbr;
  const packIds = draft.frameworks.filter(id => loaded.packs[id]);
  const primary = packIds.includes(draft.primary) ? draft.primary : packIds[0] || null;
  const rOpts = { packIds: draft.frameworks, now, ...(opts.gates ? { gates: opts.gates } : {}), ...(opts.limits ? { limits: opts.limits } : {}) };

  // Two passes: the statuses with no control marks pick which register entry applies to a control (risk on a fail,
  // otherwise its attestation); the second pass is the result. Governance answers apply in both.
  const qOnly = EDITS.marksOf({ ...register, attestations: {}, risks: {} }, loaded, packIds);
  for (const k of Object.keys(qOnly)) if (k.startsWith('c:')) delete qOnly[k];
  const base = rollup(snapshot, loaded, { ...rOpts, marks: qOnly });
  const baseStatus = new Map(base.frameworks.flatMap(f => f.controls.map(c => [c.key, c.status])));
  const marks = EDITS.marksOf(register, loaded, packIds, k => baseStatus.get(k));
  const r = rollup(snapshot, loaded, { ...rOpts, marks });

  const { locked, detail, from, to } = lockedOf({ snapshot, loaded, packIds, r, primary, now, register, msp, t });
  exclusionsInto(locked, detail, excl.summary, t);   // L22
  locked.basis.snapshotHash = snapshotHash;
  locked.basis.methodVersion = METHOD_VERSION;
  // FIX-A A4: a control that needs several governance statements and doesn't have them all says how many it has.
  const progress = EDITS.governanceProgress(register, loaded, packIds, now);
  for (const [k, p] of Object.entries(progress)) {
    const c = locked.controls[k];
    if (c && ['awaiting', 'expired', 'na'].includes(c.status) && p.recorded < p.of) c.statements = { recorded: p.recorded, of: p.of, lccs: p.lccs, text: t('model.statements', { recorded: p.recorded, of: p.of }) };
  }
  // L11: the paper size is never null: the per-report choice, else the client's first country, else the MSP Brand default.
  // meta.paper.auto is the size without the per-report choice (the Builder's "Automatic" option).
  const paper = PAPER.resolve({ override: draft.pageSize, profile, msp: opts.paper });
  const autoPaper = PAPER.resolve({ profile, msp: opts.paper });
  const model = {
    schema: SCHEMA, kind: 'lgcr-report',
    meta: {
      reportId: draft.id, version: draft.version, state: draft.state, draft: draft.state !== 'issued', purpose, builtAt: now,
      title: draft.title, template: template.id, templateName: template.name, rows: template.controls.rows,
      showPrice: !!template.recommendations.price, attestationRegister: !!template.attestationRegister, evidenceTimestamps: !!template.evidenceTimestamps,
      edition: draft.edition, language: draft.language,
      pageSize: paper.size, paper: { source: paper.source, country: paper.country, label: paper.label, auto: { size: autoPaper.size, label: autoPaper.label } },
      supersedes: draft.supersedes, prior: draft.prior,
      frameworks: packIds, primary, names: null,
      // Must-fix report-content: every framework's code for the export file name ("CE-PCI-GDPR32"), primary first.
      fileCode: fileCodeOf([primary, ...packIds.filter(id => id !== primary)].filter(Boolean), loaded),
      // Must-fix one-report-per-framework: 'perFramework' (one complete report per framework, report/layout.js) or
      // 'combined'. A one-framework report, or a draft stored before the field, is 'combined'.
      layout: draft.layout === 'perFramework' && packIds.length >= 2 ? 'perFramework' : 'combined',
      // Re-check: every framework is an evidence readiness report (the renderer prints the short readiness document).
      readiness: readyAll(locked),
    },
    client: { name: draft.clientName || (snapshot.env && snapshot.env.Name) || '', envId: draft.envId, instance: draft.instance },
    msp,
    provenance: { line: TX.provenance(from, to), from, to },
    locked,
    register: { attestations: {}, risks: {}, governance: {} },
    blocks: {}, findings: [], recommendations: [], sections: [],
    issues: null,
    // L22: counts only here; the names are in detail.exclusions, kept by editions.apply for the technical edition only.
    exclusions: excl.summary ? exclusionsView(excl.summary) : null,
    detail,
  };
  // Register entries, as shown (who and when; the overlay itself is on each control's `mark`).
  for (const [k, a] of Object.entries(register.attestations || {})) if (locked.controls[k]) model.register.attestations[k] = { ...a, label: t('model.attestedBy', { who: a.who }), recordedLabel: t('model.recordedBy', { who: msp.name || t('model.yourItProvider') }) };
  for (const [k, x] of Object.entries(register.risks || {})) if (locked.controls[k]) model.register.risks[k] = { ...x, label: t('model.riskAcceptedBy', { who: x.approver }) };
  model.register.governance = clone(register.governance || {});
  for (const c of Object.values(locked.controls)) if (c.mark) c.mark.label = c.mark.kind === 'risk' ? t('model.riskAcceptedBy', { who: c.mark.approver }) : t('model.attestedBy', { who: c.mark.who });

  // MSP blocks. The narrative falls back to the rule-written starter when there is none (or, in an export, when the
  // MSP's is a carried item not yet confirmed).
  const keep = b => b && (purpose === 'preview' || exportable(b));
  const starter = { id: 'narrative-starter', origin: 'template', text: starterText(locked, packIds, t), author: '', at: now, cites: ['all'], evidenceHash: null, carried: null };
  const nar = keep(draft.narrative) ? draft.narrative : starter;
  model.blocks.narrative = blockView(nar, { kind: 'narrative', label: nar.origin === 'template' ? lab.template : lab.narrative, model, t });
  // L20: what the MSP will do this quarter: the MSP's text (`plan` edit), else a suggested line from the top risks.
  const planDraft = draft.plan && keep(draft.plan) ? draft.plan : null;
  const plan = planDraft || { id: 'plan-starter', origin: 'template', text: planText(findingsOf(locked, t), msp.name || t('model.yourItProvider'), t, { ready: readyAll(locked) }), author: '', at: now, cites: ['all'], evidenceHash: null, carried: null };
  model.blocks.plan = blockView(plan, { kind: 'plan', label: plan.origin === 'template' ? lab.planTemplate : lab.plan, model, t });
  for (const [k, b] of Object.entries(draft.commentary)) {
    if (!locked.controls[k] || !keep(b)) continue;
    const v = blockView(b, { kind: 'commentary', label: lab.commentary, model, controlKey: k, t });
    model.blocks[`commentary:${k}`] = v;
    locked.controls[k].commentary = `commentary:${k}`;
  }
  for (const x of draft.removed) {
    model.blocks[`reason:removed|${x.packId}`] = alsoRelevant(x)
      ? { id: `reason:removed|${x.packId}`, kind: 'reason', origin: 'template', label: TX.alsoRelevantLabel, text: TX.alsoRelevant, author: '', at: draft.updatedAt, cites: [], controlKey: null, carried: null }
      : { id: `reason:removed|${x.packId}`, kind: 'reason', origin: 'msp', label: lab.reason, text: x.reason, author: '', at: draft.updatedAt, cites: [], controlKey: null, carried: null };
  }
  for (const h of draft.hiddenGroups) model.blocks[`reason:${h.packId}|${h.group}`] = { id: `reason:${h.packId}|${h.group}`, kind: 'reason', origin: 'msp', label: lab.reason, text: h.reason, author: '', at: draft.updatedAt, cites: [], controlKey: null, carried: null };
  // Must-fix one-report-per-framework (opts.only, set by report/layout.js for one framework's own report): an MSP finding
  // tied only to other frameworks' controls, or a recommendation tied only to checks this framework doesn't cite, stays
  // out of it (one with no controls or checks applies to every report).
  const mine = (keys, has) => !opts.only || !(keys || []).length || keys.some(has);
  model.findings = draft.findings.filter(keep).filter(f => mine(f.controls, k => !!locked.controls[k])).map(f => ({
    ...clone(f), label: lab.finding, controls: f.controls.filter(k => locked.controls[k]),
    controlStatus: f.controls.filter(k => locked.controls[k]).map(k => ({ key: k, word: locked.controls[k].word })),
    carried: f.carried ? blockView(f, { kind: 'finding', label: lab.finding, model, controlKey: f.controls[0] || null, t }).carried : null,
    evidenceChanged: !!(f.evidenceHash && f.evidenceHash !== evidenceHash(model, f.cites)),
  }));
  model.recommendations = draft.recommendations.filter(keep).filter(x => mine(x.checks, k => !!locked.checks[k])).map(x => ({
    ...clone(x), label: lab.recommendation, price: template.recommendations.price ? x.price : '',
    ...(x.delivery && DELIVERY[x.delivery] ? { deliveryLabel: t(`model.delivery.${x.delivery}`) } : {}),   // S19
    carried: x.carried ? blockView(x, { kind: 'recommendation', label: lab.recommendation, model, t }).carried : null,
  }));

  model.sections = sectionsOf(model, { draft, loaded, profile, template, lab, priorModel: opts.prior || null, t });
  // What changed since the last issued version (D18): computed from the two models' locked layers.
  const ch = model.sections.find(s => s.id === 'changes');
  if (ch && ch.on && opts.prior) ch.buckets = DIFF.diff(opts.prior, model).buckets;

  // Pre-flight facts for Issue (GR-12; WP10's issue.js decides what blocks).
  const carriedOpen = [
    ...(draft.narrative && !exportable(draft.narrative) ? [draft.narrative.id] : []),
    ...(draft.plan && !exportable(draft.plan) ? [draft.plan.id] : []),
    ...Object.entries(draft.narratives || {}).filter(([k, b]) => packIds.includes(k) && !exportable(b)).map(([, b]) => b.id),   // one-report-per-framework
    ...Object.values(draft.commentary).filter(b => !exportable(b)).map(b => b.id),
    ...draft.findings.filter(b => !exportable(b)).map(b => b.id),
    ...draft.recommendations.filter(b => !exportable(b)).map(b => b.id),
  ];
  model.issues = {
    unconfirmedCarried: carriedOpen,
    expiredAttestations: Object.values(locked.controls).filter(c => c.status === 'expired').map(c => c.key),
    expiredRisks: Object.values(locked.controls).filter(c => c.mark && c.mark.kind === 'risk' && c.mark.expired).map(c => c.key),
    unreadChecks: locked.basis.unread, partErrors: Object.keys(locked.basis.partErrors), language: !!draft.language,
    preparedBy: !!(draft.signoff && draft.signoff.preparedBy && String(draft.signoff.preparedBy.name || '').trim()),   // FIX-A A12
    missingFrameworks: r.missing,
    upkeep: upkeepOf(snapshot.sources),   // L4: inspector upkeep is an Issue pre-flight warning, never in the client edition
  };
  return EDITIONS.apply(model, draft.edition);
}

// L22: an MFA check with exclusions prints "N accounts excluded by <MSP>" in its population (both editions); its
// count is a fact (`check.<k>.excluded`); the names go to the technical-only detail.
function exclusionsInto(locked, detail, summary, t = I18N.EN()) {
  if (!summary) return;
  for (const [k, v] of Object.entries(summary.checks)) {
    const c = locked.checks[k];
    if (!c) continue;
    const line = t.src(v.line);
    c.excludedAccounts = { count: v.count, line, capped: v.capped };
    c.population = `${c.population}; ${line}`;
    locked.facts[`check.${k}.excluded`] = v.count;
  }
  detail.exclusions = { names: summary.names.map(x => ({ ...x, checks: [...x.checks] })), unmatched: summary.unmatched.map(x => ({ ...x })), msp: summary.msp };
}
function exclusionsView(summary) {
  return {
    count: summary.count, listed: summary.listed, line: summary.line, reasons: { ...summary.reasons },
    checks: Object.fromEntries(Object.entries(summary.checks).map(([k, v]) => [k, { count: v.count, inScope: v.inScope, line: v.line, capped: v.capped, over: summary.over.includes(k) }])),
    over: [...summary.over], unmatched: summary.unmatched.length, names: null, unmatchedNames: null,
  };
}

// L4: inspectors behind schedule, as Issue's pre-flight warning counts them (the same words as Appendix A's Schedule
// column in the technical edition: Due/Stale → overdue, Failing → failing, no schedule → not scheduled).
function upkeepOf(sources) {
  const out = { overdue: 0, failing: 0, notScheduled: 0, total: 0 };
  for (const s of sources || []) {
    if (!s || s.enabled === false) continue;
    out.total += 1;
    if (s.health === 'Failing') out.failing += 1;
    else if (s.every === 'Not scheduled' || s.health === 'Inactive') out.notScheduled += 1;
    else if (s.health === 'Due' || s.health === 'Stale') out.overdue += 1;
  }
  return out;
}

// Every control key in the model and where it prints (AC-14): 'controls' (its framework's section) or 'open' /
// 'excluded' (Appendix D). Each key must appear exactly once.
function placements(model) {
  const out = [];
  const sec = id => model.sections.find(s => s.id === id) || {};
  for (const fw of sec('controls').frameworks || []) for (const g of fw.groups) for (const k of g.rows) out.push([k, 'controls']);
  for (const x of sec('appendix-open').open || []) out.push([x.key, 'open']);
  for (const x of sec('appendix-open').excluded || []) out.push([x.key, 'excluded']);
  return out;
}

// A stable hash of a model (for "same numbers after re-opening", AC-19).
const modelHash = model => sha(model);

// Resolve a fact key ('fw.ce.pass') to its locked value.
const fact = (model, key) => model.locked.facts[key];

module.exports = { build, placements, upkeepOf, nothingToFix, findingsOf, topRisks, planText, askText, TOP_RISKS, evidenceHash, modelHash, fact, starterText, checkWord, TEXT, LEGEND, GLOSSARY, SEVERITY, COUNTS, SCHEMA, METHOD, METHOD_RULES, METHOD_VERSION, methodName, SCOPE_LCC,
  // Framework-native (model-lint)
  EVIDENCE_TYPE, STRATEGY, CLIENT_COLUMNS,
  // Must-fix report-content
  MONITORED, READINESS_LOW, READINESS_SHARE, READINESS_MIN, readinessOf, readyAll, toolTypeOf, CHECK_CAPS, snapshotHashOf, canonicalJson, scrubSource, OUTSIDE_TYPES, OUTSIDE_OWNERS, bucketOf, unmanagedOf, sourceItemsOf, monitoringInto, estateOf, estateCapOf, coverageOf, fileCodeOf, nearestTerm, CLIENT_COLUMN_KEYS, LEGEND_KEYS, textOf, legendOf, glossaryOf, DELIVERY, ROW_FIELDS, vocabKey, evidenceIndexOf, evidenceTypeOf, autoFailFirst, strategyOf, gridOf, shortName };
