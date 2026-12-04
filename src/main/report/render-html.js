// ReportModel → one self-contained HTML document (WP9, spec D9, D13-D16, D22, "Report sections", AC-15, AC-16, AC-18,
// AC-24; UI designer §3; accessibility reviewer §1).
//
// renderHtml(model, { brand, fonts }) → string. Pure: the same model and brand give the same bytes (the issued
// version stores them, D7). No clock is read; every date printed comes from the model. The same string is
//   - the preview (an <iframe sandbox srcdoc> in the builder),
//   - the HTML export (single file: CSS, fonts and images inline, a CSP that allows no script and no fetch),
//   - the PDF source (WP10 writes it to a 0600 temp file and prints it from a script-free hidden window).
//
// How the rules are kept here:
//   - Every Liongard or MSP string goes through html`` (report/html.js), which escapes it. MSP prose goes through md()
//     (the D14 Markdown subset, escaped first). Images are only the MSP and client logos, as validated PNG/JPEG data:
//     URIs (D13); anything else is dropped (AC-16).
//   - MSP text prints only inside an element marked data-origin="msp", with a visible label saying whose it is
//     ("Commentary from <MSP>", "Finding raised by <MSP>", "Attested by <name>") (GR-6). Liongard results carry
//     data-origin="liongard". Statuses and counts are read only from model.locked (GR-1); nothing here computes one.
//   - Status chips: fixed word + glyph + pattern (glyphs.js, report.css). The MSP brand colour only fills the
//     --r-brand* tokens (brand.js), which no status rule reads (D16, GR-10).
//   - Locked content is always printed: the cover's "Not a certification" box and coverage lines, the Compliance basis
//     (always second), results, controls, Appendices A and B, the provenance line, pack versions, evidence dates and
//     the report ID and version (AC-15). A DRAFT watermark prints on every page until the report is issued (D7).
//   - Accessibility (AC-24): <html lang>, <title>, one h1 (the cover title), h2 per section, h3/h4/h5 below with no
//     skipped level, tables with <caption> and th scope, every img with alt, every status cell with its word, a skip
//     link and contents (screen only), DOM order = reading order.
//   - No percentage anywhere in a result (GR-5): bars and meters size by flex counts, and every number prints with its
//     denominator.
//   - i18n (foundation, 1 Dec 2026): every word this file prints comes from report/i18n/<code>.json for
//     model.meta.language (x.t). Status words stay English in the model and print through x.t.status with their exact
//     meaning; the chip's glyph and pattern come from the English word. <html lang dir> follow the language. Framework
//     text (pack names, control names, summaries) prints as the pack has it.
const fs = require('node:fs');
const path = require('node:path');
const { html, raw, md, join, dataImage, esc } = require('./html');
const { chip, controlChips, parseWord, KIND } = require('./glyphs');
const BRAND = require('./brand');
const I18N = require('./i18n');
// Locale text in element content: & < > escaped (quotes are plain text there, as in the English templates).
const textEsc = v => String(v == null ? '' : v).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);

const CSS_FILE = path.join(__dirname, 'report.css');
const FONT_DIR = path.join(__dirname, '..', '..', 'renderer', 'fonts');
const FONTS = [
  ['Lato', 400, 'lato-latin-400-normal.woff2'], ['Lato', 700, 'lato-latin-700-normal.woff2'], ['Lato', 900, 'lato-latin-900-normal.woff2'],
  ['IBM Plex Mono', 400, 'ibm-plex-mono-latin-400-normal.woff2'], ['IBM Plex Mono', 500, 'ibm-plex-mono-latin-500-normal.woff2'],
];
// The export's own policy (spec "Exports"): no script, no network, only inline styles, data: images and fonts.
const CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:";
// WP0: these margins match the printToPDF options, so the HTML printed from a browser paginates the same way.
const PAGE_MARGIN = '0.6in 0.55in 0.7in';

// Static assets, read once (bundled with the app under src/, so they are in the installer).
let cssCache = null, fontCache = null;
const reportCss = () => (cssCache = cssCache || fs.readFileSync(CSS_FILE, 'utf8'));
function fontCss() {
  if (fontCache != null) return fontCache;
  fontCache = FONTS.map(([family, weight, file]) => {
    const b64 = fs.readFileSync(path.join(FONT_DIR, file)).toString('base64');
    return `@font-face{font-family:"${family}";font-style:normal;font-weight:${weight};font-display:block;src:url(data:font/woff2;base64,${b64}) format("woff2")}`;
  }).join('\n');
  return fontCache;
}

// ---------- Small formatters (no Date object for English: ISO strings are split, so no time zone can move a day) ----------
// dateOf(iso, lang): the English forms ('en-US' → "Nov 30, 2026", else "30 Nov 2026"); another language uses
// Intl.DateTimeFormat in UTC (i18n translator.date).
const dateOf = (iso, lang = 'en-GB') => I18N.translator(lang === 'en-US' ? 'en-US' : /^en\b/.test(String(lang)) ? 'en-GB' : lang).date(iso);
const VERTICALS = ['healthcare', 'finance', 'retail', 'publicSector', 'criticalInfra', 'legal', 'education', 'defence', 'general'];
const SYSTEMS = ['endpoints', 'identity', 'network', 'domains', 'cloud'];
const BUCKETS = ['real', 'coverage', 'framework', 'msp'];
// FIX-A A8: inspector health (vendored engine/panels/inspectors.js words) → Appendix A "Schedule" words. The vendored
// file is frozen, so the mapping lives here. A launchpoint with no schedule reads "Not scheduled" whatever its health.
// The ids print through i18n (render.schedule.<id>); SCHEDULE and scheduleWord keep the English words for callers.
const SCHEDULE_ID = Object.freeze({ Fresh: 'onSchedule', Due: 'overdue', Stale: 'overdue', Failing: 'failing', Inactive: 'notScheduled' });
const scheduleId = (health, every) => (every === 'Not scheduled' && health !== 'Failing' ? 'notScheduled' : Object.hasOwn(SCHEDULE_ID, health) ? SCHEDULE_ID[health] : 'notScheduled');
const EN = I18N.EN;
const SCHEDULE = Object.freeze(Object.fromEntries(Object.entries(SCHEDULE_ID).map(([k, id]) => [k, EN()(`render.schedule.${id}`)])));
const scheduleWord = (health, every) => EN()(`render.schedule.${scheduleId(health, every)}`);

// ---------- Model readers ----------
function ctxOf(model, opts) {
  const t = I18N.translator(model.meta.language || 'en-GB');
  const lang = t.tag;
  const page = model.meta.pageSize === 'Letter' ? 'Letter' : 'A4';
  const L = model.locked;
  const brandIn = (opts && opts.brand) || {};
  const slot = BRAND.brandSlot(brandIn.color || null);
  const mspName = model.msp.name || brandIn.name || '';
  const logo = brandIn.logo && dataImage(brandIn.logo.src) ? { src: brandIn.logo.src, alt: brandIn.logo.decorative ? '' : String(brandIn.logo.alt || t('render.logoAlt', { who: mspName || t('render.itProvider') })), decorative: !!brandIn.logo.decorative } : null;
  const clientLogo = brandIn.clientLogo && dataImage(brandIn.clientLogo.src) ? { src: brandIn.clientLogo.src } : null;
  const fw = id => L.frameworks.find(f => f.id === id) || { id, name: id, unit: 'controls' };
  const primary = fw(model.meta.primary || (L.frameworks[0] && L.frameworks[0].id));
  // Must-fix report-content: NOT ASSESSED prints as "NOT TESTED BY LIONGARD" (the word in the model, the chip's class,
  // glyph and pattern stay NOT ASSESSED).
  const sw = w => String(w).split(' · ').map(p => (p === 'NOT ASSESSED' ? t('render.status.notTested') : t.status(p))).join(' · ');
  // The frameworks of the whole report, for the running header and the PDF title (no CE header on PCI pages).
  // Full names (a short form would cut the pack's own words); a framework with no current evidence reads as
  // "Evidence readiness: <framework>".
  const fwTitle = f => (f && f.monitoring && f.monitoring.readiness === 'none' && f.monitoring.title ? f.monitoring.title : (f || {}).name || '');
  const fwLabel = L.frameworks.length ? L.frameworks.map(fwTitle).join(' · ') : primary.name;
  return {
    fwLabel, fwTitle,
    model, L, lang, page, slot, logo, clientLogo, mspName, who: mspName || t('render.yourItProvider'), fw, primary, t,
    disclaimer: typeof brandIn.disclaimer === 'string' ? brandIn.disclaimer : '',
    n: key => { const v = L.facts[key]; return Number.isFinite(v) ? v : 0; },
    date: iso => t.date(iso),
    num: v => (typeof v === 'number' ? t.num(v) : v),
    ctl: key => L.controls[key] || null,
    chk: key => L.checks[key] || null,
    sw,
    // Chips print the word in the report language; the class, glyph and pattern come from the English word.
    chip: (word, o = {}) => chip(word, { ...o, label: sw }),
    chips: (c, o = {}) => controlChips(c, { ...o, label: sw }),
    // Text with **bold** in the locale string: the template is escaped as text (& < >; quotes are text in an element),
    // then the bold marks become <strong>; string parameters are escaped in full on their own (never read for marks),
    // numbers are formatted for the locale.
    tm: (key, params = {}) => {
      const slots = [];
      const p = {};
      for (const [k, v] of Object.entries(params)) {
        if (typeof v === 'number') p[k] = v;
        else { p[k] = `\uE000${slots.length}\uE001`; slots.push(v); }
      }
      const s = textEsc(t(key, p)).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\uE000(\d+)\uE001/g, (a, i) => esc(slots[Number(i)] ?? ''));
      return raw(s);
    },
    // A sentence another module wrote in English (roll-up, recency, exclusions): printed in the report language.
    src: v => t.src(v),
    // i18n-qa: the full stop the code itself adds between or after sentences ("。" in Japanese and Chinese, no space).
    stop: /^(ja|zh)$/.test(t.code) ? '。' : '.',
    sep: /^(ja|zh)$/.test(t.code) ? '。' : '. ',
    // i18n-qa (owner decision 3): a control's name and summary in the framework owner's official translation where one
    // exists for this language (i18n/frameworks/<code>.json: NIS2, DORA, GDPR from EUR-Lex), else the pack's English.
    cname: c => (officialRow(t, c) || {}).name || c.name,
    csum: c => { const o = officialRow(t, c); return o && o.text && sameText(o.text) !== sameText(o.name || c.name) ? o.text : c.summary; },
  };
}

// i18n-qa: official framework text per locale (i18n/frameworks/<code>.json), read once. Shapes differ a little between
// the files ({ <pack>: { rows } } or { packs: { <pack>: { rows } } }); only a row's own `name` and `text` are used.
const OFFICIAL_DIR = path.join(__dirname, 'i18n', 'frameworks');
const officialCache = new Map();
function officialOf(code) {
  if (!/^[a-z]{2,3}$/.test(String(code || ''))) return null;
  if (!officialCache.has(code)) {
    let j = null;
    try { j = JSON.parse(fs.readFileSync(path.join(OFFICIAL_DIR, `${code}.json`), 'utf8')); } catch { j = null; }
    officialCache.set(code, j);
  }
  return officialCache.get(code);
}
function officialRow(t, c) {
  if (!c || t.en) return null;
  const j = officialOf(t.code);
  if (!j) return null;
  const pk = (j.packs && j.packs[c.packId]) || j[c.packId];
  const row = pk && pk.rows && Object.hasOwn(pk.rows, c.id) ? pk.rows[c.id] : null;
  return row && (typeof row.name === 'string' || typeof row.text === 'string') ? row : null;
}
const sameText = s => String(s || '').replace(/[\s.;:,]+$/u, '').trim().toLowerCase();

// ---------- Framework-native presentation (spec 2026-12-01 S1-S19; package render) ----------
// Everything here reads `report` (pack.report carried by the model) and its `view`, never a pack id (G8). A framework
// whose pack has no report block gets none of it and prints as before. Statuses still come only from model.locked
// (GR-1): these helpers print words the model already holds.
const repOf = (x, packId) => (x.fw(packId) || {}).report || null;
// i18n-qa (hard rule): the pack's "Not an official <form>" line, translated faithfully (pack.<id>.notOfficial). In the
// pack box (About this report) the pack's English line follows the translation (the English is the reference); the
// cover prints the translation only, so it still fits one page. English prints the pack's line alone, as before.
const notOfficialOf = (x, packId, english, { cover = false } = {}) => {
  const tr = x.t.data(`pack.${packId}.notOfficial`, english);
  if (x.t.en || tr === english) return html`${english}`;
  return cover ? html`${tr}` : html`${tr}<span class="rpt-notofficial-en" lang="en" dir="ltr">${english}</span>`;
};
// A row noun inside a sentence: lower case, except in German, where a noun keeps its capital (i18n-qa).
const lowerNoun = (t, noun) => (t.en ? noun.toLowerCase() : t.code === 'de' ? noun : noun.toLocaleLowerCase(t.tag));
// The pack's row noun ("Measure", "Article") in the report language (noun.<rowNoun>; English keeps the pack's word).
const nounOf = (x, packId) => { const n = (repOf(x, packId) || {}).rowNoun; return n ? x.t.data(`noun.${n}`, n) : x.t('render.col.requirement'); };
// Column headers and titles per view. Our status chip stays the primary result everywhere (D16); the header says whose
// result it is (owner Q1).
const RESULT_HEADER = x => x.t('model.resultHeader');
const VIEW_TITLE = Object.freeze({ soa: 'render.view.soa', profile: 'render.view.profile' });
const VIEW_NOTE = Object.freeze({ profile: 'render.viewNote.profile' });
const PROMPTS = Object.freeze(['render.prompt.met', 'render.prompt.how', 'render.prompt.found', 'render.prompt.why']);   // S9
const BADGE = Object.freeze({ R: 'R', A: 'A', Standard: 'Standard' });
function headersOf(x, rep, view) {
  const t = x.t;
  if (!rep) return [t('render.col.id'), t('render.col.requirement'), t('render.col.result'), t('render.col.detail')];
  const noun = rep.rowNoun ? t.data(`noun.${rep.rowNoun}`, rep.rowNoun) : t('render.col.requirement');
  if (view === 'soa') return [t('render.col.ref'), noun, RESULT_HEADER(x), t('render.col.evidence')];
  if (view === 'profile') return [t('render.col.identifier'), noun, RESULT_HEADER(x), t('render.col.practices')];
  return [t('render.col.id'), noun, RESULT_HEADER(x), t('render.col.detail')];
}
// Q7: client-to-complete fields (blank) only where the template asks for them (auditor), never in the client PDF.
const TEMPLATE_FLAGS = Object.freeze({ qbr: require('./templates/qbr.json'), auditor: require('./templates/auditor.json') });
const clientColumnsOn = m => !!(TEMPLATE_FLAGS[m.meta.template] || {}).clientColumns;
const clientColumnsOf = (x, view) => ((require('./model').CLIENT_COLUMN_KEYS || {})[view] || []).map(k => x.t(`model.clientColumn.${k}`));

// ---------- Shared pieces ----------
// The control's ID with its framework, e.g. "A7.R4" in Cyber Essentials. A pack's display prefix (ISO "A.") applies
// to the printed ID only; keys and the stored ID are unchanged (S4, S10).
const idText = c => (c ? c.displayId || c.id : '');
const idOf = c => html`<span class="rpt-id">${idText(c)}</span>`;
// S4: the framework's own reference and badge under the ID, in mono small type (keeps the 4-column A4 table).
const refLine = c => (c && (c.xref || c.badge)
  ? html`<span class="rpt-xref">${c.badge ? html`<span class="rpt-badge">${BADGE[c.badge] || c.badge}</span>` : ''}${c.badge && c.xref ? ' ' : ''}${c.xref || ''}</span>` : '');
const idCell = c => html`${idOf(c)}${refLine(c)}`;
// Lines under the chip (S5d, S9, S11, S12): client-owned "Suggested …" (never an assessor term, G6), the checks rating,
// the strategy's indicative line and the automatic-fail marker.
function chipNotes(x, rep, c) {
  if (!rep) return '';
  const out = [];
  if (c.suggested && rep.vocab && rep.vocab.owner === 'client' && c.suggested.term) out.push(html`<span class="rpt-suggest">${c.suggested.label}: ${c.suggested.term}</span>`);
  if (c.checkRating && c.checkRating.text) out.push(html`<span class="rpt-rating">${x.t('render.rating', { text: c.checkRating.text })}</span>`);
  if (c.indicative) out.push(html`<span class="rpt-indic">${c.indicative}</span>`);
  if (c.autoFailText) out.push(html`<span class="rpt-autofail">${c.autoFailText}</span>`);
  return out;
}
// The result cell: the chips, or for a principal requirement with sub-requirements "see sub-requirements" (S8, Q4).
function resultCell(x, rep, c, size) {
  if (rep && c.subRows && c.subRows.length && c.principalText) return html`<span class="rpt-seesub">${c.principalText}</span>`;
  return html`<span class="rpt-chips">${x.chips(c, size ? { size } : {})}</span>${chipNotes(x, rep, c)}`;
}
// S15 and S14 detail for a framework with a report block: evidence type and EV refs; the CE+ preparation list.
function evidenceLine(x, rep, c) {
  if (!rep || !c.evidenceType) return '';
  const refs = c.evRefs || [];
  return html`<p class="rpt-evref">${x.t('render.evidenceLabel')} ${c.evidenceType}${refs.length ? html` · <span class="rpt-mono">${refs.join(', ')}</span>` : ''}</p>`;
}
function prepList(x, rep, c) {
  if (!rep || !(c.prep || []).length) return '';
  return html`<div class="rpt-prep"><p class="rpt-prep-h">${x.t('render.prepLabel')}</p><ul>${c.prep.map(p => html`<li>${p}</li>`)}</ul></div>`;
}
// Control references grouped by framework: "Cyber Essentials v3.3: A7.R4, A7.R3 · CIS Controls v8.1 (IG1): 6.5".
function refsByFramework(x, keys) {
  const by = new Map();
  for (const k of keys || []) { const c = x.ctl(k); if (!c) continue; if (!by.has(c.packId)) by.set(c.packId, []); by.get(c.packId).push(c); }
  if (!by.size) return html`<span class="rpt-muted">${x.t('render.noFrameworkControl')}</span>`;
  return join([...by].map(([id, cs]) => html`<span>${x.fw(id).name}: ${join(cs.map(c => idOf(c)), ', ')}</span>`), raw(' · '));
}

// An MSP text block (GR-6): labelled, attributed, inside data-origin="msp". A template block (the rule-written starter)
// is labelled as such and is not MSP text.
function textBlock(x, b, { heading = null } = {}) {
  if (!b || !b.text) return '';
  const msp = b.origin !== 'template';
  const carried = b.carried ? html`<span class="rpt-carried">${b.carried.label}${b.carried.statusChanged ? x.t('render.block.resultChanged') : ''}</span>` : '';
  const changed = b.evidenceChanged ? html`<p class="rpt-small"><strong>${x.t('render.noteLabel')}</strong> ${x.t('render.block.evidenceChanged')}</p>` : '';
  const by = msp && (b.author || b.at) ? html`<span class="rpt-by">${b.author}${b.author && b.at ? ', ' : ''}${x.date(b.at)}</span>` : '';
  return html`<div class="${msp ? 'rpt-msp' : 'rpt-template'}" data-origin="${msp ? 'msp' : 'template'}"><span class="rpt-label">${b.label}</span>${carried}${heading}${md(b.text)}${changed}${by}</div>`;
}

// The overlay recorded on a control (attestation or accepted risk), always labelled as recorded by the MSP.
function markLine(x, c) {
  const m = c && c.mark;
  const t = x.t;
  if (!m) return '';
  if (m.kind === 'risk') {
    return html`<div class="rpt-msp" data-origin="msp"><span class="rpt-label">${m.label || t('render.mark.riskAccepted')}${m.expired ? t('render.mark.expiredTag') : ''}</span><p>${t(m.expired ? 'render.mark.expiredOn' : 'render.mark.acceptedUntil', { date: x.date(m.until) })}${m.reason ? html`: ${m.reason}` : ''}${m.compensating ? html`${t('render.mark.compensating')} ${m.compensating}` : ''}${t('render.mark.stillFail')}</p><span class="rpt-by">${t('render.recordedBy', { who: x.who })}</span></div>`;
  }
  const sup = m.superseded ? html`<p><strong>${t('render.mark.supersededLabel')}</strong> ${t('render.mark.superseded')}</p>` : '';
  return html`<div class="rpt-msp" data-origin="msp"><span class="rpt-label">${m.label || t('render.mark.attested')}${m.expired ? t('render.mark.expiredTag') : ''}</span><p>${m.role ? html`${m.role}. ` : ''}${m.document ? html`${t('render.mark.document', { document: m.document })} ` : ''}${t(m.expired ? 'render.mark.statedExpired' : 'render.mark.statedExpires', { date: x.date(m.date), until: x.date(m.until) })}</p>${sup}<span class="rpt-by">${t('render.recordedBy', { who: x.who })}${m.via ? html`${t('render.mark.via', { via: m.via })}` : ''}</span></div>`;
}

// Why a control reads as it does, from locked values only.
function detailLines(x, c, { full = false, noWhy = false, techRows = false } = {}) {
  const out = [];
  const t = x.t;
  // Must-fix report-content: a reason a check line below already prints (e.g. the unmanaged-endpoints cap) is not
  // repeated as a control line of its own.
  const tested = ['full', 'partial'].includes(c.rating);
  const norm = v => String(v || '').replace(/[.。\s]+$/u, '').trim().toLowerCase();
  const checkWhys = new Set(tested ? (c.checks || []).map(k => x.chk(k)).filter(Boolean).map(k2 => norm(k2.reason || k2.reasonText)).filter(Boolean) : []);
  const fresh = r => !checkWhys.has(norm(x.src(r)));
  if (c.why && !noWhy && fresh(c.why)) out.push(html`<p>${cap1(x.src(c.why))}</p>`);
  if (c.status === 'inpart') out.push(html`<p>${t('render.detail.inpart')}</p>`);
  if (c.statements) out.push(html`<p>${t('render.detail.statements', { text: c.statements.text, lccs: c.statements.lccs.join(', ') })}</p>`);   // FIX-A A4
  for (const r of (c.reasons || []).filter(fresh)) out.push(html`<p>${cap1(x.src(r))}</p>`);
  if (['full', 'partial'].includes(c.rating)) {
    for (const k of c.checks || []) {
      const k2 = x.chk(k);
      if (!k2) continue;
      const age = full && x.model.meta.evidenceTimestamps && Number.isFinite(k2.days) ? html`${t('render.detail.age', { count: k2.days })}${k2.tools.length ? html` (${k2.tools.join(', ')})` : ''}` : '';
      // L6: a partial check whose count shows nothing failing prints its reason here, control by control.
      const why = k2.reason || k2.reasonText;   // Must-fix: the engine's reason text (e.g. unmanaged devices)
      out.push(html`<p>${k2.name}: ${k2.population || x.sw(k2.word)}${age}${why ? html`${x.sep}${why}` : ''}</p>`);
    }
  }
  // Must-fix report-content (frameworks contract): a row's context check prints beside it, never scored
  // ("Endpoints seen: 13 of 40 endpoints seen are managed; the other 27 are not tested here").
  // A row whose device check already carries the unmanaged-endpoints cap says it there; no second context line.
  const capped = (c.checks || []).some(k => (x.chk(k) || {}).estateCap);
  for (const k of capped ? [] : c.context || []) {
    const k2 = x.chk(k);
    if (!k2 || !k2.pop || !Number.isFinite(k2.pop.inScope) || k2.unread || k2.status === 'none') continue;
    const rest = Math.max(0, k2.pop.inScope - k2.pop.passing);
    out.push(html`<p class="rpt-context">${x.t('render.context', { name: k2.name, population: k2.population })}${rest ? html`${x.sep}${x.t('render.contextRest', { count: rest })}` : x.stop}</p>`);
  }
  // engine-truth M6: the pack's caveats on a row Liongard tests (e.g. MFA is read as registration, not enforcement).
  // Left out where the row's gap text (which carries the same sentence) prints beside it.
  const gapShown = full || (techRows && x.model.meta.edition === 'technical');
  if (['full', 'partial'].includes(c.rating)) for (const cv of (c.caveats || []).filter(v => !(gapShown && String(c.gap || '').includes(v)))) out.push(html`<p class="rpt-caveat rpt-small"><strong>${t('render.ctl.caveat')}</strong> ${cv}</p>`);
  // Technical edition: what Liongard tested and what it cannot see, on every framework's rows (the E8 view is the model).
  if (techRows && x.model.meta.edition === 'technical' && x.model.meta.rows !== 'expanded') {
    if (c.tested && ['full', 'partial'].includes(c.rating)) out.push(html`<p class="rpt-howtested"><strong>${x.t('render.ctl.tested')}:</strong> ${c.tested}</p>`);
    if (c.gap) out.push(html`<p class="rpt-howtested"><strong>${x.t('render.ctl.notCovered')}:</strong> ${c.gap}</p>`);
  }
  return out;
}

// The legend's meaning of a status word (the base word, without AGING / STALE).
const meaningOf = (x, w) => { const b = parseWord(w).base; return ((x.L.legend || []).find(l => l.word === b) || {}).meaning || x.sw(b); };

// Number cell.
const numCell = (x, v) => html`<td class="rpt-n">${x.num(v)}</td>`;

// The running header drawn in the flow at each section start (D9: the printToPDF header is empty). It repeats what the
// cover says, so it is hidden from assistive technology.
// Must-fix report-content: the header names the framework(s) of the content under it: every framework of the report on
// shared sections, the one framework on each framework block of the outside-view and control sections.
function runhead(x, label = x.fwLabel) {
  const m = x.model;
  const left = x.logo ? html`<img src="${raw(x.logo.src)}" alt="">` : html`<span class="rpt-rh-msp">${x.mspName}</span>`;
  return html`<div class="rpt-runhead" aria-hidden="true">${left}<span class="rpt-rh-mid">${m.client.name}${m.client.name ? ' · ' : ''}${label}</span><span class="rpt-rh-end">${x.t('render.runhead.version', { version: m.meta.version })}${m.meta.draft ? x.t('render.draftTag') : ''}</span></div>`;
}

// Must-fix report-content (UI designer issue 3): only the summary, the controls and the first appendix start a new page
// (render pass sets `x.pageIds`); the other sections flow on after a gap.
function section(x, s, body, { intro = null, head = x.fwLabel } = {}) {
  const page = x.pageIds && x.pageIds.has(s.id) ? ' rpt-sec--page' : '';
  return html`<section class="rpt-sec rpt-sec--${s.id}${page}" id="sec-${s.id}" aria-labelledby="h-${s.id}">${runhead(x, head)}<h2 id="h-${s.id}">${s.title}</h2>${intro ? html`<p class="rpt-intro">${intro}</p>` : ''}${body}</section>`;
}

// ---------- Must-fix report-content: "Not monitored by Liongard" ----------
// The eye-off mark: with the word, never colour alone (UI designer C).
const EYE_OFF = raw('<svg class="rpt-glyph rpt-eyeoff" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false"><path d="M1.2 6c1.3-2.2 3-3.3 4.8-3.3S9.5 3.8 10.8 6c-1.3 2.2-3 3.3-4.8 3.3S2.5 8.2 1.2 6z" fill="none" stroke="currentColor" stroke-width="1.1"/><circle cx="6" cy="6" r="1.5" fill="none" stroke="currentColor" stroke-width="1.1"/><path d="M2 10.6L10 1.4" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>');
const outMark = x => html`<span class="rpt-outmark">${EYE_OFF}${x.t('render.out.label')}</span>`;
// Re-check: the same mark, small, on a compact not-monitored line.
const outMarkSm = x => html`<span class="rpt-outmark rpt-outmark--sm">${EYE_OFF}${x.t('render.out.label')}</span>`;
const monOf = (x, packId) => (x.fw(packId) || {}).monitoring || null;
// The framework's coverage statement: the three numbers (tested in part, outside Liongard's view, population).
function coverageLines(x, mon, { cls = 'rpt-covlines' } = {}) {
  if (!mon) return '';
  const l = mon.lines || {};
  return html`<p class="${cls}" data-origin="liongard">${l.tested}${l.noData ? html` ${l.noData}` : ''}${l.outside ? html` ${l.outside}` : ''}${l.population ? html` <strong>${l.population}</strong>` : ''}</p>`;
}
const readinessOf = (x, packId) => { const m = monOf(x, packId); return m ? m.readiness : null; };
// Re-check: a model sentence with **bold** counts (warnLow, warnFew): escaped in full, then the marks become <strong>.
const boldText = v => raw(esc(String(v == null ? '' : v)).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>'));
// Re-check (UI N6): a detail line never starts in lower case ("not every device could be read").
const cap1 = v => { const s2 = String(v == null ? '' : v); return s2 ? s2[0].toLocaleUpperCase() + s2.slice(1) : s2; };

// The MSP's cover title, its " · " parts kept whole on a line (no "CIS-IG1, HIPAA, / CSF" breaks). Text unchanged.
function titleParts(heading) {
  const parts = String(heading == null ? '' : heading).split(' · ');
  return join(parts.map(p => nowrap(p)), raw(' · '));
}
// A short run stays on one line; a long one may wrap (it would overflow the page otherwise).
const NOWRAP_MAX = 34;
const nowrap = p => (String(p).length <= NOWRAP_MAX ? html`<span class="rpt-nw">${p}</span>` : html`${p}`);

// ---------- 1. Cover ----------
// Must-fix one-report-per-framework: one framework's own report names the reports built from the same draft and
// snapshot ("Sibling reports from the same evidence: PCI DSS v4.0.1, GDPR …"). No cross-reference inside the content.
function siblingsRow(x, { snapshot = false } = {}) {
  const sib = (x.model.meta && x.model.meta.siblings) || [];
  if (!sib.length) return '';
  return html`<dt>${x.t('render.siblings.label')}</dt><dd class="rpt-siblings" data-origin="liongard">${join(sib.map(r => html`<span>${r.name} <span class="rpt-mono rpt-muted">(${String(x.model.meta.parentReportId || r.reportId).slice(0, 8)}-${r.suffix || ''})</span></span>`), raw(', '))}${snapshot ? html`<br><span class="rpt-small">${x.t('render.siblings.same', { snapshot: x.L.basis.snapshotId || '' })}</span>` : ''}</dd>`;
}

function cover(x, s) {
  const m = x.model;
  const t = x.t;
  const stripe = x.slot.band === 'stripe';
  const logo = x.logo
    ? html`<span class="rpt-logo-plate"><img class="rpt-logo" src="${raw(x.logo.src)}" alt="${x.logo.alt}"></span>`
    : x.mspName ? html`<span class="rpt-msp-name">${x.mspName}</span>` : '';
  const eyebrow = s.period ? html`<p class="rpt-eyebrow" data-origin="msp">${s.period}</p>` : html`<p class="rpt-eyebrow">${t('render.cover.evidenceAsOf', { date: x.date(s.evidenceAsOf) })}</p>`;
  const where = [s.vertical ? (VERTICALS.includes(s.vertical) ? t(`render.vertical.${s.vertical}`) : s.vertical) : '', (s.regions || []).join(', ')].filter(Boolean).join(' · ');
  // The "Not a certification" box: its first sentence in bold. The model splits it (notCertificationLead/Rest); an
  // older model keeps the English split on ". ".
  const nl = t('model.notCertificationLead'), nr = t('model.notCertificationRest');
  const [lead, rest] = s.notCertification === `${nl} ${nr}` ? [nl, nr] : (([a, ...r]) => [`${a}.`, r.join('. ')])(String(s.notCertification).split('. '));
  const supersedes = s.supersedes ? html`${t('render.cover.supersedes', { version: s.supersedes.version })}${s.supersedes.reason ? html`: <span data-origin="msp">${s.supersedes.reason}</span>` : ''}${t('render.cover.supersedesEnd')}` : '';
  const names = m.meta.names ? html`<p class="rpt-warn">${m.meta.names.warning} ${t('render.cover.personalData')}</p>` : '';
  // L12: the cover is always one page. 3 or more frameworks get the compact cover (2-column coverage list, report.css).
  const nfw = s.frameworks.length;
  // S2b: a cover that prints "Mapped to … terms" lines is set a little tighter (report.css rpt-cover--native).
  const native = s.frameworks.some(f => { const r = repOf(x, f.packId); return r && r.notOfficial; });
  // Must-fix report-content: the frameworks in full names on a line of their own under the MSP's title (a framework
  // with no current evidence reads "Evidence readiness: <framework>").
  const fwLine = html`<p class="rpt-cover-fws" data-origin="liongard">${join(s.frameworks.map(f => nowrap((monOf(x, f.packId) || {}).readiness === 'none' ? monOf(x, f.packId).title : f.name)), raw(' · '))}</p>`;
  const warnings = s.frameworks.map(f => monOf(x, f.packId)).filter(mo => mo && mo.warning);
  // With 2 or more, the band's line names them all and the meta list leaves the row out (catalogue versions are in
  // Appendix A), so the cover still fits one page with the three-number coverage sentences.
  const fwMeta = join(s.frameworks.map(f => html`<span>${f.name}<span class="rpt-muted">${t('render.cover.catalogue', { version: f.version })}</span></span>`), raw('<br>'));
  // The population line is the same for every framework that reads devices: printed once under the coverage list
  // (each framework's first page repeats it in full).
  const pops = [...new Set(s.frameworks.map(f => (monOf(x, f.packId) || { lines: {} }).lines.population).filter(Boolean))];
  return html`<section class="rpt-sec rpt-cover rpt-cover--fw${Math.min(Math.max(nfw, 1), 4)}${nfw >= 3 ? ' rpt-cover--compact' : ''}${native ? ' rpt-cover--native' : ''}" id="sec-cover" aria-labelledby="h-title">
<div class="rpt-band${stripe ? ' rpt-band--stripe' : ''}">${logo}${eyebrow}<h1 id="h-title" data-origin="msp">${titleParts(s.heading)}</h1>${fwLine}${m.meta.draft ? html`<p class="rpt-draftflag">${t('render.cover.draftFlag')}</p>` : ''}</div>
<div class="rpt-for">${x.clientLogo ? html`<img class="rpt-logo" src="${raw(x.clientLogo.src)}" alt="">` : ''}<div><span class="rpt-cap">${t('render.preparedFor')}</span><p class="rpt-client">${s.client || t('render.client')}</p></div></div>
<dl class="rpt-meta">
${nfw >= 2 ? '' : html`<dt>${t('render.cover.frameworks')}</dt><dd>${fwMeta}</dd>`}
${where ? html`<dt>${t('render.cover.sectorRegion')}</dt><dd>${where}</dd>` : ''}
<dt>${t('render.cover.evidence')}</dt><dd>${t('render.cover.liongardDataAsOf', { date: x.date(s.evidenceAsOf) })}</dd>
<dt>${t('render.preparedBy')}</dt><dd>${x.mspName ? html`${x.mspName}` : ''}${s.preparedBy ? html`${x.mspName ? ' · ' : ''}<span data-origin="msp">${s.preparedBy}</span>` : ''}${!x.mspName && !s.preparedBy ? '–' : ''}</dd>
<dt>${t('render.version')}</dt><dd>${x.num(s.version)}${m.meta.draft ? t('render.cover.draftParen') : ''}${supersedes}</dd>
<dt>${t('render.reportId')}</dt><dd class="rpt-mono">${m.meta.reportId}</dd>

${siblingsRow(x)}
</dl>
${names}
<p class="rpt-cap" id="cov-l">${t('render.cover.coverageMon')}</p>
<ul class="rpt-coverage" aria-labelledby="cov-l">${s.frameworks.map(f => {
    const ev = x.n(f.coverage.evidenced), tot = x.n(f.coverage.total);
    const rep = repOf(x, f.packId);   // S2b: "Mapped to <framework> terms; not <official form>" under the coverage line
    const mo = monOf(x, f.packId);
    // Must-fix report-content: three segments (tested, no data, not monitored) and their counts in words under the bar.
    const out = mo ? mo.outside : 0, nod = mo ? Math.max(0, tot - ev - out) : Math.max(tot - ev, 0);
    const seg = (cls, v) => (v > 0 ? html`<span class="${cls}" style="flex:${v} ${v} 0"></span>` : '');
    // With 2 or more frameworks the caption is left out: the sentence beside the bar gives the same counts.
    const caption = mo && nfw < 2 ? html`<span class="rpt-meter-cap">${x.t('render.cover.meterCaption', { tested: ev, noData: nod, out })}</span>` : '';
    return html`<li data-origin="liongard"><span><span class="rpt-fw">${f.name}</span><br>${f.coverage.line}${mo && mo.lines.outside ? html` ${mo.lines.outside}` : ''}${mo && mo.lines.population && pops.length > 1 ? html` ${mo.lines.population}` : ''}${rep && rep.notOfficial ? html`<span class="rpt-notofficial">${notOfficialOf(x, f.packId, rep.notOfficial, { cover: true })}</span>` : ''}</span><span class="rpt-meterwrap"><span class="rpt-meter" aria-hidden="true">${seg('rpt-meter-on', ev)}${seg('rpt-meter-nodata', nod)}${seg('rpt-meter-out', out)}</span>${caption}</span></li>`;
  })}</ul>
${pops.length === 1 && !warnings.length ? html`<p class="rpt-small rpt-covpop" data-origin="liongard"><strong>${pops[0]}</strong></p>` : ''}
${warnings.length ? html`<div class="rpt-warn rpt-lowcov" role="note">${pops.length === 1 ? html`<p class="rpt-covpop">${pops[0]}</p>` : ''}<ul class="rpt-lowcov-list">${warnings.map(mo => html`<li>${boldText(mo.warning)}</li>`)}</ul></div>` : ''}
<div class="rpt-notcert" role="note"><strong>${lead}</strong>${rest}${x.tm('render.cover.aboutLater')}</div>
<div class="rpt-cover-foot"><span class="rpt-class" data-origin="msp">${s.classification}</span><span>${s.provenance}</span></div>
</section>`;
}

// L19 (report-content-2, additive): the one inspector definition, "80 inspectors configured · 70 active".
const inspectorsLabel = x => (x.L.basis.inspectors && x.L.basis.inspectors.line ? x.t('render.sources.label', { line: x.L.basis.inspectors.line }) : x.t('render.sources.labelPlain'));

// i18n (owner decisions 2 and 3): a report in another language says, on About this report, that its wording is a
// machine translation not yet reviewed (in that language and in English), and that framework text stays in the
// framework's official English. English prints neither.
function languageNotes(x) {
  if (x.t.en) return '';
  const st = I18N.statusOf(x.model.meta.language);
  const en = I18N.EN();
  const machine = st.reviewed ? '' : html`<p class="rpt-note rpt-langnote" data-origin="liongard"><strong>${x.t('render.lang.machineLabel')}</strong> ${x.t('render.lang.machine')}<br><span lang="en" dir="ltr">${en('render.lang.machineLabel')} ${en('render.lang.machine')}</span></p>`;
  // Frameworks with the owner's official translation in this language (i18n-qa): the line names them.
  const official = x.L.frameworks.filter(f => Object.values(x.L.controls).some(c => c.packId === f.id && (officialRow(x.t, c) || {}).name));
  const fwLine = official.length ? x.t('render.lang.frameworkOfficial', { frameworks: official.map(f => f.name).join(', ') }) : x.t('render.lang.frameworkEnglish');
  return html`${machine}<p class="rpt-small rpt-muted rpt-fwenglish" data-origin="liongard">${fwLine}</p>`;
}

// ---------- 2. About this report (Compliance basis) ----------
// Must-fix report-content (UI designer issue 1): a half page. The framework scope cards, the systems table and the
// evidence dates are in Appendix A; the status legend prints once, in Appendix B.
function scopeCards(x) {
  const B = x.L.basis;
  const t = x.t;
  // S2: a pack with a report block opens its box with notOfficial, says "Formal assessment by" (no framework here is
  // certified by this report, and most have no certification at all) and lists its disclaimers. A pack without one
  // prints as before.
  return B.packs.map(p => {
    const rep = repOf(x, p.id);
    const native = !!(rep && p.notOfficial);
    return html`<div class="rpt-locked" data-origin="liongard"><h4>${p.name}</h4>${native ? html`<p class="rpt-notofficial rpt-notofficial--box">${notOfficialOf(x, p.id, p.notOfficial)}</p>` : ''}
<dl class="rpt-facts"><dt>${t('render.basis.edition')}</dt><dd>${p.edition}</dd><dt>${t('render.basis.catalogue')}</dt><dd>${p.version}${p.effective ? html`${t('render.basis.effective', { date: p.effective })}` : ''}${t('render.basis.reviewBy', { date: p.reviewBy })}</dd>${p.assessor ? html`<dt>${native ? t('render.basis.formalAssessment') : t('render.basis.whoCertifies')}</dt><dd>${p.assessor}</dd>` : ''}<dt>${t('render.basis.countedIn')}</dt><dd>${t.unit(p.unit, 2)}</dd></dl>
${p.reviewText ? html`<p class="rpt-warn">${p.reviewText}</p>` : ''}${p.banner ? html`<p class="rpt-note">${p.banner}</p>` : ''}${p.lead ? html`<p>${p.lead}</p>` : ''}${p.scope ? html`<p><strong>${t('render.basis.scopeLabel')}</strong> ${p.scope}</p>` : ''}${native && (p.disclaimers || []).length ? html`<ul class="rpt-disclaimers">${p.disclaimers.map(d => html`<li>${d}</li>`)}</ul>` : ''}${native && rep.refLabel ? html`<p class="rpt-small"><strong>${t('render.basis.referencesLabel')}</strong> ${rep.refLabel}</p>` : ''}${p.note ? html`<p class="rpt-small rpt-muted">${p.note}</p>` : ''}</div>`;
  });
}
function systemsTable(x) {
  const B = x.L.basis;
  const t = x.t;
  return html`<table><caption>${t('render.basis.systemsCaption')}</caption><thead><tr><th scope="col">${t('render.basis.systemType')}</th><th scope="col" class="rpt-n">${t('render.basis.count')}</th></tr></thead><tbody>${SYSTEMS.map(k => html`<tr><th scope="row">${t(`render.system.${k}`)}</th>${numCell(x, B.systems[k] ? x.n(B.systems[k]) : '–')}</tr>`)}</tbody><tfoot><tr><th scope="row">${inspectorsLabel(x)}</th>${numCell(x, x.n('sources.count'))}</tr></tfoot></table>`;
}
function evidenceDates(x) {
  const B = x.L.basis;
  const t = x.t;
  return html`<dl class="rpt-facts"><dt>${t('render.collected')}</dt><dd>${t('render.fromTo', { from: x.date(B.from), to: x.date(B.to) })}</dd><dt>${t('render.basis.pulled')}</dt><dd>${x.date(B.pulledOn)}</dd><dt>${t('render.basis.snapshot')}</dt><dd><span class="rpt-mono">${B.snapshotId}</span> · ${B.snapshotState === 'partial' ? t('render.basis.partial') : t('render.basis.complete')}</dd>${B.snapshotHash ? html`<dt>${t('render.basis.snapshotHash')}</dt><dd class="rpt-mono rpt-hash">${B.snapshotHash}</dd><dt>${t('render.basis.methodVersion')}</dt><dd>${B.methodVersion || ''}</dd>` : ''}<dt>${t('render.basis.method')}</dt><dd>${B.method || ''}${B.commonControls ? html`${t('render.basis.commonControls', { version: B.commonControls })}` : ''}</dd></dl>
${B.sampling ? html`<p data-origin="liongard">${B.sampling}</p>` : ''}`;
}
function basis(x, s) {
  const B = x.L.basis;
  const m = x.model;
  const t = x.t;
  // The frameworks in one line each (name, catalogue, who formally assesses); the full cards are in Appendix A.
  const fwList = html`<ul class="rpt-fwlist" data-origin="liongard">${B.packs.map(p => html`<li><strong>${p.name}</strong>${t('render.cover.catalogue', { version: p.version })}${p.assessor ? html` · ${p.assessor}` : ''}</li>`)}</ul><p class="rpt-small rpt-muted">${t('render.basis.scopeInAppendix')}</p>`;
  // L13 (report-content-2, additive): Recommended frameworks left out with no reason print as one neutral line.
  const left = (s.removed || []).filter(r => r.kind !== 'available'), also = (s.removed || []).filter(r => r.kind === 'available');
  const removed = html`${left.length ? html`<h3>${t('render.basis.leftOut')}</h3><p>${t('render.basis.leftOutText')}</p>${left.map(r => html`<h4>${r.name}</h4>${textBlock(x, m.blocks[r.reasonBlock])}`)}` : ''}${also.length ? html`<h3>${t('model.alsoRelevantLabel')}</h3><p data-origin="template">${t('render.basis.availableOnRequest', { list: also.map(r => r.name).join('; ') })}</p>` : ''}`;
  const unreadNames = B.unread.map(k => (x.chk(k) || { name: k }).name);
  const notRead = t('editions.partNotRead');
  const gaps = [
    ...unreadNames.map(n => html`<li>${t('render.basis.gapNoEvidence', { name: n })}</li>`),
    ...(B.partErrors || []).map(p => html`<li>${t('render.basis.gapNotRead', { label: p.label })}${p.text && p.text !== notRead ? html` (${x.src(p.text)})` : ''}</li>`),
    ...(B.truncated || []).map(tr => html`<li>${t('render.basis.gapCut', { text: x.src(tr) })}</li>`),
    ...(B.deadline && B.deadline.hit ? [html`<li>${t('render.basis.gapDeadline')}</li>`] : []),
  ];
  // FIX-A A6: an AGING or STALE line names the inspector the age comes from.
  const ageLine = k => { const c = x.chk(k) || { name: k }; return c.ageSource ? t('render.basis.ageLine', { name: c.name, source: c.ageSource, when: Number.isFinite(c.days) ? t('render.daysAgo', { count: c.days }) : t('render.never') }) : c.name; };
  return section(x, s, html`
<p class="rpt-lede">${B.statement}</p>
${languageNotes(x)}${(B.assessor || []).length ? html`<ul class="rpt-assessor" data-origin="liongard">${B.assessor.map(a => html`<li>${a}</li>`)}</ul>` : ''}
${(B.points || []).length ? html`<ul class="rpt-assessor rpt-points" data-origin="liongard">${B.points.map(a => html`<li>${a}</li>`)}</ul>` : ''}
<p class="rpt-note" data-origin="liongard">${x.tm('render.basis.provenance', { provenance: B.provenance, who: x.who })}</p>
<h3>${t('render.basis.frameworksIn')}</h3>${fwList}${removed}
<h3>${t('render.basis.notRead')}</h3>${gaps.length ? html`<p>${t('render.basis.notReadText')}</p><ul>${gaps}</ul>` : html`<p>${t('render.basis.readAll')}</p>`}
<h3>${t('render.basis.oldEvidence')}</h3><p>${B.recency.text}</p><p>${B.thresholds.text}</p><p>${B.backup}</p>
${B.agingChecks.length ? html`<p>${t('render.basis.agingChecks', { list: B.agingChecks.map(ageLine).join('; ') })}</p>` : ''}
${B.staleChecks.length ? html`<p>${t('render.basis.staleChecks', { list: B.staleChecks.map(ageLine).join('; ') })}</p>` : ''}
<p class="rpt-small rpt-muted rpt-legendptr">${t('render.legend.pointer')}</p>
<h3>${t('render.basis.thisReport')}</h3>
<dl class="rpt-facts"><dt>${t('render.reportId')}</dt><dd class="rpt-mono">${m.meta.reportId}</dd>${siblingsRow(x, { snapshot: true })}<dt>${t('render.version')}</dt><dd>${x.num(m.meta.version)} · ${m.meta.draft ? t('render.basis.draftNotIssued') : t('render.basis.issued')}</dd><dt>${t('render.basis.method')}</dt><dd>${B.method || ''}</dd><dt>${t('render.basis.template')}</dt><dd>${t.data(`template.${m.meta.template}.name`, m.meta.templateName)}</dd><dt>${t('render.basis.edition')}</dt><dd>${m.meta.edition === 'technical' ? t('render.basis.editionTechnical') : t('render.basis.editionClient')}</dd><dt>${t('render.preparedFor')}</dt><dd>${m.client.name}</dd><dt>${t('render.basis.classification')}</dt><dd data-origin="msp">${(x.model.sections.find(z => z.id === 'cover') || {}).classification || ''}</dd></dl>
${x.disclaimer ? html`<div class="rpt-msp" data-origin="msp"><span class="rpt-label">${t('render.basis.disclaimerFrom', { who: x.who })}</span>${md(x.disclaimer)}</div>` : ''}`);
}

function legendTable(x, legend, caption) {
  const t = x.t;
  return html`<table><caption>${caption}</caption><thead><tr><th scope="col">${t('render.legend.status')}</th><th scope="col">${t('render.legend.meaning')}</th><th scope="col">${t('render.legend.bw')}</th></tr></thead><tbody>${(legend || []).map(l => {
    const mod = ['AGING', 'STALE'].includes(l.word);
    const word = mod ? `IN PART · ${l.word}` : l.word;
    const kind = KIND[l.word];
    return html`<tr><td>${mod ? html`<span class="rpt-chip-mod rpt-small">· ${x.sw(l.word)}</span>` : x.chip(word, { size: 'sm' })}</td><td>${l.meaning}</td><td class="rpt-muted">${mod ? t('render.legend.modifier') : kind ? t(`glyph.pattern.${kind}`) : ''}</td></tr>`;
  })}</tbody></table>`;
}

// S5b/c: the legend's "nearest term" column, one small table per framework with a vocabulary (a single wide legend
// would not fit A4 with four frameworks), with the footnote and the notes. Assessor vocabularies print only here (G6).
function vocabTables(x, vocab) {
  return (vocab || []).map(v => html`<div class="rpt-vocab" data-origin="liongard"><table><caption>${v.name}: ${v.label}</caption><thead><tr><th scope="col" class="rpt-col-res">${x.t('render.legend.liongardStatus')}</th><th scope="col">${v.label}</th></tr></thead><tbody>${(v.rows || []).filter(r => r.term).map(r => html`<tr><td>${x.chip(r.word, { size: 'sm' })}</td><td>${r.term}</td></tr>`)}</tbody></table>
<p class="rpt-small rpt-muted">${v.footnote}</p>${(v.notes || []).length ? html`<ul class="rpt-small rpt-vocab-notes">${v.notes.map(n => html`<li><strong>${x.sw(n.word)}.</strong> ${n.text}</li>`)}</ul>` : ''}</div>`);
}

// ---------- 3. Executive summary ----------
// The locked closing sentence (model.js TEXT.closing), in the report language.
const CLOSING = x => x.t('model.closing');
// The rule-written starter without its closing paragraph (L18). MSP text is never edited: only a template block loses
// the sentence, which the locked panel prints instead.
function starterWithoutClosing(x, b) {
  if (!b || b.origin !== 'template' || typeof b.text !== 'string') return b;
  const t = b.text.trimEnd();
  return t.endsWith(CLOSING(x)) ? { ...b, text: t.slice(0, t.length - CLOSING(x).length).trimEnd() } : b;
}
function summary(x, s) {
  const m = x.model;
  const t = x.t;
  const kpis = (s.facts || []).map(f => {
    const [a, b] = f.refs || [];
    const value = b ? t('render.nOfM', { n: x.n(a), m: x.n(b) }) : x.num(x.n(a));
    const fwId = /^fw\.(.+)\.evidenced$/.exec(a || '');
    const label = fwId ? t('render.summary.kpiFrameworkTested', { name: f.label, unit: t.unit(x.fw(fwId[1]).unit, x.n(b)) }) : a === 'checks.pass' ? t('render.summary.kpiChecks') : a === 'checks.none' ? t('render.summary.kpiNone') : t.en ? f.label.toLowerCase() : f.label;
    // Re-check (UI N7): a tile that counts nothing ("0 checks with no evidence") is set smaller and muted.
    const zero = !b && x.n(a) === 0;
    return html`<div class="rpt-kpi${zero ? ' rpt-kpi--zero' : ''}"><span class="rpt-kpi-n">${value}</span><span class="rpt-kpi-l">${label}</span></div>`;
  });
  // Must-fix report-content: per framework, how much is outside what Liongard monitors (violet-slate tile, eye-off mark).
  const outTiles = (s.outside || []).map(o => html`<div class="rpt-kpi rpt-kpi--out" data-out="${o.packId}"><span class="rpt-kpi-n">${x.t('render.nOfM', { n: x.n(o.refs[0]), m: x.n(o.refs[1]) })}</span><span class="rpt-kpi-l">${EYE_OFF} ${o.text}</span></div>`);
  // An empty "Where the evidence shows controls working" section is dropped; its one line prints here instead.
  const work = m.sections.find(z => z.id === 'working' && z.on);
  const noWork = work && !(work.checks || []).length && work.empty ? html`<p class="rpt-small rpt-muted rpt-noworking" data-origin="liongard">${work.empty}</p>` : '';
  // Live should-fix L20 (report-content-2, additive): top risks, the MSP's plan and the client's part lead; tiles follow.
  const risks = Array.isArray(s.risks) ? html`<div class="rpt-locked" data-origin="liongard"><span class="rpt-label">${t('render.summary.topRisks')}</span>${s.risks.length ? html`<ol class="rpt-risks">${s.risks.map(r => html`<li>${r.word ? x.chip(r.word, { size: 'sm' }) : ''} <strong>${r.text}</strong>${r.why ? html` ${r.why}` : ''}</li>`)}</ol>` : html`<p>${t('render.summary.noRisk')}</p>`}</div>` : '';
  // Re-check: an evidence readiness report says what it is and what comes next (no "Top risks": nothing was read).
  const ready = s.readiness ? html`<div class="rpt-locked rpt-readybox" data-origin="liongard"><span class="rpt-label">${t('render.summary.readyLabel')}</span><p>${t('render.summary.readyText')}</p>${x.L.frameworks.map(f => coverageLines(x, f.monitoring))}</div>` : '';
  const plan = s.plan && m.blocks[s.plan] ? textBlock(x, m.blocks[s.plan]) : '';
  const ask = s.ask && s.ask.text ? html`<p class="rpt-note" data-origin="liongard"><strong>${s.ask.label || t('model.askLabel')}.</strong> ${s.ask.text}</p>` : '';
  // L18: the closing sentence ("This is evidence of technical controls Liongard can see…") is a locked statement. It
  // prints inside the At a glance panel, never as the last paragraph of the starter summary, where a page break could
  // leave it alone on a page (found on a live client PDF).
  const nar = s.narrative ? starterWithoutClosing(x, m.blocks.narrative) : null;
  return section(x, s, html`${ready}${risks}${plan}${ask}
<div class="rpt-locked rpt-locked--glance" data-origin="liongard"><span class="rpt-label">${t('render.summary.atAGlance')}</span><div class="rpt-glance">${kpis}</div>${outTiles.length ? html`<div class="rpt-glance rpt-glance--out">${outTiles}</div>` : ''}
<p class="rpt-small rpt-muted">${t('render.summary.countsOnly')}</p>${noWork}${s.legendNote ? html`<p class="rpt-small rpt-muted rpt-legendptr">${s.legendNote}</p>` : ''}${s.explain ? html`<p class="rpt-small rpt-muted">${s.explain}</p>` : ''}<p class="rpt-small rpt-closing">${CLOSING(x)}</p></div>
${nar ? textBlock(x, nar) : ''}`);
}

// ---------- 4. What changed ----------
function changes(x, s) {
  const t = x.t;
  const buckets = s.buckets || {};
  const cell = v => {
    if (v == null || v === '') return html`<span class="rpt-muted">–</span>`;
    return KIND[parseWord(v).base] ? x.chip(v, { size: 'sm' }) : html`${x.src(v)}`;
  };
  const body = BUCKETS.map(k => {
    const rows = buckets[k] || [];
    const title = t(`render.changes.${k}.title`);
    return html`<h3>${title}</h3><p class="rpt-small rpt-muted">${t(`render.changes.${k}.about`)}</p>${rows.length ? html`<table><caption>${t('render.changes.caption', { title, version: s.prior ? s.prior.version : '' })}</caption><thead><tr><th scope="col">${t('render.changes.item')}</th><th scope="col">${t('render.changes.before')}</th><th scope="col">${t('render.changes.now')}</th><th scope="col">${t('render.changes.note')}</th></tr></thead><tbody>${rows.map(r => html`<tr><th scope="row">${r.kind === 'finding' ? html`<span data-origin="msp">${r.name}</span>` : r.name}</th><td>${cell(r.from)}</td><td>${cell(r.to)}</td><td>${x.src(r.note)}</td></tr>`)}</tbody></table>` : html`<p>${t('render.none')}</p>`}`;
  });
  return section(x, s, html`${body}`, { intro: s.prior ? t('render.changes.intro', { version: s.prior.version, date: x.date(s.prior.evidenceAsOf) }) : null });
}

// ---------- 5. Results by framework ----------
// Must-fix report-content: the counts split into "Monitored by Liongard" and "Not monitored by Liongard", each with a
// subtotal; a framework with no current Liongard evidence prints as "Evidence readiness: <framework>" with the tools to
// connect instead of its result table (cybersecurity 2.3(5)).
function connectList(x, mo) {
  const t = x.t;
  const rows = (mo.connect || []).map(k => x.chk(k)).filter(Boolean);
  if (!rows.length) return html`<p>${t('render.ready.nothing')}</p>`;
  return html`<p>${t('render.ready.intro')}</p><ul class="rpt-connect">${rows.map(c => {
    const ins = c.noEvidence && (c.noEvidence.inspectors || []).length ? c.noEvidence.inspectors.join(', ') : '';
    // Re-check: a check with no source names the type of tool that gives it evidence.
    const what = !ins && c.toolType ? t('render.ready.connectTool', { tool: c.toolType }) : c.fix || t('render.ready.connect');
    return html`<li><strong>${c.name}</strong>${ins ? html` (${ins})` : ''}: ${what}</li>`;
  })}</ul>`;
}
function results(x, s) {
  const t = x.t;
  const body = (s.rows || []).map(r => {
    const g = k => x.n(r.refs[k]);
    const mo = monOf(x, r.packId);
    const ready = mo && mo.readiness === 'none';
    const segs = [['pass', g('pass')], ['part', g('part')], ['fail', g('fail')], ['att', g('attestedAll')], ['await', g('awaitingAll')], ['na', g('notAssessed')], ['none', g('noEvidence')]];
    const bar = html`<div class="rpt-bar" aria-hidden="true">${segs.filter(([, v]) => v > 0).map(([k, v]) => html`<span class="rpt-seg--${k}" style="flex:${v} ${v} 0"></span>`)}</div>`;
    const row = (word, v, note = '') => html`<tr><td>${x.chip(word, { size: 'sm' })}${note ? html` <span class="rpt-small rpt-muted">${note}</span>` : ''}</td>${numCell(x, v)}</tr>`;
    const rep = r.view ? repOf(x, r.packId) : null;
    const unit = n => t.unit(r.unit, n);
    const unitHead = t.en ? r.unit[0].toUpperCase() + r.unit.slice(1) : unit(g('total'));
    const head = html`<h3>${ready ? mo.title : r.name}${r.primary && s.rows.length > 1 ? t('render.primaryTag') : ''}</h3>`;
    const cov = mo ? coverageLines(x, mo, { cls: 'rpt-cov' }) : html`<p class="rpt-cov">${x.tm('render.results.coverage', { evidenced: g('evidenced'), total: g('total'), unit: unit(g('total')) })}</p>`;
    const counts = html`<p class="rpt-small rpt-muted">${t('render.results.evidenced', { count: g('evidenced'), unit: unit(g('evidenced')) })}${g('aging') ? t('render.results.aging', { count: g('aging'), unit: unit(g('aging')) }) : ''}${g('stale') ? t('render.results.stale', { count: g('stale'), unit: unit(g('stale')) }) : ''}</p>`;
    if (ready) return html`<div class="rpt-fwres rpt-fwres--ready" data-origin="liongard">${head}${cov}<p class="rpt-warn">${boldText(mo.warning)}</p><h4>${t('render.ready.heading')}</h4>${connectList(x, mo)}${counts}</div>`;
    const f = (grp, k) => x.n(`fw.${r.packId}.${grp}.${k}`);
    // Re-check (UI N4): the Total is the table's last body row, not a <tfoot> (Chromium repeated a tfoot at a page split,
    // so "Total 37" sat under the monitored rows alone); the small results table is kept whole (report.css).
    const totalRow = html`<tr class="rpt-total"><th scope="row">${t('render.total')}</th>${numCell(x, g('total'))}</tr>`;
    const tbody = mo ? html`<tbody class="rpt-grp rpt-grp--mon"><tr class="rpt-subhead"><th scope="row" colspan="2">${t('render.mon.label')}</th></tr>
${row('PASS', f('mon', 'pass'))}${row('IN PART', f('mon', 'part'))}${row('FAIL', f('mon', 'fail'), g('risk') ? t('render.results.withRisk', { count: g('risk') }) : '')}${row('NO EVIDENCE', f('mon', 'noEvidence'), t('render.results.neverPass'))}${f('mon', 'attested') ? row('ATTESTED', f('mon', 'attested'), t('render.results.notTechPass')) : ''}${f('mon', 'awaiting') ? row('AWAITING ATTESTATION', f('mon', 'awaiting')) : ''}
<tr class="rpt-subtotal"><th scope="row">${t('render.mon.subtotal')}</th>${numCell(x, f('mon', 'total'))}</tr></tbody>
<tbody class="rpt-grp rpt-grp--out"><tr class="rpt-subhead"><th scope="row" colspan="2">${outMark(x)}</th></tr>
${row('ATTESTED', f('out', 'attested'), t('render.results.notTechPass'))}${row('AWAITING ATTESTATION', f('out', 'awaiting'), g('expired') ? t('render.results.expired', { count: g('expired') }) : '')}${row('NOT ASSESSED', f('out', 'notTested'))}
<tr class="rpt-subtotal"><th scope="row">${t('render.mon.subtotal')}</th>${numCell(x, f('out', 'total'))}</tr></tbody>
<tbody class="rpt-grp rpt-grp--total">${totalRow}</tbody>`
      : html`<tbody>
${row('PASS', g('pass'))}${row('IN PART', g('part'))}${row('FAIL', g('fail'), g('risk') ? t('render.results.withRisk', { count: g('risk') }) : '')}
${row('ATTESTED', g('attestedAll'), t('render.results.notTechPass'))}${row('AWAITING ATTESTATION', g('awaitingAll'), g('expired') ? t('render.results.expired', { count: g('expired') }) : '')}
${row('NOT ASSESSED', g('notAssessed'))}${row('NO EVIDENCE', g('noEvidence'), t('render.results.neverPass'))}
${totalRow}</tbody>`;
    // 4 Dec 2026: a pack can ask for its banner under the framework heading here too (SOC 2: the 2027 criteria notice).
    const fwb = x.fw(r.packId) || {};
    const banner = rep && rep.bannerInResults && fwb.banner ? html`<p class="rpt-note">${fwb.banner}</p>` : '';
    return html`<div class="rpt-fwres" data-origin="liongard">${head}
${cov}${banner}${mo && mo.warning ? html`<p class="rpt-warn">${boldText(mo.warning)}</p>` : ''}${bar}${rep && r.strategy ? strategyTable(x, r) : ''}
<table class="rpt-restab"><caption>${t('render.results.caption', { name: r.name, unit: unit(2) })}</caption><thead><tr><th scope="col">${rep ? RESULT_HEADER(x) : t('render.col.result')}</th><th scope="col" class="rpt-n">${unitHead}</th></tr></thead>${tbody}</table>
${counts}${rep && r.grid ? gridTable(x, r) : ''}</div>`;
  });
  return section(x, s, html`${body}`, { intro: x.model.meta.readiness ? t('render.ready.sectionIntro') : t('render.results.intro') });
}

// S9 (view `strategy`): one row per strategy with the target, our result, the evidence type and the indicative line,
// then one overall line capped by the weakest strategy. Only the model's three qualified forms print (owner Q2).
function strategyTable(x, r) {
  const t = x.t;
  const st = r.strategy;
  const noun = nounOf(x, r.packId);
  const lower = lowerNoun(x.t, noun);
  const rows = (st.rows || []).map(row => {
    const c = x.ctl(row.key);
    if (!c) return '';
    return html`<tr><th scope="row">${idOf(c)} ${x.cname(c)}</th><td>${st.target}</td><td><span class="rpt-chips">${x.chips(c, { size: 'sm' })}</span></td><td>${row.evidenceType}</td><td>${row.indicative}</td></tr>`;
  });
  return html`<table class="rpt-strategy"><caption>${t('render.strategy.caption', { name: r.name, noun: lower, target: st.target })}</caption><colgroup><col style="width:27%"><col style="width:11%"><col style="width:26%"><col style="width:16%"><col style="width:20%"></colgroup><thead><tr><th scope="col">${noun}</th><th scope="col">${t('render.strategy.target')}</th><th scope="col">${RESULT_HEADER(x)}</th><th scope="col">${t('render.strategy.evidenceType')}</th><th scope="col">${t('render.strategy.indicative')}</th></tr></thead><tbody>${rows}</tbody></table>
<p class="rpt-overall">${x.tm('render.strategy.overall', { noun: lower, overall: st.overall })}</p>`;
}

// S8 (view `grid`): a count per status word for each requirement, under the super-group headings. Every word that
// occurs prints side by side; there is no roll-up word per requirement (owner Q4).
function gridTable(x, r) {
  const t = x.t;
  const gr = r.grid;
  const noun = nounOf(x, r.packId);
  const lower = lowerNoun(t, noun);
  const used = (gr.words || []).filter(w => (gr.rows || []).some(row => (row.counts || {})[w]));
  const span = used.length + 1;
  let last = null;
  const body = [];
  for (const row of gr.rows || []) {
    if (row.superGroup && row.superGroup !== last) body.push(html`<tr class="rpt-gridsuper"><th scope="row" colspan="${span}">${row.superGroup}</th></tr>`);
    last = row.superGroup;
    body.push(html`<tr><th scope="row">${row.title}</th>${used.map(w => numCell(x, (row.counts || {})[w] || '–'))}</tr>`);
  }
  return html`<h4 class="rpt-gridh">${t('render.grid.heading', { noun: lower })}</h4><table class="rpt-grid"><caption>${t('render.grid.caption', { heading: gr.heading, unit: t.unit(r.unit, 2) })}</caption><thead><tr><th scope="col">${noun}</th>${used.map(w => html`<th scope="col" class="rpt-n">${x.sw(w)}</th>`)}</tr></thead><tbody>${body}</tbody></table>
<p class="rpt-small rpt-muted">${t('render.grid.note', { noun: lower })}</p>`;
}

// L9: the names a fix applies to, listed apart from the fix sentence (technical edition only; the client edition's
// model carries no `affected`).
function affectedLine(x, c, { para = false } = {}) {
  const a = c && c.affected;
  if (!a || !(a.names || []).length) return '';
  const text = html`${a.names.join(', ')}${a.more ? x.t('render.affected.more', { count: a.more }) : ''}`;
  return para ? html`<p class="rpt-small"><strong>${x.t('render.affected.labelDot')}</strong> ${text}</p>` : html`<dt>${x.t('render.affected.label')}</dt><dd>${text}</dd>`;
}

// S12: a key finding behind a flagged row says which rows and repeats the row's marker (the model puts it first).
function autoFailFact(x, f) {
  const rows = (f.autoFail || []).map(k => x.ctl(k)).filter(Boolean);
  if (!rows.length) return '';
  return html`<dt>${x.t('render.findings.flagged')}</dt><dd>${join(rows.map(c => idOf(c)), ', ')}: ${rows[0].autoFailText || ''}</dd>`;
}

const sevOf = (x, sev) => (['critical', 'high', 'medium', 'low'].includes(sev) ? x.t('render.severity', { level: x.t(`render.sev.${sev}`) }) : x.t('render.severity', { level: sev }));

// ---------- 6. Key findings ----------
function findings(x, s) {
  const m = x.model;
  const t = x.t;
  const checks = (s.checks || []).map((f, i) => {
    const c = x.chk(f.key) || {};
    const failing = f.affected != null ? x.n(f.affected) : null;
    return html`<div class="rpt-item" data-origin="liongard"><div class="rpt-item-head"><h3>${f.rid ? html`<span class="rpt-mono rpt-rid">${f.rid}</span> ` : html`${x.num(i + 1)}. `}${f.name}</h3>${x.chip(f.word)}<span class="rpt-sev">${sevOf(x, f.severity)}</span></div>
<dl class="rpt-facts"><dt>${t('render.evidence')}</dt><dd>${c.evidence || f.population || ''}${c.reasonText && !String(c.evidence || '').includes(c.reasonText) ? html` ${c.reasonText}` : ''}${failing ? html` <strong>${f.toFix || t('render.findings.toFix', { count: failing })}${x.stop}</strong>` : ''}</dd><dt>${t('render.findings.affects')}</dt><dd>${!(f.controls || []).length && (f.limits || []).length ? html`${t('render.findings.limits')} ${refsByFramework(x, f.limits)} ${t('render.findings.limitsWhy')}` : refsByFramework(x, f.controls)}</dd><dt>${t('render.suggestedFix')}</dt><dd>${c.fix || ''}</dd>${affectedLine(x, c)}${autoFailFact(x, f)}</dl></div>`;
  });
  const byId = new Map(m.findings.map(f => [f.id, f]));
  const mspFinding = f => html`<div class="rpt-msp" data-origin="msp"><span class="rpt-label">${f.label}${f.carried ? html` <span class="rpt-carried">${f.carried.label}</span>` : ''}</span>
<h4>${f.title}</h4><p class="rpt-sev">${sevOf(x, f.severity)}</p>${md(f.description)}
${f.recommendation ? html`<p><strong>${t('render.findings.recommendation')}</strong></p>${md(f.recommendation)}` : ''}
<dl class="rpt-facts">${f.owner ? html`<dt>${t('render.owner')}</dt><dd>${f.owner}</dd>` : ''}${f.due ? html`<dt>${t('render.findings.due')}</dt><dd>${x.date(f.due)}</dd>` : ''}${(f.controlStatus || []).length ? html`<dt>${t('render.findings.controls')}</dt><dd>${join(f.controlStatus.map(cs => { const c = x.ctl(cs.key); return html`<span>${idOf(c)} ${x.chip(cs.word, { size: 'sm' })}</span>`; }), raw(' '))}</dd>` : ''}</dl>
${f.evidenceChanged ? html`<p class="rpt-small"><strong>${t('render.noteLabel')}</strong> ${t('render.findings.evidenceChanged')}</p>` : ''}<span class="rpt-by">${f.author}${f.author ? ', ' : ''}${x.date(f.at)}</span></div>`;
  const msp = (s.msp || []).map(id => byId.get(id)).filter(Boolean);
  const closed = (s.closed || []).map(id => byId.get(id)).filter(Boolean);
  return section(x, s, html`
${(m.meta.siblings || []).length && (s.checks || []).some(f => f.rid) ? html`<p class="rpt-small rpt-muted rpt-sharedr">${t('render.findings.sharedR')}</p>` : ''}${checks.length ? checks : html`<p>${t('render.findings.none')}</p>`}
${msp.length ? html`<h3>${t('render.findings.raisedBy', { who: x.who })}</h3>${msp.map(mspFinding)}` : ''}
${closed.length ? html`<h3>${t('render.findings.closed')}</h3>${closed.map(mspFinding)}` : ''}`,
  { intro: t('render.findings.intro') });
}

// ---------- 7. Recommendations ----------
function recommendations(x, s) {
  const m = x.model;
  const t = x.t;
  const byId = new Map(m.recommendations.map(r => [r.id, r]));
  const rec = r => html`<div class="rpt-msp" data-origin="msp"><span class="rpt-label">${r.label}${r.carried ? html` <span class="rpt-carried">${r.carried.label}</span>` : ''}</span><h4>${r.title}</h4>${md(r.text)}
<dl class="rpt-facts">${r.priority ? html`<dt>${t('render.rec.priority')}</dt><dd>${r.priority}</dd>` : ''}${r.effort ? html`<dt>${t('render.rec.effort')}</dt><dd>${['S', 'M', 'L'].includes(r.effort) ? t(`render.rec.effort${r.effort}`) : r.effort}</dd>` : ''}${r.quarter ? html`<dt>${t('render.rec.target')}</dt><dd>${r.quarter}</dd>` : ''}${r.owner ? html`<dt>${t('render.owner')}</dt><dd>${r.owner}</dd>` : ''}${r.retestOn ? html`<dt>${t('render.rec.retest')}</dt><dd>${x.date(r.retestOn)}</dd>` : ''}${r.deliveryLabel ? html`<dt>${t('render.rec.delivery')}</dt><dd>${r.deliveryLabel}</dd>` : ''}${s.showPrice && r.price ? html`<dt>${t('render.rec.price')}</dt><dd>${r.price}</dd>` : ''}</dl>${r.resources ? html`<p class="rpt-small"><strong>${t('render.rec.resources')}</strong></p>${md(r.resources)}` : ''}</div>`;
  // S19: in a report whose primary framework has a report block, an action that framework does not ask for (backup in
  // a Cyber Essentials-primary report) prints under the advisory heading, after the rest; numbering runs on.
  const all = s.groups || [];
  const main = s.advisoryLabel ? all.filter(g => !g.advisory) : all;
  const adv = s.advisoryLabel ? all.filter(g => g.advisory) : [];
  const groupOf = (g, i) => {
    const c = x.chk(g.check) || {};
    const fws = (g.frameworks || []).map(id => x.fw(id).name);
    return html`<div class="rpt-item"><div class="rpt-item-head"><h3>${x.num(i + 1)}. ${g.name}</h3>${c.word ? x.chip(c.word, { size: 'sm' }) : ''}</div>
<p class="rpt-refs" data-origin="liongard">${g.improves ? t(fws.length ? 'render.rec.improvesIn' : 'render.rec.improves', { count: g.improves, frameworks: fws.join(', ') }) : t('render.rec.keepsCurrent')}</p>
<p data-origin="liongard"><strong>${t('render.rec.suggestedAction')}</strong> ${c.fix || ''}</p>${affectedLine(x, c, { para: true })}${(g.recs || []).map(id => byId.get(id)).filter(Boolean).map(rec)}</div>`;
  };
  const groups = [...main.map((g, i) => groupOf(g, i)), ...(adv.length ? [html`<h3 class="rpt-advisory">${s.advisoryLabel}</h3>`, ...adv.map((g, i) => groupOf(g, main.length + i))] : [])];
  const other = (s.other || []).map(id => byId.get(id)).filter(Boolean);
  return section(x, s, html`${groups.length ? groups : html`<p>${t('render.rec.none')}</p>`}${other.length ? html`<h3>${t('render.rec.other', { who: x.who })}</h3>${other.map(rec)}` : ''}`,
    { intro: t('render.rec.intro') });
}

// ---------- S17. Where the evidence shows controls working ----------
// Only checks that PASS (the model's list), with the controls they support in each framework. Locked content.
function working(x, s) {
  const t = x.t;
  const items = (s.checks || []).map(w => {
    const c = x.chk(w.key) || {};
    return html`<div class="rpt-item" data-origin="liongard"><div class="rpt-item-head"><h3>${w.name}</h3>${x.chip(w.word || c.word, { size: 'sm' })}</div>
<dl class="rpt-facts">${w.population ? html`<dt>${t('render.evidence')}</dt><dd>${w.population}</dd>` : ''}<dt>${t('render.working.supports')}</dt><dd>${refsByFramework(x, w.controls)}</dd></dl></div>`;
  });
  return section(x, s, html`${items.length ? items : html`<p data-origin="liongard">${s.empty || ''}</p>`}`, { intro: s.line || null });
}

// ---------- 8. What we need from you ----------
function needs(x, s) {
  const t = x.t;
  const risks = (s.risks || []).length ? html`<h3>${t('render.needs.risks')}</h3><table><caption>${t('render.needs.risksCaption')}</caption><thead><tr><th scope="col">${t('render.col.control')}</th><th scope="col">${t('render.col.requirement')}</th><th scope="col">${t('render.needs.until')}</th><th scope="col">${t('render.legend.status')}</th></tr></thead><tbody>${s.risks.map(r => { const c = x.ctl(r.key); return c ? html`<tr><th scope="row">${idOf(c)}</th><td>${x.cname(c)}</td><td>${x.date(r.until)}${r.expired ? t('render.needs.expired') : ''}</td><td>${x.chips(c, { size: 'sm' })}</td></tr>` : ''; })}</tbody></table>` : '';
  const gov = (s.governance || []).length ? html`<h3>${t('render.needs.gov')}</h3><p>${t('render.needs.govText')}</p><table><caption>${t('render.needs.govCaption')}</caption><thead><tr><th scope="col">${t('render.col.reference')}</th><th scope="col">${t('render.needs.question')}</th><th scope="col">${t('render.needs.askedBy')}</th></tr></thead><tbody>${s.governance.map(g => html`<tr><th scope="row" class="rpt-id">${g.lcc}</th><td>${t.data(`lcc.${g.lcc}.name`, g.name)}${g.expired ? t('render.needs.lastExpired') : ''}</td><td>${g.packs.map(id => x.fw(id).name).join(', ')}</td></tr>`)}</tbody></table>` : '';
  // Must-fix report-content: NOT TESTED BY LIONGARD controls are requests too, with who closes each one.
  // Re-check (UI N1): the controls waiting on a statement or on evidence from another source are listed once, in
  // "Controls outside Liongard's view"; here only their counts and a pointer (no second per-control table).
  const nAw = (s.awaiting || []).reduce((n, a) => n + a.controls.length, 0);
  const nOther = (s.notTested || []).reduce((n, a) => n + a.controls.length, 0);
  const outPtr = nAw || nOther ? html`<h3>${t('render.out.title')}</h3><p data-origin="liongard">${t('render.needs.outPointer', { statement: nAw, other: nOther })}</p><p class="rpt-small rpt-muted">${t('render.needs.statementsText')}</p>` : '';
  const empty = !nAw && !nOther && !risks && !gov;
  return section(x, s, html`${outPtr}${risks}${gov}${empty ? html`<p>${t('render.needs.nothing')}</p>` : ''}`);
}

// ---------- Must-fix report-content: Controls outside Liongard's view ----------
// One table per framework, before the control-by-control results, in every edition: why Liongard can't see each control
// (the pack's gap, in its own words), the type, who closes it, the evidence to supply and where it stands. NOT TESTED BY
// LIONGARD rows are here too (they are also in "What we need from you"). The control-by-control section still prints
// every control once (data-ctl), with these under "Not monitored by Liongard" in each group; rows here carry data-out.
function outsideRows(x, f) {
  return f.groups.flatMap(g => g.rows).map(k => x.ctl(k)).filter(c => c && !c.hidden && c.monitored === false);
}
function outsideSection(x, s) {
  const t = x.t;
  const m = x.model;
  const tech = m.meta.edition === 'technical';
  const commentary = c => (c.commentary ? textBlock(x, m.blocks[c.commentary]) : '');
  const blocks = (s.frameworks || []).map((f, i) => {
    const rows = outsideRows(x, f);
    const mo = monOf(x, f.packId) || {};
    const rh = i > 0 ? html`<div class="rpt-fwblock rpt-fwblock--page">${runhead(x, f.name)}` : html`<div class="rpt-fwblock">`;
    if (!rows.length) return html`${rh}<h3>${f.name}</h3><p>${t('render.out.none')}</p></div>`;
    const pills = html`<p class="rpt-outpills" data-origin="liongard"><span class="rpt-pill">${t('render.out.pillStatement', { count: rows.filter(c => c.outside && c.outside.need === 'statement' && c.outside.state !== 'attested').length })}</span><span class="rpt-pill">${t('render.out.pillOther', { count: rows.filter(c => c.outside && c.outside.need === 'other' && c.outside.state !== 'attested').length })}</span><span class="rpt-pill">${t('render.out.pillAttested', { count: rows.filter(c => c.outside && c.outside.state === 'attested').length })}</span></p>`;
    // Re-check (UI N2): the client edition says once, per type present, why Liongard can't see these controls; the
    // technical edition keeps each row's own "why" (the pack's gap text) on the row's second line.
    const types = [...new Set(rows.map(c => (c.outside || {}).type).filter(Boolean))];
    const typeNotes = !tech && types.length ? html`<div class="rpt-outtypes" data-origin="liongard"><p class="rpt-small"><strong>${t('render.out.typesIntro')}</strong></p><ul class="rpt-small">${types.map(ty => html`<li>${t(`render.out.typeWhy.${ty}`)}</li>`)}</ul></div>` : '';
    const body = rows.map(c => {
      const o = c.outside || {};
      // The status line only where it adds something (who attested, when): the chip already says awaiting or needed.
      const status = o.state === 'attested' || o.state === 'expired' ? markLine(x, c) : '';
      // FIX-A A4: a control waiting on several governance statements says how many are recorded.
      const stm = c.statements ? html`<span class="rpt-outstate">${x.t('render.detail.statements', { text: c.statements.text, lccs: c.statements.lccs.join(', ') })}</span>` : '';
      const line2 = html`<p class="rpt-outev">${o.typeLabel ? html`${o.typeLabel} · ` : ''}${t('render.out.supply')}: ${o.evidence || ''}</p>${tech && o.why ? html`<p class="rpt-outev rpt-outwhy"><strong>${t('render.out.why')}:</strong> ${o.why}</p>` : ''}${m.meta.readiness ? prepList(x, repOf(x, f.packId), c) : ''}`;
      return html`<tr class="rpt-out" data-out="${c.key}"><th scope="row"><span class="rpt-outhead">${idCell(c)} <span class="rpt-outname">${x.cname(c)}</span></span>${line2}</th><td><span class="rpt-pill rpt-pill--owner">${o.ownerLabel || ''}</span></td><td><span class="rpt-chips">${x.chips(c, { size: 'sm' })}</span>${status}${stm}${commentary(c)}</td></tr>`;
    });
    // Re-check (UI N3): the block head (heading, coverage, pills, type notes) stays with the table's first rows.
    // Item 7: the table header repeats on every page it runs onto, and its first row names the framework, so every
    // page of this section says which framework it lists.
    return html`${rh}<div class="rpt-blockhead"><h3>${t('render.out.fwHeading', { name: f.name, count: rows.length })}</h3>${coverageLines(x, mo)}${pills}${typeNotes}</div>
<table class="rpt-outtab rpt-outtab--compact"><caption>${t('render.out.caption', { name: f.name })}</caption><colgroup><col style="width:62%"><col style="width:14%"><col style="width:24%"></colgroup><thead><tr class="rpt-thead-fw"><th scope="col" colspan="3">${x.model.client.name ? html`${x.model.client.name} · ` : ''}${t('render.out.theadFw', { name: f.name })}</th></tr><tr><th scope="col">${nounOf(x, f.packId)}</th><th scope="col">${t('render.out.owner')}</th><th scope="col">${t('render.legend.status')}</th></tr></thead><tbody>${body}</tbody></table></div>`;
  });
  const first = (s.frameworks || [])[0];
  return section(x, s, html`${blocks}`, { intro: t('render.out.intro'), head: first ? first.name : x.fwLabel });
}

// ---------- 9. Control-by-control evidence ----------
const KEEP_ROWS = 6;   // L18: a control group this short is never split across pages
function controls(x, s) {
  const m = x.model;
  const t = x.t;
  const expanded = (s.rows || m.meta.rows) === 'expanded';
  const commentary = c => (c.commentary ? textBlock(x, m.blocks[c.commentary]) : '');
  // Must-fix report-content: each group lists the controls Liongard monitors first, then, under "Not monitored by
  // Liongard", the others (an older model with no `monitored` flag prints every row as monitored, as before). In the
  // one-line view a not-monitored row says why in a few words and points at "Controls outside Liongard's view".
  const isOut = k => { const c = x.ctl(k); return !!c && c.monitored === false; };
  const shown = k => !isOut(k);
  // Re-check (UI N1): a not-monitored control prints in full once, in "Controls outside Liongard's view"; here it is one
  // compact line (ID · requirement · status chip) with no detail or pointer block.
  const hasOut = (s.frameworks || []).some(f => f.groups.some(g => g.rows.some(isOut)));
  const body = (s.frameworks || []).map((f, fi) => {
    const rep = repOf(x, f.packId);
    const view = rep ? f.view || rep.view : null;
    const mo = monOf(x, f.packId);
    const outCount = mo ? mo.outside : 0;
    // Each framework starts a page with its own running header (no Cyber Essentials header on PCI pages).
    const open = fi > 0 ? html`<div class="rpt-fwblock rpt-fwblock--page">${runhead(x, f.name)}` : html`<div class="rpt-fwblock">`;
    const sub = mo ? html`<p class="rpt-subtotals" data-origin="liongard"><strong>${t('render.mon.label')}:</strong> ${t('render.mon.count', { count: mo.method, unit: t.unit(x.fw(f.packId).unit, mo.method) })}${outCount ? html` · ${outMark(x)}: ${t('render.mon.outCount', { count: outCount })}` : ''}</p>` : '';
    // Readiness gate: no current Liongard evidence for this framework → the tools to connect, and its monitored
    // controls as a compact list (no result tables).
    if (mo && mo.readiness === 'none') {
      const all = f.groups.flatMap(g => g.rows);
      // Re-check: the outside-view section lists the not-monitored controls; this list carries the monitored ones only
      // (each not-monitored one keeps one compact line here so the section still prints every control once).
      const rows = [...all.filter(shown), ...all.filter(isOut)].map(k => x.ctl(k)).filter(Boolean);
      return html`${open}<h3>${mo.title}</h3>${coverageLines(x, mo)}<p class="rpt-warn">${mo.warning}</p>${connectList(x, mo)}${rows.length ? html`<table class="rpt-readytab"><caption>${t('render.ready.caption', { name: f.name })}</caption><thead><tr><th scope="col">${t('render.col.id')}</th><th scope="col">${nounOf(x, f.packId)}</th><th scope="col">${t('render.col.result')}</th></tr></thead><tbody>${rows.map(c => html`<tr data-ctl="${c.key}"${c.monitored === false ? raw(' class="rpt-out"') : ''}><th scope="row">${idOf(c)}</th><td>${x.cname(c)}</td><td><span class="rpt-chips">${x.chips(c, { size: 'sm' })}</span>${c.monitored === false ? '' : html`${prepList(x, rep, c)}${markLine(x, c)}${commentary(c)}`}</td></tr>`)}</tbody></table>` : ''}</div>`;
    }
    // S6: super-group headings (PCI goals, insurance topics) sit above the groups, which move down one level.
    const supers = new Map();
    for (const sg of (rep && rep.superGroups) || []) for (const g of sg.groups || []) supers.set(String(g), sg.title);
    const hG = supers.size ? 'h5' : 'h4', hC = supers.size ? 'h6' : 'h5';
    // S9: a strategy view prints each row as a block with ASD's four prompts, in every template.
    const blocksView = expanded || view === 'strategy';
    // Q7: the client-to-complete fields (blank), auditor template only.
    const toComplete = rep && clientColumnsOn(m) ? clientColumnsOf(x, view) : [];
    const heads = headersOf(x, rep, view);
    const title = VIEW_TITLE[view] ? html`${f.name}: ${t(VIEW_TITLE[view])}` : html`${f.name}`;
    // The view's one-line note and the reference legend print once, in the framework's first table caption (S4: "explained
    // once in the group caption"), so they can never be stranded at a page foot. Block layouts carry them in the pack
    // box of Appendix A (refLabel) and the pack's disclaimers.
    const capNote = rep && (VIEW_NOTE[view] || rep.refLabel) ? html`${VIEW_NOTE[view] ? html`<span class="rpt-capnote rpt-viewnote">${t(VIEW_NOTE[view])}</span>` : ''}${rep.refLabel ? html`<span class="rpt-capnote rpt-reflabel">${rep.refLabel}</span>` : ''}` : '';
    let lastSuper = null, firstTable = true;
    const groups = f.groups.map(g0 => {
      const mon = g0.rows.filter(shown), out = g0.rows.filter(isOut);
      const g = { ...g0, rows: [...mon, ...out] };
      if (!g.rows.length) return '';
      const sup = supers.get(String(g.group)) || null;
      const supHead = sup && sup !== lastSuper ? html`<h4 class="rpt-supergroup">${sup}</h4>` : '';
      lastSuper = sup;
      // S10: the theme line "N of M controls with technical evidence" (Annex A view).
      const line = view === 'soa' && g.line ? html`<p class="rpt-small rpt-muted rpt-groupline">${g.line}</p>` : '';
      // A pack with no groups has one untitled group: its (empty) heading prints as before, except in the strategy
      // view, whose blocks carry their own headings.
      const gHead = g.title || view !== 'strategy' ? html`<${raw(hG)} class="rpt-group">${g.title}</${raw(hG)}>${line}` : line;
      if (!blocksView) {
        // L18: the heading, caption and table header never sit at a page foot with no row under them: a group of 6
        // rows or fewer is kept whole; a longer one keeps its heading with its first rows (report.css).
        const xref = rep && g.rows.some(k => { const c = x.ctl(k); return c && (c.xref || c.badge); });
        const cap = firstTable ? capNote : '';
        firstTable = false;
        return html`${supHead}<div class="rpt-ctlgroup${m.meta && m.meta.edition === 'technical' ? ' rpt-ctlgroup--tall' : g.rows.length <= KEEP_ROWS ? ' rpt-ctlgroup--keep' : ''}">${gHead}<table class="rpt-ctltab"><caption>${f.name}: ${rep ? g.title || f.name : g.title}${cap}</caption><thead><tr><th scope="col" class="rpt-col-id${xref ? ' rpt-col-id--xref' : ''}">${heads[0]}</th><th scope="col" class="rpt-col-req${xref ? ' rpt-col-req--xref' : ''}">${heads[1]}</th><th scope="col" class="rpt-col-res">${heads[2]}</th><th scope="col">${heads[3]}</th></tr></thead><tbody>${g.rows.map((k, i) => {
          const c = x.ctl(k);
          if (!c) return '';
          const o = c.monitored === false;
          const sub = o && i === mon.length ? html`<tr class="rpt-subhead rpt-subhead--out"><th scope="row" colspan="4">${outMark(x)} (${x.num(out.length)})</th></tr>` : '';
          // One compact line: the eye-off mark sits with the chip; the fourth cell keeps only the one-line evidence type.
          if (o) return html`${sub}<tr data-ctl="${c.key}" class="rpt-out rpt-out--line"><th scope="row">${rep ? idCell(c) : idOf(c)}</th><td>${x.cname(c)}</td><td>${resultCell(x, rep, c, 'sm')}</td><td class="rpt-detail">${outMarkSm(x)}${evidenceLine(x, rep, c)}${prepList(x, rep, c)}</td></tr>`;
          return html`${sub}<tr data-ctl="${c.key}"><th scope="row">${rep ? idCell(c) : idOf(c)}</th><td>${x.cname(c)}</td><td>${resultCell(x, rep, c, 'sm')}</td><td class="rpt-detail">${detailLines(x, c, { techRows: true })}${evidenceLine(x, rep, c)}${prepList(x, rep, c)}${markLine(x, c)}${commentary(c)}</td></tr>`;
        })}</tbody></table></div>`;
      }
      // L18, expanded rows: each control block is tall, so the heading is kept with the first control only.
      const blocks = g.rows.map(k => {
        const c = x.ctl(k);
        if (!c) return '';
        // Re-check (UI N1): a not-monitored control is one line here too; its detail is in the outside-view section.
        // The strategy view (E8) keeps ASD's four prompts on every row; the auditor template keeps its blank
        // client-to-complete fields; a CE+ row keeps its preparation list.
        if (c.monitored === false && view !== 'strategy') {
          const fill0 = toComplete.length ? html`<div class="rpt-tocomplete"><span class="rpt-label">${t('render.ctl.toComplete')}</span><dl class="rpt-facts">${toComplete.map(f2 => html`<dt>${f2}</dt><dd class="rpt-blank"></dd>`)}</dl></div>` : '';
          return html`<div class="rpt-ctl" data-line="out" data-origin="liongard" data-ctl="${c.key}" data-mon="out"><p class="rpt-ctlline">${rep ? idCell(c) : idOf(c)} ${x.cname(c)} <span class="rpt-chips">${x.chips(c, { size: 'sm' })}</span> ${outMarkSm(x)}</p>${evidenceLine(x, rep, c)}${prepList(x, rep, c)}${fill0}</div>`;
        }
        const tested = ['full', 'partial'].includes(c.rating);
        const facts = view === 'strategy'
          ? html`<dl class="rpt-facts rpt-prompts"><dt>${t(PROMPTS[0])}</dt><dd>${resultCell(x, rep, c, 'sm')}</dd><dt>${t(PROMPTS[1])}</dt><dd>${tested && c.tested ? c.tested : t('render.ctl.notTested', { type: c.evidenceType || t('model.evidenceType.notTested') })}</dd><dt>${t(PROMPTS[2])}</dt><dd>${detailLines(x, c, { full: expanded, noWhy: true })}${evidenceLine(x, rep, c)}</dd><dt>${t(PROMPTS[3])}</dt><dd>${c.why ? x.src(c.why) : meaningOf(x, c.word)}${c.gap ? html`<br><span class="rpt-muted">${t('render.ctl.notCoveredColon', { gap: c.gap })}</span>` : ''}</dd></dl>`
          : html`<dl class="rpt-facts">${tested ? html`<dt>${t('render.ctl.tested')}</dt><dd>${c.tested}</dd>` : ''}${c.gap ? html`<dt>${t('render.ctl.notCovered')}</dt><dd>${c.gap}</dd>` : ''}${rep && c.evidenceType ? html`<dt>${t('render.evidence')}</dt><dd>${c.evidenceType}${(c.evRefs || []).length ? html` · <span class="rpt-mono">${c.evRefs.join(', ')}</span>` : ''}</dd>` : ''}</dl>
<div class="rpt-detail">${detailLines(x, c, { full: true })}</div>`;
        const fill = toComplete.length ? html`<div class="rpt-tocomplete"><span class="rpt-label">${t('render.ctl.toComplete')}</span><dl class="rpt-facts">${toComplete.map(f2 => html`<dt>${f2}</dt><dd class="rpt-blank"></dd>`)}</dl></div>` : '';
        return html`<div class="rpt-ctl" data-origin="liongard" data-ctl="${c.key}"${c.monitored === false ? raw(' data-mon="out"') : ''}>${c.monitored === false ? html`<p class="rpt-outline">${outMark(x)}${c.outside ? html` · ${c.outside.typeLabel}` : ''}</p>` : ''}<div class="rpt-ctl-head"><${raw(hC)}>${idOf(c)}${x.cname(c)}</${raw(hC)}>${view === 'strategy' ? '' : rep ? html`<div class="rpt-ctl-res">${resultCell(x, rep, c)}</div>` : html`<span class="rpt-chips">${x.chips(c)}</span>`}</div>
${rep && (c.xref || c.badge) ? html`<p class="rpt-xrefline">${refLine(c)}</p>` : ''}${x.csum(c) ? html`<p class="rpt-small">${x.csum(c)}</p>` : ''}
${facts}${prepList(x, rep, c)}${fill}${markLine(x, c)}${commentary(c)}</div>`;
      }).filter(Boolean);
      return html`${supHead}<div class="rpt-ctlgroup rpt-ctlgroup--head">${gHead}${blocks.slice(0, 1)}</div>${blocks.slice(1)}`;
    });
    return html`${open}<h3>${title}</h3>${coverageLines(x, mo)}${sub}${groups}</div>`;
  });
  const first = (s.frameworks || [])[0];
  // Re-check: the intro says what is printed (N1) and the technical edition never mentions the auditor template (N5).
  const intro = expanded ? t('render.ctl.introExpanded') : hasOut ? t('render.ctl.introCompact') : m.meta.edition === 'technical' ? t('render.ctl.introLine') : t('render.ctl.introCollapsed');
  return section(x, s, html`${body}`, { intro, head: first ? first.name : x.fwLabel });
}

// ---------- 10. Sign-off ----------
function signoff(x, s) {
  const t = x.t;
  const p = s.preparedBy || {};
  const r = s.reviewedBy;
  const acks = (s.clientAck || []).length ? s.clientAck : [{ name: '', role: '' }];
  const box = (label, who) => html`<div><span class="rpt-sign-l">${label}</span>${who && who.name ? html`<span data-origin="msp">${who.name}${who.role ? html`, ${who.role}` : ''}</span>` : html`<span class="rpt-muted">${t('render.sign.nameRole')}</span>`}<br><span class="rpt-muted">${t('render.sign.signatureDate')}</span></div>`;
  return section(x, s, html`${s.line ? html`<p data-origin="msp">${s.line}</p>` : ''}
<div class="rpt-sign">${box(t('render.sign.preparedBy', { who: x.who }), p)}${r ? box(t('render.sign.reviewedBy'), r) : ''}${acks.map(a => box(t('render.sign.receivedBy', { client: x.model.client.name || t('render.sign.client') }), a))}</div>
<p class="rpt-small rpt-muted" style="margin-top:6mm">${t('render.sign.note')}</p>`);
}

// ---------- Appendix A: evidence sources and dates ----------
function appendixSources(x, s) {
  const m = x.model;
  const t = x.t;
  const src = x.L.sources || { kind: 'summary', rows: [] };
  // FIX-A A8: the engine's inspector health words (Fresh, Due, Stale, Failing, Inactive) print as Schedule words, so
  // "Stale" in this report only ever means the over-90-days evidence rule.
  const counted = (ids) => [...ids].map(([k, v]) => t(`render.scheduleCount.${k}`, { count: v })).join(', ');
  const counts = h => { const out = new Map(); for (const [k, v] of Object.entries(h || {})) { const w = scheduleId(k); out.set(w, (out.get(w) || 0) + v); } return out; };
  const health = h => counted(counts(h));
  // L4: the client edition shows the evidence date and the systems counted by area only.
  if (src.kind === 'areas') return appendixAreas(x, s);
  const never = t('render.never');
  const table = src.kind === 'named'
    ? html`<table class="rpt-srctab"><caption>${t('render.src.namedCaption')}</caption><colgroup><col style="width:30%"><col style="width:18%"><col style="width:16%"><col style="width:14%"><col style="width:12%"><col style="width:10%"></colgroup><thead><tr><th scope="col">${t('render.src.system')}</th><th scope="col">${t('render.src.inspector')}</th><th scope="col">${t('render.src.areas')}</th><th scope="col">${t('render.src.schedule')}</th><th scope="col">${t('render.src.lastGood')}</th><th scope="col" class="rpt-n">${t('render.src.ageDays')}</th></tr></thead><tbody>${src.rows.map(r => html`<tr><th scope="row">${r.name}</th><td>${r.inspector}</td><td>${(r.caps || []).join(', ')}</td><td>${t(`render.schedule.${scheduleId(r.health, r.every)}`)}</td><td class="rpt-date">${r.lastGood ? x.date(r.lastGood) : never}</td>${numCell(x, r.ageDays == null ? '–' : r.ageDays)}</tr>`)}</tbody></table>`
    : html`<table class="rpt-srctab"><caption>${t('render.src.summaryCaption')}</caption><colgroup><col style="width:24%"><col style="width:18%"><col style="width:9%"><col style="width:19%"><col style="width:12%"><col style="width:9%"><col style="width:9%"></colgroup><thead><tr><th scope="col">${t('render.src.inspector')}</th><th scope="col">${t('render.src.areas')}</th><th scope="col" class="rpt-n">${t('render.src.systems')}</th><th scope="col">${t('render.src.schedule')}</th><th scope="col">${t('render.src.newest')}</th><th scope="col" class="rpt-n">${t('render.src.oldestDays')}</th><th scope="col" class="rpt-n">${t('render.src.neverRead')}</th></tr></thead><tbody>${src.rows.map(r => html`<tr><th scope="row">${r.inspector}</th><td>${(r.caps || []).join(', ')}</td>${numCell(x, r.count)}<td>${health(r.health)}</td><td class="rpt-date">${r.newest ? x.date(r.newest) : never}</td>${numCell(x, r.oldestDays == null ? '–' : r.oldestDays)}${numCell(x, r.neverRead)}</tr>`)}</tbody></table>`;
  const ages = m.meta.evidenceTimestamps ? html`<h3>${t('render.src.agesHeading')}</h3><table><caption>${t('render.src.agesCaption')}</caption><thead><tr><th scope="col">${t('render.src.check')}</th><th scope="col">${t('render.col.result')}</th><th scope="col">${t('render.src.sources')}</th><th scope="col">${t('render.src.ageFrom')}</th><th scope="col" class="rpt-n">${t('render.src.ageDays')}</th></tr></thead><tbody>${Object.values(x.L.checks).filter(c => c.key !== 'evidence' || m.meta.edition === 'technical').map(c => html`<tr><th scope="row">${c.name}</th><td>${x.chip(c.word, { size: 'sm' })}</td><td>${(c.tools || []).join(', ') || '–'}</td><td>${c.ageSource || '–'}</td>${numCell(x, Number.isFinite(c.days) ? c.days : '–')}</tr>`)}</tbody></table>` : '';
  // FIX-A A11: the inspector-freshness check is the MSP's own housekeeping: shown here only, never as a client finding.
  const up = s.upkeep ? x.chk(s.upkeep) : null;
  // Counts by Schedule word over every source row (summary rows carry a health map, named rows one health word).
  const sched = new Map();
  for (const r of src.rows || []) {
    const h = typeof r.health === 'string' ? { [r.health]: 1 } : r.health;
    for (const [k, v] of Object.entries(h || {})) { const w = scheduleId(k, typeof r.health === 'string' ? r.every : undefined); sched.set(w, (sched.get(w) || 0) + v); }
  }
  const schedLine = counted(sched);
  const upkeep = up ? html`<h3>${t('render.src.upkeepHeading')}</h3><div class="rpt-item" data-origin="liongard"><div class="rpt-item-head"><h4>${up.name}</h4>${x.chip(up.word, { size: 'sm' })}</div><p class="rpt-small">${x.tm('render.src.upkeepText', { who: x.who })}</p>${schedLine ? html`<p>${t('render.src.inspectors', { line: schedLine })}</p>` : ''}${m.meta.edition === 'technical' && up.evidence ? html`<p>${up.evidence}</p>` : ''}${up.fix ? html`<p><strong>${t('render.rec.suggestedAction')}</strong> ${up.fix}</p>` : ''}</div>` : '';
  const register = m.meta.attestationRegister ? registerOf(x) : '';
  return section(x, s, html`<p class="rpt-note" data-origin="liongard">${x.tm('render.src.provenance', { provenance: x.L.basis.provenance, date: x.date(x.L.basis.pulledOn) })}</p>${scopeBlock(x)}<h3>${t('render.basis.systemsInScope')}</h3>${systemsTable(x)}<h3>${t('render.basis.evidenceDates')}</h3>${evidenceDates(x)}${evidenceIndex(x, s)}${table}${ages}${register}${upkeep}`);
}

// Must-fix report-content: the framework scope cards, moved here from About this report.
const scopeBlock = x => html`<h3>${x.t('render.basis.frameworksIn')}</h3>${scopeCards(x)}`;

// S15: the evidence index. One reference per inspector type (no system names, so both editions print it); every
// control's detail cites these refs.
function evidenceIndex(x, s) {
  const t = x.t;
  const idx = Array.isArray(s.index) ? s.index : x.L.evidenceIndex;
  if (!Array.isArray(idx)) return '';
  return html`<h3>${t('render.evindex.heading')}</h3>${idx.length ? html`<p class="rpt-small rpt-muted">${x.tm('render.evindex.intro')}</p><ul class="rpt-evindex" data-origin="liongard">${idx.map(e => html`<li><span class="rpt-mono">${e.ref}</span> ${e.inspector}, ${e.asOf ? html`${t('render.evindex.asOf', { date: x.date(e.asOf) })}` : t('render.evindex.noData')}, ${t('render.evindex.systems', { count: e.systems })}</li>`)}</ul>` : html`<p>${t('render.evindex.none')}</p>`}`;
}
const anyReport = x => x.L.frameworks.some(f => f.report);

// The attestation register (Appendix A, auditor template), shared by both editions.
function registerOf(x) {
  const m = x.model;
  const t = x.t;
  const reg = m.register || {};
  const att = Object.entries(reg.attestations || {});
  const risks = Object.entries(reg.risks || {});
  const gov = Object.entries(reg.governance || {});
  // An empty register is a short closing block: kept with what comes before it (fw-render smoke).
  if (!att.length && !risks.length && !gov.length) return html`<div class="rpt-tail"><h3>${t('render.reg.heading')}</h3><p>${t('render.reg.empty')}</p></div>`;
  return html`<h3>${t('render.reg.heading')}</h3>${att.length || risks.length || gov.length ? html`<div data-origin="msp"><span class="rpt-label">${t('render.reg.label', { who: x.who })}</span>
${att.length ? html`<table><caption>${t('render.reg.attestations')}</caption><thead><tr><th scope="col">${t('render.col.control')}</th><th scope="col">${t('render.reg.attestedBy')}</th><th scope="col">${t('render.reg.document')}</th><th scope="col">${t('render.reg.date')}</th><th scope="col">${t('render.reg.expires')}</th></tr></thead><tbody>${att.map(([k, a]) => { const c = x.ctl(k); return html`<tr><th scope="row">${c ? html`${x.fw(c.packId).name} ${idOf(c)}` : k}</th><td>${a.who}${a.role ? html`, ${a.role}` : ''}</td><td>${a.document || '–'}</td><td class="rpt-date">${x.date(a.date)}</td><td class="rpt-date">${x.date(a.expires)}</td></tr>`; })}</tbody></table>` : ''}
${risks.length ? html`<table><caption>${t('render.reg.risks')}</caption><thead><tr><th scope="col">${t('render.col.control')}</th><th scope="col">${t('render.reg.acceptedBy')}</th><th scope="col">${t('render.reg.reason')}</th><th scope="col">${t('render.needs.until')}</th></tr></thead><tbody>${risks.map(([k, r]) => { const c = x.ctl(k); return html`<tr><th scope="row">${c ? html`${x.fw(c.packId).name} ${idOf(c)}` : k}</th><td>${r.approver}</td><td>${r.reason}${r.compensating ? html`${t('render.reg.compensating')} ${r.compensating}` : ''}</td><td class="rpt-date">${x.date(r.until)}</td></tr>`; })}</tbody></table>` : ''}
${gov.length ? html`<table><caption>${t('render.reg.gov')}</caption><thead><tr><th scope="col">${t('render.col.reference')}</th><th scope="col">${t('render.reg.answer')}</th><th scope="col">${t('render.reg.answeredBy')}</th><th scope="col">${t('render.reg.date')}</th><th scope="col">${t('render.reg.expires')}</th></tr></thead><tbody>${gov.map(([k, g]) => html`<tr><th scope="row" class="rpt-id">${k}</th><td>${['yes', 'partly', 'no'].includes(g.answer) ? t(`render.reg.answer.${g.answer}`) : g.answer}</td><td>${g.who}${g.role ? html`, ${g.role}` : ''}${g.document ? html` (${g.document})` : ''}</td><td class="rpt-date">${x.date(g.date)}</td><td class="rpt-date">${x.date(g.expires)}</td></tr>`)}</tbody></table>` : ''}</div>` : html`<p>${t('render.reg.empty')}</p>`}`;
}

// L4: Appendix A in the client edition: when the evidence was collected and how many systems were counted in each
// area. No per-inspector table, no schedule or health words (inspector upkeep is the IT provider's housekeeping).
function appendixAreas(x, s) {
  const B = x.L.basis;
  const m = x.model;
  const t = x.t;
  const rows = SYSTEMS.map(k => html`<tr><th scope="row">${t(`render.system.${k}`)}</th>${numCell(x, B.systems && B.systems[k] ? x.n(B.systems[k]) : '–')}</tr>`);
  const reg = m.meta.attestationRegister ? registerOf(x) : '';
  return section(x, s, html`<p class="rpt-note" data-origin="liongard">${x.tm('render.src.provenance', { provenance: B.provenance, date: x.date(B.pulledOn) })}</p>${scopeBlock(x)}
<h3>${t('render.basis.evidenceDates')}</h3><dl class="rpt-facts"><dt>${t('render.areas.asOf')}</dt><dd>${x.date(B.pulledOn)}</dd></dl>${evidenceDates(x)}
<table><caption>${t('render.areas.caption')}</caption><thead><tr><th scope="col">${t('render.areas.area')}</th><th scope="col" class="rpt-n">${t('render.areas.counted')}</th></tr></thead><tbody>${rows}</tbody><tfoot><tr><th scope="row">${inspectorsLabel(x)}</th>${numCell(x, x.n('sources.count'))}</tr></tfoot></table>${evidenceIndex(x, s)}${reg}`);
}

// ---------- Appendix B: method, legend, glossary ----------
function appendixMethod(x, s) {
  const t = x.t;
  return section(x, s, html`<h3>${t('render.basis.method')}</h3><p>${s.method}</p>${(s.rules || []).length ? html`<ul>${s.rules.map(r => html`<li>${r}</li>`)}</ul>` : ''}<p>${s.attested}</p>
<h3>${t('render.legend.heading')}</h3><p>${t('render.legend.intro')}</p>${legendTable(x, s.legend, t('render.legend.captionMethod'))}<p class="rpt-note rpt-outdef" data-origin="liongard">${outMark(x)} ${t('render.out.definition')}</p>${vocabTables(x, s.vocab)}
<h3>${t('render.method.glossary')}</h3><dl class="rpt-facts">${(s.glossary || []).map(g => html`<dt>${g.term}</dt><dd>${g.text}</dd>`)}</dl>
<div class="rpt-tail"><h3>${t('render.method.aboutDoc')}</h3><p>${t('render.method.aboutDocText', { who: x.who })}</p></div>`);
}

// ---------- Appendix C: technical appendix (names; opt-in edition only) ----------
function appendixTechnical(x, s) {
  const t = x.t;
  const items = (s.checks || []).map(k => {
    const c = x.chk(k);
    if (!c) return '';
    const age = c.ageSource ? html`<p class="rpt-small rpt-muted">${t('render.tech.age', { source: c.ageSource, when: Number.isFinite(c.days) ? t('render.daysAgo', { count: c.days }) : t('render.never') })}${(c.excludedSources || []).length ? html`${t('render.tech.excluded', { list: c.excludedSources.join(', ') })}` : ''}.</p>` : '';   // FIX-A A6
    // Must-fix report-content (cybersecurity M5): every source behind the check, each with its as-of date and system ID.
    const srcs = (c.sourceItems || []).length ? html`<table class="rpt-srcitems${c.sourceItems.length <= KEEP_ROWS ? ' rpt-srcitems--keep' : ''}"><caption>${t('render.tech.sourcesCaption', { name: c.name })}</caption><thead><tr><th scope="col">${t('render.src.inspector')}</th><th scope="col">${t('render.src.system')}</th><th scope="col">${t('render.tech.systemId')}</th><th scope="col">${t('render.tech.asOf')}</th></tr></thead><tbody>${c.sourceItems.map(i => html`<tr><th scope="row">${i.inspector || '–'}</th><td>${i.name || '–'}${i.role ? html` <span class="rpt-muted">(${t(`render.tech.role.${i.role}`)})</span>` : ''}${i.used === false ? html` <span class="rpt-muted">${t('render.tech.notUsed')}</span>` : ''}</td><td class="rpt-mono">${i.id || '–'}</td><td class="rpt-date">${i.asOf ? x.date(i.asOf) : t('render.never')}</td></tr>`)}</tbody></table>` : '';
    // Live fix (4 Dec 2026, found on a live technical PDF): an entry with no item list and a short sources table is kept in one piece,
    // so its sources table never lands alone on the next page.
    const keep = (c.sourceItems || []).length <= KEEP_ROWS;
    if (!(c.items || []).length) return html`<div class="rpt-item${keep ? ' rpt-item--keep' : ''}"><div class="rpt-item-head"><h3>${c.name}</h3>${x.chip(c.word, { size: 'sm' })}</div>${c.evidence ? html`<p>${c.evidence}</p>` : ''}${age}${srcs}</div>`;
    return html`<div class="rpt-item"><div class="rpt-item-head"><h3>${c.name}</h3>${x.chip(c.word, { size: 'sm' })}</div>${c.evidence ? html`<p>${c.evidence}</p>` : ''}${age}${srcs}
<table><caption>${t('render.tech.caption', { name: c.name, cap: s.cap })}</caption><thead><tr><th scope="col">${t('render.tech.kind')}</th><th scope="col">${t('render.tech.name')}</th><th scope="col">${t('render.col.detail')}</th></tr></thead><tbody>${(c.items || []).map(i => html`<tr><td>${i.kind}</td><th scope="row">${i.t}</th><td>${i.d}${i.tool ? html` (${i.tool})` : ''}</td></tr>`)}</tbody></table>${c.more ? html`<p class="rpt-small">${t('render.tech.more', { count: c.more })}</p>` : ''}</div>`;
  });
  return section(x, s, html`<p class="rpt-warn">${s.warning || ''} ${t('render.tech.share')}</p>${items}`);
}

// ---------- Appendix D: open findings and excluded items ----------
function appendixOpen(x, s) {
  const m = x.model;
  const t = x.t;
  const row = (o, reasonCell) => { const c = x.ctl(o.key); return c ? html`<tr data-ctl="${c.key}"><th scope="row">${idOf(c)}</th><td>${x.fw(c.packId).name}</td><td>${c.name}</td><td><span class="rpt-chips">${x.chips(c, { size: 'sm' })}</span></td><td>${reasonCell}</td></tr>` : ''; };
  const resHead = anyReport(x) ? RESULT_HEADER(x) : t('render.col.result');
  const open = (s.open || []).length ? html`<h3>${t('render.open.heading')}</h3><table><caption>${t('render.open.caption')}</caption><thead><tr><th scope="col">${t('render.col.control')}</th><th scope="col">${t('render.open.framework')}</th><th scope="col">${t('render.col.requirement')}</th><th scope="col">${resHead}</th><th scope="col">${t('render.open.why')}</th></tr></thead><tbody>${s.open.map(o => row(o, html`${o.reason}`))}</tbody></table>` : '';
  const excl = (s.excluded || []).length ? html`<h3>${t('render.open.excludedBy', { who: x.who })}</h3><table><caption>${t('render.open.excludedCaption')}</caption><thead><tr><th scope="col">${t('render.col.control')}</th><th scope="col">${t('render.open.framework')}</th><th scope="col">${t('render.col.requirement')}</th><th scope="col">${resHead}</th><th scope="col">${t('render.reg.reason')}</th></tr></thead><tbody>${s.excluded.map(o => row(o, html`<span data-origin="msp"><span class="rpt-label">${o.label}</span>${(m.blocks[o.reasonBlock] || {}).text || o.reason}</span>`))}</tbody></table>` : '';
  return section(x, s, html`${open}${excl}`, { intro: t('render.open.intro') });
}

// Re-check: the sections an evidence readiness report leaves out (the outside-view list is kept).
// The basis (disclaimers, recency rules) and the compact one-line list of every control always print (honesty rules
// GR-1 and AC-14), even in a short readiness report.
const READY_DROP = new Set(['changes', 'findings', 'recommendations', 'working', 'needs', 'appendix-open']);

const RENDER = {
  cover, basis, summary, changes, results, findings, recommendations, working, needs, outside: outsideSection, controls, signoff,
  'appendix-sources': appendixSources, 'appendix-method': appendixMethod, 'appendix-technical': appendixTechnical, 'appendix-open': appendixOpen,
};

// The document <title> (→ the PDF's Info title, WP0): client, primary framework, date.
// L21: the technical edition says so in the title (the PDF Info title email clients show) and in the footer of every
// page, so a printed or forwarded page that names people is never mistaken for the client report.
const TECH_MARK = EN()('render.techMark');
const techMark = (model, t = EN()) => (model.meta && model.meta.edition === 'technical' ? t('render.techMark') : '');
function titleOf(x) {
  const m = x.model;
  return `${x.t('render.title', { client: m.client.name || x.t('render.client'), framework: x.fwLabel, date: x.date(x.L.basis.pulledOn) })}${m.meta.draft ? x.t('render.titleDraft') : ''}${techMark(m, x.t)}`;
}

// renderHtml(model, { brand, fonts }) → the whole document as a string.
//   brand   { name?, color?: '#RRGGBB', logo?: { src: data:image/png|jpeg, alt, decorative }, clientLogo?: { src },
//             disclaimer?: Markdown text } (WP13's Brand screen; everything optional)
//   fonts   false leaves the embedded Lato and IBM Plex Mono out (tests only; the export always embeds them)
function renderHtml(model, opts = {}) {
  if (!model || model.kind !== 'lgcr-report' || !model.locked) throw new Error('This is not a report model.');
  const x = ctxOf(model, opts);
  const t = x.t;
  const on = model.sections.filter(s => s.on && RENDER[s.id]);
  const coverSec = on.find(s => s.id === 'cover');
  // Must-fix report-content (UI designer issue 1): the executive summary comes straight after the cover; an empty
  // "Where the evidence shows controls working" is dropped (the summary says it in one line); "Controls outside
  // Liongard's view" prints right before the control-by-control section (it is built from that section's data).
  const sumSec = on.find(s => s.id === 'summary');
  const rest = [];
  for (const s of on) {
    if (s.id === 'cover' || s.id === 'summary') continue;
    if (s.id === 'working' && !(s.checks || []).length) continue;
    // Re-check: an evidence readiness report is short: cover, summary, the sources to connect (results), the
    // outside-view list, sign-off and the appendices. No control tables, findings or plan (nothing was read).
    // A check Liongard did read that fails still prints under Key findings (a readiness report never hides a FAIL).
    if (model.meta.readiness && READY_DROP.has(s.id) && !(s.id === 'findings' && (s.checks || []).length)) {
      if (s.id === 'controls' && (s.frameworks || []).some(f => outsideRows(x, f).length)) rest.push({ id: 'outside', title: t('render.out.title'), frameworks: s.frameworks });
      continue;
    }
    if (s.id === 'controls' && (s.frameworks || []).some(f => outsideRows(x, f).length)) rest.push({ id: 'outside', title: t('render.out.title'), frameworks: s.frameworks });
    rest.push(s);
  }
  if (sumSec) rest.unshift(sumSec);
  const firstApp = rest.find(s => /^appendix-/.test(s.id));
  // Only the summary, the control-by-control section and the first appendix start a page: results and the outside-view
  // list flow on after a gap, so a short tail (About this report's facts, the governance table) is never left alone on
  // a page before a forced break (near-empty page rule).
  x.pageIds = new Set(['summary', 'controls', ...(firstApp ? [firstApp.id] : [])]);
  if (model.meta.readiness) x.pageIds.delete(firstApp ? firstApp.id : '');
  if (rest[0]) x.pageIds.add(rest[0].id);
  const toc = html`<nav class="rpt-toc" aria-labelledby="toc-h"><h2 id="toc-h">${t('render.contents')}</h2><ol>${rest.map(s => html`<li><a href="#sec-${s.id}">${s.title}</a></li>`)}</ol></nav>`;
  const css = `${opts.fonts === false ? '' : fontCss()}\n${reportCss()}\n${BRAND.brandCss(x.slot)}\n@page{size:${x.page === 'Letter' ? 'letter' : 'A4'};margin:${PAGE_MARGIN}}`;
  const cls = model.meta.classification || (coverSec && coverSec.classification) || '';
  // <html lang dir>: English keeps its two tags (en-GB, en-US) and no dir attribute (ltr is the default), so an
  // English document is unchanged; another language says its own tag, and dir="rtl" for ar, he, fa and ur.
  const dir = t.en ? '' : raw(` dir="${t.dir}"`);
  const doc = html`<!doctype html>
<html lang="${x.lang}"${dir} class="rpt--${x.page}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="Liongard Compliance Reports">
<title>${titleOf(x)}</title>
<style>${raw(css.replace(/<\/style/gi, '<\\/style'))}</style>
</head>
<body class="rpt rpt--${x.page}">
${model.meta.draft ? html`<div class="rpt-watermark" aria-hidden="true">${t('render.watermark')}</div>` : ''}<a class="rpt-skip" href="#sec-${model.meta.readiness ? (rest[0] || { id: 'summary' }).id : 'basis'}">${t('render.skip')}</a>
<div class="rpt-paper">
<main id="main" class="rpt-main">
${coverSec ? cover(x, coverSec) : ''}
${toc}
${rest.map(s => RENDER[s.id](x, s))}
</main>
<footer class="rpt-docfoot"><span>${model.provenance.line}</span><span>${t('render.footer.report')} <span class="rpt-mono">${model.meta.reportId}</span>${t('render.footer.version', { version: model.meta.version })}${model.meta.draft ? t('render.draftTag') : ''}${techMark(model, t)}</span>${cls ? html`<span data-origin="msp">${cls}</span>` : ''}</footer>
</div>
</body>
</html>
`;
  return t.dir === 'rtl' ? isolateLtr(String(doc)) : String(doc);
}

// i18n-qa, right-to-left reports only: a run of Latin text, an ID or an ISO date inside right-to-left text is wrapped in
// Unicode isolates (LRI … PDI), so it keeps its own left-to-right order: "21(2)(e)" never prints as "(e)(2)21", a date
// range "2026-11-16–2026-11-30" never becomes "30-11-2026–16-11-2026", and an English sentence keeps its full stop at
// its end. Body text only (attributes, <head> and text already marked dir="ltr" are left alone); a plain number
// ("9", "2026") is left alone. Left-to-right documents are never touched.
const RTL_LETTER = String.raw`\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF`;
const LTR_L = String.raw`A-Za-z0-9\u00C0-\u024F\u0370-\u03FF\u0400-\u04FF`;
const LTR_CORE = String.raw`[${LTR_L}][^${RTL_LETTER}]*[${LTR_L})\]%+]`;
// mf-qa: an English sentence on its own keeps a closing quote with its full stop ('… tested".'), so the quote and stop
// stay inside the isolate with the sentence (\uE013 / \uE014 are the escaped " and ' while isolateText runs).
const LTR_RUN = new RegExp(String.raw`${LTR_CORE}(?:[.,;:!?)\]\uE013\uE014\u2019\u201D]+(?=\s*$))?|[${LTR_L}]`, 'gu');   // text with no RTL letter
const LTR_RUN_IN = new RegExp(String.raw`${LTR_CORE}|[${LTR_L}]`, 'gu');                       // inside RTL text
const ENT = { '&amp;': '\uE010', '&lt;': '\uE011', '&gt;': '\uE012', '&quot;': '\uE013', '&#39;': '\uE014' };
const UNENT = Object.fromEntries(Object.entries(ENT).map(([k, v]) => [v, k]));
function isolateText(s) {
  const d = s.replace(/&(?:amp|lt|gt|quot|#39);/g, m => ENT[m]);
  // A full stop after a Latin run belongs to the run only when the text has no right-to-left letter at all (an English
  // sentence on its own); inside an Arabic sentence it is that sentence's full stop.
  const re = new RegExp(`[${RTL_LETTER}]`, 'u').test(d) ? LTR_RUN_IN : LTR_RUN;
  const out = d.replace(re, m => {
    if (!/[A-Za-z\u00C0-\u024F\u0370-\u04FF]|\d[^\s\d]+\d/u.test(m)) return m;
    // A closing bracket whose opener is outside the run (Arabic "… (Windows, NinjaOne)") stays outside it, so the pair
    // mirrors together in the right-to-left text.
    let run = m, tail = '';
    while (/[)\]][.,;:!?]*$/.test(run) && (run.split('(').length < run.split(')').length || run.split('[').length < run.split(']').length)) {
      const k = run.search(/[)\]][.,;:!?]*$/);
      tail = run.slice(k) + tail;
      run = run.slice(0, k).replace(/\s+$/, w => { tail = w + tail; return ''; });
    }
    return run ? `\u2066${run}\u2069${tail}` : m;
  });
  return out.replace(/[\uE010-\uE014]/g, c => UNENT[c]);
}
function isolateLtr(doc) {
  const at = doc.indexOf('<body');
  if (at < 0) return doc;
  let ltrDepth = 0;
  const stack = [];
  const body = doc.slice(at).replace(/(<[^>]*>)|([^<]+)/g, (m, tag, text) => {
    if (tag) {
      const close = /^<\//.test(tag);
      const name = (/^<\/?([a-zA-Z0-9]+)/.exec(tag) || [])[1];
      if (!name || /\/>$/.test(tag) || /^(br|img|meta|col|hr|input|link|wbr)$/i.test(name)) return tag;
      if (close) { const ltr = stack.pop(); if (ltr) ltrDepth--; }
      else { const ltr = /\sdir="ltr"/.test(tag); stack.push(ltr); if (ltr) ltrDepth++; }
      return tag;
    }
    return ltrDepth ? text : isolateText(text);
  });
  return doc.slice(0, at) + body;
}

// The font stack of the printToPDF footer: Arial first (as before), then a font per script, so a provenance line or
// classification in any language prints without missing glyphs (English keeps its original stack byte for byte).
// (Single quotes: the stack sits inside a double-quoted style attribute.)
const FOOTER_FONTS = "Arial,Helvetica,'Hiragino Sans','PingFang SC','Apple SD Gothic Neo','Geeza Pro','Arial Hebrew',Thonburi,'Kohinoor Devanagari','Yu Gothic','Microsoft YaHei','Malgun Gothic','Segoe UI','Leelawadee UI','Nirmala UI',sans-serif";

// The printToPDF footer (WP0 §5 and the working option set): provenance · report ID and version · Page X of Y, in
// Arial 11px #5B6B82 with print-color-adjust:exact. Every value is escaped (AC-16: the footer is HTML too). WP10's
// pdf.js passes this as footerTemplate.
function footerTemplate(model) {
  const t = I18N.translator(model.meta.language || 'en-GB');
  // Must-fix one-report-per-framework: one framework's own report keeps its suffix ("Report 4825b0ac-ce v1").
  const id = model.meta.parentReportId ? `${String(model.meta.parentReportId).slice(0, 8)}-${model.meta.suffix || ''}` : String(model.meta.reportId || '').slice(0, 8);
  const left = `${model.provenance.line} · ${t('render.footer.short', { id, version: model.meta.version })}${model.meta.draft ? t('render.draftTag') : ''}`;
  // L21: the technical mark never splits across lines (it wraps whole, under the provenance, when the line is long).
  const mark = techMark(model, t) ? `<span style="white-space:nowrap;font-weight:bold;color:#14202E">${esc(techMark(model, t))}</span>` : '';
  const fonts = t.en ? 'Arial,Helvetica,sans-serif' : FOOTER_FONTS;
  const dir = t.en ? '' : `direction:${t.dir};`;
  return '<div style="-webkit-print-color-adjust:exact;print-color-adjust:exact;font:11px ' + fonts + ';' + dir +
    'color:#5B6B82;width:100%;padding:0 40px;display:flex;justify-content:space-between;gap:12px">' +
    `<span>${t.dir === 'rtl' ? isolateText(esc(left)) : esc(left)}${mark}</span>` +
    `<span style="white-space:nowrap">${esc(t('render.footer.pageBefore'))}<span class="pageNumber"></span>${esc(t('render.footer.pageMiddle'))}<span class="totalPages"></span>${esc(t('render.footer.pageAfter'))}</span></div>`;
}

module.exports = { officialRow, renderHtml, footerTemplate, titleOf, dateOf, scheduleWord, SCHEDULE, CSP, PAGE_MARGIN, RENDER, TECH_MARK, KEEP_ROWS,
  fontCss, reportCss, isolateLtr };   // drift report (render-drift.js) shares the shell
