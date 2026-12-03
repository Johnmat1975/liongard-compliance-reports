// WP8: editions (spec D11, GR-11, AC-21 at model level). Redaction is done on the model: the client edition holds no
// person, account, device, host, domain or launchpoint name; the technical appendix holds them, with a warning.
const test = require('node:test');
const assert = require('node:assert/strict');
const EDITIONS = require('../src/main/report/editions');
const { stateOf, build, snap } = require('./helpers/report-fixture');

const CLIENT = 'Northwind Demo';
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const DOMAIN = /\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|co\.uk|io|local)\b/gi;

// Every synthetic name in a snapshot: item names, launchpoint/source names, emails and domains in any detail text.
function namesIn(s) {
  const inspectorTypes = new Set(s.sources.map(x => x.inspector));
  const out = new Set();
  for (const c of s.checks) {
    for (const i of c.items) {
      out.add(i.t);
      for (const m of String(i.d || '').match(EMAIL) || []) out.add(m);
    }
    for (const m of String(c.evidence || '').match(DOMAIN) || []) out.add(m);
  }
  for (const x of s.sources) { out.add(x.name); for (const m of String(x.name).match(DOMAIN) || []) out.add(m); }
  return [...out].filter(n => n && n.length >= 4 && n !== CLIENT && !inspectorTypes.has(n));
}

test('AC-21 (model): the client edition contains zero synthetic names, emails, hostnames or domains', () => {
  for (const scenario of ['northwind', 'mfa-46-of-47', 'part-error', 'truncated']) {
    const s = snap(scenario);
    const names = namesIn(s);
    assert.ok(names.length > 10, `${scenario}: the fixture has names to find`);
    const dump = JSON.stringify(build(stateOf({ frameworks: ['ce', 'gdpr32', 'cis-ig1', 'iso'] }), { scenario }));
    const hits = names.filter(n => dump.includes(n));
    assert.deepEqual(hits, [], `${scenario}: names in the client edition`);
    assert.deepEqual(dump.match(EMAIL) || [], [], `${scenario}: emails`);
  }
});

test('client edition: count-only evidence and fix lines, sources per inspector type, no Appendix C', () => {
  const m = build(stateOf());
  assert.equal(m.meta.edition, 'client');
  assert.equal(m.detail, undefined);
  assert.equal(m.sections.some(s => s.id === 'appendix-technical'), false);
  const mfa = m.locked.checks.mfa;
  assert.equal(mfa.items, null);
  assert.equal(mfa.evidence, `${mfa.pop.passing} of ${mfa.pop.evaluated} ${mfa.pop.unit} meet this check.`);
  assert.equal(mfa.fix, EDITIONS.FIX.mfa);
  // Live fix L4: the client edition's Appendix A carries no per-inspector rows (evidence date and systems by area only).
  assert.equal(m.locked.sources.kind, 'areas');
  assert.deepEqual(m.locked.sources.rows, []);
  assert.equal(m.meta.names, null);
});

test('technical appendix: names kept, capped at 200 per check with "+N more", and the warning names the counts', () => {
  const s = JSON.parse(JSON.stringify(snap('northwind')));
  const assets = s.checks.find(c => c.key === 'assets');
  assets.items = Array.from({ length: 250 }, (_, i) => ({ kind: 'Device', t: `PC-SYNTH-${String(i).padStart(3, '0')}`, d: 'Seen by discovery only' }));
  const m = build(stateOf({ edition: 'technical' }), { snapshot: s });
  assert.equal(m.meta.edition, 'technical');
  assert.equal(m.locked.checks.assets.items.length, EDITIONS.ITEM_CAP);
  assert.equal(m.locked.checks.assets.more, 50);
  assert.match(m.meta.names.warning, new RegExp(`^This file names \\d+ (people|person) and \\d+ devices? at ${CLIENT}\\.$`));
  assert.ok(m.meta.names.devices >= 250);
  const appC = m.sections.find(x => x.id === 'appendix-technical');
  assert.equal(appC.on, true);
  assert.equal(appC.warning, m.meta.names.warning);
  assert.equal(m.locked.sources.kind, 'named');
  const dump = JSON.stringify(m);
  const names = namesIn(snap('northwind'));
  assert.ok(names.filter(n => dump.includes(n)).length > names.length / 2, 'the technical edition names people and devices');
});

test('editions.apply never mutates its input and refuses an unknown edition', () => {
  const full = build(stateOf({ edition: 'technical' }));
  const before = JSON.stringify(full);
  EDITIONS.apply({ ...full, detail: { checks: {}, sources: [], partErrors: {} } }, 'client');
  assert.equal(JSON.stringify(full), before);
  assert.throws(() => EDITIONS.apply(full, 'public'), /Unknown edition/);
});
