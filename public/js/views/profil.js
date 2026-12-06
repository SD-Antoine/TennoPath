// Page Complétion (anciennement « Profil ») : pourcentages de complétion (équipements, quêtes, cosmétiques, carte stellaire).
import { api } from '../api.js';
import { S, rankFromXP } from '../state.js';
import { esc, fmt, pct, toast } from '../ui.js';
import { planetFR } from '../engine/constants.js';

export const STAR_PLANETS = ['Mercury', 'Venus', 'Earth', 'Lua', 'Mars', 'Phobos', 'Deimos', 'Ceres', 'Jupiter', 'Europa', 'Saturn', 'Uranus', 'Neptune', 'Pluto', 'Sedna', 'Eris', 'Void', 'Kuva Fortress', 'Zariman'];
const FRAME_LIKE = new Set(['Warframe', 'Compagnon', 'Sentinelle', 'Archwing', 'Necramech']);
const WEAPON_GROUPS = [
  ['Primaire', 'Armes principales'], ['Secondaire', 'Armes secondaires'], ['Mêlée', 'Armes de mêlée'],
  ['Arch-Gun', 'Arch-Guns'], ['Arch-Mêlée', 'Arch-Mêlée'], ['Arme de sentinelle', 'Armes de compagnon'],
];
const OTHER_GROUPS = [['Compagnon', 'Compagnons'], ['Sentinelle', 'Sentinelles'], ['Archwing', 'Archwings'], ['Necramech', 'Necramechs']];
const SUB_FR = {
  Rifle: 'Fusils', Shotgun: 'Fusils à pompe', Bow: 'Arcs', Sniper: 'Fusils de précision', Launcher: 'Lanceurs',
  Pistol: 'Pistolets', 'Dual Pistols': 'Pistolets doubles', Throwing: 'Armes de lancer', Melee: 'Armes de mêlée',
  'Zaw Component': 'Zaws (frappes)',
};
const SUB_OF = { Primaire: ['Rifle', 'Shotgun', 'Bow', 'Sniper', 'Launcher'], Secondaire: ['Pistol', 'Dual Pistols', 'Throwing'], Mêlée: ['Melee', 'Zaw Component'] };

let collection = null; // réponse de /api/collection
let openQuests = false;

const isMastered = (uid, it) => {
  const xp = S.player.xp.get(uid);
  const max = it.max || 30;
  return xp != null && rankFromXP(xp, FRAME_LIKE.has(it.c), max) >= max;
};
const isOwned = (uid) => (S.player.hasInventory ? S.player.owned.has(uid) : S.player.xp.has(uid));

function tally(entries) {
  const t = { total: 0, owned: 0, mastered: 0 };
  for (const e of entries) {
    t.total++;
    if (e.owned) t.owned++;
    if (e.mastered) t.mastered++;
  }
  return t;
}

// Warframes : une version de base et sa version Prime ne comptent qu'une fois.
function frameFamilies() {
  const fam = new Map();
  for (const [uid, it] of Object.entries(S.bundle.items)) {
    if (it.c !== 'Warframe' || !it.m) continue;
    const key = String(it.e || it.n).replace(/\s+Prime$/i, '').toLowerCase();
    const f = fam.get(key) || { owned: false, mastered: false, n: 0 };
    f.n++;
    f.owned = f.owned || isOwned(uid);
    f.mastered = f.mastered || isMastered(uid, it);
    fam.set(key, f);
  }
  return [...fam.values()];
}

function itemsOf(cat, sub = null) {
  const out = [];
  for (const [uid, it] of Object.entries(S.bundle.items)) {
    if (it.c !== cat || !(it.m || S.player.xp.has(uid))) continue;
    if (sub === '__other') {
      if ((SUB_OF[cat] || []).includes(it.t)) continue;
    } else if (sub && it.t !== sub) continue;
    out.push({ owned: isOwned(uid), mastered: isMastered(uid, it) });
  }
  return out;
}

export function equipment() {
  const frames = tally(frameFamilies());
  const weapons = WEAPON_GROUPS.map(([cat, label]) => {
    const t = tally(itemsOf(cat));
    const subs = (SUB_OF[cat] || []).map((s) => ({ label: SUB_FR[s] || s, ...tally(itemsOf(cat, s)) })).filter((x) => x.total);
    const other = tally(itemsOf(cat, '__other'));
    if (SUB_OF[cat] && other.total) subs.push({ label: 'Autres', ...other });
    return { label, ...t, subs };
  }).filter((g) => g.total);
  const all = [frames, ...weapons].reduce((a, g) => ({ total: a.total + g.total, owned: a.owned + g.owned, mastered: a.mastered + g.mastered }), { total: 0, owned: 0, mastered: 0 });
  const others = OTHER_GROUPS.map(([cat, label]) => ({ label, ...tally(itemsOf(cat)) })).filter((g) => g.total);
  return { frames, weapons, all, others };
}

export function planets() {
  const per = {};
  for (const n of S.bundle.nodes) {
    if (!STAR_PLANETS.includes(n.planet) || n.darkSector) continue;
    const e = (per[n.planet] = per[n.planet] || { total: 0, done: 0, sp: 0 });
    e.total++;
    const m = S.player.missions.get(n.id);
    if (m?.c > 0 || m?.sp) e.done++;
    if (m?.sp) e.sp++;
  }
  const all = Object.values(per).reduce((a, e) => ({ total: a.total + e.total, done: a.done + e.done, sp: a.sp + e.sp }), { total: 0, done: 0, sp: 0 });
  return { per, all };
}

const bar = (v, max, cls = '') => `<div class="progress ${cls}"><span style="width:${max ? Math.min(100, (v / max) * 100) : 0}%"></span></div>`;
const cell = (v, max) => (v == null ? '<td class="num muted">—</td><td></td>' : `<td class="num">${fmt(v)}/${fmt(max)} <strong>${pct(max ? v / max : 0)}</strong></td><td class="bar-cell">${bar(v, max)}</td>`);

function eqRow(label, t, { sub = false, strong = false } = {}) {
  return `<tr class="${sub ? 'sub' : ''} ${strong ? 'total' : ''}"><td>${sub ? '<span class="muted">└</span> ' : ''}${strong ? `<strong>${esc(label)}</strong>` : esc(label)}</td>${cell(t.owned, t.total)}${cell(t.mastered, t.total)}</tr>`;
}

function kpi(value, label, sub = '') {
  return `<div class="card kpi"><span class="v">${value}</span><span class="l">${esc(label)}</span>${sub ? `<small class="muted">${sub}</small>` : ''}</div>`;
}

function draw(el) {
  const p = S.player;
  const eq = equipment();
  const pl = planets();
  const col = collection;
  const inv = p.hasInventory;
  const q = col?.quests;
  const cos = col?.cosmetics;
  const ownedLabel = inv ? 'Possédés' : 'Déjà possédés';
  el.innerHTML = `
    <div class="page-head">
      <div><h1>Complétion${p.name ? ' – ' + esc(p.name) : ''}</h1>
      <p>${p.mr != null ? 'Rang de maîtrise ' + esc(p.mr) + ' · ' : ''}Pourcentages de complétion de votre compte.</p></div>
      <div class="row"><a class="btn" href="#/missions/a-faire">Ma liste à faire</a></div>
    </div>
    ${p.hasProfile || inv ? '' : '<div class="notice" style="margin-bottom:14px">Compte non lié : <a href="#/parametres/liaison">liez votre jeu</a> pour remplir cette page.</div>'}
    <div class="grid c5">
      ${kpi(pct(eq.all.total ? eq.all.mastered / eq.all.total : 0), 'Équipements maîtrisés', `${fmt(eq.all.mastered)}/${fmt(eq.all.total)} · ${ownedLabel.toLowerCase()} ${pct(eq.all.total ? eq.all.owned / eq.all.total : 0)}`)}
      ${kpi(q && inv ? pct(q.total ? q.done / q.total : 0) : '—', 'Quêtes terminées', q && inv ? `${q.done}/${q.total}` : 'inventaire requis')}
      ${kpi(cos && inv ? pct(cos.total ? cos.owned / cos.total : 0, 1) : '—', 'Cosmétiques possédés', cos && inv ? `${fmt(cos.owned)}/${fmt(cos.total)}` : 'inventaire requis')}
      ${kpi(p.missions.size ? pct(pl.all.done / pl.all.total) : '—', 'Carte stellaire', p.missions.size ? `${pl.all.done}/${pl.all.total} nœuds` : '')}
      ${kpi(p.missions.size ? pct(pl.all.sp / pl.all.total) : '—', 'Steel Path', p.missions.size ? `${pl.all.sp}/${pl.all.total} nœuds` : '')}
    </div>

    <div class="grid c2 profile-grid" style="margin-top:14px">
      <div class="card">
        <h2>Équipements</h2>
        <table class="pct-table">
          <thead><tr><th>Catégorie</th><th class="num">${ownedLabel}</th><th></th><th class="num">Maîtrisés</th><th></th></tr></thead>
          <tbody>
            ${eqRow('Warframes', eq.frames)}
            ${eq.weapons.map((g) => eqRow(g.label, g) + g.subs.map((s) => eqRow(s.label, s, { sub: true })).join('')).join('')}
            ${eqRow('Total (warframes + armes)', eq.all, { strong: true })}
          </tbody>
        </table>
        <h3 style="margin-top:14px">Compagnons et véhicules</h3>
        <table class="pct-table"><tbody>${eq.others.map((g) => eqRow(g.label, g)).join('')}</tbody></table>
        <p class="muted" style="margin-top:8px"><small>Warframes : une warframe et sa version Prime comptent pour une seule (possédée ou maîtrisée si l'une des deux l'est). Armes : chaque variante (Prime, Vandal, Kuva…) compte séparément, comme en jeu. Maîtrisé = rang maximum atteint au moins une fois (objets revendus compris). ${inv ? '' : 'Sans inventaire synchronisé, « déjà possédés » = objets ayant gagné de l\'expérience (y compris revendus).'}</small></p>
      </div>

      <div class="card">
        <h2>Carte stellaire</h2>
        ${p.missions.size ? `<table class="pct-table">
          <thead><tr><th>Planète</th><th class="num">Origine</th><th></th><th class="num">Steel Path</th><th></th></tr></thead>
          <tbody>
            ${STAR_PLANETS.filter((x) => pl.per[x]).map((x) => {
              const e = pl.per[x];
              return `<tr><td>${esc(planetFR(x))}</td>${cell(e.done, e.total)}${cell(e.sp, e.total)}</tr>`;
            }).join('')}
            <tr class="total"><td><strong>Total</strong></td>${cell(pl.all.done, pl.all.total)}${cell(pl.all.sp, pl.all.total)}</tr>
          </tbody>
        </table>
        <p class="muted" style="margin-top:8px"><small>Nœuds de la carte stellaire hors Secteurs Sombres et Railjack.</small></p>` : '<p class="muted">Liez votre profil pour voir votre progression.</p>'}
      </div>
    </div>

    <div class="grid c2 profile-grid" style="margin-top:14px">
      <div class="card">
        <div class="row between"><h2 style="margin:0">Quêtes</h2>${q && inv ? `<span class="chip">${q.done}/${q.total} terminées${q.inProgress ? ' · ' + q.inProgress + ' en cours' : ''}</span>` : ''}</div>
        ${!col ? '<p class="muted">Chargement…</p>' : !inv ? '<p class="muted" style="margin-top:8px">La progression des quêtes vient de l\'inventaire : <a href="#/parametres/liaison">synchronisez depuis le jeu</a>.</p>' : `
          <div style="margin:10px 0">${bar(q.done, q.total)}</div>
          <button class="small" id="toggle-quests">${openQuests ? 'Masquer la liste' : 'Voir la liste des quêtes'}</button>
          ${openQuests ? `<div class="quest-list">${['progress', 'todo', 'done'].map((st) => {
            const list = q.list.filter((x) => x.state === st);
            if (!list.length) return '';
            const title = { progress: 'En cours', todo: 'À faire', done: 'Terminées' }[st];
            return `<h3 style="margin-top:12px">${title} (${list.length})</h3>${list.map((x) => `<div class="quest-row"><span>${st === 'done' ? '<span class="good">✓</span>' : st === 'progress' ? '◐' : '○'} ${esc(x.name)}</span>${st !== 'done' ? `<button class="small ghost" data-addquest="${esc(x.id)}" title="Ajouter à ma liste à faire">+ À faire</button>` : ''}</div>`).join('')}`;
          }).join('')}</div>` : ''}`}
      </div>

      <div class="card">
        <div class="row between"><h2 style="margin:0">Cosmétiques</h2>${cos && inv ? `<span class="chip">${fmt(cos.owned)}/${fmt(cos.total)}</span>` : ''}</div>
        ${!col ? '<p class="muted">Chargement…</p>' : !inv ? '<p class="muted" style="margin-top:8px">Les cosmétiques possédés viennent de l\'inventaire : <a href="#/parametres/liaison">synchronisez depuis le jeu</a>.</p>' : `
          <table class="pct-table" style="margin-top:8px"><tbody>
            ${cos.groups.map((g) => `<tr><td>${esc(g.label)}</td>${cell(g.owned, g.total)}</tr>`).join('')}
            <tr class="total"><td><strong>Total</strong></td>${cell(cos.owned, cos.total)}</tr>
          </tbody></table>
          <p class="muted" style="margin-top:8px"><small>Catalogue des cosmétiques présents dans les données du jeu (hors objets exclus du Codex). Il contient des objets qui ne sont plus obtenables (événements, partenariats), le total maximum atteignable est donc inférieur à 100 %.</small></p>`}
      </div>
    </div>`;

  el.querySelector('#toggle-quests')?.addEventListener('click', () => {
    openQuests = !openQuests;
    draw(el);
  });
  el.querySelectorAll('[data-addquest]').forEach((b) => b.addEventListener('click', async () => {
    try {
      await api.saveTodo({ type: 'quest', ref: b.dataset.addquest, target: 1 });
      toast('Quête ajoutée à votre liste à faire.');
      b.disabled = true;
      b.textContent = '✓ ajoutée';
    } catch (e) {
      toast(e.message, 'bad');
    }
  }));
}

export function render(el) {
  draw(el);
  api.collection().then((c) => {
    collection = c;
    if (/^#\/(completion|profil)/.test(location.hash)) draw(el);
  }).catch((e) => toast('Complétion : ' + e.message, 'bad'));
}
