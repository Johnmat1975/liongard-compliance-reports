// Live should-fix, frameworks package (docs/reviews/2026-12-01-live/product-manager.md L13, L17, and the pack texts
// that still named Ops Portal pages). Synthetic data only: the live profiles are the harness's CFG answers for Dunder,
// Contoso and Astro (.qa/live/run.js), and every live check shape is rebuilt from the Northwind Demo snapshot.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const L = require('../src/main/report/loader');
const R = require('../src/main/report/recommend');
const { rollup, WHY } = require('../src/main/report/rollup');
const BP = require('../scripts/build-packs');
const { NOW, loaded, snap, build, stateOf } = require('./helpers/report-fixture');
const { SCENARIOS, snapshotOf } = require('./helpers/scenarios');
const { boot, viewText, buttonNamed } = require('./helpers/renderer');

const clone = v => JSON.parse(JSON.stringify(v));
const NW = { ID: 9001, Name: 'Northwind Demo' };

// The three live profiles exactly as the live harness answers them (countries required, nothing else assumed).
const PROFILES = {
  dunder: { countries: ['GB'], vertical: 'retail', size: 'medium', cards: 'yes', insurance: 'yes', certifications: ['ce'] },
  contoso: { countries: ['IE', 'GB'], vertical: 'finance', size: 'large', cards: 'no', insurance: 'yes', nis2Entity: 'yes', regulatedFinancial: 'yes' },
  astro: { countries: ['AU'], vertical: 'general', size: 'small', cards: 'no', insurance: 'no', certifications: ['none'] },
};
const rec = p => R.recommend(p, { loaded });
const item = (r, id) => r.items.find(i => i.id === id);
// A spread of profiles for the invariants: the live three, each region, Not-sure answers, and DORA/NIS2 edges.
const SPREAD = [
  ...Object.values(PROFILES), {}, { countries: ['US'], vertical: 'healthcare', size: 'medium' }, { countries: ['ZA'] }, { countries: ['OTHER'] },
  { countries: ['FR'], vertical: 'healthcare', size: 'large', nis2Entity: 'yes', regulatedFinancial: 'no' },
  { countries: ['IE'], vertical: 'finance' }, { countries: ['GB', 'AU'], cards: 'unsure' }, { countries: ['US', 'GB'], vertical: 'finance', insurance: 'yes', certifications: ['soc2'], usFederalSupplier: 'yes' },
];

// ---------- L13 ----------
test('L13 Contoso (IE + GB, regulated financial, NIS2 entity): picks DORA (lead, M10), CE and GDPR 32; CIS is Recommended; NIS2 covered by DORA', () => {
  const r = rec(PROFILES.contoso);
  assert.deepEqual(r.defaults, ['dora', 'ce', 'gdpr32']);
  assert.deepEqual(r.cappedDefaults, [], 'nothing Likely required is pushed out by the 4-framework cap');
  assert.equal(r.primaryBaseline, 'dora', 'M10: DORA leads for a regulated EU financial entity');
  assert.equal(item(r, 'ce').tier, 'baseline', 'M10: the region baseline stays a pre-selected Baseline');
  assert.equal(item(r, 'dora').primary, true);
  const cis = item(r, 'cis-ig1');
  assert.equal(cis.tier, 'recommended');
  assert.equal(cis.secondBaseline, true);
  assert.match(cis.because, /Cyber Essentials v3\.3 is this client’s lead baseline, so this second baseline is recommended rather than pre-selected\./);
  assert.equal(cis.reasonOptional, true);
  const nis2 = item(r, 'nis2');
  assert.equal(nis2.tier, 'notApplicable');
  assert.equal(nis2.because, 'Covered by DORA for this entity (NIS2 Art 4).');
  assert.equal(nis2.coveredBy, 'dora');
  assert.match(nis2.override, /Tick NIS2 to report it as well/);
  assert.equal(nis2.availability, 'ready', 'the MSP can still tick NIS2 (the override)');
  assert.equal(nis2.confirm, null);
  // "Confirm" never follows a Yes: DORA was answered Yes.
  assert.equal(item(r, 'dora').confirm, null);
  assert.match(item(r, 'dora').because, /^You said the client is a regulated financial entity/);
});

test('L13 NIS2 is only covered for a confirmed DORA financial entity; otherwise it stays recommended', () => {
  // A NIS2 entity that is not a financial entity: NIS2 required, named as the MSP's answer, no Confirm.
  const health = rec({ countries: ['FR'], vertical: 'healthcare', size: 'large', nis2Entity: 'yes', regulatedFinancial: 'no' });
  assert.equal(item(health, 'nis2').tier, 'required');
  assert.equal(item(health, 'nis2').coveredBy, null);
  assert.match(item(health, 'nis2').because, /^You said the client is an essential or important entity under NIS2/);
  assert.equal(item(health, 'nis2').confirm, null);
  // Finance sector, but "regulated financial entity" not answered: DORA is likely, but not confirmed, so NIS2 stays.
  const unsure = rec({ countries: ['IE'], vertical: 'finance', size: 'large', nis2Entity: 'yes', regulatedFinancial: 'unsure' });
  assert.equal(item(unsure, 'dora').tier, 'required');
  assert.equal(item(unsure, 'nis2').tier, 'required');
  assert.equal(item(unsure, 'nis2').coveredBy, null);
  // Regulated financial outside the EU: no DORA, so nothing covers NIS2 (and NIS2 doesn't apply anyway).
  assert.equal(item(rec({ countries: ['GB'], regulatedFinancial: 'yes', nis2Entity: 'yes' }), 'nis2').coveredBy, null);
});

test('L13 default picks: the lead baseline, then Likely required, then further baselines, at most 4', () => {
  assert.deepEqual(rec(PROFILES.dunder).defaults, ['ce', 'pci', 'gdpr32']);
  assert.deepEqual(rec(PROFILES.astro).defaults, ['e8']);
  // US healthcare: CIS leads, HIPAA (Likely required) before the CSF baseline offered alongside.
  assert.deepEqual(rec({ countries: ['US'], vertical: 'healthcare', size: 'medium' }).defaults, ['cis-ig1', 'hipaa', 'csf']);
  // More than 4: the cap drops the further baseline first, never a Likely required one ahead of it.
  const many = rec({ countries: ['US'], vertical: 'healthcare', size: 'medium', cards: 'yes', regulatedFinancial: 'no' });
  assert.deepEqual(many.defaults, ['cis-ig1', 'pci', 'hipaa', 'csf']);
  for (const p of SPREAD) {
    const r = rec(p);
    assert.ok(r.defaults.length >= 1 && r.defaults.length <= R.MAX_FRAMEWORKS, JSON.stringify(p));
    const lead = r.items.find(i => i.primary && i.pack);
    if (lead) assert.equal(r.defaults[0], lead.pack.id, `${JSON.stringify(p)}: the lead baseline is first`);
    // At most one non-alongside Baseline: any other is Recommended.
    assert.ok(r.tiers.baseline.filter(i => !i.alongside).length <= 1, JSON.stringify(p));
    for (const id of r.defaults) assert.equal(item(r, r.items.find(i => i.pack && i.pack.id === id).id).availability, 'ready');
  }
});

test('L13 "Confirm" appears only on Possibly applies, and every Possibly-applies reason is a conditional', () => {
  let possible = 0;
  for (const p of SPREAD) {
    const r = rec(p);
    for (const i of r.items) {
      if (i.tier === 'possible') {
        possible += 1;
        assert.match(i.because, /^Possibly applies: If /, `${JSON.stringify(p)} ${i.id}`);
        assert.match(i.confirm, /^Confirm: /, `${JSON.stringify(p)} ${i.id}`);
      } else assert.equal(i.confirm, null, `${JSON.stringify(p)} ${i.id} (${i.tier}) has no Confirm`);
    }
  }
  assert.ok(possible > 5);
  // Live Dunder, Contoso and Astro: "supplies the US federal government" was never answered, so it is never a fact.
  for (const [name, p] of Object.entries(PROFILES)) {
    for (const id of ['csf', 'cmmc-l1']) {
      const i = item(rec(p), id);
      if (i && i.tier === 'possible') assert.match(i.because, /^Possibly applies: If the client supplies the US federal government/, `${name} ${id}`);
    }
  }
  // Every rule carries its conditional wording.
  for (const rule of loaded.recommend.rules) assert.match(rule.possibly || '', /^If /, `${rule.framework}: ${rule.because}`);
});

test('L13 S4 (Contoso): CE, DORA and GDPR 32 ticked; CIS optional; NIS2 covered; left-out Recommended print neutrally', async () => {
  const b = await boot({ settings: { env: NW } });
  b.lgcr.profile.recommend = async p => clone(require('../src/main/ipc/profile').handlers.recommend({ ...p, profile: PROFILES.contoso }, b.ctx));
  await b.App.go('frameworks'); await b.settle(10);
  const text = viewText(b.doc);
  const box = id => b.doc.getElementById(`fw-${id}`);
  for (const id of ['ce', 'dora', 'gdpr32']) assert.equal(box(id).checked, true, `${id} pre-selected`);
  for (const id of ['cis-ig1', 'nis2', 'ce-plus', 'iso', 'ins']) assert.equal(box(id).checked, false, `${id} not pre-selected`);
  assert.doesNotMatch(text, /also fits? this client/, 'no Likely required framework is pushed out');
  assert.match(text, /Not pre-selected: Covered by DORA for this entity \(NIS2 Art 4\)\./);
  assert.match(text, /Tick NIS2 to report it as well/);
  // No Confirm after a Yes: the only Confirm lines are under Possibly applies.
  for (const el of b.doc.querySelectorAll('.app-fw-confirm')) assert.equal(el.closest('li').dataset.tier, 'possible');
  assert.match(text, /Possibly: If the client supplies the US federal government/);
  assert.match(text, /Why leave CIS Controls v8\.1 \(IG1\) out\? \(optional: prints in the client’s report\)/);
  assert.match(text, /If you leave this empty, the report lists it as: “Also relevant, available on request\.”/);
  // Continue with no clicks: valid; Recommended ones left out go to main with the neutral line and the flag.
  buttonNamed(b.doc, /^Continue to evidence$/).click(); await b.settle(10);
  assert.equal(b.App.currentScreen(), 'collect');
  const w = clone(b.App.wizardFor(9001));
  assert.deepEqual(w.frameworks, ['dora', 'ce', 'gdpr32']);
  assert.equal(w.primary, 'dora');
  assert.ok(!w.recommended.includes('nis2'), 'NIS2 is not recommended, so it is never "left out"');
  for (const id of ['cis-ig1', 'ce-plus', 'iso', 'ins']) {
    assert.equal(w.reasons[id], 'Also relevant, available on request.', id);
    assert.ok(w.alsoRelevant.includes(id), `${id} flagged for neutral printing`);
  }
  b.close();
});

test('L13 S4: ticking NIS2 (the override) is accepted; a typed reason replaces the neutral line and clears the flag', async () => {
  const b = await boot({ settings: { env: NW } });
  b.lgcr.profile.recommend = async p => clone(require('../src/main/ipc/profile').handlers.recommend({ ...p, profile: PROFILES.contoso }, b.ctx));
  await b.App.go('frameworks'); await b.settle(10);
  const nis2 = b.doc.getElementById('fw-nis2');
  nis2.checked = true; nis2.dispatchEvent(new b.w.Event('change'));
  const t = b.doc.getElementById('fw-ins-r');
  t.value = 'The client\'s broker runs its own questionnaire'; t.dispatchEvent(new b.w.Event('input'));
  buttonNamed(b.doc, /^Continue to evidence$/).click(); await b.settle(10);
  assert.equal(b.App.currentScreen(), 'collect');
  const w = clone(b.App.wizardFor(9001));
  assert.deepEqual(w.frameworks, ['dora', 'ce', 'gdpr32', 'nis2']);
  assert.equal(w.reasons.ins, 'The client\'s broker runs its own questionnaire');
  assert.ok(!w.alsoRelevant.includes('ins'));
  b.close();
});

// ---------- L17 ----------
const shaped = edit => { const s = clone(snap('northwind')); edit(s, key => s.checks.find(c => c.key === key)); return s; };
const ctl = (r, pack, id) => r.frameworks.find(f => f.id === pack).controls.find(c => c.id === id);
const row = (pack, id) => loaded.packs[pack].controls.find(c => c.id === id);

test('L17 patch: a FAIL with no age signal is IN PART "updates waiting; age and severity unknown" (Dunder CE A6.R3, Astro E8-PO, PCI 6.3.3)', () => {
  // Dunder: 3 of 10 checked pass (13 in scope). Astro: 0 of 1 (15 in scope).
  for (const [name, pop] of [['dunder', { inScope: 13, evaluated: 10, passing: 3, unit: 'managed endpoints' }], ['astro', { inScope: 15, evaluated: 1, passing: 0, unit: 'managed endpoints' }]]) {
    const s = shaped((x, k) => { Object.assign(k('patch'), { status: 'fail' }); k('patch').pop = pop; Object.assign(k('os'), { status: 'pass' }); k('os').pop = { inScope: 10, evaluated: 10, passing: 10, unit: 'endpoints' }; });   // os passing, so E8-PO rests on patch
    const r = rollup(s, loaded);
    const patch = r.checks.find(c => c.key === 'patch');
    assert.equal(patch.status, 'partial', name);
    assert.equal(patch.was, 'fail', name);
    assert.equal(patch.patchCap, true, name);
    assert.ok(patch.reasons.includes(WHY.patchAge), name);
    for (const [pack, id] of [['ce', 'A6.R3'], ['e8', 'E8-PO'], ['pci', '6.3.3'], ['cis-ig1', '7.3']]) {
      const c = ctl(r, pack, id);
      assert.notEqual(c.status, 'fail', `${name} ${pack} ${id}`);
      assert.notEqual(c.status, 'pass', `${name} ${pack} ${id}: never a pass`);
      assert.ok(c.reasons.includes(WHY.patchAge), `${name} ${pack} ${id} carries the reason`);
    }
    // The printed check: IN PART, with the reason, both editions.
    for (const edition of ['client', 'technical']) {
      const m = build(stateOf({ edition, frameworks: ['ce', 'pci'] }), { snapshot: s });
      assert.equal(m.locked.checks.patch.word, 'IN PART', `${name} ${edition}`);
    }
  }
});

test('L17 patch: an age signal past the window keeps the FAIL; a partial patch gets the reason; a pass and NO EVIDENCE are untouched', () => {
  const breach = shaped((x, k) => { Object.assign(k('patch'), { status: 'fail' }); k('patch').pop = { inScope: 10, evaluated: 10, passing: 3, unit: 'managed endpoints', pastWindow: 2 }; });
  assert.equal(rollup(breach, loaded).checks.find(c => c.key === 'patch').status, 'fail');
  assert.equal(ctl(rollup(breach, loaded), 'ce', 'A6.R3').status, 'fail');
  const part = shaped((x, k) => { Object.assign(k('patch'), { status: 'partial' }); k('patch').pop = { inScope: 10, evaluated: 10, passing: 8, unit: 'managed endpoints' }; });
  const p = rollup(part, loaded).checks.find(c => c.key === 'patch');
  assert.equal(p.status, 'partial');
  assert.ok(p.reasons.includes(WHY.patchAge));
  assert.equal(p.patchCap, undefined, 'only a FAIL is capped');
  for (const name of SCENARIOS) {
    const s = snapshotOf(name, { now: NOW, loaded });
    const before = s.checks.find(c => c.key === 'patch');
    const after = rollup(s, loaded).checks.find(c => c.key === 'patch');
    if (!before || before.status === 'fail') continue;
    if (after.status === 'pass' || after.status === 'none') assert.ok(!after.reasons.includes(WHY.patchAge), `${name}: no reason on ${after.status}`);
    if (before.status === 'pass') assert.notEqual(after.status, 'fail', `${name}: R5 never lowers a pass`);
  }
  // The gate is a switch (parity: off, the engine's FAIL stands).
  const off = shaped((x, k) => { Object.assign(k('patch'), { status: 'fail' }); k('patch').pop = { inScope: 10, evaluated: 10, passing: 3, unit: 'managed endpoints' }; });
  assert.equal(rollup(off, loaded, { gates: { patchAge: false } }).checks.find(c => c.key === 'patch').status, 'fail');
});

test('L17 boundary: firewall subscription and warranty findings no longer fail CE A4.R1, PCI 1 or PCI 1.2.1 (Dunder 1 of 4)', () => {
  // Dunder: 1 of 4 firewalls with no critical findings (subscription, warranty, HA); host firewall passing.
  const s = shaped((x, k) => {
    Object.assign(k('boundary'), { status: 'fail' }); k('boundary').pop = { inScope: 4, evaluated: 4, passing: 1, unit: 'firewalls' };
    Object.assign(k('hostFw'), { status: 'pass' }); k('hostFw').pop = { inScope: 10, evaluated: 10, passing: 10, unit: 'managed endpoints' };
  });
  const r = rollup(s, loaded);
  for (const pack of ['ce', 'ce-plus']) {
    assert.deepEqual(row(pack, 'A4.R1').checks, ['hostFw'], pack);
    assert.notEqual(ctl(r, pack, 'A4.R1').status, 'fail', `${pack} A4.R1`);
    assert.ok(!ctl(r, pack, 'A4.R1').checks.includes('boundary'));
  }
  assert.deepEqual(row('pci', '1').checks, ['hostFw']);
  assert.notEqual(ctl(r, 'pci', '1').status, 'fail');
  assert.equal(row('pci', '1.2.1').rating, 'attest');
  assert.deepEqual(row('pci', '1.2.1').checks, []);
  assert.equal(ctl(r, 'pci', '1.2.1').status, 'awaiting', 'the client confirms rule-set standards');
  // Firmware's home keeps the boundary evidence (until the engine splits it) and records the firmware checks to come.
  assert.equal(ctl(r, 'cis-ig1', '12.1').status, 'fail');
  assert.ok(row('cis-ig1', '12.1').proposedChecks.includes('fwFirmwareSupport'));
  assert.ok(row('ce', 'A6.R1').proposedChecks.includes('fwFirmwareSupport'));
  assert.ok(row('pci', '6.3.3').proposedChecks.includes('fwFirmwareCurrent'));
  assert.ok(row('ce', 'A4.R1').proposedChecks.includes('boundaryPresent'));
  // No CE row is failed by the boundary check any more.
  for (const c of loaded.packs.ce.controls) assert.ok(!(c.checks || []).includes('boundary'), `ce ${c.id}`);
});

test('L17 assets: unmanaged devices fail CIS 1.2 only; CIS 1.1, PCI 12.5.1 and PCI 12 no longer FAIL; CE A2/A8 show them as context', () => {
  // Dunder: 13 of 40 endpoints seen are managed.
  const s = shaped((x, k) => { Object.assign(k('assets'), { status: 'fail' }); k('assets').pop = { inScope: 40, evaluated: 40, passing: 13, unit: 'endpoints seen' }; });
  const r = rollup(s, loaded);
  assert.deepEqual(row('cis-ig1', '1.2').checks, ['assets']);
  assert.equal(ctl(r, 'cis-ig1', '1.2').status, 'fail');
  for (const [pack, id] of [['cis-ig1', '1.1'], ['pci', '12.5.1']]) {
    assert.equal(row(pack, id).rating, 'attest', `${pack} ${id}`);
    assert.equal(ctl(r, pack, id).status, 'awaiting', `${pack} ${id}: the client confirms the inventory`);
  }
  assert.deepEqual(row('pci', '12').checks, ['training']);
  assert.notEqual(ctl(r, 'pci', '12').status, 'fail');
  // Context, never scored: A2.R1 is client-confirmed with assets as supporting evidence; A8.R1 lists assets as context.
  assert.equal(row('ce', 'A2.R1').rating, 'attest');
  assert.deepEqual(row('ce', 'A2.R1').checks, ['assets']);
  for (const pack of ['ce', 'ce-plus']) {
    assert.deepEqual(row(pack, 'A8.R1').context, ['assets'], pack);
    assert.deepEqual(row(pack, 'A8.R1').checks, ['malware'], `${pack}: context is not scored`);
    assert.match(row(pack, 'A8.R1').gap, /endpoints seen with no management/);
  }
  // Every context key is a citable check.
  for (const p of Object.values(loaded.packs)) for (const c of p.controls) for (const k of c.context || []) assert.ok(loaded.commonIndex.checkKeys.has(k), `${p.id} ${c.id} ${k}`);
});

test('L17: every live remap is logged in pack.json corrections and CHANGELOG.md', () => {
  const changelog = fs.readFileSync(path.join(L.PACKS_DIR, 'CHANGELOG.md'), 'utf8');
  for (const [pack, id, ref] of [['ce', 'A4.R1', 'C13'], ['pci', '1', 'C13'], ['pci', '1.2.1', 'C13'], ['cis-ig1', '1.1', 'C16'], ['pci', '12.5.1', 'C16'], ['pci', '12', 'C16']]) {
    assert.ok(loaded.packs[pack].corrections.some(c => c.ref === ref && c.control === id && c.affectsStatus === true), `${ref} ${pack} ${id}`);
  }
  for (const ref of ['C13', 'C14', 'C15', 'C16', 'C17', 'R5']) assert.match(changelog, new RegExp(`\\b${ref}\\b`), ref);
  assert.equal(BP.run({ check: true }).length, 0, 'the committed packs match a fresh build');
});

// ---------- Pack texts naming Ops Portal pages (L9, pack side) ----------
test('L9 packs: no shipped pack text names an Ops Portal page; the build lint rejects one', () => {
  const fields = ['name', 'summary', 'tested', 'gap', 'note'];
  for (const p of Object.values(loaded.packs)) {
    for (const c of p.controls) for (const f of fields) assert.doesNotMatch(String(c[f] || ''), BP.OPS_PAGE_NAMES, `${p.id} ${c.id} ${f}`);
    for (const f of ['name', 'note', 'scope', 'lead', 'banner', 'unit']) assert.doesNotMatch(String(p[f] || ''), BP.OPS_PAGE_NAMES, `${p.id} ${f}`);
  }
  // The rewrites keep the meaning: the admin-MFA row and POPIA s17.
  assert.match(row('ce', 'A7.R4').tested, /MFA reported in every system it exists in\. MFA here is registration/);
  assert.match(row('popia', 's17').gap, /Liongard's list of connected systems shows systems that may process personal information/);
  const bad = { pack: { id: 'x', name: 'X' }, controls: [{ id: 'r1', tested: 'See Identity & access for the list.' }] };
  assert.ok(BP.lintPack(bad).length > 0);
  // Same page list as the report's print-time scrub.
  assert.equal(BP.OPS_PAGE_NAMES.source, require('../src/main/report/editions').OPS_PAGES.source);
});
