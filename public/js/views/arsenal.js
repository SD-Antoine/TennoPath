// Page « Simulation d'arsenal » : arsenaux complets (un équipement par emplacement : warframe,
// trois armes, compagnon et son arme), enregistrés sous un nom de 12 caractères (50 au plus).
// Mods posés à la main (dans le simulateur de builds) ou automatiquement ; formas, réacteur ou
// catalyseur et adaptateur Exilus au choix, sans tenir compte de la maîtrise requise. Zaw,
// kitguns, MOA et molosses s'assemblent pièce par pièce. Les préréglages du jeu sont en lecture
// seule et servent de base (copie).
import { api } from '../api.js';
import { S, isOwnedItem } from '../state.js';
import { esc, fmt, pct, compact, thumb, openModal, toast, attachSearch, norm } from '../ui.js';
import { tr, lang } from '../i18n.js';
import { FACTIONS, weaponTypeFR } from '../engine/constants.js';
import { FRAME_PROFILES } from '../engine/frame.js';
import { COMPANION_PROFILES, COMPANION_KIND_FR } from '../engine/companion.js';
import { newBuild } from '../engine/build.js';
import { computeWeapon } from '../engine/weapon.js';
import { SLOTS, SLOT_BY_KEY, resolveItem, readPresets, slotStats, autoBuild, emptyBuild, setExilus, itemMR, modularParts, zawId, kitgunId, petId } from '../engine/arsenal.js';
import { editForArsenal } from './builder.js';

const st = {
  list: null,
  max: 50,
  nameMax: 12,
  presets: [],
  auto: { owned: true, maxRank: false, forma: 4, keepPol: false, faction: 'grineer', level: 100, sp: false, metric: 'effective', frameProfile: '', companionProfile: 'equilibre' },
};
let root = null;
let selId = null;

const current = () => st.list?.find((a) => a.id === selId) || st.presets.find((a) => a.id === selId) || null;
const isOwn = (a) => a && !a.game;
const KIND_LABEL = { zaw: 'Zaw', kitgun: 'Kitgun', moa: 'MOA', hound: 'Molosse' };

async function load() {
  try {
    const r = await api.arsenals();
    st.list = r.arsenals || [];
    st.max = r.max || 50;
    st.nameMax = r.nameMax || 12;
  } catch (e) {
    toast(e.message, 'bad');
    st.list = st.list || [];
  }
  try {
    st.presets = readPresets();
  } catch (e) {
    console.error(e);
    st.presets = [];
  }
}

export function render(el, args = []) {
  root = el;
  if (args[0]) selId = decodeURIComponent(args[0]);
  el.innerHTML = `
    <div class="page-head"><div><h1>Simulation d'arsenal</h1>
      <p>Composez des arsenaux complets : un équipement par emplacement, mods posés à la main ou automatiquement, formas, réacteur ou catalyseur et adaptateur Exilus au choix. Les préréglages du jeu servent de base.</p></div></div>
    <div class="ar-layout"><aside class="card ar-side" id="ar-side"></aside><section class="ar-main" id="ar-main"><div class="card muted">Chargement…</div></section></div>`;
  if (st.list) draw();
  load().then(() => {
    if (root !== el || !el.isConnected) return;
    if (!current()) selId = st.list[0]?.id || st.presets[0]?.id || null;
    draw();
  });
}

// --- Enregistrement ---------------------------------------------------------------------------
async function persist(a) {
  try {
    const saved = await api.saveArsenal(a);
    const i = st.list.findIndex((x) => x.id === saved.id);
    if (i >= 0) st.list[i] = saved;
    else st.list.push(saved);
    return saved;
  } catch (e) {
    toast(e.message, 'bad');
    return null;
  } finally {
    draw();
  }
}

const shortName = (n) => String(n || '').replace(/^#\d+\s*/, '').trim().slice(0, st.nameMax) || 'Arsenal';
function freeName(base) {
  const names = new Set((st.list || []).map((a) => a.name));
  if (!names.has(base)) return base;
  for (let i = 2; i < 99; i++) {
    const n = base.slice(0, st.nameMax - String(i).length - 1) + ' ' + i;
    if (!names.has(n)) return n;
  }
  return base;
}

async function create(fromSlots = {}, name = 'Arsenal') {
  if ((st.list?.length || 0) >= st.max) return toast(`Limite de ${st.max} arsenaux atteinte : supprimez-en un pour en créer un autre.`, 'bad');
  const slots = JSON.parse(JSON.stringify(fromSlots));
  const saved = await persist({ name: freeName(shortName(name)), slots });
  if (saved) location.hash = '#/arsenal/' + encodeURIComponent(saved.id);
}

// --- Affichage ----------------------------------------------------------------------------------
function draw() {
  // La zone de la page sert aussi aux autres pages : rien à faire si l'arsenal n'est plus affiché.
  if (!root?.isConnected || !root.querySelector('#ar-side')) return;
  root.querySelector('#ar-side').innerHTML = sideHtml();
  root.querySelector('#ar-main').innerHTML = mainHtml();
  bind();
}

function listItem(a) {
  const f = a.slots?.frame && resolveItem(a.slots.frame.itemId);
  return `<a class="ar-li ${a.id === selId ? 'on' : ''}" href="#/arsenal/${encodeURIComponent(a.id)}">${thumb(f?.img, 'xs')}<span translate="no">${esc(a.name)}</span></a>`;
}

function sideHtml() {
  const mine = st.list || [];
  return `<div class="row between"><h2 style="margin:0">Mes arsenaux</h2><small class="muted">${mine.length} / ${st.max}</small></div>
    <button class="primary ar-new" id="ar-new" ${mine.length >= st.max ? 'disabled' : ''}>Nouvel arsenal</button>
    <nav class="ar-nav">${mine.length ? mine.map(listItem).join('') : '<p class="muted"><small>Aucun arsenal pour l\'instant.</small></p>'}</nav>
    <h2 class="ar-side-title">Préréglages du jeu</h2>
    <p class="muted"><small>${S.inventoryRaw ? 'Lecture seule : copiez-en un pour le modifier.' : "Synchronisez l'inventaire pour les voir."}</small></p>
    <nav class="ar-nav">${st.presets.map(listItem).join('')}</nav>`;
}

function mainHtml() {
  const a = current();
  if (!a) return `<div class="card"><p class="muted" style="margin:0">Créez un arsenal avec « Nouvel arsenal »${st.presets.length ? ' ou copiez un préréglage du jeu' : ''}.</p></div>`;
  const own = isOwn(a);
  const full = (st.list?.length || 0) >= st.max;
  return `<div class="card ar-head">
      ${own
        ? `<label class="f ar-name">Nom de l'arsenal <small class="muted">(${st.nameMax} caractères max.)</small><input id="ar-name" maxlength="${st.nameMax}" value="${esc(a.name)}" translate="no"></label>`
        : `<div><h2 style="margin:0" translate="no">${esc(a.name)}</h2><span class="chip">Préréglage du jeu · lecture seule</span></div>`}
      <span class="spacer"></span>
      <button id="ar-copy" ${full ? `disabled title="Limite de ${st.max} arsenaux atteinte"` : ''}>${own ? 'Dupliquer' : 'Copier dans un nouvel arsenal'}</button>
      ${own ? '<button class="ghost" id="ar-del">Supprimer</button>' : ''}
    </div>
    ${a.game ? presetNotes(a) : ''}
    ${own ? autoHtml() : ''}
    <div class="ar-slots">${SLOTS.map((s) => slotHtml(a, s)).join('')}</div>
    <p class="muted"><small>Statistiques avec les mods posés, au rang 30, sans les bonus conditionnels, arcanes, éclats d'archonte ni rivens. DPS des armes : estimation contre ${esc(FACTIONS[st.auto.faction]?.name || '')} niveau ${st.auto.level}${st.auto.sp ? ' (Steel Path)' : ''} (réglage des mods automatiques).</small></p>`;
}

function presetNotes(a) {
  const n = a.notes || {};
  const bits = [];
  if (n.rivens) bits.push(n.rivens > 1 ? `${n.rivens} mods Riven non pris en compte` : 'Mod Riven non pris en compte');
  if (n.unknown) bits.push(n.unknown > 1 ? `${n.unknown} mods inconnus des données de l'appli` : "Mod inconnu des données de l'appli");
  if (n.missing?.length) bits.push(`Équipement inconnu : ${n.missing.join(', ')}`);
  return bits.length ? `<div class="notice" style="margin-bottom:14px"><small>${esc(bits.join(' · '))}</small></div>` : '';
}

function autoHtml() {
  const o = st.auto;
  const sel = (key, opts) => `<select data-auto="${key}">${opts.map(([v, l]) => `<option value="${esc(v)}" ${String(o[key]) === String(v) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  return `<details class="card ar-auto" ${o.open ? 'open' : ''}>
    <summary><strong>Mods automatiques</strong> <small class="muted">${o.owned ? 'mes mods' : 'tous les mods'} · ${o.forma} forma(s) max · ${esc(FACTIONS[o.faction]?.name || '')} niveau ${o.level}</small></summary>
    <div class="filters" style="margin-top:12px">
      <label class="f">Mods utilisés${sel('owned', [['true', 'Mes mods'], ['false', 'Tous les mods du jeu']])}</label>
      <label class="f">Formas max par équipement<input type="number" min="0" max="10" data-auto="forma" value="${o.forma}"></label>
      <label class="f">Ennemis visés (armes)${sel('faction', Object.entries(FACTIONS).map(([k, f]) => [k, f.name]))}</label>
      <label class="f">Niveau des ennemis<input type="number" min="1" max="9999" data-auto="level" value="${o.level}"></label>
      <label class="f">Objectif des armes${sel('metric', [['effective', 'DPS effectif contre ces ennemis'], ['burst', 'DPS en rafale']])}</label>
      <label class="f">Profil de la warframe${sel('frameProfile', [['', 'Selon la warframe'], ...Object.entries(FRAME_PROFILES).map(([k, p]) => [k, p.label])])}</label>
      <label class="f">Profil du compagnon${sel('companionProfile', Object.entries(COMPANION_PROFILES).map(([k, p]) => [k, p.label]))}</label>
    </div>
    <div class="row" style="margin-top:10px">
      <label class="chk"><input type="checkbox" data-auto="maxRank" ${o.maxRank ? 'checked' : ''}> mes mods au rang max</label>
      <label class="chk"><input type="checkbox" data-auto="keepPol" ${o.keepPol ? 'checked' : ''}> garder les polarités posées</label>
      <label class="chk"><input type="checkbox" data-auto="sp" ${o.sp ? 'checked' : ''}> Steel Path</label>
      <span class="spacer"></span>
      <button class="primary" id="ar-auto-all">Mods automatiques pour tout l'arsenal</button>
    </div>
    <p class="muted" style="margin:10px 0 0"><small>Armes : mods qui donnent le plus de dégâts contre les ennemis choisis, d'après le profil de chaque arme (chance et multiplicateur critiques, statut, part d'impact, de perforation et de tranchant, éléments face aux armures et santés de la faction). Warframe et compagnon : selon le profil choisi.</small></p>
  </details>`;
}

const dl = (rows) => `<dl class="ar-stats">${rows.map(([l, v]) => `<dt>${l}</dt><dd>${v}</dd>`).join('')}</dl>`;
function statsHtml(r) {
  if (r.frame) {
    const f = r.frame;
    return dl([['Santé', fmt(f.hp)], ['Boucliers', fmt(f.sh)], ['Armure', fmt(f.ar)], ['Énergie', fmt(f.en)], ['Puissance', pct(f.str)], ['Durée', pct(f.dur)], ['Portée', pct(f.rng)], ['Efficacité', pct(f.eff)]]);
  }
  if (r.companion) {
    const c = r.companion;
    return dl([['Santé', fmt(c.hp)], ['Boucliers', fmt(c.sh)], ['Armure', fmt(c.ar)], ['PV effectifs', fmt(c.ehp)]]);
  }
  const w = r.weapon;
  return dl([
    ['Chance critique', pct(w.cc, 1)], ['Multiplicateur critique', '×' + fmt(w.cd, 2)], ['Chance de statut', pct(w.sc, 1)],
    [r.item.group === 'melee' ? "Vitesse d'attaque" : 'Cadence', fmt(w.fr, 2)], ['DPS effectif', compact(w.vs.effective)],
  ]);
}

function modsHtml(b) {
  const list = [];
  if (b.special?.modId) list.push(['special', b.special]);
  if (b.exilus?.modId) list.push(['exilus', b.exilus]);
  b.slots.forEach((x) => x.modId && list.push(['regular', x]));
  const chips = list.map(([t, x]) => {
    const m = S.idx.mods[x.modId];
    if (!m) return '';
    const r = x.rank ?? m.max ?? 0;
    const where = t === 'exilus' ? 'Exilus' : t === 'special' ? (b.kind === 'frame' ? 'Aura' : 'Posture') : '';
    return `<span class="chip ar-mod ${t}" data-mc="${esc(m.id)}" data-mc-rank="${r}">${where ? `<small>${where}</small> ` : ''}${esc(m.name)}${m.max ? ` <small>${r}/${m.max}</small>` : ''}</span>`;
  }).join('');
  return chips || '<small class="muted">Aucun mod.</small>';
}

function slotHtml(a, s) {
  const own = isOwn(a);
  const slot = a.slots?.[s.key];
  let r = null;
  try {
    r = slot ? slotStats(s.key, slot, a, st.auto) : null;
  } catch (e) {
    console.error(e);
  }
  const item = r?.item;
  if (!slot || !item) {
    return `<div class="card ar-slot empty" data-slot="${s.key}">
      <div class="ar-slot-head"><h3>${s.label}</h3></div>
      <p class="muted">${slot ? "Équipement inconnu des données de l'appli." : 'Aucun équipement.'}${s.key === 'robotic' ? '<br><small>Pour une sentinelle, un MOA ou un molosse.</small>' : ''}</p>
      ${own ? `<div class="row ar-btns"><button class="small primary" data-act="pick">Choisir…</button>${slot ? '<button class="small ghost" data-act="remove">Retirer</button>' : ''}</div>` : ''}
    </div>`;
  }
  const b = slot.build;
  const cap = r.cap;
  const over = cap.used > cap.capacity;
  const mr = itemMR(item);
  const myMr = S.player?.mr;
  const sub = item.modular ? `${KIND_LABEL[item.modular.kind] || ''} : ${item.modular.parts.join(' · ')}` : slot.custom && slot.custom !== item.name ? item.name : '';
  const reactorName = s.kind === 'weapon' ? 'Catalyseur Orokin' : 'Réacteur Orokin';
  return `<div class="card ar-slot" data-slot="${s.key}">
    <div class="ar-slot-head"><h3>${s.label}</h3>${mr && myMr != null && mr > myMr ? `<span class="chip warn" title="Maîtrise requise pour l'équiper en jeu">MR ${mr} requis</span>` : ''}</div>
    <div class="ar-item">${thumb(item.img)}<div><strong translate="no">${esc(slot.custom || item.name)}</strong>${sub ? `<div class="muted ar-sub">${esc(sub)}</div>` : ''}</div></div>
    ${statsHtml(r)}
    <div class="ar-cap ${over ? 'over' : ''}"><span>Capacité <strong>${cap.used} / ${cap.capacity}</strong></span><span>Formas : <strong>${cap.forma}</strong>${cap.umbra ? ` + ${cap.umbra} Umbra` : ''}</span></div>
    ${own
      ? `<div class="ar-toggles">
          <label class="chk"><input type="checkbox" data-flag="reactor" ${b.reactor ? 'checked' : ''}> ${reactorName}</label>
          ${s.kind !== 'companion' ? `<label class="chk"><input type="checkbox" data-flag="exilus" ${b.exilus ? 'checked' : ''}> Adaptateur Exilus</label>` : ''}
        </div>`
      : `<div class="ar-toggles muted"><small>${b.reactor ? reactorName : (s.kind === 'weapon' ? 'Sans catalyseur Orokin' : 'Sans réacteur Orokin')}${s.kind !== 'companion' ? ` · ${b.exilus ? 'Exilus débloqué' : 'sans adaptateur Exilus'}` : ''}</small></div>`}
    <div class="ar-mods">${modsHtml(b)}</div>
    ${over ? '<p class="bad ar-warn"><small>Capacité dépassée : ajoutez des formas ou retirez des mods.</small></p>' : ''}
    <div class="row ar-btns">
      ${own
        ? `<button class="small primary" data-act="edit">Modifier les mods</button>
          <button class="small" data-act="auto">Mods auto</button>
          <button class="small ghost" data-act="clear">Vider</button>
          <span class="spacer"></span>
          <button class="small ghost" data-act="pick">Changer</button>
          <button class="small ghost" data-act="remove" title="Retirer l'équipement" aria-label="Retirer l'équipement">×</button>`
        : '<button class="small" data-act="view">Ouvrir dans le simulateur de builds</button>'}
    </div>
  </div>`;
}

// --- Actions --------------------------------------------------------------------------------------
function bind() {
  const side = root.querySelector('#ar-side');
  side.querySelector('#ar-new')?.addEventListener('click', () => create({}, 'Arsenal'));
  const main = root.querySelector('#ar-main');
  const a = current();
  if (!a) return;
  main.querySelector('#ar-copy')?.addEventListener('click', () => {
    const slots = {};
    for (const [k, v] of Object.entries(a.slots || {})) if (v) slots[k] = { itemId: v.itemId, build: v.build, custom: v.custom || null };
    create(slots, a.name);
  });
  main.querySelector('#ar-del')?.addEventListener('click', async () => {
    if (!confirm(tr(`Supprimer l'arsenal « ${a.name} » ?`))) return;
    try {
      await api.deleteArsenal(a.id);
      st.list = st.list.filter((x) => x.id !== a.id);
      selId = st.list[0]?.id || st.presets[0]?.id || null;
      location.hash = '#/arsenal' + (selId ? '/' + encodeURIComponent(selId) : '');
      draw();
    } catch (e) {
      toast(e.message, 'bad');
    }
  });
  main.querySelector('#ar-name')?.addEventListener('change', (e) => {
    const n = e.target.value.replace(/\s+/g, ' ').trim().slice(0, st.nameMax);
    if (!n) {
      e.target.value = a.name;
      return toast('Donnez un nom à l\'arsenal.', 'bad');
    }
    a.name = n;
    persist(a);
  });
  // Réglages des mods automatiques (gardés pendant la session)
  const details = main.querySelector('.ar-auto');
  details?.addEventListener('toggle', () => (st.auto.open = details.open));
  main.querySelectorAll('[data-auto]').forEach((inp) => inp.addEventListener('change', () => {
    const k = inp.dataset.auto;
    if (inp.type === 'checkbox') st.auto[k] = inp.checked;
    else if (inp.type === 'number') st.auto[k] = Math.max(+inp.min || 0, Math.min(+inp.max || 9999, Math.round(+inp.value || 0)));
    else st.auto[k] = k === 'owned' ? inp.value === 'true' : inp.value;
    draw();
  }));
  main.querySelector('#ar-auto-all')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = 'Calcul…';
    await new Promise((r) => setTimeout(r, 30));
    let n = 0;
    for (const s of SLOTS) {
      const slot = a.slots?.[s.key];
      if (!slot || !resolveItem(slot.itemId)) continue;
      try {
        slot.build = autoBuild(s.key, slot, a, st.auto);
        n++;
      } catch (err) {
        console.error(err);
      }
    }
    if (n) {
      await persist(a);
      toast(`Mods automatiques posés sur ${n} équipement(s).`);
    } else draw();
  });
  main.querySelectorAll('.ar-slot').forEach((card) => {
    const key = card.dataset.slot;
    const s = SLOT_BY_KEY[key];
    const slot = a.slots?.[key];
    card.querySelectorAll('[data-flag]').forEach((inp) => inp.addEventListener('change', () => {
      const item = resolveItem(slot.itemId);
      if (inp.dataset.flag === 'reactor') slot.build.reactor = inp.checked;
      else setExilus(slot.build, item, inp.checked);
      persist(a);
    }));
    card.querySelectorAll('[data-act]').forEach((btn) => btn.addEventListener('click', async () => {
      const act = btn.dataset.act;
      if (act === 'pick') return openPicker(a, key);
      if (act === 'remove') {
        a.slots = { ...a.slots, [key]: null };
        return persist(a);
      }
      if (act === 'clear') {
        for (const x of [slot.build.special, slot.build.exilus, ...slot.build.slots]) if (x) Object.assign(x, { modId: null, rank: null });
        return persist(a);
      }
      if (act === 'auto') {
        btn.disabled = true;
        btn.textContent = 'Calcul…';
        await new Promise((r) => setTimeout(r, 30));
        try {
          slot.build = autoBuild(key, slot, a, st.auto);
        } catch (err) {
          console.error(err);
          toast(err.message, 'bad');
        }
        return persist(a);
      }
      if (act === 'edit' || act === 'view') {
        editForArsenal({ arsenalId: a.id, arsenalName: a.name, slot: key, slotLabel: s.label, itemId: slot.itemId, build: slot.build, readOnly: act === 'view' });
      }
    }));
  });
}

// --- Choix d'un équipement ----------------------------------------------------------------------
function candidates(key, q, ownedOnly) {
  const s = SLOT_BY_KEY[key];
  const n = norm(q);
  let pool;
  if (s.kind === 'frame') pool = S.bundle.frames;
  else if (s.kind === 'companion') pool = (S.bundle.companions || []).filter((c) => !c.modular);
  else pool = S.bundle.weapons.filter((w) => w.cat === s.cat);
  return pool
    .filter((x) => (!n || norm(x.name).includes(n) || norm(x.en).includes(n)) && (!ownedOnly || isOwnedItem(x.id)))
    .sort((a, b) => (norm(a.name).startsWith(n) ? 0 : 1) - (norm(b.name).startsWith(n) ? 0 : 1) || a.name.localeCompare(b.name));
}

function setItem(a, key, id) {
  const item = resolveItem(id);
  if (!item) return toast('Équipement introuvable.', 'bad');
  a.slots = { ...a.slots, [key]: { itemId: item.id, build: emptyBuild(item, key) } };
  persist(a);
}

function openPicker(a, key) {
  const s = SLOT_BY_KEY[key];
  let ownedOnly = false;
  const asm = key === 'melee' ? [['zaw', 'Assembler un Zaw']] : key === 'primary' || key === 'secondary' ? [['kitgun', 'Assembler un kitgun']] : key === 'companion' ? [['pet', 'Assembler un MOA ou un molosse']] : [];
  const close = openModal(`
    <h2>${esc(s.label)}</h2>
    <div class="row"><div style="flex:1;min-width:220px"><input id="pk-search" placeholder="Rechercher un équipement…" style="width:100%"></div>
      <label class="chk"><input type="checkbox" id="pk-owned"> Mes équipements uniquement</label></div>
    ${asm.length ? `<div class="row" style="margin-top:10px">${asm.map(([k, l]) => `<button class="small" data-asm="${k}">${l}…</button>`).join('')}</div>` : ''}
    <p class="muted"><small>Tous les équipements du jeu sont proposés, quelle que soit la maîtrise requise.</small></p>
    <div class="row" style="justify-content:flex-end"><button data-close>Annuler</button></div>`, {
    onMount: (m) => {
      const input = m.querySelector('#pk-search');
      m.querySelector('#pk-owned').addEventListener('change', (e) => {
        ownedOnly = e.target.checked;
        input.dispatchEvent(new Event('input'));
      });
      attachSearch(input, {
        max: 40,
        source: (q) => candidates(key, q, ownedOnly),
        render: (x) => `${thumb(x.img)} <span>${esc(x.name)}</span> <small class="muted">${s.kind === 'frame' ? 'Warframe' : s.kind === 'companion' ? esc(COMPANION_KIND_FR[x.kind] || 'Compagnon') : esc(weaponTypeFR(x.type))}${x.mr ? ' · MR ' + x.mr : ''}</small>${isOwnedItem(x.id) ? ' <span class="chip good">possédé</span>' : ''}`,
        onPick: (x) => {
          close();
          setItem(a, key, x.id);
        },
      });
      m.querySelectorAll('[data-asm]').forEach((b) => b.addEventListener('click', () => {
        close();
        openAssembler(a, key, b.dataset.asm);
      }));
      input.focus();
    },
  });
}

// --- Assemblage des équipements modulaires ----------------------------------------------------------
// Toutes les pièces sont obligatoires, comme en jeu. Gyroscopes (MOA) et stabilisateurs (molosses)
// ne changent pas les statistiques et ne sont pas proposés ; les supports de MOA non plus.
const ASM = {
  zaw: { title: 'Assembler un Zaw', parts: [['strike', 'Frappe'], ['grip', 'Poignée'], ['link', 'Lien']] },
  // « Chargeur » (Loader) : traduit à part, le dictionnaire le rend par « Magazine » ailleurs.
  kitgun: { title: 'Assembler un kitgun', parts: [['chamber', 'Chambre'], ['kgrip', 'Poignée'], ['loader', 'Chargeur', 'Loader']] },
  pet: { title: 'Assembler un MOA ou un molosse', parts: [['head', 'Modèle'], ['core', 'Noyau'], ['bracket', 'Support']] },
};

function partOptions(kind, k, headKind) {
  if (k === 'head') {
    // « Lambeo Moa », « Molosse Bhaira » : le genre n'est ajouté que s'il manque au nom.
    return (S.bundle.companions || []).filter((c) => c.kind === 'moa' || c.kind === 'hound').map((c) => {
      const kindName = tr(COMPANION_KIND_FR[c.kind] || c.kind);
      const named = c.name.toLowerCase().split(/[\s-]+/).some((w) => w === c.kind || w === kindName.toLowerCase());
      return { uid: c.id, n: named ? c.name : `${c.name} (${kindName})` };
    });
  }
  let list = modularParts(k);
  if (kind === 'pet') {
    const moa = headKind === 'moa';
    list = list.filter((p) => (k === 'core' ? !!p.pct === moa : /MoaPet/i.test(p.uid) === moa));
  }
  return list;
}

function asmId(kind, key, v) {
  if (kind === 'zaw') return zawId(v.strike, v.grip, v.link);
  if (kind === 'kitgun') return kitgunId(key, v.chamber, v.kgrip, v.loader);
  return petId(v.head, v.core, v.bracket);
}

function asmPreview(kind, key, v) {
  const item = resolveItem(asmId(kind, key, v));
  if (!item) return '<p class="muted">Choisissez les pièces.</p>';
  if (kind === 'pet') return dl([['Santé', fmt(item.hp)], ['Boucliers', fmt(item.sh)], ['Armure', fmt(item.ar)]]);
  const w = computeWeapon(item, newBuild(item, 'weapon'), S.idx.mods, { faction: 'none', level: 1, conds: {} });
  const total = Object.values(item.dmg || {}).reduce((x, y) => x + y, 0);
  return dl([
    ['Dégâts', fmt(total, 1)], ['Chance critique', pct(item.cc, 1)], ['Multiplicateur critique', '×' + fmt(item.cd, 2)],
    ['Chance de statut', pct(item.sc, 1)], [item.group === 'melee' ? "Vitesse d'attaque" : 'Cadence', fmt(item.fr, 2)], ['DPS brut', compact(w.total)],
  ]) + (item.type ? `<small class="muted">${esc(weaponTypeFR(item.type))}</small>` : '');
}

function openAssembler(a, key, kind) {
  const def = ASM[kind];
  // Pièces de l'équipement déjà posé, s'il est du même genre.
  const curId = a.slots?.[key]?.itemId || '';
  const curParts = curId.startsWith('@' + kind + '|') ? curId.split('|').slice(kind === 'kitgun' ? 2 : 1) : [];
  const v = {};
  def.parts.forEach(([k], i) => (v[k] = curParts[i] || ''));
  const close = openModal(`
    <h2>${esc(def.title)}</h2>
    <p class="muted"><small>Toutes les pièces du jeu, possédées ou non. Les statistiques se mettent à jour à chaque choix.</small></p>
    <div class="ar-asm"><div class="ar-asm-parts" id="asm-parts"></div><div class="ar-asm-prev" id="asm-prev"></div></div>
    <div class="row" style="justify-content:flex-end;margin-top:12px"><button data-close>Annuler</button><button class="primary" id="asm-ok">Utiliser</button></div>`, {
    onMount: (m) => {
      const paint = () => {
        // Pièces dans l'ordre : le modèle (MOA ou molosse) détermine les noyaux et supports proposés.
        m.querySelector('#asm-parts').innerHTML = def.parts.map(([k, label, en]) => {
          const opts = partOptions(kind, k, kind === 'pet' ? S.idx.companions[v.head]?.kind : null);
          if (!opts.some((o) => o.uid === v[k])) v[k] = opts[0]?.uid || '';
          if (!opts.length) return '';
          return `<label class="f">${en && lang() === 'en' ? en : label}<select data-part="${k}">${opts.map((o) => `<option value="${esc(o.uid)}" ${o.uid === v[k] ? 'selected' : ''}>${esc(o.n)}</option>`).join('')}</select></label>`;
        }).join('');
        m.querySelector('#asm-prev').innerHTML = asmPreview(kind, key, v);
        m.querySelectorAll('[data-part]').forEach((sel) => sel.addEventListener('change', () => {
          v[sel.dataset.part] = sel.value;
          paint();
        }));
      };
      paint();
      m.querySelector('#asm-ok').addEventListener('click', () => {
        const id = asmId(kind, key, v);
        if (!resolveItem(id)) return toast('Assemblage incomplet.', 'bad');
        close();
        setItem(a, key, id);
      });
    },
  });
}
