// New content packs (WP7, spec D6): GDPR / UK GDPR Article 32 (`gdpr32`) and the Cyber Essentials Plus mode
// (`ce-plus`). Checks the content rules the spec sets for every new row (source URL, rating, tested, gap; LCCs only),
// the honesty rules (attest rows can never pass; CE+ assessor tests are always Not assessed), that CE+ is exactly
// the CE rows plus the test cases, that the row-by-row source check is recorded in CHANGELOG.md, and the
// recommender goldens for UK and EU profiles.
const assert = require('node:assert/strict');
const { describe, test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const L = require('../src/main/report/loader');
const R = require('../src/main/report/recommend');
const { EXTERNAL_HOSTS } = require('../src/main/ipc/validate');

const loaded = L.loadPacks();
const gdpr = loaded.packs.gdpr32;
const cePlus = loaded.packs['ce-plus'];
const idx = loaded.commonIndex;
const kindOf = id => idx.byId.get(id).kind;
const CHANGELOG = fs.readFileSync(path.join(L.PACKS_DIR, 'CHANGELOG.md'), 'utf8');
const ALL_CAPS = ['identity', 'email', 'security', 'management', 'backup', 'network', 'monitoring', 'servers', 'cloud', 'awareness'];
const cover = (pack, caps) => R.coveragePreview(pack, caps, { commonIndex: idx, settings: loaded.recommend.coverage });
const URL_RE = /https:\/\/[^\s)"]+/;

describe('WP7 packs: both load and follow the new-row rules', () => {
  test('gdpr32 and ce-plus are ready, with no load errors', () => {
    assert.deepEqual(loaded.errors, []);
    assert.deepEqual(loaded.unavailable, []);
    assert.equal(L.availability(loaded, 'gdpr32'), 'ready');
    assert.equal(L.availability(loaded, 'ce-plus'), 'ready');
  });

  test('every new row has id, name, summary, rating, lccs (never raw checks), tested, gap and a source URL', () => {
    const rows = [...gdpr.controls, ...cePlus.controls.slice(loaded.packs.ce.controls.length)];
    for (const c of rows) {
      for (const f of ['id', 'name', 'summary', 'rating', 'tested', 'gap', 'source']) assert.ok(typeof c[f] === 'string' && c[f].trim().length, `${c.id} has ${f}`);
      assert.ok(Array.isArray(c.lccs), `${c.id} cites lccs`);
      assert.equal(c.checks, undefined, `${c.id}: new packs cite common controls, not check keys`);
      assert.match(c.source, URL_RE, `${c.id} cites a source URL`);
      for (const u of c.source.match(new RegExp(URL_RE, 'g'))) assert.ok(EXTERNAL_HOSTS.has(new URL(u).host), `${c.id}: ${u} is on an allow-listed official host`);
    }
    for (const p of [gdpr, cePlus]) for (const u of p.sources) assert.ok(EXTERNAL_HOSTS.has(new URL(u).host), `${p.id}: ${u}`);
  });

  test('both packs carry version, effective and reviewBy (six-monthly review) and the report clock decides "due"', () => {
    for (const p of [gdpr, cePlus]) {
      assert.equal(p.reviewBy, '2027-06-01');
      assert.equal(L.dueForReview(p, '2027-05-31T12:00:00Z'), false);
      assert.equal(L.dueForReview(p, '2027-06-02T00:00:00Z'), true);
    }
  });
});

describe('WP7 gdpr32: GDPR / UK GDPR Article 32', () => {
  test('the eight provisions, rated 0 full, 3 partial, 5 attest', () => {
    assert.deepEqual(gdpr.controls.map(c => c.id), ['32(1)(a)', '32(1)(b)', '32(1)(c)', '32(1)(d)', '32(2)', '32(4)', '33', '34']);
    const by = r => gdpr.controls.filter(c => c.rating === r).map(c => c.id);
    assert.deepEqual(by('full'), []);
    assert.deepEqual(by('partial'), ['32(1)(a)', '32(1)(b)', '32(1)(c)']);
    assert.equal(by('attest').length, 5);
    assert.deepEqual(gdpr.regions, ['UK', 'EU']);
    assert.deepEqual(gdpr.strict, [], 'Article 32 is risk-based: no STRICT "all" checks');
  });

  test('partial rows cite only technical LCCs; attest rows cite only governance LCCs, so a statement is never a technical pass', () => {
    for (const c of gdpr.controls) {
      assert.ok(c.lccs.length, `${c.id} cites at least one common control`);
      const want = c.rating === 'partial' ? 'technical' : 'governance';
      for (const l of c.lccs) assert.equal(kindOf(l), want, `${c.id} cites ${l}`);
    }
    assert.deepEqual(gdpr.controls.find(c => c.id === '32(1)(a)').lccs, ['LCC-EP-07']);
    assert.deepEqual(gdpr.controls.find(c => c.id === '32(1)(c)').lccs, ['LCC-BK-01']);
  });

  test('governance cross-walks point at rows in the pack and match the rows’ own GV citations', () => {
    for (const g of gdpr.governance) {
      assert.equal(g.origin, 'crosswalk');
      for (const ref of g.refs) {
        const row = gdpr.controls.find(c => c.id === ref);
        assert.ok(row, `${g.lcc} → ${ref}`);
        if (row.rating === 'attest') assert.ok(row.lccs.includes(g.lcc), `${ref} cites ${g.lcc}`);
      }
    }
  });

  test('UK and EU wording differences are named where they exist (32(4) law, Article 33 regulator)', () => {
    assert.match(gdpr.controls.find(c => c.id === '32(4)').gap, /Union or Member State law.*domestic law/);
    assert.match(gdpr.controls.find(c => c.id === '33').gap, /the Commission/);
    assert.match(gdpr.scope, /Article 32\(3\)/);
  });

  test('coverage preview: N counts only the partial rows whose source the client has', () => {
    assert.equal(cover(gdpr, []).n, 0);
    assert.equal(cover(gdpr, ['management']).n, 2);              // 32(1)(a) encryption, 32(1)(b) OS and patches
    assert.equal(cover(gdpr, ['backup']).n, 1);                  // 32(1)(c)
    const all = cover(gdpr, ALL_CAPS);
    assert.equal(all.n, 3);
    assert.equal(all.full, 0);
    assert.equal(all.text, "Liongard can evidence 3 of 8 provisions for this client's stack");
    assert.equal(cover(gdpr, null).text, 'Liongard can evidence at most 3 of 8 provisions, depending on this client\'s stack');
  });
});

describe('WP7 ce-plus: Cyber Essentials Plus mode', () => {
  const ce = loaded.packs.ce;
  const tests = cePlus.controls.slice(ce.controls.length);

  test('is an overlay of CE: the 37 CE rows unchanged and in order, the same STRICT checks and scope cross-walk', () => {
    assert.deepEqual(cePlus.mode, { of: 'ce' });
    assert.equal(ce.controls.length, 37);
    assert.deepEqual(cePlus.controls.slice(0, 37), ce.controls, 'CE+ rows drifted from packs/ce/controls.json: re-copy them');
    assert.deepEqual(cePlus.strict, ce.strict);
    assert.deepEqual(cePlus.governance, ce.governance);
    assert.equal(cePlus.effective, ce.effective);
    assert.ok(cePlus.scope.startsWith(ce.scope));
    assert.match(cePlus.scope, /The CE\+ technical audit tests are carried out by the Certification Body\./);
  });

  test('adds the CE+ test cases, every one Not assessed and performed by the Certification Body', () => {
    assert.deepEqual(tests.map(c => c.id), ['TS.Scope', 'TC1', 'TC2', 'TC3', 'TC4', 'TC5']);
    for (const c of tests) {
      assert.equal(c.rating, 'not_assessed', c.id);
      assert.equal(c.assessorTest, true, c.id);
      assert.deepEqual(c.lccs, [], `${c.id}: no Liongard evidence can stand in for the assessor's test`);
      assert.match(c.tested, /^Not tested by Liongard: the Certification Body tests this\./);
      assert.equal(c.group, 'TS');
      assert.match(c.source, /Cyber Essentials Plus Test Specification v3\.2/);
    }
    assert.ok(cePlus.groups.TS);
    assert.equal(cePlus.controls.filter(c => c.assessorTest).length, 6);
  });

  test('coverage: the test cases add to M but never to N', () => {
    const a = cover(ce, ALL_CAPS), b = cover(cePlus, ALL_CAPS);
    assert.equal(b.n, a.n);
    assert.equal(b.m, a.m + 6);
  });

  test('is Unavailable whenever its CE base is (never half-loaded)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lgcr-wp7-'));
    fs.cpSync(L.PACKS_DIR, dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'ce/controls.json'), '{ nope');
    const r = L.loadPacks({ dir });
    assert.equal(L.availability(r, 'ce'), 'unavailable');
    assert.equal(L.availability(r, 'ce-plus'), 'unavailable');
    assert.match(r.unavailable.find(u => u.id === 'ce-plus').errors[0], /base pack ce/);
    assert.equal(L.availability(r, 'gdpr32'), 'ready');
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('WP7 source check: recorded row by row in CHANGELOG.md (D6 gate)', () => {
  test('every gdpr32 and ce-plus row has a Verified or Unverified line; Unverified rows are rated attest', () => {
    const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    for (const p of [gdpr, cePlus]) for (const c of p.controls) {
      const m = CHANGELOG.match(new RegExp(`^\\| ${esc(p.id)} \\| ${esc(c.id)} \\| (Verified|Unverified) \\|`, 'm'));
      assert.ok(m, `${p.id} ${c.id} has a source-check line in CHANGELOG.md`);
      if (m[1] === 'Unverified') assert.ok(['attest', 'not_assessed'].includes(c.rating), `${p.id} ${c.id}: unverified rows can't be rated ${c.rating}`);
    }
  });
});

describe('WP7 recommender goldens (UK and EU)', () => {
  const BASE = { countries: ['GB'], vertical: 'general', size: 'small', cards: 'no', insurance: 'no', certifications: ['none'],
    nis2Entity: 'no', regulatedFinancial: 'no', publicSectorSupplier: 'no', usFederalSupplier: 'no' };
  const rec = p => R.recommend({ ...BASE, ...p }, { loaded, capabilities: ['identity', 'management', 'backup'] });
  const item = (r, id) => r.items.find(i => i.id === id);

  test('UK general SMB: CE baseline, GDPR 32 required and ready with its coverage; CE+ not indicated', () => {
    const r = rec({});
    assert.equal(r.primaryBaseline, 'ce');
    const g = item(r, 'gdpr32');
    assert.equal(g.tier, 'required');
    assert.equal(g.because, 'Processes personal data in the UK or EU: Article 32 (security of processing) applies.');
    assert.equal(g.availability, 'ready');
    assert.equal(g.pack.id, 'gdpr32');
    assert.equal(g.coverage.text, "Liongard can evidence 3 of 8 provisions for this client's stack");
    assert.equal(item(r, 'ce-plus').tier, 'notApplicable');
  });

  test('UK legal, UK public-sector supplier and a CE+ target recommend CE+, ready', () => {
    for (const p of [{ vertical: 'legal' }, { publicSectorSupplier: 'yes' }, { certifications: ['ce-plus'] }]) {
      const i = item(rec(p), 'ce-plus');
      assert.equal(i.tier, 'recommended', JSON.stringify(p));
      assert.equal(i.availability, 'ready');
      assert.match(i.coverage.text, /of 43 requirements and CE\+ test cases/);
    }
  });

  test('UK healthcare: CE baseline plus GDPR 32 required', () => {
    const r = rec({ vertical: 'healthcare' });
    assert.equal(r.primaryBaseline, 'ce');
    assert.equal(item(r, 'gdpr32').tier, 'required');
  });

  test('Ireland and Germany: CIS baseline, GDPR 32 required; CE and CE+ not applicable', () => {
    for (const c of ['IE', 'DE']) {
      const r = rec({ countries: [c] });
      assert.equal(r.primaryBaseline, 'cis-ig1');
      assert.equal(item(r, 'gdpr32').tier, 'required', c);
      assert.equal(item(r, 'ce-plus').tier, 'notApplicable', c);
    }
    const retail = rec({ countries: ['DE'], vertical: 'retail', cards: 'yes' });
    assert.equal(item(retail, 'pci').tier, 'required');
    assert.equal(item(retail, 'gdpr32').tier, 'required');
  });

  test('outside the UK and EU GDPR 32 is not applicable; with countries "Not sure" it is Possibly applies', () => {
    assert.equal(item(rec({ countries: ['US'] }), 'gdpr32').tier, 'notApplicable');
    const unsure = R.recommend({ countries: 'unsure' }, { loaded });
    assert.equal(item(unsure, 'gdpr32').tier, 'possible');
    assert.match(item(unsure, 'gdpr32').confirm, /^Confirm: /);
  });
});
