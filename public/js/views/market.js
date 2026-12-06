// Page Marché : warframe.market dans l'application.
//   #/marche                    recherche d'objets (et vos objets échangeables)
//   #/marche/objet/<slug>       annonces d'un objet, prix, historique des ventes
//   #/marche/objet/<slug>/vendre (ou /acheter) : ouvre directement le formulaire d'annonce
//   #/marche/annonces           vos annonces (compte warframe.market connecté)
import { api } from '../api.js';
import { S, priceKey } from '../state.js';
import { esc, fmt, norm, toast, openModal, ago, debounce } from '../ui.js';
import { lang, tr } from '../i18n.js';

const ASSETS = 'https://warframe.market/static/assets/';
const SITE = 'https://warframe.market';
const M = {
  catalog: null,
  catalogP: null,
  bySlug: new Map(),
  byId: new Map(),
  account: null,
  q: '',
  cat: 'all',
  item: null,
  orders: null,
  stats: null,
  itemErr: null,
  filt: { status: 'ingame', rank: 'all', sub: 'all' },
  more: { sell: 25, buy: 15 },
  mine: null,
  mineErr: null,
  mineTab: 'sell',
};

const CATS = [
  ['all', 'Tout', () => true],
  ['prime', 'Prime & sets', (t) => t.includes('prime') || t.includes('set')],
  ['mods', 'Mods', (t) => t.includes('mod')],
  ['arcanes', 'Arcanes', (t) => t.includes('arcane_enhancement')],
  ['relics', 'Reliques', (t) => t.includes('relic')],
  ['weapons', 'Armes', (t) => t.includes('weapon')],
  ['frames', 'Warframes', (t) => t.includes('warframe')],
  ['other', 'Autres', (t) => !['prime', 'set', 'mod', 'arcane_enhancement', 'relic', 'weapon', 'warframe'].some((x) => t.includes(x))],
];
const STATUS = { ingame: 'En jeu', online: 'En ligne', offline: 'Hors ligne', invisible: 'Invisible' };
const STATUS_MODES = [
  ['auto', 'Automatique : en jeu pendant que Warframe tourne'],
  ['ingame', 'Toujours en jeu'],
  ['online', 'En ligne'],
  ['invisible', 'Invisible'],
  ['off', 'Ne pas gérer mon statut'],
];
const REFINE = { intact: 'Intacte', exceptional: 'Exceptionnelle', flawless: 'Impeccable', radiant: 'Éclatante' };

const nameOf = (it) => (it ? (lang() === 'en' ? it.en : it.fr || it.en) : '');
const img = (it, cls = '') => (it?.thumb ? `<img class="thumb ${cls}" loading="lazy" src="${ASSETS + esc(it.thumb)}" alt="" onerror="this.style.visibility='hidden'">` : `<span class="thumb ${cls}"></span>`);
const pl = (n) => (n == null ? '—' : `${fmt(n)} pl`);
// Une annonce peut porter sur un lot : « per » objets par échange, « p » platine pour le lot. Les
// prix comparés et affichés sont des prix unitaires.
const unit = (o) => o.u ?? o.p / Math.max(1, o.per || 1);
const fmtU = (n) => fmt(n, Number.isInteger(n) ? 0 : 2);
const plU = (n) => (n == null ? '—' : `${fmtU(n)} pl`);
const lotLine = (o) => (o.per > 1 ? `<br><small class="muted">${fmt(o.p)} pl le lot de ${fmt(o.per)}</small>` : '');
const round1 = (x) => (x == null || !Number.isFinite(+x) ? '' : Math.max(1, Math.round(+x)));
const round2 = (x) => Math.round(x * 100) / 100;
const subLabel = (s) => tr(REFINE[s] || (s ? s.charAt(0).toUpperCase() + s.slice(1) : ''));

async function loadCatalog() {
  if (M.catalog) return M.catalog;
  M.catalogP ||= api.marketCatalog().then((list) => {
    M.catalog = list;
    for (const it of list) {
      it.k = norm(it.fr + ' ' + it.en);
      M.bySlug.set(it.slug, it);
      M.byId.set(it.id, it);
    }
    return list;
  }).catch((e) => {
    M.catalogP = null;
    throw e;
  });
  return M.catalogP;
}

async function loadAccount(refresh = false) {
  try {
    M.account = await api.marketAccount(refresh);
  } catch {
    M.account = M.account || { connected: false };
  }
  return M.account;
}

// Objets de l'inventaire vendus sur warframe.market (quantité totale par objet).
function ownedBySlug() {
  const out = new Map();
  for (const r of S.player?.rows || []) {
    if (!r.slug) continue;
    const e = out.get(r.slug) || { qty: 0, rows: [] };
    e.qty += r.qty || 1;
    e.rows.push(r);
    out.set(r.slug, e);
  }
  return out;
}

// --- Rendu de la page ---------------------------------------------------------------------
let root = null;

export function render(el, args = []) {
  root = el;
  const [sub, slug, action] = args;
  const page = sub === 'annonces' ? 'mine' : sub === 'objet' && slug ? 'item' : 'search';
  el.innerHTML = `
    <div class="page-head">
      <div><h1>Marché</h1><p>warframe.market dans l'appli : recherche, prix et annonces des joueurs. Connectez votre compte pour publier et gérer vos annonces.</p></div>
      <div id="mk-account" class="mk-account"></div>
    </div>
    <div class="tabs" id="mk-tabs">
      <button data-go="#/marche" class="${page !== 'mine' ? 'active' : ''}">Rechercher</button>
      <button data-go="#/marche/annonces" class="${page === 'mine' ? 'active' : ''}">Mes annonces</button>
    </div>
    <div id="mk-body"><div class="loading muted">Chargement…</div></div>`;
  el.querySelector('#mk-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-go]');
    if (b) location.hash = b.dataset.go;
  });
  drawAccount();
  loadAccount().then(() => {
    drawAccount();
    if (page === 'mine') drawMine();
  });
  loadCatalog().then(() => {
    if (root !== el) return;
    if (page === 'item') openItem(slug, action);
    else if (page === 'mine') drawMine();
    else drawSearch();
  }).catch((e) => {
    el.querySelector('#mk-body').innerHTML = `<div class="notice bad">Liste des objets de warframe.market indisponible : ${esc(e.message)}</div>`;
  });
}

const body = () => root?.querySelector('#mk-body');

// --- Compte -------------------------------------------------------------------------------
function drawAccount() {
  const box = root?.querySelector('#mk-account');
  if (!box) return;
  const a = M.account;
  if (!a) {
    box.innerHTML = '';
    return;
  }
  if (!a.connected) {
    box.innerHTML = `<button class="primary" id="mk-login">Se connecter à warframe.market</button>`;
    box.querySelector('#mk-login').addEventListener('click', () => loginModal());
    return;
  }
  const u = a.user || {};
  const st = a.status || {};
  const live = st.state === 'ready' ? (STATUS[st.sent] || st.sent || '') : a.statusMode === 'off' ? '' : st.state === 'connecting' ? 'connexion…' : 'hors ligne';
  box.innerHTML = `
    <div class="mk-acc">
      ${u.avatar ? `<img class="thumb" src="${ASSETS + esc(u.avatar)}" alt="">` : '<span class="thumb mk-ava"></span>'}
      <div>
        <div><strong translate="no">${esc(u.name || 'Compte connecté')}</strong> <small class="muted">réputation ${fmt(u.rep ?? 0)}</small></div>
        <div class="row" style="gap:6px">
          <small class="muted">Statut sur le site :</small>
          <select id="mk-status" title="Statut affiché aux autres joueurs sur warframe.market">${STATUS_MODES.map(([k, l]) => `<option value="${k}" ${a.statusMode === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
          ${live ? `<span class="mk-st ${esc(st.sent || 'offline')}">${esc(live)}</span>` : ''}
        </div>
      </div>
      <button class="small" id="mk-logout">Se déconnecter</button>
    </div>`;
  box.querySelector('#mk-status').addEventListener('change', async (e) => {
    try {
      M.account = await api.marketStatus(e.target.value);
      setTimeout(() => loadAccount().then(drawAccount), 1500);
    } catch (err) {
      toast(err.message, 'bad');
    }
    drawAccount();
  });
  box.querySelector('#mk-logout').addEventListener('click', async () => {
    if (!confirm(tr('Se déconnecter de warframe.market ? Vos annonces restent en ligne sur le site.'))) return;
    try {
      M.account = await api.marketLogout();
      M.mine = null;
      toast('Déconnecté de warframe.market.');
    } catch (err) {
      toast(err.message, 'bad');
    }
    drawAccount();
    if (location.hash.startsWith('#/marche/annonces')) drawMine();
  });
}

export function loginModal(then) {
  openModal(`
    <div class="modal-head"><h2>Se connecter à warframe.market</h2><button class="ghost" data-close>✕</button></div>
    <form id="mk-login-form" class="stack" autocomplete="on">
      <label class="stack" style="gap:4px">E-mail du compte warframe.market<input type="email" name="email" required autocomplete="username" style="width:100%"></label>
      <label class="stack" style="gap:4px">Mot de passe<input type="password" name="password" required autocomplete="current-password" style="width:100%"></label>
      <div class="notice info">Votre e-mail et votre mot de passe sont envoyés directement à warframe.market, uniquement pour cette connexion. TennoPath ne les enregistre pas : il garde seulement la clé de session renvoyée par le site, chiffrée par Windows sur ce PC. Vous pouvez vous déconnecter à tout moment.</div>
      <div id="mk-login-err" class="notice bad" hidden></div>
      <div class="row">
        <a href="${SITE}/auth/signup" target="_blank" rel="noopener" class="muted">Pas encore de compte ? Créez-le sur le site ↗</a>
        <span class="spacer"></span>
        <button type="button" data-close>Annuler</button>
        <button type="submit" class="primary">Se connecter</button>
      </div>
    </form>`, {
    onMount: (m, close) => {
      const f = m.querySelector('#mk-login-form');
      f.email.focus();
      f.addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = f.querySelector('[type=submit]');
        const err = m.querySelector('#mk-login-err');
        btn.disabled = true;
        err.hidden = true;
        try {
          M.account = await api.marketLogin(f.email.value, f.password.value);
          f.password.value = '';
          close();
          toast(`Connecté à warframe.market : ${M.account.user?.name || ''}.`);
          drawAccount();
          if (location.hash.startsWith('#/marche/annonces')) drawMine();
          then?.();
        } catch (ex) {
          err.textContent = ex.message;
          err.hidden = false;
          btn.disabled = false;
        }
      });
    },
  });
}

// --- Recherche ----------------------------------------------------------------------------
function search(q, cat) {
  const words = norm(q).split(/\s+/).filter(Boolean);
  const test = CATS.find((c) => c[0] === cat)?.[2] || (() => true);
  const list = M.catalog.filter((it) => test(it.tags) && words.every((w) => it.k.includes(w)));
  if (!words.length) return list.slice(0, 0);
  const first = words[0];
  const score = (it) => {
    const n = norm(nameOf(it));
    return (n.startsWith(first) ? 0 : 2) + (it.tags.includes('set') ? 0 : 1) + n.length / 200;
  };
  return list.sort((a, b) => score(a) - score(b)).slice(0, 80);
}

function drawSearch() {
  const b = body();
  if (!b) return;
  b.innerHTML = `
    <div class="card">
      <div class="row" style="margin-bottom:10px">
        <input id="mk-q" class="grow" placeholder="Rechercher un objet (nom français ou anglais)…" value="${esc(M.q)}" autocomplete="off">
      </div>
      <div class="seg" id="mk-cats">${CATS.map(([k, l]) => `<button class="seg-opt ${M.cat === k ? 'on' : ''}" data-cat="${k}">${esc(l)}</button>`).join('')}</div>
      <div id="mk-results" style="margin-top:12px"></div>
    </div>`;
  const q = b.querySelector('#mk-q');
  q.focus();
  q.addEventListener('input', debounce(() => {
    M.q = q.value;
    drawResults();
  }, 120));
  q.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const first = b.querySelector('#mk-results [data-slug]');
      if (first) location.hash = '#/marche/objet/' + first.dataset.slug;
    }
  });
  b.querySelector('#mk-cats').addEventListener('click', (e) => {
    const o = e.target.closest('[data-cat]');
    if (!o) return;
    M.cat = o.dataset.cat;
    b.querySelectorAll('#mk-cats [data-cat]').forEach((x) => x.classList.toggle('on', x === o));
    drawResults();
  });
  drawResults();
}

function resultCard(it, extra = '') {
  const t = it.tags;
  const kind = t.includes('set') ? 'Set' : t.includes('relic') ? 'Relique' : t.includes('mod') ? 'Mod' : t.includes('arcane_enhancement') ? 'Arcane' : t.includes('blueprint') ? 'Plan' : t.includes('component') ? 'Composant' : t.includes('weapon') ? 'Arme' : t.includes('warframe') ? 'Warframe' : '';
  const info = [kind, it.vaulted ? 'au coffre' : '', extra].filter(Boolean).join(' · ');
  return `<a class="mk-res" href="#/marche/objet/${esc(it.slug)}" data-slug="${esc(it.slug)}">${img(it)}<span class="mk-res-txt"><span translate="no">${esc(nameOf(it))}</span><small class="muted">${esc(info) || '&nbsp;'}</small></span></a>`;
}

function drawResults() {
  const box = root?.querySelector('#mk-results');
  if (!box) return;
  const q = M.q.trim();
  if (!q) {
    // Sans recherche : vos objets échangeables, les plus nombreux d'abord.
    const owned = [...ownedBySlug()].map(([slug, e]) => ({ it: M.bySlug.get(slug), qty: e.qty })).filter((x) => x.it);
    const test = CATS.find((c) => c[0] === M.cat)?.[2] || (() => true);
    const list = owned.filter((x) => test(x.it.tags)).sort((a, b) => b.qty - a.qty || nameOf(a.it).localeCompare(nameOf(b.it))).slice(0, 60);
    box.innerHTML = list.length
      ? `<p class="muted" style="margin:0 0 8px">Vos objets échangeables (${fmt(owned.length)}) : choisissez-en un pour voir ses prix ou le mettre en vente. Tapez un nom pour chercher dans tout le marché.</p><div class="mk-grid">${list.map((x) => resultCard(x.it, `×${fmt(x.qty)}`)).join('')}</div>`
      : `<p class="muted" style="margin:0">Tapez le nom d'un objet. ${S.player?.hasInventory ? '' : 'Une fois votre inventaire synchronisé, vos objets échangeables s\'afficheront ici.'}</p>`;
    return;
  }
  const res = search(q, M.cat);
  box.innerHTML = res.length ? `<div class="mk-grid">${res.map((it) => resultCard(it)).join('')}</div>` : '<p class="muted" style="margin:0">Aucun objet trouvé.</p>';
}

// --- Objet --------------------------------------------------------------------------------
async function openItem(slug, action) {
  const it = M.bySlug.get(slug);
  const b = body();
  if (!b) return;
  if (!it) {
    b.innerHTML = `<div class="notice bad">Objet introuvable sur warframe.market. <a href="#/marche">Retour à la recherche</a></div>`;
    return;
  }
  if (M.item?.slug !== slug) {
    M.item = it;
    M.orders = null;
    M.stats = null;
    M.filt = { status: 'ingame', rank: 'all', sub: 'all' };
    M.more = { sell: 25, buy: 15 };
  }
  M.itemErr = null;
  drawItem();
  await Promise.all([
    api.marketOrders(slug).then((o) => (M.orders = o)).catch((e) => (M.itemErr = e.message)),
    api.marketStats(slug).then((s) => (M.stats = s)).catch(() => (M.stats = { avg30: {}, vol30: {}, series: {} })),
  ]);
  if (M.item?.slug !== slug || !root?.isConnected) return;
  drawItem();
  if (action === 'vendre' || action === 'acheter') orderModal({ type: action === 'acheter' ? 'buy' : 'sell' });
}

// Variante choisie dans les filtres (rang ou raffinement) pour les prix et le graphique.
function variantKey() {
  const it = M.item;
  if (M.filt.sub !== 'all' && it.subtypes?.length > 1 && it.tags.includes('relic')) return M.filt.sub;
  if (M.filt.rank !== 'all') return String(M.filt.rank);
  const keys = Object.keys(M.stats?.avg30 || {});
  if (keys.includes('any')) return 'any';
  if (it.tags.includes('relic') && keys.includes('intact')) return 'intact';
  if (it.maxRank != null && keys.includes('0')) return '0';
  return keys[0] || 'any';
}

function filteredOrders(type) {
  const f = M.filt;
  const list = (M.orders?.orders || []).filter((o) => o.type === type && o.visible !== false && o.user)
    .filter((o) => f.status === 'all' || (f.status === 'online' ? o.user.status === 'online' || o.user.status === 'ingame' : o.user.status === 'ingame'))
    .filter((o) => f.rank === 'all' || o.rank === +f.rank)
    .filter((o) => f.sub === 'all' || o.sub === f.sub);
  return list.sort((a, b) => (type === 'sell' ? unit(a) - unit(b) : unit(b) - unit(a)) || (b.user.rep - a.user.rep));
}

function bestPrices() {
  const ingame = (type) => (M.orders?.orders || []).filter((o) => o.type === type && o.user?.status === 'ingame' && o.visible !== false)
    .filter((o) => M.filt.rank === 'all' || o.rank === +M.filt.rank)
    .filter((o) => M.filt.sub === 'all' || o.sub === M.filt.sub)
    .map(unit);
  const s = ingame('sell');
  const b = ingame('buy');
  return { sell: s.length ? Math.min(...s) : null, buy: b.length ? Math.max(...b) : null };
}

function drawItem() {
  const b = body();
  const it = M.item;
  if (!b || !it) return;
  const owned = ownedBySlug().get(it.slug);
  const best = M.orders ? bestPrices() : { sell: null, buy: null };
  const vk = M.stats ? variantKey() : null;
  const avg = vk != null ? M.stats.avg30?.[vk] : null;
  const vol = vk != null ? M.stats.vol30?.[vk] : null;
  const ranks = it.maxRank != null ? [...new Set([0, it.maxRank])] : [];
  const subs = it.subtypes?.length > 1 ? it.subtypes : [];
  const pending = '<small class="muted">…</small>';
  b.innerHTML = `
    <div class="card mk-head">
      ${img(it, 'lg')}
      <div class="grow">
        <h2 style="margin:0" translate="no">${esc(nameOf(it))}</h2>
        <div class="muted" style="margin:2px 0 6px">${lang() === 'en' ? '' : `<span translate="no">${esc(it.en)}</span> · `}<a href="#/marche">Autre objet</a></div>
        <div class="tag-list">
          ${it.ducats ? `<span class="chip">${fmt(it.ducats)} ducats</span>` : ''}
          ${it.vaulted ? '<span class="chip accent">Au coffre (plus obtenable en jeu)</span>' : ''}
          ${it.maxRank != null ? `<span class="chip">Rang max ${it.maxRank}</span>` : ''}
          ${owned ? `<span class="chip good">Vous en possédez ${fmt(owned.qty)}</span>` : ''}
        </div>
      </div>
      <div class="row">
        <button class="primary" id="mk-sell">Mettre en vente</button>
        <button id="mk-buy">Créer un ordre d'achat</button>
        <a class="btn" href="${SITE}/items/${encodeURIComponent(it.slug)}" target="_blank" rel="noopener">warframe.market ↗</a>
        <button class="ghost" id="mk-refresh" title="Recharger les annonces">Actualiser</button>
      </div>
    </div>
    <div class="row mk-filters">
      <div class="seg" id="mk-st">${[['ingame', 'En jeu'], ['online', 'En ligne ou en jeu'], ['all', 'Tous']].map(([k, l]) => `<button class="seg-opt ${M.filt.status === k ? 'on' : ''}" data-st="${k}">${esc(l)}</button>`).join('')}</div>
      ${ranks.length ? `<label class="row" style="gap:6px">Rang <select id="mk-rank"><option value="all">Tous</option>${ranks.map((r) => `<option value="${r}" ${String(M.filt.rank) === String(r) ? 'selected' : ''}>${r}</option>`).join('')}</select></label>` : ''}
      ${subs.length ? `<label class="row" style="gap:6px">Variante <select id="mk-sub"><option value="all">Toutes</option>${subs.map((s) => `<option value="${esc(s)}" ${M.filt.sub === s ? 'selected' : ''}>${esc(subLabel(s))}</option>`).join('')}</select></label>` : ''}
      <span class="spacer"></span>
      <small class="muted">${M.orders ? 'Annonces lues ' + esc(ago(M.orders.t)) : ''}</small>
    </div>
    <div class="grid c4 mk-kpis">
      <div class="card kpi"><span class="v">${M.orders ? plU(best.sell) : pending}</span><span class="l">Vente la moins chère (joueurs en jeu)</span></div>
      <div class="card kpi"><span class="v">${M.orders ? plU(best.buy) : pending}</span><span class="l">Meilleure offre d'achat (joueurs en jeu)</span></div>
      <div class="card kpi"><span class="v">${M.stats ? (avg != null ? `${fmt(avg, avg < 10 ? 1 : 0)} pl` : '—') : pending}</span><span class="l">Prix moyen des ventes, 30 jours${vk && vk !== 'any' ? ' · ' + esc(/^\d+$/.test(vk) ? `rang ${vk}` : subLabel(vk)) : ''}</span></div>
      <div class="card kpi"><span class="v">${M.stats ? fmt(vol ?? 0) : pending}</span><span class="l">Ventes conclues, 30 jours</span></div>
    </div>
    ${M.itemErr ? `<div class="notice bad" style="margin-bottom:12px">Annonces indisponibles : ${esc(M.itemErr)}</div>` : ''}
    <div class="card" id="mk-chart-card"></div>
    <div class="grid c2" style="margin-top:14px">
      <div class="card"><h3 style="margin-top:0">Vendeurs <span class="badge" id="mk-n-sell"></span></h3><div id="mk-sells"></div></div>
      <div class="card"><h3 style="margin-top:0">Acheteurs <span class="badge" id="mk-n-buy"></span></h3><div id="mk-buys"></div></div>
    </div>`;
  drawChart();
  drawOrderLists();
  b.querySelector('#mk-sell').addEventListener('click', () => orderModal({ type: 'sell' }));
  b.querySelector('#mk-buy').addEventListener('click', () => orderModal({ type: 'buy' }));
  b.querySelector('#mk-refresh').addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    try {
      M.orders = await api.marketOrders(it.slug, true);
    } catch (err) {
      toast(err.message, 'bad');
    }
    drawItem();
  });
  b.querySelector('#mk-st').addEventListener('click', (e) => {
    const o = e.target.closest('[data-st]');
    if (!o) return;
    M.filt.status = o.dataset.st;
    drawItem();
  });
  b.querySelector('#mk-rank')?.addEventListener('change', (e) => {
    M.filt.rank = e.target.value;
    drawItem();
  });
  b.querySelector('#mk-sub')?.addEventListener('change', (e) => {
    M.filt.sub = e.target.value;
    drawItem();
  });
}

function orderRow(o, mineSlug) {
  const u = o.user;
  const isMe = mineSlug && u.slug === mineSlug;
  const variant = [o.rank != null && M.item.maxRank != null ? `rang ${o.rank}` : '', o.sub && M.item.subtypes?.length > 1 ? subLabel(o.sub) : ''].filter(Boolean).join(' · ');
  return `<tr class="${isMe ? 'mk-me' : ''}">
    <td><span class="mk-st ${esc(u.status)}" title="${esc(tr(STATUS[u.status] || u.status))}"></span><a href="${SITE}/profile/${encodeURIComponent(u.slug)}" target="_blank" rel="noopener" translate="no">${esc(u.name)}</a>${isMe ? ` <span class="chip accent">${esc(tr('Vous'))}</span>` : ''} <small class="muted" title="${esc(tr('Réputation'))}">★ ${fmt(u.rep)}</small>${variant ? `<br><small class="muted">${esc(variant)}</small>` : ''}</td>
    <td class="num"><strong>${fmtU(unit(o))}</strong> pl${lotLine(o)}</td>
    <td class="num">×${fmt(o.q)}</td>
    <td class="num">${isMe ? '' : `<button class="small" data-wh="${esc(o.id)}" title="${esc(tr('Copie le message à coller dans le chat du jeu'))}">${esc(tr(o.type === 'sell' ? 'Acheter' : 'Vendre'))}</button>`}</td>
  </tr>`;
}

function drawOrderLists() {
  const mineSlug = M.account?.connected ? M.account.user?.slug : null;
  for (const [type, id, nId] of [['sell', '#mk-sells', '#mk-n-sell'], ['buy', '#mk-buys', '#mk-n-buy']]) {
    const box = root.querySelector(id);
    if (!box) continue;
    if (!M.orders) {
      box.innerHTML = M.itemErr ? '' : '<p class="muted">Chargement…</p>';
      continue;
    }
    const list = filteredOrders(type);
    root.querySelector(nId).textContent = fmt(list.length);
    const shown = list.slice(0, M.more[type]);
    box.innerHTML = list.length
      ? `<div class="table-wrap" style="max-height:none"><table class="inv-table mk-orders"><thead><tr><th>Joueur</th><th class="num" title="Prix unitaire (prix du lot ÷ quantité par échange)">Prix</th><th class="num">Qté</th><th></th></tr></thead><tbody>${shown.map((o) => orderRow(o, mineSlug)).join('')}</tbody></table></div>${list.length > shown.length ? `<button class="small" data-more="${type}" style="margin-top:8px">Afficher ${Math.min(25, list.length - shown.length)} de plus</button>` : ''}`
      : `<p class="muted">${M.filt.status === 'all' ? 'Aucune annonce.' : 'Aucune annonce de joueur connecté : essayez « Tous ».'}</p>`;
    box.onclick = async (e) => {
      const more = e.target.closest('[data-more]');
      if (more) {
        M.more[type] += 25;
        drawOrderLists();
        return;
      }
      const wh = e.target.closest('[data-wh]');
      if (!wh) return;
      const o = list.find((x) => x.id === wh.dataset.wh);
      if (!o) return;
      const msg = whisper(o, M.item);
      if (await copyText(msg)) toast(`Message copié : collez-le dans le chat de Warframe (Ctrl+V) pour contacter ${o.user.name}.`);
      else {
        // Copie refusée par le système : message affiché, déjà sélectionné.
        openModal(`<div class="modal-head"><h2>Message pour ${esc(o.user.name)}</h2><button class="ghost" data-close>✕</button></div>
          <p class="muted">Copiez ce message (Ctrl+C) puis collez-le dans le chat de Warframe.</p>
          <textarea readonly rows="3" style="width:100%" translate="no">${esc(msg)}</textarea>`, {
          onMount: (m) => m.querySelector('textarea').select(),
        });
      }
    };
  }
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {}
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;left:-9999px;top:0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {}
  ta.remove();
  return ok;
}

// Message privé standard de warframe.market (en anglais, compris de tous les joueurs).
export function whisper(o, it) {
  let name = it.en;
  if (o.rank != null && it.maxRank != null) name += ` (rank ${o.rank})`;
  else if (o.sub && it.subtypes?.length > 1) name += ` (${o.sub})`;
  const lot = o.per > 1 ? ` x${o.per}` : '';
  return `/w ${o.user.name} Hi! I want to ${o.type === 'sell' ? 'buy' : 'sell'}: "${name}"${lot} for ${o.p} platinum. (warframe.market)`;
}

// --- Graphique : prix moyen des ventes par jour sur 90 jours --------------------------------
function drawChart() {
  const card = root.querySelector('#mk-chart-card');
  if (!card) return;
  if (!M.stats) {
    card.innerHTML = '<p class="muted" style="margin:0">Historique des ventes : chargement…</p>';
    return;
  }
  const vk = variantKey();
  const days = (M.stats.series?.[vk] || []).filter((d) => d.avg != null);
  const title = 'Prix moyen des ventes par jour, 90 derniers jours' +(vk !== 'any' ? ' · ' + (/^\d+$/.test(vk) ? `rang ${vk}` : subLabel(vk)) : '');
  if (days.length < 2) {
    card.innerHTML = `<h3 style="margin-top:0">${esc(title)}</h3><p class="muted" style="margin:0">Pas assez de ventes conclues pour tracer une courbe.</p>`;
    return;
  }
  // Largeur réelle de la carte : le texte des axes n'est jamais étiré.
  const W = Math.max(320, Math.round(card.clientWidth - 34));
  const H = 200;
  const P = { l: 44, r: 12, t: 10, b: 24 };
  // Graduations « rondes » (1, 2 ou 5 × 10^n) qui encadrent les prix.
  const vals = days.map((d) => d.avg);
  const vmin = Math.min(...vals);
  const vmax = Math.max(...vals);
  const raw = Math.max(1, vmax - vmin) / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((k) => k * mag).find((s) => s >= raw) || 10 * mag;
  const lo = Math.max(0, Math.floor(vmin / step) * step);
  const hi = Math.max(lo + step, Math.ceil(vmax / step) * step);
  const grid = [];
  for (let v = lo; v <= hi + step / 2; v += step) grid.push(Math.round(v * 100) / 100);
  const t0 = Date.parse(days[0].d);
  const t1 = Date.parse(days[days.length - 1].d);
  const x = (d) => P.l + ((Date.parse(d.d) - t0) / Math.max(1, t1 - t0)) * (W - P.l - P.r);
  const y = (v) => P.t + (1 - (v - lo) / (hi - lo)) * (H - P.t - P.b);
  const line = days.map((d, i) => `${i ? 'L' : 'M'}${x(d).toFixed(1)},${y(d.avg).toFixed(1)}`).join('');
  const fmtDay = (d) => new Date(d.d + 'T12:00:00').toLocaleDateString(lang() === 'en' ? 'en-US' : 'fr-FR', { day: 'numeric', month: 'short' });
  const xt = [days[0], days[Math.floor(days.length / 2)], days[days.length - 1]];
  const last = days[days.length - 1];
  card.innerHTML = `
    <div class="row"><h3 style="margin:0">${esc(title)}</h3><span class="spacer"></span><small class="muted">Dernier jour : ${esc(fmtDay(last))} · <strong>${fmt(last.avg, last.avg < 10 ? 1 : 0)} pl</strong></small></div>
    <div class="mk-chart">
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}">
        ${grid.map((v) => `<line class="g" x1="${P.l}" x2="${W - P.r}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}"/><text class="ax" x="${P.l - 6}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${fmt(v, step < 1 ? 1 : 0)}</text>`).join('')}
        ${xt.map((d, i) => `<text class="ax" x="${x(d).toFixed(1)}" y="${H - 6}" text-anchor="${i === 0 ? 'start' : i === 2 ? 'end' : 'middle'}">${esc(fmtDay(d))}</text>`).join('')}
        <path class="ln" d="${line}"/>
        <line class="cross" id="mk-cross" y1="${P.t}" y2="${H - P.b}" x1="0" x2="0" visibility="hidden"/>
        <circle class="pt" id="mk-pt" r="4" cx="0" cy="0" visibility="hidden"/>
        <rect id="mk-hit" x="${P.l}" y="0" width="${W - P.l - P.r}" height="${H}" fill="transparent"/>
      </svg>
      <div class="mk-tip" id="mk-tip" hidden></div>
    </div>
    <details style="margin-top:6px"><summary class="muted">Voir les données</summary>
      <div class="table-wrap" style="max-height:240px;margin-top:6px"><table class="inv-table"><thead><tr><th>Jour</th><th class="num">Moyenne</th><th class="num">Min – max</th><th class="num">Ventes</th></tr></thead><tbody>
        ${days.slice().reverse().map((d) => `<tr><td>${esc(fmtDay(d))}</td><td class="num">${fmt(d.avg, d.avg < 10 ? 1 : 0)} pl</td><td class="num">${d.min != null ? `${fmt(d.min)} – ${fmt(d.max)}` : '—'}</td><td class="num">${fmt(d.vol)}</td></tr>`).join('')}
      </tbody></table></div>
    </details>`;
  const svg = card.querySelector('svg');
  const tip = card.querySelector('#mk-tip');
  const cross = card.querySelector('#mk-cross');
  const pt = card.querySelector('#mk-pt');
  const hit = card.querySelector('#mk-hit');
  const show = (clientX) => {
    const r = svg.getBoundingClientRect();
    const vx = ((clientX - r.left) / r.width) * W;
    let best = days[0];
    for (const d of days) if (Math.abs(x(d) - vx) < Math.abs(x(best) - vx)) best = d;
    const px = x(best);
    cross.setAttribute('x1', px);
    cross.setAttribute('x2', px);
    cross.setAttribute('visibility', 'visible');
    pt.setAttribute('cx', px);
    pt.setAttribute('cy', y(best.avg));
    pt.setAttribute('visibility', 'visible');
    tip.replaceChildren();
    const v = document.createElement('strong');
    v.textContent = `${fmt(best.avg, best.avg < 10 ? 1 : 0)} pl`;
    const l1 = document.createElement('div');
    l1.textContent = fmtDay(best);
    const l2 = document.createElement('div');
    l2.className = 'muted';
    l2.textContent = (best.min != null ? `${fmt(best.min)} – ${fmt(best.max)} pl · ` : '') + `${fmt(best.vol)} ${best.vol === 1 ? 'vente' : 'ventes'}`;
    tip.append(v, l1, l2);
    tip.hidden = false;
    const left = (px / W) * r.width;
    tip.style.left = Math.min(Math.max(0, left - 70), r.width - 150) + 'px';
  };
  hit.addEventListener('pointermove', (e) => show(e.clientX));
  hit.addEventListener('pointerleave', () => {
    tip.hidden = true;
    cross.setAttribute('visibility', 'hidden');
    pt.setAttribute('visibility', 'hidden');
  });
}

// --- Formulaire d'annonce -------------------------------------------------------------------
function orderModal({ type, order = null, item = M.item }) {
  if (!M.account?.connected) {
    loginModal(() => orderModal({ type, order, item }));
    return;
  }
  const it = item;
  const isEdit = !!order;
  const owned = ownedBySlug().get(it.slug);
  const ranks = it.maxRank != null ? Array.from({ length: it.maxRank + 1 }, (_, i) => i) : [];
  const subs = it.subtypes?.length ? it.subtypes : [];
  const sameItem = M.item?.slug === it.slug;
  const best = sameItem && M.orders ? bestPrices() : { sell: null, buy: null };
  const vk = sameItem && M.stats ? variantKey() : null;
  const avg = vk != null ? M.stats.avg30?.[vk] : null;
  // Valeurs proposées : rang de votre exemplaire, prix le plus bas en jeu, quantité possédée.
  const ownRank = owned?.rows.find((r) => r.rank != null)?.rank;
  const ownRefine = owned?.rows.find((r) => r.refine)?.refine;
  const init = order
    ? { type: order.type, p: order.p, q: order.q, per: order.per || 1, rank: order.rank, sub: order.sub, visible: order.visible }
    : {
      type,
      p: round1(type === 'sell' ? best.sell ?? avg : best.buy ?? (avg != null ? avg * 0.9 : null)),
      per: 1,
      q: type === 'sell' && owned ? owned.qty : 1,
      rank: M.filt.rank !== 'all' ? +M.filt.rank : ranks.length ? (ownRank != null ? Math.min(ownRank, it.maxRank) : 0) : null,
      sub: M.filt.sub !== 'all' ? M.filt.sub : subs.length ? (ownRefine && subs.includes(ownRefine) ? ownRefine : subs[0]) : null,
      visible: true,
    };
  const titleTxt = isEdit ? 'Modifier l\'annonce' : init.type === 'sell' ? 'Mettre en vente' : 'Créer un ordre d\'achat';
  // Objets vendables par lots : prix d'un échange et quantité par échange (prix unitaire affiché).
  const bulk = !!it.bulk || init.per > 1;
  openModal(`
    <div class="modal-head"><h2>${esc(tr(titleTxt))}</h2><button class="ghost" data-close>✕</button></div>
    <div class="name-cell" style="margin-bottom:12px">${img(it)}<strong translate="no">${esc(nameOf(it))}</strong></div>
    <form id="mk-order" class="stack">
      ${isEdit ? '' : `<div class="seg" id="mk-type"><button type="button" class="seg-opt ${init.type === 'sell' ? 'on' : ''}" data-type="sell">Vente</button><button type="button" class="seg-opt ${init.type === 'buy' ? 'on' : ''}" data-type="buy">Achat</button></div>`}
      <div class="row">
        <label class="stack" style="gap:4px">${bulk ? 'Prix par échange (platine)' : 'Prix unitaire (platine)'}<input type="number" name="p" min="1" max="999999" required value="${esc(init.p)}" style="width:130px"></label>
        ${bulk ? `<label class="stack" style="gap:4px" title="${esc(tr('Nombre d\'objets échangés à chaque fois pour ce prix'))}">Quantité par échange<input type="number" name="per" min="1" max="9999" required value="${esc(init.per)}" style="width:110px"></label>` : ''}
        <label class="stack" style="gap:4px">${bulk ? 'Quantité totale' : 'Quantité'}<input type="number" name="q" min="1" max="9999" required value="${esc(init.q)}" style="width:100px"></label>
        ${ranks.length ? `<label class="stack" style="gap:4px">Rang<select name="rank">${ranks.map((r) => `<option value="${r}" ${init.rank === r ? 'selected' : ''}>${r}</option>`).join('')}</select></label>` : ''}
        ${subs.length ? `<label class="stack" style="gap:4px">Variante<select name="sub">${subs.map((s) => `<option value="${esc(s)}" ${init.sub === s ? 'selected' : ''}>${esc(subLabel(s))}</option>`).join('')}</select></label>` : ''}
      </div>
      ${sameItem && (best.sell != null || best.buy != null || avg != null) ? `<div class="row mk-hints">
        <small class="muted">Repères :</small>
        ${best.sell != null ? `<button type="button" class="small" data-p="${best.sell}">Vente la moins chère : ${plU(best.sell)}</button>` : ''}
        ${best.sell != null && best.sell >= 2 ? `<button type="button" class="small" data-p="${best.sell - 1}">Un de moins : ${plU(best.sell - 1)}</button>` : ''}
        ${best.buy != null ? `<button type="button" class="small" data-p="${best.buy}">Meilleur achat : ${plU(best.buy)}</button>` : ''}
        ${avg != null ? `<button type="button" class="small" data-p="${avg}">Moyenne 30 j : ${plU(round2(avg))}</button>` : ''}
      </div>` : ''}
      ${bulk ? '<small class="muted" id="mk-unit"></small>' : ''}
      ${owned && !isEdit ? `<small class="muted">Vous en possédez ${fmt(owned.qty)} d'après votre inventaire.</small>` : ''}
      <label class="chk"><input type="checkbox" name="visible" ${init.visible ? 'checked' : ''}> Annonce visible (décochez pour la préparer sans la publier)</label>
      <div id="mk-order-err" class="notice bad" hidden></div>
      <div class="row"><span class="spacer"></span><button type="button" data-close>Annuler</button><button type="submit" class="primary">${esc(tr(isEdit ? 'Enregistrer' : 'Publier l\'annonce'))}</button></div>
    </form>`, {
    onMount: (m, close) => {
      const f = m.querySelector('#mk-order');
      let curType = init.type;
      m.querySelector('#mk-type')?.addEventListener('click', (e) => {
        const o = e.target.closest('[data-type]');
        if (!o) return;
        curType = o.dataset.type;
        m.querySelectorAll('#mk-type [data-type]').forEach((x) => x.classList.toggle('on', x === o));
        m.querySelector('h2').textContent = tr(curType === 'sell' ? 'Mettre en vente' : 'Créer un ordre d\'achat');
      });
      // Repères en prix unitaire : convertis en prix d'un échange.
      const perOf = () => Math.max(1, Math.round(+f.per?.value || 1));
      const showUnit = () => {
        const u = m.querySelector('#mk-unit');
        if (u) u.textContent = perOf() > 1 && +f.p.value > 0 ? tr(`Soit ${fmtU(round2(+f.p.value / perOf()))} pl l'unité.`) : '';
      };
      m.querySelector('.mk-hints')?.addEventListener('click', (e) => {
        const b = e.target.closest('[data-p]');
        if (!b) return;
        f.p.value = Math.max(1, Math.round(+b.dataset.p * perOf()));
        showUnit();
      });
      f.p.addEventListener('input', showUnit);
      f.per?.addEventListener('input', showUnit);
      showUnit();
      f.p.focus();
      f.p.select();
      f.addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = f.querySelector('[type=submit]');
        const err = m.querySelector('#mk-order-err');
        btn.disabled = true;
        err.hidden = true;
        const data = { platinum: +f.p.value, quantity: +f.q.value, visible: f.visible.checked };
        if (f.per) data.perTrade = perOf();
        if (f.rank) data.rank = +f.rank.value;
        if (f.sub) data.subtype = f.sub.value;
        try {
          if (isEdit) await api.marketUpdateOrder(order.id, data);
          else await api.marketCreateOrder({ ...data, type: curType, itemId: it.id });
          close();
          toast(isEdit ? 'Annonce modifiée.' : data.visible ? 'Annonce publiée sur warframe.market.' : 'Annonce enregistrée (non visible).');
          M.mine = null;
          if (sameItem) {
            M.orders = await api.marketOrders(it.slug, true).catch(() => M.orders);
            if (location.hash.startsWith('#/marche/objet/')) drawItem();
          }
          if (location.hash.startsWith('#/marche/annonces')) drawMine();
        } catch (ex) {
          err.textContent = ex.message;
          err.hidden = false;
          btn.disabled = false;
          if (ex.status === 401) {
            await loadAccount();
            drawAccount();
          }
        }
      });
    },
  });
}

// --- Mes annonces -------------------------------------------------------------------------
async function drawMine() {
  const b = body();
  if (!b || !M.catalog) return;
  if (!M.account) {
    b.innerHTML = '<div class="loading muted">Chargement…</div>';
    return;
  }
  if (!M.account.connected) {
    b.innerHTML = `<div class="card"><p style="margin-top:0">Connectez votre compte warframe.market pour voir, modifier et supprimer vos annonces depuis l'appli.</p><button class="primary" id="mk-login2">Se connecter à warframe.market</button></div>`;
    b.querySelector('#mk-login2').addEventListener('click', () => loginModal());
    return;
  }
  if (!M.mine) {
    b.innerHTML = '<div class="loading muted">Chargement de vos annonces…</div>';
    try {
      M.mine = await api.marketMyOrders();
      M.mineErr = null;
    } catch (e) {
      M.mineErr = e.message;
      M.mine = [];
      if (e.status === 401) {
        await loadAccount();
        drawAccount();
        if (!M.account?.connected) {
          M.mine = null;
          return drawMine();
        }
      }
    }
  }
  const list = M.mine.filter((o) => o.type === M.mineTab);
  const counts = { sell: M.mine.filter((o) => o.type === 'sell').length, buy: M.mine.filter((o) => o.type === 'buy').length };
  const priceFor = (o) => {
    const it = M.byId.get(o.itemId);
    if (!it) return null;
    const key = priceKey({ slug: it.slug, refine: it.tags.includes('relic') ? o.sub : null, cat: it.tags.includes('arcane_enhancement') ? 'Arcane' : it.tags.includes('mod') ? 'Mod' : '', rank: o.rank, maxRank: it.maxRank });
    return key ? S.prices[key] : null;
  };
  b.innerHTML = `
    <div class="card">
      <div class="row" style="margin-bottom:10px">
        <div class="seg" id="mk-mine-tab"><button class="seg-opt ${M.mineTab === 'sell' ? 'on' : ''}" data-t="sell">${esc(tr('Ventes'))} (${counts.sell})</button><button class="seg-opt ${M.mineTab === 'buy' ? 'on' : ''}" data-t="buy">${esc(tr('Achats'))} (${counts.buy})</button></div>
        <span class="spacer"></span>
        <button id="mk-cmp" title="Prix le plus bas actuel de chaque objet (joueurs en ligne)">Comparer aux prix actuels</button>
        <button class="ghost" id="mk-mine-refresh">Actualiser</button>
      </div>
      ${M.mineErr ? `<div class="notice bad">${esc(M.mineErr)}</div>` : ''}
      ${list.length ? `<div class="table-wrap"><table class="inv-table"><thead><tr><th>Objet</th><th class="num">Prix</th><th class="num">Qté</th><th>Variante</th><th class="num" title="Vente la moins chère parmi les joueurs en ligne">Le moins cher</th><th>Visible</th><th></th></tr></thead><tbody>
        ${list.map((o) => {
          const it = M.byId.get(o.itemId);
          const pr = priceFor(o);
          const low = pr && !pr.error && !pr.missing ? pr.minSell : null;
          const flag = low != null && M.mineTab === 'sell' ? (unit(o) > low ? 'bad' : 'good') : '';
          const variant = [o.rank != null && it?.maxRank != null ? `rang ${o.rank}` : '', o.sub && it?.subtypes?.length > 1 ? subLabel(o.sub) : ''].filter(Boolean).join(' · ');
          return `<tr>
            <td>${it ? `<a class="name-cell" href="#/marche/objet/${esc(it.slug)}">${img(it)}<span translate="no">${esc(nameOf(it))}</span></a>` : esc(o.itemId)}</td>
            <td class="num"><strong>${fmtU(unit(o))}</strong> pl${lotLine(o)}</td>
            <td class="num">${fmt(o.q)}</td>
            <td>${esc(variant)}</td>
            <td class="num ${flag}" title="${flag === 'bad' ? esc(tr('Un autre joueur vend moins cher')) : ''}">${low != null ? plU(low) : pr ? '—' : ''}</td>
            <td><input type="checkbox" data-vis="${esc(o.id)}" ${o.visible ? 'checked' : ''} title="Visible sur warframe.market"></td>
            <td class="mk-actions">
              <button class="small" data-edit="${esc(o.id)}">Modifier</button>
              <button class="small" data-close-o="${esc(o.id)}" title="${esc(tr(M.mineTab === 'sell' ? 'Échange conclu : retire une unité vendue' : 'Échange conclu : retire une unité achetée'))}">${esc(tr(M.mineTab === 'sell' ? 'Vendu' : 'Acheté'))}</button>
              <button class="small" data-del="${esc(o.id)}">Supprimer</button>
            </td>
          </tr>`;
        }).join('')}
      </tbody></table></div>` : `<p class="muted" style="margin:0">${M.mineTab === 'sell' ? 'Aucune annonce de vente.' : "Aucun ordre d'achat."} <a href="#/marche">Chercher un objet</a> pour en créer.</p>`}
    </div>`;
  b.querySelector('#mk-mine-tab').addEventListener('click', (e) => {
    const t = e.target.closest('[data-t]');
    if (!t) return;
    M.mineTab = t.dataset.t;
    drawMine();
  });
  b.querySelector('#mk-mine-refresh').addEventListener('click', () => {
    M.mine = null;
    drawMine();
  });
  b.querySelector('#mk-cmp').addEventListener('click', async (e) => {
    const keys = [...new Set(list.map((o) => {
      const it = M.byId.get(o.itemId);
      if (!it) return null;
      return priceKey({ slug: it.slug, refine: it.tags.includes('relic') ? o.sub : null, cat: it.tags.includes('arcane_enhancement') ? 'Arcane' : it.tags.includes('mod') ? 'Mod' : '', rank: o.rank, maxRank: it.maxRank });
    }).filter(Boolean))];
    e.currentTarget.disabled = true;
    for (let i = 0; i < keys.length; i += 6) {
      try {
        Object.assign(S.prices, await api.prices(keys.slice(i, i + 6), true));
      } catch (err) {
        toast(err.message, 'bad');
        break;
      }
    }
    drawMine();
  });
  b.querySelector('tbody')?.addEventListener('click', async (e) => {
    const find = (id) => M.mine.find((o) => o.id === id);
    const edit = e.target.closest('[data-edit]');
    if (edit) {
      const o = find(edit.dataset.edit);
      const it = o && M.byId.get(o.itemId);
      if (it) orderModal({ type: o.type, order: o, item: it });
      return;
    }
    const del = e.target.closest('[data-del]');
    if (del) {
      const o = find(del.dataset.del);
      if (!o || !confirm(tr('Supprimer cette annonce de warframe.market ?'))) return;
      del.disabled = true;
      try {
        await api.marketDeleteOrder(o.id);
        M.mine = M.mine.filter((x) => x.id !== o.id);
        toast('Annonce supprimée.');
      } catch (err) {
        toast(err.message, 'bad');
      }
      drawMine();
      return;
    }
    const cl = e.target.closest('[data-close-o]');
    if (cl) {
      const o = find(cl.dataset.closeO);
      if (!o) return;
      cl.disabled = true;
      try {
        const n = Math.min(o.q, o.per || 1); // un échange = un lot
        await api.marketCloseOrder(o.id, n);
        toast(o.q > n ? `Échange noté : il reste ${o.q - n} à l'annonce.` : 'Échange noté : annonce terminée.');
        M.mine = null;
      } catch (err) {
        toast(err.message, 'bad');
      }
      drawMine();
    }
  });
  b.querySelector('tbody')?.addEventListener('change', async (e) => {
    const vis = e.target.closest('[data-vis]');
    if (!vis) return;
    vis.disabled = true;
    try {
      const o = await api.marketUpdateOrder(vis.dataset.vis, { visible: vis.checked });
      const i = M.mine.findIndex((x) => x.id === vis.dataset.vis);
      if (i >= 0 && o) M.mine[i] = { ...M.mine[i], ...o, user: M.mine[i].user };
      toast(vis.checked ? 'Annonce visible.' : 'Annonce masquée.');
    } catch (err) {
      vis.checked = !vis.checked;
      toast(err.message, 'bad');
    }
    vis.disabled = false;
  });
}
