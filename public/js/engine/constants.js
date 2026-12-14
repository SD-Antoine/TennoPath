// Constantes de jeu partagées (navigateur + serveur).
// Les fonctions « …FR » donnent le libellé dans la langue de l'interface : en anglais, le nom
// d'origine des données.
import { lang } from '../i18n.js';

const EN = () => lang() === 'en';

export const DAMAGE_TYPES = [
  'impact', 'puncture', 'slash',
  'heat', 'cold', 'electricity', 'toxin',
  'blast', 'radiation', 'gas', 'magnetic', 'viral', 'corrosive',
  'void', 'tau',
];
export const PHYSICAL = ['impact', 'puncture', 'slash'];
export const BASE_ELEMENTS = ['heat', 'cold', 'electricity', 'toxin'];

const DAMAGE_NAMES = {
  fr: {
    impact: 'Impact', puncture: 'Perforation', slash: 'Tranchant',
    heat: 'Feu', cold: 'Froid', electricity: 'Électrique', toxin: 'Poison',
    blast: 'Explosion', radiation: 'Radiation', gas: 'Gaz', magnetic: 'Magnétique',
    viral: 'Viral', corrosive: 'Corrosif', void: 'Néant', tau: 'Tau',
  },
  en: {
    impact: 'Impact', puncture: 'Puncture', slash: 'Slash',
    heat: 'Heat', cold: 'Cold', electricity: 'Electricity', toxin: 'Toxin',
    blast: 'Blast', radiation: 'Radiation', gas: 'Gas', magnetic: 'Magnetic',
    viral: 'Viral', corrosive: 'Corrosive', void: 'Void', tau: 'Tau',
  },
};
// Noms des types de dégâts dans la langue de l'interface
export const DAMAGE_FR = new Proxy(DAMAGE_NAMES.fr, { get: (o, k) => (EN() ? DAMAGE_NAMES.en : o)[k] });

// Combinaisons élémentaires (ordre indifférent).
export const COMBOS = {
  'cold+heat': 'blast',
  'electricity+toxin': 'corrosive',
  'heat+toxin': 'gas',
  'cold+electricity': 'magnetic',
  'cold+toxin': 'viral',
  'electricity+heat': 'radiation',
};
export function combine(a, b) {
  return COMBOS[[a, b].sort().join('+')] || null;
}
export const COMBO_PARTS = Object.fromEntries(
  Object.entries(COMBOS).map(([k, v]) => [v, k.split('+')]),
);

// Faiblesses par faction (Update 36+ : vulnérable x1,5 / résistant x0,5).
// Source : wiki officiel (Damage). Grineer vérifié mot pour mot ; autres d'après le tableau.
export const FACTIONS = {
  none: { name: 'Aucune (dégâts bruts)', weak: [], resist: [] },
  grineer: { name: 'Grineer', weak: ['impact', 'corrosive'], resist: [] },
  corpus: { name: 'Corpus', weak: ['puncture', 'magnetic'], resist: [] },
  infested: { name: 'Infestés', weak: ['slash', 'heat'], resist: [] },
  orokin: { name: 'Orokin / Corrompus', weak: ['puncture', 'viral'], resist: ['radiation'] },
  sentient: { name: 'Sentients', weak: ['cold', 'radiation'], resist: ['corrosive'] },
  murmur: { name: 'Murmure', weak: ['electricity', 'radiation'], resist: ['viral'] },
  narmer: { name: 'Narmer', weak: ['slash', 'toxin'], resist: ['magnetic'] },
  zariman: { name: 'Zariman', weak: ['void'], resist: [] },
  other: { name: 'Autre / Mixte', weak: [], resist: [] },
};

export function factionMultiplier(faction, type) {
  const f = FACTIONS[faction] || FACTIONS.none;
  if (f.weak.includes(type)) return 1.5;
  if (f.resist.includes(type)) return 0.5;
  return 1;
}

// Normalise le nom d'ennemi des données de nœuds vers une clé de faction.
export function normFaction(enemy) {
  const e = String(enemy || '').toLowerCase();
  if (!e) return 'other';
  if (e.includes('narmer')) return 'narmer';
  if (e.includes('grineer')) return 'grineer';
  if (e.includes('corpus')) return 'corpus';
  if (e.includes('infest')) return 'infested';
  if (e.includes('orokin') || e.includes('corrupted')) return 'orokin';
  if (e.includes('sentient')) return 'sentient';
  if (e.includes('murmur')) return 'murmur';
  if (e.includes('zariman')) return 'zariman';
  return 'other';
}

// Ennemis de référence (stats au niveau 1, données WFCD ; noms français du jeu).
export const ENEMIES = {
  none: [{ name: 'Cible neutre (1000 PV)', hp: 1000, sh: 0, ar: 0 }],
  grineer: [
    { name: 'Lancier', hp: 100, sh: 0, ar: 100 },
    { name: 'Artilleuse Lourde', hp: 300, sh: 0, ar: 500 },
    { name: 'Bombardier', hp: 300, sh: 0, ar: 500 },
  ],
  corpus: [
    { name: "Homme d'Équipage", hp: 60, sh: 150, ar: 0 },
    { name: "Homme d'Équipage d'Élite", hp: 60, sh: 200, ar: 0 },
  ],
  infested: [
    { name: 'Chargeur Infesté', hp: 80, sh: 0, ar: 0 },
    { name: 'Osprey Mutalist', hp: 200, sh: 0, ar: 0 },
  ],
  orokin: [
    { name: 'Lancier Corrompu', hp: 60, sh: 0, ar: 200 },
    { name: 'Artilleuse Lourde Corrompue', hp: 700, sh: 0, ar: 500 },
  ],
  sentient: [{ name: 'Battalyste', hp: 1150, sh: 0, ar: 250 }],
  murmur: [{ name: 'Thrall (approx.)', hp: 200, sh: 0, ar: 0 }],
  narmer: [{ name: 'Lancier Narmer (approx.)', hp: 100, sh: 0, ar: 100 }],
  zariman: [{ name: 'Ennemi du Zariman (approx.)', hp: 300, sh: 0, ar: 200 }],
  other: [{ name: 'Ennemi générique', hp: 300, sh: 0, ar: 200 }],
};

// Libellés français des données techniques (types d'armes, détentes, modes d'attaque, raretés).
const WEAPON_TYPE_FR = {
  Rifle: 'Fusil', Shotgun: 'Fusil à pompe', Sniper: 'Fusil de précision', Launcher: 'Lanceur', Bow: 'Arc',
  Pistol: 'Pistolet', 'Dual Pistols': 'Pistolets doubles', Throwing: 'Arme de lancer', Melee: 'Mêlée',
  Glaive: 'Glaive', 'Companion Weapon': 'Arme de compagnon',
};
export const weaponTypeFR = (t) => (EN() ? t : WEAPON_TYPE_FR[t]) || t || '—';
const TRIGGER_FR = {
  Auto: 'Automatique', Semi: 'Semi-automatique', Burst: 'Rafale', 'Auto Burst': 'Rafale automatique',
  Charge: 'Charge', Held: 'Continu', Active: 'Actif', Duplex: 'Duplex',
};
export const triggerFR = (t) => (EN() ? t : TRIGGER_FR[t]) || t || '';
const ATTACK_WORDS = [
  [/^Normal Attack$/i, 'Attaque normale'], [/^Heavy Slam Attack$/i, 'Attaque au sol lourde'], [/^Slam Attack$/i, 'Attaque au sol'],
  [/^Heavy Attack$/i, 'Attaque lourde'], [/^Slide Attack$/i, 'Attaque glissée'], [/^Wall Attack$/i, 'Attaque murale'],
  [/^Incarnon Form$/i, 'Forme Incarnon'], [/^Fully Spooled$/i, 'Cadence maximale'], [/^Fully Charged( Shot)?$/i, 'Charge complète'],
  [/^Uncharged( Shot)?$/i, 'Non chargé'], [/^Charged Shot$/i, 'Tir chargé'], [/^Charged Throw$/i, 'Lancer chargé'],
  [/^Quick Throw$/i, 'Lancer rapide'], [/^Explosion$/i, 'Explosion'], [/^Radial Attack$/i, 'Attaque radiale'],
  [/^Alt(ernate)? Fire$/i, 'Tir secondaire'], [/^Primary Fire$/i, 'Tir principal'], [/^Secondary Fire$/i, 'Tir secondaire'],
  [/^Burst( Fire)?$/i, 'Rafale'], [/^Auto$/i, 'Automatique'], [/^Semi-?Auto$/i, 'Semi-automatique'], [/^Beam$/i, 'Rayon'],
];
export function attackFR(name) {
  const s = String(name || '');
  if (EN()) return s;
  for (const [re, fr] of ATTACK_WORDS) if (re.test(s)) return fr;
  return s
    .replace(/\bCharged\b/gi, 'chargé').replace(/\bUncharged\b/gi, 'non chargé').replace(/\bShot\b/gi, 'tir')
    .replace(/\bExplosion\b/gi, 'explosion').replace(/\bImpact\b/gi, 'impact').replace(/\bAttack\b/gi, 'attaque')
    .replace(/\bThrow\b/gi, 'lancer').replace(/\bHeavy\b/gi, 'lourd').replace(/\bAlt\b/gi, 'secondaire') || s;
}
const RARITY_FR = { Common: 'Commun', Uncommon: 'Peu commun', Rare: 'Rare', Legendary: 'Légendaire', 'Very Common': 'Très commun', 'Ultra Rare': 'Ultra rare' };
export const rarityFR = (r) => (EN() ? r : RARITY_FR[r]) || r || '';

export const POLARITIES = ['madurai', 'vazarin', 'naramon', 'zenurik', 'unairu', 'penjaga', 'umbra'];
export const POLARITY_INFO = {
  madurai: { sym: 'V', name: 'Madurai' },
  vazarin: { sym: 'D', name: 'Vazarin' },
  naramon: { sym: '–', name: 'Naramon' },
  zenurik: { sym: '=', name: 'Zenurik' },
  unairu: { sym: 'Ʊ', name: 'Unairu' },
  penjaga: { sym: 'Y', name: 'Penjaga' },
  umbra: { sym: 'Ω', name: 'Umbra' },
  universal: { sym: '◇', name: 'Universelle' },
};

export const MISSION_TYPES_FR = {
  Survival: 'Survie', Defense: 'Défense', Exterminate: 'Extermination', Capture: 'Capture',
  Rescue: 'Sauvetage', Sabotage: 'Sabotage', Spy: 'Espionnage', Interception: 'Interception',
  Excavation: 'Excavation', 'Mobile Defense': 'Défense mobile', Assassination: 'Assassinat',
  Hijack: 'Détournement', Disruption: 'Perturbation', Defection: 'Défection', Assault: 'Assaut',
  'Infested Salvage': 'Récupération infestée', 'Hive Sabotage': 'Sabotage de ruche',
  Pursuit: 'Poursuite (Archwing)', Rush: 'Course (Archwing)', Skirmish: 'Escarmouche (Railjack)',
  Volatile: 'Volatile (Railjack)', Orphix: 'Orphix (Railjack)', 'Void Flood': 'Inondation du Néant',
  'Void Cascade': 'Cascade du Néant', 'Void Armageddon': 'Armageddon du Néant', Alchemy: 'Alchimie',
  'Mirror Defense': 'Défense miroir', Netracell: 'Netracell', Ascension: 'Ascension',
  Arena: 'Arène', 'Free Roam': 'Monde ouvert', Landscape: 'Monde ouvert', Caches: 'Caches (Sabotage)',
  Relay: 'Relais', Hive: 'Ruche', 'Orokin Sabotage': 'Sabotage Orokin', 'Ancient Retribution': 'Rétribution Ancienne',
  'The Perita Rebellion': 'La Rébellion de Perita', Netracells: 'Netracells', Extermination: 'Extermination',
};
export const missionFR = (t) => {
  if (!t) return '—';
  if (EN()) {
    const b = t.match(/^Level (\d+)\s*-\s*(\d+) (.+?) Bounty$/i);
    return b ? `${b[3]} bounty (lv. ${b[1]}–${b[2]})` : t;
  }
  if (MISSION_TYPES_FR[t]) return MISSION_TYPES_FR[t];
  const ds = t.match(/^Dark Sector (.+)$/);
  if (ds) return 'Secteur sombre – ' + (MISSION_TYPES_FR[ds[1]] || ds[1]);
  const aw = t.match(/^(.+) \(Archwing\)$/);
  if (aw) return (MISSION_TYPES_FR[aw[1]] || aw[1]).replace(/ \(Archwing\)$/, '') + ' (Archwing)';
  const b = t.match(/^Level (\d+)\s*-\s*(\d+) (.+?) Bounty$/i);
  if (b) return `Prime ${b[3]} (niv. ${b[1]}–${b[2]})`;
  return t;
};

export const PLANETS = [
  'Mercury', 'Venus', 'Earth', 'Lua', 'Mars', 'Phobos', 'Deimos', 'Ceres', 'Jupiter', 'Europa',
  'Saturn', 'Uranus', 'Neptune', 'Pluto', 'Sedna', 'Eris', 'Void', 'Kuva Fortress', 'Zariman',
  'Duviri', 'Höllvania', 'Earth Proxima', 'Venus Proxima', 'Saturn Proxima', 'Neptune Proxima',
  'Pluto Proxima', 'Veil Proxima', 'Sanctuary', 'Dark Refractory',
];
export const PLANETS_FR = {
  Mercury: 'Mercure', Venus: 'Vénus', Earth: 'Terre', Lua: 'Lua', Mars: 'Mars', Phobos: 'Phobos',
  Deimos: 'Deimos', Ceres: 'Cérès', Jupiter: 'Jupiter', Europa: 'Europe', Saturn: 'Saturne',
  Uranus: 'Uranus', Neptune: 'Neptune', Pluto: 'Pluton', Sedna: 'Sedna', Eris: 'Éris', Void: 'Néant',
  'Kuva Fortress': 'Forteresse Kuva', Zariman: 'Zariman', Duviri: 'Duviri', Höllvania: 'Höllvania',
  'Earth Proxima': 'Proxima de la Terre', 'Venus Proxima': 'Proxima de Vénus', 'Saturn Proxima': 'Proxima de Saturne',
  'Neptune Proxima': 'Proxima de Neptune', 'Pluto Proxima': 'Proxima de Pluton',
  'Veil Proxima': 'Proxima du Voile', Sanctuary: 'Sanctuaire', 'Dark Refractory': 'Réfractaire sombre',
};
export const planetFR = (p) => (EN() ? p : PLANETS_FR[p]) || p || '—';
