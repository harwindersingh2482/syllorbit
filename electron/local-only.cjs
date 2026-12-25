// "Keep everything local": while it is on, nothing the user says, writes or
// records may leave this computer. The rule is enforced here, where requests
// are made, so no screen or fallback can get around it.
//
// App updates and model downloads carry none of the user's words and use their
// own connections; they keep their own switches.

const { isLocalEndpoint } = require('./provider-vault.cjs');

const MESSAGE = 'Keep everything local is on, so nothing was sent. Choose an AI on this computer, or switch it off in Settings.';
const refuse = () => Object.assign(new Error(MESSAGE), { code: 'local-only' });

function createLocalGuard({ enabled, fetcher = (...args) => fetch(...args) }) {
  const on = async () => { try { return await enabled() === true; } catch { return true; } };

  async function guardedFetch(url, options) {
    if (await on() && !isLocalEndpoint(String(url?.url || url))) throw refuse();
    return fetcher(url, options);
  }

  // The AI services as the rest of the app may use them. Settings still sees
  // the full list, so a saved service can be managed while the switch is on.
  function guardProviders(vault) {
    const allowed = async () => { const rows = await vault.list(); return await on() ? rows.filter(row => isLocalEndpoint(row.baseUrl)) : rows; };
    return Object.freeze({
      list: allowed,
      async getSecret(id) {
        if (await on() && !(await allowed()).some(row => row.id === id)) throw refuse();
        return vault.getSecret(id);
      },
    });
  }

  // Settings as the speech pipeline should read them: a cloud choice becomes
  // the local one, so nothing is attempted and then refused halfway.
  function guardSettings(settings, vault) {
    return Object.freeze({
      async get() {
        const saved = await settings.get();
        if (saved.keepEverythingLocal !== true) return saved;
        let local = new Set();
        try { local = new Set((await vault.list()).filter(row => isLocalEndpoint(row.baseUrl)).map(row => row.id)); } catch { /* none */ }
        return {
          ...saved,
          transcriptionEngine: saved.transcriptionEngine === 'cloud' && local.has(saved.transcriptionProviderId) ? 'cloud' : 'local',
          transcriptionProviderId: local.has(saved.transcriptionProviderId) ? saved.transcriptionProviderId : '',
          aiProviderId: local.has(saved.aiProviderId) ? saved.aiProviderId : '',
        };
      },
    });
  }

  return Object.freeze({ on, fetch: guardedFetch, guardProviders, guardSettings });
}

module.exports = { MESSAGE, createLocalGuard };
