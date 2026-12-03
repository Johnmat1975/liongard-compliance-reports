// Report output languages (i18n foundation, 1 Dec 2026; notes docs/build/i18n-foundation.md).
//
// The report's own wording lives in src/main/report/i18n/<code>.json, one flat object of stable keys per language.
// en.json is the source: every string a report, its CSV or its PDF footer prints comes from it. Another language is a
// data file only (same keys; a missing key falls back to English, and test/i18n.test.js fails when any language lacks
// a key en has). The app UI stays English; only the report output changes.
//
// Values
//   "text {name}"                       named parameters; a number parameter is formatted for the report locale
//   { "one": "…", "other": "…" }         plural forms chosen by Intl.PluralRules on params.count (or params[$count])
//   [ "…", "…" ]                         a list (lint.claims, basis points, method rules): t.list(key)
// Nothing here reads a clock: dates are ISO strings from the model, formatted with Intl.DateTimeFormat in UTC (AC-25).
//
// Exports
//   translator(language) → t            t(key, params) plus t.list, t.has, t.data, t.src, t.date, t.num, t.status,
//                                       t.unit; t.code (locale file), t.tag (<html lang>), t.dir, t.en
//   languages() → [tag]                 every accepted report.language: en, en-GB, en-US, then each locale file code
//   normalise(language) → tag | null    an accepted tag, or null (unknown language, or no locale file for it)
//   codeOf(language), dirOf(language), available() (locale codes), statusOf(language), status(), load(code), flatKeys
//   catalogue() → [{ code, name, native, dir, reviewed, machine, reviewer, date }]   the picker list (English names)
//   viewStatus(language) → { languageStatus, languages }                            what report views carry (IPC)
//   register(code, dict, status)        tests only (the pseudo-locale): an in-memory locale
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const DIR = __dirname;
const RTL = Object.freeze(['ar', 'he', 'fa', 'ur']);
const CODE_RE = /^[a-z]{2,3}$/;
const TAG_RE = /^([a-z]{2,3})(?:-([A-Z]{2}|[A-Z][a-z]{3}))?$/;

const cache = new Map();      // code → dict
const extra = new Map();      // code → { dict, status } (register, tests only)

// ---------- Locale files ----------
function available() {
  const files = fs.readdirSync(DIR).filter(f => /^[a-z]{2,3}\.json$/.test(f)).map(f => f.slice(0, -5));
  return [...new Set(['en', ...files, ...extra.keys()])].sort((a, b) => (a === 'en' ? -1 : b === 'en' ? 1 : a.localeCompare(b)));
}
function load(code) {
  if (extra.has(code)) return extra.get(code).dict;
  if (cache.has(code)) return cache.get(code);
  if (!CODE_RE.test(String(code))) return null;
  const file = path.join(DIR, `${code}.json`);
  if (!fs.existsSync(file)) return null;
  const dict = JSON.parse(fs.readFileSync(file, 'utf8'));
  cache.set(code, dict);
  return dict;
}
let statusCache = null;
function status() {
  if (!statusCache) {
    const file = path.join(DIR, 'status.json');
    statusCache = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  }
  const out = { ...statusCache };
  for (const [k, v] of extra) if (v.status) out[k] = v.status;
  return out;
}

// ---------- Language tags ----------
// The locale file a report.language uses: 'en-GB' → 'en', 'fr-CA' → 'fr'.
const codeOf = language => { const m = TAG_RE.exec(String(language || '')); return m ? m[1] : 'en'; };
const dirOf = language => (RTL.includes(codeOf(language)) ? 'rtl' : 'ltr');
// Accepted values: 'en', 'en-GB', 'en-US', and every locale file's code, alone or with a region ('fr', 'fr-CA', 'pt-BR').
function normalise(language) {
  if (typeof language !== 'string') return null;
  const m = TAG_RE.exec(language.trim());
  if (!m) return null;
  return available().includes(m[1]) ? language.trim() : null;
}
const languages = () => ['en', 'en-GB', 'en-US', ...available().filter(c => c !== 'en')];

// Review state (owner decision 2): every translation is machine-drafted and carries reviewed:false until a native
// speaker signs it off in status.json. English is the source.
function statusOf(language) {
  const code = codeOf(language);
  if (code === 'en') return { language: language || 'en', code, reviewed: true, reviewer: null, date: null, source: true, machine: false };
  const s = status()[code] || {};
  const reviewed = s.reviewed === true;
  return { language, code, reviewed, reviewer: s.reviewer || null, date: s.date || null, source: false, machine: !reviewed };
}

// The report languages for a picker: one row per locale file, English first. `name` is the English name (the app UI is
// English), `native` the language's own name; `reviewed:false` means "machine-translated, not yet reviewed".
function catalogue() {
  const en = new Intl.DisplayNames(['en'], { type: 'language' });
  return available().map(code => {
    let native = code;
    try { native = new Intl.DisplayNames([code], { type: 'language' }).of(code) || code; } catch { /* unknown to ICU */ }
    const st = statusOf(code);
    return { code, name: (() => { try { return en.of(code) || code; } catch { return code; } })(), native, dir: dirOf(code), reviewed: st.reviewed, machine: st.machine, reviewer: st.reviewer, date: st.date };
  });
}
// The languageStatus a report view carries (IPC): the review state of the report's language, plus the picker list.
const viewStatus = language => ({ languageStatus: statusOf(language || 'en-GB'), languages: catalogue() });

// ---------- Translator ----------
const isPlural = v => !!v && typeof v === 'object' && !Array.isArray(v) && typeof v.other === 'string';

// The <html lang> tag: English keeps its two printed forms (en-US, else en-GB, as before); others as chosen.
function tagOf(language) {
  const code = codeOf(language);
  if (code === 'en') return language === 'en-US' ? 'en-US' : 'en-GB';
  return normalise(language) || code;
}

const ENG_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function translator(language) {
  const code = available().includes(codeOf(language)) ? codeOf(language) : 'en';
  const tag = code === 'en' ? tagOf(language) : tagOf(language);
  const en = load('en');
  const dict = load(code) || en;
  const english = code === 'en';
  // Arabic uses Latin digits here so numbers match control IDs, dates and the evidence (a documented choice).
  const intlTag = code === 'ar' ? `${tag}-u-nu-latn` : tag;
  let plural = null, numFmt = null, dateFmt = null;
  const pluralOf = n => { plural = plural || new Intl.PluralRules(english ? 'en' : intlTag); return plural.select(Number(n)); };
  const num = n => {
    if (typeof n !== 'number' || !Number.isFinite(n) || english) return String(n);
    numFmt = numFmt || new Intl.NumberFormat(intlTag, { maximumFractionDigits: 2 });
    return numFmt.format(n);
  };
  const raw = key => (Object.hasOwn(dict, key) ? dict[key] : Object.hasOwn(en, key) ? en[key] : undefined);
  const fill = (s, params) => s.replace(/\{([A-Za-z0-9_]+)\}/g, (all, k) => (params && Object.hasOwn(params, k) ? (typeof params[k] === 'number' ? num(params[k]) : String(params[k] ?? '')) : all));

  function t(key, params) {
    const v = raw(key);
    if (v === undefined) throw new Error(`i18n: no text for "${key}".`);
    if (typeof v === 'string') return fill(v, params);
    if (isPlural(v)) {
      const n = params ? params[v.$count || 'count'] : undefined;
      const form = Number.isFinite(Number(n)) && Object.hasOwn(v, pluralOf(n)) ? v[pluralOf(n)] : v.other;
      return fill(form, params);
    }
    throw new Error(`i18n: "${key}" is not text.`);
  }
  t.code = code;
  t.tag = tag;
  t.dir = dirOf(code);
  t.en = english;
  t.has = key => raw(key) !== undefined;
  t.list = key => { const v = raw(key); return Array.isArray(v) ? [...v] : []; };
  t.num = num;
  // Source data with an English value of its own (engine check names, units): English keeps the data's own text; a
  // translation replaces it only where the locale file has the key.
  t.data = (key, englishValue, params) => (english || !Object.hasOwn(dict, key) ? englishValue : t(key, params));
  // A status word (PASS, IN PART · AGING, …): translated with its exact meaning; the word in the model stays English
  // (it is an identifier the glyphs, the diff and the linter read).
  t.status = word => {
    if (english) return word;
    return String(word).split(' · ').map(w => (t.has(`status.${w}`) ? t(`status.${w}`) : w)).join(' · ');
  };
  // A unit noun from the engine ("managed endpoints"), with its count for the plural form.
  t.unit = (unit, count) => {
    const u = String(unit || '');
    if (english || !u) return u;
    const key = `unit.${u}`;
    return Object.hasOwn(dict, key) ? t(key, { count: Number.isFinite(count) ? count : 2 }) : u;
  };
  // A date (ISO string, the day part only; no Date object for English, so no time zone can move a day).
  t.date = iso => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
    if (!m) return '';
    if (english) {
      const [y, mo, d] = [m[1], ENG_MONTHS[Number(m[2]) - 1] || '', String(Number(m[3]))];
      return tag === 'en-US' ? `${mo} ${d}, ${y}` : `${d} ${mo} ${y}`;
    }
    dateFmt = dateFmt || new Intl.DateTimeFormat(intlTag, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
    return dateFmt.format(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  };
  // A sentence another module wrote in English from an en.json "src.*" template (roll-up, recency, exclusions,
  // snapshot): matched back to its key and parameters, then printed in the report language. Unknown text (an engine
  // sentence, pack text) is returned as it is.
  t.src = text => {
    if (english || typeof text !== 'string' || !text) return text;
    for (const r of reverse()) {
      const m = r.re.exec(text);
      if (!m) continue;
      const params = {};
      r.names.forEach((k, i) => { const v = m[i + 1]; params[k] = /^\d+$/.test(v) ? Number(v) : t.src(v); });
      return t(r.key, params);
    }
    return text;
  };
  return t;
}

// en.json "src.*" templates as anchored regular expressions (longest first, so a specific one wins).
let reverseCache = null;
function reverse() {
  if (reverseCache) return reverseCache;
  const en = load('en');
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const out = [];
  for (const [key, v] of Object.entries(en)) {
    if (!key.startsWith('src.')) continue;
    const forms = typeof v === 'string' ? [v] : isPlural(v) ? Object.entries(v).filter(([k]) => k !== '$count').map(([, f]) => f) : [];
    for (const f of forms) {
      const names = [];
      const re = esc(f).replace(/\\\{([A-Za-z0-9_]+)\\\}/g, (all, k) => { names.push(k); return '(.+?)'; });
      out.push({ key, names, re: new RegExp(`^${re}$`, 's'), len: f.length });
    }
  }
  reverseCache = out.sort((a, b) => b.len - a.len);
  return reverseCache;
}

// Every key of a locale object (lists and plural objects count as one key).
const flatKeys = dict => Object.keys(dict || {}).filter(k => !k.startsWith('_'));

// Tests only: an in-memory locale (the pseudo-locale 'xx'). Not reachable from IPC.
function register(code, dict, st = null) {
  if (!CODE_RE.test(code)) throw new Error('i18n: bad locale code.');
  extra.set(code, { dict, status: st });
}
function unregister(code) { extra.delete(code); }

// The English translator, for modules that write English source text (roll-up, recency, exclusions, lint messages).
let enT = null;
const EN = () => (enT = enT || translator('en'));

module.exports = { translator, languages, normalise, codeOf, dirOf, tagOf, available, load, status, statusOf, catalogue, viewStatus, flatKeys, register, unregister, EN, RTL };
