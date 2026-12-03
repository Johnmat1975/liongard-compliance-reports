// profile group (WP5): the client profile, framework recommendation and coverage preview (screens S3 and S4).
//   profile:get        → { envId, profile | null, updatedAt | null, readOnly, mismatch, choices? } (choices: U3, below)
//                        The profile of the client pinned with env:select. A stored record whose instance or
//                        environment doesn't match the pinned client opens read-only (UX risk 9).
//   profile:save       { profile } → { envId, profile, updatedAt }. Validated (recommend.normaliseProfile); a missing
//                        answer is stored as "unsure".
//   profile:recommend  { profile?, capabilities? } → recommend() output (tiers with Because / Confirm, availability,
//                        coverage preview), plus { unavailable: [{ id, name }], dueForReview: [packId], reviewText }.
//                        Without `profile`, the saved one is used (or every answer "Not sure").
//   profile:coverage   { packs?: [packId], capabilities } → { [packId]: coveragePreview } for ready packs.
// The profile is stored per client at clients/<instance>/<envId>/profile.json (spec: Client level), owner-only.
// Must-fix language-picker (additive, 2 Dec 2026): the record also keeps `language`, the client's default report
// language (null = automatic). profile:get { languages: true } adds { language, reportLanguage: resolve(),
// languages: catalogue(), countryLanguages, brandLanguage, brandRegion }; profile:save takes { profile, language? } or { language } alone (null clears it).
const fs = require('node:fs');
const path = require('node:path');
const loader = require('../report/loader');
const R = require('../report/recommend');
const SNAP = require('../report/snapshot');
const I18N = require('../report/i18n');
const LANG = require('../client-language');

const bad = (msg = 'Bad request.') => { throw new Error(msg); };
const obj = v => { if (v == null) return {}; if (typeof v !== 'object' || Array.isArray(v)) bad(); return v; };

// The pinned client, or a plain error. The instance is part of the path, so it is checked tightly.
function pinned(ctx) {
  const s = ctx.settings();
  const env = s.env;
  const instance = String(s.instance || (ctx.api && ctx.api.synth && ctx.api.synth() ? 'synth' : ''));
  if (!env || !Number.isInteger(env.ID) || env.ID <= 0) bad('Choose a client first.');
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(instance)) bad('Connect to Liongard first.');
  return { instance, envId: env.ID };
}
const fileOf = ({ instance, envId }) => path.posix.join('clients', instance, String(envId), 'profile.json');
// UI review 2026-12-01 U3 (additive): the new-report wizard's choices for this client, so the Evidence step and a
// restarted app see the frameworks chosen on S4. Kept beside the profile (encrypted, owner-only), never in the page.
const choicesFile = ({ instance, envId }) => path.posix.join('clients', instance, String(envId), 'choices.json');
const PACK_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
function cleanChoices(v, loaded) {
  const c = obj(v);
  const known = id => typeof id === 'string' && PACK_ID.test(id) && !!(loaded.packs && loaded.packs[id]);
  const list = (a, max) => (a == null ? [] : Array.isArray(a) && a.length <= max && a.every(known) ? [...new Set(a)] : bad('Bad framework choice.'));
  const frameworks = list(c.frameworks, 4);
  const primary = c.primary == null ? (frameworks[0] || null) : frameworks.includes(c.primary) ? c.primary : bad('The lead framework must be one of the chosen ones.');
  const recommended = list(c.recommended, 50);
  const reasons = {};
  for (const [k, t] of Object.entries(obj(c.reasons))) {
    if (!known(k) || typeof t !== 'string') bad('Bad framework reason.');
    reasons[k] = t.slice(0, 200);
  }
  // Must-fix one-report-per-framework: the report layout chosen on S4 (absent = the default, a report per framework).
  const layout = c.layout == null ? null : ['perFramework', 'combined'].includes(c.layout) ? c.layout : bad('Bad report layout.');
  return { frameworks, primary, recommended, reasons, skip: c.skip === true, ...(layout ? { layout } : {}) };
}
function readChoices(ctx, pin) {
  try {
    const rec = ctx.store.read(choicesFile(pin), null);
    return rec && rec.instance === pin.instance && rec.envId === pin.envId ? rec.choices || null : null;
  } catch { return null; }
}

function readRecord(ctx, pin) {
  const rec = ctx.store.read(fileOf(pin), null);
  if (!rec) return { envId: pin.envId, profile: null, updatedAt: null, readOnly: false, mismatch: false };
  const mismatch = rec.instance !== pin.instance || rec.envId !== pin.envId;
  return { envId: pin.envId, profile: rec.profile || null, updatedAt: rec.updatedAt || null, readOnly: mismatch, mismatch, language: mismatch ? null : (LANG.clean(rec.language) || null) };
}

// Must-fix language-picker: what every report-language picker needs about this client.
const brandOf = ctx => { try { return (ctx.brand && ctx.brand()) || {}; } catch { return {}; } };
function languageInfo(ctx, rec) {
  const brand = brandOf(ctx);
  const countries = rec.profile && Array.isArray(rec.profile.countries) ? rec.profile.countries : null;
  let languages = [];
  try { languages = I18N.catalogue(); } catch { languages = []; }
  return {
    reportLanguage: LANG.resolve({ saved: rec.language, countries, brand }),
    languages, countryLanguages: LANG.countryLanguages(),
    brandLanguage: (brand.language && LANG.clean(brand.language)) || null, brandRegion: brand.region || null,
  };
}
// The client's default report language (report:create uses it when the payload names none).
function clientLanguage(ctx, pin) {
  let rec;
  try { rec = readRecord(ctx, pin); } catch { rec = { profile: null, language: null }; }
  return languageInfo(ctx, rec).reportLanguage;
}

// Handler bodies are plain functions of (payload, ctx) so tests can call them without Electron.
// WP11 (additive): the capabilities of the pinned client's newest evidence pull, for the S4 coverage preview
// ("N of M for this client's stack" before a new pull). → { capabilities: [id], from: { snapshotId, pulledOn }, snapshot } | null.
function latestCapabilities(ctx) {
  let pin; try { pin = pinned(ctx); } catch { return null; }
  let rows; try { rows = SNAP.list(ctx.store, pin); } catch { return null; }
  for (const row of rows) {
    let snap; try { snap = SNAP.load(ctx.store, pin, row.id); } catch { continue; }
    const caps = new Set();
    for (const src of snap.sources || []) if (src.enabled !== false && Number.isFinite(src.ageDays)) for (const c of src.caps || []) caps.add(c);
    // `snapshot` stays in main (FIX-A A16 counts the pull's evidenced controls from it); handlers never return it.
    return { capabilities: [...caps].sort(), from: { snapshotId: snap.id, pulledOn: snap.pulledOn }, snapshot: snap };
  }
  return null;
}

const handlers = {
  get(payload, ctx) {
    const pin = pinned(ctx);
    const rec = readRecord(ctx, pin);
    const choices = readChoices(ctx, pin);
    // Must-fix language-picker: { languages: true } adds the report-language fields (the base shape is unchanged).
    const want = !!(payload && typeof payload === 'object' && payload.languages === true);
    const { language, ...base } = rec;
    const out = want ? { ...rec, ...languageInfo(ctx, rec) } : base;
    return choices ? { ...out, choices } : out;
  },

  save(payload, ctx) {
    const pin = pinned(ctx);
    // U3: { choices } alone saves the wizard's framework choices for this client (the profile is untouched).
    const p0 = obj(payload);
    if (p0.choices !== undefined && p0.profile === undefined) {
      const choices = cleanChoices(p0.choices, ctx.packs());
      const rel = choicesFile(pin);
      fs.mkdirSync(path.dirname(ctx.store.file(rel)), { recursive: true, mode: 0o700 });
      ctx.store.write(rel, { instance: pin.instance, envId: pin.envId, choices, updatedAt: ctx.now().toISOString() });
      return { envId: pin.envId, choices };
    }
    const cur = readRecord(ctx, pin);
    if (cur.readOnly) bad('This profile belongs to a different client record, so it opens read-only.');
    // Must-fix language-picker: `language` (a report language, or null for automatic) is optional; absent keeps it.
    let language = cur.language;
    if (p0.language !== undefined) {
      language = LANG.clean(p0.language);
      if (language === undefined) bad('Bad report language.');
    }
    const rel = fileOf(pin);
    // { language } alone: only the client's report language changes (the profile answers are untouched).
    if (p0.profile === undefined && p0.language !== undefined) {
      const prev = ctx.store.read(rel, null);
      fs.mkdirSync(path.dirname(ctx.store.file(rel)), { recursive: true, mode: 0o700 });
      const rec = { instance: pin.instance, envId: pin.envId, profile: (prev && prev.profile) || null, updatedAt: (prev && prev.updatedAt) || null, language, languageUpdatedAt: ctx.now().toISOString() };
      ctx.store.write(rel, rec);
      const after = readRecord(ctx, pin);
      return { envId: pin.envId, language, ...languageInfo(ctx, after) };
    }
    const profile = R.normaliseProfile(p0.profile, ctx.packs().recommend || bad('The framework recommender data is unavailable.'));
    fs.mkdirSync(path.dirname(ctx.store.file(rel)), { recursive: true, mode: 0o700 });
    const updatedAt = ctx.now().toISOString();
    ctx.store.write(rel, { instance: pin.instance, envId: pin.envId, profile, updatedAt, ...(language ? { language } : {}) });
    return { envId: pin.envId, profile, updatedAt, language: language || null, ...languageInfo(ctx, { profile, language }) };
  },

  recommend(payload, ctx) {
    const p = obj(payload);
    const loaded = ctx.packs();
    let profile = p.profile;
    if (profile == null) { try { profile = readRecord(ctx, pinned(ctx)).profile; } catch { profile = null; } }
    // WP11: capabilities 'latest' = from the newest pull of the pinned client (null when there is none yet).
    const latest = p.capabilities === 'latest' ? latestCapabilities(ctx) : null;
    const capabilities = p.capabilities === 'latest' ? (latest ? latest.capabilities : null) : p.capabilities;
    // FIX-A A16: after a pull, each pack's coverage is the pull's evidenced count (basis 'pull'), as in the report.
    const out = R.recommend(profile, { loaded, capabilities, snapshot: latest ? latest.snapshot : null });
    const now = ctx.now();
    const rec = loaded.recommend;
    return {
      ...out,
      // WP11: what the S3 form and S4 tiers need to render (labels only; recommend.json is app data, not client data).
      questions: rec.questions, countries: rec.countries, tierLabels: rec.tiers, regionLabels: rec.regions.map(r => ({ id: r.id, label: r.label })),
      capabilitiesFrom: latest ? latest.from : null,
      unavailable: loaded.unavailable.map(u => ({ id: u.id, name: u.name })),
      dueForReview: Object.values(loaded.packs).filter(pk => loader.dueForReview(pk, now)).map(pk => pk.id),
      reviewText: loader.REVIEW_TEXT,
    };
  },

  coverage(payload, ctx) {
    const p = obj(payload);
    const loaded = ctx.packs();
    if (!loaded.recommend || !loaded.commonIndex) bad('The framework packs are unavailable.');
    const caps = R.cleanCapabilities(p.capabilities);
    const ids = p.packs == null ? Object.keys(loaded.packs) : Array.isArray(p.packs) && p.packs.length <= 50 ? p.packs : bad();
    const out = {};
    for (const id of ids) {
      if (typeof id !== 'string') bad();
      const pk = loaded.packs[id];
      if (pk) out[id] = R.coveragePreview(pk, caps, { commonIndex: loaded.commonIndex, settings: loaded.recommend.coverage });
    }
    return out;
  },
};

function register(handle, ctx) {
  // ctx.packs(): the loaded, validated packs (cached; they can't change while the app runs).
  if (!ctx.packs) ctx.packs = () => loader.loadDefault();
  handle('profile:get', p => handlers.get(p, ctx));
  handle('profile:save', p => handlers.save(p, ctx));
  handle('profile:recommend', p => handlers.recommend(p, ctx));
  handle('profile:coverage', p => handlers.coverage(p, ctx));
}

module.exports = { register, handlers, fileOf, choicesFile, latestCapabilities, clientLanguage };
