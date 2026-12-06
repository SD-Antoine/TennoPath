import { api } from './api.js';
import { S, setBundle, buildPlayer } from './state.js';
import { esc, toast, ago, norm } from './ui.js';
import { applyTheme } from './theme.js';
import { installModCardHover } from './modcard.js';
import * as profil from './views/profil.js';
import * as dashboard from './views/dashboard.js';
import * as inventory from './views/inventory.js';
import * as market from './views/market.js';
import * as builder from './views/builder.js';
import * as missions from './views/missionsHub.js';
import * as relics from './views/relics.js';
import * as shops from './views/shops.js';
import * as overlays from './views/overlays.js';
import * as arsenal from './views/arsenal.js';
import * as settings from './views/settings.js';
import * as legal from './views/legal.js';
import { donateButton } from './about.js';
import { setLang, tr } from './i18n.js';
import { startDomTranslation } from './i18n-dom.js';
import { renderUpdateLink, openUpdateFromMenu, announceUpdated } from './views/update.js';

const ROUTES = { '': dashboard, completion: profil, inventaire: inventory, marche: market, builds: builder, arsenal, missions, reliques: relics, boutiques: shops, overlays, parametres: settings, legal };
// Anciennes adresses : « profil » est devenu « completion », « liaison » une section des paramètres,
// « todo » un onglet de la page Missions ; la page Farm a laissé place à la recherche de l'Index.
const ALIASES = {
  profil: ['completion'], liaison: ['parametres', 'liaison'],
  todo: ['missions', 'a-faire'], farm: ['missions', 'trouver'],
};
// Entrée du menu mise en surbrillance pour les pages sans entrée propre.
const NAV_OF = { legal: 'parametres' };
// Pages (ou onglets « page/onglet ») réaffichées automatiquement quand l'inventaire change ; les
// autres gardent leur état.
const LIVE_PAGES = new Set(['', 'completion', 'inventaire', 'missions/routine', 'missions/a-faire']);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const view = () => document.getElementById('view');

const SOURCE_FR = {
  Primary: 'armes principales', Secondary: 'armes secondaires', Melee: 'armes de mêlée', Warframes: 'warframes',
  Mods: 'mods', Misc: 'ressources', Relics: 'reliques', dropsSlim: 'tables de drop', missionRewards: 'récompenses de missions',
  solNodes: 'nœuds de la carte', wfmItems: 'objets warframe.market',
};

function renderLoading(st) {
  const d = st.data;
  const p = d.progress || {};
  const pc = p.total ? Math.round((p.done / p.total) * 100) : 0;
  view().innerHTML = `
    <div class="card" style="max-width:620px;margin:40px auto">
      <h2>Préparation des données du jeu</h2>
      <p class="muted">Premier lancement : téléchargement des données officielles (armes, mods, missions, tables de drop, objets du marché). Cela prend généralement moins d'une minute, ensuite tout est mis en cache.</p>
      <div class="progress" style="margin:14px 0"><span style="width:${pc}%"></span></div>
      <p class="muted">${d.status === 'building' ? 'Construction des index…' : `Téléchargement ${p.done || 0}/${p.total || '?'} ${p.current ? '– ' + esc(SOURCE_FR[p.current] || p.current) : ''}`}</p>
      ${d.status === 'error' ? `<div class="notice bad">Erreur : ${esc(d.error)}<br><button id="retry" class="primary" style="margin-top:8px">Réessayer</button></div>` : ''}
    </div>`;
  document.getElementById('retry')?.addEventListener('click', async () => {
    await api.refreshData();
    boot();
  });
}

export async function reloadUserData({ refreshProfile = false } = {}) {
  [S.status, S.config] = await Promise.all([api.status(), api.config()]);
  S.profileError = null;
  try {
    const prof = await api.profile(refreshProfile);
    S.profileRaw = prof?.none ? null : prof;
    if (prof?.warning) S.profileError = prof.warning;
  } catch (e) {
    S.profileRaw = null;
    S.profileError = e.message;
  }
  try {
    const inv = await api.inventory();
    S.inventoryRaw = inv?.none ? null : inv;
  } catch (e) {
    S.inventoryRaw = null;
    toast('Inventaire illisible : ' + e.message, 'bad');
  }
  S.builds = await api.builds().catch(() => []);
  buildPlayer();
  renderFoot();
}

// Thème (sombre, clair ou personnalisé) et image d'arrière-plan, enregistrés par le serveur local.
export async function loadTheme() {
  try {
    const r = await api.theme();
    S.theme = r.theme;
    S.themeImages = r.images || {};
    applyTheme(S.theme, S.themeImages);
  } catch {}
}

// Le bouton « Liaison au jeu » du menu : affiché tant que le compte n'est pas lié, ou quand il faut
// le lier de nouveau (profil introuvable, autre compte connecté dans le jeu).
const nameKey = (s) => norm(String(s || '')).replace(/[^a-z0-9_.-]/g, '');
function linkNeed() {
  const p = S.player;
  if (!p) return null;
  if (!p.hasProfile && !p.hasInventory) return { why: null, title: 'Lier votre compte Warframe' };
  if (S.config?.accountId && !p.hasProfile && S.profileError) return { why: 'Nouvelle liaison nécessaire', title: 'Profil public introuvable : ' + S.profileError };
  const inGame = live.data?.game?.running ? live.data.game.player : null;
  if (inGame && p.name && nameKey(inGame) && nameKey(inGame) !== nameKey(p.name)) {
    return { why: 'Autre compte en jeu', title: `Le jeu est connecté au compte « ${inGame} », l'application est liée à « ${p.name} ».` };
  }
  return null;
}
function renderLinkButton() {
  const a = document.getElementById('nav-link');
  if (!a) return;
  const need = linkNeed();
  a.hidden = !need;
  if (!need) return;
  a.title = need.title;
  a.innerHTML = 'Liaison au jeu' + (need.why ? `<small>${esc(need.why)}</small>` : '');
}

function renderFoot() {
  const p = S.player;
  const foot = document.getElementById('sidebar-foot');
  const prof = p?.hasProfile;
  const inv = p?.hasInventory;
  foot.innerHTML = `
    ${donateButton('foot-donate')}
    <div><span class="dot ${prof ? 'ok' : 'warn'}"></span>Profil : ${prof ? esc(p.name || 'lié') : 'non lié'}</div>
    <div><span class="dot ${inv ? 'ok' : 'warn'}"></span>Inventaire : ${inv ? 'à jour ' + ago(p.inventoryImportedAt) : 'non synchronisé'}</div>
    <div style="margin-top:6px">Données : ${ago(S.status?.data?.builtAt)}</div>
    <div id="offline-flag" ${serverDown ? '' : 'hidden'} style="margin-top:6px;color:var(--bad)"><span class="dot bad"></span>Serveur local arrêté – ${S.desktop?.available ? "relancez l'application" : 'relancez Lancer.bat'}</div>
    <div class="foot-legal"><a href="#/legal/confidentialite">Confidentialité</a> · <a href="#/legal/conditions">Conditions</a> · <a href="#/legal/licences">Licences</a></div>`;
  renderLinkButton();
}

// Indicateur « serveur arrêté » (les pages déjà chargées restent lisibles, mais plus rien ne se met à jour).
let serverDown = false;
function setServerDown(down) {
  if (down === serverDown) return;
  serverDown = down;
  const flag = document.getElementById('offline-flag');
  if (flag) flag.hidden = !down;
  if (down) toast(`Le serveur local de l'appli ne répond plus. ${S.desktop?.available ? "Relancez l'application." : 'Relancez Lancer.bat.'}`, 'bad');
  else toast('Serveur local de nouveau joignable.');
}

function route() {
  const h = location.hash.replace(/^#\/?/, '');
  let [name, ...rest] = h.split('/');
  if (ALIASES[name]) [name, ...rest] = [...ALIASES[name], ...rest];
  const v = ROUTES[name] || dashboard;
  const navName = NAV_OF[name] || (ROUTES[name] ? name : '');
  document.querySelectorAll('#nav a[data-route]').forEach((a) => a.classList.toggle('active', a.dataset.route === navName));
  const el = view();
  el.innerHTML = '';
  window.scrollTo(0, 0);
  try {
    v.render(el, rest.map(decodeURIComponent));
  } catch (e) {
    console.error(e);
    el.innerHTML = `<div class="notice bad">Erreur d'affichage : ${esc(e.message)}</div>`;
  }
}

export function rerender() {
  route();
}

let booted = false;
async function boot() {
  loadTheme();
  api.desktop().then((d) => (S.desktop = d)).catch(() => {});
  let st;
  try {
    st = await api.status();
    // Langue de l'interface (avant tout affichage) ; en anglais, la page est traduite à l'affichage.
    S.config = await api.config();
    setLang(S.config.lang);
    startDomTranslation();
  } catch {
    view().innerHTML = '<div class="notice bad">Serveur local injoignable. Lancez <code>Lancer.bat</code> (ou <code>npm start</code>).</div>';
    return;
  }
  while (st.data.status !== 'ready') {
    renderLoading(st);
    if (st.data.status === 'error') return;
    await sleep(800);
    st = await api.status();
  }
  setBundle(await api.bundle());
  await reloadUserData();
  if (!booted) {
    window.addEventListener('hashchange', route);
    // Menu réduit aux icônes (fenêtre de 761 à 1000 px, voir style.css) : nom de la page en info-bulle.
    const rail = matchMedia('(min-width: 761px) and (max-width: 1000px)');
    const railTitles = () => document.querySelectorAll('#nav a[data-route]').forEach((a) => {
      if (rail.matches) a.title = a.querySelector('span')?.textContent || '';
      else a.removeAttribute('title');
    });
    rail.addEventListener('change', railTitles);
    railTitles();
    // Bouton « Me soutenir » sans lien défini (voir about.js).
    document.addEventListener('click', (e) => {
      if (e.target.closest('[data-donate-missing]')) toast('Le lien de soutien sera bientôt disponible. Merci !');
    });
    // Bouton « Liaison au jeu » cliqué alors que l'adresse est déjà la bonne : réafficher la section.
    document.getElementById('nav-link')?.addEventListener('click', (e) => {
      if (location.hash === e.currentTarget.getAttribute('href')) {
        e.preventDefault();
        route();
      }
    });
    // Entrée « Mise à jour » du menu : fenêtre de la nouvelle version
    document.getElementById('nav-update')?.addEventListener('click', (e) => {
      e.preventDefault();
      openUpdateFromMenu();
    });
    installModCardHover();
    watchLive();
    announceUpdated();
    booted = true;
  }
  route();
}

// Suivi des synchronisations faites par le serveur (fin de mission, intervalle…).
export const live = { data: null };
async function watchLive() {
  let lastInv = S.inventoryRaw?.importedAt || null;
  const tick = async () => {
    try {
      live.data = await api.live();
      setServerDown(false);
      document.dispatchEvent(new CustomEvent('live', { detail: live.data }));
      renderLinkButton();
      renderUpdateLink(live.data.update);
      const at = live.data.inventoryAt;
      if (at && at !== lastInv) {
        const first = lastInv == null && !S.inventoryRaw;
        lastInv = at;
        if (S.inventoryRaw?.importedAt !== at) {
          await reloadUserData();
          let [page, sub = ''] = location.hash.replace(/^#\/?/, '').split('/');
          if (ALIASES[page]) [page, sub = ''] = ALIASES[page];
          const isLive = LIVE_PAGES.has(page) || LIVE_PAGES.has(page + '/' + sub);
          if (isLive && !document.querySelector('#modal-root .modal')) route();
          if (!first) toast('Inventaire mis à jour' + (live.data.sync?.lastReason && live.data.sync.lastReason !== 'manuelle' ? ' (' + live.data.sync.lastReason + ')' : '') + '.');
        }
      }
    } catch (e) {
      if (e.offline) setServerDown(true);
    }
    setTimeout(tick, serverDown ? 4000 : 8000);
  };
  setTimeout(tick, 3000);
}

boot();
