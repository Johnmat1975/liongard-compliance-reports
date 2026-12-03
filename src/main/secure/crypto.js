// Report data encryption at rest (spec D10, AC-03). Main process only.
// - One 32-byte data key, made with crypto.randomBytes the first time something is saved, wrapped by the OS secure
//   store (Electron safeStorage: macOS Keychain / Windows DPAPI) in datakey.bin (0600). The raw key only ever lives
//   in this module's memory.
// - Every client file (drafts, snapshots, issued versions, exports log, profile) is AES-256-GCM. The additional
//   authenticated data (AAD) is "instance|envId|reportId|schema", taken from the file's place in the store:
//     clients/<instance>/<envId>/reports/<reportId>/<record>  → reportId = <reportId>, schema = <record>
//     clients/<instance>/<envId>/<record>                     → reportId = "-",        schema = <record>
//   so a file copied into another client's folder, another report, or over another record (draft.json over
//   snapshots/x.json) fails to decrypt instead of being read as someone else's data.
// - With no OS secure store, nothing is saved (fail closed: never a plaintext fallback). On Linux the "basic_text"
//   backend counts as unavailable, the same rule as the API key (creds.available()).
//
// Sealed file layout (binary, so it never parses as JSON):
//   "LGCR" (4 bytes) | format 0x01 | IV (12 bytes) | GCM tag (16 bytes) | ciphertext
// The 5-byte header is part of the AAD too, so the format byte can't be swapped.
const fs = require('node:fs');
const nodeCrypto = require('node:crypto');

const FILE = 'datakey.bin';
const MAGIC = Buffer.from('LGCR');
const FORMAT = 1;
const HEAD = MAGIC.length + 1;
const IV = 12, TAG = 16, KEY = 32;
const PREFIX = 'clients/';

// Errors that mean "the key can't be used here" (as opposed to "this file is damaged"): the store must not set
// files aside for these, because every file would look damaged.
function keyError(msg) { const e = new Error(msg); e.code = 'LGCR_NOKEY'; return e; }

const isSealedPath = rel => typeof rel === 'string' && rel.replace(/\\/g, '/').startsWith(PREFIX);

// "instance|envId|reportId|schema" for a store-relative path under clients/. Throws for any other path.
function aadFor(rel) {
  const parts = String(rel).replace(/\\/g, '/').split('/');
  if (parts[0] !== 'clients' || parts.length < 4 || parts.some(p => !p || p === '.' || p === '..')) {
    throw new Error(`Not a client data path: ${rel}`);
  }
  const [, instance, envId, ...rest] = parts;
  let reportId = '-', schema = rest.join('/');
  if (rest[0] === 'reports' && rest.length >= 3) { reportId = rest[1]; schema = rest.slice(2).join('/'); }
  return `${instance}|${envId}|${reportId}|${schema}`;
}

const isSealed = buf => Buffer.isBuffer(buf) && buf.length >= HEAD + IV + TAG && buf.subarray(0, MAGIC.length).equals(MAGIC);

// createCrypto({ safeStorage, store, available }) → sealer used by the store hook and the data IPC.
//   available: () => bool. Pass ctx.creds.available so the API key and the data key follow one rule.
function createCrypto({ safeStorage, store, available, randomBytes = nodeCrypto.randomBytes }) {
  const ok = () => { try { return available ? !!available() : !!safeStorage.isEncryptionAvailable(); } catch { return false; } };
  let key = null;   // cached raw data key (Buffer), or null

  const keyPresent = () => { try { fs.accessSync(store.file(FILE)); return true; } catch { return false; } };

  // Unwrap datakey.bin. create: make and save a new key when there is none (only when saving).
  function dataKey({ create = false } = {}) {
    if (key) return key;
    if (!ok()) throw keyError('Secure storage (macOS Keychain or Windows DPAPI) is not available on this computer, so reports can\'t be saved or opened here. Nothing was written.');
    let wrapped = null;
    try { wrapped = fs.readFileSync(store.file(FILE)); } catch (err) {
      if (err.code !== 'ENOENT') throw keyError(`Couldn't read the report data key (${err.code || err.message}).`);
    }
    if (wrapped) {
      let raw;
      try { raw = Buffer.from(safeStorage.decryptString(wrapped), 'base64'); } catch {
        // Never replace a key we can't unlock: that would orphan every saved report for good.
        throw keyError('The report data key on this computer can\'t be unlocked (it may have been made by another user or computer), so saved reports can\'t be opened.');
      }
      if (raw.length !== KEY) throw keyError('The report data key on this computer is damaged, so saved reports can\'t be opened.');
      key = raw;
      return key;
    }
    if (!create) throw keyError('There is no report data key on this computer, so this report can\'t be opened.');
    const fresh = randomBytes(KEY);
    store.writeFileSafe(FILE, safeStorage.encryptString(fresh.toString('base64')));   // 0600, atomic
    key = Buffer.from(fresh);
    fresh.fill(0);
    return key;
  }

  // Encrypt bytes for the store-relative path rel.
  function seal(plain, rel) {
    const k = dataKey({ create: true });
    const head = Buffer.concat([MAGIC, Buffer.from([FORMAT])]);
    const iv = randomBytes(IV);
    const c = nodeCrypto.createCipheriv('aes-256-gcm', k, iv);
    c.setAAD(Buffer.concat([head, Buffer.from(aadFor(rel), 'utf8')]));
    const body = Buffer.concat([c.update(Buffer.isBuffer(plain) ? plain : Buffer.from(String(plain), 'utf8')), c.final()]);
    return Buffer.concat([head, iv, c.getAuthTag(), body]);
  }

  // Decrypt bytes read from rel. A plaintext, truncated, tampered or moved file throws (code LGCR_DAMAGED).
  function open(buf, rel) {
    const damaged = why => { const e = new Error(`${rel} could not be decrypted (${why}).`); e.code = 'LGCR_DAMAGED'; return e; };
    if (!isSealed(buf)) throw damaged('it is not an encrypted report file');
    if (buf[MAGIC.length] !== FORMAT) throw damaged('unknown format');
    const k = dataKey();
    const head = buf.subarray(0, HEAD);
    const iv = buf.subarray(HEAD, HEAD + IV), tag = buf.subarray(HEAD + IV, HEAD + IV + TAG);
    try {
      const d = nodeCrypto.createDecipheriv('aes-256-gcm', k, iv);
      d.setAAD(Buffer.concat([head, Buffer.from(aadFor(rel), 'utf8')]));
      d.setAuthTag(tag);
      return Buffer.concat([d.update(buf.subarray(HEAD + IV + TAG)), d.final()]);
    } catch { throw damaged('it was changed, damaged, or belongs to another client or report'); }
  }

  // Forget the key in memory and delete datakey.bin (conn:clearKey). Every sealed file becomes unreadable, so the
  // caller purges them first.
  function clearKey() {
    if (key) key.fill(0);
    key = null;
    return store.remove(FILE);
  }

  return { FILE, available: ok, keyPresent, dataKey, seal, open, clearKey, isSealedPath, aadFor };
}

module.exports = { createCrypto, aadFor, isSealed, isSealedPath, FILE, MAGIC, FORMAT };
