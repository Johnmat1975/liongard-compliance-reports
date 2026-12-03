// Evidence annex (3 Dec 2026, owner request; specialist review 2 Dec §1.4): every item each check evaluated, pass and
// fail, with the value Liongard read, the result, the systems that reported it and when their data was last read.
//
//   capture(raw, { pulledOn, thresholds, checks, sources }) → Annex data, kept with the snapshot (snapshot.annex)
//       Runs the same vendored panel rules over the same pull the engine scored (engine/panels/*.compute with the
//       inputs evidence.score gives them), and lists each check's whole population, not only the exceptions the engine
//       keeps. The engine stays the authority: `agree` says whether this list adds up to the check's own count
//       (pop.evaluated / pop.passing); when it doesn't, the annex prints that and the count stands.
//   viewOf(model, snapshot, packId) → AnnexView: one framework's Liongard-tested controls, the checks behind them, their
//       items, the attestation register and the controls outside Liongard's view.
//   hashOf(view) → SHA-256 of the annex content (language-independent), printed on every page and in the CSV.
//
// Annex data = { v: 1, checks: { <checkKey>: { rows: [Row], cut } } }
//   Row = { k: kind, t: name, ids: { device?, identity?, system?, lp? }, val: [[field, value]], r: 'pass'|'fail'|'nodata',
//           src: [systemId], asOf: ISO | null }
//   kind: device | server | account | admin | domain | firewall | inspector | system | user
//   val:  the values read, as [field, value]; fields in CODED print through annex.v.<field>.<value>, the rest verbatim.
//   asOf: the newest "last good data" of the launchpoints that reported the item (null when none is known).
// Pure: nothing here reads the clock.
const crypto = require('node:crypto');
const STACK = require('../engine/stack');
const { SIGNALS, current } = STACK;
const coverage = require('../engine/panels/coverage');
const identity = require('../engine/panels/identity');
const email = require('../engine/panels/email');
const network = require('../engine/panels/network');
const inspectors = require('../engine/panels/inspectors');
const licences = require('../engine/panels/licences');

const VERSION = 1;
const ROW_CAP = 10000;   // per check, in the snapshot; the CSV prints every row kept, the PDF caps (render-annex.js)
// The engine's backup rules (engine/panels/compliance.js, L2), repeated here because the vendored file doesn't export
// them. test/annex.test.js checks the annex against the engine's own counts, so a drift between the two shows.
const BACKUP = /\b(veeam|datto (bcdr|saas|siris|backup)|acronis|axcient|cove data protection|n-able backup|backupify|dropsuite|spanning|redstor|barracuda backup|rubrik|commvault|carbonite|storagecraft|backup)\b/i;
const JOB_DAYS = 90;
// Fields whose value is a code, printed in the report language (annex.v.<field>.<code>).
const CODED = Object.freeze(['protection', 'edr', 'bitlocker', 'firewall', 'mfa', 'managed', 'enabled', 'sends', 'training', 'health', 'staleState']);

const list = v => (Array.isArray(v) ? v : []);
const uniq = a => [...new Set(a.filter(x => x != null && x !== ''))];
const day = iso => (iso ? String(iso).slice(0, 10) : '');

// The panels as the engine computed them (evidence.score → compliance.compute: same inputs, same `safe`).
function panelsOf(raw, { pulledOn, thresholds }) {
  let stack = null;
  if (raw.stack && !raw.stack.error) { try { stack = STACK.computeEnv(raw.stack); } catch { stack = null; } }
  const extra = { pulledOn, stack: stack || undefined, policy: undefined, msp: undefined, thresholds: thresholds || { device: 45, account: 90 } };
  const safe = (fn, part) => { try { return part && !part.error ? fn({ ...part, ...extra }) : null; } catch { return null; } };
  return {
    stack,
    cov: safe(coverage.compute, raw.cov), id: safe(identity.compute, raw.id), em: safe(email.compute, raw.mail),
    net: safe(network.compute, raw.net), ih: safe(inspectors.compute, raw.insp),
    lic: safe(licences.compute, raw.lic && !raw.lic.error ? { ...raw.lic, inspectedOn: raw.lic.inspectedOn } : null),
  };
}

// capture(raw, opts) → Annex data. `checks` are the snapshot's checks (only checks the engine scored get rows);
// `sources` the snapshot's sources (for each item's as-of date).
function capture(raw, { pulledOn, thresholds, checks = [], sources = [] } = {}) {
  const P = panelsOf(raw || {}, { pulledOn, thresholds });
  const lastBySys = new Map(), lastByLp = new Map();
  for (const s of sources) {
    if (!s.lastGood) continue;
    if (s.systemId != null && (!lastBySys.has(s.systemId) || lastBySys.get(s.systemId) < s.lastGood)) lastBySys.set(s.systemId, s.lastGood);
    if (s.lpId != null) lastByLp.set(s.lpId, s.lastGood);
  }
  const asOfSys = ids => { const d = uniq(ids).map(i => lastBySys.get(i)).filter(Boolean).sort(); return d.length ? d[d.length - 1] : null; };
  const scored = new Map(checks.filter(c => !c.unread && c.status !== 'none').map(c => [c.key, c]));
  const out = {};
  const put = (key, rows) => { if (!scored.has(key)) return; out[key] = { rows: rows.slice(0, ROW_CAP), cut: Math.max(0, rows.length - ROW_CAP) }; };

  // ---------- Devices (coverage panel) ----------
  if (P.cov) {
    const m = list(P.cov.managed), all = [...m, ...list(P.cov.unmanaged)];
    const via = (r, cats) => list(r.via).filter(v => !cats || cats.includes(v.cat));
    const dev = (r, val, res, cats) => {
      const src = uniq(via(r, cats).map(v => v.systemId));
      return { k: r.kind === 'Server' ? 'server' : 'device', t: r.host || r.fqdn || '', ids: { device: r.id || null }, val: val.filter(([, v]) => v != null && v !== ''), r: res, src, asOf: asOfSys(src) };
    };
    const products = r => uniq(list(r.products).map(p => (typeof p === 'string' ? p : p && p.name))).join(', ');
    put('malware', m.map(r => {
      const known = r.protection !== 'unknown';
      const bad = known && (r.protection ? ['off', 'none'].includes(r.protection) : r.defender === 'bad');
      return dev(r, [['protection', r.protection || 'unknown'], ['products', products(r)], ['os', r.os]], !known ? 'nodata' : bad ? 'fail' : 'pass');
    }));
    if (list(P.cov.cats).some(c => c.key === 'edr')) put('edrAll', m.map(r => {
      const missing = list(r.missing).includes('edr'), unconf = list(r.unconfirmed).includes('edr');
      return dev(r, [['edr', missing ? 'missing' : unconf ? 'unconfirmed' : 'present'], ['products', products(r)]], missing ? 'fail' : unconf ? 'nodata' : 'pass', ['edr']);
    }));
    put('os', all.map(r => dev(r, [['os', [r.os, r.osVersion].filter(Boolean).join(' ')], ['managed', r.managed ? 'yes' : 'no']], r.eos ? 'fail' : 'pass')));
    put('patch', m.map(r => dev(r, [['updates', r.pending == null ? null : String(r.pending)], ['os', r.os]], r.pending == null ? 'nodata' : r.pending > 0 ? 'fail' : 'pass', ['agent'])));
    put('hostFw', m.map(r => dev(r, [['firewall', r.firewall || 'none']], r.firewall === 'none' || !r.firewall ? 'nodata' : r.firewall === 'bad' ? 'fail' : 'pass', ['agent'])));
    put('assets', all.map(r => dev(r, [['managed', r.managed ? 'yes' : 'no'], ['seenBy', uniq(via(r).map(v => v.alias)).join(', ')], ['lastSeen', day(r.lastSeen)]], r.managed ? 'pass' : 'fail')));
    {
      const encF = P.stack ? current(P.stack, SIGNALS.encrypt) : [];
      put('encrypt', [
        ...m.map(r => dev(r, [['bitlocker', r.bitlocker || 'none']], r.bitlocker === 'none' || !r.bitlocker ? 'nodata' : r.bitlocker === 'bad' ? 'fail' : 'pass', ['agent'])),
        ...encF.map(f => findingRow(f, asOfSys)),
      ]);
    }
  }

  // ---------- Identities ----------
  if (P.id) {
    const rows = list(P.id.rows);
    // The systems that reported the identity: its source references, else its source names matched to inspectors (as
    // the engine's own evidence-age rule does, compliance.js idRefs).
    const sysByInsp = name => sources.filter(x => x.inspector === name && x.systemId != null).map(x => x.systemId);
    const idRow = (r, val, res) => {
      const refs = uniq(list(r.sourceRefs).map(x => x.systemId));
      const src = refs.length ? refs : uniq(list(r.sources).flatMap(sysByInsp));
      return { k: r.privileged || r.kind === 'Admin account' ? 'admin' : 'account', t: r.name || '', ids: { identity: r.id || null },
        val: [['login', r.email || r.username || ''], ...val].filter(([, v]) => v != null && v !== ''), r: res, src, asOf: asOfSys(src) };
    };
    const mfaVal = r => [['mfa', r.mfa || 'unknown'], ['mfaMissingIn', list(r.mfaMissingIn).join(', ')]];
    const priv = rows.filter(r => r.privileged && r.enabled);
    const noMfa = new Set((P.id.mfa ? rows.filter(r => list(P.id.mfa.admins).includes(r.id)) : priv.filter(r => r.mfa === 'NO')).map(r => r.id));
    const mfaKnown = r => ['YES', 'NO', 'PARTIAL'].includes(r.mfa) || list(r.mfaMissingIn).length > 0;
    put('privMfa', priv.map(r => idRow(r, mfaVal(r), noMfa.has(r.id) ? 'fail' : mfaKnown(r) ? 'pass' : 'nodata')));
    const M = P.id.mfa && Array.isArray(P.id.mfa.judged) ? P.id.mfa : null;
    if (M) {
      const every = new Set(M.everywhere), judged = new Set(M.judged), none = new Set(M.noData);
      put('mfa', rows.filter(r => judged.has(r.id) || none.has(r.id)).map(r => idRow(r, mfaVal(r), none.has(r.id) ? 'nodata' : every.has(r.id) ? 'pass' : 'fail')));
    } else {
      put('mfa', rows.filter(r => r.enabled && (r.kind === 'Person' || r.kind === 'Admin account'))
        .map(r => idRow(r, mfaVal(r), r.mfa === 'NO' || r.mfa === 'PARTIAL' || list(r.mfaMissingIn).length ? 'fail' : 'pass')));
    }
    put('leavers', rows.filter(r => !r.enabled).map(r => idRow(r, [['enabled', 'no'], ['otherAccess', list(r.otherAccess).join(', ')]], list(r.otherAccess).length ? 'fail' : 'pass')));
    put('stale', rows.filter(r => r.enabled && r.kind !== 'Service').map(r => {
      const unknown = !r.stale && !r.lastLogin && (r.kind === 'Person' || r.kind === 'Admin account');
      return idRow(r, [['lastSignIn', day(r.lastLogin)], ['staleState', r.stale ? 'stale' : r.staleConflict ? 'disagree' : unknown ? 'noSignIn' : 'active'], ['staleIn', list(r.staleIn).join(', ')]],
        r.stale ? 'fail' : unknown ? 'nodata' : 'pass');
    }));
    if (list(P.id.admins).length) {
      const shared = r => r.enabled && r.kind === 'Person' && list(r.admin).some(a => /global admin|super|owner|domain admin/i.test(a.role || ''));
      put('adminAcct', rows.filter(r => r.enabled && list(r.admin).length).map(r => idRow(r, [['roles', uniq(list(r.admin).map(a => a.role)).join(', ')], ['accountType', r.kind || '']], shared(r) ? 'fail' : 'pass')));
    }
  }

  // ---------- Network, email, training ----------
  if (P.net) put('boundary', list(P.net.cards).map(c => {
    const bad = c.flag === 'crit' && list(c.rows).filter(x => x[0] !== 'Inspector').length > 2;
    const src = c.systemId != null ? [c.systemId] : [];
    return { k: 'firewall', t: `${c.name}${c.site ? ` (${c.site})` : ''}`, ids: { system: c.systemId ?? null },
      val: list(c.rows).filter(x => x[0] !== 'Inspector').map(x => [`fw:${x[0]}`, `${x[1]}${x[2] === 'bad' ? ' ✕' : ''}`]), r: c.unread ? 'nodata' : bad ? 'fail' : 'pass', src, asOf: asOfSys(src) };
  }));
  if (P.em && list(P.em.domains).length) put('dmarc', P.em.domains.map(d => {
    const src = d.sys && d.sys.systemId != null ? [d.sys.systemId] : [];
    return { k: 'domain', t: d.name, ids: { system: d.sys ? d.sys.systemId ?? null : null },
      val: [['grade', d.grade], ['sends', d.sends ? 'yes' : 'no'], ['dmarcRecord', list(d.dmarc)[1]], ['spfRecord', list(d.spf)[1]], ['dkim', list(d.dkim)[1]]].filter(([, v]) => v != null && v !== ''),
      r: d.spoofable ? 'fail' : 'pass', src, asOf: asOfSys(src) };
  }));
  if (P.lic && P.lic.systems && P.lic.systems.KnowBe4) put('training', list(P.lic.people).filter(p => !p.orphan && !p.shared).map(p => ({
    k: 'user', t: p.name || '', ids: {}, val: [['login', p.upn || ''], ['training', (p.cells && p.cells.kb4) || 'none']].filter(([, v]) => v), r: p.cells && p.cells.kb4 === 'bad' ? 'fail' : 'pass', src: [], asOf: null,
  })));

  // ---------- Inspectors (backup systems, evidence currency) ----------
  if (P.ih) {
    const sysOf = r => (P.stack ? list(P.stack.systems).find(s => s.lpId === r.lpId) || {} : {});
    const insp = (r, val, res) => ({ k: 'inspector', t: r.name || r.inspector || '', ids: { lp: r.lpId ?? null, system: r.systemId ?? null },
      val: [['inspector', r.inspector || ''], ['health', r.health], ['lastGood', day(r.lastGood)], ...val].filter(([, v]) => v != null && v !== ''), r: res, src: r.systemId != null ? [r.systemId] : [], asOf: r.lastGood || lastByLp.get(r.lpId) || null });
    const isBackup = r => list(sysOf(r).caps).includes('backup') || BACKUP.test(r.inspector || '');
    const backups = list(P.ih.rows).filter(r => isBackup(r) && r.health !== 'Inactive');
    const reporting = backups.filter(r => r.health !== 'Failing'), repLp = new Set(reporting.map(r => r.lpId));
    const jobs = (P.stack ? list(P.stack.findings) : []).filter(f => SIGNALS.backupFail.test(f.label) && list(f.caps).includes('backup') && (f.sev === 'bad' || f.sev === 'warn')
      && f.health !== 'Failing' && f.health !== 'Inactive' && (f.age == null || f.age <= JOB_DAYS) && (f.lpId == null || repLp.has(f.lpId) || !backups.some(r => r.lpId === f.lpId)));
    const issueLp = new Set(jobs.map(f => f.lpId));
    put('backup', [
      ...backups.map(r => insp(r, [['jobs', jobs.filter(f => f.lpId === r.lpId).map(f => `${f.label}: ${f.value}`).join('; ')]], r.health === 'Failing' ? 'nodata' : issueLp.has(r.lpId) ? 'fail' : 'pass')),
      ...jobs.filter(f => f.lpId == null || !backups.some(r => r.lpId === f.lpId)).map(f => findingRow(f, asOfSys)),
    ]);
    put('evidence', list(P.ih.rows).filter(r => r.health !== 'Inactive').map(r => insp(r, [['why', r.why || '']], r.health === 'Fresh' || r.health === 'Due' ? 'pass' : 'fail')));
  }

  // Does each list add up to the engine's own count? (Items counted by kind: findings rows aren't in the population.)
  for (const [key, a] of Object.entries(out)) {
    const c = scored.get(key);
    const pop = c && c.pop;
    const counted = a.rows.filter(r => r.k !== 'system');
    const evaluated = counted.filter(r => r.r !== 'nodata').length, passing = counted.filter(r => r.r === 'pass').length;
    a.agree = !pop || a.cut > 0 ? null : pop.inScope === counted.length && pop.evaluated === evaluated && pop.passing === passing;
  }
  return { v: VERSION, checks: out };
}

// A metric finding from the stack (an encryption or backup-job signal on one system).
function findingRow(f, asOfSys) {
  const src = f.systemId != null ? [f.systemId] : [];
  return { k: 'system', t: f.system || '', ids: { system: f.systemId ?? null, lp: f.lpId ?? null }, val: [[`fw:${f.label}`, String(f.value ?? '')], ['inspector', f.inspector || '']].filter(([, v]) => v), r: 'fail', src, asOf: asOfSys(src) };
}

// Schema check for snapshot.check(): problems as strings ([] when valid or absent).
function check(a) {
  if (a === undefined) return [];
  const e = [];
  if (!a || typeof a !== 'object' || a.v !== VERSION || !a.checks || typeof a.checks !== 'object') return ['annex'];
  for (const [k, c] of Object.entries(a.checks)) {
    if (!c || !Array.isArray(c.rows)) { e.push(`annex.${k}`); continue; }
    if (c.rows.some(r => !r || typeof r.t !== 'string' || !['pass', 'fail', 'nodata'].includes(r.r) || !Array.isArray(r.val))) e.push(`annex.${k}.rows`);
  }
  return e;
}

// ---------- One framework's annex ----------
// viewOf(model, snapshot, packId) → AnnexView | null (no such framework in the model)
//   { packId, framework: { id, key, name, edition, version, unit }, controls: [Control], checks: [Check], attested: [Attestation],
//     outside: [Control], basis: { snapshotId, pulledOn, from, to, state, engine, method, methodVersion }, missing: bool }
//   Control = { key, id, name, status, word, rating, tested, gap, checks: [checkKey] }
//   Check   = { key, name, status, word, pop, rows, cut, agree, tools, controls: [control id], unread }
// `missing` is true when the snapshot was collected before the annex existed (no snapshot.annex).
function viewOf(model, snapshot, packId) {
  const L = model.locked;
  const fw = L.frameworks.find(f => f.id === packId);
  if (!fw) return null;
  const A = snapshot && snapshot.annex && snapshot.annex.checks ? snapshot.annex.checks : null;
  const ctls = fw.controls.map(k => L.controls[k]).filter(Boolean);
  const tested = ctls.filter(c => ['full', 'partial'].includes(c.rating) && (c.checks || []).length);
  const keys = uniq(tested.flatMap(c => c.checks)).filter(k => L.checks[k]);
  const checks = keys.map(k => {
    const c = L.checks[k];
    const a = A && A[k];
    return { key: k, name: c.name, status: c.unread ? 'none' : c.status, word: c.word, pop: c.pop || null, unread: !!c.unread,
      rows: a ? a.rows : [], cut: a ? a.cut || 0 : 0, agree: a ? a.agree ?? null : null, captured: !!a, tools: [...(c.tools || [])],
      controls: tested.filter(x => x.checks.includes(k)).map(x => x.id) };
  });
  const reg = (model.register && model.register.attestations) || {};
  const attested = ctls.filter(c => reg[c.key]).map(c => ({ id: c.id, name: c.name, ...pickAtt(reg[c.key]) }));
  const outside = ctls.filter(c => !tested.includes(c)).map(c => ({ key: c.key, id: c.id, name: c.name, status: c.status, word: c.word, rating: c.rating, attested: !!reg[c.key] }));
  const b = L.basis || {};
  return {
    packId, framework: { id: fw.id, key: fw.key, name: fw.name, edition: fw.edition, version: fw.version, unit: fw.unit },
    controls: tested.map(c => ({ key: c.key, id: c.id, name: c.name, status: c.status, word: c.word, rating: c.rating, tested: c.tested || '', gap: c.gap || '', checks: c.checks.filter(k => L.checks[k]) })),
    checks, attested, outside, missing: !A,
    basis: { snapshotId: b.snapshotId || (snapshot && snapshot.id) || '', pulledOn: b.pulledOn || (snapshot && snapshot.pulledOn) || null, from: b.from || null, to: b.to || null,
      state: b.snapshotState || (snapshot && snapshot.state) || '', engine: b.engine || (snapshot && snapshot.engine) || null, method: b.method || '' },
  };
}
const pickAtt = a => ({ who: a.who || '', role: a.role || '', document: a.document || '', date: a.date || '', expires: a.expires || '' });

// SHA-256 over what the annex states (not its wording), so the PDF, HTML and CSV of one framework print the same hash.
function hashOf(view) {
  const body = {
    v: VERSION, snapshot: view.basis.snapshotId, framework: [view.framework.key, view.framework.version],
    controls: view.controls.map(c => [c.id, c.status, c.checks]),
    checks: view.checks.map(c => [c.key, c.status, c.pop, c.rows.map(r => [r.k, r.t, r.ids, r.val, r.r, r.src, r.asOf])]),
    attested: view.attested.map(a => [a.id, a.who, a.role, a.document, a.date, a.expires]),
  };
  return crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex');
}

// Totals for a view: rows, and per result.
function totalsOf(view) {
  const rows = view.checks.flatMap(c => c.rows);
  return { rows: rows.length, pass: rows.filter(r => r.r === 'pass').length, fail: rows.filter(r => r.r === 'fail').length, nodata: rows.filter(r => r.r === 'nodata').length,
    people: uniq(rows.filter(r => ['account', 'admin', 'user'].includes(r.k)).map(r => r.t)).length, devices: uniq(rows.filter(r => ['device', 'server'].includes(r.k)).map(r => r.t)).length };
}

module.exports = { VERSION, ROW_CAP, CODED, capture, check, viewOf, hashOf, totalsOf, panelsOf };
