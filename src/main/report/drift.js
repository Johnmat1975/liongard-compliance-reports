// Drift report (3 Dec 2026, owner request "what changed since the last report"): two frozen snapshots of one client
// compared check by check, item by item and inspector by inspector, plus (when the two report models are given) the
// control-level change set of the last report's frameworks (diff.js, the same four buckets as "What changed").
//
//   drift(prev, next, { prevModel, nextModel }) → Drift
//     from, to         the two pulls (ISO), days between them
//     checks           only checks that moved, each { key, name, kind, from, to, sameSources, pop, newlyFailing, fixed }
//                      kind: 'worse' | 'better' (same evidence both times: the estate changed)
//                            'seeNow' | 'lostSight' (Liongard can now, or can no longer, see it: coverage, not a fix)
//                            'items' (same result, but different devices or accounts fail now)
//                            'scope' (same result and items, but the number of devices or accounts in scope moved)
//     sources          inspectors { added, removed, worse, better } by launchpoint
//     controls         diff.js change set of the report's frameworks, or null without models
//     counts           totals for the summary
//
// Pure: reads only the two snapshots (and models); never the clock. "Fixed" is only claimed when the check had evidence
// both times: an item that drops off a list because Liongard lost sight of it is coverage, never a fix (GR-3).
const DIFF = require('./diff');

const RANK = { fail: 0, partial: 1, inpart: 1, pass: 2 };
// Fresh and Due are one level: an inspector between scheduled runs flips between them daily (not drift).
const HEALTH = { Failing: 0, Stale: 1, Due: 2, Fresh: 2 };
const noEv = c => !c || c.unread || !(c.status in RANK);
const sameSet = (a, b) => { const x = [...new Set(a || [])].sort(), y = [...new Set(b || [])].sort(); return x.length === y.length && x.every((v, i) => v === y[i]); };
const itemKey = i => `${i.kind || ''}|${String(i.t || '').trim().toLowerCase()}`;
const DAY = 86400000;

function statusOf(c) {
  if (!c) return 'none';
  if (c.unread) return 'none';
  return c.status in RANK ? (c.status === 'inpart' ? 'partial' : c.status) : c.status === 'na' ? 'na' : 'none';
}
const popOf = c => (c && c.pop ? { inScope: c.pop.inScope, evaluated: c.pop.evaluated, passing: c.pop.passing, unit: c.pop.unit || '' } : null);

function checkDrift(a, b) {
  const from = statusOf(a), to = statusOf(b);
  const base = { key: b.key, name: b.name || a.name, from, to, sameSources: sameSet(a.sources && a.sources.tools, b.sources && b.sources.tools),
    tools: (b.sources && b.sources.tools) || [], pop: { from: popOf(a), to: popOf(b) }, newlyFailing: [], fixed: [] };
  const aEv = !noEv(a), bEv = !noEv(b);
  if (aEv !== bEv) return { ...base, kind: aEv ? 'lostSight' : 'seeNow' };
  if (!aEv) return null;   // no evidence either time: nothing to say
  const ai = new Map((a.items || []).map(i => [itemKey(i), i])), bi = new Map((b.items || []).map(i => [itemKey(i), i]));
  base.newlyFailing = [...bi].filter(([k]) => !ai.has(k)).map(([, i]) => ({ kind: i.kind || '', t: i.t || '', d: i.d || '' }));
  base.fixed = [...ai].filter(([k]) => !bi.has(k)).map(([, i]) => ({ kind: i.kind || '', t: i.t || '', d: i.d || '' }));
  if (RANK[to] < RANK[from]) return { ...base, kind: 'worse' };
  if (RANK[to] > RANK[from]) return { ...base, kind: 'better' };
  if (base.newlyFailing.length || base.fixed.length) return { ...base, kind: 'items' };
  const pa = base.pop.from, pb = base.pop.to;
  if (pa && pb && (pa.inScope !== pb.inScope || pa.passing !== pb.passing)) return { ...base, kind: 'scope' };
  return null;
}

function sourceDrift(prev, next) {
  const key = s => String(s.lpId);
  const P = new Map((prev.sources || []).filter(s => s.enabled !== false).map(s => [key(s), s]));
  const N = new Map((next.sources || []).filter(s => s.enabled !== false).map(s => [key(s), s]));
  const row = s => ({ lpId: s.lpId, inspector: s.inspector || '', name: s.name || '', health: s.health || '', ageDays: Number.isFinite(s.ageDays) ? s.ageDays : null });
  const out = { added: [], removed: [], worse: [], better: [] };
  for (const [k, s] of N) if (!P.has(k)) out.added.push(row(s));
  for (const [k, s] of P) if (!N.has(k)) out.removed.push(row(s));
  for (const [k, s] of N) {
    const o = P.get(k);
    if (!o || !(o.health in HEALTH) || !(s.health in HEALTH) || HEALTH[o.health] === HEALTH[s.health]) continue;
    (HEALTH[s.health] < HEALTH[o.health] ? out.worse : out.better).push({ ...row(s), from: o.health });
  }
  for (const l of Object.values(out)) l.sort((x, y) => `${x.inspector} ${x.name}`.localeCompare(`${y.inspector} ${y.name}`));
  return out;
}

const KIND_ORDER = ['worse', 'lostSight', 'items', 'better', 'seeNow', 'scope'];

function drift(prev, next, { prevModel = null, nextModel = null } = {}) {
  if (!prev || !next) throw new Error('Drift needs two snapshots.');
  const P = new Map((prev.checks || []).map(c => [c.key, c]));
  const checks = [];
  for (const b of next.checks || []) {
    const a = P.get(b.key);
    if (!a) continue;
    const d = checkDrift(a, b);
    if (d) checks.push(d);
  }
  checks.sort((x, y) => KIND_ORDER.indexOf(x.kind) - KIND_ORDER.indexOf(y.kind) || String(x.name).localeCompare(String(y.name)));
  const sources = sourceDrift(prev, next);
  const controls = prevModel && nextModel ? DIFF.diff(prevModel, nextModel) : null;
  const n = k => checks.filter(c => c.kind === k).length;
  const counts = {
    worse: n('worse'), better: n('better'), seeNow: n('seeNow'), lostSight: n('lostSight'), items: n('items'), scope: n('scope'),
    newlyFailing: checks.reduce((s, c) => s + c.newlyFailing.length, 0), fixed: checks.reduce((s, c) => s + c.fixed.length, 0),
    sourcesAdded: sources.added.length, sourcesRemoved: sources.removed.length, sourcesWorse: sources.worse.length, sourcesBetter: sources.better.length,
    controls: controls ? controls.counts : null,
  };
  counts.changes = checks.length + sources.added.length + sources.removed.length + sources.worse.length + sources.better.length;
  const t0 = Date.parse(prev.pulledOn), t1 = Date.parse(next.pulledOn);
  return {
    kind: 'lgcr-drift', from: prev.pulledOn, to: next.pulledOn, days: Number.isFinite(t0) && Number.isFinite(t1) ? Math.max(0, Math.round((t1 - t0) / DAY)) : null,
    fromSnapshot: prev.id, toSnapshot: next.id, fromState: prev.state, toState: next.state, checks, sources, controls, counts,
    // The two pulls were scored by different engine versions or thresholds: some moves may come from the scoring.
    engineChanged: JSON.stringify([prev.engine || null, prev.thresholds || null]) !== JSON.stringify([next.engine || null, next.thresholds || null]),
  };
}

module.exports = { drift, checkDrift, sourceDrift, statusOf, KIND_ORDER };
