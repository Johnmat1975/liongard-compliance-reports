// Status chips (WP9, spec D16; UI designer §3.2; accessibility reviewer §1.7 and §3).
//
// The status vocabulary is fixed and never brandable. Every chip carries three cues, so it reads on a black-and-white
// laser printer and for a colour-blind reader:
//   word     the D16 word, always printed as text (PASS, IN PART, FAIL, ...), with an AGING or STALE modifier
//   glyph    an inline SVG shape (not a font glyph: Lato has no ◐ ◇ ⚑, and fallback fonts vary between viewers)
//   pattern  the fill/border style in report.css: outline+tint, hatch, solid, heavy outline, dotted, dashed, flat, dots
//
// The glyph is aria-hidden, so a screen reader hears only the word. The word comes from the model (rollup.wordOf /
// model.checkWord), never from MSP text.
const { html, raw } = require('./html');

// Inline SVG paths, 12 × 12, drawn in currentColor (so the chip's fixed ink colours them).
const SVG = Object.freeze({
  pass: '<path d="M2.4 6.4l2.4 2.4 4.8-5.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  part: '<circle cx="6" cy="6" r="4.3" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M6 1.7a4.3 4.3 0 0 1 0 8.6z" fill="currentColor"/>',
  fail: '<path d="M3 3l6 6M9 3l-6 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  risk: '<path d="M3 10.8V1.4M3 1.9h6.2L7.7 4.2l1.5 2.3H3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>',
  att: '<path d="M6 1.4L10.6 6 6 10.6 1.4 6z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>',
  await: '<path d="M3 1.6h6M3 10.4h6M3.6 1.6C3.6 4.4 8.4 4.4 8.4 6S3.6 7.6 3.6 10.4M8.4 1.6C8.4 4.4 3.6 4.4 3.6 6s4.8 1.6 4.8 4.4" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>',
  na: '<path d="M2.8 6h6.4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  none: '<circle cx="6" cy="6" r="4.3" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M3 9l6-6" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>',
  clock: '<circle cx="6" cy="6" r="4.4" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M6 3.4V6l1.9 1.3" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>',
});

// D16 base word → chip kind (the CSS modifier class rpt-chip--<kind> and the glyph).
const KIND = Object.freeze({
  'PASS': 'pass', 'IN PART': 'part', 'FAIL': 'fail', 'RISK ACCEPTED': 'risk', 'ATTESTED': 'att',
  'AWAITING ATTESTATION': 'await', 'NOT ASSESSED': 'na', 'NO EVIDENCE': 'none',
});
const WORDS = Object.freeze(Object.keys(KIND));
const MODIFIERS = Object.freeze(['AGING', 'STALE']);

// How each pattern reads in greyscale (Appendix B and the tests use this; report.css draws it).
const PATTERN = Object.freeze({
  pass: 'light tint, thin solid outline', part: 'diagonal hatch, solid outline', fail: 'solid dark fill, white word',
  risk: 'heavy solid outline, no fill', att: 'dotted outline, no fill', await: 'dashed outline, no fill',
  na: 'flat grey, no outline', none: 'dotted grey fill, dotted outline',
});

const svg = (kind, cls = 'rpt-glyph') =>
  raw(`<svg class="${cls}" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false">${SVG[kind] || SVG.na}</svg>`);

// "IN PART · AGING" → { base: 'IN PART', modifier: 'AGING', kind: 'part' }. Unknown words print as NOT ASSESSED style
// with their own text (never as a pass).
function parseWord(word) {
  const [base0, mod0] = String(word || '').split(' · ');
  const base = base0.trim().toUpperCase();
  const modifier = mod0 && MODIFIERS.includes(mod0.trim().toUpperCase()) ? mod0.trim().toUpperCase() : null;
  return { base, modifier, kind: KIND[base] || 'na' };
}

// chip(word, { size }) → SafeHtml: <span class="rpt-chip rpt-chip--fail"><svg/>FAIL</span>, plus a modifier part.
// `size: 'sm'` is the table size. The class names are fixed; nothing in them comes from data.
// i18n: `label` (optional) prints a word in the report language (i18n translator.status); the class, glyph and pattern
// always come from the English word, so a translation can never change what a chip means.
function chip(word, { size = null, label = null } = {}) {
  const { base, modifier, kind } = parseWord(word);
  const cls = `rpt-chip rpt-chip--${kind}${modifier ? ` rpt-chip--${modifier.toLowerCase()}` : ''}${size === 'sm' ? ' rpt-chip--sm' : ''}`;
  const say = w => (label ? label(w) : w);
  return html`<span class="${cls}">${svg(kind)}<span class="rpt-chip-w">${say(base || 'NOT ASSESSED')}</span>${modifier ? html` <span class="rpt-chip-mod">${svg('clock')}· ${say(modifier)}</span>` : ''}</span>`;
}

// The chips for one control: a risk-accepted control keeps its FAIL (D19), so it shows FAIL and RISK ACCEPTED.
function controlChips(control, opts) {
  if (control && control.status === 'risk') {
    const mod = parseWord(control.word).modifier;
    return html`${chip(mod ? `FAIL · ${mod}` : 'FAIL', opts)} ${chip('RISK ACCEPTED', opts)}`;
  }
  return chip(control ? control.word : 'NOT ASSESSED', opts);
}

module.exports = { chip, controlChips, svg, parseWord, KIND, WORDS, MODIFIERS, PATTERN, SVG };
