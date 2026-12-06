// Structure d'un build, compatibilité des mods, capacité et polarités, somme des effets.
//
// build = {
//   kind: 'weapon' | 'frame' | 'companion', itemId, attack: 0, reactor: true,
//   special: { modId, rank, pol } | null,   // aura (warframe) ou posture (mêlée)
//   exilus:  { modId, rank, pol } | null,   // null pour les compagnons
//   slots:   [ { modId, rank, pol } x 8 ]   // x 10 pour les compagnons
// }

export const SLOT_COUNT = 8;
export const slotCount = (kind) => (kind === 'companion' ? 10 : SLOT_COUNT);

export function emptySlot(pol = null) {
  return { modId: null, rank: null, pol };
}

export function innatePolarities(item, kind) {
  const slots = Array.from({ length: slotCount(kind) }, (_, i) => item.pol?.[i] || null);
  if (kind === 'frame') return { slots, special: item.aura || null, exilus: null };
  if (kind === 'companion') return { slots, special: null, exilus: null };
  return { slots, special: item.group === 'melee' && !item.robotic ? item.stPol || null : null, exilus: item.exPol || null };
}

export function hasSpecialSlot(item, kind) {
  if (kind === 'companion') return false;
  return kind === 'frame' || (item.group === 'melee' && !item.robotic);
}

export function newBuild(item, kind) {
  const inn = innatePolarities(item, kind);
  return {
    kind,
    itemId: item.id,
    attack: 0,
    reactor: true,
    special: hasSpecialSlot(item, kind) ? emptySlot(inn.special) : null,
    exilus: kind === 'companion' ? null : emptySlot(inn.exilus),
    slots: inn.slots.map((p) => emptySlot(p)),
  };
}

export function cloneBuild(b) {
  return JSON.parse(JSON.stringify(b));
}

// --- Compatibilité --------------------------------------------------------
export function baseFrameName(name) {
  return String(name).replace(/\s+(Prime|Umbra)$/i, '').trim();
}

const WEAPON_GENERIC = new Set(['Rifle', 'Shotgun', 'Pistol', 'Melee', 'PRIMARY', 'ANY', null, undefined, '']);

function weaponCompatOk(m, item) {
  if (/^Semi-/i.test(m.en || m.name) && !/semi/i.test(item.trig || '')) return false;
  const c = m.compat;
  if (WEAPON_GENERIC.has(c)) return true;
  if (c === 'Assault Rifle') return item.type === 'Rifle';
  if (c === 'Sniper') return item.type === 'Sniper';
  if (c === 'Bow') return item.type === 'Bow';
  if (c === 'Thrown Melee') return false;
  // Augment / mod spécifique à une arme : le nom (anglais) de l'arme doit correspondre.
  const n = (item.en || item.name).toLowerCase();
  const cc = String(c).toLowerCase();
  return n === cc || n.startsWith(cc + ' ') || n.replace(/^(kuva|tenet|coda|prisma|vandal|wraith|mara|dex|secura|sancti|rakta|telos|vaykor|synoid) /, '') === cc;
}

// Compagnons : mods génériques (COMPANION), robotiques (sentinelles, MOA, molosses), bêtes,
// mods de famille (Kavat, Kubrow…) et préceptes propres à un modèle (nom anglais du compagnon).
export const ROBOTIC_KINDS = new Set(['sentinel', 'moa', 'hound']);
export function companionModScope(m, item) {
  const c = String(m.compat || '').toLowerCase();
  const k = item.kind;
  const robotic = ROBOTIC_KINDS.has(k);
  if (!c || c === 'companion' || c === 'any') return 'all';
  if (c === 'robotic') return robotic ? 'all' : null;
  if (c === 'beast') return robotic ? null : 'all';
  const family = { sentinel: ['sentinel'], moa: ['moa'], hound: ['hound'], kavat: ['kavat'], kubrow: ['kubrow'], charger: ['kubrow'], vulpaphyla: ['vulpaphyla'], predasite: ['predasite'] }[k] || [];
  if (family.includes(c)) return 'family';
  const n = String(item.en || item.name).toLowerCase().replace(/^prisma /, '').replace(/ prime$/, '');
  return n === c ? 'own' : null;
}

export function compatibleMods(allMods, item, kind) {
  if (kind === 'companion') {
    return { regular: allMods.filter((m) => m.group === 'companion' && companionModScope(m, item)), special: [], exilus: [] };
  }
  if (kind === 'frame') {
    const base = baseFrameName(item.en || item.name).toLowerCase();
    const regular = allMods.filter((m) => m.group === 'warframe' && (!m.aug || base === m.aug.toLowerCase() || base.startsWith(m.aug.toLowerCase())));
    return {
      regular,
      special: allMods.filter((m) => m.group === 'aura'),
      exilus: regular.filter((m) => m.util),
    };
  }
  const regular = allMods.filter((m) => m.group === item.group && weaponCompatOk(m, item));
  return {
    regular,
    special: item.group === 'melee' ? allMods.filter((m) => m.group === 'stance') : [],
    exilus: regular.filter((m) => m.util),
  };
}

// Mods mutuellement exclusifs (variantes Primed / Amalgam / Umbral / Galvanized...).
const BASE_MAP = {
  'umbral fiber': 'steel fiber', 'archon flow': 'flow', 'galvanized chamber': 'split chamber',
  'galvanized diffusion': 'barrel diffusion', 'galvanized hell': "hell's chamber",
  'sacrificial steel': 'true steel', 'sacrificial pressure': 'pressure point',
  'amalgam serration': 'serration', 'amalgam barrel diffusion': 'barrel diffusion',
  'amalgam organ shatter': 'organ shatter', 'umbral vitality': 'vitality', 'archon vitality': 'vitality',
  'umbral intensify': 'intensify', 'archon intensify': 'intensify', 'archon continuity': 'continuity',
  'archon stretch': 'stretch',
};
export function conflictKey(m) {
  const n = (m.en || m.name).toLowerCase();
  if (BASE_MAP[n]) return BASE_MAP[n];
  return n.replace(/^(primed|amalgam|umbral|archon|flawed) /, '');
}

// Deux mods peuvent-ils être équipés ensemble ? Non s'il s'agit du même mod, de variantes
// (Primed, Amalgam…) ou d'un couple déclaré incompatible par le jeu (liste du wiki officiel,
// ex. Délai Critique et Frappe Tendue, qui partent du même mod de base).
export function modsConflict(a, b) {
  if (!a || !b) return false;
  if (a.id === b.id || conflictKey(a) === conflictKey(b)) return true;
  const ea = (a.en || a.name).toLowerCase();
  const eb = (b.en || b.name).toLowerCase();
  return !!(a.inc?.includes(eb) || b.inc?.includes(ea));
}

// Premier mod déjà équipé qui empêche d'ajouter `mod` (null si aucun).
export function conflictWith(mod, equipped) {
  for (const m of equipped) if (m && m !== mod && modsConflict(mod, m)) return m;
  return null;
}

// --- Capacité --------------------------------------------------------------
export function rankOf(mod, rank) {
  const max = mod.max || 0;
  if (rank == null) return max;
  return Math.max(0, Math.min(max, rank));
}

export function modDrain(mod, rank) {
  return Math.abs(mod.drain || 0) + rankOf(mod, rank);
}

export function slotCost(mod, rank, slotPol) {
  const d = modDrain(mod, rank);
  if (!slotPol || !mod.pol) return d;
  if (slotPol === mod.pol || mod.pol === 'universal' || slotPol === 'universal') return Math.ceil(d / 2);
  return Math.ceil(d * 1.25);
}

export function specialBonus(mod, rank, slotPol) {
  const b = modDrain(mod, rank);
  if (!slotPol || !mod.pol) return b;
  if (slotPol === mod.pol || slotPol === 'universal') return b * 2;
  return Math.round(b * 0.8);
}

export function computeCapacity(build, item, modsById) {
  const inn = innatePolarities(item, build.kind);
  const base = 30 * (build.reactor ? 2 : 1);
  let bonus = 0;
  if (build.special?.modId && modsById[build.special.modId]) {
    bonus = specialBonus(modsById[build.special.modId], build.special.rank, build.special.pol);
  }
  const perSlot = build.slots.map((s) => (s.modId && modsById[s.modId] ? slotCost(modsById[s.modId], s.rank, s.pol) : 0));
  const exCost = build.exilus?.modId && modsById[build.exilus.modId] ? slotCost(modsById[build.exilus.modId], build.exilus.rank, build.exilus.pol) : 0;
  const used = perSlot.reduce((a, b) => a + b, 0) + exCost;
  let forma = 0;
  let umbra = 0;
  // Emplacements normaux : les données du jeu ne disent pas où se trouvent les polarités d'origine,
  // seule une polarité en plus de celles d'origine compte comme une forma.
  const innate = inn.slots.filter(Boolean);
  build.slots.forEach((s) => {
    if (!s.pol) return;
    const k = innate.indexOf(s.pol);
    if (k >= 0) innate.splice(k, 1);
    else if (s.pol === 'umbra') umbra++;
    else forma++;
  });
  if (build.special && (build.special.pol || null) !== (inn.special || null)) forma++;
  if (build.exilus && (build.exilus.pol || null) !== (inn.exilus || null)) (build.exilus.pol === 'umbra' ? umbra++ : forma++);
  return { capacity: base + bonus, base, bonus, used, free: base + bonus - used, perSlot, exCost, forma, umbra };
}

// --- Effets ---------------------------------------------------------------
export function buildEntries(build, modsById) {
  const out = [];
  build.slots.forEach((s, i) => {
    if (s.modId && modsById[s.modId]) out.push({ mod: modsById[s.modId], rank: s.rank, pos: i });
  });
  if (build.exilus?.modId && modsById[build.exilus.modId]) out.push({ mod: modsById[build.exilus.modId], rank: build.exilus.rank, pos: 8 });
  if (build.special?.modId && modsById[build.special.modId]) out.push({ mod: modsById[build.special.modId], rank: build.special.rank, pos: -1 });
  return out;
}

const ELEMENT_KEYS = new Set(['heat', 'cold', 'electricity', 'toxin', 'blast', 'radiation', 'gas', 'magnetic', 'viral', 'corrosive']);

// conds = { kill, headshot, combo, statuses, other }
export function sumEffects(entries, conds = {}) {
  const totals = {};
  const elements = []; // [{k, v}] dans l'ordre des emplacements
  const umbralCount = entries.filter((e) => /Umbra/.test(e.mod.set || '')).length;
  const sorted = [...entries].sort((a, b) => a.pos - b.pos);
  for (const { mod, rank } of sorted) {
    const max = mod.max || 0;
    let f = max > 0 ? (rankOf(mod, rank) + 1) / (max + 1) : 1;
    if (umbralCount >= 2 && /Umbra/.test(mod.set || '') && mod.setVals) f *= 1 + (mod.setVals[umbralCount - 2] || 0);
    for (const e of mod.fx || []) {
      let v = e.v * f;
      const c = e.c;
      if (c) {
        if (c.t === 'kill') v = conds.kill ? v * (c.n || 1) : 0;
        else if (c.t === 'killPerStatus') v = conds.kill ? v * (c.n || 1) * (conds.statuses || 0) : 0;
        else if (c.t === 'perStatus') v *= conds.statuses || 0;
        else if (c.t === 'combo') v *= Math.max(0, (conds.combo || 1) - 1);
        else if (c.t === 'headshot' || c.t === 'aim') v = conds.headshot ? v : 0;
        else v = conds.other ? v : 0;
      }
      if (!v) continue;
      if (ELEMENT_KEYS.has(e.k)) elements.push({ k: e.k, v });
      totals[e.k] = (totals[e.k] || 0) + v;
    }
  }
  return { totals, elements };
}
