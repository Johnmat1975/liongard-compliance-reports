// Framework recommender (spec: Framework strategy, D6, AC-05) and coverage preview (AC-06).
// The rules are data (packs/recommend.json); this module only interprets them. There is no eval and no code in the
// data: a condition is a small JSON tree (region, country, vertical, size, cert, yes, no, all, any, not, always).
//
// Every profile answer can be "Not sure" (fail-closed scoping), so conditions use three-valued logic:
//   T (definitely true), F (definitely false), U (true only if a "Not sure" answer turns out yes).
// A rule that is T puts its framework in the rule's tier with the rule's "Because …" string. A rule that is U puts it
// under "Possibly applies: confirm", naming the questions to confirm. `unless` skips a rule only when it is T.
// Each framework lands in exactly one tier: the strongest any rule gives it, otherwise "Not applicable" with a reason.
const { CAPABILITIES } = require('../engine/stack-catalog');
const { rollup } = require('./rollup');

const T = 'T', F = 'F', U = 'U';
const TIER_RANK = { baseline: 0, required: 1, recommended: 2, possible: 3, notApplicable: 4 };
const TIERS = Object.keys(TIER_RANK);
const YESNO_FIELDS = ['cards', 'insurance', 'nis2Entity', 'regulatedFinancial', 'publicSectorSupplier', 'usFederalSupplier', 'dodSupplierFci'];   // dodSupplierFci: 4 Dec 2026 (CMMC review F10)
const UNSURE = 'unsure';
const CAP_IDS = new Set(CAPABILITIES.map(c => c.id));

const bad = msg => { throw new Error(msg); };
const question = (rec, id) => rec.questions.find(q => q.id === id) || { id, label: id };
const optionIds = (rec, id) => (question(rec, id).options || []).map(o => o.id);

// ---------- Profile ----------
// normaliseProfile(input, rec) → a clean profile, or throws a plain-language error. A missing answer is "Not sure".
// Shape: { schema: 1, countries: ['GB', …] | 'unsure', vertical, size, cards, insurance, certifications: [] | 'unsure',
//          nis2Entity, regulatedFinancial, publicSectorSupplier, usFederalSupplier, dodSupplierFci }  (yes/no fields: 'yes'|'no'|'unsure')
function normaliseProfile(input, rec) {
  if (input == null) input = {};
  if (typeof input !== 'object' || Array.isArray(input)) bad('The profile should be a set of answers.');
  const known = new Set(['schema', 'countries', 'vertical', 'size', 'certifications', ...YESNO_FIELDS]);
  for (const k of Object.keys(input)) if (!known.has(k)) bad(`Unknown profile answer: ${String(k).slice(0, 40)}.`);
  const p = { schema: 1 };
  // Countries: several allowed; ISO 3166 alpha-2 codes, or OTHER for anywhere not listed.
  const c = input.countries;
  if (c == null || c === UNSURE || (Array.isArray(c) && !c.length)) p.countries = UNSURE;
  else if (Array.isArray(c) && c.length <= 60) {
    const codes = c.map(x => (typeof x === 'string' ? x.trim().toUpperCase() : ''));
    if (codes.some(x => !/^([A-Z]{2}|OTHER)$/.test(x))) bad('Countries should be two-letter country codes.');
    p.countries = [...new Set(codes)];
  } else bad('Countries should be a list.');
  for (const [k, opts] of [['vertical', optionIds(rec, 'vertical')], ['size', optionIds(rec, 'size')]]) {
    const v = input[k] == null ? UNSURE : input[k];
    if (v !== UNSURE && !opts.includes(v)) bad(`Unknown answer for ${k}.`);
    p[k] = v;
  }
  for (const k of YESNO_FIELDS) {
    const v = input[k] == null ? UNSURE : input[k];
    if (!['yes', 'no', UNSURE].includes(v)) bad(`Answer ${k} with yes, no or not sure.`);
    p[k] = v;
  }
  // CMMC review F10 (4 Dec 2026): a DoD contractor is a federal supplier, so "No" to supplying the US federal government
  // answers the DoD question too (it never shows as "Possibly applies" for a client that said No).
  if (p.usFederalSupplier === 'no' && p.dodSupplierFci === UNSURE) p.dodSupplierFci = 'no';
  const certs = input.certifications;
  if (certs == null || certs === UNSURE) p.certifications = UNSURE;
  else if (Array.isArray(certs) && certs.length <= 10) {
    const opts = optionIds(rec, 'certifications');
    if (certs.some(x => !opts.includes(x))) bad('Unknown certification.');
    const set = [...new Set(certs)];
    p.certifications = set.length > 1 ? set.filter(x => x !== 'none') : set;
  } else bad('Certifications should be a list.');
  return p;
}

// Regions the countries fall in ('Other' for any country outside the named regions); null when countries are unsure.
function regionsOf(profile, rec) {
  if (profile.countries === UNSURE) return null;
  const out = new Set();
  for (const code of profile.countries) {
    const r = rec.regions.find(x => x.countries.includes(code));
    out.add(r ? r.id : 'Other');
  }
  return [...out];
}

// ---------- Conditions (three-valued) ----------
// evaluate(cond, env) → { v: 'T'|'F'|'U', unsure: Set of question ids that made it U }
function evaluate(cond, env) {
  const leaf = (v, field) => ({ v, unsure: new Set(v === U ? [field] : []) });
  const inList = (answer, list, field) => answer === UNSURE ? leaf(U, field) : leaf(list.includes(answer) ? T : F, field);
  const key = Object.keys(cond)[0];
  const arg = cond[key];
  const p = env.profile;
  switch (key) {
    case 'always': return leaf(T);
    case 'region': return env.regions == null ? leaf(U, 'countries') : leaf(env.regions.some(r => arg.includes(r)) ? T : F);
    case 'country': return p.countries === UNSURE ? leaf(U, 'countries') : leaf(p.countries.some(c => arg.includes(c)) ? T : F);
    case 'vertical': return inList(p.vertical, arg, 'vertical');
    case 'size': return inList(p.size, arg, 'size');
    case 'cert': return p.certifications === UNSURE ? leaf(U, 'certifications') : leaf(p.certifications.some(c => arg.includes(c)) ? T : F);
    case 'yes': return leaf(p[arg] === 'yes' ? T : p[arg] === 'no' ? F : U, arg);
    case 'no': return leaf(p[arg] === 'no' ? T : p[arg] === 'yes' ? F : U, arg);
    case 'not': { const r = evaluate(arg, env); return { v: r.v === T ? F : r.v === F ? T : U, unsure: r.unsure }; }
    case 'all': {
      const rs = arg.map(c => evaluate(c, env));
      if (rs.some(r => r.v === F)) return leaf(F);
      return rs.some(r => r.v === U) ? { v: U, unsure: new Set(rs.filter(r => r.v === U).flatMap(r => [...r.unsure])) } : leaf(T);
    }
    case 'any': {
      const rs = arg.map(c => evaluate(c, env));
      if (rs.some(r => r.v === T)) return leaf(T);
      return rs.some(r => r.v === U) ? { v: U, unsure: new Set(rs.filter(r => r.v === U).flatMap(r => [...r.unsure])) } : leaf(F);
    }
    default: return bad(`Unknown condition ${key}`);
  }
}

// ---------- Coverage preview (AC-06) ----------
// The stack capabilities a control row's evidence needs: from its checks (legacy packs) or its LCCs (new packs).
function rowCapabilities(row, idx) {
  const lccs = row.lccs || (row.checks || []).map(k => idx.checkToLcc.get(k)).filter(Boolean);
  return [...new Set(lccs.flatMap(id => (idx.byId.get(id) || {}).sources || []))];
}

// coveragePreview(pack, capabilities, { commonIndex, settings, evidenced }) → { n, m, full, partial, possible, unit, text,
//   low, warning, known, basis: 'pull'|'ceiling' }
// Before a pull (basis 'ceiling'): N counts only full or partial rows whose source capability the client has; without
// capabilities (nothing known about the stack yet) n is null and `possible` is the ceiling over every capability. Either
// way it is an upper bound ("at most").
// FIX-A A16: after a pull (`evidenced` given, basis 'pull'), N is the number of controls the roll-up evidences from that
// pull after its gates: the same rule and the same number as the report's "Liongard evidences N of M"
// (model.js lockedOf → fw.<id>.evidenced). S4 said 10 of 37 while the report said 9 of 37 for the same pull.
function coveragePreview(pack, capabilities, { commonIndex, settings, evidenced = null }) {
  const caps = capabilities == null ? null : new Set(capabilities);
  const rows = pack.controls;
  const evidenceable = rows.filter(r => ['full', 'partial'].includes(r.rating) && rowCapabilities(r, commonIndex).length);
  if (Number.isInteger(evidenced)) {
    const m = rows.length, n = evidenced;
    const low = m > 0 && n / m < settings.lowShare;
    return {
      known: true, basis: 'pull', n, m, unit: pack.unit, full: null, partial: null, possible: evidenceable.length,
      text: `Liongard tests part of ${n} of ${m} ${pack.unit} in the last pull`,
      low, warning: low ? 'Liongard tests part of under 15% of this framework in the last pull: this will be mostly an attestation workbook.' : null,
    };
  }
  const have = caps ? evidenceable.filter(r => rowCapabilities(r, commonIndex).some(c => caps.has(c))) : null;
  const m = rows.length;
  const n = have ? have.length : null;
  const fill = (s, v) => s.replace('{n}', v.n).replace('{m}', v.m).replace('{unit}', v.unit);
  const low = n != null && m > 0 && n / m < settings.lowShare;
  return {
    known: !!caps, basis: 'ceiling', n, m, unit: pack.unit,
    full: have ? have.filter(r => r.rating === 'full').length : null,
    partial: have ? have.filter(r => r.rating === 'partial').length : null,
    possible: evidenceable.length,
    text: n != null ? fill(settings.text, { n, m, unit: pack.unit }) : `Liongard can evidence at most ${evidenceable.length} of ${m} ${pack.unit}, depending on this client's stack`,
    low, warning: low ? settings.lowWarning : null,
  };
}

// Capabilities from the renderer or the stack: known capability IDs only (engine/stack-catalog.js).
function cleanCapabilities(list) {
  if (list == null) return null;
  if (!Array.isArray(list) || list.length > 50) bad('Capabilities should be a list.');
  return [...new Set(list.filter(c => typeof c === 'string' && CAP_IDS.has(c)))];
}

// FIX-A A16: pack id → controls evidenced by a pull, after the roll-up's gates (no MSP marks: an attestation is never
// evidenced, and an accepted risk only relabels a fail, so marks can't change this count). null without a usable pull.
function evidencedFrom(snapshot, loaded) {
  if (!snapshot || !Array.isArray(snapshot.checks)) return null;
  let r;
  try { r = rollup(snapshot, loaded, { packIds: Object.keys(loaded.packs).sort() }); } catch { return null; }
  const by = new Map(r.frameworks.map(f => [f.id, f.evidenced]));
  return id => (by.has(id) ? by.get(id) : null);
}

// ---------- Recommendation ----------
// Lower-case the first letter for use mid-sentence, but leave acronyms alone ("EU …", "US …").
const lower = s => /^[A-Z][A-Z0-9]/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1);

// recommend(profileInput, { loaded, capabilities }) → {
//   profile, regions, primaryBaseline,
//   tiers: { baseline: [item], required, recommended, possible, notApplicable },
//   items: [{ id, name, tier, tierLabel, because, reasons, confirm, unsure, primary, alongside,
//             secondBaseline, coveredBy: frameworkId | null, override | null, reasonOptional,
//             availability: 'ready'|'unavailable'|'not-yet', availabilityLabel, pack: { id, version, reviewBy, unit } | null,
//             coverage }],
//   defaults: [packId] (L13 pre-selection, at most 4), cappedDefaults: [packId], alsoRelevantText }
// L13: `confirm` is set only on the "possible" tier; a possible item's `because` is a conditional ("If the client …").
// `loaded` is report/loader.js loadPacks() output. A framework with no pack still appears ("Not available yet: …")
// whenever the profile points to it; planned frameworks the profile doesn't point to are left out.
// FIX-A A16: `snapshot` (the newest pull, optional) switches every ready pack's coverage to the pull basis.
function recommend(profileInput, { loaded, capabilities = null, snapshot = null } = {}) {
  if (!loaded || !loaded.recommend) bad('The framework recommender data is unavailable.');
  const rec = loaded.recommend;
  const profile = normaliseProfile(profileInput, rec);
  const caps = cleanCapabilities(capabilities);
  const evidencedOf = evidencedFrom(snapshot, loaded);
  const env = { profile, regions: regionsOf(profile, rec) };
  const tierLabel = id => rec.tiers.find(t => t.id === id).label;

  const results = new Map(rec.frameworks.map(f => [f.id, { fw: f, best: null, reasons: [], blocked: [] }]));
  let primary = null, lead = null;
  for (const rule of rec.rules) {
    const r = results.get(rule.framework);
    if (!r) continue;
    if (rule.unless) {
      const u = evaluate(rule.unless, env);
      if (u.v === T) { r.blocked.push(rule); continue; }
    }
    const w = evaluate(rule.when, env);
    if (w.v === F) continue;
    const tier = w.v === T ? rule.tier : 'possible';
    if (w.v === T) r.reasons.push(rule.because);
    if (w.v === T && rule.tier === 'baseline' && !rule.alongside && !primary) primary = rule.framework;
    // M10 (2 Dec review): a definitely-true rule marked `leads` (DORA for an EU regulated financial entity) makes its
    // framework the primary one. The region baseline it displaces stays a pre-selected Baseline (not demoted).
    if (w.v === T && rule.leads && !lead) lead = rule.framework;
    if (!r.best || TIER_RANK[tier] < TIER_RANK[r.best.tier]) r.best = { tier, rule, unsure: [...w.unsure] };
  }
  // No baseline confirmed (for example countries "Not sure"): CIS is the default baseline.
  if (!primary) {
    const fb = rec.fallbackBaseline;
    const r = results.get(fb.framework);
    primary = fb.framework;
    r.best = { tier: 'baseline', rule: { because: fb.because }, unsure: [] };
    r.reasons.unshift(fb.because);
  }

  // L13 (owner decision Q6): a framework covered by a more specific one for this entity (NIS2 by DORA, NIS2 Art 4) is
  // not recommended. It moves to "Not applicable" with the reason and stays selectable: ticking it is the MSP's override.
  // M10: the lead framework takes the primary slot; the region baseline (if any) keeps its Baseline tier.
  let regionBaseline = null;
  if (lead) { regionBaseline = primary; primary = lead; }

  const covered = new Map();
  for (const s of rec.supersedes || []) {
    const by = results.get(s.by), target = results.get(s.framework);
    if (!by || !target || !target.best || !by.best || !['baseline', 'required'].includes(by.best.tier)) continue;
    if (evaluate(s.when, env).v !== T) continue;
    covered.set(s.framework, s);
  }
  const fwName = id => (rec.frameworks.find(f => f.id === id) || { name: id }).name;

  const items = [];
  for (const { fw, best: best0, reasons, blocked } of results.values()) {
    const cover = covered.get(fw.id) || null;
    const best = cover ? null : best0;
    // L13: one baseline leads; any further (non-alongside) baseline is Recommended, so it never takes a pre-selected
    // slot from a "Likely required" framework (for example IE + GB: CE leads, CIS is Recommended, GDPR 32 is picked).
    const second = !!(best && best.tier === 'baseline' && fw.id !== primary && fw.id !== regionBaseline && !best.rule.alongside);
    const tier = best ? (second ? 'recommended' : best.tier) : 'notApplicable';
    if (!fw.pack && tier === 'notApplicable') continue;   // a planned framework the profile doesn't point to
    const availability = loaded.packs[fw.pack] ? 'ready' : fw.pack && loaded.unavailable.some(u => u.id === fw.pack) ? 'unavailable' : 'not-yet';
    const pack = loaded.packs[fw.pack] || null;
    let because, confirm = null;
    if (cover) {
      because = cover.because;
    } else if (!best) {
      const no = blocked.length ? blocked.flatMap(r => Object.values(r.unless)).filter(v => typeof v === 'string').map(f => question(rec, f).label) : [];
      because = no.length ? `You answered No to: ${[...new Set(no)].map(lower).join('; ')}.` : fw.notApplicable || 'Not indicated by this client’s profile.';
    } else if (tier === 'possible') {
      // L13: an unanswered question is never stated as a fact: the reason is a conditional ("If the client …").
      const unsure = best.unsure.map(q => lower(question(rec, q).label));
      because = `Possibly applies: ${best.rule.possibly || `If the answer to ${unsure.join(' and ')} is yes: ${lower(best.rule.because)}`}`;
      confirm = best.rule.confirm || `Confirm: ${unsure.join('; ')}?`;
    } else {
      // L13: "Confirm" only on the Possibly-applies tier; a Yes the MSP gave is named as their answer.
      const yes = Object.keys(best.rule.answered || {}).find(f => profile[f] === 'yes');
      because = yes ? best.rule.answered[yes] : best.rule.because;
      if (second) because = `${because} ${(rec.secondBaseline || '{lead} leads for this client.').replace('{lead}', fwName(regionBaseline || primary))}`;
    }
    items.push({
      id: fw.id, name: fw.name, tier, tierLabel: tierLabel(tier), because, reasons: [...new Set(reasons)], confirm,
      unsure: best ? best.unsure : [], primary: fw.id === primary, alongside: !!(best && best.rule.alongside),
      secondBaseline: second, coveredBy: cover ? cover.by : null, override: cover ? cover.override || null : null,
      // L13: a Recommended framework left out needs no reason; without one the report lists it neutrally.
      reasonOptional: tier === 'recommended',
      availability, wave: fw.wave || null,
      availabilityLabel: availability === 'ready' ? null : availability === 'unavailable' ? `Unavailable: ${fw.name}` : `Not available yet: ${fw.name}`,
      pack: pack ? { id: pack.id, version: pack.version, reviewBy: pack.reviewBy, unit: pack.unit, name: pack.name } : null,
      coverage: pack ? coveragePreview(pack, caps, { commonIndex: loaded.commonIndex, settings: rec.coverage, evidenced: evidencedOf ? evidencedOf(pack.id) : null }) : null,
    });
  }
  const tiers = Object.fromEntries(TIERS.map(t => [t, items.filter(i => i.tier === t)]));
  const { defaults, cappedDefaults } = defaultPicks(items);
  return { profile, regions: env.regions, primaryBaseline: primary, tiers, items, defaults, cappedDefaults, alsoRelevantText: rec.alsoRelevant || null };
}

// L13: the app's pre-selected frameworks, in order: the lead baseline, then every "Likely required" one, then any
// further Baseline (one offered alongside, e.g. NIST CSF for a US client), at most MAX_FRAMEWORKS. Ready packs only.
// → { defaults: [packId], cappedDefaults: [packId] } (cappedDefaults: would have been pre-selected but for the cap).
const MAX_FRAMEWORKS = 4;
function defaultPicks(items) {
  const ready = items.filter(i => i.availability === 'ready' && i.pack);
  const order = [
    ...ready.filter(i => i.primary),   // M10: a leading framework (DORA) may be in the Required tier
    ...ready.filter(i => i.tier === 'baseline' && !i.secondBaseline && !i.alongside),
    ...ready.filter(i => i.tier === 'required'),
    ...ready.filter(i => i.tier === 'baseline' && !i.primary),
  ];
  const ids = [...new Set(order.map(i => i.pack.id))];
  return { defaults: ids.slice(0, MAX_FRAMEWORKS), cappedDefaults: ids.slice(MAX_FRAMEWORKS) };
}

module.exports = { normaliseProfile, regionsOf, evaluate, recommend, coveragePreview, evidencedFrom, rowCapabilities, cleanCapabilities, defaultPicks, TIERS, YESNO_FIELDS, UNSURE, MAX_FRAMEWORKS };
