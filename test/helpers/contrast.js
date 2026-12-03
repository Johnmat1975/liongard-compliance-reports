// WCAG 2.x contrast from the design tokens (src/renderer/tokens.css), for both halves of each light-dark() pair.
// Same method as the 29 Oct accessibility review: rgba() and opacity are blended over the real background.
const fs = require('node:fs');
const path = require('node:path');

const CSS = f => fs.readFileSync(path.join(__dirname, '../../src/renderer', f), 'utf8');

// Every custom property declared in a top-level :root{} block (later blocks win), ignoring @media blocks.
function tokens(css = CSS('tokens.css')) {
  const out = {};
  const flat = css.replace(/\/\*[\s\S]*?\*\//g, '');
  let depth = 0, i = 0, start = -1, sel = '';
  for (; i < flat.length; i++) {
    const ch = flat[i];
    if (ch === '{') { if (depth === 0) { sel = flat.slice(flat.lastIndexOf('}', i) + 1, i).trim(); start = i + 1; } depth++; }
    else if (ch === '}') { depth--; if (depth === 0 && sel === ':root') for (const m of flat.slice(start, i).matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[m[1]] = m[2].trim(); }
  }
  return out;
}
// Split "a, b" at the top-level comma (ignoring commas inside parentheses).
function splitTop(s) {
  let d = 0;
  for (let i = 0; i < s.length; i++) { if (s[i] === '(') d++; else if (s[i] === ')') d--; else if (s[i] === ',' && d === 0) return [s.slice(0, i).trim(), s.slice(i + 1).trim()]; }
  return [s.trim()];
}
// Resolve a token name or a CSS value to a plain colour string for one theme ('light' or 'dark').
function resolve(v, theme, T = tokens(), seen = 0) {
  if (seen > 30) throw new Error(`token loop at ${v}`);
  v = String(v).trim();
  if (/^--/.test(v)) { if (!(v in T)) throw new Error(`unknown token ${v}`); return resolve(T[v], theme, T, seen + 1); }
  let m = /^light-dark\(([\s\S]*)\)$/.exec(v);
  if (m) { const [a, b] = splitTop(m[1]); return resolve(theme === 'dark' ? b : a, theme, T, seen + 1); }
  m = /^var\(([\s\S]*)\)$/.exec(v);
  if (m) { const [name, fb] = splitTop(m[1]); return name in T ? resolve(name, theme, T, seen + 1) : resolve(fb, theme, T, seen + 1); }
  return v;
}
function parse(c) {
  c = c.trim().toLowerCase();
  let m = /^#([0-9a-f]{3})$/.exec(c); if (m) return [...m[1]].map(x => parseInt(x + x, 16)).concat(1);
  m = /^#([0-9a-f]{6})$/.exec(c); if (m) return [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16)).concat(1);
  m = /^rgba?\(([^)]+)\)$/.exec(c); if (m) { const p = m[1].split(',').map(x => parseFloat(x)); return [p[0], p[1], p[2], p[3] == null ? 1 : p[3]]; }
  throw new Error(`can't parse colour ${c}`);
}
const blend = (fg, bg) => [0, 1, 2].map(i => fg[i] * fg[3] + bg[i] * (1 - fg[3])).concat(1);
const lum = ([r, g, b]) => { const f = x => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
// Contrast of fg over bg; `opacity` dims fg (an element at opacity .7 over its background).
function ratio(fg, bg, theme, { opacity = 1, T = tokens() } = {}) {
  const B = parse(resolve(bg, theme, T)); const F0 = parse(resolve(fg, theme, T));
  const F = blend([F0[0], F0[1], F0[2], F0[3] * opacity], B);
  const [a, b] = [lum(F), lum(B)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
}
module.exports = { tokens, resolve, ratio, parse, CSS };
