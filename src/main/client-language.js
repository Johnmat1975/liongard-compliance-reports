// Must-fix language-picker (2 Dec 2026): the client's default report language, in one place.
//   COUNTRY_LANGUAGE        { ISO country → language } for the report languages the app ships (locale files)
//   fromCountry(code)       'fr' for FR, 'de' for DE/AT/CH/LI, 'ja' for JP, …; 'en-US' for the US; 'en-GB' otherwise
//   countryLanguages()      the map, limited to languages with a locale file (what the renderer resolves with live)
//   resolve({ saved, countries, brand }) → { language, source, country, saved }
//     source: 'client'  the MSP chose it for this client (profile.json `language`)
//             'brand'   the MSP's Brand default (an explicit MSP-wide choice beats the inferred country, as before)
//             'country' from the client's first-listed country
//             'region'  no country: the MSP's region (US → English (US))
//             'default' English (UK)
// The app UI stays English; this only picks the language of the PDF, HTML and CSV a new report starts with.
'use strict';

const I18N = require('./report/i18n');

const COUNTRY_LANGUAGE = Object.freeze({
  US: 'en-US',
  FR: 'fr', MC: 'fr',
  DE: 'de', AT: 'de', CH: 'de', LI: 'de',
  ES: 'es', MX: 'es', AR: 'es', CL: 'es', CO: 'es', PE: 'es',
  NL: 'nl',
  IT: 'it', SM: 'it',
  PT: 'pt', BR: 'pt',
  JP: 'ja',
  AE: 'ar', SA: 'ar', QA: 'ar', KW: 'ar', BH: 'ar', OM: 'ar', EG: 'ar', JO: 'ar',
  // Belgium, Luxembourg, Canada and other multi-language countries stay English: the MSP picks per client.
});

const usable = lang => typeof lang === 'string' && !!I18N.normalise(lang) && (I18N.codeOf(lang) === 'en' || I18N.available().includes(I18N.codeOf(lang)));

function fromCountry(code) {
  const lang = COUNTRY_LANGUAGE[String(code || '').toUpperCase()];
  return lang && usable(lang) ? lang : 'en-GB';
}
function countryLanguages() {
  return Object.fromEntries(Object.entries(COUNTRY_LANGUAGE).filter(([, l]) => usable(l)));
}
// A saved per-client language: one of I18N.languages() (bare 'en' is stored as en-GB), else null.
function clean(language) {
  if (language == null || language === '') return null;
  if (!usable(language)) return undefined;   // invalid: the caller refuses it
  return language === 'en' ? 'en-GB' : I18N.normalise(language);
}

function resolve({ saved = null, countries = null, brand = {} } = {}) {
  const list = Array.isArray(countries) ? countries.filter(c => typeof c === 'string' && /^[A-Z]{2}$/.test(c)) : [];
  const country = list[0] || null;
  const own = clean(saved);
  if (own) return { language: own, source: 'client', country, saved: own };
  const b = brand || {};
  if (b.language && clean(b.language)) return { language: clean(b.language), source: 'brand', country, saved: null };
  if (country) return { language: fromCountry(country), source: 'country', country, saved: null };
  if (String(b.region || '').toUpperCase() === 'US') return { language: 'en-US', source: 'region', country: null, saved: null };
  return { language: 'en-GB', source: 'default', country: null, saved: null };
}

module.exports = { COUNTRY_LANGUAGE, fromCountry, countryLanguages, clean, resolve };
