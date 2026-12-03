// Shared vocabulary for every screen (spec D16, UX §6): one set of status words, glyphs and tones, one date-age
// formula, and the small status-chip builder. The builder (WP12) and history (WP13) use the same words, so the app never
// says "Partial" on one screen and "In part" on another. Loaded first, before shell.js. Pure: no IPC, no DOM except chip().
//
// Rules carried from the spec:
//   - Every status shows a WORD and a GLYPH, never colour alone (accessibility §3, UI §3.2).
//   - ATTESTED is blue, never green, and never a pass (D19, GR-3). The Ops Portal's "count as a pass" text is not copied.
//   - NO EVIDENCE is never a pass, whatever its age (GR-2).
'use strict';

(function (root) {
  // Control statuses from report/rollup.js (Control.status) → the printed D16 word, a tone (colour family) and a glyph.
  // Tones map to CSS classes app-chip--<tone>: ok (green), part (amber), fail (red), risk (red outline), attest (blue),
  // none (slate). The glyph is decorative (aria-hidden); the word carries the meaning.
  const STATUS = Object.freeze({
    pass:     { word: 'PASS',                 tone: 'ok',     glyph: '✓' },
    inpart:   { word: 'IN PART',              tone: 'part',   glyph: '◐' },
    partial:  { word: 'IN PART',              tone: 'part',   glyph: '◐' },
    fail:     { word: 'FAIL',                 tone: 'fail',   glyph: '✕' },
    risk:     { word: 'RISK ACCEPTED',        tone: 'risk',   glyph: '⚑' },
    attested: { word: 'ATTESTED',             tone: 'attest', glyph: '◇' },
    recorded: { word: 'ATTESTED',             tone: 'attest', glyph: '◇' },
    awaiting: { word: 'AWAITING ATTESTATION', tone: 'none',   glyph: '…' },
    expired:  { word: 'AWAITING ATTESTATION', tone: 'none',   glyph: '…' },
    na:       { word: 'NOT ASSESSED',         tone: 'none',   glyph: '–' },
    noEvidence: { word: 'NO EVIDENCE',        tone: 'none',   glyph: '–' },
  });
  // Modifiers appended to a word: "IN PART · AGING", "NO EVIDENCE · STALE" (D4).
  const MODIFIER = Object.freeze({ AGING: 'AGING', STALE: 'STALE' });

  // Evidence freshness per capability after a pull (S5 coverage summary; run.js coverageOf states).
  // Live fix L1(f): an area is banded like the report's checks (the evidence they use), no longer by its newest inspector.
  const COVERAGE = Object.freeze({
    current:       { word: 'Current',       tone: 'ok',   glyph: '✓', help: 'The evidence its checks use is 30 days old or less.' },
    aging:         { word: 'Aging',         tone: 'part', glyph: '!', help: 'Some evidence its checks use is 31 to 90 days old: scored, and labelled AGING.' },
    stale:         { word: 'Stale',         tone: 'none', glyph: '–', help: 'No data in the last 90 days: its checks show NO EVIDENCE · STALE.' },
    unread:        { word: 'Never read',    tone: 'none', glyph: '–', help: 'The inspector has never produced data: its checks show NO EVIDENCE.' },
    'not-covered': { word: 'Not covered',   tone: 'none', glyph: '○', help: 'No inspector for this area: its controls show NO EVIDENCE.' },
    // v0.1 review A7/B2: a part of the pull Liongard refused (for example a 403). The row adds the HTTP code and reason.
    error:         { word: 'Couldn’t read', tone: 'fail', glyph: '✕', help: 'Liongard refused this part of the pull (for example 403, no permission): its checks show NO EVIDENCE.' },
  });

  // One collector part's state during a pull (run.js RunView parts).
  const PART = Object.freeze({
    waiting: { word: 'Waiting',          tone: 'none', glyph: '·' },
    start:   { word: 'Reading',          tone: 'attest', glyph: '↻' },
    done:    { word: 'Read',             tone: 'ok',   glyph: '✓' },
    error:   { word: 'Couldn’t read',    tone: 'fail', glyph: '✕' },
    // L16: a part no chosen framework uses (licences when no framework cites training) is not collected.
    skipped: { word: 'Not needed',       tone: 'none', glyph: '–' },
  });

  // Recommender tiers (recommend.json tiers): the order they appear in on S4.
  const TIER_ORDER = Object.freeze(['baseline', 'required', 'recommended', 'possible', 'notApplicable']);

  // The one date-age formula used everywhere in the app (UX §6: "one date-age formula"). Whole days, from `now`.
  // ageText('2026-11-28T…', now) → "2 days ago"; under a day → "today"; null → the fallback.
  function ageText(iso, now = Date.now(), fallback = 'never') {
    const t = Date.parse(iso);
    if (!Number.isFinite(t)) return fallback;
    const days = Math.floor((now - t) / 86400000);
    if (days < 1) return 'today';
    if (days === 1) return '1 day ago';
    if (days < 60) return `${days} days ago`;
    const months = Math.round(days / 30.4);
    return months < 24 ? `${months} months ago` : `${Math.floor(months / 12)} years ago`;
  }
  // A plain date for people: "30 Nov 2026" (en-GB order, month in words so it can't be misread across regions).
  function dateText(iso) {
    const d = new Date(iso);
    if (!Number.isFinite(d.getTime())) return '';
    const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return `${d.getDate()} ${M[d.getMonth()]} ${d.getFullYear()}`;
  }
  function timeText(iso) {
    const d = new Date(iso);
    if (!Number.isFinite(d.getTime())) return '';
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

  // The word for a control status with its modifier, e.g. wordOf('inpart', 'AGING') → "IN PART · AGING".
  function wordOf(status, modifier) {
    const s = STATUS[status] || STATUS.na;
    return modifier && MODIFIER[modifier] ? `${s.word} · ${MODIFIER[modifier]}` : s.word;
  }

  // A status chip: <span class="app-chip app-chip--<tone>"><span aria-hidden="true">glyph</span> word</span>.
  // `entry` is one of the tables above (or { word, tone, glyph }). Text only, never innerHTML.
  function chip(doc, entry, extraWord) {
    const e = entry || STATUS.na;
    const el = doc.createElement('span');
    el.className = `app-chip app-chip--${e.tone}`;
    const g = doc.createElement('span');
    g.className = 'app-chip-g';
    g.setAttribute('aria-hidden', 'true');
    g.textContent = e.glyph;
    el.append(g, doc.createTextNode(` ${e.word}${extraWord ? ` · ${extraWord}` : ''}`));
    return el;
  }

  const api = { STATUS, MODIFIER, COVERAGE, PART, TIER_ORDER, ageText, dateText, timeText, plural, wordOf, chip };
  root.LGCR_STATUS = Object.freeze(api);
  if (typeof module === 'object' && module.exports) module.exports = api;   // node tests
})(typeof window !== 'undefined' ? window : globalThis);
