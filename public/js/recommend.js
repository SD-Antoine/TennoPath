// Recommandations : meilleur équipement du joueur contre une faction/niveau, warframes conseillées,
// modèle de durée des missions.
import { S, ownedRank } from './state.js';
import { newBuild, compatibleMods } from './engine/build.js';
import { computeWeapon, getAttack } from './engine/weapon.js';
import { autoConfigure } from './engine/optimizer.js';
import { baseFrameName } from './engine/build.js';

// Minutes par récompense (rotation ou fin de mission), pour un escouade correctement équipée.
export const MISSION_TIME = {
  Survival: 5, 'Dark Sector Survival': 5, Defense: 4.5, 'Dark Sector Defense': 4.5, Interception: 3.5, 'Dark Sector Interception': 3.5,
  Excavation: 2, 'Dark Sector Excavation': 2, Disruption: 3.5, 'Dark Sector Disruption': 3.5, 'Infested Salvage': 5, Defection: 5,
  'Void Flood': 4, 'Void Cascade': 5, 'Void Armageddon': 5, Alchemy: 4, 'Mirror Defense': 4, Conjunction: 5,
  Exterminate: 4, 'Dark Sector Exterminate': 4, Capture: 2.5, Rescue: 4, Sabotage: 5, 'Dark Sector Sabotage': 5, Spy: 6,
  'Mobile Defense': 6, 'Dark Sector Mobile Defense': 6, Assassination: 5, Hijack: 6, Assault: 6, 'Hive Sabotage': 6,
  Caches: 6, Pursuit: 4, Rush: 4, Skirmish: 12, Volatile: 15, Orphix: 4, Ascension: 6, Arena: 5, Netracell: 6,
};
const ENDLESS = /survival|defense|interception|excavation|disruption|salvage|defection|void flood|cascade|armageddon|alchemy|mirror|conjunction/i;
export const isEndless = (type) => ENDLESS.test(type || '') && !/mobile defense/i.test(type || '');
export const KILL_BASED = /exterminate|capture|assassination|sabotage|hijack|assault|rescue|spy|caches/i;
export const missionTime = (type) => MISSION_TIME[type] ?? (isEndless(type) ? 5 : 5);

// Part des récompenses par rotation en mission infinie (cycle A, A, B, C).
export const ROT_SHARE = { A: 0.5, B: 0.25, C: 0.25 };
// Missions à étapes (Espionnage / Caches) : chaque rotation est obtenue une fois par mission.
export const STAGED = /^(spy|caches)$/i;

const ROLES = {
  endless: ['Saryn', 'Mesa', 'Octavia', 'Khora', 'Wisp', 'Gauss', 'Revenant', 'Protea', 'Kullervo', 'Jade', 'Volt', 'Ember', 'Nidus', 'Garuda', 'Xaku'],
  speed: ['Volt', 'Gauss', 'Titania', 'Wukong', 'Sevagoth', 'Nezha', 'Loki', 'Ash', 'Ivara', 'Zephyr', 'Kullervo'],
  stealth: ['Loki', 'Ivara', 'Ash', 'Octavia', 'Banshee', 'Wukong'],
  defense: ['Frost', 'Limbo', 'Gara', 'Vauban', 'Khora', 'Octavia', 'Wisp', 'Saryn', 'Mesa', 'Protea'],
};
export const LOOT_FRAMES = {
  Nekros: 'Desecrate (4) : fouille les cadavres pour un butin supplémentaire (≈ +50 % en moyenne).',
  Khora: 'Augment « Pilfering Strangledome » : chaque ennemi piégé lâche du butin supplémentaire.',
  Hydroid: 'Augment « Pilfering Swarm » : les ennemis touchés par les tentacules lâchent du butin supplémentaire.',
  Ivara: 'Prowl (2) : permet de voler le butin des ennemis.',
};

export function roleFor(type) {
  if (/spy/i.test(type)) return 'stealth';
  if (/mobile defense|defection|rescue/i.test(type)) return 'defense';
  if (isEndless(type)) return /defense|interception|mirror/i.test(type) ? 'defense' : 'endless';
  return 'speed';
}

export function ownedFrameNames() {
  const out = new Map();
  for (const f of S.bundle.frames) if (S.player.owned.has(f.id)) out.set(baseFrameName(f.en || f.name), f);
  return out;
}

export function frameSuggestions(type) {
  const owned = ownedFrameNames();
  const list = ROLES[roleFor(type)];
  return list.map((n) => ({ name: n, owned: owned.has(n), frame: owned.get(n) || S.bundle.frames.find((f) => (f.en || f.name) === n) }));
}

export function lootSuggestions() {
  const owned = ownedFrameNames();
  return Object.entries(LOOT_FRAMES).map(([n, tip]) => ({ name: n, tip, owned: owned.has(n), frame: owned.get(n) || S.bundle.frames.find((f) => (f.en || f.name) === n) }));
}

// ---------------------------------------------------------------------------
const cache = new Map();

function potential(w) {
  const a = getAttack(w, 0);
  const tot = Object.values(a.dmg || {}).reduce((x, y) => x + y, 0);
  return tot * (w.ms || 1) * (1 + (a.cc || 0) * ((a.cd || 1) - 1)) * (a.fr || 1) * (1 + (a.sc || 0)) * (w.mr + 5);
}

/**
 * Meilleure arme possédée par catégorie contre une faction/niveau, avec les builds sauvegardés
 * du joueur ou une configuration automatique à partir de ses mods.
 */
const condsDefault = { kill: true, headshot: false, combo: 3, statuses: 2, other: false };

// Candidats (armes + builds) par faction : calculés une fois au niveau de référence 60.
function candidatesFor(faction) {
  const p = S.player;
  const key = `${faction}|${p.owned.size}|${p.mods.size}|${S.builds.length}`;
  if (cache.has(key)) return cache.get(key);
  const opts = { faction, level: 60, steelPath: false, enemyIdx: 0, conds: condsDefault };
  const modsSource = p.mods.size ? p.modsSource : 'all';
  const out = { modsSource, categories: {} };
  for (const cat of ['primary', 'secondary', 'melee']) {
    const owned = S.bundle.weapons.filter((w) => w.cat === cat && p.owned.has(w.id));
    const list = [];
    for (const sb of S.builds.filter((b) => b.kind === 'weapon' && S.idx.weapons[b.itemId]?.cat === cat)) {
      list.push({ weapon: S.idx.weapons[sb.itemId], build: sb.build, source: 'saved', name: sb.name, id: sb.id });
    }
    const top = owned.sort((a, b) => potential(b) - potential(a)).slice(0, 4);
    for (const w of top) {
      const comp = compatibleMods(S.bundle.mods, w, 'weapon');
      const pool = comp.regular
        .map((m) => (modsSource === 'all' ? { mod: m, rank: m.max } : ownedRank(m.id) != null ? { mod: m, rank: ownedRank(m.id) } : null))
        .filter(Boolean);
      if (!pool.length) continue;
      const build = autoConfigure({
        item: w, template: newBuild(w, 'weapon'), pools: { regular: pool, special: [], exilus: [] }, formaMax: 4,
        evaluate: (b) => computeWeapon(w, b, S.idx.mods, opts).vs.effective,
      });
      list.push({ weapon: w, build, source: 'auto' });
    }
    if (list.length) out.categories[cat] = list;
  }
  cache.set(key, out);
  return out;
}

export function bestLoadout(faction, level, sp = false) {
  const cand = candidatesFor(faction);
  const opts = { faction, level, steelPath: sp, enemyIdx: 0, conds: condsDefault };
  const out = { modsSource: cand.modsSource, categories: {} };
  for (const [cat, list] of Object.entries(cand.categories)) {
    out.categories[cat] = list
      .map((c) => ({ ...c, r: computeWeapon(c.weapon, c.build, S.idx.mods, opts) }))
      .sort((a, b) => b.r.vs.effective - a.r.vs.effective)
      .slice(0, 3);
  }
  return out;
}

// Facteur de difficulté : temps pour tuer l'ennemi de référence avec la meilleure arme.
export function powerFactor(loadout, type) {
  const best = Object.values(loadout.categories).flat().sort((a, b) => b.r.vs.effective - a.r.vs.effective)[0];
  if (!best) return { factor: 1, ttk: null, label: 'inconnue', best: null };
  const ttk = best.r.vs.ttk;
  let factor = 1;
  if (KILL_BASED.test(type || '')) factor = Math.min(3, Math.max(1, 1 + 0.7 * Math.log10(Math.max(1, ttk / 0.4))));
  const label = ttk < 0.5 ? 'confortable' : ttk < 2 ? 'correcte' : ttk < 6 ? 'difficile' : 'très difficile';
  return { factor, ttk, label, best };
}
