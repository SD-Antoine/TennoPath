import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Fichiers modifiables : à côté du code (lancement avec Node), ou dans le dossier de données de
// l'utilisateur pour l'application installée (WFC_DATA_DIR, fourni par electron/main.js).
const WRITABLE = process.env.WFC_DATA_DIR ? path.resolve(process.env.WFC_DATA_DIR) : ROOT;
export const DATA_DIR = path.join(WRITABLE, 'data');
export const CACHE_DIR = path.join(DATA_DIR, 'cache');
export const USER_DIR = path.join(WRITABLE, 'user');

for (const d of [DATA_DIR, CACHE_DIR, USER_DIR]) fs.mkdirSync(d, { recursive: true });

export const UA = 'TennoPath/1.0 (local app)';

export function readJSON(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

export function writeJSON(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}

export async function fetchWithTimeout(url, opts = {}, timeoutMs = 120000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...opts,
      headers: { 'User-Agent': UA, ...(opts.headers || {}) },
      signal: ctrl.signal,
    });
  } finally {
    clearTimeout(t);
  }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- Configuration utilisateur -------------------------------------------
const CONFIG_FILE = path.join(USER_DIR, 'config.json');
// Langue par défaut : celle choisie à l'installation (TP_LANG, fournie par l'application de
// bureau), sinon celle de Windows (français si Windows est en français, anglais sinon).
const systemLang = () => {
  const l = String(process.env.TP_LANG || Intl.DateTimeFormat().resolvedOptions().locale || '').toLowerCase();
  return l.startsWith('fr') ? 'fr' : 'en';
};
const DEFAULT_CONFIG = {
  accountId: '',
  platform: 'pc',
  inventoryPath: '',
  manualMods: {},
  lang: systemLang(),
};

export function getConfig() {
  return { ...DEFAULT_CONFIG, ...readJSON(CONFIG_FILE, {}) };
}

export function setConfig(patch) {
  const cfg = { ...getConfig(), ...patch };
  writeJSON(CONFIG_FILE, cfg);
  return cfg;
}
