// Suivi en direct du journal du jeu (EE.log, écrit par Warframe sur ce PC, lu sans rien modifier).
// Événements utilisés :
//   "Client loaded {...} with MissionInfo: {json}"   début de mission (nœud, type, faction, niveaux)
//   "ThemedSquadOverlay.lua: Mission name: ..."      nom de la mission tel qu'affiché en jeu
//   "...Mission.lua: ... reward count= N"            récompenses de rotation reçues (survie, excavation…)
//   "EndOfMatch.lua: Mission Succeeded / Failed"     résultat
//   "EndOfMatch.lua: DbUpdateComplete"               récompenses enregistrées sur le serveur du jeu
//   "...inventory.php..."                            le jeu vient de recharger l'inventaire
//   "Main Shutdown Complete."                        fermeture du jeu
//   "VoidProjections: OpenVoidProjectionRewardScreenRMI", "ProjectionRewardChoice.lua: Relic rewards
//      initialized"                                  écran des récompenses des reliques (fissures)
//   "ProjectionRewardChoice.lua: Got rewards"        … objets de toute l'escouade affichés
//   "VoidProjections: <compte> gets reward <objet>"  objet tiré par la relique du joueur
//   "ResourceLoader … (/Lotus/Types/Game/Projections/…)"  reliques équipées par l'escouade
//   "Process Command-line: ... -language:fr"         langue du jeu (noms lus à l'écran)
//   "Gfx [Info]: Borderless mode. ..."               mode d'affichage (plein écran exclusif : pas d'overlay)
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { eeLogPath } from './profile.js';

export const game = new EventEmitter();

export const gameState = {
  file: eeLogPath(),
  running: false, // session de jeu en cours d'après le journal
  player: null,
  baseTime: null, // heure réelle (ms) correspondant au temps 0 du journal
  lastLogT: 0, // dernier horodatage lu (s depuis le lancement du jeu)
  lastReadAt: null, // heure réelle de la dernière lecture de nouvelles lignes
  pendingName: null,
  mission: null, // mission en cours
  lastMission: null, // dernière mission terminée (gains complétés par la synchro auto)
  missionsThisSession: 0,
  lang: null, // langue du jeu (option -language: de la ligne de commande)
  display: null, // 'borderless', 'fullscreen' ou 'windowed' d'après le journal
  relicScreenT: null, // dernier écran des récompenses des reliques (horodatage du journal)
  relicPlayers: [], // joueurs dont l'objet est arrivé sur cet écran (identifiants de compte)
};

let pos = 0;
let partial = '';
let collecting = null; // { header, lines, t }
let live = false; // false pendant la relecture initiale (pas d'événements déclenchés)
let timer = null;

const LINE = /^(\d+\.\d+) (\w+) \[(\w+)\]: (.*)$/;

// Heure réelle d'un horodatage du journal.
export function realTime(t) {
  if (gameState.baseTime != null) return gameState.baseTime + t * 1000;
  return Date.now() - (gameState.lastLogT - t) * 1000;
}

function resetSession() {
  Object.assign(gameState, { running: false, player: null, baseTime: null, lastLogT: 0, pendingName: null, mission: null, missionsThisSession: 0, lang: null, display: null, relicScreenT: null, relicPlayers: [] });
  collecting = null;
}

function emit(name, payload) {
  if (live) game.emit(name, payload);
}

// Un seul événement par écran des récompenses (plusieurs lignes l'annoncent).
function relicScreen(t, m0) {
  const fresh = gameState.relicScreenT == null || t - gameState.relicScreenT > 6;
  gameState.relicScreenT = t;
  if (!fresh) return;
  gameState.relicPlayers = [];
  if (m0) m0.relicRounds++;
  emit('relicScreen', { t, mission: m0 });
}

function startMission(header, info, t) {
  const loc = info.location || String(header.name || '').replace(/_[A-Za-z]+$/, '');
  gameState.mission = {
    node: loc || null,
    key: header.name || loc || null,
    title: gameState.pendingName || null,
    type: info.missionType || null,
    faction: info.faction || null,
    minLvl: info.minEnemyLevel ?? null,
    maxLvl: info.maxEnemyLevel ?? null,
    maxWave: info.maxWaveNum ?? null,
    quest: header.quest || null,
    difficulty: header.difficulty ?? info.difficulty ?? null,
    startT: t,
    modeStartT: null,
    rewards: 0,
    lastRewardT: null,
    endT: null,
    relicRounds: 0, // écrans des récompenses des reliques pendant cette mission
    relics: [], // reliques de l'escouade (identifiants du jeu), d'après les chargements du journal
    success: null,
    credits: null,
    saved: false,
  };
  gameState.pendingName = null;
  emit('missionStart', gameState.mission);
}

function handle(t, cat, level, msg) {
  gameState.lastLogT = t;
  const m0 = gameState.mission;
  let m;
  if ((m = msg.match(/^Current time: .*\[UTC: (.+)\]/))) {
    const utc = Date.parse(m[1] + ' GMT');
    if (Number.isFinite(utc)) gameState.baseTime = utc - t * 1000;
    gameState.running = true;
    return;
  }
  if ((m = msg.match(/^Process Command-line: .*-language:([a-z]{2}(?:[-_][a-z]+)?)/i))) {
    gameState.lang = m[1].toLowerCase().slice(0, 2);
    return;
  }
  if (cat === 'Gfx' && (m = msg.match(/^(Borderless|Fullscreen|Full screen|Exclusive fullscreen|Windowed) mode\b/i))) {
    const d = m[1].toLowerCase();
    gameState.display = d.startsWith('borderless') ? 'borderless' : d.startsWith('windowed') ? 'windowed' : 'fullscreen';
    return;
  }
  // Écran des récompenses des reliques : ouverture (deux lignes à quelques millisecondes d'intervalle,
  // un seul événement), objets de toute l'escouade reçus, fermeture. Le journal donne aussi l'objet
  // tiré par la relique du joueur (pas celui des autres joueurs).
  if (cat === 'Sys' && msg.startsWith('VoidProjections: ')) {
    if (msg.includes('OpenVoidProjectionRewardScreenRMI')) relicScreen(t, m0);
    else if ((m = msg.match(/^VoidProjections: ([0-9a-f]{24}) gets reward (\S+)/))) {
      emit('relicReward', { t, accountId: m[1], uid: m[2].replace('/Lotus/StoreItems/', '/Lotus/'), mission: m0 });
    } else if ((m = msg.match(/got reward info from ([0-9a-f]{24})/i))) {
      // joueurs de l'escouade dont l'objet est arrivé (nombre de cartes à lire)
      if (!gameState.relicPlayers.includes(m[1])) gameState.relicPlayers.push(m[1]);
    }
    return;
  }
  if (cat === 'Script' && (m = msg.match(/^(?:ProjectionRewardChoice\.lua: )?(Relic rewards initialized|Got rewards|Relic reward screen shut down)\b/))) {
    if (m[1] === 'Relic rewards initialized') relicScreen(t, m0);
    else if (m[1] === 'Got rewards') emit('relicScreenUpdate', { t, mission: m0 });
    else emit('relicScreenClosed', { t, mission: m0 });
    return;
  }
  // Reliques équipées par l'escouade : chargées au début de la mission (et à chaque nouvelle relique
  // dans les fissures sans fin).
  if (cat === 'Sys' && m0 && (m = msg.match(/^ResourceLoader \S+ \((\/Lotus\/Types\/Game\/Projections\/\w+)\)/))) {
    if (!m0.relics.includes(m[1])) m0.relics.push(m[1]);
    return;
  }
  if ((m = msg.match(/^Logged in (\S+)/))) {
    gameState.player = m[1];
    gameState.running = true;
    return;
  }
  if ((m = msg.match(/^(?:Client|Host) loaded (\{.*\}) with MissionInfo:\s*$/))) {
    let header = {};
    try {
      header = JSON.parse(m[1]);
    } catch {}
    collecting = { header, lines: [], t };
    return;
  }
  if ((m = msg.match(/ThemedSquadOverlay\.lua: Mission name: (.+)$/))) {
    gameState.pendingName = m[1].trim();
    return;
  }
  if (/inventory\.php/.test(msg)) {
    emit('inventoryRefresh', { t });
    return;
  }
  if (/^Main Shutdown Complete/.test(msg)) {
    gameState.running = false;
    gameState.mission = null;
    emit('gameExit', {});
    return;
  }
  if (!m0) return;
  if ((m = msg.match(/^(\w+)Mission\.lua: ModeState = 3\b/)) && m0.modeStartT == null) {
    m0.modeStartT = t;
    return;
  }
  if ((m = msg.match(/reward count= ?(\d+)/))) {
    const n = +m[1];
    if (n > m0.rewards) {
      m0.rewards = n;
      m0.lastRewardT = t;
      emit('missionReward', m0);
    }
    return;
  }
  if (/^EndOfMatch\.lua: Initialize/.test(msg)) {
    m0.lastInitT = t; // peut apparaître plusieurs fois : on garde la dernière avant l'enregistrement
    return;
  }
  if (/^EndOfMatch\.lua: Mission Succeeded/.test(msg)) {
    m0.success = true;
    return;
  }
  if (/^EndOfMatch\.lua: Mission Failed/.test(msg)) {
    m0.success = false;
    return;
  }
  if ((m = msg.match(/NotifyTagMultiple\(MISSION_REWARD_CREDITS\): (\d+)/))) {
    m0.credits = +m[1];
    // écrit juste après l'enregistrement des récompenses
    if (m0.saved && gameState.lastMission) gameState.lastMission.credits = m0.credits;
    return;
  }
  if (/^EndOfMatch\.lua: DbUpdateComplete/.test(msg)) {
    if (m0.saved) return;
    m0.saved = true;
    m0.endT = m0.lastInitT ?? t;
    gameState.lastMission = { ...m0, endedAt: realTime(m0.endT), gains: null, historical: !live };
    gameState.missionsThisSession++;
    emit('missionEnd', gameState.lastMission);
    return;
  }
  if (/^EndOfMatch\.lua: ReturnedToShip/.test(msg)) {
    gameState.mission = null;
  }
}

// Mode d'affichage de Warframe : journal du jeu en cours, sinon son fichier de réglages (EE.cfg).
// En plein écran exclusif, Windows n'affiche aucune fenêtre par-dessus le jeu.
let cfgCache = { mtime: 0, mode: null };
export function displayMode() {
  if (gameState.running && gameState.display) return gameState.display;
  const file = path.join(path.dirname(eeLogPath()), 'EE.cfg');
  try {
    const st = fs.statSync(file);
    if (st.mtimeMs !== cfgCache.mtime) {
      const m = fs.readFileSync(file, 'utf8').match(/^Graphics\.WindowMode=MODE_(\w+)/m);
      const v = m ? m[1].toUpperCase() : null;
      cfgCache = { mtime: st.mtimeMs, mode: v === 'BORDERLESS' ? 'borderless' : v === 'WINDOWED' ? 'windowed' : v ? 'fullscreen' : null };
    }
    return cfgCache.mode;
  } catch {
    return gameState.display || null;
  }
}

function processLine(line) {
  if (collecting) {
    if (LINE.test(line)) {
      // le bloc JSON est terminé sans accolade fermante reconnue
      finishCollect();
    } else {
      collecting.lines.push(line);
      if (line === '}') finishCollect();
      return;
    }
  }
  const m = line.match(LINE);
  if (!m) return;
  handle(+m[1], m[2], m[3], m[4]);
}

function finishCollect() {
  const c = collecting;
  collecting = null;
  let info = {};
  try {
    info = JSON.parse(c.lines.join('\n'));
  } catch {}
  startMission(c.header, info, c.t);
}

function readNew() {
  let st;
  try {
    st = fs.statSync(gameState.file);
  } catch {
    return;
  }
  if (st.size < pos) {
    // Nouveau lancement du jeu : le journal repart de zéro.
    pos = 0;
    partial = '';
    resetSession();
  }
  if (st.size === pos) return;
  const fd = fs.openSync(gameState.file, 'r');
  try {
    while (pos < st.size) {
      const len = Math.min(4 * 1024 * 1024, st.size - pos);
      const buf = Buffer.alloc(len);
      const n = fs.readSync(fd, buf, 0, len, pos);
      if (!n) break;
      pos += n;
      const text = partial + buf.toString('utf8', 0, n);
      const lines = text.split(/\r?\n/);
      partial = lines.pop();
      for (const l of lines) processLine(l);
    }
  } finally {
    fs.closeSync(fd);
  }
  gameState.lastReadAt = Date.now();
}

export function startGameLog() {
  if (timer) return;
  try {
    readNew(); // relecture de la session en cours, sans déclencher d'événements
  } catch (e) {
    console.warn('[journal] lecture impossible :', e.message);
  }
  live = true;
  timer = setInterval(() => {
    try {
      readNew();
    } catch (e) {
      console.warn('[journal] lecture impossible :', e.message);
    }
  }, 1000);
  timer.unref?.();
}

// Pour les tests : traite un texte de journal comme s'il venait d'être écrit.
export function _feed(text, { isLive = true } = {}) {
  const prev = live;
  live = isLive;
  for (const l of text.split(/\r?\n/)) processLine(l);
  live = prev;
}
export function _reset() {
  resetSession();
  gameState.lastMission = null;
}
