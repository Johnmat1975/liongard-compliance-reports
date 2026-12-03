// WP10: pre-flight (GR-12), Issue (D7: freeze version n with SHA-256 hashes), corrections, exports (D8) and the
// encrypted exports log. AC-19, AC-22, the save path from the dialog only, and the CSV/HTML/PDF export paths.
// The print window is replaced by a fake printer here; the real one is covered by pdf.test.js and pdf.smoke.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { tempDir, fakeSafeStorage } = require('./helpers/fake-electron');
const { createStore } = require('../src/main/store');
const { createJobs } = require('../src/main/ipc/conn');
const D = require('../src/main/ipc/data');
const R = require('../src/main/ipc/report');
const X = require('../src/main/ipc/export');
const ISSUE = require('../src/main/report/issue');
const MODEL = require('../src/main/report/model');
const LINT = require('../src/main/report/lint');
const RENDER = require('../src/main/report/render-html');
const SNAP = require('../src/main/report/snapshot');
const loader = require('../src/main/report/loader');
const { snapshotOf } = require('./helpers/scenarios');
const { stateOf, build, controlWith } = require('./helpers/report-fixture');

const NOW = '2026-11-30T10:00:00.000Z';
const loaded = loader.loadDefault();
const sha = b => createHash('sha256').update(b).digest('hex');

// A ctx like main.js builds (encrypted store, pinned client 9001), a fake printer and a scripted save dialog.
function ctxOf({ now = NOW, scenario = 'northwind', brand = {}, dialog = null } = {}) {
  const out = tempDir();
  let clock = new Date(now);
  const hooks = new Map();
  const prints = [], dialogs = [];
  const ctx = {
    store: createStore(tempDir()), safeStorage: fakeSafeStorage(),
    settings: () => ({ instance: 'synth', env: { ID: 9001, Name: 'Northwind Demo' } }), saveSettings: () => ({}),
    now: () => new Date(clock.getTime()), jobs: createJobs({ tickMs: 5 }), packs: () => loaded,
    brand: () => ({ name: 'Contoso IT', preparedBy: { name: 'Pat Preparer', role: 'vCIO' }, ...brand }),
    on: (e, fn) => hooks.set(e, [...(hooks.get(e) || []), fn]), emit: async () => {},
    qa: () => undefined,
    printer: { print: async ({ html, footer, pageSize }) => { prints.push({ html, footer, pageSize }); return Buffer.from(`%PDF-1.7\n${pageSize}\n${sha(html)}\n${footer}`); } },
    saveDialog: async opts => { dialogs.push(opts); return dialog ? dialog(opts) : { canceled: false, filePath: path.join(out, opts.defaultPath) }; },
  };
  D.setup(ctx);
  SNAP.save(ctx.store, snapshotOf(scenario, { now, loaded }));
  return { ctx, out, prints, dialogs, setClock: iso => { clock = new Date(iso); } };
}
const pin = { instance: 'synth', envId: 9001 };
// Must-fix one-report-per-framework: these WP10 tests cover the one-file (combined) layout; the per-framework layout is
// covered by mf-one-report-per-framework.test.js.
const create = (ctx, extra = {}) => R.handlers.create({ frameworks: ['ce', 'gdpr32'], language: 'en-GB', layout: 'combined', ...extra }, ctx);
async function issue(ctx, id, extra = {}) {
  const pf = X.handlers.preflight({ reportId: id }, ctx);
  return X.handlers.issue({ reportId: id, confirmUnread: pf.unread.count, ...extra }, ctx);
}
const files = dir => { const o = []; const go = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) go(p); else o.push(p); } }; try { go(dir); } catch {} return o; };

// ---------- Pre-flight, one test per GR-12 rule ----------
const BRAND = { name: 'Contoso IT' };   // FIX-A A12: issuing needs the MSP's name
test('GR-12: a clean draft passes; unread areas are a warning with a confirmation, never a block', () => {
  const m = build(stateOf({ language: 'en-GB' }, []));
  const pf = ISSUE.preflight(m, { lint: LINT.lint(m, []), brand: BRAND });
  assert.equal(pf.ok, true);
  assert.deepEqual(pf.blockers, []);
  const w = pf.warnings.find(x => x.code === 'unread');
  assert.ok(w && pf.unread.count === m.issues.unreadChecks.length && pf.unread.count > 0);
  assert.equal(w.confirm, `Issue with ${pf.unread.count} area${pf.unread.count === 1 ? '' : 's'} unread`);
});

test('GR-12: no report language blocks', () => {
  const m = build(stateOf({ language: null }, []));
  const pf = ISSUE.preflight(m, { lint: LINT.lint(m, []), brand: BRAND });
  assert.equal(pf.ok, false);
  assert.deepEqual(pf.blockers.map(b => b.code), ['language']);
});

test('GR-12: an expired attestation blocks (expiry measured from the report clock)', () => {
  const awaiting = controlWith(build(stateOf({}, [])), ['awaiting']);
  const st = stateOf({ language: 'en-GB' }, [{ op: 'attest', controlKey: awaiting.key, who: 'Jo Client', role: 'IT lead', document: 'Policy v1', date: '2025-06-01' }]);
  const m = build(st);
  const pf = ISSUE.preflight(m, { lint: LINT.lint(m, []) });
  const b = pf.blockers.find(x => x.code === 'expiredAttestations');
  assert.ok(b, 'blocked');
  assert.deepEqual(b.items.map(i => i.key), [awaiting.key]);
});

test('GR-12: an unacknowledged wording warning blocks until acknowledged', () => {
  const fail = controlWith(build(stateOf({}, [])), ['fail']);
  const st = stateOf({ language: 'en-GB' }, [{ op: 'commentary', controlKey: fail.key, text: 'Fully compliant.' }]);
  const m = build(st);
  const lint = LINT.lint(m, []);
  assert.ok(lint.unacknowledged > 0);
  assert.ok(ISSUE.preflight(m, { lint }).blockers.some(b => b.code === 'lint'));
  const acks = lint.warnings.map(w => ({ id: w.id, code: w.code, term: w.term, by: 'Pat', at: NOW }));
  assert.ok(!ISSUE.preflight(m, { lint: LINT.lint(m, acks) }).blockers.some(b => b.code === 'lint'));
});

test('GR-12: unconfirmed carried items block; an image with no alt text and no decorative flag blocks', () => {
  const m = build(stateOf({ language: 'en-GB' }, []));
  const carried = { ...m, issues: { ...m.issues, unconfirmedCarried: ['blk-0001'] } };
  assert.ok(ISSUE.preflight(carried, {}).blockers.some(b => b.code === 'carried'));
  const logo = { src: 'data:image/png;base64,iVBORw0KGgo=' };
  assert.ok(ISSUE.preflight(m, { brand: { logo: { ...logo, alt: ' ' } } }).blockers.some(b => b.code === 'imageAlt'));
  assert.ok(!ISSUE.preflight(m, { brand: { logo: { ...logo, alt: '', decorative: true } } }).blockers.some(b => b.code === 'imageAlt'));
  assert.ok(!ISSUE.preflight(m, { brand: { logo: { ...logo, alt: 'Contoso IT logo' } } }).blockers.some(b => b.code === 'imageAlt'));
});

test('fileName: <client>-<framework>-<yyyy-mm-dd>-v<n>, safe characters, DRAFT marked, no results', () => {
  assert.equal(ISSUE.fileName({ client: 'Northwind Demo', framework: 'CE', date: '2026-11-30', version: 2, draft: false, ext: 'pdf' }), 'Northwind-Demo-CE-2026-11-30-v2.pdf');
  assert.equal(ISSUE.fileName({ client: '../../etc/passwd <x>', framework: 'GDPR32', date: '2026-11-30', version: 1, draft: true, ext: 'html' }), 'etc-passwd-x-GDPR32-2026-11-30-v1-DRAFT.html');
  assert.equal(ISSUE.fileName({ client: 'Müller & Söhne GmbH', framework: 'CE', date: '2026-01-02', version: 1, ext: 'csv' }), 'Müller-Söhne-GmbH-CE-2026-01-02-v1.csv');
  assert.throws(() => ISSUE.fileName({ client: 'x', framework: 'CE', date: 'today', version: 1, ext: 'pdf' }), /yyyy-mm-dd/);
  assert.throws(() => ISSUE.fileName({ client: 'x', framework: 'CE', date: '2026-01-02', version: 1, ext: 'exe' }), /Unknown export/);
});

// ---------- Issue through IPC ----------
test('issue: blocked pre-flight and an unconfirmed unread count write nothing and leave the draft a draft', async () => {
  const { ctx } = ctxOf();
  const v = create(ctx, { language: null });
  // language is required by GR-12. FIX-A A13: create now defaults it from the client's country, so clear it to test the block.
  assert.equal(v.draft.language, 'en-GB', 'create defaulted the language');
  R.handlers.save({ reportId: v.draft.id, ops: [{ op: 'meta', language: null }] }, ctx);
  await assert.rejects(X.handlers.issue({ reportId: v.draft.id, confirmUnread: 99 }, ctx), /Issue is blocked\. Choose the report language/);
  R.handlers.save({ reportId: v.draft.id, ops: [{ op: 'meta', language: 'en-GB' }] }, ctx);
  await assert.rejects(X.handlers.issue({ reportId: v.draft.id }, ctx), /Confirm "Issue with \d+ areas? unread" to issue\./);
  await assert.rejects(X.handlers.issue({ reportId: v.draft.id, confirmUnread: 99 }, ctx), /Confirm/);
  assert.equal(R.handlers.open({ reportId: v.draft.id }, ctx).draft.state, 'draft');
  assert.deepEqual(ctx.store.walk(path.posix.join(R.reportDir(pin, v.draft.id), 'versions')), []);
});

test('issue: a print failure issues nothing and names the reason', async () => {
  const { ctx } = ctxOf();
  const v = create(ctx);
  ctx.printer = { print: async () => { throw new Error('renderer gone'); } };
  await assert.rejects(issue(ctx, v.draft.id), /Couldn't make the PDF for version 1: renderer gone\. Nothing was issued\./);
  assert.equal(R.handlers.open({ reportId: v.draft.id }, ctx).draft.state, 'draft');
  assert.deepEqual(ctx.store.walk(path.posix.join(R.reportDir(pin, v.draft.id), 'versions')), []);
});

test('D7 / AC-22: issue freezes version 1 with SHA-256 hashes; it is read-only, unwatermarked, and the draft export was watermarked', async () => {
  const { ctx, prints } = ctxOf();
  const v = create(ctx);
  // A DRAFT export before issue carries the watermark and the DRAFT footer.
  const draftHtml = await X.handlers.html({ reportId: v.draft.id }, ctx);
  assert.equal(draftHtml.state, 'draft');
  assert.match(draftHtml.name, /-v1-DRAFT\.html$/);
  await X.handlers.pdf({ reportId: v.draft.id }, ctx);
  assert.ok(prints[0].html.includes('class="rpt-watermark"'));
  assert.match(prints[0].footer, /· DRAFT/);

  const iv = await issue(ctx, v.draft.id);
  assert.equal(iv.readOnly, true);
  assert.equal(iv.draft.state, 'issued');
  assert.deepEqual(iv.versions.map(x => x.n), [1]);
  const dir = R.versionDir(pin, v.draft.id, 1);
  const check = ISSUE.verifyVersion(ctx.store, dir);
  assert.equal(check.ok, true);
  assert.deepEqual(Object.keys(check.record.hashes).sort(), [...ISSUE.FILES].sort());
  assert.deepEqual(iv.issued.hashes, check.record.hashes);
  assert.equal(check.record.snapshotId, v.draft.snapshotId);
  assert.equal(check.record.issuedAt, NOW);
  assert.equal(check.record.unreadConfirmed.count, check.record.unreadConfirmed.checks.length);
  const html = ctx.store.readBytes(path.posix.join(dir, 'report.html')).toString('utf8');
  assert.ok(!html.includes('class="rpt-watermark"'), 'no watermark once issued');
  assert.ok(!prints[prints.length - 1].footer.includes('DRAFT'));
  const stored = R.storedModel(ctx, pin, v.draft.id, 1);
  assert.equal(stored.meta.draft, false);
  assert.equal(MODEL.modelHash(stored), check.record.modelHash);
  // Every stored file is ciphertext on disk (WP3).
  for (const f of files(ctx.store.file(dir))) assert.equal(fs.readFileSync(f).subarray(0, 4).toString(), 'LGCR', f);
  // Read-only: edits and a second issue are refused.
  assert.throws(() => R.handlers.save({ reportId: v.draft.id, ops: [{ op: 'narrative', text: 'Changed' }] }, ctx), /issued and read-only/);
  await assert.rejects(X.handlers.issue({ reportId: v.draft.id }, ctx), /already issued/);
  assert.throws(() => X.handlers.preflight({ reportId: v.draft.id }, ctx), /already issued/);
  // The issued export is the stored bytes, hash for hash.
  const out = await X.handlers.html({ reportId: v.draft.id }, ctx);
  assert.equal(out.state, 'issued');
  assert.equal(out.sha256, check.record.hashes['report.html']);
  const pdf = await X.handlers.pdf({ reportId: v.draft.id }, ctx);
  assert.equal(pdf.sha256, check.record.hashes['report.pdf']);
  assert.equal((await X.handlers.preview({ reportId: v.draft.id }, ctx)).html, html);
});

test('AC-19: after the 30-day purge of never-issued snapshots, the issued version re-opens with identical numbers and its PDF hash matches', async () => {
  const { ctx, setClock } = ctxOf();
  const v = create(ctx);
  const iv = await issue(ctx, v.draft.id);
  const before = iv.model;
  // A second pull that is never issued.
  SNAP.save(ctx.store, { ...snapshotOf('northwind', { now: '2026-12-01T10:00:00.000Z', loaded }), id: 'snap-never-issued' });
  setClock('2027-01-15T10:00:00.000Z');
  const purged = ctx.purgeReports();
  assert.ok(purged.removed.some(r => r.includes('snap-never-issued')), 'the never-issued snapshot is purged');
  assert.ok(!purged.removed.some(r => r.includes('/versions/')), 'the issued version is kept');
  const again = R.handlers.open({ reportId: v.draft.id }, ctx);
  assert.equal(MODEL.modelHash(again.model), MODEL.modelHash(before));
  assert.deepEqual(again.model.locked.facts, before.locked.facts);
  const dir = R.versionDir(pin, v.draft.id, 1);
  const rec = ctx.store.peek(path.posix.join(dir, 'version.json'));
  assert.equal(sha(ctx.store.readBytes(path.posix.join(dir, 'report.pdf'))), rec.hashes['report.pdf']);
  assert.equal(R.handlers.open({ reportId: v.draft.id, version: 1 }, ctx).model.meta.reportId, v.draft.id);
  // A stored file changed behind the app's back is never exported.
  ctx.store.writeFileSafe(path.posix.join(dir, 'report.pdf'), Buffer.from('%PDF-1.7 tampered'));
  await assert.rejects(X.handlers.pdf({ reportId: v.draft.id }, ctx), /doesn't match its recorded hash \(report\.pdf\)/);
});

test('D7: a correction is version 2 with a reason; version 1 stays exportable; issuing v2 keeps both', async () => {
  const { ctx } = ctxOf();
  const v = create(ctx);
  await issue(ctx, v.draft.id);
  assert.throws(() => X.handlers.correct({ reportId: v.draft.id }, ctx), /Reason/i);
  const c = X.handlers.correct({ reportId: v.draft.id, reason: 'Client name corrected' }, ctx);
  assert.equal(c.draft.version, 2);
  assert.equal(c.draft.state, 'draft');
  assert.deepEqual(c.draft.supersedes, { version: 1, reason: 'Client name corrected' });
  assert.equal(c.readOnly, false);
  const v1 = await X.handlers.html({ reportId: v.draft.id, version: 1 }, ctx);
  assert.equal(v1.state, 'issued');
  assert.equal(v1.version, 1);
  const d2 = await X.handlers.html({ reportId: v.draft.id }, ctx);
  assert.equal(d2.state, 'draft');
  assert.match(d2.name, /-v2-DRAFT\.html$/);
  assert.throws(() => X.handlers.correct({ reportId: v.draft.id, reason: 'again' }, ctx), /still a draft/);
  const i2 = await issue(ctx, v.draft.id);
  assert.deepEqual(i2.versions.map(x => x.n), [1, 2]);
  assert.equal(i2.model.meta.supersedes.version, 1);
  assert.throws(() => R.handlers.open({ reportId: v.draft.id, version: 3 }, ctx), /has not been issued/);
});

test('issued PDF in the other paper size is printed from the frozen model and brand, and logged as derived', async () => {
  const { ctx, prints } = ctxOf({ brand: { color: '#0E7490' } });
  const v = create(ctx);
  await issue(ctx, v.draft.id);
  const issuedHtml = prints[prints.length - 1].html;
  const r = await X.handlers.pdf({ reportId: v.draft.id, pageSize: 'Letter' }, ctx);
  assert.equal(r.pageSize, 'Letter');
  assert.match(r.derivedFrom, /report\.pdf v1 \(A4\)/);
  const last = prints[prints.length - 1];
  assert.equal(last.pageSize, 'Letter');
  const stored = R.storedModel(ctx, pin, v.draft.id, 1);
  const brand = ctx.store.read(path.posix.join(R.versionDir(pin, v.draft.id, 1), 'brand.json'));
  assert.equal(brand.color, '#0E7490');
  assert.equal(last.html, RENDER.renderHtml({ ...stored, meta: { ...stored.meta, pageSize: 'Letter' } }, { brand }));
  assert.notEqual(last.html, issuedHtml);
  assert.equal(RENDER.renderHtml(stored, { brand }), issuedHtml, 'the frozen model and brand reproduce the issued HTML');
  await assert.rejects(X.handlers.pdf({ reportId: v.draft.id, pageSize: 'A3' }, ctx), /A4 or Letter/);
});

test('D8 page size: the report choice, else the brand default, else Letter for a US or CA MSP, else A4', () => {
  const { ctx } = ctxOf();
  assert.equal(X.pageOf(ctx, { pageSize: 'Letter' }, null), 'Letter');
  assert.equal(X.pageOf(ctx, { pageSize: null }, null), 'A4');
  assert.equal(X.pageOf({ ...ctx, brand: () => ({ region: 'US' }) }, { pageSize: null }, null), 'Letter');
  assert.equal(X.pageOf({ ...ctx, brand: () => ({ pageSize: 'Letter', region: 'GB' }) }, { pageSize: null }, null), 'Letter');
  assert.equal(X.pageOf(ctx, { pageSize: 'Letter' }, 'A4'), 'A4');
});

// ---------- Exports: save path, log, names, one at a time ----------
test('save path comes only from the dialog in main; a payload path is refused; cancel saves and logs nothing', async () => {
  const { ctx, out, dialogs } = ctxOf();
  const v = create(ctx);
  for (const k of X.PATH_KEYS) await assert.rejects(X.handlers.csv({ reportId: v.draft.id, [k]: '/tmp/evil.csv' }, ctx), /chosen in the save dialog/);
  assert.equal(dialogs.length, 0);
  ctx.saveDialog = async opts => { dialogs.push(opts); return { canceled: true }; };
  assert.equal(await X.handlers.csv({ reportId: v.draft.id }, ctx), null);
  assert.deepEqual(ISSUE.readLog(ctx.store, X.logFile(pin)).entries, []);
  // The dialog gets a bare file name (no folder) and filters for the type; a chosen name without the extension gets it.
  assert.equal(path.basename(dialogs[0].defaultPath), dialogs[0].defaultPath);
  assert.deepEqual(dialogs[0].filters, [{ name: 'CSV', extensions: ['csv'] }]);
  ctx.saveDialog = async () => ({ canceled: false, filePath: path.join(out, 'my-list') });
  const r = await X.handlers.csv({ reportId: v.draft.id, list: 'gaps' }, ctx);
  assert.equal(r.name, 'my-list.csv');
  const bytes = fs.readFileSync(path.join(out, 'my-list.csv'));
  assert.equal(sha(bytes), r.sha256);
  assert.equal(fs.statSync(path.join(out, 'my-list.csv')).mode & 0o777, 0o600);
  assert.ok(!fs.readdirSync(out).some(f => f.includes('lgcr-tmp')));
  await assert.rejects(X.handlers.csv({ reportId: v.draft.id, list: 'everything' }, ctx), /remediation list or the gap list/);
});

test('LGCR_EXPORT_DIR (dev QA only, through ctx.qa) writes there without a dialog', async () => {
  const { ctx, dialogs } = ctxOf();
  const qaDir = tempDir();
  ctx.qa = n => (n === 'LGCR_EXPORT_DIR' ? qaDir : undefined);
  const v = create(ctx);
  const r = await X.handlers.csv({ reportId: v.draft.id }, ctx);
  assert.equal(dialogs.length, 0);
  assert.deepEqual(fs.readdirSync(qaDir), [r.name]);
  assert.match(r.name, /^Northwind-Demo-CE-GDPR32-2026-11-30-v1-DRAFT-remediation\.csv$/);
});

test('exports log: ID, client, edition, format, SHA-256 and path for every export, sealed on disk', async () => {
  const { ctx, out } = ctxOf();
  const v = create(ctx);
  const a = await X.handlers.csv({ reportId: v.draft.id }, ctx);
  await issue(ctx, v.draft.id);
  const b = await X.handlers.pdf({ reportId: v.draft.id }, ctx);
  const log = ISSUE.readLog(ctx.store, X.logFile(pin)).entries;
  assert.equal(log.length, 2);
  assert.deepEqual(log.map(e => [e.reportId, e.client, e.edition, e.format, e.state, e.version, e.sha256, e.path]), [
    [v.draft.id, 'Northwind Demo', 'client', 'csv', 'draft', 1, a.sha256, path.join(out, a.name)],
    [v.draft.id, 'Northwind Demo', 'client', 'pdf', 'issued', 1, b.sha256, path.join(out, b.name)],
  ]);
  assert.equal(log[1].pageSize, 'A4');
  assert.equal(log[0].at, NOW);
  const raw = fs.readFileSync(ctx.store.file(X.logFile(pin)));
  assert.equal(raw.subarray(0, 4).toString(), 'LGCR');
  assert.ok(!raw.includes('Northwind'));
});

test('D11: the technical edition is opt-in per export and needs confirmNames; the client edition is the default', async () => {
  const { ctx } = ctxOf();
  const v = create(ctx);
  await assert.rejects(X.handlers.html({ reportId: v.draft.id, edition: 'technical' }, ctx), /This file names \d+ (person|people) and \d+ devices? at Northwind Demo\. Confirm to export it\./);
  const r = await X.handlers.html({ reportId: v.draft.id, edition: 'technical', confirmNames: true }, ctx);
  const log = ISSUE.readLog(ctx.store, X.logFile(pin)).entries;
  assert.equal(log[log.length - 1].edition, 'technical');
  assert.equal(r.state, 'draft');
  assert.equal(R.handlers.open({ reportId: v.draft.id }, ctx).draft.edition, 'client', 'the draft is unchanged');
  await assert.rejects(X.handlers.html({ reportId: v.draft.id, edition: 'everyone' }, ctx), /client report or the technical appendix/);
  await issue(ctx, v.draft.id);
  await assert.rejects(X.handlers.html({ reportId: v.draft.id, edition: 'technical', confirmNames: true }, ctx), /issued as the client report edition/);
});

test('one export at a time: a second export while one prints is refused', async () => {
  const { ctx } = ctxOf();
  const v = create(ctx);
  let release;
  ctx.printer = { print: () => new Promise(r => { release = () => r(Buffer.from('%PDF-1.7 slow')); }) };
  const first = X.handlers.pdf({ reportId: v.draft.id }, ctx);
  await new Promise(r => setImmediate(r));
  await assert.rejects(X.handlers.csv({ reportId: v.draft.id }, ctx), /Another export is still running/);
  release();
  assert.equal((await first).format, 'pdf');
  assert.equal((await X.handlers.csv({ reportId: v.draft.id }, ctx)).format, 'csv');
});

test('a failed save names the file and the reason, and the draft is untouched', async () => {
  const { ctx } = ctxOf();
  const v = create(ctx);
  ctx.saveDialog = async () => ({ canceled: false, filePath: path.join(tempDir(), 'no-such-folder', 'x.csv') });
  await assert.rejects(X.handlers.csv({ reportId: v.draft.id }, ctx), /^Error: Couldn't save x\.csv: /);
  assert.deepEqual(ISSUE.readLog(ctx.store, X.logFile(pin)).entries, []);
  assert.equal(R.handlers.open({ reportId: v.draft.id }, ctx).draft.updatedAt, v.draft.updatedAt);
});

test('report:preview gives the export HTML for a draft and needsRun without evidence; register() wires every WP10 channel', async () => {
  const { ctx } = ctxOf();
  const v = create(ctx);
  const p = X.handlers.preview({ reportId: v.draft.id }, ctx);
  assert.ok(p.html.startsWith('<!doctype html>') && p.html.includes('class="rpt-watermark"'));
  assert.equal(p.pageSize, 'A4');
  assert.equal(p.readOnly, false);
  const seen = [];
  X.register((ch, fn) => { seen.push(ch); assert.equal(typeof fn, 'function'); }, { packs: () => loaded });
  assert.deepEqual(seen.sort(), ['export:csv', 'export:html', 'export:pdf', 'report:correct', 'report:issue', 'report:preflight', 'report:preview']);
  // A draft with no evidence yet.
  const empty = ctxOf();
  empty.ctx.store.removeTree('clients/synth/9001/snapshots');
  const e = create(empty.ctx);
  assert.equal(X.handlers.preview({ reportId: e.draft.id }, empty.ctx).needsRun, true);
  assert.deepEqual(X.handlers.preflight({ reportId: e.draft.id }, empty.ctx).blockers.map(b => b.code), ['evidence']);
  await assert.rejects(X.handlers.issue({ reportId: e.draft.id }, empty.ctx), /Pull evidence/);
  await assert.rejects(X.handlers.csv({ reportId: e.draft.id }, empty.ctx), /Pull evidence/);
});

// ---------- FIX-A A14: the two editions never share a file name ----------
test('FIX-A A14: the technical edition adds "-technical" before -DRAFT and the extension; the client name is unchanged', async () => {
  const base = { client: 'Northwind Demo', framework: 'CE', date: '2026-11-30', version: 1 };
  for (const draft of [false, true]) for (const ext of ['pdf', 'html', 'csv']) {
    const client = ISSUE.fileName({ ...base, draft, ext });
    const tech = ISSUE.fileName({ ...base, draft, ext, edition: 'technical' });
    assert.notEqual(client, tech);
    assert.equal(ISSUE.fileName({ ...base, draft, ext, edition: 'client' }), client, 'client edition: same name as before');
    assert.equal(tech, `Northwind-Demo-CE-2026-11-30-v1-technical${draft ? '-DRAFT' : ''}.${ext}`);
  }
  assert.throws(() => ISSUE.fileName({ ...base, ext: 'pdf', edition: 'names' }), /Unknown edition/);
  // Through export: the same draft, both editions.
  const { ctx } = ctxOf();
  const v = create(ctx);
  const c = await X.handlers.html({ reportId: v.draft.id }, ctx);
  const t = await X.handlers.html({ reportId: v.draft.id, edition: 'technical', confirmNames: true }, ctx);
  assert.equal(c.name, 'Northwind-Demo-CE-GDPR32-2026-11-30-v1-DRAFT.html');
  assert.equal(t.name, 'Northwind-Demo-CE-GDPR32-2026-11-30-v1-technical-DRAFT.html');
});

test('FIX-A A2: renderer-keyed tables ignore inherited names (CSV list, framework ids)', async () => {
  const { ctx } = ctxOf();
  const v = create(ctx);
  for (const list of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    await assert.rejects(X.handlers.csv({ reportId: v.draft.id, list }, ctx), /Choose the remediation list or the gap list/, list);
  }
  const PROFILE = require('../src/main/ipc/profile');
  assert.deepEqual(PROFILE.handlers.coverage({ packs: ['constructor', 'toString', '__proto__'], capabilities: ['identity'] }, ctx), {});
  assert.throws(() => R.handlers.create({ frameworks: ['constructor'] }, ctx), /unavailable/);
});
