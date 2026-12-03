// WP9: the MSP brand slot and the fixed status palette (spec D16, GR-10, AC-18; UI designer §3.2-3.3; accessibility
// reviewer §3). Contrast is computed with the WCAG formula, not estimated.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const B = require('../src/main/report/brand');
const { renderHtml } = require('../src/main/report/render-html');
const { KIND, PATTERN } = require('../src/main/report/glyphs');
const { stateOf, build } = require('./helpers/report-fixture');

const CSS = fs.readFileSync(path.join(__dirname, '../src/main/report/report.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

// The first :root block's custom properties.
function tokens() {
  const m = /:root\{([^}]*)\}/.exec(CSS);
  return Object.fromEntries([...m[1].matchAll(/(--[\w-]+)\s*:\s*([^;]+);?/g)].map(x => [x[1], x[2].trim()]));
}
// Top-level rules as [selector, body] (media blocks flattened; good enough for this stylesheet).
function rules(css = CSS) {
  return [...css.replace(/@media[^{]*\{/g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(m => [m[1].trim(), m[2]]);
}

// 20 synthetic brand colours across the wheel, light, dark and mid-tone (no real company's palette).
const COLOURS = ['#FFD100', '#E30613', '#8DC63F', '#00AEEF', '#FF6600', '#0B1F3A', '#F5F5F5', '#7F7F7F', '#6A1B9A', '#00A651',
  '#FFFFFF', '#000000', '#FFC0CB', '#40E0D0', '#808000', '#4B0082', '#FF00FF', '#2457C5', '#C9A227', '#123'];

test('AC-18: #FFD100 gets heading ink of at least 4.5:1 and navy text on the band; no collision', () => {
  const s = B.brandSlot('#FFD100');
  assert.equal(s.collision, null);
  assert.ok(B.contrast(s.brandInk, '#FFFFFF') >= 4.5, s.brandInk);
  assert.notEqual(s.brandInk, '#FFD100');
  assert.equal(s.inkAdjusted, true);
  assert.equal(s.brand, '#FFD100');
  assert.equal(s.onBrand, B.NAVY);
  assert.ok(B.contrast(s.onBrand, s.brand) >= 4.5);
  assert.equal(s.band, 'band');
  // The derived ink keeps the yellow's hue (darkened in OKLCH, not swapped for another colour).
  assert.ok(B.hueGap(B.toOklch(s.brandInk).H, B.toOklch('#FFD100').H) < 12);
});

test('AC-18: #E30613 triggers the collision rule: brand on the cover band and rules only, headings neutral', () => {
  const s = B.brandSlot('#E30613');
  assert.equal(s.collision, 'fail');
  assert.equal(s.brand, '#E30613');
  assert.equal(s.brandInk, B.INK);
  assert.equal(s.brandTint, B.NEUTRAL_TINT);
  assert.ok(s.messages.some(m => /FAIL/.test(m)));
  assert.equal(B.brandSlot('#00A651').collision, 'pass');
  assert.equal(B.brandSlot('#FF6600').collision, 'fail', 'orange reads as a warning red');
  assert.equal(B.brandSlot('#7F7F7F').collision, null, 'greys never collide');
});

test('GR-10: 20 synthetic brand colours: ink ≥ 4.5:1 on white, text on the band ≥ 4.5:1, ink on the tint ≥ 7:1', () => {
  for (const c of COLOURS) {
    const s = B.brandSlot(c);
    assert.ok(B.contrast(s.brandInk, '#FFFFFF') >= 4.5, `${c}: ink ${s.brandInk}`);
    const bg = s.band === 'stripe' ? '#FFFFFF' : s.brand;
    assert.ok(B.contrast(s.onBrand, bg) >= 4.5, `${c}: on-brand ${s.onBrand} on ${bg}`);
    assert.ok(B.contrast(B.INK, s.brandTint) >= 7, `${c}: tint ${s.brandTint}`);
    assert.ok([B.WHITE, B.NAVY, B.INK].includes(s.onBrand), c);
    assert.match(B.brandCss(s), /^:root\{--r-brand:#[0-9A-F]{6};--r-on-brand:#[0-9A-F]{6};--r-brand-ink:#[0-9A-F]{6};--r-brand-tint:#[0-9A-F]{6}\}$/);
  }
  // Very light brands print as a stripe; mid-tones that fit neither white nor navy get a darker band.
  assert.equal(B.brandSlot('#F5F5F5').band, 'stripe');
  assert.equal(B.brandSlot('#FFFFFF').band, 'stripe');
  const mid = B.brandSlot('#7F7F7F');
  assert.equal(mid.bandAdjusted, true);
  assert.ok(B.contrast('#FFFFFF', mid.brand) >= 4.5);
});

test('brand input: empty means Liongard navy; unreadable input falls back to navy and says so; css only carries hex', () => {
  assert.equal(B.brandSlot(null).brand, B.NAVY);
  assert.equal(B.brandSlot('').valid, true);
  const bad = B.brandSlot('red;}</style><script>alert(1)</script>');
  assert.equal(bad.valid, false);
  assert.equal(bad.brand, B.NAVY);
  assert.ok(bad.messages.length);
  assert.doesNotMatch(B.brandCss(bad), /script|;}/);
  assert.equal(B.brandCss({ brand: 'x</style>', onBrand: '#fff', brandInk: '#000000', brandTint: '#EEEEEE' }), ':root{--r-brand:#0B1F3A;--r-on-brand:#0B1F3A;--r-brand-ink:#000000;--r-brand-tint:#EEEEEE}');
  assert.equal(B.parseHex('#abc').join(), '170,187,204');
  assert.equal(B.toHex(B.parseHex('#0b1f3a')), '#0B1F3A');
  // OKLCH round trip stays within one step.
  for (const c of ['#2457C5', '#FFD100', '#14202E']) assert.ok(B.contrast(B.fromOklch(B.toOklch(c)), c) < 1.03, c);
});

test('D16 / GR-10: no status rule in report.css reads a brand token; the brand never changes a chip', () => {
  const status = rules().filter(([sel]) => /rpt-chip|rpt-seg|rpt-bar|rpt-kpi-n|rpt-glyph/.test(sel));
  assert.ok(status.length >= 15);
  for (const [sel, body] of status) assert.doesNotMatch(body, /--r-brand|--r-on-brand/, sel);
  // Rendered with 20 brand colours, everything except the one brand :root block is byte-identical.
  const m = build(stateOf());
  // (A very light brand also switches the cover band to a stripe: that class is brand layout, not status.)
  const strip = s => s.replace(/:root\{--r-brand:[^}]*\}/, '').replace(' rpt-band--stripe', '');
  const base = strip(renderHtml(m, { fonts: false, brand: { color: COLOURS[0] } }));
  for (const c of COLOURS.slice(1)) assert.equal(strip(renderHtml(m, { fonts: false, brand: { color: c } })), base, c);
});

test('status palette (fixed): every chip word is at least 4.5:1 on its own fill, hatch and dots included', () => {
  const T = tokens();
  const pairs = [
    ['--r-pass-ink', '--r-pass-tint'], ['--r-part-ink', '--r-part-tint'], ['--r-part-ink', '--r-part-hatch'], ['--r-on-fail', '--r-fail'],
    ['--r-fail', '--r-paper'], ['--r-att', '--r-paper'], ['--r-na-ink', '--r-paper'], ['--r-na-ink', '--r-na-tint'], ['--r-na-ink', '--r-none-dot'],
    ['--r-ink', '--r-paper'], ['--r-ink-muted', '--r-paper'], ['--r-ink-muted', '--r-sunken'], ['--r-ink', '--r-brand-tint'],
  ];
  for (const [fg, bg] of pairs) {
    const r = B.contrast(T[fg], T[bg]);
    assert.ok(r >= 4.5, `${fg} on ${bg}: ${r.toFixed(2)}`);
  }
  // Graphic parts that carry meaning (bar fills, chip borders) reach 3:1 on white (WCAG 1.4.11).
  for (const t of ['--r-pass', '--r-part', '--r-fail', '--r-att', '--r-na']) assert.ok(B.contrast(T[t], '#FFFFFF') >= 3, t);
  // The default brand slot in report.css matches brand.js's navy default.
  assert.equal(T['--r-brand'], B.NAVY);
  assert.equal(T['--r-fail'], B.STATUS.fail);
  assert.equal(T['--r-pass'], B.STATUS.pass);
});

test('greyscale: each chip kind has its own pattern (fill style + border style), not just its own hue', () => {
  const byKind = {};
  for (const kind of Object.values(KIND)) {
    const r = rules().find(([sel]) => sel === `.rpt-chip--${kind}`);
    assert.ok(r, kind);
    const body = r[1];
    const fill = /repeating-linear-gradient/.test(body) ? 'hatch' : /radial-gradient/.test(body) ? 'dots'
      : /background:var\(--r-paper\)/.test(body) ? 'none' : /background:var\(--r-fail\)/.test(body) ? 'solid' : 'tint';
    const border = /dotted/.test(body) ? 'dotted' : /dashed/.test(body) ? 'dashed' : /1\.6pt/.test(body) ? 'heavy'
      : /border-color:var\(--r-na-tint\)/.test(body) ? 'none' : 'solid';
    byKind[kind] = `${fill}/${border}`;
    assert.ok(PATTERN[kind], kind);
  }
  const sigs = Object.values(byKind);
  assert.equal(new Set(sigs).size, sigs.length, JSON.stringify(byKind));
  // Only FAIL is a solid dark fill.
  assert.deepEqual(Object.keys(byKind).filter(k => byKind[k].startsWith('solid')), ['fail']);
});

test('report.css keeps DOM order = reading order (no CSS order, reversed flex or floats)', () => {
  assert.doesNotMatch(CSS, /(^|[;{\s])order\s*:/);
  assert.doesNotMatch(CSS, /row-reverse|column-reverse/);
  assert.doesNotMatch(CSS, /float\s*:/);
  assert.doesNotMatch(CSS, /light-dark\(/, 'the report is always light');
  assert.doesNotMatch(CSS, /url\((?!data:)/, 'no external fetches');
});
