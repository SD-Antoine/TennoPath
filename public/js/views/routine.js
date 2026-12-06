// Onglet « Routine » de la page Missions : activités à refaire chaque jour ou chaque semaine.
// Activités du jeu (sortie, chasse à l'Archonte, Nightwave… suivies toutes seules quand
// l'inventaire ou l'état du monde le permettent), missions de la carte (comptées d'après le journal
// du jeu) et objectifs libres (comptés à la main). Le panneau d'overlay « Routine » montre ce qui
// reste à faire et se masque une fois tout terminé.
import { api } from '../api.js';
import { S } from '../state.js';
import { esc, fmt, compact, countdown, toast, attachSearch, norm, ago } from '../ui.js';
import { planetFR, missionFR } from '../engine/constants.js';
import { mtName, bossName, nodeOf } from '../engine/worldnames.js';
import { worldState, worldStateLast } from '../worldstate.js';

let data = null; // réponse de /api/routine : { items, stored, activities, reset, doneCount, inventoryAt }
let root = null;
let timer = null;
const ui = { kind: 'activity', node: null };

async function load() {
  try {
    data = await api.routine();
  } catch (e) {
    toast(e.message, 'bad');
  }
  draw();
}

export function render(el) {
  root = el;
  if (data) draw();
  else el.innerHTML = '<div class="card muted">Chargement…</div>';
  load();
  worldState().then(() => root === el && draw()).catch(() => {});
  // Comptes à rebours et missions terminées : mis à jour chaque minute tant que l'onglet est affiché.
  clearInterval(timer);
  timer = setInterval(() => {
    if (root?.isConnected) load();
    else clearInterval(timer);
  }, 60000);
}

const save = (items) => api.saveRoutine(items).then((r) => {
  data = r;
  draw();
}).catch((e) => toast(e.message, 'bad'));

function nodeTitle(id) {
  const n = nodeOf(id);
  return n ? `${esc(n.name)} <small class="muted">${esc(planetFR(n.planet))}</small>` : esc(id);
}

// Ligne de détail : missions de la sortie ou de la chasse du moment, nœud, mode de suivi.
function subLine(x) {
  const ws = worldStateLast();
  const missions = (s) => (s?.missions || []).map((m) => {
    const n = nodeOf(m.node);
    return `${esc(n ? n.name : m.node)} (${esc(mtName(m.type, n))})`;
  }).join(', ');
  if (x.kind === 'activity') {
    if (x.ref === 'sortie' && ws?.sortie) return `${esc(bossName(ws.sortie.boss))} : ${missions(ws.sortie)}`;
    if (x.ref === 'archon' && ws?.archon) return `${esc(bossName(ws.archon.boss))} : ${missions(ws.archon)}`;
    if (x.ref === 'nightwave') return 'Défis du jour et de la semaine en cours';
    if (x.amount) return x.unknown ? '' : `Reste à gagner aujourd'hui : ${fmt(Math.max(0, x.times - x.done))}`;
    if (!x.auto) return 'À compter vous-même';
    return '';
  }
  if (x.kind === 'node') {
    const n = nodeOf(x.ref);
    return `${n ? esc(missionFR(n.type)) + ' · ' : ''}comptée quand vous la réussissez (application ouverte)`;
  }
  return 'À compter vous-même';
}

function editHtml(x) {
  if (x.kind === 'activity') return '';
  const st = data.stored.find((s) => s.id === x.id) || {};
  return `<label class="rt-edit"><input type="number" min="1" max="99" value="${st.times ?? x.times}" data-times> fois par
    <select data-period><option value="day" ${x.period === 'day' ? 'selected' : ''}>jour</option><option value="week" ${x.period === 'week' ? 'selected' : ''}>semaine</option></select></label>`;
}

function itemRow(x) {
  const frac = x.times ? Math.min(1, x.done / x.times) : 0;
  const title = x.kind === 'node' ? nodeTitle(x.ref) : esc(x.label);
  const count = x.unknown ? '?' : x.amount ? `${compact(x.done)} / ${compact(x.times)}` : `${x.done} / ${x.times}`;
  const own = x.resetAt && data.reset && x.resetAt !== data.reset[x.period] ? `<small class="muted">renouvelée dans ${countdown(x.resetAt)}</small>` : '';
  const sub = subLine(x);
  return `<div class="rt-item ${x.complete ? 'done' : ''}" data-id="${esc(x.id)}">
    <div class="rt-main">
      <div class="rt-title">${x.complete ? '<span class="good">✓</span> ' : ''}${title}${x.auto ? ' <span class="chip">suivi auto</span>' : ''}</div>
      ${sub ? `<div class="rt-sub">${sub}</div>` : ''}
      ${x.unknown ? '<div class="rt-sub">Synchronisez l\'inventaire pour le suivi automatique.</div>' : ''}
      <div class="progress ${x.complete ? 'done' : ''}"><span style="width:${frac * 100}%"></span></div>
      ${editHtml(x)}
    </div>
    <div class="rt-count"><strong>${count}</strong>${own}</div>
    <div class="rt-btns">
      ${x.amount ? '' : '<button class="small ghost" data-adj="-1" title="Retirer 1">−</button><button class="small" data-adj="1" title="Ajouter 1">+</button>'}
      <button class="small ghost" data-del title="Retirer de la routine">×</button>
    </div>
  </div>`;
}

function section(title, list, resetAt, when) {
  const done = list.filter((x) => x.complete).length;
  return `<div class="card">
    <div class="row" style="justify-content:space-between;align-items:baseline"><h2 style="margin:0">${title}</h2>
      <small class="muted">${list.length ? `${done} / ${list.length} · ` : ''}remise à zéro dans ${countdown(resetAt)} (${when})</small></div>
    <div class="rt-list">${list.length ? list.map(itemRow).join('') : '<p class="muted">Rien pour cette période.</p>'}</div>
  </div>`;
}

function addForm() {
  const used = new Set(data.stored.filter((s) => s.kind === 'activity').map((s) => s.ref));
  const acts = Object.entries(data.activities || {}).filter(([k]) => !used.has(k));
  const per = (a) => (a.period === 'day' ? 'par jour' : 'par semaine');
  return `<h2>Ajouter à la routine</h2>
    <div class="rt-add">
      <select id="rt-kind">
        <option value="activity" ${ui.kind === 'activity' ? 'selected' : ''}>Activité du jeu</option>
        <option value="node" ${ui.kind === 'node' ? 'selected' : ''}>Mission de la carte</option>
        <option value="custom" ${ui.kind === 'custom' ? 'selected' : ''}>Objectif libre</option>
      </select>
      ${ui.kind === 'activity' ? (acts.length
        ? `<select id="rt-act">${acts.map(([k, a]) => `<option value="${k}">${esc(a.label)} · ${a.amount ? 'plafond du jour' : (a.times ? a.times + ' ' : '') + per(a)}${a.auto ? ' · suivi auto' : ''}</option>`).join('')}</select>`
        : '<span class="muted">Toutes les activités connues sont déjà dans la routine.</span>') : ''}
      ${ui.kind === 'node' ? `<input id="rt-node" placeholder="Nœud ou planète (ex. Hydron, Helene)" value="${ui.node ? esc(nodeOf(ui.node)?.name || '') : ''}">` : ''}
      ${ui.kind === 'custom' ? '<input id="rt-label" maxlength="60" placeholder="ex. Fissures Steel Path">' : ''}
      ${ui.kind !== 'activity' ? `<label class="rt-edit"><input type="number" id="rt-times" min="1" max="99" value="1"> fois par
        <select id="rt-period"><option value="day">jour</option><option value="week">semaine</option></select></label>` : ''}
      <button class="primary" id="rt-add" ${ui.kind === 'activity' && !acts.length ? 'disabled' : ''}>Ajouter</button>
    </div>
    <p class="muted" style="margin-top:8px"><small>Astuce : le bouton « Ajouter à la routine » de l'onglet Index ajoute directement le nœud sélectionné.</small></p>`;
}

function draw() {
  if (!root?.isConnected || !data) return;
  const items = data.items || [];
  const reset = data.reset || {};
  root.innerHTML = `
    <div class="rt-grid">
      ${section("Aujourd'hui", items.filter((x) => x.period === 'day'), reset.day, '0 h UTC')}
      ${section('Cette semaine', items.filter((x) => x.period === 'week'), reset.week, 'lundi 0 h UTC')}
    </div>
    <div class="card" style="margin-bottom:14px">${addForm()}</div>
    <p class="muted"><small>Suivi automatique d'après l'inventaire (${data.inventoryAt ? 'synchronisé ' + ago(data.inventoryAt) : 'non synchronisé'}) et l'état du monde du jeu : missions de la sortie et de la chasse à l'Archonte, défis de Nightwave, chasse au trésor de Maroo, mission de Clem, plafonds de réputation et de focus. Les missions de la carte sont comptées quand vous les réussissez pendant que l'application tourne. Le compteur manuel (+ / −) corrige ce qui n'a pas été vu.</small></p>`;
  bind();
}

function bind() {
  root.querySelectorAll('.rt-item').forEach((row) => {
    const id = row.dataset.id;
    row.querySelectorAll('[data-adj]').forEach((b) => b.addEventListener('click', () => {
      api.adjustRoutine(id, +b.dataset.adj).then((r) => {
        data = r;
        draw();
      }).catch((e) => toast(e.message, 'bad'));
    }));
    row.querySelector('[data-del]')?.addEventListener('click', () => save(data.stored.filter((s) => s.id !== id)));
    const times = row.querySelector('[data-times]');
    const period = row.querySelector('[data-period]');
    const update = () => save(data.stored.map((s) => (s.id === id ? { ...s, times: Math.max(1, Math.min(99, +times.value || 1)), period: period.value } : s)));
    times?.addEventListener('change', update);
    period?.addEventListener('change', update);
  });
  root.querySelector('#rt-kind')?.addEventListener('change', (e) => {
    ui.kind = e.target.value;
    ui.node = null;
    draw();
  });
  const nodeIn = root.querySelector('#rt-node');
  if (nodeIn) {
    attachSearch(nodeIn, {
      source: (q) => {
        const n = norm(q);
        if (n.length < 2) return [];
        return S.bundle.nodes.filter((x) => norm(x.name + ' ' + (x.en || '') + ' ' + planetFR(x.planet)).includes(n)).slice(0, 20);
      },
      render: (x) => `${esc(x.name)} <small class="muted">${esc(planetFR(x.planet))} · ${esc(missionFR(x.type))}</small>`,
      onPick: (x) => {
        ui.node = x.id;
        nodeIn.value = x.name;
      },
    });
  }
  root.querySelector('#rt-add')?.addEventListener('click', () => {
    const times = +(root.querySelector('#rt-times')?.value || 1);
    const period = root.querySelector('#rt-period')?.value || 'day';
    let item = null;
    if (ui.kind === 'activity') item = { kind: 'activity', ref: root.querySelector('#rt-act')?.value };
    else if (ui.kind === 'node') {
      if (!ui.node) return toast('Choisissez un nœud dans la liste.', 'bad');
      if (data.stored.some((s) => s.kind === 'node' && s.ref === ui.node)) return toast('Ce nœud est déjà dans votre routine.');
      item = { kind: 'node', ref: ui.node, times, period };
    } else {
      const label = root.querySelector('#rt-label')?.value.trim();
      if (!label) return toast("Donnez un nom à l'objectif.", 'bad');
      item = { kind: 'custom', ref: '', label, times, period };
    }
    if (!item.ref && item.kind === 'activity') return;
    ui.node = null;
    save([...data.stored, item]);
  });
}
