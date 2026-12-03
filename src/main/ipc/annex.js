// annex group (3 Dec 2026, owner request; specialist review 2 Dec §1.4): the evidence annex of a report, for the assessor.
//   annex:status  { reportId, version? } → { available, reason, frameworks: [{ packId, key, name, rows }], rows, disagree: [checkKey], names }
//                 reason: null | 'noEvidence' (the draft has no pull) | 'beforeAnnex' (the pull predates the annex)
//                         | 'snapshotGone' (the report's pull is no longer on this computer)
//   annex:export  { reportId, version?, format: 'pdf'|'html'|'csv', pageSize?, confirmNames } → Saved | null (cancelled)
//                 PDF and HTML: one file per framework of the report (in one folder when there are several);
//                 CSV: one file, every framework, one row per item per check.
//
// The annex is built from the report's own model (a draft's current model, or an issued version's frozen model, never a
// rebuild) and the evidence snapshot that model names, so it states exactly the evidence behind that report version.
// It always names people and devices: every export needs confirmNames (D11). Logged in the exports log like any export.
const path = require('node:path');
const SNAP = require('../report/snapshot');
const ANNEX = require('../report/annex');
const RA = require('../report/render-annex');
const EDITS = require('../report/edits');
const ISSUE = require('../report/issue');
const PDF = require('../report/pdf');
const R = require('./report');
const X = require('./export');

const bad = (msg = 'Bad request.') => { throw new Error(msg); };
const obj = v => { if (v == null) return {}; if (typeof v !== 'object' || Array.isArray(v)) bad(); return v; };
const REASON_TEXT = {
  noEvidence: 'Collect evidence for this report first.',
  beforeAnnex: 'This report’s evidence was collected before the evidence annex existed, so its item lists weren’t kept. Collect fresh evidence and refresh the report (or start a correction of an issued version), then export the annex.',
  snapshotGone: 'The evidence pull behind this report is no longer on this computer, so the annex can’t be built.',
};

// The report's model (draft or issued) and its snapshot.
function sourceOf(ctx, p) {
  const t = X.target(ctx, p);
  let model;
  if (t.n) {
    model = R.storedModel(ctx, t.pin, t.id, t.n);
    if (!model) bad(`Version ${t.n} of this report can't be read.`);
  } else {
    if (!t.draft.snapshotId) return { t, model: null, snap: null, reason: 'noEvidence' };
    // The technical edition: the model carries the attestation register in full (who, role, document, dates).
    model = R.setOf(ctx, t.pin, { ...t.draft, edition: 'technical' }, R.readRegister(ctx, t.pin), { purpose: 'export' }).combined;
  }
  const id = model.locked && model.locked.basis && model.locked.basis.snapshotId;
  let snap = null;
  try { snap = SNAP.load(ctx.store, t.pin, id); } catch { return { t, model, snap: null, reason: 'snapshotGone' }; }
  return { t, model, snap, reason: snap.annex ? null : 'beforeAnnex' };
}

function docsOf(ctx, src) {
  const { model, snap } = src;
  const brand = R.brandOf(ctx);
  return model.locked.frameworks.map(f => {
    const view = ANNEX.viewOf(model, snap, f.id);
    return { view, hash: ANNEX.hashOf(view), client: model.client.name, msp: brand.name || (model.msp && model.msp.name) || '',
      report: { title: model.meta.title || '', version: model.meta.version, draft: !!model.meta.draft }, language: model.meta.language || 'en-GB', pageSize: model.meta.pageSize };
  });
}

const handlers = {
  status(payload, ctx) {
    const p = obj(payload);
    const src = sourceOf(ctx, p);
    if (src.reason) return { available: false, reason: src.reason, message: REASON_TEXT[src.reason], frameworks: [], rows: 0, names: null };
    const docs = docsOf(ctx, src);
    const T = docs.map(d => ANNEX.totalsOf(d.view));
    return {
      available: true, reason: null, message: null,
      frameworks: docs.map((d, i) => ({ packId: d.view.packId, key: d.view.framework.key, name: d.view.framework.name, rows: T[i].rows })),
      rows: T.reduce((n, x) => n + x.rows, 0),
      // Checks whose item list doesn't add up to the engine's own count (the annex prints that beside them).
      disagree: [...new Set(docs.flatMap(d => d.view.checks.filter(c => c.agree === false).map(c => c.key)))],
      names: { warning: `The evidence annex names people, accounts and devices at ${src.model.client.name}. Share it only with the assessor and the people who need the names.` },
    };
  },

  async export(payload, ctx, event) {
    const p = obj(payload);
    const format = ['pdf', 'html', 'csv'].includes(p.format) ? p.format : bad('Choose PDF, HTML or CSV.');
    if (p.confirmNames !== true) bad('The evidence annex names people, accounts and devices: confirm before exporting it.');
    const src = sourceOf(ctx, p);
    if (src.reason) bad(REASON_TEXT[src.reason]);
    if (ctx.exporting) bad('Another export is still running. Try again when it has finished.');
    const docs = docsOf(ctx, src);
    const pageSize = p.pageSize != null ? PDF.pageSizeOf(p.pageSize) : src.model.meta.pageSize;
    for (const d of docs) d.pageSize = pageSize;
    const { t, model } = src;
    const issuedAt = t.n ? (R.versionsOf(ctx, t.pin, t.id).find(v => v.n === t.n) || {}).issuedAt : null;
    const date = String(issuedAt || EDITS.isoOf(ctx.now())).slice(0, 10);
    const draft = !!model.meta.draft, version = model.meta.version;
    // "<Client>-<CODE>-annex-<date>-v<n>[-DRAFT].<ext>": "annex" sits outside the framework part, which fileName caps
    // at 20 characters (a four-framework CSV code would otherwise cut it to "…-ISO-an-").
    const nameOf = (code, ext) => ISSUE.fileName({ client: model.client.name, framework: code, date, version, draft, ext }).replace(`-${date}-v`, `-annex-${date}-v`);
    ctx.exporting = true;
    try {
      let list;
      if (format === 'csv') list = [{ name: nameOf(model.meta.fileCode || 'evidence', 'csv'), bytes: Buffer.from(RA.annexCsv(docs), 'utf8'), packId: null, framework: null }];
      else {
        list = [];
        for (const d of docs) {
          const htmlDoc = RA.renderAnnex(d);
          let bytes;
          if (format === 'html') bytes = Buffer.from(htmlDoc, 'utf8');
          else {
            if (!ctx.printer) {
              const E = X.electronOf(ctx);
              if (!E || typeof E.BrowserWindow !== 'function') bad('PDF printing is only available in the app.');
              ctx.printer = PDF.createPrinter({ BrowserWindow: E.BrowserWindow, tmpRoot: ctx.app && typeof ctx.app.getPath === 'function' ? ctx.app.getPath('temp') : undefined });
            }
            bytes = await ctx.printer.print({ html: htmlDoc, footer: RA.annexFooter(d), pageSize });
          }
          list.push({ name: nameOf(d.view.framework.key || d.view.packId, format), bytes, packId: d.view.packId, framework: d.view.framework.name, annexSha256: d.hash });
        }
      }
      let dir, files;
      if (list.length === 1) {
        const file = await X.saveBytes(ctx, event, list[0].name, format, list[0].bytes);
        if (!file) return null;
        dir = path.dirname(file);
        list[0].name = path.basename(file);
      } else {
        dir = await X.saveMany(ctx, event, `${ISSUE.safePart(model.client.name)}-evidence-annex-${date}-v${Number(version) || 1}${draft ? '-DRAFT' : ''}`, format, list);
        if (!dir) return null;
      }
      files = list.map(it => {
        const sha256 = ISSUE.sha256(it.bytes);
        ISSUE.logExport(ctx.store, X.logFile(t.pin), {
          at: EDITS.isoOf(ctx.now()), reportId: t.id, version, state: draft ? 'draft' : 'issued', client: model.client.name, envId: t.pin.envId,
          edition: 'annex', format, ...(it.packId ? { framework: it.packId, annexSha256: it.annexSha256 } : {}), ...(format === 'pdf' ? { pageSize } : {}),
          sha256, bytes: it.bytes.length, file: it.name, path: path.join(dir, it.name), by: R.authorOf(ctx, t.draft),
        });
        return { name: it.name, packId: it.packId, framework: it.framework, sha256, bytes: it.bytes.length, ...(it.annexSha256 ? { annexSha256: it.annexSha256 } : {}) };
      });
      const total = files.reduce((n, f) => n + f.bytes, 0);
      return list.length === 1
        ? { name: files[0].name, format, sha256: files[0].sha256, bytes: total, state: draft ? 'draft' : 'issued', version, files }
        : { name: path.basename(dir), folder: true, format, files, sha256: null, bytes: total, state: draft ? 'draft' : 'issued', version };
    } finally { ctx.exporting = false; }
  },
};

function register(handle, ctx) {
  handle('annex:status', p => handlers.status(p, ctx));
  handle('annex:export', (p, e) => handlers.export(p, ctx, e));
}

module.exports = { register, handlers, sourceOf, docsOf, REASON_TEXT };
