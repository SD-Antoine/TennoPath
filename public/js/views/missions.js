// Onglet « Index » de la page Missions : nœuds de la carte, récompenses (par rotation), ressources,
// niveau et ennemis, butin estimé avec les bonus réellement actifs en jeu, et recherche des sources
// d'un objet (#/missions/trouver/<nom anglais>, aussi depuis la liste à faire). Le tableau prend
// toute la largeur ; le détail d'un nœud s'ouvre dans un panneau latéral.
import { api } from '../api.js';
import { S, labelOf } from '../state.js';
import { esc, fmt, thumb, norm, compact, seconds, duration, attachSearch, countdown, toast, ago } from '../ui.js';
import { FACTIONS, missionFR, planetFR, PLANETS } from '../engine/constants.js';
import { bestLoadout, powerFactor, frameSuggestions, missionTime, isEndless } from '../recommend.js';
import { lootBoosts, resourceRate, missionCredits, RES_FACTION } from '../engine/loot.js';
import { worldState, worldStateLast } from '../worldstate.js';
import { lang, locale, pick } from '../i18n.js';

const BLANK = { q: '', planet: '', type: '', faction: '', lmin: '', lmax: '', reward: '', resource: '', status: '', endless: false, sp: false };
const f = { ...BLANK };
let sort = { key: '', dir: 0 };
let selected = null;
let detailKey = null;
let hasMissions = false;
let root = null;
// Recherche d'un objet : { en, key, label, res (ressource de planète), data (sources), error }.
// Elle suit l'adresse : quitter #/missions/trouver/… la referme.
let find = null;

const NO_REWARD = 'Pas de récompense de fin de mission pour ce nœud : seulement le butin des ennemis et des conteneurs.';
const REWARD_TIP = 'Par rotation : la récompense la plus probable, les reliques regroupées par ère. Survolez pour voir les autres.';
const STATUS = { todo: 'Non terminées', done: 'Terminées', sptodo: 'Steel Path à faire' };
const PLANET_ORDER = new Map(PLANETS.map((p, i) => [p, i]));
const RELIC = /^(Lith|Meso|Neo|Axi|Requiem) \S+ Relic$/i;

const pc = (x, d = x < 1 ? 2 : 1) => fmt(x, d) + (lang() === 'en' ? '%' : ' %');
const factionName = (n) => FACTIONS[n.faction]?.name || n.enemy || '—';
const relicsLabel = (tier) => pick(`Reliques ${tier}`, `${tier} relics`);

// Nom de base d'une récompense (« 400 Endo » -> « Endo »), comme l'index des sources du serveur.
function baseName(item) {
  const s = String(item || '').trim();
  return s.match(/^[\d,]+\s*X\s+(.+)$/i)?.[1] || s.match(/^(.+?)\s+X\s*[\d,]+$/i)?.[1] || s.match(/^[\d,]+\s+(Endo|Credits Cache|Kuva|Credits)$/i)?.[1] || s;
}

function startFind(raw) {
  const en = baseName(raw);
  const key = en.toLowerCase();
  // Toutes les sources de l'objet : les filtres du tableau repartent de zéro (sauf Steel Path).
  Object.assign(f, BLANK, { sp: f.sp });
  sort = { key: '', dir: 0 };
  find = { en, key, label: labelOf(en), res: S.idx.planetRes.get(key) || null, data: null, error: null };
  api.drops(en)
    .then((d) => find?.key === key && (find.data = d))
    .catch((e) => find?.key === key && (find.error = e.message))
    .finally(() => drawFind());
}

function rewardItems(n) {
  return Object.values(n.rewards || {}).flat();
}

function findMatch(n) {
  return (find.res && n.resources.includes(find.res.en)) || rewardItems(n).some((r) => baseName(r.item).toLowerCase() === find.key);
}

// Objet cherché (recherche d'un objet, ou filtre « Récompense ») : test d'une ligne de récompense.
function searchTest() {
  if (find) return (r) => baseName(r.item).toLowerCase() === find.key;
  const rq = norm(f.reward);
  return rq ? (r) => norm(r.item).includes(rq) || norm(r.l).includes(rq) : null;
}

// Chance d'obtenir l'objet sur un nœud : dans une rotation, les lignes qui conviennent
// s'additionnent (un seul tirage par rotation) ; la meilleure rotation compte.
function bestChance(n, test) {
  let best = 0;
  for (const list of Object.values(n.rewards || {})) best = Math.max(best, list.reduce((a, r) => a + (test(r) ? r.chance || 0 : 0), 0));
  return best;
}

// Une rotation résumée : les lignes d'un même objet additionnées, les reliques regroupées par ère.
function rotEntries(list) {
  const m = new Map();
  for (const r of list) {
    const tier = RELIC.exec(r.item)?.[1];
    const k = tier ? '#' + tier.toLowerCase() : r.item;
    let e = m.get(k);
    if (!e) m.set(k, (e = { tier, chance: 0, items: new Map() }));
    e.chance += r.chance || 0;
    if (!e.items.has(r.item)) e.items.set(r.item, r.l || r.item);
  }
  return [...m.values()]
    .map((e) => ({ chance: e.chance, n: e.items.size, label: e.tier && e.items.size > 1 ? relicsLabel(e.tier) : [...e.items.values()][0] }))
    .sort((a, b) => b.chance - a.chance);
}

// Lignes d'une rotation, un même objet sur plusieurs lignes fusionné (chances additionnées).
function merged(list) {
  const m = new Map();
  for (const r of list) {
    const e = m.get(r.item);
    if (e) e.chance += r.chance || 0;
    else m.set(r.item, { ...r, chance: r.chance || 0 });
  }
  return [...m.values()].sort((a, b) => b.chance - a.chance);
}

// --- Tri du tableau ----------------------------------------------------------------------------
const statusRank = (n) => {
  const m = S.player.missions.get(n.id);
  return m?.sp ? 2 : m?.c > 0 ? 1 : 0;
};
const SORTS = {
  name: (a, b) => a.name.localeCompare(b.name, locale(), { sensitivity: 'base' }),
  planet: (a, b) => (PLANET_ORDER.get(a.planet) ?? 99) - (PLANET_ORDER.get(b.planet) ?? 99),
  type: (a, b) => missionFR(a.type).localeCompare(missionFR(b.type), locale()),
  faction: (a, b) => factionName(a).localeCompare(factionName(b), locale()),
  level: (a, b) => a.min - b.min || a.max - b.max,
  status: (a, b) => statusRank(a) - statusRank(b),
};
// Ordre par défaut : la carte, planète après planète, puis le nom.
const byMap = (a, b) => SORTS.planet(a, b) || SORTS.name(a, b);
function compareCol(a, b) {
  // Nœuds sans niveau connu : toujours à la fin.
  if (sort.key === 'level' && (a.min == null) !== (b.min == null)) return a.min == null ? 1 : -1;
  return SORTS[sort.key](a, b) * sort.dir;
}

const COLS = [
  { key: 'name', label: 'Nœud' },
  { key: 'planet', label: 'Planète' },
  { key: 'type', label: 'Type' },
  { key: 'faction', label: 'Ennemis' },
  { key: 'level', label: 'Niveau', num: true },
  { label: 'Récompenses', tip: REWARD_TIP },
  { label: 'Ressources' },
  { key: 'status', label: 'État', missions: true },
];

function drawHead() {
  root.querySelector('#m-head').innerHTML = `<tr>${COLS.filter((c) => !c.missions || hasMissions).map((c) => {
    if (!c.key) return `<th${c.tip ? ` title="${esc(c.tip)}"` : ''}>${esc(c.label)}</th>`;
    const on = sort.key === c.key && sort.dir;
    const aria = on ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none';
    return `<th class="sortable ${c.num ? 'num' : ''} ${on ? 'sorted' : ''}" data-sort="${c.key}" aria-sort="${aria}" title="Cliquer : croissant, puis décroissant, puis sans tri."><span>${esc(c.label)}</span> <span class="arr">${on ? (sort.dir > 0 ? '▲' : '▼') : '↕'}</span></th>`;
  }).join('')}</tr>`;
}

// --- Filtres actifs -----------------------------------------------------------------------------
function activeFilters() {
  const out = [];
  // typed : texte saisi par le joueur, jamais traduit.
  const add = (k, name, value, typed = false) => out.push({ k, html: value == null ? esc(name) : `${esc(name)} : ${typed ? `<span translate="no">${esc(value)}</span>` : esc(value)}` });
  if (find) add('find', 'Objet', find.label);
  if (f.q) add('q', 'Recherche', f.q, true);
  if (f.planet) add('planet', 'Planète', planetFR(f.planet));
  if (f.type) add('type', 'Type', missionFR(f.type));
  if (f.faction) add('faction', 'Ennemis', FACTIONS[f.faction]?.name || f.faction);
  if (f.lmin !== '' && f.lmax !== '') add('level', `Niveau ${f.lmin}–${f.lmax}`);
  else if (f.lmin !== '') add('level', `Niveau ≥ ${f.lmin}`);
  else if (f.lmax !== '') add('level', `Niveau ≤ ${f.lmax}`);
  if (f.reward) add('reward', 'Récompense', f.reward, true);
  if (f.resource) add('resource', 'Ressource', labelOf(f.resource));
  if (f.status) add('status', 'Progression', STATUS[f.status]);
  if (f.endless) add('endless', 'Missions infinies');
  if (f.sp) add('sp', 'Niveaux Steel Path (+100)');
  return out;
}

function drawActive() {
  const list = activeFilters();
  root.querySelector('#m-active').innerHTML = list.length
    ? list.map((c) => `<button type="button" class="chip accent fchip" data-clear="${c.k}" title="Retirer ce filtre">${c.html} <span aria-hidden="true">✕</span></button>`).join('') + '<button type="button" class="small ghost" data-clear="*">Réinitialiser les filtres</button>'
    : '';
}

// Champs des filtres alignés sur l'état (après le retrait d'un filtre ou la remise à zéro).
function syncInputs() {
  root.querySelectorAll('[data-f]').forEach((inp) => {
    if (inp.type === 'checkbox') inp.checked = !!f[inp.dataset.f];
    else inp.value = f[inp.dataset.f];
  });
}

// --- Recherche d'un objet -----------------------------------------------------------------------
let names = null;
// Objets qui ont au moins une source (tables de drop, reliques) et ressources de planète.
function itemNames() {
  if (names?.bundle === S.bundle) return names.list;
  const m = new Map();
  for (const r of S.bundle.planetResources || []) m.set(r.en.toLowerCase(), { en: r.en, l: r.name });
  for (const d of S.bundle.dropNames || []) if (!m.has(d.e.toLowerCase())) m.set(d.e.toLowerCase(), { en: d.e, l: d.l });
  names = { bundle: S.bundle, list: [...m.values()].map((x) => ({ ...x, nl: norm(x.l), ne: norm(x.en) })) };
  return names.list;
}

function itemSuggestions(q) {
  const n = norm(q).trim();
  if (n.length < 2) return [];
  const out = [];
  for (const x of itemNames()) {
    const s = x.nl.startsWith(n) ? 0 : x.ne.startsWith(n) ? 1 : x.nl.includes(' ' + n) || x.ne.includes(' ' + n) ? 2 : x.nl.includes(n) || x.ne.includes(n) ? 3 : -1;
    if (s >= 0) out.push([s, x]);
  }
  return out.sort((a, b) => a[0] - b[0] || a[1].l.length - b[1].l.length || a[1].l.localeCompare(b[1].l, locale())).slice(0, 30).map((y) => y[1]);
}

const SHOW = 5;
function section(title, list, row, { note = '', more = null } = {}) {
  if (!list.length) return '';
  const rest = list.slice(SHOW);
  const tail = !rest.length ? '' : more ?? `<details><summary>Voir les ${fmt(rest.length)} autres</summary><table class="mini"><tbody>${rest.slice(0, 100).map(row).join('')}</tbody></table></details>`;
  return `<section class="find-sec"><h3>${esc(title)} <small>(${fmt(list.length)})</small></h3>${note}<table class="mini"><tbody>${list.slice(0, SHOW).map(row).join('')}</tbody></table>${tail}</section>`;
}

function chipSection(title, list, chip) {
  if (!list.length) return '';
  const N = 8;
  const rest = list.slice(N);
  return `<section class="find-sec"><h3>${esc(title)} <small>(${fmt(list.length)})</small></h3><div class="tag-list">${list.slice(0, N).map(chip).join('')}</div>${rest.length ? `<details><summary>Voir les ${fmt(rest.length)} autres</summary><div class="tag-list">${rest.map(chip).join('')}</div></details>` : ''}</section>`;
}

function drawFind() {
  const card = root?.isConnected ? root.querySelector('#m-find') : null;
  if (!card) return;
  card.querySelector('#find-title').textContent = find ? `Où trouver « ${find.label} »` : 'Où trouver un objet';
  card.querySelector('#find-clear').hidden = !find;
  const body = card.querySelector('#find-body');
  body.hidden = !find;
  if (!find) {
    body.innerHTML = '';
    return;
  }
  const d = find.data;
  const test = searchTest();
  const byChance = (a, b) => (b.chance ?? -1) - (a.chance ?? -1);
  // Nœuds de la carte : tous ceux qui donnent l'objet, quels que soient les filtres du tableau.
  const nodes = S.bundle.nodes.filter(findMatch).map((n) => ({ n, c: bestChance(n, test) })).sort((a, b) => b.c - a.c || byMap(a.n, b.n));
  const relics = [...(d?.relics || [])].sort((a, b) => Number(a.vaulted) - Number(b.vaulted) || (b.intact || 0) - (a.intact || 0));
  const bounties = (d?.direct || []).filter((x) => x.kind === 'bounty').sort(byChance);
  // Hors des nœuds de la carte : missions à rotations (Assaut du Sanctuaire, quêtes, Clem…), puis
  // ennemis, conteneurs et le reste. Les meilleures chances d'abord.
  const others = (d?.direct || []).filter((x) => !['mission', 'relic', 'bounty'].includes(x.kind));
  const rotation = (x) => /, Rotation [A-C]$/.test(x.label);
  const offChart = others.filter(rotation).sort(byChance);
  const enemies = others.filter((x) => !rotation(x)).sort(byChance);
  const chance = (o) => (o.chance == null ? '—' : pc(o.chance, 2)) + (o.qty > 1 ? ' ×' + fmt(o.qty) : '');
  const srcRow = (o) => `<tr><td>${esc(o.label)}</td><td class="num">${chance(o)}</td></tr>`;
  const nodeRow = ({ n, c }) => `<tr class="clickable" data-id="${esc(n.id)}"><td>${esc(n.name)} <small class="muted">${esc(planetFR(n.planet))} · ${esc(missionFR(n.type))}</small></td><td class="num">${c > 0 ? pc(c) : '<small class="muted">pendant la mission</small>'}</td></tr>`;
  const relicChip = (r) => `<span class="chip ${r.vaulted ? '' : 'accent'}">${esc(r.relicL || r.relic)} · ${pc(r.intact, 2)}${r.vaulted ? ' · au coffre' : ''}</span>`;
  body.innerHTML = `<div class="find-grid">
      ${section('Nœuds de la carte', nodes, nodeRow, { more: '<small class="muted">Tous dans le tableau ci-dessous.</small>' })}
      ${chipSection('Reliques', relics, relicChip)}
      ${section('Primes', bounties, srcRow)}
      ${section('Autres missions (hors carte)', offChart, srcRow)}
      ${section('Ennemis et autres sources', enemies, srcRow, { note: '<p class="muted find-note"><small>Chance par élimination pour les ennemis.</small></p>' })}
    </div>
    ${!d && !find.error ? '<small class="muted">Recherche des autres sources…</small>' : ''}
    ${find.error ? `<div class="notice bad">${esc(find.error)}</div>` : ''}
    ${d && !nodes.length && !relics.length && !bounties.length && !others.length ? '<p class="muted">Aucune source dans les tables de drop officielles : objet du marché, de quête, de syndicat ou d\'événement.</p>' : ''}`;
}

// --- Bonus de butin actifs en jeu -----------------------------------------------------------
const boostsNow = () => lootBoosts(worldStateLast(), { sp: f.sp });

function boostChip(x) {
  return `<span class="chip ${x.loot ? 'accent' : ''}">${esc(x.name)}${x.fx ? ` · ${esc(x.fx)}` : ''}${x.end ? ` · ${countdown(x.end)}` : ''}</span>`;
}

function drawBoosts() {
  const box = root?.isConnected ? root.querySelector('#m-boosts') : null;
  if (!box) return;
  const b = boostsNow();
  const inv = S.inventoryRaw;
  const src = inv ? `Inventaire synchronisé ${ago(inv.importedAt)}${worldStateLast() ? ', événements du jeu' : ''}` : "Synchronisez l'inventaire pour voir vos boosters";
  box.innerHTML = `<div class="card" style="margin-bottom:14px">
    <div class="row" style="justify-content:space-between;align-items:baseline"><h2 style="margin:0">Bonus de butin actifs en jeu</h2><small class="muted">${esc(src)}</small></div>
    <div class="tag-list" style="margin-top:8px">${b.list.length ? b.list.map(boostChip).join('') : '<small class="muted">Aucun booster, bénédiction, événement, warframe de butin ni mod Retriever actif.</small>'}</div>
  </div>`;
}

function lootHtml(n) {
  const b = boostsNow();
  const cr = missionCredits(n, b);
  const res = n.resources.filter((r) => !RES_FACTION[r] || RES_FACTION[r] === n.faction).map((r) => ({ r, ...resourceRate(r, n, b) }));
  const x = (m) => (Math.abs(m - 1) < 0.005 ? '' : ` <small class="muted">×${fmt(m, 2)}</small>`);
  const used = b.list.filter((y) => y.loot);
  const next = new Date();
  const reset = Date.UTC(next.getUTCFullYear(), next.getUTCMonth(), next.getUTCDate() + 1);
  return `<div><h3>Butin estimé avec vos bonus</h3>
    <table><tbody>
      <tr><td>Crédits de fin de mission</td><td class="num">${fmt(cr.total)}${x(b.creditReward)}</td></tr>
      ${res.map((s) => `<tr><td>${esc(labelOf(s.r))}</td><td class="num">≈ ${fmt(s.rate, s.rate < 10 ? 1 : 0)} / min${x(s.mult)}</td></tr>`).join('')}
    </tbody></table>
    <p class="muted" style="margin-top:6px"><small>${used.length ? 'Bonus comptés : ' + used.map((y) => esc(y.name)).join(', ') + '.' : 'Aucun bonus de butin actif.'} Débits indicatifs en solo pour les ressources de planète ramassées. La 1re mission du jour double les crédits de fin de mission (remise à zéro à 0 h UTC, dans ${countdown(reset)}).</small></p>
  </div>`;
}

function nodeLevels(n) {
  if (n.min == null) return null;
  const add = f.sp ? 100 : 0;
  return [n.min + add, n.max + add];
}

function filtered() {
  const q = norm(f.q);
  const rq = norm(f.reward);
  return S.bundle.nodes.filter((n) => {
    if (find && !findMatch(n)) return false;
    if (q && !norm(n.name + ' ' + (n.en || '') + ' ' + n.planet + ' ' + planetFR(n.planet)).includes(q)) return false;
    if (f.planet && n.planet !== f.planet) return false;
    if (f.type && n.type !== f.type) return false;
    if (f.faction && n.faction !== f.faction) return false;
    if (f.endless && !isEndless(n.type)) return false;
    const lv = nodeLevels(n);
    if (f.lmin !== '' && (!lv || lv[1] < +f.lmin)) return false;
    if (f.lmax !== '' && (!lv || lv[0] > +f.lmax)) return false;
    if (rq && !rewardItems(n).some((r) => (norm(r.item).includes(rq) || norm(r.l).includes(rq)))) return false;
    if (f.resource && !n.resources.includes(f.resource)) return false;
    if (f.status) {
      const m = S.player.missions.get(n.id);
      if (f.status === 'todo' && m?.c > 0) return false;
      if (f.status === 'sptodo' && m?.sp) return false;
      if (f.status === 'done' && !(m?.c > 0)) return false;
    }
    return true;
  });
}

// Récompenses d'un nœud : une ligne par rotation. Sans recherche, la récompense la plus probable ;
// avec une recherche, l'objet cherché (seulement les rotations qui le donnent).
function rewardCell(n, test) {
  const rots = Object.entries(n.rewards || {}).filter(([, l]) => l.length);
  if (!rots.length) return `<small class="muted" title="${esc(NO_REWARD)}">aucune</small>`;
  const hit = test ? rots.map(([k, l]) => [k, l.filter(test)]).filter(([, l]) => l.length) : [];
  const sep = pick(' : ', ': ');
  return `<div class="m-rots">${(hit.length ? hit : rots).map(([k, list]) => {
    const es = rotEntries(list);
    const all = hit.length ? rotEntries(n.rewards[k]) : es;
    const top = es[0];
    const tip = all.map((e) => `${e.label}${e.n > 1 ? ` (${e.n})` : ''}${sep}${pc(e.chance, 2)}`).join('\n');
    return `<div class="m-rot${hit.length ? ' hit' : ''}" title="${esc(tip)}"><b>${k === '—' ? '' : esc(k)}</b><span class="lbl">${esc(top.label)}${top.n > 1 ? ` <small>(${top.n})</small>` : ''}</span><span class="pc">${pc(top.chance)}</span>${es.length > 1 ? `<small class="muted">+${es.length - 1}</small>` : ''}</div>`;
  }).join('')}</div>`;
}

function draw() {
  if (!root?.isConnected) return;
  const test = searchTest();
  const list = filtered();
  // Recherche d'un objet ou d'une récompense : les meilleures chances d'abord (sauf tri choisi).
  const score = test ? new Map(list.map((n) => [n.id, bestChance(n, test)])) : null;
  list.sort((a, b) => (sort.key && sort.dir ? compareCol(a, b) : 0) || (score ? score.get(b.id) - score.get(a.id) : 0) || byMap(a, b));
  drawHead();
  root.querySelector('#m-count').textContent = `${fmt(list.length)} nœud(s)`;
  drawActive();
  const hiRes = find?.res?.en || f.resource;
  root.querySelector('#m-body').innerHTML = list.map((n) => {
    const lv = nodeLevels(n);
    const m = S.player.missions.get(n.id);
    // La ressource cherchée en tête de la liste du nœud.
    const res = hiRes && n.resources.includes(hiRes) ? [hiRes, ...n.resources.filter((r) => r !== hiRes)] : n.resources;
    return `<tr class="clickable${selected === n.id ? ' sel' : ''}" data-id="${esc(n.id)}" tabindex="0">
      <td><strong>${esc(n.name)}</strong></td>
      <td>${esc(planetFR(n.planet))}</td>
      <td>${esc(missionFR(n.type))}</td>
      <td>${esc(factionName(n))}</td>
      <td class="num">${lv ? `${lv[0]}–${lv[1]}` : '—'}</td>
      <td>${rewardCell(n, test)}</td>
      <td><div class="tag-list">${res.slice(0, 4).map((r) => `<span class="chip ${r === hiRes ? 'accent' : ''}">${esc(labelOf(r))}</span>`).join('')}${res.length > 4 ? `<small class="muted">+${res.length - 4}</small>` : ''}</div></td>
      ${hasMissions ? `<td>${m?.sp ? '<span class="chip good">✓ SP</span>' : m?.c > 0 ? '<span class="chip good">✓</span>' : '<span class="chip">à faire</span>'}</td>` : ''}
    </tr>`;
  }).join('') || `<tr><td colspan="${hasMissions ? 8 : 7}" class="muted">${find && !S.bundle.nodes.some(findMatch) ? 'Aucun nœud de la carte ne donne cet objet : voyez les autres sources ci-dessus.' : 'Aucun nœud ne correspond aux filtres.'}</td></tr>`;
  drawDetail();
  drawBoosts();
}

// Ouvre (ou referme, id = null) le panneau de détail sans redessiner le tableau.
function select(id, focus = false) {
  selected = id;
  root.querySelectorAll('#m-body tr.sel').forEach((tr) => tr.classList.remove('sel'));
  if (id) root.querySelector(`#m-body tr[data-id="${CSS.escape(id)}"]`)?.classList.add('sel');
  drawDetail();
  if (focus && id) root.querySelector('#m-detail [data-close]')?.focus();
}

// Échap referme le panneau (sauf dans un champ de saisie ou sous une fenêtre ouverte).
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !selected || !root?.isConnected) return;
  if (document.querySelector('#modal-root .modal') || e.target.closest?.('input, select, textarea')) return;
  select(null);
});

export function render(el, params = []) {
  root = el;
  if (params[0] === 'trouver' && params[1]) {
    if (find?.en !== baseName(params[1])) startFind(params[1]);
  } else find = null;
  selected = params[0] && params[0] !== 'trouver' ? params[0] : null;
  detailKey = null;
  hasMissions = S.player.missions.size > 0;
  const types = [...new Set(S.bundle.nodes.map((n) => n.type))].sort((a, b) => missionFR(a).localeCompare(missionFR(b)));
  const planets = PLANETS.filter((p) => S.bundle.nodes.some((n) => n.planet === p));
  const resources = [...new Set(S.bundle.nodes.flatMap((n) => n.resources))].sort((a, b) => labelOf(a).localeCompare(labelOf(b), 'fr'));
  el.innerHTML = `
    <div class="card find-card" id="m-find">
      <div class="find-head">
        <h2 id="find-title"></h2>
        <div class="find-search"><input id="find-in" aria-label="Chercher un objet" placeholder="Nom d'un objet : Vitalité, Neurodes, Relique Axi A25…" autocomplete="off" spellcheck="false"></div>
        <button class="small ghost" id="find-clear" hidden>Effacer la recherche</button>
      </div>
      <div id="find-body" hidden></div>
    </div>
    <div id="m-boosts"></div>
    <div class="card" style="margin-bottom:14px">
      <div class="filters">
        <label class="f">Recherche<input data-f="q" value="${esc(f.q)}" placeholder="Nœud ou planète"></label>
        <label class="f">Planète<select data-f="planet"><option value="">Toutes</option>${planets.map((p) => `<option value="${esc(p)}" ${f.planet === p ? 'selected' : ''}>${esc(planetFR(p))}</option>`).join('')}</select></label>
        <label class="f">Type de mission<select data-f="type"><option value="">Tous</option>${types.map((t) => `<option value="${esc(t)}" ${f.type === t ? 'selected' : ''}>${esc(missionFR(t))}</option>`).join('')}</select></label>
        <label class="f">Ennemis<select data-f="faction"><option value="">Tous</option>${Object.entries(FACTIONS).filter(([k]) => k !== 'none').map(([k, x]) => `<option value="${k}" ${f.faction === k ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
        <label class="f">Niveau min<input type="number" data-f="lmin" value="${esc(f.lmin)}"></label>
        <label class="f">Niveau max<input type="number" data-f="lmax" value="${esc(f.lmax)}"></label>
        <label class="f">Récompense de fin de mission<input data-f="reward" id="reward-in" value="${esc(f.reward)}" placeholder="ex. Neo, Vitality, Endo…"></label>
        <label class="f">Ressource pendant la mission<select data-f="resource"><option value="">Toutes</option>${resources.map((r) => `<option value="${esc(r)}" ${f.resource === r ? 'selected' : ''}>${esc(labelOf(r))}</option>`).join('')}</select></label>
        ${hasMissions ? `<label class="f">Progression<select data-f="status"><option value="">Toutes</option>${Object.entries(STATUS).map(([k, l]) => `<option value="${k}" ${f.status === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>` : ''}
        <label class="chk"><input type="checkbox" data-f="endless" ${f.endless ? 'checked' : ''}> Missions infinies</label>
        <label class="chk"><input type="checkbox" data-f="sp" ${f.sp ? 'checked' : ''}> Niveaux Steel Path (+100)</label>
      </div>
    </div>
    <div class="row m-bar"><small id="m-count" class="muted"></small><div id="m-active" class="tag-list"></div></div>
    <div class="table-wrap"><table class="m-index"><thead id="m-head"></thead><tbody id="m-body"></tbody></table></div>
    <aside id="m-detail" class="drawer" aria-label="Détail du nœud" hidden></aside>`;

  el.querySelectorAll('[data-f]').forEach((inp) => {
    const ev = inp.type === 'checkbox' || inp.tagName === 'SELECT' ? 'change' : 'input';
    inp.addEventListener(ev, () => {
      f[inp.dataset.f] = inp.type === 'checkbox' ? inp.checked : inp.value;
      draw();
    });
  });
  attachSearch(el.querySelector('#reward-in'), {
    source: (q) => {
      const n = norm(q);
      if (n.length < 2) return [];
      const set = new Set();
      for (const node of S.bundle.nodes) for (const r of rewardItems(node)) if (norm(r.item).includes(n) || norm(r.l).includes(n)) set.add(r.l || r.item);
      return [...set].sort().slice(0, 20);
    },
    render: (x) => esc(x),
    onPick: (x) => {
      f.reward = x;
      el.querySelector('#reward-in').value = x;
      draw();
    },
  });
  attachSearch(el.querySelector('#find-in'), {
    source: itemSuggestions,
    render: (x) => `${esc(x.l)}${x.nl !== x.ne ? ` <small class="muted">${esc(x.en)}</small>` : ''}`,
    onPick: (x) => {
      location.hash = '#/missions/trouver/' + encodeURIComponent(x.en);
    },
  });
  el.querySelector('#find-clear').addEventListener('click', () => {
    location.hash = '#/missions';
  });
  el.querySelector('#find-body').addEventListener('click', (e) => {
    const tr = e.target.closest('[data-id]');
    if (tr) select(tr.dataset.id);
  });
  el.querySelector('#m-active').addEventListener('click', (e) => {
    const b = e.target.closest('[data-clear]');
    if (!b) return;
    const k = b.dataset.clear;
    if (k === '*') Object.assign(f, BLANK);
    else if (k === 'level') Object.assign(f, { lmin: '', lmax: '' });
    else if (k !== 'find') f[k] = BLANK[k];
    // La recherche d'un objet suit l'adresse : en sortir redessine la page.
    if (find && (k === 'find' || k === '*')) {
      location.hash = '#/missions';
      return;
    }
    syncInputs();
    draw();
  });
  el.querySelector('#m-head').addEventListener('click', (e) => {
    const th = e.target.closest('[data-sort]');
    if (!th) return;
    const k = th.dataset.sort;
    sort = sort.key !== k ? { key: k, dir: 1 } : sort.dir === 1 ? { key: k, dir: -1 } : { key: '', dir: 0 };
    draw();
  });
  const body = el.querySelector('#m-body');
  body.addEventListener('click', (e) => {
    const tr = e.target.closest('[data-id]');
    if (tr) select(tr.dataset.id);
  });
  body.addEventListener('keydown', (e) => {
    const tr = e.target.closest('[data-id]');
    if (!tr || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    select(tr.dataset.id, true);
  });
  draw();
  drawFind();
  // Boosters d'événement : état du monde public (le reste vient de l'inventaire).
  worldState().then(() => root === el && draw()).catch(() => {});
}

function drawDetail() {
  const box = root?.isConnected ? root.querySelector('#m-detail') : null;
  if (!box) return;
  const n = selected ? S.idx.nodes[selected] : null;
  if (!n) {
    box.hidden = true;
    box.innerHTML = '';
    detailKey = null;
    return;
  }
  // Redessiné seulement si le contenu change (le calcul d'équipement affiché reste en place).
  const key = [n.id, f.sp, !!worldStateLast(), find?.key, norm(f.reward)].join('|');
  if (!box.hidden && key === detailKey) return;
  detailKey = key;
  const lv = nodeLevels(n);
  const m = S.player.missions.get(n.id);
  const t = missionTime(n.type);
  const test = searchTest();
  const rot = Object.entries(n.rewards || {}).filter(([, l]) => l.length);
  box.innerHTML = `<div class="stack">
    <div>
      <div class="drawer-head"><h2>${esc(n.name)} <small class="muted">${esc(planetFR(n.planet))}</small></h2><button class="ghost small" data-close title="Fermer" aria-label="Fermer">✕</button></div>
      <div class="tag-list" style="margin-top:6px"><span class="chip accent">${esc(missionFR(n.type))}</span><span class="chip">${esc(factionName(n))}</span>
      <span class="chip">Niveau ${lv ? lv.join('–') : '—'}</span>${n.mr ? `<span class="chip">MR ${n.mr}</span>` : ''}
      ${m ? `<span class="chip good">Terminé ${fmt(m.c)}×${m.sp ? ' · SP ✓' : ''}</span>` : ''}</div>
      <div class="row" style="margin-top:8px"><button class="small" id="add-routine">Ajouter à la routine</button></div></div>
    <div><h3>Récompenses de fin de mission</h3>
      ${rot.length ? rot.map(([k, list]) => `<p style="margin:6px 0 2px"><strong>${k === '—' ? 'Fin de mission' : 'Rotation ' + k}</strong> <small class="muted">${isEndless(n.type) && k !== '—' ? '≈ toutes les ' + duration(t) + ' (cycle A-A-B-C)' : ''}</small></p>
        <table><tbody>${merged(list).map((r) => `<tr${test?.(r) ? ' class="hit"' : ''}><td>${esc(r.l || r.item)}</td><td class="num">${pc(r.chance, 2)}</td><td><a class="btn small ghost" href="#/missions/trouver/${encodeURIComponent(baseName(r.item))}" title="Toutes les sources de cet objet">Sources</a></td></tr>`).join('')}</tbody></table>`).join('') : `<p class="muted">${NO_REWARD}</p>`}
    </div>
    <div><h3>Ressources trouvables pendant la mission</h3>
      <div class="tag-list">${n.resources.length ? n.resources.map((r) => `<a class="chip" href="#/missions/trouver/${encodeURIComponent(r)}" title="Nœuds où trouver cette ressource">${esc(labelOf(r))}</a>`).join('') : '<small class="muted">—</small>'}</div></div>
    ${lootHtml(n)}
    <div><h3>Équipement conseillé</h3><div id="loadout"><button id="calc-load" class="small primary">Calculer avec mon équipement</button></div></div>
  </div>`;
  box.hidden = false;
  box.scrollTop = 0;
  box.querySelector('[data-close]').addEventListener('click', () => select(null));
  box.querySelector('#add-routine').addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    try {
      const r = await api.routine();
      if (r.stored.some((x) => x.kind === 'node' && x.ref === n.id)) toast('Ce nœud est déjà dans votre routine.');
      else {
        await api.saveRoutine([...r.stored, { kind: 'node', ref: n.id, times: 1, period: 'day' }]);
        toast("Ajouté à la routine : 1 fois par jour, modifiable dans l'onglet Routine.");
      }
    } catch (err) {
      toast(err.message, 'bad');
    }
  });
  box.querySelector('#calc-load').addEventListener('click', () => {
    const target = box.querySelector('#loadout');
    target.innerHTML = '<small class="muted">Calcul en cours…</small>';
    setTimeout(() => {
      target.innerHTML = loadoutHtml(n.faction, (lv ? Math.round((lv[0] + lv[1]) / 2) : 30) - (f.sp ? 100 : 0), n.type, f.sp);
    }, 20);
  });
}

export function loadoutHtml(faction, level, type, sp = false) {
  if (!S.player.owned.size) return '<p class="muted">Liez votre profil ou importez votre inventaire pour obtenir des recommandations basées sur votre équipement.</p>';
  const lo = bestLoadout(faction === 'other' ? 'grineer' : faction, level, sp);
  const pf = powerFactor(lo, type);
  const cats = { primary: 'Primaire', secondary: 'Secondaire', melee: 'Mêlée' };
  const frames = frameSuggestions(type);
  return `
    <p><small>${lo.modsSource === 'all' ? 'Vos mods ne sont pas connus : configurations calculées avec tous les mods au rang max.' : 'Configurations calculées avec vos mods (et vos builds sauvegardés).'} Niveau ${level + (sp ? 100 : 0)}${sp ? ' (Steel Path)' : ''}, ${esc(FACTIONS[faction]?.name || '')}. Difficulté estimée : <strong>${pf.label}</strong>${pf.ttk != null ? ` (TTK ${seconds(pf.ttk)} sur ${esc(pf.best.r.vs.enemy.name)})` : ''}.</small></p>
    <table><tbody>${Object.entries(lo.categories).map(([c, list]) => {
      const best = list[0];
      if (!best) return '';
      const link = best.source === 'saved' ? `#/builds/${encodeURIComponent(best.weapon.id)}/${encodeURIComponent(best.id)}` : `#/builds/${encodeURIComponent(best.weapon.id)}`;
      return `<tr><td>${esc(cats[c])}</td><td><div class="name-cell">${thumb(best.weapon.img)}<div><strong>${esc(best.weapon.name)}</strong><br><small class="muted">${best.source === 'saved' ? 'Votre build « ' + esc(best.name) + ' »' : 'Configuration auto : ' + esc(best.build.slots.filter((s) => s.modId).map((s) => S.idx.mods[s.modId]?.name).slice(0, 4).join(', '))}…</small></div></div></td>
        <td class="num">${compact(best.r.vs.effective)} DPS</td><td><a class="btn small" href="${link}">Ouvrir</a></td></tr>`;
    }).join('')}</tbody></table>
    <p style="margin-top:8px"><small><strong>Warframes adaptées (${esc(missionFR(type))}) :</strong> ${frames.map((x) => `<span class="chip ${x.owned ? 'good' : ''}">${esc(x.name)}${x.owned ? ' ✓' : ''}</span>`).join(' ')}</small></p>`;
}
