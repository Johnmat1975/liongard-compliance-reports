// Report layout (must-fix one-report-per-framework, 2 Dec 2026 review; notes docs/build/mf-one-report-per-framework.md).
//
// One draft per client run. With 2 or more frameworks the draft's `layout` says how it is exported:
//   'perFramework' (the default)  one complete report per framework, all built from the SAME snapshot, register and MSP
//                                 layer: own cover, coverage, scorecard, findings, outside-view list, requests, control
//                                 results, appendices, disclaimers, method, snapshot ID, sign-off. Each report ID is the
//                                 draft's ID with the framework's suffix ("<id>-ce"), and each names its siblings.
//   'combined'                    one management-summary report (as before).
//
//   buildSet(snapshot, loaded, profile, edits, clock, opts) → { layout, combined, reports: [Report] }
//       Report = { packId, key, code, suffix, name, reportId, model }. In the combined layout `reports` holds the one
//       combined model (packId null). The combined model is always built: the builder edits it, Issue's pre-flight reads
//       it, the CSV comes from it and history / Run again / "What changed" compare against it.
//   siblingDraft(draft, packId)   the draft as one framework's own report (its narrative override, if any)
//   narrowPrior(prior, packId)    the last issued model narrowed to one framework (for "What changed")
//   lintSet(set, acks)            every report's linter warnings, once each (a shared narrative is checked in each)
//   remediationIds(model)         { checkKey: 'R-01' } from the combined plan order: one ID per fix across the reports
//   effective(draft), suffixOf(pack), folderName(...), LAYOUTS
//
// Pure: no clock of its own (the caller passes it), no I/O.
const MODEL = require('./model');
const EDITS = require('./edits');
const LINT = require('./lint');
const ISSUE = require('./issue');

const LAYOUTS = EDITS.LAYOUTS;
const effective = draft => (draft && draft.layout === 'perFramework' && Array.isArray(draft.frameworks) && draft.frameworks.length >= 2 ? 'perFramework' : 'combined');
// "CE" → "ce", "CIS-IG1" → "cis-ig1": the report ID suffix and the issued file tag. Safe for a file name and an ID.
const suffixOf = pack => String((pack && (pack.key || pack.id)) || '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 20) || 'fw';

// The frameworks in report order: the primary first, then the draft's own order.
function orderOf(draft, loaded) {
  const ids = (draft.frameworks || []).filter(id => loaded.packs[id]);
  const p = ids.includes(draft.primary) ? draft.primary : ids[0];
  return p ? [p, ...ids.filter(id => id !== p)] : ids;
}

function siblingDraft(draft, packId) {
  const own = draft.narratives && Object.hasOwn(draft.narratives, packId) ? draft.narratives[packId] : null;
  return {
    ...draft, frameworks: [packId], primary: packId, layout: 'combined',
    narrative: own || draft.narrative,
    hiddenGroups: (draft.hiddenGroups || []).filter(h => h.packId === packId),
  };
}

function narrowPrior(prior, packId) {
  if (!prior || !prior.locked) return prior || null;
  const frameworks = (prior.locked.frameworks || []).filter(f => f.id === packId);
  const controls = Object.fromEntries(Object.entries(prior.locked.controls || {}).filter(([, c]) => c.packId === packId));
  return { ...prior, locked: { ...prior.locked, frameworks, controls } };
}

// One remediation ID per Liongard check, in the combined report's plan order, so a fix shared by several frameworks
// (a common control) carries the same ID in every report it appears in.
function remediationIds(model) {
  const sec = (model.sections || []).find(s => s.id === 'findings');
  const out = {};
  ((sec && sec.checks) || []).forEach((f, i) => { out[f.key] = `R-${String(i + 1).padStart(2, '0')}`; });
  return out;
}
function stampIds(model, rids) {
  const sec = (model.sections || []).find(s => s.id === 'findings');
  for (const f of (sec && sec.checks) || []) if (rids[f.key]) f.rid = rids[f.key];
}

function buildSet(snapshot, loaded, profile, edits, clock, opts = {}) {
  const draft = edits.draft;
  const combined = MODEL.build(snapshot, loaded, profile, edits, clock, opts);
  if (effective(draft) !== 'perFramework' || combined.meta.layout !== 'perFramework') {
    return { layout: 'combined', combined, reports: [{ packId: null, key: null, code: combined.meta.fileCode || null, suffix: null, name: null, reportId: combined.meta.reportId, model: combined }] };
  }
  const rids = remediationIds(combined);
  stampIds(combined, rids);
  const order = orderOf(draft, loaded);
  const info = order.map(packId => {
    const pack = loaded.packs[packId];
    const fw = combined.locked.frameworks.find(f => f.id === packId) || {};
    const suffix = suffixOf(pack);
    return { packId, key: pack.key, code: pack.key, suffix, name: fw.name || pack.name, reportId: `${draft.id}-${suffix}` };
  });
  combined.meta.reports = info.map(r => ({ ...r }));
  const reports = info.map(r => {
    const model = MODEL.build(snapshot, loaded, profile, { ...edits, draft: siblingDraft(draft, r.packId) }, clock,
      { ...opts, prior: narrowPrior(opts.prior || null, r.packId), only: r.packId });
    stampIds(model, rids);
    Object.assign(model.meta, {
      layout: 'perFramework', reportId: r.reportId, parentReportId: draft.id, suffix: r.suffix, fileCode: r.code,
      framework: { packId: r.packId, key: r.key, name: r.name },
      siblings: info.filter(x => x.packId !== r.packId).map(x => ({ packId: x.packId, key: x.key, name: x.name, suffix: x.suffix, reportId: x.reportId })),
      // The same draft and snapshot as every sibling (the frameworks the draft chose, in report order).
      setFrameworks: order.slice(),
    });
    return { ...r, model };
  });
  return { layout: 'perFramework', combined, reports };
}

// Every report's warnings once each (by warning id), combined first. A warning on the shared narrative raised in one
// framework's report only (a number that is not that framework's) is listed too, so Issue can't miss it.
function lintSet(set, acks = []) {
  const first = LINT.lint(set.combined, acks);
  if (set.layout !== 'perFramework') return first;
  const seen = new Set(first.warnings.map(w => w.id));
  const warnings = [...first.warnings];
  for (const r of set.reports) {
    for (const w of LINT.lint(r.model, acks).warnings) {
      if (seen.has(w.id)) continue;
      seen.add(w.id);
      warnings.push({ ...w, packId: r.packId });
    }
  }
  return { warnings, unacknowledged: warnings.filter(w => !w.acknowledged).length };
}

// The folder a multi-file export goes into: '<client>-<yyyy-mm-dd>-v<n>[-technical][-DRAFT]'.
function folderName({ client, date, version, draft, edition = 'client' }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) throw new Error('folderName needs a yyyy-mm-dd date.');
  return `${ISSUE.safePart(client)}-${date}-v${Number(version) || 1}${edition === 'technical' ? '-technical' : ''}${draft ? '-DRAFT' : ''}`;
}

// The summary of a set for the renderer (ReportView.reports): no models.
const reportsView = set => set.reports.filter(r => r.packId).map(({ packId, key, code, suffix, name, reportId }) => ({ packId, key, code, suffix, name, reportId }));

module.exports = { LAYOUTS, effective, suffixOf, orderOf, siblingDraft, narrowPrior, remediationIds, buildSet, lintSet, folderName, reportsView };
