// Arsenaux simulés (page « Simulation d'arsenal ») : 50 au plus, nom de 12 caractères au plus.
// Chaque arsenal a un équipement par emplacement, avec son build (mods, rangs, polarités,
// réacteur/catalyseur, adaptateur Exilus). Les préréglages du jeu ne sont pas stockés ici : ils
// sont lus dans l'inventaire, en lecture seule.
import path from 'node:path';
import crypto from 'node:crypto';
import { USER_DIR, readJSON, writeJSON } from './util.js';

const FILE = path.join(USER_DIR, 'arsenals.json');
export const ARSENAL_MAX = 50;
export const ARSENAL_NAME_MAX = 12;
export const ARSENAL_SLOTS = ['frame', 'primary', 'secondary', 'melee', 'companion', 'robotic'];

const str = (v, max) => (typeof v === 'string' && v.length <= max ? v : null);
const int = (v, lo, hi) => (Number.isFinite(+v) && v !== null && v !== '' ? Math.max(lo, Math.min(hi, Math.round(+v))) : null);

function cleanSlotMod(s) {
  if (!s || typeof s !== 'object') return { modId: null, rank: null, pol: null };
  return { modId: str(s.modId, 200), rank: int(s.rank, 0, 20), pol: str(s.pol, 20) };
}

function cleanBuild(b, itemId) {
  if (!b || typeof b !== 'object' || !Array.isArray(b.slots)) return null;
  const kind = ['weapon', 'frame', 'companion'].includes(b.kind) ? b.kind : null;
  if (!kind) return null;
  return {
    kind,
    itemId,
    attack: int(b.attack, 0, 20) || 0,
    reactor: b.reactor !== false,
    special: b.special ? cleanSlotMod(b.special) : null,
    exilus: b.exilus ? cleanSlotMod(b.exilus) : null,
    slots: b.slots.slice(0, 10).map(cleanSlotMod),
  };
}

function cleanSlot(s) {
  if (!s || typeof s !== 'object') return null;
  const itemId = str(s.itemId, 800);
  if (!itemId) return null;
  const build = cleanBuild(s.build, itemId);
  if (!build) return null;
  return { itemId, build, custom: str(s.custom, 60) };
}

function cleanName(v) {
  const n = String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, ARSENAL_NAME_MAX);
  return n || 'Arsenal';
}

export function listArsenals() {
  const r = readJSON(FILE, null);
  return Array.isArray(r?.arsenals) ? r.arsenals : [];
}

// Création (sans id) ou mise à jour d'un arsenal.
export function saveArsenal(body) {
  const list = listArsenals();
  const i = body?.id ? list.findIndex((a) => a.id === body.id) : -1;
  if (i < 0 && list.length >= ARSENAL_MAX) {
    const err = new Error(`Limite de ${ARSENAL_MAX} arsenaux atteinte : supprimez-en un pour en créer un autre.`);
    err.status = 400;
    throw err;
  }
  const slots = {};
  for (const k of ARSENAL_SLOTS) slots[k] = cleanSlot(body?.slots?.[k]);
  const now = Date.now();
  const a = {
    id: i >= 0 ? list[i].id : 'a' + crypto.randomBytes(5).toString('hex'),
    name: cleanName(body?.name),
    createdAt: i >= 0 ? list[i].createdAt : now,
    updatedAt: now,
    slots,
  };
  if (i >= 0) list[i] = a;
  else list.push(a);
  writeJSON(FILE, { arsenals: list });
  return a;
}

export function deleteArsenal(id) {
  writeJSON(FILE, { arsenals: listArsenals().filter((a) => a.id !== id) });
  return { ok: true };
}
