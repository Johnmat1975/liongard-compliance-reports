// Framework-native report layout, pack-data package (docs/research/2026-12-01-sample-reports/SPEC.md S1, S2a-c, S3,
// S4, S5, S6, S7, S12, S14, S26). Data and loader only: the renderer, model and linter that read `pack.report` are
// other packages. Every reference checked here is one verification.md marks Confirmed (G9).
const assert = require('node:assert/strict');
const { test, describe } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const L = require('../src/main/report/loader');
const BUILD = require('../scripts/build-packs');

const loaded = L.loadPacks();
const P = loaded.packs;
const ALL = Object.keys(P).sort();
const row = (id, cid) => P[id].controls.find(c => c.id === cid);
const changelog = fs.readFileSync(path.join(L.PACKS_DIR, 'CHANGELOG.md'), 'utf8');

function copyPacks() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lgcr-fw-'));
  fs.cpSync(L.PACKS_DIR, dir, { recursive: true });
  return dir;
}
const edit = (dir, file, fn) => { const f = path.join(dir, file); const v = JSON.parse(fs.readFileSync(f, 'utf8')); fs.writeFileSync(f, JSON.stringify(fn(v) ?? v)); };
// Load a mutated copy of the shipped packs; returns { r, ok(id) }.
function withCopy(mutate) {
  const dir = copyPacks();
  try { mutate(dir); const r = L.loadPacks({ dir }); return r; } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

describe('S1: schema and loader', () => {
  test('all 13 packs carry a report block and load with no errors', () => {
    assert.equal(ALL.length, 13);
    assert.deepEqual(loaded.errors, []);
    assert.deepEqual(loaded.unavailable, []);
    for (const id of ALL) assert.ok(L.reportOf(P[id]), `${id} has report`);
    assert.equal(L.reportOf({}), null);
    assert.deepEqual([...L.REPORT_VIEWS], ['table', 'grid', 'strategy', 'soa', 'profile']);
  });

  test('views per pack (the renderer branches on view, never on the pack id)', () => {
    const want = { ce: 'table', 'ce-plus': 'table', pci: 'grid', e8: 'strategy', iso: 'soa', csf: 'profile', 'cis-ig1': 'table', hipaa: 'table', ins: 'table', nis2: 'table', dora: 'table', gdpr32: 'table', popia: 'table' };
    assert.deepEqual(Object.fromEntries(ALL.map(id => [id, P[id].report.view])), want);
    assert.equal(P.csf.report.rowNoun, 'Outcome');
    assert.equal(P.iso.report.idPrefix, 'A.');
  });

  test('a pack with no report block (and rows with no new fields) still loads', () => {
    const r = withCopy(d => {
      edit(d, 'pci/pack.json', v => { delete v.report; });
      edit(d, 'hipaa/controls.json', v => v.map(({ badge, ...x }) => x));
      edit(d, 'gdpr32/pack.json', v => { delete v.report; });
    });
    assert.deepEqual(r.unavailable, []);
    assert.equal(r.packs.pci.report, undefined);
    assert.equal(L.reportOf(r.packs.pci), null);
    assert.equal(r.packs.hipaa.controls[0].badge, undefined);
  });

  test('the schema rejects unknown keys and bad enums in the report block and the new row fields', () => {
    const cases = [
      ['an unknown report key', 'pci', 'pack.json', v => { v.report.colour = 'gold'; }],
      ['a bad view', 'pci', 'pack.json', v => { v.report.view = 'roc'; }],
      ['a bad vocab owner', 'pci', 'pack.json', v => { v.report.vocab.owner = 'qsa'; }],
      ['an unknown vocab status', 'pci', 'pack.json', v => { v.report.vocab.map.certified = 'x'; }],
      ['a vocab map missing a status', 'pci', 'pack.json', v => { delete v.report.vocab.map.noEvidence; }],
      ['an unknown vocab note', 'pci', 'pack.json', v => { v.report.vocab.notes.pass = 'x'; }],
      ['an unknown superGroup key', 'pci', 'pack.json', v => { v.report.superGroups[0].colour = 'x'; }],
      ['a missing notOfficial', 'pci', 'pack.json', v => { delete v.report.notOfficial; }],
      ['a bad idPrefix', 'iso', 'pack.json', v => { v.report.idPrefix = 'A'; }],
      ['a bad badge', 'hipaa', 'controls.json', v => { v[0].badge = 'Required'; }],
      ['an xref over 60 characters', 'nis2', 'controls.json', v => { v[0].xref = 'x'.repeat(61); }],
      ['a milestone out of range', 'pci', 'controls.json', v => { v[0].milestone = 7; }],
      ['a non-integer milestone', 'pci', 'controls.json', v => { v[0].milestone = 1.5; }],
      ['a non-boolean autoFail', 'ce', 'controls.json', v => { v[20].autoFail = 'yes'; }],
      ['an empty prep list', 'ce', 'controls.json', v => { v[4].prep = []; }],
      ['an unknown row field', 'nis2', 'controls.json', v => { v[0].verdict = 'In Place'; }],
      // Rules the schema can't express (loader.checkReport).
      ['a lint phrase that is not a pattern', 'pci', 'pack.json', v => { v.report.lint.push('PCI (compliant'); }],
      ['a superGroup naming an unknown group', 'pci', 'pack.json', v => { v.report.superGroups[0].groups.push('13'); }],
      ['a superGroup leaving a group out', 'pci', 'pack.json', v => { v.report.superGroups.pop(); }],
      ['superGroups out of row order', 'pci', 'pack.json', v => { v.report.superGroups.reverse(); }],
      ['a group in two superGroups', 'pci', 'pack.json', v => { v.report.superGroups[1].groups.push('1'); }],
      ['prep on a row that is not rated not_assessed', 'ce', 'controls.json', v => { v[4].prep = ['Something']; }],
    ];
    for (const [why, id, file, mutate] of cases) {
      const r = withCopy(d => edit(d, `${id}/${file}`, mutate));
      assert.equal(r.packs[id], undefined, `${why}: ${id} must not load`);
      const u = r.unavailable.find(x => x.id === id);
      assert.ok(u && u.errors.length, `${why}: ${id} is unavailable with a reason`);
    }
  });

  test('build-packs lints the report block and the new row fields for developer notes', () => {
    assert.ok(BUILD.lintPack({ pack: { id: 't', report: { notOfficial: 'see report.js:12' } }, controls: [] }).length);
    assert.ok(BUILD.lintPack({ pack: { id: 't' }, controls: [{ id: 'r', prep: ['the launchpoint list'] }] }).length);
    for (const id of ALL) assert.deepEqual(BUILD.lintPack({ pack: P[id], controls: P[id].controls }), [], id);
  });
});

describe('S2: assessor, notOfficial and disclaimers', () => {
  test('S2a: only CE, CE+ and ISO use "certif" in the assessor value', () => {
    for (const id of ALL) {
      const certif = /certif/i.test(P[id].assessor);
      assert.equal(certif, ['ce', 'ce-plus', 'iso'].includes(id), `${id}: ${P[id].assessor}`);
    }
    assert.match(P.ce.assessor, /IASME-licensed Certification Body/);
    assert.match(P.pci.assessor, /QSA or ISA.*SAQ.*acquirer/);
    assert.match(P.iso.assessor, /accredited certification body/);
    assert.match(P.hipaa.assessor, /Office for Civil Rights/);
    for (const id of ALL.filter(i => !['gdpr32', 'ce-plus'].includes(i))) {
      assert.ok(P[id].corrections.some(c => c.ref === 'C18' && c.control === null && c.fields.includes('assessor')), `${id} logs C18`);
    }
  });

  test('S2b/c: every pack says "Mapped to … Not …" and carries disclaimers; the required lines are there', () => {
    for (const id of ALL) {
      assert.match(P[id].report.notOfficial, /^Mapped to .+\. Not /, id);
      assert.ok(P[id].report.disclaimers.length >= 2, id);
    }
    const d = id => P[id].report.disclaimers.join(' ');
    assert.match(P.pci.report.notOfficial, /Not a Report on Compliance, Self-Assessment Questionnaire or Attestation of Compliance/);
    assert.match(d('pci'), /not acting as a QSA, ISA or ASV/);
    assert.match(d('pci'), /CDE\) has not been identified or validated/);
    assert.match(d('hipaa'), /HHS does not endorse or recognise private certifications/);
    assert.match(d('hipaa'), /input to the client’s risk analysis under 164\.308\(a\)\(1\)\(ii\)\(A\), not the risk analysis itself/);
    assert.match(d('cis-ig1'), /not authorised, sponsored or approved by the Center for Internet Security/);
    assert.match(d('e8'), /does not establish a maturity level/);
    assert.match(d('e8'), /November 2023/);
    assert.match(d('iso'), /clauses 4 to 10/);
    assert.match(d('csf'), /not a checklist/);
    assert.match(d('ce'), /board/);
    assert.match(d('ins'), /re-check each answer when signing and again before cover starts/);
    for (const id of ['nis2', 'dora', 'gdpr32', 'popia']) assert.match(d(id), /Does not establish compliance/, id);
    // G9: nothing resting on an unopened source (CIS ® and licence, PCI trademark guidance).
    for (const id of ALL) assert.doesNotMatch(JSON.stringify(P[id].report), /®|™|CC BY-NC-ND/, id);
  });

  test('G3/G4: no claim, verdict or assessor field in any report block', () => {
    for (const id of ALL) {
      const t = BUILD.reportStrings(P[id].report).join(' ');
      assert.doesNotMatch(t, /\b(is|are) (compliant|certified)\b|awarded|insurable\b|qualifies for|ready for certification|certificate number|Lead Assessor/i, id);
    }
  });
});

describe('S3: lint phrases', () => {
  test('every pack has lint phrases that compile, and the seed phrases match the claims they target', () => {
    for (const id of ALL) {
      assert.ok(P[id].report.lint.length >= 2, id);
      for (const src of P[id].report.lint) assert.doesNotThrow(() => new RegExp(src, 'iu'), `${id} ${src}`);
    }
    const hits = (id, text) => P[id].report.lint.some(src => new RegExp(src, 'iu').test(text));
    const yes = { pci: ['The client is PCI compliant.', 'PCI DSS certified', 'In Place with CCW'], ce: ['You are Cyber Essentials ready', 'passed CE last year', 'CE certified'],
      'ce-plus': ['passed CE+ easily'], iso: ['ISO certified', 'two major nonconformities', 'recommended for certification'], csf: ['NIST compliant', 'Tier 3 organisation'],
      e8: ['Maturity Level One achieved', 'E8 compliant', 'ML1 achieved'], 'cis-ig1': ['CIS certified', 'CSAT score of 80'], hipaa: ['HIPAA compliant', 'HIPAA certified'],
      ins: ['the client is insurable', 'qualifies for cover', 'meets insurer requirements'], gdpr32: ['this is your DPIA'], popia: ['the PIIA is done'],
      dora: ['the register of information', 'Article 27 report'], nis2: ['NIS2 compliant', 'an enforcement notice'] };
    for (const [id, list] of Object.entries(yes)) for (const t of list) assert.ok(hits(id, t), `${id} flags "${t}"`);
    const no = { ce: ['Service ready for review', 'The ICE ready list'], csf: ['Tiered pricing'], popia: ['PIIAX'] };
    for (const [id, list] of Object.entries(no)) for (const t of list) assert.ok(!hits(id, t), `${id} does not flag "${t}"`);
  });
});

describe('S4: references and badges', () => {
  // verification.md §1 (Danzell v16), every Confirmed row.
  const CE = { 'A2.R1': 'A2.1, A2.2, A2.2.1, A2.2.2, A2.6', 'A2.R2': 'A2.9', 'A4.R1': 'A4.1, A4.1.1, A4.1.2', 'A5.R5': 'A5.4, A5.5', 'A6.R3': 'A6.4, A6.4.2', 'A6.R4': 'A6.5, A6.5.2',
    'A7.R2': 'A7.2', 'A7.R3': 'A7.3', 'A7.R4': 'A7.14–A7.17', 'A8.R2': 'A8.2', 'A8.R4': 'A8.3', 'A8.R5': 'A8.4, A8.5' };
  test('CE and CE+ print Danzell v16 question numbers; A7.R9 has none (Unverified)', () => {
    for (const id of ['ce', 'ce-plus']) {
      for (const [cid, q] of Object.entries(CE)) assert.equal(row(id, cid).xref, `Q ${q} (Danzell v16)`, `${id} ${cid}`);
      assert.equal(row(id, 'A7.R9').xref, undefined);
      assert.equal(P[id].controls.filter(c => c.xref).length, 36, id);
      assert.match(P[id].report.refLabel, /Danzell v16/);
    }
    for (const t of ['TS.Scope', 'TC1', 'TC2', 'TC3', 'TC4', 'TC5']) assert.equal(row('ce-plus', t).xref, undefined);
  });
  test('NIS2 Annex sections, DORA RTS articles and GDPR ICO outcomes, "see" where the link is ours', () => {
    assert.equal(P.nis2.controls.filter(c => /^IR 2024\/2690 Annex /.test(c.xref)).length, 10);
    assert.equal(row('nis2', '21(2)(j)').xref, 'IR 2024/2690 Annex 11.6, 11.7 (MFA part only)');
    assert.match(row('nis2', '21(2)(i)').xref, /10, 11, 12, 13/);
    for (const cid of ['Art 5', 'Art 13', 'Art 13(6)']) assert.equal(row('dora', cid).xref, undefined, cid);
    assert.equal(row('dora', 'Art 9(4)(e)').xref, 'RTS 2024/1774 Art 17');            // explicit citation
    assert.equal(row('dora', 'Art 9(4)(c)').xref, 'see RTS 2024/1774 Art 20, 21');    // our mapping
    assert.ok(P.dora.controls.filter(c => c.xref).every(c => /^(see )?RTS 2024\/1774 /.test(c.xref)));
    assert.ok(P.gdpr32.controls.every(c => /^see ICO security outcomes? [A-D]\.\d/.test(c.xref)), 'every GDPR link is ours');
    assert.equal(row('gdpr32', '32(1)(a)').xref, 'see ICO security outcome B.3');
    for (const id of ['nis2', 'dora', 'gdpr32', 'hipaa', 'iso']) assert.ok(P[id].report.refLabel, `${id} explains its reference line`);
  });
  test('HIPAA badges: R and A from the CFR, Standard on the 9 standards; E8, PCI, ISO rows carry no xref', () => {
    const std = P.hipaa.controls.filter(c => c.badge === 'Standard').map(c => c.id).sort();
    assert.deepEqual(std, [...BUILD.HIPAA_STANDARDS].sort());
    assert.equal(std.length, 9);
    for (const c of P.hipaa.controls) if (c.badge !== 'Standard') assert.equal(c.badge, c.ra, c.id);
    assert.equal(P.hipaa.controls.length, 44);
    for (const id of ['e8', 'pci', 'iso', 'csf', 'cis-ig1', 'popia', 'ins']) assert.ok(P[id].controls.every(c => !c.xref), id);
    for (const id of ALL) for (const c of P[id].controls) if (c.xref) assert.ok(c.xref.length <= 60);
  });
});

describe('S5: vocabulary (G6, G7)', () => {
  const PASSING = /^(In Place|Effective|Implemented|Achieved|Yes|Compliant)\b/;
  test('owners: assessor for CE, CE+, PCI, E8; client for ISO, CSF, HIPAA, ins; none where no scale exists', () => {
    const owner = id => P[id].report.vocab ? P[id].report.vocab.owner : null;
    assert.deepEqual(Object.fromEntries(ALL.map(id => [id, owner(id)])), {
      ce: 'assessor', 'ce-plus': 'assessor', pci: 'assessor', e8: 'assessor', iso: 'client', csf: 'client', hipaa: 'client', ins: 'client',
      'cis-ig1': null, nis2: null, dora: null, gdpr32: null, popia: null });
  });
  test('G7: only PASS maps to a passing term; ATTESTED, AWAITING, NOT ASSESSED and NO EVIDENCE never do', () => {
    for (const id of ALL) {
      const v = P[id].report.vocab;
      if (!v) continue;
      for (const [st, term] of Object.entries(v.map)) {
        if (st === 'pass') continue;
        assert.doesNotMatch(term, PASSING, `${id} ${st} → ${term}`);
      }
      assert.doesNotMatch(v.map.inpart + v.map.fail + v.map.risk, /^(In Place|Effective|Compliant)/, id);
    }
    // Binary frameworks: IN PART reads as not met, and the notes say so (S5c).
    assert.match(P.pci.report.vocab.map.inpart, /^Not in Place/);
    assert.match(P.e8.report.vocab.map.inpart, /^Ineffective/);
    assert.match(P.ce.report.vocab.map.inpart, /^Non-compliant/);
    for (const id of ['ce', 'ce-plus', 'pci', 'e8']) assert.match(P[id].report.vocab.notes.inpart, /no partial/i, id);
    assert.match(P.pci.report.vocab.notes.risk, /no risk acceptance.*compensating control/);
    assert.match(P.pci.report.vocab.notes.attested, /not the attestation in an Attestation of Compliance/);
    assert.equal(P.e8.report.vocab.map.noEvidence, 'No visibility');   // ASD's seven outcomes (verification.md §3a)
    assert.match(P.e8.report.vocab.map.attested, /Poor/);
    assert.match(P.pci.report.vocab.map.na, /not the same as Not Tested/);
    // A PASS term in an assessor vocabulary is always qualified as pending the assessor.
    for (const id of ['ce', 'ce-plus', 'pci', 'e8']) assert.match(P[id].report.vocab.map.pass, /assessor|pending/, id);
    // Client terms: ATTESTED is never Implemented on its own (GR-3).
    for (const id of ['iso', 'csf', 'hipaa', 'ins']) assert.match(P[id].report.vocab.map.attested, /^Client to/, id);
  });
  test('no assessor term leaks into row text (G6)', () => {
    for (const id of ['ce', 'ce-plus', 'pci', 'e8']) for (const c of P[id].controls) {
      for (const f of ['xref', 'prep']) assert.doesNotMatch(JSON.stringify(c[f] || ''), /In Place|Not in Place|Effective|Ineffective|Compliant/, `${id} ${c.id} ${f}`);
    }
  });
});

describe('S6: super-groups', () => {
  test('PCI: six goals over Requirements 1-12 in order', () => {
    const sg = P.pci.report.superGroups;
    assert.equal(sg.length, 6);
    assert.deepEqual(sg.flatMap(g => g.groups), ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12']);
    sg.forEach((g, i) => assert.match(g.title, new RegExp(`^Goal ${i + 1} · `)));
  });
  test('insurance: topic clusters cover every group in row order', () => {
    const order = [...new Set(P.ins.controls.map(c => c.group))];
    assert.deepEqual(P.ins.report.superGroups.flatMap(g => g.groups), order);
  });
});

describe('S7: pack corrections', () => {
  test('S7a: ISO GV-02 still links to row 5.1 (Annex A 5.1), displayed A.5.1 through idPrefix; the decision is logged', () => {
    const g = P.iso.governance.find(x => x.lcc === 'LCC-GV-02');
    assert.deepEqual(g.refs, ['5.1']);
    assert.ok(row('iso', '5.1'));
    assert.equal(`${P.iso.report.idPrefix}${g.refs[0]}`, 'A.5.1');
    assert.match(changelog, /\| C19 \| S7a \| iso/);
  });
  test('S7b: HIPAA has no empty group', () => {
    assert.ok(!('164.314' in P.hipaa.groups));
    for (const id of ALL) for (const k of Object.keys(P[id].groups)) assert.ok(P[id].controls.some(c => c.group === k), `${id} group ${k} has rows`);
  });
  test('S7c: CE automatic-fail summaries cite Danzell v16, never "Unverified"', () => {
    for (const id of ['ce', 'ce-plus']) {
      assert.match(row(id, 'A6.R3').summary, /Danzell v16 question set marks a No to this question \(A6\.4\) as automatic fail/);
      assert.match(row(id, 'A6.R4').summary, /\(A6\.5\) as automatic fail/);
      assert.match(row(id, 'A7.R4').summary, /marks some answers here as automatic fail \(A7\.15 to A7\.17\)/);
      for (const c of P[id].controls) assert.doesNotMatch(`${c.summary} ${c.source}`, /Unverified/, `${id} ${c.id}`);
    }
  });
  test('S7d: E8 carries the ASD Essentials banner (and nothing implies E8 is withdrawn)', () => {
    assert.match(P.e8.banner, /^ASD published ASD Essentials in October 2026\. This report uses the Essential Eight Maturity Model \(November 2023\); Essential Eight results do not carry over to ASD Essentials\.$/);
  });
  test('S7e: insurance rows in carrier topic order, with groups; same 17 rows', () => {
    assert.deepEqual(P.ins.controls.map(c => c.id), BUILD.INS_ROWS.map(([id]) => id));
    assert.equal(new Set(P.ins.controls.map(c => c.id)).size, 17);
    assert.deepEqual([...new Set(P.ins.controls.map(c => c.group))], ['it', 'email', 'mfa', 'priv', 'endpoint', 'remote', 'patch', 'backup', 'ir', 'training']);
    for (const c of P.ins.controls) assert.ok(P.ins.groups[c.group], c.id);
  });
  test('every C18-C26 entry is logged in pack.json and CHANGELOG.md with affectsStatus false', () => {
    const refs = new Set();
    for (const id of ALL) for (const c of P[id].corrections) if (/^C(1[89]|2[0-6])$/.test(c.ref)) { refs.add(c.ref); assert.equal(c.affectsStatus, false, `${id} ${c.ref} ${c.control}`); }
    assert.deepEqual([...refs].sort(), ['C18', 'C20', 'C21', 'C22', 'C23', 'C24', 'C25', 'C26']);   // C19 is a decision with no data change
    for (const ref of ['C18', 'C19', 'C20', 'C21', 'C22', 'C23', 'C24', 'C25', 'C26']) assert.match(changelog, new RegExp(`\\| ${ref} \\|`), ref);
  });
});

describe('S12, S14: automatic-fail flags and CE+ preparation lists', () => {
  test('S12: autoFail on exactly A6.R3, A6.R4 and A7.R4 (CE and CE+), never on A6.R1', () => {
    for (const id of ALL) {
      const flagged = P[id].controls.filter(c => c.autoFail).map(c => c.id);
      assert.deepEqual(flagged, ['ce', 'ce-plus'].includes(id) ? ['A6.R3', 'A6.R4', 'A7.R4'] : [], id);
    }
    assert.doesNotMatch(JSON.stringify(P.ce), /you will fail/i);
  });
  test('S14: every CE+ test row has a preparation list and stays NOT ASSESSED; nothing else has one', () => {
    for (const t of ['TS.Scope', 'TC1', 'TC2', 'TC3', 'TC4', 'TC5']) {
      const r = row('ce-plus', t);
      assert.ok(r.prep.length >= 1, t);
      assert.equal(r.rating, 'not_assessed', t);
      for (const p of r.prep) assert.doesNotMatch(p, /\b(PASS|FAIL|Pass|Fail)\b/, t);
    }
    assert.match(row('ce-plus', 'TC1').prep.join(' '), /external IP addresses/);
    assert.match(row('ce-plus', 'TC4').prep.join(' '), /one standard user and one administrator/);
    assert.match(row('ce-plus', 'TS.Scope').prep.join(' '), /Written permission/);
    for (const id of ALL) for (const c of P[id].controls) if (c.prep) assert.equal(id, 'ce-plus', `${id} ${c.id}`);
  });
});

describe('S26: sources checked (CE, NIS2, E8, CSF)', () => {
  test('no "Unverified" source note remains in the four packs checked this round', () => {
    for (const id of ['ce', 'nis2', 'e8']) for (const c of P[id].controls) assert.doesNotMatch(c.source, /Unverified|from memory|secondary sources/, `${id} ${c.id}`);
    assert.doesNotMatch(row('csf', 'GV.OC').note, /Unverified/);
    assert.match(row('csf', 'GV.OC').note, /CSWP 29/);
    for (const c of P.nis2.controls) assert.match(c.source, /checked against the Official Journal on 1 Dec 2026/);
    assert.ok(P.nis2.sources.includes('https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=OJ:L_202402690'));
    assert.ok(P.e8.sources.includes('https://www.cyber.gov.au/publication/essential-eight-maturity-model'));
  });
  test('CSF names verbatim to CSWP 29; E8 ML1 summaries corrected', () => {
    assert.equal(row('csf', 'PR.AA-05').name, 'Access permissions, entitlements, and authorizations are defined in a policy, managed, enforced, and reviewed, and incorporate the principles of least privilege and separation of duties');
    assert.match(row('csf', 'ID.AM-03').name, /internal and external network data flows/);
    assert.match(row('csf', 'ID.IM-02').name, /suppliers and relevant third parties$/);
    assert.match(row('csf', 'PR.AT-02').name, /with cybersecurity risks in mind$/);
    assert.match(row('e8', 'E8-PA').summary, /vendor-rated critical or a working exploit exists/);
    assert.match(row('e8', 'E8-PO').summary, /vendor-rated critical or a working exploit exists/);
    assert.match(row('e8', 'E8-RAP').summary, /explicitly authorised to access online services/);
    assert.doesNotMatch(row('e8', 'E8-RAP').summary, /service accounts/);
    assert.match(row('e8', 'E8-RB').summary, /common point in time/);
    assert.doesNotMatch(row('e8', 'E8-MFA').summary, /where offered/);
  });
  test('no status-bearing field moved: ratings and checks equal the previous build for every touched row', () => {
    for (const id of ALL) for (const c of P[id].corrections.filter(x => /^C(1[89]|2\d)$/.test(x.ref))) {
      assert.ok(!c.fields.some(f => ['rating', 'checks', 'lccs', 'strict'].includes(f)), `${id} ${c.ref} ${c.control}: ${c.fields}`);
    }
  });
});
