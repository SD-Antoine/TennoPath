// Téléchargement, mise en cache et préparation des données de jeu.
// Sources : WFCD warframe-items (exports officiels DE + wiki), WFCD worldstate-data,
// drops.warframestat.us (tables de drop officielles), warframe.market (liste des objets).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { CACHE_DIR, DATA_DIR, readJSON, writeJSON, fetchWithTimeout } from './util.js';
import { parseLuaData } from './lua.js';
import { parseModStats, cleanStat, DT_FR } from '../public/js/engine/modparse.js';
const cleanL = (s) => cleanStat(s, LANG === 'fr' ? DT_FR : undefined);
import { normFaction, PLANETS, planetFR } from '../public/js/engine/constants.js';

const WFI = 'https://raw.githubusercontent.com/WFCD/warframe-items/master/data/json/';
const WS = 'https://raw.githubusercontent.com/WFCD/warframe-worldstate-data/master/data/';
const DROPS = 'https://drops.warframestat.us/data/';
const PEP = 'https://raw.githubusercontent.com/calamity-inc/warframe-public-export-plus/senpai/';

// Langue d'affichage des noms d'objets (les noms anglais sont toujours conservés à côté) :
// celle de l'interface, choisie dans Paramètres. Les fichiers téléchargés sont les mêmes pour
// les deux langues (noms anglais + traductions françaises).
export let LANG = 'fr';
export function setDataLang(l) {
  LANG = l === 'en' ? 'en' : 'fr';
}

const SOURCES = {
  i18n: WFI + 'i18n/fr.json',
  Primary: WFI + 'Primary.json',
  Secondary: WFI + 'Secondary.json',
  Melee: WFI + 'Melee.json',
  Warframes: WFI + 'Warframes.json',
  Mods: WFI + 'Mods.json',
  Misc: WFI + 'Misc.json',
  Resources: WFI + 'Resources.json',
  Node: WFI + 'Node.json',
  Arcanes: WFI + 'Arcanes.json',
  Relics: WFI + 'Relics.json',
  Pets: WFI + 'Pets.json',
  Sentinels: WFI + 'Sentinels.json',
  SentinelWeapons: WFI + 'SentinelWeapons.json',
  Archwing: WFI + 'Archwing.json',
  ArchGun: WFI + 'Arch-Gun.json',
  ArchMelee: WFI + 'Arch-Melee.json',
  Fish: WFI + 'Fish.json',
  Enemy: WFI + 'Enemy.json',
  Quests: WFI + 'Quests.json',
  Skins: WFI + 'Skins.json',
  Glyphs: WFI + 'Glyphs.json',
  Sigils: WFI + 'Sigils.json',
  solNodes: WS + 'solNodes.json',
  missionRewards: DROPS + 'missionRewards.json',
  dropsSlim: DROPS + 'all.slim.json',
  wfmItemsI18n: 'https://api.warframe.market/v2/items', // en + langue choisie
  // Module de données des mods du wiki officiel : listes de mods incompatibles entre eux.
  wikiMods: 'https://wiki.warframe.com/w/Module:Mods/data?action=raw',
  // Armes modulaires (Zaw, kitguns), pièces de MOA / molosses, statistiques des warframes au rang 30.
  wikiModular: 'https://wiki.warframe.com/w/Module:Modular/data?action=raw',
  wikiWarframes: 'https://wiki.warframe.com/w/Module:Warframes/data?action=raw',
  // Exports officiels du jeu republiés par browse.wf : recettes de tous les schémas (composants
  // compris), récompenses et étapes des quêtes (objectifs détaillés de la liste à faire).
  ExportRecipes: PEP + 'ExportRecipes.json',
  ExportKeys: PEP + 'ExportKeys.json',
};
// Sources facultatives : l'application fonctionne sans (fonction réduite).
const OPTIONAL = new Set(['wikiMods', 'wikiModular', 'wikiWarframes', 'ExportRecipes', 'ExportKeys']);
// Conversion du texte téléchargé en JSON avant mise en cache.
const TRANSFORM = {
  wikiMods: (text) => JSON.stringify(parseWikiMods(text)),
  wikiModular: (text) => JSON.stringify(parseWikiModular(text)),
  wikiWarframes: (text) => JSON.stringify(parseWikiWarframes(text)),
};

const MAX_AGE_MS = 3 * 24 * 3600 * 1000;
// Un fichier par langue : passer de l'une à l'autre ne reconstruit rien s'il est récent.
const bundleFile = () => path.join(DATA_DIR, LANG === 'fr' ? 'bundle.json' : `bundle.${LANG}.json`);
const BUNDLE_VERSION = 23;

export const dataState = {
  status: 'idle',
  progress: { done: 0, total: Object.keys(SOURCES).length, current: '' },
  error: null,
  builtAt: null,
  bundle: null,
  bundleGz: null,
  drops: null, // index serveur des drops
  catalog: null, // quêtes et cosmétiques (page Profil, liste à faire)
  crafting: null, // recettes et quêtes (objectifs détaillés de la liste à faire)
};

async function download(name, url, force) {
  const file = path.join(CACHE_DIR, name + '.json');
  const fresh = fs.existsSync(file) && Date.now() - fs.statSync(file).mtimeMs < MAX_AGE_MS;
  if (fresh && !force) return file;
  try {
    const res = await fetchWithTimeout(url, { headers: { Accept: TRANSFORM[name] ? 'text/plain' : 'application/json', Language: name === 'wfmItemsI18n' ? 'fr' : 'en', Platform: 'pc' } }, 180000);
    if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
    let text = await res.text();
    if (TRANSFORM[name]) text = TRANSFORM[name](text);
    JSON.parse(text); // validation
    fs.writeFileSync(file, text);
  } catch (e) {
    if (fs.existsSync(file)) {
      console.warn(`[données] ${name} : échec du téléchargement, cache conservé (${e.message})`);
      return file;
    }
    if (OPTIONAL.has(name)) {
      console.warn(`[données] ${name} : indisponible (${e.message}), ignoré.`);
      return null;
    }
    throw e;
  }
  return file;
}

// Module Lua "Module:Mods/data" du wiki : { "Nom du mod": ["Mod incompatible", ...] }.
export function parseWikiMods(text) {
  const src = String(text).replace(/\r\n/g, '\n');
  const unq = (s) => s.replace(/\\(.)/g, '$1');
  const out = {};
  const re = /\n\t\t\["((?:[^"\\]|\\.)+)"\] = \{([\s\S]*?)\n\t\t\}/g;
  let m;
  while ((m = re.exec(src))) {
    const body = m[2];
    const inc = body.match(/\n\t\t\tIncompatible = \{([^}]*)\}/);
    if (!inc) continue;
    const name = unq((body.match(/\n\t\t\tName = "((?:[^"\\]|\\.)*)"/) || [])[1] || m[1]);
    const list = [...inc[1].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((x) => unq(x[1])).filter(Boolean);
    if (list.length) out[name] = list;
  }
  if (Object.keys(out).length < 50) throw new Error('module des mods du wiki illisible');
  return out;
}

// Module "Module:Modular/data" : composants de Zaw et de kitguns, pièces de MOA et de molosses.
export function parseWikiModular(text) {
  const m = parseLuaData(text);
  if (!m?.Zaw?.Strike || !m?.Zaw?.Grip) throw new Error('module des armes modulaires illisible');
  return { Zaw: m.Zaw, KitgunPrimary: m.KitgunPrimary || {}, KitgunSecondary: m.KitgunSecondary || {}, MOA: m.MOA || {}, Hound: m.Hound || {} };
}

// Module "Module:Warframes/data" : PV, boucliers et énergie au rang 30 (valeurs particulières).
export function parseWikiWarframes(text) {
  const w = parseLuaData(text)?.Warframes || {};
  const out = {};
  for (const f of Object.values(w)) {
    if (!f?.InternalName) continue;
    out[f.InternalName] = { h: f.Health, h30: f.HealthRank30, s: f.Shield, s30: f.ShieldRank30, e: f.Energy, e30: f.EnergyRank30 };
  }
  if (Object.keys(out).length < 50) throw new Error('module des warframes illisible');
  return out;
}

// Changement de langue : données de l'autre langue (relues si elles sont récentes, sinon
// reconstruites depuis les fichiers déjà téléchargés).
export async function switchDataLang(l) {
  const n = l === 'en' ? 'en' : 'fr';
  if (n === LANG && dataState.bundle) return;
  while (dataState.status === 'downloading' || dataState.status === 'building') await new Promise((r) => setTimeout(r, 300));
  setDataLang(n);
  dataState.bundle = null;
  await ensureData();
}

export async function ensureData({ force = false } = {}) {
  if (dataState.status === 'downloading' || dataState.status === 'building') return;
  dataState.error = null;
  try {
    // Bundle existant et récent : on le recharge directement.
    if (!force && !dataState.bundle) {
      const b = readJSON(bundleFile());
      const cacheOk = Object.keys(SOURCES).every((n) => OPTIONAL.has(n) || fs.existsSync(path.join(CACHE_DIR, n + '.json')));
      if (b && b.version === BUNDLE_VERSION && b.lang === LANG && cacheOk && Date.now() - b.builtAt < MAX_AGE_MS) {
        setBundle(b);
        const raw = loadCache();
        const T = buildTranslator(raw);
        dataState.drops = buildDropIndex(raw);
        dataState.catalog = buildCatalog(raw, T);
        dataState.crafting = buildCrafting(raw, T);
        dataState.status = 'ready';
        return;
      }
    }
    dataState.status = 'downloading';
    dataState.progress = { done: 0, total: Object.keys(SOURCES).length, current: '' };
    const entries = Object.entries(SOURCES);
    let i = 0;
    const worker = async () => {
      while (i < entries.length) {
        const [name, url] = entries[i++];
        dataState.progress.current = name;
        await download(name, url, force);
        dataState.progress.done++;
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    dataState.status = 'building';
    const raw = loadCache();
    const bundle = buildBundle(raw);
    writeJSON(bundleFile(), bundle);
    setBundle(bundle);
    const T = buildTranslator(raw);
    dataState.drops = buildDropIndex(raw);
    dataState.catalog = buildCatalog(raw, T);
    dataState.crafting = buildCrafting(raw, T);
    dataState.status = 'ready';
  } catch (e) {
    console.error('[données] erreur :', e);
    dataState.error = e.message;
    dataState.status = dataState.bundle ? 'ready' : 'error';
  }
}

function setBundle(b) {
  dataState.bundle = b;
  dataState.builtAt = b.builtAt;
  dataState.bundleGz = zlib.gzipSync(Buffer.from(JSON.stringify(b)));
}

function loadCache() {
  const raw = {};
  for (const name of Object.keys(SOURCES)) raw[name] = readJSON(path.join(CACHE_DIR, name + '.json'), []);
  return raw;
}


// ---------------------------------------------------------------------------
// Traductions : noms officiels localisés (WFCD i18n + warframe.market), anglais en repli
// ---------------------------------------------------------------------------
const SRC_ITEMS = ['Warframes', 'Primary', 'Secondary', 'Melee', 'Pets', 'Sentinels', 'SentinelWeapons', 'Archwing', 'ArchGun', 'ArchMelee', 'Arcanes', 'Misc', 'Resources', 'Fish', 'Mods'];
const BLUEPRINT = { fr: 'Schéma' };
const RELIC = { fr: (x) => `Relique ${x}` };
const CREDITS_CACHE = { fr: (n) => `Cache de ${n} crédits` };
const PART_FALLBACK = {
  fr: { Neuroptics: 'Neuroptiques', Chassis: 'Châssis', Systems: 'Systèmes', Barrel: 'Canon', Receiver: 'Culasse', Stock: 'Crosse', Blade: 'Lame', Handle: 'Poignée', Hilt: 'Garde', Guard: 'Garde', Head: 'Tête', Link: 'Lien', String: 'Corde', 'Upper Limb': 'Branche Supérieure', 'Lower Limb': 'Branche Inférieure', Grip: 'Poignée', Pouch: 'Sacoche', Stars: 'Étoiles', Disc: 'Disque', Boot: 'Botte', Gauntlet: 'Gantelet', Ornament: 'Ornement', Carapace: 'Carapace', Cerebrum: 'Cerveau', Harness: 'Harnais', Wings: 'Ailes', Buckle: 'Boucle', Band: 'Bande', Chain: 'Chaîne', Blades: 'Lames' },
};

const PAREN = {
  fr: { radiant: 'Éclatante', intact: 'Intacte', exceptional: 'Exceptionnelle', flawless: 'Impeccable', companion: 'compagnon', kubrow: 'Kubrow', kavat: 'Kavat' },
};
const BOOSTERS = {
  fr: {
    'Affinity Booster': "Booster d'Affinité", 'Credit Booster': 'Booster de Crédits', 'Resource Booster': 'Booster de Ressources',
    'Mod Drop Chance Booster': 'Booster de Chance de Drop de Mods', 'Resource Drop Chance Booster': 'Booster de Chance de Drop de Ressources',
  },
};

const EXTRA = {
  fr: {
    'Health Restore (Large)': 'Restauration de Santé (Grande)', 'Health Restore (Medium)': 'Restauration de Santé (Moyenne)',
    'Health Restore (Small)': 'Restauration de Santé (Petite)', 'Energy Restore (Large)': "Restauration d'Énergie (Grande)",
    'Energy Restore (Medium)': "Restauration d'Énergie (Moyenne)", 'Energy Restore (Small)': "Restauration d'Énergie (Petite)",
    'Omni Ammo Box': 'Boîte de Munitions Omni', 'Shield Restore (Large)': 'Restauration de Boucliers (Grande)',
    'Team Health Restore (Large)': "Restauration de Santé d'Équipe (Grande)", 'Team Energy Restore (Large)': "Restauration d'Énergie d'Équipe (Grande)",
    Credits: 'Crédits', 'Credits Cache': 'Cache de crédits',
  },
};
const RAILJACK = { fr: { Engines: 'Moteurs', Reactor: 'Réacteur', 'Shield Array': 'Réseau de Boucliers', Plating: 'Blindage' } };

function fmtInt(n) {
  return new Intl.NumberFormat(LANG === 'fr' ? 'fr-FR' : 'en-US').format(n).replace(/ | /g, ' ');
}

function buildTranslator(raw) {
  // En anglais, les noms d'origine des données servent tels quels.
  const L = LANG !== 'en' && raw.i18n && !Array.isArray(raw.i18n) ? raw.i18n : {};
  const en2l = new Map();
  const add = (en, loc) => {
    if (!en || !loc || /^- /.test(loc)) return;
    const k = String(en).toLowerCase();
    if (!en2l.has(k)) en2l.set(k, loc);
  };
  // 1) noms officiels warframe.market (formes exactes des plans, reliques, composants)
  const wfmL = {};
  for (const it of raw.wfmItemsI18n?.data || []) {
    const loc = it.i18n?.[LANG]?.name;
    if (loc) wfmL[it.slug] = loc;
    add(it.i18n?.en?.name, loc);
  }
  // 2) objets du jeu
  for (const src of SRC_ITEMS) for (const it of raw[src] || []) add(it.name, L[it.uniqueName]?.name);
  // 3) reliques
  for (const r of raw.Relics || []) {
    const m = r.name.match(/^(.+) Intact$/);
    if (m) add(m[1] + ' Relic', L[r.uniqueName]?.name || RELIC[LANG]?.(m[1]));
  }
  // 4) noms des composants ("Barrel" -> "- Canon"), appris depuis les données
  const partL = { ...(PART_FALLBACK[LANG] || {}) };
  // Pièce lue à la fin du nom interne : NidusHelmetComponent, VOLTHelmetComponent (Volt),
  // GlassChassisBlueprint (Gara)…
  const SUFFIX = [...Object.keys(PART_FALLBACK.fr), 'Helmet'].map((p) => [p.replace(/\s+/g, ''), p]).sort((a, b) => b[0].length - a[0].length);
  const partOf = (uid, parentEn) => {
    let last = String(uid).split('/').pop().replace(/(Component|Blueprint)$/, '');
    const base = parentEn.replace(/\s+/g, '');
    const own = last.toLowerCase().startsWith(base.toLowerCase());
    let part = own ? last.slice(base.length) : last.replace(/^.*Prime/, '');
    if (!own) {
      const k = SUFFIX.find(([s]) => last.endsWith(s) && last.length > s.length);
      if (k) part = k[1];
    }
    if (part === 'Helmet') part = 'Neuroptics';
    return part.replace(/([a-z])([A-Z])/g, '$1 $2').trim();
  };
  for (const src of SRC_ITEMS) {
    for (const it of raw[src] || []) {
      for (const c of it.components || []) {
        const loc = L[c.uniqueName]?.name;
        if (loc && /^- /.test(loc)) {
          const p = partOf(c.uniqueName, it.name);
          if (p && !partL[p]) partL[p] = loc.slice(2);
        }
      }
    }
  }
  const byUid = (uid, en) => L[uid]?.name || en;
  const nameOf = (en) => en2l.get(String(en || '').toLowerCase()) || null;
  // Traduit un libellé des tables de drop ("300X Ferrite", "Ash Prime Systems Blueprint", "Neo C7 Relic"...)
  const drop = (enRaw) => {
    const en = String(enRaw || '').trim();
    if (!en || LANG === 'en') return en;
    const direct = nameOf(en) || EXTRA[LANG]?.[en];
    if (direct) return direct;
    // Composants de Railjack : "Lavan Engines Mk Ii" -> "Moteurs Lavan Mk II"
    let rj = en.match(/^(Lavan|Vidar|Zetki|Sigma) (Engines|Reactor|Shield Array|Plating) Mk (I{1,3}|Iv|V)$/i);
    if (rj && RAILJACK[LANG]) return `${RAILJACK[LANG][rj[2]]} ${rj[1]} Mk ${rj[3].toUpperCase()}`;
    // "Abating Link (Trinity)", "Axi A21 Relic (Radiant)"
    let pm = en.match(/^(.+?) \(([^)]+)\)$/);
    if (pm) {
      const p = PAREN[LANG]?.[pm[2].toLowerCase()] || nameOf(pm[2]) || pm[2];
      return `${drop(pm[1])} (${p})`;
    }
    // "3 Day Resource Booster"
    pm = en.match(/^(\d+) Day (.+)$/);
    if (pm) return `${BOOSTERS[LANG]?.[pm[2]] || drop(pm[2])} (${pm[1]} ${LANG === 'fr' ? 'jours' : 'days'})`;
    if (BOOSTERS[LANG]?.[en]) return BOOSTERS[LANG][en];
    const { name, qty } = baseItemName(en);
    if (/^credits cache$/i.test(name)) return CREDITS_CACHE[LANG]?.(fmtInt(qty)) || en;
    if (qty > 1 || name !== en) {
      const base = drop(name);
      return `${fmtInt(qty)} × ${base}`;
    }
    let m = en.match(/^(.+) Relic$/);
    if (m) return RELIC[LANG]?.(m[1]) || en;
    m = en.match(/^(.+) Blueprint$/);
    if (m) {
      const inner = nameOf(m[1]) || partName(m[1]);
      return `${inner} (${BLUEPRINT[LANG] || 'Blueprint'})`;
    }
    return partName(en);
  };
  // "Mesa Neuroptics" -> "Mesa - Neuroptiques"
  const partName = (en) => {
    const parts = Object.keys(partL).sort((a, b) => b.length - a.length);
    for (const p of parts) {
      if (en.endsWith(' ' + p)) {
        const parent = en.slice(0, -p.length - 1);
        return `${nameOf(parent) || parent} - ${partL[p]}`;
      }
    }
    return nameOf(en) || en;
  };
  return { L, wfmL, byUid, nameOf, drop, partOf, partL };
}

// ---------------------------------------------------------------------------
// Construction du bundle envoyé au navigateur
// ---------------------------------------------------------------------------
const DMG_KEYS = ['impact', 'puncture', 'slash', 'heat', 'cold', 'electricity', 'toxin', 'blast', 'radiation', 'gas', 'magnetic', 'viral', 'corrosive', 'void', 'tau'];

function pickDamage(d) {
  const out = {};
  for (const k of DMG_KEYS) if (d && d[k] > 0) out[k] = +(+d[k]).toFixed(3);
  return out;
}

function modGroupForWeapon(cat, type) {
  if (cat === 'Primary') return type === 'Shotgun' ? 'shotgun' : 'rifle';
  if (cat === 'Secondary') return 'pistol';
  if (cat === 'Melee') return 'melee';
  return null;
}

// Armes robotiques (sentinelles, MOA) : elles acceptent les mods de leur classe d'arme.
function roboticClass(name) {
  if (/^Sweeper/i.test(name)) return { type: 'Shotgun', group: 'shotgun' };
  if (/Burst Laser/i.test(name)) return { type: 'Pistol', group: 'pistol' };
  if (/^Deconstructor/i.test(name)) return { type: 'Glaive', group: 'melee' };
  return { type: 'Rifle', group: 'rifle' };
}
function slimRobotic(w, T) {
  const s = slimWeapon(w, 'Primary', T);
  const c = roboticClass(w.name);
  return { ...s, cat: 'robotic', type: c.type, group: c.group, robotic: true };
}

// Compagnons : sentinelles, bêtes (kubrows, kavats, vulpaphylas, prédasites, chargeur helminth),
// MOA et molosses (modulaires : on garde la tête/le modèle, statistiques de base communes).
function companionKind(x) {
  const u = x.uniqueName;
  if (x.type === 'Sentinel') return 'sentinel';
  if (/MoaPetHead/.test(u)) return 'moa';
  if (/ZanukaPetPartHead/.test(u)) return 'hound';
  if (/InfestedCatbrow/.test(u)) return 'vulpaphyla';
  if (/PredatorKubrow/.test(u)) return 'predasite';
  if (/ChargerKubrow/.test(u)) return 'charger';
  if (/CatbrowPet/.test(u)) return 'kavat';
  if (/KubrowPet/.test(u)) return 'kubrow';
  return null;
}
function buildCompanions(raw, T) {
  const list = [
    ...(raw.Sentinels || []).filter((x) => x.type === 'Sentinel'),
    ...(raw.Pets || []).filter((x) => x.type === 'Pets'),
  ];
  const out = [];
  for (const x of list) {
    const kind = companionKind(x);
    if (!kind) continue;
    const modular = kind === 'moa' || kind === 'hound';
    out.push({
      id: x.uniqueName,
      name: T.byUid(x.uniqueName, x.name),
      en: x.name,
      img: x.imageName,
      kind,
      // MOA / molosse : 350 PV, 350 boucliers, 350 armure (wiki officiel) ; les pièces modifient un peu ces valeurs.
      hp: modular ? 350 : x.health || 0,
      sh: modular ? 350 : x.shield || 0,
      ar: modular ? 350 : x.armor || 0,
      pol: modular ? ['penjaga', 'penjaga', 'penjaga', 'penjaga'] : x.polarities || [],
      modular,
      prime: !!x.isPrime,
      mr: x.masteryReq || 0,
      wiki: x.wikiaUrl || null,
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, LANG));
}

function slimWeapon(w, cat, T) {
  const attacks = (w.attacks || [])
    .filter((a) => a.damage && Object.keys(a.damage).length)
    .map((a) => ({
      name: a.name,
      fr: a.speed ?? w.fireRate,
      cc: a.crit_chance != null ? a.crit_chance / 100 : w.criticalChance,
      cd: a.crit_mult ?? w.criticalMultiplier,
      sc: a.status_chance != null ? a.status_chance / 100 : w.procChance,
      shot: a.shot_type || null,
      dmg: pickDamage(a.damage),
      charge: a.charge_time || null,
    }));
  return {
    id: w.uniqueName,
    name: T.byUid(w.uniqueName, w.name),
    en: w.name,
    img: w.imageName,
    cat: cat.toLowerCase(),
    type: w.type,
    group: modGroupForWeapon(cat, w.type),
    mr: w.masteryReq || 0,
    prime: !!w.isPrime,
    vaulted: !!w.vaulted,
    dispo: w.disposition || null,
    pol: w.polarities || [],
    exPol: w.exilusPolarity || null,
    stPol: w.stancePolarity || null,
    cc: w.criticalChance || 0,
    cd: w.criticalMultiplier || 1,
    sc: w.procChance || 0,
    fr: w.fireRate || 1,
    ms: w.multishot || 1,
    mag: w.magazineSize || 0,
    rl: w.reloadTime || 0,
    trig: w.trigger || null,
    dmg: pickDamage(w.damage),
    attacks,
    range: w.range || null,
    maxRank: w.maxLevelCap || 30,
    wiki: w.wikiaUrl || null,
  };
}

// Statistiques au rang 30 (les builds supposent une warframe au rang maximum) : PV +100,
// boucliers +100, énergie +50 par rapport au rang 0, sauf valeurs particulières du wiki officiel.
function rank30(f, W) {
  const w = W?.[f.uniqueName] || {};
  const at30 = (r30, base, add) => (r30 != null ? r30 : base ? base + add : 0);
  return {
    hp: at30(w.h30, w.h ?? f.health ?? 0, 100),
    sh: at30(w.s30, w.s ?? f.shield ?? 0, 100),
    energy: at30(w.e30, w.e ?? f.power ?? 0, 50),
  };
}

function slimFrame(f, T, W) {
  const loc = T.L[f.uniqueName] || {};
  const r30 = rank30(f, W);
  const locAb = new Map((loc.abilities || []).map((a) => [a.abilityUniqueName, a]));
  return {
    id: f.uniqueName,
    name: T.byUid(f.uniqueName, f.name),
    en: f.name,
    img: f.imageName,
    type: f.type,
    hp: r30.hp,
    sh: r30.sh,
    ar: f.armor || 0,
    energy: r30.energy,
    spd: f.sprintSpeed || 1,
    pol: f.polarities || [],
    aura: f.aura || null,
    prime: !!f.isPrime,
    vaulted: !!f.vaulted,
    mr: f.masteryReq || 0,
    passive: loc.passiveDescription ? cleanL(loc.passiveDescription) : cleanStat(f.passiveDescription || ''),
    abilities: (f.abilities || []).map((a) => {
      const la = locAb.get(a.uniqueName);
      return { id: a.uniqueName, name: la?.abilityName || a.name, desc: la?.description ? cleanL(la.description) : cleanStat(a.description || '') };
    }),
    maxRank: f.maxLevelCap || 30,
    wiki: f.wikiaUrl || null,
  };
}

const MOD_TYPES = {
  'Warframe Mod': 'warframe',
  'Primary Mod': 'rifle',
  'Shotgun Mod': 'shotgun',
  'Secondary Mod': 'pistol',
  'Melee Mod': 'melee',
  'Stance Mod': 'stance',
  'Companion Mod': 'companion',
};
// Mods des griffes des bêtes (arme de compagnon non simulée) : gardés à part.
const CLAWS_COMPAT = new Set(['Claws', 'Kubrow Claws', 'Kavat Claws', 'Helminth Claws']);
const GENERIC_COMPAT = new Set(['WARFRAME', 'AURA', 'Rifle', 'Shotgun', 'Pistol', 'Melee', 'PRIMARY', 'ANY', 'Assault Rifle', 'Sniper', 'Bow', 'Thrown Melee', undefined, null, '']);

// Incompatibilités (symétriques) par nom anglais en minuscules, d'après le wiki.
function incompatMap(wiki) {
  const map = new Map();
  const link = (a, b) => {
    a = String(a).toLowerCase();
    b = String(b).toLowerCase();
    if (a === b) return;
    if (!map.has(a)) map.set(a, new Set());
    map.get(a).add(b);
  };
  for (const [n, list] of Object.entries(wiki && !Array.isArray(wiki) ? wiki : {})) {
    for (const o of list) {
      link(n, o);
      link(o, n);
    }
  }
  return map;
}

// Effets d'un mod au rang maximal (desc) et à chaque rang (dr, absent si identiques) : textes
// traduits, sinon anglais ; description générale pour les mods sans statistiques par rang.
function modTexts(m, T) {
  const lv = m.levelStats || [];
  const lvL = T.L[m.uniqueName]?.levelStats || [];
  const at = (i) => {
    const loc = (lvL[i]?.stats || []).map(cleanL).filter(Boolean);
    return loc.length ? loc : (lv[i]?.stats || []).map(cleanStat).filter(Boolean);
  };
  let desc = lv.length ? at(lv.length - 1) : [];
  if (!desc.length) {
    const d = T.L[m.uniqueName]?.description ? cleanL(T.L[m.uniqueName].description) : cleanStat(m.description || '');
    if (d) desc = [d];
  }
  let dr = null;
  if (lv.length > 1) {
    dr = lv.map((_, i) => at(i));
    if (dr.every((x) => x.join('|') === desc.join('|'))) dr = null;
  }
  return { desc, dr };
}

// Cartes des mods hors simulateur (Archwing, Necramech, Railjack, Parazon, variantes…) : de quoi
// les afficher partout (inventaire, liste à faire) avec leur illustration et leurs effets.
function modCardsOf(rawMods, simIds, T) {
  const out = {};
  for (const m of rawMods) {
    if (!m.uniqueName || simIds.has(m.uniqueName) || !/\/(Upgrades|Types\/Friendly\/Pets\/BeastWeapons\/Stances)\//.test(m.uniqueName)) continue;
    const { desc, dr } = modTexts(m, T);
    const c = { n: T.byUid(m.uniqueName, m.name), e: m.name, img: m.imageName || null, rar: m.rarity || null, pol: m.polarity || null, drain: m.baseDrain ?? null, max: m.fusionLimit ?? 0, d: desc };
    if (dr) c.dr = dr;
    out[m.uniqueName] = c;
  }
  return out;
}

function slimMods(mods, T, wiki) {
  const inc = incompatMap(wiki);
  const kept = mods.filter((m) => MOD_TYPES[m.type]
    && !/\/(Beginner|Intermediate|PvPMods|Randomized)\//.test(m.uniqueName)
    && !/Conclave/i.test(m.compatName || ''));
  // Dédoublonnage par nom : préférer la variante non "Expert" (les doublons Expert sont des variantes inédites).
  const byName = new Map();
  for (const m of kept) {
    const key = m.name.toLowerCase() + '|' + m.type;
    const prev = byName.get(key);
    if (!prev) { byName.set(key, m); continue; }
    const score = (x) => (/\/Expert\//.test(x.uniqueName) && !/^Primed/i.test(x.name) ? 0 : 2) + (x.drops?.length ? 1 : 0);
    if (score(m) > score(prev)) byName.set(key, m);
  }
  const out = [];
  for (const m of byName.values()) {
    const stats = (m.levelStats?.at(-1)?.stats || []).map(cleanStat);
    const texts = modTexts(m, T);
    let group = MOD_TYPES[m.type];
    if (m.compatName === 'AURA') group = 'aura';
    if (group === 'companion' && CLAWS_COMPAT.has(m.compatName)) group = 'claws';
    out.push({
      id: m.uniqueName,
      name: T.byUid(m.uniqueName, m.name),
      en: m.name,
      img: m.imageName,
      pol: m.polarity || null,
      rar: m.rarity || null,
      drain: m.baseDrain ?? 0,
      max: m.fusionLimit ?? 0,
      compat: m.compatName || null,
      group,
      util: !!(m.isUtility || m.isExilus),
      aug: group !== 'companion' && group !== 'claws' && !GENERIC_COMPAT.has(m.compatName) ? m.compatName : null,
      set: m.modSet || null,
      setVals: m.modSetValues || null,
      stats, // anglais : sert au calcul des effets
      desc: texts.desc.length ? texts.desc : stats, // affichage (rang maximal)
      dr: texts.dr || undefined, // affichage, rang par rang (index = rang)
      fx: parseModStats(m.levelStats?.at(-1)?.stats || []),
      tr: !!m.tradable,
      prime: !!m.isPrime,
      wiki: m.wikiaUrl || null,
      inc: inc.has(m.name.toLowerCase()) ? [...inc.get(m.name.toLowerCase())] : undefined, // mods incompatibles (anglais)
    });
  }
  return out;
}

// Catégories de cosmétiques (page Profil). Les objets exclus du Codex ne sont pas comptés.
const COSMETIC_GROUPS = [
  ['skin', 'Skins (warframes, armes, compagnons)'], ['helmet', 'Casques'], ['syandana', 'Syandanas et capes'],
  ['armor', 'Armures'], ['ephemera', 'Éphémères'], ['operator', 'Opérateur et Drifter'], ['emote', 'Emotes'],
  ['palette', 'Palettes de couleurs'], ['fur', 'Fourrures de compagnon'], ['glyph', 'Glyphes'], ['sigil', 'Sceaux'],
  ['deco', 'Décorations de vaisseau'], ['other', 'Autres (emblèmes, thèmes)'],
];
function cosmeticGroup(x) {
  const u = x.uniqueName || '';
  const t = x.type || '';
  if (t === 'Glyph') return 'glyph';
  if (t === 'Sigil' || /\/Sigils\//.test(u)) return 'sigil';
  if (t === 'Ship Decoration') return 'deco';
  if (t === 'Emotes') return 'emote';
  if (t === 'Color Palette') return 'palette';
  if (/^Fur/.test(t)) return 'fur';
  if (/^Theme|Themes|Note Packs|Arcade|Misc/.test(t) || /Clan|Emblem|Badge/i.test(u)) return 'other';
  if (/Scarves|Syandana|Cape/i.test(u)) return 'syandana';
  if (/Helmet/i.test(u)) return 'helmet';
  if (/\/Armor\/|Armour|ArmArmor|LegArmor|ChestArmor/i.test(u)) return 'armor';
  if (/Ephemera|\/Effects\//i.test(u) || /Ephemera/i.test(x.name || '')) return 'ephemera';
  if (/\/Skins\/Operator\//.test(u)) return 'operator';
  return 'skin';
}

const QUEST_EXCLUDE = /^(Clan Key|Mutalist Alad V Assassinate)$/i;
const titleCase = (s) => (s === s.toUpperCase() ? s.charAt(0) + s.slice(1).toLowerCase() : s);

function buildQuests(raw, T) {
  const hex = (raw.Quests || []).find((q) => q.name === 'The Hex');
  const hexName = hex ? titleCase(T.byUid(hex.uniqueName, hex.name)) : 'The Hex';
  return (raw.Quests || [])
    .filter((q) => !QUEST_EXCLUDE.test(q.name))
    .map((q) => {
      let name = titleCase(T.byUid(q.uniqueName, q.name));
      if (q.name === 'The Hex Finale') name = `${hexName} : ${name}`;
      return { id: q.uniqueName, name, en: q.name, img: q.imageName || null };
    })
    .sort((a, b) => a.name.localeCompare(b.name, LANG));
}

function buildCatalog(raw, T) {
  const groups = Object.fromEntries(COSMETIC_GROUPS.map(([k, label]) => [k, { key: k, label, uids: [] }]));
  for (const src of ['Skins', 'Glyphs', 'Sigils']) {
    for (const x of raw[src] || []) {
      if (x.excludeFromCodex || !x.uniqueName) continue;
      groups[cosmeticGroup(x)].uids.push(x.uniqueName);
    }
  }
  // Bannière du tableau de bord : image des glyphes et nom des titres (honorias) équipés.
  const glyphs = {};
  for (const g of raw.Glyphs || []) if (g.uniqueName && g.imageName) glyphs[g.uniqueName] = { img: g.imageName, name: T.L[g.uniqueName]?.name || g.name };
  const titles = {};
  for (const [uid, v] of Object.entries(T.L)) if (uid.startsWith('/Lotus/Types/Items/Titles/') && v?.name) titles[uid] = v.name;
  // Les données ne donnent le nom des titres qu'en traduction : en anglais, nom tiré de l'identifiant.
  if (LANG === 'en') for (const uid of Object.keys(raw.i18n || {})) if (uid.startsWith('/Lotus/Types/Items/Titles/') && !titles[uid]) titles[uid] = uid.split('/').pop().replace(/^Title/, '').replace(/([a-z])([A-Z])/g, '$1 $2') + ' Honoria';
  return { quests: buildQuests(raw, T), cosmetics: COSMETIC_GROUPS.map(([k]) => groups[k]).filter((g) => g.uids.length), glyphs, titles };
}

// Recettes (schéma -> objet fabriqué et ingrédients) et quêtes (étapes, missions, récompenses),
// pour les objectifs détaillés. Sans les exports de browse.wf, on se contente des recettes
// principales connues de WFCD (sans les matériaux des composants ni les quêtes).
// Catégories d'objets qui peuvent devenir un objectif détaillé.
export const GOAL_CATS = new Set(['Warframe', 'Primaire', 'Secondaire', 'Mêlée', 'Compagnon', 'Sentinelle', 'Arme de sentinelle', 'Archwing', 'Arch-Gun', 'Arch-Mêlée', 'Necramech', 'Composant']);

function buildCrafting(raw, T) {
  const obj = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});
  const recipes = new Map(); // schéma -> { res, credits, time, ing: [{ uid, n }], buy }
  const byResult = new Map(); // objet fabriqué -> schéma
  // Ingrédients répétés (ex. deux Bronco Prime pour l'Akbronco Prime) : une seule ligne, quantités additionnées.
  const merge = (list) => {
    const m = new Map();
    for (const g of list) if (g.uid) m.set(g.uid, (m.get(g.uid) || 0) + g.n);
    return [...m].map(([uid, n]) => ({ uid, n }));
  };
  for (const [bp, r] of Object.entries(obj(raw.ExportRecipes))) {
    if (!r?.resultType || !Array.isArray(r.ingredients)) continue;
    recipes.set(bp, {
      res: r.resultType,
      credits: r.buildPrice || 0,
      time: r.buildTime || 0,
      ing: merge(r.ingredients.map((g) => ({ uid: g?.ItemType, n: g?.ItemCount || 1 }))),
      buy: !r.excludeFromMarket && r.creditsCost ? r.creditsCost : null, // prix du schéma au marché, en crédits
      cost: r.creditsCost || null, // prix de rachat (schémas de quête, une fois la quête terminée)
    });
    // Une seule recette par objet : la première, sauf si une autre n'est pas une recherche de ressource.
    if (!byResult.has(r.resultType) || /\/Recipes\/Components\//.test(byResult.get(r.resultType))) byResult.set(r.resultType, bp);
  }
  // Noms anglais (clés des tables de drop) : « Nidus Chassis Blueprint », « Braton Prime Barrel »…
  // La pièce se lit à la fin du nom interne (GlassHelmetComponent : Gara, Neuroptics).
  const partKeys = [...new Set([...Object.keys(PART_FALLBACK.fr), ...Object.keys(T.partL), 'Helmet'])]
    .map((p) => [p.replace(/\s+/g, ''), p === 'Helmet' ? 'Neuroptics' : p])
    .sort((a, b) => b[0].length - a[0].length);
  const partEn = (uid, parentEn) => {
    const last = String(uid).split('/').pop().replace(/(Component|Blueprint)$/, '');
    const k = partKeys.find(([s]) => last.endsWith(s) && last.length > s.length);
    return k ? k[1] : T.partOf(uid, parentEn);
  };
  const en = new Map();
  const owner = new Map(); // composant -> objet dont il fait partie (VOLTHelmetComponent : Volt)
  const sure = new Set(); // composants dont le propriétaire est reconnu à son nom
  for (const src of SRC_ITEMS) {
    for (const it of raw[src] || []) {
      if (!it.uniqueName || !it.name) continue;
      if (!en.has(it.uniqueName)) en.set(it.uniqueName, it.name);
      const comps = it.components || [];
      for (const c of comps) {
        const u = c.uniqueName || '';
        if (!/\/Recipes\//.test(u)) continue;
        const mine = ownsComponent(it, u);
        if (en.has(u) && (!mine || sure.has(u))) continue;
        if (/Blueprint$/.test(u)) {
          en.set(u, `${it.name} Blueprint`);
          continue;
        }
        const part = partEn(u, it.name);
        const name = part && part !== it.name.replace(/\s+/g, '') ? `${it.name} ${part}` : it.name;
        en.set(u, name);
        owner.set(u, it.uniqueName);
        if (mine) sure.add(u);
        if (/Component$/.test(u)) en.set(u.replace(/Component$/, 'Blueprint'), `${name} Blueprint`);
      }
      // Recette principale d'après WFCD si les exports de browse.wf sont indisponibles
      const main = comps.find((c) => /Blueprint$/.test(c.uniqueName || ''));
      if (main && !byResult.has(it.uniqueName)) {
        recipes.set(main.uniqueName, {
          res: it.uniqueName,
          credits: it.buildPrice || 0,
          time: it.buildTime || 0,
          ing: merge(comps.filter((c) => c !== main).map((c) => ({ uid: c.uniqueName, n: c.itemCount || 1 }))),
          buy: null,
          cost: null,
        });
        byResult.set(it.uniqueName, main.uniqueName);
      }
    }
  }
  // Quêtes : nombre d'étapes, étapes qui sont des missions, objets donnés.
  const quests = new Map();
  const questFor = new Map(); // objet (souvent un schéma) -> quête qui le donne
  const store = (u) => String(u || '').replace('/StoreItems/', '/');
  for (const [qid, q] of Object.entries(obj(raw.ExportKeys))) {
    if (!Array.isArray(q?.chainStages)) continue;
    const keyed = [];
    const gives = (q.rewards || []).map((r) => store(r.itemType)).filter(Boolean);
    q.chainStages.forEach((s, i) => {
      if (s?.key) keyed.push(i);
      // Objets donnés pendant la quête, ou joints à un message de la boîte de réception (Gara…)
      const extra = [...(s?.itemsToGiveWhenTriggered || []), ...(s?.messageToSendWhenTriggered?.attachments || [])];
      for (const g of extra) if (/\/Recipes\//.test(store(g))) gives.push(store(g));
    });
    quests.set(qid, { stages: q.chainStages.length, keyed, gives });
    for (const u of gives) if (!questFor.has(u)) questFor.set(u, qid);
  }
  const questNames = {};
  for (const q of buildQuests(raw, T)) questNames[q.id] = q.name;
  return { recipes, byResult, en, owner, quests, questFor, questNames, full: recipes.size > 1000 };
}

// Ressources de planète : on lit "Location: ..." dans la description.
const NON_MISSION = /bount|fishing|mining|conservation|deepmine|event|plains|vallis|drift|duviri|railjack|murex|juggernaut|fomorian|dojo|nightwave|kubrow|kavat|cetus|fortuna|necralisk|derelict|vault|syndicate|requiem|eximus|storage container|archimedea|sanctum|zariman bount/i;

function planetResources(misc, resources, T) {
  const res = [];
  const seen = new Set();
  for (const r of [...misc, ...resources]) {
    // Éris s'appelle « Eris Mortem » dans les descriptions récentes (Neurodes, Oxium, Plastides…).
    const loc = (r.description || '').match(/Locations?:?\s*([^\n]+)/i)?.[1]?.replace(/\bEris Mortem\b/gi, 'Eris');
    if (!loc || seen.has(r.name)) continue;
    const planets = PLANETS.filter((p) => new RegExp(`\\b${p}\\b`, 'i').test(loc));
    if (!planets.length) continue;
    const excavation = /excavation/i.test(loc);
    const nonMission = NON_MISSION.test(loc) && !excavation;
    if (nonMission) continue;
    // Le texte ne doit contenir que des planètes (ex. "Mercury, Earth, Lua, and the Void").
    let rest = loc;
    for (const p of planets) rest = rest.replace(new RegExp(`\\b${p}\\b`, 'gi'), '');
    rest = rest.replace(/\b(and|the|missions?|in|on|excavation|from|enemies)\b/gi, '').replace(/[\s,.;()]+/g, '');
    if (rest.length) continue;
    seen.add(r.name);
    const where = planets.map((p) => planetFR(p)).join(', ');
    res.push({
      id: r.uniqueName,
      name: T.byUid(r.uniqueName, r.name),
      en: r.name,
      img: r.imageName,
      planets,
      only: excavation ? 'Excavation' : null,
      loc: excavation ? `Missions d'excavation : ${where}` : where,
    });
  }
  return res;
}

function parseRewardList(list, T) {
  return (list || []).map((x) => ({ item: x.itemName, l: T.drop(x.itemName), chance: x.chance, rarity: x.rarity }));
}

// Noms de planète des tables de drop qui diffèrent de solNodes : Éris est devenue « Eris Mortem »
// en jeu, les nœuds Railjack du Voile sont sur « Veil » dans solNodes.
const DROP_PLANET = { 'Eris Mortem': 'Eris' };
const REWARD_PLANET = { ...DROP_PLANET, 'Veil Proxima': 'Veil' };

function buildNodes(raw, planetRes, T) {
  const nodeMeta = new Map((raw.Node || []).map((n) => [n.uniqueName, n]));
  // Récompenses par « planète/nœud » de solNodes, casse ignorée (« Kala-Azar », « StöFler »).
  const rewardsOf = new Map();
  for (const [p, list] of Object.entries(raw.missionRewards?.missionRewards || {})) {
    for (const [n, v] of Object.entries(list || {})) {
      rewardsOf.set(`${p}/${n}`.toLowerCase(), v);
      if (REWARD_PLANET[p]) rewardsOf.set(`${REWARD_PLANET[p]}/${n}`.toLowerCase(), v);
    }
  }
  // Types de mission de la carte classique : ceux des nœuds de l'export officiel (Node.json).
  const official = nodeMeta.size > 100;
  const regularTypes = new Set();
  for (const [id, sn] of Object.entries(raw.solNodes || {})) if (nodeMeta.has(id) && sn.type) regularTypes.add(sn.type);
  const nodes = [];
  for (const [id, sn] of Object.entries(raw.solNodes || {})) {
    const m = String(sn.value || '').match(/^(.*) \(([^)]*)\)$/);
    if (!m) continue;
    const [, name, solPlanet] = m;
    // Nœuds Railjack : régions Proxima (« Earth Proxima »…), à part de la carte des planètes.
    const railjack = /^CrewBattleNode/.test(id);
    const planet = railjack ? `${solPlanet} Proxima` : solPlanet;
    const meta = nodeMeta.get(id);
    const mr = rewardsOf.get(`${solPlanet}/${name}`.toLowerCase());
    const type = sn.type || mr?.gameMode || null;
    if (!type || /relay/i.test(type)) continue;
    // Hors de la carte actuelle : nœuds retirés du jeu, que solNodes garde (souvent avec le type
    // « Ancient Retribution ») alors que l'export officiel ne les a plus et qu'aucun joueur ne les
    // termine, et doublons de nœuds d'événement. Les nœuds à part (Railjack, Ascension,
    // Netracells…) ne sont pas dans l'export officiel : on les garde.
    if (!meta && !railjack && (/^Ancient Retribution$/i.test(type) || /^EventNode/i.test(id) || (official && regularTypes.has(type)))) continue;
    let rewards = null;
    if (mr?.rewards) {
      rewards = Array.isArray(mr.rewards)
        ? { '—': parseRewardList(mr.rewards, T) }
        : Object.fromEntries(Object.entries(mr.rewards).map(([k, v]) => [k, parseRewardList(v, T)]));
    }
    const resources = planetRes
      .filter((r) => r.planets.includes(planet) && (!r.only || type.includes(r.only)))
      .map((r) => r.en);
    nodes.push({
      id,
      name: T.L[id]?.name || name,
      en: name,
      planet,
      type,
      enemy: sn.enemy || null,
      faction: normFaction(sn.enemy),
      min: meta?.minEnemyLevel ?? null,
      max: meta?.maxEnemyLevel ?? null,
      mr: meta?.masteryReq || 0,
      darkSector: /dark sector/i.test(type),
      rewards,
      resources, // noms anglais (clés) ; libellés dans planetResources
    });
  }
  return nodes;
}

// Le composant fait-il partie de cet objet ? (NidusHelmetComponent : Nidus ; VOLTHelmetComponent : Volt)
function ownsComponent(it, uid) {
  const file = String(uid || '').split('/').pop().toLowerCase();
  const byName = String(it.name || '').replace(/\s+/g, '').toLowerCase();
  const byUid = String(it.uniqueName || '').split('/').pop().toLowerCase();
  return (!!byName && file.startsWith(byName)) || (!!byUid && file.startsWith(byUid));
}

function buildItemIndex(raw, market, T) {
  const idx = {};
  const add = (uid, en, loc, cat, img, extra = {}) => {
    if (!uid || idx[uid]) return;
    const e = { n: loc || en, c: cat, i: img || null, ...extra };
    if (en && en !== e.n) e.e = en;
    idx[uid] = e;
  };
  const cats = {
    Warframes: 'Warframe', Primary: 'Primaire', Secondary: 'Secondaire', Melee: 'Mêlée', Pets: 'Compagnon',
    Sentinels: 'Sentinelle', SentinelWeapons: 'Arme de sentinelle', Archwing: 'Archwing', ArchGun: 'Arch-Gun',
    ArchMelee: 'Arch-Mêlée', Arcanes: 'Arcane', Misc: 'Divers', Resources: 'Ressource', Fish: 'Poisson',
  };
  // 1) objets de premier niveau
  for (const [src, cat] of Object.entries(cats)) {
    for (const it of raw[src] || []) {
      let c = cat;
      if (src === 'Warframes' && it.type === 'Necramech') c = 'Necramech';
      if (src === 'Misc' || src === 'Resources') {
        const u = it.uniqueName || '';
        if (/\/Gems\//.test(u)) c = 'Gemme';
        else if (/\/Fish\//.test(u)) c = 'Poisson';
        else if (/\/Projections\//.test(u)) c = 'Relique';
        else if (/\/(MiscItems|Items\/Research|Items\/Plants|Items\/Eidolon|SentientShards|Items\/Deimos|Items\/Gardening)\//.test(u) || /Resource/i.test(it.type || '')) c = 'Ressource';
        else c = 'Divers';
      }
      add(it.uniqueName, it.name, T.byUid(it.uniqueName, it.name), c, it.imageName, { t: it.type || null, tr: !!it.tradable, p: !!it.isPrime, mr: it.masteryReq || 0, max: it.maxLevelCap || null, m: !!it.masterable });
    }
  }
  // 2) composants et plans : nom officiel warframe.market si disponible, sinon composé
  const bp = BLUEPRINT[LANG] || 'Blueprint';
  const addComp = (uid, parent, isPrime, isBlueprintOfComp) => {
    if (!uid || idx[uid]) return;
    const slug = market.byRef[uid];
    const enName = slug && market.names[slug] ? market.names[slug] : null;
    const isBp = /Blueprint$/.test(uid);
    let loc = slug && T.wfmL[slug] ? T.wfmL[slug] : null;
    if (!loc) {
      const parentL = T.byUid(parent.uniqueName, parent.name);
      const compUid = isBlueprintOfComp ? uid.replace(/Blueprint$/, 'Component') : uid;
      const partLoc = T.L[compUid]?.name;
      const part = T.partOf(uid, parent.name);
      let base;
      if (partLoc && /^- /.test(partLoc)) base = `${parentL} ${partLoc}`;
      else if (!part || part === parent.name.replace(/\s+/g, '')) base = parentL;
      else base = LANG === 'en' ? `${parentL} ${part}` : `${parentL} - ${T.partL[part] || part}`;
      loc = isBp ? (LANG === 'en' ? `${base} Blueprint` : `${base} (${bp})`) : base;
    }
    add(uid, enName || uid.split('/').pop(), loc, isBp ? 'Plan' : 'Composant', null, { tr: !!slug, p: isPrime });
  };
  // Un composant peut servir à plusieurs objets (les Neuroptiques de Volt entrent dans la recette de
  // Chroma) : on le nomme d'abord d'après l'objet dont il fait partie, puis d'après les autres.
  for (const pass of [true, false]) {
    for (const src of Object.keys(cats)) {
      for (const it of raw[src] || []) {
        for (const comp of it.components || []) {
          if (pass && !ownsComponent(it, comp.uniqueName)) continue;
          addComp(comp.uniqueName, it, !!it.isPrime, false);
          // Plans des composants (ex. ...HelmetComponent -> ...HelmetBlueprint), présents dans l'inventaire
          if (/Component$/.test(comp.uniqueName || '')) addComp(comp.uniqueName.replace(/Component$/, 'Blueprint'), it, !!it.isPrime, true);
        }
      }
    }
  }
  // Mods (avant les objets du marché : nom traduit, illustration et catégorie « Mod »)
  for (const m of raw.Mods || []) add(m.uniqueName, m.name, T.byUid(m.uniqueName, m.name), 'Mod', m.imageName, { tr: !!m.tradable, max: m.fusionLimit ?? 0, rar: m.rarity });
  // Tout objet de warframe.market encore inconnu
  for (const [ref, slug] of Object.entries(market.byRef)) {
    const en = market.names[slug];
    if (!idx[ref] && en) add(ref, en, T.wfmL[slug] || T.drop(en), /Blueprint$/.test(en) ? 'Plan' : /Relic$/.test(en) ? 'Relique' : 'Divers', null, { tr: true });
  }
  for (const r of raw.Relics || []) {
    if (!/Intact$/.test(r.name)) continue;
    const en = r.name.replace(/ Intact$/, ' Relic');
    add(r.uniqueName, en, T.drop(en), 'Relique', r.imageName, { tr: true, vaulted: !!r.vaulted });
  }
  return idx;
}

function buildMarket(wfm) {
  const byRef = {};
  const byName = {};
  const names = {};
  const items = wfm?.data || [];
  for (const it of items) {
    const name = it.i18n?.en?.name;
    if (it.gameRef) byRef[it.gameRef] = it.slug;
    if (name) {
      byName[name.toLowerCase()] = it.slug;
      names[it.slug] = name;
    }
  }
  return { byRef, byName, names, count: items.length };
}

function buildBundle(raw) {
  const T = buildTranslator(raw);
  const weapons = [
    ...(raw.Primary || []).map((w) => slimWeapon(w, 'Primary', T)),
    ...(raw.Secondary || []).map((w) => slimWeapon(w, 'Secondary', T)),
    ...(raw.Melee || []).filter((w) => w.type !== 'Zaw Component').map((w) => slimWeapon(w, 'Melee', T)),
    // Armes de sentinelle / MOA (les armes de molosse, hors Codex, ne sont pas modables à part).
    ...(raw.SentinelWeapons || []).filter((w) => !w.excludeFromCodex).map((w) => slimRobotic(w, T)),
  ].filter((w) => w.group && (Object.keys(w.dmg).length || w.attacks.length));
  const W = raw.wikiWarframes && !Array.isArray(raw.wikiWarframes) ? raw.wikiWarframes : null;
  const frames = (raw.Warframes || []).filter((f) => f.type === 'Warframe').map((f) => slimFrame(f, T, W));
  const companions = buildCompanions(raw, T);
  const mods = slimMods(raw.Mods || [], T, raw.wikiMods);
  const planetRes = planetResources(raw.Misc || [], raw.Resources || [], T);
  const nodes = buildNodes(raw, planetRes, T);
  const market = buildMarket(raw.wfmItemsI18n);
  const items = buildItemIndex(raw, market, T);
  // Objets fabriqués à partir d'un schéma : proposés comme objectifs détaillés (cr).
  for (const res of buildCrafting(raw, T).byResult.keys()) if (items[res] && GOAL_CATS.has(items[res].c)) items[res].cr = 1;
  // Noms des objets qui tombent quelque part (autocomplétion du farm) : anglais (clé) + libellé localisé.
  const names = new Set();
  for (const d of raw.dropsSlim || []) names.add(baseItemName(d.item).name);
  for (const r of planetRes) names.add(r.en);
  const dropNames = [...names].map((e) => ({ e, l: T.drop(e) })).sort((a, b) => a.l.localeCompare(b.l, LANG));
  // Noms localisés des pouvoirs (statistiques du profil)
  const abilityNames = {};
  for (const v of Object.values(T.L)) for (const a of v?.abilities || []) if (a.abilityUniqueName) abilityNames[a.abilityUniqueName] = a.abilityName;
  for (const f of frames) for (const a of f.abilities) if (a.id && !abilityNames[a.id]) abilityNames[a.id] = a.name;
  // Noms des ennemis (statistiques du profil), traduits selon la nomenclature du jeu
  const enemyNames = {};
  for (const e of raw.Enemy || []) if (e.uniqueName && e.name) enemyNames[e.uniqueName] = enemyName(e.name);
  return {
    version: BUNDLE_VERSION,
    lang: LANG,
    builtAt: Date.now(),
    weapons,
    frames,
    companions,
    mods,
    nodes,
    planetResources: planetRes,
    items,
    market,
    dropNames,
    abilityNames,
    enemyNames,
    quests: buildQuests(raw, T),
    modular: buildModular(raw),
    modCards: modCardsOf(raw.Mods || [], new Set(mods.map((m) => m.id)), T),
  };
}

// Composants d'armes modulaires et de MOA / molosses, indexés par identifiant du jeu.
// alias : nom de fichier normalisé -> identifiant (les pièces de kitgun principal portent le même
// nom de fichier que celles de kitgun secondaire, avec « Primary » au lieu de « Secondary »).
export const modularKey = (uid) => String(uid).split('/').pop().replace(/Primary|Secondary/g, 'X');
function buildModular(raw) {
  const M = raw.wikiModular && !Array.isArray(raw.wikiModular) ? raw.wikiModular : null;
  if (!M) return null;
  const find = (tbl, name) => {
    if (!tbl || !name) return null;
    const n = String(name).toLowerCase().replace(/\s+/g, ' ').trim();
    for (const [k, v] of Object.entries(tbl)) if (k.toLowerCase() === n || String(v?.Name || '').toLowerCase() === n) return v;
    return null;
  };
  const dmg = (d) => Object.fromEntries(Object.entries(d || {}).filter(([, v]) => typeof v === 'number' && v).map(([k, v]) => [k.toLowerCase(), v]));
  const chamber = (c) => c && {
    dmg: Object.fromEntries(Object.entries(c.Damage || {}).map(([g, d]) => [g.toLowerCase(), dmg(d)])),
    fr: typeof c.FireRate === 'object' ? Object.fromEntries(Object.entries(c.FireRate).map(([g, v]) => [g.toLowerCase(), v])) : { base: c.FireRate || 1 },
    cc: c.CritChance || 0, cd: c.CritMultiplier || 1, sc: c.StatusChance || 0, ms: c.Multishot || 1,
    mag: c.Magazine || {}, trig: c.Trigger || null,
  };
  const loader = (l) => l && { cc: l.CritChance || 0, cd: l.CritMultiplier || 0, sc: l.StatusChance || 0, mag: l.Magazine || null, rl: l.Reload || null };
  const parts = {};
  const alias = {};
  for (const c of raw.Melee || []) {
    if (c.type !== 'Zaw Component') continue;
    const u = c.uniqueName;
    let v;
    if (/\/Tip\//.test(u) && (v = find(M.Zaw.Strike, c.name))) {
      parts[u] = { k: 'strike', n: v.Name, cc: v.CritChance || 0, cd: v.CritMultiplier || 1, sc: v.StatusChance || 0, spd: v.Speed || 0, dmg: dmg(v.Damage), t1: v.Type?.OneHanded || null, t2: v.Type?.TwoHanded || null };
    } else if (/\/Handle\//.test(u) && (v = find(M.Zaw.Grip, c.name))) {
      parts[u] = { k: 'grip', n: v.Name, d: v.Damage || 0, spd: v.Speed || 0, two: v.Type === 'TwoHanded' };
    } else if (/\/Balance\//.test(u) && (v = find(M.Zaw.Link, c.name))) {
      parts[u] = { k: 'link', n: v.Name, cc: v.CritChance || 0, sc: v.StatusChance || 0, d: v.Damage || 0, spd: v.Speed || 0 };
    }
  }
  for (const c of raw.Misc || []) {
    if (c.type !== 'Kitgun Component') continue;
    const u = c.uniqueName;
    let e = null;
    if (/\/Barrels?\//.test(u)) {
      const pri = find(M.KitgunPrimary.Chamber, c.name);
      const sec = find(M.KitgunSecondary.Chamber, c.name);
      if (pri || sec) e = { k: 'chamber', n: c.name, pri: chamber(pri), sec: chamber(sec) };
    } else if (/\/Handles?\//.test(u)) {
      e = { k: 'kgrip', n: c.name };
    } else if (/\/Clips?\//.test(u)) {
      const pri = find(M.KitgunPrimary.Loader, c.name);
      const sec = find(M.KitgunSecondary.Loader, c.name);
      if (pri || sec) e = { k: 'loader', n: c.name, pri: loader(pri || sec), sec: loader(sec || pri) };
    }
    if (e) {
      parts[u] = e;
      alias[modularKey(u)] = u;
    }
  }
  for (const p of raw.Pets || []) {
    const m = /^(.*) (Core|Bracket)$/.exec(p.name || '');
    if (!m) continue;
    const moa = /MoaPet/.test(p.uniqueName);
    const v = find((moa ? M.MOA : M.Hound)?.[m[2]], m[1]);
    if (!v) continue;
    const st = { hp: v.Health || 0, sh: v.Shield || 0, ar: v.Armor || 0 };
    if (m[2] === 'Core') parts[p.uniqueName] = { k: 'core', n: p.name, pct: moa, ...st };
    else if (v.Health != null || v.Shield != null || v.Armor != null) parts[p.uniqueName] = { k: 'bracket', n: p.name, ...st };
  }
  return { parts, alias };
}

// Noms d'ennemis : nom + adjectifs placés après, comme dans la version française du jeu
// ("Arid Elite Lancer" -> "Lancier Aride d'Élite").
const ENEMY_NOUNS = {
  'Heavy Gunner': 'Artilleuse Lourde', 'Shield Lancer': 'Lancier à Bouclier', 'Sniper Crewman': "Homme d'Équipage Sniper",
  'Detron Crewman': "Homme d'Équipage Detron", 'Prod Crewman': "Homme d'Équipage à Aiguillon", 'Drahk Master': 'Maître Drahk',
  'Shield Osprey': 'Osprey à Bouclier', 'Mine Osprey': 'Osprey Mineur', 'Attack Drone': "Drone d'Attaque", 'Power Carrier': 'Porteur d’Énergie',
  Lancer: 'Lancier', Crewman: "Homme d'Équipage", Charger: 'Chargeur', Butcher: 'Boucher', Trooper: 'Soldat', Ballista: 'Baliste',
  Bombard: 'Bombardier', Eviscerator: 'Éviscérateur', Seeker: 'Chercheur', Runner: 'Coureur', Leaper: 'Bondisseur', Healer: 'Guérisseur',
  Disruptor: 'Disrupteur', Nullifier: 'Annulateur', Commander: 'Commandant', Gunner: 'Artilleur', Guardsman: 'Garde', Battalyst: 'Battalyste',
  Conculyst: 'Conculyste', Scorpion: 'Scorpion', Napalm: 'Napalm', Hellion: 'Hellion', Powerfist: 'Poing Puissant', Roller: 'Roller',
  Osprey: 'Osprey', Moa: 'Moa', Tech: 'Tech', Mutalist: 'Mutalist', Volatile: 'Volatile', Ancient: 'Ancien', Brute: 'Brute',
  Swarm: 'Essaim', Drone: 'Drone', Captain: 'Capitaine', Manic: 'Maniaque', Regulator: 'Régulateur', Engineer: 'Ingénieur',
};
const ENEMY_ADJ = {
  Elite: "d'Élite", Arid: 'Aride', Corrupted: 'Corrompu', Frontier: 'Frontalier', Toxic: 'Toxique', Arctic: 'Arctique',
  Infested: 'Infesté', Heavy: 'Lourd', Ancient: 'Ancien', Kuva: 'Kuva', Tusk: 'Tusk', Grineer: 'Grineer', Corpus: 'Corpus',
  Eximus: 'Eximus', Aerial: 'Aérien', Alpine: 'Alpin', Sapping: 'Sapant', Nightwatch: 'Nightwatch', Shock: 'Électrique', Fire: 'de Feu', Ice: 'de Glace',
};
function enemyName(en) {
  if (LANG !== 'fr') return en;
  const words = String(en).split(/\s+/);
  const adjs = [];
  while (words.length > 1 && ENEMY_ADJ[words[0]]) adjs.push(ENEMY_ADJ[words.shift()]);
  const rest = words.join(' ');
  let noun = ENEMY_NOUNS[rest];
  if (!noun) {
    const k = Object.keys(ENEMY_NOUNS).sort((a, b) => b.length - a.length).find((x) => rest.endsWith(' ' + x) || rest === x);
    noun = k ? `${ENEMY_NOUNS[k]}${rest === k ? '' : ' ' + rest.slice(0, -k.length - 1)}` : rest;
  }
  // "d'Élite" se place en dernier
  adjs.sort((a, b) => (a === "d'Élite") - (b === "d'Élite"));
  return [noun, ...adjs].join(' ');
}

// ---------------------------------------------------------------------------
// Index des drops (côté serveur, interrogé à la demande)
// ---------------------------------------------------------------------------
export function baseItemName(item) {
  const s = String(item || '').trim();
  let m = s.match(/^([\d,]+)\s*X\s+(.+)$/i);
  if (m) return { name: m[2], qty: +m[1].replace(/,/g, '') };
  m = s.match(/^(.+?)\s+X\s*([\d,]+)$/i);
  if (m) return { name: m[1], qty: +m[2].replace(/,/g, '') };
  m = s.match(/^([\d,]+)\s+(Endo|Credits Cache|Kuva|Credits)$/i);
  if (m) return { name: m[2], qty: +m[1].replace(/,/g, '') };
  return { name: s, qty: 1 };
}

function parsePlace(place) {
  const clean = String(place).replace(/<\/?b>/g, '');
  // "Mercury/Apollodorus (Survival), Rotation A"
  let m = clean.match(/^([^/]+)\/(.+?) \(([^)]+)\)(?:, Rotation ([A-C]))?$/);
  if (m) return { kind: 'mission', planet: DROP_PLANET[m[1]] || m[1], node: m[2], type: m[3], rotation: m[4] || null, label: clean };
  m = clean.match(/^(.+?) Relic(?: \((Intact|Exceptional|Flawless|Radiant)\))?$/);
  if (m) return { kind: 'relic', relic: m[1] + ' Relic', refinement: m[2] || 'Intact', label: clean };
  if (/bount|cetus|solaris|deimos|zariman|entrati|cavia|hex|höllvania|duviri/i.test(clean)) return { kind: 'bounty', label: clean };
  return { kind: 'other', label: clean };
}

function buildDropIndex(raw) {
  const T = buildTranslator(raw);
  const nodeL = new Map();
  for (const [id, sn] of Object.entries(raw.solNodes || {})) {
    const m = String(sn.value || '').match(/^(.*) \(([^)]*)\)$/);
    if (m && T.L[id]?.name) nodeL.set(m[1], T.L[id].name);
  }
  const byItem = new Map();
  for (const d of raw.dropsSlim || []) {
    const { name, qty } = baseItemName(d.item);
    const key = name.toLowerCase();
    if (!byItem.has(key)) byItem.set(key, []);
    const p = parsePlace(d.place);
    if (p.kind === 'mission') p.nodeL = nodeL.get(p.node) || p.node;
    if (p.kind === 'relic') p.relicL = T.drop(p.relic);
    // Les chances des ennemis arrivent en texte (« 25.29 »), parfois « NaN ».
    const chance = Number(d.chance);
    byItem.get(key).push({ ...p, chance: Number.isFinite(chance) ? chance : null, rarity: d.rarity, qty });
  }
  // Composants primes -> reliques (chances Intact et Radiant)
  const relicsFor = new Map();
  const relicVaulted = new Map();
  for (const r of raw.Relics || []) {
    const m = r.name.match(/^(.+) (Intact|Exceptional|Flawless|Radiant)$/);
    if (!m) continue;
    const relic = m[1] + ' Relic';
    relicVaulted.set(relic, !!r.vaulted);
    for (const rw of r.rewards || []) {
      const key = String(rw.item?.name || '').toLowerCase();
      if (!key) continue;
      if (!relicsFor.has(key)) relicsFor.set(key, new Map());
      const e = relicsFor.get(key).get(relic) || { relic, relicL: T.drop(relic), rarity: rw.rarity };
      e[m[2].toLowerCase()] = rw.chance;
      relicsFor.get(key).set(relic, e);
    }
  }
  return { byItem, relicsFor, relicVaulted, T };
}

export function dropsForItem(name) {
  const idx = dataState.drops;
  if (!idx) return null;
  const key = String(name || '').toLowerCase();
  const direct = idx.byItem.get(key) || [];
  const relics = [...(idx.relicsFor.get(key)?.values() || [])].map((r) => {
    const sources = (idx.byItem.get(r.relic.toLowerCase()) || []).filter((s) => s.kind === 'mission' || s.kind === 'bounty' || s.kind === 'other');
    return { ...r, vaulted: sources.length === 0, sources: sources.slice(0, 40) };
  });
  return { item: name, itemL: idx.T.drop(name), direct, relics };
}
