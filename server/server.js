// Serveur local de TennoPath : sert l'interface et une petite API JSON.
// Lancement : node server/server.js  (puis ouvrir http://localhost:4377)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, USER_DIR, readJSON, writeJSON, getConfig, setConfig } from './util.js';
import { dataState, ensureData, dropsForItem, setDataLang, switchDataLang } from './data.js';
import { setLang, lang, tr } from '../public/js/i18n.js';
import { detectGame, fetchProfile, getStoredProfile, saveInventory, getStoredInventory, clearInventory } from './profile.js';
import { getPrice, cachedPrices } from './market.js';
import { startGameLog, gameState, realTime } from './gamelog.js';
import { startAutoSync, runSync, syncState, autoCfg } from './autosync.js';
import { getTodos, saveTodo, deleteTodo, reorderTodos, computeCollection, STATS } from './progress.js';
import { computeTodoList } from './goals.js';
import { startOverlay, stopOverlay, overlayStatus, overlayCfg, setOverlayCfg, overlayAction, panelText, missionTypeFR, FACTION_FR, OVERLAY_PANELS, setPlacement } from './overlay.js';
import { ensureIcons, iconFile } from './assets.js';
import { getTheme, saveTheme } from './theme.js';
import { desktop, desktopInfo, setDesktop, openDataFolder } from './desktop.js';
import * as wfm from './wfm.js';
import { startRelics, relicStatus, relicHistory, setRelicCfg, testScan, clearRelicHistory } from './relics.js';
import { startUpdates, updateStatus, updateBrief, checkUpdate, setUpdateCfg, installUpdate, ackUpdated, localNotes } from './update.js';
import { getWorldState } from './worldstate.js';
import { startRoutine, computeRoutine, getRoutineItems, saveRoutineItems, adjustRoutine, ACTIVITIES } from './routine.js';
import { listArsenals, saveArsenal, deleteArsenal, ARSENAL_MAX, ARSENAL_NAME_MAX } from './arsenals.js';

const PORT = Number(process.env.PORT) || 4377;
const PUBLIC = path.join(ROOT, 'public');
const BUILDS_FILE = path.join(USER_DIR, 'builds.json');
const R = (status, body) => ({ __r: true, status, body });

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
};

function send(res, status, body, headers = {}) {
  // Messages d'erreur dans la langue de l'interface
  if (body && typeof body === 'object' && !Buffer.isBuffer(body) && typeof body.error === 'string') body = { ...body, error: tr(body.error) };
  const isBuf = Buffer.isBuffer(body);
  const data = isBuf || typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': isBuf || typeof body === 'string' ? headers['Content-Type'] || 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(data);
}

async function readBody(req, limit = 60 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('Requête trop volumineuse'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

// Corps brut (images envoyées depuis le tableau de bord).
async function readRaw(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('trop volumineux'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// --- Images choisies par le joueur : emblème de clan, arrière-plan de l'application ------------
const CUSTOM_SLOTS = new Set(['emblem', 'background']);
// Pas de SVG : un SVG peut contenir du script, servi depuis la même origine que l'appli.
const IMG_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };
const IMG_MIME = Object.fromEntries(Object.entries(IMG_TYPES).map(([m, e]) => [e, m]));
const IMG_MAGIC = {
  png: (b) => b.subarray(0, 4).toString('latin1') === '\x89PNG',
  jpg: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  gif: (b) => b.subarray(0, 4).toString('latin1') === 'GIF8',
  webp: (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP',
};
function customFile(slot) {
  for (const ext of Object.values(IMG_TYPES)) {
    const f = path.join(USER_DIR, `custom-${slot}.${ext}`);
    if (fs.existsSync(f)) return f;
  }
  return null;
}
function removeCustom(slot) {
  for (const ext of Object.values(IMG_TYPES)) {
    try {
      fs.unlinkSync(path.join(USER_DIR, `custom-${slot}.${ext}`));
    } catch {}
  }
}
function customImages() {
  const out = {};
  for (const slot of CUSTOM_SLOTS) {
    const f = customFile(slot);
    out[slot] = f ? { v: Math.round(fs.statSync(f).mtimeMs) } : null;
  }
  return out;
}
const dashPrefs = () => ({ images: customImages() });

// Titre (honoria) en français, sans le préfixe « Honoria » ; nom anglais lisible à défaut.
function titleName(uid, titles) {
  if (!uid) return null;
  const fr = String(titles?.[uid] || '').replace(/^Honoria\s*:?\s*/i, '').trim();
  if (fr) return fr;
  const last = String(uid).split('/').pop().replace(/Title$/, '');
  return last.replace(/([a-z])([A-Z])/g, '$1 $2').trim() || null;
}

// Appel vers warframe.market : erreur renvoyée à la page avec un code HTTP adapté.
async function wrap(fn) {
  try {
    return await fn();
  } catch (e) {
    const s = e.status;
    return R(s === 400 || s === 401 || s === 403 || s === 404 || s === 409 || s === 429 ? s : 502, { error: e.message });
  }
}

async function readJsonBody(req) {
  const txt = await readBody(req);
  if (!txt) return {};
  // Retire un éventuel BOM UTF-8
  return JSON.parse(txt.replace(/^﻿/, ''));
}

function serveStatic(req, res, pathname) {
  let p = decodeURIComponent(pathname);
  if (p === '/') p = '/index.html';
  const file = path.normalize(path.join(PUBLIC, p));
  if (!file.startsWith(PUBLIC)) return send(res, 403, 'Interdit');
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      // SPA : renvoie index.html
      return fs.readFile(path.join(PUBLIC, 'index.html'), (e2, buf) => (e2 ? send(res, 404, 'Introuvable') : send(res, 200, buf, { 'Content-Type': MIME['.html'] })));
    }
    fs.readFile(file, (e, buf) => {
      if (e) return send(res, 500, 'Erreur');
      send(res, 200, buf, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    });
  });
}

const routes = {
  'GET /api/status': async () => {
    const cfg = getConfig();
    const prof = getStoredProfile();
    const inv = getStoredInventory();
    return {
      data: { status: dataState.status, progress: dataState.progress, error: dataState.error, builtAt: dataState.builtAt },
      config: { accountId: cfg.accountId, platform: cfg.platform, inventoryPath: cfg.inventoryPath, tokenConsent: !!cfg.tokenConsent },
      profile: prof ? { fetchedAt: prof.fetchedAt, accountId: prof.accountId } : null,
      inventory: inv ? { importedAt: inv.importedAt, source: inv.source } : null,
    };
  },
  'POST /api/data/refresh': async () => {
    ensureData({ force: true });
    return { ok: true };
  },
  'GET /api/bundle': async (req, res) => {
    if (dataState.status !== 'ready' || !dataState.bundleGz) return R(503, { error: 'Données en préparation', state: dataState.status });
    const etag = `"b${dataState.builtAt}"`;
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, { ETag: etag });
      res.end();
      return null;
    }
    const acceptsGz = /gzip/.test(req.headers['accept-encoding'] || '');
    if (acceptsGz) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Encoding': 'gzip', ETag: etag, 'Cache-Control': 'no-cache' });
      res.end(dataState.bundleGz);
    } else {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', ETag: etag });
      res.end(JSON.stringify(dataState.bundle));
    }
    return null;
  },
  'GET /api/drops': async (req, res, url) => {
    const item = url.searchParams.get('item') || '';
    const r = dropsForItem(item);
    if (!r) return R(503, { error: 'Données en préparation' });
    return r;
  },
  // État du monde public (marchands, sortie, Nightwave, boosters d'événement…)
  'GET /api/worldstate': async (req, res, url) => {
    try {
      return await getWorldState(url.searchParams.get('force') === '1');
    } catch (e) {
      return R(502, { error: "État du monde indisponible : " + e.message });
    }
  },
  // --- Routine (activités de chaque jour et de chaque semaine)
  'GET /api/routine': async () => {
    await getWorldState().catch(() => null);
    return { ...computeRoutine(), stored: getRoutineItems(), activities: ACTIVITIES };
  },
  'POST /api/routine': async (req) => {
    const body = await readJsonBody(req);
    saveRoutineItems(body.items);
    return { ...computeRoutine(), stored: getRoutineItems(), activities: ACTIVITIES };
  },
  'POST /api/routine/adjust': async (req) => {
    const body = await readJsonBody(req);
    adjustRoutine(String(body.id || ''), +body.delta || 0);
    return { ...computeRoutine(), stored: getRoutineItems(), activities: ACTIVITIES };
  },
  'GET /api/game/detect': async () => detectGame(),
  'GET /api/config': async () => getConfig(),
  'POST /api/config': async (req) => {
    const body = await readJsonBody(req);
    const patch = {};
    if (typeof body.accountId === 'string') {
      const id = body.accountId.trim().toLowerCase();
      if (id && !/^[a-f0-9]{24}$/.test(id)) return R(400, { error: 'Identifiant de compte invalide (24 caractères hexadécimaux).' });
      patch.accountId = id;
    }
    if (body.lang === 'fr' || body.lang === 'en') patch.lang = body.lang;
    if (typeof body.platform === 'string') patch.platform = body.platform;
    if (typeof body.inventoryPath === 'string') patch.inventoryPath = body.inventoryPath.trim();
    if (typeof body.tokenConsent === 'boolean') patch.tokenConsent = body.tokenConsent;
    if (body.manualMods && typeof body.manualMods === 'object') patch.manualMods = body.manualMods;
    // Tableau de bord : blocs affichés, dans l'ordre, avec leur taille et leurs options.
    if (body.dashboard && Array.isArray(body.dashboard.layout)) {
      const layout = [];
      for (const w of body.dashboard.layout.slice(0, 40)) {
        if (!w || typeof w.id !== 'string' || !/^[a-z0-9-]{1,30}$/.test(w.id) || layout.some((x) => x.id === w.id)) continue;
        const opts = {};
        for (const [k, v] of Object.entries(w.opts && typeof w.opts === 'object' ? w.opts : {}).slice(0, 12)) {
          if (/^[a-zA-Z0-9]{1,20}$/.test(k) && (typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.length <= 30))) opts[k] = v;
        }
        layout.push({ id: w.id, size: ['full', 'half', 'third'].includes(w.size) ? w.size : 'half', opts });
      }
      patch.dashboard = { layout };
    }
    if (body.autoSync && typeof body.autoSync === 'object') {
      const a = body.autoSync;
      const cur = autoCfg();
      patch.autoSync = {
        mission: typeof a.mission === 'boolean' ? a.mission : cur.mission,
        inventory: typeof a.inventory === 'boolean' ? a.inventory : cur.inventory,
        interval: Number.isFinite(+a.interval) ? Math.max(0, Math.min(240, Math.round(+a.interval))) : cur.interval,
      };
      if (patch.autoSync.interval > 0 && patch.autoSync.interval < 2) patch.autoSync.interval = 2;
    }
    const cfg = setConfig(patch);
    // Langue changée : textes du serveur et des overlays, menu de l'application de bureau, puis
    // noms des objets (données reconstruites ; la page se recharge et attend qu'elles soient prêtes).
    if (patch.lang && patch.lang !== lang()) {
      setLang(patch.lang);
      desktop.impl?.onLang?.(patch.lang);
      switchDataLang(patch.lang);
    }
    return cfg;
  },
  'GET /api/profile': async (req, res, url) => {
    const cfg = getConfig();
    const refresh = url.searchParams.get('refresh') === '1';
    const stored = getStoredProfile();
    if (!cfg.accountId) return stored || { none: true };
    if (!refresh && stored && stored.accountId === cfg.accountId && Date.now() - stored.fetchedAt < 30 * 60 * 1000) return stored;
    try {
      return await fetchProfile(cfg.accountId, cfg.platform);
    } catch (e) {
      if (stored) return { ...stored, warning: e.message };
      return R(502, { error: e.message });
    }
  },
  'GET /api/inventory': async () => getStoredInventory() || { none: true },
  // Méthode 2 : synchronisation complète depuis le jeu lancé (consentement explicite requis)
  'POST /api/game/sync': async () => {
    const cfg = getConfig();
    if (!cfg.tokenConsent) return R(403, { error: "Autorisez d'abord la synchronisation depuis le jeu dans Paramètres › Liaison au jeu." });
    try {
      const r = await runSync('manuelle', { manual: true });
      if (r.busy) return R(409, { error: 'Une synchronisation est déjà en cours, réessayez dans un instant.' });
      const accountId = r.accountId;
      if (accountId && accountId !== cfg.accountId) setConfig({ accountId });
      return { ok: true, accountId, reused: !!r.reused };
    } catch (e) {
      return R(502, { error: e.message });
    }
  },
  'POST /api/inventory': async (req) => {
    const body = await readJsonBody(req);
    try {
      return { ok: true, ...saveInventory(body) };
    } catch (e) {
      return R(400, { error: e.message });
    }
  },
  'DELETE /api/inventory': async () => {
    clearInventory();
    return { ok: true };
  },
  'POST /api/market/prices': async (req) => {
    const body = await readJsonBody(req);
    const slugs = [...new Set((body.slugs || []).filter((s) => typeof s === 'string'))].slice(0, 30);
    const out = {};
    for (const s of slugs) {
      try {
        out[s] = await getPrice(s, { force: !!body.force });
      } catch (e) {
        out[s] = { slug: s, error: e.message };
      }
    }
    return out;
  },
  'POST /api/market/cached': async (req) => {
    const body = await readJsonBody(req);
    return cachedPrices(body.slugs || []);
  },
  // --- Page Marché : catalogue, annonces d'un objet, compte warframe.market
  'GET /api/market/catalog': async () => wrap(() => wfm.marketCatalog()),
  'GET /api/market/orders': async (req, res, url) => wrap(() => wfm.itemOrders(url.searchParams.get('slug') || '', { force: url.searchParams.get('force') === '1' })),
  'GET /api/market/stats': async (req, res, url) => wrap(() => wfm.itemStats(url.searchParams.get('slug') || '', { force: url.searchParams.get('force') === '1' })),
  'GET /api/market/account': async (req, res, url) => wrap(() => (url.searchParams.get('refresh') === '1' ? wfm.me() : wfm.accountInfo())),
  'POST /api/market/login': async (req) => {
    const body = await readJsonBody(req);
    return wrap(() => wfm.login(body.email, body.password));
  },
  'POST /api/market/logout': async () => wrap(() => wfm.logout()),
  'POST /api/market/status': async (req) => {
    const body = await readJsonBody(req);
    return wrap(() => wfm.setStatusMode(body.mode));
  },
  'GET /api/market/my-orders': async () => wrap(() => wfm.myOrders()),
  'POST /api/market/order': async (req) => {
    const body = await readJsonBody(req);
    return wrap(() => wfm.createOrder(body));
  },
  'PATCH /api/market/order': async (req, res, url) => {
    const body = await readJsonBody(req);
    return wrap(() => wfm.updateOrder(url.searchParams.get('id'), body));
  },
  'DELETE /api/market/order': async (req, res, url) => wrap(() => wfm.deleteOrder(url.searchParams.get('id'))),
  'POST /api/market/order/close': async (req, res, url) => {
    const body = await readJsonBody(req);
    return wrap(() => wfm.closeOrder(url.searchParams.get('id'), body.quantity));
  },
  // --- Profil : quêtes et cosmétiques (équipements et planètes : calculés dans le navigateur)
  'GET /api/collection': async () => {
    if (!dataState.catalog) return R(503, { error: 'Données en préparation' });
    return computeCollection(getStoredInventory()?.data || null, dataState.catalog);
  },
  // --- Liste à faire
  'GET /api/todos': async () => {
    const inv = getStoredInventory();
    return { todos: computeTodoList(getTodos(), inv?.data || null, getStoredProfile(), dataState.bundle), focus: overlayCfg().focus || null, inventoryAt: inv?.importedAt || null, stats: Object.fromEntries(Object.entries(STATS).map(([k, v]) => [k, v.name])) };
  },
  'POST /api/todos': async (req) => saveTodo(await readJsonBody(req)),
  'DELETE /api/todos': async (req, res, url) => {
    deleteTodo(url.searchParams.get('id'));
    return { ok: true };
  },
  'POST /api/todos/reorder': async (req) => {
    const body = await readJsonBody(req);
    reorderTodos(Array.isArray(body.ids) ? body.ids.filter((x) => typeof x === 'string') : []);
    return { ok: true };
  },
  // --- Suivi en direct : jeu, mission, synchronisation automatique, overlays
  'GET /api/live': async () => {
    const m = gameState.mission;
    const l = gameState.lastMission;
    const node = (id) => dataState.bundle?.nodes.find((n) => n.id === id) || null;
    const summary = (x) => x && {
      title: x.title || node(x.node)?.name || x.node, node: x.node, type: missionTypeFR(x.type), faction: FACTION_FR[x.faction] || x.faction,
      minLvl: x.minLvl, maxLvl: x.maxLvl, rewards: x.rewards, startedAt: realTime(x.startT),
      endedAt: x.endT != null ? realTime(x.endT) : null, success: x.success, credits: x.credits, gains: x.gains || null,
    };
    return {
      game: { running: gameState.running, player: gameState.player, lastReadAt: gameState.lastReadAt, missions: gameState.missionsThisSession },
      mission: m && !m.saved ? summary(m) : null,
      lastMission: summary(l),
      sync: { ...syncState, auto: autoCfg() },
      overlay: overlayStatus(),
      inventoryAt: getStoredInventory()?.importedAt || null,
      update: updateBrief(),
    };
  },
  // --- Suivi des reliques (écran des récompenses, historique)
  'GET /api/relics': async () => ({ ...relicStatus(), history: relicHistory(80) }),
  'POST /api/relics/config': async (req) => {
    const body = await readJsonBody(req);
    try {
      return setRelicCfg(body);
    } catch (e) {
      return R(e.status || 400, { error: e.message });
    }
  },
  'DELETE /api/relics/history': async () => {
    clearRelicHistory();
    return { ok: true };
  },
  // Lecture d'essai sur une capture d'écran (PNG ou JPEG) choisie par le joueur
  'POST /api/relics/test': async (req, res) => {
    const ext = { 'image/png': 'png', 'image/jpeg': 'jpg' }[String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase()];
    if (!ext) return R(415, { error: 'Choisissez une capture d\'écran PNG ou JPEG.' });
    const MAX = 40 * 1024 * 1024;
    if (+req.headers['content-length'] > MAX) {
      res.setHeader('Connection', 'close');
      req.resume();
      return R(413, { error: 'Image trop lourde (40 Mo maximum).' });
    }
    let buf;
    try {
      buf = await readRaw(req, MAX);
    } catch {
      return R(413, { error: 'Image trop lourde (40 Mo maximum).' });
    }
    if (!buf.length || !IMG_MAGIC[ext](buf)) return R(400, { error: "Ce fichier n'est pas une image valide." });
    try {
      return await testScan(buf, ext);
    } catch (e) {
      return R(500, { error: e.message });
    }
  },
  'POST /api/overlay/start': async () => {
    try {
      return startOverlay(PORT);
    } catch (e) {
      return R(500, { error: e.message });
    }
  },
  'POST /api/overlay/stop': async () => stopOverlay(),
  'GET /api/overlay/status': async () => overlayStatus(),
  // Placement des panneaux depuis la page Overlays : affichés quelques minutes même sans le jeu.
  'POST /api/overlay/placement': async (req) => setPlacement(!!(await readJsonBody(req)).on),
  'POST /api/overlay/config': async (req) => {
    setOverlayCfg(await readJsonBody(req));
    return overlayStatus();
  },
  // Appelés par les fenêtres d'overlay
  'GET /api/overlay/panel': async (req, res, url) => {
    send(res, 200, panelText(url.searchParams.get('name')), { 'Content-Type': 'text/plain; charset=utf-8' });
    return null;
  },
  'POST /api/overlay/pos': async (req, res, url) => {
    const p = url.searchParams.get('panel');
    const x = +url.searchParams.get('x');
    const y = +url.searchParams.get('y');
    if (OVERLAY_PANELS.includes(p) && Number.isFinite(x) && Number.isFinite(y)) setOverlayCfg({ [p]: { x, y } });
    return { ok: true };
  },
  'POST /api/overlay/action': async (req, res, url) => {
    overlayAction(url.searchParams.get('what'));
    return { ok: true };
  },
  // --- Tableau de bord
  'GET /api/icon': async (req, res, url) => {
    const f = await iconFile(String(url.searchParams.get('n') || ''));
    if (!f) return R(404, { error: 'Icône indisponible' });
    send(res, 200, fs.readFileSync(f), { 'Content-Type': 'image/png', 'Cache-Control': 'max-age=604800' });
    return null;
  },
  // Glyphe et titre équipés (le profil public, rafraîchi plus souvent, fait foi pour le titre).
  'GET /api/identity': async () => {
    const cat = dataState.catalog;
    if (!cat) return R(503, { error: 'Données en préparation' });
    const invRec = getStoredInventory();
    const profRec = getStoredProfile();
    const inv = invRec?.data || null;
    const prof = profRec?.data?.Results?.[0] || null;
    const profNewer = (profRec?.fetchedAt || 0) >= (invRec?.importedAt || 0);
    const titleId = (profNewer ? prof?.TitleType || inv?.TitleType : inv?.TitleType || prof?.TitleType) || null;
    const glyphId = inv?.ActiveAvatarImageType || null;
    const g = glyphId ? cat.glyphs?.[glyphId] : null;
    return {
      glyph: glyphId ? { id: glyphId, img: g?.img || null, name: g?.name || null } : null,
      title: titleName(titleId, cat.titles),
      titleId,
    };
  },
  'GET /api/dashboard': async () => dashPrefs(),
  'GET /api/theme': async () => ({ theme: getTheme(), images: customImages() }),
  'GET /api/desktop': async () => desktopInfo(),
  'POST /api/desktop': async (req) => setDesktop(await readJsonBody(req)),
  'POST /api/desktop/open-data': async () => openDataFolder(),
  // --- Mises à jour de l'application (versions publiées sur GitHub)
  'GET /api/update': async () => updateStatus(),
  'GET /api/update/notes': async () => ({ current: updateStatus().current, versions: localNotes() }),
  'POST /api/update/check': async () => checkUpdate(),
  'POST /api/update/config': async (req) => setUpdateCfg(await readJsonBody(req)),
  'POST /api/update/install': async () => {
    try {
      return installUpdate();
    } catch (e) {
      return R(409, { error: e.message });
    }
  },
  'POST /api/update/ack': async () => ackUpdated(),
  'POST /api/theme': async (req) => ({ theme: saveTheme(await readJsonBody(req)), images: customImages() }),
  'GET /api/custom-image': async (req, res, url) => {
    const slot = url.searchParams.get('slot');
    const f = CUSTOM_SLOTS.has(slot) ? customFile(slot) : null;
    if (!f) return R(404, { error: 'Aucune image' });
    send(res, 200, fs.readFileSync(f), { 'Content-Type': IMG_MIME[path.extname(f).slice(1)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    return null;
  },
  'PUT /api/custom-image': async (req, res, url) => {
    const slot = url.searchParams.get('slot');
    if (!CUSTOM_SLOTS.has(slot)) return R(400, { error: 'Emplacement inconnu' });
    const ext = IMG_TYPES[String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase()];
    if (!ext) return R(415, { error: 'Format non pris en charge : choisissez une image PNG, JPEG, GIF ou WebP.' });
    const MAX = 30 * 1024 * 1024;
    const tooBig = R(413, { error: 'Image trop lourde (30 Mo maximum).' });
    // Taille annoncée : refus immédiat, avant de recevoir le fichier.
    if (+req.headers['content-length'] > MAX) {
      res.setHeader('Connection', 'close');
      req.resume();
      return tooBig;
    }
    let buf;
    try {
      buf = await readRaw(req, MAX);
    } catch {
      return tooBig;
    }
    if (!buf.length || !IMG_MAGIC[ext](buf)) return R(400, { error: "Ce fichier n'est pas une image valide." });
    removeCustom(slot);
    fs.writeFileSync(path.join(USER_DIR, `custom-${slot}.${ext}`), buf);
    return dashPrefs();
  },
  'DELETE /api/custom-image': async (req, res, url) => {
    const slot = url.searchParams.get('slot');
    if (CUSTOM_SLOTS.has(slot)) removeCustom(slot);
    return dashPrefs();
  },
  'GET /api/builds': async () => readJSON(BUILDS_FILE, []),
  'POST /api/builds': async (req) => {
    const b = await readJsonBody(req);
    const list = readJSON(BUILDS_FILE, []);
    if (!b.id) b.id = 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    b.savedAt = Date.now();
    const i = list.findIndex((x) => x.id === b.id);
    if (i >= 0) list[i] = b;
    else list.push(b);
    writeJSON(BUILDS_FILE, list);
    return b;
  },
  'DELETE /api/builds': async (req, res, url) => {
    const id = url.searchParams.get('id');
    const list = readJSON(BUILDS_FILE, []).filter((x) => x.id !== id);
    writeJSON(BUILDS_FILE, list);
    return { ok: true };
  },
  // --- Simulation d'arsenal (arsenaux du joueur ; préréglages du jeu lus dans l'inventaire)
  'GET /api/arsenals': async () => ({ arsenals: listArsenals(), max: ARSENAL_MAX, nameMax: ARSENAL_NAME_MAX }),
  'POST /api/arsenals': async (req) => {
    try {
      return saveArsenal(await readJsonBody(req));
    } catch (e) {
      return R(e.status || 500, { error: e.message });
    }
  },
  'DELETE /api/arsenals': async (req, res, url) => deleteArsenal(url.searchParams.get('id')),
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  // Protection simple : l'API n'accepte que les requêtes venant de la page locale.
  if (url.pathname.startsWith('/api/')) {
    const origin = req.headers.origin;
    if (origin && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return send(res, 403, { error: 'Origine refusée' });
    const handler = routes[`${req.method} ${url.pathname}`];
    if (!handler) return send(res, 404, { error: 'Route inconnue' });
    try {
      const out = await handler(req, res, url);
      if (out === null) return;
      if (out && out.__r) return send(res, out.status, out.body);
      return send(res, 200, out);
    } catch (e) {
      console.error(e);
      return send(res, 500, { error: e.message });
    }
  }
  serveStatic(req, res, url.pathname);
});

// Prêt à répondre (attendu par l'application de bureau avant d'ouvrir sa fenêtre).
export const serverReady = new Promise((resolve, reject) => {
  server.once('listening', () => resolve(PORT));
  server.once('error', reject);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`\n  TennoPath prêt : http://localhost:${PORT}\n`);
  console.log('  (Ctrl+C pour arrêter)\n');
});

// Filet de sécurité : une erreur imprévue (fichier verrouillé, réseau…) est journalisée sans
// arrêter le serveur, sinon toutes les pages afficheraient « serveur injoignable ».
process.on('uncaughtException', (e) => console.error('[erreur inattendue]', e));
process.on('unhandledRejection', (e) => console.error('[erreur inattendue]', e));

// Langue de l'interface et des noms d'objets
setLang(getConfig().lang);
setDataLang(getConfig().lang);
ensureData();
setTimeout(() => ensureIcons().catch(() => {}), 4000);
startRoutine(); // avant la lecture du journal : les missions déjà jouées sont notées
startGameLog();
startAutoSync();
wfm.startWfm();
startRelics();
startUpdates();
