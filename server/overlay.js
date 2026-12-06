// Overlays en jeu : lancement de la petite application Windows (server/overlay/) et contenu
// des trois panneaux (liste à faire, mission en cours, reliques), envoyé sous forme de lignes de texte :
//   CFG|visible|verrouillé|opacité|x|y|seulementEnJeu||quitter
//   COL|fond1|fond2|angle|titre|texte|secondaire|fondBarre|barre1|barre2|angle|atteint|bordure (couleurs hexadécimales)
//   H|titre   T|texte   S|texte secondaire   D (séparateur)
//   P|libellé|valeur|max|texte à droite (barre de progression)
//   C|1 ou 0|libellé|texte à droite (case cochée ou non)
//   G|nom de l'objectif|texte à droite   B|valeur|max (barre seule)   K|intitulé de partie
//   R|1 ou 0|libellé|texte à droite (objet d'une récompense ; 1 : meilleur choix)
//   Un chiffre après le code décale la ligne vers la droite (P1, C1… : matériaux d'un schéma).
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT, getConfig, setConfig } from './util.js';
import { dataState } from './data.js';
import { gameState, realTime, displayMode } from './gamelog.js';
import { getTodos } from './progress.js';
import { computeTodoList } from './goals.js';
import { getStoredInventory, getStoredProfile } from './profile.js';
import { relicActive, relicPanelLines } from './relics.js';
import { nativeExe } from './native.js';
import { syncState, autoCfg } from './autosync.js';
import { missionFR, planetFR } from '../public/js/engine/constants.js';
import { overlayColors, isGradient } from '../public/js/theme.js';
import { getTheme } from './theme.js';
import { tr, lang, locale } from '../public/js/i18n.js';
import { routinePanelLines } from './routine.js';

export const OVERLAY_PANELS = ['todo', 'mission', 'relic', 'routine'];
const PANELS = OVERLAY_PANELS;
// Disposition : en pile (layout « stack » : contre le bord « anchor » de l'écran du jeu, à partir de
// « top » % de sa hauteur, un panneau masqué laissant sa place au suivant) ou libre (« free » :
// positions x/y de chaque panneau, déplacé à la souris). Largeur (pixels à 100 % d'échelle) et
// taille du texte (%) communes aux panneaux.
// show : informations affichées par chaque panneau (page Overlays).
export const OVERLAY_SHOW = {
  todo: { others: true, list: true, sync: true },
  mission: { details: true, timer: true, rewards: true, goals: true, gains: true, note: true },
  relic: { squad: true, best: true, history: true },
  routine: { day: true, week: true, done: true },
};
const DEFAULT = {
  todo: { visible: true, x: null, y: null, order: 0 },
  mission: { visible: true, x: null, y: null, order: 1 },
  relic: { visible: true, x: null, y: null, order: 2 },
  routine: { visible: true, x: null, y: null, order: 3 },
  locked: false, opacity: 88, onlyInGame: true, focus: null,
  layout: 'stack', anchor: 'right', top: 30, gap: 8, width: 330, font: 100,
};

// placementUntil : panneaux affichés sans le jeu, le temps de les placer (page Overlays).
export const overlayState = { proc: null, startedAt: null, lastPoll: null, error: null, exiting: false, placementUntil: 0 };

export function overlayCfg() {
  const c = getConfig().overlay || {};
  const out = { ...DEFAULT, ...c };
  for (const p of PANELS) out[p] = { ...DEFAULT[p], ...(c[p] || {}), show: { ...OVERLAY_SHOW[p], ...(c[p]?.show || {}) } };
  return out;
}

export const placing = () => overlayState.placementUntil > Date.now();

// Placement : 3 minutes au plus, ou jusqu'à ce que le joueur le termine.
export function setPlacement(on) {
  overlayState.placementUntil = on ? Date.now() + 3 * 60 * 1000 : 0;
  return overlayStatus();
}

export function setOverlayCfg(patch) {
  const cur = overlayCfg();
  const next = { ...cur };
  for (const k of ['locked', 'onlyInGame']) if (typeof patch[k] === 'boolean') next[k] = patch[k];
  if (Number.isFinite(+patch.opacity) && patch.opacity !== null && patch.opacity !== '') next.opacity = Math.max(30, Math.min(100, Math.round(+patch.opacity)));
  if (patch.layout === 'stack' || patch.layout === 'free') next.layout = patch.layout;
  if (patch.anchor === 'right' || patch.anchor === 'left') next.anchor = patch.anchor;
  for (const [k, lo, hi] of [['top', 0, 90], ['gap', 0, 40], ['width', 240, 600], ['font', 70, 160]]) {
    const v = patch[k];
    if (v !== null && v !== '' && v !== undefined && Number.isFinite(+v)) next[k] = Math.max(lo, Math.min(hi, Math.round(+v)));
  }
  // Objectif détaillé suivi sur l'overlay (les autres n'y ont qu'une ligne)
  if ('focus' in patch) next.focus = typeof patch.focus === 'string' && patch.focus ? patch.focus.slice(0, 60) : null;
  for (const p of PANELS) {
    const v = patch[p];
    if (!v || typeof v !== 'object') continue;
    next[p] = { ...cur[p] };
    if (typeof v.visible === 'boolean') next[p].visible = v.visible;
    if (Number.isFinite(v.order)) next[p].order = Math.max(0, Math.min(9, Math.round(v.order)));
    if (v.show && typeof v.show === 'object') {
      next[p].show = { ...cur[p].show };
      for (const k of Object.keys(OVERLAY_SHOW[p])) if (typeof v.show[k] === 'boolean') next[p].show[k] = v.show[k];
    }
    if (Number.isFinite(v.x) && Number.isFinite(v.y)) {
      next[p].x = Math.round(v.x);
      next[p].y = Math.round(v.y);
    }
    if (v.resetPos) next[p].x = next[p].y = null;
  }
  setConfig({ overlay: next });
  return next;
}

export function overlayStatus() {
  return {
    running: !!overlayState.proc,
    startedAt: overlayState.startedAt,
    connected: !!overlayState.proc && !!overlayState.lastPoll && Date.now() - overlayState.lastPoll < 6000,
    error: overlayState.error,
    cfg: overlayCfg(),
    placing: placing(),
    display: displayMode(),
  };
}


export function startOverlay(port) {
  if (overlayState.proc) return overlayStatus();
  if (process.platform !== 'win32') throw new Error('Les overlays nécessitent Windows.');
  overlayState.error = null;
  overlayState.exiting = false;
  const url = `http://127.0.0.1:${port}`;
  // Programme compilé avec l'application ; sinon compilation à la volée par PowerShell (sources seules).
  const exe = nativeExe('WfOverlay');
  const script = path.join(ROOT, 'server', 'overlay', 'overlay.ps1');
  const ps = exe
    ? spawn(exe, [url], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
    : spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', script, '-Url', url], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  let err = '';
  ps.stderr.on('data', (d) => (err += d));
  ps.on('error', (e) => {
    overlayState.error = e.message;
    overlayState.proc = null;
  });
  ps.on('exit', (code) => {
    if (code && !overlayState.exiting) overlayState.error = (err.trim().split(/\r?\n/).find((l) => l.trim()) || `code ${code}`).slice(0, 300);
    overlayState.proc = null;
    overlayState.lastPoll = null;
  });
  overlayState.proc = ps;
  overlayState.startedAt = Date.now();
  return overlayStatus();
}

export function stopOverlay() {
  overlayState.exiting = true; // le prochain envoi demande aux fenêtres de se fermer proprement
  const ps = overlayState.proc;
  if (ps) setTimeout(() => {
    try {
      if (overlayState.proc === ps) ps.kill();
    } catch {}
  }, 3500);
  return overlayStatus();
}

// Action venant des raccourcis clavier ou du menu des fenêtres.
export function overlayAction(what) {
  const c = overlayCfg();
  if (PANELS.includes(what)) setOverlayCfg({ [what]: { visible: !c[what].visible } });
  else if (what === 'lock') setOverlayCfg({ locked: !c.locked });
  else if (what === 'next') {
    const goals = todosNow().filter((t) => t.type === 'goal' && t.ov.show);
    if (goals.length) {
      const i = goals.findIndex((g) => g.id === focusOf(goals, c.focus)?.id);
      setOverlayCfg({ focus: goals[(i + 1) % goals.length].id });
    }
  }
  else if (what === 'exit') stopOverlay();
}

// --- Contenu des panneaux ----------------------------------------------------
const clean = (s) => String(s ?? '').replace(/[|\r\n]+/g, ' ').trim();
const num = (n) => (n == null || !Number.isFinite(+n) ? '?' : new Intl.NumberFormat(locale(), { maximumFractionDigits: 0 }).format(n).replace(/\s/g, ' '));
const clock = (sec) => {
  sec = Math.max(0, Math.floor(sec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0');
};

const MT = {
  MT_SURVIVAL: 'Survival', MT_DEFENSE: 'Defense', MT_MOBILE_DEFENSE: 'Mobile Defense', MT_EXTERMINATION: 'Extermination',
  MT_CAPTURE: 'Capture', MT_RESCUE: 'Rescue', MT_SABOTAGE: 'Sabotage', MT_INTEL: 'Spy', MT_EXCAVATE: 'Excavation',
  MT_TERRITORY: 'Interception', MT_RETRIEVAL: 'Hijack', MT_EVACUATION: 'Defection', MT_ASSASSINATION: 'Assassination',
  MT_HIVE: 'Hive', MT_ARENA: 'Arena', MT_LANDSCAPE: 'Free Roam', MT_SALVAGE: 'Infested Salvage', MT_PURSUIT: 'Pursuit',
  MT_ASSAULT: 'Assault', MT_ARTIFACT: 'Disruption', MT_VOID_CASCADE: 'Void Cascade', MT_VOID_FLOOD: 'Void Flood',
  MT_VOID_ARMAGEDDON: 'Void Armageddon', MT_ALCHEMY: 'Alchemy', MT_ARMAGEDDON: 'Mirror Defense',
};
export const FACTION_FR = {
  FC_GRINEER: 'Grineer', FC_CORPUS: 'Corpus', FC_INFESTATION: 'Infestés', FC_OROKIN: 'Corrompus', FC_SENTIENT: 'Sentients',
  FC_NARMER: 'Narmer', FC_MITW: 'Le Murmure', FC_SCALDRA: 'Scaldra', FC_TECHROT: 'Techrot',
};
const ENDLESS_TIMED = new Set(['MT_SURVIVAL']); // récompense toutes les 5 minutes
const ROT = ['A', 'A', 'B', 'C'];

export function missionTypeFR(code) {
  if (!code) return null;
  const en = MT[code];
  if (en) return missionFR(en);
  return code.replace(/^MT_/, '').toLowerCase().replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
}

function findNode(id) {
  if (!id || !dataState.bundle) return null;
  return dataState.bundle.nodes.find((n) => n.id === id) || null;
}

function todosNow() {
  const inv = getStoredInventory()?.data || null;
  return computeTodoList(getTodos(), inv, getStoredProfile(), dataState.bundle);
}

function todoLine(t) {
  if (t.type === 'item' || t.type === 'stat') {
    const cur = t.cur ?? 0;
    return `P|${clean(t.name)}|${Math.min(cur, t.target)}|${t.target}|${t.cur == null ? '? / ' + num(t.target) : num(cur) + ' / ' + num(t.target)}`;
  }
  const right = t.type === 'quest' ? (t.done ? 'terminée' : t.state === 'progress' ? 'en cours' : t.known ? 'à faire' : '') : '';
  return `C|${t.done ? 1 : 0}|${clean(t.name)}|${right}`;
}

// CFG|visible|verrouillé|opacité|x|y|seulementEnJeu|placement|quitter|largeur|taille du texte|rang dans la pile
// active : condition propre au panneau (reliques : autour d'un écran de récompenses ; routine : tant
// qu'elle n'est pas terminée). Pendant le placement, tous les panneaux activés s'affichent.
function cfgLine(panel, active = true) {
  const c = overlayCfg();
  const p = c[panel];
  const pl = placing();
  const visible = p.visible && (pl || active);
  return `CFG|${visible ? 1 : 0}|${c.locked ? 1 : 0}|${c.opacity}|${p.x ?? -99999}|${p.y ?? -99999}|${c.onlyInGame ? 1 : 0}|${pl ? 1 : 0}|${overlayState.exiting ? 1 : 0}|${c.width}|${c.font}|${p.order}`;
}

// LAY|pile ou libre|bord|haut (%)|écart : disposition commune, envoyée avec chaque panneau.
function layLine() {
  const c = overlayCfg();
  return `LAY|${c.layout}|${c.anchor}|${c.top}|${c.gap}`;
}

// Couleurs des panneaux : celles de l'appli, ou celles choisies pour les overlays (Paramètres).
function colLine() {
  const c = overlayColors(getTheme());
  const hex = (v) => String(isGradient(v) ? v.from : v).slice(1);
  const grad = (v) => (isGradient(v) ? [v.from.slice(1), v.to.slice(1), Math.round(v.angle)] : [hex(v), hex(v), 90]);
  return ['COL', ...grad(c.bg), hex(c.title), hex(c.text), hex(c.muted), hex(c.track), ...grad(c.fill), hex(c.good), hex(c.line)].join('|');
}

// Objectif suivi : celui choisi (Ctrl+Alt+N ou bouton de l'application), sinon le premier pas terminé.
function focusOf(goals, id) {
  return goals.find((g) => g.id === id) || goals.find((g) => !g.done) || goals[0] || null;
}

const STATE_FR = { built: 'fabriqué', pending: 'en fonderie', owned: 'schéma obtenu', todo: 'à obtenir' };

// Lignes d'un objectif détaillé, selon les parties choisies pour l'overlay.
function goalLines(g) {
  const out = [];
  const ov = g.ov;
  const showDone = ov.done;
  out.push(`G|${clean(g.name)}|${g.unavailable ? '' : Math.round(g.pct * 100) + ' %'}`);
  if (g.unavailable) {
    out.push('S|Recette inconnue : objectif suivi sans détail.');
    return out;
  }
  out.push(`B|${Math.round(g.pct * 1000)}|1000`);
  if (g.owned) out.push('C|1|Déjà possédé|');
  if (ov.mastery && g.mastery) {
    const m = g.mastery;
    out.push('K|Maîtrise');
    out.push(`C|${m.ok ? 1 : 0}|Rang requis ${m.req}|${m.mr == null ? '?' : 'ton rang ' + m.mr}`);
    if (showDone || !m.mastered) out.push(`C|${m.mastered ? 1 : 0}|Rang ${m.cap} de l'objet|${m.mastered ? 'maîtrisé' : '+' + num(m.points) + ' pts'}`);
  }
  if (ov.quests) {
    const qs = g.quests.filter((q) => showDone || !q.done);
    if (qs.length) {
      out.push(`K|${qs.length > 1 ? 'Quêtes à faire' : 'Quête à faire'}`);
      for (const q of qs) {
        if (q.kind === 'quest' && q.missions && !q.done && q.known) out.push(`P|${clean(q.name)}|${q.missionsDone}|${q.missions}|${q.missionsDone} / ${q.missions}`);
        else out.push(`C|${q.done ? 1 : 0}|${clean(q.name)}|${q.kind === 'junction' ? 'jonction' : q.done ? 'terminée' : q.started ? 'en cours' : 'à faire'}`);
      }
    }
  }
  if (ov.bps) {
    out.push(`K|Schémas · ${g.got} / ${g.total}`);
    for (const p of g.parts) {
      const got = p.state !== 'todo';
      const finished = p.state === 'built' || p.state === 'pending';
      if (finished && !showDone) continue;
      const s = p.source;
      const right = p.state === 'todo' && s ? (s.lock ? planetFR(s.lock.planet) + ' à débloquer' : s.short || '') : STATE_FR[p.state];
      out.push(`C|${got ? 1 : 0}|${clean(p.name)}|${clean(right)}`);
      if (!ov.mats || finished) continue;
      for (const m of p.mats) {
        if (m.ok && !m.short && !showDone) continue;
        out.push(`P1|${clean(m.name)}|${Math.min(m.have ?? 0, m.need)}|${m.need}|${m.have == null ? '? / ' + num(m.need) : num(m.have) + ' / ' + num(m.need)}`);
      }
    }
  }
  return out;
}

const MAX_GOAL_LINES = 34;

export function todoPanel() {
  const c = overlayCfg();
  const show = c.todo.show;
  const list = todosNow();
  const out = [cfgLine('todo'), colLine()];
  const doneCount = list.filter((t) => t.done).length;
  out.push(`H|À faire${list.length ? ` (${doneCount}/${list.length} terminés)` : ''}`);
  if (!list.length) {
    out.push('S|Aucun objectif. Ajoutez-en dans l\'application, page « À faire ».');
    return out.join('\n');
  }
  const goals = list.filter((t) => t.type === 'goal' && t.ov.show);
  const simple = list.filter((t) => t.type !== 'goal');
  if (goals.length) {
    const f = focusOf(goals, c.focus);
    const lines = goalLines(f);
    out.push(...lines.slice(0, MAX_GOAL_LINES));
    if (lines.length > MAX_GOAL_LINES) out.push(`S|… ${lines.length - MAX_GOAL_LINES} lignes de plus : choisissez moins de parties dans l'application.`);
    const others = show.others ? goals.filter((g) => g !== f) : [];
    if (others.length) {
      out.push('K|Autres objectifs');
      for (const g of others.slice(0, 6)) out.push(`C|${g.done ? 1 : 0}|${clean(g.name)}|${g.unavailable ? '' : Math.round(g.pct * 100) + ' %'}`);
      if (others.length > 6) out.push(`S|… et ${others.length - 6} autres`);
      out.push('S|Ctrl+Alt+N : objectif suivant');
    }
  }
  const open = show.list ? simple.filter((t) => !t.done) : [];
  if (open.length) {
    if (goals.length) out.push('K|Liste');
    for (const t of open.slice(0, 8)) out.push(todoLine(t));
    if (open.length > 8) out.push(`S|… et ${open.length - 8} autres`);
  }
  const inv = getStoredInventory();
  if (show.sync) out.push(`S|Inventaire : ${inv ? 'mis à jour il y a ' + ago(inv.importedAt) : 'non synchronisé'}`);
  return out.join('\n');
}

function ago(t) {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return Math.max(1, Math.round(s)) + ' s';
  if (s < 3600) return Math.round(s / 60) + ' min';
  return Math.round(s / 3600) + ' h';
}

// Objectifs de la liste qui peuvent tomber sur ce nœud (récompenses ou ressources de la planète).
// Lignes de l'overlay : objets de la liste, schémas et matériaux des objectifs détaillés.
function todosHere(node) {
  if (!node) return [];
  const names = new Set();
  for (const list of Object.values(node.rewards || {})) for (const r of list) names.add(String(r.item).toLowerCase());
  for (const r of node.resources || []) names.add(String(r).toLowerCase());
  const hit = (en) => !!en && [...names].some((n) => n === en.toLowerCase() || n.endsWith(' ' + en.toLowerCase()) || n.startsWith(en.toLowerCase() + ' '));
  const all = todosNow();
  const lines = all.filter((t) => t.type === 'item' && !t.done && hit(t.en)).map(todoLine);
  for (const g of all.filter((t) => t.type === 'goal' && !t.done && !t.unavailable)) {
    for (const p of g.parts) {
      if (p.state === 'todo' && hit(p.source?.en)) lines.push(`C|0|${clean(g.name)} : ${clean(p.name)}|${p.kind === 'part' ? 'pièce' : 'schéma'}`);
      if (p.state === 'built' || p.state === 'pending') continue;
      for (const m of p.mats) if (!m.ok && hit(m.en)) lines.push(`P|${clean(m.name)} (${clean(g.name)})|${m.have ?? 0}|${m.need}|${num(m.have)} / ${num(m.need)}`);
    }
  }
  return [...new Set(lines)];
}

export function missionPanel() {
  const show = overlayCfg().mission.show;
  const out = [cfgLine('mission'), colLine()];
  const m = gameState.mission;
  const last = gameState.lastMission;
  const now = Date.now();
  if (m && !m.saved) {
    const node = findNode(m.node);
    const title = m.title || (node ? `${node.name} (${planetFR(node.planet)})` : m.node || 'Mission');
    out.push(`H|${clean(title)}`);
    const bits = [missionTypeFR(m.type) || (node ? missionFR(node.type) : null), FACTION_FR[m.faction] || null, m.minLvl != null ? `niveau ${m.minLvl}–${m.maxLvl}` : null].filter(Boolean);
    if (bits.length && show.details) out.push(`S|${clean(bits.join(' · '))}`);
    const endedAt = m.endT != null ? realTime(m.endT) : null;
    const elapsed = ((endedAt ?? now) - realTime(m.startT)) / 1000;
    if (show.timer) out.push(`T|Durée : ${clock(elapsed)}${m.endT != null ? ' (fin de mission)' : ''}`);
    const rotations = node?.rewards && Object.keys(node.rewards).some((k) => /^[ABC]$/.test(k));
    if (show.timer && ENDLESS_TIMED.has(m.type) && m.endT == null) {
      const start = realTime(m.modeStartT ?? m.startT);
      const since = (now - start) / 1000;
      const nextAt = 300 * (m.rewards + 1);
      const inCycle = Math.max(0, Math.min(300, 300 - (nextAt - since)));
      out.push(`P|Prochaine récompense : rotation ${ROT[m.rewards % 4]}|${Math.round(inCycle)}|300|dans ≈ ${clock(Math.max(0, nextAt - since))}`);
    }
    if (show.rewards && (rotations || m.rewards)) {
      const got = Array.from({ length: m.rewards }, (_, i) => ROT[i % 4]).join(', ');
      out.push(`T|Récompenses de rotation reçues : ${m.rewards}${got ? ' (' + got + ')' : ''}`);
    }
    if (show.rewards && node?.rewards) {
      const key = rotations ? ROT[m.rewards % 4] : Object.keys(node.rewards)[0];
      const list = (node.rewards[key] || []).slice().sort((a, b) => b.chance - a.chance).slice(0, 4);
      if (list.length) out.push(`S|${rotations ? 'Rotation ' + key : 'Récompenses'} : ${clean(list.map((r) => `${r.l} ${Math.round(r.chance * 10) / 10} %`).join(', '))}`);
    }
    const here = show.goals ? todosHere(node) : [];
    if (here.length) {
      out.push('D');
      out.push('T|À faire, disponible ici :');
      out.push(...here.slice(0, 5));
    }
    if (show.note) out.push('S|Objets ramassés : non communiqués par le jeu ; le détail exact s\'affiche à la fin de la mission.');
    return out.join('\n');
  }
  if (last) {
    const node = findNode(last.node);
    const title = last.title || (node ? node.name : last.node || 'Mission');
    out.push(`H|Dernière mission : ${clean(title)}`);
    const dur = last.endT != null ? clock(last.endT - last.startT) : null;
    out.push(`T|${last.success === false ? 'Échouée' : 'Réussie'}${dur ? ' · ' + dur : ''}${last.credits ? ' · ' + num(last.credits) + ' crédits' : ''}${last.rewards ? ' · ' + last.rewards + ' rotation(s)' : ''}`);
    const auto = autoCfg();
    if (!show.gains) {
      // gains masqués (page Overlays)
    } else if (last.gains?.length) {
      const g = last.gains.filter((x) => x.delta > 0 && !x.uid.startsWith('@')).slice(0, 8);
      for (const x of g) out.push(`T|+${num(x.delta)} ${clean(x.name)}`);
      if (!g.length) out.push('S|Aucun nouvel objet.');
    } else if (last.historical) {
      out.push("S|Gains non suivis : mission jouée avant le lancement de l'application.");
    } else if (!auto.consent || !auto.mission) {
      out.push('S|Activez la synchronisation automatique « fin de mission » pour voir les gains exacts.');
    } else if (syncState.running || (syncState.lastRun && syncState.lastRun > (last.endedAt || 0) - 1000 && !syncState.lastError)) {
      out.push('S|Récupération des gains…');
    } else if (syncState.lastError) {
      out.push(`S|Gains indisponibles : ${clean(syncState.lastError)}`);
    } else out.push('S|Récupération des gains…');
    return out.join('\n');
  }
  out.push('H|Mission');
  out.push(gameState.running ? 'S|En attente du lancement d\'une mission…' : 'S|Warframe non détecté : lancez le jeu.');
  return out.join('\n');
}

export function relicPanel() {
  // Panneau des reliques : affiché seulement autour des écrans de récompenses (15 min).
  return [cfgLine('relic', relicActive()), colLine(), ...relicPanelLines(overlayCfg().relic.show)].join('\n');
}

// Panneau « Routine » : activités de la journée et de la semaine qui restent à faire ; masqué
// une fois tout terminé.
export function routinePanel() {
  const nodeName = (id) => dataState.bundle?.nodes.find((n) => n.id === id)?.name || id;
  const { lines, active } = routinePanelLines(nodeName, Date.now(), overlayCfg().routine.show);
  return [cfgLine('routine', active), colLine(), ...lines].join('\n');
}

// Champs de texte de chaque type de ligne, traduits dans la langue de l'interface.
const TEXT_FIELDS = { H: [0], T: [0], S: [0], K: [0], G: [0, 1], P: [0, 3], C: [1, 2], R: [1, 2] };

export function panelText(name) {
  overlayState.lastPoll = Date.now();
  const text = name === 'mission' ? missionPanel() : name === 'relic' ? relicPanel() : name === 'routine' ? routinePanel() : todoPanel();
  // « L|en » : langue des textes propres aux fenêtres (menu, aide au déplacement), puis disposition.
  const lines = [`L|${lang()}`, layLine()];
  for (const line of text.split('\n')) {
    const parts = line.split('|');
    const fields = lang() === 'en' ? TEXT_FIELDS[parts[0].replace(/\d$/, '')] : null;
    if (fields) for (const i of fields) if (parts[i + 1]) parts[i + 1] = clean(tr(parts[i + 1]));
    lines.push(parts.join('|'));
  }
  return lines.join('\n');
}

