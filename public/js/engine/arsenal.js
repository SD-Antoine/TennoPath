// Simulation d'arsenal : emplacements, équipements (dont Zaw, kitguns, MOA et molosses assemblés
// pièce par pièce), lecture des préréglages du jeu (mods à leur place, formas, réacteur ou
// catalyseur, adaptateur Exilus) et mods automatiques.
import { S, ownedRank } from '../state.js';
import { newBuild, cloneBuild, compatibleMods, computeCapacity, innatePolarities } from './build.js';
import { computeWeapon } from './weapon.js';
import { computeFrame, frameScore, defaultProfile } from './frame.js';
import { computeCompanion, companionScore } from './companion.js';
import { autoConfigure } from './optimizer.js';
import { oidOf, fpLevel, INV_KEYS, modularPart, modularWeapon, companionItem } from './loadout.js';
import { pick } from '../i18n.js';

export const SLOTS = [
  { key: 'frame', label: 'Warframe', kind: 'frame' },
  { key: 'primary', label: 'Arme principale', kind: 'weapon', cat: 'primary' },
  { key: 'secondary', label: 'Arme secondaire', kind: 'weapon', cat: 'secondary' },
  { key: 'melee', label: 'Arme de mêlée', kind: 'weapon', cat: 'melee' },
  { key: 'companion', label: 'Compagnon', kind: 'companion' },
  { key: 'robotic', label: 'Arme de compagnon', kind: 'weapon', cat: 'robotic' },
];
export const SLOT_BY_KEY = Object.fromEntries(SLOTS.map((s) => [s.key, s]));
const M = () => S.idx.mods;
const NO_CONDS = {};

// --- Équipements modulaires --------------------------------------------------------------------
// Identifiants : « @zaw|frappe|poignée|lien », « @kitgun|primary|chambre|poignée|chargeur »,
// « @pet|tête|noyau|support » (pièces : identifiants des données du jeu, vides si absentes).
export const isModularId = (id) => typeof id === 'string' && id.startsWith('@');

// Identifiant de référence d'une pièce (les pièces de kitgun principal et secondaire partagent leurs statistiques).
function canonPart(uid) {
  const Mo = S.bundle?.modular;
  if (!Mo || !uid) return null;
  if (Mo.parts[uid]) return uid;
  const alias = Mo.alias[String(uid).split('/').pop().replace(/Primary|Secondary/g, 'X')];
  return alias && Mo.parts[alias] ? alias : null;
}

export function modularParts(k) {
  const Mo = S.bundle?.modular;
  if (!Mo) return [];
  return Object.entries(Mo.parts).filter(([, p]) => p.k === k).map(([uid, p]) => ({ uid, ...p })).sort((a, b) => a.n.localeCompare(b.n));
}

export const zawId = (strike, grip = '', link = '') => `@zaw|${strike}|${grip}|${link}`;
export const kitgunId = (slot, chamber, grip = '', loader = '') => `@kitgun|${slot === 'primary' ? 'primary' : 'secondary'}|${chamber}|${grip}|${loader}`;
export const petId = (head, core = '', bracket = '') => `@pet|${head}|${core}|${bracket}`;

// Identifiant d'une arme ou d'un compagnon modulaire de l'inventaire.
function modularIdOf(parts, slot) {
  const canon = (parts || []).map((u) => ({ u: canonPart(u), raw: u })).map((x) => ({ ...x, p: x.u ? S.bundle.modular.parts[x.u] : null }));
  const get = (k) => canon.find((x) => x.p?.k === k)?.u || '';
  if (slot === 'companion') {
    const head = (parts || []).find((u) => S.idx.companions[u]);
    return head ? petId(head, get('core'), get('bracket')) : null;
  }
  if (get('strike')) return zawId(get('strike'), get('grip'), get('link'));
  if (get('chamber')) return kitgunId(slot, get('chamber'), get('kgrip'), get('loader'));
  return null;
}

// Équipement par identifiant (catalogue du jeu, ou assemblage de pièces modulaires). Les
// assemblages sont ajoutés à l'index pour que le simulateur de builds les retrouve.
export function resolveItem(id) {
  if (!id) return null;
  const direct = S.idx.frames[id] || S.idx.weapons[id] || S.idx.companions?.[id];
  if (direct || !isModularId(id)) return direct || null;
  const [kind, ...rest] = id.slice(1).split('|');
  let item = null;
  if (kind === 'zaw') item = modularWeapon({ ItemType: id, ModularParts: rest.filter(Boolean) }, 'melee');
  else if (kind === 'kitgun') item = modularWeapon({ ItemType: id, ModularParts: rest.slice(1).filter(Boolean) }, rest[0]);
  else if (kind === 'pet') {
    const head = S.idx.companions[rest[0]];
    const it = head && companionItem({ ItemType: rest[0] + '#', ModularParts: rest.filter(Boolean) });
    if (it) {
      const parts = rest.slice(1).map((u) => S.bundle.modular?.parts[u]?.n).filter(Boolean);
      item = { ...it, id, modular: { kind: head.kind, parts: [head.name, ...parts] } };
    }
  }
  if (!item) return null;
  item.id = id;
  if (kind === 'pet') S.idx.companions[id] = item;
  else S.idx.weapons[id] = item;
  return item;
}

// Exigence de maîtrise de l'équipement (pour le signaler quand elle dépasse celle du joueur).
export function itemMR(item) {
  if (!item) return 0;
  return item.mr ?? S.bundle.items?.[item.id]?.mr ?? 0;
}

// --- Préréglages du jeu (lecture seule) -------------------------------------------------------
const AP = { AP_ATTACK: 'madurai', AP_DEFENSE: 'vazarin', AP_TACTIC: 'naramon', AP_POWER: 'zenurik', AP_WARD: 'unairu', AP_PRECEPT: 'penjaga', AP_UMBRA: 'umbra' };
const F_REACTOR = 1;
const F_EXILUS = 2;

// Build d'un objet de l'inventaire. Positions du jeu : 0–7 emplacements normaux (0–9 pour un
// compagnon), puis aura ou posture (8) et Exilus (9), ou Exilus (8) pour une arme à distance.
function buildFromEntry(item, kind, entry, cfgIdx, upgrades) {
  const b = newBuild(item, kind);
  const feat = entry.Features || 0;
  b.reactor = !!(feat & F_REACTOR);
  const hasSpecial = !!b.special;
  const place = (i) => {
    if (kind === 'companion') return i < b.slots.length ? b.slots[i] : null;
    if (i < 8) return b.slots[i];
    if (hasSpecial) return i === 8 ? b.special : i === 9 ? b.exilus : null;
    return i === 8 ? b.exilus : null;
  };
  const formaed = new Set();
  for (const p of entry.Polarity || []) {
    const t = place(p.Slot);
    if (!t) continue;
    // Polarité universelle : forma d'aura ou de posture ; ailleurs, emplacement sans polarité.
    t.pol = p.Value === 'AP_UNIVERSAL' ? (t === b.special ? 'universal' : null) : AP[p.Value] || null;
    const i = b.slots.indexOf(t);
    if (i >= 0) formaed.add(i);
  }
  const conf = entry.Configs?.[cfgIdx] || entry.Configs?.[0] || {};
  let rivens = 0;
  let unknown = 0;
  let exilusUsed = false;
  (conf.Upgrades || []).forEach((u, i) => {
    if (!u) return;
    let uid;
    let rank = 0;
    if (typeof u === 'string' && u.startsWith('/Lotus/')) uid = u;
    else {
      const x = upgrades.get(String(oidOf(u)));
      if (!x) return void unknown++;
      uid = x.ItemType;
      rank = fpLevel(x.UpgradeFingerprint);
    }
    if (/Randomized/.test(uid)) return void rivens++;
    const mod = M()[uid];
    const t = place(i);
    if (!mod || !t) return void unknown++;
    if (t === b.exilus) exilusUsed = true;
    Object.assign(t, { modId: mod.id, rank });
  });
  if (b.exilus && !(feat & F_EXILUS) && !exilusUsed) b.exilus = null;
  placeInnate(b, item, kind, formaed);
  return { build: b, rivens, unknown };
}

// Polarités d'origine des emplacements normaux : leur position n'est pas fournie par les données
// du jeu. Elles sont placées sous les mods de même polarité (le joueur les a sûrement associés),
// puis sur les emplacements restants. Les emplacements passés à la forma gardent la leur.
function placeInnate(b, item, kind, formaed) {
  const free = b.slots.map((_, i) => i).filter((i) => !formaed.has(i));
  for (const i of free) b.slots[i].pol = null;
  const left = [];
  for (const pol of innatePolarities(item, kind).slots.filter(Boolean)) {
    const i = free.find((j) => !b.slots[j].pol && b.slots[j].modId && M()[b.slots[j].modId]?.pol === pol);
    if (i != null) b.slots[i].pol = pol;
    else left.push(pol);
  }
  for (const pol of left) {
    const i = free.find((j) => !b.slots[j].pol && !b.slots[j].modId) ?? free.find((j) => !b.slots[j].pol);
    if (i != null) b.slots[i].pol = pol;
  }
}

export function readPresets() {
  const inv = S.inventoryRaw?.data;
  const P = inv?.LoadOutPresets;
  if (!P?.NORMAL?.length) return [];
  const byOid = new Map();
  for (const k of INV_KEYS) for (const e of inv[k] || []) if (oidOf(e.ItemId)) byOid.set(oidOf(e.ItemId), e);
  const upgrades = new Map((inv.Upgrades || []).map((u) => [oidOf(u.ItemId), u]));
  return P.NORMAL.map((pr, i) => {
    const slots = {};
    const notes = { rivens: 0, unknown: 0, missing: [] };
    const take = (key, ref) => {
      const e = byOid.get(oidOf(ref?.ItemId));
      if (!e) return;
      const kind = SLOT_BY_KEY[key].kind;
      let item = kind === 'frame' ? S.idx.frames[e.ItemType] : kind === 'companion' ? S.idx.companions[e.ItemType] : S.idx.weapons[e.ItemType];
      if (!item && e.ModularParts) item = resolveItem(modularIdOf(e.ModularParts, key));
      if (!item) {
        notes.missing.push(e.ItemName || e.Details?.Name || String(e.ItemType).split('/').pop());
        return;
      }
      const r = buildFromEntry(item, kind, e, ref.mod || 0, upgrades);
      notes.rivens += r.rivens;
      notes.unknown += r.unknown;
      slots[key] = { itemId: item.id, build: r.build, custom: e.ItemName || e.Details?.Name || null };
    };
    take('frame', pr.s);
    take('primary', pr.l);
    take('secondary', pr.p);
    take('melee', pr.m);
    const sen = P.SENTINEL?.[i];
    if (sen) {
      take('companion', sen.s);
      take('robotic', sen.l);
    }
    return { id: 'jeu-' + i, name: pr.n || pick(`Préréglage ${i + 1}`, `Loadout ${i + 1}`), game: true, slots, notes };
  }).filter((a) => Object.keys(a.slots).length);
}

// --- Statistiques ---------------------------------------------------------------------------------
export function ownerStatsOf(arsenal) {
  const f = arsenal?.slots?.frame;
  const item = f && resolveItem(f.itemId);
  return item ? computeFrame(item, newBuild(item, 'frame'), M(), NO_CONDS) : null;
}

// opts : { faction, level, sp } pour les armes.
export function slotStats(key, slot, arsenal, opts = {}) {
  const item = resolveItem(slot?.itemId);
  if (!item) return null;
  const kind = SLOT_BY_KEY[key].kind;
  const cap = computeCapacity(slot.build, item, M());
  if (kind === 'frame') return { item, cap, frame: computeFrame(item, slot.build, M(), NO_CONDS) };
  if (kind === 'companion') return { item, cap, companion: computeCompanion(item, slot.build, M(), ownerStatsOf(arsenal)) };
  const wo = { faction: opts.faction || 'grineer', level: opts.level || 100, steelPath: !!opts.sp, enemyIdx: 0, conds: NO_CONDS, armorStrip: 0 };
  return { item, cap, weapon: computeWeapon(item, slot.build, M(), wo) };
}

// --- Mods automatiques ------------------------------------------------------------------------------
// opts : { owned, maxRank, forma, keepPol, faction, level, sp, metric, frameProfile, companionProfile }
function poolsFor(item, kind, opts, currentSpecial) {
  const comp = compatibleMods(S.bundle.mods, item, kind);
  const map = (list) => list.map((m) => {
    if (!opts.owned) return { mod: m, rank: m.max };
    const r = ownedRank(m.id);
    if (r == null) return null;
    return { mod: m, rank: opts.maxRank ? m.max : r };
  }).filter(Boolean);
  let special = map(comp.special);
  // Posture : celle déjà posée est gardée (la classe d'arme n'est pas fournie par les données).
  if (kind === 'weapon') special = currentSpecial?.modId && M()[currentSpecial.modId] ? [{ mod: M()[currentSpecial.modId], rank: currentSpecial.rank }] : [];
  return { regular: map(comp.regular), special, exilus: map(comp.exilus) };
}

function evaluatorFor(item, kind, opts, owner) {
  if (kind === 'frame') {
    const base = computeFrame(item, newBuild(item, 'frame'), M());
    const prof = opts.frameProfile || defaultProfile(item);
    return (b) => frameScore(computeFrame(item, b, M(), NO_CONDS), base, prof, {});
  }
  if (kind === 'companion') {
    const base = computeCompanion(item, newBuild(item, 'companion'), M(), owner);
    return (b) => companionScore(computeCompanion(item, b, M(), owner), base, opts.companionProfile || 'equilibre');
  }
  // Armes : dégâts contre les ennemis choisis. Le calcul suit le profil de l'arme (critique,
  // statut, part d'impact, de perforation et de tranchant, éléments face à la faction).
  const wo = { faction: opts.faction || 'grineer', level: opts.level || 100, steelPath: !!opts.sp, enemyIdx: 0, conds: NO_CONDS, armorStrip: 0 };
  return (b) => {
    const r = computeWeapon(item, b, M(), wo);
    return opts.metric === 'burst' ? r.burst : r.vs.effective;
  };
}

export function autoBuild(key, slot, arsenal, opts) {
  const item = resolveItem(slot?.itemId);
  if (!item) return null;
  const kind = SLOT_BY_KEY[key].kind;
  const cur = slot.build;
  const res = autoConfigure({
    item,
    template: cloneBuild(cur),
    pools: poolsFor(item, kind, opts, cur.special),
    formaMax: Math.max(0, Math.min(10, opts.forma ?? 4)),
    keepPolarities: !!opts.keepPol,
    evaluate: evaluatorFor(item, kind, opts, ownerStatsOf(arsenal)),
  });
  res.attack = cur.attack || 0;
  res.reactor = cur.reactor !== false;
  if (!cur.exilus) res.exilus = null;
  return res;
}

// Build vide d'un équipement (réacteur ou catalyseur et adaptateur Exilus posés).
export function emptyBuild(item, key) {
  return newBuild(item, SLOT_BY_KEY[key].kind);
}

// Adaptateur Exilus posé ou retiré (l'emplacement garde sa polarité d'origine).
export function setExilus(build, item, on) {
  if (build.kind === 'companion') return build;
  if (!on) build.exilus = null;
  else if (!build.exilus) build.exilus = { modId: null, rank: null, pol: newBuild(item, build.kind).exilus?.pol || null };
  return build;
}
