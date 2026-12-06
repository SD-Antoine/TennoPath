import { api } from '../api.js';
import { tr } from '../i18n.js';
import { S, ownedRank, isOwnedItem } from '../state.js';
import { esc, fmt, pct, compact, seconds, thumb, polBadge, polIcon, openModal, toast, attachSearch, norm } from '../ui.js';
import { FACTIONS, ENEMIES, DAMAGE_FR, POLARITIES, POLARITY_INFO, weaponTypeFR, triggerFR, attackFR } from '../engine/constants.js';
import { modCard, modDesc } from '../modcard.js';
import { newBuild, cloneBuild, compatibleMods, computeCapacity, slotCost, specialBonus, conflictWith, modsConflict, hasSpecialSlot, rankOf, innatePolarities } from '../engine/build.js';
import { computeWeapon, getAttack } from '../engine/weapon.js';
import { computeFrame, frameScore, FRAME_PROFILES, defaultProfile } from '../engine/frame.js';
import { autoConfigure } from '../engine/optimizer.js';
import { computeCompanion, companionScore, COMPANION_PROFILES, COMPANION_KIND_FR } from '../engine/companion.js';
import { companionModScope } from '../engine/build.js';
import { resolveItem, isModularId } from '../engine/arsenal.js';

export const st = {
  itemId: null,
  kind: 'weapon',
  builds: { A: null, B: null },
  saved: { A: null, B: null },
  forma: { A: 4, B: 6 },
  keepPol: { A: false, B: false },
  useMaxRank: false,
  opts: { faction: 'grineer', level: 100, sp: false, enemyIdx: 0, armorStrip: 0, metric: 'effective', conds: { kill: true, headshot: false, combo: 3, statuses: 2, other: false } },
  frame: { profile: '', mins: { str: 0, dur: 0, rng: 0, eff: 0 } },
  companion: { profile: 'equilibre', owner: '' },
  filter: { cat: 'all', owned: false },
};

const LABEL = { A: 'Build A', B: 'Build B' };
const SUB = { A: 'Mes mods', B: 'Tous les mods' };

// Warframe, arme ou compagnon par identifiant.
export function lookupItem(id) {
  // Zaw, kitgun, MOA ou molosse assemblé dans la page Simulation d'arsenal.
  return S.idx.frames[id] || S.idx.weapons[id] || S.idx.companions?.[id] || (isModularId(id) ? resolveItem(id) : null);
}
export function curItem() {
  return lookupItem(st.itemId);
}
const kindOf = (id) => (S.idx.frames[id] ? 'frame' : S.idx.companions?.[id] ? 'companion' : 'weapon');

// Warframe dont les mods « Link » du compagnon copient une part des statistiques (valeurs de base).
function ownerFrame() {
  const f = S.idx.frames[st.companion.owner];
  if (f) return f;
  return S.bundle.frames.filter((x) => isOwnedItem(x.id)).sort((a, b) => a.name.localeCompare(b.name, 'fr'))[0] || S.bundle.frames[0];
}
function ownerStats() {
  const f = ownerFrame();
  return f ? computeFrame(f, newBuild(f, 'frame'), mods()) : null;
}
const mods = () => S.idx.mods;

export function weaponOpts(o = st.opts) {
  return { faction: o.faction, level: o.level, steelPath: o.sp, enemyIdx: o.enemyIdx, conds: o.conds, armorStrip: o.armorStrip };
}

function profileKey(item) {
  return st.frame.profile || defaultProfile(item);
}

export function evaluator(item, kind, opts = st.opts) {
  if (kind === 'companion') {
    const owner = ownerStats();
    const base = computeCompanion(item, newBuild(item, 'companion'), mods(), owner);
    return (b) => companionScore(computeCompanion(item, b, mods(), owner), base, st.companion.profile);
  }
  if (kind === 'frame') {
    const base = computeFrame(item, newBuild(item, 'frame'), mods());
    const prof = profileKey(item);
    const mins = Object.fromEntries(Object.entries(st.frame.mins).filter(([, v]) => v > 0).map(([k, v]) => [k, v / 100]));
    return (b) => frameScore(computeFrame(item, b, mods(), opts.conds), base, prof, mins);
  }
  const wo = weaponOpts(opts);
  return (b) => {
    const r = computeWeapon(item, b, mods(), wo);
    if (opts.metric === 'burst') return r.burst;
    if (opts.metric === 'total') return r.total;
    return r.vs.effective;
  };
}

// Mods disponibles pour un build (A : possédés, B : tous)
export function poolsFor(item, kind, ownedOnly, currentSpecial = null) {
  const comp = compatibleMods(S.bundle.mods, item, kind);
  const map = (list) => list.map((m) => {
    if (!ownedOnly) return { mod: m, rank: m.max };
    const r = ownedRank(m.id);
    if (r == null) return null;
    return { mod: m, rank: st.useMaxRank ? m.max : r };
  }).filter(Boolean);
  let special = map(comp.special);
  if (kind === 'weapon') {
    // Postures : on garde celle choisie par le joueur (classe d'arme non fournie par les données).
    special = currentSpecial?.modId && mods()[currentSpecial.modId] ? [{ mod: mods()[currentSpecial.modId], rank: currentSpecial.rank }] : [];
  }
  return { regular: map(comp.regular), special, exilus: map(comp.exilus) };
}

function ensureBuilds() {
  const item = curItem();
  if (!item) return;
  for (const k of ['A', 'B']) if (!st.builds[k] || st.builds[k].itemId !== item.id) {
    st.builds[k] = newBuild(item, st.kind);
    st.saved[k] = null;
  }
}

export function selectItem(id) {
  st.itemId = id;
  st.kind = kindOf(id);
  st.builds = { A: null, B: null };
  ensureBuilds();
}

// Emplacement d'un arsenal modifié ici (page Simulation d'arsenal) : le build de l'emplacement
// est chargé dans A et B ; le bandeau du haut l'enregistre dans l'arsenal ou y revient.
// t = { arsenalId, arsenalName, slot, slotLabel, itemId, build, readOnly }
export function editForArsenal(t) {
  if (!lookupItem(t.itemId)) return toast('Équipement introuvable.', 'bad');
  selectItem(t.itemId);
  st.builds = { A: cloneBuild(t.build), B: cloneBuild(t.build) };
  st.saved = { A: null, B: null };
  st.arsenal = t;
  location.hash = '#/builds/' + encodeURIComponent(t.itemId);
}

function arsenalBanner() {
  const t = st.arsenal;
  if (!t || t.itemId !== st.itemId) return '';
  return `<div class="notice info ar-edit-banner">
    <div><strong>${t.readOnly ? 'Préréglage du jeu' : 'Arsenal'} : <span translate="no">${esc(t.arsenalName)}</span></strong> · ${esc(t.slotLabel)}${t.readOnly ? ' · lecture seule' : ''}</div>
    <div class="row">
      ${t.readOnly ? '' : `<button class="small primary" data-arsenal-save="A">Enregistrer le build A dans l'arsenal</button><button class="small" data-arsenal-save="B">Enregistrer le build B dans l'arsenal</button>`}
      <button class="small ghost" data-arsenal-back>Revenir à l'arsenal</button>
    </div>
  </div>`;
}

function bindArsenalBanner(el) {
  const t = st.arsenal;
  if (!t) return;
  const back = () => {
    st.arsenal = null;
    location.hash = '#/arsenal/' + encodeURIComponent(t.arsenalId);
  };
  el.querySelector('[data-arsenal-back]')?.addEventListener('click', back);
  el.querySelectorAll('[data-arsenal-save]').forEach((btn) => btn.addEventListener('click', async () => {
    try {
      const { arsenals } = await api.arsenals();
      const a = arsenals.find((x) => x.id === t.arsenalId);
      if (!a) throw new Error("Cet arsenal n'existe plus.");
      a.slots[t.slot] = { ...(a.slots[t.slot] || {}), itemId: t.itemId, build: cloneBuild(st.builds[btn.dataset.arsenalSave]) };
      await api.saveArsenal(a);
      toast('Arsenal enregistré.');
      back();
    } catch (e) {
      toast(e.message, 'bad');
    }
  }));
}

// ---------------------------------------------------------------------------
let outsideBound = false;
export function render(el, params = []) {
  if (!outsideBound) {
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.pol-pick')) document.querySelectorAll('.pol-menu').forEach((m) => (m.hidden = true));
    });
    outsideBound = true;
  }
  if (params[0] && params[0] !== st.itemId && lookupItem(params[0])) selectItem(params[0]);
  if (params[1] && st.itemId) {
    const saved = S.builds.find((b) => b.id === params[1]);
    if (saved) loadSaved(saved, 'A');
  }
  ensureBuilds();
  el.innerHTML = `
    <div class="page-head">
      <div><h1>Simulateur de builds</h1><p>Comparez un build avec vos propres mods (A) et un build avec tous les mods du jeu (B) : warframes, armes, compagnons et armes robotiques. Polarités, formas, rangs et « Configuration automatique ».</p></div>
    </div>
    <div class="card" style="margin-bottom:14px">
      <div class="row">
        <div style="flex:1;min-width:260px"><input id="item-search" placeholder="Choisir une warframe, une arme ou un compagnon…" style="width:100%"></div>
        <select id="item-cat">
          <option value="all">Toutes catégories</option><option value="frame">Warframes</option><option value="primary">Primaires</option><option value="secondary">Secondaires</option><option value="melee">Mêlée</option>
          <option value="companion">Compagnons (bêtes et robots)</option><option value="robotic">Armes robotiques</option>
        </select>
        <label class="chk"><input type="checkbox" id="item-owned" ${st.filter.owned ? 'checked' : ''}> Mes équipements uniquement</label>
      </div>
    </div>
    ${arsenalBanner()}
    <div id="builder-body"></div>`;
  bindArsenalBanner(el);
  el.querySelector('#item-cat').value = st.filter.cat;
  el.querySelector('#item-cat').addEventListener('change', (e) => (st.filter.cat = e.target.value));
  el.querySelector('#item-owned').addEventListener('change', (e) => (st.filter.owned = e.target.checked));
  attachSearch(el.querySelector('#item-search'), {
    source: (q) => {
      const n = norm(q);
      const pool = [
        ...(st.filter.cat === 'all' || st.filter.cat === 'frame' ? S.bundle.frames.map((f) => ({ ...f, _k: 'frame' })) : []),
        ...S.bundle.weapons.filter((w) => st.filter.cat === 'all' || st.filter.cat === w.cat).map((w) => ({ ...w, _k: 'weapon' })),
        ...(st.filter.cat === 'all' || st.filter.cat === 'companion' ? (S.bundle.companions || []).map((c) => ({ ...c, _k: 'companion' })) : []),
      ];
      return pool
        .filter((x) => (!n || norm(x.name).includes(n) || norm(x.en).includes(n)) && (!st.filter.owned || isOwnedItem(x.id)))
        .sort((a, b) => (norm(a.name).startsWith(n) ? 0 : 1) - (norm(b.name).startsWith(n) ? 0 : 1) || a.name.localeCompare(b.name));
    },
    render: (x) => `${thumb(x.img)} <span>${esc(x.name)}</span> <small class="muted">${x._k === 'frame' ? 'Warframe' : x._k === 'companion' ? esc(COMPANION_KIND_FR[x.kind] || 'Compagnon') : esc(weaponTypeFR(x.type)) + (x.robotic ? ' robotique' : '')}</small>${isOwnedItem(x.id) ? ' <span class="chip good">possédé</span>' : ''}`,
    onPick: (x) => {
      location.hash = '#/builds/' + encodeURIComponent(x.id);
    },
  });
  drawBody(el.querySelector('#builder-body'));
}

function loadSaved(saved, key) {
  const item = lookupItem(saved.itemId);
  if (!item) return;
  if (st.itemId !== saved.itemId) selectItem(saved.itemId);
  st.builds[key] = cloneBuild(saved.build);
  st.saved[key] = saved;
}

function drawBody(body) {
  const item = curItem();
  if (!item) {
    const mine = S.builds.slice(-8).reverse();
    body.innerHTML = `<div class="notice info">Recherchez une warframe, une arme ou un compagnon ci-dessus pour commencer.</div>
      ${mine.length ? `<div class="card" style="margin-top:14px"><h2>Builds sauvegardés</h2><table><tbody>${mine.map((b) => {
        const it = lookupItem(b.itemId);
        return `<tr><td><div class="name-cell">${thumb(it?.img)}${esc(it?.name || '?')}</div></td><td>${esc(b.name)}</td><td><a class="btn small" href="#/builds/${encodeURIComponent(b.itemId)}/${encodeURIComponent(b.id)}">Ouvrir</a></td></tr>`;
      }).join('')}</tbody></table></div>` : ''}`;
    return;
  }
  const ownedCount = S.player.mods.size;
  body.innerHTML = `
    <div class="grid c2" style="margin-bottom:14px">
      <div class="card">${itemHeader(item)}</div>
      <div class="card">${settingsPanel(item)}</div>
    </div>
    ${ownedCount ? '' : `<div class="notice" style="margin-bottom:14px">Vos mods ne sont pas encore connus : le build A (« Mes mods ») ne peut pas être rempli. Synchronisez votre inventaire depuis le jeu dans <a href="#/parametres/liaison">Paramètres › Liaison au jeu</a>.</div>`}
    <div class="builder-cols">
      ${buildColumn(item, 'A')}
      ${buildColumn(item, 'B')}
    </div>
    <div class="card" style="margin-top:14px">${comparison(item)}</div>`;
  bindBody(body, item);
}

function itemHeader(item) {
  const owned = isOwnedItem(item.id);
  if (st.kind === 'companion') {
    const own = S.bundle.mods.filter((m) => m.group === 'companion' && ['own', 'family'].includes(companionModScope(m, item)));
    return `<div class="row" style="align-items:flex-start">${thumb(item.img, 'lg')}<div style="flex:1;min-width:0">
      <h2 style="margin:0">${esc(item.name)} ${owned ? '<span class="chip good">possédé</span>' : ''}</h2>
      <p class="muted" style="margin:2px 0 6px">${esc(COMPANION_KIND_FR[item.kind] || 'Compagnon')} · 10 emplacements de mods</p>
      <div class="tag-list" style="margin:6px 0">
        <span class="chip">PV ${fmt(item.hp)}</span><span class="chip">Boucliers ${fmt(item.sh)}</span><span class="chip">Armure ${fmt(item.ar)}</span>
        <span class="chip">Polarités ${item.pol.map(polBadge).join(' ') || '—'}</span>
      </div>
      ${item.modular ? '<p class="muted" style="margin:4px 0"><small>Compagnon modulaire : statistiques de base communes (350 PV, 350 boucliers, 350 armure) ; les pièces choisies au montage les décalent légèrement.</small></p>' : ''}
      ${own.length ? `<details><summary class="muted">Préceptes et mods propres (${own.length})</summary>${own.map((m) => `<p><small><strong>${esc(m.name)}</strong> – ${esc(modDesc(m).join(' · '))}</small></p>`).join('')}</details>` : ''}
    </div></div>`;
  }
  if (st.kind === 'frame') {
    return `<div class="row" style="align-items:flex-start">${thumb(item.img, 'lg')}<div style="flex:1;min-width:0">
      <h2 style="margin:0">${esc(item.name)} ${owned ? '<span class="chip good">possédée</span>' : ''}</h2>
      <div class="tag-list" style="margin:6px 0">
        <span class="chip">PV ${fmt(item.hp)}</span><span class="chip">Boucliers ${fmt(item.sh)}</span><span class="chip">Armure ${fmt(item.ar)}</span><span class="chip">Énergie ${fmt(item.energy)}</span>
        <span class="chip">Aura ${polBadge(item.aura)}</span><span class="chip">Polarités ${item.pol.map(polBadge).join(' ') || '—'}</span>
      </div>
      <details><summary class="muted">Pouvoirs</summary>${item.passive ? `<p><small><strong>Passif :</strong> ${esc(item.passive)}</small></p>` : ''}${item.abilities.map((a, i) => `<p><small><strong>${i + 1}. ${esc(a.name)}</strong> – ${esc(a.desc)}</small></p>`).join('')}</details>
    </div></div>`;
  }
  const atk = getAttack(item, st.builds.A?.attack || 0);
  const tot = Object.values(atk.dmg || {}).reduce((a, b) => a + b, 0);
  return `<div class="row" style="align-items:flex-start">${thumb(item.img, 'lg')}<div style="flex:1;min-width:0">
    <h2 style="margin:0">${esc(item.name)} ${owned ? '<span class="chip good">possédée</span>' : ''}</h2>
    <p class="muted" style="margin:2px 0 6px">${item.robotic ? 'Arme robotique (mods de ' + esc(weaponTypeFR(item.type === 'Glaive' ? 'Melee' : item.type).toLowerCase()) + ')' : esc(weaponTypeFR(item.type))} · MR ${item.mr}${item.dispo ? ' · disposition Riven ' + '●'.repeat(Math.round(item.dispo)) : ''}${item.trig ? ' · ' + esc(triggerFR(item.trig)) : ''}</p>
    <div class="tag-list">
      <span class="chip">Dégâts ${fmt(tot, 1)}</span><span class="chip">Crit ${pct(atk.cc)} ×${fmt(atk.cd, 1)}</span><span class="chip">Statut ${pct(atk.sc, 1)}</span>
      <span class="chip">Cadence ${fmt(atk.fr, 2)}</span>${item.mag ? `<span class="chip">Chargeur ${item.mag}</span><span class="chip">Rechargement ${fmt(item.rl, 1)} s</span>` : ''}
      ${item.ms > 1 ? `<span class="chip">Projectiles ${fmt(item.ms, 1)}</span>` : ''}
      <span class="chip">Polarités ${item.pol.map(polBadge).join(' ') || '—'}</span>
    </div>
    <div class="dmg-types" style="margin-top:6px">${Object.entries(atk.dmg || {}).map(([k, v]) => `<span class="chip">${esc(DAMAGE_FR[k] || k)} ${fmt(v, 1)}</span>`).join('')}</div>
  </div></div>`;
}

function settingsPanel(item) {
  const o = st.opts;
  const c = o.conds;
  if (st.kind === 'companion') {
    const owner = ownerFrame();
    const frames = [...S.bundle.frames].sort((a, b) => (!!isOwnedItem(b.id) - !!isOwnedItem(a.id)) || a.name.localeCompare(b.name, 'fr'));
    return `<h3>Objectif de la configuration automatique</h3>
      <div class="filters">
        <label class="f">Profil<select data-set="cprofile">${Object.entries(COMPANION_PROFILES).map(([k, p]) => `<option value="${k}" ${k === st.companion.profile ? 'selected' : ''}>${esc(p.label)}</option>`).join('')}</select></label>
        <label class="f">Warframe utilisée (mods « Link »)<select data-set="owner">${frames.map((f) => `<option value="${esc(f.id)}" ${f.id === owner?.id ? 'selected' : ''}>${esc(f.name)}${isOwnedItem(f.id) ? ' ✓' : ''}</option>`).join('')}</select></label>
      </div>
      <p class="muted" style="margin-top:8px"><small>Les mods « Link » (Link Vitality, Link Fiber, Link Redirection) donnent une part des PV, de l'armure ou des boucliers de base de la warframe choisie. Les préceptes (pouvoirs du compagnon) ne sont pas chiffrés : la configuration automatique les ajoute dans la place restante. Profil « Butin » : priorité aux mods qui doublent les ramassages (Loyal / Resourceful / Prosperous Retriever, pour les bêtes) et au ramassage automatique.</small></p>`;
  }
  if (st.kind === 'frame') {
    const prof = profileKey(item);
    return `<h3>Objectif de la configuration automatique</h3>
      <div class="filters">
        <label class="f">Profil
          <select data-set="profile">${Object.entries(FRAME_PROFILES).map(([k, p]) => `<option value="${k}" ${k === prof ? 'selected' : ''}>${esc(p.label)}${k === defaultProfile(item) ? ' (conseillé)' : ''}</option>`).join('')}</select></label>
        ${['str', 'dur', 'rng', 'eff'].map((k) => `<label class="f">${{ str: 'Puissance', dur: 'Durée', rng: 'Portée', eff: 'Efficacité' }[k]} min. (%)<input type="number" min="0" max="400" step="5" data-min="${k}" value="${st.frame.mins[k] || ''}" placeholder="—"></label>`).join('')}
      </div>
      <p class="muted" style="margin-top:8px"><small>Les données publiques ne détaillent pas les valeurs chiffrées de chaque pouvoir : l'optimisation porte sur les 4 statistiques de pouvoir et la survie (PV effectifs), pondérées selon le profil.</small></p>`;
  }
  return `<h3>Cible et conditions</h3>
    <div class="filters">
      <label class="f">Faction<select data-set="faction">${Object.entries(FACTIONS).map(([k, f]) => `<option value="${k}" ${k === o.faction ? 'selected' : ''}>${esc(f.name)}</option>`).join('')}</select></label>
      <label class="f">Ennemi<select data-set="enemyIdx">${(ENEMIES[o.faction] || ENEMIES.other).map((e, i) => `<option value="${i}" ${i === o.enemyIdx ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}</select></label>
      <label class="f">Niveau<input type="number" min="1" max="9999" data-set="level" value="${o.level}"></label>
      <label class="chk"><input type="checkbox" data-set="sp" ${o.sp ? 'checked' : ''}> Steel Path</label>
      <label class="f">Objectif<select data-set="metric">
        <option value="effective" ${o.metric === 'effective' ? 'selected' : ''}>DPS effectif contre la cible</option>
        <option value="total" ${o.metric === 'total' ? 'selected' : ''}>DPS brut (direct + statuts)</option>
        <option value="burst" ${o.metric === 'burst' ? 'selected' : ''}>DPS en rafale</option></select></label>
      <label class="f">Réduction d'armure externe (%)<input type="number" min="0" max="100" step="5" data-set="armorStrip" value="${Math.round(o.armorStrip * 100)}"></label>
    </div>
    <div class="row" style="margin-top:10px">
      <label class="chk"><input type="checkbox" data-cond="kill" ${c.kill ? 'checked' : ''}> Bonus à l'élimination (Galvanized… cumul max)</label>
      <label class="chk"><input type="checkbox" data-cond="headshot" ${c.headshot ? 'checked' : ''}> Visée / tir à la tête</label>
      <label class="chk"><input type="checkbox" data-cond="other" ${c.other ? 'checked' : ''}> Autres conditions</label>
      <label class="f" style="flex-direction:row;align-items:center;gap:6px">Combo ×<input type="number" min="1" max="12" data-cond="combo" value="${c.combo}" style="width:60px"></label>
      <label class="f" style="flex-direction:row;align-items:center;gap:6px">Statuts sur la cible<input type="number" min="0" max="12" data-cond="statuses" value="${c.statuses}" style="width:60px"></label>
    </div>`;
}

// Sélecteur de polarité avec les symboles officiels (bouton + menu).
function polSelect(cur) {
  const name = cur ? POLARITY_INFO[cur]?.name : 'aucune';
  return `<span class="pol-pick">
    <button type="button" class="pol-btn ${cur ? 'set' : ''}" data-polbtn title="Polarité de l'emplacement : ${esc(name)} — cliquer pour changer (1 forma)">${cur ? polIcon(cur, 15) : '·'}</button>
    <span class="pol-menu" hidden>
      <button type="button" data-setpol="" title="Aucune polarité">·</button>
      ${POLARITIES.map((p) => `<button type="button" data-setpol="${p}" class="${p === cur ? 'on' : ''}" title="${esc(POLARITY_INFO[p].name)}">${polIcon(p, 16)}</button>`).join('')}
    </span>
  </span>`;
}

function slotHtml(key, type, idx, slot, item) {
  const m = slot?.modId ? mods()[slot.modId] : null;
  const title = type === 'special' ? (st.kind === 'frame' ? 'Aura' : 'Posture') : type === 'exilus' ? 'Exilus' : `#${idx + 1}`;
  let cost = '';
  let cls = '';
  if (m) {
    if (type === 'special') {
      cost = '+' + specialBonus(m, slot.rank, slot.pol);
    } else {
      cost = slotCost(m, slot.rank, slot.pol);
    }
    if (slot.pol && m.pol) cls = slot.pol === m.pol ? 'match' : 'mismatch';
  }
  const maxR = m ? m.max : 0;
  const owned = m ? ownedRank(m.id) : null;
  const rankLimit = key === 'A' && owned != null && !st.useMaxRank ? owned : maxR;
  return `<div class="slot ${m ? 'filled has-card' : ''}" data-key="${key}" data-type="${type}" data-idx="${idx}">
    <div class="slot-head">${polSelect(slot?.pol || '')}<span>${esc(title)}</span><span class="slot-x-space"></span></div>
    ${m ? `${modCard(m, { rank: rankOf(m, slot.rank), cost, costCls: cls, size: 'sm' })}
      <div class="slot-foot"><span>Rang <select data-rank>${Array.from({ length: maxR + 1 }, (_, r) => `<option value="${r}" ${r === rankOf(m, slot.rank) ? 'selected' : ''} ${r > rankLimit ? 'disabled' : ''}>${r}</option>`).join('')}</select></span></div>
      <button class="x" data-clear title="Retirer ce mod" aria-label="Retirer ce mod">×</button>` : '<div class="muted" style="margin:auto;font-size:12px">+ ajouter</div>'}
  </div>`;
}

function buildColumn(item, key) {
  const b = st.builds[key];
  const cap = computeCapacity(b, item, mods());
  const over = cap.used > cap.capacity;
  const attacks = st.kind === 'weapon' ? (item.attacks?.length ? item.attacks : [{ name: 'Tir normal' }]) : [];
  const saved = S.builds.filter((x) => x.itemId === item.id);
  return `<div class="card build-col" data-col="${key}">
    <h2>${LABEL[key]} <span class="badge">${SUB[key]}</span>${st.saved[key] ? `<span class="badge">${esc(st.saved[key].name)}</span>` : ''}</h2>
    <div class="row" style="margin-bottom:10px">
      <button class="primary" data-act="auto">⚙ Configuration automatique</button>
      <label class="f" style="flex-direction:row;align-items:center;gap:6px">Formas max<input type="number" min="0" max="10" data-forma value="${st.forma[key]}" style="width:56px"></label>
      <label class="chk" title="Partir des polarités déjà posées"><input type="checkbox" data-keep ${st.keepPol[key] ? 'checked' : ''}> garder mes polarités</label>
      ${key === 'A' ? `<label class="chk" title="Simuler vos mods comme s'ils étaient montés au rang maximum"><input type="checkbox" data-maxrank ${st.useMaxRank ? 'checked' : ''}> mes mods au rang max</label>` : ''}
    </div>
    <div class="row" style="margin-bottom:10px">
      ${attacks.length > 1 ? `<select data-attack title="Mode d'attaque">${attacks.map((a, i) => `<option value="${i}" ${i === (b.attack || 0) ? 'selected' : ''}>${esc(attackFR(a.name))}</option>`).join('')}</select>` : ''}
      <label class="chk"><input type="checkbox" data-reactor ${b.reactor ? 'checked' : ''}> ${st.kind === 'weapon' ? 'Catalyseur Orokin' : 'Réacteur Orokin'}</label>
      <span class="spacer"></span>
      <button class="small" data-act="copy">Copier vers ${key === 'A' ? 'B' : 'A'}</button>
      <button class="small" data-act="clear">Vider</button>
      <button class="small" data-act="save">Sauvegarder</button>
      ${saved.length ? `<select data-load><option value="">Charger…</option>${saved.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('')}</select>` : ''}
    </div>
    ${b.special || b.exilus ? `<div class="slots top">
      ${b.special ? slotHtml(key, 'special', 0, b.special, item) : '<div></div>'}
      ${b.exilus ? slotHtml(key, 'exilus', 0, b.exilus, item) : '<div></div>'}
    </div>` : ''}
    <div class="slots">${b.slots.map((s, i) => slotHtml(key, 'regular', i, s, item)).join('')}</div>
    <div class="cap-bar ${over ? 'over' : ''}">
      <span>Capacité <strong>${cap.used}/${cap.capacity}</strong></span>
      <div class="progress"><span style="width:${Math.min(100, (cap.used / Math.max(1, cap.capacity)) * 100)}%"></span></div>
      <span>Formas : <strong>${cap.forma}</strong>${cap.umbra ? ` + ${cap.umbra} Umbra` : ''}</span>
    </div>
    ${over ? '<div class="notice bad"><small>Capacité dépassée : ajoutez des formas (polarités) ou retirez/baissez des mods.</small></div>' : ''}
    ${conflictNotice(b)}
  </div>`;
}

// Couples de mods équipés que le jeu interdit ensemble (builds sauvegardés avant la règle, par ex.).
function conflictNotice(b) {
  const eq = [b.special, b.exilus, ...b.slots].filter((s) => s?.modId && mods()[s.modId]).map((s) => mods()[s.modId]);
  const pairs = [];
  for (let i = 0; i < eq.length; i++) for (let j = i + 1; j < eq.length; j++) if (modsConflict(eq[i], eq[j])) pairs.push(esc(eq[i].name) + ' + ' + esc(eq[j].name));
  return pairs.length ? `<div class="notice bad"><small>Combinaison impossible en jeu : ${pairs.join(', ')}. Retirez l'un des deux mods.</small></div>` : '';
}

function deltaCell(a, b, higherBetter = true) {
  if (!Number.isFinite(a) || !Number.isFinite(b) || a === 0) return '<td class="num delta"></td>';
  const d = b / a - 1;
  if (Math.abs(d) < 0.0005) return '<td class="num delta">=</td>';
  const up = higherBetter ? d > 0 : d < 0;
  return `<td class="num delta ${up ? 'up' : 'down'}">${d > 0 ? '+' : ''}${fmt(d * 100, 1)} %</td>`;
}

function comparison(item) {
  const A = st.builds.A;
  const B = st.builds.B;
  if (st.kind === 'companion') {
    const owner = ownerStats();
    const a = computeCompanion(item, A, mods(), owner);
    const b = computeCompanion(item, B, mods(), owner);
    const m = (x) => (x ? fmt(x, 1) + ' m' : '—');
    const p2 = (x) => (x ? pct(x, 1) : '—');
    const rows = [
      ['Points de vie', 'hp', fmt], ['Boucliers', 'sh', fmt], ['Armure', 'ar', fmt], ['Réduction de dégâts (armure)', 'dr', (x) => pct(x, 1)],
      ['PV effectifs (PV/(1-RD) + boucliers)', 'ehp', fmt], ['Recharge des boucliers', 'shRegen', (x) => (x ? '+' + pct(x) : '—')],
      ['Chance de doubler les ressources ramassées', 'lootRes', p2], ['Chance de doubler les crédits ramassés', 'lootCred', p2],
      ['Radar à butin', 'radar', m], ['Ramassage automatique (rayon)', 'vacuum', m],
    ];
    return `<h2>Comparaison</h2><table class="compare"><thead><tr><th>Statistique</th><th class="num">Build A</th><th class="num">Build B</th><th class="num">B vs A</th></tr></thead><tbody>
      ${rows.map(([l, k, f]) => `<tr><td>${l}</td><td class="num">${f(a[k])}</td><td class="num">${f(b[k])}</td>${deltaCell(a[k], b[k])}</tr>`).join('')}
      <tr><td>Préceptes et mods propres équipés</td><td>${esc(a.precepts.map((x) => x.name).join(', ') || '—')}</td><td>${esc(b.precepts.map((x) => x.name).join(', ') || '—')}</td><td></td></tr>
    </tbody></table>
    <p class="muted" style="margin-top:10px"><small>Modèle : PV, boucliers et armure de base × (1 + mods) ; mods « Link » : part des statistiques de base de ${esc(ownerFrame()?.name || 'la warframe')} ; réduction de dégâts = armure / (armure + 300), sans réduction sur les boucliers. Les chances de doubler les ramassages sont reprises dans l'Index des missions (bonus de butin). Estimation théorique.</small></p>`;
  }
  if (st.kind === 'frame') {
    const a = computeFrame(item, A, mods(), st.opts.conds);
    const b = computeFrame(item, B, mods(), st.opts.conds);
    const rows = [
      ['Puissance', 'str', pct], ...(a.str4 !== a.str || b.str4 !== b.str ? [['Puissance (4e pouvoir)', 'str4', pct]] : []),
      ['Durée', 'dur', pct], ['Portée', 'rng', pct], ['Efficacité', 'eff', pct],
      ['Coût en énergie (×)', 'costMult', (x) => '×' + fmt(x, 2), false],
      ['Points de vie', 'hp', fmt], ['Boucliers', 'sh', fmt], ['Armure', 'ar', fmt], ['Réduction de dégâts (armure)', 'dr', (x) => pct(x, 1)],
      ['PV effectifs (PV/(1-RD) + boucliers)', 'ehp', fmt], ['Énergie max', 'en', fmt], ['Vitesse de sprint', 'spd', (x) => fmt(x, 2)], ['Vitesse d\'incantation', 'cast', pct],
    ];
    return `<h2>Comparaison</h2><table class="compare"><thead><tr><th>Statistique</th><th class="num">Build A</th><th class="num">Build B</th><th class="num">B vs A</th></tr></thead><tbody>
      ${rows.map(([l, k, f, hb = true]) => `<tr><td>${l}</td><td class="num">${f(a[k])}</td><td class="num">${f(b[k])}</td>${deltaCell(a[k], b[k], hb)}</tr>`).join('')}
      ${a.auraArmor || b.auraArmor ? `<tr><td>Réduction d'armure ennemie (aura)</td><td class="num">${pct(a.auraArmor)}</td><td class="num">${pct(b.auraArmor)}</td><td></td></tr>` : ''}
    </tbody></table>`;
  }
  const wo = weaponOpts();
  const a = computeWeapon(item, A, mods(), wo);
  const b = computeWeapon(item, B, mods(), wo);
  const en = a.vs.enemy;
  const rows = [
    ['Mode d\'attaque', (r) => esc(attackFR(r.attack)), null],
    ['Dégâts par projectile', (r) => fmt(r.perPellet, 1), 'perPellet'],
    ['Multishot', (r) => fmt(r.ms, 2), 'ms'],
    ['Chance critique', (r) => pct(r.cc, 1), 'cc'],
    ['Multiplicateur critique', (r) => '×' + fmt(r.cd, 2), 'cd'],
    ['Chance de statut', (r) => pct(r.sc, 1), 'sc'],
    ['Cadence', (r) => fmt(r.fr, 2) + '/s', 'fr'],
    ...(item.group !== 'melee' ? [['Chargeur', (r) => fmt(r.mag), 'mag'], ['Rechargement', (r) => fmt(r.reload, 2) + ' s', 'reload', false]] : []),
    ['Statuts par seconde', (r) => fmt(r.procRate, 1), 'procRate'],
    ['DPS en rafale', (r) => compact(r.burst), 'burst'],
    ['DPS soutenu (avec rechargement)', (r) => compact(r.sustained), 'sustained'],
    ['DPS des statuts (DoT)', (r) => compact(r.dot), 'dot'],
    ['<strong>DPS total brut</strong>', (r) => `<strong>${compact(r.total)}</strong>`, 'total'],
  ];
  const vsRows = [
    ['Armure après réductions', (r) => fmt(r.vs.armorAfter) + ` (${pct(r.vs.dr)} RD)`, (r) => r.vs.armorAfter, false],
    ['Bonus Viral sur la santé', (r) => '+' + pct(r.vs.viral), (r) => r.vs.viral],
    ['<strong>DPS effectif</strong>', (r) => `<strong>${compact(r.vs.effective)}</strong>`, (r) => r.vs.effective],
    ['Temps pour tuer (TTK)', (r) => seconds(r.vs.ttk), (r) => r.vs.ttk, false],
  ];
  return `<h2>Comparaison & estimation du DPS</h2>
    <table class="compare"><thead><tr><th>Statistique</th><th class="num">Build A</th><th class="num">Build B</th><th class="num">B vs A</th></tr></thead><tbody>
      ${rows.map(([l, f, k, hb = true]) => `<tr><td>${l}</td><td class="num">${f(a)}</td><td class="num">${f(b)}</td>${k ? deltaCell(a[k], b[k], hb) : '<td></td>'}</tr>`).join('')}
      <tr><td colspan="4"><h3 style="margin:10px 0 0">Contre ${esc(en.name)} niveau ${en.level} (${esc(FACTIONS[st.opts.faction]?.name)}) – ${fmt(en.hp)} PV, ${fmt(en.sh)} boucliers, ${fmt(en.ar)} armure</h3></td></tr>
      ${vsRows.map(([l, f, g, hb = true]) => `<tr><td>${l}</td><td class="num">${f(a)}</td><td class="num">${f(b)}</td>${deltaCell(g(a), g(b), hb)}</tr>`).join('')}
      <tr><td>Types de dégâts (par projectile)</td>
        <td><div class="dmg-types">${typesChips(a.types)}</div></td><td><div class="dmg-types">${typesChips(b.types)}</div></td><td></td></tr>
    </tbody></table>
    <p class="muted" style="margin-top:10px"><small>Modèle : dégâts de base × mods, combinaison élémentaire selon l'ordre des emplacements, critique moyen (1 + CC × (CD − 1)), multishot, cadence et rechargement ; statuts : Tranchant 35 %, Feu/Poison/Électrique/Gaz 50 % des dégâts de base par tick sur 6 s ; Viral (+100 % puis +25 %/cumul), Corrosif (26 % puis +6 %/cumul) et Feu (−50 %) sur l'armure ; faiblesses de faction ×1,5 / résistances ×0,5 ; armure ennemie : 90 % × armure/2700. Les rivens, arcanes, incarnons et bonus de pouvoirs ne sont pas inclus. Estimation théorique : la précision, le temps de montée des statuts et les points faibles ne sont pas simulés.</small></p>`;
}

function typesChips(types) {
  return Object.entries(types).filter(([, v]) => v > 0.05).sort((x, y) => y[1] - x[1]).map(([k, v]) => `<span class="chip">${esc(DAMAGE_FR[k] || k)} ${fmt(v, 0)}</span>`).join('');
}

// ---------------------------------------------------------------------------
function getSlot(b, type, idx) {
  if (type === 'special') return b.special;
  if (type === 'exilus') return b.exilus;
  return b.slots[idx];
}
function setSlot(b, type, idx, val) {
  if (type === 'special') b.special = val;
  else if (type === 'exilus') b.exilus = val;
  else b.slots[idx] = val;
}

function bindBody(body, item) {
  const redraw = () => drawBody(body);
  // Réglages
  body.querySelectorAll('[data-set]').forEach((inp) => inp.addEventListener('change', () => {
    const k = inp.dataset.set;
    if (k === 'profile') st.frame.profile = inp.value;
    else if (k === 'cprofile') st.companion.profile = inp.value;
    else if (k === 'owner') st.companion.owner = inp.value;
    else if (k === 'sp') st.opts.sp = inp.checked;
    else if (k === 'faction') {
      st.opts.faction = inp.value;
      st.opts.enemyIdx = 0;
    } else if (k === 'enemyIdx' || k === 'level') st.opts[k] = Math.max(0, +inp.value || 0) || (k === 'level' ? 1 : 0);
    else if (k === 'armorStrip') st.opts.armorStrip = Math.min(100, Math.max(0, +inp.value || 0)) / 100;
    else st.opts[k] = inp.value;
    redraw();
  }));
  body.querySelectorAll('[data-min]').forEach((inp) => inp.addEventListener('change', () => {
    st.frame.mins[inp.dataset.min] = Math.max(0, +inp.value || 0);
  }));
  body.querySelectorAll('[data-cond]').forEach((inp) => inp.addEventListener('change', () => {
    const k = inp.dataset.cond;
    st.opts.conds[k] = inp.type === 'checkbox' ? inp.checked : Math.max(k === 'combo' ? 1 : 0, +inp.value || 0);
    redraw();
  }));

  body.querySelectorAll('.build-col').forEach((col) => {
    const key = col.dataset.col;
    const b = st.builds[key];
    col.querySelector('[data-forma]').addEventListener('change', (e) => (st.forma[key] = Math.max(0, Math.min(10, +e.target.value || 0))));
    col.querySelector('[data-keep]').addEventListener('change', (e) => (st.keepPol[key] = e.target.checked));
    col.querySelector('[data-maxrank]')?.addEventListener('change', (e) => {
      st.useMaxRank = e.target.checked;
      redraw();
    });
    col.querySelector('[data-reactor]').addEventListener('change', (e) => {
      b.reactor = e.target.checked;
      redraw();
    });
    col.querySelector('[data-attack]')?.addEventListener('change', (e) => {
      b.attack = +e.target.value;
      redraw();
    });
    col.querySelector('[data-load]')?.addEventListener('change', (e) => {
      const s = S.builds.find((x) => x.id === e.target.value);
      if (s) {
        st.builds[key] = cloneBuild(s.build);
        st.saved[key] = s;
        redraw();
      }
    });
    col.querySelectorAll('[data-act]').forEach((btn) => btn.addEventListener('click', async () => {
      const act = btn.dataset.act;
      if (act === 'auto') {
        const pools = poolsFor(item, st.kind, key === 'A', b.special);
        if (!pools.regular.length) {
          toast(key === 'A' ? 'Aucun de vos mods connus ne correspond à cet équipement.' : 'Aucun mod compatible.', 'bad');
          return;
        }
        btn.disabled = true;
        btn.textContent = 'Calcul…';
        await new Promise((r) => setTimeout(r, 20));
        const t0 = performance.now();
        const res = autoConfigure({ item, template: b, pools, formaMax: st.forma[key], keepPolarities: st.keepPol[key], evaluate: evaluator(item, st.kind) });
        res.attack = b.attack;
        res.reactor = b.reactor;
        st.builds[key] = res;
        st.saved[key] = null;
        toast(`Configuration automatique calculée en ${fmt(performance.now() - t0)} ms.`);
        redraw();
      } else if (act === 'copy') {
        const other = key === 'A' ? 'B' : 'A';
        st.builds[other] = cloneBuild(b);
        if (other === 'A') {
          // Vérifie les mods non possédés
          const missing = st.builds.A.slots.filter((s) => s.modId && ownedRank(s.modId) == null).length;
          if (missing) toast(`${missing} mod(s) copiés ne sont pas dans votre collection.`, 'bad');
        }
        redraw();
      } else if (act === 'clear') {
        st.builds[key] = newBuild(item, st.kind);
        st.builds[key].reactor = b.reactor;
        st.saved[key] = null;
        redraw();
      } else if (act === 'save') {
        const name = prompt(tr('Nom du build :'), st.saved[key]?.name || `${item.name} – ${SUB[key]}`);
        if (!name) return;
        const saved = await api.saveBuild({ id: st.saved[key]?.name === name ? st.saved[key].id : undefined, name, itemId: item.id, kind: st.kind, owned: key === 'A', build: b });
        S.builds = await api.builds();
        st.saved[key] = saved;
        toast('Build sauvegardé.');
        redraw();
      }
    }));
    col.querySelectorAll('.slot').forEach((slotEl) => {
      const type = slotEl.dataset.type;
      const idx = +slotEl.dataset.idx;
      const menu = slotEl.querySelector('.pol-menu');
      slotEl.querySelector('[data-polbtn]').addEventListener('click', (e) => {
        e.stopPropagation();
        const open = menu.hidden;
        body.querySelectorAll('.pol-menu').forEach((m) => (m.hidden = true));
        menu.hidden = !open;
      });
      menu.addEventListener('click', (e) => {
        e.stopPropagation();
        const btn = e.target.closest('[data-setpol]');
        if (!btn) return;
        getSlot(b, type, idx).pol = btn.dataset.setpol || null;
        redraw();
      });
      slotEl.querySelector('[data-rank]')?.addEventListener('change', (e) => {
        getSlot(b, type, idx).rank = +e.target.value;
        redraw();
      });
      slotEl.querySelector('[data-clear]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        const s = getSlot(b, type, idx);
        s.modId = null;
        s.rank = null;
        redraw();
      });
      slotEl.addEventListener('click', (e) => {
        if (e.target.closest('select,button,.pol-menu')) return;
        openPicker(item, key, type, idx, redraw);
      });
    });
  });
}

function openPicker(item, key, type, idx, redraw) {
  const b = st.builds[key];
  const comp = compatibleMods(S.bundle.mods, item, st.kind);
  let list = type === 'special' ? comp.special : type === 'exilus' ? comp.exilus : comp.regular;
  const ownedOnly = key === 'A';
  const ev = evaluator(item, st.kind);
  const baseScore = ev(b);
  const cur = getSlot(b, type, idx);
  const equipped = [b.special, b.exilus, ...b.slots].filter((s) => s && s !== cur && s.modId && mods()[s.modId]).map((s) => mods()[s.modId]);
  const rows = list.map((m) => {
    const owned = ownedRank(m.id);
    const rank = ownedOnly ? (st.useMaxRank ? m.max : owned) : m.max;
    const available = !ownedOnly || owned != null;
    const conflict = conflictWith(m, equipped);
    let gain = null;
    if (available && !conflict) {
      const trial = cloneBuild(b);
      setSlot(trial, type, idx, { ...getSlot(trial, type, idx), modId: m.id, rank });
      const s = ev(trial);
      gain = st.kind !== 'weapon' ? Math.exp(s - baseScore) - 1 : baseScore > 0 ? s / baseScore - 1 : s > 0 ? Infinity : 0;
    }
    const cost = type === 'special' ? '+' + specialBonus(m, rank ?? m.max, cur.pol) : slotCost(m, rank ?? m.max, cur.pol);
    return { m, owned, rank, available, conflict, gain, cost };
  });
  rows.sort((x, y) => (y.available - x.available) || ((y.gain ?? -9) - (x.gain ?? -9)) || x.m.name.localeCompare(y.m.name));
  const title = type === 'special' ? (st.kind === 'frame' ? 'Choisir une aura' : 'Choisir une posture') : type === 'exilus' ? 'Choisir un mod exilus' : `Emplacement ${idx + 1}`;
  openModal(`
    <div class="modal-head"><h2 style="margin:0">${esc(title)} – ${LABEL[key]} (${SUB[key]})</h2><button data-close>Fermer</button></div>
    <input id="pk-q" placeholder="Filtrer (nom ou effet)…" style="width:100%">
    ${type === 'special' && st.kind === 'weapon' ? '<p class="muted"><small>La classe d\'arme des postures n\'est pas fournie par les données : choisissez la posture adaptée à votre arme (polarité conseillée : ' + polBadge(item.stPol) + ').</small></p>' : ''}
    <div class="picker-list" id="pk-list"></div>`, {
    onMount: (root, close) => {
      const listEl = root.querySelector('#pk-list');
      const draw = (q) => {
        const n = norm(q);
        listEl.innerHTML = rows.filter((r) => !n || norm(r.m.name).includes(n) || norm(r.m.en).includes(n) || norm((r.m.desc || []).join(' ')).includes(n) || norm(r.m.stats.join(' ')).includes(n)).slice(0, 200).map((r, i) => `
          <div class="picker-item ${r.available && !r.conflict ? '' : 'disabled'}" data-i="${rows.indexOf(r)}">
            <div class="pk-main">${modCard(r.m, { rank: r.rank ?? r.m.max, size: 'xs' })}<div style="min-width:0"><div class="row" style="gap:6px">${polBadge(r.m.pol)}<strong>${esc(r.m.name)}</strong>
              <small class="muted">coût ${r.cost}</small>
              ${r.owned != null ? `<span class="chip good">possédé rang ${r.owned}</span>` : ownedOnly ? '<span class="chip">non possédé</span>' : ''}
              ${r.conflict ? `<span class="chip bad" title="Le jeu interdit d'équiper ces deux mods ensemble">${r.conflict.id === r.m.id ? 'déjà équipé' : 'incompatible avec ' + esc(r.conflict.name)}</span>` : ''}</div>
              <small class="muted">${esc(modDesc(r.m, r.rank ?? r.m.max).join(' · ') || '—')}</small></div></div>
            <div class="gain ${r.gain > 0.0005 ? 'up' : r.gain < -0.0005 ? 'down' : ''}">${r.gain == null ? '' : !Number.isFinite(r.gain) ? '+∞' : (r.gain > 0 ? '+' : '') + fmt(r.gain * 100, 1) + ' %'}</div>
          </div>`).join('') || '<p class="muted">Aucun mod.</p>';
      };
      draw('');
      root.querySelector('#pk-q').addEventListener('input', (e) => draw(e.target.value));
      root.querySelector('#pk-q').focus();
      listEl.addEventListener('click', (e) => {
        const it = e.target.closest('[data-i]');
        if (!it) return;
        const r = rows[+it.dataset.i];
        if (!r.available || r.conflict) return;
        setSlot(b, type, idx, { ...cur, modId: r.m.id, rank: r.rank ?? r.m.max });
        close();
        redraw();
      });
    },
  });
}
