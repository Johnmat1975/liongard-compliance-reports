// Issue and export (WP10, spec D7, D8, D9, GR-12, AC-19, AC-22, AC-23, "Exports").
//
//   report:preview    { reportId, version?, pageSize? } → { html, state, version, readOnly, pageSize, paper, languageStatus }
//                     The same HTML the export uses (render-html.js), for the builder's <iframe sandbox srcdoc>. An
//                     issued version returns its stored report.html, never a rebuild.
//   report:preflight  { reportId } → { ok, blockers, warnings, unread, pageSize, edition, names }   (GR-12)
//   report:issue      { reportId, confirmUnread?: n, confirmNames?: true } → ReportView + { issued: { version,
//                     issuedAt, hashes } }. Freezes version n (model, MSP layer, brand, HTML and PDF bytes, SHA-256
//                     hashes in version.json); the draft becomes read-only.
//   report:correct    { reportId, reason } → ReportView: a new draft, version n+1, that supersedes the issued one (D7).
//   export:pdf        { reportId, version?, pageSize?: 'A4'|'Letter', edition?, confirmNames? } → Saved | null
//   export:html       { reportId, version?, edition?, confirmNames? } → Saved | null
//   export:csv        { reportId, version?, list?: 'remediation'|'gaps' } → Saved | null
//                     L8: always the client edition (count-only), whatever the draft's or the issued version's edition.
//                     Saved = { name, format, sha256, bytes, state, version }; null = the save dialog was cancelled.
//
// Rules kept here:
//   - The save path only ever comes from dialog.showSaveDialog in main (a payload naming a path is refused). In
//     development only, LGCR_EXPORT_DIR=<dir> writes there instead, for QA (ctx.qa() is undefined when packaged).
//   - A draft exports with the DRAFT watermark (its model says draft); an issued version exports its frozen bytes,
//     re-hashed first, and a PDF in the other page size is printed from its frozen model and brand.
//   - The client edition is the default. Names are opt-in per export (edition: 'technical') and need confirmNames,
//     after the renderer shows "This file names N people and M devices at <client>" (D11).
//   - One export or issue at a time (the print window must never overlap, WP0 §2).
//   - Every export is recorded in the encrypted exports log: ID, client, edition, format, SHA-256 and path.
//   - A failure names the file and the reason, and leaves the draft untouched.
const fs = require('node:fs');
const path = require('node:path');
const R = require('./report');
const loader = require('../report/loader');
const SNAP = require('../report/snapshot');
const EDITS = require('../report/edits');
const MODEL = require('../report/model');
const RENDER = require('../report/render-html');
const I18N = require('../report/i18n');   // i18n foundation (additive)
const PDF = require('../report/pdf');
const CSV = require('../report/csv');
const ISSUE = require('../report/issue');
const PAPER = require('../report/paper');
const LAYOUT = require('../report/layout');   // must-fix one-report-per-framework

const bad = (msg = 'Bad request.') => { throw new Error(msg); };
const obj = v => { if (v == null) return {}; if (typeof v !== 'object' || Array.isArray(v)) bad(); return v; };
const FORMATS = { pdf: { label: 'PDF', ext: 'pdf' }, html: { label: 'Web page (HTML)', ext: 'html' }, csv: { label: 'CSV', ext: 'csv' } };
const PATH_KEYS = ['path', 'filePath', 'file', 'dir', 'directory', 'defaultPath'];

// Electron, only when running in the app (tests inject ctx.electron, ctx.printer and ctx.saveDialog instead).
function electronOf(ctx) {
  if (ctx.electron) return ctx.electron;
  try { const e = require('electron'); return e && typeof e === 'object' ? e : null; } catch { return null; }
}
function printerOf(ctx) {
  if (ctx.printer) return ctx.printer;
  const E = electronOf(ctx);
  if (!E || typeof E.BrowserWindow !== 'function') bad('PDF printing is only available in the app.');
  const tmpRoot = ctx.app && typeof ctx.app.getPath === 'function' ? ctx.app.getPath('temp') : undefined;
  ctx.printer = PDF.createPrinter({ BrowserWindow: E.BrowserWindow, tmpRoot });
  return ctx.printer;
}

// One export or issue at a time.
async function exclusive(ctx, fn) {
  if (ctx.exporting) bad('Another export is still running. Try again when it has finished.');
  ctx.exporting = true;
  try { return await fn(); } finally { ctx.exporting = false; }
}

const logFile = pin => path.posix.join('clients', pin.instance, String(pin.envId), 'exports-log.json');
const dayOf = iso => String(iso).slice(0, 10);

// Page size (D8, live fix L11, paper.js): this export's or the report's own choice, else the client's first-listed
// country (Letter for US, CA, MX, PH, CL, CO, VE; A4 elsewhere), else the MSP Brand default. The model resolves the
// same way (model.meta.pageSize), so what is printed and what the model records always agree.
const overrideOf = (draft, requested) => (requested != null ? PDF.pageSizeOf(requested) : draft && PDF.PAGE_SIZES.includes(draft.pageSize) ? draft.pageSize : null);
function paperOf(ctx, draft, requested) {
  const override = overrideOf(draft, requested);
  const pin = draft && draft.instance ? { instance: draft.instance, envId: draft.envId } : null;
  let profile = null;
  if (!override && pin) try { profile = R.profileOf(ctx, pin); } catch {}
  return PAPER.resolve({ override, profile, msp: R.mspPaperOf(ctx) });
}
const pageOf = (ctx, draft, requested) => paperOf(ctx, draft, requested).size;

// The report a request is about: the draft, or an issued version (named, or the report's own when it is issued).
function target(ctx, p) {
  for (const k of PATH_KEYS) if (k in p) bad('The save location is chosen in the save dialog.');
  const pin = R.pinned(ctx);
  const id = R.reportId(p.reportId);
  const draft = R.readDraft(ctx, pin, id);
  let n = null;
  if (p.version != null) n = R.versionNumber(ctx, pin, id, p.version);
  else if (draft.state === 'issued') n = draft.version;
  return { pin, id, draft, n, dir: n ? R.versionDir(pin, id, n) : null };
}

// A draft's model for preview or export, with this export's page size (when it asks for one) and edition (never saved
// to the draft). model.meta.pageSize is the size to print.
function draftModel(ctx, t, { purpose, pageSize, edition }) {
  const d = { ...t.draft, pageSize: overrideOf(t.draft, pageSize), edition: edition || t.draft.edition };
  if (!EDITS.EDITIONS.includes(d.edition)) bad('Choose the client report or the technical appendix edition.');
  if (!d.snapshotId) bad('Pull evidence for this client before exporting this report.');
  // Must-fix one-report-per-framework: the set (combined model + one model per framework in that layout).
  const set = R.setOf(ctx, t.pin, d, R.readRegister(ctx, t.pin), { purpose });
  return { model: set.combined, set };
}

// Must-fix one-report-per-framework: which framework reports a payload asks for. `framework: packId` = that one only;
// absent = every report of the set. A packId not in the set is refused.
function pickReports(reports, p) {
  if (p.framework == null) return reports;
  const one = reports.filter(r => r.packId === p.framework);
  if (!one.length) bad('That framework is not in this report.');
  return one;
}
// The preview's framework: the one asked for when it is in the set, else the first (a framework just removed).
const pickOne = (reports, packId) => reports.find(r => r.packId === packId) || reports[0] || null;
// The per-framework entries of an issued version (version.json `reports`), or null for a combined version.
const issuedReports = record => (record && record.layout === 'perFramework' && Array.isArray(record.reports) && record.reports.length ? record.reports : null);
// The files of one framework's report inside versions/<n>/: model-ce.json, report-ce.html, report-ce.pdf.
const fileOf = (base, suffix, ext) => `${base}-${suffix}.${ext}`;

// An issued version as stored, after checking every hash (AC-19).
function issuedOf(ctx, t) {
  const check = ISSUE.verifyVersion(ctx.store, t.dir);
  if (!check.record) bad(`Version ${t.n} of this report can't be read.`);
  if (!check.ok) bad(`The stored copy of version ${t.n} doesn't match its recorded hash (${check.mismatched.join(', ')}), so it wasn't exported.`);
  const model = R.storedModel(ctx, t.pin, t.id, t.n);
  if (!model) bad(`Version ${t.n} of this report can't be read.`);
  const brand = ctx.store.read(path.posix.join(t.dir, 'brand.json'), {}) || {};
  return { record: check.record, model, brand };
}

// D11: a file with names needs the explicit opt-in.
function namesGate(model, p) {
  if (model.meta.names && p.confirmNames !== true) bad(`${model.meta.names.warning} Confirm to export it.`);
}

// Ask main's save dialog for the path (or the dev-only QA folder), then write atomically, owner-only.
async function saveBytes(ctx, event, name, format, bytes) {
  const f = FORMATS[format];
  let file;
  const qaDir = typeof ctx.qa === 'function' ? ctx.qa('LGCR_EXPORT_DIR') : undefined;
  if (qaDir) file = path.join(path.resolve(qaDir), name);
  else {
    const opts = { title: `Save ${f.label}`, defaultPath: name, filters: [{ name: f.label, extensions: [f.ext] }], properties: ['createDirectory', 'showOverwriteConfirmation'] };
    let res;
    if (typeof ctx.saveDialog === 'function') res = await ctx.saveDialog(opts);
    else {
      const E = electronOf(ctx);
      if (!E || !E.dialog) bad('Saving files is only available in the app.');
      const win = event && event.sender && E.BrowserWindow.fromWebContents ? E.BrowserWindow.fromWebContents(event.sender) : null;
      res = await E.dialog.showSaveDialog(win || undefined, opts);
    }
    if (!res || res.canceled || !res.filePath) return null;
    file = String(res.filePath);
    if (path.extname(file).toLowerCase() !== `.${f.ext}`) file += `.${f.ext}`;
  }
  const tmp = `${file}.lgcr-tmp`;
  try {
    fs.writeFileSync(tmp, bytes, { mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch {}
    bad(`Couldn't save ${path.basename(file)}: ${err.code === 'EACCES' || err.code === 'EPERM' ? 'that folder is not writable' : err.code === 'ENOSPC' ? 'the disk is full' : err.message}.`);
  }
  return file;
}

// Must-fix one-report-per-framework: several files of one export go into one folder. The save dialog names the folder
// (it is created; an existing folder is reused, each file is still written atomically); LGCR_EXPORT_DIR (dev QA only)
// writes the files straight into that directory. → the folder path, or null when the dialog was cancelled.
async function saveMany(ctx, event, folder, format, list) {
  const f = FORMATS[format];
  let dir;
  const qaDir = typeof ctx.qa === 'function' ? ctx.qa('LGCR_EXPORT_DIR') : undefined;
  if (qaDir) dir = path.resolve(qaDir);
  else {
    const opts = { title: `Save ${list.length} ${f.label} files in a new folder`, defaultPath: folder, buttonLabel: 'Save here', properties: ['createDirectory', 'showOverwriteConfirmation'] };
    let res;
    if (typeof ctx.saveDialog === 'function') res = await ctx.saveDialog(opts);
    else {
      const E = electronOf(ctx);
      if (!E || !E.dialog) bad('Saving files is only available in the app.');
      const win = event && event.sender && E.BrowserWindow.fromWebContents ? E.BrowserWindow.fromWebContents(event.sender) : null;
      res = await E.dialog.showSaveDialog(win || undefined, opts);
    }
    if (!res || res.canceled || !res.filePath) return null;
    dir = String(res.filePath).replace(new RegExp(`\\.${f.ext}$`, 'i'), '');
  }
  try { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); } catch (err) { bad(`Couldn't create the folder ${path.basename(dir)}: ${err.message}.`); }
  if (!fs.statSync(dir).isDirectory()) bad(`${path.basename(dir)} is a file, not a folder. Choose another name.`);
  const written = [];
  for (const it of list) {
    const file = path.join(dir, it.name);
    const tmp = `${file}.lgcr-tmp`;
    try {
      fs.writeFileSync(tmp, it.bytes, { mode: 0o600 });
      fs.renameSync(tmp, file);
    } catch (err) {
      try { fs.unlinkSync(tmp); } catch {}
      bad(`Couldn't save ${it.name}${written.length ? ` (${written.length} of ${list.length} files were saved)` : ''}: ${err.code === 'EACCES' || err.code === 'EPERM' ? 'that folder is not writable' : err.code === 'ENOSPC' ? 'the disk is full' : err.message}.`);
    }
    written.push(file);
  }
  return dir;
}

// Must-fix one-report-per-framework: PDF and HTML in the per-framework layout, one file per framework report, named
// <Client>-<FW>-<date>-v<n>[-technical][-DRAFT].<ext>, all in one folder; every file is logged with its own hash.
async function exportSet(ctx, t, p, event, format) {
  let entries, issuedAt = null, edition, version, draft, stateModel;
  if (t.n) {
    const iss = issuedOf(ctx, t);
    const reps = issuedReports(iss.record);
    if (!reps) return null;   // a combined version: the single-file path
    if (p.edition != null && p.edition !== iss.model.meta.edition) bad(`Version ${t.n} was issued as the ${iss.model.meta.edition === 'technical' ? 'technical appendix' : 'client report'} edition. Start a correction to issue another edition.`);
    namesGate(iss.model, p);
    issuedAt = iss.record.issuedAt;
    stateModel = iss.model;
    const pageSize = format === 'pdf' ? (p.pageSize == null ? iss.record.pageSize : PDF.pageSizeOf(p.pageSize)) : null;
    entries = [];
    for (const r of pickReports(reps, p)) {
      let bytes, extra = {};
      if (format === 'html') bytes = ctx.store.readBytes(path.posix.join(t.dir, fileOf('report', r.suffix, 'html')));
      else if (pageSize === iss.record.pageSize) bytes = ctx.store.readBytes(path.posix.join(t.dir, fileOf('report', r.suffix, 'pdf')));
      else {
        const sm = ctx.store.read(path.posix.join(t.dir, fileOf('model', r.suffix, 'json')), null);
        if (!sm || sm.kind !== 'lgcr-report') bad(`Version ${t.n} of the ${r.name} report can't be read.`);
        const m = { ...sm, meta: { ...sm.meta, pageSize } };
        bytes = await printerOf(ctx).print({ html: RENDER.renderHtml(m, { brand: iss.brand }), footer: RENDER.footerTemplate(m), pageSize });
        extra = { derivedFrom: `${fileOf('report', r.suffix, 'pdf')} v${t.n} (${iss.record.pageSize})` };
      }
      if (!bytes) bad(`Version ${t.n} of the ${r.name} report can't be read.`);
      entries.push({ r, bytes, extra: { ...extra, ...(pageSize ? { pageSize } : {}) } });
    }
  } else {
    const { set } = draftModel(ctx, t, { purpose: 'export', pageSize: p.pageSize, edition: p.edition });
    if (set.layout !== 'perFramework') return null;
    namesGate(set.combined, p);
    stateModel = set.combined;
    const brand = R.brandOf(ctx);
    entries = [];
    for (const r of pickReports(set.reports, p)) {
      const html = RENDER.renderHtml(r.model, { brand });
      const pageSize = r.model.meta.pageSize;
      const bytes = format === 'pdf' ? await printerOf(ctx).print({ html, footer: RENDER.footerTemplate(r.model), pageSize }) : Buffer.from(html, 'utf8');
      entries.push({ r, bytes, extra: format === 'pdf' ? { pageSize } : {} });
    }
  }
  edition = stateModel.meta.edition === 'technical' ? 'technical' : 'client';
  version = stateModel.meta.version;
  draft = !!stateModel.meta.draft;
  const date = dayOf(issuedAt || EDITS.isoOf(ctx.now()));
  const list = entries.map(e => ({ ...e, name: ISSUE.fileName({ client: stateModel.client.name, framework: e.r.code || e.r.key, date, version, draft, ext: FORMATS[format].ext, edition }) }));
  const folder = LAYOUT.folderName({ client: stateModel.client.name, date, version, draft, edition });
  const dir = await saveMany(ctx, event, folder, format, list);
  if (!dir) return { cancelled: true };
  const files = [];
  for (const it of list) {
    const hash = ISSUE.sha256(it.bytes);
    const file = path.join(dir, it.name);
    ISSUE.logExport(ctx.store, logFile(t.pin), {
      at: EDITS.isoOf(ctx.now()), reportId: t.id, frameworkReportId: it.r.reportId, framework: it.r.packId, version, state: draft ? 'draft' : 'issued',
      client: stateModel.client.name, envId: t.pin.envId, edition: stateModel.meta.edition, format, ...it.extra,
      sha256: hash, bytes: it.bytes.length, file: it.name, path: file, by: R.authorOf(ctx, t.draft),
    });
    files.push({ name: it.name, packId: it.r.packId, framework: it.r.name, reportId: it.r.reportId, sha256: hash, bytes: it.bytes.length, ...it.extra });
  }
  const total = files.reduce((n, f) => n + f.bytes, 0);
  return { name: path.basename(dir), folder: true, format, files, sha256: files.length === 1 ? files[0].sha256 : null, bytes: total, state: draft ? 'draft' : 'issued', version,
    layout: 'perFramework', ...(format === 'pdf' && files[0] ? { pageSize: files[0].pageSize } : {}), ...(files.some(f => f.derivedFrom) ? { derivedFrom: files.map(f => f.derivedFrom).filter(Boolean).join('; ') } : {}) };
}

// The shared export path: build bytes, save, log.
async function exportAs(ctx, payload, event, format) {
  const p = obj(payload);
  const t = target(ctx, p);
  return exclusive(ctx, async () => {
    // Must-fix one-report-per-framework: PDF and HTML of a per-framework report set are one file per framework (the CSV
    // stays one file from the combined model, with its Frameworks column).
    if (format !== 'csv') {
      const multi = await exportSet(ctx, t, p, event, format);
      if (multi) return multi.cancelled ? null : multi;
    } else if (p.framework != null) bad('The CSV covers every framework of the report in one file.');
    let bytes, model, issuedAt = null, extra = {};
    if (t.n) {
      const iss = issuedOf(ctx, t);
      model = iss.model;
      issuedAt = iss.record.issuedAt;
      if (format !== 'csv' && p.edition != null && p.edition !== model.meta.edition) bad(`Version ${t.n} was issued as the ${model.meta.edition === 'technical' ? 'technical appendix' : 'client report'} edition. Start a correction to issue another edition.`);
      if (format !== 'csv') namesGate(model, p);
      if (format === 'pdf') {
        const pageSize = p.pageSize == null ? iss.record.pageSize : PDF.pageSizeOf(p.pageSize);
        if (pageSize === iss.record.pageSize) bytes = ctx.store.readBytes(path.posix.join(t.dir, 'report.pdf'));
        else {
          // The other paper size: printed from the frozen model and brand, so the content is what was issued.
          const m = { ...model, meta: { ...model.meta, pageSize } };
          bytes = await printerOf(ctx).print({ html: RENDER.renderHtml(m, { brand: iss.brand }), footer: RENDER.footerTemplate(m), pageSize });
          extra = { derivedFrom: `report.pdf v${t.n} (${iss.record.pageSize})` };
        }
        extra.pageSize = pageSize;
      } else if (format === 'html') bytes = ctx.store.readBytes(path.posix.join(t.dir, 'report.html'));
    } else {
      // L8: a CSV is always built from the client edition (count-only), so it never needs the names gate.
      model = draftModel(ctx, t, { purpose: 'export', pageSize: p.pageSize, edition: format === 'csv' ? 'client' : p.edition }).model;
      const pageSize = model.meta.pageSize;
      if (format !== 'csv') {
        namesGate(model, p);
        const html = RENDER.renderHtml(model, { brand: R.brandOf(ctx) });
        bytes = format === 'pdf' ? await printerOf(ctx).print({ html, footer: RENDER.footerTemplate(model), pageSize }) : Buffer.from(html, 'utf8');
        if (format === 'pdf') extra.pageSize = pageSize;
      }
    }
    if (format === 'csv') {
      const list = p.list == null ? 'remediation' : p.list;
      if (typeof list !== 'string' || !Object.hasOwn(CSV.LISTS, list)) bad('Choose the remediation list or the gap list.');   // FIX-A A2
      model = CSV.countOnly(model);   // L8: an issued technical version's CSV is count-only too (file name and log say client)
      bytes = Buffer.from(CSV.LISTS[list](model), 'utf8');
      extra.list = list;
    }
    if (!bytes) bad('That export is empty, so it wasn\'t saved.');
    const fw = model.locked.frameworks.find(f => f.id === model.meta.primary) || model.locked.frameworks[0] || {};
    const date = dayOf(issuedAt || EDITS.isoOf(ctx.now()));
    // Re-check (2 Dec 2026): a combined report names every framework's code (meta.fileCode, primary first), not the primary only.
    let name = ISSUE.fileName({ client: model.client.name, framework: model.meta.fileCode || fw.key || model.meta.primary, date, version: model.meta.version, draft: !!model.meta.draft, ext: FORMATS[format].ext,
      edition: model.meta.edition === 'technical' ? 'technical' : 'client' });   // FIX-A A14
    if (format === 'csv') name = name.replace(/\.csv$/, `-${extra.list === 'gaps' ? 'gaps' : 'remediation'}.csv`);
    const file = await saveBytes(ctx, event, name, format, bytes);
    if (!file) return null;
    const hash = ISSUE.sha256(bytes);
    ISSUE.logExport(ctx.store, logFile(t.pin), {
      at: EDITS.isoOf(ctx.now()), reportId: t.id, version: model.meta.version, state: model.meta.draft ? 'draft' : 'issued',
      client: model.client.name, envId: t.pin.envId, edition: model.meta.edition, format, ...extra,
      sha256: hash, bytes: bytes.length, file: path.basename(file), path: file, by: R.authorOf(ctx, t.draft),
    });
    return { name: path.basename(file), format, sha256: hash, bytes: bytes.length, state: model.meta.draft ? 'draft' : 'issued', version: model.meta.version, ...extra };
  });
}

// ---------- Handlers (plain functions of payload, ctx and the IPC event, so tests can call them) ----------
const handlers = {
  preview(payload, ctx) {
    const p = obj(payload);
    const t = target(ctx, p);
    if (t.n) {
      const rec = ctx.store.read(path.posix.join(t.dir, 'version.json'), {}) || {};
      // Must-fix one-report-per-framework: an issued per-framework version shows the stored file of the framework asked
      // for (`framework`, else the first), with the list for the switcher.
      const reps = issuedReports(rec);
      const one = reps ? pickOne(reps, p.framework) : null;
      const b = ctx.store.readBytes(path.posix.join(t.dir, one ? fileOf('report', one.suffix, 'html') : 'report.html'));
      if (!b) bad(`Version ${t.n} of this report can't be read.`);
      return { html: b.toString('utf8'), state: 'issued', version: t.n, readOnly: true, pageSize: rec.pageSize || null, paper: rec.pageSize ? `${rec.pageSize === 'Letter' ? 'US Letter' : 'A4'}, as issued` : null,
        languageStatus: I18N.statusOf(rec.language || t.draft.language || 'en-GB'),   // i18n (additive)
        layout: reps ? 'perFramework' : 'combined', reports: reps ? reps.map(r => ({ packId: r.packId, key: r.key, code: r.code, suffix: r.suffix, name: r.name, reportId: r.reportId })) : [], framework: one ? one.packId : null };
    }
    const paper = paperOf(ctx, t.draft, p.pageSize);
    const d = { ...t.draft, pageSize: overrideOf(t.draft, p.pageSize) };
    if (!d.snapshotId) return { html: null, state: 'draft', version: t.draft.version, readOnly: false, pageSize: paper.size, paper: paper.label, needsRun: true, languageStatus: I18N.statusOf(d.language || 'en-GB'), layout: LAYOUT.effective(d), reports: [], framework: null };
    const set = R.setOf(ctx, t.pin, d, R.readRegister(ctx, t.pin));
    const one = set.layout === 'perFramework' ? pickOne(set.reports, p.framework) : null;
    const m = one ? one.model : set.combined;
    return { html: RENDER.renderHtml(m, { brand: R.brandOf(ctx) }), state: 'draft', version: t.draft.version, readOnly: false, pageSize: m.meta.pageSize, paper: (m.meta.paper && m.meta.paper.label) || paper.label,
      languageStatus: I18N.statusOf(d.language || 'en-GB'),   // i18n (additive): the review state of the report language
      layout: set.layout, reports: LAYOUT.reportsView(set), framework: one ? one.packId : null };
  },

  preflight(payload, ctx) {
    const p = obj(payload);
    const t = target(ctx, { reportId: p.reportId });
    if (t.draft.state !== 'draft') bad(`Version ${t.draft.version} is already issued. Start a correction to change it.`);
    const pageSize = pageOf(ctx, t.draft, null);
    const view = R.viewOf(ctx, t.pin, t.draft, R.readRegister(ctx, t.pin));
    if (!view.model) {
      return { ok: false, blockers: [{ code: 'evidence', message: 'Pull evidence for this client first.', fix: { kind: 'run' }, items: [] }], warnings: [], unread: { count: 0, checks: [], parts: [] }, pageSize, edition: t.draft.edition, names: null };
    }
    return { ...ISSUE.preflight(view.model, { lint: view.lint, brand: R.brandOf(ctx) }), pageSize, edition: view.model.meta.edition, names: view.model.meta.names, version: t.draft.version,
      layout: view.layout, reports: view.reports || [] };   // must-fix one-report-per-framework
  },

  async issue(payload, ctx) {
    R.notWhileClearing(ctx);
    const p = obj(payload);
    const t = target(ctx, { reportId: p.reportId });
    const { pin, id, draft } = t;
    if (draft.state !== 'draft') bad(`Version ${draft.version} is already issued and read-only. Start a correction to change it.`);
    if (!draft.snapshotId) bad('Pull evidence for this client before issuing.');
    return exclusive(ctx, async () => {
      const register = R.readRegister(ctx, pin);
      const brand = R.brandOf(ctx);
      const view = R.viewOf(ctx, pin, draft, register);
      const pf = ISSUE.preflight(view.model, { lint: view.lint, brand });
      if (!pf.ok) bad(`Issue is blocked. ${pf.blockers.map(b => b.message).join(' ')}`);
      if (pf.unread.count && p.confirmUnread !== pf.unread.count) bad(`Confirm "${pf.warnings.find(w => w.code === 'unread').confirm}" to issue.`);
      const dir = R.versionDir(pin, id, draft.version);
      if (ctx.store.peek(path.posix.join(dir, 'version.json'))) bad(`Version ${draft.version} already exists. Re-open the report.`);

      // Build the issued model: same snapshot, same MSP layer, the issue clock, export purpose (GR-8), no watermark.
      const issuedAt = EDITS.isoOf(ctx.now());
      const issuedBy = R.authorOf(ctx, draft);
      // L11: the draft keeps its own choice (null = follow the client); the resolved size is in model.meta.pageSize and
      // version.json, so a correction of this version still follows the client.
      const frozen = { ...draft, state: 'issued', updatedAt: issuedAt };
      const snapshot = SNAP.load(ctx.store, pin, draft.snapshotId);
      const prior = draft.prior ? R.storedModel(ctx, pin, draft.prior.reportId, draft.prior.version) : null;
      const exclusions = require('./exclusions').itemsFor(ctx, pin);   // L22: the list as it stands at issue, frozen in model.json
      // Must-fix one-report-per-framework: the set; in the per-framework layout every framework's report is rendered and
      // printed and all of them are issued together under this one version (model.json stays the combined model, for
      // history, Run again and "What changed").
      const set = LAYOUT.buildSet(snapshot, ctx.packs(), R.profileOf(ctx, pin), { draft: frozen, register, exclusions }, issuedAt,
        { msp: { name: brand.name || '' }, prior, purpose: 'export', paper: R.mspPaperOf(ctx) });
      const model = set.combined;
      const pageSize = model.meta.pageSize;
      namesGate(model, p);

      // Render and print before anything is written: a failure leaves the draft as it was.
      const files = { 'model.json': model, 'draft.json': frozen, 'brand.json': brand };
      const reports = [];
      const printOne = async (m, what) => {
        const html = RENDER.renderHtml(m, { brand });
        try { return { html, pdf: await printerOf(ctx).print({ html, footer: RENDER.footerTemplate(m), pageSize: m.meta.pageSize }) }; } catch (err) {
          bad(`Couldn't make the PDF${what} for version ${draft.version}: ${(err && err.message) || err}. Nothing was issued.`);
        }
        return null;
      };
      if (set.layout === 'perFramework') {
        for (const r of set.reports) {
          const out = await printOne(r.model, ` of the ${r.name} report`);
          files[fileOf('model', r.suffix, 'json')] = r.model;
          files[fileOf('report', r.suffix, 'html')] = out.html;
          files[fileOf('report', r.suffix, 'pdf')] = out.pdf;
          reports.push({ packId: r.packId, key: r.key, code: r.code, suffix: r.suffix, name: r.name, reportId: r.reportId, modelHash: MODEL.modelHash(r.model),
            files: { model: fileOf('model', r.suffix, 'json'), html: fileOf('report', r.suffix, 'html'), pdf: fileOf('report', r.suffix, 'pdf') } });
        }
      } else {
        const out = await printOne(model, '');
        files['report.html'] = out.html;
        files['report.pdf'] = out.pdf;
      }
      const unreadConfirmed = pf.unread.count ? { count: pf.unread.count, checks: pf.unread.checks, by: issuedBy, at: issuedAt } : null;
      const record = ISSUE.versionRecord({ model, draft: frozen, snapshotId: draft.snapshotId, issuedAt, issuedBy, pageSize, files, unreadConfirmed, reports });
      ISSUE.writeVersion(ctx.store, dir, files, record);
      R.writeDraft(ctx, pin, frozen);
      return { ...R.viewOf(ctx, pin, frozen, register), issued: { version: frozen.version, issuedAt, hashes: record.hashes, modelHash: record.modelHash, ...(reports.length ? { layout: 'perFramework', reports } : {}) } };
    });
  },

  correct(payload, ctx) {
    R.notWhileClearing(ctx);
    const p = obj(payload);
    const t = target(ctx, { reportId: p.reportId });
    if (t.draft.state !== 'issued') bad('This report is still a draft: edit it directly.');
    const next = EDITS.correction(t.draft, { reason: p.reason, clock: ctx.now() });
    R.writeDraft(ctx, t.pin, next);
    return R.viewOf(ctx, t.pin, next, R.readRegister(ctx, t.pin));
  },

  pdf: (p, ctx, e) => exportAs(ctx, p, e, 'pdf'),
  html: (p, ctx, e) => exportAs(ctx, p, e, 'html'),
  csv: (p, ctx, e) => exportAs(ctx, p, e, 'csv'),
};

function register(handle, ctx) {
  if (!ctx.packs) ctx.packs = () => loader.loadDefault();
  handle('report:preview', p => handlers.preview(p, ctx));
  handle('report:preflight', p => handlers.preflight(p, ctx));
  handle('report:issue', p => handlers.issue(p, ctx));
  handle('report:correct', p => handlers.correct(p, ctx));
  handle('export:pdf', (p, e) => handlers.pdf(p, ctx, e));
  handle('export:html', (p, e) => handlers.html(p, ctx, e));
  handle('export:csv', (p, e) => handlers.csv(p, ctx, e));
}

module.exports = { register, handlers, pageOf, paperOf, target, saveBytes, saveMany, exportAs, logFile, electronOf, FORMATS, PATH_KEYS };
