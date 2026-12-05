// Application de bureau (Electron) : démarre le serveur local dans ce processus et l'affiche dans
// une fenêtre, avec une icône dans la zone de notification. Option : ouverture automatique au
// lancement de Warframe (l'application démarre alors avec Windows, sans fenêtre, et surveille le jeu).
import { app, BrowserWindow, Tray, Menu, shell, nativeImage, dialog } from 'electron';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tr, setLang, normLang } from '../public/js/i18n.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ASSETS = path.join(HERE, 'assets');
const APP_NAME = 'TennoPath';
const AT_LOGIN = '--au-demarrage'; // argument du lancement automatique avec Windows
const GAME_EXE = 'Warframe.x64.exe';
const BG = '#0e1118';

app.setName(APP_NAME);
app.setAppUserModelId('app.tennopath');

// --- Réglages propres à l'application de bureau --------------------------------------------
let settingsFile = null;
const DEFAULTS = { withGame: false, openMode: 'normal', bounds: null, trayHintShown: false };
let settings = { ...DEFAULTS };
function loadSettings() {
  try {
    settings = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(settingsFile, 'utf8')) };
  } catch {
    settings = { ...DEFAULTS };
  }
}
function saveSettings() {
  try {
    fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
    fs.writeFileSync(settingsFile, JSON.stringify(settings, null, 1));
  } catch (e) {
    console.error('[réglages]', e.message);
  }
}

// Démarrage avec Windows (uniquement pour l'application installée : en développement, l'entrée
// pointerait vers l'exécutable d'Electron du dossier node_modules).
function applyLoginItem() {
  if (!app.isPackaged) return;
  app.setLoginItemSettings({ openAtLogin: !!settings.withGame, path: process.execPath, args: [AT_LOGIN] });
}
const loginItemOn = () => (app.isPackaged ? app.getLoginItemSettings({ path: process.execPath, args: [AT_LOGIN] }).openAtLogin : false);

// --- Journal (application installée : pas de console) ---------------------------------------
function setupLog(dir) {
  const file = path.join(dir, 'app.log');
  try {
    fs.mkdirSync(dir, { recursive: true });
    if (fs.existsSync(file) && fs.statSync(file).size > 1024 * 1024) fs.renameSync(file, file + '.old');
  } catch {}
  const write = (lvl, args) => {
    const line = `${new Date().toISOString()} ${lvl} ${args.map((a) => (a instanceof Error ? a.stack : typeof a === 'string' ? a : JSON.stringify(a))).join(' ')}\n`;
    try {
      fs.appendFileSync(file, line);
    } catch {}
  };
  for (const [k, lvl] of [['log', 'INFO'], ['info', 'INFO'], ['warn', 'WARN'], ['error', 'ERROR']]) {
    const orig = console[k].bind(console);
    console[k] = (...a) => {
      write(lvl, a);
      orig(...a);
    };
  }
}

// Premier port libre à partir de 4377 (le serveur seul, lancé en parallèle, garde 4377).
function freePort(from = 4377) {
  return new Promise((resolve) => {
    const tryPort = (p) => {
      const s = net.createServer();
      s.once('error', () => tryPort(p + 1));
      s.once('listening', () => s.close(() => resolve(p)));
      s.listen(p, '127.0.0.1');
    };
    tryPort(from);
  });
}

// --- Fenêtre ---------------------------------------------------------------------------------
let win = null;
let tray = null;
let port = 4377;
let quitting = false;
let wfmMod = null; // module du compte warframe.market (statut à remettre à « invisible » en quittant)
let wfmStopped = false;
const ICON = () => path.join(ASSETS, 'icon.ico');

function openWindow({ minimized = false } = {}) {
  if (win && !win.isDestroyed()) {
    if (!minimized) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    }
    return win;
  }
  const b = settings.bounds || {};
  win = new BrowserWindow({
    width: b.width || 1400,
    height: b.height || 900,
    x: Number.isFinite(b.x) ? b.x : undefined,
    y: Number.isFinite(b.y) ? b.y : undefined,
    minWidth: 380,
    minHeight: 480,
    title: APP_NAME,
    icon: ICON(),
    backgroundColor: BG,
    autoHideMenuBar: true,
    show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.removeMenu();
  if (b.maximized) win.maximize();

  // Liens externes (sources, warframe.market, don…) : navigateur par défaut, jamais dans l'application.
  const local = (url) => url.startsWith(`http://127.0.0.1:${port}/`) || url.startsWith(`http://localhost:${port}/`);
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url) && !local(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (local(url)) return;
    e.preventDefault();
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
  });

  win.loadURL(`http://127.0.0.1:${port}/`);
  win.once('ready-to-show', () => {
    if (minimized) win.minimize();
    else win.show();
  });
  win.on('close', () => {
    if (!win.isMinimized()) settings.bounds = { ...win.getNormalBounds(), maximized: win.isMaximized() };
    saveSettings();
  });
  win.on('closed', () => {
    win = null;
  });
  return win;
}

// --- Zone de notification -------------------------------------------------------------------
function buildTrayMenu() {
  return Menu.buildFromTemplate([
    { label: tr(`Ouvrir ${APP_NAME}`), click: () => openWindow() },
    { type: 'separator' },
    {
      label: tr('Ouvrir au lancement de Warframe'),
      type: 'checkbox',
      checked: !!settings.withGame,
      click: (item) => setDesktopSettings({ withGame: item.checked }),
    },
    { type: 'separator' },
    {
      label: tr('Quitter'),
      click: () => {
        quitting = true;
        app.quit();
      },
    },
  ]);
}
function createTray() {
  const img = nativeImage.createFromPath(path.join(ASSETS, 'tray.png'));
  tray = new Tray(img.isEmpty() ? nativeImage.createFromPath(ICON()) : img);
  tray.setToolTip(APP_NAME);
  tray.setContextMenu(buildTrayMenu());
  tray.on('click', () => openWindow());
}
const refreshTray = () => tray?.setContextMenu(buildTrayMenu());

// --- Surveillance du lancement de Warframe ----------------------------------------------------
let gameWasRunning = null;
let watchTimer = null;
function isGameRunning() {
  return new Promise((resolve) => {
    execFile('tasklist', ['/FI', `IMAGENAME eq ${GAME_EXE}`, '/NH', '/FO', 'CSV'], { windowsHide: true, timeout: 8000 }, (err, out) => {
      resolve(!err && String(out).toLowerCase().includes(`"${GAME_EXE.toLowerCase()}"`));
    });
  });
}
async function watchTick() {
  const running = await isGameRunning();
  // Ouverture au moment où le jeu démarre (ou s'il tournait déjà au démarrage avec Windows).
  if (running && gameWasRunning !== true && settings.withGame) {
    const hasWindow = win && !win.isDestroyed();
    if (!hasWindow) openWindow({ minimized: settings.openMode === 'minimized' });
    else if (!win.isVisible()) openWindow({ minimized: settings.openMode === 'minimized' });
  }
  gameWasRunning = running;
}
function updateWatch() {
  clearInterval(watchTimer);
  watchTimer = null;
  if (!settings.withGame) return;
  watchTick();
  watchTimer = setInterval(watchTick, 4000);
}

// --- Réglages exposés à la page Paramètres (via le serveur local) ----------------------------
function setDesktopSettings(patch) {
  if (typeof patch.withGame === 'boolean') settings.withGame = patch.withGame;
  if (['normal', 'minimized'].includes(patch.openMode)) settings.openMode = patch.openMode;
  saveSettings();
  applyLoginItem();
  updateWatch();
  refreshTray();
}

// Mise à jour acceptée dans Paramètres : l'installeur téléchargé et vérifié par server/update.js est
// lancé en mode silencieux (--updated : même dossier, mêmes raccourcis, langue de l'application
// conservée ; --force-run : il rouvre TennoPath à la fin), puis l'application se ferme pour qu'il
// puisse remplacer ses fichiers. Les données (%APPDATA%\TennoPath) ne sont pas touchées.
function installUpdate(file) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, ['--updated', '/S', '--force-run'], { detached: true, stdio: 'ignore' });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      console.log('[mise à jour] installeur lancé :', file);
      resolve();
      setTimeout(() => {
        quitting = true;
        app.quit();
      }, 400);
    });
  });
}

// L'application s'appelait « Compagnon Warframe ». Au premier lancement de TennoPath, ses réglages,
// son inventaire, ses builds et son cache passent dans le dossier de TennoPath : déplacés, puis
// l'ancien dossier est retiré (ou seulement copiés si l'ancienne application est encore ouverte).
// L'ancien cache de mise à jour (copie de l'ancien installateur) est retiré aussi.
function migrateOldData(dir) {
  const old = path.join(app.getPath('appData'), 'Compagnon Warframe');
  try {
    if (!fs.existsSync(path.join(dir, 'user', 'config.json')) && fs.existsSync(path.join(old, 'user'))) {
      fs.mkdirSync(dir, { recursive: true });
      let moved = true;
      for (const sub of ['user', 'data']) {
        const from = path.join(old, sub);
        const to = path.join(dir, sub);
        if (!fs.existsSync(from)) continue;
        try {
          if (fs.existsSync(to)) throw new Error('déjà présent');
          fs.renameSync(from, to);
        } catch {
          moved = false;
          fs.cpSync(from, to, { recursive: true, force: false });
        }
      }
      console.log('[migration] données', moved ? 'déplacées' : 'copiées', 'depuis', old);
      if (moved) fs.rmSync(old, { recursive: true, force: true });
    }
  } catch (e) {
    console.error('[migration]', e.message);
  }
  try {
    if (process.env.LOCALAPPDATA) fs.rmSync(path.join(process.env.LOCALAPPDATA, 'warframe-companion-updater'), { recursive: true, force: true });
  } catch {}
}

// Langue : celle choisie dans l'installateur (language.txt, écrit à côté de l'exécutable) au premier
// lancement qui suit l'installation ; ensuite celle réglée dans Paramètres. Sans installateur :
// celle de Windows. Enregistrée pour le serveur local.
function initLang(dataRoot) {
  const file = path.join(dataRoot, 'user', 'config.json');
  let cfg = {};
  try {
    cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {}
  let changed = false;
  const chosenFile = path.join(path.dirname(process.execPath), 'language.txt');
  try {
    const at = Math.round(fs.statSync(chosenFile).mtimeMs);
    if (app.isPackaged && cfg.installLangAt !== at) {
      cfg.lang = normLang(fs.readFileSync(chosenFile, 'utf8').trim());
      cfg.installLangAt = at;
      changed = true;
    }
  } catch {}
  if (!cfg.lang) {
    cfg.lang = normLang(app.getLocale());
    changed = true;
  }
  if (changed) {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(cfg));
    } catch (e) {
      console.error('[langue]', e.message);
    }
  }
  setLang(cfg.lang);
}

async function start() {
  // Données modifiables : dossier de l'utilisateur pour l'application installée,
  // dossier du projet en développement (mêmes fichiers que « npm start »).
  if (app.isPackaged) {
    process.env.WFC_DATA_DIR = app.getPath('userData');
    migrateOldData(process.env.WFC_DATA_DIR);
  }
  const dataRoot = process.env.WFC_DATA_DIR || path.resolve(HERE, '..');
  settingsFile = path.join(dataRoot, 'user', 'desktop.json');
  if (app.isPackaged) setupLog(path.join(dataRoot, 'logs'));
  loadSettings();
  const atLogin = process.argv.includes(AT_LOGIN);

  app.on('second-instance', () => openWindow());
  // Fenêtre fermée : l'application reste dans la zone de notification si elle doit surveiller le jeu.
  app.on('window-all-closed', () => {
    if (quitting || !settings.withGame) {
      app.quit();
      return;
    }
    if (!settings.trayHintShown && tray) {
      tray.displayBalloon({ title: APP_NAME, content: tr("L'application reste active dans la zone de notification pour s'ouvrir au lancement de Warframe. Clic droit sur l'icône › Quitter pour l'arrêter."), iconType: 'info' });
      settings.trayHintShown = true;
      saveSettings();
    }
  });
  app.on('before-quit', (e) => {
    quitting = true;
    // Compte warframe.market connecté : statut « invisible » envoyé avant de fermer.
    if (wfmMod && !wfmStopped) {
      wfmStopped = true;
      if (wfmMod.stopWfm()) {
        e.preventDefault();
        setTimeout(() => app.quit(), 400);
      }
    }
  });

  await app.whenReady();
  initLang(dataRoot);
  port = await freePort(4377);
  process.env.PORT = String(port);

  const { desktop } = await import('../server/desktop.js');
  desktop.impl = {
    info: () => ({
      packaged: app.isPackaged,
      withGame: !!settings.withGame,
      openMode: settings.openMode,
      loginItem: loginItemOn(),
      dataDir: dataRoot,
    }),
    set: setDesktopSettings,
    openDataFolder: () => shell.openPath(dataRoot),
    onLang: () => refreshTray(), // langue changée dans Paramètres : menu de l'icône
    installUpdate, // mise à jour téléchargée (server/update.js) : installeur lancé, application fermée
  };
  const { serverReady } = await import('../server/server.js');
  await serverReady;
  wfmMod = await import('../server/wfm.js');

  createTray();
  applyLoginItem();
  updateWatch();
  // Lancement automatique avec Windows : pas de fenêtre, sauf si le jeu tourne déjà.
  if (!atLogin) openWindow();
  else if (!settings.withGame) app.quit();
}

// Une seule instance : un second lancement ramène la fenêtre existante (voir 'second-instance').
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  start().catch((e) => {
    dialog.showErrorBox(APP_NAME, tr("L'application n'a pas pu démarrer") + ' :\n' + (e?.stack || e));
    app.exit(1);
  });
}
