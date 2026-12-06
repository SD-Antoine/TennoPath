// Prix warframe.market, avec file d'attente limitée à ~3 requêtes/s et cache.
//  - prix actuel le plus bas : ordres de vente des joueurs en ligne (API v2, /orders/item/{slug}/top)
//  - prix moyen de vente sur 30 jours : transactions conclues (API v1, /items/{slug}/statistics)
import path from 'node:path';
import { DATA_DIR, readJSON, writeJSON, fetchWithTimeout, sleep } from './util.js';

const CACHE_FILE = path.join(DATA_DIR, 'market-cache.json');
const TTL_MS = 60 * 60 * 1000; // ordres : 1 h
const STATS_TTL_MS = 12 * 60 * 60 * 1000; // moyenne 30 jours : 12 h
const cache = new Map(Object.entries(readJSON(CACHE_FILE, {})));
let saveTimer = null;

function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => writeJSON(CACHE_FILE, Object.fromEntries(cache)), 2000);
}

// File d'attente commune à tous les appels à warframe.market (~3 requêtes/s au maximum).
// urgent : passe devant (actions de la page Marché, pendant un long chargement de prix).
const queue = [];
let pumping = false;
let lastCall = 0;
export function throttled(fn, { urgent = false } = {}) {
  return new Promise((resolve, reject) => {
    const job = { fn, resolve, reject };
    if (urgent) queue.unshift(job);
    else queue.push(job);
    pump();
  });
}
async function pump() {
  if (pumping) return;
  pumping = true;
  while (queue.length) {
    const wait = Math.max(0, lastCall + 360 - Date.now());
    if (wait) await sleep(wait);
    const job = queue.shift();
    lastCall = Date.now();
    try {
      job.resolve(await job.fn());
    } catch (e) {
      job.reject(e);
    }
  }
  pumping = false;
}

// Une annonce peut porter sur un lot : perTrade objets par échange, platinum pour tout le lot.
// Les prix comparés et affichés sont des prix unitaires (au centième).
export const unitPrice = (o) => Math.round((o.platinum / Math.max(1, o.perTrade || 1)) * 100) / 100;
const CACHE_V = 2; // version des entrées du cache (2 : prix unitaires)
const stale = (o, ttl) => !o || o.v !== CACHE_V || Date.now() - o.t >= ttl;

function summarize(slug, data) {
  const map = (o) => ({ p: unitPrice(o), lot: o.perTrade > 1 ? o.perTrade : null, q: o.quantity, rank: o.rank ?? null, sub: o.subtype ?? null, st: o.user?.status, user: o.user?.ingameName });
  const sell = (data?.sell || []).map(map).sort((a, b) => a.p - b.p);
  const buy = (data?.buy || []).map(map).sort((a, b) => b.p - a.p);
  const byRank = {};
  const bySub = {};
  for (const o of sell) {
    const k = o.rank == null ? 'any' : String(o.rank);
    if (byRank[k] == null || o.p < byRank[k]) byRank[k] = o.p;
    if (o.sub && (bySub[o.sub] == null || o.p < bySub[o.sub])) bySub[o.sub] = o.p;
  }
  const prices = sell.map((o) => o.p);
  return {
    slug,
    v: CACHE_V,
    t: Date.now(),
    minSell: prices.length ? Math.min(...prices) : null,
    maxBuy: buy.length ? Math.max(...buy.map((o) => o.p)) : null,
    byRank,
    bySub,
    sell: sell.slice(0, 5),
    buy: buy.slice(0, 3),
  };
}

// Moyenne pondérée par le volume des ventes conclues sur les 30 derniers jours,
// séparée par rang (mods, arcanes) ou par raffinement (reliques).
export function average30(stats, now = Date.now()) {
  const days = stats?.statistics_closed?.['90days'] || [];
  const since = now - 30 * 24 * 3600 * 1000;
  const acc = {};
  for (const d of days) {
    const t = Date.parse(d.datetime);
    if (!(t >= since) || !d.volume) continue;
    const k = d.subtype ? d.subtype : d.mod_rank != null ? String(d.mod_rank) : 'any';
    const a = (acc[k] = acc[k] || { sum: 0, vol: 0 });
    a.sum += (d.avg_price ?? d.median ?? 0) * d.volume;
    a.vol += d.volume;
  }
  const avg = {};
  const vol = {};
  for (const [k, a] of Object.entries(acc)) {
    avg[k] = Math.round((a.sum / a.vol) * 10) / 10;
    vol[k] = a.vol;
  }
  return { avg30: avg, vol30: vol };
}

async function fetchStats(slug) {
  const res = await fetchWithTimeout(`https://api.warframe.market/v1/items/${slug}/statistics`, {
    headers: { Accept: 'application/json', Platform: 'pc', Language: 'en' },
  }, 20000);
  if (res.status === 404) return { avg30: {}, vol30: {} };
  if (!res.ok) throw new Error(`statistiques HTTP ${res.status}`);
  const json = await res.json();
  return { ...average30(json.payload), series: dailySeries(json.payload) };
}

// Ventes conclues jour par jour sur 90 jours (graphique de la page Marché), par rang ou raffinement.
export function dailySeries(stats) {
  const out = {};
  for (const d of stats?.statistics_closed?.['90days'] || []) {
    const k = d.subtype ? d.subtype : d.mod_rank != null ? String(d.mod_rank) : 'any';
    (out[k] = out[k] || []).push({ d: String(d.datetime).slice(0, 10), avg: d.avg_price ?? d.median ?? null, med: d.median ?? null, min: d.min_price ?? null, max: d.max_price ?? null, vol: d.volume || 0 });
  }
  return out;
}

const series = new Map(); // séries de 90 jours : en mémoire seulement (le fichier de cache reste léger)

// Clé de prix : "slug", "slug@r10" (rang exact) ou "slug@radiant" (raffinement d'une relique).
export function parseKey(key) {
  const m = String(key).match(/^([a-z0-9_&-]+)(?:@(r\d{1,2}|intact|exceptional|flawless|radiant))?$/i);
  if (!m) return null;
  const v = m[2] || null;
  return { slug: m[1].toLowerCase(), variant: v, query: !v ? '' : /^r\d+$/i.test(v) ? `?rank=${v.slice(1)}` : `?subtype=${v.toLowerCase()}` };
}

async function fetchOrders(key) {
  const { slug, query } = parseKey(key);
  const res = await fetchWithTimeout(`https://api.warframe.market/v2/orders/item/${slug}/top${query}`, {
    headers: { Accept: 'application/json', Platform: 'pc', Language: 'en', Crossplay: 'true' },
  }, 20000);
  if (res.status === 404) return { slug, v: CACHE_V, t: Date.now(), missing: true };
  if (!res.ok) throw new Error(`warframe.market HTTP ${res.status}`);
  const json = await res.json();
  return summarize(slug, json.data);
}

function merged(key) {
  const o = cache.get(key);
  if (!o) return null;
  const s = cache.get('stats:' + parseKey(key).slug);
  return s ? { ...o, avg30: s.avg30, vol30: s.vol30, statsT: s.t } : o;
}

export async function getPrice(key, { force = false } = {}) {
  const k = parseKey(key);
  if (!k) throw new Error('clé de prix invalide');
  const slug = k.slug;
  let o = cache.get(key);
  if (force || stale(o, TTL_MS)) {
    o = await throttled(() => fetchOrders(key));
    cache.set(key, o);
    persist();
  }
  if (!o.missing) {
    const s = cache.get('stats:' + slug);
    if (!s || force || Date.now() - s.t >= STATS_TTL_MS) {
      try {
        const { series: ser, ...st } = await throttled(() => fetchStats(slug));
        cache.set('stats:' + slug, { t: Date.now(), ...st });
        series.set(slug, { t: Date.now(), ser });
        persist();
      } catch (e) {
        console.warn(`[marché] moyenne 30 j indisponible pour ${slug} : ${e.message}`);
      }
    }
  }
  return merged(key);
}

// Moyenne et volume des ventes sur 30 jours d'un objet (page Marché), avec le même cache.
export async function getStats(slug, { force = false } = {}) {
  const key = 'stats:' + slug;
  const s = cache.get(key);
  const ser = series.get(slug);
  if (s && ser && !force && Date.now() - ser.t < STATS_TTL_MS) return { ...s, series: ser.ser };
  const { series: fresh, ...st } = await throttled(() => fetchStats(slug), { urgent: true });
  const out = { t: Date.now(), ...st };
  cache.set(key, out);
  series.set(slug, { t: out.t, ser: fresh || {} });
  persist();
  return { ...out, series: fresh || {} };
}

// Prix rapide (écran des reliques, quelques secondes pour choisir) : ordres de vente seulement,
// en priorité dans la file ; la moyenne sur 30 jours est ajoutée si elle est déjà en cache.
export async function quickPrice(slug) {
  if (!parseKey(slug)) return null;
  let o = cache.get(slug);
  if (stale(o, TTL_MS)) {
    o = await throttled(() => fetchOrders(slug), { urgent: true });
    cache.set(slug, o);
    persist();
  }
  return merged(slug);
}

export function cachedPrices(slugs) {
  const out = {};
  for (const s of slugs) {
    if (!parseKey(s)) continue;
    const c = merged(s);
    if (c && c.v === CACHE_V) out[s] = c; // anciennes entrées (prix des lots) : relues à la demande
  }
  return out;
}
