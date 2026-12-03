// The four-bucket change set (WP8, spec D18, AC-20): what changed between the last issued version and this report.
//
//   real       a check's result changed with the same evidence source (same inspectors) and the same pack version:
//              the client really fixed (or broke) something. "Fail → Pass, same source".
//   coverage   what Liongard can see changed: No evidence ↔ a result (a new or lost inspector), or a result read from
//              a different set of inspectors. "We can now see it" is not "we fixed it".
//   framework  a pack version changed (controls added, removed or re-rated), or a framework was added or dropped.
//   msp        the MSP layer changed: attestations or accepted risks recorded, expired or removed; findings closed.
//
// diff(prev, next) takes two ReportModels (model.js) and reads only their locked layers and MSP findings, so it
// works on a stored issued model (any edition). Pure.

// i18n: the notes are en.json "src.diff.*" (the renderer prints them in the report language through translator.src).
const EN = require('./i18n').EN;
const noEv = c => !c || c.unread || c.status === 'none';
const sameSet = (a, b) => { const x = [...new Set(a || [])].sort(), y = [...new Set(b || [])].sort(); return x.length === y.length && x.every((v, i) => v === y[i]); };
const EVIDENCED = new Set(['pass', 'partial', 'inpart', 'fail', 'risk']);
const markState = c => (!c || !c.mark ? null : c.mark.kind === 'risk' ? (c.mark.expired ? 'risk-expired' : 'risk') : c.mark.superseded ? 'superseded' : c.mark.expired ? 'attested-expired' : 'attested');

function diff(prev, next) {
  const buckets = { real: [], coverage: [], framework: [], msp: [] };
  if (!prev || !next) return { buckets, counts: { real: 0, coverage: 0, framework: 0, msp: 0 } };
  const P = prev.locked, N = next.locked;

  // Checks: real vs coverage changes, once per check (D21), with the controls they touch now.
  const keys = [...new Set([...Object.keys(P.checks), ...Object.keys(N.checks)])].sort();
  for (const k of keys) {
    const a = P.checks[k], b = N.checks[k];
    if (!a || !b) continue;   // a check cited by only one side comes from a framework change (below)
    const from = a.word, to = b.word;
    const entry = { kind: 'check', key: k, name: b.name, from, to, fromStatus: noEv(a) ? 'none' : a.status, toStatus: noEv(b) ? 'none' : b.status, controls: b.controls };
    if (noEv(a) !== noEv(b)) buckets.coverage.push({ ...entry, note: noEv(a) ? EN()('src.diff.canSee') : EN()('src.diff.cannotSee') });
    else if (!noEv(a) && a.status !== b.status) {
      if (sameSet(a.tools, b.tools)) buckets.real.push({ ...entry, note: EN()('src.diff.sameSource') });
      else buckets.coverage.push({ ...entry, note: EN()('src.diff.otherSources') });
    }
  }

  // Frameworks: added, dropped, or a new pack version.
  const pf = new Map(P.frameworks.map(f => [f.id, f])), nf = new Map(N.frameworks.map(f => [f.id, f]));
  for (const [id, f] of nf) {
    const o = pf.get(id);
    if (!o) { buckets.framework.push({ kind: 'framework', key: id, name: f.name, from: null, to: f.version, note: EN()('src.diff.added') }); continue; }
    if (o.version !== f.version) {
      const added = f.controls.filter(k => !o.controls.includes(k)), removed = o.controls.filter(k => !f.controls.includes(k));
      buckets.framework.push({ kind: 'framework', key: id, name: f.name, from: o.version, to: f.version, added, removed, note: EN()('src.diff.newVersion') });
    }
  }
  for (const [id, o] of pf) if (!nf.has(id)) buckets.framework.push({ kind: 'framework', key: id, name: o.name, from: o.version, to: null, note: EN()('src.diff.dropped') });

  // Controls whose status changed through the MSP layer only (an attestation or risk recorded or expired), in a
  // framework whose version did not change. Liongard-driven control changes are already listed under their check.
  for (const [k, b] of Object.entries(N.controls)) {
    const a = P.controls[k];
    if (!a || pf.get(b.packId) && pf.get(b.packId).version !== nf.get(b.packId).version) continue;
    const ma = markState(a), mb = markState(b);
    if (ma === mb) continue;
    const note = {
      attested: EN()('src.diff.attested'), 'attested-expired': EN()('src.diff.attestedExpired'), risk: EN()('src.diff.risk'),
      'risk-expired': EN()('src.diff.riskExpired'), superseded: EN()('src.diff.superseded'),
    }[mb] || (ma === 'risk' ? EN()('src.diff.riskRemoved') : ma ? EN()('src.diff.attestRemoved') : EN()('src.diff.changed'));
    // Only list it when the overlay is what moved (a check-driven change of an evidenced control is already "real").
    if (EVIDENCED.has(a.status) && EVIDENCED.has(b.status) && a.status !== b.status && !['risk', 'risk-expired'].includes(mb) && ma !== 'risk') continue;
    buckets.msp.push({ kind: 'control', key: k, name: b.name, packId: b.packId, from: a.word, to: b.word, note });
  }
  // MSP findings closed since the prior version.
  const pFind = new Map((prev.findings || []).map(f => [f.id, f]));
  for (const f of next.findings || []) {
    const o = pFind.get(f.id);
    if (o && o.status === 'open' && f.status === 'closed') buckets.msp.push({ kind: 'finding', key: f.id, name: f.title, from: 'open', to: 'closed', note: EN()('src.diff.findingClosed') });
  }
  const counts = Object.fromEntries(Object.entries(buckets).map(([k, v]) => [k, v.length]));
  return { buckets, counts };
}

module.exports = { diff };
