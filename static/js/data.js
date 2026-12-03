import { api, S, store, emit } from './util.js';

export async function loadConfig() {
  try {
    const c = await api.get('/api/config');
    Object.assign(S.cfg, c);
    if (c.active && !store.get('active_target')) S.target = c.active;
    emit('config');
  } catch {}
  return S.cfg;
}

export async function saveConfig(partial) {
  Object.assign(S.cfg, partial);
  await api.post('/api/config', partial);
  emit('config');
}

let appsCache = { t: 0, key: '', apps: [] };
export async function getApps(mode = 'user', force = false) {
  const key = S.target + mode;
  if (!force && appsCache.key === key && Date.now() - appsCache.t < 60000) return appsCache.apps;
  const r = await api.get('/api/apps', { mode });
  S.cfg.aliases = r.aliases || S.cfg.aliases;
  S.cfg.pinned = r.pinned || S.cfg.pinned;
  appsCache = { t: Date.now(), key, apps: r.apps };
  return r.apps;
}
export const invalidateApps = () => (appsCache.t = 0);

export async function togglePin(pkg) {
  const pinned = new Set(S.cfg.pinned);
  pinned.has(pkg) ? pinned.delete(pkg) : pinned.add(pkg);
  await saveConfig({ pinned: [...pinned] });
  return pinned.has(pkg);
}

export async function setAlias(pkg, name) {
  const aliases = { ...S.cfg.aliases };
  name ? (aliases[pkg] = name) : delete aliases[pkg];
  await saveConfig({ aliases });
}

export async function getMacros() {
  return (await api.get('/api/macros')).macros;
}
