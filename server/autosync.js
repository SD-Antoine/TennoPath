// Synchronisation automatique de l'inventaire (méthode 2, consentement requis) :
//  - à chaque fin de mission (récompenses enregistrées, d'après le journal du jeu)
//  - quand le jeu recharge lui-même l'inventaire (achat, fonderie, échange…)
//  - et/ou à intervalle fixe, tant que le jeu est lancé.
import { getConfig } from './util.js';
import { syncFromGame, isGameRunning } from './gametoken.js';
import { saveInventory, getStoredInventory } from './profile.js';
import { game, gameState } from './gamelog.js';
import { diffInventory } from './progress.js';
import { dataState } from './data.js';

export const DEFAULT_AUTOSYNC = { mission: true, inventory: true, interval: 0 };
const MIN_GAP_MS = 20 * 1000; // pas plus d'une synchronisation toutes les 20 s

export const syncState = {
  running: false,
  lastRun: null,
  lastOk: null,
  lastReason: null,
  lastError: null,
  lastGains: null,
  count: 0,
};

let queued = null; // { reason, timer }

export function autoCfg() {
  const c = getConfig();
  return { ...DEFAULT_AUTOSYNC, ...(c.autoSync || {}), consent: !!c.tokenConsent };
}

// Synchronisation commune (manuelle ou automatique).
export async function runSync(reason = 'manuelle', { manual = false } = {}) {
  if (syncState.running) {
    schedule(reason, 3000);
    return { ok: false, busy: true };
  }
  syncState.running = true;
  syncState.lastRun = Date.now();
  syncState.lastReason = reason;
  try {
    if (!manual && !(await isGameRunning())) throw new Error('Warframe n\'est pas lancé.');
    const before = getStoredInventory()?.data || null;
    const r = await syncFromGame();
    const saved = saveInventory(r.inventory, manual ? 'jeu (synchronisation directe)' : `jeu (synchronisation auto : ${reason})`);
    const gains = diffInventory(before, r.inventory, dataState.bundle);
    syncState.lastOk = Date.now();
    syncState.lastError = null;
    syncState.lastGains = gains;
    syncState.count++;
    if (reason === 'fin de mission' && gameState.lastMission && !gameState.lastMission.gains) gameState.lastMission.gains = gains;
    // Suivi des reliques : objets obtenus et reliques ouvertes (server/relics.js)
    if (gains) game.emit('syncGains', { reason, gains, mission: reason === 'fin de mission' ? gameState.lastMission : null });
    return { ok: true, accountId: r.accountId || saved.accountId, reused: !!r.reused, gains };
  } catch (e) {
    syncState.lastError = e.message;
    if (manual) throw e;
    return { ok: false, error: e.message };
  } finally {
    syncState.running = false;
  }
}

function schedule(reason, delay) {
  const cfg = autoCfg();
  if (!cfg.consent) return;
  const since = syncState.lastRun ? Date.now() - syncState.lastRun : Infinity;
  const wait = Math.max(delay, MIN_GAP_MS - since);
  // La fin de mission est prioritaire (elle remplit les gains de la mission).
  if (queued && (queued.reason === 'fin de mission' || reason !== 'fin de mission')) {
    return;
  }
  if (queued) clearTimeout(queued.timer);
  queued = {
    reason,
    timer: setTimeout(() => {
      const r = queued.reason;
      queued = null;
      runSync(r);
    }, wait),
  };
}

let intervalTimer = null;

export function startAutoSync() {
  game.on('missionEnd', () => {
    if (autoCfg().mission) schedule('fin de mission', 2500);
  });
  game.on('inventoryRefresh', () => {
    if (autoCfg().inventory) schedule('inventaire modifié en jeu', 4000);
  });
  game.on('gameExit', () => {
    if (queued) clearTimeout(queued.timer);
    queued = null;
  });
  // Intervalle : vérifié toutes les 30 s, uniquement si le jeu est en cours d'après le journal.
  intervalTimer = setInterval(() => {
    const cfg = autoCfg();
    if (!cfg.consent || !(cfg.interval > 0) || !gameState.running) return;
    const since = syncState.lastRun ? Date.now() - syncState.lastRun : Infinity;
    if (since >= cfg.interval * 60 * 1000) schedule('intervalle', 0);
  }, 30 * 1000);
  intervalTimer.unref?.();
}
