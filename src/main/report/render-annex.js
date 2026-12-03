// Evidence annex output (3 Dec 2026): one framework's annex (annex.js viewOf) as a self-contained HTML document, with
// the report's stylesheet, fonts, CSP and escaping (render-html.js), printed through the same printer, and as CSV.
//
//   renderAnnex(doc, opts) → HTML string
//     doc = { view (annex.js viewOf), hash (annex.js hashOf), client, msp, report: { title, version, draft },
//             language, pageSize: 'A4' | 'Letter' }
//   annexFooter(doc) → the printToPDF footer template (framework, client, short hash, page x of y)
//   annexCsv(docs) → CSV text, one row per item per check, for every framework doc given
//
// The annex names people, devices and accounts on every page: it is always a names file (export asks first, D11).
// "NO EVIDENCE" for an item means it was in scope but Liongard had no reading for it: never a pass (GR-1).
const I18N = require('./i18n');
const RH = require('./render-html');
const ANNEX = require('./annex');
const { chip } = require('./glyphs');
const { html, raw, esc } = require('./html');

const PDF_ROW_CAP = 1500;   // per check in the PDF and HTML; the CSV carries every row
const RESULT = { pass: 'PASS', fail: 'FAIL', nodata: 'NO EVIDENCE' };
const CHECK_WORD = { pass: 'PASS', partial: 'IN PART', fail: 'FAIL', none: 'NO EVIDENCE' };
const KINDS = ['device', 'server', 'account', 'admin', 'user', 'domain', 'firewall', 'inspector', 'system'];

function ctxOf(doc) {
  const t = I18N.translator(doc.language || 'en-GB');
  const sw = w => t.status(w);
  const ch = (word, o = {}) => chip(word, { ...o, label: sw });
  const kind = k => (KINDS.includes(k) ? t(`annex.kind.${k}`) : k);
  // A value read: coded fields in the report language, everything else verbatim (it is what Liongard reported).
  const field = f => (f.startsWith('fw:') ? f.slice(3) : t.has(`annex.f.${f}`) ? t(`annex.f.${f}`) : f);
  const value = (f, v) => (ANNEX.CODED.includes(f) && t.has(`annex.v.${f}.${v}`) ? t(`annex.v.${f}.${v}`) : String(v));
  const vals = r => r.val.map(([f, v]) => `${field(f)}: ${value(f, v)}`);
  const ids = r => {
    const i = r.ids || {};
    return [i.device && t('annex.id.device', { id: i.device }), i.identity && t('annex.id.identity', { id: i.identity }), i.system != null && t('annex.id.system', { id: i.system }), i.lp != null && t('annex.id.lp', { id: i.lp })].filter(Boolean);
  };
  const checkName = c => t.data(`check.${c.key}.name`, c.name || c.key);
  // A control's name in the framework owner's official translation where one exists (as the report prints it).
  const cname = c => (RH.officialRow(t, { packId: doc.view && doc.view.packId, id: c.id }) || {}).name || c.name;
  return { t, sw, ch, kind, field, value, vals, ids, checkName, cname };
}

const counts = c => {
  const counted = c.rows.filter(r => r.k !== 'system');
  return { rows: c.rows.length, pass: counted.filter(r => r.r === 'pass').length, fail: counted.filter(r => r.r === 'fail').length, nodata: counted.filter(r => r.r === 'nodata').length, findings: c.rows.length - counted.length };
};
const ref = i => `C${i + 1}`;

function controlIndex(x, v) {
  const t = x.t;
  const refOf = k => ref(v.checks.findIndex(c => c.key === k));
  if (!v.controls.length) return html`<p>${t('annex.index.none')}</p>`;
  return html`<table class="rpt-annextab rpt-annextab--index"><caption class="rpt-sr">${t('annex.sec.index')}</caption><thead><tr><th scope="col">${t('annex.col.control')}</th><th scope="col">${t('annex.col.result')}</th><th scope="col">${t('annex.col.tested')}</th><th scope="col">${t('annex.col.gap')}</th><th scope="col">${t('annex.col.checks')}</th></tr></thead><tbody>${v.controls.map(c => html`<tr><th scope="row"><span class="rpt-annexid">${c.id}</span> ${x.cname(c)}</th><td>${x.ch(c.word || 'NOT ASSESSED', { size: 'sm' })}</td><td class="rpt-small">${c.tested || '–'}</td><td class="rpt-small">${c.gap || '–'}</td><td class="rpt-small">${c.checks.map(refOf).filter(s => s !== 'C0').join(', ')}</td></tr>`)}</tbody></table>`;
}

function checkPart(x, v, c, i) {
  const t = x.t;
  const n = counts(c);
  const shown = c.rows.slice(0, PDF_ROW_CAP);
  const pop = c.pop;
  const head = html`<h3 id="annex-${c.key}"><span class="rpt-annexid">${ref(i)}</span> ${x.checkName(c)} ${x.ch(CHECK_WORD[c.status] || 'NO EVIDENCE', { size: 'sm' })}</h3>
<dl class="rpt-annexmeta">
<dt>${t('annex.check.id')}</dt><dd><code>${c.key}</code></dd>
<dt>${t('annex.check.controls')}</dt><dd>${c.controls.join(', ') || '–'}</dd>
<dt>${t('annex.check.population')}</dt><dd>${pop ? t('annex.check.pop', { inScope: pop.inScope, evaluated: pop.evaluated, passing: pop.passing, unit: t.unit(pop.unit, pop.inScope) }) : '–'}</dd>
<dt>${t('annex.check.listed')}</dt><dd>${t('annex.check.counts', { pass: n.pass, fail: n.fail, nodata: n.nodata })}${n.findings ? ` · ${t('annex.check.findings', { count: n.findings })}` : ''}</dd>
<dt>${t('annex.check.sources')}</dt><dd>${c.tools.join(', ') || '–'}</dd>
</dl>`;
  const notes = [
    c.unread ? html`<p class="rpt-warn">${t('annex.check.unread')}</p>` : '',
    !c.unread && !c.captured ? html`<p class="rpt-warn">${t('annex.check.notCaptured')}</p>` : '',
    c.agree === false ? html`<p class="rpt-warn">${t('annex.check.disagree')}</p>` : '',
    c.cut ? html`<p class="rpt-warn">${t('annex.check.cut', { count: c.cut })}</p>` : '',
    c.rows.length > PDF_ROW_CAP ? html`<p class="rpt-note">${t('annex.check.capped', { shown: PDF_ROW_CAP, total: c.rows.length })}</p>` : '',
  ];
  const table = shown.length ? html`<table class="rpt-annextab rpt-annextab--items"><caption class="rpt-sr">${x.checkName(c)}</caption><thead><tr><th scope="col">#</th><th scope="col">${t('annex.col.item')}</th><th scope="col">${t('annex.col.value')}</th><th scope="col">${t('annex.col.result')}</th><th scope="col">${t('annex.col.asOf')}</th><th scope="col">${t('annex.col.ids')}</th></tr></thead><tbody>${shown.map((r, j) => html`<tr class="rpt-annex-${r.r}"><td class="rpt-small rpt-muted">${j + 1}</td><th scope="row">${r.t || '–'}<br><span class="rpt-small rpt-muted">${x.kind(r.k)}</span></th><td class="rpt-small">${x.vals(r).map(s => html`<span class="rpt-annexval">${s}</span>`)}</td><td>${x.ch(RESULT[r.r], { size: 'sm' })}</td><td class="rpt-small">${r.asOf ? t.date(r.asOf) : '–'}</td><td class="rpt-small rpt-annexids">${x.ids(r).map(s => html`<span>${s}</span>`)}</td></tr>`)}</tbody></table>`
    : !c.unread && c.captured ? html`<p>${t('annex.check.empty')}</p>` : '';
  return html`<section class="rpt-annexcheck">${head}${notes}${table}</section>`;
}

function registerPart(x, v) {
  const t = x.t;
  if (!v.attested.length) return html`<p>${t('annex.register.none')}</p>`;
  return html`<table class="rpt-annextab"><caption class="rpt-sr">${t('annex.sec.register')}</caption><thead><tr><th scope="col">${t('annex.col.control')}</th><th scope="col">${t('annex.col.who')}</th><th scope="col">${t('annex.col.role')}</th><th scope="col">${t('annex.col.document')}</th><th scope="col">${t('annex.col.date')}</th><th scope="col">${t('annex.col.expires')}</th></tr></thead><tbody>${v.attested.map(a => html`<tr><th scope="row"><span class="rpt-annexid">${a.id}</span> ${x.cname(a)}</th><td>${a.who || '–'}</td><td>${a.role || '–'}</td><td>${a.document || '–'}</td><td>${a.date ? t.date(a.date) : '–'}</td><td>${a.expires ? t.date(a.expires) : '–'}</td></tr>`)}</tbody></table>`;
}

function outsidePart(x, v) {
  const t = x.t;
  if (!v.outside.length) return html`<p>${t('annex.outside.none')}</p>`;
  return html`<p class="rpt-small rpt-muted">${t('annex.outside.lead', { count: v.outside.length })}</p><table class="rpt-annextab rpt-annextab--outside"><caption class="rpt-sr">${t('annex.sec.outside')}</caption><thead><tr><th scope="col">${t('annex.col.control')}</th><th scope="col">${t('annex.col.result')}</th></tr></thead><tbody>${v.outside.map(c => html`<tr><th scope="row"><span class="rpt-annexid">${c.id}</span> ${x.cname(c)}</th><td>${x.ch(c.word || 'NOT ASSESSED', { size: 'sm' })}</td></tr>`)}</tbody></table>`;
}

function engineLine(e) {
  if (!e) return '–';
  return [e.version && `Ops Portal ${e.version}`, e.commit && `(${String(e.commit).slice(0, 7)})`, (e.patches || []).length ? `+ ${e.patches.join(', ')}` : ''].filter(Boolean).join(' ');
}

function renderAnnex(doc, opts = {}) {
  const x = ctxOf(doc);
  const t = x.t;
  const v = doc.view;
  const T = ANNEX.totalsOf(v);
  const page = doc.pageSize === 'Letter' ? 'Letter' : 'A4';
  const css = `${opts.fonts === false ? '' : RH.fontCss()}\n${RH.reportCss()}\n${ANNEX_CSS}\n@page{size:${page === 'Letter' ? 'letter' : 'A4'};margin:${RH.PAGE_MARGIN}}`;
  const dir = t.en ? '' : raw(` dir="${t.dir}"`);
  const b = v.basis;
  const title = t('annex.title', { framework: v.framework.name });
  const report = doc.report || {};
  const out = html`<!doctype html>
<html lang="${t.en ? (doc.language || 'en-GB') : t.tag}"${dir} class="rpt--${page}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${RH.CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="Liongard Compliance Reports">
<title>${title}: ${doc.client}</title>
<style>${raw(css.replace(/<\/style/gi, '<\\/style'))}</style>
</head>
<body class="rpt rpt--${page}${report.draft ? ' rpt--draft' : ''}">
<div class="rpt-paper">
<main id="main" class="rpt-main">
<header class="rpt-annexhead">
<p class="rpt-cap">${t('annex.eyebrow')}</p>
<h1>${title}</h1>
<p class="rpt-client">${doc.client}</p>
<dl class="rpt-meta rpt-annexmeta">
<dt>${t('annex.meta.report')}</dt><dd>${report.title || '–'} · ${report.draft ? t('annex.meta.draft') : t('annex.meta.version', { version: report.version })}</dd>
<dt>${t('annex.meta.framework')}</dt><dd>${v.framework.name}${v.framework.version ? ` · ${t('annex.meta.pack', { version: v.framework.version })}` : ''}</dd>
<dt>${t('annex.meta.pulled')}</dt><dd>${b.pulledOn ? t.date(b.pulledOn) : '–'}${b.from && b.to ? ` · ${t('annex.meta.period', { from: t.date(b.from), to: t.date(b.to) })}` : ''}</dd>
<dt>${t('annex.meta.snapshot')}</dt><dd><code>${b.snapshotId}</code>${b.state === 'partial' ? ` · ${t('annex.meta.partial')}` : ''}</dd>
<dt>${t('annex.meta.method')}</dt><dd>${b.method || '–'} · ${engineLine(b.engine)}</dd>
<dt>${t('annex.meta.items')}</dt><dd>${t('annex.meta.itemsLine', { rows: T.rows, pass: T.pass, fail: T.fail, nodata: T.nodata })}</dd>
<dt>${t('annex.meta.hash')}</dt><dd><code class="rpt-annexhash">${doc.hash}</code></dd>
<dt>${t('annex.meta.prepared')}</dt><dd>${doc.msp || '–'}</dd>
</dl>
<p class="rpt-warn">${t('annex.namesWarning', { client: doc.client, people: T.people, devices: T.devices })}</p>
${b.state === 'partial' ? html`<p class="rpt-warn">${t('annex.partialWarning')}</p>` : ''}
</header>
<section class="rpt-annexsec" id="annex-read"><h2>${t('annex.sec.read')}</h2>
<ul class="rpt-annexlist">${t.list('annex.read').map(s => html`<li>${s}</li>`)}</ul>
</section>
<section class="rpt-annexsec" id="annex-index"><h2>${t('annex.sec.index')}</h2>
<p class="rpt-small rpt-muted">${t('annex.index.lead', { count: v.controls.length, unit: t.unit(v.framework.unit, v.controls.length) })}</p>
${controlIndex(x, v)}
</section>
<section class="rpt-annexsec" id="annex-items"><h2>${t('annex.sec.items')}</h2>
${v.checks.length ? v.checks.map((c, i) => checkPart(x, v, c, i)) : html`<p>${t('annex.index.none')}</p>`}
</section>
<section class="rpt-annexsec" id="annex-register"><h2>${t('annex.sec.register')}</h2>
<p class="rpt-small rpt-muted">${t('annex.register.lead')}</p>
${registerPart(x, v)}
</section>
<section class="rpt-annexsec" id="annex-outside"><h2>${t('annex.sec.outside')}</h2>
${outsidePart(x, v)}
</section>
<section class="rpt-annexsec" id="annex-integrity"><h2>${t('annex.sec.integrity')}</h2>
<p>${t('annex.integrity', { hash: doc.hash })}</p>
</section>
</main>
</div>
</body>
</html>
`;
  return t.dir === 'rtl' ? RH.isolateLtr(String(out)) : String(out);
}

function annexFooter(doc) {
  const t = I18N.translator(doc.language || 'en-GB');
  const v = doc.view;
  const left = t('annex.footer', { framework: v.framework.key || v.framework.name, client: doc.client, hash: String(doc.hash).slice(0, 16), snapshot: String(v.basis.snapshotId).slice(0, 8) })
    + (doc.report && doc.report.draft ? ` · ${t('annex.meta.draft')}` : '');
  const fonts = 'Arial,Helvetica,sans-serif';
  const dir = t.en ? '' : `direction:${t.dir};`;
  return `<div style="-webkit-print-color-adjust:exact;print-color-adjust:exact;font:11px ${fonts};${dir}color:#5B6B82;width:100%;padding:0 40px;display:flex;justify-content:space-between;gap:12px">` +
    `<span>${esc(left)}</span><span style="white-space:nowrap">${esc(t('render.footer.pageBefore'))}<span class="pageNumber"></span>${esc(t('render.footer.pageMiddle'))}<span class="totalPages"></span>${esc(t('render.footer.pageAfter'))}</span></div>`;
}

// CSV: one row per item per check, every row kept (no PDF cap). Formula-looking cells are prefixed with ' (as csv.js).
const cell = v => { let s = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
function annexCsv(docs) {
  const first = docs[0];
  const x = ctxOf(first || { language: 'en-GB' });
  const t = x.t;
  const rows = [['framework', 'controls', 'checkId', 'check', 'checkResult', 'item', 'itemType', 'valueRead', 'result', 'asOf', 'deviceId', 'identityId', 'systemId', 'launchpointId', 'sourceSystemIds', 'snapshotId', 'annexSha256'].map(k => t(`annex.csv.${k}`))];
  for (const doc of docs) {
    const v = doc.view;
    for (const c of v.checks) for (const r of c.rows) {
      const i = r.ids || {};
      rows.push([v.framework.name, c.controls.join('; '), c.key, x.checkName(c), x.sw(CHECK_WORD[c.status] || 'NO EVIDENCE'), r.t, x.kind(r.k), x.vals(r).join(' | '), x.sw(RESULT[r.r]),
        r.asOf || '', i.device || '', i.identity || '', i.system ?? '', i.lp ?? '', (r.src || []).join('; '), v.basis.snapshotId, doc.hash]);
    }
  }
  return `﻿${rows.map(r => r.map(cell).join(',')).join('\r\n')}\r\n`;
}

const ANNEX_CSS = `
.rpt-annexhead{margin-bottom:6mm}
.rpt-annexhead h1{font-size:22pt;margin:1mm 0 2mm}
.rpt-annexhead .rpt-client{font-size:15pt;font-weight:700;margin:0 0 4mm}
.rpt-annexhash{overflow-wrap:anywhere;font-size:8pt}
.rpt-annexsec{margin:0 0 7mm}
#annex-index>h2,#annex-items>h2{break-before:page;page-break-before:always}
.rpt-annexcheck>h3{break-before:auto}
.rpt-annexsec h2,.rpt-annexsec h3,.rpt-annexmeta{break-after:avoid;page-break-after:avoid}
.rpt-annexcheck{margin:0 0 6mm}
.rpt-annexcheck h3{display:flex;flex-wrap:wrap;gap:2mm;align-items:center}
.rpt-annexid{font-weight:900;color:var(--r-ink-soft,#33415C)}
.rpt-annexmeta{display:grid;grid-template-columns:max-content 1fr;gap:.6mm 4mm;font-size:var(--r-fs-small);margin:1mm 0 2.5mm}
.rpt-annexmeta dt{font-weight:700}.rpt-annexmeta dd{margin:0}
.rpt-annexlist{margin:0 0 3mm;padding-inline-start:5mm}
.rpt-annexlist li{margin:0 0 1.2mm}
.rpt-annextab{width:100%;border-collapse:collapse;font-size:var(--r-fs-small);table-layout:fixed}
.rpt-annextab thead{display:table-header-group}
.rpt-annextab tbody tr:first-child{break-before:avoid;page-break-before:avoid}
.rpt-annextab th,.rpt-annextab td{text-align:start;vertical-align:top;padding:1.3mm 1.6mm;border-bottom:0.5pt solid var(--r-rule-soft);overflow-wrap:anywhere}
.rpt-annextab thead th{border-bottom:0.75pt solid var(--r-rule)}
.rpt-annextab tr{break-inside:avoid}
.rpt-annextab--index th:nth-child(1){width:24%}.rpt-annextab--index th:nth-child(2){width:14%}.rpt-annextab--index th:nth-child(5){width:9%}
.rpt-annextab--items th:nth-child(1){width:5%}.rpt-annextab--items th:nth-child(2){width:21%}.rpt-annextab--items th:nth-child(3){width:27%}.rpt-annextab--items th:nth-child(4){width:17%}.rpt-annextab--items th:nth-child(5){width:11%}
.rpt-annextab--items .rpt-chip{white-space:normal;max-width:100%}
.rpt-annextab--outside th:nth-child(2){width:24%}
.rpt-annexval{display:block}
.rpt-annexids span{display:block;font-size:6.5pt;color:var(--r-ink-soft,#33415C)}
.rpt-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
`;

module.exports = { renderAnnex, annexFooter, annexCsv, PDF_ROW_CAP, RESULT };
