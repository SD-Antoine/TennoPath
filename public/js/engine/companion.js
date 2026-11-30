// Statistiques d'un compagnon modé (sentinelle, bête, MOA, molosse) et profils d'optimisation.
import { buildEntries, rankOf, companionModScope } from './build.js';

// Chances de doubler les ramassages par rang (données du jeu : non linéaires).
export const RETRIEVERS = {
  'loyal retriever': { res: true, cred: true, ranks: [3, 5, 7, 9, 11, 13] },
  'resourceful retriever': { res: true, cred: false, ranks: [5.5, 8, 10.5, 13, 15.5, 18] },
  'prosperous retriever': { res: false, cred: true, ranks: [5.5, 8, 10.5, 13, 15.5, 18] },
};

const NUM = '(\\d+(?:[.,]\\d+)?)';
const RULES = [
  [new RegExp(`^\\+${NUM}% Health$`, 'i'), 'hp'],
  [new RegExp(`^\\+${NUM}% Armor$`, 'i'), 'ar'],
  [new RegExp(`^\\+${NUM}% Shield Capacity$`, 'i'), 'sh'],
  [new RegExp(`Increase Health by \\+${NUM}% of Warframe's Max Health`, 'i'), 'linkHp'],
  [new RegExp(`Increase Max Armor by \\+${NUM}% of Warframe's Armor`, 'i'), 'linkAr'],
  [new RegExp(`Increase Shield by \\+${NUM}% of Warframe's Max Shield`, 'i'), 'linkSh'],
  [new RegExp(`^\\+${NUM}% Shield Recharge$`, 'i'), 'shRegen'],
  [new RegExp(`${NUM}m Loot Radar`, 'i'), 'radar', true],
  [new RegExp(`${NUM}m Companion Gather-Link`, 'i'), 'vacuum', true],
];

// Effets d'un mod de compagnon au rang max (valeurs en fraction, ou en mètres pour les rayons).
const cache = new Map();
function effects(m) {
  if (cache.has(m.id)) return cache.get(m.id);
  const out = [];
  for (const line of m.stats || []) {
    for (const part of String(line).split(/\s+\/\s+/)) {
      for (const [re, k, meters] of RULES) {
        const x = part.match(re);
        if (x) out.push({ k, v: parseFloat(x[1].replace(',', '.')) / (meters ? 1 : 100) });
      }
    }
  }
  cache.set(m.id, out);
  return out;
}

export function computeCompanion(item, build, modsById, owner = null) {
  const t = { hp: 0, ar: 0, sh: 0, linkHp: 0, linkAr: 0, linkSh: 0, shRegen: 0, radar: 0, vacuum: 0, lootRes: 0, lootCred: 0 };
  const precepts = [];
  for (const { mod, rank } of buildEntries(build, modsById)) {
    const r = rankOf(mod, rank);
    const retr = RETRIEVERS[String(mod.en || mod.name).toLowerCase()];
    if (retr) {
      const v = (retr.ranks[Math.min(r, retr.ranks.length - 1)] || 0) / 100;
      if (retr.res) t.lootRes += v;
      if (retr.cred) t.lootCred += v;
      continue;
    }
    const f = mod.max > 0 ? (r + 1) / (mod.max + 1) : 1;
    const fx = effects(mod);
    for (const e of fx) t[e.k] += e.v * f;
    const scope = companionModScope(mod, item);
    if (!fx.length && (scope === 'own' || scope === 'family')) precepts.push(mod);
  }
  const o = owner || { hp: 0, sh: 0, ar: 0 };
  // Les mods « Link » ajoutent une part des statistiques de la warframe (ils ne se cumulent pas
  // avec Enhanced Vitality / Metal Fiber : le jeu interdit de les équiper ensemble).
  const hp = item.hp * (1 + t.hp) + o.hp * t.linkHp;
  const sh = item.sh * (1 + t.sh) + o.sh * t.linkSh;
  const ar = item.ar * (1 + t.ar) + o.ar * t.linkAr;
  const dr = ar / (ar + 300);
  const ehp = hp / (1 - dr) + sh; // pas de réduction sur les boucliers pour les compagnons
  return { hp, sh, ar, dr, ehp, shRegen: t.shRegen, radar: t.radar, vacuum: t.vacuum, lootRes: t.lootRes, lootCred: t.lootCred, precepts, totals: t };
}

export const COMPANION_PROFILES = {
  survie: { label: 'Survie (PV effectifs)', w: { ehp: 1, regen: 0.15, loot: 0.2, vacuum: 0.05, radar: 0.02, precept: 0.03 } },
  butin: { label: 'Butin (doubler les ramassages, ramassage auto)', w: { ehp: 0.35, regen: 0.05, loot: 4, vacuum: 0.4, radar: 0.12, precept: 0.03 } },
  equilibre: { label: 'Équilibré', w: { ehp: 0.7, regen: 0.1, loot: 1.2, vacuum: 0.25, radar: 0.06, precept: 0.05 } },
};

// Score (plus grand = meilleur). Les préceptes (pouvoirs) ne sont pas chiffrables : ils comblent la place restante.
export function companionScore(stats, base, profile = 'equilibre') {
  const w = (COMPANION_PROFILES[profile] || COMPANION_PROFILES.equilibre).w;
  const u = (x) => Math.log(Math.max(0.05, x));
  let s = w.ehp * u(stats.ehp / Math.max(1, base.ehp));
  s += w.regen * Math.log1p(stats.shRegen);
  s += w.loot * (stats.lootRes + stats.lootCred) / 2;
  s += w.vacuum * Math.min(1, stats.vacuum / 13.5);
  s += w.radar * Math.min(1, stats.radar / 55);
  s += w.precept * stats.precepts.length;
  return s;
}

export const COMPANION_KIND_FR = {
  sentinel: 'Sentinelle', moa: 'MOA', hound: 'Molosse', kavat: 'Kavat', kubrow: 'Kubrow',
  charger: 'Chargeur Helminth', vulpaphyla: 'Vulpaphyla', predasite: 'Prédasite',
};
