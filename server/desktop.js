// Fonctions propres à l'application de bureau (Electron) : ouverture au lancement de Warframe,
// dossier des données. electron/main.js remplit `desktop.impl` avant de démarrer le serveur ;
// lancé seul (npm start), le serveur répond que ces options ne sont pas disponibles.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './util.js';

export const desktop = { impl: null };

let version = null;
export function appVersion() {
  if (!version) {
    try {
      version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
    } catch {
      version = '?';
    }
  }
  return version;
}

export function desktopInfo() {
  const base = { version: appVersion(), available: !!desktop.impl };
  return desktop.impl ? { ...base, ...desktop.impl.info() } : base;
}

export function setDesktop(patch = {}) {
  if (!desktop.impl) throw new Error("Option disponible seulement dans l'application installée.");
  desktop.impl.set(patch);
  return desktopInfo();
}

export function openDataFolder() {
  if (!desktop.impl) throw new Error("Option disponible seulement dans l'application installée.");
  desktop.impl.openDataFolder();
  return { ok: true };
}
