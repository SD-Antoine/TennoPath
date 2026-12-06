// Noms lisibles des codes de l'état du monde : types de mission (MT_…), chefs de sortie et
// d'Archonte, objets des marchands (packs de Varzia…).
import { S } from '../state.js';
import { missionFR, planetFR } from './constants.js';

const MT = {
  MT_SURVIVAL: 'Survival', MT_DEFENSE: 'Defense', MT_EXTERMINATION: 'Exterminate', MT_CAPTURE: 'Capture',
  MT_RESCUE: 'Rescue', MT_SABOTAGE: 'Sabotage', MT_INTEL: 'Spy', MT_TERRITORY: 'Interception',
  MT_EXCAVATE: 'Excavation', MT_MOBILE_DEFENSE: 'Mobile Defense', MT_ASSASSINATION: 'Assassination',
  MT_RETRIEVAL: 'Hijack', MT_ARTIFACT: 'Disruption', MT_EVACUATION: 'Defection', MT_ASSAULT: 'Assault',
  MT_HIVE: 'Hive Sabotage', MT_ALCHEMY: 'Alchemy', MT_ARENA: 'Arena', MT_PURSUIT: 'Pursuit', MT_RACE: 'Rush',
  MT_VOID_FLOOD: 'Void Flood', MT_VOID_CASCADE: 'Void Cascade', MT_ARMAGEDDON: 'Void Armageddon',
  MT_LANDSCAPE: 'Free Roam', MT_CORRUPTION: 'Void Flood', MT_ASCENSION: 'Ascension', MT_DEFAULT: 'Mission',
};
export const mtName = (code, node = null) => missionFR(MT[code] || node?.type || String(code || '').replace(/^MT_/, ''));

const BOSSES = {
  SORTIE_BOSS_AMAR: 'Archonte Amar', SORTIE_BOSS_NIRA: 'Archonte Nira', SORTIE_BOSS_BOREAL: 'Archonte Boreal',
  SORTIE_BOSS_RUK: 'Sargas Ruk', SORTIE_BOSS_VOR: 'Capitaine Vor', SORTIE_BOSS_HEK: 'Conseiller Vay Hek',
  SORTIE_BOSS_KELA: 'Kela De Thaym', SORTIE_BOSS_KRIL: 'Lieutenant Lech Kril', SORTIE_BOSS_TYL: 'Tyl Regor',
  SORTIE_BOSS_HYENA: 'Meute des Hyènes', SORTIE_BOSS_JACKAL: 'Chacal', SORTIE_BOSS_ALAD: 'Alad V',
  SORTIE_BOSS_AMBULAS: 'Ambulas', SORTIE_BOSS_NEF: 'Nef Anyo', SORTIE_BOSS_RAPTOR: 'Raptors',
  SORTIE_BOSS_PHORID: 'Phorid', SORTIE_BOSS_LEPHANTIS: 'Lephantis', SORTIE_BOSS_INFALAD: 'Alad V mutaliste',
  SORTIE_BOSS_CORRUPTED_VOR: 'Vor corrompu',
};
export const bossName = (code) => BOSSES[code] || String(code || '').replace(/^SORTIE_BOSS_/, '').toLowerCase().replace(/(^|_)(\w)/g, (m, a, b) => (a ? ' ' : '') + b.toUpperCase());

export const nodeOf = (id) => S.idx.nodes?.[id] || null;
export const nodeLabel = (id) => {
  const n = nodeOf(id);
  return n ? `${n.name} (${planetFR(n.planet)})` : String(id || '—');
};

const words = (s) => String(s).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');

// Nom d'un objet vendu : index des objets du jeu, sinon déduit de son identifiant.
// Packs de Varzia : « MPVSevagothHydroidPrimeDualPack » → Sevagoth Prime + Hydroid Prime.
export function itemName(uid) {
  const it = S.bundle?.items?.[uid];
  if (it?.n) return it.n;
  const last = String(uid || '').split('/').pop() || '';
  const pack = last.match(/^MPV(.+?)Prime(Single|Dual|Triple)?Pack$/);
  if (pack) {
    const names = words(pack[1]).split(' ').filter(Boolean);
    return names.map((n) => n + ' Prime').join(' + ') + ' (pack)';
  }
  const base = last.replace(/^MPV/, '').replace(/SentAccessories$/, 'SentinelAccessories').replace(/Blueprint$/, '');
  return words(base).trim() || uid;
}
export const itemImg = (uid) => S.bundle?.items?.[uid]?.i || null;
