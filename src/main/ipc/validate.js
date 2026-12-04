// Input checks for IPC handlers. Pure functions (no Electron), so they're testable on their own.
// Every payload from the renderer is untrusted: check its type and size before main acts on it.

const bad = (msg = 'Bad request.') => { throw new Error(msg); };

// A plain object payload (or nothing, which counts as {}).
function obj(v) {
  if (v == null) return {};
  if (typeof v !== 'object' || Array.isArray(v)) bad();
  return v;
}

// A bounded string. Non-strings are refused rather than coerced.
function str(v, { max = 200, min = 0, name = 'value' } = {}) {
  if (typeof v !== 'string') bad(`${name} is missing.`);
  if (v.length < min) bad(`${name} is missing.`);
  if (v.length > max) bad(`${name} is too long.`);
  return v;
}

// A client picked in the renderer: a positive integer ID and a bounded name (lifted from Ops Portal validate.js).
function envChoice(env) {
  const id = +(env && env.ID);
  if (!Number.isInteger(id) || id <= 0 || id > 1e9) bad();
  return { ID: id, Name: String((env && env.Name) ?? '').slice(0, 200) };
}

// The Connect form: instance ("us1", the part before .app.liongard.com) plus a read-only access key and secret.
// Whitespace round a pasted key is trimmed; whitespace inside it is refused (it would never authenticate).
function connInput(v) {
  const o = obj(v);
  const instance = str(o.instance, { max: 63, min: 1, name: 'Instance' }).trim().toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(instance)) bad('Instance should look like "us1" or "eu1" (the part before .app.liongard.com).');
  const accessKey = str(o.accessKey, { max: 512, min: 1, name: 'Access key' }).trim();
  const accessSecret = str(o.accessSecret, { max: 512, min: 1, name: 'Access secret' }).trim();
  if (!accessKey || !accessSecret) bad('Enter both the access key and the secret.');
  if (/\s/.test(accessKey + accessSecret)) bad('The access key and secret should not contain spaces.');
  return { instance, accessKey, accessSecret };
}

// Links that may open in the default browser. Exact hosts over https only (no prefix or suffix tricks).
// The Liongard instance hosts and docs, plus the framework source sites the packs cite (WP5/WP7 add any new
// pack source domain here, explicitly).
const EXTERNAL_HOSTS = new Set([
  'docs.liongard.com', 'www.liongard.com', 'liongard.com',
  // Framework sources (official publishers only)
  'www.ncsc.gov.uk', 'www.cisecurity.org', 'www.nist.gov', 'csrc.nist.gov', 'nvlpubs.nist.gov', 'www.iso.org',
  'www.pcisecuritystandards.org', 'www.hhs.gov', 'eur-lex.europa.eu', 'www.cyber.gov.au', 'inforegulator.org.za',
  'ico.org.uk', 'www.eiopa.europa.eu', 'www.esma.europa.eu', 'www.eba.europa.eu', 'www.enisa.europa.eu', 'www.legislation.gov.uk',
  // Added by WP5: official hosts the legacy packs cite (NIST CSF DOI, eCFR for HIPAA, gov.za for POPIA, ASD blueprint for E8)
  'doi.org', 'www.ecfr.gov', 'www.gov.za', 'blueprint.asd.gov.au', 'pcisecuritystandards.org',
  // Added 4 Dec 2026 (SOC 2 readiness pack): the AICPA, publisher of the Trust Services Criteria.
  'www.aicpa-cima.com',
]);
const LIONGARD_INSTANCE = /^[a-z0-9-]+\.app\.liongard\.com$/;
function externalUrl(url) {
  let u;
  try { u = new URL(String(url)); } catch { return false; }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) return false;
  const host = u.hostname.toLowerCase();
  return EXTERNAL_HOSTS.has(host) || LIONGARD_INSTANCE.test(host);
}

module.exports = { obj, str, envChoice, connInput, externalUrl, EXTERNAL_HOSTS };
