// report group (WP8): drafts and the MSP layer, for the report builder (S6) and history (S8).
//   report:list      none → { items: [ReportSummary] } for the pinned client, newest first
//   report:create    { frameworks: [packId 1..4], primary?, recommended?: [packId], reasons?: { packId: text },
//                      template?: 'qbr'|'auditor', edition?: 'client'|'technical', language?, title? } → ReportView
//                    language: the payload's, else the client's default report language (must-fix language-picker:
//                    the one saved on the client profile, else the brand's, else from the client's first country
//                    (FR → fr, DE/AT/CH → de, JP → ja, US → en-US, …, otherwise en-GB), else the MSP region), so a new
//                    draft never starts without one. See src/main/client-language.js.
//   report:open      { reportId } → ReportView
//   report:save      { reportId, ops: [Op] } → ReportView. Ops are edits.js operations, applied in order, all or
//                    nothing: meta, frameworks, snapshot, section, move, hideGroup, showGroup, narrative, commentary,
//                    finding, removeFinding, recommendation, removeRecommendation, signoff, attest, unattest, risk,
//                    unrisk, governance, ungovern, ack, confirm.
//   report:runAgain  { reportId, pull?: false } → ReportView + { run: RunView | null, runError }: clones the last issued
//                    version into a new draft (carried text flagged until confirmed) and starts a fresh pull.
//   report:diff      { reportId } → { prior: { reportId, version, issuedAt } | null, buckets, counts }
//   report:delete    { reportId, confirm: true } → { removed }: a draft that was never issued.
//   report:open      { reportId, version: n } (WP10) → the issued version n, read-only, from its stored model.
// report:preview, report:preflight, report:issue and report:correct are registered by ipc/export.js (WP10).
//
// Everything is scoped to the client pinned with env:select ({ instance, envId } from settings, held in main). A
// stored record whose own instance or environment doesn't match its folder is refused. Records live in the encrypted
// store (WP3): clients/<instance>/<envId>/reports/<reportId>/report.json and clients/<instance>/<envId>/register.json.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const loader = require('../report/loader');
const SNAP = require('../report/snapshot');
const EDITS = require('../report/edits');
const MODEL = require('../report/model');
const LINT = require('../report/lint');
const DIFF = require('../report/diff');
const PAPER = require('../report/paper');
const PROFILE = require('./profile');
const I18N = require('../report/i18n');   // i18n foundation (additive): report output languages
const LANG = require('../client-language');   // must-fix language-picker
const LAYOUT = require('../report/layout');     // must-fix one-report-per-framework

const bad = (msg = 'Bad request.') => { throw new Error(msg); };
const obj = v => { if (v == null) return {}; if (typeof v !== 'object' || Array.isArray(v)) bad(); return v; };
const REPORT_ID = /^[A-Za-z0-9-]{8,64}$/;
const MAX_OPS = 50;

// ---------- Pinned client and paths ----------
function pinned(ctx) {
  const s = ctx.settings();
  const env = s.env;
  const instance = String(s.instance || (ctx.api && ctx.api.synth && ctx.api.synth() ? 'synth' : ''));
  if (!env || !Number.isInteger(env.ID) || env.ID <= 0) bad('Choose a client first.');
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(instance)) bad('Connect to Liongard first.');
  return { instance, envId: env.ID, envName: String(env.Name || '') };
}
const reportId = v => (typeof v === 'string' && REPORT_ID.test(v) ? v : bad('Bad report id.'));
const clientDir = pin => path.posix.join('clients', pin.instance, String(pin.envId));
const reportDir = (pin, id) => path.posix.join(clientDir(pin), 'reports', reportId(id));
const draftFile = (pin, id) => path.posix.join(reportDir(pin, id), 'report.json');
const registerFile = pin => path.posix.join(clientDir(pin), 'register.json');
const versionDir = (pin, id, n) => path.posix.join(reportDir(pin, id), 'versions', String(n));

function notWhileClearing(ctx) {
  if (ctx.jobs && typeof ctx.jobs.isHalted === 'function' && ctx.jobs.isHalted()) bad('Report data is being cleared on this computer. Try again in a moment.');
}

// ---------- Records ----------
function readDraft(ctx, pin, id) {
  const d = ctx.store.read(draftFile(pin, id), null);
  if (!d) bad('That report is no longer on this computer.');
  if (d.instance !== pin.instance || d.envId !== pin.envId || d.id !== id) bad('That report belongs to a different client.');
  const problems = EDITS.checkDraft(d);
  if (problems.length) bad(`That report is damaged (${problems.slice(0, 3).join('; ')}).`);
  return d;
}
function readRegister(ctx, pin) {
  const r = ctx.store.read(registerFile(pin), null);
  if (!r) return EDITS.newRegister(pin);
  if (r.instance !== pin.instance || r.envId !== pin.envId) bad('The attestation register belongs to a different client.');
  return r;
}
function writeDraft(ctx, pin, d) { ctx.store.write(draftFile(pin, d.id), d); }
function writeRegister(ctx, pin, r) { ctx.store.write(registerFile(pin), { ...r, instance: pin.instance, envId: pin.envId }); }

// The issued versions of a report (WP10 writes versions/<n>/version.json and model.json), newest last.
function versionsOf(ctx, pin, id) {
  let names = [];
  try { names = fs.readdirSync(ctx.store.file(path.posix.join(reportDir(pin, id), 'versions'))).filter(n => /^\d{1,4}$/.test(n)); } catch { return []; }
  return names.map(Number).sort((a, b) => a - b).map(n => {
    let v = null;
    try { v = ctx.store.read(path.posix.join(versionDir(pin, id, n), 'version.json'), null); } catch {}
    return v ? { n, issuedAt: v.issuedAt || null } : null;
  }).filter(Boolean);
}
function storedModel(ctx, pin, id, n) {
  const m = ctx.store.read(path.posix.join(versionDir(pin, id, n), 'model.json'), null);
  return m && m.kind === 'lgcr-report' ? m : null;
}

function profileOf(ctx, pin) {
  try {
    const rec = ctx.store.read(PROFILE.fileOf(pin), null);
    return rec && rec.instance === pin.instance && rec.envId === pin.envId ? rec.profile || null : null;
  } catch { return null; }
}
const brandOf = ctx => { try { return (ctx.brand && ctx.brand()) || {}; } catch { return {}; } };
// L11: the MSP Brand paper default (page size, region with the settings region as fallback) for model.meta.pageSize.
const mspPaperOf = ctx => { let st = null; try { st = ctx.settings && ctx.settings(); } catch {} return PAPER.mspOf(brandOf(ctx), st); };

// FIX-A A13: a report always starts with a language, so a first Issue is never blocked on it. The client's country
// decides (the profile's first named country): US → English (US), any other → English (UK). With no country, the MSP's
// region does the same. The draft stays editable; pre-flight still blocks a language that is truly null.
// Must-fix language-picker: kept for callers; the client default (with the saved per-client choice) is
// PROFILE.clientLanguage. A country with a shipped report language now starts in it (FR → fr).
function languageOf(profile, brand = {}) {
  const countries = profile && Array.isArray(profile.countries) ? profile.countries : null;
  return LANG.resolve({ countries, brand: { region: brand && brand.region } }).language;
}

// Who is editing: the draft's "Prepared by", else the brand's default, else this computer's user name.
function authorOf(ctx, draft) {
  const p = draft && draft.signoff && draft.signoff.preparedBy && draft.signoff.preparedBy.name;
  if (p) return p;
  const b = brandOf(ctx).preparedBy;
  if (b && b.name) return String(b.name).slice(0, 200);
  try { return os.userInfo().username || 'MSP user'; } catch { return 'MSP user'; }
}

// Attach the newest snapshot of this client to a draft that has none (after "Run again", only one pulled since).
function attachSnapshot(ctx, pin, draft) {
  if (draft.snapshotId || draft.state !== 'draft') return draft;
  const list = SNAP.list(ctx.store, pin).filter(s => !draft.prior || s.pulledOn >= draft.createdAt);
  if (!list.length) return draft;
  const d = { ...draft, snapshotId: list[0].id };
  writeDraft(ctx, pin, d);
  return d;
}

// ---------- The view the renderer gets ----------
// ReportView = { draft, register, model | null, lint | null, readOnly, needsRun, snapshots: [summary], versions,
//                languageStatus, languages } (i18n, additive: the review state of draft.language and the picker list)
function viewOf(ctx, pin, draft, register, { purpose = 'preview' } = {}) {
  const loaded = ctx.packs();
  const versions = versionsOf(ctx, pin, draft.id);
  const snapshots = SNAP.list(ctx.store, pin);
  const base = { draft, register, versions, snapshots, readOnly: draft.state !== 'draft', ...I18N.viewStatus(draft.language) };
  // An issued version shows exactly what was issued (AC-19): its stored model, never a rebuild.
  if (draft.state === 'issued') {
    const m = storedModel(ctx, pin, draft.id, draft.version);
    return { ...base, model: m, lint: m ? LINT.lint(m, draft.acks) : null, needsRun: false, ...storedLayout(m) };
  }
  if (!draft.snapshotId) return { ...base, model: null, lint: null, needsRun: true, layout: LAYOUT.effective(draft), reports: [] };
  const set = setOf(ctx, pin, draft, register, { purpose });
  // Must-fix one-report-per-framework: the builder edits the combined model; the linter reads every framework's own
  // report too (a shared narrative is checked against each), and `reports` lists them (no models) for the switcher.
  return { ...base, model: set.combined, lint: LAYOUT.lintSet(set, draft.acks), needsRun: false, layout: set.layout, reports: LAYOUT.reportsView(set) };
}
// The report set of a draft with evidence (report/layout.js): the combined model, plus one model per framework in the
// per-framework layout. `now` is the clock (Issue passes its issue time).
function setOf(ctx, pin, draft, register, { purpose = 'preview', now = null, brand = null } = {}) {
  const snapshot = SNAP.load(ctx.store, pin, draft.snapshotId);
  const prior = draft.prior ? storedModel(ctx, pin, draft.prior.reportId, draft.prior.version) : null;
  const exclusions = require('./exclusions').itemsFor(ctx, pin);   // L22 (mfa-exclusions, additive; lazy: circular)
  return LAYOUT.buildSet(snapshot, ctx.packs(), profileOf(ctx, pin), { draft, register, exclusions }, now || ctx.now(),
    { msp: { name: (brand || brandOf(ctx)).name || '' }, prior, purpose, paper: mspPaperOf(ctx) });
}
// An issued version's layout, from its stored (combined) model.
const storedLayout = m => ({ layout: (m && m.meta && m.meta.layout) || 'combined', reports: (m && m.meta && Array.isArray(m.meta.reports) && m.meta.layout === 'perFramework') ? m.meta.reports.map(r => ({ ...r })) : [] });

// WP10: one issued version, read-only, from its stored model (never a rebuild, AC-19). n must be an issued version.
function versionNumber(ctx, pin, id, n) {
  if (!Number.isInteger(n) || n < 1) bad('Bad version number.');
  if (!versionsOf(ctx, pin, id).some(v => v.n === n)) bad(`Version ${n} of this report has not been issued.`);
  return n;
}
function versionView(ctx, pin, draft, n) {
  const v = versionNumber(ctx, pin, draft.id, n);
  const m = storedModel(ctx, pin, draft.id, v);
  if (!m) bad(`Version ${v} of this report can't be read.`);
  const register = readRegister(ctx, pin);
  return { draft, register, versions: versionsOf(ctx, pin, draft.id), snapshots: SNAP.list(ctx.store, pin), readOnly: true, version: v,
    model: m, lint: LINT.lint(m, []), needsRun: false, ...I18N.viewStatus((m.meta && m.meta.language) || draft.language), ...storedLayout(m) };
}

// ---------- Handlers (plain functions of payload and ctx, so tests can call them without Electron) ----------
const handlers = {
  // UI review 2026-12-01 (additive): each item also carries envId, frameworkNames (the packs' names) and evidenceAt
  // (when its evidence was pulled). { scope: 'all' } lists every client of the connected instance on this computer
  // (Drafts / Report history "All clients", U7); each item says its envId, and `current` marks the pinned client's.
  list(payload, ctx) {
    const pin = pinned(ctx);
    const p = obj(payload);
    let loaded = null;
    try { loaded = ctx.packs(); } catch {}
    const nameOf = id => (loaded && loaded.packs && loaded.packs[id] && loaded.packs[id].name) || String(id).toUpperCase();
    let pins = [pin];
    if (p.scope === 'all') {
      let envs = [];
      try { envs = fs.readdirSync(ctx.store.file(path.posix.join('clients', pin.instance))).filter(n => /^[1-9]\d{0,9}$/.test(n)).map(Number); } catch {}
      pins = [pin, ...envs.filter(e => e !== pin.envId).map(envId => ({ instance: pin.instance, envId, envName: '' }))];
    }
    const items = [];
    for (const pn of pins) {
      let names = [];
      try { names = fs.readdirSync(ctx.store.file(path.posix.join(clientDir(pn), 'reports'))).filter(n => REPORT_ID.test(n)); } catch { continue; }
      let pulled = new Map();
      try { pulled = new Map(SNAP.list(ctx.store, pn).map(x => [x.id, x.pulledOn])); } catch {}
      for (const id of names) {
        try {
          const d = readDraft(ctx, pn, id);
          items.push({ id: d.id, title: d.title, clientName: d.clientName, state: d.state, version: d.version, frameworks: d.frameworks, primary: d.primary,
            template: d.template, edition: d.edition, createdAt: d.createdAt, updatedAt: d.updatedAt, snapshotId: d.snapshotId, prior: d.prior, versions: versionsOf(ctx, pn, id),
            envId: pn.envId, current: pn.envId === pin.envId, frameworkNames: (d.frameworks || []).map(nameOf), evidenceAt: (d.snapshotId && pulled.get(d.snapshotId)) || null });
        } catch {}
      }
    }
    return { items: items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) };
  },

  create(payload, ctx) {
    notWhileClearing(ctx);
    const pin = pinned(ctx);
    const p = obj(payload);
    const loaded = ctx.packs();
    const brand = brandOf(ctx);
    let draft = EDITS.newDraft({
      id: randomUUID(), instance: pin.instance, envId: pin.envId, clientName: pin.envName,
      frameworks: p.frameworks, primary: p.primary, recommended: p.recommended, reasons: p.reasons,
      template: p.template, edition: p.edition, language: p.language ?? PROFILE.clientLanguage(ctx, pin).language, pageSize: p.pageSize ?? null,
      layout: p.layout ?? null,   // must-fix one-report-per-framework: absent → one report per framework (2 or more)
      title: p.title, preparedBy: brand.preparedBy || null, clock: ctx.now(), author: authorOf(ctx, null),
    }, loaded);
    if (!draft.frameworks.length) bad('Choose at least one framework.');
    writeDraft(ctx, pin, draft);
    draft = attachSnapshot(ctx, pin, draft);
    return viewOf(ctx, pin, draft, readRegister(ctx, pin));
  },

  open(payload, ctx) {
    const pin = pinned(ctx);
    const p = obj(payload);
    const id = reportId(p.reportId);
    // WP10: { reportId, version: n } opens issued version n read-only (history, S8), exactly as stored.
    if (p.version != null) return versionView(ctx, pin, readDraft(ctx, pin, id), p.version);
    const draft = attachSnapshot(ctx, pin, readDraft(ctx, pin, id));
    return viewOf(ctx, pin, draft, readRegister(ctx, pin));
  },

  save(payload, ctx) {
    notWhileClearing(ctx);
    const pin = pinned(ctx);
    const p = obj(payload);
    const id = reportId(p.reportId);
    if (!Array.isArray(p.ops) || !p.ops.length || p.ops.length > MAX_OPS) bad(`Send 1 to ${MAX_OPS} edits.`);
    const loaded = ctx.packs();
    const draft = readDraft(ctx, pin, id);
    const register = readRegister(ctx, pin);
    // The current model (when there is evidence) gives text blocks their evidence hash and the linter's warnings.
    let current = null, currentLint = null;
    try { if (draft.state === 'draft' && draft.snapshotId) { const v = viewOf(ctx, pin, draft, register); current = v.model; currentLint = v.lint; } } catch {}
    const warnings = currentLint ? currentLint.warnings : [];   // one-report-per-framework: every report's warnings
    const env = {
      clock: ctx.now(), author: authorOf(ctx, draft), loaded,
      hashOf: current ? cites => MODEL.evidenceHash(current, cites) : null,
    };
    let state = { draft, register };
    for (const raw of p.ops) {
      const op = obj(raw);
      if (op.op === 'snapshot') SNAP.load(ctx.store, pin, op.snapshotId);   // must exist and belong to this client
      if (op.op === 'ack') {
        const w = warnings.find(x => x.id === (op.warning && op.warning.id) || x.id === op.id);
        if (!w) bad('That warning no longer applies; refresh the report.');
        state = EDITS.apply(state, { op: 'ack', warning: { id: w.id, code: w.code, term: w.term } }, { ...env, author: authorOf(ctx, state.draft) });
        continue;
      }
      state = EDITS.apply(state, op, { ...env, author: authorOf(ctx, state.draft) });
    }
    if (JSON.stringify(state.register) !== JSON.stringify(register)) writeRegister(ctx, pin, state.register);
    writeDraft(ctx, pin, state.draft);
    return viewOf(ctx, pin, state.draft, state.register);
  },

  runAgain(payload, ctx) {
    notWhileClearing(ctx);
    const pin = pinned(ctx);
    const p = obj(payload);
    const id = reportId(p.reportId);
    const cur = readDraft(ctx, pin, id);
    const versions = versionsOf(ctx, pin, id);
    const last = versions[versions.length - 1];
    if (!last) bad('Issue this report before running it again.');
    const prevModel = storedModel(ctx, pin, id, last.n);
    // The MSP layer as issued (WP10 may keep it beside the model); otherwise the report record.
    const issuedDraft = ctx.store.read(path.posix.join(versionDir(pin, id, last.n), 'draft.json'), null) || cur;
    const statusOf = k => (prevModel && prevModel.locked.controls[k] ? prevModel.locked.controls[k].status : null);
    const draft = EDITS.runAgain(issuedDraft, { id: randomUUID(), clock: ctx.now(), author: authorOf(ctx, cur), statusOf, issuedVersion: last.n, issuedAt: last.issuedAt });
    draft.instance = pin.instance;
    draft.envId = pin.envId;
    writeDraft(ctx, pin, draft);
    let run = null, runError = null;
    if (p.pull !== false && ctx.run && typeof ctx.run.start === 'function') {
      try { run = ctx.run.start({ packs: draft.frameworks }); } catch (e) { runError = String((e && e.message) || e); }
    }
    return { ...viewOf(ctx, pin, draft, readRegister(ctx, pin)), run, runError };
  },

  diff(payload, ctx) {
    const pin = pinned(ctx);
    const id = reportId(obj(payload).reportId);
    const draft = readDraft(ctx, pin, id);
    if (!draft.prior) return { prior: null, buckets: null, counts: null };
    const prior = storedModel(ctx, pin, draft.prior.reportId, draft.prior.version);
    if (!prior) return { prior: { ...draft.prior, missing: true }, buckets: null, counts: null };
    const view = viewOf(ctx, pin, attachSnapshot(ctx, pin, draft), readRegister(ctx, pin));
    if (!view.model) return { prior: draft.prior, buckets: null, counts: null, needsRun: true };
    return { prior: draft.prior, ...DIFF.diff(prior, view.model) };
  },

  delete(payload, ctx) {
    notWhileClearing(ctx);
    const pin = pinned(ctx);
    const p = obj(payload);
    if (p.confirm !== true) bad('Confirm the delete.');
    const id = reportId(p.reportId);
    readDraft(ctx, pin, id);
    if (versionsOf(ctx, pin, id).length) bad('This report has issued versions; they are kept for the retention period (Settings).');
    return { removed: ctx.store.removeTree(reportDir(pin, id)) };
  },
};

function register(handle, ctx) {
  if (!ctx.packs) ctx.packs = () => loader.loadDefault();
  handle('report:list', p => handlers.list(p, ctx));
  handle('report:create', p => handlers.create(p, ctx));
  handle('report:open', p => handlers.open(p, ctx));
  handle('report:save', p => handlers.save(p, ctx));
  handle('report:runAgain', p => handlers.runAgain(p, ctx));
  handle('report:diff', p => handlers.diff(p, ctx));
  handle('report:delete', p => handlers.delete(p, ctx));
}

module.exports = {
  register, handlers, pinned, draftFile, registerFile, reportDir, versionDir, versionsOf, storedModel, viewOf, MAX_OPS,
  // WP10 (ipc/export.js) reuses these
  readDraft, readRegister, writeDraft, profileOf, brandOf, authorOf, versionNumber, versionView, notWhileClearing, reportId,
  languageOf,   // FIX-A A13
  mspPaperOf,   // L11
  setOf, storedLayout,   // must-fix one-report-per-framework
};
