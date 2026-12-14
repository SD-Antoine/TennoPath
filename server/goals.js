// Objectifs détaillés de la liste à faire. Pour un objet à fabriquer (warframe, arme, compagnon…) :
// maîtrise requise, quêtes et jonctions à terminer, schémas obtenus ou à obtenir et matériaux
// nécessaires pour chacun. Tout est recalculé depuis l'inventaire synchronisé.
import { dataState, dropsForItem } from './data.js';
import { countOwned, questStatus, computeTodos, STATS } from './progress.js';
import { planetFR } from '../public/js/engine/constants.js';
import { tr, locale, lang } from '../public/js/i18n.js';

// Parties affichées sur l'overlay, réglables pour chaque objectif.
export const OV_KEYS = ['show', 'mastery', 'quests', 'bps', 'mats', 'done'];
export const OV_DEFAULT = { show: true, mastery: false, quests: true, bps: true, mats: true, done: false };

// Jonctions de la carte stellaire (nom dans l'inventaire : <Départ>To<Arrivée>Junction).
const JUNCTIONS = [
  ['Earth', 'Venus'], ['Venus', 'Mercury'], ['Earth', 'Mars'], ['Mars', 'Phobos'], ['Mars', 'Ceres'],
  ['Ceres', 'Jupiter'], ['Jupiter', 'Europa'], ['Jupiter', 'Saturn'], ['Saturn', 'Uranus'],
  ['Uranus', 'Neptune'], ['Neptune', 'Pluto'], ['Pluto', 'Eris'], ['Eris', 'Sedna'],
];
// Lieux ouverts par une quête plutôt que par une jonction.
const QUEST_PLACES = {
  Lua: '/Lotus/Types/Keys/OrokinMoonQuest/OrokinMoonQuestKeyChain',
  'Kuva Fortress': '/Lotus/Types/Keys/WarWithinQuest/WarWithinQuestKeyChain',
  Deimos: '/Lotus/Types/Keys/InfestedMicroplanetQuest/InfestedMicroplanetQuestKeyChain',
  Zariman: '/Lotus/Types/Keys/ZarimanQuest/ZarimanQuestKeyChain',
};
const FRAME_LIKE = new Set(['Warframe', 'Compagnon', 'Sentinelle', 'Archwing', 'Necramech']);

// Nombres au format de la langue de l'interface
const nf = { format: (x) => new Intl.NumberFormat(locale(), { maximumFractionDigits: 1 }).format(x) };
const pctTxt = (x) => nf.format(x).replace(/\s/g, ' ') + (lang() === 'en' ? '%' : ' %');
const prettify = (uid) => String(uid).split('/').pop().replace(/([a-z])([A-Z])/g, '$1 $2');
const isComp = (uid) => /\/Recipes\//.test(uid) && !/Blueprint$/.test(uid);

// Liste complète : objectifs détaillés + objectifs simples (objets, quêtes, valeurs, libres).
export function computeTodoList(list, inv, prof, bundle) {
  const base = computeTodos(list, inv, prof, bundle);
  return base.map((t) => (t.type === 'goal' ? computeGoal(t, inv, prof, bundle) : t));
}

// Planètes accessibles d'après les missions terminées et les jonctions franchies.
function accessOf(inv, bundle) {
  const done = new Set((inv.Missions || []).map((m) => m.Tag));
  const planetOf = new Map((bundle?.nodes || []).map((n) => [n.id, n.planet]));
  const planets = new Set(['Earth']);
  for (const tag of done) {
    const p = planetOf.get(tag);
    if (p) planets.add(p);
  }
  for (const [a, b] of JUNCTIONS) if (done.has(`${a}To${b}Junction`)) planets.add(b);
  const nodeOf = new Map((bundle?.nodes || []).map((n) => [`${n.planet}/${n.en}`, n]));
  return { done, planets, nodeOf };
}

function planetOpen(planet, A, inv) {
  if (A.planets.has(planet)) return true;
  if (QUEST_PLACES[planet]) return questStatus(inv, QUEST_PLACES[planet]).done;
  return !JUNCTIONS.some(([, b]) => b === planet) ? null : false; // null : on ne sait pas
}

// Étapes pour ouvrir une planète : jonctions à franchir depuis la dernière planète atteinte.
function unlockSteps(planet, A, inv) {
  const steps = [];
  let to = planet;
  for (let guard = 0; guard < 20 && planetOpen(to, A, inv) === false; guard++) {
    if (QUEST_PLACES[to]) {
      steps.unshift({ kind: 'quest', id: QUEST_PLACES[to] });
      break;
    }
    const j = JUNCTIONS.find(([, b]) => b === to);
    if (!j) break;
    steps.unshift({ kind: 'junction', from: j[0], to: j[1] });
    to = j[0];
  }
  return steps;
}

// Libellés des tables de drop sans planète (« Sanctuary Onslaught, Rotation A »).
const PLACE_FR = { 'Sanctuary Onslaught': 'Assaut du Sanctuaire', 'Elite Sanctuary Onslaught': "Assaut d'élite du Sanctuaire" };
function placeFR(label) {
  const s = String(label || '').replace(/<\/?b>/g, '');
  const m = s.match(/^(.+), Rotation ([A-C])$/);
  const fr = lang() !== 'en';
  if (m) return `${(fr && PLACE_FR[m[1]]) || m[1]} · rot. ${m[2]}`;
  return (fr && PLACE_FR[s]) || s;
}

// Sources d'un schéma ou d'une pièce, de la plus pratique à la moins pratique.
function sourceOf(uid, ctx) {
  const { C, items, inv, A } = ctx;
  const en = C.en.get(uid) || items[uid]?.e || null;
  const src = { en, href: null, text: null, kind: null, more: 0, lock: null };
  const buy = C.recipes.get(uid)?.buy || null;
  const d = en ? dropsForItem(en) : null;
  const missions = (d?.direct || []).filter((x) => x.kind === 'mission');
  const bounties = (d?.direct || []).filter((x) => x.kind === 'bounty');
  const relics = (d?.relics || []).filter((r) => !r.vaulted);
  const vaulted = (d?.relics || []).filter((r) => r.vaulted);
  // Offrandes de Cephalon Simaris : schémas donnés par une quête ou une jonction, rachetables
  // ensuite contre de la réputation (« Cephalon Simaris, Complete The Glast Gambit »).
  const simaris = [];
  const other = [];
  for (const x of d?.direct || []) {
    if (x.kind !== 'other') continue;
    const m = String(x.label).match(/^Cephalon Simaris, (?:Complete|Unlock through) (.+?)(?: \(Quest\))?$/i);
    if (m) simaris.push(m[1]);
    else other.push(x);
  }
  const total = missions.length + bounties.length + other.length + relics.length + vaulted.length;
  if (total) src.href = '#/missions/trouver/' + encodeURIComponent(en);
  // Quête ou jonction qui donne l'objet
  let qid = C.questFor.get(uid) || null;
  let junction = null;
  for (const what of simaris) {
    const q = ctx.questByEn.get(what.toLowerCase());
    if (q && !qid) qid = q;
    const j = what.match(/^(\w+) Junction$/);
    if (j) junction = JUNCTIONS.find(([, b]) => b === j[1]) || null;
  }
  const qDone = !!qid && !!inv && questStatus(inv, qid).done;
  const jDone = !!junction && !!A && A.done.has(`${junction[0]}To${junction[1]}Junction`);
  const qName = qid ? C.questNames[qid] || prettify(qid) : null;
  if (qid && !qDone) {
    src.kind = 'quest';
    src.quest = qid;
    src.text = `Quête « ${qName} »`;
    src.short = 'quête';
  } else if (junction && !jDone) {
    src.kind = 'junction';
    src.junction = junction;
    src.text = `Jonction ${planetFR(junction[0])} → ${planetFR(junction[1])}`;
    src.short = 'jonction';
  } else if (buy) {
    src.kind = 'market';
    src.text = `Marché du jeu : ${nf.format(buy).replace(/\s/g, ' ')} crédits`;
    src.short = 'marché';
  } else if (qid || junction || simaris.length) {
    // Déjà reçu une fois : à racheter chez Cephalon Simaris (Relais), contre de la réputation.
    src.kind = 'simaris';
    src.text = `Offrandes de Cephalon Simaris (${qid ? `quête « ${qName} » terminée` : junction ? `jonction ${planetFR(junction[1])} franchie` : simaris[0]})`;
    src.short = 'Simaris';
  } else if (missions.length) {
    // Les missions accessibles d'abord, puis la meilleure chance. Les contrats (primes) des
    // zones ouvertes sont rangés par les tables de drop comme des missions.
    const open = (x) => (A ? planetOpen(x.planet, A, inv) !== false : true);
    const best = missions.slice().sort((a, b) => open(b) - open(a) || b.chance - a.chance)[0];
    const lvl = /Bounty/i.test(best.type) ? (String(best.type).match(/(\d+)\s*-\s*(\d+)/) || []) : null;
    const where = lvl ? `Contrat de ${best.nodeL}${lvl[1] ? ` (niv. ${lvl[1]}–${lvl[2]})` : ''}` : `${best.nodeL} (${planetFR(best.planet)})`;
    src.kind = 'mission';
    src.text = `${where}${best.rotation ? ' · rot. ' + best.rotation : ''} · ${pctTxt(best.chance)}`;
    src.short = `${lvl ? 'Contrat ' + best.nodeL : best.nodeL}${best.rotation ? ' · rot. ' + best.rotation : ''}`;
    if (A && !open(best)) src.lock = { planet: best.planet, steps: unlockSteps(best.planet, A, inv) };
    else if (A) {
      const node = A.nodeOf.get(`${best.planet}/${best.node}`);
      if (node && !A.done.has(node.id)) src.reach = true; // planète ouverte, nœud pas encore atteint
    }
  } else if (relics.length) {
    const best = relics.slice().sort((a, b) => (b.intact || 0) - (a.intact || 0))[0];
    src.kind = 'relic';
    src.text = `${best.relicL} · ${pctTxt(best.intact || 0)}${best.radiant ? ' (éclatante : ' + pctTxt(best.radiant) + ')' : ''}`;
    src.short = best.relicL;
  } else if (vaulted.length) {
    src.kind = 'vaulted';
    src.text = 'Reliques retirées du jeu : échange avec d\'autres joueurs';
    src.short = 'échange';
  } else if (bounties.length) {
    const best = bounties.slice().sort((a, b) => b.chance - a.chance)[0];
    src.kind = 'bounty';
    // « Vox Solaris, Agent » : offrande d'un syndicat, à partir d'un rang de réputation
    const syn = String(best.label).match(/^([^,/]+), ([^,]+)$/);
    const label = syn && !/Rotation|Bounty/i.test(best.label) ? `${syn[1]} (rang ${syn[2]})` : placeFR(best.label);
    src.text = `${label}${best.chance != null && best.chance < 100 ? ' · ' + pctTxt(best.chance) : ''}`;
    src.short = /Bounty/i.test(best.label) ? 'contrat' : syn ? syn[1] : label;
  } else if (other.length) {
    const best = other.slice().sort((a, b) => b.chance - a.chance)[0];
    src.kind = 'other';
    src.text = `${placeFR(best.label)}${best.chance != null && best.chance < 100 ? ' · ' + pctTxt(best.chance) : ''}`;
    src.short = placeFR(best.label).replace(/ · rot\. [A-C]$/, '');
  } else {
    src.kind = 'unknown';
    src.text = 'Source absente des tables de drop (recherche du dojo, syndicat, événement…)';
    src.short = 'source inconnue';
  }
  src.more = Math.max(0, total - (src.kind === 'mission' || src.kind === 'relic' || src.kind === 'bounty' || src.kind === 'other' ? 1 : 0));
  return src;
}

function questRow(qid, ctx) {
  const { C, inv } = ctx;
  const info = C.quests.get(qid);
  const qk = (inv?.QuestKeys || []).find((k) => k.ItemType === qid);
  const st = inv ? questStatus(inv, qid) : null;
  const stages = info?.stages || null;
  const reached = qk?.Progress?.length || 0;
  const doneStages = st?.done ? stages || reached : Math.max(0, reached - 1);
  const missions = info?.keyed.length || 0;
  const missionsDone = info ? info.keyed.filter((i) => i < doneStages).length : null;
  return {
    kind: 'quest',
    id: qid,
    name: C.questNames[qid] || prettify(qid),
    known: !!inv,
    done: !!st?.done,
    state: st?.state || 'unknown',
    started: reached > 0,
    stage: stages ? Math.min(stages, reached) : reached,
    stages,
    missions,
    missionsDone,
    pct: st?.done ? 1 : missions ? missionsDone / missions : stages ? doneStages / stages : 0,
    why: [],
  };
}

export function computeGoal(t, inv, prof, bundle) {
  const C = dataState.crafting;
  const items = bundle?.items || {};
  const it = items[t.ref] || {};
  const out = {
    ...t,
    ov: { ...OV_DEFAULT, ...(t.ov || {}) },
    name: it.n || t.label || prettify(t.ref),
    img: it.i || null,
    cat: it.c || null,
    known: !!inv,
    done: !!t.manualDone,
    pct: 0,
    quests: [],
    parts: [],
    mastery: null,
    got: 0,
    total: 0,
  };
  const bp = C?.byResult.get(t.ref);
  const rec = bp && C.recipes.get(bp);
  if (!rec) {
    out.unavailable = true;
    return out;
  }
  const A = inv ? accessOf(inv, bundle) : null;
  const questByEn = new Map((bundle?.quests || []).map((q) => [String(q.en || '').toLowerCase().replace(/ \(quest\)$/, ''), q.id]));
  const ctx = { C, items, inv, A, questByEn };
  const have = (uid) => (inv ? countOwned(inv, uid) || 0 : null);
  const pendingList = inv?.PendingRecipes || [];
  const pending = new Set(pendingList.map((p) => p.ItemType));
  const credits = inv ? inv.RegularCredits ?? 0 : null;
  const owned = inv ? have(t.ref) >= 1 : false;
  // Objet en cours de fabrication dans la fonderie : ses composants sont déjà utilisés.
  const inFoundry = !owned && pending.has(bp);
  if (inFoundry) {
    const p = pendingList.find((x) => x.ItemType === bp);
    const at = +(p?.CompletionDate?.$date?.$numberLong ?? p?.CompletionDate?.$date ?? 0);
    out.foundry = { at: at > 0 ? at : null };
  }
  out.owned = owned;
  out.buildTime = rec.time;

  const matRow = (uid, n) => {
    const h = uid === '@credits' ? credits : have(uid);
    const x = items[uid];
    return {
      uid,
      name: uid === '@credits' ? 'Crédits' : isComp(uid) ? partName(uid) : x?.n || C.en.get(uid) || prettify(uid),
      img: x?.i || null,
      need: n,
      have: h,
      ok: h != null && h >= n,
      en: uid === '@credits' ? '@credits' : C.en.get(uid) || x?.e || null,
      goal: x?.cr && !isComp(uid) ? uid : null, // ingrédient qui peut devenir son propre objectif
      comp: isComp(uid),
    };
  };
  const matsOf = (r) => [...r.ing.map((g) => matRow(g.uid, g.n)), ...(r.credits ? [matRow('@credits', r.credits)] : [])];
  // « Neuroptiques » pour une pièce de l'objet ; « Volt - Neuroptiques » pour celle d'un autre.
  const partName = (uid) => {
    const n = items[uid]?.n || C.en.get(uid) || prettify(uid);
    const own = C.owner?.get(uid);
    const sep = lang() === 'en' ? ' ' : ' - '; // « Nidus Neuroptics » / « Nidus - Neuroptiques »
    if (own && own !== t.ref && items[own]?.n && !n.startsWith(items[own].n + sep) && sep === ' - ') return `${items[own].n} - ${n.split(' - ').pop()}`;
    return (!own || own === t.ref) && n.startsWith(out.name + sep) ? n.slice(out.name.length + sep.length) : n;
  };
  const stateOf = (bpUid, built) => (built ? 'built' : bpUid && pending.has(bpUid) ? 'pending' : bpUid && inv && have(bpUid) >= 1 ? 'owned' : 'todo');

  // Schéma principal (ses matériaux comprennent les composants), puis composants.
  const parts = [{ kind: 'main', uid: bp, name: 'Schéma principal', state: stateOf(bp, owned), source: null, mats: matsOf(rec) }];
  for (const g of rec.ing) {
    if (!isComp(g.uid)) continue;
    const built = owned || inFoundry || (inv ? have(g.uid) >= g.n : false);
    const cbp = C.byResult.get(g.uid);
    const crec = cbp && C.recipes.get(cbp);
    if (crec) parts.push({ kind: 'bp', uid: cbp, comp: g.uid, n: g.n, name: partName(g.uid), state: stateOf(cbp, built), source: null, mats: matsOf(crec) });
    else parts.push({ kind: 'part', uid: g.uid, comp: g.uid, n: g.n, name: partName(g.uid), state: built ? 'built' : 'todo', source: null, mats: [] });
  }
  // Où obtenir ce qui manque ; quêtes et accès à débloquer.
  const quests = new Map();
  const junctions = new Map();
  const addQuest = (qid, why) => {
    if (!quests.has(qid)) quests.set(qid, questRow(qid, ctx));
    if (why && !quests.get(qid).why.includes(why)) quests.get(qid).why.push(why);
  };
  for (const p of parts) {
    if (p.state === 'todo' || !inv) p.source = sourceOf(p.uid, ctx);
    const s = p.source;
    if (!s || p.state !== 'todo') continue;
    const label = p.kind === 'main' ? 'schéma principal' : p.name;
    const addJunction = (from, to, why) => {
      const k = `${from}To${to}Junction`;
      if (!junctions.has(k)) junctions.set(k, { kind: 'junction', id: k, name: `Jonction ${planetFR(from)} → ${planetFR(to)}`, done: false, known: true, to, why: [] });
      if (!junctions.get(k).why.includes(why)) junctions.get(k).why.push(why);
    };
    if (s.quest) addQuest(s.quest, `donne : ${label}`);
    if (s.junction) addJunction(s.junction[0], s.junction[1], `donne : ${label}`);
    for (const step of s.lock?.steps || []) {
      if (step.kind === 'quest') addQuest(step.id, `ouvre ${planetFR(s.lock.planet)} (${p.name})`);
      else addJunction(step.from, step.to, `ouvre ${planetFR(step.to)}`);
    }
  }
  // Matériaux partagés entre plusieurs schémas : total nécessaire pour ce qui reste à fabriquer.
  const totals = new Map();
  for (const p of parts) {
    if (p.state === 'built' || p.state === 'pending') continue;
    for (const m of p.mats) if (!m.comp) totals.set(m.uid, (totals.get(m.uid) || 0) + m.need);
  }
  for (const p of parts) {
    for (const m of p.mats) {
      const tot = totals.get(m.uid);
      if (p.state !== 'built' && p.state !== 'pending' && tot > m.need) {
        m.total = tot;
        m.short = m.have != null && m.have < tot;
      }
    }
    const ms = p.mats.filter((m) => m.have != null);
    p.matsOk = p.mats.filter((m) => m.ok).length;
    p.matFrac = ms.length ? ms.reduce((a, m) => a + Math.min(1, m.have / m.need), 0) / ms.length : 0;
    p.prog = p.state === 'built' || p.state === 'pending' ? 1 : p.state === 'owned' ? 0.5 + 0.5 * p.matFrac : 0;
  }
  out.parts = parts;
  out.quests = [...quests.values(), ...junctions.values()];
  out.got = parts.filter((p) => p.state !== 'todo').length;
  out.total = parts.length;
  out.pct = owned ? 1 : parts.reduce((a, p) => a + p.prog, 0) / parts.length;
  out.done = out.done || owned;

  // Maîtrise : rang requis, et points gagnés en montant l'objet au rang maximum.
  if (it.m) {
    const mr = inv || prof ? STATS['@mr'].get(inv, prof) ?? null : null;
    const frame = FRAME_LIKE.has(it.c);
    const cap = it.max || 30;
    const xp = (inv?.XPInfo || []).find((x) => x.ItemType === t.ref)?.XP ?? 0;
    const rank = Math.min(cap, Math.floor(Math.sqrt(xp / (frame ? 1000 : 500))));
    out.mastery = { req: it.mr || 0, mr, ok: mr == null ? null : mr >= (it.mr || 0), rank, cap, mastered: inv ? rank >= cap : null, points: cap * (frame ? 200 : 100) };
  }
  // Textes dans la langue de l'interface (les noms d'objets le sont déjà).
  if (lang() === 'en') {
    for (const p of out.parts) {
      p.name = tr(p.name);
      if (p.source) Object.assign(p.source, { text: tr(p.source.text), short: tr(p.source.short) });
      for (const m of p.mats) m.name = tr(m.name);
    }
    for (const q of out.quests) {
      q.name = tr(q.name);
      q.why = q.why.map(tr);
    }
  }
  return out;
}
