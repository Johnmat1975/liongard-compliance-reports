// Remediation and gap lists as CSV (WP10, spec "Exports": "the remediation list and gap list, built in main, with
// formula-leading cells prefixed").
//
// Both lists are built from a ReportModel only (pure; no clock, no snapshot), so the CSV of an issued version is
// rebuilt from its frozen model.json and always matches what was issued. Statuses and counts are read from
// model.locked (GR-1); MSP text (findings, recommendations, commentary) is labelled as the MSP's in its own column.
//
//   remediationCsv(model) → string   one row per failing or in-part Liongard check (each once, D21), then each open
//                                    MSP finding, then each MSP recommendation not tied to a check
//   gapCsv(model)         → string   one row per framework control without a technical PASS (FAIL, IN PART, RISK
//                                    ACCEPTED, ATTESTED, AWAITING, NOT ASSESSED, NO EVIDENCE), in pack order
//   countOnly(model)      → model    L8: the client edition of any model (a technical one is redacted first), so a CSV
//                                    never carries a person, account, device or host name whatever edition it came from
//   csvCell(v)            → string   one escaped cell (lifted from the Ops Portal, OP:src/renderer/shared.js:136-142)
//
// The file starts with a UTF-8 BOM (so Excel reads it as UTF-8) and uses CRLF line ends (RFC 4180). Every cell that
// starts like a formula (= + - @ tab CR) is prefixed with ' so a spreadsheet shows it as text instead of running it:
// names, hostnames and MSP text are untrusted. Plain numbers such as -5 or +3% are left alone.
const MODEL = require('./model');
const EDITIONS = require('./editions');
const I18N = require('./i18n');
// i18n: the header row and the words in the cells are in the report language (model.meta.language); the column ORDER is
// fixed and machine-stable in every language (REMEDIATION_COLS / GAP_COLS are the stable ids). Status words keep their
// exact meaning (translator.status). UTF-8 with a BOM, so Excel opens any script.
const tOf = m => I18N.translator((m.meta && m.meta.language) || 'en-GB');

const BOM = '﻿';
const EOL = '\r\n';

// CSV/formula injection guard, shared by every CSV the app writes (report, technical appendix, evidence annex, drift).
// A cell is prefixed with ' when, after any leading whitespace (spaces, NBSP, tabs, new lines: some spreadsheets strip
// them on import), it starts like a formula (= + - @). Plain numbers such as -5 or +3% are left alone.
// Security review 2026-12-09 F3: the annex and drift CSVs tested the raw string, so "  =HYPERLINK(…)" got through.
const formulaSafe = v => {
  const s = v == null ? '' : String(v);
  const lead = s.replace(/^[\s\u00a0\u2000-\u200b\u3000\ufeff]+/, '');
  if (/^[\t\r]/.test(s) || (/^[=+\-@]/.test(lead) && !/^[-+]?\d[\d,]*(\.\d+)?%?$/.test(lead.trim()))) return `'${s}`;
  return s;
};

// Lifted from the Ops Portal; whitespace runs (including new lines) fold to one space so a cell is one line.
const csvCell = v => {
  const s = formulaSafe(String(v ?? '').replace(/\s+/g, ' ').trim());
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const row = cells => cells.map(csvCell).join(',');
const table = (head, rows) => BOM + [row(head), ...rows.map(row)].join(EOL) + EOL;

// Helpers over the model.
const sectionOf = (m, id) => m.sections.find(s => s.id === id) || null;
const fact = (m, key) => { try { const v = MODEL.fact(m, key); return v == null ? '' : v; } catch { return ''; } };
const fwName = (m, packId) => { const f = m.locked.frameworks.find(x => x.id === packId); return f ? f.name : packId; };
const ctlRef = (m, key) => { const c = m.locked.controls[key]; return c ? `${fwName(m, c.packId)} ${c.id}` : key; };
const list = a => (Array.isArray(a) ? a.filter(v => v != null && v !== '').join('; ') : '');
const stateOf = (m, t = I18N.EN()) => (m.meta.draft ? t('csv.draft') : t('csv.issued', { version: m.meta.version }));

// Live should-fix L24 (ticket-ready CSV): a Client column; the D16 word split into Status (PASS / IN PART / FAIL / …)
// and Freshness (Current / Aging / Stale / Unknown), so a PSA import can filter on either; Priority pre-filled from
// severity unless the MSP's recommendation sets one. Still count-only (L8).
const FRESH_IDS = Object.freeze({ current: 'current', aging: 'aging', stale: 'stale', unknown: 'unknown' });
const MOD_FRESH_IDS = Object.freeze({ AGING: 'aging', STALE: 'stale' });
const freshWords = t => [Object.freeze(Object.fromEntries(Object.entries(FRESH_IDS).map(([k, id]) => [k, t(`csv.fresh.${id}`)]))), Object.freeze(Object.fromEntries(Object.entries(MOD_FRESH_IDS).map(([k, id]) => [k, t(`csv.fresh.${id}`)])))];
const [FRESH, MOD_FRESH] = freshWords(I18N.EN());
// "FAIL · AGING" → ['FAIL', 'AGING']; "NO EVIDENCE · STALE" → ['NO EVIDENCE', 'STALE'].
const splitWord = w => { const [base, mod] = String(w || '').split(' · '); return [base || '', mod || '']; };
// Freshness from the word's modifier, else the band of the evidence behind it ('' when nothing was read).
const freshnessOf = (word, band, t = I18N.EN()) => { const [F, MF] = t.en ? [FRESH, MOD_FRESH] : freshWords(t); const [, mod] = splitWord(word); return MF[mod] || F[band] || ''; };
const PRIORITY = Object.freeze({ critical: 'P1', high: 'P1', medium: 'P2', low: 'P3' });
const priorityOf = sev => PRIORITY[sev] || '';
// Severity words: the same ids in English (critical, high, …); translated in another language.
const sevOf = (sev, t) => (!sev ? '' : t.en || !['critical', 'high', 'medium', 'low'].includes(sev) ? sev : t(`csv.sev.${sev}`));
const clientOf = m => (m.client && m.client.name) || '';

// Stable column ids, in machine order (never reordered; new columns are appended). The header text is csv.col.<id>.
const REMEDIATION_COLS = Object.freeze(['report', 'version', 'client', 'type', 'reference', 'title', 'status', 'freshness', 'severity', 'affected', 'population',
  'frameworks', 'controlsAffected', 'suggestedFix', 'raisedBy', 'priority', 'effort', 'targetQuarter', 'owner', 'due', 'price',
  // Framework-native S19 (model-lint), appended so earlier columns keep their places: the framework requirement(s) as
  // "<packId> <group>" (the row ID where a pack has no groups), and who delivers an MSP recommendation.
  'requirement', 'delivery']);
const headOf = (cols, t) => cols.map(id => t(`csv.col.${id}`));
const REMEDIATION_HEAD = headOf(REMEDIATION_COLS, I18N.EN());
// "<packId> <group>" per affected control, de-duplicated in order (PCI: "pci 8"; CE: "ce A7"; E8: "e8 E8-MFA").
const requirementOf = (m, keys) => list([...new Set((keys || []).map(k => m.locked.controls[k]).filter(Boolean)
  .map(c => `${c.packId} ${c.group != null && c.group !== '' ? c.group : c.id}`))]);
const deliveryOf = (r, t = I18N.EN()) => (r && r.delivery ? (Object.hasOwn(MODEL.DELIVERY, r.delivery) ? t(`model.delivery.${r.delivery}`) : '') : '');

// remediationCsv(model): the "fix once, improve many" list (D21). A recommendation tied to a check sits on that
// check's row(s); one tied to no failing check gets its own row. Price prints only when the template shows it.
// Must-fix report-content: NOT ASSESSED prints as "NOT TESTED BY LIONGARD" (the model keeps the word).
const statusText = (w, t) => (w === 'NOT ASSESSED' ? t('render.status.notTested') : t.status(w));
function remediationCsv(model) {
  const m = check(model);
  const t = tOf(m);
  const sw = w => statusText(w, t);
  const by = m.msp && m.msp.name ? m.msp.name : t('model.yourItProvider');
  const recs = m.recommendations || [];
  const recsFor = key => recs.filter(r => (r.checks || []).includes(key));
  const used = new Set();
  const rows = [];
  const base = [m.meta.reportId, stateOf(m, t), clientOf(m)];
  const findings = sectionOf(m, 'findings');
  for (const c of (findings && findings.checks) || []) {
    const ck = m.locked.checks[c.key] || {};
    const plan = recsFor(c.key);
    const lines = plan.length ? plan : [null];
    for (const r of lines) {
      if (r) used.add(r.id);
      rows.push([...base, t('csv.type.check'), c.key, c.name, sw(splitWord(c.word)[0]), freshnessOf(c.word, ck.band, t), sevOf(c.severity, t), fact(m, c.affected), c.population || '',
        list((c.frameworks || []).map(id => fwName(m, id))), list((c.controls || []).map(k => ctlRef(m, k))), ck.fix || '',
        r ? t('model.label.recommendation', { who: by }) : t('csv.liongard'), (r && r.priority) || priorityOf(c.severity), r ? r.effort : '', r ? r.quarter : '', r ? r.owner : '', '',
        r && m.meta.showPrice ? r.price : '', requirementOf(m, c.controls), deliveryOf(r, t)]);
    }
  }
  for (const f of m.findings || []) {
    if (f.status === 'closed') continue;
    const words = (f.controlStatus || []).map(x => x.word);
    const MF = freshWords(t)[1];
    rows.push([...base, t('csv.type.finding'), f.id, f.title, [...new Set(words.map(w => sw(splitWord(w)[0])))].join('; '),
      [...new Set(words.map(w => MF[splitWord(w)[1]]).filter(Boolean))].join('; '), sevOf(f.severity, t), '', '',
      '', list((f.controls || []).map(k => ctlRef(m, k))), f.recommendation || '', t('model.label.finding', { who: by }), priorityOf(f.severity), '', '', f.owner || '', f.due || '', '',
      requirementOf(m, f.controls), '']);
  }
  for (const r of recs) {
    if (used.has(r.id)) continue;
    rows.push([...base, t('csv.type.recommendation'), r.id, r.title, '', '', '', '', '', '', list(r.checks), r.text || '', t('model.label.recommendation', { who: by }),
      r.priority || '', r.effort || '', r.quarter || '', r.owner || '', '', m.meta.showPrice ? r.price || '' : '',
      requirementOf(m, (r.checks || []).flatMap(k => (m.locked.checks[k] && m.locked.checks[k].controls) || [])), deliveryOf(r, t)]);
  }
  // Must-fix one-report-per-framework: with one report per framework, the CSV stays one file (the Frameworks column says
  // which reports a row belongs to) and gains a Remediation ID column: the ID each framework's report prints for that
  // fix, the same in every report it appears in. The combined layout's columns are unchanged.
  if (perFramework(m)) {
    const rid = new Map(((findings && findings.checks) || []).map(c => [c.key, c.rid || '']));
    const typeCheck = t('csv.type.check');
    return table([...(t.en ? REMEDIATION_HEAD : headOf(REMEDIATION_COLS, t)), t('csv.col.remediationId')], rows.map(r => [...r, r[3] === typeCheck ? rid.get(r[4]) || '' : '']));
  }
  return table(t.en ? REMEDIATION_HEAD : headOf(REMEDIATION_COLS, t), rows);
}
const perFramework = m => !!(m.meta && m.meta.layout === 'perFramework' && Array.isArray(m.meta.reports) && m.meta.reports.length);
// The report a gap row belongs to: that framework's own report ID in the per-framework layout.
const reportIdOf = (m, packId) => { const r = perFramework(m) ? m.meta.reports.find(x => x.packId === packId) : null; return r ? r.reportId : m.meta.reportId; };

const GAP_COLS = Object.freeze(['report', 'version', 'client', 'framework', 'frameworkVersion', 'control', 'controlName', 'group', 'status', 'freshness', 'why',
  'liongardChecks', 'population', 'evidenceAge', 'whatTested', 'notCovered', 'markText', 'commentary',
  // Framework-native S4 (model-lint), appended: the framework's own reference (row `xref`) and badge (HIPAA R/A/Standard).
  'reference', 'badge']);
const GAP_HEAD = headOf(GAP_COLS, I18N.EN());
// S10/S11 (owner Q7): blank client-to-complete columns, added after GAP_HEAD only when a framework in the report has
// that view (ISO `soa`: Applicable, Justification, Owner, Last reviewed; CSF `profile`: Priority, Goals). Always blank.
function clientColumns(m, t = I18N.EN()) {
  const out = [];
  for (const fw of m.locked.frameworks) for (const k of (fw.report && MODEL.CLIENT_COLUMN_KEYS[fw.report.view]) || []) { const c = t(`model.clientColumn.${k}`); if (!out.includes(c)) out.push(c); }
  return out;
}

// gapCsv(model): every control of every chosen framework that has no technical PASS, with its D16 word. ATTESTED
// rows are included (an attestation is not a technical pass, GR-3), labelled with who attested.
function gapCsv(model) {
  const m = check(model);
  const t = tOf(m);
  const rows = [];
  const extra = clientColumns(m, t);
  for (const fw of m.locked.frameworks) {
    for (const key of fw.controls) {
      const c = m.locked.controls[key];
      if (!c || c.status === 'pass') continue;
      const pops = (c.checks || []).map(k => m.locked.checks[k]).filter(Boolean);
      const days = pops.map(k => k.days).filter(d => Number.isFinite(d));
      const mark = c.mark ? `${c.mark.label}${c.mark.until ? t('csv.until', { date: c.mark.until }) : ''}${c.mark.expired ? t('render.needs.expired') : ''}` : '';
      const note = c.commentary && m.blocks[c.commentary] ? m.blocks[c.commentary].text : '';
      rows.push([reportIdOf(m, fw.id), stateOf(m, t), clientOf(m), fw.name, fw.version, c.displayId || c.id, c.name, c.group, statusText(splitWord(c.word)[0], t), freshnessOf(c.word, c.band, t), t.src(c.why || ''),
        list(c.checks), list(pops.map(k => k.population).filter(Boolean)), days.length ? Math.max(...days) : '', c.tested || '', c.gap || '', mark, note,
        c.xref || '', c.badge || '', ...extra.map(() => '')]);
    }
  }
  return table([...(t.en ? GAP_HEAD : headOf(GAP_COLS, t)), ...extra], rows);
}

function check(model) {
  if (!model || model.kind !== 'lgcr-report' || !model.locked) throw new Error('This is not a report model.');
  return countOnly(model);
}

// L8: CSVs are count-only. A model already in the client edition is used as it is; any other is redacted with the
// same editions.apply the client report uses (never mutating the input).
function countOnly(model) {
  if (!model || model.kind !== 'lgcr-report' || !model.locked) throw new Error('This is not a report model.');
  return model.meta && model.meta.edition === 'client' && !model.detail ? model : EDITIONS.apply(model, 'client');
}

const LISTS = { remediation: remediationCsv, gaps: gapCsv };

module.exports = { clientColumns, requirementOf, countOnly, csvCell, formulaSafe, remediationCsv, gapCsv, LISTS, REMEDIATION_HEAD, GAP_HEAD, REMEDIATION_COLS, GAP_COLS, BOM, PRIORITY, priorityOf, freshnessOf, splitWord };
