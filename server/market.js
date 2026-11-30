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

let chain = Promise.resolve();
let lastCall = 0;
function throttled(fn) {
  const run = chain.then(async () => {
    const wait = Math.max(0, lastCall + 360 - Date.now());
    if (wait) await sleep(wait);
    lastCall = Date.now();
    return fn();
  });
  chain = run.catch(() => {});
  return run;
}

function summarize(slug, data) {
  const map = (o) => ({ p: o.platinum, q: o.quantity, rank: o.rank ?? null, sub: o.subtype ?? null, st: o.user?.status, user: o.user?.ingameName });
  const sell = (data?.sell || []).map(map);
  const buy = (data?.buy || []).map(map);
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
  return average30(json.payload);
}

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
  if (res.status === 404) return { slug, t: Date.now(), missing: true };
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
  if (!o || force || Date.now() - o.t >= TTL_MS) {
    o = await throttled(() => fetchOrders(key));
    cache.set(key, o);
    persist();
  }
  if (!o.missing) {
    const s = cache.get('stats:' + slug);
    if (!s || force || Date.now() - s.t >= STATS_TTL_MS) {
      try {
        const st = await throttled(() => fetchStats(slug));
        cache.set('stats:' + slug, { t: Date.now(), ...st });
        persist();
      } catch (e) {
        console.warn(`[marché] moyenne 30 j indisponible pour ${slug} : ${e.message}`);
      }
    }
  }
  return merged(key);
}

export function cachedPrices(slugs) {
  const out = {};
  for (const s of slugs) {
    if (!parseKey(s)) continue;
    const c = merged(s);
    if (c) out[s] = c;
  }
  return out;
}
