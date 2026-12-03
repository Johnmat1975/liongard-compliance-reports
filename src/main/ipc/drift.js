// drift group (3 Dec 2026, owner request): "what changed since the last report" for the pinned client.
//   drift:get     { baseline?: id } → DriftView
//   drift:export  { baseline?: id, format: 'pdf'|'html'|'csv', edition: 'client'|'technical', pageSize?, language?,
//                   confirmNames? } → { file } | null (dialog cancelled)
//
// DriftView = { client, current: { snapshotId, pulledOn, state } | null, baselines: [Baseline], baseline: Baseline | null,
//               reason: null | 'noEvidence' | 'onePull' | 'noNewEvidence', drift: Drift (report/drift.js) | null, language }
// Baseline  = { id, kind: 'issued'|'draft'|'pull', label, snapshotId, pulledOn, reportId?, version? }
//             id: "v:<reportId>:<n>" (an issued version), "d:<reportId>" (a draft with evidence), "s:<snapshotId>" (a pull)
//
// The comparison is always newest pull (current) against the baseline's pull. The default baseline is the newest issued
// version whose evidence is older than the current pull, else the newest such draft, else the pull before the current
// one. With a report as baseline, the change set of its frameworks (diff.js) is added: the baseline's own model (the
// stored issued model, never a rebuild) against the same report rebuilt over the current pull.
// Read-only: nothing is written except the exported file (and nothing is sent to Liongard).
const path = require('node:path');
const SNAP = require('../report/snapshot');
const DRIFT = require('../report/drift');
const RD = require('../report/render-drift');
const PDF = require('../report/pdf');
const R = require('./report');
const X = require('./export');

const bad = (msg = 'Bad request.') => { throw new Error(msg); };
const obj = v => { if (v == null) return {}; if (typeof v !== 'object' || Array.isArray(v)) bad(); return v; };
const REPORT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const fs = require('node:fs');
const day = iso => String(iso || '').slice(0, 10);

function reportIds(ctx, pin) {
  try { return fs.readdirSync(ctx.store.file(path.posix.join('clients', pin.instance, String(pin.envId), 'reports'))).filter(n => REPORT_ID.test(n)); } catch { return []; }
}

// Every possible baseline of the pinned client, newest evidence first.
function baselinesOf(ctx, pin, snaps) {
  const pulled = new Map(snaps.map(s => [s.id, s.pulledOn]));
  const out = [];
  for (const id of reportIds(ctx, pin)) {
    let draft;
    try { draft = R.readDraft(ctx, pin, id); } catch { continue; }
    const title = draft.title || 'Report';
    for (const v of R.versionsOf(ctx, pin, id)) {
      const m = R.storedModel(ctx, pin, id, v.n);
      const snapshotId = m && m.locked && m.locked.basis && m.locked.basis.snapshotId;
      if (!snapshotId || !pulled.has(snapshotId)) continue;
      out.push({ id: `v:${id}:${v.n}`, kind: 'issued', title, label: `${title} · version ${v.n}, issued ${day(v.issuedAt)}`, snapshotId, pulledOn: pulled.get(snapshotId), reportId: id, version: v.n, issuedAt: v.issuedAt });
    }
    if (draft.state === 'draft' && draft.snapshotId && pulled.has(draft.snapshotId)) {
      out.push({ id: `d:${id}`, kind: 'draft', title, label: `${title} · draft`, snapshotId: draft.snapshotId, pulledOn: pulled.get(draft.snapshotId), reportId: id });
    }
  }
  for (const s of snaps) out.push({ id: `s:${s.id}`, kind: 'pull', label: `Evidence pull of ${day(s.pulledOn)}`, snapshotId: s.id, pulledOn: s.pulledOn });
  const rank = { issued: 0, draft: 1, pull: 2 };
  return out.sort((a, b) => b.pulledOn.localeCompare(a.pulledOn) || rank[a.kind] - rank[b.kind] || String(b.issuedAt || '').localeCompare(String(a.issuedAt || '')));
}

// "The last report" is the newest issued version (else the newest draft with evidence). When it already uses the newest
// pull there is nothing newer to show (reason noNewEvidence; an older baseline can still be picked). With no report,
// the pull before the newest one.
function defaultOf(baselines, current) {
  const last = baselines.find(b => b.kind === 'issued') || baselines.find(b => b.kind === 'draft');
  if (last) return last;
  return baselines.find(b => b.kind === 'pull' && b.snapshotId !== current.id && b.pulledOn <= current.pulledOn) || null;
}

// The two report models for the change set of a report baseline (null when there is no report or a build fails).
function modelsOf(ctx, pin, b, current) {
  if (!b.reportId) return { prevModel: null, nextModel: null, draft: null };
  let draft;
  try { draft = R.readDraft(ctx, pin, b.reportId); } catch { return { prevModel: null, nextModel: null, draft: null }; }
  const register = R.readRegister(ctx, pin);
  const build = d => R.viewOf(ctx, pin, d, register).model;
  let prevModel = null, nextModel = null;
  try { prevModel = b.kind === 'issued' ? R.storedModel(ctx, pin, b.reportId, b.version) : build({ ...draft, prior: null }); } catch {}
  try { nextModel = build({ ...draft, state: 'draft', snapshotId: current.id, prior: null }); } catch {}
  return { prevModel, nextModel, draft };
}

function languageFor(ctx, pin, draft, prevModel, requested) {
  if (typeof requested === 'string' && /^[a-z]{2}(-[A-Z]{2})?$/.test(requested)) return requested;
  if (prevModel && prevModel.meta && prevModel.meta.language) return prevModel.meta.language;
  if (draft && draft.language) return draft.language;
  try { return R.languageOf(R.profileOf(ctx, pin), R.brandOf(ctx)); } catch { return 'en-GB'; }
}

function compute(ctx, payload) {
  const pin = R.pinned(ctx);
  const p = obj(payload);
  const snaps = SNAP.list(ctx.store, pin);
  const base = { client: pin.envName, current: null, baselines: [], baseline: null, reason: null, drift: null, language: null };
  if (!snaps.length) return { ...base, reason: 'noEvidence' };
  const cur = snaps[0];
  const baselines = baselinesOf(ctx, pin, snaps);
  const current = { snapshotId: cur.id, pulledOn: cur.pulledOn, state: cur.state };
  if (snaps.length < 2) return { ...base, current, baselines, reason: 'onePull' };
  let b = null;
  if (p.baseline != null) {
    if (typeof p.baseline !== 'string') bad('Bad baseline.');
    b = baselines.find(x => x.id === p.baseline) || bad('That report or evidence pull is no longer on this computer.');
  } else b = defaultOf(baselines, cur);
  if (!b || b.snapshotId === cur.id) return { ...base, current, baselines, baseline: b, reason: 'noNewEvidence' };
  const prev = SNAP.load(ctx.store, pin, b.snapshotId), next = SNAP.load(ctx.store, pin, cur.id);
  const { prevModel, nextModel, draft } = modelsOf(ctx, pin, b, cur);
  const drift = DRIFT.drift(prev, next, { prevModel, nextModel });
  return { ...base, current, baselines, baseline: b, drift, language: languageFor(ctx, pin, draft, prevModel, p.language), draft, pin };
}

const strip = v => { const { draft, pin, ...rest } = v; return rest; };   // eslint-disable-line no-unused-vars

const handlers = {
  get(payload, ctx) { return strip(compute(ctx, payload)); },

  async export(payload, ctx, event) {
    const p = obj(payload);
    const format = ['pdf', 'html', 'csv'].includes(p.format) ? p.format : bad('Choose PDF, HTML or CSV.');
    const edition = p.edition === 'technical' ? 'technical' : p.edition === 'client' || p.edition == null ? 'client' : bad('Choose the client or technical edition.');
    if (edition === 'technical' && p.confirmNames !== true) bad('The technical edition names devices and accounts: confirm before exporting it.');
    if (ctx.exporting) bad('Another export is still running. Try again when it has finished.');
    const v = compute(ctx, p);
    if (!v.drift) bad(v.reason === 'noEvidence' ? 'Collect evidence for this client first.' : 'Collect fresh evidence first: there is nothing newer than the last report to compare.');
    const brand = R.brandOf(ctx);
    const pageSize = p.pageSize != null ? PDF.pageSizeOf(p.pageSize) : X.pageOf(ctx, v.draft || { instance: v.pin.instance, envId: v.pin.envId }, null);
    const view = { drift: v.drift, client: v.client, msp: brand.name || '', preparedBy: (brand.preparedBy && brand.preparedBy.name) || '',
      baseline: { ...v.baseline }, current: v.current, language: v.language, edition, pageSize };
    const safe = s => String(s || 'Client').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'Client';
    const name = `${safe(v.client)}-drift-${day(v.drift.from)}-to-${day(v.drift.to)}${edition === 'technical' ? '-technical' : ''}.${format}`;
    ctx.exporting = true;
    try {
      let bytes;
      if (format === 'csv') bytes = Buffer.from(RD.driftCsv(view), 'utf8');
      else {
        const htmlDoc = RD.renderDrift(view);
        if (format === 'html') bytes = Buffer.from(htmlDoc, 'utf8');
        else {
          if (!ctx.printer) {
            const E = X.electronOf(ctx);
            if (!E || typeof E.BrowserWindow !== 'function') bad('PDF printing is only available in the app.');
            ctx.printer = PDF.createPrinter({ BrowserWindow: E.BrowserWindow, tmpRoot: ctx.app && typeof ctx.app.getPath === 'function' ? ctx.app.getPath('temp') : undefined });
          }
          bytes = await ctx.printer.print({ html: htmlDoc, footer: RD.driftFooter(view), pageSize });
        }
      }
      const file = await X.saveBytes(ctx, event, name, format, bytes);
      return file ? { file } : null;
    } finally { ctx.exporting = false; }
  },
};

function register(handle, ctx) {
  handle('drift:get', p => handlers.get(p, ctx));
  handle('drift:export', (p, e) => handlers.export(p, ctx, e));
}

module.exports = { register, handlers, baselinesOf, defaultOf, compute };
