import { api } from '../api.js';
import { S, rankFromXP, priceKey, priceRank } from '../state.js';
import { esc, fmt, thumb, norm, toast } from '../ui.js';
import { modCard, modInfo } from '../modcard.js';
import { syncFromGame } from './settings.js';
import { rerender } from '../app.js';

const WEAPON_CATS = ['Primaire', 'Secondaire', 'Mêlée', 'Arch-Gun', 'Arch-Mêlée', 'Arme de sentinelle', 'Amplificateur'];
const COMPANION_CATS = ['Compagnon', 'Sentinelle', 'Archwing', 'Necramech', 'K-Drive'];
const KNOWN = ['Warframe', ...WEAPON_CATS, ...COMPANION_CATS, 'Mod', 'Riven', 'Arcane', 'Relique', 'Composant', 'Plan', 'Ressource', 'Gemme', 'Poisson'];
const TABS = [
  ['all', 'Tout'],
  ['frames', 'Warframes', (r) => r.cat === 'Warframe'],
  ['weapons', 'Armes', (r) => WEAPON_CATS.includes(r.cat)],
  ['companions', 'Compagnons & véhicules', (r) => COMPANION_CATS.includes(r.cat)],
  ['mods', 'Mods', (r) => r.cat === 'Mod' || r.cat === 'Riven'],
  ['arcanes', 'Arcanes', (r) => r.cat === 'Arcane'],
  ['relics', 'Reliques', (r) => r.cat === 'Relique'],
  ['prime', 'Composants & plans', (r) => r.cat === 'Composant' || r.cat === 'Plan'],
  ['resources', 'Ressources', (r) => r.cat === 'Ressource' || r.cat === 'Gemme' || r.cat === 'Poisson'],
  ['other', 'Autres', (r) => !KNOWN.includes(r.cat)],
];
const CAT_ORDER = new Map(KNOWN.map((c, i) => [c, i]));

// Colonnes triables : un clic = croissant, deux = décroissant, trois = sans tri.
const COLS = [
  { key: 'name', label: 'Objet', get: (r) => r.name, text: true },
  { key: 'cat', label: 'Catégorie', get: (r) => r.cat, text: true },
  { key: 'qty', label: 'Qté', get: (r) => r.qty, num: true },
  { key: 'rank', label: 'Rang', get: (r) => r.rank, num: true },
  { key: 'low', label: 'Prix le plus bas', get: (r) => lowestPrice(r), num: true, tip: 'Vente la moins chère parmi les joueurs en ligne sur warframe.market (au rang ou raffinement de votre objet).' },
  { key: 'avg', label: 'Moyenne 30 j', get: (r) => avgPrice(r), num: true, tip: 'Prix moyen des ventes conclues sur warframe.market pendant les 30 derniers jours (pondéré par le nombre de ventes).' },
  { key: 'value', label: 'Valeur', get: (r) => rowValue(r), num: true, tip: 'Quantité × moyenne 30 jours (ou × prix le plus bas si aucune vente récente).' },
];

const ui = { tab: 'all', q: '', tradableOnly: false, sort: { key: null, dir: 0 }, loading: false, stop: false };

const FRAME_LIKE = new Set(['Warframe', 'Compagnon', 'Sentinelle', 'Archwing', 'Necramech']);

// Lignes affichées : inventaire importé, sinon objets montés en niveau (profil).
function rows() {
  const p = S.player;
  if (p.hasInventory) return p.rows;
  const out = [];
  for (const [uid, xp] of p.xp) {
    const it = S.bundle.items[uid];
    if (!it) continue;
    out.push({ uid, group: 'equipment', cat: it.c, name: it.n, img: it.i, qty: 1, rank: rankFromXP(xp, FRAME_LIKE.has(it.c), it.max || 30), maxRank: it.max || 30, prime: it.p, fromProfile: true, tradable: false, slug: null });
  }
  return out;
}

const priceOf = (r) => {
  const k = priceKey(r);
  return k ? S.prices[k] : null;
};

// Prix actuel le plus bas (vendeurs en ligne, au bon rang / raffinement).
export function lowestPrice(r) {
  const pr = priceOf(r);
  if (!pr || pr.missing || pr.error) return null;
  return pr.minSell ?? null;
}

// Prix moyen de vente sur 30 jours, au bon rang / raffinement.
export function avgPrice(r) {
  const pr = priceOf(r);
  const a = pr?.avg30;
  if (!a) return null;
  if (r.refine) return a[r.refine] ?? null;
  const k = priceRank(r);
  if (k != null) return a[String(k)] ?? null;
  if (a.any != null) return a.any;
  const vals = Object.values(a);
  return vals.length === 1 ? vals[0] : null;
}

function salesCount(r) {
  const v = priceOf(r)?.vol30;
  if (!v) return null;
  if (r.refine) return v[r.refine] ?? 0;
  const k = priceRank(r);
  return k != null ? v[String(k)] ?? 0 : v.any ?? Object.values(v)[0] ?? 0;
}

export function unitPrice(r) {
  return avgPrice(r) ?? lowestPrice(r);
}

function rowValue(r) {
  const u = unitPrice(r);
  return u == null ? null : u * (r.qty || 1);
}

async function loadPrices(list, el) {
  const keys = [...new Set(list.map(priceKey).filter(Boolean))].filter((k) => {
    const p = S.prices[k];
    return !p || (!p.missing && !p.error && p.avg30 === undefined);
  });
  if (!keys.length) {
    toast('Prix déjà chargés pour cet onglet.');
    return;
  }
  ui.loading = true;
  ui.stop = false;
  drawControls(el);
  const status = el.querySelector('#price-status');
  for (let i = 0; i < keys.length && !ui.stop; i += 6) {
    const batch = keys.slice(i, i + 6);
    if (status) status.textContent = `Prix warframe.market : ${i}/${keys.length}…`;
    try {
      Object.assign(S.prices, await api.prices(batch));
    } catch (e) {
      toast('warframe.market : ' + e.message, 'bad');
      break;
    }
    drawTable(el);
  }
  ui.loading = false;
  if (status) status.textContent = ui.stop ? 'Interrompu.' : `Prix chargés (${keys.length}).`;
  drawControls(el);
}

function compareRows(a, b, col) {
  const va = col.get(a);
  const vb = col.get(b);
  const na = va == null || va === '';
  const nb = vb == null || vb === '';
  if (na || nb) return na && nb ? 0 : na ? 1 : -1; // valeurs inconnues toujours à la fin
  const d = col.text ? String(va).localeCompare(String(vb), 'fr', { sensitivity: 'base' }) : va - vb;
  return d * ui.sort.dir;
}

function filtered() {
  const tab = TABS.find((t) => t[0] === ui.tab);
  const q = norm(ui.q);
  const list = rows().filter((r) => (!tab?.[2] || tab[2](r)) && (!q || norm(r.name).includes(q) || norm(r.en).includes(q)) && (!ui.tradableOnly || r.slug));
  const col = COLS.find((c) => c.key === ui.sort.key);
  if (col && ui.sort.dir) return list.sort((a, b) => compareRows(a, b, col) || a.name.localeCompare(b.name, 'fr'));
  // Sans tri : par catégorie puis par nom.
  return list.sort((a, b) => (CAT_ORDER.get(a.cat) ?? 99) - (CAT_ORDER.get(b.cat) ?? 99) || a.name.localeCompare(b.name, 'fr'));
}

function drawControls(el) {
  const all = rows();
  const counts = Object.fromEntries(TABS.map(([k, , f]) => [k, f ? all.filter(f).length : all.length]));
  el.querySelector('#tabs').innerHTML = TABS.filter(([k]) => k === 'all' || counts[k]).map(([k, l]) => `<button data-tab="${k}" class="${ui.tab === k ? 'active' : ''}">${esc(l)} <span class="count">${counts[k]}</span></button>`).join('');
  el.querySelector('#load-prices').disabled = ui.loading;
  el.querySelector('#stop-prices').hidden = !ui.loading;
}

function drawHead(el) {
  el.querySelector('#inv-head').innerHTML = `<tr>${COLS.map((c) => {
    const on = ui.sort.key === c.key && ui.sort.dir;
    const arrow = on ? (ui.sort.dir > 0 ? '▲' : '▼') : '↕';
    const aria = on ? (ui.sort.dir > 0 ? 'ascending' : 'descending') : 'none';
    return `<th class="sortable ${c.num ? 'num' : ''} ${on ? 'sorted' : ''}" data-sort="${c.key}" aria-sort="${aria}" title="${esc((c.tip ? c.tip + ' — ' : '') + 'Cliquer : croissant, puis décroissant, puis sans tri.')}"><span>${esc(c.label)}</span> <span class="arr">${arrow}</span></th>`;
  }).join('')}<th></th></tr>`;
}

function nameCell(r) {
  const isMod = r.cat === 'Mod' || r.cat === 'Riven' || r.cat === 'Arcane';
  const info = isMod ? modInfo(r.uid) : null;
  const pic = info && r.cat !== 'Arcane' ? modCard({ ...info, riven: r.cat === 'Riven', name: r.name }, { rank: r.rank, size: 'xs' }) : thumb(r.img);
  return `<div class="name-cell">${pic}<div>${esc(r.name)}${r.forma ? ` <span class="chip">${r.forma} forma</span>` : ''}</div></div>`;
}

function drawTable(el) {
  const list = filtered();
  const known = list.filter((r) => rowValue(r) != null);
  const total = known.reduce((a, r) => a + rowValue(r), 0);
  el.querySelector('#summary').innerHTML = `${fmt(list.length)} objets · ${fmt(list.filter((r) => r.slug).length)} échangeables · valeur estimée : <strong>${fmt(total)} pl</strong> <small class="muted">(${known.length} prix connus)</small>`;
  drawHead(el);
  const max = 600;
  el.querySelector('#inv-body').innerHTML = list.slice(0, max).map((r) => {
    const pr = priceOf(r);
    const low = lowestPrice(r);
    const avg = avgPrice(r);
    const val = rowValue(r);
    const n = salesCount(r);
    const lowTip = pr && !pr.missing ? `Meilleure offre d'achat : ${pr.maxBuy != null ? fmt(pr.maxBuy, pr.maxBuy < 10 ? 2 : 0) : '—'} pl` : '';
    const pending = '<small class="muted">…</small>';
    const lowCell = !r.slug ? '<small class="muted">non échangeable</small>' : low != null ? fmt(low, low < 10 ? 2 : 0) + ' pl' : pr?.missing || (pr && !pr.error) ? '<small class="muted">aucun vendeur</small>' : pending;
    const avgCell = !r.slug ? '' : avg != null ? fmt(avg, avg < 10 ? 1 : 0) + ' pl' : pr?.avg30 ? '<small class="muted">aucune vente</small>' : pr?.missing ? '' : pending;
    return `<tr>
      <td>${nameCell(r)}</td>
      <td>${esc(r.cat)}</td>
      <td class="num">${fmt(r.qty)}</td>
      <td class="num">${r.rank != null ? `${r.rank}${r.maxRank != null ? '/' + r.maxRank : ''}` : '—'}</td>
      <td class="num" title="${esc(lowTip)}">${lowCell}</td>
      <td class="num" title="${n != null ? esc(n + ' ventes sur 30 jours') : ''}">${avgCell}</td>
      <td class="num">${val != null ? fmt(val) + ' pl' : ''}</td>
      <td>${r.slug ? `<a class="btn small" href="#/marche/objet/${encodeURIComponent(r.slug)}" title="Prix détaillés et mise en vente (page Marché)">Vendre</a>` : ''}</td>
    </tr>`;
  }).join('') + (list.length > max ? `<tr><td colspan="8" class="muted">… ${list.length - max} lignes supplémentaires, affinez la recherche.</td></tr>` : '');
}

export function render(el) {
  const p = S.player;
  el.innerHTML = `
    <div class="page-head">
      <div><h1>Inventaire & prix</h1><p>Prix warframe.market des objets échangeables : vente la moins chère actuellement (joueurs en ligne) et prix moyen des ventes des 30 derniers jours.</p></div>
      <div class="row">${S.config?.tokenConsent ? '<button id="sync-game" class="primary">Synchroniser depuis le jeu</button>' : '<a class="btn" href="#/parametres/liaison">Lier mon jeu</a>'}</div>
    </div>
    ${p.hasInventory ? '' : `<div class="notice" style="margin-bottom:12px">${p.xp.size ? "Inventaire complet non récupéré : la liste ci-dessous contient les équipements montés en niveau d'après votre profil public. " : 'Aucune donnée de compte. '}<a href="#/parametres/liaison">Liez votre jeu</a> pour voir mods, ressources, reliques, plans et composants (les objets échangeables et leurs prix).</div>`}
    <div class="card">
      <div class="tabs" id="tabs"></div>
      <div class="row" style="margin-bottom:10px">
        <input id="q" placeholder="Rechercher…" value="${esc(ui.q)}" style="min-width:220px">
        <label class="chk"><input type="checkbox" id="trad" ${ui.tradableOnly ? 'checked' : ''}> Échangeables uniquement</label>
        <span class="spacer"></span>
        <button id="load-prices" class="primary">Charger les prix (onglet affiché)</button>
        <button id="stop-prices" hidden>Arrêter</button>
      </div>
      <div class="row" style="margin-bottom:8px"><span id="summary"></span><span class="spacer"></span><small id="price-status" class="muted"></small></div>
      <div class="table-wrap"><table class="inv-table">
        <thead id="inv-head"></thead>
        <tbody id="inv-body"></tbody>
      </table></div>
    </div>`;
  drawControls(el);
  drawTable(el);
  // Prix déjà en cache côté serveur
  const keys = [...new Set(rows().map(priceKey).filter(Boolean))].filter((k) => !S.prices[k]);
  if (keys.length) api.cachedPrices(keys).then((c) => {
    Object.assign(S.prices, c);
    drawTable(el);
  }).catch(() => {});

  el.querySelector('#tabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (!b) return;
    ui.tab = b.dataset.tab;
    drawControls(el);
    drawTable(el);
  });
  el.querySelector('#inv-head').addEventListener('click', (e) => {
    const th = e.target.closest('[data-sort]');
    if (!th) return;
    const key = th.dataset.sort;
    if (ui.sort.key !== key) ui.sort = { key, dir: 1 };
    else if (ui.sort.dir === 1) ui.sort.dir = -1;
    else ui.sort = { key: null, dir: 0 };
    drawTable(el);
  });
  let t;
  el.querySelector('#q').addEventListener('input', (e) => {
    ui.q = e.target.value;
    clearTimeout(t);
    t = setTimeout(() => drawTable(el), 120);
  });
  el.querySelector('#trad').addEventListener('change', (e) => {
    ui.tradableOnly = e.target.checked;
    drawTable(el);
  });
  el.querySelector('#load-prices').addEventListener('click', () => loadPrices(filtered(), el));
  el.querySelector('#stop-prices').addEventListener('click', () => {
    ui.stop = true;
  });
  el.querySelector('#sync-game')?.addEventListener('click', async (e) => {
    if (await syncFromGame(e.currentTarget)) rerender();
  });
}
