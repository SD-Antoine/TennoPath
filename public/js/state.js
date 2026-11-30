// État global : données de jeu, profil, inventaire et modèle "joueur" unifié.
import { parseModStats } from './engine/modparse.js';

export const S = {
  bundle: null,
  idx: {},
  status: null,
  config: null,
  profileRaw: null,
  inventoryRaw: null,
  builds: [],
  player: null,
  prices: {},
  theme: null, // thème de l'appli et des overlays (voir theme.js)
  themeImages: {}, // { background: { v } } : image d'arrière-plan
  desktop: null, // application de bureau : { available, version, withGame, openMode, dataDir… }
};

const byId = (arr) => Object.fromEntries(arr.map((x) => [x.id, x]));

export function setBundle(b) {
  // Les effets des mods sont recalculés côté navigateur (parseur à jour).
  for (const m of b.mods) m.fx = parseModStats(m.stats);
  S.bundle = b;
  // Index par nom anglais ET par nom localisé.
  const modsByName = new Map();
  for (const m of b.mods) {
    for (const k of [m.en, m.name]) if (k && !modsByName.has(k.toLowerCase())) modsByName.set(k.toLowerCase(), m);
  }
  const resL = new Map(b.planetResources.map((r) => [r.en.toLowerCase(), r]));
  S.idx = {
    mods: byId(b.mods),
    modsByName,
    weapons: byId(b.weapons),
    frames: byId(b.frames),
    companions: byId(b.companions || []),
    nodes: byId(b.nodes),
    nodeByKey: new Map(b.nodes.map((n) => [`${n.planet}/${n.en || n.name}`.toLowerCase(), n])),
    planetRes: resL, // clé : nom anglais
    dropLabel: new Map(b.dropNames.map((d) => [d.e.toLowerCase(), d.l])),
  };
}

// Libellé localisé d'un nom anglais issu des tables de drop / ressources.
export function labelOf(en) {
  if (!en) return '';
  const k = String(en).toLowerCase();
  return S.idx.planetRes?.get(k)?.name || S.idx.dropLabel?.get(k) || en;
}

const EQUIP = {
  Suits: 'Warframe', LongGuns: 'Primaire', Pistols: 'Secondaire', Melee: 'Mêlée',
  SpaceSuits: 'Archwing', SpaceGuns: 'Arch-Gun', SpaceMelee: 'Arch-Mêlée', Sentinels: 'Sentinelle',
  SentinelWeapons: 'Arme de sentinelle', KubrowPets: 'Compagnon', MoaPets: 'Compagnon',
  MechSuits: 'Necramech', OperatorAmps: 'Amplificateur', Hoverboards: 'K-Drive',
};
const FRAME_LIKE = new Set(['Warframe', 'Compagnon', 'Sentinelle', 'Archwing', 'Necramech', 'K-Drive']);
const STACKS = ['MiscItems', 'Recipes', 'FusionTreasures', 'Consumables', 'LevelKeys', 'QuestKeys', 'ShipDecorations'];
const REFINE = { Bronze: 'Intacte', Silver: 'Exceptionnelle', Gold: 'Impeccable', Platinum: 'Éclatante' };
const REFINE_KEY = { Bronze: 'intact', Silver: 'exceptional', Gold: 'flawless', Platinum: 'radiant' };

export function rankFromXP(xp, frameLike, maxRank = 30) {
  const per = frameLike ? 1000 : 500;
  return Math.min(maxRank || 30, Math.floor(Math.sqrt((xp || 0) / per)));
}

export function prettify(uid) {
  const last = String(uid).split('/').pop() || uid;
  return last.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/Blueprint$/, ' (plan)');
}

function classify(uid, info) {
  if (info?.c) return info.c;
  if (/\/Projections\//.test(uid)) return 'Relique';
  if (/\/Recipes\//.test(uid)) return 'Plan';
  if (/\/Gems\//.test(uid)) return 'Gemme';
  if (/\/Fish\//.test(uid)) return 'Poisson';
  if (/FusionTreasure/.test(uid)) return 'Sculpture Ayatan';
  if (/\/MiscItems\//.test(uid)) return 'Ressource';
  if (/\/Upgrades\//.test(uid)) return 'Mod';
  return 'Divers';
}

export function slugFor(row) {
  const m = S.bundle?.market;
  if (!m) return null;
  const n = (row.en || row.baseName || row.name || '').toLowerCase();
  // Les warframes / armes construites ne s'échangent pas (seuls leurs plans et composants).
  if (row.group === 'equipment') return null;
  if (row.relicBase && m.byRef[row.relicBase]) return m.byRef[row.relicBase];
  if (m.byRef[row.uid]) return m.byRef[row.uid];
  return m.byName[n] || m.byName[n.replace(/ relic$/, '') + ' relic'] || null;
}

function parseFingerprint(fp) {
  if (!fp) return 0;
  try {
    const j = typeof fp === 'string' ? JSON.parse(fp) : fp;
    return j.lvl || 0;
  } catch {
    return 0;
  }
}

export function buildPlayer() {
  const items = S.bundle?.items || {};
  const prof = S.profileRaw?.data?.Results?.[0] || null;
  const stats = S.profileRaw?.data?.Stats || null;
  const inv = S.inventoryRaw?.data || null;
  const p = {
    name: prof?.DisplayName?.replace(/[-]/g, '') || null,
    mr: prof?.PlayerLevel ?? inv?.PlayerLevel ?? null,
    clan: prof?.GuildName || null,
    accountId: S.config?.accountId || null,
    hasProfile: !!prof,
    hasInventory: !!inv,
    xp: new Map(),
    owned: new Set(),
    ownedSource: 'none',
    mods: new Map(),
    modsSource: 'none',
    rows: [],
    missions: new Map(),
    stats,
    currencies: {},
    profileFetchedAt: S.profileRaw?.fetchedAt || null,
    inventoryImportedAt: S.inventoryRaw?.importedAt || null,
  };

  const xpList = inv?.XPInfo || prof?.LoadOutInventory?.XPInfo || [];
  for (const x of xpList) p.xp.set(x.ItemType, (p.xp.get(x.ItemType) || 0) + (x.XP || 0));
  // Une entrée par nœud et par mode : Tier 1 = Steel Path (les deux peuvent coexister).
  for (const m of inv?.Missions || prof?.Missions || []) {
    const cur = p.missions.get(m.Tag) || { c: 0, sp: false, spc: 0 };
    if (m.Tier === 1) {
      cur.sp = true;
      cur.spc = m.Completes || 0;
    } else cur.c = m.Completes || 0;
    p.missions.set(m.Tag, cur);
  }

  if (inv) {
    p.ownedSource = 'inventory';
    for (const [key, cat] of Object.entries(EQUIP)) {
      for (const e of inv[key] || []) {
        const uid = e.ItemType;
        const info = items[uid];
        p.owned.add(uid);
        const frameLike = FRAME_LIKE.has(cat);
        const xp = e.XP || p.xp.get(uid) || 0;
        p.rows.push({
          uid, group: 'equipment', cat, name: info?.n || prettify(uid), en: info?.e || info?.n, img: info?.i,
          qty: 1, rank: rankFromXP(xp, frameLike, info?.max || 30), maxRank: info?.max || 30,
          forma: e.Polarized || 0, prime: !!info?.p, tradable: false,
        });
      }
    }
    // Mods
    const modAgg = new Map();
    const addMod = (uid, rank, count) => {
      const key = uid + '|' + rank;
      const cur = modAgg.get(key) || { uid, rank, qty: 0 };
      cur.qty += count;
      modAgg.set(key, cur);
    };
    for (const u of inv.RawUpgrades || []) addMod(u.ItemType, 0, u.ItemCount || 1);
    for (const u of inv.Upgrades || []) addMod(u.ItemType, parseFingerprint(u.UpgradeFingerprint), 1);
    for (const { uid, rank, qty } of modAgg.values()) {
      const info = items[uid];
      const riven = /Randomized/.test(uid);
      p.rows.push({
        uid, group: 'mod', cat: riven ? 'Riven' : info?.c === 'Arcane' ? 'Arcane' : 'Mod', name: riven ? 'Mod Riven (' + prettify(uid).replace(/Lotus|Random|Mod|Rare/g, '').trim() + ')' : info?.n || prettify(uid), en: info?.e || info?.n,
        img: info?.i, qty, rank, maxRank: info?.max ?? null, tradable: !riven && !!info?.tr, rarity: info?.rar,
      });
      // Correspondance avec les mods du simulateur
      let mod = S.idx.mods[uid];
      if (!mod && info?.n) mod = S.idx.modsByName.get((info.e || info.n).toLowerCase()) || S.idx.modsByName.get(info.n.toLowerCase());
      if (mod) {
        const cur = p.mods.get(mod.id);
        if (!cur || rank > cur.rank) p.mods.set(mod.id, { rank, count: (cur?.count || 0) + qty });
        else cur.count += qty;
      }
    }
    p.modsSource = 'inventory';
    // Objets empilables
    for (const key of STACKS) {
      for (const e of inv[key] || []) {
        let uid = e.ItemType;
        let info = items[uid];
        let relicBase = null;
        let suffix = '';
        let refine = null;
        const rm = uid.match(/^(.*)(Bronze|Silver|Gold|Platinum)$/);
        if (rm && /Projections/.test(uid)) {
          relicBase = rm[1] + 'Bronze';
          if (!info) info = items[relicBase];
          suffix = ' – ' + REFINE[rm[2]];
          refine = REFINE_KEY[rm[2]];
        }
        const cat = key === 'Recipes' ? (info?.c === 'Plan' || !info ? 'Plan' : info.c) : classify(uid, info);
        const name = (info?.n || prettify(uid));
        p.rows.push({
          uid, group: 'stack', cat, name: name + suffix, baseName: name, en: info?.e || info?.n, img: info?.i, qty: e.ItemCount || 1,
          tradable: !!info?.tr || cat === 'Relique', prime: !!info?.p, relicBase, refine,
        });
      }
    }
    p.currencies = {
      credits: inv.RegularCredits ?? null,
      // PremiumCredits = total (PremiumCreditsFree n'en est que la part gratuite, déjà incluse).
      platinum: inv.PremiumCredits ?? 0,
      endo: inv.FusionPoints ?? null,
      aya: inv.PrimeTokens ?? null,
    };
  } else if (p.xp.size) {
    p.ownedSource = 'profile';
    for (const uid of p.xp.keys()) p.owned.add(uid);
  }

  if (!inv) {
    const manual = S.config?.manualMods || {};
    if (Object.keys(manual).length) {
      p.modsSource = 'manual';
      for (const [id, rank] of Object.entries(manual)) p.mods.set(id, { rank: +rank || 0, count: 1 });
    }
  }
  for (const r of p.rows) r.slug = r.tradable ? slugFor(r) : null;
  S.player = p;
  return p;
}

// Clé de prix warframe.market d'une ligne d'inventaire : rang exact (mods au rang 0 ou max,
// arcanes) ou raffinement (reliques).
export function priceRank(r) {
  if (r.cat === 'Arcane') return r.rank || 0;
  if (r.cat === 'Mod') return r.maxRank != null && r.rank >= r.maxRank && r.maxRank > 0 ? r.maxRank : 0;
  return null;
}
export function priceKey(r) {
  if (!r.slug) return null;
  if (r.refine) return `${r.slug}@${r.refine}`;
  const k = priceRank(r);
  return k != null ? `${r.slug}@r${k}` : r.slug;
}

export function isOwnedItem(id) {
  return S.player?.owned?.has(id);
}

export function ownedRank(modId) {
  return S.player?.mods?.get(modId)?.rank ?? null;
}
