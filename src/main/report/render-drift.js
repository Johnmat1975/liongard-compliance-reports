// Drift report output (3 Dec 2026): the drift.js result as one self-contained HTML document (the same stylesheet,
// fonts, CSP and escaping as the report, render-html.js), printed to PDF through the same printer, and as CSV.
//
//   renderDrift(view, opts) → HTML string
//     view = { drift (drift.js), client, msp, preparedBy, baseline: { label, pulledOn }, current: { pulledOn },
//              language, edition: 'client' | 'technical', pageSize: 'A4' | 'Letter', generatedAt (ISO) }
//   driftFooter(view) → the printToPDF footer template
//   driftCsv(view) → CSV text (one row per change; names only in the technical edition)
//
// Names rule (L9, same as the report): the client edition carries counts only; device and account names print only
// in the technical edition, capped per check. Coverage is never called a fix: "Liongard can now see it" is its own
// list (GR-3), and the framework change set keeps diff.js's four buckets.
const I18N = require('./i18n');
const RH = require('./render-html');
const { html, raw, esc } = require('./html');

const ITEM_CAP = 25;
const WORD = { pass: 'PASS', partial: 'IN PART', fail: 'FAIL', none: 'NO EVIDENCE', na: 'NOT ASSESSED' };
const CHIP = { pass: 'pass', partial: 'part', fail: 'fail', none: 'none', na: 'na' };
const SECTIONS = [
  ['worse', 'drift.sec.worse', 'drift.help.worse'],
  ['lostSight', 'drift.sec.lostSight', 'drift.help.lostSight'],
  ['items', 'drift.sec.items', 'drift.help.items'],
  ['better', 'drift.sec.better', 'drift.help.better'],
  ['seeNow', 'drift.sec.seeNow', 'drift.help.seeNow'],
  ['scope', 'drift.sec.scope', 'drift.help.scope'],
];
const BUCKETS = ['real', 'coverage', 'framework', 'msp'];

function ctxOf(view) {
  const t = I18N.translator(view.language || 'en-GB');
  const tech = view.edition === 'technical';
  const word = s => t.status(WORD[s] || 'NO EVIDENCE');
  const chip = s => html`<span class="rpt-chip rpt-chip--sm rpt-chip--${CHIP[s] || 'none'}">${word(s)}</span>`;
  const name = c => t.data(`check.${c.key}.name`, c.name || c.key);
  const popText = p => (p && Number.isFinite(p.inScope) ? t('drift.pop', { passing: Number.isFinite(p.passing) ? p.passing : 0, inScope: p.inScope, unit: t.unit(p.unit, p.inScope) }) : '–');
  return { t, tech, word, chip, name, popText };
}

function itemsBlock(x, c) {
  const t = x.t;
  const parts = [];
  if (c.newlyFailing.length) parts.push(['drift.newlyFailing', c.newlyFailing]);
  if (c.fixed.length) parts.push(['drift.fixed', c.fixed]);
  if (!parts.length) return '';
  if (!x.tech) return html`<p class="rpt-small">${parts.map(([k, l]) => t(`${k}Count`, { count: l.length })).join(' · ')}</p>`;
  return parts.map(([k, l]) => html`<p class="rpt-small"><strong>${t(k, { count: l.length })}:</strong> ${l.slice(0, ITEM_CAP).map(i => i.t).join(', ')}${l.length > ITEM_CAP ? ` ${t('drift.andMore', { count: l.length - ITEM_CAP })}` : ''}</p>`);
}

function checkTable(x, list, caption) {
  const t = x.t;
  return html`<table class="rpt-drifttab rpt-drifttab--checks"><caption class="rpt-sr">${caption}</caption><thead><tr><th scope="col">${t('drift.col.check')}</th><th scope="col">${t('drift.col.before')}</th><th scope="col">${t('drift.col.now')}</th><th scope="col">${t('drift.col.detail')}</th></tr></thead><tbody>${list.map(c => html`<tr><th scope="row">${x.name(c)}</th><td>${x.chip(c.from)}<br><span class="rpt-small">${x.popText(c.pop.from)}</span></td><td>${x.chip(c.to)}<br><span class="rpt-small">${x.popText(c.pop.to)}</span></td><td>${!c.sameSources && ['worse', 'better', 'items'].includes(c.kind) ? html`<p class="rpt-small rpt-muted">${t('drift.otherSources')}</p>` : ''}${itemsBlock(x, c)}${x.tech && c.tools.length ? html`<p class="rpt-small rpt-muted">${t('drift.sources', { list: c.tools.join(', ') })}</p>` : ''}</td></tr>`)}</tbody></table>`;
}

function controlsPart(x, controls) {
  const t = x.t;
  if (!controls) return html`<p>${t('drift.controls.none')}</p>`;
  const rows = BUCKETS.flatMap(b => (controls.buckets[b] || []).map(e => ({ ...e, bucket: b })));
  if (!rows.length) return html`<p>${t('drift.controls.same')}</p>`;
  const w = v => (v == null ? '–' : t.status(String(v)));
  return html`<p>${t('drift.controls.lead', { real: controls.counts.real || 0, coverage: controls.counts.coverage || 0, framework: controls.counts.framework || 0, msp: controls.counts.msp || 0 })}</p>
<table class="rpt-drifttab"><caption class="rpt-sr">${t('drift.sec.controls')}</caption><thead><tr><th scope="col">${t('drift.col.what')}</th><th scope="col">${t('drift.col.kind')}</th><th scope="col">${t('drift.col.before')}</th><th scope="col">${t('drift.col.now')}</th><th scope="col">${t('drift.col.why')}</th></tr></thead><tbody>${rows.map(e => html`<tr><th scope="row">${e.kind === 'check' ? t.data(`check.${e.key}.name`, e.name || e.key) : e.name || e.key}</th><td>${t(`drift.bucket.${e.bucket}`)}</td><td>${w(e.from)}</td><td>${w(e.to)}</td><td class="rpt-small">${e.note ? t.src(e.note) : ''}</td></tr>`)}</tbody></table>`;
}

function sourcesPart(x, s) {
  const t = x.t;
  const groups = [['added', s.added], ['removed', s.removed], ['worse', s.worse], ['better', s.better]].filter(([, l]) => l.length);
  if (!groups.length) return html`<p>${t('drift.src.same')}</p>`;
  return groups.map(([k, l]) => html`<h3>${t(`drift.src.${k}`, { count: l.length })}</h3><ul class="rpt-driftlist">${l.map(r => html`<li><strong>${r.inspector}</strong>${r.name ? ` · ${r.name}` : ''}${r.from ? html` <span class="rpt-small rpt-muted">(${t('drift.src.health', { from: t.data(`health.${r.from}`, r.from), to: t.data(`health.${r.health}`, r.health) })})</span>` : ''}</li>`)}</ul>`);
}

// The baseline in the report language: an issued version, a draft or a plain pull (the title is the MSP's own text).
function baseLabel(t, b) {
  if (b.kind === 'issued') return t('drift.base.issued', { title: b.title || '', version: b.version, date: t.date(b.issuedAt) });
  if (b.kind === 'draft') return t('drift.base.draft', { title: b.title || '' });
  if (b.kind === 'pull') return t('drift.base.pull', { date: t.date(b.pulledOn) });
  return b.label || '';
}

function renderDrift(view, opts = {}) {
  const x = ctxOf(view);
  const t = x.t;
  const d = view.drift;
  const c = d.counts;
  const page = view.pageSize === 'Letter' ? 'Letter' : 'A4';
  const css = `${opts.fonts === false ? '' : RH.fontCss()}\n${RH.reportCss()}\n${DRIFT_CSS}\n@page{size:${page === 'Letter' ? 'letter' : 'A4'};margin:${RH.PAGE_MARGIN}}`;
  const dir = t.en ? '' : raw(` dir="${t.dir}"`);
  const kpi = (n, k, cls = '') => html`<div class="rpt-driftkpi${n ? cls : ''}"><span class="rpt-driftkpi-n">${t.num(n)}</span><span>${t(k, { count: n })}</span></div>`;
  const sections = SECTIONS.map(([kind, title, help]) => {
    const list = d.checks.filter(ch => ch.kind === kind);
    if (!list.length) return '';
    return html`<section class="rpt-driftsec" id="drift-${kind}"><h2>${t(title)} <span class="rpt-muted">(${t.num(list.length)})</span></h2><p class="rpt-small rpt-muted rpt-drifthelp">${t(help)}</p>${checkTable(x, list, t(title))}</section>`;
  });
  const title = t('drift.title');
  const doc = html`<!doctype html>
<html lang="${t.en ? (view.language || 'en-GB') : t.tag}"${dir} class="rpt--${page}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${RH.CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="Liongard Compliance Reports">
<title>${title}: ${view.client}${x.tech ? ` · ${t('drift.techMark')}` : ''}</title>
<style>${raw(css.replace(/<\/style/gi, '<\\/style'))}</style>
</head>
<body class="rpt rpt--${page}">
<div class="rpt-paper">
<main id="main" class="rpt-main">
<header class="rpt-drifthead">
<p class="rpt-cap">${t('drift.eyebrow')}</p>
<h1>${title}</h1>
<p class="rpt-client">${view.client}</p>
<dl class="rpt-meta">
<dt>${t('drift.meta.baseline')}</dt><dd>${baseLabel(t, view.baseline)} · ${t('drift.meta.evidence', { date: t.date(d.from) })}</dd>
<dt>${t('drift.meta.current')}</dt><dd>${t('drift.meta.evidence', { date: t.date(d.to) })}${d.days != null ? ` · ${t('drift.meta.days', { count: d.days })}` : ''}</dd>
<dt>${t('drift.meta.prepared')}</dt><dd>${[view.msp, view.preparedBy].filter(Boolean).join(' · ') || '–'}</dd>
<dt>${t('drift.meta.edition')}</dt><dd>${t(x.tech ? 'drift.edition.technical' : 'drift.edition.client')}</dd>
</dl>
${x.tech ? html`<p class="rpt-warn">${t('drift.namesWarning', { client: view.client })}</p>` : ''}
${d.fromState === 'partial' || d.toState === 'partial' ? html`<p class="rpt-warn">${t('drift.partial')}</p>` : ''}
${d.engineChanged ? html`<p class="rpt-warn">${t('drift.engineChanged')}</p>` : ''}
</header>
<section class="rpt-driftsec" id="drift-summary"><h2>${t('drift.sec.summary')}</h2>
${c.changes || (c.controls && Object.values(c.controls).some(Boolean)) ? html`<div class="rpt-driftkpis">${kpi(c.worse, 'drift.kpi.worse', ' rpt-driftkpi--bad')}${kpi(c.better, 'drift.kpi.better', ' rpt-driftkpi--good')}${kpi(c.newlyFailing, 'drift.kpi.newlyFailing', ' rpt-driftkpi--bad')}${kpi(c.fixed, 'drift.kpi.fixed', ' rpt-driftkpi--good')}${kpi(c.seeNow, 'drift.kpi.seeNow')}${kpi(c.lostSight, 'drift.kpi.lostSight', ' rpt-driftkpi--bad')}${kpi(c.sourcesAdded + c.sourcesRemoved + c.sourcesWorse + c.sourcesBetter, 'drift.kpi.sources')}</div>
<p>${t('drift.summary', { worse: c.worse, better: c.better, newlyFailing: c.newlyFailing, fixed: c.fixed })}</p>` : html`<p>${t('drift.nothing')}</p>`}
<p class="rpt-small rpt-muted">${t('drift.coverageNote')}</p>
</section>
${sections}
<section class="rpt-driftsec" id="drift-controls"><h2>${t('drift.sec.controls')}</h2>${controlsPart(x, d.controls)}</section>
<section class="rpt-driftsec" id="drift-sources"><h2>${t('drift.sec.sources')}</h2>${sourcesPart(x, d.sources)}</section>
<section class="rpt-driftsec" id="drift-about"><h2>${t('drift.sec.about')}</h2>
<p>${t('drift.about')}</p>
<p class="rpt-small rpt-muted">${t('drift.ids', { from: d.fromSnapshot, to: d.toSnapshot })}</p>
</section>
</main>
</div>
</body>
</html>
`;
  return t.dir === 'rtl' ? RH.isolateLtr(String(doc)) : String(doc);
}

function driftFooter(view) {
  const t = I18N.translator(view.language || 'en-GB');
  const d = view.drift;
  const left = `${t('drift.footer', { client: view.client, from: t.date(d.from), to: t.date(d.to) })}${view.edition === 'technical' ? ` · ${t('drift.techMark')}` : ''}`;
  const fonts = 'Arial,Helvetica,sans-serif';
  const dir = t.en ? '' : `direction:${t.dir};`;
  return `<div style="-webkit-print-color-adjust:exact;print-color-adjust:exact;font:11px ${fonts};${dir}color:#5B6B82;width:100%;padding:0 40px;display:flex;justify-content:space-between;gap:12px">` +
    `<span>${esc(left)}</span><span style="white-space:nowrap">${esc(t('render.footer.pageBefore'))}<span class="pageNumber"></span>${esc(t('render.footer.pageMiddle'))}<span class="totalPages"></span>${esc(t('render.footer.pageAfter'))}</span></div>`;
}

// CSV: one row per change. Formula-looking cells are prefixed with ' (CSV injection), as in csv.js.
const cell = v => { let s = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
function driftCsv(view) {
  const x = ctxOf(view);
  const t = x.t;
  const d = view.drift;
  const rows = [[t('drift.csv.area'), t('drift.csv.kind'), t('drift.csv.what'), t('drift.col.before'), t('drift.col.now'), t('drift.csv.newlyFailing'), t('drift.csv.fixed'), t('drift.csv.detail')]];
  for (const c of d.checks) {
    const names = l => (x.tech ? l.map(i => i.t).join('; ') : '');
    rows.push([t('drift.csv.check'), t(`drift.sec.${c.kind}`), x.name(c), x.word(c.from), x.word(c.to), c.newlyFailing.length, c.fixed.length,
      [names(c.newlyFailing) && `${t('drift.newlyFailing', { count: c.newlyFailing.length })}: ${names(c.newlyFailing)}`, names(c.fixed) && `${t('drift.fixed', { count: c.fixed.length })}: ${names(c.fixed)}`].filter(Boolean).join(' | ')]);
  }
  if (d.controls) for (const b of BUCKETS) for (const e of d.controls.buckets[b] || []) rows.push([t('drift.csv.control'), t(`drift.bucket.${b}`), e.name || e.key, e.from == null ? '' : t.status(String(e.from)), e.to == null ? '' : t.status(String(e.to)), '', '', e.note ? t.src(e.note) : '']);
  for (const [k, l] of Object.entries(d.sources)) for (const r of l) rows.push([t('drift.csv.inspector'), t(`drift.src.${k}`, { count: 1 }), `${r.inspector}${r.name ? ` · ${r.name}` : ''}`, r.from || '', r.health || '', '', '', '']);
  return `﻿${rows.map(r => r.map(cell).join(',')).join('\r\n')}\r\n`;
}

const DRIFT_CSS = `
.rpt-drifthead{margin-bottom:6mm}
.rpt-drifthead h1{font-size:24pt;margin:1mm 0 2mm}
.rpt-drifthead .rpt-client{font-size:15pt;font-weight:700;margin:0 0 4mm}
.rpt-driftsec{margin:0 0 7mm}
.rpt-driftsec h2,.rpt-drifthelp{break-after:avoid;page-break-after:avoid}
.rpt-drifttab thead{display:table-header-group}
.rpt-drifttab tbody tr:first-child{break-before:avoid;page-break-before:avoid}
.rpt-driftsec h3{break-after:avoid}
.rpt-driftkpis{display:grid;grid-template-columns:repeat(4,1fr);gap:3mm;margin:3mm 0 4mm;break-inside:avoid}
.rpt-driftkpi{border:0.75pt solid var(--r-rule);border-radius:1.5mm;padding:2.5mm 3mm;display:flex;flex-direction:column;gap:1mm;font-size:var(--r-fs-small)}
.rpt-driftkpi-n{font-size:18pt;font-weight:900;line-height:1}
.rpt-driftkpi--bad .rpt-driftkpi-n{color:#B42318}
.rpt-driftkpi--good .rpt-driftkpi-n{color:#1E7B46}
.rpt-drifttab{width:100%;border-collapse:collapse;font-size:var(--r-fs-small);table-layout:fixed}
.rpt-drifttab--checks th:nth-child(1){width:27%}.rpt-drifttab--checks th:nth-child(2),.rpt-drifttab--checks th:nth-child(3){width:18%}
.rpt-drifttab td,.rpt-drifttab th{overflow-wrap:anywhere}
.rpt-drifttab th,.rpt-drifttab td{text-align:start;vertical-align:top;padding:1.6mm 2mm;border-bottom:0.5pt solid var(--r-rule-soft)}
.rpt-drifttab thead th{border-bottom:0.75pt solid var(--r-rule)}
.rpt-drifttab tr{break-inside:avoid}
.rpt-drifttab p{margin:0 0 1mm}
.rpt-driftlist{margin:0 0 3mm;padding-inline-start:5mm}
.rpt-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
`;

module.exports = { renderDrift, driftFooter, driftCsv, baseLabel, ITEM_CAP, WORD };
