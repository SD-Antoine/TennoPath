// Blocs du tableau de bord (la bannière, fixe, et l'arsenal sont dans dashboard.js) : titre,
// description, taille par défaut, options et affichage de chaque bloc. Les données communes
// (routine, liste à faire, état du monde, reliques, suivi en direct) sont lues une fois puis
// partagées entre les blocs.
import { S, prettify } from '../state.js';
import { api } from '../api.js';
import { esc, fmt, pct, compact, thumb, countdown, ago } from '../ui.js';
import { worldState } from '../worldstate.js';
import { lootBoosts } from '../engine/loot.js';
import { itemName, nodeOf, bossName } from '../engine/worldnames.js';
import { planetFR } from '../engine/constants.js';
import { teshinWeeks, RELAYS } from './shops.js';
import { equipment, planets, STAR_PLANETS } from './profil.js';
import { progOf, subOf } from './todo.js';

// --- Données partagées ------------------------------------------------------------------------
// every : âge maximal avant une nouvelle lecture (0 : lue une fois, puis tenue à jour par le suivi en direct).
export const SRC = {
  routine: { load: () => api.routine(), every: 60000 },
  todos: { load: () => api.todos(), every: 120000 },
  relics: { load: () => api.relics(), every: 60000 },
  live: { load: () => api.live(), every: 0 },
  ws: { load: () => worldState(), every: 300000 },
};
for (const s of Object.values(SRC)) Object.assign(s, { data: null, at: 0, error: null, pending: null });

// Lit les données absentes ou trop anciennes ; done(nom) quand chacune arrive (ou échoue).
export function ensure(names, done, force = false) {
  for (const k of new Set(names)) {
    const s = SRC[k];
    if (!s || s.pending) continue;
    if (!force && s.data && (!s.every || Date.now() - s.at < s.every)) continue;
    s.pending = s.load()
      .then((d) => {
        s.data = d;
        s.at = Date.now();
        s.error = null;
      })
      .catch((e) => {
        s.error = e.message;
      })
      .finally(() => {
        s.pending = null;
        done(k);
      });
  }
}

// --- Petits éléments communs ------------------------------------------------------------------
const loading = (k) => `<p class="muted">${SRC[k].error ? 'Indisponible : ' + esc(SRC[k].error) : 'Chargement…'}</p>`;
export const head = (title, href = '', label = '') => `<div class="dw-head"><h2>${esc(title)}</h2>${href ? `<a class="dw-link" href="${href}">${esc(label)}<span aria-hidden="true"> ›</span></a>` : ''}</div>`;
const bar = (f, ok = f >= 1) => `<div class="progress ${ok ? 'done' : ''}"><span style="width:${Math.max(0, Math.min(1, f || 0)) * 100}%"></span></div>`;
const words = (s) => String(s || '').replace(/([a-z])([A-Z])/g, '$1 $2');
const li = (main, val, cls = '') => `<li class="${cls}"><span class="dw-li-main">${main}</span><span class="dw-li-val">${val}</span></li>`;
const kpi = (v, l, sub) => `<div class="dw-kpi"><span class="v">${v}</span><span class="l">${esc(l)}</span>${sub ? `<small class="muted">${esc(sub)}</small>` : ''}</div>`;
const clock = (sec) => {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h} h ${String(m).padStart(2, '0')}` : `${m} min ${String(s % 60).padStart(2, '0')} s`;
};

// --- Routine du jour et de la semaine ---------------------------------------------------------
function routineRow(x, d, now) {
  const ws = SRC.ws.data;
  const name = x.kind === 'node' ? nodeOf(x.ref)?.name || x.ref : x.label;
  const fight = x.kind === 'activity' ? (x.ref === 'sortie' ? ws?.sortie : x.ref === 'archon' ? ws?.archon : null) : null;
  const left = Math.max(0, (x.times || 0) - (x.done || 0));
  const val = x.complete
    ? '<span class="good">✓ Terminé</span>'
    : x.unknown
      ? '<span class="muted" title="Synchronisez l\'inventaire pour le suivi automatique">?</span>'
      : x.amount
        ? `reste ${compact(left)}`
        : x.times > 1
          ? `reste ${left} / ${x.times}`
          : 'à faire';
  // Activité renouvelée à son propre rythme (sortie, défis de Nightwave…) : son compte à rebours.
  const own = !x.complete && x.resetAt && d.reset && x.resetAt !== d.reset[x.period] ? `<small class="muted">renouvelée dans ${countdown(x.resetAt, now)}</small>` : '';
  return li(`<span>${esc(name)}</span>${fight?.boss ? `<small class="muted">${esc(bossName(fight.boss))}</small>` : ''}`, val + own, x.complete ? 'done' : '');
}

function routineHtml(o, now) {
  const top = head('Routine du jour et de la semaine', '#/missions/routine', 'Gérer');
  const d = SRC.routine.data;
  if (!d) return top + loading('routine');
  const reset = d.reset || {};
  const part = (period, title) => {
    if (!o[period]) return '';
    const all = (d.items || []).filter((x) => x.period === period);
    const done = all.filter((x) => x.complete).length;
    const list = o.done ? all : all.filter((x) => !x.complete);
    return `<div class="dw-sub"><h3>${title}</h3><small class="muted">${all.length ? `${done} / ${all.length} · ` : ''}remise à zéro dans ${countdown(reset[period], now)}</small></div>
      ${list.length ? `<ul class="dw-list dw-rows">${list.map((x) => routineRow(x, d, now)).join('')}</ul>` : `<p class="muted dw-empty">${all.length ? 'Tout est fait pour cette période.' : 'Rien de prévu pour cette période.'}</p>`}`;
  };
  const body = part('day', "Aujourd'hui") + part('week', 'Cette semaine');
  return top + (body || '<p class="muted">Aucune période choisie : cochez « Aujourd\'hui » ou « Cette semaine » dans les options du bloc.</p>');
}

// --- Boutiques ----------------------------------------------------------------------------------
function shopsHtml(o, now) {
  const top = head('Boutiques', '#/boutiques', 'Détails');
  const ws = SRC.ws.data;
  if (!ws) return top + loading('ws');
  const rows = [];
  const row = (name, detail, val) => li(`<strong>${name}</strong>${detail ? `<small class="muted">${detail}</small>` : ''}`, val);
  if (o.baro) {
    const b = ws.baro;
    const here = b && b.start <= now && b.end > now;
    rows.push(row("Baro Ki'Teer", b ? (here ? esc(RELAYS[b.node] || words(b.node)) : 'absent') : 'visite inconnue',
      b ? (here ? `<span class="good">présent</span> · repart dans ${countdown(b.end, now)}` : `arrive dans ${countdown(b.start, now)}`) : '—'));
  }
  if (o.varzia && ws.varzia) {
    const sched = (ws.varzia.schedule || []).filter((s) => s.end && s.end > now).sort((a, b) => a.end - b.end);
    const cur = sched[0] || { end: ws.varzia.end };
    rows.push(row('Varzia', cur.featured ? 'en vedette : ' + esc(itemName(cur.featured)) : 'Résurgence Prime', cur.end ? `rotation finie dans ${countdown(cur.end, now)}` : '—'));
  }
  if (o.darvo) {
    const d = ws.darvo;
    const on = d && (!d.end || d.end > now);
    rows.push(row('Darvo', on ? `${esc(itemName(d.uid))} · ${fmt(d.price)} pl (−${fmt(d.discount)} %)` : "pas d'offre en cours", on && d.end ? `se termine dans ${countdown(d.end, now)}` : '—'));
  }
  if (o.teshin) {
    const [cur, next] = teshinWeeks(now);
    rows.push(row('Teshin', `${esc(cur.name)} · ${fmt(cur.cost)} Essences d'Acier · ensuite : ${esc(next.name)}`, `change dans ${countdown(cur.to, now)}`));
  }
  if (o.circuit && ws.circuit) {
    const frames = ws.circuit.choices?.EXC_NORMAL || [];
    rows.push(row('Circuit de Duviri', frames.map((x) => esc(words(x))).join(', ') || '—', ws.circuit.end ? `change dans ${countdown(ws.circuit.end, now)}` : '—'));
  }
  return top + (rows.length ? `<ul class="dw-list dw-rows">${rows.join('')}</ul>` : '<p class="muted">Aucune boutique choisie dans les options du bloc.</p>');
}

// --- Liste à faire ----------------------------------------------------------------------------
function todoHtml(o) {
  const top = head('À faire', '#/missions/a-faire', 'Ma liste');
  const d = SRC.todos.data;
  if (!d) return top + loading('todos');
  const all = d.todos || [];
  const list = o.hideDone ? all.filter((t) => !t.done) : all;
  const shown = list.slice(0, o.count);
  if (!shown.length) return top + `<p class="muted">${all.length ? 'Tout est terminé.' : 'Liste vide : ajoutez des objectifs dans Missions › À faire.'}</p>`;
  return top + `<ul class="dw-list dw-todo">${shown.map((t) => {
    const p = progOf(t);
    return `<li class="${t.done ? 'done' : ''}">${thumb(t.img, 'xs')}<span class="dw-li-main"><span>${esc(t.name || '—')}</span><small class="muted">${esc(subOf(t))}</small>${p == null ? '' : bar(p, t.done)}</span><span class="dw-li-val">${p == null ? '' : Math.round(p * 100) + ' %'}</span></li>`;
  }).join('')}</ul>${list.length > shown.length ? `<p class="muted dw-more"><small>et ${list.length - shown.length} de plus</small></p>` : ''}`;
}

// --- Bonus de butin ---------------------------------------------------------------------------
function boostsHtml() {
  const b = lootBoosts(SRC.ws.data, {});
  const inv = S.inventoryRaw;
  return head('Bonus de butin actifs', '#/missions', 'Simulation')
    + (b.list.length
      ? `<div class="tag-list">${b.list.map((x) => `<span class="chip ${x.loot ? 'accent' : ''}">${esc(x.name)}${x.fx ? ` · ${esc(x.fx)}` : ''}${x.end ? ` · ${countdown(x.end)}` : ''}</span>`).join('')}</div>`
      : '<p class="muted">Aucun booster, bénédiction, événement, warframe de butin ni mod Retriever actif.</p>')
    + `<p class="muted dw-foot"><small>${inv ? `Inventaire synchronisé ${esc(ago(inv.importedAt))}` : "Synchronisez l'inventaire pour voir vos boosters"}</small></p>`;
}

// --- Statistiques du profil -------------------------------------------------------------------
const nameOf = (uid) => S.bundle.items[uid]?.n || prettify(uid);
function weaponsHtml(o) {
  const rows = [...(S.player.stats?.Weapons || [])].sort((a, b) => (b.kills || 0) - (a.kills || 0)).slice(0, o.count);
  return head('Armes les plus utilisées') + (rows.length ? `<div class="table-wrap"><table><thead><tr><th>Arme</th><th class="num">Élim.</th>${o.detail ? '<th class="num dw-wide">Tirs à la tête</th><th class="num dw-wide">Précision</th>' : ''}</tr></thead><tbody>
    ${rows.map((w) => `<tr><td><div class="name-cell">${thumb(S.bundle.items[w.type]?.i)}${esc(nameOf(w.type))}</div></td><td class="num">${fmt(w.kills)}</td>${o.detail ? `<td class="num dw-wide">${fmt(w.headshots)}</td><td class="num dw-wide">${w.fired ? pct(Math.min(1, (w.hits || 0) / w.fired)) : '—'}</td>` : ''}</tr>`).join('')}
  </tbody></table></div>` : '<p class="muted">—</p>');
}
function abilitiesHtml(o) {
  const rows = [...(S.player.stats?.Abilities || [])].sort((a, b) => (b.used || 0) - (a.used || 0)).slice(0, o.count);
  return head('Pouvoirs les plus utilisés') + (rows.length ? `<table><tbody>${rows.map((a) => `<tr><td>${esc(S.bundle.abilityNames?.[a.type] || prettify(a.type).replace(/Ability$/, ''))}</td><td class="num">${fmt(a.used)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">—</p>');
}
function enemiesHtml(o) {
  const rows = [...(S.player.stats?.Enemies || [])].sort((a, b) => (b.kills || 0) - (a.kills || 0)).slice(0, o.count);
  return head('Ennemis les plus éliminés') + (rows.length ? `<table><tbody>${rows.map((e) => `<tr><td>${esc(S.bundle.enemyNames?.[e.type] || prettify(e.type).replace(/Avatar$/, ''))}</td><td class="num">${fmt(e.kills)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">—</p>');
}

// --- Complétion -------------------------------------------------------------------------------
function completionHtml(o) {
  const p = S.player;
  const pl = p.missions?.size ? planets() : null;
  const kpis = [];
  if (o.equip) {
    const eq = equipment();
    kpis.push(kpi(pct(eq.all.total ? eq.all.mastered / eq.all.total : 0), 'Équipements maîtrisés', `${fmt(eq.all.mastered)}/${fmt(eq.all.total)}`));
  }
  if (o.star) kpis.push(kpi(pl ? pct(pl.all.done / pl.all.total) : '—', 'Carte stellaire', pl ? `${pl.all.done}/${pl.all.total} nœuds` : 'compte non lié'));
  if (o.sp) kpis.push(kpi(pl ? pct(pl.all.sp / pl.all.total) : '—', 'Steel Path', pl ? `${pl.all.sp}/${pl.all.total} nœuds` : 'compte non lié'));
  const per = o.planets && pl
    ? `<table class="dw-planets"><tbody>${STAR_PLANETS.filter((x) => pl.per[x]).map((x) => {
      const e = pl.per[x];
      return `<tr><td>${esc(planetFR(x))}</td><td class="num">${e.done}/${e.total}</td><td class="bar-cell">${bar(e.done / e.total)}</td></tr>`;
    }).join('')}</tbody></table>`
    : '';
  return head('Complétion', '#/completion', 'Détails') + (kpis.length ? `<div class="dw-kpis">${kpis.join('')}</div>` : '') + per
    + (!kpis.length && !per ? '<p class="muted">Rien de choisi dans les options du bloc.</p>' : '');
}

// --- Reliques ---------------------------------------------------------------------------------
function relicsHtml(o) {
  const top = head('Dernières reliques', '#/reliques', 'Historique');
  const d = SRC.relics.data;
  if (!d) return top + loading('relics');
  const rounds = (d.history || []).filter((r) => r.picked || r.own).slice(0, o.count);
  if (!rounds.length) return top + '<p class="muted">Aucune relique ouverte enregistrée.</p>';
  const val = (x) => [x.plat != null ? fmt(x.plat) + ' pl' : null, x.ducats != null ? fmt(x.ducats) + ' ducats' : null].filter(Boolean).join(' · ');
  return top + `<ul class="dw-list dw-rows">${rounds.map((r) => {
    const it = r.picked || r.own;
    return li(`<strong translate="no">${esc(it.name)}</strong><small class="muted">${r.relic ? `<span translate="no">${esc(r.relic.name)}</span> · ` : ''}${esc(ago(r.at))}${r.picked ? '' : ' · non confirmé'}</small>`, esc(val(it)) || '—');
  }).join('')}</ul>`;
}

// --- Dernière mission -------------------------------------------------------------------------
function missionHtml() {
  const top = head('Dernière mission');
  const d = SRC.live.data;
  if (!d) return top + loading('live');
  const cur = d.mission;
  const l = d.lastMission;
  const now = cur ? `<p class="dw-now"><span class="chip accent">En cours</span> <strong>${esc(cur.title || '')}</strong> <small class="muted">${esc(cur.type || '')}${cur.startedAt ? ' · ' + clock((Date.now() - cur.startedAt) / 1000) : ''}</small></p>` : '';
  if (!l) return top + now + (cur ? '' : '<p class="muted">Aucune mission terminée pendant la session de jeu en cours.</p>');
  const dur = l.endedAt && l.startedAt ? clock((l.endedAt - l.startedAt) / 1000) : null;
  const gains = (l.gains || []).filter((g) => g.delta > 0).sort((a, b) => b.delta - a.delta).slice(0, 10);
  return top + now
    + `<p><strong>${esc(l.title || '')}</strong> <small class="muted">${esc([l.type, l.faction].filter(Boolean).join(' · '))}</small></p>
    <p class="muted"><small>${l.success === false ? 'Échec' : 'Réussie'}${dur ? ' · ' + dur : ''}${l.credits ? ' · ' + fmt(l.credits) + ' crédits' : ''}${l.endedAt ? ' · ' + esc(ago(l.endedAt)) : ''}</small></p>
    ${gains.length ? `<ul class="dw-list dw-todo">${gains.map((g) => `<li>${thumb(g.img, 'xs')}<span class="dw-li-main"><span>${esc(g.name)}</span></span><span class="dw-li-val">+${fmt(g.delta)}</span></li>`).join('')}</ul>`
      : `<p class="muted"><small>${l.gains ? 'Aucun gain relevé.' : 'Gains connus après la synchronisation de fin de mission.'}</small></p>`}`;
}

// --- Registre -------------------------------------------------------------------------------------
// on : présent dans la disposition par défaut ; needs : données partagées utilisées ;
// tick : comptes à rebours remis à jour chaque minute.
export const optBool = (key, label, def = true) => ({ key, label, type: 'bool', def });
const optNum = (key, label, def, min, max) => ({ key, label, type: 'num', def, min, max });

export const WIDGETS = [
  {
    id: 'routine', title: 'Routine du jour et de la semaine', size: 'half', on: true, needs: ['routine', 'ws'], tick: true,
    desc: "Activités à refaire chaque jour ou chaque semaine (sortie, chasse à l'Archonte, Nightwave…) : ce qui reste et le temps avant la remise à zéro.",
    opts: [optBool('day', "Aujourd'hui"), optBool('week', 'Cette semaine'), optBool('done', 'Activités terminées')],
    html: routineHtml,
  },
  {
    id: 'shops', title: 'Boutiques', size: 'half', on: true, needs: ['ws'], tick: true,
    desc: "Baro Ki'Teer, Varzia, Darvo, Teshin et le Circuit : offre en cours et temps restant.",
    opts: [optBool('baro', "Baro Ki'Teer"), optBool('varzia', 'Varzia'), optBool('darvo', 'Darvo'), optBool('teshin', 'Teshin'), optBool('circuit', 'Circuit de Duviri')],
    html: shopsHtml,
  },
  {
    id: 'todo', title: 'À faire', size: 'half', on: true, needs: ['todos'],
    desc: 'Premiers objectifs de votre liste à faire, avec leur progression.',
    opts: [optNum('count', 'Objectifs affichés', 6, 1, 20), optBool('hideDone', 'Masquer les objectifs terminés')],
    html: todoHtml,
  },
  {
    id: 'boosts', title: 'Bonus de butin actifs', size: 'half', on: true, needs: ['ws'], tick: true,
    desc: 'Boosters, bénédictions et événements en cours, avec leur temps restant.',
    opts: [],
    html: boostsHtml,
  },
  {
    id: 'weapons', title: 'Armes les plus utilisées', size: 'third', on: true,
    desc: "Armes classées par nombre d'éliminations (profil du jeu).",
    opts: [optNum('count', 'Lignes', 10, 3, 30), optBool('detail', 'Tirs à la tête et précision')],
    html: weaponsHtml,
  },
  {
    id: 'abilities', title: 'Pouvoirs les plus utilisés', size: 'third', on: true,
    desc: "Pouvoirs classés par nombre d'utilisations (profil du jeu).",
    opts: [optNum('count', 'Lignes', 8, 3, 30)],
    html: abilitiesHtml,
  },
  {
    id: 'enemies', title: 'Ennemis les plus éliminés', size: 'third', on: true,
    desc: "Ennemis classés par nombre d'éliminations (profil du jeu).",
    opts: [optNum('count', 'Lignes', 8, 3, 30)],
    html: enemiesHtml,
  },
  {
    id: 'completion', title: 'Complétion', size: 'half', on: false,
    desc: 'Équipements maîtrisés, carte stellaire et Steel Path, avec le détail par planète au choix.',
    opts: [optBool('equip', 'Équipements maîtrisés'), optBool('star', 'Carte stellaire'), optBool('sp', 'Steel Path'), optBool('planets', 'Détail par planète', false)],
    html: completionHtml,
  },
  {
    id: 'relics', title: 'Dernières reliques', size: 'third', on: false, needs: ['relics'],
    desc: 'Derniers objets obtenus en ouvrant des reliques, avec leur valeur.',
    opts: [optNum('count', 'Reliques affichées', 5, 1, 20)],
    html: relicsHtml,
  },
  {
    id: 'mission', title: 'Dernière mission', size: 'third', on: false, needs: ['live'],
    desc: 'Mission en cours et dernière mission terminée : durée, crédits et objets gagnés.',
    opts: [],
    html: missionHtml,
  },
];
