// Onglet « Index » de la page Missions : nœuds de la carte, récompenses (par rotation), ressources,
// niveau et ennemis, butin estimé avec les bonus réellement actifs en jeu, et recherche des sources
// d'un objet (liens « où farmer » de la liste à faire : #/missions/trouver/<nom anglais>).
import { api } from '../api.js';
import { S, labelOf } from '../state.js';
import { esc, fmt, pct, thumb, norm, compact, seconds, duration, attachSearch, countdown, toast, ago } from '../ui.js';
import { FACTIONS, missionFR, planetFR, PLANETS } from '../engine/constants.js';
import { bestLoadout, powerFactor, frameSuggestions, missionTime, isEndless } from '../recommend.js';
import { lootBoosts, resourceRate, missionCredits, RES_FACTION } from '../engine/loot.js';
import { worldState, worldStateLast } from '../worldstate.js';

const f = { q: '', planet: '', type: '', faction: '', lmin: '', lmax: '', reward: '', resource: '', status: '', endless: false, sp: false };
let selected = null;
let root = null;
// Recherche d'un objet : { en, label, res (ressource de planète), data (sources), error }
let find = null;

function startFind(en) {
  const res = S.idx.planetRes.get(String(en || '').toLowerCase());
  Object.assign(f, { q: '', planet: '', type: '', faction: '', lmin: '', lmax: '', status: '', endless: false, reward: '', resource: '' });
  if (res) f.resource = res.en;
  else f.reward = labelOf(en);
  find = { en, label: labelOf(en), res: !!res, data: null, error: null };
  api.drops(en)
    .then((d) => find?.en === en && (find.data = d))
    .catch((e) => find?.en === en && (find.error = e.message))
    .finally(() => drawFind());
}

function drawFind() {
  const box = root?.isConnected ? root.querySelector('#m-find') : null;
  if (!box) return;
  if (!find) {
    box.innerHTML = '';
    return;
  }
  const d = find.data;
  const relics = [...(d?.relics || [])].sort((a, b) => Number(a.vaulted) - Number(b.vaulted) || (b.intact || 0) - (a.intact || 0));
  const bounties = (d?.direct || []).filter((x) => x.kind === 'bounty');
  const others = (d?.direct || []).filter((x) => !['mission', 'relic', 'bounty'].includes(x.kind));
  const nodes = filtered().length;
  const row = (o) => `<tr><td>${esc(o.label)}</td><td class="num">${fmt(o.chance, 2)} %${o.qty > 1 ? ' ×' + fmt(o.qty) : ''}</td></tr>`;
  box.innerHTML = `<div class="card" style="margin-bottom:14px">
    <div class="row" style="justify-content:space-between"><h2 style="margin:0">Où trouver « ${esc(find.label)} »</h2><button class="small ghost" id="find-clear">Effacer la recherche</button></div>
    <p class="muted" style="margin-top:4px"><small>${find.res ? 'Ressource ramassée pendant les missions' : 'Récompense de fin de mission'} : ${nodes ? `${fmt(nodes)} nœud(s) dans le tableau ci-dessous.` : 'aucun nœud de la carte.'}</small></p>
    ${!d && !find.error ? '<small class="muted">Recherche des autres sources…</small>' : ''}
    ${find.error ? `<div class="notice bad">${esc(find.error)}</div>` : ''}
    ${relics.length ? `<h3>Reliques</h3><div class="tag-list">${relics.slice(0, 30).map((r) => `<span class="chip ${r.vaulted ? '' : 'accent'}">${esc(r.relicL || r.relic)} · ${fmt(r.intact, 2)} %${r.vaulted ? ' · au coffre' : ''}</span>`).join('')}</div>` : ''}
    ${bounties.length ? `<h3>Primes</h3><table><tbody>${bounties.slice(0, 20).map(row).join('')}</tbody></table>` : ''}
    ${others.length ? `<h3>Autres sources</h3><table><tbody>${others.slice(0, 30).map(row).join('')}</tbody></table>` : ''}
    ${d && !nodes && !relics.length && !bounties.length && !others.length ? '<p class="muted">Aucune source dans les tables de drop officielles : objet du marché, de quête, de syndicat ou d\'événement.</p>' : ''}
  </div>`;
  box.querySelector('#find-clear').addEventListener('click', () => {
    find = null;
    f.reward = '';
    f.resource = '';
    if (location.hash.startsWith('#/missions/trouver')) location.hash = '#/missions';
    else render(root, []);
  });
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

function rewardItems(n) {
  return Object.values(n.rewards || {}).flat();
}

function filtered() {
  const q = norm(f.q);
  const rq = norm(f.reward);
  return S.bundle.nodes.filter((n) => {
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

function rewardSummary(n, rq) {
  const items = rewardItems(n);
  if (!items.length) return '<small class="muted">—</small>';
  const hit = rq ? items.filter((r) => (norm(r.item).includes(rq) || norm(r.l).includes(rq))) : [];
  const show = (hit.length ? hit : [...items].sort((a, b) => a.chance - b.chance)).slice(0, 3);
  return show.map((r) => `<span class="chip ${hit.length ? 'accent' : ''}">${esc(r.l || r.item)} ${fmt(r.chance, 1)} %</span>`).join(' ') + (items.length > 3 && !hit.length ? ` <small class="muted">+${items.length - 3}</small>` : '');
}

export function render(el, params = []) {
  root = el;
  if (params[0] === 'trouver') {
    if (params[1]) startFind(params[1]);
  } else if (params[0]) selected = params[0];
  const types = [...new Set(S.bundle.nodes.map((n) => n.type))].sort((a, b) => missionFR(a).localeCompare(missionFR(b)));
  const planets = PLANETS.filter((p) => S.bundle.nodes.some((n) => n.planet === p));
  const resources = [...new Set(S.bundle.nodes.flatMap((n) => n.resources))].sort((a, b) => labelOf(a).localeCompare(labelOf(b), 'fr'));
  const hasMissions = S.player.missions.size > 0;
  el.innerHTML = `
    <div id="m-find"></div>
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
        ${hasMissions ? `<label class="f">Progression<select data-f="status"><option value="">Toutes</option><option value="todo" ${f.status === 'todo' ? 'selected' : ''}>Non terminées</option><option value="done" ${f.status === 'done' ? 'selected' : ''}>Terminées</option><option value="sptodo" ${f.status === 'sptodo' ? 'selected' : ''}>Steel Path à faire</option></select></label>` : ''}
        <label class="chk"><input type="checkbox" data-f="endless" ${f.endless ? 'checked' : ''}> Missions infinies</label>
        <label class="chk"><input type="checkbox" data-f="sp" ${f.sp ? 'checked' : ''}> Niveaux Steel Path (+100)</label>
      </div>
    </div>
    <div class="split">
      <div><div class="row" style="margin-bottom:6px"><small id="m-count" class="muted"></small></div>
        <div class="table-wrap"><table class="m-index"><thead><tr><th>Nœud</th><th>Type</th><th>Ennemis</th><th class="num">Niveau</th><th>Récompenses</th><th>Ressources</th>${hasMissions ? '<th>État</th>' : ''}</tr></thead><tbody id="m-body"></tbody></table></div>
      </div>
      <div id="m-detail" class="sticky"></div>
    </div>`;

  const draw = () => {
    const list = filtered();
    const rq = norm(f.reward);
    el.querySelector('#m-count').textContent = `${list.length} nœud(s)`;
    el.querySelector('#m-body').innerHTML = list.slice(0, 500).map((n) => {
      const lv = nodeLevels(n);
      const m = S.player.missions.get(n.id);
      return `<tr class="clickable" data-id="${esc(n.id)}" style="${selected === n.id ? 'background:var(--accent-soft)' : ''}">
        <td><strong>${esc(n.name)}</strong><br><small class="muted">${esc(planetFR(n.planet))}</small></td>
        <td>${esc(missionFR(n.type))}</td>
        <td>${esc(FACTIONS[n.faction]?.name || n.enemy || '—')}</td>
        <td class="num">${lv ? `${lv[0]}–${lv[1]}` : '—'}</td>
        <td>${rewardSummary(n, rq)}</td>
        <td><div class="tag-list">${n.resources.slice(0, 4).map((r) => `<span class="chip ${f.resource === r ? 'accent' : ''}">${esc(labelOf(r))}</span>`).join('')}</div></td>
        ${hasMissions ? `<td>${m?.sp ? '<span class="chip good">✓ SP</span>' : m?.c > 0 ? '<span class="chip good">✓</span>' : '<span class="chip">à faire</span>'}</td>` : ''}
      </tr>`;
    }).join('');
    drawDetail(el.querySelector('#m-detail'));
    drawBoosts();
  };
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
  el.querySelector('#m-body').addEventListener('click', (e) => {
    const tr = e.target.closest('[data-id]');
    if (!tr) return;
    selected = tr.dataset.id;
    draw();
  });
  draw();
  drawFind();
  // Boosters d'événement : état du monde public (le reste vient de l'inventaire).
  worldState().then(() => root === el && draw()).catch(() => {});
}

function drawDetail(box) {
  const n = selected ? S.idx.nodes[selected] : null;
  if (!n) {
    box.innerHTML = '<div class="card"><p class="muted">Sélectionnez un nœud pour voir le détail des récompenses et l\'équipement conseillé.</p></div>';
    return;
  }
  const lv = nodeLevels(n);
  const m = S.player.missions.get(n.id);
  const t = missionTime(n.type);
  const rot = n.rewards ? Object.entries(n.rewards) : [];
  box.innerHTML = `<div class="card stack">
    <div><h2 style="margin:0">${esc(n.name)} <small class="muted">${esc(planetFR(n.planet))}</small></h2>
      <div class="tag-list" style="margin-top:6px"><span class="chip accent">${esc(missionFR(n.type))}</span><span class="chip">${esc(FACTIONS[n.faction]?.name || n.enemy || '—')}</span>
      <span class="chip">Niveau ${lv ? lv.join('–') : '—'}</span>${n.mr ? `<span class="chip">MR ${n.mr}</span>` : ''}
      ${m ? `<span class="chip good">Terminé ${fmt(m.c)}×${m.sp ? ' · SP ✓' : ''}</span>` : ''}</div>
      <div class="row" style="margin-top:8px"><button class="small" id="add-routine">Ajouter à la routine</button></div></div>
    <div><h3>Récompenses de fin de mission</h3>
      ${rot.length ? rot.map(([k, list]) => `<p style="margin:6px 0 2px"><strong>${k === '—' ? 'Fin de mission' : 'Rotation ' + k}</strong> <small class="muted">${isEndless(n.type) && k !== '—' ? '≈ toutes les ' + duration(t) + ' (cycle A-A-B-C)' : ''}</small></p>
        <table><tbody>${list.sort((a, b) => b.chance - a.chance).map((r) => `<tr><td>${esc(r.l || r.item)}</td><td class="num">${fmt(r.chance, 2)} %</td><td><a class="btn small ghost" href="#/missions/trouver/${encodeURIComponent(r.item)}" title="Toutes les sources de cet objet">Sources</a></td></tr>`).join('')}</tbody></table>`).join('') : '<p class="muted">Pas de table de récompenses connue pour ce nœud.</p>'}
    </div>
    <div><h3>Ressources trouvables pendant la mission</h3>
      <div class="tag-list">${n.resources.length ? n.resources.map((r) => `<a class="chip" href="#/missions/trouver/${encodeURIComponent(r)}" title="Nœuds où trouver cette ressource">${esc(labelOf(r))}</a>`).join('') : '<small class="muted">—</small>'}</div></div>
    ${lootHtml(n)}
    <div><h3>Équipement conseillé</h3><div id="loadout"><button id="calc-load" class="small primary">Calculer avec mon équipement</button></div></div>
  </div>`;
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
