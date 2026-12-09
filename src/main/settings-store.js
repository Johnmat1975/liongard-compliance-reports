// App settings (settings.json) with the picked client's NAME kept out of the plain file.
// Security review 2026-12-09 F5 (old S3): settings.json is plain JSON, so it holds only the client's environment ID.
// The name is sealed (AES-256-GCM, like every file under clients/) in clients/_app/0/pinned.json once the store's cipher is
// installed (ipc/data.js setup → sealPin). Until then, or if that file can't be read, the name is held in memory only
// and reads fall back to "Environment <ID>". A settings.json written by an older version (with the name in it) is
// rewritten without the name, and its .bak too, as soon as the cipher is installed.
//
// createSettings(store) → { settings(), saveSettings(patch), sealPin() }
const PIN = 'clients/_app/0/pinned.json';   // sealed paths are clients/<instance>/<id>/…; _app is the app's own, not a client

function createSettings(store) {
  let settings = { instance: '', env: null };
  try { settings = { ...settings, ...store.read('settings.json') }; } catch (err) { store.warnings.push(err.message); }
  const okEnv = e => !!e && Number.isInteger(e.ID) && e.ID > 0;
  if (settings.env && !okEnv(settings.env)) settings.env = null;
  let name = settings.env && typeof settings.env.Name === 'string' ? settings.env.Name : null;   // legacy file
  let legacy = name != null;
  if (settings.env) settings.env = { ID: settings.env.ID };

  const canSeal = () => !!(store.hasCipher && store.hasCipher());
  function nameOf(id) {
    if (name != null) return name;
    if (canSeal()) {
      try { const p = store.peek(PIN); if (p && p.ID === id && typeof p.Name === 'string') { name = p.Name; return name; } } catch {}
    }
    return `Environment ${id}`;
  }
  const diskCopy = () => ({ ...settings, env: settings.env ? { ID: settings.env.ID } : null });
  function writePin() {
    if (!canSeal()) return;
    try {
      if (settings.env && name != null) store.write(PIN, { ID: settings.env.ID, Name: name });
      else { store.remove(PIN); store.remove(`${PIN}.bak`); }
    } catch {}   // no usable data key: the name stays in memory only, never in the plain file
  }

  const api = {
    settings: () => ({ ...settings, env: settings.env ? { ID: settings.env.ID, Name: nameOf(settings.env.ID) } : null }),
    saveSettings(patch) {
      const p = { ...(patch || {}) };
      const pinChanged = 'env' in p;
      if (pinChanged) {
        name = p.env && typeof p.env.Name === 'string' ? p.env.Name : null;
        p.env = okEnv(p.env) ? { ID: p.env.ID } : null;
      }
      settings = { ...settings, ...p };
      if (pinChanged) writePin();
      store.write('settings.json', diskCopy());
      return api.settings();
    },
    // Called once the cipher is on the store: seal the name, and scrub it from a legacy settings.json and its .bak.
    sealPin() {
      if (!canSeal()) return;
      if (settings.env && name != null) writePin();
      if (legacy) {
        try { store.write('settings.json', diskCopy()); store.write('settings.json', diskCopy()); legacy = false; } catch {}
      }
    },
  };
  return api;
}

module.exports = { createSettings, PIN };
