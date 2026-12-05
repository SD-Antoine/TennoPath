// Mises à jour de l'application : versions publiées sur GitHub (SD-Antoine/TennoPath).
//  - recherche à la demande, ou automatique si l'utilisateur l'active (au démarrage puis toutes les
//    6 heures) : une requête à api.github.com, avec la version de l'application pour seul détail ;
//  - installation seulement avec son accord : l'installeur est téléchargé depuis GitHub, vérifié
//    (taille et empreinte SHA-256 publiées par GitHub), puis lancé en mode silencieux par
//    l'application de bureau, qui se ferme ; l'installeur la rouvre sur la nouvelle version.
// Les notes de chaque version sont dans release-notes/vX.Y.Z.md (anglais et français).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { once } from 'node:events';
import { ROOT, DATA_DIR, getConfig, setConfig, fetchWithTimeout } from './util.js';
import { desktop, appVersion } from './desktop.js';
import { stopOverlay } from './overlay.js';

const REPO = 'SD-Antoine/TennoPath';
const API = `https://api.github.com/repos/${REPO}/releases/latest`;
const EVERY = 6 * 3600 * 1000;
const DIR = path.join(DATA_DIR, 'update');
const ASSET = /^TennoPath-Setup-\d+\.\d+\.\d+\.exe$/;
const NOTES_DIR = path.join(ROOT, 'release-notes');

export const updateState = {
  state: 'idle', // idle, checking, uptodate, available, downloading, installing, error
  checkedAt: null,
  latest: null, // { version, date, notes, url, asset: { name, size, url, sha256 } }
  progress: null, // { done, total } pendant le téléchargement
  error: null,
};

// Comparaison de versions « X.Y.Z » (un éventuel « v » devant est ignoré).
const nums = (v) => String(v || '').replace(/^v/i, '').split(/[.-]/).slice(0, 3).map((x) => parseInt(x, 10) || 0);
export function isNewer(a, b) {
  const x = nums(a);
  const y = nums(b);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

const autoOn = () => getConfig().updateCheck === true;

// Installation possible : application installée (pas la version lancée depuis les sources).
function installInfo() {
  const info = desktop.impl?.info?.() || {};
  if (desktop.impl?.installUpdate && info.packaged) return { installable: true, reason: null };
  return {
    installable: false,
    reason: desktop.impl
      ? "Version de développement : l'installation automatique ne fonctionne que dans l'application installée."
      : 'Version lancée depuis les sources : téléchargez la nouvelle version sur GitHub.',
  };
}

export function updateStatus() {
  const l = updateState.latest;
  const pending = getConfig().updatePending;
  return {
    state: updateState.state,
    current: appVersion(),
    checkedAt: updateState.checkedAt,
    error: updateState.error,
    progress: updateState.progress,
    latest: l && { version: l.version, date: l.date, notes: l.notes, url: l.url, size: l.asset?.size || null },
    auto: autoOn(),
    // Mise à jour qui vient d'être installée (message affiché une fois par l'application)
    justUpdated: pending && pending.to === appVersion() ? pending.to : null,
    ...installInfo(),
  };
}

// Résumé pour le suivi en direct (entrée « Mise à jour » du menu).
export function updateBrief() {
  const s = updateState.state;
  return { state: s, version: ['available', 'downloading', 'installing'].includes(s) ? updateState.latest?.version : null };
}

// Notes des versions fournies avec l'application (la plus récente d'abord).
export function localNotes() {
  let files = [];
  try {
    files = fs.readdirSync(NOTES_DIR).filter((f) => /^v\d+\.\d+\.\d+\.md$/.test(f));
  } catch {}
  return files
    .map((f) => {
      const text = fs.readFileSync(path.join(NOTES_DIR, f), 'utf8');
      return { version: f.slice(1, -3), date: text.match(/<!--\s*date:\s*([\d-]+)\s*-->/)?.[1] || null, notes: text };
    })
    .sort((a, b) => (isNewer(a.version, b.version) ? -1 : isNewer(b.version, a.version) ? 1 : 0));
}

export async function checkUpdate() {
  if (['checking', 'downloading', 'installing'].includes(updateState.state)) return updateStatus();
  const prev = updateState.state;
  updateState.state = 'checking';
  updateState.error = null;
  try {
    const res = await fetchWithTimeout(API, { headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': `TennoPath/${appVersion()}` } }, 20000);
    if (res.status === 404) throw new Error('Aucune version publiée sur GitHub.');
    if (res.status === 403 || res.status === 429) throw new Error('GitHub limite les vérifications pour le moment : réessayez dans une heure.');
    if (!res.ok) throw new Error(`GitHub a répondu ${res.status}.`);
    const r = await res.json();
    const a = (r.assets || []).find((x) => ASSET.test(x.name || ''));
    const version = String(r.tag_name || '').replace(/^v/i, '');
    if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Version publiée illisible.');
    updateState.latest = {
      version,
      date: String(r.published_at || '').slice(0, 10) || null,
      notes: String(r.body || ''),
      url: /^https:\/\/github\.com\//.test(r.html_url || '') ? r.html_url : `https://github.com/${REPO}/releases/latest`,
      asset: a ? { name: a.name, size: a.size, url: a.browser_download_url, sha256: /^sha256:[0-9a-f]{64}$/i.test(a.digest || '') ? a.digest.slice(7).toLowerCase() : null } : null,
    };
    updateState.state = isNewer(version, appVersion()) ? 'available' : 'uptodate';
  } catch (e) {
    updateState.state = prev === 'available' ? 'available' : 'error';
    updateState.error = e.name === 'AbortError' || e.name === 'TimeoutError' ? 'GitHub ne répond pas : vérifiez la connexion à Internet.' : e.message;
  }
  updateState.checkedAt = Date.now();
  return updateStatus();
}

export function setUpdateCfg({ auto } = {}) {
  if (typeof auto === 'boolean') {
    setConfig({ updateCheck: auto });
    // Activée : première vérification tout de suite (sauf si elle date de moins de 6 heures)
    if (auto && (!updateState.checkedAt || Date.now() - updateState.checkedAt > EVERY)) checkUpdate().catch(() => {});
  }
  return updateStatus();
}

// Téléchargement de l'installeur, avec sa progression ; vérifie la taille et l'empreinte.
async function download(asset) {
  if (!/^https:\/\/github\.com\//.test(asset.url || '')) throw new Error('Adresse de téléchargement inattendue.');
  fs.mkdirSync(DIR, { recursive: true });
  const file = path.join(DIR, asset.name);
  const part = file + '.part';
  const ctrl = new AbortController();
  let idle = setTimeout(() => ctrl.abort(), 60000);
  const out = fs.createWriteStream(part);
  const hash = crypto.createHash('sha256');
  let done = 0;
  try {
    const res = await fetch(asset.url, { headers: { 'User-Agent': `TennoPath/${appVersion()}` }, signal: ctrl.signal });
    if (!res.ok || !res.body) throw new Error(`Téléchargement impossible (GitHub a répondu ${res.status}).`);
    updateState.progress = { done: 0, total: asset.size || +res.headers.get('content-length') || null };
    for await (const chunk of res.body) {
      clearTimeout(idle);
      idle = setTimeout(() => ctrl.abort(), 60000);
      hash.update(chunk);
      done += chunk.length;
      updateState.progress.done = done;
      if (!out.write(chunk)) await once(out, 'drain');
    }
    await new Promise((ok, ko) => out.end((e) => (e ? ko(e) : ok())));
  } catch (e) {
    out.destroy();
    fs.rmSync(part, { force: true });
    throw e.name === 'AbortError' ? new Error('Le téléchargement s\'est interrompu : vérifiez la connexion à Internet.') : e;
  } finally {
    clearTimeout(idle);
  }
  const sum = hash.digest('hex');
  if ((asset.size && done !== asset.size) || (asset.sha256 && sum !== asset.sha256)) {
    fs.rmSync(part, { force: true });
    throw new Error('Le fichier téléchargé est incomplet ou modifié : réessayez.');
  }
  fs.renameSync(part, file);
  return file;
}

// Télécharge puis installe la nouvelle version (accord donné par l'utilisateur dans l'application).
export function installUpdate() {
  const { installable, reason } = installInfo();
  if (!installable) throw new Error(reason);
  const l = updateState.latest;
  if (updateState.state !== 'available' || !l) throw new Error('Aucune mise à jour à installer.');
  if (!l.asset) throw new Error("L'installeur de cette version est introuvable sur GitHub.");
  updateState.state = 'downloading';
  updateState.error = null;
  (async () => {
    try {
      const file = await download(l.asset);
      updateState.state = 'installing';
      updateState.progress = null;
      setConfig({ updatePending: { from: appVersion(), to: l.version, at: Date.now() } });
      stopOverlay(); // ses fichiers doivent pouvoir être remplacés
      await new Promise((r) => setTimeout(r, 500));
      await desktop.impl.installUpdate(file);
    } catch (e) {
      console.error('[mise à jour]', e.message);
      updateState.state = 'available';
      updateState.progress = null;
      updateState.error = e.message;
      setConfig({ updatePending: null });
    }
  })();
  return updateStatus();
}

// Message « mise à jour installée » affiché : on n'en parle plus.
export function ackUpdated() {
  setConfig({ updatePending: null });
  return updateStatus();
}

let timer = null;
export function startUpdates() {
  if (timer) return;
  // Installeurs des mises à jour précédentes
  try {
    fs.rmSync(DIR, { recursive: true, force: true });
  } catch {}
  const pending = getConfig().updatePending;
  if (pending && pending.to !== appVersion() && Date.now() - (pending.at || 0) > 3600 * 1000) setConfig({ updatePending: null });
  const tick = () => {
    if (!autoOn() || (updateState.checkedAt && Date.now() - updateState.checkedAt < EVERY)) return;
    checkUpdate().catch(() => {});
  };
  setTimeout(tick, 15000).unref?.();
  timer = setInterval(tick, 15 * 60 * 1000);
  timer.unref?.();
}
