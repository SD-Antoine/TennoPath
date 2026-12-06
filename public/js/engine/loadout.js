// Équipement actuellement équipé en jeu (préréglage et configuration actifs) et statistiques
// calculées avec les mods réellement posés dessus (inventaire synchronisé).
// Comme l'arsenal du jeu : les bonus conditionnels (sur élimination, en visant…) ne sont pas comptés.
import { S } from '../state.js';
import { newBuild } from './build.js';
import { computeFrame } from './frame.js';
import { computeWeapon } from './weapon.js';
import { computeCompanion, COMPANION_KIND_FR } from './companion.js';

export const oidOf = (x) => x?.$oid || x?.oid || (typeof x === 'string' ? x : null);
export const fpLevel = (fp) => {
  try {
    return (typeof fp === 'string' ? JSON.parse(fp) : fp)?.lvl || 0;
  } catch {
    return 0;
  }
};
export const INV_KEYS = ['Suits', 'LongGuns', 'Pistols', 'Melee', 'KubrowPets', 'MoaPets', 'Sentinels', 'SentinelWeapons', 'SpecialItems'];
const NO_CONDS = {};

// Mods posés sur un objet (configuration n° cfg). Les mods non classés sont référencés par leur
// type, les autres par l'identifiant de l'exemplaire (avec son rang) dans inv.Upgrades.
function equippedMods(entry, cfg, upgrades) {
  const conf = entry?.Configs?.[cfg] || entry?.Configs?.[0] || {};
  const list = [];
  let rivens = 0;
  let unknown = 0;
  (conf.Upgrades || []).forEach((u, pos) => {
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
    const mod = S.idx.mods[uid];
    if (!mod) return void unknown++;
    list.push({ pos, mod, rank });
  });
  return { list, rivens, unknown };
}

// Construit un build du simulateur à partir des mods équipés (posture / aura à part).
function toBuild(item, kind, mods) {
  const b = newBuild(item, kind);
  let i = 0;
  for (const { mod, rank } of mods) {
    if ((mod.group === 'aura' || mod.group === 'stance') && b.special && !b.special.modId) {
      Object.assign(b.special, { modId: mod.id, rank });
    } else if (i < b.slots.length) {
      Object.assign(b.slots[i++], { modId: mod.id, rank });
    } else if (b.exilus && !b.exilus.modId) {
      Object.assign(b.exilus, { modId: mod.id, rank });
    }
  }
  return b;
}

// --- Armes modulaires (Zaw, kitguns) -----------------------------------------------------
export function modularPart(uid) {
  const M = S.bundle?.modular;
  if (!M || !uid) return null;
  return M.parts[uid] || M.parts[M.alias[String(uid).split('/').pop().replace(/Primary|Secondary/g, 'X')]] || null;
}

export function modularWeapon(entry, slot) {
  const uids = entry?.ModularParts || [];
  const parts = uids.map((u) => ({ uid: u, ...(modularPart(u) || {}) }));
  const get = (k) => parts.find((p) => p.k === k);
  const strike = get('strike');
  if (strike) {
    const grip = get('grip') || { d: 0, spd: 0.917, two: false, n: null };
    const link = get('link') || { cc: 0, sc: 0, d: 0, spd: 0, n: null };
    const total = Object.values(strike.dmg).reduce((a, b) => a + b, 0) || 1;
    const scale = (total + (grip.d || 0) + (link.d || 0)) / total;
    const dmg = Object.fromEntries(Object.entries(strike.dmg).map(([k, v]) => [k, v * scale]));
    return {
      id: entry.ItemType, name: 'Zaw ' + strike.n, en: strike.n, img: S.bundle.items[strike.uid]?.i || null,
      cat: 'melee', group: 'melee', type: (grip.two ? strike.t2 : strike.t1) || 'Zaw',
      cc: strike.cc + (link.cc || 0), cd: strike.cd, sc: strike.sc + (link.sc || 0),
      fr: (grip.spd || 0) + (strike.spd || 0) + (link.spd || 0), ms: 1, dmg, attacks: [],
      pol: [], modular: { kind: 'zaw', parts: [strike.n, grip.n, link.n].filter(Boolean) },
    };
  }
  const ch = get('chamber');
  if (ch) {
    const primary = slot === 'primary';
    const c = (primary ? ch.pri : ch.sec) || ch.sec || ch.pri;
    const grip = get('kgrip');
    const ld = get('loader');
    const L = ld ? (primary ? ld.pri : ld.sec) || ld.sec || ld.pri : { cc: 0, cd: 0, sc: 0, mag: null, rl: 0 };
    const g = String(grip?.n || '').toLowerCase();
    return {
      id: entry.ItemType, name: 'Kitgun ' + ch.n, en: ch.n, img: S.bundle.items[ch.uid]?.i || null,
      cat: primary ? 'primary' : 'secondary', group: primary ? 'rifle' : 'pistol', type: primary ? 'Rifle' : 'Pistol',
      cc: c.cc + (L.cc || 0), cd: c.cd + (L.cd || 0), sc: c.sc + (L.sc || 0),
      fr: c.fr[g] ?? c.fr.base ?? Object.values(c.fr)[0] ?? 1, ms: c.ms || 1, dmg: c.dmg[g] || c.dmg.base || {},
      mag: (L.mag && c.mag?.[L.mag]) || 0, rl: L.rl || 0, attacks: [], pol: [],
      modular: { kind: 'kitgun', parts: [ch.n, grip?.n, ld?.n].filter(Boolean) },
    };
  }
  return null;
}

// --- Compagnons -------------------------------------------------------------------------
export function companionItem(entry) {
  if (!entry) return null;
  const direct = S.idx.companions[entry.ItemType];
  if (direct) return direct;
  // MOA / molosse : la tête (modèle) identifie le compagnon, le noyau et le support ses stats.
  const parts = entry.ModularParts || [];
  const head = parts.map((u) => S.idx.companions[u]).find(Boolean);
  if (!head) return null;
  const core = parts.map(modularPart).find((p) => p?.k === 'core');
  const bracket = parts.map(modularPart).find((p) => p?.k === 'bracket');
  const it = { ...head };
  if (core && !core.pct) Object.assign(it, { hp: core.hp, sh: core.sh, ar: core.ar });
  const mult = (k) => 1 + (core?.pct ? core[k] || 0 : 0) + (bracket?.[k] || 0);
  it.hp *= mult('hp');
  it.sh *= mult('sh');
  it.ar *= mult('ar');
  return it;
}

// --- Lecture du préréglage actif ------------------------------------------------------------
export function readLoadout() {
  const inv = S.inventoryRaw?.data || null;
  const prof = S.profileRaw?.data?.Results?.[0] || null;
  const invAt = S.inventoryRaw?.importedAt || 0;
  const profAt = S.profileRaw?.fetchedAt || 0;
  if (!inv?.LoadOutPresets && !prof?.LoadOutPreset) return null;

  const byOid = new Map();
  for (const k of INV_KEYS) for (const e of inv?.[k] || []) if (oidOf(e.ItemId)) byOid.set(oidOf(e.ItemId), e);
  const profItems = new Map();
  for (const k of ['Suits', 'LongGuns', 'Pistols', 'Melee']) for (const e of prof?.LoadOutInventory?.[k] || []) if (oidOf(e.ItemId)) profItems.set(oidOf(e.ItemId), e);
  const upgrades = new Map((inv?.Upgrades || []).map((u) => [oidOf(u.ItemId), u]));

  // Préréglage NORMAL actif d'après l'inventaire ; le profil public (rafraîchi plus souvent) fait
  // foi s'il est plus récent. Le compagnon vient du préréglage SENTINEL de même rang.
  const normal = inv?.LoadOutPresets?.NORMAL || [];
  let idx = normal.findIndex((x) => oidOf(x.ItemId) === oidOf(inv?.CurrentLoadOutIds?.[0]));
  let preset = idx >= 0 ? normal[idx] : null;
  let fromProfile = false;
  const pp = prof?.LoadOutPreset;
  if (pp?.s && (!preset || profAt > invAt)) {
    const same = normal.findIndex((x) => x.n === pp.n && oidOf(x.s?.ItemId) === oidOf(pp.s?.ItemId));
    if (same >= 0) idx = same;
    preset = pp;
    fromProfile = true;
  }
  if (!preset) return null;
  const sentinel = idx >= 0 ? inv?.LoadOutPresets?.SENTINEL?.[idx] : null;

  const slotOf = (ref, invOnly = false) => {
    const oid = oidOf(ref?.ItemId);
    if (!oid) return null;
    const e = byOid.get(oid) || (invOnly ? null : profItems.get(oid));
    if (!e) return null;
    const hasMods = byOid.has(oid);
    return { entry: e, cfg: ref.mod || 0, hasMods, mods: hasMods ? equippedMods(e, ref.mod || 0, upgrades) : null };
  };

  const out = { name: preset.n || null, fromProfile, invAt, profAt, notes: [] };
  // Warframe
  const s = slotOf(preset.s);
  const frame = s && S.idx.frames[s.entry.ItemType];
  let ownerBase = null;
  if (frame) {
    const build = toBuild(frame, 'frame', s.mods?.list || []);
    const st = computeFrame(frame, build, S.idx.mods, NO_CONDS);
    const base = computeFrame(frame, newBuild(frame, 'frame'), S.idx.mods, NO_CONDS);
    ownerBase = base;
    const regen = (x) => (x.sh > 0 ? (15 + 0.05 * x.sh) * (1 + (x.totals.shr || 0)) : 0);
    out.frame = {
      item: frame, name: s.entry.ItemName || frame.name, sub: s.entry.ItemName ? frame.name : null, img: frame.img, hasMods: s.hasMods, mods: s.mods,
      hp: st.hp, sh: st.sh, ar: st.ar, en: st.en, spd: st.spd, regen: regen(st),
      base: { hp: base.hp, sh: base.sh, ar: base.ar, en: base.en, spd: base.spd, regen: regen(base) },
    };
  } else if (s) out.frame = { missing: true, name: s.entry.ItemType.split('/').pop() };

  // Armes
  for (const [key, slot] of [['l', 'primary'], ['p', 'secondary'], ['m', 'melee']]) {
    const w = slotOf(preset[key]);
    if (!w) continue;
    const item = S.idx.weapons[w.entry.ItemType] || (w.entry.ModularParts ? modularWeapon(w.entry, slot) : null);
    if (!item) {
      out[slot] = { missing: true, name: w.entry.ItemName || w.entry.ItemType.split('/').pop() };
      continue;
    }
    const st = computeWeapon(item, toBuild(item, 'weapon', w.mods?.list || []), S.idx.mods, { conds: NO_CONDS });
    const base = computeWeapon(item, newBuild(item, 'weapon'), S.idx.mods, { conds: NO_CONDS });
    out[slot] = {
      item, name: w.entry.ItemName || item.name, sub: w.entry.ItemName ? item.name : null, img: item.img, hasMods: w.hasMods, mods: w.mods,
      melee: item.group === 'melee', cc: st.cc, cd: st.cd, fr: st.fr, base: { cc: base.cc, cd: base.cd, fr: base.fr },
      modular: item.modular || null,
    };
  }

  // Compagnon
  const c = sentinel && slotOf(sentinel.s, true);
  const citem = c && companionItem(c.entry);
  if (citem) {
    const st = computeCompanion(citem, toBuild(citem, 'companion', c.mods?.list || []), S.idx.mods, ownerBase);
    const base = computeCompanion(citem, newBuild(citem, 'companion'), S.idx.mods, ownerBase);
    const custom = c.entry.Details?.Name || c.entry.ItemName || null;
    const kind = COMPANION_KIND_FR[citem.kind] || 'Compagnon';
    // Type : espèce (+ famille si le nom ne la contient pas déjà, ex. « Carrier · Sentinelle »).
    const species = citem.name.toLowerCase().includes(kind.toLowerCase()) ? citem.name : `${citem.name} · ${kind}`;
    out.companion = {
      item: citem, name: custom || citem.name, sub: custom ? species : kind,
      img: citem.img, hasMods: true, mods: c.mods, hp: st.hp, sh: st.sh, base: { hp: base.hp, sh: base.sh },
    };
  } else if (c) out.companion = { missing: true, name: c.entry.Details?.Name || c.entry.ItemType.split('/').pop() };

  const parts = ['frame', 'primary', 'secondary', 'melee', 'companion'].map((k) => out[k]).filter((x) => x && !x.missing);
  const rivens = parts.reduce((a, x) => a + (x.mods?.rivens || 0), 0);
  if (rivens) out.notes.push(rivens > 1 ? `${rivens} mods Riven non pris en compte` : 'Mod Riven non pris en compte');
  out.noMods = parts.filter((x) => !x.hasMods).map((x) => x.name);
  return out;
}
