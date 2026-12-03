// Framework packs (D6): load and validate src/main/packs at start-up.
// Each pack is a folder with pack.json + controls.json, checked against packs/_schema/pack.schema.json and then
// against the common controls (every check key and LCC it cites must exist). A pack that fails any check is
// returned as { status: 'unavailable', errors } and never half-loaded: the app shows it as "Unavailable".
// Loaded data is deep-frozen, so nothing downstream can change a pack by accident.
// No clock here: due-for-review takes the report's `now` as an argument (AC-25).
const fs = require('node:fs');
const path = require('node:path');

const PACKS_DIR = path.join(__dirname, '../packs');
const SCHEMA_FILE = path.join('_schema', 'pack.schema.json');
const MAX_FILE = 2 * 1024 * 1024;   // a pack file larger than this is refused (the biggest today, ISO, is ~90 KB)

// ---------- A small JSON Schema validator (the subset pack.schema.json uses; zero runtime dependencies) ----------
const typeOf = v => v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v;
const isType = (v, t) => t === 'number' ? typeof v === 'number' && Number.isFinite(v) : t === 'integer' ? Number.isInteger(v) : typeOf(v) === t;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// validate(schema, value) → list of "path: problem" strings; [] means valid. `root` resolves "#/$defs/x" refs.
function validate(schema, value, root = schema, at = '$') {
  if (schema === true || schema == null) return [];
  if (schema === false) return [`${at}: not allowed`];
  if (schema.$ref) {
    const m = /^#\/\$defs\/([A-Za-z0-9_]+)$/.exec(schema.$ref);
    const def = m && root.$defs && root.$defs[m[1]];
    if (!def) return [`${at}: unknown schema reference ${schema.$ref}`];
    return validate(def, value, root, at);
  }
  const errs = [];
  const types = schema.type ? [].concat(schema.type) : null;
  if (types && !types.some(t => isType(value, t))) return [`${at}: should be ${types.join(' or ')}`];
  if ('const' in schema && !same(schema.const, value)) errs.push(`${at}: should be ${JSON.stringify(schema.const)}`);
  if (schema.enum && !schema.enum.some(e => same(e, value))) errs.push(`${at}: should be one of ${schema.enum.map(e => JSON.stringify(e)).join(', ')}`);
  if (typeof value === 'string') {
    if (schema.minLength != null && value.length < schema.minLength) errs.push(`${at}: is too short`);
    if (schema.maxLength != null && value.length > schema.maxLength) errs.push(`${at}: is too long`);
    if (schema.pattern && !new RegExp(schema.pattern, 'u').test(value)) errs.push(`${at}: doesn't match the expected format`);
  }
  if (typeof value === 'number') {
    if (schema.minimum != null && value < schema.minimum) errs.push(`${at}: is below ${schema.minimum}`);
    if (schema.maximum != null && value > schema.maximum) errs.push(`${at}: is above ${schema.maximum}`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems != null && value.length < schema.minItems) errs.push(`${at}: needs at least ${schema.minItems} item(s)`);
    if (schema.maxItems != null && value.length > schema.maxItems) errs.push(`${at}: has more than ${schema.maxItems} items`);
    if (schema.uniqueItems && new Set(value.map(v => JSON.stringify(v))).size !== value.length) errs.push(`${at}: has duplicate items`);
    if (schema.items) value.forEach((v, i) => errs.push(...validate(schema.items, v, root, `${at}[${i}]`)));
  }
  if (typeOf(value) === 'object') {
    const keys = Object.keys(value);
    if (schema.minProperties != null && keys.length < schema.minProperties) errs.push(`${at}: is empty`);
    for (const k of schema.required || []) if (!(k in value)) errs.push(`${at}: ${k} is missing`);
    const props = schema.properties || {};
    for (const k of keys) {
      if (k in props) errs.push(...validate(props[k], value[k], root, `${at}.${k}`));
      else if (schema.additionalProperties === false) errs.push(`${at}: ${k} is not allowed`);
      else if (typeof schema.additionalProperties === 'object') errs.push(...validate(schema.additionalProperties, value[k], root, `${at}.${k}`));
    }
  }
  if (schema.anyOf && !schema.anyOf.some(s => !validate(s, value, root, at).length)) errs.push(`${at}: doesn't match any allowed form`);
  if (schema.oneOf && schema.oneOf.filter(s => !validate(s, value, root, at).length).length !== 1) errs.push(`${at}: should match exactly one allowed form`);
  return errs;
}

// ---------- Files ----------
// Read one JSON file; a missing, oversized or unparsable file is an error message, never an exception.
function readJson(file) {
  let st;
  try { st = fs.statSync(file); } catch { return { error: `${path.basename(file)} is missing` }; }
  if (!st.isFile()) return { error: `${path.basename(file)} is not a file` };
  if (st.size > MAX_FILE) return { error: `${path.basename(file)} is too large` };
  try { return { value: JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch (e) { return { error: `${path.basename(file)} isn't valid JSON (${e.message})` }; }
}

function deepFreeze(v) {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) { Object.freeze(v); for (const k of Object.keys(v)) deepFreeze(v[k]); }
  return v;
}

// The schema itself. If it can't be read, nothing can be validated, so every pack is unavailable.
function loadSchema(dir = PACKS_DIR) {
  const r = readJson(path.join(dir, SCHEMA_FILE));
  if (r.error) return { error: `pack schema: ${r.error}` };
  if (!r.value || !r.value.$defs || !r.value.$defs.pack) return { error: 'pack schema has no pack definition' };
  return { schema: r.value };
}

const defRef = name => ({ $ref: `#/$defs/${name}` });

// common-controls.json: schema, unique IDs, and each live check feeding exactly one technical LCC.
function checkCommon(schema, common) {
  const errs = validate(defRef('common'), common, schema).map(e => `common-controls.json ${e}`);
  if (errs.length) return errs;
  const ids = new Set();
  const feeds = new Map();
  for (const c of common.controls) {
    if (ids.has(c.id)) errs.push(`common-controls.json: ${c.id} is listed twice`);
    ids.add(c.id);
    if (c.kind === 'technical') {
      if (!c.checks || !c.checks.length) errs.push(`common-controls.json: technical ${c.id} has no checks`);
      if (!Array.isArray(c.sources)) errs.push(`common-controls.json: technical ${c.id} has no sources`);
      for (const k of c.checks || []) {
        if (feeds.has(k)) errs.push(`common-controls.json: check ${k} feeds both ${feeds.get(k)} and ${c.id} (each check feeds exactly one LCC)`);
        feeds.set(k, c.id);
      }
    } else if (c.checks && c.checks.length) errs.push(`common-controls.json: governance ${c.id} can't have checks (it is never a technical pass)`);
  }
  return errs;
}

// Index of the common controls: { byId, checkToLcc, checkKeys (citable), notCitable }.
function indexCommon(common) {
  const byId = new Map(common.controls.map(c => [c.id, c]));
  const checkToLcc = new Map();
  const notCitable = new Set();
  for (const c of common.controls) for (const k of c.checks || []) {
    checkToLcc.set(k, c.id);
    if (c.frameworkRef === false || c.deprecated) notCitable.add(k);
  }
  return { byId, checkToLcc, checkKeys: new Set([...checkToLcc.keys()].filter(k => !notCitable.has(k))), notCitable };
}

// One pack folder: schema checks, then references. Returns the frozen pack or { status: 'unavailable', errors }.
function checkPack(schema, idx, id, pack, controls) {
  const errs = [
    ...validate(defRef('pack'), pack, schema).map(e => `pack.json ${e}`),
    ...validate(defRef('controls'), controls, schema).map(e => `controls.json ${e}`),
  ];
  if (errs.length) return errs;
  if (pack.id !== id) errs.push(`pack.json: id "${pack.id}" doesn't match its folder "${id}"`);
  if (pack.reviewBy <= pack.effective) errs.push('pack.json: reviewBy must be after effective');
  const seen = new Set();
  for (const c of controls) {
    if (seen.has(c.id)) errs.push(`controls.json: control ${c.id} is listed twice`);
    seen.add(c.id);
    for (const k of c.checks || []) {
      if (idx.notCitable.has(k)) errs.push(`controls.json: ${c.id} cites ${k}, which no framework row may cite`);
      else if (!idx.checkKeys.has(k)) errs.push(`controls.json: ${c.id} cites unknown check ${k}`);
    }
    for (const l of c.lccs || []) {
      const lcc = idx.byId.get(l);
      if (!lcc) errs.push(`controls.json: ${c.id} cites unknown common control ${l}`);
      else if (lcc.deprecated) errs.push(`controls.json: ${c.id} cites deprecated common control ${l}`);
      else if (lcc.frameworkRef === false) errs.push(`controls.json: ${c.id} cites ${l}, which no framework row may cite`);
    }
    if (c.checks && c.lccs) errs.push(`controls.json: ${c.id} cites both checks and lccs (use one)`);
  }
  if (pack.report) errs.push(...checkReport(pack, controls));
  for (const k of pack.strict) if (!idx.checkKeys.has(k)) errs.push(`pack.json: strict check ${k} is unknown`);
  for (const g of pack.governance) {
    const lcc = idx.byId.get(g.lcc);
    if (!lcc || lcc.kind !== 'governance') errs.push(`pack.json: governance ${g.lcc} is not a governance common control`);
    if (g.origin === 'crosswalk') for (const r of g.refs) if (!seen.has(r)) errs.push(`pack.json: governance ${g.lcc} cross-walks to ${r}, which isn't a control in this pack`);
  }
  return errs;
}

// Framework-native report block (spec 2026-12-01 S1), the rules the schema can't express. A pack with no `report`
// block skips all of this and renders as before.
//   - every lint phrase compiles as a case-insensitive RegExp (the linter uses them as given);
//   - superGroups name groups this pack declares, each at most once, in the order the rows bring them, and cover
//     every group that has rows (so a super-group heading never reorders or hides a row);
//   - a row with `prep` (S14, before an assessor's test) is rated not_assessed: preparing for a test is never a result.
const REPORT_VIEWS = Object.freeze(['table', 'grid', 'strategy', 'soa', 'profile']);
function checkReport(pack, controls) {
  const errs = [];
  const r = pack.report;
  for (const src of r.lint || []) { try { new RegExp(src, 'iu'); } catch (e) { errs.push(`pack.json: report.lint "${src}" is not a valid pattern`); } }
  if (r.superGroups) {
    const rowOrder = [...new Set(controls.map(c => c.group))];
    const listed = r.superGroups.flatMap(g => g.groups);
    const groups = pack.groups || {};
    for (const g of listed) if (!Object.hasOwn(groups, g)) errs.push(`pack.json: report.superGroups names group "${g}", which this pack doesn't declare`);
    if (new Set(listed).size !== listed.length) errs.push('pack.json: report.superGroups lists a group twice');
    for (const g of rowOrder) if (!listed.includes(g)) errs.push(`pack.json: report.superGroups leaves out group "${g}", which has rows`);
    const inRows = listed.filter(g => rowOrder.includes(g));
    if (inRows.join('\u0000') !== rowOrder.filter(g => listed.includes(g)).join('\u0000')) errs.push('pack.json: report.superGroups lists groups out of row order');
  }
  for (const c of controls) if (c.prep && c.rating !== 'not_assessed') errs.push(`controls.json: ${c.id} has prep but is not rated not_assessed`);
  return errs;
}
// reportOf(pack) → the pack's report block, or null (render as before).
const reportOf = pack => (pack && pack.report) || null;

// loadPacks({ dir }) → { common, recommend, packs: { [id]: pack }, unavailable: [{ id, name, errors }], errors }
// `packs[id]` is the frozen pack.json plus `controls` and status 'ready'. `errors` holds problems with the shared
// files (schema, common controls, recommender); when those fail, every pack is unavailable.
function loadPacks({ dir = PACKS_DIR } = {}) {
  // FIX-A A2: `packs` has no prototype, so a pack id from the renderer ("constructor", "__proto__", …) never finds an
  // inherited property: every `loaded.packs[id]` lookup in main is safe.
  const out = { dir, common: null, commonIndex: null, recommend: null, packs: Object.create(null), unavailable: [], errors: [] };
  const { schema, error } = loadSchema(dir);
  if (error) out.errors.push(error);
  let common = null;
  if (schema) {
    const r = readJson(path.join(dir, 'common-controls.json'));
    if (r.error) out.errors.push(`common-controls.json: ${r.error}`);
    else {
      const errs = checkCommon(schema, r.value);
      if (errs.length) out.errors.push(...errs); else common = r.value;
    }
    const rr = readJson(path.join(dir, 'recommend.json'));
    if (rr.error) out.errors.push(`recommend.json: ${rr.error}`);
    else {
      const errs = validate(defRef('recommend'), rr.value, schema).map(e => `recommend.json ${e}`);
      if (errs.length) out.errors.push(...errs); else out.recommend = deepFreeze(rr.value);
    }
  }
  out.common = common && deepFreeze(common);
  out.commonIndex = common && indexCommon(common);
  let folders = [];
  try { folders = fs.readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory() && !d.name.startsWith('_') && !d.name.startsWith('.')).map(d => d.name).sort(); } catch {}
  for (const id of folders) {
    const p = readJson(path.join(dir, id, 'pack.json'));
    const c = readJson(path.join(dir, id, 'controls.json'));
    const name = p.value && typeof p.value.name === 'string' ? p.value.name : id;
    let errs = [p.error, c.error].filter(Boolean);
    if (!errs.length && (!schema || !common)) errs = ['the shared pack files failed their checks'];
    if (!errs.length) errs = checkPack(schema, out.commonIndex, id, p.value, c.value);
    if (errs.length) { out.unavailable.push({ id, name, status: 'unavailable', errors: errs.slice(0, 20) }); continue; }
    out.packs[id] = deepFreeze({ ...p.value, controls: c.value, status: 'ready' });
  }
  // An overlay pack (mode.of) needs its base pack loaded.
  for (const [id, pk] of Object.entries(out.packs)) {
    if (pk.mode && !out.packs[pk.mode.of]) {
      delete out.packs[id];
      out.unavailable.push({ id, name: pk.name, status: 'unavailable', errors: [`its base pack ${pk.mode.of} is not available`] });
    }
  }
  deepFreeze(out.unavailable);
  return out;
}

// Cached load of the shipped packs (they can't change while the app runs). reload() is for tests.
let cached = null;
const loadDefault = () => (cached = cached || loadPacks());
const reload = () => { cached = null; return loadDefault(); };

// availability(loaded, packId) → 'ready' | 'unavailable' (exists, failed checks) | 'not-yet' (no pack shipped).
function availability(loaded, packId) {
  if (!packId) return 'not-yet';
  if (loaded.packs[packId]) return 'ready';
  return loaded.unavailable.some(u => u.id === packId) ? 'unavailable' : 'not-yet';
}

// Is a pack past its review date? `now` is the report clock's date (Date or ISO string), never read here.
function dueForReview(pack, now) {
  if (now == null) throw new Error('dueForReview needs the report clock (now)');
  const today = (now instanceof Date ? now.toISOString() : String(now)).slice(0, 10);
  const by = pack.reviewBy.length === 7 ? `${pack.reviewBy}-01` : pack.reviewBy;
  return today > by;
}
const REVIEW_TEXT = 'This framework catalogue is due for review';

// Hosts of every source URL the packs cite (for the openExternal allow-list check).
const sourceHosts = loaded => [...new Set(Object.values(loaded.packs).flatMap(p => p.sources.map(u => new URL(u).host)))].sort();

module.exports = { PACKS_DIR, REPORT_VIEWS, validate, loadSchema, checkCommon, indexCommon, checkPack, checkReport, reportOf, loadPacks, loadDefault, reload, availability, dueForReview, REVIEW_TEXT, sourceHosts, deepFreeze };
