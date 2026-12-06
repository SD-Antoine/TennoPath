// Suivi des reliques (fissures du Néant), trois modes au choix du joueur :
//  - « lecture d'écran » (ocr) : à l'ouverture de l'écran des récompenses (détectée dans le journal
//    du jeu), capture de la seule zone des récompenses de la fenêtre de Warframe et lecture du texte
//    par la reconnaissance de texte de Windows, sur ce PC (server/native/WfRelicScan.cs). Les objets
//    de l'escouade s'affichent avec leur valeur (platine warframe.market, ducats) sur l'overlay
//    « Reliques ». Aucune image n'est enregistrée ni envoyée. Activé après un avertissement.
//  - « sans lecture d'écran » (inventory) : objets obtenus et reliques ouvertes déduits de
//    l'inventaire synchronisé en fin de mission (synchronisation automatique).
//  - désactivé (off).
// Dans les deux premiers modes, le journal du jeu donne aussi les reliques de l'escouade et l'objet
// tiré par la relique du joueur, affiché aussitôt avec sa valeur.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { CACHE_DIR, USER_DIR, readJSON, writeJSON, getConfig, setConfig } from './util.js';
import { game, gameState, displayMode } from './gamelog.js';
import { autoCfg } from './autosync.js';
import { dataState } from './data.js';
import { ensureNative } from './native.js';
import { quickPrice } from './market.js';
import { getStoredInventory } from './profile.js';
import { lang, locale } from '../public/js/i18n.js';

export const RELIC_MODES = ['ocr', 'inventory', 'off'];
const HISTORY_FILE = path.join(USER_DIR, 'relic-history.json');
const MAX_HISTORY = 400;
const ACTIVE_MS = 15 * 60 * 1000; // l'overlay « Reliques » reste affiché 15 min après un écran

// --- Réglages ------------------------------------------------------------------------------------
// Tant que le joueur n'a pas choisi, le mode sans lecture d'écran s'applique (aucun avertissement
// nécessaire) ; la lecture d'écran n'est active qu'une fois l'avertissement accepté.
export function relicCfg() {
  const c = getConfig().relics || {};
  const chosen = RELIC_MODES.includes(c.mode) ? c.mode : null;
  const ack = !!c.ocrAck;
  return {
    mode: chosen === 'ocr' && !ack ? 'inventory' : chosen || 'inventory',
    chosen,
    ocrAck: ack,
    sort: c.sort === 'ducats' ? 'ducats' : 'plat',
  };
}

export function setRelicCfg(patch = {}) {
  const c = { ...(getConfig().relics || {}) };
  if (patch.ack === true) c.ocrAck = true;
  if (RELIC_MODES.includes(patch.mode)) {
    if (patch.mode === 'ocr' && !c.ocrAck) throw Object.assign(new Error("Acceptez d'abord l'avertissement de la lecture d'écran."), { status: 409 });
    c.mode = patch.mode;
  }
  if (patch.sort === 'plat' || patch.sort === 'ducats') c.sort = patch.sort;
  setConfig({ relics: c });
  return relicStatus();
}

// --- Historique ----------------------------------------------------------------------------------
// relicUids : reliques de l'escouade pour l'écran en cours ; ownAcc : compte dont le journal a donné
// l'objet (quand celui du joueur n'est pas connu) ; partial : première lecture incomplète.
export const relicState = { screen: null, lastScreenAt: null, scanning: false, timer: null, relicUids: [], ownAcc: null, partial: null };
let history = null;
const loadHistory = () => (history ??= (readJSON(HISTORY_FILE, null)?.rounds || []).slice(-MAX_HISTORY));
let saveTimer = null;
function saveHistory() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => writeJSON(HISTORY_FILE, { rounds: loadHistory().slice(-MAX_HISTORY) }), 800);
}
export function clearRelicHistory() {
  history = [];
  relicState.screen = null;
  saveHistory();
}

// --- Objets possibles : récompenses des reliques, noms anglais et français -------------------------
// Noms français des récompenses absentes de warframe.market (non échangeables).
const FR_EXTRA = {
  'Forma Blueprint': 'Forma (Schéma)',
  '2X Forma Blueprint': '2 X Forma (Schéma)',
  'Exilus Weapon Adapter Blueprint': 'Adaptateur Exilus pour Arme (Schéma)',
  'Riven Sliver': 'Brisure Riven',
  'Ayatan Amber Star': 'Étoile Ayatan Ambre',
  '1200X Kuva': '1200 X Kuva',
};
// Mots trop courants pour reconnaître un objet à eux seuls.
const GENERIC = new Set(['prime', 'blueprint', 'schema', 'de', 'la', 'le', 'pour', 'set', 'du', 'des']);

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const tokens = (s) => norm(s).split(' ').filter((t) => t.length > 1 || /\d/.test(t));

let CAND = null;
let candAt = null;
let RELICS = new Map(); // relique (identifiant du jeu) → { en : nom anglais, rewards : noms anglais des objets }
let BY_UID = new Map();
function candidates() {
  if (CAND && candAt === dataState.builtAt) return CAND;
  const relics = readJSON(path.join(CACHE_DIR, 'Relics.json'), []);
  const wfm = readJSON(path.join(CACHE_DIR, 'wfmItemsI18n.json'), {});
  const bySlug = new Map((wfm?.data || []).map((i) => [i.slug, i]));
  const map = new Map();
  RELICS = new Map();
  for (const r of Array.isArray(relics) ? relics : []) {
    const names = (r.rewards || []).map((w) => w.item?.name).filter(Boolean);
    if (r.uniqueName) RELICS.set(r.uniqueName, { en: String(r.name || '').replace(/ (Intact|Exceptional|Flawless|Radiant)$/, ' Relic'), rewards: names });
    for (const w of r.rewards || []) {
      const en = w.item?.name;
      if (!en || map.has(en)) continue;
      const slug = w.item.warframeMarket?.urlName || null;
      const wi = slug ? bySlug.get(slug) : null;
      map.set(en, {
        en,
        fr: wi?.i18n?.fr?.name || FR_EXTRA[en] || null,
        uid: w.item.uniqueName || null,
        slug: wi ? slug : null,
        ducats: wi?.ducats ?? null,
        vaulted: wi?.vaulted ?? null,
        rarity: w.rarity || null,
      });
    }
  }
  CAND = [...map.values()].map((c) => {
    const keys = [c.en, c.fr].filter(Boolean).map((n) => {
      const t = tokens(n);
      return { t, key: t.filter((x) => !GENERIC.has(x) && x.length >= 3) };
    });
    return { ...c, keys };
  });
  BY_UID = new Map(CAND.filter((c) => c.uid).map((c) => [c.uid, c]));
  candAt = dataState.builtAt;
  return CAND;
}

// Objets que peuvent donner les reliques de l'escouade (repérées dans le journal du jeu), plus
// quelques objets déjà connus (celui de la relique du joueur).
function squadCandidates(relicUids, extraUids = []) {
  const all = candidates();
  const names = new Set();
  for (const u of relicUids || []) for (const n of RELICS.get(u)?.rewards || []) names.add(n);
  const list = all.filter((c) => names.has(c.en) || (c.uid && extraUids.includes(c.uid)));
  return list.length ? list : null;
}

// --- Correspondance entre le texte lu et les noms d'objets ------------------------------------------
function lev(a, b) {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (!m || !n) return m || n;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
const sim = (a, b) => (a === b ? 1 : Math.max(0, 1 - lev(a, b) / Math.max(a.length, b.length)));

// R : part du nom de l'objet retrouvée dans le texte ; P : part du texte expliquée par ce nom.
// Score : moyenne harmonique des deux (un nom plus court mais entièrement présent ne l'emporte
// pas sur le nom complet quand tout le texte est lu).
function score(ocr, cand) {
  let mc = 0;
  let lc = 0;
  const used = new Array(ocr.length).fill(0);
  for (const c of cand) {
    let best = 0;
    let at = [];
    for (let i = 0; i < ocr.length; i++) {
      const v = sim(c, ocr[i]);
      if (v > best) [best, at] = [v, [i]];
    }
    // mot coupé en deux par la lecture (« SYS TEMES »)
    for (let i = 0; i + 1 < ocr.length; i++) {
      const v = sim(c, ocr[i] + ocr[i + 1]);
      if (v > best) [best, at] = [v, [i, i + 1]];
    }
    if (best < 0.6) best = 0;
    mc += c.length * best;
    lc += c.length;
    for (const i of at) used[i] = Math.max(used[i], best);
  }
  let mt = 0;
  let lt = 0;
  ocr.forEach((t, i) => {
    mt += t.length * used[i];
    lt += t.length;
  });
  const r = lc ? mc / lc : 0;
  const p = lt ? mt / lt : 0;
  return { f: r + p ? (2 * r * p) / (r + p) : 0, r, p, mt };
}

function bestFor(ocr, list) {
  const keyOk = (k) => !k.key.length || k.key.some((x) => ocr.some((o) => o.length >= 3 && sim(x, o) >= 0.7));
  let best = null;
  for (const c of list) {
    for (const k of c.keys) {
      if (!keyOk(k)) continue;
      const s = score(ocr, k.t);
      if (s.r < 0.75) continue;
      if (!best || s.f > best.s.f + 0.001 || (Math.abs(s.f - best.s.f) <= 0.001 && s.mt > best.s.mt)) best = { c, s };
    }
  }
  return best;
}

// Mots lus → morceaux de ligne (une ligne de la lecture peut couvrir deux cartes), puis colonnes
// (une par joueur), repérées par leur centre en pixels de référence 1920×1080.
function columnsOf(scan) {
  const [zx, zy] = scan.zone;
  const [W, H] = scan.client;
  const s = scan.s || 1;
  const segs = [];
  for (const line of scan.lines || []) {
    let cur = null;
    for (const [t, x, y, w, h] of line.w || []) {
      if (!cur || x - cur.x1 > Math.max(18 * s, h * 1.6)) {
        cur = { words: [], x0: x, x1: x + w, y0: y, y1: y + h };
        segs.push(cur);
      }
      cur.words.push(t);
      cur.x1 = Math.max(cur.x1, x + w);
      cur.y0 = Math.min(cur.y0, y);
      cur.y1 = Math.max(cur.y1, y + h);
    }
  }
  for (const g of segs) {
    g.cx = (zx + (g.x0 + g.x1) / 2 - W / 2) / s;
    g.cy = (zy + (g.y0 + g.y1) / 2 - H / 2) / s;
    g.tok = tokens(g.words.join(' '));
  }
  segs.sort((a, b) => a.cx - b.cx);
  const cols = [];
  for (const g of segs) {
    const last = cols[cols.length - 1];
    if (last && Math.abs(g.cx - last.cx) < 45) {
      last.segs.push(g);
      last.cx = last.segs.reduce((a, x) => a + x.cx, 0) / last.segs.length;
    } else cols.push({ cx: g.cx, segs: [g] });
  }
  for (const c of cols) c.segs.sort((a, b) => a.cy - b.cy);
  return cols;
}

// Meilleur objet d'une colonne : on essaie les suites de 1 à 3 lignes voisines (le nom tient sur
// une ou deux lignes ; le pseudo du joueur ou le titre de l'écran sont écartés ainsi).
function matchColumn(col, list) {
  let best = null;
  for (let i = 0; i < col.segs.length; i++) {
    for (let j = i; j < Math.min(col.segs.length, i + 3); j++) {
      const tok = col.segs.slice(i, j + 1).flatMap((g) => g.tok);
      if (!tok.length) continue;
      const b = bestFor(tok, list);
      if (b && (!best || b.s.f > best.s.f + 0.001 || (Math.abs(b.s.f - best.s.f) <= 0.001 && b.s.mt > best.s.mt))) {
        best = { ...b, text: col.segs.slice(i, j + 1).map((g) => g.words.join(' ')).join(' ') };
      }
    }
  }
  return best && best.s.f >= 0.72 ? best : null;
}

// prefer : objets des reliques de l'escouade. Ils l'emportent à score presque égal ; un autre objet
// nettement mieux lu reste retenu (relique d'un joueur absente du journal).
export function matchScans(scans, prefer = null) {
  const all = candidates();
  const found = [];
  for (const scan of scans) {
    for (const col of columnsOf(scan)) {
      const a = matchColumn(col, all);
      const p = prefer?.length ? matchColumn(col, prefer) : null;
      const m = p && (!a || p.s.f >= a.s.f - 0.05) ? p : a;
      if (m) found.push({ cx: col.cx, ...m });
    }
  }
  // Même colonne lue par plusieurs passes : on garde la meilleure lecture.
  found.sort((a, b) => a.cx - b.cx);
  const out = [];
  for (const f of found) {
    const last = out[out.length - 1];
    if (last && Math.abs(f.cx - last.cx) < 45) {
      if (f.s.f > last.s.f + 0.03 || (Math.abs(f.s.f - last.s.f) <= 0.03 && f.s.mt > last.s.mt)) out[out.length - 1] = f;
    } else out.push(f);
  }
  return out;
}

// --- Lecture de l'écran ------------------------------------------------------------------------------
function runScan(args) {
  return ensureNative('WfRelicScan').then((exe) => new Promise((resolve, reject) => {
    execFile(exe, args, { windowsHide: true, timeout: 20000, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
      let j = null;
      try {
        j = JSON.parse(String(stdout || '').trim());
      } catch {}
      if (j?.ok) return resolve(j);
      reject(new Error(j?.error || (err ? err.message : 'réponse illisible')));
    });
  }));
}

const ocrLang = () => (gameState.lang === 'en' || gameState.lang === 'fr' ? gameState.lang : lang());

// Deux lectures en parallèle (niveaux de gris, couleurs brutes : un mot manqué par l'une est
// souvent lu par l'autre), puis une lecture agrandie si une colonne de texte reste incertaine.
export async function scanRewards({ file = null, prefer = null } = {}) {
  if (process.platform !== 'win32') throw new Error('La lecture d\'écran nécessite Windows.');
  const base = ['--lang', ocrLang(), ...(file ? ['--file', file] : [])];
  const [a, b] = await Promise.allSettled([runScan(base), runScan([...base, '--raw'])]);
  if (a.status === 'rejected') throw a.reason;
  const scans = [a.value, ...(b.status === 'fulfilled' ? [b.value] : [])];
  let matches = matchScans(scans, prefer);
  // Colonnes de texte dans la zone des cartes (le titre de l'écran peut en former une de plus).
  const textCols = columnsOf(scans[0]).filter((c) => Math.abs(c.cx) < 520 && c.segs.some((g) => g.tok.some((t) => t.length >= 4))).length;
  const sure = matches.length && matches.every((m) => m.s.f >= 0.9) && matches.length >= Math.min(4, textCols - 1);
  if (!sure) {
    try {
      scans.push(await runScan([...base, '--zoom', '1.5']));
      matches = matchScans(scans, prefer);
    } catch {}
  }
  return { matches, scans };
}

// --- Valeurs des objets --------------------------------------------------------------------------
function ownedCounts() {
  const inv = getStoredInventory()?.data;
  const m = new Map();
  if (!inv) return null;
  for (const k of ['MiscItems', 'Recipes', 'FusionTreasures', 'RawUpgrades']) for (const e of inv[k] || []) m.set(e.ItemType, (m.get(e.ItemType) || 0) + (e.ItemCount || 1));
  return m;
}

function displayName(c) {
  if (lang() === 'fr') return c.fr || dataState.bundle?.items?.[c.uid]?.n || c.en;
  return c.en;
}

async function valueItems(list) {
  const owned = ownedCounts();
  const items = list.map((c) => ({
    name: displayName(c), en: c.en, uid: c.uid, slug: c.slug, ducats: c.ducats, vaulted: c.vaulted, rarity: c.rarity,
    owned: owned && c.uid ? owned.get(c.uid) || 0 : null, plat: null, avg30: null,
  }));
  await Promise.all(items.map(async (it) => {
    if (!it.slug) return;
    try {
      const p = await quickPrice(it.slug);
      it.plat = p?.minSell ?? null;
      it.avg30 = p?.avg30 ?? null;
    } catch {}
  }));
  markBest(items);
  return items;
}

function markBest(items) {
  const by = relicCfg().sort;
  const val = (it) => (by === 'ducats' ? [it.ducats ?? -1, it.plat ?? -1] : [it.plat ?? it.avg30 ?? -1, it.ducats ?? -1]);
  let best = null;
  for (const it of items) {
    it.best = false;
    if (!best || val(it)[0] > val(best)[0] || (val(it)[0] === val(best)[0] && val(it)[1] > val(best)[1])) best = it;
  }
  if (best && val(best)[0] >= 0) best.best = true;
}

// --- Écran des récompenses ---------------------------------------------------------------------------
const missionRef = (m) => (m ? { key: m.key || m.node || null, node: m.node || null, title: m.title || null, startT: m.startT ?? null } : null);

const REFINE = { Bronze: 'Intacte', Silver: 'Exceptionnelle', Gold: 'Impeccable', Platinum: 'Éclatante' };
const RELIC_UID = /\/Projections\//;

// Nom d'une relique (identifiant du jeu, raffinement compris) et son raffinement.
function relicInfo(uid) {
  candidates();
  const u = String(uid || '');
  const ref = u.match(/(Bronze|Silver|Gold|Platinum)$/)?.[1];
  const name = dataState.bundle?.items?.[u.replace(/(Silver|Gold|Platinum)$/, 'Bronze')]?.n || RELICS.get(u)?.en || null;
  return name ? { uid: u, name, refinement: ref ? REFINE[ref] : null } : null;
}

// Relique du joueur : celle de l'escouade qui peut donner l'objet qu'il a tiré (si une seule le peut).
function ownRelic(relicUids, c) {
  const hits = (relicUids || []).filter((u) => RELICS.get(u)?.rewards.includes(c.en));
  return hits.length === 1 ? relicInfo(hits[0]) : null;
}

const pickOf = (it) => ({ uid: it.uid, name: it.name, plat: it.plat ?? null, ducats: it.ducats ?? null, slug: it.slug || null });
const ownAccount = () => String(getConfig().accountId || '').toLowerCase() || null;

function schedule(round, ms, attempt = 1) {
  clearTimeout(relicState.timer);
  relicState.timer = setTimeout(() => readScreen(round, attempt), ms);
}

function onScreen(ev) {
  const cfg = relicCfg();
  if (cfg.mode === 'off') return;
  const relics = [...(ev.mission?.relics || [])];
  const round = {
    id: Date.now().toString(36), at: Date.now(), mission: missionRef(ev.mission), mode: cfg.mode,
    status: cfg.mode === 'ocr' ? 'scan' : 'detected', items: null, own: null, picked: null, relic: null, error: null,
    squad: relics.map(relicInfo).filter(Boolean),
  };
  Object.assign(relicState, { screen: round, lastScreenAt: Date.now(), relicUids: relics, ownAcc: null, partial: null });
  loadHistory().push(round);
  saveHistory();
  // Lecture une fois les objets de l'escouade affichés (« Got rewards »), au plus tard après 4 s.
  if (cfg.mode === 'ocr') schedule(round, 4000);
}

// Objet tiré par la relique du joueur : le journal le donne avant l'affichage des cartes.
async function onReward(ev) {
  const r = relicState.screen;
  if (!r || Date.now() - r.at > 60 * 1000) return;
  const me = ownAccount();
  if (me && ev.accountId.toLowerCase() !== me) return; // objet d'un autre joueur (journal de l'hôte)
  if (!me && relicState.ownAcc && relicState.ownAcc !== ev.accountId) {
    // Compte du joueur inconnu et plusieurs joueurs dans le journal : impossible de savoir lequel est le sien.
    relicState.ownAcc = 'ambiguous';
    r.own = null;
    for (const it of r.items || []) it.mine = false;
    saveHistory();
    return;
  }
  if (relicState.ownAcc === 'ambiguous') return;
  relicState.ownAcc = ev.accountId;
  const c = candidates() && BY_UID.get(ev.uid);
  if (!c) return;
  const [it] = await valueItems([c]);
  it.mine = true;
  r.own = it;
  r.relic ||= ownRelic(relicState.relicUids, c);
  // Lecture d'écran déjà faite sans cet objet : on l'ajoute aux objets proposés.
  if (r.items) {
    const same = r.items.find((x) => x.uid === it.uid);
    if (same) same.mine = true;
    else r.items.push({ ...it });
    markBest(r.items);
  }
  saveHistory();
}

// Objets de toute l'escouade affichés : lecture de l'écran après l'animation des cartes.
function onRewardsShown() {
  const r = relicState.screen;
  if (r && r.status === 'scan' && !relicState.scanning && Date.now() - r.at < 60 * 1000) schedule(r, 1500);
}

// Écran refermé : une lecture pas encore commencée n'a plus rien à lire (journal lu en retard).
function onClosed() {
  const r = relicState.screen;
  if (!r) return;
  r.closedAt = Date.now();
  if (r.status === 'scan' && !relicState.scanning) {
    clearTimeout(relicState.timer);
    r.status = 'missed';
    saveHistory();
  }
}

async function readScreen(round, attempt = 1) {
  if (relicState.scanning || round.status !== 'scan') return;
  relicState.scanning = true;
  try {
    const prefer = squadCandidates(relicState.relicUids, round.own?.uid ? [round.own.uid] : []);
    let { matches } = await scanRewards({ prefer });
    // Cartes encore animées ou masquées : une seconde lecture un peu plus tard (on garde la meilleure).
    const prev = relicState.partial?.round === round ? relicState.partial.matches : null;
    if (prev && prev.length > matches.length) matches = prev;
    const expected = gameState.relicPlayers?.length || 1;
    if (matches.length < expected && attempt < 2 && !round.closedAt) {
      relicState.partial = { round, matches };
      relicState.scanning = false;
      schedule(round, 1500, attempt + 1);
      return;
    }
    relicState.partial = null;
    const items = await valueItems(matches.map((m) => m.c));
    if (round.own && !items.some((x) => x.uid === round.own.uid)) items.push({ ...round.own });
    for (const it of items) it.mine = !!round.own && it.uid === round.own.uid;
    markBest(items);
    round.items = items;
    round.status = matches.length ? 'done' : 'empty';
  } catch (e) {
    relicState.partial = null;
    round.status = 'error';
    round.error = e.message;
  }
  relicState.scanning = false;
  saveHistory();
}

// Fin de mission : l'inventaire synchronisé dit quelles reliques ont été ouvertes et quels objets
// ont été obtenus ; on les rattache aux écrans de cette mission. Un écran que l'application n'a pas
// vu (lancée en cours de mission, par exemple) est ajouté d'après les reliques ouvertes.
function onGains({ gains, mission }) {
  const cfg = relicCfg();
  if (!mission || cfg.mode === 'off') return;
  candidates();
  const gained = [];
  for (const g of gains) {
    if (g.delta > 0 && BY_UID.has(g.uid)) for (let i = 0; i < Math.min(g.delta, 8); i++) gained.push(g.uid);
  }
  const opened = [];
  for (const g of gains) {
    if (g.delta < 0 && RELIC_UID.test(g.uid)) {
      const info = relicInfo(g.uid) || { uid: g.uid, name: g.name, refinement: null };
      for (let i = 0; i < Math.min(-g.delta, 8); i++) opened.push(info);
    }
  }
  const key = mission.key || mission.node || null;
  const rounds = loadHistory().filter((r) => r.mission && r.mission.startT === mission.startT && r.mission.key === key);
  const want = Math.min(Math.max(opened.length, mission.relicRounds || 0), 8);
  while (rounds.length < want) {
    const r = { id: (Date.now() + rounds.length).toString(36), at: Date.now(), mission: missionRef(mission), mode: cfg.mode, status: 'detected', late: true, items: null, own: null, picked: null, relic: null, error: null, squad: [] };
    loadHistory().push(r);
    rounds.push(r);
  }
  if (!rounds.length) return;
  const take = (uid) => {
    const i = gained.indexOf(uid);
    if (i < 0) return false;
    gained.splice(i, 1);
    return true;
  };
  // D'abord l'objet de la relique du joueur (choix par défaut à l'écran), puis les objets lus à
  // l'écran, puis le reste dans l'ordre.
  for (const r of rounds) if (!r.picked && r.own && take(r.own.uid)) r.picked = pickOf(r.own);
  for (const r of rounds) {
    if (r.picked || !r.items) continue;
    const hit = r.items.find((it) => it.uid && take(it.uid));
    if (hit) r.picked = pickOf(hit);
  }
  for (const r of rounds) {
    if (r.picked || !gained.length) continue;
    const uid = gained.shift();
    const c = BY_UID.get(uid);
    r.picked = { uid, name: displayName(c), plat: null, ducats: c.ducats, slug: c.slug };
  }
  // Reliques ouvertes : celles déjà reconnues pendant la mission, puis les autres dans l'ordre.
  const pool = [...opened];
  for (const r of rounds) {
    const i = r.relic ? pool.findIndex((o) => o.uid === r.relic.uid) : -1;
    if (i >= 0) pool.splice(i, 1);
  }
  for (const r of rounds) if (!r.relic && pool.length) r.relic = pool.shift();
  // Valeur en platine des objets obtenus sans lecture d'écran (en arrière-plan).
  for (const r of rounds) {
    if (r.picked?.slug && r.picked.plat == null) quickPrice(r.picked.slug).then((p) => { r.picked.plat = p?.minSell ?? null; saveHistory(); }).catch(() => {});
  }
  saveHistory();
}

let started = false;
export function startRelics() {
  if (started) return;
  started = true;
  game.on('relicScreen', onScreen);
  game.on('relicReward', (ev) => onReward(ev).catch((e) => console.warn('[reliques]', e.message)));
  game.on('relicScreenUpdate', onRewardsShown);
  game.on('relicScreenClosed', onClosed);
  game.on('syncGains', onGains);
}

// --- État pour l'application et l'overlay ----------------------------------------------------------
export function relicActive() {
  return relicCfg().mode !== 'off' && gameState.running && !!relicState.lastScreenAt && Date.now() - relicState.lastScreenAt < ACTIVE_MS;
}

export function relicStatus() {
  return {
    cfg: relicCfg(),
    available: process.platform === 'win32',
    gameLang: gameState.lang,
    display: displayMode(),
    // le mode sans lecture d'écran dépend de la synchronisation automatique de fin de mission
    autoMission: !!(autoCfg().consent && autoCfg().mission),
    current: relicState.screen,
    scanning: relicState.scanning,
  };
}

export function relicHistory(limit = 100) {
  return loadHistory().slice(-limit).reverse();
}

// Lecture d'essai sur une capture d'écran choisie par le joueur (calibrage), fichier temporaire
// supprimé aussitôt.
export async function testScan(buf, ext = 'png') {
  const file = path.join(os.tmpdir(), `tennopath-relic-test-${process.pid}-${Date.now()}.${ext}`);
  fs.writeFileSync(file, buf);
  try {
    const { matches, scans } = await scanRewards({ file });
    const items = await valueItems(matches.map((m) => m.c));
    return {
      items,
      read: matches.map((m) => ({ text: m.text, name: displayName(m.c), score: Math.round(m.s.f * 100) })),
      lines: scans[0].lines.map((l) => l.t),
      passes: scans.length,
      lang: scans[0].lang,
      size: scans[0].client,
    };
  } finally {
    fs.rmSync(file, { force: true });
  }
}

// Lignes de l'overlay « Reliques » (voir server/overlay.js pour le format).
const clean = (s) => String(s ?? '').replace(/[|\r\n]+/g, ' ').trim();
const num = (n) => new Intl.NumberFormat(locale(), { maximumFractionDigits: n < 10 ? 2 : 0 }).format(n);
const valueText = (it) => [it.plat != null ? num(it.plat) + ' pl' : it.avg30 != null ? '≈ ' + Math.round(it.avg30) + ' pl' : null, it.ducats != null ? it.ducats + ' du' : null].filter(Boolean).join(' · ');

const REFINE_EN = { Intacte: 'Intact', Exceptionnelle: 'Exceptional', Impeccable: 'Flawless', Éclatante: 'Radiant' };
export const relicLabel = (x) => (x ? `${x.name}${x.refinement ? ` (${lang() === 'en' ? REFINE_EN[x.refinement] || x.refinement : x.refinement})` : ''}` : '');

function rewardRow(it) {
  const en = lang() === 'en';
  const extra = [
    it.mine ? (en ? 'your relic' : 'votre relique') : null,
    it.vaulted ? (en ? 'vaulted' : 'au coffre') : null,
    it.owned ? (en ? `${it.owned} owned` : `×${it.owned} possédés`) : null,
  ].filter(Boolean).join(', ');
  return `R|${it.best ? 1 : 0}|${clean(it.name)}${extra ? ' (' + clean(extra) + ')' : ''}|${clean(valueText(it))}`;
}

// show : informations choisies page Overlays (relique du joueur, meilleur choix, historique).
export function relicPanelLines(show = {}) {
  const opt = { squad: true, best: true, history: true, ...show };
  const cfg = relicCfg();
  const out = ['H|Reliques'];
  const r = relicState.screen;
  const fresh = r && Date.now() - r.at < 60 * 1000;
  if (r && fresh) {
    if (r.relic && opt.squad) out.push(`S|Votre relique : ${clean(relicLabel(r.relic))}`);
    if (r.status === 'scan') out.push('S|Lecture de l\'écran des récompenses…');
    else if (r.status === 'error') out.push(`S|Lecture impossible : ${clean(r.error)}`);
    else if (r.status === 'missed') out.push('S|Écran refermé avant la lecture.');
    else if (r.status === 'empty') out.push('S|Objets des autres joueurs non reconnus.');
    // Objets lus à l'écran, sinon au moins celui de la relique du joueur (donné par le journal).
    const items = r.items?.length ? r.items : r.own ? [r.own] : [];
    if (items.length) {
      out.push(`K|${items.length > 1 ? 'Récompenses de l\'escouade' : items[0].mine ? 'Votre récompense' : 'Récompense'}`);
      for (const it of items) out.push(rewardRow(it));
      if (items.length > 1 && opt.best) out.push(`S|${cfg.sort === 'ducats' ? 'Meilleur choix : le plus de ducats' : 'Meilleur choix : le plus de platine (vente la moins chère)'}`);
    } else if (r.mode === 'inventory') out.push('S|Écran des récompenses détecté. Sans lecture d\'écran, l\'objet obtenu s\'affiche en fin de mission (synchronisation automatique).');
  }
  // Historique récent
  const recent = opt.history ? loadHistory().filter((x) => x.picked || x.own || x.items?.length).slice(-6).reverse() : [];
  if (recent.length) {
    out.push('K|Obtenus récemment');
    for (const x of recent) {
      if (x.picked) out.push(`C|1|${clean(x.picked.name)}|${clean(valueText(x.picked))}`);
      else {
        const b = x.own || x.items.find((it) => it.best) || x.items[0];
        out.push(`C|0|${clean(b.name)}|non confirmé`);
      }
    }
  } else if (!r) out.push('S|En attente d\'un écran de récompenses de reliques…');
  if (cfg.mode === 'inventory' && !r) out.push('S|Mode sans lecture d\'écran : objets obtenus connus en fin de mission.');
  return out;
}
