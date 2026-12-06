// Bonus de butin réellement actifs en jeu : boosters et bénédictions de l'inventaire synchronisé
// (avec leur date de fin), boosters d'événement de l'état du monde, Steel Path, warframe de butin
// et mod de compagnon « Retriever » équipés. Les débits sont des estimations : le jeu ne publie
// pas tous ses calculs.
import { S } from '../state.js';
import { RETRIEVERS } from './companion.js';
import { readLoadout } from './loadout.js';
import { isEndless } from '../recommend.js';

// Débit indicatif des ressources de planète (unités par minute, solo, mission infinie, sans bonus).
export const RES_RATE = { common: 25, uncommon: 1.2, rare: 0.3, cryotic: 50 };
export const RES_TIER = {
  Ferrite: 'common', 'Alloy Plate': 'common', Salvage: 'common', 'Polymer Bundle': 'common', 'Nano Spores': 'common',
  Plastids: 'common', Rubedo: 'common', Circuits: 'common', Cryotic: 'cryotic',
  Morphics: 'uncommon', Gallium: 'uncommon', 'Control Module': 'uncommon', Neurodes: 'uncommon', 'Orokin Cell': 'uncommon',
  'Neural Sensors': 'uncommon', Hexenon: 'uncommon', Oxium: 'uncommon', 'Detonite Ampule': 'uncommon', 'Fieldron Sample': 'uncommon', 'Mutagen Sample': 'uncommon',
  'Argon Crystal': 'rare', Tellurium: 'rare', 'Nitain Extract': 'rare',
};
// Ressources lâchées par une seule faction (ex. Oxium : Ospreys Oxium Corpus).
export const RES_FACTION = { Oxium: 'corpus', 'Detonite Ampule': 'grineer', 'Fieldron Sample': 'corpus', 'Mutagen Sample': 'infested' };

// Boosters (+100 %) et bénédictions du relais (+25 %, 3 heures) : clé = fin de l'ItemType.
const BOOSTERS = {
  ResourceAmountBooster: { k: 'resAmount', add: 1, name: 'Booster de ressources', fx: 'ressources ramassées ×2' },
  ResourceDropChanceBooster: { k: 'resDrop', add: 1, name: 'Booster de chance de ressources', fx: 'chance de drop des ressources ×2' },
  CreditBooster: { k: 'credits', add: 1, name: 'Booster de crédits', fx: 'crédits ×2' },
  AffinityBooster: { k: 'affinity', add: 1, name: "Booster d'affinité", fx: 'affinité ×2' },
  ModDropChanceBooster: { k: 'modDrop', add: 1, name: 'Booster de chance de mods', fx: 'chance de drop des mods ×2' },
  ResourceDropChanceBlessing: { k: 'resDrop', add: 0.25, name: 'Bénédiction de ressources', fx: 'chance de drop des ressources +25 %', blessing: true },
  CreditBlessing: { k: 'credits', add: 0.25, name: 'Bénédiction de crédits', fx: 'crédits +25 %', blessing: true },
  AffinityBlessing: { k: 'affinity', add: 0.25, name: "Bénédiction d'affinité", fx: 'affinité +25 %', blessing: true },
  ShieldBlessing: { name: 'Bénédiction de bouclier', fx: 'bouclier +25 %', blessing: true },
  HealthBlessing: { name: 'Bénédiction de santé', fx: 'santé +25 %', blessing: true },
  DamageReductionBlessing: { name: 'Bénédiction de résistance', fx: 'dégâts subis −25 %', blessing: true },
};
// Boosters d'événement (GlobalUpgrades de l'état du monde) : multiplient les boosters personnels.
const EVENTS = {
  GAMEPLAY_KILL_XP_AMOUNT: { k: 'affinity', name: 'Affinité' },
  GAMEPLAY_PICKUP_AMOUNT: { k: 'resAmount', name: 'Ressources ramassées' },
  GAMEPLAY_PICKUP_RATE: { k: 'resDrop', name: 'Chance de drop des ressources' },
  GAMEPLAY_MONEY_PICKUP_AMOUNT: { k: 'creditPickup', name: 'Crédits ramassés' },
  GAMEPLAY_MONEY_REWARD_AMOUNT: { k: 'creditReward', name: 'Crédits de fin de mission' },
};
// Warframes qui multiplient le butin des ennemis (Profanation, Dôme pilleur, Nuée pillarde).
const LOOT_FRAMES = /^(Nekros|Khora|Hydroid)\b/i;

const prettify = (k) => String(k).replace(/([a-z])([A-Z])/g, '$1 $2');

function safeLoadout() {
  try {
    return readLoadout();
  } catch {
    return null;
  }
}

// Bonus actifs maintenant. ws : état du monde (ou null) ; sp : mission en Steel Path.
export function lootBoosts(ws, { sp = false } = {}) {
  const now = Date.now();
  const inv = S.inventoryRaw?.data || null;
  const list = [];
  const pers = { resAmount: 0, resDrop: 0, credits: 0, affinity: 0, modDrop: 0 };
  for (const b of inv?.Boosters || []) {
    const end = (b.ExpiryDate || 0) * 1000;
    if (end <= now) continue;
    const key = String(b.ItemType || '').split('/').pop();
    const def = BOOSTERS[key];
    if (def?.k) pers[def.k] += def.add;
    list.push({ kind: def?.blessing || /Blessing$/.test(key) ? 'blessing' : 'booster', name: def?.name || prettify(key), fx: def?.fx || '', end, loot: !!def?.k && def.k !== 'affinity' });
  }
  const ev = { resAmount: 1, resDrop: 1, affinity: 1, creditPickup: 1, creditReward: 1 };
  for (const g of ws?.boosts || []) {
    if ((g.start && g.start > now) || (g.end && g.end <= now)) continue;
    const def = EVENTS[g.type];
    const mult = g.op === 'MULTIPLY' && g.value > 0 ? g.value : null;
    if (def && mult) ev[def.k] *= mult;
    list.push({ kind: 'event', name: def ? def.name : prettify(g.type || ''), fx: mult ? '×' + mult : String(g.value ?? ''), end: g.end, loot: !!def && def.k !== 'affinity' });
  }
  const lo = inv || S.profileRaw ? safeLoadout() : null;
  const frame = lo?.frame && !lo.frame.missing ? lo.frame : null;
  const lootFrame = frame && LOOT_FRAMES.test(frame.item?.name || '') ? frame.item.name : null;
  let retriever = null;
  for (const { mod, rank } of lo?.companion?.mods?.list || []) {
    const def = RETRIEVERS[String(mod.en || mod.name || '').toLowerCase()];
    if (!def) continue;
    const r = Math.max(0, Math.min(rank, def.ranks.length - 1));
    retriever = { name: mod.name, rank: r, chance: def.ranks[r] / 100, res: def.res, cred: def.cred };
  }
  if (sp) list.push({ kind: 'sp', name: 'Steel Path', fx: 'chance de drop des ressources +100 %', loot: true });
  if (lootFrame) list.push({ kind: 'frame', name: lootFrame, fx: 'butin des ennemis ≈ ×1,5 (pouvoir de butin)', loot: true });
  if (retriever) list.push({ kind: 'companion', name: `${retriever.name} (rang ${retriever.rank})`, fx: `${String(Math.round(retriever.chance * 1000) / 10).replace('.', ',')} % de chance de doubler un ramassage`, loot: true });
  return {
    list, sp, lootFrame, retriever, inventory: !!inv, loadout: !!lo,
    // Personnels et événement se multiplient ; booster et bénédiction s'additionnent.
    resAmount: (1 + pers.resAmount) * ev.resAmount,
    resDrop: (1 + pers.resDrop + (sp ? 1 : 0)) * ev.resDrop,
    creditReward: (1 + pers.credits) * ev.creditReward,
    creditPickup: (1 + pers.credits) * ev.creditPickup * (1 + (retriever?.cred ? retriever.chance : 0)),
    affinity: (1 + pers.affinity) * ev.affinity,
  };
}

// Ressource ramassée pendant la mission sur ce nœud : débit indicatif par minute, sans et avec bonus.
export function resourceRate(name, node, b) {
  const tier = RES_TIER[name] || 'uncommon';
  const typeMult = /excavation/i.test(node.type || '') && name !== 'Cryotic' ? 0.7 : isEndless(node.type) ? 1 : 0.6;
  const base = RES_RATE[tier] * typeMult * (node.darkSector ? 1.15 : 1);
  let mult;
  if (tier === 'cryotic') mult = b.resAmount; // creusée par les excavateurs : ni chance de drop ni butin d'ennemi
  else {
    // Une chance de drop doublée ne double pas tout à fait le débit des ressources communes.
    const k = tier === 'common' ? 0.6 : 1;
    mult = b.resAmount * (1 + k * (b.resDrop - 1)) * (1 + (b.retriever?.res ? b.retriever.chance : 0)) * (b.lootFrame ? 1.5 : 1);
  }
  return { tier, base, rate: base * mult, mult };
}

// Crédits de fin de mission d'un nœud : 1 000 + 100 × (niveau minimum − 1).
export function missionCredits(node, b) {
  const base = 1000 + 100 * Math.max(0, (node?.min ?? 1) - 1);
  return { base, total: base * b.creditReward };
}
