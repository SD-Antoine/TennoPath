// Méthode 2 : synchronisation complète depuis le jeu lancé.
// Comme AlecaFrame / warframe-api-helper : on lit (sans rien modifier) la chaîne d'autorisation
// "?accountId=<24 hex>&nonce=<chiffres>" que le client Warframe garde en mémoire, puis on
// interroge l'API officielle d'inventaire. Le jeton ne quitte jamais ce PC et n'est jamais
// écrit sur le disque (gardé en mémoire tant que le même processus du jeu tourne).
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { fetchWithTimeout } from './util.js';
import { NATIVE_DIR, nativeExe } from './native.js';

// Code C# du lecteur : server/native/WfTokenScan.cs (compilé avec l'application).
const CS_FILE = path.join(NATIVE_DIR, 'WfTokenScan.cs');

// Lance la lecture : programme compilé (application installée), sinon PowerShell (sources seules).
function runScan(processName = 'Warframe.x64', pid = 0) {
  const name = String(processName).replace(/[^\w.-]/g, '');
  const exe = nativeExe('WfTokenScan');
  if (exe) return collectJson(spawn(exe, [name, String(Number(pid) || 0)], { windowsHide: true }));
  const script = `$ErrorActionPreference = 'Stop'
$src = @'
${fs.readFileSync(CS_FILE, 'utf8')}
'@
Add-Type -TypeDefinition $src -Language CSharp
[Console]::Out.Write([WfTokenScan]::Scan('${name}', ${Number(pid) || 0}))
`;
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  return collectJson(spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], { windowsHide: true }));
}

// Séparateur de lignes (retour chariot et/ou saut de ligne).
const LINES = new RegExp('[' + String.fromCharCode(13, 10) + ']+');

// Dernière ligne de la sortie standard, lue comme JSON.
function collectJson(ps) {
  return new Promise((resolve, reject) => {
    let out = '';
    let err = '';
    const timer = setTimeout(() => ps.kill(), 120000);
    ps.stdout.on('data', (d) => (out += d));
    ps.stderr.on('data', (d) => (err += d));
    ps.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    ps.on('close', () => {
      clearTimeout(timer);
      const line = out.trim().split(LINES).pop() || '';
      try {
        resolve(JSON.parse(line));
      } catch {
        reject(new Error('Analyse impossible : ' + (err.trim().split(LINES)[0] || out.trim() || 'aucune sortie')));
      }
    });
    ps.stdin?.end();
  });
}

// Jeton gardé en mémoire uniquement, lié au processus du jeu.
let cached = null; // { pid, accountId, nonce }

// Le jeu utilise api.warframe.com ; mobile.warframe.com est l'hôte historique des outils compagnons.
const INVENTORY_HOSTS = ['https://mobile.warframe.com', 'https://api.warframe.com'];
let goodHost = INVENTORY_HOSTS[0];

async function fetchInventoryFrom(host, accountId, nonce) {
  const url = `${host}/api/inventory.php?accountId=${accountId}&nonce=${nonce}`;
  const res = await fetchWithTimeout(url, { headers: { Accept: 'application/json' } }, 60000);
  const text = await res.text();
  if (!res.ok) {
    const e = new Error(`API d'inventaire : HTTP ${res.status}`);
    e.status = res.status;
    throw e;
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("Réponse de l'API d'inventaire illisible.");
  }
}

async function fetchInventory(accountId, nonce) {
  const hosts = [goodHost, ...INVENTORY_HOSTS.filter((h) => h !== goodHost)];
  let last = null;
  for (const h of hosts) {
    try {
      const inv = await fetchInventoryFrom(h, accountId, nonce);
      goodHost = h;
      return inv;
    } catch (e) {
      last = e;
      // Jeton refusé : inutile d'essayer l'autre hôte.
      if (e.status === 401 || e.status === 403) break;
    }
  }
  throw last;
}

// Warframe est-il lancé ? (liste des processus Windows, sans lire le jeu)
export function isGameRunning(processName = 'Warframe.x64') {
  return new Promise((resolve) => {
    execFile('tasklist', ['/FI', `IMAGENAME eq ${processName}.exe`, '/NH', '/FO', 'CSV'], { windowsHide: true, timeout: 8000 }, (err, out) => {
      if (err) return resolve(false);
      resolve(String(out).toLowerCase().includes(`"${processName.toLowerCase()}.exe"`));
    });
  });
}

export function forgetToken() {
  cached = null;
}

const SCAN_ERRORS = {
  process: "Warframe n'est pas lancé. Lancez le jeu, connectez-vous (écran du vaisseau), puis réessayez.",
  open: "Impossible d'accéder au processus du jeu. Si Warframe est lancé en administrateur, lancez aussi l'application en administrateur.",
};

/**
 * Récupère l'inventaire complet depuis le jeu lancé.
 * @returns {Promise<{inventory: object, accountId: string, scan?: object}>}
 */
export async function syncFromGame({ processName = 'Warframe.x64', pid = 0, testUrlOverride = null } = {}) {
  // 1) Essai avec le jeton déjà connu si le même processus tourne encore
  if (cached && !testUrlOverride) {
    try {
      const inv = await fetchInventory(cached.accountId, cached.nonce);
      return { inventory: inv, accountId: cached.accountId, reused: true };
    } catch {
      cached = null;
    }
  }
  // 2) Lecture du jeton en mémoire
  const scan = await runScan(processName, pid);
  if (scan.error) throw new Error(SCAN_ERRORS[scan.error] || 'Erreur de lecture : ' + scan.error);
  if (!scan.candidates?.length) {
    throw new Error("Jeton de session introuvable. Assurez-vous d'être connecté en jeu (pas seulement sur l'écran de connexion), puis réessayez.");
  }
  if (testUrlOverride) return { scan };
  let lastErr = null;
  for (const c of scan.candidates) {
    try {
      const inv = await fetchInventory(c.accountId, c.nonce);
      cached = { pid: scan.pid, accountId: c.accountId, nonce: c.nonce };
      return { inventory: inv, accountId: c.accountId, scanMs: scan.ms };
    } catch (e) {
      lastErr = e;
    }
  }
  throw new Error((lastErr?.message || 'Échec') + ' — le jeton trouvé a peut-être expiré : reconnectez-vous en jeu puis réessayez.');
}

export { runScan };
