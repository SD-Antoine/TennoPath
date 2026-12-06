// Tableau de bord : bannière récapitulative du profil (fixe), puis des blocs choisis par le joueur
// (routine du jour et de la semaine, boutiques, arsenal équipé, liste à faire, statistiques…),
// placés, dimensionnés et réglés avec le bouton « Personnaliser le tableau de bord ».
import { S } from '../state.js';
import { api } from '../api.js';
import { esc, fmt, pct, compact, imgUrl, openModal, toast, ago } from '../ui.js';
import { tr } from '../i18n.js';
import { readLoadout } from '../engine/loadout.js';
import { WIDGETS, SRC, ensure, head, optBool } from './dashWidgets.js';

const MAX_RANK_ICON = 51;
const IMG_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const MAX_IMG = 30 * 1024 * 1024;

// Emblème choisi par le joueur et identité (glyphe, titre), chargés depuis le serveur local.
const dash = { prefs: null, identity: null };

// --- Bannière du profil -----------------------------------------------------------------
const PENCIL = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>';
const editBtn = (what, label) => `<button type="button" class="pb-edit" data-edit="${what}" title="${esc(label)}" aria-label="${esc(label)}">${PENCIL}</button>`;
const customUrl = (slot) => {
  const v = dash.prefs?.images?.[slot]?.v;
  return v ? `/api/custom-image?slot=${slot}&v=${v}` : null;
};
// Montant avec son icône officielle ; valeur exacte en info-bulle quand elle est abrégée.
const currency = (icon, label, v, short) => {
  const shown = v == null ? '—' : short ? compact(v) : fmt(v);
  return `<span class="pb-cur" title="${esc(label)}${v != null && shown !== fmt(v) ? ' : ' + fmt(v) : ''}"><b>${shown}</b><img src="/api/icon?n=${icon}" alt="${esc(label)}" onerror="this.style.visibility='hidden'"></span>`;
};

// Bilan de jeu du profil : ennemis tués, missions terminées et taux de réussite.
function playRecord(st) {
  const kills = (st.Enemies || []).reduce((a, e) => a + (e.kills || 0), 0);
  const done = st.MissionsCompleted;
  const failed = st.MissionsFailed || 0;
  const quit = st.MissionsQuit || 0;
  const cut = st.MissionsInterrupted || 0;
  const tries = (done || 0) + failed + quit + cut;
  const rec = (v, l, title) => `<div class="pb-rec"${title ? ` title="${esc(title)}"` : ''}><span class="v">${v}</span><span class="l">${l}</span></div>`;
  return `<div class="pb-record">
    ${rec(kills ? compact(kills) : '—', 'Ennemis tués', kills ? fmt(kills) + ' ennemis tués' : '')}
    ${rec(done != null ? fmt(done) : '—', 'Missions effectuées', done != null ? `${fmt(done)} missions terminées sur ${fmt(tries)} lancées` : '')}
    ${rec(tries ? pct(done / tries) : '—', 'Taux de réussite', tries ? `${fmt(done)} réussies · ${fmt(failed)} échouées · ${fmt(quit)} abandonnées · ${fmt(cut)} interrompues` : '')}
  </div>`;
}

function bannerHtml() {
  const p = S.player;
  const st = p.stats || {};
  const id = dash.identity;
  const glyph = id?.glyph;
  const [clanName, clanTag] = (() => {
    const c = p.clan || '';
    const i = c.lastIndexOf('#');
    return i > 0 ? [c.slice(0, i), c.slice(i)] : [c, ''];
  })();
  const mr = p.mr;
  const mrLabel = mr == null ? '—' : mr > 30 ? 'L' + (mr - 30) : String(mr);
  const mrTitle = mr == null ? 'Rang de maîtrise inconnu' : mr > 30 ? `Rang de maîtrise légendaire ${mr - 30}` : `Rang de maîtrise ${mr}`;
  const hours = st.TimePlayedSec ? fmt(st.TimePlayedSec / 3600) + ' h' : '—';
  const cur = p.currencies || {};
  const emblem = customUrl('emblem');
  return `
    <div class="pb-glyph">${glyph?.img ? `<img src="${imgUrl(glyph.img)}" alt="${esc(glyph.name || 'Glyphe')}" title="${esc(glyph.name || 'Glyphe équipé')}" onerror="this.remove()">` : `<span class="pb-ph">${p.hasInventory ? 'Glyphe introuvable' : "Glyphe : synchronisez l'inventaire"}</span>`}</div>
    <div class="pb-main">
      <div class="pb-top">
        <div class="pb-id">
          <h1 class="pb-name">${esc(p.name || 'Tenno')}</h1>
          <div class="pb-title">${id?.title ? esc(id.title) : '<span class="muted">Aucun titre équipé</span>'}</div>
        </div>
        <div class="pb-mr" title="${esc(mrTitle)}"><span>${esc(mrLabel)}</span>${mr != null ? `<img src="/api/icon?n=rank${Math.min(Math.max(0, mr), MAX_RANK_ICON)}" alt="" onerror="this.style.visibility='hidden'">` : ''}</div>
      </div>
      <div class="pb-stats">
        <span class="pb-time">Temps de jeu : <b>${hours}</b></span>
        <span class="pb-curs">
          ${currency('credits', 'Crédits', cur.credits, true)}
          ${currency('endo', 'Endo', p.hasInventory ? cur.endo : null, true)}
          ${currency('platinum', 'Platinum', cur.platinum, false)}
        </span>
      </div>
    </div>
    <div class="pb-clan">
      <div class="pb-emblem editable">${emblem ? `<img src="${esc(emblem)}" alt="Emblème du clan">` : '<span class="pb-ph">Emblème du clan</span>'}${editBtn('emblem', "Choisir l'image de l'emblème")}</div>
      <div class="pb-clan-txt">${clanName ? `<div class="pb-clan-name">${esc(clanName)}</div><div class="pb-clan-tag">${esc(clanTag)}</div>` : '<div class="muted">Sans clan</div>'}</div>
    </div>
    ${playRecord(st)}`;
}

function paintBanner(root) {
  const el = root.querySelector('#pbanner');
  if (el) el.innerHTML = bannerHtml();
}

// --- Arsenal équipé ---------------------------------------------------------------------
const num = (v, d = 0) => fmt(v, d);
// Valeur modée, avec la valeur sans mods en info-bulle quand elle diffère.
function statDd(val, base, show) {
  const changed = base != null && Math.abs(val - base) > 1e-6;
  return `<dd class="${changed ? (val > base ? 'up' : 'down') : ''}"${changed ? ` title="Sans mods : ${esc(show(base))}"` : ''}>${show(val)}</dd>`;
}
const statsDl = (rows) => `<dl class="ars-stats">${rows.map(([l, v, b, show]) => `<dt>${l}</dt>${statDd(v, b, show)}`).join('')}</dl>`;
const showPct = (v) => fmt(v * 100, v < 1 ? 1 : 0) + ' %';
const showMult = (v) => '× ' + fmt(v, 1);
const showRate = (v) => fmt(v, 2);

function weaponRow(w, label) {
  if (!w) return `<div class="ars-item empty"><div class="ars-pic"></div><div><h4>${label}</h4><p class="muted">Aucune arme équipée</p></div></div>`;
  if (w.missing) return `<div class="ars-item"><div class="ars-pic"></div><div><h4>${esc(w.name)}</h4><p class="muted">Arme inconnue des données de l'appli</p></div></div>`;
  // Arme modulaire : ses pièces (« Zaw : Sepfahn · Korb · Vargeet II Jai ») ; sinon le nom de base si renommée.
  const sub = w.modular ? `${w.modular.kind === 'zaw' ? 'Zaw' : 'Kitgun'} : ${w.modular.parts.join(' · ')}` : w.sub;
  return `<div class="ars-item">
    <div class="ars-pic">${w.img ? `<img src="${imgUrl(w.img)}" alt="" loading="lazy" onerror="this.remove()">` : ''}</div>
    <div class="ars-body"><h4 title="${esc(label)}">${esc(w.name)}</h4>${sub ? `<div class="ars-sub">${esc(sub)}</div>` : ''}
      ${statsDl([
        ['Chance crit :', w.cc, w.base.cc, showPct],
        ['Dégâts crit :', w.cd, w.base.cd, showMult],
        [w.melee ? "Vitesse d'attaque :" : 'Cadence de tir :', w.fr, w.base.fr, showRate],
      ])}</div>
  </div>`;
}

function companionRow(c) {
  if (!c) return `<div class="ars-item empty"><div class="ars-pic"></div><div><h4>Compagnon</h4><p class="muted">${S.player.hasInventory ? 'Aucun compagnon équipé' : "Synchronisez l'inventaire pour voir le compagnon"}</p></div></div>`;
  if (c.missing) return `<div class="ars-item"><div class="ars-pic"></div><div><h4>${esc(c.name)}</h4><p class="muted">Compagnon inconnu des données de l'appli</p></div></div>`;
  const changed = Math.abs(c.hp - c.base.hp) > 1e-6;
  return `<div class="ars-item">
    <div class="ars-pic">${c.img ? `<img src="${imgUrl(c.img)}" alt="" loading="lazy" onerror="this.remove()">` : ''}<span class="ars-hp small" title="Santé${changed ? ' (sans mods : ' + num(c.base.hp) + ')' : ''}">${num(c.hp)}</span></div>
    <div class="ars-body"><h4>${esc(c.name)}</h4><div class="ars-type">${esc(c.sub)}</div></div>
  </div>`;
}

function arsenalHtml(L, o = {}) {
  if (!L) {
    return `<h2>Arsenal équipé</h2><p class="muted">Liez votre compte dans <a href="#/parametres/liaison">Paramètres › Liaison au jeu</a> pour afficher l'équipement en cours : le profil public donne les objets équipés, la synchronisation de l'inventaire ajoute les mods (et donc les vraies statistiques).</p>`;
  }
  const f = L.frame;
  const frameBlock = !f
    ? '<div class="ars-frame"><span class="pb-ph">Warframe inconnue</span></div>'
    : f.missing
      ? `<div class="ars-frame"><span class="pb-ph">${esc(f.name)}</span></div>`
      : `<div class="ars-frame">
          <img src="${imgUrl(f.img)}" alt="" onerror="this.remove()">
          <span class="ars-sh" title="Boucliers${Math.abs(f.sh - f.base.sh) > 1e-6 ? ' (sans mods : ' + num(f.base.sh) + ')' : ''}">${num(f.sh)}</span>
          <span class="ars-hp" title="Santé${Math.abs(f.hp - f.base.hp) > 1e-6 ? ' (sans mods : ' + num(f.base.hp) + ')' : ''}">${num(f.hp)}</span>
        </div>`;
  const frameHead = f && !f.missing
    ? `<div class="ars-head"><h3 class="ars-name">${esc(f.name)}</h3>${f.sub ? `<div class="ars-sub">${esc(f.sub)}</div>` : ''}
        ${o.stats === false ? '' : statsDl([
          ['Vitesse de course :', f.spd, f.base.spd, (v) => fmt(v, 2)],
          ['Armure :', f.ar, f.base.ar, (v) => num(v)],
          ['Énergie :', f.en, f.base.en, (v) => num(v)],
          ['Régénération de bouclier :', f.regen, f.base.regen, (v) => (v > 0 ? fmt(v, v < 100 ? 1 : 0) + '/s' : '—')],
        ])}</div>`
    : '';
  const src = L.fromProfile
    ? `équipement d'après le profil public (${ago(L.profAt)})${S.player.hasInventory ? `, mods d'après l'inventaire (${ago(L.invAt)})` : ''}`
    : `d'après l'inventaire synchronisé ${ago(L.invAt)}`;
  const notes = [...L.notes];
  if (L.noMods.length) notes.push(`mods inconnus pour ${L.noMods.join(', ')} (statistiques de base) : synchronisez l'inventaire`);
  return `<div class="row between ars-title"><h2>Arsenal équipé${L.name ? ` <span class="badge">${esc(L.name.replace(/^#\d+\s*/, '') || L.name)}</span>` : ''}</h2><small class="muted">${src}</small></div>
    <div class="ars-grid">
      ${frameBlock}
      <div class="ars-right">
        ${frameHead}
        <div class="ars-items">
          ${weaponRow(L.primary, 'Arme principale')}
          ${weaponRow(L.secondary, 'Arme secondaire')}
          ${weaponRow(L.melee, 'Arme de mêlée')}
          ${companionRow(L.companion)}
        </div>
      </div>
    </div>
    ${o.note === false ? '' : `<p class="muted ars-note"><small>Statistiques avec vos mods, au rang 30, comme dans l'arsenal du jeu : les bonus conditionnels (sur élimination, en visant, combo…), arcanes, éclats d'archonte et pouvoirs ne sont pas comptés${notes.length ? ' · ' + esc(notes.join(' · ')) : ''}. Survolez une valeur pour voir la valeur sans mods.</small></p>`}`;
}

// --- Emblème du clan (image choisie par le joueur) -----------------------------------------
function checkFile(file) {
  if (!file) return null;
  if (!IMG_TYPES.includes(file.type)) return 'Format non pris en charge : choisissez une image PNG, JPEG, GIF ou WebP.';
  if (file.size > MAX_IMG) return 'Image trop lourde (30 Mo maximum).';
  return null;
}

function openEmblemEditor(root) {
  let file = null;
  let fileUrl = null;
  const close = openModal(`
    <h2>Emblème du clan</h2>
    <p class="muted">Le jeu ne publie pas les emblèmes de clan (ils restent dans ses fichiers chiffrés) : choisissez l'image de votre emblème, par exemple le fichier envoyé par le chef de clan ou une capture d'écran recadrée.</p>
    <div class="em-preview" id="em-preview"></div>
    <label class="f">Image (PNG, JPEG, GIF, WebP – 30 Mo max.)<input type="file" id="em-file" accept="${IMG_TYPES.join(',')}"></label>
    <p class="muted"><small>L'image reste sur cet ordinateur : elle n'est envoyée nulle part.</small></p>
    <div class="row" style="justify-content:flex-end">
      ${customUrl('emblem') ? '<button type="button" class="ghost" id="em-remove">Retirer l’emblème</button><span class="spacer"></span>' : ''}
      <button type="button" data-close>Annuler</button><button type="button" class="primary" id="em-save">Enregistrer</button>
    </div>`, {
    onMount: (m) => {
      const $ = (s) => m.querySelector(s);
      const paint = () => {
        const src = fileUrl || customUrl('emblem');
        $('#em-preview').innerHTML = src ? `<img src="${esc(src)}" alt="">` : '<span class="pb-ph">Aucune image</span>';
      };
      $('#em-file').addEventListener('change', (e) => {
        const f = e.target.files?.[0] || null;
        const err = checkFile(f);
        if (err) {
          toast(err, 'bad');
          e.target.value = '';
          return;
        }
        if (fileUrl) URL.revokeObjectURL(fileUrl);
        file = f;
        fileUrl = f ? URL.createObjectURL(f) : null;
        paint();
      });
      $('#em-remove')?.addEventListener('click', async () => {
        try {
          dash.prefs = await api.deleteImage('emblem');
          close();
          paintBanner(root);
        } catch (e) {
          toast(e.message, 'bad');
        }
      });
      $('#em-save').addEventListener('click', async () => {
        if (!file) return toast('Choisissez une image.', 'bad');
        try {
          dash.prefs = await api.uploadImage('emblem', file);
          if (fileUrl) URL.revokeObjectURL(fileUrl);
          close();
          paintBanner(root);
          toast('Emblème enregistré.');
        } catch (e) {
          toast(e.message, 'bad');
        }
      });
      paint();
    },
  });
}

async function loadExtras(el) {
  const [prefs, identity] = await Promise.all([api.dashboard().catch(() => null), api.identity().catch(() => null)]);
  if (prefs) dash.prefs = prefs;
  if (identity) dash.identity = identity;
  if (el.isConnected && el.querySelector('#pbanner')) paintBanner(el);
}

// --- Blocs du tableau de bord ---------------------------------------------------------------
// Disposition enregistrée dans la configuration : [{ id, size, opts }], dans l'ordre d'affichage.
const ARSENAL = {
  id: 'arsenal', title: 'Arsenal équipé', size: 'full', on: true, cls: 'arsenal',
  desc: 'Warframe, armes et compagnon équipés, avec les statistiques calculées avec vos mods.',
  opts: [optBool('stats', 'Statistiques de la warframe'), optBool('note', 'Note sur le calcul')],
  html: (o) => {
    let L = null;
    try {
      L = readLoadout();
    } catch (e) {
      console.error(e);
    }
    return arsenalHtml(L, o);
  },
};
const ALL = [ARSENAL, ...WIDGETS];
const BY_ID = Object.fromEntries(ALL.map((w) => [w.id, w]));
const DEFAULT_ORDER = ['routine', 'shops', 'arsenal', 'todo', 'boosts', 'weapons', 'abilities', 'enemies'];
const defaultLayout = () => DEFAULT_ORDER.map((id) => ({ id, size: BY_ID[id].size, opts: {} }));
const SIZES = [['full', 'Pleine largeur'], ['half', 'Demi-largeur'], ['third', 'Tiers de largeur']];
const GRIP = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><g fill="currentColor"><circle cx="9" cy="6" r="1.7"/><circle cx="15" cy="6" r="1.7"/><circle cx="9" cy="12" r="1.7"/><circle cx="15" cy="12" r="1.7"/><circle cx="9" cy="18" r="1.7"/><circle cx="15" cy="18" r="1.7"/></g></svg>';

let root = null;
let layout = [];
let timer = null;
let saveTimer = null;
const ui = { editing: false, tray: false, openOpts: null, drag: null };

function readLayout() {
  const saved = S.config?.dashboard?.layout;
  const seen = new Set();
  return (Array.isArray(saved) ? saved : defaultLayout())
    .filter((x) => BY_ID[x.id] && !seen.has(x.id) && seen.add(x.id))
    .map((x) => ({ id: x.id, size: SIZES.some(([s]) => s === x.size) ? x.size : BY_ID[x.id].size, opts: { ...(x.opts || {}) } }));
}

// Options d'un bloc : valeurs enregistrées, sinon valeurs par défaut.
function optsOf(e) {
  const o = {};
  for (const d of BY_ID[e.id].opts || []) {
    const v = e.opts?.[d.key];
    o[d.key] = d.type === 'num' ? (Number.isFinite(v) ? Math.max(d.min, Math.min(d.max, Math.round(v))) : d.def) : typeof v === 'boolean' ? v : d.def;
  }
  return o;
}

// Enregistrement côté serveur, regroupé quand plusieurs réglages se suivent.
function persist() {
  const snapshot = layout.map((e) => ({ id: e.id, size: e.size, opts: e.opts }));
  S.config = { ...(S.config || {}), dashboard: { layout: snapshot } };
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => api.saveConfig({ dashboard: { layout: snapshot } }).catch((e) => toast(e.message, 'bad')), 400);
}

function bodyHtml(e) {
  const w = BY_ID[e.id];
  try {
    return w.html(optsOf(e), Date.now());
  } catch (err) {
    console.error(err);
    return `${head(w.title)}<p class="muted">Bloc indisponible : ${esc(err.message)}</p>`;
  }
}

function optsHtml(e, w) {
  const o = optsOf(e);
  return `<div class="dw-opts">${w.opts.map((d) => (d.type === 'num'
    ? `<label class="dw-num">${esc(d.label)} <input type="number" data-opt="${d.key}" min="${d.min}" max="${d.max}" value="${o[d.key]}"></label>`
    : `<label class="chk"><input type="checkbox" data-opt="${d.key}" ${o[d.key] ? 'checked' : ''}> ${esc(d.label)}</label>`)).join('')}</div>`;
}

function toolsHtml(e, w, i) {
  const open = ui.openOpts === e.id;
  return `<div class="dw-tools">
      <span class="dw-grip" title="Glisser pour déplacer le bloc">${GRIP}</span>
      <select data-size aria-label="Taille du bloc">${SIZES.map(([s, l]) => `<option value="${s}" ${s === e.size ? 'selected' : ''}>${l}</option>`).join('')}</select>
      ${w.opts?.length ? `<button type="button" class="small ${open ? 'primary' : 'ghost'}" data-opts aria-expanded="${open}">Options</button>` : ''}
      <span class="spacer"></span>
      <button type="button" class="small ghost" data-move="-1" title="Déplacer avant" aria-label="Déplacer avant" ${i === 0 ? 'disabled' : ''}>↑</button>
      <button type="button" class="small ghost" data-move="1" title="Déplacer après" aria-label="Déplacer après" ${i === layout.length - 1 ? 'disabled' : ''}>↓</button>
      <button type="button" class="small ghost" data-remove title="Retirer le bloc" aria-label="Retirer le bloc">×</button>
    </div>
    ${open ? optsHtml(e, w) : ''}`;
}

function cardHtml(e, i) {
  const w = BY_ID[e.id];
  return `<section class="card dw dw-${e.size} ${w.cls || ''}" data-w="${e.id}">
    ${ui.editing ? toolsHtml(e, w, i) : ''}
    <div class="dw-body">${bodyHtml(e)}</div>
  </section>`;
}

function barHtml() {
  if (!ui.editing) return '<button type="button" class="small ghost" id="dash-edit">Personnaliser le tableau de bord</button>';
  const hidden = ALL.filter((w) => !layout.some((e) => e.id === w.id));
  return `<div class="dash-edit-bar">
      <p class="muted">Déplacez les blocs par leur poignée ou avec les flèches, puis choisissez leur taille et leurs options. Seule la bannière reste fixe.</p>
      <div class="row">
        <button type="button" class="small ${ui.tray ? 'primary' : ''}" id="dash-add" ${hidden.length ? '' : 'disabled'}>Ajouter un bloc${hidden.length ? ` (${hidden.length})` : ''}</button>
        <button type="button" class="small ghost" id="dash-reset">Disposition par défaut</button>
        <button type="button" class="small primary" id="dash-done">Terminer</button>
      </div>
    </div>
    ${ui.tray && hidden.length ? `<div class="dash-tray">${hidden.map((w) => `<div class="dash-tray-item"><div><strong>${esc(w.title)}</strong><small class="muted">${esc(w.desc)}</small></div><button type="button" class="small" data-add="${w.id}">Ajouter</button></div>`).join('')}</div>` : ''}`;
}

function drawBar() {
  root.querySelector('#dash-bar').innerHTML = barHtml();
}

function drawGrid() {
  const grid = root.querySelector('#dash-grid');
  grid.classList.toggle('editing', ui.editing);
  grid.innerHTML = layout.length
    ? layout.map(cardHtml).join('')
    : `<div class="card dw dw-full"><p class="muted" style="margin:0">Aucun bloc affiché : ${ui.editing ? 'ajoutez-en avec « Ajouter un bloc ».' : 'cliquez sur « Personnaliser le tableau de bord » pour en ajouter.'}</p></div>`;
}

function paintWidget(id) {
  const e = layout.find((x) => x.id === id);
  const body = root?.querySelector(`.dw[data-w="${id}"] .dw-body`);
  if (e && body) body.innerHTML = bodyHtml(e);
}

// Données arrivées : les blocs qui s'en servent sont redessinés.
// La zone de la page sert aussi aux autres pages : rien à faire si le tableau de bord n'est plus affiché.
const onPage = () => !!(root?.isConnected && root.querySelector('#dash-grid'));

function onData(k) {
  if (!onPage()) return;
  for (const e of layout) if (BY_ID[e.id].needs?.includes(k)) paintWidget(e.id);
}
const loadData = () => ensure(layout.flatMap((e) => BY_ID[e.id].needs || []), onData);

function move(id, to) {
  const from = layout.findIndex((e) => e.id === id);
  if (from < 0 || to < 0 || to >= layout.length || from === to) return;
  const [e] = layout.splice(from, 1);
  layout.splice(to, 0, e);
  persist();
  drawGrid();
}

// Glisser-déposer : avant ou après le bloc survolé (moitié gauche ou droite ; haute ou basse
// pour un bloc sur toute la largeur).
function dropBefore(card, ev) {
  const r = card.getBoundingClientRect();
  return card.classList.contains('dw-full') ? ev.clientY < r.top + r.height / 2 : ev.clientX < r.left + r.width / 2;
}
function endDrag(grid) {
  ui.drag = null;
  grid.querySelectorAll('.dragging, .drop-before, .drop-after').forEach((c) => c.classList.remove('dragging', 'drop-before', 'drop-after'));
  grid.querySelectorAll('.dw[draggable="true"]').forEach((c) => (c.draggable = false));
}

function bindDash() {
  const bar = root.querySelector('#dash-bar');
  const grid = root.querySelector('#dash-grid');
  bar.addEventListener('click', (ev) => {
    const t = ev.target.closest('button');
    if (!t) return;
    if (t.id === 'dash-edit') {
      ui.editing = true;
      drawBar();
      drawGrid();
    } else if (t.id === 'dash-done') {
      Object.assign(ui, { editing: false, tray: false, openOpts: null });
      drawBar();
      drawGrid();
    } else if (t.id === 'dash-add') {
      ui.tray = !ui.tray;
      drawBar();
    } else if (t.id === 'dash-reset') {
      if (!confirm(tr('Rétablir la disposition par défaut du tableau de bord ? Les blocs, leurs tailles et leurs options seront remplacés.'))) return;
      layout = defaultLayout();
      ui.openOpts = null;
      persist();
      drawBar();
      drawGrid();
      loadData();
    } else if (t.dataset.add && BY_ID[t.dataset.add]) {
      const w = BY_ID[t.dataset.add];
      layout.push({ id: w.id, size: w.size, opts: {} });
      persist();
      drawBar();
      drawGrid();
      loadData();
      root.querySelector(`.dw[data-w="${w.id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  });
  grid.addEventListener('click', (ev) => {
    const t = ev.target.closest('button');
    const card = ev.target.closest('.dw[data-w]');
    if (!ui.editing || !t || !card) return;
    const id = card.dataset.w;
    if (t.hasAttribute('data-opts')) {
      ui.openOpts = ui.openOpts === id ? null : id;
      drawGrid();
      root.querySelector(`.dw[data-w="${id}"] [data-opts]`)?.focus();
    } else if (t.dataset.move) {
      const dir = +t.dataset.move;
      move(id, layout.findIndex((e) => e.id === id) + dir);
      // Le focus suit le bloc déplacé (clavier).
      const btns = root.querySelectorAll(`.dw[data-w="${id}"] [data-move]`);
      [...btns].find((b) => +b.dataset.move === dir && !b.disabled)?.focus() || [...btns].find((b) => !b.disabled)?.focus();
    } else if (t.hasAttribute('data-remove')) {
      layout = layout.filter((e) => e.id !== id);
      if (ui.openOpts === id) ui.openOpts = null;
      persist();
      drawBar();
      drawGrid();
    }
  });
  grid.addEventListener('change', (ev) => {
    const card = ev.target.closest('.dw[data-w]');
    const e = card && layout.find((x) => x.id === card.dataset.w);
    if (!e) return;
    if (ev.target.matches('[data-size]')) {
      e.size = ev.target.value;
      card.classList.remove('dw-full', 'dw-half', 'dw-third');
      card.classList.add('dw-' + e.size);
      persist();
    } else if (ev.target.matches('[data-opt]')) {
      const d = BY_ID[e.id].opts.find((x) => x.key === ev.target.dataset.opt);
      if (!d) return;
      const v = d.type === 'num' ? Math.max(d.min, Math.min(d.max, Math.round(+ev.target.value || d.def))) : ev.target.checked;
      if (d.type === 'num') ev.target.value = v;
      e.opts = { ...e.opts, [d.key]: v };
      paintWidget(e.id);
      persist();
    }
  });
  // Glisser-déposer par la poignée (le reste du bloc reste sélectionnable).
  grid.addEventListener('pointerdown', (ev) => {
    const grip = ev.target.closest('.dw-grip');
    if (grip && ui.editing) grip.closest('.dw').draggable = true;
  });
  grid.addEventListener('pointerup', () => !ui.drag && grid.querySelectorAll('.dw[draggable="true"]').forEach((c) => (c.draggable = false)));
  grid.addEventListener('dragstart', (ev) => {
    const card = ev.target.closest?.('.dw[data-w]');
    if (!card || !ui.editing) return;
    ui.drag = card.dataset.w;
    ev.dataTransfer.effectAllowed = 'move';
    ev.dataTransfer.setData('text/plain', ui.drag);
    card.classList.add('dragging');
  });
  grid.addEventListener('dragover', (ev) => {
    if (!ui.drag) return;
    ev.preventDefault();
    const card = ev.target.closest('.dw[data-w]');
    grid.querySelectorAll('.drop-before, .drop-after').forEach((c) => c.classList.remove('drop-before', 'drop-after'));
    if (card && card.dataset.w !== ui.drag) card.classList.add(dropBefore(card, ev) ? 'drop-before' : 'drop-after');
  });
  grid.addEventListener('drop', (ev) => {
    if (!ui.drag) return;
    ev.preventDefault();
    const card = ev.target.closest('.dw[data-w]');
    const id = ui.drag;
    endDrag(grid);
    if (!card || card.dataset.w === id) return;
    const before = dropBefore(card, ev);
    const [e] = layout.splice(layout.findIndex((x) => x.id === id), 1);
    layout.splice(layout.findIndex((x) => x.id === card.dataset.w) + (before ? 0 : 1), 0, e);
    persist();
    drawGrid();
  });
  grid.addEventListener('dragend', () => endDrag(grid));
}

// Suivi en direct : mission en cours ou terminée (bloc « Dernière mission », routine, reliques).
function onLive(ev) {
  if (!onPage()) return document.removeEventListener('live', onLive);
  const prev = SRC.live.data;
  const d = ev.detail;
  SRC.live.data = d;
  SRC.live.at = Date.now();
  const key = (x) => [x?.lastMission?.endedAt, x?.mission?.startedAt, !!x?.lastMission?.gains].join('|');
  if (key(prev) === key(d)) return;
  paintWidget('mission');
  if (prev && prev.lastMission?.endedAt !== d.lastMission?.endedAt) ensure(['routine', 'relics'], onData, true);
}

export function render(el) {
  root = el;
  const p = S.player;
  const linked = p.hasProfile || p.hasInventory;
  layout = readLayout();
  el.innerHTML = `
    ${linked ? '' : `<div class="notice" style="margin-bottom:14px"><strong>Compte non lié.</strong> Rendez-vous dans <a href="#/parametres/liaison">Paramètres › Liaison au jeu</a> : profil public (sans risque) et/ou synchronisation de l'inventaire complet depuis le jeu lancé. Le simulateur et la recherche de missions fonctionnent déjà sans compte.</div>`}
    <section class="card pbanner" id="pbanner">${bannerHtml()}</section>
    <div class="dash-bar" id="dash-bar"></div>
    <div class="dash-grid" id="dash-grid"></div>`;
  drawBar();
  drawGrid();
  bindDash();
  el.querySelector('#pbanner').addEventListener('click', (e) => {
    if (e.target.closest('[data-edit="emblem"]')) openEmblemEditor(el);
  });
  loadExtras(el);
  loadData();
  // Comptes à rebours chaque minute ; données relues selon leur âge.
  clearInterval(timer);
  timer = setInterval(() => {
    if (!onPage() || root !== el) return clearInterval(timer);
    if (ui.drag) return;
    loadData();
    for (const e of layout) if (BY_ID[e.id].tick) paintWidget(e.id);
  }, 60000);
  document.removeEventListener('live', onLive);
  document.addEventListener('live', onLive);
}
