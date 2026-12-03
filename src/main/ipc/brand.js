// brand group (WP13): the MSP's brand (screen S9) and the picked client's logo.
//   brand:get       { color? } → BrandView. With `color`, the brand slot (live contrast ratios, collision warning) is
//                   worked out for that colour instead of the saved one, and nothing is saved: the Brand screen's
//                   live preview uses the same report/brand.js maths the report does (AC-18).
//   brand:save      { name?, color?, logoAlt?, logoDecorative?, disclaimer?, preparedBy?: { name, role }, pageSize?,
//                     language?, region?, removeLogo?: true, removeClientLogo?: true } → BrandView. A partial update:
//                   only the fields sent change. Text is stored as typed; the report escapes it (and the disclaimer
//                   is the D14 Markdown subset, parsed and escaped by report/html.js).
//   brand:pickLogo  { target: 'msp' | 'client' } → BrandView + { canceled }. Main opens the file dialog (the page can
//                   never name a file), checks size and magic bytes, re-encodes the image (secure/images.js, D13) and
//                   saves it at once. A refused file throws "… Export your logo as PNG or JPEG, up to 2 MB."
//
// Storage:
//   branding.json                                   the MSP's own brand (name, logo, colour, disclaimer, sign-off defaults,
//                                                   page size, language, region). Owner-only, atomic, .bak (store.js). It is
//                                                   the MSP's public branding, not client data, so it sits outside clients/
//                                                   and survives "Delete all reports" and removing the key.
//   clients/<instance>/<envId>/brand.json           the client's logo. Client data: sealed (AES-256-GCM, WP3) like the
//                                                   profile, deleted with the client's reports, refused with no secure storage.
//
// ctx.brand() (set here) is what the report side reads (WP8 report:create defaults, WP10 preview/issue/export, frozen as
// versions/<n>/brand.json at issue): { name, color, logo: { src, alt, decorative } | null, clientLogo: { src } | null,
// disclaimer, preparedBy: { name, role } | null, pageSize, language, region }.
const fs = require('node:fs');
const path = require('node:path');
const IMG = require('../secure/images');
const BRAND = require('../report/brand');

const FILE = 'branding.json';
const SCHEMA = 1;
const LIMITS = Object.freeze({ name: 120, alt: 250, disclaimer: 2000, person: 120, logoBytes: IMG.MAX_INPUT, logoSide: IMG.MAX_SIDE });
const PAGE_SIZES = ['A4', 'Letter'];
const LANGUAGES = ['en-GB', 'en-US'];
// The MSP's own region: only used for the default page size (D8: Letter for US and CA, otherwise A4).
const REGIONS = Object.freeze([
  { id: 'GB', label: 'United Kingdom' }, { id: 'IE', label: 'Ireland' }, { id: 'EU', label: 'Elsewhere in the EU' },
  { id: 'US', label: 'United States' }, { id: 'CA', label: 'Canada' }, { id: 'AU', label: 'Australia' },
  { id: 'NZ', label: 'New Zealand' }, { id: 'ZA', label: 'South Africa' }, { id: 'OTHER', label: 'Somewhere else' },
]);
const REGION_IDS = new Set(REGIONS.map(r => r.id));
// A payload naming a file is refused: the logo only ever comes from main's own open dialog.
const PATH_KEYS = ['path', 'filePath', 'file', 'dir', 'directory', 'defaultPath', 'src', 'bytes', 'data'];

const bad = (msg = 'Bad request.') => { throw new Error(msg); };
const obj = v => { if (v == null) return {}; if (typeof v !== 'object' || Array.isArray(v)) bad(); return v; };
const text = (v, max, name) => {
  if (v == null) return '';
  if (typeof v !== 'string') bad(`${name} must be text.`);
  const t = v.replace(/\r\n?/g, '\n');
  if (t.length > max) bad(`${name} is too long (at most ${max} characters).`);
  return t;
};
const oneLine = (v, max, name) => text(v, max, name).replace(/\s+/g, ' ').trim();

function blank() {
  return { schema: SCHEMA, name: '', color: null, logo: null, disclaimer: '', preparedBy: { name: '', role: '' }, pageSize: null, language: null, region: null, updatedAt: null };
}

// ---------- Records ----------
// The MSP brand, with anything unexpected dropped (a hand-edited or damaged file never reaches a report as-is).
function readBrand(ctx) {
  const raw = ctx.store.read(FILE, null);
  const b = blank();
  if (!raw || typeof raw !== 'object') return b;
  b.name = typeof raw.name === 'string' ? raw.name.slice(0, LIMITS.name) : '';
  b.color = typeof raw.color === 'string' && BRAND.parseHex(raw.color) ? BRAND.toHex(BRAND.parseHex(raw.color)) : null;
  if (raw.logo && IMG.storedLogoOk(raw.logo.src)) {
    b.logo = { src: raw.logo.src, alt: typeof raw.logo.alt === 'string' ? raw.logo.alt.slice(0, LIMITS.alt) : '', decorative: raw.logo.decorative === true,
      width: raw.logo.width | 0, height: raw.logo.height | 0, bytes: raw.logo.bytes | 0, from: raw.logo.from === 'jpeg' ? 'jpeg' : 'png', at: raw.logo.at || null };
  }
  b.disclaimer = typeof raw.disclaimer === 'string' ? raw.disclaimer.slice(0, LIMITS.disclaimer) : '';
  const p = raw.preparedBy || {};
  b.preparedBy = { name: typeof p.name === 'string' ? p.name.slice(0, LIMITS.person) : '', role: typeof p.role === 'string' ? p.role.slice(0, LIMITS.person) : '' };
  b.pageSize = PAGE_SIZES.includes(raw.pageSize) ? raw.pageSize : null;
  b.language = LANGUAGES.includes(raw.language) ? raw.language : null;
  b.region = REGION_IDS.has(raw.region) ? raw.region : null;
  b.updatedAt = typeof raw.updatedAt === 'string' ? raw.updatedAt : null;
  return b;
}
function writeBrand(ctx, b) {
  const rec = { ...b, schema: SCHEMA, updatedAt: ctx.now().toISOString() };
  ctx.store.write(FILE, rec);
  return rec;
}

// The pinned client ({ instance, envId, envName }) or null when none is picked (the MSP brand works without one).
function pinnedOrNull(ctx) {
  const s = ctx.settings();
  const env = s.env;
  const instance = String(s.instance || (ctx.api && ctx.api.synth && ctx.api.synth() ? 'synth' : ''));
  if (!env || !Number.isInteger(env.ID) || env.ID <= 0) return null;
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(instance)) return null;
  return { instance, envId: env.ID, envName: String(env.Name || '') };
}
const clientFile = pin => path.posix.join('clients', pin.instance, String(pin.envId), 'brand.json');

// The client's logo record, or null. A record whose own client doesn't match its folder is ignored.
function readClient(ctx, pin) {
  if (!pin) return null;
  const r = ctx.store.read(clientFile(pin), null);
  if (!r || r.instance !== pin.instance || r.envId !== pin.envId || !r.logo || !IMG.storedLogoOk(r.logo.src)) return null;
  return { src: r.logo.src, width: r.logo.width | 0, height: r.logo.height | 0, bytes: r.logo.bytes | 0, from: r.logo.from === 'jpeg' ? 'jpeg' : 'png', at: r.logo.at || null };
}
function writeClient(ctx, pin, logo) {
  if (ctx.jobs && typeof ctx.jobs.isHalted === 'function' && ctx.jobs.isHalted()) bad('Report data is being cleared on this computer. Try again in a moment.');
  if (!logo) { ctx.store.remove(clientFile(pin)); ctx.store.remove(`${clientFile(pin)}.bak`); return; }
  ctx.store.write(clientFile(pin), { schema: SCHEMA, instance: pin.instance, envId: pin.envId, logo, updatedAt: ctx.now().toISOString() });
}

// ---------- What the report side reads ----------
function brandFor(ctx) {
  const b = readBrand(ctx);
  let clientLogo = null;
  try { clientLogo = readClient(ctx, pinnedOrNull(ctx)); } catch { clientLogo = null; }   // no secure storage: no client logo
  return {
    name: b.name, color: b.color,
    logo: b.logo ? { src: b.logo.src, alt: b.logo.alt, decorative: b.logo.decorative } : null,
    clientLogo: clientLogo ? { src: clientLogo.src } : null,
    disclaimer: b.disclaimer,
    preparedBy: b.preparedBy.name ? { name: b.preparedBy.name, role: b.preparedBy.role } : null,
    pageSize: b.pageSize, language: b.language, region: b.region,
  };
}

// The default page size a new export uses when the report doesn't set one (mirrors export.js pageOf).
const effectivePage = (b, ctx) => b.pageSize || (['US', 'CA'].includes(String(b.region || (ctx.settings().region) || '').toUpperCase()) ? 'Letter' : 'A4');

// ---------- The view the Brand screen gets ----------
// BrandView = { brand, slot, preview, client, issues, limits, options, pageSizeEffective }
function viewOf(ctx, { color } = {}) {
  const brand = readBrand(ctx);
  const preview = color !== undefined;
  const slot = BRAND.brandSlot(preview ? color : brand.color);
  const pin = pinnedOrNull(ctx);
  let client = null;
  if (pin) {
    client = { envId: pin.envId, name: pin.envName, logo: null, error: null };
    try { client.logo = readClient(ctx, pin); } catch (err) { client.error = String((err && err.message) || err); }
  }
  // The same rule the issue pre-flight blocks on (GR-12): an image needs alt text or the decorative flag.
  const issues = [];
  if (brand.logo && !brand.logo.decorative && !brand.logo.alt.trim()) {
    issues.push({ code: 'imageAlt', message: 'Your logo has no alt text. Describe it (for example "Contoso IT logo"), or mark it as decorative. Reports can’t be issued until you do.' });
  }
  if (!brand.name.trim()) issues.push({ code: 'name', message: 'Add your MSP name: reports label your commentary and findings with it ("Commentary from …").' });
  return {
    brand, slot, preview, client, issues,
    limits: LIMITS,
    options: { regions: REGIONS, pageSizes: PAGE_SIZES, languages: LANGUAGES },
    pageSizeEffective: effectivePage(brand, ctx),
  };
}

// ---------- Handlers (plain functions of payload and ctx, so tests can call them without Electron) ----------
const handlers = {
  get(payload, ctx) {
    const p = obj(payload);
    if ('color' in p) {
      if (p.color != null && (typeof p.color !== 'string' || p.color.length > 32)) bad('Colour must be a hex value such as #0B1F3A.');
      return viewOf(ctx, { color: p.color == null ? null : p.color });
    }
    return viewOf(ctx);
  },

  save(payload, ctx) {
    const p = obj(payload);
    for (const k of PATH_KEYS) if (k in p) bad('Choose a logo with "Choose logo…"; files are opened by the app.');
    const b = readBrand(ctx);
    if ('name' in p) b.name = oneLine(p.name, LIMITS.name, 'MSP name');
    if ('color' in p) {
      if (p.color == null || p.color === '') b.color = null;
      else {
        const rgb = typeof p.color === 'string' && p.color.length <= 32 ? BRAND.parseHex(p.color) : null;
        if (!rgb) bad('That is not a colour we can read. Use a hex value such as #0B1F3A.');
        b.color = BRAND.toHex(rgb);
      }
    }
    if ('logoAlt' in p || 'logoDecorative' in p) {
      if (!b.logo) bad('Choose a logo first.');
      if ('logoAlt' in p) b.logo.alt = oneLine(p.logoAlt, LIMITS.alt, 'Alt text');
      if ('logoDecorative' in p) { if (typeof p.logoDecorative !== 'boolean') bad(); b.logo.decorative = p.logoDecorative; }
    }
    if ('disclaimer' in p) b.disclaimer = text(p.disclaimer, LIMITS.disclaimer, 'Disclaimer').trim();
    if ('preparedBy' in p) {
      const pb = obj(p.preparedBy);
      b.preparedBy = { name: oneLine(pb.name, LIMITS.person, 'Prepared by name'), role: oneLine(pb.role, LIMITS.person, 'Prepared by role') };
    }
    if ('pageSize' in p) b.pageSize = p.pageSize == null || p.pageSize === '' ? null : PAGE_SIZES.includes(p.pageSize) ? p.pageSize : bad('Page size must be A4 or Letter.');
    if ('language' in p) b.language = p.language == null || p.language === '' ? null : LANGUAGES.includes(p.language) ? p.language : bad('Report language must be en-GB or en-US.');
    if ('region' in p) b.region = p.region == null || p.region === '' ? null : REGION_IDS.has(p.region) ? p.region : bad('Choose a region from the list.');
    if (p.removeLogo === true) b.logo = null;
    if (p.removeClientLogo === true) {
      const pin = pinnedOrNull(ctx) || bad('Choose a client first.');
      writeClient(ctx, pin, null);
    }
    writeBrand(ctx, b);
    return viewOf(ctx);
  },

  async pickLogo(payload, ctx, event) {
    const p = obj(payload);
    for (const k of PATH_KEYS) if (k in p) bad('Choose a logo with "Choose logo…"; files are opened by the app.');
    const target = p.target == null ? 'msp' : p.target;
    if (!['msp', 'client'].includes(target)) bad('Logo target must be "msp" or "client".');
    const pin = target === 'client' ? (pinnedOrNull(ctx) || bad('Choose a client first.')) : null;

    const file = await chooseFile(ctx, event, target === 'client' ? `Choose ${pin.envName || 'the client'}’s logo` : 'Choose your logo');
    if (!file) return { ...viewOf(ctx), canceled: true };
    // Size before reading: a huge file is refused without loading it.
    let st;
    try { st = fs.statSync(file); } catch { bad('That file couldn’t be opened.'); }
    if (!st.isFile()) bad(`That isn’t a file. ${IMG.ASK}`);
    if (st.size > IMG.MAX_INPUT) bad(`That file is ${(st.size / 1048576).toFixed(1)} MB. ${IMG.ASK}`);
    let bytes;
    try { bytes = fs.readFileSync(file); } catch { bad('That file couldn’t be read.'); }
    const clean = IMG.cleanLogo(bytes, { nativeImage: nativeImageOf(ctx) });
    const logo = { src: clean.src, width: clean.width, height: clean.height, bytes: clean.bytes, from: clean.from, at: ctx.now().toISOString() };
    if (target === 'client') writeClient(ctx, pin, logo);
    else {
      const b = readBrand(ctx);
      // The alt text stays (a new copy of the same logo usually keeps its description); the screen shows it to check.
      b.logo = { ...logo, alt: b.logo ? b.logo.alt : '', decorative: b.logo ? b.logo.decorative : false };
      writeBrand(ctx, b);
    }
    return { ...viewOf(ctx), canceled: false, picked: { target, from: clean.from, width: clean.width, height: clean.height, bytes: clean.bytes } };
  },
};

// ---------- Electron pieces (injected by tests) ----------
const electronOf = ctx => ctx.electron || require('electron');
const nativeImageOf = ctx => ctx.nativeImage || electronOf(ctx).nativeImage;

// The open dialog in main, PNG and JPEG only. QA (development only, through ctx.qa): LGCR_LOGO_FILE=<file> answers it.
async function chooseFile(ctx, event, title) {
  const qaFile = typeof ctx.qa === 'function' ? ctx.qa('LGCR_LOGO_FILE') : undefined;
  if (qaFile) return path.resolve(qaFile);
  const opts = { title, properties: ['openFile'], filters: [{ name: 'PNG or JPEG image', extensions: ['png', 'jpg', 'jpeg'] }] };
  let res;
  if (typeof ctx.openDialog === 'function') res = await ctx.openDialog(opts);
  else {
    const E = electronOf(ctx);
    if (!E || !E.dialog) bad('Choosing files is only available in the app.');
    const win = event && event.sender && E.BrowserWindow && E.BrowserWindow.fromWebContents ? E.BrowserWindow.fromWebContents(event.sender) : null;
    res = await E.dialog.showOpenDialog(win || undefined, opts);
  }
  if (!res || res.canceled || !Array.isArray(res.filePaths) || !res.filePaths[0]) return null;
  return String(res.filePaths[0]);
}

function register(handle, ctx) {
  ctx.brand = () => brandFor(ctx);
  handle('brand:get', p => handlers.get(p, ctx));
  handle('brand:save', p => handlers.save(p, ctx));
  handle('brand:pickLogo', (p, e) => handlers.pickLogo(p, ctx, e));
}

module.exports = { register, handlers, brandFor, viewOf, readBrand, readClient, clientFile, FILE, LIMITS, REGIONS, PAGE_SIZES, LANGUAGES, SCHEMA };
