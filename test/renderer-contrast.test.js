// WP11: light and dark contrast of the app shell, computed from tokens.css (test/helpers/contrast.js, lifted from the
// Ops Portal). Every text pair the screens use meets 4.5:1, every control edge and the focus ring 3:1 (WCAG 1.4.3,
// 1.4.11), in both themes. Plus the CSS rules that keep it that way: no raw colours in app.css, gold never used
// for text, the status chips use the ink/tint pairs checked here.
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('./helpers/contrast');

const APP = C.CSS('app.css');
const THEME = C.CSS('liongard-theme.css');
const strip = css => css.replace(/\/\*[\s\S]*?\*\//g, '');

// [foreground, background, minimum, where it is used]
const TEXT = 4.5, UI = 3;
const PAIRS = [
  ['--text', '--surface-page', TEXT, 'body text on the page'],
  ['--text', '--surface-card', TEXT, 'text in cards, rows, dialogs'],
  ['--text', '--surface-sunken', TEXT, 'text in sunken panels and table heads'],
  ['--text-muted', '--surface-page', TEXT, 'leads and hints on the page'],
  ['--text-muted', '--surface-card', TEXT, 'hints and meta lines in cards'],
  ['--text-muted', '--surface-sunken', TEXT, 'table head text, part rows'],
  ['--text-muted', '--action-tint', TEXT, 'hints in the intro box and the next-step band'],
  ['--text', '--action-tint', TEXT, 'text in the intro box'],
  ['--on-action', '--action', TEXT, 'primary buttons and the wide New report card'],
  ['--on-action', '--action-hover', TEXT, 'primary button hover'],
  ['--action', '--surface-card', TEXT, 'ATTESTED chip text, launcher icons, links in cards'],
  ['--action', '--action-tint', TEXT, 'tags, pressed theme button, launcher icon tile'],
  ['--link', '--surface-page', TEXT, 'links and step buttons on the page'],
  ['--link', '--surface-card', TEXT, 'links in cards'],
  ['--sev-ok-ink', '--sev-ok-tint', TEXT, 'Current / Read / PASS chips'],
  ['--sev-warn-ink', '--sev-warn-tint', TEXT, 'Aging / IN PART chips, warning banner icon'],
  ['--sev-crit-ink', '--sev-crit-tint', TEXT, 'FAIL / Couldn’t read chips, error summary links'],
  ['--sev-none-ink', '--sev-none-tint', TEXT, 'Stale / Never read / Not covered / Waiting chips'],
  ['--sev-crit-ink', '--surface-card', TEXT, 'danger buttons, error status lines, part errors'],
  ['--sev-crit-ink', '--surface-sunken', TEXT, 'part error text in part rows'],
  ['--sev-warn-ink', '--surface-card', TEXT, '"due for review" text on framework cards'],
  ['--sev-ok-ink', '--surface-card', TEXT, 'ok banner icon, done-step tick'],
  ['--text', '--sev-warn-tint', TEXT, 'warning banner text'],
  ['--text', '--sev-crit-tint', TEXT, 'error banner and error summary text'],
  ['--focus', '--surface-page', UI, 'focus ring on the page'],
  ['--focus', '--surface-card', UI, 'focus ring in cards'],
  ['--focus', '--surface-sunken', UI, 'focus ring in sunken panels'],
  ['--line-input', '--surface-card', UI, 'input, select and secondary-button borders'],
  ['--line-input', '--surface-sunken', UI, 'checkbox list borders on sunken panels'],
  ['--sev-crit', '--surface-card', UI, 'danger button border, risk chip border'],
  ['--action', '--on-action', UI, 'icon tile on the wide primary card'],
  ['#ffffff', '--chrome-bar', TEXT, 'top-bar text and the white focus ring on navy'],
  ['rgba(255,255,255,.78)', '--chrome-bar', TEXT, 'client pill meta line and theme icons on the bar'],
  ['rgba(255,255,255,.3)', '--chrome-bar', 1.3, 'bar button outlines (decorative; the label carries the meaning)'],
];

for (const theme of ['light', 'dark']) {
  test(`app shell contrast (${theme}): every text pair ≥ 4.5:1, every control edge and focus ring ≥ 3:1`, () => {
    const bad = [];
    for (const [fg, bg, min, where] of PAIRS) {
      const r = C.ratio(fg, bg, theme);
      if (r < min) bad.push(`${fg} on ${bg} = ${r.toFixed(2)} < ${min} (${where})`);
    }
    assert.deepEqual(bad, []);
  });
}

test('app.css uses tokens only: no raw colours (the dialog backdrop scrim is the one exception)', () => {
  const css = strip(APP).replace(/\.app-dialog::backdrop\{[^}]*\}/, '');
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/, 'raw hex colour in app.css');
  assert.doesNotMatch(css, /\brgba?\(|\bhsla?\(/, 'raw rgb/hsl colour in app.css');
});

test('liongard-theme.css: raw white only on the navy bar; gold (--accent) is never text colour', () => {
  for (const block of strip(THEME).matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    const [, sel, body] = block;
    if (/#fff\b|rgba\(255,255,255/.test(body)) assert.match(sel, /\.app-(bar|brand|pill|flag)|^\s*\.app-bar/, `raw white outside the bar: ${sel.trim()}`);
  }
  for (const css of [strip(APP), strip(THEME)]) {
    assert.doesNotMatch(css, /(^|[;{\s])color\s*:\s*var\(--accent\)/, 'gold is an accent, never text');
    assert.doesNotMatch(css, /background(-color)?\s*:\s*var\(--accent\)/, 'gold never fills a control');
  }
});

test('status chips and banners use exactly the ink/tint pairs checked above', () => {
  const css = strip(APP);
  const rule = sel => (css.match(new RegExp(`${sel.replace(/[.-]/g, m => `\\${m}`)}\\{([^}]*)\\}`)) || [])[1] || '';
  const expect = { ok: ['--sev-ok-tint', '--sev-ok-ink'], part: ['--sev-warn-tint', '--sev-warn-ink'], fail: ['--sev-crit-tint', '--sev-crit-ink'], none: ['--sev-none-tint', '--sev-none-ink'] };
  for (const [tone, [bg, fg]] of Object.entries(expect)) {
    const body = rule(`.app-chip--${tone}`);
    assert.match(body, new RegExp(`background:var\\(${bg}\\)`), `${tone} background`);
    assert.match(body, new RegExp(`(^|;)color:var\\(${fg}\\)`), `${tone} text`);
  }
  // ATTESTED is blue (action) and never green (D19).
  assert.match(rule('.app-chip--attest'), /color:var\(--action\)/);
  assert.doesNotMatch(rule('.app-chip--attest'), /--sev-ok/);
});

test('the bar and the theme switch follow the token theme switch (light, dark, OS)', () => {
  const tokens = C.CSS('tokens.css');
  assert.match(tokens, /:root\[data-theme="dark"\]\{color-scheme:dark\}/);
  assert.match(tokens, /@media \(prefers-color-scheme: dark\)\{:root:not\(\[data-theme="light"\]\)\{color-scheme:dark\}\}/);
  assert.match(strip(THEME), /\.app-bar\{[^}]*background:var\(--chrome-bar\)/);
  assert.match(strip(THEME), /prefers-reduced-motion: reduce/);
});

// FIX-A A17 (a11y #1 regression guard): `all:unset` also removes the global focus ring, so every selector that uses it
// needs its own `<selector>:focus-visible` rule (WCAG 2.4.7). Goes red until review item B3 lands.
test('every selector with all:unset has a matching :focus-visible rule', () => {
  const rules = [];
  for (const css of [APP, THEME]) {
    for (const m of strip(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)) rules.push({ sels: m[1].split(',').map(s => s.trim()).filter(Boolean), body: m[2] });
  }
  const focusSels = new Set(rules.flatMap(r => r.sels).filter(s => s.includes(':focus-visible')));
  const unset = [...new Set(rules.filter(r => /(^|;)\s*all\s*:\s*unset\b/.test(r.body)).flatMap(r => r.sels))];
  assert.ok(unset.length >= 5, 'the check sees the all:unset rules');
  const covered = s => [...focusSels].some(f => f === `${s}:focus-visible` || f.endsWith(` ${s}:focus-visible`) || f.endsWith(`>${s}:focus-visible`));
  assert.deepEqual(unset.filter(s => !covered(s)), [], 'all:unset selectors with no :focus-visible rule');
});
