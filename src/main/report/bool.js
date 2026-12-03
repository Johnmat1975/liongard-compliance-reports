// String booleans (WP6, spec D2: the skills' traps become test cases).
// Liongard dataprint and metric fields that look boolean are often strings: "True", "false", "Yes", "Enabled", "0".
// In JavaScript every non-empty string is truthy, so `rows.filter(r => r.mfaEnabled)` silently keeps "False" too
// (memory: "Liongard JMESPath string booleans"). Every report-side read of a yes/no field goes through toBool(),
// which answers true, false or null. null means "we can't tell", and "can't tell" is never a pass (GR-2).
//
// No clock and no I/O here: pure functions only.

// Words that mean yes / no (job results such as "Success" are not booleans and are not read here), lower-cased and trimmed. Anything else (including "", "N/A", "unknown") is null.
const TRUE_WORDS = new Set(['true', 't', 'yes', 'y', '1', 'on', 'enabled', 'enable', 'active', 'enforced']);
const FALSE_WORDS = new Set(['false', 'f', 'no', 'n', '0', 'off', 'disabled', 'disable', 'inactive', 'not enforced']);

// toBool(v) → true | false | null
//   booleans as they are; numbers 1 / 0 (any other number is null); strings by the word lists above, ignoring case,
//   surrounding whitespace and one pair of wrapping quotes ('"True"', which JMESPath output often carries);
//   a one-element array is read as its element ([true] from per-interface checks); everything else is null.
function toBool(v) {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v === 1 ? true : v === 0 ? false : null;
  if (typeof v === 'string') {
    const s = v.trim().replace(/^"(.*)"$/s, '$1').trim().toLowerCase();
    if (TRUE_WORDS.has(s)) return true;
    if (FALSE_WORDS.has(s)) return false;
    return null;
  }
  if (Array.isArray(v) && v.length === 1) return toBool(v[0]);
  return null;
}

// isTrue / isFalse: strict tests for filters. isTrue("False") is false, unlike a truthiness test.
const isTrue = v => toBool(v) === true;
const isFalse = v => toBool(v) === false;

// countBool(rows, get) → { yes, no, unknown, of }: a population over rows, where `get(row)` reads the field.
// "unknown" rows are reported, never counted as passing (they belong in the population line, not the pass count).
function countBool(rows, get) {
  const out = { yes: 0, no: 0, unknown: 0, of: 0 };
  for (const r of rows || []) {
    const b = toBool(get(r));
    out.of += 1;
    if (b === true) out.yes += 1; else if (b === false) out.no += 1; else out.unknown += 1;
  }
  return out;
}

module.exports = { toBool, isTrue, isFalse, countBool, TRUE_WORDS, FALSE_WORDS };
