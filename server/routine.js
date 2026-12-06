// Routine : activités à refaire chaque jour ou chaque semaine (onglet « Routine » de la page
// Missions, tableau de bord et panneau d'overlay). Trois sortes d'entrées :
//   activity : activité connue (sortie, chasse à l'Archonte, Nightwave, Netracells…) ;
//   node     : mission de la carte, à faire N fois par jour ou par semaine ;
//   custom   : objectif libre, compté à la main.
// Suivi automatique quand le jeu le permet : inventaire synchronisé (missions de la sortie,
// défis de Nightwave, missions hebdomadaires de Maroo et de Clem, plafonds de réputation et de
// focus), état du monde (sortie et chasse du moment) et missions réussies d'après le journal du jeu
// (notées pendant que l'application tourne). Le reste se compte à la main (+1 / −1).
// Remises à zéro : chaque jour à 0 h UTC et chaque lundi à 0 h UTC (sortie : heure donnée par
// l'état du monde).
import path from 'node:path';
import crypto from 'node:crypto';
import { USER_DIR, readJSON, writeJSON } from './util.js';
import { game } from './gamelog.js';
import { getStoredInventory } from './profile.js';
import { worldStateNow } from './worldstate.js';
import { lang } from '../public/js/i18n.js';

const FILE = path.join(USER_DIR, 'routine.json');
const LOG_FILE = path.join(USER_DIR, 'missions-log.json');
const DAY = 86400000;
const WEEK = 7 * DAY;
const LOG_DAYS = 15;

// Début de la période en cours (UTC) : le jour à 0 h, la semaine le lundi à 0 h.
export function periodStart(period, now = Date.now()) {
  const d = new Date(now);
  const day0 = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  if (period === 'day') return day0;
  return day0 - ((d.getUTCDay() + 6) % 7) * DAY;
}
export const periodEnd = (period, now = Date.now()) => periodStart(period, now) + (period === 'day' ? DAY : WEEK);

// Activités connues. auto : suivie sans rien faire (inventaire, état du monde) ; sinon comptée à la main.
// amount : avancement en quantité (réputation, focus) plutôt qu'en nombre de fois.
export const ACTIVITIES = {
  sortie: { label: 'Sortie', period: 'day', times: 3, auto: true, unit: 'missions' },
  archon: { label: "Chasse à l'Archonte", period: 'week', times: 3, auto: true, unit: 'missions' },
  nightwave: { label: 'Défis de Nightwave', period: 'week', auto: true, unit: 'défis' },
  maroo: { label: 'Chasse au trésor de Maroo', period: 'week', times: 1, auto: true },
  clem: { label: 'Mission de Clem', period: 'week', times: 1, auto: true },
  netracells: { label: 'Netracells', period: 'week', times: 5 },
  deepArchimedea: { label: 'Archimedea profonde', period: 'week', times: 1 },
  temporalArchimedea: { label: 'Archimedea temporelle', period: 'week', times: 1 },
  kahl: { label: 'Garnison de Kahl', period: 'week', times: 1 },
  circuit: { label: 'Circuit de Duviri', period: 'week', times: 1 },
  simaris: { label: 'Cible de Cephalon Simaris', period: 'day', times: 1 },
  standing: { label: 'Réputation des syndicats', period: 'day', auto: true, amount: true },
  focus: { label: 'Focus', period: 'day', auto: true, amount: true },
};
const DEFAULT_ITEMS = ['sortie', 'archon', 'nightwave'].map((ref) => ({ id: ref, kind: 'activity', ref }));

// --- Enregistrement -------------------------------------------------------------------------
const clampInt = (v, lo, hi, def) => (Number.isFinite(+v) ? Math.max(lo, Math.min(hi, Math.round(+v))) : def);
function cleanItem(x) {
  if (!x || typeof x !== 'object') return null;
  const kind = ['activity', 'node', 'custom'].includes(x.kind) ? x.kind : null;
  if (!kind) return null;
  const ref = typeof x.ref === 'string' ? x.ref.slice(0, 80) : '';
  if (kind === 'activity' && !ACTIVITIES[ref]) return null;
  if (kind === 'node' && !ref) return null;
  const out = { id: typeof x.id === 'string' && x.id ? x.id.slice(0, 40) : crypto.randomUUID().slice(0, 8), kind, ref };
  if (kind === 'custom') out.label = String(x.label || '').trim().slice(0, 60) || 'Objectif';
  if (x.times != null) out.times = clampInt(x.times, 1, 99, 1);
  if (x.period === 'day' || x.period === 'week') out.period = x.period;
  if (x.manual && Number.isFinite(+x.manual.key)) out.manual = { key: +x.manual.key, n: clampInt(x.manual.n, 0, 999, 0) };
  return out;
}

export function getRoutineItems() {
  const r = readJSON(FILE, null);
  return Array.isArray(r?.items) ? r.items.map(cleanItem).filter(Boolean) : DEFAULT_ITEMS.map((x) => ({ ...x }));
}

export function saveRoutineItems(list) {
  const items = (Array.isArray(list) ? list : []).map(cleanItem).filter(Boolean).slice(0, 60);
  writeJSON(FILE, { items });
  return computeRoutine();
}

// Compte manuel (+1 / −1) de la période en cours.
export function adjustRoutine(id, delta) {
  const items = getRoutineItems();
  const it = items.find((x) => x.id === id);
  if (!it) return computeRoutine();
  const st = itemStatus(it, getStoredInventory()?.data || null, worldStateNow(), missionLog(), Date.now());
  const key = periodStart(st.period);
  const cur = it.manual?.key === key ? it.manual.n : 0;
  // Pour une activité suivie toute seule, le compte manuel part de ce qui est déjà détecté.
  const base = it.kind === 'activity' ? Math.max(cur, st.autoDone || 0) : cur;
  it.manual = { key, n: Math.max(0, Math.min(999, base + (delta > 0 ? 1 : -1))) };
  writeJSON(FILE, { items });
  return computeRoutine();
}

// --- Missions réussies d'après le journal du jeu ---------------------------------------------
function missionLog() {
  const l = readJSON(LOG_FILE, []);
  return Array.isArray(l) ? l : [];
}

function recordMission(m) {
  if (!m?.node || !m.endedAt) return;
  const list = missionLog();
  // Le journal est relu au lancement de l'application : pas de doublon.
  if (list.some((x) => x.node === m.node && Math.abs(x.at - m.endedAt) < 5000)) return;
  list.push({ at: m.endedAt, node: m.node, type: m.type || null, ok: m.success !== false });
  const since = Date.now() - LOG_DAYS * DAY;
  writeJSON(LOG_FILE, list.filter((x) => x.at >= since).slice(-2000));
}

export function startRoutine() {
  game.on('missionEnd', recordMission);
}

// --- Avancement ------------------------------------------------------------------------------
const ms = (x) => {
  const v = Number(x?.$date?.$numberLong ?? x?.$date ?? x);
  return Number.isFinite(v) ? v : 0;
};
const oid = (x) => x?.$oid || (typeof x === 'string' ? x : null);
const periodic = (inv, re, since) => (inv?.PeriodicMissionCompletions || []).some((x) => re.test(x.tag || '') && ms(x.date) >= since);

// Missions d'une sortie (ou d'une chasse) terminées : « nœud_identifiant » dans CompletedSorties ;
// récompense finale reçue : identifiant dans LastSortieReward (ou LastLiteSortieReward).
function sortieDone(inv, s, rewardKey, times) {
  if (!s?.id) return null;
  if ((inv[rewardKey] || []).some((r) => oid(r.SortieId) === s.id)) return times;
  return Math.min(times, (inv.CompletedSorties || []).filter((x) => String(x).endsWith('_' + s.id)).length);
}

function itemStatus(it, inv, ws, log, now) {
  const act = it.kind === 'activity' ? ACTIVITIES[it.ref] : null;
  const period = it.period || act?.period || 'day';
  const start = periodStart(period, now);
  const st = {
    id: it.id, kind: it.kind, ref: it.ref, period,
    label: act ? act.label : it.kind === 'custom' ? it.label : it.ref,
    times: it.times ?? act?.times ?? 1, done: 0, autoDone: null, auto: false,
    resetAt: periodEnd(period, now), unknown: false, amount: !!act?.amount, unit: act?.unit || null,
  };
  const manual = it.manual?.key === start ? it.manual.n : 0;
  if (it.kind === 'node') {
    st.auto = true;
    st.autoDone = log.filter((x) => x.node === it.ref && x.ok && x.at >= start).length;
    st.done = st.autoDone + manual;
  } else if (it.kind === 'custom') {
    st.done = manual;
  } else {
    st.auto = !!act.auto;
    const mr = inv?.PlayerLevel ?? 0;
    let a = null;
    if (it.ref === 'sortie') {
      if (ws?.sortie?.end) st.resetAt = ws.sortie.end;
      a = inv ? sortieDone(inv, ws?.sortie, 'LastSortieReward', st.times) : null;
    } else if (it.ref === 'archon') {
      if (ws?.archon?.end) st.resetAt = ws.archon.end;
      a = inv ? sortieDone(inv, ws?.archon, 'LastLiteSortieReward', st.times) : null;
    } else if (it.ref === 'nightwave') {
      const list = (ws?.nightwave?.challenges || []).filter((c) => !c.end || c.end > now);
      if (list.length) {
        const hist = new Set((inv?.SeasonChallengeHistory || []).map((x) => x.id));
        st.times = list.length;
        a = inv ? list.filter((c) => hist.has(c.id)).length : null;
        // Nouveau défi du jour à 0 h UTC.
        st.resetAt = periodEnd('day', now);
      } else st.times = it.times ?? 1;
    } else if (it.ref === 'maroo') {
      a = inv ? (periodic(inv, /^TreasureHunt/, start) ? 1 : 0) : null;
    } else if (it.ref === 'clem') {
      a = inv ? (periodic(inv, /^GetClem$/, start) ? 1 : 0) : null;
    } else if (it.ref === 'standing' || it.ref === 'focus') {
      // Reste à gagner aujourd'hui (DailyAffiliation, DailyFocus) sur le plafond du rang de maîtrise.
      const max = it.ref === 'standing' ? 16000 + 500 * mr : 250000 + 5000 * mr;
      const left = it.ref === 'standing' ? inv?.DailyAffiliation : inv?.DailyFocus;
      st.times = max;
      a = Number.isFinite(left) ? Math.max(0, max - left) : null;
    }
    if (st.auto) {
      st.autoDone = a;
      st.unknown = a == null;
      st.done = Math.max(a || 0, manual);
    } else st.done = manual;
  }
  st.done = Math.min(st.done, st.times);
  st.complete = st.done >= st.times;
  return st;
}

export function computeRoutine(now = Date.now()) {
  const inv = getStoredInventory();
  const ws = worldStateNow();
  const log = missionLog();
  const items = getRoutineItems().map((it) => itemStatus(it, inv?.data || null, ws, log, now));
  return {
    items,
    reset: { day: periodEnd('day', now), week: periodEnd('week', now) },
    inventoryAt: inv?.importedAt || null,
    worldState: !!ws,
    doneCount: items.filter((x) => x.complete).length,
  };
}

// --- Panneau d'overlay ------------------------------------------------------------------------
export function countdown(msLeft) {
  const en = lang() === 'en';
  const m = Math.max(0, Math.round(msLeft / 60000));
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  if (d) return `${d} ${en ? 'd' : 'j'} ${h} h`;
  if (h) return `${h} h ${String(m % 60).padStart(2, '0')}`;
  return `${m} min`;
}

const clean = (s) => String(s ?? '').replace(/[|\r\n]+/g, ' ').trim();
const fmtN = (n) => (n >= 10000 ? Math.round(n / 1000) + ' k' : String(Math.round(n)));

// Lignes du panneau et état « actif » (des activités restent à faire : panneau affiché).
export function routinePanelLines(nodeName = (id) => id, now = Date.now(), show = {}) {
  const opt = { day: true, week: true, done: true, ...show };
  const st = computeRoutine(now);
  const label = (x) => clean(x.kind === 'node' ? nodeName(x.ref) : x.label);
  const out = [`H|Routine${st.items.length ? ` (${st.doneCount}/${st.items.length})` : ''}`];
  if (!st.items.length) {
    out.push("S|Aucune activité : composez votre routine dans l'application (Missions › Routine).");
    return { lines: out, active: false };
  }
  for (const period of ['day', 'week']) {
    if (!opt[period]) continue;
    const open = st.items.filter((x) => x.period === period && !x.complete);
    if (!open.length) continue;
    out.push(`K|${period === 'day' ? "Aujourd'hui" : 'Cette semaine'} · ${countdown(st.reset[period] - now)}`);
    for (const x of open) {
      const right = x.unknown ? '?' : x.amount ? `${fmtN(x.done)} / ${fmtN(x.times)}` : `${x.done} / ${x.times}`;
      if (x.times > 1 || x.amount) out.push(`P|${label(x)}|${x.done}|${x.times}|${right}`);
      else out.push(`C|0|${label(x)}|${x.unknown ? '?' : ''}`);
    }
  }
  const done = st.items.filter((x) => x.complete);
  if (done.length && opt.done) out.push(`S|Terminé : ${done.map(label).join(' · ')}`);
  // Panneau affiché tant qu'une activité des périodes choisies reste à faire.
  return { lines: out, active: st.items.some((x) => !x.complete && opt[x.period]) };
}
