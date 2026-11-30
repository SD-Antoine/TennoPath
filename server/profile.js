// Liaison avec le jeu : détection locale (EE.log), profil public DE, inventaire importé.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { USER_DIR, readJSON, writeJSON, fetchWithTimeout, getConfig, setConfig } from './util.js';

const PROFILE_FILE = path.join(USER_DIR, 'profile.json');
const INVENTORY_FILE = path.join(USER_DIR, 'inventory.json');

export function eeLogPath() {
  const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  return path.join(base, 'Warframe', 'EE.log');
}

// Lit le journal du jeu (fichier local écrit par Warframe) pour détecter le compte.
export function detectGame() {
  const file = eeLogPath();
  if (!fs.existsSync(file)) return { found: false, path: file };
  const stat = fs.statSync(file);
  let text = '';
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    return { found: true, path: file, error: e.message };
  }
  const last = (re) => {
    let m;
    let out = null;
    const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
    while ((m = g.exec(text))) out = m;
    return out;
  };
  const login = last(/Logged in ([^\s(]+)(?: \(([a-f0-9]{24})\))?/);
  const clan = last(/Player name changed to (\S+) Clan: (\S+)/);
  const lang = text.match(/-language:(\w+)/);
  const client = text.match(/-clienttype:(\w+)/);
  const acc = last(/accountId[=:"\s]+([a-f0-9]{24})/i);
  // Dernières missions lancées (pour info)
  const missions = [];
  const mre = /Script \[Info\]: ThemedSquadOverlay\.lua: Mission name: (.+)/g;
  let mm;
  while ((mm = mre.exec(text))) missions.push(mm[1].trim());
  return {
    found: true,
    path: file,
    modified: stat.mtimeMs,
    name: login?.[1] || clan?.[1] || null,
    clan: clan?.[2] || null,
    language: lang?.[1] || null,
    client: client?.[1] || null,
    accountId: login?.[2] || acc?.[1] || null,
    recentMissions: [...new Set(missions.reverse())].slice(0, 10),
  };
}

const PROFILE_HOSTS = {
  pc: 'https://api.warframe.com/cdn/getProfileViewingData.php',
};

export async function fetchProfile(accountId, platform = 'pc') {
  if (!/^[a-f0-9]{24}$/i.test(accountId || '')) throw new Error('Identifiant de compte invalide (24 caractères hexadécimaux attendus).');
  const base = PROFILE_HOSTS[platform] || PROFILE_HOSTS.pc;
  const res = await fetchWithTimeout(`${base}?playerId=${accountId.toLowerCase()}`, {}, 30000);
  const text = await res.text();
  if (res.status === 409) throw new Error(`Compte introuvable sur cette plateforme (${text.trim() || '409'}).`);
  if (!res.ok) throw new Error(`Profil DE : HTTP ${res.status}`);
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('Réponse du profil illisible.');
  }
  const data = { fetchedAt: Date.now(), accountId, platform, data: json };
  writeJSON(PROFILE_FILE, data);
  return data;
}

export function getStoredProfile() {
  return readJSON(PROFILE_FILE, null);
}

// --- Inventaire ------------------------------------------------------------
// Format attendu : réponse JSON de l'API d'inventaire du jeu (clés Suits, LongGuns,
// Pistols, Melee, RawUpgrades, Upgrades, MiscItems, Recipes, XPInfo, Missions...).
export function validateInventory(json) {
  if (!json || typeof json !== 'object') throw new Error('Fichier JSON invalide.');
  const inv = json.InventoryJson ? JSON.parse(json.InventoryJson) : json;
  const keys = ['Suits', 'LongGuns', 'Pistols', 'Melee', 'RawUpgrades', 'Upgrades', 'MiscItems'];
  if (!keys.some((k) => Array.isArray(inv[k]))) {
    throw new Error("Ce fichier ne ressemble pas à un inventaire Warframe (clés Suits / LongGuns / RawUpgrades... absentes).");
  }
  return inv;
}

export function saveInventory(json, source = 'import') {
  const inv = validateInventory(json);
  const accountId = inv.AccountOwnerId?.$oid || inv.AccountOwnerId?.oid || null;
  writeJSON(INVENTORY_FILE, { importedAt: Date.now(), source, data: inv });
  if (accountId && !getConfig().accountId) setConfig({ accountId });
  return { accountId };
}

export function getStoredInventory() {
  const cfg = getConfig();
  // Si un chemin de fichier surveillé est configuré et plus récent, on le recharge.
  if (cfg.inventoryPath) {
    try {
      const st = fs.statSync(cfg.inventoryPath);
      const cur = readJSON(INVENTORY_FILE, null);
      if (!cur || st.mtimeMs > cur.importedAt) {
        const json = JSON.parse(fs.readFileSync(cfg.inventoryPath, 'utf8'));
        saveInventory(json, 'fichier : ' + cfg.inventoryPath);
      }
    } catch (e) {
      console.warn('[inventaire] fichier surveillé illisible :', e.message);
    }
  }
  return readJSON(INVENTORY_FILE, null);
}

export function clearInventory() {
  try {
    fs.unlinkSync(INVENTORY_FILE);
  } catch {}
}
