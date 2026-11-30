// Estimation du DPS d'une arme modée.
// Modèle : dégâts de base x mods, combinaison élémentaire selon l'ordre des emplacements,
// critique moyen, multishot, cadence, rechargement, effets de statut (DoT), faction et armure.
import { BASE_ELEMENTS, PHYSICAL, combine, factionMultiplier } from './constants.js';
import { buildEntries, sumEffects } from './build.js';
import { enemyAt, enemyArmorDR } from './enemy.js';

const COMBINED = ['blast', 'radiation', 'gas', 'magnetic', 'viral', 'corrosive', 'void', 'tau'];

export function getAttack(item, idx = 0) {
  const a = item.attacks?.[idx];
  if (a && Object.keys(a.dmg || {}).length) return a;
  return { name: 'Normal Attack', fr: item.fr, cc: item.cc, cd: item.cd, sc: item.sc, dmg: item.dmg };
}

function combineElements(base, dmgMult, B, modElems) {
  const order = [];
  const amount = {};
  const add = (k, v) => {
    if (!(k in amount)) {
      order.push(k);
      amount[k] = 0;
    }
    amount[k] += v;
  };
  for (const { k, v } of modElems) add(k, B * dmgMult * v);
  for (const k of BASE_ELEMENTS) if (base[k]) add(k, base[k] * dmgMult);
  const out = {};
  let pending = null;
  for (const k of order) {
    if (!BASE_ELEMENTS.includes(k)) {
      out[k] = (out[k] || 0) + amount[k];
      continue;
    }
    if (pending == null) {
      pending = k;
      continue;
    }
    const c = combine(pending, k);
    out[c] = (out[c] || 0) + amount[pending] + amount[k];
    pending = null;
  }
  if (pending) out[pending] = (out[pending] || 0) + amount[pending];
  for (const k of COMBINED) if (base[k]) out[k] = (out[k] || 0) + base[k] * dmgMult;
  return out;
}

const DOT = { slash: 0.35, heat: 0.5, toxin: 0.5, electricity: 0.5, gas: 0.5 };
const DOT_TICKS = 6;

// opts = { faction, level, steelPath, enemyIdx, conds, armorStrip }
export function computeWeapon(item, build, modsById, opts = {}) {
  const atk = getAttack(item, build.attack || 0);
  const entries = buildEntries(build, modsById);
  const { totals: t, elements } = sumEffects(entries, opts.conds || {});
  const base = atk.dmg || {};
  const B = Object.values(base).reduce((a, b) => a + b, 0);
  const dmgMult = Math.max(0, 1 + (t.dmg || 0));

  const D = {};
  for (const k of PHYSICAL) if (base[k]) D[k] = Math.max(0, base[k] * dmgMult * (1 + (t[k] || 0)));
  Object.assign(D, combineElements(base, dmgMult, B, elements));
  const perPellet = Object.values(D).reduce((a, b) => a + b, 0) || 0;

  const cc = Math.max(0, (atk.cc || 0) * (1 + (t.cc || 0)));
  const cd = Math.max(1, (atk.cd || 1) * (1 + (t.cd || 0)));
  const avgCrit = 1 + cc * (cd - 1);
  const ms = Math.max(0, (item.ms || 1) * (1 + (t.ms || 0)));
  const fr = Math.max(0.05, (atk.fr || item.fr || 1) * (1 + (t.fr || 0)));
  const sc = Math.max(0, (atk.sc || 0) * (1 + (t.sc || 0)));
  const isMelee = item.group === 'melee';
  const mag = isMelee ? 0 : Math.max(1, Math.round((item.mag || 0) * (1 + (t.mag || 0))));
  const reload = isMelee ? 0 : (item.rl || 0) / Math.max(0.1, 1 + (t.rl || 0));

  const burst = perPellet * ms * avgCrit * fr;
  let uptime = 1;
  if (!isMelee && item.mag > 0 && reload > 0) {
    const fireTime = mag / fr;
    uptime = fireTime / (fireTime + reload);
  }
  const sustained = burst * uptime;

  // Statuts
  const weights = {};
  for (const [k, v] of Object.entries(D)) weights[k] = perPellet ? v / perPellet : 0;
  const procRate = sc * ms * fr * uptime;
  const hunterRate = (t.hunter || 0) * Math.min(1, cc) * ms * fr * uptime;
  const elemPct = (k) => (k === 'gas' ? (t.heat || 0) + (t.toxin || 0) : t[k] || 0);
  const dotPerProc = (k, facBonus) => DOT[k] * B * dmgMult * facBonus * avgCrit * (k === 'slash' ? 1 : 1 + elemPct(k)) * DOT_TICKS;
  const procsOf = (k) => procRate * (weights[k] || 0) + (k === 'slash' ? hunterRate : 0);

  let dotRaw = 0;
  for (const k of Object.keys(DOT)) dotRaw += procsOf(k) * dotPerProc(k, 1);

  const result = {
    attack: atk.name,
    types: D,
    perPellet,
    perShot: perPellet * ms,
    cc, cd, avgCrit, ms, fr, sc, mag, reload,
    burst,
    sustained,
    dot: dotRaw,
    total: sustained + dotRaw,
    procRate,
    totals: t,
  };

  // Contre un ennemi
  const faction = opts.faction || 'none';
  const en = enemyAt(faction, opts.enemyIdx || 0, opts.level || 1, !!opts.steelPath);
  const facBonus = 1 + (t['fac_' + faction] || 0);
  const corrStacks = Math.min(10, procsOf('corrosive') * 8);
  const corrStrip = corrStacks >= 1 ? Math.min(0.8, 0.26 + 0.06 * (corrStacks - 1)) : 0.26 * corrStacks;
  const heatStrip = 0.5 * Math.min(1, procsOf('heat') * 6);
  const armor = en.ar * (1 - corrStrip) * (1 - heatStrip) * (1 - Math.min(1, opts.armorStrip || 0));
  const DR = enemyArmorDR(armor);
  const stackBonus = (s) => (s >= 1 ? 1 + 0.25 * (Math.min(10, s) - 1) : s);
  const viral = stackBonus(Math.min(10, procsOf('viral') * 6));
  const magnetic = stackBonus(Math.min(10, procsOf('magnetic') * 6));
  const hpMult = 1 + viral;
  const shMult = 1 + magnetic;
  const rate = ms * avgCrit * fr * uptime;

  let hHealth = 0;
  let hShield = 0;
  let hToxin = 0;
  for (const [k, v] of Object.entries(D)) {
    const fm = factionMultiplier(faction, k) * facBonus;
    hHealth += v * fm * hpMult * (1 - DR);
    if (k === 'toxin') hToxin += v * fm * hpMult * (1 - DR);
    else hShield += v * fm * shMult;
  }
  let dotHealth = 0;
  let dotShield = 0;
  let dotToxin = 0;
  for (const k of Object.keys(DOT)) {
    const fm = factionMultiplier(faction, k);
    const per = procsOf(k) * dotPerProc(k, facBonus) * fm;
    dotHealth += per * hpMult * (k === 'slash' ? 1 : 1 - DR);
    if (k === 'toxin') dotToxin += per * hpMult * (1 - DR);
    else dotShield += per * shMult;
  }
  const dpsHealth = hHealth * rate + dotHealth;
  const dpsShield = hShield * rate + dotShield;
  const toxinThrough = hToxin * rate + dotToxin;
  let ttk = Infinity;
  if (dpsHealth > 0) {
    let tShield = 0;
    let hpLeft = en.hp;
    if (en.sh > 0) {
      tShield = dpsShield > 0 ? en.sh / dpsShield : Infinity;
      hpLeft = Math.max(0, en.hp - tShield * toxinThrough);
    }
    ttk = tShield + hpLeft / dpsHealth;
  }
  result.vs = {
    faction,
    enemy: en,
    facBonus,
    armorAfter: armor,
    dr: DR,
    viral,
    magnetic,
    corrStrip,
    heatStrip,
    dpsHealth,
    dpsShield,
    ttk,
    effective: Number.isFinite(ttk) && ttk > 0 ? (en.hp + en.sh) / ttk : 0,
  };
  return result;
}
