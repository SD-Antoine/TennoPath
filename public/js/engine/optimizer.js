// "Configuration automatique" : recherche de la meilleure combinaison de mods.
// 1) gloutonne (ajoute le mod qui améliore le plus le score, sous contrainte de capacité/forma)
// 2) amélioration locale par échanges, 3) ordre des mods élémentaires (combinaisons),
// 4) placement final exhaustif dans les emplacements + choix des formas minimales.
import { modsConflict, slotCost, specialBonus, modDrain, innatePolarities, emptySlot } from './build.js';

const ELEM = new Set(['heat', 'cold', 'electricity', 'toxin']);
const isElemental = (m) => (m.fx || []).some((e) => ELEM.has(e.k) && !e.c);

function capacityCheck(state, ctx) {
  const pols = ctx.startPols;
  const base = 30 * (ctx.reactor ? 2 : 1);
  let bonus = 0;
  let used = 0;
  const savings = [];
  if (state.special) {
    const { mod, rank } = state.special;
    const cur = specialBonus(mod, rank, pols.special);
    bonus = cur;
    const best = specialBonus(mod, rank, mod.pol);
    if (best > cur) savings.push(best - cur);
  }
  if (state.exilus) {
    const { mod, rank } = state.exilus;
    const cur = slotCost(mod, rank, pols.exilus);
    used += cur;
    const best = slotCost(mod, rank, mod.pol);
    if (best < cur) savings.push(cur - best);
  }
  const free = pols.slots.map((p) => ({ p, used: false }));
  const sorted = [...state.mods].sort((a, b) => modDrain(b.mod, b.rank) - modDrain(a.mod, a.rank));
  for (const m of sorted) {
    const slot = free.find((s) => !s.used && s.p && s.p === m.mod.pol) || free.find((s) => !s.used && !s.p) || free.find((s) => !s.used);
    if (!slot) return { ok: false };
    slot.used = true;
    const c = slotCost(m.mod, m.rank, slot.p);
    used += c;
    const fc = slotCost(m.mod, m.rank, m.mod.pol);
    if (fc < c) savings.push(c - fc);
  }
  let freeCap = base + bonus - used;
  savings.sort((a, b) => b - a);
  let forma = 0;
  for (const s of savings) {
    if (freeCap >= 0 || forma >= ctx.formaMax) break;
    freeCap += s;
    forma++;
  }
  return { ok: freeCap >= 0, free: freeCap, forma };
}

function conflicts(state, mod, ignoreIdx = -1) {
  const all = [...state.mods.map((m, i) => (i === ignoreIdx ? null : m)), state.exilus, state.special].filter(Boolean);
  return all.some((m) => modsConflict(mod, m.mod));
}

function materialize(state, ctx) {
  const pols = ctx.startPols;
  const b = {
    ...ctx.template,
    slots: pols.slots.map((p) => emptySlot(p)),
    exilus: ctx.hasExilus ? emptySlot(pols.exilus) : null,
    special: ctx.template.special ? emptySlot(pols.special) : null,
  };
  state.mods.forEach((m, i) => {
    b.slots[i] = { modId: m.mod.id, rank: m.rank, pol: pols.slots[i] };
  });
  if (state.exilus && b.exilus) b.exilus = { modId: state.exilus.mod.id, rank: state.exilus.rank, pol: pols.exilus };
  if (state.special && b.special) b.special = { modId: state.special.mod.id, rank: state.special.rank, pol: pols.special };
  return b;
}

function permutations(arr) {
  if (arr.length <= 1) return [arr];
  const out = [];
  arr.forEach((x, i) => {
    for (const p of permutations([...arr.slice(0, i), ...arr.slice(i + 1)])) out.push([x, ...p]);
  });
  return out;
}

function searchMods(ctx, special) {
  const score = (st) => ctx.evaluate(materialize(st, ctx));
  let state = { special, exilus: null, mods: [] };
  let cur = score(state);
  // Gloutonne
  for (let step = 0; step < ctx.slotCount; step++) {
    let best = null;
    let bestS = cur;
    for (const c of ctx.pool) {
      if (conflicts(state, c.mod)) continue;
      const trial = { ...state, mods: [...state.mods, c] };
      if (!capacityCheck(trial, ctx).ok) continue;
      const s = score(trial);
      if (s > bestS + 1e-9) {
        bestS = s;
        best = trial;
      }
    }
    if (!best) break;
    state = best;
    cur = bestS;
  }
  // Échanges
  for (let pass = 0; pass < 3; pass++) {
    let improved = false;
    for (let i = 0; i < state.mods.length; i++) {
      for (const c of ctx.pool) {
        if (conflicts(state, c.mod, i)) continue;
        const mods = [...state.mods];
        mods[i] = c;
        const trial = { ...state, mods };
        if (!capacityCheck(trial, ctx).ok) continue;
        const s = score(trial);
        if (s > cur + 1e-9) {
          state = trial;
          cur = s;
          improved = true;
        }
      }
    }
    // Ajout dans un emplacement libre éventuel
    if (state.mods.length < ctx.slotCount) {
      for (const c of ctx.pool) {
        if (conflicts(state, c.mod)) continue;
        const trial = { ...state, mods: [...state.mods, c] };
        if (!capacityCheck(trial, ctx).ok) continue;
        const s = score(trial);
        if (s > cur + 1e-9) {
          state = trial;
          cur = s;
          improved = true;
        }
      }
    }
    if (!improved) break;
  }
  // Exilus
  if (ctx.exilusPool.length) {
    let best = null;
    for (const c of ctx.exilusPool) {
      if (conflicts(state, c.mod)) continue;
      const trial = { ...state, exilus: c };
      if (!capacityCheck(trial, ctx).ok) continue;
      const s = score(trial);
      if (s > cur + 1e-9) {
        cur = s;
        best = trial;
      }
    }
    if (best) state = best;
  }
  // Ordre des éléments (armes)
  if (ctx.kind === 'weapon') {
    const idx = state.mods.map((m, i) => (isElemental(m.mod) ? i : -1)).filter((i) => i >= 0);
    if (idx.length >= 2 && idx.length <= 5) {
      const elems = idx.map((i) => state.mods[i]);
      for (const perm of permutations(elems)) {
        const mods = [...state.mods];
        idx.forEach((pos, j) => {
          mods[pos] = perm[j];
        });
        const trial = { ...state, mods };
        const s = score(trial);
        if (s > cur + 1e-9) {
          cur = s;
          state = trial;
        }
      }
    }
  }
  return { state, score: cur };
}

// Placement final : positions + formas minimales, en respectant l'ordre des éléments.
function finalLayout(state, ctx) {
  if (ctx.slotCount > 8) return greedyLayout(state, ctx);
  const pols = ctx.startPols;
  const base = 30 * (ctx.reactor ? 2 : 1);
  const mods = state.mods;
  const elemOrder = mods.map((m) => isElemental(m.mod));
  let fixedUsed = 0;
  let bonus = 0;
  const extraSav = [];
  if (state.special) {
    const { mod, rank } = state.special;
    bonus = specialBonus(mod, rank, pols.special);
    const best = specialBonus(mod, rank, mod.pol);
    if (best > bonus) extraSav.push({ s: best - bonus, where: 'special' });
  }
  if (state.exilus) {
    const { mod, rank } = state.exilus;
    fixedUsed = slotCost(mod, rank, pols.exilus);
    const best = slotCost(mod, rank, mod.pol);
    if (best < fixedUsed) extraSav.push({ s: fixedUsed - best, where: 'exilus' });
  }
  let best = null;
  const pos = new Array(mods.length);
  const taken = new Array(ctx.slotCount).fill(false);
  // Les mods non élémentaires peuvent aller n'importe où ; les élémentaires gardent leur ordre relatif.
  const rec = (k, lastElemPos) => {
    if (k === mods.length) {
      let used = fixedUsed;
      const sav = [...extraSav];
      mods.forEach((m, i) => {
        const p = pols.slots[pos[i]];
        const c = slotCost(m.mod, m.rank, p);
        used += c;
        const fc = slotCost(m.mod, m.rank, m.mod.pol);
        if (fc < c) sav.push({ s: c - fc, where: i });
      });
      let free = base + bonus - used;
      sav.sort((a, b) => b.s - a.s);
      const applied = [];
      for (const s of sav) {
        if (free >= 0 || applied.length >= ctx.formaMax) break;
        free += s.s;
        applied.push(s.where);
      }
      if (free < 0) return;
      const cand = { pos: [...pos], applied, free, forma: applied.length };
      if (!best || cand.forma < best.forma || (cand.forma === best.forma && cand.free > best.free)) best = cand;
      return;
    }
    for (let p = 0; p < ctx.slotCount; p++) {
      if (taken[p]) continue;
      if (elemOrder[k] && p < lastElemPos) continue;
      taken[p] = true;
      pos[k] = p;
      rec(k + 1, elemOrder[k] ? p : lastElemPos);
      taken[p] = false;
    }
  };
  rec(0, -1);
  const b = materialize({ special: null, exilus: null, mods: [] }, ctx);
  if (!best) return materialize(state, ctx);
  mods.forEach((m, i) => {
    const p = best.pos[i];
    b.slots[p] = { modId: m.mod.id, rank: m.rank, pol: best.applied.includes(i) ? m.mod.pol : pols.slots[p] };
  });
  if (state.special && b.special) {
    b.special = { modId: state.special.mod.id, rank: state.special.rank, pol: best.applied.includes('special') ? state.special.mod.pol : pols.special };
  }
  if (state.exilus) {
    b.exilus = { modId: state.exilus.mod.id, rank: state.exilus.rank, pol: best.applied.includes('exilus') ? state.exilus.mod.pol : pols.exilus };
  }
  return b;
}

// Compagnons (10 emplacements, pas d'ordre élémentaire) : placement direct, le plus gros coût
// d'abord dans un emplacement de même polarité, puis formas sur les plus grosses économies.
function greedyLayout(state, ctx) {
  const pols = ctx.startPols;
  const base = 30 * (ctx.reactor ? 2 : 1);
  const mods = state.mods;
  const free = pols.slots.map((p, i) => ({ p, i, used: false }));
  const order = mods.map((_, i) => i).sort((a, b) => modDrain(mods[b].mod, mods[b].rank) - modDrain(mods[a].mod, mods[a].rank));
  const place = new Array(mods.length);
  for (const i of order) {
    const m = mods[i];
    const s = free.find((x) => !x.used && x.p && x.p === m.mod.pol) || free.find((x) => !x.used && !x.p) || free.find((x) => !x.used);
    s.used = true;
    place[i] = s.i;
  }
  let used = 0;
  const sav = [];
  mods.forEach((m, i) => {
    const c = slotCost(m.mod, m.rank, pols.slots[place[i]]);
    used += c;
    const fc = slotCost(m.mod, m.rank, m.mod.pol);
    if (fc < c) sav.push({ s: c - fc, i });
  });
  let left = base - used;
  sav.sort((a, b) => b.s - a.s);
  const applied = new Set();
  for (const x of sav) {
    if (left >= 0 || applied.size >= ctx.formaMax) break;
    left += x.s;
    applied.add(x.i);
  }
  const b = materialize({ special: null, exilus: null, mods: [] }, ctx);
  mods.forEach((m, i) => {
    b.slots[place[i]] = { modId: m.mod.id, rank: m.rank, pol: applied.has(i) ? m.mod.pol : pols.slots[place[i]] };
  });
  return b;
}

/**
 * @param {object} p
 * @param {object} p.item          arme ou warframe
 * @param {object} p.template      build courant (kind, attack, reactor...)
 * @param {object} p.pools         { regular:[{mod,rank}], special:[...], exilus:[...] }
 * @param {number} p.formaMax      nombre maximum de formas à appliquer
 * @param {boolean} p.keepPolarities  partir des polarités actuelles du build
 * @param {function} p.evaluate    (build) => score (plus grand = meilleur)
 */
export function autoConfigure({ item, template, pools, formaMax = 0, keepPolarities = false, evaluate }) {
  const inn = innatePolarities(item, template.kind);
  const startPols = keepPolarities
    ? { slots: template.slots.map((s) => s.pol || null), special: template.special?.pol || null, exilus: template.exilus?.pol || null }
    : inn;
  const ctx = {
    kind: template.kind,
    reactor: template.reactor !== false,
    formaMax,
    startPols,
    slotCount: startPols.slots.length,
    hasExilus: !!template.exilus,
    template: { ...template, slots: [], exilus: null },
    evaluate,
    pool: [],
    exilusPool: [],
  };
  // Pré-sélection : valeur de chaque mod seul.
  const empty = ctx.evaluate(materialize({ special: null, exilus: null, mods: [] }, ctx));
  const scored = [];
  for (const c of pools.regular) {
    const s = ctx.evaluate(materialize({ special: null, exilus: null, mods: [c] }, ctx));
    if (s > empty + 1e-9) scored.push({ c, d: s - empty });
  }
  scored.sort((a, b) => b.d - a.d);
  ctx.pool = scored.slice(0, 45).map((x) => x.c);
  ctx.exilusPool = (pools.exilus || []).filter((c) => {
    const s = ctx.evaluate(materialize({ special: null, exilus: c, mods: [] }, ctx));
    return s > empty + 1e-9;
  });

  // Choix de l'aura / posture : on essaie les plus rentables en capacité.
  let specials = [null];
  if (template.special && pools.special?.length) {
    const PREF = ['Corrosive Projection', 'Growing Power', 'Steel Charge', 'Energy Siphon', 'Physique', 'Rejuvenation'];
    const pref = (m) => {
      const i = PREF.indexOf(m.en || m.name);
      return i < 0 ? PREF.length : i;
    };
    const alone = (c) => ctx.evaluate(materialize({ special: c, exilus: null, mods: [] }, ctx)) - empty;
    const ranked = [...pools.special]
      .map((c) => ({ c, b: specialBonus(c.mod, c.rank, formaMax > 0 ? c.mod.pol : startPols.special) + (c.mod.pol === startPols.special ? 0.5 : 0), v: alone(c), p: pref(c.mod) }))
      .sort((a, b) => b.v - a.v || b.b - a.b || a.p - b.p);
    specials = ranked.slice(0, 3).map((x) => x.c);
  }
  let best = null;
  for (const sp of specials) {
    const r = searchMods(ctx, sp);
    if (!best || r.score > best.score) best = r;
  }
  return finalLayout(best.state, ctx);
}
