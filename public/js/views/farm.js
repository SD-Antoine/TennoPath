import { api } from '../api.js';
import { locale } from '../i18n.js';
import { S, labelOf, ownedRank } from '../state.js';
import { esc, fmt, norm, duration, attachSearch, toast, compact } from '../ui.js';
import { FACTIONS, missionFR, planetFR, rarityFR } from '../engine/constants.js';
import { missionTime, isEndless, ROT_SHARE, STAGED, bestLoadout, powerFactor, lootSuggestions, ownedFrameNames } from '../recommend.js';
import { RETRIEVERS } from '../engine/companion.js';
import { loadoutHtml } from './missions.js';

export const CREDITS = '@credits';

// Bonus de butin : mémorisés dans ce navigateur (les boosters durent plusieurs jours).
const BONUS_KEY = 'farm-bonus-v2';
const DEFAULT_BONUS = { resBooster: false, dropBooster: false, creditBooster: false, weekend: '', companion: '', lootFrame: false, effigy: false, daily: false };
function loadBonus() {
  try {
    return { ...DEFAULT_BONUS, ...JSON.parse(localStorage.getItem(BONUS_KEY) || '{}') };
  } catch {
    return { ...DEFAULT_BONUS };
  }
}
function saveBonus() {
  try {
    localStorage.setItem(BONUS_KEY, JSON.stringify(ui.b));
  } catch {}
}

const ui = { item: '', qty: 1, sp: false, data: null, b: loadBonus() };

// Débit approximatif des ressources de planète (unités/minute, solo, mission infinie, sans booster).
const RES_RATE = {
  common: 25, uncommon: 1.2, rare: 0.3, cryotic: 50,
};
const RES_TIER = {
  Ferrite: 'common', 'Alloy Plate': 'common', Salvage: 'common', 'Polymer Bundle': 'common', 'Nano Spores': 'common',
  Plastids: 'common', Rubedo: 'common', Circuits: 'common', Cryotic: 'cryotic',
  Morphics: 'uncommon', Gallium: 'uncommon', 'Control Module': 'uncommon', Neurodes: 'uncommon', 'Orokin Cell': 'uncommon',
  'Neural Sensors': 'uncommon', Hexenon: 'uncommon', Oxium: 'uncommon', 'Detonite Ampule': 'uncommon', 'Fieldron Sample': 'uncommon', 'Mutagen Sample': 'uncommon',
  'Argon Crystal': 'rare', Tellurium: 'rare', 'Nitain Extract': 'rare',
};

// Ressources lâchées uniquement par une faction (ex. Oxium : Ospreys Oxium Corpus).
const RES_FACTION = { Oxium: 'corpus', 'Detonite Ampule': 'grineer', 'Fieldron Sample': 'corpus', 'Mutagen Sample': 'infested' };

// ---------------------------------------------------------------------------
// Bonus de butin
// ---------------------------------------------------------------------------
const WEEKEND = {
  '': 'Aucun',
  credits: 'Crédits ×2',
  resources: 'Ressources ×2',
  drop: 'Chance de drop des ressources ×2',
};
const COMPANION_MODS = { loyal: 'loyal retriever', resourceful: 'resourceful retriever', prosperous: 'prosperous retriever' };

// Mod « Retriever » choisi : rang possédé (sinon rang max) et chance de doubler un ramassage.
function retrieverInfo(key = COMPANION_MODS[ui.b.companion]) {
  if (!key) return null;
  const def = RETRIEVERS[key];
  const mod = S.idx.modsByName?.get(key);
  const owned = mod ? ownedRank(mod.id) : null;
  const rank = Math.min(owned ?? def.ranks.length - 1, def.ranks.length - 1);
  return { def, mod, owned, rank, chance: def.ranks[rank] / 100, name: mod?.name || key };
}
const retrChance = (kind) => {
  const r = retrieverInfo();
  return r && r.def[kind] ? r.chance : 0;
};

// Multiplicateur des ressources ramassées pendant la mission (pas des récompenses de fin de mission).
function resourceMult(tier) {
  const b = ui.b;
  const amount = (b.resBooster ? 2 : 1) * (b.weekend === 'resources' ? 2 : 1) * (1 + retrChance('res'));
  // Chance de drop : booster et Steel Path (+100 %) cumulés, événement en plus.
  const drop = (1 + (b.dropBooster ? 1 : 0) + (ui.sp ? 1 : 0)) * (b.weekend === 'drop' ? 2 : 1);
  // Une chance de drop doublée ne double pas tout à fait le débit des ressources communes ; sans effet sur la cryotic des excavateurs.
  const k = tier === 'cryotic' ? 0 : tier === 'common' ? 0.6 : 1;
  return amount * (1 + k * (drop - 1)) * (b.lootFrame ? 1.5 : 1);
}

function resBonusChips() {
  const b = ui.b;
  const out = [];
  if (b.resBooster) out.push('Booster ×2');
  if (b.dropBooster) out.push('Booster de chance de drop');
  if (ui.sp) out.push('Steel Path : +100 % de chance de drop');
  if (b.weekend === 'resources' || b.weekend === 'drop') out.push('Week-end : ' + WEEKEND[b.weekend]);
  const r = retrieverInfo();
  if (r?.def.res) out.push(`${r.name} : ${fmt(r.chance * 100, 1)} %`);
  if (b.lootFrame) out.push('Warframe de butin');
  return out;
}

function dailyReset() {
  const now = Date.now();
  const d = new Date(now);
  const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
  return { at: new Date(next).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }), inMin: (next - now) / 60000 };
}

function bonusPanel() {
  const b = ui.b;
  const chk = (k, label, extra = '') => `<label class="chk"><input type="checkbox" data-b="${k}" ${b[k] ? 'checked' : ''}> ${label}</label>${extra}`;
  const reset = dailyReset();
  const chroma = ownedFrameNames().has('Chroma');
  const retrOpt = (k) => {
    const r = retrieverInfo(COMPANION_MODS[k]);
    const what = r.def.res && r.def.cred ? 'ressources et crédits' : r.def.res ? 'ressources' : 'crédits';
    return `<option value="${k}" ${b.companion === k ? 'selected' : ''}>${esc(r.name)} – ${fmt(r.chance * 100, 1)} % (${what})${r.owned != null ? ` · votre rang ${r.owned}` : ' · non possédé, rang max'}</option>`;
  };
  return `<div class="bonus-grid">
    <div><h3>Ressources</h3>
      ${chk('resBooster', 'Booster de ressources (×2 ramassées)')}
      ${chk('dropBooster', 'Booster de chance de drop des ressources (×2)')}
      ${chk('lootFrame', 'Warframe de butin (Nekros, Khora, Hydroid)')}
      <small class="muted">Steel Path coché en haut : +100 % de chance de drop des ressources.</small>
    </div>
    <div><h3>Crédits</h3>
      ${chk('creditBooster', 'Booster de crédits (×2)')}
      ${chk('daily', 'Bonus de la 1re mission du jour pas encore utilisé', `<small class="muted">Crédits de fin de mission ×2 sur la 1re mission terminée après ${esc(reset.at)} (00:00 UTC) — prochaine remise à zéro dans ${duration(reset.inMin)}.</small>`)}
      ${chk('effigy', `Effigie de Chroma (rang 3)${chroma ? ' <span class="chip good">Chroma ✓</span>' : ''}`, '<small class="muted">+100 % sur les crédits ramassés à moins de 10 m de la sentinelle.</small>')}
    </div>
    <div><h3>Les deux</h3>
      <label class="f">Boost du week-end (événement)<select data-b="weekend">${Object.entries(WEEKEND).map(([k, l]) => `<option value="${k}" ${b.weekend === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
      <label class="f">Mod de compagnon (bêtes uniquement)<select data-b="companion"><option value="">Aucun</option>${['loyal', 'resourceful', 'prosperous'].map(retrOpt).join('')}</select></label>
      <small class="muted">Chance de doubler chaque ramassage. Un seul des trois peut être équipé.</small>
    </div>
  </div>`;
}

// ---------------------------------------------------------------------------
// Crédits : méthodes connues (valeurs du wiki officiel ; durées = estimation pour un joueur équipé)
// ---------------------------------------------------------------------------
// mission : crédits de fin de mission (booster, week-end, bonus du jour) ; cache : caches de crédits
// en récompense (booster, week-end) ; pickup : crédits ramassés (booster, week-end, Effigie, Retriever).
const CREDIT_METHODS = [
  { id: 'pt', name: 'Profit-Taker', where: 'Vallis Orbis (Vénus) · casse de Fortuna, phase 4', need: 'Accès aux casses de Solaris United ; armes capables de briser ses boucliers', pickup: 125000, min: 8, note: "5 × 25 000 crédits tombent à sa mort : ramassez-les vite. L'Effigie compte si elle est à moins de 10 m des crédits." },
  { id: 'index', name: "L'Index · risque élevé", where: 'Neptune', need: 'Mise de 50 000 crédits par manche ; perdre une manche fait perdre tout le gain accumulé', index: 200000, rounds: 4, min: 7, note: "Gain net de 200 000 par manche (250 000 rendus pour 50 000 misés), partie de 4 manches. Le booster ne double que la 1re manche ; le bonus du jour ne s'applique pas." },
  { id: 'laomedeia', name: 'Laomedeia', node: ['Neptune', 'Laomedeia'], cache: 80000, min: 14, note: 'Cache de 30 000 en rotation B et de 50 000 en rotation C (cycle A-A-B-C ≈ 14 min).' },
  { id: 'arbi', name: 'Arbitrages', where: "Mission d'arbitrage du moment", need: 'Toute la carte des étoiles terminée', mission: 50000, min: 8, note: '50 000 crédits par mission terminée.' },
  { id: 'hieracon', node: ['Pluto', 'Hieracon'], ds: 20000, min: 6.5, note: 'Secteur sombre : extraire après le 1er excavateur (moins de 5 min).' },
  { id: 'sechura', node: ['Pluto', 'Sechura'], ds: 20000, min: 6.5, note: 'Secteur sombre : extraire après 3 vagues.' },
  { id: 'zabala', node: ['Eris', 'Zabala'], ds: 18000, min: 6.5, note: 'Secteur sombre : extraire après 5 minutes.' },
  { id: 'akkad', node: ['Eris', 'Akkad'], ds: 18000, min: 6.5, note: 'Secteur sombre : extraire après 3 vagues.' },
  { id: 'seimeni', node: ['Ceres', 'Seimeni'], ds: 20000, min: 6.5, note: 'Secteur sombre : extraire après 3 vagues.' },
  { id: 'gabii', node: ['Ceres', 'Gabii'], ds: 20000, min: 6.5, note: 'Secteur sombre : extraire après 5 minutes.' },
  { id: 'tikal', node: ['Earth', 'Tikal'], ds: 12000, min: 6.5, note: 'Secteur sombre bas niveau : extraire après le 1er excavateur.' },
];

// Crédits de fin de mission d'un nœud : 1 000 + 100 × (niveau minimum − 1), plus le bonus du secteur sombre.
function nodeMissionCredits(n, ds = 0) {
  return 1000 + 100 * Math.max(0, (n?.min ?? 1) - 1) + ds;
}

function creditMethod(m) {
  const b = ui.b;
  const n = m.node ? nodeFor(m.node[0], m.node[1]) : null;
  const boost = (b.creditBooster ? 2 : 1) * (b.weekend === 'credits' ? 2 : 1);
  const retr = retrChance('cred');
  const eff = b.effigy ? 1 : 0;
  const mission = m.mission ?? (m.ds != null ? nodeMissionCredits(n, m.ds) : 0);
  const cache = m.cache || 0;
  const pickup = m.pickup || 0;
  let run;
  if (m.index) run = m.index + ((boost - 1) * 250000) / m.rounds; // par manche
  else run = mission * boost + cache * boost + pickup * boost * (1 + eff + retr);
  const chips = [];
  if (b.creditBooster && (mission || cache || pickup || m.index)) chips.push(m.index ? 'Booster (1re manche)' : 'Booster ×2');
  if (b.weekend === 'credits') chips.push('Week-end ×2');
  if (pickup && eff) chips.push('Effigie +100 %');
  if (pickup && retr) chips.push(`${retrieverInfo().name} +${fmt(retr * 100, 1)} %`);
  const dailyExtra = mission * boost; // le bonus du jour double les crédits de fin de mission
  return {
    ...m,
    n,
    name: m.name || (n ? n.name : m.node?.[1]),
    where: m.where || (n ? `${planetFR(n.planet)} · ${missionFR(n.type)} · niv. ${n.min}–${n.max}` : ''),
    mission, cache, pickup, run, perMin: run / m.min, dailyExtra, chips,
  };
}

function creditTime(c) {
  const need = Math.max(0, ui.qty - (ui.b.daily ? c.dailyExtra : 0));
  return c.perMin > 0 ? need / c.perMin : Infinity;
}

function drawCredits(body) {
  const list = CREDIT_METHODS.map(creditMethod).sort((a, b) => b.perMin - a.perMin);
  const top = list[0];
  const bestDaily = [...list].sort((a, b) => b.dailyExtra - a.dailyExtra)[0];
  const reset = dailyReset();
  body.innerHTML = `
    <div class="card" style="margin-bottom:14px">
      <h2>Meilleure méthode estimée</h2>
      <p><strong>${esc(top.name)}</strong> – ${esc(top.where)} · <strong>${compact(top.perMin * 60)}</strong> crédits / heure · ${fmt(ui.qty)} en <strong>${duration(creditTime(top))}</strong> (estimation).</p>
      <p class="muted"><small>${esc(top.note || '')}</small></p>
      ${ui.b.daily ? `<p style="margin-top:8px"><strong>Bonus du jour :</strong> gardez-le pour une mission qui donne beaucoup de crédits de fin de mission, par exemple <strong>${esc(bestDaily.name)}</strong> (+${fmt(bestDaily.dailyExtra)} crédits). L'Index, les primes en monde ouvert, les casses (Profit-Taker), le Zariman et Höllvania ne sont pas doublés mais consomment quand même le bonus.</p>` : `<p class="muted" style="margin-top:8px"><small>Bonus de la 1re mission du jour : cochez-le dans les bonus s'il n'est pas encore utilisé aujourd'hui (remise à zéro à ${esc(reset.at)}).</small></p>`}
    </div>
    <div class="card" style="margin-bottom:14px"><h2>Méthodes de farm de crédits</h2>
      <div class="table-wrap"><table><thead><tr><th>Méthode</th><th>Conditions</th><th class="num">Par passage</th><th class="num">Durée</th><th class="num">Par heure</th><th class="num">Temps pour ${fmt(ui.qty)}</th><th>Bonus pris en compte</th></tr></thead><tbody>
      ${list.map((c) => `<tr>
        <td><strong>${esc(c.name)}</strong><br><small class="muted">${esc(c.where)}</small></td>
        <td><small>${esc(c.need || '')}${c.need && c.note ? '<br>' : ''}<span class="muted">${esc(c.note || '')}</span></small></td>
        <td class="num">${fmt(c.run)}${c.index ? '<br><small class="muted">par manche</small>' : ''}${ui.b.daily && c.dailyExtra ? `<br><small class="muted">+${fmt(c.dailyExtra)} (1re du jour)</small>` : ''}</td>
        <td class="num">${duration(c.min)}${c.index ? '<br><small class="muted">par manche</small>' : ''}</td>
        <td class="num"><strong>${compact(c.perMin * 60)}</strong></td>
        <td class="num">${duration(creditTime(c))}</td>
        <td><div class="tag-list">${c.chips.map((x) => `<span class="chip">${esc(x)}</span>`).join('') || '<small class="muted">—</small>'}</div></td></tr>`).join('')}
      </tbody></table></div>
      <p class="muted" style="margin-top:8px"><small>Montants : wiki officiel (crédits de fin de mission = 1 000 + 100 × (niveau minimum − 1) + bonus du secteur sombre). Durées : estimation pour un joueur bien équipé, chargements compris. Non comptés : crédits lâchés par les ennemis, caches trouvées en mission. Le booster et le week-end se multiplient entre eux ; l'Effigie et les mods Retriever ne s'appliquent qu'aux crédits ramassés.</small></p>
    </div>
    <div class="card"><h2>Sources ponctuelles</h2>
      <table><tbody>
        <tr><td>Sorties</td><td>100 000 crédits pour les 3 missions, une fois par jour</td></tr>
        <tr><td>Railjack</td><td>30 000 à 40 000 par mission en solo ; Proxima du Voile : au moins 100 000 par mission</td></tr>
        <tr><td>Primes du Zariman</td><td>jusqu'à 60 000 par prime terminée</td></tr>
        <tr><td>Coffre Techrot (Höllvania)</td><td>100 000 de base</td></tr>
        <tr><td>Vente</td><td>mods, plans et objets en trop vendus contre des crédits</td></tr>
      </tbody></table>
    </div>`;
}

// ---------------------------------------------------------------------------
function nodeFor(planet, name) {
  return S.idx.nodeByKey.get(`${planet}/${name}`.toLowerCase()) || null;
}
function avgLevel(n) {
  if (!n || n.min == null) return 30;
  return Math.round((n.min + n.max) / 2) + (ui.sp ? 100 : 0);
}

let loadCache = new Map();
function power(n, type) {
  if (!S.player.owned.size || !n) return { factor: 1, label: null };
  const fac = n.faction === 'other' ? 'grineer' : n.faction;
  const lvl = avgLevel(n);
  const key = fac + '|' + lvl;
  if (!loadCache.has(key)) loadCache.set(key, bestLoadout(fac, lvl - (ui.sp ? 100 : 0), ui.sp));
  return powerFactor(loadCache.get(key), type);
}

function missionSources(direct) {
  const groups = new Map();
  for (const d of direct) {
    if (d.kind !== 'mission' || /conclave/i.test(d.type || '')) continue; // JcJ exclu
    const k = `${d.planet}/${d.node}/${d.type}`;
    if (!groups.has(k)) groups.set(k, { planet: d.planet, node: d.node, nodeL: d.nodeL || d.node, type: d.type, rots: [] });
    groups.get(k).rots.push(d);
  }
  const out = [];
  for (const g of groups.values()) {
    const n = nodeFor(g.planet, g.node);
    const type = g.type || n?.type;
    const bounty = /bounty|bounties/i.test(type || '');
    const T = bounty ? 12 : missionTime(type);
    let perRun = 0; // objets par "unité de temps T"
    if (bounty) {
      // Prime (contrat) : chaque étape tire une récompense ; la rotation A/B/C change avec le temps.
      const byRot = {};
      for (const r of g.rots) byRot[r.rotation || '-'] = (byRot[r.rotation || '-'] || 0) + (r.chance / 100) * (r.qty || 1);
      const vals = Object.values(byRot);
      perRun = vals.reduce((a, b) => a + b, 0) / vals.length;
    } else {
      for (const r of g.rots) {
        const p = (r.chance / 100) * (r.qty || 1);
        if (STAGED.test(type)) perRun += p;
        else if (r.rotation && isEndless(type)) perRun += (ROT_SHARE[r.rotation] || 0.25) * p;
        else perRun += p;
      }
    }
    const pw = power(n, type);
    const rate = perRun / (T * pw.factor);
    out.push({ ...g, n, type, T, rate, pw, bounty, endless: isEndless(type) });
  }
  return out.sort((a, b) => b.rate - a.rate);
}

function resourceSources(name) {
  const tier = RES_TIER[name] || 'uncommon';
  const base = RES_RATE[tier];
  const mult = resourceMult(tier);
  const onlyFaction = RES_FACTION[name];
  const nodes = S.bundle.nodes.filter((n) => n.resources.includes(name) && (!onlyFaction || n.faction === onlyFaction));
  return nodes.map((n) => {
    const endless = isEndless(n.type);
    const pw = power(n, n.type);
    const typeMult = /excavation/i.test(n.type) && name !== 'Cryotic' ? 0.7 : endless ? 1 : 0.6;
    const ds = n.darkSector ? 1.15 : 1;
    return { n, endless, pw, rate: (base * mult * typeMult * ds) / pw.factor, tier };
  }).sort((a, b) => b.rate - a.rate);
}

function timeFor(rate) {
  return rate > 0 ? ui.qty / rate : Infinity;
}

export function render(el, params = []) {
  if (params[0] && params[0] !== ui.item) {
    ui.item = params[0];
    ui.data = null;
    ui.qty = ui.item === CREDITS ? 1000000 : RES_TIER[ui.item] === 'common' ? 1000 : S.idx.planetRes.has(ui.item.toLowerCase()) ? 50 : 1;
  }
  el.innerHTML = `
    <div class="page-head"><div><h1>Farm & recommandations</h1><p>Où et comment obtenir une ressource, un mod, une relique, un composant ou des crédits — avec une estimation du gain et du temps, adaptée à votre équipement et à vos bonus.</p></div></div>
    <div class="card" style="margin-bottom:14px">
      <div class="row">
        <div style="flex:1;min-width:260px"><input id="farm-q" value="${esc(ui.item === CREDITS ? 'Crédits' : ui.item ? labelOf(ui.item) : '')}" placeholder="Objet recherché (ex. Crédits, Oxium, Neurodes, Saryn Prime - Neuroptiques (Schéma)…)" style="width:100%"></div>
        <label class="f" style="flex-direction:row;align-items:center;gap:6px">Quantité voulue<input id="farm-qty" type="number" min="1" value="${ui.qty}" style="width:110px"></label>
        <label class="chk"><input type="checkbox" id="farm-sp" ${ui.sp ? 'checked' : ''}> Steel Path</label>
      </div>
      <details class="bonus-box" style="margin-top:10px" ${Object.entries(ui.b).some(([k, v]) => v && DEFAULT_BONUS[k] !== v) ? 'open' : ''}>
        <summary><strong>Bonus de butin</strong> <small class="muted">boosters, bonus du jour, week-end, Effigie de Chroma, mods de compagnon</small></summary>
        ${bonusPanel()}
      </details>
    </div>
    <div id="farm-body"></div>`;
  attachSearch(el.querySelector('#farm-q'), {
    source: (q) => {
      const n = norm(q);
      if (n.length < 2) return [];
      const list = S.bundle.dropNames.filter((x) => norm(x.l).includes(n) || norm(x.e).includes(n)).sort((a, b) => (norm(a.l).startsWith(n) ? 0 : 1) - (norm(b.l).startsWith(n) ? 0 : 1) || a.l.length - b.l.length).slice(0, 25);
      if ('credits'.startsWith(n)) list.unshift({ e: CREDITS, l: 'Crédits' });
      return list;
    },
    render: (x) => (x.e === CREDITS ? '<strong>Crédits</strong> <small class="muted">meilleures méthodes de farm</small>' : esc(x.l) + (S.idx.planetRes.has(x.e.toLowerCase()) ? ' <small class="muted">ressource de planète</small>' : '')),
    onPick: (x) => {
      location.hash = '#/farm/' + encodeURIComponent(x.e);
    },
  });
  const redraw = () => drawBody(el.querySelector('#farm-body'));
  el.querySelector('#farm-qty').addEventListener('change', (e) => {
    ui.qty = Math.max(1, +e.target.value || 1);
    redraw();
  });
  el.querySelector('#farm-sp').addEventListener('change', (e) => {
    ui.sp = e.target.checked;
    loadCache = new Map();
    redraw();
  });
  el.querySelectorAll('[data-b]').forEach((c) => c.addEventListener('change', () => {
    ui.b[c.dataset.b] = c.type === 'checkbox' ? c.checked : c.value;
    saveBonus();
    redraw();
  }));
  const body = el.querySelector('#farm-body');
  if (!ui.item) {
    body.innerHTML = '<div class="notice info">Tapez le nom d\'un objet (ou « Crédits ») pour voir toutes ses sources, triées par temps estimé.</div>';
    return;
  }
  if (ui.item === CREDITS || (ui.data && ui.data.item === ui.item)) {
    redraw();
    return;
  }
  const load = () => {
    body.innerHTML = '<div class="card muted">Recherche des sources…</div>';
    api.drops(ui.item).then((d) => {
      ui.data = d;
      redraw();
    }).catch((e) => {
      body.innerHTML = `<div class="notice bad">${esc(e.message)} <button class="small" id="farm-retry" style="margin-left:8px">Réessayer</button></div>`;
      body.querySelector('#farm-retry').addEventListener('click', load);
    });
  };
  load();
}

function drawBody(body) {
  if (ui.item === CREDITS) return drawCredits(body);
  const d = ui.data;
  if (!d) return;
  const isRes = S.idx.planetRes.has(ui.item.toLowerCase());
  const ms = missionSources(d.direct);
  const res = isRes ? resourceSources(S.idx.planetRes.get(ui.item.toLowerCase()).en) : [];
  const others = d.direct.filter((x) => x.kind !== 'mission' && x.kind !== 'relic');
  const relics = d.relics || [];
  const best = [
    ...ms.map((s) => ({ kind: 'Récompense', label: `${s.nodeL} (${planetFR(s.planet)})`, type: s.type, rate: s.rate, n: s.n })),
    ...res.slice(0, 5).map((s) => ({ kind: 'Pendant la mission', label: `${s.n.name} (${planetFR(s.n.planet)})`, type: s.n.type, rate: s.rate, n: s.n })),
  ].sort((a, b) => b.rate - a.rate);
  const top = best[0];

  if (!ms.length && !res.length && !others.length && !relics.length) {
    body.innerHTML = `<div class="notice">Aucune source connue pour « ${esc(d.itemL || ui.item)} » dans les tables de drop officielles. Il peut s'agir d'un objet de marché, d'une récompense de quête, de syndicat ou d'événement.</div>`;
    return;
  }
  const loot = lootSuggestions();
  const chips = resBonusChips();
  body.innerHTML = `
    ${/credit/i.test(ui.item) ? `<div class="notice info" style="margin-bottom:14px">Pour farmer des crédits en général, choisissez plutôt <a href="#/farm/${encodeURIComponent(CREDITS)}">Crédits</a> : méthodes connues (Profit-Taker, l'Index, secteurs sombres…) avec vos bonus.</div>` : ''}
    ${top ? `<div class="card" style="margin-bottom:14px">
      <h2>Meilleure méthode estimée</h2>
      <p><strong>${esc(top.label)}</strong> – ${esc(missionFR(top.type))} ${top.n ? `· ${esc(FACTIONS[top.n.faction]?.name || '')} niv. ${avgLevel(top.n)}` : ''} · <strong>${fmt(top.rate * 60, top.rate * 60 < 10 ? 2 : 0)}</strong> / heure · ${fmt(ui.qty)} en <strong>${duration(timeFor(top.rate))}</strong> (estimation).</p>
      ${top.n ? `<div id="best-loadout"><button class="small primary" id="calc-best">Équipement conseillé pour cette mission</button></div>` : ''}
      ${isRes ? `<p style="margin-top:8px"><small><strong>Warframes de butin :</strong> ${loot.map((x) => `<span class="chip ${x.owned ? 'good' : ''}" title="${esc(x.tip)}">${esc(x.name)}${x.owned ? ' ✓' : ''}</span>`).join(' ')}</small></p>` : ''}
    </div>` : ''}
    ${ms.length ? `<div class="card" style="margin-bottom:14px"><h2>Récompenses de fin de mission / rotations</h2>
      <div class="table-wrap"><table><thead><tr><th>Mission</th><th>Type</th><th>Rotations (chance)</th><th class="num">Par heure</th><th class="num">Temps pour ${fmt(ui.qty)}</th><th>Puissance</th></tr></thead><tbody>
      ${ms.slice(0, 40).map((s) => `<tr><td><strong>${esc(s.nodeL)}</strong> <small class="muted">${esc(planetFR(s.planet))}</small>${s.n ? `<br><small class="muted">${esc(FACTIONS[s.n.faction]?.name || '')} · niv. ${s.n.min != null ? (s.n.min + (ui.sp ? 100 : 0)) + '–' + (s.n.max + (ui.sp ? 100 : 0)) : '—'}</small>` : ''}</td>
        <td>${esc(missionFR(s.type))}</td>
        <td><div class="tag-list">${s.rots.map((r) => `<span class="chip">${r.rotation ? 'Rot. ' + r.rotation + ' ' : ''}${fmt(r.chance, 2)} %${r.qty > 1 ? ' ×' + fmt(r.qty) : ''}</span>`).join('')}</div></td>
        <td class="num">${fmt(s.rate * 60, s.rate * 60 < 10 ? 2 : 0)}</td>
        <td class="num">${duration(timeFor(s.rate))}</td>
        <td>${s.pw.label ? `<span class="chip ${s.pw.label === 'confortable' ? 'good' : s.pw.label.includes('difficile') ? 'bad' : ''}">${esc(s.pw.label)}</span>` : '<small class="muted">—</small>'}</td></tr>`).join('')}
      </tbody></table></div>
      <p class="muted" style="margin-top:8px"><small>Durées de référence : ${esc(Object.entries({ Survie: 5, Défense: 4.5, Interception: 3.5, Excavation: 2, Extermination: 4, Capture: 2.5, Espionnage: 6 }).map(([k, v]) => `${k} ${v} min`).join(', '))} par rotation/mission ; cycle A-A-B-C en mission infinie. Les missions « à éliminations » sont rallongées si votre meilleure arme met du temps à tuer l'ennemi de référence au niveau du nœud. Les boosters de ressources ne s'appliquent pas aux récompenses de fin de mission.</small></p></div>` : ''}
    ${res.length ? `<div class="card" style="margin-bottom:14px"><h2>Ressource trouvable pendant les missions</h2>
      <p class="muted"><small>${esc(S.idx.planetRes.get(ui.item.toLowerCase())?.loc || '')}. Débit indicatif pour une ressource ${esc({ common: 'commune', uncommon: 'peu commune', rare: 'rare', cryotic: 'd\'excavation' }[res[0].tier])} en solo${chips.length ? ', avec : ' : ', sans bonus.'}</small> ${chips.map((x) => `<span class="chip">${esc(x)}</span>`).join(' ')}</p>
      <div class="table-wrap"><table><thead><tr><th>Nœud</th><th>Type</th><th>Ennemis</th><th class="num">Par heure</th><th class="num">Temps pour ${fmt(ui.qty)}</th><th>Puissance</th></tr></thead><tbody>
      ${res.slice(0, 25).map((s) => `<tr><td><strong>${esc(s.n.name)}</strong> <small class="muted">${esc(planetFR(s.n.planet))}</small>${s.n.darkSector ? ' <span class="chip accent">Secteur sombre</span>' : ''}</td><td>${esc(missionFR(s.n.type))}${s.endless ? ' <span class="chip">infinie</span>' : ''}</td>
        <td>${esc(FACTIONS[s.n.faction]?.name || '—')} <small class="muted">niv. ${s.n.min != null ? (s.n.min + (ui.sp ? 100 : 0)) + '–' + (s.n.max + (ui.sp ? 100 : 0)) : '—'}</small></td>
        <td class="num">${fmt(s.rate * 60)}</td><td class="num">${duration(timeFor(s.rate))}</td>
        <td>${s.pw.label ? `<span class="chip ${s.pw.label === 'confortable' ? 'good' : s.pw.label.includes('difficile') ? 'bad' : ''}">${esc(s.pw.label)}</span>` : '<small class="muted">—</small>'}</td></tr>`).join('')}
      </tbody></table></div></div>` : ''}
    ${relics.length ? `<div class="card" style="margin-bottom:14px"><h2>Reliques contenant cet objet</h2>
      <table><thead><tr><th>Relique</th><th>Rareté</th><th class="num">Intacte</th><th class="num">Éclatante</th><th>Où l'obtenir</th><th class="num">Temps estimé</th></tr></thead><tbody>
      ${relics.sort((a, b) => Number(a.vaulted) - Number(b.vaulted) || (b.intact || 0) - (a.intact || 0)).map((r) => {
        const srcs = missionSources(r.sources);
        const bestSrc = srcs[0];
        const fissure = 5;
        const t = bestSrc ? ((1 / bestSrc.rate + fissure) / ((r.intact || 1) / 100)) * ui.qty : Infinity;
        return `<tr><td><a href="#/farm/${encodeURIComponent(r.relic)}"><strong>${esc(r.relicL || r.relic)}</strong></a></td><td>${esc(rarityFR(r.rarity))}</td>
          <td class="num">${fmt(r.intact, 2)} %</td><td class="num">${fmt(r.radiant, 2)} %</td>
          <td>${r.vaulted ? '<span class="chip bad">Coffre (vaulted) – marché / Varzia</span>' : srcs.slice(0, 3).map((s) => `<span class="chip">${esc(s.nodeL)} · ${esc(missionFR(s.type))}</span>`).join(' ')}</td>
          <td class="num">${r.vaulted ? '—' : duration(t)}</td></tr>`;
      }).join('')}
      </tbody></table><p class="muted" style="margin-top:8px"><small>Temps estimé = obtenir la relique sur la meilleure mission + ouvrir une fissure (~5 min) pour chaque tentative, avec la chance « Intacte ». Raffiner en Éclatante augmente la chance des objets rares.</small></p></div>` : ''}
    ${others.length ? `<div class="card"><h2>Autres sources (primes, ennemis, caches…)</h2>
      <table><tbody>${others.slice(0, 40).map((o) => `<tr><td>${esc(o.label)}</td><td class="num">${fmt(o.chance, 2)} %${o.qty > 1 ? ' ×' + fmt(o.qty) : ''}</td></tr>`).join('')}</tbody></table></div>` : ''}`;

  body.querySelector('#calc-best')?.addEventListener('click', () => {
    const box = body.querySelector('#best-loadout');
    box.innerHTML = '<small class="muted">Calcul en cours…</small>';
    setTimeout(() => {
      try {
        box.innerHTML = loadoutHtml(top.n.faction, avgLevel(top.n) - (ui.sp ? 100 : 0), top.type, ui.sp);
      } catch (e) {
        toast(e.message, 'bad');
      }
    }, 20);
  });
}
