// The MSP brand slot (WP9, spec D16, GR-10, AC-18; UI designer §3.3, accessibility reviewer §3).
//
// The MSP picks one hex colour. It is decorative by default and never touches a status element (chips, bars, KPI
// numbers that carry a result): the status palette in report.css is fixed and has no brand variable in it. From the
// one colour this module derives the four report tokens:
//
//   --r-brand       the cover band, section rules and the running-header rule (any contrast: decorative)
//   --r-on-brand    text on the band: white or navy, whichever reaches 4.5:1 (if neither does, the band is darkened)
//   --r-brand-ink   headings and the MSP commentary rule: the colour darkened in OKLCH (hue kept) until 4.5:1 on white
//   --r-brand-tint  table-head fill: the colour lifted to a pale tint; report ink on it stays at least 7:1
//
// Two guards:
//   - Status collision: a saturated brand whose hue sits within 25° (OKLCH) of the Fail red or the Pass green would make
//     headings read as results. It is then kept to the cover band and rules; headings and table heads fall back to the
//     neutral ink and tint, and `collision` says why (the Brand screen shows it). Amber is not in the guard: IN PART
//     always prints its hatch, glyph and word, and AC-18 needs a yellow brand to keep its heading ink.
//   - Very light brands (relative luminance over 0.8, e.g. a pale grey) print as a 4 mm stripe instead of a band, so the
//     cover isn't a washed-out block in greyscale.
//
// Pure maths, no clock and no I/O. WP13's Brand screen calls brandSlot() for its live ratios; render-html.js calls
// brandCss(brandSlot(colour)).

const WHITE = '#FFFFFF';
const NAVY = '#0B1F3A';          // Liongard navy: the default brand and the dark text choice on a light band
const INK = '#14202E';           // report body ink (report.css --r-ink)
const NEUTRAL_TINT = '#E8ECF2';  // default table-head tint
const TARGET = 4.5;              // WCAG AA, normal text
const TINT_TARGET = 7;           // report ink on the tint
const STATUS = Object.freeze({ fail: '#B42318', pass: '#1B7A4B' });   // report.css --r-fail / --r-pass (fixed)
const HUE_WINDOW = 25;           // degrees, OKLCH (lime greens such as #8DC63F sit 25° from the Pass green)
const MIN_CHROMA = 0.07;         // below this a colour reads as grey, so it can't be mistaken for a status
const STRIPE_LUMINANCE = 0.8;

// ---------- Colour maths ----------
function parseHex(v) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(v == null ? '' : v).trim());
  if (!m) return null;
  const h = m[1].length === 3 ? [...m[1]].map(x => x + x).join('') : m[1];
  return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));
}
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const toHex = rgb => '#' + rgb.map(x => clamp(Math.round(x), 0, 255).toString(16).padStart(2, '0')).join('').toUpperCase();
const lin = c => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const unlin = c => 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

// WCAG relative luminance and contrast ratio.
function luminance(hex) { const [r, g, b] = parseHex(hex).map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * b; }
function contrast(a, b) { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); }

// sRGB ↔ OKLab ↔ OKLCH (Björn Ottosson's matrices).
function toOklch(hex) {
  const [r, g, b] = parseHex(hex).map(lin);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
  const C = Math.hypot(A, B);
  let H = (Math.atan2(B, A) * 180) / Math.PI;
  if (H < 0) H += 360;
  return { L, C, H };
}
// OKLCH → linear sRGB (may be out of gamut).
function oklchLinear({ L, C, H }) {
  const A = C * Math.cos((H * Math.PI) / 180), B = C * Math.sin((H * Math.PI) / 180);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.2914855480 * B) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ];
}
// OKLCH → hex, reducing chroma (hue and lightness kept) until the colour fits in sRGB.
function fromOklch({ L, C, H }) {
  let c = C;
  for (let i = 0; i < 60; i++) {
    const rgb = oklchLinear({ L, C: c, H });
    if (rgb.every(x => x >= -1e-4 && x <= 1 + 1e-4)) return toHex(rgb.map(x => unlin(clamp(x, 0, 1))));
    c *= 0.92;
  }
  return toHex(oklchLinear({ L, C: 0, H }).map(x => unlin(clamp(x, 0, 1))));
}

// Darken a colour in OKLCH (L down in 0.02 steps, hue kept) until it reaches `target` against `bg`.
function darkenTo(hex, bg = WHITE, target = TARGET) {
  if (contrast(hex, bg) >= target) return toHex(parseHex(hex));
  const o = toOklch(hex);
  for (let L = o.L - 0.02; L > 0; L -= 0.02) {
    const c = fromOklch({ L, C: o.C, H: o.H });
    if (contrast(c, bg) >= target) return c;
  }
  return INK;
}

// A pale tint of the colour (OKLCH L 0.95, low chroma, same hue), lifted further if report ink on it is under 7:1.
function tintOf(hex) {
  const o = toOklch(hex);
  for (let L = 0.95; L <= 0.995; L += 0.01) {
    const t = fromOklch({ L, C: Math.min(o.C, 0.03), H: o.H });
    if (contrast(INK, t) >= TINT_TARGET) return t;
  }
  return NEUTRAL_TINT;
}

const hueGap = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };

// Which status colour (if any) the brand could be mistaken for.
function collisionOf(hex) {
  const o = toOklch(hex);
  if (o.C < MIN_CHROMA) return null;
  for (const [name, s] of Object.entries(STATUS)) if (hueGap(o.H, toOklch(s).H) <= HUE_WINDOW) return name;
  return null;
}

const ratio = x => Math.round(x * 100) / 100;

// ---------- The brand slot ----------
// brandSlot(colour) → { input, valid, brand, onBrand, brandInk, brandTint, band: 'band'|'stripe', collision,
//                       inkAdjusted, bandAdjusted, ratios: { ink, onBrand, tintInk }, messages: [string] }
// An empty or invalid colour gives the Liongard navy default (valid: false when something was given but unreadable).
function brandSlot(input) {
  const given = input != null && String(input).trim() !== '';
  const rgb = given ? parseHex(input) : null;
  const base = rgb ? toHex(rgb) : NAVY;
  const messages = [];
  if (given && !rgb) messages.push('That is not a colour we can read (use a hex value such as #0B1F3A). The report uses Liongard navy.');

  // Band and the text on it.
  let band = base, onBrand = null, bandAdjusted = false;
  const pickText = b => (contrast(WHITE, b) >= TARGET ? WHITE : contrast(NAVY, b) >= TARGET ? NAVY : null);
  onBrand = pickText(band);
  if (!onBrand) {
    band = darkenTo(band, WHITE, TARGET);
    onBrand = WHITE;
    bandAdjusted = true;
    messages.push('Neither white nor navy text is readable on your colour, so the cover band uses a darker shade of it.');
  }
  const stripe = luminance(base) > STRIPE_LUMINANCE;
  if (stripe) messages.push('Your colour is very light, so it prints as a stripe above the cover title rather than a full band.');

  // Heading ink and table tint, unless the brand collides with a status colour.
  const collision = collisionOf(base);
  const derivedInk = darkenTo(base, WHITE, TARGET);
  const inkAdjusted = derivedInk !== base;
  let brandInk = derivedInk, brandTint = tintOf(base);
  if (collision) {
    brandInk = INK;
    brandTint = NEUTRAL_TINT;
    messages.push(collision === 'fail'
      ? 'Your colour is close to the red we use for FAIL, so it is used on the cover and rules only; headings stay dark so readers don\'t mistake them for failures.'
      : 'Your colour is close to the green we use for PASS, so it is used on the cover and rules only; headings stay dark so readers don\'t mistake them for passes.');
  } else if (inkAdjusted) {
    messages.push(`We darkened your colour for headings (${derivedInk}) so text stays readable (${ratio(contrast(derivedInk, WHITE))}:1 on white).`);
  }
  return {
    input: given ? String(input).trim() : null, valid: !given || !!rgb,
    brand: band, onBrand: stripe ? INK : onBrand, brandInk, brandTint, band: stripe ? 'stripe' : 'band',
    collision, inkAdjusted: !collision && inkAdjusted, bandAdjusted,
    ratios: { ink: ratio(contrast(brandInk, WHITE)), onBrand: ratio(contrast(stripe ? INK : onBrand, stripe ? WHITE : band)), tintInk: ratio(contrast(INK, brandTint)) },
    messages,
  };
}

// The :root block that fills report.css's brand slot. Every value is a hex this module produced.
function brandCss(slot) {
  const s = slot || brandSlot(null);
  const hex = v => (/^#[0-9A-F]{6}$/i.test(v) ? v : NAVY);
  return `:root{--r-brand:${hex(s.brand)};--r-on-brand:${hex(s.onBrand)};--r-brand-ink:${hex(s.brandInk)};--r-brand-tint:${hex(s.brandTint)}}`;
}

module.exports = {
  brandSlot, brandCss, parseHex, toHex, luminance, contrast, toOklch, fromOklch, darkenTo, tintOf, collisionOf, hueGap,
  WHITE, NAVY, INK, NEUTRAL_TINT, TARGET, TINT_TARGET, STATUS, HUE_WINDOW, MIN_CHROMA, STRIPE_LUMINANCE,
};
