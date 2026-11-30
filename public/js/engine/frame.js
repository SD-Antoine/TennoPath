// Statistiques d'une warframe modée et profils d'optimisation.
import { buildEntries, sumEffects } from './build.js';

export function computeFrame(item, build, modsById, conds = {}) {
  const { totals: t } = sumEffects(buildEntries(build, modsById), conds);
  const str = 1 + (t.str || 0);
  const dur = 1 + (t.dur || 0);
  const rng = 1 + (t.rng || 0);
  const eff = 1 + (t.eff || 0);
  const hp = item.hp * (1 + (t.hp || 0));
  const sh = item.sh * (1 + (t.sh || 0));
  const ar = item.ar * (1 + (t.ar || 0));
  const en = (item.energy ?? 0) * (1 + (t.en || 0));
  const dr = ar / (ar + 300); // réduction de dégâts Tenno : armure / (armure + 300)
  const ehp = hp / (1 - dr) + sh;
  return {
    str, dur, rng, eff,
    str4: str + (t.str4 || 0), // puissance du 4e pouvoir (Precision Intensify)
    costMult: Math.max(0.25, 2 - Math.min(eff, 1.75)),
    hp, sh, ar, en, dr, ehp,
    spd: (item.spd || 1) * (1 + (t.spd || 0)),
    cast: 1 + (t.cast || 0),
    auraArmor: t.aura_armor || 0,
    totals: t,
  };
}

export const FRAME_PROFILES = {
  power: { label: 'Puissance (dégâts des pouvoirs)', w: { str: 1, rng: 0.35, dur: 0.35, eff: 0.3, ehp: 0.15 } },
  zone: { label: 'Zone / contrôle', w: { rng: 1, dur: 0.6, str: 0.3, eff: 0.4, ehp: 0.15 } },
  duration: { label: 'Durée / buffs', w: { dur: 1, str: 0.6, rng: 0.3, eff: 0.4, ehp: 0.15 } },
  efficiency: { label: 'Efficacité / spam de pouvoirs', w: { eff: 1, str: 0.6, dur: 0.4, rng: 0.3, ehp: 0.15 } },
  tank: { label: 'Survie / tank', w: { ehp: 1, str: 0.3, dur: 0.3, eff: 0.3, rng: 0.1 } },
  balanced: { label: 'Équilibré', w: { str: 0.6, dur: 0.6, rng: 0.6, eff: 0.6, ehp: 0.4 } },
};

// Profil conseillé par warframe (nom de base). Les autres : "Équilibré".
const PRESET = {
  Saryn: 'power', Mesa: 'power', Khora: 'power', Nidus: 'power', Volt: 'power', Atlas: 'power',
  Excalibur: 'power', Garuda: 'power', Gyre: 'power', Styanax: 'power', Voruna: 'power', Kullervo: 'power',
  Dagath: 'power', Jade: 'power', Mirage: 'power', Ember: 'power', Xaku: 'power', Lavos: 'power',
  Octavia: 'zone', Nekros: 'zone', Nova: 'zone', Vauban: 'zone', Banshee: 'zone', Equinox: 'zone',
  Gauss: 'duration', Harrow: 'duration', Loki: 'duration', Ivara: 'duration', Limbo: 'duration',
  Titania: 'duration', Revenant: 'duration', Valkyr: 'duration', Chroma: 'duration', Wisp: 'balanced',
  Rhino: 'duration', Koumei: 'duration', Citrine: 'balanced', Protea: 'balanced',
  Trinity: 'efficiency', Oberon: 'efficiency', Ash: 'efficiency',
  Inaros: 'tank', Grendel: 'tank', Wukong: 'tank', Frost: 'tank', Hildryn: 'tank', Qorvex: 'tank',
  Caliban: 'tank', Sevagoth: 'balanced', Yareli: 'balanced', Baruuk: 'duration', Hydroid: 'zone',
  Zephyr: 'power', Nyx: 'zone', Mag: 'power', Nezha: 'duration',
};
export function defaultProfile(item) {
  const base = String(item.en || item.name).replace(/\s+(Prime|Umbra)$/i, '');
  return PRESET[base] || 'balanced';
}

// Score concave (rendements décroissants) ; minimums optionnels.
export function frameScore(stats, baseStats, profileKey, mins = {}) {
  const p = FRAME_PROFILES[profileKey] || FRAME_PROFILES.balanced;
  const u = (x) => Math.log(Math.max(0.05, x));
  let s = 0;
  s += (p.w.str || 0) * u(stats.str + 0.35 * (stats.str4 - stats.str));
  s += (p.w.dur || 0) * u(stats.dur);
  s += (p.w.rng || 0) * u(stats.rng);
  s += (p.w.eff || 0) * u(Math.min(stats.eff, 1.75));
  s += (p.w.ehp || 0) * u(stats.ehp / Math.max(1, baseStats.ehp));
  s += 0.02 * u(stats.en / Math.max(1, baseStats.en));
  for (const k of ['str', 'dur', 'rng', 'eff']) {
    if (mins[k] && stats[k] < mins[k]) s -= 5 * (mins[k] - stats[k]);
  }
  return s;
}
