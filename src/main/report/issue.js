// Issue and the exports log (WP10, spec D7, D8, GR-12, AC-19, AC-22, "Exports").
//
// Lifecycle (D7): a Draft is editable and exports only with a DRAFT watermark. Issue runs the pre-flight below, then
// freezes version n: the model exactly as printed, the MSP layer (draft.json), the brand used, and the rendered HTML
// and PDF bytes, each with a SHA-256 hash in version.json. An issued version is never rebuilt or edited; a correction
// is version n+1 with a reason (edits.correction).
//
// Everything here is pure or works on the store it is given; ipc/export.js does the I/O with Electron (print window,
// save dialog). No wall clock: callers pass the time (AC-25).
//
//   preflight(model, { lint, brand }) → { ok, blockers: [Item], warnings: [Item], unread: { count, checks, parts } }
//       Item = { code, message, fix, items: [{ key, label }] }. GR-12 blockers: expired attestations, images with no
//       alt text and no decorative flag, unacknowledged linter warnings, unconfirmed carried items, no report language,
//       no MSP name in the brand (FIX-A A12, code mspName, fix kind 'brand'). Warning preparedBy (fix kind 'meta')
//       when the sign-off names no preparer. Warning upkeep (L4, fix kind 'run') when any inspector is overdue or
//       failing (model.issues.upkeep); never a block.
//       Unread areas are a warning, never a block, but issue needs the explicit confirmation "Issue with N areas
//       unread" (confirmUnread: N); the basis section already states them.
//   versionRecord({ model, draft, snapshotId, issuedAt, issuedBy, pageSize, files, unreadConfirmed }) → version.json
//   writeVersion(store, dir, files, record)   files first, version.json last (its presence marks the version issued)
//   verifyVersion(store, dir) → { ok, record, mismatched: [file] }   re-hash every stored file (AC-19)
//   fileName({ client, framework, date, version, draft, ext, edition }) →
//       '<client>-<framework>-<yyyy-mm-dd>-v<n>[-technical][-DRAFT].<ext>'
//   logExport(store, file, entry) / readLog(store, file)   the encrypted exports log (clients/<i>/<e>/exports-log.json)
//   sha256(buf), SCHEMA, FILES, LOG_MAX
const { createHash } = require('node:crypto');
const path = require('node:path');
const MODEL = require('./model');

const SCHEMA = 1;
const LOG_MAX = 5000;   // newest entries kept in the exports log
// The bytes frozen at issue, by file name inside versions/<n>/.
const FILES = ['model.json', 'draft.json', 'brand.json', 'report.html', 'report.pdf'];

const sha256 = buf => createHash('sha256').update(buf).digest('hex');
const bytesOf = v => (Buffer.isBuffer(v) ? v : Buffer.from(typeof v === 'string' ? v : JSON.stringify(v, null, 2), 'utf8'));

// ---------- Pre-flight (GR-12) ----------
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const ctlLabel = (m, k) => { const c = m.locked.controls[k]; return c ? `${c.id} ${c.name}` : k; };

function preflight(model, { lint = null, brand = null } = {}) {
  if (!model || model.kind !== 'lgcr-report') throw new Error('This is not a report model.');
  const is = model.issues || {};
  const blockers = [];
  const warnings = [];
  const add = (to, code, items, message, fix) => { if (items.length) to.push({ code, message, fix, items }); };

  add(blockers, 'expiredAttestations', (is.expiredAttestations || []).map(k => ({ key: k, label: ctlLabel(model, k) })),
    `${plural((is.expiredAttestations || []).length, 'attestation')} expired. Renew or remove ${(is.expiredAttestations || []).length === 1 ? 'it' : 'them'} before issuing.`,
    { kind: 'control' });
  const logos = [];
  const logo = brand && brand.logo;
  if (logo && logo.src && !logo.decorative && !String(logo.alt || '').trim()) logos.push({ key: 'brand.logo', label: 'Your logo' });
  add(blockers, 'imageAlt', logos, 'An image has no alt text. Describe it, or mark it as decorative.', { kind: 'brand' });
  const open = lint ? (lint.warnings || []).filter(w => !w.acknowledged) : [];
  add(blockers, 'lint', open.map(w => ({ key: w.id, label: w.message, blockId: w.blockId, controlKey: w.controlKey || null })),
    `${plural(open.length, 'wording warning')} not yet acknowledged.`, { kind: 'block' });
  add(blockers, 'carried', (is.unconfirmedCarried || []).map(id => ({ key: id, label: id })),
    `${plural((is.unconfirmedCarried || []).length, 'item')} carried from the last version not yet confirmed.`, { kind: 'block' });
  if (!is.language) blockers.push({ code: 'language', message: 'Choose the report language (English UK or English US).', fix: { kind: 'meta', field: 'language' }, items: [] });
  // FIX-A A12: an issued version is immutable, so it can't go out unbranded. The brand's name field (`name`; `mspName`
  // accepted too) must be set. No brand at all counts as no name.
  const mspName = brand && String(brand.name || brand.mspName || '').trim();
  if (!mspName) blockers.push({ code: 'mspName', message: 'Add your MSP name. It prints on the cover and in every "from <your MSP>" label, and an issued version can\'t be changed.', fix: { kind: 'brand', field: 'mspName' }, items: [] });

  // Warnings: shown, never a block.
  const checks = [...new Set(is.unreadChecks || [])];
  const parts = [...new Set(is.partErrors || [])];
  const count = checks.length || parts.length;
  if (count) {
    warnings.push({ code: 'unread', message: `${plural(count, 'area')} couldn't be read from Liongard. They show NO EVIDENCE and are listed in the Compliance basis.`,
      fix: { kind: 'run' }, items: checks.map(k => ({ key: k, label: (model.locked.checks[k] || {}).name || k })), confirm: `Issue with ${plural(count, 'area')} unread` });
  }
  add(warnings, 'expiredRisks', (is.expiredRisks || []).map(k => ({ key: k, label: ctlLabel(model, k) })),
    'An accepted risk has passed its review date, so the control prints as plain FAIL.', { kind: 'control' });
  // FIX-A A12: a warning, never a block: the sign-off has no "Prepared by" name.
  if (is.preparedBy === false) warnings.push({ code: 'preparedBy', message: 'No one is named under Sign-off (Prepared by). The report will print without a preparer.', fix: { kind: 'meta', field: 'preparedBy' }, items: [] });
  // L4: inspectors behind schedule are the MSP's own upkeep: a warning here (never a block), never in the client edition.
  const up = is.upkeep || null;
  if (up && (up.overdue || up.failing)) {
    const parts = [up.overdue ? `${plural(up.overdue, 'inspector')} overdue` : '', up.failing ? `${plural(up.failing, 'inspector')} failing` : ''].filter(Boolean);
    warnings.push({ code: 'upkeep', message: `${parts.join(' and ')} in Liongard${up.notScheduled ? ` (${up.notScheduled} not scheduled)` : ''}. Fix them and collect the evidence again before issuing, so the evidence is current. This is not shown to the client.`,
      fix: { kind: 'run' }, items: [], counts: { overdue: up.overdue, failing: up.failing, notScheduled: up.notScheduled || 0 } });
  }
  // Your input (4 Dec 2026): controls outside Liongard's view (every framework; assessor tests left out) with neither a
  // statement nor the MSP's note print as awaiting. A warning, never a block.
  {
    const reg = (model.register && model.register.attestations) || {};
    const keys = [...new Set(model.locked.frameworks.flatMap(f => f.controls))];
    const open = keys.map(k => model.locked.controls[k]).filter(c => c && c.monitored === false && !c.assessorTest && !(reg[c.key] && !(c.mark && c.mark.expired))
      && !(model.blocks && model.blocks[`commentary:${c.key}`] && model.blocks[`commentary:${c.key}`].origin === 'msp'));
    add(warnings, 'yourInput', open.map(c => ({ key: c.key, label: ctlLabel(model, c.key) })),
      `${plural(open.length, 'control')} outside Liongard's view ${open.length === 1 ? 'has' : 'have'} no statement or note from you yet. They print as awaiting your input.`, { kind: 'control' });
  }
  add(warnings, 'missingFrameworks', (is.missingFrameworks || []).map(id => ({ key: id, label: id })),
    'A chosen framework is unavailable on this computer and is left out of the report.', { kind: 'frameworks' });
  return { ok: blockers.length === 0, blockers, warnings, unread: { count, checks, parts } };
}

// ---------- Freeze ----------
// Must-fix one-report-per-framework: every file in `files` is hashed (FILES first, then the per-framework files such as
// report-ce.pdf in name order), and `layout` / `reports` record the per-framework set when there is one.
const namesOf = files => [...FILES.filter(n => files[n] != null), ...Object.keys(files).filter(n => !FILES.includes(n) && files[n] != null).sort()];
function versionRecord({ model, draft, snapshotId, issuedAt, issuedBy, pageSize, files, unreadConfirmed = null, reports = null }) {
  const hashes = {};
  for (const name of namesOf(files)) hashes[name] = sha256(bytesOf(files[name]));
  return {
    schema: SCHEMA, kind: 'lgcr-version',
    reportId: draft.id, instance: draft.instance, envId: draft.envId, version: draft.version,
    issuedAt, issuedBy, snapshotId, supersedes: draft.supersedes || null,
    frameworks: model.meta.frameworks, primary: model.meta.primary, template: model.meta.template,
    edition: model.meta.edition, language: model.meta.language, pageSize,
    names: model.meta.names ? { people: model.meta.names.people, devices: model.meta.names.devices } : null,
    unreadConfirmed,
    modelHash: MODEL.modelHash(model),   // hash of the model object (survives the JSON round trip, AC-19)
    hashes, algorithm: 'sha256',
    ...(reports && reports.length ? { layout: 'perFramework', reports } : {}),
  };
}

function writeVersion(store, dir, files, record) {
  for (const name of namesOf(files)) {
    const v = files[name];
    if (Buffer.isBuffer(v) || typeof v === 'string') store.writeFileSafe(path.posix.join(dir, name), bytesOf(v));
    else store.writeJson(path.posix.join(dir, name), v);
  }
  store.write(path.posix.join(dir, 'version.json'), record);
}

// Re-hash every stored file of a version against its record.
function verifyVersion(store, dir) {
  const record = store.peek(path.posix.join(dir, 'version.json'));
  if (!record) return { ok: false, record: null, mismatched: ['version.json'] };
  const mismatched = [];
  for (const [name, h] of Object.entries(record.hashes || {})) {
    let b = null;
    try { b = store.readBytes(path.posix.join(dir, name)); } catch {}
    if (!b || sha256(b) !== h) mismatched.push(name);
  }
  return { ok: mismatched.length === 0, record, mismatched };
}

// ---------- File names and the exports log ----------
// '<client>-<framework>-<yyyy-mm-dd>-v<n>' (spec "Exports"): no results in the name; DRAFT marked.
const safePart = (s, max = 60) => String(s || '').normalize('NFKC').replace(/[^\p{L}\p{N}._ -]+/gu, ' ').trim()
  .replace(/[\s.]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, max) || 'report';
// FIX-A A14: the technical edition (it names people and devices) adds '-technical' before '-DRAFT' and the extension,
// so it can never look like, or overwrite, the client file. The client edition's name is unchanged.
function fileName({ client, framework, date, version, draft, ext, edition = 'client' }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) throw new Error('fileName needs a yyyy-mm-dd date.');
  if (!['pdf', 'html', 'csv'].includes(ext)) throw new Error('Unknown export type.');
  if (!['client', 'technical'].includes(edition)) throw new Error('Unknown edition.');
  return `${safePart(client)}-${safePart(framework, 20)}-${date}-v${Number(version) || 1}${edition === 'technical' ? '-technical' : ''}${draft ? '-DRAFT' : ''}.${ext}`;
}

function readLog(store, file) {
  const log = store.read(file, null);
  return log && Array.isArray(log.entries) ? log : { schema: SCHEMA, entries: [] };
}
// entry = { at, reportId, version, state, client, edition, format, list?, pageSize?, sha256, bytes, file, path, by }
function logExport(store, file, entry) {
  const log = readLog(store, file);
  const entries = [...log.entries, entry].slice(-LOG_MAX);
  store.write(file, { schema: SCHEMA, entries });
  return entry;
}

module.exports = { namesOf, preflight, versionRecord, writeVersion, verifyVersion, fileName, readLog, logExport, sha256, bytesOf, safePart, SCHEMA, FILES, LOG_MAX };
