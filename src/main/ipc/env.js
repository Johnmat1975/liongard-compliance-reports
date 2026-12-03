// env group: which Liongard environments (clients) this key can see, and the one picked.
//   envs:list  → { items: [{ ID, Name }], truncated: [string] }. Pages through v1 /environments with the vendored
//                client's v1All (500 a page, up to 40 pages); hidden environments are left out; sorted by name.
//                `truncated` is non-empty if the list was cut off at the page limit, so the UI can say "partial".
//   env:select { ID, Name } → { ID, Name }. Pins the client in main; report IPC works on the pinned client only.
const V = require('./validate');

function register(handle, ctx) {
  handle('envs:list', async () => {
    const api = ctx.api();
    const items = await api.environments();
    return { items, truncated: [...(api.truncated || [])] };
  });

  handle('env:select', payload => {
    const env = V.envChoice(payload);
    ctx.saveSettings({ env });
    return env;
  });
}

module.exports = { register };
