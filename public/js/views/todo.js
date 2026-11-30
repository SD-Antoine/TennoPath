// Page « À faire ».
// Objectifs détaillés (objet à fabriquer) : maîtrise, quête(s) à faire, puis schémas obtenus ou à
// obtenir avec les matériaux nécessaires pour chacun. L'icône d'œil de chaque partie choisit ce
// qui s'affiche sur l'overlay en jeu. Objectifs simples : objet en quantité, quête, valeur, libre.
// Tout est recalculé par le serveur depuis l'inventaire, à chaque synchronisation.
import { api } from '../api.js';
import { tr, locale, pick } from '../i18n.js';
import { S } from '../state.js';
import { esc, fmt, compact, ago, thumb, toast, attachSearch, norm } from '../ui.js';
import { planetFR } from '../engine/constants.js';

const ui = { type: 'item', pick: null, detailed: true, hideDone: false, sel: null, toggled: new Set() };
let data = null; // { todos, focus, inventoryAt, stats }

const TYPES = [
  ['item', 'Objet ou équipement'],
  ['quest', 'Quête'],
  ['stat', 'Valeur à atteindre'],
  ['custom', 'Objectif libre'],
];
const KIND = { goal: 'Objectif détaillé', item: 'Objet', quest: 'Quête', stat: 'Valeur', custom: 'Libre' };
const STATE = {
  built: ['ok', 'obtenu · fabriqué'],
  pending: ['ok', 'en fonderie'],
  owned: ['ok', 'schéma obtenu'],
  todo: ['todo', 'à obtenir'],
};

const ICON = {
  award: '<circle cx="12" cy="9" r="6"/><path d="M8.5 14 7 22l5-3 5 3-1.5-8"/>',
  book: '<path d="M2 4h6a4 4 0 0 1 4 4v13a3 3 0 0 0-3-3H2z"/><path d="M22 4h-6a4 4 0 0 0-4 4v13a3 3 0 0 1 3-3h7z"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h5"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M3 3l18 18"/><path d="M10.6 5.1A10.9 10.9 0 0 1 12 5c6.5 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4.2M6.6 6.6C3.9 8.4 2 12 2 12s3.5 7 10 7a10 10 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
  chev: '<path d="M9 6l6 6-6 6"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
};
const ic = (k, cls = '') => `<svg class="ic ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[k]}</svg>`;
const pc = (x) => Math.round((x || 0) * 100) + ' %';
const bar = (f, ok = f >= 1) => `<div class="progress ${ok ? 'done' : ''}"><span style="width:${Math.max(0, Math.min(1, f || 0)) * 100}%"></span></div>`;
const num = (n) => (n == null ? '?' : n >= 1e6 ? compact(n) : fmt(n));
const tag = (cls, txt) => `<span class="gtag ${cls}">${esc(txt)}</span>`;

async function load(el) {
  try {
    data = await api.todos();
  } catch (e) {
    toast(e.message, 'bad');
    data = { todos: [], stats: {} };
  }
  if (location.hash.startsWith('#/todo')) draw(el);
}

const byId = (id) => data?.todos.find((t) => t.id === id) || null;

// Ce qui est enregistré (le reste est recalculé par le serveur).
const raw = (t) => ({ id: t.id, type: t.type, ref: t.ref, label: t.label, target: t.target, manualDone: t.manualDone, createdAt: t.createdAt, ov: t.ov });

// --- Liste de gauche ---------------------------------------------------------
function progOf(t) {
  if (t.type === 'goal') return t.unavailable ? null : t.pct;
  if (t.type === 'item' || t.type === 'stat') return t.cur == null ? null : Math.min(1, t.cur / t.target);
  return t.done ? 1 : 0;
}

function subOf(t) {
  if (t.type === 'goal') {
    if (t.unavailable) return 'recette inconnue';
    if (t.owned) return 'déjà possédé';
    if (t.foundry) return 'en fonderie';
    return `${t.got} / ${t.total} schémas`;
  }
  if (t.type === 'item' || t.type === 'stat') return t.cur == null ? `? / ${fmt(t.target)}` : `${num(t.cur)} / ${fmt(t.target)}`;
  if (t.type === 'quest') return t.done ? 'terminée' : t.state === 'progress' ? 'en cours' : t.known ? 'pas commencée' : 'quête';
  return t.done ? 'fait' : 'à faire';
}

function listItemHtml(t) {
  const p = progOf(t);
  const ico = t.type === 'goal' || t.type === 'item' ? thumb(t.img) : `<span class="thumb af-kind">${t.type === 'quest' ? ic('book') : t.type === 'stat' ? ic('target') : ic('file')}</span>`;
  const onOv = t.type === 'goal' && t.ov?.show;
  const focus = onOv && data.focus === t.id;
  return `<button class="af-item ${ui.sel === t.id ? 'on' : ''} ${t.done ? 'is-done' : ''}" data-sel="${esc(t.id)}">
    ${ico}
    <span class="af-item-main">
      <span class="af-item-name">${esc(t.name || '—')}</span>
      <span class="af-item-sub">${esc(subOf(t))}${focus ? ` · <span class="accent">suivi en jeu</span>` : ''}</span>
      ${p == null ? '' : bar(p, t.done)}
    </span>
    <span class="af-item-pct">${p == null ? '' : pc(p)}${onOv ? ic('eye', 'mini') : ''}</span>
  </button>`;
}

function addFormHtml() {
  const inList = new Set((data?.todos || []).filter((t) => t.type === 'quest').map((t) => t.ref));
  let fields = '';
  if (ui.type === 'item') {
    const cr = !!ui.pick?.cr;
    fields = `<input id="td-item" placeholder="Warframe, arme, ressource, mod…" value="${esc(ui.pick ? ui.pick.n : '')}" autocomplete="off">
      ${cr ? `<label class="chk"><input type="checkbox" id="td-detail" ${ui.detailed ? 'checked' : ''}> Objectif détaillé : maîtrise, quêtes, schémas et matériaux</label>` : ''}
      ${cr && ui.detailed ? '' : `<label class="chk">Quantité <input id="td-qty" type="number" min="1" value="1" style="width:100px"></label>`}`;
  } else if (ui.type === 'quest') {
    fields = `<select id="td-quest"><option value="">Choisir une quête…</option>${(S.bundle.quests || []).map((q) => `<option value="${esc(q.id)}" ${inList.has(q.id) ? 'disabled' : ''}>${esc(q.name)}${inList.has(q.id) ? ' (déjà dans la liste)' : ''}</option>`).join('')}</select>`;
  } else if (ui.type === 'stat') {
    fields = `<select id="td-stat">${Object.entries(data?.stats || {}).map(([k, v]) => `<option value="${esc(k)}">${esc(v)}</option>`).join('')}</select>
      <label class="chk">Objectif <input id="td-qty" type="number" min="1" value="1000000" style="width:130px"></label>`;
  } else {
    fields = `<input id="td-label" placeholder="Ex. tuer l'Archonte de la semaine" maxlength="200">`;
  }
  return `<div class="af-add">
    <select id="td-type">${TYPES.map(([k, l]) => `<option value="${k}" ${ui.type === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
    ${fields}
    <button id="td-add" class="primary">${ic('plus')} Ajouter</button>
  </div>`;
}

// --- Détail d'un objectif détaillé ----------------------------------------------
function eyeBtn(t, k, label) {
  const on = !!t.ov?.[k];
  return `<button class="eye ${on ? 'on' : ''}" data-ovk="${k}" aria-pressed="${on}" title="${on ? 'Affiché' : 'Masqué'} sur l'overlay : ${esc(label)}">${ic(on ? 'eye' : 'eyeOff')}${k === 'mats' ? '<span>matériaux</span>' : ''}</button>`;
}

function masteryHtml(t) {
  const m = t.mastery;
  if (!m) return '';
  const req = m.mr == null ? tag('', 'rang inconnu') : m.ok ? tag('ok', 'ok') : tag('bad', `encore ${m.req - m.mr} rang${m.req - m.mr > 1 ? 's' : ''}`);
  const sub = m.mastered ? `Déjà maîtrisé (rang ${m.cap})` : t.owned || m.rank > 0 ? `Rang ${m.rank} / ${m.cap} · +${fmt(m.points)} points de maîtrise au rang ${m.cap}` : `Pas encore obtenu · +${fmt(m.points)} points de maîtrise au rang ${m.cap}`;
  return `<div class="gsec">
    <div class="gs-head">${ic('award')}<strong>Maîtrise</strong><span class="gs-num">rang requis ${m.req} · ton rang ${m.mr ?? '?'}</span>${req}${eyeBtn(t, 'mastery', 'maîtrise')}</div>
    <div class="gs-body muted">${esc(sub)}</div>
  </div>`;
}

function questsHtml(t) {
  const qs = t.quests || [];
  const open = qs.filter((q) => !q.done).length;
  const rows = qs.map((q) => {
    let right;
    let f = q.pct || 0;
    if (q.kind === 'junction') {
      right = tag('todo', 'à franchir');
      f = 0;
    } else if (!q.known) right = '<span class="muted">inventaire non synchronisé</span>';
    else if (q.done) right = tag('ok', 'terminée');
    else if (q.missions) right = `<span class="gs-num">${q.missionsDone} / ${q.missions} missions · ${pc(q.pct)}</span>`;
    else if (q.started && q.stages) right = `<span class="gs-num">étape ${q.stage} / ${q.stages} · ${pc(q.pct)}</span>`;
    else right = tag('todo', 'pas commencée');
    return `<div class="gq ${q.done ? 'is-done' : ''}">
      <div class="gq-row"><span>${esc(q.name)}</span>${q.kind === 'junction' ? '<span class="chip">jonction</span>' : ''}${right}</div>
      ${q.kind === 'quest' && q.known && !q.done ? bar(f) : ''}
      ${q.why?.length ? `<div class="gq-why muted">${esc(q.why.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' · '))}</div>` : ''}
    </div>`;
  });
  return `<div class="gsec">
    <div class="gs-head">${ic('book')}<strong>${qs.length > 1 ? 'Quêtes à faire' : 'Quête à faire'}</strong><span class="gs-num">${qs.length ? `${open} sur ${qs.length}` : ''}</span>${eyeBtn(t, 'quests', 'quêtes')}</div>
    <div class="gs-body">${rows.join('') || '<span class="muted">Aucune quête ni jonction nécessaire.</span>'}</div>
  </div>`;
}

function stepText(s) {
  if (s.kind === 'quest') return pick('quête', 'quest');
  return pick(`jonction ${planetFR(s.from)} → ${planetFR(s.to)}`, `junction ${planetFR(s.from)} → ${planetFR(s.to)}`);
}

function matHtml(m, t) {
  // Composants : leur propre schéma est détaillé plus bas (pas de lien « où farmer »).
  const farm = m.en && m.en !== '@credits' && !m.ok && !m.comp ? `<a class="gm-farm" href="#/farm/${encodeURIComponent(m.en)}" title="Où farmer : ${esc(m.name)}">où farmer</a>` : '';
  const img = m.uid === '@credits' ? '<img class="thumb xs" src="/api/icon?n=credits" alt="">' : thumb(m.img || (m.comp ? t.img : null), 'xs');
  const goal = m.goal && !m.ok && !data.todos.some((x) => x.type === 'goal' && x.ref === m.goal) ? `<button class="small ghost" data-addgoal="${esc(m.goal)}" data-name="${esc(m.name)}" title="Suivre cet objet comme un objectif à part">${ic('plus')} objectif</button>` : '';
  const total = m.total ? `<small class="${m.short ? 'bad' : 'muted'}" title="Ce matériau sert aussi à d'autres schémas de l'objectif">${fmt(m.total)} au total${m.short ? ' : il en manque' : ''}</small>` : '';
  return `<div class="gm ${m.ok ? 'ok' : ''}">
    <span class="gm-name">${img}<span>${esc(m.name)}</span></span>
    ${bar(m.have == null ? 0 : m.have / m.need, m.ok)}
    <span class="gm-num">${num(m.have)} / ${fmt(m.need)}</span>
    <span class="gm-extra">${total}${farm}${goal}</span>
  </div>`;
}

function partHtml(t, p) {
  const key = t.id + ':' + p.uid;
  const finished = p.state === 'built' || p.state === 'pending';
  const collapsed = finished !== ui.toggled.has(key); // terminés repliés par défaut
  const [cls, label] = STATE[p.state] || ['', p.state];
  const s = p.source;
  const src = p.state === 'todo' && s ? (s.href ? `<a href="${esc(s.href)}" title="Toutes les sources">${esc(s.text)}</a>` : esc(s.text)) : '';
  const name = p.kind === 'main' ? 'Schéma principal' : p.name + (p.n > 1 ? ` × ${p.n}` : '');
  const notes = [];
  if (p.state === 'todo' && s?.lock) {
    const steps = s.lock.steps.map(stepText);
    const lock = pick(
      `${planetFR(s.lock.planet)} pas encore débloquée${steps.length ? ' : ' + steps.join(', puis ') : ''} (voir quêtes à faire)`,
      `${planetFR(s.lock.planet)} not unlocked yet${steps.length ? ': ' + steps.join(', then ') : ''} (see quests to do)`,
    );
    notes.push(`<div class="gp-note bad">${ic('lock')}<span translate="no">${esc(lock)}</span></div>`);
  } else if (p.state === 'todo' && s?.reach) {
    notes.push(`<div class="gp-note muted">Nœud pas encore atteint : avancez sur la carte stellaire jusqu'à lui.</div>`);
  }
  if (p.state === 'todo' && s?.more) notes.push(`<div class="gp-note muted"><a href="${esc(s.href)}">+ ${s.more} autre${s.more > 1 ? 's' : ''} source${s.more > 1 ? 's' : ''}</a></div>`);
  if (p.kind === 'part' && p.state === 'todo') notes.push('<div class="gp-note muted">Pièce obtenue directement, sans schéma à fabriquer.</div>');
  const mats = p.mats || [];
  const summary = finished ? (p.state === 'pending' ? 'En cours de fabrication dans la fonderie.' : 'Fabriqué : matériaux déjà utilisés.') : `${mats.length} matériau${mats.length > 1 ? 'x' : ''} · ${p.matsOk} réuni${p.matsOk > 1 ? 's' : ''}`;
  return `<div class="gp ${finished ? 'is-done' : ''}">
    <button class="gp-head" data-toggle="${esc(key)}" aria-expanded="${!collapsed}">
      ${mats.length ? ic('chev', collapsed ? '' : 'open') : '<span class="ic"></span>'}
      <strong>${esc(name)}</strong>${tag(cls, p.kind === 'part' && p.state === 'built' ? 'obtenue' : label)}
      <span class="gp-src">${src}</span>
    </button>
    ${notes.join('')}
    ${mats.length ? (collapsed ? `<div class="gp-sum muted">${esc(summary)}</div>` : `<div class="gp-mats">${mats.map((m) => matHtml(m, t)).join('')}</div>`) : ''}
  </div>`;
}

function partsHtml(t) {
  const todo = t.total - t.got;
  return `<div class="gsec">
    <div class="gs-head">${ic('file')}<strong>Schémas</strong><span class="gs-num">${t.got} obtenu${t.got > 1 ? 's' : ''} · ${todo} à obtenir</span>${eyeBtn(t, 'bps', 'schémas')}${eyeBtn(t, 'mats', 'matériaux de chaque schéma')}</div>
    <div class="gs-body">${t.parts.map((p) => partHtml(t, p)).join('')}</div>
  </div>`;
}

function orderBtns(t) {
  const list = data.todos;
  const i = list.indexOf(t);
  return `<button class="small ghost" data-act="up" ${i === 0 ? 'disabled' : ''} title="Monter dans la liste">↑</button>
    <button class="small ghost" data-act="down" ${i === list.length - 1 ? 'disabled' : ''} title="Descendre dans la liste">↓</button>
    <button class="small ghost" data-act="del" title="Supprimer l'objectif">Supprimer</button>`;
}

function goalHtml(t) {
  const it = S.bundle.items[t.ref] || {};
  const focus = data.focus === t.id;
  const banners = [];
  if (!t.known) banners.push('<div class="gbanner">Inventaire non synchronisé : liez le jeu dans Paramètres › Liaison au jeu pour voir ce que vous avez déjà.</div>');
  if (t.owned) banners.push(`<div class="gbanner ok">Déjà possédé : objectif atteint.</div>`);
  else if (t.foundry) banners.push(`<div class="gbanner ok">En cours de fabrication dans la fonderie${t.foundry.at ? ', prêt le ' + new Date(t.foundry.at).toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'short' }) : ''}.</div>`);
  if (t.unavailable) banners.push('<div class="gbanner">Recette introuvable dans les données du jeu : cet objectif reste suivi, sans détail.</div>');
  return `<div class="card gd" data-id="${esc(t.id)}">
    <div class="gd-head">
      ${thumb(t.img, 'lg')}
      <div class="gd-title"><h2>${esc(t.name)}</h2><div class="muted">${esc(t.cat || it.c || 'Objet')} · ${ic('eye', 'mini')} = affiché sur l'overlay</div></div>
      <div class="gd-pct"><strong>${t.unavailable ? '—' : pc(t.pct)}</strong><small class="muted">${t.unavailable ? '' : `${t.got} schéma${t.got > 1 ? 's' : ''} sur ${t.total}`}</small></div>
    </div>
    ${t.unavailable ? '' : bar(t.pct, t.done)}
    <div class="gd-bar row">
      <label class="chk"><input type="checkbox" data-ovk="show" ${t.ov.show ? 'checked' : ''}> Sur l'overlay</label>
      ${t.ov.show ? (focus ? '<span class="chip accent">Suivi en jeu</span>' : '<button class="small" data-act="focus" title="Détailler cet objectif sur l\'overlay (Ctrl+Alt+N en jeu pour passer au suivant)">Suivre en jeu</button>') : ''}
      ${t.ov.show ? `<label class="chk"><input type="checkbox" data-ovk="done" ${t.ov.done ? 'checked' : ''}> Montrer aussi ce qui est fait</label>` : ''}
      <span class="grow"></span>
      ${orderBtns(t)}
    </div>
    ${banners.join('')}
    ${t.unavailable ? '' : masteryHtml(t) + questsHtml(t) + partsHtml(t)}
  </div>`;
}

// --- Détail d'un objectif simple ------------------------------------------------
function simpleHtml(t) {
  const STAT_FARM = { '@credits': '@credits', '@endo': 'Endo' };
  const farmKey = t.done ? null : t.type === 'item' ? t.en : t.type === 'stat' ? STAT_FARM[t.ref] : null;
  let body;
  if (t.type === 'item' || t.type === 'stat') {
    body = t.cur == null
      ? `<p class="muted">? / ${fmt(t.target)} : inventaire non synchronisé.</p>`
      : `${bar(t.cur / t.target, t.done)}<p class="gs-num">${num(t.cur)} / ${fmt(t.target)}</p>`;
  } else if (t.type === 'quest') {
    body = `<p>${t.done ? tag('ok', 'terminée') : t.state === 'progress' ? tag('todo', 'en cours') : t.known ? tag('', 'pas commencée') : tag('', 'inventaire non synchronisé')}</p>`;
  } else {
    body = `<p>${t.done ? tag('ok', 'fait') : tag('todo', 'à faire')}</p>`;
  }
  return `<div class="card gd" data-id="${esc(t.id)}">
    <div class="gd-head">
      ${t.type === 'item' ? thumb(t.img, 'lg') : `<span class="thumb lg af-kind">${t.type === 'quest' ? ic('book') : t.type === 'stat' ? ic('target') : ic('file')}</span>`}
      <div class="gd-title"><h2>${esc(t.name || '—')}</h2><div class="muted">${KIND[t.type]}</div></div>
    </div>
    ${body}
    <div class="row">
      ${farmKey ? `<a class="btn small" href="#/farm/${encodeURIComponent(farmKey)}">Où farmer</a>` : ''}
      ${t.type === 'custom' ? `<button class="small" data-act="toggle">${t.manualDone ? 'Rouvrir' : '✓ Fait'}</button>` : ''}
      ${t.type === 'item' || t.type === 'stat' ? '<button class="small" data-act="edit">Modifier la quantité</button>' : ''}
      <span class="grow"></span>
      ${orderBtns(t)}
    </div>
  </div>`;
}

// --- Page ----------------------------------------------------------------------
function draw(el) {
  const list = data?.todos || [];
  const shown = ui.hideDone ? list.filter((t) => !t.done) : list;
  if (!byId(ui.sel)) ui.sel = (shown.find((t) => !t.done) || shown[0] || null)?.id || null;
  const sel = byId(ui.sel);
  const done = list.filter((t) => t.done).length;
  el.innerHTML = `
    <div class="page-head">
      <div><h1>À faire</h1><p>Choisissez un objet à obtenir : maîtrise requise, quêtes à faire, puis chaque schéma avec ses matériaux. La progression suit chaque synchronisation de l'inventaire.</p></div>
      <div class="row"><a class="btn" href="#/parametres/overlays">Synchro auto & overlays</a></div>
    </div>
    <div class="af">
      <aside class="af-side">
        <div class="card">
          <h2>Ajouter un objectif</h2>
          ${data ? addFormHtml() : '<p class="muted">Chargement…</p>'}
        </div>
        <div class="card">
          <div class="row between af-list-head"><h2>Mes objectifs</h2>${list.length ? `<span class="badge">${done}/${list.length} terminés</span>` : ''}</div>
          ${!data ? '<p class="muted">Chargement…</p>' : shown.length ? `<div class="af-list">${shown.map(listItemHtml).join('')}</div>` : `<p class="muted">${list.length ? 'Tout est terminé.' : 'Aucun objectif pour le moment.'}</p>`}
          <div class="af-list-foot">
            <label class="chk"><input type="checkbox" id="td-hide" ${ui.hideDone ? 'checked' : ''}> Masquer les terminés</label>
            ${done ? '<button class="small ghost" id="td-clean">Retirer les terminés</button>' : ''}
            <small class="muted">Inventaire : ${data?.inventoryAt ? 'mis à jour ' + ago(data.inventoryAt) : 'non synchronisé'}</small>
          </div>
        </div>
      </aside>
      <section class="af-detail">
        ${!data ? '' : sel ? (sel.type === 'goal' ? goalHtml(sel) : simpleHtml(sel)) : '<div class="card"><p class="muted">Ajoutez un objectif : une warframe, une arme, un compagnon… L\'application liste alors la maîtrise requise, les quêtes à faire et chaque schéma avec ses matériaux.</p></div>'}
      </section>
    </div>`;
  bind(el);
}

async function act(el, fn, okMsg) {
  try {
    await fn();
    await load(el);
    if (okMsg) toast(okMsg);
  } catch (e) {
    toast(e.message, 'bad');
  }
}

function bind(el) {
  el.querySelector('#td-type')?.addEventListener('change', (e) => {
    ui.type = e.target.value;
    ui.pick = null;
    draw(el);
  });
  el.querySelector('#td-detail')?.addEventListener('change', (e) => {
    ui.detailed = e.target.checked;
    draw(el);
  });
  const itemInput = el.querySelector('#td-item');
  if (itemInput) {
    const entries = Object.entries(S.bundle.items).map(([uid, it]) => ({ uid, ...it, k: norm(it.n) + ' ' + norm(it.e || '') }));
    attachSearch(itemInput, {
      source: (q) => {
        const n = norm(q);
        if (n.length < 2) return [];
        const starts = [];
        const inc = [];
        for (const e of entries) {
          if (!e.k.includes(n)) continue;
          (norm(e.n).startsWith(n) ? starts : inc).push(e);
          if (starts.length > 40) break;
        }
        // Objets à fabriquer d'abord (objectifs détaillés)
        const rank = (e) => (e.cr ? 0 : 1);
        return [...starts.sort((a, b) => rank(a) - rank(b)), ...inc.sort((a, b) => rank(a) - rank(b))].slice(0, 30);
      },
      render: (e) => `<div class="name-cell">${thumb(e.i)}<span>${esc(e.n)} <small class="muted">${esc(e.c || '')}${e.cr ? ' · schémas' : ''}</small></span></div>`,
      onPick: (e) => {
        ui.pick = e;
        ui.detailed = true;
        draw(el);
        el.querySelector('#td-add')?.focus();
      },
    });
    itemInput.addEventListener('input', () => {
      if (ui.pick && itemInput.value !== ui.pick.n) ui.pick = null;
    });
  }
  el.querySelector('#td-add')?.addEventListener('click', async () => {
    const qty = +el.querySelector('#td-qty')?.value || 1;
    let t = null;
    if (ui.type === 'item') {
      if (!ui.pick) return toast('Choisissez un objet dans la liste de suggestions.', 'bad');
      t = ui.pick.cr && ui.detailed ? { type: 'goal', ref: ui.pick.uid, label: ui.pick.n, target: 1 } : { type: 'item', ref: ui.pick.uid, label: ui.pick.n, target: qty };
    } else if (ui.type === 'quest') {
      const id = el.querySelector('#td-quest').value;
      if (!id) return toast('Choisissez une quête.', 'bad');
      t = { type: 'quest', ref: id, target: 1 };
    } else if (ui.type === 'stat') {
      t = { type: 'stat', ref: el.querySelector('#td-stat').value, target: qty };
    } else {
      const label = el.querySelector('#td-label').value.trim();
      if (!label) return toast('Écrivez votre objectif.', 'bad');
      t = { type: 'custom', label, target: 1 };
    }
    await act(el, async () => {
      const saved = await api.saveTodo(t);
      ui.sel = saved.id;
      ui.pick = null;
    }, 'Objectif ajouté.');
  });
  el.querySelector('#td-hide')?.addEventListener('change', (e) => {
    ui.hideDone = e.target.checked;
    draw(el);
  });
  el.querySelector('#td-clean')?.addEventListener('click', () => act(el, async () => {
    for (const t of data.todos.filter((x) => x.done)) await api.deleteTodo(t.id);
  }));
  el.querySelector('.af-list')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-sel]');
    if (!b) return;
    ui.sel = b.dataset.sel;
    draw(el);
    if (window.matchMedia('(max-width: 900px)').matches) el.querySelector('.af-detail')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  const detail = el.querySelector('.gd');
  if (!detail) return;
  detail.addEventListener('click', async (e) => {
    const t = byId(detail.dataset.id);
    if (!t) return;
    const tg = e.target.closest('[data-toggle]');
    if (tg) {
      const k = tg.dataset.toggle;
      ui.toggled.has(k) ? ui.toggled.delete(k) : ui.toggled.add(k);
      return draw(el);
    }
    const eye = e.target.closest('button[data-ovk]');
    if (eye) {
      const k = eye.dataset.ovk;
      t.ov = { ...t.ov, [k]: !t.ov[k] };
      draw(el); // affichage immédiat, puis enregistrement
      return act(el, () => api.saveTodo(raw(t)));
    }
    const add = e.target.closest('[data-addgoal]');
    if (add) {
      return act(el, async () => {
        const saved = await api.saveTodo({ type: 'goal', ref: add.dataset.addgoal, label: add.dataset.name, target: 1 });
        ui.sel = saved.id;
      }, `« ${add.dataset.name} » ajouté comme objectif.`);
    }
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const list = data.todos;
    const i = list.indexOf(t);
    const a = b.dataset.act;
    if (a === 'del') {
      if (!confirm(tr(`Supprimer l'objectif « ${t.name} » ?`))) return;
      return act(el, () => api.deleteTodo(t.id));
    }
    if (a === 'toggle') return act(el, () => api.saveTodo({ ...raw(t), manualDone: !t.manualDone }));
    if (a === 'focus') return act(el, () => api.overlayConfig({ focus: t.id }), 'Objectif suivi sur l\'overlay.');
    if (a === 'edit') {
      const v = prompt(tr(`Nouvel objectif pour « ${t.name} » :`), t.target);
      if (v == null) return;
      if (!(+v > 0)) return toast('Quantité invalide.', 'bad');
      return act(el, () => api.saveTodo({ ...raw(t), target: +v }));
    }
    const j = a === 'up' ? i - 1 : i + 1;
    if (j < 0 || j >= list.length) return;
    const ids = list.map((x) => x.id);
    [ids[i], ids[j]] = [ids[j], ids[i]];
    return act(el, () => api.reorderTodos(ids));
  });
  detail.addEventListener('change', (e) => {
    const box = e.target.closest('input[data-ovk]');
    const t = byId(detail.dataset.id);
    if (!box || !t) return;
    t.ov = { ...t.ov, [box.dataset.ovk]: box.checked };
    draw(el);
    act(el, () => api.saveTodo(raw(t)));
  });
}

export function render(el, args = []) {
  if (args[0]) ui.sel = args[0];
  draw(el);
  load(el);
}
