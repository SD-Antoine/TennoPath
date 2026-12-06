export const OFFLINE_MSG = "Le serveur local de l'appli ne répond pas : la fenêtre « TennoPath » (ouverte par Lancer.bat) a probablement été fermée. Relancez Lancer.bat, puis réessayez.";

// raw : fichier envoyé tel quel (image), avec son type MIME.
async function req(method, url, body, raw = null) {
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: raw ? { 'Content-Type': raw.type || 'application/octet-stream' } : body ? { 'Content-Type': 'application/json' } : {},
      body: raw || (body ? JSON.stringify(body) : undefined),
    });
  } catch {
    // Le navigateur n'a pas pu joindre le serveur (arrêté, ou redémarrage en cours).
    const err = new Error(OFFLINE_MSG);
    err.offline = true;
    throw err;
  }
  const txt = await res.text();
  let json = null;
  try {
    json = txt ? JSON.parse(txt) : null;
  } catch {
    json = { error: txt };
  }
  if (!res.ok) {
    const err = new Error(json?.error || `HTTP ${res.status}`);
    err.status = res.status;
    err.body = json;
    throw err;
  }
  return json;
}

export const api = {
  status: () => req('GET', '/api/status'),
  bundle: () => req('GET', '/api/bundle'),
  refreshData: () => req('POST', '/api/data/refresh'),
  detect: () => req('GET', '/api/game/detect'),
  config: () => req('GET', '/api/config'),
  saveConfig: (patch) => req('POST', '/api/config', patch),
  profile: (refresh = false) => req('GET', '/api/profile' + (refresh ? '?refresh=1' : '')),
  inventory: () => req('GET', '/api/inventory'),
  importInventory: (json) => req('POST', '/api/inventory', json),
  clearInventory: () => req('DELETE', '/api/inventory'),
  syncGame: () => req('POST', '/api/game/sync'),
  prices: (slugs, force = false) => req('POST', '/api/market/prices', { slugs, force }),
  cachedPrices: (slugs) => req('POST', '/api/market/cached', { slugs }),
  marketCatalog: () => req('GET', '/api/market/catalog'),
  marketOrders: (slug, force = false) => req('GET', '/api/market/orders?slug=' + encodeURIComponent(slug) + (force ? '&force=1' : '')),
  marketStats: (slug) => req('GET', '/api/market/stats?slug=' + encodeURIComponent(slug)),
  marketAccount: (refresh = false) => req('GET', '/api/market/account' + (refresh ? '?refresh=1' : '')),
  marketLogin: (email, password) => req('POST', '/api/market/login', { email, password }),
  marketLogout: () => req('POST', '/api/market/logout'),
  marketStatus: (mode) => req('POST', '/api/market/status', { mode }),
  marketMyOrders: () => req('GET', '/api/market/my-orders'),
  marketCreateOrder: (o) => req('POST', '/api/market/order', o),
  marketUpdateOrder: (id, patch) => req('PATCH', '/api/market/order?id=' + encodeURIComponent(id), patch),
  marketDeleteOrder: (id) => req('DELETE', '/api/market/order?id=' + encodeURIComponent(id)),
  marketCloseOrder: (id, quantity = 1) => req('POST', '/api/market/order/close?id=' + encodeURIComponent(id), { quantity }),
  drops: (item) => req('GET', '/api/drops?item=' + encodeURIComponent(item)),
  collection: () => req('GET', '/api/collection'),
  worldState: (force = false) => req('GET', '/api/worldstate' + (force ? '?force=1' : '')),
  routine: () => req('GET', '/api/routine'),
  saveRoutine: (items) => req('POST', '/api/routine', { items }),
  adjustRoutine: (id, delta) => req('POST', '/api/routine/adjust', { id, delta }),
  todos: () => req('GET', '/api/todos'),
  saveTodo: (t) => req('POST', '/api/todos', t),
  deleteTodo: (id) => req('DELETE', '/api/todos?id=' + encodeURIComponent(id)),
  reorderTodos: (ids) => req('POST', '/api/todos/reorder', { ids }),
  live: () => req('GET', '/api/live'),
  overlayStart: () => req('POST', '/api/overlay/start'),
  overlayStop: () => req('POST', '/api/overlay/stop'),
  overlayConfig: (patch) => req('POST', '/api/overlay/config', patch),
  overlayStatus: () => req('GET', '/api/overlay/status'),
  overlayPlacement: (on) => req('POST', '/api/overlay/placement', { on }),
  relics: () => req('GET', '/api/relics'),
  relicConfig: (patch) => req('POST', '/api/relics/config', patch),
  relicTest: (file) => req('POST', '/api/relics/test', null, file),
  relicClearHistory: () => req('DELETE', '/api/relics/history'),
  identity: () => req('GET', '/api/identity'),
  dashboard: () => req('GET', '/api/dashboard'),
  desktop: () => req('GET', '/api/desktop'),
  saveDesktop: (patch) => req('POST', '/api/desktop', patch),
  openDataFolder: () => req('POST', '/api/desktop/open-data'),
  // Mises à jour de l'application
  update: () => req('GET', '/api/update'),
  updateNotes: () => req('GET', '/api/update/notes'),
  updateCheck: () => req('POST', '/api/update/check'),
  updateConfig: (patch) => req('POST', '/api/update/config', patch),
  updateInstall: () => req('POST', '/api/update/install'),
  updateAck: () => req('POST', '/api/update/ack'),
  theme: () => req('GET', '/api/theme'),
  saveTheme: (t) => req('POST', '/api/theme', t),
  uploadImage: (slot, file) => req('PUT', '/api/custom-image?slot=' + encodeURIComponent(slot), null, file),
  deleteImage: (slot) => req('DELETE', '/api/custom-image?slot=' + encodeURIComponent(slot)),
  builds: () => req('GET', '/api/builds'),
  saveBuild: (b) => req('POST', '/api/builds', b),
  deleteBuild: (id) => req('DELETE', '/api/builds?id=' + encodeURIComponent(id)),
  arsenals: () => req('GET', '/api/arsenals'),
  saveArsenal: (a) => req('POST', '/api/arsenals', a),
  deleteArsenal: (id) => req('DELETE', '/api/arsenals?id=' + encodeURIComponent(id)),
};
