// Paper size (spec D8, live fix L11; owner decision Q1). The paper follows the CLIENT, because the client prints and
// files the report. Pure: no clock, no I/O.
//
//   resolve({ override, profile, msp }) → Paper = { size: 'A4'|'Letter', source, country, label }
//     1. override       the per-report choice (draft.pageSize, or an export's own pageSize)         source 'report'
//     2. profile        the client profile's FIRST-listed country: Letter for US, CA, MX, PH, CL, CO, VE; else A4
//                                                                                                   source 'client'
//     3. msp            the MSP Brand default, only when the client has no country: msp.pageSize, else Letter
//                       when msp.region is US or CA, else A4                                         source 'msp'
//     (nothing at all → A4, source 'default')
//   mspOf(brand, settings) → { pageSize, region }   the Brand page size and region (settings region as fallback)
//   label(paper) → "A4, from client country GB"     the Builder's wording
//   LETTER_COUNTRIES, PAGE_SIZES
'use strict';

const PAGE_SIZES = Object.freeze(['A4', 'Letter']);
// Countries where US Letter is the everyday paper size (first-listed country only).
const LETTER_COUNTRIES = Object.freeze(['US', 'CA', 'MX', 'PH', 'CL', 'CO', 'VE']);
const MSP_LETTER_REGIONS = Object.freeze(['US', 'CA']);

const sizeOf = v => (PAGE_SIZES.includes(v) ? v : null);
const codeOf = v => (typeof v === 'string' && /^[A-Za-z]{2}$/.test(v.trim()) ? v.trim().toUpperCase() : null);

// The client's first-listed country, or null ("Not sure", empty, or no profile).
function firstCountry(profile) {
  const c = profile && Array.isArray(profile.countries) ? profile.countries : null;
  return c && c.length ? codeOf(c[0]) : null;
}

// The Builder's wording (app UI, English): en.json paper.*.
const EN = require('./i18n').EN;
function label(p) {
  if (!p) return '';
  const t = EN();
  const name = p.size === 'Letter' ? t('paper.letter') : t('paper.a4');
  if (p.source === 'report') return t('paper.report', { name });
  if (p.source === 'client') return t('paper.client', { name, country: p.country });
  if (p.source === 'msp') return t('paper.msp', { name });
  return t('paper.default', { name });
}

function resolve({ override = null, profile = null, msp = null } = {}) {
  const done = (size, source, country = null) => { const p = { size, source, country }; p.label = label(p); return p; };
  const o = sizeOf(override);
  if (o) return done(o, 'report');
  const country = firstCountry(profile);
  if (country) return done(LETTER_COUNTRIES.includes(country) ? 'Letter' : 'A4', 'client', country);
  const m = msp || {};
  if (sizeOf(m.pageSize)) return done(m.pageSize, 'msp');
  const region = codeOf(m.region);
  if (region) return done(MSP_LETTER_REGIONS.includes(region) ? 'Letter' : 'A4', 'msp');
  return done('A4', 'default');
}

function mspOf(brand, settings) {
  const b = brand || {};
  return { pageSize: sizeOf(b.pageSize), region: codeOf(b.region) || codeOf(settings && settings.region) || null };
}

module.exports = { resolve, mspOf, label, firstCountry, LETTER_COUNTRIES, PAGE_SIZES };
