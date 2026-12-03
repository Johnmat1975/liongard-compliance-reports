// Framework packs (D5, D6): ported from the Ops Portal's test/frameworks.test.js (catalogue sizes, every check reference
// exists, the specialist's corrections hold), plus the pack-loader rules: generated packs match the vendored
// catalogues except the logged corrections, a pack that fails validation is "Unavailable" and never half-loaded,
// and every governance common control is used by at least one pack.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const L = require('../src/main/report/loader');
const BUILD = require('../scripts/build-packs');
const COMPLIANCE = require('../src/main/engine/panels/compliance');
const { EXTERNAL_HOSTS } = require('../src/main/ipc/validate');

const loaded = L.loadPacks();
const LEGACY_IDS = ['ce', 'cis-ig1', 'csf', 'dora', 'e8', 'hipaa', 'ins', 'iso', 'nis2', 'pci', 'popia'];
const WP7_IDS = ['ce-plus', 'gdpr32'];   // new content packs (WP7), tested in test/packs-new.test.js
const legacyPacks = () => Object.values(loaded.packs).filter(p => LEGACY_IDS.includes(p.id));
const byKey = Object.fromEntries(Object.values(loaded.packs).map(p => [p.key, p]));
// MAP rebuilt from the packs, the way the vendored engine builds it from CATALOGUE (compliance.js:24).
const mapOf = key => Object.fromEntries(COMPLIANCE.MAP && Object.keys(COMPLIANCE.MAP).map(k => [k,
  byKey[key].controls.filter(c => k !== 'evidence' && ['full', 'partial'].includes(c.rating) && (c.checks || []).includes(k)).map(c => c.id)]));

// A writable copy of the shipped packs folder, for the "Unavailable" cases.
function copyPacks() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lgcr-packs-'));
  fs.cpSync(L.PACKS_DIR, dir, { recursive: true });
  return dir;
}
const edit = (dir, file, fn) => { const f = path.join(dir, file); const v = JSON.parse(fs.readFileSync(f, 'utf8')); fs.writeFileSync(f, JSON.stringify(fn(v) ?? v)); };

test('packs: the shipped files load with no errors, and all 11 legacy packs are ready', () => {
  assert.deepEqual(loaded.errors, []);
  assert.deepEqual(loaded.unavailable, []);
  assert.deepEqual(Object.keys(loaded.packs).sort(), [...LEGACY_IDS, ...WP7_IDS].sort());
  for (const p of Object.values(loaded.packs)) assert.equal(p.status, 'ready');
});

test('packs: the committed packs are exactly what scripts/build-packs.js builds from the vendored catalogues', () => {
  assert.deepEqual(BUILD.run({ check: true }), [], 'run node scripts/build-packs.js');
});

// Must-fix M8 (engine-truth): rows a logged correction removed (fields ['removed']).
const removedRows = pack => new Set(pack.corrections.filter(c => c.control && c.fields.includes('removed')).map(c => c.control));
test('packs: every catalogue is complete (sizes as in Ops Portal 0.7.0)', () => {
  const sizes = Object.fromEntries(legacyPacks().map(p => [p.key, p.controls.length]));
  assert.deepEqual(sizes, { CE: 37, CIS: 56, PCI: 32, HIPAA: 44, NIS2: 10, DORA: 20, CSF: 66, ISO: 93, E8: 8, POPIA: 34, INS: 17 });   // DORA 21 − Art 15 (M8)
  // Same rows in the same order, except a pack whose order is a logged correction (C23: insurance in carrier topic order).
  for (const [key, list] of Object.entries(COMPLIANCE.CATALOGUE)) {
    const reordered = byKey[key].corrections.some(c => c.control == null && c.fields.includes('order'));
    const ids = byKey[key].controls.map(c => c.id), want = list.map(c => c.id).filter(id => !removedRows(byKey[key]).has(id));   // M8: logged removals
    assert.deepEqual(reordered ? [...ids].sort() : ids, reordered ? [...want].sort() : want, key);
  }
});

test('packs: every check reference exists, as a technical common control, and every row has a source', () => {
  const idx = loaded.commonIndex;
  for (const p of Object.values(loaded.packs)) for (const c of p.controls) {
    for (const k of c.checks || []) assert.ok(idx.checkKeys.has(k), `${p.id} ${c.id} cites unknown check ${k}`);
    assert.ok(c.source.trim().length > 10, `${p.id} ${c.id} has no source`);
    assert.ok(c.tested.length && c.gap.length, `${p.id} ${c.id} says what was tested and what isn't`);
  }
  // Every pack cites at least one source URL, except the insurer question set (no single standard).
  for (const p of Object.values(loaded.packs)) if (p.id !== 'ins') assert.ok(p.sources.length, `${p.id} has no source URL`);
});

test('packs: each live engine check feeds exactly one common control', () => {
  const engineChecks = new Set(Object.keys(COMPLIANCE.MAP));
  const fed = loaded.common.controls.filter(c => c.kind === 'technical').flatMap(c => c.checks);
  assert.deepEqual([...fed].sort(), [...engineChecks].sort());
  assert.equal(new Set(fed).size, fed.length);
});

// A row's `note` as in the vendored framework file (CATALOGUE doesn't carry it).
const rawNote = (key, id) => {
  const L0 = BUILD.LEGACY.find(x => x.key === key);
  const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '../src/main/engine/frameworks', `${L0.file}.json`), 'utf8'));
  return (raw.find(r => r.id === id) || {}).note;
};
test('packs: rows equal the vendored catalogue except the corrections logged in pack.json and CHANGELOG.md', () => {
  const changelog = fs.readFileSync(path.join(L.PACKS_DIR, 'CHANGELOG.md'), 'utf8');
  for (const [key, list] of Object.entries(COMPLIANCE.CATALOGUE)) {
    const pack = byKey[key];
    const corrected = new Set(pack.corrections.filter(c => c.control).map(c => c.control));
    for (const c of pack.corrections) assert.match(changelog, new RegExp(`\\b${c.ref}\\b`), `${c.ref} is in CHANGELOG.md`);
    for (const v of list) {
      const row = pack.controls.find(c => c.id === v.id);
      if (!row) { assert.ok(removedRows(pack).has(v.id), `${key} ${v.id}: missing without a logged removal`); continue; }   // M8
      const same = ['name', 'summary', 'rating', 'checks', 'tested', 'gap', 'source', 'caveats', 'outside'].every(f => JSON.stringify(row[f]) === JSON.stringify(v[f])) &&
        (row.note || '') === (rawNote(key, v.id) || '');   // FIX-A A10 rewrites notes too
      assert.equal(same, !corrected.has(v.id), `${key} ${v.id}: ${corrected.has(v.id) ? 'logged correction not applied' : 'differs from the vendored row without a logged correction'}`);
    }
    // Pack metadata comes from the vendored FRAMEWORKS entry (unit and lead only change through a logged correction).
    const meta = COMPLIANCE.FRAMEWORKS.find(f => f.key === key);
    assert.equal(pack.name, meta.name);
    if (!pack.corrections.some(c => c.control == null && c.fields.includes('unit'))) assert.equal(pack.unit, meta.unit, key);
  }
});

test('packs: the specialist’s corrections hold (F2-F7, plus the 28 Oct ones the Ops Portal test checks)', () => {
  const ctl = (id, cid) => loaded.packs[id].controls.find(c => c.id === cid);
  assert.equal(ctl('ce', 'A4.R7').rating, 'partial');                                       // F2
  assert.ok(!ctl('popia', '19(2)(c)').checks.includes('evidence'));                         // F3
  assert.deepEqual(ctl('popia', '19(2)(a)').checks, ['assets']);                            // F4
  assert.deepEqual(ctl('csf', 'ID.RA-01').checks, ['assets']);                              // F4
  assert.match(loaded.packs.pci.unit, /selected sub-requirements/);                         // F5
  assert.match(loaded.packs.pci.lead, /not every PCI DSS requirement/);
  assert.deepEqual(ctl('nis2', '21(2)(e)').checks, ['os', 'patch']);                        // F6
  assert.equal(ctl('dora', 'Art 15'), undefined);                                           // F7, then M8: removed
  assert.ok(loaded.packs.dora.corrections.some(c => c.ref === 'M8' && c.control === 'Art 15' && c.fields.includes('removed')));
  // Ported from the Ops Portal test (28 Oct corrections).
  assert.ok(!mapOf('PCI').encrypt.includes('3.5.1'));
  assert.ok(!mapOf('CIS').boundary.includes('4.4'));
  for (const p of Object.values(loaded.packs)) assert.ok(p.controls.every(c => !(c.checks || []).includes('evidence')), `${p.id}: evidence freshness is not a client control`);
  assert.ok(!mapOf('CE').edrAll.length && !mapOf('CIS').edrAll.length, 'EDR is not required by CE or CIS IG1');
  assert.match(loaded.packs.ce.name, /v3\.3/);
});

test('packs: STRICT "all" checks and the HIPAA banner travel with the pack', () => {
  for (const id of ['ce', 'pci', 'e8']) assert.deepEqual(loaded.packs[id].strict, ['mfa', 'privMfa']);
  for (const id of ['cis-ig1', 'csf', 'iso', 'hipaa', 'nis2', 'dora', 'popia', 'ins']) assert.deepEqual(loaded.packs[id].strict, []);
  assert.match(loaded.packs.hipaa.banner, /NPRM not final/);
});

test('packs: every pack carries version, effective and reviewBy; due-for-review uses the report clock', () => {
  for (const p of Object.values(loaded.packs)) {
    assert.match(p.version, /^\d{4}\.\d{2}/);
    assert.ok(p.reviewBy > p.effective);
    assert.equal(L.dueForReview(p, '2026-12-01T09:00:00Z'), false, p.id);
    assert.equal(L.dueForReview(p, new Date('2027-06-02T00:00:00Z')), true, p.id);
  }
  assert.throws(() => L.dueForReview(loaded.packs.ce), /clock/);
});

test('packs: every governance common control (GV) is used by at least one pack, and POLICY refs carry over exactly', () => {
  const gv = loaded.common.controls.filter(c => c.kind === 'governance');
  assert.ok(gv.length >= 12);
  for (let i = 1; i <= 12; i++) assert.ok(gv.some(c => c.id === `LCC-GV-${String(i).padStart(2, '0')}`), `GV-${i}`);
  for (const c of gv) assert.ok(Object.values(loaded.packs).some(p => p.governance.some(g => g.lcc === c.id)), `${c.id} is used by no pack`);
  // Each vendored POLICY question is one GV, with the same references per framework.
  for (const q of COMPLIANCE.POLICY) {
    const lcc = gv.find(c => c.policyKey === q.key);
    assert.ok(lcc, `POLICY ${q.key} has a GV`);
    for (const [key, refs] of Object.entries(q.refs)) {
      const g = byKey[key].governance.find(x => x.lcc === lcc.id && x.origin === 'policy');
      if (refs.length) assert.deepEqual(g.refs, refs, `${q.key} ${key}`); else assert.equal(g, undefined);
    }
  }
});

test('packs: every source URL host is allow-listed for openExternal, or known to be a secondary source', () => {
  const SECONDARY = new Set(['www.digital-operational-resilience-act.com', 'www.golegal.co.za']);
  for (const h of L.sourceHosts(loaded)) assert.ok(EXTERNAL_HOSTS.has(h) || SECONDARY.has(h), `${h} is neither allow-listed nor listed as secondary`);
});

test('packs: loaded packs are frozen (nothing downstream can change a pack)', () => {
  assert.ok(Object.isFrozen(loaded.packs.ce) && Object.isFrozen(loaded.packs.ce.controls[0]));
  assert.throws(() => { 'use strict'; loaded.packs.ce.controls[0].rating = 'full'; });
});

test('packs: a pack that fails validation is Unavailable, never half-loaded; the others still load', () => {
  const cases = [
    ['a bad rating', d => edit(d, 'ce/controls.json', v => { v[0].rating = 'pass'; })],
    ['an unknown check key', d => edit(d, 'ce/controls.json', v => { v[3].checks = ['mfaa']; })],
    ['a row citing the evidence-freshness check', d => edit(d, 'ce/controls.json', v => { v[3].checks = ['evidence']; })],
    ['a duplicate control ID', d => edit(d, 'ce/controls.json', v => { v[1].id = v[0].id; })],
    ['a missing reviewBy', d => edit(d, 'ce/pack.json', v => { delete v.reviewBy; })],
    ['an extra field', d => edit(d, 'ce/pack.json', v => { v.script = 'alert(1)'; })],
    ['an id that is not its folder', d => edit(d, 'ce/pack.json', v => { v.id = 'cis-ig1'; })],
    ['unparsable JSON', d => fs.writeFileSync(path.join(d, 'ce/controls.json'), '{ nope')],
    ['a missing controls.json', d => fs.unlinkSync(path.join(d, 'ce/controls.json'))],
    ['a cross-walk to a control that does not exist', d => edit(d, 'ce/pack.json', v => { v.governance.push({ lcc: 'LCC-GV-11', origin: 'crosswalk', refs: ['A9.R9'] }); })],
    ['an unknown common control', d => edit(d, 'ce/controls.json', v => { delete v[3].checks; v[3].lccs = ['LCC-ZZ-99']; })],
  ];
  for (const [why, mutate] of cases) {
    const dir = copyPacks();
    mutate(dir);
    const r = L.loadPacks({ dir });
    assert.equal(r.packs.ce, undefined, `${why}: CE must not load`);
    const u = r.unavailable.find(x => x.id === 'ce');
    assert.ok(u && u.status === 'unavailable' && u.errors.length, `${why}: CE is listed as unavailable with a reason`);
    assert.equal(r.packs['ce-plus'], undefined, `${why}: the CE+ overlay goes with its base`);
    assert.equal(Object.keys(r.packs).length, Object.keys(loaded.packs).length - 2, `${why}: the other packs still load`);
    assert.equal(L.availability(r, 'ce'), 'unavailable');
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('packs: damaged shared files make every pack unavailable (nothing half-validated)', () => {
  for (const mutate of [
    d => edit(d, 'common-controls.json', v => { v.controls.push({ ...v.controls[0], id: 'LCC-ID-99' }); }),   // a check feeding two LCCs
    d => fs.writeFileSync(path.join(d, '_schema/pack.schema.json'), 'x'),
  ]) {
    const dir = copyPacks();
    mutate(dir);
    const r = L.loadPacks({ dir });
    assert.ok(r.errors.length);
    assert.deepEqual(Object.keys(r.packs), []);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('packs: a missing pack folder is "not-yet"; an overlay pack needs its base', () => {
  assert.equal(L.availability(loaded, 'cmmc-l1'), 'not-yet');
  assert.equal(L.availability(loaded, 'gdpr32'), 'ready');
  assert.equal(L.availability(loaded, null), 'not-yet');
  const dir = copyPacks();
  fs.cpSync(path.join(dir, 'e8'), path.join(dir, 'e8-plus'), { recursive: true });
  edit(dir, 'e8-plus/pack.json', v => { v.id = 'e8-plus'; v.mode = { of: 'e8-missing' }; });
  const r = L.loadPacks({ dir });
  assert.equal(L.availability(r, 'e8-plus'), 'unavailable');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('packs: the schema validator handles the forms the schema uses', () => {
  const schema = { $defs: { n: { type: 'integer', minimum: 1 } }, type: 'object', required: ['a'], additionalProperties: false,
    properties: { a: { $ref: '#/$defs/n' }, b: { oneOf: [{ type: 'string' }, { type: 'null' }] }, c: { type: 'array', uniqueItems: true, items: { enum: ['x', 'y'] } } } };
  assert.deepEqual(L.validate(schema, { a: 2, b: null, c: ['x'] }), []);
  assert.ok(L.validate(schema, { a: 0 }).length);
  assert.ok(L.validate(schema, { a: 1, z: 1 }).length);
  assert.ok(L.validate(schema, { a: 1, c: ['x', 'x'] }).length);
  assert.ok(L.validate(schema, { a: 1, c: ['q'] }).length);
  assert.ok(L.validate(schema, { b: 'x' }).length);
  assert.ok(L.validate({ $ref: '#/$defs/nope' }, 1).length);
});

// ---------- FIX-A (v0.1 review) A3 and A10 ----------
const { checksOfRow } = require('../src/main/report/rollup');

test('FIX-A A3: no "full" row cites the malware or dmarc check (managed Windows only; DKIM untested)', () => {
  const bad = [];
  for (const p of Object.values(loaded.packs)) for (const r of p.controls) {
    const ks = checksOfRow(r, loaded.commonIndex);
    if (r.rating === 'full' && (ks.includes('malware') || ks.includes('dmarc'))) bad.push(`${p.id} ${r.id}`);
  }
  assert.deepEqual(bad, []);
  const ctl = (id, cid) => loaded.packs[id].controls.find(c => c.id === cid);
  for (const [id, cid] of [['ce', 'A8.R1'], ['ce-plus', 'A8.R1'], ['cis-ig1', '10.1'], ['ins', 'INS-05']]) {
    assert.equal(ctl(id, cid).rating, 'partial', `${id} ${cid}`);
    assert.match(ctl(id, cid).gap, /Managed Windows endpoints only; macOS, Linux, mobile and unmanaged devices not tested/);
  }
  assert.equal(ctl('ins', 'INS-09').rating, 'partial');
  assert.match(ctl('ins', 'INS-09').gap, /DKIM not tested/);
  for (const [id, cid, ref] of [['ce', 'A8.R1', 'C8'], ['cis-ig1', '10.1', 'C9'], ['ins', 'INS-05', 'C10'], ['ins', 'INS-09', 'C11']]) {
    assert.ok(loaded.packs[id].corrections.some(c => c.ref === ref && c.control === cid && c.affectsStatus === true), `${ref} logged on ${id} ${cid}`);
  }
});

test('FIX-A A10: no pack prints a developer note (file:line, "the page", "Compliance does not use", src/, launchpoint)', () => {
  // Every shipped pack, generated or hand-written (gdpr32, ce-plus), through the build script's own lint.
  for (const p of Object.values(loaded.packs)) assert.deepEqual(BUILD.lintPack({ pack: p, controls: p.controls }), [], p.id);
  // The lint itself catches each pattern the review named.
  for (const s of ['see identity.js:270', 'The page maps X', 'but Compliance does not use it', 'src/main/x', 'the launchpoint list']) {
    assert.ok(BUILD.lintPack({ pack: { id: 't' }, controls: [{ id: 'r', gap: s }] }).length, s);
  }
  // The five rows the review named, in plain language.
  const ce = id => loaded.packs.ce.controls.find(c => c.id === id);
  assert.doesNotMatch(ce('A7.R4').tested + ce('A7.R4').gap, /98%/);
  assert.match(ce('A7.R4').tested, /any account without MFA fails this requirement/);
  for (const id of ['A7.R9', 'A8.R2', 'A8.R5']) assert.ok(loaded.packs.ce.corrections.some(c => c.ref === 'C12' && c.control === id), id);
});

test('FIX-A: CE+ re-copies the CE rows on every build, so CE corrections reach it', () => {
  assert.deepEqual(BUILD.run({ check: true }), [], 'committed packs (CE+ included) match a fresh build');
  const ce = loaded.packs.ce.controls, plus = loaded.packs['ce-plus'].controls;
  assert.deepEqual(plus.slice(0, ce.length), ce);
});
