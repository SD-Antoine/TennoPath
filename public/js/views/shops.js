// Page « Boutiques » : marchands et offres à rotation, d'après l'état du monde public du jeu.
// Baro Ki'Teer (deux jours toutes les deux semaines), Varzia (Résurgence Prime), offre du jour de
// Darvo, offre de la semaine de Teshin (honneurs de l'Acier), choix de la semaine du Circuit et
// fin de la saison de Nightwave. Comptes à rebours mis à jour chaque minute.
import { S } from '../state.js';
import { esc, fmt, countdown, thumb } from '../ui.js';
import { locale } from '../i18n.js';
import { worldState } from '../worldstate.js';
import { itemName, itemImg } from '../engine/worldnames.js';

const DAY = 86400000;
const WEEK = 7 * DAY;

// Honneurs de l'Acier (Teshin) : une offre par semaine (lundi 0 h UTC), cycle de 8 semaines.
const TESHIN = [
  { name: 'Schéma de Forma Umbra', cost: 150 },
  { name: '50 000 Kuva', cost: 55 },
  { name: 'Mod Riven de Kitgun', cost: 75 },
  { name: '3 Forma', cost: 75 },
  { name: 'Mod Riven de Zaw', cost: 75 },
  { name: '30 000 Endo', cost: 150 },
  { name: 'Mod Riven de fusil', cost: 75 },
  { name: 'Mod Riven de fusil à pompe', cost: 75 },
];
const TESHIN_REF = Date.UTC(2026, 10, 9); // lundi d'une semaine du Schéma de Forma Umbra

// Relais où Baro Ki'Teer s'installe.
export const RELAYS = {
  MercuryHUB: 'Relais de Larunda (Mercure)', VenusHUB: 'Relais de Vesper (Vénus)', EarthHUB: 'Relais de Strata (Terre)',
  SaturnHUB: 'Relais de Kronia (Saturne)', PlutoHUB: "Relais d'Orcus (Pluton)", EuropaHUB: 'Relais de Leonov (Europe)',
  ErisHUB: 'Relais de Kuiper (Éris)', CeresHUB: 'Relais de Mot (Cérès)', SednaHUB: 'Relais de Kappa (Sedna)',
};

const weekStart = (now) => {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - ((d.getUTCDay() + 6) % 7) * DAY;
};
const dateText = (t) => new Date(t).toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' });
const dateTimeText = (t) => new Date(t).toLocaleString(locale(), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const words = (s) => String(s || '').replace(/([a-z])([A-Z])/g, '$1 $2');
const owned = (uid) => S.player?.owned?.has(uid) || S.player?.mods?.has(uid);

export function teshinWeeks(now = Date.now()) {
  const w0 = weekStart(now);
  const idx = ((Math.round((w0 - TESHIN_REF) / WEEK) % 8) + 8) % 8;
  return TESHIN.map((x, i) => {
    const ahead = (i - idx + 8) % 8;
    return { ...x, ahead, from: w0 + ahead * WEEK, to: w0 + (ahead + 1) * WEEK };
  }).sort((a, b) => a.ahead - b.ahead);
}

function itemRow(it, price) {
  return `<tr><td><div class="name-cell">${thumb(itemImg(it.uid), 'xs')}<span>${esc(itemName(it.uid))}</span>${owned(it.uid) ? ' <span class="chip good">possédé</span>' : ''}</div></td>${price(it)}</tr>`;
}

function baroCard(b, now) {
  if (!b) return '<div class="card"><h2>Baro Ki\'Teer</h2><p class="muted">Pas d\'information sur sa prochaine visite.</p></div>';
  const here = b.start <= now && b.end > now;
  const where = RELAYS[b.node] || words(b.node);
  const items = [...(b.items || [])].sort((x, y) => (y.ducats || 0) - (x.ducats || 0));
  return `<div class="card shop-wide">
    <div class="shop-head"><h2>Baro Ki'Teer</h2>
      ${here ? `<span class="chip good">Présent · repart dans ${countdown(b.end, now)}</span>` : `<span class="chip">Absent · arrive dans ${countdown(b.start, now)}</span>`}</div>
    <p class="muted">${esc(where)} · ${here ? `jusqu'au ${esc(dateTimeText(b.end))}` : `du ${esc(dateTimeText(b.start))} au ${esc(dateTimeText(b.end))}`}</p>
    ${here && items.length ? `<div class="table-wrap"><table><thead><tr><th>Objet</th><th class="num">Ducats</th><th class="num">Crédits</th></tr></thead><tbody>
      ${items.map((it) => itemRow(it, (x) => `<td class="num">${fmt(x.ducats)}</td><td class="num">${fmt(x.credits)}</td>`)).join('')}
    </tbody></table></div>` : `<p class="muted">${here ? 'Liste des objets indisponible.' : 'Sa liste d\'objets sera connue à son arrivée.'}</p>`}
  </div>`;
}

function varziaCard(v, now) {
  if (!v) return '';
  const price = (x) => `<td class="num">${x.price != null ? fmt(x.price) + ' Aya' : x.regal != null ? fmt(x.regal) + ' Aya royal' : '—'}</td>`;
  const sched = (v.schedule || []).filter((s) => s.end && s.end > now).sort((a, b) => a.end - b.end);
  const cur = sched[0] || { end: v.end };
  const next = sched.slice(1);
  return `<div class="card shop-wide">
    <div class="shop-head"><h2>Varzia · Résurgence Prime</h2><span class="chip accent">Rotation en cours · se termine dans ${countdown(cur.end, now)}</span></div>
    <p class="muted">Jusqu'au ${esc(dateTimeText(cur.end))}${cur.featured ? ` · en vedette : ${esc(itemName(cur.featured))}` : ''}</p>
    <div class="table-wrap"><table><thead><tr><th>Objet</th><th class="num">Prix</th></tr></thead><tbody>
      ${(v.items || []).map((it) => itemRow(it, price)).join('')}
    </tbody></table></div>
    ${next.length ? `<h3>Rotations suivantes</h3><table><tbody>${next.map((s, i) => {
      const from = (i ? next[i - 1].end : cur.end);
      const shown = s.featured && (!s.hiddenUntil || s.hiddenUntil <= now);
      return `<tr><td>À partir du ${esc(dateText(from))} <small class="muted">(dans ${countdown(from, now)})</small></td><td>${shown ? esc(itemName(s.featured)) : s.hiddenUntil > now ? `dévoilée dans ${countdown(s.hiddenUntil, now)}` : 'pas encore annoncée'}</td></tr>`;
    }).join('')}</tbody></table>` : ''}
    ${v.evergreen?.length ? `<details style="margin-top:10px"><summary>Offres permanentes (${v.evergreen.length})</summary>
      <div class="table-wrap" style="margin-top:8px"><table><tbody>${v.evergreen.map((it) => itemRow(it, price)).join('')}</tbody></table></div></details>` : ''}
  </div>`;
}

function darvoCard(d, now) {
  if (!d || (d.end && d.end <= now)) return '<div class="card"><h2>Offre de Darvo</h2><p class="muted">Pas d\'offre en cours.</p></div>';
  const left = d.total != null && d.sold != null ? Math.max(0, d.total - d.sold) : null;
  return `<div class="card">
    <div class="shop-head"><h2>Offre de Darvo</h2><span class="chip">se termine dans ${countdown(d.end, now)}</span></div>
    <div class="name-cell" style="margin:6px 0">${thumb(itemImg(d.uid))}<div><strong>${esc(itemName(d.uid))}</strong>${owned(d.uid) ? ' <span class="chip good">possédé</span>' : ''}<br>
      <small><strong>${fmt(d.price)} pl</strong> au lieu de ${fmt(d.original)} pl (−${fmt(d.discount)} %)</small></div></div>
    ${left != null ? `<p class="muted"><small>${fmt(left)} restant(s) sur ${fmt(d.total)}</small></p><div class="progress"><span style="width:${d.total ? (left / d.total) * 100 : 0}%"></span></div>` : ''}
  </div>`;
}

function teshinCard(now) {
  const weeks = teshinWeeks(now);
  const cur = weeks[0];
  return `<div class="card">
    <div class="shop-head"><h2>Teshin · honneurs de l'Acier</h2><span class="chip">change dans ${countdown(cur.to, now)}</span></div>
    <p>Cette semaine : <strong>${esc(cur.name)}</strong> · ${fmt(cur.cost)} Essences d'Acier</p>
    <table><tbody>${weeks.slice(1).map((w) => `<tr><td>${esc(dateText(w.from))} <small class="muted">(dans ${countdown(w.from, now)})</small></td><td>${esc(w.name)}</td><td class="num">${fmt(w.cost)}</td></tr>`).join('')}</tbody></table>
    <p class="muted"><small>Offre qui change chaque lundi à 0 h UTC, cycle de 8 semaines.</small></p>
  </div>`;
}

function circuitCard(c, nw, now) {
  const frames = c?.choices?.EXC_NORMAL || [];
  const weapons = c?.choices?.EXC_HARD || [];
  return `<div class="card">
    <div class="shop-head"><h2>Circuit de Duviri</h2>${c?.end ? `<span class="chip">change dans ${countdown(c.end, now)}</span>` : ''}</div>
    ${c ? `<p class="muted"><small>Récompenses de la semaine à choisir</small></p>
      <p><strong>Warframes :</strong> ${frames.map((x) => `<span class="chip">${esc(words(x))}</span>`).join(' ') || '—'}</p>
      <p><strong>Armes Incarnon (Steel Path) :</strong> ${weapons.map((x) => `<span class="chip">${esc(words(x))}</span>`).join(' ') || '—'}</p>` : '<p class="muted">Rotation inconnue.</p>'}
    ${nw?.end ? `<h3>Nightwave</h3><p>Saison ${fmt(nw.season)} · boutique des crédits de Nora jusqu'au ${esc(dateText(nw.end))} <small class="muted">(dans ${countdown(nw.end, now)})</small></p>` : ''}
  </div>`;
}

let root = null;
let timer = null;
let last = null;

function draw() {
  // La zone de la page est réutilisée par les autres pages : on vérifie que la page Boutiques est
  // toujours affichée.
  const body = root?.isConnected ? root.querySelector('#shop-body') : null;
  if (!body || !last) return;
  const now = Date.now();
  body.innerHTML = `<div class="shop-grid">
    ${baroCard(last.baro, now)}
    ${varziaCard(last.varzia, now)}
    ${darvoCard(last.darvo, now)}
    ${teshinCard(now)}
    ${circuitCard(last.circuit, last.nightwave, now)}
  </div>
  <p class="muted"><small>D'après l'état du monde public du jeu${last.fetchedAt ? `, lu à ${esc(new Date(last.fetchedAt).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }))}` : ''}${last.error ? ` (dernière lecture en échec : ${esc(last.error)})` : ''}.</small></p>`;
}

export function render(el) {
  root = el;
  el.innerHTML = `
    <div class="page-head"><div><h1>Boutiques</h1><p>Marchands et offres à rotation : temps restant de la rotation en cours et temps avant le prochain passage.</p></div></div>
    <div id="shop-body"><div class="card muted">Chargement…</div></div>`;
  const load = (force) => worldState(force).then((ws) => {
    last = ws;
    draw();
  }).catch((e) => {
    const body = root === el && !last ? el.querySelector('#shop-body') : null;
    if (body) body.innerHTML = `<div class="notice bad">${esc(e.message)}</div>`;
  });
  if (last) draw();
  load(false);
  clearInterval(timer);
  let n = 0;
  timer = setInterval(() => {
    if (!root?.isConnected || root !== el || !el.querySelector('#shop-body')) return clearInterval(timer);
    // Comptes à rebours chaque minute ; état du monde relu toutes les 5 minutes.
    if (++n % 5 === 0) load(false);
    else draw();
  }, 60000);
}
