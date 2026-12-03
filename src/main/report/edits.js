// The MSP layer (WP8, spec "Report customisation model", D7, D12, D14, D17-D20, GR-1, GR-3, GR-4, GR-8, GR-9).
//
// Two records hold everything the MSP writes. Neither ever holds a status, count or population (GR-1): the report
// model (model.js) reads those only from the roll-up, so there is nothing here for MSP text to overwrite.
//
//   Draft    clients/<instance>/<envId>/reports/<reportId>/report.json   (per report version)
//            frameworks and primary, template, edition, language, cover, section order and switches, hidden control
//            groups (with a reason), executive narrative, per-control commentary, MSP findings, recommendations,
//            sign-off, linter acknowledgements, and where it came from (run again / correction).
//   Register clients/<instance>/<envId>/register.json                    (per client, reused every quarter)
//            attestations, accepted risks and governance answers (GV-01..GV-16). Answered once per client and
//            shown in every framework that cites them (D5); an attestation is never a technical pass (GR-3).
//
// Every change goes through apply(state, op, env): one validated operation, returning a new state (inputs are never
// mutated). An issued draft refuses every operation (D7: correcting means a new version).
//
// Text blocks (D20) carry { id, origin: 'template'|'msp', text, author, at, cites[], evidenceHash, carried }.
// `carried` marks text cloned by "Run again" (D18): it stays out of the export until the MSP confirms it (GR-8).
//
// Pure apart from `env.newId` (random ids). The clock is passed in as env.clock (AC-25: no argument-less Date).
const { randomUUID } = require('node:crypto');

const SCHEMA = 1;
const MAX_TEXT = 20000;          // D14: per field
const MAX_SHORT = 200;           // names, titles, roles, document references
const MAX_FINDINGS = 200;        // D14: per report
const MAX_RECS = 200;
const MAX_FRAMEWORKS = 4;        // D21
const ATTEST_MONTHS = 12;        // GR-3 / D19: an attestation lasts at most 12 months
const RISK_MONTHS = 12;          // FIX-A A5: an accepted risk lasts at most 12 months from when it is accepted

// The report sections (spec "Report sections", D15). `band` limits where a section may move: only `body` sections
// can be reordered, and only among themselves. `locked` sections can't be switched off.
const SECTIONS = Object.freeze([
  { id: 'cover', title: 'Cover', band: 'front', locked: true },
  { id: 'basis', title: 'About this report', band: 'front', locked: true },
  { id: 'summary', title: 'Executive summary', band: 'front', locked: false },
  { id: 'changes', title: 'What changed', band: 'body', locked: false },
  { id: 'results', title: 'Results by framework', band: 'body', locked: true },
  { id: 'findings', title: 'Key findings', band: 'body', locked: false },
  { id: 'recommendations', title: 'Recommendations and remediation plan', band: 'body', locked: false },
  // Framework-native S17 (model-lint): the checks that pass, with the controls they support. Locked: from the roll-up.
  { id: 'working', title: 'Where the evidence shows controls working', band: 'body', locked: true },
  { id: 'needs', title: 'What we need from you', band: 'body', locked: false },
  { id: 'controls', title: 'Control-by-control evidence', band: 'body', locked: true },
  { id: 'signoff', title: 'Sign-off', band: 'back', locked: false },
  { id: 'appendix-sources', title: 'Appendix A: Evidence sources and dates', band: 'appendix', locked: true },
  { id: 'appendix-method', title: 'Appendix B: Method, status legend and glossary', band: 'appendix', locked: true },
  { id: 'appendix-technical', title: 'Appendix C: Technical appendix', band: 'appendix', locked: false },
  { id: 'appendix-open', title: 'Appendix D: Open findings and excluded items', band: 'appendix', locked: false },
]);
const SECTION_IDS = SECTIONS.map(s => s.id);
const SECTION = Object.freeze(Object.assign(Object.create(null), Object.fromEntries(SECTIONS.map(s => [s.id, s]))));

const TEMPLATES = Object.freeze({
  qbr: require('./templates/qbr.json'),
  auditor: require('./templates/auditor.json'),
});
const EDITIONS = ['client', 'technical'];
// Report output languages (i18n foundation): 'en', 'en-GB', 'en-US' and every locale file in report/i18n/, alone or
// with a region ('fr', 'fr-CA'). LANGUAGES is the list when this module loads; validation reads the folder (I18N).
const I18N = require('./i18n');
const LANGUAGES = I18N.languages();
const language = v => (I18N.normalise(v) || bad(`Report language must be one of: ${I18N.languages().join(', ')} (a region may follow a language, e.g. fr-CA).`));
const PAGE_SIZES = ['A4', 'Letter'];
// Must-fix one-report-per-framework: how a report with 2 or more frameworks is exported. 'perFramework' (the default)
// prints one complete report per framework from the same snapshot; 'combined' is one management-summary report. A
// one-framework report is the same either way. A draft stored before this field existed reads as 'combined'.
const LAYOUTS = ['perFramework', 'combined'];
const DEFAULT_LAYOUT = 'perFramework';
// GR-4: a finding can only add risk. There is no "pass" or "info" severity.
const SEVERITIES = ['critical', 'high', 'medium', 'low'];
const FINDING_STATES = ['open', 'closed'];
const PRIORITIES = ['P1', 'P2', 'P3'];
const EFFORTS = ['S', 'M', 'L'];
const DELIVERIES = ['internal', 'external'];   // S19: the client's own team, or external (the MSP)
const MAX_RESOURCES = 2000;
const GOV_ANSWERS = ['yes', 'partly', 'no'];
const DEFAULT_TITLE = 'Cyber security compliance: technical pre-assessment';

const bad = msg => { throw new Error(msg); };
const isObj = v => v != null && typeof v === 'object' && !Array.isArray(v);
const clone = v => JSON.parse(JSON.stringify(v));

// ---------- Input cleaners (every op field goes through one of these) ----------
// Free text: a string, at most `max` characters, control characters removed (newline and tab kept). Never parsed as
// HTML here; html.js escapes it and parses the Markdown subset at render time (D14).
function text(v, { max = MAX_TEXT, name = 'Text', required = false } = {}) {
  if (v == null || v === '') { if (required) bad(`${name} is missing.`); return ''; }
  if (typeof v !== 'string') bad(`${name} must be text.`);
  const s = v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
  if (s.length > max) bad(`${name} is too long (${s.length} characters; the limit is ${max}).`);
  if (required && !s.trim()) bad(`${name} is missing.`);
  return s;
}
const short = (v, name, required = false) => text(v, { max: MAX_SHORT, name, required }).replace(/\s+/g, ' ').trim();
const oneOf = (v, list, name) => (list.includes(v) ? v : bad(`${name} must be one of: ${list.join(', ')}.`));
const ID_RE = /^[A-Za-z0-9-]{1,64}$/;
const id = (v, name = 'id') => (typeof v === 'string' && ID_RE.test(v) ? v : bad(`Bad ${name}.`));

// A calendar date "YYYY-MM-DD" (time value at UTC midnight), or an error.
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
function day(v, name) {
  if (typeof v !== 'string' || !DATE_RE.test(v)) bad(`${name} must be a date (YYYY-MM-DD).`);
  const t = Date.parse(`${v}T00:00:00.000Z`);
  if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== v) bad(`${name} is not a real date.`);
  return t;
}
const isoDay = t => new Date(t).toISOString().slice(0, 10);
function addMonths(t, months) { const d = new Date(t); d.setUTCMonth(d.getUTCMonth() + months); return d.getTime(); }

// The clock as a time value: a Date, an ISO string, a number, or { now() }. Required (AC-25).
function timeOf(clock) {
  const v = clock && typeof clock.now === 'function' ? clock.now() : clock;
  const t = v instanceof Date ? v.getTime() : typeof v === 'number' ? v : Date.parse(v);
  if (!Number.isFinite(t)) bad('The report needs a clock (now).');
  return t;
}
const isoOf = clock => new Date(timeOf(clock)).toISOString();

// ---------- Pack lookups ----------
// controlKey 'c:<pack.key>:<controlId>' → { pack, row } in the loaded packs, or null.
function findControl(loaded, key) {
  const m = /^c:([A-Z0-9]+):(.+)$/.exec(String(key || ''));
  if (!m || !loaded || !loaded.packs) return null;
  for (const pack of Object.values(loaded.packs)) {
    if (pack.key !== m[1]) continue;
    const row = pack.controls.find(c => c.id === m[2]);
    if (row) return { pack, row };
  }
  return null;
}
function controlKey(v, loaded) {
  if (typeof v !== 'string' || v.length > 120) bad('Bad control.');
  const hit = findControl(loaded, v);
  if (!hit) bad('That control is not in any loaded framework.');
  return hit;
}
const govIds = loaded => new Set(((loaded && loaded.common && loaded.common.controls) || []).filter(c => c.kind === 'governance' && !c.deprecated).map(c => c.id));

// ---------- New records ----------
function defaultSections(templateId = 'qbr') {
  const t = TEMPLATES[templateId] || TEMPLATES.qbr;
  const on = Object.fromEntries((t.sections || []).map(s => [s.id, s.on !== false]));
  return SECTION_IDS.map(sid => ({ id: sid, on: SECTION[sid].locked ? true : on[sid] !== undefined ? on[sid] : true }));
}

// newDraft({ id, instance, envId, clientName, frameworks, primary, recommended, reasons, template, edition, language,
//            pageSize, title, preparedBy, clock }) → Draft
function newDraft(o = {}, loaded = null) {
  const at = isoOf(o.clock);
  let draft = {
    schema: SCHEMA, id: id(o.id, 'report id'), instance: String(o.instance || ''), envId: o.envId,
    title: DEFAULT_TITLE, clientName: short(o.clientName, 'Client name'),
    createdAt: at, updatedAt: at, state: 'draft', version: 1, supersedes: null, prior: null, snapshotId: null,
    frameworks: [], primary: null, recommended: [], removed: [],
    template: 'qbr', edition: 'client', language: null, pageSize: null,
    cover: { period: '', classification: '' },
    sections: defaultSections('qbr'), hiddenGroups: [],
    narrative: null, commentary: {}, findings: [], recommendations: [],
    signoff: { preparedBy: { name: '', role: '' }, reviewedBy: null, clientAck: [] },
    acks: [],
  };
  if (!Number.isInteger(draft.envId) || draft.envId <= 0) bad('Choose a client first.');
  if (Array.isArray(o.recommended)) draft.recommended = packList(o.recommended, loaded, { max: 30, name: 'Recommended frameworks' });
  const state = { draft, register: null };
  const env = { clock: o.clock, author: o.author || '', loaded };
  let s = apply(state, { op: 'meta', template: o.template || 'qbr', edition: o.edition || 'client', language: o.language ?? null,
    pageSize: o.pageSize ?? null, title: o.title || DEFAULT_TITLE }, env);
  if (Array.isArray(o.frameworks) && o.frameworks.length) s = apply(s, { op: 'frameworks', frameworks: o.frameworks, primary: o.primary, reasons: o.reasons || {} }, env);
  if (o.preparedBy) s = apply(s, { op: 'signoff', preparedBy: o.preparedBy }, env);
  s = apply(s, { op: 'meta', layout: o.layout == null ? DEFAULT_LAYOUT : o.layout }, env);   // must-fix one-report-per-framework
  draft = s.draft;
  draft.updatedAt = at;
  // FIX-A A15: a new report has no issued version before it, so "What changed" starts off (and can't be switched on).
  draft.sections = draft.sections.map(x => (x.id === 'changes' && !draft.prior ? { ...x, on: false } : x));
  return draft;
}

function newRegister({ instance, envId }) {
  return { schema: SCHEMA, instance: String(instance || ''), envId, attestations: {}, risks: {}, governance: {}, updatedAt: null };
}

function packList(v, loaded, { max = MAX_FRAMEWORKS, min = 0, name = 'Frameworks' } = {}) {
  if (!Array.isArray(v)) bad(`${name} must be a list.`);
  const out = [];
  for (const p of v) {
    if (typeof p !== 'string' || !/^[a-z0-9-]{1,40}$/.test(p)) bad(`${name}: bad framework id.`);
    if (!out.includes(p)) out.push(p);
  }
  if (out.length > max) bad(`${name}: choose at most ${max}.`);
  if (out.length < min) bad(`${name}: choose at least ${min}.`);
  if (loaded && loaded.packs && name === 'Frameworks') for (const p of out) if (!Object.hasOwn(loaded.packs, p)) bad(`The ${p} framework is unavailable.`);
  return out;
}

// A text block written now by the MSP (origin msp).
function block(prev, textIn, { env, cites, name }) {
  const t = text(textIn, { name });
  if (!t.trim()) return null;
  return {
    id: (prev && prev.id) || newIdOf(env),
    origin: 'msp', text: t, author: env.author || '', at: isoOf(env.clock),
    cites: cites || [], evidenceHash: env.hashOf ? env.hashOf(cites || []) : null,
    carried: null,   // writing it (again) confirms it
  };
}
const newIdOf = env => (env && env.newId ? env.newId() : randomUUID());

// ---------- Operations ----------
// apply({ draft, register }, op, env) → { draft, register }
//   env: { clock (required), author, loaded (report/loader output), newId?, hashOf?(cites) → evidence hash }
// Throws a plain message on a bad op. Never mutates its inputs.
function apply(state, op, env = {}) {
  if (!isObj(op) || typeof op.op !== 'string') bad('Bad edit.');
  const draft = clone(state.draft);
  let register = state.register ? clone(state.register) : null;
  if (draft.state !== 'draft') bad('This version is issued and read-only. Start a correction (a new version) to change it.');
  const loaded = env.loaded || null;
  const at = isoOf(env.clock);
  const now = timeOf(env.clock);
  const author = short(env.author || '', 'Author');
  const needRegister = () => register || bad('The client register is not loaded.');
  // FIX-A A2: own properties only. `OPS[op.op]` alone let "constructor", "toString", "__proto__"… through the guard.
  const fn = Object.hasOwn(OPS, op.op) ? OPS[op.op] : bad(`Unknown edit "${String(op.op).slice(0, 40)}".`);
  const out = fn({ draft, register, op, env: { ...env, author }, loaded, at, now, needRegister });
  if (out && out.register !== undefined) register = out.register;
  draft.updatedAt = at;
  if (register && out && out.touchedRegister) register.updatedAt = at;
  return { draft, register };
}

const OPS = {
  // Report-level settings. Any field left out is unchanged.
  meta({ draft, op }) {
    if ('title' in op) draft.title = short(op.title, 'Title', true);
    if ('clientName' in op) draft.clientName = short(op.clientName, 'Client name', true);
    if ('template' in op) {
      const t = oneOf(op.template, Object.keys(TEMPLATES), 'Template');
      if (t !== draft.template) { draft.template = t; draft.sections = mergeSections(draft.sections, defaultSections(t)); }
    }
    if ('edition' in op) draft.edition = oneOf(op.edition, EDITIONS, 'Edition');
    if ('language' in op) draft.language = op.language == null ? null : language(op.language);
    if ('pageSize' in op) draft.pageSize = op.pageSize == null ? null : oneOf(op.pageSize, PAGE_SIZES, 'Page size');
    if ('period' in op) draft.cover.period = short(op.period, 'Period');
    if ('classification' in op) draft.cover.classification = short(op.classification, 'Classification');
    // Must-fix one-report-per-framework: one report per framework, or one combined (management summary) report.
    if ('layout' in op) draft.layout = oneOf(op.layout, LAYOUTS, 'Report layout');
  },

  // Frameworks (1 to 4) and the primary one. Dropping a recommended framework needs a reason, which prints in the
  // Compliance basis (GR-9).
  frameworks({ draft, op, loaded }) {
    const list = packList(op.frameworks, loaded, { min: 1 });
    const primary = op.primary == null ? list[0] : op.primary;
    if (!list.includes(primary)) bad('The primary framework must be one of the chosen frameworks.');
    const reasons = isObj(op.reasons) ? op.reasons : {};
    const removed = [];
    for (const p of draft.recommended) {
      if (list.includes(p)) continue;
      const kept = draft.removed.find(r => r.packId === p);
      const reason = Object.hasOwn(reasons, p) && reasons[p] != null ? short(reasons[p], 'Reason') : kept ? kept.reason : '';
      if (!reason) bad(`Say why ${p} is left out: it was recommended for this client (the reason prints in the report's scope).`);
      removed.push({ packId: p, reason });
    }
    draft.frameworks = list;
    draft.primary = primary;
    draft.removed = removed;
    draft.hiddenGroups = draft.hiddenGroups.filter(h => list.includes(h.packId));
    if (isObj(draft.narratives)) draft.narratives = Object.fromEntries(Object.entries(draft.narratives).filter(([k]) => list.includes(k)));
  },

  snapshot({ draft, op }) { draft.snapshotId = id(op.snapshotId, 'snapshot id'); },

  // Switch a section on or off. Locked sections (cover, basis, results, controls, appendices A and B) can't be.
  section({ draft, op }) {
    const sid = oneOf(op.id, SECTION_IDS, 'Section');
    const on = op.on === true;
    if (SECTION[sid].locked && !on) bad(`The ${SECTION[sid].title} section can't be switched off.`);
    if (sid === 'appendix-technical') bad('The technical appendix follows the edition: choose the Technical appendix edition instead.');
    // FIX-A A15: "What changed" compares with the last issued version, so a first report has nothing to show.
    if (sid === 'changes' && on && !draft.prior) bad('What changed appears from version 2 (after Run again).');
    draft.sections = draft.sections.map(s => (s.id === sid ? { ...s, on } : s));
  },

  // Move a body section up (-1) or down (+1) among the other body sections.
  move({ draft, op }) {
    const sid = oneOf(op.id, SECTION_IDS, 'Section');
    const by = op.by === -1 || op.by === 1 ? op.by : bad('Move by -1 or 1.');
    if (SECTION[sid].band !== 'body') bad(`The ${SECTION[sid].title} section stays where it is.`);
    const list = [...draft.sections];
    const i = list.findIndex(s => s.id === sid);
    const j = i + by;
    if (j < 0 || j >= list.length || SECTION[list[j].id].band !== 'body') return;   // already at the edge of its band
    [list[i], list[j]] = [list[j], list[i]];
    draft.sections = list;
  },

  // Hide one control group of a framework, with a reason. Its failing and in-part controls move to "Open findings";
  // the rest print under "Excluded by <MSP>: <reason>" (locked rule 4, AC-14). Nothing disappears.
  hideGroup({ draft, op, loaded }) {
    const packId = packList([op.packId], loaded, { max: 1, min: 1 })[0];
    if (!draft.frameworks.includes(packId)) bad('That framework is not in this report.');
    const pack = loaded && loaded.packs[packId];
    const group = String(op.group ?? '');
    if (pack && !pack.controls.some(c => String(c.group) === group)) bad('That group is not in the framework.');
    const reason = short(op.reason, 'Reason', true);
    draft.hiddenGroups = [...draft.hiddenGroups.filter(h => !(h.packId === packId && h.group === group)), { packId, group, reason }];
  },
  showGroup({ draft, op }) {
    draft.hiddenGroups = draft.hiddenGroups.filter(h => !(h.packId === op.packId && h.group === String(op.group ?? '')));
  },

  // The executive narrative. null or empty text goes back to the rule-written starter draft.
  // Must-fix one-report-per-framework: with `packId`, the narrative of that framework's own report only (it overrides
  // the shared one there); null or empty text goes back to the shared narrative.
  narrative({ draft, op, env, loaded }) {
    if (op.packId != null) {
      const packId = packList([op.packId], loaded, { max: 1, min: 1 })[0];
      if (!draft.frameworks.includes(packId)) bad('That framework is not in this report.');
      const all = isObj(draft.narratives) ? { ...draft.narratives } : {};
      const b = op.text == null ? null : block(all[packId], op.text, { env, cites: [`fw:${packId}`], name: 'Summary' });
      if (b) all[packId] = b; else delete all[packId];
      draft.narratives = all;
      return;
    }
    draft.narrative = op.text == null ? null : block(draft.narrative, op.text, { env, cites: ['all'], name: 'Summary' });
  },
  // Live should-fix L20 (report-content-2, additive): what the MSP will do this quarter, one line in the executive
  // summary. null or empty text goes back to the suggested line written from the Liongard results. Never a status.
  plan({ draft, op, env }) {
    draft.plan = op.text == null ? null : block(draft.plan, op.text, { env, cites: ['all'], name: 'Plan for this quarter' });
  },

  // Commentary beside one control (never instead of its result).
  commentary({ draft, op, env, loaded }) {
    const key = String(op.controlKey || '');
    controlKey(key, loaded);
    const b = op.text == null ? null : block(draft.commentary[key], op.text, { env, cites: [key], name: 'Commentary' });
    if (b) draft.commentary[key] = b; else delete draft.commentary[key];
  },

  // Add or update an MSP finding (GR-4: it only adds risk; no pass severity; closed prints "Closed since last report").
  finding({ draft, op, env, loaded, at }) {
    const f = isObj(op.finding) ? op.finding : bad('Bad finding.');
    const prev = f.id ? draft.findings.find(x => x.id === f.id) : null;
    if (f.id && !prev) bad('That finding no longer exists.');
    if (!prev && draft.findings.length >= MAX_FINDINGS) bad(`A report can hold at most ${MAX_FINDINGS} findings.`);
    const controls = Array.isArray(f.controls) ? [...new Set(f.controls.map(k => { controlKey(k, loaded); return k; }))].slice(0, 100) : [];
    const status = f.status == null ? (prev ? prev.status : 'open') : oneOf(f.status, FINDING_STATES, 'Status');
    const rec = {
      id: prev ? prev.id : newIdOf(env), origin: 'msp',
      title: short(f.title, 'Finding title', true),
      severity: oneOf(String(f.severity || '').toLowerCase(), SEVERITIES, 'Severity'),
      description: text(f.description, { name: 'Description' }), recommendation: text(f.recommendation, { name: 'Recommendation' }),
      owner: short(f.owner, 'Owner'), due: f.due ? isoDay(day(f.due, 'Due date')) : '',
      controls, status, closedAt: status === 'closed' ? (prev && prev.closedAt) || at : null,
      author: env.author, at, cites: controls, evidenceHash: env.hashOf ? env.hashOf(controls) : null, carried: null,
    };
    draft.findings = prev ? draft.findings.map(x => (x.id === rec.id ? rec : x)) : [...draft.findings, rec];
  },
  removeFinding({ draft, op }) { draft.findings = draft.findings.filter(x => x.id !== op.id); },

  // A recommendation (priority, effort, quarter, owner, optional price; the Auditor preset hides the price).
  recommendation({ draft, op, env, at }) {
    const r = isObj(op.recommendation) ? op.recommendation : bad('Bad recommendation.');
    const prev = r.id ? draft.recommendations.find(x => x.id === r.id) : null;
    if (r.id && !prev) bad('That recommendation no longer exists.');
    if (!prev && draft.recommendations.length >= MAX_RECS) bad(`A report can hold at most ${MAX_RECS} recommendations.`);
    const checks = Array.isArray(r.checks) ? [...new Set(r.checks.map(k => (typeof k === 'string' && /^[A-Za-z0-9]{1,40}$/.test(k) ? k : bad('Bad check.'))))].slice(0, 40) : [];
    const rec = {
      id: prev ? prev.id : newIdOf(env), origin: 'msp',
      title: short(r.title, 'Recommendation title', true), text: text(r.text, { name: 'Recommendation' }),
      priority: oneOf(r.priority || 'P2', PRIORITIES, 'Priority'), effort: oneOf(r.effort || 'M', EFFORTS, 'Effort'),
      quarter: short(r.quarter, 'Target quarter'), owner: short(r.owner, 'Owner'), price: short(r.price, 'Price'),
      checks, author: env.author, at, cites: checks.map(k => `check:${k}`), evidenceHash: env.hashOf ? env.hashOf(checks.map(k => `check:${k}`)) : null, carried: null,
      // Framework-native S19 (model-lint, optional; absent keys when not given): retest date, resources, who delivers.
      ...(r.retestOn ? { retestOn: isoDay(day(r.retestOn, 'Retest date')) } : {}),
      ...(r.resources ? { resources: text(r.resources, { max: MAX_RESOURCES, name: 'Resources' }) } : {}),
      ...(r.delivery ? { delivery: oneOf(r.delivery, DELIVERIES, 'Delivery') } : {}),
    };
    draft.recommendations = prev ? draft.recommendations.map(x => (x.id === rec.id ? rec : x)) : [...draft.recommendations, rec];
  },
  removeRecommendation({ draft, op }) { draft.recommendations = draft.recommendations.filter(x => x.id !== op.id); },

  // Typed sign-off (D7). Same person in both → the report prints "Prepared and approved by <name>".
  signoff({ draft, op }) {
    const person = (v, name, required) => (v == null ? null : isObj(v) ? { name: short(v.name, `${name} name`, required), role: short(v.role, `${name} role`) } : bad(`Bad ${name}.`));
    if ('preparedBy' in op) draft.signoff.preparedBy = person(op.preparedBy, 'Prepared by', false) || { name: '', role: '' };
    if ('reviewedBy' in op) draft.signoff.reviewedBy = op.reviewedBy && op.reviewedBy.name ? person(op.reviewedBy, 'Reviewed by', true) : null;
    if ('clientAck' in op) {
      if (!Array.isArray(op.clientAck) || op.clientAck.length > 6) bad('Up to 6 client acknowledgement lines.');
      draft.signoff.clientAck = op.clientAck.map(p => person(p || {}, 'Client', false));
    }
  },

  // Attest a control (client register). D19: who, role, document reference, date, expiry of at most 12 months. Prints
  // ATTESTED, never a pass; Liongard evidence supersedes it. CE+ assessor tests can't be attested.
  attest({ op, env, loaded, now, needRegister }) {
    const register = needRegister();
    const key = String(op.controlKey || '');
    const { row } = controlKey(key, loaded);
    if (row.assessorTest) bad('This test is performed by the Certification Body; it can\'t be attested.');
    register.attestations[key] = { ...person3(op, now), by: env.author, at: isoOf(env.clock) };
    return { register, touchedRegister: true };
  },
  unattest({ op, needRegister }) { const register = needRegister(); delete register.attestations[String(op.controlKey || '')]; return { register, touchedRegister: true }; },

  // Accept a risk on a control Liongard can fail (D19): client approver, reason, until-date, compensating controls.
  // The control keeps FAIL, adds RISK ACCEPTED, and still counts in the fail total.
  risk({ op, env, loaded, now, needRegister }) {
    const register = needRegister();
    const key = String(op.controlKey || '');
    const { row } = controlKey(key, loaded);
    if (!['full', 'partial'].includes(row.rating)) bad('Only a control Liongard tests can carry an accepted risk.');
    const until = day(op.until, 'Until');
    if (until <= now) bad('The until-date must be in the future.');
    // FIX-A A5: the same horizon as an attestation. The client re-confirms an accepted risk at least once a year.
    if (until > addMonths(now, RISK_MONTHS)) bad(`An accepted risk lasts at most ${RISK_MONTHS} months from the day it is accepted.`);
    register.risks[key] = {
      approver: short(op.approver, 'Client approver', true), reason: text(op.reason, { name: 'Reason', required: true, max: 2000 }),
      until: isoDay(until), compensating: text(op.compensating, { name: 'Compensating controls', max: 2000 }), by: env.author, at: isoOf(env.clock),
    };
    return { register, touchedRegister: true };
  },
  unrisk({ op, needRegister }) { const register = needRegister(); delete register.risks[String(op.controlKey || '')]; return { register, touchedRegister: true }; },

  // A governance answer (GV-xx), answered once per client. "yes" with who and date attests every control that cites
  // it, in every framework (never a technical pass); "partly" and "no" are shown but attest nothing.
  governance({ op, env, loaded, now, needRegister }) {
    const register = needRegister();
    const lcc = String(op.lcc || '');
    if (!govIds(loaded).has(lcc)) bad('Unknown governance question.');
    const answer = oneOf(op.answer, GOV_ANSWERS, 'Answer');
    register.governance[lcc] = { answer, ...person3(op, now), by: env.author, at: isoOf(env.clock) };
    return { register, touchedRegister: true };
  },
  ungovern({ op, needRegister }) { const register = needRegister(); delete register.governance[String(op.lcc || '')]; return { register, touchedRegister: true }; },

  // Acknowledge one linter warning ("this number or word is mine", D12). Recorded with the user and the time.
  ack({ draft, op, env, at }) {
    const w = isObj(op.warning) ? op.warning : bad('Bad warning.');
    const wid = typeof w.id === 'string' && /^[a-f0-9]{16}$/.test(w.id) ? w.id : bad('Bad warning.');
    if (!env.author) bad('Add your name under Sign-off (Prepared by) before acknowledging a warning.');
    draft.acks = [...draft.acks.filter(a => a.id !== wid), { id: wid, code: short(w.code, 'Code'), term: short(w.term, 'Term'), by: env.author, at }];
  },

  // Confirm one carried-forward item (D18, GR-8): the narrative, a control's commentary, a finding or a recommendation.
  confirm({ draft, op, env, at }) {
    const target = String(op.id || '');
    const done = b => (b && b.carried ? { ...b, carried: { ...b.carried, confirmed: true, by: env.author, at } } : b);
    let hit = false;
    if (draft.narrative && (draft.narrative.id === target || target === 'narrative')) { draft.narrative = done(draft.narrative); hit = true; }
    if (draft.plan && (draft.plan.id === target || target === 'plan')) { draft.plan = done(draft.plan); hit = true; }   // L20
    if (isObj(draft.narratives)) for (const k of Object.keys(draft.narratives)) if (draft.narratives[k].id === target) { draft.narratives[k] = done(draft.narratives[k]); hit = true; }
    for (const k of Object.keys(draft.commentary)) if (draft.commentary[k].id === target || k === target) { draft.commentary[k] = done(draft.commentary[k]); hit = true; }
    draft.findings = draft.findings.map(f => (f.id === target ? (hit = true, done(f)) : f));
    draft.recommendations = draft.recommendations.map(r => (r.id === target ? (hit = true, done(r)) : r));
    if (!hit) bad('Nothing to confirm with that id.');
  },
};

// Who, role, document reference, date and expiry (≤ 12 months after the date; default exactly 12 months).
function person3(op, now) {
  const date = day(op.date, 'Date');
  if (date > now + 864e5) bad('The date can\'t be in the future.');
  const cap = addMonths(date, ATTEST_MONTHS);
  const expires = op.expires ? day(op.expires, 'Expiry') : cap;
  if (expires > cap) bad('An attestation lasts at most 12 months from its date.');
  if (expires <= date) bad('The expiry must be after the date.');
  return { who: short(op.who, 'Who', true), role: short(op.role, 'Role'), document: short(op.document, 'Document reference'), date: isoDay(date), expires: isoDay(expires) };
}

// Keep the current order and switches; add any section the stored list lacks (and drop unknown ones).
function mergeSections(current, defaults) {
  const known = (current || []).filter(s => SECTION[s.id]);
  const out = known.map(s => ({ id: s.id, on: SECTION[s.id].locked ? true : s.on !== false }));
  for (const d of defaults) if (!out.some(s => s.id === d.id)) out.splice(SECTION_IDS.indexOf(d.id), 0, d);
  return out;
}

// ---------- Marks for the roll-up (rollup.js keys) ----------
// The governance questions (GVs) each control of a pack cites: its own governance LCCs (row.lccs) plus every GV whose
// pack.governance entry refs the row. → Map rowId → [lcc] (sorted). Rows the Certification Body tests are left out.
function governanceCites(pack, loaded) {
  const gv = govIds(loaded);
  const out = new Map();
  const add = (rowId, lcc) => {
    const row = pack.controls.find(x => x.id === rowId);
    if (!row || row.assessorTest || !gv.has(lcc)) return;
    if (!out.has(rowId)) out.set(rowId, new Set());
    out.get(rowId).add(lcc);
  };
  for (const ge of pack.governance || []) for (const r of ge.refs || []) add(r, ge.lcc);
  for (const row of pack.controls) for (const lcc of row.lccs || []) add(row.id, lcc);
  return new Map([...out].map(([k, v]) => [k, [...v].sort()]));
}

// FIX-A A4: how far each multi-statement control is from being attested by governance answers.
// governanceProgress(register, loaded, packIds, now?) → { 'c:<KEY>:<id>': { recorded, of, lccs } } for every control that
// cites two or more GVs. `recorded` counts "yes" answers not yet expired at `now` (when given).
function governanceProgress(register, loaded, packIds, now = null) {
  const out = {};
  const t = now == null ? null : timeOf(now);
  const gov = (register && register.governance) || {};
  const yes = lcc => {
    const g = Object.hasOwn(gov, lcc) ? gov[lcc] : null;
    return !!(g && g.answer === 'yes' && (t == null || Date.parse(`${g.expires}T00:00:00.000Z`) >= t));
  };
  for (const packId of packIds || []) {
    const pack = loaded && loaded.packs[packId];
    if (!pack) continue;
    for (const [rowId, lccs] of governanceCites(pack, loaded)) {
      if (lccs.length < 2) continue;
      out[`c:${pack.key}:${rowId}`] = { recorded: lccs.filter(yes).length, of: lccs.length, lccs };
    }
  }
  return out;
}

// marksOf(register, loaded, packIds, baseStatus) → marks
//   `q:<policyKey>` → { state } for governance answers that link an engine POLICY question.
//   `c:<KEY>:<id>`  → { state: 'attested', at: date, until: expires, ... } from a control attestation, or from
//                     governance answers: only when EVERY GV the control cites (pack.governance refs and row lccs) is
//                     answered "yes" (FIX-A A4). The earliest date and earliest expiry of those answers apply, so the
//                     attestation lapses with the first statement that does; `via` lists the GVs.
//                     → { state: 'exception', at, until, ... } from an accepted risk.
// A control can hold both an attestation and a risk in the register (its status may have changed between quarters);
// `baseStatus(key)` (the status with no control marks) picks the one that applies: a risk on fail/partial,
// otherwise the attestation. The roll-up decides everything else (GR-1, GR-3).
function marksOf(register, loaded, packIds, baseStatus = () => null) {
  const marks = {};
  if (!register) return marks;
  const common = (loaded && loaded.commonIndex && loaded.commonIndex.byId) || new Map();
  for (const [lcc, g] of Object.entries(register.governance || {})) {
    const c = common.get(lcc);
    if (c && c.policyKey) marks[`q:${c.policyKey}`] = { state: g.answer };
  }
  const attest = {};
  const gov = register.governance || {};
  // Governance "yes" on every GV a control cites → that control, in every framework of the report.
  for (const packId of packIds || []) {
    const pack = loaded && loaded.packs[packId];
    if (!pack) continue;
    for (const [rowId, lccs] of governanceCites(pack, loaded)) {
      const answers = lccs.map(l => (Object.hasOwn(gov, l) ? gov[l] : null));
      if (!answers.length || answers.some(g => !g || g.answer !== 'yes')) continue;
      // The answer that expires first speaks for the control (its who, role and document); dates are the earliest.
      const first = [...answers].sort((a, b) => String(a.expires).localeCompare(String(b.expires)))[0];
      const date = answers.map(g => g.date).sort()[0];
      attest[`c:${pack.key}:${rowId}`] = { state: 'attested', at: `${date}T00:00:00.000Z`, until: `${first.expires}T00:00:00.000Z`,
        who: first.who, role: first.role, document: first.document, by: first.by, via: lccs.join(', ') };
    }
  }
  // A control attestation wins over a governance one.
  for (const [key, a] of Object.entries(register.attestations || {})) {
    attest[key] = { state: 'attested', at: `${a.date}T00:00:00.000Z`, until: `${a.expires}T00:00:00.000Z`, who: a.who, role: a.role, document: a.document, by: a.by, via: null };
  }
  for (const [key, a] of Object.entries(attest)) marks[key] = a;
  for (const [key, r] of Object.entries(register.risks || {})) {
    const st = baseStatus(key);
    if (attest[key] && !['fail', 'partial'].includes(st)) continue;
    marks[key] = { state: 'exception', at: r.at, until: `${r.until}T00:00:00.000Z`, approver: r.approver, reason: r.reason, compensating: r.compensating, by: r.by };
  }
  return marks;
}

// ---------- Run again (D18) and corrections (D7) ----------
// runAgain(prevDraft, { id, clock, author, statusOf(controlKey) → status in the issued version, issuedVersion,
//           issuedAt }) → a new draft carrying the profile choices, frameworks, template, sections and MSP text.
// Carried text is flagged "Carried from v<n>: confirm" and stays out of the export until confirmed (GR-8). The
// register (attestations, risks, governance) is per client, so it needs no copy: expiry follows the new clock.
function runAgain(prev, { id: newId, clock, author = '', statusOf = () => null, issuedVersion, issuedAt = null } = {}) {
  const at = isoOf(clock);
  const n = issuedVersion || prev.version;
  const carry = (b, key) => (b ? { ...clone(b), carried: { fromReportId: prev.id, fromVersion: n, confirmed: false, statusThen: key ? statusOf(key) : null } } : b);
  const d = clone(prev);
  // FIX-A A15: the new draft follows an issued version, so "What changed" is available: back to the template's default
  // when the first report had it off only because there was nothing to compare with.
  const tmplOn = (((TEMPLATES[d.template] || TEMPLATES.qbr).sections || []).find(x => x.id === 'changes') || {}).on !== false;
  if (!prev.prior) d.sections = (d.sections || []).map(x => (x.id === 'changes' ? { ...x, on: tmplOn } : x));
  return {
    ...d,
    id: id(newId, 'report id'), createdAt: at, updatedAt: at, state: 'draft', version: 1, supersedes: null,
    prior: { reportId: prev.id, version: n, issuedAt }, snapshotId: null, acks: [],
    narrative: carry(d.narrative),
    ...(d.plan ? { plan: carry(d.plan) } : {}),   // L20
    ...(isObj(d.narratives) ? { narratives: Object.fromEntries(Object.entries(d.narratives).map(([k, b]) => [k, carry(b)])) } : {}),
    commentary: Object.fromEntries(Object.entries(d.commentary).map(([k, b]) => [k, carry(b, k)])),
    // Only open findings carry: a finding closed in the last report printed there under "Closed since last report".
    findings: d.findings.filter(f => f.status === 'open').map(f => carry(f, f.controls[0] || null)),
    recommendations: d.recommendations.map(r => carry(r)),
    carriedBy: author,
  };
}

// A correction of an issued version: the same report, version n+1, with a reason (D7).
function correction(issued, { reason, clock }) {
  const why = short(reason, 'Reason for the correction', true);
  const at = isoOf(clock);
  return { ...clone(issued), state: 'draft', version: issued.version + 1, supersedes: { version: issued.version, reason: why }, updatedAt: at, acks: [] };
}

// Check a stored draft is the shape this module writes (used when opening one from disk).
function checkDraft(d) {
  const e = [];
  if (!isObj(d)) return ['not an object'];
  if (d.schema !== SCHEMA) e.push('schema');
  if (typeof d.id !== 'string' || !ID_RE.test(d.id)) e.push('id');
  if (!Number.isInteger(d.envId)) e.push('envId');
  if (!['draft', 'issued'].includes(d.state)) e.push('state');
  if (!Array.isArray(d.frameworks) || d.frameworks.length > MAX_FRAMEWORKS) e.push('frameworks');
  if (!Array.isArray(d.sections)) e.push('sections');
  if (!isObj(d.commentary) || !Array.isArray(d.findings) || !Array.isArray(d.recommendations) || !Array.isArray(d.acks)) e.push('msp layer');
  if (!TEMPLATES[d.template]) e.push('template');
  if (!EDITIONS.includes(d.edition)) e.push('edition');
  if (d.layout != null && !LAYOUTS.includes(d.layout)) e.push('layout');
  if (d.narratives != null && !isObj(d.narratives)) e.push('narratives');
  return e;
}

module.exports = {
  SCHEMA, SECTIONS, SECTION, SECTION_IDS, TEMPLATES, EDITIONS, LANGUAGES, PAGE_SIZES, SEVERITIES, PRIORITIES, EFFORTS,
  GOV_ANSWERS, DELIVERIES, LAYOUTS, DEFAULT_LAYOUT, MAX_RESOURCES, MAX_TEXT, MAX_FINDINGS, MAX_RECS, MAX_FRAMEWORKS, ATTEST_MONTHS, RISK_MONTHS, DEFAULT_TITLE,
  newDraft, newRegister, apply, OPS, marksOf, governanceCites, governanceProgress, runAgain, correction, checkDraft, defaultSections, mergeSections,
  findControl, timeOf, isoOf, text,
};
