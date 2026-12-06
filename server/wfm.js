// Page Marché : catalogue des objets de warframe.market, annonces d'un objet, et compte du joueur
// (connexion, annonces, statut « en jeu »).
// Connexion : l'e-mail et le mot de passe sont envoyés une seule fois à warframe.market, qui
// renvoie une clé de session ; seule cette clé est gardée, chiffrée par Windows (secret.js).
// Statut : une connexion WebSocket à warframe.market indique « en jeu » pendant que Warframe
// tourne, sinon « invisible » (réglable), comme le font les autres outils de la communauté.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { CACHE_DIR, USER_DIR, UA, readJSON, writeJSON, getConfig, setConfig, fetchWithTimeout } from './util.js';
import { throttled, getStats } from './market.js';
import { protect, unprotect } from './secret.js';
import { game, gameState } from './gamelog.js';
import { lang } from '../public/js/i18n.js';

const API = 'https://api.warframe.market';
const SOCKET = 'wss://warframe.market/socket-v2';
const SESSION_FILE = path.join(USER_DIR, 'wfm-session.json');
const CATALOG_FILE = path.join(CACHE_DIR, 'wfmItemsI18n.json');
const SLUG = /^[a-z0-9_&-]{1,80}$/;
const OID = /^[a-f0-9]{24}$/;
export const STATUS_MODES = ['auto', 'ingame', 'online', 'invisible', 'off'];

const headers = (extra = {}) => ({ Accept: 'application/json', Platform: 'pc', Language: lang() === 'en' ? 'en' : 'fr', Crossplay: 'true', ...extra });

// Codes d'erreur de warframe.market (v1 et v2) -> message lisible.
const ERRORS = {
  'app.account.email_not_exist': 'Aucun compte warframe.market avec cet e-mail.',
  'app.account.password_invalid': 'Mot de passe incorrect.',
  'app.account.banned': 'Ce compte warframe.market est suspendu.',
  'app.account.not_verified': "Compte warframe.market pas encore vérifié : validez d'abord l'e-mail reçu.",
  'app.form.invalid': 'Formulaire refusé par warframe.market.',
  'app.errors.unauthorized': 'Session warframe.market expirée : reconnectez-vous.',
  'app.errors.forbidden': "Action refusée par warframe.market (cette annonce n'est peut-être pas la vôtre).",
  'app.order.limit_exceeded': "Nombre maximal d'annonces atteint sur warframe.market.",
};
function errorCodes(json) {
  const e = json?.error;
  if (!e) return [];
  if (typeof e === 'string') return [e];
  const out = [];
  const walk = (v) => {
    if (typeof v === 'string') out.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(e);
  return out;
}
function errorText(json, status) {
  const codes = errorCodes(json);
  for (const c of codes) if (ERRORS[c]) return ERRORS[c];
  if (status === 429) return 'warframe.market reçoit trop de demandes : réessayez dans quelques secondes.';
  if (codes.length) return `warframe.market a refusé la demande (${codes.slice(0, 2).join(', ')}).`;
  return `warframe.market HTTP ${status}`;
}

async function call(method, p, { body, auth = false, timeout = 20000 } = {}) {
  if (auth && !session.token) throw Object.assign(new Error('Connectez-vous à warframe.market.'), { status: 401 });
  const h = headers(body ? { 'Content-Type': 'application/json' } : {});
  if (auth) h.Authorization = 'Bearer ' + session.token;
  const res = await throttled(() => fetchWithTimeout(API + p, { method, headers: h, body: body ? JSON.stringify(body) : undefined }, timeout), { urgent: true });
  const txt = await res.text();
  let json = null;
  try {
    json = txt ? JSON.parse(txt) : null;
  } catch {}
  if (auth && res.status === 401) {
    await dropSession();
    throw Object.assign(new Error('Session warframe.market expirée : reconnectez-vous.'), { status: 401 });
  }
  if (!res.ok) throw Object.assign(new Error(errorText(json, res.status)), { status: res.status });
  return json;
}

// --- Catalogue -----------------------------------------------------------------------------
let catalog = null;
let catalogMtime = 0;

export async function marketCatalog() {
  let mtime = 0;
  try {
    mtime = fs.statSync(CATALOG_FILE).mtimeMs;
  } catch {}
  if (catalog && mtime === catalogMtime) return catalog;
  let raw = mtime ? readJSON(CATALOG_FILE) : null;
  if (!raw?.data) raw = await call('GET', '/v2/items');
  catalogMtime = mtime;
  catalog = (raw?.data || [])
    .filter((it) => it.slug && it.i18n?.en?.name)
    .map((it) => ({
      id: it.id,
      slug: it.slug,
      en: it.i18n.en.name,
      fr: it.i18n.fr?.name || it.i18n.en.name,
      tags: it.tags || [],
      maxRank: it.maxRank ?? null,
      bulk: !!it.bulkTradable, // vendable par lots (quantité par échange)
      subtypes: it.subtypes || null,
      ducats: it.ducats ?? null,
      vaulted: it.vaulted ?? null,
      thumb: it.i18n.en.thumb || null,
      ref: it.gameRef || null,
    }));
  return catalog;
}

// --- Annonces d'un objet ------------------------------------------------------------------
export function slimOrder(o) {
  if (!o) return null;
  const u = o.user;
  return {
    id: o.id,
    type: o.type,
    p: o.platinum, // prix d'un échange (d'un lot de « per » objets)
    q: o.quantity,
    per: o.perTrade ?? null,
    u: Math.round((o.platinum / Math.max(1, o.perTrade || 1)) * 100) / 100, // prix unitaire
    rank: o.rank ?? null,
    sub: o.subtype ?? null,
    visible: o.visible !== false,
    at: Date.parse(o.updatedAt) || null,
    itemId: o.itemId,
    user: u ? { name: u.ingameName, slug: u.slug, rep: u.reputation ?? 0, status: u.status || 'offline', seen: Date.parse(u.lastSeen) || null, platform: u.platform || null, crossplay: !!u.crossplay } : null,
  };
}

const orderCache = new Map();
export async function itemOrders(slug, { force = false } = {}) {
  if (!SLUG.test(slug)) throw Object.assign(new Error('Objet inconnu'), { status: 400 });
  const c = orderCache.get(slug);
  if (c && !force && Date.now() - c.t < 60 * 1000) return c;
  const json = await call('GET', `/v2/orders/item/${slug}`);
  const out = { slug, t: Date.now(), orders: (json?.data || []).map(slimOrder) };
  orderCache.set(slug, out);
  if (orderCache.size > 40) orderCache.delete(orderCache.keys().next().value);
  return out;
}

export async function itemStats(slug, { force = false } = {}) {
  if (!SLUG.test(slug)) throw Object.assign(new Error('Objet inconnu'), { status: 400 });
  return getStats(slug, { force });
}

// --- Compte -------------------------------------------------------------------------------
const session = { token: null, user: null, ready: null };

function deviceId() {
  let id = getConfig().wfmDeviceId;
  if (!id) {
    id = 'tennopath-' + crypto.randomBytes(8).toString('hex');
    setConfig({ wfmDeviceId: id });
  }
  return id;
}

async function saveSession() {
  if (!session.token) return;
  writeJSON(SESSION_FILE, { blob: await protect(session.token), user: session.user, savedAt: Date.now() });
}

async function dropSession() {
  closeSocket(false);
  session.token = null;
  session.user = null;
  try {
    fs.unlinkSync(SESSION_FILE);
  } catch {}
}

function userOf(u) {
  if (!u) return null;
  return {
    id: u.id || null,
    name: u.ingameName || u.ingame_name || null,
    slug: u.slug || null,
    rep: u.reputation ?? 0,
    avatar: u.avatar || null,
    status: u.status || null,
    platform: u.platform || null,
  };
}

async function refreshMe() {
  const json = await call('GET', '/v2/me', { auth: true });
  session.user = userOf(json?.data) || session.user;
  return session.user;
}

// Relit la session enregistrée au démarrage (sans réseau : la clé est vérifiée au premier appel).
export function loadSession() {
  if (session.ready) return session.ready;
  session.ready = (async () => {
    const s = readJSON(SESSION_FILE);
    if (!s?.blob) return;
    try {
      session.token = await unprotect(s.blob);
      session.user = s.user || null;
      startSocket();
    } catch (e) {
      console.warn('[marché] session illisible :', e.message);
    }
  })();
  return session.ready;
}

export async function accountInfo() {
  await loadSession();
  return {
    connected: !!session.token,
    user: session.user,
    statusMode: statusMode(),
    status: { state: sock.state, sent: sock.sent, error: sock.error },
  };
}

export async function login(email, password) {
  email = String(email || '').trim();
  password = String(password || '');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) throw Object.assign(new Error('Adresse e-mail invalide.'), { status: 400 });
  if (!password || password.length > 200) throw Object.assign(new Error('Mot de passe manquant.'), { status: 400 });
  const res = await throttled(
    () => fetchWithTimeout(API + '/v1/auth/signin', {
      method: 'POST',
      headers: headers({ 'Content-Type': 'application/json', Authorization: 'JWT' }),
      body: JSON.stringify({ auth_type: 'header', email, password, device_id: deviceId() }),
    }, 20000),
    { urgent: true },
  );
  const txt = await res.text();
  let json = null;
  try {
    json = txt ? JSON.parse(txt) : null;
  } catch {}
  if (!res.ok) throw Object.assign(new Error(errorText(json, res.status)), { status: res.status === 401 || res.status === 400 ? 400 : 502 });
  const token = String(res.headers.get('authorization') || '').replace(/^(JWT|Bearer)\s+/i, '').trim();
  if (!token) throw Object.assign(new Error("warframe.market n'a pas renvoyé de clé de session."), { status: 502 });
  closeSocket(false);
  session.token = token;
  session.user = userOf(json?.payload?.user);
  try {
    await refreshMe();
  } catch {}
  await saveSession();
  startSocket();
  return accountInfo();
}

export async function logout() {
  await loadSession();
  if (session.token) {
    if (sock.state === 'ready') sendStatus('invisible');
    try {
      await call('POST', '/v2/auth/signout', { auth: true, body: {} });
    } catch {}
  }
  await dropSession();
  return accountInfo();
}

export async function me() {
  await loadSession();
  if (!session.token) return accountInfo();
  try {
    await refreshMe();
    await saveSession();
  } catch (e) {
    if (e.status !== 401) throw e;
  }
  return accountInfo();
}

// --- Annonces du joueur ---------------------------------------------------------------------
const int = (v, min, max) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
};

function orderFields(b, { create }) {
  const out = {};
  if (create) {
    if (!OID.test(String(b.itemId || ''))) throw Object.assign(new Error('Objet inconnu'), { status: 400 });
    if (b.type !== 'sell' && b.type !== 'buy') throw Object.assign(new Error("Type d'annonce inconnu"), { status: 400 });
    out.itemId = b.itemId;
    out.type = b.type;
  }
  if (b.platinum != null) {
    out.platinum = int(b.platinum, 1, 999999);
    if (out.platinum == null) throw Object.assign(new Error('Prix invalide (entre 1 et 999 999 platine).'), { status: 400 });
  }
  if (b.quantity != null) {
    out.quantity = int(b.quantity, 1, 9999);
    if (out.quantity == null) throw Object.assign(new Error('Quantité invalide (entre 1 et 9 999).'), { status: 400 });
  }
  if (typeof b.visible === 'boolean') out.visible = b.visible;
  if (b.rank != null && b.rank !== '') {
    out.rank = int(b.rank, 0, 30);
    if (out.rank == null) throw Object.assign(new Error('Rang invalide.'), { status: 400 });
  }
  if (typeof b.subtype === 'string' && /^[a-z0-9_ -]{1,40}$/i.test(b.subtype)) out.subtype = b.subtype;
  if (b.perTrade != null && b.perTrade !== '') out.perTrade = int(b.perTrade, 1, 9999) ?? undefined;
  if (create && (out.platinum == null || out.quantity == null)) throw Object.assign(new Error('Prix et quantité requis.'), { status: 400 });
  return out;
}

export async function myOrders() {
  const json = await call('GET', '/v2/orders/my', { auth: true });
  return (json?.data || []).map(slimOrder);
}

export async function createOrder(b) {
  const json = await call('POST', '/v2/order', { auth: true, body: orderFields(b, { create: true }) });
  orderCache.clear();
  return slimOrder(json?.data);
}

export async function updateOrder(id, b) {
  if (!OID.test(String(id))) throw Object.assign(new Error('Annonce inconnue'), { status: 400 });
  const json = await call('PATCH', `/v2/order/${id}`, { auth: true, body: orderFields(b, { create: false }) });
  orderCache.clear();
  return slimOrder(json?.data);
}

export async function deleteOrder(id) {
  if (!OID.test(String(id))) throw Object.assign(new Error('Annonce inconnue'), { status: 400 });
  await call('DELETE', `/v2/order/${id}`, { auth: true });
  orderCache.clear();
  return { ok: true };
}

// Transaction conclue : retire la quantité vendue (ou achetée) de l'annonce, comme le bouton
// « Vendu » du site.
export async function closeOrder(id, quantity = 1) {
  if (!OID.test(String(id))) throw Object.assign(new Error('Annonce inconnue'), { status: 400 });
  const q = int(quantity, 1, 9999) || 1;
  const json = await call('POST', `/v2/order/${id}/close`, { auth: true, body: { quantity: q } });
  orderCache.clear();
  return { ok: true, order: slimOrder(json?.data) };
}

// --- Statut sur warframe.market (WebSocket) -------------------------------------------------
const sock = { ws: null, state: 'off', sent: null, error: null, retry: 0, timer: null, closing: false };

export function statusMode() {
  const m = getConfig().wfmStatus;
  return STATUS_MODES.includes(m) ? m : 'auto';
}

function wantedStatus() {
  const m = statusMode();
  if (m === 'off') return null;
  if (m === 'auto') return gameState.running ? 'ingame' : 'invisible';
  return m;
}

export function setStatusMode(mode) {
  if (!STATUS_MODES.includes(mode)) throw Object.assign(new Error('Statut inconnu'), { status: 400 });
  const prev = statusMode();
  setConfig({ wfmStatus: mode });
  if (mode === 'off') {
    // Rendre la main au site : statut invisible, puis fermeture de la connexion.
    if (sock.state === 'ready' && prev !== 'off') sendStatus('invisible');
    setTimeout(() => closeSocket(false), 800);
  } else if (!sock.ws) startSocket();
  else applyStatus();
  return accountInfo();
}

function sendStatus(status) {
  try {
    sock.ws?.send(JSON.stringify({ route: '@wfm|cmd/status/set', payload: { status } }));
    sock.sent = status;
  } catch {}
}

function applyStatus() {
  const want = wantedStatus();
  if (!want || sock.state !== 'ready' || sock.sent === want) return;
  sendStatus(want);
}

function startSocket() {
  clearTimeout(sock.timer);
  if (!session.token || sock.ws || wantedStatus() == null) return;
  if (typeof WebSocket === 'undefined') {
    sock.error = 'WebSocket indisponible';
    return;
  }
  let ws;
  try {
    // En-têtes acceptés par le WebSocket de Node ; l'identification passe aussi par un message.
    ws = new WebSocket(SOCKET, { protocols: ['wfm'], headers: { Authorization: 'Bearer ' + session.token, 'User-Agent': UA } });
  } catch {
    try {
      ws = new WebSocket(SOCKET, 'wfm');
    } catch (e) {
      sock.error = e.message;
      return;
    }
  }
  sock.ws = ws;
  sock.state = 'connecting';
  sock.sent = null;
  sock.closing = false;
  ws.addEventListener('open', () => {
    try {
      ws.send(JSON.stringify({ route: '@wfm|cmd/auth/signIn', payload: { token: session.token, deviceId: deviceId() } }));
    } catch {}
  });
  ws.addEventListener('message', (ev) => {
    let m;
    try {
      m = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString('utf8'));
    } catch {
      return;
    }
    const route = String(m.route || '');
    if (/auth\/signIn/i.test(route)) {
      if (m.payload?.error || /:error|:fail/i.test(route)) {
        sock.state = 'error';
        sock.error = 'identification refusée';
        return;
      }
      sock.state = 'ready';
      sock.error = null;
      sock.retry = 0;
      applyStatus();
    } else if (typeof m.payload?.status === 'string' && sock.state === 'ready') {
      // Statut changé ailleurs (site ouvert dans un navigateur) : on le note sans le combattre.
      sock.sent = m.payload.status;
    }
  });
  ws.addEventListener('error', () => {
    sock.error = 'connexion impossible';
  });
  ws.addEventListener('close', () => {
    if (sock.ws === ws) sock.ws = null;
    sock.state = 'off';
    if (sock.closing || !session.token || wantedStatus() == null) return;
    sock.retry = Math.min(sock.retry + 1, 6);
    sock.timer = setTimeout(startSocket, Math.min(60000, 2000 * 2 ** sock.retry));
    sock.timer.unref?.();
  });
}

function closeSocket(sendInvisible = true) {
  clearTimeout(sock.timer);
  const ws = sock.ws;
  if (!ws) return;
  if (sendInvisible && sock.state === 'ready') sendStatus('invisible');
  sock.closing = true;
  sock.ws = null;
  sock.state = 'off';
  try {
    ws.close();
  } catch {}
}

// Statut automatique : suit le lancement et la fermeture du jeu (lus dans son journal).
let followTimer = null;
export function startWfm() {
  loadSession();
  game.on('gameExit', applyStatus);
  if (!followTimer) {
    followTimer = setInterval(() => {
      if (session.token && !sock.ws && wantedStatus() != null) startSocket();
      else applyStatus();
    }, 5000);
    followTimer.unref?.();
  }
}

// Fermeture de l'application : statut invisible avant de couper. Renvoie true si un message est
// parti (l'application de bureau attend alors un court instant avant de se fermer).
export function stopWfm() {
  const sent = sock.state === 'ready';
  closeSocket(true);
  return sent;
}
