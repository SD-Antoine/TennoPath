// Progression calculée à partir de l'inventaire : liste à faire, quêtes, cosmétiques, gains de mission.
import path from 'node:path';
import { USER_DIR, readJSON, writeJSON } from './util.js';

const TODO_FILE = path.join(USER_DIR, 'todos.json');

const EQUIP_KEYS = ['Suits', 'LongGuns', 'Pistols', 'Melee', 'SpaceSuits', 'SpaceGuns', 'SpaceMelee', 'Sentinels', 'SentinelWeapons', 'KubrowPets', 'MoaPets', 'MechSuits', 'OperatorAmps', 'Hoverboards'];
const STACK_KEYS = ['MiscItems', 'Recipes', 'FusionTreasures', 'Consumables', 'LevelKeys', 'QuestKeys', 'ShipDecorations', 'RawUpgrades'];

// Objectifs « statistiques » (pas des objets de l'inventaire).
export const STATS = {
  '@credits': { name: 'Crédits', get: (inv) => inv?.RegularCredits },
  '@endo': { name: 'Endo', get: (inv) => inv?.FusionPoints },
  '@platinum': { name: 'Platinum', get: (inv) => (inv ? (inv.PremiumCredits ?? 0) + (inv.PremiumCreditsFree ?? 0) : null) },
  '@aya': { name: 'Aya', get: (inv) => inv?.PrimeTokens },
  '@mr': { name: 'Rang de maîtrise', get: (inv, prof) => prof?.data?.Results?.[0]?.PlayerLevel ?? inv?.PlayerLevel },
};

// Quantité possédée d'un objet (toutes variantes de rang ; reliques : tous raffinements).
export function countOwned(inv, uid) {
  if (!inv || !uid) return null;
  let n = 0;
  const relicBase = /Projections\/.*Bronze$/.test(uid) ? uid.replace(/Bronze$/, '') : null;
  const match = (t) => t === uid || (!!relicBase && t.startsWith(relicBase) && /^(Bronze|Silver|Gold|Platinum)$/.test(t.slice(relicBase.length)));
  for (const k of STACK_KEYS) for (const e of inv[k] || []) if (match(e.ItemType)) n += e.ItemCount || 1;
  for (const k of EQUIP_KEYS) for (const e of inv[k] || []) if (e.ItemType === uid) n += 1;
  for (const e of inv.Upgrades || []) if (e.ItemType === uid) n += 1;
  return n;
}

export function questStatus(inv, uid) {
  const q = (inv?.QuestKeys || []).find((k) => k.ItemType === uid);
  if (!q) return { state: 'todo', done: false };
  if (q.Completed) return { state: 'done', done: true };
  const stages = (q.Progress || []).length;
  return { state: 'progress', done: false, stages };
}

// --- Liste à faire --------------------------------------------------------
export function getTodos() {
  return readJSON(TODO_FILE, []);
}

export function saveTodo(t) {
  const list = getTodos();
  const clean = {
    id: t.id || 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    // goal : objectif détaillé (objet à fabriquer : maîtrise, quêtes, schémas et matériaux)
    type: ['goal', 'quest', 'item', 'stat', 'custom'].includes(t.type) ? t.type : 'custom',
    ref: typeof t.ref === 'string' ? t.ref.slice(0, 300) : null,
    label: typeof t.label === 'string' ? t.label.slice(0, 200) : '',
    target: Math.max(1, Math.min(1e12, Math.round(+t.target || 1))),
    manualDone: !!t.manualDone,
    createdAt: t.createdAt || Date.now(),
  };
  // Parties de l'objectif affichées sur l'overlay (voir goals.js)
  if (t.ov && typeof t.ov === 'object') {
    clean.ov = {};
    for (const k of ['show', 'mastery', 'quests', 'bps', 'mats', 'done']) if (typeof t.ov[k] === 'boolean') clean.ov[k] = t.ov[k];
  }
  const i = list.findIndex((x) => x.id === clean.id);
  if (i >= 0) list[i] = { ...list[i], ...clean, createdAt: list[i].createdAt };
  else list.push(clean);
  writeJSON(TODO_FILE, list);
  return clean;
}

export function deleteTodo(id) {
  writeJSON(TODO_FILE, getTodos().filter((x) => x.id !== id));
}

export function reorderTodos(ids) {
  const list = getTodos();
  const pos = new Map(ids.map((id, i) => [id, i]));
  list.sort((a, b) => (pos.get(a.id) ?? 1e9) - (pos.get(b.id) ?? 1e9));
  writeJSON(TODO_FILE, list);
}

export function computeTodos(list, inv, prof, bundle) {
  const items = bundle?.items || {};
  const quests = new Map((bundle?.quests || []).map((q) => [q.id, q]));
  return list.map((t) => {
    const out = { ...t, name: t.label, cur: null, done: !!t.manualDone, known: !!inv };
    if (t.type === 'quest') {
      const q = quests.get(t.ref);
      out.name = q?.name || t.label || t.ref;
      if (inv) {
        const s = questStatus(inv, t.ref);
        out.state = s.state;
        out.done = out.done || s.done;
      }
    } else if (t.type === 'item') {
      const it = items[t.ref];
      out.name = it?.n || t.label || t.ref;
      out.img = it?.i || null;
      out.en = it?.e || it?.n || null;
      out.cur = countOwned(inv, t.ref);
      if (out.cur != null && out.cur >= t.target) out.done = true;
    } else if (t.type === 'stat') {
      const s = STATS[t.ref];
      out.name = s?.name || t.label;
      const v = s ? s.get(inv, prof) : null;
      out.cur = v ?? null;
      if (out.cur != null && out.cur >= t.target) out.done = true;
    }
    return out;
  });
}

// --- Collection : quêtes et cosmétiques ----------------------------------
export function computeCollection(inv, catalog) {
  if (!catalog) return null;
  const quests = catalog.quests.map((q) => ({ id: q.id, name: q.name, ...(inv ? questStatus(inv, q.id) : { state: 'unknown', done: false }) }));
  const owned = new Set();
  for (const k of ['FlavourItems', 'WeaponSkins', 'ShipDecorations']) for (const e of inv?.[k] || []) if (e.ItemType) owned.add(e.ItemType);
  const groups = catalog.cosmetics.map((g) => ({ key: g.key, label: g.label, total: g.uids.length, owned: inv ? g.uids.filter((u) => owned.has(u)).length : null }));
  const total = groups.reduce((a, g) => a + g.total, 0);
  return {
    hasInventory: !!inv,
    quests: { total: quests.length, done: quests.filter((q) => q.done).length, inProgress: quests.filter((q) => q.state === 'progress').length, list: quests },
    cosmetics: { total, owned: inv ? groups.reduce((a, g) => a + g.owned, 0) : null, groups },
  };
}

// --- Gains entre deux inventaires (fin de mission) ------------------------
export function diffInventory(before, after, bundle) {
  if (!before || !after) return null;
  const items = bundle?.items || {};
  const counts = (inv) => {
    const m = new Map();
    const add = (k, n) => m.set(k, (m.get(k) || 0) + n);
    for (const k of ['MiscItems', 'Recipes', 'FusionTreasures', 'Consumables', 'RawUpgrades', 'LevelKeys']) for (const e of inv[k] || []) add(e.ItemType, e.ItemCount || 1);
    for (const e of inv.Upgrades || []) add(e.ItemType, 1);
    for (const k of EQUIP_KEYS) for (const e of inv[k] || []) add(e.ItemType, 1);
    return m;
  };
  const a = counts(before);
  const b = counts(after);
  const gains = [];
  for (const [k, n] of b) {
    const d = n - (a.get(k) || 0);
    if (d) gains.push({ uid: k, name: items[k]?.n || prettify(k), img: items[k]?.i || null, delta: d });
  }
  for (const [k, n] of a) if (!b.has(k)) gains.push({ uid: k, name: items[k]?.n || prettify(k), img: items[k]?.i || null, delta: -n });
  const cur = [
    ['@credits', 'Crédits', (i) => i.RegularCredits],
    ['@endo', 'Endo', (i) => i.FusionPoints],
  ];
  for (const [uid, name, get] of cur) {
    const d = (get(after) || 0) - (get(before) || 0);
    if (d) gains.push({ uid, name, delta: d });
  }
  return gains.sort((x, y) => y.delta - x.delta);
}

function prettify(uid) {
  const last = String(uid).split('/').pop() || uid;
  return last.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/Blueprint$/, ' (schéma)');
}
