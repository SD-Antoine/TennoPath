// Suivi des reliques (fissures du Néant), trois modes au choix du joueur :
//  - « lecture d'écran » (ocr) : à l'ouverture de l'écran des récompenses (détectée dans le journal
//    du jeu), capture de la seule zone des récompenses de la fenêtre de Warframe et lecture du texte
//    par la reconnaissance de texte de Windows, sur ce PC (server/native/WfRelicScan.cs). Les objets
//    de l'escouade s'affichent avec leur valeur (platine warframe.market, ducats) sur l'overlay
//    « Reliques ». Aucune image n'est enregistrée ni envoyée. Activé après un avertissement.
//  - « sans lecture d'écran » (inventory) : objets obtenus et reliques ouvertes déduits de
//    l'inventaire synchronisé en fin de mission (synchronisation automatique).
//  - désactivé (off).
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
import { lang } from '../public/js/i18n.js';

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
export const relicState = { screen: null, lastScreenAt: null, scanning: false };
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
function candidates() {
  if (CAND && candAt === dataState.builtAt) return CAND;
  const relics = readJSON(path.join(CACHE_DIR, 'Relics.json'), []);
  const wfm = readJSON(path.join(CACHE_DIR, 'wfmItemsI18n.json'), {});
  const bySlug = new Map((wfm?.data || []).map((i) => [i.slug, i]));
  const map = new Map();
  for (const r of Array.isArray(relics) ? relics : []) {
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
  candAt = dataState.builtAt;
  return CAND;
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

function bestFor(ocr) {
  const keyOk = (k) => !k.key.length || k.key.some((x) => ocr.some((o) => o.length >= 3 && sim(x, o) >= 0.7));
  let best = null;
  for (const c of candidates()) {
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
function matchColumn(col) {
  let best = null;
  for (let i = 0; i < col.segs.length; i++) {
    for (let j = i; j < Math.min(col.segs.length, i + 3); j++) {
      const tok = col.segs.slice(i, j + 1).flatMap((g) => g.tok);
      if (!tok.length) continue;
      const b = bestFor(tok);
      if (b && (!best || b.s.f > best.s.f + 0.001 || (Math.abs(b.s.f - best.s.f) <= 0.001 && b.s.mt > best.s.mt))) {
        best = { ...b, text: col.segs.slice(i, j + 1).map((g) => g.words.join(' ')).join(' ') };
      }
    }
  }
  return best && best.s.f >= 0.72 ? best : null;
}

export function matchScans(scans) {
  const found = [];
  for (const scan of scans) {
    for (const col of columnsOf(scan)) {
      const m = matchColumn(col);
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
export async function scanRewards({ file = null } = {}) {
  if (process.platform !== 'win32') throw new Error('La lecture d\'écran nécessite Windows.');
  const base = ['--lang', ocrLang(), ...(file ? ['--file', file] : [])];
  const [a, b] = await Promise.allSettled([runScan(base), runScan([...base, '--raw'])]);
  if (a.status === 'rejected') throw a.reason;
  const scans = [a.value, ...(b.status === 'fulfilled' ? [b.value] : [])];
  let matches = matchScans(scans);
  // Colonnes de texte dans la zone des cartes (le titre de l'écran peut en former une de plus).
  const textCols = columnsOf(scans[0]).filter((c) => Math.abs(c.cx) < 520 && c.segs.some((g) => g.tok.some((t) => t.length >= 4))).length;
  const sure = matches.length && matches.every((m) => m.s.f >= 0.9) && matches.length >= Math.min(4, textCols - 1);
  if (!sure) {
    try {
      scans.push(await runScan([...base, '--zoom', '1.5']));
      matches = matchScans(scans);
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

function onScreen(ev) {
  const cfg = relicCfg();
  if (cfg.mode === 'off') return;
  const round = { id: Date.now().toString(36), at: Date.now(), mission: missionRef(ev.mission), mode: cfg.mode, status: cfg.mode === 'ocr' ? 'scan' : 'detected', items: null, picked: null, relic: null, error: null };
  relicState.screen = round;
  relicState.lastScreenAt = Date.now();
  loadHistory().push(round);
  saveHistory();
  if (cfg.mode === 'ocr') {
    // Les cartes apparaissent avec une courte animation : lecture un peu après l'ouverture.
    setTimeout(() => readScreen(round), 1300);
  }
}

async function readScreen(round, attempt = 1) {
  if (relicState.scanning) return;
  relicState.scanning = true;
  try {
    const { matches } = await scanRewards();
    if (!matches.length && attempt < 2) {
      relicState.scanning = false;
      setTimeout(() => readScreen(round, attempt + 1), 1500);
      return;
    }
    round.items = await valueItems(matches.map((m) => m.c));
    round.status = matches.length ? 'done' : 'empty';
  } catch (e) {
    round.status = 'error';
    round.error = e.message;
  }
  relicState.scanning = false;
  saveHistory();
}

// Fin de mission : l'inventaire synchronisé dit quelles reliques ont été ouvertes et quels objets
// ont été obtenus ; on les rattache aux écrans de cette mission.
const RELIC_UID = /\/Projections\//;
const REFINE = { Bronze: 'Intacte', Silver: 'Exceptionnelle', Gold: 'Impeccable', Platinum: 'Éclatante' };
function onGains({ gains, mission }) {
  if (!mission || relicCfg().mode === 'off') return;
  const rounds = loadHistory().filter((r) => r.mission && r.mission.startT === mission.startT && r.mission.key === (mission.key || mission.node || null));
  if (!rounds.length) return;
  const cand = new Map(candidates().filter((c) => c.uid).map((c) => [c.uid, c]));
  const gained = [];
  for (const g of gains) {
    if (g.delta > 0 && cand.has(g.uid)) for (let i = 0; i < Math.min(g.delta, 8); i++) gained.push(g.uid);
  }
  const opened = [];
  for (const g of gains) {
    if (g.delta < 0 && RELIC_UID.test(g.uid)) {
      const ref = String(g.uid).match(/(Bronze|Silver|Gold|Platinum)$/)?.[1];
      const name = dataState.bundle?.items?.[g.uid]?.n || g.name;
      for (let i = 0; i < Math.min(-g.delta, 8); i++) opened.push({ name, refinement: ref ? REFINE[ref] : null });
    }
  }
  // D'abord les écrans lus dont un objet a été obtenu, puis les autres dans l'ordre.
  const take = (uid) => {
    const i = gained.indexOf(uid);
    if (i < 0) return false;
    gained.splice(i, 1);
    return true;
  };
  for (const r of rounds) {
    if (r.picked || !r.items) continue;
    const hit = r.items.find((it) => it.uid && take(it.uid));
    if (hit) r.picked = { uid: hit.uid, name: hit.name, plat: hit.plat, ducats: hit.ducats, slug: hit.slug };
  }
  for (const r of rounds) {
    if (r.picked || !gained.length) continue;
    const uid = gained.shift();
    const c = cand.get(uid);
    r.picked = { uid, name: displayName(c), plat: null, ducats: c.ducats, slug: c.slug };
  }
  rounds.forEach((r, i) => {
    if (!r.relic && opened[i]) r.relic = opened[i];
  });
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
const valueText = (it) => [it.plat != null ? it.plat + ' pl' : it.avg30 != null ? '≈ ' + Math.round(it.avg30) + ' pl' : null, it.ducats != null ? it.ducats + ' du' : null].filter(Boolean).join(' · ');

export function relicPanelLines() {
  const cfg = relicCfg();
  const out = ['H|Reliques'];
  const r = relicState.screen;
  const fresh = r && Date.now() - r.at < 60 * 1000;
  if (r && fresh && r.mode === 'ocr') {
    if (r.status === 'scan') out.push('S|Lecture de l\'écran des récompenses…');
    else if (r.status === 'error') out.push(`S|Lecture impossible : ${clean(r.error)}`);
    else if (r.status === 'empty' || !r.items?.length) out.push('S|Aucun objet reconnu sur l\'écran des récompenses.');
    else {
      out.push(`K|${r.items.length > 1 ? 'Récompenses de l\'escouade' : 'Récompense'}`);
      for (const it of r.items) {
        const en = lang() === 'en';
        const extra = [it.vaulted ? (en ? 'vaulted' : 'au coffre') : null, it.owned ? (en ? `${it.owned} owned` : `×${it.owned} possédés`) : null].filter(Boolean).join(', ');
        out.push(`R|${it.best ? 1 : 0}|${clean(it.name)}${extra ? ' (' + clean(extra) + ')' : ''}|${clean(valueText(it))}`);
      }
      out.push(`S|${cfg.sort === 'ducats' ? 'Meilleur choix : le plus de ducats' : 'Meilleur choix : le plus de platine (vente la moins chère)'}`);
    }
  } else if (r && fresh && r.mode === 'inventory') {
    out.push('S|Écran des récompenses détecté. Sans lecture d\'écran, l\'objet obtenu s\'affiche en fin de mission (synchronisation automatique).');
  }
  // Historique récent
  const recent = loadHistory().filter((x) => x.picked || x.items?.length).slice(-6).reverse();
  if (recent.length) {
    out.push('K|Obtenus récemment');
    for (const x of recent) {
      if (x.picked) out.push(`C|1|${clean(x.picked.name)}|${clean(valueText(x.picked))}`);
      else {
        const b = x.items.find((it) => it.best) || x.items[0];
        out.push(`C|0|${clean(b.name)}|non confirmé`);
      }
    }
  } else if (!r) out.push('S|En attente d\'un écran de récompenses de reliques…');
  if (cfg.mode === 'inventory' && !r) out.push('S|Mode sans lecture d\'écran : objets obtenus connus en fin de mission.');
  return out;
}
