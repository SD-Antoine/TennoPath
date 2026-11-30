// Icônes officielles du jeu (rangs de maîtrise, crédits, endo, platinum), téléchargées une fois depuis
// browse.wf, qui republie les textures du jeu, puis servies depuis le cache local.
// Toutes les icônes sont téléchargées ensemble : la requête ne révèle pas le rang du joueur.
import fs from 'node:fs';
import path from 'node:path';
import { CACHE_DIR, fetchWithTimeout } from './util.js';

const BASE = 'https://browse.wf';
const DIR = path.join(CACHE_DIR, 'icons');
fs.mkdirSync(DIR, { recursive: true });

// Noms des fichiers de rang (ExportTextIcons du jeu : RANK_0 à RANK_51 ; 31+ = rangs légendaires).
const RANK_NAMES = [
  'Unranked', 'Initiate', 'SilverInitiate', 'GoldInitiate', 'Novice', 'SilverNovice', 'GoldNovice',
  'Disciple', 'SilverDisciple', 'GoldDisciple', 'Seeker', 'SilverSeeker', 'GoldSeeker', 'Hunter',
  'SilverHunter', 'GoldHunter', 'Eagle', 'SilverEagle', 'GoldEagle', 'Tiger', 'SilverTiger', 'GoldTiger',
  'Dragon', 'SilverDragon', 'GoldDragon', 'Sage', 'SilverSage', 'GoldSage', 'Master', 'MiddleMaster', 'GrandMaster',
];
export const MAX_RANK_ICON = 51;
const ICONS = {
  credits: '/Lotus/Interface/Icons/Credits.png',
  endo: '/Lotus/Interface/Icons/EndoIconRenderSmall.png', // FUSION_POINTS dans ExportTextIcons
  platinum: '/Lotus/Interface/Icons/PlatinumCredits.png',
};
for (let r = 0; r <= MAX_RANK_ICON; r++) {
  const n = String(r).padStart(2, '0');
  ICONS['rank' + r] = `/Lotus/Interface/Icons/MasteryRanks/Rank${n}${RANK_NAMES[r] || ''}.png`;
}

const fileOf = (name) => path.join(DIR, name + '.png');
export const iconExists = (name) => Object.hasOwn(ICONS, name);

let job = null;
let lastFail = 0;
export function ensureIcons() {
  if (job) return job;
  const missing = Object.keys(ICONS).filter((n) => !fs.existsSync(fileOf(n)));
  if (!missing.length) return Promise.resolve();
  if (Date.now() - lastFail < 60000) return Promise.resolve(); // pas de nouvel essai immédiat hors ligne
  job = (async () => {
    let i = 0;
    let failed = 0;
    const worker = async () => {
      while (i < missing.length) {
        const name = missing[i++];
        try {
          const res = await fetchWithTimeout(BASE + ICONS[name], {}, 30000);
          if (!res.ok) throw new Error('HTTP ' + res.status);
          const buf = Buffer.from(await res.arrayBuffer());
          if (buf.subarray(0, 4).toString('latin1') !== '\x89PNG') throw new Error('pas une image PNG');
          fs.writeFileSync(fileOf(name), buf);
        } catch (e) {
          failed++;
          console.warn(`[icônes] ${name} : ${e.message}`);
        }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    if (failed) lastFail = Date.now();
  })().finally(() => {
    job = null;
  });
  return job;
}

// Chemin du fichier d'une icône (attend le téléchargement si besoin), ou null.
export async function iconFile(name) {
  if (!iconExists(name)) return null;
  const f = fileOf(name);
  if (!fs.existsSync(f)) await ensureIcons();
  return fs.existsSync(f) ? f : null;
}
