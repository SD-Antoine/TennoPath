// Tableau de bord : bannière récapitulative du profil, arsenal équipé (stats avec les mods du
// joueur), puis armes, pouvoirs et ennemis les plus fréquents.
import { S, prettify } from '../state.js';
import { api } from '../api.js';
import { esc, fmt, pct, compact, thumb, imgUrl, openModal, toast, ago } from '../ui.js';
import { readLoadout } from '../engine/loadout.js';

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

function arsenalHtml(L) {
  if (!L) {
    return `<section class="card arsenal"><h2>Arsenal équipé</h2><p class="muted">Liez votre compte dans <a href="#/parametres/liaison">Paramètres › Liaison au jeu</a> pour afficher l'équipement en cours : le profil public donne les objets équipés, la synchronisation de l'inventaire ajoute les mods (et donc les vraies statistiques).</p></section>`;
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
        ${statsDl([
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
  return `<section class="card arsenal">
    <div class="row between ars-title"><h2>Arsenal équipé${L.name ? ` <span class="badge">${esc(L.name.replace(/^#\d+\s*/, '') || L.name)}</span>` : ''}</h2><small class="muted">${src}</small></div>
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
    <p class="muted ars-note"><small>Statistiques avec vos mods, au rang 30, comme dans l'arsenal du jeu : les bonus conditionnels (sur élimination, en visant, combo…), arcanes, éclats d'archonte et pouvoirs ne sont pas comptés${notes.length ? ' · ' + esc(notes.join(' · ')) : ''}. Survolez une valeur pour voir la valeur sans mods.</small></p>
  </section>`;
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

export function render(el) {
  const p = S.player;
  const st = p.stats || {};
  const linked = p.hasProfile || p.hasInventory;
  const topWeapons = [...(st.Weapons || [])].sort((a, b) => (b.kills || 0) - (a.kills || 0)).slice(0, 10);
  const topAbilities = [...(st.Abilities || [])].sort((a, b) => (b.used || 0) - (a.used || 0)).slice(0, 8);
  const topEnemies = [...(st.Enemies || [])].sort((a, b) => (b.kills || 0) - (a.kills || 0)).slice(0, 8);
  const nameOf = (uid) => S.bundle.items[uid]?.n || prettify(uid);
  let loadout = null;
  try {
    loadout = readLoadout();
  } catch (e) {
    console.error(e);
  }

  el.innerHTML = `
    ${linked ? '' : `<div class="notice" style="margin-bottom:14px"><strong>Compte non lié.</strong> Rendez-vous dans <a href="#/parametres/liaison">Paramètres › Liaison au jeu</a> : profil public (sans risque) et/ou synchronisation de l'inventaire complet depuis le jeu lancé. Le simulateur et la recherche de missions fonctionnent déjà sans compte.</div>`}
    <section class="card pbanner" id="pbanner">${bannerHtml()}</section>
    ${arsenalHtml(loadout)}
    <div class="grid c3" style="margin-top:14px">
      <div class="card"><h2>Armes les plus utilisées</h2>
        ${topWeapons.length ? `<table><thead><tr><th>Arme</th><th class="num">Élim.</th><th class="num">Tirs à la tête</th><th class="num">Précision</th></tr></thead><tbody>
        ${topWeapons.map((w) => `<tr><td><div class="name-cell">${thumb(S.bundle.items[w.type]?.i)}${esc(nameOf(w.type))}</div></td><td class="num">${fmt(w.kills)}</td><td class="num">${fmt(w.headshots)}</td><td class="num">${w.fired ? pct(Math.min(1, (w.hits || 0) / w.fired)) : '—'}</td></tr>`).join('')}
        </tbody></table>` : '<p class="muted">—</p>'}
      </div>
      <div class="card"><h2>Pouvoirs les plus utilisés</h2>
        ${topAbilities.length ? `<table><tbody>${topAbilities.map((a) => `<tr><td>${esc(S.bundle.abilityNames?.[a.type] || prettify(a.type).replace(/Ability$/, ''))}</td><td class="num">${fmt(a.used)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">—</p>'}
      </div>
      <div class="card"><h2>Ennemis les plus éliminés</h2>
        ${topEnemies.length ? `<table><tbody>${topEnemies.map((e) => `<tr><td>${esc(S.bundle.enemyNames?.[e.type] || prettify(e.type).replace(/Avatar$/, ''))}</td><td class="num">${fmt(e.kills)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">—</p>'}
      </div>
    </div>`;

  el.querySelector('#pbanner').addEventListener('click', (e) => {
    if (e.target.closest('[data-edit="emblem"]')) openEmblemEditor(el);
  });
  loadExtras(el);
}
